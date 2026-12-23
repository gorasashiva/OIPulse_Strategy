// Live market feed: one Dhan WebSocket (binary, little-endian) fanned out to browser WebSockets.
// Spec: Dhan v2 Live Market Feed — wss://api-feed.dhan.co?version=2&token=..&clientId=..&authType=2
import WebSocket, { WebSocketServer } from 'ws';

const SEG_NUM = { 0: 'IDX_I', 1: 'NSE_EQ', 2: 'NSE_FNO', 4: 'BSE_EQ', 5: 'MCX_COMM', 8: 'BSE_FNO' };
export const REQ = { TICKER: 15, QUOTE: 17, FULL: 21 };

/** Parse one binary packet from the Dhan feed. Returns null for packets we ignore. */
export function parsePacket(buf) {
  if (buf.length < 8) return null;
  const code = buf.readUInt8(0);
  const seg = SEG_NUM[buf.readUInt8(3)] ?? String(buf.readUInt8(3));
  const id = buf.readInt32LE(4);
  const p = { code, seg, id };
  switch (code) {
    case 1: // index packet (layout not documented; ticker-shaped in practice)
    case 2: // ticker
      if (buf.length < 16) return null;
      p.ltp = buf.readFloatLE(8); p.ltt = buf.readInt32LE(12); return p;
    case 4: // quote
      if (buf.length < 50) return null;
      p.ltp = buf.readFloatLE(8); p.ltq = buf.readInt16LE(12); p.ltt = buf.readInt32LE(14); p.atp = buf.readFloatLE(18);
      p.vol = buf.readInt32LE(22); p.open = buf.readFloatLE(34); p.high = buf.readFloatLE(42); p.low = buf.readFloatLE(46);
      return p;
    case 5: // OI (sent with quote subscription)
      if (buf.length < 12) return null;
      p.oi = buf.readInt32LE(8); return p;
    case 6: // previous close
      if (buf.length < 16) return null;
      p.prevClose = buf.readFloatLE(8); p.prevOi = buf.readInt32LE(12); return p;
    case 8: // full
      if (buf.length < 62) return null;
      p.ltp = buf.readFloatLE(8); p.ltq = buf.readInt16LE(12); p.ltt = buf.readInt32LE(14); p.atp = buf.readFloatLE(18);
      p.vol = buf.readInt32LE(22); p.oi = buf.readInt32LE(34);
      p.open = buf.readFloatLE(46); p.high = buf.readFloatLE(54); p.low = buf.readFloatLE(58);
      if (buf.length >= 82) { p.bid = buf.readFloatLE(74); p.ask = buf.readFloatLE(78); }
      return p;
    case 50: // server disconnect
      p.reason = buf.length >= 10 ? buf.readInt16LE(8) : null; return p;
    default: return null;
  }
}

/** Split a buffer that may contain several packets (each header carries its own length). */
function* packets(buf) {
  let off = 0;
  while (off + 8 <= buf.length) {
    const len = buf.readInt16LE(off + 1);
    if (len < 8 || off + len > buf.length) { yield buf.subarray(off); return; }
    yield buf.subarray(off, off + len);
    off += len;
  }
}

