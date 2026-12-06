// Schriftliches Rechnen (Werkzeug „Rechnen“, Klasse 5 und 6): eine getippte Aufgabe einlesen und den Lösungsweg
// Schritt für Schritt als Kästchen-Raster aufbauen. Rein rechnerisch, ohne DOM – getestet in test/js/rechnen.test.mjs.
//
//   parseTask('345 + 278')        → {op, nums:[{i,f}], text} | {error}
//   solve(task, {divMode})         → {items, lines, steps, rows, cols, result, answer, rest}
//       items: {r, c, t, step, small?, edge?}  ein Zeichen im Kästchen (r Zeile, c Spalte); small = kleiner Übertrag,
//              edge = Komma auf der rechten Kante des Kästchens
//       lines: {r, c0, c1, step}               Strich unter Zeile r von Spalte c0 bis c1
//       steps: Texte; Schritt 0 ist die Aufgabe selbst, jedes item/line gehört zu genau einem Schritt
//   layoutStrokes(sol, {x0, y0, cell, from, upto, colorOf}) → Striche (Druckschrift aus glyphs.js)
//   randomTask(op, level)          → Aufgabe als Text
//
// Verfahren wie in deutschen Schulbüchern: Addition mit Übertrag, Subtraktion im Ergänzungsverfahren mit Übertrag,
// Multiplikation zeilenweise mit der ersten Ziffer des zweiten Faktors beginnend, Division mit Herunterholen;
// Kommazahlen: Komma unter Komma, beim Malnehmen Kommastellen zählen, beim Teilen das Komma im Teiler wegschieben.

import { strokeId } from './codec.js';
import { textPolylines } from './glyphs.js';

export const OPS = ['+', '−', '·', ':'];
export const OP_NAMES = { '+': 'Addition', '−': 'Subtraktion', '·': 'Multiplikation', ':': 'Division' };
export const LIMITS = { int: 9, frac: 4, mulDigits: 12, divisor: 4, addends: 5, divDec: 4 };

const PLACE = ['Einer', 'Zehner', 'Hunderter', 'Tausender', 'Zehntausender', 'Hunderttausender', 'Millionen',
  'Zehnmillionen', 'Hundertmillionen', 'Milliarden', 'Zehnmilliarden', 'Hundertmilliarden'];
const FRAC = ['Zehntel', 'Hundertstel', 'Tausendstel', 'Zehntausendstel', 'Hunderttausendstel', 'Millionstel'];
const DAT = { Einer: 'Einern', Zehner: 'Zehnern', Hunderter: 'Hundertern', Tausender: 'Tausendern' };

export function placeName(p) {
  return p >= 0 ? PLACE[p] || `${p + 1}. Stelle` : FRAC[-p - 1] || `${-p}. Nachkommastelle`;
}
/** „zu den Zehnern“ */
const toPlace = (p) => { const n = placeName(p); return 'zu den ' + (DAT[n] || (/(er)$/.test(n) ? n + 'n' : n)); };

// ───── Zahlen ─────

/** '0012,50' → {i:'12', f:'50'} */
function num(str) {
  const [a, b = ''] = str.split(',');
  return { i: a.replace(/^0+(?=\d)/, '') || '0', f: b };
}
export const fmtNum = (n) => n.i + (n.f ? ',' + n.f : '');
const big = (n, F) => BigInt(n.i + n.f.padEnd(F, '0'));
/** BigInt mit F Nachkommastellen → '12,50' */
function fmtBig(v, F) {
  const s = v.toString().padStart(F + 1, '0');
  return F ? s.slice(0, -F) + ',' + s.slice(-F) : s;
}
/** Nullen am Ende nach dem Komma weg: '12,50' → '12,5', '3,0' → '3' */
export function trimZeros(s) { return s.includes(',') ? s.replace(/0+$/, '').replace(/,$/, '') : s; }

/** Ziffer der Stelle p (0 Einer, 1 Zehner, −1 Zehntel …) oder null, wenn die Zahl dort keine Ziffer hat. */
function digitAt(n, p) {
  if (p >= 0) return p < n.i.length ? +n.i[n.i.length - 1 - p] : null;
  return -p <= n.f.length ? +n.f[-p - 1] : null;
}

