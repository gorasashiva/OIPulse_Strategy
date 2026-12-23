// One-session bridge for a running pre-upgrade server. Never writes paper books.
import {WebSocket} from 'ws';
import fs from 'node:fs';
import {start,mark,studies,portfolio} from '../server/protection.js';
import {istDay,istHM} from '../src/indicators.js';
const url='http://127.0.0.1:8787';
const date=istDay(Date.now()/1000), file='data/observed-'+date+'.json';
const initial=await (await fetch(url+'/api/paper')).json();
if (initial.guardVersion || initial.date!==date) process.exit(0);
const old=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):null;
const records=new Map((old?.positions??[]).map(p=>[p.id,p.protection]));
const book={date,positions:[],protection:old?.protection};
const contexts=new Map();
let subscribed='',last=Date.now(),ws,updating=false;
async function refresh() {
  if(updating)return;
  updating=true;
  try {
    for (const und of new Set(book.positions.filter(p=>!p.exitTs).map(p=>p.und))) {
      const response=await fetch(url+'/api/candles?kind=fut&days=5&und='+und,{signal:AbortSignal.timeout(10000)});
      if(response.ok) contexts.set(und,studies((await response.json()).candles));
    }
  } finally { updating=false; }
}
function sync(b,first=false) {
  if(b.guardVersion || b.date!==date) process.exit(0);
  last=Date.now();
  book.positions=b.positions;
  for (const p of book.positions) {
    p.protection=records.get(p.id);
    if (!p.protection && p.exitTs) continue;
    if (!p.protection) {
      start(p,first || last-p.entryTs>2500);
      p.protection.sampled=true;
      records.set(p.id,p.protection);
    }
    if(first && !p.exitTs) p.protection.partial=true;
    if(p.exitTs && !p.protection.closed) {
      mark(p,p.exitPx,null,p.exitTs,true);
      p.protection.closed=true;
    }
  }
  const open=book.positions.filter(p=>!p.exitTs);
  const ids=[...new Set(open.map(p=>p.securityId))].sort();
  if(ws?.readyState===1 && ids.length && ids.join()!==subscribed) {
    subscribed=ids.join();
    ws.send(JSON.stringify({type:'sub',und:open[0].und,options:ids}));
    refresh().catch(()=>{});
  }
  if(!ids.length) subscribed='';
  portfolio(book);
}
function store() {
  const body=JSON.stringify({...book,updated:last});
  for (const target of [file,'dist/observed.json']) {
    fs.writeFileSync(target+'.tmp',body);
    fs.renameSync(target+'.tmp',target);
  }
}
sync(initial,true);
function connect(){
  ws=new WebSocket('ws://127.0.0.1:8787/ws');
  ws.on('error',()=>{});
  ws.on('close',()=>{
    for(const p of book.positions) if(!p.exitTs) p.protection.partial=true;
    subscribed='';
    setTimeout(connect,3000);
  });
  ws.on('message',raw=>{
    const m=JSON.parse(raw);
    if(m.t==='paper') sync(m);
    if(m.t==='error'||m.t==='resubscribe') subscribed='';
    if(m.t==='ticks') for(const t of m.ticks) {
      if(t.seg!=='NSE_FNO'||!(t.ltp>0)||Date.now()-t.ts*1000>3000) continue;
      let changed=false;
      for(const p of book.positions) if(!p.exitTs && p.securityId===t.id && p.entryTs<=t.ts*1000) {
        p.ltp=t.ltp;
        mark(p,t.ltp,contexts.get(p.und)?.[p.type],Date.now());
        changed=true;
      }
      if(changed) portfolio(book);
    }
  });
}
connect();
setInterval(()=>refresh().catch(()=>{}),20000);
setInterval(()=>{
  const now=Date.now()/1000;
  if(istDay(now)!==date || istHM(now)>931 || Date.now()-last>120000) process.exit(0);
  if(Date.now()-last<5000) store();
},2000);
