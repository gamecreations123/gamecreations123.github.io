\set ON_ERROR_STOP 1
\pset tuples_only on
create schema t; grant usage on schema t to public;
-- fails(sql, expected message fragment): the statement must raise an error containing the fragment
create function t.fails(q text, expect text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if position(expect in sqlerrm) = 0 then raise exception 'wrong error for [%]: got "%", wanted "%"', q, sqlerrm, expect; end if;
    return;
  end;
  raise exception 'expected failure "%" but succeeded: %', expect, q;
end $$;
grant execute on function t.fails(text, text) to public;

-- fixtures
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'owner@salon.test'),
                                        ('22222222-2222-2222-2222-222222222222', 'stranger@x.test');
insert into public.admins (user_id) values ('11111111-1111-1111-1111-111111111111');
update public.salon_settings set timezone = 'Europe/Madrid', name = 'Test Salon', min_notice_hours = 2;
select ((current_date + 10) + ((2 - extract(dow from current_date + 10)::int + 7) % 7)) as tue \gset
select set_config('t.tue', :'tue', false) \gset _
select (:'tue'::date - 2) as sun \gset
select set_config('t.sun', :'sun', false) \gset _
select (:'tue'::date + 1) as wed \gset
select set_config('t.wed', :'wed', false) \gset _
select (:'tue'::date + 2) as thu \gset
select set_config('t.thu', :'thu', false) \gset _
select (:'tue'::date + 3) as fri \gset
select set_config('t.fri', :'fri', false) \gset _
select id as svc from public.services where name = 'Haircut & Styling' \gset
select set_config('t.svc', :'svc', false) \gset _
select id as svc_long from public.services where name = 'Balayage Colour' \gset
select set_config('t.svc_long', :'svc_long', false) \gset _
create function t.at(d date, tm time) returns timestamptz language sql stable
as $$ select (d + tm) at time zone 'Europe/Madrid' $$;
grant execute on function t.at(date, time) to public;

-- ============ 1. customers see availability, never personal data ============
set role anon;
do $$ declare n int; r record; begin
  assert (select count(*) from public.public_services()) = 4, 'services visible';
  assert (public.public_settings()->>'name') = 'Test Salon', 'settings visible';
  select state into r from public.public_calendar(current_setting('t.svc')::uuid, current_setting('t.tue')::date, current_setting('t.tue')::date); assert r.state = 'available', 'tue available: '||r.state;
  select state into r from public.public_calendar(current_setting('t.svc')::uuid, current_setting('t.sun')::date, current_setting('t.sun')::date); assert r.state = 'closed', 'sunday closed';
  select state into r from public.public_calendar(current_setting('t.svc')::uuid, current_date - 3, current_date - 3); assert r.state = 'unavailable', 'past';
  select state into r from public.public_calendar(current_setting('t.svc')::uuid, current_date + 200, current_date + 200); assert r.state = 'unavailable', 'beyond horizon';
  -- slots: 09:00 start, no slot overlapping the 13:00-14:00 break, last 60-min slot starts 17:00
  select count(*) into n from public.public_slots(current_setting('t.svc')::uuid, current_setting('t.tue')::date) s where (s at time zone 'Europe/Madrid')::time = '09:00'; assert n = 1, '09:00 offered';
  select count(*) into n from public.public_slots(current_setting('t.svc')::uuid, current_setting('t.tue')::date) s where (s at time zone 'Europe/Madrid')::time between '12:15' and '13:45'; assert n = 0, 'break respected';
  select count(*) into n from public.public_slots(current_setting('t.svc')::uuid, current_setting('t.tue')::date) s where (s at time zone 'Europe/Madrid')::time = '17:00'; assert n = 1, '17:00 fits';
  select count(*) into n from public.public_slots(current_setting('t.svc')::uuid, current_setting('t.tue')::date) s where (s at time zone 'Europe/Madrid')::time = '17:15'; assert n = 0, '17:15 would end after closing';
  select count(*) into n from public.public_slots(current_setting('t.svc_long')::uuid, current_setting('t.tue')::date) s where (s at time zone 'Europe/Madrid')::time = '10:30'; assert n = 0, '3h service cannot span the break';
  select count(*) into n from public.public_slots(current_setting('t.svc')::uuid, current_setting('t.sun')::date); assert n = 0, 'no slots on closed day';
