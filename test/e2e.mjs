// End-to-end check against a running `wrangler dev` (default http://localhost:8787).
import assert from "node:assert/strict";
import { verifyGame } from "../public/engine.js";
const BASE = process.env.BASE || "localhost:8787";
const open = (path) => new Promise((res, rej) => { const ws = new WebSocket("ws://" + BASE + path); ws.buf = []; ws.addEventListener("message", ev => ws.buf.push(JSON.parse(ev.data))); ws.onopen = () => res(ws); ws.onerror = e => rej(new Error("ws error " + path)); });
const next = (ws, pred = () => true, ms = 8000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error("timeout waiting; saw " + JSON.stringify(ws.buf.map(m => m.t)))), ms); const tick = () => { const i = ws.buf.findIndex(pred); if (i >= 0) { clearTimeout(t); res(ws.buf.splice(i, 1)[0]); } else setTimeout(tick, 10); }; tick(); });

const qa = await open("/ws/queue"), qb = await open("/ws/queue");
const ma = next(qa, m => m.t === "matched"), mb = next(qb, m => m.t === "matched");
qa.send(JSON.stringify({ t: "join" })); qb.send(JSON.stringify({ t: "join" }));
const [A, B] = await Promise.all([ma, mb]);
assert.equal(A.matchId, B.matchId); assert.notEqual(A.token, B.token); assert.deepEqual(A.you, 0); assert.deepEqual(B.you, 1);
console.log("matched", A.names);

// bad token rejected
await assert.rejects(open("/ws/match/" + A.matchId + "?token=deadbeef"));
// unknown match id rejected
await assert.rejects(open("/ws/match/" + "0".repeat(32) + "?token=x"));

const wa = await open("/ws/match/" + A.matchId + "?token=" + A.token);
const sa = await next(wa, m => m.t === "state");
const wb = await open("/ws/match/" + B.matchId + "?token=" + B.token);
const sb = await next(wb, m => m.t === "state");
assert.equal(sa.commit, sb.commit);
const startA = await next(wa, m => m.t === "state" && m.started);
assert.equal(startA.turn, 0);
// B rolling out of turn is refused
wb.send(JSON.stringify({ t: "roll" }));
const err = await next(wb, m => m.t === "error"); assert.equal(err.code, "not_your_turn");

// play to the end, each side rolling on its turn
const socks = [wa, wb]; let turn = 0, last, rolls = 0; const endP = [next(wa, m => m.t === "end", 60000), next(wb, m => m.t === "end", 60000)];
const evs = [[], []]; socks.forEach((s, i) => s.addEventListener("message", ev => { const m = JSON.parse(ev.data); if (m.t === "roll") evs[i].push(m); }));
let pendingTurn = 0, guard = 0;
while (guard++ < 3000) {
  const n = evs[0].length;
  socks[pendingTurn].send(JSON.stringify({ t: "roll" }));
  for (let w = 0; w < 400 && evs[0].length === n; w++) await new Promise(r => setTimeout(r, 5));
  const e = evs[0][evs[0].length - 1];
  assert(evs[0].length > n, "roll event arrived");
  if (e.winner !== null) break;
  pendingTurn = e.next;
  await new Promise(r => setTimeout(r, 200)); // stay under the per-socket rate limit
}
const [endA, endB] = await Promise.all(endP);
assert.equal(endA.reason, "win"); assert.deepEqual(endA.rolls, endB.rolls);
const v = await verifyGame({ commit: endA.commit, seed: endA.seed, rolls: endA.rolls, winner: endA.winner });
assert.equal(v.ok, true); assert.equal(v.winner, endA.winner);
console.log("game finished in", endA.rolls.length, "rolls, winner", endA.winner, "verified");

// rate limit: spam closes the socket
const qs = await open("/ws/queue"); const closed = new Promise(r => qs.onclose = ev => r(ev.code));
for (let i = 0; i < 20; i++) qs.send("{}");
assert.equal(await closed, 1008);
console.log("rate limit ok");
process.exit(0);
