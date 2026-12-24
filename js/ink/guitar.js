// Gitarre: Papiersorten „Gitarrentabs“ (tab) und „Akkorde“ (chord), Akkord-Bibliothek und das Setzen von Bundzahlen,
// Taktstrichen, Akkordbildern, Akkordnamen und Text durch Antippen (Werkzeug „Gitarre“, js/ui/guitar-panel.js).
// Alles, was gesetzt wird, sind gewöhnliche Stiftstriche (Typ 'p'): Radierer, Lasso, Rückgängig, Ebenen, PDF, Vorschau
// und geteilte Ansicht funktionieren damit ohne Sonderfall. Alle Maße in Seiteneinheiten (0,1 mm).
//
// Cursor (wohin der nächste Tastendruck setzt), je nach Papier:
//   {kind: 'tab', staff, string, col}  – Tab-Papier: System, Saite (0 = hohe e-Saite oben … 5 = tiefe E-Saite), Spalte
//   {kind: 'cell', index}              – Akkord-Papier: Kästchen (zeilenweise von links oben)
//   {kind: 'name', staff, col}         – Akkordname über einem Tab-System
//   {kind: 'section', row}             – Abschnittsname (Strophe, Refrain …) am linken Rand über System bzw. Kästchenreihe
//   {kind: 'free', x, y}               – sonst: frei an der angetippten Stelle
//
// Abschnittsnamen, Akkordnamen, freier Text und Titel bekommen zusätzlich einen Texteintrag (ink/texts.js), damit sie
// sich später als Ganzes antippen, ändern, verschieben und löschen lassen.

import { pageDims } from '../config.js';
import { strokeId } from './codec.js';
import { textPolylines, textWidth } from './glyphs.js';
import { bbox } from './stroke.js';
import { makeText } from './texts.js';

export const STRING_NAMES = ['e', 'B', 'G', 'D', 'A', 'E'];   // von oben (hohe e-Saite) nach unten, wie in Tabs üblich

/** Tab-Papier: Linien ab x = left bis w − right, erstes System bei top, Saitenabstand string, Platz zwischen Systemen gap. */
export const TAB = { titleY: 225, left: 180, right: 120, top: 300, string: 40, gap: 170, bottom: 150, step: 50, label: 26, digit: 28 };

/** Akkord-Papier: Kästchen cellW × cellH; darin Name, Leersaiten-Zeile (x/o), Sattel und 5 Bünde. */
export const CHORD = { top: 150, side: 50, cellW: 650, cellH: 660, string: 70, fret: 80, frets: 5, name: 70, nameY: 120, markY: 175, nutY: 210 };

/** Geometrie des Tab-Papiers: {w, h, x1, x2, staves: [y oben], string, step, cols, staffH}. Spalte c (1…cols) liegt bei x1 + c·step. */
export function tabLayout(orient, size = 'a4') {
  const { w, h } = pageDims(size, orient);
  const x1 = TAB.left, x2 = w - TAB.right;
  const staffH = 5 * TAB.string;
  const staves = [];
  for (let y = TAB.top; y + staffH <= h - TAB.bottom; y += staffH + TAB.gap) staves.push(y);
  const cols = Math.max(1, Math.floor((x2 - x1) / TAB.step) - 1);
  return { w, h, x1, x2, staves, string: TAB.string, step: TAB.step, cols, staffH };
}

/** Geometrie des Akkord-Papiers: {w, h, cols, rows, cells: [{cx, top}]} – cx = Mitte, top = Oberkante eines Kästchens. */
export function chordLayout(orient, size = 'a4') {
  const { w, h } = pageDims(size, orient);
  const cols = Math.max(1, Math.floor((w - 2 * CHORD.side) / CHORD.cellW));
  const rows = Math.max(1, Math.floor((h - CHORD.top - 100) / CHORD.cellH));
  const cw = (w - 2 * CHORD.side) / cols;
  const cells = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) cells.push({ cx: Math.round(CHORD.side + c * cw + cw / 2), top: CHORD.top + r * CHORD.cellH });
  }
  return { w, h, cols, rows, cells };
}

/** Linker Rand, Sattel-y und Breite/Höhe des Griffbretts eines Akkordbilds mit Mitte cx und Oberkante top. */
export function chordBox(cx, top) {
  const bw = 5 * CHORD.string, bh = CHORD.frets * CHORD.fret;
  return { x0: cx - bw / 2, y0: top + CHORD.nutY, w: bw, h: bh };
}

// ───────────────────────── Akkorde ─────────────────────────
// frets: von der tiefen E-Saite bis zur hohen e-Saite; -1 = nicht anschlagen (x), 0 = leer (o), n = Bund.
// barre: {fret, from, to} Saitenindizes (0 = tiefe E). base: erster gezeigter Bund (Standard 1).

