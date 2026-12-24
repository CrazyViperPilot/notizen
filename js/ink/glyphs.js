// Einfache Strich-Schrift (Einlinien-Schrift) für Text, der als Stiftstriche auf die Seite gesetzt wird: Bundzahlen der
// Gitarrentabs, Akkordnamen, Saitennamen auf dem Tab-Papier, Titel (js/ink/guitar.js, js/ink/paper.js).
//
// Jede Glyphe ist eine Liste von Polylinien in einem Raster: Versalhöhe 6 (y = 0 oben, y = 6 Grundlinie), x-Höhe ab y = 2,
// Unterlängen bis y = 8. `w` = Breite der Glyphe im selben Raster; zwischen zwei Glyphen liegt GAP.
// Eine Polylinie mit nur einem Punkt ist ein Punkt (i-Punkt, Doppelpunkt, Umlaut).

const GAP = 1.1;
const SPACE = 2.6;

/** Punkte eines Ellipsenbogens (Mittelpunkt cx, cy; Radien rx, ry) von Winkel a0 bis a1 in Grad (y nach unten: 270° = oben). */
function arc(cx, cy, rx, ry, a0, a1) {
  const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / 15));
  const out = [];
  for (let i = 0; i <= n; i++) {
    const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
    out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return out;
}

const ring = (cx, cy, rx, ry) => arc(cx, cy, rx, ry, 0, 360);
const cat = (...parts) => parts.flat();   // Teilstücke (Punkte oder Punktlisten) zu einer Polylinie
const dots = (y, ...xs) => xs.map((x) => [[x, y]]);

// Grundformen der Kleinbuchstaben (x-Höhe 2…6)
const bowl = (w = 3.5) => ring(w / 2, 4, w / 2, 2);

