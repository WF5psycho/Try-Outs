// The scenery (sky, ground, light, props) and the blueprint for the monuments
// that can be cut. Monuments are described as lists of convex parts; the
// pieces module turns those into meshes and physics bodies.
import * as THREE from 'three';
import { box, prism, extrude } from './geom.js';

const rgb = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };

export const PALETTE = {
  sand: rgb('#e6c9a8'),
  sandDark: rgb('#c9a27f'),
  basalt: rgb('#5b4f6e'),
  teal: rgb('#2ec4b6'),
  gold: rgb('#f2b85c'),
  core: rgb('#fff1dc'),   // freshly cut stone
};

// The light comes from behind the player's left shoulder so the faces they look at are lit.
export const SUN_DIR = new THREE.Vector3(-0.72, 0.4, 0.5).normalize();
// A pale moon hangs over the horizon ahead; it is scenery, not the light source.
const MOON_DIR = new THREE.Vector3(-0.5, 0.3, -0.8).normalize();
const HORIZON = new THREE.Color('#f59a73');

// --- Monuments -------------------------------------------------------------

const GAP = 0.004; // keeps stacked parts from starting out interpenetrating

class Blueprint {
  constructor(building, x, z, rotY = 0) {
    this.building = building; this.x = x; this.z = z; this.rotY = rotY;
    this.parts = [];
  }
  /** Place a part with its centre at local (lx, cy, lz), turned by ry about Y. */
  add(solid, lx, cy, lz, ry = 0) {
    const c = Math.cos(this.rotY), s = Math.sin(this.rotY);
    this.parts.push({
      building: this.building,
      solid,
      pos: [this.x + lx * c + lz * s, cy, this.z - lx * s + lz * c],
      rotY: this.rotY + ry,
    });
    return this;
  }
  /** Stack parts upward from y. Each item is [solid, height, ry]. Returns the top y. */
  stack(lx, lz, y, items) {
    for (const [solid, h, ry = 0] of items) {
      this.add(solid, lx, y + h / 2, lz, ry);
      y += h + GAP;
    }
    return y;
  }
}

const Q = Math.PI / 4;
const P = PALETTE;

// Each builder returns the parts of one monument. `id` must be unique: spells
// treat all parts sharing an id as one structure.

function spire(id, x, z, rot, k = 1) {
  const b = new Blueprint(id, x, z, rot);
  b.stack(0, 0, 0, [
    [box(5.4 * k, 0.9, 5.4 * k, P.basalt), 0.9],
    [box(4.3 * k, 0.7, 4.3 * k, P.sandDark), 0.7],
    [box(3.3 * k, 3.6 * k, 3.3 * k, P.sand, 0.88), 3.6 * k],
    [box(3.1 * k, 0.36, 3.1 * k, P.teal), 0.36],
    [box(2.75 * k, 3.4 * k, 2.75 * k, P.sand, 0.86), 3.4 * k],
    [box(2.55 * k, 0.32, 2.55 * k, P.teal), 0.32],
    [box(2.25 * k, 3.2 * k, 2.25 * k, P.sand, 0.84), 3.2 * k],
    [box(2.05 * k, 0.28, 2.05 * k, P.teal), 0.28],
    [box(1.78 * k, 2.8 * k, 1.78 * k, P.sand, 0.8), 2.8 * k],
    [prism(4, 1.22 * k, 0, 2.3 * k, P.gold, Q), 2.3 * k],
  ]);
  return b.parts;
}

function gate(id, x, z, rot) {
  const b = new Blueprint(id, x, z, rot);
  let top = 0;
  for (const lx of [-3.4, 3.4]) {
    top = b.stack(lx, 0, 0, [
      [box(2.3, 0.6, 2.3, P.basalt), 0.6],
      [box(1.75, 6.0, 1.75, P.sand, 0.92), 6.0],
      [box(2.15, 0.5, 2.15, P.teal), 0.5],
    ]);
  }
  top = b.stack(0, 0, top, [
    [box(9.6, 1.5, 2.3, P.sand), 1.5],
    [box(6.2, 0.9, 1.9, P.sandDark, 0.82, 0.9), 0.9],
  ]);
  b.add(extrude([[-2.1, -0.8], [2.1, -0.8], [0, 0.8]], 1.4, P.gold), 0, top + 0.8, 0);
  return b.parts;
}