class DhanFeed {
  constructor(getCreds, onTick, log) {
    this.getCreds = getCreds; this.onTick = onTick; this.log = log;
    this.ws = null; this.subs = new Map(); // key seg:id -> request code
    this.state = 'idle'; this.lastError = null; this.retry = 0; this.timer = null; this.ticks = 0;
  }
  start() {
    const { accessToken, clientId } = this.getCreds();
    if (!accessToken || !clientId) { this.state = 'no-credentials'; return; }
    clearTimeout(this.timer);
    const url = `wss://api-feed.dhan.co?version=2&token=${encodeURIComponent(accessToken)}&clientId=${encodeURIComponent(clientId)}&authType=2`;
    this.state = 'connecting';
    const ws = this.ws = new WebSocket(url);
    ws.on('open', () => {
      this.state = 'connected'; this.retry = 0; this.lastError = null;
      this.log('[feed] connected to Dhan live feed');
      const byCode = new Map();
      for (const [key, code] of this.subs) { if (!byCode.has(code)) byCode.set(code, []); byCode.get(code).push(key); }
      for (const [code, keys] of byCode) this.send(code, keys);
    });
    ws.on('message', (data, isBinary) => {
      if (!isBinary) return;
      for (const b of packets(Buffer.from(data))) {
        const p = parsePacket(b);
        if (!p) continue;
        if (p.code === 50) { this.lastError = `Dhan disconnected the feed (code ${p.reason})`; this.log('[feed]', this.lastError); continue; }
        this.ticks++;
        this.onTick(p);
      }
    });
    ws.on('error', e => { this.lastError = e.message; });
    ws.on('close', (code) => {
      if (this.ws !== ws) return;
      this.state = 'disconnected';
      this.log(`[feed] closed (${code}) ${this.lastError || ''}`);
      const wait = Math.min(30000, 1000 * 2 ** this.retry++);
      this.timer = setTimeout(() => this.start(), wait);
    });
  }
  stop() { clearTimeout(this.timer); const ws = this.ws; this.ws = null; ws?.terminate(); this.state = 'idle'; }
  restart() { this.stop(); this.start(); }
  send(code, keys) {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    for (let i = 0; i < keys.length; i += 100) {
      const list = keys.slice(i, i + 100).map(k => { const [s, id] = k.split(':'); return { ExchangeSegment: s, SecurityId: String(id) }; });
      this.ws.send(JSON.stringify({ RequestCode: code, InstrumentCount: list.length, InstrumentList: list }));
    }
  }
  subscribe(items) { // items: [{seg, id, code}]
    const fresh = new Map();
    for (const it of items) {
      const key = `${it.seg}:${it.id}`;
      if (this.subs.has(key)) continue;
      if (this.subs.size >= 4800) break;
      this.subs.set(key, it.code);
      if (!fresh.has(it.code)) fresh.set(it.code, []);
      fresh.get(it.code).push(key);
    }
    if (!this.ws) this.start(); else for (const [code, keys] of fresh) this.send(code, keys);
  }
}

// ---------------------------------------------------------------- demo ticks (no token)
class DemoFeed {
  constructor(onTick, seedPrice) { this.onTick = onTick; this.seedPrice = seedPrice; this.px = new Map(); this.subs = new Map(); this.state = 'demo'; this.ticks = 0; this.iv = null; }
  start() {
    if (this.iv) return;
    this.iv = setInterval(() => {
      for (const [key] of this.subs) {
        const [seg, idS] = key.split(':'); const id = +idS;
        let s = this.px.get(key);
        if (!s) { const p0 = this.seedPrice(seg, id); if (!p0) continue; s = { p: p0, vol: 0, oi: 1e6 }; this.px.set(key, s); }
        const sigma = seg === 'IDX_I' && id === 21 ? 0.0006 : seg === 'NSE_FNO' && id < 900000 ? 0.002 : 0.00012;
        s.p = Math.max(0.05, s.p * (1 + (Math.random() - 0.5) * 2 * sigma));
        s.vol += seg === 'NSE_FNO' ? Math.round(Math.random() * 600) : 0;
        s.oi += Math.round((Math.random() - 0.5) * 200);
        this.ticks++;
        this.onTick({ code: 8, seg, id, ltp: s.p, vol: s.vol, oi: seg === 'NSE_FNO' ? s.oi : undefined });
      }
    }, 250);
  }
  stop() { clearInterval(this.iv); this.iv = null; }
  restart() { this.stop(); this.px.clear(); this.start(); }
  subscribe(items) { for (const it of items) this.subs.set(`${it.seg}:${it.id}`, it.code); this.start(); }
}

