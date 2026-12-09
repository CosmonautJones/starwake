// Checks the recorded sound effects: every file in js/core/samples.js exists and is an MP3, the
// SampleBank skips files that are missing or fail to decode, and AudioEngine plays a recording
// when it has one, falls back to the synthesized sound when it doesn't, and honours the
// "Synth" effects style. Runs in Node with a stand-in AudioContext.
//
//   node tools/sfx-sim.mjs

import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { SAMPLES, SampleBank } from '../js/core/samples.js';
import { AudioEngine } from '../js/core/audio.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const fail = (m) => problems.push(m);

// --- 1. Manifest and files -------------------------------------------------------------------
const readme = readFileSync(path.join(root, 'assets/sfx/README.md'), 'utf8');
const files = Object.create(null);
for (const [name, s] of Object.entries(SAMPLES)) {
  if (!s.file || !/\.mp3$/.test(s.file)) fail(`${name}: file should be an .mp3 (got ${s.file})`);
  if (!(s.gain > 0 && s.gain <= 3)) fail(`${name}: gain ${s.gain} out of range`);
  if (!(s.maxDur > 0 && s.maxDur <= 5)) fail(`${name}: maxDur ${s.maxDur} out of range`);
  if (!(s.fade > 0 && s.fade < s.maxDur)) fail(`${name}: fade ${s.fade} should be under maxDur`);
  if (!(s.jitter >= 0 && s.jitter < 0.2)) fail(`${name}: jitter ${s.jitter} out of range`);
  if (!readme.includes(s.file)) fail(`${name}: ${s.file} is not documented in assets/sfx/README.md`);
  const p = path.join(root, 'assets/sfx', s.file);
  let bytes;
  try {
    bytes = readFileSync(p);
  } catch {
    fail(`${name}: assets/sfx/${s.file} is missing`);
    continue;
  }
  const id3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33;
  const sync = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
  if (!id3 && !sync) fail(`${name}: ${s.file} doesn't look like an MP3`);
  const kb = statSync(p).size / 1024;
  if (kb > 200) fail(`${name}: ${s.file} is ${kb.toFixed(0)} KB (keep effects under 200 KB)`);
  files[name] = bytes;
}
const server = readFileSync(path.join(root, 'server/server.mjs'), 'utf8');
if (!/'\.mp3':\s*'audio\/mpeg'/.test(server)) fail('server/server.mjs has no audio/mpeg MIME type for .mp3');
if (!/COPY assets/.test(readFileSync(path.join(root, 'Dockerfile'), 'utf8'))) fail('Dockerfile does not copy assets/');

// --- 2. Stand-in Web Audio ---------------------------------------------------------------------
const param = (v = 0) => ({
  value: v,
  setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {},
  setTargetAtTime() {}, cancelScheduledValues() {}, cancelAndHoldAtTime() {}, setValueCurveAtTime() {},
});
const made = []; // every node created, for inspection
function node(kind) {
  const n = new Proxy(
    { kind, connect() { return this; }, disconnect() {}, start() {}, stop() {}, onended: null },
    {
      get(t, k) {
        if (k in t) return t[k];
        if (typeof k === 'string') t[k] = param(); // gain, frequency, Q, detune, pan, threshold...
        return t[k];
      },
      set(t, k, v) { t[k] = v; return true; },
    },
  );
  made.push(n);
  return n;
}
class FakeBuffer {
  constructor(ch, len, sr) { this.numberOfChannels = ch; this.length = len; this.sampleRate = sr; this.duration = len / sr; this._d = new Float32Array(len); }
  getChannelData() { return this._d; }
}
class FakeContext {
  constructor() { this.currentTime = 0; this.sampleRate = 8000; this.state = 'running'; this.destination = node('destination'); }
  createBuffer(ch, len, sr) { return new FakeBuffer(ch, len, sr); }
  decodeAudioData(bytes, ok, bad) {
    const b = new Uint8Array(bytes);
    const mp3 = (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
    if (!mp3) { bad && bad(new Error('bad')); return Promise.reject(new Error('bad')); }
    const buf = new FakeBuffer(1, 4000, 8000); // 0.5 s
    buf.tag = b.length;
    ok && ok(buf);
    return Promise.resolve(buf);
  }
  resume() { return Promise.resolve(); }
}
for (const k of ['Gain', 'Oscillator', 'BiquadFilter', 'BufferSource', 'StereoPanner', 'Delay', 'DynamicsCompressor', 'WaveShaper', 'ConstantSource', 'Convolver', 'ChannelMerger', 'ChannelSplitter', 'Analyser']) {
  FakeContext.prototype['create' + k] = function () { return node(k); };
}

// --- 3. SampleBank: missing and broken files are skipped -----------------------------------------
const mp3 = Uint8Array.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]);
const manifest = { a: { file: 'a.mp3' }, gone: { file: 'gone.mp3' }, junk: { file: 'junk.mp3' }, boom: { file: 'boom.mp3' } };
const bank = new SampleBank(manifest, 'x/');
bank._quiet = true;
bank.fetchAll(async (url) => {
  if (url === 'x/gone.mp3') return { ok: false };
  if (url === 'x/boom.mp3') throw new Error('network');
  const body = url === 'x/junk.mp3' ? Uint8Array.from([1, 2, 3]) : mp3;
  return { ok: true, arrayBuffer: async () => body.buffer.slice(0) };
});
await bank.decode(new FakeContext());
const got = bank.loaded().sort().join(',');
if (got !== 'a') fail(`SampleBank should load only the good file, loaded: ${got || 'nothing'}`);

