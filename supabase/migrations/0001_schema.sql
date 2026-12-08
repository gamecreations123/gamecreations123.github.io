-- Beauty salon booking: schema, security (RLS + grants) and booking engine.
-- Customers (anon) can ONLY call the public_* functions: availability and "create request".
-- Everything else needs an authenticated user listed in public.admins.

create extension if not exists btree_gist;
create schema if not exists app_private;   -- not exposed by the API

-- ---------- tables ----------
create table public.salon_settings (
  id int primary key default 1 check (id = 1),
  name text not null default 'My Beauty Salon',
  tagline text, logo_url text, hero_url text,
  primary_color text not null default '#8a5a4b',
  accent_color text not null default '#c9a46a',
  phone text, address text, instagram text,
  timezone text not null default 'UTC' check (now() at time zone timezone is not null),
  currency text not null default 'USD',
  language text not null default 'en' check (language in ('en','es')),
  slot_step_min int not null default 15 check (slot_step_min between 5 and 120),
  buffer_min int not null default 0 check (buffer_min between 0 and 120),
  pending_hold_hours int not null default 24 check (pending_hold_hours between 1 and 168),
  min_notice_hours int not null default 2 check (min_notice_hours >= 0),
  horizon_days int not null default 60 check (horizon_days between 1 and 365)
);
insert into public.salon_settings default values;

create table public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.services (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 80),
  description text check (length(description) <= 500),
  duration_min int not null check (duration_min between 5 and 480),
  price numeric(10,2) not null default 0 check (price >= 0),
  image_url text,
  active boolean not null default true,   -- "removed" services are just deactivated (keeps history)
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

-- weekday: 0 = Sunday .. 6 = Saturday. Several rows per day = split shifts.
create table public.business_hours (
  id uuid primary key default gen_random_uuid(),
  weekday smallint not null check (weekday between 0 and 6),
  start_time time not null, end_time time not null check (end_time > start_time)
);
create table public.recurring_breaks (
  id uuid primary key default gen_random_uuid(),
  weekday smallint not null check (weekday between 0 and 6),
  start_time time not null, end_time time not null check (end_time > start_time),
  label text
);
-- holidays, days off and blocked hours
create table public.time_off (
  id uuid primary key default gen_random_uuid(),
  starts_at timestamptz not null, ends_at timestamptz not null check (ends_at > starts_at),
  reason text check (length(reason) <= 200),
  created_at timestamptz not null default now()
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  full_name text not null,
  whatsapp_consent_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id),
  customer_name text not null check (length(customer_name) between 2 and 100),
  service_id uuid not null references public.services(id),
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  hold tstzrange not null,                       -- [starts_at, ends_at + buffer), set by trigger
  status text not null default 'pending'
    check (status in ('pending','confirmed','rejected','cancelled','expired')),
  source text not null default 'online' check (source in ('online','manual')),
  notes text check (length(notes) <= 500),
  decision_reason text check (length(decision_reason) <= 300),
  public_token uuid not null unique default gen_random_uuid(),
  expires_at timestamptz,                        -- pending requests only
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  -- The database itself refuses overlapping pending/confirmed bookings (single chair/resource).
  -- shortcut: one bookable resource; for several stylists add staff_id: `exclude using gist (staff_id with =, hold with &&)`.
  constraint no_overlap exclude using gist (hold with &&) where (status in ('pending','confirmed'))
);
create index on public.appointments (starts_at);
create index on public.appointments (status);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  kind text not null check (kind in ('confirmed','rejected','rescheduled','cancelled')),
  channel text not null default 'whatsapp' check (channel in ('whatsapp')),
  to_phone text not null,
  payload jsonb not null,
  status text not null default 'queued'
    check (status in ('queued','sending','sent','delivered','read','failed','skipped')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  provider_message_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz
);
create index on public.notifications (status, next_attempt_at);
create index on public.notifications (provider_message_id);

-- ---------- helpers ----------
create function public.is_admin() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select exists (select 1 from public.admins where user_id = auth.uid()) $$;

create function app_private.require_admin() returns void
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if; end $$;

create function app_private.set_hold() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  new.hold := tstzrange(new.starts_at,
    new.ends_at + make_interval(mins => (select buffer_min from public.salon_settings where id = 1)));
  return new;
end $$;
create trigger appointments_hold before insert or update of starts_at, ends_at
  on public.appointments for each row execute function app_private.set_hold();

