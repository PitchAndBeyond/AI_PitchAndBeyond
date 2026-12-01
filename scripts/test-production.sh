#!/usr/bin/env bash
# READ-ONLY checks against the live Supabase project and Cloudflare site (uses only the public publishable key).
#   1. scripts/check-production.mjs   database security, functions deployed, CORS, secrets presence, Auth, headers
#   2. tests/browser/production.test.mjs   real browser on the live origin: pages load data from Supabase
# Add --live to test the deployed files as-is (default: this checkout's files served with the live site's headers).
set -uo pipefail
cd "$(dirname "$0")/.."
node scripts/check-production.mjs; a=$?
node tests/browser/production.test.mjs "$@"; b=$?
exit $(( a || b ))
