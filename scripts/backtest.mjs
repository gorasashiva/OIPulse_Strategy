// Backtest the program's chart studies on live Dhan data served by the local app server.
// usage: npm run backtest -- [days]   (needs the app server running on :8787)
const DAYS = +(process.argv[2] || 1);
const I = await import('../src/indicators.js');
const St = await import('../src/strategies.js');
const B = 'http://localhost:8787/api';
const get = async p => { const r = await fetch(B + p); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };

const LOT = { BANKNIFTY: 30, NIFTY: 65 };
const base = { stLen: 10, stFactor: 2, vwmaLen: 20, sarStart: .02, sarInc: .02, sarMax: .2, rsiLen: 14, rsiUpper: 75, rr: 2, goldenWindow: 3, srTolPct: .35, studies: { twoCandle: true, golden: true, gap: true } };
const course = { BANKNIFTY: { volTh: 50000, gapMinPts: 12 }, NIFTY: { volTh: 125000, gapMinPts: 5 } };

const out = { generated: new Date().toISOString(), results: {} };
for (const und of ['BANKNIFTY', 'NIFTY']) {
  const c1 = (await get(`/candles?und=${und}&kind=fut&days=7`)).candles;
  const days = [...new Set(c1.map(k => I.istDay(k.time)))];
  const testDays = days.slice(-DAYS);
  const c3 = I.resample(c1, 3);
  // calibrated threshold = 90th percentile of 3-min volume over the days BEFORE the test window (no look-ahead)
  const hist = c3.filter(k => I.istDay(k.time) < testDays[0]).map(k => k.volume).sort((a, b) => a - b);
  const p90 = hist[Math.floor(0.9 * (hist.length - 1))];
  const ind = I.computeAll(c3, base);
  const res = {};
  for (const [name, volTh] of [['course', course[und].volTh], ['calibrated', p90]]) {
    const s = { ...base, ...course[und], volTh };
    const sigs = St.scanSignals(c3, ind, s).filter(x => testDays.includes(I.istDay(x.time)));
    const trades = [];
    for (const sg of sigs) {
      const nxt = c3[sg.i + 1];
      if (!nxt || I.istDay(nxt.time) !== I.istDay(sg.time)) continue;
      const entry = nxt.open, dir = sg.dir, sl = sg.sl;
      const risk = (entry - sl) * dir;
      if (!(risk > 0)) { trades.push({ ...brief(sg), entry, sl, skipped: 'SL on wrong side of entry' }); continue; }
      const target = entry + dir * risk * s.rr;
      let exit = null, why = 'EOD', at = null;
      for (const k of c1) {
        if (k.time < nxt.time || I.istDay(k.time) !== I.istDay(nxt.time)) continue;
        const hitSL = dir > 0 ? k.low <= sl : k.high >= sl, hitT = dir > 0 ? k.high >= target : k.low <= target;
        if (hitSL) { exit = sl; why = 'SL'; at = k.time; break; }       // conservative: SL first if both in one bar
        if (hitT) { exit = target; why = 'Target'; at = k.time; break; }
        if (I.istHM(k.time) >= 925) { exit = k.close; why = 'EOD 15:25'; at = k.time; break; }
      }
      if (exit == null) { const last = c1.filter(k => I.istDay(k.time) === I.istDay(nxt.time)).at(-1); exit = last.close; at = last.time; }
      const pts = (exit - entry) * dir;
      trades.push({ ...brief(sg), entryTime: hm(nxt.time), entry: r1(entry), sl: r1(sl), target: r1(target), exit: r1(exit), exitTime: hm(at), why, pts: r1(pts), rupeesPerLot: Math.round(pts * LOT[und]), R: +(pts / risk).toFixed(2) });
    }
    res[name] = { volTh, trades };
  }
  // context for the latest day
  const day = testDays.at(-1), todays = c3.filter(k => I.istDay(k.time) === day);
  const iLast = c3.indexOf(todays.at(-1));
  const gaps = St.findGaps(c3, ind, { gapMinPts: course[und].gapMinPts, rr: 2 }).filter(g => I.istDay(g.time) === day);
  out.results[und] = {
    testDays, p90, res,
    day: {
      open: todays[0].open, high: Math.max(...todays.map(k => k.high)), low: Math.min(...todays.map(k => k.low)), close: todays.at(-1).close,
      vwapClose: r1(ind.vwap[iLast]), rsiClose: r1(ind.rsi[iLast]), stDir: ind.stDir[iLast],
      gaps: gaps.map(g => ({ t: hm(g.time), type: g.type, zone: `${r1(g.bottom)}-${r1(g.top)}`, filled: g.filledAt != null ? hm(c3[g.filledAt].time) : null })),
      dayGap: St.dayGap(c1.filter(k => I.istDay(k.time) <= day)),
    },
  };
}
function brief(s) { return { kind: s.kind, dir: s.dir > 0 ? 'LONG' : 'SHORT', signalTime: hm(s.time), note: s.text }; }
function hm(t) { return new Date((t + 19800) * 1000).toISOString().slice(0, 16).replace('T', ' '); }
function r1(v) { return v == null ? null : Math.round(v * 10) / 10; }
console.log(JSON.stringify(out, null, 1));
