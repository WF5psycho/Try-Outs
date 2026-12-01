// First-person walking: position, view direction, and collision with standing stone.
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { ARENA } from './world.js';

const EYE_HEIGHT = 1.75;
const BODY_RADIUS = 0.45, BODY_HALF_HEIGHT = 0.45;
const WALK_SPEED = 7, RUN_SPEED = 13;       // metres per second
const TURN_SPEED = 1.9, LOOK_SPEED = 1.1;   // radians per second at full deflection
const PITCH_MIN = -0.55, PITCH_MAX = 0.85;

const euler = new THREE.Euler(0, 0, 0, 'YXZ');

export class Player {
  /** @param {RAPIER.World} world physics world to collide against */
  constructor(world, camera) {
    this.world = world;
    this.camera = camera;
    this.position = new THREE.Vector3(0, 0, 0);   // feet
    this.yaw = 0;
    this.pitch = 0.1;
    this.lookYaw = 0;                              // extra swing of the view from head tracking, radians
    this.stride = 0;                               // distance walked, drives the head bob
    this.speed = 0;                                // current ground speed, metres per second

    // A sensor capsule: it is used to sweep for obstacles but never pushes anything.
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, BODY_HALF_HEIGHT + BODY_RADIUS, 0));
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(BODY_HALF_HEIGHT, BODY_RADIUS).setSensor(true), this.body);
    this.controller = world.createCharacterController(0.05);
    this.controller.enableAutostep(0.45, 0.2, false);
  }

  reset() {
    this.position.set(0, 0, 0);
    this.yaw = 0; this.pitch = 0.1;
    this.sync();
  }

  /** Direction the view faces about the vertical: the body's heading plus the head's swing. */
  get viewYaw() { return this.yaw - this.lookYaw; }

  /**
   * @param {object} move each in -1..1
   * @param {number} move.forward positive walks ahead
   * @param {number} move.strafe positive steps right
   * @param {number} move.turn positive turns right
   * @param {number} move.look positive looks up
   * @param {boolean} move.run
   * @param {number} shake 0..1 camera shake to add this frame
   */
  update(dt, move, shake = 0) {
    this.yaw -= move.turn * TURN_SPEED * dt;
    this.pitch = THREE.MathUtils.clamp(this.pitch + move.look * LOOK_SPEED * dt, PITCH_MIN, PITCH_MAX);

    // Forward is where the player is looking, including any swing from head tracking.
    const fx = -Math.sin(this.viewYaw), fz = -Math.cos(this.viewYaw);
    let dx = fx * move.forward - fz * move.strafe, dz = fz * move.forward + fx * move.strafe;
    const amount = Math.hypot(dx, dz);
    if (amount > 1) { dx /= amount; dz /= amount; }
    const pace = (move.run ? RUN_SPEED : WALK_SPEED) * dt;

    if (amount > 0.01) {
      // Standing stone and the ground block the way; loose rubble does not, so the player cannot get trapped.
      this.controller.computeColliderMovement(
        this.collider, { x: dx * pace, y: 0, z: dz * pace },
        RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
      );
      const moved = this.controller.computedMovement();
      this.position.x += moved.x; this.position.z += moved.z;

      // Keep to the plain.
      const ox = this.position.x - ARENA.x, oz = this.position.z - ARENA.z, out = Math.hypot(ox, oz);
      if (out > ARENA.radius) { this.position.x = ARENA.x + ox / out * ARENA.radius; this.position.z = ARENA.z + oz / out * ARENA.radius; }

      const walked = Math.hypot(moved.x, moved.z);
      this.stride += walked;
      this.speed = walked / Math.max(dt, 1e-4);
    } else {
      this.speed = 0;
    }
    this.sync(shake);
  }

  /** Apply position and view direction to the physics body and the camera. */
  sync(shake = 0) {
    this.body.setTranslation({ x: this.position.x, y: BODY_HALF_HEIGHT + BODY_RADIUS, z: this.position.z }, false);
    // Sweeps read the collider, which otherwise only follows its body on the next physics step.
    this.world.propagateModifiedBodyPositionsToColliders();

    const bob = Math.sin(this.stride * 1.9) * 0.045 * Math.min(this.speed / WALK_SPEED, 1);
    this.camera.position.set(this.position.x, EYE_HEIGHT + bob, this.position.z);
    const jitter = shake * shake * 0.014;
    euler.set(this.pitch + (Math.random() - 0.5) * jitter, this.viewYaw + (Math.random() - 0.5) * jitter, 0);
    this.camera.quaternion.setFromEuler(euler);
    this.camera.updateMatrixWorld();
  }
}
