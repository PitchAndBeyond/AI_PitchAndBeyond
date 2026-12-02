// latest-video Edge Function: newest full-length upload (Shorts excluded), caching, back-off, manual/fallback modes.
// YouTube is simulated (feed XML in the same format YouTube serves); the database is a stand-in.
import { assertEquals } from "jsr:@std/assert@1";
import { CHECK_EVERY_MS, latestVideoHandler, parseFeed } from "../../supabase/functions/latest-video/handler.ts";

Deno.env.set("ALLOWED_ORIGINS", "https://aipitch.test");
type Row = Record<string, any>;
const CH = "UCLmwQ_JmL9Q-n2Da4Z10_6w";
const NOW = Date.parse("2026-12-02T12:00:00Z");
const entry = (id: string, title: string, published: string) =>
  `<entry><id>yt:video:${id}</id><yt:videoId>${id}</yt:videoId><yt:channelId>${CH}</yt:channelId><title>${title}</title>` +
  `<link rel="alternate" href="https://www.youtube.com/watch?v=${id}"/><published>${published}</published></entry>`;
const feed = (...e: string[]) => `<?xml version="1.0"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><title>Videos</title>${e.join("")}</feed>`;
const LONG = feed(entry("iFRvtWEwZfY", "Can AI Grade Better Than Teachers? | Jack Tran &amp; GraideMind", "2026-11-30T16:45:23+00:00"),
                  entry("sa6hGksnxlU", "AGENCY BEFORE AGENTS", "2026-11-16T17:00:32+00:00"));
const ALL = feed(entry("xORYC94wXD0", "Can AI grade students fairly? #edtechtools", "2026-12-01T04:59:27+00:00"),
                 entry("iFRvtWEwZfY", "Can AI Grade Better Than Teachers?", "2026-11-30T16:45:23+00:00"));

function run(opts: { config?: Row; cache?: Row; routes?: Record<string, () => Response> } = {}) {
  const calls: [string, Row][] = []; const fetched: string[] = [];
  const db = { rpc: (n: string, a: Row = {}) => { calls.push([n, a]);
    return Promise.resolve({ data: n === "media_video_state" ? { config: { mode: "auto", channel_id: CH, ...opts.config }, cache: opts.cache ?? {} } : {}, error: null }); } };
  const routes = opts.routes ?? {};
  const fakeFetch = (url: string | URL | Request) => {
    const u = String(url); fetched.push(u);
    const key = Object.keys(routes).find(k => u.includes(k));
    return Promise.resolve(key ? routes[key]() : new Response("not found", { status: 404 }));
  };
  const h = latestVideoHandler({ db: () => db, fetch: fakeFetch as typeof fetch, now: () => NOW });
  return h(new Request("https://fn.test/latest-video", { method: "POST", headers: { origin: "https://aipitch.test" } }))
    .then(async r => ({ status: r.status, body: await r.json(), calls, fetched, headers: r.headers }));
}
const ok = (body: string) => () => new Response(body, { status: 200 });

Deno.test("latest-video: parses the feed and decodes titles", () => {
  const v = parseFeed(LONG);
  assertEquals(v.map(x => x.video_id), ["iFRvtWEwZfY", "sa6hGksnxlU"]);
  assertEquals(v[0].title, "Can AI Grade Better Than Teachers? | Jack Tran & GraideMind");
  assertEquals(parseFeed(feed(entry("bad", "x", "2026-01-01T00:00:00Z"))), []);
});

