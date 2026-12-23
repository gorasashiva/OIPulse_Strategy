// Every study from the 10th Mentoring Program encoded as rules.
// Each function is pure: give it candles / indicators / option data, it returns checks and signals.
import { istDay, istHM } from './indicators.js';

// ------------------------------------------------------------------ 4 quadrants (OI Spurts & 4Q)
export const QUAD = {
  LB: { name: 'Long Build-up', short: 'LB', bias: 1, cls: 'bull', note: 'Price ↑ OI ↑ — fresh longs, bulls in control' },
  SB: { name: 'Short Build-up', short: 'SB', bias: -1, cls: 'bear', note: 'Price ↓ OI ↑ — fresh shorts, bears in control' },
  SC: { name: 'Short Covering', short: 'SC', bias: 1, cls: 'bull', note: 'Price ↑ OI ↓ — shorts exiting' },
  LU: { name: 'Long Unwinding', short: 'LU', bias: -1, cls: 'bear', note: 'Price ↓ OI ↓ — longs exiting (avoid buying here)' },
  NA: { name: 'Neutral', short: '—', bias: 0, cls: 'neutral', note: 'No meaningful change' },
};
export function quadrant(dPrice, dOi) {
  if (!dPrice || !dOi) return 'NA';
  if (dPrice > 0) return dOi > 0 ? 'LB' : 'SC';
  return dOi > 0 ? 'SB' : 'LU';
}
/** Futures quadrant over the last `n` candles ending at i (same session only). */
export function futQuadrant(c, i, n) {
  let j = Math.max(0, i - n);
  while (j < i && istDay(c[j].time) !== istDay(c[i].time)) j++;
  const base = j === i && i > 0 ? i - 1 : j;
  const dp = c[i].close - c[base].close, doi = c[i].oi - c[base].oi;
  return { q: quadrant(dp, doi), dp, doi, oiPct: c[base].oi ? doi / c[base].oi * 100 : 0, from: c[base].time };
}

// ------------------------------------------------------------------ RSI zones (5 Dots Chart Indicators)
export function rsiZone(r) {
  if (r == null) return { zone: '—', cls: 'neutral', action: 'Not enough data' };
  if (r >= 85) return { zone: 'Extreme overbought', cls: 'warn', action: 'Book remaining 10% — do not overextend above 85' };
  if (r > 80) return { zone: 'Overbought', cls: 'warn', action: 'Over-bought zone — wait for RSI to cool off before fresh longs' };
  if (r >= 75) return { zone: 'Long profit booking', cls: 'warn', action: 'Book 90% of long quantity (75–80)' };
  if (r >= 50) return { zone: 'Buy zone', cls: 'bull', action: 'Buy Futures / Buy CE / Sell PE (50–75)' };
  if (r > 40) return { zone: 'No-trade zone', cls: 'neutral', action: 'RSI 40–50: stay out' };
  if (r >= 25) return { zone: 'Sell zone', cls: 'bear', action: 'Sell Futures / Buy PE / Sell CE (40–25)' };
  if (r >= 20) return { zone: 'Short profit booking', cls: 'warn', action: 'Book 90% of short quantity (25–20)' };
  if (r > 15) return { zone: 'Oversold', cls: 'warn', action: 'Over-sold territory — expect bounce; wait for cool-off' };
  return { zone: 'Extreme oversold', cls: 'warn', action: 'Book remaining 10% — do not overextend below 15' };
}

// ------------------------------------------------------------------ 5 Dots alignment
export function fiveDots(c, ind, i) {
  const k = c[i]; if (!k) return null;
  const soldiers = [
    { key: 'vwap', name: 'VWAP', role: 'Rook — final door' },
    { key: 'st', name: 'Supertrend 10,2', role: 'Knight' },
    { key: 'vwma', name: 'VWMA 20', role: 'Pawn' },
    { key: 'psar', name: 'Parabolic SAR', role: 'Bishop — first signal' },
  ].map(s => {
    const v = ind[s.key][i];
    return { ...s, value: v, pos: v == null ? 'n/a' : v < k.close ? 'below' : 'above' };
  });
  const below = soldiers.filter(s => s.pos === 'below').length, above = soldiers.filter(s => s.pos === 'above').length;
  let verdict, cls;
  if (below === 4) { verdict = 'All soldiers below price — bullish alignment'; cls = 'bull'; }
  else if (above === 4) { verdict = 'All soldiers above price — bearish alignment'; cls = 'bear'; }
  else if (ind.vwap[i] != null && ind.st[i] != null && (k.close - ind.vwap[i]) * (k.close - ind.st[i]) < 0) { verdict = 'Price between VWAP and Supertrend — consolidation'; cls = 'neutral'; }
  else { verdict = `${below} below / ${above} above — mixed, range-bound`; cls = 'neutral'; }
  return { soldiers, below, above, verdict, cls };
}

