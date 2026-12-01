#!/usr/bin/env bash
# Type-checks every Edge Function and runs tests/functions/ with Deno (https://deno.com).
# Install Deno once: curl -fsSL https://deno.land/install.sh | sh   (or: brew install deno)
set -euo pipefail
cd "$(dirname "$0")/.."
DENO=${DENO:-deno}
"$DENO" check supabase/functions/*/index.ts
"$DENO" test --allow-env --allow-read=. tests/functions/