function colonnade(id, x, z, rot) {
  const b = new Blueprint(id, x, z, rot);
  const top = b.stack(0, 0, 0, [
    [box(17, 0.7, 7, P.basalt), 0.7],
    [box(15.6, 0.6, 5.6, P.sandDark), 0.6],
  ]);
  let beamY = top;
  for (const lx of [-6, -3, 0, 3, 6]) {
    beamY = b.stack(lx, 0, top, [
      [prism(8, 0.86, 0.86, 0.4, P.sandDark), 0.4],
      [prism(10, 0.64, 0.53, 5.6, P.sand), 5.6],
      [box(1.5, 0.45, 1.5, P.teal), 0.45],
    ]);
  }
  beamY = b.stack(0, 0, beamY, [[box(14.2, 1.1, 2.0, P.sand), 1.1]]);
  b.add(extrude([[-7.3, -1.3], [7.3, -1.3], [0, 1.3]], 2.0, P.sandDark), 0, beamY + 1.3, 0);
  return b.parts;
}

function totem(id, x, z, rot) {
  const b = new Blueprint(id, x, z, rot);
  b.stack(0, 0, 0, [
    [box(5.2, 4.4, 5.2, P.basalt), 4.4, 0],
    [box(4.3, 3.8, 4.3, P.sand), 3.8, 0.5],
    [box(3.5, 3.2, 3.5, P.teal), 3.2, 1.0],
    [box(2.8, 2.7, 2.8, P.sand), 2.7, 1.5],
    [box(2.1, 2.2, 2.1, P.basalt), 2.2, 2.0],
    [prism(5, 1.0, 0, 3.0, P.gold), 3.0, 0],
  ]);
  return b.parts;
}

function monolith(id, x, z, rot) {
  const b = new Blueprint(id, x, z, rot);
  b.stack(0, 0, 0, [
    [box(2.4, 0.5, 1.7, P.basalt), 0.5],
    [box(1.6, 2.6, 0.95, P.sand, 0.94), 2.6],
    [box(1.56, 0.22, 0.95, P.teal), 0.22],
    [box(1.5, 2.4, 0.9, P.sand, 0.78), 2.4],
  ]);
  return b.parts;
}

function trilithon(id, x, z, rot) {
  const b = new Blueprint(id, x, z, rot);
  let top = 0;
  for (const lx of [-1.9, 1.9]) top = b.stack(lx, 0, 0, [[box(1.5, 4.6, 1.1, P.sandDark, 0.85), 4.6]]);
  b.stack(0, 0, top, [[box(5.8, 1.0, 1.4, P.sand), 1.0]]);
  return b.parts;
}

function stone(id, x, z, rot, h, wide = false) {
  const b = new Blueprint(id, x, z, rot);
  b.stack(0, 0, 0, [[box(wide ? 1.9 : 1.5, h, 0.9, wide ? P.sand : P.sandDark, 0.7), h]]);
  return b.parts;
}

/** Stepped pyramid with a shrine on top. */
function ziggurat(id, x, z, rot) {
  const b = new Blueprint(id, x, z, rot);
  const top = b.stack(0, 0, 0, [
    [box(22, 2.2, 22, P.sandDark, 0.93), 2.2],
    [box(17, 2.2, 17, P.sand, 0.92), 2.2],
    [box(12.5, 2.2, 12.5, P.sandDark, 0.9), 2.2],
    [box(8.4, 2.2, 8.4, P.sand, 0.88), 2.2],
    [box(6.2, 0.4, 6.2, P.teal), 0.4],
  ]);
  let roof = top;
  for (const [lx, lz] of [[-2.2, -2.2], [2.2, -2.2], [2.2, 2.2], [-2.2, 2.2]]) {
    roof = b.stack(lx, lz, top, [[prism(8, 0.5, 0.42, 3.2, P.sand), 3.2]]);
  }
  b.stack(0, 0, roof, [
    [box(6.0, 0.6, 6.0, P.basalt), 0.6],
    [prism(4, 3.6, 0, 2.6, P.gold, Q), 2.6],
  ]);
  return b.parts;
}

