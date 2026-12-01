// The big spells: Singularity (a black hole), Meteor, Tempest (a lightning
// storm), Rapture (everything falls upward), Lance (a beam from the sky),
// Tornado, Supernova, Dragon (a strafing run) and Quake.
// Each one is a short timeline that drives the physics in pieces.js and its
// own visuals.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SPRITE, makeFlare } from './fx.js';

const METEOR_MODEL = new URL('../assets/models/meteor.glb', import.meta.url).href;
const DRAGON_MODEL = new URL('../assets/models/dragon.glb', import.meta.url).href;
// A painted accretion disc seen from straight above, on black, so it can be added to the picture as light.
const DISC_IMAGE = new URL('../assets/img/disc.jpg', import.meta.url).href;
// In that image: the disc's outer edge and its dark middle, as fractions of the image width.
const DISC_OUTER = 0.4, DISC_INNER = 0.125;
// Which way the dragon model's head points in its own space, as a turn about Y from +Z.
const DRAGON_HEADING = 0;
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

    // --- Singularity: a black sphere and a dark halo, inside a swirling disc of light. A second,
    // fainter copy of the disc always faces the viewer: the far side of the disc, bent over the top.
    this.hole = new THREE.Group();
    this.holeCore = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), new THREE.MeshBasicMaterial({ color: '#000000', fog: false }));
    this.holeHalo = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshBasicMaterial({
      color: '#05010d', transparent: true, opacity: 0.45, depthWrite: false, fog: false,
    }));
    this.holeHalo.scale.setScalar(1.7);
    const discMap = new THREE.TextureLoader().load(DISC_IMAGE);
    discMap.colorSpace = THREE.SRGBColorSpace;
    const disc = (reach, opacity) => {
      const material = additive('#ffffff', opacity);
      material.map = discMap;
      // Sized so the painted disc reaches `reach` radii out; its dark middle then sits just outside the black sphere.
      return new THREE.Mesh(new THREE.PlaneGeometry(reach / DISC_OUTER, reach / DISC_OUTER), material);
    };
    this.holeDisc = new THREE.Group();
    this.holeSwirl = disc(1.02 / DISC_INNER * DISC_OUTER * 1.6, 1);
    this.holeDisc.add(this.holeSwirl);
    this.holeDisc.rotation.x = Math.PI / 2 - 0.35;
    this.holeLens = disc(1.02 / DISC_INNER * DISC_OUTER, 0.5);
    this.holeRim = new THREE.Mesh(new THREE.RingGeometry(1.0, 1.09, 64), additive('#ffe9c4', 0.9));
    // Light added to a bright day sky washes out to white. A pool of darkness behind the disc,
    // drawn first, gives its colours something to glow against.
    this.holeShade = new THREE.Mesh(new THREE.CircleGeometry(7.5, 48), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec2 vUv; void main() { float d = length(vUv - 0.5) * 2.0; gl_FragColor = vec4(0.02, 0.0, 0.05, smoothstep(1.0, 0.3, d) * 0.88); }',
    }));
    this.holeShade.renderOrder = -1;
    this.holeLight = new THREE.PointLight('#a56bff', 0, 140, 1.3);
    this.hole.add(this.holeShade, this.holeHalo, this.holeCore, this.holeLens, this.holeRim, this.holeDisc, this.holeLight);
    this.hole.visible = false;
    scene.add(this.hole);
    this.singularity = null;     // { stage: 'fly'|'open'|'collapse', ... }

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
    this.meteorMesh.add(this.meteorBody, this.meteorFire, makeFlare('#ffb070', 4.5), this.meteorLight);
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
    this.beamFlare = makeFlare('#ffe9b0', 16);
    this.beamFlare.position.y = 1.2;
    this.beam.add(this.beamMark, this.beamFlare, this.beamLight);
    this.beam.visible = false;
    scene.add(this.beam);
    this.lance = null;           // { point, tick }

    // --- Tornado: a funnel of rings, wider toward the top, each turning at its own speed.
    this.funnel = new THREE.Group();
    for (let i = 0; i < 12; i++) {
      const k = i / 11, radius = 1.2 + k * k * 8.5;
      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(radius * 1.12, radius, 3.4, 20, 1, true),
        new THREE.MeshBasicMaterial({ color: '#8f8578', transparent: true, opacity: 0.34 + 0.2 * (1 - k), depthWrite: false, side: THREE.DoubleSide, fog: false }),
      );
      ring.position.y = 1.7 + i * 3.2;
      ring.userData = { spin: 3 + (1 - k) * 5, sway: i * 0.7 };
      this.funnel.add(ring);
    }
    this.funnel.visible = false;
    scene.add(this.funnel);
    this.tornado = null;         // { position, heading, left }

    // --- Supernova: a star that swells, then a shell of light racing outward.
    this.star = new THREE.Group();
    this.star.add(
      new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshBasicMaterial({ color: '#ffffff', fog: false })),
      new THREE.Mesh(new THREE.SphereGeometry(1.6, 24, 16), additive('#ffe08a', 0.55)),
      new THREE.Mesh(new THREE.SphereGeometry(2.6, 24, 16), additive('#ff8a3c', 0.22)),
    );
    this.starLight = new THREE.PointLight('#fff0c8', 0, 400, 1.2);
    this.starFlare = makeFlare('#fff2d6', 16);
    this.star.add(this.starFlare, this.starLight);
    this.star.visible = false;
    this.shell = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 24), additive('#fff2d0', 0.8));
    this.shell.visible = false;
    scene.add(this.star, this.shell);
    this.nova = null;            // { centre, t, blown }

    // --- Dragon: the generated model, or a plain dart shape until it loads.
    this.dragonBody = new THREE.Group();
    const dart = new THREE.Mesh(new THREE.ConeGeometry(0.25, 1, 5).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#7a1f1f', flatShading: true }));
    this.dragonBody.add(dart);
    new GLTFLoader().load(DRAGON_MODEL, (gltf) => {
      gltf.scene.rotation.y = DRAGON_HEADING;
      gltf.scene.traverse((node) => { if (node.isMesh) node.castShadow = true; });
      this.dragonBody.remove(dart);
      this.dragonBody.add(gltf.scene);
    }, undefined, (error) => console.warn('Dragon model failed to load; using a plain shape.', error));
    this.dragonBody.scale.setScalar(26);
    this.dragonBody.visible = false;
    scene.add(this.dragonBody);
    this.dragon = null;          // { from, to, target, t, breath }

    // --- Quake.
    this.quake = null;           // { centre, radius }
  }

  // --- Singularity -----------------------------------------------------------

  /** Send it from `origin` to wherever the ray along `direction` lands, where it opens. */
  releaseSingularity(power, origin, direction) {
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

  // --- Tornado ---------------------------------------------------------------

  callTornado(origin, direction) {
    const { point } = this.spells.aimPoint(origin, direction, 40);
    // It wanders off away from the caster.
    const away = new THREE.Vector3(point.x - origin.x, 0, point.z - origin.z).normalize();
    this.tornado = { position: point.clone().setY(0), heading: Math.atan2(away.z, away.x), left: 8 };
    this.funnel.visible = true;
    if (!this.sfx.loop('tornado', true, 0.8)) this.sfx.lifting(true);
  }

  // --- Supernova -------------------------------------------------------------

  callSupernova(origin, direction) {
    const { point } = this.spells.aimPoint(origin, direction, 60);
    this.nova = { centre: point.clone().setY(Math.max(point.y, 0) + 26), t: 0, blown: false };
    this.star.visible = true;
    this.sfx.play('supernova', 1);
  }

  // --- Dragon ----------------------------------------------------------------

  callDragon(origin, direction) {
    const { point } = this.spells.aimPoint(origin, direction, 60);
    const target = point.clone().setY(0);
    // It crosses the player's view from one side to the other, over the target.
    const across = new THREE.Vector3(-(target.z - origin.z), 0, target.x - origin.x).normalize();
    if (Math.random() < 0.5) across.negate();
    const height = 20;
    this.dragon = {
      target, t: 0, breath: 0,
      from: target.clone().addScaledVector(across, -150).setY(height + 14),
      to: target.clone().addScaledVector(across, 150).setY(height + 14),
      low: height,
    };
    this.dragonBody.visible = true;
    this.sfx.play('dragon', 1);
  }

  // --- Quake -----------------------------------------------------------------

  callQuake(origin, direction) {
    const { point } = this.spells.aimPoint(origin, direction, 30);
    this.quake = { centre: point.clone().setY(0), radius: 0 };
    if (!this.sfx.play('quake', 1)) this.sfx.boom(0.8, 1);
    this.shake(1.2);
    this.impact('light', this.quake.centre);
  }

  // --- Per frame -------------------------------------------------------------

  /** @param {number} dt real seconds @param {number} gameDt seconds scaled by slow motion and stasis */
  update(dt, gameDt) {
    this.updateSingularity(dt, gameDt);
    this.updateMeteors(gameDt);
    this.updateTornado(gameDt);
    this.updateSupernova(dt, gameDt);
    this.updateDragon(gameDt);
    this.updateQuake(gameDt);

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
      this.beamFlare.scale.setScalar(16 * pulse);
      this.beamFlare.material.rotation = performance.now() * 0.0006;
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
            { life: 0.3 + Math.random() * 0.4, size: 0.12 + Math.random() * 0.14, color: [1, 0.9, 0.55], glow: 1, gravity: 10, sprite: i % 2 ? SPRITE.DOT : SPRITE.SPARKLE });
        }
        this.particles.smoke(at, 1, 0.8);
      }
      this.shake(0.22);
    }
  }

  updateSingularity(dt, gameDt) {
    const s = this.singularity;
    if (!s) return;
    const now = performance.now();
    this.holeSwirl.rotation.z = -now * 0.0024;
    // The lensed copy and the bright rim face the viewer; the copy turns the other way, slower.
    this.holeLens.quaternion.copy(this.camera.quaternion);
    this.holeRim.quaternion.copy(this.camera.quaternion);
    this.holeShade.quaternion.copy(this.camera.quaternion);
    this.holeLens.rotateZ(now * 0.0011);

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
          { life: 0.55 + Math.random() * 0.2, size: 0.14 + Math.random() * 0.2, color: Math.random() < 0.5 ? [0.75, 0.45, 1] : [1, 0.7, 0.35], glow: 1, sprite: i % 2 ? SPRITE.DOT : SPRITE.SPARKLE });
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
          n % 2 ? { life: 0.4 + Math.random() * 0.4, size: 2.2 + Math.random() * 2.4, color: [1, 0.9, 0.78], glow: 0.8, grow: 0.8, sprite: SPRITE.FIRE }
            : { life: 0.9 + Math.random() * 0.8, size: 1.6 + Math.random() * 2, color: [0.2, 0.15, 0.18], grow: 1.4 });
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

  updateTornado(gameDt) {
    const t = this.tornado;
    if (!t) return;
    t.left -= gameDt;
    // A slow, weaving path.
    t.heading += Math.sin(performance.now() * 0.0011) * 0.6 * gameDt;
    t.position.x += Math.cos(t.heading) * 4.5 * gameDt;
    t.position.z += Math.sin(t.heading) * 4.5 * gameDt;
    this.pieces.twister(t.position, 13, gameDt);

    const now = performance.now() * 0.001;
    this.funnel.position.copy(t.position);
    for (const ring of this.funnel.children) {
      ring.rotation.y = now * ring.userData.spin;
      // The funnel leans and snakes as it goes.
      ring.position.x = Math.sin(now * 1.7 + ring.userData.sway) * ring.position.y * 0.07;
      ring.position.z = Math.cos(now * 1.3 + ring.userData.sway) * ring.position.y * 0.07;
    }
    for (let i = 0; i < 7; i++) {
      const a = Math.random() * Math.PI * 2, r = 1 + Math.random() * 9, y = Math.random() * 30;
      this.particles.spawn(t.position.x + Math.cos(a) * r, y, t.position.z + Math.sin(a) * r, -Math.sin(a) * 14, 5 + Math.random() * 5, Math.cos(a) * 14,
        { life: 0.7 + Math.random() * 0.6, size: 0.7 + Math.random() * 1.1, color: [0.5, 0.45, 0.4], grow: 0.8 });
    }
    this.shake(0.3 * this.spells.nearness(t.position, 90));
    if (t.left <= 0) {
      this.tornado = null;
      this.funnel.visible = false;
      this.sfx.loop('tornado', false);
      this.sfx.lifting(false);
    }
  }

  updateSupernova(dt, gameDt) {
    const n = this.nova;
    if (!n) return;
    n.t += gameDt;
    const swell = 1.7;           // seconds the star takes to swell before it blows
    if (!n.blown) {
      const k = Math.min(n.t / swell, 1);
      this.star.position.copy(n.centre);
      this.star.scale.setScalar(0.3 + k * k * 4.2 + Math.sin(performance.now() * 0.05) * 0.12 * k);
      // It lights the town more and more, but only bleaches it at the very end.
      this.starLight.intensity = 120 + k * k * k * 5200;
      this.starFlare.material.rotation = performance.now() * 0.0004;
      // Light falling into it.
      for (let i = 0; i < 5; i++) {
        const dir = new THREE.Vector3().randomDirection(), r = 14 + Math.random() * 16;
        const p = n.centre.clone().addScaledVector(dir, r);
        this.particles.spawn(p.x, Math.max(p.y, 0.2), p.z, -dir.x * r * 1.6, -dir.y * r * 1.6, -dir.z * r * 1.6,
          { life: 0.55, size: 0.2 + Math.random() * 0.25, color: [1, 0.9, 0.6], glow: 1, sprite: SPRITE.SPARKLE });
      }
      this.shake(0.15 + 0.35 * k);
      if (k < 1) return;

      n.blown = true; n.t = 0;
      this.star.visible = false;
      this.starLight.intensity = 0;
      this.shell.visible = true;
      this.shell.position.copy(n.centre);
      const ground = n.centre.clone().setY(0.5);
      this.pieces.blast(ground, 46, 22, { breakRadius: 16, cuts: 2, lift: 0.4, maxBreak: 30 });
      this.particles.fireBurst(n.centre, 2.2);
      this.particles.fireBurst(ground, 1.6);
      this.spells.burst(ground, '#fff0c8', 12000, 1.1, 60, '#ffd27a');
      this.shake(1.6);
      this.flash(1, '#ffffff');
      this.impact('heavy', n.centre);
      return;
    }
    // The shell of light races outward and thins.
    const k = Math.min(n.t / 0.9, 1);
    this.shell.scale.setScalar(2 + k * 70);
    this.shell.material.opacity = 0.8 * (1 - k) * (1 - k);
    if (k >= 1) { this.shell.visible = false; this.nova = null; }
  }

  updateDragon(gameDt) {
    const d = this.dragon;
    if (!d) return;
    d.t += gameDt / 4.4;
    const k = Math.min(d.t, 1);
    const position = d.from.clone().lerp(d.to, k);
    // It swoops: lowest over the target.
    position.y = d.low + 14 * Math.pow(Math.abs(k - 0.5) * 2, 1.6);
    const heading = d.to.clone().sub(d.from).setY(0).normalize();
    this.dragonBody.position.copy(position);
    this.dragonBody.rotation.set(0, Math.atan2(heading.x, heading.z), Math.sin(performance.now() * 0.004) * 0.12);

    // Fire, all along the pass over the target.
    d.breath -= gameDt;
    if (Math.abs(k - 0.5) < 0.19 && d.breath <= 0) {
      d.breath = 0.11;
      const mouth = position.clone().addScaledVector(heading, 10).setY(position.y - 2);
      // Aim a little ahead of itself, scattered across the path.
      const side = new THREE.Vector3(-heading.z, 0, heading.x);
      const at = position.clone().addScaledVector(heading, 16 + Math.random() * 8).addScaledVector(side, (Math.random() - 0.5) * 12).setY(0);
      this.spells.launch(0.45 + Math.random() * 0.3, mouth, at.sub(mouth).normalize());
    }
    if (k >= 1) { this.dragon = null; this.dragonBody.visible = false; }
  }

  updateQuake(gameDt) {
    const q = this.quake;
    if (!q) return;
    const before = q.radius;
    q.radius += 38 * gameDt;
    this.pieces.shockRing(q.centre, before, q.radius, 8.5);
    // Dust thrown up along the front.
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * Math.PI * 2;
      const x = q.centre.x + Math.cos(a) * q.radius, z = q.centre.z + Math.sin(a) * q.radius;
      this.particles.spawn(x, 0.2, z, Math.cos(a) * 5, 2 + Math.random() * 5, Math.sin(a) * 5,
        { life: 0.9 + Math.random() * 0.8, size: 1 + Math.random() * 1.6, color: [0.5, 0.4, 0.33], grow: 1.4 });
    }
    this.shake(0.9 * this.spells.nearness(q.centre, 140));
    if (before < 2) this.spells.burst(q.centre.clone().setY(0.3), '#ffd9a0', 1500, 1.5, 58, '#d9b98a');
    if (q.radius >= 58) this.quake = null;
  }

  /** True while a spell here is drawing something that casts or changes shadows. */
  get busy() {
    return Boolean(this.singularity || this.meteors.length || this.strikes.length || this.rapture || this.lance || this.tornado || this.nova || this.dragon || this.quake);
  }

  /** Stop everything in progress (used when the world is rebuilt). */
  clear() {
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
    if (this.tornado) { this.sfx.loop('tornado', false); this.sfx.lifting(false); }
    this.tornado = null;
    this.funnel.visible = false;
    this.nova = null;
    this.star.visible = this.shell.visible = false;
    this.starLight.intensity = 0;
    this.dragon = null;
    this.dragonBody.visible = false;
    this.quake = null;
  }
}