-- Core availability engine. Returns every bookable start time for a service on a local day.
--  p_admin: ignore minimum notice / booking horizon (staff may book late or far ahead)
--  p_check_appts: also remove times taken by pending(not expired)/confirmed appointments
create function app_private.slots(p_service uuid, p_day date, p_exclude uuid default null,
                                  p_admin boolean default false, p_check_appts boolean default true)
returns table (slot_start timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  with s as (select * from public.salon_settings where id = 1),
  sv as (select duration_min from public.services where id = p_service and active),
  cand as (
    select distinct
      ((p_day + bh.start_time + off * interval '1 minute') at time zone s.timezone) as t0,
      sv.duration_min as dur, s.buffer_min as buf, s.timezone as tz
    from s, sv, public.business_hours bh
    cross join lateral generate_series(
      0, floor(extract(epoch from bh.end_time - bh.start_time) / 60)::int - sv.duration_min, s.slot_step_min) off
    where bh.weekday = extract(dow from p_day)
  )
  select c.t0 from cand c, s
  where (p_admin or (
          c.t0 >= now() + make_interval(hours => s.min_notice_hours)
          and p_day <= (now() at time zone s.timezone)::date + s.horizon_days))
    and not exists (select 1 from public.time_off t
                    where tstzrange(t.starts_at, t.ends_at) && tstzrange(c.t0, c.t0 + make_interval(mins => c.dur)))
    and not exists (select 1 from public.recurring_breaks b
                    where b.weekday = extract(dow from p_day)
                      and tstzrange((p_day + b.start_time) at time zone c.tz, (p_day + b.end_time) at time zone c.tz)
                          && tstzrange(c.t0, c.t0 + make_interval(mins => c.dur)))
    and (not p_check_appts or not exists (
          select 1 from public.appointments a
          where a.id is distinct from p_exclude
            and (a.status = 'confirmed' or (a.status = 'pending' and a.expires_at > now()))
            and a.hold && tstzrange(c.t0, c.t0 + make_interval(mins => c.dur + c.buf))))
  order by c.t0
$$;

create function app_private.local_day(p_ts timestamptz) returns date
language sql stable set search_path = public, pg_temp as
$$ select (p_ts at time zone (select timezone from public.salon_settings where id = 1))::date $$;

-- queue a customer notification; records "skipped" when there is no consent
create function app_private.enqueue(p_appt uuid, p_kind text, p_old_start timestamptz default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.appointments; c public.customers; st public.salon_settings; sv public.services;
begin
  select * into a from public.appointments where id = p_appt;
  select * into c from public.customers where id = a.customer_id;
  select * into st from public.salon_settings where id = 1;
  select * into sv from public.services where id = a.service_id;
  insert into public.notifications (appointment_id, kind, to_phone, status, last_error, payload)
  values (a.id, p_kind, c.phone,
          case when c.whatsapp_consent_at is null then 'skipped' else 'queued' end,
          case when c.whatsapp_consent_at is null then 'Customer has not consented to WhatsApp messages' end,
          jsonb_build_object('name', a.customer_name, 'salon', st.name, 'service', sv.name,
                             'starts_at', a.starts_at, 'old_starts_at', p_old_start,
                             'timezone', st.timezone, 'language', st.language, 'reason', a.decision_reason));
end $$;

-- ---------- PUBLIC API (anon) : availability + request only, never personal data ----------
create function public.public_settings() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select to_jsonb(x) from (select name, tagline, logo_url, hero_url, primary_color, accent_color, phone, address,
    instagram, timezone, currency, language, horizon_days from public.salon_settings where id = 1) x $$;

create function public.public_services() returns setof jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', id, 'name', name, 'description', description,
    'duration_min', duration_min, 'price', price, 'image_url', image_url)
  from public.services where active order by sort_order, name $$;

-- state: available | full | closed | unavailable
create function public.public_calendar(p_service uuid, p_from date, p_to date)
returns table (day date, state text)
language sql stable security definer set search_path = public, pg_temp as $$
  select d::date,
    case
      when d::date < app_private.local_day(now()) then 'unavailable'
      when not exists (select 1 from public.business_hours where weekday = extract(dow from d)) then 'closed'
      when exists (select 1 from app_private.slots(p_service, d::date)) then 'available'
      when exists (select 1 from app_private.slots(p_service, d::date, null, false, false)) then 'full'
      else 'unavailable' end
  from generate_series(p_from, least(p_to, p_from + 92), interval '1 day') d $$;

create function public.public_slots(p_service uuid, p_day date) returns setof timestamptz
language sql stable security definer set search_path = public, pg_temp as
$$ select slot_start from app_private.slots(p_service, p_day) $$;

create function public.public_create_request(p_service uuid, p_starts timestamptz, p_name text,
                                             p_phone text, p_notes text, p_consent boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare dur int; st public.salon_settings; cid uuid; ap public.appointments; ph text;
begin
  p_name := btrim(coalesce(p_name, '')); p_notes := nullif(btrim(coalesce(p_notes, '')), '');
  ph := regexp_replace(coalesce(p_phone, ''), '[\s().-]', '', 'g');
  if length(p_name) < 2 or length(p_name) > 100 then raise exception 'invalid_name'; end if;
  if ph !~ '^\+[1-9][0-9]{7,14}$' then raise exception 'invalid_phone'; end if;
  if length(coalesce(p_notes, '')) > 500 then raise exception 'invalid_notes'; end if;
  if p_consent is not true then raise exception 'consent_required'; end if;
  select * into st from public.salon_settings where id = 1;
  select duration_min into dur from public.services where id = p_service and active;
  if dur is null then raise exception 'invalid_service'; end if;

  update public.appointments set status = 'expired' where status = 'pending' and expires_at <= now();
  if not exists (select 1 from app_private.slots(p_service, app_private.local_day(p_starts)) s
                 where s.slot_start = p_starts) then raise exception 'slot_unavailable'; end if;
  -- abuse guard: at most 3 open requests per phone number
  if (select count(*) from public.appointments a join public.customers c on c.id = a.customer_id
      where c.phone = ph and a.status in ('pending','confirmed') and a.ends_at > now()) >= 3
  then raise exception 'too_many_requests'; end if;

  insert into public.customers (phone, full_name, whatsapp_consent_at) values (ph, p_name, now())
  on conflict (phone) do update set whatsapp_consent_at = coalesce(public.customers.whatsapp_consent_at, now())
  returning id into cid;               -- an existing customer's stored name is never overwritten by the public form
  begin
    insert into public.appointments (customer_id, customer_name, service_id, starts_at, ends_at, notes, expires_at)
    values (cid, p_name, p_service, p_starts, p_starts + make_interval(mins => dur), p_notes,
            now() + make_interval(hours => st.pending_hold_hours))
    returning * into ap;
  exception when exclusion_violation then raise exception 'slot_taken';
  end;
  return jsonb_build_object('token', ap.public_token, 'status', ap.status);
end $$;

-- A customer who knows their private token can see only their own booking.
create function public.public_booking_status(p_token uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('status', case when a.status = 'expired' then 'pending' else a.status end,
    'service', sv.name, 'starts_at', a.starts_at, 'timezone', st.timezone, 'salon', st.name)
  from public.appointments a join public.services sv on sv.id = a.service_id, public.salon_settings st
  where a.public_token = p_token $$;

-- ---------- ADMIN API (authenticated + public.admins) ----------
create function public.admin_list_appointments(p_from date default null, p_to date default null,
                                               p_status text[] default null)
returns table (id uuid, status text, source text, starts_at timestamptz, ends_at timestamptz, service_id uuid,
  service_name text, duration_min int, customer_name text, phone text, notes text, created_at timestamptz,
  expires_at timestamptz, decision_reason text, consent boolean,
  notif_kind text, notif_status text, notif_error text, notif_attempts int)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare tz text;
begin
  perform app_private.require_admin();
  select ss.timezone into tz from public.salon_settings ss where ss.id = 1;
  return query
  select a.id, a.status, a.source, a.starts_at, a.ends_at, a.service_id, sv.name, sv.duration_min,
         a.customer_name, c.phone, a.notes, a.created_at, a.expires_at, a.decision_reason,
         c.whatsapp_consent_at is not null,
         n.kind, n.status, n.last_error, n.attempts
  from public.appointments a
  join public.customers c on c.id = a.customer_id
  join public.services sv on sv.id = a.service_id
  left join lateral (select * from public.notifications n where n.appointment_id = a.id
                     order by n.created_at desc limit 1) n on true
  where (p_from is null or a.starts_at >= (p_from::timestamp at time zone tz))
    and (p_to is null or a.starts_at < ((p_to + 1)::timestamp at time zone tz))
    and (p_status is null or a.status = any (p_status))
  order by a.starts_at;
end $$;

create function public.admin_slots(p_service uuid, p_day date, p_exclude uuid default null)
returns setof timestamptz language plpgsql stable security definer set search_path = public, pg_temp as $$
begin perform app_private.require_admin();
  return query select slot_start from app_private.slots(p_service, p_day, p_exclude, true); end $$;

create function public.admin_accept(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.appointments;
begin
  perform app_private.require_admin();
  select * into a from public.appointments where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if a.status not in ('pending','expired') then raise exception 'invalid_status'; end if;
  if not exists (select 1 from app_private.slots(a.service_id, app_private.local_day(a.starts_at), a.id, true)
                 where slot_start = a.starts_at) then raise exception 'slot_unavailable'; end if;
  begin
    update public.appointments set status = 'confirmed', expires_at = null, decided_at = now() where id = p_id;
  exception when exclusion_violation then raise exception 'slot_taken';
  end;
  perform app_private.enqueue(p_id, 'confirmed');
end $$;

create function public.admin_reject(p_id uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app_private.require_admin();
  update public.appointments set status = 'rejected', expires_at = null, decided_at = now(),
         decision_reason = nullif(btrim(p_reason), '')
   where id = p_id and status in ('pending','expired');
  if not found then raise exception 'invalid_status'; end if;
  perform app_private.enqueue(p_id, 'rejected');
end $$;

create function public.admin_cancel(p_id uuid, p_reason text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare was text;
begin
  perform app_private.require_admin();
  select status into was from public.appointments where id = p_id for update;
  if was is null or was not in ('pending','confirmed','expired') then raise exception 'invalid_status'; end if;
  update public.appointments set status = 'cancelled', expires_at = null, decided_at = now(),
         decision_reason = nullif(btrim(p_reason), '') where id = p_id;
  if was = 'confirmed' then perform app_private.enqueue(p_id, 'cancelled'); end if;
end $$;

create function public.admin_reschedule(p_id uuid, p_starts timestamptz) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a public.appointments; dur int;
begin
  perform app_private.require_admin();
  select * into a from public.appointments where id = p_id for update;
  if not found then raise exception 'not_found'; end if;
  if a.status not in ('pending','confirmed','expired') then raise exception 'invalid_status'; end if;
  select duration_min into dur from public.services where id = a.service_id;
  if not exists (select 1 from app_private.slots(a.service_id, app_private.local_day(p_starts), a.id, true)
                 where slot_start = p_starts) then raise exception 'slot_unavailable'; end if;
  begin
    update public.appointments set starts_at = p_starts, ends_at = p_starts + make_interval(mins => dur),
           status = 'confirmed', expires_at = null, decided_at = now() where id = p_id;
  exception when exclusion_violation then raise exception 'slot_taken';
  end;
  perform app_private.enqueue(p_id, 'rescheduled', a.starts_at);
end $$;

-- Manual booking (phone call / walk-in). Confirmed immediately. p_notify = staff attests the customer
-- agreed to receive WhatsApp messages. p_override skips opening hours/breaks (never skips overlaps).
create function public.admin_create_appointment(p_service uuid, p_starts timestamptz, p_name text, p_phone text,
  p_notes text default null, p_notify boolean default false, p_override boolean default false) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare dur int; cid uuid; aid uuid; ph text;
begin
  perform app_private.require_admin();
  ph := regexp_replace(coalesce(p_phone, ''), '[\s().-]', '', 'g');
  if ph !~ '^\+[1-9][0-9]{7,14}$' then raise exception 'invalid_phone'; end if;
  if length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'invalid_name'; end if;
  select duration_min into dur from public.services where id = p_service;
  if dur is null then raise exception 'invalid_service'; end if;
  if not p_override and not exists (select 1 from app_private.slots(p_service, app_private.local_day(p_starts), null, true)
                                    where slot_start = p_starts) then raise exception 'slot_unavailable'; end if;
  insert into public.customers (phone, full_name, whatsapp_consent_at)
  values (ph, btrim(p_name), case when p_notify then now() end)
  on conflict (phone) do update
    set whatsapp_consent_at = coalesce(public.customers.whatsapp_consent_at, case when p_notify then now() end)
  returning id into cid;
  begin
    insert into public.appointments (customer_id, customer_name, service_id, starts_at, ends_at, notes,
                                     status, source, decided_at)
    values (cid, btrim(p_name), p_service, p_starts, p_starts + make_interval(mins => dur),
            nullif(btrim(p_notes), ''), 'confirmed', 'manual', now()) returning id into aid;
  exception when exclusion_violation then raise exception 'slot_taken';
  end;
  perform app_private.enqueue(aid, 'confirmed');   -- recorded as 'skipped' when the customer has no consent
  return aid;
end $$;

create function public.admin_update_details(p_id uuid, p_name text, p_notes text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app_private.require_admin();
  update public.appointments set customer_name = btrim(p_name), notes = nullif(btrim(p_notes), '') where id = p_id;
end $$;

-- Block hours/days. Whole days when p_start/p_end are null. Returns how many live appointments it overlaps.
create function public.admin_add_time_off(p_from date, p_to date, p_start time default null,
                                          p_end time default null, p_reason text default null) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare tz text; s timestamptz; e timestamptz;
begin
  perform app_private.require_admin();
  select timezone into tz from public.salon_settings where id = 1;
  if p_start is null or p_end is null then
    s := p_from::timestamp at time zone tz; e := (p_to + 1)::timestamp at time zone tz;
  else
    s := (p_from + p_start) at time zone tz; e := (p_to + p_end) at time zone tz;
  end if;
  if e <= s then raise exception 'invalid_range'; end if;
  insert into public.time_off (starts_at, ends_at, reason) values (s, e, nullif(btrim(p_reason), ''));
  return (select count(*) from public.appointments a
          where a.status in ('pending','confirmed') and tstzrange(a.starts_at, a.ends_at) && tstzrange(s, e));
end $$;

create function public.admin_retry_notification(p_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform app_private.require_admin();
  update public.notifications set status = 'queued', attempts = 0, next_attempt_at = now(), last_error = null
   where id = p_id and status = 'failed';
end $$;

-- ---------- service_role only: used by the notification Edge Functions ----------
create function public.claim_notifications(p_limit int default 20) returns setof public.notifications
language sql security definer set search_path = public, pg_temp as $$
  update public.notifications n set status = 'sending', attempts = attempts + 1, updated_at = now()
  where n.id in (select id from public.notifications
                 where (status = 'queued' and next_attempt_at <= now())
                    or (status = 'failed' and attempts < 5 and next_attempt_at <= now())
                    or (status = 'sending' and updated_at < now() - interval '5 minutes' and attempts < 5)
                 order by created_at limit p_limit for update skip locked)
  returning n.* $$;

-- ---------- security: deny by default, then grant ----------
alter table public.salon_settings   enable row level security;
alter table public.admins           enable row level security;
alter table public.services         enable row level security;
alter table public.business_hours   enable row level security;
alter table public.recurring_breaks enable row level security;
alter table public.time_off         enable row level security;
alter table public.customers        enable row level security;
alter table public.appointments     enable row level security;
alter table public.notifications    enable row level security;

revoke all on all tables in schema public from public, anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- admins edit configuration tables directly (RLS enforces is_admin); appointments/customers only via functions
do $$ declare t text; begin
  foreach t in array array['salon_settings','services','business_hours','recurring_breaks','time_off'] loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy admin_all on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end $$;
grant select on public.notifications to authenticated;
create policy admin_read on public.notifications for select to authenticated using (public.is_admin());
grant select on public.admins to authenticated;
create policy self_read on public.admins for select to authenticated using (user_id = auth.uid());

grant usage on schema public to anon, authenticated;
grant execute on function public.public_settings(), public.public_services(),
  public.public_calendar(uuid, date, date), public.public_slots(uuid, date),
  public.public_create_request(uuid, timestamptz, text, text, text, boolean),
  public.public_booking_status(uuid) to anon, authenticated;
grant execute on function public.is_admin(), public.admin_list_appointments(date, date, text[]),
  public.admin_slots(uuid, date, uuid), public.admin_accept(uuid), public.admin_reject(uuid, text),
  public.admin_cancel(uuid, text), public.admin_reschedule(uuid, timestamptz),
  public.admin_create_appointment(uuid, timestamptz, text, text, text, boolean, boolean),
  public.admin_update_details(uuid, text, text), public.admin_add_time_off(date, date, time, time, text),
  public.admin_retry_notification(uuid) to authenticated;
-- service_role (Edge Functions) bypasses RLS; only it may claim the queue
grant execute on function public.claim_notifications(int) to service_role;

-- Editable defaults: Mon-Sat 09:00-18:00 with a 13:00-14:00 break
insert into public.business_hours (weekday, start_time, end_time) select d, '09:00', '18:00' from generate_series(1, 6) d;
insert into public.recurring_breaks (weekday, start_time, end_time, label)
  select d, '13:00', '14:00', 'Lunch' from generate_series(1, 6) d;
