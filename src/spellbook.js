// The casting state machine: turns a stream of per-frame input (is a hand
// there, where is it, which pose is it in) into spell events.
// Pure logic with one event callback, so it can be tested without a browser.
//
// Spells and their gestures:
//   sunder  point, then pinch, drag and let go: cuts along the line
//   ember   hold an open hand to charge, close it into a fist to throw
//   lift    hold a victory sign: raises and carries stone until released
//   storm   hold horns: lightning strikes where the hand aims
//   mend    hold a thumbs-up: rebuilds everything
//   meteor  hold three fingers: a meteor falls where the hand aims
//   stasis  hold a raised pinky: time stops for the stone for a few seconds
// Two hands held close together in the same pose:
//   singularity  both open, then close them: a black hole
//   lance        both pointing, held: a beam from the sky that follows the aim
//   rapture      both victory signs: everything nearby falls upward
//   tempest      both horns: a lightning storm

export const Phase = {
  NO_HAND: 'no-hand', READY: 'ready',
  ARMED: 'armed', DRAWING: 'drawing',     // sunder
  CHARGING: 'charging',                   // ember
  LIFTING: 'lifting',                     // lift
  GATHERING: 'gathering',                 // singularity
  BEAMING: 'beaming',                     // lance
  COOLDOWN: 'cooldown',
};

export const TIMING = {
  pointHold: 0.12,      // seconds of pointing before the blade appears
  armedTimeout: 2.5,    // seconds the blade waits for a pinch once the hand stops pointing
  releaseHold: 0.07,    // seconds the pinch must stay open to count as letting go
  lostHold: 0.4,        // seconds without a hand before a held spell is released
  openHold: 0.3,        // seconds of open hand before an ember starts to form
  chargeTime: 1.2,      // seconds to charge an ember fully
  minCharge: 0.15,      // charge below this fizzles instead of flying
  poseSlack: 0.3,       // seconds a held spell survives the hand slipping out of its pose
  victoryHold: 0.2,     // seconds of victory sign before stones lift
  hornsHold: 0.35,      // seconds of horns before lightning strikes
  stormCooldown: 0.8,
  emberCooldown: 0.45,
  mendHold: 1.1,        // seconds of thumbs-up to rebuild
  cooldown: 0.55,       // pause after a cut or a mend
  castHold: 0.4,        // seconds a one-shot pose (meteor, stasis, tempest, rapture) must be held
  gatherTime: 1.6,      // seconds to gather a singularity fully
  minGather: 0.5,       // gathered less than this, closing the hands lets it fade
  lanceMax: 4,          // seconds a lance can be held
  pairHold: 0.25,       // seconds of a two-hand pose before it takes over from a one-hand spell
};

// One-shot spells: pose, seconds before the next cast.
const ONE_SHOTS = [
  ['three', 'meteor', 1.6],
  ['pinky', 'stasis', 1.2],
  ['both-horns', 'tempest', 3.2],
  ['both-victory', 'rapture', 4.5],
];

/** Which spell a phase belongs to, for the spell bar. */
export const SPELL_OF_PHASE = {
  [Phase.ARMED]: 'sunder', [Phase.DRAWING]: 'sunder', [Phase.CHARGING]: 'ember', [Phase.LIFTING]: 'lift',
  [Phase.GATHERING]: 'singularity', [Phase.BEAMING]: 'lance',
};

