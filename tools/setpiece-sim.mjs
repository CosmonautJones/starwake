// Headless check of the course set-pieces (js/flight/setpieces.js).
//  1. Course data: only known set-pieces, each sitting on the prop it plays on (a wreck for a
//     freighter breach, a station for a salute).
//  2. Timing at steady speeds: each plays only on the final lap, exactly once, and lands just
//     before you get there (so you fly past the blast or through the salute, not late).
//  3. Real flying: AI pilots race every course with a set-piece, and each one's own show plays
//     on their final lap while they are close to it.
// Run: node tools/setpiece-sim.mjs
import { COURSES, courseDefById } from '../js/flight/courseDefs.js';
import { Course } from '../js/flight/course.js';
import { SpaceWorld } from '../js/flight/world.js';
import { ShipSim } from '../js/flight/ship.js';
import { FlightAI } from '../js/flight/ai.js';
import { PRESETS, computeStats } from '../js/craft/parts.js';
import { setpiecesFor, createSetpieces, FreighterBreach, FREIGHTER, StationSalute, SALUTE } from '../js/flight/setpieces.js';

let bad = 0;
const fail = (msg) => { console.log(`  !! ${msg}`); bad++; };

// ---- 1. course data
console.log('Course set-pieces');
for (const def of COURSES) {
  const raw = def.setpieces || [];
  const known = setpiecesFor(def);
  if (raw.length !== known.length) fail(`${def.name}: ${raw.length - known.length} unknown or malformed set-piece(s)`);
  if (!known.length) continue;
  const course = new Course(def);
  const world = new SpaceWorld(course);
  for (const sp of known) {
    const gap = (u) => Math.min(Math.abs(u - sp.at), 1 - Math.abs(u - sp.at));
    if (sp.kind === 'stationSalute') {
      const st = (def.features || []).find((f) => f.type === 'station' && gap(f.at) <= 0.01);
      console.log(`  ${def.name}: ${sp.kind} at ${sp.at.toFixed(2)}${st ? ', on the station' : ''}`);
      if (!st) fail(`${def.name}: ${sp.kind} at ${sp.at} has no station within 0.01 of the lap`);
      continue;
    }
    const wrecks = world.items.filter((it) => it.type === 'wreck' && it.u != null);
    const near = wrecks.find((it) => gap(it.u) <= 0.05);
    console.log(`  ${def.name}: ${sp.kind} at ${sp.at.toFixed(2)}${near ? `, freighter ${Math.round(near.pos.distanceTo(course.pointAt(near.u)))} m off the line` : ''}`);
    if (!near) fail(`${def.name}: ${sp.kind} at ${sp.at} has no wreck within 0.05 of the lap`);
  }
}
if (!setpiecesFor(courseDefById('shatter')).length) fail('Shatterfield lost its freighter breach');
if (setpiecesFor({ setpieces: [{ kind: 'nope', at: 0.2 }, { kind: 'freighterBreach' }] }).length) fail('unknown or malformed set-pieces should be ignored');

// ---- 2. timing at steady speeds
console.log('\nSteady-speed timing (3 laps, freighter at 0.36)');
const L = 6600, DT = 1 / 60;
for (const speed of [30, 60, 120, 200, 320]) {
  const sp = new FreighterBreach({ at: 0.36, laps: 3, length: L });
  let dist = 0, t = 0, alarmAt = null, blastAt = null, pops = 0, alarms = 0, blasts = 0, earlyLap = false;
  const abreast = (2 + 0.36) * L / speed;
  while (dist < 3 * L + 400) {
    const lap = Math.floor(dist / L), lapFrac = dist / L - lap;
    for (const b of sp.update(DT, { lap, lapFrac, speed, racing: true, finished: dist >= 3 * L })) {
      if (b.type === 'alarm') { alarms++; alarmAt = t; if (lap < 2) earlyLap = true; }
      if (b.type === 'pop') pops++;
      if (b.type === 'blast') { blasts++; blastAt = t; }
    }
    dist += speed * DT; t += DT;
  }
  for (let k = 0; k < 2000; k++) sp.update(DT, null);
  const lead = abreast - blastAt;
  console.log(`  ${String(speed).padStart(3)} m/s: alarm ${(abreast - alarmAt).toFixed(2)} s out, blast ${lead.toFixed(2)} s before abreast, ${pops} charges, ends ${sp.phase}`);
  if (alarms !== 1 || blasts !== 1) fail(`${speed} m/s: ${alarms} alarms, ${blasts} blasts (want 1 each)`);
  if (earlyLap) fail(`${speed} m/s: fired before the final lap`);
  if (pops !== FREIGHTER.pops.length) fail(`${speed} m/s: ${pops} charges (want ${FREIGHTER.pops.length})`);
  if (lead < 0 || lead > (speed < FREIGHTER.minSpeed ? 2.5 : 0.8)) fail(`${speed} m/s: blast ${lead.toFixed(2)} s before abreast is off`);
  if (sp.phase !== 'done') fail(`${speed} m/s: never finished burning`);
}
// Not racing (intro, replay) or already past it: no show.
{
  const sp = new FreighterBreach({ at: 0.36, laps: 1, length: L });
  sp.update(DT, { lap: 0, lapFrac: 0.35, speed: 150, racing: false });
  sp.update(DT, { lap: 0, lapFrac: 0.45, speed: 150, racing: true });
  if (sp.phase !== 'idle') fail('fired while not racing or after passing the freighter');
  sp.update(DT, { lap: 0, lapFrac: 0.3, speed: 150, racing: true, finished: true });
  if (sp.phase !== 'idle') fail('fired for a ship that had finished');
}

