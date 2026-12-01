import test from 'node:test';
import assert from 'node:assert/strict';
import { Spellbook, Phase, TIMING } from '../src/spellbook.js';

const DT = 1 / 60;

function setup() {
  const events = [];
  const book = new Spellbook({ minLength: () => 60, emit: (type, data) => events.push(data ? [type, data] : [type]) });
  /** Feed the same input for a number of seconds. */
  const hold = (pose, seconds, x = 0, y = 0, kind = 'hand') => {
    for (let t = 0; t < seconds - 1e-9; t += DT) book.update({ present: true, kind, x, y, pose }, DT);
  };
  const gone = (seconds) => {
    for (let t = 0; t < seconds - 1e-9; t += DT) book.update({ present: false, kind: 'hand' }, DT);
  };
  const names = () => events.map(e => e[0]);
  const of = (type) => events.filter(e => e[0] === type).map(e => e[1]);
  return { book, events, hold, gone, names, of };
}

test('sunder: point, pinch, drag, let go casts one cut along the line', () => {
  const { book, hold, names, of } = setup();
  hold('other', 0.1, 100, 100);
  assert.equal(book.phase, Phase.READY);
  hold('point', 0.2, 100, 100);
  assert.equal(book.phase, Phase.ARMED);
  hold('open', 0.5, 100, 100);                      // hand opens on the way to a pinch: no ember forms
  assert.equal(book.phase, Phase.ARMED);
  hold('pinch', 0.1, 110, 100);
  assert.equal(book.phase, Phase.DRAWING);
  hold('pinch', 0.3, 400, 160);
  hold('open', 0.2, 430, 120);                      // let go: the fingertip jumps as the hand opens
  assert.equal(book.phase, Phase.COOLDOWN);
  assert.equal(book.activeSpell, 'sunder');
  assert.deepEqual(of('cut'), [{ start: { x: 110, y: 100 }, end: { x: 400, y: 160 } }]);
  assert.deepEqual(names().filter(n => n !== 'draw'), ['arm', 'idle', 'cut']);
  hold('other', TIMING.cooldown + 0.1);
  assert.equal(book.phase, Phase.READY);
});

test('sunder: a pinch without pointing first does nothing', () => {
  const { book, events, hold } = setup();
  hold('pinch', 0.3, 10, 10);
  hold('pinch', 0.3, 500, 10);
  hold('other', 0.3);
  assert.equal(book.phase, Phase.READY);
  assert.deepEqual(events, []);
});

test('sunder: a one-frame flicker in the pinch does not end the line', () => {
  const { book, hold, of } = setup();
  hold('point', 0.2);
  hold('pinch', 0.2, 200, 0);
  hold('other', DT, 200, 0);
  hold('pinch', 0.1, 300, 0);
  assert.equal(book.phase, Phase.DRAWING);
  assert.equal(of('cut').length, 0);
});

test('sunder: a short line fizzles, and a lost hand releases at the last point', () => {
  const short = setup();
  short.hold('point', 0.2);
  short.hold('pinch', 0.2, 30, 0);
  short.hold('other', 0.2, 30, 0);
  assert.equal(short.book.phase, Phase.READY);
  assert.ok(short.names().includes('fizzle'));
  assert.equal(short.of('cut').length, 0);

  const lost = setup();
  lost.hold('point', 0.2);
  lost.hold('pinch', 0.1);
  lost.hold('pinch', 0.1, 300, 40);
  lost.gone(TIMING.lostHold / 2);
  assert.equal(lost.book.phase, Phase.DRAWING);
  lost.gone(TIMING.lostHold);
  assert.deepEqual(lost.of('cut'), [{ start: { x: 0, y: 0 }, end: { x: 300, y: 40 } }]);
});

test('sunder: the blade is put away if no pinch follows', () => {
  const { book, hold } = setup();
  hold('point', 0.2);
  hold('other', TIMING.armedTimeout - 0.2);
  assert.equal(book.phase, Phase.ARMED);
  hold('other', 0.4);
  assert.equal(book.phase, Phase.READY);
});

test('ember: an open hand charges, a fist throws where the open hand aimed', () => {
  const { book, hold, names, of } = setup();
  hold('open', TIMING.openHold + 0.1, 300, 200);
  assert.equal(book.phase, Phase.CHARGING);
  assert.equal(book.activeSpell, 'ember');
  hold('open', TIMING.chargeTime / 2, 320, 210);
  assert.ok(book.charge > 0.45 && book.charge < 0.75, `charge ${book.charge}`);
  hold('other', 0.1, 322, 215);                      // fingers half closed on the way to a fist
  hold('fist', 0.1, 330, 240);
  assert.equal(book.phase, Phase.COOLDOWN);
  const [shot] = of('launch');
  assert.equal(shot.x, 320); assert.equal(shot.y, 210);
  assert.ok(shot.power > 0.45 && shot.power < 0.75);
  assert.equal(names()[0], 'charge-start');
  assert.equal(of('launch').length, 1);
});

