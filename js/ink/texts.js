// Gesetzte Texte einer Seite (docs/ARCHITEKTUR.md 16.4): Abschnittsnamen, Akkordnamen, freier Text und Titel des Gitarren-
// Werkzeugs bleiben als Text greifbar. Reine Logik ohne DOM.
//
// Die Darstellung sind gewöhnliche Striche (ink/glyphs.js). Dazu steht in meta.texts je Text ein Eintrag
//   {i: id, t: Text, k: Art ('s' Abschnitt, 'c' Akkordname, 'f' frei, 't' Titel), c: Schrifthöhe, n: [Strich-ids]}
// in der Reihenfolge der Schriftzüge. Lage, Größe und Farbe stehen NICHT im Eintrag, sie ergeben sich aus den Strichen.
// Ein Eintrag gilt nur, solange seine Striche vollständig sind und noch genau so aussehen wie der Text (verschoben oder
// gleichmäßig skaliert ist erlaubt). Teilweise radiert, gedreht oder zerrissen → es sind einfach wieder Striche. So kann
// kein Eintrag etwas Falsches behaupten, egal ob Lasso, Radierer, Rückgängig, Abgleich oder ein altes Gerät gearbeitet hat.

import { strokeId } from './codec.js';
import { textPolylines } from './glyphs.js';
import { bbox } from './stroke.js';

export const TEXT_KINDS = ['s', 'c', 'f', 't'];
export const TEXT_MAX = 120;          // Zeichen je Text
const LIST_MAX = 400;                 // Texte je Seite
const TOLERANCE = 3;                  // erlaubte Abweichung je Punkt in Seiteneinheiten (Rundung beim Skalieren)
/** Obergrenze für die Texteinträge einer Seite (meta insgesamt höchstens 32 KB, dort stehen auch Ebenen, Lernstand …). */
export const TEXTS_JSON_MAX = 24000;

/** Neuer Eintrag für frisch gesetzte Striche (Reihenfolge wie von textPolylines). */
export function makeText(kind, text, cap, strokes) {
  return { i: strokeId(), t: String(text), k: kind, c: Math.round(cap * 100) / 100, n: strokes.map((s) => s.id) };
}

/** meta.texts (Speicherform) bereinigen; Kaputtes fällt weg. */
export function cleanTexts(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const o of v) {
    if (out.length >= LIST_MAX) break;
    if (!o || typeof o.i !== 'string' || typeof o.t !== 'string' || !o.t || o.t.length > TEXT_MAX || !TEXT_KINDS.includes(o.k)) continue;
    if (!Array.isArray(o.n) || !o.n.length || !o.n.every((x) => typeof x === 'string')) continue;
    out.push({ i: o.i, t: o.t, k: o.k, c: Number.isFinite(o.c) && o.c > 0 ? o.c : 34, n: o.n.slice() });
  }
  return out;
}

/** Umschließendes Rechteck [x0, y0, x1, y1] von Strichen. */
export function boxOf(strokes) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) {
    const b = bbox(s);
    x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]);
  }
  return [x0, y0, x1, y1];
}

/** Sehen diese Striche (in Reihenfolge) noch aus wie der Text? → {x, y, cap} (Grundlinie links) oder null. */
export function fitText(text, strokes, capHint = 34) {
  const REF = 600;                                // große Vorlage, damit die Rundung nicht zählt
  const tpl = textPolylines(text, 0, 0, REF);
  if (!tpl.length || tpl.length !== strokes.length) return null;
  let ax0 = Infinity, ax1 = -Infinity, ay0 = Infinity, ay1 = -Infinity;
  let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
  for (let k = 0; k < tpl.length; k++) {
    const a = tpl[k], b = strokes[k] && strokes[k].pts;
    if (!b || b.length / 3 !== a.length / 2) return null;
    for (let i = 0, j = 0; i < a.length; i += 2, j += 3) {
      ax0 = Math.min(ax0, a[i]); ax1 = Math.max(ax1, a[i]); ay0 = Math.min(ay0, a[i + 1]); ay1 = Math.max(ay1, a[i + 1]);
      bx0 = Math.min(bx0, b[j]); bx1 = Math.max(bx1, b[j]); by0 = Math.min(by0, b[j + 1]); by1 = Math.max(by1, b[j + 1]);
    }
  }
  const aw = ax1 - ax0, ah = ay1 - ay0;
  const f = Math.max(aw, ah) < 1 ? capHint / REF : aw >= ah ? (bx1 - bx0) / aw : (by1 - by0) / ah;
  if (!(f > 0)) return null;
  // Lage = mittlere Abweichung aller Punkte (die Rundung der einzelnen Punkte mittelt sich heraus)
  let x = 0, y = 0, n = 0;
  for (let k = 0; k < tpl.length; k++) {
    const a = tpl[k], b = strokes[k].pts;
    for (let i = 0, j = 0; i < a.length; i += 2, j += 3) { x += b[j] - a[i] * f; y += b[j + 1] - a[i + 1] * f; n++; }
  }
  x /= n; y /= n;
  for (let k = 0; k < tpl.length; k++) {
    const a = tpl[k], b = strokes[k].pts;
    for (let i = 0, j = 0; i < a.length; i += 2, j += 3) {
      if (Math.abs(a[i] * f + x - b[j]) > TOLERANCE || Math.abs(a[i + 1] * f + y - b[j + 1]) > TOLERANCE) return null;
    }
  }
  return { x: Math.round(x), y: Math.round(y), cap: f * REF };
}

