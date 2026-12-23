#!/usr/bin/env bash
# Runs the DB test-suite against a throw-away local Postgres 16.  Usage: bash supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")"
BIN=/usr/lib/postgresql/16/bin; D=$(mktemp -d); PORT=54999
chown postgres "$D" 2>/dev/null || true
run() { if [ "$(id -u)" = 0 ]; then su postgres -c "$*"; else bash -c "$*"; fi; }
run "$BIN/initdb -D $D/data -A trust >/dev/null"
run "$BIN/pg_ctl -D $D/data -o '-p $PORT -k /tmp' -l $D/log -w start >/dev/null"
trap 'run "$BIN/pg_ctl -D $D/data -m immediate stop >/dev/null"; rm -rf "$D"' EXIT
export PSQL="psql -h /tmp -p $PORT -U postgres -v ON_ERROR_STOP=1 -q"
run "$PSQL -d postgres -c 'create database t'" 
export PSQL="$PSQL -d t"
run "$PSQL -f $PWD/stub_supabase.sql"
run "$PSQL -f $PWD/../migrations/0001_schema.sql"
run "$PSQL -f $PWD/../seed.sql"
run "PSQL='$PSQL' PGPORT=$PORT bash $PWD/tests.sh"
