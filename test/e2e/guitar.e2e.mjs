// Gitarre (Handy, Pixel-Größe): Vorlage „Musik › Gitarre“ anlegen, mit dem Werkzeug „Gitarre“ antippen und Bundzahlen,
// Akkordnamen setzen, ⌫ nimmt zurück, Mitspielen scrollt. Alles mit Fingertipps (pointerType touch).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, chromium, devices, createUser, loginApi, until, gotoHash, waitApp, assertNoErrors, MODEL_URL } from './helpers.mjs';

const TAB = { x1: 180, step: 50, top: 300, string: 40 };

async function pagesOf(page, noteId) {
  return page.evaluate(async ({ modelUrl, noteId }) => {
    const m = await import(modelUrl);
    return (await m.listPages(noteId)).map((p) => ({ paper: p.paper, n: JSON.parse(p.strokes || '[]').length }));
  }, { modelUrl: MODEL_URL, noteId });
}

/** Fingertipp auf Seite 1 an (ux, uy) in Seiteneinheiten. */
async function tapAt(page, ux, uy) {
  const r = await page.locator('.nz-page').first().boundingBox();
  const k = r.width / 2100;
  await page.touchscreen.tap(r.x + ux * k, r.y + uy * k);
}

test('Gitarre: Vorlage anlegen, Tabs und Akkorde antippen, Mitspielen', { timeout: 300000 }, async () => {
  const browser = await chromium.launch();
  try {
    const adminCtx = await browser.newContext();
    const user = await createUser(await adminCtx.newPage(), 'gitarre');
    const context = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('response', (r) => { if (r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.url()}`); });
    await loginApi(page, user.username, user.password);
    await page.goto(BASE);
    await waitApp(page);

    // Vorlage im Konto anlegen → Editor öffnet „Gitarre“
    await gotoHash(page, '#/account');
    await page.getByRole('button', { name: 'Musik › Gitarre anlegen' }).click();
    await page.locator('.editor .nz-page canvas').first().waitFor();
    const noteId = (await page.evaluate(() => location.hash)).split('/').pop();
    const info = await page.evaluate(async ({ modelUrl, noteId }) => {
      const m = await import(modelUrl);
      const n = await m.getNote(noteId);
      const f = await m.getFolder(n.folder_id);
      return { title: n.title, folder: f.name, parent: f.parent_id };
    }, { modelUrl: MODEL_URL, noteId });
    assert.deepEqual(info, { title: 'Gitarre', folder: 'Musik', parent: null });
    let pages = await pagesOf(page, noteId);
    assert.deepEqual(pages.map((p) => p.paper), ['tab', 'chord']);
    const n0 = pages[0].n;
    assert.ok(n0 > 200, 'Tabs aus dem Foto');

    // Werkzeug Gitarre: Panel unten
    await page.locator('.tb-btn[data-kind="music"]').click();
    await page.locator('.gp:not(.rp)').waitFor();
    await page.getByRole('button', { name: 'Tabs', exact: true }).click();

    // Antippen: System 1, tiefe E-Saite, Spalte 30 → Cursor
    await tapAt(page, TAB.x1 + 30 * TAB.step, TAB.top + 5 * TAB.string);
    await until(async () => (await page.locator('.gp:not(.rp) .gp-info').textContent()) === 'System 1 · Saite E · Spalte 30', { what: 'Cursor gesetzt' });
    assert.ok(await page.locator('.nz-marker').isVisible());

    // 3 und 5 setzen → Cursor rückt weiter, Striche gespeichert
    await page.locator('.gp:not(.rp) .gp-fret', { hasText: /^3$/ }).click();
    await page.locator('.gp:not(.rp) .gp-fret', { hasText: /^5$/ }).click();
    await until(async () => (await page.locator('.gp:not(.rp) .gp-info').textContent()) === 'System 1 · Saite E · Spalte 32', { what: 'Cursor weiter' });
    pages = await until(async () => { const p = await pagesOf(page, noteId); return p[0].n > n0 + 2 && p; }, { what: 'Zahlen gespeichert' });
    const n1 = pages[0].n;

    // ⌫: die 5 wieder weg, Cursor zurück
    await page.locator('.gp:not(.rp) .gp-del').first().click();
    await until(async () => (await page.locator('.gp:not(.rp) .gp-info').textContent()) === 'System 1 · Saite E · Spalte 31', { what: 'Cursor zurück' });
    await until(async () => (await pagesOf(page, noteId))[0].n < n1, { what: '⌫ gespeichert' });

    // Akkordname über System 1
    await page.getByRole('button', { name: 'Akkorde', exact: true }).click();
    await page.getByRole('button', { name: 'Nur Name' }).click();
    await tapAt(page, TAB.x1 + 28 * TAB.step, TAB.top - 60);
    await until(async () => (await page.locator('.gp:not(.rp) .gp-info').textContent()).startsWith('Über System 1'), { what: 'Namens-Cursor' });
    const before = (await pagesOf(page, noteId))[0].n;
    await page.locator('.gp:not(.rp) .gp-chord', { hasText: /^Am$/ }).click();
    await until(async () => (await pagesOf(page, noteId))[0].n > before, { what: 'Akkordname gespeichert' });

    // Note auswählen (antippen) und löschen: die 3 auf der E-Saite in Spalte 30
    await page.getByRole('button', { name: 'Tabs', exact: true }).click();
    await tapAt(page, TAB.x1 + 30 * TAB.step, TAB.top + 5 * TAB.string);
    await until(async () => (await page.locator('.gp:not(.rp) .gp-info').textContent()) === 'System 1 · Saite E · Spalte 30', { what: 'Note gewählt' });
    const withNote = (await pagesOf(page, noteId))[0].n;
    await page.locator('.gp:not(.rp) .gp-erase').first().click();
    await until(async () => (await pagesOf(page, noteId))[0].n < withNote, { what: 'Note gelöscht' });
    const afterDel = (await pagesOf(page, noteId))[0].n;
    // Leere Stelle: nichts zu löschen, Anzahl bleibt
    await page.locator('.gp:not(.rp) .gp-erase').first().click();
    await page.waitForTimeout(600);
    assert.equal((await pagesOf(page, noteId))[0].n, afterDel);
    // Zahl setzen, zurück auf dieselbe Stelle, andere Zahl: ersetzt statt übereinander
    await page.locator('.gp:not(.rp) .gp-fret', { hasText: /^7$/ }).click();
    const one = await until(async () => { const n = (await pagesOf(page, noteId))[0].n; return n > afterDel && n; }, { what: '7 gesetzt' });
    await page.getByRole('button', { name: '←' }).first().click();
    await page.locator('.gp:not(.rp) .gp-fret', { hasText: /^9$/ }).click();
    await page.waitForTimeout(700);
    assert.equal((await pagesOf(page, noteId))[0].n, one, '9 ersetzt die 7 (gleich viele Striche)');

    // Titel: Antippen der Titelzeile → Dialog → neuer Titel ersetzt den alten, gespeichert als Titel und Lesezeichen
    const beforeTitle = (await pagesOf(page, noteId))[0].n;
    await tapAt(page, 600, 180);
    const dlg = page.locator('.nz-dialog');
    await dlg.waitFor();
    assert.equal(await dlg.locator('input').inputValue(), 'Jingle Bells – Part 1 (Yousician)');
    await dlg.locator('input').fill('Jingle Bells');
    await dlg.getByRole('button', { name: 'Speichern' }).click();
    const meta = await until(async () => page.evaluate(async ({ modelUrl, noteId }) => {
      const m = await import(modelUrl);
      const mt = m.pageMeta((await m.listPages(noteId))[0]);
      return mt.title === 'Jingle Bells' && mt;
    }, { modelUrl: MODEL_URL, noteId }), { what: 'Titel gespeichert' });
    assert.equal(meta.label, 'Jingle Bells');
    await until(async () => { const n = (await pagesOf(page, noteId))[0].n; return n < beforeTitle && n > 200; }, { what: 'Titel-Striche ersetzt' });

    // Ziehen scrollt weiterhin (kein Setzen)
    const n2 = (await pagesOf(page, noteId))[0].n;
    await page.screenshot({ path: process.env.E2E_SHOT || '/tmp/gitarre-pixel.png' });

    // Mitspielen: Leiste, Seite scrollt
    await page.locator('.gp:not(.rp) .gp-play').click();
    await page.locator('.play-bar').waitFor();
    assert.ok(await page.locator('.gp:not(.rp)').isHidden(), 'Panel beim Spielen weg');
    const y0 = (await page.locator('.nz-page').first().boundingBox()).y;
    await until(async () => (await page.locator('.nz-page').first().boundingBox()).y < y0 - 5, { what: 'Auto-Scroll' });
    await page.getByRole('button', { name: 'Fertig' }).click();
    assert.ok(await page.locator('.play-bar').isHidden());
    await page.locator('.gp:not(.rp)').waitFor();
    assert.equal((await pagesOf(page, noteId))[0].n, n2, 'Spielen ändert nichts');

    assertNoErrors(errors);
    await context.close();
    await adminCtx.close();
  } finally {
    await browser.close();
  }
});
