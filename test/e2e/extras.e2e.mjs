// Runde 10: dunkle Oberfläche, Suche in Blatt-Texten, Metronom, geteilte Notiz als Kopie, Version, Sicherung auf dem Server und per Mail.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import {
  BASE, url, chromium, newDevice, createUser, loginApi, until, gotoHash, waitApp, waitSync, assertNoErrors, MODEL_URL, API_JS_URL, ADMIN_USER, ADMIN_PASS,
} from './helpers.mjs';

const shot = async (page, name) => { if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/${name}.png` }); };

async function open(browser, user) {
  const d = await newDevice(browser);
  await loginApi(d.page, user.username, user.password);
  await d.page.goto(BASE);
  await waitApp(d.page);
  await waitSync(d.page);
  return d;
}

/** Zwei Seiten: die zweite ist ein Tab-Blatt mit Titel und gesetztem Text, die erste hat ein Hintergrundbild. */
const seed = (page) => page.evaluate(async (u) => {
  const m = await import(u);
  const { makeText } = await import(new URL('ink/texts.js', u).href);
  const { textPolylines } = await import(new URL('ink/glyphs.js', u).href);
  const { decodeStrokes, encodeStrokes } = await import(new URL('ink/codec.js', u).href);
  const n = await m.createNote({ title: 'Liederheft', folderId: null });
  const first = (await m.listPages(n.id))[0];
  const c = document.createElement('canvas');
  c.width = 60; c.height = 85;
  c.getContext('2d').fillStyle = '#3a7';
  c.getContext('2d').fillRect(0, 0, 60, 85);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg'));
  await m.setPageBackground(first.id, await m.putAsset(blob, 60, 85));
  const p = await m.addPage(n.id, first.id, { paper: 'tab', orient: 'p', size: 'a4' });
  const pen = decodeStrokes('[{"i":"aaaa","t":"p","c":0,"w":1,"s":1,"p":[100,100,128,50,0,0,50,10,0]}]')[0];
  const strokes = [];
  const add = (kind, text, y) => {
    const own = textPolylines(text, 200, y, 34).map((q, k) => {
      const pts = [];
      for (let i = 0; i < q.length; i += 2) pts.push(q[i], q[i + 1], 128);
      return { ...pen, id: `${kind}${y}x${k}`, pts };
    });
    strokes.push(...own);
    return makeText(kind, text, 34, own);
  };
  const texts = [add('s', 'Refrain', 400), add('c', 'Gsus4', 600)];
  await m.saveStrokes(p.id, encodeStrokes(strokes), undefined, { texts });
  await m.setPageMeta(p.id, { title: 'Wellerman' });
  return { note: n.id, page: p.id };
}, MODEL_URL);

test('Suche, Metronom, dunkle Oberfläche, Version', { timeout: 110000 }, async () => {
  const browser = await chromium.launch();
  try {
    const admin = await newDevice(browser);
    const A = await open(browser, await createUser(admin.page, 'anna'));
    const { page } = A;
    const ids = await seed(page);

    // Suche: Blatt-Titel und Abschnittsname, nicht der Akkordname
    const search = page.getByRole('searchbox', { name: 'Suchen' });
    await search.fill('gsus');
    await page.getByText('Keine Treffer').waitFor();
    await search.fill('weller');
    await page.locator('.tile.note .hit', { hasText: 'Wellerman' }).waitFor();
    await search.fill('refr');
    await page.locator('.tile.note .hit', { hasText: 'Refrain' }).waitFor();
    await shot(page, 'suche');
    await page.locator('.tile.note').click();
    await until(() => page.evaluate((h) => location.hash === h, `#/n/${ids.note}/p/${ids.page}`), { what: 'Hash mit Seite' });
    await until(() => page.locator('.tb-info').first().textContent().then((t) => /^2\s*\/\s*2/.test(t)), { what: 'öffnet die gefundene Seite' });

    // Metronom in der Mitspielen-Leiste
    await page.getByRole('button', { name: 'Seitenmenü' }).click();
    await page.getByRole('menuitem', { name: /Mitspielen/ }).click();
    const bar = page.locator('.play-bar');
    await bar.getByRole('button', { name: 'Metronom', exact: true }).click();
    await bar.locator('.mt-range').fill('200');
    await bar.locator('.mt-bpm', { hasText: '200 BPM' }).waitFor();
    const seen = await page.evaluate(async () => {
      const s = new Set();
      for (let i = 0; i < 100 && s.size < 4; i++) {
        document.querySelectorAll('.mt-dots span').forEach((d, k) => { if (d.classList.contains('on')) s.add(k); });
        await new Promise((r) => setTimeout(r, 30));
      }
      return [...s].sort();
    });
    assert.deepEqual(seen, [0, 1, 2, 3], 'alle vier Schläge leuchten');
    await bar.getByRole('button', { name: 'Taktart 4/4' }).click();
    assert.equal(await bar.locator('.mt-dots span').count(), 6);
    await shot(page, 'metronom');
    await bar.getByRole('button', { name: 'Fertig' }).click();
    assert.equal(await page.locator('.mt').isVisible(), false);

    // Dunkel: Knopf in der Übersicht, bleibt nach dem Neuladen, Schalter im Konto
    await gotoHash(page, '#/');
    await page.getByRole('button', { name: 'Dunkle Oberfläche' }).click();
    await page.reload();
    await waitApp(page);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
    await page.getByRole('button', { name: 'Helle Oberfläche' }).waitFor();
    await page.waitForTimeout(600);
    await shot(page, 'dunkel-uebersicht');
    await gotoHash(page, '#/n/' + ids.note);
    await page.waitForTimeout(600);
    await shot(page, 'dunkel-editor');
    await gotoHash(page, '#/account');
    await page.locator('.acc-version', { hasText: /^\d+ vom \d\d\.\d\d\.\d{4}$/ }).waitFor();
    const sw = page.getByRole('switch', { name: 'Dunkle Oberfläche' });
    assert.equal(await sw.isChecked(), true);
    await shot(page, 'dunkel-konto');
    await sw.click();
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme || 'hell'), 'hell');
    assertNoErrors(A.errors);
  } finally { await browser.close(); }
});

