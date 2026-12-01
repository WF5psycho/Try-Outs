import test from 'node:test';
import assert from 'node:assert/strict';
import { recognise, RUNE_OUTLINES } from '../src/runes.js';

/** Deterministic pseudo-random numbers, so a failure can be reproduced. */
function mulberry(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CLOSED = new Set(['circle', 'triangle', 'square', 'star', 'infinity']);

/**
 * Draw a rune the way a person might: any size and place, a little tilted,
 * squashed, wobbly, in either direction, at uneven speed, and for closed
 * shapes starting anywhere along the outline.
 */
function scribble(name, rand, { wobble = 0.03, tilt = 0.2, squash = 0.2 } = {}) {
  let outline = RUNE_OUTLINES[name].map(p => p.slice());
  // Fill in long straight edges so the wobble has points to act on.
  const dense = [];
  for (let i = 0; i < outline.length - 1; i++) {
    const [ax, ay] = outline[i], [bx, by] = outline[i + 1];
    const steps = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) * 14 * (0.6 + rand() * 0.8)));
    for (let k = 0; k < steps; k++) dense.push([ax + (bx - ax) * k / steps, ay + (by - ay) * k / steps]);
  }
  dense.push(outline[outline.length - 1]);
  outline = dense;
  if (CLOSED.has(name)) {
    const shift = Math.floor(rand() * (outline.length - 1));
    outline = [...outline.slice(shift, -1), ...outline.slice(0, shift), outline[shift]];
  }
  if (rand() < 0.5) outline.reverse();
  const size = 90 + rand() * 320, angle = (rand() - 0.5) * 2 * tilt;
  const sx = 1 + (rand() - 0.5) * 2 * squash, sy = 1 + (rand() - 0.5) * 2 * squash;
  const ox = 200 + rand() * 600, oy = 150 + rand() * 300, c = Math.cos(angle), s = Math.sin(angle);
  return outline.map(([x, y]) => {
    const px = (x - 0.5) * sx + (rand() - 0.5) * 2 * wobble, py = (y - 0.5) * sy + (rand() - 0.5) * 2 * wobble;
    return { x: ox + (px * c - py * s) * size, y: oy + (px * s + py * c) * size };
  });
}

test('every rune is recognised when drawn cleanly', () => {
  const rand = mulberry(1);
  for (const name of Object.keys(RUNE_OUTLINES)) {
    const result = recognise(scribble(name, rand, { wobble: 0, tilt: 0, squash: 0 }));
    assert.ok(result, `${name} was not recognised at all`);
    assert.equal(result.name, name);
  }
});

test('runes survive sloppy drawing, and are not mistaken for each other', () => {
  const rand = mulberry(2), trials = 60, report = [];
  let worst = 1;
  for (const name of Object.keys(RUNE_OUTLINES)) {
    const got = {};
    for (let i = 0; i < trials; i++) {
      const result = recognise(scribble(name, rand));
      const key = result ? result.name : 'nothing';
      got[key] = (got[key] || 0) + 1;
    }
    const rate = (got[name] || 0) / trials;
    worst = Math.min(worst, rate);
    const wrong = Object.entries(got).filter(([k]) => k !== name).map(([k, n]) => `${k}×${n}`).join(' ');
    report.push(`${name.padEnd(9)} ${(rate * 100).toFixed(0).padStart(3)}%  ${wrong}`);
    // Being read as the wrong spell is worse than not being read: allow very few of those.
    const mistaken = trials - (got[name] || 0) - (got.nothing || 0);
    assert.ok(mistaken <= trials * 0.05, `${name} was read as another rune ${mistaken} times: ${wrong}`);
  }
  console.log(report.join('\n'));
  assert.ok(worst >= 0.85, `worst recognition rate ${(worst * 100).toFixed(0)}%\n${report.join('\n')}`);
});

test('a line is a line in any direction, and reports where it started and ended', () => {
  for (const [ax, ay, bx, by] of [[100, 100, 500, 130], [300, 400, 320, 80], [600, 300, 200, 500]]) {
    const stroke = Array.from({ length: 20 }, (_, i) => ({ x: ax + (bx - ax) * i / 19, y: ay + (by - ay) * i / 19 + Math.sin(i) * 3 }));
    const result = recognise(stroke);
    assert.equal(result.name, 'line');
    assert.deepEqual(result.start, stroke[0]);
    assert.deepEqual(result.end, stroke[19]);
  }
});

test('size, centre and rejects', () => {
  const rand = mulberry(3);
  const circle = scribble('circle', rand, { wobble: 0, tilt: 0, squash: 0 });
  const result = recognise(circle);
  const xs = circle.map(p => p.x), ys = circle.map(p => p.y);
  assert.ok(Math.abs(result.centre.x - (Math.min(...xs) + Math.max(...xs)) / 2) < 1e-6);
  assert.ok(Math.abs(result.size - Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))) < 1e-6);
  assert.ok(result.score > 0.7);

  assert.equal(recognise([{ x: 5, y: 5 }]), null, 'a single point');
  assert.equal(recognise(circle.map(p => ({ x: p.x * 0.05, y: p.y * 0.05 }))), null, 'too small to mean anything');
  // A scribble that is none of the shapes.
  const mess = Array.from({ length: 60 }, () => ({ x: 300 + rand() * 300, y: 200 + rand() * 300 }));
  assert.equal(recognise(mess), null);
});
