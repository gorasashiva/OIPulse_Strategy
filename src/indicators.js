// Indicator maths, matching TradingView's built-in definitions where the mentor uses them:
// VWAP (session), Supertrend (10, 2), VWMA (20), Parabolic SAR (0.02, 0.02, 0.2), RSI (14).

export const IST = 19800; // seconds
export const istDay = t => new Date((t + IST) * 1000).toISOString().slice(0, 10);
export const istHM = t => { const d = new Date((t + IST) * 1000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };

/** Resample 1-minute candles into n-minute candles (buckets aligned to 09:15 IST). */
export function resample(c1, n) {
  if (n <= 1) return c1.map(c => ({ ...c }));
  const out = [];
  let cur = null, key = null;
  for (const c of c1) {
    const m = istHM(c.time) - 555;
    const k = istDay(c.time) + ':' + Math.floor(m / n);
    if (k !== key) {
      if (cur) out.push(cur);
      key = k;
      cur = { time: c.time - ((m % n) + n) % n * 60, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume, oi: c.oi };
    } else {
      cur.high = Math.max(cur.high, c.high); cur.low = Math.min(cur.low, c.low);
      cur.close = c.close; cur.volume += c.volume; cur.oi = c.oi || cur.oi;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export function vwap(c) {
  const out = new Array(c.length).fill(null);
  let day = null, pv = 0, vol = 0;
  for (let i = 0; i < c.length; i++) {
    const d = istDay(c[i].time);
    if (d !== day) { day = d; pv = 0; vol = 0; }
    const tp = (c[i].high + c[i].low + c[i].close) / 3;
    pv += tp * c[i].volume; vol += c[i].volume;
    out[i] = vol > 0 ? pv / vol : null;
  }
  return out;
}

export function vwma(c, len = 20) {
  const out = new Array(c.length).fill(null);
  let pv = 0, v = 0;
  for (let i = 0; i < c.length; i++) {
    pv += c[i].close * c[i].volume; v += c[i].volume;
    if (i >= len) { pv -= c[i - len].close * c[i - len].volume; v -= c[i - len].volume; }
    if (i >= len - 1) out[i] = v > 0 ? pv / v : sma(c, len, i);
  }
  return out;
}
const sma = (c, len, i) => { let s = 0; for (let k = i - len + 1; k <= i; k++) s += c[k].close; return s / len; };

export function ema(values, len) {
  const out = new Array(values.length).fill(null), a = 2 / (len + 1);
  let prev = null;
  for (let i = 0; i < values.length; i++) {
    if (values[i] == null) continue;
    prev = prev == null ? values[i] : values[i] * a + prev * (1 - a);
    out[i] = prev;
  }
  return out;
}

export function atr(c, len) {
  const out = new Array(c.length).fill(null);
  let prev = null, sum = 0;
  for (let i = 0; i < c.length; i++) {
    const tr = i === 0 ? c[i].high - c[i].low
      : Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close));
    if (i < len) { sum += tr; if (i === len - 1) prev = sum / len; }
    else prev = (prev * (len - 1) + tr) / len;
    out[i] = i >= len - 1 ? prev : null;
  }
  return out;
}

/** TradingView ta.supertrend(factor, atrPeriod). dir: 1 = up-trend (line below price), -1 = down-trend. */
export function supertrend(c, len = 10, factor = 2) {
  const a = atr(c, len);
  const line = new Array(c.length).fill(null), dir = new Array(c.length).fill(null);
  let pUp = null, pDn = null, pDir = 1, pLine = null;
  for (let i = 0; i < c.length; i++) {
    if (a[i] == null) continue;
    const src = (c[i].high + c[i].low) / 2;
    let up = src - factor * a[i], dn = src + factor * a[i];
    const pc = i ? c[i - 1].close : c[i].close;
    if (pUp != null && !(up > pUp || pc < pUp)) up = pUp;
    if (pDn != null && !(dn < pDn || pc > pDn)) dn = pDn;
    let d;
    if (pLine == null) d = 1;
    else if (pLine === pDn) d = c[i].close > dn ? 1 : -1;
    else d = c[i].close < up ? -1 : 1;
    const l = d === 1 ? up : dn;
    line[i] = l; dir[i] = d;
    pUp = up; pDn = dn; pDir = d; pLine = l;
  }
  return { line, dir };
}

/** Parabolic SAR (start, increment, max). */
export function psar(c, start = 0.02, inc = 0.02, max = 0.2) {
  const out = new Array(c.length).fill(null);
  if (c.length < 2) return out;
  let up = c[1].close >= c[0].close, af = start;
  let ep = up ? Math.max(c[0].high, c[1].high) : Math.min(c[0].low, c[1].low);
  let sar = up ? Math.min(c[0].low, c[1].low) : Math.max(c[0].high, c[1].high);
  out[1] = sar;
  for (let i = 2; i < c.length; i++) {
    sar = sar + af * (ep - sar);
    if (up) {
      sar = Math.min(sar, c[i - 1].low, c[i - 2].low);
      if (c[i].low < sar) { up = false; sar = ep; ep = c[i].low; af = start; }
      else if (c[i].high > ep) { ep = c[i].high; af = Math.min(max, af + inc); }
    } else {
      sar = Math.max(sar, c[i - 1].high, c[i - 2].high);
      if (c[i].high > sar) { up = true; sar = ep; ep = c[i].high; af = start; }
      else if (c[i].low < ep) { ep = c[i].low; af = Math.min(max, af + inc); }
    }
    out[i] = sar;
  }
  return out;
}

/** Wilder RSI on closes. */
export function rsi(c, len = 14) {
  const out = new Array(c.length).fill(null);
  let g = 0, l = 0;
  for (let i = 1; i < c.length; i++) {
    const ch = c[i].close - c[i - 1].close;
    const up = Math.max(ch, 0), dn = Math.max(-ch, 0);
    if (i <= len) { g += up; l += dn; if (i === len) { g /= len; l /= len; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } }
    else { g = (g * (len - 1) + up) / len; l = (l * (len - 1) + dn) / len; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); }
  }
  return out;
}

/** Compute every chart indicator the course uses in one pass. */
export function computeAll(c, s) {
  const st = supertrend(c, s.stLen, s.stFactor);
  return {
    vwap: vwap(c),
    vwma: vwma(c, s.vwmaLen),
    st: st.line, stDir: st.dir,
    psar: psar(c, s.sarStart, s.sarInc, s.sarMax),
    rsi: rsi(c, s.rsiLen),
  };
}
