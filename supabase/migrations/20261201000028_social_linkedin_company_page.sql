-- Official LinkedIn company page for the footer and the Media page "Follow Us" links.
-- public_settings.social overrides site.config.js key by key, and production still had linkedin = "" (migration 14),
-- which would hide the link. Fill it ONLY while it is still empty, so a value an admin set later is never overwritten.
-- Idempotent; touches nothing else (LinkedIn sign-in and VIP features are unrelated).
update public.platform_settings
   set value = jsonb_set(value, '{linkedin}', to_jsonb('https://www.linkedin.com/company/ai-pitch-beyond/'::text), true)
 where key = 'social' and coalesce(value->>'linkedin', '') = '';
