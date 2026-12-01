import test from 'node:test';
import assert from 'node:assert/strict';
import { Spellbook, Phase, TIMING, CHANNELS, RUNE_SPELLS } from '../src/spellbook.js';
import { RUNE_OUTLINES } from '../src/runes.js';

const DT = 1 / 60;

function setup(allow = () => true) {
  const events = [];
  const book = new Spellbook({ minSize: () => 40, allow, emit: (type, data) => events.push([type, data]) });
  const frame = (x, y, pen, kind = 'hand') => book.update({ present: true, kind, x, y, pen }, DT);
  /** Hold still for a while with the pen up. */
  const rest = (seconds, x = 0, y = 0) => { for (let t = 0; t < seconds; t += DT) frame(x, y, false); };
  /** Draw a rune's outline, `size` pixels across, centred on (cx, cy), then lift the pen. */
  const draw = (name, cx = 400, cy = 300, size = 200) => {
    const outline = RUNE_OUTLINES[name];
    for (let i = 0; i < outline.length - 1; i++) {
      const [ax, ay] = outline[i], [bx, by] = outline[i + 1];
      for (let k = 0; k <= 12; k++) frame(cx + (ax + (bx - ax) * k / 12 - 0.5) * size, cy + (ay + (by - ay) * k / 12 - 0.5) * size, true);
    }
    const [lx, ly] = outline[outline.length - 1];
    rest(TIMING.releaseHold + 0.05, cx + (lx - 0.5) * size, cy + (ly - 0.5) * size);
  };
  const names = () => events.map(e => e[0]);
  const of = (type) => events.filter(e => e[0] === type).map(e => e[1]);
  return { book, events, frame, rest, draw, names, of };
}

test('every rune casts its spell where it was drawn', () => {
  for (const [rune, spell] of Object.entries(RUNE_SPELLS)) {
    const { draw, of, rest } = setup();
    rest(0.1);
    draw(rune, 500, 260, 180);
    const casts = of('cast');
    assert.equal(casts.length, 1, `${rune} should cast once`);
    assert.equal(casts[0].spell, spell);
    assert.equal(casts[0].rune.name, rune);
    assert.ok(Math.abs(casts[0].rune.centre.x - 500) < 12 && Math.abs(casts[0].rune.centre.y - 260) < 12, `${rune} centre`);
  }
});

test('a line reports its two ends, for the cut', () => {
  const { frame, rest, of } = setup();
  rest(0.1, 100, 100);
  for (let i = 0; i <= 20; i++) frame(100 + i * 15, 100 + i * 3, true);
  rest(0.2, 430, 140);                               // the fingertip jumps as the pinch opens
  const [cast] = of('cast');
  assert.equal(cast.spell, 'sunder');
  assert.deepEqual(cast.rune.start, { x: 100, y: 100 });
  assert.deepEqual(cast.rune.end, { x: 400, y: 160 });
});

test('a one-frame flicker of the pen does not end the stroke', () => {
  const { book, frame, of } = setup();
  frame(100, 100, false);
  for (let i = 0; i <= 10; i++) frame(100 + i * 10, 100, true);
  frame(200, 100, false);                            // flicker
  for (let i = 0; i <= 10; i++) frame(200 + i * 10, 100, true);
  assert.equal(book.phase, Phase.DRAWING);
  assert.equal(of('cast').length, 0);
  assert.ok(book.points.length > 15, 'still one stroke');
});

test('a scribble fizzles, a twitch is ignored, a lost hand finishes the stroke', () => {
  const scribble = setup();
  scribble.rest(0.1);
  let seed = 7;
  const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 60; i++) scribble.frame(300 + rand() * 300, 200 + rand() * 300, true);
  scribble.rest(0.2);
  assert.deepEqual(scribble.names().filter(n => n !== 'stroke'), ['fizzle']);

  const twitch = setup();
  twitch.rest(0.1, 50, 50);
  twitch.frame(50, 50, true); twitch.frame(52, 51, true);
  twitch.rest(0.2, 52, 51);
  assert.deepEqual(twitch.names().filter(n => n !== 'stroke'), []);

  const lost = setup();
  lost.rest(0.1, 100, 100);
  for (let i = 0; i <= 20; i++) lost.frame(100 + i * 15, 100, true);
  for (let t = 0; t < TIMING.lostHold / 2; t += DT) lost.book.update({ present: false, kind: 'hand' }, DT);
  assert.equal(lost.book.phase, Phase.DRAWING);
  for (let t = 0; t < TIMING.lostHold; t += DT) lost.book.update({ present: false, kind: 'hand' }, DT);
  assert.equal(lost.of('cast')[0].spell, 'sunder');
});

