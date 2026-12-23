import './styles.css';
import { resample, computeAll, vwap as vwapOf, rsi as rsiOf, istDay, istHM, IST } from './indicators.js';
import {
  QUAD, futQuadrant, rsiZone, fiveDots, twoCandleChecks, goldenChecks, scanSignals, findGaps, dayGap, srZones,
  trendingOI, trendingChecks, atmOf, optionSide, ivRead, vixRead, openHigh, expiryRead, heroZero, btst,
  straddleRead, classifyMover, bias, quadrant, fmtK,
} from './strategies.js';
import { createPriceChart, updatePriceChart, tickPriceChart, createLineChart, setLineData, themeChart } from './chart.js';
import { connectLive, applyTick, mergeCandles } from './live.js';
import { PLAYBOOK } from './playbook.js';
import { createIdeas } from './ideas.js';

// ================================================================== settings & storage
const UNDS = ['NIFTY', 'BANKNIFTY', 'FINNIFTY'];
const DEFAULTS = {
  name: '', und: 'BANKNIFTY', tf: 3, refreshSec: 30, theme: 'dark',
  rr: 2, goldenWindow: 3, rsiUpper: 75, trendInterval: 10, trendN: 7, chainN: 8, srTolPct: 0.35,
  rsiLen: 14, stLen: 10, stFactor: 2, vwmaLen: 20, sarStart: 0.02, sarInc: 0.02, sarMax: 0.2,
  perUnd: {
    NIFTY: { volTh: 125000, gapMinPts: 5, hzMin: 5, hzMax: 25 },
    BANKNIFTY: { volTh: 50000, gapMinPts: 12, hzMin: 20, hzMax: 50 },
    FINNIFTY: { volTh: 20000, gapMinPts: 5, hzMin: 5, hzMax: 25 },
  },
  studies: { twoCandle: true, golden: true, gap: true },
  capital: 200000, riskPct: 1, dailyLossPct: 3,
};
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const deepMerge = (a, b) => { const o = { ...a }; for (const k in b) o[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) ? deepMerge(a[k] || {}, b[k]) : b[k]; return o; };
let S = deepMerge(DEFAULTS, load('md.settings', {}));
const saveSettings = () => save('md.settings', S);

/** Strategy parameters for the current underlying / timeframe. */
function params() {
  const u = S.perUnd[st.und];
  const tfScale = st.tf <= 1 ? 1 / 3 : st.tf >= 15 ? 3 : 1; // thresholds were defined on 3/5-min bars
  return { ...S, ...u, volTh: Math.round(u.volTh * tfScale) };
}

