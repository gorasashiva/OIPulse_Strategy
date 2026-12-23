import test from 'node:test';
import assert from 'node:assert/strict';
import { resample, vwap, rsi, supertrend, psar, vwma } from '../src/indicators.js';
import { quadrant, rsiZone, findGaps, twoCandleChecks, scanSignals, trendingOI, ivRead, srZones, openHigh } from '../src/strategies.js';
import * as demo from '../server/demo.js';
import { computeAll } from '../src/indicators.js';

const day = Date.parse('2026-12-14T03:45:00Z') / 1000; // 09:15 IST
const bar = (m, o, h, l, c, v = 1000, oi = 100) => ({ time: day + m * 60, open: o, high: h, low: l, close: c, volume: v, oi });

test('resample 1m → 3m aligns to 09:15 and aggregates', () => {
  const c = [bar(0, 10, 11, 9, 10.5, 1), bar(1, 10.5, 12, 10, 11, 2), bar(2, 11, 11.5, 8, 9, 3), bar(3, 9, 9.5, 8.5, 9.2, 4)];
  const r = resample(c, 3);
  assert.equal(r.length, 2);
  assert.deepEqual([r[0].time, r[0].open, r[0].high, r[0].low, r[0].close, r[0].volume], [day, 10, 12, 8, 9, 6]);
  assert.equal(r[1].time, day + 180);
});

test('VWAP resets each session and weights by volume', () => {
  const c = [bar(0, 10, 10, 10, 10, 1), bar(1, 20, 20, 20, 20, 3)];
  assert.deepEqual(vwap(c), [10, 17.5]);
  const next = { ...bar(0, 50, 50, 50, 50, 5), time: day + 86400 };
  assert.equal(vwap([...c, next])[2], 50);
});

test('RSI: all gains → 100, all losses → 0, flat-ish ~50', () => {
  const up = Array.from({ length: 20 }, (_, i) => bar(i, i, i, i, i));
  assert.equal(rsi(up).at(-1), 100);
  const dn = Array.from({ length: 20 }, (_, i) => bar(i, 20 - i, 20 - i, 20 - i, 20 - i));
  assert.equal(rsi(dn).at(-1), 0);
  const zz = Array.from({ length: 40 }, (_, i) => bar(i, 0, 0, 0, i % 2 ? 11 : 10));
  assert.ok(Math.abs(rsi(zz).at(-1) - 50) < 5);
});

test('Supertrend flips with trend; PSAR stays on the right side', () => {
  const c = [];
  for (let i = 0; i < 40; i++) { const p = 100 + i; c.push(bar(i, p, p + 0.5, p - 0.5, p + 0.3)); }
  for (let i = 40; i < 80; i++) { const p = 140 - (i - 40) * 1.5; c.push(bar(i, p, p + 0.5, p - 0.5, p - 0.3)); }
  const st = supertrend(c, 10, 2);
  assert.equal(st.dir[35], 1); assert.ok(st.line[35] < c[35].close);
  assert.equal(st.dir[79], -1); assert.ok(st.line[79] > c[79].close);
  const s = psar(c);
  assert.ok(s[35] < c[35].low); assert.ok(s[79] > c[79].high);
});

test('VWMA equals SMA when volume constant', () => {
  const c = Array.from({ length: 25 }, (_, i) => bar(i, 0, 0, 0, i, 7));
  assert.equal(vwma(c, 20).at(-1), (5 + 24) / 2);
});

test('4 quadrants', () => {
  assert.equal(quadrant(1, 1), 'LB'); assert.equal(quadrant(-1, 1), 'SB');
  assert.equal(quadrant(1, -1), 'SC'); assert.equal(quadrant(-1, -1), 'LU');
});