// ------------------------------------------------------------------ 2 Candle Theory
export function twoCandleChecks(c, ind, i, s, dir) {
  const a = i - 1, b = i;
  if (a < 1 || !c[b]) return [];
  const long = dir > 0, th = s.volTh;
  const same = istDay(c[a].time) === istDay(c[b].time);
  const q = quadrant(c[b].close - c[a - 1].close, c[b].oi - c[a - 1].oi);
  const soldiersOk = k => ['psar', 'vwma', 'st', 'vwap'].every(key => ind[key][k] != null && (long ? ind[key][k] < c[k].close : ind[key][k] > c[k].close));
  const rA = ind.rsi[a], rB = ind.rsi[b];
  return [
    { label: `Futures ${long ? 'above' : 'below'} VWAP (Rook)`, ok: same && ind.vwap[b] != null && (long ? c[a].close > ind.vwap[a] && c[b].close > ind.vwap[b] : c[a].close < ind.vwap[a] && c[b].close < ind.vwap[b]) },
    { label: `OI (Queen) shows ${long ? 'Long Build-up / Short Covering' : 'Short Build-up / Long Unwinding'}`, ok: long ? q === 'LB' || q === 'SC' : q === 'SB' || q === 'LU', detail: QUAD[q].name },
    { label: long ? `RSI (Territory) 50 – ${s.rsiUpper}` : `RSI (Territory) ${100 - s.rsiUpper} – 40`, ok: rA != null && rB != null && (long ? rA >= 50 && rB >= 50 && rB <= s.rsiUpper : rA <= 40 && rB <= 40 && rB >= 100 - s.rsiUpper), detail: rB?.toFixed(1) },
    { label: `Volume (Weapons) of 2 bars ≥ ${fmtK(th)}`, ok: c[a].volume >= th && c[b].volume >= th, detail: `${fmtK(c[a].volume)}, ${fmtK(c[b].volume)}` },
    { label: `Two ${long ? 'green' : 'red'} candles (battles won)`, ok: long ? c[a].close > c[a].open && c[b].close > c[b].open : c[a].close < c[a].open && c[b].close < c[b].open },
    { label: `All soldiers (SAR, VWMA, ST, VWAP) ${long ? 'below' : 'above'} candles`, ok: soldiersOk(a) && soldiersOk(b) },
  ];
}

// ------------------------------------------------------------------ Golden Crossover
function crossed(series, ref, k, up) {
  if (k < 1 || series[k] == null || ref[k] == null || series[k - 1] == null || ref[k - 1] == null) return false;
  return up ? series[k - 1] <= ref[k - 1] && series[k] > ref[k] : series[k - 1] >= ref[k - 1] && series[k] < ref[k];
}
export function goldenChecks(c, ind, i, s, dir) {
  if (i < 2) return [];
  const up = dir > 0, W = s.goldenWindow;
  let stX = -1, wmX = -1;
  for (let k = i; k > i - W && k > 0; k--) {
    if (istDay(c[k].time) !== istDay(c[i].time)) break;
    if (stX < 0 && crossed(ind.st, ind.vwap, k, up)) stX = k;
    if (wmX < 0 && crossed(ind.vwma, ind.vwap, k, up)) wmX = k;
  }
  const bothSide = ind.st[i] != null && ind.vwma[i] != null && ind.vwap[i] != null && (up ? ind.st[i] > ind.vwap[i] && ind.vwma[i] > ind.vwap[i] : ind.st[i] < ind.vwap[i] && ind.vwma[i] < ind.vwap[i]);
  const r = ind.rsi[i];
  return [
    { label: `Supertrend pierced VWAP ${up ? 'upwards' : 'downwards'} (last ${W} bars)`, ok: stX >= 0 },
    { label: `VWMA pierced VWAP ${up ? 'upwards' : 'downwards'} (last ${W} bars)`, ok: wmX >= 0 },
    { label: 'Both now on the same side of VWAP', ok: bothSide && Math.max(stX, wmX) === i },
    { label: up ? 'RSI 50 – 75' : 'RSI 40 – 25', ok: r != null && (up ? r >= 50 && r <= 75 : r <= 40 && r >= 25), detail: r?.toFixed(1) },
    { label: `Volume ≥ ${fmtK(s.volTh)}`, ok: c[i].volume >= s.volTh, detail: fmtK(c[i].volume) },
  ];
}

