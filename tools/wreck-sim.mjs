// How often do racers get wrecked, and by what? A race with hazards at the default level,
// five normal AI and one "player" (the hard AI the autopilot uses, starting from the back),
// on every course over a few seeds. Reports wrecks per lap for the player and the field,
// by cause, and how much fire the player soaks up compared with the AI.
//
// Run: node tools/wreck-sim.mjs [seeds=3] [laps=2] [hazards=0.6] [only course id]
// With --check it fails if wrecks per lap go over the budget below (used by npm test).
import * as THREE from 'three';
import { COURSES } from '../js/flight/courseDefs.js';
import { Course } from '../js/flight/course.js';
import { SpaceWorld } from '../js/flight/world.js';
import { ShipSim } from '../js/flight/ship.js';
import { FlightAI } from '../js/flight/ai.js';
import { WeaponSystem, MISSILE, LASER } from '../js/flight/weapons.js';
import { PRESETS, computeStats } from '../js/craft/parts.js';
import { Hazards, spawnHazardDrop } from '../js/flight/hazards.js';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const CHECK = process.argv.includes('--check');
const SEEDS = Number(args[0] || 3);
const LAPS = Number(args[1] || 2);
const HAZ = Number(args[2] ?? 0.6);
const only = args[3] || null;
const DT = 1 / 120, LIMIT = 420;
// Budget (wrecks per racer per lap, averaged over every course and seed) for npm test (2 seeds).
const BUDGET = { player: 1.0, field: 0.8 };   // 0.11.0 measured 1.33 / 1.36; 0.12.0 measures 0.80 / 0.54
const _end = new THREE.Vector3();

function applyPickup(sim, kind) {
  if (kind === 'boost') sim.boost = Math.min(1, sim.boost + 0.4);
  else if (kind === 'missile') sim.missiles = Math.min(4, sim.missiles + 1);
  else if (kind === 'shield') { sim.shield = sim.p.shield; sim.hull = Math.min(sim.p.hull, sim.hull + sim.p.hull * 0.3); }
}

function race(def, seed) {
  const course = new Course(def);
  const world = new SpaceWorld(course);
  const weapons = new WeaponSystem(world);
  const hz = HAZ > 0 ? new Hazards(course, world, { seed, game: 'race', intensity: HAZ, authority: true }) : null;
  const aiWorld = hz ? hz.aiWorld(world) : world;
  const roster = [...PRESETS.map((d) => ({ d, id: d.id, skill: 'normal' })), { d: PRESETS[(seed * 2) % PRESETS.length], id: 'player', skill: 'hard' }];
  const ships = roster.map((r, i) => {
    const sim = new ShipSim(course, computeStats(r.d).physics, course.gridSlot(i), r.id);
    const s = { id: r.id, sim, connected: true, local: true, player: r.id === 'player', wrecks: 0, causes: {}, hitsTaken: 0, lastKind: null, finishTime: null };
    s.ai = new FlightAI(s, aiWorld, { skill: r.skill, seed: i + 3 + seed * 31 });
    return s;
  });
  const byId = new Map(ships.map((s) => [s.id, s]));
  const color = new THREE.Color('#ffffff');
  const targets = [];
  let t = 0;
  while (t < LIMIT && ships.some((s) => !s.sim.finished)) {
    const lead = Math.max(...ships.map((s) => s.sim.progress()));
    targets.length = 0;
    for (const s of ships) targets.push(s);
    if (hz) for (const p of hz.targets) targets.push(p);
    for (const s of ships) {
      const inp = s.ai.think(DT, targets, lead);
      weapons.updateLock(s, s.sim.forward.clone(), ships, DT);
      s.sim.step(DT, inp, { world, racing: true, raceTime: t });
      if (!s.sim.dead && !s.sim.finished) {
        if (inp.fire) weapons.tryFireLaser(s, inp.aimDir, color, true);
        if (inp.missile) weapons.tryFireMissile(s, s.sim.lock.id, true);
      }
    }
    if (hz) {
      for (const b of weapons.lasers) {
        if (!b.alive) continue;
        _end.copy(b.pos).addScaledVector(b.vel, DT);
        const h = hz.hitTest(b.pos, _end, 0.3);
        if (!h) continue;
        const w = world.raycast(b.pos, _end, 0.3);
        if (w && w.t < h.t) continue;
        b.alive = false;
        if (h.kind === 'drone') hz.damageDrone(h.id, LASER.damage, b.owner); else hz.hitPlasmoid(h.id, LASER.damage, b.owner);
      }
      for (const m of weapons.missiles) {
        if (!m.alive) continue;
        _end.copy(m.pos).addScaledVector(m.vel, DT);
        const h = hz.hitTest(m.pos, _end, 2.5);
        if (h) weapons.detonate(m.id, h.point);
      }
    }
    weapons.update(DT, ships);
    for (const e of weapons.events) {
      if (e.type === 'laserHit' && e.local) { const s = byId.get(e.target); if (s) { s.hitsTaken++; s.sim.damage(LASER.damage, 'laser', e.owner); } }
      else if (e.type === 'laserWorld' && e.item && e.local) world.hitBreakable(e.item.id, LASER.damage, e.owner);
      else if (e.type === 'missileBoom' && e.local) {
        for (const s of ships) {
          const d = s.sim.pos.distanceTo(e.pos);
          if (s.id !== e.owner && d < MISSILE.splash) s.sim.damage(MISSILE.damage * (s.id === e.direct ? 1 : 1 - (d / MISSILE.splash) * 0.6), 'missile', e.owner);
        }
        if (hz) hz.splash(e.pos, MISSILE.splash, MISSILE.damage, e.owner);
      }
    }
    weapons.events.length = 0;
    world.update(DT, ships.map((s) => ({ id: s.id, pos: s.sim.pos, dead: s.sim.dead, radius: s.sim.p.radius, local: true })));
    for (const e of world.events) {
      if (e.type === 'pickupTaken') applyPickup(byId.get(e.by).sim, e.pickup.kind);
      if (e.type === 'blast') for (const s of ships) if (s.sim.pos.distanceTo(e.pos) < e.radius) s.sim.damage(e.damage, 'blast', e.by);
    }
    world.events.length = 0;
    if (hz) {
      hz.update(DT, ships, t);
      for (const ev of hz.events) {
        if (ev.type === 'damage') { const s = byId.get(ev.shipId); if (s) { s.sim.damage(ev.amount, ev.kind, ev.byId); if (ev.stun) s.sim.stun = Math.max(s.sim.stun, ev.stun); } }
        else if (ev.type === 'knock') { const s = byId.get(ev.shipId); if (s && !s.sim.dead) s.sim.vel.add(ev.impulse); }
        else if (ev.type === 'droneFire') hz.spawnBolt(ev);
        else if (ev.type === 'droneDown') spawnHazardDrop(world, ev);
      }
      hz.events.length = 0;
    }
    for (const s of ships) {
      for (const e of s.sim.events) {
        if (e.type === 'damaged') s.lastKind = e.kind;
        if (e.type === 'destroyed') { s.wrecks++; const c = e.cause || s.lastKind || '?'; s.causes[c] = (s.causes[c] || 0) + 1; }
        if (e.type === 'lap' && s.sim.lap >= LAPS) { s.sim.finished = true; s.finishTime = t; }
      }
      s.sim.events.length = 0;
    }
    t += DT;
  }
  return ships;
}

