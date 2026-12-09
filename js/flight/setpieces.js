// Set-pieces: scripted spectacle on a course, timed to the ship you are watching.
//
// A set-piece is pure decoration. Each client runs its own off its focus ship (like the
// boost pads, everyone gets their own show), so nothing here is synced or simulated, and
// nothing here touches physics: the props it plays with sit outside the tube wall.
//
// This file is the timing only (no three.js), so tools/setpiece-sim.mjs can test it
// headless. The look lives in js/space/setpieceView.js.
//
// A course opts in with a `setpieces` list on its definition:
//   setpieces: [{ kind: 'freighterBreach', at: 0.36 }]
// `at` is the lap fraction where it plays: the freighter for freighterBreach, the station you
// fly through for stationSalute.
//
// Kinds:
//   freighterBreach  a wreck's reactor blows as you pass it on the final lap
//   stationSalute    a station you thread fires a fireworks salute on the final lap

/** Every kind a course may ask for. */
export const SETPIECE_KINDS = ['freighterBreach', 'stationSalute'];

/**
 * True once the focus ship is on its final lap, not yet past `at` (by lateBy), and due there
 * within `lead` seconds at its current speed (a slow ship is judged at minSpeed).
 */
function approaching(sp, s, { lead, lateBy, minSpeed }) {
  if (!s || !s.racing || s.finished || s.lap < sp.laps - 1 || s.lap >= sp.laps || s.lapFrac > sp.at + lateBy) return false;
  return ((sp.at - s.lapFrac) * sp.length) / Math.max(minSpeed, s.speed || 0) <= lead;
}

/** Beats of the freighter breach, seconds after it triggers. */
export const FREIGHTER = {
  /** Seconds of warning before the reactor goes: the blast lands just ahead of you. */
  lead: 3.0,
  alarm: 0,
  pops: [0.7, 1.15, 1.55, 1.9, 2.2, 2.45],
  blast: 2.75,
  /** How long the hulk burns and drifts after the blast. */
  burn: 14,
  /** Don't start it once you are this far past the freighter (lap fraction). */
  lateBy: 0.02,
  /** Slowest speed used to judge the run-up, m/s (a stopped ship still gets a show). */
  minSpeed: 45,
};

/** Hull spots in the freighter's own frame (metres, see tWreck in props.js), bow to stern. */
export const FREIGHTER_POINTS = {
  pops: [
    [8, 7, 44], [-11, -3, 28], [9, -4, 8], [-9, 5, -8], [12, 2, -26], [-10, -5, -42],
  ],
  reactor: [0, 0, -60],
  bridge: [0, 17, 34],
  vents: [[12.5, -0.2, 30], [-12.5, -0.2, 40], [0, 9, -20], [13, 1, -36], [-13, 1, -48], [0, -9, 4], [9, 3, 15]],
};

/** The set-pieces a course definition asks for (only known kinds, in lap order). */
export function setpiecesFor(def) {
  if (!def || !Array.isArray(def.setpieces)) return [];
  return def.setpieces
    .filter((s) => s && SETPIECE_KINDS.includes(s.kind) && Number.isFinite(s.at))
    .map((s) => ({ kind: s.kind, at: ((s.at % 1) + 1) % 1 }))
    .sort((a, b) => a.at - b.at);
}

/**
 * Freighter breach: the broken freighter vents and its reactor pulses on every lap; on the
 * final lap, as you close on it, alarms flicker, charges chain along the hull and the
 * reactor blows, flinging the hulk off to burn.
 *
 * Call update() every rendered frame with the focus ship's lap state. It returns the beats
 * that fired this frame (in order) and keeps `phase` and `t` for the view.
 */
export class FreighterBreach {
  /**
   * @param {{ at: number, laps: number, length: number }} o
   *   at: lap fraction of the freighter; laps: laps in the race; length: lap length (m)
   */
  constructor({ at, laps, length }) {
    this.kind = 'freighterBreach';
    this.at = at;
    this.laps = Math.max(1, laps | 0);
    this.length = Math.max(1, length);
    /** 'idle' (venting) | 'alarm' (countdown running) | 'burning' (after the blast) | 'done' */
    this.phase = 'idle';
    /** Seconds since the trigger (0 while idle). */
    this.t = 0;
    this._pop = 0;
    this._beats = [];
  }

  /** Seconds until the focus ship is abreast of the freighter, from its lap fraction and speed. */
  eta(lapFrac, speed) {
    const ahead = this.at - lapFrac;
    return (ahead * this.length) / Math.max(FREIGHTER.minSpeed, speed || 0);
  }