// ───── Einlesen ─────

/** Getippte Aufgabe → {op, nums, text} oder {error}. Erlaubt: × x * für ·, ÷ / für :, - für −, Punkt als Komma. */
export function parseTask(src) {
  let s = String(src || '').replace(/\s+/g, '').replace(/=+$/, '');
  s = s.replace(/[×xX*]/g, '·').replace(/[÷/]/g, ':').replace(/[-–—]/g, '−').replace(/\./g, ',');
  if (!s) return { error: 'Tippe eine Aufgabe ein, z. B. 345 + 278.' };
  const m = /^(\d*,?\d+)((?:[+−·:]\d*,?\d+)+)$/.exec(s);
  if (!m || /^\d*,$|,\d*,/.test(s)) return { error: 'Das verstehe ich nicht. Beispiel: 4 518 − 1 739 oder 12,5 · 3.' };
  const opsUsed = [...new Set(s.match(/[+−·:]/g))];
  if (opsUsed.length > 1) return { error: 'Bitte nur eine Rechenart je Aufgabe (nur +, nur −, nur · oder nur :).' };
  const op = opsUsed[0];
  const nums = s.split(/[+−·:]/).map(num);
  if (op === '+' && nums.length > LIMITS.addends) return { error: `Höchstens ${LIMITS.addends} Zahlen auf einmal.` };
  if (op !== '+' && nums.length !== 2) return { error: `Bei ${OP_NAMES[op]} bitte genau zwei Zahlen.` };
  for (const n of nums) {
    if (n.i.length > LIMITS.int) return { error: `Zahlen bitte mit höchstens ${LIMITS.int} Stellen vor dem Komma.` };
    if (n.f.length > LIMITS.frac) return { error: `Höchstens ${LIMITS.frac} Stellen nach dem Komma.` };
  }
  const [a, b] = nums;
  if (op === '−') {
    const F = Math.max(a.f.length, b.f.length);
    if (big(a, F) < big(b, F)) return { error: 'Die zweite Zahl ist größer – das Ergebnis wäre negativ. Tausche die Zahlen.' };
  }
  if (op === '·') {
    const len = (n) => (n.i + n.f).replace(/^0+/, '').length;
    if (len(a) + len(b) > LIMITS.mulDigits) return { error: 'Die Zahlen sind zu lang für eine Aufgabe auf dem Blatt.' };
  }
  if (op === ':') {
    const dv = (b.i + b.f).replace(/^0+/, '');
    if (!dv) return { error: 'Durch 0 kann man nicht teilen.' };
    if (dv.length > LIMITS.divisor) return { error: `Der Teiler darf höchstens ${LIMITS.divisor} Ziffern haben.` };
  }
  return { op, nums, text: nums.map(fmtNum).join(` ${op} `) };
}

// ───── Lösungsweg ─────

function builder() {
  const items = [], lines = [], steps = [];
  let st = 0;
  return {
    items, lines, steps,
    step(text) { steps.push(text); st = steps.length - 1; },
    /** letzten Schritt ergänzen */
    more(text) { steps[st] += ' ' + text; },
    put(r, c, t, o = {}) { items.push({ r, c, t: String(t), step: st, ...o }); },
    /** Ziffernfolge rechtsbündig: letzte Ziffer in Spalte c */
    putR(r, c, s, o = {}) { const str = String(s); for (let k = 0; k < str.length; k++) items.push({ r, c: c - str.length + 1 + k, t: str[k], step: st, ...o }); },
    line(r, c0, c1) { lines.push({ r, c0, c1, step: st }); },
  };
}

/** Spalten auf 0 schieben, Größe bestimmen. */
function finish(b, extra) {
  let c0 = Infinity, c1 = -Infinity, r1 = 0;
  for (const it of b.items) { c0 = Math.min(c0, it.c); c1 = Math.max(c1, it.c); r1 = Math.max(r1, it.r); }
  for (const l of b.lines) { c0 = Math.min(c0, l.c0); c1 = Math.max(c1, l.c1); r1 = Math.max(r1, l.r); }
  if (!Number.isFinite(c0)) c0 = c1 = 0;
  for (const it of b.items) it.c -= c0;
  for (const l of b.lines) { l.c0 -= c0; l.c1 -= c0; }
  return { items: b.items, lines: b.lines, steps: b.steps, rows: r1 + 1, cols: c1 - c0 + 1, ...extra };
}

