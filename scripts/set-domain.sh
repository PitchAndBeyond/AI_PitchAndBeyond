#!/usr/bin/env bash
# Replace the placeholder domain/email in public/ with your real ones.
# Usage: scripts/set-domain.sh yourdomain.com hello@yourdomain.com
# Safe to read first: it only edits files inside public/ and shows you what changed (git diff).
set -euo pipefail
cd "$(dirname "$0")/.."
DOMAIN=${1:?Usage: scripts/set-domain.sh yourdomain.com hello@yourdomain.com}
EMAIL=${2:?Usage: scripts/set-domain.sh yourdomain.com hello@yourdomain.com}
[[ "$DOMAIN" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || { echo "Domain should look like yourdomain.com (no https://, no slash)"; exit 1; }
[[ "$EMAIL" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$ ]] || { echo "That doesn't look like an email address"; exit 1; }
files=$(grep -rlE 'hello@example\.com|https://example\.com' public/ || true)
[ -n "$files" ] || { echo "Nothing to change: no example.com placeholders left in public/"; exit 0; }
for f in $files; do
  sed -i.bak -e "s#hello@example\.com#${EMAIL}#g" -e "s#https://example\.com#https://${DOMAIN}#g" "$f" && rm -f "$f.bak"
done
echo "Updated:"; echo "$files"
echo "Also set contact_email in the database (see DEPLOYMENT.md, step 9) so the footer matches."
