// Gesetzte Texte (js/ink/texts.js) und ihr Zusammenspiel mit js/ink/guitar.js: Erkennen, Treffer, Einrasten, Lücken, Titel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveTexts, serializeTexts, titleOf, cleanTexts, pickTexts, dropTexts, textAt, overlaps, findSame, boxOf, TEXTS_JSON_MAX } from '../../js/ink/texts.js';
import {
  tabLayout, placeTabKey, placeChord, placeText, placeTitle, placeCapo, placeSection, sectionRowAt, sectionPoint, titleStrokes, gapShift, gapClose, chordCursorAt,
} from '../../js/ink/guitar.js';
import { hasGlyph, missingGlyphs, textPolylines } from '../../js/ink/glyphs.js';
import { encodeStrokes, decodeStrokes, strokeId } from '../../js/ink/codec.js';

const TAB = { paper: 'tab', orient: 'p', size: 'a4' };
const CH = { paper: 'chord', orient: 'p', size: 'a4' };
const L = tabLayout('p', 'a4');
const copy = (s, f = (x, y) => [x, y]) => ({ ...s, _bb: undefined, pts: Int32Array.from(s.pts, (v, i) => (i % 3 === 2 ? v : Math.round(f(i % 3 ? s.pts[i - 1] : v, i % 3 ? v : s.pts[i + 1])[i % 3]))) });
const note = (staff, string, col, v = '3') => placeTabKey(TAB, { kind: 'tab', staff, string, col }, { type: 'fret', value: v }).strokes;
const chord = (staff, col, name = 'Am') => placeChord(TAB, { kind: 'name', staff, col }, { name }, { mode: 'name' });
const apply = (strokes, g) => [...strokes.filter((s) => !g.ids.has(s.id)), ...g.add];
const read = (entries, strokes) => liveTexts(entries, strokes).map((t) => t.text);

test('Text wird erkannt, auch nach Speichern, Verschieben und Skalieren', () => {
  const r = placeText(TAB, { kind: 'free', x: 400, y: 900 }, 'Strophe 1 – é♯', { cap: 34, color: 2 });
  const stored = decodeStrokes(encodeStrokes(r.strokes));
  const [t] = liveTexts(cleanTexts(JSON.parse(JSON.stringify([r.text]))), stored);
  assert.deepEqual([t.text, t.kind, t.x, t.y, Math.round(t.cap), t.color], ['Strophe 1 – é♯', 'f', 400, 900, 34, 2]);
  const [m] = liveTexts([r.text], r.strokes.map((s) => copy(s, (x, y) => [x + 111, y - 40])));
  assert.deepEqual([m.x, m.y], [511, 860]);
  for (const f of [0.5, 0.71, 1.41, 3]) {
    const [z] = liveTexts([r.text], r.strokes.map((s) => copy(s, (x, y) => [x * f, y * f])));
    assert.ok(z && Math.abs(z.cap - 34 * f) < 1.5, `Faktor ${f}`);
  }
});

test('Radiert, zerrissen, gedreht oder verdoppelt → kein Text mehr, nur Striche', () => {
  const r = placeText(TAB, { kind: 'free', x: 400, y: 900 }, 'Refrain', { cap: 34 });
  assert.deepEqual(read([r.text], r.strokes.slice(1)), []);
  assert.deepEqual(read([r.text], r.strokes.map((s, i) => (i === 2 ? copy(s, (x, y) => [x + 50, y]) : s))), []);
  assert.deepEqual(read([r.text], r.strokes.map((s) => copy(s, (x, y) => [y, x]))), []);
  assert.deepEqual(read([r.text], [copy(r.strokes[0], (x, y) => [x, y + 9]), ...r.strokes.slice(1)]), []);
  assert.equal(serializeTexts([r.text], r.strokes.slice(1)), null);
  assert.deepEqual(read([r.text, { ...r.text, i: 'x' }], r.strokes), ['Refrain'], 'ein Strich gehört nur zu einem Text');
  assert.deepEqual(cleanTexts([null, 5, { i: 'a' }, { i: 'a', t: 'x', k: 'z', n: ['q'] }, { i: 'a', t: 'x', k: 's', n: [] }]), []);
});

test('Speichergrenze: zu viele Texte fallen als Einträge weg, nie die Striche', () => {
  const strokes = [], texts = [];
  for (let i = 0; i < 200; i++) { const r = placeText(TAB, { kind: 'free', x: 200, y: 100 + i * 10 }, 'Ein ziemlich langer Text', { cap: 20 }); strokes.push(...r.strokes); texts.push(r.text); }
  const out = serializeTexts(texts, strokes);
  assert.ok(out.length > 20 && out.length < 200 && JSON.stringify(out).length <= TEXTS_JSON_MAX);
});