export const CHORDS = [
  { name: 'E', frets: [0, 2, 2, 1, 0, 0] },
  { name: 'Em', frets: [0, 2, 2, 0, 0, 0] },
  { name: 'A', frets: [-1, 0, 2, 2, 2, 0] },
  { name: 'Am', frets: [-1, 0, 2, 2, 1, 0] },
  { name: 'C', frets: [-1, 3, 2, 0, 1, 0] },
  { name: 'G', frets: [3, 2, 0, 0, 0, 3] },
  { name: 'D', frets: [-1, -1, 0, 2, 3, 2] },
  { name: 'Dm', frets: [-1, -1, 0, 2, 3, 1] },
  { name: 'F', frets: [1, 3, 3, 2, 1, 1], barre: { fret: 1, from: 0, to: 5 } },
  { name: 'Fmaj7', frets: [-1, -1, 3, 2, 1, 0] },
  { name: 'H7', frets: [-1, 2, 1, 2, 0, 2] },
  { name: 'Hm', frets: [-1, 2, 4, 4, 3, 2], barre: { fret: 2, from: 1, to: 5 } },
  { name: 'E7', frets: [0, 2, 0, 1, 0, 0] },
  { name: 'A7', frets: [-1, 0, 2, 0, 2, 0] },
  { name: 'D7', frets: [-1, -1, 0, 2, 1, 2] },
  { name: 'G7', frets: [3, 2, 0, 0, 0, 1] },
  { name: 'C7', frets: [-1, 3, 2, 3, 1, 0] },
  { name: 'Am7', frets: [-1, 0, 2, 0, 1, 0] },
  { name: 'Em7', frets: [0, 2, 0, 0, 0, 0] },
  { name: 'Dsus4', frets: [-1, -1, 0, 2, 3, 3] },
  { name: 'Dsus2', frets: [-1, -1, 0, 2, 3, 0] },
  { name: 'Asus4', frets: [-1, 0, 2, 2, 3, 0] },
  { name: 'Asus2', frets: [-1, 0, 2, 2, 0, 0] },
  { name: 'Cadd9', frets: [-1, 3, 2, 0, 3, 0] },
];

export const chordByName = (name) => CHORDS.find((c) => c.name === name) || null;

// ───────────────────────── Striche ─────────────────────────

const INK = 128;      // Druckwert der Schrift (Stärke „Mittel“ → etwa 0,7 mm Linie)
const FULL = 255;

/** Polylinie [x0, y0, x1, y1, …] → Stiftstrich. */
function stroke(poly, color, width = 1, p = INK) {
  const pts = new Int32Array((poly.length / 2) * 3);
  for (let i = 0, j = 0; i < poly.length; i += 2, j += 3) {
    pts[j] = Math.round(poly[i]); pts[j + 1] = Math.round(poly[i + 1]); pts[j + 2] = p;
  }
  return { id: strokeId(), type: 'p', color, width, pts };
}

function textStrokes(text, x, y, cap, color, opts) {
  const thin = !!opts && opts.valign !== 'middle' && cap < 40;   // kleine Schrift dünn, sonst laufen die Buchstaben zu
  return textPolylines(text, x, y, cap, opts).map((poly) => stroke(poly, color, thin ? 0 : 1, thin ? 220 : opts && opts.p ? opts.p : INK));
}

/** Gefüllter Kreis (Griffpunkt) als Spirale eines dicken Strichs. */
function disc(x, y, r, color) {
  const inner = Math.max(0, r - 9.6);   // halbe Strichbreite bei Stärke „Dick“ und vollem Druck
  const turns = Math.max(1, Math.ceil(inner / 9));
  const poly = [];
  const n = turns * 16;
  for (let i = 0; i <= n; i++) {
    const a = (i / 16) * Math.PI * 2;
    const rr = inner * (1 - i / n);
    poly.push(x + rr * Math.cos(a), y + rr * Math.sin(a));
  }
  return stroke(poly, color, 2, FULL);
}

function ringStroke(x, y, r, color) {
  const poly = [];
  for (let i = 0; i <= 24; i++) { const a = (i / 24) * Math.PI * 2; poly.push(x + r * Math.cos(a), y + r * Math.sin(a)); }
  return stroke(poly, color, 1, INK);
}

/** Weißer Balken hinter einer Zahl auf einer Saite: unterbricht die Papierlinie, damit die Zahl lesbar ist. */
function knockout(x0, x1, y) {
  return stroke([x0, y, x1, y], '#ffffff', 2, FULL);
}

