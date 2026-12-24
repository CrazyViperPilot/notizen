// Hinweis „Neue Version verfügbar“ (ARCHITEKTUR 7.3). Übernimmt ein neuer Service Worker die offene App, laufen noch die alten
// Module; neu geladen wird nur auf Wunsch. Im Editor bleibt der Hinweis verborgen, bis die Notiz geschlossen ist.

import { h } from './ui/dom.js';

const CHECK_MS = 60 * 60000;

/** Ruft onUpdate einmal auf, wenn ein neuer Service Worker übernimmt; nicht beim allerersten Besuch (vorher gab es keinen). */
export function watchUpdate(sw, onUpdate) {
  let had = !!sw.controller;
  let told = false;
  sw.addEventListener('controllerchange', () => {
    if (had && !told) { told = true; onUpdate(); }
    had = true;
  });
}

/** Eine Home-Bildschirm-App bleibt oft tagelang offen: beim Zurückkehren (höchstens stündlich) nach einer neuen Version sehen. */
export function checkOnReturn(registration, doc = document) {
  let last = Date.now();
  doc.addEventListener('visibilitychange', () => {
    if (doc.hidden || Date.now() - last < CHECK_MS) return;
    last = Date.now();
    registration.update().catch(() => {});   // offline: beim nächsten Mal
  });
}

/** Leiste mit „Neu laden“ und „Später“. onReload: async, erst sichern, dann neu laden. */
export function updateBar(onReload) {
  const go = h('button', { type: 'button', className: 'btn primary', text: 'Neu laden', onclick: () => { go.disabled = true; onReload(); } });
  const bar = h('div', { className: 'nz-update', role: 'status' }, h('span', { text: 'Neue Version verfügbar' }), go,
    h('button', { type: 'button', className: 'btn ghost', text: 'Später', onclick: () => bar.remove() }));
  return bar;
}