test('Geteilte Notiz als eigene Kopie', { timeout: 110000 }, async () => {
  const browser = await chromium.launch();
  try {
    const admin = await newDevice(browser);
    const anna = await createUser(admin.page, 'anna');
    const ben = await createUser(admin.page, 'ben');
    const A = await open(browser, anna);
    const ids = await seed(A.page);
    await waitSync(A.page);
    const B = await open(browser, ben);
    await A.page.evaluate(async ({ u, note, name }) => {
      const { api } = await import(u);
      const list = (await api.get('directory')).users;
      await api.post('share', { kind: 'note', id: note, target_ids: [list.find((x) => x.username === name || x.display_name === name).id] });
    }, { u: API_JS_URL, note: ids.note, name: ben.username });

    await gotoHash(B.page, '#/shared/n/' + ids.note);
    await B.page.setViewportSize({ width: 390, height: 780 });
    await B.page.waitForTimeout(400);
    await shot(B.page, 'geteilt-handy');
    const box = await B.page.getByRole('button', { name: 'Als eigene Kopie' }).boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390, 'Knopf auf dem Handy sichtbar');
    await B.page.getByRole('button', { name: 'Als eigene Kopie' }).click();
    await until(() => B.page.evaluate(() => /^#\/n\//.test(location.hash)), { what: 'Kopie offen' });
    const read = (page) => page.evaluate(async (u) => {
      const m = await import(u);
      const [n] = await m.listNotes(null);
      return { id: n.id, title: n.title, pages: (await m.listPages(n.id)).map((p) => ({ id: p.id, paper: p.paper, bg: p.bg, strokes: p.strokes, meta: JSON.parse(p.meta || 'null') })) };
    }, MODEL_URL);
    const mine = await read(B.page), orig = await read(A.page);
    assert.notEqual(mine.id, orig.id);
    assert.equal(mine.title, 'Liederheft');
    assert.deepEqual(mine.pages.map(({ id, ...p }) => p), orig.pages.map(({ id, ...p }) => p), 'Striche, Papier, Bild, Titel und Texte gleich');
    assert.ok(mine.pages.every((p) => !orig.pages.some((o) => o.id === p.id)));
    // Beim Server als eigene Daten, das Bild gehört jetzt auch Ben
    await waitSync(B.page);
    const st = await B.page.evaluate(async ({ u, id }) => (await fetch(new URL('../api.php?r=asset_get&id=' + id, u))).status, { u: API_JS_URL, id: mine.pages[0].bg });
    assert.equal(st, 200);
    assertNoErrors([...A.errors, ...B.errors]);
  } finally { await browser.close(); }
});

test('Sicherung auf dem Server entsteht von allein', { timeout: 110000 }, async () => {
  const browser = await chromium.launch();
  try {
    const admin = await newDevice(browser);
    const { page } = admin;
    await loginApi(page, ADMIN_USER, ADMIN_PASS);
    await page.goto(url('admin.html'));
    const row = page.locator('.auto-row').first();
    await row.waitFor({ timeout: 60000 });
    await page.getByText('wird gerade erstellt').waitFor({ state: 'detached', timeout: 60000 });
    const [dl] = await Promise.all([page.waitForEvent('download'), row.getByRole('button', { name: /herunterladen/ }).click()]);
    assert.match(dl.suggestedFilename(), /^notizen-sicherung-\d{4}-\d\d-\d\d\.json\.gz$/);
    await row.getByRole('button', { name: /einspielen/ }).click();
    await page.locator('.restore-user').first().waitFor({ timeout: 60000 });
    await shot(page, 'admin-sicherung');
    assertNoErrors(admin.errors);
  } finally { await browser.close(); }
});

// Der PHP-Server der Testinstanz schreibt Mails in diese Datei statt sie zu verschicken (sendmail_path, siehe README).
const MAIL = process.env.E2E_MAIL || '/tmp/nz-mail.eml';

test('Sicherung per Mail: einrichten, verschicken, Anhang wieder einspielen', { timeout: 110000 }, async () => {
  const browser = await chromium.launch();
  try {
    await rm(MAIL, { force: true });
    const admin = await newDevice(browser);
    const { page } = admin;
    await loginApi(page, ADMIN_USER, ADMIN_PASS);
    await page.goto(url('admin.html'));
    const now = page.getByRole('button', { name: 'Jetzt sichern und mailen' });
    await until(() => now.isEnabled().catch(() => false), { what: 'keine Sicherung läuft', timeout: 60000 });
    await now.click();
    const dlg = page.getByRole('dialog');
    await dlg.getByLabel('Empfänger').fill('familie@example.org');
    await dlg.getByLabel('Absender').fill('notizen@example.org');
    await dlg.getByLabel(/^Sicherungs-Passwort/).fill('mein Sicherungspasswort');
    await dlg.getByLabel('Passwort wiederholen').fill('anders');
    await dlg.getByRole('button', { name: 'Speichern' }).click();
    await dlg.getByText('verschieden').waitFor();
    await shot(page, 'mail-dialog');
    await dlg.getByLabel('Passwort wiederholen').fill('mein Sicherungspasswort');
    await dlg.getByRole('button', { name: 'Speichern' }).click();
    await page.locator('.mail-state', { hasText: /An familie@example\.org.*Zuletzt .* verschickt \(/ }).waitFor({ timeout: 60000 });
    await shot(page, 'mail-admin');

    const mail = await readFile(MAIL, 'latin1');
    assert.match(mail, /^To: familie@example\.org/m);
    const file = /filename="([^"]+)"\r?\n\r?\n([A-Za-z0-9+/=\r\n]+)\r?\n--/.exec(mail);
    assert.match(file[1], /^notizen-sicherung-\d{4}-\d\d-\d\d\.verschluesselt$/);
    await page.locator('.backup-file').setInputFiles({ name: file[1], mimeType: 'application/octet-stream', buffer: Buffer.from(file[2], 'base64') });
    await dlg.getByLabel('Sicherungs-Passwort').fill('falsch');
    await dlg.getByRole('button', { name: 'Öffnen' }).click();
    await dlg.getByText('Das Passwort stimmt nicht').waitFor();
    await dlg.getByLabel('Sicherungs-Passwort').fill('mein Sicherungspasswort');
    await dlg.getByRole('button', { name: 'Öffnen' }).click();
    await page.locator('.restore-user').first().waitFor();
    await dlg.getByRole('button', { name: 'Abbrechen' }).click();

    await page.getByRole('button', { name: 'Mailversand ändern' }).click();
    await dlg.getByRole('button', { name: 'Abschalten' }).click();
    await page.getByText('Noch nicht eingerichtet').waitFor();
    assertNoErrors(admin.errors);
  } finally { await browser.close(); }
});
