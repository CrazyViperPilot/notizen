// Gesamtsicherung im Admin-Bereich: herunterladen, einspielen, Geräte neu abgleichen (ARCHITEKTUR 18.1).
// Dateiformat: ../export/backup-format.js, Routen und Regeln: backend/backup.php.

import { api, ApiError } from '../api.js';
import { h, toast, dialog, confirmDialog, relTime, formatBytes } from '../ui/dom.js';
import { blobToBase64 } from '../sync.js';
import { saveFile } from '../export/save.js';
import { adminBackupParts, decryptBackup, foldersTopDown, isEncrypted, makeKey, pack, readAdminBackup, userBackup } from '../export/backup-format.js';

const MB = 1048576;
const CHUNK_BYTES = 3 * MB;
const CHUNK_ITEMS = 100;
const REMIND_DAYS = 30;

const pad2 = (n) => String(n).padStart(2, '0');
const dayOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const arr = (v) => (Array.isArray(v) ? v : []);
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const abortedError = () => Object.assign(new Error('Abgebrochen.'), { aborted: true });
/** Fehler, nach denen auch der nächste Benutzer nicht gehen würde. */
const fatal = (e) => e.aborted || (e instanceof ApiError && (e.status === 0 || e.status === 401));

/** Stücke für eine Anfrage: höchstens CHUNK_ITEMS Einträge und CHUNK_BYTES (ein einzelner darf größer sein). */
export function chunks(items, sizeOf) {
  const out = [];
  let cur = [], bytes = 0;
  for (const it of items) {
    const b = sizeOf(it);
    if (cur.length && (cur.length >= CHUNK_ITEMS || bytes + b > CHUNK_BYTES)) { out.push(cur); cur = []; bytes = 0; }
    cur.push(it);
    bytes += b;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Fortschrittsdialog mit Abbrechen. run(job) nutzt job.show(text) und job.check(). Liefert den Wert oder null bei Abbruch. */
async function withProgress(title, run) {
  const line = h('p', { className: 'hint', role: 'status', text: 'Wird vorbereitet …' });
  const job = {
    cancelled: false,
    show: (text) => { line.textContent = text; },
    check: () => { if (job.cancelled) throw abortedError(); },
  };
  let finish = null;
  const closed = dialog({
    title,
    dismissible: false,
    body: (close) => { finish = close; return h('div', {}, line); },
    actions: [{ label: 'Abbrechen', value: 'cancel' }],
    onAction: () => { job.cancelled = true; return true; },
  });
  let value = null, failure = null;
  try { value = await run(job); } catch (e) { failure = e; }
  if (finish) finish('fertig');
  await closed;
  if (failure && !failure.aborted) throw failure;
  return failure ? null : value;
}

/** Eine Anfrage; bei kurzem Netzaussetzer noch zweimal (alle Schritte sind wiederholbar). */
async function steady(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (i >= 2 || !(e instanceof ApiError) || (e.status !== 0 && e.status < 502)) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
}

/** Alles zu einem Benutzer → {user, backup, shares, corrections, missing} (missing = Bilder, die nicht ladbar waren). */
async function fetchUser(u, job, label) {
  job.show(`${label} …`);
  const ix = await steady(() => api.get('admin_backup_index', { user: u.id }));
  const inkSize = new Map(arr(ix.pages).map((p) => [p.id, p.bytes || 0]));
  for (const c of arr(ix.corrections)) if (inkSize.has(c.page_id)) inkSize.set(c.page_id, inkSize.get(c.page_id) + c.bytes);

  const pages = [], corrections = [];
  let open = arr(ix.pages).map((p) => p.id);
  const total = open.length;
  while (open.length) {
    job.check();
    job.show(`${label}, Seite ${total - open.length + 1} von ${total} …`);
    const ids = chunks(open, (id) => inkSize.get(id))[0];
    const res = await steady(() => api.post('admin_backup_pages', { user: u.id, ids }));
    const got = new Set(arr(res.gone));   // inzwischen endgültig gelöscht
    for (const { corrections: list, ...p } of res.pages) {
      got.add(p.id);
      pages.push(p);
      for (const c of arr(list)) corrections.push({ page_id: p.id, ...c });
    }
    if (!got.size) throw new Error('Der Server liefert die Seiten nicht vollständig.');
    open = open.filter((id) => !got.has(id));
  }

  const assets = [];
  let missing = 0;
  const list = arr(ix.assets);
  for (let i = 0; i < list.length; i++) {
    job.check();
    const { id, mime, w, h: height } = list[i];
    job.show(`${label}, Bild ${i + 1} von ${list.length} …`);
    try {
      const blob = await steady(() => api.blob('admin_asset', { user: u.id, id }));
      assets.push({ id, mime: mime || 'image/jpeg', w, h: height, data: await blobToBase64(blob) });
    } catch (e) {
      if (fatal(e)) throw e;
      missing++;
    }
  }
  job.check();
  // Während des Ladens neu angelegte Notizen fehlen im Verzeichnis: deren Seiten auslassen
  const noteIds = new Set(ix.notes.map((n) => n.id));
  return {
    user: ix.user,
    backup: userBackup({ folders: ix.folders, notes: ix.notes, pages: pages.filter((p) => noteIds.has(p.note_id)), assets }),
    shares: arr(ix.shares),
    corrections,
    missing,
  };
}

const missingText = (n) => `${count(n, 'Bild fehlt', 'Bilder fehlen')} in der Sicherung (nicht ladbar).`;

/** Reihenfolge und Inhalt der Anfragen admin_restore_items: Ordner von oben nach unten, Notizen, Seiten. */
export function restoreItems(b) {
  return [
    ...foldersTopDown(b.folders).map((data) => ({ kind: 'folder', data })),
    ...b.notes.map((data) => ({ kind: 'note', data })),
    ...b.pages.map((data) => ({ kind: 'page', data })),
  ];
}

const itemSize = (it) => (it.kind === 'page' ? it.data.strokes.length * 1.2 : 0) + 600;

export function createBackup({ displayName, msg, showErr, showOnce, reload }) {
  let running = false;   // nur ein Vorgang gleichzeitig
  let lastEl = null;

  const exclusive = (fn) => async (...args) => {
    if (running) return;
    running = true;
    try { await fn(...args); } catch (e) { showErr(e); } finally { running = false; }
  };

  // ───── Herunterladen ─────

  /** Alle Benutzer in eine Datei. Ein Benutzer mit Fehler fehlt darin und wird genannt. → true, wenn eine Datei gespeichert wurde. */
  async function saveAll() {
    const users = arr((await api.get('admin_users')).users);
    const r = await withProgress('Gesamtsicherung', async (job) => {
      const texts = [], errors = [];
      let missing = 0;
      for (let i = 0; i < users.length; i++) {
        try {
          const { missing: m, ...entry } = await fetchUser(users[i], job, `Benutzer ${i + 1} von ${users.length} (${displayName(users[i])})`);
          missing += m;
          texts.push(JSON.stringify(entry));
        } catch (e) {
          if (fatal(e)) throw e;
          errors.push({ username: users[i].username, message: msg(e) });
        }
      }
      if (!texts.length) throw new Error('Es konnte kein Benutzer gesichert werden: ' + errors[0].message);
      job.show('Datei wird gepackt …');
      return { blob: await pack(adminBackupParts(texts, errors)), errors, missing };
    });
    if (!r) { toast('Gesamtsicherung abgebrochen.'); return false; }
    const ext = r.blob.type === 'application/gzip' ? '.json.gz' : '.json';
    if (!(await saveFile(r.blob, `notizen-sicherung-${dayOf(new Date())}${ext}`))) return false;
    if (!r.errors.length) showLast((await api.post('admin_backup_done', {})).last_backup_at);
    if (r.errors.length || r.missing) {
      await dialog({
        title: 'Sicherung unvollständig',
        body: h('div', {},
          r.errors.length ? h('p', { text: 'Diese Benutzer fehlen in der Datei:' }) : null,
          r.errors.map((e) => h('p', { className: 'error-text', text: `${e.username}: ${e.message}` })),
          r.missing ? h('p', { text: missingText(r.missing) }) : null),
      });
    }
    return true;
  }

  /** Ein Benutzer als .notizen (in der App unter Konto → „Backup einspielen“). */
  async function saveUser(u) {
    const r = await withProgress('Sicherung dieses Benutzers', (job) => fetchUser(u, job, displayName(u)));
    if (!r) { toast('Sicherung abgebrochen.'); return; }
    await saveFile(await pack([JSON.stringify(r.backup)]), `notizen-backup-${u.username}-${dayOf(new Date())}.notizen`);
    if (r.missing) toast(missingText(r.missing), { type: 'error', ms: 6000 });
  }

  // ───── Einspielen ─────

  function pickFile() {
    const input = h('input', { type: 'file', className: 'backup-file', 'aria-label': 'Gesamtsicherung auswählen', tabIndex: -1 });
    input.addEventListener('change', () => { const f = input.files[0]; input.value = ''; if (f) restoreFile(f); });
    return input;
  }

  /** Vorschau je Benutzer. Rückgabe [{entry, account|null, plan|null}]. */
  async function planAll(doc, job) {
    const accounts = new Map(arr((await api.get('admin_users')).users).map((u) => [u.username, u]));
    const out = [];
    for (const entry of doc.users) {
      job.check();
      const account = accounts.get(entry.user.username.toLowerCase()) || null;
      job.show(`${displayName(entry.user)} wird verglichen …`);
      const b = entry.backup;
      const size = b.pages.reduce((s, p) => s + p.strokes.length, 0) + b.assets.reduce((s, a) => s + Math.floor(a.data.length * 0.75), 0);
      const plan = account && await steady(() => api.post('admin_restore_plan', {
        user: account.id,
        folders: b.folders.map((f) => [f.id, 0]),
        notes: b.notes.map((n) => [n.id, 0]),
        pages: b.pages.map((p) => [p.id, p.strokes.length]),
        assets: b.assets.map((a) => [a.id, Math.floor(a.data.length * 0.75)]),
      }));
      out.push({ entry, account, plan, size });
    }
    return out;
  }

  function planText({ entry, account, plan, size }) {
    const b = entry.backup;
    if (!account) return `Konto fehlt und wird angelegt (${entry.user.role === 'admin' ? 'Admin' : 'Benutzer'}) · ${count(b.notes.length, 'Notiz', 'Notizen')}, ${count(b.pages.length, 'Seite', 'Seiten')}, ${formatBytes(size)}`;
    const parts = [plan.notes.new || plan.pages.new || plan.folders.new
      ? `fehlen im Konto: ${count(plan.notes.new, 'Notiz', 'Notizen')}, ${count(plan.pages.new, 'Seite', 'Seiten')}` : 'nichts fehlt'];
    parts.push(`schon da: ${count(plan.notes.have, 'Notiz', 'Notizen')}`);
    if (plan.extra) parts.push(`nur im Konto: ${count(plan.extra, 'Notiz', 'Notizen')}`);
    if (plan.notes.foreign) parts.push(`${count(plan.notes.foreign, 'Notiz gehört', 'Notizen gehören')} einem anderen Konto und ${plan.notes.foreign === 1 ? 'bleibt' : 'bleiben'} unberührt`);
    if (plan.need > plan.free) parts.push(`Speicherlimit reicht nicht (${formatBytes(plan.need)} nötig, ${formatBytes(Math.max(0, plan.free))} frei)`);
    return parts.join(' · ');
  }

  async function askWhat(doc, plans) {
    const boxes = plans.map((p) => {
      const input = h('input', { type: 'checkbox', checked: true });
      return { p, input, el: h('label', { className: 'restore-user' }, input, h('span', {},
        h('strong', { text: `${displayName(p.entry.user)} (${p.entry.user.username})` }), h('span', { className: 'hint', text: planText(p) }))) };
    });
    const radio = (value, title, text, checked) => h('label', { className: 'restore-user' },
      h('input', { type: 'radio', name: 'restore-mode', value, checked }), h('span', {}, h('strong', { text: title }), h('span', { className: 'hint', text })));
    const modes = h('div', {},
      radio('add', 'Fehlendes ergänzen', 'Vorhandenes bleibt, wie es ist. Auch endgültig Gelöschtes kommt zurück.', true),
      radio('reset', 'Auf Stand der Sicherung zurücksetzen', 'Alle Änderungen seit der Sicherung gehen verloren. Neuere Notizen landen im Papierkorb.', false));
    const err = h('div', { className: 'error-text', role: 'alert' });
    const when = doc.exportedAt ? new Date(doc.exportedAt).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' }) : 'unbekannt';
    const pick = () => ({ mode: modes.querySelector('input:checked').value, list: boxes.filter((b) => b.input.checked).map((b) => b.p) });
    const r = await dialog({
      title: 'Gesamtsicherung einspielen',
      body: h('div', { className: 'restore' },
        h('p', { className: 'hint', text: 'Sicherung vom ' + when }),
        doc.errors.length ? h('p', { className: 'error-text', text: 'In dieser Datei fehlen: ' + doc.errors.map((e) => String(e.username)).join(', ') }) : null,
        boxes.map((b) => b.el), h('hr'), modes, err),
      actions: [{ label: 'Abbrechen', value: null }, { label: 'Einspielen', value: 'ok', primary: true }],
      onAction: () => { if (pick().list.length) return true; err.textContent = 'Bitte mindestens einen Benutzer auswählen.'; return false; },
    });
    return r === 'ok' ? pick() : null;
  }

  /** Einen Benutzer einspielen → {created, result, trashed}. */
  async function restoreUser({ entry, account }, mode, job, label) {
    const { user, backup: b } = entry;
    let created = null;
    if (!account) {
      const quota = Math.min(100000, Math.max(1, Math.ceil((user.quota_bytes || 500 * MB) / MB)));
      created = await api.post('admin_user_create', {
        username: user.username.toLowerCase(), display_name: user.display_name || '', role: user.role === 'admin' ? 'admin' : 'user', quota_mb: quota, id: user.id,
      });
      entry.created = created;
      account = created.user;
      if (user.status === 'locked') await api.post('admin_user_lock', { id: account.id, locked: true });
    }
    let missing = 0;
    for (let i = 0; i < b.assets.length; i++) {
      job.check();
      job.show(`${label}, Bild ${i + 1} von ${b.assets.length} …`);
      const { id, w, h: height, data } = b.assets[i];
      try {
        await steady(() => api.post('admin_restore_asset', { user: account.id, id, mime: 'image/jpeg', w, h: height, data }));
      } catch (e) {
        if (fatal(e) || e.code === 'quota') throw e;
        missing++;
      }
    }
    const items = restoreItems(b);
    const sum = { new: 0, changed: 0, same: 0, foreign: 0, orphan: 0, invalid: 0 };
    let done = 0;
    for (const part of chunks(items, itemSize)) {
      job.check();
      job.show(`${label}, ${done} von ${items.length} Einträgen …`);
      const res = await steady(() => api.post('admin_restore_items', { user: account.id, mode, items: part }));
      for (const k of Object.keys(sum)) sum[k] += res.result[k];
      done += part.length;
    }
    const keep = mode === 'reset' ? items.map((it) => it.data.id) : [];
    const { trashed } = await steady(() => api.post('admin_restore_finish', { user: account.id, mode, keep }));
    return { id: account.id, sum, trashed, missing };
  }

  function resultText(r) {
    const parts = [r.sum.new ? `${count(r.sum.new, 'Eintrag', 'Einträge')} zurückgeholt` : 'nichts zu ergänzen'];
    if (r.sum.changed) parts.push(`${r.sum.changed} zurückgesetzt`);
    if (r.trashed) parts.push(`${r.trashed} in den Papierkorb gelegt`);
    if (r.sum.foreign) parts.push(`${r.sum.foreign} gehören einem anderen Konto`);
    if (r.sum.orphan + r.sum.invalid) parts.push(`${r.sum.orphan + r.sum.invalid} nicht lesbar oder ohne Notiz`);
    if (r.missing) parts.push(`${r.missing} Bilder nicht übernommen`);
    return parts.join(', ');
  }

  /** Verschlüsselte Datei aus einer Mail: Passwort erfragen. → lesbare Datei oder null (abgebrochen). */
  async function unlock(file) {
    if (!(await isEncrypted(file))) return file;
    const pw = pwInput('current-password');
    const err = h('div', { className: 'error-text', role: 'alert' });
    let out = null;
    await dialog({
      title: 'Verschlüsselte Sicherung',
      body: h('div', {}, field('Sicherungs-Passwort', pw), err),
      actions: [{ label: 'Abbrechen', value: null }, { label: 'Öffnen', value: 'ok', primary: true }],
      onAction: async () => {
        err.textContent = '';
        try { out = await decryptBackup(file, pw.value); return true; } catch (e) { err.textContent = msg(e); return false; }
      },
    });
    return out;
  }

  async function runRestore(source) {
    const file = await unlock(source);
    if (!file) return;
    const prep = await withProgress('Sicherung wird gelesen', async (job) => {
      const doc = await readAdminBackup(file);
      return { doc, plans: await planAll(doc, job) };
    });
    if (!prep) return;
    const choice = await askWhat(prep.doc, prep.plans);
    if (!choice) return;
    if (choice.mode === 'reset') {
      const r = await dialog({
        title: 'Wirklich zurücksetzen?',
        body: h('p', { text: `${count(choice.list.length, 'Konto wird', 'Konten werden')} auf den Stand der Sicherung zurückgesetzt. Alles, was seitdem geschrieben wurde, wird überschrieben oder in den Papierkorb gelegt. Am besten vorher den jetzigen Stand sichern.` }),
        actions: [{ label: 'Abbrechen', value: null }, { label: 'Ohne Sicherung zurücksetzen', value: 'go', danger: true }, { label: 'Zuerst sichern', value: 'save', primary: true }],
      });
      if (!r || (r === 'save' && !(await saveAll()))) return;
    }
    const lines = [];
    let stopped = null;
    await withProgress('Wird eingespielt', async (job) => {
      const ok = [];
      for (let i = 0; i < choice.list.length; i++) {
        const p = choice.list[i];
        const name = displayName(p.entry.user);
        try {
          const r = await restoreUser(p, choice.mode, job, `${name} (${i + 1} von ${choice.list.length})`);
          ok.push([p, r]);
          lines.push({ name, text: resultText(r) });
        } catch (e) {
          lines.push({ name, text: e.aborted ? 'abgebrochen, nur teilweise eingespielt' : msg(e), bad: true });
          if (fatal(e)) { stopped = e; return; }
        }
      }
      // Freigaben und Korrekturen erst jetzt: beide Konten müssen da sein
      job.show('Freigaben …');
      for (const [p, r] of ok) {
        try {
          for (const part of chunks(p.entry.shares, () => 200)) await steady(() => api.post('admin_restore_links', { user: r.id, shares: part }));
          for (const part of chunks(p.entry.corrections, (c) => String(c.strokes).length * 1.2 + 200)) await steady(() => api.post('admin_restore_links', { user: r.id, corrections: part }));
        } catch (e) {
          lines.push({ name: displayName(p.entry.user), text: 'Freigaben nicht vollständig: ' + msg(e), bad: true });
          if (fatal(e)) { stopped = e; return; }
        }
      }
    });
    await dialog({
      title: stopped ? 'Nicht vollständig eingespielt' : 'Sicherung eingespielt',
      body: h('div', { className: 'restore' },
        lines.map((l) => h('p', { className: l.bad ? 'error-text' : '' }, h('strong', { text: l.name + ': ' }), l.text)),
        h('p', { className: 'hint', text: stopped ? 'Dieselbe Datei kann einfach noch einmal eingespielt werden, nichts kommt doppelt.' : 'Die Geräte holen sich den neuen Stand beim nächsten Abgleich.' })),
    });
    for (const p of choice.list) {
      const c = p.entry.created;
      if (c) await showOnce('Konto wieder angelegt', c.user.username, c.temp_password);
    }
    reload();
  }

  const restoreFile = exclusive(runRestore);

  const renew = exclusive(async () => {
    const ok = await confirmDialog({
      title: 'Geräte neu abgleichen?',
      message: 'Nötig, nachdem die Datenbank beim Hoster zurückgespielt wurde. Jedes Gerät vergleicht dann einmal alles und lädt hoch, was dem Server fehlt oder was es neuer hat. Es geht nichts verloren.',
      okLabel: 'Neu abgleichen',
    });
    if (!ok) return;
    await api.post('admin_renew_epoch', {});
    toast('Die Geräte gleichen sich beim nächsten Kontakt vollständig ab.', { type: 'ok', ms: 4000 });
  });

  // ───── Anzeige ─────

  function showLast(at) {
    if (!lastEl) return;
    const old = !at || Date.now() - at > REMIND_DAYS * 86400000;
    lastEl.textContent = at ? `Letzte Gesamtsicherung: ${relTime(at)}.${old ? ' Zeit für eine neue.' : ''}` : 'Noch keine Gesamtsicherung heruntergeladen.';
    lastEl.classList.toggle('warn-text', old);
  }

  // ───── Automatische Sicherung auf dem Server (backend/autobackup.php) ─────

  let autoEl = null;
  let autoTimer = 0;

  const autoDay = (b) => new Date(b.at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const autoBlob = (b) => withProgress('Sicherung vom ' + autoDay(b), async (job) => {
    job.show('Wird vom Server geladen …');
    const blob = await api.blob('admin_auto_backup_file', { name: b.name });
    job.check();
    return blob;
  });

  const saveAuto = exclusive(async (b) => {
    const blob = await autoBlob(b);
    if (!blob) return;
    const packed = await pack([blob]);
    const ext = packed.type === 'application/gzip' ? '.json.gz' : '.json';
    if (await saveFile(packed, `notizen-sicherung-${dayOf(new Date(b.at))}${ext}`)) showLast((await api.post('admin_backup_done', {})).last_backup_at);
  });

  const restoreAuto = exclusive(async (b) => {
    const blob = await autoBlob(b);
    if (blob) await runRestore(blob);
  });

  // ───── Per Mail (backend/backupmail.php) ─────

  const pwInput = (autocomplete) => h('input', { className: 'input', type: 'password', autocomplete, maxLength: 200 });
  const field = (label, input, hint) => h('label', { className: 'field' }, h('span', { text: label }), input, hint ? h('span', { className: 'hint', text: hint }) : null);
  let mailInfo = null, mailFrom = '';

  /** Einrichten oder ändern. → true, wenn danach verschickt werden kann. */
  async function setupMail() {
    const old = mailInfo;
    const to = h('input', { className: 'input', type: 'email', autocomplete: 'email', maxLength: 200, value: old ? old.to : '' });
    const from = h('input', { className: 'input', type: 'email', autocomplete: 'off', maxLength: 200, value: old ? old.from : mailFrom });
    const pw = pwInput('new-password'), pw2 = pwInput('new-password');
    const weekly = h('input', { type: 'checkbox', checked: old ? old.weekly : true });
    const err = h('div', { className: 'error-text', role: 'alert' });
    const r = await dialog({
      title: 'Sicherung per Mail',
      body: h('div', {},
        field('Empfänger', to),
        field('Absender', from, 'Eine Adresse der eigenen Domain. Manche Hoster verlangen, dass es dafür ein Postfach gibt.'),
        field(old ? 'Neues Sicherungs-Passwort (leer = unverändert)' : 'Sicherungs-Passwort', pw, 'Mindestens 10 Zeichen. Damit wird der Anhang verschlüsselt. Gut aufheben: Ohne dieses Passwort lässt er sich nicht öffnen, auch nicht vom Server.'),
        field('Passwort wiederholen', pw2),
        h('label', { className: 'restore-user' }, weekly, h('span', { text: 'Jede wöchentliche Sicherung mailen' })),
        err),
      actions: [{ label: 'Abbrechen', value: null }, ...(old ? [{ label: 'Abschalten', value: 'off', danger: true }] : []), { label: 'Speichern', value: 'ok', primary: true }],
      onAction: async (v) => {
        err.textContent = '';
        try {
          if (v === 'off') { mailInfo = (await api.post('admin_backup_mail', { remove: true })).mail; return true; }
          if ((!old || pw.value) && [...pw.value].length < 10) throw new Error('Das Passwort muss mindestens 10 Zeichen haben.');
          if (pw.value !== pw2.value) throw new Error('Die beiden Passwörter sind verschieden.');
          const key = pw.value ? await makeKey(pw.value) : {};
          mailInfo = (await api.post('admin_backup_mail', { to: to.value.trim(), from: from.value.trim(), weekly: weekly.checked, ...key })).mail;
          return true;
        } catch (e) { err.textContent = msg(e); return false; }
      },
    });
    showAuto();
    return r === 'ok';
  }

  const changeMail = exclusive(setupMail);
  const mailNow = exclusive(async () => {
    if (!mailInfo && !(await setupMail())) return;
    await api.post('admin_backup_mail_now', {});
    showAuto();
  });

  function mailText(m) {
    if (!m) return 'Noch nicht eingerichtet.';
    const last = !m.last ? 'Noch nichts verschickt.'
      : `Zuletzt ${relTime(m.last.at)} verschickt${m.last.sent === 'file' ? ` (${formatBytes(m.last.bytes)})` : ', aber nur ein Hinweis: Die Sicherung ist zu groß für eine Mail, bitte hier herunterladen'}.`;
    return `An ${m.to}, ${m.weekly ? 'jede Woche und auf Knopfdruck' : 'nur auf Knopfdruck'}. ${last}`;
  }

  /** Liste holen; solange eine Sicherung läuft, alle 2 s neu (jede Abfrage bringt sie auch ein Stück weiter). */
  async function showAuto() {
    clearTimeout(autoTimer);
    const el = autoEl;
    let r;
    try { r = await api.get('admin_auto_backups'); } catch (e) { if (el) el.replaceChildren(h('p', { className: 'error-text', text: msg(e) })); return; }
    if (!el || !el.isConnected || el !== autoEl) return;
    mailInfo = r.mail;
    mailFrom = r.mail_from;
    const list = arr(r.backups);
    el.replaceChildren(
      r.error ? h('p', { className: 'error-text', text: 'Die letzte automatische Sicherung hat nicht geklappt: ' + r.error }) : '',
      r.running ? h('p', { className: 'hint', role: 'status', text: 'Eine Sicherung wird gerade erstellt …' }) : '',
      ...list.map((b) => h('div', { className: 'auto-row' },
        h('span', { className: 'auto-name', text: `${autoDay(b)} · ${formatBytes(b.bytes)}` }),
        h('button', { className: 'btn', type: 'button', text: 'Herunterladen', 'aria-label': `Sicherung vom ${autoDay(b)} herunterladen`, onclick: () => saveAuto(b) }),
        h('button', { className: 'btn', type: 'button', text: 'Einspielen …', 'aria-label': `Sicherung vom ${autoDay(b)} einspielen`, onclick: () => restoreAuto(b) }))),
      h('h3', { className: 'auto-title', text: 'Per Mail' }),
      h('p', { className: 'mail-state', text: mailText(r.mail) }),
      r.mail && r.mail.error ? h('p', { className: 'error-text', text: 'Der letzte Versand hat nicht geklappt: ' + r.mail.error }) : '',
      r.mailing ? h('p', { className: 'hint', role: 'status', text: 'Die Mail wird verschickt …' }) : '',
      h('div', { className: 'backup-actions' },
        h('button', { className: 'btn', type: 'button', text: 'Jetzt sichern und mailen', disabled: r.running || r.mailing, onclick: () => mailNow() }),
        h('button', { className: 'btn', type: 'button', text: r.mail ? 'Mailversand ändern …' : 'Mailversand einrichten …', onclick: () => changeMail() })));
    if (r.running || r.mailing) autoTimer = setTimeout(showAuto, 2000);
  }

  function panel() {
    const input = pickFile();
    autoEl = h('div', { className: 'auto-list' });
    setTimeout(showAuto, 0);
    lastEl = h('p', { className: 'backup-last', text: '' });
    return h('section', { className: 'notice backup', 'aria-label': 'Datensicherung' },
      lastEl,
      h('div', { className: 'backup-actions' },
        h('button', { className: 'btn', type: 'button', text: 'Gesamtsicherung herunterladen', onclick: () => downloadAll() }),
        h('button', { className: 'btn', type: 'button', text: 'Gesamtsicherung einspielen …', onclick: () => input.click() }),
        h('button', { className: 'btn ghost', type: 'button', text: 'Geräte neu abgleichen', onclick: () => renew() }),
        input),
      h('p', { className: 'hint', text: 'Enthält alle Konten mit Notizen, Bildern, Papierkorb, Freigaben und Korrekturen, aber keine Passwörter.' }),
      h('h3', { className: 'auto-title', text: 'Automatisch auf dem Server' }),
      autoEl,
      h('p', { className: 'hint', text: 'Jede Woche von allein, die letzten vier Stände bleiben. Sie liegen beim selben Hoster wie die Notizen. Lade deshalb ab und zu eine herunter und bewahre sie woanders auf, oder lass sie dir mailen. Kommt eine Mail nicht an, schau im Spam-Ordner nach.' }));
  }

  const downloadAll = exclusive(saveAll);
  return { panel, showLast, downloadUser: exclusive(saveUser) };
}
