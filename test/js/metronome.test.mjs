// Metronom: Taktgeber und Einstellungen (js/ui/metronome.js), ohne Ton.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanPrefs, createBeat } from '../../js/ui/metronome.js';

const run = (beat, from, to, step = 0.025) => {
  const out = [];
  for (let t = from; t < to; t += step) out.push(...beat.due(t));
  return out;
};

test('gleichmäßige Schläge, Eins alle vier', () => {
  const list = run(createBeat(0, 120, 4), 0, 4);
  assert.deepEqual(list.slice(0, 6).map((x) => x.i), [0, 1, 2, 3, 0, 1]);
  list.forEach((x, k) => assert.ok(Math.abs(x.t - k * 0.5) < 1e-9, 'ohne Drift'));
  assert.equal(list.length, 9);
});

test('neues Tempo gilt ab dem nächsten Schlag, neue Taktart beginnt mit der Eins', () => {
  const b = createBeat(0, 60, 4);
  assert.equal(run(b, 0, 1.5).length, 2);
  b.set(120, 4);
  assert.deepEqual(run(b, 1.5, 2.6).map((x) => [x.t, x.i]), [[2, 2], [2.5, 3]]);
  b.set(120, 3);
  assert.deepEqual(run(b, 2.6, 4.45).map((x) => x.i), [0, 1, 2, 0]);
});

test('nach einer Pause kein Schwall verpasster Schläge, der Takt stimmt weiter', () => {
  const b = createBeat(0, 60, 4);
  b.due(0);
  const list = b.due(10.95);
  assert.deepEqual(list, [{ t: 11, i: 3 }]);
});

test('Einstellungen: Grenzen und kaputte Werte', () => {
  assert.deepEqual(cleanPrefs(null), { bpm: 80, beats: 4, sound: true });
  assert.deepEqual(cleanPrefs({ bpm: 999, beats: 5, sound: false }), { bpm: 220, beats: 4, sound: false });
  assert.deepEqual(cleanPrefs({ bpm: 1, beats: 3 }), { bpm: 40, beats: 3, sound: true });
});
