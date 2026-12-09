// The ghost's look: the player's own craft rebuilt as a translucent hologram (fresnel rim,
// drifting scan lines, additive, no depth write, unlit). Purely visual: it is never added
// to the race's entities, so nothing collides with it, targets it or ranks it.

import * as THREE from 'three';
import { buildCraft } from '../craft/craftMesh.js';
import { GhostRecorder, decodeGhost, encodeGhost, lapGhost, LAP_GHOST } from '../flight/ghost.js';

const GHOST_COLOR = new THREE.Color('#8fe9ff');
const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _out = {};

function holoMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: color.clone() }, uTime: { value: 0 }, uOpacity: { value: 1 } },
    vertexShader: /* glsl */`
      varying vec3 vN; varying vec3 vV; varying vec3 vL;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = -mv.xyz;
        vL = position;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform float uTime; uniform float uOpacity;
      varying vec3 vN; varying vec3 vV; varying vec3 vL;
      void main() {
        float fr = 1.0 - abs(dot(normalize(vN), normalize(vV)));
        fr = fr * fr;
        float scan = 0.6 + 0.4 * sin(vL.z * 7.0 - uTime * 5.0);
        float band = smoothstep(0.92, 1.0, sin(vL.z * 1.3 + uTime * 2.2));
        vec3 c = uColor * (0.22 + fr * 1.5 + band * 0.5) * scan;
        gl_FragColor = vec4(c * uOpacity, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
}

export class GhostView {
  constructor(scene, design) {
    this.scene = scene;
    this.craft = buildCraft(design, { lod: 'low', underglow: false });
    this.mat = holoMaterial(GHOST_COLOR);
    const flames = new Set(this.craft.flames);
    this.craft.root.traverse((o) => {
      if (!o.isMesh || flames.has(o)) return;
      if (o.parent === this.craft.root) { o.visible = false; return; } // nav lights / beacon
      o.material = this.mat;
      o.renderOrder = 4;
    });
    this.root = this.craft.root;
    this.root.visible = false;
    scene.add(this.root);
    this.fade = 0;
  }

  /** Place the ghost at track time t. camPos fades it out when it overlaps the camera. */
  update(track, t, time, dt, camPos, hidden = false) {
    const there = !hidden && track.sample(t, _p, _q, _out);
    this.fade = Math.max(0, Math.min(1, this.fade + (there ? 1 : -1) * dt * 4));
    if (there) { this.root.position.copy(_p); this.root.quaternion.copy(_q); }
    const near = camPos ? Math.max(0, Math.min(1, (this.root.position.distanceTo(camPos) - 5) / 12)) : 1;
    const k = this.fade * near;
    this.root.visible = k > 0.01;
    if (!this.root.visible) return;
    this.mat.uniforms.uOpacity.value = 0.85 * k;
    this.mat.uniforms.uTime.value = time;
    this.craft.setThrust(0.6, _out.boost ? 1 : 0, time, 0.35 * k);
  }

  dispose() {
    this.scene.remove(this.root);
    this.mat.dispose();
    this.craft.dispose();
  }
}

/**
 * One solo race's ghost: records this run, and (when a saved best exists for the course and
 * lap count) flies it alongside and works out the live delta.
 */
export class GhostRun {
  /**
   * saved: a stored ghost (or one from a link). mode 'race' races your best whole run on this
   * course and lap count; 'lap' races a one-lap ghost on every lap (your best lap, or a friend's).
   * pilot: whose ghost it is when it came from a link (null for your own).
   */
  constructor(scene, { saved = null, mode = 'race', courseId, laps, design, lapLength = 0, pilot = null }) {
    this.courseId = courseId; this.laps = laps; this.lapLength = lapLength;
    this.mode = mode === 'lap' && lapLength > 0 ? 'lap' : 'race';
    this.pilot = pilot;
    this.rec = new GhostRecorder();
    this.clock = 0;
    this.lap = -1; // the player's lap (-1 before the start line), and the clock when it began
    this.lapClock0 = 0;
    const tr = saved ? decodeGhost(saved) : null;
    const fits = tr && tr.course === courseId && (this.mode === 'lap' ? tr.laps === LAP_GHOST : tr.laps === laps);
    this.track = fits ? tr : null;
    this.view = this.track ? new GhostView(scene, this.track.design || design) : null;
    this.result = null; // the packed run, once you finish
    this.lapResult = null; // your best lap of this race as a one-lap ghost, once you finish
    this.final = null; // finish-line delta against the ghost (best lap against its lap in 'lap' mode)
  }

  /** Once per fixed step while racing. */
  step(dt, e) {
    this.clock += dt;
    const lap = e.sim.started ? e.sim.lap | 0 : -1;
    if (lap !== this.lap) { this.lap = lap; this.lapClock0 = this.clock; }
    if (this._tail != null) {
      // Just past the finish: keep sampling for a moment so the last lap ends inside the recording.
      this.rec.tick(dt, e.sim);
      this._tail -= dt;
      if (this._tail <= 0) this.flushLap();
      return;
    }
    if (this.rec.done) return;
    this.rec.tick(dt, e.sim);
    if (e.finishTime != null) {
      this.result = encodeGhost(this.rec.samples.slice(), { course: this.courseId, laps: this.laps, time: e.finishTime, design: e.design, hz: this.rec.hz });
      const times = (e.sim.lapTimes || []).filter((t) => t > 0);
      this._fin = { times, design: e.design };
      this._tail = 0.5;
      if (this.track) {
        if (this.mode === 'lap') this.final = times.length ? Math.min(...times) - this.track.time : null;
        else this.final = e.finishTime - this.track.time;
      }
    }
  }

  /** Cut your best lap of this race into this.lapResult (once, after the finish). */
  flushLap() {
    if (!this._fin) return this.lapResult;
    const { times, design } = this._fin;
    this._fin = null;
    this._tail = null;
    this.rec.done = true;
    if (times.length && this.lapLength > 0) {
      let k = 0;
      for (let i = 1; i < times.length; i++) if (times[i] < times[k]) k = i;
      this.lapResult = lapGhost(this.rec.samples, { hz: this.rec.hz, lap: k, lapLength: this.lapLength, lapTime: times[k], course: this.courseId, design });
    }
    return this.lapResult;
  }

  /** The ghost's own clock: race time, or time into the current lap for a one-lap ghost. */
  ghostTime() {
    if (this.mode !== 'lap' || !this.track) return this.clock;
    if (this.result || this.lap < 0) return -1; // before the line and after the finish: no lap ghost
    return this.clock - this.lapClock0 + this.track.lead;
  }

  /** Seconds behind (+) or ahead (-) of the ghost, or null when there is none to compare. */
  delta(sim) {
    if (!this.track) return null;
    if (this.final != null) return this.final;
    if (this.mode === 'lap') {
      const tl = this.clock - this.lapClock0;
      if (this.lap < 0 || tl < 1) return null;
      const tg = this.track.timeAtDist(sim.dist - this.lap * this.lapLength);
      return tg == null ? null : tl - (tg - this.track.lead);
    }
    if (this.clock < 1) return null;
    return this.track.delta(this.clock, sim.dist);
  }

  render(dt, time, camPos, hidden) { this.view?.update(this.track, this.ghostTime(), time, dt, camPos, hidden); }

  dispose() { this.view?.dispose(); }
}
