// Gitarre im Editor (Werkzeug „Gitarre“): Panel unten mit drei Reitern. Auf die Seite tippen setzt den Cursor (blaue
// Markierung), die Tasten setzen am Cursor und rücken weiter. Gesetzt werden gewöhnliche Striche (js/ink/guitar.js).
//   Tabs    – Bundzahlen 0–15, Zeichen (x h p / \ ~ b), Taktstrich, Lücke, ⇥ Lücke einfügen / ⇤ schließen (ab Cursor alles eine Spalte nach rechts bzw. links); Saite wählen (e B G D A E), Spalte ← →,
//             weiter nach rechts (Melodie) oder nach unten (Akkord in Tabs)
//   Akkorde – Akkordbild (auf dem Akkord-Papier ins nächste Kästchen) oder nur der Name (z. B. über dem Tab-System)
//   Text    – Abschnittsnamen (Intro, Strophe 1 … rasten links über dem System ein), Capo und freier Text in Druckschrift.
//             Antippen wählt einen gesetzten Text als Ganzes: im Eingabefeld ändern, am Rahmen ziehen, löschen (ink/texts.js)
// ⌫ ist dasselbe wie ↶ in der Leiste (ein gemeinsamer Verlauf) und stellt dabei den Cursor zurück. „Löschen“ entfernt die Note am Cursor (auf
// eine vorhandene Note tippen, dann Löschen); eine neue Zahl auf einer belegten Stelle ersetzt die alte. „Titel…“ bzw.
// Antippen der Titelzeile schreibt den Titel des Blatts (Tab- und Akkord-Papier). Für Finger auf dem Handy gemacht (Pixel 8a):
// Tasten 44 px, Ziehen auf der Seite scrollt weiterhin, nur ein kurzes Antippen setzt den Cursor.
//
// „Import…“ fügt eingefügten Text (ASCII-Tabs oder jTab, js/ink/tab-import.js) als Noten ein: onImport(pageId, text).
//
// createGuitarPanel(parent, {surface, getPage(pageId) → {paper, orient, size} | null, getColor() → Farbe, onPlay(), toast, onImport})
//   getMeta(pageId) → meta der Seite, setMeta(pageId, patch); songPages(pageId) → Seiten desselben Lieds (für „Strophe n“)
//   → {el, open(), close(), isOpen(), refresh(), destroy()}

import { h, promptText, dialog, menu } from './dom.js';
import {
  CHORDS, STRING_NAMES, tabCursorAt, chordCursorAt, cursorRect, cursorPoint, placeTabKey, placeChord, placeText, tabLayout, chordLayout,
  titleZone, placeTitle, inTitleZone, cursorHit, gapShift, gapClose, sectionRowAt, sectionPoint, placeSection, placeCapo, textAtPoint,
} from '../ink/guitar.js';
import { boxOf, findSame, overlaps, textAt, TEXTS_JSON_MAX, TEXT_MAX } from '../ink/texts.js';
import { missingGlyphs } from '../ink/glyphs.js';

const PREFS_KEY = 'notizen:gitarre';
const FRETS = Array.from({ length: 16 }, (_, i) => String(i));
const SYMS = [['x', 'gedämpft'], ['h', 'Hammer-on'], ['p', 'Pull-off'], ['/', 'Slide hoch'], ['\\', 'Slide runter'], ['b', 'Bending'], ['~', 'Vibrato']];

const SECTIONS = ['Intro', 'Strophe', 'Refrain', 'Bridge', 'Solo', 'Outro'];
const TEXT_MODES = { section: 'Abschnitt', small: 'Frei klein', big: 'Frei groß' };
const FREE_CAP = { small: 34, big: 60, section: 44 };   // section: nur auf Papier ohne Systeme

function readPrefs() {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY));
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}

