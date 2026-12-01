// Email worker. Called every minute by a Supabase scheduled job (pg_cron + pg_net), never by browsers.
// Auth: header x-cron-secret must equal the EMAIL_CRON_SECRET function secret.
// Duplicate prevention: claim_emails() locks rows (SKIP LOCKED) and Resend's Idempotency-Key = dedupe_key.
import { admin } from "../_shared/http.ts";
import { renderEmail } from "../_shared/email-templates.ts";
import type { Db } from "../_shared/form.ts";

export type Outcome = "sent" | "retry" | "permanent";

// Resend: 2xx sent. 429/5xx/409 (concurrent idempotent request) → retry. Other 4xx (bad address,
// invalid payload, unverified domain) won't fix themselves → stop.
export function classify(status: number): Outcome {
  if (status >= 200 && status < 300) return "sent";
  if (status === 429 || status === 409 || status >= 500) return "retry";
  return "permanent";
}

function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

export interface WorkerDeps {
  db: () => Db;
  fetch: typeof fetch;
  env: (k: string) => string | undefined;
}
export const defaultWorkerDeps: WorkerDeps = { db: admin, fetch: (...a) => fetch(...a), env: k => Deno.env.get(k) };

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export function sendEmailsHandler(deps: WorkerDeps = defaultWorkerDeps) {
  return async (req: Request): Promise<Response> => {
    if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
    const secret = deps.env("EMAIL_CRON_SECRET") ?? "";
    if (secret.length < 16) return reply({ error: "EMAIL_CRON_SECRET is not configured" }, 500);
    if (!safeEqual(req.headers.get("x-cron-secret") ?? "", secret)) return reply({ error: "Unauthorized" }, 401);

    const apiKey = deps.env("RESEND_API_KEY");
    const from = deps.env("EMAIL_FROM");
    const siteUrl = deps.env("SITE_URL") ?? "";
    const replyTo = deps.env("EMAIL_REPLY_TO");
    if (!apiKey || !from || !siteUrl) return reply({ error: "RESEND_API_KEY, EMAIL_FROM and SITE_URL must be set" }, 500);

    const db = deps.db();
    await db.rpc("fail_exhausted_emails");
    const { data: batch, error } = await db.rpc("claim_emails", { p_limit: 20 });
    if (error) { console.error("claim_emails", error); return reply({ error: "claim failed" }, 500); }

    const result = { sent: 0, retry: 0, failed: 0 };
    for (const m of batch ?? []) {
      let rendered;
      try { rendered = renderEmail(m.template, m.payload, siteUrl); } catch (e) {
        await db.rpc("mark_email_failed", { p_id: m.id, p_error: String(e), p_permanent: true });
        result.failed++; continue;
      }
      let outcome: Outcome, detail = "", providerId = "";
      try {
        const r = await deps.fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": m.dedupe_key },
          body: JSON.stringify({
            from, to: [m.to_email], subject: rendered.subject, html: rendered.html, text: rendered.text,
            ...(replyTo ? { reply_to: replyTo } : {}),
          }),
        });
        outcome = classify(r.status);
        const j = await r.json().catch(() => ({}));
        providerId = j?.id ?? "";
        detail = outcome === "sent" ? "" : `HTTP ${r.status}: ${JSON.stringify(j).slice(0, 500)}`;
      } catch (e) { outcome = "retry"; detail = `Network error: ${String(e).slice(0, 500)}`; }

      if (outcome === "sent") { await db.rpc("mark_email_sent", { p_id: m.id, p_provider_id: providerId }); result.sent++; }
      else {
        await db.rpc("mark_email_failed", { p_id: m.id, p_error: detail, p_permanent: outcome === "permanent" });
        outcome === "permanent" ? result.failed++ : result.retry++;
      }
    }
    return reply({ ok: true, ...result });
  };
}
