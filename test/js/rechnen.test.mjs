import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTask, solve, layoutStrokes, randomTask, trimZeros } from '../../js/ink/rechnen.js';

// exakter Vergleich über BigInt mit 12 Nachkommastellen
const S = 12;
/** bei „…“ das erwartete Ergebnis auf die gezeigten Nachkommastellen kürzen */
function same(answer, exp) {
  if (!answer.endsWith('…')) return toBig(answer) === exp;
  const dec = (answer.split(',')[1] || '').length - 1;
  const cut = 10n ** BigInt(S - dec);
  return toBig(answer) === (exp / cut) * cut;
}
const toBig = (s) => { const [i, f = ''] = s.replace('…', '').split(','); return BigInt(i + f.padEnd(S, '0').slice(0, S)); };
function expected(task) {
  const v = task.nums.map((n) => toBig(n.i + (n.f ? ',' + n.f : '')));
  const sc = 10n ** BigInt(S);
  if (task.op === '+') return v.reduce((a, b) => a + b, 0n);
  if (task.op === '−') return v[0] - v[1];
  if (task.op === '·') return (v[0] * v[1]) / sc;
  return (v[0] * sc) / v[1];
}

function noClash(sol) {
  const seen = new Set();
  for (const it of sol.items) {
    const k = `${it.r}:${it.c}:${it.edge ? 'e' : it.small ? 's' : 'n'}`;
    assert.ok(!seen.has(k), `doppelt belegt ${k}`);
    seen.add(k);
    assert.ok(it.c >= 0 && it.c < sol.cols && it.r >= 0 && it.r < sol.rows);
    assert.ok(it.step >= 0 && it.step < sol.steps.length);
  }
  for (const l of sol.lines) assert.ok(l.c0 >= 0 && l.c1 < sol.cols && l.c0 <= l.c1);
  // jeder Schritt außer der Aufgabe bringt etwas aufs Blatt oder ist der Schlusssatz
  for (let k = 1; k < sol.steps.length - 1; k++) {
    assert.ok(sol.items.some((it) => it.step === k) || sol.lines.some((l) => l.step === k), `Schritt ${k} leer: ${sol.steps[k]}`);
  }
}

test('parseTask: Schreibweisen und Fehler', () => {
  assert.equal(parseTask('345 + 278').text, '345 + 278');
  assert.equal(parseTask('12.5 x 3').text, '12,5 · 3');
  assert.equal(parseTask('84/4=').op, ':');
  assert.equal(parseTask('9 - 4').op, '−');
  assert.equal(parseTask('007,50*2').nums[0].i, '7');
  assert.ok(parseTask('').error);
  assert.ok(parseTask('3 + 4 − 2').error);
  assert.ok(parseTask('4 − 9').error);
  assert.ok(parseTask('5 : 0').error);
  assert.ok(parseTask('5 : 0,0').error);
  assert.ok(parseTask('1,23456 + 1').error);
  assert.ok(parseTask('1 · 2 · 3').error);
  assert.ok(parseTask('abc').error);
  assert.ok(parseTask('1,,2+3').error);
});

test('Ergebnisse der Beispiele', () => {
  const r = (t, o) => solve(parseTask(t), o);
  assert.equal(r('345+278').answer, '623');
  assert.equal(r('12,5+3,75+0,8').result, '17,05');
  assert.equal(r('4518-1739').answer, '2779');
  assert.equal(r('100,5-99,9').answer, '0,6');
  assert.equal(r('324*123').answer, '39852');
  assert.equal(r('0,25*0,3').answer, '0,075');
  assert.equal(r('2,5*4').answer, '10');
  assert.equal(r('756:4').answer, '189');
  const d = r('1234:12');
  assert.equal(d.answer, '102');
  assert.equal(d.rest, '10');
  assert.equal(r('7:3', { divMode: 'komma' }).answer, '2,3333…');
  assert.equal(r('3:4', { divMode: 'komma' }).answer, '0,75');
  assert.equal(r('12,5:0,5').answer, '25');
  assert.equal(r('1:16', { divMode: 'komma' }).answer, '0,0625');
  assert.equal(trimZeros('3,50'), '3,5');
});

test('Lösungsweg: Schritte und Raster', () => {
  const s = solve(parseTask('756 : 4'));
  assert.match(s.steps[0], /Aufgabe/);
  assert.match(s.steps[1], /passt 4 in 7/);
  assert.match(s.steps.at(-1), /Fertig: 756 : 4 = 189/);
  // Ergebnis 189 steht in Zeile 0 rechts vom =
  const row0 = s.items.filter((it) => it.r === 0 && !it.edge).sort((a, b) => a.c - b.c).map((it) => it.t).join('');
  assert.equal(row0, '756:4=189');
  noClash(s);
  const add = solve(parseTask('478 + 356'));
  assert.ok(add.items.some((it) => it.small && it.t === '1'));   // Übertrag
});

