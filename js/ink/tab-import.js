// Gitarrentabs importieren: eingefügten Text (ASCII-Tabs oder jTab-Notation) in gewöhnliche Striche auf Tab-Papier
// umwandeln – genau so, als hätte man die Noten mit dem Gitarren-Panel getippt (placeTabKey, placeChord, titleStrokes).
//
// Unterstützte Eingaben (auch gemischt, Zeile für Zeile erkannt):
//   ASCII-Tab:  6 Zeilen hintereinander, hohe e-Saite oben, z. B.
//                 e|-----0---|      Zahlen = Bund, | = Taktstrich, h p / \ b ~ x = Zeichen,
//                 B|---1---1-|      Saitennamen vorne sind optional.
//               Eine Zeile mit Akkordnamen direkt darüber setzt die Namen über die passende Stelle.
//   jTab:       Zeichen durch Leerzeichen getrennt: $1…$6 bzw. $e $B $G $D $A $E wählt die Saite ($1 = hohe e),
//               danach Bundzahlen (je eine Spalte); $3.5.$2.7 = mehrere Noten in einer Spalte; X02210 oder
//               8.10.10.9.8.8 = ganzer Akkord (tiefe E zuerst) in einer Spalte; Am, G7, C:3 = Akkordname;
//               | und || = Taktstrich, / = Anschlag (Lücke).
//   Sonst:      die erste Textzeile vor dem ersten Tab = Titel des Blatts; weitere Textzeilen (z. B. „Strophe“)
//               stehen klein über dem nächsten System. Leerzeile = neues System.
//
// parseTabText(text) → {title, events}
//   events: {t: 'col', notes: [{string, value}], adv}  – eine Spalte (string 0 = hohe e … 5 = tiefe E); adv = Spalten
//           {t: 'bar'} · {t: 'gap'} · {t: 'chord', name} · {t: 'label', text} · {t: 'break'}
// layoutImport(events, page, {startStaff, color}) → [{strokes, texts}] – eine Liste von Seiten (erste = die angegebene Seite,
//   ab startStaff; weitere = neue Tab-Seiten gleicher Größe), jede mit fertigen Strichen und den Texteinträgen (texts.js) der Abschnitts- und Akkordnamen.
// firstFreeStaff(page, strokes) → erstes System, über und auf dem noch nichts steht (oder -1).

import { tabLayout, placeTabKey, placeChord, placeSection, STRING_NAMES, TAB } from './guitar.js';
import { textWidth } from './glyphs.js';
import { bbox } from './stroke.js';

const SYM = /^[xhpb\/\\~rs]$/i;
const CHORD_RE = /^[A-H](#|b)?(m|min|maj|dim|aug|sus|add|M|\+|°|ø)?[0-9]{0,2}(sus[24]?|add[0-9]{1,2}|maj[0-9]{0,2}|[b#][0-9]{1,2})*(\/[A-H](#|b)?)?(:[0-9]{1,2})?$/;

export const isChordName = (s) => CHORD_RE.test(s) && !/^b$/.test(s);

/** Zeile eines ASCII-Tabs? → {string|null, body} (body = Text ab dem ersten | oder -). */
function asciiLine(line) {
  const m = /^\s*([eBGDAEbgdah1-6])?\s*([|:]?)\s*([-|0-9xhpbrs\/\\~().*<>^=sSvV ]*)$/.exec(line);
  if (!m) return null;
  const body = m[3];
  const dashes = (body.match(/-/g) || []).length;
  if (dashes < 3 || dashes < body.replace(/\s/g, '').length * 0.3) return null;
  return { name: m[1] || null, offset: line.length - body.length, body };
}

/** Akkord-Zeile über einem ASCII-Tab: nur Akkordnamen (und Leerzeichen/Striche). → [{pos, name}] oder null. */
function chordLine(line) {
  const toks = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(line))) toks.push({ pos: m.index, name: m[0] });
  if (!toks.length) return null;
  const chords = toks.filter((t) => isChordName(t.name));
  if (chords.length !== toks.filter((t) => !/^[|\-/.]+$/.test(t.name)).length) return null;
  return chords.length ? chords.map((c) => ({ ...c, name: c.name.replace(/:\d+$/, '') })) : null;
}

