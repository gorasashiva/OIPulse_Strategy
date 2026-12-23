import test from 'node:test';
import assert from 'node:assert/strict';
import {optionStudy,start,mark,portfolio,report,studies} from '../server/protection.js';
import {createPaperTrader} from '../server/paper.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function position() {
  const p={entryTs:1,entryPx:100,qty:10,ideaName:'Dots',und:'NIFTY',type:'CE',id:'one',securityId:123,rules:{kind:'engine'}};
  start(p);
  return p;
}
const trend={asOf:1,state:'Strong',range:10,regime:'Trending'};
test('trail ratchets and records a gap at the observed price without exiting baseline',()=>{
  const p=position();
  mark(p,95,trend,2);
  mark(p,120,trend,3);
  assert.equal(p.protection.floor,60);
  mark(p,119,{...trend,state:'Exhaustion'},4);
  assert.equal(p.protection.floor,160);
  mark(p,117,trend,5);
  assert.equal(p.protection.floor,160);
  mark(p,105,trend,6);
  mark(p,130,trend,7);
  mark(p,90,null,8,true);
  assert.equal(p.exitTs,undefined);
  assert.equal(p.protection.shadow.pnl,50);
  assert.equal(p.protection.mfe,300);
  assert.equal(p.protection.mae,-100);
  assert.equal(p.protection.giveback,400);
});
test('stale studies cannot arm new trails and baseline remains fallback',()=>{
  const p=position();
  mark(p,160,trend,400000);
  assert.equal(p.protection.floor,null);
  mark(p,108,null,400001,true);
  assert.equal(p.protection.shadow.pnl,80);
});
test('completed bars only and opposite CE/PE alignment',()=>{
  const t=Date.parse('2026-12-21T09:15:00+05:30')/1000;
  const bars=Array.from({length:91},(_,i)=>({time:t+i*60,open:100+i,close:101+i,high:102+i,low:99+i,volume:500,oi:100+i}));
  const now=(t+91*60)*1000, s=studies(bars,now);
  assert.equal(s.CE.dots,5);
  assert.equal(s.PE.dots,0);
  bars.at(-1).close=0;
  assert.deepEqual(studies(bars,now),s);
});
test('partial, open and legacy positions excluded, costs applied to paired results',()=>{
  const p=position();
  mark(p,120,trend,2); mark(p,104,trend,3);
  p.exitPx=110;p.exitTs=4;
  mark(p,110,null,4,true);
  const r=report([{date:'D',positions:[p,{...p,protection:{...p.protection,demo:true}},{exitTs:1},position(),{...p,protection:{partial:true}}]}],10);
  assert.deepEqual(r.excluded,{legacy:1,partial:2,open:1});
  assert.equal(r.rows[0].base.net,90);
  assert.equal(r.rows[0].shadow.net,30);
  assert.equal(r.rows[0].worse,1);
});
test('portfolio drawdowns and alert are separate from per-position exits',()=>{
  const p=position(),b={positions:[p]};
  p.ltp=1100;portfolio(b);
  p.ltp=500;portfolio(b);
  assert.equal(b.protection.drawdown,6000);
  assert.equal(b.protection.alert.floor,5000);
  assert.ok(!p.exitTs);
});
test('server persists partial tick history and manual baseline without touching historical data',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mentor-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const date=new Date(Date.now()+19800000).toISOString().slice(0,10);
  const file=path.join(dir,'paper-'+date+'.json'),p=position();
  delete p.protection;
  fs.writeFileSync(file,JSON.stringify({positions:[p],events:[]}));
  let tick;
  const hub={listen:f=>tick=f,ltp:()=>null,broadcast(){}};
  const opts={dataDir:dir,hub,marketOpen:()=>true,log:()=>{},timers:false};
  const paper=createPaperTrader(opts);
  tick({seg:'NSE_FNO',id:123,ltp:112});
  paper.exitNow('one');
  const again=createPaperTrader(opts);
  assert.equal(again.snapshot().positions[0].protection.mfe,120);
  assert.equal(again.comparison(0).excluded.partial,1);
  assert.equal(again.snapshot().totals.realized,120);
});

test('opposite leg uses completed bars with matching timestamps only',()=>{
  const time=Date.parse('2026-12-21T09:15:00+05:30')/1000;
  const bars=dir=>Array.from({length:6},(_,i)=>({time:time+i*60,open:100,close:100+i*dir,high:105,low:95,volume:100}));
  const now=(time+360)*1000,base={asOf:now,flags:[],state:'Strong'};
  assert.equal(optionStudy(base,bars(-1),bars(1),now).state,'Weakening');
  assert.equal(optionStudy(base,bars(-1),bars(1),now-1).state,'Strong');
});
