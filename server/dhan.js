// Thin Dhan API v2 client with per-endpoint rate limiting and the instrument master.
// Docs: https://dhanhq.co/docs/v2/  (base https://api.dhan.co/v2/)
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'https://api.dhan.co/v2';
const SCRIP_URL = 'https://images.dhan.co/api-data/api-scrip-master.csv';

export const INDEX_IDS = { NIFTY: 13, BANKNIFTY: 25, FINNIFTY: 27, 'INDIA VIX': 21, GIFTNIFTY: 5024 };

// ---------------------------------------------------------------- rate limiting
// Published limits: data APIs 5/s, market quote 1/s, option chain 1 per 3s. Calls run one at a time
// per bucket, spaced by an adaptive gap: a "too many requests" answer widens the gap and the call is
// retried after a back-off; every success narrows the gap back toward the base. High-priority work
// (live paper trading, charts on screen) jumps ahead of low-priority bulk jobs (market movers scan).
export class Limiter {
  constructor(gapMs, { maxGap = gapMs * 8, name = '' } = {}) {
    this.base = gapMs; this.gap = gapMs; this.maxGap = maxGap; this.name = name;
    this.next = 0; this.queue = []; this.busy = false;
    this.stats = { calls: 0, throttled: 0, retried: 0, failed: 0 };
  }
  run(fn, { prio = 'high' } = {}) {
    return new Promise((resolve, reject) => {
      const job = { fn, resolve, reject };
      if (prio === 'low') this.queue.push(job); else {
        const i = this.queue.findIndex(j => j.low); // high-priority jobs go ahead of every low one
        if (i < 0) this.queue.push(job); else this.queue.splice(i, 0, job);
      }
      job.low = prio === 'low';
      this.pump();
    });
  }
  backoff() { this.gap = Math.min(this.maxGap, Math.round(this.gap * 1.6)); this.stats.throttled++; }
  async pump() {
    if (this.busy) return;
    this.busy = true;
    while (this.queue.length) {
      const job = this.queue.shift();
      for (let attempt = 0; ; attempt++) {
        const wait = this.next - Date.now();
        if (wait > 0) await sleep(wait);
        this.next = Date.now() + this.gap;
        this.stats.calls++;
        try {
          const v = await job.fn();
          this.gap = Math.max(this.base, Math.round(this.gap * 0.97));
          job.resolve(v); break;
        } catch (e) {
          if (isThrottle(e) && attempt < 4) {
            this.backoff(); this.stats.retried++;
            this.next = Date.now() + Math.max(this.gap, 1000 * 2 ** attempt); // 1s, 2s, 4s, 8s
            continue;
          }
          if (isThrottle(e)) this.stats.failed++;
          job.reject(e); break;
        }
      }
    }
    this.busy = false;
  }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
export const isThrottle = e => e?.status === 429 || e?.body?.errorCode === 'DH-904' || /too many requests|rate limit|throttl/i.test(e?.message || '');
const limiters = {
  data: new Limiter(250, { maxGap: 2000, name: 'data' }),
  quote: new Limiter(1100, { maxGap: 5000, name: 'quote' }),
  chain: new Limiter(3100, { maxGap: 10000, name: 'chain' }),
  misc: new Limiter(100, { name: 'misc' }),
};
export const limiterStats = () => Object.fromEntries(Object.entries(limiters).map(([k, l]) => [k, { gapMs: l.gap, queued: l.queue.length, ...l.stats }]));

export class DhanError extends Error {
  constructor(msg, status, body) { super(msg); this.status = status; this.body = body; }
}

export function createDhan(getCreds) {
  async function call(method, endpoint, body, bucket = 'data', prio = 'high') {
    const { accessToken, clientId } = getCreds();
    if (!accessToken) throw new DhanError('No Dhan access token configured', 401);
    return limiters[bucket].run(async () => {
      const res = await fetch(BASE + endpoint, {
        method,
        headers: {
          'access-token': accessToken,
          'client-id': clientId || '',
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      let json;
      try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
      if (!res.ok || json?.status === 'failure' || json?.errorType) {
        const nested = json?.data && typeof json.data === 'object' ? Object.values(json.data).filter(v => typeof v === 'string').join('; ') : '';
        const msg = json?.errorMessage || json?.remarks?.error_message || json?.data?.errorMessage || nested || json?.raw || res.statusText;
        throw new DhanError(`Dhan ${endpoint}: ${msg}`, res.status, json);
      }
      return json;
    });
  }

  return {
    profile: () => call('GET', '/profile', null, 'misc'),

    // interval: '1' | '5' | '15' | '25' | '60'; dates 'YYYY-MM-DD HH:MM:SS' (IST)
    intraday: ({ securityId, exchangeSegment, instrument, interval = '1', oi = false, fromDate, toDate }) =>
      call('POST', '/charts/intraday', { securityId: String(securityId), exchangeSegment, instrument, interval: String(interval), oi, fromDate, toDate }),

    // dates 'YYYY-MM-DD'; toDate is non-inclusive
    daily: ({ securityId, exchangeSegment, instrument, expiryCode = 0, oi = false, fromDate, toDate }) =>
      call('POST', '/charts/historical', { securityId: String(securityId), exchangeSegment, instrument, expiryCode, oi, fromDate, toDate }),

    expiryList: (scrip, seg = 'IDX_I') =>
      call('POST', '/optionchain/expirylist', { UnderlyingScrip: scrip, UnderlyingSeg: seg }, 'chain'),

    optionChain: (scrip, expiry, seg = 'IDX_I') =>
      call('POST', '/optionchain', { UnderlyingScrip: scrip, UnderlyingSeg: seg, Expiry: expiry }, 'chain'),

    // body: { NSE_FNO: [ids], IDX_I: [ids] ... }
    ohlc: body => call('POST', '/marketfeed/ohlc', body, 'quote'),
    quote: body => call('POST', '/marketfeed/quote', body, 'quote'),
  };
}

// ---------------------------------------------------------------- normalisers
export function candlesFromDhan(json) {
  const d = json?.data ?? json;
  const ts = d?.timestamp || [];
  const out = [];
  for (let i = 0; i < ts.length; i++) {
    out.push({
      time: Math.floor(Number(ts[i])),
      open: +d.open[i], high: +d.high[i], low: +d.low[i], close: +d.close[i],
      volume: d.volume ? +d.volume[i] : 0,
      oi: d.open_interest ? +d.open_interest[i] : 0,
    });
  }
  return out;
}

const side = o => o ? ({
  securityId: o.security_id ?? o.securityId ?? null,
  ltp: +(o.last_price ?? 0),
  prevClose: +(o.previous_close_price ?? 0),
  oi: +(o.oi ?? 0),
  prevOi: +(o.previous_oi ?? 0),
  volume: +(o.volume ?? 0),
  prevVolume: +(o.previous_volume ?? 0),
  iv: +(o.implied_volatility ?? 0),
  delta: o.greeks ? +o.greeks.delta : null,
  theta: o.greeks ? +o.greeks.theta : null,
  avgPrice: +(o.average_price ?? 0),
}) : null;

export function chainFromDhan(json, underlying, expiry) {
  const d = json?.data ?? {};
  const strikes = Object.entries(d.oc || {}).map(([k, v]) => ({ strike: +k, ce: side(v.ce), pe: side(v.pe) }))
    .filter(s => s.ce || s.pe).sort((a, b) => a.strike - b.strike);
  return { underlying, expiry, spot: +(d.last_price ?? 0), strikes, ts: Date.now() };
}

// ---------------------------------------------------------------- instrument master
const todayIST = () => new Date(Date.now() + 19800e3).toISOString().slice(0, 10);

export async function loadScripMaster(dataDir) {
  const file = path.join(dataDir, `scrip-master-${todayIST()}.csv`);
  if (!fs.existsSync(file)) {
    for (const f of fs.readdirSync(dataDir)) if (f.startsWith('scrip-master-')) fs.unlinkSync(path.join(dataDir, f));
    const res = await fetch(SCRIP_URL);
    if (!res.ok) throw new Error('Could not download Dhan instrument master: ' + res.status);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const head = lines[0].split(',');
  const ix = n => head.indexOf(n);
  const c = {
    exch: ix('SEM_EXM_EXCH_ID'), seg: ix('SEM_SEGMENT'), id: ix('SEM_SMST_SECURITY_ID'), inst: ix('SEM_INSTRUMENT_NAME'),
    sym: ix('SEM_TRADING_SYMBOL'), lot: ix('SEM_LOT_UNITS'), exp: ix('SEM_EXPIRY_DATE'), strike: ix('SEM_STRIKE_PRICE'),
    opt: ix('SEM_OPTION_TYPE'), series: ix('SEM_SERIES'), name: ix('SM_SYMBOL_NAME'), custom: ix('SEM_CUSTOM_SYMBOL'),
  };
  const today = todayIST();
  const futidx = [], futstk = [], optidx = [], futcom = [], equity = new Map();
  for (let i = 1; i < lines.length; i++) {
    const r = lines[i].split(',');
    if (r[c.exch] === 'MCX' && r[c.inst] === 'FUTCOM') { // commodity futures (global cues: crude, gold, ...)
      const expiry = (r[c.exp] || '').slice(0, 10);
      if (expiry >= today) futcom.push({ id: +r[c.id], symbol: r[c.sym], underlying: r[c.sym].split('-')[0], expiry, lot: +r[c.lot] });
      continue;
    }
    if (r[c.exch] !== 'NSE') continue;
    const inst = r[c.inst];
    if (inst !== 'FUTIDX' && inst !== 'FUTSTK' && inst !== 'OPTIDX' && inst !== 'EQUITY') continue;
    const sym = r[c.sym];
    if (/NSETEST/.test(sym)) continue;
    if (inst === 'EQUITY') { if (r[c.series] === 'EQ') equity.set(sym, { id: +r[c.id], name: r[c.custom] }); continue; }
    const expiry = (r[c.exp] || '').slice(0, 10);
    if (expiry < today) continue;
    const row = { id: +r[c.id], symbol: sym, underlying: sym.split('-')[0], expiry, lot: +r[c.lot] };
    if (inst === 'FUTIDX') futidx.push(row);
    else if (inst === 'FUTSTK') futstk.push(row);
    else optidx.push({ ...row, strike: +r[c.strike], type: r[c.opt] });
  }
  const byExp = (a, b) => a.expiry.localeCompare(b.expiry);
  futidx.sort(byExp); futstk.sort(byExp); futcom.sort(byExp);
  return {
    date: today,
    nearFuture(und) { return futidx.find(f => f.underlying === und) || null; },
    commodityFuture(sym) { return futcom.find(f => f.underlying === sym) || null; },
    stockFutures() {
      const seen = new Map();
      for (const f of futstk) if (!seen.has(f.underlying)) seen.set(f.underlying, f);
      return [...seen.values()];
    },
    equity(sym) { return equity.get(sym) || null; },
    option(und, expiry, strike, type) {
      return optidx.find(o => o.underlying === und && o.expiry === expiry && o.strike === strike && o.type === type) || null;
    },
  };
}
