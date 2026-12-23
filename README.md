# Mentor Desk — options-scalping dashboard

A personal browser dashboard that turns every study from the **10th Mentoring Program** (all PDFs plus the PDFs inside the zips) into live checklists, signals and charts. It uses **Dhan API v2** for data and **TradingView Lightweight Charts** (open source, v5) for charts.

It runs in **demo mode** with synthetic data until you add a Dhan access token.

## Quick start

```bash
cd dhan-mentor-dashboard
npm install
npm run dev          # API on :8787 + Vite on :5173 (opens the browser)
```

Production-style single server:

```bash
npm start            # builds, then serves app + API on http://localhost:8787
```

### Connect Dhan

1. Go to web.dhan.co → Profile → *Access DhanHQ APIs*. Generate an **access token** and note your **Client ID**. You need an active Data API subscription.
2. Provide the credentials in one of two ways:
   - Copy `.env.example` to `.env` and fill in `DHAN_CLIENT_ID` and `DHAN_ACCESS_TOKEN`, then restart.
   - Or paste them in the app's **Settings** tab. They are kept only in the local server's memory.
3. Dhan tokens expire (usually after 24 h). When the status pill shows `LIVE · ERROR`, paste a fresh token.

The token never reaches the browser. The page calls the local server (`/api/...`), and the server calls `https://api.dhan.co/v2` with the `access-token` / `client-id` headers. The server respects Dhan's rate limits: data 5/s, quote 1/s, option chain 1 per 3 s.

## What Dhan data is used

| Need | Dhan endpoint |
|---|---|
| 1-min futures OHLC + OI (current month, resolved from the instrument master) | `POST /v2/charts/intraday` |
| India VIX intraday (`IDX_I` 21) | `POST /v2/charts/intraday` |
| Daily bars for S/R, EOD read, movers' 8-day breakouts | `POST /v2/charts/historical` |
| Option chain (OI, prev OI, LTP, prev close, IV) | `POST /v2/optionchain`, `/optionchain/expirylist` |
| Open/High/Low of option strikes and futures | `POST /v2/marketfeed/ohlc` |
| F&O stock quotes for Market Movers | `POST /v2/marketfeed/quote` |
| Token check | `GET /v2/profile` |
| Security IDs | `https://images.dhan.co/api-data/api-scrip-master.csv` (downloaded once a day into `data/`) |

Index IDs: NIFTY 13, BANKNIFTY 25, FINNIFTY 27, INDIA VIX 21.

## Studies → where they live

| Study (source PDF) | In the app |
|---|---|
| 5 Dots: VWAP, Supertrend 10/2, VWMA 20, PSAR, RSI 14, volume bars (19, Connect the Dots) | Dashboard chart + "5 Dots" card |
| RSI zones 40–50 no-trade / 50–75 buy / 75–80 book… (19) | RSI pane + "RSI territory" card |
| 2 Candle Theory (23, 24) | `2C` markers + live checklist (entry on 3rd candle, SL 1st candle) |
| Golden Crossover (30) | `GC` markers + checklist |
| Gap Theory (32) | Open gaps drawn on chart, `GAP` signals, day-gap card |
| OI Spurts & 4 Quadrants (13, 14, 17) | Futures OI quadrant card (15m / 60m / day), chain table |
| Trending OI Crossover (28) | Options tab: CE vs PE OI-change chart with confirmed crossovers |
| India VIX (11) | VIX card: level tips + VIX-vs-market read |
| Implied Volatility (18) | IV card: average of 3 strikes above and 3 below ATM, CE vs PE |
| Open = High / Open = Low (40) | OH/OL card: probability table, avoid rules, target |
| Support & Resistance (33) | Daily pivot zones drawn as S1–S3 / R1–R3 |
| OI Expiry Day Strategy (25, 34/46/51) | Expiry-day OI read: who is writing, which side to buy |
| Hero or Zero (41) | Hero/Zero card, active 2:30–3:00 PM on expiry |
| Straddle (44, 45) | ATM straddle chart, both legs vs their own VWAP |
| BTST / STBT (38) | Pre-market tab checker |
| Opening trade / pre-market (26, 36, 37, 52) | EOD futures read + gap + opening plan |
| DOW & world markets (9, market overviews) | Global cues checklist with links |
| Market Movers (43) | F&O stock scan: 8-day breakout + OH/OL + OI read |
| Risk, capital & psychology (2, 3, 5, 6, 8, pre-mentoring) | Risk calculator, daily loss limit, mantras, trade journal |