/** Ziffern einer Zahl mit Komma auf der Kante in Zeile r schreiben; Einer in Spalte cE. */
function putNumber(b, r, cE, n) {
  b.putR(r, cE, n.i);
  for (let k = 0; k < n.f.length; k++) b.put(r, cE + 1 + k, n.f[k]);
  if (n.f) b.put(r, cE, ',', { edge: true });
}

function solveAdd(nums) {
  const b = builder();
  const F = Math.max(...nums.map((n) => n.f.length));
  const I = Math.max(...nums.map((n) => n.i.length));
  const col = (p) => (p >= 0 ? I - p : I - p);   // Einer in Spalte I, Zehntel I+1 …
  const n = nums.length, carryRow = n, resRow = n + 1;
  b.step(`Schreibe die Zahlen stellengerecht untereinander: Einer unter Einer${F ? ', Komma unter Komma' : ''}.`);
  nums.forEach((x, k) => { putNumber(b, k, I, x); if (k) b.put(k, col(I), '+'); });
  b.line(carryRow, col(I), col(-F));
  if (F && nums.some((x) => x.f.length < F)) {
    b.step('Fülle die fehlenden Stellen nach dem Komma mit Nullen auf. So haben alle Zahlen gleich viele Nachkommastellen.');
    nums.forEach((x, k) => { for (let q = x.f.length; q < F; q++) b.put(k, col(-q - 1), '0'); });
  }
  const pad = nums.map((x) => ({ i: x.i, f: x.f.padEnd(F, '0') }));
  let carry = 0;
  const top = I - 1;
  for (let p = -F; p <= top; p++) {
    const ds = pad.map((x) => digitAt(x, p)).filter((d) => d !== null);
    const sum = ds.reduce((s, d) => s + d, 0) + carry;
    const terms = ds.join(' + ') + (carry ? ` + ${carry} (Übertrag)` : '');
    let t = ds.length + (carry ? 1 : 0) > 1 ? `${placeName(p)}: ${terms} = ${sum}.` : `${placeName(p)}: Hier steht nur die ${sum}.`;
    if (p === top && sum >= 10) {
      t += ` Vorne kommt keine Stelle mehr – schreibe ${sum} ganz hin.`;
      b.step(t);
      b.putR(resRow, col(p), sum);
    } else if (sum >= 10) {
      t += ` Schreibe ${sum % 10} und schreibe den Übertrag ${Math.floor(sum / 10)} klein ${toPlace(p + 1)}.`;
      b.step(t);
      b.put(resRow, col(p), sum % 10);
      b.put(carryRow, col(p + 1), Math.floor(sum / 10), { small: true });
    } else {
      b.step(t + ` Schreibe ${sum}.`);
      b.put(resRow, col(p), sum);
    }
    carry = Math.floor(sum / 10);
    if (p === -1) {
      b.step('Setze im Ergebnis das Komma – genau unter die anderen Kommas.');
      b.put(resRow, I, ',', { edge: true });
    }
  }
  const total = pad.reduce((s, x) => s + big(x, F), 0n);
  const result = fmtBig(total, F);
  const answer = trimZeros(result);
  b.more(`Fertig: ${nums.map(fmtNum).join(' + ')} = ${answer}`);
  return finish(b, { result, answer });
}