const G = {
  // Ziffern
  '0': { w: 4, p: [ring(2, 3, 2, 3)] },
  '1': { w: 3, p: [[[0.6, 1.3], [2, 0], [2, 6]]] },
  '2': { w: 4, p: [cat(arc(2, 2, 2, 2, 200, 390), [[0, 6], [4, 6]])] },
  '3': { w: 4, p: [cat(arc(2, 1.5, 1.9, 1.5, 200, 450), arc(2, 4.5, 2, 1.5, 270, 520))] },
  '4': { w: 4, p: [[[3, 6], [3, 0], [0, 4.2], [4, 4.2]]] },
  '5': { w: 4, p: [cat([[3.6, 0], [0.6, 0], [0.5, 2.6]], arc(2, 4, 2, 2, 225, 520))] },
  '6': { w: 4, p: [cat(arc(3, 4, 3, 4, 285, 180), arc(2, 4, 2, 2, 180, 540))] },
  '7': { w: 4, p: [[[0, 0], [4, 0], [1.4, 6]]] },
  '8': { w: 4, p: [ring(2, 1.5, 1.7, 1.5), ring(2, 4.4, 2, 1.6)] },
  '9': { w: 4, p: [cat(arc(2, 2, 2, 2, 0, 360), arc(1, 2, 3, 4, 0, 105))] },

  // Großbuchstaben
  A: { w: 4.4, p: [[[0, 6], [2.2, 0], [4.4, 6]], [[0.8, 4], [3.6, 4]]] },
  B: { w: 4, p: [cat([[0, 3], [0, 0], [2.5, 0]], arc(2.5, 1.5, 1.3, 1.5, 270, 450), [[0, 3]]),
    cat([[0, 3], [2.6, 3]], arc(2.6, 4.5, 1.4, 1.5, 270, 450), [[0, 6], [0, 3]])] },
  C: { w: 4.2, p: [arc(2.3, 3, 2.2, 3, 320, 40)] },
  D: { w: 4.2, p: [cat([[0, 0], [0, 6], [1.6, 6]], arc(1.6, 3, 2.6, 3, 90, -90), [[0, 0]])] },
  E: { w: 3.8, p: [[[3.8, 0], [0, 0], [0, 6], [3.8, 6]], [[0, 3], [3, 3]]] },
  F: { w: 3.6, p: [[[3.6, 0], [0, 0], [0, 6]], [[0, 3], [2.9, 3]]] },
  G: { w: 4.4, p: [cat(arc(2.3, 3, 2.2, 3, 315, 0), [[2.6, 3]])] },
  H: { w: 4, p: [[[0, 0], [0, 6]], [[4, 0], [4, 6]], [[0, 3], [4, 3]]] },
  I: { w: 2, p: [[[0, 0], [2, 0]], [[1, 0], [1, 6]], [[0, 6], [2, 6]]] },
  J: { w: 3.2, p: [cat([[3.2, 0], [3.2, 4.4]], arc(1.6, 4.4, 1.6, 1.6, 0, 180))] },
  K: { w: 4, p: [[[0, 0], [0, 6]], [[3.8, 0], [0, 3.8]], [[1.4, 2.6], [4, 6]]] },
  L: { w: 3.5, p: [[[0, 0], [0, 6], [3.5, 6]]] },
  M: { w: 5, p: [[[0, 6], [0, 0], [2.5, 4], [5, 0], [5, 6]]] },
  N: { w: 4, p: [[[0, 6], [0, 0], [4, 6], [4, 0]]] },
  O: { w: 4.6, p: [ring(2.3, 3, 2.3, 3)] },
  P: { w: 3.9, p: [cat([[0, 6], [0, 0], [2.4, 0]], arc(2.4, 1.6, 1.5, 1.6, 270, 450), [[0, 3.2]])] },
  Q: { w: 4.6, p: [ring(2.3, 3, 2.3, 3), [[2.8, 4.4], [4.7, 6.3]]] },
  R: { w: 4, p: [cat([[0, 6], [0, 0], [2.4, 0]], arc(2.4, 1.6, 1.5, 1.6, 270, 450), [[0, 3.2]]), [[2, 3.2], [4, 6]]] },
  S: { w: 4, p: [cat(arc(2, 1.5, 1.9, 1.5, 340, 90), arc(2, 4.5, 2, 1.5, 270, 520))] },
  T: { w: 4.2, p: [[[0, 0], [4.2, 0]], [[2.1, 0], [2.1, 6]]] },
  U: { w: 4, p: [cat([[0, 0], [0, 4]], arc(2, 4, 2, 2, 180, 0), [[4, 0]])] },
  V: { w: 4.4, p: [[[0, 0], [2.2, 6], [4.4, 0]]] },
  W: { w: 5.6, p: [[[0, 0], [1.4, 6], [2.8, 1.8], [4.2, 6], [5.6, 0]]] },
  X: { w: 4, p: [[[0, 0], [4, 6]], [[4, 0], [0, 6]]] },
  Y: { w: 4.2, p: [[[0, 0], [2.1, 3], [4.2, 0]], [[2.1, 3], [2.1, 6]]] },
  Z: { w: 4, p: [[[0, 0], [4, 0], [0, 6], [4, 6]]] },

  // Kleinbuchstaben
  a: { w: 3.5, p: [bowl(), [[3.5, 2], [3.5, 6]]] },
  b: { w: 3.5, p: [[[0, 0], [0, 6]], bowl()] },
  c: { w: 3.4, p: [arc(1.8, 4, 1.8, 2, 320, 40)] },
  d: { w: 3.5, p: [bowl(), [[3.5, 0], [3.5, 6]]] },
  e: { w: 3.5, p: [cat([[0, 4], [3.5, 4]], arc(1.75, 4, 1.75, 2, 360, 40))] },
  f: { w: 2.8, p: [cat(arc(2.4, 1.2, 1.1, 1.2, 330, 180), [[1.3, 6]]), [[0.2, 2.4], [2.6, 2.4]]] },
  g: { w: 3.5, p: [bowl(), cat([[3.5, 2], [3.5, 6.4]], arc(1.75, 6.4, 1.75, 1.6, 0, 160))] },
  h: { w: 3.5, p: [[[0, 0], [0, 6]], cat(arc(1.75, 3.8, 1.75, 1.8, 180, 360), [[3.5, 6]])] },
  i: { w: 1, p: [[[0.5, 2], [0.5, 6]], ...dots(0.7, 0.5)] },
  j: { w: 2, p: [[[1.5, 2], [1.5, 7], [0.9, 7.8], [0, 7.6]], ...dots(0.7, 1.5)] },
  k: { w: 3.3, p: [[[0, 0], [0, 6]], [[3, 2], [0, 4.4]], [[1.1, 3.6], [3.3, 6]]] },
  l: { w: 1, p: [[[0.5, 0], [0.5, 6]]] },
  m: { w: 5, p: [[[0, 2], [0, 6]], cat(arc(1.25, 3.4, 1.25, 1.4, 180, 360), [[2.5, 6]]),
    cat(arc(3.75, 3.4, 1.25, 1.4, 180, 360), [[5, 6]])] },
  n: { w: 3.5, p: [[[0, 2], [0, 6]], cat(arc(1.75, 3.8, 1.75, 1.8, 180, 360), [[3.5, 6]])] },
  o: { w: 3.6, p: [ring(1.8, 4, 1.8, 2)] },
  p: { w: 3.5, p: [[[0, 2], [0, 8]], bowl()] },
  q: { w: 3.5, p: [bowl(), [[3.5, 2], [3.5, 8]]] },
  r: { w: 2.8, p: [[[0, 2], [0, 6]], arc(2, 4, 2, 2, 180, 290)] },
  s: { w: 3.2, p: [cat(arc(1.6, 3, 1.5, 1, 340, 90), arc(1.6, 5, 1.6, 1, 270, 520))] },
  t: { w: 2.6, p: [[[1, 0.6], [1, 5.3], [1.6, 6], [2.6, 5.8]], [[0, 2], [2.4, 2]]] },
  u: { w: 3.5, p: [cat([[0, 2], [0, 4.2]], arc(1.75, 4.2, 1.75, 1.8, 180, 0)), [[3.5, 2], [3.5, 6]]] },
  v: { w: 3.5, p: [[[0, 2], [1.75, 6], [3.5, 2]]] },
  w: { w: 4.6, p: [[[0, 2], [1.15, 6], [2.3, 3], [3.45, 6], [4.6, 2]]] },
  x: { w: 3.4, p: [[[0, 2], [3.4, 6]], [[3.4, 2], [0, 6]]] },
  y: { w: 3.5, p: [[[0, 2], [1.75, 6]], [[3.5, 2], [1.75, 6], [0.8, 8]]] },
  z: { w: 3.4, p: [[[0, 2], [3.4, 2], [0, 6], [3.4, 6]]] },
  ß: { w: 3.4, p: [[[0, 6], [0, 1.4], [0.6, 0.2], [1.8, 0], [2.8, 0.7], [2.7, 2], [1.4, 2.8], [3.1, 3.6], [3.4, 5], [2.5, 6], [1.3, 5.9]]] },

  // Satzzeichen und Gitarren-Zeichen
  ' ': { w: SPACE, p: [] },
  '.': { w: 1, p: dots(6, 0.5) },
  ',': { w: 1, p: [[[0.7, 5.8], [0.2, 7]]] },
  ':': { w: 1, p: dots(2.8, 0.5).concat(dots(6, 0.5)) },
  ';': { w: 1, p: [...dots(2.8, 0.6), [[0.7, 5.8], [0.2, 7]]] },
  '!': { w: 1, p: [[[0.5, 0], [0.5, 4.3]], ...dots(6, 0.5)] },
  '?': { w: 3.4, p: [cat(arc(1.7, 1.5, 1.7, 1.5, 190, 450), [[1.7, 4.2]]), ...dots(6, 1.7)] },
  '-': { w: 2.4, p: [[[0, 3.6], [2.4, 3.6]]] },
  '–': { w: 3.6, p: [[[0, 3.6], [3.6, 3.6]]] },
  '+': { w: 3.6, p: [[[0, 3.4], [3.6, 3.4]], [[1.8, 1.6], [1.8, 5.2]]] },
  '−': { w: 3.6, p: [[[0, 3.4], [3.6, 3.4]]] },
  '=': { w: 3.6, p: [[[0, 2.6], [3.6, 2.6]], [[0, 4.4], [3.6, 4.4]]] },
  '·': { w: 1.2, p: dots(3.4, 0.6) },
  '×': { w: 3.4, p: [[[0.2, 1.8], [3.2, 5]], [[3.2, 1.8], [0.2, 5]]] },
  '…': { w: 4, p: [...dots(6, 0.5), ...dots(6, 2), ...dots(6, 3.5)] },
  '/': { w: 3, p: [[[0, 6.5], [3, -0.5]]] },
  '\\': { w: 3, p: [[[0, -0.5], [3, 6.5]]] },
  '|': { w: 1, p: [[[0.5, -0.5], [0.5, 6.5]]] },
  '(': { w: 1.6, p: [arc(2.6, 3, 2.4, 3.8, 230, 130)] },
  ')': { w: 1.6, p: [arc(-1, 3, 2.4, 3.8, -50, 50)] },
  '#': { w: 4, p: [[[1.3, 0.4], [0.9, 6]], [[3.1, 0.4], [2.7, 6]], [[0, 2], [4, 2]], [[0, 4.2], [4, 4.2]]] },
  '~': { w: 4, p: [cat(arc(1, 3.6, 1, 0.8, 180, 360), arc(3, 3.6, 1, 0.8, 180, 0))] },
  "'": { w: 1, p: [[[0.5, 0], [0.5, 1.8]]] },
  '"': { w: 2, p: [[[0.4, 0], [0.4, 1.8]], [[1.6, 0], [1.6, 1.8]]] },
  '&': { w: 4, p: [[[4, 6], [1, 2], [1, 0.8], [1.8, 0], [2.6, 0.8], [2.4, 1.8], [0.4, 3.6], [0.2, 5], [1.2, 6], [2.6, 5.6], [4, 3.6]]] },
  '°': { w: 1.6, p: [ring(0.8, 0.8, 0.8, 0.8)] },
  '%': { w: 4.6, p: [[[4.2, 0], [0.4, 6]], ring(1, 1.2, 1, 1.2), ring(3.6, 4.8, 1, 1.2)] },
  '*': { w: 2.6, p: [[[1.3, 0], [1.3, 2.8]], [[0.1, 0.7], [2.5, 2.1]], [[2.5, 0.7], [0.1, 2.1]]] },
  '[': { w: 1.5, p: [[[1.5, -0.6], [0.2, -0.6], [0.2, 6.6], [1.5, 6.6]]] },
  ']': { w: 1.5, p: [[[0, -0.6], [1.3, -0.6], [1.3, 6.6], [0, 6.6]]] },
  '_': { w: 3.6, p: [[[0, 7], [3.6, 7]]] },
  '@': { w: 6, p: [ring(3, 3.4, 1.3, 1.5), cat([[4.3, 2], [4.3, 4.2]], arc(5, 4.2, 0.7, 0.8, 180, 0), arc(3, 3.2, 3, 3.4, 0, -290))] },
  '€': { w: 4.4, p: [arc(2.6, 3, 2.1, 3, 315, 45), [[0, 2.3], [3.4, 2.3]], [[0, 3.7], [3, 3.7]]] },
  '<': { w: 3.4, p: [[[3.2, 1.4], [0.2, 3.6], [3.2, 5.8]]] },
  '>': { w: 3.4, p: [[[0.2, 1.4], [3.2, 3.6], [0.2, 5.8]]] },
  // Vorzeichen (Akkordnamen wie F♯m, B♭)
  '♯': { w: 3, p: [[[0.9, 0.4], [0.9, 6.4]], [[2.1, -0.2], [2.1, 5.8]], [[0, 2.5], [3, 1.7]], [[0, 4.5], [3, 3.7]]] },
  '♭': { w: 2.4, p: [cat([[0.2, -0.4], [0.2, 6]], [[1.6, 5], [2.3, 3.9], [2, 3], [1.2, 2.9], [0.2, 3.7]])] },
};

