import test from 'node:test';
import assert from 'node:assert/strict';
import { Progress, COSTS, DRAINS, xpToNext } from '../src/progress.js';

test('spending mana: paid when affordable, refused and untouched when not', () => {
  const p = new Progress();
  assert.equal(p.mana, 100);
  assert.equal(p.spend('singularity'), true);
  assert.equal(p.mana, 100 - COSTS.singularity);
  assert.equal(p.canAfford('singularity'), false);
  assert.equal(p.spend('singularity'), false);
  assert.equal(p.mana, 100 - COSTS.singularity);
  assert.equal(p.spend('mend'), true, 'mend is free');
});

test('mana regenerates up to the maximum, but not while a spell drains it', () => {
  const p = new Progress();
  p.spend('rapture');
  p.regen(1, true);
  assert.equal(p.mana, 100 - COSTS.rapture);
  p.regen(1);
  assert.ok(p.mana > 100 - COSTS.rapture);
  p.regen(60);
  assert.equal(p.mana, p.maxMana);
});

test('a held spell drains until the mana runs out', () => {
  const p = new Progress();
  assert.equal(p.drain('lance', 1), true);
  assert.equal(p.mana, 100 - DRAINS.lance);
  assert.equal(p.drain('lance', 60), false);
  assert.equal(p.mana, 0);
});

test('breaking pieces earns experience and levels, and a level-up refills mana', () => {
  const p = new Progress();
  assert.equal(p.reward(5), 0);
  assert.equal(p.xp, 30);
  assert.ok(p.xpFraction > 0 && p.xpFraction < 1);
  p.spend('meteor');
  const gained = p.reward(Math.ceil((xpToNext(1) - 30) / 6));
  assert.equal(gained, 1);
  assert.equal(p.level, 2);
  assert.equal(p.maxMana, 110);
  assert.equal(p.mana, 110);
  // A huge haul can cross several levels at once, keeping the remainder.
  const q = new Progress();
  assert.ok(q.reward(400) >= 3);
  assert.ok(q.xp < xpToNext(q.level));
});
