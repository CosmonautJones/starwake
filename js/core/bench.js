// Starwake: frame-time measurement, the benchmark lap and dynamic resolution.
//
// Nothing here touches the DOM, so the stats and the resolution controller run in Node too
// (tools/bench-sim.mjs). The GPU timer needs a real WebGL 2 context and quietly turns itself
// off where the browser doesn't offer EXT_disjoint_timer_query_webgl2.

/** Value at fraction p (0..1) of an ascending array. */
export function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
  return sorted[i];
}

const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);

/**
 * Sums up a run of frames. Each sample: { ms (frame interval), update, render, gpu|null, calls, tris }.
 * "1% low" is the frame rate of the slowest 1% of frames, the usual stutter number.
 */
export function summarize(samples) {
  const n = samples.length;
  if (!n) return null;
  const ms = samples.map((s) => s.ms).sort((a, b) => a - b);
  const total = ms.reduce((s, v) => s + v, 0);
  const worst = ms.slice(Math.max(0, n - Math.max(1, Math.ceil(n * 0.01))));
  const median = percentile(ms, 0.5);
  const gpu = samples.map((s) => s.gpu).filter((v) => v != null);
  return {
    frames: n,
    seconds: total / 1000,
    avgFps: (n * 1000) / total,
    low1Fps: 1000 / mean(worst),
    p50Ms: median,
    p95Ms: percentile(ms, 0.95),
    p99Ms: percentile(ms, 0.99),
    worstMs: ms[n - 1],
    // A hitch is a frame that took more than twice the usual frame (and at least 25 ms).
    hitches: ms.filter((v) => v > Math.max(25, median * 2)).length,
    updateMs: mean(samples.map((s) => s.update)),
    renderMs: mean(samples.map((s) => s.render)),
    gpuMs: gpu.length ? mean(gpu) : null,
    gpuP95Ms: gpu.length ? percentile(gpu.sort((a, b) => a - b), 0.95) : null,
    calls: Math.round(mean(samples.map((s) => s.calls || 0))),
    tris: Math.round(mean(samples.map((s) => s.tris || 0))),
  };
}

/** One benchmark run: records frames for a fixed time once begin() is called. */
export class Bench {
  constructor({ seconds = 40, info = {} } = {}) {
    this.seconds = seconds;
    this.info = info; // course, quality, resolution, GPU name and so on, for the report
    this.samples = [];
    this.startedAt = null;
    this.elapsed = 0;
    this.done = false;
    this.hitchLog = []; // each hitch: when, how long, what was new on the GPU, what just happened
    this.events = []; // recent race events { t, type }
    this.ema = null;
    this.prev = null; // last frame's GPU resource counts
    this.compiled = 0; this.uploads = 0; // shaders and buffers/textures that first appeared mid-run
  }
  begin() { this.startedAt = 0; }
  /** A race event (explosion, boost, set-piece…), kept briefly so a hitch can name its cause. */
  event(type) {
    if (!this.running) return;
    this.events.push({ t: this.elapsed, type });
    if (this.events.length > 64) this.events.shift();
  }
  get running() { return this.startedAt != null && !this.done; }
  get progress() { return this.startedAt == null ? 0 : Math.min(1, this.elapsed / this.seconds); }
  /** Adds one frame; returns true on the frame that completes the run. */
  frame(sample) {
    if (!this.running) return false;
    // A tab switch or a long stall isn't the renderer's fault: leave it out.
    if (sample.ms > 250) return false;
    this.samples.push(sample);
    this.elapsed += sample.ms / 1000;
    // New shader programs, buffers or textures mid-run are the usual cause of a one-off stall.
    const cur = { programs: sample.programs ?? 0, geometries: sample.geometries ?? 0, textures: sample.textures ?? 0 };
    const prev = this.prev || cur;
    const fresh = {
      programs: Math.max(0, cur.programs - prev.programs),
      geometries: Math.max(0, cur.geometries - prev.geometries),
      textures: Math.max(0, cur.textures - prev.textures),
    };
    this.prev = cur;
    this.compiled += fresh.programs;
    this.uploads += fresh.geometries + fresh.textures;
    const base = this.ema ?? sample.ms;
    if (sample.ms > Math.max(25, base * 2)) {
      const since = this.elapsed - 0.35;
      this.hitchLog.push({
        at: this.elapsed, ms: sample.ms, ...fresh,
        events: [...new Set(this.events.filter((e) => e.t >= since).map((e) => e.type))],
      });
    } else {
      this.ema = this.ema == null ? sample.ms : this.ema + (sample.ms - this.ema) * 0.05;
    }
    if (this.elapsed >= this.seconds) { this.done = true; return true; }
    return false;
  }
  report() {
    const r = summarize(this.samples);
    if (r) { r.hitchLog = this.hitchLog.slice(); r.compiled = this.compiled; r.uploads = this.uploads; }
    return r;
  }
}