// ------------------------------------------------------------------ signal scan over the chart
export function scanSignals(c, ind, s) {
  const sig = [];
  const last = {};
  const push = (kind, i, dir, extra) => {
    const key = kind + dir;
    if (last[key] != null && i - last[key] <= 3) return;
    last[key] = i;
    sig.push({ kind, i, time: c[i].time, dir, ...extra });
  };
  for (let i = 2; i < c.length; i++) {
    for (const dir of [1, -1]) {
      if (s.studies.twoCandle && twoCandleChecks(c, ind, i, s, dir).every(x => x.ok)) {
        const sl = dir > 0 ? c[i - 1].low : c[i - 1].high, entry = c[i].close, risk = Math.abs(entry - sl);
        push('2C', i, dir, { entry, sl, target: entry + dir * risk * s.rr, text: `2 Candle ${dir > 0 ? 'LONG' : 'SHORT'} — enter on 3rd candle, SL ${sl.toFixed(1)} (1st candle ${dir > 0 ? 'low' : 'high'})` });
      }
      if (s.studies.golden && goldenChecks(c, ind, i, s, dir).every(x => x.ok)) {
        const sl = ind.vwap[i], entry = c[i].close, risk = Math.abs(entry - sl) || 1;
        push('GC', i, dir, { entry, sl, target: entry + dir * risk * s.rr, text: `Golden Crossover ${dir > 0 ? 'bullish — Buy CE / Sell PE' : 'bearish — Buy PE / Sell CE'}` });
      }
    }
  }
  if (s.studies.gap) for (const g of findGaps(c, ind, s)) if (g.signal) sig.push(g.signal);
  return sig.sort((a, b) => a.time - b.time);
}

// ------------------------------------------------------------------ Gap Theory
export function findGaps(c, ind, s) {
  const gaps = [];
  for (let i = 1; i < c.length; i++) {
    if (istDay(c[i].time) !== istDay(c[i - 1].time)) continue;
    const p = c[i - 1], k = c[i];
    let g = null;
    if (k.open > p.high) g = { type: 'up', bottom: p.high, top: k.open };
    else if (k.open < p.low) g = { type: 'down', top: p.low, bottom: k.open };
    else if (Math.abs(k.open - p.close) >= s.gapMinPts) g = k.open > p.close ? { type: 'up', bottom: p.close, top: k.open } : { type: 'down', top: p.close, bottom: k.open };
    if (!g || g.top - g.bottom < s.gapMinPts) continue;           // ignore 1–2 point noise
    // a real gap is still open when its own candle closes (the candle didn't trade back through it)
    if (g.type === 'up' ? k.low <= g.bottom : k.high >= g.top) continue;
    g.i = i; g.time = k.time; g.size = g.top - g.bottom;
    // filled when price later comes back through the gap (same session)
    for (let j = i + 1; j < c.length && istDay(c[j].time) === istDay(k.time); j++) {
      if (g.type === 'up' ? c[j].low <= g.bottom : c[j].high >= g.top) {
        g.filledAt = j;
        // trade in the direction of the trend after the fill
        const trendUp = ind.stDir[j] === 1 && c[j].close > (ind.vwap[j] ?? -Infinity);
        const trendDn = ind.stDir[j] === -1 && c[j].close < (ind.vwap[j] ?? Infinity);
        if (g.type === 'up' && trendUp && c[j].close >= g.bottom) {
          const entry = g.bottom, sl = ind.st[j], risk = Math.max(1, entry - sl);
          g.signal = { kind: 'GAP', i: j, time: c[j].time, dir: 1, entry, sl, target: entry + risk * s.rr, text: `Gap filled in up-trend — buy at gap area ${entry.toFixed(1)}, SL Supertrend ${sl.toFixed(1)}` };
        } else if (g.type === 'down' && trendDn && c[j].close <= g.top) {
          const entry = g.top, sl = ind.st[j], risk = Math.max(1, sl - entry);
          g.signal = { kind: 'GAP', i: j, time: c[j].time, dir: -1, entry, sl, target: entry - risk * s.rr, text: `Gap filled in down-trend — sell at gap area ${entry.toFixed(1)}, SL Supertrend ${sl.toFixed(1)}` };
        }
        break;
      }
    }
    gaps.push(g);
  }
  return gaps;
}
export function dayGap(c) {
  const days = [...new Set(c.map(k => istDay(k.time)))];
  if (days.length < 2) return null;
  const today = c.filter(k => istDay(k.time) === days.at(-1)), prev = c.filter(k => istDay(k.time) === days.at(-2));
  const pc = prev.at(-1).close, open = today[0].open;
  const filled = open > pc ? today.some(k => k.low <= pc) : today.some(k => k.high >= pc);
  return { prevClose: pc, open, pts: open - pc, pct: (open - pc) / pc * 100, filled, prevHigh: Math.max(...prev.map(k => k.high)), prevLow: Math.min(...prev.map(k => k.low)) };
}

