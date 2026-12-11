-- Privileged MFA means the authenticator-app code (TOTP), nothing else.
-- Until now has_mfa() trusted the session's assurance level alone (aal2). Supabase Auth is adding passkeys and
-- WebAuthn factors; how it classifies those sessions may change, and a passkey must never unlock admin, city
-- manager or door-staff permissions on its own. So a privileged session now needs BOTH:
--   * aal = 'aal2', and
--   * an authentication-method record (JWT "amr") showing the TOTP code was verified in this session.
-- Supabase writes amr entries as {"method": "totp", "timestamp": ...} (newer servers may name it "mfa/totp");
-- both names and the plain-string form (custom access-token hooks) are accepted.
-- is_admin(), manages_city() and staffs_event() all call has_mfa(), so every policy and function that relies on them
-- follows. Standard users, VIP members, founders and investors never needed MFA and are unaffected.

create or replace function public.has_mfa() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
     and jsonb_typeof(auth.jwt() -> 'amr') = 'array'
     -- lax JSON path: never raises on unexpected shapes, just doesn't match
     and coalesce(jsonb_path_exists(auth.jwt() -> 'amr', 'lax $[*] ? (@.method == "totp" || @.method == "mfa/totp" || @ == "totp" || @ == "mfa/totp")'), false)
$$;

revoke all on function public.has_mfa() from public;
grant execute on function public.has_mfa() to anon, authenticated;
