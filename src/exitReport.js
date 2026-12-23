const money = (p, px) => Math.round((px - p.entryPx) * p.qty);
export function report(books, cost=0) {
  const groups=new Map(), days=[], excluded={legacy:0,partial:0,open:0};
  for (const b of books) {
    if (b.protection) days.push({date:b.date,...b.protection});
    for (const p of b.positions) {
      const a=p.protection;
      if (!p.exitTs) { excluded.open++; continue; }
      if (!a) { excluded.legacy++; continue; }
      if (a.demo || a.partial || !a.shadow || !a.ticks) { excluded.partial++; continue; }
      const base=money(p,p.exitPx), alt=a.shadow.pnl;
      for (const key of ['All',b.date,p.ideaName,p.und,a.sampled?'Sampled feed':'Raw ticks',a.regime??'Unclassified',p.reason==='Manual exit'?'Manual':'Automatic']) {
        if (!groups.has(key)) groups.set(key,[]);
        groups.get(key).push({base,alt,peak:a.mfe,early:a.shadow.reason!=='Baseline',day:b.date});
      }
    }
  }
  const rows=Array.from(groups,([label,g])=>{
    const metrics=field=>{
      const pnl=g.map(x=>x[field]-cost), winners=pnl.filter(v=>v>0), losers=pnl.filter(v=>v<0);
      const sum=arr=>arr.reduce((s,v)=>s+v,0);
      const peak=sum(g.map(x=>x.peak));
      return { net:sum(pnl), wins:winners.length, losses:losers.length,
        avgWin:winners.length?Math.round(sum(winners)/winners.length):null,
        avgLoss:losers.length?Math.round(sum(losers)/losers.length):null,
        reversals:g.filter((x,i)=>x.peak>cost && pnl[i]<0).length,
        capture:peak?Math.round(100*sum(g.map(x=>x[field]))/peak):null };
    };
    return {label,n:g.length,sessions:new Set(g.map(x=>x.day)).size,base:metrics('base'),shadow:metrics('alt'),
      early:g.filter(x=>x.early).length,worse:g.filter(x=>x.early&&x.alt<x.base).length};
  });
  return {cost,rows,days,excluded};
}
