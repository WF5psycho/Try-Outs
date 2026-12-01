// Run with: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { box, prism, extrude, volume, centroid, slice, straddles, uniquePoints } from '../src/geom.js';

const GREY = [0.5, 0.5, 0.5], CAP = [1, 1, 1];
const near = (a, b, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);

/** Every edge of a closed, consistently wound mesh appears once in each direction. */
function assertWatertight(pos) {
  const key = (i) => [pos[i], pos[i + 1], pos[i + 2]].map(n => Math.round(n * 1e4)).join(',');
  const edges = new Map();
  for (let i = 0; i < pos.length; i += 9) {
    const k = [key(i), key(i + 3), key(i + 6)];
    for (let e = 0; e < 3; e++) {
      const id = k[e] + '>' + k[(e + 1) % 3];
      edges.set(id, (edges.get(id) || 0) + 1);
    }
  }
  for (const [id, n] of edges) {
    const [a, b] = id.split('>');
    assert.equal(n, 1, `edge ${id} used ${n} times`);
    assert.equal(edges.get(b + '>' + a), 1, `edge ${id} has no opposite`);
  }
}

test('primitive volumes match the formulas', () => {
  near(volume(box(2, 3, 4, GREY).pos), 24);
  near(volume(extrude([[0, 0], [4, 0], [0, 3]], 2, GREY).pos), 12);
  // Square pyramid: base side = r * sqrt(2), volume = base area * h / 3.
  near(volume(prism(4, 1, 0, 3, GREY).pos), 2);
  // Frustum box, top face half the size: V = h/3 * (A1 + A2 + sqrt(A1 A2)).
  near(volume(box(2, 3, 2, GREY, 0.5).pos), (3 / 3) * (4 + 1 + 2));
});

test('primitives are closed and wound outward', () => {
  for (const s of [box(1, 2, 3, GREY, 0.6), prism(9, 1, 0.7, 2, GREY), prism(5, 1, 0, 2, GREY), extrude([[0, 0], [2, 0], [1, 1]], 1, GREY)]) {
    assertWatertight(s.pos);
    assert.ok(volume(s.pos) > 0);
  }
});

test('slicing conserves volume and yields closed halves', () => {
  const solids = [box(2, 3, 4, GREY), prism(10, 1, 0.8, 5, GREY), prism(6, 1.5, 0, 4, GREY), box(3, 2, 3, GREY, 0.5)];
  const planes = [[0, 1, 0, 0.3], [0.3, 0.9, 0.1, 0.2], [1, 0, 0, -0.25], [0.6, 0.5, -0.62, 0.1], [0, 1, 0, 0]];
  for (const solid of solids) {
    const total = volume(solid.pos);
    for (const [x, y, z, d] of planes) {
      const l = Math.hypot(x, y, z);
      const r = slice(solid, x / l, y / l, z / l, d, CAP);
      assert.ok(r, 'plane through the middle should split the solid');
      near(volume(r.above.pos) + volume(r.below.pos), total, 1e-3);
      assertWatertight(r.above.pos);
      assertWatertight(r.below.pos);
      assert.equal(r.above.pos.length, r.above.col.length);
    }
  }
});

test('halves end up on the correct side of the plane', () => {
  const r = slice(box(2, 2, 2, GREY), 0, 1, 0, 0.5, CAP);
  near(volume(r.above.pos), 2);
  near(volume(r.below.pos), 6);
  assert.ok(centroid(r.above.pos)[1] > 0.5);
  assert.ok(centroid(r.below.pos)[1] < 0.5);
  for (let i = 1; i < r.above.pos.length; i += 3) assert.ok(r.above.pos[i] >= 0.5 - 1e-5);
});

test('a second cut works on a piece that was already cut', () => {
  const first = slice(box(2, 2, 2, GREY), 0, 1, 0, 0, CAP);
  const second = slice(first.above, Math.SQRT1_2, Math.SQRT1_2, 0, 0.4, CAP);
  assert.ok(second);
  near(volume(second.above.pos) + volume(second.below.pos), 4, 1e-3);
  assertWatertight(second.above.pos);
});

test('misses and slivers are rejected', () => {
  const b = box(2, 2, 2, GREY);
  assert.equal(slice(b, 0, 1, 0, 5, CAP), null);          // plane above the box
  assert.equal(slice(b, 0, 1, 0, 1, CAP), null);          // plane on the top face
  assert.equal(slice(b, 0, 1, 0, 0.99999, CAP), null);    // sliver thinner than the minimum
  assert.equal(straddles(b.pos, 0, 1, 0, 5), false);
  assert.equal(straddles(b.pos, 0, 1, 0, 0), true);
});

test('cap is coloured and unique points are deduplicated', () => {
  const r = slice(box(2, 2, 2, [0.2, 0.2, 0.2]), 0, 1, 0, 0, CAP);
  const n = r.above.col.length;
  assert.deepEqual(Array.from(r.above.col.slice(n - 3)), CAP);
  assert.equal(uniquePoints(box(1, 1, 1, GREY).pos).length, 8 * 3);
  // 8 corners, the 4 points where the cut crosses each side face diagonal, and the cap centre.
  assert.equal(uniquePoints(r.above.pos).length, 13 * 3);
});
