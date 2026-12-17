-- =====================================================================
-- Bukhara Brick Oven Pizza · Digital QR menu
-- Paste this whole file into Supabase → SQL Editor → Run.
-- Safe to run on a NEW project. Running it twice fails on "already exists".
-- =====================================================================

-- ---------- Tables ----------------------------------------------------

create table public.branches (
  id               text primary key check (id ~ '^[a-z0-9-]{2,30}$'),
  name             text not null check (char_length(name) between 2 and 40),
  address          text not null check (char_length(address) between 2 and 120),
  phone            text not null check (phone ~ '^[0-9+() -]{7,20}$'),
  -- 7 entries, Sunday first: [open, close] in minutes after midnight, or null = closed that day.
  -- close may be past 1440 when the branch closes after midnight (e.g. 1500 = 1:00AM next day).
  hours            jsonb not null,
  accepting_orders boolean not null default true,
  sort             int not null default 0
);

create table public.categories (
  id          int generated always as identity primary key,
  name        text not null unique check (char_length(name) between 2 and 40),
  sort        int not null default 0,
  branch_only text references public.branches(id) on update cascade,  -- e.g. Trini Breakfast → broadway-arima
  note        text check (char_length(note) <= 200)
);

create table public.dishes (
  id          int generated always as identity primary key,
  category_id int not null references public.categories(id),
  name        text not null check (char_length(btrim(name)) between 2 and 60),
  description text not null default '' check (char_length(description) <= 300),
  price       numeric(8,2) check (price is null or (price > 0 and price <= 5000)),  -- null = "price to confirm", not orderable
  photo_url   text check (photo_url is null or photo_url ~ '^https?://'),
  available   boolean not null default true,                                       -- false = sold out, hidden from the menu
  sort        int not null default 0
);
create index on public.dishes (category_id, sort);

create table public.orders (
  id            bigint generated always as identity (start with 1001) primary key,  -- order number shown to people
  token         uuid not null default gen_random_uuid() unique,                     -- secret; only the customer who placed the order has it
  branch_id     text not null references public.branches(id) on update cascade,
  table_no      int check (table_no between 1 and 200),
  customer_name text not null check (char_length(btrim(customer_name)) between 1 and 60),
  order_type    text not null check (order_type in ('dine-in', 'pick-up')),
  notes         text not null default '' check (char_length(notes) <= 300),
  status        text not null default 'received' check (status in ('received', 'preparing', 'ready', 'completed', 'cancelled')),
  total         numeric(10,2) not null default 0 check (total >= 0),
  client_hash   text,   -- md5 of the caller's IP, only used for rate limiting
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (order_type = 'pick-up' or table_no is not null)
);
create index on public.orders (created_at desc);
create index on public.orders (client_hash, created_at);

create table public.order_items (
  id         bigint generated always as identity primary key,
  order_id   bigint not null references public.orders(id) on delete cascade,
  dish_id    int references public.dishes(id) on delete set null,
  name       text not null,
  unit_price numeric(8,2) not null check (unit_price > 0),
  qty        int not null check (qty between 1 and 20),
  line_total numeric(10,2) generated always as (unit_price * qty) stored
);
create index on public.order_items (order_id);

-- People allowed into the owner panel. Add the owner with:
--   insert into public.admins (user_id) select id from auth.users where email = 'owner@example.com';
create table public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

-- ---------- Helpers ---------------------------------------------------

create function public.is_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

create function public.touch_updated_at() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin new.updated_at := now(); return new; end $$;
create trigger orders_touch before update on public.orders for each row execute function public.touch_updated_at();

-- hours must be 7 entries of [open, close] or null
create function public.valid_hours(h jsonb) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select jsonb_typeof(h) = 'array' and jsonb_array_length(h) = 7 and not exists (
    select 1 from jsonb_array_elements(h) d
    where d <> 'null'::jsonb and not (
      jsonb_typeof(d) = 'array' and jsonb_array_length(d) = 2
      and (d->>0) ~ '^\d+$' and (d->>1) ~ '^\d+$'
      and (d->>0)::int < 1440 and (d->>1)::int > (d->>0)::int and (d->>1)::int <= (d->>0)::int + 1440
    )
  );
$$;
alter table public.branches add constraint branches_hours_valid check (public.valid_hours(hours));

-- Open at this moment, in Trinidad time? Same rule as the app: a close past 1440 runs into the next day.
create function public.is_open(h jsonb, at timestamptz default now()) returns boolean
language sql stable set search_path = public, pg_temp as $$
  with t as (select extract(dow from at at time zone 'America/Port_of_Spain')::int as dow,
                    (extract(hour from at at time zone 'America/Port_of_Spain') * 60
                     + extract(minute from at at time zone 'America/Port_of_Spain'))::int as m)
  select coalesce((h->dow->>0)::int <= m and m < (h->dow->>1)::int, false)
      or coalesce(m + 1440 < (h->((dow + 6) % 7)->>1)::int, false)
  from t;
