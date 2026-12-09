// Touch input check: a finger must never leave the game "aiming" with a phantom mouse.
// Phones fire fake mouse events after every tap; before v0.20.1 the tap that started a race
// left a cursor position off-centre, so the ship circled forever with nobody touching it.
// Run: node tools/touch-sim.mjs
import { Input } from '../js/core/input.js';

let failed = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!cond) failed++;
};

function ev(type, props) {
  const e = new Event(type, { cancelable: true });
  for (const [k, v] of Object.entries(props)) Object.defineProperty(e, k, { value: v });
  return e;
}
const tap = (t, x, y) => {
  t.dispatchEvent(ev('pointerdown', { pointerType: 'touch', pointerId: 1, clientX: x, clientY: y }));
  t.dispatchEvent(ev('pointerup', { pointerType: 'touch', pointerId: 1, clientX: x, clientY: y }));
  // The compatibility mouse events a browser fakes after the tap.
  t.dispatchEvent(ev('mousemove', { clientX: x, clientY: y, buttons: 0 }));
  t.dispatchEvent(ev('mousedown', { clientX: x, clientY: y, button: 0, target: null }));
  t.dispatchEvent(ev('mouseup', { clientX: x, clientY: y, button: 0 }));
};
const aimOf = (inp) => {
  const s = inp.poll();
  return { x: s.aimX, y: s.aimY, fire: s.fire, src: inp._aimSource };
};

// 1. Desktop mouse still aims (nothing touch-related happened).
{
  const t = new EventTarget();
  const inp = new Input(t);
  inp.setRaceMode(true);
  t.dispatchEvent(ev('mousemove', { clientX: 300, clientY: 200, buttons: 0 }));
  const a = aimOf(inp);
  ok(Math.hypot(a.x, a.y) > 0.5 && a.src === 'mouse', `desktop mouse off-centre still steers (aim ${a.x.toFixed(2)}, ${a.y.toFixed(2)})`);
  inp.destroy();
}

// 2. A tap on the menu, then the race starts with nobody touching: no aim at all.
{
  const t = new EventTarget();
  const inp = new Input(t);
  tap(t, 300, 200); // "Race" button, off-centre
  inp.setRaceMode(true);
  const a = aimOf(inp);
  ok(a.x === 0 && a.y === 0, `after a menu tap the ship flies straight (aim ${a.x}, ${a.y}, source ${a.src})`);
  ok(!a.fire, 'the tap does not fire a laser');
  ok(inp.activeDevice === 'touch', 'the device reads as touch');
  inp.destroy();
}

// 3. Taps during a race (on the HUD, not the stick) never steer.
{
  const t = new EventTarget();
  const inp = new Input(t);
  inp.setRaceMode(true);
  for (let i = 0; i < 5; i++) tap(t, 50 + i * 90, 400 - i * 60);
  const a = aimOf(inp);
  ok(a.x === 0 && a.y === 0, `mid-race taps leave the aim centred (aim ${a.x}, ${a.y})`);
  inp.destroy();
}

// 4. Even if a stale cursor was known before the first touch, the touch forgets it.
{
  const t = new EventTarget();
  const inp = new Input(t);
  inp.setRaceMode(true);
  t.dispatchEvent(ev('mousemove', { clientX: 300, clientY: 200, buttons: 0 }));
  t.dispatchEvent(ev('pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 10, clientY: 10 }));
  const a = aimOf(inp);
  ok(a.x === 0 && a.y === 0, `a touch drops an old cursor position (aim ${a.x}, ${a.y})`);
  inp.destroy();
}

// 5. The thumb stick steers once it is used.
{
  const t = new EventTarget();
  const inp = new Input(t);
  const state = { active: true, throttle: 1, brake: 0, boost: false, fire: false, missile: false, aimX: 0.6, aimY: -0.2 };
  inp.attachTouch(state);
  inp.setRaceMode(true);
  tap(t, 300, 200);
  inp.noteTouch();
  const a = aimOf(inp);
  ok(Math.abs(a.x - 0.6) < 1e-6 && Math.abs(a.y + 0.2) < 1e-6 && a.src === 'touch', `thumb stick aims (aim ${a.x.toFixed(2)}, ${a.y.toFixed(2)})`);
  state.aimX = 0; state.aimY = 0;
  const b = aimOf(inp);
  ok(b.x === 0 && b.y === 0, 'stick let go: straight ahead');
  inp.destroy();
}

// 6. A laptop with a touch screen: a real mouse used later takes the aim back.
{
  const t = new EventTarget();
  const inp = new Input(t);
  inp.setRaceMode(true);
  tap(t, 300, 200);
  inp._lastTouch = -1e9; // long after the tap
  t.dispatchEvent(ev('mousemove', { clientX: 320, clientY: 210, buttons: 0 }));
  t.dispatchEvent(ev('mousemove', { clientX: 330, clientY: 230, buttons: 0 }));
  const a = aimOf(inp);
  ok(a.src === 'mouse' && Math.hypot(a.x, a.y) > 0.5, `a real mouse moved later steers again (source ${a.src})`);
  inp.destroy();
}

if (failed) {
  console.error(`touch-sim: ${failed} check(s) failed`);
  process.exit(1);
}
console.log('touch-sim: all checks passed');
