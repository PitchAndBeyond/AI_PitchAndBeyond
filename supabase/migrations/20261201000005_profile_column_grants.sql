-- Close the Stage 1 gap: signed-in users may update only their own editable profile fields.
-- email follows Supabase Auth (change it through Auth, which verifies it); status/id/timestamps are server-managed.
revoke update on public.profiles from anon, authenticated;
grant update (first_name, last_name, city, professional_title, company, industry, linkedin_url, interests, avatar_path)
  on public.profiles to authenticated;
-- Status changes (suspension etc.) are done by the service role / a future audited admin function.
