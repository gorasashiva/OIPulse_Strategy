// API server: keeps the Dhan token server-side, proxies/normalises Dhan v2 data,
// records Trending-OI snapshots during market hours, and serves the built app.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDhan, candlesFromDhan, chainFromDhan, loadScripMaster, INDEX_IDS, DhanError, limiterStats } from './dhan.js';
import * as demo from './demo.js';
import { attachLiveHub, REQ } from './feed.js';
import { runOptionIdeas } from '../src/optionIdeas.js';
import { createPaperTrader } from './paper.js';
import { fetchGlobalCues } from './globalCues.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
fs.mkdirSync(DATA, { recursive: true });

const creds = {
  accessToken: (process.env.DHAN_ACCESS_TOKEN || '').trim(),
  clientId: (process.env.DHAN_CLIENT_ID || '').trim(),
  forceDemo: process.env.DEMO === '1',
};
const dhan = createDhan(() => creds);
const isDemo = () => creds.forceDemo || !creds.accessToken;
const UNDERLYINGS = ['NIFTY', 'BANKNIFTY', 'FINNIFTY'];
const DEMO_FUT = { NIFTY: 900001, BANKNIFTY: 900002, FINNIFTY: 900003 };

// ---------------------------------------------------------------- helpers
const IST = 19800e3;
const istNow = () => new Date(Date.now() + IST);
const istDate = (d = istNow()) => d.toISOString().slice(0, 10);
const istStamp = (d = istNow()) => d.toISOString().slice(0, 19).replace('T', ' ');
const daysAgo = n => new Date(Date.now() + IST - n * 864e5);
function marketOpen() {
  const d = istNow(), wd = d.getUTCDay(), m = d.getUTCHours() * 60 + d.getUTCMinutes();
  return wd > 0 && wd < 6 && m >= 555 && m <= 931;
}
// keep only regular-session bars (09:15–15:29 IST); Dhan also returns post-close bars
const inSession = k => { const m = Math.floor(((k.time + 19800) % 86400) / 60); return m >= 555 && m < 930; };
const sessionOnly = arr => arr.filter(inSession);
const ttlCache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = ttlCache.get(key);
  if (hit?.p) return hit.p;                                  // request already in flight
  if (hit && Date.now() - hit.t < ttlMs) return hit.v;
  const p = fn().then(
    v => { ttlCache.set(key, { t: Date.now(), v }); return v; },
    err => { if (hit) ttlCache.set(key, hit); else ttlCache.delete(key); throw err; });
  ttlCache.set(key, { ...hit, p });
  return p;
}
function checkUnd(und) {
  if (!UNDERLYINGS.includes(und)) throw Object.assign(new Error('Unknown underlying ' + und), { status: 400 });
  return und;
}

let scripPromise = null;
function scrip() {
  if (!scripPromise || scripPromise.date !== istDate()) {
    scripPromise = loadScripMaster(DATA).catch(e => { scripPromise = null; throw e; });
    scripPromise.date = istDate();
  }
  return scripPromise;
}
async function nearFuture(und) {
  const f = (await scrip()).nearFuture(und);
  if (!f) throw new Error(`No current ${und} futures contract in the instrument master`);
  return f;
}

// ---------------------------------------------------------------- data access (live or demo)
async function intraday(und, kind, days) {
  if (isDemo()) return kind === 'vix' ? demo.vix1m(days) : kind === 'index' ? demo.index1m(und, days) : demo.futures1m(und, days);
  let req;
  if (kind === 'vix') req = { securityId: INDEX_IDS['INDIA VIX'], exchangeSegment: 'IDX_I', instrument: 'INDEX' };
  else if (kind === 'index') req = { securityId: INDEX_IDS[und], exchangeSegment: 'IDX_I', instrument: 'INDEX' };
  else req = { securityId: (await nearFuture(und)).id, exchangeSegment: 'NSE_FNO', instrument: 'FUTIDX', oi: true };
  const span = Math.min(30, Math.ceil(days * 7 / 5) + 2);
  return cached(`i|${und}|${kind}|${days}`, 15e3, async () => sessionOnly(candlesFromDhan(await dhan.intraday({
    ...req, interval: '1', fromDate: istDate(daysAgo(span)) + ' 09:15:00', toDate: istStamp(),
  }))));
}