  /**
   * @param {number} dt seconds since the last frame (0 when paused)
   * @param {{ lap: number, lapFrac: number, speed: number, racing: boolean, finished?: boolean }} s
   *   lap: completed laps of the focus ship; lapFrac: 0..1 along this lap;
   *   speed: forward speed (m/s); racing: the race is live (not intro, countdown or replay)
   * @returns {Array<{ type: 'alarm'|'pop'|'blast'|'done', index?: number }>}
   */
  update(dt, s) {
    const beats = this._beats;
    beats.length = 0;
    if (this.phase === 'idle') {
      if (approaching(this, s, FREIGHTER)) {
        this.phase = 'alarm';
        this.t = 0;
        beats.push({ type: 'alarm' });
      } else return beats;
    } else if (this.phase === 'done') return beats;
    else this.t += Math.max(0, dt || 0);

    if (this.phase === 'alarm') {
      while (this._pop < FREIGHTER.pops.length && this.t >= FREIGHTER.pops[this._pop]) beats.push({ type: 'pop', index: this._pop++ });
      if (this.t >= FREIGHTER.blast) { this.phase = 'burning'; beats.push({ type: 'blast' }); }
    }
    if (this.phase === 'burning' && this.t >= FREIGHTER.blast + FREIGHTER.burn) { this.phase = 'done'; beats.push({ type: 'done' }); }
    return beats;
  }

  /** 0..1: how hard the reactor glows (pulses while idle, races during the alarm, gone after). */
  reactorGlow(time) {
    if (this.phase === 'idle') return 0.35 + 0.2 * Math.sin(time * 2.2);
    if (this.phase === 'alarm') return Math.min(1, 0.5 + 0.5 * (this.t / FREIGHTER.blast)) * (0.75 + 0.25 * Math.sin(this.t * (10 + this.t * 10)));
    return 0;
  }

  /** 0..1: the warning beacon on the bridge (off until the alarm). */
  alarmLight() {
    if (this.phase !== 'alarm') return 0;
    return Math.sin(this.t * Math.PI * 2 * 3) > 0 ? 1 : 0.15;
  }

  /** 0..1: how hard the hulk is burning (fades over the burn). */
  burning() {
    if (this.phase !== 'burning') return 0;
    return Math.max(0, 1 - (this.t - FREIGHTER.blast) / FREIGHTER.burn);
  }
}

/** Beats of the station salute, seconds after it triggers. */
export const SALUTE = {
  /** The first shells burst this long before you reach the station. */
  lead: 1.4,
  /** Shells, one every `every` seconds; each bursts a little further down the tube. */
  shells: 12,
  every: 0.2,
  /** Metres down the tube between one shell and the next (they light the way out). */
  spacing: 26,
  /** Seconds the last sparks hang before it's over. */
  linger: 3,
  lateBy: 0.02,
  minSpeed: 45,
};

/**
 * Station salute: on the final lap, as you thread the station, its crews fire a ring of
 * fireworks around the tube that marches on ahead of you. Pure light: the shells burst
 * outside the tube wall, so nothing gets in your way.
 */
export class StationSalute {
  constructor({ at, laps, length }) {
    this.kind = 'stationSalute';
    this.at = at;
    this.laps = Math.max(1, laps | 0);
    this.length = Math.max(1, length);
    /** 'idle' | 'firing' | 'done' */
    this.phase = 'idle';
    this.t = 0;
    this._shell = 0;
    this._beats = [];
  }

  /**
   * Same inputs as FreighterBreach.update().
   * @returns {Array<{ type: 'start'|'shell'|'done', index?: number }>}
   */
  update(dt, s) {
    const beats = this._beats;
    beats.length = 0;
    if (this.phase === 'idle') {
      if (!approaching(this, s, SALUTE)) return beats;
      this.phase = 'firing';
      this.t = 0;
      beats.push({ type: 'start' });
    } else if (this.phase === 'done') return beats;
    else this.t += Math.max(0, dt || 0);
    while (this._shell < SALUTE.shells && this.t >= this._shell * SALUTE.every) beats.push({ type: 'shell', index: this._shell++ });
    if (this.t >= (SALUTE.shells - 1) * SALUTE.every + SALUTE.linger) { this.phase = 'done'; beats.push({ type: 'done' }); }
    return beats;
  }
}

/** Build the runtime set-pieces for a course. */
export function createSetpieces(def, { laps, length }) {
  return setpiecesFor(def).map((s) => s.kind === 'stationSalute'
    ? new StationSalute({ at: s.at, laps, length })
    : new FreighterBreach({ at: s.at, laps, length }));
}