export function createGuitarPanel(parent, { surface, getPage, getColor, getMeta = () => ({}), setMeta = () => {}, songPages = (id) => [id], onPlay = () => {}, toast = () => {}, onImport = null, nextPage = () => null, addPageAfter = async () => null, removeEmptyPage = async () => {} }) {
  const saved = readPrefs();
  const st = {
    tab: ['tab', 'chord', 'text'].includes(saved.tab) ? saved.tab : 'tab',
    advance: saved.advance === 'down' ? 'down' : 'right',
    chordMode: saved.chordMode === 'name' ? 'name' : 'diagram',
    textMode: TEXT_MODES[saved.textMode] ? saved.textMode : 'section',
    collapsed: !!saved.collapsed,
  };
  let cur = null;          // {pageId, page, c}
  let sel = null;          // gewählter Text {pageId, id}
  let openFlag = false;

  const persist = () => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ tab: st.tab, advance: st.advance, chordMode: st.chordMode, textMode: st.textMode, collapsed: st.collapsed }));
    } catch { /* voll/privat */ }
  };

  // ───── Cursor ─────
  const markMode = () => (st.tab === 'tab' ? 'tab' : st.tab === 'text' ? 'text' : st.chordMode);

  function showMarker(scroll = false) {
    if (!openFlag || !(cur || sel)) { surface.setMarker(null); return; }
    const t = selected();
    if (t) {
      const [x0, y0, x1, y1] = t.box;
      const rect = [x0 - 12, y0 - 12, x1 - x0 + 24, y1 - y0 + 24];
      surface.setMarker({ pageId: sel.pageId, rect, drag: t.ids });
      if (scroll) surface.ensureVisible(sel.pageId, rect, (el.offsetHeight || 0) + 24);
      renderInfo();
      return;
    }
    if (!cur) { surface.setMarker(null); return; }
    const rect = cursorRect(cur.page, cur.c, { mode: markMode() });
    surface.setMarker({ pageId: cur.pageId, rect });
    if (scroll) surface.ensureVisible(cur.pageId, rect, (el.offsetHeight || 0) + 24);
    renderInfo();
  }

  function cursorFor(page, x, y) {
    if (st.tab === 'tab') return tabCursorAt(page, x, y);
    if (st.tab === 'chord') return chordCursorAt(page, x, y, st.chordMode);
    const row = st.textMode === 'section' ? sectionRowAt(page, y) : -1;
    return row >= 0 ? { kind: 'section', row } : { kind: 'free', x: Math.round(x), y: Math.round(y) };
  }

  /** Cursor nach Reiterwechsel an derselben Stelle neu bestimmen. */
  function recompute() {
    if (!cur) return;
    const pt = cursorPoint(cur.page, cur.c);
    cur = { ...cur, c: cursorFor(cur.page, pt.x, pt.y) };
  }

  /** Ohne Antippen: Anfang der aktuellen Seite. */
  function ensureCursor() {
    if (cur && getPage(cur.pageId)) return true;
    const pageId = surface.currentPageId();
    const page = pageId ? getPage(pageId) : null;
    if (!page) return false;
    let x = 250, y = 300;
    if (page.paper === 'tab') { const L = tabLayout(page.orient, page.size); x = L.x1 + L.step; y = L.staves[0] || 300; }
    cur = { pageId, page, c: cursorFor(page, x, y) };
    return true;
  }

  // ───── Gesetzte Texte (surface.pageTexts) ─────
  /** Der gewählte Text oder null (z. B. inzwischen radiert). */
  function selected() {
    return sel ? surface.pageTexts(sel.pageId).find((t) => t.id === sel.id) || null : null;
  }

  function select(pageId, t) {
    sel = t ? { pageId, id: t.id } : null;
    textInput.value = t ? t.text : '';
    render();
    showMarker();
  }

  /** Text unter dem Finger. Im Reiter Text mit Trefferfläche ab 44 px, sonst nur genau darauf (die Saiten gehen vor). */
  function hitText(pageId, page, x, y) {
    let list = surface.pageTexts(pageId);
    if (st.tab === 'text') return textAt(list, x, y, Math.max(8, 22 / surface.viewScale() - 17));
    if (st.tab === 'chord') list = list.filter((t) => t.kind !== 'c');
    if (st.tab === 'tab' && page.paper === 'tab' && tabLayout(page.orient, page.size).staves.some((top) => y >= top - 16 && y <= top + 216)) return null;
    return textAt(list, x, y);
  }

  function onTap(e) {
    if (!openFlag) return;
    const { pageId, x, y } = e.detail;
    const page = getPage(pageId) || e.detail.page;
    const t = hitText(pageId, page, x, y);
    const z = titleZone(page);
    if (t && t.kind === 't' && (st.tab === 'text' || !z || y <= z.tap)) { select(null, null); editTitle(pageId); return; }
    if (t && t.kind !== 't') {
      const pt = { x: t.x, y: t.kind === 's' ? t.y : y };
      cur = { pageId, page, c: cursorFor(page, pt.x, pt.y) };
      if (st.tab !== 'text') setTab('text');
      select(pageId, t);
      return;
    }
    if (z && y >= z.y0 && y <= z.tap && st.tab !== 'text') { editTitle(pageId); return; }
    cur = { pageId, page, c: cursorFor(page, x, y) };
    if (sel) select(null, null);
    showMarker();
  }
  surface.addEventListener('tap', onTap);

  /** Rückgängig/Wiederholen eines Schritts aus diesem Panel (⌫, ↶/↷, Zwei-Finger-Tipp): Cursor mitnehmen. */
  function onStep(e) {
    const g = e.detail.tag && e.detail.tag.guitar;
    if (!g) return;
    const c = e.detail.dir === 'undo' ? g.before : g.after;
    sel = null;
    if (openFlag) {
      textInput.value = '';
      if (c && getPage(c.pageId)) { cur = c; recompute(); }
      render();
      showMarker(true);
    }
    if (g.madePage && e.detail.dir === 'undo') removeEmptyPage(g.madePage);   // für den Überlauf angelegte Seite (nur wenn leer)
  }
  surface.addEventListener('step', onStep);

  /** Eine Änderung auf der Seite als ein Schritt im gemeinsamen Verlauf. `next` = Cursor danach. false = ging nicht. */
  function change(pageId, remove, add, { texts = [], next = cur, visible = false } = {}) {
    if (texts.length) {
      const have = surface.pageTexts(pageId).filter((t) => !(remove && t.strokes.some(remove))).map((t) => t.entry);
      if (JSON.stringify([...have, ...texts]).length > TEXTS_JSON_MAX) {
        toast('Auf diesem Blatt stehen schon sehr viele Texte. Bitte auf einem neuen Blatt weitermachen.', { ms: 4000 });
        return false;
      }
    }
    if (surface.changeStrokes(pageId, remove, add, { texts, visible, tag: { guitar: { before: cur, after: next } } }) === null) {
      toast('Hier kann nichts gesetzt werden.');
      return false;
    }
    cur = next;
    return true;
  }

  const textIds = (pageId) => new Set(surface.pageTexts(pageId).flatMap((t) => [...t.ids]));

  /** Texte, die ein neuer Text an dieser Stelle ersetzt (Titel nie, Abschnittsnamen nur durch Abschnittsnamen). */
  function covered(pageId, placed, except = null) {
    const box = boxOf(placed.strokes), kind = placed.text.k;
    return surface.pageTexts(pageId).filter((t) => t.id !== except && t.kind !== 't' && (kind === 's' || t.kind !== 's')
      && (overlaps(box, t.box) || (kind === 's' && t.kind === 's' && Math.abs(t.box[0] - box[0]) < 60 && Math.abs(t.box[3] - box[3]) < 40)));
  }

  /** Steht der neue Text dem Titel im Weg (Abschnitt links, Capo rechts), rückt der Titel zur Seite. */
  function titleBeside(pageId, page, placed, gone) {
    const list = surface.pageTexts(pageId);
    const t = list.find((x) => x.kind === 't');
    const box = boxOf(placed.strokes);
    if (!t || !overlaps([box[0] - 20, box[1], box[2] + 20, box[3]], t.box, 0)) return null;
    const boxes = [box, ...list.filter((x) => x !== t && !gone.has(x.id)).map((x) => x.box)];
    const r = placeTitle(page, t.text, { color: t.color, boxes });
    if (r && t.layer) for (const s of r.strokes) s.layer = t.layer;
    return r && { ids: t.ids, ...r };
  }

  /** Neuen Text setzen: ersetzt, was er verdecken würde (und `old`), macht dem Titel Platz. */
  function putPlaced(pageId, page, placed, { old = null, next = cur, replace = true } = {}) {
    const gone = [...(old ? [old] : []), ...(replace ? covered(pageId, placed, old && old.id) : [])];
    if (old && old.layer) for (const s of placed.strokes) s.layer = old.layer;
    const ids = new Set(gone.flatMap((t) => [...t.ids]));
    const beside = titleBeside(pageId, page, placed, new Set(gone.map((t) => t.id)));
    if (beside) for (const id of beside.ids) ids.add(id);
    return change(pageId, ids.size ? (s) => ids.has(s.id) : null, [...placed.strokes, ...(beside ? beside.strokes : [])],
      { texts: [placed.text, ...(beside ? [beside.text] : [])], next, visible: true });
  }

  /** Eingabe bereinigen; Zeichen, die die Schrift nicht kennt, weglassen und nennen. */
  function cleanInput(v, max = TEXT_MAX) {
    let text = String(v).normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max);
    const miss = missingGlyphs(text);
    if (miss.length) {
      text = [...text].filter((ch) => !miss.includes(ch)).join('').replace(/\s+/g, ' ').trim();
      toast(`${miss.length === 1 ? 'Dieses Zeichen gibt' : 'Diese Zeichen gibt'} es in der Schrift nicht: ${miss.join(' ')}`, { ms: 3500 });
    }
    return text;
  }

  /** Ergebnis eines Setz-Vorgangs übernehmen (Striche auf die Seite, Cursor weiter). */
  function apply(res, replace = null) {
    if (!res) return;
    const next = { ...cur, c: res.next };
    if (res.text) { if (!putPlaced(cur.pageId, cur.page, res, { next })) return; }
    else if (res.strokes.length) { if (!change(cur.pageId, replace, res.strokes, { next })) return; }
    else cur = next;
    showMarker(true);
  }

  function pressTab(key) {
    if (!ensureCursor()) return;
    // Zahl oder Zeichen auf einer belegten Stelle des Tab-Papiers ersetzt, was dort stand (Texte nicht anknabbern)
    let replace = null;
    if (cur.c.kind === 'tab' && (key.type === 'fret' || key.type === 'sym')) {
      const hit = cursorHit(cur.page, cur.c), keep = textIds(cur.pageId);
      replace = (s) => hit(s) && !keep.has(s.id);
    }
    apply(placeTabKey(cur.page, cur.c, key, { color: getColor(), advance: st.advance }), replace);
  }

  /** Den gewählten Text bzw. die Note, den Akkord oder Text am Cursor löschen; der Cursor bleibt stehen. */
  function deleteAtCursor() {
    const t = selected();
    if (t) {
      if (change(sel.pageId, (s) => t.ids.has(s.id), [], { visible: true })) select(null, null);
      return;
    }
    if (!cur || !getPage(cur.pageId)) { toast('Zuerst auf das tippen, was weg soll.'); return; }
    const hit = cursorHit(cur.page, cur.c, { mode: markMode() });
    const list = surface.pageTexts(cur.pageId);
    const keep = new Set(), whole = new Set();   // Texte ganz oder gar nicht
    for (const x of list) {
      const take = st.tab !== 'tab' && x.kind !== 't' && !(st.tab === 'chord' && x.kind === 's') && x.strokes.some(hit);
      for (const id of x.ids) (take ? whole : keep).add(id);
    }
    const gone = (s) => whole.has(s.id) || (!keep.has(s.id) && hit(s));
    if (!strokesOf(cur.pageId).some(gone)) { toast('An der markierten Stelle steht nichts.'); return; }
    change(cur.pageId, gone, []);
    showMarker();
  }

  const strokesOf = (id, visible = false) => { const all = []; surface.changeStrokes(id, (s) => { all.push(s); return false; }, [], { visible }); return all; };
  const sameTab = (np) => np && np.paper === 'tab' && np.orient === cur.page.orient && np.size === cur.page.size;

  /** Geplante Schritte [{pageId, ids, add, texts}] über mehrere Seiten als ein Schritt im Verlauf ausführen. */
  function runSteps(steps, extra = {}) {
    let n = 0;
    for (const p of steps) if (surface.changeStrokes(p.pageId, (s) => p.ids.has(s.id), p.add, { texts: p.texts }) !== null) n++;
    surface.groupHistory(n, { guitar: { before: cur, after: cur, ...extra } });
    if (sel) select(null, null);
    showMarker();
  }

  /** Lücke am Cursor: alles ab dieser Spalte im System eine Spalte nach rechts schieben (zum Nachtragen). */
  async function insertGap() {
    if (!ensureCursor()) return;
    // Erst planen (über alle betroffenen Seiten), fehlende Seite vorher anlegen – dann alles setzen, ein Undo-Schritt
    const plan = () => {
      const g = gapShift(cur.page, cur.c, strokesOf(cur.pageId), surface.pageTexts(cur.pageId));
      if (!g) return { err: 'Zuerst auf ein Tab-System tippen.' };
      if (!g.ids.size) return { err: 'Ab hier steht nichts – Lücke nicht nötig.' };
      const steps = [{ pageId: cur.pageId, ids: g.ids, add: g.add, texts: [] }];
      let { spill, spillTexts } = g, pageId = cur.pageId;
      while (spill.length) {
        const next = nextPage(pageId);
        if (!sameTab(next && getPage(next))) return { need: pageId };
        const h2 = gapShift(getPage(next), { kind: 'tab', staff: 0, string: 0, col: 1 }, strokesOf(next), surface.pageTexts(next));
        steps.push({ pageId: next, ids: h2.ids, add: [...spill, ...h2.add], texts: spillTexts });
        ({ spill, spillTexts } = h2); pageId = next;
      }
      return { steps };
    };
    let r = plan(), madePage = null;
    if (r.need) {
      madePage = await addPageAfter(r.need);
      r = plan();
    }
    if (r.err || r.need) { toast(r.err || 'Neue Seite konnte nicht angelegt werden.'); return; }
    runSteps(r.steps, { madePage });
    if (madePage) toast('Überlauf auf eine neue Seite gesetzt.');
  }

  /** Lücke schließen: leere Spalte am Cursor entfernen, alles dahinter (auch auf Folgeseiten) rückt nach links. */
  function closeGap() {
    if (!ensureCursor()) return;
    const g = gapClose(cur.page, cur.c, strokesOf(cur.pageId), { texts: surface.pageTexts(cur.pageId) });
    if (!g) { toast('Zuerst auf ein Tab-System tippen.'); return; }
    if (g.err) { toast('In dieser Spalte steht etwas – nur eine leere Spalte lässt sich schließen.'); return; }
    if (!g.ids.size) { toast('Dahinter steht nichts – keine Lücke zu schließen.'); return; }
    const steps = [{ pageId: cur.pageId, ids: g.ids, add: g.add, texts: [] }];
    let full = g.full, pageId = cur.pageId;
    while (full) {
      const next = nextPage(pageId);
      if (!sameTab(next && getPage(next))) break;
      const h2 = gapClose(getPage(next), null, strokesOf(next), { continued: true, texts: surface.pageTexts(next) });
      if (!h2.ids.size) break;
      steps[steps.length - 1].add.push(...h2.up);
      steps[steps.length - 1].texts.push(...h2.upTexts);
      steps.push({ pageId: next, ids: h2.ids, add: h2.add, texts: [] });
      full = h2.full; pageId = next;
    }
    runSteps(steps);
  }

  /** Titel des Blatts (Tab- und Akkord-Papier): Titelzeile neu schreiben, als meta.title (und Lesezeichen) merken. */
  async function editTitle(pageId) {
    pageId = pageId || (cur && cur.pageId) || surface.currentPageId();
    const page = pageId ? getPage(pageId) : null;
    if (!page) return;
    if (!titleZone(page)) { toast('Einen Titel gibt es auf Tab- und Akkord-Blättern.'); return; }
    const meta = getMeta(pageId) || {};
    const known = surface.pageTitle(pageId);
    const old = (known === undefined ? meta.title : known) || '';
    const answer = await promptText({ title: 'Titel des Blatts', label: 'Titel (leer = entfernen)', value: old, okLabel: 'Speichern', maxLength: 80, allowEmpty: true });
    if (answer === null || answer === undefined) return;
    const text = cleanInput(answer, 80);
    const list = surface.pageTexts(pageId);
    const now = list.find((t) => t.kind === 't');
    if (text === old && (now || !text)) return;
    // Nur die Striche des alten Titels ersetzen. Alte Blätter ohne Texteintrag: am Schriftzug erkennen, sonst (angeradiert)
    // alles auf der Titelzeile außer anderen Texten. Der alte Titel bekommt dabei einen Eintrag, damit ↶ ihn zurückholt.
    let ids = now ? [...now.ids] : [];
    const texts = [];
    if (!now && old) {
      const strokes = strokesOf(pageId, true), keep = textIds(pageId);
      const plain = placeTitle(page, old);
      ids = (plain && findSame(plain.strokes, strokes)) || strokes.filter((s) => !keep.has(s.id) && inTitleZone(page, s)).map((s) => s.id);
      if (plain) texts.push({ ...plain.text, n: ids });
    }
    const placed = text ? placeTitle(page, text, { color: getColor(), boxes: list.filter((t) => t !== now).map((t) => t.box) }) : null;
    if (placed) texts.push(placed.text);
    if (!ids.length && !placed) {   // Titel nur noch als Name gespeichert, auf dem Blatt steht nichts mehr davon
      setMeta(pageId, { title: null, ...(meta.label === old ? { label: null } : {}) });
      return;
    }
    const gone = new Set(ids);
    if (sel) select(null, null);
    change(pageId, (s) => gone.has(s.id), placed ? placed.strokes : [], { texts, visible: true });
  }

  /** Gitarrentabs einfügen: Textfeld für ASCII-Tab oder jTab, eingefügt ab dem ersten freien System der Seite. */
  async function importTabs() {
    const pageId = (cur && getPage(cur.pageId) && cur.pageId) || surface.currentPageId();
    if (!pageId || !getPage(pageId) || !onImport) { toast('Zuerst eine Seite öffnen.'); return; }
    const area = h('textarea', {
      className: 'input gp-import', rows: 12, spellcheck: false, autocapitalize: 'off', autocomplete: 'off', 'aria-label': 'Tabs',
      placeholder: 'Happy Birthday\n\ne|-----------------|\nB|-----------------|\nG|--0-0-2-0--------|\nD|-----------2--1--|\nA|-----------------|\nE|-----------------|\n\noder jTab:  Am C G  $3 2 0 $2 1 | X02210',
    });
    const err = h('div', { className: 'error-text' });
    const r = await dialog({
      title: 'Gitarrentabs importieren',
      body: h('div', { className: 'field' },
        h('span', { className: 'muted', text: 'ASCII-Tab (6 Zeilen, hohe e oben) oder jTab-Notation einfügen. Die erste Zeile wird zum Titel. Was nicht auf die Seite passt, kommt auf neue Seiten dahinter.' }),
        area, err),
      actions: [{ label: 'Abbrechen', value: null }, { label: 'Importieren', value: 'ok', primary: true }],
      onAction: async () => {
        if (!area.value.trim()) { err.textContent = 'Bitte Tabs einfügen.'; return false; }
        try {
          const res = await onImport(pageId, area.value);
          if (res && res.error) { err.textContent = res.error; return false; }
        } catch (e) { console.error(e); err.textContent = 'Import fehlgeschlagen.'; return false; }
        return true;
      },
    });
    if (r === 'ok') { cur = null; if (sel) select(null, null); showMarker(); }
  }

  function pressChord(chord) {
    if (!ensureCursor()) return;
    if (st.tab === 'chord' && cur.c.kind === 'tab') recompute();
    apply(placeChord(cur.page, cur.c, chord, { mode: st.chordMode, color: getColor() }));
  }

  /** Text in der gewählten Art an einer Stelle (Punkt auf der Grundlinie) aufbauen. */
  function build(page, mode, text, at, color) {
    const row = mode === 'section' ? (at.row !== undefined ? at.row : sectionRowAt(page, at.y)) : -1;
    return (row >= 0 && placeSection(page, row, text, { color })) || placeText(page, { kind: 'free', x: at.x, y: at.y }, text, { cap: FREE_CAP[mode], color });
  }

  const placeOf = (c, page) => (c.kind === 'section' ? { row: c.row, ...cursorPoint(page, c) } : cursorPoint(page, c));

  /** Knopf „Setzen“/„Ändern“ bzw. Schnellwahl: neuer Text am Cursor oder neuer Inhalt für den gewählten Text. */
  function putText(value = textInput.value, mode = st.textMode) {
    const text = cleanInput(value);
    if (!text) { textInput.focus(); return; }
    const t = selected();
    if (t) { retext(t, text); return; }
    if (!ensureCursor()) return;
    const placed = build(cur.page, mode, text, placeOf(cur.c, cur.page), getColor());
    const next = { ...cur, c: cur.c.kind === 'section' && placed.next.kind === 'section' ? cur.c : placed.next };
    if (!putPlaced(cur.pageId, cur.page, placed, { next })) return;
    textInput.value = '';
    showMarker(true);
  }

  /** Inhalt des gewählten Texts ändern: gleiche Stelle, Art, Farbe und Größe. */
  function retext(t, text) {
    const page = getPage(sel.pageId);
    if (!page || text === t.text) return;
    let placed = null;
    if (t.kind === 's') {   // sitzt er noch in seiner Zeile, darf die Schrift wieder die volle Größe bekommen
      const row = sectionRowAt(page, t.y), p = sectionPoint(page, row);
      if (p && Math.abs(p.y - t.y) <= 3 && Math.abs(p.x - t.x) <= 3) placed = placeSection(page, row, text, { color: t.color });
    }
    placed = placed || textAtPoint(t.kind, text, t.x, t.y, t.cap, t.color);
    swap(t, page, placed, false);
  }

  /** Gewählten Text gegen eine neue Fassung tauschen, die danach gewählt ist. */
  function swap(t, page, placed, replace) {
    const pageId = sel.pageId;
    if (putPlaced(pageId, page, placed, { old: t, replace })) select(pageId, { id: placed.text.i, text: placed.text.t });
  }

  function setTextMode(m) {
    st.textMode = m;
    persist();
    const t = selected();
    const page = t && getPage(sel.pageId);
    if (t && page && t.kind !== 'c') swap(t, page, build(page, m, t.text, t, t.color), m === 'section');
    else recompute();
    render();
    showMarker();
  }

  /** Schnellwahl: Strophen zählen im selben Lied weiter (was gerade ersetzt wird, zählt nicht mit). */
  function pressSection(name) {
    if (!ensureCursor()) return;
    let text = name;
    if (name === 'Strophe') {
      const t = selected();
      const row = t || sectionRowAt(cur.page, placeOf(cur.c, cur.page).y) < 0 ? null : build(cur.page, 'section', 'X', placeOf(cur.c, cur.page), 0);
      const skip = new Set([t && t.id, ...(row ? covered(cur.pageId, row).map((x) => x.id) : [])]);
      let max = 0;
      for (const id of songPages(cur.pageId)) {
        for (const x of surface.pageTexts(id)) {
          const m = skip.has(x.id) ? null : /^Strophe (\d{1,3})$/.exec(x.text);
          if (m) max = Math.max(max, Number(m[1]));
        }
      }
      text = `Strophe ${max + 1}`;
    }
    putText(text, 'section');
  }

  /** Capo: Bund wählen; steht rechts in der Titelzeile und ersetzt eine frühere Angabe. */
  function pressCapo(anchor) {
    if (!ensureCursor()) return;
    const { pageId, page } = cur;
    const old = surface.pageTexts(pageId).find((t) => /^capo\b/i.test(t.text) && t.kind !== 't') || null;
    const put = (n) => {
      if (sel) select(null, null);
      if (!n) { if (old) change(pageId, (s) => old.ids.has(s.id), [], { visible: true }); showMarker(); return; }
      const placed = placeCapo(page, `Capo ${n}`, { color: getColor() });
      if (placed) { putPlaced(pageId, page, placed, { old }); showMarker(); } else putText(`Capo ${n}`, 'small');
    };
    menu(anchor, [...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ label: `Capo ${n}. Bund`, onSelect: () => put(n) })),
      ...(old ? ['sep', { label: 'Capo entfernen', danger: true, onSelect: () => put(0) }] : [])]);
  }

  /** Gewählter Text wurde gezogen: Abschnittsnamen rasten in ihrer Zeile ein, Akkordnamen auf einer Spalte. */
  function onDrag(e) {
    const t = selected();
    const page = t && getPage(sel.pageId);
    if (!t || !page || e.detail.pageId !== sel.pageId) { showMarker(); return; }
    const x = t.x + e.detail.dx, y = t.y + e.detail.dy;
    let placed = null, note = '';
    const nearest = (n, at) => { let b = 0; for (let i = 1; i < n; i++) if (Math.abs(at(i) - y) < Math.abs(at(b) - y)) b = i; return b; };
    if (t.kind === 's' && sectionPoint(page, 0)) {
      const rows = page.paper === 'tab' ? tabLayout(page.orient, page.size).staves.length : chordLayout(page.orient, page.size).rows;
      placed = placeSection(page, nearest(rows, (i) => sectionPoint(page, i).y), t.text, { color: t.color });
      if (Math.abs(e.detail.dx) > 150) note = 'Abschnittsnamen stehen immer links. Für eine freie Stelle „Frei klein“ wählen.';
    } else if (t.kind === 'c' && page.paper === 'tab') {
      const L = tabLayout(page.orient, page.size);
      if (L.staves.some((top) => Math.abs(t.y - (top - 45)) <= 3)) {
        const staff = nearest(L.staves.length, (i) => L.staves[i] - 45);
        const col = Math.max(1, Math.min(L.cols, Math.round((x + 10 - L.x1) / L.step)));
        placed = placeChord(page, { kind: 'name', staff, col }, { name: t.text }, { mode: 'name', color: t.color });
      }
    }
    placed = placed || textAtPoint(t.kind, t.text, x, y, t.cap, t.color);
    const other = t.kind === 'f' ? null : covered(sel.pageId, placed, t.id)[0];
    if (other) { toast(`Dort steht schon „${other.text}“.`); showMarker(); return; }
    const box = boxOf(placed.strokes);
    if (Math.abs(box[0] - t.box[0]) > 2 || Math.abs(box[1] - t.box[1]) > 2) swap(t, page, placed, false);
    if (note) toast(note, { ms: 3500 });
    showMarker();
  }
  surface.addEventListener('markerdrag', onDrag);

  function undoLast() {
    if (!surface.canUndo()) { toast('Nichts zum Zurücknehmen'); return; }
    surface.undo();   // Cursor: onStep
  }

  function setString(i) {
    if (!ensureCursor()) return;
    if (cur.c.kind !== 'tab') { toast('Zuerst auf ein Tab-System tippen.'); return; }
    cur = { ...cur, c: { ...cur.c, string: i } };
    showMarker();
  }

  function moveCol(d) {
    if (!ensureCursor()) return;
    const c = cur.c;
    if (c.kind === 'tab' || c.kind === 'name') {
      const L = tabLayout(cur.page.orient, cur.page.size);
      let { staff, col } = c;
      col += d;
      if (col < 1 && staff > 0) { staff--; col = L.cols; }
      if (col > L.cols && staff < L.staves.length - 1) { staff++; col = 1; }
      cur = { ...cur, c: { ...c, staff, col: Math.max(1, Math.min(L.cols, col)) } };
    } else if (c.kind === 'cell') {
      const n = chordLayout(cur.page.orient, cur.page.size).cells.length;
      cur = { ...cur, c: { ...c, index: Math.max(0, Math.min(n - 1, c.index + d)) } };
    } else {
      cur = { ...cur, c: { ...c, x: c.x + d * 50 } };
    }
    showMarker(true);
  }

  // ───── DOM ─────
  const btn = (text, onclick, extra = {}) => h('button', { type: 'button', className: 'gp-key', text, onclick, ...extra });
  const tabBtns = {
    tab: h('button', { type: 'button', className: 'gp-seg', text: 'Tabs', onclick: () => setTab('tab') }),
    chord: h('button', { type: 'button', className: 'gp-seg', text: 'Akkorde', onclick: () => setTab('chord') }),
    text: h('button', { type: 'button', className: 'gp-seg', text: 'Text', onclick: () => setTab('text') }),
  };
  const info = h('span', { className: 'gp-info', 'aria-live': 'polite' });
  const collapseBtn = h('button', {
    type: 'button', className: 'gp-key gp-small', title: 'Ein-/ausklappen', 'aria-label': 'Tasten ein- oder ausklappen',
    onclick: () => { st.collapsed = !st.collapsed; persist(); render(); },
  });
  const playBtn = h('button', { type: 'button', className: 'gp-key gp-small gp-play', text: '▶ Spielen', title: 'Mitspielen: Bildschirm bleibt an, langsames Scrollen', onclick: () => onPlay() });
  const titleBtn = h('button', { type: 'button', className: 'gp-key gp-small', text: 'Titel…', title: 'Titel dieses Blatts schreiben oder ändern', onclick: () => editTitle() });
  const importBtn = h('button', { type: 'button', className: 'gp-key gp-small', text: 'Import…', title: 'Gitarrentabs (ASCII oder jTab) einfügen', onclick: () => importTabs() });
  const head = h('div', { className: 'gp-head' }, h('div', { className: 'gp-segs', role: 'tablist' }, tabBtns.tab, tabBtns.chord, tabBtns.text), info, titleBtn, importBtn, playBtn, collapseBtn);
  const delBtn = () => btn('Löschen', () => deleteAtCursor(), { title: 'Note am Cursor löschen', className: 'gp-key gp-wide gp-erase' });

  // Tabs
  const stringBtns = STRING_NAMES.map((n, i) => btn(n, () => setString(i), { title: `Saite ${n}`, className: 'gp-key gp-string' }));
  const advBtn = btn('', () => { st.advance = st.advance === 'right' ? 'down' : 'right'; persist(); render(); }, { className: 'gp-key gp-wide' });
  const tabBody = h('div', { className: 'gp-body' },
    h('div', { className: 'gp-row' }, stringBtns,
      btn('←', () => moveCol(-1), { title: 'Spalte zurück', className: 'gp-key gp-nav' }),
      btn('→', () => moveCol(1), { title: 'Spalte vor', className: 'gp-key gp-nav' }), advBtn, delBtn()),
    h('div', { className: 'gp-grid' },
      FRETS.map((f) => btn(f, () => pressTab({ type: 'fret', value: f }), { className: 'gp-key gp-fret' })),
      SYMS.map(([s, t]) => btn(s, () => pressTab({ type: 'sym', value: s }), { title: t, className: 'gp-key gp-sym' })),
      btn('|', () => pressTab({ type: 'bar' }), { title: 'Taktstrich', className: 'gp-key gp-sym' }),
      btn('␣', () => pressTab({ type: 'space' }), { title: 'Lücke (eine Spalte weiter)', className: 'gp-key gp-sym' }),
      btn('⇤', () => closeGap(), { title: 'Lücke schließen: leere Spalte am Cursor entfernen, Rest rückt nach links', className: 'gp-key gp-sym' }),
      btn('⇥', () => insertGap(), { title: 'Lücke einfügen: ab Cursor alles eine Spalte nach rechts schieben', className: 'gp-key gp-sym' }),
      btn('⌫', () => undoLast(), { title: 'Zuletzt Gesetztes zurücknehmen', className: 'gp-key gp-sym gp-del' })));

  // Akkorde
  const modeBtns = {
    diagram: btn('Griffbild', () => setChordMode('diagram'), { className: 'gp-key gp-wide' }),
    name: btn('Nur Name', () => setChordMode('name'), { className: 'gp-key gp-wide' }),
  };
  const chordBody = h('div', { className: 'gp-body' },
    h('div', { className: 'gp-row' }, modeBtns.diagram, modeBtns.name,
      btn('←', () => moveCol(-1), { className: 'gp-key gp-nav' }), btn('→', () => moveCol(1), { className: 'gp-key gp-nav' }),
      delBtn(), btn('⌫', () => undoLast(), { title: 'Zuletzt Gesetztes zurücknehmen', className: 'gp-key gp-del' })),
    h('div', { className: 'gp-grid gp-chords' }, CHORDS.map((c) => btn(c.name, () => pressChord(c), { className: 'gp-key gp-chord' }))));

  // Text
  const textInput = h('input', {
    type: 'text', className: 'gp-input', maxLength: TEXT_MAX, placeholder: 'eigener Text', 'aria-label': 'Text',
    enterKeyHint: 'done', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); putText(); } },
  });
  const putBtn = h('button', { type: 'button', className: 'btn primary gp-put', text: 'Setzen', onclick: () => putText() });
  const doneBtn = btn('Fertig', () => select(null, null), { title: 'Auswahl aufheben', className: 'gp-key gp-wide' });
  const textModeBtns = Object.fromEntries(Object.entries(TEXT_MODES).map(([k, label]) => [k, btn(label, () => setTextMode(k), {
    className: 'gp-key gp-wide', title: k === 'section' ? 'Rastet links über dem System ein' : 'Steht genau an der angetippten Stelle',
  })]));
  const capoBtn = btn('Capo', () => pressCapo(capoBtn), { className: 'gp-key gp-wide gp-quick', title: 'Capo rechts in die Titelzeile' });
  const textBody = h('div', { className: 'gp-body' },
    h('div', { className: 'gp-row' }, SECTIONS.map((n) => btn(n, () => pressSection(n), { className: 'gp-key gp-wide gp-quick' })), capoBtn),
    h('div', { className: 'gp-row' }, textInput, putBtn),
    h('div', { className: 'gp-row' }, Object.values(textModeBtns), delBtn(), doneBtn,
      btn('⌫', () => undoLast(), { title: 'Zuletzt Gesetztes zurücknehmen', className: 'gp-key gp-del' })));

  const el = h('div', { className: 'gp', role: 'toolbar', 'aria-label': 'Gitarre', hidden: true }, head, tabBody, chordBody, textBody);
  parent.append(el);

  function setTab(t) {
    if (sel) { sel = null; textInput.value = ''; }
    st.tab = t;
    persist();
    recompute();
    render();
    showMarker();
  }

  function setChordMode(m) {
    st.chordMode = m;
    persist();
    recompute();
    render();
    showMarker();
  }

  const press = (b, on) => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); };

  function renderInfo() {
    const c = cur && cur.c;
    const t = selected();
    for (const [i, b] of stringBtns.entries()) press(b, !!c && c.kind === 'tab' && c.string === i);
    if (t) info.textContent = `„${t.text}“ gewählt`;
    else if (!c) info.textContent = 'Auf die Seite tippen';
    else if (c.kind === 'tab') info.textContent = `System ${c.staff + 1} · Saite ${STRING_NAMES[c.string]} · Spalte ${c.col}`;
    else if (c.kind === 'cell') info.textContent = `Kästchen ${c.index + 1}`;
    else if (c.kind === 'name') info.textContent = `Über System ${c.staff + 1} · Spalte ${c.col}`;
    else if (c.kind === 'section') info.textContent = cur.page.paper === 'tab' ? `Abschnitt über System ${c.row + 1}` : `Abschnitt über Reihe ${c.row + 1}`;
    else info.textContent = 'Freie Stelle';
  }

  function render() {
    for (const [k, b] of Object.entries(tabBtns)) press(b, st.tab === k);
    tabBody.hidden = st.collapsed || st.tab !== 'tab';
    chordBody.hidden = st.collapsed || st.tab !== 'chord';
    textBody.hidden = st.collapsed || st.tab !== 'text';
    advBtn.textContent = st.advance === 'right' ? 'weiter →' : 'weiter ↓';
    advBtn.title = st.advance === 'right' ? 'Nach jeder Zahl eine Spalte weiter (Melodie)' : 'Nach jeder Zahl eine Saite tiefer (Akkord)';
    for (const [k, b] of Object.entries(modeBtns)) press(b, st.chordMode === k);
    const t = selected();
    for (const [k, b] of Object.entries(textModeBtns)) press(b, (t ? { s: 'section', f: t.cap > 47 ? 'big' : 'small' }[t.kind] : st.textMode) === k);
    putBtn.textContent = t ? 'Ändern' : 'Setzen';
    doneBtn.hidden = !t;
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
      sel = null;
      textInput.value = '';
      el.hidden = true;
      surface.setMarker(null);
    },
    isOpen: () => openFlag,
    /** Seiten haben sich geändert (Papier, gelöscht): Cursor prüfen. */
    refresh() {
      if (sel && !selected()) { sel = null; textInput.value = ''; render(); }
      if (!cur) { if (sel) showMarker(); return; }
      const page = getPage(cur.pageId);
      if (!page) { cur = null; sel = null; render(); showMarker(); return; }
      if (page.paper !== cur.page.paper || page.orient !== cur.page.orient || page.size !== cur.page.size) {
        cur = { ...cur, page };
        recompute();
      }
      showMarker();
    },
    destroy() {
      surface.removeEventListener('tap', onTap);
      surface.removeEventListener('step', onStep);
      surface.removeEventListener('markerdrag', onDrag);
      el.remove();
    },
  };
}