/**
 * Ein Tab-Zeichen (Bundzahl „0“…„24“ oder h, p, /, \, b, ~, x) mittig auf (x, y), mit Unterbrechung der Saite.
 */
export function tabSymbolStrokes(sym, x, y, color = 0) {
  const s = String(sym);
  const cap = TAB.digit;
  const tw = textWidth(s, cap);
  return [knockout(x - tw / 2 - 5, x + tw / 2 + 5, y), ...textStrokes(s, x, y, cap, color, { align: 'center', valign: 'middle' })];
}

/** Taktstrich über ein ganzes Tab-System (Oberkante top). */
export function barLineStrokes(x, top, color = 0) {
  return [stroke([x, top, x, top + 5 * TAB.string], color, 0, 200)];
}

/**
 * Akkordbild: Name, x/o über den Leersaiten, Griffpunkte, Barré; mit `box` zusätzlich Saiten, Bünde und Sattel
 * (auf dem Akkord-Papier sind die schon vorgedruckt). cx = Mitte, top = Oberkante (wie die Kästchen des Akkord-Papiers).
 */
export function chordDiagramStrokes(chord, cx, top, { box = false, color = 0 } = {}) {
  const out = [];
  const b = chordBox(cx, top);
  const base = chord.base > 1 ? chord.base : 1;
  if (box) {
    for (let i = 0; i < 6; i++) out.push(stroke([b.x0 + i * CHORD.string, b.y0, b.x0 + i * CHORD.string, b.y0 + b.h], color, 0, INK));
    for (let f = 1; f <= CHORD.frets; f++) out.push(stroke([b.x0, b.y0 + f * CHORD.fret, b.x0 + b.w, b.y0 + f * CHORD.fret], color, 0, INK));
    out.push(stroke([b.x0, b.y0, b.x0 + b.w, b.y0], color, base > 1 ? 0 : 2, base > 1 ? INK : FULL));
  }
  out.push(...textStrokes(chord.name, cx, top + CHORD.nameY, CHORD.name, color, { align: 'center', p: 170 }));
  if (base > 1) out.push(...textStrokes(base + 'fr', b.x0 - 14, b.y0 + CHORD.fret / 2, 26, color, { align: 'right', valign: 'middle' }));
  const my = top + CHORD.markY;
  chord.frets.forEach((f, i) => {
    const x = b.x0 + i * CHORD.string;
    if (f < 0) {
      const r = 13;
      out.push(stroke([x - r, my - r, x + r, my + r], color, 1, INK), stroke([x + r, my - r, x - r, my + r], color, 1, INK));
    } else if (f === 0) {
      out.push(ringStroke(x, my, 13, color));
    } else if (!(chord.barre && chord.barre.fret === f && i >= chord.barre.from && i <= chord.barre.to)) {
      out.push(disc(x, b.y0 + (f - base + 0.5) * CHORD.fret, 22, color));
    }
  });
  if (chord.barre) {
    const { fret, from, to } = chord.barre;
    const y = b.y0 + (fret - base + 0.5) * CHORD.fret;
    const xa = b.x0 + from * CHORD.string, xb = b.x0 + to * CHORD.string;
    out.push(stroke([xa, y - 12, xb, y - 12, xb, y, xa, y, xa, y + 12, xb, y + 12], color, 2, FULL));
  }
  return out;
}

// ───────────────────────── Cursor und Setzen ─────────────────────────

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dimsOf = (page) => pageDims(page.size, page.orient);

/** Nächstes Tab-System zu y (oder -1). */
function staffAt(L, uy) {
  let best = -1, bd = Infinity;
  L.staves.forEach((top, i) => {
    const d = uy < top ? top - uy : uy > top + L.staffH ? uy - top - L.staffH : 0;
    if (d < bd) { bd = d; best = i; }
  });
  return bd <= TAB.gap ? best : -1;
}

const colAt = (L, ux) => clamp(Math.round((ux - L.x1) / L.step), 1, L.cols);

/** Cursor für Tab-Eingaben an der angetippten Stelle (ux, uy) einer Seite {paper, orient, size}. */
export function tabCursorAt(page, ux, uy) {
  if (page.paper === 'tab') {
    const L = tabLayout(page.orient, page.size);
    const staff = staffAt(L, uy);
    if (staff >= 0) {
      const string = clamp(Math.round((uy - L.staves[staff]) / L.string), 0, 5);
      return { kind: 'tab', staff, string, col: colAt(L, ux) };
    }
  }
  return { kind: 'free', x: Math.round(ux), y: Math.round(uy) };
}