end $$;
-- ============ 11. unauthorized visitors cannot read anything private ============
select t.fails('select * from public.appointments', 'permission denied');
select t.fails('select * from public.customers', 'permission denied');
select t.fails('select * from public.notifications', 'permission denied');
select t.fails('select * from public.admins', 'permission denied');
select t.fails('select * from public.services', 'permission denied');
select t.fails('select * from public.time_off', 'permission denied');
select t.fails('update public.salon_settings set name = ''hacked''', 'permission denied');
select t.fails('insert into public.appointments (customer_id,customer_name,service_id,starts_at,ends_at,hold) values (gen_random_uuid(),''x'',gen_random_uuid(),now(),now(),tstzrange(now(),now()))', 'permission denied');
select t.fails('select * from public.admin_list_appointments()', 'permission denied');
select t.fails('select public.admin_accept(gen_random_uuid())', 'permission denied');
select t.fails('select * from public.claim_notifications(5)', 'permission denied');
select t.fails('select * from app_private.slots(gen_random_uuid(), current_date)', 'permission denied');
-- ============ 9. bookings that must be refused ============
select t.fails(format('select public.public_create_request(%L, t.at(%L,''13:00''), ''Ana Ruiz'', ''+34600111222'', null, true)', :'svc', :'tue'), 'slot_unavailable');   -- break
select t.fails(format('select public.public_create_request(%L, t.at(%L,''10:00''), ''Ana Ruiz'', ''+34600111222'', null, true)', :'svc', :'sun'), 'slot_unavailable');   -- closed day
select t.fails(format('select public.public_create_request(%L, t.at(%L,''10:07''), ''Ana Ruiz'', ''+34600111222'', null, true)', :'svc', :'tue'), 'slot_unavailable');   -- off-grid
select t.fails(format('select public.public_create_request(%L, now() - interval ''1 day'', ''Ana Ruiz'', ''+34600111222'', null, true)', :'svc'), 'slot_unavailable');   -- past
select t.fails(format('select public.public_create_request(%L, t.at(%L,''10:00''), ''Ana Ruiz'', ''600111222'', null, true)', :'svc', :'tue'), 'invalid_phone');       -- no country code
select t.fails(format('select public.public_create_request(%L, t.at(%L,''10:00''), ''A'', ''+34600111222'', null, true)', :'svc', :'tue'), 'invalid_name');
select t.fails(format('select public.public_create_request(%L, t.at(%L,''10:00''), ''Ana Ruiz'', ''+34600111222'', null, false)', :'svc', :'tue'), 'consent_required');
select t.fails(format('select public.public_create_request(gen_random_uuid(), t.at(%L,''10:00''), ''Ana Ruiz'', ''+34600111222'', null, true)', :'tue'), 'invalid_service');
-- ============ 1/3. customer submits a booking ============
select (public.public_create_request(:'svc', t.at(:'tue','10:00'), 'Ana Ruiz', '+34 600 111 222', 'First time', true))->>'token' as tok1 \gset
select set_config('t.tok1', :'tok1', false) \gset _
select (public.public_create_request(:'svc', t.at(:'tue','11:00'), 'Bea Soto', '+34600333444', null, true))->>'token' as tok2 \gset
select set_config('t.tok2', :'tok2', false) \gset _
select (public.public_create_request(:'svc', t.at(:'tue','15:00'), 'Eva Gil', '+34600555666', null, true))->>'token' as tok3 \gset
select set_config('t.tok3', :'tok3', false) \gset _
do $$ declare n int; begin
  -- booked + overlapping times disappear from availability
  select count(*) into n from public.public_slots(current_setting('t.svc')::uuid, current_setting('t.tue')::date) s where (s at time zone 'Europe/Madrid')::time in ('09:15','09:45','10:00','10:30','11:00','11:45'); assert n = 0, 'taken slots hidden (got '||n||')';
  select count(*) into n from public.public_slots(current_setting('t.svc')::uuid, current_setting('t.tue')::date) s where (s at time zone 'Europe/Madrid')::time in ('09:00','12:00'); assert n = 2, 'adjacent slots still free';
  assert (public.public_booking_status(current_setting('t.tok1')::uuid)->>'status') = 'pending', 'customer sees pending';
  assert public.public_booking_status(gen_random_uuid()) is null, 'unknown token reveals nothing';
  assert not (public.public_booking_status(current_setting('t.tok1')::uuid)::text like '%Ana%' or public.public_booking_status(current_setting('t.tok1')::uuid)::text like '%600%'), 'status leaks no personal data';
