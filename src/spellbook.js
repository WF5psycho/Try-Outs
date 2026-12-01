// The casting state machine. Spells are cast by drawing a rune: hold the pen
// down (a pinch, or the mouse button), draw the shape, let go. The shape that
// was drawn decides the spell, and where it was drawn decides where it lands.
// Pure logic with one event callback, so it can be tested without a browser.
import { recognise } from './runes.js';

export const Phase = {
  NO_HAND: 'no-hand', READY: 'ready',
  DRAWING: 'drawing',          // the pen is down
  CHANNELING: 'channeling',    // a spell that follows the cursor for a while is running
  COOLDOWN: 'cooldown',
};

/** Which spell each rune casts. */
export const RUNE_SPELLS = {
  line: 'sunder',          // cuts along the line
  chevron: 'ember',        // > or <: a fireball
  infinity: 'lift',        // carries stone, following the cursor
  zigzag: 'tempest',       // Z: a lightning storm
  triangle: 'meteor',
  square: 'stasis',        // a box of stopped time
  circle: 'singularity',   // a black hole; a bigger circle makes a bigger one
  vee: 'lance',            // V: a beam from the sky, following the cursor
  caret: 'rapture',        // ^: everything falls upward
  spiral: 'tornado',
  star: 'supernova',
  ess: 'dragon',           // S: a dragon strafes the target
  wave: 'quake',           // W
  em: 'mend',              // M: rebuilds everything
};
export const SPELL_RUNES = Object.fromEntries(Object.entries(RUNE_SPELLS).map(([rune, spell]) => [spell, rune]));

/** Spells that keep running and follow the cursor: seconds they last. */
export const CHANNELS = { lift: 7, lance: 4 };

// Seconds before the next rune can be drawn.
const REST = { sunder: 0.3, ember: 0.3, mend: 0.5 };
const DEFAULT_REST = 0.6;

export const TIMING = {
  releaseHold: 0.07,    // seconds the pen must stay up to count as letting go
  lostHold: 0.4,        // seconds without a hand before a stroke or a channelled spell ends
  denyRest: 0.9,        // pause after a refused spell
};

export class Spellbook {
  /**
   * @param {object} options
   * @param {() => number} options.minSize smallest stroke, in pixels across, that counts as a rune
   * @param {(event: string, data?: object) => void} options.emit receives:
   *   stroke {points}              every frame the pen is down
   *   cast {spell, rune}           a rune was recognised; rune has name, centre, size, start, end, points
   *   fizzle {points}              the stroke was not a rune
   *   denied {spell}               the rune was recognised but `allow` said no
   *   channel {spell, x, y}        every frame a channelled spell runs
   *   channel-end {spell}
   * @param {(spell: string) => boolean} [options.allow] asked before a spell is cast, e.g. "is there enough mana?"
   */
  constructor({ minSize, emit, allow = () => true }) {
    this.minSize = minSize;
    this.emit = emit;
    this.allow = allow;
    this.phase = Phase.NO_HAND;
    this.timer = 0;            // seconds in the current phase
    this.x = 0; this.y = 0;    // last known cursor
    this.points = [];          // the stroke being drawn
    this.channel = null;       // the channelled spell that is running
    this.penWasDown = false;
    this.away = 0; this.lost = 0;
    this.cooldownTime = DEFAULT_REST;
    this.lastSpell = null;
  }

  /** The spell in play right now, or the last one cast, or null. */
  get activeSpell() {
    if (this.phase === Phase.CHANNELING) return this.channel;
    return this.phase === Phase.COOLDOWN ? this.lastSpell : null;
  }

  setPhase(phase) {
    this.phase = phase;
    this.timer = 0;
    this.away = 0;
    if (phase !== Phase.DRAWING) this.points = [];
  }

  cool(spell, seconds) {
    this.lastSpell = spell;
    this.cooldownTime = seconds;
    this.setPhase(Phase.COOLDOWN);
  }

  /** End a channelled spell (from outside when the mana runs out, or from here when its time is up). */
  interrupt() {
    if (this.phase !== Phase.CHANNELING) return;
    const spell = this.channel;
    this.channel = null;
    this.emit('channel-end', { spell });
    this.cool(spell, DEFAULT_REST);
  }

