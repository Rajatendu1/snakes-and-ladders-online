// Ludo rules, shared by the server (authority), the browser (verification, practice) and tests.
// Progress per token: -1 = in the yard, 0..50 = on the shared 52-cell ring (51 cells walked), 51..55 = own home column, 56 = home.
import { rollFor } from "./engine.js";
export const HOME = 56;
export const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
export const absPos = (seat, p) => (seat * 13 + p) % 52;

export function newLudo(seats) { return { seats: seats.slice(), prog: seats.map(() => [-1, -1, -1, -1]), out: seats.map(() => false), turn: 0, sixes: 0, winner: null }; }
export function legalMoves(g, roll) {
  const out = [];
  g.prog[g.turn].forEach((p, t) => { if (p === -1 ? roll === 6 : p < HOME && p + roll <= HOME) out.push(t); });
  return out;
}
function nextTurn(g) { let n = g.turn; for (let i = 0; i < g.seats.length; i++) { n = (n + 1) % g.seats.length; if (!g.out[n]) return n; } return g.turn; }
// Applies a roll with a chosen token (or null to pass when there is no legal move). Returns an event.
export function applyMove(g, roll, tok) {
  if (g.winner !== null) throw new Error("game over");
  const pl = g.turn, seat = g.seats[pl], legal = legalMoves(g, roll);
  if (tok === null ? legal.length !== 0 : !legal.includes(tok)) throw new Error("illegal move");
  let from = null, to = null; const captured = [];
  if (tok !== null) {
    from = g.prog[pl][tok]; to = from === -1 ? 0 : from + roll; g.prog[pl][tok] = to;
    if (to <= 50 && !SAFE.has(absPos(seat, to))) {
      const a = absPos(seat, to);
      g.seats.forEach((s, q) => { if (q === pl) return; g.prog[q].forEach((pq, u) => { if (pq >= 0 && pq <= 50 && absPos(s, pq) === a) { g.prog[q][u] = -1; captured.push({ player: q, token: u }); } }); });
    }
    if (g.prog[pl].every(p => p === HOME)) g.winner = pl;
  }
  g.sixes = roll === 6 ? g.sixes + 1 : 0;
  const extra = g.winner === null && tok !== null && (roll === 6 || captured.length > 0 || to === HOME) && g.sixes < 3;
  if (g.winner === null && !extra) { g.sixes = 0; g.turn = nextTurn(g); }
  return { player: pl, roll, tok, from, to, captured, extra, next: g.turn, winner: g.winner };
}
// Takes a player out (resign, idle, disconnect). Returns the winner if only one player is left.
export function eliminate(g, pl) {
  g.out[pl] = true; g.prog[pl] = [-1, -1, -1, -1];
  const left = g.out.map((o, i) => (o ? -1 : i)).filter(i => i >= 0);
  if (left.length === 1) g.winner = left[0];
  else if (g.turn === pl && left.length > 1) { g.sixes = 0; g.turn = nextTurn(g); }
  return g.winner;
}
// Computer / auto-play choice: capture, else finish, else leave yard, else furthest token.
export function pickToken(g, roll, legal) {
  const pl = g.turn, seat = g.seats[pl], score = t => {
    const p = g.prog[pl][t], to = p === -1 ? 0 : p + roll; let s = to + (p === -1 ? 20 : 0);
    if (to === HOME) s += 60;
    if (to <= 50 && !SAFE.has(absPos(seat, to))) g.seats.forEach((o, q) => { if (q !== pl) g.prog[q].forEach(pq => { if (pq >= 0 && pq <= 50 && absPos(o, pq) === absPos(seat, to)) s += 100; }); });
    if (SAFE.has(absPos(seat, to)) && to <= 50) s += 8;
    return s;
  };
  return legal.slice().sort((a, b) => score(b) - score(a))[0];
}
export const seatsFor = n => (n === 2 ? [0, 2] : n === 3 ? [0, 1, 2] : [0, 1, 2, 3]);
// Replays a finished game. log = [{r: roll, k: token or -1}, ...]; outs = [{at: index into log, p: player}] eliminations in order.
export async function verifyLudo({ commit, seed, seats, log, outs = [], winner, commitOf }) {
  if (await commitOf(seed) !== commit) return { ok: false, reason: "seed does not match the commitment shown at the start" };
  const g = newLudo(seats); let o = 0;
  for (let i = 0; i <= log.length; i++) {
    while (o < outs.length && outs[o].at === i) eliminate(g, outs[o++].p);
    if (i === log.length) break;
    const e = log[i];
    if (await rollFor(seed, i) !== e.r) return { ok: false, reason: "roll " + (i + 1) + " differs from the seeded value" };
    try { applyMove(g, e.r, e.k < 0 ? null : e.k); } catch { return { ok: false, reason: "move " + (i + 1) + " is not legal" }; }
  }
  if (winner !== null && winner !== undefined && g.winner !== null && g.winner !== winner) return { ok: false, reason: "winner differs" };
  return { ok: true, winner: g.winner };
}
// ---- board geometry on a 15x15 grid (cell centres are +0.5)
export const RING = [];
{ const seg = (a, b, dx, dy, n) => { for (let i = 0; i < n; i++) RING.push([a + dx * i, b + dy * i]); };
  seg(1, 6, 1, 0, 5); seg(6, 5, 0, -1, 6); seg(7, 0, 1, 0, 2); seg(8, 1, 0, 1, 5); seg(9, 6, 1, 0, 6); seg(14, 7, 0, 1, 2);
  seg(13, 8, -1, 0, 5); seg(8, 9, 0, 1, 6); seg(7, 14, -1, 0, 2); seg(6, 13, 0, -1, 5); seg(5, 8, -1, 0, 6); seg(0, 7, 0, -1, 2); }
export const HOMECOL = [[1, 7, 1, 0], [7, 1, 0, 1], [13, 7, -1, 0], [7, 13, 0, -1]].map(([x, y, dx, dy]) => [0, 1, 2, 3, 4].map(i => [x + dx * i, y + dy * i]));
export const YARD = [[1.5, 1.5], [10.5, 1.5], [10.5, 10.5], [1.5, 10.5]].map(([x, y]) => [[x + 1, y + 1], [x + 3, y + 1], [x + 1, y + 3], [x + 3, y + 3]].map(([a, b]) => [a - 0.5 + 0.5, b - 0.5 + 0.5]));