/** Ring of uprights joined by lintels. Each pair is its own structure. */
function henge(id, x, z, radius, pairs) {
  const parts = [];
  for (let i = 0; i < pairs; i++) {
    const a = (i / pairs) * Math.PI * 2;
    // Face the lintel along the ring's tangent.
    parts.push(...trilithon(`${id}-${i}`, x + Math.cos(a) * radius, z + Math.sin(a) * radius, -a + Math.PI / 2));
  }
  const b = new Blueprint(`${id}-altar`, x, z, 0.3);
  b.stack(0, 0, 0, [[box(3.4, 0.9, 2.0, P.basalt), 0.9], [box(2.6, 0.5, 1.5, P.teal), 0.5]]);
  parts.push(...b.parts);
  return parts;
}

/** A row of free-standing pillars. */
function avenue(id, x, z, rot, count, spacing) {
  const parts = [];
  const c = Math.cos(rot), s = Math.sin(rot);
  for (let i = 0; i < count; i++) {
    for (const side of [-1, 1]) {
      const along = (i - (count - 1) / 2) * spacing, across = side * 4;
      const b = new Blueprint(`${id}-${i}${side > 0 ? 'r' : 'l'}`, x + along * c + across * s, z - along * s + across * c, rot);
      b.stack(0, 0, 0, [
        [box(1.7, 0.5, 1.7, P.basalt), 0.5],
        [prism(8, 0.6, 0.5, 4.4, P.sand), 4.4],
        [box(1.3, 0.4, 1.3, P.teal), 0.4],
        [prism(4, 0.7, 0, 0.9, P.gold, Q), 0.9],
      ]);
      parts.push(...b.parts);
    }
  }
  return parts;
}

/** Every breakable part in the world, in its starting pose. */
export function monumentParts() {
  return [
    // In view from where the player starts.
    ...spire('spire', -5.0, -35.6, 0.35),
    ...gate('gate', 7.8, -22.7, -0.28),
    ...colonnade('colonnade', -28.0, -41.5, 0.55),
    ...totem('totem', 4.2, -59.9, 0.2),
    ...monolith('monolith', -4.8, -13.2, 0.45),
    ...trilithon('trilithon', 19.5, -26.0, -0.7),
    ...stone('stone0', 14.5, -31.5, 0.3, 3.8),
    ...stone('stone1', 24.5, -32.0, -0.4, 5.2, true),
    ...stone('stone2', 26.5, -24.0, 1.1, 3.2),
    ...stone('stone3', 13.0, -15.5, -0.9, 2.6, true),

    // Further out: worth the walk.
    ...ziggurat('ziggurat', -52, -96, 0.25),
    ...henge('henge', 52, -84, 10, 6),
    ...avenue('avenue', 2, -92, Math.PI / 2, 4, 9),
    ...spire('spire-east', 62, -38, -0.5, 0.8),
    ...gate('gate-west', -62, -14, 1.2),
    ...totem('totem-north', 6, -128, 0.9),
    ...monolith('monolith-east', 38, -52, -0.3),
    ...monolith('monolith-west', -34, -70, 1.0),

    // Behind the starting point.
    ...colonnade('colonnade-south', 34, 36, 2.6),
    ...spire('spire-south', -30, 44, 0.1, 0.9),
    ...trilithon('trilithon-south', -6, 28, 0.2),
    ...stone('stone4', 10, 22, 0.7, 4.4, true),
    ...stone('stone5', -22, 16, -0.5, 3.4),
  ];
}

// --- Scenery ---------------------------------------------------------------