// ------------------------------------------------------------------ Support & Resistance (daily TF zones)
export function srZones(daily, price, s) {
  const piv = [], L = 3;
  for (let i = L; i < daily.length - L; i++) {
    const w = daily.slice(i - L, i + L + 1);
    if (daily[i].high === Math.max(...w.map(d => d.high))) piv.push(daily[i].high);
    if (daily[i].low === Math.min(...w.map(d => d.low))) piv.push(daily[i].low);
  }
  piv.sort((a, b) => a - b);
  const zones = [];
  for (const p of piv) {
    const z = zones.at(-1);
    if (z && (p - z.lo) / z.lo * 100 <= s.srTolPct) { z.hi = p; z.touches++; }
    else zones.push({ lo: p, hi: p, touches: 1 });
  }
  const mid = z => (z.lo + z.hi) / 2;
  const sup = zones.filter(z => mid(z) < price).sort((a, b) => mid(b) - mid(a)).slice(0, 3).map(z => ({ ...z, kind: 'S' }));
  const res = zones.filter(z => mid(z) >= price).sort((a, b) => mid(a) - mid(b)).slice(0, 3).map(z => ({ ...z, kind: 'R' }));
  return { support: sup, resistance: res };
}

// ------------------------------------------------------------------ Trending OI + crossover
export function trendingOI(snaps, baseline, nStrikes, step) {
  if (!snaps?.length) return { series: [], strikes: [], events: [] };
  const atm = Math.round(snaps.at(-1).spot / step) * step;
  const strikes = []; for (let k = -nStrikes; k <= nStrikes; k++) strikes.push(atm + k * step);
  const sum = (m, idx) => strikes.reduce((t, st) => t + (m?.[st]?.[idx] || 0), 0);
  const base = baseline || snaps[0].strikes;
  const ce0 = sum(base, 0), pe0 = sum(base, 1);
  const series = snaps.map(sn => {
    const ce = sum(sn.strikes, 0), pe = sum(sn.strikes, 1);
    return { t: sn.t, ce, pe, ceChg: ce - ce0, peChg: pe - pe0, spot: sn.spot };
  });
  const events = [];
  // a crossover is a flip of the sign of (PE change − CE change); the initial departure from the
  // common zero baseline is not a crossover
  // the new side must hold for `confirm` consecutive snapshots, which filters whipsaws
  const confirm = 3;
  let side = 0, run = 0, cand = 0, start = 0;
  for (let i = 0; i < series.length; i++) {
    const s = Math.sign(series[i].peChg - series[i].ceChg);
    if (!s) continue;
    if (!side) { side = s; continue; }
    if (s === side) { cand = 0; run = 0; continue; }
    if (s !== cand) { cand = s; run = 0; start = i; }
    if (++run >= confirm) {
      events.push(s > 0
        ? { i: start, t: series[start].t, dir: 1, text: 'PE OI crossed above CE OI — bullish crossover' }
        : { i: start, t: series[start].t, dir: -1, text: 'CE OI crossed above PE OI — bearish crossover' });
      side = s; cand = 0; run = 0;
    }
  }
  return { series, strikes, atm, events };
}
export function trendingChecks(tr, rsi3, s) {
  const ser = tr.series; if (ser.length < 2) return null;
  const last = ser.at(-1), lastT = last.t;
  const back = [...ser].reverse().find(x => lastT - x.t >= s.trendInterval * 60) || ser[0];
  const dCe = last.ce - back.ce, dPe = last.pe - back.pe;
  const dir = last.peChg > last.ceChg ? 1 : -1;
  const ev = tr.events.at(-1);
  const freshMins = ev ? (lastT - ev.t) / 60 : Infinity;
  const checks = dir > 0 ? [
    { label: `PE OI increasing over last ${s.trendInterval} min`, ok: dPe > 0, detail: fmtK(dPe) },
    { label: `CE OI decreasing over last ${s.trendInterval} min`, ok: dCe < 0, detail: fmtK(dCe) },
    { label: 'PE change line above CE change line', ok: true },
    { label: 'RSI (3 min) < 75', ok: rsi3 != null && rsi3 < 75, detail: rsi3?.toFixed(1) },
  ] : [
    { label: `CE OI increasing over last ${s.trendInterval} min`, ok: dCe > 0, detail: fmtK(dCe) },
    { label: `PE OI decreasing over last ${s.trendInterval} min`, ok: dPe < 0, detail: fmtK(dPe) },
    { label: 'CE change line above PE change line', ok: true },
    { label: 'RSI (3 min) > 25', ok: rsi3 != null && rsi3 > 25, detail: rsi3?.toFixed(1) },
  ];
  return { dir, checks, lastEvent: ev, freshMins, trade: dir > 0 ? 'Buy CE / Sell PE / Buy Futures' : 'Buy PE / Sell CE / Sell Futures' };
}