// --- 4. AudioEngine uses recordings, falls back, and honours the Synth style ----------------------
const real = new SampleBank();
real._quiet = true;
real.fetchAll(async (url) => {
  const name = Object.keys(SAMPLES).find((n) => url.endsWith('/' + SAMPLES[n].file));
  if (name === 'shieldHit') return { ok: false }; // pretend one file failed to download
  const b = files[name];
  return b ? { ok: true, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) } : { ok: false };
});
const ctx = new FakeContext();
const audio = new AudioEngine({ context: ctx, samples: real });
await audio.samplesReady(2000);
const expectLoaded = Object.keys(files).filter((n) => n !== 'shieldHit').sort();
const loaded = real.loaded().sort();
if (loaded.join() !== expectLoaded.join()) fail(`engine decoded ${loaded.join()} (expected ${expectLoaded.join()})`);

const opts = {
  explosion: { size: 0.8, distance: 0.1 }, wall: { intensity: 0.8 }, passBy: { speed: 1, pan: 0.5, distance: 0.1 },
  boostPad: { big: true }, demolition: { distance: 0.1 }, sonicBoom: { distance: 0.1 },
};
function playAndInspect(name) {
  const before = made.length;
  ctx.currentTime += 5; // clear throttles
  audio.play(name, opts[name] || {});
  const fresh = made.slice(before);
  return {
    sample: fresh.some((n) => n.kind === 'BufferSource' && n.buffer && n.buffer === real.buffers[name]),
    synth: fresh.some((n) => n.kind === 'Oscillator') || fresh.some((n) => n.kind === 'BufferSource' && n.buffer === audio.noise),
  };
}
for (const name of Object.keys(SAMPLES)) {
  if (!audio.has(name)) { fail(`AudioEngine doesn't know the sound '${name}'`); continue; }
  const r = playAndInspect(name);
  if (name === 'shieldHit') {
    if (r.sample || !r.synth) fail('shieldHit (failed download) should fall back to the synthesized sound');
  } else if (files[name] && !r.sample) fail(`${name} should play its recording`);
}
audio.setSfxStyle('synth');
for (const name of ['laser', 'explosion', 'wall']) {
  const r = playAndInspect(name);
  if (r.sample || !r.synth) fail(`with the Synth style, ${name} should play the synthesized sound`);
}
audio.setSfxStyle('studio');
if (!playAndInspect('laser').sample) fail('switching back to Studio should play the recording again');

if (problems.length) {
  console.error('Sound effects check failed:\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log(`Sound effects OK: ${Object.keys(SAMPLES).length} recordings, fallbacks and style switch checked`);
