// node --test test/js/guitar.test.mjs — Gitarre: Strich-Schrift, Tab-/Akkord-Papier, Setzen durch Antippen, Vorlage
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textPolylines, textWidth, hasGlyph } from '../../js/ink/glyphs.js';
import {
  TAB, CHORD, CHORDS, STRING_NAMES, tabLayout, chordLayout, chordBox, tabCursorAt, chordCursorAt, cursorRect, cursorPoint,
  placeTabKey, placeChord, placeText, chordDiagramStrokes, chordByName, titleZone, titleStrokes, inTitleZone, cursorHit,
} from '../../js/ink/guitar.js';
import { paperGeometry } from '../../js/ink/paper.js';
import { pageDims, PAPERS, PAPER_NAMES } from '../../js/config.js';
import { decodeStrokes, encodeStrokes } from '../../js/ink/codec.js';
import { gitarreSeiten, rowColumns, GITARRE_CHORDS } from '../../js/ink/gitarre-vorlage.js';

const TABP = { paper: 'tab', orient: 'p', size: 'a4' };
const CHP = { paper: 'chord', orient: 'p', size: 'a4' };
const inPage = (strokes, page) => {
  const { w, h } = pageDims(page.size, page.orient);
  for (const s of strokes) for (let i = 0; i < s.pts.length; i += 3) {
    assert.ok(s.pts[i] >= 0 && s.pts[i] <= w && s.pts[i + 1] >= 0 && s.pts[i + 1] <= h, `Punkt ${s.pts[i]},${s.pts[i + 1]} in der Seite`);
  }
};

test('Schrift: alle Zeichen für Tabs, Akkorde und deutschen Text vorhanden', () => {
  for (const ch of '0123456789xhpb/\\~|#ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzÄÖÜäöüß .,:-–()!?') assert.ok(hasGlyph(ch), ch);
});

test('Schrift: Polylinien liegen im Kasten, Ausrichtung stimmt', () => {
  const cap = 60;
  const lines = textPolylines('Gitarre 123', 100, 500, cap);
  assert.ok(lines.length > 5);
  for (const pl of lines) {
    assert.equal(pl.length % 2, 0);
    for (let i = 0; i < pl.length; i += 2) {
      assert.ok(pl[i] >= 99 && pl[i] <= 100 + textWidth('Gitarre 123', cap) + 1);
      assert.ok(pl[i + 1] >= 500 - cap - 15 && pl[i + 1] <= 500 + cap / 3 + 1);
    }
  }
  const c = textPolylines('7', 300, 300, 30, { align: 'center', valign: 'middle' }).flat();
  const xs = c.filter((_, i) => i % 2 === 0), ys = c.filter((_, i) => i % 2 === 1);
  assert.ok(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 300) <= 2, 'waagerecht zentriert');
  assert.ok(Math.abs((Math.min(...ys) + Math.max(...ys)) / 2 - 300) <= 2, 'senkrecht zentriert');
  assert.equal(textPolylines('', 0, 0, 10).length, 0);
});

test('Papiersorten tab und chord: benannt, angehängt, Geometrie in der Seite', () => {
  assert.deepEqual(PAPERS.slice(-2), ['tab', 'chord']);
  assert.equal(PAPER_NAMES.tab, 'Gitarrentabs');
  for (const paper of ['tab', 'chord']) {
    for (const size of ['a5', 'a4', 'a3']) {
      for (const o of ['p', 'l']) {
        const { w, h } = pageDims(size, o);
        const g = paperGeometry(paper, o, size);
        assert.ok(g.lines.length > 0 && g.lines.length % 4 === 0);
        for (const arr of [g.lines, g.strongLines]) for (let i = 0; i < arr.length; i += 2) {
          assert.ok(arr[i] >= 0 && arr[i] <= w && arr[i + 1] >= 0 && arr[i + 1] <= h, `${paper} ${size} ${o}`);
        }
      }
    }
  }
});

test('Tab-Layout: A4 hoch 7 Systeme, quer 4; je 6 Saiten im Abstand 4 mm', () => {
  const p = tabLayout('p', 'a4');
  assert.equal(p.staves.length, 7);
  assert.equal(tabLayout('l', 'a4').staves.length, 4);
  assert.equal(p.string, 40);
  assert.ok(p.x1 + p.cols * p.step < p.x2);
  const lines = paperGeometry('tab', 'p', 'a4').lines;
  assert.equal(lines.length / 4, 7 * 6 + 1, 'eine Linie je Saite und die Titelzeile');
});

