// Metronom zum Mitspielen (docs/ARCHITEKTUR.md 16.5): Klick per WebAudio und Anzeige der Schläge.
//
// Die Schläge werden immer ein kleines Stück im Voraus in den Audio-Takt gelegt (setTimeout allein eiert hörbar).
// Ohne Ton oder ohne WebAudio läuft dieselbe Rechnung, nur bleibt es still.

import { h } from './dom.js';

const KEY = 'notizen:metronom';
export const BPM_MIN = 40, BPM_MAX = 220;
const BEATS = [2, 3, 4, 6];
const LOOK_MS = 25;        // so oft wird nachgelegt
const AHEAD = 0.12;        // Sekunden im Voraus

/** Gespeicherte Einstellung prüfen. */
export function cleanPrefs(v) {
  const o = v && typeof v === 'object' ? v : {};
  return {
    bpm: Number.isFinite(o.bpm) ? Math.max(BPM_MIN, Math.min(BPM_MAX, Math.round(o.bpm))) : 80,
    beats: BEATS.includes(o.beats) ? o.beats : 4,
    sound: o.sound !== false,
  };
}

/**
 * Taktgeber ohne Ton und Uhr. due(now) liefert alle Schläge bis now + AHEAD: [{t, i}] (i = 0: Eins). Nach einer Pause
 * (Gerät schlief, Tab im Hintergrund) geht es mit dem nächsten Schlag weiter, verpasste werden nicht nachgeholt.
 */
export function createBeat(start, bpm, beats) {
  let next = start, i = 0;
  return {
    set(b, n) { bpm = b; if (n !== beats) { beats = n; i = 0; } },
    due(now) {
      const step = 60 / bpm;
      if (next < now - step) { const n = Math.ceil((now - next) / step); next += n * step; i = (i + n) % beats; }
      const out = [];
      while (next <= now + AHEAD) { out.push({ t: next, i }); next += step; i = (i + 1) % beats; }
      return out;
    },
  };
}

/** Bedienung für die Mitspielen-Leiste → {button, panel, stop()}. */
export function createMetronome() {
  let prefs = cleanPrefs((() => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } })());
  let run = null;   // {ctx, beat, timer, shows}

  const dots = h('div', { className: 'mt-dots', 'aria-hidden': 'true' });
  const value = h('span', { className: 'mt-bpm', 'aria-live': 'polite' });
  const slider = h('input', { type: 'range', className: 'mt-range', min: String(BPM_MIN), max: String(BPM_MAX), step: '1', 'aria-label': 'Schläge pro Minute',
    oninput: () => change({ bpm: Number(slider.value) }) });
  const beatsBtn = h('button', { type: 'button', className: 'btn', title: 'Taktart',
    onclick: () => change({ beats: BEATS[(BEATS.indexOf(prefs.beats) + 1) % BEATS.length] }) });
  const soundBtn = h('button', { type: 'button', className: 'btn icon', onclick: () => change({ sound: !prefs.sound }) });
  const panel = h('div', { className: 'mt', role: 'group', 'aria-label': 'Metronom', hidden: true },
    dots,
    h('button', { type: 'button', className: 'btn', text: '−', title: 'Langsamer', 'aria-label': 'Metronom langsamer', onclick: () => change({ bpm: prefs.bpm - 1 }) }),
    slider,
    h('button', { type: 'button', className: 'btn', text: '+', title: 'Schneller', 'aria-label': 'Metronom schneller', onclick: () => change({ bpm: prefs.bpm + 1 }) }),
    value, beatsBtn, soundBtn);
  const button = h('button', { type: 'button', className: 'btn mt-toggle', text: 'Metronom', 'aria-pressed': 'false', onclick: () => (run ? stop() : start()) });

  function change(patch) {
    prefs = cleanPrefs({ ...prefs, ...patch });
    try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
    if (run && run.beat) run.beat.set(prefs.bpm, prefs.beats);
    render();
  }

  function render() {
    value.textContent = `${prefs.bpm} BPM`;
    slider.value = String(prefs.bpm);
    beatsBtn.textContent = `${prefs.beats}/${prefs.beats === 6 ? 8 : 4}`;
    beatsBtn.setAttribute('aria-label', `Taktart ${beatsBtn.textContent}`);
    soundBtn.textContent = prefs.sound ? '🔊' : '🔇';
    soundBtn.title = prefs.sound ? 'Ton aus' : 'Ton an';
    soundBtn.setAttribute('aria-label', soundBtn.title);
    if (dots.childElementCount !== prefs.beats) dots.replaceChildren(...Array.from({ length: prefs.beats }, () => h('span')));
  }

  function click(ctx, t, first) {
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.frequency.value = first ? 1600 : 1000;
    gain.gain.setValueAtTime(first ? 0.6 : 0.35, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  function pump() {
    const r = run;
    const clock = r.ctx && r.ctx.state === 'running';
    // Die Audio-Uhr steht, bis der Browser den Ton freigibt: erst dann beginnt der Takt. Ohne WebAudio zählt die normale Uhr.
    // Nach Sperren oder Anruf hält iOS sie an: einmal pro Sekunde wieder anstoßen.
    if (r.ctx && !clock) { if (++r.waits % 40 === 0) r.ctx.resume().catch(() => {}); return; }
    const now = clock ? r.ctx.currentTime : performance.now() / 1000;
    if (!r.beat) r.beat = createBeat(now + 0.05, prefs.bpm, prefs.beats);
    for (const { t, i } of r.beat.due(now)) {
      if (clock && prefs.sound) click(r.ctx, Math.max(t, now), i === 0);
      const id = setTimeout(() => { r.shows.delete(id); show(i); }, Math.max(0, (t - now) * 1000));
      r.shows.add(id);
    }
  }

  function show(i) {
    [...dots.children].forEach((d, k) => { d.className = k === i ? (i === 0 ? 'on one' : 'on') : ''; });
  }

  /** Muss aus einem Tippen heraus laufen: iPad und iPhone geben den Ton sonst nicht frei. */
  function start() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    let ctx = null;
    try { ctx = Ctx ? new Ctx() : null; if (ctx) ctx.resume().catch(() => {}); } catch { ctx = null; }
    run = { ctx, beat: null, timer: 0, waits: 0, shows: new Set() };
    run.timer = setInterval(pump, LOOK_MS);
    panel.hidden = false;
    button.classList.add('on');
    button.setAttribute('aria-pressed', 'true');
    render();
  }

  function stop() {
    if (!run) return;
    clearInterval(run.timer);
    for (const id of run.shows) clearTimeout(id);
    if (run.ctx) run.ctx.close().catch(() => {});
    run = null;
    show(-1);
    panel.hidden = true;
    button.classList.remove('on');
    button.setAttribute('aria-pressed', 'false');
  }

  render();
  return { button, panel, stop };
}