async function dailyBars(und, kind, days) {
  if (isDemo()) return demo.daily(kind === 'vix' ? 'INDIA VIX' : und, days);
  let req;
  if (kind === 'index') req = { securityId: INDEX_IDS[und], exchangeSegment: 'IDX_I', instrument: 'INDEX' };
  else req = { securityId: (await nearFuture(und)).id, exchangeSegment: 'NSE_FNO', instrument: 'FUTIDX', oi: true };
  return cached(`d|${und}|${kind}|${days}`, 10 * 60e3, async () => candlesFromDhan(await dhan.daily({
    ...req, fromDate: istDate(daysAgo(Math.ceil(days * 1.5))), toDate: istDate(daysAgo(-1)),
  })));
}

// after 15:30 IST on expiry day the contract is done: default to the next expiry
const liveExpiry = d => { const now = istNow(); return d > istDate() || (d === istDate() && now.getUTCHours() * 60 + now.getUTCMinutes() <= 930); };
async function expiries(und) {
  if (isDemo()) return demo.expiries().filter(liveExpiry);
  const all = await cached(`e|${und}`, 30 * 60e3, async () => {
    const j = await dhan.expiryList(INDEX_IDS[und]);
    return (j.data || []).filter(d => d >= istDate()).sort();
  });
  return all.filter(liveExpiry);
}

async function chain(und, expiry) {
  if (isDemo()) return demo.optionChain(und, expiry);
  return cached(`c|${und}|${expiry}`, 20e3, async () => chainFromDhan(await dhan.optionChain(INDEX_IDS[und], expiry), und, expiry));
}

// ---------------------------------------------------------------- Trending OI recorder
const trend = new Map(); // key und|expiry -> { snaps: [], lastReq }
const trendFile = key => path.join(DATA, `trend-${istDate()}-${key.replace('|', '_')}.json`);
function trendEntry(key) {
  let e = trend.get(key);
  if (!e || e.date !== istDate()) {
    let snaps = [];
    try { snaps = JSON.parse(fs.readFileSync(trendFile(key), 'utf8')); } catch {}
    e = { snaps, lastReq: Date.now(), date: istDate() };
    trend.set(key, e);
  }
  return e;
}
function recordSnapshot(key, c) {
  const e = trendEntry(key);
  const t = Math.floor(c.ts / 1000);
  if (e.snaps.length && t - e.snaps.at(-1).t < 50) return;
  const atmIdx = c.strikes.reduce((b, s, i) => Math.abs(s.strike - c.spot) < Math.abs(c.strikes[b].strike - c.spot) ? i : b, 0);
  const strikes = {};
  for (const s of c.strikes.slice(Math.max(0, atmIdx - 12), atmIdx + 13)) strikes[s.strike] = [s.ce?.oi || 0, s.pe?.oi || 0];
  // first snapshot of the day also stores previous-day OI as a baseline
  if (!e.snaps.length) {
    const base = {};
    for (const s of c.strikes.slice(Math.max(0, atmIdx - 12), atmIdx + 13)) base[s.strike] = [s.ce?.prevOi || 0, s.pe?.prevOi || 0];
    e.baseline = base;
  }
  e.snaps.push({ t, spot: c.spot, strikes });
  fs.writeFile(trendFile(key), JSON.stringify(e.snaps), () => {});
}
setInterval(async () => {
  if (isDemo() || !marketOpen()) return;
  for (const [key, e] of trend) {
    if (Date.now() - e.lastReq > 15 * 60e3) continue; // only underlyings someone is watching
    const [und, expiry] = key.split('|');
    try { recordSnapshot(key, await chain(und, expiry)); } catch (err) { console.warn('[trend]', err.message); }
  }
}, 60e3);

