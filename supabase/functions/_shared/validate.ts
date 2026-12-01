// Server-side validation for public forms. Every value from the browser is re-checked here.
// Throws Invalid with a message that is safe and useful to show the visitor.
import { EMAIL_RE } from "./http.ts";

export type Body = Record<string, unknown>;
export class Invalid extends Error {}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export function text(b: Body, key: string, label: string, max: number, required = true): string | null {
  const s = str(b[key]);
  if (!s) { if (required) throw new Invalid(`Enter ${label}.`); return null; }
  if (s.length > max) throw new Invalid(`Keep ${label} under ${max} characters.`);
  // Strip control characters except newlines/tabs.
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

export function email(b: Body, key = "email"): string {
  const s = str(b[key]).toLowerCase();
  if (!EMAIL_RE.test(s) || s.length > 254) throw new Invalid("Enter a valid email address.");
  return s;
}

export function oneOf<T extends string>(b: Body, key: string, allowed: readonly T[], message: string): T {
  const s = str(b[key]);
  if (!(allowed as readonly string[]).includes(s)) throw new Invalid(message);
  return s as T;
}

export function many<T extends string>(b: Body, key: string, allowed: readonly T[], message: string, min = 0): T[] {
  const raw = b[key];
  const list = Array.isArray(raw) ? raw : (raw == null || raw === "" ? [] : [raw]);
  const out = [...new Set(list.map(str))];
  if (out.some(x => !(allowed as readonly string[]).includes(x))) throw new Invalid(message);
  if (out.length < min) throw new Invalid(message);
  return out as T[];
}

export function httpsUrl(b: Body, key: string, label: string, required = false): string | null {
  const s = str(b[key]);
  if (!s) { if (required) throw new Invalid(`Enter ${label}.`); return null; }
  let u: URL;
  try { u = new URL(s); } catch { throw new Invalid(`Enter ${label} as a full link starting with https://`); }
  if (u.protocol !== "https:" || !u.hostname.includes(".") || s.length > 500)
    throw new Invalid(`Enter ${label} as a full link starting with https://`);
  return u.toString();
}

export function linkedin(b: Body, key = "linkedin_url", required = false): string | null {
  const u = httpsUrl(b, key, "your LinkedIn profile link", required);
  if (u && !/^https:\/\/([a-z]+\.)?linkedin\.com\//.test(u))
    throw new Invalid("Enter a LinkedIn link (https://www.linkedin.com/…).");
  return u;
}

export const yes = (b: Body, key: string) => b[key] === true;
