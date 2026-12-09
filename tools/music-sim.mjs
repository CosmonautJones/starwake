// Checks the recorded music: the files in js/core/music.js are documented and (once committed)
// are MP3s of a sensible size; loopPoints() trims lead-ins and fade-out tails and keeps loops on
// whole bars; MusicBank skips missing or broken files; and AudioEngine plays the recordings,
// loops them with a crossfade, muffles the race track under the countdown and opens it on Go
// (or after a safety timeout), falls back to the synthesized tracks, and honours the "Synth"
// music style. Runs in Node with a stand-in AudioContext.
//
//   node tools/music-sim.mjs

import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { TRACKS, MusicBank, loopPoints } from '../js/core/music.js';
import { AudioEngine } from '../js/core/audio.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const notes = [];
const fail = (m) => problems.push(m);
const near = (a, b, eps) => Math.abs(a - b) <= eps;

// --- 1. Manifest and files -------------------------------------------------------------------
let readme = '';
try {
  readme = readFileSync(path.join(root, 'assets/music/README.md'), 'utf8');
} catch {
  fail('assets/music/README.md is missing');
}
for (const [kind, t] of Object.entries(TRACKS)) {
  if (!/\.mp3$/.test(t.file)) fail(`${kind}: file should be an .mp3 (got ${t.file})`);
  if (!(t.gain > 0 && t.gain <= 2)) fail(`${kind}: gain ${t.gain} out of range`);
  if (!(t.xfade > 0 && t.xfade <= 8)) fail(`${kind}: xfade ${t.xfade} out of range`);
  if (t.bpm != null && !(t.bpm >= 40 && t.bpm <= 220)) fail(`${kind}: bpm ${t.bpm} out of range`);
  if (readme && !readme.includes(t.file)) fail(`${kind}: ${t.file} is not documented in assets/music/README.md`);
  const p = path.join(root, 'assets/music', t.file);
  let bytes;
  try {
    bytes = readFileSync(p);
  } catch {
    // The game plays the synthesized track when a file is missing, so this is a note, not a failure.
    notes.push(`assets/music/${t.file} not committed yet (the synthesized ${kind} track plays)`);
    continue;
  }
  const id3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;
  const sync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
  if (!id3 && !sync) fail(`${kind}: ${t.file} doesn't look like an MP3`);
  const mb = statSync(p).size / 1048576;
  if (mb > 4) fail(`${kind}: ${t.file} is ${mb.toFixed(1)} MB (keep each track under 4 MB)`);
}

// --- 2. loopPoints on synthetic tracks ----------------------------------------------------------
class FakeBuffer {
  constructor(ch, len, sr) {
    this.numberOfChannels = ch;
    this.length = len;
    this.sampleRate = sr;
    this.duration = len / sr;
    this._d = [];
    for (let c = 0; c < ch; c++) this._d.push(new Float32Array(len));
  }
  getChannelData(c) { return this._d[c]; }
}
const SR = 4000;
/** lead s of silence, body s of a steady tone, tail s fading to nothing. */
function synthTrack(lead, body, tail) {
  const n = Math.round((lead + body + tail) * SR);
  const b = new FakeBuffer(2, n, SR);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      let a = 0;
      if (t >= lead && t < lead + body) a = 0.5;
      else if (t >= lead + body) a = 0.5 * Math.max(0, 1 - (t - lead - body) / tail);
      d[i] = a * Math.sin(2 * Math.PI * 110 * t);
    }
  }
  return b;
}
{
  const L = loopPoints(synthTrack(1, 60, 4), { bpm: 140, barBeats: 4, xfade: 1.2 });
  const bar = (60 / 140) * 4;
  if (!near(L.start, 1, 0.1)) fail(`loopPoints should skip the 1 s lead-in (start ${L.start.toFixed(2)})`);
  if (L.end > 61 + 4 * 0.6 + 0.05) fail(`loopPoints should drop the fade-out tail (end ${L.end.toFixed(2)})`);
  const bars = (L.end - L.start) / bar;
  if (!near(bars, Math.round(bars), 1e-6)) fail(`a 140 BPM loop should be whole bars (${bars.toFixed(3)} bars)`);
  if (!near(L.xfade, 1.2, 1e-9)) fail(`crossfade should be the track's 1.2 s (got ${L.xfade})`);
  const M = loopPoints(synthTrack(0, 90, 0.001), { bpm: null, xfade: 4 });
  if (!near(M.start, 0, 0.06) || !near(M.end, 90, 0.1)) fail(`a track with no lead-in or tail should loop whole (${M.start}-${M.end})`);
  const S = loopPoints(new FakeBuffer(1, 30 * SR, SR), { xfade: 4 });
  if (S.start !== 0 || !near(S.end, 30, 1e-6)) fail('a silent file should fall back to the whole file');
  const T = loopPoints(new FakeBuffer(1, 2 * SR, SR), { xfade: 4 });
  if (!(T.xfade <= 0.5)) fail('a very short file should get a short crossfade');
}

