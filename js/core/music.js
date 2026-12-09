// Recorded music (made with ElevenLabs, see assets/music/README.md) that replaces the
// synthesized menu and race tracks in AudioEngine. The synthesized tracks stay as the
// fallback: a file that is missing, fails to load or fails to decode simply isn't used, and
// Settings > Sound > Music style switches back to them (also ?music=synth in the URL).
//
// Loading is lazy and never touches a frame: the menu theme is downloaded when the game
// boots and decoded (off the main thread) once the audio unlocks; the race track is only
// downloaded after the menu theme is ready, and the race start waits for it alongside the
// shader warm-up, so nothing loads or decodes in the middle of a race.
//
// Looping: generated tracks rarely end exactly where they began, so each track loops with an
// equal-power crossfade from its end back to its start. loopPoints() trims the silent lead-in
// and the fade-out tail, and for a track with a known tempo makes the loop a whole number of
// bars, so the beat doesn't stumble at the seam.

/**
 * kind -> how to play the file.
 *   file    path under assets/music/
 *   gain    level on the music bus (1 = the file as generated); the bus already sits the
 *           music under the effects (MUSIC_MIX), and the Music slider scales it
 *   bpm     tempo, when the track has a steady beat (loops snap to whole bars); null otherwise
 *   barBeats beats per bar
 *   xfade   loop crossfade length (s)
 */
export const TRACKS = {
  menu: { file: 'menu-theme.mp3', gain: 1, bpm: null, barBeats: 4, xfade: 4 },
  race: { file: 'race-track.mp3', gain: 1, bpm: 140, barBeats: 4, xfade: 1.2 },
};

/** Short-window loudness (RMS) of a buffer's first channels, one value per `win` seconds. */
export function envelope(buffer, win = 0.05) {
  const sr = buffer.sampleRate;
  const n = Math.max(1, Math.round(win * sr));
  const chans = Math.min(2, buffer.numberOfChannels);
  const data = [];
  for (let c = 0; c < chans; c++) data.push(buffer.getChannelData(c));
  const frames = Math.floor(buffer.length / n);
  const out = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let s = 0;
    const a = f * n;
    for (let c = 0; c < chans; c++) {
      const d = data[c];
      for (let i = a; i < a + n; i += 4) s += d[i] * d[i]; // every 4th sample is plenty
    }
    out[f] = Math.sqrt(s / ((n / 4) * chans));
  }
  return out;
}

/**
 * Where a track should loop: { start, end, xfade } in seconds. The loop plays start..end and
 * crossfades its last `xfade` seconds into the next pass's start.
 *   - start skips a near-silent lead-in;
 *   - end drops a fade-out tail (the last stretch quieter than ~40% of the typical level);
 *   - with a bpm, end is pulled back so end - start is a whole number of bars.
 */
export function loopPoints(buffer, def = {}) {
  const dur = buffer.duration || buffer.length / buffer.sampleRate;
  const xfDef = Math.max(0.1, Number(def.xfade) || 2);
  const fallback = { start: 0, end: dur, xfade: Math.min(xfDef, dur / 4) };
  if (!(dur > 4)) return fallback;
  const win = 0.05;
  const env = envelope(buffer, win);
  if (!env.length) return fallback;
  const sorted = Array.from(env).sort((x, y) => x - y);
  const typical = sorted[Math.floor(sorted.length * 0.6)];
  if (!(typical > 1e-4)) return fallback; // silent file
  let a = 0;
  while (a < env.length && env[a] < typical * 0.08) a++;
  let b = env.length - 1;
  while (b > a && env[b] < typical * 0.4) b--;
  let start = a * win;
  let end = (b + 1) * win;
  if (end - start < dur * 0.5) {
    // The heuristics ate most of the track (very dynamic music): keep it whole.
    start = 0;
    end = dur;
  }
  const bpm = Number(def.bpm);
  if (bpm > 0) {
    const bar = (60 / bpm) * (Number(def.barBeats) || 4);
    const bars = Math.floor((end - start) / bar);
    if (bars >= 2) end = start + bars * bar;
  }
  const xfade = Math.min(xfDef, (end - start) / 4);
  return { start, end, xfade };
}

/** Fetches the music lazily and decodes it into an AudioContext. */
export class MusicBank {
  constructor(manifest = TRACKS, baseUrl = 'assets/music/') {
    this.manifest = manifest;
    this.baseUrl = baseUrl;
    this._bytes = new Map(); // kind -> Promise<ArrayBuffer|null>
    this._dec = new Map(); // kind -> Promise<boolean>
    this.buffers = Object.create(null); // kind -> AudioBuffer
    this.loops = Object.create(null); // kind -> { start, end, xfade }
    this.failed = new Set();
    this._ctx = null;
    this._fetcher = typeof fetch === 'function' ? fetch : null;
  }

  /** Start downloading one track (idempotent, never throws). */
  fetch(kind, fetcher = this._fetcher) {
    const def = this.manifest[kind];
    if (!def || !fetcher) return;
    if (this._bytes.has(kind)) return;
    this._fetcher = fetcher;
    const p = Promise.resolve()
      .then(() => fetcher(this.baseUrl + def.file))
      .then((r) => (r && r.ok ? r.arrayBuffer() : null))
      .catch(() => null);
    this._bytes.set(kind, p);
  }

  /** Decoded and ready to play. */
  ready(kind) {
    return !!this.buffers[kind];
  }

  /**
   * Download (if not yet) and decode `kind` into `ctx`. Resolves true when it's playable,
   * false when it can't be (missing file, bad data, no Web Audio). Never rejects.
   */
  load(ctx, kind) {
    if (!ctx || typeof ctx.decodeAudioData !== 'function' || !this.manifest[kind]) return Promise.resolve(false);
    if (this._ctx !== ctx) {
      this._ctx = ctx;
      this._dec.clear();
    }
    if (this._dec.has(kind)) return this._dec.get(kind);
    this.fetch(kind);
    const bytesP = this._bytes.get(kind) || Promise.resolve(null);
    const p = bytesP
      .then((bytes) => {
        if (!bytes || !bytes.byteLength) return null;
        return new Promise((res) => {
          let done = false;
          const ok = (buf) => { if (!done) { done = true; res(buf && buf.length ? buf : null); } };
          const fail = () => { if (!done) { done = true; res(null); } };
          try {
            const r = ctx.decodeAudioData(bytes.slice(0), ok, fail);
            if (r && r.then) r.then(ok, fail);
          } catch (e) {
            fail();
          }
        });
      })
      .then((buf) => {
        if (!buf) {
          this.failed.add(kind);
          return false;
        }
        this.buffers[kind] = buf;
        try {
          this.loops[kind] = loopPoints(buf, this.manifest[kind]);
        } catch (e) {
          this.loops[kind] = { start: 0, end: buf.duration, xfade: 1 };
        }
        if (typeof console !== 'undefined' && !this._quiet) {
          const L = this.loops[kind];
          console.info(`[music] ${kind} ready: ${buf.duration.toFixed(1)} s, loops ${L.start.toFixed(2)}-${L.end.toFixed(2)} s`);
        }
        return true;
      })
      .catch(() => {
        this.failed.add(kind);
        return false;
      });
    this._dec.set(kind, p);
    return p;
  }
}
