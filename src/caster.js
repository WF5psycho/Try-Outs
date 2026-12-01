// The casting state machine: turns a stream of per-frame input (is a hand
// there, where is it, is it pointing / pinching / a fist) into spell events.
// Pure logic with callbacks, so it can be tested without a browser.

/** Cast phases, in the order a cut goes through them. */
export const Phase = { NO_HAND: 'no-hand', READY: 'ready', ARMED: 'armed', DRAWING: 'drawing', COOLDOWN: 'cooldown' };

export const TIMING = {
  pointHold: 0.12,      // seconds of pointing before the blade appears
  armedTimeout: 3.5,    // seconds the blade waits for a pinch once the hand stops pointing
  releaseHold: 0.07,    // seconds the pinch must stay open to count as letting go
  lostHold: 0.4,        // seconds without a hand before a drawn line is released
  mendHold: 1.1,        // seconds of fist to rebuild
  cooldown: 0.55,       // pause after a cast
};

const noop = () => {};

export class Caster {
  /**
   * @param {object} options
   * @param {() => number} options.minLength shortest line, in pixels, that casts a cut
   * @param {() => void} [options.onArm] the blade appeared
   * @param {(start: {x:number,y:number}, end: {x:number,y:number}) => void} [options.onDraw] every frame a line is held
   * @param {(start: {x:number,y:number}, end: {x:number,y:number}) => void} [options.onCut] a line was released
   * @param {() => void} [options.onFizzle] a line was released but was too short
   * @param {() => void} [options.onMend] the restore gesture completed
   * @param {() => void} [options.onIdle] a line stopped being drawn, for any reason
   */
  constructor({ minLength, onArm = noop, onDraw = noop, onCut = noop, onFizzle = noop, onMend = noop, onIdle = noop }) {
    Object.assign(this, { minLength, onArm, onDraw, onCut, onFizzle, onMend, onIdle });
    this.phase = Phase.NO_HAND;
    this.timer = 0;          // seconds in the current phase
    this.x = 0; this.y = 0;  // last known cursor
    this.start = null;       // where the line being drawn began
    this.end = null;         // where it reaches: the last point at which the pinch was still closed
    this.pointHold = 0; this.idle = 0; this.open = 0; this.lost = 0; this.fist = 0;
  }

  /** Progress of the restore gesture, 0..1. */
  get mendProgress() { return Math.min(this.fist / TIMING.mendHold, 1); }

  setPhase(phase, start = null) {
    const wasDrawing = this.phase === Phase.DRAWING;
    this.phase = phase;
    this.timer = 0;
    this.pointHold = this.idle = this.open = 0;
    this.start = start;
    this.end = start;
    if (wasDrawing && phase !== Phase.DRAWING) this.onIdle();
  }

  /** Rebuild immediately (button or key), or when the fist gesture completes. */
  mend() {
    this.fist = 0;
    this.setPhase(Phase.COOLDOWN);
    this.onMend();
  }

  /**
   * @param {object} input one frame of input
   * @param {boolean} input.present a hand or pointer is there
   * @param {'hand'|'pointer'} input.kind pointer input skips the hold times
   * @param {number} [input.x] cursor x in pixels
   * @param {number} [input.y] cursor y in pixels
   * @param {boolean} [input.pointing]
   * @param {boolean} [input.pinching]
   * @param {boolean} [input.fist]
   * @param {number} dt seconds since the previous frame
   */
  update(input, dt) {
    this.timer += dt;
    if (input.present) { this.lost = 0; this.x = input.x; this.y = input.y; } else this.lost += dt;
    const instant = input.kind === 'pointer';

    // Holding a fist rebuilds the monuments (not while a line is being drawn).
    if (input.present && input.fist && this.phase !== Phase.DRAWING && this.phase !== Phase.COOLDOWN) {
      this.fist += dt;
      if (this.fist >= TIMING.mendHold) { this.mend(); return; }
    } else {
      this.fist = Math.max(0, this.fist - dt * 3);
    }

    switch (this.phase) {
      case Phase.COOLDOWN:
        if (this.timer > TIMING.cooldown) this.setPhase(input.present ? Phase.READY : Phase.NO_HAND);
        break;

      case Phase.NO_HAND:
        if (input.present) this.setPhase(Phase.READY);
        break;

      case Phase.READY:
        if (!input.present) { if (this.lost > 0.3) this.setPhase(Phase.NO_HAND); break; }
        this.pointHold = input.pointing ? this.pointHold + dt : 0;
        if (input.pointing && (instant || this.pointHold > TIMING.pointHold)) {
          this.setPhase(Phase.ARMED);
          this.onArm();
        }
        break;

      case Phase.ARMED:
        if (!input.present) { if (this.lost > 0.5) this.setPhase(Phase.NO_HAND); break; }
        if (input.pinching) {
          this.setPhase(Phase.DRAWING, { x: input.x, y: input.y });
        } else {
          // The blade stays out while the hand opens up on its way to a pinch.
          this.idle = input.pointing ? 0 : this.idle + dt;
          if (this.idle > TIMING.armedTimeout) this.setPhase(Phase.READY);
        }
        break;

      case Phase.DRAWING:
        if (input.present && input.pinching) {
          this.open = 0;
          this.end = { x: this.x, y: this.y };
          this.onDraw(this.start, this.end);
        } else {
          // A pinch that flickers open for a frame, or a hand briefly lost, does not end the line.
          // The line ends where the pinch was last closed: opening the fingers moves the fingertip.
          this.open += dt;
          const wait = instant ? 0 : input.present ? TIMING.releaseHold : TIMING.lostHold;
          if (this.open >= wait) this.release();
        }
        break;
    }
  }

  release() {
    const start = this.start, end = this.end;
    if (Math.hypot(end.x - start.x, end.y - start.y) < this.minLength()) {
      this.setPhase(Phase.READY);
      this.onFizzle();
      return;
    }
    this.setPhase(Phase.COOLDOWN);
    this.onCut(start, end);
  }
}
