import {
  MATERIALS,
  JOINTS,
  CLIENTS,
  createState,
  defaultOpening,
  normaliseOpening,
  shuffledOpening,
  currentJoint,
  materialStock,
  isWhole,
  estimateByShadow,
  trialPull,
  cut,
  mount,
  discardHeld,
  bendJoint,
  bendCheckAll,
  ledger,
  settle,
  usedMaterials,
  clamp,
} from './engine.js';

const OPENING_KEY = 'shadow-patch-opening-v2';
const DELIVERY_KEY = 'shadow-patch-delivery-v2';

const $ = (sel) => document.querySelector(sel);
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const store = {
  read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  },
  write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage may be unavailable; the session still works in memory */
    }
  },
};

// The opening is an editable sample: load whatever the facilitator saved,
// falling back to the shipped default.
function loadOpening() {
  return normaliseOpening(store.read(OPENING_KEY, null) || defaultOpening());
}

let opening = loadOpening();
let state = createState(opening);
let selected = pickDefaultMaterial(state);
let mode = 'bench'; // bench | verify
let verifyInfo = null;
let bendAnimating = false;

function pickDefaultMaterial(s) {
  const ids = Object.keys(MATERIALS);
  const withStock = ids.find((id) => materialStock(s, id) > 0 && !MATERIALS[id].full);
  return withStock || ids.find((id) => materialStock(s, id) > 0) || ids[0];
}

