import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:4173/';
const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

await page.goto(BASE, { waitUntil: 'networkidle' });

// 1. initial render
ok('title', (await page.title()) === '皮影修复的补皮用料台');
ok('svg joints rendered', (await page.locator('.diagram-joint').count()) === 7);
ok('stock rows rendered', (await page.locator('.mat').count()) === 4);
ok('first task shows a joint', (await page.locator('#task').innerText()).length > 0);

// 2. non-destructive shadow estimate on the whole up hide
await page.locator('.mat[data-mat="sheet-up"]').click();
await page.locator('#op-estimate').click();
ok('estimate produced a probe', (await page.locator('#probe .verdict').count()) === 1);
const stockBefore = await page.evaluate(() => window.__bench.state.stock['sheet-up'].units);
ok('estimate spent no material', stockBefore === 4, `stock=${stockBefore}`);
ok('hide still whole after estimate', await page.evaluate(() => window.__bench.state.stock['sheet-up'].whole) === true);

// 3. trial pull on a sliver costs one unit
await page.locator('.mat[data-mat="sliver-down"]').click();
await page.locator('#op-trial').click();
const sliverAfter = await page.evaluate(() => window.__bench.state.stock['sliver-down'].units);
ok('trial spent one sliver', sliverAfter === 5, `sliver=${sliverAfter}`);
ok('trial shows verdict', (await page.locator('#probe .meter').count()) === 1);

// 4. drive the whole session via the exposed engine for determinism,
//    exercising cut -> mount for each remaining joint through the UI buttons
//    where possible, then settle.
const client = await page.evaluate(() => window.__bench.state.client);
ok('client is archive by default', client === 'archive');

// Play a full session using UI actions where the current joint allows it.
let guard = 0;
while (guard++ < 60) {
  const s = await page.evaluate(() => ({
    remaining: window.__bench.state.remaining,
    held: window.__bench.state.held ? { id: window.__bench.state.held.id } : null,
    phase: window.__bench.state.phase,
  }));
  if (s.phase === 'settled') break;
  if (!s.remaining.length) {
    // bend check, then settle
    if (await page.locator('#op-bend:not([disabled])').count()) {
      await page.locator('#op-bend').click();
    }
    await page.locator('#op-settle').click();
    break;
  }
  if (s.held) {
    const mountBtn = page.locator('#op-mount');
    if (await mountBtn.isEnabled()) {
      await mountBtn.click();
      continue;
    }
    await page.locator('#op-discard').click();
    continue;
  }
  // choose a material that can serve the current joint: try each in turn and
  // cut with whichever first enables the cut button.
  let cutDone = false;
  for (const mat of ['sheet-up', 'sheet-down', 'sliver-up', 'sliver-down']) {
    const depleted = await page.evaluate((id) => window.__bench.state.stock[id].units <= 0, mat);
    if (depleted) continue;
    await page.locator(`.mat[data-mat="${mat}"]`).click();
    if (await page.locator('#op-cut').isEnabled()) {
      await page.locator('#op-cut').click();
      cutDone = true;
      break;
    }
  }
  if (!cutDone) break;
}

const settledLedger = await page.evaluate(() => window.__bench.state.settled);
ok('session settled', !!settledLedger);
ok('all joints patched', settledLedger && settledLedger.unpatched.length === 0, JSON.stringify(settledLedger && settledLedger.unpatched));
ok('ledger has a loss figure', settledLedger && typeof settledLedger.lossPct === 'number');
ok('ledger table rendered', (await page.locator('.ledger table').count()) >= 1);
ok('ledger visible', (await page.locator('#ledger').isVisible()));

// 5. delivery review records used materials
await page.locator('#btn-review').click();
ok('review modal opens', await page.locator('#modal').isVisible());
const reviewText = await page.locator('#modal-body').innerText();
ok('review mentions materials', reviewText.includes('用料') || reviewText.includes('关节'));
await page.locator('#modal-close').click();

// 6. verifier route: shuffled order
await page.locator('#btn-verify').click();
ok('verifier modal', await page.locator('#modal').isVisible());
await page.locator('#start-verify').click();
const mode = await page.evaluate(() => window.__bench.mode);
ok('mode is verify', mode === 'verify');
const demands0 = await page.evaluate(() => window.__bench.state.opening.demands.join(','));
ok('verify order differs or is seeded', typeof demands0 === 'string' && demands0.length > 0);
ok('verify badge shown', (await page.locator('#mode-badge').count()) === 1);

// 7. opening sample editor: save an edited opening then reload persists
await page.locator('#btn-opening').click();
ok('opening editor opens', await page.locator('#opening-json').count() === 1);
const ta = page.locator('#opening-json');
await ta.fill(JSON.stringify({ ...(JSON.parse(await ta.inputValue())), client: 'troupe', demands: ['wrist', 'index-tip'] }, null, 2));
await page.locator('#save-opening').click();
const afterSave = await page.evaluate(() => ({ client: window.__bench.state.client, demands: window.__bench.state.opening.demands }));
ok('edited opening applied client', afterSave.client === 'troupe', JSON.stringify(afterSave));
ok('edited opening trimmed demands', afterSave.demands.join(',') === 'wrist,index-tip', JSON.stringify(afterSave));

// 8. reload persists the saved opening
await page.reload({ waitUntil: 'networkidle' });
const persisted = await page.evaluate(() => ({ client: window.__bench.state.client, demands: window.__bench.state.opening.demands }));
ok('opening persists across reload', persisted.client === 'troupe', JSON.stringify(persisted));

// cleanup stored sample so tests are idempotent
await page.evaluate(() => localStorage.removeItem('shadow-patch-opening-v2'));

ok('no console errors', errors.length === 0, errors.join(' | '));

await browser.close();

let failed = 0;
for (const r of results) {
  const tag = r.pass ? 'PASS' : 'FAIL';
  if (!r.pass) failed++;
  console.log(`${tag}  ${r.name}${r.extra ? '  :: ' + r.extra : ''}`);
}
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
