// Vorlage „Musik › Gitarre“: Notizbuch mit einer Tab-Seite (Jingle Bells Teil 1 nach Yousician, Happy Birthday) und einer
// Akkord-Seite (E, Em, A, Am, C, G, D, Dm), abgeschrieben von einer handschriftlichen Seite. Die Seiten bestehen aus
// gewöhnlichen Strichen (js/ink/guitar.js) und bleiben frei bearbeitbar.
//
// gitarreSeiten() → [{paper, orient, size, title, strokes: String, texts}] (rein, testbar); title = meta.title und Lesezeichen
// createGitarreNotebook(model) → {folder, note}: Ordner „Musik“ (vorhandenen oben in der Bibliothek wiederverwenden),
//   darin die Notiz „Gitarre“.

import { encodeStrokes } from './codec.js';
import { chordLayout, placeTabKey, placeChord, placeSection, placeTitle, chordByName, STRING_NAMES } from './guitar.js';

// Eine Zeile: [x-Position auf dem Foto, Saite, Bund] oder [x, '|'] für einen Taktstrich. Die Abstände auf dem Foto
// ergeben die Spalten (pitch = Kästchenbreite auf dem Foto), damit Gruppen wie im Original zusammenstehen.
const JINGLE = [
  [[95, 'D', 0], [130, 'B', 0], [165, 'G', 2], [200, 'G', 0], [240, 'D', 0], [270, 'D', 0], [300, 'D', 0], [340, 'B', 0],
    [375, 'G', 2], [405, 'G', 0], [445, 'D', 2], [462, '|'], [480, 'D', 2], [515, 'B', 1], [550, 'B', 0], [580, 'G', 2],
    [625, 'D', 4], [655, 'B', 3], [685, 'B', 3], [715, 'B', 3], [755, 'B', 1], [800, 'G', 2], [830, 'B', 0], [845, '|']],
  [[100, 'D', 0], [130, 'B', 0], [165, 'G', 2], [200, 'G', 0], [240, 'D', 0], [270, 'D', 0], [300, 'D', 0], [340, 'B', 0],
    [375, 'G', 2], [405, 'G', 0], [445, 'D', 2], [467, '|'], [485, 'D', 2], [515, 'B', 1], [550, 'B', 0], [585, 'G', 2],
    [620, 'B', 3], [650, 'B', 3], [685, 'B', 3], [715, 'B', 3], [760, 'e', 0], [790, 'B', 3], [825, 'B', 1], [865, 'G', 2],
    [895, 'G', 0], [920, '|']],
  [[100, 'B', 0], [130, 'B', 0], [160, 'B', 0], [200, 'B', 0], [230, 'B', 0], [260, 'B', 0], [290, 'B', 0], [340, 'B', 3],
    [385, 'G', 0], [420, 'G', 2], [445, 'B', 0], [462, '|'], [485, 'B', 1], [515, 'B', 1], [545, 'B', 1], [590, 'B', 3],
    [625, 'B', 1], [655, 'B', 0], [690, 'B', 0], [720, 'B', 6], [750, 'B', 1], [780, 'B', 0], [810, 'G', 2], [840, 'G', 2],
    [870, 'B', 0], [905, 'G', 2], [935, 'B', 3], [955, '|']],
  [[100, 'B', 0], [130, 'B', 0], [160, 'B', 0], [200, 'B', 0], [230, 'B', 0], [260, 'B', 0], [290, 'B', 0], [340, 'B', 3],
    [380, 'G', 0], [415, 'G', 2], [440, 'B', 0], [462, '|'], [480, 'B', 1], [510, 'B', 1], [540, 'B', 1], [580, 'B', 3],
    [615, 'B', 1], [650, 'B', 0], [680, 'B', 0], [710, 'B', 0], [745, 'B', 3], [775, 'B', 3], [810, 'B', 1], [875, 'G', 2],
    [905, 'G', 0]],
];

