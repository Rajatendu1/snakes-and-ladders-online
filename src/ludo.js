import { randomSeedHex, commitOf, rollFor, toHex } from "../public/engine.js";
import { newLudo, legalMoves, applyMove, eliminate, pickToken, seatsFor } from "../public/ludo-engine.js";

const ADJ = ["Brave", "Sneaky", "Lucky", "Calm", "Swift", "Jolly", "Quiet", "Bold", "Merry", "Clever", "Wild", "Gentle"];
const ANIMAL = ["Otter", "Falcon", "Panda", "Gecko", "Lynx", "Heron", "Tiger", "Koala", "Fox", "Whale", "Mongoose", "Peacock"];
const rnd = n => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const randHex = n => toHex(crypto.getRandomValues(new Uint8Array(n)));
const send = (ws, o) => { try { ws.send(JSON.stringify(o)); } catch {} };
function safeEqual(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
function limiter(n, ms) { const t = []; return () => { const now = Date.now(); while (t.length && now - t[0] > ms) t.shift(); t.push(now); return t.length <= n; }; }
const TURN_MS = 25000, START_WINDOW_MS = 60000, GRACE_MS = 45000, MAX_IDLE = 3, CLEANUP_MS = 10 * 60 * 1000;
const WAIT_MS = 15000, QUEUE_TTL_MS = 5 * 60 * 1000;

// ---------------------------------------------------------------- queue: 2 to 4 random players. Starts at 4, or after WAIT_MS with 2 or more.
export class LudoQueue {
  constructor(state, env) { this.env = env; this.queue = []; this.joins = new Map(); this.waitMs = Number(env.LUDO_WAIT_MS) || WAIT_MS; this.timer = null; }
  async fetch(req) {
    const pair = new WebSocketPair(), [client, server] = Object.values(pair); server.accept();
    const e = { alive: true, ws: server, ip: req.headers.get("x-ip-hash"), queued: false, ok: limiter(5, 5000), joinedAt: 0 };
    server.addEventListener("message", ev => this.onMessage(e, ev.data).catch(err => console.error("ludo q", String(err))));
    const drop = () => { e.alive = false; this.queue = this.queue.filter(q => q !== e); this.announce(); };
    server.addEventListener("close", drop); server.addEventListener("error", drop);
    return new Response(null, { status: 101, webSocket: client });
  }
  announce() { const ips = new Set(this.queue.map(q => q.ip)); this.queue.forEach(q => send(q.ws, { t: "queued", waiting: ips.size })); }
  async onMessage(e, data) {
    if (typeof data !== "string" || data.length > 2000) return e.ws.close(1009, "too big");
    if (!e.ok()) return e.ws.close(1008, "rate limit");
    let m; try { m = JSON.parse(data); } catch { return e.ws.close(1003, "bad json"); }
    if (m.t === "leave") { this.queue = this.queue.filter(q => q !== e); e.queued = false; return send(e.ws, { t: "left" }); }
    if (m.t !== "join" || e.queued) return;
    const now = Date.now(), js = (this.joins.get(e.ip) || []).filter(t => now - t < 60000); js.push(now); this.joins.set(e.ip, js);
    if (js.length > 6) return send(e.ws, { t: "error", code: "slow_down", msg: "Too many tries. Wait a minute." });
    if (this.env.ALLOW_SAME_IP !== "1" && this.queue.some(q => q.ip === e.ip)) return send(e.ws, { t: "error", code: "already_queued", msg: "You are already in the queue." });
    if (this.queue.length >= 2000) return send(e.ws, { t: "error", code: "busy", msg: "Queue is full. Try again soon." });
    if (this.env.TURNSTILE_SECRET) {
      const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: new URLSearchParams({ secret: this.env.TURNSTILE_SECRET, response: String(m.turnstile || "") }) });
      const j = await r.json().catch(() => ({})); if (!j.success) return send(e.ws, { t: "error", code: "bot_check", msg: "Bot check failed. Refresh and retry." });
    }
    e.queued = true; e.joinedAt = now; this.queue.push(e); this.announce(); this.kick();
  }
  kick() { if (!this.timer) this.timer = setInterval(() => { this.tick().catch(err => console.error("ludo tick", String(err))); if (!this.queue.length) { clearInterval(this.timer); this.timer = null; } }, 1000); this.tick().catch(() => {}); }
  async tick() {
    const now = Date.now();
    this.queue = this.queue.filter(q => q.alive && now - q.joinedAt < QUEUE_TTL_MS);
    for (;;) {
      const pick = [], ips = new Set();
      for (const q of this.queue) if (this.env.ALLOW_SAME_IP === "1" || !ips.has(q.ip)) { ips.add(q.ip); pick.push(q); if (pick.length === 4) break; }
      if (pick.length < 2) return;
      if (pick.length < 4 && now - pick[0].joinedAt < this.waitMs) return;
      this.queue = this.queue.filter(q => !pick.includes(q));
      const id = randHex(16), names = []; for (let i = 0; i < pick.length; i++) { let n; do { n = ADJ[rnd(ADJ.length)] + " " + ANIMAL[rnd(ANIMAL.length)]; } while (names.includes(n)); names.push(n); }
      const tokens = pick.map(() => randHex(16));
      const r = await this.env.LUDO_MATCH.get(this.env.LUDO_MATCH.idFromName(id)).fetch("https://do/init", { method: "POST", body: JSON.stringify({ players: pick.map((p, k) => ({ token: tokens[k], name: names[k] })) }) });
      if (!r.ok) { this.queue.unshift(...pick); return; }
      pick.forEach((p, k) => { send(p.ws, { t: "matched", matchId: id, token: tokens[k], you: k, names, seats: seatsFor(pick.length) }); p.queued = false; setTimeout(() => { try { p.ws.close(1000, "matched"); } catch {} }, 200); });
      try { this.env.STATS.get(this.env.STATS.idFromName("global")).fetch("https://do/inc?m=match").catch(() => {}); } catch {}
    }
  }
}

