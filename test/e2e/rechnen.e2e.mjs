// Rechnen (Handy, Pixel-Größe): Vorlage „Mathe › Schriftlich rechnen“ anlegen, mit dem Werkzeug „Rechnen“ eine Aufgabe
// eintippen, aufs Blatt schreiben, den Lösungsweg Schritt für Schritt durchgehen und die Lösung aufs Blatt holen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, chromium, devices, createUser, loginApi, until, gotoHash, waitApp, assertNoErrors, MODEL_URL } from './helpers.mjs';

async function strokesOf(page, noteId, i = 0) {
  return page.evaluate(async ({ modelUrl, noteId, i }) => {
    const m = await import(modelUrl);
    const p = (await m.listPages(noteId))[i];
    return JSON.parse(p.strokes || '[]');
  }, { modelUrl: MODEL_URL, noteId, i });
}

test('Rechnen: Vorlage, Aufgabe eintippen, Lösungsweg Schritt für Schritt', { timeout: 300000 }, async () => {
  const browser = await chromium.launch();
  try {
    const adminCtx = await browser.newContext();
    const user = await createUser(await adminCtx.newPage(), 'rechnen');
    const context = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('response', (r) => { if (r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.url()}`); });
    await loginApi(page, user.username, user.password);
    await page.goto(BASE);
    await waitApp(page);

    await gotoHash(page, '#/account');
    await page.getByRole('button', { name: 'Mathe › Schriftlich rechnen anlegen' }).click();
    await page.locator('.editor .nz-page canvas').first().waitFor();
    const noteId = (await page.evaluate(() => location.hash)).split('/').pop();
    const info = await page.evaluate(async ({ modelUrl, noteId }) => {
      const m = await import(modelUrl);
      const n = await m.getNote(noteId);
      const f = await m.getFolder(n.folder_id);
      return { title: n.title, folder: f.name, papers: (await m.listPages(noteId)).map((p) => p.paper) };
    }, { modelUrl: MODEL_URL, noteId });
    assert.deepEqual(info, { title: 'Schriftlich rechnen', folder: 'Mathe', papers: ['math', 'math', 'math'] });
    const n0 = (await strokesOf(page, noteId)).length;   // Auswählen und Ansehen schreibt nichts
    assert.ok(n0 > 100, 'Übungsaufgaben auf Seite 1');

    // Werkzeug Rechnen: Panel unten, Stelle antippen
    await page.locator('.tb-btn[data-kind="calc"]').click();
    await page.locator('.rp').waitFor();
    const r = await page.locator('.nz-page').first().boundingBox();
    const k = r.width / 2100;

    // Aufgabe 2) der Vorlage (4518 − 1739) antippen → ausgewählt, Lösungsweg löst genau diese
    await page.touchscreen.tap(r.x + 1160 * k, r.y + 490 * k);
    await until(async () => (await page.locator('.rp-input').inputValue()) === '4518 − 1739');
    await page.getByRole('button', { name: 'Lösungsweg' }).tap();
    assert.equal(await page.locator('.rp-vtitle').textContent(), 'Lösungsweg: 4518 − 1739');
    await page.getByRole('button', { name: 'Alles' }).tap();
    assert.match(await page.locator('.rp-steptext').textContent(), /Fertig: 4518 − 1739 = 2779/);
    await page.locator('.rp-view button[aria-label="Lösungsweg schließen"]').tap();
    await page.locator('.rp button', { hasText: /^C$/ }).tap();

    await page.touchscreen.tap(r.x + 300 * k, r.y + 1150 * k);
    await until(() => page.locator('.nz-marker').isVisible());

    // 756 : 4 über das Tastenfeld
    for (const key of ['7', '5', '6', ':', '4']) await page.locator('.rp-key', { hasText: new RegExp(`^${key}$`) }).first().tap();
    assert.equal(await page.locator('.rp-input').inputValue(), '756 : 4');
    await page.getByRole('button', { name: 'Aufs Blatt' }).tap();
    await until(async () => (await strokesOf(page, noteId)).length === n0 + 8);   // Aufgabe „756 : 4 =“ = 8 Striche
    const n1 = (await strokesOf(page, noteId)).length;

    // Lösungsweg: Weiter bis zum Ende
    await page.getByRole('button', { name: 'Lösungsweg' }).tap();
    await page.locator('.rp-view').waitFor();
    assert.equal(await page.locator('.rp-stepno').textContent(), 'Die Aufgabe');
    await page.getByRole('button', { name: 'Weiter ▶' }).tap();
    assert.match(await page.locator('.rp-steptext').textContent(), /Wie oft passt 4 in 7\?/);
    await page.screenshot({ path: process.env.E2E_SHOT || '/tmp/rechnen-pixel.png' });
    for (let i = 0; i < 30 && await page.locator('.rp-next').isEnabled(); i++) await page.locator('.rp-next').tap();
    assert.match(await page.locator('.rp-steptext').textContent(), /Fertig: 756 : 4 = 189/);
    assert.match(await page.locator('.rp-stepno').textContent(), /Schritt 10 von 10/);
    await page.getByRole('button', { name: '◀ Zurück' }).tap();
    assert.match(await page.locator('.rp-stepno').textContent(), /Schritt 9 von 10/);

    // Lösung grün unter die Aufgabe
    await page.getByRole('button', { name: 'Lösung aufs Blatt' }).tap();
    await until(async () => (await strokesOf(page, noteId)).length > n1);
    assert.ok(await page.locator('.rp-view').isHidden());
    const all = await strokesOf(page, noteId);
    const green = all.filter((s) => s.c === '#1e8e3e').length;
    assert.ok(green >= 15 && green === all.length - n0 - 8, `nur die Lösung, grün (${green})`);   // Aufgabe 756:4 = 8 Striche

    // Würfeln und Fehlermeldung
    await page.getByRole('button', { name: '🎲 ·' }).tap();
    assert.match(await page.locator('.rp-input').inputValue(), /^\d+ · \d+$/);
    await page.locator('.rp button', { hasText: /^C$/ }).tap();
    for (const key of ['5', ':', '0']) await page.locator('.rp-key', { hasText: new RegExp(`^${key}$`) }).first().tap();
    await page.getByRole('button', { name: 'Lösungsweg' }).tap();
    await until(() => page.locator('.nz-toast', { hasText: 'Durch 0' }).isVisible());

    assertNoErrors(errors);
    await context.close();
    await adminCtx.close();
  } finally {
    await browser.close();
  }
});