test('Kopieren: nur ganze Texte, neue ids, Titel wird freier Text', () => {
  const a = placeTitle(TAB, 'Lied'), b = placeText(TAB, { kind: 'free', x: 300, y: 900 }, 'Hallo', { cap: 34 });
  const all = [...a.strokes, ...b.strokes];
  const picked = pickTexts(liveTexts([a.text, b.text], all), [...a.strokes, ...b.strokes.slice(1)]);
  assert.deepEqual(picked.map((p) => [p.t, p.k]), [['Lied', 'f']]);
  const copies = a.strokes.map((s) => ({ ...copy(s, (x, y) => [x + 60, y + 60]), id: strokeId() }));
  assert.deepEqual(liveTexts(dropTexts(JSON.parse(JSON.stringify(picked)), copies), copies).map((t) => [t.text, t.kind]), [['Lied', 'f']]);
  assert.deepEqual(dropTexts(picked, []), []);
});

test('Treffer und Überlappen', () => {
  const s = placeSection(TAB, 2, 'Solo');
  const list = liveTexts([s.text], s.strokes);
  assert.equal(textAt(list, L.x1 + 10, L.staves[2] - 120, 0).text, 'Solo');
  assert.equal(textAt(list, L.x1 + 10, L.staves[2] - 80, 5), null);
  assert.equal(textAt(list, L.x1 + 10, L.staves[2] - 80, 40).text, 'Solo');
  assert.ok(overlaps([0, 0, 100, 40], [50, 0, 150, 40]));
  assert.ok(!overlaps([0, 0, 100, 40], [90, 0, 190, 40]));
});

test('Abschnittsnamen rasten zwischen System davor und Akkordnamen ein', () => {
  for (let i = 0; i < L.staves.length; i++) {
    const s = placeSection(TAB, i, 'Übergang jg ÄÖ');
    const b = boxOf(s.strokes), c = boxOf(chord(i, 1, 'Gsus4').strokes);
    assert.ok(b[3] < c[1], `System ${i + 1}: über den Akkordnamen`);
    if (i) assert.ok(b[1] > L.staves[i - 1] + 5 * L.string + 16, `System ${i + 1}: unter den Zahlen der tiefen E-Saite davor`);
    assert.equal(b[0] < L.x1 + 12, true);
    assert.equal(sectionRowAt(TAB, sectionPoint(TAB, i).y), i, 'gleiche Zeile beim Antippen');
    assert.equal(sectionRowAt(TAB, L.staves[i] + 80), i);
  }
  assert.equal(sectionRowAt({ paper: 'lined', orient: 'p' }, 100), -1);
  assert.equal(placeSection({ paper: 'lined', orient: 'p' }, 0, 'X'), null);
  const c = placeSection(CH, 1, 'Strophe');
  assert.equal(liveTexts([c.text], c.strokes)[0].kind, 's');
  const long = placeSection(TAB, 0, 'Sehr langer Abschnittsname '.repeat(4).trim());
  assert.ok(boxOf(long.strokes)[2] < L.w, 'bleibt auf dem Blatt');
});

test('Titel: weicht Abschnitt und Capo aus, alte Titel werden am Schriftzug erkannt', () => {
  const capo = placeCapo(TAB, 'Capo 2'), sec = placeSection(TAB, 0, 'Strophe 1');
  const boxes = [boxOf(capo.strokes), boxOf(sec.strokes)];
  const t = placeTitle(TAB, 'Ein recht langer Liedtitel mit vielen Worten darin', { boxes });
  const b = boxOf(t.strokes);
  assert.ok(b[0] > boxes[1][2] && b[2] < boxes[0][0], 'zwischen den beiden');
  assert.deepEqual(boxOf(placeTitle(TAB, 'Kurz', { boxes }).strokes), boxOf(titleStrokes(TAB, 'Kurz')), 'kurzer Titel bleibt mittig');
  const old = decodeStrokes(encodeStrokes(titleStrokes(TAB, 'Alt')));
  assert.deepEqual(findSame(titleStrokes(TAB, 'Alt'), [...capo.strokes, ...old]), old.map((s) => s.id));
  assert.equal(findSame(titleStrokes(TAB, 'Alt'), old.slice(1)), null);
});

test('titleOf: jüngster Titel mit Strichen, null nach Entfernen, undefined auf alten Blättern', () => {
  const a = placeTitle(TAB, 'A'), b = placeTitle(TAB, 'B');
  assert.equal(titleOf([], a.strokes), undefined);
  assert.equal(titleOf([a.text, b.text], b.strokes), 'B');
  assert.equal(titleOf([a.text, b.text], a.strokes), 'A', 'nach Rückgängig');
  assert.equal(titleOf([a.text, b.text], []), null);
  assert.equal(titleOf([a.text], a.strokes.slice(1)), 'A', 'angeradiert heißt das Blatt weiter so');
});

