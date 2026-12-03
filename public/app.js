import { initLudo } from "./ludo.js";
import { SNAKES, LADDERS, TURN_MS, newGame, applyRoll, rollFor, commitOf, randomSeedHex, verifyGame, cell } from "./engine.js";

const $ = id => document.getElementById(id);
const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (parent) parent.appendChild(n); return n; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const COLORS = ["#2dd4bf", "#fbbf24"];
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------------------------------------------------------------- stats
const SKEY = "snl:stats:v1";
let stats = { games: 0, wins: 0 };
try { Object.assign(stats, JSON.parse(localStorage.getItem(SKEY) || "{}")); } catch {}
function renderStats() { $("miniStats").hidden = !stats.games; $("stW").textContent = stats.wins; $("stG").textContent = stats.games; }
function recordResult(won) { stats.games++; if (won) stats.wins++; try { localStorage.setItem(SKEY, JSON.stringify(stats)); } catch {} renderStats(); }
renderStats();

// ---------------------------------------------------------------- screens
function show(name) { for (const s of ["hub", "home", "queue", "game", "end", "lhome", "lqueue", "lgame", "lend"]) $(s).hidden = s !== name; window.scrollTo({ top: 0 }); }

// ---------------------------------------------------------------- board
const pt = n => { const c = cell(n); return { x: c.col + 0.5, y: c.row + 0.5 }; };
function buildBoard() {
  const svg = $("board"); svg.innerHTML = "";
  const defs = el("defs", {}, svg);
  const grad = (id, a, b) => { const g = el("linearGradient", { id, x1: 0, y1: 0, x2: 1, y2: 1 }, defs); el("stop", { offset: 0, "stop-color": a }, g); el("stop", { offset: 1, "stop-color": b }, g); };
  grad("gA", "#17264a", "#13203d"); grad("gB", "#1b2d57", "#162646");
  const cells = el("g", {}, svg);
  for (let n = 1; n <= 100; n++) {
    const { col, row } = cell(n);
    el("rect", { x: col + 0.02, y: row + 0.02, width: 0.96, height: 0.96, rx: 0.12, fill: (col + row) % 2 ? "url(#gA)" : "url(#gB)" }, cells);
    const t = el("text", { x: col + 0.09, y: row + 0.27, "font-size": 0.2, fill: n === 100 ? "#fbbf24" : "#6f7fa6", "font-family": "system-ui,sans-serif", "font-weight": 600 }, cells); t.textContent = n;
  }
  // finish and start decorations
  const f = cell(100); el("rect", { x: f.col + 0.02, y: f.row + 0.02, width: 0.96, height: 0.96, rx: 0.12, fill: "rgba(251,191,36,.14)", stroke: "#fbbf24", "stroke-width": 0.04 }, cells);
  const st = el("g", {}, svg); el("rect", { x: 0.02, y: 10.05, width: 3, height: 0.95, rx: 0.2, fill: "rgba(45,212,191,.10)", stroke: "rgba(45,212,191,.5)", "stroke-width": 0.03, "stroke-dasharray": "0.12 0.1" }, st);
  const stt = el("text", { x: 2.55, y: 10.62, "font-size": 0.3, fill: "#2dd4bf", "text-anchor": "middle", "font-family": "system-ui,sans-serif", "font-weight": 700, "letter-spacing": 0.05 }, st); stt.textContent = "START";
  // ladders
  const lg = el("g", {}, svg);
  for (const [a, b] of Object.entries(LADDERS)) {
    const p = pt(+a), q = pt(b), dx = q.x - p.x, dy = q.y - p.y, L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L, nx = -uy * 0.13, ny = ux * 0.13;
    for (const s of [-1, 1]) el("line", { x1: p.x + nx * s, y1: p.y + ny * s, x2: q.x + nx * s, y2: q.y + ny * s, stroke: "#d9a05b", "stroke-width": 0.07, "stroke-linecap": "round" }, lg);
    const rungs = Math.max(2, Math.floor(L / 0.32));
    for (let i = 1; i < rungs; i++) { const k = i / rungs, cx = p.x + dx * k, cy = p.y + dy * k; el("line", { x1: cx - nx, y1: cy - ny, x2: cx + nx, y2: cy + ny, stroke: "#b9803f", "stroke-width": 0.055, "stroke-linecap": "round" }, lg); }
  }
  // snakes
  const sg = el("g", {}, svg); let k = 0;
  const pal = [["#f87171", "#fbbf24"], ["#a78bfa", "#f0abfc"], ["#fb923c", "#fde047"], ["#34d399", "#a7f3d0"], ["#60a5fa", "#a5f3fc"]];
  for (const [a, b] of Object.entries(SNAKES)) {
    const h = pt(+a), t = pt(b), dx = t.x - h.x, dy = t.y - h.y, L = Math.hypot(dx, dy), nx = -dy / L, ny = dx / L, amp = Math.min(0.9, L * 0.22) * (k % 2 ? 1 : -1);
    const c1 = { x: h.x + dx * 0.3 + nx * amp, y: h.y + dy * 0.3 + ny * amp }, c2 = { x: h.x + dx * 0.7 - nx * amp, y: h.y + dy * 0.7 - ny * amp };
    const [c, d] = pal[k % pal.length]; k++;
    const dpath = `M${h.x},${h.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${t.x},${t.y}`;
    el("path", { d: dpath, fill: "none", stroke: "#06101f", "stroke-width": 0.32, "stroke-linecap": "round", opacity: 0.55 }, sg);
    el("path", { d: dpath, fill: "none", stroke: c, "stroke-width": 0.24, "stroke-linecap": "round" }, sg);
    el("path", { d: dpath, fill: "none", stroke: d, "stroke-width": 0.1, "stroke-dasharray": "0.14 0.22", "stroke-linecap": "round" }, sg);
    el("circle", { cx: h.x, cy: h.y, r: 0.21, fill: c, stroke: "#06101f", "stroke-width": 0.04 }, sg);
    for (const s of [-1, 1]) { el("circle", { cx: h.x + s * 0.08, cy: h.y - 0.04, r: 0.05, fill: "#fff" }, sg); el("circle", { cx: h.x + s * 0.08, cy: h.y - 0.04, r: 0.022, fill: "#06101f" }, sg); }
  }
  el("g", { id: "toks" }, svg);
}
const toks = []; // token <g> elements
function placeToken(i, n, instant) {
  const g = toks[i], p = pt(n);
  const off = n === 0 ? [-0.4, 0.4][i] : [-0.17, 0.17][i];
  const x = n === 0 ? 1.05 + (i ? 1 : 0) : p.x + off, y = n === 0 ? 10.5 : p.y + (n > 0 ? 0.12 : 0);
  if (instant) g.classList.remove("slide");
  g.style.transform = `translate(${x}px,${y}px)`;
}
function makeTokens(names) {
  const root = document.getElementById("toks"); toks.length = 0;
  [0, 1].forEach(i => {
    const g = el("g", { class: "tok" }, root);
    el("circle", { class: "halo", r: 0.3, fill: COLORS[i], opacity: 0.3 }, g);
    el("ellipse", { cx: 0, cy: 0.17, rx: 0.17, ry: 0.07, fill: "#000", opacity: 0.4 }, g);
    el("path", { d: "M-0.15,0.15 Q-0.15,-0.02 0,-0.05 Q0.15,-0.02 0.15,0.15 Z", fill: COLORS[i], stroke: "#0b1220", "stroke-width": 0.04 }, g);
    el("circle", { cx: 0, cy: -0.12, r: 0.1, fill: COLORS[i], stroke: "#0b1220", "stroke-width": 0.04 }, g);
    toks.push(g); placeToken(i, 0, true);
  });
}