$$;

-- ---------- Row Level Security ------------------------------------------

alter table public.branches    enable row level security;
alter table public.categories  enable row level security;
alter table public.dishes      enable row level security;
alter table public.orders      enable row level security;
alter table public.order_items enable row level security;
alter table public.admins      enable row level security;

-- Explicit privileges (do not rely on project defaults). RLS below narrows them further.
revoke all on public.branches, public.categories, public.dishes, public.orders, public.order_items, public.admins from anon, authenticated;
grant select on public.branches, public.categories, public.dishes to anon, authenticated;
grant update on public.branches to authenticated;
grant insert, update on public.categories, public.dishes to authenticated;
grant select, update on public.orders to authenticated;
grant select on public.order_items, public.admins to authenticated;

-- Menu: everyone reads branches and categories; only available dishes, unless you are the owner.
create policy "read branches"   on public.branches   for select using (true);
create policy "read categories" on public.categories for select using (true);
create policy "read available dishes" on public.dishes for select using (available or public.is_admin());

-- Owner edits.
create policy "owner edits branches"   on public.branches   for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "owner adds categories"  on public.categories for insert to authenticated with check (public.is_admin());
create policy "owner edits categories" on public.categories for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "owner adds dishes"      on public.dishes     for insert to authenticated with check (public.is_admin());
create policy "owner edits dishes"     on public.dishes     for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- Orders: only the owner reads or updates them. Customers create orders through place_order()
-- and read their own order through get_order(token). There is no insert policy on purpose.
create policy "owner reads orders"   on public.orders      for select to authenticated using (public.is_admin());
create policy "owner updates orders" on public.orders      for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "owner reads items"    on public.order_items for select to authenticated using (public.is_admin());
create policy "see own admin row"    on public.admins      for select to authenticated using (user_id = auth.uid());

-- ---------- Customer functions --------------------------------------------

-- Creates an order. Prices always come from the database, never from the browser.
-- p_items: [{"dish_id": 12, "qty": 2}, ...]
create function public.place_order(
  p_branch text, p_table int, p_name text, p_type text, p_notes text, p_items jsonb
) returns table (order_id bigint, token uuid, total numeric)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_headers jsonb := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
  v_ip      text  := coalesce(v_headers->>'cf-connecting-ip', btrim(split_part(v_headers->>'x-forwarded-for', ',', 1)), 'unknown');
  v_hash    text  := md5(v_ip);
  v_id      bigint;
  v_token   uuid;
  v_total   numeric;
  r         record;
  d         record;
begin
  if not exists (select 1 from branches b where b.id = p_branch and b.accepting_orders) then
    raise exception 'This branch is not taking orders right now.' using errcode = 'P0001';
  end if;
  if not (select public.is_open(b.hours) from branches b where b.id = p_branch) then
    raise exception 'This branch is closed right now.' using errcode = 'P0001';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 30 then
    raise exception 'Your order must have between 1 and 30 items.' using errcode = 'P0001';
  end if;

  -- Rate limits: 5 orders per device/IP per 10 minutes, 60 per branch per 10 minutes.
  if (select count(*) from orders o where o.client_hash = v_hash and o.created_at > now() - interval '10 minutes') >= 5 then
    raise exception 'Too many orders from this device. Please wait a few minutes or ask our staff.' using errcode = 'P0001';
  end if;
  if (select count(*) from orders o where o.branch_id = p_branch and o.created_at > now() - interval '10 minutes') >= 60 then
    raise exception 'We are very busy right now. Please order at the counter.' using errcode = 'P0001';
  end if;

  insert into orders (branch_id, table_no, customer_name, order_type, notes, client_hash)
  values (p_branch, case when p_type = 'dine-in' then p_table end, btrim(p_name), p_type, coalesce(btrim(p_notes), ''), v_hash)
  returning id, orders.token into v_id, v_token;

  for r in
    select (e->>'dish_id')::int as dish_id, sum((e->>'qty')::int)::int as qty
    from jsonb_array_elements(p_items) e group by 1
  loop
    if r.dish_id is null or r.qty is null or r.qty not between 1 and 20 then
      raise exception 'Each dish can be ordered 1 to 20 times.' using errcode = 'P0001';
    end if;
    select dd.name, dd.price into d
    from dishes dd join categories c on c.id = dd.category_id
    where dd.id = r.dish_id and dd.available and dd.price is not null
      and (c.branch_only is null or c.branch_only = p_branch);
    if not found then
      raise exception 'One of the dishes is no longer available. Please refresh the menu.' using errcode = 'P0001';
    end if;
    insert into order_items (order_id, dish_id, name, unit_price, qty) values (v_id, r.dish_id, d.name, d.price, r.qty);
  end loop;

  update orders o set total = (select sum(i.line_total) from order_items i where i.order_id = v_id)
  where o.id = v_id returning o.total into v_total;

  return query select v_id, v_token, v_total;