// ---------------------------------------------------------------- Market movers (F&O stocks)
let moversJob = null;
async function runMovers() {
  const s = await scrip();
  const futs = s.stockFutures();
  const job = { status: 'running', progress: 0, total: futs.length, rows: [], started: Date.now(), date: istDate() };
  moversJob = job;
  const histFile = path.join(DATA, `movers-daily-${istDate()}.json`);
  let hist = {};
  try { hist = JSON.parse(fs.readFileSync(histFile, 'utf8')); } catch {}
  const today = istDate();
  for (const f of futs) {
    if (!hist[f.underlying]?.length) {
      try {
        const bars = candlesFromDhan(await dhan.daily({ securityId: f.id, exchangeSegment: 'NSE_FNO', instrument: 'FUTSTK', oi: true, fromDate: istDate(daysAgo(45)), toDate: today }, { prio: 'low' }));
        hist[f.underlying] = bars.filter(b => istDate(new Date(b.time * 1000 + IST)) < today);
      } catch (e) { if (e.status !== 400) console.warn('[movers]', f.underlying, e.message); } // not stored, so the next scan retries it
    }
    job.progress++;
  }
  fs.writeFileSync(histFile, JSON.stringify(hist));
  const quotes = {};
  for (let i = 0; i < futs.length; i += 900) {
    const j = await dhan.quote({ NSE_FNO: futs.slice(i, i + 900).map(f => f.id) });
    Object.assign(quotes, j?.data?.NSE_FNO || {});
  }
  job.rows = futs.map(f => {
    const q = quotes[f.id], h = hist[f.underlying] || [];
    if (!q || !h.length) return null;
    const prev = h.at(-1), ltp = +q.last_price;
    let up = 0, dn = 0;
    for (let k = 1, hi = -Infinity, lo = Infinity; k <= h.length; k++) {
      hi = Math.max(hi, h.at(-k).high); lo = Math.min(lo, h.at(-k).low);
      if (ltp > hi && up === k - 1) up = k;
      if (ltp < lo && dn === k - 1) dn = k;
    }
    return {
      symbol: f.underlying, ltp, prevClose: prev.close, open: +q.ohlc?.open, high: +q.ohlc?.high, low: +q.ohlc?.low,
      chgPct: (ltp - prev.close) / prev.close * 100, oiChgPct: prev.oi ? (+q.oi - prev.oi) / prev.oi * 100 : 0,
      volume: +q.volume || 0, breakoutHighDays: up, breakoutLowDays: dn,
    };
  }).filter(Boolean);
  job.status = 'done';
  job.finished = Date.now();
}

// ---------------------------------------------------------------- routes
const app = express();
app.use(express.json());
const h = fn => async (req, res) => {
  try { res.json(await fn(req, res)); }
  catch (e) {
    const status = e.status && e.status >= 400 && e.status < 600 ? e.status : 500;
    console.error('[api]', req.path, e.message);
    res.status(status).json({ error: e.message, dhan: e instanceof DhanError ? e.body : undefined });
  }
};

app.get('/api/status', h(async () => {
  const out = { mode: isDemo() ? 'demo' : 'live', hasToken: !!creds.accessToken, clientId: creds.clientId ? creds.clientId.replace(/.(?=.{3})/g, '•') : '', marketOpen: marketOpen(), serverTime: Date.now() };
  if (!isDemo()) {
    try { const p = await cached('profile', 5 * 60e3, () => dhan.profile()); out.profile = { dhanClientId: p.dhanClientId, tokenValidity: p.tokenValidity, dataPlan: p.dataPlan, dataValidity: p.dataValidity }; }
    catch (e) { out.error = e.message; }
    out.feed = hub?.status();
    out.limits = limiterStats();
  }
  return out;
}));

