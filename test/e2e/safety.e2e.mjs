// Nichts geht verloren (ARCHITEKTUR 18.3, 18.4): Striche auf noch nicht geladenen Seiten überstehen Schließen und Neustart,
// abgelehnte Änderungen werden erneut versucht, einzelne Blätter kommen aus dem Papierkorb zurück, Konfliktseiten werden gezeigt.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE, chromium, newDevice, createUser, loginApi, pen, segment, until, gotoHash, waitApp, waitSync, localPages, strokesOf, assertNoErrors, MODEL_URL, API_JS_URL,
} from './helpers.mjs';

const model = (page, fn, arg) => page.evaluate(`(async () => { const m = await import(${JSON.stringify(MODEL_URL)}); return (${fn})(m, ${JSON.stringify(arg ?? null)}); })()`);
const ink = (id) => JSON.stringify([{ i: id, t: 'p', c: 0, w: 1, s: 1, p: [100, 100, 128, 50, 0, 0, 50, 10, 0] }]);

const shot = (page, name) => (process.env.E2E_SHOTS ? page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png` }) : null);

async function open(browser, user, prepare = null) {
  const d = await newDevice(browser);
  await loginApi(d.page, user.username, user.password);
  if (prepare) await prepare(d);
  await d.page.goto(BASE);
  await waitApp(d.page);
  return d;
}
const newNote = (page, title, strokes) => model(page, async (m, a) => {
  const n = await m.createNote({ title: a.title, folderId: null });
  await m.saveStrokes((await m.listPages(n.id))[0].id, a.strokes);
  return n.id;
}, { title, strokes });

test('Entwurf auf ungeladener Seite, Papierkorb für Blätter, Konflikthinweis', { timeout: 200000 }, async () => {
  const browser = await chromium.launch();
  try {
    const admin = await newDevice(browser);
    const user = await createUser(admin.page, 'sicher');
    const A = await open(browser, user);
    const note = await newNote(A.page, 'Heft', ink('alt'));
    const second = await model(A.page, async (m, id) => { const p = await m.addPage(id, null, { paper: 'lined', orient: 'p', size: 'a4' }); await m.saveStrokes(p.id, JSON.stringify([{ i: 'zwei', t: 'p', c: 0, w: 1, s: 1, p: [9, 9, 9] }])); return p.id; }, note);
    await waitSync(A.page);

    // Gerät B bekommt das Verzeichnis, aber die Striche nicht (Verbindung bricht dazwischen ab)
    let block = true;
    const B = await open(browser, user, (d) => d.context.route(/r=sync_pages/, (r) => (block ? r.abort() : r.continue())));
    await until(async () => (await localPages(B.page, note)).length === 2, { what: 'Seiten auf B bekannt' });
    assert.equal((await localPages(B.page, note))[0].strokes, null);
    await gotoHash(B.page, '#/n/' + note);
    await B.page.locator('.ed-hint', { hasText: 'Seite wird geladen' }).waitFor();
    await pen(B.page, segment(300, 600, 1500, 600));
    await until(async () => (await model(B.page, async (m) => m.pendingCount())) === 1, { what: 'Entwurf liegt auf dem Gerät' });
    await gotoHash(B.page, '#/');
    await B.page.locator('.lib').waitFor();
    // Blatt löschen, dessen Inhalt B nie hatte: muss trotzdem ankommen
    await model(B.page, async (m, id) => m.deletePage(id), second);
    await B.page.reload();
    await waitApp(B.page);
    await gotoHash(B.page, '#/n/' + note);
    await B.page.locator('.nz-page').first().waitFor();
    assert.equal((await localPages(B.page, note))[0].strokes, null, 'immer noch nicht geladen');
    block = false;
    await waitSync(B.page);
    await until(async () => (await strokesOf(B.page, note)).length === 2, { what: 'Entwurf und Serverstriche vereint' });
    await waitSync(B.page);
    await waitSync(A.page);
    const ids = (await strokesOf(A.page, note)).map((s) => s.id);
    assert.ok(ids.length === 2 && ids.includes('alt'), 'nichts überschrieben, nichts doppelt');
    assert.equal((await localPages(A.page, note)).length, 1, 'gelöschtes Blatt ist auch auf A weg');

    // Papierkorb zeigt das einzelne Blatt mit Vorschau; leere Blätter nicht
    await model(A.page, async (m, id) => { const p = await m.addPage(id, null, { paper: 'lined', orient: 'p', size: 'a4' }); await m.deletePage(p.id); }, note);
    await gotoHash(A.page, '#/trash');
    const row = A.page.locator('.trash-row');
    await row.filter({ hasText: 'Blatt aus dieser Notiz' }).waitFor();
    assert.equal(await row.count(), 1);
    assert.match(await row.textContent(), /Heft/);
    await row.locator('img').waitFor();
    await shot(A.page, 'papierkorb');
    await row.getByRole('button', { name: 'Wiederherstellen' }).click();
    await until(async () => (await row.count()) === 0, { what: 'Papierkorb leer' });
    const back = await localPages(A.page, note);
    assert.deepEqual([back.length, back[1].id, back[1].strokes[0].id], [2, second, 'zwei'], 'an der alten Stelle');
    // Ist die ganze Notiz gelöscht, steht nur die Notiz im Papierkorb
    await model(A.page, async (m, a) => { await m.deletePage(a.second); await m.deleteNote(a.note); }, { second, note });
    await until(async () => (await row.count()) === 1 && /Notiz · /.test(await row.textContent()), { what: 'nur die Notiz' });
    await model(A.page, async (m, a) => { await m.restoreNote(a.note); await m.purge('page', a.second); }, { second, note });
    await waitSync(A.page);
    await waitSync(B.page);

    // Konflikt: beide Fassungen bleiben, die zweite trägt den Hinweis
    const first = back[0].id;
    await A.context.setOffline(true);
    await model(A.page, async (m, a) => m.saveStrokes(a.id, a.s), { id: first, s: ink('vonA') });
    await model(B.page, async (m, a) => m.saveStrokes(a.id, a.s), { id: first, s: ink('vonB') });
    await waitSync(B.page);
    await A.context.setOffline(false);
    await waitSync(A.page);
    await gotoHash(A.page, '#/n/' + note);
    const bar = A.page.locator('.ed-conflict');
    await bar.filter({ hasText: 'gleichzeitig geändert' }).waitFor();
    await bar.getByRole('button', { name: 'Ansehen' }).click();
    await bar.getByRole('button', { name: 'Beide behalten' }).waitFor();
    await shot(A.page, 'konflikt');
    await bar.getByRole('button', { name: 'Beide behalten' }).click();
    await bar.waitFor({ state: 'hidden' });
    assert.deepEqual((await localPages(A.page, note)).map((p) => p.conflict), [0, 0]);
    await waitSync(A.page);
    await waitSync(B.page);
    assert.deepEqual((await localPages(B.page, note)).map((p) => p.conflict), [0, 0], 'Hinweis ist auch auf B erledigt');
    assertNoErrors([...A.errors, ...B.errors]);
  } finally {
    await browser.close();
  }
});

test('Speicher voll: Änderung bleibt, wird erklärt und später hochgeladen', { timeout: 200000 }, async () => {
  const browser = await chromium.launch();
  try {
    const admin = await newDevice(browser);
    const user = await createUser(admin.page, 'voll');
    const quota = (mb) => admin.page.evaluate(async ({ u, id, mb }) => { const { api } = await import(u); await api.post('admin_user_update', { id, quota_mb: mb }); }, { u: API_JS_URL, id: user.id, mb });
    await quota(1);
    const A = await open(browser, user);
    await waitSync(A.page);
    const big = await model(A.page, async (m) => {
      const n = await m.createNote({ title: 'Riesig', folderId: null });
      // drei dicht beschriebene Seiten, zusammen über 1 MB
      const line = (k) => ({ i: 'g' + k, t: 'p', c: 0, w: 1, s: 1, p: [100 + (k % 10) * 180, 200 + Math.floor(k / 10) * 28, 128, ...Array.from({ length: 498 }, (_, i) => [1, (i % 5) - 2, 0][i % 3])] });
      const s = JSON.stringify(Array.from({ length: 400 }, (_, k) => line(k)));
      await m.saveStrokes((await m.listPages(n.id))[0].id, s);
      for (let i = 0; i < 2; i++) await m.saveStrokes((await m.addPage(n.id, null, { paper: 'lined', orient: 'p' })).id, s);
      return n.id;
    });
    const failed = () => model(A.page, async (m) => { await m.syncNow(); return m.syncStatus().failed || 0; });
    await until(async () => (await failed()) === 1, { what: 'abgelehnt' });
    await failed();
    assert.equal(await failed(), 1, 'keine Endlosschleife, bleibt gemerkt');
    const badge = A.page.locator('.nz-status').first();
    await badge.click();
    const dlg = A.page.locator('.nz-dialog', { hasText: 'Nicht hochgeladen' });
    await dlg.filter({ hasText: 'Blatt aus „Riesig“: Der Speicherplatz ist voll.' }).waitFor();
    await quota(5);
    await dlg.getByRole('button', { name: 'Erneut versuchen' }).click();
    await A.page.locator('.nz-toast', { hasText: 'alles hochgeladen' }).waitFor();
    await waitSync(A.page);

    // Wieder zu klein: nach dem Neustart der App von selbst
    await quota(1);
    await newNote(A.page, 'Klein', ink('k'));
    await until(async () => (await failed()) === 1, { what: 'wieder abgelehnt' });
    // Endgültig löschen schafft Platz: der nächste Abgleich nimmt das Abgelehnte mit
    await model(A.page, async (m, id) => { await m.deleteNote(id); await m.purge('note', id); }, big);
    await until(async () => (await failed()) === 0, { what: 'nach dem Löschen hochgeladen' });
    await waitSync(A.page);
    assertNoErrors(A.errors.filter((e) => !/507/.test(e)));
  } finally {
    await browser.close();
  }
});

test('Neue Version: Hinweis erst außerhalb des Editors, Neuladen verliert keinen Strich', { timeout: 100000 }, async () => {
  const browser = await chromium.launch();
  try {
    const admin = await newDevice(browser);
    const user = await createUser(admin.page, 'neu');
    // Der Service Worker läuft nur unter HTTPS: hier ein Platzhalter, der die Übernahme meldet
    const A = await open(browser, user, (d) => d.context.addInitScript(() => {
      const sw = Object.assign(new EventTarget(), { controller: {} });
      Object.defineProperty(navigator, 'serviceWorker', { configurable: true, get: () => sw });
    }));
    const note = await newNote(A.page, 'Offen', '[]');
    await gotoHash(A.page, '#/n/' + note);
    await A.page.locator('.nz-page').first().waitFor();
    await A.page.evaluate(() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange')));
    const bar = A.page.locator('.nz-update');
    await bar.waitFor({ state: 'attached' });
    assert.equal(await bar.isVisible(), false, 'stört beim Schreiben nicht');
    await pen(A.page, segment(300, 600, 1500, 600));
    await gotoHash(A.page, '#/');
    await bar.waitFor();
    await shot(A.page, 'update');
    await A.page.evaluate(() => { window.alt = true; });
    await bar.getByRole('button', { name: 'Neu laden' }).click();
    await A.page.waitForFunction(() => !window.alt);
    await waitApp(A.page);
    assert.equal(await bar.count(), 0);
    assert.equal((await strokesOf(A.page, note)).length, 1);
    assertNoErrors(A.errors);
  } finally {
    await browser.close();
  }
});
