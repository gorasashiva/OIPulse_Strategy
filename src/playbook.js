// Reference cards for every study in the mentoring material. `where` says where it lives in the app.
export const PLAYBOOK = [
  {
    id: 'fivedots', title: '5 Dots Chart Indicators', tf: '3 min', where: 'Dashboard › chart + "5 Dots" card',
    src: ['19. 5 Dots Chart Indicators', '9. DOW & World Markets › Connect The Dots'],
    rules: [
      'VWAP default · Supertrend (10, 2) · VWMA 20 · Parabolic SAR (0.02, 0.02, 0.2) · RSI 14 (80/20)',
      'Volume dots: 2 consecutive bars ≥ 50K (Bank Nifty) / 125K (Nifty)',
      'Bullish only when price is above VWAP, VWMA, ST and SAR; bearish only when below all',
      'Price between VWAP and Supertrend = consolidation. 2 above + 2 below = range',
      'SAR is the weakest dot — first to flip. VWAP is the main character, RSI the supporting one',
      'Preferred volume window 10:00 AM – 2:30 PM. Never take a rejection trade that already failed once',
    ],
  },
  {
    id: 'rsi', title: 'RSI Zones', tf: '3/5 min', where: 'Dashboard › RSI pane + "RSI zone" card',
    src: ['19. 5 Dots Chart Indicators', '22. Interesting chart Patterns'],
    rules: [
      '40–50: No-trade zone',
      '50–75: Buy zone (Buy Fut / Buy CE / Sell PE) · 75–80: book 90% · >80 overbought · 85: book last 10%',
      '40–25: Sell zone (Sell Fut / Buy PE / Sell CE) · 25–20: book 90% · <20 oversold · 15: book last 10%',
      'After a parabolic opening move, wait for RSI to cool off before entering',
    ],
  },
  {
    id: 'twocandle', title: '2 Candle Theory (Kingdom model)', tf: '3/5 min', where: 'Dashboard › "2C" markers + checklist',
    src: ['23. 2 Candle Theory (zip)', '24. Live Trade on 2 Candle theory'],
    rules: [
      'Queen = OI, Weapons = Volume, Territory = RSI, Candles = battles, Bishop = SAR, Knight = ST(10,2), Rook = VWAP, Pawn = VWMA(20)',
      'LONG: futures above VWAP; OI shows Long Build-up / Short Covering; RSI 50–75/80; 2 consecutive bars ≥ volume threshold; all soldiers below the candles',
      'SHORT: futures below VWAP; OI Short Build-up / Long Unwinding; RSI 40–25/20; 2 bars ≥ volume threshold; all soldiers above the candles',
      'Enter on the 3rd candle. SL = 1st candle low (long) / high (short). If hit, "the fort is breached" — exit',
      'Take cues from allies: Dow futures, Asian & European indices, India VIX, crude, DXY, bond yields, USD/INR, events',
    ],
  },
  {
    id: 'golden', title: 'Golden Crossover', tf: '3 min', where: 'Dashboard › "GC" markers + checklist',
    src: ['30. Golden Crossover Strategy (zip)'],
    rules: [
      'Supertrend and VWMA pierce VWAP together',
      'Long: RSI 50–75, volume 50K+ (BN) / 125K+ (Nifty) → Buy CE / Sell PE',
      'Short: RSI 40–25, same volume → Buy PE / Sell CE',
      'Confirm with Trending OI of 5/7 strikes above & below ATM (Call OI falling + Put OI rising for longs)',
    ],
  },
  {
    id: 'gap', title: 'Gap Theory', tf: '3 min', where: 'Dashboard › gap boxes + "GAP" markers',
    src: ['32. Gap theory (zip)'],
    rules: [
      'A gap between consecutive 3-min candles is filled ~90% of the time within the next few candles',
      'Unfilled orders of big desks pull price back to fill them; a runaway gap may not fill',
      'In an up-trend with a gap below: wait for the fill, then buy in the trend direction (SL Supertrend)',
      'Risky counter-trade: price rejection toward an open gap, target = the gap',
      'Day gaps fill the next day / over a few days',
    ],
  },
  {
    id: 'quad', title: 'OI Spurts & 4 Quadrants', tf: '15 / 60 min', where: 'Dashboard › "Futures OI quadrant" · Options › chain table',
    src: ['14. Oi Spurts & 4Q', '13. What is Open Interest (zip)', '17. Going Deep in Oi Analysis'],
    rules: [
      'Price ↑ OI ↑ = Long Build-up · Price ↓ OI ↑ = Short Build-up · Price ↑ OI ↓ = Short Covering · Price ↓ OI ↓ = Long Unwinding',
      '50% rise in OI and 50% move in price = strong spurt',
      'For the intraday trend use the 60-minute OI view; 15-minute for trending OI',
      'When longs are unwinding, do not be a buyer there — you are only giving them an exit',
      'Sideways trending-OI graph = accumulation; buyers get no clear trend',
    ],
  },
  {
    id: 'trending', title: 'Trending OI Crossover', tf: '5–15 min', where: 'Options › Trending OI chart',
    src: ['28. Trending Oi Crossover Strategy (zip)'],
    rules: [
      'Track change in Call OI vs Put OI for strikes around ATM; a crossover = shift of strength',
      'LONG: PE OI rising and CE OI falling, PE line crosses above CE; RSI (3m) < 75 → Buy CE / Sell PE / Buy Fut',
      'SHORT: CE OI rising and PE OI falling, CE line crosses above PE; RSI (3m) > 25 → Buy PE / Sell CE / Sell Fut',
      'Strongest when the % change is large on both sides (drastic fall on one side, build-up on the other)',
    ],
  },
  {
    id: 'vix', title: 'India VIX', tf: 'same as index', where: 'Dashboard › VIX card',
    src: ['11. India VIX', '57. Pre Mentoring › VIX + OI & Global Markets'],
    rules: [
      'VIX 10–11 buy on dips · 12–14 add with caution · 15–16 stay cautious, unwind some · 17+ exit and wait',
      'Market ↑ VIX ↓ = bullish · Market ↑ VIX ↑ = bearish · Market ↓ VIX ↑ = bearish · Market ↓ VIX stable = bullish · Sideways & erratic = ignore',
      'Never stand in front of basket-order selling during crashes / black swans',
    ],
  },
  {
    id: 'iv', title: 'Implied Volatility', tf: '—', where: 'Options › IV card',
    src: ['18. Implied Volatility', 'Connect The Dots'],
    rules: [
      'Average IV of 3 strikes above + 3 below ATM, separately for CE and PE',
      '10-10: low IV, good for trend play · 10-15: premium erosion on the high side if market moves against',
      '20-20 / 28-28: mostly premium erosion, zig-zag day · 30-20 (≥10 diff): bullish for the higher-IV side if market moves that way',
      '40-40: stay away or play short straddle. IV crashes when buyers unwind',
    ],
  },
  {
    id: 'oh', title: 'Open = High / Open = Low', tf: '1st half', where: 'Options › Open & High card',
    src: ['40. Open & High Strategy (zip, manual + examples)'],
    rules: [
      'A big player hitting the ask at open makes Open = High on an option; price tends to come back to that high',
      'Calls: OH on CE + OH on futures = high probability. Puts: OH on PE + OL on futures = high probability',
      'OH on both CE and PE without futures = mild on both sides',
      'Enter only on momentum (price ↑ with volume, RSI > 50). Target ≈ ₹5 below OH price. Trail; never chase',
      'Avoid if premium fell > 50% from previous close or strike OI changed > 50%. Max 30% capital; avoid 2nd half',
    ],
  },
  {
    id: 'sr', title: 'Support & Resistance', tf: 'Daily → 15 min', where: 'Dashboard › S/R zones on chart',
    src: ['33. Support & Resistance (zip)'],
    rules: [
      'Mark zones on the daily chart, refine on 15 min. Treat them as zones, not single prices',
      'Short only after price retraces below resistance with Call OI building and Put OI covering',
      'Long only after price pulls back above support with Put OI building and Call OI covering',
    ],
  },
  {
    id: 'opening', title: 'Opening Trade & Pre-market', tf: '9:15 – 9:30', where: 'Pre-market tab',
    src: ['36. Opening Trade Strategy (zip)', '37. Opening Trade Live Examples', '26. Pre-market Analysis', '52. Premarket Data Analysis'],
    rules: [
      'High risk — only for experienced traders who can handle opening volatility',
      'Prepare from previous-day EOD futures data (where positions were built), trending OI, global cues and news',
      'Gap-down + failed attempt to reach previous close + rejection wick → one short trade; exit fast (RSI < 30)',
      'If RSI is already ≤ 20 at open, wait for a bounce and enter at Supertrend with VWAP as SL',
      'Huge gap days are tough — take only risk you can afford to lose',
    ],
  },
  {
    id: 'btst', title: 'BTST / STBT', tf: 'EOD, 3 min', where: 'Pre-market tab › BTST/STBT checker',
    src: ['38. BTST Strategy (zip)'],
    rules: [
      'BTST: close at day high with Long Build-up (OI at high) or Short Covering (OI at low); RSI > 60 → buy Fut / CE, sell PE',
      'STBT: close at day low with Short Build-up (OI at high) or Long Unwinding (OI at low); RSI < 40 → sell Fut / CE, buy PE',
      'Short covering shifting to long build-up gives the best BTST. Never carry fresh stock positions if daily RSI > 75',
      'Check global cues; on event days data takes a back seat',
    ],
  },
  {
    id: 'expiry', title: 'OI Expiry Day Strategy', tf: 'Week of expiry', where: 'Options › Expiry read',
    src: ['25. Oi Expiry Day Strategy (zip)', '34/46/51. Expiry Day Commentary'],
    rules: [
      'Study the whole week: 5 strikes either side of ATM (10 if high volatility); round strikes matter most',
      'Find where sellers write (short build-up) and sit on the opposite side as a buyer',
      'Long unwinding on both sides = sellers take over both sides, only premium erosion — no buying',
      'Sellers write the side whose buyers are weak (unwinding)',
    ],
  },
  {
    id: 'hero', title: 'Hero or Zero', tf: '2:30 – 3:00 PM expiry', where: 'Options › Hero/Zero card',
    src: ['41. Hero or Zero Strategy (zip)'],
    rules: [
      '1–2 strikes OTM priced ₹20–50, only in the closing hour of expiry',
      'Track ATM and a couple of OTM strikes for writers covering — 100–200 pt moves double/triple premiums',
      'Deploy ~10% of profits, never capital. Do not average a losing position',
    ],
  },
  {
    id: 'movers', title: 'Market Movers (F&O stocks)', tf: 'Intraday', where: 'Market Movers tab',
    src: ['43. Market Mover Strategy (zip)'],
    rules: [
      'Stocks breaking an 8–9 day high/low can give 1–2%',
      'High-probability long: ≥ 8-day high + Open=Low + Long Build-up. Short: ≥ 8-day low + Open=High + Short Build-up',
      'Enter after price moves above VWAP (long) / below VWAP (short); prefer high-volume liquid names',
    ],
  },
  {
    id: 'straddle', title: 'Straddle', tf: '5 min', where: 'Options › Straddle chart',
    src: ['44. Straddle Strategy (zip)', '45. Straddle Live Trade Outcome'],
    rules: [
      'Short straddle after 9:30 when both ATM CE and PE trade below their own VWAP; SL above VWAP; exit on decay / EOD',
      'Long straddle on event days (e.g. Budget) when both legs close above VWAP; exit on lower-low formation',
      'Buy straddles when IV is low; high IV can lose even with a move (IV crush)',
    ],
  },
  {
    id: 'patterns', title: 'Interesting Chart Patterns', tf: '3 min', where: 'Dashboard (visual)',
    src: ['22. Interesting chart Patterns'],
    rules: [
      'Trend day: Supertrend crosses VWAP and price never returns to VWAP; 2 consecutive 100K+ bars hint at a large move',
      'False breakout: VWAP breakout on a big bar with no follow-up volume gets pulled back — wait for follow-up',
      'Narrow VWAP–ST gap → keep wider stops. Sideways day: 10–20 pts around VWAP, buyers can\'t win',
    ],
  },
  {
    id: 'global', title: 'DOW & World Markets', tf: 'Pre-open', where: 'Pre-market tab › Global cues',
    src: ['9. DOW & World Markets (zip)', '21/35/39/42. Market Overviews'],
    rules: [
      'Dow futures (mother market), Nikkei, Hang Seng, Kospi, Shanghai before open; Europe (DAX, CAC, FTSE) late session',
      'Rising Dollar Index and crude hurt our market; a falling rupee is negative',
      'Muted globals before events → both sides wait and watch',
    ],
  },
  {
    id: 'risk', title: 'Risk, Capital & Psychology', tf: 'Always', where: 'Pre-market tab › Risk & Journal',
    src: ['2. Over Confidence Kills', '3. Clear Mindset', '5. Trading Psychology', '6. Mentors Advice', '8. Creating Right Mindset', 'Pre Mentoring › Protecting Trading Capital'],
    rules: [
      '"Save your trading capital to live to trade another day" · "Take profits like a King and losses like a Squirrel"',
      'Follow the 1% risk rule; plan to survive a full quarter of losing streaks',
      'Acceptable outcomes: small profit, big profit, small loss, break-even — never a big loss',
      'A scalper needs only 1–2 good trades a day: win battles, not the war',
    ],
  },
];
