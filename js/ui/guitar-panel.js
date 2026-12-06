// Gitarre im Editor (Werkzeug „Gitarre“): Panel unten mit drei Reitern. Auf die Seite tippen setzt den Cursor (blaue
// Markierung), die Tasten setzen am Cursor und rücken weiter. Gesetzt werden gewöhnliche Striche (js/ink/guitar.js).
//   Tabs    – Bundzahlen 0–15, Zeichen (x h p / \ ~ b), Taktstrich, Lücke, ⇥ Lücke einfügen / ⇤ schließen (ab Cursor alles eine Spalte nach rechts bzw. links); Saite wählen (e B G D A E), Spalte ← →,
//             weiter nach rechts (Melodie) oder nach unten (Akkord in Tabs)
//   Akkorde – Akkordbild (auf dem Akkord-Papier ins nächste Kästchen) oder nur der Name (z. B. über dem Tab-System)
//   Text    – Liedtitel und Notizen in Druckschrift
// ⌫ nimmt das zuletzt Gesetzte zurück (wie ↶) und stellt den Cursor zurück. „Löschen“ entfernt die Note am Cursor (auf
// eine vorhandene Note tippen, dann Löschen); eine neue Zahl auf einer belegten Stelle ersetzt die alte. „Titel…“ bzw.
// Antippen der Titelzeile schreibt den Titel des Blatts (Tab- und Akkord-Papier). Für Finger auf dem Handy gemacht (Pixel 8a):
// Tasten 44 px, Ziehen auf der Seite scrollt weiterhin, nur ein kurzes Antippen setzt den Cursor.
//
// „Import…“ fügt eingefügten Text (ASCII-Tabs oder jTab, js/ink/tab-import.js) als Noten ein: onImport(pageId, text).
//
// createGuitarPanel(parent, {surface, getPage(pageId) → {paper, orient, size} | null, getColor() → Farbe, onPlay(), toast, onImport})
//   getMeta(pageId) → meta der Seite, setMeta(pageId, patch) (Titel: meta.title, Lesezeichen meta.label)
//   → {el, open(), close(), isOpen(), refresh(), destroy()}

import { h, promptText, dialog } from './dom.js';
import {
  CHORDS, STRING_NAMES, tabCursorAt, chordCursorAt, cursorRect, cursorPoint, placeTabKey, placeChord, placeText, tabLayout, chordLayout,
  titleZone, titleStrokes, inTitleZone, cursorHit, gapShift, gapClose,
} from '../ink/guitar.js';

const PREFS_KEY = 'notizen:gitarre';
const FRETS = Array.from({ length: 16 }, (_, i) => String(i));
const SYMS = [['x', 'gedämpft'], ['h', 'Hammer-on'], ['p', 'Pull-off'], ['/', 'Slide hoch'], ['\\', 'Slide runter'], ['b', 'Bending'], ['~', 'Vibrato']];

function readPrefs() {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY));
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}

