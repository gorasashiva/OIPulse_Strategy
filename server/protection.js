import { rsi, vwap, resample, computeAll, atr, istDay } from '../src/indicators.js';

const settings = { stLen:10, stFactor:2, vwmaLen:20, sarStart:.02, sarInc:.02, sarMax:.2, rsiLen:14 };
const money = (p, px) => Math.round((px - p.entryPx) * p.qty);

// Use only completed 3-minute futures bars. Direction is relative to the purchased leg.
export function studies(fut1, now = Date.now()) {
  const bars = resample(fut1, 3).filter(k => (k.time + 180)*1000 <= now);
  const k = bars.at(-1), prev = bars.at(-2);
  if (bars.length < 21 || istDay(k.time) !== istDay(now/1000)) return {};
  const ind = computeAll(bars, settings), range = atr(bars,14).at(-1);
  const lines = ['st','psar','vwma','vwap'].map(key => ind[key].at(-1));
  if (![...lines,ind.rsi.at(-1),ind.rsi.at(-2),range].every(Number.isFinite)) return {};
  const prior = bars.slice(-11,-1).filter(b => istDay(b.time) === istDay(k.time));
  const result = {};
  for (const [type,dir] of [['CE',1],['PE',-1]]) {
    const rsi = ind.rsi.at(-1), momentum = dir*(rsi-50);
    const dots = lines.filter(v => dir*(k.close-v)>0).length + Number(momentum>0);
    const flags = [];
    if (dots < 4) flags.push('Dots weakening');
    if (dir*(ind.rsi.at(-2)-50)>=25 && momentum<25) flags.push('RSI reversal');
    if (prior.length && k.oi>prev.oi && prev.oi>0 && dir*(k.close-prev.close)<0) flags.push('Opposing OI buildup');
    const level = Math.max(...prior.map(b => dir*(dir>0?b.high:b.low)));
    if (prior.length>=3 && dir*(dir>0?k.high:k.low)>=level && dir*k.close<level && dir*(k.close-k.open)<0) flags.push('Swing rejection');
    if (prior.length && k.volume>1.5*prev.volume && dir*(k.close-k.open)<0) flags.push('Reversal volume');
    const regime = dots>=4 && momentum>0 ? 'Trending' : 'Mixed';
    const state = flags.length>=2 || dots<=1 ? 'Exhaustion' : flags.length || dots<5 ? 'Weakening' : 'Strong';
    result[type] = { state, flags, dots, rsi:Math.round(rsi), regime, asOf:(k.time+180)*1000, range };
  }
  return result;
}

export function start(p, partial=false) {
  p.protection = { version:1, partial, high:p.entryPx, low:p.entryPx, peakTs:partial?null:p.entryTs,
    mfe:0, mae:0, ticks:0, floor:null, state:'Waiting', giveback:0 };
}

export function mark(p, px, context, now=Date.now(), closing=false) {
  if (!p.protection) start(p,true);
  const a=p.protection, pnl=money(p,px);
  if (!closing) {
    a.ticks++;
    a.lastTick=now;
  }
  if (px>a.high) { a.high=px; a.peakTs=now; }
  a.low=Math.min(a.low,px);
  a.mfe=money(p,a.high); a.mae=money(p,a.low);
  a.giveback=a.mfe-pnl;
  a.retention=a.mfe>0 ? Math.round(100*pnl/a.mfe) : null;
  if (a.shadow) return;
  if (closing) {
    a.shadow={ts:now,px,pnl,reason:'Baseline',peak:a.mfe};
    return;
  }
  const valid=context && context.asOf<=now && now-context.asOf<=300000;
  a.state=valid?context.state:'Waiting';
  a.study=valid?context:null;
  if (valid) {
    a.regime ??= context.regime;
    // Proxy risk unit per option point, fixed at first usable observation.
    a.unit ??= Math.max(.06*p.entryPx, .5*context.range);
    const units=(a.high-p.entryPx)/a.unit;
    const strong=a.state==='Strong';
    if (units >= (strong?2:1)) {
      const keep=strong ? (units>=4?.55:.30) : a.state==='Weakening' ? .60 : .80;
      a.floor=Math.max(a.floor??0,Math.floor(a.mfe*keep));
    }
  }
  // An existing floor survives stale studies. Fill at the observed tick, even on gaps.
  if (a.floor!=null && pnl<=a.floor)
    a.shadow={ts:now,px,pnl,reason:'Trail · '+a.state,peak:a.mfe,study:a.study,floor:a.floor};
}

export function portfolio(book, now=Date.now()) {
  const x=book.protection??={peak:0,shadowPeak:0,drawdown:0,shadowDrawdown:0};
  let base=0, shadow=0;
  for (const p of book.positions) {
    const v=money(p,p.exitPx??p.ltp??p.entryPx);
    base+=v; shadow+=p.protection?.shadow?.pnl??v;
  }
  x.base=base; x.shadow=shadow;
  x.peak=Math.max(x.peak,base); x.shadowPeak=Math.max(x.shadowPeak,shadow);
  x.drawdown=Math.max(x.drawdown,x.peak-base);
  x.shadowDrawdown=Math.max(x.shadowDrawdown,x.shadowPeak-shadow);
  if (base>=5000) x.floor=Math.max(x.floor??0,Math.floor(base*(base>=40000?.8:base>=20000?.7:base>=10000?.5:.2)));
  if (x.floor!=null && base<=x.floor && !x.alert) x.alert={ts:now,base,floor:x.floor};
}

export { report } from '../src/exitReport.js';

// Reuse the option bars already requested by the idea engine.
export function optionStudy(base, held, opposite, now=Date.now()) {
  if (!base || !held) return base;
  const bars=data=>resample(data??[],3).filter(k=>(k.time+180)*1000<=now);
  const a=bars(held), b=bars(opposite);
  const k=a.at(-1),prev=a.at(-2), other=b.at(-1);
  if (!prev || (k.time+180)*1000!==base.asOf || istDay(prev.time)!==istDay(k.time)) return base;
  const strength=rsi(a), flags=[...base.flags];
  if (strength.at(-2)>=75 && strength.at(-1)<75) flags.push('Premium RSI reversal');
  const vw=vwap(b).at(-1);
  if (other?.time===k.time && b.length>1 && vw>0 && other.close>vw &&
      other.close>b.at(-2).close && k.close<prev.close) flags.push('Opposite leg above VWAP');
  const state=flags.length>=2?'Exhaustion':flags.length && base.state==='Strong'?'Weakening':base.state;
  return {...base,state,flags,optionRsi:strength.at(-1)};
}
