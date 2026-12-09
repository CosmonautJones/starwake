// Checks best-lap ghosts and shareable ghost links:
//   - a real AI race on a real course, recorded by GhostRun, yields a one-lap ghost of its best
//     lap whose length matches the lap time;
//   - re-flying the same race against that lap ghost, the ghost sits on the ship during that lap
//     and the live delta reads about zero, and the ghost restarts each lap;
//   - a ghost survives the trip through a link (compressed and raw) unchanged, a 40-second lap
//     makes a link of a sensible size, and broken, tampered or oversized links are refused.
//
//   node tools/ghost-link-sim.mjs [courseId]

import * as THREE from 'three';
import { getCourseDef } from '../js/flight/courseDefs.js';
import { Course } from '../js/flight/course.js';
import { SpaceWorld } from '../js/flight/world.js';
import { ShipSim } from '../js/flight/ship.js';
import { FlightAI } from '../js/flight/ai.js';
import { PRESETS, computeStats } from '../js/craft/parts.js';
import { decodeGhost, LAP_GHOST, ghostSetting, GHOST_HZ } from '../js/flight/ghost.js';
import { encodeGhostLink, decodeGhostLink, ghostLinkUrl, ghostParam, cleanPilot } from '../js/flight/ghostLink.js';
import { GhostRun } from '../js/space/ghostView.js';

const courseId = process.argv[2] || 'corona';
const LAPS = 2;
const DT = 1 / 120, LIMIT = 300;
let fails = 0;
const check = (ok, msg) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };

/** A solo AI race with the same seed every time, so two runs fly the same line. */
function race(def, onStep) {
  const course = new Course(def);
  const world = new SpaceWorld(course);
  const d = PRESETS[0];
  const sim = new ShipSim(course, computeStats(d).physics, course.gridSlot(0), 'p0');
  const e = { id: 'p0', index: 0, design: d, sim, connected: true, input: {}, finishTime: null };
  e.ai = new FlightAI(e, world, { skill: 'hard', seed: 7 });
  let t = 0;
  while (t < LIMIT && e.finishTime == null) {
    e.input = e.ai.think(DT, [e], 0);
    e.input.fire = false; e.input.missile = false;
    sim.step(DT, e.input, { world, racing: true, raceTime: t });
    for (const ev of sim.events) if (ev.type === 'lap' && sim.lap >= LAPS && e.finishTime == null) { sim.finished = true; e.finishTime = t; }
    sim.events.length = 0;
    world.update(DT, [{ id: e.id, pos: sim.pos, dead: sim.dead, radius: sim.p.radius, local: true }]);
    world.events.length = 0;
    t += DT;
    onStep(e, course);
  }
  return e;
}

const def = getCourseDef(courseId);
console.log(`Best-lap ghost + ghost link check on ${def.name}, ${LAPS} laps`);
const scene = new THREE.Scene();

// ---------------------------------------------------------------- 1. record a best lap
const L = new Course(def).length;
const run = new GhostRun(scene, { saved: null, mode: 'lap', courseId: def.id, laps: LAPS, design: PRESETS[0], lapLength: L });
const p1 = race(def, (e) => run.step(DT, e));
check(p1.finishTime != null, `pilot finished in ${p1.finishTime?.toFixed(2)} s, laps ${p1.sim.lapTimes.map((t) => t.toFixed(2)).join(', ')}`);
if (p1.finishTime == null) process.exit(1);
const g = run.flushLap(); // the race ended on the finish step: no samples past the line
check(!!g && g.laps === LAP_GHOST && g.course === def.id, 'finishing produces a one-lap ghost for the course');
if (!g) process.exit(1);
const best = Math.min(...p1.sim.lapTimes);
const bestK = p1.sim.lapTimes.indexOf(best);
const tr = decodeGhost(JSON.parse(JSON.stringify(g)));
check(!!tr, 'the lap ghost decodes after a JSON round trip');
check(Math.abs(g.time - best) < 6e-4, `its time is the best lap, ${best.toFixed(3)} s (lap ${bestK + 1})`);
check(tr.lead >= 0 && tr.lead < 1 / GHOST_HZ + 1e-6, `the line is crossed inside its first sample (lead ${tr.lead.toFixed(4)} s)`);
check(Math.abs(tr.duration - tr.lead - best) < 2 / GHOST_HZ + 0.02, `it covers the lap: ${(tr.duration - tr.lead).toFixed(2)} s of track for a ${best.toFixed(2)} s lap`);
check(Math.abs(tr.distAt(tr.lead)) < 5, `course distance starts on the line (${tr.distAt(tr.lead).toFixed(2)} m)`);
{
  // A finishing lap can stop a sample short of the line (the race ends there); otherwise it reaches it on time.
  const tl = tr.timeAtDist(L);
  if (tl != null) check(Math.abs(tl - tr.lead - best) < 0.05, `it reaches the line again at the lap time (${(tl - tr.lead).toFixed(3)} s)`);
  else check(L - tr.reach[tr.n - 1] < 30, `it ends at the finish line (${(L - tr.reach[tr.n - 1]).toFixed(1)} m short)`);
}
const kb = JSON.stringify(g).length / 1024;
check(kb < 20, `stored size ${kb.toFixed(1)} KB`);

