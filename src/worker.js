export { LudoQueue, LudoMatch } from "./ludo.js";
import { computeRate, RATE, REGIONS, regionOf } from "./pricing.js";
import { SPONSORS, DEMO, PLACEHOLDER_ID } from "./sponsors.js";
import { newGame, applyRoll, rollFor, commitOf, randomSeedHex, toHex, TURN_MS } from "../public/engine.js";

const ADJ = ["Brave", "Sneaky", "Lucky", "Calm", "Swift", "Jolly", "Quiet", "Bold", "Merry", "Clever", "Wild", "Gentle"];
const ANIMAL = ["Otter", "Falcon", "Panda", "Gecko", "Lynx", "Heron", "Tiger", "Koala", "Fox", "Whale", "Mongoose", "Peacock"];
const rnd = n => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const randomName = () => ADJ[rnd(ADJ.length)] + " " + ANIMAL[rnd(ANIMAL.length)];
const randHex = n => toHex(crypto.getRandomValues(new Uint8Array(n)));
async function sha256Hex(s) { return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))); }
function safeEqual(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
const send = (ws, o) => { try { ws.send(JSON.stringify(o)); } catch {} };

// Live FX (USD base) from ExchangeRate-API open access (free, no key, caching and commercial use allowed, attribution required). Cached 6h per isolate and in the edge cache; null on failure so pricing falls back to the fixed rates.
let FX = null;
async function getFx(env) {
  const now = Date.now(); if (FX && now - FX.at < 6 * 3600e3) return FX.v;
  try {
    const r = await fetch("https://open.er-api.com/v6/latest/USD", { cf: { cacheTtl: 21600, cacheEverything: true } });
    const j = await r.json();
    if (j.result === "success" && j.rates && j.rates.INR) { const v = { rates: j.rates, date: new Date(j.time_last_update_unix * 1000).toISOString().slice(0, 10) }; FX = { at: now, v }; return v; }
  } catch {}
  if (FX) return FX.v; FX = { at: now - 5 * 3600e3, v: null }; return null; // retry in about an hour
}
// Sliding-window limiter for one socket: max `n` messages per `ms`.
function limiter(n, ms) { const t = []; return () => { const now = Date.now(); while (t.length && now - t[0] > ms) t.shift(); t.push(now); return t.length <= n; }; }

function originOk(req, env) {
  const o = req.headers.get("Origin");
  if (!o) return env.ALLOW_NO_ORIGIN === "1";
  try { return new URL(o).host === new URL(req.url).host; } catch { return false; }
}

function activeSponsor(env) { const list = env.DEMO_SPONSOR === "1" ? [DEMO, ...SPONSORS] : SPONSORS; return list.find(s => s.active && /^https:\/\//.test(s.url)) || null; }
const statsDO = env => env.STATS.get(env.STATS.idFromName("global"));
const today = () => new Date().toISOString().slice(0, 10);

// ---------------------------------------------------------------- Stats (counters only, no personal data)
// Per-day counters: visit, match, sponsor_view|id, sponsor_click|id. "uniq" = distinct salted-hash visitors per day (hash kept, IP never stored).
export class Stats {
  constructor(state) { this.s = state.storage; this.seen = new Map(); }
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/inc") {
      const m = url.searchParams.get("m") || "", k = url.searchParams.get("k") || "";
      if (!/^(visit|match|sponsor_view\|[a-z0-9_-]{1,40}|sponsor_click\|[a-z0-9_-]{1,40}|rv\|[A-Z]{2})$/.test(m)) return new Response("bad", { status: 400 });
      const day = today();
      const key = "c:" + day + ":" + m;
      await this.s.put(key, ((await this.s.get(key)) || 0) + 1);
      if (k) { const uk = "u:" + day + ":" + m + ":" + k; if (!(await this.s.get(uk))) { await this.s.put(uk, 1); const ck = "cu:" + day + ":" + m; await this.s.put(ck, ((await this.s.get(ck)) || 0) + 1); } }
      return new Response("ok");
    }
    if (url.pathname === "/stats") {
      const c = await this.s.list({ prefix: "c:" }), cu = await this.s.list({ prefix: "cu:" });
      const out = { since: null, days: {}, totals: {}, uniques: {} };
      for (const [k, v] of c) { const [, d, m] = k.split(":"); (out.days[d] ||= {})[m] = v; out.totals[m] = (out.totals[m] || 0) + v; if (!out.since || d < out.since) out.since = d; }
      for (const [k, v] of cu) { const [, d, m] = k.split(":"); (out.uniques[m] ||= {})[d] = v; }
      out.uniqueTotals = Object.fromEntries(Object.entries(out.uniques).map(([m, o]) => [m, Object.values(o).reduce((a, b) => a + b, 0)]));
      delete out.uniques; out.today = today(); out.generatedAt = new Date().toISOString();
      return Response.json(out);
    }
    return new Response("not found", { status: 404 });
  }
}


// ---------------------------------------------------------------- Inbox (sponsor enquiries, private; only readable with ADMIN_KEY)
const ENQ_PER_IP_DAY = 3, ENQ_PER_DAY = 40, ENQ_MAX = 500, ADMIN_PER_HOUR = 30;
export class Inbox {
  constructor(state) { this.s = state.storage; }
  async bump(key, limit, ttlMs, inc = 1) {
    const now = Date.now(), cur = (await this.s.get(key)) || { n: 0, t: now };
    if (now - cur.t > ttlMs) { cur.n = 0; cur.t = now; }
    if (cur.n + inc > limit) return false;
    cur.n += inc; await this.s.put(key, cur); return true;
  }
  async fetch(req) {
    const url = new URL(req.url), ip = url.searchParams.get("ip") || "x";
    if (url.pathname === "/submit" && req.method === "POST") {
      const e = await req.json();
      if (!(await this.bump("rl:" + ip, ENQ_PER_IP_DAY, 86400000))) return new Response("rate", { status: 429 });
      if (!(await this.bump("rl:all", ENQ_PER_DAY, 86400000))) return new Response("rate", { status: 429 });
      const list = await this.s.list({ prefix: "e:" });
      if (list.size >= ENQ_MAX) return new Response("full", { status: 507 });
      const id = Date.now().toString(36) + randHex(3);
      await this.s.put("e:" + id, { id, at: new Date().toISOString(), name: e.name, org: e.org, contact: e.contact, message: e.message });
      return new Response("ok");
    }
    if (url.pathname === "/guard") { const bad = Number(url.searchParams.get("bad") || 0); return new Response(null, { status: (await this.bump("adm:" + ip, ADMIN_PER_HOUR, 3600000, 1 + bad * 4)) ? 204 : 429 }); }
    if (url.pathname === "/list") { const l = await this.s.list({ prefix: "e:" }); return Response.json({ items: [...l.values()].reverse() }); }
    if (url.pathname === "/delete" && req.method === "POST") { await this.s.delete("e:" + (url.searchParams.get("id") || "").replace(/[^a-z0-9]/g, "")); return new Response("ok"); }
    return new Response("not found", { status: 404 });
  }
}
const inboxDO = env => env.INBOX.get(env.INBOX.idFromName("global"));
async function turnstileOk(env, token) {
  if (!env.TURNSTILE_SECRET) return true;
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: String(token || "") }) });
  const j = await r.json().catch(() => ({})); return !!j.success;
}
const clean = (s, n) => String(s == null ? "" : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, n);
async function adminGate(req, env) {
  if (!env.ADMIN_KEY) return new Response("Not enabled", { status: 503 });
  const ip = (await sha256Hex((req.headers.get("CF-Connecting-IP") || "0") + (env.IP_SALT || "dev-salt"))).slice(0, 16);
  const key = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
  const good = await sha256Hex(key) === await sha256Hex(env.ADMIN_KEY);
  const g = await inboxDO(env).fetch("https://do/guard?ip=" + ip + "&bad=" + (good ? 0 : 1));
  if (g.status === 429) return new Response("Too many attempts", { status: 429 });
  return good ? null : new Response("Unauthorized", { status: 401 });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/api/config") return Response.json({ turnstile: env.TURNSTILE_SITE_KEY || null }, { headers: { "cache-control": "no-store" } });
    if (url.pathname === "/api/sponsor") { const sp = activeSponsor(env); return Response.json({ sponsor: sp ? { id: sp.id, name: sp.name, tagline: sp.tagline, logo: sp.logo || null } : null, placeholder: PLACEHOLDER_ID }, { headers: { "cache-control": "no-store" } }); }
    if (url.pathname === "/api/enquiry" && req.method === "POST") {
      if (!originOk(req, env)) return new Response("Forbidden", { status: 403 });
      const text = await req.text(); if (text.length > 6000) return new Response("Too big", { status: 413 });
      let b = {}; try { b = JSON.parse(text); } catch { return new Response("Bad request", { status: 400 }); }
      if (b.website) return Response.json({ ok: true }); // honeypot: pretend success
      const e = { name: clean(b.name, 80), org: clean(b.org, 120), contact: clean(b.contact, 160), message: clean(b.message, 1500) };
      if (!e.name || e.contact.length < 5 || e.message.length < 10) return Response.json({ ok: false, error: "Please fill in your name, a way to reach you, and a short message." }, { status: 400 });
      if (!(await turnstileOk(env, b.turnstile))) return Response.json({ ok: false, error: "Bot check failed. Refresh and try again." }, { status: 400 });
      const ip = (await sha256Hex((req.headers.get("CF-Connecting-IP") || "0") + (env.IP_SALT || "dev-salt"))).slice(0, 16);
      const r = await inboxDO(env).fetch("https://do/submit?ip=" + ip, { method: "POST", body: JSON.stringify(e) });
      if (r.status === 429) return Response.json({ ok: false, error: "Too many enquiries from here today. Please try again tomorrow." }, { status: 429 });
      if (!r.ok) return Response.json({ ok: false, error: "The inbox is full right now. Please try later." }, { status: 503 });
      return Response.json({ ok: true });
    }
    if (url.pathname === "/api/admin/enquiries") {
      const bad = await adminGate(req, env); if (bad) return bad;
      if (req.method === "POST") { const id = url.searchParams.get("delete") || ""; await inboxDO(env).fetch("https://do/delete?id=" + encodeURIComponent(id), { method: "POST" }); }
      const r = await inboxDO(env).fetch("https://do/list"); return new Response(r.body, { headers: { "content-type": "application/json", "cache-control": "no-store" } });
    }
    if (url.pathname === "/api/ratecard") {
      let preview = false; if (req.headers.get("Authorization")) { const bad = await adminGate(req, env); if (bad) return bad; preview = true; }
      if (!RATE.enabled && !preview) return Response.json({ enabled: false }, { headers: { "cache-control": "no-store" } });
      const st = await (await statsDO(env).fetch("https://do/stats")).json(), fx = await getFx(env);
      const cc = String((req.cf && req.cf.country) || env.TEST_COUNTRY || "").toUpperCase(), asked = url.searchParams.get("region");
      const region = REGIONS[asked] ? asked : regionOf(cc);
      return Response.json({ enabled: RATE.enabled, preview, detected: regionOf(cc), ...computeRate(st, region, RATE, fx) }, { headers: { "cache-control": "no-store" } });
    }
    if (url.pathname === "/api/stats") { const r = await statsDO(env).fetch("https://do/stats"); return new Response(r.body, { headers: { "content-type": "application/json", "cache-control": "public, max-age=60" } }); }
    if (url.pathname === "/api/m" && req.method === "POST") {
      if (!originOk(req, env)) return new Response("Forbidden", { status: 403 });
      let b = {}; try { b = await req.json(); } catch {}
      const ip = req.headers.get("CF-Connecting-IP") || "0";
      const sp = activeSponsor(env), id = b.id === PLACEHOLDER_ID || (sp && b.id === sp.id) ? b.id : null;
      const m = b.m === "visit" ? "visit" : b.m === "sponsor_view" && id ? "sponsor_view|" + id : null;
      const kk = (await sha256Hex(ip + (env.IP_SALT || "dev-salt"))).slice(0, 12);
      if (m) await statsDO(env).fetch("https://do/inc?m=" + encodeURIComponent(m) + "&k=" + kk);
      if (m && m.startsWith("sponsor_view")) { const cc = String((req.cf && req.cf.country) || env.TEST_COUNTRY || "XX").toUpperCase(); await statsDO(env).fetch("https://do/inc?m=" + encodeURIComponent("rv|" + (/^[A-Z]{2}$/.test(cc) ? cc : "XX")) + "&k=" + kk); }
      return new Response(null, { status: 204 });
    }
    const go = url.pathname.match(/^\/go\/([a-z0-9_-]{1,40})$/);
    if (go) {
      const sp = activeSponsor(env), id = go[1];
      let dest = null;
      if (id === PLACEHOLDER_ID) dest = new URL("/sponsors.html", url).toString();
      else if (sp && sp.id === id) dest = sp.url;
      if (!dest) return new Response("Not found", { status: 404 });
      await statsDO(env).fetch("https://do/inc?m=" + encodeURIComponent("sponsor_click|" + id) + "&k=" + (await sha256Hex((req.headers.get("CF-Connecting-IP") || "0") + (env.IP_SALT || "dev-salt"))).slice(0, 12));
      return new Response(null, { status: 302, headers: { location: dest, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
    }
    const isLQ = url.pathname === "/ws/ludo/queue", lm = url.pathname.match(/^\/ws\/ludo\/match\/([a-f0-9]{32})$/);
    if (isLQ || lm) {
      if (req.headers.get("Upgrade") !== "websocket") return new Response("Expected WebSocket", { status: 426 });
      if (!originOk(req, env)) return new Response("Forbidden", { status: 403 });
      if (lm) return env.LUDO_MATCH.get(env.LUDO_MATCH.idFromName(lm[1])).fetch(req);
      const h = new Headers(req.headers); h.set("x-ip-hash", (await sha256Hex((req.headers.get("CF-Connecting-IP") || "0.0.0.0") + (env.IP_SALT || "dev-salt"))).slice(0, 24));
      return env.LUDO_QUEUE.get(env.LUDO_QUEUE.idFromName("global")).fetch(new Request(req, { headers: h }));
    }
    const isQueue = url.pathname === "/ws/queue", m = url.pathname.match(/^\/ws\/match\/([a-f0-9]{32})$/);
    if (!isQueue && !m) return env.ASSETS.fetch(req);
    if (req.headers.get("Upgrade") !== "websocket") return new Response("Expected WebSocket", { status: 426 });
    if (!originOk(req, env)) return new Response("Forbidden", { status: 403 });
    if (isQueue) {
      const ip = req.headers.get("CF-Connecting-IP") || "0.0.0.0";
      const h = new Headers(req.headers); h.set("x-ip-hash", (await sha256Hex(ip + (env.IP_SALT || "dev-salt"))).slice(0, 24));
      return env.MATCHMAKER.get(env.MATCHMAKER.idFromName("global")).fetch(new Request(req, { headers: h }));
    }
    return env.MATCH.get(env.MATCH.idFromName(m[1])).fetch(req);
  }
};

// ---------------------------------------------------------------- Matchmaker
// One global queue. Pairs two waiting players at random-ish (first eligible pair), with guard rails.
const MAX_QUEUE_PER_IP = 1, JOINS_PER_MIN_PER_IP = 6, REPAIR_COOLDOWN_MS = 3 * 60 * 1000, QUEUE_TTL_MS = 5 * 60 * 1000, MAX_QUEUE = 2000;
export class Matchmaker {
  constructor(state, env) { this.env = env; this.queue = []; this.recent = new Map(); this.joins = new Map(); }
  async fetch(req) {
    const pair = new WebSocketPair(), [client, server] = Object.values(pair);
    server.accept();
    const e = { alive: true, ws: server, ip: req.headers.get("x-ip-hash"), queued: false, ok: limiter(5, 5000), joinedAt: 0 };
    server.addEventListener("message", ev => this.onMessage(e, ev.data));
    const drop = () => { e.alive = false; this.queue = this.queue.filter(q => q !== e); };
    server.addEventListener("close", drop); server.addEventListener("error", drop);
    return new Response(null, { status: 101, webSocket: client });
  }
  async onMessage(e, data) {
    try { await this.handle(e, data); } catch (err) { console.error("matchmaker error", String(err && err.stack || err)); }
  }
  async handle(e, data) {
    if (typeof data !== "string" || data.length > 2000) return e.ws.close(1009, "too big");
    if (!e.ok()) return e.ws.close(1008, "rate limit");
    let m; try { m = JSON.parse(data); } catch { return e.ws.close(1003, "bad json"); }
    if (m.t === "leave") { this.queue = this.queue.filter(q => q !== e); e.queued = false; return send(e.ws, { t: "left" }); }
    if (m.t !== "join" || e.queued) return;
    const now = Date.now();
    // per-IP join rate and concurrent-queue limits
    const js = (this.joins.get(e.ip) || []).filter(t => now - t < 60000); js.push(now); this.joins.set(e.ip, js);
    if (js.length > JOINS_PER_MIN_PER_IP) return send(e.ws, { t: "error", code: "slow_down", msg: "Too many tries. Wait a minute." });
    if (this.env.ALLOW_SAME_IP !== "1" && this.queue.filter(q => q.ip === e.ip).length >= MAX_QUEUE_PER_IP) return send(e.ws, { t: "error", code: "already_queued", msg: "You are already in the queue." });
    if (this.queue.length >= MAX_QUEUE) return send(e.ws, { t: "error", code: "busy", msg: "Queue is full. Try again soon." });
    if (this.env.TURNSTILE_SECRET) {
      const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: new URLSearchParams({ secret: this.env.TURNSTILE_SECRET, response: String(m.turnstile || "") }) });
      const j = await r.json().catch(() => ({}));
      if (!j.success) return send(e.ws, { t: "error", code: "bot_check", msg: "Bot check failed. Refresh and retry." });
    }
    e.queued = true; e.joinedAt = now; this.queue.push(e);
    send(e.ws, { t: "queued", waiting: this.queue.length });
    try { await this.tryMatch(); } catch (err) { console.error("tryMatch failed", String(err && err.stack || err)); }
    this.queue.forEach(q => send(q.ws, { t: "queued", waiting: this.queue.length }));
  }
  eligible(a, b) {
    if (!a.alive || !b.alive) return false;
    if (a.ip === b.ip && this.env.ALLOW_SAME_IP !== "1") return false; // no playing yourself with two tabs
    const k = [a.ip, b.ip].sort().join("|"), t = this.recent.get(k);
    if (t && Date.now() - t < REPAIR_COOLDOWN_MS && this.env.ALLOW_SAME_IP !== "1") return false; // no farming the same pair
    return true;
  }
  async tryMatch() {
    const now = Date.now();
    this.queue = this.queue.filter(q => q.alive && now - q.joinedAt < QUEUE_TTL_MS);
    for (let i = 0; i < this.queue.length; i++) for (let j = i + 1; j < this.queue.length; j++) {
      const a = this.queue[i], b = this.queue[j];
      if (!this.eligible(a, b)) continue;
      this.queue = this.queue.filter(q => q !== a && q !== b);
      const id = randHex(16), names = [randomName(), randomName()];
      if (names[0] === names[1]) names[1] += " II";
      const tokens = [randHex(16), randHex(16)];
      const r = await this.env.MATCH.get(this.env.MATCH.idFromName(id)).fetch("https://do/init", { method: "POST", body: JSON.stringify({ players: [0, 1].map(k => ({ token: tokens[k], name: names[k], ip: [a, b][k].ip })) }) });
      if (!r.ok) { this.queue.unshift(a, b); return; }
      this.recent.set([a.ip, b.ip].sort().join("|"), now);
      if (this.recent.size > 5000) this.recent.clear();
      [a, b].forEach((p, k) => { send(p.ws, { t: "matched", matchId: id, token: tokens[k], you: k, names }); p.queued = false; setTimeout(() => { try { p.ws.close(1000, "matched"); } catch {} }, 200); });
      try { statsDO(this.env).fetch("https://do/inc?m=match").catch(() => {}); } catch {}
      return this.tryMatch();
    }
  }
}

