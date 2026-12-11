// Single Supabase client. supabase-js 2.120.0 is vendored (public/assets/vendor/, pinned, MIT) and served from our own
// domain: no CDN at runtime, and the CSP allows scripts from 'self' only (plus Cloudflare Turnstile).
import { SITE } from "../../config/site.config.js";
let client = null;
export const isConfigured = () => Boolean(SITE.supabase.url && SITE.supabase.publishableKey);
const LIB = new URL("../vendor/supabase-js-2.120.0/supabase.js", import.meta.url).href;
let loading = null;
function loadSupabaseJs(){
  if (globalThis.supabase?.createClient) return Promise.resolve(globalThis.supabase);
  return loading ||= new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = LIB; s.async = true;
    s.onload = () => globalThis.supabase?.createClient ? ok(globalThis.supabase) : fail(new Error("supabase-js failed to load"));
    s.onerror = () => fail(new Error("supabase-js failed to load"));
    document.head.append(s);
  });
}
export async function getClient(){
  if (!isConfigured()) return null;
  if (client) return client;
  const { createClient } = await loadSupabaseJs();
  client = createClient(SITE.supabase.url, SITE.supabase.publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  return client;
}
// Privileged MFA = the authenticator-app code (TOTP) in THIS session: aal2 plus a "totp" method record, the same rule as
// the database's has_mfa() (migration 35). A passkey or any other method never counts, whatever level Supabase gives it.
const TOTP_METHODS = ["totp", "mfa/totp"];
export const totpVerified = aal => aal?.currentLevel === "aal2" &&
  (aal.currentAuthenticationMethods || []).some(m => TOTP_METHODS.includes(typeof m === "string" ? m : m?.method));
export async function getSession(){
  const c = await getClient(); if (!c) return null;
  const { data } = await c.auth.getSession(); return data.session;
}
// Calls an Edge Function. The server re-validates everything; the frontend is never trusted.
export async function callFunction(name, body){
  const c = await getClient();
  if (!c) throw new Error("The site isn't connected to its database yet. Add the Supabase URL and key in config/site.config.js.");
  const { data, error } = await c.functions.invoke(name, { body });
  if (error) {
    // Network/CORS failures never reach our function: say so plainly instead of the library's wording.
    if (error.name === "FunctionsFetchError" || /Failed to send a request/i.test(error.message))
      throw new Error("We couldn't reach our server, so nothing was sent. Check your connection and try again in a minute.");
    let msg = error.message;
    try { const j = await error.context.json(); if (j?.error) msg = j.error; } catch {}
    throw new Error(msg);
  }
  return data;
}