The **Playbook** tab lists every rule with its source.

## Things to know

- **Volume thresholds** (50K BN / 125K Nifty on 3/5-min bars) come from the course and are years old. Lot sizes and market volume have changed since, so tune them in Settings.
- **Trending OI** needs option-chain snapshots over time. The server records one per minute during market hours for the underlying/expiry you are viewing, keeps them for the day in `data/`, and measures change vs previous-day OI. Start the app before 9:15 for a full-day graph.
- Signals are study aids built from the mentor's rules. They are not trade calls, so confirm with your own reading.
- Personal data (settings, journal, global-cue inputs) stays in your browser's localStorage.

## Scripts

| | |
|---|---|
| `npm run dev` | API (auto-restart) + Vite dev server |
| `npm start` | build and serve on one port |
| `npm test` | unit tests for indicators and strategy rules |

## Option Ideas tab — live paper trading + sound alerts

`server/paper.js` paper-trades the option-buying ideas in `src/optionIdeas.js` (Straddle VWAP, 5 Dots,
5 Dots + Straddle confluence, 2C/GC/Gap chart signals, Open=High on options) **during market hours, on the server,
with or without a browser open. No orders are sent to Dhan.**
- every 20 s the engine runs on live data; a new signal (≤ 4 min old, before 15:10) is bought at the live option LTP
- futures / premium SL and targets are checked on every WebSocket tick; other exits follow the idea's rule; square-off 15:20
- daily loss stop (default ₹10,000) blocks new entries; lots, underlyings and ideas are set in the tab (data/paper-config.json)
- the book is saved to `data/paper-<date>.json` and streamed to the tab; each entry/exit plays a sound
  (rising = CE, falling = PE, chirp = profit, low tone = loss), with optional voice and desktop notifications
- the "Replay" section runs the same rules over the whole session (backtest); CLI: `npm run backtest:options -- [YYYY-MM-DD]`
- the server must be running from before 9:15 with a valid access token

### Exit plan (Straddle, 5 Dots, Confluence) — `server/exitPlan.js`

Chosen from a replay of the 17–23 Dec paper trades (101 trades, 1-min option candles). It replaces "hold until the
idea's VWAP exit" for these three ideas; chart signals and Open = High keep their own SL/targets.

| Lots | Lot A | Lot B (runner) |
|---|---|---|
| 2 (default) | sells on the first tick ≥ entry **+30%** | stop moves to **entry once +20%**; from **+30%** it trails at entry + **70%** of the best gain |
| 1 | — | the single position is the runner |
| 3+ | half the lots (rounded down) | the rest |

- runner stops act on **1-minute closes** (as in the replay), so a wick does not stop it out; lot A's target acts on ticks
- the idea's own exit, "signal withdrawn" and 15:20 still close any leg that is open
- for comparison each leg also records where three alternatives would have exited: the idea's exit alone,
  the plain +30%/70% trail, and +30% then 2 × ATR(14) of the option's 3-min bars. The tab's
  "Exit plan vs alternatives" box totals them for the day (gross, same entries)
- switch it off or change the numbers with `POST /api/paper/config {"exitPlan": {"enabled": false, "targetPct": 30, "bePct": 20, "trailOnPct": 30, "keep": 0.7}}`
- 2 lots doubles capital (≈ ₹3.5 lakh at the busiest moment on 17–23 Dec) and doubles losses on the idea's own stops

## Global cues (Pre-market tab)