app.post('/api/config', h(async req => {
  const { accessToken, clientId, demo: d } = req.body || {};
  if (typeof accessToken === 'string') creds.accessToken = accessToken.trim();
  if (typeof clientId === 'string') creds.clientId = clientId.trim();
  if (typeof d === 'boolean') creds.forceDemo = d;
  ttlCache.clear();
  hub?.restart();
  return { ok: true, mode: isDemo() ? 'demo' : 'live' };
}));

app.get('/api/meta', h(async req => {
  const und = checkUnd(req.query.und);
  const out = { underlying: und, indexId: INDEX_IDS[und], expiries: await expiries(und) };
  if (isDemo()) out.future = { id: DEMO_FUT[und], symbol: `${und}-DEMO-FUT`, expiry: out.expiries.at(-1), lot: und === 'NIFTY' ? 65 : und === 'BANKNIFTY' ? 30 : 60 };
  else out.future = await nearFuture(und);
  return out;
}));

app.get('/api/candles', h(async req => {
  const und = checkUnd(req.query.und), kind = ['fut', 'index', 'vix'].includes(req.query.kind) ? req.query.kind : 'fut';
  const days = Math.min(20, Math.max(1, +req.query.days || 5));
  return { candles: await intraday(und, kind, days) };
}));

app.get('/api/daily', h(async req => {
  const und = checkUnd(req.query.und), kind = req.query.kind === 'index' ? 'index' : 'fut';
  return { candles: await dailyBars(und, kind, Math.min(250, +req.query.days || 120)) };
}));

app.get('/api/chain', h(async req => {
  const und = checkUnd(req.query.und);
  const expiry = req.query.expiry || (await expiries(und))[0];
  const c = await chainWithIds(und, expiry);
  if (!isDemo()) { const key = `${und}|${expiry}`; trendEntry(key).lastReq = Date.now(); if (marketOpen()) recordSnapshot(key, c); }
  return c;
}));

app.get('/api/trending', h(async req => {
  const und = checkUnd(req.query.und);
  const expiry = req.query.expiry || (await expiries(und))[0];
  if (isDemo()) return { snaps: demo.trendingSeries(und, expiry), recording: true, demo: true };
  const e = trendEntry(`${und}|${expiry}`);
  e.lastReq = Date.now();
  return { snaps: e.snaps, baseline: e.baseline || null, recording: marketOpen() };
}));

function optionCandles(und, expiry, id, ttl = 20e3) {
  if (isDemo()) return demo.option1m(id, und, expiry);
  return cached(`o|${id}`, ttl, async () => sessionOnly(candlesFromDhan(await dhan.intraday({
    securityId: id, exchangeSegment: 'NSE_FNO', instrument: 'OPTIDX', interval: '1', oi: true,
    fromDate: istDate(daysAgo(6)) + ' 09:15:00', toDate: istStamp(),
  }))));
}
async function chainWithIds(und, expiry) {
  const c = await chain(und, expiry);
  if (!isDemo() && c.strikes.some(x => (x.ce && x.ce.securityId == null) || (x.pe && x.pe.securityId == null))) {
    const m = await scrip(); // fill option security IDs from the instrument master if the chain omits them
    for (const x of c.strikes) for (const [k, t] of [['ce', 'CE'], ['pe', 'PE']]) if (x[k] && x[k].securityId == null) x[k].securityId = m.option(und, expiry, x.strike, t)?.id ?? null;
  }
  return c;
}

app.get('/api/option-candles', h(async req => {
  const und = checkUnd(req.query.und);
  const ids = String(req.query.ids || '').split(',').filter(Boolean).slice(0, 4).map(Number);
  const expiry = req.query.expiry || (await expiries(und))[0];
  const out = {};
  for (const id of ids) out[id] = await optionCandles(und, expiry, id);
  return { candles: out };
}));

