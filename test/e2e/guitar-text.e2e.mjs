// Text auf Gitarrenblättern (iPad): Abschnittsnamen setzen, antippen, ändern, ziehen, löschen; Titel neben Capo; ein
// gemeinsamer Verlauf (⌫ = ↶); Lücke mit Akkordnamen; Neuladen, zweites Gerät, Duplizieren, Lasso, Radierer, PDF.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, chromium, devices, createUser, loginApi, until, gotoHash, waitApp, waitSync, assertNoErrors, MODEL_URL } from './helpers.mjs';

const T = { x1: 180, step: 50, top: 300, string: 40, pitch: 370 };   // Tab-Papier A4 hoch (js/ink/guitar.js)
const staff = (i) => T.top + i * T.pitch;
const SEC = 115;                                                    // Grundlinie der Abschnittsnamen über dem System
const SHOT = process.env.E2E_SHOTS || '';

async function device(browser, user, errors) {
  const context = await browser.newContext({ ...devices['iPad (gen 7)'], deviceScaleFactor: SHOT ? 2 : 1 });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('response', (r) => { if (r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.url()}`); });
  await loginApi(page, user.username, user.password);
  await page.goto(BASE);
  await waitApp(page);
  return { context, page };
}

/** Gespeicherter Zustand der Seiten: Texte (gültige Einträge), Titel, Lesezeichen, Strichzahl. */
const state = (page, noteId) => page.evaluate(async ({ modelUrl, noteId }) => {
  const m = await import(modelUrl);
  const { liveTexts } = await import(new URL('ink/texts.js', modelUrl).href);
  const { decodeStrokes } = await import(new URL('ink/codec.js', modelUrl).href);
  return (await m.listPages(noteId)).map((p) => {
    const meta = m.pageMeta(p), strokes = decodeStrokes(p.strokes);
    const live = liveTexts(meta.texts, strokes);
    return { id: p.id, n: strokes.length, title: meta.title || null, label: meta.label || null, entries: (meta.texts || []).length,
      texts: Object.fromEntries(live.map((t) => [t.text, [t.x, t.y, t.kind]])) };
  });
}, { modelUrl: MODEL_URL, noteId });

async function at(page, ux, uy) {
  const r = await page.locator('.nz-page').first().boundingBox();
  const k = r.width / 2100;
  return [r.x + ux * k, r.y + uy * k];
}
const tapAt = async (page, ux, uy) => page.touchscreen.tap(...await at(page, ux, uy));
async function drag(page, from, to) {
  const [x0, y0] = await at(page, ...from), [x1, y1] = await at(page, ...to);
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, { steps: 4 });
  await page.mouse.move(x1, y1, { steps: 4 });
  await page.mouse.up();
}

test('Gitarrentext: setzen, ändern, ziehen, löschen, rückgängig, abgleichen', { timeout: 300000 }, async () => {
  const browser = await chromium.launch();
  try {
    const adminCtx = await browser.newContext();
    const user = await createUser(await adminCtx.newPage(), 'gtext');
    const errors = [];
    const A = await device(browser, user, errors);
    const { page } = A;
    const noteId = await page.evaluate(async (modelUrl) => {
      const m = await import(modelUrl);
      const n = await m.createNote({ title: 'Lied', folderId: null });
      await m.setPaper((await m.listPages(n.id))[0].id, 'tab', 'p', 'a4');
      return n.id;
    }, MODEL_URL);
    await gotoHash(page, '#/n/' + noteId);
    await page.locator('.editor .nz-page canvas').first().waitFor();
    await page.locator('.tb-btn[data-kind="music"]').click();
    const gp = page.locator('.gp:not(.rp)');
    const info = gp.locator('.gp-info');
    const input = gp.locator('.gp-input');
    const btn = (name) => gp.getByRole('button', { name, exact: true });
    const shot = (n) => (SHOT ? page.screenshot({ path: `${SHOT}/${n}.png` }) : null);
    const saved = (what, fn) => until(async () => { const s = (await state(page, noteId))[0]; return s && fn(s) && s; }, { what });
    await btn('Text').click();
    await btn('Abschnitt').click();

    // Schnellwahl: rastet links über dem angetippten System ein, Strophen zählen weiter
    await tapAt(page, 900, staff(0) + 80);
    assert.equal(await info.textContent(), 'Abschnitt über System 1');
    await btn('Intro').click();
    await tapAt(page, 900, staff(1) - 100);
    await btn('Strophe').click();
    await btn('Strophe').click();                                 // gleiche Zeile: bleibt Strophe 1
    await tapAt(page, 300, staff(2) + 100);
    await btn('Strophe').click();
    let s = await saved('Abschnitte', (x) => Object.keys(x.texts).length === 3);
    assert.deepEqual(s.texts, { Intro: [180, staff(0) - SEC, 's'], 'Strophe 1': [180, staff(1) - SEC, 's'], 'Strophe 2': [180, staff(2) - SEC, 's'] });

    // Capo rechts in der Titelzeile, Titel danach: Capo bleibt stehen
    await btn('Capo').click();
    await page.getByRole('menuitem', { name: 'Capo 2. Bund' }).click();
    await gp.getByRole('button', { name: 'Titel…' }).click();
    const dlg = page.locator('.nz-dialog');
    await dlg.locator('input').fill('Wonderwall');
    await dlg.getByRole('button', { name: 'Speichern' }).click();
    s = await saved('Titel', (x) => x.title === 'Wonderwall' && x.texts['Capo 2']);
    assert.equal(s.label, 'Wonderwall');

    // Noten und Akkordnamen dazu
    await btn('Akkorde').click();
    await btn('Nur Name').click();
    for (const [col, name] of [[2, 'Em7'], [9, 'G'], [16, 'Dsus4'], [23, 'A7']]) {
      await tapAt(page, T.x1 + col * T.step, staff(1) - 60);
      await gp.locator('.gp-chord', { hasText: new RegExp(`^${name}$`) }).click();
    }
    await btn('Tabs').click();
    for (let c = 2; c < 30; c += 3) {
      await tapAt(page, T.x1 + c * T.step, staff(1) + 40);
      await gp.locator('.gp-fret', { hasText: /^3$/ }).click();
    }
    s = await saved('Akkordnamen', (x) => x.texts.A7);
    await btn('Text').click();
    await shot('gitarrentext-1');

    // Lücke: Akkordnamen ab Spalte 9 wandern als Ganzes, Abschnitt und Em7 bleiben
    await btn('Tabs').click();
    await tapAt(page, T.x1 + 9 * T.step, staff(1));
    await btn('⇥').click();
    const g = await saved('Lücke', (x) => x.texts.G && x.texts.G[0] === s.texts.G[0] + 50);
    for (const [k, d] of [['Em7', 0], ['Dsus4', 50], ['A7', 50], ['Strophe 1', 0]]) assert.equal(g.texts[k][0] - s.texts[k][0], d, k);
    await gp.locator('.gp-del:visible').click();                  // ⌫
    await saved('Lücke zurück', (x) => x.texts.G && x.texts.G[0] === s.texts.G[0]);

    // Antippen (auch aus dem Reiter Tabs) wählt den ganzen Text; ändern
    await tapAt(page, 230, staff(1) - 125);
    await until(async () => (await info.textContent()) === '„Strophe 1“ gewählt', { what: 'Text gewählt' });
    assert.equal(await input.inputValue(), 'Strophe 1');
    const box = await page.locator('.nz-marker').boundingBox();
    assert.ok(box.width > 40, 'Rahmen um den Text');
    await shot('gitarrentext-2');
    await input.fill('Refrain');
    await btn('Ändern').click();
    s = await saved('geändert', (x) => x.texts.Refrain && !x.texts['Strophe 1']);
    assert.deepEqual(s.texts.Refrain, [180, staff(1) - SEC, 's']);

    // Ziehen: rastet über System 4 ein; auf ein belegtes System geht nicht
    await drag(page, [230, staff(1) - 125], [300, staff(3) - 100]);
    s = await saved('verschoben', (x) => x.texts.Refrain && x.texts.Refrain[1] === staff(3) - SEC);
    assert.equal(s.texts.Refrain[0], 180);
    await drag(page, [230, staff(3) - 125], [230, staff(2) - 125]);
    await page.waitForTimeout(600);
    assert.equal((await state(page, noteId))[0].texts.Refrain[1], staff(3) - SEC, 'belegt: bleibt, wo er war');

    // Löschen, dann alles mit ↶ zurück und mit ↷ wieder vor
    await btn('Löschen').click();
    await saved('gelöscht', (x) => !x.texts.Refrain);
    const undo = page.locator('.tb-btn[aria-label^="Rückgängig"], .tb-btn[title^="Rückgängig"]').first();
    const redo = page.locator('.tb-btn[aria-label^="Wiederholen"], .tb-btn[title^="Wiederholen"]').first();
    await undo.click();
    await saved('↶ Löschen', (x) => x.texts.Refrain && x.texts.Refrain[1] === staff(3) - SEC);
    await undo.click();
    await saved('↶ Verschieben', (x) => x.texts.Refrain && x.texts.Refrain[1] === staff(1) - SEC);
    await undo.click();
    await saved('↶ Ändern', (x) => x.texts['Strophe 1'] && !x.texts.Refrain);
    await redo.click();
    await saved('↷ Ändern', (x) => x.texts.Refrain && !x.texts['Strophe 1']);

    // Titel ändern: Striche, meta.title und Lesezeichen gehen gemeinsam zurück und vor; Capo bleibt
    await tapAt(page, 1050, 190);
    await dlg.locator('input').fill('Champagne Supernova');
    await dlg.getByRole('button', { name: 'Speichern' }).click();
    s = await saved('neuer Titel', (x) => x.title === 'Champagne Supernova');
    assert.ok(s.texts['Capo 2'] && s.label === 'Champagne Supernova');
    await gp.locator('.gp-del:visible').click();
    s = await saved('Titel zurück (⌫)', (x) => x.title === 'Wonderwall');
    assert.ok(s.label === 'Wonderwall' && s.texts.Wonderwall);
    await redo.click();
    await saved('Titel wieder vor (↷)', (x) => x.title === 'Champagne Supernova' && x.label === 'Champagne Supernova');

    // Freier Text: neuer auf vorhandenem ersetzt ihn; unbekannte Zeichen werden genannt
    await btn('Frei klein').click();
    await tapAt(page, 900, staff(4) - 40);
    await input.fill('Café „laut“ 🎸');
    await btn('Setzen').click();
    assert.match(await page.locator('.nz-toast').last().textContent(), /🎸/);
    await saved('freier Text', (x) => x.texts['Café „laut“']);
    await tapAt(page, 1400, staff(3) + 100);
    await tapAt(page, 900, staff(4) - 40);                        // trifft den Text → gewählt
    await btn('Fertig').click();
    await input.fill('leise');
    await btn('Setzen').click();
    s = await saved('ersetzt', (x) => x.texts.leise);
    assert.ok(!s.texts['Café „laut“'], 'liegt nicht übereinander');
    await shot('gitarrentext-3');

    // Duplizieren (Blatt) behält greifbare Texte
    const dup = await page.evaluate(async ({ modelUrl, id }) => {
      const m = await import(modelUrl);
      return m.pageMeta(await m.duplicatePage(id));
    }, { modelUrl: MODEL_URL, id: s.id });
    assert.equal(dup.texts.length, s.entries);
    assert.equal(dup.title, 'Champagne Supernova');
    assert.equal(dup.label, undefined);

    // Neu laden und zweites Gerät: Text ist weiter greifbar
    await waitSync(page);
    await page.reload();
    await page.locator('.editor .nz-page canvas').first().waitFor();
    const B = await device(browser, user, errors);
    await gotoHash(B.page, '#/n/' + noteId);
    await B.page.locator('.editor .nz-page canvas').first().waitFor();
    await until(async () => (await state(B.page, noteId))[0]?.texts.Refrain, { what: 'auf Gerät 2' });
    for (const p of [page, B.page]) {
      await p.locator('.tb-btn[data-kind="music"]').click();
      await p.locator('.gp:not(.rp)').getByRole('button', { name: 'Text', exact: true }).click();
      await tapAt(p, 230, staff(1) - 125);
      await until(async () => (await p.locator('.gp:not(.rp) .gp-info').textContent()) === '„Refrain“ gewählt', { what: 'nach Neustart wählbar' });
    }

    // Lasso färbt → bleibt Text; Radierer nimmt einen Buchstaben weg → nur noch Striche
    const after = await B.page.evaluate(async ({ base, modelUrl, noteId }) => {
      const m = await import(modelUrl);
      const { createSurface } = await import(new URL('js/ink/surface.js', base).href);
      const row = (await m.listPages(noteId))[0], meta = m.pageMeta(row);
      const div = document.createElement('div');
      div.style.cssText = 'position:fixed;inset:0;opacity:0;pointer-events:none';
      document.body.append(div);
      const sf = createSurface(div);
      sf.setPages([{ ...row, texts: meta.texts, layers: null }]);
      const P = sf.pages[0];
      const t = sf.pageTexts(row.id).find((x) => x.text === 'Refrain');
      const out = {};
      sf.sel = { P, strokes: P.strokes.filter((x) => t.ids.has(x.id)) };
      sf.selectionAction('color', 2);
      out.color = sf.pageTexts(row.id).find((x) => x.text === 'Refrain').color;
      sf.selectionAction('duplicate');
      out.copies = sf.pageTexts(row.id).filter((x) => x.text === 'Refrain').length;
      const clip = JSON.parse(JSON.stringify(sf.copySelection()));
      sf.paste(clip);
      out.pasted = sf.pageTexts(row.id).filter((x) => x.text === 'Refrain').length;
      sf.undo(); sf.undo();
      out.undone = sf.pageTexts(row.id).filter((x) => x.text === 'Refrain').length;
      const [first] = [...t.ids];
      sf.changeStrokes(row.id, (x) => x.id === first);
      out.erased = sf.pageTexts(row.id).filter((x) => x.text === 'Refrain').length;
      sf.undo();
      out.back = sf.pageTexts(row.id).filter((x) => x.text === 'Refrain').length;
      const saved = new Promise((r) => sf.addEventListener('strokes', (e) => r(e.detail), { once: true }));
      sf.changeStrokes(row.id, (x) => x.id === first);
      sf.flush();
      const d = await saved;
      out.stored = d.texts.some((x) => x.t === 'Refrain');
      out.title = d.title;
      sf.destroy(); div.remove();
      return out;
    }, { base: BASE, modelUrl: MODEL_URL, noteId });
    assert.deepEqual(after, { color: 2, copies: 2, pasted: 3, undone: 1, erased: 0, back: 1, stored: false, title: 'Champagne Supernova' });

    // PDF enthält die Seite wie bisher
    const pdf = await page.evaluate(async ({ base, modelUrl, noteId }) => {
      const m = await import(modelUrl);
      const { notePdf } = await import(new URL('js/export/pdf.js', base).href);
      const b = await notePdf(await m.getNote(noteId), await m.listPages(noteId), {});
      return { size: b.size, head: (await b.text()).slice(0, 5) };
    }, { base: BASE, modelUrl: MODEL_URL, noteId });
    assert.equal(pdf.head, '%PDF-');
    assert.ok(pdf.size > 3000);

    assertNoErrors(errors);
    await A.context.close();
    await B.context.close();
    await adminCtx.close();
  } finally {
    await browser.close();
  }
});
