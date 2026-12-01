// Where the player is looking, from face landmarks, and how that steers the
// view. Pure logic, no browser APIs.
//
// Landmarks come from the camera image as it is, not mirrored: x grows toward
// the image's right, which is the player's LEFT. y grows downward.

// Face mesh landmark indices.
const NOSE_TIP = 1, FOREHEAD = 10, CHIN = 152, FACE_SIDE_A = 234, FACE_SIDE_B = 454;
// Each eye: [corner, corner, iris centre]. Iris landmarks exist only in the 478-point mesh.
const EYES = [[33, 133, 468], [362, 263, 473]];

const EYE_WEIGHT = 0.35;      // how much the eyes add on top of the head direction
const DEAD_ZONE = 0.025;      // gaze this close to centre is treated as centred
const YAW_GAIN = 5;           // radians the view swings per unit of sideways gaze
const MAX_YAW = 0.95;         // furthest the view swings from straight ahead, radians
const TURN_FROM = 0.17;       // sideways gaze beyond which the body starts turning as well
const TURN_FULL = 0.27;       // sideways gaze at which the body turns at full speed
const PITCH_GAIN = 3.2;       // radians of view pitch per unit of vertical gaze
const SMOOTHING = 7;          // higher follows the head faster; lower is steadier
const CALIBRATION_SAMPLES = 20;

/**
 * Raw gaze reading from one frame of face landmarks.
 * @returns {{x:number, y:number}} x is positive when the player looks to THEIR right,
 *   y is positive when they look up. Units are fractions of the face size, so the
 *   reading does not change with distance from the camera.
 */
export function readGaze(lm) {
  const width = Math.abs(lm[FACE_SIDE_B].x - lm[FACE_SIDE_A].x) || 1e-6;
  const height = Math.abs(lm[CHIN].y - lm[FOREHEAD].y) || 1e-6;
  // Turning the head moves the nose, which sticks out in front of the turning axis, the same way.
  // The player's right is the image's left, so a smaller x means "looking right".
  const headX = -(lm[NOSE_TIP].x - (lm[FACE_SIDE_A].x + lm[FACE_SIDE_B].x) / 2) / width;
  const headY = -(lm[NOSE_TIP].y - (lm[FOREHEAD].y + lm[CHIN].y) / 2) / height;

  // Eyes: how far each iris sits from the middle of its eye, as a fraction of the eye's width.
  let eyeX = 0, eyes = 0;
  if (lm.length > 473) {
    for (const [a, b, iris] of EYES) {
      const span = Math.abs(lm[b].x - lm[a].x);
      if (span < 1e-6) continue;
      eyeX += -(lm[iris].x - (lm[a].x + lm[b].x) / 2) / span;
      eyes++;
    }
    if (eyes) eyeX /= eyes;
  }
  return { x: headX + eyeX * EYE_WEIGHT, y: headY };
}

/**
 * Turns gaze readings into view control: "where I look, you look".
 *
 * The view swings with the head, several times further than the head itself
 * turns, and swings back when the head does: look at something on the left of
 * the screen and it comes to the middle; look back and the view returns.
 * Turning the head further than that also turns the body, so the player can
 * face any direction by holding the turn.
 */
export class HeadLook {
  constructor() {
    this.recenter();
  }

  /** Forget the resting position; the next second of readings defines "straight ahead". */
  recenter() {
    this.samples = 0;
    this.neutral = { x: 0, y: 0 };
    this.smooth = null;
    this.yaw = 0;
    this.pitch = 0;
    this.turn = 0;
    this.tracking = false;
  }

  get calibrated() { return this.samples >= CALIBRATION_SAMPLES; }

  /**
   * @param {object[]|null} lm face landmarks, or null when no face is visible
   * @returns {{ yaw: number, pitch: number, turn: number, tracking: boolean }}
   *   yaw: radians the view is swung from straight ahead, positive to the right.
   *   pitch: radians, positive looks up. turn: -1..1, positive turns the body right.
   */
  update(lm, dt) {
    if (!lm) {
      // No face: stop turning and let the view ease back to straight ahead.
      this.tracking = false;
      this.turn = 0;
      const ease = Math.exp(-dt * 2);
      this.yaw *= ease; this.pitch *= ease;
      this.smooth = null;
      return this.output();
    }
    const raw = readGaze(lm);
    if (!this.calibrated) {
      // Running average of the first readings: however the player sits is "straight ahead".
      this.samples++;
      this.neutral.x += (raw.x - this.neutral.x) / this.samples;
      this.neutral.y += (raw.y - this.neutral.y) / this.samples;
      this.tracking = false;
      return this.output();
    }
    if (!this.smooth) this.smooth = { ...raw };
    const k = 1 - Math.exp(-dt * SMOOTHING);
    this.smooth.x += (raw.x - this.smooth.x) * k;
    this.smooth.y += (raw.y - this.smooth.y) * k;

    this.tracking = true;
    let x = this.smooth.x - this.neutral.x;
    const y = this.smooth.y - this.neutral.y;
    // Take the dead zone off, so the view starts moving from rest instead of jumping.
    const side = Math.sign(x), amount = Math.abs(x);
    x = amount < DEAD_ZONE ? 0 : side * (amount - DEAD_ZONE);
    this.yaw = Math.max(-MAX_YAW, Math.min(MAX_YAW, x * YAW_GAIN));
    this.turn = amount < TURN_FROM ? 0 : side * Math.min((amount - TURN_FROM) / (TURN_FULL - TURN_FROM), 1);
    this.pitch = Math.max(-0.5, Math.min(0.8, y * PITCH_GAIN));
    return this.output();
  }

  output() {
    return { yaw: this.yaw, pitch: this.pitch, turn: this.turn, tracking: this.tracking };
  }
}