test('Zufallsaufgaben: richtig gelöst, keine Überschneidung, passt aufs Blatt', () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (const level of [5, 6]) {
    for (const op of ['+', '−', '·', ':']) {
      for (let k = 0; k < 150; k++) {
        const text = randomTask(op, level, rnd);
        const task = parseTask(text);
        assert.ok(!task.error, `${text}: ${task.error}`);
        for (const divMode of op === ':' ? ['rest', 'komma'] : ['rest']) {
          const sol = solve(task, { divMode });
          noClash(sol);
          assert.ok(sol.cols <= 34, `${text} zu breit: ${sol.cols}`);
          if (op === ':' && divMode === 'rest' && !task.nums.some((n) => n.f)) {
            const [D, d] = task.nums.map((n) => BigInt(n.i));
            assert.equal(sol.answer, String(D / d), text);
            assert.equal(sol.rest, String(D % d), text);
          } else {
            assert.ok(same(sol.answer, expected(task)), `${text} = ${sol.answer}`);
            if (op === ':' && level === 6) assert.ok(sol.exact, `${text} sollte aufgehen`);
          }
        }
      }
    }
  }
});

test('Grenzfälle: große Zahlen bleiben schmal genug', () => {
  for (const t of ['999999999+999999999+999999999+999999999+999999999', '999999999,9999-0,0001', '999999·999999', '999999999:9999', '1:7']) {
    const s = solve(parseTask(t), { divMode: 'komma' });
    noClash(s);
    assert.ok(s.cols <= 34, `${t}: ${s.cols}`);
    assert.ok(same(s.answer, expected(parseTask(t))), `${t} = ${s.answer}`);
  }
});

test('layoutStrokes: Schritte filtern, Farben je Schritt', () => {
  const s = solve(parseTask('25 + 17'));
  const all = layoutStrokes(s, { x0: 100, y0: 200 });
  const first = layoutStrokes(s, { x0: 100, y0: 200, upto: 0 });
  assert.ok(first.length > 0 && first.length < all.length);
  const col = layoutStrokes(s, { from: 1, colorOf: (k) => (k === 1 ? '#ff0000' : 1) });
  assert.ok(col.some((st) => st.color === '#ff0000'));
  for (const st of all) {
    assert.equal(st.type, 'p');
    for (let i = 0; i < st.pts.length; i += 3) { assert.ok(st.pts[i] >= 100 && st.pts[i] < 100 + s.cols * 50 + 5); assert.ok(st.pts[i + 1] >= 200); }
  }
});

test('Vorlage Mathe › Schriftlich rechnen: drei Rechenkästchen-Seiten, Aufgaben im Raster', async () => {
  const { rechnenSeiten } = await import('../../js/ink/rechnen-vorlage.js');
  const { decodeStrokes } = await import('../../js/ink/codec.js');
  const seiten = rechnenSeiten();
  assert.deepEqual(seiten.map((s) => [s.title, s.paper, s.orient]), [['Klasse 5', 'math', 'p'], ['Klasse 6', 'math', 'p'], ['Eigene Aufgaben', 'math', 'p']]);
  for (const s of seiten) {
    assert.equal(typeof s.strokes, 'string');
    for (const st of decodeStrokes(s.strokes)) {
      for (let i = 0; i < st.pts.length; i += 3) { assert.ok(st.pts[i] > 150 && st.pts[i] < 1950); assert.ok(st.pts[i + 1] > 100 && st.pts[i + 1] < 2900); }
    }
  }
});

test('Aufgabe antippen: taskAt findet die Aufgabe aus meta.rechnen', async () => {
  const { taskAt } = await import('../../js/ui/rechnen-panel.js');
  const { vorlageAufgaben } = await import('../../js/ink/rechnen-vorlage.js');
  const list = vorlageAufgaben('Klasse 5');
  assert.equal(list.length, 6);
  const second = list[1];   // 4518 − 1739, rechte Spalte oben
  const hit = taskAt(list, second.x + 60, second.y + 30);
  assert.equal(hit.text, '4518 − 1739');
  assert.equal(hit.sol.answer, '2779');
  assert.equal(taskAt(list, second.x + 60, second.y + 600), null);   // darunter: Platz zum Rechnen, keine Auswahl
  assert.equal(taskAt(list, 1000, 50), null);
  assert.equal(taskAt([{ x: 0, y: 0, t: 'Unsinn' }], 10, 10), null);
  const k6 = vorlageAufgaben('Klasse 6');
  assert.equal(taskAt(k6, k6[3].x + 10, k6[3].y + 10).sol.answer, '25');   // 17,5 : 0,7
});