// ------------------------------------------------------------------ Option chain studies
export function atmOf(chain) {
  if (!chain?.strikes?.length) return null;
  return chain.strikes.reduce((b, s) => Math.abs(s.strike - chain.spot) < Math.abs(b.strike - chain.spot) ? s : b).strike;
}
export function optionSide(o) {
  if (!o) return null;
  const dp = o.ltp - o.prevClose, doi = o.oi - o.prevOi;
  const pPct = o.prevClose ? dp / o.prevClose * 100 : 0, oiPct = o.prevOi ? doi / o.prevOi * 100 : 0;
  return { q: quadrant(dp, doi), pPct, oiPct, doi, spurt: Math.abs(oiPct) >= 50 && Math.abs(pPct) >= 50 };
}

/** IV interpretation: average IV of 3 strikes above + 3 below ATM (Implied Volatility session). */
export function ivRead(chain) {
  const atm = atmOf(chain); if (atm == null) return null;
  const sorted = chain.strikes;
  const ai = sorted.findIndex(s => s.strike === atm);
  const six = [...sorted.slice(Math.max(0, ai - 3), ai), ...sorted.slice(ai + 1, ai + 4)];
  const avg = side => { const v = six.map(s => s[side]?.iv).filter(x => x > 0); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; };
  const ce = avg('ce'), pe = avg('pe'), diff = ce - pe, hi = Math.max(ce, pe), lo = Math.min(ce, pe);
  let read, cls = 'neutral';
  if (hi >= 35) { read = '40-40 type: very high IV — stay away from buying, or play short straddle'; cls = 'warn'; }
  else if (Math.abs(diff) >= 10) { read = `${diff > 0 ? 'CE' : 'PE'} IV ≥10 higher — bullish for the ${diff > 0 ? 'CE' : 'PE'} side if the market moves that way (bigger move expected)`; cls = diff > 0 ? 'bull' : 'bear'; }
  else if (hi <= 13) { read = '10-10 type: low IV — good for trend play; buyers and sellers both benefit on a trend day'; cls = 'bull'; }
  else if (Math.abs(diff) >= 4) { read = `${diff > 0 ? 'CE' : 'PE'} IV higher (20-15 type) — premium erosion on the high-IV side if market moves against it`; }
  else { read = `${Math.round(ce)}-${Math.round(pe)} type: IVs level on both sides — expect zig-zag moves and premium erosion`; cls = 'warn'; }
  return { ce, pe, diff, read, cls, strikes: six.map(s => s.strike) };
}

