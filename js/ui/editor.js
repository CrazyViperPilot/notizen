// Editor view: loads one note, connects the ink surface (js/ink/surface.js) with the local model
// (js/model.js) and keeps the pages in sync with changes from sync or other views. See PRD 6, ARCHITEKTUR 7.1/7.2.
//
// Pages whose strokes are not downloaded yet (strokes === null) show as blank with a hint. Strokes drawn on such a
// page are kept as a draft and merged with the server strokes once the page arrives (never overwrite server data).

import * as model from '../model.js';
import { api } from '../api.js';
import { createSurface } from '../ink/surface.js';
import { decodeStrokes, encodeStrokes } from '../ink/codec.js';
import { createToolbar } from './toolbar.js';
import { createRuler } from './ruler.js';
import { createGeodreieck } from './geodreieck.js';
import { createCompass } from './compass.js';
import { createLayersPanel } from './layers-panel.js';
import { createGuitarPanel } from './guitar-panel.js';
import { createRechnenPanel } from './rechnen-panel.js';
import { createMetronome } from './metronome.js';
import { parseTabText, layoutImport, firstFreeStaff } from '../ink/tab-import.js';
import { placeTitle } from '../ink/guitar.js';
import { boxOf, cleanTexts, liveTexts } from '../ink/texts.js';
import { h, toast, confirmDialog, dialog, menu, promptText } from './dom.js';
import { serializeLearn } from '../ink/leitner.js';
import { PEN_COLORS, PEN_COLOR_NAMES, HL_COLORS, HL_COLOR_NAMES } from '../config.js';

const PREFS_KEY = 'notizen:prefs';
const RELOAD_MS = 300;
const CLIP_KEY = 'notizen:clipboard';   // Lasso-Zwischenablage (über Notizen hinweg, nur dieses Gerät)
const CLIP_MAX = 2000000;

function readClip() {
  try {
    const v = JSON.parse(localStorage.getItem(CLIP_KEY));
    return v && v.v === 1 && Array.isArray(v.strokes) ? v : null;
  } catch { return null; }
}

/** Corrections (api correction_get) → Map pageId → strokes string (all reviewers, merged). */
function correctionsByPage(list) {
  const out = new Map();
  for (const c of list || []) {
    if (!c || typeof c.strokes !== 'string' || typeof c.page_id !== 'string') continue;
    const prev = out.get(c.page_id);
    out.set(c.page_id, prev ? encodeStrokes([...decodeStrokes(prev), ...decodeStrokes(c.strokes)]) : c.strokes);
  }
  return out;
}

function smoothingPref() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY));
    return p && ['direct', 'normal', 'strong'].includes(p.smoothing) ? p.smoothing : 'normal';
  } catch { return 'normal'; }
}

function fingerDrawPref() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY));
    return !!(p && p.fingerDraw);
  } catch { return false; }
}

/** true if the note is missing, deleted, or inside a deleted folder. */
async function isGone(n) {
  if (!n || n.deleted_at || n.purged) return true;
  let fid = n.folder_id;
  for (let i = 0; fid && i < 100; i++) {
    const f = await model.getFolder(fid);
    if (!f) break;            // unknown folder: treated as top level (like the library)
    if (f.deleted_at) return true;
    fid = f.parent_id;
  }
  return false;
}

function fileName(title) {
  const base = String(title || 'Notiz').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim().slice(0, 100) || 'Notiz';
  return base + '.pdf';
}

