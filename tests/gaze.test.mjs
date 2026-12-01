import test from 'node:test';
import assert from 'node:assert/strict';
import { readGaze, HeadLook } from '../src/gaze.js';

const DT = 1 / 30;

// A face in the camera image (not mirrored): 0.2 wide, 0.3 tall, centred at (0.5, 0.5).
// `nose` shifts the nose tip, `iris` shifts both irises within their eyes.
function face({ nose = [0, 0], iris = 0, scale = 1 } = {}) {
  const lm = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const set = (i, x, y) => { lm[i] = { x: 0.5 + x * scale, y: 0.5 + y * scale, z: 0 }; };
  set(234, -0.1, 0); set(454, 0.1, 0);        // sides of the face
  set(10, 0, -0.15); set(152, 0, 0.15);       // forehead, chin
  set(1, nose[0], nose[1]);                   // nose tip
  set(33, -0.07, -0.04); set(133, -0.03, -0.04); set(468, -0.05 + iris, -0.04);
  set(362, 0.03, -0.04); set(263, 0.07, -0.04); set(473, 0.05 + iris, -0.04);
  return lm;
}

test('facing the camera reads as centred, at any distance', () => {
  for (const scale of [0.5, 1, 2]) {
    const g = readGaze(face({ scale }));
    assert.ok(Math.abs(g.x) < 1e-9 && Math.abs(g.y) < 1e-9);
  }
  // The same head turn reads the same whether the player sits near or far.
  const near = readGaze(face({ nose: [-0.03, 0], scale: 2 })), far = readGaze(face({ nose: [-0.03, 0], scale: 0.5 }));
  assert.ok(Math.abs(near.x - far.x) < 1e-9);
});

test('directions: the player\'s right is the image\'s left', () => {
  assert.ok(readGaze(face({ nose: [-0.03, 0] })).x > 0, 'nose toward image-left = looking right');
  assert.ok(readGaze(face({ nose: [0.03, 0] })).x < 0, 'nose toward image-right = looking left');
  assert.ok(readGaze(face({ nose: [0, -0.03] })).y > 0, 'nose up in the image = looking up');
  assert.ok(readGaze(face({ iris: -0.01 })).x > 0, 'irises toward image-left = eyes right');
  assert.ok(readGaze(face({ nose: [-0.03, 0], iris: -0.01 })).x > readGaze(face({ nose: [-0.03, 0] })).x, 'eyes add to the head');
});

test('works without iris landmarks (468-point mesh)', () => {
  const lm = face({ nose: [-0.03, 0], iris: -0.01 }).slice(0, 468);
  assert.ok(readGaze(lm).x > 0);
});

function settle(look, lm, seconds) {
  let out;
  for (let t = 0; t < seconds; t += DT) out = look.update(lm, DT);
  return out;
}

test('the first second sets "straight ahead", wherever the player sits', () => {
  const look = new HeadLook();
  const slouched = face({ nose: [0.02, 0.02] });           // resting pose is off-centre
  let out = look.update(slouched, DT);
  assert.equal(out.tracking, false);
  out = settle(look, slouched, 1.5);
  assert.equal(out.tracking, true);
  assert.equal(out.yaw, 0);
  assert.equal(out.turn, 0);
  assert.ok(Math.abs(out.pitch) < 0.01);
});

test('the view swings with the head, further than the head, and swings back', () => {
  const look = new HeadLook();
  settle(look, face(), 1.5);
  assert.equal(settle(look, face({ nose: [-0.004, 0] }), 1).yaw, 0, 'small movements are ignored');
  const slight = settle(look, face({ nose: [-0.012, 0] }), 1);
  const more = settle(look, face({ nose: [-0.025, 0] }), 1);
  assert.ok(slight.yaw > 0.1 && slight.yaw < more.yaw, `slight ${slight.yaw}, more ${more.yaw}`);
  assert.equal(slight.turn, 0, 'a glance does not turn the body');
  assert.ok(settle(look, face({ nose: [0.025, 0] }), 1).yaw < -0.3, 'left is negative');
  assert.equal(settle(look, face(), 1.5).yaw, 0, 'looking back returns the view');
});

test('turning the head far also turns the body, and the view swing is capped', () => {
  const look = new HeadLook();
  settle(look, face(), 1.5);
  const far = settle(look, face({ nose: [-0.06, 0] }), 1);
  assert.equal(far.yaw, 0.95);
  assert.equal(far.turn, 1);
  const part = settle(look, face({ nose: [-0.044, 0] }), 1);
  assert.ok(part.turn > 0 && part.turn < 1, `turn ${part.turn}`);
  assert.equal(settle(look, face({ nose: [0.06, 0] }), 1).turn, -1);
});

test('the view does not jump: it eases toward where the head is', () => {
  const look = new HeadLook();
  settle(look, face(), 1.5);
  const first = look.update(face({ nose: [-0.05, 0] }), DT);
  assert.ok(first.yaw < 0.3, `one frame moved the view ${first.yaw}`);
});

test('tilting the head tilts the view, within limits', () => {
  const look = new HeadLook();
  settle(look, face(), 1.5);
  assert.ok(settle(look, face({ nose: [0, -0.03] }), 1).pitch > 0.2, 'up');
  assert.ok(settle(look, face({ nose: [0, 0.03] }), 1).pitch < -0.2, 'down');
  assert.equal(settle(look, face({ nose: [0, -0.14] }), 1).pitch, 0.8);
});

test('losing the face eases the view back; recentering starts over', () => {
  const look = new HeadLook();
  settle(look, face(), 1.5);
  settle(look, face({ nose: [-0.05, -0.03] }), 1);
  let out = look.update(null, DT);
  assert.equal(out.turn, 0);
  assert.equal(out.tracking, false);
  out = settle(look, null, 4);
  assert.ok(Math.abs(out.pitch) < 0.01 && Math.abs(out.yaw) < 0.01);

  // Recentre while looking to the side: that side becomes the new straight ahead.
  look.recenter();
  out = settle(look, face({ nose: [-0.05, 0] }), 1.5);
  assert.equal(out.yaw, 0);
});
