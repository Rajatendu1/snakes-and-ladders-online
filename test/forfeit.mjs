// Forfeit paths. Run against: wrangler dev --var TURN_MS:400 --var GRACE_MS:1500 (default localhost:8787)
// or a live deploy with real timers via BASE=host SECURE=1 ORIGIN=https://host (slow: ~100s for idle).
import assert from "node:assert/strict";
import WebSocket from "ws";
const BASE = process.env.BASE || "localhost:8787", SEC = process.env.SECURE ? "wss://" : "ws://", ORIGIN = process.env.ORIGIN;
const open = (path) => new Promise((res, rej) => { const ws = new WebSocket(SEC + BASE + path, ORIGIN ? { headers: { Origin: ORIGIN } } : {}); ws.buf = []; ws.on("message", d => ws.buf.push(JSON.parse(d))); ws.on("open", () => res(ws)); ws.on("error", rej); });
const next = (ws, pred, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error("timeout; saw " + JSON.stringify(ws.buf.map(m => m.t)))), ms); const tick = () => { const i = ws.buf.findIndex(pred); if (i >= 0) { clearTimeout(t); res(ws.buf.splice(i, 1)[0]); } else setTimeout(tick, 20); }; tick(); });
async function pair() {
  const qa = await open("/ws/queue"), qb = await open("/ws/queue");
  const ma = next(qa, m => m.t === "matched", 8000), mb = next(qb, m => m.t === "matched", 8000);
  qa.send(JSON.stringify({ t: "join" })); qb.send(JSON.stringify({ t: "join" }));
  const [A, B] = await Promise.all([ma, mb]);
  const wa = await open("/ws/match/" + A.matchId + "?token=" + A.token), wb = await open("/ws/match/" + B.matchId + "?token=" + B.token);
  await next(wa, m => m.t === "state" && m.started, 8000);
  return { wa, wb, A, B, qa, qb };
}
const IDLE_MS = Number(process.env.IDLE_WAIT || 15000);
let t0 = Date.now();
{ const { wa, wb } = await pair(); const e = await next(wb, m => m.t === "end", IDLE_MS);
  assert.equal(e.reason, "idle"); assert.equal(e.winner, 1); console.log("idle forfeit OK: both idle, first idler loses, reason=idle winner=1 after", Date.now() - t0, "ms"); wa.close(); wb.close(); }
t0 = Date.now();
{ const { wa, wb } = await pair(); const ended = next(wa, m => m.t === "end", 20000); wb.close();
  const e = await ended; assert.equal(e.reason, "disconnect"); assert.equal(e.winner, 0); console.log("disconnect forfeit OK: reason=disconnect winner=0 after", Date.now() - t0, "ms"); wa.close(); }
// reconnect within grace keeps the game
{ const { wa, wb, B } = await pair(); wb.close(); await new Promise(r => setTimeout(r, 300));
  const wb2 = await open("/ws/match/" + B.matchId + "?token=" + B.token); const s = await next(wb2, m => m.t === "state", 3000);
  assert.equal(s.finished, false); console.log("reconnect within grace OK"); wa.close(); wb2.close(); }
process.exit(0);
