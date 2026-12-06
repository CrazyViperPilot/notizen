// Vorlage „Mathe › Schriftlich rechnen“ (Konto › Vorlagen): Rechenkästchen-Seiten mit Übungsaufgaben für Klasse 5 und 6.
// Die Aufgaben stehen im Kästchen-Raster (wie mit „Aufs Blatt“ im Werkzeug Rechnen geschrieben) und in meta.rechnen der Seite;
// darunter ist Platz zum Selbstrechnen. Im Werkzeug Rechnen wählt Antippen eine Aufgabe, „Lösungsweg“ zeigt ihre Lösung.

import { strokeId, encodeStrokes } from './codec.js';
import { textPolylines } from './glyphs.js';
import { parseTask, solve, layoutStrokes } from './rechnen.js';

const CELL = 50;
const HINT = 'Werkzeug Rechnen (K): Aufgabe eintippen, Lösungsweg Schritt für Schritt';

/** Aufgaben je Seite: [Text, Spalte 0|1, Zeile 0|1]; Division Klasse 5 mit Rest. */
const SEITEN = [
  { title: 'Klasse 5', tasks: ['345 + 278 + 96', '4518 − 1739', '324 · 23', '756 : 4', '60 503 − 7 856', '1234 : 12'] },
  { title: 'Klasse 6', tasks: ['12,5 + 3,75 + 0,8', '100,5 − 37,85', '2,45 · 1,6', '17,5 : 0,7', '0,25 · 0,3', '3 : 8'] },
];

function textStrokes(text, x, y, cap, color = 0) {
  return textPolylines(text, x, y, cap).map((poly) => {
    const pts = new Int32Array((poly.length / 2) * 3);
    for (let i = 0, j = 0; i < poly.length; i += 2, j += 3) { pts[j] = poly[i]; pts[j + 1] = poly[i + 1]; pts[j + 2] = 128; }
    return { id: strokeId(), type: 'p', color, width: 1, pts };
  });
}

/** Seiten der Vorlage: {title, paper, orient, size, strokes (kodiert)}. Raster wie auf dem Papier „Rechenkästchen mit Rand“ (A4 hoch). */
export function rechnenSeiten() {
  const out = SEITEN.map((s) => {
    const strokes = [...textStrokes(`Schriftlich rechnen – ${s.title}`, 200, 230, 60), ...textStrokes(HINT, 200, 320, 30, 1)];
    const rechnen = [];   // meta.rechnen: Antippen wählt die Aufgabe im Werkzeug Rechnen
    s.tasks.forEach((t, k) => {
      const d = s.title === 'Klasse 5' ? 'rest' : 'komma';
      const task = parseTask(t);
      const sol = solve(task, { divMode: d });
      const x0 = k % 2 ? 1100 : 200, y0 = 460 + Math.floor(k / 2) * 850;
      strokes.push(...textStrokes(`${k + 1})`, x0 - 10, y0 - 20, 30, 1));
      strokes.push(...layoutStrokes(sol, { x0, y0, cell: CELL, upto: 0 }));
      rechnen.push({ x: x0, y: y0, t: task.text, d });
    });
    return { title: s.title, paper: 'math', orient: 'p', size: 'a4', strokes: encodeStrokes(strokes), rechnen };
  });
  out.push({ title: 'Eigene Aufgaben', paper: 'math', orient: 'p', size: 'a4', strokes: encodeStrokes(textStrokes('Eigene Aufgaben', 200, 230, 60)) });
  return out;
}

/** meta.rechnen einer Vorlagen-Seite nach ihrem Titel (für Seiten aus Version 24, die es noch nicht gespeichert haben). */
export function vorlageAufgaben(title) {
  const s = rechnenSeiten().find((x) => x.title === title);
  return s && s.rechnen ? s.rechnen : null;
}

/** Ordner „Mathe“ (vorhanden oder neu) mit dem Notizbuch „Schriftlich rechnen“. → {folder, note} */
export async function createRechnenNotebook(model) {
  const top = (await model.listFolders()).filter((f) => !f.parent_id && !f.deleted_at);
  let folder = top.find((f) => (f.name || '').trim().toLowerCase() === 'mathe');
  if (!folder) folder = await model.createFolder({ name: 'Mathe', parentId: null });
  const note = await model.createNote({ title: 'Schriftlich rechnen', folderId: folder.id });
  const seiten = rechnenSeiten();
  let last = (await model.listPages(note.id))[0];
  for (let i = 0; i < seiten.length; i++) {
    const s = seiten[i];
    let page = last;
    if (i === 0) await model.setPaper(page.id, s.paper, s.orient, s.size);
    else { page = await model.addPage(note.id, last.id, { paper: s.paper, orient: s.orient, size: s.size }); last = page; }
    await model.saveStrokes(page.id, s.strokes);
    await model.setPageMeta(page.id, { title: s.title, label: s.title, rechnen: s.rechnen || null });
  }
  return { folder, note };
}