/** mountEditor(el, {noteId, pageId?}, ctx) → unmount. pageId: dort beginnen (Fundstelle der Suche). */
export async function mountEditor(el, { noteId, pageId = null }, ctx) {
  let note = await model.getNote(noteId);
  if (await isGone(note)) {
    toast('Diese Notiz ist nicht mehr vorhanden.', { type: 'error' });
    ctx.navigate('#/');
    return () => {};
  }

  // ───── layout ─────
  // The callbacks below only run on user action, so `surface` may be declared after the toolbar.
  el.classList.add('editor');
  const toolbar = createToolbar({
    onTool: (tool) => { surface.setTool(tool); syncGuitar(); },
    onUndo: () => surface.undo(),
    onRedo: () => surface.redo(),
    onBack: () => ctx.navigate(note && note.folder_id ? '#/f/' + note.folder_id : '#/'),
    onTitle: async (t) => {
      try { await model.renameNote(noteId, t); } catch (e) { console.error(e); toast('Umbenennen fehlgeschlagen', { type: 'error' }); }
    },
    onPageMenu: (action, value) => pageMenu(action, value),
    onAddPage: () => addPage(),
    onQuiz: () => (quizSide ? stopQuiz() : startQuiz('right')),
    onRuler: () => { ruler.toggle(); toolbar.setRuler(ruler.isVisible()); },
    onGeo: () => { geo.toggle(); toolbar.setGeo(geo.isVisible()); },
    onCompass: () => { compass.toggle(); toolbar.setCompass(compass.isVisible()); },
    onLayers: () => (layersPanel.isOpen() ? closeLayers() : openLayers()),
  });
  const holder = h('div', { className: 'ed-surface' });
  const hint = h('div', { className: 'ed-hint', role: 'status', hidden: true, text: 'Seite wird geladen…' });
  // Vocabulary quiz: covers one column of the vocab pages, tapping a row reveals it.
  let quizSide = null;
  const quizSwap = h('button', { type: 'button', className: 'btn', onclick: () => startQuiz(quizSide === 'right' ? 'left' : 'right') });
  const quizCount = h('span', { className: 'quiz-count', 'aria-live': 'polite' });
  const quizRound = h('span', { className: 'quiz-count quiz-round' });
  let roundRight = 0, roundWrong = 0;
  // Shown while a row is revealed: did she know it?
  const quizAnswer = h('div', { className: 'quiz-answer', hidden: true },
    h('button', { type: 'button', className: 'btn quiz-yes', text: '✓ Gewusst', onclick: () => answer(true) }),
    h('button', { type: 'button', className: 'btn quiz-no', text: '✗ Nicht gewusst', onclick: () => answer(false) }));
  const quizBar = h('div', { className: 'quiz-bar', role: 'toolbar', 'aria-label': 'Abfragen', hidden: true },
    h('span', { className: 'quiz-title', text: 'Abfragen' }),
    quizCount,
    quizRound,
    quizAnswer,
    h('button', { type: 'button', className: 'btn primary', text: 'Nächste', title: 'Zufällige Vokabel abfragen', onclick: () => quizNext() }),
    quizSwap,
    h('button', { type: 'button', className: 'btn', text: 'Alle aufdecken', onclick: () => { quizAnswer.hidden = true; surface.quizAll(true); } }),
    h('button', { type: 'button', className: 'btn', text: 'Alle zudecken', onclick: () => { quizAnswer.hidden = true; surface.quizAll(false); } }),
    h('button', { type: 'button', className: 'btn primary', text: 'Fertig', onclick: () => stopQuiz() }));
  const measureEl = h('div', { className: 'ed-measure', 'aria-live': 'off', hidden: true });
  // Seite aus einem Konflikt (auf zwei Geräten gleichzeitig geändert, der Server hat beide Fassungen behalten)
  const conflictText = h('span', {});
  const conflictLook = h('button', { type: 'button', className: 'btn', text: 'Ansehen', onclick: () => { const p = pages.find((x) => x.conflict); if (p) surface.scrollToPage(p.id); } });
  const conflictKeep = h('button', { type: 'button', className: 'btn', text: 'Beide behalten', onclick: () => solveConflict(false) });
  const conflictDrop = h('button', { type: 'button', className: 'btn', text: 'Diese löschen', onclick: () => solveConflict(true) });
  const conflictBar = h('div', { className: 'ed-conflict', role: 'status', hidden: true }, conflictText, conflictLook, conflictKeep, conflictDrop);
  el.replaceChildren(toolbar.el, h('div', { className: 'ed-body' }, holder, hint, conflictBar, quizBar, measureEl));

  // ───── Ebenen der aktuellen Seite (Panel rechts oben, surface.layerAction) ─────
  const layersPanel = createLayersPanel(el.querySelector('.ed-body'), {
    onSelect: (i) => { surface.setActiveLayer(i); refreshLayers(); },
    onAction: (action, i) => layerAction(action, i),
    onClose: () => closeLayers(),
  });

  function openLayers() {
    layersPanel.open();
    refreshLayers();
  }

  function closeLayers() {
    layersPanel.close();
    refreshLayers();
  }

  function refreshLayers() {
    const info = surface.layerInfo();
    toolbar.setLayers(layersPanel.isOpen(), info ? info.layers.length : 1);
    if (layersPanel.isOpen()) layersPanel.render(info, { loading: !!info && unloaded.has(info.pageId) });
  }

  async function layerAction(action, i) {
    const info = surface.layerInfo();
    if (!info || unloaded.has(info.pageId)) { toast('Die Seite wird noch geladen.'); return; }
    const l = info.layers[i];
    if (!l) return;
    if (action === 'add' && info.layers.length >= info.max) { toast(`Höchstens ${info.max} Ebenen pro Seite`); return; }
    if (action === 'rename') {
      const name = await promptText({ title: 'Ebene umbenennen', label: 'Name', value: l.name, okLabel: 'Speichern', maxLength: 40 });
      if (name === null || name === undefined || !name.trim()) return;
      surface.layerAction('rename', i, name);
    } else if (action === 'remove') {
      if (l.count > 0 && !(await confirmDialog({
        title: 'Ebene entfernen?',
        message: `„${l.name}“ mit allem, was darauf steht, entfernen? (Rückgängig mit ↶)`,
        okLabel: 'Entfernen', danger: true,
      }))) return;
      surface.layerAction('remove', i);
    } else {
      surface.layerAction(action, i);
    }
    refreshLayers();
  }

  // ───── lasso selection: action bar above the selection ─────
  const selBar = h('div', { className: 'sel-bar', role: 'toolbar', 'aria-label': 'Auswahl', hidden: true });
  el.querySelector('.ed-body').append(selBar);
  let selInfo = null;

  function renderSelBar(info) {
    selInfo = info;
    if (!info) { selBar.hidden = true; return; }
    selBar.replaceChildren(
      h('button', { type: 'button', className: 'btn', text: 'Farbe', onclick: () => pickSelColor() }),
      h('button', { type: 'button', className: 'btn', text: 'Duplizieren', onclick: () => surface.selectionAction('duplicate') }),
      h('button', { type: 'button', className: 'btn', text: 'Kopieren', onclick: () => copySel() }),
      h('button', { type: 'button', className: 'btn', text: 'Abdecken', title: 'Bereich zum Lernen abdecken', onclick: () => coverSel() }),
      h('button', { type: 'button', className: 'btn', text: 'Löschen', onclick: () => surface.selectionAction('delete') }));
    selBar.hidden = false;
    const r = info.rect;
    const bodyW = holder.clientWidth;
    selBar.style.left = Math.max(130, Math.min(bodyW - 130, r.x + r.w / 2)) + 'px';
    selBar.style.top = Math.max(56, r.y - 12) + 'px';
  }

  /** Lasso → „Farbe“: Palette, die 3 eigenen Slotfarben des Werkzeugs (Stift bzw. Textmarker) und ein echter Farbwähler. */
  async function pickSelColor() {
    if (!selInfo) return;
    const type = selInfo.hasPen ? 'p' : 'h';
    const list = type === 'p' ? PEN_COLORS : HL_COLORS;
    const names = type === 'p' ? PEN_COLOR_NAMES : HL_COLOR_NAMES;
    const slots = toolbar.getCustomColors(type === 'p' ? 'pen' : 'highlighter');
    const r = await dialog({
      title: type === 'p' ? 'Farbe der Auswahl' : 'Farbe der Markierung',
      body: (close) => {
        // Direkt antippbares <input type="color"> (unsichtbar über dem Regenbogen-Knopf); 'change' schließt mit der Farbe.
        const picker = h('input', {
          type: 'color', className: 'tb-color-input', value: slots[0] || '#0a8f8f', 'aria-label': 'Beliebige Farbe wählen',
          onchange: () => close(picker.value.toLowerCase()),
        });
        return h('div', { className: 'sel-colors' },
          list.map((c, i) => h('button', { type: 'button', className: 'sw', title: names[i], 'aria-label': names[i], style: { background: c }, onclick: () => close(i) })),
          h('label', { className: 'sw sw-any', title: 'Beliebige Farbe' }, picker),
          slots.length ? h('span', { className: 'sel-slots-label', text: 'Eigene Farben' }) : null,
          slots.map((c, i) => h('button', {
            type: 'button', className: 'sw', title: 'Eigene Farbe ' + (i + 1), 'aria-label': 'Eigene Farbe ' + (i + 1),
            style: { background: c }, onclick: () => close(c),
          })));
      },
      actions: [{ label: 'Abbrechen', value: null }],
    });
    if (r !== null && r !== undefined) surface.selectionAction('color', r, type);
  }

  function copySel(silent = false) {
    const clip = surface.copySelection();
    if (!clip) return false;
    try {
      const s = JSON.stringify(clip);
      if (s.length > CLIP_MAX) { toast('Auswahl zu groß zum Kopieren', { type: 'error' }); return false; }
      localStorage.setItem(CLIP_KEY, s);
    } catch { toast('Kopieren nicht möglich', { type: 'error' }); return false; }
    if (!silent) toast('Kopiert – „Einfügen“ im Seitenmenü oder Cmd/Strg+V', { ms: 1800 });
    refreshPageInfo();
    return true;
  }

  function pasteClip() {
    const clip = readClip();
    if (!clip) { toast('Nichts zum Einfügen'); return; }
    if (!surface.paste(clip)) toast('Einfügen nicht möglich', { type: 'error' });
  }

  /** Lasso-Auswahl → Abdeckung (Rechteck um die Auswahl, 2 mm Rand), gespeichert in meta.covers der Seite. */
  async function coverSel() {
    const b = surface.selectionBounds();
    if (!b) return;
    const p = pages.find((x) => x.id === b.pageId);
    if (!p) return;
    const pad = 20;
    const [x0, y0, x1, y1] = b.box;
    const covers = Array.isArray(model.pageMeta(p).covers) ? model.pageMeta(p).covers.slice(0, 199) : [];
    covers.push([Math.round(x0 - pad), Math.round(y0 - pad), Math.round(x1 - x0 + 2 * pad), Math.round(y1 - y0 + 2 * pad)]);
    try {
      await model.setPageMeta(p.id, { covers });
      surface.clearSelection();
      toast('Abgedeckt – mit „Abfragen“ lernen', { ms: 1800 });
    } catch (e) { console.error(e); toast('Abdecken fehlgeschlagen', { type: 'error' }); }
  }

  function onSelKey(ev) {
    const a0 = document.activeElement;
    const typing = a0 && (a0.tagName === 'INPUT' || a0.tagName === 'TEXTAREA' || a0.isContentEditable);
    if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && !typing && !document.querySelector('.nz-backdrop')) {
      const k = (ev.key || '').toLowerCase();
      if (k === 'c' && selInfo) { ev.preventDefault(); copySel(); return; }
      if (k === 'x' && selInfo) { ev.preventDefault(); if (copySel(true)) surface.selectionAction('delete'); return; }
      if (k === 'v' && readClip()) { ev.preventDefault(); pasteClip(); return; }
    }
    if (!selInfo || (ev.key !== 'Backspace' && ev.key !== 'Delete')) return;
    const a = document.activeElement;
    if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) return;
    ev.preventDefault();
    surface.selectionAction('delete');
  }

  function updateQuizCount() {
    if (!quizSide) return;
    const s = surface.quizStats();
    const boxes = s.filled ? ` · Fächer ${s.boxes.join('·')}` : '';
    quizCount.textContent = s.filled ? `gekonnt: ${s.known} von ${s.filled}${boxes}`
      : (s.areas ? `${s.areas} Abdeckung${s.areas === 1 ? '' : 'en'} – antippen zum Aufdecken` : 'noch keine Vokabeln');
    quizRound.textContent = roundRight + roundWrong ? `Runde: ${roundRight} ✓ · ${roundWrong} ✗` : '';
  }

  function answer(knew) {
    if (!surface.quizAnswer(knew)) return;
    if (knew) roundRight++; else roundWrong++;
    quizAnswer.hidden = true;
    updateQuizCount();
    quizNext();
  }

  function quizNext() {
    quizAnswer.hidden = true;
    if (!surface.quizNext()) {
      toast('Runde fertig – alle offenen Vokabeln wurden gefragt.', { type: 'ok' });
      surface.quizNext(); // starts the next round right away
    }
  }

  function startQuiz(side) {
    quizSide = side;
    roundRight = 0;
    roundWrong = 0;
    quizAnswer.hidden = true;
    surface.setQuiz({ side });
    updateQuizCount();
    quizSwap.textContent = side === 'right' ? 'Wörter abdecken' : 'Übersetzung abdecken';
    quizBar.hidden = false;
    toolbar.setQuiz(true, true);
  }

  function stopQuiz() {
    quizSide = null;
    surface.setQuiz(null);
    quizBar.hidden = true;
    toolbar.setQuiz(surface.hasQuiz(), false);
  }

  const surface = createSurface(holder, { fingerDraw: fingerDrawPref(), smoothing: smoothingPref(), getImage: (id) => model.getImage(id, { noteId }) });
  // Finger gestures: two/three-finger tap = undo/redo, long press on a stroke = take its color.
  surface.addEventListener('gesture', (e) => toast(e.detail.action === 'undo' ? '↶ Rückgängig' : '↷ Wiederholen', { ms: 900 }));
  surface.addEventListener('pickcolor', (e) => {
    const cur = toolbar.getTool();
    const kind = e.detail.type === 'h' ? 'highlighter' : e.detail.type === 'b' ? 'pencil' : 'pen';
    const ink = kind === 'pen' || kind === 'pencil';   // Stift und Bleistift: Breite behalten, wenn dieses Werkzeug schon aktiv war
    toolbar.setTool({ kind, color: e.detail.color, width: ink ? (cur.kind === kind ? cur.width : 1) : 0 });
    surface.setTool(toolbar.getTool());
    toast('Farbe übernommen', { ms: 1200 });
  });
  surface.addEventListener('selection', (e) => renderSelBar(e.detail));
  surface.addEventListener('quiz', (e) => { quizAnswer.hidden = !(quizSide && e.detail && e.detail.open && e.detail.row != null); });
  // Lernkartei: Lernstand der Seite speichern (meta.learn, synchronisiert)
  surface.addEventListener('learn', (e) => {
    const { pageId, learn } = e.detail;
    let obj = null;
    try { obj = JSON.parse(serializeLearn(learn)); } catch { obj = null; }
    if (obj) track(model.setPageMeta(pageId, { learn: obj }));
  });
  // Messanzeige beim Zeichnen am Lineal/Geodreieck/Zirkel und beim Drehen einer Auswahl
  surface.addEventListener('measure', (e) => {
    const d = e.detail;
    if (!d) { measureEl.hidden = true; return; }
    measureEl.textContent = d.text;
    measureEl.hidden = false;
    measureEl.style.transform = `translate(${Math.round(d.x + 18)}px, ${Math.round(d.y - 44)}px)`;
  });
  document.addEventListener('keydown', onSelKey);
  toolbar.setTitle(note.title);
  model.noteOpened(noteId);
  surface.setTool(toolbar.getTool());
  // Lineal: nur im Editor. Zustand (Lage, Winkel, an/aus) aus localStorage 'notizen:ruler'.
  const ruler = createRuler(holder, surface);
  toolbar.setRuler(ruler.isVisible());
  // Geodreieck: wie das Lineal, Zustand in 'notizen:geodreieck'.
  const geo = createGeodreieck(holder, surface);
  toolbar.setGeo(geo.isVisible());
  // Zirkel: Einstich und Radius, Zustand in 'notizen:zirkel'.
  const compass = createCompass(holder, surface);
  toolbar.setCompass(compass.isVisible());

  // ───── Gitarre: Tabs und Akkorde antippen (js/ui/guitar-panel.js), Mitspielen mit Auto-Scroll ─────
  const guitar = createGuitarPanel(el.querySelector('.ed-body'), {
    surface,
    getPage: (id) => {
      const p = pages.find((x) => x.id === id);
      return p && typeof p.strokes === 'string' ? { paper: p.paper, orient: p.orient, size: p.size || 'a4' } : null;
    },
    getColor: () => toolbar.getTool().color,
    getMeta: (id) => model.pageMeta(pages.find((x) => x.id === id)),
    setMeta: (id, patch) => track(model.setPageMeta(id, patch)),
    songPages: (id) => songPages(id),
    onPlay: () => startPlay(),
    onImport: (pageId, text) => importTabs(pageId, text),
    nextPage: (id) => { const i = pages.findIndex((x) => x.id === id); return i >= 0 && pages[i + 1] ? pages[i + 1].id : null; },
    addPageAfter: async (id) => {
      const p = pages.find((x) => x.id === id);
      if (!p) return null;
      await settle();
      const np = await model.addPage(noteId, id, { paper: 'tab', orient: p.orient, size: p.size || 'a4' });
      await reloadPages();
      refreshPageInfo();
      return np ? np.id : null;
    },
    removeEmptyPage: async (id) => {
      await settle();
      const p = await model.getPage(id);
      if (!p || pages.length <= 1 || (typeof p.strokes === 'string' && decodeStrokes(p.strokes).length)) return;
      await model.purge('page', id);   // war nur Überlauf, gehört nicht in den Papierkorb
      await reloadPages();
      refreshPageInfo();
    },
    toast,
  });

  /**
   * Gitarrentabs aus Text (js/ink/tab-import.js) auf die Seite setzen: Seite wird Tab-Papier, Noten ab dem ersten freien
   * System; was nicht passt, kommt auf neue Tab-Seiten dahinter. Rückgabe {error} bei unbrauchbarem Text.
   */
  async function importTabs(pageId, text) {
    const { title, events } = parseTabText(text);
    if (!events.some((e) => e.t === 'col' || e.t === 'chord')) return { error: 'Keine Tabs erkannt. Erwartet: 6 Tab-Zeilen (e|--0--|) oder jTab ($3 0 2, Am, X02210).' };
    await settle();
    const p = await model.getPage(pageId);
    if (!p || typeof p.strokes !== 'string') return { error: 'Die Seite wird noch geladen.' };
    const size = p.size || 'a4';
    if (p.paper !== 'tab') await model.setPaper(p.id, 'tab', p.orient, size);
    const tabPage = { paper: 'tab', orient: p.orient, size };
    const existing = decodeStrokes(p.strokes);
    const meta = model.pageMeta(p);
    const start = firstFreeStaff(tabPage, existing);
    const out = layoutImport(events, tabPage, { startStaff: Math.max(0, start), color: toolbar.getTool().color });
    if (start < 0) out.unshift({ strokes: [], texts: [] });   // Seite voll: alles auf neue Seiten
    const titled = (i) => (out.length > 1 && i > 0 ? `${title} (${i + 1})` : title);
    // Erste Seite: anhängen; Titel nur, wenn die Seite noch keinen hat
    const addTitle = (part, t, boxes) => {
      const r = t ? placeTitle(tabPage, t, { boxes }) : null;
      if (r) { part.strokes.unshift(...r.strokes); part.texts.push(r.text); }
      return r ? t : undefined;
    };
    const boxesOf = (part) => part.texts.map((e) => boxOf(part.strokes.filter((s) => e.n.includes(s.id))));
    const oldTexts = cleanTexts(meta.texts);
    const t0 = addTitle(out[0], meta.title ? '' : title, [...boxesOf(out[0]), ...liveTexts(oldTexts, existing).map((t) => t.box)]);
    if (out[0].strokes.length) {
      await model.saveStrokes(p.id, encodeStrokes([...existing, ...out[0].strokes]), undefined, { texts: [...oldTexts, ...out[0].texts], title: t0 });
    }
    let last = p.id;
    for (let i = 1; i < out.length; i++) {
      const np = await model.addPage(noteId, last, tabPage);
      const t = addTitle(out[i], title ? titled(i) : '', boxesOf(out[i]));
      await model.saveStrokes(np.id, encodeStrokes(out[i].strokes), undefined, { texts: out[i].texts });
      if (t) await model.setPageMeta(np.id, { title: t });   // ohne Lesezeichen: das hat nur die erste Seite
      last = np.id;
    }
    await reloadPages();
    surface.scrollToPage(p.id);
    refreshPageInfo();
    toast(out.length > 1 ? `Tabs importiert (${out.length} Seiten)` : 'Tabs importiert');
    return {};
  }

  /** Seiten desselben Lieds: vom letzten Blatt mit eigenem Titel bis vor das nächste („Titel (2)“ gehört noch dazu). */
  function songPages(id) {
    const titles = pages.map((p) => { const t = surface.pageTitle(p.id); return (t === undefined ? model.pageMeta(p).title : t) || ''; });
    const base = (t) => t.replace(/ \(\d+\)$/, '');
    let a = Math.max(0, pages.findIndex((p) => p.id === id));
    while (a > 0 && (!titles[a] || base(titles[a]) !== titles[a])) a--;
    let b = a + 1;
    while (b < pages.length && (!titles[b] || (titles[a] && base(titles[b]) === titles[a] && titles[b] !== titles[a]))) b++;
    return pages.slice(a, b).map((p) => p.id);
  }

  // ───── Rechnen: Aufgaben schriftlich lösen, Lösungsweg Schritt für Schritt (js/ui/rechnen-panel.js) ─────
  const rechnen = createRechnenPanel(el.querySelector('.ed-body'), {
    surface,
    getPage: (id) => {
      const p = pages.find((x) => x.id === id);
      return p && typeof p.strokes === 'string' ? { paper: p.paper, orient: p.orient, size: p.size || 'a4' } : null;
    },
    getColor: () => toolbar.getTool().color,
    getMeta: (id) => model.pageMeta(pages.find((x) => x.id === id)),
    setMeta: (id, patch) => track(model.setPageMeta(id, patch)),
    toast,
  });
  let playing = null;   // {raf, last, carry, paused}
  let wakeLock = null;
  let wantWake = false;
  const SPEEDS = [6, 9, 12, 16, 20, 25, 32, 40, 50, 65, 80];   // CSS px pro Sekunde
  let speedIdx = (() => { try { const v = JSON.parse(localStorage.getItem('notizen:mitspielen')); return Number.isInteger(v) && v >= 0 && v < SPEEDS.length ? v : 3; } catch { return 3; } })();
  const playToggle = h('button', { type: 'button', className: 'btn primary play-toggle', onclick: () => togglePause() });
  const playSpeed = h('span', { className: 'play-speed', 'aria-live': 'polite' });
  const metronome = createMetronome();
  const playBar = h('div', { className: 'play-bar', role: 'toolbar', 'aria-label': 'Mitspielen', hidden: true },
    playToggle,
    h('button', { type: 'button', className: 'btn', text: '−', title: 'Langsamer', 'aria-label': 'Langsamer', onclick: () => setSpeed(-1) }),
    playSpeed,
    h('button', { type: 'button', className: 'btn', text: '+', title: 'Schneller', 'aria-label': 'Schneller', onclick: () => setSpeed(1) }),
    h('button', { type: 'button', className: 'btn', text: '⤒', title: 'Zum Seitenanfang', 'aria-label': 'Zum Seitenanfang', onclick: () => surface.scrollToPage(surface.currentPageId()) }),
    metronome.button,
    h('button', { type: 'button', className: 'btn', text: 'Fertig', onclick: () => stopPlay() }),
    metronome.panel);
  el.querySelector('.ed-body').append(playBar);

  function syncGuitar() {
    // erst schließen, dann öffnen: beide Panels teilen sich die Cursor-Markierung der Seite
    const kind = toolbar.getTool().kind;
    if (kind !== 'music' || playing) guitar.close();
    if (kind !== 'calc' || playing) rechnen.close();
    if (kind === 'music' && !playing) guitar.open();
    if (kind === 'calc' && !playing) rechnen.open();
    setWake(!!playing || guitar.isOpen());
  }

  /** Bildschirm anlassen (Screen Wake Lock), solange gespielt wird oder das Gitarren-Panel offen ist. */
  async function setWake(on) {
    wantWake = on;
    if (!('wakeLock' in navigator)) return;
    try {
      if (on && !wakeLock && document.visibilityState === 'visible') {
        const lock = await navigator.wakeLock.request('screen');
        if (!wantWake || closed) { lock.release().catch(() => {}); return; }
        wakeLock = lock;
        lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
      } else if (!on && wakeLock) {
        const lock = wakeLock;
        wakeLock = null;
        await lock.release();
      }
    } catch { /* abgelehnt (Energiesparen) – dann eben ohne */ }
  }
  const onVisible = () => { if (document.visibilityState === 'visible' && wantWake) setWake(true); };
  document.addEventListener('visibilitychange', onVisible);

  function renderPlay() {
    playToggle.textContent = playing && playing.paused ? '▶ Weiter' : '⏸ Pause';
    playSpeed.textContent = `Tempo ${speedIdx + 1}`;
  }

  function setSpeed(d) {
    speedIdx = Math.max(0, Math.min(SPEEDS.length - 1, speedIdx + d));
    try { localStorage.setItem('notizen:mitspielen', JSON.stringify(speedIdx)); } catch { /* egal */ }
    renderPlay();
  }

  function tick(now) {
    if (!playing) return;
    if (!playing.paused) {
      const dt = Math.min(100, now - (playing.last || now));
      playing.carry += (SPEEDS[speedIdx] * dt) / 1000;
      const step = Math.floor(playing.carry);
      if (step >= 1) {
        playing.carry -= step;
        if (!surface.scrollBy(step)) { playing.paused = true; renderPlay(); toast('Ende erreicht', { ms: 1200 }); }
      }
    }
    playing.last = now;
    playing.raf = requestAnimationFrame(tick);
  }

  function startPlay() {
    if (playing) return;
    playing = { raf: 0, last: 0, carry: 0, paused: false };
    playBar.hidden = false;
    syncGuitar();
    renderPlay();
    playing.raf = requestAnimationFrame(tick);
  }

  function togglePause() {
    if (!playing) return;
    playing.paused = !playing.paused;
    renderPlay();
  }

  function stopPlay() {
    if (!playing) return;
    cancelAnimationFrame(playing.raf);
    playing = null;
    metronome.stop();
    playBar.hidden = true;
    syncGuitar();
  }

  // ───── state ─────
  let pages = [];                       // model rows in page order
  let known = new Set();                // ids of pages in `pages`
  let unloaded = new Set();             // ids whose strokes are not downloaded yet
  const saves = new Set();              // running saveStrokes calls
  let closed = false;
  let leaving = false;
  let reloadTimer = 0;
  let reloadSeq = 0;
  let corrections = new Map();          // pageId → strokes of reviewers (Abgabe/Korrektur), read only
  let showCorrections = true;

  // ───── surface → model ─────
  surface.addEventListener('strokes', (e) => {
    const { pageId, strokes, layers, texts, title } = e.detail;
    if (unloaded.has(pageId)) { track(model.saveDraft(pageId, strokes, texts)); return; }
    track(model.saveStrokes(pageId, strokes, layers, { texts, title }));
  });

  surface.addEventListener('pagechange', () => { refreshPageInfo(); refreshLayers(); });
  surface.addEventListener('layers', (e) => {
    refreshLayers();
    if (e.detail && e.detail.shown) toast(`„${e.detail.shown}“ wieder eingeblendet`, { ms: 1600 });
  });
  surface.addEventListener('history', () => refreshLayers());
  surface.addEventListener('strokes', () => updateQuizCount()); // ticks while quizzing update the counter
  surface.addEventListener('history', (e) => toolbar.setHistory(e.detail.canUndo, e.detail.canRedo));

  function track(promise) {
    const p = promise.catch((err) => { console.error(err); toast('Speichern fehlgeschlagen', { type: 'error' }); });
    saves.add(p);
    p.then(() => saves.delete(p));
    return p;
  }

  /** Emits pending strokes now and waits until all saves are written (before changing pages in the model). */
  async function settle() {
    surface.flush();
    await Promise.all([...saves]);
  }

  // ───── model → view ─────
  function currentPage() {
    const id = surface.currentPageId();
    return pages.find((p) => p.id === id) || null;
  }

  function refreshPageInfo() {
    if (quizSide && !surface.hasQuiz()) stopQuiz();
    else toolbar.setQuiz(surface.hasQuiz(), !!quizSide);
    const id = surface.currentPageId();
    const i = pages.findIndex((p) => p.id === id);
    const p = i < 0 ? null : pages[i];
    showConflict(p);
    const meta = p ? model.pageMeta(p) : {};
    toolbar.setPageInfo(i < 0 ? 0 : i + 1, pages.length, !p ? null : {
      paper: p.paper, orient: p.orient, size: p.size || 'a4',
      label: meta.label || '', hasBookmarks: pages.some((x) => model.pageMeta(x).label),
      hasCovers: Array.isArray(meta.covers) && meta.covers.length > 0, canPaste: !!readClip(),
      hasCorrections: corrections.has(p.id), showCorrections,
    });
  }

  function showConflict(cur) {
    const n = pages.findIndex((x) => x.conflict);
    const here = !!(cur && cur.conflict);
    conflictBar.hidden = n < 0;
    if (n < 0) return;
    conflictText.textContent = here
      ? 'Auf zwei Geräten gleichzeitig geändert. Diese Seite ist die andere Fassung, bitte mit der vorigen vergleichen.'
      : `Seite ${n + 1}: auf zwei Geräten gleichzeitig geändert, bitte vergleichen.`;
    conflictLook.hidden = here;
    conflictKeep.hidden = conflictDrop.hidden = !here;
  }

  async function solveConflict(drop) {
    const p = currentPage();
    if (!p || !p.conflict) return;
    try {
      await settle();
      if (drop) await model.deletePage(p.id); else await model.keepConflict(p.id);
      await reloadPages();
      if (drop) toast('Seite liegt 30 Tage im Papierkorb.');
    } catch (e) { console.error(e); toast('Aktion fehlgeschlagen', { type: 'error' }); }
  }

  /** Korrekturen anderer (Abgabe) laden; offline oder Fehler → keine. */
  async function loadCorrections() {
    try {
      const r = await api.get('correction_get', { note: noteId });
      corrections = correctionsByPage(r.corrections);
    } catch { corrections = new Map(); }
    if (!closed) scheduleReload();
  }

  async function reloadPages(initial = false) {
    const seq = ++reloadSeq;
    let list = await model.listPages(noteId);
    if (closed || seq !== reloadSeq) return;

    // Pages that just arrived: the model merges what was drawn on them meanwhile (flush first, so drafts are complete).
    const arrived = list.filter((p) => typeof p.strokes === 'string' && unloaded.has(p.id));
    if (arrived.length) {
      await settle();
      for (const p of arrived) await model.applyDraft(p.id);
      list = await model.listPages(noteId);
      if (closed || seq !== reloadSeq) return;
    }
    const draft = new Map();
    for (const p of list) if (typeof p.strokes !== 'string') draft.set(p.id, await model.getDraft(p.id));
    if (closed || seq !== reloadSeq) return;

    pages = list;
    known = new Set(list.map((p) => p.id));
    unloaded = new Set(list.filter((p) => typeof p.strokes !== 'string').map((p) => p.id));
    const view = list.map((p) => ({
      id: p.id,
      paper: p.paper,
      orient: p.orient,
      size: p.size || 'a4',
      bg: p.bg || null,
      strokes: typeof p.strokes === 'string' ? p.strokes : (draft.get(p.id) || { strokes: '[]' }).strokes,
      over: showCorrections ? corrections.get(p.id) || '' : '',
      covers: model.pageMeta(p).covers || [],
      learn: model.pageMeta(p).learn || null,
      layers: model.pageMeta(p).layers || null,
      texts: (draft.get(p.id) || {}).texts || model.pageMeta(p).texts || null,
    }));
    // keepView: the surface keeps unsaved local changes itself.
    surface.setPages(view, { keepView: !initial });
    hint.hidden = unloaded.size === 0;
    refreshPageInfo();
    refreshLayers();
    guitar.refresh();
    rechnen.refresh();
  }

  function scheduleReload() {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => { reloadPages().catch((e) => console.error(e)); }, RELOAD_MS);
  }

  function leaveGone() {
    if (leaving || closed) return;
    leaving = true;
    toast('Diese Notiz wurde gelöscht.', { type: 'error' });
    ctx.navigate('#/');
  }

  async function onModelChange(c) {
    if (closed || leaving) return;
    try {
      if (c.kind === 'note' || c.kind === 'folder') {
        if (c.kind === 'note' && c.id !== noteId) return;
        const n = await model.getNote(noteId);
        if (closed) return;
        if (await isGone(n)) return leaveGone();
        note = n;
        toolbar.setTitle(n.title);
        return;
      }
      if (c.kind === 'page') {
        if (known.has(c.id)) return scheduleReload();
        const p = await model.getPage(c.id);
        if (p && p.note_id === noteId) scheduleReload();
      }
    } catch (e) {
      console.error(e);
    }
  }
  model.on('change', onModelChange);

  // ───── page actions ─────
  async function addPage() {
    try {
      await settle();
      const cur = currentPage();
      const page = await model.addPage(noteId, cur ? cur.id : null, {
        paper: cur ? cur.paper : 'lined',
        orient: cur ? cur.orient : 'p',
        size: cur && cur.size ? cur.size : 'a4',
      });
      await reloadPages();
      surface.scrollToPage(page.id);
      refreshPageInfo();
    } catch (e) {
      console.error(e);
      toast('Seite konnte nicht hinzugefügt werden', { type: 'error' });
    }
  }

  async function pageMenu(action, value) {
    if (action === 'pdf') return exportPdf();
    if (action === 'present') return present();
    if (action === 'play') return startPlay();
    if (action === 'paste') return pasteClip();
    if (action === 'cover') return insertCover();
    if (action === 'bookmarks') return showBookmarks();
    if (action === 'corrections') { showCorrections = !showCorrections; return reloadPages(); }
    if (action === 'overview') return openOverview();
    if (action === 'import') return importFiles();
    const cur = currentPage();
    if (!cur) return;
    try {
      if (action === 'duplicate') {
        if (typeof cur.strokes !== 'string') { toast('Die Seite wird noch geladen.'); return; }
        await settle();
        const copy = await model.duplicatePage(cur.id);
        await reloadPages();
        if (copy) surface.scrollToPage(copy.id);
        return;
      }
      if (action === 'paper' || action === 'orient' || action === 'size') {
        if (typeof cur.strokes !== 'string') { toast('Die Seite wird noch geladen.'); return; }
        const paper = action === 'paper' ? value : cur.paper;
        const orient = action === 'orient' ? value : cur.orient;
        const size = action === 'size' ? value : (cur.size || 'a4');
        if (paper === cur.paper && orient === cur.orient && size === (cur.size || 'a4')) return;
        await settle();
        // Format ändern: Inhalt mitskalieren? (nur wenn die Seite beschrieben ist)
        let scale = false;
        const fresh = await model.getPage(cur.id);
        if (action === 'size' && fresh && typeof fresh.strokes === 'string' && fresh.strokes !== '[]') {
          const r = await dialog({
            title: 'Format ändern',
            body: h('p', { text: 'Soll der Inhalt an das neue Format angepasst werden?' }),
            actions: [{ label: 'Abbrechen', value: null }, { label: 'Unverändert', value: 'keep' }, { label: 'Mitskalieren', value: 'scale', primary: true }],
          });
          if (!r) return;
          scale = r === 'scale';
        }
        await model.setPaper(cur.id, paper, orient, size, { scale });
        await reloadPages();
        return;
      }
      if (action === 'delete') return await deletePage(cur);
      if (action === 'bookmark') {
        const label = await promptText({ title: 'Lesezeichen', label: 'Name (leer = entfernen)', value: model.pageMeta(cur).label || '',
          okLabel: 'Speichern', maxLength: 80, allowEmpty: true });
        if (label === null || label === undefined) return;
        await model.setPageMeta(cur.id, { label: label.trim() || null });
        return;
      }
      if (action === 'uncover') {
        if (!(await confirmDialog({ title: 'Abdeckungen entfernen?', message: 'Alle Abdeckungen dieser Seite werden entfernt. Die Schrift bleibt.', okLabel: 'Entfernen' }))) return;
        await model.setPageMeta(cur.id, { covers: null });
        return;
      }
      if (action === 'clearCorrections') {
        if (!(await confirmDialog({ title: 'Korrekturen entfernen?', message: 'Die Korrekturen auf dieser Seite werden für alle gelöscht.', okLabel: 'Entfernen', danger: true }))) return;
        await api.post('correction_clear', { note: noteId, page: cur.id });
        corrections.delete(cur.id);
        return reloadPages();
      }
    } catch (e) {
      console.error(e);
      toast('Aktion fehlgeschlagen', { type: 'error' });
    }
  }

  async function openOverview() {
    let mod;
    try { mod = await import('./pages.js'); } catch (e) { console.warn(e); toast('Die Seitenübersicht konnte nicht geladen werden. Bitte Verbindung prüfen.', { type: 'error' }); return; }
    await settle();
    await mod.openPageOverview({
      model, noteId, currentPageId: surface.currentPageId(),
      getImage: (id) => model.getImage(id, { noteId }),
      onJump: (pageId) => surface.scrollToPage(pageId),
    });
    await reloadPages();
    refreshPageInfo();
  }

  // Loaded ahead: iPad Safari opens the file picker only directly inside the tap, so no await before pickAndImport.
  let importer = null;
  import('../import/importer.js').then((m) => { importer = m; }, (e) => console.warn(e));

  async function importFiles() {
    if (!importer) { toast('Import wird geladen – bitte gleich nochmal.'); return; }
    const picking = importer.pickAndImport({ model, noteId, afterPageId: surface.currentPageId() });
    await settle();
    try {
      const added = await picking;
      if (!added || !added.length) return;
      await reloadPages();
      surface.scrollToPage(added[0].id);
      toast(added.length === 1 ? '1 Seite eingefügt' : `${added.length} Seiten eingefügt`, { type: 'ok' });
    } catch (e) {
      console.error(e);
      toast(e.message || 'Import fehlgeschlagen', { type: 'error' });
    }
  }

  /** Blatt löschen (mit Nachfrage). Ist es das einzige Blatt, wird vorher ein leeres Ersatzblatt angelegt. */
  async function deletePage(cur) {
    const last = pages.length <= 1;
    const ok = await confirmDialog({
      title: 'Blatt löschen?',
      message: last
        ? 'Das Blatt liegt danach 30 Tage im Papierkorb. Es ist das einzige Blatt dieser Notiz und wird durch ein leeres ersetzt.'
        : 'Das Blatt liegt danach 30 Tage im Papierkorb und lässt sich dort wiederherstellen.',
      okLabel: 'Löschen',
      danger: true,
    });
    if (!ok) return;
    await settle();
    const idx = Math.max(0, pages.findIndex((p) => p.id === cur.id));
    // Eine Notiz braucht mindestens ein Blatt: erst das leere Ersatzblatt (gleiches Papier/Format), dann das alte löschen.
    const rows = await model.listPages(noteId);
    if (rows.length === 1 && rows[0].id === cur.id) {
      await model.addPage(noteId, cur.id, { paper: cur.paper, orient: cur.orient, size: cur.size || 'a4' });
    }
    await model.deletePage(cur.id);
    await reloadPages();
    const next = pages[Math.min(idx, pages.length - 1)];
    if (next) surface.scrollToPage(next.id);
    refreshPageInfo();
  }

  /** Präsentationsmodus: eine Seite auf einmal, Laserpointer (js/ui/present.js). */
  async function present() {
    try {
      await settle();
      const [{ openPresentation }, list] = await Promise.all([import('./present.js'), model.listPages(noteId)]);
      const id = surface.currentPageId();
      const rows = list.map((p) => ({ ...p, strokes: typeof p.strokes === 'string' ? p.strokes : '[]' }));
      await openPresentation({ title: note.title, pages: rows, getImage: (a) => model.getImage(a, { noteId }), startIndex: Math.max(0, rows.findIndex((p) => p.id === id)) });
    } catch (e) {
      console.error(e);
      toast('Präsentation nicht möglich', { type: 'error' });
    }
  }

  /** Titelblatt aus einer Vorlage als neue erste Seite (Bild als Hintergrund, darauf schreibbar). */
  async function insertCover() {
    try {
      await settle();
      const [exp, cov] = await Promise.all([import('./export-dialog.js'), import('../export/cover.js')]);
      const list = await model.listPages(noteId);
      const first = list[0] || null;
      const size = first && first.size ? first.size : 'a4';
      const orient = first && first.orient === 'l' ? 'l' : 'p';
      const n = await model.getNote(noteId);
      const r = await exp.openCoverDialog({ title: n.title, size, orient });
      if (!r) return;
      const cover = cov.buildCover(r.template, r.fields, { size, orient });
      const img = await cov.renderCoverImage(cover, { dpi: size === 'a3' ? 150 : 200 });
      const page = await model.addCoverPage(noteId, { blob: img.blob, w: img.w, h: img.h, size, orient });
      await reloadPages();
      surface.scrollToPage(page.id);
    } catch (e) {
      console.error(e);
      toast('Titelblatt konnte nicht eingefügt werden', { type: 'error' });
    }
  }

  /** Sprungliste der Lesezeichen (meta.label). */
  async function showBookmarks() {
    const marks = await model.listBookmarks(noteId);
    if (!marks.length) { toast('Noch keine Lesezeichen'); return; }
    const anchor = toolbar.el.querySelector('[aria-label="Seitenmenü"]') || toolbar.el;
    menu(anchor, marks.map((m) => ({ label: `${m.label} · S. ${m.index + 1}`, icon: '🔖', onSelect: () => surface.scrollToPage(m.page.id) })));
  }

  async function exportPdf() {
    let pdf, save, exp;
    try {
      [pdf, save, exp] = await Promise.all([import('../export/pdf.js'), import('../export/save.js'), import('./export-dialog.js')]);
    } catch (e) {
      console.warn(e);
      toast('Der PDF-Export konnte nicht geladen werden. Bitte Verbindung prüfen.', { type: 'error' });
      return;
    }
    try {
      await settle();
      const list = await model.listPages(noteId);
      if (list.some((p) => typeof p.strokes !== 'string')) {
        toast('Bitte warten, bis alle Seiten geladen sind.');
        return;
      }
      const n = await model.getNote(noteId);
      const opts = await exp.askPdfOptions(n.title, list[0] || null);   // Titelblatt, PDF/A
      if (!opts) return;
      // Hintergrundbilder: lokal, sonst vom Server; nicht ladbar → Seite ohne Bild
      const getAssetBytes = async (id) => {
        const a = await model.getAsset(id);
        if (a) return new Uint8Array(await a.blob.arrayBuffer());
        try {
          const b = await api.blob('asset_get', { id, note: noteId });
          return new Uint8Array(await b.arrayBuffer());
        } catch {
          return null;
        }
      };
      // Lesezeichen aus meta.label, sichtbare Korrekturen anderer obenauf
      const rows = list.map((p) => ({ ...p, label: model.pageMeta(p).label || '', over: showCorrections ? corrections.get(p.id) || '' : '' }));
      let numberImage = null;
      if (opts.pageNumbers) {
        const cov = await import('../export/cover.js');
        numberImage = (text) => cov.pageNumberImage(text);
      }
      const blob = await pdf.notePdf(n, rows, {
        getAssetBytes, cover: opts.cover, pdfa: opts.pdfa, outline: opts.outline !== false, numberImage,
      });
      await save.saveFile(blob, fileName(n.title));
    } catch (e) {
      console.error(e);
      toast('PDF-Export fehlgeschlagen', { type: 'error' });
    }
  }

  // ───── start ─────
  try {
    await reloadPages(true);
    if (pageId && known.has(pageId)) surface.scrollToPage(pageId);
    syncGuitar();
    loadCorrections();
  } catch (e) {
    console.error(e);
    model.off('change', onModelChange);
    document.removeEventListener('keydown', onSelKey);
    ruler.destroy();
    geo.destroy();
    compass.destroy();
    layersPanel.destroy();
    stopPlay();
    setWake(false);
    document.removeEventListener('visibilitychange', onVisible);
    guitar.destroy();
    rechnen.destroy();
    toolbar.destroy();
    surface.destroy();
    el.replaceChildren(h('div', { style: { padding: '24px' } },
      h('h2', { text: 'Die Notiz konnte nicht geöffnet werden.' }),
      h('button', { className: 'btn', text: 'Zur Übersicht', onclick: () => ctx.navigate('#/') })));
    return () => {};
  }

  return function unmount() {
    if (closed) return;
    surface.flush();                 // last strokes go to the model
    closed = true;
    clearTimeout(reloadTimer);
    model.off('change', onModelChange);
    document.removeEventListener('keydown', onSelKey);
    ruler.destroy();
    geo.destroy();
    compass.destroy();
    layersPanel.destroy();
    stopPlay();
    setWake(false);
    document.removeEventListener('visibilitychange', onVisible);
    guitar.destroy();
    rechnen.destroy();
    toolbar.destroy();
    surface.destroy();
    el.replaceChildren();
    return Promise.all([...saves]);  // fertig, wenn alles gespeichert ist
  };
}
