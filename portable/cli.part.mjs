// ============================================================================ command line
// Everything above this line is the strategy engine, copied unchanged from the dashboard
// (src/indicators.js, src/strategies.js, src/optionIdeas.js). Below: Dhan data access + CLI.
import fs from 'node:fs';
import path from 'node:path';

const HELP = `Option-buying backtest of the mentoring program's ideas on Dhan data (Node 18+, no installs).

  node dhan-option-backtest.mjs [options]

Data (needs a Dhan data-API token):
  --day 2026-12-17[,2026-12-18]   session(s) to test (default: the latest session)
  --from 2026-12-01 --to 2026-12-18   every weekday in a range (holidays are skipped)
  --und BANKNIFTY,NIFTY           underlyings (also FINNIFTY)
  --expiry 2026-12-29             option expiry to trade (default: the nearest live expiry on or after the day)
  --env path/to/.env              file with DHAN_CLIENT_ID=... and DHAN_ACCESS_TOKEN=...
                                  (or set those two environment variables)
  --save data.json                also save the downloaded data, to re-run offline or in the web page

Offline:
  --data data.json                run on a file saved with --save (no token needed)

Strategy settings:
  --ideas straddle,fiveDots,confluence,chart,chartCal,openHigh   (default: all except chartCal)
  --volTh 50000 --gapMinPts 12    override the course's chart-signal settings
  --lots 1                        lots per trade
  --brokerage 20                  ₹ per order; --no-costs for gross P&L only
  --json results.json             write every trade as JSON
  --csv trades.csv                write every trade as CSV
`;

const args = (() => {
  const a = {}, v = process.argv.slice(2);
  for (let i = 0; i < v.length; i++) {
    if (!v[i].startsWith('--')) continue;
    const k = v[i].slice(2);
    if (k.startsWith('no-')) a[k.slice(3)] = false;
    else if (v[i + 1] == null || v[i + 1].startsWith('--')) a[k] = true;
    else a[k] = v[++i];
  }
  return a;
})();
if (args.help || args.h) { console.log(HELP); process.exit(0); }

const IST_MS = 19800e3;
const istDate = (d = new Date()) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const UND_IDS = { NIFTY: 13, BANKNIFTY: 25, FINNIFTY: 27 };
const LOTS_FALLBACK = { NIFTY: 65, BANKNIFTY: 30, FINNIFTY: 60 };

