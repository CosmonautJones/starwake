// Recorded sound effects (made with ElevenLabs, see assets/sfx/README.md) that replace the
// synthesized versions in AudioEngine. Every sound here keeps its synthesized version as the
// fallback: a file that is missing, fails to load or fails to decode simply isn't used.
//
// The files are fetched as soon as the game boots and decoded once the AudioContext exists,
// so nothing loads or decodes in the middle of a race. Settings > Sound > Effects style
// switches between the recorded and the synthesized sounds (also ?sfx=synth in the URL).

/**
 * name -> how to play the file.
 *   file   path under assets/sfx/
 *   gain   level next to the synthesized mix (1 = the file as generated). Set from each file's
 *          measured loudness so they sit together: the quiet hull hit and sonic boom are
 *          lifted, the hot boost and explosions trimmed.
 *   maxDur longest the sound may ring (s); longer tails fade out over `fade`
 *   jitter random playback-rate spread (+/-), so rapid repeats don't sound identical
 */
export const SAMPLES = {
  laser: { file: 'laser.mp3', gain: 0.6, maxDur: 0.45, fade: 0.1, jitter: 0.06 },
  laserHit: { file: 'laser-hit.mp3', gain: 0.75, maxDur: 0.3, fade: 0.1, jitter: 0.05 },
  hullHit: { file: 'hull-hit.mp3', gain: 2.4, maxDur: 0.5, fade: 0.15, jitter: 0.04 },
  shieldHit: { file: 'shield-hit.mp3', gain: 1.5, maxDur: 0.5, fade: 0.15, jitter: 0.04 },
  explosion: { file: 'explosion.mp3', gain: 0.85, maxDur: 1.1, fade: 0.35, jitter: 0.05 },
  demolition: { file: 'demolition.mp3', gain: 0.85, maxDur: 1.6, fade: 0.45, jitter: 0.03 },
  boostStart: { file: 'boost-start.mp3', gain: 0.55, maxDur: 0.5, fade: 0.15, jitter: 0.03 },
  wall: { file: 'wall-hit.mp3', gain: 1.6, maxDur: 0.5, fade: 0.15, jitter: 0.06 },
  passBy: { file: 'pass-by.mp3', gain: 1.05, maxDur: 0.6, fade: 0.2, jitter: 0.04 },
  sonicBoom: { file: 'sonic-boom.mp3', gain: 1.6, maxDur: 1.6, fade: 0.45, jitter: 0.02 },
  missileLaunch: { file: 'missile-launch.mp3', gain: 1.05, maxDur: 0.6, fade: 0.2, jitter: 0.04 },
  // The recording runs 2 s; the synthesized pad zing is ~0.2 s (~0.5 s for a big pad).
  boostPad: { file: 'boost-pad.mp3', gain: 0.85, maxDur: 0.6, fade: 0.25, jitter: 0.03 },
};

/** Fetches the files early and decodes them into an AudioContext later. */
export class SampleBank {
  constructor(manifest = SAMPLES, baseUrl = 'assets/sfx/') {
    this.manifest = manifest;
    this.baseUrl = baseUrl;
    this._bytes = new Map(); // name -> Promise<ArrayBuffer|null>
    this.buffers = Object.create(null); // name -> AudioBuffer (decoded and usable)
    this._decoding = null;
    this._ctx = null;
  }

  /** Start downloading every file (idempotent, never throws). */
  fetchAll(fetcher = typeof fetch === 'function' ? fetch : null) {
    if (!fetcher || this._bytes.size) return;
    for (const [name, s] of Object.entries(this.manifest)) {
      const p = Promise.resolve()
        .then(() => fetcher(this.baseUrl + s.file))
        .then((r) => (r && r.ok ? r.arrayBuffer() : null))
        .catch(() => null);
      this._bytes.set(name, p);
    }
  }

  /** Decode everything fetched into `ctx`. Resolves when done (failures are skipped). */
  decode(ctx) {
    if (!ctx || typeof ctx.decodeAudioData !== 'function') return Promise.resolve(this.buffers);
    if (this._decoding && this._ctx === ctx) return this._decoding;
    this._ctx = ctx;
    const jobs = [];
    for (const [name, bytesP] of this._bytes) {
      jobs.push(
        bytesP
          .then((bytes) => {
            if (!bytes || !bytes.byteLength) return;
            // decodeAudioData detaches the buffer it's given, so keep the download intact.
            return new Promise((res) => {
              let done = false;
              const ok = (buf) => { if (!done) { done = true; if (buf && buf.length) this.buffers[name] = buf; res(); } };
              const fail = () => { if (!done) { done = true; res(); } };
              try {
                const p = ctx.decodeAudioData(bytes.slice(0), ok, fail);
                if (p && p.then) p.then(ok, fail);
              } catch (e) {
                fail();
              }
            });
          })
          .catch(() => {}),
      );
    }
    this._decoding = Promise.all(jobs).then(() => {
      const n = this.loaded().length;
      if (typeof console !== 'undefined' && !this._quiet) console.info(`[sfx] ${n}/${this._bytes.size} recorded effects ready`);
      return this.buffers;
    });
    return this._decoding;
  }

  /** Names that have a decoded buffer. */
  loaded() {
    return Object.keys(this.buffers);
  }
}
