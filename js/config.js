// Shared constants. Page units: 0.1 mm.

/** App-Version (im ⋯-Menü). Bei jedem Release mit CACHE_NAME in sw.js hochzählen (test/js/sw.test.mjs prüft das). */
export const APP_VERSION = '29';
export const APP_DATE = '2026-12-06';

export const PAGE = { p: { w: 2100, h: 2970 }, l: { w: 2970, h: 2100 } };   // DIN A4
/** Seitenformate (Hochformat, 0,1 mm). Seiten ohne `size` (ältere Daten) sind A4. */
export const PAGE_SIZES = ['a4', 'a5', 'a3'];
export const SIZE_NAMES = { a4: 'DIN A4', a5: 'DIN A5', a3: 'DIN A3' };
const SIZE_DIMS = { a4: [2100, 2970], a5: [1480, 2100], a3: [2970, 4200] };
/** {w, h} einer Seite in 0,1 mm für Format und Ausrichtung ('p' | 'l'); Unbekanntes → A4 bzw. Hochformat. */
export function pageDims(size, orient) {
  const [a, b] = SIZE_DIMS[size] || SIZE_DIMS.a4;
  return orient === 'l' ? { w: b, h: a } : { w: a, h: b };
}
/** Normalisiertes Format einer Seite. */
export const sizeOf = (page) => (page && PAGE_SIZES.includes(page.size) ? page.size : 'a4');
export const PAPERS = ['blank', 'lined', 'grid', 'dotted', 'vocab', 'lin1', 'lin2', 'lin3', 'lin4', 'math', 'coord', 'mm', 'music', 'iso', 'tab', 'chord'];
export const PAPER_NAMES = {
  blank: 'Blanko', lined: 'Liniert', grid: 'Kariert', dotted: 'Gepunktet', vocab: 'Vokabeln',
  lin1: 'Lineatur 1', lin2: 'Lineatur 2', lin3: 'Lineatur 3', lin4: 'Lineatur 4', math: 'Rechenkästchen mit Rand',
  coord: 'Koordinatensystem', mm: 'Millimeterpapier', music: 'Notenlinien', iso: 'Isometriepapier',
  tab: 'Gitarrentabs', chord: 'Akkorde (Gitarre)',
};

export const PEN_COLORS = ['#1a1a1a', '#1f3a93', '#c0392b', '#1e8449', '#e67e22', '#7d3c98'];
export const PEN_COLOR_NAMES = ['Schwarz', 'Dunkelblau', 'Rot', 'Grün', 'Orange', 'Lila'];
/** A stroke color is an index into PEN_COLORS/HL_COLORS or a custom "#rrggbb". */
export const isHexColor = (c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
export const penColor = (c) => (isHexColor(c) ? c : PEN_COLORS[c] || PEN_COLORS[0]);
export const hlColor = (c) => (isHexColor(c) ? c : HL_COLORS[c] || HL_COLORS[0]);
/** Startfarben der 3 eigenen Farbslots (Werkzeugleiste): Stift und Bleistift bzw. Textmarker. Absichtlich nicht in der Palette. */
export const DEFAULT_CUSTOM_COLORS = ['#0a8f8f', '#8e5a2b', '#d81b60'];
export const DEFAULT_CUSTOM_HL_COLORS = ['#ffb000', '#5ec8ff', '#c39bff'];

export const PEN_WIDTHS = [4, 7, 12];                 // base diameter in 0.1 mm
export const PEN_WIDTH_NAMES = ['Fein', 'Mittel', 'Dick'];
export const HL_COLORS = ['#ffe600', '#7dff6b', '#ff7ad9'];
export const HL_COLOR_NAMES = ['Gelb', 'Grün', 'Pink'];
export const HL_WIDTH = 50;
export const HL_ALPHA = 0.35;
/** Bleistift (Schraffur): Deckkraft eines Strichs; übereinander gemalt wird es dunkler. */
export const PENCIL_ALPHA = 0.45;

export const PAPER_STYLE = {
  lineColor: '#b8c7dd',
  dotColor: '#8f9db0',
  marginColor: '#e7a3a3',
  lined: 80,      // line spacing
  linedTop: 300,  // first line
  grid: 50,
  dotted: 50,
  margin: 250,    // left margin line on lined paper
  vocabTop: 300,  // vocab: first line (above it: room for a heading), then every `lined`
  vocabSplit: 0.47, // vocab: divider word | translation (share of page width)
  vocabCheck: 170,  // vocab: width of the tick column on the right
  bandColor: '#e6f4e1', // getönte Schreibband-Flächen (Lineatur 1 und 2)
};

// Schul-Lineaturen (Maße in 0,1 mm). Angelehnt an Schulhefte, an echte Hefte anpassbar.
// lin1–3: Schreibzeilen aus Ober-, Mittel-, Grund- und Unterlinie; band = Abstand zwischen zwei Linien,
// gap = Zwischenraum zur nächsten Zeile, tint = Mittelband getönt. lin4: Linien im Abstand `line`.
// top = erste Linie, mathMargin = Randlinien bei „Rechenkästchen mit Rand“ (links und rechts).
export const LINEATUR = {
  lin1: { band: 50, gap: 40, tint: true },
  lin2: { band: 40, gap: 35, tint: true },
  lin3: { band: 30, gap: 30, tint: false },
  lin4: { line: 90 },
  top: 250,
  mathMargin: 150,
};

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 4;
export const PAGE_GAP = 16;     // CSS px between pages at zoom 1
export const PAGE_PAD = 16;     // CSS px around pages at zoom 1
export const ERASER_RADIUS = 12; // CSS px on screen
export const UNDO_LIMIT = 100;
export const SAVE_DELAY = 400;  // ms, debounce of the 'strokes' event per page