/** Cursor für Akkorde: auf dem Akkord-Papier ein Kästchen (Bild), über einem Tab-System die Namenszeile, sonst frei. */
export function chordCursorAt(page, ux, uy, mode = 'diagram') {
  if (page.paper === 'chord' && mode === 'diagram') {
    const L = chordLayout(page.orient, page.size);
    let best = 0, bd = Infinity;
    L.cells.forEach((c, i) => {
      const d = Math.hypot(c.cx - ux, c.top + CHORD.cellH / 2 - uy);
      if (d < bd) { bd = d; best = i; }
    });
    return { kind: 'cell', index: best };
  }
  if (page.paper === 'tab' && mode === 'name') {
    const L = tabLayout(page.orient, page.size);
    const staff = staffAt(L, uy);
    if (staff >= 0) return { kind: 'name', staff, col: colAt(L, ux) };
  }
  return { kind: 'free', x: Math.round(ux), y: Math.round(uy) };
}

/** Rechteck des Cursors [x, y, w, h] in Seiteneinheiten (für die Markierung auf dem Bildschirm). */
export function cursorRect(page, c, { mode = 'tab' } = {}) {
  if (c.kind === 'tab') {
    const L = tabLayout(page.orient, page.size);
    const x = L.x1 + c.col * L.step, y = L.staves[c.staff] + c.string * L.string;
    return [x - 24, y - 18, 48, 36];
  }
  if (c.kind === 'name') {
    const L = tabLayout(page.orient, page.size);
    const x = L.x1 + c.col * L.step, top = L.staves[c.staff];
    return [x - 24, top - 110, 140, 80];
  }
  if (c.kind === 'section') {
    const p = sectionPoint(page, c.row);
    if (p) return [p.x - 8, p.y - p.cap - 10, 330, p.cap + 26];
  }
  if (c.kind === 'cell') {
    const cell = chordLayout(page.orient, page.size).cells[c.index];
    if (cell) return [cell.cx - CHORD.cellW / 2 + 40, cell.top + 20, CHORD.cellW - 80, CHORD.cellH - 50];
  }
  if (mode === 'diagram') return [c.x - 200, c.y, 400, CHORD.nutY + CHORD.frets * CHORD.fret + 20];
  if (mode === 'text' || mode === 'name') return [c.x - 6, c.y - 70, 160, 90];
  return [c.x - 24, c.y - 18, 48, 36];
}

/**
 * Eine Taste des Tab-Felds am Cursor setzen. key: {type: 'fret'|'sym', value} | {type: 'bar'} | {type: 'space'}.
 * advance 'right' (nächste Spalte) oder 'down' (nächste Saite, gleiche Spalte – für Akkorde in Tabs).
 * Rückgabe {strokes, next} (next = Cursor danach; am Zeilenende geht es im nächsten System weiter).
 */
export function placeTabKey(page, c, key, { color = 0, advance = 'right' } = {}) {
  const strokes = [];
  if (c.kind === 'tab') {
    const L = tabLayout(page.orient, page.size);
    const top = L.staves[c.staff];
    const x = L.x1 + c.col * L.step, y = top + c.string * L.string;
    if (key.type === 'fret' || key.type === 'sym') strokes.push(...tabSymbolStrokes(key.value, x, y, color));
    else if (key.type === 'bar') strokes.push(...barLineStrokes(x, top, color));
    let next;
    if (advance === 'down' && (key.type === 'fret' || key.type === 'sym') && c.string < 5) next = { ...c, string: c.string + 1 };
    else if (advance === 'down' && (key.type === 'fret' || key.type === 'sym')) next = stepCol({ ...c, string: 0 }, L);
    else next = stepCol(c, L);
    return { strokes, next };
  }
  const { w, h } = dimsOf(page);
  if (key.type === 'fret' || key.type === 'sym') strokes.push(...tabSymbolStrokes(key.value, c.x, c.y, color));
  else if (key.type === 'bar') strokes.push(...barLineStrokes(c.x, c.y - 100, color));
  const down = advance === 'down' && (key.type === 'fret' || key.type === 'sym');
  return { strokes, next: { kind: 'free', x: down ? c.x : clamp(c.x + TAB.step, 0, w), y: down ? clamp(c.y + TAB.string, 0, h) : c.y } };
}

function stepCol(c, L) {
  if (c.col < L.cols) return { ...c, col: c.col + 1 };
  if (c.staff < L.staves.length - 1) return { ...c, staff: c.staff + 1, col: 1 };
  return c;
}

/**
 * Akkord am Cursor setzen. mode 'diagram' (Akkordbild) oder 'name' (nur der Name, z. B. über einem Tab-System).
 * Rückgabe {strokes, next, text} (text = Texteintrag bei einem Namen, sonst null).
 */