test('Akkord-Layout: A4 hoch 3 × 4 Kästchen, Griffbrett im Kästchen', () => {
  const L = chordLayout('p', 'a4');
  assert.equal(L.cols, 3);
  assert.equal(L.rows, 4);
  for (const c of L.cells) {
    const b = chordBox(c.cx, c.top);
    assert.ok(b.y0 + b.h < c.top + CHORD.cellH);
    assert.ok(b.x0 > c.cx - CHORD.cellW / 2 && b.x0 + b.w < c.cx + CHORD.cellW / 2);
  }
});

test('Akkord-Bibliothek: Namen eindeutig, 6 Saiten, Bünde 1–5', () => {
  assert.equal(new Set(CHORDS.map((c) => c.name)).size, CHORDS.length);
  for (const c of CHORDS) {
    assert.equal(c.frets.length, 6, c.name);
    for (const f of c.frets) assert.ok(Number.isInteger(f) && f >= -1 && f <= 5, c.name);
  }
  // Griffe wie auf dem Foto (tiefe E-Saite zuerst)
  assert.deepEqual(chordByName('E').frets, [0, 2, 2, 1, 0, 0]);
  assert.deepEqual(chordByName('G').frets, [3, 2, 0, 0, 0, 3]);
  assert.deepEqual(chordByName('Dm').frets, [-1, -1, 0, 2, 3, 1]);
  assert.equal(chordByName('X9'), null);
});

test('Tab-Cursor: Antippen trifft System, Saite und Spalte', () => {
  const L = tabLayout('p', 'a4');
  const c = tabCursorAt(TABP, L.x1 + 5 * L.step + 10, L.staves[2] + 3 * L.string - 8);
  assert.deepEqual(c, { kind: 'tab', staff: 2, string: 3, col: 5 });
  assert.equal(STRING_NAMES[c.string], 'D');
  assert.deepEqual(cursorPoint(TABP, c), { x: L.x1 + 5 * L.step, y: L.staves[2] + 3 * L.string });
  assert.equal(tabCursorAt({ ...TABP, paper: 'blank' }, 300, 400).kind, 'free');
  assert.equal(cursorRect(TABP, c).length, 4);
});

test('Tab-Taste: Zahl auf der Saite mit Unterbrechung, Cursor rückt weiter', () => {
  const L = tabLayout('p', 'a4');
  const c = { kind: 'tab', staff: 0, string: 1, col: 3 };
  const r = placeTabKey(TABP, c, { type: 'fret', value: '12' }, { color: 2 });
  assert.deepEqual(r.next, { ...c, col: 4 });
  const [ko, ...digits] = r.strokes;
  assert.equal(ko.color, '#ffffff', 'weiße Unterbrechung zuerst');
  assert.equal(ko.pts[1], L.staves[0] + L.string);
  assert.ok(digits.length >= 2 && digits.every((s) => s.color === 2 && s.type === 'p'));
  // weiter nach unten (Akkord in Tabs), am Ende der Zeile ins nächste System
  assert.deepEqual(placeTabKey(TABP, c, { type: 'fret', value: '0' }, { advance: 'down' }).next, { ...c, string: 2 });
  assert.deepEqual(placeTabKey(TABP, { ...c, col: L.cols }, { type: 'space' }).next, { ...c, staff: 1, col: 1 });
  const bar = placeTabKey(TABP, c, { type: 'bar' });
  assert.equal(bar.strokes.length, 1);
  assert.equal(bar.strokes[0].pts[4] - bar.strokes[0].pts[1], 5 * TAB.string, 'Taktstrich über das ganze System');
  // Striche überstehen Speichern und Laden
  const back = decodeStrokes(encodeStrokes(r.strokes));
  assert.equal(back.length, r.strokes.length);
  assert.equal(back[0].color, '#ffffff');
});

test('Akkorde setzen: Kästchen auf dem Akkord-Papier, Name über dem Tab-System, frei mit Griffbrett', () => {
  const L = chordLayout('p', 'a4');
  const c = chordCursorAt(CHP, L.cells[4].cx + 30, L.cells[4].top + 300);
  assert.deepEqual(c, { kind: 'cell', index: 4 });
  const r = placeChord(CHP, c, chordByName('Am'));
  assert.deepEqual(r.next, { kind: 'cell', index: 5 });
  inPage(r.strokes, CHP);
  // x auf der tiefen E-Saite (Am: x02210), 3 Punkte, kein Griffbrett (vorgedruckt)
  const withBox = chordDiagramStrokes(chordByName('Am'), 500, 500, { box: true });
  assert.equal(withBox.length - r.strokes.length, 6 + 5 + 1, 'Griffbrett = 6 Saiten, 5 Bünde, Sattel');
  const tL = tabLayout('p', 'a4');
  const n = chordCursorAt(TABP, tL.x1 + 4 * tL.step, tL.staves[1] - 60, 'name');
  assert.deepEqual(n, { kind: 'name', staff: 1, col: 4 });
  const nr = placeChord(TABP, n, chordByName('G'), { mode: 'name' });
  assert.ok(nr.next.col > 4);
  for (const s of nr.strokes) for (let i = 1; i < s.pts.length; i += 3) assert.ok(s.pts[i] < tL.staves[1], 'Name über dem System');
  const free = placeChord({ paper: 'blank', orient: 'p', size: 'a4' }, { kind: 'free', x: 600, y: 600 }, chordByName('F'));
  assert.ok(free.strokes.length > 12);
  assert.equal(free.next.x, 1080);
});