// ---------------------------------------------------------------- credentials (never printed)
function loadEnvFile(file) {
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
if (typeof args.env === 'string') loadEnvFile(args.env);
else if (!process.env.DHAN_ACCESS_TOKEN && fs.existsSync('.env')) loadEnvFile('.env');

// ---------------------------------------------------------------- Dhan REST client (rate limited, retries throttling)
let nextCall = 0, gap = 260;
async function dhan(endpoint, body, minGap = 260) {
  const token = process.env.DHAN_ACCESS_TOKEN, client = process.env.DHAN_CLIENT_ID;
  if (!token) throw new Error('No Dhan token: pass --env path/to/.env or set DHAN_ACCESS_TOKEN and DHAN_CLIENT_ID');
  for (let attempt = 0; ; attempt++) {
    const wait = nextCall - Date.now(); if (wait > 0) await sleep(wait);
    nextCall = Date.now() + Math.max(gap, minGap);
    const res = await fetch('https://api.dhan.co/v2' + endpoint, {
      method: 'POST',
      headers: { 'access-token': token, 'client-id': client || '', 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let j; try { j = text ? JSON.parse(text) : {}; } catch { j = { raw: text }; }
    const msg = j?.errorMessage || j?.remarks?.error_message || j?.data?.errorMessage || j?.raw || res.statusText;
    if (res.ok && j?.status !== 'failure' && !j?.errorType) { gap = Math.max(260, gap * 0.97); return j; }
    const throttled = res.status === 429 || j?.errorCode === 'DH-904' || /too many requests|rate limit/i.test(msg || '');
    if (throttled && attempt < 5) { gap = Math.min(2000, gap * 1.6); nextCall = Date.now() + 1000 * 2 ** attempt; continue; }
    throw new Error(`Dhan ${endpoint}: ${msg}`);
  }
}
const candles = j => {
  const d = j?.data ?? j, ts = d?.timestamp || [], out = [];
  for (let i = 0; i < ts.length; i++) out.push({ time: Math.floor(+ts[i]), open: +d.open[i], high: +d.high[i], low: +d.low[i], close: +d.close[i], volume: d.volume ? +d.volume[i] : 0 });
  return out.filter(k => { const m = I.istHM(k.time); return m >= 555 && m < 930; }); // regular session only
};
const intraday = (securityId, exchangeSegment, instrument, fromDay, toDay, oi = false) =>
  dhan('/charts/intraday', { securityId: String(securityId), exchangeSegment, instrument, interval: '1', oi, fromDate: fromDay + ' 09:15:00', toDate: toDay + ' 15:30:00' }).then(candles);

// ---------------------------------------------------------------- instrument master (index futures only), cached for the day
async function nearFuture(und, day) {
  const dir = '.dhan-cache'; fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `scrip-master-${istDate()}.csv`);
  if (!fs.existsSync(file)) {
    for (const f of fs.readdirSync(dir)) if (f.startsWith('scrip-master-')) fs.unlinkSync(path.join(dir, f));
    process.stderr.write('Downloading the Dhan instrument master (~30 MB, once a day)…\n');
    const res = await fetch('https://images.dhan.co/api-data/api-scrip-master.csv');
    if (!res.ok) throw new Error('Instrument master download failed: ' + res.status);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/), head = lines[0].split(','), ix = n => head.indexOf(n);
  const c = { exch: ix('SEM_EXM_EXCH_ID'), id: ix('SEM_SMST_SECURITY_ID'), inst: ix('SEM_INSTRUMENT_NAME'), sym: ix('SEM_TRADING_SYMBOL'), lot: ix('SEM_LOT_UNITS'), exp: ix('SEM_EXPIRY_DATE') };
  const futs = [];
  for (let i = 1; i < lines.length; i++) {
    const r = lines[i].split(',');
    if (r[c.exch] === 'NSE' && r[c.inst] === 'FUTIDX' && r[c.sym]?.split('-')[0] === und) futs.push({ id: +r[c.id], expiry: r[c.exp].slice(0, 10), lot: +r[c.lot] });
  }
  futs.sort((a, b) => a.expiry.localeCompare(b.expiry));
  const f = futs.find(x => x.expiry >= day && x.expiry >= istDate()) || futs.find(x => x.expiry >= istDate());
  if (!f) throw new Error(`No live ${und} futures contract in the instrument master`);
  return f;
}

// ---------------------------------------------------------------- one session's inputs, fetched from Dhan
const pack = c => c.map(k => [k.time, k.open, k.high, k.low, k.close, k.volume]);
const unpack = a => a.map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume }));

async function fetchSession(und, day) {
  const fut = await nearFuture(und, day);
  let expiry = args.expiry;
  if (!expiry) {
    const list = ((await dhan('/optionchain/expirylist', { UnderlyingScrip: UND_IDS[und], UnderlyingSeg: 'IDX_I' }, 3100)).data || []).sort();
    expiry = list.find(e => e >= day && e >= istDate());
    if (!expiry) throw new Error(`${und}: no live option expiry on or after ${day}`);
  }
  const oc = await dhan('/optionchain', { UnderlyingScrip: UND_IDS[und], UnderlyingSeg: 'IDX_I', Expiry: expiry }, 3100);
  const side = o => o?.security_id ? { securityId: +o.security_id, prevClose: +(o.previous_close_price ?? 0) } : null;
  const strikes = Object.entries(oc?.data?.oc || {}).map(([k, v]) => ({ strike: +k, ce: side(v.ce), pe: side(v.pe) })).filter(s => s.ce || s.pe).sort((a, b) => a.strike - b.strike);
  if (!strikes.length) throw new Error(`${und}: empty option chain for ${expiry} (expired contracts are not served)`);
  const from = addDays(day, -12);
  const fut1 = await intraday(fut.id, 'NSE_FNO', 'FUTIDX', from, day, true);
  const spot1 = await intraday(UND_IDS[und], 'IDX_I', 'INDEX', from, day);
  if (!fut1.some(k => I.istDay(k.time) === day)) return null; // holiday / no data
  const opts = {};
  const getOpt = async id => {
    if (!opts[id]) {
      const c = await intraday(id, 'NSE_FNO', 'OPTIDX', addDays(day, -6), day, true);
      const prev = c.filter(k => I.istDay(k.time) < day).map(k => I.istDay(k.time)).at(-1);
      opts[id] = c.filter(k => I.istDay(k.time) === day || I.istDay(k.time) === prev); // the day + the prior session (previous close)
    }
    return opts[id];
  };
  return { und, day, expiry, lot: fut.lot || LOTS_FALLBACK[und], fut1, spot1, chain: { strikes }, getOpt, opts };
}

