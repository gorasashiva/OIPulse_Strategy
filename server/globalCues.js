// Global cues for the pre-open read ("DOW & World Markets" module).
//  • Dhan (your token): GIFT NIFTY (IDX_I 5024, from 5-min candles: its quote snapshot is stale) and
//    MCX crude / gold / silver / natural gas front-month futures
//  • Yahoo Finance public chart endpoint (no key) for what Dhan does not carry: US index futures and cash,
//    Asia, Europe, Brent, Dollar Index, USD/INR, US 10Y yield
// effect: +1 = rising is good for Indian equities, -1 = rising is bad (crude, dollar, rupee weakness, yields), 0 = info only

export const CUES = [
  { k: 'gift', n: 'GIFT Nifty', src: 'dhan', effect: 1, group: 'India' },
  { k: 'dowF', n: 'Dow futures', y: 'YM=F', effect: 1, group: 'US', mother: true },
  { k: 'spF', n: 'S&P 500 futures', y: 'ES=F', effect: 1, group: 'US' },
  { k: 'nqF', n: 'Nasdaq 100 futures', y: 'NQ=F', effect: 1, group: 'US' },
  { k: 'dow', n: 'Dow Jones (last close)', y: '^DJI', effect: 1, group: 'US', score: false },
  { k: 'nikkei', n: 'Nikkei 225', y: '^N225', effect: 1, group: 'Asia' },
  { k: 'hsi', n: 'Hang Seng', y: '^HSI', effect: 1, group: 'Asia' },
  { k: 'kospi', n: 'Kospi', y: '^KS11', effect: 1, group: 'Asia' },
  { k: 'shanghai', n: 'Shanghai Composite', y: '000001.SS', effect: 1, group: 'Asia' },
  { k: 'dax', n: 'DAX', y: '^GDAXI', effect: 1, group: 'Europe' },
  { k: 'ftse', n: 'FTSE 100', y: '^FTSE', effect: 1, group: 'Europe' },
  { k: 'brent', n: 'Brent crude', y: 'BZ=F', effect: -1, group: 'Macro' },
  { k: 'dxy', n: 'US Dollar Index', y: 'DX-Y.NYB', effect: -1, group: 'Macro' },
  { k: 'usdinr', n: 'USD/INR', y: 'INR=X', effect: -1, group: 'Macro' },
  { k: 'us10y', n: 'US 10Y yield', y: '^TNX', effect: -1, group: 'Macro' },
  { k: 'mcxCrude', n: 'MCX Crude', mcx: 'CRUDEOIL', effect: -1, group: 'MCX', score: false },
  { k: 'mcxGold', n: 'MCX Gold', mcx: 'GOLD', effect: 0, group: 'MCX' },
  { k: 'mcxSilver', n: 'MCX Silver', mcx: 'SILVER', effect: 0, group: 'MCX' },
  { k: 'mcxNg', n: 'MCX Natural Gas', mcx: 'NATURALGAS', effect: 0, group: 'MCX' },
];
const FLAT = 0.15; // % — smaller moves count as flat ("muted")

