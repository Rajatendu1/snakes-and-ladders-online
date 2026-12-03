// Indicative rate card, owner-editable. Prices are per week and never charged by this site (no payments).
// Base is India in INR. Each region has a multiplier on the base and a display currency. inrPerUnit = indicative fixed FX (INR per 1 unit), update by hand.
export const RATE = { enabled: true, cpmLow: 50, cpmHigh: 150, floorLow: 500, floorHigh: 1500, windowDays: 7, minRegionViews: 500 };
export const REGIONS = {
  IN: { name: "India", cur: "INR", sym: "\u20B9", mult: 1.0, inrPerUnit: 1, step: 50 },
  US: { name: "United States", cur: "USD", sym: "$", mult: 3.0, inrPerUnit: 85, step: 5 },
  GB: { name: "United Kingdom", cur: "GBP", sym: "\u00A3", mult: 2.5, inrPerUnit: 110, step: 5 },
  EU: { name: "Europe (EU)", cur: "EUR", sym: "\u20AC", mult: 2.5, inrPerUnit: 95, step: 5 },
  CA: { name: "Canada", cur: "CAD", sym: "CA$", mult: 2.5, inrPerUnit: 62, step: 5 },
  AU: { name: "Australia", cur: "AUD", sym: "A$", mult: 2.5, inrPerUnit: 56, step: 5 },
  APME: { name: "Southeast Asia and Middle East", cur: "USD", sym: "$", mult: 1.5, inrPerUnit: 85, step: 5 },
  ROW: { name: "Rest of world", cur: "USD", sym: "$", mult: 1.0, inrPerUnit: 85, step: 5 },
};
const EU = "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE".split(" ");
const APME = "SG MY ID TH PH VN AE SA QA KW BH OM JO".split(" ");
export function regionOf(cc) { cc = String(cc || "").toUpperCase(); return cc === "IN" || cc === "US" || cc === "GB" || cc === "CA" || cc === "AU" ? cc : EU.includes(cc) ? "EU" : APME.includes(cc) ? "APME" : "ROW"; }
const roundTo = (x, s) => Math.round(x / s) * s;
const sumViews = d => Object.entries(d).filter(([k]) => k.startsWith("sponsor_view")).reduce((s, [, v]) => s + v, 0);
// stats = /api/stats object. Weekly views = average daily views over the last windowDays days with data, times 7.
// fx = { usd: {INR:..,GBP:..}, date, live } from the worker; falls back to the fixed inrPerUnit above.
export function inrPer(cur, fx) { const t = fx && fx.rates; return t && t.INR && t[cur] ? t.INR / t[cur] : null; }
export function computeRate(stats, regionId, r = RATE, fx = null) {
  const id = REGIONS[regionId] ? regionId : "ROW", reg = REGIONS[id];
  const days = Object.keys(stats.days || {}).sort().slice(-r.windowDays), n = Math.max(1, days.length);
  const weekly = f => Math.round(days.reduce((a, d) => a + f(stats.days[d]), 0) / n * 7);
  const all = weekly(sumViews);
  const mine = weekly(d => Object.entries(d).filter(([k]) => k.startsWith("rv|") && regionOf(k.slice(3)) === id).reduce((s, [, v]) => s + v, 0));
  const basis = mine >= r.minRegionViews ? "region" : "overall", W = basis === "region" ? mine : all;
  // price in INR for India-level traffic, then region multiplier, then convert to the region's currency
  const rate = reg.cur === "INR" ? 1 : (inrPer(reg.cur, fx) || reg.inrPerUnit), fxLive = reg.cur === "INR" || !!inrPer(reg.cur, fx);
  const inr = (cpm, floor) => Math.max(floor, W / 1000 * cpm) * reg.mult / rate;
  return {
    region: { id, name: reg.name, cur: reg.cur, sym: reg.sym, mult: reg.mult }, basis, windowDays: n, weeklyViews: W, overallWeeklyViews: all, regionWeeklyViews: mine,
    cpmLowInr: r.cpmLow, cpmHighInr: r.cpmHigh, floorLowInr: r.floorLow, floorHighInr: r.floorHigh, inrPerUnit: Math.round(rate * 100) / 100, fx: { live: fxLive, date: fxLive && reg.cur !== "INR" ? fx.date : null, source: "ExchangeRate-API" },
    low: Math.max(reg.step, roundTo(inr(r.cpmLow, r.floorLow), reg.step)), high: Math.max(reg.step, roundTo(inr(r.cpmHigh, r.floorHigh), reg.step)),
    regions: Object.entries(REGIONS).map(([k, v]) => ({ id: k, name: v.name, cur: v.cur }))
  };
}