/** Ein Block aus 6 ASCII-Tab-Zeilen → Ereignisse. */
function asciiBlock(lines, chords) {
  // Gemeinsamer Anfang: Zeichenposition ab dem Saitennamen; alle Zeilen auf gleiche Länge bringen
  const off = Math.min(...lines.map((l) => l.offset));
  const rows = lines.map((l) => ' '.repeat(l.offset - off) + l.body);
  const len = Math.max(...rows.map((r) => r.length));
  const at = (s, i) => (i < rows[s].length ? rows[s][i] : '-');
  const items = [];   // {pos, notes?, bar?}
  let i = 0;
  const chordAt = new Map((chords || []).map((c) => [Math.max(0, c.pos - off), c.name]));
  while (i < len) {
    const col = [0, 1, 2, 3, 4, 5].map((s) => at(s, i));
    if (col.every((c) => c === '|' || c === ':' || c === ' ')) {
      if (col.some((c) => c === '|')) items.push({ pos: i, bar: true });
      i++;
      continue;
    }
    const notes = [];
    let width = 1;
    for (let s = 0; s < 6; s++) {
      const c = at(s, i);
      if (/[0-9]/.test(c)) {
        let j = i;
        while (j < rows[s].length && /[0-9]/.test(rows[s][j]) && j - i < 2) j++;
        notes.push({ string: s, value: String(Number(rows[s].slice(i, j))) });
        width = Math.max(width, j - i);
      } else if (SYM.test(c)) {
        notes.push({ string: s, value: c.toLowerCase() === 'r' ? 'b' : c === 'X' ? 'x' : c.toLowerCase() === 's' ? '/' : c });
      }
    }
    if (notes.length) items.push({ pos: i, notes });
    i += width;
  }
  // Abstände: etwa 2 Zeichen je Spalte, mindestens 1, höchstens 3; Akkordnamen an der nächsten Spalte
  const events = [];
  let last = null;
  const pending = [...chordAt.entries()].sort((a, b) => a[0] - b[0]);
  for (const it of items) {
    while (pending.length && pending[0][0] <= it.pos + 1) events.push({ t: 'chord', name: pending.shift()[1] });
    if (it.bar) { events.push({ t: 'bar' }); last = it.pos; continue; }
    const adv = last === null ? 1 : Math.max(1, Math.min(3, Math.round((it.pos - last) / 2.5)));
    events.push({ t: 'col', notes: it.notes, adv });
    last = it.pos;
  }
  for (const [, name] of pending) events.push({ t: 'chord', name });
  return events;
}

