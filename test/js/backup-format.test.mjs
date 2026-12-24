import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createCipheriv, pbkdf2Sync } from 'node:crypto';
import { adminBackupParts, decryptBackup, foldersTopDown, isEncrypted, liveOnly, makeKey, pack, readAdminBackup, readUserBackup, userBackup } from '../../js/export/backup-format.js';

const file = (doc) => new Blob([typeof doc === 'string' ? doc : JSON.stringify(doc)]);
const T = { created_at: 1, updated_at: 2 };
const rows = {
  folders: [{ id: 'f2', parent_id: 'f1', name: 'B', ...T }, { id: 'f1', parent_id: null, name: 'A', color: '#112233', deleted_at: 5, ...T }],
  notes: [{ id: 'n1', folder_id: 'f2', title: 'im Papierkorb', ...T }, { id: 'n2', folder_id: null, title: 'da', pinned: 1, ...T }, { id: 'n3', folder_id: null, title: 'weg', deleted_at: 7, ...T }],
  pages: [
    { id: 'p1', note_id: 'n1', pos: 1, paper: 'lined', orient: 'p', strokes: '[]', bg: 'a1', ...T },
    { id: 'p2', note_id: 'n2', pos: 1, paper: 'tab', orient: 'p', size: 'a5', strokes: '[1]', bg: 'fehlt', conflict: 1, rev: 9, seq: 9, ...T },
    { id: 'p3', note_id: 'n2', pos: 2, paper: 'tab', orient: 'p', strokes: '[]', deleted_at: 3, ...T },
  ],
  assets: [{ id: 'a1', mime: 'image/jpeg', w: 1, h: 1, data: 'AAAA' }],
};

test('Benutzer-Backup: hin und zurück, mit Papierkorb und Anheftung', async () => {
  const doc = userBackup(rows);
  const back = await readUserBackup(await pack([JSON.stringify(doc)]));
  assert.deepEqual(back.notes.map((n) => [n.pinned, n.deleted_at]), [[0, null], [1, null], [0, 7]]);
  assert.deepEqual([back.pages[1].bg, back.pages[1].size, back.pages[1].conflict, back.pages[1].rev], [null, 'a5', 1, undefined], 'fehlendes Bild → null');
  const live = liveOnly(back);
  assert.deepEqual([live.folders.length, live.notes.map((n) => n.id), live.pages.map((p) => p.id), live.assets.length], [0, ['n2'], ['p2'], 0]);
});

test('Gesamtsicherung: Teile ergeben gültiges JSON, gzip', async () => {
  const entry = { user: { username: 'anna' }, backup: userBackup(rows), shares: [{}], corrections: [] };
  const blob = await pack(adminBackupParts([JSON.stringify(entry), JSON.stringify({ ...entry, user: { username: 'ben' } })], [{ username: 'cem', message: 'x' }]));
  assert.equal(blob.type, 'application/gzip');
  const doc = JSON.parse(gunzipSync(Buffer.from(await blob.arrayBuffer())).toString());
  assert.deepEqual([doc.format, doc.version, doc.users.length], ['notizen-admin-backup', 2, 2]);
  const r = await readAdminBackup(blob);
  assert.deepEqual([r.users.map((u) => u.user.username), r.errors[0].username], [['anna', 'ben'], 'cem']);
  assert.equal((await readAdminBackup(await pack(adminBackupParts([], [])))).users.length, 0);
});

test('Alte Dateien bleiben lesbar, falsche werden erklärt', async () => {
  const v1 = { format: 'notizen-backup', version: 1, folders: [], notes: [{ id: 'n', title: 'x' }], pages: [{ id: 'p', note_id: 'n', strokes: '[]' }] };
  assert.equal(liveOnly(await readUserBackup(file(v1))).pages.length, 1);
  const a1 = { format: 'notizen-admin-backup', version: 1, users: [{ user: { username: 'anna' }, backup: { ...v1, version: 2, assets: [] } }] };
  assert.deepEqual((await readAdminBackup(file(a1))).users[0].shares, []);
  await assert.rejects(readUserBackup(file(a1)), /Admin-Bereich/);
  await assert.rejects(readAdminBackup(file(v1)), /einzelnen Benutzers/);
  await assert.rejects(readUserBackup(file({ ...v1, version: 99 })), /neueren App-Version/);
  for (const bad of ['', 'x', '[]', 'null', { ...v1, pages: [{ id: 'p', note_id: 'n', strokes: 'x' }] }, { ...v1, version: '1' }]) await assert.rejects(readUserBackup(file(bad)), /kein gültiges/);
  await assert.rejects(readAdminBackup(file({ ...a1, users: [{ user: {}, backup: v1 }] })), /kein gültiges/);
});

test('Ordner von oben nach unten, auch bei Kreis und fehlendem Elternteil', () => {
  assert.deepEqual(foldersTopDown(rows.folders).map((f) => f.id), ['f1', 'f2']);
  const odd = [{ id: 'a', parent_id: 'b' }, { id: 'b', parent_id: 'a' }, { id: 'c', parent_id: 'x' }];
  assert.deepEqual(foldersTopDown(odd).map((f) => f.id).sort(), ['a', 'b', 'c']);
});

test('Verschlüsselte Sicherung aus der Mail: Schlüssel, Öffnen, falsches Passwort', async () => {
  const k = await makeKey('schönes Passwort');
  const salt = Buffer.from(k.salt, 'hex');
  assert.equal(k.key, pbkdf2Sync('schönes Passwort'.normalize('NFC'), salt, k.iter, 32, 'sha256').toString('hex'));
  // Aufbau wie backend/backupmail.php
  const head = Buffer.alloc(41, 7);
  head.write('NOTIZENC'); head[8] = 1; head.writeUInt32BE(k.iter, 9); salt.copy(head, 13);
  const c = createCipheriv('aes-256-gcm', Buffer.from(k.key, 'hex'), head.subarray(29));
  c.setAAD(head);
  const enc = Buffer.concat([head, c.update(gzipSync('{"format":"notizen-admin-backup","version":2,"users":[],"errors":[]}')), c.final(), c.getAuthTag()]);
  const f = new Blob([enc]);
  assert.deepEqual([await isEncrypted(f), await isEncrypted(new Blob(['{}']))], [true, false]);
  assert.equal((await readAdminBackup(await decryptBackup(f, 'scho\u0308nes Passwort'))).users.length, 0);
  await assert.rejects(decryptBackup(f, 'falsch'), /Passwort stimmt nicht/);
  enc[5000 % enc.length] ^= 1;
  await assert.rejects(decryptBackup(new Blob([enc]), 'schönes Passwort'));
  await assert.rejects(readUserBackup(f), /Admin-Bereich/);
});