// Umlaute: Grundbuchstabe mit zwei Punkten
for (const [u, base, y] of [['Ä', 'A', -1.1], ['Ö', 'O', -1.1], ['Ü', 'U', -1.1], ['ä', 'a', 0.8], ['ö', 'o', 0.8], ['ü', 'u', 0.8]]) {
  const b = G[base];
  const x0 = b.w / 2 - 0.9, x1 = b.w / 2 + 0.9;
  G[u] = { w: b.w, p: [...b.p, ...dots(y, x0, x1)] };
}

// Akzente über dem Grundbuchstaben (Oberkante top) und die Cedille darunter
const ACCENTS = {
  '´': (x, y) => [[x - 0.5, y], [x + 0.6, y - 1.1]],
  '`': (x, y) => [[x + 0.5, y], [x - 0.6, y - 1.1]],
  '^': (x, y) => [[x - 0.9, y], [x, y - 1.1], [x + 0.9, y]],
  '~': (x, y) => [[x - 1.1, y - 0.2], [x - 0.5, y - 0.8], [x + 0.5, y - 0.2], [x + 1.1, y - 0.8]],
  '¸': (x) => [[x, 6], [x + 0.2, 6.7], [x + 0.7, 7.1], [x + 0.2, 7.7], [x - 0.5, 7.6]],
};
for (const [ch, base, acc] of [
  ['é', 'e', '´'], ['è', 'e', '`'], ['ê', 'e', '^'], ['á', 'a', '´'], ['à', 'a', '`'], ['â', 'a', '^'], ['ñ', 'n', '~'], ['ç', 'c', '¸'],
  ['É', 'E', '´'], ['È', 'E', '`'], ['Ê', 'E', '^'], ['Á', 'A', '´'], ['À', 'A', '`'], ['Â', 'A', '^'], ['Ñ', 'N', '~'], ['Ç', 'C', '¸'],
]) {
  const b = G[base];
  const upper = base === base.toUpperCase();
  G[ch] = { w: b.w, p: [...b.p, ACCENTS[acc](b.w / 2, upper ? -0.8 : 1.2)] };
}