export function placeChord(page, c, chord, { mode = 'diagram', color = 0 } = {}) {
  if (c.kind === 'cell') {
    const L = chordLayout(page.orient, page.size);
    const cell = L.cells[c.index];
    if (!cell) return { strokes: [], next: c };
    const strokes = mode === 'name'
      ? textStrokes(chord.name, cell.cx, cell.top + CHORD.nameY, CHORD.name, color, { align: 'center', p: 170 })
      : chordDiagramStrokes(chord, cell.cx, cell.top, { box: false, color });
    return { strokes, text: mode === 'name' ? makeText('c', chord.name, CHORD.name, strokes) : null, next: { kind: 'cell', index: Math.min(L.cells.length - 1, c.index + 1) } };
  }
  if (c.kind === 'name') {
    const L = tabLayout(page.orient, page.size);
    const x = L.x1 + c.col * L.step, base = L.staves[c.staff] - 45;
    const strokes = textStrokes(chord.name, x - 10, base, 50, color, { p: 170 });
    const span = Math.ceil((textWidth(chord.name, 50) + 60) / L.step);
    let next = { ...c, col: c.col + Math.max(2, span) };
    if (next.col > L.cols) next = c.staff < L.staves.length - 1 ? { ...c, staff: c.staff + 1, col: 1 } : { ...c, col: L.cols };
    return { strokes, text: makeText('c', chord.name, 50, strokes), next };
  }
  const { w } = dimsOf(page);
  if (mode === 'name') {
    const strokes = textStrokes(chord.name, c.x, c.y, 50, color, { p: 170 });
    return { strokes, text: makeText('c', chord.name, 50, strokes), next: { ...c, x: clamp(Math.round(c.x + textWidth(chord.name, 50) + 70), 0, w) } };
  }
  const strokes = chordDiagramStrokes(chord, c.x, c.y, { box: true, color });
  return { strokes, next: { ...c, x: clamp(c.x + 480, 0, w) } };
}

/** Text mit Versalhöhe `cap` linksbündig an der Cursorstelle (Grundlinie); danach eine Zeile tiefer. {strokes, next, text}. */
export function placeText(page, c, text, { cap = 50, color = 0 } = {}) {
  const pt = cursorPoint(page, c);
  const { h } = dimsOf(page);
  const strokes = textStrokes(text, pt.x, pt.y, cap, color, { p: 170 });
  return { strokes, text: makeText('f', text, cap, strokes), next: { kind: 'free', x: pt.x, y: clamp(Math.round(pt.y + cap * 1.9), 0, h) } };
}

// ───────────────────────── Abschnittsnamen (Strophe, Refrain …) ─────────────────────────

export const SECTION_CAP = 30;

/** Zeile für einen Abschnittsnamen zur angetippten Stelle: System (tab) bzw. Kästchenreihe (chord), sonst -1. */
export function sectionRowAt(page, uy) {
  if (page.paper === 'tab') {
    const L = tabLayout(page.orient, page.size);
    const i = L.staves.findIndex((top) => uy <= top + L.staffH + 20);   // der Platz über einem System gehört zu ihm
    return i < 0 ? L.staves.length - 1 : i;
  }
  if (page.paper === 'chord') {
    const L = chordLayout(page.orient, page.size);
    return clamp(Math.floor((uy - CHORD.top) / CHORD.cellH), 0, L.rows - 1);
  }
  return -1;
}

/** Grundlinie links für den Abschnittsnamen einer Zeile {x, y, cap}: über den Akkordnamen, unter dem System davor. */
export function sectionPoint(page, row) {
  if (page.paper === 'tab') {
    const L = tabLayout(page.orient, page.size);
    return L.staves[row] === undefined ? null : { x: L.x1, y: L.staves[row] - 115, cap: SECTION_CAP };
  }
  if (page.paper === 'chord') {
    const L = chordLayout(page.orient, page.size);
    return row >= 0 && row < L.rows ? { x: CHORD.side + 30, y: CHORD.top + row * CHORD.cellH + 38, cap: 30 } : null;
  }
  return null;
}

/** Abschnittsname in seiner Zeile (schrumpft, wenn er nicht auf die Seite passt): {strokes, text, next} oder null. */
export function placeSection(page, row, text, { color = 0 } = {}) {
  const p = sectionPoint(page, row);
  if (!p) return null;
  const { w } = dimsOf(page);
  const cap = Math.min(p.cap, (p.cap * (w - p.x - 60)) / Math.max(1, textWidth(text, p.cap)));
  const strokes = textStrokes(text, p.x, p.y, cap, color, { p: 170 });
  return { strokes, text: makeText('s', text, cap, strokes), next: { kind: 'section', row } };
}

