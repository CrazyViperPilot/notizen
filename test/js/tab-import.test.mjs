// node --test test/js/tab-import.test.mjs — Gitarrentabs aus Text (ASCII-Tab, jTab) in Striche auf Tab-Papier
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTabText, layoutImport, firstFreeStaff, isChordName } from '../../js/ink/tab-import.js';
import { tabLayout, placeTabKey } from '../../js/ink/guitar.js';
import { pageDims } from '../../js/config.js';

const TABP = { paper: 'tab', orient: 'p', size: 'a4' };
const cols = (events) => events.filter((e) => e.t === 'col');

const BIRTHDAY = `Happy Birthday

   C              G
e|--------------------|----------------|
B|--------------------|----------------|
G|--0-0-2-0-----------|-0-0-2-0--------|
D|-----------2---1----|-----------3-2--|
A|--------------------|----------------|
E|--------------------|----------------|`;

test('ASCII-Tab: Titel, Noten je Saite, Taktstriche, Akkordnamen', () => {
  const { title, events } = parseTabText(BIRTHDAY);
  assert.equal(title, 'Happy Birthday');
  const c = cols(events);
  assert.deepEqual(c.map((e) => e.notes.map((n) => `${n.string}:${n.value}`).join()),
    ['2:0', '2:0', '2:2', '2:0', '3:2', '3:1', '2:0', '2:0', '2:2', '2:0', '3:3', '3:2']);
  assert.equal(events.filter((e) => e.t === 'bar').length, 2);
  assert.deepEqual(events.filter((e) => e.t === 'chord').map((e) => e.name), ['C', 'G']);
  assert.ok(events.findIndex((e) => e.t === 'chord' && e.name === 'G') < events.findIndex((e) => e.t === 'col' && e.notes[0].value === '1'));
});

test('ASCII-Tab: zweistellige Bünde, Zeichen, Akkord in einer Spalte, ohne Saitennamen', () => {
  const t = ['|-12h14-----0--|', '|-------3---1--|', '|-----------0--|', '|-----------2--|', '|-------x---3--|', '|--------------|'].join('\n');
  const c = cols(parseTabText(t).events);
  assert.deepEqual(c[0].notes, [{ string: 0, value: '12' }]);
  assert.deepEqual(c[1].notes, [{ string: 0, value: 'h' }]);
  assert.deepEqual(c[2].notes, [{ string: 0, value: '14' }]);
  assert.deepEqual(c[3].notes.map((n) => n.value), ['3', 'x']);
  assert.deepEqual(c[4].notes.map((n) => n.string), [0, 1, 2, 3, 4]);
});

test('jTab: Saitenwahl, Noten, ganze Akkorde, mehrere Saiten, Akkordnamen, Takt', () => {
  const { events } = parseTabText('Am C:3 G7 Fmaj7\n$3 2 0 $B 1 | X02210 8.10.10.9.8.8 $4.2.$3.2 $e 5h7 / || 0');
  assert.deepEqual(events.filter((e) => e.t === 'chord').map((e) => e.name), ['Am', 'C', 'G7', 'Fmaj7']);
  const c = cols(events);
  assert.deepEqual(c.slice(0, 3).map((e) => e.notes[0]), [{ string: 2, value: '2' }, { string: 2, value: '0' }, { string: 1, value: '1' }]);
  assert.deepEqual(c[3].notes.map((n) => n.value), ['x', '0', '2', '2', '1', '0']);
  assert.equal(c[3].notes[0].string, 5, 'jTab-Akkord beginnt mit der tiefen E');
  assert.deepEqual(c[4].notes.map((n) => n.value), ['8', '10', '10', '9', '8', '8']);
  assert.deepEqual(c[5].notes, [{ string: 3, value: '2' }, { string: 2, value: '2' }]);
  assert.deepEqual(c.slice(6).map((e) => e.notes[0].value), ['5', 'h', '7', '0']);
  assert.equal(events.filter((e) => e.t === 'bar').length, 3);
  assert.equal(events.filter((e) => e.t === 'gap').length, 1);
});

test('Akkordnamen erkennen', () => {
  for (const n of ['A', 'Am', 'C#m7', 'Bb', 'Fmaj7', 'Dsus4', 'Cadd9', 'G/B', 'E7b9', 'A:5']) assert.ok(isChordName(n), n);
  for (const n of ['b', 'Strophe', 'x', '12', 'Am-']) assert.ok(!isChordName(n), n);
});

test('Text zwischen Tabs wird Beschriftung; Leerzeile = neues System', () => {
  const { events } = parseTabText('Titel\nIntro\n$3 0 2\n\nRefrain\n$2 1');
  assert.deepEqual(events.map((e) => e.t), ['label', 'col', 'col', 'break', 'label', 'col']);
});

test('Layout: Striche wie beim Tippen, innerhalb der Seite, Umbruch auf neue Seiten', () => {
  const { events } = parseTabText('$3 0');
  const [pg] = layoutImport(events, TABP);
  const typed = placeTabKey(TABP, { kind: 'tab', staff: 0, string: 2, col: 1 }, { type: 'fret', value: '0' }).strokes;
  assert.deepEqual(pg.strokes.map((s) => [...s.pts]), typed.map((s) => [...s.pts]));

  const { w, h } = pageDims('a4', 'p');
  const long = [];
  for (let i = 0; i < 30; i++) long.push(...parseTabText(BIRTHDAY).events, { t: 'break' });
  const pages = layoutImport(long, TABP, { startStaff: 2 });
  assert.ok(pages.length > 1);
  for (const p of pages) for (const s of p.strokes) for (let i = 0; i < s.pts.length; i += 3) {
    assert.ok(s.pts[i] >= 0 && s.pts[i] <= w && s.pts[i + 1] >= 0 && s.pts[i + 1] <= h);
  }
  const L = tabLayout('p', 'a4');
  assert.ok(pages[0].strokes.every((s) => s.pts[1] > L.staves[2] - 120), 'erste Seite erst ab System 3');
});

test('Erstes freies System', () => {
  assert.equal(firstFreeStaff(TABP, []), 0);
  const s = placeTabKey(TABP, { kind: 'tab', staff: 1, string: 3, col: 4 }, { type: 'fret', value: '5' }).strokes;
  assert.equal(firstFreeStaff(TABP, s), 2);
});
