// Statussymbol für den Abgleich (PRD 5). Zeigt model.syncStatus() und reagiert auf model.on('sync').
// Klick startet den Abgleich und zeigt den Status in Klartext.

import { dialog, h, toast } from './dom.js';

const REASONS = {
  quota: 'Der Speicherplatz ist voll.',
  page_too_large: 'Das Blatt ist zu groß. Bitte einen Teil auf ein neues Blatt verschieben.',
  missing_asset: 'Das Hintergrundbild fehlt auf dem Server.',
  orphan: 'Die Notiz zu diesem Blatt gibt es nicht mehr.',
};
const KIND = { folder: 'Ordner', note: 'Notiz', page: 'Blatt aus' };

/** Was der Server nicht angenommen hat und warum. Alles davon liegt weiter auf diesem Gerät. */
async function showRejected(model) {
  const items = await model.listRejected();
  if (!items.length) return false;
  const rows = [...new Set(items.map((i) => `${KIND[i.kind]} „${i.name || 'Ohne Titel'}“: ${REASONS[i.error] || 'Der Server hat die Änderung nicht angenommen.'}`))];
  const r = await dialog({
    title: 'Nicht hochgeladen',
    body: h('div', {},
      h('p', { text: 'Diese Änderungen liegen nur auf diesem Gerät. Sie gehen nicht verloren und werden immer wieder versucht.' }),
      rows.slice(0, 12).map((text) => h('p', { className: 'error-text', text })),
      rows.length > 12 ? h('p', { text: `… und ${rows.length - 12} weitere` }) : null,
      items.some((i) => i.error === 'quota') ? h('p', { className: 'muted', text: 'Platz schaffen: Papierkorb leeren oder das Speicherlimit vom Admin erhöhen lassen.' }) : null),
    actions: [{ label: 'Schließen', value: null }, { label: 'Erneut versuchen', value: 'ok', primary: true }],
  });
  if (r === 'ok') {
    await model.syncRetry();
    const s = model.syncStatus();
    if (s.state !== 'idle') { toast(viewOf(s).text, { ms: 3200 }); return true; }
    const left = (await model.listRejected()).length;
    toast(left ? `${plural(left)} weiterhin nicht hochgeladen.` : 'Jetzt ist alles hochgeladen.', { type: left ? 'error' : 'ok', ms: 3200 });
  }
  return true;
}

/** Anzeige-Zustand aus dem Sync-Status (state, pending, failed, error). */
function viewOf(s) {
  const pending = s.pending || 0;
  const failed = s.failed || 0;
  let v;
  switch (s.state) {
    case 'syncing':
      v = { cls: 'syncing', glyph: '⟳', title: 'Wird abgeglichen …', text: 'Abgleich läuft …', tone: '' };
      break;
    case 'offline':
      v = {
        cls: 'offline', label: `Offline · ${pending}`, title: `Offline – ${plural(pending)} warten auf Verbindung`,
        text: pending ? `${plural(pending)} warten auf Verbindung` : 'Offline. Keine Änderungen ausstehend.', tone: '',
      };
      break;
    case 'auth':
      v = {
        cls: 'auth', label: 'Anmelden nötig', title: 'Die Sitzung ist abgelaufen. Bitte neu anmelden.',
        text: 'Bitte neu anmelden, damit die Änderungen hochgeladen werden.', tone: 'error',
      };
      break;
    case 'error': {
      const msg = s.error || 'unbekannter Fehler';
      v = { cls: 'error', glyph: '⚠', title: s.error || 'Abgleich fehlgeschlagen', text: `Abgleich fehlgeschlagen: ${msg}`, tone: 'error' };
      break;
    }
    default:
      if (failed > 0) {
        const text = `${plural(failed)} nicht hochgeladen, antippen für Einzelheiten`;
        return { cls: 'pending', glyph: '!', title: text, text, tone: 'error', warn: true };
      }
      v = pending > 0
        ? { cls: 'pending', glyph: '…', title: `${plural(pending)} warten auf Abgleich`, text: `${plural(pending)} warten auf den Abgleich`, tone: '' }
        : { cls: 'ok', glyph: '✓', title: 'Alles gespeichert', text: 'Alles gespeichert.', tone: 'ok' };
  }
  if (failed > 0) {
    v.warn = true;
    v.title += `. ${plural(failed)} nicht hochgeladen, antippen für Einzelheiten`;
    v.text += ` ${plural(failed)} noch nicht hochgeladen (antippen für Einzelheiten).`;
  }
  return v;
}

function plural(n) {
  return n === 1 ? '1 Änderung' : `${n} Änderungen`;
}

/**
 * createStatusBadge(model) → {el, destroy()}. el ist ein Knopf (min. 44 px).
 * destroy() meldet den Listener am Modell wieder ab.
 */
export function createStatusBadge(model) {
  const btn = h('button', {
    type: 'button',
    className: 'nz-status',
    onclick: async () => {
      if (model.syncStatus().failed && await showRejected(model)) return;
      const v = viewOf(model.syncStatus());
      toast(v.text, { type: v.tone === 'error' ? 'error' : v.tone === 'ok' ? 'ok' : '', ms: 3200 });
      Promise.resolve(model.syncNow()).catch((e) => console.error(e));
    },
  });

  function render(s) {
    const v = viewOf(s);
    btn.className = `nz-status ${v.cls}${v.warn ? ' warn' : ''}`;
    btn.title = v.title;
    btn.setAttribute('aria-label', v.title);
    // replaceChildren() macht aus null den Text "null", daher nur echte Knoten übergeben.
    const parts = [];
    if (v.glyph) parts.push(h('span', { className: 'nz-status-glyph', text: v.glyph, 'aria-hidden': 'true' }));
    if (v.label) parts.push(h('span', { className: 'nz-status-label', text: v.label }));
    btn.replaceChildren(...parts);
  }

  const listener = (s) => render(s);
  model.on('sync', listener);
  render(model.syncStatus());

  return {
    el: btn,
    destroy() { model.off('sync', listener); },
  };
}
