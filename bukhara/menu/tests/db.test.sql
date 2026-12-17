-- Database tests: RLS, price recomputation, validation, rate limits, token-only tracking.
-- Run by tests/run-local.sh against a throwaway local Postgres (after supabase-shim.sql + schema.sql).
\set ON_ERROR_STOP on
\set QUIET on

-- test users: one owner, one random signed-up user
insert into auth.users (id, email, password) values
  ('00000000-0000-0000-0000-00000000000a', 'owner@test.local', 'owner-pass'),
  ('00000000-0000-0000-0000-00000000000b', 'stranger@test.local', 'stranger-pass');
insert into public.admins (user_id) values ('00000000-0000-0000-0000-00000000000a');

create function pg_temp.as_anon(ip text) returns void language sql as $$
  select set_config('role', 'anon', true), set_config('request.jwt.claims', '{"role":"anon"}', true),
         set_config('request.headers', json_build_object('x-forwarded-for', ip)::text, true);
$$;
create function pg_temp.as_user(uid text) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', uid)::text, true),
         set_config('request.headers', '{"x-forwarded-for":"9.9.9.9"}', true);
$$;
create function pg_temp.dish(n text) returns int language sql as $$ select id from public.dishes where name = n $$;
create function pg_temp.fails(sql text, expect text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then
    if sqlerrm ilike '%' || expect || '%' then return; end if;
    raise exception 'expected error "%" but got "%" for: %', expect, sqlerrm, sql;
  end;
  raise exception 'expected error "%" but statement succeeded: %', expect, sql;
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

-- ---------------------------------------------------------------- seed
do $$ begin
  assert (select count(*) from public.branches) = 4, 'four branches';
  assert (select count(*) from public.categories) = 6, 'six categories';
  assert (select count(*) from public.dishes) = 42, 'forty-two dishes';
  assert (select count(*) from public.dishes where price is null) = 6, 'gyro + 5 breakfast without price';
  assert (select price from public.dishes where name = 'Shrimp Alfredo') = 85, 'price copied exactly';
  assert (select count(*) from public.orders) = 0, 'no fake orders in seed';
  raise notice 'PASS seed: 4 branches, 6 categories, 42 dishes, 6 price-to-confirm, 0 orders';
end $$;

-- ---------------------------------------------------------------- opening hours (server side)
do $$ declare sj jsonb := (select hours from public.branches where id = 'san-juan');
              cu jsonb := (select hours from public.branches where id = 'curepe'); begin
  -- 2026-12-17 is a Thursday; Trinidad is UTC-4 all year
  assert public.is_open(sj, '2026-12-17 19:00-04'), 'San Juan Thu 7PM open';
  assert not public.is_open(sj, '2026-12-17 22:00-04'), 'San Juan Thu 10PM closed';
  assert not public.is_open(sj, '2026-12-17 10:59-04'), 'San Juan Thu 10:59AM closed';
  assert public.is_open(sj, '2026-12-19 23:30-04'), 'San Juan Sat 11:30PM open (till midnight)';
  assert public.is_open(cu, '2026-12-19 02:30-04'), 'Curepe Sat 2:30AM open (Fri runs till 3AM)';
  assert not public.is_open(cu, '2026-12-19 03:00-04'), 'Curepe Sat 3AM closed';
  assert public.is_open(cu, '2026-12-21 00:30-04'), 'Curepe Mon 12:30AM open (Sun runs till 1AM)';
  assert not public.is_open(cu, '2026-12-20 14:00-04'), 'Curepe Sun 2PM closed (opens 3PM)';
  assert public.is_open(cu, '2026-12-17 23:30+00'), 'time zone: 23:30 UTC = 7:30PM Trinidad';
  raise notice 'PASS hours: open/closed in Trinidad time, incl. after-midnight closing';
end $$;
-- the rest of the tests must not depend on the time they run at: every branch open around the clock
update public.branches set hours = '[[0,1440],[0,1440],[0,1440],[0,1440],[0,1440],[0,1440],[0,1440]]';
update public.branches set hours = '[null,null,null,null,null,null,null]' where id = 'arima';
begin;
select pg_temp.as_anon('7.7.7.7') \g /dev/null
do $$ begin
  perform pg_temp.fails(format('select public.place_order(''arima'', 1, ''A'', ''dine-in'', '''', ''[{"dish_id":%s,"qty":1}]'')', pg_temp.dish('Fries')), 'closed right now');
  raise notice 'PASS a closed branch refuses orders on the server';
end $$;
rollback;
update public.branches set hours = '[[0,1440],[0,1440],[0,1440],[0,1440],[0,1440],[0,1440],[0,1440]]' where id = 'arima';

-- ---------------------------------------------------------------- anonymous customer
begin;
select pg_temp.as_anon('1.1.1.1') \g /dev/null
do $$ declare r record; t jsonb; begin
  assert (select count(*) from public.dishes) = 42, 'anon reads the menu';
  perform pg_temp.fails('select * from public.orders', 'permission denied');
  perform pg_temp.fails('select * from public.order_items', 'permission denied');
  perform pg_temp.fails('update public.dishes set price = 1', 'permission denied');
  perform pg_temp.fails('insert into public.orders (branch_id, customer_name, order_type) values (''curepe'', ''x'', ''pick-up'')', 'permission denied');
  perform pg_temp.fails('select * from public.admins', 'permission denied');
  raise notice 'PASS anon: reads menu; cannot read orders/items/admins, cannot edit menu, cannot insert orders directly';

  -- prices come from the database: the client-sent "price": 1 is ignored; duplicate lines merge
  select * into r from public.place_order('san-juan', 7, '  Ana  ', 'dine-in', 'No onions',
    jsonb_build_array(jsonb_build_object('dish_id', pg_temp.dish('Chicken Pizza'), 'qty', 2, 'price', 1),
                      jsonb_build_object('dish_id', pg_temp.dish('Fries'), 'qty', 1, 'unit_price', 0.01),
                      jsonb_build_object('dish_id', pg_temp.dish('Fries'), 'qty', 1)));
  assert r.total = 130, format('total recomputed 2x45 + 2x20 = 130, got %s', r.total);
  t := public.get_order(r.token);
  assert t->>'status' = 'received' and (t->>'table_no')::int = 7 and t->>'customer_name' = 'Ana', 'get_order by token';
  assert jsonb_array_length(t->'items') = 2 and (t->'items'->1->>'qty')::int = 2, 'duplicate Fries lines merged into qty 2';
  assert public.get_order(gen_random_uuid()) is null, 'unknown token returns nothing';
  raise notice 'PASS order: server recomputes TT$130 ignoring client prices; tracking only with the secret token';

  perform pg_temp.fails(format('select public.place_order(''san-juan'', 1, ''A'', ''dine-in'', '''', ''[{"dish_id":%s,"qty":0}]'')', pg_temp.dish('Fries')), '1 to 20');
  perform pg_temp.fails(format('select public.place_order(''san-juan'', 1, ''A'', ''dine-in'', '''', ''[{"dish_id":%s,"qty":21}]'')', pg_temp.dish('Fries')), '1 to 20');
  perform pg_temp.fails(format('select public.place_order(''san-juan'', 1, ''A'', ''dine-in'', '''', ''[{"dish_id":%s,"qty":-3}]'')', pg_temp.dish('Fries')), '1 to 20');
  perform pg_temp.fails('select public.place_order(''san-juan'', 1, ''A'', ''dine-in'', '''', ''[]'')', 'between 1 and 30');
  perform pg_temp.fails(format('select public.place_order(''san-juan'', 1, ''A'', ''dine-in'', '''', ''[{"dish_id":%s,"qty":1}]'')', pg_temp.dish('Chicken Gyro')), 'no longer available');
  perform pg_temp.fails(format('select public.place_order(''san-juan'', 1, ''A'', ''dine-in'', '''', ''[{"dish_id":%s,"qty":1}]'')', pg_temp.dish('Saltfish')), 'no longer available');
  perform pg_temp.fails('select public.place_order(''san-juan'', 1, ''A'', ''dine-in'', '''', ''[{"dish_id":999999,"qty":1}]'')', 'no longer available');
  perform pg_temp.fails(format('select public.place_order(''san-juan'', null, ''A'', ''dine-in'', '''', ''[{"dish_id":%s,"qty":1}]'')', pg_temp.dish('Fries')), 'check constraint');
  perform pg_temp.fails(format('select public.place_order(''san-juan'', 1, ''   '', ''dine-in'', '''', ''[{"dish_id":%s,"qty":1}]'')', pg_temp.dish('Fries')), 'check constraint');
  perform pg_temp.fails(format('select public.place_order(''san-juan'', 1, ''A'', ''delivery'', '''', ''[{"dish_id":%s,"qty":1}]'')', pg_temp.dish('Fries')), 'check constraint');
  perform pg_temp.fails(format('select public.place_order(''nowhere'', 1, ''A'', ''dine-in'', '''', ''[{"dish_id":%s,"qty":1}]'')', pg_temp.dish('Fries')), 'not taking orders');
  perform pg_temp.fails(format('select public.place_order(''san-juan'', 1, ''A'', ''dine-in'', repeat(''x'', 301), ''[{"dish_id":%s,"qty":1}]'')', pg_temp.dish('Fries')), 'check constraint');
  raise notice 'PASS validation: qty 0/21/-3, empty cart, unpriced gyro, breakfast outside Broadway, unknown dish, missing table, blank name, bad type, unknown branch, long notes all rejected';
end $$;
commit;

-- rate limit: this IP already has 1 order; 4 more pass, the 6th within 10 minutes fails; another IP still works
begin;
select pg_temp.as_anon('1.1.1.1') \g /dev/null
do $$ declare i int; items jsonb := jsonb_build_array(jsonb_build_object('dish_id', pg_temp.dish('Fries'), 'qty', 1)); begin
  for i in 1..4 loop perform public.place_order('curepe', null, 'Bo', 'pick-up', '', items); end loop;
  perform pg_temp.fails(format('select public.place_order(''curepe'', null, ''Bo'', ''pick-up'', '''', %L)', items), 'Too many orders');
  perform set_config('request.headers', '{"x-forwarded-for":"2.2.2.2, 10.0.0.1"}', true);
  perform public.place_order('curepe', null, 'Cy', 'pick-up', '', items);
  raise notice 'PASS rate limit: 6th order from the same IP in 10 minutes blocked, other IP allowed';
end $$;
commit;

-- breakfast is orderable at Broadway Arima once the owner sets a price (checked later)

-- ---------------------------------------------------------------- signed-in stranger (not the owner)
begin;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b') \g /dev/null
do $$ declare n int; begin
  assert not public.is_admin(), 'stranger is not admin';
  assert (select count(*) from public.orders) = 0, 'stranger sees no orders';
  assert (select count(*) from public.order_items) = 0, 'stranger sees no order items';
  update public.dishes set price = 1; get diagnostics n = row_count; assert n = 0, 'stranger cannot change prices';
  update public.orders set status = 'cancelled'; get diagnostics n = row_count; assert n = 0, 'stranger cannot change orders';
  update public.branches set phone = '000-0000'; get diagnostics n = row_count; assert n = 0, 'stranger cannot edit branches';
  perform pg_temp.fails('insert into public.dishes (category_id, name) values (1, ''Hack'')', 'row-level security');
  perform pg_temp.fails('insert into storage.objects (bucket_id, name) values (''dish-photos'', ''x.jpg'')', 'row-level security');
  perform pg_temp.fails('insert into public.admins values (''00000000-0000-0000-0000-00000000000b'')', 'permission denied');
  raise notice 'PASS stranger: a signed-up non-owner sees no orders and cannot edit menu, prices, orders, branches, photos or make itself admin';
end $$;
commit;

-- ---------------------------------------------------------------- owner
begin;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a') \g /dev/null
do $$ declare n int; begin
  assert public.is_admin(), 'owner is admin';
  assert (select count(*) from public.orders) = 6, 'owner sees all 6 orders';
  update public.orders set status = 'preparing' where customer_name = 'Ana'; get diagnostics n = row_count; assert n = 1, 'owner advances status';
  perform pg_temp.fails('update public.orders set status = ''eaten''', 'check constraint');
  update public.dishes set price = 30 where name = 'Fry Bake';
  update public.dishes set price = 50 where name = 'Fries';
  update public.dishes set available = false where name = 'Wings';
  insert into public.dishes (category_id, name, price) select id, 'Owner Test Dish', 10 from public.categories where name = 'Sides';
  perform pg_temp.fails('delete from public.dishes where name = ''Owner Test Dish''', 'permission denied');  -- dishes are hidden, never deleted (keeps order history intact)
  update public.dishes set available = false where name = 'Owner Test Dish';
  insert into storage.objects (bucket_id, name) values ('dish-photos', 'fries.jpg');
  perform pg_temp.fails('update public.branches set hours = ''[[660,1320]]''', 'branches_hours_valid');
  perform pg_temp.fails('update public.branches set hours = ''[[660,1320],[660,1320],[660,1320],[660,1320],[660,1320],[660,1320],[1300,1200]]''', 'branches_hours_valid');
  update public.branches set hours = '[null,[660,1320],[660,1320],[660,1320],[660,1320],[660,1440],[660,1440]]' where id = 'san-juan';
  raise notice 'PASS owner: reads all orders, advances status, edits prices, hides dishes, uploads photos, edits hours (invalid hours rejected)';
end $$;
commit;

-- effects of the owner's changes, seen by a customer
select set_config('test.wings_id', (select id::text from public.dishes where name = 'Wings'), false) \g /dev/null
begin;
select pg_temp.as_anon('3.3.3.3') \g /dev/null
do $$ declare r record; begin
  assert not exists (select 1 from public.dishes where name in ('Wings', 'Owner Test Dish')), 'hidden dishes disappear from the public menu';
  perform pg_temp.fails(format('select public.place_order(''arima'', 2, ''D'', ''dine-in'', '''', ''[{"dish_id":%s,"qty":1}]'')',
    current_setting('test.wings_id')), 'no longer available');
  select * into r from public.place_order('broadway-arima', 3, 'Eve', 'dine-in', '',
    jsonb_build_array(jsonb_build_object('dish_id', pg_temp.dish('Fry Bake'), 'qty', 2), jsonb_build_object('dish_id', pg_temp.dish('Fries'), 'qty', 1)));
  assert r.total = 110, format('new prices used: 2x30 + 1x50 = 110, got %s', r.total);
  perform pg_temp.fails(format('select public.place_order(''curepe'', null, ''F'', ''pick-up'', '''', ''[{"dish_id":%s,"qty":1}]'')', pg_temp.dish('Fry Bake')), 'no longer available');
  raise notice 'PASS customer after owner edits: hidden dishes gone, new prices charged, priced breakfast orderable only at Broadway Arima';
end $$;
commit;

do $$ begin
  assert (select status from public.orders where customer_name = 'Ana') = 'preparing', 'status saved';
  assert (select unit_price from public.order_items i join public.orders o on o.id = i.order_id where o.customer_name = 'Ana' and i.name = 'Fries') = 20,
    'old orders keep the price they were placed at';
  raise notice 'PASS history: earlier orders keep their original prices after a price change';
end $$;