// ---------------------------------------------------------------- dice face
const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
function setFace(n) { const f = $("diceFace"); f.innerHTML = ""; for (let i = 0; i < 9; i++) { const d = document.createElement("i"); if (!(PIPS[n] || []).includes(i)) d.className = "h"; f.appendChild(d); } }

// ---------------------------------------------------------------- game controller (shared by online and local)
let G = null; // current session
function startSession(conn, you, names, opts) {
  G = { conn, you, names, pos: [0, 0], turn: 0, started: false, deadline: 0, offset: 0, busy: 0, queue: Promise.resolve(), over: false, local: !!opts.local, commit: "", online: [true, true], hist: [] };
  show("game"); buildBoard(); makeTokens(names); setFace(1);
  $("players").innerHTML = names.map((n, i) => `<div class="pl" id="pl${i}" style="--c:${COLORS[i]}"><span class="pawn" style="background:${COLORS[i]}"></span><div><b>${esc(n)}${i === you && n !== "You" ? " (you)" : ""}</b><small id="ps${i}">Start</small></div><span class="bar" id="pb${i}"></span></div>`).join("");
  $("logText").textContent = ""; $("netNote").textContent = opts.local ? "Practice game vs the computer. It doesn't count in your stats." : "";
  $("resign").hidden = false; refreshUI();
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function refreshUI() {
  if (!G) return;
  const mine = G.started && !G.over && G.turn === G.you && !G.busy;
  $("rollBtn").disabled = !mine; $("dice").disabled = !mine;
  const name = G.names[G.turn];
  $("turnText").textContent = G.over ? "Game over" : !G.started ? "Waiting for both players to connect..." : G.turn === G.you ? "Your turn. Roll!" : name + " is rolling...";
  [0, 1].forEach(i => { $("pl" + i).classList.toggle("turn", G.started && !G.over && G.turn === i); $("pl" + i).classList.toggle("off", !G.online[i] && !G.local); $("ps" + i).textContent = G.pos[i] === 0 ? "On the start pad" : "Square " + G.pos[i]; });
}
setInterval(() => {
  if (!G || !G.started || G.over) return;
  const left = Math.max(0, G.deadline - (Date.now() + G.offset)), f = Math.min(1, left / TURN_MS);
  [0, 1].forEach(i => { $("pb" + i).style.width = (G.turn === i ? f * 100 : 0) + "%"; });
}, 250);

async function animateRoll(ev) {
  G.busy++; refreshUI();
  const dice = $("dice"); dice.classList.add("rolling");
  if (!reduce) { for (let i = 0; i < 6; i++) { setFace(1 + Math.floor(Math.random() * 6)); await sleep(70); } }
  setFace(ev.roll); dice.classList.remove("rolling");
  const who = G.names[ev.player] === "You" ? "You" : G.names[ev.player] + (ev.player === G.you ? " (you)" : "");
  const t = toks[ev.player]; t.classList.remove("slide");
  if (ev.landed === ev.from) { $("logText").textContent = `${who} rolled ${ev.roll}. Needs an exact roll to finish.`; await sleep(600); }
  else {
    for (let n = ev.from + 1; n <= ev.landed; n++) { G.pos[ev.player] = n; placeToken(ev.player, n); await sleep(reduce ? 0 : 120); }
    let msg = `${who} rolled ${ev.roll}.`;
    if (ev.via) {
      await sleep(250); t.classList.add("slide"); G.pos[ev.player] = ev.to; placeToken(ev.player, ev.to);
      msg += ev.via === "ladder" ? ` Ladder! ${ev.landed} to ${ev.to}.` : ` Snake! ${ev.landed} down to ${ev.to}.`;
      await sleep(reduce ? 0 : 850); t.classList.remove("slide");
    }
    if (ev.extra) msg += " Rolled a 6, so roll again.";
    $("logText").textContent = msg;
  }
  G.pos[ev.player] = ev.to; G.hist.push(ev.roll);
  G.busy--; refreshUI();
}
function onServer(m) {
  if (!G) return;
  if (m.t === "state") {
    if (m.serverNow) G.offset = m.serverNow - Date.now();
    G.names = m.names; G.commit = m.commit; G.started = m.started; G.turn = m.turn; G.deadline = m.deadline || 0; G.online = m.online || [true, true];
    // snap tokens to the authoritative positions (covers reconnects)
    G.queue = G.queue.then(() => { G.pos = m.pos.slice(); G.pos.forEach((n, i) => placeToken(i, n, true)); G.hist = (m.history || []).slice(); refreshUI(); });
  } else if (m.t === "roll") {
    if (m.serverNow) G.offset = m.serverNow - Date.now();
    G.queue = G.queue.then(async () => { await animateRoll(m); G.turn = m.next; G.deadline = m.deadline; refreshUI(); });
  } else if (m.t === "presence") { G.online[m.player] = m.online; refreshUI(); }
  else if (m.t === "error") { $("netNote").textContent = m.code === "not_your_turn" ? "Not your turn." : "Error: " + (m.msg || m.code); }
  else if (m.t === "end") {
    G.queue = G.queue.then(() => { G.over = true; G.end = m; G.started = true; showEnd(m); });
  }
}
$("rollBtn").onclick = $("dice").onclick = () => { if (G && !$("rollBtn").disabled) { G.conn.send({ t: "roll" }); $("rollBtn").disabled = true; $("dice").disabled = true; } };
document.addEventListener("keydown", e => { if ((e.key === " " || e.key === "Enter") && G && !$("game").hidden && document.activeElement === document.body && !$("rollBtn").disabled) { e.preventDefault(); $("rollBtn").click(); } });
$("resign").onclick = () => { if (G && !G.over && confirm("Resign this game?")) G.conn.send({ t: "resign" }); };

function showEnd(m) {
  const won = m.winner === G.you;
  if (!G.local) recordResult(won);
  const why = { win: won ? "You reached square 100." : G.names[m.winner] + " reached square 100.", resign: won ? "Your opponent resigned." : "You resigned.", disconnect: won ? "Your opponent left the game." : "You were disconnected for too long.", idle: won ? "Your opponent stopped playing." : "You were idle for too long.", abandoned: "The other player never showed up." }[m.reason] || "";
  $("eKicker").textContent = G.local ? "Practice game" : "Online game";
  $("eTitle").textContent = m.winner === null ? "No game" : won ? "You win!" : "You lost this one";
  $("eSub").textContent = why;
  $("verifyOut").hidden = true;
  setTimeout(() => { if (G && G.over) show("end"); }, 1600);
  refreshUI();
}
$("verify").onclick = async () => {
  const m = G.end, out = $("verifyOut"); out.hidden = false; out.className = "verify"; out.textContent = "Checking...";
  const r = await verifyGame({ commit: m.commit, seed: m.seed, rolls: m.rolls, winner: m.reason === "win" ? m.winner : null });
  out.className = "verify " + (r.ok ? "ok" : "bad");
  out.innerHTML = r.ok ? `<b>Fair.</b> The seed matches the commitment shown at the start, and all ${m.rolls.length} rolls were derived from it in order.<br><br>Commitment (SHA-256): <code>${esc(m.commit)}</code><br>Seed: <code>${esc(m.seed)}</code>` : `<b>Check failed:</b> ${esc(r.reason)}`;
};

// ---------------------------------------------------------------- local practice (same message shapes as the server)
function localMatch() {
  const names = ["You", "Computer"]; let seed = randomSeedHex(), g = newGame(2), rolls = [], finished = false, commit = "";
  const handler = m => onServer(m);
  const api = {
    async start() { commit = await commitOf(seed); startSession(api, 0, names, { local: true }); handler({ t: "state", you: 0, names, pos: g.pos, turn: 0, started: true, deadline: Date.now() + TURN_MS, serverNow: Date.now(), commit, history: [], online: [true, true] }); },
    send(m) { if (m.t === "roll" && !finished && g.turn === 0) doRoll(); else if (m.t === "resign" && !finished) end("resign", 1); },
    close() { finished = true; }
  };
  async function doRoll() {
    const roll = await rollFor(seed, rolls.length); rolls.push(roll); const ev = applyRoll(g, roll);
    handler({ t: "roll", ...ev, deadline: Date.now() + TURN_MS, serverNow: Date.now(), n: rolls.length });
    if (g.winner !== null) return end("win", g.winner);
    if (g.turn === 1) setTimeout(() => !finished && doRoll(), 2200 + (ev.extra ? 0 : 0)); // computer thinks while the animation plays
  }
  function end(reason, winner) { finished = true; handler({ t: "end", reason, winner, seed, commit, rolls }); }
  return api;
}

// ---------------------------------------------------------------- online
const wsBase = () => (location.protocol === "https:" ? "wss://" : "ws://") + location.host;
let qws = null, qTimer = null, cfg = {};
fetch("/api/config").then(r => r.json()).then(c => { cfg = c || {}; }).catch(() => {});
function leaveQueue() { clearTimeout(qTimer); if (qws) { try { qws.send(JSON.stringify({ t: "leave" })); qws.close(); } catch {} qws = null; } }

// Turnstile (free bot check). Only active when the server advertises a site key.
let tsKey;
async function turnstileToken(boxEl) {
  if (tsKey === undefined) { try { tsKey = (await (await fetch("/api/config")).json()).turnstile || null; } catch { tsKey = null; } }
  if (!tsKey) return undefined;
  if (!window.turnstile) await new Promise(res => { const sc = document.createElement("script"); sc.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; sc.onload = res; sc.onerror = res; document.head.appendChild(sc); });
  if (!window.turnstile) return undefined;
  const box = boxEl || $("ts"); box.innerHTML = "";
  return new Promise(res => { const t = setTimeout(() => res(undefined), 30000); window.turnstile.render(box, { sitekey: tsKey, appearance: "interaction-only", callback: tok => { clearTimeout(t); res(tok); }, "error-callback": () => { clearTimeout(t); res(undefined); } }); });
}
function joinQueue() {
  show("queue"); $("qTitle").textContent = "Connecting..."; $("qSub").textContent = ""; $("qNote").textContent = ""; $("qLocal").hidden = true;
  let ws; try { ws = new WebSocket(wsBase() + "/ws/queue"); } catch { return queueFail("Could not open a connection."); }
  qws = ws;
  ws.onopen = async () => { const tk = await turnstileToken(); if (qws === ws && ws.readyState === 1) ws.send(JSON.stringify({ t: "join", turnstile: tk })); };
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.t === "queued") { $("qTitle").textContent = "Looking for an opponent"; $("qSub").textContent = m.waiting > 1 ? "Someone is here. Pairing you now..." : "You're first in line. We'll pair you with the next player who joins."; }
    else if (m.t === "matched") { clearTimeout(qTimer); qws = null; sessionStorage.setItem("snl:match", JSON.stringify({ id: m.matchId, token: m.token, you: m.you, names: m.names })); connectMatch(m.matchId, m.token, m.you, m.names); }
    else if (m.t === "error") queueFail(m.msg || "Could not join.");
  };
  ws.onclose = () => { if (qws === ws && !$("queue").hidden) queueFail("Connection closed. Try again."); };
  qTimer = setTimeout(() => { $("qLocal").hidden = false; $("qNote").textContent = "No opponent yet. You can keep waiting or play the computer for practice."; }, 15000);
}
function queueFail(msg) { clearTimeout(qTimer); qws = null; $("qTitle").textContent = "Couldn't find a game"; $("qSub").textContent = msg; $("qLocal").hidden = false; }
$("qCancel").onclick = () => { leaveQueue(); show("home"); };
$("toHub").onclick = () => show("hub");
$("qLocal").onclick = () => { leaveQueue(); localMatch().start(); };
$("playOnline").onclick = joinQueue;
$("playLocal").onclick = () => localMatch().start();
$("again").onclick = () => { sessionStorage.removeItem("snl:match"); if (G && G.local) localMatch().start(); else joinQueue(); };

