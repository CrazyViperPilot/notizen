// Ebenen einer Seite (docs/ARCHITEKTUR.md 15). Reine Logik ohne DOM, geteilt von Zeichenfläche, Miniaturen,
// Präsentation und PDF.
//
// Gespeichert im Seitenfeld meta.layers (von unten nach oben): [{i: "<id>", n: "<Name>", h?: 1 /* ausgeblendet */}].
// Jeder Strich trägt im Strich-Format "l": "<id>" (im Speicher stroke.layer). Ein Strich ohne oder mit unbekannter
// Ebene gehört zur untersten Ebene. Seiten ohne meta.layers haben genau eine (unsichtbare) Ebene – wie bisher.

import { decodeStrokes } from './codec.js';

export const MAX_LAYERS = 8;
export const NAME_MAX = 40;
const ID_RE = /^[a-z0-9]{1,16}$/;

/** Bereinigt meta.layers (Speicherform) zu [{id, name, hidden}] oder null (keine Ebenen / kaputt). */
export function cleanLayers(v) {
  if (!Array.isArray(v) || !v.length) return null;
  const out = [];
  const seen = new Set();
  for (const o of v) {
    if (out.length >= MAX_LAYERS) break;
    if (!o || typeof o.i !== 'string' || !ID_RE.test(o.i) || seen.has(o.i)) continue;
    seen.add(o.i);
    out.push({ id: o.i, name: cleanName(o.n, 'Ebene ' + (out.length + 1)), hidden: o.h === 1 || o.h === true });
  }
  return out.length ? out : null;
}

/** [{id, name, hidden}] → Speicherform für meta.layers (oder null). */
export function serializeLayers(list) {
  if (!Array.isArray(list) || !list.length) return null;
  return list.map((l) => (l.hidden ? { i: l.id, n: l.name, h: 1 } : { i: l.id, n: l.name }));
}

export function cleanName(v, fallback = 'Ebene') {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, NAME_MAX) : '';
  return s || fallback;
}

/** Index der Ebene eines Strichs (unbekannt/ohne → 0). */
export function layerIndex(stroke, layers) {
  if (!layers || !stroke || !stroke.layer) return 0;
  for (let i = 0; i < layers.length; i++) if (layers[i].id === stroke.layer) return i;
  return 0;
}

/**
 * Sichtbare Striche in Zeichenreihenfolge: ausgeblendete Ebenen fallen weg, sonst nach Ebene (unten zuerst),
 * innerhalb einer Ebene in gespeicherter Reihenfolge. Ohne Ebenen: dasselbe Array.
 */
export function visibleStrokes(strokes, layers) {
  if (!layers || !layers.length) return strokes;
  if (layers.length === 1) return layers[0].hidden ? [] : strokes;
  const idx = new Map(layers.map((l, i) => [l.id, i]));
  const buckets = layers.map(() => []);
  for (const s of strokes) {
    const i = (s.layer && idx.get(s.layer)) || 0;
    if (!layers[i].hidden) buckets[i].push(s);
  }
  return buckets.flat();
}

/** meta-String oder -Objekt einer Seite → bereinigte Ebenen oder null. */
export function layersOfMeta(meta) {
  let m = meta;
  if (typeof m === 'string') {
    if (!m) return null;
    try { m = JSON.parse(m); } catch { return null; }
  }
  return m && typeof m === 'object' ? cleanLayers(m.layers) : null;
}

/** Model-/Server-Zeile einer Seite → sichtbare Striche in Zeichenreihenfolge (für Miniatur, Präsentation, PDF). */
export function pageStrokes(page) {
  if (!page || typeof page.strokes !== 'string') return [];
  return visibleStrokes(decodeStrokes(page.strokes), layersOfMeta(page.meta));
}
