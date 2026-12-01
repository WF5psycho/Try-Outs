// A spectral hand that mirrors the player's real hand, drawn in front of the camera.
import * as THREE from 'three';
import { BONES, LM } from './gestures.js';

const DEPTH = 0.9;           // metres in front of the camera
const PALM_LENGTH = 0.19;    // on-screen size of the hand, independent of distance to the webcam
const PALM_RING = [0, 1, 5, 9, 13, 17];
const UP = new THREE.Vector3(0, 1, 0);

export class Hand3D {
  constructor(camera) {
    this.camera = camera;
    this.group = new THREE.Group();
    this.group.visible = false;
    camera.add(this.group);

    this.material = new THREE.MeshStandardMaterial({
      color: '#b8f5ee', emissive: '#19b8a6', emissiveIntensity: 0.9, roughness: 0.35,
      transparent: true, opacity: 0.9, fog: false,
    });
    this.tipMaterial = new THREE.MeshBasicMaterial({ color: '#ffd28a', fog: false });
    this.idle = new THREE.Color('#19b8a6');
    this.hot = new THREE.Color('#ff9a3c');

    const jointGeo = new THREE.SphereGeometry(1, 12, 8);
    const boneGeo = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
    this.joints = Array.from({ length: 21 }, (_, i) => {
      const fingertip = i === LM.INDEX_TIP;
      const joint = new THREE.Mesh(jointGeo, fingertip ? this.tipMaterial : this.material);
      joint.scale.setScalar(i === 0 ? 0.036 : i % 4 === 0 ? 0.019 : 0.022);
      this.group.add(joint);
      return joint;
    });
    this.bones = BONES.map(([a, b]) => {
      const bone = new THREE.Mesh(boneGeo, this.material);
      bone.userData.radius = a === 0 || (a >= 5 && b >= 9 && b - a === 4) ? 0.026 : 0.019;
      this.group.add(bone);
      return bone;
    });

    this.palmGeo = new THREE.BufferGeometry();
    this.palmGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((PALM_RING.length - 2) * 9), 3));
    this.palm = new THREE.Mesh(this.palmGeo, new THREE.MeshStandardMaterial({
      color: '#b8f5ee', emissive: '#19b8a6', emissiveIntensity: 0.6, roughness: 0.5,
      transparent: true, opacity: 0.55, side: THREE.DoubleSide, fog: false,
    }));
    this.palm.frustumCulled = false;
    this.group.add(this.palm);

    this.forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.04, 1, 12, 1, true), this.material);
    this.group.add(this.forearm);

    this.points = Array.from({ length: 21 }, () => new THREE.Vector3());
    this.smoothed = false;
    this.heat = 0;
  }

  hide() {
    this.group.visible = false;
    this.smoothed = false;
  }

  /**
   * @param {{x:number,y:number,z:number}[]} lm landmarks from the tracker
   * @param {number} aspect camera image aspect ratio
   * @param {number} ndcX cursor position on screen, -1..1
   * @param {number} ndcY cursor position on screen, -1..1 (up positive)
   * @param {boolean} pinching anchor the cursor to the pinch point instead of the fingertip
   * @param {number} heat 0..1, shifts the glow toward amber while a cut is charged
   */
  update(lm, aspect, ndcX, ndcY, pinching, heat, dt) {
    const palm = Math.max(Math.hypot((lm[0].x - lm[9].x) * aspect, lm[0].y - lm[9].y, (lm[0].z - lm[9].z) * aspect), 1e-6);
    const scale = PALM_LENGTH / palm;
    const ax = pinching ? (lm[4].x + lm[8].x) / 2 : lm[8].x;
    const ay = pinching ? (lm[4].y + lm[8].y) / 2 : lm[8].y;
    const az = pinching ? (lm[4].z + lm[8].z) / 2 : lm[8].z;

    // Place the anchor under the cursor, then hang the rest of the hand off it.
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const cx = ndcX * tan * this.camera.aspect * DEPTH, cy = ndcY * tan * DEPTH;
    const follow = this.smoothed ? 1 - Math.exp(-dt * 28) : 1;
    for (let i = 0; i < 21; i++) {
      // Mirror x (the view is a mirror of the webcam). Landmarks nearer the webcam come nearer the viewer.
      const x = cx - (lm[i].x - ax) * aspect * scale;
      const y = cy - (lm[i].y - ay) * scale;
      const z = -DEPTH - (lm[i].z - az) * aspect * scale;
      this.points[i].lerp(new THREE.Vector3(x, y, z), follow);
      this.joints[i].position.copy(this.points[i]);
    }
    this.smoothed = true;

    BONES.forEach(([a, b], i) => place(this.bones[i], this.points[a], this.points[b], this.bones[i].userData.radius));

    const pos = this.palmGeo.attributes.position;
    for (let i = 1; i < PALM_RING.length - 1; i++) {
      const tri = [PALM_RING[0], PALM_RING[i], PALM_RING[i + 1]];
      tri.forEach((index, k) => pos.setXYZ((i - 1) * 3 + k, this.points[index].x, this.points[index].y, this.points[index].z));
    }
    pos.needsUpdate = true;
    this.palmGeo.computeVertexNormals();

    // Forearm runs from the wrist away from the fingers, out of view.
    const wrist = this.points[0];
    const back = wrist.clone().sub(this.points[9]).normalize();
    back.z = Math.max(back.z, 0.15);
    place(this.forearm, wrist, wrist.clone().addScaledVector(back.normalize(), 0.7), 1);

    this.heat += (heat - this.heat) * (1 - Math.exp(-dt * 10));
    this.material.emissive.lerpColors(this.idle, this.hot, this.heat);
    this.palm.material.emissive.copy(this.material.emissive);
    this.joints[LM.INDEX_TIP].scale.setScalar(0.019 + 0.01 * this.heat);
    this.group.visible = true;
  }
}

const dir = new THREE.Vector3();
function place(mesh, a, b, radius) {
  dir.subVectors(b, a);
  const length = Math.max(dir.length(), 1e-5);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(UP, dir.divideScalar(length));
  mesh.scale.set(radius, length, radius);
}