async function yahoo(sym) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=15m`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (dashboard)', Accept: 'application/json' }, signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`Yahoo ${sym}: HTTP ${r.status}`);
  const m = (await r.json())?.chart?.result?.[0]?.meta;
  if (!m?.regularMarketPrice) throw new Error(`Yahoo ${sym}: no price`);
  return { price: m.regularMarketPrice, prev: m.previousClose ?? m.chartPreviousClose, time: m.regularMarketTime * 1000, tz: m.exchangeTimezoneName };
}

/**
 * @param dhan       createDhan() client (or null in demo mode)
 * @param scrip      async () => scrip master (for MCX front-month ids)
 * @param giftCandles async () => GIFT NIFTY 5-min candles [{time, close}]
 * @param niftySpot  async () => { last, prevClose, marketOpen } for the implied-gap read
 */
export async function fetchGlobalCues({ dhan, scrip, giftCandles, niftySpot }) {
  const out = [], errors = [];
  const push = (c, v) => out.push({ k: c.k, n: c.n, group: c.group, effect: c.effect, mother: !!c.mother, score: c.score !== false && c.effect !== 0, ...v });

  // Yahoo, a few at a time
  const ys = CUES.filter(c => c.y);
  for (let i = 0; i < ys.length; i += 5) {
    await Promise.all(ys.slice(i, i + 5).map(async c => {
      try { const q = await yahoo(c.y); push(c, { source: 'Yahoo', symbol: c.y, price: q.price, prev: q.prev, time: q.time }); }
      catch (e) { errors.push(e.message); push(c, { source: 'Yahoo', symbol: c.y, error: e.message }); }
    }));
  }

  if (dhan) {
    // MCX front-month futures
    try {
      const s = await scrip();
      const ids = {};
      for (const c of CUES.filter(x => x.mcx)) { const f = s.commodityFuture?.(c.mcx); if (f) ids[c.k] = f; }
      const j = await dhan.ohlc({ MCX_COMM: Object.values(ids).map(f => +f.id) });
      for (const c of CUES.filter(x => x.mcx)) {
        const f = ids[c.k], q = f && j?.data?.MCX_COMM?.[f.id];
        if (q?.last_price) push(c, { source: 'Dhan', symbol: f.symbol, price: +q.last_price, prev: +q.ohlc?.close || null, time: Date.now() });
        else push(c, { source: 'Dhan', error: 'no quote' });
      }
    } catch (e) { errors.push('MCX: ' + e.message); for (const c of CUES.filter(x => x.mcx)) push(c, { source: 'Dhan', error: e.message }); }
    // GIFT NIFTY: last 5-min close vs NIFTY spot → implied opening gap
    const g = CUES.find(c => c.k === 'gift');
    try {
      const [c5, spot] = await Promise.all([giftCandles(), niftySpot()]);
      const last = c5.at(-1);
      if (!last) throw new Error('no GIFT NIFTY candles');
      // spot.last = yesterday's close before 9:15, the live spot during the session
      const ref = spot.last;
      push(g, { source: 'Dhan', symbol: 'GIFTNIFTY', price: last.close, prev: ref, time: last.time * 1000, vsLabel: spot.marketOpen ? 'vs NIFTY spot (premium)' : 'vs NIFTY close (implied gap)', gapPts: last.close - ref });
    } catch (e) { errors.push('GIFT: ' + e.message); push(g, { source: 'Dhan', error: e.message }); }
  }

  for (const r of out) {
    if (r.price != null && r.prev) {
      r.chg = r.price - r.prev; r.chgPct = r.chg / r.prev * 100;
      r.dir = Math.abs(r.chgPct) < FLAT ? 0 : Math.sign(r.chgPct);
      r.impact = r.effect * r.dir; // +1 good for Indian equities, -1 bad
      r.ageH = r.time ? (Date.now() - r.time) / 3600e3 : null;
    }
  }
  out.sort((a, b) => CUES.findIndex(c => c.k === a.k) - CUES.findIndex(c => c.k === b.k));

  // bias: average impact of the scored cues; the Dow futures (mother market) counts double
  const scored = out.filter(r => r.score && r.impact != null);
  const w = r => r.mother ? 2 : 1;
  const tot = scored.reduce((a, r) => a + w(r), 0), sum = scored.reduce((a, r) => a + w(r) * r.impact, 0);
  const b = tot ? sum / tot : 0;
  const bias = !tot ? null : {
    score: +b.toFixed(2), label: b > 0.3 ? 'Positive' : b < -0.3 ? 'Negative' : 'Mixed / muted', cls: b > 0.3 ? 'bull' : b < -0.3 ? 'bear' : 'neutral',
    good: scored.filter(r => r.impact > 0).map(r => r.n), bad: scored.filter(r => r.impact < 0).map(r => r.n), flat: scored.filter(r => r.impact === 0).map(r => r.n),
  };
  return { ts: Date.now(), cues: out, bias, errors };
}
