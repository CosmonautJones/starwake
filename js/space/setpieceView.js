// The look of the course set-pieces (timing lives in js/flight/setpieces.js).
//
// Freighter breach: the broken freighter outside Shatterfield's tube vents sparks and its
// reactor glows on every lap. On the final lap a warning beacon strobes, charges chain
// down the hull, the reactor blows (fireball, shockwave, flying plates) and the hulk is
// flung off, tumbling and burning.
//
// Station salute: on the final lap, shells burst in a spiral around the outside of the tube
// just past the station, each a little further on, in the course's accent colours.
//
// Everything is cosmetic and local to this client.

import * as THREE from 'three';
import { glowTexture } from '../craft/craftMaterials.js';
import { FREIGHTER, FREIGHTER_POINTS, SALUTE } from '../flight/setpieces.js';

// Flying plates use Shatter, not Debris: Debris keeps its chunks inside the tube, and the
// freighter sits outside it, so its pieces would be pulled through the wall.

const C_REACTOR = new THREE.Color('#ff8a3a');
const C_REACTOR_HOT = new THREE.Color('#fff1c8');
const C_ALARM = new THREE.Color('#ff2f3d');
const C_VENT = new THREE.Color('#ffc35e');
const C_FIRE = new THREE.Color('#ff9a3c');
const C_POP = new THREE.Color('#ffb35e');
const C_BLAST = new THREE.Color('#ffd08a');
const C_CLOUD = new THREE.Color('#ff7a2e');
const _p = new THREE.Vector3(), _d = new THREE.Vector3(), _a = new THREE.Vector3(), _q = new THREE.Quaternion();

function glowSprite(color, size, opacity = 0) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(), color: color.clone(), transparent: true, opacity,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  s.scale.setScalar(size);
  s.renderOrder = 6;
  return s;
}

export class FreighterBreachView {
  /**
   * @param {import('../flight/setpieces.js').FreighterBreach} sp
   * @param {object} o
   *   scene, obj (the freighter's Object3D), away (unit vector from the tube out toward the
   *   freighter), fx: { sparks, explosions, shatter, speedFx }, quality, reduceMotion,
   *   emit(event) for sound and rumble, camera (for distance checks)
   */
  constructor(sp, o) {
    this.sp = sp;
    this.scene = o.scene;
    this.obj = o.obj;
    this.fx = o.fx;
    this.camera = o.camera;
    this.emit = o.emit || (() => {});
    this.reduceMotion = !!o.reduceMotion;
    this.quality = o.quality || 'high';
    this.away = (o.away || new THREE.Vector3(1, 0, 0)).clone().normalize();
    this.time = 0;
    this._vent = 0;
    this._fire = 0;
    this._rng = 1;

    // Lights that ride on the hull.
    this.reactor = glowSprite(C_REACTOR, 34, 0.4);
    this.reactor.position.fromArray(FREIGHTER_POINTS.reactor);
    this.alarm = glowSprite(C_ALARM, 22, 0);
    this.alarm.position.fromArray(FREIGHTER_POINTS.bridge);
    this.obj.add(this.reactor, this.alarm);
    // The cloud the reactor leaves behind (stays where it blew; the hulk drifts out of it).
    this.cloud = glowSprite(C_CLOUD, 40, 0);
    this.cloud.visible = false;
    this.scene.add(this.cloud);
    this._cloudT = -1;

    // Hulk drift after the blast.
    this.vel = new THREE.Vector3();
    this.spinAxis = new THREE.Vector3(0.3, 1, 0.2).normalize();
    this.spin = 0;
  }

  _rand() {
    // tiny LCG: the look doesn't need to match across clients, but keep it repeatable
    this._rng = (this._rng * 16807) % 2147483647;
    return (this._rng - 1) / 2147483646;
  }

  /** World position of a point given in the freighter's own frame. */
  _world(local, out = _p) {
    this.obj.updateMatrixWorld();
    return out.fromArray(local).applyMatrix4(this.obj.matrixWorld);
  }

  _near(p, d) { return !this.camera || this.camera.position.distanceTo(p) < d; }
  _distN(p) { return this.camera ? Math.min(1, this.camera.position.distanceTo(p) / 900) : 0; }