export class Spellbook {
  /**
   * @param {object} options
   * @param {() => number} options.minLength shortest line, in pixels, that casts a cut
   * @param {(event: string, data?: object) => void} options.emit receives:
   *   arm | draw {start, end} | cut {start, end} | fizzle | idle (a line stopped being drawn)
   *   charge-start | charge {power, x, y} | launch {power, x, y} | charge-cancel
   *   lift-start {x, y} | lift {x, y} | lift-end
   *   strike {x, y} | mend
   *   meteor {x, y} | stasis | tempest {x, y} | rapture {x, y}
   *   gather-start | gather {power, x, y} | gather-cancel | singularity {power, x, y}
   *   lance-start {x, y} | lance {x, y} | lance-end
   *   denied {spell} (the pose was made but `allow` said no)
   * @param {(spell: string) => boolean} [options.allow] asked before a spell starts, e.g. "is there enough mana?"
   */
  constructor({ minLength, emit, allow = () => true }) {
    this.minLength = minLength;
    this.emit = emit;
    this.allow = allow;
    this.phase = Phase.NO_HAND;
    this.timer = 0;            // seconds in the current phase
    this.x = 0; this.y = 0;    // last known cursor
    this.start = null;         // sunder: where the line began
    this.end = null;           // sunder: the last point at which the pinch was still closed
    this.charge = 0;           // ember: 0..1
    this.aim = { x: 0, y: 0 }; // where the held spell points, taken while the pose is clean
    this.pose = 'none'; this.poseTime = 0;
    this.away = 0; this.idle = 0; this.lost = 0; this.thumb = 0;
    this.cooldownTime = TIMING.cooldown;
    this.lastSpell = null;
    // After throwing an ember the hand is a fist, often with the thumb out.
    // It has to change pose before a thumbs-up counts toward a mend.
    this.thumbBlocked = false;
  }

  /** Progress of the mend gesture, 0..1. */
  get mendProgress() { return Math.min(this.thumb / TIMING.mendHold, 1); }

  /** The spell in play right now, or the last one cast, or null. */
  get activeSpell() {
    if (this.thumb > 0.05) return 'mend';
    return SPELL_OF_PHASE[this.phase] || (this.phase === Phase.COOLDOWN ? this.lastSpell : null);
  }

  setPhase(phase) {
    const wasDrawing = this.phase === Phase.DRAWING;
    this.phase = phase;
    this.timer = 0;
    this.away = this.idle = 0;
    if (phase !== Phase.DRAWING) this.start = this.end = null;
    if (wasDrawing && phase !== Phase.DRAWING) this.emit('idle');
  }

  cool(spell, seconds) {
    this.lastSpell = spell;
    this.cooldownTime = seconds;
    this.setPhase(Phase.COOLDOWN);
  }

  /** True when the spell may start. Otherwise reports it and pauses briefly, so a held pose does not spam. */
  permit(spell) {
    if (this.allow(spell)) return true;
    this.emit('denied', { spell });
    this.cool(spell, 0.9);
    return false;
  }

  /** End a held spell from outside (for example when the mana runs out). */
  interrupt() {
    if (this.phase === Phase.LIFTING) { this.emit('lift-end'); this.cool('lift', 0.9); }
    else if (this.phase === Phase.BEAMING) { this.emit('lance-end'); this.cool('lance', 1.5); }
  }

  /** Rebuild immediately (button or key), or when the thumbs-up completes. */
  mend() {
    if (this.phase === Phase.CHARGING) this.emit('charge-cancel');
    if (this.phase === Phase.LIFTING) this.emit('lift-end');
    if (this.phase === Phase.GATHERING) this.emit('gather-cancel');
    if (this.phase === Phase.BEAMING) this.emit('lance-end');
    this.thumb = 0;
    this.thumbBlocked = true;
    this.cool('mend', TIMING.cooldown);
    this.emit('mend');
  }

