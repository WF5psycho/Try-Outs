// The big spells: Singularity (a black hole), Meteor, Tempest (a lightning
// storm), Rapture (everything falls upward) and Lance (a beam from the sky).
// Each one is a short timeline that drives the physics in pieces.js and its
// own visuals.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const METEOR_MODEL = new URL('../assets/models/meteor.glb', import.meta.url).href;
const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);

const additive = (colour, opacity) => new THREE.MeshBasicMaterial({
  color: colour, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide,
});

export class Cataclysms {
  /**
   * @param {object} deps
   * @param {import('./spells.js').Spells} deps.spells shared effects (lightning, light bursts)
   * @param {(centre: THREE.Vector3) => void} deps.onUniverse a singularity just collapsed at `centre`
   */
  constructor({ scene, camera, pieces, particles, sfx, spells, shake, flash, impact, onUniverse }) {
    Object.assign(this, { scene, camera, pieces, particles, sfx, spells, shake, flash, impact, onUniverse });

    // --- Singularity: a black sphere, a glowing disc around it, and a dark halo.
    this.hole = new THREE.Group();
    this.holeCore = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), new THREE.MeshBasicMaterial({ color: '#000000', fog: false }));
    this.holeHalo = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshBasicMaterial({
      color: '#05010d', transparent: true, opacity: 0.45, depthWrite: false, fog: false,
    }));
    this.holeHalo.scale.setScalar(1.7);
    this.holeDisc = new THREE.Group();
    this.holeDisc.add(
      new THREE.Mesh(new THREE.RingGeometry(1.25, 2.1, 64), additive('#fff1cf', 0.95)),
      new THREE.Mesh(new THREE.RingGeometry(2.0, 3.4, 64), additive('#ff8a3c', 0.6)),
      new THREE.Mesh(new THREE.RingGeometry(3.2, 5.2, 64), additive('#8a3cff', 0.28)),
    );
    this.holeDisc.rotation.x = Math.PI / 2 - 0.35;
    this.holeLight = new THREE.PointLight('#a56bff', 0, 140, 1.3);
    this.hole.add(this.holeHalo, this.holeCore, this.holeDisc, this.holeLight);
    this.hole.visible = false;
    scene.add(this.hole);
    this.singularity = null;     // { stage: 'gather'|'fly'|'open'|'collapse', ... }

    // --- Meteor: the generated rock model inside a fiery shell. A plain rock stands in until it loads.
    this.meteorBody = new THREE.Group();
    const standIn = new THREE.Mesh(new THREE.IcosahedronGeometry(0.5, 1), new THREE.MeshStandardMaterial({ color: '#2b2024', emissive: '#ff5a1f', emissiveIntensity: 0.6, flatShading: true }));
    this.meteorBody.add(standIn);
    new GLTFLoader().load(METEOR_MODEL, (gltf) => {
      gltf.scene.traverse((node) => {
        if (!node.isMesh) return;
        // The texture has glowing cracks painted in: let it light itself so it reads as molten at dusk.
        node.material.emissive = new THREE.Color('#ff7a2e');
        node.material.emissiveMap = node.material.map;
        node.material.emissiveIntensity = 1.4;
        node.material.fog = false;
      });
      this.meteorBody.remove(standIn);
      this.meteorBody.add(gltf.scene);
    }, undefined, (error) => console.warn('Meteor model failed to load; using a plain rock.', error));
    this.meteorMesh = new THREE.Group();
    this.meteorFire = new THREE.Mesh(new THREE.SphereGeometry(0.62, 16, 12), additive('#ff7a2e', 0.5));
    this.meteorLight = new THREE.PointLight('#ff8a3c', 0, 160, 1.4);
    this.meteorMesh.add(this.meteorBody, this.meteorFire, this.meteorLight);
    this.meteorMesh.visible = false;
    this.meteorMark = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 56).rotateX(-Math.PI / 2), additive('#ff6a2e', 0.9));
    this.meteorMark.visible = false;
    scene.add(this.meteorMesh, this.meteorMark);
    this.meteors = [];           // only the newest one is drawn; all of them land

    // --- Tempest: queued lightning strikes.
    this.strikes = [];           // { at: seconds from now, x, z }

    // --- Rapture.
    this.rapture = null;         // { centre, radius, left }

    // --- Lance: a bright core inside a wider glow, from far above down to the aim point.
    this.beam = new THREE.Group();
    const column = (radius, colour, opacity) => {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 400, 20, 1, true), additive(colour, opacity));
      mesh.position.y = 200;
      return mesh;
    };
    this.beam.add(column(0.45, '#ffffff', 0.95), column(1.1, '#ffe28a', 0.4), column(2.4, '#ffb347', 0.12));
    this.beamMark = new THREE.Mesh(new THREE.RingGeometry(1.6, 3.2, 48).rotateX(-Math.PI / 2), additive('#ffe28a', 0.7));
    this.beamMark.position.y = 0.09;
    this.beamLight = new THREE.PointLight('#ffe9b0', 0, 80, 1.3);
    this.beamLight.position.y = 3;
    this.beam.add(this.beamMark, this.beamLight);
    this.beam.visible = false;
    scene.add(this.beam);
    this.lance = null;           // { point, tick }
  }

  // --- Singularity -----------------------------------------------------------

  /** Show it forming between the hands. `anchor` is a world position just in front of the camera. */
  gather(power, anchor) {
    if (!this.singularity || this.singularity.stage !== 'gather') this.singularity = { stage: 'gather' };
    this.hole.visible = true;
    this.hole.position.copy(anchor);
    this.hole.scale.setScalar(0.012 + power * 0.03);
    this.holeLight.intensity = 4 + power * 14;
    this.sfx.charging(power * 0.5);
  }

  gatherCancel() {
    if (this.singularity && this.singularity.stage === 'gather') {
      this.singularity = null;
      this.hole.visible = false;
      this.holeLight.intensity = 0;
    }
    this.sfx.stopCharging();
  }

  /** Send it from `origin` to wherever the ray along `direction` lands, where it opens. */
  releaseSingularity(power, origin, direction) {
    this.sfx.stopCharging();
    this.sfx.launch();
    const { point } = this.spells.aimPoint(origin, direction, 55);
    const target = point.clone();
    target.y = Math.max(target.y, 0) + 8;
    this.singularity = {
      stage: 'fly', from: origin.clone(), to: target, t: 0, power,
      open: 3.6 + power * 1.6, reach: 20 + power * 16, mass: 0,
    };
    this.hole.visible = true;
  }

  // --- Meteor ----------------------------------------------------------------

  callMeteor(origin, direction) {
    const { point } = this.spells.aimPoint(origin, direction);
    const target = point.clone().setY(Math.max(point.y, 0));
    const angle = Math.random() * Math.PI * 2;
    const from = target.clone().add(new THREE.Vector3(Math.cos(angle) * 55, 150, Math.sin(angle) * 55));
    this.meteors.push({ from, target, t: 0, duration: 1.35, spin: new THREE.Vector3().randomDirection() });
    this.sfx.play('meteor', 0.9);
  }

  // --- Tempest ---------------------------------------------------------------

  callTempest(origin, direction) {
    const { point } = this.spells.aimPoint(origin, direction);
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 15;
      this.strikes.push({ at: 0.15 + i * 0.22 + Math.random() * 0.1, x: point.x + Math.cos(a) * r, z: point.z + Math.sin(a) * r });
    }
    this.flash(0.35, '#3a2a66');
  }

  // --- Rapture ---------------------------------------------------------------

  callRapture(origin, direction) {
    if (this.rapture) this.pieces.raptureEnd();
    const { point } = this.spells.aimPoint(origin, direction, 30);
    const centre = point.clone().setY(0);
    this.rapture = { centre, radius: 36, left: 4.2 };
    this.pieces.raptureStart(centre, this.rapture.radius);
    this.sfx.play('rapture', 0.9);
    this.shake(0.6);
    this.flash(0.3, '#c9fff4');
  }

  // --- Lance -----------------------------------------------------------------

  lanceStart(origin, direction) {
    const { point } = this.spells.aimPoint(origin, direction);
    this.lance = { point: point.clone().setY(Math.max(point.y, 0)), tick: 0 };
    this.beam.visible = true;
    this.beamLight.intensity = 900;
    this.sfx.loop('beam', true, 0.7);
    this.shake(0.5);
  }

  lanceAim(origin, direction) {
    if (!this.lance) return;
    const { point } = this.spells.aimPoint(origin, direction);
    this.lance.point.lerp(point.setY(Math.max(point.y, 0)), 0.3);
  }

  lanceEnd() {
    if (!this.lance) return;
    this.lance = null;
    this.beam.visible = false;
    this.beamLight.intensity = 0;
    this.sfx.loop('beam', false);
  }

  // --- Per frame -------------------------------------------------------------

  /** @param {number} dt real seconds @param {number} gameDt seconds scaled by slow motion and stasis */
  update(dt, gameDt) {
    this.updateSingularity(dt, gameDt);
    this.updateMeteors(gameDt);

    for (let i = this.strikes.length - 1; i >= 0; i--) {
      const strike = this.strikes[i];
      strike.at -= gameDt;
      if (strike.at > 0) continue;
      this.strikes.splice(i, 1);
      // Find the top of whatever stands there.
      const hit = this.pieces.raycast(new THREE.Vector3(strike.x, 220, strike.z), DOWN, 400);
      this.spells.strikeAt(hit ? hit.point : new THREE.Vector3(strike.x, 0, strike.z), hit ? hit.piece : null);
    }

    if (this.rapture) {
      this.rapture.left -= gameDt;
      const { centre, radius } = this.rapture;
      for (let i = 0; i < 5; i++) this.particles.liftMotes(new THREE.Vector3(centre.x, 14, centre.z), radius);
      this.shake(0.12);
      if (this.rapture.left <= 0) {
        this.pieces.raptureEnd();
        this.rapture = null;
      }
    }

    if (this.lance) {
      const { point } = this.lance;
      this.beam.position.set(point.x, 0, point.z);
      const pulse = 1 + Math.sin(performance.now() * 0.03) * 0.12;
      this.beam.children[1].scale.set(pulse, 1, pulse);
      this.beam.children[2].scale.set(pulse * 1.1, 1, pulse * 1.1);
      this.lance.tick -= gameDt;
      if (this.lance.tick <= 0) {
        this.lance.tick = 0.1;
        // Burn whatever is under the beam: cut it loose, crack it, shove it aside.
        const hit = this.pieces.raycast(new THREE.Vector3(point.x, 220, point.z), DOWN, 400);
        if (hit && hit.piece) this.pieces.loosen(hit.piece);
        const at = hit ? hit.point : point;
        this.pieces.blast(new THREE.Vector3(at.x, Math.max(at.y, 0.3), at.z), 2.6, 5, { breakRadius: 2.8, cuts: 1, lift: 0.5, maxBreak: 3 });
        for (let i = 0; i < 6; i++) {
          const a = Math.random() * Math.PI * 2, s = 3 + Math.random() * 8;
          this.particles.spawn(at.x, at.y + 0.2, at.z, Math.cos(a) * s, 2 + Math.random() * 7, Math.sin(a) * s,
            { life: 0.3 + Math.random() * 0.4, size: 0.12 + Math.random() * 0.14, color: [1, 0.9, 0.55], glow: 1, gravity: 10 });
        }
        this.particles.smoke(at, 1, 0.8);
      }
      this.shake(0.22);
    }
  }

  updateSingularity(dt, gameDt) {
    const s = this.singularity;
    if (!s || s.stage === 'gather') return;
    const now = performance.now();
    this.holeDisc.rotation.z = now * 0.004;

    if (s.stage === 'fly') {
      s.t += gameDt / 0.55;
      const k = Math.min(s.t, 1);
      this.hole.position.lerpVectors(s.from, s.to, k * k * (3 - 2 * k));
      this.hole.scale.setScalar(0.05 + k * 0.5);
      this.holeLight.intensity = 60 + k * 300;
      if (k >= 1) {
        s.stage = 'open'; s.t = 0;
        this.sfx.play('singularity', 1);
        this.shake(0.7);
        this.flash(0.3, '#2a0f55');
        this.impact('light', s.to);
      }
      return;
    }

    if (s.stage === 'open') {
      s.t += gameDt;
      const grow = Math.min(s.t / 1.6, 1);
      const radius = 6 + (s.reach - 6) * grow;
      s.mass += this.pieces.vortex(s.to, radius, 60, gameDt);
      // It swells as it feeds.
      const size = 1.1 + grow * 1.2 + Math.min(s.mass, 60) * 0.03;
      this.hole.scale.setScalar(size * (1 + Math.sin(now * 0.02) * 0.03));
      this.holeLight.intensity = 500 + Math.sin(now * 0.03) * 120;
      this.shake(0.25 * this.spells.nearness(s.to, 120));
      // Dust and light spiralling in.
      for (let i = 0; i < 6; i++) {
        const dir = new THREE.Vector3().randomDirection(), r = radius * (0.35 + Math.random() * 0.65);
        const p = s.to.clone().addScaledVector(dir, r);
        const inward = dir.clone().multiplyScalar(-r * 1.4), swirl = new THREE.Vector3().crossVectors(UP, dir).multiplyScalar(r * 0.9);
        this.particles.spawn(p.x, Math.max(p.y, 0.1), p.z, inward.x + swirl.x, inward.y + swirl.y, inward.z + swirl.z,
          { life: 0.55 + Math.random() * 0.2, size: 0.14 + Math.random() * 0.2, color: Math.random() < 0.5 ? [0.75, 0.45, 1] : [1, 0.7, 0.35], glow: 1 });
      }
      if (s.t >= s.open) { s.stage = 'collapse'; s.t = 0; s.size = size; }
      return;
    }

    // Collapse: it shrinks to a point, then lets go of everything at once.
    s.t += dt / 0.3;
    this.pieces.vortex(s.to, s.reach, 110, gameDt);
    this.hole.scale.setScalar(Math.max(s.size * (1 - s.t), 0.001));
    if (s.t >= 1) {
      this.pieces.vortexEnd();
      this.pieces.blast(s.to, s.reach * 0.8, 15, { breakRadius: 0, cuts: 0, lift: 0.25 });
      this.spells.burst(new THREE.Vector3(s.to.x, 0.5, s.to.z), '#c9a8ff', 4200, 0.7, s.reach * 1.3, '#b48cff');
      this.hole.visible = false;
      this.holeLight.intensity = 0;
      this.singularity = null;
      this.shake(1.3);
      this.onUniverse(s.to);
    }
  }

  updateMeteors(gameDt) {
    const newest = this.meteors[this.meteors.length - 1];
    for (let i = this.meteors.length - 1; i >= 0; i--) {
      const m = this.meteors[i];
      m.t += gameDt / m.duration;
      const k = Math.min(m.t, 1);
      // Accelerates as it falls.
      const position = m.from.clone().lerp(m.target, k * k);
      if (m === newest) {
        this.meteorMesh.visible = true;
        this.meteorMesh.position.copy(position);
        this.meteorMesh.scale.setScalar(7);
        this.meteorBody.rotateOnAxis(m.spin, gameDt * 5);
        this.meteorFire.scale.setScalar(1 + Math.sin(performance.now() * 0.05) * 0.08);
        this.meteorLight.intensity = 2500;
        this.meteorMark.visible = true;
        this.meteorMark.position.set(m.target.x, m.target.y + 0.1, m.target.z);
        this.meteorMark.scale.setScalar(2 + k * 12);
        this.meteorMark.material.opacity = 0.35 + k * 0.6;
      }
      for (let n = 0; n < 5; n++) {
        const p = position.clone().addScaledVector(new THREE.Vector3().randomDirection(), 2.5);
        this.particles.spawn(p.x, p.y, p.z, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 4,
          { life: 0.5 + Math.random() * 0.5, size: 1.2 + Math.random() * 1.6, color: n % 2 ? [1, 0.55, 0.15] : [0.2, 0.15, 0.18], glow: n % 2, grow: 1 });
      }
      if (k < 1) continue;

      this.meteors.splice(i, 1);
      if (m === newest) { this.meteorMesh.visible = false; this.meteorMark.visible = false; this.meteorLight.intensity = 0; }
      const centre = m.target.clone().setY(Math.max(m.target.y, 0.5));
      this.pieces.blast(centre, 15, 18, { breakRadius: 9, cuts: 2, lift: 0.5 });
      this.particles.fireBurst(centre, 1.8);
      this.particles.smoke(centre, 26, 5);
      this.spells.burst(centre, '#ffb070', 6000, 0.8, 30, '#ff8a3c');
      const nearness = this.spells.nearness(centre, 170);
      this.sfx.boom(1, nearness);
      this.shake(0.5 + nearness);
      this.flash(0.3 + nearness * 0.4, '#ffe2b8');
      this.impact('heavy', centre);
    }
  }

  /** Stop everything in progress (used when the world is rebuilt). */
  clear() {
    this.gatherCancel();
    if (this.singularity) this.pieces.vortexEnd();
    this.singularity = null;
    this.hole.visible = false;
    this.holeLight.intensity = 0;
    this.meteors.length = 0;
    this.meteorMesh.visible = this.meteorMark.visible = false;
    this.meteorLight.intensity = 0;
    this.strikes.length = 0;
    if (this.rapture) this.pieces.raptureEnd();
    this.rapture = null;
    this.lanceEnd();
  }
}
