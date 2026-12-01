# CLAUDE.md — AI Pitch & Beyond

Website + event platform for AI Pitch & Beyond (Boston, launching January 2027).
Read `README.md` (architecture + progress checklist) and `docs/MASTER_SPEC.md` (product spec) before changing anything.
If the spec conflicts with these conventions, these conventions win; ask the owner if it matters.

## Frontend
- Plain HTML, CSS and vanilla JS ES modules. No build step, no npm for the frontend, no frameworks. Only `public/` is deployed.
- Reuse, don't duplicate: `assets/js/layout.js` (header/footer), `assets/css/main.css` tokens and components,
  `assets/js/util.js` (`esc()` for ALL dynamic HTML), `assets/js/data.js` and `assets/js/supabase.js`.
- Preview mode must keep working: with no Supabase config, pages render from fallback data and forms show a clear
  "not connected yet" message.

## Database
- One new migration file per change in `supabase/migrations/`. Never edit an applied migration.
- UUID PKs, `timestamptz`, money as integer cents. RLS enabled on every table.
- Every new table gets negative tests in `tests/db/` (anon, standard user, wrong city manager).
- Run tests after every migration: start a local Postgres, then
  `PGHOST=/tmp PGPORT=5499 PGUSER=postgres bash scripts/test-db.sh`.

## Edge Functions (`supabase/functions/`)
- Writes from public forms go through Edge Functions using `_shared/http.ts`: CORS allow-list, honeypot,
  `rate_limit_hit`, optional Turnstile, server-side validation.
- Never trust prices, roles, user IDs or status values from the browser.

## Secrets
- Only in Supabase secrets / `.env` (gitignored). Never in `public/`.

## Design
- Follow the existing black/gold system and the ticket-stub style.
- No all-caps eyebrow labels, no fade-in on every section, sentence-case buttons that say exactly what they do.
- Mobile-first, visible focus, reduced motion respected.

## Content
- Never invent dates, venues, sponsors, attendees, presenters, testimonials or stats. TBD stays TBD.

## Honesty
- Never say something is tested unless the test was actually run.
- Mark items "Requires deployed Supabase" or "Requires external account" when they can't be tested locally.

## Workflow
- Commit after each logical piece with a clear message. Keep README.md's progress checklist current.
- Don't create accounts, deploy, or touch any live service without asking the owner first.
