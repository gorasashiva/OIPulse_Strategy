// Live PAPER trader for the program's option-buying ideas. No real orders are placed.
// Runs on the server during market hours (no browser needed):
//  • every CYCLE seconds it runs the ideas engine on live data; a NEW signal (≤ 4 min old) is taken
//    at the live option LTP at that moment (from the Dhan WebSocket feed) and locked into the book
//  • exits are managed tick-by-tick where the rule is price-based (futures SL/target, premium SL/target),
//    otherwise when the engine reports the idea's exit condition; everything is squared off at 15:20
//  • the book is saved to data/paper-<date>.json and streamed to browsers over /ws ('paper', 'paperEvent')
import { optionStudy, studies, start, mark, portfolio, report } from './protection.js';
import fs from 'node:fs';
import path from 'node:path';
import { runOptionIdeas, IDEAS } from '../src/optionIdeas.js';
import { DEFAULT_PLAN, planFor, legs, initLeg, onTick, onClose, settleShadows, shadowsOpen, atr3, compare } from './exitPlan.js';

const CYCLE = 20e3;
const FRESH = 240;            // seconds: only take signals detected within 4 min of their entry candle
const LAST_ENTRY = 15 * 60 + 10, SQUARE_OFF = 15 * 60 + 20;
const DEFAULT_CFG = {
  enabled: true, unds: ['BANKNIFTY', 'NIFTY'], lots: 2, maxDailyLoss: 10000,
  ideas: { straddle: true, fiveDots: true, confluence: true, chart: true, chartCal: false, openHigh: true },
  exitPlan: DEFAULT_PLAN,
};