  /**
   * Cast a spell without drawing its rune: a key press, a button, or a test.
   * @param {{x:number, y:number}} [at] where to aim; defaults to the cursor
   * @param {number} [size] how big the rune would have been, in pixels
   * @returns {boolean} whether it was cast
   */
  castDirect(spell, at = { x: this.x, y: this.y }, size = 220) {
    if (this.phase === Phase.COOLDOWN && spell !== 'mend') return false;
    const half = size / 2;
    // A line needs two ends: a level stroke through the aim point.
    return this.cast(spell, {
      name: SPELL_RUNES[spell], score: 1, centre: { ...at }, size, points: [],
      start: { x: at.x - half, y: at.y }, end: { x: at.x + half, y: at.y },
    });
  }

  cast(spell, rune) {
    this.interrupt();
    if (!this.allow(spell)) {
      this.emit('denied', { spell });
      this.cool(spell, TIMING.denyRest);
      return false;
    }
    this.emit('cast', { spell, rune });
    if (CHANNELS[spell]) {
      this.channel = spell;
      this.setPhase(Phase.CHANNELING);
    } else {
      this.cool(spell, REST[spell] ?? DEFAULT_REST);
    }
    return true;
  }

  /**
   * @param {object} input one frame of input
   * @param {boolean} input.present a hand or pointer is there
   * @param {'hand'|'pointer'} input.kind pointer input skips the hold times
   * @param {number} [input.x] cursor x in pixels
   * @param {number} [input.y] cursor y in pixels
   * @param {boolean} [input.pen] the pen is down: a pinch, or the mouse button
   * @param {{x:number, y:number}[]} [input.path] every pen position since the last frame, oldest first,
   *   when the source reports more than one per frame (a mouse does); otherwise (x, y) is used
   * @param {number} dt seconds since the previous frame
   */
  update(input, dt) {
    this.timer += dt;
    const pen = Boolean(input.present && input.pen);
    const pressed = pen && !this.penWasDown;
    this.penWasDown = pen;
    if (input.present) { this.lost = 0; this.x = input.x; this.y = input.y; } else this.lost += dt;
    const instant = input.kind === 'pointer';
    const path = input.path && input.path.length ? input.path : [{ x: this.x, y: this.y }];

    switch (this.phase) {
      case Phase.COOLDOWN:
        if (this.timer > this.cooldownTime) this.setPhase(input.present ? Phase.READY : Phase.NO_HAND);
        break;

      case Phase.NO_HAND:
        if (!input.present) break;
        this.setPhase(Phase.READY);
        // falls through: a pointer press can be the very first input

      case Phase.READY:
        if (!input.present) { if (this.lost > 0.3) this.setPhase(Phase.NO_HAND); break; }
        if (pen) {
          this.setPhase(Phase.DRAWING);
          this.points = [{ ...path[0] }];
          this.extend(path);
        }
        break;

      case Phase.DRAWING:
        if (pen || (input.path && input.path.length)) {
          this.away = 0;
          this.extend(path);
          this.emit('stroke', { points: this.points });
        }
        if (!pen) {
          // A pinch that flickers open for a frame, or a hand briefly lost, does not end the stroke.
          // The stroke ends where the pen was last down: opening the fingers moves the fingertip.
          this.away += dt;
          const wait = instant ? 0 : input.present ? TIMING.releaseHold : TIMING.lostHold;
          if (this.away >= wait) this.finishStroke();
        }
        break;

      case Phase.CHANNELING:
        // It follows the cursor until its time is up, the hand is gone, or the pen is pressed again.
        if (pressed || this.timer >= CHANNELS[this.channel] || this.lost > TIMING.lostHold) this.interrupt();
        else this.emit('channel', { spell: this.channel, x: this.x, y: this.y });
        break;
    }
  }

  /** Add pen positions to the stroke, skipping ones that have barely moved. */
  extend(path) {
    for (const p of path) {
      const last = this.points[this.points.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) >= 3) this.points.push({ x: p.x, y: p.y });
    }
  }

  finishStroke() {
    const points = this.points;
    const rune = recognise(points, this.minSize());
    if (!rune) {
      this.setPhase(Phase.READY);
      // A stroke too small to be anything is just a twitch of the hand: say nothing.
      if (points.length > 4) this.emit('fizzle', { points });
      return;
    }
    this.setPhase(Phase.READY);
    this.cast(RUNE_SPELLS[rune.name], { ...rune, points });
  }
}