test('RSI zones follow the 5 Dots table', () => {
  assert.equal(rsiZone(45).zone, 'No-trade zone');
  assert.equal(rsiZone(60).zone, 'Buy zone');
  assert.equal(rsiZone(77).zone, 'Long profit booking');
  assert.equal(rsiZone(30).zone, 'Sell zone');
  assert.equal(rsiZone(22).zone, 'Short profit booking');
});

test('gap theory: detects gap-up (open above prev high) and its fill', () => {
  const c = [bar(0, 100, 102, 99, 101), bar(3, 104, 106, 103.5, 105), bar(6, 105, 105, 101.5, 103)];
  const ind = { stDir: [1, 1, 1], vwap: [90, 90, 90], st: [95, 95, 95] };
  const g = findGaps(c, ind, { gapMinPts: 1, rr: 2 });
  assert.equal(g.length, 1);
  assert.equal(g[0].type, 'up'); assert.equal(g[0].bottom, 102); assert.equal(g[0].top, 104);
  assert.equal(g[0].filledAt, 2);
  assert.equal(g[0].signal.dir, 1);
});

test('2 candle theory long fires on a clean breakout', () => {
  const c = [];
  for (let i = 0; i < 30; i++) c.push(bar(i * 3, 100, 100.6, 99.4, 100 + (i % 2 ? 0.3 : -0.3), 10000, 1000));
  c.push(bar(90, 100, 103, 99.9, 102.8, 60000, 1100));
  c.push(bar(93, 102.8, 105, 102.6, 104.9, 70000, 1200));
  const ind = computeAll(c, { stLen: 10, stFactor: 2, vwmaLen: 20, sarStart: .02, sarInc: .02, sarMax: .2, rsiLen: 14 });
  const s = { volTh: 50000, rsiUpper: 80 };
  const chk = twoCandleChecks(c, ind, c.length - 1, s, 1);
  const failed = chk.filter(x => !x.ok).map(x => x.label);
  assert.deepEqual(failed.filter(f => !f.startsWith('All soldiers') && !f.startsWith('RSI')), []);
});

test('trending OI crossover detected', () => {
  const mk = (t, ce, pe) => ({ t, spot: 1000, strikes: { 950: [ce, pe], 1000: [ce, pe], 1050: [ce, pe] } });
  const tr = trendingOI([mk(0, 100, 100), mk(60, 120, 90), mk(120, 90, 130), mk(180, 120, 110), mk(240, 90, 130), mk(300, 85, 140), mk(360, 80, 150)], null, 1, 50);
  // the blip at t=180 does not hold, the flip at t=120 confirms after 3 snapshots
  assert.equal(tr.events.length, 1); assert.equal(tr.events[0].dir, 1); assert.equal(tr.events[0].t, 240);
});

test('demo end-to-end: indicators, signals, chain studies run without errors', () => {
  for (const und of ['NIFTY', 'BANKNIFTY', 'FINNIFTY']) {
    const c = resample(demo.futures1m(und, 5), 3);
    assert.ok(c.length > 100);
    const s = { stLen: 10, stFactor: 2, vwmaLen: 20, sarStart: .02, sarInc: .02, sarMax: .2, rsiLen: 14, volTh: 50000, rsiUpper: 75, rr: 2, goldenWindow: 3, gapMinPts: 10, srTolPct: .35, studies: { twoCandle: true, golden: true, gap: true } };
    const ind = computeAll(c, s);
    const sig = scanSignals(c, ind, s);
    assert.ok(Array.isArray(sig));
    const exp = demo.expiries()[0];
    const ch = demo.optionChain(und, exp);
    assert.ok(ivRead(ch).read);
    const sr = srZones(demo.daily(und, 120), c.at(-1).close, s);
    assert.ok(sr.support.length + sr.resistance.length > 0);
    const ids = ch.strikes.flatMap(x => [x.ce.securityId, x.pe.securityId]);
    const oh = openHigh(ch, demo.ohlcFor(ids.slice(20, 44), und, exp), null, 600, s);
    assert.ok(oh.rows.length > 0);
  }
});
