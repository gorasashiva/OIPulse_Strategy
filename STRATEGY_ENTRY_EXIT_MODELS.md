# Mentor Desk | Strategy entries and exits

**Source snapshot • 21 December 2026 • All times IST • Prices in ₹ unless marked as futures points**

Mentor Desk has **six independently switchable paper strategies**. Two switches each run three chart patterns, giving **ten entry variants** before splitting calls and puts. Every automatic entry buys one option contract type. A bearish signal buys a put. The engine does not short options, open both straddle legs together, place broker orders or carry overnight.

## Quick reference

| # | Paper switch | Entry model | Entry clock | Normal exit |
|---|---|---|---|---|
| 1 | `straddle` | Opening ATM pair on opposite sides of VWAP | 5m signal bars 09:30–14:25 | Bought leg closes below its 5m VWAP |
| 2 | `fiveDots` | Fresh four-line alignment with RSI | 3m signal bars 09:30–14:30 | Futures closes across 3m VWAP |
| 3 | `confluence` | Fresh 5 Dots with matching straddle direction | Same as #2 | Same as #2 |
| 4 | `chart` | Two Candle Theory, course volume | Next 3m bar | First candle extreme or 2R |
| 5 | `chart` | Golden Crossover, course volume | Next 3m bar | Signal VWAP or 2R |
| 6 | `chart` | Gap fill and trend recovery | Next 3m bar | Signal Supertrend or 2R |
| 7 | `chartCal` | Two Candle Theory, calibrated volume | Next 3m bar | Same as #4 |
| 8 | `chartCal` | Golden Crossover, calibrated volume | Next 3m bar | Same as #5 |
| 9 | `chartCal` | Gap fill in calibrated scan | Next 3m bar | Same as #6 |
| 10 | `openHigh` | Opening high followed by premium breakout | 1m signal bars 09:30–12:30 | Five-bar premium low or opening premium minus ₹5 |