// ================================================================== state
const st = {
  und: S.und, tf: S.tf, expiry: null, meta: null, status: null,
  c1: [], vix1: [], daily: [], chain: null, trend: null, ohlc: null, straddle: null, movers: null,
  errors: {}, tab: 'dash', loading: false, lastFit: '',
};
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtT = t => { const d = new Date((t + IST) * 1000); return d.toISOString().slice(11, 16); };
const num = (v, dp = 1) => v == null || isNaN(v) ? '—' : (+v).toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp });
const pct = (v, dp = 2) => v == null || isNaN(v) ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(dp)}%`;
const sgn = v => v > 0 ? 'bull' : v < 0 ? 'bear' : 'neutral';
const nowHM = () => st.status?.mode === 'demo' && st.c1.length ? istHM(st.c1.at(-1).time) : istHM(Math.floor(Date.now() / 1000));
const todayIST = () => new Date(Date.now() + IST * 1000).toISOString().slice(0, 10);

async function api(path, opts) {
  const r = await fetch(path, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}

// ================================================================== option ideas pane (+ sound alerts)
const ltpOf = id => { for (const s of st.chain?.strikes || []) for (const k of ['ce', 'pe']) if (s[k]?.securityId === id && s[k].ltp > 0) return s[k].ltp; return null; };
const ideas = createIdeas({
  api, esc, num, sgn,
  ctx: () => ({ und: st.und, expiry: st.expiry, perUnd: S.perUnd, tab: st.tab, marketOpen: !!st.status?.marketOpen, getLtp: ltpOf }),
});

// ================================================================== data loading
let dailyAt = 0, cuesAt = 0;
let pendingLoad = null;
async function loadAll({ und = false } = {}) {
  if (st.loading) { pendingLoad = { und: und || pendingLoad?.und }; return; }
  st.loading = true;
  $('refreshBtn').disabled = true;
  const err = {};
  const grab = async (key, fn) => { try { await fn(); } catch (e) { err[key] = e.message; } };
  try {
    await grab('status', async () => { st.status = await api('/api/status'); });
    if (und || !st.meta) {
      await grab('meta', async () => {
        st.meta = await api(`/api/meta?und=${st.und}`);
        if (!st.meta.expiries.includes(st.expiry)) st.expiry = st.meta.expiries[0];
        $('expSel').innerHTML = st.meta.expiries.map(e => `<option ${e === st.expiry ? 'selected' : ''}>${e}</option>`).join('');
      });
    }
    const q = `und=${st.und}&expiry=${st.expiry || ''}`;
    const jobs = [
      grab('candles', async () => { const r = (await api(`/api/candles?und=${st.und}&kind=fut&days=5`)).candles; st.c1 = und ? r : mergeCandles(r, st.c1); }),
      grab('vix', async () => { const r = (await api(`/api/candles?und=${st.und}&kind=vix&days=5`)).candles; st.vix1 = mergeCandles(r, st.vix1); }),
      grab('chain', async () => { st.chain = await api(`/api/chain?${q}`); }),
    ];
    if (Date.now() - cuesAt > 2 * 60e3) jobs.push(grab('globalCues', async () => { st.cues = await api('/api/global-cues'); cuesAt = Date.now(); }));
    if (und || Date.now() - dailyAt > 10 * 60e3) jobs.push(grab('daily', async () => { st.daily = (await api(`/api/daily?und=${st.und}&days=120`)).candles; dailyAt = Date.now(); }));
    await Promise.all(jobs);
    await Promise.all([
      grab('trend', async () => { st.trend = await api(`/api/trending?${q}`); }),
      grab('ohlc', async () => {
        const atm = atmOf(st.chain); if (atm == null) return;
        const ai = st.chain.strikes.findIndex(x => x.strike === atm);
        const ids = st.chain.strikes.slice(Math.max(0, ai - 3), ai + 4).flatMap(x => [x.ce?.securityId, x.pe?.securityId]).filter(x => x != null);
        st.ohlc = await api(`/api/ohlc?${q}&ids=${ids.join(',')}`);
      }),
      st.tab === 'opt' ? grab('straddle', loadStraddle) : null,
    ]);
  } finally {
    st.errors = err;
    st.loading = false;
    $('refreshBtn').disabled = false;
    $('updated').textContent = 'Updated ' + new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    render();
    liveFeed?.subscribe();
    if (pendingLoad) { const p = pendingLoad; pendingLoad = null; loadAll(p); }
  }
}
async function loadStraddle() {
  const atm = atmOf(st.chain); if (atm == null) return;
  const s = st.chain.strikes.find(x => x.strike === atm);
  if (s?.ce?.securityId == null || s?.pe?.securityId == null) return;
  const j = await api(`/api/option-candles?und=${st.und}&expiry=${st.expiry}&ids=${s.ce.securityId},${s.pe.securityId}`);
  const keep = st.straddle?.strike === atm ? st.straddle : null;
  st.straddle = { strike: atm, ceId: s.ce.securityId, peId: s.pe.securityId, ce: mergeCandles(j.candles[s.ce.securityId] || [], keep?.ce), pe: mergeCandles(j.candles[s.pe.securityId] || [], keep?.pe) };
}

// ================================================================== derived analytics
function derive() {
  const p = params();
  const c = resample(st.c1, st.tf);
  if (!c.length) return null;
  const ind = computeAll(c, p);
  const i = c.length - 1, k = c[i];
  const c3 = st.tf === 3 ? c : resample(st.c1, 3);
  const rsi3 = st.tf === 3 ? ind.rsi[i] : rsiOf(c3, p.rsiLen).at(-1);
  const signals = scanSignals(c, ind, p);
  const gaps = findGaps(c, ind, p);
  const sr = st.daily.length ? srZones(st.daily.filter(d => istDay(d.time) < istDay(k.time)), k.close, p) : null;
  const dg = dayGap(st.c1);
  const day = istDay(k.time);
  const prevDay = st.c1.filter(x => istDay(x.time) < day);
  const prevClose = prevDay.at(-1)?.close, prevOi = prevDay.at(-1)?.oi;
  const dayQ = { q: quadrant(k.close - prevClose, k.oi - prevOi), oiPct: prevOi ? (k.oi - prevOi) / prevOi * 100 : 0 };
  const j1 = st.c1.length - 1;
  const q15 = futQuadrant(st.c1, j1, 15), q60 = futQuadrant(st.c1, j1, 60);
  const vixLast = st.vix1.at(-1)?.close;
  const vixPrev = st.vix1.filter(x => istDay(x.time) < istDay(st.vix1.at(-1)?.time ?? 0)).at(-1)?.close;
  const vixChg = vixPrev ? (vixLast - vixPrev) / vixPrev * 100 : 0;
  const mktChg = prevClose ? (k.close - prevClose) / prevClose * 100 : 0;
  const vx = vixRead(vixLast, vixChg, mktChg);
  const dots = fiveDots(c, ind, i);
  const step = st.chain?.strikes?.length > 1 ? st.chain.strikes[1].strike - st.chain.strikes[0].strike : 50;
  const tr = st.trend ? trendingOI(st.trend.snaps, st.trend.baseline, p.trendN, step) : null;
  const trc = tr ? trendingChecks(tr, rsi3, p) : null;
  const iv = st.chain ? ivRead(st.chain) : null;
  const r = ind.rsi[i];
  const parts = [
    dots && { name: '5 Dots', v: (dots.below - dots.above) / 4, w: 2, txt: dots.verdict },
    r != null && { name: 'RSI', v: r >= 50 && r <= 80 ? 1 : r <= 40 && r >= 20 ? -1 : 0, w: 1, txt: `${r.toFixed(1)} — ${rsiZone(r).zone}` },
    { name: 'Futures OI 60m', v: QUAD[q60.q].bias, w: 1.5, txt: QUAD[q60.q].name },
    { name: 'Futures OI 15m', v: QUAD[q15.q].bias, w: 1, txt: QUAD[q15.q].name },
    vx && { name: 'VIX', v: vx.combo.cls === 'bull' ? 1 : vx.combo.cls === 'bear' ? -1 : 0, w: 1, txt: vx.combo.txt },
    trc && { name: 'Trending OI', v: trc.dir, w: 1.5, txt: trc.dir > 0 ? 'Put OI change above Call OI change' : 'Call OI change above Put OI change' },
    st.cues?.bias && { name: 'Global cues', v: Math.max(-1, Math.min(1, st.cues.bias.score / 0.6)), w: 0.75, txt: `${st.cues.bias.label}${giftTxt()}` },
  ].filter(Boolean);
  return { p, c, ind, i, k, rsi3, signals, gaps, sr, dg, prevClose, dayQ, q15, q60, vixLast, vixChg, mktChg, vx, dots, tr, trc, iv, step, bias: bias(parts) };
}

// ================================================================== render helpers
const checksHTML = arr => `<ul class="checks">${arr.map(x => `<li class="${x.ok ? 'ok' : 'no'}"><span class="ic">${x.ok ? '✓' : '·'}</span><span>${esc(x.label)}</span>${x.detail != null ? `<span class="d">${esc(x.detail)}</span>` : ''}</li>`).join('')}</ul>`;
const card = (title, body, extra = '') => `<div class="card"><div class="card-h"><h3>${title}</h3>${extra}</div>${body}</div>`;
const verdict = (txt, cls) => `<div class="verdict ${cls}">${esc(txt)}</div>`;
const tag = (q) => `<span class="tag ${QUAD[q].cls}" title="${esc(QUAD[q].note)}">${QUAD[q].short}</span>`;
function bestDir(fn) {
  const L = fn(1), Sh = fn(-1);
  const sc = a => a.filter(x => x.ok).length;
  return sc(L) >= sc(Sh) ? { dir: 1, checks: L } : { dir: -1, checks: Sh };
}

// ================================================================== render: dashboard
let pc = null;
function renderDash(d) {
  if (!d) { $('kpis').innerHTML = '<div class="muted">No candle data yet.</div>'; return; }
  const { c, ind, i, k, p } = d;
  const fut = st.meta?.future;
  $('chartTitle').textContent = `${fut?.symbol || st.und + ' futures'} · ${st.tf}m`;
  const chg = d.prevClose ? k.close - d.prevClose : 0;
  const vw = ind.vwap[i];
  const pcr = st.chain ? expiryRead(st.chain, 10)?.pcr : null;
  $('kpis').innerHTML = [
    ['Futures', num(k.close), `<span class="${sgn(chg)}">${chg >= 0 ? '+' : ''}${num(chg)} (${pct(d.mktChg)})</span>`],
    ['VWAP', num(vw), vw ? `<span class="${sgn(k.close - vw)}">${k.close >= vw ? 'above' : 'below'} by ${num(Math.abs(k.close - vw))}</span>` : ''],
    [`RSI ${p.rsiLen} (${st.tf}m)`, ind.rsi[i]?.toFixed(1) ?? '—', `<span class="${rsiZone(ind.rsi[i]).cls}">${rsiZone(ind.rsi[i]).zone}</span>`],
    ['Futures OI (day)', `<span class="${QUAD[d.dayQ.q].cls}">${QUAD[d.dayQ.q].name}</span>`, `OI ${fmtK(k.oi)} (${pct(d.dayQ.oiPct)})`],
    ['India VIX', num(d.vixLast, 2), `<span class="${sgn(-d.vixChg)}">${pct(d.vixChg)}</span>`],
    ['Spot · PCR', st.chain ? num(st.chain.spot) : '—', pcr ? `PCR (±10) ${pcr.toFixed(2)}` : ''],
    ['Bias', `<span class="${d.bias.pct >= 15 ? 'bull' : d.bias.pct <= -15 ? 'bear' : 'neutral'}">${d.bias.label}</span>`, `score ${d.bias.pct}`],
  ].map(([k1, v, s], n) => `<div class="kpi"><div class="k">${k1}</div><div class="v" ${['id="kpiFut"', '', '', '', 'id="kpiVix"', 'id="kpiSpot"', ''][n]}>${v}</div><div class="s" ${n === 0 ? 'id="kpiFutChg"' : ''}>${s}</div></div>`).join('');

  if (!pc) pc = createPriceChart($('priceChart'), $('legend'));
  const fitKey = st.und + st.tf;
  updatePriceChart(pc, { c, ind, signals: d.signals, gaps: d.gaps, sr: d.sr, volTh: p.volTh, showGaps: $('tgGap').checked, showSR: $('tgSR').checked, fit: st.lastFit !== fitKey });
  st.lastFit = fitKey;

  // side column
  const b = d.bias;
  const w = Math.min(50, Math.abs(b.pct) / 2);
  const biasCard = card('Connect the dots — bias', `
    <div class="meter"><i style="left:${b.pct >= 0 ? 50 : 50 - w}%;width:${w}%;background:${b.pct >= 0 ? 'var(--up)' : 'var(--down)'}"></i></div>
    <div class="row" style="justify-content:space-between"><span class="small muted">Bearish</span><b class="${b.pct >= 15 ? 'bull' : b.pct <= -15 ? 'bear' : 'neutral'}">${b.label} (${b.pct})</b><span class="small muted">Bullish</span></div>
    <ul class="checks">${b.reasons.map(r => `<li class="${r.v > 0 ? 'ok' : 'no'}"><span class="ic ${sgn(r.v)}">${r.v > 0 ? '▲' : r.v < 0 ? '▼' : '•'}</span><span><b>${r.name}</b> — ${esc(r.txt)}</span></li>`).join('')}</ul>`);
  const dotsCard = d.dots ? card('5 Dots — soldiers vs price', `
    <ul class="checks">${d.dots.soldiers.map(s => `<li class="${s.pos === 'below' ? 'ok' : 'no'}"><span class="ic ${s.pos === 'below' ? 'bull' : 'bear'}">${s.pos === 'below' ? '▲' : '▼'}</span><span>${s.name} <span class="muted small">${s.role}</span></span><span class="d">${num(s.value)} · ${s.pos}</span></li>`).join('')}
      <li class="${k.volume >= p.volTh ? 'ok' : 'no'}"><span class="ic">${k.volume >= p.volTh ? '✓' : '·'}</span><span>Volume vs ${fmtK(p.volTh)}</span><span class="d">${fmtK(k.volume)}</span></li></ul>
    ${verdict(d.dots.verdict, d.dots.cls)}`) : '';
  const rz = rsiZone(ind.rsi[i]);
  const rsiCard = card('RSI territory', `<div class="kv"><span>RSI (${st.tf}m)</span><b>${ind.rsi[i]?.toFixed(1) ?? '—'}</b>${st.tf !== 3 ? `<span>RSI (3m)</span><b>${d.rsi3?.toFixed(1) ?? '—'}</b>` : ''}<span>Zone</span><b class="${rz.cls}">${rz.zone}</b></div>${verdict(rz.action, rz.cls)}`);
  const quadCard = card('Futures OI quadrant', `
    <table><tr><th class="l">Window</th><th>Price Δ</th><th>OI Δ</th><th class="c">Quadrant</th></tr>
    ${[['Last 15 min', d.q15], ['Last 60 min', d.q60], ['Since prev close', { ...d.dayQ, dp: k.close - d.prevClose, doi: k.oi - (st.c1.filter(x => istDay(x.time) < istDay(k.time)).at(-1)?.oi ?? k.oi) }]]
      .map(([n, q]) => `<tr><td class="l">${n}</td><td class="${sgn(q.dp)}">${num(q.dp)}</td><td class="${sgn(q.doi)}">${fmtK(q.doi)}</td><td class="c">${tag(q.q)}</td></tr>`).join('')}</table>
    <p class="small muted">Use the 60-min view for the intraday trend. Avoid buying into Long Unwinding.</p>`);
  const tc = bestDir(dir => twoCandleChecks(c, ind, i, p, dir));
  const gc = bestDir(dir => goldenChecks(c, ind, i, p, dir));
  const tcCard = card(`2 Candle Theory — ${tc.dir > 0 ? 'LONG' : 'SHORT'} checklist`, checksHTML(tc.checks) +
    (tc.checks.every(x => x.ok) ? verdict(`Setup complete — enter on the 3rd candle, SL ${num(tc.dir > 0 ? c[i - 1].low : c[i - 1].high)}`, tc.dir > 0 ? 'bull' : 'bear') : `<p class="small muted">${tc.checks.filter(x => x.ok).length}/${tc.checks.length} conditions on the last 2 candles</p>`));
  const gcCard = card(`Golden Crossover — ${gc.dir > 0 ? 'bullish' : 'bearish'} checklist`, checksHTML(gc.checks) +
    (gc.checks.every(x => x.ok) ? verdict(gc.dir > 0 ? 'Golden crossover — Buy CE / Sell PE' : 'Golden crossover — Buy PE / Sell CE', gc.dir > 0 ? 'bull' : 'bear') : ''));
  $('dashSide').innerHTML = biasCard + dotsCard + rsiCard + quadCard + tcCard + gcCard;

  // bottom row
  const sigs = d.signals.filter(s => istDay(s.time) === istDay(k.time)).slice(-12).reverse();
  const sigCard = card(`Signals today <span class="muted small">(${sigs.length})</span>`, sigs.length ? `<ul class="sig-list">${sigs.map(s => `<li><span class="muted">${fmtT(s.time)}</span><span class="tag ${s.dir > 0 ? 'bull' : 'bear'}">${s.kind}</span><span>${esc(s.text)}<br><span class="muted small">Entry ~${num(s.entry)} · SL ${num(s.sl)} · Tgt ${num(s.target)} (1:${p.rr})</span></span></li>`).join('')}</ul>` : '<p class="muted">No setups have fired today on this timeframe. Waiting is a position too.</p>');
  const today = d.gaps.filter(g => istDay(g.time) === istDay(k.time));
  const open = today.filter(g => g.filledAt == null);
  const gapCard = card('Gap theory', `
    ${d.dg ? `<div class="kv"><span>Day open vs prev close</span><b class="${sgn(d.dg.pts)}">${d.dg.pts >= 0 ? 'Gap up' : 'Gap down'} ${num(Math.abs(d.dg.pts))} (${pct(d.dg.pct)})</b><span>Day gap filled?</span><b>${d.dg.filled ? 'Yes' : 'Not yet'}</b><span>Prev day H / L</span><b>${num(d.dg.prevHigh)} / ${num(d.dg.prevLow)}</b></div>` : ''}
    <h4>${st.tf}m gaps today: ${today.length} · open ${open.length}</h4>
    <table><tr><th class="l">Time</th><th class="c">Type</th><th>Zone</th><th>Size</th><th class="c">Filled</th></tr>
    ${today.slice(-6).reverse().map(g => `<tr><td class="l">${fmtT(g.time)}</td><td class="c ${g.type === 'up' ? 'bull' : 'bear'}">${g.type}</td><td>${num(g.bottom)}–${num(g.top)}</td><td>${num(g.size)}</td><td class="c">${g.filledAt != null ? fmtT(d.c[g.filledAt].time) : '<span class="warn">open</span>'}</td></tr>`).join('') || '<tr><td colspan="5" class="l muted">No gaps</td></tr>'}</table>
    <p class="small muted">~90% of 3-min gaps fill within a few candles. Trade the fill in the trend direction.</p>`);
  const sr = d.sr;
  const srCard = card('Support & resistance (daily zones)', sr ? `
    <table><tr><th class="l">Zone</th><th>Range</th><th>Touches</th><th>Distance</th></tr>
    ${[...sr.resistance.slice().reverse(), ...sr.support].map(z => { const ref = z.kind === 'R' ? z.lo : z.hi; return `<tr><td class="l ${z.kind === 'R' ? 'bear' : 'bull'}">${z.kind === 'R' ? 'Resistance' : 'Support'}</td><td>${num(z.lo)}–${num(z.hi)}</td><td>${z.touches}</td><td>${num(ref - k.close)}</td></tr>`; }).join('')}</table>
    <p class="small muted">Short only after price retraces below resistance with Call OI building; long only after a pull-back above support with Put OI building.</p>` : '<p class="muted">Daily data not loaded.</p>');
  const vx = d.vx;
  const vixCard = card('India VIX', vx ? `<div class="kv"><span>VIX</span><b>${num(d.vixLast, 2)} <span class="${sgn(-d.vixChg)}">${pct(d.vixChg)}</span></b><span>Market</span><b class="${sgn(d.mktChg)}">${pct(d.mktChg)}</b></div>${verdict(vx.zone.txt, vx.zone.cls)}${verdict(vx.combo.txt, vx.combo.cls)}` : '<p class="muted">No VIX data</p>');
  $('dashBottom').innerHTML = sigCard + gapCard + srCard + vixCard;
}

// ================================================================== render: options
let trChart = null, strChart = null;
function renderOpt(d) {
  const ch = st.chain;
  if (!ch?.strikes?.length) { $('optCards').innerHTML = card('Option chain', '<p class="muted">Option chain not available.</p>'); return; }
  const p = params();
  // trending OI
  if (!trChart) trChart = createLineChart($('trendChart'), [{ color: '--series-1', title: 'CE', volume: true }, { color: '--series-2', title: 'PE', volume: true }], { baseline: true });
  const tr = d?.tr;
  if (tr?.series.length) {
    setLineData(trChart, [tr.series.map(x => ({ t: x.t, v: x.ceChg })), tr.series.map(x => ({ t: x.t, v: x.peChg }))], tr.events.map(e => ({ t: e.t, dir: e.dir, text: e.dir > 0 ? 'PE×CE' : 'CE×PE' })), true);
    $('trMeta').textContent = `strikes ${tr.strikes[0]}–${tr.strikes.at(-1)} · ${tr.series.length} snapshots${st.trend.baseline ? ' · change vs previous day OI' : ' · change since first snapshot'}`;
  } else {
    setLineData(trChart, [[], []]);
    $('trMeta').textContent = st.trend?.recording ? 'Recording… snapshots every minute while this page is open' : 'Market closed — Trending OI records live during market hours (data is kept for the day)';
  }
  const trc = d?.trc;
  $('trendChecks').innerHTML = trc ? `<h4>${trc.dir > 0 ? 'Long' : 'Short'} conditions</h4>${checksHTML(trc.checks)}
    ${verdict(trc.checks.every(x => x.ok) ? `${trc.dir > 0 ? 'Bullish' : 'Bearish'} crossover setup — ${trc.trade}` : `Leaning ${trc.dir > 0 ? 'bullish' : 'bearish'} — wait for all conditions`, trc.checks.every(x => x.ok) ? (trc.dir > 0 ? 'bull' : 'bear') : 'neutral')}
    ${trc.lastEvent ? `<p class="small muted">Last crossover ${fmtT(trc.lastEvent.t)} — ${esc(trc.lastEvent.text)} (${Math.round(trc.freshMins)} min ago)</p>` : ''}` : '';

  // straddle
  if (!strChart) strChart = createLineChart($('straddleChart'), [
    { color: '--series-1', title: 'CE' }, { color: '--series-1', title: 'CE VWAP', dashed: true, width: 1 },
    { color: '--series-2', title: 'PE' }, { color: '--series-2', title: 'PE VWAP', dashed: true, width: 1 },
    { color: '--series-3', title: 'CE+PE', pane: 1 }]);
  if (st.straddle?.ce.length && st.straddle?.pe.length) {
    const today = istDay(st.straddle.ce.at(-1).time);
    const ce = resample(st.straddle.ce.filter(x => istDay(x.time) === today), 5), pe = resample(st.straddle.pe.filter(x => istDay(x.time) === today), 5);
    const n = Math.min(ce.length, pe.length);
    const ceV = vwapOf(ce), peV = vwapOf(pe);
    const L = (arr, f) => arr.slice(0, n).map((x, j) => ({ t: x.time, v: f(x, j) })).filter(x => x.v != null);
    setLineData(strChart, [L(ce, x => x.close), L(ce, (x, j) => ceV[j]), L(pe, x => x.close), L(pe, (x, j) => peV[j]), L(ce, (x, j) => x.close + pe[j].close)], [], true);
    const sr = straddleRead(ceV, peV, ce.slice(0, n), pe.slice(0, n));
    $('strMeta').textContent = `${st.straddle.strike} CE + PE · ${st.expiry}`;
    $('straddleRead').innerHTML = sr ? `<div class="kv"><span>Combined premium</span><b>${num(sr.combined, 2)}</b></div>${verdict(sr.state, sr.cls)}` : '';
  } else {
    $('straddleRead').innerHTML = '<p class="muted small">Straddle candles load when this tab is open (needs option security IDs from the chain).</p>';
  }

  // cards
  const hm = nowHM();
  const iv = d?.iv;
  const ivCard = card('Implied volatility (3 above + 3 below ATM)', iv ? `<div class="kv"><span>CE avg IV</span><b>${num(iv.ce, 2)}</b><span>PE avg IV</span><b>${num(iv.pe, 2)}</b><span>Difference</span><b>${num(iv.diff, 2)}</b></div>${verdict(iv.read, iv.cls)}<p class="small muted">VIX rising = sellers adding. High IV on one side = buyers holding that side; IV crashes when they unwind.</p>` : '<p class="muted">No IV data</p>');
  const ex = expiryRead(ch, 5);
  const isExpiry = st.expiry === todayIST();
  const exCard = card(`Expiry-day OI read ${isExpiry ? '<span class="tag warn">EXPIRY TODAY</span>' : ''}`, ex ? `
    <table><tr><th class="l">±5 strikes</th><th>LB</th><th>SB</th><th>SC</th><th>LU</th><th>OI Δ</th></tr>
      <tr><td class="l">Calls</td><td>${ex.ce.LB}</td><td>${ex.ce.SB}</td><td>${ex.ce.SC}</td><td>${ex.ce.LU}</td><td class="${sgn(ex.ceChg)}">${fmtK(ex.ceChg)}</td></tr>
      <tr><td class="l">Puts</td><td>${ex.pe.LB}</td><td>${ex.pe.SB}</td><td>${ex.pe.SC}</td><td>${ex.pe.LU}</td><td class="${sgn(ex.peChg)}">${fmtK(ex.peChg)}</td></tr></table>
    <div class="kv" style="margin-top:6px"><span>Max Call OI (resistance)</span><b>${ex.maxCe}</b><span>Max Put OI (support)</span><b>${ex.maxPe}</b><span>PCR</span><b>${ex.pcr.toFixed(2)}</b></div>
    ${verdict(ex.view, ex.cls)}` : '');
  const oh = openHigh(ch, st.ohlc?.options, st.ohlc?.future, hm, p);
  const probTag = v => v === 'high' ? '<span class="tag bull">High</span>' : v === 'mild' ? '<span class="tag warn">Mild</span>' : '<span class="tag neutral">None</span>';
  const ohCell = o => !o ? '<td class="c muted">—</td>' : `<td class="c">${o.oh ? `<b class="${o.avoid ? 'muted' : 'bull'}">OH</b>` : o.ol ? '<span class="muted">OL</span>' : ''}</td><td>${num(o.open, 2)}</td><td>${num(o.ltp, 2)}</td><td class="${o.fallPct > 50 ? 'bear' : ''}">${pct(-o.fallPct, 0)}</td>`;
  const ohCard = card('Open = High / Open = Low', oh ? `
    <div class="kv"><span>Futures</span><b>${oh.futOH ? '<span class="bear">Open = High</span>' : oh.futOL ? '<span class="bull">Open = Low</span>' : 'neither'}</b><span>Calls (buy CE)</span><b>${probTag(oh.call)} ${oh.ceOH} strikes OH</b><span>Puts (buy PE)</span><b>${probTag(oh.put)} ${oh.peOH} strikes OH</b><span>Session</span><b>${oh.firstHalf ? '1st half — valid window' : '<span class="warn">2nd half — avoid (time decay)</span>'}</b></div>
    <div class="table-wrap"><table><tr><th>CE</th><th>Open</th><th>LTP</th><th>vs prev</th><th class="c">Strike</th><th>PE</th><th>Open</th><th>LTP</th><th>vs prev</th></tr>
    ${oh.rows.map(r => `<tr>${ohCell(r.ce)}<td class="strike">${r.strike}</td>${ohCell(r.pe)}</tr>`).join('')}</table></div>
    <ul class="small muted" style="padding-left:16px;margin:6px 0 0">${oh.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '<p class="muted">Needs option OHLC (market quote).</p>');
  const hz = heroZero(ch, p, hm, isExpiry);
  const hzCard = card('Hero or Zero (expiry, 2:30–3:00 PM)', hz ? `
    ${verdict(!hz.isExpiry ? 'Not an expiry day for this contract — observe only' : hz.window ? 'Hero/Zero window is OPEN' : 'Outside the 2:30–3:00 PM window', hz.isExpiry && hz.window ? 'warn' : 'neutral')}
    <table style="margin-top:6px"><tr><th class="l">Strike</th><th>LTP</th><th>Price Δ</th><th>OI Δ</th><th class="c">Q</th><th class="c">₹${p.hzMin}–${p.hzMax}</th></tr>
    ${hz.pick.map(x => `<tr><td class="l">${x.strike} ${x.side}</td><td>${num(x.ltp, 2)}</td><td class="${sgn(x.pPct)}">${pct(x.pPct, 0)}</td><td class="${sgn(x.oiPct)}">${pct(x.oiPct, 0)}</td><td class="c">${tag(x.q)}</td><td class="c">${x.inRange ? '✓' : ''}</td></tr>`).join('')}</table>
    <ul class="small muted" style="padding-left:16px;margin:6px 0 0">${hz.rules.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '');
  $('optCards').innerHTML = ivCard + exCard + hzCard + ohCard;

  // chain table
  const N = +$('chainN').value;
  const atm = atmOf(ch), ai = ch.strikes.findIndex(x => x.strike === atm);
  const rows = ch.strikes.slice(Math.max(0, ai - N), ai + N + 1);
  const maxOi = Math.max(...rows.flatMap(r => [r.ce?.oi || 0, r.pe?.oi || 0]), 1);
  const side = (o, s) => {
    if (!o) return '<td colspan="6"></td>';
    const a = optionSide(o);
    const bar = `<td class="bar-cell ${s}"><i style="width:${(o.oi / maxOi * 100).toFixed(0)}%"></i><span>${fmtK(o.oi)}</span></td>`;
    const cells = [
      `<td class="${sgn(a.oiPct)} ${a.spurt ? 'spurt' : ''}">${pct(a.oiPct, 1)}</td>`, bar,
      `<td>${num(o.ltp, 2)}</td>`, `<td class="${sgn(a.pPct)}">${pct(a.pPct, 1)}</td>`, `<td>${o.iv ? o.iv.toFixed(1) : '—'}</td>`, `<td class="c">${tag(a.q)}</td>`,
    ];
    return (s === 'ce' ? cells : cells.reverse()).join('');
  };
  $('chainTable').innerHTML = `<table>
    <tr><th colspan="6" class="c">CALLS</th><th></th><th colspan="6" class="c">PUTS</th></tr>
    <tr><th>OI Δ%</th><th>OI</th><th>LTP</th><th>LTP Δ%</th><th>IV</th><th class="c">Q</th><th class="c">Strike</th><th class="c">Q</th><th>IV</th><th>LTP Δ%</th><th>LTP</th><th>OI</th><th>OI Δ%</th></tr>
    ${rows.map(r => `<tr class="${r.strike === atm ? 'atm' : ''}">${side(r.ce, 'ce')}<td class="strike">${r.strike}</td>${side(r.pe, 'pe')}</tr>`).join('')}</table>
    <p class="small muted">Q = quadrant vs previous day (LB long build-up · SB short build-up · SC short covering · LU long unwinding). Outlined OI Δ% = spurt (≥50% OI and ≥50% price change). Spot ${num(ch.spot)} · ATM ${atm}${ch.demo ? ' · DEMO data' : ''}</p>`;
}

// ================================================================== render: market movers
let mvFilter = 'all', mvSort = { key: 'chgPct', dir: -1 }, mvPoll = null;
async function loadMovers(start) {
  try {
    st.movers = await api('/api/movers' + (start ? '?start=1' : ''));
  } catch (e) { st.movers = { status: 'error', error: e.message, rows: [] }; }
  renderMovers();
  clearTimeout(mvPoll);
  if (st.movers.status === 'running') mvPoll = setTimeout(() => loadMovers(false), 3000);
}
function renderMovers() {
  const m = st.movers;
  $('mvFilter').innerHTML = [['all', 'All'], ['high', 'High prob'], ['brk', '8-day breakouts'], ['gain', 'Gainers'], ['lose', 'Losers']]
    .map(([k, l]) => `<button data-f="${k}" class="${mvFilter === k ? 'active' : ''}">${l}</button>`).join('');
  if (!m) { $('mvStatus').textContent = 'Click "Scan now" to scan all F&O stock futures (first scan of the day takes ~1 minute: daily history is fetched once and cached).'; $('mvTable').innerHTML = ''; return; }
  $('mvStatus').innerHTML = m.status === 'running' ? `Scanning… ${m.progress}/${m.total}` : m.status === 'error' ? `<span class="bear">${esc(m.error)}</span>` : m.status === 'done' ? `${m.rows.length} stocks${m.demo ? ' · DEMO data' : ''}${m.finished ? ' · scanned ' + new Date(m.finished).toLocaleTimeString('en-IN') : ''}` : '';
  let rows = (m.rows || []).map(classifyMover);
  if (mvFilter === 'high') rows = rows.filter(r => r.prob.startsWith('High'));
  if (mvFilter === 'brk') rows = rows.filter(r => r.breakoutHighDays >= 8 || r.breakoutLowDays >= 8);
  if (mvFilter === 'gain') rows = rows.filter(r => r.chgPct > 0);
  if (mvFilter === 'lose') rows = rows.filter(r => r.chgPct < 0);
  rows.sort((a, b) => { const x = a[mvSort.key], y = b[mvSort.key]; return (typeof x === 'string' ? x.localeCompare(y) : x - y) * mvSort.dir; });
  const cols = [['symbol', 'Symbol', 'l'], ['ltp', 'LTP'], ['chgPct', 'Chg %'], ['oiChgPct', 'OI chg %'], ['q', 'OI read', 'c'], ['ohol', 'OH/OL', 'c'], ['breakoutHighDays', 'High-break days'], ['breakoutLowDays', 'Low-break days'], ['volume', 'Volume'], ['prob', 'Probability', 'l']];
  $('mvTable').innerHTML = `<table><tr>${cols.map(([k, l, a]) => `<th class="sortable ${a || ''}" data-k="${k}">${l}${mvSort.key === k ? (mvSort.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr>
    ${rows.map(r => `<tr><td class="l"><b>${esc(r.symbol)}</b></td><td>${num(r.ltp, 2)}</td><td class="${sgn(r.chgPct)}">${pct(r.chgPct)}</td><td class="${sgn(r.oiChgPct)}">${pct(r.oiChgPct)}</td><td class="c">${tag(r.q)}</td>
      <td class="c">${r.oh ? '<span class="bear">OH</span>' : r.ol ? '<span class="bull">OL</span>' : ''}</td><td>${r.breakoutHighDays || ''}</td><td>${r.breakoutLowDays || ''}</td><td>${fmtK(r.volume)}</td><td class="l ${r.cls}">${r.prob}</td></tr>`).join('')}</table>`;
}

// ================================================================== render: pre-market, BTST, risk
const giftTxt = () => { const g = st.cues?.cues?.find(c => c.k === 'gift'); return g?.gapPts != null ? ` · GIFT Nifty ${g.gapPts >= 0 ? '+' : ''}${num(g.gapPts, 0)} pts` : ''; };
const CUE_LINKS = {
  gift: 'https://www.nseix.com/', dowF: 'https://finance.yahoo.com/quote/YM=F', spF: 'https://finance.yahoo.com/quote/ES=F', nqF: 'https://finance.yahoo.com/quote/NQ=F',
  dow: 'https://finance.yahoo.com/quote/%5EDJI', nikkei: 'https://finance.yahoo.com/quote/%5EN225', hsi: 'https://finance.yahoo.com/quote/%5EHSI',
  kospi: 'https://finance.yahoo.com/quote/%5EKS11', shanghai: 'https://finance.yahoo.com/quote/000001.SS', dax: 'https://finance.yahoo.com/quote/%5EGDAXI',
  ftse: 'https://finance.yahoo.com/quote/%5EFTSE', brent: 'https://finance.yahoo.com/quote/BZ=F', dxy: 'https://finance.yahoo.com/quote/DX-Y.NYB',
  usdinr: 'https://finance.yahoo.com/quote/INR=X', us10y: 'https://finance.yahoo.com/quote/%5ETNX',
};
function renderPre(d) {
  const g = st.cues, b = g?.bias;
  const age = h => h == null ? '' : h < 1 ? `${Math.max(1, Math.round(h * 60))}m` : h < 48 ? `${Math.round(h)}h` : `${Math.round(h / 24)}d`;
  const rows = (g?.cues || []).map(c => {
    const imp = c.impact > 0 ? '<span class="bull">▲ good</span>' : c.impact < 0 ? '<span class="bear">▼ bad</span>' : c.effect === 0 ? '<span class="muted">info</span>' : c.dir === 0 ? '<span class="muted">flat</span>' : '';
    const name = CUE_LINKS[c.k] ? `<a href="${CUE_LINKS[c.k]}" target="_blank" rel="noopener">${esc(c.n)}</a>` : esc(c.n);
    if (c.error) return `<tr><td class="l">${name}</td><td colspan="4" class="l muted small">${esc(c.error)}</td><td class="muted small">${c.source}</td></tr>`;
    const extra = c.k === 'gift' ? `<div class="small muted">${esc(c.vsLabel)}: ${c.gapPts >= 0 ? '+' : ''}${num(c.gapPts, 0)} pts</div>` : '';
    return `<tr class="${c.mother ? 'atm' : ''}"><td class="l">${name}${c.mother ? ' <span class="muted small">(mother market)</span>' : ''}${extra}</td>
      <td>${num(c.price, c.price < 200 ? 2 : 1)}</td><td class="${sgn(c.chgPct)}">${pct(c.chgPct)}</td><td class="c">${imp}</td>
      <td class="muted small" title="last update">${age(c.ageH)}</td><td class="muted small">${c.source}</td></tr>`;
  }).join('');
  const cueCard = card('Global cues (pre-open)', g ? `
    ${b ? verdict(`Global bias: ${b.label} (${b.score > 0 ? '+' : ''}${b.score})${giftTxt()}`, b.cls) : ''}
    <div class="table-wrap"><table><tr><th class="l">Market</th><th>Last</th><th>Chg</th><th class="c">For us</th><th>Age</th><th>Src</th></tr>${rows}</table></div>
    <p class="small muted">Dhan (your token): GIFT Nifty and MCX. Yahoo Finance (public, ~15 min delayed for some): world indices, Brent, Dollar Index, USD/INR, US 10Y.
      Crude, the dollar, USD/INR and yields rising are bad for our market; Dow futures (mother market) count double; moves under 0.15% count as flat.
      Muted globals before an event → wait and watch. Check the Age column: Asia shows yesterday's session until it opens.</p>`
    : `<p class="muted">${st.errors.globalCues ? esc(st.errors.globalCues) : 'Loading global cues…'}</p>`,
    `<button class="btn ghost sm" id="cuesRefresh">↻</button>`);

  // previous day EOD futures + opening plan
  let eod = '<p class="muted">Daily data not loaded.</p>';
  if (d && st.daily.length >= 3) {
    const today = istDay(d.k.time);
    const done = st.daily.filter(x => istDay(x.time) < today);
    const a = done.at(-1), b = done.at(-2);
    if (a && b) {
      const q = quadrant(a.close - b.close, a.oi - b.oi);
      const atHigh = (a.high - a.close) / ((a.high - a.low) || 1) < 0.2, atLow = (a.close - a.low) / ((a.high - a.low) || 1) < 0.2;
      const dg = d.dg;
      const todays = d.c.filter(x => istDay(x.time) === today);
      const firstRsi = d.ind.rsi[d.c.indexOf(todays[0])];
      let plan;
      if ((q === 'SB' || q === 'LU') && dg && dg.pts < 0) plan = 'EOD bearish + gap-down: look for one short on a rejection wick after a failed attempt toward previous close; book fast (RSI < 30).';
      else if ((q === 'LB' || q === 'SC') && dg && dg.pts > 0) plan = 'EOD bullish + gap-up: bulls in control; buy dips once RSI cools — do not chase a parabolic open.';
      else if (dg && Math.abs(dg.pct) > 0.8) plan = 'Large gap against EOD data: tough day — let overnight positions settle, trade only with a clear retrace.';
      else plan = 'Flat/aligned open: trade along the trend after the first 15 minutes; use previous-day VWAP and S/R as levels.';
      eod = `<div class="kv"><span>Prev day (${istDay(a.time)})</span><b>${num(a.close)} <span class="${sgn(a.close - b.close)}">${pct((a.close - b.close) / b.close * 100)}</span></b>
        <span>EOD futures read</span><b>${tag(q)} ${QUAD[q].name}</b><span>OI change</span><b class="${sgn(a.oi - b.oi)}">${fmtK(a.oi - b.oi)}</b>
        <span>Close location</span><b>${atHigh ? 'near day high' : atLow ? 'near day low' : 'mid-range'}</b>
        ${dg ? `<span>Today's open</span><b class="${sgn(dg.pts)}">${dg.pts >= 0 ? 'Gap up' : 'Gap down'} ${num(Math.abs(dg.pts))} (${pct(dg.pct)})</b>` : ''}
        <span>RSI at first ${st.tf}m candle</span><b>${firstRsi?.toFixed(1) ?? '—'}</b></div>
        ${verdict(plan, q === 'LB' || q === 'SC' ? 'bull' : 'bear')}
        <p class="small muted">Opening trades are high-risk. If RSI is already ≤ 20 (≥ 80) at open, wait for a bounce and enter at Supertrend with VWAP as SL.</p>`;
    }
  }
  const eodCard = card('Previous-day EOD & opening trade plan', eod);

  // BTST / STBT
  let bt = '<p class="muted">No data</p>';
  if (d) {
    const dr = st.daily.length > 15 ? rsiOf(st.daily, 14).at(-1) : null;
    const x = btst(d.c, d.ind, dr);
    if (x) {
      const after = x.hm >= 870;
      const okB = x.bt.every(y => y.ok), okS = x.st.every(y => y.ok);
      bt = `${verdict(after ? 'Evaluate now — closing session (after 2:30 PM)' : 'BTST/STBT is decided near the close (after 2:30 PM) — preview only', after ? 'warn' : 'neutral')}
        <div class="grid-2" style="gap:10px"><div><h4>BTST (buy today, sell tomorrow)</h4>${checksHTML(x.bt)}${okB ? verdict('BTST setup: buy Fut / CE, sell PE', 'bull') : ''}</div>
        <div><h4>STBT (sell today, buy tomorrow)</h4>${checksHTML(x.st)}${okS ? verdict('STBT setup: sell Fut / CE, buy PE', 'bear') : ''}</div></div>
        <p class="small muted">Best BTST: short covering shifting to long build-up after consolidation. Check global cues before carrying.</p>`;
    }
  }
  const btCard = card('BTST / STBT checker', bt);

  // risk
  const lot = st.meta?.future?.lot || 1;
  const rk = load('md.risk', { entry: '', sl: '' });
  const maxLoss = S.capital * S.riskPct / 100;
  const perUnit = Math.abs((+rk.entry || 0) - (+rk.sl || 0));
  const qty = perUnit ? Math.floor(maxLoss / perUnit) : 0;
  const lots = Math.floor(qty / lot);
  const jt = load('md.journal', []).filter(t => t.date === todayIST());
  const dayPnl = jt.reduce((s, t) => s + pnlOf(t), 0);
  const riskCard = card('Risk & capital', `
    <div class="form-grid">
      <label>Capital (₹)<input type="number" id="rkCap" value="${S.capital}" /></label>
      <label>Risk per trade (%)<input type="number" step="0.1" id="rkPct" value="${S.riskPct}" /></label>
      <label>Option entry price<input type="number" step="0.05" id="rkEntry" value="${rk.entry}" /></label>
      <label>Stop-loss price<input type="number" step="0.05" id="rkSl" value="${rk.sl}" /></label>
    </div>
    <div class="kv" style="margin-top:10px">
      <span>Max loss per trade</span><b>₹${num(maxLoss, 0)}</b>
      <span>Position size</span><b>${perUnit ? `${qty} qty → <span class="${lots ? '' : 'bear'}">${lots} lot(s)</span> of ${lot}` : 'enter entry & SL'}</b>
      <span>Daily loss limit (${S.dailyLossPct}%)</span><b>₹${num(S.capital * S.dailyLossPct / 100, 0)} · today <span class="${sgn(dayPnl)}">₹${num(dayPnl, 0)}</span></b>
      <span>Open & High max capital (30%)</span><b>₹${num(S.capital * 0.3, 0)}</b>
      <span>Hero/Zero budget (10% of today's profit)</span><b>₹${num(Math.max(0, dayPnl) * 0.1, 0)}</b>
    </div>
    ${dayPnl <= -S.capital * S.dailyLossPct / 100 ? verdict('Daily loss limit hit — stop trading for today. Live to trade another day.', 'bear') : ''}
    <div class="mantra">"Save your trading capital to live to trade another day."</div>
    <div class="mantra">"Take profits like a King and losses like a Squirrel."</div>
    <div class="mantra">A scalper needs one or two good trades a day — win battles, not the war.</div>`);
  $('preGrid').innerHTML = cueCard + eodCard + btCard + riskCard;
}

// ================================================================== journal
const STRATS = PLAYBOOK.filter(p => !['risk', 'global', 'patterns', 'rsi', 'fivedots', 'quad', 'iv', 'vix', 'sr'].includes(p.id)).map(p => p.title).concat(['Other']);
const pnlOf = t => ((+t.exit || 0) - (+t.entry || 0)) * (+t.qty || 0) * (t.side === 'Sell' ? -1 : 1);
function renderJournal() {
  const J = load('md.journal', []);
  const byS = {};
  for (const t of J) { const b = byS[t.strategy] ||= { n: 0, w: 0, pnl: 0 }; const p = pnlOf(t); b.n++; if (p > 0) b.w++; b.pnl += p; }
  const total = J.reduce((s, t) => s + pnlOf(t), 0);
  $('journal').innerHTML = card('Add trade', `
    <form id="jForm" class="form-grid">
      <label>Date<input type="date" name="date" value="${todayIST()}" required /></label>
      <label>Strategy<select name="strategy">${STRATS.map(s => `<option>${esc(s)}</option>`).join('')}</select></label>
      <label>Instrument<input type="text" name="inst" placeholder="BANKNIFTY 59000 CE" required /></label>
      <label>Side<select name="side"><option>Buy</option><option>Sell</option></select></label>
      <label>Entry<input type="number" step="0.05" name="entry" required /></label>
      <label>Exit<input type="number" step="0.05" name="exit" required /></label>
      <label>Quantity<input type="number" name="qty" required /></label>
      <label>Followed the rules?<select name="rules"><option>Yes</option><option>Partly</option><option>No</option></select></label>
      <label style="grid-column:1/-1">Notes / lesson<input type="text" name="notes" placeholder="Why I took it, what I learned" /></label>
      <div><button class="btn" type="submit">Save trade</button></div>
    </form>`) +
    `<div class="grid-2">${card('By strategy', `<table><tr><th class="l">Strategy</th><th>Trades</th><th>Win %</th><th>P&L</th></tr>${Object.entries(byS).map(([k, b]) => `<tr><td class="l">${esc(k)}</td><td>${b.n}</td><td>${(b.w / b.n * 100).toFixed(0)}%</td><td class="${sgn(b.pnl)}">₹${num(b.pnl, 0)}</td></tr>`).join('') || '<tr><td colspan="4" class="l muted">No trades yet</td></tr>'}</table>`)}
    ${card('Summary', `<div class="kv"><span>Trades</span><b>${J.length}</b><span>Net P&L</span><b class="${sgn(total)}">₹${num(total, 0)}</b><span>Win rate</span><b>${J.length ? (J.filter(t => pnlOf(t) > 0).length / J.length * 100).toFixed(0) + '%' : '—'}</b><span>Rule-following</span><b>${J.length ? (J.filter(t => t.rules === 'Yes').length / J.length * 100).toFixed(0) + '%' : '—'}</b></div>
      <p class="small muted">Acceptable outcomes: small profit, big profit, small loss, break-even. Never a big loss.</p>
      <button class="btn ghost sm" id="jExport">Export CSV</button>`)}</div>` +
    card('Trades', `<div class="table-wrap"><table><tr><th class="l">Date</th><th class="l">Strategy</th><th class="l">Instrument</th><th>Side</th><th>Entry</th><th>Exit</th><th>Qty</th><th>P&L</th><th class="c">Rules</th><th class="l">Notes</th><th></th></tr>
      ${J.map((t, n) => ({ t, n })).reverse().map(({ t, n }) => `<tr><td class="l">${esc(t.date)}</td><td class="l">${esc(t.strategy)}</td><td class="l">${esc(t.inst)}</td><td>${esc(t.side)}</td><td>${num(+t.entry, 2)}</td><td>${num(+t.exit, 2)}</td><td>${esc(t.qty)}</td><td class="${sgn(pnlOf(t))}">₹${num(pnlOf(t), 0)}</td><td class="c">${esc(t.rules)}</td><td class="l">${esc(t.notes)}</td><td><button class="btn ghost sm" data-del="${n}">✕</button></td></tr>`).join('')}</table></div>`);
}

// ================================================================== playbook & settings
function renderBook() {
  $('book').innerHTML = PLAYBOOK.map(p => `<div class="card"><div class="card-h"><h3>${esc(p.title)}</h3><span class="chip">${esc(p.tf)}</span></div>
    <ul>${p.rules.map(r => `<li>${esc(r)}</li>`).join('')}</ul>
    <div class="meta"><span class="chip">📍 ${esc(p.where)}</span>${p.src.map(s => `<span class="chip">📄 ${esc(s)}</span>`).join('')}</div></div>`).join('');
}
function renderSettings() {
  const s = st.status || {};
  const u = S.perUnd;
  const f = (id, label, v, step = 'any') => `<label>${label}<input type="number" step="${step}" data-set="${id}" value="${v}" /></label>`;
  $('settings').innerHTML = card('Dhan API connection', `
    <div class="kv"><span>Mode</span><b>${s.mode === 'live' ? '<span class="bull">LIVE (Dhan)</span>' : '<span class="warn">DEMO (synthetic data)</span>'}</b>
      <span>Client ID</span><b>${esc(s.clientId || '—')}</b>
      ${s.profile ? `<span>Token valid till</span><b>${esc(s.profile.tokenValidity || '—')}</b><span>Data plan</span><b>${esc(s.profile.dataPlan || '—')} ${esc(s.profile.dataValidity || '')}</b>` : ''}
      ${s.error ? `<span>Error</span><b class="bear">${esc(s.error)}</b>` : ''}
      <span>Market</span><b>${s.marketOpen ? 'Open' : 'Closed'}</b></div>
    <form id="cfgForm" class="form-grid" style="margin-top:10px">
      <label>Dhan Client ID<input type="text" name="clientId" autocomplete="off" placeholder="e.g. 1100xxxxxx" /></label>
      <label style="grid-column:span 2">Access token<input type="password" name="accessToken" autocomplete="off" placeholder="paste token from web.dhan.co → Profile → DhanHQ Trading APIs" /></label>
      <div class="row gap"><button class="btn" type="submit">Connect</button><button class="btn ghost" type="button" id="demoBtn">${s.mode === 'live' ? 'Switch to demo' : 'Use live if token set'}</button></div>
    </form>
    <p class="small muted">The token is sent only to your local server (localhost) and kept in its memory; it is never stored in the browser. To persist it, put DHAN_CLIENT_ID and DHAN_ACCESS_TOKEN in the .env file. Dhan tokens expire (usually after 24 hours) — paste a fresh one when it does. Data APIs need an active Dhan Data API subscription.</p>`) +
  card('Personal', `<div class="form-grid">
      <label>Your name (greeting)<input type="text" data-set="name" value="${esc(S.name)}" /></label>
      ${f('capital', 'Trading capital ₹', S.capital, 1000)}${f('riskPct', 'Risk per trade %', S.riskPct, 0.1)}${f('dailyLossPct', 'Daily loss limit %', S.dailyLossPct, 0.5)}
      ${f('refreshSec', 'Auto-refresh seconds', S.refreshSec, 5)}${f('rr', 'Target R:R', S.rr, 0.5)}</div>`) +
  card('Thresholds per underlying', `<table><tr><th class="l">Underlying</th><th>Volume bar (3/5m)</th><th>Gap min pts</th><th>Hero/Zero ₹ min</th><th>Hero/Zero ₹ max</th></tr>
    ${UNDS.map(k => `<tr><td class="l">${k}</td>${['volTh', 'gapMinPts', 'hzMin', 'hzMax'].map(x => `<td><input type="number" data-und="${k}" data-key="${x}" value="${u[k][x]}" /></td>`).join('')}</tr>`).join('')}</table>
    <p class="small muted">Course values: 50K (Bank Nifty) and 125K (Nifty) on 3/5-min bars. They were set years ago — market volume and lot sizes have changed since, so tune them to your instrument. 1-min bars use ⅓, 15-min bars use 3×.</p>`) +
  card('Indicators & studies', `<div class="form-grid">
      ${f('stLen', 'Supertrend length', S.stLen, 1)}${f('stFactor', 'Supertrend factor', S.stFactor, 0.5)}${f('vwmaLen', 'VWMA length', S.vwmaLen, 1)}${f('rsiLen', 'RSI length', S.rsiLen, 1)}
      ${f('sarStart', 'SAR start', S.sarStart, 0.01)}${f('sarInc', 'SAR increment', S.sarInc, 0.01)}${f('sarMax', 'SAR max', S.sarMax, 0.01)}
      ${f('rsiUpper', '2-Candle RSI upper (75 or 80)', S.rsiUpper, 1)}${f('goldenWindow', 'Golden-cross window (bars)', S.goldenWindow, 1)}
      ${f('trendInterval', 'Trending OI interval (min)', S.trendInterval, 1)}${f('srTolPct', 'S/R zone width %', S.srTolPct, 0.05)}
      ${['twoCandle', 'golden', 'gap'].map(k => `<label class="row gap" style="flex-direction:row"><input type="checkbox" data-study="${k}" ${S.studies[k] ? 'checked' : ''} /> ${{ twoCandle: '2 Candle Theory signals', golden: 'Golden Crossover signals', gap: 'Gap Theory signals' }[k]}</label>`).join('')}
    </div><p class="small muted">Changes apply immediately and are saved in this browser.</p><button class="btn ghost sm" id="resetSet">Reset to course defaults</button>`);
}

// ================================================================== main render
function render() {
  const s = st.status;
  const pill = $('statusPill');
  if (s) { pill.textContent = s.mode === 'live' ? (s.error ? 'LIVE · ERROR' : 'LIVE') : 'DEMO'; pill.className = 'pill ' + (s.error ? 'err' : s.mode); pill.title = s.marketOpen ? 'Market open' : 'Market closed'; }
  $('greet').textContent = S.name ? `· ${greeting()}, ${S.name}` : '';
  const errs = Object.entries(st.errors);
  const banner = $('banner');
  if (errs.length) { banner.className = 'banner err'; banner.innerHTML = '<b>Data errors:</b> ' + errs.map(([k, v]) => `${k}: ${esc(v)}`).join(' · '); }
  else if (s?.mode === 'demo') { banner.className = 'banner'; banner.innerHTML = 'Showing <b>synthetic DEMO data</b>. Add your Dhan access token in <a href="#" data-goto="settings">Settings</a> (or the .env file) to go live.'; }
  else banner.className = 'banner hidden';
  let d = null;
  try { d = derive(); } catch (e) { console.error(e); banner.className = 'banner err'; banner.textContent = 'Analysis error: ' + e.message; }
  if (st.tab === 'dash') renderDash(d);
  if (st.tab === 'opt') renderOpt(d);
  if (st.tab === 'movers') renderMovers();
  if (st.tab === 'pre') renderPre(d);
  if (st.tab === 'journal') renderJournal();
  if (st.tab === 'book') renderBook();
  if (st.tab === 'settings') renderSettings();
  if (st.tab === 'ideas') ideas.render();
  flashKpis();
}
const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };

// ================================================================== events
function setTab(t) {
  st.tab = t;
  if (location.hash.slice(1) !== t) history.replaceState(null, '', '#' + t);
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === t));
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x.id === 'tab-' + t));
  if (t === 'opt' && !st.straddle) loadStraddle().then(render).catch(e => { st.errors.straddle = e.message; render(); });
  if (t === 'movers' && !st.movers) loadMovers(false);
  render();
  if (t === 'ideas') ideas.und();
}
function applyTheme() {
  document.documentElement.dataset.theme = S.theme;
  for (const ch of [pc?.chart, trChart?.chart, strChart?.chart]) themeChart(ch);
  // series colours are read at creation: rebuild charts
  for (const c of [pc, trChart, strChart]) c?.chart.remove();
  pc = trChart = strChart = null; st.lastFit = '';
  render();
}

function init() {
  document.documentElement.dataset.theme = S.theme;
  $('undSeg').innerHTML = UNDS.map(u => `<button data-und="${u}" class="${u === st.und ? 'active' : ''}">${u === 'BANKNIFTY' ? 'BANK NIFTY' : u}</button>`).join('');
  $('undSeg').onclick = e => {
    const u = e.target.dataset.und; if (!u || u === st.und) return;
    st.und = S.und = u; saveSettings(); st.straddle = null; st.trend = null; st.chain = null; st.futTick = st.spotTick = null; liveMem.clear(); prevBars = 0;
    $('undSeg').querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.und === u));
    loadAll({ und: true }).then(() => { if (st.tab === 'opt') loadStraddle().then(render); ideas.und(); });
  };
  $('tfSel').value = String(st.tf);
  $('tfSel').onchange = e => { st.tf = S.tf = +e.target.value; saveSettings(); render(); };
  $('expSel').onchange = e => { st.expiry = e.target.value; st.straddle = null; loadAll().then(() => st.tab === 'opt' && loadStraddle().then(render)); };
  $('refreshBtn').onclick = () => loadAll().then(() => st.tab === 'opt' && loadStraddle().then(render));
  $('themeBtn').onclick = () => { S.theme = S.theme === 'dark' ? 'light' : 'dark'; saveSettings(); applyTheme(); };
  $('tabs').onclick = e => e.target.dataset.tab && setTab(e.target.dataset.tab);
  $('banner').onclick = e => { if (e.target.dataset.goto) { e.preventDefault(); setTab(e.target.dataset.goto); } };
  $('tgSR').onchange = $('tgGap').onchange = () => render();
  $('trN').value = String(S.trendN); $('trN').onchange = e => { S.trendN = +e.target.value; saveSettings(); render(); };
  $('chainN').value = String(S.chainN); $('chainN').onchange = e => { S.chainN = +e.target.value; saveSettings(); render(); };
  $('mvScan').onclick = () => loadMovers(true);
  $('mvFilter').onclick = e => { if (e.target.dataset.f) { mvFilter = e.target.dataset.f; renderMovers(); } };
  $('mvTable').onclick = e => { const k = e.target.closest('th')?.dataset.k; if (!k || k === 'ohol') return; mvSort = { key: k, dir: mvSort.key === k ? -mvSort.dir : -1 }; renderMovers(); };

  // delegated inputs
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.cue) { const key = 'md.cues.' + todayIST(); const c = load(key, {}); c[t.dataset.cue] = t.value; save(key, c); render(); }
    if (t.dataset.set) { S[t.dataset.set] = t.type === 'number' ? +t.value : t.value; saveSettings(); if (t.dataset.set === 'refreshSec') schedule(); render(); }
    if (t.dataset.und && t.dataset.key) { S.perUnd[t.dataset.und][t.dataset.key] = +t.value; saveSettings(); render(); }
    if (t.dataset.study) { S.studies[t.dataset.study] = t.checked; saveSettings(); render(); }
    if (['rkCap', 'rkPct', 'rkEntry', 'rkSl'].includes(t.id)) {
      if (t.id === 'rkCap') S.capital = +t.value; if (t.id === 'rkPct') S.riskPct = +t.value; saveSettings();
      const rk = load('md.risk', {}); if (t.id === 'rkEntry') rk.entry = t.value; if (t.id === 'rkSl') rk.sl = t.value; save('md.risk', rk);
      render();
    }
  });
  document.addEventListener('submit', async e => {
    if (e.target.id === 'jForm') {
      e.preventDefault();
      const J = load('md.journal', []); J.push(Object.fromEntries(new FormData(e.target))); save('md.journal', J); renderJournal();
    }
    if (e.target.id === 'cfgForm') {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(e.target));
      const body = { demo: false };
      if (fd.clientId) body.clientId = fd.clientId;
      if (fd.accessToken) body.accessToken = fd.accessToken;
      try { await api('/api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch (err) { alert(err.message); }
      st.meta = null; st.straddle = null; await loadAll({ und: true });
    }
  });
  document.addEventListener('click', async e => {
    const t = e.target;
    if (t.dataset.del != null) { const J = load('md.journal', []); J.splice(+t.dataset.del, 1); save('md.journal', J); renderJournal(); }
    if (t.id === 'jExport') {
      const J = load('md.journal', []); const cols = ['date', 'strategy', 'inst', 'side', 'entry', 'exit', 'qty', 'rules', 'notes'];
      const csv = [[...cols, 'pnl'].join(','), ...J.map(r => cols.map(c => `"${String(r[c] ?? '').replace(/"/g, '""')}"`).join(',') + `,${pnlOf(r)}`)].join('\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'trade-journal.csv'; a.click();
    }
    if (t.id === 'demoBtn') {
      await api('/api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ demo: st.status?.mode === 'live' }) });
      st.meta = null; st.straddle = null; await loadAll({ und: true });
    }
    if (t.id === 'cuesRefresh') { t.disabled = true; try { st.cues = await api('/api/global-cues?fresh=1'); cuesAt = Date.now(); } catch (er) { st.errors.globalCues = er.message; } render(); }
    if (t.id === 'resetSet') { const keep = { name: S.name, capital: S.capital, theme: S.theme, und: S.und }; S = deepMerge(DEFAULTS, keep); saveSettings(); render(); }
  });

  window.addEventListener('hashchange', () => { const t = location.hash.slice(1); if ($('tab-' + t)) setTab(t); });
  loadAll({ und: true }).then(() => { const t = location.hash.slice(1); if (t && $('tab-' + t)) setTab(t); ideas.refresh(); });
  startLive();
  schedule();
}

// ================================================================== live feed (WebSocket ticks)
let liveFeed = null;
const liveMem = new Map(); // instrument -> { vol, day } for per-minute volume deltas
const memOf = k => { if (!liveMem.has(k)) liveMem.set(k, {}); return liveMem.get(k); };
const dirty = { fut: false, full: false };
let lastFull = 0, prevBars = 0, liveStatus = null;
const lastVals = {};

function startLive() {
  liveFeed = connectLive({
    getSub: () => {
      if (!st.meta) return null;
      let options = [];
      const atm = atmOf(st.chain);
      if (atm != null) {
        const ai = st.chain.strikes.findIndex(x => x.strike === atm);
        options = st.chain.strikes.slice(Math.max(0, ai - 3), ai + 4).flatMap(x => [x.ce?.securityId, x.pe?.securityId]).filter(x => x != null);
      }
      options = [...new Set([...options, ...ideas.openIds(st.und)])]; // stream LTP for open idea trades too
      return { und: st.und, expiry: st.expiry, options };
    },
    onTicks,
    onStatus: s => { liveStatus = s; renderLivePill(); },
    onMessage: m => ideas.onMessage(m),
  });
  setInterval(liveFrame, 250);
}

function onTicks(ticks) {
  const futId = st.meta?.future?.id, idxId = st.meta?.indexId;
  for (const t of ticks) {
    if (t.seg === 'NSE_FNO' && t.id === futId) { st.futTick = t; if (applyTick(st.c1, t, memOf('f' + t.id))) dirty.fut = true; continue; }
    if (t.seg === 'IDX_I' && t.id === 21) { st.vixTick = t; applyTick(st.vix1, t, memOf('vix')); dirty.full = true; continue; }
    if (t.seg === 'IDX_I' && t.id === idxId) { st.spotTick = t; continue; }
    if (t.seg !== 'NSE_FNO') continue;
    for (const s of st.chain?.strikes || []) for (const side of ['ce', 'pe']) {
      if (s[side]?.securityId === t.id) { s[side].ltp = t.ltp; if (t.oi) s[side].oi = t.oi; dirty.full = true; }
    }
    const o = st.ohlc?.options?.[t.id];
    if (o) { o.last_price = t.ltp; if (o.ohlc && t.high > 0) { o.ohlc.high = t.high; o.ohlc.low = t.low; } }
    if (st.straddle) {
      if (t.id === st.straddle.ceId) applyTick(st.straddle.ce, t, memOf('o' + t.id));
      if (t.id === st.straddle.peId) applyTick(st.straddle.pe, t, memOf('o' + t.id));
    }
  }
}

function liveFrame() {
  if (document.hidden) return;
  const now = Date.now();
  if (dirty.fut) {
    dirty.fut = false; dirty.full = true;
    if (st.tab === 'dash' && pc?.data) {
      const p = params();
      const c = resample(st.c1, st.tf);
      if (c.length !== prevBars) { prevBars = c.length; lastFull = now; dirty.full = false; render(); }
      else tickPriceChart(pc, c, computeAll(c, p), p.volTh);
    }
  }
  flashKpis();
  if (dirty.full && now - lastFull > 3000) { dirty.full = false; lastFull = now; render(); }
}

function flashKpis() {
  const set = (id, v, dp = 1) => {
    const el = $(id); if (!el || v == null || !(v > 0)) return;
    const prev = lastVals[id];
    el.textContent = num(v, dp);
    if (prev != null && v !== prev) {
      el.classList.remove('flash-up', 'flash-down'); void el.offsetWidth;
      el.classList.add(v > prev ? 'flash-up' : 'flash-down');
    }
    lastVals[id] = v;
  };
  set('kpiFut', st.futTick?.ltp); set('kpiVix', st.vixTick?.ltp, 2); set('kpiSpot', st.spotTick?.ltp);
  const el = $('kpiFutChg'), ltp = st.futTick?.ltp;
  if (el && ltp > 0) {
    const day = istDay(st.c1.at(-1)?.time ?? 0), pcl = st.c1.filter(k => istDay(k.time) < day).at(-1)?.close;
    if (pcl) { const ch = ltp - pcl; el.innerHTML = `<span class="${sgn(ch)}">${ch >= 0 ? '+' : ''}${num(ch)} (${pct(ch / pcl * 100)})</span>${st.futTick.bid ? ` <span class="muted">bid ${num(st.futTick.bid)} · ask ${num(st.futTick.ask)}</span>` : ''}`; }
  }
}

function renderLivePill() {
  const el = $('livePill'), s = liveStatus; if (!el || !s) return;
  const fresh = s.lastTick && Date.now() - s.lastTick < 5000;
  let txt, cls = 'pill', title = '';
  if (!s.connected) { txt = 'Feed offline'; cls += ' err'; }
  else if (s.error) { txt = 'Feed error'; cls += ' err'; title = s.error; }
  else if (fresh) { txt = `<i class="dot"></i>LIVE ${s.rate ? Math.round(s.rate) + '/s' : ''}`; cls += ' live'; }
  else if (s.feed === 'connected' || s.feed === 'demo') { txt = st.status?.marketOpen ? 'Feed · waiting for ticks' : 'Feed · market closed'; }
  else { txt = `Feed · ${s.feed}`; }
  el.className = cls; el.innerHTML = txt; el.title = title || `Dhan live feed: ${s.feed}`;
}

let timer = null;
function schedule() {
  clearInterval(timer);
  timer = setInterval(() => {
    if (!$('autoChk').checked || document.hidden) return;
    loadAll().then(() => st.tab === 'opt' && loadStraddle().then(render).catch(() => {}));
  }, Math.max(10, S.refreshSec) * 1000);
}
init();
