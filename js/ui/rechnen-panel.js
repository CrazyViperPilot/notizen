// Schriftlich rechnen im Editor (Werkzeug „Rechnen“): Panel unten mit Tastenfeld. Aufgabe eintippen (oder würfeln),
// auf die Seite tippen, „Aufs Blatt“ schreibt die Aufgabe ins Kästchen-Raster – darunter rechnet man selbst mit dem Stift.
// „Lösungsweg“ zeigt die Lösung Schritt für Schritt (Weiter ▶ bis zum Ende); „Lösung aufs Blatt“ schreibt sie in Grün
// genau unter die Aufgabe. Rechenkern: js/ink/rechnen.js. Für Finger auf dem Handy gemacht (Tasten ≥ 40 px).
//
// Jede Aufgabe auf dem Blatt (auch aus der Vorlage) steht in meta.rechnen der Seite: [{x, y, t: Text, d: 'rest'|'komma'}].
// Antippen einer Aufgabe wählt sie aus (Eingabefeld, Markierung) – „Lösungsweg“ löst dann genau diese.
//
// createRechnenPanel(parent, {surface, getPage(pageId) → {paper, orient, size} | null, getColor(), toast,
//   getMeta(pageId) → meta der Seite, setMeta(pageId, patch)})
//   → {el, open(), close(), isOpen(), refresh(), destroy()}

import { h } from './dom.js';
import { pageDims, PAPER_STYLE } from '../config.js';
import { parseTask, solve, layoutStrokes, randomTask, OP_NAMES } from '../ink/rechnen.js';
import { vorlageAufgaben } from '../ink/rechnen-vorlage.js';
import { setPageTransform, drawInk } from '../ink/render.js';

const PREFS_KEY = 'notizen:rechnen';
const CELL = 50;                       // ein Kästchen = 5 mm
const SOLUTION_COLOR = '#1e8e3e';      // Lösung auf dem Blatt
const VIEW = { task: '#202124', done: '#1f5fbf', now: '#d93025' };
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', ',', '+', '−', '·', ':'];

function readPrefs() {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY));
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}

/** Raster-Anfang auf Rechenkästchen/kariert (Linien bei (w % 50)/2) und erlaubter Bereich für die linke Kante. */
export function gridFrame(page) {
  const { w, h } = pageDims(page.size, page.orient);
  const ox = (w % CELL) / 2, oy = (h % CELL) / 2;
  const margin = page.paper === 'math' ? 150 : 100;
  const minX = ox + Math.ceil((margin - ox) / CELL) * CELL;
  const maxX = ox + Math.floor((w - margin - ox) / CELL) * CELL;
  return { w, h, ox, oy, minX, maxX, minY: oy + CELL * 2, maxY: oy + Math.floor((h - 100 - oy) / CELL) * CELL };
}

/** Getippte Stelle → linke obere Ecke im Raster, so dass cols × rows Kästchen auf die Seite passen. */
export function snapOrigin(page, x, y, cols = 4, rows = 2) {
  const f = gridFrame(page);
  let gx = f.ox + Math.floor((x - f.ox) / CELL) * CELL;
  let gy = f.oy + Math.floor((y - f.oy) / CELL) * CELL;
  gx = Math.max(f.minX, Math.min(gx, f.maxX - cols * CELL));
  gy = Math.max(f.minY, Math.min(gy, f.maxY - rows * CELL));
  return { x: Math.max(f.minX, gx), y: Math.max(f.minY, gy) };
}

/** Aufgabe aus meta.rechnen an der Stelle (x, y): Rahmen der Aufgabenzeile(n) mit einem halben Kästchen Spiel. */
export function taskAt(list, x, y) {
  if (!Array.isArray(list)) return null;
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    const task = e && typeof e.t === 'string' ? parseTask(e.t) : null;
    if (!task || task.error) continue;
    const sol = solve(task, { divMode: e.d === 'komma' ? 'komma' : 'rest' });
    const rows = 1 + Math.max(0, ...sol.items.filter((it) => it.step === 0).map((it) => it.r));
    if (x >= e.x - CELL / 2 && x <= e.x + sol.cols * CELL + CELL / 2 && y >= e.y - CELL && y <= e.y + rows * CELL + CELL / 2) {
      return { x: e.x, y: e.y, text: task.text, divMode: e.d === 'komma' ? 'komma' : 'rest', sol };
    }
  }
  return null;
}

