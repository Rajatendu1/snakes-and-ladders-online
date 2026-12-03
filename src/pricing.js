// Indicative rate card. Owner-set numbers: change them here and redeploy. enabled:false keeps the card hidden on the public page.
export const RATE = { enabled: false, symbol: "\u20B9", cpmLow: 50, cpmHigh: 150, floorLow: 500, floorHigh: 1500, step: 50, windowDays: 7 };
const roundTo = (x, s) => Math.round(x / s) * s;
// stats = the /api/stats object. Weekly views = average daily sponsor-slot views over the last windowDays days with data, times 7.
export function computeRate(stats, r = RATE) {
  const days = Object.keys(stats.days || {}).sort().slice(-r.windowDays);
  const views = days.reduce((a, d) => a + Object.entries(stats.days[d]).filter(([k]) => k.startsWith("sponsor_view")).reduce((s, [, v]) => s + v, 0), 0);
  const visits = days.reduce((a, d) => a + (stats.days[d].visit || 0), 0);
  const n = Math.max(1, days.length), weeklyViews = Math.round(views / n * 7), weeklyVisits = Math.round(visits / n * 7);
  const low = Math.max(r.floorLow, roundTo(weeklyViews / 1000 * r.cpmLow, r.step)), high = Math.max(r.floorHigh, roundTo(weeklyViews / 1000 * r.cpmHigh, r.step));
  return { symbol: r.symbol, windowDays: n, weeklyViews, weeklyVisits, cpmLow: r.cpmLow, cpmHigh: r.cpmHigh, floorLow: r.floorLow, floorHigh: r.floorHigh, low, high };
}
