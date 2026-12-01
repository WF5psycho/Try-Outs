// Turns the 21 hand landmarks from the tracker into the few poses the game
// uses: pointing, pinching and a closed fist. Pure logic, no browser APIs.

export const LM = {
  WRIST: 0, THUMB_TIP: 4,
  INDEX_MCP: 5, INDEX_PIP: 6, INDEX_TIP: 8,
  MIDDLE_MCP: 9, MIDDLE_PIP: 10, MIDDLE_TIP: 12,
  RING_PIP: 14, RING_TIP: 16,
  PINKY_PIP: 18, PINKY_TIP: 20,
};

/** Landmark index pairs that form the hand skeleton. */
export const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [9, 10], [10, 11], [11, 12],
  [13, 14], [14, 15], [15, 16],
  [0, 17], [17, 18], [18, 19], [19, 20],
  [5, 9], [9, 13], [13, 17],
];

const FINGERS = [
  [LM.INDEX_PIP, LM.INDEX_TIP],
  [LM.MIDDLE_PIP, LM.MIDDLE_TIP],
  [LM.RING_PIP, LM.RING_TIP],
  [LM.PINKY_PIP, LM.PINKY_TIP],
];

// A finger counts as extended when its tip is clearly further from the wrist
// than its middle joint. The gap between the two thresholds is hysteresis.
const EXTEND_ON = 1.15, EXTEND_OFF = 1.02;
// Thumb tip to index tip distance, in palm lengths.
const PINCH_ON = 0.32, PINCH_OFF = 0.52;
// Index tip to its own knuckle, in palm lengths. Below this the finger is
// folded into a fist, where thumb and index also touch but it is not a pinch.
const FOLDED = 0.42;

export class GestureReader {
  constructor() {
    this.extended = [false, false, false, false];
    this.pinching = false;
  }

  reset() {
    this.extended.fill(false);
    this.pinching = false;
  }

  /**
   * @param {{x:number,y:number,z:number}[]} lm normalised landmarks (x right, y down)
   * @param {number} aspect camera image width / height
   */
  read(lm, aspect) {
    const dist = (a, b) => Math.hypot((lm[a].x - lm[b].x) * aspect, lm[a].y - lm[b].y, (lm[a].z - lm[b].z) * aspect);
    const palm = Math.max(dist(LM.WRIST, LM.MIDDLE_MCP), 1e-6);

    FINGERS.forEach(([pip, tip], i) => {
      const ratio = dist(tip, LM.WRIST) / Math.max(dist(pip, LM.WRIST), 1e-6);
      if (ratio > EXTEND_ON) this.extended[i] = true;
      else if (ratio < EXTEND_OFF) this.extended[i] = false;
    });

    const pinchDist = dist(LM.THUMB_TIP, LM.INDEX_TIP) / palm;
    const indexReach = dist(LM.INDEX_TIP, LM.INDEX_MCP) / palm;
    if (pinchDist < PINCH_ON && indexReach > FOLDED) this.pinching = true;
    else if (pinchDist > PINCH_OFF || indexReach < FOLDED * 0.8) this.pinching = false;

    const [index, middle, ring, pinky] = this.extended;
    return {
      palm,
      pinchDist,
      pinching: this.pinching,
      pointing: index && !middle && !ring && !this.pinching,
      fist: !index && !middle && !ring && !pinky && !this.pinching && indexReach < 0.6,
      open: index && middle && ring && pinky,
      tip: { x: lm[LM.INDEX_TIP].x, y: lm[LM.INDEX_TIP].y },
      pinchPoint: {
        x: (lm[LM.INDEX_TIP].x + lm[LM.THUMB_TIP].x) / 2,
        y: (lm[LM.INDEX_TIP].y + lm[LM.THUMB_TIP].y) / 2,
      },
    };
  }
}

/**
 * Where the cursor sits for a hand reading, as fractions of the screen
 * (0..1, origin top left). The image is mirrored so the cursor follows the
 * hand like a mirror, and stretched around the centre so a comfortable hand
 * movement reaches the screen edges.
 */
export function cursorFromHand(reading, gain = 1.35) {
  const src = reading.pinching ? reading.pinchPoint : reading.tip;
  const clamp = (n) => Math.min(1, Math.max(0, n));
  return { u: clamp(0.5 + (0.5 - src.x) * gain), v: clamp(0.5 + (src.y - 0.5) * gain) };
}

/** One Euro filter: smooths jitter when still, stays responsive when moving fast. */
export class OneEuro {
  constructor(minCutoff = 1.6, beta = 0.03, dCutoff = 1) {
    this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff;
    this.x = null; this.dx = 0;
  }
  reset() { this.x = null; this.dx = 0; }
  filter(value, dt) {
    if (this.x === null || dt <= 0) { this.x = value; return value; }
    const alpha = (cutoff) => { const r = 2 * Math.PI * cutoff * dt; return r / (r + 1); };
    const dx = (value - this.x) / dt;
    this.dx += alpha(this.dCutoff) * (dx - this.dx);
    this.x += alpha(this.minCutoff + this.beta * Math.abs(this.dx)) * (value - this.x);
    return this.x;
  }
}