/** Deterministic pseudo-random numbers so the scenery is the same every load. */
function mulberry(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Where the walkable plain is centred, and how far from that centre the player may go. */
export const ARENA = { x: 0, z: -40, radius: 135 };

function duneHeight(x, z) {
  // The plain is flat so pieces land where they appear to. Dunes rise beyond it.
  const far = smoothstep(ARENA.radius + 20, ARENA.radius + 130, Math.hypot(x - ARENA.x, z - ARENA.z));
  const waves = Math.sin(x * 0.021 + 1.3) * Math.cos(z * 0.017) * 7 + Math.sin(x * 0.05 + z * 0.043) * 2.5 + 6;
  return far * waves;
}

function makeSky() {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      top: { value: new THREE.Color('#141a4a') },
      mid: { value: new THREE.Color('#6a3d9a') },
      horizon: { value: HORIZON },
      moonDir: { value: MOON_DIR },
      moonColor: { value: new THREE.Color('#ffe9c8') },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 top; uniform vec3 mid; uniform vec3 horizon; uniform vec3 moonDir; uniform vec3 moonColor;
      varying vec3 vDir;
      void main() {
        vec3 dir = normalize(vDir);
        float h = max(dir.y, 0.0);
        vec3 c = mix(horizon, mid, smoothstep(0.0, 0.3, h));
        c = mix(c, top, smoothstep(0.22, 0.85, h));
        float s = max(dot(dir, moonDir), 0.0);
        c += moonColor * (smoothstep(0.9972, 0.9978, s) * 1.6 + pow(s, 40.0) * 0.3 + pow(s, 5.0) * 0.1);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), material);
  sky.frustumCulled = false;
  return sky;
}

function makeStars(rand) {
  const positions = [];
  for (let i = 0; i < 900; i++) {
    const y = 0.28 + rand() * 0.72, a = rand() * Math.PI * 2, r = Math.sqrt(1 - y * y);
    positions.push(Math.cos(a) * r * 850, y * 850, Math.sin(a) * r * 850);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: '#ffffff', size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0.75, depthWrite: false, fog: false,
  });
  return new THREE.Points(geometry, material);
}

function makeGround() {
  const geometry = new THREE.PlaneGeometry(1400, 1400, 170, 170).toNonIndexed();
  geometry.rotateX(-Math.PI / 2);
  const pos = geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, duneHeight(pos.getX(i), pos.getZ(i)));
  const colors = new Float32Array(pos.count * 3);
  const low = new THREE.Color('#8a6a8f'), high = new THREE.Color('#c08a86'), c = new THREE.Color();
  const rand = mulberry(7);
  for (let i = 0; i < pos.count; i += 3) {
    // One colour per triangle keeps the faceted look.
    const h = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    c.lerpColors(low, high, Math.min(1, h / 12) * 0.8 + rand() * 0.2);
    for (let k = 0; k < 3; k++) c.toArray(colors, (i + k) * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const ground = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 }));
  ground.receiveShadow = true;
  return ground;
}

function makeMesas(rand) {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ color: '#6b4a7a', flatShading: true, roughness: 1 });
  for (let i = 0; i < 30; i++) {
    const angle = Math.PI * 2 * (i + rand() * 0.6) / 30;   // all around the horizon
    const dist = 360 + rand() * 170;
    const w = 40 + rand() * 80, h = 26 + rand() * 60;
    const mesa = new THREE.Mesh(new THREE.CylinderGeometry(w * (0.45 + rand() * 0.3), w, h, 5 + Math.floor(rand() * 3)), material);
    mesa.position.set(ARENA.x + Math.cos(angle) * dist, h / 2 - 2, ARENA.z + Math.sin(angle) * dist);
    mesa.rotation.y = rand() * Math.PI;
    group.add(mesa);
  }
  return group;
}

function makeRocks(rand) {
  const count = 420;
  const rocks = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ color: '#7a6285', flatShading: true, roughness: 1 }),
    count,
  );
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const a = rand() * Math.PI * 2, d = Math.sqrt(rand()) * (ARENA.radius + 60);
    const size = 0.08 + rand() * rand() * 0.5;
    p.set(ARENA.x + Math.cos(a) * d, 0, ARENA.z + Math.sin(a) * d);
    p.y = duneHeight(p.x, p.z) + size * 0.3;
    e.set(rand() * 3, rand() * 3, rand() * 3);
    s.set(size * (0.7 + rand()), size * (0.5 + rand() * 0.5), size * (0.7 + rand()));
    rocks.setMatrixAt(i, m.compose(p, q.setFromEuler(e), s));
  }
  rocks.receiveShadow = true;
  return rocks;
}