// ---------------------------------------------------------------- Match
// Server-authoritative game. Clients can only ask to roll on their turn. The server rolls from a committed seed.
const START_WINDOW_MS = 60000, RECONNECT_GRACE_MS = 45000, MAX_IDLE_TURNS = 3, CLEANUP_MS = 10 * 60 * 1000;
export class Match {
  constructor(state, env) { this.state = state; this.turnMs = Number(env && env.TURN_MS) || TURN_MS; this.graceMs = Number(env && env.GRACE_MS) || RECONNECT_GRACE_MS; this.g = null; this.socks = [null, null]; this.gone = [null, null]; this.finished = false; }
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/init") {
      if (this.g || req.method !== "POST") return new Response("no", { status: 409 });
      const { players } = await req.json();
      if (!Array.isArray(players) || players.length !== 2) return new Response("bad", { status: 400 });
      this.players = players; this.seed = randomSeedHex(); this.commit = await commitOf(this.seed);
      this.g = newGame(2); this.rolls = []; this.idle = [0, 0]; this.started = false; this.deadline = null; this.createdAt = Date.now();
      await this.schedule();
      return new Response("ok");
    }
    if (!this.g) return new Response("Unknown match", { status: 404 });
    const token = url.searchParams.get("token") || "";
    const idx = this.players.findIndex(p => safeEqual(p.token, token));
    if (idx < 0) return new Response("Forbidden", { status: 403 });
    const pair = new WebSocketPair(), [client, server] = Object.values(pair);
    server.accept();
    if (this.socks[idx]) { try { this.socks[idx].close(1000, "replaced"); } catch {} }
    this.socks[idx] = server; this.gone[idx] = null;
    const ok = limiter(6, 1000);
    server.addEventListener("message", ev => this.onMessage(idx, server, ev.data, ok));
    const bye = () => { if (this.socks[idx] === server) { this.socks[idx] = null; if (!this.finished) { this.gone[idx] = Date.now(); this.broadcast({ t: "presence", player: idx, online: false }); this.schedule(); } } };
    server.addEventListener("close", bye); server.addEventListener("error", bye);
    this.sendState(idx);
    this.broadcast({ t: "presence", player: idx, online: true }, idx);
    if (!this.started && this.socks[0] && this.socks[1]) { this.started = true; this.deadline = Date.now() + this.turnMs; this.broadcastState(); await this.schedule(); }
    return new Response(null, { status: 101, webSocket: client });
  }
  snapshot(you) {
    return { t: "state", you, names: this.players.map(p => p.name), pos: this.g.pos, turn: this.g.turn, started: this.started, deadline: this.deadline, serverNow: Date.now(), commit: this.commit, rolls: this.rolls.length, history: this.rolls.slice(), online: this.socks.map(s => !!s), finished: this.finished };
  }
  sendState(i) { if (this.socks[i]) send(this.socks[i], this.snapshot(i)); }
  broadcastState() { [0, 1].forEach(i => this.sendState(i)); }
  broadcast(o, except) { this.socks.forEach((s, i) => { if (s && i !== except) send(s, o); }); }
  async onMessage(idx, ws, data, ok) {
    if (typeof data !== "string" || data.length > 200) return ws.close(1009, "too big");
    if (!ok()) return ws.close(1008, "rate limit");
    let m; try { m = JSON.parse(data); } catch { return ws.close(1003, "bad json"); }
    if (m.t === "roll") {
      if (this.finished || !this.started) return;
      if (this.g.turn !== idx) return send(ws, { t: "error", code: "not_your_turn" });
      if (this.rolling) return;
      this.idle[idx] = 0;
      await this.doRoll();
    } else if (m.t === "resign" && !this.finished) {
      await this.end("resign", 1 - idx);
    }
  }
  async doRoll() {
    this.rolling = true;
    try {
      const roll = await rollFor(this.seed, this.rolls.length);
      this.rolls.push(roll);
      const ev = applyRoll(this.g, roll);
      this.deadline = Date.now() + this.turnMs;
      this.broadcast({ t: "roll", ...ev, deadline: this.deadline, serverNow: Date.now(), n: this.rolls.length });
      if (this.g.winner !== null) await this.end("win", this.g.winner); else await this.schedule();
    } finally { this.rolling = false; }
  }
  async end(reason, winner) {
    if (this.finished) return;
    this.finished = true; this.endedAt = Date.now();
    this.broadcast({ t: "end", reason, winner, seed: this.seed, commit: this.commit, rolls: this.rolls });
    await this.schedule();
  }
  async schedule() {
    const c = [];
    if (this.finished) c.push(this.endedAt + CLEANUP_MS);
    else if (!this.started) c.push(this.createdAt + START_WINDOW_MS);
    else { c.push(this.deadline); this.gone.forEach(t => { if (t) c.push(t + this.graceMs); }); }
    await this.state.storage.setAlarm(Math.max(Date.now() + 50, Math.min(...c)));
  }
  async alarm() {
    if (!this.g) return;
    const now = Date.now();
    if (this.finished) { this.socks.forEach(s => { try { s && s.close(1000, "done"); } catch {} }); await this.state.storage.deleteAll(); return; }
    if (!this.started) return this.end("abandoned", null);
    for (const i of [0, 1]) if (this.gone[i] && now >= this.gone[i] + this.graceMs) return this.end("disconnect", 1 - i);
    if (now >= this.deadline) {
      const p = this.g.turn; this.idle[p]++;
      if (this.idle[p] >= MAX_IDLE_TURNS) return this.end("idle", 1 - p);
      return this.doRoll(); // idle player gets an automatic roll
    }
    await this.schedule();
  }
}