Deno.test("latest-video: newest full-length video from the long-form feed, cached", async () => {
  const r = await run({ routes: { "playlist_id=UULFLmwQ_JmL9Q-n2Da4Z10_6w": ok(LONG) } });
  assertEquals(r.status, 200);
  assertEquals([r.body.video_id, r.body.source], ["iFRvtWEwZfY", "auto"]);
  assertEquals(r.calls[1][0], "media_save_latest");
  assertEquals(r.calls[1][1].p_video_id, "iFRvtWEwZfY");
  assertEquals(r.calls[1][1].p_title, "Can AI Grade Better Than Teachers? | Jack Tran & GraideMind");
  assertEquals(r.calls[1][1].p_channel_id, CH);
  assertEquals(r.calls[1][1].p_videos.map((v: Row) => v.video_id), ["iFRvtWEwZfY", "sa6hGksnxlU"]);
  assertEquals(r.headers.get("access-control-allow-origin"), "*");
  assertEquals(r.fetched.every(u => u.startsWith("https://www.youtube.com/")), true);
});

Deno.test("latest-video: backup path skips Shorts when the long-form feed is unavailable", async () => {
  const r = await run({ routes: { "channel_id=": ok(ALL), "/shorts/xORYC94wXD0": ok("short"),
    "/shorts/iFRvtWEwZfY": () => new Response(null, { status: 303, headers: { location: "https://www.youtube.com/watch?v=iFRvtWEwZfY" } }) } });
  assertEquals(r.body.video_id, "iFRvtWEwZfY");
});

Deno.test("latest-video: fresh cache is served without contacting YouTube", async () => {
  const r = await run({ cache: { video_id: "sa6hGksnxlU", title: "Cached", videos: [{ video_id: "sa6hGksnxlU", title: "Cached" }], checked_at: new Date(NOW - CHECK_EVERY_MS / 2).toISOString() } });
  assertEquals([r.body.video_id, r.body.title, r.body.source], ["sa6hGksnxlU", "Cached", "auto"]);
  assertEquals(r.fetched, []);
});

Deno.test("latest-video: YouTube down → last video kept, failure recorded, then back-off", async () => {
  const stale = new Date(NOW - 2 * CHECK_EVERY_MS).toISOString();
  const r = await run({ cache: { video_id: "sa6hGksnxlU", title: "Old", checked_at: stale }, routes: { "youtube.com": () => new Response("err", { status: 500 }) } });
  assertEquals([r.body.video_id, r.body.source], ["sa6hGksnxlU", "cache"]);
  assertEquals(r.calls[1][0], "media_save_latest");
  assertEquals(r.calls[1][1].p_video_id, null);
  const again = await run({ cache: { video_id: "sa6hGksnxlU", title: "Old", checked_at: stale, last_attempt_at: new Date(NOW - 60_000).toISOString() } });
  assertEquals([again.body.video_id, again.fetched.length], ["sa6hGksnxlU", 0]);
});

Deno.test("latest-video: nothing cached and YouTube down → admin fallback video (title via oEmbed)", async () => {
  const r = await run({ config: { fallback_video_id: "sa6hGksnxlU", fallback_title: null },
    routes: { "/feeds/": () => new Response("err", { status: 500 }), "/oembed": ok(JSON.stringify({ title: "Agency before agents" })) } });
  assertEquals([r.body.video_id, r.body.title, r.body.source], ["sa6hGksnxlU", "Agency before agents", "fallback"]);
  const none = await run({ routes: { "/feeds/": () => new Response("err", { status: 500 }) } });
  assertEquals(none.status, 404);
});

Deno.test("latest-video: manual mode always shows the admin's video; channel resolved from handle when no ID", async () => {
  const m = await run({ config: { mode: "manual", fallback_video_id: "sa6hGksnxlU", fallback_title: "Pinned" } });
  assertEquals([m.body.video_id, m.body.title, m.body.source, m.fetched.length], ["sa6hGksnxlU", "Pinned", "fallback", 0]);
  const h = await run({ config: { channel_id: null, channel_handle: "@ai.businessmindset" },
    routes: { "/@ai.businessmindset": ok(`<html>"externalId":"${CH}"</html>`), "playlist_id=UULF": ok(LONG) } });
  assertEquals([h.body.video_id, h.calls[1][1].p_channel_id], ["iFRvtWEwZfY", CH]);
});