test('Text setzen: linksbündig, danach eine Zeile tiefer', () => {
  const r = placeText(TABP, { kind: 'free', x: 200, y: 200 }, 'Jingle Bells', { cap: 50 });
  assert.equal(r.next.x, 200);
  assert.ok(r.next.y > 280);
  assert.ok(Math.min(...r.strokes.map((s) => s.pts[0])) >= 200);
});

test('Vorlage Musik › Gitarre: Tab-Seite und Akkord-Seite aus dem Foto', () => {
  const [s1, s2] = gitarreSeiten();
  assert.equal(s1.paper, 'tab');
  assert.equal(s2.paper, 'chord');
  const a = decodeStrokes(s1.strokes), b = decodeStrokes(s2.strokes);
  inPage(a, s1);
  inPage(b, s2);
  assert.ok(a.length > 200 && b.length > 50);
  assert.equal(GITARRE_CHORDS.length, 8);
  // Spalten der Zeilen passen auf ein System
  const L = tabLayout('p', 'a4');
  const row = rowColumns([[95, 'D', 0], [130, 'B', 0], [462, '|'], [470, 'G', 2]], 34);
  assert.deepEqual(row.map((r) => r.col), [1, 2, 12, 13]);
  assert.equal(row[0].string, 3);
  assert.ok(L.cols >= 30);
});

test('Titel: Titelzeile auf Tab- und Akkord-Papier, Striche darin werden erkannt, langer Text wird kleiner', () => {
  assert.equal(titleZone({ paper: 'blank', orient: 'p', size: 'a4' }), null);
  assert.deepEqual(titleStrokes({ paper: 'lined', orient: 'p', size: 'a4' }, 'X'), []);
  for (const page of [TABP, CHP, { ...TABP, orient: 'l', size: 'a5' }]) {
    const t = titleStrokes(page, 'Stairway to Heaven');
    assert.ok(t.length > 10);
    assert.ok(t.every((s) => inTitleZone(page, s)), page.paper + ' Titel liegt in der Titelzeile');
    inPage(t, page);
  }
  const long = titleStrokes(TABP, 'Ein sehr langer Liedtitel, der nicht auf eine Zeile passen würde, wenn er groß bliebe');
  inPage(long, TABP);
  // Noten im ersten System gehören nicht zum Titel
  const note = placeTabKey(TABP, { kind: 'tab', staff: 0, string: 0, col: 3 }, { type: 'fret', value: '5' }).strokes;
  assert.ok(note.every((s) => !inTitleZone(TABP, s)));
  // Vorlage: Titel und Lesezeichen
  assert.deepEqual(gitarreSeiten().map((p) => p.title), ['Jingle Bells – Part 1 (Yousician)', 'Guitar Tabs – Grundakkorde']);
});

test('Löschen am Cursor: trifft genau die Note (mit Unterbrechung), nicht die Nachbarn; Taktstrich und Akkord im Kästchen', () => {
  const c = { kind: 'tab', staff: 1, string: 2, col: 6 };
  const mine = placeTabKey(TABP, c, { type: 'fret', value: '12' }).strokes;
  const left = placeTabKey(TABP, { ...c, col: 5 }, { type: 'fret', value: '10' }).strokes;
  const right = placeTabKey(TABP, { ...c, col: 7 }, { type: 'fret', value: '3' }).strokes;
  const below = placeTabKey(TABP, { ...c, string: 3 }, { type: 'fret', value: '2' }).strokes;
  const hit = cursorHit(TABP, c);
  assert.ok(mine.every(hit), 'Zahl und weiße Unterbrechung');
  assert.ok(![...left, ...right, ...below].some(hit), 'Nachbarn bleiben');
  const bar = placeTabKey(TABP, { ...c, col: 8 }, { type: 'bar' }).strokes;
  assert.ok(bar.every(cursorHit(TABP, { ...c, col: 8, string: 0 })), 'Taktstrich von jeder Saite aus');
  assert.ok(!bar.some(hit));
  const cell = { kind: 'cell', index: 2 };
  const chord = placeChord(CHP, cell, chordByName('G')).strokes;
  const other = placeChord(CHP, { kind: 'cell', index: 3 }, chordByName('C')).strokes;
  const ch = cursorHit(CHP, cell, { mode: 'diagram' });
  assert.ok(chord.every(ch));
  assert.ok(!other.some(ch));
});

