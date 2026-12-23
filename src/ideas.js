import { protectionView } from './protectionView.js';
// "Option Ideas" pane: LIVE paper trading of the program's option-buying ideas.
// The server takes and manages the trades (server/paper.js); this pane streams the book over /ws
// ('paper' snapshots every second, 'paperEvent' on each entry/exit) and plays sound / voice / desktop alerts.
const UNDS = ['BANKNIFTY', 'NIFTY', 'FINNIFTY'];
const NAME = { BANKNIFTY: 'Bank Nifty', NIFTY: 'Nifty', FINNIFTY: 'Fin Nifty' };
const IDEA_NAMES = {
  straddle: 'Straddle VWAP', fiveDots: '5 Dots alignment', confluence: 'Confluence (5 Dots + Straddle)',
  chart: 'Chart signals (2C / GC / Gap)', chartCal: 'Chart signals · calibrated volume', openHigh: 'Open = High on options',
};
const DEF = { sound: true, voice: false, notify: false };

export function createIdeas({ api, ctx, esc, num, sgn }) {
  let ui = { ...DEF, ...JSON.parse(localStorage.getItem('md.ideas.ui') || '{}') };
  const saveUi = () => localStorage.setItem('md.ideas.ui', JSON.stringify(ui));
  let book = null, events = [], days = [], viewDay = '', hist = null, replayBusy = false;
  let unread = 0, headSig = '', err = null;
  const lastLtp = new Map();
  const $ = id => document.getElementById(id);
  const rup = v => `${v < 0 ? '−' : ''}₹${num(Math.abs(v), 0)}`;
  const tm = ms => new Date(ms).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

  // ------------------------------------------------------------ sound (Web Audio, unlocked by the first click)
  let ac = null;
  const unlock = () => { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); } catch {} };
  document.addEventListener('pointerdown', unlock, { capture: true });
  function tone(seq) {
    if (!ac) return;
    let t = ac.currentTime + 0.02;
    for (const [f, ms, type = 'sine'] of seq) {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = type; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
      o.connect(g).connect(ac.destination); o.start(t); o.stop(t + ms / 1000 + 0.02);
      t += ms / 1000 + 0.04;
    }
  }
  const SOUNDS = {
    CE: [[523, 140], [659, 140], [784, 220]],               // rising: bought a call
    PE: [[784, 140], [659, 140], [523, 220]],               // falling: bought a put
    win: [[988, 90], [1319, 90], [988, 90], [1319, 160]],  // exit in profit
    loss: [[220, 380, 'triangle']],                         // exit at a loss
  };
  const say = text => { if (ui.voice && window.speechSynthesis) { const u = new SpeechSynthesisUtterance(text); u.rate = 1.05; u.lang = 'en-IN'; speechSynthesis.speak(u); } };
  const notify = (title, body) => { if (ui.notify && 'Notification' in window && Notification.permission === 'granted') try { new Notification(title, { body, tag: title + body, silent: true }); } catch {} };

  function describe(ev) {
    const n = NAME[ev.und] || ev.und, side = ev.type === 'CE' ? 'call' : 'put', lot = ev.leg ? ` (lot ${ev.leg})` : '', lotSay = ev.leg ? ` Lot ${ev.leg}.` : '';
    return ev.kind === 'entry'
      ? { title: `${n}: BOUGHT ${ev.option}${lot} @ ₹${num(ev.px, 1)}`, body: `${ev.ideaName} · ${ev.signal}`, cls: ev.type === 'CE' ? 'bull' : 'bear', speak: `${n}. Bought ${ev.strike} ${side}. ${ev.ideaName}.` }
      : { title: `${n}: EXIT ${ev.option}${lot} @ ₹${num(ev.px, 1)}`, body: `${ev.ideaName} · ${ev.reason} · ${rup(ev.pnl)}`, cls: ev.pnl >= 0 ? 'bull' : 'bear', speak: `${n}. Exited ${ev.strike} ${side}.${lotSay} ${ev.reason}. ${ev.pnl >= 0 ? 'Profit' : 'Loss'} ${Math.abs(ev.pnl)} rupees.` };
  }
  function alertEvent(ev) {
    const m = describe(ev);
    if (ui.sound) tone(ev.kind === 'entry' ? SOUNDS[ev.type] : ev.pnl >= 0 ? SOUNDS.win : SOUNDS.loss);
    say(m.speak); notify(m.title, m.body); toast(m);
    if (ctx().tab !== 'ideas') { unread++; badge(); }
  }
  function toast(m) {
    let box = $('toasts');
    if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
    const el = document.createElement('div');
    el.className = 'toast ' + m.cls;
    el.innerHTML = `<b>${esc(m.title)}</b><div class="small">${esc(m.body)}</div>`;
    el.onclick = () => { location.hash = 'ideas'; el.remove(); };
    box.prepend(el);
    setTimeout(() => el.remove(), 20000);
  }
  function badge() {
    const b = document.querySelector('#tabs button[data-tab="ideas"]'); if (!b) return;
    const open = book?.totals?.open || 0;
    b.innerHTML = 'Option Ideas' + (open ? ` <span class="badge open">${open} open</span>` : '') + (unread ? ` <span class="badge">${unread}</span>` : '');
  }

  // ------------------------------------------------------------ data
  async function refresh() {
    try { const j = await api('/api/paper'); days = j.days || []; events = j.events || []; book = j; err = null; }
    catch (e) { err = e.message; }
    badge();
    if (ctx().tab === 'ideas') { renderLive(); renderLog(); }
  }
  function onMessage(m) {
    if (m.t === 'paper') {
      const prevDate = book?.date;
      book = { ...book, ...m };
      if (prevDate && prevDate !== m.date) { events = []; refresh(); }
      badge();
      if (ctx().tab === 'ideas' && !viewDay) renderLive();
    } else if (m.t === 'paperEvent') {
      events.push(m.ev);
      alertEvent(m.ev);
      if (ctx().tab === 'ideas' && !viewDay) renderLog();
    }
  }

  // ------------------------------------------------------------ view
  const guard=protectionView({esc,rup,tm,api});
  function render() {
    const root = $('ideas'); if (!root) return;
    unread = 0; badge();
    if (!root.dataset.built) {
      root.dataset.built = '1';
      root.innerHTML = `<div id="ppHead"></div><div id="ppKpis" class="kpis ideas-kpis"></div>
        <div class="grid-ideas">
          <div class="card"><div class="card-h"><h3>Open positions</h3><span class="muted small">live LTP · exits are automatic</span></div><div class="table-wrap" id="ppOpen"></div></div>
          <div class="card"><div class="card-h"><h3>Alerts</h3><span class="muted small" id="ppLogMeta"></span></div><div class="alog-box" id="ppLog"></div></div>
        </div>
        <div class="grid-ideas">
          <div class="card"><div class="card-h"><h3>Closed trades</h3><span class="muted small" id="ppClosedMeta"></span></div><div class="table-wrap" id="ppClosed"></div></div>
          <div class="card"><div class="card-h"><h3>By idea</h3><span class="muted small">tick = this idea takes trades</span></div><div class="table-wrap" id="ppScore"></div></div>
        </div>
        ${guard.panel}
        <details class="card" id="ppReplayBox"><summary><b>Replay</b> <span class="muted small">— what each rule would have done over the whole session (backtest, for review after the close)</span></summary><div id="ppReplay"></div></details>`;
    }
    headSig = '';
    renderLive(); renderLog();
  }

  function renderHead(b) {
    const el = $('ppHead'); if (!el) return;
    const c = b?.cfg, sig = JSON.stringify([c, b?.phase, viewDay, days.length, ui, err, b?.errors, b?.lastRun]);
    if (sig === headSig || document.activeElement?.closest?.('#ppHead')) return;
    headSig = sig;
    const ph = viewDay ? 'history' : b?.phase || '…';
    const phCls = ph === 'running' ? 'live' : /loss|paused/.test(ph) ? 'err' : '';
    const errs = Object.entries(b?.errors || {});
    el.innerHTML = `<div class="card"><div class="card-h">
        <h3>Live paper trading <span class="pill ${phCls}">${ph === 'running' ? '<i class="dot"></i>' : ''}${esc(ph.toUpperCase())}</span>
          <span class="muted small">${b?.lastRun && !viewDay ? 'last check ' + tm(b.lastRun) : ''}</span></h3>
        <div class="row gap ideas-ctl">
          <label class="ctl small">Day <select id="ppDay"><option value="">Today (live)</option>${days.filter(d => d !== book?.date).map(d => `<option ${d === viewDay ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
          <label class="ctl small"><input type="checkbox" id="idSound" ${ui.sound ? 'checked' : ''}/> Sound</label>
          <label class="ctl small"><input type="checkbox" id="idVoice" ${ui.voice ? 'checked' : ''}/> Voice</label>
          <label class="ctl small"><input type="checkbox" id="idNotify" ${ui.notify ? 'checked' : ''}/> Desktop</label>
          <button class="btn ghost sm" id="idTest">🔊 Test</button>
        </div></div>
      ${c && !viewDay ? `<div class="row gap ideas-ctl small">
        <button class="btn sm ${c.enabled ? 'danger' : ''}" id="ppToggle">${c.enabled ? '⏸ Pause new trades' : '▶ Start taking trades'}</button>
        <span class="muted">Trade:</span>${UNDS.map(u => `<label><input type="checkbox" data-ppund="${u}" ${c.unds.includes(u) ? 'checked' : ''}/> ${NAME[u]}</label>`).join('')}
        <label class="ctl">Lots <input type="number" id="ppLots" min="1" max="50" value="${c.lots}" style="width:56px"/></label>
        <label title="Straddle, 5 Dots and Confluence: with 2+ lots, lot A books at +${c.exitPlan?.targetPct ?? 30}%; lot B moves its stop to entry at +${c.exitPlan?.bePct ?? 20}% and trails ${Math.round((c.exitPlan?.keep ?? .7) * 100)}% of the best gain from +${c.exitPlan?.trailOnPct ?? 30}%. With 1 lot the position is a runner."><input type="checkbox" id="ppPlan" ${c.exitPlan?.enabled ? 'checked' : ''}/> Exit plan: lot A +${c.exitPlan?.targetPct ?? 30}% · lot B break-even at +${c.exitPlan?.bePct ?? 20}%, trail ${Math.round((c.exitPlan?.keep ?? .7) * 100)}%</label>
        <label class="ctl">Stop for the day at loss ₹ <input type="number" id="ppLoss" min="0" step="1000" value="${c.maxDailyLoss}" style="width:90px"/></label>
      </div>` : ''}
      <p class="small muted" style="margin:8px 0 0">Paper trades only — <b>no orders are sent to Dhan</b>. The server takes each new signal at the live option price when it is detected (checks every 20 s, 9:15–15:10),
        manages SL/targets tick-by-tick, exits on the idea's rule and squares off at 15:20 — even with this page closed. Sounds: rising = bought CE · falling = bought PE · chirp = profit exit · low tone = loss exit.</p>
      ${err ? `<div class="verdict bear" style="margin-top:8px">${esc(err)}</div>` : ''}
      ${errs.length ? `<div class="verdict warn" style="margin-top:8px">${errs.map(([u, e]) => `${esc(u)}: ${esc(e)}`).join(' · ')}</div>` : ''}
    </div>`;
  }

  function renderLive() {
    if (!$('ppKpis')) return;
    const b = viewDay ? hist : book;
    renderHead(b);
    if (!b) { $('ppOpen').innerHTML = '<p class="muted">Loading…</p>'; return; }
    guard.live(b);
    const ps = b.positions || [], open = ps.filter(p => !p.exitTs), closed = ps.filter(p => p.exitTs);
    const realized = closed.reduce((a, p) => a + p.pnl, 0), unreal = open.reduce((a, p) => a + p.pnl, 0);
    const wins = closed.filter(p => p.pnl > 0).length;
    $('ppKpis').innerHTML = `
      <div class="kpi"><div class="muted small">Net P&amp;L ${viewDay || 'today'}</div><div class="v ${sgn(realized + unreal)}">${rup(realized + unreal)}</div><div class="small muted">gross, before charges</div></div>
      <div class="kpi"><div class="muted small">Booked</div><div class="v ${sgn(realized)}">${rup(realized)}</div><div class="small muted">${closed.length} closed · ${wins} won · ${closed.length - wins} lost</div></div>
      <div class="kpi"><div class="muted small">Open (live)</div><div class="v ${sgn(unreal)}">${rup(unreal)}</div><div class="small muted">${open.length} position${open.length === 1 ? '' : 's'}</div></div>
      ${b.plan?.legs ? `<div class="kpi" title="Same entries, Straddle / 5 Dots / Confluence legs only. Each alternative is what that rule alone would have done (open legs at their live price)."><div class="muted small">Exit plan vs alternatives</div><div class="v ${sgn(b.plan.actual - b.plan.engine)}">${rup(b.plan.actual - b.plan.engine)}</div>
        <div class="small muted">plan ${rup(b.plan.actual)} · idea exit only ${rup(b.plan.engine)}<br>trail both lots ${rup(b.plan.trail)} · 2×ATR ${rup(b.plan.atr)}${b.plan.pending ? ` · ${b.plan.pending} still tracking` : ''}</div></div>` : ''}
      <div class="kpi"><div class="muted small">Daily loss stop</div><div class="v">${b.cfg?.maxDailyLoss ? rup(-b.cfg.maxDailyLoss) : 'off'}</div><div class="small muted">no new trades below this</div></div>`;

    const rule = p => {
      if (p.rules.kind === 'futures') return `fut SL ${num(p.rules.sl)} · tgt ${num(p.rules.target)}`;
      if (p.rules.kind === 'premium') return `SL ₹${num(p.rules.sl)} · tgt ₹${num(p.rules.target)}`;
      if (p.rules.kind === 'target') return `target ₹${num(p.ex?.target, 1)} (+${p.rules.targetPct}%) · else idea exit`;
      if (p.rules.kind === 'runner') {
        const best = p.ex ? (p.ex.peak - p.entryPx) / p.entryPx * 100 : 0;
        return p.ex?.stop != null ? `<b>${esc(p.ex.stopKind)}</b> ₹${num(p.ex.stop, 1)} · best +${best.toFixed(0)}% · on 1-min close`
          : `stop to entry at ₹${num(p.entryPx * (1 + p.rules.bePct / 100), 1)} (+${p.rules.bePct}%) · else idea exit`;
      }
      return 'idea exit rule';
    };
    const lotTag = p => p.leg ? ` <span class="tag">lot ${esc(p.leg)}</span>` : '';
    $('ppOpen').innerHTML = open.length ? `<table><tr><th class="l">Option</th><th class="l">Idea</th><th>In</th><th>Entry ₹</th><th>LTP ₹</th><th>%</th><th>P&amp;L</th><th class="l">Exit rule</th><th></th></tr>
      ${open.map(p => {
        const prev = lastLtp.get(p.id), fl = prev != null && p.ltp !== prev ? (p.ltp > prev ? 'flash-up' : 'flash-down') : '';
        lastLtp.set(p.id, p.ltp);
        const pc = (p.ltp - p.entryPx) / p.entryPx * 100;
        return `<tr class="open-trade"><td class="l"><span class="tag ${p.type === 'CE' ? 'bull' : 'bear'}">${esc(NAME[p.und])} ${esc(p.option)}</span>${lotTag(p)}</td>
          <td class="l small">${esc(p.ideaName)}<div class="muted">${esc(p.signal)}</div></td><td>${tm(p.entryTs).slice(0, 5)}</td><td>${num(p.entryPx, 2)}</td>
          <td><span class="${fl}">${num(p.ltp, 2)}</span></td><td class="${sgn(pc)}">${pc >= 0 ? '+' : ''}${pc.toFixed(1)}%</td><td class="${sgn(p.pnl)}"><b>${rup(p.pnl)}</b></td>
          <td class="l small muted">${rule(p)}</td><td>${viewDay ? '' : `<button class="btn ghost sm" data-ppexit="${esc(p.id)}">Exit</button>`}</td></tr>`;
      }).join('')}</table>`
      : `<p class="muted small">${viewDay ? 'None left open.' : b.phase === 'running' ? 'Flat — waiting for the next signal.' : b.phase === 'pre-open' ? 'Trading starts at 9:15.' : b.phase === 'closed' ? 'Market closed.' : 'No open positions.'}</p>`;

    $('ppClosedMeta').textContent = closed.length ? `${closed.length} trades` : '';
    $('ppClosed').innerHTML = closed.length ? `<table><tr><th class="l">Option</th><th class="l">Idea</th><th>In</th><th>Entry</th><th>Out</th><th>Exit</th><th class="l">Reason</th><th>P&amp;L</th></tr>
      ${closed.slice().reverse().map(p => `<tr><td class="l"><span class="tag ${p.type === 'CE' ? 'bull' : 'bear'}">${esc(NAME[p.und])} ${esc(p.option)}</span>${lotTag(p)}</td><td class="l small">${esc(p.ideaName)}</td>
        <td>${tm(p.entryTs).slice(0, 5)}</td><td>${num(p.entryPx, 2)}</td><td>${tm(p.exitTs).slice(0, 5)}</td><td>${num(p.exitPx, 2)}</td><td class="l small">${esc(p.reason)}</td><td class="${sgn(p.pnl)}"><b>${rup(p.pnl)}</b></td></tr>`).join('')}</table>`
      : '<p class="muted small">No closed trades yet.</p>';

    const cfgIdeas = b.cfg?.ideas || {};
    if (!document.activeElement?.closest?.('#ppScore')) $('ppScore').innerHTML = `<table><tr><th class="l">Idea</th><th>Trades</th><th>Won</th><th>P&amp;L</th><th class="c">On</th></tr>
      ${Object.keys(IDEA_NAMES).map(k => {
        const t = ps.filter(p => p.idea === k), pl = t.reduce((a, p) => a + p.pnl, 0);
        return `<tr><td class="l">${IDEA_NAMES[k]}</td><td>${t.length}</td><td>${t.filter(p => p.exitTs && p.pnl > 0).length}</td><td class="${sgn(pl)}">${t.length ? rup(pl) : ''}</td>
          <td class="c"><input type="checkbox" data-ppidea="${k}" ${cfgIdeas[k] ? 'checked' : ''} ${viewDay ? 'disabled' : ''}/></td></tr>`;
      }).join('')}</table>`;
  }

  function renderLog() {
    const el = $('ppLog'); if (!el) return;
    const evs = (viewDay ? hist?.events : events) || [];
    $('ppLogMeta').textContent = evs.length ? `${evs.length} events` : '';
    el.innerHTML = evs.length ? evs.slice().reverse().slice(0, 60).map(ev => { const m = describe(ev); return `<div class="alog ${m.cls}"><span class="muted small">${tm(ev.ts)}</span> <b>${esc(m.title)}</b><div class="small">${esc(m.body)}</div></div>`; }).join('')
      : '<p class="muted small">Entries and exits appear here, with a sound, as the server takes them.</p>';
  }

  async function loadReplay() {
    if (replayBusy) return; replayBusy = true;
    const el = $('ppReplay'); el.innerHTML = '<p class="muted small">Running the rules over the session…</p>';
    try {
      const u = ctx().und, p = ctx().perUnd[u] || {};
      const r = await api(`/api/option-ideas?und=${u}&volTh=${p.volTh || ''}&gapMinPts=${p.gapMinPts || ''}${viewDay ? '&day=' + viewDay : ''}`);
      const rows = r.ideas.flatMap(d => d.trades.map(t => ({ ...t, ideaName: d.name }))).sort((a, b) => a.entryTs - b.entryTs);
      el.innerHTML = `<p class="small muted">${esc(NAME[u])} · ${r.day} · expiry ${r.expiry} · entry = next candle open after the signal (switch the underlying at the top to replay another)</p>
        <div class="table-wrap"><table><tr><th class="l">Idea</th><th class="l">Signal</th><th class="l">Option</th><th>In</th><th>Entry</th><th>Out</th><th>Exit</th><th class="l">Reason</th><th>₹ / lot</th></tr>
        ${rows.map(t => `<tr><td class="l small">${esc(t.ideaName)}</td><td class="l small">${esc(t.signal)}</td><td class="l"><span class="tag ${t.type === 'CE' ? 'bull' : 'bear'}">${esc(t.option)}</span></td><td>${t.entryTime}</td><td>${num(t.entry, 1)}</td><td>${t.exitTime ?? '—'}</td><td>${num(t.exit, 1)}</td><td class="l small">${esc(t.why)}</td><td class="${sgn(t.rupees)}">${rup(t.rupees)}</td></tr>`).join('') || '<tr><td colspan="9" class="l muted">No signals</td></tr>'}</table></div>`;
    } catch (e) { el.innerHTML = `<div class="verdict bear">${esc(e.message)}</div>`; }
    finally { replayBusy = false; }
  }

  // ------------------------------------------------------------ events
  const post = (url, body) => api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const applyCfg = async patch => { try { book = { ...book, ...(await post('/api/paper/config', patch)) }; err = null; } catch (e) { err = e.message; } headSig = ''; renderLive(); };
  document.addEventListener('change', async e => {
    const t = e.target;
    if (t.id === 'idSound') { ui.sound = t.checked; saveUi(); unlock(); }
    if (t.id === 'idVoice') { ui.voice = t.checked; saveUi(); }
    if (t.id === 'idNotify') { ui.notify = t.checked; saveUi(); if (t.checked && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission(); }
    if (t.dataset.ppund) applyCfg({ unds: UNDS.filter(u => u === t.dataset.ppund ? t.checked : book.cfg.unds.includes(u)) });
    if (t.dataset.ppidea) applyCfg({ ideas: { [t.dataset.ppidea]: t.checked } });
    if (t.id === 'ppLots') applyCfg({ lots: +t.value });
    if (t.id === 'ppPlan') applyCfg({ exitPlan: { enabled: t.checked } });
    if (t.id === 'ppLoss') applyCfg({ maxDailyLoss: +t.value });
    if (t.id === 'ppDay') {
      viewDay = t.value; hist = null; headSig = '';
      if (viewDay) { try { hist = await api('/api/paper?date=' + viewDay); } catch (er) { err = er.message; } }
      renderLive(); renderLog();
    }
  });
  document.addEventListener('click', async e => {
    const t = e.target;
    if (t.id === 'guardRun') return guard.compare();
    if (t.id === 'idTest') { unlock(); tone(SOUNDS.CE); setTimeout(() => tone(SOUNDS.win), 900); if (window.speechSynthesis) { const u = new SpeechSynthesisUtterance('Alerts are working.'); u.lang = 'en-IN'; speechSynthesis.speak(u); } }
    if (t.id === 'ppToggle') applyCfg({ enabled: !book.cfg.enabled });
    if (t.dataset.ppexit && confirm('Exit this paper position at the current price?')) { try { book = { ...book, ...(await post('/api/paper/exit', { id: t.dataset.ppexit })) }; } catch (er) { alert(er.message); } renderLive(); }
  });
  document.addEventListener('toggle', e => { if (e.target.id === 'ppReplayBox' && e.target.open) loadReplay(); }, true);
  setInterval(refresh, 60e3); // resync events / day list (the WebSocket carries the live updates)

  const openIds = und => (book?.positions || []).filter(p => !p.exitTs && p.und === und).map(p => p.securityId);
  return { refresh, render, onMessage, openIds, und: () => { if ($('ppReplayBox')?.open) loadReplay(); } };
}
