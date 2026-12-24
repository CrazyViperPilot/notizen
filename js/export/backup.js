// Backup (PRD 6.5): alle eigenen Ordner, Notizen und Seiten als eine Datei; Import legt eine Kopie in einem neuen Ordner an.
// Dateiformat: backup-format.js. Beim Einspielen zählt nur, was sichtbar war (kein Papierkorb).

import { PAPERS } from '../config.js';
import { api } from '../api.js';
import { jpegInfo } from './pdf.js';
import { fromBase64, liveOnly, pack, readUserBackup, toBase64, userBackup } from './backup-format.js';

/**
 * Hintergrundbild für den Export: lokal (model.getAsset), sonst vom Server (asset_get, eigenes Asset).
 * Gibt {id, mime, w, h, data} zurück oder null, wenn es nicht ladbar oder kein JPEG ist. Die Maße kommen aus dem JPEG selbst.
 */
async function exportAsset(model, id) {
  let blob = null;
  try {
    const rec = await model.getAsset(id);
    if (rec && rec.blob) blob = rec.blob;
  } catch { blob = null; }
  if (!blob) {
    try { blob = await api.blob('asset_get', { id }); } catch { return null; }
  }
  let bytes;
  try { bytes = new Uint8Array(await blob.arrayBuffer()); } catch { return null; }
  const info = jpegInfo(bytes);
  if (!info) return null;
  return { id, mime: 'image/jpeg', w: info.w, h: info.h, data: toBase64(bytes) };
}

/**
 * Alle sichtbaren Ordner, Notizen und Seiten. Seiten ohne geladene Striche (strokes === null) werden
 * übersprungen und gezählt. Ein Hintergrundbild, das nicht geladen werden kann, wird weggelassen (die Seite
 * bekommt bg = null) und zählt ebenfalls in `skipped` (je Bild einmal). Rückgabe: {blob, skipped}.
 */
export async function exportAllWithInfo(model) {
  const folders = await model.listFolders();
  const noteMap = new Map();
  for (const n of await model.listNotes(null)) noteMap.set(n.id, n);
  for (const f of folders) for (const n of await model.listNotes(f.id)) noteMap.set(n.id, n);
  const notes = [...noteMap.values()];

  const pages = [];
  const assets = [];
  const assetResult = new Map(); // Asset-id → Eintrag oder null (nicht ladbar), je Bild nur einmal geholt
  let skipped = 0;
  for (const n of notes) {
    for (const p of await model.listPages(n.id)) {
      if (typeof p.strokes !== 'string') { skipped++; continue; }
      let bg = null;
      if (typeof p.bg === 'string' && p.bg) {
        if (!assetResult.has(p.bg)) {
          const a = await exportAsset(model, p.bg);
          assetResult.set(p.bg, a);
          if (a) assets.push(a);
          else skipped++;
        }
        if (assetResult.get(p.bg)) bg = p.bg;
      }
      pages.push({ ...p, bg });
    }
  }

  return { blob: await pack([JSON.stringify(userBackup({ folders, notes, pages, assets }))]), skipped };
}

/** Nur der Blob (siehe exportAllWithInfo für die Anzahl übersprungener Seiten und Bilder). */
export async function exportAll(model) {
  return (await exportAllWithInfo(model)).blob;
}

/**
 * Legt die Hintergrundbilder lokal an (model.putAsset, Hash = id). Ungültige Einträge (kein JPEG, schlechtes Base64)
 * werden übersprungen. Rückgabe: Map Datei-id → id im Client (gleicher Hash bei unveränderter Datei).
 */
async function importAssets(model, assets) {
  const ids = new Map();
  for (const a of assets) {
    if (ids.has(a.id)) continue;
    let bytes;
    try { bytes = fromBase64(a.data); } catch { continue; }
    const info = jpegInfo(bytes);
    if (!info) continue;
    ids.set(a.id, await model.putAsset(new Blob([bytes], { type: 'image/jpeg' }), info.w, info.h));
  }
  return ids;
}

