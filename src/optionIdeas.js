// Option-BUYING ideas from the program, evaluated on one session of 1-min data.
// Shared by the server (/api/option-ideas → live pane + alerts) and scripts/option-backtest.mjs.
// Each trade buys 1 lot at the next candle's open. P&L is gross (no brokerage / STT / slippage).
import * as I from './indicators.js';
import * as St from './strategies.js';

export const IDEAS = [
  { key: 'straddle', name: 'Straddle VWAP', desc: 'ATM legs on opposite sides of their VWAP (5m) → buy the leg above VWAP; exit when it closes below its VWAP' },
  { key: 'fiveDots', name: '5 Dots alignment', desc: 'All 4 soldiers on one side of futures (3m) + RSI agrees → buy ATM CE/PE; exit on a close back across VWAP' },
  { key: 'confluence', name: 'Confluence (5 Dots + Straddle)', desc: 'Fresh 5 Dots alignment AND that side\'s ATM leg above its VWAP → buy; exit on a close back across VWAP' },
  { key: 'chart', name: 'Chart signals (2C / GC / Gap)', desc: 'Futures 3m signal → buy ATM CE/PE; exit when futures hit the signal SL or the 1:2 target' },
  { key: 'chartCal', name: 'Chart signals · calibrated volume', desc: 'Same, with the volume bar = 90th percentile of prior days\' 3m volume' },
  { key: 'openHigh', name: 'Open = High on options', desc: 'Option open = high at 9:30 (ATM ±3) → buy after momentum (close > prior 3-bar high, RSI > 50); target open − ₹5, SL 5-bar low' },
];

const BASE = { stLen: 10, stFactor: 2, vwmaLen: 20, sarStart: .02, sarInc: .02, sarMax: .2, rsiLen: 14, rsiUpper: 75, rr: 2, goldenWindow: 3, srTolPct: .35, studies: { twoCandle: true, golden: true, gap: true } };
export const COURSE = { BANKNIFTY: { volTh: 50000, gapMinPts: 12 }, NIFTY: { volTh: 125000, gapMinPts: 5 }, FINNIFTY: { volTh: 50000, gapMinPts: 5 } };
const EOD = 15 * 60 + 20; // square off option buys by 15:20
const hm = t => new Date((t + 19800) * 1000).toISOString().slice(11, 16);
const r1 = v => v == null ? null : Math.round(v * 10) / 10;

/**
 * @param o.fut1   futures 1-min candles (several days, for calibration)
 * @param o.spot1  index 1-min candles (ATM selection)
 * @param o.chain  { strikes: [{ strike, ce:{securityId, prevClose}, pe:{...} }] }
 * @param o.getOpt async securityId → option 1-min candles
 * @param o.live   true while the session is running: unfinished trades are reported as Open
 */
