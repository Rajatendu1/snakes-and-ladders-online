import test from "node:test";
import assert from "node:assert/strict";
import { newGame, applyRoll, rollFor, commitOf, randomSeedHex, verifyGame, SNAKES, LADDERS, cell } from "../public/engine.js";

test("ladder, snake, overshoot, win", () => {
  const g = newGame();
  let e = applyRoll(g, 3); assert.equal(e.to, 3); assert.equal(g.turn, 1);
  g.turn = 0; g.pos[0] = 1; e = applyRoll(g, 3); assert.equal(e.landed, 4); assert.equal(e.to, 14); assert.equal(e.via, "ladder");
  g.turn = 0; g.pos[0] = 13; e = applyRoll(g, 3); assert.equal(e.to, 6); assert.equal(e.via, "snake");
  g.turn = 0; g.pos[0] = 98 - 0; g.pos[0] = 99; e = applyRoll(g, 2); assert.equal(e.to, 99); // overshoot stays
  g.turn = 0; e = applyRoll(g, 1); assert.equal(e.to, 100); assert.equal(g.winner, 0);
  assert.throws(() => applyRoll(g, 1));
});
test("six gives an extra turn, third six passes", () => {
  const g = newGame();
  assert.equal(applyRoll(g, 6).extra, true); assert.equal(g.turn, 0);
  assert.equal(applyRoll(g, 6).extra, true); assert.equal(g.turn, 0);
  assert.equal(applyRoll(g, 6).extra, false); assert.equal(g.turn, 1);
});
test("rejects bad rolls", () => { for (const r of [0, 7, 1.5, NaN, "3"]) assert.throws(() => applyRoll(newGame(), r)); });
test("board has no snake/ladder conflicts and ends are sane", () => {
  for (const [a, b] of Object.entries(SNAKES)) { assert(+a > b); assert(!(a in LADDERS)); assert(!(b in SNAKES)); }
  for (const [a, b] of Object.entries(LADDERS)) { assert(+a < b); assert(!(a in SNAKES)); }
  assert.deepEqual(cell(1), { col: 0, row: 9 }); assert.deepEqual(cell(10), { col: 9, row: 9 });
  assert.deepEqual(cell(11), { col: 9, row: 8 }); assert.deepEqual(cell(100), { col: 0, row: 0 });
});
test("dice deterministic, fair-ish, verifiable", async () => {
  const seed = randomSeedHex(), seed2 = randomSeedHex();
  assert.equal(await rollFor(seed, 5), await rollFor(seed, 5));
  const counts = Array(7).fill(0); for (let i = 0; i < 6000; i++) counts[await rollFor(seed2, i)]++;
  for (let f = 1; f <= 6; f++) assert(counts[f] > 850 && counts[f] < 1150, "face " + f + " " + counts[f]);
});
test("verifyGame accepts honest, rejects tampered", async () => {
  const seed = randomSeedHex(), commit = await commitOf(seed), g = newGame(), rolls = [];
  for (let i = 0; g.winner === null && i < 5000; i++) { const r = await rollFor(seed, i); rolls.push(r); applyRoll(g, r); }
  assert(g.winner !== null, "game finishes");
  assert.equal((await verifyGame({ commit, seed, rolls, winner: g.winner })).ok, true);
  const bad = rolls.slice(); bad[3] = bad[3] === 1 ? 2 : 1;
  assert.equal((await verifyGame({ commit, seed, rolls: bad, winner: g.winner })).ok, false);
  assert.equal((await verifyGame({ commit: "00", seed, rolls, winner: g.winner })).ok, false);
});
