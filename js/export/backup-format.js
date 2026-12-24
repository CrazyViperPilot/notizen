// Dateiformate der Sicherungen (PRD 6.5, ARCHITEKTUR 18.1), gemeinsam für App (export/backup.js) und Admin (admin/backup.js).
//
// notizen-backup (ein Benutzer), version 3:
//   {format, version, exported_at, folders, notes, pages, assets}
//   Zeilen wie im Abgleich (id, Eltern-id, Zeiten, deleted_at …). Seiten: strokes als String (JSON-Text wie in pages.strokes),
//   bg = Asset-id oder null. assets: {id, mime, w, h, data: base64}.
//   version 2 ohne pinned/deleted_at/conflict, version 1 zusätzlich ohne Bilder. Beide bleiben lesbar.
// notizen-admin-backup (alle Benutzer), version 2:
//   {format, version, exported_at, users: [{user, backup: <notizen-backup>, shares, corrections}], errors}
//   user ohne Passwort. version 1 ohne quota_bytes, shares, corrections und Papierkorb.

//
// Verschlüsselt (Mailversand, backend/backupmail.php): "NOTIZENC" 0x01 iter(4) salt(16) iv(12) | AES-256-GCM(gzip) samt tag,
//   die ersten 41 Bytes sind Zusatzdaten. Schlüssel = PBKDF2-SHA-256(Passwort als NFC, salt, iter).

export const USER_FORMAT = 'notizen-backup';
export const ADMIN_FORMAT = 'notizen-admin-backup';
const USER_VERSION = 3;
const ADMIN_VERSION = 2;
export const BAD = 'Die Datei ist kein gültiges Notizen-Backup.';

const list = (v) => (Array.isArray(v) ? v : []);
const time = (r) => ({ created_at: r.created_at, updated_at: r.updated_at, deleted_at: r.deleted_at || null });

/** Bytes → Base64 (in Stücken, damit große Bilder die Aufrufkette nicht sprengen). */
export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Base64 → Bytes. Wirft bei ungültiger Eingabe. */
export function fromBase64(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Ein Benutzer-Backup aus Zeilen. Seiten ohne Striche gehören nicht hinein; ein nicht enthaltenes Bild wird zu bg = null. */
export function userBackup({ folders, notes, pages, assets }) {
  const have = new Set(assets.map((a) => a.id));
  return {
    format: USER_FORMAT,
    version: USER_VERSION,
    exported_at: new Date().toISOString(),
    folders: folders.map((f) => ({ id: f.id, parent_id: f.parent_id || null, name: f.name, color: f.color || null, ...time(f) })),
    notes: notes.map((n) => ({ id: n.id, folder_id: n.folder_id || null, title: n.title, pinned: n.pinned ? 1 : 0, ...time(n) })),
    pages: pages.map((p) => ({
      id: p.id, note_id: p.note_id, pos: p.pos, paper: p.paper, orient: p.orient, size: p.size || 'a4',
      meta: typeof p.meta === 'string' ? p.meta : null, strokes: p.strokes, bg: p.bg && have.has(p.bg) ? p.bg : null,
      conflict: p.conflict ? 1 : 0, ...time(p),
    })),
    assets,
  };
}

/** Kopf und Ende der Gesamtsicherung; die Benutzer kommen als einzelne JSON-Texte dazwischen (Speicher). */
export function adminBackupParts(userTexts, errors) {
  const head = JSON.stringify({ format: ADMIN_FORMAT, version: ADMIN_VERSION, exported_at: new Date().toISOString(), errors });
  const parts = [head.slice(0, -1), ',"users":['];
  userTexts.forEach((t, i) => { if (i) parts.push(','); parts.push(t); });
  parts.push(']}');
  return parts;
}

/** JSON-Teile als Blob: gzip, wenn der Browser es kann, sonst reines JSON. */
export async function pack(parts) {
  const plain = new Blob(parts, { type: 'application/json' });
  if (typeof CompressionStream !== 'function' || typeof Response !== 'function') return plain;
  try {
    const gz = await new Response(plain.stream().pipeThrough(new CompressionStream('gzip'))).blob();
    return new Blob([gz], { type: 'application/gzip' });
  } catch {
    return plain;
  }
}

const ENC_HEAD = 41;
const ENC_ITER = 600000;
const isEnc = (b) => b.length > ENC_HEAD && String.fromCharCode(...b.subarray(0, 8)) === 'NOTIZENC';
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

async function deriveBits(password, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, 256));
}

/** Neuer Schlüssel für den Mailversand → {key, salt, iter}; das Passwort selbst bleibt auf dem Gerät. */
export async function makeKey(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { key: hex(await deriveBits(password, salt, ENC_ITER)), salt: hex(salt), iter: ENC_ITER };
}

export async function isEncrypted(file) {
  return isEnc(new Uint8Array(await file.slice(0, ENC_HEAD + 1).arrayBuffer()));
}

