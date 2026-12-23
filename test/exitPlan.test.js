import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_PLAN, planFor, legs, initLeg, onTick, onClose, settleShadows, shadowsOpen, atr3, compare } from '../server/exitPlan.js';
import { createPaperTrader } from '../server/paper.js';

const cfg = { exitPlan: DEFAULT_PLAN };
const leg = rules => { const p = { entryPx: 100, qty: 30, rules }; initLeg(p, DEFAULT_PLAN); return p; };
const runner = () => leg(legs(DEFAULT_PLAN, 1, {})[0].rules);

test('2 lots split into a +30% target lot and a runner; 1 lot is a runner; other ideas are unchanged', () => {
  const [a, b] = legs(planFor(cfg, 'straddle'), 2, { kind: 'engine' });
  assert.deepEqual([a.leg, a.lots, a.rules.kind, a.rules.targetPct], ['A', 1, 'target', 30]);
  assert.deepEqual([b.leg, b.lots, b.rules.kind], ['B', 1, 'runner']);
  assert.deepEqual(legs(planFor(cfg, 'fiveDots'), 1, { kind: 'engine' }).map(l => [l.leg, l.rules.kind]), [[null, 'runner']]);
  assert.equal(planFor(cfg, 'chart'), null);
  assert.deepEqual(legs(null, 2, { kind: 'futures' }), [{ leg: null, lots: 2, rules: { kind: 'futures' } }]);
  assert.deepEqual(legs(DEFAULT_PLAN, 3, {}).map(l => l.lots), [1, 2]);
});

test('lot A books on the first tick at or above +30%', () => {
  const p = leg({ kind: 'target', targetPct: 30 });
  assert.equal(p.ex.target, 130);
  assert.equal(onTick(p, 129.9), null);
  assert.deepEqual(onTick(p, 131), { reason: 'Target +30%', px: 131 });
});

test('runner: stop to entry at +20%, trail 70% from +30%, on closes', () => {
  const p = runner();
  for (const c of [110, 121]) assert.equal(onClose(p, c, 0), null);
  assert.deepEqual([p.ex.stop, p.ex.stopKind], [100, 'Break-even stop']);
  assert.equal(onClose(p, 135, 0), null);
  assert.deepEqual([p.ex.stop, p.ex.stopKind], [124.5, 'Trail 70%']);
  assert.equal(onClose(p, 140, 0), null);
  assert.equal(p.ex.stop, 128);
  assert.equal(onClose(p, 129, 0), null, 'above the floor');
  assert.equal(p.ex.stop, 128, 'the floor never falls');
  assert.deepEqual(onClose(p, 127, 0), { reason: 'Trail 70%', px: 127 });
});

test('runner: break-even stop exits at the close that breaks entry', () => {
  const p = runner();
  onClose(p, 125, 0);
  assert.deepEqual(onClose(p, 99.5, 0), { reason: 'Break-even stop', px: 99.5 });
});

test('runner: below +20% nothing is armed; the idea exit stays in charge', () => {
  const p = runner();
  for (const c of [115, 90, 119]) assert.equal(onClose(p, c, 0), null);
  assert.equal(p.ex.stop, null);
});

test('shadow trails record their own exits; the idea exit settles the rest', () => {
  const p = leg({ kind: 'engine' });
  onClose(p, 140, 1, 5);           // trail floor 128, ATR floor 140 − 2×5 = 130
  onClose(p, 129, 2, 5);           // ATR trail exits at 129
  assert.deepEqual(p.shadows.atr.exit, { px: 129, ts: 2, reason: '2×ATR trail' });
  assert.equal(p.shadows.trail.exit, null);
  assert.ok(shadowsOpen(p));
  settleShadows(p, 150, 3, 'EOD 15:20');
  assert.deepEqual(p.shadows.engine, { px: 150, ts: 3, reason: 'EOD 15:20' });
  assert.deepEqual(p.shadows.trail.exit, { px: 150, ts: 3, reason: 'EOD 15:20' });
  assert.equal(p.shadows.atr.exit.px, 129, 'an earlier shadow exit is kept');
  assert.ok(!shadowsOpen(p));
  p.exitPx = 140;
  assert.deepEqual(compare([p]), { legs: 1, pending: 0, actual: 1200, engine: 1500, trail: 1500, atr: 870 });
});

test('atr3 averages the true range of completed 3-minute bars of the session', () => {
  const t0 = Date.parse('2026-12-24T03:45:00Z') / 1000; // 09:15 IST
  const bars = Array.from({ length: 30 }, (_, i) => ({ time: t0 + i * 60, open: 100, high: 104, low: 98, close: 100, volume: 1 }));
  assert.equal(atr3(bars, (t0 + 30 * 60) * 1000), 6);
  assert.equal(atr3(bars.slice(0, 9), (t0 + 9 * 60) * 1000), null, 'needs 5 completed bars');
});

test('paper trader: a 2-lot straddle trade takes the target on lot A and trails lot B', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-'));
  let tick; const hub = { listen: f => tick = f, ltp: () => null, broadcast() {}, watch() {} };
  const paper = createPaperTrader({ dataDir: dir, hub, marketOpen: () => true, log: () => {}, timers: false });
  const T = paper.testing;
  T.enter('BANKNIFTY', { key: 'straddle', name: 'Straddle VWAP' },
    { id: 'straddle|sig|63400 CE', signal: 'sig', option: '63400 CE', securityId: 7, type: 'CE', strike: 63400, entry: 100, exit: 100 },
    { expiry: '2026-12-29', lot: 30 });
  let s = paper.snapshot();
  assert.equal(s.positions.length, 2);
  const [A, B] = s.positions;
  assert.deepEqual([A.leg, A.qty, B.leg, B.qty], ['A', 30, 'B', 30]);
  const m0 = Math.floor(Date.now() / 60e3) * 60e3;
  const close = (px, k) => { tick({ seg: 'NSE_FNO', id: 7, ltp: px }); T.rollMinutes(m0 + k * 60e3); };
  close(122, 1);                    // +22% close → lot B stop to entry
  tick({ seg: 'NSE_FNO', id: 7, ltp: 131 }); // lot A target on the tick
  s = paper.snapshot();
  assert.deepEqual(s.positions.map(p => [p.leg, p.exitPx ?? null, p.reason ?? null]), [['A', 131, 'Target +30%'], ['B', null, null]]);
  close(140, 2);                    // trail armed at 128
  close(127, 3);                    // close below the floor → lot B out
  s = paper.snapshot();
  assert.deepEqual([s.positions[1].exitPx, s.positions[1].reason], [127, 'Trail 70%']);
  assert.equal(s.positions[1].pnl, 810);
  // the idea's own exit later settles the "engine only" shadow for both legs
  tick({ seg: 'NSE_FNO', id: 7, ltp: 150 });
  T.ideaExit(s.positions[0].sig, 'Leg closed below VWAP');
  s = paper.snapshot();
  assert.ok(s.positions.every(p => p.shadows.engine?.px === 150));
  assert.equal(s.plan.actual, 930 + 810);
  assert.equal(s.plan.engine, 1500 * 2);
  fs.rmSync(dir, { recursive: true, force: true });
});