/** Eine jTab-Zeile → Ereignisse (Saite bleibt über Zeilen hinweg gewählt: state.string). */
function jtabLine(line, state) {
  const events = [];
  const strNum = (tok) => {
    let m = /^\$([1-6])$/.exec(tok);
    if (m) return Number(m[1]) - 1;
    m = /^\$([EADGBe])$/.exec(tok);
    if (m) return 5 - 'EADGBe'.indexOf(m[1]);
    return null;
  };
  const split = (v) => v.split(/([hpb\/\\~])/i).filter(Boolean);   // 5h7 → 5, h, 7
  for (const tok of line.trim().split(/\s+/)) {
    if (!tok) continue;
    if (tok === '|' || tok === '||') { events.push({ t: 'bar' }); if (tok === '||') events.push({ t: 'bar' }); continue; }
    if (tok === '/') { events.push({ t: 'gap' }); continue; }
    if (tok.startsWith('$') && tok.includes('.')) {   // $3.5.$2.7 – eine Spalte
      const notes = [];
      for (const part of tok.split('.')) {
        const s = strNum(part);
        if (s !== null) state.string = s;
        else if (part && state.string !== null) notes.push({ string: state.string, value: part });
      }
      if (notes.length) events.push({ t: 'col', notes, adv: 1 });
      continue;
    }
    const s = strNum(tok);
    if (s !== null) { state.string = s; continue; }
    const full = /^[xX0-9]{6}$/.test(tok) ? tok.split('') : /^([xX]|[0-9]{1,2})(\.([xX]|[0-9]{1,2})){5}$/.test(tok) ? tok.split('.') : null;
    if (full) {   // tiefe E zuerst → Saite 5 … 0
      const notes = full.map((v, i) => ({ string: 5 - i, value: /x/i.test(v) ? 'x' : String(Number(v)) }));
      events.push({ t: 'col', notes, adv: 1 });
      continue;
    }
    if (isChordName(tok)) { events.push({ t: 'chord', name: tok.replace(/:\d+$/, '') }); continue; }
    if (state.string !== null && /^[0-9xXhpb\/\\~]+$/.test(tok)) {
      for (const v of split(tok)) events.push({ t: 'col', notes: [{ string: state.string, value: /^\d+$/.test(v) ? String(Number(v)) : v.toLowerCase() }], adv: 1 });
    }
  }
  return events;
}

const isJtabLine = (line) => /(^|\s)\$[1-6EADGBe]/.test(line)
  || /(^|\s)([xX0-9]{6}|([xX]|\d{1,2})(\.([xX]|\d{1,2})){5})(\s|$)/.test(line);

