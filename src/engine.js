// Pure game logic for the shadow-puppet patch bench (皮影修复的补皮用料台).
// No DOM, no globals, no ambient randomness: every mutation is explicit and
// the whole state is serialisable, so the UI can render it and a verifier can
// replay it deterministically.
//
// Core tension encoded here:
//  * Two whole hides have near-identical translucency but OPPOSITE grain.
//  * A hide, once cut, can never be rejoined into a whole sheet ("挖下去就不能接回原张").
//  * Fine finger joints and the wide sleeve span compete for the same hide.
//  * Trial slivers let you test-extend, but they eat the scrap bin and add waste.
//  * Two client profiles weigh material loss and bend life differently.

export const SIZE_UNITS = { narrow: 1, wide: 2 };

export const MATERIALS = {
  'sheet-up': {
    id: 'sheet-up',
    label: '顺纹整张',
    short: '顺整',
    grain: 'up',
    full: true,
    droop: 0.05,
    translucency: 0.82,
    units: 4,
    sizes: { narrow: 1, wide: 2 },
    note: '纹路自左下斜向右上，薄处朝指节',
  },
  'sheet-down': {
    id: 'sheet-down',
    label: '逆纹整张',
    short: '逆整',
    grain: 'down',
    full: true,
    droop: 0.09,
    translucency: 0.8,
    units: 4,
    sizes: { narrow: 1, wide: 2 },
    note: '纹路自左上斜向右下，透光与顺纹相近',
  },
  'sliver-up': {
    id: 'sliver-up',
    label: '顺纹试片',
    short: '顺片',
    grain: 'up',
    full: false,
    droop: 0.07,
    translucency: 0.82,
    units: 6,
    sizes: { narrow: 1 },
    note: '边角剪下的一小条，只够一处细指',
  },
  'sliver-down': {
    id: 'sliver-down',
    label: '逆纹试片',
    short: '逆片',
    grain: 'down',
    full: false,
    droop: 0.15,
    translucency: 0.8,
    units: 6,
    sizes: { narrow: 1 },
    note: '逆纹边角，弯折时最易发脆',
  },
};

const GRAIN_GROUP = { up: 'a', down: 'b' };
export const grainCompatible = (jointGrain, patchGrain) =>
  jointGrain === 'any' || GRAIN_GROUP[jointGrain] === GRAIN_GROUP[patchGrain];

export const CLIENTS = {
  archive: {
    id: 'archive',
    label: '档案馆藏',
    lossTolerance: 0.3,
    bendMargin: 1.1,
    note: '惜料如金：不许浪费，尽量留住整张；不常演出，弯折要求较宽。',
  },
  troupe: {
    id: 'troupe',
    label: '演出团',
    lossTolerance: 0.85,
    bendMargin: 1.5,
    note: '演出吃紧：耗材可放宽，但指节须经得起反复弯折。',
  },
};

// The puppet arm map. `slot` positions the joint ring on the diagram canvas
// (viewBox 720x520). `needs` is the softest acceptable strip size.
export const JOINTS = {
  'sleeve-chest': {
    id: 'sleeve-chest',
    label: '袖口接胸',
    region: 'sleeve',
    grain: 'any',
    needs: 'wide',
    bend: 7,
    slot: { x: 205, y: 438, r: 34 },
  },
  'wrist': {
    id: 'wrist',
    label: '腕节',
    region: 'sleeve',
    grain: 'any',
    needs: 'wide',
    bend: 6,
    slot: { x: 342, y: 352, r: 30 },
  },
  'thumb-base': {
    id: 'thumb-base',
    label: '拇指根',
    region: 'finger',
    grain: 'up',
    needs: 'narrow',
    bend: 9,
    slot: { x: 362, y: 300, r: 16 },
  },
  'index-base': {
    id: 'index-base',
    label: '食指根',
    region: 'finger',
    grain: 'up',
    needs: 'narrow',
    bend: 12,
    slot: { x: 418, y: 250, r: 15 },
  },
  'index-tip': {
    id: 'index-tip',
    label: '食指梢',
    region: 'finger',
    grain: 'up',
    needs: 'narrow',
    bend: 14,
    slot: { x: 438, y: 176, r: 11 },
  },
  'middle-base': {
    id: 'middle-base',
    label: '中指根',
    region: 'finger',
    grain: 'down',
    needs: 'narrow',
    bend: 13,
    slot: { x: 482, y: 250, r: 15 },
  },
  'middle-tip': {
    id: 'middle-tip',
    label: '中指梢',
    region: 'finger',
    grain: 'down',
    needs: 'narrow',
    bend: 15,
    slot: { x: 505, y: 166, r: 11 },
  },
};