// ---------------------------------------------------------------- toast
let toastTimer = null;
function toast(msg) {
  let el = $('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 2200);
}

// ---------------------------------------------------------------- SVG puppet
function tapered(x1, y1, x2, y2, w1, w2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const p = (x, y, w, sgn) => [x + nx * w * sgn, y + ny * w * sgn];
  const a = p(x1, y1, w1 / 2, 1);
  const b = p(x2, y2, w2 / 2, 1);
  const c = p(x2, y2, w2 / 2, -1);
  const d = p(x1, y1, w1 / 2, -1);
  return `M${a[0]},${a[1]} L${b[0]},${b[1]} L${c[0]},${c[1]} L${d[0]},${d[1]} Z`;
}

function jointVisualState(jid) {
  const rec = state.placed[jid];
  if (!rec) {
    if (jid === currentJoint(state)) return 'current';
    return state.remaining.includes(jid) ? 'due' : 'idle';
  }
  if (rec.seam === 'rippled') return 'rippled';
  if (rec.worn > (rec.life ? rec.life.capacity : 999)) return 'failing';
  return 'patched';
}

function renderDiagram() {
  const svg = $('#puppet');
  const joints = Object.values(JOINTS);

  const grainDefs = `
    <defs>
      <pattern id="grain-up" width="14" height="14" patternTransform="rotate(35)" patternUnits="userSpaceOnUse">
        <rect width="14" height="14" fill="rgba(209,154,85,0.55)"/>
        <line x1="0" y1="0" x2="0" y2="14" stroke="rgba(120,75,30,0.35)" stroke-width="1.2"/>
      </pattern>
      <pattern id="grain-down" width="14" height="14" patternTransform="rotate(-35)" patternUnits="userSpaceOnUse">
        <rect width="14" height="14" fill="rgba(138,90,48,0.6)"/>
        <line x1="0" y1="0" x2="0" y2="14" stroke="rgba(70,40,16,0.4)" stroke-width="1.2"/>
      </pattern>
      <radialGradient id="silhouette" cx="45%" cy="35%" r="75%">
        <stop offset="0%" stop-color="#f6e2b6"/>
        <stop offset="100%" stop-color="#d9b67f"/>
      </radialGradient>
    </defs>`;

  const leather = '#c98f4d';
  const leatherEdge = 'rgba(90,52,20,0.55)';

  // Sleeve and palm as translucent leather.
  const sleeve = `<path d="M150,470 L112,414 L322,344 L352,392 Z" fill="url(#silhouette)" stroke="${leatherEdge}" stroke-width="2"/>`;
  const sleeveGrain = `<path d="M150,470 L112,414 L322,344 L352,392 Z" fill="url(#grain-up)" opacity="0.35"/>`;
  const palm = `<path d="M320,352 L358,296 L430,246 L494,246 L524,296 L502,366 L404,392 Z" fill="url(#silhouette)" stroke="${leatherEdge}" stroke-width="2"/>`;
  const palmGrain = `<path d="M320,352 L358,296 L430,246 L494,246 L524,296 L502,366 L404,392 Z" fill="url(#grain-up)" opacity="0.28"/>`;

  const fingers = [
    tapered(362, 300, 326, 336, 22, 14), // thumb
    tapered(418, 250, 438, 176, 20, 11), // index
    tapered(482, 250, 505, 166, 20, 11), // middle
  ].map((d) => `<path d="${d}" fill="url(#silhouette)" stroke="${leatherEdge}" stroke-width="1.6"/>`).join('');

  const jointEls = joints
    .map((j) => {
      const vs = jointVisualState(j.id);
      const rec = state.placed[j.id];
      const fillByMaterial =
        rec && rec.seam === 'clean'
          ? rec.patch.grain === 'up'
            ? 'url(#grain-up)'
            : 'url(#grain-down)'
          : null;
      const flap =
        rec
          ? `<g class="flap" data-joint="${j.id}" style="transform-origin:${j.slot.x}px ${j.slot.y}px">
               <circle class="ring" cx="${j.slot.x}" cy="${j.slot.y}" r="${j.slot.r}" fill="${fillByMaterial || 'rgba(244,230,200,0.6)'}" fill-opacity="${rec ? '0.85' : '0.6'}"/>
               ${rec.seam === 'rippled' ? `<circle cx="${j.slot.x}" cy="${j.slot.y}" r="${j.slot.r}" fill="none" stroke="var(--seam-bad)" stroke-width="1.1" stroke-dasharray="4 3"/>` : ''}
             </g>`
          : `<circle class="ring" cx="${j.slot.x}" cy="${j.slot.y}" r="${j.slot.r}"/>`;
      return `<g class="diagram-joint ${vs}" data-joint="${j.id}" data-r="${j.slot.r}" data-x="${j.slot.x}" data-y="${j.slot.y}">
        ${flap}
        <circle class="hit" cx="${j.slot.x}" cy="${j.slot.y}" r="${j.slot.r + 10}"/>
        <text x="${j.slot.x}" y="${j.slot.y - j.slot.r - 8}" text-anchor="middle" font-size="${j.slot.r < 13 ? 10 : 11}" fill="#6b4a24">${esc(j.label)}</text>
      </g>`;
    })
    .join('');

  svg.innerHTML = `
    ${grainDefs}
    <g class="shadow-filter">
      ${sleeve}${palm}${fingers}
      ${sleeveGrain}${palmGrain}
    </g>
    ${jointEls}
    <text x="600" y="120" font-size="11" fill="#8a6a3c">右臂 · 三指</text>
    <text x="600" y="138" font-size="10" fill="#a07f4c">顺纹 ↑ / 逆纹 ↓</text>
    <text x="150" y="500" font-size="10" fill="#a07f4c">点已上杆的关节环 · 可单独试弯</text>
  `;

  svg.querySelectorAll('.diagram-joint').forEach((g) => {
    g.addEventListener('click', () => onJointClick(g.dataset.joint));
  });
}

function onJointClick(jid) {
  if (state.placed[jid] && !bendAnimating) {
    trialBend(jid);
  } else if (!state.placed[jid]) {
    if (jid === currentJoint(state)) toast('这就是当前待补的关节，先选料裁片再上杆。');
    else toast(`「${JOINTS[jid].label}」尚未轮到，按顺序来。`);
  }
}

// Animated one-cycle bend on a patched joint: this is the "试玩操作入口"
// for sliced joints — watch it open and close from behind the lamp.
function trialBend(jid, cycles = 1) {
  if (bendAnimating) return;
  const rec = state.placed[jid];
  if (!rec) return;
  bendAnimating = true;
  const g = document.querySelector(`.flap[data-joint="${jid}"]`);
  const ring = g ? g.querySelector('.ring') : null;
  if (ring) ring.classList.add('bending');
  let done = 0;
  const step = () => {
    const r = bendJoint(state, jid, cycles);
    done++;
    if (ring) ring.classList.toggle('is-open');
    if (!r.ok) {
      toast(`「${JOINTS[jid].label}」弯到第 ${r.worn} 次，超过寿命 ${r.capacity} 次，裂纹显出来了。`);
    }
    if (done < cycles) {
      setTimeout(step, 420);
    } else {
      bendAnimating = false;
      if (ring) ring.classList.remove('bending');
      renderAll();
    }
  };
  setTimeout(step, 380);
}

// ---------------------------------------------------------------- panels
function renderTask() {
  const jid = currentJoint(state);
  const task = $('#task');
  if (state.phase === 'settled') {
    task.innerHTML = `<h2>已交活</h2><div class="demand"><span class="joint-name">用料台已封存</span></div>
      <div class="progress">可回看「交付回看」，或重开下一件。</div>`;
    return;
  }
  if (!jid) {
    task.innerHTML = `<h2>补片齐了</h2><div class="demand"><span class="joint-name">转入灯后弯折</span></div>
      <div class="progress">所有关节已上杆，点「反复弯折」验指节开合。</div>`;
    return;
  }
  const j = JOINTS[jid];
  const grain = j.grain === 'any' ? '不限纹路（但接缝须顺）' : j.grain === 'up' ? '须顺纹' : '须逆纹';
  const need = j.needs === 'wide' ? '整片宽料' : '细条窄料';
  task.innerHTML = `
    <h2>待补关节</h2>
    <div class="demand"><span class="joint-name">${esc(j.label)}</span>
      <span class="pill">${need}</span><span class="pill">${grain}</span></div>
    <div class="progress">还需弯折寿命约 ${j.bend} 次 · 已补 ${state.placed ? Object.keys(state.placed).length : 0} / ${state.opening.demands.length}</div>`;
}

function renderClient() {
  const card = $('#client-card');
  const c = CLIENTS[state.client];
  const l = ledger(state);
  card.innerHTML = `
    <div class="row"><span>委托方</span><span class="label">${esc(c.label)}</span></div>
    <div class="row"><span>可容原料损耗</span><span>${l.tolerancePct}%</span></div>
    <div class="row"><span>弯折寿命系数</span><span>×${c.bendMargin}</span></div>
    <div class="note">${esc(c.note)}</div>
    <div class="modal-actions" style="margin-top:8px">
      <button class="btn btn-secondary" id="swap-client" type="button" ${state.phase === 'settled' ? 'disabled' : ''}>
        换个委托方看要求 <small>${esc(CLIENTS[state.client === 'archive' ? 'troupe' : 'archive'].label)}</small>
      </button>
    </div>`;
  const swap = card.querySelector('#swap-client');
  if (swap) swap.addEventListener('click', () => {
    state.client = state.client === 'archive' ? 'troupe' : 'archive';
    toast(`委托方改为「${CLIENTS[state.client].label}」，损耗与弯折要求随之变化。`);
    renderAll();
  });
}

function renderStock() {
  const s = $('#stock');
  const ids = Object.keys(MATERIALS);
  s.innerHTML = `<h3>料架 · 点选一种料</h3>` + ids.map((id) => {
    const m = MATERIALS[id];
    const st = state.stock[id];
    const units = st ? st.units : 0;
    const depleted = units <= 0;
    const whole = isWhole(state, id);
    const isSel = selected === id;
    const cls = ['mat', m.grain === 'down' ? 'down' : 'up'];
    if (depleted) cls.push('depleted');
    if (isSel) cls.push('selected');
    const swatchCls = `swatch ${m.full ? (whole ? 'whole' : 'cut') : ''}`;
    // A hide that has been cut shows a bite taken out of it.
    return `<div class="${cls.join(' ')}" data-mat="${id}" role="button" tabindex="${depleted ? -1 : 0}">
      <span class="${swatchCls}"><i></i></span>
      <span class="info">
        <b>${esc(m.label)}${m.full ? (whole ? '<span class="whole-tag">整张</span>' : '<span class="cut-tag">已裁开</span>') : ''}</b>
        <small>${esc(m.note)}</small>
      </span>
      <span class="units"><b>${units}</b><small>${m.full ? '单位 / 整皮' : '片'}</small></span>
    </div>`;
  }).join('');

  s.querySelectorAll('.mat').forEach((el) => {
    el.addEventListener('click', () => {
      if (el.classList.contains('depleted')) return;
      selected = el.dataset.mat;
      renderAll();
    });
  });
}

function renderProbe() {
  const p = $('#probe');
  const probe = state.lastProbe;
  if (!probe) {
    p.innerHTML = `<div class="probe-title">灯下估 / 试片</div>
      <div class="empty">整张可「灯下估」看纹路走向；边角可「剪一细条试拉」，但会耗掉一片。</div>`;
    return;
  }
  if (probe.verdict) {
    // trial pull
    const pct = probe.droopPct;
    p.innerHTML = `<div class="probe-title">试拉结果 · ${esc(MATERIALS[probe.material].label)}</div>
      <div class="verdict">${esc(probe.label)}</div>
      <div class="meter"><i style="width:${clamp(pct * 5, 8, 100)}%"></i></div>
      <div class="grainline">拉伸余量 ${100 - pct}% · 估可弯 ${probe.capacity ?? '—'} 次${
        probe.joint ? `（针对「${esc(JOINTS[probe.joint].label)}」）` : ''}</div>`;
    return;
  }
  p.innerHTML = `<div class="probe-title">灯下估 · ${esc(MATERIALS[probe.material].label)}</div>
    <div class="verdict">${esc(probe.read)}</div>
    <div class="grainline">透光度 ${probe.translucency} · 与顺纹整皮相差 ${probe.delta} · 纹路${
      probe.grainOk ? '相顺' : '<span style="color:var(--seam-bad)">相拧</span>'
    }</div>`;
}

function renderActions() {
  const a = $('#actions');
  const jid = currentJoint(state);
  const held = state.held;
  const m = MATERIALS[selected];
  const stockOk = m && materialStock(state, selected) > 0;
  const need = jid ? JOINTS[jid].needs : null;
  const canCutSize = m && need ? !!m.sizes[need] : false;
  const canCut = !!jid && !!m && stockOk && canCutSize && !held;
  const settled = state.phase === 'settled';
  const allPatched = !jid;

  a.innerHTML = `<h3>用料操作</h3>
    <div class="held-note">${
      held
        ? `手上：<b>${esc(MATERIALS[held.material].label)}</b>（${held.size === 'wide' ? '宽片' : '窄条'}），可上杆或弃片。`
        : `手上暂无片。先选料，用灯下估或剪片试拉，再裁片上杆。`
    }${state.placed && Object.keys(state.placed).length ? '<br><span style="color:var(--muted)">已上杆的关节环可直接点，单独试弯一次。</span>' : ''}</div>
    <button class="btn btn-secondary" id="op-estimate" ${!m || !m.full || !stockOk || !isWhole(state, selected) ? 'disabled' : ''}>
      灯下估整张 <small>看纹路 · 不耗料</small></button>
    <button class="btn btn-secondary" id="op-trial" ${!m || m.full || !stockOk ? 'disabled' : ''}>
      剪一细条试拉 <small>耗 1 片边角</small></button>
    <button class="btn btn-primary" id="op-cut" ${!canCut ? 'disabled' : ''}>
      裁片 <small>${jid ? (need === 'wide' ? '耗 2 单位' : '耗 1 单位') : ''}</small></button>
    <button class="btn btn-primary" id="op-mount" ${!held || !jid ? 'disabled' : ''}>
      上杆 <small>${jid ? esc(JOINTS[jid].label) : ''}</small></button>
    <button class="btn btn-danger" id="op-discard" ${!held ? 'disabled' : ''}>
      弃片 <small>整片作废，计入损耗</small></button>
    <button class="btn btn-secondary" id="op-bend" ${allPatched || settled || bendAnimating ? '' : 'disabled'}>
      反复弯折 <small>灯后验开合</small></button>
    <button class="btn btn-primary" id="op-settle" ${settled ? 'disabled' : ''}>
      结算交活 <small>出用料账</small></button>`;

  if (!canCut && jid && m && stockOk && !canCutSize && state.held) {
    // feedback only when the user clearly tried to cut an unusable size
    /* handled by the disabled button; no toast during render */
  }

  const bind = (id, fn) => {
    const b = a.querySelector(id);
    if (b) b.addEventListener('click', fn);
  };
  bind('#op-estimate', () => {
    const r = estimateByShadow(state, selected);
    if (r.error) toast(errMsg(r.error));
    else toast('灯下看过，不耗一寸料。');
    renderAll();
  });
  bind('#op-trial', () => {
    const r = trialPull(state, selected);
    if (r.error) toast(errMsg(r.error));
    else toast(`试拉：${r.probe.label}`);
    renderAll();
  });
  bind('#op-cut', () => {
    const r = cut(state, selected);
    if (r.error) toast(errMsg(r.error));
    else toast(`裁下一${r.patch.size === 'wide' ? '整片宽料' : '细条'}。`);
    renderAll();
  });
  bind('#op-mount', () => {
    const before = currentJoint(state);
    const r = mount(state);
    if (r.error) toast(errMsg(r.error));
    else toast(r.seam === 'clean' ? '上杆顺贴，接缝齐整。' : '纹路相拧，接缝泛开水纹。');
    renderAll();
    if (r.seam === 'rippled' && before) pulseJoint(before);
  });
  bind('#op-discard', () => {
    const r = discardHeld(state);
    if (r.error) toast(errMsg(r.error));
    else toast('弃片入损耗账。');
    renderAll();
  });
  bind('#op-bend', () => {
    if (allPatched) {
      const res = bendCheckAll(state);
      const bad = res.filter((x) => !x.ok);
      toast(bad.length ? `有 ${bad.length} 处指节弯折过头。` : '各关节都还开合自如。');
    } else {
      toast('还有关节没上杆，先补完再整体弯腰。');
    }
    renderAll();
  });
  bind('#op-settle', () => {
    if (currentJoint(state)) {
      toast('还有关节未补，不能交活。');
      return;
    }
    if (!state.bendChecked) {
      // Bend check is mandatory before settling: the lamp-screen test.
      const res = bendCheckAll(state);
      const bad = res.filter((x) => !x.ok);
      toast(bad.length ? `交活前弯折：${bad.length} 处撑不住。` : '交活前弯折：指节都还开合。');
    }
    const out = settle(state);
    store.write(DELIVERY_KEY, {
      at: Date.now(),
      client: out.client,
      ledger: out,
      used: usedMaterials(state),
      demands: state.opening.demands.slice(),
      seed: state.opening.seed,
    });
    renderAll();
    toast(out.pass ? '结算：这活能交。' : '结算：这活过不了验看。');
  });
}

function pulseJoint(jid) {
  if (!jid) return;
  const g = document.querySelector(`.diagram-joint[data-joint="${jid}"]`);
  if (g) {
    g.classList.add('failing');
    setTimeout(() => g.classList.remove('failing'), 900);
  }
}
const errMsg = (code) => ({
  'unknown-material': '没有这种料。',
  'out-of-stock': '这种料用完了。',
  'not-a-whole-sheet': '只有整张皮能灯下估。',
  'not-a-sliver': '整张皮不能当试片拉，请用边角料。',
  'already-cut': '这张皮已经裁开了。',
  'holding-already': '手上已有一片，先上杆或弃片。',
  'cannot-cut-that-width': '这种料裁不出该关节要的宽窄。',
  'not-enough-material': '料不够裁这一片。',
  'sliver-too-short': '边角细条太短，铺不满整片衣袖。',
  'nothing-held': '手上没有片。',
  'not-current-joint': '只能上到当前待补的关节。',
  'too-narrow': '这关节要整片宽料，窄条铺不满。',
  'too-wide': '这是细指关节，宽片会吃掉邻指的料。',
  'unpatched': '该关节还没上杆。',
  'no-joint': '没有待补关节了。',
}[code] || code);

let toastOnceKey = '';
function toast_once(msg) {
  if (toastOnceKey === msg) return;
  toastOnceKey = msg;
  setTimeout(() => (toastOnceKey = ''), 3000);
}

function renderStatus() {
  const pad = $('#joint-status');
  pad.innerHTML = Object.values(JOINTS).map((j) => {
    const vs = jointVisualState(j.id);
    const cls = { current: 'current', patched: 'patched', rippled: 'rippled', failing: 'failing', due: '', idle: '' }[vs];
    const rec = state.placed[j.id];
    let tag = '';
    if (rec) tag = rec.seam === 'rippled' ? ' · 水纹' : ` · 弯 ${rec.worn}/${rec.life ? rec.life.capacity : '—'}`;
    return `<span class="joint-pill ${cls}" data-j="${j.id}">${esc(j.label)}${tag}</span>`;
  }).join('');
  pad.querySelectorAll('.joint-pill').forEach((el) => {
    el.addEventListener('click', () => onJointClick(el.dataset.j));
  });
}

// ---------------------------------------------------------------- ledger
function renderLedger() {
  const box = $('#ledger');
  const out = state.settled || (state.phase === 'settled' ? ledger(state) : null);
  if (!out) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.hidden = false;
  const failLabels = out.fails.map((f) => `${JOINTS[f.joint].label}（${f.kind === 'seam' ? '接缝泛水纹' : '弯折过量'}）`);
  const un = out.unpatched.map((j) => JOINTS[j].label);
  const usedRows = usedMaterials(state).map((u) => `<tr>
      <td>${esc(u.jointLabel)}</td>
      <td>${esc(u.label)}</td>
      <td>${u.size === 'wide' ? '宽片' : '窄条'}</td>
      <td>${u.discarded ? '<span class="tag bad">弃片</span>' : u.seam === 'clean' ? '<span class="tag clean">齐整</span>' : '<span class="tag bad">泛水纹</span>'}</td>
      <td>${u.wasted}</td>
    </tr>`).join('');
  box.innerHTML = `
    <h2>用料结算 <span class="${out.pass ? 'verdict-pass' : 'verdict-fail'}">${out.pass ? '· 能交活' : '· 过不了'}</span></h2>
    <div class="hint">委托方「${esc(out.clientLabel)}」：容损 ${out.tolerancePct}%，弯折按 ×${CLIENTS[out.client].bendMargin} 计。</div>
    <div class="grid">
      <div class="cell"><small>原料损耗</small><b>${out.lossPct}%</b><small>上限 ${out.tolerancePct}%</small></div>
      <div class="cell"><small>用去单位</small><b>${out.spent}</b><small>共 ${out.totalUnits}</small></div>
      <div class="cell"><small>真正上身</small><b>${out.effective}</b><small>含毛边</small></div>
      <div class="cell"><small>整料留存</small><b>${out.keptWhole.length}</b><small>${out.keptWhole.map((id) => MATERIALS[id].short).join('、') || '无'}</small></div>
      <div class="cell"><small>灯后弯折</small><b>${out.bendRuns}</b><small>次</small></div>
    </div>
    ${failLabels.length ? `<div class="fail-list">过不了：${failLabels.map(esc).join('、')}</div>` : ''}
    ${un.length ? `<div class="fail-list">未补：${un.map(esc).join('、')}</div>` : ''}
    <table>
      <thead><tr><th>关节</th><th>用料</th><th>宽窄</th><th>接缝</th><th>损耗</th></tr></thead>
      <tbody>${usedRows}</tbody>
    </table>`;
}

// ---------------------------------------------------------------- modals
function openModal(title, bodyHtml, onMount) {
  const modal = $('#modal');
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = bodyHtml;
  modal.hidden = false;
  if (onMount) onMount($('#modal-body'));
}
function closeModal() {
  $('#modal').hidden = true;
  $('#modal-body').innerHTML = '';
}

function openOpeningEditor() {
  const current = JSON.stringify(opening, null, 2);
  const html = `
    <div class="hint">这是「开场」的可编辑样本。改动后「保存为样本」会存在本机，重开与验看都以它为准；「恢复出厂」回到内置开场。</div>
    <textarea id="opening-json" spellcheck="false">${esc(current)}</textarea>
    <div class="modal-actions">
      <button class="btn btn-primary" id="save-opening">保存为样本</button>
      <button class="btn btn-secondary" id="reset-opening">恢复出厂开场</button>
      <button class="btn btn-secondary" id="download-opening">下载 JSON</button>
    </div>`;
  openModal('开场样本 · 可编辑', html, (body) => {
    body.querySelector('#save-opening').addEventListener('click', () => {
      try {
        const parsed = JSON.parse(body.querySelector('#opening-json').value);
        const o = normaliseOpening(parsed);
        store.write(OPENING_KEY, o);
        opening = o;
        restart(o);
        closeModal();
        toast('开场样本已保存，下一次重开就用它。');
      } catch (e) {
        toast('JSON 格式不对：' + e.message);
      }
    });
    body.querySelector('#reset-opening').addEventListener('click', () => {
      store.write(OPENING_KEY, defaultOpening());
      body.querySelector('#opening-json').value = JSON.stringify(defaultOpening(), null, 2);
      toast('已恢复出厂开场（尚未重开）。');
    });
    body.querySelector('#download-opening').addEventListener('click', () => {
      try {
        const parsed = JSON.parse(body.querySelector('#opening-json').value);
        const blob = new Blob([JSON.stringify(normaliseOpening(parsed), null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'shadow-patch-opening.json';
        a.click();
        URL.revokeObjectURL(a.href);
      } catch (e) {
        toast('JSON 格式不对：' + e.message);
      }
    });
  });
}

function openVerifier() {
  const seed = Math.floor(Math.random() * 1e9);
  const shuffled = shuffledOpening(opening, seed);
  const html = `
    <div class="hint">验看人重开这间用料台：同一份开场，但关节的<strong>出现先后被打乱</strong>。请从这里走完全程，结算会记下本次顺序与种子，便于复核。</div>
    <div class="cell" style="margin:10px 0"><small>本次顺序</small><b style="font-size:14px">${shuffled.demands
      .map((j) => esc(JOINTS[j].label))
      .join(' → ')}</b><small>种子 ${seed}</small></div>
    <div class="modal-actions"><button class="btn btn-primary" id="start-verify">以此顺序走全程</button></div>`;
  openModal('验看人入口', html, (body) => {
    body.querySelector('#start-verify').addEventListener('click', () => {
      mode = 'verify';
      verifyInfo = { seed, order: shuffled.demands.slice() };
      restart(shuffled);
      closeModal();
      toast(`验看模式：顺序已打乱（种子 ${seed}）。`);
    });
  });
}

function openReview() {
  const delivery = store.read(DELIVERY_KEY, null);
  const currentUsed = usedMaterials(state);
  const lastHtml = delivery
    ? `<div class="hint">上一件交活 · ${new Date(delivery.at).toLocaleString('zh-CN')} · 委托方「${
        esc(CLIENTS[delivery.client] ? CLIENTS[delivery.client].label : delivery.client)
      }」${delivery.seed ? ` · 种子 ${delivery.seed}` : ''}</div>
      <div class="grid">
        <div class="cell"><small>原料损耗</small><b>${delivery.ledger.lossPct}%</b></div>
        <div class="cell"><small>整料留存</small><b>${(delivery.ledger.keptWhole || []).length}</b></div>
        <div class="cell"><small>结算</small><b style="font-size:16px" class="${delivery.ledger.pass ? 'verdict-pass' : 'verdict-fail'}">${delivery.ledger.pass ? '能交' : '过不了'}</b></div>
      </div>
      ${renderUsedTable(delivery.used)}`
    : `<div class="hint">还没有交过活。先在用料台上走完一件并「结算交活」，这里就会留底。</div>`;
  const nowHtml = currentUsed.length
    ? `<div class="hint" style="margin-top:16px">本台当前已用材料（未结算也算）</div>${renderUsedTable(currentUsed)}`
    : '';
  openModal('交付回看 · 用过哪份材料', `${lastHtml}${nowHtml}`);
}

function renderUsedTable(rows) {
  return `<table><thead><tr><th>关节</th><th>用料</th><th>纹路</th><th>宽窄</th><th>接缝</th><th>损耗</th></tr></thead><tbody>${
    rows.map((u) => `<tr>
      <td>${esc(u.jointLabel)}</td>
      <td>${esc(u.label)}</td>
      <td>${u.grain === 'up' ? '顺纹' : '逆纹'}</td>
      <td>${u.size === 'wide' ? '宽片' : '窄条'}</td>
      <td>${u.discarded ? '<span class="tag bad">弃片</span>' : u.seam === 'clean' ? '<span class="tag clean">齐整</span>' : '<span class="tag bad">泛水纹</span>'}</td>
      <td>${u.wasted}</td>
    </tr>`).join('')
  }</tbody></table>`;
}

// ---------------------------------------------------------------- mode banner
function renderModeBadge() {
  const bar = $('.topbar-actions');
  let badge = document.querySelector('#mode-badge');
  if (mode === 'verify') {
    if (!badge) {
      badge = document.createElement('span');
      badge.id = 'mode-badge';
      badge.className = 'verify-badge';
      bar.prepend(badge);
    }
    badge.textContent = `验看中 · 种子 ${verifyInfo ? verifyInfo.seed : '—'}`;
  } else if (badge) {
    badge.remove();
  }
}

// ---------------------------------------------------------------- orchestration
function restart(o = opening) {
  opening = normaliseOpening(o);
  state = createState(opening);
  selected = pickDefaultMaterial(state);
  toastOnceKey = '';
  renderAll();
}

function renderAll() {
  renderDiagram();
  renderStatus();
  renderTask();
  renderClient();
  renderStock();
  renderProbe();
  renderActions();
  renderLedger();
  renderModeBadge();
}

// ---------------------------------------------------------------- wiring
$('#btn-reset').addEventListener('click', () => {
  if (mode === 'verify' && verifyInfo) {
    restart(shuffledOpening(opening, verifyInfo.seed));
    toast('验看：同一乱序重走一遍。');
  } else {
    restart(opening);
    toast('重开用料台。');
  }
});
$('#btn-opening').addEventListener('click', openOpeningEditor);
$('#btn-verify').addEventListener('click', openVerifier);
$('#btn-review').addEventListener('click', openReview);
$('#modal-close').addEventListener('click', closeModal);
$('#modal').addEventListener('click', (e) => {
  if (e.target.id === 'modal') closeModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#modal').hidden) closeModal();
});

renderAll();

// Expose a small surface for automated UI checks.
window.__bench = {
  get state() {
    return state;
  },
  get mode() {
    return mode;
  },
  restart,
  loadOpening,
  settle,
  ledger,
  usedMaterials,
  tables: { JOINTS, MATERIALS, CLIENTS },
};