// Option-buying ideas (live during the session, a backtest after it). Option candles are cached 60s
// here so the ~15 option requests behind one run stay well inside Dhan's data rate limit.
app.get('/api/option-ideas', h(async req => {
  const und = checkUnd(req.query.und);
  const expiry = req.query.expiry || (await expiries(und))[0];
  const day = /^\d{4}-\d{2}-\d{2}$/.test(req.query.day || '') ? req.query.day : null;
  const settings = {};
  for (const k of ['volTh', 'gapMinPts']) if (+req.query[k] > 0) settings[k] = +req.query[k];
  const live = marketOpen() && (!day || day === istDate());
  const key = `oi|${und}|${expiry}|${day}|${JSON.stringify(settings)}`;
  return cached(key, live ? 30e3 : 10 * 60e3, async () => {
    const [fut1, spot1, ch, meta] = [await intraday(und, 'fut', 7), await intraday(und, 'index', 7), await chainWithIds(und, expiry), isDemo() ? null : await nearFuture(und)];
    const lot = meta?.lot ?? (und === 'NIFTY' ? 65 : und === 'BANKNIFTY' ? 30 : 60);
    return runOptionIdeas({ und, day, lot, expiry, fut1, spot1, chain: ch, settings, live, getOpt: id => optionCandles(und, expiry, id, 60e3) });
  });
}));

app.get('/api/ohlc', h(async req => {
  const und = checkUnd(req.query.und);
  const ids = String(req.query.ids || '').split(',').filter(Boolean).slice(0, 200).map(Number);
  const expiry = req.query.expiry || (await expiries(und))[0];
  if (isDemo()) {
    const f = demo.futures1m(und, 2), last = f.at(-1);
    const day = f.filter(k => new Date((k.time + 19800) * 1000).toISOString().slice(0, 10) === new Date((last.time + 19800) * 1000).toISOString().slice(0, 10));
    return { options: demo.ohlcFor(ids, und, expiry), future: { last_price: last.close, ohlc: { open: day[0].open, high: Math.max(...day.map(k => k.high)), low: Math.min(...day.map(k => k.low)) } } };
  }
  const fut = await nearFuture(und);
  const j = await cached(`q|${und}|${ids.join()}`, 5e3, () => dhan.ohlc({ NSE_FNO: [fut.id, ...ids] }));
  const d = j?.data?.NSE_FNO || {};
  const options = {};
  for (const id of ids) if (d[id]) options[id] = d[id];
  return { options, future: d[fut.id] || null };
}));

app.get('/api/movers', h(async req => {
  if (isDemo()) return { status: 'done', rows: demo.movers(), demo: true };
  if (req.query.start === '1' && (!moversJob || moversJob.status !== 'running') && (!moversJob || moversJob.date !== istDate() || Date.now() - (moversJob.finished || 0) > 60e3)) {
    runMovers().catch(e => { moversJob = { status: 'error', error: e.message, rows: [] }; });
  }
  return moversJob || { status: 'idle', rows: [] };
}));

