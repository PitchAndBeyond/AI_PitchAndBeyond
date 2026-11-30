// Single Supabase client. Pinned version, loaded as an ES module (no build step).
import { SITE } from "../../config/site.config.js";
let client = null;
export const isConfigured = () => Boolean(SITE.supabase.url && SITE.supabase.publishableKey);
export async function getClient(){
  if (!isConfigured()) return null;
  if (client) return client;
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm");
  client = createClient(SITE.supabase.url, SITE.supabase.publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  return client;
}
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
    let msg = error.message;
    try { const j = await error.context.json(); if (j?.error) msg = j.error; } catch {}
    throw new Error(msg);
  }
  return data;
}