// ---------------------------------------------------------------- costs (approximate Indian F&O option-buying charges)
const COSTS = { brokerage: args.brokerage != null && args.brokerage !== true ? +args.brokerage : 20, stt: 0.001, txn: 0.0003503, sebi: 1e-6, stamp: 0.00003, gst: 0.18 };
function charges(buy, sell) {
  if (args.costs === false) return 0;
  const brk = COSTS.brokerage * 2, txn = (buy + sell) * COSTS.txn, sebi = (buy + sell) * COSTS.sebi;
  return Math.round(brk + sell * COSTS.stt + txn + sebi + buy * COSTS.stamp + (brk + txn + sebi) * COSTS.gst);
}

// ---------------------------------------------------------------- run
const lots = +(args.lots || 1);
const wanted = (typeof args.ideas === 'string' ? args.ideas : 'straddle,fiveDots,confluence,chart,openHigh').split(',');
const settings = {}; for (const k of ['volTh', 'gapMinPts']) if (+args[k] > 0) settings[k] = +args[k];
const ist = ts => new Date(ts * 1000 + IST_MS).toISOString().slice(11, 16);

function days() {
  if (typeof args.day === 'string') return args.day.split(',');
  if (typeof args.from === 'string') {
    const out = []; for (let d = args.from; d <= (args.to || istDate()); d = addDays(d, 1)) { const wd = new Date(d + 'T00:00:00Z').getUTCDay(); if (wd > 0 && wd < 6) out.push(d); }
    return out;
  }
  const now = new Date(Date.now() + IST_MS); let d = istDate();
  if (now.getUTCHours() * 60 + now.getUTCMinutes() < 930) d = addDays(d, -1); // before the close → the previous session
  while ([0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay())) d = addDays(d, -1);
  return [d];
}