// ---------------------------------------------------------------- hub: browser connections
export function attachLiveHub(server, { getCreds, isDemo, resolve, seedPrice, log = console.log }) {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const latest = new Map(); // seg:id -> aggregated tick since last flush
  const listeners = new Set(); // server-side consumers of every raw tick (paper trader)
  const onTick = p => {
    for (const fn of listeners) { try { fn(p); } catch (e) { log('[feed] listener', e.message); } }
    const key = `${p.seg}:${p.id}`;
    let a = latest.get(key);
    if (!a) { a = { seg: p.seg, id: p.id }; latest.set(key, a); }
    if (p.ltp != null && p.ltp > 0) {
      a.ltp = p.ltp;
      a.hi = Math.max(a.hi ?? -Infinity, p.ltp); a.lo = Math.min(a.lo ?? Infinity, p.ltp);
    }
    for (const f of ['vol', 'oi', 'open', 'high', 'low', 'prevClose', 'prevOi', 'atp', 'bid', 'ask']) if (p[f] != null) a[f] = p[f];
    a.ts = Date.now() / 1000; a.dirty = true;
  };
  let live = null, demo = null;
  const feed = () => isDemo() ? (demo ||= new DemoFeed(onTick, seedPrice)) : (live ||= new DhanFeed(getCreds, onTick, log));

  const clients = new Set();
  wss.on('connection', ws => {
    const c = { ws, keys: new Set() };
    clients.add(c);
    ws.on('message', async raw => {
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (m.type === 'sub') {
        try {
          const items = await resolve(m); // [{seg,id,code,role}]
          c.keys = new Set(items.map(i => `${i.seg}:${i.id}`));
          feed().subscribe(items);
          ws.send(JSON.stringify({ t: 'subscribed', items }));
          // send what we already know so the UI fills immediately
          const snap = [...c.keys].map(k => latest.get(k)).filter(Boolean).map(strip);
          if (snap.length) ws.send(JSON.stringify({ t: 'ticks', ticks: snap }));
        } catch (e) { ws.send(JSON.stringify({ t: 'error', error: e.message })); }
      }
    });
    ws.on('close', () => clients.delete(c));
    ws.send(JSON.stringify({ t: 'hello', mode: isDemo() ? 'demo' : 'live' }));
  });

  const strip = a => { const { dirty, ...rest } = a; return rest; };
  // flush aggregated ticks to browsers 4×/second
  setInterval(() => {
    const dirty = [...latest.entries()].filter(([, a]) => a.dirty);
    if (!dirty.length) return;
    for (const c of clients) {
      const ticks = dirty.filter(([k]) => c.keys.has(k)).map(([, a]) => strip(a));
      if (ticks.length && c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify({ t: 'ticks', ticks }));
    }
    for (const [, a] of dirty) { a.dirty = false; delete a.hi; delete a.lo; }
  }, 250);
  // status heartbeat
  setInterval(() => {
    const f = isDemo() ? demo : live;
    const msg = JSON.stringify({ t: 'status', mode: isDemo() ? 'demo' : 'live', state: f?.state || 'idle', error: f?.lastError || null, ticks: f?.ticks || 0 });
    for (const c of clients) if (c.ws.readyState === WebSocket.OPEN) c.ws.send(msg);
  }, 2000);

  return {
    restart() { live?.stop(); live = null; demo?.stop(); demo = null; latest.clear(); for (const c of clients) c.ws.send(JSON.stringify({ t: 'resubscribe' })); },
    status() { const f = isDemo() ? demo : live; return { state: f?.state || 'idle', error: f?.lastError || null, ticks: f?.ticks || 0, clients: clients.size }; },
    /** server-side subscription (kept for the life of the connection; re-sent on reconnect) */
    watch(items) { if (items.length) feed().subscribe(items); },
    listen(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    ltp(seg, id) { const a = latest.get(`${seg}:${id}`); return a?.ltp > 0 ? { ltp: a.ltp, ts: a.ts } : null; },
    broadcast(obj) { const msg = JSON.stringify(obj); for (const c of clients) if (c.ws.readyState === WebSocket.OPEN) c.ws.send(msg); },
  };
}