// ---------------------------------------------------------------- match: server-authoritative Ludo
export class LudoMatch {
  constructor(state, env) { this.state = state; this.turnMs = Number(env.TURN_MS) || TURN_MS; this.graceMs = Number(env.GRACE_MS) || GRACE_MS; this.g = null; this.finished = false; }
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/init") {
      if (this.g || req.method !== "POST") return new Response("no", { status: 409 });
      const { players } = await req.json(); if (!Array.isArray(players) || players.length < 2 || players.length > 4) return new Response("bad", { status: 400 });
      this.players = players; this.n = players.length; this.seed = randomSeedHex(); this.commit = await commitOf(this.seed);
      this.g = newLudo(seatsFor(this.n)); this.log = []; this.outs = []; this.pending = null; this.idle = players.map(() => 0);
      this.socks = players.map(() => null); this.gone = players.map(() => null); this.started = false; this.deadline = null; this.createdAt = Date.now();
      await this.schedule(); return new Response("ok");
    }
    if (!this.g) return new Response("Unknown match", { status: 404 });
    const token = url.searchParams.get("token") || "", idx = this.players.findIndex(p => safeEqual(p.token, token));
    if (idx < 0) return new Response("Forbidden", { status: 403 });
    const pair = new WebSocketPair(), [client, server] = Object.values(pair); server.accept();
    if (this.socks[idx]) { try { this.socks[idx].close(1000, "replaced"); } catch {} }
    this.socks[idx] = server; this.gone[idx] = null;
    const ok = limiter(12, 1000);
    server.addEventListener("message", ev => this.onMessage(idx, server, ev.data, ok).catch(err => console.error("ludo msg", String(err))));
    const bye = ev => { if (this.socks[idx] === server) { this.socks[idx] = null; if (!this.finished) { this.gone[idx] = Date.now(); this.broadcast({ t: "presence", player: idx, online: false }); this.schedule(); } } };
    server.addEventListener("close", bye); server.addEventListener("error", bye);
    this.sendState(idx); this.broadcast({ t: "presence", player: idx, online: true }, idx);
    if (!this.started && this.socks.every((s, i) => s || this.g.out[i])) { this.started = true; this.deadline = Date.now() + this.turnMs; this.broadcastState(); await this.schedule(); }
    return new Response(null, { status: 101, webSocket: client });
  }
  snapshot(you) { return { t: "state", you, names: this.players.map(p => p.name), seats: this.g.seats, prog: this.g.prog, out: this.g.out, turn: this.g.turn, started: this.started, deadline: this.deadline, serverNow: Date.now(), commit: this.commit, rolls: this.log.length, pending: this.pending && this.pending.player === you ? this.pending : (this.pending ? { player: this.pending.player, roll: this.pending.roll, legal: [] } : null), online: this.socks.map(s => !!s), finished: this.finished }; }
  sendState(i) { if (this.socks[i]) send(this.socks[i], this.snapshot(i)); }
  broadcastState() { this.socks.forEach((s, i) => this.sendState(i)); }
  broadcast(o, except) { this.socks.forEach((s, i) => { if (s && i !== except) send(s, o); }); }
  async onMessage(idx, ws, data, ok) {
    if (typeof data !== "string" || data.length > 200) return ws.close(1009, "too big");
    if (!ok()) return ws.close(1008, "rate limit");
    let m; try { m = JSON.parse(data); } catch { return ws.close(1003, "bad json"); }
    if (m.t === "roll") {
      if (this.finished || !this.started || this.g.turn !== idx || this.pending || this.busy) return;
      this.idle[idx] = 0; await this.doRoll();
    } else if (m.t === "move") {
      if (this.finished || !this.pending || this.pending.player !== idx || this.busy) return;
      if (!Number.isInteger(m.tok) || !this.pending.legal.includes(m.tok)) return send(ws, { t: "error", code: "bad_move" });
      this.idle[idx] = 0; await this.doMove(m.tok);
    } else if (m.t === "resign" && !this.finished && !this.g.out[idx]) await this.drop(idx, "resign");
  }
  async doRoll() {
    this.busy = true;
    try {
      const roll = await rollFor(this.seed, this.log.length), pl = this.g.turn, legal = legalMoves(this.g, roll);
      this.deadline = Date.now() + this.turnMs;
      if (legal.length > 1) { this.pending = { player: pl, roll, legal }; this.broadcast({ t: "rolled", player: pl, roll, legal, deadline: this.deadline, serverNow: Date.now() }); await this.schedule(); return; }
      this.broadcast({ t: "rolled", player: pl, roll, legal, deadline: this.deadline, serverNow: Date.now() });
      await this.finishMove(roll, legal.length ? legal[0] : null);
    } finally { this.busy = false; }
  }
  async doMove(tok) { this.busy = true; try { const roll = this.pending.roll; this.pending = null; await this.finishMove(roll, tok); } finally { this.busy = false; } }
  async finishMove(roll, tok) {
    const ev = applyMove(this.g, roll, tok); this.log.push({ r: roll, k: tok === null ? -1 : tok });
    this.deadline = Date.now() + this.turnMs;
    this.broadcast({ t: "moved", ...ev, deadline: this.deadline, serverNow: Date.now(), n: this.log.length });
    if (this.g.winner !== null) await this.end("win", this.g.winner); else await this.schedule();
  }
  async drop(idx, reason) {
    if (this.g.out[idx]) return;
    const w = eliminate(this.g, idx); this.outs.push({ at: this.log.length, p: idx }); this.pending = this.pending && this.pending.player === idx ? null : this.pending;
    this.broadcast({ t: "out", player: idx, reason, turn: this.g.turn, deadline: (this.deadline = Date.now() + this.turnMs), serverNow: Date.now(), prog: this.g.prog });
    if (w !== null) await this.end(reason === "win" ? "win" : "last_standing", w); else await this.schedule();
  }
  async end(reason, winner) {
    if (this.finished) return; this.finished = true; this.endedAt = Date.now();
    this.broadcast({ t: "end", reason, winner, seed: this.seed, commit: this.commit, log: this.log, outs: this.outs, seats: this.g.seats });
    await this.schedule();
  }
  async schedule() {
    const c = [];
    if (this.finished) c.push(this.endedAt + CLEANUP_MS);
    else if (!this.started) c.push(this.createdAt + START_WINDOW_MS);
    else { c.push(this.deadline); this.gone.forEach((t, i) => { if (t && !this.g.out[i]) c.push(t + this.graceMs); }); }
    await this.state.storage.setAlarm(Math.max(Date.now() + 50, Math.min(...c)));
  }
  async alarm() {
    if (!this.g) return; const now = Date.now();
    if (this.finished) { this.socks.forEach(s => { try { s && s.close(1000, "done"); } catch {} }); await this.state.storage.deleteAll(); return; }
    if (!this.started) return this.end("abandoned", null);
    for (let i = 0; i < this.n; i++) if (this.gone[i] && !this.g.out[i] && now >= this.gone[i] + this.graceMs) { await this.drop(i, "disconnect"); if (this.finished) return; }
    if (now >= this.deadline && !this.busy) {
      const p = this.g.turn; this.idle[p]++;
      if (this.idle[p] >= MAX_IDLE) return this.drop(p, "idle");
      if (this.pending) { const pd = this.pending; await this.doMoveAuto(pd); } else await this.doRoll();
      return;
    }
    await this.schedule();
  }
  async doMoveAuto(pd) { await this.doMove(pickToken(this.g, pd.roll, pd.legal)); }
}