import { gapShift as _gapShift, tabLayout as _tl, placeTabKey as _ptk } from '../../js/ink/guitar.js';
{
  const assert = (await import('node:assert/strict')).default;
  const page = { paper: 'tab', orient: 'portrait', size: 'a4' };
  const L = _tl('portrait', 'a4');
  let n = 0;
  const note = (staff, col) => _ptk(page, { kind: 'tab', staff, string: 2, col }, { type: 'fret', value: '5' }).strokes.map((s) => ({ ...s, id: 'n' + n++ }));
  const a = note(0, 3), b = note(0, 5), e = note(0, L.cols), d = note(1, 2);
  const g = _gapShift(page, { kind: 'tab', staff: 0, string: 0, col: 4 }, [...a, ...b, ...e, ...d]);
  assert.ok(a.every((s) => !g.ids.has(s.id)), 'vor dem Cursor bleibt');
  const nb = g.add.find((s) => s.id === b[0].id);
  assert.equal(nb.pts[0], b[0].pts[0] + L.step);
  const ne = g.add.find((s) => s.id === e[0].id);
  assert.equal(ne.pts[1] - e[0].pts[1], L.staves[1] - L.staves[0], 'Überlauf ins nächste System');
  assert.equal(ne.pts[0] - e[0].pts[0], (1 - L.cols) * L.step);
  const nd = g.add.find((s) => s.id === d[0].id);
  assert.equal(nd.pts[0], d[0].pts[0] + L.step, 'nächstes System rückt mit');
  assert.equal(g.spill.length, 0);
  const last = L.staves.length - 1;
  const z = note(last, L.cols);
  const g2 = _gapShift(page, { kind: 'tab', staff: last, string: 0, col: 1 }, z);
  assert.equal(g2.spill.length, z.length, 'letztes System läuft auf die nächste Seite über');
  assert.equal(g2.spill[0].pts[1] - z[0].pts[1], L.staves[0] - L.staves[last]);
  assert.equal(_gapShift(page, { kind: 'free', x: 1, y: 1 }, []), null);
  console.log('gapShift ok');
}

import { gapClose as _gapClose } from '../../js/ink/guitar.js';
{
  const assert = (await import('node:assert/strict')).default;
  const page = { paper: 'tab', orient: 'portrait', size: 'a4' };
  const L = _tl('portrait', 'a4');
  let n = 0;
  const note = (staff, col) => _ptk(page, { kind: 'tab', staff, string: 2, col }, { type: 'fret', value: '5' }).strokes.map((s) => ({ ...s, id: 'c' + n++ }));
  const all = [...note(0, 3), ...note(0, 5), ...note(0, L.cols - 3), ...note(1, 1), ...note(1, 2)];
  // Einfügen bei Spalte 4, dann Schließen bei Spalte 4 → wieder wie vorher
  const ins = _gapShift(page, { kind: 'tab', staff: 0, string: 0, col: 4 }, all);
  const after = [...all.filter((s) => !ins.ids.has(s.id)), ...ins.add];
  assert.equal(_gapClose(page, { kind: 'tab', staff: 0, string: 0, col: 3 }, after).err, 'notEmpty');
  const cl = _gapClose(page, { kind: 'tab', staff: 0, string: 0, col: 4 }, after);
  const back2 = [...after.filter((s) => !cl.ids.has(s.id)), ...cl.add];
  const key = (arr) => arr.map((s) => s.id + ':' + Array.from(s.pts).join(',')).sort().join('|');
  assert.equal(key(back2), key(all), 'Schließen macht Einfügen rückgängig');
  assert.equal(cl.full, false);
  // volles System: Spalte 1 des nächsten Systems rückt in die letzte Spalte nach
  const f = [...note(0, 2), ...note(0, L.cols), ...note(1, 1), ...note(1, 3)];
  const c3 = _gapClose(page, { kind: 'tab', staff: 0, string: 0, col: 1 }, f);
  const m = c3.add.find((s) => s.id === f.find((x) => x.id.startsWith('c') && x.pts[1] > L.staves[1] - 20).id);
  assert.ok(m.pts[1] < L.staves[1] - 20, 'nach oben gerückt');
  // Fortsetzung von der vorigen Seite: Spalte 1 von System 1 wandert hoch
  const nx = note(0, 1);
  const c2 = _gapClose(page, null, [...nx, ...note(0, 2)], { continued: true });
  assert.equal(c2.up.length, nx.length);
  assert.equal(c2.up[0].pts[1] - nx[0].pts[1], L.staves[L.staves.length - 1] - L.staves[0]);
  console.log('gapClose ok');
}