end $$;
select t.fails(format('select public.public_create_request(%L, t.at(%L,''10:00''), ''Zoe Ray'', ''+34600999000'', null, true)', :'svc', :'tue'), 'slot_unavailable'); -- already requested
reset role;
-- DB-level guarantee, independent of the functions: even a superuser cannot create an overlap
select t.fails(format($q$insert into public.appointments (customer_id,customer_name,service_id,starts_at,ends_at,status)
  select customer_id,'Dup Dup',service_id,starts_at + interval '30 minutes',ends_at + interval '30 minutes','confirmed' from public.appointments where public_token=%L$q$, :'tok1'), 'no_overlap');
-- existing customer's name can't be overwritten through the public form
set role anon;
select public.public_create_request(:'svc', t.at(:'wed','10:00'), 'Mallory Fake', '+34600111222', null, true) \gset
reset role;
do $$ begin assert (select full_name from public.customers where phone = '+34600111222') = 'Ana Ruiz', 'name overwritten'; end $$;
update public.appointments set status = 'cancelled' where customer_name = 'Mallory Fake';

-- ============ 2. admin receives the request; strangers cannot ============
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
set role authenticated;
select t.fails('select * from public.admin_list_appointments()', 'forbidden');
select t.fails('select public.admin_accept(gen_random_uuid())', 'forbidden');
select t.fails('select public.admin_create_appointment(gen_random_uuid(), now(), ''Xx'', ''+34600111222'')', 'forbidden');
do $$ begin
  assert (select count(*) from public.services) = 0, 'non-admin sees no services rows';
  update public.salon_settings set name = 'hacked'; -- RLS: matches 0 rows
  assert (select count(*) from public.admins) = 0, 'non-admin sees no admins';
end $$;
select t.fails('select * from public.customers', 'permission denied');
reset role;
do $$ begin assert (select name from public.salon_settings) = 'Test Salon', 'stranger could not edit settings'; end $$;

select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
set role authenticated;
select id as a1 from public.admin_list_appointments(null, null, array['pending']) where customer_name = 'Ana Ruiz' \gset
select set_config('t.a1', :'a1', false) \gset _
select id as a2 from public.admin_list_appointments(null, null, array['pending']) where customer_name = 'Bea Soto' \gset
select set_config('t.a2', :'a2', false) \gset _
select id as a3 from public.admin_list_appointments(null, null, array['pending']) where customer_name = 'Eva Gil' \gset
select set_config('t.a3', :'a3', false) \gset _
do $$ declare r record; begin
  select * into r from public.admin_list_appointments(current_setting('t.tue')::date, current_setting('t.tue')::date) where customer_name = 'Ana Ruiz';
  assert r.phone = '+34600111222' and r.notes = 'First time' and r.service_name = 'Haircut & Styling' and r.status = 'pending'
     and r.created_at is not null, 'admin sees every field';
  assert (select count(*) from public.admin_list_appointments(current_setting('t.tue')::date, current_setting('t.tue')::date)) = 3, 'date filter in salon tz';
end $$;
-- ============ 3/4. admin accepts: confirmed + notification queued ============
select public.admin_accept(:'a1');
do $$ declare n record; begin
  assert (select status from public.admin_list_appointments() where id = current_setting('t.a1')::uuid) = 'confirmed', 'confirmed';
  select * into n from public.notifications where appointment_id = current_setting('t.a1')::uuid;
  assert n.kind = 'confirmed' and n.status = 'queued' and n.to_phone = '+34600111222', 'confirmation queued';
  assert n.payload->>'name' = 'Ana Ruiz' and n.payload->>'salon' = 'Test Salon' and n.payload->>'service' = 'Haircut & Styling', 'payload';
  assert (select count(*) from public.notifications where appointment_id = current_setting('t.a1')::uuid) = 1, 'one notification';
end $$;
select t.fails(format('select public.admin_accept(%L)', :'a1'), 'invalid_status');          -- double accept
-- ============ 5/6. reject ============
select public.admin_reject(:'a2', 'Fully booked that hour');
do $$ declare s text; begin
  assert (select status from public.admin_list_appointments() where id = current_setting('t.a2')::uuid) = 'rejected', 'rejected';
  select kind||':'||status into s from public.notifications where appointment_id = current_setting('t.a2')::uuid; assert s = 'rejected:queued', 'rejection queued';
