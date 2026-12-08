#!/usr/bin/env bash
# End-to-end UI tests: real Postgres + real PostgREST + the real HTML/JS, driven by Playwright (Chromium).
# Needs: postgres 16, PostgREST binary at $POSTGREST (default /tmp/postgrest-bin), node + playwright.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$(cd "$HERE/../../.." && pwd)"
BIN=/usr/lib/postgresql/16/bin; D=$(mktemp -d); PG=54998; REST=54997; WEB=54321; SECRET="test-secret-test-secret-test-secret-12345"
POSTGREST=${POSTGREST:-/tmp/postgrest-bin}
as_pg() { if [ "$(id -u)" = 0 ]; then su postgres -c "$*"; else bash -c "$*"; fi; }
chown postgres "$D" 2>/dev/null || true; chmod 755 "$D"
as_pg "$BIN/initdb -D $D/data -A trust >/dev/null"
as_pg "$BIN/pg_ctl -D $D/data -o '-p $PG -k /tmp' -l $D/log -w start >/dev/null"
PIDS=""; trap 'kill $PIDS 2>/dev/null; as_pg "$BIN/pg_ctl -D $D/data -m immediate stop >/dev/null"; rm -rf "$D"' EXIT
PSQL="psql -h /tmp -p $PG -U postgres -v ON_ERROR_STOP=1 -q"
as_pg "$PSQL -d postgres -c 'create database t'"; PSQL="$PSQL -d t"
as_pg "$PSQL -f $HERE/../stub_supabase.sql -f $ROOT/supabase/migrations/0001_schema.sql -f $ROOT/supabase/seed.sql"
as_pg "$PSQL -c \"create role authenticator login noinherit; grant anon, authenticated, service_role to authenticator;
  insert into auth.users (id,email) values ('11111111-1111-1111-1111-111111111111','owner@salon.test'),('22222222-2222-2222-2222-222222222222','stranger@x.test');
  insert into public.admins values ('11111111-1111-1111-1111-111111111111');
  update public.salon_settings set timezone='Europe/Madrid', name='Maison Aurora', tagline='Hair · Nails · Skin', phone='+34 600 000 000', address='Calle Mayor 1', currency='EUR';\""
cat > $D/pgrst.conf <<CONF
db-uri = "postgres://authenticator@127.0.0.1:$PG/t"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "$SECRET"
server-port = $REST
CONF
"$POSTGREST" $D/pgrst.conf >$D/pgrst.log 2>&1 & PIDS="$!"
node "$HERE/shim.mjs" "$ROOT" $WEB $REST "$SECRET" >$D/shim.log 2>&1 & PIDS="$PIDS $!"
for i in $(seq 1 40); do curl -sf "http://localhost:$WEB/salon/config.js" >/dev/null && curl -s "http://localhost:$WEB/rest/v1/rpc/public_settings" -X POST -H 'content-type: application/json' -d '{}' | grep -q Maison && break; sleep .5; done
export BASE="http://localhost:$WEB" PSQL_CMD="$PSQL -tA" SHOTS="${SHOTS:-$D/shots}"; mkdir -p "$SHOTS"
as_pg true; chmod 777 "$SHOTS" 2>/dev/null || true
export PSQL_RUN="su postgres -c"; [ "$(id -u)" != 0 ] && export PSQL_RUN="bash -c"
(cd "$HERE" && node e2e.mjs) ; RC=$?
[ -n "${KEEP_SHOTS:-}" ] && cp -r "$SHOTS" "$KEEP_SHOTS"
exit $RC