function solveSub([a, s]) {
  const b = builder();
  const F = Math.max(a.f.length, s.f.length);
  const I = a.i.length;
  const col = (p) => I - p;
  const carryRow = 2, resRow = 3;
  b.step(`Schreibe die Zahlen stellengerecht untereinander: Einer unter Einer${F ? ', Komma unter Komma' : ''}. Die größere Zahl steht oben.`);
  putNumber(b, 0, I, a);
  putNumber(b, 1, I, s);
  b.put(1, col(Math.max(I, s.i.length)), '−');
  b.line(carryRow, col(Math.max(I, s.i.length)), col(-F));
  if (F && (a.f.length < F || s.f.length < F)) {
    b.step('Fülle die fehlenden Stellen nach dem Komma mit Nullen auf.');
    [a, s].forEach((x, k) => { for (let q = x.f.length; q < F; q++) b.put(k, col(-q - 1), '0'); });
  }
  const pa = { i: a.i, f: a.f.padEnd(F, '0') }, ps = { i: s.i, f: s.f.padEnd(F, '0') };
  const diff = big(pa, F) - big(ps, F);
  const result = fmtBig(diff, F);
  // Stelle p der Differenz ist führende Null, wenn sie und alle höheren 0 sind (Einer werden immer geschrieben)
  const digs = result.replace(',', '');
  const firstNZ = digs.search(/[1-9]/);
  const lastIntIdx = result.split(',')[0].length - 1;   // Index der Einer in digs
  const leading = (p) => p > 0 && (firstNZ < 0 || lastIntIdx - p < firstNZ);
  let borrow = 0;
  for (let p = -F; p <= I - 1; p++) {
    const ad = digitAt(pa, p), sdRaw = digitAt(ps, p);
    const sd = sdRaw ?? 0;
    const low = sd + borrow;
    const nb = low > ad ? 1 : 0;
    const topV = ad + 10 * nb;
    const r = topV - low;
    let t;
    if (sdRaw === null && !borrow) t = `${placeName(p)}: Unten steht nichts – die ${ad} bleibt ${ad}.`;
    else {
      t = `${placeName(p)}: ${borrow ? `${sd} + 1 (Übertrag) = ${low}` : `unten ${sd}`}. `;
      t += nb ? `${low} + ? = ${ad} geht nicht, also bis ${topV}: ${low} + ${r} = ${topV} (${topV} − ${low} = ${r}).`
        : `${low} + ? = ${ad} → ${r} (${ad} − ${low} = ${r}).`;
    }
    if (leading(p)) t += ' Eine 0 ganz vorne schreibt man nicht hin.';
    else if (nb) t += ` Schreibe ${r} und den Übertrag 1 klein ${toPlace(p + 1)} – unten in die Übertragszeile.`;
    else t += ` Schreibe ${r}.`;
    b.step(t);
    if (!leading(p)) b.put(resRow, col(p), r);
    if (nb) b.put(carryRow, col(p + 1), 1, { small: true });
    borrow = nb;
    if (p === -1) {
      b.step('Setze im Ergebnis das Komma – genau unter die anderen Kommas.');
      b.put(resRow, I, ',', { edge: true });
    }
  }
  const answer = trimZeros(result);
  b.more(`Fertig: ${fmtNum(a)} − ${fmtNum(s)} = ${answer}`);
  return finish(b, { result, answer });
}

