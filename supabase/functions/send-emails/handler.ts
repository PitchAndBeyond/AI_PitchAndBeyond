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
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}
export const defaultWorkerDeps: WorkerDeps = {
  db: admin, fetch: (...a) => fetch(...a), env: k => Deno.env.get(k), sleep: ms => new Promise(r => setTimeout(r, ms)),
};

// Resend allows about 2 requests a second; stay under it.
export const SEND_GAP_MS = 550;

// A 429 is either the per-second rate limit (try again in a minute, no attempt used) or the plan's daily or
// monthly quota (wait for the next UTC day or month; the rest of the batch waits too).
export function quotaWait(status: number, body: unknown, now: Date): { until: Date; stopBatch: boolean } | null {
  if (status !== 429) return null;
  const name = String((body as { name?: string } | null)?.name ?? "");
  if (name === "daily_quota_exceeded") {
    return { until: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 5)), stopBatch: true };
  }
  if (name === "monthly_quota_exceeded") {
    return { until: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 5)), stopBatch: true };
  }
  return { until: new Date(now.getTime() + 60_000), stopBatch: false };
}

// Resend remembers an Idempotency-Key for 24 hours: an administrator's retry uses a new generation so it is
// really sent again, while automatic retries of the same generation stay duplicate-safe.
export const idempotencyKey = (m: { dedupe_key: string; send_generation?: number }) =>
  m.send_generation ? `${m.dedupe_key}:r${m.send_generation}` : m.dedupe_key;

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export function sendEmailsHandler(deps: WorkerDeps = defaultWorkerDeps) {
  const sleep = deps.sleep ?? (() => Promise.resolve());
  const now = deps.now ?? (() => new Date());
  return async (req: Request): Promise<Response> => {
    if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
    const secret = deps.env("EMAIL_CRON_SECRET") ?? "";
    if (secret.length < 16) return reply({ error: "EMAIL_CRON_SECRET is not configured" }, 500);
    if (!safeEqual(req.headers.get("x-cron-secret") ?? "", secret)) return reply({ error: "Unauthorized" }, 401);

    const db = deps.db();
    // Recorded for Admin → Operations, so a stopped or misconfigured worker is visible.
    const beat = (result: Record<string, unknown>) =>
      db.rpc("email_worker_heartbeat", { p_result: result }).then(() => undefined, () => undefined);

    const apiKey = deps.env("RESEND_API_KEY");
    const from = deps.env("EMAIL_FROM");
    const siteUrl = deps.env("SITE_URL") ?? "";
    const replyTo = deps.env("EMAIL_REPLY_TO");
    if (!apiKey || !from || !siteUrl) {
      await beat({ ok: false, error: "RESEND_API_KEY, EMAIL_FROM and SITE_URL must be set" });
      return reply({ error: "RESEND_API_KEY, EMAIL_FROM and SITE_URL must be set" }, 500);
    }

    await db.rpc("fail_exhausted_emails");
    const { data: batch, error } = await db.rpc("claim_emails", { p_limit: 20 });
    if (error) {
      console.error("claim_emails", error);
      await beat({ ok: false, error: "claim failed" });
      return reply({ error: "claim failed" }, 500);
    }

    const result = { sent: 0, retry: 0, failed: 0, deferred: 0 };
    let stopUntil: Date | null = null, stopReason = "";
    let first = true;
    for (const m of batch ?? []) {
      if (stopUntil) {
        await db.rpc("mark_email_deferred", { p_id: m.id, p_until: stopUntil.toISOString(), p_error: stopReason });
        result.deferred++; continue;
      }
      let rendered;
      try { rendered = renderEmail(m.template, m.payload, siteUrl); } catch (e) {
        await db.rpc("mark_email_failed", { p_id: m.id, p_error: String(e), p_permanent: true });
        result.failed++; continue;
      }
      if (!first) await sleep(SEND_GAP_MS);
      first = false;
      let outcome: Outcome, detail = "", providerId = "", wait: ReturnType<typeof quotaWait> = null;
      try {
        const r = await deps.fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey(m) },
          body: JSON.stringify({
            from, to: [m.to_email], subject: rendered.subject, html: rendered.html, text: rendered.text,
            ...(replyTo ? { reply_to: replyTo } : {}),
          }),
        });
        outcome = classify(r.status);
        const j = await r.json().catch(() => ({}));
        providerId = j?.id ?? "";
        detail = outcome === "sent" ? "" : `HTTP ${r.status}: ${JSON.stringify(j).slice(0, 500)}`;
        wait = quotaWait(r.status, j, now());
      } catch (e) { outcome = "retry"; detail = `Network error: ${String(e).slice(0, 500)}`; }

      if (outcome === "sent") { await db.rpc("mark_email_sent", { p_id: m.id, p_provider_id: providerId }); result.sent++; }
      else if (wait) {
        await db.rpc("mark_email_deferred", { p_id: m.id, p_until: wait.until.toISOString(), p_error: detail });
        result.deferred++;
        if (wait.stopBatch) { stopUntil = wait.until; stopReason = detail; }
      } else {
        await db.rpc("mark_email_failed", { p_id: m.id, p_error: detail, p_permanent: outcome === "permanent" });
        outcome === "permanent" ? result.failed++ : result.retry++;
      }
    }
    await beat({ ok: true, ...result, ...(stopUntil ? { quota_until: stopUntil.toISOString() } : {}) });
    return reply({ ok: true, ...result });
  };
}