test('ember: fully charged caps at 1, and dropping the pose cancels it', () => {
  const full = setup();
  full.hold('open', TIMING.openHold + TIMING.chargeTime * 2);
  full.hold('fist', 0.1);
  assert.equal(full.of('launch')[0].power, 1);

  const dropped = setup();
  dropped.hold('open', 1);
  dropped.hold('victory', TIMING.poseSlack + 0.1);
  assert.ok(dropped.names().includes('charge-cancel'));
  assert.equal(dropped.of('launch').length, 0);

  const lost = setup();
  lost.hold('open', 1);
  lost.gone(TIMING.lostHold + 0.1);
  assert.ok(lost.names().includes('charge-cancel'));
  assert.equal(lost.book.phase, Phase.NO_HAND);
});

test('ember: the fist left over from a throw does not start a mend', () => {
  const { book, hold, names } = setup();
  hold('open', 1);
  hold('fist', 0.1);
  hold('thumb', TIMING.mendHold * 3);               // a fist with the thumb out reads as thumbs-up
  assert.ok(!names().includes('mend'));
  hold('other', 0.2);
  hold('thumb', TIMING.mendHold + 0.2);
  assert.ok(names().includes('mend'));
  assert.equal(book.activeSpell, 'mend');
});

test('lift: a victory sign lifts until it is released, with slack for flicker', () => {
  const { book, hold, names, of } = setup();
  hold('victory', TIMING.victoryHold + 0.1, 500, 300);
  assert.equal(book.phase, Phase.LIFTING);
  assert.deepEqual(of('lift-start'), [{ x: 500, y: 300 }]);
  hold('victory', 0.3, 600, 250);
  hold('other', TIMING.poseSlack / 2, 600, 250);
  hold('victory', 0.2, 650, 250);
  assert.equal(book.phase, Phase.LIFTING);
  assert.deepEqual(of('lift').at(-1), { x: 650, y: 250 });
  hold('other', TIMING.poseSlack + 0.1, 650, 250);
  assert.equal(book.phase, Phase.READY);
  assert.equal(names().filter(n => n === 'lift-end').length, 1);
});

test('storm: horns strike once per cooldown while held', () => {
  const { book, hold, of } = setup();
  hold('horns', TIMING.hornsHold - 0.1, 200, 100);
  assert.equal(of('strike').length, 0);
  hold('horns', 0.2, 200, 100);
  assert.deepEqual(of('strike'), [{ x: 200, y: 100 }]);
  assert.equal(book.activeSpell, 'storm');
  hold('horns', TIMING.stormCooldown + 0.2, 240, 100);
  assert.equal(of('strike').length, 2);
});

test('mend: a held thumbs-up rebuilds, a brief one does not, and it cancels held spells', () => {
  const brief = setup();
  brief.hold('thumb', TIMING.mendHold * 0.6);
  brief.hold('other', 1);
  brief.hold('thumb', TIMING.mendHold * 0.6);
  assert.deepEqual(brief.events, []);

  const held = setup();
  held.hold('thumb', 0.1);                           // first frames move no-hand to ready
  held.hold('thumb', TIMING.mendHold * 0.5);
  assert.ok(held.book.mendProgress > 0.4 && held.book.mendProgress < 0.7);
  held.hold('thumb', TIMING.mendHold * 0.6);
  assert.deepEqual(held.names(), ['mend']);
  assert.equal(held.book.phase, Phase.COOLDOWN);

  const lifting = setup();
  lifting.hold('victory', 0.5);
  lifting.book.mend();                               // the Mend button
  assert.deepEqual(lifting.names().slice(-2), ['lift-end', 'mend']);
});

test('pointer input skips the hold times', () => {
  const { book, of } = setup();
  const frame = (pose, x) => book.update({ present: true, kind: 'pointer', x, y: 50, pose }, DT);
  frame('point', 100); frame('point', 100);
  assert.equal(book.phase, Phase.ARMED);
  frame('pinch', 100);
  assert.equal(book.phase, Phase.DRAWING);
  frame('pinch', 250); frame('pinch', 400);
  frame('point', 400);
  assert.deepEqual(of('cut'), [{ start: { x: 100, y: 50 }, end: { x: 400, y: 50 } }]);

  const ember = setup();
  const f = (pose) => ember.book.update({ present: true, kind: 'pointer', x: 9, y: 9, pose }, DT);
  f('other'); f('open'); f('open'); f('fist');
  assert.equal(ember.of('launch').length, 1);

  // A click that is the very first input still casts, on that same frame.
  const storm = setup();
  storm.book.update({ present: true, kind: 'pointer', x: 5, y: 5, pose: 'horns' }, DT);
  assert.equal(storm.of('strike').length, 1);
});

test('meteor and stasis: one-hand poses that cast once per hold', () => {
  const meteor = setup();
  meteor.hold('three', TIMING.castHold - 0.1, 300, 200);
  assert.equal(meteor.of('meteor').length, 0);
  meteor.hold('three', 0.3, 300, 200);
  assert.deepEqual(meteor.of('meteor'), [{ x: 300, y: 200 }]);
  assert.equal(meteor.book.activeSpell, 'meteor');
  meteor.hold('three', 1, 300, 200);                 // still held during the cooldown: no second meteor yet
  assert.equal(meteor.of('meteor').length, 1);

  const stasis = setup();
  stasis.hold('pinky', TIMING.castHold + 0.2);
  assert.deepEqual(stasis.names(), ['stasis']);
});

