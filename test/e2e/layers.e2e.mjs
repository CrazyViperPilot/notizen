// Ebenen (ARCHITEKTUR 15): anlegen, darauf zeichnen, ausblenden, duplizieren, entfernen (mit Rückgängig),
// Radierer nur auf der aktiven Ebene, Speichern in meta.layers, nach Neuladen erhalten, Sync ohne Fehler.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, chromium, newDevice, createUser, loginApi, until, rnd, gotoHash, waitApp, assertNoErrors, MODEL_URL, waitSync } from './helpers.mjs';

/** Stift (oder Radierer, je nach Werkzeug) in Seiteneinheiten auf Seite 1. */
function draw(page, pts) {
  return page.evaluate(({ pts }) => {
    const surf = document.querySelector('.nz-surface');
    const r = document.querySelector('.nz-page').getBoundingClientRect();
    const k = r.width / 2100;
    const id = 300 + Math.floor(Math.random() * 300);
    const fire = (type, [x, y]) => surf.dispatchEvent(new PointerEvent(type, {
      pointerId: id, pointerType: 'pen', pressure: 0.5, buttons: type === 'pointerup' ? 0 : 1,
      clientX: r.left + x * k, clientY: r.top + y * k, bubbles: true, cancelable: true,
    }));
    fire('pointerdown', pts[0]);
    for (let i = 1; i < pts.length; i++) fire('pointermove', pts[i]);
    fire('pointerup', pts[pts.length - 1]);
  }, { pts });
}

const hline = (x0, x1, y) => Array.from({ length: 21 }, (_, i) => [x0 + ((x1 - x0) * i) / 20, y + (i % 2) * 3]);

/** Seite 1 roh aus dem Model: Striche mit Ebene, meta.layers. */
async function page1(page, noteId) {
  return page.evaluate(async ({ modelUrl, noteId }) => {
    const m = await import(modelUrl);
    const p = (await m.listPages(noteId))[0];
    return { strokes: JSON.parse(p.strokes || '[]').map((s) => ({ i: s.i, l: s.l || null, y: s.p[1] })), layers: m.pageMeta(p).layers || null };
  }, { modelUrl: MODEL_URL, noteId });
}

/** Namen im Panel von oben (vorne) nach unten. */
const panelNames = (page) => page.locator('.lp-row .lp-label').allTextContents();