/**
 * Gültige Texte einer Seite: [{id, text, kind, x, y, cap, box, color, layer, strokes, ids: Set, entry}].
 * Jeder Strich gehört höchstens zu einem Text (der jüngste Eintrag gewinnt).
 */
export function liveTexts(entries, strokes) {
  if (!entries || !entries.length) return [];
  const byId = new Map(strokes.map((s) => [s.id, s]));
  const used = new Set();
  const out = [];
  for (let k = entries.length - 1; k >= 0; k--) {
    const e = entries[k];
    const list = e.n.map((id) => byId.get(id));
    if (!list.length || list.some((s) => !s || used.has(s.id))) continue;
    const at = fitText(e.t, list, e.c);
    if (!at) continue;
    for (const s of list) used.add(s.id);
    out.push({ id: e.i, text: e.t, kind: e.k, ...at, box: boxOf(list), color: list[0].color, layer: list[0].layer || null, strokes: list, ids: new Set(e.n), entry: e });
  }
  return out.reverse();
}

/** Speicherform für meta.texts: nur gültige Einträge, null = keine. Passt es nicht ins Limit, fallen die ältesten weg. */
export function serializeTexts(entries, strokes) {
  let list = liveTexts(entries, strokes).map((t) => ({ ...t.entry, c: Math.round(t.cap * 100) / 100 }));
  if (list.length > LIST_MAX) list = list.slice(-LIST_MAX);
  while (list.length && JSON.stringify(list).length > TEXTS_JSON_MAX) list = list.slice(Math.ceil(list.length / 10));
  return list.length ? list : null;
}

/**
 * Titel der Seite nach den Texteinträgen: der jüngste Titel, von dem noch Striche da sind; null = Titel ist weg;
 * undefined = die Seite kennt keinen Titel-Eintrag (altes Blatt), dann bleibt meta.title unangetastet.
 */
export function titleOf(entries, strokes) {
  const list = (entries || []).filter((e) => e.k === 't');
  if (!list.length) return undefined;
  const have = new Set(strokes.map((s) => s.id));
  for (let k = list.length - 1; k >= 0; k--) if (list[k].n.some((id) => have.has(id))) return list[k].t;
  return null;
}

/** Striche suchen, die genau der schon gesetzte Text `want` (Striche mit neuen ids) sind → Strich-ids oder null. */
export function findSame(want, strokes) {
  const key = (s) => { const p = s.pts; let v = ''; for (let i = 0; i < p.length; i += 3) v += p[i] + ',' + p[i + 1] + ';'; return v; };
  const map = new Map();
  for (const s of strokes) map.set(key(s), s.id);
  const ids = want.map((w) => map.get(key(w)));
  return ids.length && ids.every(Boolean) ? ids : null;
}

// ───── Kopieren (Lasso duplizieren, Zwischenablage, Ebene duplizieren) ─────

/** Texte, die ganz in `strokes` liegen, mit Strich-Nummern statt ids. Ein kopierter Titel wird freier Text. */
export function pickTexts(live, strokes) {
  const at = new Map(strokes.map((s, i) => [s.id, i]));
  return live.filter((t) => t.entry.n.every((id) => at.has(id)))
    .map((t) => ({ t: t.text, k: t.kind === 't' ? 'f' : t.kind, c: Math.round(t.cap * 100) / 100, n: t.entry.n.map((id) => at.get(id)) }));
}

/** Gegenstück: aus pickTexts und den kopierten Strichen (gleiche Nummern, null = fehlt) werden neue Einträge. */
export function dropTexts(picked, copies) {
  const out = [];
  for (const o of Array.isArray(picked) ? picked : []) {
    if (!o || !Array.isArray(o.n)) continue;
    const list = o.n.map((i) => copies[i]);
    if (list.some((s) => !s)) continue;
    out.push(...cleanTexts([{ i: strokeId(), t: o.t, k: o.k, c: o.c, n: list.map((s) => s.id) }]));
  }
  return out;
}

// ───── Antippen und Überlappen ─────

/** Text unter (x, y): Rechteck um `pad` vergrößert; bei mehreren der nächstgelegene. */
export function textAt(list, x, y, pad = 0) {
  let best = null, bd = Infinity;
  for (const t of list) {
    const [x0, y0, x1, y1] = t.box;
    const dx = Math.max(x0 - x, 0, x - x1), dy = Math.max(y0 - y, 0, y - y1);
    if (dx > pad || dy > pad) continue;
    const d = Math.hypot(dx, dy);
    if (d <= bd) { bd = d; best = t; }
  }
  return best;
}

/** Überdecken sich zwei Rechtecke deutlich (mehr als ein Viertel des kleineren)? */
export function overlaps(a, b, share = 0.25) {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return false;
  const area = (r) => Math.max(1, (r[2] - r[0]) * (r[3] - r[1]));
  return w * h > share * Math.min(area(a), area(b));
}
