// Checks the benchmark stats and the dynamic-resolution controller with made-up frame times.
// A GPU-bound frame costs base * scale^2 (pixels scale with the square), and the display's
// vsync rounds every frame up to a whole number of refreshes.
import { summarize, DynamicResolution, percentile, GpuTimer, reportText, Bench, hitchLine } from '../js/core/bench.js';

let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failed++; };

// ---- stats
{
  const samples = [];
  for (let i = 0; i < 990; i++) samples.push({ ms: 10, update: 1, render: 2, gpu: 5, calls: 300, tris: 1e6 });
  for (let i = 0; i < 10; i++) samples.push({ ms: 50, update: 1, render: 2, gpu: 5, calls: 300, tris: 1e6 });
  const r = summarize(samples);
  check(Math.abs(r.avgFps - 1000 / 10.4) < 0.01, `average fps ${r.avgFps.toFixed(2)} is 96.15`);
  check(Math.round(r.low1Fps) === 20, `1% low ${r.low1Fps.toFixed(1)} fps is the 50 ms frames`);
  check(r.hitches === 10, `${r.hitches} hitches counted`);
  check(r.p50Ms === 10 && r.worstMs === 50, 'median 10 ms, worst 50 ms');
  check(percentile([1, 2, 3, 4, 5], 0.5) === 3, 'percentile picks the middle');
}

const REFRESH = 1000 / 60;
const vsync = (ms) => Math.ceil(ms / REFRESH - 1e-9) * REFRESH;

function run(dr, seconds, base, { gpu = true, refresh = vsync } = {}) {
  let t = 0; let changes = 0; const scales = [];
  while (t < seconds) {
    const gpuMs = base * dr.scale * dr.scale;
    const ms = refresh(gpuMs);
    if (dr.update(ms, gpu ? gpuMs : null) != null) changes++;
    scales.push(dr.scale);
    t += ms / 1000;
  }
  return { changes, scale: dr.scale, scales };
}

for (const gpu of [true, false]) {
  const tag = gpu ? 'with GPU timer' : 'without GPU timer';
  const dr = new DynamicResolution();
  let r = run(dr, 20, 9, { gpu });
  check(r.scale === 1 && r.changes === 0, `${tag}: light load stays at full resolution`);

  dr.reset();
  r = run(dr, 4, 25, { gpu });
  check(r.scale <= 0.8, `${tag}: a 25 ms GPU load drops to ${r.scale} within 4 s`);
  r = run(dr, 60, 25, { gpu });
  check(r.changes <= (gpu ? 0 : 8), `${tag}: then holds steady (${r.changes} changes in a minute, ends at ${r.scale})`);
  check(r.scale >= 0.75, `${tag}: and doesn't drop further than it needs (${r.scale})`);

  r = run(dr, 45, 8, { gpu });
  check(r.scale === 1, `${tag}: when the load lifts it climbs back to full (${r.scale})`);

  dr.reset();
  r = run(dr, 10, 80, { gpu });
  check(r.scale === 0.65, `${tag}: an impossible load bottoms out at the floor (${r.scale})`);
}

// On a 144 Hz screen a 10 ms frame is fine: no reason to cut resolution for a 60 fps target.
{
  const dr = new DynamicResolution();
  const hz144 = (ms) => Math.ceil(ms / (1000 / 144) - 1e-9) * (1000 / 144);
  const r = run(dr, 20, 10, { refresh: hz144, gpu: false });
  check(r.scale === 1 && r.changes === 0, '144 Hz screen at 10 ms stays at full resolution');
}

// Stalls (tab switch, loading) are ignored.
{
  const dr = new DynamicResolution();
  for (let i = 0; i < 50; i++) dr.update(1000, 900);
  check(dr.scale === 1, 'one-second stalls are ignored');
}

// GPU timer against a fake WebGL 2 context: results arrive late, disjoint frames are dropped,
// and a missing extension turns it off.
{
  let id = 0; let disjoint = false; let active = null;
  const ext = { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 };
  const gl = {
    QUERY_RESULT_AVAILABLE: 3, QUERY_RESULT: 4,
    getExtension: (n) => (n === 'EXT_disjoint_timer_query_webgl2' ? ext : null),
    createQuery: () => ({ id: ++id, ready: false, ns: 0 }),
    beginQuery: (_, q) => { if (active) throw new Error('nested query'); active = q; },
    endQuery: () => { active.ns = 4.5e6; active = null; },
    getParameter: (p) => (p === ext.GPU_DISJOINT_EXT ? disjoint : null),
    getQueryParameter: (q, p) => (p === 3 ? q.ready : q.ns),
  };
  const t = new GpuTimer(gl);
  t.begin(); t.end();
  check(t.poll() === null, 'GPU timer: nothing before the result is ready');
  t.pending[0].ready = true;
  check(t.poll() === 4.5 && t.latest === 4.5, 'GPU timer: reads 4.5 ms once ready');
  check(t.poll() === null, 'GPU timer: each result is reported once');
  t.begin(); t.end(); t.pending[0].ready = true; disjoint = true;
  check(t.poll() === null && t.pool.length === 1 && id === 1, 'GPU timer: a disjoint result is dropped and its query reused');
  for (let i = 0; i < 10; i++) { t.begin(); t.end(); }
  check(t.pending.length === 5, 'GPU timer: stops queuing when results back up');
  check(!new GpuTimer({ getExtension: () => null }).available, 'GPU timer: off without the extension');
}

check(reportText(null).includes('no frames'), 'report text copes with an empty run');

// Hitch log: a stall right after an explosion that compiled two shaders is named as such;
// steady frames and events long before a stall are not blamed.
{
  const b = new Bench({ seconds: 5 });
  b.begin();
  let programs = 40, geometries = 100;
  const step = (ms) => b.frame({ ms, update: 1, render: 2, calls: 100, tris: 1000, programs, geometries, textures: 10 });
  for (let i = 0; i < 60; i++) step(16.7);
  b.event('boost');
  for (let i = 0; i < 60; i++) step(16.7);
  b.event('explosion'); b.event('explosion'); b.event('debris');
  programs += 2; geometries += 1;
  step(84);
  for (let i = 0; i < 400 && !b.done; i++) step(16.7);
  const r = b.report();
  check(r.hitchLog.length === 1, 'hitch log: one stall logged among steady frames');
  const h = r.hitchLog[0];
  check(h.programs === 2 && h.geometries === 1 && h.ms === 84, 'hitch log: counts the new shaders and upload on the stalled frame');
  check(h.events.join() === 'explosion,debris', 'hitch log: names recent events once each, not the boost two seconds earlier');
  check(r.compiled === 2 && r.uploads === 1, 'hitch log: totals what was first used mid-run');
  check(hitchLine(h) === 'Hitch at 2.1 s: 84 ms · 2 new shaders · 1 upload · after explosion, debris', 'hitch line reads plainly');
  const text = reportText(r, { prewarm: '57 shaders in 310 ms' });
  check(text.includes('Mid-run: 2 shaders compiled, 1 buffers or textures uploaded · prewarm 57 shaders in 310 ms') && text.includes('Hitch at 2.1 s'), 'report lists the prewarm and each hitch');
  b.event('late');
  check(b.events.at(-1).type !== 'late', 'events after the run are ignored');
}

if (failed) { console.error(`${failed} bench check(s) failed`); process.exit(1); }
console.log('bench-sim: all checks passed');