function solveMul([a, m]) {
  const b = builder();
  const k = a.f.length + m.f.length;
  const aDigs = a.i + a.f, mDigs = m.i + m.f;
  const A = aDigs.replace(/^0+(?=\d)/, '');
  const Aval = BigInt(A);
  // Zeile 0: a · m
  putNumber(b, 0, a.i.length - 1, a);
  const dotCol = aDigs.length;
  b.put(0, dotCol, '·');
  const mStart = dotCol + 1;
  putNumber(b, 0, mStart + m.i.length - 1, m);
  b.line(0, 0, mStart + mDigs.length - 1);
  let first = mDigs.search(/[1-9]/);
  if (first < 0) first = mDigs.length - 1;
  const used = [];
  for (let j = first; j < mDigs.length; j++) used.push({ d: +mDigs[j], c: mStart + j });
  const cLast = used[used.length - 1].c;
  b.steps[0] = `Schreibe die Aufgabe hin.${k ? ' Rechne zuerst ohne Komma – die Kommas kommen am Schluss.' : ''} Nimm ${A} nacheinander mal jede Ziffer von ${trimLead(mDigs)}, links angefangen. Jedes Teilergebnis endet genau unter seiner Ziffer.`;
  const partials = [];
  used.forEach(({ d, c }, j) => {
    const row = j + 1;
    const P = Aval * BigInt(d);
    partials.push({ s: P.toString(), c });
    if (d === 0) { b.step(`${A} · 0 = 0. Schreibe 0 unter die 0.`); b.put(row, c, '0'); return; }
    if (d === 1) { b.step(`${A} · 1 = ${A}. Mal 1 ändert nichts: schreibe ${A} ab, die letzte Ziffer unter die 1.`); b.putR(row, c, A); return; }
    let carry = 0;
    for (let q = A.length - 1, pos = 0; q >= 0; q--, pos++) {
      const ad = +A[q];
      const prod = d * ad + carry;
      let t = pos === 0 ? `Rechne ${A} · ${d}, hinten angefangen. ` : '';
      t += `${d} · ${ad} = ${d * ad}` + (carry ? `, plus ${carry} gemerkt = ${prod}.` : '.');
      if (q === 0) { t += ` Das ist die letzte Ziffer: schreibe ${prod}.`; b.step(t); b.putR(row, c - pos, prod); }
      else {
        t += ` Schreibe ${prod % 10}` + (prod >= 10 ? ` und merke ${Math.floor(prod / 10)}.` : '.');
        b.step(t);
        b.put(row, c - pos, prod % 10);
      }
      carry = Math.floor(prod / 10);
    }
  });
  const total = Aval * BigInt(trimLead(mDigs));
  let resRow = used.length;
  if (used.length > 1) {
    const carryRow = used.length + 1;
    resRow = used.length + 2;
    const totalS = total.toString(), L = totalS.length;
    const minC = Math.min(cLast - L + 1, ...partials.map((x) => x.c - x.s.length + 1));
    b.line(carryRow, minC, cLast);
    b.lines[b.lines.length - 1].step = b.steps.length;   // gehört zum ersten Additionsschritt
    let carry = 0;
    for (let p = 0; p < L; p++) {
      const ds = [];
      for (const x of partials) {
        const q = x.s.length - 1 - (p - (cLast - x.c));
        if (p >= cLast - x.c && q >= 0) ds.push(+x.s[q]);
      }
      const sum = ds.reduce((s, d) => s + d, 0) + carry;
      let t = p === 0 ? 'Zieh einen Strich und addiere die Teilergebnisse, hinten angefangen. ' : '';
      if (!ds.length) t += `Hier steht nur der Übertrag ${carry}.`;
      else t += ds.length + (carry ? 1 : 0) > 1 ? `${ds.join(' + ')}${carry ? ` + ${carry} (Übertrag)` : ''} = ${sum}.` : `Hier steht nur die ${sum}.`;
      if (sum >= 10) {
        b.step(t + ` Schreibe ${sum % 10}, Übertrag ${Math.floor(sum / 10)}.`);
        b.put(resRow, cLast - p, sum % 10);
        b.put(carryRow, cLast - p - 1, Math.floor(sum / 10), { small: true });
      } else {
        b.step(t + ` Schreibe ${sum}.`);
        b.put(resRow, cLast - p, sum);
      }
      carry = Math.floor(sum / 10);
    }
  }
  let result = total.toString();
  if (k) {
    result = fmtBig(total, k);
    const row = resRow + 1;
    const digs = result.replace(',', '');
    b.step(`Jetzt die Kommas: ${fmtNum(a)} hat ${a.f.length}, ${fmtNum(m)} hat ${m.f.length} Stelle${m.f.length === 1 ? '' : 'n'} nach dem Komma. `
      + `Zusammen ${k} – also bekommt das Ergebnis ${k} Stelle${k === 1 ? '' : 'n'} nach dem Komma (von hinten abzählen).`
      + (total.toString().length <= k ? ' Fehlende Stellen vorne mit 0 auffüllen.' : ''));
    b.putR(row, cLast, digs);
    b.put(row, cLast - k, ',', { edge: true });
    b.put(row, cLast - digs.length, '=');
  }
  const answer = trimZeros(result);
  b.more(`Fertig: ${fmtNum(a)} · ${fmtNum(m)} = ${answer}` + (answer !== result ? ` (Nullen am Ende nach dem Komma darf man weglassen).` : ''));
  return finish(b, { result, answer });
}

function trimLead(s) { return s.replace(/^0+(?=\d)/, ''); }