Deno.test("latest-video: readable from the browser even when ALLOWED_ORIGINS is not set (the production bug)", async () => {
  const saved = Deno.env.get("ALLOWED_ORIGINS");
  Deno.env.delete("ALLOWED_ORIGINS");
  try {
    const pre = await latestVideoHandler({ db: () => ({ rpc: () => Promise.resolve({ data: null, error: null }) }), fetch, now: Date.now })(
      new Request("https://fn.test/latest-video", { method: "OPTIONS", headers: { origin: "https://ai-pitchandbeyond.pages.dev",
        "access-control-request-method": "POST", "access-control-request-headers": "authorization,apikey,content-type,x-client-info" } }));
    assertEquals(pre.headers.get("access-control-allow-origin"), "*");
    assertEquals(/apikey/.test(pre.headers.get("access-control-allow-headers") ?? ""), true);
    const r = await run({ cache: { video_id: "iFRvtWEwZfY", title: "T", checked_at: new Date(NOW).toISOString() } });
    assertEquals([r.headers.get("access-control-allow-origin"), r.body.video_id], ["*", "iFRvtWEwZfY"]);
  } finally { if (saved) Deno.env.set("ALLOWED_ORIGINS", saved); }
});

// ---------- three latest videos ----------
const FIVE = feed(entry("ASqADC92mnI", "Givvy", "2026-10-19T16:00:07+00:00"),          // deliberately out of order
                  entry("iFRvtWEwZfY", "Can AI Grade", "2026-11-30T16:45:23+00:00"),
                  entry("N2japLcXHxo", "Paul Rios", "2026-11-03T16:45:20+00:00"),
                  entry("sa6hGksnxlU", "Agency", "2026-11-16T17:00:32+00:00"),
                  entry("r-W82k1f0n0", "Sunate", "2026-09-26T16:00:27+00:00"));

Deno.test("latest-video: the three newest full-length videos, newest first, saved as the cached list", async () => {
  const r = await run({ routes: { "playlist_id=UULF": ok(FIVE) } });
  assertEquals(r.body.videos.map((v: Row) => v.video_id), ["iFRvtWEwZfY", "sa6hGksnxlU", "N2japLcXHxo"]);
  assertEquals([r.body.video_id, r.body.title], ["iFRvtWEwZfY", "Can AI Grade"]);   // newest also at top level
  assertEquals(r.calls[1][1].p_videos.map((v: Row) => v.video_id), ["iFRvtWEwZfY", "sa6hGksnxlU", "N2japLcXHxo"]);
});

Deno.test("latest-video: a new upload shifts the list (automatic update)", async () => {
  const stale = new Date(NOW - 2 * CHECK_EVERY_MS).toISOString();
  const cached = [{ video_id: "iFRvtWEwZfY", title: "Can AI Grade" }, { video_id: "sa6hGksnxlU", title: "Agency" }, { video_id: "N2japLcXHxo", title: "Paul Rios" }];
  const NEW = feed(entry("NeWvIdEo123", "Brand new interview", "2026-12-05T16:00:00+00:00"), entry("iFRvtWEwZfY", "Can AI Grade", "2026-11-30T16:45:23+00:00"),
                   entry("sa6hGksnxlU", "Agency", "2026-11-16T17:00:32+00:00"), entry("N2japLcXHxo", "Paul Rios", "2026-11-03T16:45:20+00:00"));
  const r = await run({ cache: { video_id: "iFRvtWEwZfY", videos: cached, checked_at: stale }, routes: { "playlist_id=UULF": ok(NEW) } });
  assertEquals(r.body.videos.map((v: Row) => v.video_id), ["NeWvIdEo123", "iFRvtWEwZfY", "sa6hGksnxlU"]);
});

Deno.test("latest-video: fewer than three eligible videos → only those (no placeholders)", async () => {
  const r = await run({ routes: { "playlist_id=UULF": ok(LONG) } });
  assertEquals(r.body.videos.length, 2);
});