test('Ebenen: anlegen, ausblenden, duplizieren, entfernen, Radierer, Speichern', { timeout: 300000 }, async () => {
  const browser = await chromium.launch();
  try {
    const admin = await newDevice(browser);
    const user = await createUser(admin.page, 'eben');
    const dev = await newDevice(browser);
    const { page, errors } = dev;
    await loginApi(page, user.username, user.password);
    await page.goto(BASE);
    await waitApp(page);
    const noteId = await page.evaluate(async ({ modelUrl, title }) => {
      const m = await import(modelUrl);
      return (await m.createNote({ title, paper: 'blank' })).id;
    }, { modelUrl: MODEL_URL, title: 'Ebenen ' + rnd() });
    await gotoHash(page, '#/n/' + noteId);
    await page.locator('.nz-page canvas').first().waitFor();
    page.on('dialog', (d) => d.accept());

    // Ohne Ebenen: Strich wie bisher, keine meta.layers
    await draw(page, hline(200, 1200, 400));
    await until(async () => (await page1(page, noteId)).strokes.length === 1, { what: 'erster Strich gespeichert' });
    assert.equal((await page1(page, noteId)).layers, null, 'ohne Ebenen bleibt meta unverändert');

    // Panel öffnen: eine Ebene
    await page.getByRole('button', { name: 'Ebenen', exact: true }).click();
    assert.deepEqual(await panelNames(page), ['Ebene 1']);
    assert.ok(await page.locator('.lp-del').isDisabled(), 'einzige Ebene lässt sich nicht entfernen');

    // Neue Ebene: wird aktiv, neuer Strich landet darauf
    await page.locator('.lp-act[data-action="add"]').click();
    assert.deepEqual(await panelNames(page), ['Ebene 2', 'Ebene 1']);
    await draw(page, hline(200, 1200, 800));
    let p = await until(async () => { const r = await page1(page, noteId); return r.strokes.length === 2 && r.layers && r; }, { what: 'Strich auf Ebene 2' });
    assert.equal(p.layers.length, 2);
    const [L1, L2] = p.layers.map((l) => l.i);
    assert.deepEqual(p.strokes.map((s) => s.l), [L1, L2], 'alter Strich auf Ebene 1, neuer auf Ebene 2');
    await until(async () => (await page.getByRole('button', { name: 'Ebenen (2)' }).count()) === 1, { what: 'Zähler am Knopf' });

    // Ausblenden: gespeichert als h: 1, Strich bleibt erhalten
    await page.getByRole('button', { name: 'Ebene 2 ausblenden' }).click();
    p = await until(async () => { const r = await page1(page, noteId); return r.layers && r.layers[1].h === 1 && r; }, { what: 'Ebene 2 ausgeblendet' });
    assert.equal(p.strokes.length, 2);
    if (process.env.E2E_SHOT) await page.screenshot({ path: process.env.E2E_SHOT });   // optional: Bild des Panels
    await page.getByRole('button', { name: 'Ebene 2 einblenden' }).click();
    await until(async () => { const r = await page1(page, noteId); return r.layers && !r.layers[1].h; }, { what: 'wieder eingeblendet' });

    // Radierer wirkt nur auf die aktive Ebene: Ebene 1 aktiv, über den Strich von Ebene 2 radieren
    await page.locator('.lp-row .lp-name', { hasText: 'Ebene 1' }).click();
    await page.getByRole('button', { name: 'Radierer' }).first().click();
    await draw(page, [[700, 700], [700, 800], [700, 900]]);
    await page.waitForTimeout(1200);
    assert.equal((await page1(page, noteId)).strokes.length, 2, 'Strich auf Ebene 2 bleibt beim Radieren auf Ebene 1');
    await draw(page, [[700, 300], [700, 400], [700, 500]]);
    await until(async () => (await page1(page, noteId)).strokes.length === 1, { what: 'Strich auf Ebene 1 radiert' });
    await page.getByRole('button', { name: 'Rückgängig' }).click();
    await until(async () => (await page1(page, noteId)).strokes.length === 2, { what: 'Radieren rückgängig' });

    // Duplizieren (Ebene 1 aktiv): Kopie mit eigenem Strich darüber
    await page.locator('.lp-act[data-action="duplicate"]').click();
    assert.deepEqual(await panelNames(page), ['Ebene 2', 'Ebene 1 Kopie', 'Ebene 1']);
    p = await until(async () => { const r = await page1(page, noteId); return r.layers && r.layers.length === 3 && r.strokes.length === 3 && r; }, { what: 'Duplikat gespeichert' });
    const copy = p.strokes.find((s) => s.l === p.layers[1].i);
    assert.ok(copy && copy.y === p.strokes[0].y, 'Kopie liegt an derselben Stelle');

    // Entfernen (mit Nachfrage) und Rückgängig
    await page.locator('.lp-act[data-action="remove"]').click();
    await page.locator('.nz-dialog').getByRole('button', { name: 'Entfernen', exact: true }).click();
    await until(async () => (await panelNames(page)).join() === 'Ebene 2,Ebene 1', { what: 'Ebene entfernt (Panel)' });
    await until(async () => { const r = await page1(page, noteId); return r.layers && r.layers.length === 2 && r.strokes.length === 2; }, { what: 'Ebene entfernt' });
    await page.getByRole('button', { name: 'Rückgängig' }).click();
    assert.deepEqual(await panelNames(page), ['Ebene 2', 'Ebene 1 Kopie', 'Ebene 1']);
    await until(async () => { const r = await page1(page, noteId); return r.layers && r.layers.length === 3 && r.strokes.length === 3; }, { what: 'Entfernen rückgängig' });

    // Umbenennen und Reihenfolge
    await page.locator('.lp-act[data-action="rename"]').click();
    await page.locator('.nz-dialog input').first().fill('Skizze');
    await page.locator('.nz-dialog').getByRole('button', { name: 'Speichern', exact: true }).click();
    await until(async () => (await panelNames(page)).join() === 'Ebene 2,Skizze,Ebene 1', { what: 'umbenannt' });
    await page.locator('.lp-act[data-action="up"]').click();
    await until(async () => (await panelNames(page)).join() === 'Skizze,Ebene 2,Ebene 1', { what: 'nach vorne verschoben' });

    // Ausblenden, dann neu laden: Ebenen, Namen und Sichtbarkeit sind gespeichert
    await page.getByRole('button', { name: 'Skizze ausblenden' }).click();
    await until(async () => {
      const r = await page1(page, noteId);
      return r.layers && r.layers.map((l) => l.n + (l.h ? '-' : '')).join() === 'Ebene 1,Ebene 2,Skizze-';
    }, { what: 'Name, Reihenfolge und Sichtbarkeit gespeichert' });
    await waitSync(page);
    assert.equal(await page.evaluate(async (u) => (await import(u)).syncStatus().error, MODEL_URL), null, 'Sync ohne Fehler');
    await page.reload();
    await page.locator('.nz-page canvas').first().waitFor();
    await page.getByRole('button', { name: 'Ebenen (3)' }).click();
    assert.deepEqual(await panelNames(page), ['Skizze', 'Ebene 2', 'Ebene 1']);
    assert.equal(await page.locator('.lp-row.off .lp-label').textContent(), 'Skizze');

    // Auf eine ausgeblendete Ebene schreiben blendet sie wieder ein
    await page.locator('.lp-row .lp-name', { hasText: 'Skizze' }).click();
    await page.getByRole('button', { name: 'Stift' }).first().click();
    await draw(page, hline(200, 1200, 1200));
    await until(async () => { const r = await page1(page, noteId); return r.strokes.length === 4 && r.layers[2].h !== 1; }, { what: 'Ebene beim Schreiben eingeblendet' });

    assertNoErrors(errors);
  } finally {
    await browser.close();
  }
});