function solveDiv([D, d], { divMode = 'rest' } = {}) {
  const b = builder();
  const fd = d.f.length;
  const nInt = trimLead(D.i + D.f.slice(0, fd).padEnd(fd, '0'));
  const nFrac = D.f.slice(fd);
  const dS = trimLead(d.i + d.f);
  const dv = BigInt(dS);
  const Dn = { i: nInt, f: nFrac };
  const digs = nInt + nFrac, nI = nInt.length;
  const rest = divMode === 'rest' && !D.f && !d.f;   // Rest nur bei ganzen Zahlen
  const decLimit = Math.max(LIMITS.divDec, nFrac.length + 2);
  // Aufgabenzeile: Ziffern ab Spalte 1 (Spalte 0 für das Minus)
  const taskRow = (r, n, ds, withEq) => {
    putNumber(b, r, n.i.length, n);
    let c = 1 + n.i.length + n.f.length;
    b.put(r, c++, ':');
    putNumber(b, r, c + ds.i.length - 1, ds);
    c += ds.i.length + ds.f.length;
    if (withEq) b.put(r, c++, '=');
    return c;
  };
  let tr = 0, qc;
  b.step(rest ? 'Schreibe die Aufgabe hin. Wir teilen von vorne nach hinten, Ziffer für Ziffer.'
    : 'Schreibe die Aufgabe hin. Wir teilen von vorne nach hinten; geht es nicht auf, rechnen wir mit Komma weiter.');
  if (fd) {
    taskRow(0, D, d, false);
    tr = 1;
    b.step(`Der Teiler ${fmtNum(d)} hat ein Komma. Verschiebe bei beiden Zahlen das Komma um ${fd} Stelle${fd === 1 ? '' : 'n'} nach rechts `
      + `(beide mal ${10 ** fd}) – das Ergebnis bleibt gleich: ${fmtNum(Dn)} : ${dS}.`);
    qc = taskRow(1, Dn, { i: dS, f: '' }, true);
  } else qc = taskRow(0, D, d, true);
  const dcol = (i) => 1 + i;      // Spalte der Dividenden-Ziffer i
  let q = '', qDec = 0, commaDone = false;
  // erste Teilzahl
  let k = 1;
  while (k < nI && BigInt(digs.slice(0, k)) < dv) k++;
  let cur = BigInt(digs.slice(0, k));
  let i = k, curRow = tr, curEnd = dcol(k - 1);
  if (k > 1) b.step(`${digs.slice(0, k - 1)} ist kleiner als ${dS} – nimm so viele Ziffern von vorne, bis es reicht: ${cur}.`);
  else b.step(`Fang vorne an mit ${cur}.`);
  for (let guard = 0; guard < 200; guard++) {
    const qd = cur / dv;
    const prod = qd * dv;
    if (qd === 0n) b.more(`${dS} passt in ${cur} 0-mal. Schreibe 0 ins Ergebnis.`);
    else {
      b.more(`Wie oft passt ${dS} in ${cur}? ${qd}-mal, denn ${qd} · ${dS} = ${prod}`
        + (qd < 9n ? ` und ${qd + 1n} · ${dS} = ${prod + dv} wäre zu viel.` : '.') + ` Schreibe ${qd} ins Ergebnis.`);
    }
    b.put(tr, qc++, qd);
    q += qd;
    if (commaDone) qDec++;
    if (qd > 0n) {
      const ps = prod.toString();
      b.step(`Rechne ${qd} · ${dS} = ${ps} und schreibe es unter die ${cur}, mit Minus davor.`);
      b.putR(curRow + 1, curEnd, ps);
      b.put(curRow + 1, curEnd - ps.length, '−');
      b.line(curRow + 1, Math.min(curEnd - ps.length, curEnd - cur.toString().length + 1), curEnd);
      cur -= prod;
      b.step(`Ziehe ab: ${cur + prod} − ${ps} = ${cur}.`);
      curRow += 2;
      b.putR(curRow, curEnd, cur);
    }
    const more = i < digs.length;
    const zero = !more && !rest && cur !== 0n && qDec < decLimit;
    if (!more && !zero) break;
    const nd = more ? digs[i] : '0';
    let t = '';
    if (i === nI && !commaDone) {
      commaDone = true;
      b.step(more ? `Jetzt kommt die erste Ziffer nach dem Komma. Setze im Ergebnis ein Komma.`
        : `Keine Ziffer mehr übrig, aber es bleibt ${cur}. Wir rechnen mit Komma weiter: setze im Ergebnis ein Komma.`);
      b.put(tr, qc - 1, ',', { edge: true });
      q += ',';
      t = b.steps.pop() + ' ';
    }
    if (curRow === tr && more) {
      b.step(t + `${cur} reicht nicht – nimm die nächste Ziffer ${nd} dazu: ${cur * 10n + BigInt(nd)}.`);
    } else if (curRow === tr) {
      b.step(t + `Hänge eine 0 an und schreibe die Zahl darunter: ${cur * 10n}.`);
      curRow++;
      b.putR(curRow, curEnd + 1, (cur * 10n).toString());
    } else {
      b.step(t + (more ? `Hole die nächste Ziffer ${nd} herunter: ${cur * 10n + BigInt(nd)}.`
        : `Keine Ziffer mehr da – hole eine 0 herunter: ${cur * 10n}.`));
      b.put(curRow, curEnd + 1, nd);
    }
    cur = cur * 10n + BigInt(nd);
    curEnd++;
    i++;
  }
  let remainder = null;
  if (rest) {
    remainder = cur.toString();
    if (cur > 0n) {
      b.step(`Es gibt keine Ziffer mehr zum Herunterholen. Übrig bleibt ${cur} – das ist der Rest.`);
      b.put(tr, ++qc, 'R');
      b.putR(tr, qc + remainder.length, remainder);
    } else b.step('Es gibt keine Ziffer mehr und es bleibt 0 übrig – die Rechnung geht ohne Rest auf.');
  } else if (cur !== 0n) {
    b.step(`Die Rechnung geht nicht auf – wir hören nach ${qDec} Stellen nach dem Komma auf. Die Punkte heißen: es ginge immer weiter.`);
    b.put(tr, qc, '…');
  } else if (b.steps[b.steps.length - 1].indexOf('Ziehe ab') === 0) b.more('Es bleibt 0 – die Rechnung geht auf.');
  const result = q.replace(/^0+(?=\d)/, '');
  const answer = trimZeros(result) + (!rest && cur !== 0n ? '…' : '');
  b.more(`Fertig: ${fmtNum(D)} : ${fmtNum(d)} = ${answer}${remainder && remainder !== '0' ? ' Rest ' + remainder : ''}`);
  return finish(b, { result, answer, rest: remainder, exact: cur === 0n });
}

