import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createState,
  defaultOpening,
  normaliseOpening,
  shuffledOpening,
  estimateByShadow,
  trialPull,
  cut,
  mount,
  discardHeld,
  bendJoint,
  bendCheckAll,
  ledger,
  settle,
  replay,
  currentJoint,
  materialStock,
  isWhole,
  grainCompatible,
  MATERIALS,
  JOINTS,
} from '../src/engine.js';

test('opening normalisation fills missing joints and clamps stock', () => {
  const o = normaliseOpening({ client: 'nope', stock: { 'sheet-up': -3, 'sliver-up': 2.7 }, demands: ['index-tip', 'bogus'] });
  assert.equal(o.client, 'archive');
  assert.equal(o.stock['sheet-up'], 4);
  assert.equal(o.stock['sliver-up'], 2);
  assert.equal(o.demands[0], 'index-tip');
  assert.deepEqual(o.demands, ['index-tip'], 'a trimmed walk is preserved, not auto-filled');
  assert.ok(!o.demands.includes('bogus'));
  // with nothing valid supplied, fall back to the full default order
  const empty = normaliseOpening({ demands: ['bogus'] }).demands;
  assert.equal(empty.length, Object.keys(JOINTS).length);
});

test('shadow estimate is non-destructive and reads grain', () => {
  const s = createState();
  const before = materialStock(s, 'sheet-up');
  assert.equal(currentJoint(s), 'sleeve-chest');
  const r = estimateByShadow(s, 'sheet-up');
  assert.ok(r.probe.grainOk);
  assert.equal(materialStock(s, 'sheet-up'), before);
  assert.ok(isWhole(s, 'sheet-up'));
  // sliver cannot be shadow-estimated
  assert.equal(estimateByShadow(s, 'sliver-up').error, 'not-a-whole-sheet');
});

test('trial pull costs a sliver and reports capacity for the current joint', () => {
  const s = createState();
  const before = materialStock(s, 'sliver-down');
  const r = trialPull(s, 'sliver-down');
  assert.equal(materialStock(s, 'sliver-down'), before - 1);
  assert.ok(r.probe.droopPct >= 12);
  assert.equal(r.probe.verdict, 'brittle');
  assert.ok(r.probe.capacity > 0);
  assert.equal(trialPull(s, 'sheet-up').error, 'not-a-sliver');
});

test('a cut hide can never be rejoined into a whole sheet', () => {
  const s = createState();
  assert.ok(isWhole(s, 'sheet-up'));
  const c = cut(s, 'sheet-up');
  assert.ok(c.patch);
  assert.equal(isWhole(s, 'sheet-up'), false);
  assert.equal(materialStock(s, 'sheet-up'), 2); // 4 -> 2 for a wide span
  discardHeld(s);
  // held is gone but the hide stays cut, never whole again
  assert.equal(isWhole(s, 'sheet-up'), false);
  const again = cut(s, 'sheet-up');
  assert.ok(again.patch || again.error);
  assert.equal(isWhole(s, 'sheet-up'), false);
});

test('finger joint rejects a wide patch; sleeve rejects a narrow one', () => {
  const s = createState({ demands: ['sleeve-chest'], stock: { 'sheet-up': 4, 'sheet-down': 4, 'sliver-up': 6, 'sliver-down': 6 } });
  // sleeve needs wide; a wide cut mounts fine
  const c = cut(s, 'sheet-up');
  assert.equal(c.patch.size, 'wide');
  assert.deepEqual(mount(s), { ok: true, seam: 'clean', wasted: 0 });

  // a finger joint cannot take a wide span
  const s2 = createState({ demands: ['index-tip'], stock: { 'sheet-up': 4, 'sheet-down': 4, 'sliver-up': 6, 'sliver-down': 6 } });
  // force a held wide strip by cutting before... cut sizes to current joint, so
  // instead craft a wide held strip directly to prove mount rejects it.
  s2.held = { material: 'sheet-up', grain: 'up', size: 'wide', full: true, cost: 2, id: 'x' };
  const m2 = mount(s2);
  assert.equal(m2.error, 'too-wide');
});