const today = () => new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

/**
 * Legt die Datei als Kopie in einen neuen Ordner „Import <Datum>“ (neue IDs). Zählt die importierten
 * Ordner (ohne den Import-Ordner selbst), Notizen, Seiten und Hintergrundbilder.
 */
export async function importBackup(model, file) {
  const { folders, notes, pages, assets } = liveOnly(await readUserBackup(file));
  const counts = { folders: 0, notes: 0, pages: 0, assets: 0 };
  const root = await model.createFolder({ name: `Import ${today()}`, parentId: null });
  const assetIds = await importAssets(model, assets);
  counts.assets = assetIds.size;

  // Ordner von oben nach unten anlegen. Ordner in einem Zyklus oder mit unbekanntem Elternteil hängen unter dem Import-Ordner.
  const byId = new Map(folders.map((f) => [f.id, f]));
  const children = new Map();
  const roots = [];
  for (const f of folders) {
    if (f.parent_id && f.parent_id !== f.id && byId.has(f.parent_id)) {
      if (!children.has(f.parent_id)) children.set(f.parent_id, []);
      children.get(f.parent_id).push(f);
    } else roots.push(f);
  }
  const newId = new Map();
  const place = async (startList, parentNew) => {
    const queue = startList.map((f) => [f, parentNew]);
    for (let i = 0; i < queue.length; i++) {
      const [f, parent] = queue[i];
      if (newId.has(f.id)) continue;
      const nf = await model.createFolder({ name: typeof f.name === 'string' ? f.name : '', parentId: parent });
      if (typeof f.color === 'string') await model.setFolderColor(nf.id, f.color);
      newId.set(f.id, nf.id);
      counts.folders++;
      for (const c of children.get(f.id) || []) queue.push([c, nf.id]);
    }
  };
  await place(roots, root.id);
  await place(folders.filter((f) => !newId.has(f.id)), root.id);

  // Seiten je Notiz, nach pos sortiert
  const pagesByNote = new Map();
  for (const p of pages) {
    if (!pagesByNote.has(p.note_id)) pagesByNote.set(p.note_id, []);
    pagesByNote.get(p.note_id).push(p);
  }
  for (const list of pagesByNote.values()) list.sort((a, b) => (Number(a.pos) || 0) - (Number(b.pos) || 0));

  for (const n of notes) {
    const folderId = n.folder_id && newId.has(n.folder_id) ? newId.get(n.folder_id) : root.id;
    const list = pagesByNote.get(n.id) || [];
    const note = await model.createNote({
      title: typeof n.title === 'string' ? n.title : '',
      folderId,
    });
    counts.notes++;
    if (n.pinned) await model.setPinned(note.id, true);
    // createNote legt bereits eine leere Seite an: deren Papier setzen, weitere Seiten anhängen.
    let last = (await model.listPages(note.id))[0];
    for (let i = 0; i < list.length; i++) {
      const sp = list[i];
      const paper = PAPERS.includes(sp.paper) ? sp.paper : 'lined';
      const orient = sp.orient === 'l' ? 'l' : 'p';
      const size = ['a4', 'a5', 'a3'].includes(sp.size) ? sp.size : 'a4';
      let page;
      if (i === 0) {
        page = last;
        await model.setPaper(page.id, paper, orient, size);
      } else {
        page = await model.addPage(note.id, last.id, { paper, orient, size });
        last = page;
      }
      await model.saveStrokes(page.id, sp.strokes);
      if (typeof sp.meta === 'string' && sp.meta) {
        try { await model.setPageMeta(page.id, JSON.parse(sp.meta)); } catch { /* kaputte Metadaten: weglassen */ }
      }
      // Hintergrundbild erst nach den Strichen setzen (setPageBackground braucht die Seite mit Strichen)
      if (typeof sp.bg === 'string' && assetIds.has(sp.bg)) await model.setPageBackground(page.id, assetIds.get(sp.bg));
      counts.pages++;
    }
  }
  return counts;
}