// ---------------------------------------------------------------- 2. race the lap ghost
// The same seed flies the same line, so on the recorded lap the ghost should sit on the ship.
const vs = new GhostRun(scene, { saved: g, mode: 'lap', courseId: def.id, laps: LAPS, design: PRESETS[1], lapLength: L });
check(!!vs.track && !!vs.view, 'a saved lap ghost loads for any lap count on its course');
const wrongCourse = new GhostRun(scene, { saved: g, mode: 'lap', courseId: 'not-this-one', laps: LAPS, design: PRESETS[1], lapLength: L });
check(!wrongCourse.track, 'a lap ghost from another course is ignored');
const asRace = new GhostRun(scene, { saved: g, mode: 'race', courseId: def.id, laps: LAPS, design: PRESETS[1], lapLength: L });
check(!asRace.track, 'a lap ghost is not used as a whole-race ghost');
const deltas = [];
let maxGap = 0, maxDelta = 0, samples = 0, preShown = false, restarts = 0, lastT = Infinity;
const pos = new THREE.Vector3(), quat = new THREE.Quaternion();
const p2 = race(def, (e) => {
  vs.step(DT, e);
  const t = vs.ghostTime();
  if (e.sim.started === false && t >= 0) preShown = true;
  if (t >= 0 && t + 0.5 < lastT && lastT !== Infinity) restarts++;
  if (t >= 0) lastT = t;
  if (e.sim.started && e.sim.lap === bestK && e.finishTime == null) {
    const tl = vs.clock - vs.lapClock0;
    if (tl > 1 && tl < best - 0.5 && vs.track.sample(t, pos, quat)) {
      maxGap = Math.max(maxGap, pos.distanceTo(e.sim.pos));
      const d = vs.delta(e.sim);
      if (d != null) { maxDelta = Math.max(maxDelta, Math.abs(d)); deltas.push(Math.abs(d)); samples++; }
    }
  }
});
check(p2.finishTime != null && Math.abs(p2.finishTime - p1.finishTime) < 1e-9, 'the re-run is identical (deterministic)');
check(!preShown, 'the lap ghost waits until you cross the start line');
check(samples > 100, `compared ${samples} steps on the recorded lap`);
check(maxGap < 6, `on the recorded lap the ghost flies on the ship (largest gap ${maxGap.toFixed(2)} m)`);
{
  // Distance-based, like the whole-race ghost: a ship bouncing back off a wall briefly reads behind
  // the place it first reached, so look at the typical reading and allow short blips.
  deltas.sort((a, b) => a - b);
  const p95 = deltas[Math.floor(deltas.length * 0.95)] ?? Infinity;
  check(p95 < 0.05 && maxDelta < 0.5, `and the live delta reads about zero (95th percentile ${p95.toFixed(3)} s, largest ${maxDelta.toFixed(3)} s)`);
}
check(restarts >= LAPS - 1, `the ghost restarts at the line each lap (${restarts} restart${restarts === 1 ? '' : 's'})`);
check(vs.ghostTime() < 0, 'after the finish the lap ghost bows out');
check(vs.final != null && Math.abs(vs.final) < 1e-3, `finish delta compares best laps (${vs.final?.toFixed(4)} s)`);

// ---------------------------------------------------------------- 3. links
const cmp = (a, b) => a && b && a.n === b.n && a.time === b.time && a.lead === b.lead && a.course === b.course
  && a.pos.every((v, i) => v === b.pos[i]) && a.dist.every((v, i) => v === b.dist[i]) && a.quat.every((v, i) => v === b.quat[i]);
const link = await encodeGhostLink(g, { pilot: 'Mara' });
check(typeof link === 'string' && link[0] === 'z', `links are compressed (${link?.length} characters for a ${best.toFixed(1)} s lap)`);
const back = await decodeGhostLink(link);
check(back && back.pilot === 'Mara' && cmp(decodeGhost(back.ghost), tr), 'a ghost survives the link unchanged, with its pilot');
check(back && back.ghost.design && back.ghost.design.body === PRESETS[0].body, 'the craft design travels with it');
const url = await ghostLinkUrl(g, { pilot: 'Mara', href: 'https://example.test/starwake/?quick=race#old' });
check(url && url.startsWith('https://example.test/starwake/?quick=race#ghost=z') && ghostParam(url) === link, 'ghostLinkUrl puts it in the fragment and ghostParam reads it back');
check(ghostParam('#foo=1&ghost=abc') === 'abc' && ghostParam('#nothing') === null && ghostParam('') === null, 'ghostParam finds #ghost= among other fragment parts');

