#!/usr/bin/env bash
# Point the site at its public address: canonical links, Open Graph URLs, sitemap, robots.txt and SITE.siteUrl.
# Works from any current domain (the example.com placeholder, or e.g. the pages.dev address when you later move to
# a custom domain). Optionally also sets the public contact email.
# Usage: scripts/set-domain.sh yourdomain.com [hello@yourdomain.com]
set -euo pipefail
cd "$(dirname "$0")/.."
DOMAIN=${1:?Usage: scripts/set-domain.sh yourdomain.com [hello@yourdomain.com]}
EMAIL=${2:-}
[[ "$DOMAIN" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || { echo "Domain should look like yourdomain.com (no https://, no slash)"; exit 1; }
CURRENT=$(sed -nE 's#^  siteUrl: "https://([^"/]+)",.*#\1#p' public/config/site.config.js)
[ -n "$CURRENT" ] || { echo "Couldn't read siteUrl from public/config/site.config.js"; exit 1; }
if [ "$CURRENT" = "$DOMAIN" ]; then echo "Domain is already $DOMAIN."; else
  OLD=${CURRENT//./\\.}
  files=$(grep -rlE "https://${OLD}([/\"<]|$)" public/ || true)
  for f in $files; do sed -i.bak -E "s#https://${OLD}([/\"<]|$)#https://${DOMAIN}\1#g" "$f" && rm -f "$f.bak"; done
  echo "Changed https://$CURRENT → https://$DOMAIN in:"; echo "$files"
fi
if [ -n "$EMAIL" ]; then
  [[ "$EMAIL" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$ ]] || { echo "That doesn't look like an email address"; exit 1; }
  sed -i.bak -E "s#^(  contactEmail: )\"[^\"]*\",#\1\"${EMAIL}\",#" public/config/site.config.js && rm -f public/config/site.config.js.bak
  echo "Contact email set in public/config/site.config.js: $EMAIL"
fi
echo "Review with: git diff -- public"