test('Lücke einfügen: Abschnitt und freier Text bleiben, Akkordname wandert als Ganzes mit', () => {
  const sec = placeSection(TAB, 0, 'Strophe 1'), c = chord(0, 6, 'Gsus4'), free = placeText(TAB, { kind: 'free', x: 500, y: L.staves[0] + 60 }, 'leise', { cap: 34 });
  const n = note(0, 1, 6), before = chord(0, 2, 'C');
  const all = [...sec.strokes, ...c.strokes, ...free.strokes, ...n, ...before.strokes];
  const entries = [sec.text, c.text, free.text, before.text];
  const g = gapShift(TAB, { kind: 'tab', staff: 0, string: 0, col: 4 }, all, liveTexts(entries, all));
  const after = apply(all, g);
  const pos = Object.fromEntries(liveTexts(entries, after).map((t) => [t.text, t.x]));
  assert.deepEqual(pos, { 'Strophe 1': L.x1, Gsus4: L.x1 + 7 * L.step - 10, leise: 500, C: L.x1 + 2 * L.step - 10 });
  const cl = gapClose(TAB, { kind: 'tab', staff: 0, string: 0, col: 4 }, after, { texts: liveTexts(entries, after) });
  assert.equal(encodeStrokes(apply(after, cl).sort((x, y) => (x.id < y.id ? -1 : 1))), encodeStrokes(all.slice().sort((x, y) => (x.id < y.id ? -1 : 1))));
  assert.equal(gapClose(TAB, { kind: 'tab', staff: 0, string: 0, col: 7 }, after.filter((s) => !n.some((q) => q.id === s.id)), { texts: liveTexts(entries, after) }).err, 'notEmpty',
    'Akkordname über der Spalte zählt als belegt');
});

test('Lücke über System- und Seitengrenze nimmt Akkordnamen mit', () => {
  const last = L.staves.length - 1;
  const a = chord(0, L.cols, 'Dm'), b = chord(last, L.cols, 'E7');
  const mid = []; for (let i = 1; i < last; i++) mid.push(...note(i, 0, L.cols));
  const all = [...a.strokes, ...note(0, 0, L.cols), ...mid, ...b.strokes, ...note(last, 0, L.cols)];
  const entries = [a.text, b.text];
  const g = gapShift(TAB, { kind: 'tab', staff: 0, string: 0, col: 1 }, all, liveTexts(entries, all));
  const here = liveTexts(entries, apply(all, g));
  assert.deepEqual(here.map((t) => [t.text, t.x, t.y]), [['Dm', L.x1 + L.step - 10, L.staves[1] - 45]]);
  const there = liveTexts(g.spillTexts, g.spill);
  assert.deepEqual(there.map((t) => [t.text, t.x, t.y]), [['E7', L.x1 + L.step - 10, L.staves[0] - 45]]);
  const back = gapClose(TAB, null, g.spill, { continued: true, texts: there });
  assert.deepEqual(liveTexts(back.upTexts, back.up).map((t) => [t.text, t.x, t.y]), [['E7', L.x1 + L.cols * L.step - 10, L.staves[last] - 45]]);
});

test('Loser alter Text knapp über dem System wird nicht mehr zerrissen', () => {
  const old = placeText(TAB, { kind: 'free', x: 300, y: L.staves[0] - 25 }, 'Strophe', { cap: 34 }).strokes;
  const g = gapShift(TAB, { kind: 'tab', staff: 0, string: 0, col: 1 }, [...old, ...note(0, 0, 9)]);
  assert.ok(old.every((s) => !g.ids.has(s.id)));
});

test('Schrift: Akzente, Vorzeichen, typografische Zeichen; Unbekanntes wird genannt', () => {
  for (const ch of "éèêáàâçñÉÈÊÁÀÂÇÑ%*[]_@€♯♭’‘‚“”„—<>äöüß") assert.ok(hasGlyph(ch), ch);
  assert.deepEqual(textPolylines('’', 0, 0, 60), textPolylines("'", 0, 0, 60));
  assert.deepEqual(textPolylines('é', 0, 0, 60), textPolylines('e\u0301', 0, 0, 60), 'zerlegte Schreibweise (macOS)');
  assert.notDeepEqual(textPolylines('é', 0, 0, 60), textPolylines('e', 0, 0, 60));
  assert.deepEqual(missingGlyphs('Hey 🎸 ok 🎸 漢'), ['🎸', '漢']);
  assert.equal(chordCursorAt(TAB, 400, L.staves[0] - 60, 'name').kind, 'name');
});
