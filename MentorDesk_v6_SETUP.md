# Mentor Desk for TradingView

[Open the Pine v6 source](MentorDesk_v6.pine) · [Original Mentor Desk rules](STRATEGY_ENTRY_EXIT_MODELS.md)

This overlay keeps an independent simulated position for every accepted entry. Its table and labels are the paper ledger. It does not place orders, connect to the Dhan server or populate TradingView Strategy Tester. A single net position would lose the distinction between simultaneous calls, puts and repeated strikes.

## Setup

1. Open a standard **one-minute NSE near-month futures chart** for the desired index. Choose the actual contract where possible. Use regular market hours and load the 09:15 bar plus several prior sessions for calibration. Indicators need futures volume.
2. Paste all of `MentorDesk_v6.pine` into a new TradingView Pine Editor indicator. Save it and select **Add to chart**. Set the matching underlying, strike interval and **total units** equal to your lot size multiplied by lots. Quantity defaults to one unit. Check your contract specification.
3. Default futures mode is a chart preview. It uses futures prices for entries, stops and P&L. It supports 5 Dots, Golden Crossover, Gap and the selected Two Candle setting. Option-only entries and premium trails require step 4.
4. For full option mode, set the **actual expiry as YYMMDD**, center strike equal to the rounded 09:15 spot close and exchange strike interval. Enable **Use option premiums**. The script constructs seven strikes around the center, both calls and puts. Use the [TradingView NSE ticker format](https://in.tradingview.com/support/solutions/43000480528-how-can-i-open-nse-options-on-the-chart/). Check the table for available quotes and ATM match. Example only, center 25,600 and spacing 50 cover 25,450 through 25,750.
5. The default Two Candle setting suppresses that pattern. [TradingView's standard traditional-futures OI](https://www.tradingview.com/support/solutions/43000685269-open-interest/) is daily. If you have an intraday symbol whose close represents actual OI, use **Custom 3m OI** and enter the full ticker. The price-only approximation explicitly bypasses the OI-change test, labels the pattern **2C~** and omits the OI warning in protection. Do not substitute volume for OI.
6. To receive alerts, create an alert on this indicator and select **Any alert() function call**. Multiple independent events may occur in one minute. Changing inputs recomputes history. Recreate any running alert after changing settings.

## Reading the chart

Green labels are buys, red labels are sells and purple labels are simulations or warnings. An option **BUY PE** opens bearish exposure. **SELL PE** closes that put. In futures mode **SELL FUT SHORT** opens a short and **BUY TO COVER** closes it. Match each entry and exit by its daily position number. Same-minute messages share a label. TradingView retains the newest 500 labels.

| Tag | Entry | Normal exit |
|---|---|---|
| PAIR | Completed 5m opening pair on opposite sides of VWAP, buy stronger leg | Held leg closes below its own VWAP |
| 5D | Fresh 3m four-line alignment with RSI | Adverse futures VWAP close |
| CONF | Fresh 5D and last completed 5m pair agree | Adverse futures VWAP close |
| A-2C / B-2C | Two Candle with course / prior-volume threshold | First bar extreme or futures R target |
| A-GC / B-GC | Golden Crossover with course / prior-volume threshold | Signal VWAP or futures R target |
| A-GAP / B-GAP | First gap fill with trend recovery | Signal Supertrend or futures R target |
| OH | Opening-high option breaks preceding three highs with RSI above 50 | Five-bar premium low or opening premium minus ₹5 |

A and B are independent. The gap rule has no volume filter so both can buy the same contract. Disable a switch to exclude it from the whole simulated book. Chart stops and targets are **futures levels** even when trading options. OH levels are premium prices.

## Handling positions

- Signals are evaluated at candle close. The next contiguous minute's open is used for simulated entry, with confirmation and alert at the **end** of that minute. ATM uses the last completed spot close. The opening pair stays fixed. Each entered strike is retained until exit. Missing entries are skipped, never replaced by a different strike.
- A new entry must be before **15:10 IST** and pass the prior confirmed net P&L loss gate. Positions exit on the 15:19 bar closing at **15:20 IST** or the next available in-session close. With no closing bars, unresolved positions are counted and cleared next session without fabricating a fill. No overnight carry.
- Use the optional manual timestamp at the start of the desired one-minute candle and its daily ID to simulate a manual exit at that candle's close. A blank ID flattens all. This is one historical input, not an interactive broker control.
- Stops take priority when both levels occur in a minute. Futures preview and OH account for opens through levels. A futures-triggered option exit uses that minute's option close. Missing quotes leave the last mark unchanged. A forced exit with missing data is marked **STALE**. A star in the panel denotes a delayed mark.
- **Shadow** keeps the normal exit and logs the alternative. **Exit on trail** changes the simulated book and can affect the daily gate and subsequent entries. **Off** disables both. No partial quantities. Shadow alerts can be hidden. The day floor issues an alert only.
- Protection observes confirmed premium closes. One unit is fixed at the greater of 6% of entry and half of futures ATR(14). Strong arms at 2 units and keeps 30%, increasing to 55% at 4 units. Weakening and exhaustion arm at 1 unit and keep 60% and 80% respectively. The highest applicable floor persists. An observed close through the floor can realize less. The table's S marks the recorded shadow result.
- Daily P&L is gross INR, rounded per position. The panel lists the first eight open positions. Totals include all. Skipped counts queued entries that could not be filled. Gaps counts prior-session unresolved positions. The Data Window also reports portfolio values.

## Differences from the server

The script uses a fixed expiry and 14 option contracts to stay within [Pine data request limits](https://www.tradingview.com/pine-script-docs/writing/limitations/). It cannot discover the Dhan chain, historical expiries, Dhan corrections, the server's four-minute polling allowance, three-scan signal withdrawal, manual actions in the server book or tick-by-tick order. Recenter and change expiry when reviewing different sessions. A mismatched opening center suppresses PAIR, CONF and OH. Dynamic ATM outside the basket is skipped. A missing quote is never interpreted as a zero-priced option.

Pine built-in indicators, loaded history, previous option close, missing bars and exchange feeds may differ from Mentor Desk. The OH previous close is the last available prior session minute. The calibrated threshold uses up to five prior loaded sessions by default. There is no order-book spread, fees or slippage model. Maximum favourable and adverse observations use closes, not intraminute extremes. Manual-only Playbook ideas are not automatic signals. The source guide distinguishes these from the ten automated variants.

Local checks used a third-party syntax parser and a simulated transaction harness. TradingView compilation and your account's NSE feeds still need on-platform verification.