/** VIX secret tips + VIX vs market direction (India VIX / Connect the Dots). */
export function vixRead(vix, vixChgPct, mktChgPct) {
  if (vix == null) return null;
  let zone;
  if (vix < 12) zone = { txt: 'VIX 10–11: Buy on dips', cls: 'bull' };
  else if (vix < 15) zone = { txt: 'VIX 12–14: Add with caution', cls: 'neutral' };
  else if (vix < 17) zone = { txt: 'VIX 15–16: Stay cautious & unwind some', cls: 'warn' };
  else zone = { txt: 'VIX 17+: Exit & wait on the sidelines', cls: 'bear' };
  let combo;
  const mUp = mktChgPct > 0.1, mDn = mktChgPct < -0.1, vUp = vixChgPct > 1, vDn = vixChgPct < -1;
  if (mUp && vDn) combo = { txt: 'Market ↑ & VIX cooling — bullish (short covering / long build-up)', cls: 'bull' };
  else if (mUp && vUp) combo = { txt: 'Market ↑ & VIX rising — bearish warning (sellers adding)', cls: 'bear' };
  else if (mDn && vUp) combo = { txt: 'Market ↓ & VIX rising — bearish (short build-up)', cls: 'bear' };
  else if (mDn && !vUp) combo = { txt: 'Market ↓ & VIX stable — bullish (dip likely to be bought)', cls: 'bull' };
  else combo = { txt: 'Sideways / VIX erratic — do not treat VIX as a factor', cls: 'neutral' };
  return { zone, combo };
}

/** Open = High / Open = Low strategy (Open & High manual). */
export function openHigh(chain, ohlc, futOhlc, hm, s) {
  const atm = atmOf(chain); if (atm == null || !ohlc) return null;
  const ai = chain.strikes.findIndex(x => x.strike === atm);
  const rows = chain.strikes.slice(Math.max(0, ai - 3), ai + 4).map(st => {
    const one = (o, type) => {
      const q = o?.securityId != null ? ohlc[o.securityId] : null;
      if (!q?.ohlc) return null;
      const { open, high, low } = q.ohlc, tol = Math.max(0.05, open * 0.001);
      const oh = Math.abs(open - high) <= tol, ol = Math.abs(open - low) <= tol;
      const ltp = +q.last_price || o.ltp, fallPct = o.prevClose ? (o.prevClose - ltp) / o.prevClose * 100 : 0;
      const oiPct = o.prevOi ? (o.oi - o.prevOi) / o.prevOi * 100 : 0;
      const avoid = fallPct > 50 || Math.abs(oiPct) > 50;
      return { type, open, high, low, ltp, oh, ol, fallPct, oiPct, avoid, target: high - 5 };
    };
    return { strike: st.strike, ce: one(st.ce, 'CE'), pe: one(st.pe, 'PE') };
  });
  const f = futOhlc?.ohlc, ftol = f ? f.open * 0.0002 : 0;
  const futOH = f ? Math.abs(f.open - f.high) <= ftol : false, futOL = f ? Math.abs(f.open - f.low) <= ftol : false;
  const ceOH = rows.filter(r => r.ce?.oh).length, peOH = rows.filter(r => r.pe?.oh).length;
  const ceOL = rows.filter(r => r.ce?.ol).length, peOL = rows.filter(r => r.pe?.ol).length;
  let call = 'none', put = 'none';
  // Table 1: CE OH + Futures OH → high probability for calls; PE OH + Futures OL → high for puts
  if (ceOH) call = futOH ? 'high' : 'mild';
  if (peOH) put = futOL ? 'high' : 'mild';
  if (ceOH && peOH && !futOH && !futOL) { call = 'mild'; put = 'mild'; }
  return {
    rows, futOH, futOL, ceOH, peOH, call, put, multi: ceOH >= 3 || peOH >= 3,
    firstHalf: hm < 750,
    notes: [
      'Do not buy straight away on OH — wait for momentum: price rising with volume and RSI > 50',
      'Strike: ATM or up to 3 ITM closest to ATM. Never chase deep OTM / deep ITM',
      'Target ≈ ₹5 below the Open=High price; trail once in profit; never chase after target',
      'Avoid if premium fell > 50% from previous close or strike OI changed > 50% (bigger player on other side)',
      'Max 30% of capital on this trade. Prefer 1st half of the day',
    ],
  };
}

