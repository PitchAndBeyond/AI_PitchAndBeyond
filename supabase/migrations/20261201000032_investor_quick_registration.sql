-- Investor registration becomes a quick check: name, email and "I'm an investor" (owner decision, December 2026).
-- Investors attend with a General Admission ticket; complimentary admission stays a private admin decision
-- (admin_issue_comp_ticket, unchanged). Older rows keep their organization, category and other answers.
-- No RLS or grant change: investor_interests stays write-only through the Edge Function (service role) and
-- readable by admins / the event's city manager only.

alter table public.investor_interests
  alter column organization drop not null,
  alter column category drop not null,
  add column investor_confirmed boolean not null default false;

-- Everyone who used the old form chose an investor category, i.e. confirmed being an investor.
update public.investor_interests set investor_confirmed = true where category is not null;

-- New rows must carry the confirmation (the old form's rows are covered by the update above).
alter table public.investor_interests
  add constraint investor_interests_confirmed check (investor_confirmed);
