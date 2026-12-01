// Data access. Reads published events via RLS-protected views; falls back to static data in preview mode.
import { getClient, isConfigured } from "./supabase.js";
import { FALLBACK_AGENDA, FALLBACK_EVENTS, SITE } from "../../config/site.config.js";
import { isRealEmail } from "./util.js";

export async function listEvents(){
  if (!isConfigured()) return FALLBACK_EVENTS;
  const c = await getClient();
  const { data, error } = await c.from("public_events").select("*").order("planned_month").order("starts_at",{nullsFirst:false});
  if (error) { console.error(error); return FALLBACK_EVENTS; }
  return data;
}
export async function nextEvent(){
  const events = await listEvents();
  const now = new Date(); const thisMonth = now.toISOString().slice(0,7);
  return events.find(e => !["completed","cancelled"].includes(e.status) &&
    (e.starts_at ? new Date(e.starts_at) > now : e.planned_month.slice(0,7) >= thisMonth)) || events[0] || null;
}
// Social links: DB settings override config defaults.
export async function getSettings(){
  const base = { social:{...SITE.social}, contactEmail: isRealEmail(SITE.contactEmail) ? SITE.contactEmail : "" };
  if (!isConfigured()) return base;
  const c = await getClient();
  const { data } = await c.from("public_settings").select("key,value");
  for (const row of data || []) {
    if (row.key === "social" && row.value) Object.assign(base.social, row.value);
    if (row.key === "contact_email" && isRealEmail(row.value)) base.contactEmail = row.value;   // empty/placeholder = hidden
  }
  return base;
}

export async function getEvent(slug){
  if (!slug) return null;
  return (await listEvents()).find(e => e.slug === slug) || null;
}
// Agenda rows come from event_agenda_items (RLS: only for published events).
export async function getAgenda(ev){
  if (!ev) return [];
  if (!isConfigured()) return ev.event_type === "AI Pitch Night" ? FALLBACK_AGENDA : [];
  const c = await getClient();
  const { data, error } = await c.from("event_agenda_items")
    .select("position,time_label,title,events!inner(slug)").eq("events.slug", ev.slug).order("position");
  if (error) { console.error(error); return []; }
  return data;
}
