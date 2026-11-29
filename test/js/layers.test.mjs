// Ebenen (js/ink/layers.js) und das Feld "l" im Strich-Format (js/ink/codec.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const { cleanLayers, serializeLayers, visibleStrokes, layerIndex, layersOfMeta, pageStrokes, MAX_LAYERS, cleanName } = await import('../../js/ink/layers.js');
const { encodeStrokes, decodeStrokes } = await import('../../js/ink/codec.js');
const { eraseSplit } = await import('../../js/ink/stroke.js');

const st = (id, layer, type = 'p') => ({ id, type, color: 0, width: 1, pts: Int32Array.from([0, 0, 128, 10, 10, 128]), ...(layer ? { layer } : {}) });

test('codec: Ebene "l" wird gespeichert und gelesen', () => {
  const raw = encodeStrokes([st('a', 'ab12'), st('b')]);
  const arr = JSON.parse(raw);
  assert.equal(arr[0].l, 'ab12');
  assert.equal('l' in arr[1], false);
  const back = decodeStrokes(raw);
  assert.equal(back[0].layer, 'ab12');
  assert.equal(back[1].layer, undefined);
});

test('codec: ungültige Ebenen-IDs werden ignoriert', () => {
  const raw = JSON.stringify([{ i: 'a', t: 'p', c: 0, w: 1, l: '<script>', p: [0, 0, 1, 1, 1, 0] }, { i: 'b', t: 'p', c: 0, w: 1, l: 5, p: [0, 0, 1] }]);
  const back = decodeStrokes(raw);
  assert.equal(back.length, 2);
  assert.equal(back[0].layer, undefined);
  assert.equal(back[1].layer, undefined);
});

test('cleanLayers: bereinigt, begrenzt, entfernt Doppelte', () => {
  assert.equal(cleanLayers(null), null);
  assert.equal(cleanLayers([]), null);
  assert.equal(cleanLayers('x'), null);
  const many = Array.from({ length: 20 }, (_, i) => ({ i: 'l' + i, n: 'E' + i }));
  assert.equal(cleanLayers(many).length, MAX_LAYERS);
  const l = cleanLayers([{ i: 'aa', n: '  Skizze\u0007 ', h: 1 }, { i: 'aa', n: 'doppelt' }, { i: 'BAD!', n: 'x' }, { i: 'bb' }]);
  assert.deepEqual(l, [{ id: 'aa', name: 'Skizze', hidden: true }, { id: 'bb', name: 'Ebene 2', hidden: false }]);
});

test('serializeLayers ↔ cleanLayers', () => {
  const l = [{ id: 'aa', name: 'Unten', hidden: false }, { id: 'bb', name: 'Oben', hidden: true }];
  const ser = serializeLayers(l);
  assert.deepEqual(ser, [{ i: 'aa', n: 'Unten' }, { i: 'bb', n: 'Oben', h: 1 }]);
  assert.deepEqual(cleanLayers(ser), l);
  assert.equal(serializeLayers(null), null);
});

test('cleanName: kürzt und ersetzt leer durch Standard', () => {
  assert.equal(cleanName('', 'Ebene 3'), 'Ebene 3');
  assert.equal(cleanName('x'.repeat(100)).length, 40);
});

test('layerIndex: unbekannte oder fehlende Ebene → unterste', () => {
  const L = [{ id: 'aa' }, { id: 'bb' }];
  assert.equal(layerIndex(st('1', 'bb'), L), 1);
  assert.equal(layerIndex(st('1', 'zz'), L), 0);
  assert.equal(layerIndex(st('1'), L), 0);
  assert.equal(layerIndex(st('1', 'bb'), null), 0);
});

test('visibleStrokes: Reihenfolge nach Ebene, ausgeblendete fehlen', () => {
  const L = [{ id: 'aa', hidden: false }, { id: 'bb', hidden: false }, { id: 'cc', hidden: true }];
  const s = [st('1', 'bb'), st('2', 'aa'), st('3', 'cc'), st('4'), st('5', 'bb')];
  assert.deepEqual(visibleStrokes(s, L).map((x) => x.id), ['2', '4', '1', '5']);
  assert.equal(visibleStrokes(s, null), s);
  assert.deepEqual(visibleStrokes(s, [{ id: 'aa', hidden: true }]), []);
});

test('pageStrokes: Seite mit meta.layers', () => {
  const page = {
    strokes: encodeStrokes([st('1', 'bb'), st('2', 'aa'), st('3', 'cc')]),
    meta: JSON.stringify({ label: 'x', layers: [{ i: 'aa', n: 'A' }, { i: 'bb', n: 'B' }, { i: 'cc', n: 'C', h: 1 }] }),
  };
  assert.deepEqual(pageStrokes(page).map((x) => x.id), ['2', '1']);
  assert.deepEqual(pageStrokes({ strokes: page.strokes, meta: null }).map((x) => x.id), ['1', '2', '3']);
  assert.deepEqual(pageStrokes({ strokes: null }), []);
  assert.equal(layersOfMeta('{kaputt'), null);
});

test('Teil-Radierer: Stücke behalten die Ebene', () => {
  const s = { id: 'a', type: 'p', color: 0, width: 1, layer: 'ab', pts: Int32Array.from([0, 0, 128, 100, 0, 128, 200, 0, 128]) };
  const pieces = eraseSplit(s, 100, 0, 100, 0, 10);
  assert.ok(pieces.length >= 2);
  for (const p of pieces) assert.equal(p.layer, 'ab');
});
