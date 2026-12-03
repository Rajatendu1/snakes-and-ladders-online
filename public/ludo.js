import { RING, HOMECOL, HOME, newLudo, legalMoves, applyMove, pickToken, seatsFor, verifyLudo } from "./ludo-engine.js";
import { commitOf, rollFor, randomSeedHex } from "./engine.js";
const NS = "http://www.w3.org/2000/svg", COL = ["#f87171", "#4ade80", "#fbbf24", "#60a5fa"], CN = ["Red", "Green", "Yellow", "Blue"];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const el = (tag, a = {}, p) => { const n = document.createElementNS(NS, tag); for (const k in a) n.setAttribute(k, a[k]); if (p) p.appendChild(n); return n; };
const YC = [[3, 3], [12, 3], [12, 12], [3, 12]];
const yardXY = (s, t) => [YC[s][0] + (t % 2 ? 0.95 : -0.95), YC[s][1] + (t > 1 ? 0.95 : -0.95)];
const cellXY = c => [c[0] + 0.5, c[1] + 0.5];
function xy(seat, p, t) {
  if (p === -1) return yardXY(seat, t);
  if (p <= 50) return cellXY(RING[(seat * 13 + p) % 52]);
  if (p < HOME) return cellXY(HOMECOL[seat][p - 51]);
  const a = [[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]][t]; return [7.5 + a[0] + [-0.9, 0, 0.9, 0][seat] * 0, 7.5 + a[1]].map((v, i) => v + (i ? 0 : 0)).map((v, i) => v + [[-0.9, 0], [0, -0.9], [0.9, 0], [0, 0.9]][seat][i]);
}
export function initLudo(ctx) {
  const { $, show, esc, turnstileToken, wsBase, recordResult } = ctx;
  let G = null, qws = null, qTimer = null;
  const SAFE_RING = [0, 8, 13, 21, 26, 34, 39, 47];

  function buildBoard() {
    const svg = $("lboard"); svg.innerHTML = "";
    for (let s = 0; s < 4; s++) { const x = [0, 9, 9, 0][s], y = [0, 0, 9, 9][s]; el("rect", { x: x + 0.1, y: y + 0.1, width: 5.8, height: 5.8, rx: 0.6, fill: COL[s], opacity: 0.16, stroke: COL[s], "stroke-width": 0.06 }, svg); el("rect", { x: x + 1, y: y + 1, width: 4, height: 4, rx: 0.5, fill: "#0b1220", opacity: 0.55 }, svg); }
    RING.forEach(([c, r], i) => { const safe = SAFE_RING.includes(i), seatStart = i % 13 === 0; el("rect", { x: c + 0.04, y: r + 0.04, width: 0.92, height: 0.92, rx: 0.14, fill: seatStart ? COL[i / 13] : "#16213a", opacity: seatStart ? 0.85 : 1, stroke: safe ? "#e8eefc" : "#233152", "stroke-width": safe ? 0.07 : 0.04 }, svg); if (safe && !seatStart) { const t = el("text", { x: c + 0.5, y: r + 0.7, "text-anchor": "middle", "font-size": 0.55, fill: "#8d9bbd" }, svg); t.textContent = "\u2605"; } });
    HOMECOL.forEach((col, s) => col.forEach(([c, r]) => el("rect", { x: c + 0.04, y: r + 0.04, width: 0.92, height: 0.92, rx: 0.14, fill: COL[s], opacity: 0.55 }, svg)));
    [[6, 6, 9, 6, 7.5, 7.5, 0], [9, 6, 9, 9, 7.5, 7.5, 1], [9, 9, 6, 9, 7.5, 7.5, 2], [6, 9, 6, 6, 7.5, 7.5, 3]].forEach(([a, b, c, d, e, f, s]) => el("polygon", { points: `${a},${b} ${c},${d} ${e},${f}`, fill: COL[s], opacity: 0.8 }, svg));
    for (let s = 0; s < 4; s++) for (let t = 0; t < 4; t++) { const [x, y] = yardXY(s, t); el("circle", { cx: x, cy: y, r: 0.42, fill: "#0b1220", stroke: COL[s], "stroke-width": 0.05, opacity: 0.8 }, svg); }
    G.toks = G.seats.map((seat, pl) => [0, 1, 2, 3].map(t => { const g = el("g", { class: "ltok" }, svg); el("circle", { r: 0.36, fill: COL[seat], stroke: "#0b1220", "stroke-width": 0.07 }, g); el("circle", { r: 0.16, fill: "#fff", opacity: 0.45, cx: -0.08, cy: -0.1 }, g); g.addEventListener("click", () => pickTok(pl, t)); return g; }));
    place(true);
  }
  function place(instant) {
    const seen = new Map();
    G.toks.forEach((row, pl) => row.forEach((g, t) => {
      const p = G.prog[pl][t], [x, y] = xy(G.seats[pl], p, t), key = p === -1 || p === HOME ? "u" + pl + t : x + "," + y, k = seen.get(key) || 0; seen.set(key, k + 1);
      const ox = k ? (k % 2 ? 0.2 : -0.2) : 0, oy = k > 1 ? 0.2 : 0;
      g.style.transition = instant || reduce ? "none" : ""; g.style.transform = `translate(${x + ox}px,${y + oy}px)`;
    }));
  }
  function pickTok(pl, t) { if (G && G.pending && G.pending.player === G.you && pl === G.you && G.pending.legal.includes(t)) { G.conn.send({ t: "move", tok: t }); G.pending.legal = []; mark(); } }
  function mark() {
    G.toks.forEach((row, pl) => row.forEach((g, t) => g.classList.toggle("can", !!(G.pending && G.pending.player === G.you && pl === G.you && G.pending.legal.includes(t)))));
    refresh();
  }
  function refresh() {
    const my = G.started && !G.over && G.turn === G.you && !G.pending && !G.busy && !G.out[G.you];
    $("lRoll").disabled = !my; $("lDice").disabled = !my;
    const who = G.names[G.turn];
    $("lTurn").textContent = G.over ? "Game over" : !G.started ? "Waiting for players to connect..." : G.out[G.you] ? "You are out of this game." : G.turn === G.you ? (G.pending ? "Pick a token to move." : "Your turn. Roll!") : who + " is playing...";
    G.names.forEach((n, i) => { const e = $("lp" + i); if (!e) return; e.classList.toggle("turn", G.started && !G.over && G.turn === i); e.classList.toggle("off", !!G.out[i] || (!G.online[i] && !G.local)); $("lps" + i).textContent = G.out[i] ? "Out" : G.prog[i].filter(p => p === HOME).length + " home"; });
  }
  setInterval(() => { if (!G || !G.started || G.over) return; const left = Math.max(0, G.deadline - (Date.now() + G.offset)), f = Math.min(1, left / 25000); G.names.forEach((_, i) => { const b = $("lpb" + i); if (b) b.style.width = (G.turn === i && !G.out[i] ? f * 100 : 0) + "%"; }); }, 250);

  function start(conn, you, names, seats, local) {
    G = { conn, you, names, seats, prog: seats.map(() => [-1, -1, -1, -1]), out: seats.map(() => false), turn: 0, started: false, deadline: 0, offset: 0, busy: 0, queue: Promise.resolve(), over: false, local, pending: null, online: seats.map(() => true), commit: "" };
    show("lgame"); buildBoard();
    $("lPlayers").innerHTML = names.map((n, i) => `<div class="pl" id="lp${i}" style="--c:${COL[seats[i]]}"><span class="pawn" style="background:${COL[seats[i]]}"></span><div><b>${esc(n)}${i === you && n !== "You" ? " (you)" : ""}</b><small id="lps${i}">0 home</small></div><span class="bar" id="lpb${i}"></span></div>`).join("");
    $("lLog").textContent = local ? "Practice game vs the computer. It doesn't count in your stats." : ""; $("lNote").textContent = ""; refresh();
  }
  const setFace = n => { const f = $("lFace"), P = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] }; f.innerHTML = ""; for (let i = 0; i < 9; i++) { const d = document.createElement("i"); if (!(P[n] || []).includes(i)) d.className = "h"; f.appendChild(d); } };
  async function showRoll(m) { G.busy++; refresh(); const d = $("lDice"); d.classList.add("rolling"); if (!reduce) for (let i = 0; i < 5; i++) { setFace(1 + Math.floor(Math.random() * 6)); await sleep(70); } setFace(m.roll); d.classList.remove("rolling"); G.busy--; }
  const nm = p => (p === G.you ? "You" : G.names[p]);
  async function animateMove(ev) {
    G.busy++; refresh();
    if (ev.tok === null) { $("lLog").textContent = `${nm(ev.player)} rolled ${ev.roll}. No move.`; await sleep(500); }
    else {
      const pl = ev.player, t = ev.tok; let msg = `${nm(ev.player)} rolled ${ev.roll}.`;
      if (ev.from === -1) { G.prog[pl][t] = 0; place(); await sleep(300); }
      else for (let p = ev.from + 1; p <= ev.to; p++) { G.prog[pl][t] = p; place(); await sleep(reduce ? 0 : 130); }
      G.prog[pl][t] = ev.to;
      for (const c of ev.captured) { G.prog[c.player][c.token] = -1; msg += ` ${nm(ev.player)} sent a ${CN[G.seats[c.player]]} token home!`; }
      if (ev.to === HOME) msg += " A token is home."; if (ev.extra) msg += " Roll again.";
      place(); $("lLog").textContent = msg; await sleep(300);
    }
    G.busy--; refresh();
  }
  function onServer(m) {
    if (!G) return;
    if (m.t === "state") {
      if (m.serverNow) G.offset = m.serverNow - Date.now();
      Object.assign(G, { names: m.names, commit: m.commit, started: m.started, turn: m.turn, deadline: m.deadline || 0, online: m.online || G.online, out: m.out || G.out });
      G.queue = G.queue.then(() => { G.prog = m.prog.map(r => r.slice()); G.pending = m.pending && m.pending.legal && m.pending.legal.length ? m.pending : null; place(true); mark(); });
    } else if (m.t === "rolled") {
      if (m.serverNow) G.offset = m.serverNow - Date.now();
      G.queue = G.queue.then(async () => { await showRoll(m); G.pending = m.legal.length > 1 && m.player === G.you ? { player: m.player, roll: m.roll, legal: m.legal } : null; G.deadline = m.deadline; mark(); });
    } else if (m.t === "moved") {
      if (m.serverNow) G.offset = m.serverNow - Date.now();
      G.queue = G.queue.then(async () => { G.pending = null; if (m.tok !== null || true) { setFace(m.roll); } await animateMove(m); G.turn = m.next; G.deadline = m.deadline; mark(); });
    } else if (m.t === "out") {
      G.queue = G.queue.then(() => { G.out[m.player] = true; G.prog = m.prog.map(r => r.slice()); G.turn = m.turn; G.deadline = m.deadline; if (G.pending && G.pending.player === m.player) G.pending = null; $("lLog").textContent = nm(m.player) + (m.reason === "resign" ? " resigned." : m.reason === "idle" ? " stopped playing." : " left the game."); place(); mark(); });
    } else if (m.t === "presence") { G.online[m.player] = m.online; refresh(); }
    else if (m.t === "error") $("lNote").textContent = "Error: " + (m.msg || m.code);
    else if (m.t === "end") G.queue = G.queue.then(() => { G.over = true; G.end = m; end(m); });
  }
  function end(m) {
    const won = m.winner === G.you; if (!G.local && m.winner !== null) recordResult(won);
    const why = { win: won ? "All four of your tokens got home." : G.names[m.winner] + " got all four tokens home.", last_standing: won ? "Everyone else left, so you win." : G.names[m.winner] + " was the last player in the game.", abandoned: "The other players never showed up." }[m.reason] || "";
    $("lKicker").textContent = G.local ? "Practice game" : "Online game"; $("lTitle").textContent = m.winner === null ? "No game" : won ? "You win!" : "You lost this one"; $("lSub").textContent = why; $("lVerify").hidden = false; $("lVerifyOut").hidden = true;
    setTimeout(() => { if (G && G.over) show("lend"); }, 1600); refresh();
  }
  $("lVerify").onclick = async () => {
    const m = G.end, out = $("lVerifyOut"); out.hidden = false; out.className = "verify"; out.textContent = "Checking...";
    const r = await verifyLudo({ commit: m.commit, seed: m.seed, seats: m.seats, log: m.log, outs: m.outs || [], winner: m.reason === "win" ? m.winner : null, commitOf });
    out.className = "verify " + (r.ok ? "ok" : "bad");
    out.innerHTML = r.ok ? `<b>Fair.</b> The seed matches the commitment shown at the start. All ${m.log.length} rolls came from it in order, and every move was legal.<br><br>Commitment (SHA-256): <code>${esc(m.commit)}</code><br>Seed: <code>${esc(m.seed)}</code>` : `<b>Check failed:</b> ${esc(r.reason)}`;
  };
  $("lRoll").onclick = $("lDice").onclick = () => { if (G && !$("lRoll").disabled) { G.conn.send({ t: "roll" }); $("lRoll").disabled = true; $("lDice").disabled = true; } };
  $("lResign").onclick = () => { if (G && !G.over && confirm("Leave this game?")) G.conn.send({ t: "resign" }); };

  // ---- practice: you vs 3 computer players (clearly labelled)
  function localMatch() {
    const seats = seatsFor(4), names = ["You", "Computer 1", "Computer 2", "Computer 3"]; let seed = randomSeedHex(), g = newLudo(seats), n = 0, finished = false, pend = null, commit = "", log = [], busyL = false, inRoll = false;
    const api = {
      async start() { commit = await commitOf(seed); start(api, 0, names, seats, true); onServer({ t: "state", you: 0, names, seats, prog: g.prog, out: g.out, turn: 0, started: true, deadline: Date.now() + 25000, serverNow: Date.now(), commit, online: [true, true, true, true] }); },
      send(m) { if (finished || busyL) return; if (m.t === "roll" && g.turn === 0 && !pend && !inRoll) roll(); else if (m.t === "move" && pend && g.turn === 0 && pend.legal.includes(m.tok)) { const r = pend.roll; pend = null; apply(r, m.tok); } else if (m.t === "resign") { finished = true; onServer({ t: "end", reason: "last_standing", winner: 1, seed, commit, log, outs: [], seats }); } },
      close() { finished = true; }
    };
    async function roll() {
      if (inRoll) return; inRoll = true; busyL = true; const r = await rollFor(seed, n), legal = legalMoves(g, r), pl = g.turn; busyL = false;
      onServer({ t: "rolled", player: pl, roll: r, legal, deadline: Date.now() + 25000, serverNow: Date.now() });
      if (legal.length > 1 && pl === 0) { pend = { player: 0, roll: r, legal }; return; }
      setTimeout(() => apply(r, legal.length ? (legal.length === 1 ? legal[0] : pickToken(g, r, legal)) : null), 900);
    }
    function apply(r, tok) {
      inRoll = false;
      const ev = applyMove(g, r, tok); n++; log.push({ r, k: tok === null ? -1 : tok });
      onServer({ t: "moved", ...ev, deadline: Date.now() + 25000, serverNow: Date.now(), n });
      if (g.winner !== null) { finished = true; return onServer({ t: "end", reason: "win", winner: g.winner, seed, commit, log, outs: [], seats }); }
      if (g.turn !== 0) setTimeout(() => !finished && roll(), 1500 + (ev.tok === null ? 0 : 400 * Math.min(ev.roll, 3)));
    }
    return api;
  }

  // ---- online
  const leave = () => { clearTimeout(qTimer); if (qws) { try { qws.send(JSON.stringify({ t: "leave" })); qws.close(); } catch {} qws = null; } };
  function fail(msg) { clearTimeout(qTimer); qws = null; $("lqTitle").textContent = "Couldn't find a game"; $("lqSub").textContent = msg; $("lqLocal").hidden = false; }
  function join() {
    show("lqueue"); $("lqTitle").textContent = "Connecting..."; $("lqSub").textContent = ""; $("lqNote").textContent = ""; $("lqLocal").hidden = true;
    let ws; try { ws = new WebSocket(wsBase() + "/ws/ludo/queue"); } catch { return fail("Could not open a connection."); }
    qws = ws;
    ws.onopen = async () => { const tk = await turnstileToken($("lts")); if (qws === ws && ws.readyState === 1) ws.send(JSON.stringify({ t: "join", turnstile: tk })); };
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.t === "queued") { $("lqTitle").textContent = "Finding players"; $("lqSub").textContent = m.waiting + (m.waiting === 1 ? " player is" : " players are") + " waiting. Ludo starts with 4 players, or with 2 to 3 after a short wait."; }
      else if (m.t === "matched") { clearTimeout(qTimer); qws = null; sessionStorage.setItem("ludo:match", JSON.stringify({ id: m.matchId, token: m.token, you: m.you, names: m.names, seats: m.seats })); connect(m.matchId, m.token, m.you, m.names, m.seats); }
      else if (m.t === "error") fail(m.msg || "Could not join.");
    };
    ws.onclose = () => { if (qws === ws && !$("lqueue").hidden) fail("Connection closed. Try again."); };
    qTimer = setTimeout(() => { $("lqLocal").hidden = false; $("lqNote").textContent = "Not enough players yet. Keep waiting, or practice against the computer."; }, 20000);
  }
  function connect(id, token, you, names, seats, attempt = 0) {
    const ws = new WebSocket(wsBase() + "/ws/ludo/match/" + id + "?token=" + token);
    const conn = { id, send: m => ws.readyState === 1 && ws.send(JSON.stringify(m)), close: () => ws.close() }; let first = true;
    ws.onmessage = ev => { const m = JSON.parse(ev.data); if (first && m.t === "state") { first = false; if (!G || G.conn.id !== id) start(conn, you, m.names || names, m.seats || seats, false); } if (G) G.conn = conn; onServer(m); if (m.t === "end") sessionStorage.removeItem("ludo:match"); };
    ws.onclose = () => { if (G && !G.over && !G.local) { $("lNote").textContent = "Connection lost. Reconnecting..."; if (attempt < 8) setTimeout(() => connect(id, token, you, names, seats, attempt + 1), 1000 + attempt * 800); else $("lNote").textContent = "Could not reconnect."; } };
    ws.onopen = () => { if (G) $("lNote").textContent = ""; }; ws.onerror = () => {};
  }
  $("lqCancel").onclick = () => { leave(); show("lhome"); };
  $("lqLocal").onclick = () => { leave(); localMatch().start(); };
  $("lPlay").onclick = join; $("lPractice").onclick = () => localMatch().start();
  $("lToHub").onclick = () => show("hub");
  $("lAgain").onclick = () => { sessionStorage.removeItem("ludo:match"); if (G && G.local) localMatch().start(); else join(); };
  try { const s = JSON.parse(sessionStorage.getItem("ludo:match") || "null"); if (s) { show("lhome"); connect(s.id, s.token, s.you, s.names, s.seats); } } catch {}
  if (new URLSearchParams(location.search).get("ludo")) localMatch().start();
}
