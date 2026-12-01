// Stone pieces: each one is a convex mesh with a physics body.
// Standing monuments are made of fixed pieces. Spells act on them here:
// a cut splits pieces along a plane, a blast breaks and throws them, and a
// lift field carries loose ones. Whatever loses its support becomes a loose,
// falling body.
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { slice, straddles, volume, centroid, uniquePoints } from './geom.js';
import { monumentParts, PALETTE } from './world.js';

// Surface textures by material kind: [file, tiles per metre]. 'plain' parts (freshly cut faces) are untextured.
const TEXTURES = {
  stone: ['stone', 0.22], plaster: ['plaster', 0.2], wood: ['wood', 0.45], roof: ['roof', 0.3],
  leaf: ['leaf', 0.3], thatch: ['thatch', 0.3], cloth: ['cloth', 0.9],
};

/**
 * A material for stone pieces: flat colour from the vertices, with a tiling
 * texture projected onto each face from the nearest axis ("triplanar"), in the
 * piece's own space so the pattern stays put on a piece as it tumbles. The
 * texture only adds detail: it is divided by its own average colour, so the
 * vertex colour still decides what colour the part is.
 */
function texturedMaterial(file, scale) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9 });
  const uniforms = { detailMap: { value: null }, detailScale: { value: scale }, detailAverage: { value: new THREE.Color(0.5, 0.5, 0.5) } };
  new THREE.TextureLoader().load(new URL(`../assets/tex/${file}.jpg`, import.meta.url).href, (texture) => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.MirroredRepeatWrapping;
    texture.anisotropy = 4;
    // Average colour, measured from a tiny copy of the image.
    const probe = document.createElement('canvas');
    probe.width = probe.height = 8;
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(texture.image, 0, 0, 8, 8);
    const px = ctx.getImageData(0, 0, 8, 8).data, sum = new THREE.Color(0, 0, 0), c = new THREE.Color();
    for (let i = 0; i < px.length; i += 4) sum.add(c.setRGB(px[i] / 255, px[i + 1] / 255, px[i + 2] / 255, THREE.SRGBColorSpace));
    uniforms.detailAverage.value.copy(sum.multiplyScalar(4 / px.length));
    uniforms.detailMap.value = texture;
    material.needsUpdate = true;
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLocalPosition;\nvarying vec3 vLocalNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLocalPosition = position;\nvLocalNormal = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D detailMap; uniform float detailScale; uniform vec3 detailAverage;
        varying vec3 vLocalPosition; varying vec3 vLocalNormal;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 weight = pow(abs(normalize(vLocalNormal)), vec3(8.0));
        weight /= weight.x + weight.y + weight.z;
        vec3 p = vLocalPosition * detailScale;
        vec3 detail = texture2D(detailMap, p.zy).rgb * weight.x + texture2D(detailMap, p.xz).rgb * weight.y + texture2D(detailMap, p.xy).rgb * weight.z;
        diffuseColor.rgb *= detail / detailAverage;`);
  };
  // Until the texture arrives the shader would sample nothing (black): keep one build per state.
  material.customProgramCacheKey = () => file + (uniforms.detailMap.value ? '-textured' : '-plain');
  const compile = material.onBeforeCompile;
  material.onBeforeCompile = (shader) => { if (uniforms.detailMap.value) compile(shader); };
  return material;
}

const STEP = 1 / 60;
const MAX_RANGE = 140;          // metres a cut reaches
const MAX_LOOSE = 260;          // loose pieces kept before the smallest are cleared
const RISE_TIME = 0.9;          // seconds for a monument part to grow back
const GLOW_TIME = 1.8;          // seconds a fresh cut face stays hot

const MIN_FRACTURE_VOLUME = 0.12;   // pieces smaller than this are thrown, not broken further

const tmpV = new THREE.Vector3(), tmpQ = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

export class Pieces {
  static async create(scene) {
    await RAPIER.init();
    return new Pieces(scene);
  }

  constructor(scene) {
    this.scene = scene;
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = STEP;
    this.accumulator = 0;
    this.list = [];
    this.glows = [];
    this.impacts = [];           // filled each update: { x, y, z, strength }
    this.byCollider = new Map(); // physics collider handle -> piece, for ray casts
    this.held = new Set();       // loose pieces carried by the lift field
    this.pulled = new Set();     // loose pieces caught by a singularity
    this.floating = new Set();   // loose pieces falling upward in a rapture
    this.materials = { plain: new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.92 }) };
    for (const [kind, [file, scale]] of Object.entries(TEXTURES)) this.materials[kind] = texturedMaterial(file, scale);
    this.freed = 0;              // how many standing pieces have been knocked loose, ever

    const ground = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -1, 0));
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(900, 1, 900).setFriction(0.9), ground);

    this.rebuild(false);
  }

  get looseCount() { return this.list.reduce((n, p) => n + (p.fixed ? 0 : 1), 0); }

  /** Remove everything and raise the monuments again. */
  rebuild(animate = true) {
    this.liftEnd();
    this.vortexEnd();
    this.raptureEnd();
    for (const piece of this.list.slice()) this.remove(piece);
    for (const glow of this.glows) glow.material.dispose();
    this.glows.length = 0;
    for (const part of monumentParts()) {
      const quat = new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, part.rotY);
      const piece = this.add(part.solid, new THREE.Vector3(...part.pos), quat, { fixed: true, building: part.building });
      if (animate) {
        piece.rise = -part.pos[1] * 0.05;   // lower parts start first
        piece.mesh.scale.setScalar(0.001);
      }
    }
  }

  add(solid, position, quaternion, { fixed, building = null, linvel = null, angvel = null }) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(solid.pos, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(solid.col, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, this.materials[solid.kind] || this.materials.plain);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.position.copy(position);
    mesh.quaternion.copy(quaternion);
    this.scene.add(mesh);

    const desc = (fixed ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic())
      .setTranslation(position.x, position.y, position.z)
      .setRotation({ x: quaternion.x, y: quaternion.y, z: quaternion.z, w: quaternion.w });
    const body = this.world.createRigidBody(desc);
    const vol = volume(solid.pos);
    let collider = RAPIER.ColliderDesc.convexHull(uniquePoints(solid.pos));
    if (!collider) {
      // Hull construction can fail on a near-flat sliver: fall back to a ball of the same volume.
      const c = centroid(solid.pos);
      collider = RAPIER.ColliderDesc.ball(Math.cbrt((3 * Math.max(vol, 1e-4)) / (4 * Math.PI))).setTranslation(c[0], c[1], c[2]);
    }
    const handle = this.world.createCollider(collider.setFriction(0.35).setRestitution(0.04).setDensity(2), body).handle;
    if (linvel) body.setLinvel(linvel, true);
    if (angvel) body.setAngvel(angvel, true);

    const piece = { mesh, body, handle, solid, building, fixed, volume: vol, rise: null, lastVy: 0, age: 0, fade: null, liftOffset: null };
    this.list.push(piece);
    this.byCollider.set(handle, piece);
    return piece;
  }

  remove(piece) {
    const i = this.list.indexOf(piece);
    if (i >= 0) this.list.splice(i, 1);
    this.byCollider.delete(piece.handle);
    this.held.delete(piece);
    this.pulled.delete(piece);
    this.floating.delete(piece);
    this.glows = this.glows.filter(g => {
      if (g.parent !== piece.mesh) return true;
      g.material.dispose(); g.geometry.dispose();
      return false;
    });
    this.scene.remove(piece.mesh);
    piece.mesh.geometry.dispose();
    this.world.removeRigidBody(piece.body);
  }

  release(piece, linvel, spin) {
    this.freed++;
    piece.fixed = false;
    piece.building = null;
    piece.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    piece.body.setLinvel(linvel, true);
    piece.body.setAngvel(spin, true);
  }

  /**
   * Cut along the plane through the eye and the two view directions.
   * @param {THREE.Vector3} eye camera position
   * @param {THREE.Vector3} dirA direction through the start of the drawn line
   * @param {THREE.Vector3} dirB direction through the end of the drawn line
   * @returns {THREE.Vector3[]} world positions where stone was cut (empty on a miss)
   */
  cut(eye, dirA, dirB) {
    const normal = new THREE.Vector3().crossVectors(dirA, dirB);
    if (normal.lengthSq() < 1e-8) return [];
    normal.normalize();
    if (normal.y < 0) normal.negate();
    const offset = normal.dot(eye);
    const mid = dirA.clone().add(dirB).normalize();
    const halfAngle = Math.acos(THREE.MathUtils.clamp(dirA.dot(dirB), -1, 1)) / 2;

    // Which pieces does the drawn segment actually pass over?
    const hitBuildings = new Set(), hitLoose = [];
    for (const piece of this.list) {
      if (piece.rise !== null || piece.fade !== null) continue;
      const sphere = piece.mesh.geometry.boundingSphere;
      const rel = tmpV.copy(sphere.center).applyQuaternion(piece.mesh.quaternion).add(piece.mesh.position).sub(eye);
      const side = normal.dot(rel);
      if (Math.abs(side) > sphere.radius) continue;
      rel.addScaledVector(normal, -side);
      const dist = rel.length();
      if (dist > MAX_RANGE || dist < 1e-3) continue;
      const angle = Math.acos(THREE.MathUtils.clamp(rel.dot(mid) / dist, -1, 1));
      if (angle > halfAngle + Math.asin(Math.min(1, sphere.radius / dist)) * 0.5) continue;
      const local = this.localPlane(piece, normal, offset);
      if (!straddles(piece.solid.pos, local.x, local.y, local.z, local.d, 0.02)) continue;
      if (piece.fixed) hitBuildings.add(piece.building); else hitLoose.push(piece);
    }

    const cuts = [];
    // Sideways direction of the stroke, used to sweep the top off a level cut.
    const sweep = dirB.clone().sub(dirA).setY(0);
    if (sweep.lengthSq() > 1e-8) sweep.normalize();
    // Downhill direction within the cut plane.
    const slope = new THREE.Vector3(0, -1, 0).addScaledVector(normal, normal.y);
    const steep = slope.length();
    if (steep > 1e-4) slope.divideScalar(steep);

    for (const building of hitBuildings) {
      const members = this.list.filter(p => p.fixed && p.building === building && p.rise === null);
      const results = members.map(piece => {
        const local = this.localPlane(piece, normal, offset);
        const split = slice(piece.solid, local.x, local.y, local.z, local.d, PALETTE.core);
        if (split) return { piece, split, above: volume(split.above.pos), below: volume(split.below.pos) };
        const c = centroid(piece.solid.pos);
        const isAbove = local.x * c[0] + local.y * c[1] + local.z * c[2] - local.d > 0;
        return { piece, split: null, above: isAbove ? piece.volume : 0, below: isAbove ? 0 : piece.volume };
      });
      const volAbove = results.reduce((s, r) => s + r.above, 0);
      const volBelow = results.reduce((s, r) => s + r.below, 0);
      // Normally the part above the cut comes loose. For a near-vertical cut
      // neither side is "above", so the smaller side is the one that falls away.
      const releaseAbove = normal.y > 0.2 || volAbove <= volBelow;
      const away = normal.clone().multiplyScalar(releaseAbove ? 1 : -1).setY(0);
      if (away.lengthSq() > 1e-8) away.normalize();
      const level = normal.y * normal.y;
      const push = new THREE.Vector3()
        .addScaledVector(sweep, 4.2 * level)
        .addScaledVector(slope, 3.2 * steep * normal.y)
        .addScaledVector(away, 2.6 * (1 - normal.y) * (1 - normal.y));
      push.y += 0.25;
      const spin = new THREE.Vector3().crossVectors(THREE.Object3D.DEFAULT_UP, away).multiplyScalar(0.5 * (1 - level));

      for (const r of results) {
        const { piece, split } = r;
        if (!split) {
          const loose = releaseAbove ? r.above > 0 : r.below > 0;
          if (loose) this.release(piece, push, spin);
          continue;
        }
        const pos = piece.mesh.position.clone(), quat = piece.mesh.quaternion.clone();
        this.remove(piece);
        const kept = this.add(releaseAbove ? split.below : split.above, pos, quat, { fixed: true, building });
        const freed = this.add(releaseAbove ? split.above : split.below, pos, quat, { fixed: false, linvel: push, angvel: spin });
        this.freed++;
        this.addGlow(kept, releaseAbove ? split.capBelow : split.capAbove);
        this.addGlow(freed, releaseAbove ? split.capAbove : split.capBelow);
        cuts.push(this.capCentre(split.capBelow, pos, quat));
      }
    }

    for (const piece of hitLoose) {
      const local = this.localPlane(piece, normal, offset);
      const split = slice(piece.solid, local.x, local.y, local.z, local.d, PALETTE.core);
      if (!split) continue;
      const pos = piece.mesh.position.clone(), quat = piece.mesh.quaternion.clone();
      const v = piece.body.linvel(), w = piece.body.angvel();
      this.remove(piece);
      for (const [half, cap, sign] of [[split.above, split.capAbove, 1], [split.below, split.capBelow, -1]]) {
        const linvel = { x: v.x + normal.x * sign * 0.9, y: v.y + normal.y * sign * 0.9 + 0.4, z: v.z + normal.z * sign * 0.9 };
        this.addGlow(this.add(half, pos, quat, { fixed: false, linvel, angvel: w }), cap);
      }
      cuts.push(this.capCentre(split.capBelow, pos, quat));
    }

    this.trim();
    return cuts;
  }

  /** The world plane expressed in a piece's local frame. */
  localPlane(piece, normal, offset) {
    const n = tmpV.copy(normal).applyQuaternion(tmpQ.copy(piece.mesh.quaternion).invert());
    return { x: n.x, y: n.y, z: n.z, d: offset - normal.dot(piece.mesh.position) };
  }

  capCentre(cap, pos, quat) {
    // Cap triangles all start at the polygon centre.
    return new THREE.Vector3(cap[0], cap[1], cap[2]).applyQuaternion(quat).add(pos);
  }

  /** Overlay that makes a freshly cut face glow, then cool. */
  addGlow(piece, cap) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(cap, 3));
    const material = new THREE.MeshBasicMaterial({
      color: '#d9731f', transparent: true, opacity: 1, blending: THREE.AdditiveBlending,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: false,
    });
    const glow = new THREE.Mesh(geometry, material);
    glow.userData.life = GLOW_TIME;
    piece.mesh.add(glow);
    this.glows.push(glow);
  }

  /** World position of a piece's centre. */
  centreOf(piece, target = new THREE.Vector3()) {
    return target.copy(piece.mesh.geometry.boundingSphere.center).applyQuaternion(piece.mesh.quaternion).add(piece.mesh.position);
  }

  /**
   * First thing a ray hits: stone or the ground.
   * @returns {{ point: THREE.Vector3, distance: number, piece: object|null } | null} piece is null for the ground
   */
  raycast(origin, direction, maxDistance = 200) {
    const hit = this.world.castRay(new RAPIER.Ray(origin, direction), maxDistance, true, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS);
    if (!hit) return null;
    return {
      point: new THREE.Vector3().copy(origin).addScaledVector(direction, hit.timeOfImpact),
      distance: hit.timeOfImpact,
      piece: this.byCollider.get(hit.collider.handle) || null,
    };
  }

  /**
   * Turn loose every standing piece of a monument at or above a height.
   * Releasing more than strictly needed is safe: a loose piece that is still
   * supported simply stays where it is.
   */
  releaseAbove(building, height) {
    const freed = [];
    for (const piece of this.list) {
      if (!piece.fixed || piece.building !== building || piece.rise !== null) continue;
      if (this.centreOf(piece, tmpV).y < height) continue;
      this.release(piece, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
      freed.push(piece);
    }
    return freed;
  }

  /** Free a piece and everything resting above it in the same monument. */
  loosen(piece) {
    if (piece.fixed) this.releaseAbove(piece.building, this.centreOf(piece, tmpV).y - 0.05);
  }

  /**
   * Break a loose piece into chunks with random planes through a point near `origin`.
   * @returns {object[]} the resulting pieces (just the original when it is too small to break)
   */
  fracture(piece, origin, cuts) {
    let chunks = [piece];
    for (let i = 0; i < cuts; i++) {
      const next = [];
      for (const chunk of chunks) {
        if (chunk.volume < MIN_FRACTURE_VOLUME) { next.push(chunk); continue; }
        // Aim each plane between the chunk's middle and the impact, so it always passes through stone.
        const through = this.centreOf(chunk).lerp(origin, 0.25 * Math.random());
        const normal = new THREE.Vector3().randomDirection();
        const local = this.localPlane(chunk, normal, normal.dot(through));
        const split = slice(chunk.solid, local.x, local.y, local.z, local.d, PALETTE.core);
        if (!split) { next.push(chunk); continue; }
        const pos = chunk.mesh.position.clone(), quat = chunk.mesh.quaternion.clone();
        const v = chunk.body.linvel(), w = chunk.body.angvel();
        this.remove(chunk);
        next.push(this.add(split.above, pos, quat, { fixed: false, linvel: v, angvel: w }));
        next.push(this.add(split.below, pos, quat, { fixed: false, linvel: v, angvel: w }));
      }
      chunks = next;
    }
    return chunks;
  }

  /**
   * An explosion: frees what it reaches, breaks stone near the centre, and throws everything outward.
   * @param {THREE.Vector3} centre
   * @param {number} radius metres within which standing stone comes loose
   * @param {number} speed outward speed given at the centre, metres per second
   * @param {object} [options]
   * @param {number} [options.breakRadius] metres within which pieces are broken up (default half the radius)
   * @param {number} [options.cuts] breaking planes per piece
   * @param {number} [options.lift] upward bias of the throw, 0..1
   * @param {number} [options.maxBreak] most pieces broken up by one blast
   * @returns {number} how many pieces were affected
   */
  blast(centre, radius, speed, { breakRadius = radius * 0.5, cuts = 2, lift = 0.45, maxBreak = 12 } = {}) {
    const reach = (piece) => this.centreOf(piece, tmpV).distanceTo(centre) - piece.mesh.geometry.boundingSphere.radius;

    // Free standing stone inside the blast, lowest affected piece first per monument.
    const lowest = new Map();
    for (const piece of this.list) {
      if (!piece.fixed || piece.rise !== null || reach(piece) > radius * 0.6) continue;
      const y = this.centreOf(piece, tmpV).y;
      if (!lowest.has(piece.building) || y < lowest.get(piece.building)) lowest.set(piece.building, y);
    }
    for (const [building, y] of lowest) this.releaseAbove(building, y - 0.05);

    // Break up the pieces nearest the centre, biggest first, within a budget.
    const toBreak = this.list
      .filter(p => !p.fixed && p.fade === null && p.volume >= MIN_FRACTURE_VOLUME && reach(p) < breakRadius)
      .sort((a, b) => b.volume - a.volume)
      .slice(0, maxBreak);
    for (const piece of toBreak) this.fracture(piece, centre, cuts);

    // Throw everything loose within reach. Small chunks fly further than big blocks.
    let affected = 0;
    const throwRadius = radius * 1.6;
    for (const piece of this.list) {
      if (piece.fixed || piece.fade !== null) continue;
      const c = this.centreOf(piece), distance = c.distanceTo(centre);
      const falloff = 1 - Math.max(distance - piece.mesh.geometry.boundingSphere.radius, 0) / throwRadius;
      if (falloff <= 0) continue;
      const dir = c.sub(centre);
      if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
      dir.normalize().lerp(UP, lift).normalize();
      const push = speed * falloff * Math.min(1.5, 1.3 / (0.5 + Math.cbrt(piece.volume) * 0.5));
      const v = piece.body.linvel();
      piece.body.setLinvel({ x: v.x + dir.x * push, y: v.y + dir.y * push, z: v.z + dir.z * push }, true);
      const spin = 2.5 * falloff;
      piece.body.setAngvel({ x: (Math.random() - 0.5) * spin, y: (Math.random() - 0.5) * spin, z: (Math.random() - 0.5) * spin }, true);
      affected++;
    }
    this.trim();
    return affected;
  }

  /**
   * Carry loose pieces: everything within `radius` of `centre` floats there, and
   * stays held as the centre moves. Call every frame while the spell is held.
   */
  liftUpdate(centre, radius) {
    for (const piece of this.list) {
      if (piece.fixed || piece.fade !== null) continue;
      const c = this.centreOf(piece, tmpV);
      if (!this.held.has(piece)) {
        if (c.distanceTo(centre) > radius) continue;
        this.held.add(piece);
        piece.body.setGravityScale(0, true);
        // Keep the pile's rough shape instead of crushing everything into one point.
        piece.liftOffset = c.clone().sub(centre).clampLength(0, radius * 0.5);
      }
      // Steer toward its place in the field, with a slow swirl around the middle.
      const target = centre.clone().add(piece.liftOffset.applyAxisAngle(UP, 0.006));
      const want = target.sub(c).multiplyScalar(2.6).clampLength(0, 16);
      const v = piece.body.linvel();
      piece.body.setLinvel({ x: v.x + (want.x - v.x) * 0.14, y: v.y + (want.y - v.y) * 0.14, z: v.z + (want.z - v.z) * 0.14 }, true);
      const w = piece.body.angvel();
      piece.body.setAngvel({ x: w.x * 0.96, y: w.y * 0.96 + 0.01, z: w.z * 0.96 }, true);
    }
  }

  /** Let go of everything the lift field holds. Pieces keep the speed they had. */
  liftEnd() {
    for (const piece of this.held) piece.body.setGravityScale(1, true);
    this.held.clear();
  }

  /**
   * A singularity: tears loose everything within `radius`, drags it inward in
   * a spiral, and swallows what reaches the middle. Call every frame it is open.
   * @param {number} strength inward pull at the centre, metres per second squared
   * @returns {number} how many pieces were swallowed this call
   */
  vortex(centre, radius, strength, dt) {
    if (dt <= 0) return 0;
    let swallowed = 0;
    for (const piece of this.list.slice()) {
      if (piece.rise !== null || piece.fade !== null) continue;
      const c = this.centreOf(piece), distance = c.distanceTo(centre);
      if (distance > radius) continue;
      if (piece.fixed) this.releaseAbove(piece.building, c.y - 0.05);
      if (piece.fixed) continue;
      if (distance < 2) {
        piece.fade = 0.22;             // shrinks away to nothing
        swallowed++;
        continue;
      }
      if (!this.pulled.has(piece)) {
        this.pulled.add(piece);
        piece.body.setGravityScale(0.15, true);
      }
      const inward = centre.clone().sub(c).divideScalar(distance);
      const swirl = new THREE.Vector3().crossVectors(UP, inward);
      const pull = strength * (0.3 + 0.7 * (1 - distance / radius));
      const v = piece.body.linvel(), damp = Math.exp(-dt * 0.9);
      piece.body.setLinvel({
        x: v.x * damp + (inward.x * pull + swirl.x * pull * 0.55) * dt,
        y: v.y * damp + (inward.y * pull + swirl.y * pull * 0.55) * dt,
        z: v.z * damp + (inward.z * pull + swirl.z * pull * 0.55) * dt,
      }, true);
    }
    return swallowed;
  }

  /** Close the singularity: what it was dragging falls normally again. */
  vortexEnd() {
    for (const piece of this.pulled) piece.body.setGravityScale(1, true);
    this.pulled.clear();
  }

  /**
   * Rapture: every monument with stone inside the radius comes apart and falls
   * upward, along with any rubble there, until raptureEnd.
   */
  raptureStart(centre, radius) {
    const flat = (piece) => { const c = this.centreOf(piece, tmpV); return Math.hypot(c.x - centre.x, c.z - centre.z); };
    const buildings = new Set();
    for (const piece of this.list) if (piece.fixed && piece.rise === null && flat(piece) < radius) buildings.add(piece.building);
    for (const building of buildings) this.releaseAbove(building, -Infinity);
    for (const piece of this.list) {
      if (piece.fixed || piece.fade !== null || flat(piece) > radius) continue;
      this.floating.add(piece);
      piece.body.setGravityScale(-0.3, true);
      const v = piece.body.linvel();
      piece.body.setLinvel({ x: v.x, y: v.y + 0.8 + Math.random() * 1.6, z: v.z }, true);
      piece.body.setAngvel({ x: (Math.random() - 0.5) * 0.5, y: (Math.random() - 0.5) * 0.5, z: (Math.random() - 0.5) * 0.5 }, true);
    }
    return this.floating.size;
  }

  /** Gravity returns: everything that was rising falls. */
  raptureEnd() {
    for (const piece of this.floating) piece.body.setGravityScale(1, true);
    this.floating.clear();
  }

  /**
   * A tornado: tears loose what stands in its core and whirls everything
   * within `radius` around the vertical line through `centre`, up and outward.
   * Call every frame it is turning.
   */
  twister(centre, radius, dt) {
    if (dt <= 0) return;
    for (const piece of this.list) {
      if (piece.rise !== null || piece.fade !== null) continue;
      const c = this.centreOf(piece);
      const dx = c.x - centre.x, dz = c.z - centre.z, flat = Math.hypot(dx, dz);
      if (flat > radius || c.y > 60) continue;
      if (piece.fixed) {
        if (flat < radius * 0.45) this.releaseAbove(piece.building, c.y - 0.05);
        if (piece.fixed) continue;
      }
      // Round the axis, inward low down and outward higher up, and always upward.
      const nx = flat > 0.01 ? dx / flat : 1, nz = flat > 0.01 ? dz / flat : 0;
      const grip = 1 - flat / radius, spin = 17 * (0.35 + grip), lift = 9 * (0.4 + grip);
      const drift = c.y < 14 ? -5 : 4;
      const want = { x: -nz * spin + nx * drift, y: c.y < 34 ? lift : -2, z: nx * spin + nz * drift };
      const v = piece.body.linvel(), k = Math.min(1, dt * 3.2);
      piece.body.setLinvel({ x: v.x + (want.x - v.x) * k, y: v.y + (want.y - v.y) * k, z: v.z + (want.z - v.z) * k }, true);
    }
  }

  /**
   * An expanding shock front: everything between `inner` and `outer` metres
   * from `centre` is shaken loose and thrown up and outward.
   * @returns {number} how many pieces it threw
   */
  shockRing(centre, inner, outer, kick) {
    const hit = new Set();
    for (const piece of this.list) {
      if (!piece.fixed || piece.rise !== null) continue;
      const c = this.centreOf(piece, tmpV), flat = Math.hypot(c.x - centre.x, c.z - centre.z);
      if (flat >= inner && flat < outer) hit.add(piece.building);
    }
    for (const building of hit) this.releaseAbove(building, -Infinity);
    let thrown = 0;
    for (const piece of this.list) {
      if (piece.fixed || piece.fade !== null) continue;
      const c = this.centreOf(piece, tmpV), dx = c.x - centre.x, dz = c.z - centre.z, flat = Math.hypot(dx, dz);
      if (flat < inner || flat >= outer || c.y > 30) continue;
      const v = piece.body.linvel(), out = kick * 0.35 / Math.max(flat, 1);
      piece.body.setLinvel({ x: v.x + dx * out, y: Math.max(v.y, 0) + kick * (0.6 + Math.random() * 0.6), z: v.z + dz * out }, true);
      piece.body.setAngvel({ x: (Math.random() - 0.5) * 3, y: (Math.random() - 0.5) * 3, z: (Math.random() - 0.5) * 3 }, true);
      thrown++;
    }
    return thrown;
  }

  /** Keep the loose piece count bounded by fading out the smallest ones. */
  trim() {
    const loose = this.list.filter(p => !p.fixed && p.fade === null);
    if (loose.length <= MAX_LOOSE) return;
    loose.sort((a, b) => a.volume - b.volume);
    for (let i = 0; i < loose.length - MAX_LOOSE; i++) loose[i].fade = 0.6;
  }

  update(dt, timeScale) {
    this.impacts.length = 0;
    this.moving = false;         // set below when any piece changed place or size this frame
    this.accumulator = Math.min(this.accumulator + dt * timeScale, STEP * 4);
    while (this.accumulator >= STEP) {
      this.world.step();
      this.accumulator -= STEP;
    }

    for (const piece of this.list.slice()) {
      if (piece.rise !== null || piece.fade !== null) this.moving = true;
      if (piece.rise !== null) {
        piece.rise += dt / RISE_TIME;
        const t = THREE.MathUtils.clamp(piece.rise, 0, 1);
        // Grow from nothing with a slight overshoot.
        const eased = 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);
        piece.mesh.scale.setScalar(Math.max(eased, 0.001));
        if (t >= 1) { piece.rise = null; piece.mesh.scale.setScalar(1); }
      }
      if (piece.fade !== null) {
        piece.fade -= dt;
        piece.mesh.scale.setScalar(Math.max(piece.fade / 0.6, 0.001));
        if (piece.fade <= 0) { this.remove(piece); continue; }
      }
      if (piece.fixed) continue;

      if (!piece.body.isSleeping()) this.moving = true;
      const t = piece.body.translation();
      if (t.y < -30) { this.remove(piece); continue; }
      piece.mesh.position.set(t.x, t.y, t.z);
      const r = piece.body.rotation();
      piece.mesh.quaternion.set(r.x, r.y, r.z, r.w);

      // A sharp loss of downward speed means the piece just landed on something.
      const vy = piece.body.linvel().y;
      const stopped = vy - piece.lastVy;
      if (piece.lastVy < -2.5 && stopped > 2 && timeScale > 0) {
        this.impacts.push({ x: t.x, y: Math.max(t.y - 0.3, 0.05), z: t.z, strength: Math.min(1, stopped / 12) * Math.min(1, Math.cbrt(piece.volume) / 1.5) });
      }
      piece.lastVy = vy;
      piece.age += dt;
    }

    for (let i = this.glows.length - 1; i >= 0; i--) {
      const glow = this.glows[i];
      glow.userData.life -= dt;
      const k = Math.max(glow.userData.life / GLOW_TIME, 0);
      glow.material.opacity = k * k;
      if (k <= 0) {
        glow.removeFromParent();
        glow.geometry.dispose(); glow.material.dispose();
        this.glows.splice(i, 1);
      }
    }
  }
}
