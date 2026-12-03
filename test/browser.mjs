// Drives two real Chrome tabs through a full online game against `wrangler dev`.
import { spawn } from "node:child_process";
import fs from "node:fs";
const BASE = process.env.BASE || "http://localhost:8787/";
const chrome = spawn("google-chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=9333", "--user-data-dir=/tmp/chrome-e2e-" + Date.now(), "--window-size=430,1000", "about:blank"], { stdio: "ignore" });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function json(path, method = "GET") { for (let i = 0; i < 50; i++) { try { const r = await fetch("http://127.0.0.1:9333" + path, { method }); return await r.json(); } catch { await sleep(200); } } throw new Error("chrome not up"); }
async function tab(url) {
  const t = await json("/json/new?about:blank", "PUT");
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const pend = new Map(); ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const call = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await call("Emulation.setDeviceMetricsOverride", { width: 430, height: 1000, deviceScaleFactor: 1, mobile: true });
  await call("Page.navigate", { url });
  return {
    eval: async expr => { const r = await call("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result.result.value; },
    shot: async file => { const r = await call("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(file, Buffer.from(r.result.data, "base64")); }
  };
}
try {
  const a = await tab(BASE), b = await tab(BASE);
  await sleep(1500); await a.shot("/downloads/snl-hub-sponsored.png");
  for (const t of [a, b]) await t.eval(`document.querySelector("#games button.game").click()`);
  await a.eval(`document.getElementById("playOnline").click()`); await sleep(300); await b.eval(`document.getElementById("playOnline").click()`);
  const visible = (t, id) => t.eval(`!document.getElementById("${id}").hidden`);
  for (let i = 0; i < 40 && !(await visible(a, "game") && await visible(b, "game")); i++) await sleep(250);
  assertOk(await visible(a, "game") && await visible(b, "game"), "both tabs reach the game screen");
  console.log("both in game:", await a.eval(`document.getElementById("players").innerText.replace(/\\n/g," | ")`));
  let shot = false, n = 0;
  for (let i = 0; i < 600; i++) {
    for (const t of [a, b]) await t.eval(`(()=>{const b=document.getElementById("rollBtn"); if(!b.disabled) b.click();})()`);
    if (!shot && ++n > 25) { await a.shot("/downloads/snl-online-mid.png"); shot = true; }
    if (await visible(a, "end") && await visible(b, "end")) break;
    await sleep(350);
  }
  assertOk(await visible(a, "end") && await visible(b, "end"), "both tabs reach the end screen");
  const ta = await a.eval(`document.getElementById("eTitle").innerText`), tb = await b.eval(`document.getElementById("eTitle").innerText`);
  console.log("titles:", ta, "/", tb); assertOk(ta !== tb, "exactly one winner");
  await a.eval(`document.getElementById("verify").click()`); await sleep(800);
  const v = await a.eval(`document.getElementById("verifyOut").innerText`); console.log("verify:", v.slice(0, 80)); assertOk(/^Fair\./.test(v), "fairness check passes in browser");
  await a.shot("/downloads/snl-online-end.png");
  console.log("BROWSER E2E OK");
} finally { chrome.kill(); }
function assertOk(c, m) { if (!c) { console.error("FAIL:", m); chrome.kill(); process.exit(1); } }
process.exit(0);