`/api/global-cues` (cached 90 s) combines:
- **Dhan** (your token): GIFT NIFTY (IDX_I 5024, from 5-min candles because its quote snapshot is stale) shown as
  points vs the NIFTY close (implied gap) or vs the live spot, plus MCX crude / gold / silver / natural gas front months.
  Dhan carries no US/Asian/European indices, dollar index or US yields, and its USD-INR futures in the instrument master are expired.
- **Yahoo Finance public chart endpoint** (no key, some quotes ~15 min delayed): Dow/S&P/Nasdaq futures, Dow cash,
  Nikkei, Hang Seng, Kospi, Shanghai, DAX, FTSE, Brent, Dollar Index, USD/INR, US 10Y.
Rising crude, dollar, USD/INR and yields count as negative; Dow futures count double; |move| < 0.15 % is flat.
The resulting global bias also feeds the Dashboard bias with a small weight.

## Profit protection in Option Ideas

Open http://localhost:8787/#ideas and scroll to Profit protection. This is a paper-only shadow experiment. Original entries, stops, targets, manual exits, position sizing and loss limits remain active. There is no automatic switch to adaptive exits.

### Live records

Each position tracks observed high, low, peak time, maximum favourable and adverse excursion (MFE and MAE in gross rupees), giveback and retained percentage. A negative retention means a winner went below entry. Positions already open at startup are partial. Feed outages can hide price extremes. The server checkpoints the paper book every three seconds while ticking, and immediately on entry, shadow trigger and exit. No raw tick tape is stored.

Completed 3-minute futures bars supply directional VWAP, Supertrend, VWMA, PSAR and RSI alignment. Reversal volume, swing rejection, RSI reversal and opposing OI buildup flag weakness. The upgraded server also uses premium RSI and opposite-leg VWAP when matching candles are already cached by the idea engine. Missing or stale studies cannot raise a floor.

One experimental risk unit is the larger of 6% of entry premium and half of 14-bar futures ATR, fixed on first valid observation. This is a heuristic, not an option valuation model. Strong trends arm at two units and retain 30% of peak profit, rising to 55% at four units. Weakening and exhaustion arm at one unit and retain 60% and 80% respectively. Floors only rise. The shadow exit records the first observed trade price at or below the floor, including gap-through losses. A baseline exit ends observation for both paths. There is no simulated re-entry or order routing.

The gross portfolio alert floor ratchets at 20%, 50%, 70% and 80% of observed P&L from Rs 5k, 10k, 20k and 40k respectively. It never closes positions or pauses entries. Day peaks and drawdowns only cover the observed period.

### Comparison

Expand Compare exits across sessions and choose Refresh comparison. Set an estimated charge per completed round trip (default zero). The same cost is deducted from both paths. Gross capture divides total P&L by the sum of the same baseline-window peaks, not simultaneous portfolio profit. Earlier / worse counts shadow exits before the baseline and the subset earning less. Manual and automatic baselines have separate rows. Trending and Mixed reflect the first valid directional alignment. Open, legacy and partial trades are excluded from paired results. Daily portfolio totals include those positions at baseline values wherever no shadow exit exists.

Review multiple completed sessions, each strategy and different market regimes. Compare net differences, drawdown, former winners ending negative and winners cut short. Keep sampled results separate from raw ticks. Overlapping positions are correlated. This comparison cannot estimate changed entries after earlier exits, actual bid/ask fills or future returns.

### Deployment

The one-session bridge scripts/observe-session.mjs reads the older running server on localhost and samples its WebSocket up to four times per second. It uses futures context only. It writes data/observed-YYYY-MM-DD.json and a temporary dist/observed.json for the dashboard. It stops after 15:31 IST or when the upgraded server takes over. Its preview covers the sampled session only. Do not launch multiple copies.

For subsequent sessions start the upgraded server with npm start and a current Dhan session. The normal build clears the temporary preview. The native server needs no bridge. GET /api/paper includes guardVersion 1. GET /api/paper/comparison?cost=0 reads saved books, including matching completed observations from the bridge. The old in-memory token does not survive restart. Do not restart an active session without a working replacement.

Run npm test to check the rules and persistence.
