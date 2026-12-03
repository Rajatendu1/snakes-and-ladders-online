// Shared game engine: runs on the server (authority) and in the browser (verification + practice).
export const SNAKES = { 16: 6, 47: 26, 49: 11, 56: 53, 62: 19, 64: 60, 87: 24, 93: 73, 95: 75, 98: 78 };
export const LADDERS = { 1: 38, 4: 14, 9: 31, 21: 42, 28: 84, 36: 44, 51: 67, 71: 91, 80: 100 };
export const TURN_MS = 25000;

export function newGame(players = 2) {
  return { pos: Array(players).fill(0), turn: 0, sixes: 0, winner: null };
}

// Apply one roll for whoever's turn it is. Mutates g, returns an event describing what happened.
export function applyRoll(g, roll) {
  if (g.winner !== null) throw new Error("game over");
  if (!Number.isInteger(roll) || roll < 1 || roll > 6) throw new Error("bad roll");
  const p = g.turn, from = g.pos[p];
  let to = from, landed = from, via = null;
  if (from + roll <= 100) {
    landed = from + roll;
    to = landed;
    if (SNAKES[landed] !== undefined) { to = SNAKES[landed]; via = "snake"; }
    else if (LADDERS[landed] !== undefined) { to = LADDERS[landed]; via = "ladder"; }
  }
  g.pos[p] = to;
  let extra = false;
  if (to === 100) { g.winner = p; }
  else if (roll === 6 && g.sixes < 2) { g.sixes++; extra = true; }
  else { g.sixes = 0; g.turn = (p + 1) % g.pos.length; }
  return { player: p, roll, from, landed, to, via, extra, next: g.turn, winner: g.winner };
}

// ---- provably fair dice ----
const enc = new TextEncoder();
export const toHex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
export const fromHex = h => Uint8Array.from(h.match(/../g).map(x => parseInt(x, 16)));
export function randomSeedHex() { return toHex(crypto.getRandomValues(new Uint8Array(32))); }
export async function commitOf(seedHex) { return toHex(await crypto.subtle.digest("SHA-256", fromHex(seedHex))); }
// Roll i = HMAC-SHA256(seed, "roll:" + i), read as 32-bit words, rejecting values that would bias mod 6.
export async function rollFor(seedHex, i) {
  const key = await crypto.subtle.importKey("raw", fromHex(seedHex), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode("roll:" + i)));
  const dv = new DataView(mac.buffer);
  for (let k = 0; k < 8; k++) { const w = dv.getUint32(k * 4); if (w < 4294967292) return (w % 6) + 1; }
  return 1; // probability about 1e-77
}
// Replays a finished game from its seed and returns {ok, reason}.
export async function verifyGame({ commit, seed, rolls, winner, players = 2 }) {
  if (await commitOf(seed) !== commit) return { ok: false, reason: "seed does not match the commitment shown at the start" };
  const g = newGame(players);
  for (let i = 0; i < rolls.length; i++) {
    if (await rollFor(seed, i) !== rolls[i]) return { ok: false, reason: "roll " + (i + 1) + " differs from the seeded value" };
    applyRoll(g, rolls[i]);
  }
  if (winner !== null && winner !== undefined && g.winner !== null && g.winner !== winner) return { ok: false, reason: "winner differs" };
  return { ok: true, winner: g.winner };
}
// Board geometry helper (1..100 boustrophedon). Returns {col,row} with row 0 at the top. 0 is the start pad below the board.
export function cell(n) {
  if (n <= 0) return { col: 0, row: 10 };
  const r = Math.floor((n - 1) / 10), c = (n - 1) % 10;
  return { col: r % 2 === 0 ? c : 9 - c, row: 9 - r };
}