end $$;

-- Returns one order, only to whoever holds its secret token.
create function public.get_order(p_token uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'id', o.id, 'status', o.status, 'branch_id', o.branch_id, 'branch_name', b.name,
    'table_no', o.table_no, 'order_type', o.order_type, 'customer_name', o.customer_name,
    'notes', o.notes, 'total', o.total, 'created_at', o.created_at,
    'items', coalesce((select jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty, 'unit_price', i.unit_price, 'line_total', i.line_total) order by i.id)
                       from order_items i where i.order_id = o.id), '[]'::jsonb))
  from orders o join branches b on b.id = o.branch_id
  where o.token = p_token;
$$;

revoke all on function public.place_order(text, int, text, text, text, jsonb), public.get_order(uuid), public.is_admin() from public;
grant execute on function public.place_order(text, int, text, text, text, jsonb), public.get_order(uuid) to anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- ---------- Realtime ------------------------------------------------------

-- Owner board: live inserts/updates of orders (Realtime respects the RLS above, so only the owner receives them).
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'orders') then
    alter publication supabase_realtime add table public.orders;
  end if;
end $$;

-- Customer tracking: push the new status to a channel named after the order's secret token.
create function public.broadcast_order_status() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  begin
    perform realtime.send(jsonb_build_object('id', new.id, 'status', new.status), 'status', 'order:' || new.token::text, false);
  exception when others then
    null;  -- never block a status change because realtime is unavailable; customers also poll
  end;
  return new;
end $$;
create trigger orders_broadcast_status after update of status on public.orders
for each row when (old.status is distinct from new.status) execute function public.broadcast_order_status();

