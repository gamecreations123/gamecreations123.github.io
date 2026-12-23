#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
$PSQL -f tests.sql
# ===== 10. two simultaneous requests for the same time: exactly one may win =====
$PSQL -tA <<'SQL' > /tmp/conc_setup.txt
select id from public.services where name='Manicure';
select ((current_date + 30) + ((3 - extract(dow from current_date + 30)::int + 7) % 7));
SQL
SVC=$(sed -n 1p /tmp/conc_setup.txt); DAY=$(sed -n 2p /tmp/conc_setup.txt)
REQ="select public.public_create_request('$SVC', (date '$DAY' + time '10:00') at time zone 'Europe/Madrid'"
# session A opens a transaction, inserts, and holds it open 3 s; session B starts 1 s later on the same time
( echo "begin; set role anon; $REQ, 'Racer One', '+34611000001', null, true);"; echo "select pg_sleep(3); commit;" ) | $PSQL > /tmp/conc_a.txt 2>&1 &
sleep 1
$PSQL -c "set role anon; $REQ, 'Racer Two', '+34611000002', null, true);" > /tmp/conc_b.txt 2>&1 || true
wait
grep -q "slot_taken" /tmp/conc_b.txt || { echo "FAIL: second simultaneous request was not rejected"; cat /tmp/conc_a.txt /tmp/conc_b.txt; exit 1; }
N=$($PSQL -tA -c "select count(*) from public.appointments where customer_name like 'Racer%' and status in ('pending','confirmed')")
[ "$N" = "1" ] || { echo "FAIL: expected exactly 1 live booking, found $N"; exit 1; }
# 30 parallel requests for one slot -> exactly 1 succeeds
for i in $(seq 1 30); do
  ( $PSQL -tA -c "set role anon; select public.public_create_request('$SVC', (date '$DAY' + time '15:00') at time zone 'Europe/Madrid', 'Par $i', '+3462200$(printf %04d $i)', null, true)" >/tmp/par_$i.txt 2>&1 || true ) &
done; wait
N=$($PSQL -tA -c "select count(*) from public.appointments where customer_name like 'Par %' and status in ('pending','confirmed')")
[ "$N" = "1" ] || { echo "FAIL: 30 parallel requests created $N live bookings"; exit 1; }
echo "CONCURRENCY TESTS PASSED (1 of 2 raced, 1 of 30 parallel)"