/** Expiry-day OI read: who is writing where (OI Expiry Day Strategy). */
export function expiryRead(chain, n = 5) {
  const atm = atmOf(chain); if (atm == null) return null;
  const ai = chain.strikes.findIndex(x => x.strike === atm);
  const win = chain.strikes.slice(Math.max(0, ai - n), ai + n + 1);
  const cnt = side => { const c = { LB: 0, SB: 0, SC: 0, LU: 0, NA: 0 }; for (const s of win) { const o = optionSide(s[side]); if (o) c[o.q]++; } return c; };
  const ce = cnt('ce'), pe = cnt('pe');
  const ceOi = win.reduce((t, s) => t + (s.ce?.oi || 0), 0), peOi = win.reduce((t, s) => t + (s.pe?.oi || 0), 0);
  const ceChg = win.reduce((t, s) => t + ((s.ce?.oi || 0) - (s.ce?.prevOi || 0)), 0), peChg = win.reduce((t, s) => t + ((s.pe?.oi || 0) - (s.pe?.prevOi || 0)), 0);
  const maxCe = win.reduce((b, s) => (s.ce?.oi || 0) > (b.ce?.oi || 0) ? s : b, win[0]), maxPe = win.reduce((b, s) => (s.pe?.oi || 0) > (b.pe?.oi || 0) ? s : b, win[0]);
  let view, cls = 'neutral';
  if (ce.LU + pe.LU >= win.length) { view = 'Long unwinding on both sides — sellers in control, premiums will erode. Avoid buying either side.'; cls = 'warn'; }
  else if (ce.SB > pe.SB && peChg < ceChg) { view = 'Writers active on the CALL side (short build-up). Sit opposite as a buyer → PE side.'; cls = 'bear'; }
  else if (pe.SB > ce.SB && peChg > ceChg) { view = 'Writers active on the PUT side (short build-up). Sit opposite as a buyer → CE side.'; cls = 'bull'; }
  else view = 'No clear writer dominance — wait. Trades near VWAP on expiry mostly erode premium.';
  return { ce, pe, ceOi, peOi, ceChg, peChg, pcr: ceOi ? peOi / ceOi : 0, maxCe: maxCe.strike, maxPe: maxPe.strike, view, cls };
}

/** Hero or Zero (expiry day, 2:30–3:00 PM): cheap 1–2 strike OTM options with short covering. */
export function heroZero(chain, s, hm, isExpiry) {
  const atm = atmOf(chain); if (atm == null) return null;
  const ai = chain.strikes.findIndex(x => x.strike === atm);
  const pick = [];
  for (const [side, idx] of [['ce', [ai + 1, ai + 2]], ['pe', [ai - 1, ai - 2]]]) for (const k of idx) {
    const st = chain.strikes[k]; if (!st?.[side]) continue;
    const o = st[side], q = optionSide(o);
    pick.push({ strike: st.strike, side: side.toUpperCase(), ltp: o.ltp, q: q.q, oiPct: q.oiPct, pPct: q.pPct, inRange: o.ltp >= s.hzMin && o.ltp <= s.hzMax, sc: q.q === 'SC' });
  }
  const window = hm >= 870 && hm <= 900;
  return { pick, window, isExpiry, rules: ['Only on expiry day, between 2:30 and 3:00 PM', 'Pick 1–2 strikes above/below ATM priced ~₹20–50', 'Look for writers covering (short covering) — moves of 100–200 pts double/triple the premium', 'Deploy only ~10% of the day\'s profits, never capital', 'Let price come to you; never average a losing position'] };
}