/** Lösungsweg zur eingelesenen Aufgabe. divMode 'rest' (ganze Zahlen mit Rest) oder 'komma' (mit Komma weiterrechnen). */
export function solve(task, opts = {}) {
  if (!task || task.error) return null;
  if (task.op === '+') return solveAdd(task.nums);
  if (task.op === '−') return solveSub(task.nums);
  if (task.op === '·') return solveMul(task.nums);
  return solveDiv(task.nums, opts);
}

// ───── Striche ─────

const INK = 128;
function stroke(poly, color, width = 1) {
  const pts = new Int32Array((poly.length / 2) * 3);
  for (let i = 0, j = 0; i < poly.length; i += 2, j += 3) {
    pts[j] = Math.round(poly[i]); pts[j + 1] = Math.round(poly[i + 1]); pts[j + 2] = INK;
  }
  return { id: strokeId(), type: 'p', color, width, pts };
}

/**
 * Striche des Lösungswegs: Kästchen (cell, Seiteneinheiten) ab (x0, y0) = linke obere Ecke von Zeile 0, Spalte 0.
 * Nur Schritte from…upto; colorOf(step) → Farbe.
 */
export function layoutStrokes(sol, { x0 = 0, y0 = 0, cell = 50, from = 0, upto = Infinity, colorOf = () => 0 } = {}) {
  const out = [];
  const cap = Math.round(cell * 0.6), small = Math.round(cell * 0.36);
  for (const it of sol.items) {
    if (it.step < from || it.step > upto) continue;
    const color = colorOf(it.step);
    let polys;
    if (it.edge) polys = textPolylines(it.t, x0 + (it.c + 1) * cell, y0 + it.r * cell + cell / 2 + cap / 2, cap, { align: 'center' });
    else if (it.small) polys = textPolylines(it.t, x0 + (it.c + 0.5) * cell, y0 + (it.r + 0.6) * cell, small, { align: 'center', valign: 'middle' });
    else polys = textPolylines(it.t, x0 + (it.c + 0.5) * cell, y0 + (it.r + 0.5) * cell, cap, { align: 'center', valign: 'middle' });
    for (const p of polys) out.push(stroke(p, color));
  }
  for (const l of sol.lines) {
    if (l.step < from || l.step > upto) continue;
    const y = y0 + (l.r + 1) * cell;
    out.push(stroke([x0 + l.c0 * cell + 4, y, x0 + (l.c1 + 1) * cell - 4, y], colorOf(l.step), 1));
  }
  return out;
}