/** Text → {title, events}. */
export function parseTabText(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const events = [];
  let title = '';
  let seenTab = false;
  const jstate = { string: null };
  const brk = () => { if (events.length && events[events.length - 1].t !== 'break') events.push({ t: 'break' }); };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { brk(); continue; }
    // ASCII-Block: 6 Tab-Zeilen am Stück (optional eine Akkordzeile davor)
    const block = [];
    for (let j = i; j < lines.length && block.length < 6; j++) {
      const a = asciiLine(lines[j]);
      if (!a) break;
      block.push(a);
    }
    if (block.length === 6) {
      const prev = events[events.length - 1];
      let chords = null;
      if (prev && prev.t === 'pendingChords') chords = events.pop().chords;
      brk();
      events.push(...asciiBlock(block, chords));
      events.push({ t: 'break' });
      seenTab = true;
      i += 5;
      continue;
    }
    const cl = chordLine(line);
    if (cl) {
      // gehört zu einem folgenden ASCII-Block? Dann merken; sonst Akkordfolge (wie jTab)
      if (asciiLine(lines[i + 1] || '')) { events.push({ t: 'pendingChords', chords: cl.map((c) => ({ pos: c.pos, name: c.name })) }); continue; }
      events.push(...jtabLine(line, jstate));
      seenTab = true;
      continue;
    }
    if (isJtabLine(line)) {
      events.push(...jtabLine(line, jstate));
      seenTab = true;
      continue;
    }
    const t = line.trim().replace(/^[#\[{]+|[\]}]+$/g, '').replace(/^title:\s*/i, '').trim();
    if (!t) continue;
    if (!seenTab && !title) title = t.slice(0, 80);
    else { brk(); events.push({ t: 'label', text: t.slice(0, 60) }); }
  }
  const out = events.filter((e) => e.t !== 'pendingChords');
  while (out.length && out[out.length - 1].t === 'break') out.pop();
  while (out.length && out[0].t === 'break') out.shift();
  return { title, events: out };
}

/** Steht auf oder über System `staff` schon etwas? */
function staffUsed(L, staff, strokes) {
  const y0 = L.staves[staff] - (staff ? 150 : 110), y1 = L.staves[staff] + L.staffH + 20;
  return strokes.some((s) => { const b = bbox(s); return b[3] >= y0 && b[1] <= y1 && b[0] >= L.x1 - 10; });
}

/** Erstes System der Seite, auf und über dem noch nichts steht (-1 = Seite voll). */
export function firstFreeStaff(page, strokes = []) {
  const L = tabLayout(page.orient, page.size);
  for (let i = 0; i < L.staves.length; i++) {
    let free = true;
    for (let j = i; j < L.staves.length && free; j++) if (staffUsed(L, j, strokes)) free = false;
    if (free) return i;
  }
  return -1;
}

/**
 * Ereignisse auf Tab-Systeme verteilen. Rückgabe: [{strokes, texts}] je Seite (die erste ist `page` ab startStaff).
 * Ein Abschnitt (zwischen zwei 'break') beginnt auf einem neuen System; zu lange Abschnitte laufen ins nächste um.
 */
export function layoutImport(events, page, { startStaff = 0, color = 0 } = {}) {
  const tab = { paper: 'tab', orient: page.orient || 'p', size: page.size || 'a4' };
  const L = tabLayout(tab.orient, tab.size);
  const pages = [{ strokes: [], texts: [] }];
  let staff = Math.max(0, startStaff), col = 1, nameFree = 1, fresh = true, label = null;
  const out = () => pages[pages.length - 1].strokes;

  const put = (r) => { out().push(...r.strokes); pages[pages.length - 1].texts.push(r.text); };

  const newStaff = () => {
    staff++;
    if (staff >= L.staves.length) { pages.push({ strokes: [], texts: [] }); staff = 0; }
    col = 1; nameFree = 1; fresh = true;
  };
  const touch = () => {   // Etwas kommt auf das aktuelle System: ggf. Abschnittsbeschriftung darüber
    if (fresh && label) {
      put(placeSection(tab, staff, label, { color }));
      label = null;
    }
    fresh = false;
  };
  const ensure = (need) => { if (col + need - 1 > L.cols) newStaff(); };

  let pendingBreak = false;
  for (const e of events) {
    if (e.t === 'break') { pendingBreak = !fresh; continue; }
    if (pendingBreak) { newStaff(); pendingBreak = false; }
    if (e.t === 'label') {
      if (!fresh) newStaff();
      label = e.text;
      continue;
    }
    if (e.t === 'chord') {
      const span = Math.max(2, Math.ceil((textWidth(e.name, 50) + 60) / L.step));
      if (Math.max(col, nameFree) + span - 1 > L.cols + 1) newStaff();
      touch();
      const at = Math.max(col, nameFree);
      put(placeChord(tab, { kind: 'name', staff, col: at }, { name: e.name }, { mode: 'name', color }));
      nameFree = at + span;
      col = at;
      continue;
    }
    if (e.t === 'gap') { ensure(1); col += 1; continue; }
    if (e.t === 'bar') {
      if (col === 1 && fresh) continue;   // Taktstrich am Zeilenanfang: die Linien enden dort ohnehin
      ensure(1);
      touch();
      out().push(...placeTabKey(tab, { kind: 'tab', staff, string: 0, col }, { type: 'bar' }, { color }).strokes);
      col += 1;
      continue;
    }
    if (e.t === 'col') {
      if (!fresh || col > 1) col += Math.max(0, (e.adv || 1) - 1);
      ensure(1);
      touch();
      for (const n of e.notes) {
        if (n.string < 0 || n.string > 5) continue;
        const key = /^\d+$/.test(n.value) ? { type: 'fret', value: n.value } : { type: 'sym', value: n.value };
        out().push(...placeTabKey(tab, { kind: 'tab', staff, string: n.string, col }, key, { color }).strokes);
      }
      col += 1;
    }
  }
  return pages.filter((p, i) => i === 0 || p.strokes.length);
}

export { STRING_NAMES, TAB };