// --- 3. Stand-in Web Audio ---------------------------------------------------------------------
function param(v = 0) {
  const p = { value: v, calls: [] };
  for (const k of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime', 'cancelScheduledValues', 'cancelAndHoldAtTime', 'setValueCurveAtTime']) {
    p[k] = (...a) => { p.calls.push([k, ...a]); return p; };
  }
  return p;
}
const made = [];
function node(kind) {
  const n = new Proxy(
    { kind, started: [], connect() { return this; }, disconnect() {}, start(...a) { this.started.push(a); }, stop() {}, onended: null },
    {
      get(t, k) {
        if (k in t) return t[k];
        if (typeof k === 'string') t[k] = param();
        return t[k];
      },
      set(t, k, v) { t[k] = v; return true; },
    },
  );
  made.push(n);
  return n;
}
const MP3 = Uint8Array.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]);
class FakeContext {
  constructor() { this.currentTime = 0; this.sampleRate = SR; this.state = 'running'; this.destination = node('destination'); }
  createBuffer(ch, len, sr) { return new FakeBuffer(ch, len, sr); }
  decodeAudioData(bytes, ok, bad) {
    const b = new Uint8Array(bytes);
    if (!(b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33)) { bad && bad(new Error('bad')); return Promise.reject(new Error('bad')); }
    const buf = synthTrack(0.5, 20, 2);
    ok && ok(buf);
    return Promise.resolve(buf);
  }
  resume() { return Promise.resolve(); }
}
for (const k of ['Gain', 'Oscillator', 'BiquadFilter', 'BufferSource', 'StereoPanner', 'Delay', 'DynamicsCompressor', 'WaveShaper', 'ConstantSource', 'Convolver', 'ChannelMerger', 'ChannelSplitter', 'Analyser']) {
  FakeContext.prototype['create' + k] = function () { return node(k); };
}
const fetcher = (missing = [], junk = []) => async (url) => {
  const f = url.split('/').pop();
  if (missing.includes(f)) return { ok: false };
  const body = junk.includes(f) ? Uint8Array.from([1, 2, 3]) : MP3;
  return { ok: true, arrayBuffer: async () => body.buffer.slice(0) };
};
const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

// --- 4. MusicBank: missing and broken files are skipped -----------------------------------------
{
  const bank = new MusicBank(TRACKS, 'x/');
  bank._quiet = true;
  bank._fetcher = fetcher(['race-track.mp3']);
  const ctx = new FakeContext();
  const okMenu = await bank.load(ctx, 'menu');
  const okRace = await bank.load(ctx, 'race');
  if (!okMenu || !bank.ready('menu') || !bank.loops.menu) fail('MusicBank should decode the menu theme');
  if (okRace || bank.ready('race') || !bank.failed.has('race')) fail('MusicBank should mark a missing race track as failed');
  const junk = new MusicBank(TRACKS, 'x/');
  junk._quiet = true;
  junk._fetcher = fetcher([], ['menu-theme.mp3']);
  if (await junk.load(ctx, 'menu')) fail('MusicBank should reject a file that fails to decode');
  if (await new MusicBank(TRACKS, 'x/').load(null, 'menu')) fail('MusicBank.load without a context should resolve false');
}