  /**
   * @param {number} dt
   * @param {Array<{type:string,index?:number}>} beats from FreighterBreach.update()
   */
  update(dt, beats) {
    this.time += dt;
    const sp = this.sp, fx = this.fx;
    for (const b of beats) {
      if (b.type === 'alarm') this.emit({ type: 'setpiece', kind: sp.kind, phase: 'alarm' });
      else if (b.type === 'pop') this._pop(b.index);
      else if (b.type === 'blast') this._blast();
    }

    // Reactor and beacon.
    const glow = sp.reactorGlow(this.time);
    this.reactor.visible = glow > 0.01;
    if (this.reactor.visible) {
      this.reactor.material.opacity = glow;
      this.reactor.material.color.copy(C_REACTOR).lerp(C_REACTOR_HOT, sp.phase === 'alarm' ? Math.min(1, sp.t / FREIGHTER.blast) : 0);
      this.reactor.scale.setScalar(34 * (0.85 + 0.3 * glow));
    }
    const al = sp.alarmLight();
    this.alarm.visible = al > 0;
    this.alarm.material.opacity = al * 0.9;

    // Venting while intact: a puff of sparks from a seam now and then (only when someone can see it).
    if (sp.phase === 'idle' || sp.phase === 'alarm') {
      this._vent -= dt;
      const every = sp.phase === 'alarm' ? 0.05 : this.quality === 'low' ? 0.3 : 0.16;
      if (this._vent <= 0 && dt > 0) {
        this._vent = every * (0.6 + this._rand() * 0.8);
        const v = FREIGHTER_POINTS.vents[Math.floor(this._rand() * FREIGHTER_POINTS.vents.length)];
        const p = this._world(v);
        if (this._near(p, 1100)) {
          _d.copy(p).sub(this._world([0, 0, v[2]], _a)).normalize().multiplyScalar(sp.phase === 'alarm' ? 26 : 14);
          fx.sparks.emit(p, _d, sp.phase === 'alarm' ? 7 : 4, sp.phase === 'alarm' ? C_FIRE : C_VENT, { spread: 10, size: 1.4, life: 0.9 });
        }
      }
    }

    // After the blast: the hulk drifts away from the tube, tumbling, and keeps burning.
    if (sp.phase === 'burning' || sp.phase === 'done') {
      const drag = Math.exp(-0.06 * dt);
      this.vel.multiplyScalar(drag);
      this.spin *= drag;
      this.obj.position.addScaledVector(this.vel, dt);
      _q.setFromAxisAngle(this.spinAxis, this.spin * dt);
      this.obj.quaternion.premultiply(_q);
      const burn = sp.burning();
      if (burn > 0.02 && dt > 0) {
        this._fire -= dt;
        if (this._fire <= 0) {
          this._fire = (this.quality === 'low' ? 0.18 : 0.09) / Math.max(0.25, burn);
          const v = FREIGHTER_POINTS.pops[Math.floor(this._rand() * FREIGHTER_POINTS.pops.length)];
          const p = this._world(v);
          if (this._near(p, 1100)) {
            _d.copy(this.vel).multiplyScalar(0.6).addScaledVector(this.away, 6);
            fx.sparks.emit(p, _d, 3 + Math.round(burn * 5), C_FIRE, { spread: 14, size: 1.6, life: 1.1 });
          }
        }
      }
    }

    // The reactor's cloud: swells and fades where it blew.
    if (this._cloudT >= 0) {
      this._cloudT += dt;
      const k = this._cloudT / 6;
      if (k >= 1) { this.cloud.visible = false; this._cloudT = -1; }
      else {
        this.cloud.scale.setScalar(60 + 160 * Math.sqrt(k));
        this.cloud.material.opacity = 0.75 * (1 - k) * (1 - k);
        this.cloud.material.color.copy(C_BLAST).lerp(C_CLOUD, Math.min(1, k * 2.5));
      }
    }
  }

  _pop(i) {
    const fx = this.fx;
    const p = this._world(FREIGHTER_POINTS.pops[i]).clone();
    fx.explosions.spawn({ position: p, size: 2 + (i / FREIGHTER_POINTS.pops.length) * 1.2, color: C_POP });
    fx.shatter.burst({ position: p, radius: 7, kind: 'metal', velocity: _d.copy(this.away).multiplyScalar(12), count: this.quality === 'low' ? 10 : 20 });
    this.emit({ type: 'explosion', size: 0.45, distance: this._distN(p) });
  }

  _blast() {
    const fx = this.fx, rm = this.reduceMotion;
    const p = this._world(FREIGHTER_POINTS.reactor).clone();
    fx.explosions.spawn({ position: p, size: rm ? 5 : 7, color: C_BLAST });
    for (const k of [-1, 1]) {
      _a.copy(this.away).multiplyScalar(18).add(p);
      _a.x += k * 22; _a.y += k * 9;
      fx.explosions.spawn({ position: _a.clone(), size: 3.5, color: C_POP });
    }
    // Hull plates flung out, mostly away from the tube.
    for (const local of [[0, 0, -60], [10, 4, -40], [-10, -3, -24], [0, 8, -50]]) {
      const q = this._world(local).clone();
      fx.shatter.burst({ position: q, radius: 15, kind: 'metal', velocity: _d.copy(this.away).multiplyScalar(18), count: this.quality === 'low' ? 16 : 34 });
    }
    // The shock front rolls out toward the tube.
    if (fx.speedFx) {
      _d.copy(this.away).negate();
      fx.speedFx.boom(p, _d, null, rm ? 1.2 : 2.6);
    }
    this.cloud.position.copy(p);
    this.cloud.visible = true;
    this._cloudT = 0;
    // Throw the hulk clear: away from the tube, nose over, slowly.
    this.vel.copy(this.away).multiplyScalar(rm ? 5 : 11);
    this.spinAxis.set(this._rand() - 0.5, 1, this._rand() - 0.5).normalize();
    this.spin = rm ? 0.05 : 0.14;
    this.emit({ type: 'explosion', size: 1, distance: this._distN(p) });
    this.emit({ type: 'setpiece', kind: this.sp.kind, phase: 'blast', distance: this._distN(p) });
  }