// Typografische Zeichen (setzt die Bildschirmtastatur von selbst) → vorhandene Glyphen
const SAME = {
  '’': "'", '‘': "'", '‚': ',', '´': "'", '`': "'", '“': '"', '”': '"', '„': '"', '«': '"', '»': '"', '—': '–', '‑': '-', '\u00a0': ' ',
};
const has = (ch) => Object.prototype.hasOwnProperty.call(G, ch);

/** Kann die Schrift dieses Zeichen darstellen? */
export const hasGlyph = (ch) => has(ch) || (Object.prototype.hasOwnProperty.call(SAME, ch) && has(SAME[ch]));

/** Zeichen eines Texts, die sich nicht setzen lassen (jedes einmal), z. B. Emojis. */
export const missingGlyphs = (text) => [...new Set([...String(text).normalize('NFC')])].filter((ch) => !hasGlyph(ch));

/** Glyphe eines Zeichens (Unbekanntes → „?“). */
function glyph(ch) {
  return has(ch) ? G[ch] : G[SAME[ch]] || G['?'];
}

/** Breite eines Texts in Raster-Einheiten (ohne Abstand nach dem letzten Zeichen). */
function rasterWidth(text) {
  let w = 0;
  const chars = [...String(text).normalize('NFC')];
  chars.forEach((ch, i) => { w += glyph(ch).w + (i < chars.length - 1 ? GAP : 0); });
  return w;
}

/** Breite eines Texts in Seiteneinheiten bei Versalhöhe `cap`. */
export function textWidth(text, cap) {
  return (rasterWidth(text) * cap) / 6;
}

/**
 * Polylinien eines Texts in Seiteneinheiten: [[x0, y0, x1, y1, …], …] (gerundet).
 * (x, y) = Bezugspunkt auf der Grundlinie; align 'left' | 'center' | 'right' bezieht sich auf x.
 * valign 'base' (y = Grundlinie) oder 'middle' (y = Mitte der Versalhöhe, für Zahlen auf einer Saite).
 */
export function textPolylines(text, x, y, cap, { align = 'left', valign = 'base' } = {}) {
  const u = cap / 6;
  const total = rasterWidth(text) * u;
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  const by = valign === 'middle' ? y + cap / 2 : y;   // Grundlinie
  const top = by - cap;
  const out = [];
  for (const ch of String(text).normalize('NFC')) {
    const g = glyph(ch);
    for (const line of g.p) {
      const pts = [];
      for (const [gx, gy] of line) pts.push(Math.round(cx + gx * u), Math.round(top + gy * u));
      out.push(pts);
    }
    cx += (g.w + GAP) * u;
  }
  return out;
}