  /**
   * @param {object} input one frame of input
   * @param {boolean} input.present a hand or pointer is there
   * @param {'hand'|'pointer'} input.kind pointer input skips the hold times
   * @param {number} [input.x] cursor x in pixels
   * @param {number} [input.y] cursor y in pixels
   * @param {string} [input.pose] see gestures.js
   * @param {number} dt seconds since the previous frame
   */
  update(input, dt) {
    this.timer += dt;
    const pose = input.present ? input.pose : 'none';
    if (pose === this.pose) this.poseTime += dt; else { this.pose = pose; this.poseTime = 0; }
    if (input.present) { this.lost = 0; this.x = input.x; this.y = input.y; } else this.lost += dt;
    const instant = input.kind === 'pointer';
    const held = (name, seconds) => pose === name && (instant || this.poseTime >= seconds);

    if (pose !== 'thumb' && pose !== 'fist') this.thumbBlocked = false;
    if (pose === 'thumb' && this.phase === Phase.READY && !this.thumbBlocked) {
      this.thumb += dt;
      if (this.thumb >= TIMING.mendHold) { this.mend(); return; }
    } else {
      this.thumb = Math.max(0, this.thumb - dt * 3);
    }

    // A two-hand pose takes over from a one-hand spell that started while the second hand was still arriving.
    const pairing = pose.startsWith('both-') && (instant || this.poseTime >= TIMING.pairHold);
    if (pairing && (this.phase === Phase.ARMED || this.phase === Phase.CHARGING || this.phase === Phase.LIFTING)) {
      if (this.phase === Phase.CHARGING) this.emit('charge-cancel');
      if (this.phase === Phase.LIFTING) this.emit('lift-end');
      this.setPhase(Phase.READY);
    }

    switch (this.phase) {
      case Phase.COOLDOWN:
        if (this.timer > this.cooldownTime) this.setPhase(input.present ? Phase.READY : Phase.NO_HAND);
        break;

      case Phase.NO_HAND:
        if (!input.present) break;
        this.setPhase(Phase.READY);
        // A pointer click can be over within one frame: let it cast straight away.
        if (!instant) break;
        // falls through

      case Phase.READY:
        if (!input.present) { if (this.lost > 0.3) this.setPhase(Phase.NO_HAND); break; }
        if (held('point', TIMING.pointHold)) {
          if (!this.permit('sunder')) break;
          this.setPhase(Phase.ARMED);
          this.emit('arm');
        } else if (held('open', TIMING.openHold)) {
          if (!this.permit('ember')) break;
          this.setPhase(Phase.CHARGING);
          this.charge = 0;
          this.aim = { x: this.x, y: this.y };
          this.emit('charge-start');
        } else if (held('victory', TIMING.victoryHold)) {
          if (!this.permit('lift')) break;
          this.setPhase(Phase.LIFTING);
          this.aim = { x: this.x, y: this.y };
          this.emit('lift-start', { ...this.aim });
        } else if (held('horns', TIMING.hornsHold)) {
          if (!this.permit('storm')) break;
          this.emit('strike', { x: this.x, y: this.y });
          this.cool('storm', TIMING.stormCooldown);
        } else if (held('both-open', TIMING.openHold)) {
          if (!this.permit('singularity')) break;
          this.setPhase(Phase.GATHERING);
          this.charge = 0;
          this.aim = { x: this.x, y: this.y };
          this.emit('gather-start');
        } else if (held('both-point', TIMING.openHold)) {
          if (!this.permit('lance')) break;
          this.setPhase(Phase.BEAMING);
          this.aim = { x: this.x, y: this.y };
          this.emit('lance-start', { ...this.aim });
        } else {
          for (const [name, spell, rest] of ONE_SHOTS) {
            if (!held(name, TIMING.castHold)) continue;
            if (!this.permit(spell)) break;
            this.emit(spell, { x: this.x, y: this.y });
            this.cool(spell, rest);
            break;
          }
        }
        break;

      case Phase.GATHERING:
        if (pose === 'both-open') {
          this.away = 0;
          this.charge = Math.min(1, this.charge + dt / TIMING.gatherTime);
          this.aim = { x: this.x, y: this.y };
          this.emit('gather', { power: this.charge, ...this.aim });
        } else if (pose === 'fist') {
          // Closing the hands releases it. Thrown where the open hands were aiming.
          if (this.charge >= TIMING.minGather || instant) {
            this.thumbBlocked = true;
            this.emit('singularity', { power: Math.max(this.charge, TIMING.minGather), ...this.aim });
            this.cool('singularity', 2.5);
          } else {
            this.emit('gather-cancel');
            this.setPhase(Phase.READY);
          }
        } else {
          this.away += dt;
          if (this.away > (input.present ? TIMING.poseSlack * 1.5 : TIMING.lostHold)) {
            this.emit('gather-cancel');
            this.setPhase(input.present ? Phase.READY : Phase.NO_HAND);
          }
        }
        break;

      case Phase.BEAMING:
        if (pose === 'both-point' && this.timer < TIMING.lanceMax) {
          this.away = 0;
          this.aim = { x: this.x, y: this.y };
          this.emit('lance', { ...this.aim });
        } else {
          this.away += dt;
          const wait = instant || this.timer >= TIMING.lanceMax ? 0 : input.present ? TIMING.poseSlack : TIMING.lostHold;
          if (this.away >= wait) {
            this.emit('lance-end');
            this.cool('lance', 1.5);
          }
        }
        break;

      case Phase.ARMED:
        if (!input.present) { if (this.lost > 0.5) this.setPhase(Phase.NO_HAND); break; }
        if (pose === 'pinch') {
          this.setPhase(Phase.DRAWING);
          this.start = this.end = { x: this.x, y: this.y };
        } else {
          // The blade stays out while the hand opens up on its way to a pinch.
          this.idle = pose === 'point' ? 0 : this.idle + dt;
          if (this.idle > TIMING.armedTimeout) this.setPhase(Phase.READY);
        }
        break;

      case Phase.DRAWING:
        if (pose === 'pinch') {
          this.away = 0;
          this.end = { x: this.x, y: this.y };
          this.emit('draw', { start: this.start, end: this.end });
        } else {
          // A pinch that flickers open for a frame, or a hand briefly lost, does not end the line.
          // The line ends where the pinch was last closed: opening the fingers moves the fingertip.
          this.away += dt;
          const wait = instant ? 0 : input.present ? TIMING.releaseHold : TIMING.lostHold;
          if (this.away >= wait) this.releaseCut();
        }
        break;

      case Phase.CHARGING:
        if (pose === 'open') {
          this.away = 0;
          this.charge = Math.min(1, this.charge + dt / TIMING.chargeTime);
          this.aim = { x: this.x, y: this.y };
          this.emit('charge', { power: this.charge, ...this.aim });
        } else if (pose === 'fist') {
          // Thrown where the open hand was aiming: closing the fist shifts the hand.
          if (this.charge >= TIMING.minCharge || instant) {
            this.thumbBlocked = true;
            this.emit('launch', { power: Math.max(this.charge, TIMING.minCharge), ...this.aim });
            this.cool('ember', TIMING.emberCooldown);
          } else {
            this.emit('charge-cancel');
            this.setPhase(Phase.READY);
          }
        } else {
          this.away += dt;
          if (this.away > (input.present ? TIMING.poseSlack : TIMING.lostHold)) {
            this.emit('charge-cancel');
            this.setPhase(input.present ? Phase.READY : Phase.NO_HAND);
          }
        }
        break;

      case Phase.LIFTING:
        if (pose === 'victory') {
          this.away = 0;
          this.aim = { x: this.x, y: this.y };
          this.emit('lift', { ...this.aim });
        } else {
          this.away += dt;
          const wait = instant ? 0 : input.present ? TIMING.poseSlack : TIMING.lostHold;
          if (this.away >= wait) {
            this.emit('lift-end');
            this.lastSpell = 'lift';
            this.setPhase(input.present ? Phase.READY : Phase.NO_HAND);
          }
        }
        break;
    }
  }

  releaseCut() {
    const start = this.start, end = this.end;
    if (Math.hypot(end.x - start.x, end.y - start.y) < this.minLength()) {
      this.setPhase(Phase.READY);
      this.emit('fizzle');
      return;
    }
    this.cool('sunder', TIMING.cooldown);
    this.emit('cut', { start, end });
  }
}