console.log('\nSteady-speed timing, station salute (3 laps, station at 0.31)');
for (const speed of [30, 60, 120, 200, 320]) {
  const sp = new StationSalute({ at: 0.31, laps: 3, length: L });
  let dist = 0, t = 0, startAt = null, starts = 0, shells = 0, earlyLap = false;
  const abreast = (2 + 0.31) * L / speed;
  while (dist < 3 * L + 400) {
    const lap = Math.floor(dist / L), lapFrac = dist / L - lap;
    for (const b of sp.update(DT, { lap, lapFrac, speed, racing: true, finished: dist >= 3 * L })) {
      if (b.type === 'start') { starts++; startAt = t; if (lap < 2) earlyLap = true; }
      if (b.type === 'shell') shells++;
    }
    dist += speed * DT; t += DT;
  }
  for (let k = 0; k < 2000; k++) sp.update(DT, null);
  const lead = abreast - startAt;
  console.log(`  ${String(speed).padStart(3)} m/s: first shell ${lead.toFixed(2)} s before the station, ${shells} shells, ends ${sp.phase}`);
  if (starts !== 1) fail(`salute ${speed} m/s: started ${starts} times (want 1)`);
  if (earlyLap) fail(`salute ${speed} m/s: fired before the final lap`);
  if (shells !== SALUTE.shells) fail(`salute ${speed} m/s: ${shells} shells (want ${SALUTE.shells})`);
  if (lead < 0 || lead > (speed < SALUTE.minSpeed ? 3.5 : SALUTE.lead + 0.05)) fail(`salute ${speed} m/s: started ${lead.toFixed(2)} s before the station`);
  if (sp.phase !== 'done') fail(`salute ${speed} m/s: never finished`);
}

// ---- 3. real flying on every course with a set-piece
const LAPS = 2;
for (const def of COURSES) {
  if (!setpiecesFor(def).length) continue;
  console.log(`\nAI on ${def.name} (${LAPS} laps)`);
  const course = new Course(def);
  const world = new SpaceWorld(course);
  const at = setpiecesFor(def)[0].at;
  const salute = setpiecesFor(def)[0].kind === 'stationSalute';
  const ships = PRESETS.map((d, i) => {
    const sim = new ShipSim(course, computeStats(d).physics, course.gridSlot(i), d.id);
    const ship = { id: d.id, name: d.name, sim, connected: true };
    ship.ai = new FlightAI(ship, world, { skill: 'normal', seed: i + 3 });
    ship.sp = createSetpieces(def, { laps: LAPS, length: course.length })[0];
    ship.log = { alarm: null, blast: null, blastFrac: null };
    return ship;
  });
  const STEP = 1 / 120;
  let t = 0;
  while (t < 300 && ships.some((s) => !s.sim.finished)) {
    const lead = Math.max(...ships.map((s) => s.sim.progress()));
    for (const s of ships) {
      if (!s.sim.finished) {
        s.sim.step(STEP, s.ai.think(STEP, ships, lead), { world, racing: true, raceTime: t });
        for (const e of s.sim.events) if (e.type === 'lap' && s.sim.lap >= LAPS) { s.sim.finished = true; s.finishTime = t; }
        s.sim.events.length = 0;
      }
      const f = s.sim, lapFrac = Math.min(1, Math.max(0, f.dist / course.length - f.lap));
      for (const b of s.sp.update(STEP, { lap: f.lap, lapFrac, speed: Math.max(0, f.forwardSpeed), racing: true, finished: f.finished })) {
        // alarm = the show starts; blast = its big moment (the reactor, or the first shell)
        if (b.type === 'alarm' || b.type === 'start') s.log.alarm = { lap: f.lap, frac: lapFrac };
        if (b.type === 'blast' || (b.type === 'shell' && b.index === 0)) { s.log.blast = { lap: f.lap, frac: lapFrac }; }
      }
    }
    world.update(STEP, ships.map((s) => ({ id: s.id, pos: s.sim.pos, dead: s.sim.dead, radius: s.sim.p.radius, local: true })));
    world.events.length = 0;
    t += STEP;
  }
  for (const s of ships) {
    const { alarm, blast } = s.log;
    const metres = blast ? Math.round((at - blast.frac) * course.length) : null;
    const what = salute ? 'first shell' : 'blast', where = salute ? 'station' : 'freighter';
    console.log(`  ${s.name.padEnd(6)} ${alarm ? `started on lap ${alarm.lap + 1} at ${alarm.frac.toFixed(3)}` : 'never started'}, ${blast ? `${what} ${metres} m before the ${where}` : `no ${what}`}`);
    if (!alarm || !blast) { fail(`${def.name} ${s.name}: the set-piece never fired`); continue; }
    if (alarm.lap !== LAPS - 1 || blast.lap !== LAPS - 1) fail(`${def.name} ${s.name}: fired on lap ${alarm.lap + 1}, not the final lap`);
    if (metres < -60 || metres > 500) fail(`${def.name} ${s.name}: ${what} ${metres} m before the ${where} is too far off`);
  }
}

console.log(bad ? `\n${bad} set-piece problem(s)` : '\nSet-pieces OK');
process.exit(bad ? 1 : 0);