export async function runOptionIdeas({ und, day, lot, expiry, fut1, spot1, chain, getOpt, settings = {}, live = false }) {
  day = day || I.istDay(fut1.at(-1).time);
  const strikes = chain.strikes.map(s => s.strike).sort((a, b) => a - b);
  const diffs = {}; for (let i = 1; i < strikes.length; i++) { const d = strikes[i] - strikes[i - 1]; diffs[d] = (diffs[d] || 0) + 1; }
  const step = +Object.entries(diffs).sort((a, b) => b[1] - a[1])[0][0]; // most common strike spacing
  const leg = (k, type) => chain.strikes.find(s => s.strike === k)?.[type === 'CE' ? 'ce' : 'pe'];
  const spotDay = spot1.filter(k => I.istDay(k.time) === day);
  const spotAt = t => { let v = spotDay[0]; for (const k of spotDay) { if (k.time > t) break; v = k; } return v?.close; };
  const atmAt = t => Math.round(spotAt(t) / step) * step;
  const today = fut1.filter(k => I.istDay(k.time) === day);
  if (!today.length || !spotDay.length) throw new Error(`No ${und} data for ${day}`);
  const eodTime = today.find(k => I.istHM(k.time) >= EOD)?.time;

  const cache = new Map(), prevCl = new Map();
  async function opt(strike, type) {
    const o = leg(strike, type); if (!o?.securityId) return null;
    if (!cache.has(o.securityId)) {
      const all = await getOpt(o.securityId);
      cache.set(o.securityId, all.filter(k => I.istDay(k.time) === day));
      prevCl.set(o.securityId, all.filter(k => I.istDay(k.time) < day).at(-1)?.close ?? null);
    }
    // live: the chain's official previous close; backtest: the last 1-min close of the prior session
    // (the chain is today's, so its previous close belongs to the wrong day for a past session)
    const prevClose = live ? (o.prevClose || prevCl.get(o.securityId)) : (prevCl.get(o.securityId) ?? o.prevClose);
    return { c: cache.get(o.securityId), prevClose, securityId: o.securityId, strike, type, name: `${strike} ${type}` };
  }
  const after = (c, t) => c.find(k => k.time >= t);
  const atOrBefore = (c, t) => { let v = null; for (const k of c) { if (k.time > t) break; v = k; } return v; };
  const finished = (lastTime) => !live || (eodTime != null && lastTime >= eodTime);

  /** build a trade record; exit == null → still open */
  function trade(idea, signal, o, eb, xb, why, x = {}) {
    const open = why === 'Open';
    const exit = open ? o.c.at(-1).close : x.exitPx ?? xb.close;
    const pts = exit - eb.open;
    return {
      id: `${idea}|${signal}|${o.name}`, idea, signal, option: o.name, securityId: o.securityId, type: o.type, strike: o.strike,
      entryTs: eb.time, entryTime: hm(eb.time), entry: r1(eb.open),
      exitTs: open ? null : xb.time, exitTime: open ? null : hm(xb.time), exit: r1(exit), why,
      pts: r1(pts), pct: r1(pts / eb.open * 100), rupees: Math.round(pts * lot), lot, ...x.info,
    };
  }

  const fut3 = I.resample(fut1, 3), ind = I.computeAll(fut3, BASE);
  const out = {};

  // ---------------- chart signals (course + calibrated volume)
  const hist = fut3.filter(k => I.istDay(k.time) < day).map(k => k.volume).sort((a, b) => a - b);
  const p90 = hist.length ? hist[Math.floor(0.9 * (hist.length - 1))] : null;
  const crs = { ...COURSE[und], ...settings };
  for (const [key, volTh] of [['chart', crs.volTh], ['chartCal', p90]]) {
    const trades = [];
    if (volTh) {
      const s = { ...BASE, ...crs, volTh };
      for (const sg of St.scanSignals(fut3, ind, s).filter(x => I.istDay(x.time) === day)) {
        const nxt = fut3[sg.i + 1]; if (!nxt || I.istDay(nxt.time) !== day || I.istHM(nxt.time) >= EOD) continue;
        const fEntry = nxt.open, risk = (fEntry - sg.sl) * sg.dir; if (!(risk > 0)) continue;
        const tgt = fEntry + sg.dir * risk * s.rr;
        const o = await opt(atmAt(nxt.time), sg.dir > 0 ? 'CE' : 'PE'); if (!o?.c.length) continue;
        const eb = after(o.c, nxt.time); if (!eb) continue;
        let why = null, at = null;
        for (const k of today) {
          if (k.time < nxt.time) continue;
          if (sg.dir > 0 ? k.low <= sg.sl : k.high >= sg.sl) { why = 'Futures SL'; at = k.time; break; }
          if (sg.dir > 0 ? k.high >= tgt : k.low <= tgt) { why = 'Futures target'; at = k.time; break; }
          if (I.istHM(k.time) >= EOD) { why = 'EOD 15:20'; at = k.time; break; }
        }
        if (!why) { why = finished(today.at(-1).time) ? 'EOD' : 'Open'; at = today.at(-1).time; }
        const xb = atOrBefore(o.c, at) || o.c.at(-1);
        trades.push(trade(key, `${sg.kind} ${sg.dir > 0 ? 'LONG' : 'SHORT'} @ ${hm(sg.time)}`, o, eb, xb, why,
          { info: { futEntry: r1(fEntry), futSL: r1(sg.sl), futTarget: r1(tgt) } }));
      }
    }
    out[key] = { volTh: volTh ? Math.round(volTh) : null, trades };
  }

  // ---------------- Open = High on options, read at 9:30
  {
    const t930 = today.find(k => I.istHM(k.time) >= 570)?.time, trades = [], candidates = [];
    let futRead = 'n/a';
    if (t930) {
      const f = today.filter(k => k.time < t930);
      const fO = f[0].open, fH = Math.max(...f.map(k => k.high)), fL = Math.min(...f.map(k => k.low)), ftol = fO * 0.0002;
      const futOH = fH - fO <= ftol, futOL = fO - fL <= ftol;
      futRead = futOH ? 'Open=High' : futOL ? 'Open=Low' : 'neither';
      const atm = atmAt(today[0].time);
      for (let d = -3; d <= 3; d++) for (const type of ['CE', 'PE']) {
        const o = await opt(atm + d * step, type); if (!o?.c.length) continue;
        const pre = o.c.filter(k => k.time < t930); if (!pre.length) continue;
        const open = pre[0].open, high = Math.max(...pre.map(k => k.high)), tol = Math.max(0.05, open * 0.001);
        if (high - open > tol) continue;
        const fall = o.prevClose ? (o.prevClose - pre.at(-1).close) / o.prevClose * 100 : 0;
        const strength = type === 'CE' ? (futOH ? 'high' : 'mild') : (futOL ? 'high' : 'mild');
        candidates.push({ name: o.name, open: r1(open), fall: r1(fall), avoid: fall > 50, strength });
        if (fall > 50) continue;
        const rs = I.rsi(o.c, 14), target = open - 5;
        for (let i = 5; i < o.c.length - 1; i++) {
          const k = o.c[i], m = I.istHM(k.time);
          if (k.time < t930 || m > 750) continue;
          if (k.high > open + tol) break; // OH broken before a trigger → no trade
          const prevHi = Math.max(o.c[i - 1].high, o.c[i - 2].high, o.c[i - 3].high);
          if (!(k.close > prevHi && rs[i] > 50)) continue;
          const eb = o.c[i + 1], sl = Math.min(...o.c.slice(i - 4, i + 1).map(x => x.low));
          if (target <= eb.open) break;
          let why = null, xb = o.c.at(-1), px;
          for (let j = i + 1; j < o.c.length; j++) {
            const x = o.c[j];
            if (x.low <= sl) { why = 'Premium SL'; xb = x; px = sl; break; }
            if (x.high >= target) { why = 'Target'; xb = x; px = target; break; }
            if (I.istHM(x.time) >= EOD) { why = 'EOD 15:20'; xb = x; break; }
          }
          if (!why) why = finished(o.c.at(-1).time) ? 'EOD' : 'Open';
          trades.push(trade('openHigh', `${o.name} Open=High (${strength}; futures ${futRead}) @ ${hm(k.time)}`, o, eb, xb, why,
            { exitPx: px, info: { target: r1(target), sl: r1(sl) } }));
          break;
        }
      }
    }
    out.openHigh = { futures: futRead, candidates, trades };
  }

  // ---------------- ATM straddle VWAP (5m) — also feeds the confluence filter
  const atm0 = atmAt(today[0].time);
  const ce = await opt(atm0, 'CE'), pe = await opt(atm0, 'PE');
  const legAbove = new Map(); // 5m bar time → 'CE' | 'PE' | null (which leg is above its VWAP while the other is below)
  {
    const trades = [];
    if (ce?.c.length && pe?.c.length) {
      const c5 = I.resample(ce.c, 5), p5 = I.resample(pe.c, 5), cv = I.vwap(c5), pv = I.vwap(p5);
      const pt = new Map(p5.map((k, i) => [k.time, i]));
      let pos = null;
      for (let i = 0; i < c5.length; i++) {
        const j = pt.get(c5[i].time); if (j == null) continue;
        const m = I.istHM(c5[i].time), nt = c5[i].time + 300, done = live && i === c5.length - 1 && !finished(c5[i].time + 300); // last 5m bar may still be forming
        const ceUp = c5[i].close > cv[i] && p5[j].close < pv[j], peUp = p5[j].close > pv[j] && c5[i].close < cv[i];
        if (!done) legAbove.set(c5[i].time, ceUp ? 'CE' : peUp ? 'PE' : null);
        if (done) break;
        if (pos) {
          const L = pos.leg, li = L === ce ? i : j, lc = L === ce ? c5 : p5, lv = L === ce ? cv : pv;
          if (lc[li].close < lv[li] || m + 5 >= EOD) {
            const xb = after(L.c, nt) || L.c.at(-1);
            trades.push(trade('straddle', `${L.type} above VWAP, ${L.type === 'CE' ? 'PE' : 'CE'} below @ ${pos.sig}`, L, pos.eb, xb, m + 5 >= EOD ? 'EOD 15:20' : 'Leg closed below VWAP'));
            pos = null;
          }
          continue;
        }
        if (m < 570 || m >= 870 || (!ceUp && !peUp)) continue;
        const L = ceUp ? ce : pe, eb = after(L.c, nt); if (!eb) continue;
        pos = { leg: L, eb, sig: hm(nt) };
      }
      if (pos) trades.push(trade('straddle', `${pos.leg.type} above VWAP, ${pos.leg.type === 'CE' ? 'PE' : 'CE'} below @ ${pos.sig}`, pos.leg, pos.eb, pos.leg.c.at(-1), finished(pos.leg.c.at(-1).time) ? 'EOD' : 'Open'));
    }
    out.straddle = { strike: atm0, trades };
  }

  // ---------------- 5 Dots alignment, and the confluence variant
  for (const key of ['fiveDots', 'confluence']) {
    const trades = []; let pos = null;
    const idx = fut3.map((k, i) => i).filter(i => I.istDay(fut3[i].time) === day);
    const lastClosed = live ? idx.filter(i => fut3[i].time + 180 <= today.at(-1).time + 60) : idx;
    for (const i of lastClosed) {
      const k = fut3[i], nxt = fut3[i + 1], m = I.istHM(k.time);
      const nxtToday = nxt && I.istDay(nxt.time) === day;
      if (pos) {
        const cross = pos.dir > 0 ? k.close < ind.vwap[i] : k.close > ind.vwap[i];
        const eod = (nxtToday && I.istHM(nxt.time) >= EOD) || (!nxtToday && finished(k.time + 180));
        if (cross || eod) {
          const t = nxtToday && I.istHM(nxt.time) < EOD ? nxt.time : eodTime ?? k.time;
          const xb = after(pos.o.c, t) || pos.o.c.at(-1);
          trades.push(trade(key, pos.sig, pos.o, pos.eb, xb, cross && !eod ? 'Closed across VWAP' : 'EOD 15:20'));
          pos = null;
        }
        continue;
      }
      if (m < 570 || m > 870 || !nxtToday) continue;
      const fd = St.fiveDots(fut3, ind, i), prev = St.fiveDots(fut3, ind, i - 1), r = ind.rsi[i];
      const dir = fd.below === 4 && r > 50 ? 1 : fd.above === 4 && r < 50 ? -1 : 0;
      if (!dir || (prev && (dir > 0 ? prev.below === 4 : prev.above === 4))) continue; // fresh alignments only
      const type = dir > 0 ? 'CE' : 'PE';
      if (key === 'confluence') { // the latest completed 5m straddle bar must agree
        let s = null; for (const [t, v] of legAbove) { if (t + 300 > k.time + 180) break; s = v; }
        if (s !== type) continue;
      }
      const o = await opt(atmAt(nxt.time), type); if (!o?.c.length) continue;
      const eb = after(o.c, nxt.time); if (!eb) continue;
      pos = { dir, o, eb, sig: `5 Dots ${dir > 0 ? 'bullish' : 'bearish'}${key === 'confluence' ? ' + ' + type + ' above VWAP' : ''} @ ${hm(k.time + 180)}` };
    }
    if (pos) trades.push(trade(key, pos.sig, pos.o, pos.eb, pos.o.c.at(-1), finished(pos.o.c.at(-1).time) ? 'EOD' : 'Open'));
    out[key] = { trades };
  }

  const ideas = IDEAS.map(d => {
    const r = out[d.key] || { trades: [] }, t = r.trades, closed = t.filter(x => x.why !== 'Open');
    return { ...d, ...r, summary: { trades: t.length, open: t.length - closed.length, wins: closed.filter(x => x.rupees > 0).length, rupees: t.reduce((a, x) => a + x.rupees, 0) } };
  });
  const uniq = ideas.filter(d => d.key !== 'chartCal'); // calibrated variant overlaps the course one
  return {
    und, day, expiry, lot, step, live, generated: Date.now(),
    futures: { open: today[0].open, high: Math.max(...today.map(k => k.high)), low: Math.min(...today.map(k => k.low)), close: today.at(-1).close },
    ideas,
    total: { trades: uniq.reduce((a, d) => a + d.summary.trades, 0), wins: uniq.reduce((a, d) => a + d.summary.wins, 0), rupees: uniq.reduce((a, d) => a + d.summary.rupees, 0) },
  };
}
