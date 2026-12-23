// Synthetic market data so the dashboard can be explored without a Dhan token.
// Deterministic per underlying + date so refreshes are stable.

const CFG = {
  NIFTY: { base: 26000, step: 50, vol1m: 40000, oi: 14e6, sigma: 0.00045 },
  BANKNIFTY: { base: 59000, step: 100, vol1m: 16000, oi: 2.4e6, sigma: 0.0006 },
  FINNIFTY: { base: 27600, step: 50, vol1m: 6000, oi: 0.9e6, sigma: 0.0005 },
};
const IST = 19800;

function rng(seedStr) {
  let h = 1779033703 ^ seedStr.length;
  for (let i = 0; i < seedStr.length; i++) { h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const gauss = r => { const u = 1 - r(), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

function tradingDays(n) {
  const days = [];
  const now = new Date(Date.now() + IST * 1000);
  let d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  // before 09:15 IST today, today's session hasn't started
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  if (mins < 555) d = new Date(d - 864e5);
  while (days.length < n) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) days.unshift(d.toISOString().slice(0, 10));
    d = new Date(d - 864e5);
  }
  return days;
}
const sessionStart = day => Date.parse(day + 'T03:45:00Z') / 1000; // 09:15 IST in UTC epoch
const nowEpoch = () => Math.floor(Date.now() / 1000);

const cache = new Map();
function memo(key, fn) { if (!cache.has(key)) { if (cache.size > 50) cache.clear(); cache.set(key, fn()); } return cache.get(key); }

// ---------------------------------------------------------------- futures path
// One 20-day path per underlying; every caller slices from it so all views agree.
export function futures1m(und, nDays = 5) {
  const all = futuresPath(und);
  const keep = new Set(tradingDays(Math.min(20, nDays)));
  return all.filter(k => keep.has(new Date((k.time + IST) * 1000).toISOString().slice(0, 10)));
}
function futuresPath(und) {
  const days = tradingDays(20);
  return memo(`f|${und}|${days.join()}|${Math.floor(nowEpoch() / 60)}`, () => {
    const c = CFG[und] || CFG.NIFTY;
    const r = rng(und + days[0]);
    let price = c.base * (0.97 + r() * 0.06), oi = c.oi;
    const out = [];
    for (const day of days) {
      const start = sessionStart(day);
      price *= 1 + gauss(r) * 0.004; // overnight gap
      let drift = 0, regimeLeft = 0, oiBias = 0;
      for (let m = 0; m < 375; m++) {
        const t = start + m * 60;
        if (t > nowEpoch()) break;
        if (regimeLeft-- <= 0) { regimeLeft = 25 + Math.floor(r() * 70); drift = (r() - 0.5) * c.sigma * 0.9; oiBias = r() < 0.5 ? 1 : -1; }
        const morning = m < 30 ? 1.8 : m > 345 ? 1.4 : 1;
        const ret = drift + gauss(r) * c.sigma * morning;
        const open = r() < 0.06 ? price * (1 + gauss(r) * c.sigma * 1.5) : price; // occasional 1-min gaps
        const close = open * (1 + ret);
        const high = Math.max(open, close) * (1 + Math.abs(gauss(r)) * c.sigma * 0.5);
        const low = Math.min(open, close) * (1 - Math.abs(gauss(r)) * c.sigma * 0.5);
        const intensity = 1 + 4 * Math.abs(ret) / c.sigma / 3;
        const volume = Math.round(c.vol1m * morning * (0.4 + r() * 0.9) * intensity * (r() < 0.04 ? 3 : 1));
        oi = Math.max(c.oi * 0.5, oi * (1 + oiBias * Math.abs(ret) * 2 + gauss(r) * 0.0004));
        const tick = und === 'NIFTY' ? 0.1 : 0.2;
        const rd = v => Math.round(v / tick) * tick;
        out.push({ time: t, open: rd(open), high: rd(high), low: rd(low), close: rd(close), volume, oi: Math.round(oi) });
        price = close;
      }
    }
    return out;
  });
}

export function index1m(und, nDays = 5) {
  if (und === 'INDIA VIX') return vix1m(nDays);
  return futures1m(und, nDays).map(k => {
    const basis = k.close * 0.0012;
    return { time: k.time, open: k.open - basis, high: k.high - basis, low: k.low - basis, close: k.close - basis, volume: 0, oi: 0 };
  });
}

export function vix1m(nDays = 5) {
  const keep = new Set(tradingDays(Math.min(20, nDays)));
  return vixPath().filter(k => keep.has(new Date((k.time + IST) * 1000).toISOString().slice(0, 10)));
}
function vixPath() {
  const nf = futuresPath('NIFTY');
  const r = rng('vix' + nf[0]?.time);
  let v = 12 + r() * 3;
  return nf.map((k, i) => {
    const ret = i ? (k.close - nf[i - 1].close) / nf[i - 1].close : 0;
    const open = v;
    v = Math.max(9, v * (1 - ret * 18 + gauss(r) * 0.002) + (13.5 - v) * 0.002);
    return { time: k.time, open, high: Math.max(open, v) * 1.002, low: Math.min(open, v) * 0.998, close: v, volume: 0, oi: 0 };
  });
}

export function daily(und, nDays = 120) {
  const intraday = und === 'INDIA VIX' ? vix1m(5) : futures1m(und, 5);
  const byDay = new Map();
  for (const k of intraday) {
    const day = new Date((k.time + IST) * 1000).toISOString().slice(0, 10);
    const d = byDay.get(day);
    if (!d) byDay.set(day, { time: Date.parse(day) / 1000, open: k.open, high: k.high, low: k.low, close: k.close, volume: k.volume, oi: k.oi });
    else { d.high = Math.max(d.high, k.high); d.low = Math.min(d.low, k.low); d.close = k.close; d.volume += k.volume; d.oi = k.oi; }
  }
  const recent = [...byDay.values()];
  const r = rng('daily' + und);
  const out = [];
  let p = recent[0]?.open || 1000, t = recent[0]?.time || nowEpoch();
  for (let i = 0; i < nDays - recent.length; i++) {
    t -= 864e2; if ([0, 6].includes(new Date(t * 1000).getUTCDay())) { i--; continue; }
    const o = p / (1 + gauss(r) * 0.009);
    const hi = Math.max(o, p) * (1 + r() * 0.006), lo = Math.min(o, p) * (1 - r() * 0.006);
    out.unshift({ time: t, open: o, high: hi, low: lo, close: p, volume: 0, oi: recent[0]?.oi || 0 });
    p = o;
  }
  return [...out, ...recent];
}

// ---------------------------------------------------------------- options
const ncdf = x => { const t = 1 / (1 + 0.2316419 * Math.abs(x)); const d = 0.3989423 * Math.exp(-x * x / 2); const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; };
function bs(S, K, T, iv, type) {
  T = Math.max(T, 1 / (365 * 24 * 12)); const s = iv / 100, d1 = (Math.log(S / K) + 0.5 * s * s * T) / (s * Math.sqrt(T)), d2 = d1 - s * Math.sqrt(T);
  return type === 'CE' ? S * ncdf(d1) - K * ncdf(d2) : K * ncdf(-d2) - S * ncdf(-d1);
}
export function expiries() {
  const out = []; let d = new Date(Date.now() + IST * 1000);
  while (out.length < 4) { if (d.getUTCDay() === 2) out.push(d.toISOString().slice(0, 10)); d = new Date(+d + 864e5); }
  return out;
}
const yearsTo = (expiry, t) => Math.max(0, (Date.parse(expiry + 'T10:00:00Z') / 1000 - t) / (365 * 864e2));
const ivFor = (K, S, type, vix) => vix * (type === 'PE' ? 1.06 : 0.97) + Math.abs(K / S - 1) * 80;

export function optionChain(und, expiry) {
  const c = CFG[und] || CFG.NIFTY;
  const f = futures1m(und, 2);
  const last = f.at(-1), lastDayStart = sessionStart(new Date((last.time + IST) * 1000).toISOString().slice(0, 10));
  const prevClose = [...f].reverse().find(k => k.time < lastDayStart)?.close ?? f[0].open;
  const spot = last.close / 1.0012, prevSpot = prevClose / 1.0012;
  const vix = vix1m(2).at(-1).close;
  const atm = Math.round(spot / c.step) * c.step;
  const r = rng('oc' + und + expiry + lastDayStart);
  const move = (spot - prevSpot) / prevSpot;
  const strikes = [];
  for (let i = -15; i <= 15; i++) {
    const K = atm + i * c.step;
    const mk = (type) => {
      const iv = ivFor(K, spot, type, vix);
      const ltp = Math.max(0.05, bs(spot, K, yearsTo(expiry, last.time), iv, type));
      const pc = Math.max(0.05, bs(prevSpot, K, yearsTo(expiry, last.time - 86400), ivFor(K, prevSpot, type, vix), type));
      const otm = type === 'CE' ? (K - spot) / c.step : (spot - K) / c.step;
      const base = c.oi * 3 * Math.exp(-Math.pow((otm - 3) / 5, 2)) * (K % (c.step * 10) === 0 ? 1.8 : 1) * (0.7 + r() * 0.6);
      const writersPressure = type === 'CE' ? -move * 40 : move * 40;
      const oi = Math.round(base * (1 + writersPressure + (r() - 0.5) * 0.3));
      const prevOi = Math.round(base);
      return {
        securityId: K * 10 + (type === 'CE' ? 1 : 2), ltp: +ltp.toFixed(2), prevClose: +pc.toFixed(2), oi: Math.max(0, oi), prevOi,
        volume: Math.round(base * (2 + r() * 6)), prevVolume: Math.round(base * 4), iv: +iv.toFixed(2),
        delta: null, theta: null, avgPrice: +ltp.toFixed(2),
      };
    };
    strikes.push({ strike: K, ce: mk('CE'), pe: mk('PE') });
  }
  return { underlying: und, expiry, spot: +spot.toFixed(2), strikes, ts: Date.now(), demo: true };
}

export function option1m(securityId, und, expiry) {
  const K = Math.floor(securityId / 10), type = securityId % 10 === 1 ? 'CE' : 'PE';
  const vixArr = vix1m(5);
  return index1m(und, 5).map((k, i) => {
    const vix = vixArr[i]?.close ?? 13, T = yearsTo(expiry, k.time);
    const px = S => Math.max(0.05, bs(S, K, T, ivFor(K, S, type, vix), type));
    const o = px(k.open), c = px(k.close), h = Math.max(o, c, px(type === 'CE' ? k.high : k.low)), l = Math.min(o, c, px(type === 'CE' ? k.low : k.high));
    return { time: k.time, open: o, high: h, low: l, close: c, volume: Math.round(2000 + Math.abs(c - o) * 3000), oi: 0 };
  });
}

export function ohlcFor(ids, und, expiry) {
  const out = {};
  for (const id of ids) {
    const all = option1m(+id, und, expiry);
    const lastDay = new Date((all.at(-1).time + IST) * 1000).toISOString().slice(0, 10);
    const start = sessionStart(lastDay);
    const today = all.filter(k => k.time >= start), prev = all.filter(k => k.time < start);
    if (!today.length) continue;
    // occasionally make the open the day's extreme, as happens when big players hit the ask at open
    const open = today[0].open * (((+id) / 10) % 3 === 0 ? 1.08 : 1);
    out[id] = { last_price: today.at(-1).close, ohlc: { open, high: Math.max(open, ...today.map(k => k.high)), low: Math.min(open, ...today.map(k => k.low)), close: prev.at(-1)?.close ?? open } };
  }
  return out;
}

// trending OI snapshots for the current session
export function trendingSeries(und, expiry) {
  const c = CFG[und] || CFG.NIFTY;
  const f = futures1m(und, 1);
  if (!f.length) return [];
  const chain = optionChain(und, expiry);
  const open = f[0].close, r = rng('tr' + und + f[0].time);
  let noise = 0;
  return f.map((k) => {
    noise += gauss(r) * 0.004;
    const mv = (k.close - open) / open;
    const strikes = {};
    for (const s of chain.strikes) {
      const ce = s.ce.prevOi * (1 - mv * 35 + noise + (r() - 0.5) * 0.01);
      const pe = s.pe.prevOi * (1 + mv * 35 - noise + (r() - 0.5) * 0.01);
      strikes[s.strike] = [Math.round(ce), Math.round(pe)];
    }
    return { t: k.time, spot: k.close / 1.0012, strikes };
  });
}

// ---------------------------------------------------------------- movers
const STOCKS = ['RELIANCE', 'HDFCBANK', 'ICICIBANK', 'INFY', 'TCS', 'SBIN', 'AXISBANK', 'KOTAKBANK', 'LT', 'ITC', 'BHARTIARTL', 'HINDUNILVR', 'BAJFINANCE', 'MARUTI', 'TATAMOTORS', 'ADANIENT', 'ADANIPORTS', 'SUNPHARMA', 'TITAN', 'ULTRACEMCO', 'WIPRO', 'ONGC', 'NTPC', 'POWERGRID', 'COALINDIA', 'TATASTEEL', 'JSWSTEEL', 'HINDALCO', 'M&M', 'HCLTECH', 'TECHM', 'BAJAJFINSV', 'DRREDDY', 'CIPLA', 'ZEEL', 'ABCAPITAL', 'INDUSINDBK', 'PNB', 'BANKBARODA', 'DLF'];
export function movers() {
  const r = rng('movers' + tradingDays(1)[0]);
  return STOCKS.map(sym => {
    const prevClose = 200 + r() * 3000, chg = gauss(r) * 1.8;
    const ltp = prevClose * (1 + chg / 100);
    const open = prevClose * (1 + gauss(r) * 0.4 / 100);
    const oh = r() < 0.2, ol = !oh && r() < 0.25;
    const high = oh ? open : Math.max(open, ltp) * (1 + r() * 0.005);
    const low = ol ? open : Math.min(open, ltp) * (1 - r() * 0.005);
    const oiChg = gauss(r) * 6;
    const brk = Math.abs(chg) > 1.5 ? 8 + Math.floor(r() * 10) : Math.floor(r() * 7);
    return { symbol: sym, ltp, prevClose, open, high, low, chgPct: chg, oiChgPct: oiChg, volume: Math.round(r() * 5e6), breakoutHighDays: chg > 0 ? brk : 0, breakoutLowDays: chg < 0 ? brk : 0 };
  });
}