function connectMatch(id, token, you, names, attempt = 0) {
  const ws = new WebSocket(wsBase() + "/ws/match/" + id + "?token=" + token);
  const conn = { send: m => ws.readyState === 1 && ws.send(JSON.stringify(m)), close: () => ws.close() };
  let first = true;
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (first && m.t === "state") { first = false; if (!G || G.conn.id !== id) { startSession(conn, you, m.names || names, { local: false }); } }
    if (G) G.conn = Object.assign(conn, { id });
    onServer(m);
    if (m.t === "end") { sessionStorage.removeItem("snl:match"); }
  };
  ws.onclose = () => {
    if (G && !G.over && !G.local) { $("netNote").textContent = "Connection lost. Reconnecting..."; if (attempt < 8) setTimeout(() => connectMatch(id, token, you, names, attempt + 1), 1000 + attempt * 800); else $("netNote").textContent = "Could not reconnect."; }
  };
  ws.onopen = () => { if (G) $("netNote").textContent = ""; };
  ws.onerror = () => {};
  conn.id = id;
}

initLudo({ $, show, esc, turnstileToken, wsBase, recordResult });

// ---- Game hub: add a game by adding an entry here (and its screens/logic). status "live" is playable.
const GAMES = [
  { id: "snakes", name: "Snakes & Ladders", tag: "Roll, climb, slide. 2 players, about 3 minutes.", status: "live", icon: "\u{1F3B2}", open: () => show("home") },
  { id: "ludo", name: "Ludo", tag: "Race your tokens home. 2 to 4 players.", status: "live", icon: "\u{1F3AF}", open: () => show("lhome") },
  { id: "more", name: "More games", tag: "Suggest one on GitHub.", status: "soon", icon: "\u2728" },
];
(function renderHub() {
  const box = $("games");
  for (const g of GAMES) {
    const el = document.createElement(g.status === "live" ? "button" : "div");
    el.className = "card game " + g.status; if (g.status === "live") el.onclick = g.open;
    el.innerHTML = '<span class="gi" aria-hidden="true"></span><b></b><p></p><em></em>';
    el.querySelector(".gi").textContent = g.icon; el.querySelector("b").textContent = g.name; el.querySelector("p").textContent = g.tag;
    el.querySelector("em").textContent = g.status === "live" ? "Play" : "Coming soon";
    box.appendChild(el);
  }
})();

