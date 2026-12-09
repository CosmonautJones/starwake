// Checks that ships move evenly on screens whose refresh rate doesn't divide the 120 Hz sim.
// A ship flies a steady curve; frames arrive at 60, 75, 90, 144, 165 and 240 Hz. For each,
// we measure how unevenly the drawn position advances from frame to frame (judder), with and
// without the motion smoother, and check it changes nothing at 60 Hz and snaps across a respawn.
import { Vector3, Quaternion } from '../vendor/three/three.core.js';
import { MotionSmoother, extrapolatePose } from '../js/core/smoothing.js';

const FIXED_DT = 1 / 120;
let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failed++; };

// A ship on a 400 m radius turn at 140 m/s, facing along its path.
function pose(t, sim) {
  const w = 140 / 400, a = w * t;
  sim.pos.set(Math.sin(a) * 400, 0, Math.cos(a) * 400);
  sim.quat.setFromAxisAngle(new Vector3(0, 1, 0), a);
}

function run(hz, smooth, seconds = 4) {
  const sim = { pos: new Vector3(), quat: new Quaternion() };
  const sm = new MotionSmoother(() => ({ pos: new Vector3(), quat: new Quaternion() }));
  sm.enabled = smooth;
  let acc = 0, steps = 0, time = 0;
  pose(0, sim);
  const drawn = [], wantAt = [];
  const frames = Math.round(hz * seconds);
  for (let f = 0; f < frames; f++) {
    const dt = 1 / hz;
    time += dt;
    acc = Math.min(acc + dt, 0.1);
    while (acc >= FIXED_DT) { acc -= FIXED_DT; sm.beforeStep(sim); steps++; pose(steps * FIXED_DT, sim); }
    sm.apply([sim], acc / FIXED_DT);
    drawn.push(sim.pos.clone());
    wantAt.push(time);
    sm.restore();
  }
  // Judder: spread of per-frame movement relative to its mean (0 = perfectly even).
  // The first frames come before any step has been remembered; leave out the start-up.
  drawn.splice(0, 3); wantAt.splice(0, 3);
  const d = [];
  for (let i = 1; i < drawn.length; i++) d.push(drawn[i].distanceTo(drawn[i - 1]));
  const mean = d.reduce((a, b) => a + b, 0) / d.length;
  const sd = Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / d.length);
  // Worst distance between where the ship is drawn and where it truly is at that moment.
  const truth = { pos: new Vector3(), quat: new Quaternion() };
  let lag = 0;
  for (let i = 0; i < drawn.length; i++) { pose(wantAt[i], truth); lag = Math.max(lag, drawn[i].distanceTo(truth.pos)); }
  // The sim must end exactly where it would without smoothing.
  const end = { pos: new Vector3(), quat: new Quaternion() }; pose(steps * FIXED_DT, end);
  return { judder: sd / mean, lag, intact: sim.pos.distanceTo(end.pos) < 1e-9 };
}

for (const hz of [60, 75, 90, 144, 165, 240]) {
  const off = run(hz, false), on = run(hz, true);
  console.log(`  ${String(hz).padStart(3)} Hz: judder ${(off.judder * 100).toFixed(1)}% -> ${(on.judder * 100).toFixed(2)}%, worst offset ${off.lag.toFixed(2)} m -> ${on.lag.toFixed(3)} m`);
  check(on.intact && off.intact, `${hz} Hz: the simulation itself is untouched`);
  if (hz === 60) check(Math.abs(on.judder - off.judder) < 1e-6 && on.judder < 0.01, '60 Hz: already even, and unchanged');
  else check(on.judder < 0.01 && on.judder < off.judder / 10, `${hz} Hz: motion is even (was ${(off.judder * 100).toFixed(0)}% uneven)`);
  check(on.lag <= off.lag + 1e-6 && on.lag < 0.05, `${hz} Hz: drawn within 5 cm of the true position`);
}

// A respawn jumps 300 m in one step: drawn at the new spot, not flung beyond it.
{
  const prev = new Vector3(0, 0, 0), cur = new Vector3(300, 0, 0), q = new Quaternion();
  const op = new Vector3(), oq = new Quaternion();
  check(!extrapolatePose(prev, cur, q, q, 0.6, op, oq) && op.equals(cur), 'a respawn snaps instead of smearing');
}

if (failed) { console.error(`${failed} smoothing check(s) failed`); process.exit(1); }
console.log('smooth-sim: all checks passed');
