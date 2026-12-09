// Smooth motion on any refresh rate.
//
// The race simulates at a fixed 120 steps a second. At 60 fps that's exactly two steps a frame,
// but on a 144 Hz screen some frames get one step and some none, so ships (and the chase camera
// that follows yours) move in uneven jumps: a judder that no frame-rate counter shows. Before
// drawing, each ship is placed where it will be by the time the frame is seen: its last step
// carried forward by the time left over after it (at most one step). At 60 fps that leftover
// is about zero, so nothing changes there.

/** Carry a pose forward: out = cur + (cur - prev) * t, with rotation likewise. */
export function extrapolatePose(prevPos, curPos, prevQuat, curQuat, t, outPos, outQuat, maxStep = 20) {
  // A respawn or reset jumps the ship: don't smear it across the jump.
  if (t <= 0 || prevPos.distanceToSquared(curPos) > maxStep * maxStep) {
    outPos.copy(curPos); outQuat.copy(curQuat);
    return false;
  }
  outPos.copy(curPos).sub(prevPos).multiplyScalar(t).add(curPos);
  // slerp past 1 extrapolates along the same arc; t is under 1 step so the angle stays small.
  outQuat.copy(prevQuat).slerp(curQuat, 1 + t);
  return true;
}

/**
 * Remembers each ship's pose before a sim step, then, for the render only, moves ships to their
 * carried-forward pose and puts them back afterwards, so the simulation never sees the change.
 */
export class MotionSmoother {
  constructor(make) {
    this.make = make; // () => ({ pos: Vector3, quat: Quaternion }) for scratch storage
    this.prev = new WeakMap();
    this.saved = [];
    this.enabled = true;
  }
  /** Call just before each sim step for every locally simulated body. */
  beforeStep(sim) {
    let p = this.prev.get(sim);
    if (!p) { p = this.make(); p.cur = this.make(); this.prev.set(sim, p); }
    p.pos.copy(sim.pos); p.quat.copy(sim.quat); p.valid = true;
  }
  /** Before drawing: carry every remembered body forward by t steps (0..1). */
  apply(sims, t) {
    this.saved.length = 0;
    if (!this.enabled || !(t > 0)) return 0;
    let moved = 0;
    for (const sim of sims) {
      const p = this.prev.get(sim);
      if (!p?.valid) continue;
      p.cur.pos.copy(sim.pos); p.cur.quat.copy(sim.quat);
      if (extrapolatePose(p.pos, p.cur.pos, p.quat, p.cur.quat, t, sim.pos, sim.quat)) moved++;
      this.saved.push(sim);
    }
    return moved;
  }
  /** After drawing: put the simulation's own poses back. */
  restore() {
    for (const sim of this.saved) { const c = this.prev.get(sim).cur; sim.pos.copy(c.pos); sim.quat.copy(c.quat); }
    this.saved.length = 0;
  }
  /** A body that jumped (respawn, replay seek): forget its last step. */
  forget(sim) { const p = this.prev.get(sim); if (p) p.valid = false; }
}
