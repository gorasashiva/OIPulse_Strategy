// TradingView Lightweight Charts (v5) wrappers.
import {
  createChart, CandlestickSeries, LineSeries, HistogramSeries,
  createSeriesMarkers, LineStyle, CrosshairMode,
} from 'lightweight-charts';
import { IST } from './indicators.js';
import { fmtK } from './strategies.js';

const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const T = t => t + IST; // show IST on the time axis

function baseOptions() {
  return {
    autoSize: true,
    layout: { background: { color: css('--surface-1') }, textColor: css('--text-secondary'), fontFamily: 'Inter, system-ui, sans-serif', fontSize: 11, panes: { separatorColor: css('--border'), enableResize: true } },
    grid: { vertLines: { color: css('--grid') }, horzLines: { color: css('--grid') } },
    rightPriceScale: { borderColor: css('--border') },
    timeScale: { borderColor: css('--border'), timeVisible: true, secondsVisible: false, rightOffset: 6 },
    crosshair: { mode: CrosshairMode.Normal },
  };
}

export function themeChart(chart) { chart?.applyOptions(baseOptions()); }

// ------------------------------------------------------------------ main price chart
export function createPriceChart(el, legendEl) {
  const chart = createChart(el, baseOptions());
  const candle = chart.addSeries(CandlestickSeries, {
    upColor: css('--up'), downColor: css('--down'), borderVisible: false, wickUpColor: css('--up'), wickDownColor: css('--down'),
  });
  const line = (color, extra = {}) => chart.addSeries(LineSeries, { color, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...extra });
  const vwap = line(css('--series-1'));
  const st = line(css('--series-2'));
  const vwma = line(css('--series-3'), { lineWidth: 1.5 });
  const psar = line(css('--series-4'), { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 1.5 });
  const vol = chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false }, 1);
  const rsi = chart.addSeries(LineSeries, { color: css('--series-7'), lineWidth: 1.5, priceLineVisible: false, autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }) }, 2);
  for (const [p, label] of [[80, 'OB'], [75, ''], [50, ''], [40, ''], [25, ''], [20, 'OS']]) {
    rsi.createPriceLine({ price: p, color: p === 50 || p === 40 ? css('--text-tertiary') : css('--border-strong'), lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: label });
  }
  const oi = chart.addSeries(LineSeries, { color: css('--series-5'), lineWidth: 1.5, priceLineVisible: false, priceFormat: { type: 'volume' } }, 3);
  const markers = createSeriesMarkers(candle, []);

  const pc = { chart, candle, vwap, st, vwma, psar, vol, rsi, oi, markers, lines: [], data: null, legendEl };
  chart.subscribeCrosshairMove(p => { pc.hover = p?.time; renderLegend(pc, p?.time); });
  return pc;
}

function renderLegend(pc, time) {
  const d = pc.data; if (!d || !pc.legendEl) return;
  let i = d.c.length - 1;
  if (time != null) { const idx = d.index.get(time); if (idx != null) i = idx; }
  const k = d.c[i]; if (!k) return;
  const f = v => v == null ? '—' : v.toFixed(d.dp);
  const chg = k.close - k.open;
  pc.legendEl.innerHTML = `
    <span class="lg-ohlc">O <b>${f(k.open)}</b> H <b>${f(k.high)}</b> L <b>${f(k.low)}</b> C <b class="${chg >= 0 ? 'bull' : 'bear'}">${f(k.close)}</b></span>
    <span><i class="sw" style="background:var(--series-1)"></i>VWAP <b>${f(d.ind.vwap[i])}</b></span>
    <span><i class="sw" style="background:var(--series-2)"></i>ST 10,2 <b>${f(d.ind.st[i])}</b></span>
    <span><i class="sw" style="background:var(--series-3)"></i>VWMA 20 <b>${f(d.ind.vwma[i])}</b></span>
    <span><i class="sw dot" style="background:var(--series-4)"></i>SAR <b>${f(d.ind.psar[i])}</b></span>
    <span><i class="sw" style="background:var(--series-7)"></i>RSI <b>${d.ind.rsi[i]?.toFixed(1) ?? '—'}</b></span>
    <span>Vol <b class="${k.volume >= d.volTh ? 'hl' : ''}">${fmtK(k.volume)}</b></span>
    <span><i class="sw" style="background:var(--series-5)"></i>OI <b>${fmtK(k.oi)}</b></span>`;
}