Deno.test("latest-video: backup path collects three full-length videos, skipping Shorts", async () => {
  const MIX = feed(entry("xORYC94wXD0", "Short 1 #ai", "2026-12-01T04:59:27+00:00"), entry("iFRvtWEwZfY", "Can AI Grade", "2026-11-30T16:45:23+00:00"),
                   entry("fxF-JBWfe6w", "Short 2 #edtech", "2026-11-27T23:50:39+00:00"), entry("sa6hGksnxlU", "Agency", "2026-11-16T17:00:32+00:00"),
                   entry("N2japLcXHxo", "Paul Rios", "2026-11-03T16:45:20+00:00"), entry("ASqADC92mnI", "Givvy", "2026-10-19T16:00:07+00:00"));
  const redirect = () => new Response(null, { status: 303, headers: { location: "https://www.youtube.com/watch" } });
  const r = await run({ routes: { "channel_id=": ok(MIX), "/shorts/xORYC94wXD0": ok("short"), "/shorts/fxF-JBWfe6w": ok("short"),
    "/shorts/iFRvtWEwZfY": redirect, "/shorts/sa6hGksnxlU": redirect, "/shorts/N2japLcXHxo": redirect, "/shorts/ASqADC92mnI": redirect } });
  assertEquals(r.body.videos.map((v: Row) => v.video_id), ["iFRvtWEwZfY", "sa6hGksnxlU", "N2japLcXHxo"]);
  assertEquals(r.fetched.some(u => u.includes("/shorts/ASqADC92mnI")), false);   // stops once it has three
});

Deno.test("latest-video: fresh cached list served as is; YouTube down keeps the last list", async () => {
  const cached = [{ video_id: "iFRvtWEwZfY", title: "A" }, { video_id: "sa6hGksnxlU", title: "B" }, { video_id: "N2japLcXHxo", title: "C" }];
  const fresh = await run({ cache: { video_id: "iFRvtWEwZfY", videos: cached, checked_at: new Date(NOW - 60_000).toISOString() } });
  assertEquals([fresh.body.videos.length, fresh.fetched.length], [3, 0]);
  const down = await run({ cache: { video_id: "iFRvtWEwZfY", videos: cached, checked_at: new Date(NOW - 2 * CHECK_EVERY_MS).toISOString() },
    routes: { "youtube.com": () => new Response("err", { status: 500 }) } });
  assertEquals([down.body.source, down.body.videos.map((v: Row) => v.title).join("")], ["cache", "ABC"]);
  // older cache format (single video, no list) still works
  const old = await run({ cache: { video_id: "iFRvtWEwZfY", title: "Only", checked_at: new Date(NOW - 60_000).toISOString() } });
  assertEquals(old.body.videos, [{ video_id: "iFRvtWEwZfY", title: "Only", published_at: null }]);
});

Deno.test("latest-video: manual override shows only the chosen video", async () => {
  const r = await run({ config: { mode: "manual", fallback_video_id: "sa6hGksnxlU", fallback_title: "Pinned" },
    cache: { videos: [{ video_id: "iFRvtWEwZfY", title: "A" }] } });
  assertEquals(r.body.videos, [{ video_id: "sa6hGksnxlU", title: "Pinned", published_at: null }]);
});

Deno.test("latest-video: an outdated single-video cache (the production state before this fix) is re-checked → three videos", async () => {
  // Exactly what production held: one video, no "videos" list, checked minutes ago.
  const r = await run({ cache: { video_id: "iFRvtWEwZfY", title: "Can AI Grade", checked_at: new Date(NOW - 5 * 60_000).toISOString() },
    routes: { "playlist_id=UULF": ok(FIVE) } });
  assertEquals(r.fetched.some(u => u.includes("playlist_id=UULF")), true);
  assertEquals(r.body.videos.map((v: Row) => v.video_id), ["iFRvtWEwZfY", "sa6hGksnxlU", "N2japLcXHxo"]);
  assertEquals(new Set(r.body.videos.map((v: Row) => v.video_id)).size, 3);
  assertEquals(r.body.videos.every((v: Row) => v.title && v.published_at), true);
});