const tot = { player: { wrecks: 0, laps: 0, hits: 0, causes: {} }, field: { wrecks: 0, laps: 0, hits: 0, causes: {} } };
let dnf = 0;
const add = (o, c) => { for (const [k, v] of Object.entries(c)) o[k] = (o[k] || 0) + v; };
const fmt = (c) => Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ') || 'none';
console.log(`Wrecks per lap: ${LAPS} laps, hazards ${HAZ}, ${SEEDS} seed(s), 5 normal AI + 1 hard "player"`);
for (const def of COURSES) {
  if (only && def.id !== only) continue;
  const row = { player: { wrecks: 0, laps: 0, hits: 0, causes: {} }, field: { wrecks: 0, laps: 0, hits: 0, causes: {} } };
  for (let seed = 1; seed <= SEEDS; seed++) {
    for (const s of race(def, seed)) {
      const r = s.player ? row.player : row.field;
      r.wrecks += s.wrecks; r.laps += LAPS; r.hits += s.hitsTaken; add(r.causes, s.causes);
      if (!s.sim.finished) dnf++;
    }
  }
  for (const k of ['player', 'field']) { tot[k].wrecks += row[k].wrecks; tot[k].laps += row[k].laps; tot[k].hits += row[k].hits; add(tot[k].causes, row[k].causes); }
  const pl = row.player, fi = row.field;
  console.log(`  ${def.name.padEnd(13)} player ${(pl.wrecks / pl.laps).toFixed(2)}/lap (${fmt(pl.causes)}), laser hits ${(pl.hits / pl.laps).toFixed(1)}/lap  |  field ${(fi.wrecks / fi.laps).toFixed(2)}/lap, laser hits ${(fi.hits / fi.laps).toFixed(1)}/lap`);
}
const P = tot.player.wrecks / Math.max(1, tot.player.laps), F = tot.field.wrecks / Math.max(1, tot.field.laps);
console.log(`\n  overall: player ${P.toFixed(2)} wrecks/lap (${fmt(tot.player.causes)}), field ${F.toFixed(2)}/lap (${fmt(tot.field.causes)}), ${dnf} DNF`);
let bad = dnf;
if (CHECK) {
  if (P > BUDGET.player) { console.log(`  !! player wrecks ${P.toFixed(2)}/lap over budget ${BUDGET.player}`); bad++; }
  if (F > BUDGET.field) { console.log(`  !! field wrecks ${F.toFixed(2)}/lap over budget ${BUDGET.field}`); bad++; }
  console.log(bad ? '\nWreck budget FAILED' : '\nWreck budget OK');
}
process.exit(CHECK && bad ? 1 : 0);
