#!/usr/bin/env bash
# Browser checks with Playwright + Chromium (no build step; Playwright is only a test tool).
# One-time install if you don't have it: npm i -g playwright && npx playwright install chromium
set -euo pipefail
cd "$(dirname "$0")/.."
node tests/browser/preview.test.mjs
node tests/browser/connected.test.mjs
node tests/browser/payments.test.mjs
node tests/browser/vip.test.mjs
node tests/browser/passkeys.test.mjs
node tests/browser/partners.test.mjs
node tests/browser/site-fixes.test.mjs
node tests/browser/media.test.mjs
node tests/browser/roadmap.test.mjs
node tests/browser/navigation.test.mjs
node tests/browser/operations.test.mjs
node tests/browser/affiliates.test.mjs
node tests/browser/managing-partners.test.mjs
node tests/browser/idle.test.mjs