/** The report as plain lines, for the Copy button and the console. */
export function reportText(r, info = {}) {
  if (!r) return 'Benchmark: no frames recorded.';
  const f = (v, d = 1) => (v == null ? 'n/a' : v.toFixed(d));
  const tris = r.tris >= 1e6 ? `${(r.tris / 1e6).toFixed(2)}M` : `${Math.round(r.tris / 1000)}k`;
  return [
    `Starwake ${info.version || ''} benchmark · ${info.course || ''} · ${info.quality || ''} quality · ${info.size || ''}`.replace(/\s+/g, ' ').trim(),
    `Average ${Math.round(r.avgFps)} fps · 1% low ${Math.round(r.low1Fps)} fps · 99th percentile ${f(r.p99Ms)} ms · worst ${f(r.worstMs)} ms · ${r.hitches} hitches`,
    `CPU: update ${f(r.updateMs, 2)} ms · render ${f(r.renderMs, 2)} ms · GPU ${r.gpuMs == null ? 'not measurable in this browser' : `${f(r.gpuMs, 2)} ms (95th ${f(r.gpuP95Ms, 2)} ms)`}`,
    `${r.calls} draw calls · ${tris} triangles · ${r.frames} frames over ${f(r.seconds, 1)} s`,
    r.compiled != null ? `Mid-run: ${r.compiled} shaders compiled, ${r.uploads} buffers or textures uploaded${info.prewarm ? ` · prewarm ${info.prewarm}` : ''}` : '',
    ...(r.hitchLog || []).slice(0, 10).map(hitchLine),
    info.gpu ? `Graphics: ${info.gpu}` : '',
  ].filter(Boolean).join('\n');
}

/** One hitch as a line: "Hitch at 12.3 s: 84 ms · 2 new shaders · after explosion, debris". */
export function hitchLine(h) {
  const parts = [`Hitch at ${h.at.toFixed(1)} s: ${Math.round(h.ms)} ms`];
  if (h.programs) parts.push(`${h.programs} new shader${h.programs > 1 ? 's' : ''}`);
  const up = (h.geometries || 0) + (h.textures || 0);
  if (up) parts.push(`${up} upload${up > 1 ? 's' : ''}`);
  if (h.events?.length) parts.push(`after ${h.events.join(', ')}`);
  return parts.join(' · ');
}

/**
 * Dynamic resolution: trims the render scale in heavy moments so the frame rate holds, and
 * gives it back when there's room. Changes are rare and stepped (each one re-allocates the
 * post-processing buffers), and after a change the next few frames aren't judged.
 *
 * Going up is the risky direction. With a GPU timer it only steps up when the GPU has clear
 * room. Without one it probes: tries one step up, and if that drops the frame rate it backs
 * off and waits twice as long before the next try (up to 30 s).
 */
