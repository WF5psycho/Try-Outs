import test from 'node:test';
import assert from 'node:assert/strict';
import { HandRoles, AirStick, combinedPose, handsTogether } from '../src/hands.js';

const DT = 1 / 30;
const handAt = (x, y, tag) => { const lm = Array.from({ length: 21 }, () => ({ x, y, z: 0 })); lm.tag = tag; return lm; };

test('the first hand casts, a second hand steers, and roles survive movement and order changes', () => {
  const roles = new HandRoles();
  let r = roles.assign([handAt(0.7, 0.5, 'first')], DT);
  assert.equal(r.caster.tag, 'first');
  assert.equal(r.mover, null);

  r = roles.assign([handAt(0.2, 0.6, 'second'), handAt(0.68, 0.5, 'first')], DT);   // detector lists them the other way round
  assert.equal(r.caster.tag, 'first');
  assert.equal(r.mover.tag, 'second');

  // Both drift a little each frame; roles stay.
  for (let i = 1; i <= 10; i++) {
    r = roles.assign([handAt(0.68 - i * 0.02, 0.5, 'first'), handAt(0.2, 0.6 - i * 0.01, 'second')], DT);
    assert.equal(r.caster.tag, 'first');
    assert.equal(r.mover.tag, 'second');
  }
});

test('the caster keeps its role through a short dropout, then the other hand takes over', () => {
  const roles = new HandRoles();
  roles.assign([handAt(0.7, 0.5, 'first')], DT);
  roles.assign([handAt(0.7, 0.5, 'first'), handAt(0.2, 0.5, 'second')], DT);

  let r = roles.assign([handAt(0.2, 0.5, 'second')], DT);            // caster missed for one frame
  assert.equal(r.caster, null);
  assert.equal(r.mover.tag, 'second');
  r = roles.assign([handAt(0.7, 0.5, 'first'), handAt(0.2, 0.5, 'second')], DT);
  assert.equal(r.caster.tag, 'first');

  for (let t = 0; t < 1; t += DT) r = roles.assign([handAt(0.2, 0.5, 'second')], DT);   // caster gone for good
  assert.equal(r.caster.tag, 'second');
  assert.equal(r.mover, null);
});

test('air stick: grab with a fist, push to steer, open to let go', () => {
  const stick = new AirStick();
  const fist = (x, y) => ({ pose: 'fist', centre: { x, y } });
  assert.deepEqual(stick.update({ pose: 'open', centre: { x: 0.3, y: 0.5 } }, DT), { forward: 0, turn: 0 });
  assert.equal(stick.active, false);

  assert.deepEqual(stick.update(fist(0.3, 0.5), DT), { forward: 0, turn: 0 });       // grab: centred
  assert.equal(stick.active, true);
  assert.deepEqual(stick.update(fist(0.3, 0.49), DT), { forward: 0, turn: 0 });      // inside the dead zone

  let out = stick.update(fist(0.3, 0.3), DT);                                         // hand raised: walk forward
  assert.equal(out.forward, 1);
  assert.equal(out.turn, 0);
  out = stick.update(fist(0.24, 0.5), DT);                                            // hand moved to the player's right
  assert.ok(out.turn > 0.3 && out.turn < 1, `turn ${out.turn}`);
  out = stick.update(fist(0.3, 0.6), DT);                                             // hand lowered: walk back
  assert.ok(out.forward < -0.5);

  stick.update({ pose: 'other', centre: { x: 0.3, y: 0.3 } }, DT);                    // brief flicker keeps the grip
  assert.equal(stick.active, true);
  for (let t = 0; t < 0.4; t += DT) out = stick.update({ pose: 'open', centre: { x: 0.3, y: 0.3 } }, DT);
  assert.equal(stick.active, false);
  assert.deepEqual(out, { forward: 0, turn: 0 });

  stick.update(fist(0.6, 0.6), DT);
  stick.update(null, DT);                                                             // hand left the frame
  assert.equal(stick.active, false);
});

test('two hands pair up only when close together and in the same pose', () => {
  const reading = (pose, x) => ({ pose, palm: 0.1, centre: { x, y: 0.5 } });
  assert.deepEqual(combinedPose(reading('open', 0.4), reading('open', 0.6), 1), { pose: 'both-open', paired: true });
  assert.deepEqual(combinedPose(reading('point', 0.45), reading('point', 0.6), 1), { pose: 'both-point', paired: true });
  // Shoulder width apart: the second hand is just resting in view.
  assert.deepEqual(combinedPose(reading('open', 0.2), reading('open', 0.8), 1), { pose: 'open', paired: false });
  // Different poses, a pose with no two-hand spell, or no second hand.
  assert.equal(combinedPose(reading('open', 0.4), reading('fist', 0.6), 1).pose, 'open');
  assert.equal(combinedPose(reading('fist', 0.4), reading('fist', 0.6), 1).pose, 'fist');
  assert.equal(combinedPose(reading('victory', 0.4), null, 1).pose, 'victory');
  // Distance is measured in palm lengths, so it holds at any distance from the camera.
  const far = (pose, x) => ({ pose, palm: 0.04, centre: { x, y: 0.5 } });
  assert.equal(combinedPose(far('open', 0.46), far('open', 0.54), 1).paired, true);
  assert.equal(combinedPose(far('open', 0.4), far('open', 0.6), 1).paired, false);
});

test('hands close together count as together in any pose, so the second one does not steer', () => {
  const reading = (pose, x) => ({ pose, palm: 0.1, centre: { x, y: 0.5 } });
  // Both fists side by side: the moment a singularity is released. Not a paired pose, but still together.
  assert.equal(combinedPose(reading('fist', 0.4), reading('fist', 0.6), 1).paired, false);
  assert.equal(handsTogether(reading('fist', 0.4), reading('fist', 0.6), 1), true);
  assert.equal(handsTogether(reading('open', 0.2), reading('fist', 0.8), 1), false);
  assert.equal(handsTogether(reading('open', 0.2), null, 1), false);
});
