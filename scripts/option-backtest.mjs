// Option-BUYING backtest of the program's ideas for one session (engine: src/optionIdeas.js).
// usage: npm run backtest:options -- [YYYY-MM-DD]   (needs the app server running on :8787; default = latest session)
const day = process.argv[2] || '';
const out = {};
for (const und of ['BANKNIFTY', 'NIFTY']) {
  const r = await fetch(`http://localhost:8787/api/option-ideas?und=${und}${day ? '&day=' + day : ''}`);
  const j = await r.json();
  if (!r.ok) throw new Error(`${und}: ${j.error}`);
  out[und] = j;
  console.error(`\n== ${und} ${j.day} (expiry ${j.expiry}, lot ${j.lot})  total ₹${j.total.rupees} · ${j.total.wins}/${j.total.trades} won`);
  for (const d of j.ideas) {
    console.error(`  ${d.name}: ${d.summary.trades} trades, ₹${d.summary.rupees}`);
    for (const t of d.trades) console.error(`     ${t.signal} | ${t.option} ${t.entryTime} ${t.entry} → ${t.exitTime ?? 'open'} ${t.exit}  ${t.why}  ${t.pct}%  ₹${t.rupees}`);
  }
}
console.log(JSON.stringify(out, null, 1));