// --- 5. AudioEngine plays the recordings ----------------------------------------------------------
const recSources = (bank, kind) => made.filter((n) => n.kind === 'BufferSource' && n.buffer && n.buffer === bank.buffers[kind]);
let audio;
{
  const bank = new MusicBank(TRACKS, 'x/');
  bank._quiet = true;
  bank._fetcher = fetcher();
  const ctx = new FakeContext();
  audio = new AudioEngine({ context: ctx, music: bank });
  audio.setMusicStyle('studio');
  await audio.musicReady('menu', 2000);
  await audio.musicReady('race', 2000);
  if (!bank.ready('menu') || !bank.ready('race')) fail('the engine should preload both tracks once it has a context');

  audio.music('menu');
  await tick();
  const cur = audio._current;
  if (!cur || !cur.recorded || cur.kind !== 'menu') fail('music("menu") should play the recorded menu theme');
  if (recSources(bank, 'menu').length !== 1) fail('the menu theme should start one pass');

  // Near the end of the first pass, the next one is queued with a crossfade.
  const L = bank.loops.menu;
  ctx.currentTime = 0.05 + (L.end - L.start) - L.xfade - 0.1;
  audio._schedule();
  const passes = recSources(bank, 'menu');
  if (passes.length !== 2) fail(`the loop should queue a second pass before the first ends (${passes.length} passes)`);
  else {
    const [a, b] = passes;
    if (!b.started.length || !near(b.started[0][1], L.start, 1e-9)) fail('each pass should start at the loop start');
    const inCurve = made.some((n) => n.kind === 'Gain' && n.gain.calls.some((c) => c[0] === 'setValueCurveAtTime' && c[1][0] === 0));
    const outCurve = made.some((n) => n.kind === 'Gain' && n.gain.calls.some((c) => c[0] === 'setValueCurveAtTime' && c[1][0] === 1));
    if (!inCurve || !outCurve) fail('consecutive passes should crossfade (equal-power in and out curves)');
    if (!(b.started[0][0] < 0.05 + (L.end - L.start))) fail('the next pass should start before the first one ends');
    void a;
  }
  ctx.currentTime += 0.2;
  audio._schedule();
  if (recSources(bank, 'menu').length !== 2) fail('a pass should be queued only once');

  // Race: muffled under the countdown, open on Go.
  audio.musicCue('intro');
  audio.music('race');
  await tick();
  const race = audio._current;
  if (!race || !race.recorded || race.kind !== 'race') fail('music("race") should play the recorded race track');
  else {
    if (race.lp.frequency.value !== 900) fail('the race track should start muffled during the countdown');
    audio.musicCue('go');
    if (!race.lp.frequency.calls.some((c) => c[0] === 'exponentialRampToValueAtTime' && c[1] === 20000)) fail('Go should open the race track up');
    if (race.mufAt != null) fail('Go should clear the muffle timer');
  }

  // Safety net: muffled and Go never comes.
  audio.music('menu');
  await tick();
  audio.musicCue('intro');
  audio.music('race');
  await tick();
  const stuck = audio._current;
  if (stuck && stuck.recorded) {
    ctx.currentTime += 13;
    audio._schedule();
    if (!stuck.lp.frequency.calls.some((c) => c[0] === 'setTargetAtTime' && c[1] === 20000)) fail('a race track muffled for too long should open up by itself');
  } else fail('the second race start should also play the recording');

  // Synth style swaps to the synthesized track straight away, and back.
  audio.setMusicStyle('synth');
  await tick();
  if (!audio._current || audio._current.recorded) fail('the Synth music style should play the synthesized race track');
  audio.setMusicStyle('studio');
  await tick();
  if (!audio._current || !audio._current.recorded) fail('switching back to Studio should play the recording again');
  audio.music(null);
}

// --- 6. A missing race track falls back to the synthesized one ----------------------------------
{
  const bank = new MusicBank(TRACKS, 'x/');
  bank._quiet = true;
  bank._fetcher = fetcher(['race-track.mp3']);
  const ctx = new FakeContext();
  const a = new AudioEngine({ context: ctx, music: bank });
  a.music('race');
  await tick(10);
  if (!a._current || a._current.recorded || a._current.kind !== 'race') fail('a missing race track should fall back to the synthesized one');
  if (await a.musicReady('race', 50)) fail('musicReady should resolve false for a failed track');
  a.music(null);
  clearInterval(a._timer);
}
clearInterval(audio._timer);

if (problems.length) {
  console.error('Music check failed:\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log(`Music OK: ${Object.keys(TRACKS).length} tracks, loop points, crossfades, countdown filter, fallbacks and style switch checked${notes.length ? '\n  note: ' + notes.join('\n  note: ') : ''}`);
process.exit(0);