export class DynamicResolution {
  constructor({ targetFps = 60, min = 0.65, max = 1, down = 0.1, up = 0.05 } = {}) {
    this.budget = 1000 / targetFps;
    this.min = min; this.max = max; this.downStep = down; this.upStep = up;
    this.reset();
  }
  reset() {
    this.scale = this.max;
    this.ema = this.budget * 0.8;
    this.gpuEma = null;
    this.slowFor = 0; this.fastFor = 0;
    this.settle = 0.5; // seconds left before frames count again
    this.probeWait = 4; // seconds of headroom wanted before a blind step up
    this.sinceUp = Infinity;
    this.probing = false; // a blind step up that hasn't proved itself yet
    this.changes = 0;
  }
  /**
   * Feed one frame. frameMs is the frame interval, gpuMs the measured GPU time (or null).
   * Returns the new scale when it changes, otherwise null.
   */
  update(frameMs, gpuMs = null) {
    if (frameMs > 250) return null; // stall, tab switch, loading: ignore
    const dt = frameMs / 1000;
    this.sinceUp += dt;
    if (this.probing && this.sinceUp > 2) { this.probing = false; this.probeWait = 4; } // it held: probe freely again
    if (this.settle > 0) { this.settle -= dt; return null; }
    this.ema += (frameMs - this.ema) * 0.08;
    if (gpuMs != null) this.gpuEma = this.gpuEma == null ? gpuMs : this.gpuEma + (gpuMs - this.gpuEma) * 0.08;

    const slow = this.ema > this.budget * 1.2; // under about 50 fps
    this.slowFor = slow ? this.slowFor + dt : 0;
    if (this.slowFor > 0.75 && this.scale > this.min + 1e-6) {
      if (this.probing) {
        // That step up was one too far: go back to where it held, and wait longer next time.
        this.probing = false;
        this.probeWait = Math.min(30, this.probeWait * 2);
        return this._set(this.scale - this.upStep);
      }
      return this._set(this.scale - this.downStep);
    }

    const roomy = this.gpuEma != null ? this.gpuEma < this.budget * 0.6 : this.ema < this.budget * 1.05;
    this.fastFor = roomy && !slow ? this.fastFor + dt : 0;
    const wait = this.gpuEma != null ? 2 : this.probeWait;
    if (this.fastFor > wait && this.scale < this.max - 1e-6) {
      this.sinceUp = 0;
      this.probing = this.gpuEma == null;
      return this._set(this.scale + this.upStep);
    }
    return null;
  }
  _set(v) {
    const next = Math.round(Math.min(this.max, Math.max(this.min, v)) * 100) / 100;
    if (next === this.scale) return null;
    this.scale = next;
    this.slowFor = 0; this.fastFor = 0;
    this.settle = 0.4;
    this.ema = this.budget * 0.9; // judge the new scale on its own frames
    this.changes++;
    return next;
  }
}

/**
 * GPU time per frame from EXT_disjoint_timer_query_webgl2. Results arrive a frame or two late;
 * latest holds the newest one. Wraps the whole frame's draw, so post-processing counts too.
 */
export class GpuTimer {
  constructor(gl) {
    this.gl = gl;
    this.ext = gl?.getExtension?.('EXT_disjoint_timer_query_webgl2') || null;
    this.pending = [];
    this.pool = [];
    this.active = null;
    this.latest = null;
  }
  get available() { return !!this.ext; }
  begin() {
    if (!this.ext || this.active || this.pending.length > 4) return;
    const q = this.pool.pop() || this.gl.createQuery();
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.active = q;
  }
  end() {
    if (!this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
  }
  /** Collects finished queries; returns a GPU time in ms that arrived since the last poll, or null. */
  poll() {
    if (!this.ext) return null;
    const gl = this.gl;
    // A disjoint event (clock change, power state) spoils every query in flight.
    const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT);
    let fresh = null;
    while (this.pending.length) {
      const q = this.pending[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      this.pending.shift();
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
      if (!disjoint) fresh = ns / 1e6;
      this.pool.push(q);
    }
    if (fresh != null) this.latest = fresh;
    return fresh;
  }
}

/** The graphics card's name, where the browser shares it. */
export function gpuName(gl) {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    // ANGLE wraps it as "ANGLE (Vendor, Card Direct3D11 ...)": keep the card.
    const m = /ANGLE \([^,]*,\s*([^,(]+?)(?:\s+Direct3D|\s+\(|,|\))/.exec(name || '');
    return (m ? m[1] : name || '').trim();
  } catch { return ''; }
}
