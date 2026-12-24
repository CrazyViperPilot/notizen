// node --test test/js/update.test.mjs  (Hinweis auf eine neue Version, ARCHITEKTUR 7.3)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { watchUpdate, checkOnReturn } from '../../js/update.js';

const worker = (controller) => Object.assign(new EventTarget(), { controller });
const change = (sw) => sw.dispatchEvent(new Event('controllerchange'));

test('Hinweis: neuer Service Worker übernimmt eine offene App, genau einmal', () => {
  const sw = worker({});
  let n = 0;
  watchUpdate(sw, () => n++);
  assert.equal(n, 0);
  change(sw); change(sw);
  assert.equal(n, 1);
});

test('Hinweis: nicht beim allerersten Besuch, wohl aber beim nächsten Wechsel', () => {
  const sw = worker(null);
  let n = 0;
  watchUpdate(sw, () => n++);
  change(sw);
  assert.equal(n, 0);
  change(sw);
  assert.equal(n, 1);
});

test('Nachsehen beim Zurückkehren höchstens einmal pro Stunde', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const doc = Object.assign(new EventTarget(), { hidden: false });
  let n = 0;
  checkOnReturn({ update: async () => { n++; } }, doc);
  const back = () => doc.dispatchEvent(new Event('visibilitychange'));
  back();
  assert.equal(n, 0);
  t.mock.timers.setTime(1000 + 61 * 60000);
  back(); back();
  assert.equal(n, 1);
});