end $$;
reset role; set role anon;
do $$ declare n int; begin select count(*) into n from public.public_slots(current_setting('t.svc')::uuid, current_setting('t.tue')::date) s where (s at time zone 'Europe/Madrid')::time = '11:00'; assert n = 1, 'rejected slot is free again'; end $$;
reset role; set role authenticated;
-- ============ 7/8. reschedule + calendar update ============
select public.admin_reschedule(:'a1', t.at(:'wed','16:00'));
do $$ declare n record; begin
  assert (select starts_at from public.admin_list_appointments() where id = current_setting('t.a1')::uuid) = t.at(current_setting('t.wed')::date,'16:00'), 'moved';
  assert (select count(*) from public.admin_list_appointments(current_setting('t.tue')::date, current_setting('t.tue')::date) where id = current_setting('t.a1')::uuid) = 0, 'gone from old day';
  assert (select count(*) from public.admin_list_appointments(current_setting('t.wed')::date, current_setting('t.wed')::date) where id = current_setting('t.a1')::uuid) = 1, 'present on new day';
  select * into n from public.notifications where appointment_id = current_setting('t.a1')::uuid and kind = 'rescheduled';
  assert n.status = 'queued' and (n.payload->>'starts_at')::timestamptz = t.at(current_setting('t.wed')::date,'16:00')
     and (n.payload->>'old_starts_at')::timestamptz = t.at(current_setting('t.tue')::date,'10:00'), 'reschedule payload has new + old time';
  assert (select count(*) from public.admin_slots(current_setting('t.svc')::uuid, current_setting('t.wed')::date) s where (s at time zone 'Europe/Madrid')::time = '16:00') = 0, 'new time now taken';
  assert (select count(*) from public.admin_slots(current_setting('t.svc')::uuid, current_setting('t.tue')::date) s where (s at time zone 'Europe/Madrid')::time = '10:00') = 1, 'old time free';
end $$;
select t.fails(format('select public.admin_reschedule(%L, t.at(%L,''13:00''))', :'a1', :'wed'), 'slot_unavailable');   -- into break
-- ============ 11b. accept must re-verify availability ============
-- (a) admin blocks the day after the request arrived
select public.admin_add_time_off(:'thu', :'thu', null, null, 'Holiday');
reset role; set role anon;
select public.public_create_request(:'svc', t.at(:'fri','10:00'), 'Fay Lee', '+34600777888', null, true) \gset
reset role; set role authenticated;
select id as a4 from public.admin_list_appointments(:'fri', :'fri') where customer_name = 'Fay Lee' \gset
select set_config('t.a4', :'a4', false) \gset _
do $$ declare n int; begin
  select public.admin_add_time_off(current_setting('t.fri')::date, current_setting('t.fri')::date, '09:30', '10:30', 'Dentist') into n; assert n = 1, 'warns about 1 affected appointment';
end $$;
select t.fails(format('select public.admin_accept(%L)', :'a4'), 'slot_unavailable');
do $$ begin assert (select status from public.admin_list_appointments() where id = current_setting('t.a4')::uuid) = 'pending', 'stays pending'; assert (select count(*) from public.notifications where appointment_id = current_setting('t.a4')::uuid) = 0, 'no notification'; end $$;
reset role; set role anon;
select t.fails(format('select public.public_create_request(%L, t.at(%L,''09:00''), ''Gus Poe'', ''+34600121212'', null, true)', :'svc', :'thu'), 'slot_unavailable'); -- holiday
do $$ begin assert (select state from public.public_calendar(current_setting('t.svc')::uuid, current_setting('t.thu')::date, current_setting('t.thu')::date)) = 'unavailable', 'holiday shown unavailable'; end $$;
reset role;
-- (b) pending hold expires, another customer takes the time, admin accept must refuse
update public.appointments set expires_at = now() - interval '1 minute' where id = :'a3';
set role anon;
select public.public_create_request(:'svc', t.at(:'tue','15:00'), 'Hal Moe', '+34600343434', null, true) \gset
reset role; set role authenticated;
select t.fails(format('select public.admin_accept(%L)', :'a3'), 'slot_unavailable');
do $$ begin assert (select status from public.admin_list_appointments() where id = current_setting('t.a3')::uuid) = 'expired', 'first request expired'; end $$;
-- ============ cancel, manual booking, consent ============
select public.admin_cancel(:'a1', 'Customer called');
do $$ begin assert (select kind from public.notifications where appointment_id = current_setting('t.a1')::uuid order by created_at desc limit 1) = 'cancelled', 'cancel notice'; end $$;
select public.admin_create_appointment(:'svc', t.at(:'wed','10:00'), 'Walk In', '+34600454545', 'phone call', false) as m1 \gset
select set_config('t.m1', :'m1', false) \gset _
select public.admin_create_appointment(:'svc', t.at(:'wed','12:00'), 'Consented', '+34600565656', null, true) as m2 \gset
select set_config('t.m2', :'m2', false) \gset _
do $$ begin
  assert (select status||source from public.admin_list_appointments() where id = current_setting('t.m1')::uuid) = 'confirmedmanual', 'manual is confirmed';
  assert (select status from public.notifications where appointment_id = current_setting('t.m1')::uuid) = 'skipped', 'no consent -> recorded as skipped, never faked';
  assert (select status from public.notifications where appointment_id = current_setting('t.m2')::uuid) = 'queued', 'consent -> queued';
