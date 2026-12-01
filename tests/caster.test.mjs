import test from 'node:test';
import assert from 'node:assert/strict';
import { Caster, Phase, TIMING } from '../src/caster.js';

const DT = 1 / 60;

function setup() {
  const events = [];
  const caster = new Caster({
    minLength: () => 60,
    onArm: () => events.push('arm'),
    onCut: (start, end) => events.push(['cut', start, end]),
    onFizzle: () => events.push('fizzle'),
    onMend: () => events.push('mend'),
    onIdle: () => events.push('idle'),
  });
  /** Feed the same input for a number of seconds. */
  const hold = (input, seconds) => {
    for (let t = 0; t < seconds - 1e-9; t += DT) caster.update({ present: true, kind: 'hand', x: 0, y: 0, ...input }, DT);
  };
  return { caster, events, hold };
}
const cutsIn = (events) => events.filter(e => Array.isArray(e));

test('hand: point, pinch, drag, let go casts one cut along the line', () => {
  const { caster, events, hold } = setup();
  assert.equal(caster.phase, Phase.NO_HAND);
  hold({ x: 100, y: 100 }, 0.1);
  assert.equal(caster.phase, Phase.READY);
  hold({ x: 100, y: 100, pointing: true }, 0.2);
  assert.equal(caster.phase, Phase.ARMED);
  hold({ x: 100, y: 100 }, 0.3);                     // hand opens on the way to a pinch
  assert.equal(caster.phase, Phase.ARMED);
  hold({ x: 110, y: 100, pinching: true }, 0.1);
  assert.equal(caster.phase, Phase.DRAWING);
  hold({ x: 400, y: 160, pinching: true }, 0.3);
  hold({ x: 405, y: 160 }, 0.2);                     // let go
  assert.equal(caster.phase, Phase.COOLDOWN);
  assert.deepEqual(cutsIn(events), [['cut', { x: 110, y: 100 }, { x: 400, y: 160 }]]);
  assert.deepEqual(events.filter(e => e === 'arm' || e === 'idle'), ['arm', 'idle']);
  hold({ x: 405, y: 160 }, TIMING.cooldown + 0.1);
  assert.equal(caster.phase, Phase.READY);
});

test('a pinch without pointing first does nothing', () => {
  const { caster, events, hold } = setup();
  hold({ pinching: true, x: 10, y: 10 }, 0.3);
  hold({ pinching: true, x: 500, y: 10 }, 0.3);
  hold({}, 0.3);
  assert.equal(caster.phase, Phase.READY);
  assert.deepEqual(events, []);
});

test('a one-frame flicker in the pinch does not end the line', () => {
  const { caster, events, hold } = setup();
  hold({ pointing: true }, 0.2);
  hold({ pinching: true }, 0.1);
  hold({ pinching: true, x: 200, y: 0 }, 0.1);
  hold({ x: 200, y: 0 }, DT);                        // flicker
  hold({ pinching: true, x: 300, y: 0 }, 0.1);
  assert.equal(caster.phase, Phase.DRAWING);
  assert.equal(cutsIn(events).length, 0);
});

test('a line that is too short fizzles instead of cutting', () => {
  const { caster, events, hold } = setup();
  hold({ pointing: true }, 0.2);
  hold({ pinching: true }, 0.1);
  hold({ pinching: true, x: 30, y: 0 }, 0.1);
  hold({ x: 30, y: 0 }, 0.2);
  assert.equal(caster.phase, Phase.READY);
  assert.ok(events.includes('fizzle'));
  assert.equal(cutsIn(events).length, 0);
});

test('losing the hand mid-line releases the cut at the last known point', () => {
  const { caster, events, hold } = setup();
  hold({ pointing: true }, 0.2);
  hold({ pinching: true }, 0.1);
  hold({ pinching: true, x: 300, y: 40 }, 0.1);
  for (let t = 0; t < TIMING.lostHold / 2; t += DT) caster.update({ present: false, kind: 'hand' }, DT);
  assert.equal(caster.phase, Phase.DRAWING);
  for (let t = 0; t < TIMING.lostHold; t += DT) caster.update({ present: false, kind: 'hand' }, DT);
  assert.deepEqual(cutsIn(events), [['cut', { x: 0, y: 0 }, { x: 300, y: 40 }]]);
});

test('the blade is put away if no pinch follows', () => {
  const { caster, hold } = setup();
  hold({ pointing: true }, 0.2);
  hold({}, TIMING.armedTimeout - 0.2);
  assert.equal(caster.phase, Phase.ARMED);
  hold({}, 0.4);
  assert.equal(caster.phase, Phase.READY);
});

test('holding a fist mends, but a brief fist or a fist while drawing does not', () => {
  const brief = setup();
  brief.hold({ fist: true }, TIMING.mendHold * 0.6);
  brief.hold({}, 1);
  brief.hold({ fist: true }, TIMING.mendHold * 0.6);
  assert.deepEqual(brief.events, []);

  const held = setup();
  held.hold({ fist: true }, TIMING.mendHold * 0.5);
  assert.ok(held.caster.mendProgress > 0.4 && held.caster.mendProgress < 0.6);
  held.hold({ fist: true }, TIMING.mendHold * 0.6);
  assert.deepEqual(held.events, ['mend']);
  assert.equal(held.caster.phase, Phase.COOLDOWN);

  const drawing = setup();
  drawing.hold({ pointing: true }, 0.2);
  drawing.hold({ pinching: true }, 0.1);
  drawing.hold({ pinching: true, fist: true, x: 200 }, TIMING.mendHold * 2);
  assert.equal(drawing.caster.phase, Phase.DRAWING);
  assert.ok(!drawing.events.includes('mend'));
});

test('pointer: press, drag, release cuts with no hold times', () => {
  const { caster, events } = setup();
  const frame = (x, down) => caster.update({ present: true, kind: 'pointer', x, y: 50, pointing: true, pinching: down, fist: false }, DT);
  frame(100, false); frame(100, false);
  assert.equal(caster.phase, Phase.ARMED);
  frame(100, true);
  assert.equal(caster.phase, Phase.DRAWING);
  frame(250, true); frame(400, true);
  frame(400, false);
  assert.equal(caster.phase, Phase.COOLDOWN);
  assert.deepEqual(cutsIn(events), [['cut', { x: 100, y: 50 }, { x: 400, y: 50 }]]);
});