/** BTST / STBT checker (end of day). */
export function btst(c, ind, dailyRsi) {
  if (!c.length) return null;
  const day = istDay(c.at(-1).time), today = c.filter(k => istDay(k.time) === day);
  const prev = c.filter(k => istDay(k.time) < day);
  const hi = Math.max(...today.map(k => k.high)), lo = Math.min(...today.map(k => k.low));
  const last = today.at(-1), range = hi - lo || 1;
  const nearHigh = (hi - last.close) / range <= 0.15, nearLow = (last.close - lo) / range <= 0.15;
  const pc = prev.at(-1)?.close ?? today[0].open, poi = prev.at(-1)?.oi ?? today[0].oi;
  const q = quadrant(last.close - pc, last.oi - poi);
  const oiHi = Math.max(...today.map(k => k.oi)), oiLo = Math.min(...today.map(k => k.oi));
  const oiAtHigh = (oiHi - last.oi) / ((oiHi - oiLo) || 1) <= 0.15, oiAtLow = (last.oi - oiLo) / ((oiHi - oiLo) || 1) <= 0.15;
  const r = ind.rsi.at(-1);
  const bt = [
    { label: 'Closing near day high', ok: nearHigh },
    { label: 'Futures: Long Build-up or Short Covering', ok: q === 'LB' || q === 'SC', detail: QUAD[q].name },
    { label: 'OI at day high (LB) or day low (SC)', ok: (q === 'LB' && oiAtHigh) || (q === 'SC' && oiAtLow) },
    { label: 'RSI (3m) above 60', ok: r > 60, detail: r?.toFixed(1) },
    { label: 'Daily RSI not above 75 (no fresh carry)', ok: dailyRsi == null || dailyRsi <= 75, detail: dailyRsi?.toFixed(1) },
  ];
  const st = [
    { label: 'Closing near day low', ok: nearLow },
    { label: 'Futures: Short Build-up or Long Unwinding', ok: q === 'SB' || q === 'LU', detail: QUAD[q].name },
    { label: 'OI at day high (SB) or day low (LU)', ok: (q === 'SB' && oiAtHigh) || (q === 'LU' && oiAtLow) },
    { label: 'RSI (3m) below 40', ok: r < 40, detail: r?.toFixed(1) },
  ];
  return { bt, st, q, hm: istHM(last.time) };
}

/** Straddle: combined ATM premium and both legs vs their own VWAP. */
export function straddleRead(ceVw, peVw, ceC, peC) {
  const i = Math.min(ceC.length, peC.length) - 1;
  if (i < 0) return null;
  const ceBelow = ceC[i].close < ceVw[i], peBelow = peC[i].close < peVw[i];
  const ceAbove = ceC[i].close > ceVw[i], peAbove = peC[i].close > peVw[i];
  let state, cls;
  if (ceBelow && peBelow) { state = 'Both legs below their VWAP — short straddle condition (after 9:30, SL above VWAP)'; cls = 'warn'; }
  else if (ceAbove && peAbove) { state = 'Both legs above their VWAP — long straddle condition (event days, SL below VWAP)'; cls = 'bull'; }
  else { state = 'Legs on opposite sides of VWAP — directional; no straddle setup'; cls = 'neutral'; }
  return { state, cls, combined: ceC[i].close + peC[i].close };
}

/** Market Movers (F&O stocks): 8-day breakout + OH/OL + OI interpretation. */
export function classifyMover(r) {
  const tol = r.open * 0.0005;
  const oh = Math.abs(r.open - r.high) <= tol, ol = Math.abs(r.open - r.low) <= tol;
  const q = quadrant(r.chgPct, r.oiChgPct);
  let prob = '', cls = '';
  if (r.breakoutHighDays >= 8 && ol && (q === 'LB' || q === 'SC')) { prob = 'High (long)'; cls = 'bull'; }
  else if (r.breakoutLowDays >= 8 && oh && (q === 'SB' || q === 'LU')) { prob = 'High (short)'; cls = 'bear'; }
  else if (r.breakoutHighDays >= 8 && q === 'LB') { prob = 'Medium (long)'; cls = 'bull'; }
  else if (r.breakoutLowDays >= 8 && q === 'SB') { prob = 'Medium (short)'; cls = 'bear'; }
  return { ...r, oh, ol, q, prob, cls };
}

/** Overall bias combining the dots ("Connect the Dots"). */
export function bias(parts) {
  let score = 0, n = 0;
  const reasons = [];
  for (const p of parts) if (p && p.w) { score += p.v * p.w; n += p.w; reasons.push(p); }
  const pct = n ? Math.round(score / n * 100) : 0;
  return { pct, label: pct >= 40 ? 'Bullish' : pct <= -40 ? 'Bearish' : pct >= 15 ? 'Mild bullish' : pct <= -15 ? 'Mild bearish' : 'Neutral / no-trade', reasons };
}

export const fmtK = v => {
  if (v == null || isNaN(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e7) return (v / 1e7).toFixed(2) + ' Cr';
  if (a >= 1e5) return (v / 1e5).toFixed(2) + ' L';
  if (a >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return Math.round(v).toString();
};
