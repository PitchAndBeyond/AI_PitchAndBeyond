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

# Production-like check: Supabase's GitHub integration applies each migration in its own transaction and does
# NOT run seed.sql. Apply migrations only, each with -1 (single transaction), and confirm the business data exists.
PROD=apb_prod_$$
psql -q -c "create database $PROD"
trap 'psql -q -c "drop database if exists $DB"; psql -q -c "drop database if exists $PROD"' EXIT
psql -q -v ON_ERROR_STOP=1 -d $PROD -f tests/db/supabase_stub.sql
for f in supabase/migrations/*.sql; do psql -q -v ON_ERROR_STOP=1 -1 -d $PROD -f "$f" >/dev/null; done
psql -q -v ON_ERROR_STOP=1 -d $PROD -c "do \$\$ begin
  assert (select count(*) from public.events) = 21, 'production apply: expected 21 events';
  -- 3 Founding Season Pitch Nights × 3 types (migration 14) + 9 regular Pitch Nights × 3 + 9 Beyond Connections × 1 (migration 27)
  assert (select count(*) from public.ticket_types) = 45, 'production apply: expected 45 ticket types';
  assert (select count(*) from public.ticket_types t join public.events e on e.id = t.event_id where t.kind = 'general'
          and ((e.planned_month < '2027-04-01' and t.price_cents = 2900 and t.vip_price_cents is null)
            or (e.event_type = 'AI Pitch Night' and e.planned_month >= '2027-04-01' and t.price_cents = 4900 and t.vip_price_cents = 3900)
            or (e.event_type = 'Beyond Connections' and t.price_cents = 2900 and t.vip_price_cents = 1900))) = 21, 'production apply: prices';
  assert (select count(*) from public.event_agenda_items) = 132, 'production apply: expected 132 agenda items';
  assert (select count(*) from public.platform_settings) >= 6, 'production apply: settings missing';
  assert (select count(*) from public.cities where show_on_roadmap) = 15 and (select count(distinct country_code) from public.cities where show_on_roadmap) = 6
     and (select count(*) from public.cities where is_active) = 1, 'production apply: 15 roadmap markets in 6 countries (Boston the only operating city)';
  assert (select value->>'linkedin' from public.platform_settings where key = 'social') = 'https://www.linkedin.com/company/ai-pitch-beyond/', 'production apply: LinkedIn page';
end \$\$;"
echo " PRODUCTION-LIKE APPLY (migrations only, no seed) PASSED"
