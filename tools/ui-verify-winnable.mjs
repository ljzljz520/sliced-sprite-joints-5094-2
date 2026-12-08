import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:4173/';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 940 } });
const errors = [];
p.on('pageerror', (e) => errors.push(e.message));
p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await p.goto(BASE, { waitUntil: 'networkidle' });
await p.evaluate(() => localStorage.clear());

// Enter the verifier route: shuffled order, shown seed.
await p.locator('#btn-verify').click();
const orderText = await p.locator('#modal-body .cell b').innerText();
await p.locator('#start-verify').click();

async function chooseMat(order) {
  for (const mat of order) {
    if (!(await p.evaluate((id) => window.__bench.state.stock[id].units > 0, mat))) continue;
    await p.locator(`.mat[data-mat="${mat}"]`).click();
    if (await p.locator('#op-cut').isEnabled()) { await p.locator('#op-cut').click(); return true; }
  }
  return false;
}

let guard = 0;
while (guard++ < 80) {
  const s = await p.evaluate(() => ({
    remaining: window.__bench.state.remaining.slice(),
    held: !!window.__bench.state.held,
    settled: !!window.__bench.state.settled,
  }));
  if (s.settled) break;
  if (!s.remaining.length) { await p.locator('#op-settle').click(); break; }
  if (s.held) {
    if (await p.locator('#op-mount').isEnabled()) await p.locator('#op-mount').click();
    else await p.locator('#op-discard').click();
    continue;
  }
  const info = await p.evaluate((j) => {
    const { JOINTS } = window.__bench.tables;
    const jt = JOINTS[j];
    const order = jt.needs === 'wide' ? ['sheet-down', 'sheet-up'] : jt.grain === 'up' ? ['sliver-up', 'sheet-up'] : ['sliver-down', 'sheet-down'];
    return { order };
  }, s.remaining[0]);
  if (!(await chooseMat(info.order))) { errors.push('stuck at ' + s.remaining[0]); break; }
}

const led = await p.evaluate(() => window.__bench.state.settled);
const mode = await p.evaluate(() => window.__bench.mode);
console.log('order:', orderText.replace(/\n/g, ' '));
console.log('mode:', mode);
console.log('settled:', JSON.stringify({ pass: led && led.pass, lossPct: led && led.lossPct, unpatched: led && led.unpatched }));
console.log('errors:', errors.join(' | ') || 'none');
const ok = mode === 'verify' && led && led.pass && errors.length === 0;
console.log(ok ? 'VERIFIER SHUFFLED ROUTE WINNABLE: PASS' : 'VERIFIER ROUTE: FAIL');
await b.close();
process.exit(ok ? 0 : 1);