function makeCrystals(rand) {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({
    color: '#5eead4', emissive: '#2ec4b6', emissiveIntensity: 1.4, flatShading: true, roughness: 0.3,
  });
  const geometry = new THREE.ConeGeometry(0.22, 1, 5);
  const spots = [[-12, -8], [9, -9], [-2.5, -24], [15, -40], [-17, -27], [-9, -52], [22, -55], [31, -18],
    [-40, -60], [30, -100], [-20, -112], [70, -62], [-70, -40], [18, 30], [-14, 40], [48, 12], [-48, 6], [0, -75]];
  for (const [x, z] of spots) {
    const shards = 3 + Math.floor(rand() * 3);
    for (let i = 0; i < shards; i++) {
      const shard = new THREE.Mesh(geometry, material);
      const h = 0.5 + rand() * 1.1;
      shard.scale.set(0.7 + rand() * 0.8, h, 0.7 + rand() * 0.8);
      shard.position.set(x + (rand() - 0.5) * 0.9, h * 0.42, z + (rand() - 0.5) * 0.9);
      shard.rotation.set((rand() - 0.5) * 0.7, rand() * 3, (rand() - 0.5) * 0.7);
      group.add(shard);
    }
  }
  return group;
}

function makeClouds(rand) {
  const group = new THREE.Group();
  // Opaque and unlit, so overlapping puffs merge into one flat shape.
  const material = new THREE.MeshBasicMaterial({ color: '#c98a9a', fog: false });
  const geometry = new THREE.SphereGeometry(1, 7, 5);
  for (let i = 0; i < 16; i++) {
    const cloud = new THREE.Group();
    const puffs = 3 + Math.floor(rand() * 3);
    for (let k = 0; k < puffs; k++) {
      const puff = new THREE.Mesh(geometry, material);
      puff.scale.set(40 + rand() * 50, 3.5 + rand() * 4, 16 + rand() * 20);
      puff.position.set((k - puffs / 2) * 38, rand() * 5, rand() * 14);
      cloud.add(puff);
    }
    const a = Math.PI * 2 * rand();
    cloud.position.set(Math.cos(a) * 560, 110 + rand() * 130, Math.sin(a) * 560);
    cloud.lookAt(0, cloud.position.y, 0);
    cloud.userData.speed = 0.6 + rand() * 0.8;
    group.add(cloud);
  }
  return group;
}

export function createEnvironment(scene) {
  const rand = mulberry(42);
  scene.fog = new THREE.Fog(HORIZON.clone().lerp(new THREE.Color('#8a5aa0'), 0.35), 80, 620);

  const sky = makeSky(), stars = makeStars(rand);
  scene.add(sky, stars, makeGround(), makeMesas(rand), makeRocks(rand), makeCrystals(rand));
  const clouds = makeClouds(rand);
  scene.add(clouds);

  scene.add(new THREE.HemisphereLight('#a99cf5', '#8a5a70', 1.25));
  const sun = new THREE.DirectionalLight('#ffcf9a', 3.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 10, far: 320 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.06;
  scene.add(sun, sun.target);

  return {
    /** @param {THREE.Vector3} eye where the player is looking from */
    update(dt, eye) {
      for (const cloud of clouds.children) cloud.position.x += cloud.userData.speed * dt;
      // The sky is infinitely far away: keep it centred on the viewer.
      sky.position.copy(eye);
      stars.position.copy(eye);
      // Shadows are only drawn around the player. Moving the light in whole
      // steps stops shadow edges from shimmering as the player walks.
      const step = 4;
      sun.target.position.set(Math.round(eye.x / step) * step, 0, Math.round(eye.z / step) * step);
      sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 150);
    },
  };
}
