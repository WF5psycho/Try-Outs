// What the spells other than the cut do in the world, and how they look:
// the ember (a thrown fireball), the storm (a lightning strike) and the lift
// (a field that carries stone).
import * as THREE from 'three';

const EMBER_RANGE = 240;      // metres an ember flies before burning out
const LIFT_RADIUS = 6.5;      // metres around the field centre that get picked up
const LIFT_HEIGHT = 3;        // metres the field floats above where the hand aims
const BOLT_TIME = 0.26;       // seconds a lightning bolt stays visible
const UP = new THREE.Vector3(0, 1, 0);

export class Spells {
  /**
   * @param {object} deps
   * @param {(amount: number) => void} deps.shake amount 0..1
   * @param {(amount: number, colour: string) => void} deps.flash screen flash, amount 0..1
   * @param {(kind: 'light'|'heavy', point: THREE.Vector3) => void} deps.impact impact frames for a hit at a world point
   */
  constructor({ scene, camera, pieces, particles, sfx, shake, flash, impact }) {
    Object.assign(this, { scene, camera, pieces, particles, sfx, shake, flash, impact });

    // Ember: a bright core inside two soft shells, with its own light.
    this.orb = new THREE.Group();
    const sphere = new THREE.SphereGeometry(1, 20, 14);
    const shell = (colour, opacity, scale) => {
      const mesh = new THREE.Mesh(sphere, new THREE.MeshBasicMaterial({
        color: colour, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      }));
      mesh.scale.setScalar(scale);
      return mesh;
    };
    this.orb.add(shell('#fff3c4', 1, 1), shell('#ff9a2e', 0.55, 1.9), shell('#ff5a1f', 0.2, 3.2));
    this.orbLight = new THREE.PointLight('#ff8a3c', 0, 40, 1.6);
    this.orb.add(this.orbLight);
    this.orb.visible = false;
    scene.add(this.orb);
    this.orbPower = 0;
    this.embers = [];           // in flight: { position, velocity, power, travelled }

    // Light and ground ring shared by explosions and strikes.
    this.burstLights = [0, 1].map(() => {
      const light = new THREE.PointLight('#ffffff', 0, 90, 1.4);
      light.userData.life = 0;
      scene.add(light);
      return light;
    });
    this.rings = [0, 1, 2].map(() => {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.82, 1, 48).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }),
      );
      ring.visible = false;
      ring.userData = { life: 0, span: 1, size: 1 };
      scene.add(ring);
      return ring;
    });

    // Storm: a pool of thin glowing segments, re-posed for each bolt.
    const boltMaterial = new THREE.MeshBasicMaterial({ color: '#dff1ff', fog: false });
    const segment = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
    this.boltSegments = Array.from({ length: 34 }, () => {
      const mesh = new THREE.Mesh(segment, boltMaterial);
      mesh.visible = false;
      scene.add(mesh);
      return mesh;
    });
    this.bolt = null;           // { target, life, rejittered }

    // Lift: a tilted ring at the field centre and a marker on the ground below it.
    const liftMaterial = new THREE.MeshBasicMaterial({ color: '#2fbfaa', transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    this.liftRing = new THREE.Mesh(new THREE.TorusGeometry(LIFT_RADIUS * 0.55, 0.07, 8, 56), liftMaterial);
    this.liftMark = new THREE.Mesh(new THREE.RingGeometry(LIFT_RADIUS * 0.9, LIFT_RADIUS, 56).rotateX(-Math.PI / 2), liftMaterial);
    this.liftRing.visible = this.liftMark.visible = false;
    scene.add(this.liftRing, this.liftMark);
    this.lift = null;           // { distance, centre }
  }

  // --- Ember ---------------------------------------------------------------

  /** Show the ember forming in the hand. `anchor` is a world position just in front of the camera. */
  charge(power, anchor) {
    this.orbPower = power;
    this.orb.visible = true;
    this.orb.position.copy(anchor);
    this.orb.scale.setScalar(0.018 + power * 0.03);
    this.orbLight.intensity = 6 + power * 30;
    this.sfx.charging(power);
  }

  chargeCancel() {
    this.orb.visible = this.embers.length > 0;
    this.orbLight.intensity = 0;
    this.sfx.stopCharging();
  }

  /** Throw the ember from `origin` along `direction`. */
  launch(power, origin, direction) {
    this.sfx.stopCharging();
    this.sfx.launch();
    this.embers.push({ position: origin.clone(), velocity: direction.clone().multiplyScalar(42 + power * 26), power, travelled: 0 });
  }

  explode(point, power) {
    const centre = point.clone();
    centre.y = Math.max(centre.y, 0.4);
    this.pieces.blast(centre, 4.5 + power * 5.5, 7 + power * 8, { cuts: power > 0.55 ? 2 : 1 });
    this.particles.fireBurst(centre, power);
    this.burst(centre, '#ff8a3c', 500 + power * 1500, 0.45, (4.5 + power * 5.5) * 1.5, '#ff9a3c');
    const nearness = this.nearness(centre, 90);
    this.sfx.boom(power, nearness);
    this.shake(nearness * (0.6 + power * 0.6));
    this.flash(nearness * 0.3 * (0.5 + power), '#ffd9a0');
    if (nearness * (0.5 + power) > 0.7) this.impact('light', centre);
  }

  // --- Storm ---------------------------------------------------------------

  /** Lightning from the sky onto whatever the ray from `origin` along `direction` reaches. */
  strike(origin, direction) {
    const hit = this.pieces.raycast(origin, direction, 220);
    this.strikeAt(hit ? hit.point : origin.clone().addScaledVector(direction, 70).setY(0), hit ? hit.piece : null);
  }

  /** Lightning onto a known point. `piece` is the stone standing there, if any. */
  strikeAt(target, piece = null) {
    if (piece) this.pieces.loosen(piece);
    // A tight, violent hit: little throw, lots of breaking.
    this.pieces.blast(target.clone().setY(Math.max(target.y, 0.3)), 2.4, 7, { breakRadius: 3.4, cuts: 3, lift: 0.6, maxBreak: 5 });

    this.bolt = { target, life: BOLT_TIME, rejittered: false };
    this.poseBolt(target);
    this.particles.shockSparks(target);
    this.burst(target, '#bcdcff', 3200, 0.3, 7, '#9cc8ff');
    const nearness = this.nearness(target, 140);
    this.sfx.thunder(nearness);
    this.shake(0.35 + nearness * 0.65);
    this.flash(0.25 + nearness * 0.35, '#dcebff');
    if (nearness > 0.45) this.impact('light', target);
  }

  /** Where a ray from the eye meets stone or the ground; a point ahead on the ground if it meets neither. */
  aimPoint(origin, direction, fallback = 60) {
    const hit = this.pieces.raycast(origin, direction, 240);
    if (hit) return { point: hit.point, piece: hit.piece };
    return { point: origin.clone().addScaledVector(direction, fallback).setY(0), piece: null };
  }

  /** Lay the segment pool out as a jagged main stroke with a few forks. */
  poseBolt(target) {
    const top = target.clone().add(new THREE.Vector3((Math.random() - 0.5) * 30, 110, (Math.random() - 0.5) * 30));
    const path = (from, to, steps, wander) => {
      const points = [from.clone()];
      for (let i = 1; i < steps; i++) {
        const p = from.clone().lerp(to, i / steps);
        const w = wander * Math.sin((i / steps) * Math.PI);
        p.x += (Math.random() - 0.5) * w; p.y += (Math.random() - 0.5) * w * 0.4; p.z += (Math.random() - 0.5) * w;
        points.push(p);
      }
      points.push(to.clone());
      return points;
    };
    let used = 0;
    const lay = (points, radius) => {
      for (let i = 0; i < points.length - 1 && used < this.boltSegments.length; i++) {
        const mesh = this.boltSegments[used++], a = points[i], b = points[i + 1];
        const span = b.clone().sub(a), length = span.length();
        mesh.position.copy(a).addScaledVector(span, 0.5);
        mesh.quaternion.setFromUnitVectors(UP, span.divideScalar(length));
        mesh.scale.set(radius, length, radius);
        mesh.visible = true;
      }
    };
    const main = path(top, target, 16, 16);
    lay(main, 0.32);
    for (let fork = 0; fork < 3; fork++) {
      const from = main[3 + Math.floor(Math.random() * 9)];
      const to = from.clone().add(new THREE.Vector3((Math.random() - 0.5) * 34, -14 - Math.random() * 18, (Math.random() - 0.5) * 34));
      lay(path(from, to, 5, 6), 0.12);
    }
    for (let i = used; i < this.boltSegments.length; i++) this.boltSegments[i].visible = false;
  }

  // --- Lift ----------------------------------------------------------------

  liftStart(origin, direction) {
    const hit = this.pieces.raycast(origin, direction, 90);
    // Aiming at standing stone pulls it, and whatever rests on it, loose.
    if (hit && hit.piece) this.pieces.loosen(hit.piece);
    const distance = THREE.MathUtils.clamp(hit ? hit.distance : 26, 7, 70);
    this.lift = { distance, centre: this.liftTarget(origin, direction, distance) };
    this.liftRing.visible = this.liftMark.visible = true;
    this.sfx.lifting(true);
  }

  liftTarget(origin, direction, distance) {
    const p = origin.clone().addScaledVector(direction, distance);
    p.y = Math.max(p.y, 0.5) + LIFT_HEIGHT;
    return p;
  }

  /** Move the field to follow the aim. Call every frame the spell is held. */
  liftAim(origin, direction) {
    if (!this.lift) return;
    this.lift.centre.lerp(this.liftTarget(origin, direction, this.lift.distance), 0.18);
  }

  liftEnd() {
    if (!this.lift) return;
    this.pieces.liftEnd();
    this.lift = null;
    this.liftRing.visible = this.liftMark.visible = false;
    this.sfx.lifting(false);
  }

  // --- Shared --------------------------------------------------------------

  /** 1 next to the player, falling to 0 at `range` metres. */
  nearness(point, range) {
    return THREE.MathUtils.clamp(1 - point.distanceTo(this.camera.position) / range, 0, 1);
  }

  /** A flash of light and an expanding ring on the ground. */
  burst(point, lightColour, intensity, seconds, ringSize, ringColour) {
    const light = this.burstLights.reduce((a, b) => (a.userData.life <= b.userData.life ? a : b));
    light.color.set(lightColour);
    light.position.copy(point).setY(point.y + 1.5);
    light.userData = { life: seconds, span: seconds, peak: intensity };

    if (point.y < 4) {
      const ring = this.rings.reduce((a, b) => (a.userData.life <= b.userData.life ? a : b));
      ring.material.color.set(ringColour);
      ring.position.set(point.x, 0.08, point.z);
      ring.userData = { life: 0.55, span: 0.55, size: ringSize };
      ring.visible = true;
    }
  }

  /** @param {number} dt real seconds @param {number} gameDt seconds scaled by slow motion */
  update(dt, gameDt) {
    // Embers in flight.
    for (let i = this.embers.length - 1; i >= 0; i--) {
      const ember = this.embers[i];
      const step = ember.velocity.length() * gameDt;
      if (step <= 0) continue;
      const direction = ember.velocity.clone().normalize();
      const hit = this.pieces.raycast(ember.position, direction, step + 0.3);
      if (hit) {
        this.explode(hit.point, ember.power);
        this.embers.splice(i, 1);
        continue;
      }
      ember.position.addScaledVector(direction, step);
      ember.velocity.y -= 2.5 * gameDt;
      ember.travelled += step;
      this.particles.trail(ember.position);
      if (ember.travelled > EMBER_RANGE || ember.position.y < 0) {
        if (ember.position.y < 0) this.explode(ember.position.setY(0), ember.power);
        this.embers.splice(i, 1);
      }
    }
    // One orb mesh: it shows the ember in the hand, or the most recent one in flight.
    const flying = this.embers[this.embers.length - 1];
    if (flying) {
      this.orb.visible = true;
      this.orb.position.copy(flying.position);
      this.orb.scale.setScalar(0.3 + flying.power * 0.45);
      this.orbLight.intensity = 300 + flying.power * 600;
    } else if (this.orbLight.intensity > 100) {
      this.orb.visible = false;
      this.orbLight.intensity = 0;
    }
    if (this.orb.visible) this.orb.children[1].scale.setScalar(1.9 + Math.sin(performance.now() * 0.02) * 0.25);

    for (const light of this.burstLights) {
      if (light.userData.life <= 0) { light.intensity = 0; continue; }
      light.userData.life -= dt;
      const k = Math.max(light.userData.life / light.userData.span, 0);
      light.intensity = light.userData.peak * k * k;
    }
    for (const ring of this.rings) {
      if (!ring.visible) continue;
      ring.userData.life -= dt;
      const k = 1 - Math.max(ring.userData.life / ring.userData.span, 0);
      ring.scale.setScalar(ring.userData.size * (0.15 + 0.85 * Math.sqrt(k)));
      ring.material.opacity = (1 - k) * 0.9;
      if (ring.userData.life <= 0) ring.visible = false;
    }

    if (this.bolt) {
      this.bolt.life -= dt;
      // Redraw the bolt once part-way through, so it crackles instead of freezing.
      if (!this.bolt.rejittered && this.bolt.life < BOLT_TIME * 0.55) { this.poseBolt(this.bolt.target); this.bolt.rejittered = true; }
      if (this.bolt.life <= 0) {
        for (const mesh of this.boltSegments) mesh.visible = false;
        this.bolt = null;
      }
    }

    if (this.lift) {
      const { centre } = this.lift;
      this.pieces.liftUpdate(centre, LIFT_RADIUS);
      this.liftRing.position.copy(centre);
      this.liftRing.rotation.set(Math.PI / 2 + Math.sin(performance.now() * 0.0015) * 0.35, 0, performance.now() * 0.002);
      this.liftMark.position.set(centre.x, 0.07, centre.z);
      this.particles.liftMotes(centre, LIFT_RADIUS);
    }
  }

  /** Stop everything in progress (used when the world is rebuilt). */
  clear() {
    this.liftEnd();
    this.embers.length = 0;
    this.chargeCancel();
    this.orb.visible = false;
  }
}