export const J = JOINTS; // shorthand for UI

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const round2 = (v) => Math.round(v * 100) / 100;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(list, seed) {
  const out = list.slice();
  const rand = mulberry32(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ---- opening sample ---------------------------------------------------------

export function defaultOpening() {
  return {
    version: 2,
    id: 'shadow-patch-opening',
    title: '皮影修复的补皮用料台 · 开场',
    client: 'archive',
    seed: 20251208,
    stock: {
      'sheet-up': 4,
      'sheet-down': 4,
      'sliver-up': 6,
      'sliver-down': 6,
    },
    demands: [
      'sleeve-chest',
      'index-tip',
      'thumb-base',
      'wrist',
      'middle-tip',
      'index-base',
      'middle-base',
    ],
    note: '右臂三指与袖口待补；两张旧皮明暗相近、纹路相反。',
  };
}

export function normaliseOpening(raw) {
  const base = defaultOpening();
  const o = { ...base, ...(raw || {}) };
  o.version = 2;
  o.client = CLIENTS[o.client] ? o.client : base.client;
  o.stock = { ...base.stock, ...(raw && raw.stock ? raw.stock : {}) };
  for (const id of Object.keys(base.stock)) {
    const v = o.stock[id];
    o.stock[id] = Number.isFinite(+v) && +v >= 0 ? Math.floor(+v) : base.stock[id];
  }
  const valid = Object.keys(JOINTS);
  const demands = Array.isArray(o.demands) ? o.demands.filter((d) => valid.includes(d)) : [];
  o.demands = [...new Set(demands)];
  // A facilitator may deliberately trim the walk; fall back to the full order
  // only when nothing valid was supplied.
  if (o.demands.length === 0) o.demands = base.demands.slice();
  o.seed = Number.isFinite(+o.seed) ? Math.floor(+o.seed) : base.seed;
  return o;
}

// ---- state -----------------------------------------------------------------

export function createState(openingRaw = defaultOpening()) {
  const opening = normaliseOpening(openingRaw);
  const stock = {};
  for (const id of Object.keys(MATERIALS)) {
    const units = opening.stock[id] ?? MATERIALS[id].units;
    stock[id] = { units, total: units, whole: !!MATERIALS[id].full && units > 0 };
  }
  return {
    opening,
    client: opening.client,
    stock,
    remaining: opening.demands.slice(),
    placed: {},
    held: null, // a cut strip waiting to be mounted
    lastProbe: null,
    estimate: null,
    bendRuns: 0,
    bendChecked: false,
    used: [],
    log: [],
    phase: 'work', // work -> fit -> settled
    settled: null,
  };
}

export const currentJoint = (s) => (s.remaining.length ? s.remaining[0] : null);

export const materialStock = (s, id) => (s.stock[id] ? s.stock[id].units : 0);

export const isWhole = (s, id) => !!s.stock[id] && s.stock[id].whole === true;

// ---- operations ---------------------------------------------------------

// Non-destructive: hold a whole hide up to the lamp and judge the shadow.
// Similar translucency means the two hides look alike — the tell is the grain.
export function estimateByShadow(state, materialId) {
  const m = MATERIALS[materialId];
  const jointId = currentJoint(state);
  if (!m) return { error: 'unknown-material' };
  if (!m.full) return { error: 'not-a-whole-sheet' };
  if (materialStock(state, materialId) <= 0) return { error: 'out-of-stock' };
  if (!jointId) return { error: 'no-joint' };
  if (!isWhole(state, materialId)) return { error: 'already-cut' };
  const j = JOINTS[jointId];
  const grainOk = grainCompatible(j.grain, m.grain);
  const probe = {
    material: materialId,
    joint: jointId,
    translucency: m.translucency,
    delta: round2(Math.abs(m.translucency - MATERIALS['sheet-up'].translucency)),
    grainOk,
    read:
      grainOk
        ? m.grain === 'up'
          ? '灯下纹路顺指节，可托住细工。'
          : '灯下纹路尚顺，透光略沉。'
        : '灯下纹路与关节相拧，接缝会泛开水纹。',
  };
  state.estimate = probe;
  state.lastProbe = probe;
  state.log.push({ t: 'estimate', material: materialId, joint: jointId, grainOk });
  return { probe };
  // Note: purely observational — spends nothing, and keeps the sheet whole.
}

// Destructive test: snip a sliver from the scrap bin and pull it. Costs a
// sliver unit, so trials show up as loss in the ledger.
export function trialPull(state, materialId) {
  const m = MATERIALS[materialId];
  const jointId = currentJoint(state);
  if (!m) return { error: 'unknown-material' };
  if (m.full) return { error: 'not-a-sliver' };
  if (materialStock(state, materialId) <= 0) return { error: 'out-of-stock' };
  state.stock[materialId].units -= 1;
  const droopPct = Math.round(m.droop * 100);
  const capacity = jointId
    ? bendCapacity(jointId, materialId, state.client, grainCompatible(JOINTS[jointId].grain, m.grain) ? 0 : 2)
    : null;
  const verdict = droopPct >= 12 ? 'brittle' : droopPct >= 8 ? 'tired' : 'steady';
  const probe = {
    material: materialId,
    joint: jointId,
    droopPct,
    verdict,
    capacity,
    label:
      verdict === 'brittle'
        ? '一拉就起白痕，弯不出几下。'
        : verdict === 'tired'
          ? '拉伸发软，勉强可用。'
          : '拉伸匀顺，可用。',
  };
  state.lastProbe = probe;
  state.log.push({ t: 'trial', material: materialId, verdict });
  return { probe };
}

// Cut a strip sized to the CURRENT joint's need. Spends units; a whole sheet
// is marked cut forever (it can never be rejoined).
export function cut(state, materialId) {
  const m = MATERIALS[materialId];
  const jointId = currentJoint(state);
  if (!m) return { error: 'unknown-material' };
  if (!jointId) return { error: 'no-joint' };
  if (state.held) return { error: 'holding-already' };
  if (materialStock(state, materialId) <= 0) return { error: 'out-of-stock' };
  const need = JOINTS[jointId].needs;
  const cost = m.sizes[need];
  if (!cost) return { error: 'cannot-cut-that-width' };
  if (materialStock(state, materialId) < cost) return { error: 'not-enough-material' };
  if (need === 'wide' && !m.full) return { error: 'sliver-too-short' };

  state.stock[materialId].units -= cost;
  if (m.full) state.stock[materialId].whole = false;
  // A strip cut for a narrow joint can be sized to the joint exactly; cutting
  // a wide span onto a narrow joint later is handled at mount time.
  const patch = {
    id: `${materialId}-${state.log.length}-${Math.floor(Math.random() * 1e6)}`,
    material: materialId,
    grain: m.grain,
    size: need,
    full: m.full,
    cost,
  };
  state.held = patch;
  state.log.push({ t: 'cut', material: materialId, size: need, cost });
  return { patch };
}

export function discardHeld(state) {
  if (!state.held) return { error: 'nothing-held' };
  const p = state.held;
  state.used.push({
    material: p.material,
    joint: null,
    size: p.size,
    seam: null,
    wasted: p.cost,
    discarded: true,
  });
  state.held = null;
  state.log.push({ t: 'discard', material: p.material });
  return { ok: true };
}

export function mount(state, jointId = currentJoint(state)) {
  const p = state.held;
  if (!p) return { error: 'nothing-held' };
  if (!jointId || jointId !== currentJoint(state)) return { error: 'not-current-joint' };
  const j = JOINTS[jointId];
  if (!j) return { error: 'unknown-joint' };
  if (j.needs === 'wide' && p.size !== 'wide') return { error: 'too-narrow' };
  if (j.needs === 'narrow' && p.size !== 'narrow') return { error: 'too-wide' };
  const seam = grainCompatible(j.grain, p.grain) ? 'clean' : 'rippled';
  const effective = SIZE_UNITS[j.needs];
  const wasted = Math.max(0, p.cost - effective);

  state.placed[jointId] = {
    joint: jointId,
    patch: p,
    seam,
    worn: 0,
    mounted: true,
    life: null,
  };
  state.used.push({
    material: p.material,
    joint: jointId,
    size: p.size,
    seam,
    wasted,
    discarded: false,
  });
  state.held = null;
  state.remaining = state.remaining.filter((x) => x !== jointId);
  state.log.push({ t: 'mount', joint: jointId, material: p.material, seam, wasted });
  if (state.remaining.length === 0) state.phase = 'fit';
  state.estimate = null;
  return { ok: true, seam, wasted };
}

function bendCapacity(jointId, materialId, clientId, seamPenalty = 0) {
  const j = JOINTS[jointId];
  const m = MATERIALS[materialId];
  const margin = (CLIENTS[clientId] || CLIENTS.archive).bendMargin;
  return Math.max(1, Math.floor((2 * j.bend + 6 - m.droop * 100 - seamPenalty) / margin));
}

export function bendJoint(state, jointId, times = 1) {
  const j = JOINTS[jointId];
  if (!j) return { error: 'unknown-joint' };
  const rec = state.placed[jointId];
  if (!rec) return { error: 'unpatched' };
  const n = clamp(Math.floor(times), 1, 40);
  const seamPenalty = rec.seam === 'rippled' ? 2 : 0;
  const capacity = bendCapacity(jointId, rec.patch.material, state.client, seamPenalty);
  rec.worn += n;
  rec.life = { worn: rec.worn, capacity, margin: CLIENTS[state.client].bendMargin };
  state.bendRuns += n;
  const ok = rec.worn <= capacity;
  state.log.push({ t: 'bend', joint: jointId, times: n, ok });
  return { ok, worn: rec.worn, capacity };
}

// The lamp-screen life test: bend every patched joint its rated count once.
export function bendCheckAll(state) {
  const results = [];
  for (const jid of Object.keys(state.placed)) {
    const j = JOINTS[jid];
    const r = bendJoint(state, jid, j.bend);
    results.push({ joint: jid, ok: r.ok, worn: r.worn, capacity: r.capacity });
  }
  state.bendChecked = true;
  state.phase = 'fit';
  state.log.push({ t: 'bend-check', results: results.map((r) => ({ joint: r.joint, ok: r.ok })) });
  return results;
}

// ---- ledger -------------------------------------------------------------

export function ledger(state) {
  const client = CLIENTS[state.client];

  let totalUnits = 0;
  let spent = 0;
  let stranded = 0;
  for (const id of Object.keys(MATERIALS)) {
    const st = state.stock[id];
    totalUnits += st.total;
    spent += st.total - st.units;
    if (MATERIALS[id].full && !st.whole && st.units > 0) stranded += st.units;
  }
  // Effective units actually embodied in mounted joints.
  let effective = 0;
  for (const u of state.used) {
    if (u.discarded || !u.joint) continue;
    effective += SIZE_UNITS[JOINTS[u.joint].needs];
  }
  const trialSpent = state.used.filter((u) => u.discarded).reduce((a, u) => a + u.wasted, 0);
  const wasteUnits = Math.max(0, spent - effective) + stranded;
  const lossRatio = totalUnits === 0 ? 0 : wasteUnits / totalUnits;
  const withinLoss = lossRatio <= client.lossTolerance;

  const fails = [];
  for (const jid of Object.keys(state.placed)) {
    const rec = state.placed[jid];
    if (rec.seam === 'rippled') fails.push({ joint: jid, kind: 'seam' });
    else if (
      rec.worn > (rec.life ? rec.life.capacity : bendCapacity(jid, rec.patch.material, state.client, rec.seam === 'rippled' ? 2 : 0))
    )
      fails.push({ joint: jid, kind: 'wear' });
  }
  const unpatched = state.remaining.slice();
  const keptWhole = Object.keys(MATERIALS).filter((id) => MATERIALS[id].full && state.stock[id].whole && state.stock[id].units > 0);

  const pass = fails.length === 0 && unpatched.length === 0 && withinLoss && state.bendChecked;

  const out = {
    client: state.client,
    clientLabel: client.label,
    totalUnits,
    spent,
    effective,
    stranded,
    trialSpent,
    wasteUnits,
    lossPct: Math.round(lossRatio * 1000) / 10,
    tolerancePct: Math.round(client.lossTolerance * 1000) / 10,
    withinLoss,
    fails,
    unpatched,
    keptWhole,
    used: state.used.map((u) => ({ ...u })),
    bendRuns: state.bendRuns,
    bendChecked: state.bendChecked,
    pass,
  };
  return out;
}

export function settle(state) {
  const out = ledger(state);
  state.settled = out;
  state.phase = 'settled';
  state.log.push({ t: 'settle', pass: out.pass, lossPct: out.lossPct });
  return out;
}

// ---- verifier / replay -------------------------------------------------

// Reopen with the same opening but shuffle the appearance order.
export function shuffledOpening(openingRaw, seed) {
  const opening = normaliseOpening(openingRaw);
  const copy = JSON.parse(JSON.stringify(opening));
  copy.seed = Number.isFinite(+seed) ? Math.floor(+seed) : opening.seed;
  copy.demands = shuffle(opening.demands, copy.seed);
  return copy;
}

// A scripted full walk used by the verifier and by tests. 'keep-whole' saves
// the up hide by running both wide joints off the down hide and feeding
// fingers from slivers; 'use-sheets' spends both hides but avoids brittle
// down slivers. Returns the settled ledger.
export function replay(policy = 'balanced', openingRaw = defaultOpening(), seed = openingRaw.seed) {
  const opening = shuffledOpening(openingRaw, seed);
  const s = createState(opening);

  const choose = (state, jid) => {
    const j = JOINTS[jid];
    // Only materials that can actually satisfy this joint in one cut.
    const serviceable = Object.keys(MATERIALS).filter((id) => {
      const m = MATERIALS[id];
      const st = state.stock[id];
      if (!st || st.units <= 0) return false;
      if (!m.sizes[j.needs]) return false;
      if (st.units < m.sizes[j.needs]) return false;
      return true;
    });
    const prefer = (...ids) => ids.find((id) => serviceable.includes(id));

    // Reserve enough hide for every remaining wide joint; a finger must not
    // eat the unit the sleeve will later need ("争同一块材料").
    const widesLeft = state.remaining.filter((x) => JOINTS[x].needs === 'wide').length;
    const reserve = 2 * widesLeft;
    const fingerSheetOk = (id) => {
      const st = state.stock[id];
      if (!MATERIALS[id].full) return false;
      return st.units - 1 >= reserve;
    };

    if (j.needs === 'wide') {
      // For wides, an already-cut hide is just as good as a whole one.
      if (prefer('sheet-down')) return 'sheet-down';
      return prefer('sheet-up', 'sheet-down');
    }

    if (policy === 'keep-whole') {
      // Preserve a whole hide wherever possible: fingers from slivers.
      if (j.grain === 'up') return prefer('sliver-up', 'sheet-up');
      if (j.grain === 'down') return prefer('sliver-down', 'sheet-down');
      return prefer('sliver-up', 'sliver-down', 'sheet-up', 'sheet-down');
    }

    // balanced: spend a matching hide on a finger only while it can spare a
    // unit for the sleeves still to come; otherwise reach into the scrap bin.
    if (j.grain === 'up') return prefer(...(['sheet-up', 'sliver-up'].filter((id) => id === 'sliver-up' || fingerSheetOk(id))));
    if (j.grain === 'down')
      return prefer(...(['sheet-down', 'sliver-down'].filter((id) => id === 'sliver-down' || fingerSheetOk(id))));
    return prefer('sliver-up', 'sliver-down', 'sheet-up', 'sheet-down');
  };

  while (s.remaining.length) {
    const jid = currentJoint(s);
    const matId = choose(s, jid);
    if (!matId) {
      s.log.push({ t: 'stuck', joint: jid });
      break;
    }
    const c = cut(s, matId);
    if (c.error) {
      s.log.push({ t: 'cut-failed', joint: jid, error: c.error });
      break;
    }
    const m = mount(s, jid);
    if (m.error) {
      s.log.push({ t: 'mount-failed', joint: jid, error: m.error });
      break;
    }
  }
  if (s.remaining.length === 0) bendCheckAll(s);
  return settle(s);
}

// ---- readable session summary (for the "交付" review) -----------------

export function usedMaterials(s) {
  return s.used.map((u) => ({
    material: u.material,
    label: MATERIALS[u.material].label,
    grain: MATERIALS[u.material].grain,
    joint: u.joint,
    jointLabel: u.joint ? JOINTS[u.joint].label : '（弃片）',
    size: u.size,
    seam: u.seam,
    wasted: u.wasted,
    discarded: u.discarded,
  }));
}