// ───── Zufallsaufgaben ─────

const rint = (rnd, a, b) => a + Math.floor(rnd() * (b - a + 1));
function rnum(rnd, digits) {
  let s = String(rint(rnd, 1, 9));
  for (let k = 1; k < digits; k++) s += rint(rnd, 0, 9);
  return s;
}
/** Zahl mit int Stellen vor und f nach dem Komma (letzte Nachkommastelle ≠ 0) */
function rdec(rnd, int, f) {
  let s = int ? rnum(rnd, int) : '0';
  if (!f) return s;
  let fr = '';
  for (let k = 0; k < f - 1; k++) fr += rint(rnd, 0, 9);
  return s + ',' + fr + rint(rnd, 1, 9);
}

/** Zufällige Aufgabe. level 5: ganze Zahlen; level 6: auch Kommazahlen. Teilen geht immer auf (Klasse 6) oder mit Rest (5). */
export function randomTask(op, level = 5, rnd = Math.random) {
  const dec = level >= 6;
  if (op === '+') {
    const n = rint(rnd, 2, 3);
    return Array.from({ length: n }, () => (dec ? rdec(rnd, rint(rnd, 1, 3), rint(rnd, 1, 2)) : rnum(rnd, rint(rnd, 3, 5)))).join(' + ');
  }
  if (op === '−') {
    for (;;) {
      const a = dec ? rdec(rnd, rint(rnd, 2, 3), rint(rnd, 1, 2)) : rnum(rnd, rint(rnd, 4, 5));
      const b = dec ? rdec(rnd, rint(rnd, 1, 3), rint(rnd, 1, 3)) : rnum(rnd, rint(rnd, 3, 4));
      const t = parseTask(`${a} − ${b}`);
      if (!t.error) return t.text;
    }
  }
  if (op === '·') {
    if (dec) return `${rdec(rnd, rint(rnd, 1, 2), rint(rnd, 1, 2))} · ${rint(rnd, 0, 1) ? rnum(rnd, rint(rnd, 1, 2)) : rdec(rnd, 1, 1)}`;
    return `${rnum(rnd, rint(rnd, 2, 4))} · ${rnum(rnd, rint(rnd, 1, 3))}`;
  }
  // Division: Teiler 1–2 Ziffern, Ergebnis vorgegeben
  const dS = rint(rnd, 0, 2) ? String(rint(rnd, 2, 9)) : String(rint(rnd, 11, 25));
  const dv = BigInt(dS);
  if (!dec) {
    const q = BigInt(rnum(rnd, rint(rnd, 2, 4)));
    const r = rint(rnd, 0, 2) ? 0n : BigInt(rint(rnd, 1, Number(dv) - 1));
    return `${q * dv + r} : ${dS}`;
  }
  const f = rint(rnd, 1, 2);
  const q = BigInt(rnum(rnd, rint(rnd, 2, 3)) + (rint(rnd, 1, 9)));   // Ergebnis mit f Nachkommastellen (×10^f)
  const D = trimZeros(fmtBig(q * dv, f));
  if (rint(rnd, 0, 3) === 0) return `${trimZeros(fmtBig(q * dv, f + 1))} : ${fmtBig(dv, 1)}`;   // Teiler mit Komma
  return `${D} : ${dS}`;
}