const BIRTHDAY = [[75, 'G', 0], [105, 'G', 0], [135, 'G', 2], [170, 'G', 0], [235, 'B', 1], [265, 'B', 0], [290, '|'],
  [320, 'G', 0], [345, 'G', 0], [375, 'G', 2], [410, 'G', 0], [455, 'B', 3], [485, 'B', 1], [500, '|'], [525, 'G', 0],
  [550, 'G', 0], [578, '|'], [600, 'e', 3], [630, 'e', 0], [670, 'B', 1], [700, 'B', 0], [740, 'G', 2], [770, 'e', 1],
  [800, 'e', 1], [835, 'e', 0], [880, 'B', 1], [910, 'B', 3], [935, 'B', 1], [965, '|'], [985, 'G', 0], [1010, 'G', 0]];

export const GITARRE_CHORDS = ['E', 'Em', 'A', 'Am', 'C', 'G', 'D', 'Dm'];

/** Fotozeile → [{col, key}] mit Spalten ab 1; jede Note mindestens eine Spalte nach der vorigen. */
export function rowColumns(row, pitch) {
  const out = [];
  let col = 0, px = null;
  for (const item of row) {
    const [x, s, fret] = item;
    col = px === null ? 1 : col + Math.max(1, Math.round((x - px) / pitch));
    px = x;
    const key = s === '|' ? { type: 'bar' } : { type: 'fret', value: String(fret) };
    out.push({ col, string: s === '|' ? 0 : STRING_NAMES.indexOf(s), key });
  }
  return out;
}

function tabRow(page, staff, row, pitch, strokes) {
  for (const { col, string, key } of rowColumns(row, pitch)) {
    strokes.push(...placeTabKey(page, { kind: 'tab', staff, string, col }, key).strokes);
  }
}

/** Die zwei Seiten der Vorlage. */
export function gitarreSeiten() {
  const tab = { paper: 'tab', orient: 'p', size: 'a4' };
  const s1 = [];
  const t1 = 'Jingle Bells – Part 1 (Yousician)';
  const title1 = placeTitle(tab, t1);
  s1.push(...title1.strokes);
  JINGLE.forEach((row, i) => tabRow(tab, i, row, 34, s1));
  const song2 = placeSection(tab, 4, 'Happy Birthday');
  s1.push(...song2.strokes);
  tabRow(tab, 4, BIRTHDAY, 32, s1);

  const ch = { paper: 'chord', orient: 'p', size: 'a4' };
  const C = chordLayout(ch.orient, ch.size);
  const s2 = [];
  const t2 = 'Guitar Tabs – Grundakkorde';
  const title2 = placeTitle(ch, t2);
  s2.push(...title2.strokes);
  GITARRE_CHORDS.forEach((name, i) => {
    if (i < C.cells.length) s2.push(...placeChord(ch, { kind: 'cell', index: i }, chordByName(name), { mode: 'diagram' }).strokes);
  });

  return [
    { ...tab, title: t1, strokes: encodeStrokes(s1), texts: [title1.text, song2.text] },
    { ...ch, title: t2, strokes: encodeStrokes(s2), texts: [title2.text] },
  ];
}

/** Legt „Musik › Gitarre“ im Modell an (lokal, wird wie jede Änderung synchronisiert). */
export async function createGitarreNotebook(model) {
  const top = (await model.listFolders()).filter((f) => !f.parent_id && !f.deleted_at);
  let folder = top.find((f) => (f.name || '').trim().toLowerCase() === 'musik');
  if (!folder) folder = await model.createFolder({ name: 'Musik', parentId: null });
  const note = await model.createNote({ title: 'Gitarre', folderId: folder.id });
  const seiten = gitarreSeiten();
  let last = (await model.listPages(note.id))[0];
  for (let i = 0; i < seiten.length; i++) {
    const s = seiten[i];
    let page = last;
    if (i === 0) await model.setPaper(page.id, s.paper, s.orient, s.size);
    else { page = await model.addPage(note.id, last.id, { paper: s.paper, orient: s.orient, size: s.size }); last = page; }
    await model.saveStrokes(page.id, s.strokes, undefined, { texts: s.texts, title: s.title });
  }
  return { folder, note };
}
