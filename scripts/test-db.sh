#!/usr/bin/env bash
# Runs migrations + seed + all database tests against a throwaway local Postgres (needs psql).
# Usage: PGHOST=/tmp PGPORT=5499 PGUSER=postgres scripts/test-db.sh
# Test order: security.test.sql first (it checks fresh-database counts), then NN_*.test.sql in order.
set -euo pipefail
cd "$(dirname "$0")/.."
DB=apb_test_$$
psql -q -c "create database $DB"
trap 'psql -q -c "drop database if exists $DB"' EXIT
psql -q -v ON_ERROR_STOP=1 -d $DB -f tests/db/supabase_stub.sql
for f in supabase/migrations/*.sql; do psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f"; done
psql -q -v ON_ERROR_STOP=1 -d $DB -f supabase/seed.sql
for f in tests/db/security.test.sql tests/db/[0-9]*.test.sql; do
  [ -e "$f" ] || continue
  echo "== $f"
  psql -q -v ON_ERROR_STOP=1 -d $DB -f "$f"
done
