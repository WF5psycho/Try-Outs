import test from 'node:test';
import assert from 'node:assert/strict';
import { GestureReader, OneEuro, cursorFromHand } from '../src/gestures.js';

// Builds a rough upright hand in image space (y grows downward). `curl` per
// finger is 0 for straight and 1 for folded into the palm.
function hand({ curl = [0, 0, 0, 0], thumbTo = null } = {}) {
  const lm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.8, z: 0 }));
  const set = (i, x, y) => { lm[i] = { x, y, z: 0 }; };
  set(0, 0.5, 0.8);
  const knuckleX = [0.44, 0.48, 0.52, 0.56];
  [5, 9, 13, 17].forEach((mcp, f) => {
    const x = knuckleX[f], c = curl[f];
    set(mcp, x, 0.6);
    // Straight: joints go up from the knuckle. Folded: the finger hooks back down to the palm.
    set(mcp + 1, x, 0.6 - 0.08 * (1 - c) - 0.03 * c);
    set(mcp + 2, x, 0.6 - 0.13 * (1 - c) + 0.01 * c);
    set(mcp + 3, x, 0.6 - 0.17 * (1 - c) + 0.04 * c);
  });
  set(1, 0.44, 0.76); set(2, 0.40, 0.71); set(3, 0.37, 0.66); set(4, 0.35, 0.62);
  if (thumbTo !== null) { lm[4] = { x: lm[thumbTo].x + 0.01, y: lm[thumbTo].y + 0.01, z: 0 }; }
  return lm;
}
const ASPECT = 1;

test('open hand', () => {
  const g = new GestureReader().read(hand(), ASPECT);
  assert.equal(g.open, true);
  assert.equal(g.pointing, false);
  assert.equal(g.pinching, false);
  assert.equal(g.fist, false);
});

test('pointing: index out, others folded', () => {
  const g = new GestureReader().read(hand({ curl: [0, 1, 1, 1] }), ASPECT);
  assert.equal(g.pointing, true);
  assert.equal(g.fist, false);
  assert.equal(g.open, false);
});

test('pinch: thumb tip on index tip, with or without the other fingers out', () => {
  assert.equal(new GestureReader().read(hand({ curl: [0.35, 0, 0, 0], thumbTo: 8 }), ASPECT).pinching, true);
  const g = new GestureReader().read(hand({ curl: [0.35, 1, 1, 1], thumbTo: 8 }), ASPECT);
  assert.equal(g.pinching, true);
  assert.equal(g.pointing, false);
  assert.equal(g.fist, false);
});

test('victory, horns and thumbs-up', () => {
  assert.equal(new GestureReader().read(hand({ curl: [0, 0, 1, 1] }), ASPECT).pose, 'victory');
  assert.equal(new GestureReader().read(hand({ curl: [0, 1, 1, 0] }), ASPECT).pose, 'horns');
  const thumbsUp = hand({ curl: [1, 1, 1, 1] });
  thumbsUp[4] = { x: 0.4, y: 0.42, z: 0 };            // thumb raised well clear of the folded fingers
  assert.equal(new GestureReader().read(thumbsUp, ASPECT).pose, 'thumb');
  assert.equal(new GestureReader().read(hand({ curl: [0, 0, 0, 1] }), ASPECT).pose, 'three');
  assert.equal(new GestureReader().read(hand({ curl: [1, 1, 1, 0], thumbTo: 8 }), ASPECT).pose, 'pinky');
  // A half-raised pinky while pointing is still pointing.
  assert.equal(new GestureReader().read(hand({ curl: [0, 1, 1, 0.75] }), ASPECT).pose, 'point');
});

test('the cursor follows the fingertip when pointing and the hand centre otherwise', () => {
  const pointing = new GestureReader().read(hand({ curl: [0, 1, 1, 1] }), ASPECT);
  const open = new GestureReader().read(hand(), ASPECT);
  assert.ok(cursorFromHand(pointing).v < cursorFromHand(open).v, 'fingertip is above the knuckles');
  const fist = new GestureReader().read(hand({ curl: [1, 1, 1, 1], thumbTo: 8 }), ASPECT);
  assert.deepEqual(cursorFromHand(open), cursorFromHand(fist));
});

test('fist is not mistaken for a pinch', () => {
  const g = new GestureReader().read(hand({ curl: [1, 1, 1, 1], thumbTo: 8 }), ASPECT);
  assert.equal(g.fist, true);
  assert.equal(g.pinching, false);
});

test('pinch has hysteresis: a small opening does not release it', () => {
  const reader = new GestureReader();
  const pinched = hand({ curl: [0.35, 0, 0, 0], thumbTo: 8 });
  assert.equal(reader.read(pinched, ASPECT).pinching, true);
  const slightlyOpen = structuredClone(pinched);
  slightlyOpen[4].x -= 0.09; // about 0.4 palm lengths apart: between the on and off thresholds
  const g = reader.read(slightlyOpen, ASPECT);
  assert.ok(g.pinchDist > 0.32 && g.pinchDist < 0.52, `pinchDist ${g.pinchDist}`);
  assert.equal(g.pinching, true);
  assert.equal(new GestureReader().read(slightlyOpen, ASPECT).pinching, false);
  assert.equal(reader.read(hand(), ASPECT).pinching, false);
});

test('OneEuro converges on a steady value and passes the first sample through', () => {
  const f = new OneEuro();
  assert.equal(f.filter(10, 1 / 60), 10);
  let v = 0;
  for (let i = 0; i < 120; i++) v = f.filter(20, 1 / 60);
  assert.ok(Math.abs(v - 20) < 0.05, `got ${v}`);
});