/** Verschlüsselte Sicherung öffnen → Blob (gzip). Falsches Passwort oder beschädigt: Fehler. */
export async function decryptBackup(file, password) {
  const b = new Uint8Array(await file.arrayBuffer());
  const iter = new DataView(b.buffer).getUint32(9);
  if (!isEnc(b) || b[8] !== 1 || iter > 5000000) throw new Error('Diese Datei stammt aus einer neueren App-Version oder ist beschädigt.');
  const key = await crypto.subtle.importKey('raw', await deriveBits(password, b.subarray(13, 29), iter), 'AES-GCM', false, ['decrypt']);
  try {
    return new Blob([await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(29, ENC_HEAD), additionalData: b.subarray(0, ENC_HEAD) }, key, b.subarray(ENC_HEAD))]);
  } catch { throw new Error('Das Passwort stimmt nicht, oder die Datei ist beschädigt.'); }
}

async function readJson(file) {
  let bytes;
  try { bytes = new Uint8Array(await file.arrayBuffer()); } catch { throw new Error('Die Datei konnte nicht gelesen werden.'); }
  if (isEnc(bytes)) throw new Error('Das ist eine verschlüsselte Gesamtsicherung. Sie wird im Admin-Bereich eingespielt.');
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream !== 'function') throw new Error('Dieses Gerät kann die komprimierte Backup-Datei nicht öffnen.');
    try {
      bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    } catch { throw new Error(BAD); }
  }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw new Error(BAD); }
}

function checkVersion(doc, max) {
  if (!Number.isInteger(doc.version) || doc.version < 1) throw new Error(BAD);
  if (doc.version > max) throw new Error('Diese Datei stammt aus einer neueren App-Version. Bitte zuerst die App aktualisieren.');
}

/** Prüft ein Benutzer-Backup (alle Versionen) → {folders, notes, pages, assets}. */
function parseUser(doc) {
  if (!doc || typeof doc !== 'object' || doc.format !== USER_FORMAT) throw new Error(BAD);
  checkVersion(doc, USER_VERSION);
  const { folders, notes, pages } = doc;
  const assets = doc.assets === undefined || doc.assets === null ? [] : doc.assets;
  if (![folders, notes, pages, assets].every(Array.isArray)) throw new Error(BAD);
  for (const r of [...folders, ...notes]) if (!r || typeof r.id !== 'string') throw new Error(BAD);
  for (const a of assets) if (!a || typeof a.id !== 'string' || typeof a.data !== 'string') throw new Error(BAD);
  for (const p of pages) {
    if (!p || typeof p.id !== 'string' || typeof p.note_id !== 'string' || typeof p.strokes !== 'string') throw new Error(BAD);
    if (p.bg !== undefined && p.bg !== null && typeof p.bg !== 'string') throw new Error(BAD);
    let ink;
    try { ink = JSON.parse(p.strokes); } catch { throw new Error(BAD); }
    if (!Array.isArray(ink)) throw new Error(BAD);
  }
  return { folders, notes, pages, assets };
}

/** Datei eines Benutzers lesen. */
export async function readUserBackup(file) {
  const doc = await readJson(file);
  if (doc && doc.format === ADMIN_FORMAT) throw new Error('Das ist eine Gesamtsicherung. Sie wird im Admin-Bereich eingespielt.');
  return parseUser(doc);
}

/** Gesamtsicherung lesen → {exportedAt, errors, users: [{user, backup, shares, corrections}]}. */
export async function readAdminBackup(file) {
  const doc = await readJson(file);
  if (doc && doc.format === USER_FORMAT) {
    throw new Error('Das ist die Sicherung eines einzelnen Benutzers. Sie wird in der App unter Konto → „Backup einspielen“ eingespielt.');
  }
  if (!doc || typeof doc !== 'object' || doc.format !== ADMIN_FORMAT || !Array.isArray(doc.users)) throw new Error(BAD);
  checkVersion(doc, ADMIN_VERSION);
  const users = doc.users.map((u) => {
    if (!u || !u.user || typeof u.user.username !== 'string') throw new Error(BAD);
    return { user: u.user, backup: parseUser(u.backup), shares: list(u.shares), corrections: list(u.corrections) };
  });
  return { exportedAt: doc.exported_at, errors: list(doc.errors), users };
}

/** Ordner von oben nach unten; Ordner in einem Kreis oder mit unbekanntem Elternteil kommen als oberste dran. */
export function foldersTopDown(folders) {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const out = [], done = new Set();
  for (const f of folders) {
    const chain = [];
    for (let c = f; c && !done.has(c.id); c = byId.get(c.parent_id)) { done.add(c.id); chain.push(c); }
    out.push(...chain.reverse());
  }
  return out;
}

/** Nur was in der App sichtbar wäre: ohne Papierkorb und ohne Inhalt gelöschter Ordner und Notizen. */
export function liveOnly({ folders, notes, pages, assets }) {
  const gone = new Set();
  for (const f of foldersTopDown(folders)) if (f.deleted_at || gone.has(f.parent_id)) gone.add(f.id);
  const liveNotes = notes.filter((n) => !n.deleted_at && !gone.has(n.folder_id));
  const ids = new Set(liveNotes.map((n) => n.id));
  const livePages = pages.filter((p) => !p.deleted_at && ids.has(p.note_id));
  const used = new Set(livePages.map((p) => p.bg));
  return { folders: folders.filter((f) => !gone.has(f.id)), notes: liveNotes, pages: livePages, assets: assets.filter((a) => used.has(a.id)) };
}
