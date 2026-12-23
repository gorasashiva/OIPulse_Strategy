// Exit plan for the VWAP-exit ideas (Straddle, 5 Dots, Confluence), chosen from the 17–23 Dec replay:
//  • 2+ lots: the trade is split into lot A and lot B
//      lot A — books at entry +30% (first live tick at or above the target, like a resting limit sell)
//      lot B — "runner": stop moves to entry once the premium has been +20%; from +30% it trails at
//              entry + 70% of the best gain. Checked on 1-minute closes, as in the replay, so a wick
//              does not stop it out.
//  • 1 lot: the single position is a runner.
//  • every leg keeps the idea's own exit (VWAP rule, signal withdrawn, 15:20) as the backstop.
// Shadow exits are recorded per leg for comparison only: the engine rule alone, the plain
// +30%/70% trail, and +30% then 2 × ATR(14) of the option's 3-minute bars.
import { resample, istDay } from '../src/indicators.js';

export const DEFAULT_PLAN = {
  enabled: true, ideas: ['straddle', 'fiveDots', 'confluence'],
  targetPct: 30, bePct: 20, trailOnPct: 30, keep: 0.7, atrMult: 2,
};

export const planFor = (cfg, ideaKey) => cfg.exitPlan?.enabled && cfg.exitPlan.ideas.includes(ideaKey) ? cfg.exitPlan : null;

/** Split a trade into legs: [{ leg, lots, rules }] (leg null = a single, unsplit position). */
export function legs(plan, lots, baseRules) {
  if (!plan) return [{ leg: null, lots, rules: baseRules }];
  const runner = { kind: 'runner', bePct: plan.bePct, trailOnPct: plan.trailOnPct, keep: plan.keep };
  if (lots < 2) return [{ leg: null, lots, rules: runner }];
  const a = Math.floor(lots / 2);
  return [{ leg: 'A', lots: a, rules: { kind: 'target', targetPct: plan.targetPct } }, { leg: 'B', lots: lots - a, rules: runner }];
}

/** Fresh tracking state for a leg (saved in the book). */
export function initLeg(p, plan) {
  p.ex = { peak: p.entryPx, stop: null, stopKind: null, target: p.rules.kind === 'target' ? round(p.entryPx * (1 + p.rules.targetPct / 100)) : null };
  p.shadows = {
    engine: null,
    trail: { peak: p.entryPx, floor: null, exit: null },
    atr: { peak: p.entryPx, floor: null, exit: null, mult: plan.atrMult },
  };
}

/** Live tick: only lot A's target acts on ticks. Returns an exit { reason, px } or null. */
export function onTick(p, ltp) {
  if (p.rules.kind === 'target' && ltp >= p.ex.target) return { reason: `Target +${p.rules.targetPct}%`, px: ltp };
  return null;
}

/** A completed 1-minute close for this leg: runner stops, then the shadow trails. Returns an exit or null. */
export function onClose(p, close, ts, atr3) {
  let out = null;
  if (!p.exitTs && p.rules.kind === 'runner') {
    const e = p.entryPx, ex = p.ex, r = p.rules;
    if (ex.stop != null && close <= ex.stop) out = { reason: ex.stopKind, px: close };
    else {
      ex.peak = Math.max(ex.peak, close);
      const gain = (ex.peak - e) / e * 100;
      if (gain >= r.bePct && (ex.stop == null || ex.stop < e)) { ex.stop = e; ex.stopKind = 'Break-even stop'; }
      if (gain >= r.trailOnPct) { const f = round(e + r.keep * (ex.peak - e)); if (f > (ex.stop ?? -Infinity)) { ex.stop = f; ex.stopKind = `Trail ${Math.round(r.keep * 100)}%`; } }
    }
  }
  shadowStep(p, close, ts, atr3);
  return out;
}

function shadowStep(p, close, ts, atr3) {
  const s = p.shadows; if (!s) return;
  const e = p.entryPx;
  const t = s.trail;
  if (!t.exit) {
    if (t.floor != null && close <= t.floor) t.exit = { px: close, ts, reason: 'Trail 70%' };
    else { t.peak = Math.max(t.peak, close); if ((t.peak - e) / e * 100 >= 30) t.floor = round(e + 0.7 * (t.peak - e)); }
  }
  const a = s.atr;
  if (!a.exit) {
    if (a.floor != null && close <= a.floor) a.exit = { px: close, ts, reason: `${a.mult}×ATR trail` };
    else {
      a.peak = Math.max(a.peak, close);
      if ((a.peak - e) / e * 100 >= 30 && atr3 > 0) a.floor = Math.max(a.floor ?? -Infinity, round(a.peak - a.mult * atr3));
    }
  }
}

/** The idea's own exit (or square-off / withdrawal) happened at px: settle every unsettled shadow. */
export function settleShadows(p, px, ts, reason) {
  const s = p.shadows; if (!s) return;
  if (!s.engine) s.engine = { px, ts, reason };
  for (const k of ['trail', 'atr']) if (!s[k].exit) s[k].exit = { px, ts, reason };
}
export const shadowsOpen = p => !!p.shadows && !p.shadows.engine;

/** ATR(14) of the option's completed 3-minute bars for the current session. */
export function atr3(bars1, now = Date.now()) {
  if (!bars1?.length) return null;
  const day = istDay(bars1.at(-1).time);
  const b = resample(bars1.filter(k => istDay(k.time) === day), 3).filter(k => (k.time + 180) * 1000 <= now);
  if (b.length < 5) return null;
  const tr = b.map((k, i) => i ? Math.max(k.high - k.low, Math.abs(k.high - b[i - 1].close), Math.abs(k.low - b[i - 1].close)) : k.high - k.low).slice(-14);
  return round(tr.reduce((a, v) => a + v, 0) / tr.length);
}

/** Day comparison over plan legs: actual vs each shadow (₹, gross). Unsettled legs are marked at their LTP. */
export function compare(positions) {
  const out = { legs: 0, pending: 0, actual: 0, engine: 0, trail: 0, atr: 0 };
  for (const p of positions) {
    if (!p.shadows) continue;
    const mark = p.exitPx ?? p.ltp ?? p.entryPx, cur = p.mc?.last ?? p.ltp ?? mark, v = px => Math.round((px - p.entryPx) * p.qty);
    out.legs++; if (shadowsOpen(p)) out.pending++;
    out.actual += v(mark);
    out.engine += v(p.shadows.engine?.px ?? cur);
    out.trail += v(p.shadows.trail.exit?.px ?? cur);
    out.atr += v(p.shadows.atr.exit?.px ?? cur);
  }
  return out;
}

const round = v => Math.round(v * 100) / 100;
