import {report} from './exitReport.js';
export function protectionView({esc,rup,tm,api}) {
  const money=v=>v==null?'—':rup(v);
  const pct=v=>v==null?'—':v+'%';
  const table=(headers,rows)=>'<div class="table-wrap"><table><thead><tr>'+headers.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
  const panel=`<section class="card" style="margin:12px 0">
    <div class="card-h"><h3>Profit protection <span class="pill">Shadow only</span></h3>
    <span class="muted small">Experimental · existing paper exits remain active</span></div>
    <div id="guardLive"></div>
    <details style="padding:12px"><summary>Compare exits across sessions</summary>
      <p><label>Estimated round-trip cost per trade ₹ <input id="guardCost" type="number" min="0" step="0.01" value="0" style="width:85px"></label>
      <button id="guardRun">Refresh comparison</button></p>
      <div id="guardReport"></div>
    </details></section>`;
  let sample=null, loading=false, lastFetch=0, native=false;
  async function loadSample() {
    loading=true; lastFetch=Date.now();
    try {
      const res=await fetch('/observed.json',{cache:'no-store'});
      if (res.headers.get('content-type')?.includes('application/json')) sample=await res.json();
    } catch { /* keep timestamped last observation */ }
    finally { loading=false; }
  }
  function live(b) {
    const el=document.getElementById('guardLive');
    if (!el) return;
    native=!!b.guardVersion;
    let note='';
    if (!native) {
      if (!loading && Date.now()-lastFetch>1700) loadSample();
      if (sample?.date!==b.date) { el.textContent='No sampled data for this session.'; return; }
      b=sample;
      note='<p class="small muted" style="padding:0 12px">Sampled feed · '+tm(b.updated)+(Date.now()-b.updated>8000?' · Updates paused':' · up to 4 observations/sec')+'</p>';
    } else if(b.positions.some(p=>p.protection?.sampled)) note='<p>Includes sampled observations</p>';
    const x=b.protection;
    const ps=b.positions.filter(p=>p.protection).sort((a,b)=>Number(!!a.exitTs)-Number(!!b.exitTs)||b.entryTs-a.entryTs);
    const summary=x?`<div style="padding:10px 14px">Observed day peak <b>${money(x.peak)}</b> · Given back ${money(x.peak-x.base)} · Alert floor ${money(x.floor)} · Shadow total <b>${money(x.shadow)}</b>
      ${x.alert?'<strong class="bear"> · Floor crossed '+tm(x.alert.ts)+'</strong>':''}</div>`:'';
    el.innerHTML=note+summary+(ps.length?table(['Position','Idea','Trend at decision','High / low ₹','Peak time','MFE / MAE','Giveback','Kept','Trail ₹ P&L','Actual','Shadow','Decision'],
      ps.map(p=>{
        const a=p.protection,s=a.shadow,m=a.study;
        return [esc(p.und+' '+p.option)+(a.partial?' *':''),esc(p.ideaName),
          esc(a.state)+(m?'<br><small>'+esc(m.dots+'/5 · RSI '+m.rsi+' '+m.flags.join(', '))+'</small>':''),
          a.high.toFixed(2)+' / '+a.low.toFixed(2),a.peakTs?tm(a.peakTs)+' · '+Math.max(0,Math.floor(((p.exitTs??b.updated??Date.now())-a.peakTs)/60000))+'m since high':'—',money(a.mfe)+' / '+money(a.mae),money(a.giveback),pct(a.retention),
          money(a.floor),money(p.pnl),money(s?.pnl??p.pnl),s?esc(s.reason)+' '+tm(s.ts):'Tracking'];
      })):'<p class="muted small" style="padding:12px">No tick history for this book. Tracking starts with observed positions.</p>')+
      '<p class="small muted" style="padding:0 12px">Gross ₹ · * partial history · MFE / MAE are best and worst observed P&L. Day floor is an alert only. The trail is a trigger, not a guaranteed fill.</p>';
  }
  async function compare() {
    const el=document.getElementById('guardReport');
    el.textContent='Comparing saved books…';
    try {
      const cost=Number(document.getElementById('guardCost').value);
      if (!Number.isFinite(cost)||cost<0||cost>1000000) throw Error('Enter a valid non-negative cost.');
      if(!native && !sample) throw Error('Waiting for the session observer.');
      const r=native ? await api('/api/paper/comparison?cost='+encodeURIComponent(cost)) : report([sample],cost);
      const e=r.excluded;
      el.innerHTML=`<p class="small muted">${native?'All saved sessions':'Current sampled session only'} · Same entries · actual / shadow · excluded ${e.legacy} legacy, ${e.partial} demo, partial or unobserved, ${e.open} open. Capture uses gross profit versus the same observed peak. Other trade metrics include the entered cost.</p>`+
        (r.rows.length?table(['Group','Days','Trades','Net ₹','Shadow Δ','Wins','Avg win','Avg loss','Profit → loss','Capture','Earlier / worse'],r.rows.map(row=>{
          const pair=(field,fmt=String)=>[row.base,row.shadow].map(m=>fmt(m[field])).join(' / ');
          return [esc(row.label),row.sessions,row.n,pair('net',money),money(row.shadow.net-row.base.net),pair('wins'),pair('avgWin',money),pair('avgLoss',money),pair('reversals'),pair('capture',pct),row.early+' / '+row.worse];
        })):'<p>Waiting for fully tracked closed trades.</p>')+
        (r.days.length?'<p class="muted small">Observed portfolio including open and partial positions · gross ₹ · intraday drawdown from peak</p>'+table(['Session','Actual','Shadow','Actual max drawdown','Shadow max drawdown'],r.days.map(d=>[esc(d.date),money(d.base),money(d.shadow),money(d.drawdown),money(d.shadowDrawdown)])):'');
    } catch(e) { el.textContent=e.message; }
  }
  return {panel,live,compare};
}