test('grain mismatch produces a rippled seam', () => {
  const s = createState({ demands: ['index-tip'], stock: { 'sheet-up': 4, 'sheet-down': 4, 'sliver-up': 6, 'sliver-down': 6 } });
  assert.equal(currentJoint(s), 'index-tip');
  assert.equal(JOINTS['index-tip'].grain, 'up');
  assert.ok(grainCompatible('up', 'up'));
  assert.ok(!grainCompatible('up', 'down'));
  const c = cut(s, 'sheet-down'); // wrong grain
  assert.ok(c.patch);
  const m = mount(s);
  assert.equal(m.seam, 'rippled');
  assert.ok(m.wasted >= 0);
  const l = ledger(s);
  assert.ok(l.fails.some((f) => f.joint === 'index-tip' && f.kind === 'seam'));
});

test('sleeve competitor: using the hide for a finger strands the wide joint', () => {
  // Force a finger first, then the sleeve, both wanting the same up hide.
  const s = createState({ demands: ['index-tip', 'sleeve-chest'], stock: { 'sheet-up': 6, 'sheet-down': 0, 'sliver-up': 0, 'sliver-down': 0 } });
  const c = cut(s, 'sheet-up'); // narrow: 6 -> 5
  mount(s);
  assert.equal(materialStock(s, 'sheet-up'), 5);
  // sleeve needs wide (2 units) off the same hide; doable, but consumes it.
  const c2 = cut(s, 'sheet-up');
  assert.equal(c2.patch.size, 'wide');
  mount(s);
  assert.equal(materialStock(s, 'sheet-up'), 3);
  const l = ledger(s);
  // 3 leftover units on an already-cut hide are stranded: cannot be a whole sheet.
  assert.ok(l.stranded >= 3);
  assert.ok(!l.keptWhole.includes('sheet-up'));
});

test('bending wears a patch and eventually fails beyond capacity', () => {
  const s = createState({ demands: ['index-tip'], client: 'troupe' });
  cut(s, 'sheet-up');
  mount(s);
  const cap = bendJoint(s, 'index-tip', 1).capacity;
  let last;
  for (let i = 0; i < cap + 5; i++) last = bendJoint(s, 'index-tip', 1);
  assert.ok(last.worn > last.capacity);
  assert.equal(last.ok, false);
});

test('bend check bends every joint and flags a rippled seam in the ledger', () => {
  const s = createState({ demands: ['index-tip'] });
  cut(s, 'sheet-down'); // rippled
  mount(s);
  const res = bendCheckAll(s);
  assert.equal(res.length, 1);
  assert.equal(res[0].ok, true); // one rated bend survives; the seam still fails
  const l = ledger(s);
  assert.equal(l.unpatched.length, 0);
  assert.ok(!l.pass);
  assert.ok(l.fails.some((f) => f.kind === 'seam'));
});

test('full scripted replay reaches a settled ledger for both clients', () => {
  for (const client of ['archive', 'troupe']) {
    const o = normaliseOpening({ client });
    const l = replay('balanced', o, 424242);
    assert.equal(l.unpatched.length, 0, 'all joints patched');
    assert.equal(typeof l.pass, 'boolean');
    assert.ok(l.lossPct >= 0);
    assert.ok(Array.isArray(l.keptWhole));
  }
});

test('replay is deterministic for a given seed and differs across seeds', () => {
  const a = replay('keep-whole', defaultOpening(), 7);
  const b = replay('keep-whole', defaultOpening(), 7);
  assert.deepEqual(a.used, b.used);
  assert.equal(a.lossPct, b.lossPct);
  const orders = {};
  for (let seed = 1; seed <= 5; seed++) {
    const o = shuffledOpening(defaultOpening(), seed);
    orders[seed] = o.demands.join(',');
  }
  assert.ok(new Set(Object.values(orders)).size > 1, 'shuffle varies by seed');
});

test('keep-whole preserves a full hide when possible', () => {
  const l = replay('keep-whole', normaliseOpening({ client: 'archive', stock: { 'sheet-up': 4, 'sheet-down': 4, 'sliver-up': 6, 'sliver-down': 6 } }), 99);
  assert.ok(l.keptWhole.includes('sheet-up'), 'up hide stays whole');
});

test('settle records phase and is idempotent', () => {
  const s = createState();
  const l1 = settle(s);
  const l2 = ledger(s);
  assert.equal(s.phase, 'settled');
  assert.equal(l1.lossPct, l2.lossPct);
});

test('wide joints cannot be served by a sliver', () => {
  const s = createState({ demands: ['wrist'], stock: { 'sheet-up': 4, 'sheet-down': 4, 'sliver-up': 6, 'sliver-down': 6 } });
  assert.equal(currentJoint(s), 'wrist');
  const c = cut(s, 'sliver-up');
  assert.equal(c.error, 'cannot-cut-that-width');
});
