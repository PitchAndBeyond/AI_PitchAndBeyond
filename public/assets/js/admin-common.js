// Shared by admin pages. Browser checks are convenience only: the database re-checks is_admin() (with MFA)
// or staffs_event() on every call.
import { getClient, totpVerified } from "./supabase.js";
import { esc, monthLabel } from "./util.js";

export const $ = id => document.getElementById(id);
export function say(kind, text, el = $("admin-status")){ el.dataset.kind = kind; el.textContent = text; el.hidden = false; }
export const when = (v, tz = "America/New_York") => v ? new Date(v).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: tz }) : "";
export const label = s => String(s ?? "").replace(/_/g, " ").replace(/^./, c => c.toUpperCase());
export const eventLabel = e => `${monthLabel(e.planned_month)} — ${e.event_type ? e.event_type + ": " : ""}${e.theme}`;
export const usd = cents => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((cents ?? 0) / 100);
export { esc };

const toLogin = next => { location.href = `../login.html?next=${encodeURIComponent(next)}`; };

// Returns the Supabase client when the signed-in person may use this page, otherwise shows why and returns null.
// mode "admin": MFA admin. mode "staff": MFA admin, city manager or door staff (checked per event later).
export async function guard(mode, next){
  const c = await getClient();
  if (!c) { say("error", "This page needs the database connection. The site is in preview mode."); return null; }
  const { data: s } = await c.auth.getSession();
  if (!s.session) { toLogin(next); return null; }
  const { data: aal } = await c.auth.mfa.getAuthenticatorAssuranceLevel();
  if (!totpVerified(aal)) { toLogin(next); return null; }
  if (mode === "admin") {
    const { data: ok } = await c.rpc("is_admin");
    if (ok !== true) { say("error", "This account doesn't have admin access. Ask a super administrator to grant it."); return null; }
  }
  return c;
}

// CSV with spreadsheet-formula protection (cells starting with = + - @ are prefixed with ').
export function csvCell(v){
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}
export function downloadCsv(filename, header, rows){
  const lines = [header.map(csvCell).join(","), ...rows.map(r => r.map(csvCell).join(","))];
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
// Friendly text for a Supabase RPC error (our database raises sentence-case messages).
export const errText = e => (e?.message || String(e)).replace(/^.*?: /, m => /^[A-Z]/.test(m) ? m : "");
