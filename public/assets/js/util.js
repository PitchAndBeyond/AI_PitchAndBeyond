export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export const money = (cents, cur="USD") => new Intl.NumberFormat("en-US",{style:"currency",currency:cur,minimumFractionDigits:0}).format(cents/100);
export const monthLabel = ym => new Date(ym.slice(0,7)+"-15T12:00:00Z").toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"});
export function eventWhen(ev){
  if (!ev.starts_at) return { date:"Day TBD", full:`${monthLabel(ev.planned_month)} · date to be announced` };
  const d = new Date(ev.starts_at);
  const date = d.toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric",year:"numeric",timeZone:ev.timezone||"America/New_York"});
  return { date, full:date };
}
export const STATUS_LABEL = { planned:"Planned", coming_soon:"Coming soon", registration_open:"Registration open", sold_out:"Sold out", completed:"Past event", cancelled:"Cancelled" };
// A contact address worth showing: well-formed and not a placeholder (example.com, .test, .invalid…).
export const isRealEmail = e => typeof e === "string" && /^[^\s@]{1,64}@[^\s@]+\.[a-z]{2,}$/i.test(e)
  && !/@(.+\.)?example\.(com|org|net)$|\.(test|invalid|example|localhost)$/i.test(e);
// "40+ expected attendees": the number is a minimum estimate, never shown as an exact count.
export const attendanceLabel = n => Number.isFinite(Number(n)) && Number(n) > 0 ? `${Number(n)}+ expected attendees` : "";