export function updatePriceChart(pc, { c, ind, signals, gaps, sr, volTh, showGaps, showSR, fit }) {
  const pts = (arr) => c.map((k, i) => arr[i] == null ? { time: T(k.time) } : { time: T(k.time), value: arr[i] });
  pc.candle.setData(c.map(k => ({ time: T(k.time), open: k.open, high: k.high, low: k.low, close: k.close })));
  pc.vwap.setData(pts(ind.vwap));
  pc.st.setData(pts(ind.st));
  pc.vwma.setData(pts(ind.vwma));
  pc.psar.setData(pts(ind.psar));
  const up = css('--up'), dn = css('--down'), muted = css('--vol-muted');
  pc.vol.setData(c.map(k => ({ time: T(k.time), value: k.volume, color: k.volume >= volTh ? (k.close >= k.open ? up : dn) : muted })));
  pc.rsi.setData(pts(ind.rsi));
  const hasOi = c.some(k => k.oi > 0);
  pc.oi.setData(hasOi ? c.map(k => ({ time: T(k.time), value: k.oi })) : []);

  pc.markers.setMarkers(signals.map(s => ({
    time: T(s.time), position: s.dir > 0 ? 'belowBar' : 'aboveBar', shape: s.dir > 0 ? 'arrowUp' : 'arrowDown',
    color: s.dir > 0 ? up : dn, text: s.kind,
  })));

  for (const l of pc.lines) pc.candle.removePriceLine(l);
  pc.lines = [];
  const pl = (price, color, title, style = LineStyle.Dashed) => pc.lines.push(pc.candle.createPriceLine({ price, color, title, lineWidth: 1, lineStyle: style, axisLabelVisible: true }));
  if (showSR && sr) {
    sr.support.forEach((z, n) => { pl(z.hi, css('--sr-support'), `S${n + 1}`); if (z.hi - z.lo > 0) pl(z.lo, css('--sr-support'), '', LineStyle.Dotted); });
    sr.resistance.forEach((z, n) => { pl(z.lo, css('--sr-resist'), `R${n + 1}`); if (z.hi - z.lo > 0) pl(z.hi, css('--sr-resist'), '', LineStyle.Dotted); });
  }
  if (showGaps) for (const g of gaps.filter(g => g.filledAt == null).slice(-3)) {
    pl(g.top, css('--gap'), `gap ${g.type}`, LineStyle.SparseDotted); pl(g.bottom, css('--gap'), '', LineStyle.SparseDotted);
  }

  const index = new Map(c.map((k, i) => [T(k.time), i]));
  const dp = c[0] && c[0].close < 1000 ? 2 : 1;
  pc.data = { c, ind, index, volTh, dp };
  renderLegend(pc, null);
  if (fit) {
    const panes = pc.chart.panes();
    panes[1]?.setHeight(80); panes[2]?.setHeight(110); panes[3]?.setHeight(80);
    const n = c.length;
    pc.chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 130), to: n + 5 });
  }
}

/** Fast path for live ticks: update only the forming candle (and the one before, in case it just closed). */
export function tickPriceChart(pc, c, ind, volTh) {
  if (!pc?.data || !c.length) return;
  const up = css('--up'), dn = css('--down'), muted = css('--vol-muted');
  for (let i = Math.max(0, c.length - 2); i < c.length; i++) {
    const k = c[i], t = T(k.time);
    pc.candle.update({ time: t, open: k.open, high: k.high, low: k.low, close: k.close });
    for (const [s, arr] of [[pc.vwap, ind.vwap], [pc.st, ind.st], [pc.vwma, ind.vwma], [pc.psar, ind.psar], [pc.rsi, ind.rsi]]) {
      if (arr[i] != null) s.update({ time: t, value: arr[i] });
    }
    pc.vol.update({ time: t, value: k.volume, color: k.volume >= volTh ? (k.close >= k.open ? up : dn) : muted });
    if (k.oi > 0) pc.oi.update({ time: t, value: k.oi });
  }
  pc.data.c = c; pc.data.ind = ind;
  pc.data.index.set(T(c.at(-1).time), c.length - 1);
  renderLegend(pc, pc.hover);
}

// ------------------------------------------------------------------ generic line chart (trending OI, straddle)
export function createLineChart(el, defs, { baseline = false } = {}) {
  const chart = createChart(el, baseOptions());
  const series = defs.map(d => chart.addSeries(LineSeries, { color: css(d.color), lineWidth: d.width || 2, lineStyle: d.dashed ? LineStyle.Dashed : LineStyle.Solid, priceLineVisible: false, lastValueVisible: true, title: d.title, priceFormat: d.volume ? { type: 'volume' } : undefined }, d.pane || 0));
  let zero = null;
  if (baseline) zero = series[0].createPriceLine({ price: 0, color: css('--text-tertiary'), lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false });
  const markers = createSeriesMarkers(series[0], []);
  return { chart, series, markers, zero };
}
export function setLineData(lc, arrays, markers = [], fit = false) {
  arrays.forEach((arr, n) => lc.series[n].setData(arr.map(p => ({ time: T(p.t), value: p.v }))));
  lc.markers.setMarkers(markers.map(m => ({ time: T(m.t), position: m.dir > 0 ? 'belowBar' : 'aboveBar', shape: m.dir > 0 ? 'arrowUp' : 'arrowDown', color: css(m.dir > 0 ? '--up' : '--down'), text: m.text || '' })));
  if (fit && !lc.fitted) { lc.chart.timeScale().fitContent(); lc.fitted = true; }
}