**How to read the clock.** Times refer to the start of the signal candle. The theoretical entry follows the candle. A 09:30 five-minute signal can enter at 09:35. A 14:30 three-minute signal can enter at 14:33. Missing candles can delay the entry. The server applies a separate cutoff before 15:10. All paper positions are subject to the [common exits](#common-exits).

**Jump to** [Execution rules](#execution-rules) · [Directional VWAP](#1-directional-straddle-vwap) · [5 Dots](#2-fresh-5-dots) · [Confluence](#3-confluence) · [Chart models](#4-through-9-chart-models) · [Open = High](#10-open-equals-high) · [Manual setups](#manual-setups) · [Study filters](#study-filters) · [Shadow exits](#shadow-exits) · [Replay](#replay-and-audit)

## Execution rules

### Instruments, indicators and settings

- **CE** means call, **PE** means put. **ATM** is the strike nearest spot under the model's rounding rule. **OTM** means out of the money. **OI** means open interest. **SL** means stop-loss.
- Signals use near-month futures or the actual option premium as specified below. The paper server chooses the first available expiry. It obtains quantity from the resolved lot size multiplied by configured lots.
- The engine estimates strike spacing from the most frequent difference between adjacent strikes. It rounds spot to that step using the last one-minute spot close timestamped at or before the reference time, falling back to the first available spot bar. A missing contract or missing required bars can prevent an entry.
- One-minute data is aggregated from 09:15. VWAP accumulates typical price `(high + low + close) / 3` weighted by volume and resets each session. Default indicators are Supertrend (10, 2), VWMA (20), Parabolic SAR (0.02 start, 0.02 increment, 0.20 maximum) and RSI (14).
- The server's saved configuration at this snapshot enables BANKNIFTY and NIFTY, one lot per position, all six switches and a ₹1,00,000 daily loss threshold. FINNIFTY is supported but unselected. Settings can change. The source defaults are ₹10,000 and calibrated chart entries off.
- The dashboard chart can use different timeframe and study settings. Browser settings do not automatically rewrite the paper engine's parameters.

### From signal to paper fill

1. During the server's weekday market window, the paper engine attempts a scan every 20 seconds, skipping overlapping scans. It reconstructs the session from candles.
2. The strategy must still show an **open** trade. Its theoretical entry timestamp must be no more than 240 seconds old. A new entry requires an enabled strategy, selected underlying, enabled paper engine, a scan time before 15:10 and an unbreached daily loss threshold.
3. The identity combines session date, underlying, idea, signal text and option name. An identity already in the book cannot reopen. Different strategies may buy the same strike simultaneously. Several rows may represent exposure to a single move.
4. The paper entry uses the latest option tick if under 60 seconds old, otherwise the engine's latest option close. The recorded signal price is the theoretical entry bar open. These can differ substantially.
5. Gross P&L is `round((exit or current premium − paper entry premium) × quantity)` per position. Open and booked P&L both count toward the daily loss check. A positive configured limit blocks new entries while net P&L is at or below its negative value. Zero disables that check. Recovery can allow new entries again.

### Common exits

| Trigger | What actually happens |
|---|---|
| Strategy exit | The next successful scan closes a position when its reconstructed trade has an exit. VWAP exits require a candle comparison. |
| Price SL or target | Chart models monitor futures ticks. Open = High monitors option ticks. These checks can act between scans. |
| Manual exit | The selected paper position closes at the available mark. This does not disable future signals. |
| Signal withdrawn | If the identity disappears for three consecutive successful scans of that underlying, the position closes. A reappearance resets the count. |
| End of day | The first eligible cycle at or after 15:20 squares off remaining positions. This requires the server to be running. |
| Pause or daily loss limit | Blocks entries. Neither directly closes the book. |

Where no explicit fill price is supplied, the exit uses the latest available option tick, then stored mark, then entry price as fallback. A stale mark can distort results. Futures thresholds are triggers, not option fill prices. There is no automatic partial profit booking in the baseline engine.

## 1. Directional Straddle VWAP

**Contract.** Fix one strike from spot at the first futures minute. Track both CE and PE at this strike for the entire session. Compute each leg's own five-minute VWAP on matching timestamps.

| Completed five-minute closes | Entry |
|---|---|
| CE above CE VWAP and PE below PE VWAP | Buy the fixed-strike CE |
| PE above PE VWAP and CE below CE VWAP | Buy the fixed-strike PE |
| Both above, both below, equality, or no matching pair | No directional entry |

**Timing.** Signal bar starts at or after 09:30 and before 14:30. Enter at the first option minute at or after the five-minute bar ends. The last live five-minute bar is normally withheld while it may be forming. No fresh crossing is required. Only one position per underlying in this model can be open. Re-entry is possible on a later eligible bar after exit.

**Exit.** A completed five-minute close of the purchased leg strictly below its own VWAP closes the trade. Equality holds. The opposite leg crossing alone does not exit. There is no fixed premium SL or profit target. A CE bought at 10:05 can stay open even when both legs move above VWAP.

## 2. Fresh 5 Dots

Use three-minute futures bars. The four lines are VWAP, Supertrend, VWMA and PSAR. RSI supplies the fifth condition.

| Requirement | Buy CE | Buy PE |
|---|---|---|
| Current futures close | Above all four lines | At or below all four lines |
| Current RSI | Strictly above 50 | Strictly below 50 |
| Previous bar | Did not already have all four lines below price | Did not already have all four lines at or above price |

**Freshness matters.** The previous check tests line alignment alone. If all four lines were already aligned and RSI only now crosses 50, there is no fresh entry. The implementation counts a line equal to the close on the bearish side. It does not require a volume threshold, OI confirmation or an RSI ceiling here.

**Entry.** Use a signal bar starting from 09:30 through 14:30 inclusive. Require a following futures bar on the same date. Select ATM at that following bar's timestamp and buy the first available option minute at or after it.

**Exit.** For CE, the three-minute futures close must fall below futures VWAP. For PE, it must rise above futures VWAP. Equality, losing one indicator, RSI reversal and the option crossing its own VWAP are insufficient by themselves. No fixed premium SL or target. One open position per underlying for this model.

## 3. Confluence

1. Require the entire fresh 5 Dots setup from #2, including time and direction.
2. Find the latest completed five-minute opening-ATM pair whose end is no later than the three-minute signal close. A bullish signal requires CE above its own VWAP and PE below. A bearish signal requires the reverse. Missing or neutral confirmation rejects the trade.
3. Buy the **current ATM** at the next futures bar, which can differ from the **opening ATM** used for confirmation.

**Exit.** The same three-minute futures VWAP rule as #2. Losing the five-minute confirmation alone never exits. This model has its own position slot. #2 and #3 can both enter.

**Timing example.** At a 10:03 three-minute close, the latest eligible five-minute bar ends at 10:00. The bar ending at 10:05 cannot confirm this signal.

## 4 through 9. Chart models

Both chart switches run Two Candle Theory, Golden Crossover and Gap Theory. The pattern determines the stop. The switch determines the volume threshold.

| Underlying | Course volume per 3m bar | Minimum gap in futures points | Calibrated volume |
|---|---:|---:|---|
| NIFTY | 125,000 | 5 | Prior-session 90th percentile |
| BANKNIFTY | 50,000 | 12 | Prior-session 90th percentile |
| FINNIFTY | 50,000 | 5 | Prior-session 90th percentile |

The calibrated scan pools all available three-minute futures volumes dated before the trading day, sorts ascending and takes zero-based index `floor(0.90 × (count − 1))`. No usable positive threshold means the entire calibrated scan is skipped. The paper server requests seven days of futures history. The dashboard's FINNIFTY default is 20,000. Dashboard volume thresholds are scaled to one-third for 1m and tripled for 15m or longer.

### Shared entry, risk and exit

- These patterns have no separate 09:30 start gate. After a signal, require a next same-day three-minute bar starting before 15:20. The server additionally enforces its 15:10 cutoff.
- Define **E** as the next three-minute futures open and **S** as the pattern stop. For CE, `R = E − S`. For PE, `R = S − E`. Reject zero or negative risk. Select ATM at that next timestamp and buy the corresponding option at the first available minute, subject to paper fill rules.
- **CE exit** when futures reaches or falls below S, or reaches or exceeds `E + 2R`. **PE exit** when futures reaches or exceeds S, or reaches or falls below `E − 2R`. These are fixed levels. A later change in VWAP or Supertrend does not move them.
- The 2R target is in **futures points**. Option P&L depends on premium movement. For example, a CE setup with E = 25,600 and S = 25,580 has R = 20 and target 25,640. A PE setup with E = 25,600 and S = 25,620 targets 25,560.
- Within each scan, another Two Candle or Golden signal of the same pattern and direction is suppressed for the next three bar indices. Opposite directions and different patterns are independent. Gap signals bypass this cooldown. Multiple chart positions can overlap.

### 4 and 7. Two Candle Theory (2C)

Let A and B be consecutive three-minute bars in the same session. Let P be the bar immediately before A. P can belong to the previous session. Require all rows on one side.

| Test | Bullish → buy CE | Bearish → buy PE |
|---|---|---|
| Candle bodies | A and B both close above their opens | A and B both close below their opens |
| Trend lines | Both closes strictly above all four lines | Both closes strictly below all four lines |
| Futures price and OI from P close to B close | Long buildup or short covering | Short buildup or long unwinding |
| RSI on A | At least 50 | At most 40 |
| RSI on B | 50–75 inclusive | 25–40 inclusive |
| Volume | A and B each meet threshold | A and B each meet threshold |
| Entry | Following candle, the third bar | Following candle, the third bar |
| Stop | A low | A high |
| Target | E + 2R | E − 2R |

A zero price or OI change fails the quadrant test. Only B has the outer RSI bound. The dashboard can vary its RSI upper setting, with the bearish lower bound calculated as 100 minus that setting. #4 uses course volume and #7 uses calibrated volume.

### 5 and 8. Golden Crossover (GC)

| Test | Bullish → buy CE | Bearish → buy PE |
|---|---|---|
| Supertrend versus VWAP | Crosses from at/below to above | Crosses from at/above to below |
| VWMA versus VWAP | Same upward cross | Same downward cross |
| Timing | Both crosses within current and previous two bars, at least one on current bar | Same |
| Current alignment | Both lines strictly above VWAP | Both lines strictly below VWAP |
| Current RSI | 50–75 inclusive | 25–40 inclusive |
| Current volume | At least threshold | At least threshold |
| Stop | Signal-bar VWAP | Signal-bar VWAP |
| Target | E + 2R | E − 2R |

Both crossings can occur on the same bar. The search stops at the session boundary. The crossing comparison itself uses the preceding bar. There is no automatic PSAR, candle-colour or trending-OI condition. #5 uses course volume and #8 uses calibrated volume.

### 6 and 9. Gap fill and continuation (GAP)

1. Compare adjacent bars within one session. If the new open exceeds the previous high, use that high and the new open as gap boundaries. Below the previous low, use the new open and previous low. Otherwise use the previous close and new open if their distance meets the minimum. The selected gap width must meet the instrument minimum.
2. Reject an upward gap if its creation bar trades down to the lower boundary. Reject a downward gap if its creation bar trades up to the upper boundary.
3. Examine only the **first later fill** in the same session. If this fill fails confirmation, the algorithm stops checking that gap.

| Test | Upward gap → buy CE | Downward gap → buy PE |
|---|---|---|
| First fill | Low touches or breaks lower edge | High touches or breaks upper edge |
| Recovery | Close at or above lower edge | Close at or below upper edge |
| Supertrend | Up | Down |
| Futures close versus available VWAP | Above | Below |
| Stop | Supertrend on fill bar | Supertrend on fill bar |
| Target | E + 2R | E − 2R |

If VWAP is missing, the implementation uses a permissive fallback. The gap itself has no volume or RSI filter. #6 and #9 can therefore duplicate the same signal whenever both scans run. An overnight gap is handled separately by the opening plan.

## 10. Open equals High

This strategy buys the **recovering option itself**. It can select a CE or PE independently. The futures opening condition changes a strength label only.

### Candidate selection

- At the first futures minute at or after 09:30, look back at earlier session bars. Use the opening ATM and three strikes either side, both CE and PE, for up to 14 candidates.
- Let O be the first option open and H its maximum high before the cutoff. Require `H − O ≤ max(₹0.05, 0.001 × O)`.
- Reject a fall **greater than 50%** from the previous option close to the last pre-cutoff close. Exactly 50% is allowed. With no usable previous close the fall defaults to zero.
- CE strength is high if futures opened at its high. PE strength is high if futures opened at its low. The futures tolerance is 0.02% of its open. Other candidates remain eligible with mild strength.

### Trigger and exit

1. Scan one-minute option bars from the cutoff through 12:30 inclusive. There must be at least five prior bars and a following bar.
2. If a scanned high exceeds O plus tolerance before or on the trigger, abandon the contract.
3. Require a close strictly above the highest high of the previous three bars and option RSI(14) strictly above 50.
4. Use the next one-minute option open. If the target is at or below this theoretical entry, abandon the candidate. The engine takes at most one trade per contract for the session.
5. **SL** is the lowest premium low of the trigger and four preceding bars. **Target** is O minus ₹5. Exit on a premium tick at or below the SL or at or above the target, or a common exit.

**Example.** Opening premium ₹120, trigger close ₹94, preceding three-bar high ₹93, RSI 56, next open ₹95 and five-bar low ₹86 produce a theoretical ₹95 entry, ₹86 SL and ₹115 target. The target is based on the original open.

**Dashboard difference.** The manual card considers both Open = High and Open = Low, uses the current ATM neighbourhood, warns on absolute OI change over 50% and suggests volume confirmation. Its displayed target is high minus ₹5. The paper model has no OI-change veto, explicit volume test, standalone Open = Low entry or automatic trailing rule.

## Manual setups

These are dashboard checklists, screeners or Playbook descriptions. They do not generate additional paper entries. **Unspecified** means that the implementation provides no mechanical rule for that step. The common paper square-off applies only to positions in the paper book.

### Trending OI crossover

Default basket is the latest ATM plus seven strikes each side. Sum CE and PE OI separately. Compare each with previous-day OI where supplied, otherwise the first snapshot. For the short-term increase/decrease test, compare the latest snapshot to the nearest one at least ten minutes earlier, falling back to the first.

| Setup | Required checklist | Manual expression |
|---|---|---|
| Bullish | PE OI rising, CE OI falling, PE change greater than CE change, 3m RSI below 75 | Long futures, buy CE or sell PE |
| Bearish | CE OI rising, PE OI falling, CE change leading, 3m RSI above 25 | Short futures, buy PE or sell CE |

A chart event requires a change of leader sustained for three nonzero observations. Ties are skipped and the initial leader is not a crossover. The event marker is dated to the first observation of that run. The checklist does not require a fresh confirmed event and takes the bearish branch on equal changes. **SL, profit target and exit are unspecified.**

### Support, resistance and gap reversals

- **Support long.** The day chart supplies pivot zones. The playbook asks for a pullback followed by a move above support, rising put OI and call covering.
- **Resistance short.** Look for a retrace below resistance with rising call OI and put covering.
- **Zone construction.** A pivot is the highest high or lowest low in a seven-day centred window. Sorted pivots are grouped within 0.35% of the zone low by default. The nearest three zone midpoints below price and three at or above it become S1–S3 and R1–R3. The playbook suggests refinement on 15m. Entry price, stop and exit are unspecified.
- **Countertrend gap approach.** The playbook describes a rejection toward an unfilled gap with the gap as target. It supplies no mechanical rejection test or stop. The automated GAP entry waits for a fill and trend recovery.

### Opening trade and pre-market plan

The pre-market tab combines the previous two sessions' futures closes and OI with today's open relative to the prior close. The opening study covers 09:15–09:30.

| Context | Manual entry condition | Stop or exit guidance |
|---|---|---|
| Previous short buildup or long unwinding plus gap down | Failed attempt to reach prior close, then rejection wick. One short setup | Playbook suggests quick booking below RSI 30. No fixed target or normal SL |
| Previous long buildup or short covering plus gap up | Dip after RSI cools | No numerical cooldown, stop or exit |
| Opening RSI ≤20 or ≥80 | Wait for retracement to Supertrend | VWAP is the suggested stop. No fixed target |
| Remaining absolute gap above 0.8% | Wait for a clear retracement | Unspecified |
| Remaining openings | Follow the trend after 15 minutes using prior VWAP and zones | Unspecified |

The extreme RSI guidance is a separate note. Global cues, news and events are context. No automatic opening wick detector exists.

### BTST and STBT

The end-of-day checklist uses the selected futures chart, intended for three-minute bars. Near a high or low means within the outer 15% of the day's price or OI range. The quadrant compares with the previous session's last observation when available.

| Test | BTST, bullish overnight | STBT, bearish overnight |
|---|---|---|
| Price | Near day high | Near day low |
| OI | Long buildup near OI high or short covering near OI low | Short buildup near OI high or long unwinding near OI low |
| Intraday RSI | Above 60 | Below 40 |
| Daily RSI | At most 75, missing data passes | No coded daily ceiling |
| Playbook expression | Buy futures or CE, or sell PE | Sell futures or CE, or buy PE |

The checklist does not enter at a specified minute, select a strike, carry a position, place a stop or define the next-session exit.

### Expiry OI and Hero or Zero

**Writer dominance.** The expiry card counts quadrants across ATM plus five strikes either side. First, if the total CE and PE long-unwinding count reaches the number of strikes, it displays an avoid-buying warning. Otherwise:

- More CE short buildups than PE short buildups and greater aggregate CE OI change give a PE-side reading.
- More PE short buildups than CE short buildups and greater aggregate PE OI change give a CE-side reading.
- Otherwise the card shows no clear dominance. Highest-OI strikes and PCR are supporting values. No strike entry, stop or exit is generated.

**Hero or Zero.** On expiry day, the card flags 14:30 through 15:00 inclusive. Check the first and second OTM calls above ATM and puts below it for short covering, meaning rising premium and falling OI relative to the prior session. Configurable default premium ranges are ₹5–25 for NIFTY and FINNIFTY, ₹20–50 for BANKNIFTY. The Playbook mentions a small allocation from daily profits and no averaging. Neither sizing nor an SL, target or automatic exit is enforced. The card can display candidates outside the window.

### Market Movers

The F&O scanner uses an opening tolerance of 0.05% of stock open.

| Classification | Conditions | Playbook entry |
|---|---|---|
| High long | At least eight-day high breakout, Open = Low, long buildup or short covering | Price moves above VWAP |
| High short | At least eight-day low breakout, Open = High, short buildup or long unwinding | Price moves below VWAP |
| Medium long | High breakout of at least eight days with long buildup, missing high classification | Same directional VWAP check |
| Medium short | Low breakout of at least eight days with short buildup, missing high classification | Same directional VWAP check |

VWAP confirmation and liquidity selection are manual. The scanner has no fixed exit, stop, target or option conversion. Its classification labels are rule names, not measured success probabilities.

### Two-leg straddles and discretionary option setups

| Setup | Entry guidance | Exit guidance |
|---|---|---|
| Short ATM straddle | After 09:30, both legs below their own five-minute VWAP | Stop above VWAP, exit on decay or end of day. Decay threshold unspecified |
| Long ATM straddle | Event-day setup, both legs above their own VWAP | Card suggests stop below VWAP. Playbook describes exit on a lower low. No exact pair-level formula |
| Manual Open = High | ATM neighbourhood, opening-high candidate recovering on volume and RSI above 50. Review previous-close fall and OI change | High minus ₹5, discretionary trail. No manual five-bar stop in the card |
| Open = Low | Option and futures flags provide context for the opening-high assessment or stock breakout | No independent option entry or exit |
| Visual trend and false breakout | Supertrend crossing VWAP with no return is a trend observation. A large VWAP breakout lacking follow-through volume is a caution | No independent trigger, stop or target |

The Playbook also mentions selling the opposite option or trading futures for some directional signals. These are alternative manual expressions. No separate automated option-writing model is implemented.

## Study filters

### Four quadrants

| Price change | OI change | Interpretation |
|---|---|---|
| Up | Up | Long buildup (LB) |
| Up | Down | Short covering (SC) |
| Down | Up | Short buildup (SB) |
| Down | Down | Long unwinding (LU) |
| Either change zero | Any | Neutral |

The chain evaluates each option against its own previous close and previous OI. A spurt requires absolute changes of at least 50% in **both** premium and OI. Direction describes that instrument. A strengthening put and a strengthening future need different underlying interpretations.

### RSI display and discretionary booking

| RSI value | Dashboard label or guidance |
|---|---|
| ≥85 | Book remaining long quantity |
| Above 80 and below 85 | Overbought, wait for cooldown |
| 75–80 inclusive | Long profit booking, 90% guidance |
| 50 to below 75 | Buy zone |
| Above 40 and below 50 | No-trade zone |
| 25–40 inclusive | Sell zone |
| 20 to below 25 | Short profit booking, 90% guidance |
| Above 15 and below 20 | Oversold, wait for cooldown |
| ≤15 | Book remaining short quantity |

These are the card's actual boundary tests. A 5 Dots PE entry can pass with RSI 45 even though the card labels that range no-trade. No paper position is split 90/10.

### Volatility, global cues and combined bias

- **India VIX.** Display bands are below 12, 12 to below 15, 15 to below 17 and 17 or higher. Market moves beyond ±0.1% and VIX moves beyond ±1% drive the combination. Rising market with falling VIX and falling market without a VIX rise above 1% are bullish labels. A moving market with rising VIX is bearish. Other combinations are neutral.
- **IV.** Average positive CE and PE implied volatilities separately across three strikes above and three below ATM. In priority order the card checks higher average ≥35, absolute difference ≥10, higher average ≤13, difference ≥4, then balanced IV. The display does not veto paper entries.
- **Bias.** A weighted average combines line alignment (2), RSI (1), futures OI over 60m (1.5) and 15m (1), VIX (1), trending OI (1.5) and available global cues (0.75). Scores at ±15 enter mild territory and ±40 enter full directional territory. This is a dashboard label. The engine does not require agreement.
- **Risk and journal.** The Playbook's 1% risk guidance, preferred trading windows, maximum allocation suggestions and daily trade-count advice are discretionary. The server enforces configured lots and its daily loss gate. It does not size positions using stop distance.

## Shadow exits

**Profit Protection runs a comparison only.** It observes the original paper entry and does not place, close, resize or reopen a baseline position. The baseline exit ends the observation window. An earlier shadow exit remains fixed even if the baseline later recovers.

### 1. Assess strength

Use completed three-minute futures bars. The engine requires at least 21 bars, a current-session latest completed candle and usable indicator values. Context older than five minutes cannot raise a floor.

For CE, count the four lines strictly below price and RSI above 50. For PE, count the four lines strictly above price and RSI below 50. The following observations each add a warning.

| Warning | Condition |
|---|---|
| Dots weakening | Fewer than four of five directional checks pass |
| Futures RSI reversal | CE falls from ≥75 to below 75, or PE rises from ≤25 to above 25 |
| Opposing OI buildup | Positive prior OI rises as the futures close moves against the position |
| Swing rejection | Test the directional extreme of up to ten preceding same-day bars, then close back inside with an adverse candle. Requires at least three prior bars |
| Reversal volume | Adverse candle with volume over 1.5 times the prior bar |
| Premium RSI reversal | Bought option RSI falls from ≥75 to below 75 |
| Opposite leg recovery | Matching opposite contract closes above its VWAP and rises while the held option falls |

Option checks use available three-minute bars already requested by the engine. The temporary sampled observer uses only futures context. Missing optional evidence does not add a warning.

**Strong** means five checks and no warnings. **Exhaustion** means at least two warnings or at most one directional check. Other valid states are **Weakening**. The separate report label Trending requires at least four checks and favourable RSI at the first usable observation. Otherwise it is Mixed, or Unclassified without an observation.

### 2. Arm a one-way profit floor

At first valid observation, fix one risk unit in premium points as the larger of 6% of entry premium and half the three-minute futures ATR(14). This is an experimental approximation. Divide the highest observed premium gain since entry by that unit.

| State | Peak gain needed | Fraction of peak rupee profit retained |
|---|---:|---:|
| Strong | 2 to below 4 units | 30% |
| Strong | At least 4 units | 55% |
| Weakening | At least 1 unit | 60% |
| Exhaustion | At least 1 unit | 80% |

The new floor is the greater of the existing floor and the candidate fraction times peak gross P&L, rounded down to whole rupees. It never decreases. The first observed P&L **at or below** this floor records the shadow exit at that observed price. A stale study leaves any previous floor active. No floor exists before activation. Exhaustion alone does not close a trade.

**Worked example.** Entry ₹100, quantity 50, futures ATR 20. One unit is ₹10. At ₹130 the peak profit is ₹1,500, or three units. Strong sets ₹450, Weakening can raise it to ₹900 and Exhaustion to ₹1,200. If the next tick gaps down to ₹121 after the ₹1,200 floor is armed, the simulated exit records ₹1,050. The original position remains governed by its own exits.

### 3. Portfolio alert and comparison

The gross portfolio floor ratchets at 20% from ₹5,000, 50% from ₹10,000, 70% from ₹20,000 and 80% from ₹40,000. The first touch or breach records an alert. This feature has no book-all or pause action.

- MFE and MAE are the highest favourable and lowest adverse observed P&L, measured from entry. Giveback equals MFE minus current or final baseline P&L. Retention can become negative.
- Compare fully observed closed trades with the same entries. Legacy, partial, open, demo and unobserved positions are excluded from paired statistics. Portfolio totals can include these positions. Raw ticks and sampled observations have distinct report rows.
- Estimated round-trip cost is subtracted once per trade per path. Capture uses gross P&L divided by the sum of baseline-window peaks. Those peaks need not occur simultaneously. Earlier exits that earned less than the baseline are counted as worse.
- No later trades are simulated from capital freed by an early shadow exit. Feed gaps, spread, latency and fill quality can affect interpretation. The comparison does not establish that a rule will improve future results.

## Replay and audit

| Surface | Entry and exit conventions |
|---|---|
| Dashboard chart | 2C and GC markers use signal close as indicative entry. GAP uses the gap edge. These target annotations can differ from the following-open model. |
| Option Ideas replay | Entries use option minute opens. Chart exits use the last option close at or before the triggering futures minute when available. Open = High uses the touched premium threshold. Both test stop before target within a single OHLC minute. VWAP exits generally use a minute close at or after the signal boundary. |
| Paper book | Actual observed entry and exit marks, live scan restrictions, overlapping strategies, manual actions and signal withdrawals. |
| Standalone futures backtest | Two indices, three chart patterns, next futures open and futures SL/target. Its separate time exit is 15:25. It reports futures-point economics. |
| Portable option backtest | Bundled option rules for offline use. Verify the generated version if the dashboard source has changed. |

**Three reconciliation checks**

1. The option replay aggregate excludes `chartCal` to limit overlap. The paper book includes every enabled position, including duplicate exposure across the two chart switches.
2. The minute bar used to round ATM can have the same timestamp as the theoretical entry minute. Its closing spot may be known only after the assumed opening fill. Replay is approximate and can contain timing bias.
3. Replays can include entries the paper server never accepted due to late startup, stale signals, the daily loss threshold or the 15:10 cutoff. For a booked result use the saved paper entry, exit, quantity and reason.

## Source map

| What to verify | Project files |
|---|---|
| Entry conditions, strike selection, replay and option exits | [Option ideas](src/optionIdeas.js) |
| Chart patterns, thresholds, OI and manual screeners | [Strategies](src/strategies.js) · [Indicators](src/indicators.js) |
| Dashboard settings, opening plan and course notes | [Dashboard](src/main.js) · [Playbook](src/playbook.js) |
| Signal acceptance, sizing, paper fills and persistence | [Paper trader](server/paper.js) · [Server](server/index.js) · [Saved configuration](data/paper-config.json) |
| Shadow rules, sampled observation and comparison | [Protection](server/protection.js) · [Observer](scripts/observe-session.mjs) · [Report](src/exitReport.js) |
| Backtest entry points | [Futures](scripts/backtest.mjs) · [Options](scripts/option-backtest.mjs) · [Portable CLI](portable/cli.part.mjs) |

This guide documents the local application and its embedded Playbook. It does not independently validate the original course material or recommend any trade.