/** „Capo 2“ rechts in der Titelzeile (tab, chord), sonst null. */
export function placeCapo(page, text, { color = 0 } = {}) {
  const z = titleZone(page);
  if (!z) return null;
  const cap = SECTION_CAP;
  const strokes = textStrokes(text, Math.round(z.x1 - textWidth(text, cap)), z.base, cap, color, { p: 170 });
  return { strokes, text: makeText('f', text, cap, strokes) };
}

/** Fertiger Text beliebiger Art an einer Grundlinie (zum Ändern und Verschieben): {strokes, text}. */
export function textAtPoint(kind, text, x, y, cap, color) {
  const strokes = textStrokes(text, x, y, cap, color, { p: 170 });
  return { strokes, text: makeText(kind, text, cap, strokes) };
}

/** Punkt (x, y) eines Cursors in Seiteneinheiten. */
export function cursorPoint(page, c) {
  if (c.kind === 'tab' || c.kind === 'name') {
    const L = tabLayout(page.orient, page.size);
    const x = L.x1 + c.col * L.step;
    return c.kind === 'tab' ? { x, y: L.staves[c.staff] + c.string * L.string } : { x, y: L.staves[c.staff] - 45 };
  }
  if (c.kind === 'section') {   // das System selbst, damit ein Reiterwechsel in derselben Zeile bleibt
    const p = sectionPoint(page, c.row) || { x: 0, y: 0 };
    return page.paper === 'tab' ? { x: p.x + TAB.step, y: p.y + 115 } : { x: p.x, y: p.y };
  }
  if (c.kind === 'cell') {
    const cell = chordLayout(page.orient, page.size).cells[c.index];
    return cell ? { x: cell.cx, y: cell.top + CHORD.nameY } : { x: 0, y: 0 };
  }
  return { x: c.x, y: c.y };
}

// ───────────────────────── Titel und Löschen ─────────────────────────

/**
 * Titelzeile eines Blatts (Tab- und Akkord-Papier, sonst null): x = linker Rand, base = Grundlinie, cap = Schrifthöhe,
 * y0…y1 = Bereich, dessen Striche beim Ändern des Titels ersetzt werden; Antippen oberhalb von `tap` öffnet den Titel.
 */
export function titleZone(page) {
  if (page.paper === 'tab') {
    const L = tabLayout(page.orient, page.size);
    return { x: L.x1, x1: L.x2, base: TAB.titleY - 12, cap: 60, y0: 90, y1: TAB.titleY + 15, tap: TAB.titleY + 5 };
  }
  if (page.paper === 'chord') {
    const { w } = pageDims(page.size, page.orient);
    return { x: 100, x1: w - 100, base: 120, cap: 50, y0: 25, y1: CHORD.top - 2, tap: CHORD.top - 10 };
  }
  return null;
}

/**
 * Titel mittig auf der Titelzeile (Schrift wird kleiner, wenn der Text zu lang ist): {strokes, text} oder null.
 * boxes = Rechtecke anderer Texte der Seite; was davon in der Titelzeile steht (Abschnitt links, Capo rechts), bleibt frei.
 */
export function placeTitle(page, text, { color = 0, boxes = [] } = {}) {
  const z = titleZone(page);
  const t = String(text).trim();
  if (!z || !t) return null;
  const mid = (z.x + z.x1) / 2;
  let a = z.x, b = z.x1;
  for (const [x0, y0, x1, y1] of boxes) {
    if (y1 < z.base - z.cap || y0 > z.base + 12) continue;
    if ((x0 + x1) / 2 < mid) a = Math.max(a, x1 + 40); else b = Math.min(b, x0 - 40);
  }
  if (b - a < 300) { a = z.x; b = z.x1; }   // kein sinnvoller Platz: wie ohne Nachbarn
  const cap = Math.max(24, Math.min(z.cap, (z.cap * (b - a)) / Math.max(1, textWidth(t, z.cap))));
  const w = textWidth(t, cap);
  const x = Math.round(clamp((z.x + z.x1 - w) / 2, a, Math.max(a, b - w)));   // mittig, sonst so nah wie möglich
  const strokes = textStrokes(t, x, z.base, cap, color, { p: 170 });
  return { strokes, text: makeText('t', t, cap, strokes) };
}

/** Nur die Striche eines Titels (ohne Nachbartexte). */
export function titleStrokes(page, text, color = 0) {
  const r = placeTitle(page, text, { color });
  return r ? r.strokes : [];
}

/** Liegt ein Strich ganz auf der Titelzeile? (alte Blätter ohne Texteintrag) */
export function inTitleZone(page, stroke) {
  const z = titleZone(page);
  if (!z) return false;
  const b = bbox(stroke);
  return b[1] >= z.y0 && b[3] <= z.y1;
}