export function createGuitarPanel(parent, { surface, getPage, getColor, getMeta = () => ({}), setMeta = () => {}, onPlay = () => {}, toast = () => {}, onImport = null, nextPage = () => null, addPageAfter = async () => null, removeEmptyPage = async () => {} }) {
  const saved = readPrefs();
  const st = {
    tab: ['tab', 'chord', 'text'].includes(saved.tab) ? saved.tab : 'tab',
    advance: saved.advance === 'down' ? 'down' : 'right',
    chordMode: saved.chordMode === 'name' ? 'name' : 'diagram',
    textSize: saved.textSize === 'small' ? 'small' : 'title',
    collapsed: !!saved.collapsed,
  };
  let cur = null;          // {pageId, page, c}
  const back = [];         // frühere Cursor für ⌫
  let openFlag = false;

  const persist = () => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ tab: st.tab, advance: st.advance, chordMode: st.chordMode, textSize: st.textSize, collapsed: st.collapsed }));
    } catch { /* voll/privat */ }
  };

  // ───── Cursor ─────
  const markMode = () => (st.tab === 'tab' ? 'tab' : st.tab === 'text' ? 'text' : st.chordMode);

  function showMarker(scroll = false) {
    if (!openFlag || !cur) { surface.setMarker(null); return; }
    const rect = cursorRect(cur.page, cur.c, { mode: markMode() });
    surface.setMarker({ pageId: cur.pageId, rect });
    if (scroll) surface.ensureVisible(cur.pageId, rect, (el.offsetHeight || 0) + 24);
    renderInfo();
  }

  function cursorFor(page, x, y) {
    if (st.tab === 'tab') return tabCursorAt(page, x, y);
    if (st.tab === 'chord') return chordCursorAt(page, x, y, st.chordMode);
    return { kind: 'free', x: Math.round(x), y: Math.round(y) };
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

  function onTap(e) {
    if (!openFlag) return;
    const { pageId, x, y } = e.detail;
    const page = getPage(pageId) || e.detail.page;
    const z = titleZone(page);
    if (z && y >= z.y0 && y <= z.tap && st.tab !== 'text') { editTitle(pageId); return; }
    cur = { pageId, page, c: cursorFor(page, x, y) };
    showMarker();
  }
  surface.addEventListener('tap', onTap);

  /** Ergebnis eines Setz-Vorgangs übernehmen (Striche auf die Seite, Cursor weiter). */
  function apply(res, replace = null) {
    if (!res) return;
    if (res.strokes.length) {
      if (surface.changeStrokes(cur.pageId, replace, res.strokes) === null) { toast('Hier kann nichts gesetzt werden.'); return; }
      back.push(cur);
      if (back.length > 200) back.shift();
    }
    cur = { ...cur, c: res.next };
    showMarker(true);
  }

  function pressTab(key) {
    if (!ensureCursor()) return;
    // Zahl oder Zeichen auf einer belegten Stelle des Tab-Papiers ersetzt, was dort stand
    const replace = cur.c.kind === 'tab' && (key.type === 'fret' || key.type === 'sym') ? cursorHit(cur.page, cur.c) : null;
    apply(placeTabKey(cur.page, cur.c, key, { color: getColor(), advance: st.advance }), replace);
  }

  /** Die Note (bzw. den Akkord, Text) am Cursor löschen; der Cursor bleibt stehen. */
  function deleteAtCursor() {
    if (!cur || !getPage(cur.pageId)) { toast('Zuerst auf die Note tippen, die weg soll.'); return; }
    const n = surface.changeStrokes(cur.pageId, cursorHit(cur.page, cur.c, { mode: markMode() }));
    if (!n) { toast('An der markierten Stelle steht nichts.'); return; }
    back.push(cur);
    showMarker();
  }

  /** Lücke am Cursor: alles ab dieser Spalte im System eine Spalte nach rechts schieben (zum Nachtragen). */
  async function insertGap() {
    if (!ensureCursor()) return;
    const strokesOf = (id) => { const all = []; surface.changeStrokes(id, (s) => { all.push(s); return false; }); return all; };
    const same = (np) => np && np.paper === 'tab' && np.orient === cur.page.orient && np.size === cur.page.size;
    // Erst planen (über alle betroffenen Seiten), fehlende Seite vorher anlegen – dann alles setzen, ein Undo-Schritt
    const plan = () => {
      const g = gapShift(cur.page, cur.c, strokesOf(cur.pageId));
      if (!g) return { err: 'Zuerst auf ein Tab-System tippen.' };
      if (!g.ids.size) return { err: 'Ab hier steht nichts – Lücke nicht nötig.' };
      const steps = [{ pageId: cur.pageId, ids: g.ids, add: g.add }];
      let spill = g.spill, pageId = cur.pageId;
      while (spill.length) {
        const next = nextPage(pageId);
        if (!same(next && getPage(next))) return { need: pageId };
        const h2 = gapShift(getPage(next), { kind: 'tab', staff: 0, string: 0, col: 1 }, strokesOf(next));
        steps.push({ pageId: next, ids: h2.ids, add: [...spill, ...h2.add] });
        spill = h2.spill; pageId = next;
      }
      return { steps };
    };
    let r = plan(), made = null;
    if (r.need) {
      made = await addPageAfter(r.need);
      made = true;
      r = plan();
    }
    if (r.err || r.need) { toast(r.err || 'Neue Seite konnte nicht angelegt werden.'); return; }
    let n = 0;
    for (const st2 of r.steps) if (surface.changeStrokes(st2.pageId, (s) => st2.ids.has(s.id), st2.add) !== null) n++;
    surface.groupHistory(n);
    back.push(made ? { ...cur, madePage: made } : cur);
    showMarker();
    if (made) toast('Überlauf auf eine neue Seite gesetzt.');
  }

  /** Lücke schließen: leere Spalte am Cursor entfernen, alles dahinter (auch auf Folgeseiten) rückt nach links. */
  function closeGap() {
    if (!ensureCursor()) return;
    const strokesOf = (id) => { const all = []; surface.changeStrokes(id, (s) => { all.push(s); return false; }); return all; };
    const same = (np) => np && np.paper === 'tab' && np.orient === cur.page.orient && np.size === cur.page.size;
    const g = gapClose(cur.page, cur.c, strokesOf(cur.pageId));
    if (!g) { toast('Zuerst auf ein Tab-System tippen.'); return; }
    if (g.err) { toast('In dieser Spalte steht etwas – nur eine leere Spalte lässt sich schließen.'); return; }
    if (!g.ids.size) { toast('Dahinter steht nichts – keine Lücke zu schließen.'); return; }
    const steps = [{ pageId: cur.pageId, ids: g.ids, add: g.add }];
    let full = g.full, pageId = cur.pageId;
    while (full) {
      const next = nextPage(pageId);
      if (!same(next && getPage(next))) break;
      const h2 = gapClose(getPage(next), null, strokesOf(next), { continued: true });
      if (!h2.ids.size) break;
      steps[steps.length - 1].add.push(...h2.up);
      steps.push({ pageId: next, ids: h2.ids, add: h2.add });
      full = h2.full; pageId = next;
    }
    let n = 0;
    for (const st2 of steps) if (surface.changeStrokes(st2.pageId, (s) => st2.ids.has(s.id), st2.add) !== null) n++;
    surface.groupHistory(n);
    back.push(cur);
    showMarker();
  }

  /** Titel des Blatts (Tab- und Akkord-Papier): Titelzeile neu schreiben, als meta.title (und Lesezeichen) merken. */
  async function editTitle(pageId) {
    pageId = pageId || (cur && cur.pageId) || surface.currentPageId();
    const page = pageId ? getPage(pageId) : null;
    if (!page) return;
    if (!titleZone(page)) { toast('Einen Titel gibt es auf Tab- und Akkord-Blättern.'); return; }
    const meta = getMeta(pageId) || {};
    const old = typeof meta.title === 'string' ? meta.title : '';
    const t = await promptText({ title: 'Titel des Blatts', label: 'Titel (leer = entfernen)', value: old, okLabel: 'Speichern', maxLength: 80, allowEmpty: true });
    if (t === null || t === undefined) return;
    const text = t.trim();
    const n = surface.changeStrokes(pageId, (s) => inTitleZone(page, s), titleStrokes(page, text, getColor()));
    if (n === null && text === old) return;
    const patch = { title: text || null };
    if (!meta.label || meta.label === old) patch.label = text || null;   // Lesezeichen = Titel (Sprungliste der Lieder)
    setMeta(pageId, patch);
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
    if (r === 'ok') { cur = null; back.length = 0; showMarker(); }
  }

  function pressChord(chord) {
    if (!ensureCursor()) return;
    if (st.tab === 'chord' && cur.c.kind === 'tab') recompute();
    apply(placeChord(cur.page, cur.c, chord, { mode: st.chordMode, color: getColor() }));
  }

  function putText() {
    const text = textInput.value.trim();
    if (!text) { textInput.focus(); return; }
    if (!ensureCursor()) return;
    apply(placeText(cur.page, cur.c, text.slice(0, 120), { cap: st.textSize === 'title' ? 60 : 34, color: getColor() }));
    textInput.value = '';
  }

  function undoLast() {
    if (!back.length || !surface.canUndo()) { toast('Nichts zum Zurücknehmen'); return; }
    surface.undo();
    const prev = back.pop();
    const { madePage, ...rest } = prev;
    cur = rest;
    showMarker(true);
    if (madePage) removeEmptyPage(madePage);   // beim Lücke-Einfügen angelegte Seite wieder weg (nur wenn leer)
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
    type: 'text', className: 'gp-input', maxLength: 120, placeholder: 'z. B. Jingle Bells', 'aria-label': 'Text',
    enterKeyHint: 'done', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); putText(); } },
  });
  const sizeBtns = {
    title: btn('Titel', () => { st.textSize = 'title'; persist(); render(); }, { className: 'gp-key gp-wide' }),
    small: btn('Klein', () => { st.textSize = 'small'; persist(); render(); }, { className: 'gp-key gp-wide' }),
  };
  const textBody = h('div', { className: 'gp-body' },
    h('div', { className: 'gp-row' }, textInput, h('button', { type: 'button', className: 'btn primary gp-put', text: 'Setzen', onclick: () => putText() })),
    h('div', { className: 'gp-row' }, sizeBtns.title, sizeBtns.small, btn('⌫', () => undoLast(), { className: 'gp-key gp-del' })));

  const el = h('div', { className: 'gp', role: 'toolbar', 'aria-label': 'Gitarre', hidden: true }, head, tabBody, chordBody, textBody);
  parent.append(el);

  function setTab(t) {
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
    for (const [i, b] of stringBtns.entries()) press(b, !!c && c.kind === 'tab' && c.string === i);
    if (!c) info.textContent = 'Auf die Seite tippen';
    else if (c.kind === 'tab') info.textContent = `System ${c.staff + 1} · Saite ${STRING_NAMES[c.string]} · Spalte ${c.col}`;
    else if (c.kind === 'cell') info.textContent = `Kästchen ${c.index + 1}`;
    else if (c.kind === 'name') info.textContent = `Über System ${c.staff + 1} · Spalte ${c.col}`;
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
    for (const [k, b] of Object.entries(sizeBtns)) press(b, st.textSize === k);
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
      surface.setMarker(null);
    },
    isOpen: () => openFlag,
    /** Seiten haben sich geändert (Papier, gelöscht): Cursor prüfen. */
    refresh() {
      if (!cur) return;
      const page = getPage(cur.pageId);
      if (!page) { cur = null; back.length = 0; showMarker(); return; }
      if (page.paper !== cur.page.paper || page.orient !== cur.page.orient || page.size !== cur.page.size) {
        cur = { ...cur, page };
        recompute();
      }
      showMarker();
    },
    destroy() {
      surface.removeEventListener('tap', onTap);
      el.remove();
    },
  };
}
