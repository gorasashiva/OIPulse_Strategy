import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePacket } from '../server/feed.js';
import { applyTick, mergeCandles } from '../src/live.js';

function header(code, len, seg, id) {
  const b = Buffer.alloc(len);
  b.writeUInt8(code, 0); b.writeInt16LE(len, 1); b.writeUInt8(seg, 3); b.writeInt32LE(id, 4);
  return b;
}

test('parse ticker packet (little-endian)', () => {
  const b = header(2, 16, 0, 25); b.writeFloatLE(63451.7, 8); b.writeInt32LE(1797396000, 12);
  const p = parsePacket(b);
  assert.equal(p.seg, 'IDX_I'); assert.equal(p.id, 25); assert.ok(Math.abs(p.ltp - 63451.7) < 0.01); assert.equal(p.ltt, 1797396000);
});

test('parse full packet incl. OI, OHLC and best bid/ask', () => {
  const b = header(8, 162, 2, 58872);
  b.writeFloatLE(63721, 8); b.writeInt32LE(248520, 22); b.writeInt32LE(1723800, 34);
  b.writeFloatLE(64152, 46); b.writeFloatLE(64341.2, 54); b.writeFloatLE(63502, 58);
  b.writeFloatLE(63720, 74); b.writeFloatLE(63730, 78);
  const p = parsePacket(b);
  assert.equal(p.seg, 'NSE_FNO'); assert.equal(p.vol, 248520); assert.equal(p.oi, 1723800);
  assert.equal(p.open, 64152); assert.equal(p.low, 63502); assert.equal(p.bid, 63720); assert.equal(p.ask, 63730);
});

test('parse quote, OI, prev-close and disconnect packets', () => {
  const q = header(4, 50, 2, 1); q.writeFloatLE(101.5, 8); q.writeInt32LE(5000, 22); q.writeFloatLE(99, 34);
  assert.equal(parsePacket(q).vol, 5000);
  const oi = header(5, 12, 2, 1); oi.writeInt32LE(777, 8); assert.equal(parsePacket(oi).oi, 777);
  const pc = header(6, 16, 0, 21); pc.writeFloatLE(14.25, 8); assert.ok(Math.abs(parsePacket(pc).prevClose - 14.25) < 1e-6);
  const d = header(50, 10, 0, 0); d.writeInt16LE(807, 8); assert.equal(parsePacket(d).reason, 807);
});

test('applyTick builds 1-minute candles with volume deltas', () => {
  const base = Date.parse('2026-12-16T04:30:10Z') / 1000; // 10:00:10 IST
  const arr = [], mem = {};
  assert.equal(applyTick(arr, { ltp: 100, vol: 1000, ts: base }, mem), 'new');
  assert.equal(applyTick(arr, { ltp: 102, hi: 103, lo: 99, vol: 1300, ts: base + 20 }, mem), 'upd');
  assert.deepEqual([arr[0].open, arr[0].high, arr[0].low, arr[0].close, arr[0].volume], [100, 103, 99, 102, 300]);
  assert.equal(applyTick(arr, { ltp: 101, vol: 1500, ts: base + 60 }, mem), 'new');
  assert.equal(arr[1].open, 102); assert.equal(arr[1].volume, 200);
  // outside market hours is ignored
  assert.equal(applyTick(arr, { ltp: 101, vol: 1600, ts: Date.parse('2026-12-16T12:00:00Z') / 1000 }, mem), null);
});

test('mergeCandles keeps newer live minutes after a REST refresh', () => {
  const rest = [{ time: 60, open: 1, high: 2, low: 1, close: 2, volume: 10 }];
  const live = [{ time: 60, open: 1, high: 3, low: 0.5, close: 2.5, volume: 8 }, { time: 120, open: 2.5, high: 2.6, low: 2.4, close: 2.5, volume: 3 }];
  const m = mergeCandles(rest, live);
  assert.equal(m.length, 2); assert.equal(m[0].high, 3); assert.equal(m[0].close, 2.5); assert.equal(m[0].volume, 10);
});