/**
 * Was am Cursor steht: Prüffunktion (Strich → true), z. B. zum Löschen oder Überschreiben einer Note.
 * Tab: Zahl/Zeichen samt weißer Unterbrechung (Mitte nahe der Cursorstelle) und ein Taktstrich durch diese Stelle.
 * Sonst: alle Striche, deren Mitte im Cursor-Rechteck liegt (Akkordbild im Kästchen, Akkordname, Text).
 */
export function cursorHit(page, c, { mode = 'tab' } = {}) {
  const mid = (b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  if (c.kind === 'tab' || (c.kind === 'free' && mode === 'tab')) {
    const p = cursorPoint(page, c);
    return (s) => {
      const b = bbox(s);
      const [cx, cy] = mid(b);
      if (Math.abs(cx - p.x) <= 20 && Math.abs(cy - p.y) <= 14) return true;
      return b[2] - b[0] < 24 && Math.abs(cx - p.x) <= 12 && b[1] <= p.y + 2 && b[3] >= p.y - 2 && b[3] - b[1] > 4 * TAB.string;
    };
  }
  const r = cursorRect(page, c, { mode });
  return (s) => {
    const [cx, cy] = mid(bbox(s));
    return cx >= r[0] && cx <= r[0] + r[2] && cy >= r[1] && cy <= r[1] + r[3];
  };
}

// ───────────────────────── Papier ─────────────────────────

/** Liniensegmente des Tab-Papiers: {lines, strong} (je 4 Zahlen pro Segment). Saitennamen als kräftige Linien. */
export function tabPaper(orient, size) {
  const L = tabLayout(orient, size);
  const lines = [L.x1, TAB.titleY, L.x2, TAB.titleY];   // Titelzeile
  const strong = [];
  for (const top of L.staves) {
    for (let s = 0; s < 6; s++) lines.push(L.x1, top + s * L.string, L.x2, top + s * L.string);
    strong.push(L.x1, top, L.x1, top + L.staffH, L.x2, top, L.x2, top + L.staffH);
    STRING_NAMES.forEach((n, s) => {
      for (const poly of textPolylines(n, L.x1 - 45, top + s * L.string, TAB.label, { align: 'center', valign: 'middle' })) segments(poly, strong);
    });
  }
  return { lines, strong };
}

/** Liniensegmente des Akkord-Papiers: leere Griffbretter (Saiten, Bünde; Sattel kräftig). */
export function chordPaper(orient, size) {
  const L = chordLayout(orient, size);
  const lines = [], strong = [];
  for (const cell of L.cells) {
    const b = chordBox(cell.cx, cell.top);
    for (let i = 0; i < 6; i++) lines.push(b.x0 + i * CHORD.string, b.y0, b.x0 + i * CHORD.string, b.y0 + b.h);
    for (let f = 1; f <= CHORD.frets; f++) lines.push(b.x0, b.y0 + f * CHORD.fret, b.x0 + b.w, b.y0 + f * CHORD.fret);
    strong.push(b.x0, b.y0, b.x0 + b.w, b.y0, b.x0, b.y0 + 3, b.x0 + b.w, b.y0 + 3);
  }
  return { lines, strong };
}

function segments(poly, out) {
  if (poly.length === 2) { out.push(poly[0], poly[1], poly[0] + 1, poly[1]); return; }
  for (let i = 2; i < poly.length; i += 2) out.push(poly[i - 2], poly[i - 1], poly[i], poly[i + 1]);
}

/**
 * Striche fürs Verschieben von Spalten einordnen: [{s, staff, col}]. Ein Akkordname (Texteintrag 'c') über einem System
 * zählt als Ganzes zu der Spalte, über der er beginnt; Abschnittsnamen, Titel und freier Text bleiben stehen (staff -1).
 */
function columnsOf(L, strokes, texts) {
  const unit = new Map();
  for (const t of texts || []) {
    const staff = t.kind === 'c' ? L.staves.findIndex((top) => t.y >= top - 100 && t.y <= top + L.staffH + 20) : -1;
    for (const id of t.ids) unit.set(id, { staff, col: clamp(Math.round((t.x + 10 - L.x1) / L.step), 1, L.cols) });
  }
  return strokes.map((s) => {
    if (unit.has(s.id)) return { s, ...unit.get(s.id) };
    const b = bbox(s);
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    // knapp um das System: loser Text darüber oder darunter wird nicht zerrissen
    const staff = L.staves.findIndex((t) => cy >= t - 20 && cy <= t + L.staffH + 20);
    return { s, staff, col: Math.round((cx - L.x1) / L.step) };
  });
}

function shifted(s, dx, dy) {
  const pts = Int32Array.from(s.pts);
  for (let i = 0; i < pts.length; i += 3) { pts[i] += dx; pts[i + 1] += dy; }
  const c = { id: s.id, type: s.type, color: s.color, width: s.width, pts };
  if (s.layer) c.layer = s.layer;
  return c;
}

/** Texteinträge, deren Striche alle in `strokes` sind (wandern mit auf die Nachbarseite). */
function textsWithin(texts, strokes) {
  const have = new Set(strokes.map((s) => s.id));
  return (texts || []).filter((t) => t.entry.n.every((id) => have.has(id))).map((t) => t.entry);
}

/**
 * Lücke einfügen: im Tab-System des Cursors rückt alles ab der Cursorspalte eine Spalte nach rechts. Was dabei über die
 * letzte Spalte hinausgeht, wandert an den Anfang des nächsten Systems, dessen Inhalt dafür ebenfalls eine Spalte rückt
 * (fortlaufend, bis nichts mehr überläuft). strokes = alle Striche der Seite, texts = ihre Texte (texts.js liveTexts).
 * Rückgabe {ids: Set der verschobenen Strich-IDs, add: verschobene Kopien, spill: was aus dem letzten System überläuft –
 * schon auf System 1, Spalte 1 umgerechnet, für die nächste Seite (dort mit gapShift(…, {staff 0, col 1}) Platz machen),
 * spillTexts: Texteinträge dazu} oder null (kein Tab-Cursor).
 */
export function gapShift(page, c, strokes, texts = []) {
  if (!c || c.kind !== 'tab' || page.paper !== 'tab') return null;
  const L = tabLayout(page.orient, page.size);
  const info = columnsOf(L, strokes, texts);
  const ids = new Set(), add = [], spill = [];
  let staff = c.staff, from = c.col;
  for (;;) {
    let over = false;
    for (const it of info) {
      if (it.staff !== staff || it.col < from) continue;
      ids.add(it.s.id);
      if (it.col + 1 <= L.cols) { add.push(shifted(it.s, L.step, 0)); continue; }
      over = true;
      if (staff < L.staves.length - 1) add.push(shifted(it.s, (1 - it.col) * L.step, L.staves[staff + 1] - L.staves[staff]));
      else spill.push(shifted(it.s, (1 - it.col) * L.step, L.staves[0] - L.staves[staff]));
    }
    if (!over || staff >= L.staves.length - 1) break;
    staff++; from = 1;
  }
  return { ids, add, spill, spillTexts: textsWithin(texts, spill) };
}

/**
 * Lücke schließen (Gegenstück zu gapShift): die Cursorspalte muss im System leer sein (auch kein Akkordname darüber);
 * alles rechts davon rückt eine Spalte nach links. War das System bis zur letzten Spalte voll, rückt Spalte 1 des nächsten
 * Systems in die letzte Spalte nach (und dessen Rest nach links) – fortlaufend wie beim Einfügen.
 * continued: true = Fortsetzung von der Seite davor (System 1, Spalte 1 wandert dorthin: up, umgerechnet aufs letzte System).
 * Rückgabe {ids, add, up, upTexts, full (letztes System war voll → auf der nächsten Seite weitermachen)} | {err} | null.
 */
export function gapClose(page, c, strokes, { continued = false, texts = [] } = {}) {
  if (page.paper !== 'tab' || (!continued && (!c || c.kind !== 'tab'))) return null;
  const L = tabLayout(page.orient, page.size);
  const last = L.staves.length - 1;
  const info = columnsOf(L, strokes, texts);
  let staff = continued ? 0 : c.staff, from = continued ? 1 : c.col;
  if (!continued && info.some((it) => it.staff === staff && it.col === from)) return { err: 'notEmpty' };
  const ids = new Set(), add = [], up = [];
  let full = false;
  for (let first = !continued; ; first = false) {
    full = info.some((it) => it.staff === staff && it.col >= L.cols);
    for (const it of info) {
      if (it.staff !== staff || it.col < from) continue;
      ids.add(it.s.id);
      if (it.col > from || first) add.push(shifted(it.s, -L.step, 0));
      else if (staff > 0) add.push(shifted(it.s, (L.cols - it.col) * L.step, L.staves[staff - 1] - L.staves[staff]));
      else up.push(shifted(it.s, (L.cols - it.col) * L.step, L.staves[last] - L.staves[0]));
    }
    if (!full || staff >= last) break;
    staff++; from = 1;
  }
  return { ids, add, up, upTexts: textsWithin(texts, up), full: full && staff === last };
}

