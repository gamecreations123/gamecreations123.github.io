#!/usr/bin/env bash
# Local test stack for the Bukhara QR menu. Nothing here touches your real Supabase project.
#   tests/run-local.sh db    → throwaway Postgres + schema.sql + database tests
#   tests/run-local.sh e2e   → the above + PostgREST + fake Supabase gateway + Playwright full flow
# Needs: Postgres 14+ binaries, Node 18+, and for e2e a PostgREST binary in $POSTGREST (or on PATH).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$(cd "$HERE/.." && pwd)"
WORK="$(mktemp -d)"   # removed again on exit
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
PORT=54329
RUNAS=(); [ "$(id -u)" = 0 ] && RUNAS=(runuser -u postgres --)   # postgres refuses to run as root
chmod 777 "$WORK"

cleanup() { [ -n "${PIDS:-}" ] && kill $PIDS 2>/dev/null || true; "${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$WORK/pg" stop -m immediate >/dev/null 2>&1 || true; [ -n "${KEEP:-}" ] && echo "logs kept in $WORK" || rm -rf "$WORK"; }
trap cleanup EXIT

"${RUNAS[@]}" "$PGBIN/initdb" -D "$WORK/pg" -U postgres --auth=trust >/dev/null
"${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$WORK/pg" -o "-p $PORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" start >/dev/null
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $PORT -U postgres -d postgres)
"${PSQL[@]}" -f "$HERE/supabase-shim.sql" >/dev/null
"${PSQL[@]}" -f "$APP/supabase/schema.sql" >/dev/null
echo "schema.sql applied"

if [ "${1:-db}" = db ]; then
  "${PSQL[@]}" -f "$HERE/db.test.sql" 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
  exit 0
fi

# ---- e2e: same schema, fresh data (no db.test.sql), plus the owner account
"${PSQL[@]}" -c "insert into auth.users (id, email, password) values ('00000000-0000-0000-0000-00000000000a', 'owner@test.local', 'owner-pass');
                 insert into public.admins values ('00000000-0000-0000-0000-00000000000a');
                 -- the server refuses orders outside opening hours; keep the test independent of the time it runs at
                 update public.branches set hours = '[[0,1440],[0,1440],[0,1440],[0,1440],[0,1440],[0,1440],[0,1440]]';" >/dev/null
"${PSQL[@]}" -f "$HERE/realtime-shim.sql" >/dev/null

export JWT_SECRET="local-test-secret-local-test-secret-123"
cat > "$WORK/postgrest.conf" <<EOF
db-uri = "postgres://authenticator:authenticator@127.0.0.1:$PORT/postgres"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "$JWT_SECRET"
server-port = 54330
server-host = "127.0.0.1"
EOF
"${POSTGREST:-postgrest}" "$WORK/postgrest.conf" > "$WORK/postgrest.log" 2>&1 & PIDS="$!"
PGURL="postgres://postgres@127.0.0.1:$PORT/postgres" PGRST=http://127.0.0.1:54330 SITE="$(dirname "$APP")" \
  node "$HERE/fake-supabase.mjs" > "$WORK/gateway.log" 2>&1 & PIDS="$PIDS $!"
sleep 2
node "$HERE/${E2E:-e2e.mjs}"