// Raw (no CompressionStream) links still work.
const CS = globalThis.CompressionStream, DS = globalThis.DecompressionStream;
globalThis.CompressionStream = undefined; globalThis.DecompressionStream = undefined;
const rawLink = await encodeGhostLink(g, { pilot: 'Mara' });
const rawBack = await decodeGhostLink(rawLink);
check(rawLink?.[0] === 'r' && cmp(decodeGhost(rawBack?.ghost), tr), `without CompressionStream the link is raw and still works (${rawLink?.length} characters)`);
check((await decodeGhostLink(link)) === null, 'a compressed link is refused (not crashed on) where it cannot be inflated');
globalThis.CompressionStream = CS; globalThis.DecompressionStream = DS;
check(link.length < rawLink.length * 0.9, `compression helps (${Math.round((1 - link.length / rawLink.length) * 100)}% smaller)`);

// A 40-second lap stays a shareable size.
const per = link.length / best;
check(per * 40 < 12000, `a 40 s lap makes about a ${(per * 40 / 1024).toFixed(1)} KB link`);

// Things that must be refused.
async function relink(edit, pilot = 'X') {
  const zipped = await encodeGhostLink(g, { pilot });
  const raw = await (async () => {
    const b = Uint8Array.from(atob(zipped.slice(1).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((zipped.length - 1 + 3) % 4)), (c) => c.charCodeAt(0));
    const ds = new DecompressionStream('deflate-raw');
    const out = new Response(new Blob([b]).stream().pipeThrough(ds));
    return new Uint8Array(await out.arrayBuffer());
  })();
  const hl = (raw[0] << 8) | raw[1];
  const head = JSON.parse(new TextDecoder().decode(raw.subarray(2, 2 + hl)));
  const body = raw.subarray(2 + hl);
  const r = edit(head, body) || {};
  const h2 = new TextEncoder().encode(JSON.stringify(r.head || head));
  const b2 = r.body || body;
  const out = new Uint8Array(2 + h2.length + b2.length);
  out[0] = h2.length >> 8; out[1] = h2.length & 255; out.set(h2, 2); out.set(b2, 2 + h2.length);
  let s = ''; for (const c of out) s += String.fromCharCode(c);
  return 'r' + btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const refused = async (name, v) => check((await decodeGhostLink(v)) === null, `refused: ${name}`);
await refused('empty', '');
await refused('not base64', 'z$$$$$$$$$$');
await refused('unknown format', 'q' + link.slice(1));
await refused('garbage after a valid prefix', link.slice(0, 40));
await refused('too long', 'r' + 'A'.repeat(90_000));
await refused('unknown course', await relink((h) => { h.c = 'atlantis'; }));
await refused("the 'daily' alias (not a fixed course)", await relink((h) => { h.c = 'daily'; }));
await refused('missing samples', await relink((h, b) => ({ body: b.subarray(0, b.length - 13) })));
await refused('sample count past the limit', await relink((h) => { h.n = 60 * 1000; }));
await refused('a lap time that does not match the samples', await relink((h) => { h.t = h.t + 30; }));
await refused('silly sample rate', await relink((h) => { h.h = 1000; }));
await refused('bad lead', await relink((h) => { h.l = 5; }));
await refused('wrong link version', await relink((h) => { h.v = 9; }));
await refused('bad origin', await relink((h) => { h.o = [0, 0, 'x', 0]; }));
{
  // Zip bomb: 2 MB of zeros compresses to a few KB; inflating must stop at the cap.
  const cs = new CompressionStream('deflate-raw');
  const z = new Uint8Array(await new Response(new Blob([new Uint8Array(2_000_000)]).stream().pipeThrough(cs)).arrayBuffer());
  let s = ''; for (const c of z) s += String.fromCharCode(c);
  await refused(`zip bomb (${z.length} bytes inflating to 2 MB)`, 'z' + btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
}
const odd = await decodeGhostLink(await relink((h) => { h.p = 'Ma\u0000ra\n<img src=x>' + 'x'.repeat(40); h.s = { body: 'nope', colors: { primary: 'red;}' } }; }));
check(odd && !/[\u0000\n]/.test(odd.pilot) && odd.pilot.length <= 18, `pilot names are cleaned and capped ("${odd?.pilot}"); the screens escape them`);
check(odd && /^#[0-9a-f]{6}$/i.test(odd.ghost.design.colors.primary) && odd.ghost.design.body !== 'nope', 'a bad craft design is normalized');
check(cleanPilot('') === 'A pilot' && cleanPilot('  Jo  ') === 'Jo', 'empty pilot names get a stand-in');

// ---------------------------------------------------------------- 4. settings
check(ghostSetting(true) === 'lap' && ghostSetting(1) === 'lap' && ghostSetting(false) === 'off' && ghostSetting(0) === 'off'
  && ghostSetting('race') === 'race' && ghostSetting('lap') === 'lap' && ghostSetting('off') === 'off', 'old On/Off ghost settings map to Best lap / Off');

console.log(fails ? `ghost-link-sim: ${fails} check(s) failed` : 'ghost-link-sim: all checks passed');
process.exit(fails ? 1 : 0);