async function main() {
  const sessions = [];
  if (typeof args.data === 'string') {
    const file = JSON.parse(fs.readFileSync(args.data, 'utf8'));
    for (const s of file.sessions) sessions.push({ ...s, fut1: unpack(s.fut1), spot1: unpack(s.spot1), getOpt: async id => unpack(s.opts[id] || []) });
  } else {
    for (const day of days()) for (const und of (args.und || 'BANKNIFTY,NIFTY').split(',')) {
      process.stderr.write(`Fetching ${und} ${day}…\n`);
      try { const s = await fetchSession(und, day); if (s) sessions.push(s); else process.stderr.write(`  no data (holiday?)\n`); }
      catch (e) { process.stderr.write(`  skipped: ${e.message}\n`); }
    }
  }
  const rows = [], saved = [];
  for (const s of sessions) {
    const r = await runOptionIdeas({ und: s.und, day: s.day, lot: s.lot, expiry: s.expiry, fut1: s.fut1, spot1: s.spot1, chain: s.chain, getOpt: s.getOpt, settings, live: false });
    if (s.opts) saved.push({ und: s.und, day: s.day, expiry: s.expiry, lot: s.lot, fut1: pack(s.fut1), spot1: pack(s.spot1), chain: s.chain, opts: Object.fromEntries(Object.entries(s.opts).map(([id, c]) => [id, pack(c)])) });
    console.log(`\n== ${s.und} ${r.day}  expiry ${r.expiry}  lot ${r.lot} × ${lots}  futures O ${r.futures.open} H ${r.futures.high} L ${r.futures.low} C ${r.futures.close}`);
    for (const idea of r.ideas.filter(d => wanted.includes(d.key))) {
      for (const t of idea.trades) {
        const qty = t.lot * lots, gross = Math.round((t.exit - t.entry) * qty), cost = charges(t.entry * qty, t.exit * qty);
        rows.push({ day: r.day, und: s.und, idea: idea.key, ideaName: idea.name, signal: t.signal, option: t.option, expiry: r.expiry, qty,
          entryTime: t.entryTime, entry: t.entry, exitTime: t.exitTime, exit: t.exit, exitReason: t.why, pct: t.pct, gross, costs: cost, net: gross - cost,
          capital: Math.round(t.entry * qty), entryTs: t.entryTs, exitTs: t.exitTs });
      }
      const mine = rows.filter(x => x.day === r.day && x.und === s.und && x.idea === idea.key);
      console.log(`  ${idea.name.padEnd(34)} ${String(mine.length).padStart(2)} trades  ${String(mine.filter(x => x.net > 0).length).padStart(2)} won  net ₹${mine.reduce((a, x) => a + x.net, 0)}`);
      for (const t of mine) console.log(`      ${t.entryTime}→${t.exitTime ?? '--:--'}  ${t.option.padEnd(9)} ${String(t.entry).padStart(7)} → ${String(t.exit).padStart(7)}  ${String(t.pct).padStart(6)}%  ₹${String(t.net).padStart(6)}  ${t.exitReason}  · ${t.signal}`);
    }
  }
  // per-day totals + capital (most premium tied up at one moment)
  console.log('\n== Summary (net of approximate charges' + (args.costs === false ? ' — off' : '') + ')');
  const byDay = {};
  for (const t of rows) (byDay[t.day] ??= []).push(t);
  let all = 0;
  for (const [day, ts] of Object.entries(byDay)) {
    const ev = ts.flatMap(t => [[t.entryTs, t.capital], [t.exitTs ?? Infinity, -t.capital]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let cur = 0, peak = 0; for (const [, v] of ev) { cur += v; peak = Math.max(peak, cur); }
    const net = ts.reduce((a, t) => a + t.net, 0); all += net;
    console.log(`  ${day}  ${String(ts.length).padStart(3)} trades  ${String(ts.filter(t => t.net > 0).length).padStart(3)} won  gross ₹${ts.reduce((a, t) => a + t.gross, 0)}  charges ₹${ts.reduce((a, t) => a + t.costs, 0)}  net ₹${net}  peak capital ₹${peak}`);
  }
  const byIdea = {};
  for (const t of rows) { const b = (byIdea[`${t.und} ${t.ideaName}`] ??= { n: 0, w: 0, net: 0 }); b.n++; if (t.net > 0) b.w++; b.net += t.net; }
  for (const [k, b] of Object.entries(byIdea).sort((a, b) => b[1].net - a[1].net)) console.log(`  ${k.padEnd(46)} ${String(b.n).padStart(3)} trades  ${String(b.w).padStart(3)} won  net ₹${b.net}`);
  console.log(`  TOTAL net ₹${all} over ${Object.keys(byDay).length} day(s), ${rows.length} trades`);

  if (typeof args.json === 'string') fs.writeFileSync(args.json, JSON.stringify(rows, null, 1));
  if (typeof args.csv === 'string') {
    const cols = ['day', 'und', 'idea', 'signal', 'option', 'expiry', 'qty', 'entryTime', 'entry', 'exitTime', 'exit', 'exitReason', 'pct', 'gross', 'costs', 'net', 'capital'];
    const q = v => v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
    fs.writeFileSync(args.csv, [cols.join(','), ...rows.map(r => cols.map(c => q(r[c])).join(','))].join('\n'));
  }
  if (typeof args.save === 'string' && saved.length) {
    fs.writeFileSync(args.save, JSON.stringify({ format: 'dhan-option-backtest/1', created: new Date().toISOString(), sessions: saved }));
    process.stderr.write(`Saved ${saved.length} session(s) to ${args.save}\n`);
  }
}
main().catch(e => { console.error(e.message); process.exit(1); });