export function createPaperTrader({ dataDir, hub, marketOpen, isDemo=()=>false, getInputs, log = console.log, timers = true }) {
  const cfgFile = path.join(dataDir, 'paper-config.json');
  let cfg = { ...DEFAULT_CFG, ...readJson(cfgFile, {}) };
  cfg.ideas = { ...DEFAULT_CFG.ideas, ...cfg.ideas };
  cfg.exitPlan = { ...DEFAULT_PLAN, ...cfg.exitPlan };
  const istNow = () => new Date(Date.now() + 19800e3);
  const today = () => istNow().toISOString().slice(0, 10);
  const hmNow = () => { const d = istNow(); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
  const bookFile = d => path.join(dataDir, `paper-${d}.json`);
  let book = loadBook(today());
  const state = { lastRun: null, running: false, errors: {}, futIds: {} };
  const missing = new Map(); // position id -> consecutive engine runs without its signal

  function loadBook(d) { return { date: d, positions: [], events: [], ...readJson(bookFile(d), {}) }; }
  function reviewed(b) {
    const sampled=readJson(path.join(dataDir,'observed-'+b.date+'.json'),null);
    if (!sampled || sampled.date!==b.date) return b;
    const byId=new Map(sampled.positions.map(p=>[p.id,p]));
    return {...b,protection:b.protection??sampled.protection,positions:b.positions.map(p=>{
      const saved=byId.get(p.id);
      return p.protection || !saved?.protection || saved.exitTs!==p.exitTs ? p : {...p,protection:saved.protection};
    })};
  }
  function ensureDay() { if (book.date !== today()) { if (saveT) save(); book = loadBook(today()); missing.clear(); contexts.clear(); } }
  const contexts = new Map();
  for (const p of book.positions) if (!p.exitTs && p.protection) p.protection.partial=true;
  let saveT = null;
  function save(immediate=true) {
    if (saveT && !immediate) return;
    clearTimeout(saveT);
    const current=book;
    function flush() {
      saveT=null;
      const file=bookFile(current.date);
      try {
        fs.writeFileSync(file+'.tmp',JSON.stringify(current,null,1));
        fs.renameSync(file+'.tmp',file);
        delete state.errors.storage;
      } catch(e) { state.errors.storage=e.message; log('[paper] storage',e.message); }
    }
    if (immediate) flush(); else saveT=setTimeout(flush,3000);
  }

  const ideaName = k => IDEAS.find(d => d.key === k)?.name || k;
  const openPos = () => book.positions.filter(p => !p.exitTs);
  const optLtp = p => hub.ltp('NSE_FNO', p.securityId);
  const pnlOf = p => Math.round(((p.exitPx ?? p.ltp ?? p.entryPx) - p.entryPx) * p.qty);
  function totals() {
    const ps = book.positions, closed = ps.filter(p => p.exitTs);
    const realized = closed.reduce((a, p) => a + pnlOf(p), 0), unreal = openPos().reduce((a, p) => a + pnlOf(p), 0);
    return { realized, unrealized: unreal, net: realized + unreal, trades: ps.length, open: ps.length - closed.length, wins: closed.filter(p => pnlOf(p) > 0).length, losses: closed.filter(p => pnlOf(p) <= 0).length };
  }
  const lossHit = () => cfg.maxDailyLoss > 0 && totals().net <= -cfg.maxDailyLoss;

  function event(kind, p, extra = {}) {
    const ev = { ts: Date.now(), kind, id: p.id, leg: p.leg ?? null, und: p.und, idea: p.idea, ideaName: p.ideaName, option: p.option, type: p.type, strike: p.strike,
      px: kind === 'entry' ? p.entryPx : p.exitPx, pnl: kind === 'exit' ? pnlOf(p) : null, reason: p.reason ?? null, signal: p.signal, ...extra };
    book.events.push(ev);
    hub.broadcast({ t: 'paperEvent', ev });
    log(`[paper] ${kind.toUpperCase()} ${p.und} ${p.option} @ ${ev.px}${kind === 'exit' ? ` (${p.reason}, ₹${ev.pnl})` : ''} — ${p.ideaName}`);
  }

  // A trade is one position, or two linked legs (lot A / lot B) under the exit plan. Legs share `sig`
  // (the signal identity); the idea's own exit, withdrawal and square-off apply to every leg.
  const sigOf = p => p.sig ?? p.id;
  const minute = ms => Math.floor(ms / 60e3);
  function enter(und, idea, t, r) {
    const live = hub.ltp('NSE_FNO', t.securityId);
    const px = live && Date.now() / 1000 - live.ts < 60 ? live.ltp : t.exit; // t.exit = last option close for an open trade
    const sig = `${book.date}|${und}|${t.id}`, plan = planFor(cfg, idea.key), now = Date.now();
    const baseRules = idea.key === 'chart' || idea.key === 'chartCal' ? { kind: 'futures', futId: state.futIds[und], dir: t.type === 'CE' ? 1 : -1, sl: t.futSL, target: t.futTarget }
      : idea.key === 'openHigh' ? { kind: 'premium', sl: t.sl, target: t.target } : { kind: 'engine' };
    for (const L of legs(plan, Math.max(1, cfg.lots | 0), baseRules)) {
      const p = {
        id: L.leg ? `${sig}|${L.leg}` : sig, sig, leg: L.leg, und, idea: idea.key, ideaName: idea.name, signal: t.signal, option: t.option, securityId: t.securityId,
        type: t.type, strike: t.strike, expiry: r.expiry, lot: r.lot, lots: L.lots, qty: r.lot * L.lots,
        entryTs: now, entryPx: round(px), signalPx: t.entry, priceSource: live ? 'live tick' : '1-min close', ltp: round(px),
        rules: L.rules, mc: { m: minute(now), last: round(px) },
      };
      if (plan) initLeg(p, plan);
      start(p);
      p.protection.demo=isDemo();
      book.positions.push(p);
      event('entry', p);
    }
    portfolio(book);
    hub.watch([{ seg: 'NSE_FNO', id: t.securityId, code: 17 }]);
    save();
  }
  // legs that still need prices: open ones, and closed ones whose shadow exits are not settled yet
  const tracked = () => book.positions.filter(p => !p.exitTs || shadowsOpen(p));
  const curPx = p => optLtp(p)?.ltp ?? p.mc?.last ?? p.ltp ?? p.entryPx;
  // the idea's own exit (or withdrawal / square-off): close open legs, settle every leg's shadows
  function ideaExit(ps, reason, fallbackPx) {
    for (const p of ps) {
      const px = optLtp(p)?.ltp ?? fallbackPx ?? curPx(p);
      if (!p.exitTs) exit(p, reason, px);
      if (shadowsOpen(p)) { settleShadows(p, p.exitTs && p.reason === reason ? p.exitPx : px, Date.now(), reason); save(false); }
    }
  }
  // 1-minute closes: the runner's stops and the shadow trails act on completed minutes, as in the replay
  function rollMinutes(now = Date.now()) {
    const m = minute(now);
    for (const p of tracked()) {
      if (!p.mc || !p.shadows || m <= p.mc.m) continue;
      p.mc.m = m;
      const x = onClose(p, p.mc.last, now, p.atr3);
      if (x && !p.exitTs) exit(p, x.reason, x.px);
      save(false);
    }
  }

  function exit(p, reason, px) {
    if (p.exitTs) return;
    const live = optLtp(p);
    p.exitPx = round(px ?? live?.ltp ?? p.ltp ?? p.entryPx);
    p.exitTs = Date.now(); p.reason = reason; p.ltp = p.exitPx;
    mark(p,p.exitPx,null,p.exitTs,true);
    if (isDemo()) p.protection.demo=true;
    portfolio(book);
    event('exit', p);
    save();
  }

  // tick-level management of open positions
  hub.listen(tk => {
    if (!(tk.ltp > 0) || tk.seg !== 'NSE_FNO') return;
    ensureDay();
    for (const p of tracked()) if (p.securityId === tk.id && p.mc) {
      p.mc.last = tk.ltp;
      if (!p.exitTs && p.ex) { const x = onTick(p, tk.ltp); if (x) exit(p, x.reason, x.px); }
    }
    const active=openPos();
    const matching=active.filter(p=>p.securityId===tk.id);
    if (matching.length) {
      const now=Date.now();
      let trigger=false;
      for (const p of matching) {
        p.ltp=tk.ltp;
        const before=p.protection?.shadow;
        mark(p,tk.ltp,contexts.get(p.und)?.[p.securityId] ?? contexts.get(p.und)?.[p.type],now);
        if (isDemo()) p.protection.demo=true;
        if (!before && p.protection.shadow) trigger=true;
      }
      portfolio(book,now);
      save(trigger);
    }
    for (const p of active) {
      if (tk.id === p.securityId) {
        if (p.rules.kind === 'premium') {
          if (tk.ltp <= p.rules.sl) exit(p, 'Premium SL', tk.ltp);
          else if (tk.ltp >= p.rules.target) exit(p, 'Target', tk.ltp);
        }
      } else if (p.rules.kind === 'futures' && tk.id === p.rules.futId) {
        const { dir, sl, target } = p.rules;
        if (dir > 0 ? tk.ltp <= sl : tk.ltp >= sl) exit(p, 'Futures SL');
        else if (dir > 0 ? tk.ltp >= target : tk.ltp <= target) exit(p, 'Futures target');
      }
    }
  });

  async function cycle() {
    ensureDay();
    const hm = hmNow();
    if (!marketOpen()) return;
    rollMinutes();
    if (hm >= SQUARE_OFF) { if (tracked().length) ideaExit(tracked(), 'EOD 15:20'); return; }
    if (state.running) return;
    state.running = true;
    try {
      for (const und of cfg.enabled ? cfg.unds : [...new Set(openPos().map(p => p.und))]) {
        try {
          const inp = await getInputs(und);
          state.futIds[und] = inp.futId;
          try { contexts.set(und,studies(inp.fut1)); }
          catch(e) { contexts.delete(und); log('[protection]',e.message); }
          hub.watch([{ seg: 'NSE_FNO', id: inp.futId, code: 21 }, ...tracked().filter(p => p.und === und).map(p => ({ seg: 'NSE_FNO', id: p.securityId, code: 17 }))]);
          const options=new Map();
          const r = await runOptionIdeas({ ...inp, und, live: true, getOpt:async id=>{
            const bars=await inp.getOpt(id);
            options.set(String(id),bars);
            return bars;
          } });
          try {
            const context=contexts.get(und);
            if (context) for (const strike of inp.chain.strikes) {
              for (const type of ['CE','PE']) {
                const id=strike[type.toLowerCase()]?.securityId;
                const other=strike[type==='CE'?'pe':'ce']?.securityId;
                if (options.has(String(id))) context[id]=optionStudy(context[type],options.get(String(id)),options.get(String(other)));
              }
            }
          } catch(e) { log('[protection] option context',e.message); }
          // option ATR(14) on 3-minute bars, for the 2×ATR shadow trail
          for (const p of tracked().filter(x => x.und === und && x.shadows)) {
            const bars = options.get(String(p.securityId)); if (bars) p.atr3 = atr3(bars);
          }
          const now = Date.now() / 1000, seenIds = new Set();
          for (const idea of r.ideas) {
            for (const t of idea.trades) {
              const id = `${book.date}|${und}|${t.id}`; seenIds.add(id);
              const mine = book.positions.filter(x => sigOf(x) === id);
              if (mine.length) {
                for (const p of mine) if (!p.exitTs && t.why === 'Open' && !optLtp(p)) { p.ltp = t.exit; if (p.mc) p.mc.last = t.exit; } // no ticks: mark to the 1-min close
                // engine exit: closes open legs (price rules normally fire earlier on ticks) and settles shadows
                if (t.why !== 'Open') { const due = mine.filter(p => !p.exitTs || shadowsOpen(p)); if (due.length) ideaExit(due, t.why, t.exit); }
                continue;
              }
              const fresh = t.why === 'Open' && now - t.entryTs <= FRESH;
              if (fresh && cfg.enabled && cfg.ideas[idea.key] && hm < LAST_ENTRY && !lossHit()) enter(und, idea, t, r);
            }
          }
          // a signal that vanished on recompute (data revision) for 3 runs → close it
          const live = tracked().filter(x => x.und === und);
          for (const sig of new Set(live.map(sigOf))) {
            if (seenIds.has(sig)) { missing.delete(sig); continue; }
            const n = (missing.get(sig) || 0) + 1; missing.set(sig, n);
            if (n >= 3) { missing.delete(sig); ideaExit(live.filter(p => sigOf(p) === sig), 'Signal withdrawn'); }
          }
          delete state.errors[und];
        } catch (e) { state.errors[und] = e.message; log('[paper]', und, e.message); }
      }
      state.lastRun = Date.now();
    } finally { state.running = false; }
  }
  if (timers) {
    setInterval(() => cycle().catch(e => log('[paper] cycle', e.message)), CYCLE);
    setTimeout(() => cycle().catch(() => {}), 3000);
    // live mark-to-market to browsers once a second
    setInterval(() => { ensureDay(); if (marketOpen()) rollMinutes(); hub.broadcast({ t: 'paper', ...snapshot(false) }); }, 1000);
  }

  function snapshot(withEvents = true) {
    for (const p of openPos()) { const l = optLtp(p); if (l) p.ltp = l.ltp; }
    const hm = hmNow();
    const phase = !marketOpen() ? (hm < 555 ? 'pre-open' : 'closed') : !cfg.enabled ? 'paused' : lossHit() ? 'loss limit hit — no new trades' : hm >= LAST_ENTRY ? 'no new entries after 15:10' : 'running';
    return {
      guardVersion:1, date: book.date, protection:book.protection, cfg, phase, lastRun: state.lastRun, errors: state.errors,
      positions: book.positions.map(p => ({ ...p, pnl: pnlOf(p) })), totals: totals(), plan: compare(book.positions),
      ...(withEvents ? { events: book.events.slice(-100) } : {}),
    };
  }

  return {
    cycle, // exposed for the replay test
    testing: { enter, rollMinutes, ideaExit: (sig, reason, px) => ideaExit(book.positions.filter(p => sigOf(p) === sig), reason, px) },
    snapshot,
    day(d) { if (d === book.date) return snapshot(); const b = reviewed(loadBook(d)); return { guardVersion:1, date: d, protection:b.protection, cfg, phase: 'history', positions: b.positions.map(p => ({ ...p, pnl: pnlOf(p) })), events: b.events, totals: null, plan: compare(b.positions) }; },
    days() { try { return fs.readdirSync(dataDir).map(f => /^paper-(\d{4}-\d{2}-\d{2})\.json$/.exec(f)?.[1]).filter(Boolean).sort().reverse(); } catch { return []; } },
    comparison(cost) {
      const dates=new Set([book.date,...this.days()]);
      return report(Array.from(dates,d=>reviewed(d===book.date?book:loadBook(d))),cost);
    },
    configure(patch = {}) {
      if (typeof patch.enabled === 'boolean') cfg.enabled = patch.enabled;
      if (Array.isArray(patch.unds)) cfg.unds = patch.unds.filter(u => ['NIFTY', 'BANKNIFTY', 'FINNIFTY'].includes(u));
      if (+patch.lots >= 1) cfg.lots = Math.min(50, Math.floor(+patch.lots));
      if (patch.maxDailyLoss != null && +patch.maxDailyLoss >= 0) cfg.maxDailyLoss = +patch.maxDailyLoss;
      if (patch.ideas && typeof patch.ideas === 'object') for (const k of Object.keys(cfg.ideas)) if (typeof patch.ideas[k] === 'boolean') cfg.ideas[k] = patch.ideas[k];
      const xp = patch.exitPlan;
      if (xp && typeof xp === 'object') {
        if (typeof xp.enabled === 'boolean') cfg.exitPlan.enabled = xp.enabled;
        for (const [k, lo, hi] of [['targetPct', 5, 200], ['bePct', 1, 200], ['trailOnPct', 5, 200], ['keep', 0.1, 0.95], ['atrMult', 0.5, 10]])
          if (xp[k] != null && +xp[k] >= lo && +xp[k] <= hi) cfg.exitPlan[k] = +xp[k];
      }
      fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 1));
      return snapshot();
    },
    exitNow(id) { const p = openPos().find(x => x.id === id); if (!p) throw Object.assign(new Error('No open position ' + id), { status: 404 }); exit(p, 'Manual exit'); return snapshot(); },
  };
}

function readJson(f, d) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } }
const round = v => Math.round(v * 100) / 100;
