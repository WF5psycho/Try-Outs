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
const DEAD_ZONE = 0.045;      // gaze this close to centre does not turn the view
const FULL_TURN = 0.22;       // gaze offset that turns at full speed
const PITCH_GAIN = 3.2;       // radians of view pitch per unit of vertical gaze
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
 * Looking to one side turns the view that way, faster the further you look,
 * until what you were looking at is in front of you. Tilting the head up or
 * down tilts the view by a matching amount.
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
    this.turn = 0;
    this.pitch = 0;
    this.tracking = false;
  }

  get calibrated() { return this.samples >= CALIBRATION_SAMPLES; }

  /**
   * @param {object[]|null} lm face landmarks, or null when no face is visible
   * @returns {{ turn: number, pitch: number, tracking: boolean }}
   *   turn: -1..1, positive turns the view right. pitch: radians, positive looks up.
   */
  update(lm, dt) {
    if (!lm) {
      // No face: stop turning, and let the pitch ease back so the view is not left staring at the sky.
      this.tracking = false;
      this.turn = 0;
      this.pitch *= Math.exp(-dt * 2);
      this.smooth = null;
      return this.output();
    }
    const raw = readGaze(lm);
    if (!this.smooth) this.smooth = { ...raw };
    const k = 1 - Math.exp(-dt * 12);
    this.smooth.x += (raw.x - this.smooth.x) * k;
    this.smooth.y += (raw.y - this.smooth.y) * k;

    if (!this.calibrated) {
      // Running average of the first readings: however the player sits is "straight ahead".
      this.samples++;
      this.neutral.x += (raw.x - this.neutral.x) / this.samples;
      this.neutral.y += (raw.y - this.neutral.y) / this.samples;
      this.tracking = false;
      return this.output();
    }

    this.tracking = true;
    const x = this.smooth.x - this.neutral.x, y = this.smooth.y - this.neutral.y;
    const magnitude = Math.abs(x);
    this.turn = magnitude < DEAD_ZONE ? 0 : Math.sign(x) * Math.min((magnitude - DEAD_ZONE) / (FULL_TURN - DEAD_ZONE), 1);
    this.pitch = Math.max(-0.5, Math.min(0.8, y * PITCH_GAIN));
    return this.output();
  }

  output() {
    return { turn: this.turn, pitch: this.pitch, tracking: this.tracking };
  }
}
