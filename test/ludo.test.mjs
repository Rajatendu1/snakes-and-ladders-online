import assert from "node:assert";
import { RING, HOMECOL, newLudo, legalMoves, applyMove, eliminate, verifyLudo, pickToken, absPos } from "../public/ludo-engine.js";
import { randomSeedHex, commitOf, rollFor } from "../public/engine.js";
assert.equal(RING.length, 52); assert.equal(new Set(RING.map(c => c.join())).size, 52);
for (let s = 0; s < 4; s++) { const a = RING[(s * 13 + 50) % 52], h = HOMECOL[s][0]; assert.equal(Math.abs(a[0] - h[0]) + Math.abs(a[1] - h[1]), 1, "home column adjacent to seat " + s); }
let g = newLudo([0, 2]); assert.deepEqual(legalMoves(g, 5), []); assert.deepEqual(legalMoves(g, 6), [0, 1, 2, 3]);
let e = applyMove(g, 5, null); assert.equal(g.turn, 1);
// capture: seat0 token at p=5 (abs 5), seat2 token enters... put seat2 token on abs 5 -> p = (5-26+52)%52 = 31
g = newLudo([0, 2]); g.prog[0][0] = 2; g.prog[1][0] = 31; e = applyMove(g, 3, 0); assert.equal(e.captured.length, 1); assert.equal(g.prog[1][0], -1); assert.equal(e.extra, true);
// safe square: no capture on abs 8
g = newLudo([0, 2]); g.prog[0][0] = 5; g.prog[1][0] = (8 - 26 + 52) % 52; e = applyMove(g, 3, 0); assert.equal(e.captured.length, 0);
// exact finish
g = newLudo([0, 2]); g.prog[0][0] = 54; assert.deepEqual(legalMoves(g, 3), []); assert.deepEqual(legalMoves(g, 2), [0]);
g.prog[0][1] = g.prog[0][2] = g.prog[0][3] = 56; e = applyMove(g, 2, 0); assert.equal(g.winner, 0);
// three sixes in a row ends the turn
g = newLudo([0, 2]); g.prog[0][0] = 10; applyMove(g, 6, 0); applyMove(g, 6, 0); e = applyMove(g, 6, 0); assert.equal(e.extra, false); assert.equal(g.turn, 1);
// elimination
g = newLudo([0, 1, 2]); eliminate(g, 1); assert.equal(g.out[1], true); g.turn = 0; applyMove(g, 4, null); assert.equal(g.turn, 2); eliminate(g, 2); assert.equal(g.winner, 0);
// full random game replays and verifies
for (const n of [2, 3, 4]) {
  const seed = randomSeedHex(), commit = await commitOf(seed), seats = [[0, 2], [0, 1, 2], [0, 1, 2, 3]][n - 2]; g = newLudo(seats); const log = [];
  for (let i = 0; g.winner === null && i < 5000; i++) { const r = await rollFor(seed, i), lg = legalMoves(g, r), k = lg.length ? pickToken(g, r, lg) : null; applyMove(g, r, k); log.push({ r, k: k === null ? -1 : k }); }
  assert.notEqual(g.winner, null, "game finishes"); const v = await verifyLudo({ commit, seed, seats, log, winner: g.winner, commitOf }); assert.equal(v.ok, true, v.reason);
  log[3].r = log[3].r % 6 + 1; assert.equal((await verifyLudo({ commit, seed, seats, log, winner: g.winner, commitOf })).ok, false);
  console.log("players", n, "rolls", log.length, "winner", g.winner);
}
console.log("ludo engine ok");