// ---- Sponsor slot: labelled, clickable, counted at /go/<id>. Config lives in src/sponsors.js.
const post = body => { try { fetch("/api/m", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive: true }); } catch {} };
(async function sponsors() {
  let data = { sponsor: null, placeholder: "slot" };
  try { data = await (await fetch("/api/sponsor")).json(); } catch {}
  const sp = data.sponsor, id = sp ? sp.id : data.placeholder;
  for (const host of [$("sponsorHub"), $("sponsorHome"), $("sponsorLudo")]) {
    const a = document.createElement("a"); a.className = "sponsor" + (sp ? "" : " empty"); a.href = "/go/" + encodeURIComponent(id);
    if (sp) { a.target = "_blank"; a.rel = "sponsored nofollow noopener"; }
    const tag = document.createElement("span"); tag.className = "tag"; tag.textContent = sp ? "Sponsored" : "Sponsor slot"; a.appendChild(tag);
    if (sp && sp.logo && /^(\/|https:\/\/)/.test(sp.logo)) { const im = document.createElement("img"); im.src = sp.logo; im.alt = ""; im.width = 36; im.height = 36; im.referrerPolicy = "no-referrer"; a.appendChild(im); }
    const p = document.createElement("p"); const b = document.createElement("b");
    b.textContent = sp ? sp.name : "Your brand here."; p.appendChild(b); p.appendChild(document.createTextNode(" " + (sp ? sp.tagline : "Want to sponsor? See sponsor info.")));
    a.appendChild(p); host.appendChild(a);
  }
  if (!sessionStorage.getItem("snl:visit")) { sessionStorage.setItem("snl:visit", "1"); post({ m: "visit" }); post({ m: "sponsor_view", id }); }
})();
// resume after refresh
try { const s = JSON.parse(sessionStorage.getItem("snl:match") || "null"); if (s) { show("home"); $("homeNote").textContent = "Reconnecting to your game..."; connectMatch(s.id, s.token, s.you, s.names); } } catch {}
if (new URLSearchParams(location.search).get("demo")) localMatch().start();