export function createRechnenPanel(parent, { surface, getPage, getColor, toast = () => {}, getMeta = () => ({}), setMeta = () => {} }) {
  const saved = readPrefs();
  const st = {
    level: saved.level === 6 ? 6 : 5,
    divMode: saved.divMode === 'komma' ? 'komma' : 'rest',
    collapsed: !!saved.collapsed,
  };
  let cur = null;        // {pageId, page, x, y} – getippte Stelle (Seiteneinheiten)
  let placed = null;     // {pageId, x, y, sol, text, divMode} – zuletzt aufs Blatt geschriebene Aufgabe
  let openFlag = false;
  let view = null;       // {sol, step, text}

  const persist = () => {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify({ level: st.level, divMode: st.divMode, collapsed: st.collapsed })); } catch { /* voll/privat */ }
  };

  // ───── Aufgabe ─────
  function currentTask(quiet = false) {
    const task = parseTask(input.value);
    if (task.error) { if (!quiet) toast(task.error); return null; }
    return task;
  }
  const solveTask = (task) => solve(task, { divMode: st.divMode });

  // ───── Cursor ─────
  function markerSize() {
    const task = currentTask(true);
    const sol = task ? solveTask(task) : null;
    return sol ? { cols: sol.cols, rows: sol.rows } : { cols: 4, rows: 2 };
  }

  function showMarker(scroll = false) {
    if (!openFlag || !cur) { surface.setMarker(null); renderInfo(); return; }
    const { cols, rows } = markerSize();
    const o = snapOrigin(cur.page, cur.x, cur.y, cols, rows);
    const rect = [o.x, o.y, cols * CELL, Math.min(rows, 3) * CELL];
    surface.setMarker({ pageId: cur.pageId, rect });
    if (scroll) surface.ensureVisible(cur.pageId, rect, (el.offsetHeight || 0) + 24);
    renderInfo();
  }

  function ensureCursor() {
    if (cur && getPage(cur.pageId)) return true;
    const pageId = surface.currentPageId();
    const page = pageId ? getPage(pageId) : null;
    if (!page) return false;
    const f = gridFrame(page);
    cur = { pageId, page, x: f.minX, y: f.minY + CELL * 2 };
    return true;
  }

  // Aufgaben je Seite (meta.rechnen); lokal zwischengespeichert, bis die Seite neu geladen wird
  const taskCache = new Map();
  function tasksOf(pageId) {
    if (!taskCache.has(pageId)) {
      const m = getMeta(pageId) || {};
      let list = Array.isArray(m.rechnen) ? m.rechnen.slice() : null;
      // Vorlage aus Version 24 (ohne meta.rechnen): Aufgaben nach dem Seitentitel
      if (!list && (getPage(pageId) || {}).paper === 'math' && typeof m.title === 'string') list = (vorlageAufgaben(m.title) || []).slice();
      taskCache.set(pageId, list || []);
    }
    return taskCache.get(pageId);
  }
  function rememberTask(pageId, x, y, text, divMode) {
    const list = tasksOf(pageId).filter((e) => !(e.x === x && e.y === y));
    list.push({ x, y, t: text, d: divMode });
    while (list.length > 80) list.shift();
    taskCache.set(pageId, list);
    setMeta(pageId, { rechnen: list });
  }

  function onTap(e) {
    if (!openFlag) return;
    const { pageId, x, y } = e.detail;
    const page = getPage(pageId) || e.detail.page;
    if (!page) return;
    const hit = taskAt(tasksOf(pageId), x, y);
    if (hit) {
      // Aufgabe angetippt: auswählen, Cursor für die nächste Aufgabe unter ihren Lösungsplatz
      placed = { pageId, x: hit.x, y: hit.y, sol: hit.sol, text: hit.text, divMode: hit.divMode };
      input.value = hit.text;
      if (st.divMode !== hit.divMode) { st.divMode = hit.divMode; persist(); render(); }
      cur = { pageId, page, x: hit.x, y: hit.y + (hit.sol.rows + 2) * CELL };
      surface.setMarker({ pageId, rect: [hit.x, hit.y, hit.sol.cols * CELL, Math.min(hit.sol.rows, 3) * CELL] });
      renderInfo(`Aufgabe ${hit.text} gewählt – „Lösungsweg“ zeigt, wie es geht`);
      return;
    }
    cur = { pageId, page, x, y };
    showMarker();
  }
  surface.addEventListener('tap', onTap);

  /** Aufgabe (Schritt 0) an den Cursor schreiben; der Cursor rückt unter den Platz für die Lösung. */
  function putTask() {
    const task = currentTask();
    if (!task || !ensureCursor()) return;
    const sol = solveTask(task);
    const o = snapOrigin(cur.page, cur.x, cur.y, sol.cols, sol.rows);
    const strokes = layoutStrokes(sol, { x0: o.x, y0: o.y, cell: CELL, upto: 0, colorOf: () => getColor() });
    if (surface.changeStrokes(cur.pageId, null, strokes) === null) { toast('Hier kann nichts geschrieben werden.'); return; }
    placed = { pageId: cur.pageId, x: o.x, y: o.y, sol, text: task.text, divMode: st.divMode };
    rememberTask(cur.pageId, o.x, o.y, task.text, st.divMode);
    cur = { ...cur, x: o.x, y: o.y + (sol.rows + 2) * CELL };
    showMarker(true);
    renderInfo(`„${task.text}“ steht auf dem Blatt – rechne darunter. Hilfe: Lösungsweg`);
  }

  /** Lösungsweg zur getippten Aufgabe, sonst zur zuletzt aufs Blatt geschriebenen. */
  function openSolution() {
    let task = input.value.trim() ? currentTask() : null;
    if (input.value.trim() && !task) return;
    let sol;
    if (task) sol = solveTask(task);
    else if (placed) { sol = placed.sol; task = { text: placed.text }; }
    else { toast('Zuerst eine Aufgabe eintippen.'); input.focus(); return; }
    view = { sol, step: 0, text: task.text, divMode: task.op ? st.divMode : placed.divMode };
    viewTitle.textContent = `Lösungsweg: ${task.text}`;
    viewEl.hidden = false;
    renderView();
    nextBtn.focus();
  }

  function closeSolution() {
    view = null;
    viewEl.hidden = true;
  }

  /** Ganze Lösung grün aufs Blatt: unter die dort stehende Aufgabe oder (neu) an den Cursor. */
  function solutionToPage() {
    if (!view) return;
    const { sol } = view;
    // dieselbe Aufgabe steht schon auf dem Blatt → nur die Lösung darunter ergänzen
    const p = placed && placed.text === view.text && placed.divMode === view.divMode && getPage(placed.pageId) ? placed : null;
    let pageId, x, y, from = 1;
    if (p) ({ pageId, x, y } = p);
    else {
      if (!ensureCursor()) return;
      const o = snapOrigin(cur.page, cur.x, cur.y, sol.cols, sol.rows);
      ({ pageId } = cur); ({ x, y } = o);
      from = 0;
    }
    const color = getColor();
    const strokes = layoutStrokes(sol, { x0: x, y0: y, cell: CELL, from, colorOf: (k) => (k === 0 ? color : SOLUTION_COLOR) });
    if (surface.changeStrokes(pageId, null, strokes) === null) { toast('Hier kann nichts geschrieben werden.'); return; }
    if (!p) {
      rememberTask(pageId, x, y, view.text, view.divMode);
      placed = { pageId, x, y, sol, text: view.text, divMode: view.divMode };
      cur = { ...cur, x, y: y + (sol.rows + 2) * CELL };
    }
    else if (cur && cur.pageId === pageId) cur = { ...cur, x, y: Math.max(cur.y, y + (sol.rows + 2) * CELL) };
    closeSolution();
    surface.ensureVisible(pageId, [x, y, sol.cols * CELL, sol.rows * CELL], (el.offsetHeight || 0) + 24);
    showMarker();
  }

  // ───── Lösungsweg-Ansicht ─────
  const canvas = h('canvas', { className: 'rp-canvas', 'aria-hidden': 'true' });
  const viewTitle = h('div', { className: 'rp-vtitle' });
  const stepNo = h('div', { className: 'rp-stepno' });
  const stepText = h('p', { className: 'rp-steptext', 'aria-live': 'polite' });
  const prevBtn = h('button', { type: 'button', className: 'btn', text: '◀ Zurück', onclick: () => go(-1) });
  const nextBtn = h('button', { type: 'button', className: 'btn primary rp-next', text: 'Weiter ▶', onclick: () => go(1) });
  const allBtn = h('button', { type: 'button', className: 'btn', text: 'Alles', title: 'Gleich die ganze Lösung zeigen', onclick: () => go(Infinity) });
  const toPageBtn = h('button', { type: 'button', className: 'btn', text: 'Lösung aufs Blatt', title: 'Die ganze Lösung grün aufs Blatt schreiben', onclick: () => solutionToPage() });
  const viewEl = h('div', { className: 'rp-view', role: 'dialog', 'aria-label': 'Lösungsweg', hidden: true },
    h('div', { className: 'rp-vhead' }, viewTitle,
      h('button', { type: 'button', className: 'gp-key gp-small', text: '✕', title: 'Schließen', 'aria-label': 'Lösungsweg schließen', onclick: () => closeSolution() })),
    h('div', { className: 'rp-scroll' }, canvas),
    stepNo, stepText,
    h('div', { className: 'rp-vbtns' }, prevBtn, nextBtn, allBtn, toPageBtn));
  viewEl.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'Enter' && e.target === viewEl) { e.preventDefault(); go(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); }
    else if (e.key === 'Escape') { e.preventDefault(); closeSolution(); }
  });

  function go(d) {
    if (!view) return;
    const n = view.sol.steps.length;
    view.step = d === Infinity ? n - 1 : Math.max(0, Math.min(n - 1, view.step + d));
    renderView();
  }

  function renderView() {
    if (!view) return;
    const { sol, step } = view;
    const n = sol.steps.length;
    stepNo.textContent = step === 0 ? 'Die Aufgabe' : `Schritt ${step} von ${n - 1}`;
    stepText.textContent = sol.steps[step];
    prevBtn.disabled = step === 0;
    nextBtn.disabled = step === n - 1;
    nextBtn.textContent = step === n - 1 ? 'Fertig ✓' : 'Weiter ▶';
    // Raster mit einem Kästchen Rand; Größe nach verfügbarer Breite (Handy: schmal)
    const avail = Math.max(200, (viewEl.clientWidth || window.innerWidth) - 24);
    const px = Math.max(18, Math.min(34, Math.floor(avail / (sol.cols + 2))));
    const dpr = window.devicePixelRatio || 1;
    const W = (sol.cols + 2) * px, H = (sol.rows + 1.4) * px;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = PAPER_STYLE.lineColor || '#c9d3e0';
    ctx.lineWidth = Math.max(1, dpr * 0.6);
    ctx.beginPath();
    for (let c = 0; c <= sol.cols + 2; c++) { const x = Math.round(c * px * dpr) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); }
    for (let r = 0; r <= sol.rows + 2; r++) { const y = Math.round(r * px * dpr) + 0.5; ctx.moveTo(0, y); ctx.lineTo(canvas.width, y); }
    ctx.stroke();
    const scale = (px / CELL) * dpr;
    setPageTransform(ctx, scale);
    const strokes = layoutStrokes(sol, {
      x0: CELL, y0: CELL * 0.4, cell: CELL, upto: step,
      colorOf: (k) => (k === step && step > 0 ? VIEW.now : k === 0 ? VIEW.task : VIEW.done),
    });
    for (const s of strokes) drawInk(ctx, s);
  }

  // ───── Panel ─────
  const input = h('input', {
    type: 'text', className: 'gp-input rp-input', inputMode: 'none', autocomplete: 'off', spellcheck: false, maxLength: 80,
    placeholder: 'Aufgabe, z. B. 756 : 4', 'aria-label': 'Aufgabe',
    oninput: () => { showMarker(); },
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); putTask(); } },
  });
  // Auf dem Handy keine Bildschirmtastatur (inputmode=none) – getippt wird mit dem Tastenfeld; mit echter Tastatur geht beides.
  input.setAttribute('inputmode', 'none');
  const press = (k) => {
    if (k === '⌫') input.value = input.value.slice(0, -1).replace(/\s+$/, '');
    else if (k === 'C') input.value = '';
    else if ('+−·:'.includes(k)) input.value = input.value.replace(/\s+$/, '') + ` ${k} `;
    else input.value += k;
    showMarker();
  };
  const key = (k, extra = {}) => h('button', { type: 'button', className: 'gp-key rp-key', text: k, onclick: () => press(k), ...extra });
  const dice = (op) => h('button', {
    type: 'button', className: 'gp-key gp-wide rp-dice', text: `🎲 ${op}`, title: `Zufällige Aufgabe: ${OP_NAMES[op]}`,
    onclick: () => { input.value = randomTask(op, st.level); showMarker(); },
  });
  const levelBtns = {
    5: h('button', { type: 'button', className: 'gp-seg', text: 'Klasse 5', title: 'Würfelt Aufgaben mit ganzen Zahlen', onclick: () => setLevel(5) }),
    6: h('button', { type: 'button', className: 'gp-seg', text: 'Klasse 6', title: 'Würfelt Aufgaben mit Kommazahlen', onclick: () => setLevel(6) }),
  };
  const divBtn = h('button', { type: 'button', className: 'gp-key gp-small', onclick: () => { st.divMode = st.divMode === 'rest' ? 'komma' : 'rest'; persist(); render(); showMarker(); } });
  const info = h('span', { className: 'gp-info', 'aria-live': 'polite' });
  const collapseBtn = h('button', {
    type: 'button', className: 'gp-key gp-small', title: 'Ein-/ausklappen', 'aria-label': 'Tasten ein- oder ausklappen',
    onclick: () => { st.collapsed = !st.collapsed; persist(); render(); },
  });
  const head = h('div', { className: 'gp-head' }, h('div', { className: 'gp-segs', role: 'tablist' }, levelBtns[5], levelBtns[6]), info, divBtn, collapseBtn);
  const putBtn = h('button', { type: 'button', className: 'btn primary gp-put', text: 'Aufs Blatt', title: 'Aufgabe an die markierte Stelle schreiben', onclick: () => putTask() });
  const solBtn = h('button', { type: 'button', className: 'btn gp-put rp-sol', text: 'Lösungsweg', title: 'Die Lösung Schritt für Schritt zeigen', onclick: () => openSolution() });
  const body = h('div', { className: 'gp-body' },
    h('div', { className: 'gp-row' }, input, putBtn, solBtn),
    h('div', { className: 'gp-grid rp-keys' }, KEYS.map((k) => key(k, '+−·:'.includes(k) ? { className: 'gp-key rp-key rp-op' } : {})),
      key('⌫', { className: 'gp-key rp-key gp-del', title: 'Letztes Zeichen löschen' })),
    h('div', { className: 'gp-row rp-dicerow' }, dice('+'), dice('−'), dice('·'), dice(':'),
      key('C', { className: 'gp-key gp-wide gp-erase', title: 'Eingabe leeren' })));
  const el = h('div', { className: 'gp rp', role: 'toolbar', 'aria-label': 'Rechnen', hidden: true }, head, body);
  parent.append(el, viewEl);

  function setLevel(l) {
    st.level = l;
    persist();
    render();
  }

  function renderInfo(msg) {
    if (msg) { info.textContent = msg; return; }
    info.textContent = cur ? 'Stelle gewählt – Aufgabe eintippen' : 'Auf die Seite tippen, wo die Aufgabe hin soll';
  }

  const pressed = (b, on) => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); };
  function render() {
    for (const [k, b] of Object.entries(levelBtns)) pressed(b, st.level === +k);
    divBtn.textContent = st.divMode === 'rest' ? ': mit Rest' : ': mit Komma';
    divBtn.title = st.divMode === 'rest' ? 'Teilen ganzer Zahlen endet mit Rest (umschalten: mit Komma weiterrechnen)' : 'Teilen rechnet mit Komma weiter, bis es aufgeht (umschalten: mit Rest)';
    body.hidden = st.collapsed;
    collapseBtn.textContent = st.collapsed ? '⌃' : '⌄';
    el.classList.toggle('collapsed', st.collapsed);
    renderInfo();
  }
  render();

  return {
    el,
    open() {
      if (openFlag) return;
      openFlag = true;
      el.hidden = false;
      render();
      showMarker();
    },
    close() {
      if (!openFlag) return;
      openFlag = false;
      el.hidden = true;
      closeSolution();
      surface.setMarker(null);
    },
    isOpen: () => openFlag,
    refresh() {
      if (placed && !getPage(placed.pageId)) placed = null;
      for (const id of [...taskCache.keys()]) if (!getPage(id)) taskCache.delete(id);
      if (!cur) return;
      const page = getPage(cur.pageId);
      if (!page) { cur = null; showMarker(); return; }
      cur = { ...cur, page };
      showMarker();
    },
    destroy() {
      surface.removeEventListener('tap', onTap);
      el.remove();
      viewEl.remove();
    },
  };
}