-- ---------- Dish photos (Supabase Storage) ----------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('dish-photos', 'dish-photos', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "owner uploads dish photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'dish-photos' and public.is_admin());
create policy "owner updates dish photos" on storage.objects for update to authenticated
  using (bucket_id = 'dish-photos' and public.is_admin()) with check (bucket_id = 'dish-photos' and public.is_admin());
create policy "owner deletes dish photos" on storage.objects for delete to authenticated
  using (bucket_id = 'dish-photos' and public.is_admin());

-- ---------- Seed: branches (real data) -------------------------------------
-- hours: Sunday, Monday … Saturday. "Weekdays" = Mon–Thu, because Fri & Sat have their own hours.
-- TODO-CONFIRM-WITH-OWNER: "weekdays" for San Juan and Curepe read as Monday–Thursday.

insert into public.branches (id, name, address, phone, hours, sort) values
  ('san-juan',       'San Juan',       '#6 Railway Road',                '787-4992',
     '[[720,1320],[660,1320],[660,1320],[660,1320],[660,1320],[660,1440],[660,1440]]', 10),
  ('curepe',         'Curepe',         '#19 Southern Main Road, Curepe', '474-3430',
     '[[900,1500],[660,1500],[660,1500],[660,1500],[660,1500],[660,1620],[660,1620]]', 20),
  ('arima',          'Arima',          '#78 O''Meara Road, Arima',       '777-4992',
     '[[720,1320],[660,1320],[660,1320],[660,1320],[660,1320],[660,1380],[660,1380]]', 30),
  ('broadway-arima', 'Broadway Arima', '#17 Broadway Arima',             '477-4992',
     '[[720,1320],[660,1320],[660,1320],[660,1320],[660,1320],[660,1380],[660,1380]]', 40);

-- ---------- Seed: menu (exact dishes and TT$ prices from the current website) ----
-- TODO-CONFIRM-WITH-OWNER: Chicken Gyro and all Trini Breakfast items have no confirmed price.
-- They show "Price to confirm" and cannot be ordered until a price is set in the owner panel.

-- Generated from the live menu at https://gamecreations123.github.io/bukhara/ (same file: bukhara/index.html).
insert into public.categories (name, sort, branch_only, note) values
  ('Pizza', 10, null, null),
  ('Burgers & Sandwiches', 20, null, null),
  ('Hoagies & Gyros', 30, null, null),
  ('Fry & Grill', 40, null, null),
  ('Sides', 50, null, null),
  ('Trini Breakfast', 60, 'broadway-arima', 'Served only at Broadway Arima. Call 477-4992 for the day''s breakfast menu.');

insert into public.dishes (category_id, name, description, price, sort)
select c.id, v.name, v.description, v.price, v.sort from (values
  ('Pizza', 'Chicken Pizza', 'Brick-oven baked with seasoned chicken.', 45, 10),
  ('Pizza', 'Beef Pizza', 'Brick-oven baked with savoury beef.', 50, 20),
  ('Pizza', 'Lamb Pizza', 'Brick-oven baked with tender lamb.', 55, 30),
  ('Pizza', 'Shrimp Pizza', 'Brick-oven baked with juicy shrimp.', 60, 40),
  ('Burgers & Sandwiches', 'Beef Burger', '100% ground beef with lettuce, tomatoes and onions. Combo comes with fries.', 35, 10),
  ('Burgers & Sandwiches', 'Chicken Burger', 'Grilled chicken breast with lettuce, tomatoes and onions. Combo comes with fries.', 35, 20),
  ('Burgers & Sandwiches', 'Shrimp Burger', 'Grilled shrimp with lettuce, tomatoes and onions. Combo comes with fries.', 40, 30),
  ('Burgers & Sandwiches', 'Veggie Burger', 'Soya pattie with lettuce, tomatoes and onions. Combo comes with fries.', 35, 40),
  ('Burgers & Sandwiches', 'Chicken Sandwich', 'Boneless chicken breast in a tasty batter, deep fried, with lettuce, tomatoes and onions.', 35, 50),
  ('Burgers & Sandwiches', 'Shrimp Sandwich', 'Shrimp in a tasty batter, deep fried, with lettuce, tomatoes and onions.', 40, 60),
  ('Hoagies & Gyros', 'Chicken Hoagie', '', 55, 10),
  ('Hoagies & Gyros', 'Beef Hoagie', '', 55, 20),
  ('Hoagies & Gyros', 'Fish Hoagie', '', 55, 30),
  ('Hoagies & Gyros', 'Shrimp Hoagie', '', 65, 40),
  ('Hoagies & Gyros', 'Veggie Hoagie', '', 45, 50),
  ('Hoagies & Gyros', 'Chicken Gyro', 'Grilled chicken breast with lettuce, onion, tomato, garlic sauce, ketchup and pepper on request.', null, 60),
  ('Hoagies & Gyros', 'Mixed Meat Gyro', 'Lamb, beef and chicken shaved and wrapped in warm pita with tzatziki, cucumber and oregano.', 50, 70),
  ('Fry & Grill', 'Grilled Chicken', 'Seasoned chopped chicken breast grilled with BBQ sauce. Small or large.', 50, 10),
  ('Fry & Grill', 'Grilled Lamb', 'Thinly sliced lamb chops, grilled and steamed until tender. Small or large.', 55, 20),
  ('Fry & Grill', 'Grilled Shrimp', '', 60, 30),
  ('Fry & Grill', 'Fried Shrimp', '', 60, 40),
  ('Fry & Grill', 'Wings', '', 40, 50),
  ('Fry & Grill', 'Chicken Nuggets', 'Cubed chicken breast in our signature batter, deep fried. Small or large.', 50, 60),
  ('Fry & Grill', 'Chicken Alfredo', '', 75, 70),
  ('Fry & Grill', 'Shrimp Alfredo', '', 85, 80),
  ('Sides', 'Fries', 'Golden seasoned fries.', 20, 10),
  ('Sides', 'Seasoned Wedges', '', 25, 20),
  ('Sides', 'Mozzarella Sticks', '', 25, 30),
  ('Sides', 'Beef Samosa', '', 25, 40),
  ('Sides', 'Chicken Samosa', '', 25, 50),
  ('Sides', 'Veggie Samosa', '', 25, 60),
  ('Sides', 'Macaroni Salad', '', 20, 70),
  ('Sides', 'Garlic Potatoes', '', 25, 80),
  ('Sides', 'Mash Potatoes', '', 20, 90),
  ('Sides', 'Fresh Juice', '', 12, 100),
  ('Sides', 'Coconut Water', '', 15, 110),
  ('Sides', 'Soft Drinks 20oz', 'Fanta, Schweppes Grapefruit and more.', 7, 120),
  ('Trini Breakfast', 'Fry Bake', 'A breakfast favourite, made fresh.', null, 10),
  ('Trini Breakfast', 'Roast Bake', '', null, 20),
  ('Trini Breakfast', 'Saltfish', '', null, 30),
  ('Trini Breakfast', 'Fried Plantains', '', null, 40),
  ('Trini Breakfast', 'Bodi', '', null, 50)
) as v(category, name, description, price, sort) join public.categories c on c.name = v.category;
