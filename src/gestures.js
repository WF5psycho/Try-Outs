// Turns the 21 hand landmarks from the tracker into the poses the game uses.
// Pure logic, no browser APIs.
//
// Poses, most specific first:
//   pinch    thumb tip on index tip
//   point    index out, the rest folded
//   victory  index and middle out
//   horns    index and pinky out
//   three    index, middle and ring out, pinky folded
//   open     all four fingers out
//   pinky    only the pinky out
//   thumb    fingers folded, thumb sticking out (thumbs-up)
//   fist     everything folded
//   other    anything in between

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
// The pinch is the pen for drawing runes. It has to close properly to start, but
// then holds through a loosened grip: a stroke that breaks mid-rune is worse
// than one that ends a moment late.
const PINCH_ON = 0.32, PINCH_OFF = 0.62;
// Index tip to its own knuckle, in palm lengths. Below this the finger is
// folded into a fist, where thumb and index also touch but it is not a pinch.
const FOLDED = 0.42;
// Thumb tip to index tip with the fingers folded, in palm lengths: far apart is a thumbs-up.
const THUMB_OUT = 0.75, THUMB_IN = 0.55;
// The pinky has to be clearly out for horns, so a relaxed pinky while pointing still points.
const PINKY_CLEAR = 1.3;

export class GestureReader {
  constructor() {
    this.extended = [false, false, false, false];
    this.pinching = false;
    this.thumbOut = false;
  }

  reset() {
    this.extended.fill(false);
    this.pinching = false;
    this.thumbOut = false;
  }

  /**
   * @param {{x:number,y:number,z:number}[]} lm normalised landmarks (x right, y down)
   * @param {number} aspect camera image width / height
   */
  read(lm, aspect) {
    const dist = (a, b) => Math.hypot((lm[a].x - lm[b].x) * aspect, lm[a].y - lm[b].y, (lm[a].z - lm[b].z) * aspect);
    const palm = Math.max(dist(LM.WRIST, LM.MIDDLE_MCP), 1e-6);

    let pinkyRatio = 0;
    FINGERS.forEach(([pip, tip], i) => {
      const ratio = dist(tip, LM.WRIST) / Math.max(dist(pip, LM.WRIST), 1e-6);
      if (ratio > EXTEND_ON) this.extended[i] = true;
      else if (ratio < EXTEND_OFF) this.extended[i] = false;
      if (i === 3) pinkyRatio = ratio;
    });

    const pinchDist = dist(LM.THUMB_TIP, LM.INDEX_TIP) / palm;
    const indexReach = dist(LM.INDEX_TIP, LM.INDEX_MCP) / palm;
    if (pinchDist < PINCH_ON && indexReach > FOLDED) this.pinching = true;
    else if (pinchDist > PINCH_OFF || indexReach < FOLDED * 0.8) this.pinching = false;

    const [index, middle, ring, pinky] = this.extended;
    const folded = !index && !middle && !ring && !pinky;
    if (pinchDist > THUMB_OUT) this.thumbOut = true;
    else if (pinchDist < THUMB_IN) this.thumbOut = false;

    let pose = 'other';
    if (this.pinching) pose = 'pinch';
    else if (index && !middle && !ring && pinky && pinkyRatio > PINKY_CLEAR) pose = 'horns';
    else if (index && !middle && !ring) pose = 'point';
    else if (index && middle && !ring && !pinky) pose = 'victory';
    else if (index && middle && ring && !pinky) pose = 'three';
    else if (index && middle && ring && pinky) pose = 'open';
    else if (!index && !middle && !ring && pinky && pinkyRatio > PINKY_CLEAR) pose = 'pinky';
    else if (folded && this.thumbOut) pose = 'thumb';
    else if (folded && indexReach < 0.6) pose = 'fist';

    return {
      pose,
      palm,
      pinchDist,
      pinching: pose === 'pinch',
      pointing: pose === 'point',
      fist: pose === 'fist',
      open: pose === 'open',
      tip: { x: lm[LM.INDEX_TIP].x, y: lm[LM.INDEX_TIP].y },
      pinchPoint: {
        x: (lm[LM.INDEX_TIP].x + lm[LM.THUMB_TIP].x) / 2,
        y: (lm[LM.INDEX_TIP].y + lm[LM.THUMB_TIP].y) / 2,
      },
      // Middle knuckle: barely moves when the fingers open or close.
      centre: { x: lm[LM.MIDDLE_MCP].x, y: lm[LM.MIDDLE_MCP].y },
    };
  }
}

/**
 * Where the cursor sits for a hand reading, as fractions of the screen
 * (0..1, origin top left). The image is mirrored so the cursor follows the
 * hand like a mirror, and stretched around the centre so a comfortable hand
 * movement reaches the screen edges.
 *
 * Pointing and pinching aim with the fingertip. Every other pose aims with
 * the middle of the hand, which stays put while the fingers open and close.
 */
export function cursorFromHand(reading, gain = 1.35) {
  const src = reading.pose === 'pinch' ? reading.pinchPoint : reading.pose === 'point' ? reading.tip : reading.centre;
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
