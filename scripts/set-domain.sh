#!/usr/bin/env bash
# Replace the placeholder domain in public/ (canonical links, sitemap, robots, siteUrl) with your real one, and
# optionally set the public contact email.
# Usage: scripts/set-domain.sh yourdomain.com [hello@yourdomain.com]
# The contact email is optional: without it the site shows no address and links to the contact form instead.
# You can also set it later without code: Supabase → Table Editor → platform_settings → contact_email.
set -euo pipefail
cd "$(dirname "$0")/.."
DOMAIN=${1:?Usage: scripts/set-domain.sh yourdomain.com [hello@yourdomain.com]}
EMAIL=${2:-}
[[ "$DOMAIN" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || { echo "Domain should look like yourdomain.com (no https://, no slash)"; exit 1; }
files=$(grep -rl 'https://example\.com' public/ || true)
for f in $files; do sed -i.bak -e "s#https://example\.com#https://${DOMAIN}#g" "$f" && rm -f "$f.bak"; done
[ -n "$files" ] && { echo "Domain set in:"; echo "$files"; } || echo "Domain already set (no example.com placeholders left)."
if [ -n "$EMAIL" ]; then
  [[ "$EMAIL" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$ ]] || { echo "That doesn't look like an email address"; exit 1; }
  sed -i.bak -E "s#^(  contactEmail: )\"[^\"]*\",#\1\"${EMAIL}\",#" public/config/site.config.js && rm -f public/config/site.config.js.bak
  echo "Contact email set in public/config/site.config.js: $EMAIL"
fi
echo "Review with: git diff -- public"