// serve the production build if present
const dist = path.join(ROOT, 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^\/(?!api).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

const PORT = +process.env.PORT || 8787;
const server = app.listen(PORT, () => {
  console.log(`Dhan mentor dashboard API on http://localhost:${PORT}  (mode: ${isDemo() ? 'DEMO - no token' : 'LIVE'})`);
  if (fs.existsSync(dist)) console.log(`Open http://localhost:${PORT} in your browser`);
});

// ---------------------------------------------------------------- live feed over WebSocket (/ws)
const demoMap = new Map(); // demo option id -> { und, expiry }
async function resolveSubscription(m) {
  const und = checkUnd(m.und);
  const opts = (Array.isArray(m.options) ? m.options : []).slice(0, 60).map(Number).filter(Number.isFinite);
  const items = [
    { seg: 'IDX_I', id: INDEX_IDS[und], code: REQ.TICKER, role: 'index' },
    { seg: 'IDX_I', id: INDEX_IDS['INDIA VIX'], code: REQ.TICKER, role: 'vix' },
  ];
  if (isDemo()) items.push({ seg: 'NSE_FNO', id: DEMO_FUT[und], code: REQ.FULL, role: 'future' });
  else items.push({ seg: 'NSE_FNO', id: (await nearFuture(und)).id, code: REQ.FULL, role: 'future' });
  for (const id of opts) { items.push({ seg: 'NSE_FNO', id, code: REQ.QUOTE, role: 'option' }); if (isDemo()) demoMap.set(id, { und, expiry: m.expiry }); }
  return items;
}
function demoSeed(seg, id) {
  if (seg === 'IDX_I') {
    if (id === INDEX_IDS['INDIA VIX']) return demo.vix1m(1).at(-1)?.close;
    const und = Object.keys(INDEX_IDS).find(k => INDEX_IDS[k] === id);
    return und ? demo.index1m(und, 1).at(-1)?.close : null;
  }
  const und = Object.keys(DEMO_FUT).find(k => DEMO_FUT[k] === id);
  if (und) return demo.futures1m(und, 1).at(-1)?.close;
  const o = demoMap.get(id);
  return o ? demo.option1m(id, o.und, o.expiry || demo.expiries()[0]).at(-1)?.close : null;
}
const hub = attachLiveHub(server, { getCreds: () => creds, isDemo, resolve: resolveSubscription, seedPrice: demoSeed });

// ---------------------------------------------------------------- global cues (Dhan: GIFT NIFTY + MCX; Yahoo: the rest)
app.get('/api/global-cues', h(async req => cached('globalCues', req.query.fresh === '1' ? 5e3 : 90e3, () => fetchGlobalCues({
  dhan: isDemo() ? null : dhan,
  scrip,
  giftCandles: async () => candlesFromDhan(await dhan.intraday({
    securityId: INDEX_IDS.GIFTNIFTY, exchangeSegment: 'IDX_I', instrument: 'INDEX', interval: '5',
    fromDate: istDate(daysAgo(4)) + ' 00:00:00', toDate: istStamp(),
  })),
  niftySpot: async () => {
    const j = await dhan.ohlc({ IDX_I: [INDEX_IDS.NIFTY] });
    return { last: +j?.data?.IDX_I?.[INDEX_IDS.NIFTY]?.last_price, marketOpen: marketOpen() };
  },
}))));

// ---------------------------------------------------------------- live paper trading of the option ideas
const paper = createPaperTrader({
  dataDir: DATA, hub, marketOpen, isDemo,
  getInputs: async und => {
    const expiry = (await expiries(und))[0];
    const fut = isDemo() ? { id: DEMO_FUT[und], lot: und === 'NIFTY' ? 65 : und === 'BANKNIFTY' ? 30 : 60 } : await nearFuture(und);
    const ch=await chainWithIds(und, expiry);
    if (isDemo()) for (const strike of ch.strikes) {
      for (const leg of [strike.ce,strike.pe]) if (leg?.securityId) demoMap.set(leg.securityId,{und,expiry});
    }
    return {
      expiry, lot: fut.lot, futId: fut.id,
      fut1: await intraday(und, 'fut', 7), spot1: await intraday(und, 'index', 7), chain: ch,
      getOpt: id => optionCandles(und, expiry, id, 30e3),
    };
  },
});
app.get('/api/paper/comparison', h(async req => {
  const cost=Number(req.query.cost || 0);
  if (!Number.isFinite(cost) || cost<0 || cost>1000000) throw Object.assign(new Error('Invalid cost'),{status:400});
  return paper.comparison(cost);
}));
app.get('/api/paper', h(async req => /^\d{4}-\d{2}-\d{2}$/.test(req.query.date || '') ? paper.day(req.query.date) : { ...paper.snapshot(), days: paper.days() }));
app.post('/api/paper/config', h(async req => paper.configure(req.body || {})));
app.post('/api/paper/exit', h(async req => paper.exitNow(String(req.body?.id || ''))));
