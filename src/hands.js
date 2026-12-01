// Two-hand logic: which hand casts and which one steers, and the "air stick"
// that turns a closed second hand into a joystick. Pure logic, no browser APIs.

const MATCH_DISTANCE = 0.3;   // a hand this close (in image fractions) to a track is the same hand
const FORGET_AFTER = 0.6;     // seconds a hand may be missing before its track is dropped

/**
 * Keeps hands apart from frame to frame by position. The first hand to appear
 * casts spells and keeps that role for as long as it stays in view; a second
 * hand steers.
 */
export class HandRoles {
  constructor() {
    this.tracks = [];
    this.nextId = 1;
    this.casterId = null;
  }

  /**
   * @param {{x:number,y:number,z:number}[][]} hands landmark sets seen this frame
   * @returns {{ caster: object[]|null, mover: object[]|null }}
   */
  assign(hands, dt) {
    for (const track of this.tracks) { track.landmarks = null; track.missing += dt; }

    // Greedy nearest match of each seen hand to an existing track, by wrist position.
    const free = new Set(this.tracks);
    for (const landmarks of hands) {
      const wrist = landmarks[0];
      let best = null, bestDistance = MATCH_DISTANCE;
      for (const track of free) {
        const d = Math.hypot(track.x - wrist.x, track.y - wrist.y);
        if (d < bestDistance) { best = track; bestDistance = d; }
      }
      if (best) free.delete(best);
      else { best = { id: this.nextId++, age: 0, missing: 0 }; this.tracks.push(best); }
      Object.assign(best, { x: wrist.x, y: wrist.y, landmarks, missing: 0 });
      best.age += dt;
    }
    this.tracks = this.tracks.filter(track => track.missing <= FORGET_AFTER);

    // The caster keeps its role while its track lives; otherwise the longest-seen hand takes over.
    let caster = this.tracks.find(track => track.id === this.casterId);
    if (!caster) {
      caster = this.tracks.reduce((oldest, track) => (!oldest || track.age > oldest.age ? track : oldest), null);
      this.casterId = caster ? caster.id : null;
    }
    const mover = this.tracks.find(track => track !== caster && track.landmarks) || null;
    return { caster: caster ? caster.landmarks : null, mover: mover ? mover.landmarks : null };
  }
}

// Poses that become a two-hand spell when both hands hold them side by side.
const PAIRED_POSES = new Set(['open', 'point', 'victory', 'horns']);
const TOGETHER = 3.2;         // hands count as "together" within this many palm lengths of each other

/**
 * The pose the spellbook should see, given both hands' readings.
 * Two hands held close together in the same pose make a paired pose
 * ('both-open', 'both-point', ...). Hands apart never pair, so a steering
 * hand resting in view does not turn single-hand spells into two-hand ones.
 * @param {object} caster gesture reading of the casting hand
 * @param {object|null} mover gesture reading of the other hand
 * @param {number} aspect camera image width / height
 * @returns {{ pose: string, paired: boolean }}
 */
export function combinedPose(caster, mover, aspect) {
  if (!mover || caster.pose !== mover.pose || !PAIRED_POSES.has(caster.pose)) return { pose: caster.pose, paired: false };
  if (!handsTogether(caster, mover, aspect)) return { pose: caster.pose, paired: false };
  return { pose: 'both-' + caster.pose, paired: true };
}

/**
 * True when the two hands are held close to each other, whatever their poses.
 * A second hand this close is taking part in a two-hand spell (for example
 * closing to release a singularity), so it should not also steer.
 */
export function handsTogether(a, b, aspect) {
  if (!a || !b) return false;
  const gap = Math.hypot((a.centre.x - b.centre.x) * aspect, a.centre.y - b.centre.y);
  return gap <= TOGETHER * Math.max(a.palm, b.palm);
}

const STICK_RANGE = 0.11;     // hand travel (image fractions) for full deflection
const DEAD_ZONE = 0.22;       // fraction of the range that counts as centred
const RELEASE_AFTER = 0.25;   // seconds the fist may flicker open before the stick lets go

/**
 * A joystick in the air: close the steering hand to grab it, move the hand to
 * push it, open the hand to let go.
 */
export class AirStick {
  constructor() {
    this.anchor = null;
    this.open = 0;
    this.forward = 0;
    this.turn = 0;
  }

  get active() { return this.anchor !== null; }

  /**
   * @param {{pose:string, centre:{x:number,y:number}}|null} reading gesture reading of the steering hand
   * @returns {{ forward: number, turn: number }} each in -1..1
   */
  update(reading, dt) {
    const gripping = reading && (reading.pose === 'fist' || reading.pose === 'thumb');
    if (gripping) {
      this.open = 0;
      if (!this.anchor) this.anchor = { ...reading.centre };
      // Image x grows toward the player's left, so moving the hand right lowers x.
      this.turn = shape((this.anchor.x - reading.centre.x) / STICK_RANGE);
      this.forward = shape((this.anchor.y - reading.centre.y) / STICK_RANGE);
    } else {
      this.open += dt;
      if (this.open > RELEASE_AFTER || !reading) { this.anchor = null; this.forward = this.turn = 0; }
    }
    return { forward: this.forward, turn: this.turn };
  }
}

/** Clamp to -1..1 with a dead zone, rescaled so movement starts from zero at its edge. */
function shape(value) {
  const magnitude = Math.min(Math.abs(value), 1);
  if (magnitude < DEAD_ZONE) return 0;
  return Math.sign(value) * (magnitude - DEAD_ZONE) / (1 - DEAD_ZONE);
}