end $$;
select t.fails(format('select public.admin_create_appointment(%L, t.at(%L,''10:30''), ''Over Lap'', ''+34600676767'')', :'svc', :'wed'), 'slot_unavailable');
select t.fails(format('select public.admin_create_appointment(%L, t.at(%L,''10:30''), ''Over Lap'', ''+34600676767'', null, false, true)', :'svc', :'wed'), 'slot_taken'); -- override still can't overlap
-- ============ notification queue: only service_role claims; retry/backoff ============
reset role; set role service_role;
do $$ declare n int; begin
  select count(*) into n from public.claim_notifications(50); assert n = 5, 'claimed 5 queued notifications (confirmed, rejected, rescheduled, cancelled, manual), got '||n;
  assert (select count(*) from public.claim_notifications(50)) = 0, 'claimed rows not handed out twice';
end $$;
reset role;
update public.notifications set status = 'failed', attempts = 1, next_attempt_at = now() - interval '1 second', last_error = 'x' where kind = 'confirmed' and status = 'sending';
set role service_role;
do $$ begin assert (select count(*) from public.claim_notifications(50)) >= 1, 'failed rows are retried'; end $$;
reset role;
update public.notifications set status = 'failed', attempts = 5, next_attempt_at = now() - interval '1 second';
set role service_role;
do $$ begin assert (select count(*) from public.claim_notifications(50)) = 0, 'gives up after 5 attempts'; end $$;
reset role; set role authenticated;
select id as nid from public.notifications limit 1 \gset
select set_config('t.nid', :'nid', false) \gset _
select public.admin_retry_notification(:'nid');
do $$ begin assert (select status from public.notifications where id = current_setting('t.nid')::uuid) = 'queued', 'admin can retry'; end $$;
reset role;
-- ============ abuse guard + buffer ============
set role anon;
select public.public_create_request(:'svc', t.at(:'tue','09:00'), 'Spam Bot', '+34600999999', null, true);
select public.public_create_request(:'svc', t.at(:'tue','12:00'), 'Spam Bot', '+34600999999', null, true);
select public.public_create_request(:'svc', t.at(:'tue','16:00'), 'Spam Bot', '+34600999999', null, true);
select t.fails(format('select public.public_create_request(%L, t.at(%L,''17:00''), ''Spam Bot'', ''+34600999999'', null, true)', :'svc', :'tue'), 'too_many_requests');
reset role;
update public.salon_settings set buffer_min = 15;
select (:'tue'::date + 7) as tue2 \gset
select set_config('t.tue2', :'tue2', false) \gset _
set role anon;
select public.public_create_request(:'svc', t.at(:'tue2','09:00'), 'Buffer One', '+34600808080', null, true) \gset
do $$ declare n int; begin   -- 09:00-10:00 booked + 15 min buffer: 10:00 is blocked, 10:15 is free
  select count(*) into n from public.public_slots(current_setting('t.svc')::uuid, current_setting('t.tue2')::date) s where (s at time zone 'Europe/Madrid')::time = '10:00'; assert n = 0, 'buffer blocks 10:00';
  select count(*) into n from public.public_slots(current_setting('t.svc')::uuid, current_setting('t.tue2')::date) s where (s at time zone 'Europe/Madrid')::time = '10:15'; assert n = 1, '10:15 free';
  select count(*) into n from public.public_slots(current_setting('t.svc')::uuid, current_setting('t.tue2')::date) s where (s at time zone 'Europe/Madrid')::time = '08:00'; assert n = 0, 'sanity';
end $$;
reset role;
update public.salon_settings set buffer_min = 0;
\echo ALL SQL TESTS PASSED