  dispose() {
    this.obj.remove(this.reactor, this.alarm);
    this.scene.remove(this.cloud);
    for (const s of [this.reactor, this.alarm, this.cloud]) s.material.dispose();   // the glow texture is shared: keep it
  }
}

export class StationSaluteView {
  /**
   * @param {import('../flight/setpieces.js').StationSalute} sp
   * @param {object} o  course, colors (THREE.Color[]), fx: { sparks, explosions }, camera,
   *   quality, reduceMotion, emit
   */
  constructor(sp, o) {
    this.sp = sp;
    this.course = o.course;
    this.colors = o.colors && o.colors.length ? o.colors : [new THREE.Color('#5ee7ff'), new THREE.Color('#ffc94a')];
    this.fx = o.fx;
    this.camera = o.camera;
    this.quality = o.quality || 'high';
    this.reduceMotion = !!o.reduceMotion;
    this.emit = o.emit || (() => {});
    this.spin = 0.4;
  }

  /** Where shell i bursts: a spiral around the outside of the tube, marching down the course. */
  shellPos(i, out = new THREE.Vector3()) {
    const L = this.course.length;
    const u = this.sp.at + (30 + i * SALUTE.spacing) / L;
    const f = this.course.frameAt(u);
    const a = this.spin + i * 2.39996;    // golden angle: no two shells line up
    const r = this.course.tunnelRadiusAt(u) + 16;
    return out.copy(f.pos).addScaledVector(f.R, Math.cos(a) * r).addScaledVector(f.U, Math.sin(a) * r);
  }

  update(dt, beats) {
    for (const b of beats) {
      if (b.type === 'start') this.emit({ type: 'setpiece', kind: this.sp.kind, phase: 'salute' });
      else if (b.type === 'shell') this._shell(b.index);
    }
  }

  _shell(i) {
    const fx = this.fx;
    const p = this.shellPos(i).clone();
    if (this.camera && this.camera.position.distanceTo(p) > 1400) return;
    const c = this.colors[i % this.colors.length];
    const big = i === SALUTE.shells - 1;
    fx.explosions.spawn({ position: p, size: (big ? 2.6 : 1.3) * (this.reduceMotion ? 0.7 : 1), color: c });
    // The star: sparks thrown out in every direction, drifting slightly away from the tube.
    const f = this.course.frameAt(this.sp.at + (30 + i * SALUTE.spacing) / this.course.length);
    _d.subVectors(p, f.pos).normalize().multiplyScalar(6);
    const n = (this.quality === 'low' ? 14 : 30) * (big ? 2 : 1);
    fx.sparks.emit(p, _d, n, c, { spread: big ? 70 : 46, size: big ? 2.4 : 1.8, life: big ? 1.6 : 1.2 });
    if (i % 2 === 0 || big) {
      const dist = this.camera ? Math.min(1, this.camera.position.distanceTo(p) / 900) : 0;
      this.emit({ type: 'explosion', size: big ? 0.5 : 0.22, distance: dist });
    }
  }

  dispose() {}
}

/** Build the views for a race's set-pieces. Returns [] when a course has none or its prop is missing. */
export function buildSetpieceViews(setpieces, { scene, course, items, views, fx, camera, quality, reduceMotion, emit, colors }) {
  const out = [];
  for (const sp of setpieces) {
    if (sp.kind === 'stationSalute') {
      out.push({ sp, view: new StationSaluteView(sp, { course, colors, fx, camera, quality, reduceMotion, emit }) });
      continue;
    }
    if (sp.kind !== 'freighterBreach') continue;
    // The freighter is the wreck placed closest to the set-piece's lap fraction.
    let best = null, bd = Infinity;
    for (const it of items) {
      if (it.type !== 'wreck' || it.u == null) continue;
      const d = Math.min(Math.abs(it.u - sp.at), 1 - Math.abs(it.u - sp.at));
      if (d < bd) { bd = d; best = it; }
    }
    const v = best && views.get(best.id);
    if (!v || bd > 0.05) continue;
    const away = new THREE.Vector3().subVectors(best.pos, course.pointAt(best.u));
    out.push({ sp, view: new FreighterBreachView(sp, { scene, obj: v.obj, away, fx, camera, quality, reduceMotion, emit }) });
  }
  return out;
}
