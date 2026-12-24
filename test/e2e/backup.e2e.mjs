// Gesamtsicherung (ARCHITEKTUR 18): zwei Benutzer sichern, Konto verlieren, einspielen. Danach steht der Server auf einem
// älteren Stand als die Geräte: beide Geräte laden hoch, was ihm fehlt. Zurücksetzen und zweites Einspielen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import {
  BASE, url, chromium, newDevice, createUser, loginApi, until, waitApp, waitSync, assertNoErrors, rnd, request, ADMIN_USER, ADMIN_PASS, MODEL_URL, API_JS_URL,
} from './helpers.mjs';

const mkNote = (page, title, ink) => page.evaluate(async ({ u, title, ink }) => {
  const m = await import(u);
  const n = await m.createNote({ title, folderId: null });
  const p = (await m.listPages(n.id))[0];
  await m.saveStrokes(p.id, ink);
  return n.id;
}, { u: MODEL_URL, title, ink });

const ink = (id) => JSON.stringify([{ i: id, t: 'p', c: 0, w: 1, s: 1, p: [100, 100, 128, 50, 0, 0, 50, 10, 0] }]);

/** Sichtbare Notizen eines Geräts: {Titel: Striche der ersten Seite}. */
const notesOf = (page) => page.evaluate(async (u) => {
  const m = await import(u);
  const out = {};
  for (const n of await m.listNotes(null)) out[n.title] = (await m.listPages(n.id)).map((p) => p.strokes).join('|');
  return out;
}, MODEL_URL);

async function open(browser, user) {
  const d = await newDevice(browser);
  await loginApi(d.page, user.username, user.password);
  await d.page.goto(BASE);
  await waitApp(d.page);
  await waitSync(d.page);
  return d;
}

const cleanInk = (s) => JSON.parse(s).map((x) => x.i).join();

