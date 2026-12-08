import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:4173/';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 940 } });
const errors = [];
p.on('pageerror', (e) => errors.push(e.message));
p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await p.goto(BASE, { waitUntil: 'networkidle' });
await p.evaluate(() => localStorage.clear());

// A client-aware winning policy, expressed against the exposed state.
// Wide joints: down-integers stay whole if we source every wide off the down
// hide; narrow joints take same-grain slivers (never cutting the up hide).
async function chooseMat(matList) {
  for (const mat of matList) {
    const has = await p.evaluate((id) => window.__bench.state.stock[id].units > 0, mat);
    if (!has) continue;
    await p.locator(`.mat[data-mat="${mat}"]`).click();
    if (await p.locator('#op-cut').isEnabled()) {
      await p.locator('#op-cut').click();
      return true;
    }
  }
  return false;
}

let guard = 0;
while (guard++ < 80) {
  const s = await p.evaluate(() => ({
    remaining: window.__bench.state.remaining.slice(),
    held: !!window.__bench.state.held,
    phase: window.__bench.state.phase,
    settled: !!window.__bench.state.settled,
  }));
  if (s.settled) break;
  if (!s.remaining.length) { await p.locator('#op-settle').click(); break; }

  const jid = s.remaining[0];
  const info = await p.evaluate((j) => {
    const { JOINTS, MATERIALS } = window.__bench.tables;
    const joint = JOINTS[j];
    // Grain-matched material list: wides off the down hide first (keeps the up
    // hide whole for the archive), fingers off a same-grain sliver, fall back
    // to a same-grain whole hide.
    let order;
    if (joint.needs === 'wide') {
      order = ['sheet-down', 'sheet-up'];
    } else if (joint.grain === 'up') {
      order = ['sliver-up', 'sheet-up'];
    } else {
      order = ['sliver-down', 'sheet-down'];
    }
    return { jid: j, order };
  }, jid);

  if (s.held) {
    if (await p.locator('#op-mount').isEnabled()) await p.locator('#op-mount').click();
    else await p.locator('#op-discard').click();
    continue;
  }

  const ok = await chooseMat(info.order);
  if (!ok) { errors.push('stuck at ' + jid); break; }
}

const led = await p.evaluate(() => window.__bench.state.settled);
console.log('settled:', JSON.stringify({
  pass: led && led.pass,
  lossPct: led && led.lossPct,
  keptWhole: led && led.keptWhole,
  fails: led && led.fails.map ? led.fails.map((f) => f.joint + ':' + f.kind) : led && led.fails,
  unpatched: led && led.unpatched,
}));
console.log('errors:', errors.join(' | ') || 'none');
console.log(led && led.pass ? 'WINNABLE via UI buttons: PASS' : 'NOT WINNABLE via UI buttons: FAIL');
await b.close();
process.exit(led && led.pass && errors.length === 0 ? 0 : 1);