test('channelled spells follow the cursor until their time is up, or the pen is pressed', () => {
  const timed = setup();
  timed.rest(0.1);
  timed.draw('vee', 300, 300);
  assert.equal(timed.book.phase, Phase.CHANNELING);
  assert.equal(timed.book.activeSpell, 'lance');
  timed.rest(1, 640, 200);
  assert.deepEqual(timed.of('channel').at(-1), { spell: 'lance', x: 640, y: 200 });
  timed.rest(CHANNELS.lance, 640, 200);
  assert.deepEqual(timed.of('channel-end'), [{ spell: 'lance' }]);
  assert.equal(timed.book.phase, Phase.READY);

  const tapped = setup();
  tapped.rest(0.1);
  tapped.draw('infinity');
  tapped.rest(0.5, 200, 200);
  tapped.frame(200, 200, true);                      // tap: let go of what is being carried
  assert.deepEqual(tapped.of('channel-end'), [{ spell: 'lift' }]);
  assert.equal(tapped.of('cast').length, 1, 'the tap is not the start of a new rune');

  const outside = setup();
  outside.rest(0.1);
  outside.draw('infinity');
  outside.book.interrupt();                          // e.g. out of mana
  assert.deepEqual(outside.of('channel-end'), [{ spell: 'lift' }]);
});

test('a spell the caster cannot afford is refused, and others still work', () => {
  const { draw, rest, of, names } = setup((spell) => spell !== 'meteor');
  rest(0.1);
  draw('triangle');
  assert.deepEqual(of('denied'), [{ spell: 'meteor' }]);
  assert.ok(!names().includes('cast'));
  rest(TIMING.denyRest + 0.1);
  draw('circle');
  assert.equal(of('cast')[0].spell, 'singularity');
});

test('casting directly (keys, buttons) aims at the cursor and respects the cooldown', () => {
  const { book, rest, of } = setup();
  rest(0.1, 320, 240);
  assert.equal(book.castDirect('meteor'), true);
  assert.deepEqual(of('cast')[0].rune.centre, { x: 320, y: 240 });
  assert.equal(book.castDirect('meteor'), false, 'still resting');
  assert.equal(book.castDirect('mend'), true, 'mend is always available');
  rest(1.5, 320, 240);
  assert.equal(book.castDirect('sunder'), true);
  const line = of('cast').at(-1).rune;
  assert.ok(line.end.x - line.start.x > 100 && line.start.y === line.end.y, 'a level cut through the cursor');
});

test('pointer input: press, draw, release, with no hold times', () => {
  const { book, of } = setup();
  const frame = (x, y, pen) => book.update({ present: true, kind: 'pointer', x, y, pen }, DT);
  frame(100, 50, true);                              // the press is the very first input
  assert.equal(book.phase, Phase.DRAWING);
  for (let i = 1; i <= 10; i++) frame(100 + i * 30, 50, true);
  frame(400, 50, false);
  assert.equal(of('cast')[0].spell, 'sunder');
});

test('a fast mouse stroke is captured in full even when frames are slow', () => {
  const { book, of } = setup();
  // Three frames only: press, one frame carrying a whole circle, release.
  const circle = Array.from({ length: 40 }, (_, i) => ({ x: 400 + 100 * Math.cos(i / 39 * 2 * Math.PI), y: 300 + 100 * Math.sin(i / 39 * 2 * Math.PI) }));
  book.update({ present: true, kind: 'pointer', x: 500, y: 300, pen: true, path: [circle[0]] }, 0.05);
  book.update({ present: true, kind: 'pointer', x: 500, y: 300, pen: true, path: circle.slice(1) }, 0.05);
  book.update({ present: true, kind: 'pointer', x: 500, y: 300, pen: false, path: [] }, 0.05);
  assert.equal(of('cast')[0].spell, 'singularity');

  // A press and release inside a single frame still delivers the stroke.
  const quick = setup();
  const line = Array.from({ length: 20 }, (_, i) => ({ x: 100 + i * 20, y: 200 }));
  quick.book.update({ present: true, kind: 'pointer', x: 480, y: 200, pen: true, path: line }, 0.05);
  quick.book.update({ present: true, kind: 'pointer', x: 480, y: 200, pen: false, path: [] }, 0.05);
  assert.equal(quick.of('cast')[0].spell, 'sunder');
});