test('Gesamtsicherung einspielen, Geräte gleichen sich ab', { timeout: 300000 }, async () => {
  const browser = await chromium.launch();
  try {
    const admin = await newDevice(browser);
    const anna = await createUser(admin.page, 'anna');
    const ben = await createUser(admin.page, 'ben');
    const A = await open(browser, anna);
    const B = await open(browser, ben);
    await mkNote(A.page, 'Vorher', ink('a1'));
    await mkNote(A.page, 'Geändert', ink('a2'));
    await mkNote(B.page, 'Bens Notiz', ink('b1'));
    await waitSync(A.page);
    await waitSync(B.page);

    // Sicherung herunterladen
    const ad = admin.page;
    await loginApi(ad, ADMIN_USER, ADMIN_PASS);
    await ad.goto(url('admin.html'));
    await ad.locator('.backup-last').filter({ hasText: /Gesamtsicherung/ }).waitFor();
    const [dl] = await Promise.all([ad.waitForEvent('download', { timeout: 90000 }), ad.getByRole('button', { name: 'Gesamtsicherung herunterladen' }).click()]);
    const file = await dl.path();
    const doc = JSON.parse(gunzipSync(await readFile(file)));
    const mine = doc.users.find((x) => x.user.username === anna.username);
    assert.deepEqual(mine.backup.notes.map((n) => n.title).sort(), ['Geändert', 'Vorher']);
    assert.ok(!JSON.stringify(doc).includes('password_hash'));
    await ad.locator('.backup-last', { hasText: 'Letzte Gesamtsicherung' }).waitFor();

    // Danach: Gerät 1 ändert eine Notiz und legt eine an, Gerät 2 legt eine an. Alles auf dem Server und auf beiden Geräten.
    const A2 = await open(browser, anna);
    await A.page.evaluate(async ({ u, s }) => {
      const m = await import(u);
      const n = (await m.listNotes(null)).find((x) => x.title === 'Geändert');
      await m.saveStrokes((await m.listPages(n.id))[0].id, s);
    }, { u: MODEL_URL, s: ink('a2neu') });
    await mkNote(A.page, 'Nachher 1', ink('a3'));
    await waitSync(A.page);
    await mkNote(A2.page, 'Nachher 2', ink('a4'));
    await waitSync(A2.page);

    // Konto geht verloren und kommt aus der (älteren) Sicherung zurück
    const restore = async (names, mode, extra = null) => {
      await ad.reload();
      await ad.locator('li.user-row').first().waitFor();
      await ad.locator('.backup-file').setInputFiles({ name: 'sicherung.json.gz', mimeType: 'application/gzip', buffer: await readFile(file) });
      const dlg = ad.locator('.nz-dialog', { hasText: 'Gesamtsicherung einspielen' });
      await dlg.waitFor({ timeout: 60000 });
      const rows = dlg.locator('.restore-user:has(input[type="checkbox"])');
      for (let i = 0; i < await rows.count(); i++) {
        const text = await rows.nth(i).textContent();
        if (!names.some((n) => text.includes(n))) await rows.nth(i).locator('input').uncheck();
      }
      if (mode === 'reset') await dlg.getByText('Auf Stand der Sicherung zurücksetzen').click();
      const preview = await dlg.textContent();
      await dlg.getByRole('button', { name: 'Einspielen', exact: true }).click();
      if (extra) await extra();
      const done = ad.locator('.nz-dialog', { hasText: 'Sicherung eingespielt' });
      await done.waitFor({ timeout: 60000 });
      const result = await done.textContent();
      await done.getByRole('button', { name: 'OK' }).click();
      return { preview, result };
    };
    await ad.evaluate(async ({ u, id, username }) => {
      const { api } = await import(u);
      await api.post('admin_user_delete', { id, confirm_username: username });
    }, { u: API_JS_URL, id: anna.id, username: anna.username });
    const r1 = await restore([anna.username, ben.username], 'add');
    assert.match(r1.preview, /Konto fehlt und wird angelegt/);
    assert.match(r1.result, /4 Einträge zurückgeholt/);
    assert.match(r1.result, /nichts zu ergänzen/, 'bei Ben fehlt nichts');
    const once = ad.locator('.nz-dialog', { hasText: 'Konto wieder angelegt' });
    await once.waitFor();
    const temp = await once.locator('.temp-pw').textContent();
    await once.getByRole('button', { name: 'Fertig' }).click();

    // Neues Passwort setzen, Geräte melden sich wieder an
    const rq = await request.newContext({ baseURL: BASE });
    const login = await (await rq.post('api.php?r=login', { data: { username: anna.username, password: temp } })).json();
    assert.equal(login.user.id, anna.id, 'gleiche Nummer: die Geräte finden ihre lokalen Daten');
    anna.password = 'neues-pw-' + rnd(8);
    assert.equal((await rq.post('api.php?r=password', { data: { new: anna.password }, headers: { 'X-CSRF-Token': login.csrf } })).status(), 200);
    const onServer = async () => {
      const F = await open(browser, anna);
      const got = await notesOf(F.page);
      await F.context.close();
      return Object.fromEntries(Object.entries(got).map(([k, v]) => [k, cleanInk(v)]));
    };
    assert.deepEqual(await onServer(), { Vorher: 'a1', 'Geändert': 'a2' }, 'Server steht auf dem Stand der Sicherung');

    const want = { Vorher: 'a1', 'Geändert': 'a2neu', 'Nachher 1': 'a3', 'Nachher 2': 'a4' };
    for (const d of [A2, A]) {
      await loginApi(d.page, anna.username, anna.password);
      await d.page.goto(BASE);
      await waitApp(d.page);
      await waitSync(d.page);
    }
    for (const d of [A2, A]) {
      await until(async () => {
        await waitSync(d.page);
        const got = await notesOf(d.page);
        return Object.keys(want).length === Object.keys(got).length && Object.entries(want).every(([k, v]) => got[k] && cleanInk(got[k]) === v);
      }, { what: 'beide Geräte haben alles' });
    }
    assert.deepEqual(await onServer(), want, 'nichts verloren, auch nichts doppelt');
    assert.deepEqual(Object.keys(await notesOf(B.page)), ['Bens Notiz'], 'Ben unberührt');

    // Zurücksetzen: Stand der Sicherung, Neueres im Papierkorb; danach ändert Ergänzen nichts
    const r2 = await restore([anna.username], 'reset', async () => {
      const sure = ad.locator('.nz-dialog', { hasText: 'Wirklich zurücksetzen?' });
      await sure.getByRole('button', { name: 'Ohne Sicherung zurücksetzen' }).click();
    });
    assert.match(r2.result, /1 zurückgesetzt, 2 in den Papierkorb gelegt/);
    await waitSync(A.page);
    await until(async () => {
      const got = await notesOf(A.page);
      return Object.keys(got).length === 2 && cleanInk(got['Geändert']) === 'a2';
    }, { what: 'Gerät folgt dem Zurücksetzen' });
    assert.equal((await A.page.evaluate(async (u) => (await (await import(u)).listTrash()).notes.length, MODEL_URL)), 2);
    const r3 = await restore([anna.username, ben.username], 'add');
    assert.ok(!/zurückgeholt|zurückgesetzt/.test(r3.result), 'zweites Einspielen ändert nichts');

    // Falsche Datei
    await ad.locator('.backup-file').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"anders"}') });
    await ad.locator('.nz-toast', { hasText: 'kein gültiges' }).waitFor();

    // Geräte neu abgleichen (Knopf): nichts geht verloren
    await ad.getByRole('button', { name: 'Geräte neu abgleichen' }).click();
    await ad.locator('.nz-dialog').getByRole('button', { name: 'Neu abgleichen', exact: true }).click();
    await ad.locator('.nz-toast', { hasText: 'vollständig ab' }).waitFor();
    await waitSync(B.page);
    assert.deepEqual(Object.keys(await notesOf(B.page)), ['Bens Notiz']);

    assertNoErrors([...admin.errors, ...A.errors, ...A2.errors, ...B.errors]);
  } finally {
    await browser.close();
  }
});
