// Ebenen-Panel im Editor (docs/ARCHITEKTUR.md 15): Liste der Ebenen der aktuellen Seite, oben = vorne.
// Antippen einer Ebene = darauf zeichnen; Auge = ein-/ausblenden; unten Neu, Duplizieren, Umbenennen, Entfernen und
// Reihenfolge. Das Panel zeigt nur an – Änderungen laufen über die Callbacks (editor.js → surface.layerAction).
//
// createLayersPanel(parent, {onSelect(index), onAction(action, index), onClose()}) →
//   {el, open(), close(), isOpen(), render(info | null, {loading}), destroy()}
// info wie surface.layerInfo(): {pageId, active, max, layers: [{id, name, hidden, count, active}]} (unten zuerst).

import { h } from './dom.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function eye(open) {
  const s = document.createElementNS(SVG_NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'tb-ico');
  s.setAttribute('aria-hidden', 'true');
  const paths = open
    ? ['M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z', 'M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 1 0 0-5.6z']
    : ['M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z', 'M4 20L20 4'];
  for (const d of paths) {
    const e = document.createElementNS(SVG_NS, 'path');
    e.setAttribute('d', d);
    e.setAttribute('fill', 'none');
    e.setAttribute('stroke', 'currentColor');
    e.setAttribute('stroke-width', '1.8');
    e.setAttribute('stroke-linecap', 'round');
    e.setAttribute('stroke-linejoin', 'round');
    s.append(e);
  }
  return s;
}

function strokesText(n) {
  return n === 0 ? 'leer' : n === 1 ? '1 Strich' : `${n} Striche`;
}

export function createLayersPanel(parent, { onSelect, onAction, onClose = () => {} }) {
  const list = h('div', { className: 'lp-list', role: 'listbox', 'aria-label': 'Ebenen dieser Seite' });
  const btn = (text, action, title) => h('button', {
    type: 'button', className: 'btn lp-act', text, title: title || text, dataset: { action },
    onclick: () => onAction(action, info ? info.active : 0),
  });
  const addBtn = btn('+ Neu', 'add', 'Neue leere Ebene über der aktiven');
  const dupBtn = btn('Duplizieren', 'duplicate', 'Aktive Ebene mit ihrem Inhalt kopieren');
  const renBtn = btn('Umbenennen', 'rename');
  const delBtn = btn('Entfernen', 'remove', 'Aktive Ebene mit ihrem Inhalt entfernen');
  delBtn.classList.add('lp-del');
  const upBtn = btn('↑', 'up', 'Aktive Ebene nach vorne');
  const downBtn = btn('↓', 'down', 'Aktive Ebene nach hinten');
  upBtn.setAttribute('aria-label', 'Aktive Ebene nach vorne');
  downBtn.setAttribute('aria-label', 'Aktive Ebene nach hinten');
  const note = h('p', { className: 'lp-note', hidden: true });
  const el = h('div', { className: 'lp', role: 'dialog', 'aria-label': 'Ebenen', hidden: true },
    h('div', { className: 'lp-head' },
      h('span', { className: 'lp-title', text: 'Ebenen' }),
      h('button', { type: 'button', className: 'btn lp-close', text: '✕', title: 'Schließen', 'aria-label': 'Ebenen schließen', onclick: () => onClose() })),
    list,
    note,
    h('div', { className: 'lp-actions' }, addBtn, dupBtn, renBtn, delBtn, upBtn, downBtn));
  parent.append(el);

  let info = null;

  function render(next, { loading = false } = {}) {
    info = loading ? null : next;
    list.replaceChildren();
    note.hidden = !loading && !!info;
    note.textContent = loading ? 'Die Seite wird noch geladen.' : 'Keine Seite.';
    for (const b of [addBtn, dupBtn, renBtn, delBtn, upBtn, downBtn]) b.disabled = !info;
    if (!info) return;
    const L = info.layers;
    // oben in der Liste = vorne (zuletzt gezeichnet)
    for (let i = L.length - 1; i >= 0; i--) {
      const l = L[i];
      const row = h('div', { className: 'lp-row' + (l.active ? ' active' : '') + (l.hidden ? ' off' : '') },
        h('button', {
          type: 'button', className: 'lp-eye', 'aria-pressed': l.hidden ? 'false' : 'true',
          title: l.hidden ? 'Einblenden' : 'Ausblenden', 'aria-label': `${l.name} ${l.hidden ? 'einblenden' : 'ausblenden'}`,
          onclick: () => onAction('toggle', i),
        }, eye(!l.hidden)),
        h('button', {
          type: 'button', className: 'lp-name', role: 'option', 'aria-selected': l.active ? 'true' : 'false',
          title: 'Auf dieser Ebene zeichnen', onclick: () => onSelect(i),
        },
        h('span', { className: 'lp-label', text: l.name }),
        h('span', { className: 'lp-count', text: (l.hidden ? 'ausgeblendet · ' : '') + strokesText(l.count) })));
      list.append(row);
    }
    const a = info.active;
    addBtn.disabled = L.length >= info.max;
    dupBtn.disabled = L.length >= info.max;
    delBtn.disabled = L.length <= 1;
    upBtn.disabled = a >= L.length - 1;
    downBtn.disabled = a <= 0;
  }

  return {
    el,
    open() { el.hidden = false; },
    close() { el.hidden = true; },
    isOpen() { return !el.hidden; },
    render,
    destroy() { el.remove(); },
  };
}
