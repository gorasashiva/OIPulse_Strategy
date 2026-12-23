// Browser side of the live feed: one WebSocket to the local server (/ws), auto-reconnect,
// and helpers that fold ticks into 1-minute candles.
import { istHM, istDay } from './indicators.js';

export function connectLive({ onTicks, onStatus, getSub, onMessage }) {
  let ws = null, retry = 0, closed = false;
  const state = { connected: false, mode: null, feed: 'idle', error: null, lastTick: 0, rate: 0, _count: 0 };
  const emit = () => onStatus({ ...state });
  setInterval(() => { state.rate = state._count / 2; state._count = 0; emit(); }, 2000);

  function open() {
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    ws = new WebSocket(url);
    ws.onopen = () => { retry = 0; state.connected = true; emit(); subscribe(); };
    ws.onclose = () => {
      state.connected = false; emit();
      if (!closed) setTimeout(open, Math.min(15000, 1000 * 2 ** retry++));
    };
    ws.onmessage = ev => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'ticks') { state.lastTick = Date.now(); state._count += m.ticks.length; onTicks(m.ticks); }
      else if (m.t === 'status') { state.mode = m.mode; state.feed = m.state; state.error = m.error; emit(); }
      else if (m.t === 'hello') { state.mode = m.mode; emit(); }
      else if (m.t === 'resubscribe') subscribe();
      else if (m.t === 'error') { state.error = m.error; emit(); }
      else onMessage?.(m); // e.g. paper-trading updates / events
    };
  }
  function subscribe() {
    const sub = getSub();
    if (ws?.readyState === WebSocket.OPEN && sub) ws.send(JSON.stringify({ type: 'sub', ...sub }));
  }
  open();
  return { subscribe, state, close() { closed = true; ws?.close(); } };
}

const inSession = t => { const m = istHM(t); return m >= 555 && m < 930; };

/**
 * Fold one aggregated tick into a 1-minute candle array (mutates `arr`).
 * `mem` keeps the last cumulative day volume so per-minute volume = delta.
 * Returns 'new' when a new minute candle was started, 'upd' when the last one changed, null otherwise.
 */
export function applyTick(arr, tick, mem) {
  if (!(tick.ltp > 0)) return null;
  const now = Math.floor(tick.ts);
  if (!inSession(now)) return null;
  const minute = now - (now % 60);
  let dv = 0;
  if (tick.vol != null) {
    if (mem.vol != null && mem.day === istDay(now) && tick.vol >= mem.vol) dv = tick.vol - mem.vol;
    mem.vol = tick.vol; mem.day = istDay(now);
  }
  const hi = Math.max(tick.hi ?? tick.ltp, tick.ltp), lo = Math.min(tick.lo ?? tick.ltp, tick.ltp);
  const last = arr.at(-1);
  if (last && last.time === minute) {
    last.high = Math.max(last.high, hi); last.low = Math.min(last.low, lo); last.close = tick.ltp;
    last.volume += dv; if (tick.oi) last.oi = tick.oi;
    return 'upd';
  }
  if (last && last.time > minute) return null; // stale
  arr.push({ time: minute, open: last && istDay(last.time) === istDay(minute) ? last.close : tick.ltp, high: hi, low: lo, close: tick.ltp, volume: dv, oi: tick.oi || last?.oi || 0 });
  return 'new';
}

/** Merge freshly fetched REST candles with the live array: keep any newer live minutes. */
export function mergeCandles(rest, live) {
  if (!live?.length || !rest.length) return rest;
  const lastRest = rest.at(-1).time;
  const extra = live.filter(k => k.time > lastRest);
  const same = live.find(k => k.time === lastRest);
  if (same) {
    const r = rest.at(-1);
    r.high = Math.max(r.high, same.high); r.low = Math.min(r.low, same.low); r.close = same.close;
    r.volume = Math.max(r.volume, same.volume);
  }
  return [...rest, ...extra];
}