test('singularity: both hands open gather it, closing them releases it', () => {
  const { book, hold, names, of } = setup();
  hold('open', 0.5, 400, 300);                       // first hand arrives alone: an ember starts
  assert.equal(book.phase, Phase.CHARGING);
  hold('both-open', TIMING.pairHold + TIMING.openHold + 0.2, 420, 300);
  assert.equal(book.phase, Phase.GATHERING);
  assert.ok(names().includes('charge-cancel'), 'the ember gives way');
  hold('both-open', TIMING.gatherTime, 440, 280);
  assert.equal(book.charge, 1);
  hold('other', 0.1, 441, 281);                      // hands half closed
  hold('fist', 0.1, 450, 300);
  assert.deepEqual(of('singularity'), [{ power: 1, x: 440, y: 280 }]);
  assert.equal(of('launch').length, 0, 'no ember was thrown');
  assert.equal(book.activeSpell, 'singularity');
});

test('singularity: barely gathered, it fades instead of firing; dropping the pose cancels', () => {
  const weak = setup();
  weak.hold('both-open', TIMING.openHold + 0.2);
  weak.hold('fist', 0.1);
  assert.equal(weak.of('singularity').length, 0);
  assert.ok(weak.names().includes('gather-cancel'));

  const dropped = setup();
  dropped.hold('both-open', 1.5);
  dropped.hold('other', 1);
  assert.ok(dropped.names().includes('gather-cancel'));
  assert.equal(dropped.book.phase, Phase.READY);
});

test('lance: both hands pointing hold a beam that follows the aim, up to a limit', () => {
  const { book, hold, names, of } = setup();
  hold('point', 0.3, 100, 100);                      // first hand alone: the blade comes out
  assert.equal(book.phase, Phase.ARMED);
  hold('both-point', TIMING.pairHold + TIMING.openHold + 0.2, 200, 150);
  assert.equal(book.phase, Phase.BEAMING);
  assert.deepEqual(of('lance-start'), [{ x: 200, y: 150 }]);
  hold('both-point', 0.5, 500, 180);
  assert.deepEqual(of('lance').at(-1), { x: 500, y: 180 });
  hold('other', TIMING.poseSlack + 0.1, 500, 180);
  assert.equal(names().filter(n => n === 'lance-end').length, 1);
  assert.equal(book.phase, Phase.COOLDOWN);

  const long = setup();
  long.hold('both-point', TIMING.lanceMax + 1);
  assert.equal(long.names().filter(n => n === 'lance-end').length, 1, 'ends by itself');
  assert.equal(long.names().filter(n => n === 'lance-start').length, 1, 'and does not restart during the cooldown');
});

test('tempest and rapture: two-hand one-shots take over from storm and lift', () => {
  const tempest = setup();
  tempest.hold('both-horns', TIMING.castHold + 0.2, 300, 300);
  assert.deepEqual(tempest.of('tempest'), [{ x: 300, y: 300 }]);
  assert.equal(tempest.of('strike').length, 0);

  const rapture = setup();
  rapture.hold('victory', 0.5, 300, 300);            // first hand alone starts a lift
  assert.equal(rapture.book.phase, Phase.LIFTING);
  rapture.hold('both-victory', TIMING.pairHold + TIMING.castHold + 0.2, 300, 300);
  assert.deepEqual(rapture.names().filter(n => n !== 'lift'), ['lift-start', 'lift-end', 'rapture']);
});

test('a spell the caster cannot afford is refused once, not every frame, and others still work', () => {
  const events = [];
  const book = new Spellbook({
    minLength: () => 60,
    emit: (type, data) => events.push(data ? [type, data] : [type]),
    allow: (spell) => spell !== 'meteor',
  });
  const hold = (pose, seconds) => { for (let t = 0; t < seconds; t += DT) book.update({ present: true, kind: 'hand', x: 0, y: 0, pose }, DT); };
  hold('three', 0.6);
  assert.deepEqual(events, [['denied', { spell: 'meteor' }]]);
  hold('three', 0.3);
  assert.equal(events.length, 1, 'still inside the pause');
  hold('other', 1);
  hold('horns', 0.6);
  assert.equal(events.filter(e => e[0] === 'strike').length, 1);
});

test('a held spell can be interrupted from outside', () => {
  const lift = setup();
  lift.hold('victory', 0.5);
  lift.book.interrupt();
  assert.deepEqual(lift.names().slice(-1), ['lift-end']);
  assert.equal(lift.book.phase, Phase.COOLDOWN);
  lift.hold('victory', 0.3);                         // still held: does not restart during the pause
  assert.equal(lift.names().filter(n => n === 'lift-start').length, 1);

  const idle = setup();
  idle.hold('other', 0.2);
  idle.book.interrupt();                             // nothing held: nothing happens
  assert.deepEqual(idle.events, []);
});
