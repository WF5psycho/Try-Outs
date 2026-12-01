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

/** Every cuttable part in the world, in its starting pose. */
export function monumentParts() {
  const P = PALETTE, out = [];
  const Q = Math.PI / 4;

  // Spire: tapered segments with teal bands and a gold cap.
  const spire = new Blueprint('spire', -5.0, -35.6, 0.35);
  spire.stack(0, 0, 0, [
    [box(5.4, 0.9, 5.4, P.basalt), 0.9],
    [box(4.3, 0.7, 4.3, P.sandDark), 0.7],
    [box(3.3, 3.6, 3.3, P.sand, 0.88), 3.6],
    [box(3.1, 0.36, 3.1, P.teal), 0.36],
    [box(2.75, 3.4, 2.75, P.sand, 0.86), 3.4],
    [box(2.55, 0.32, 2.55, P.teal), 0.32],
    [box(2.25, 3.2, 2.25, P.sand, 0.84), 3.2],
    [box(2.05, 0.28, 2.05, P.teal), 0.28],
    [box(1.78, 2.8, 1.78, P.sand, 0.8), 2.8],
    [prism(4, 1.22, 0, 2.3, P.gold, Q), 2.3],
  ]);
  out.push(...spire.parts);

  // Gate: two pillars carrying a lintel and a crest.
  const gate = new Blueprint('gate', 7.8, -22.7, -0.28);
  let top = 0;
  for (const lx of [-3.4, 3.4]) {
    top = gate.stack(lx, 0, 0, [
      [box(2.3, 0.6, 2.3, P.basalt), 0.6],
      [box(1.75, 6.0, 1.75, P.sand, 0.92), 6.0],
      [box(2.15, 0.5, 2.15, P.teal), 0.5],
    ]);
  }
  top = gate.stack(0, 0, top, [
    [box(9.6, 1.5, 2.3, P.sand), 1.5],
    [box(6.2, 0.9, 1.9, P.sandDark, 0.82, 0.9), 0.9],
  ]);
  gate.add(extrude([[-2.1, -0.8], [2.1, -0.8], [0, 0.8]], 1.4, P.gold), 0, top + 0.8, 0);
  out.push(...gate.parts);

  // Colonnade: a row of columns under a beam and a pediment.
  const temple = new Blueprint('colonnade', -28.0, -41.5, 0.55);
  top = temple.stack(0, 0, 0, [
    [box(17, 0.7, 7, P.basalt), 0.7],
    [box(15.6, 0.6, 5.6, P.sandDark), 0.6],
  ]);
  let beamY = top;
  for (const lx of [-6, -3, 0, 3, 6]) {
    beamY = temple.stack(lx, 0, top, [
      [prism(8, 0.86, 0.86, 0.4, P.sandDark), 0.4],
      [prism(10, 0.64, 0.53, 5.6, P.sand), 5.6],
      [box(1.5, 0.45, 1.5, P.teal), 0.45],
    ]);
  }
  beamY = temple.stack(0, 0, beamY, [[box(14.2, 1.1, 2.0, P.sand), 1.1]]);
  temple.add(extrude([[-7.3, -1.3], [7.3, -1.3], [0, 1.3]], 2.0, P.sandDark), 0, beamY + 1.3, 0);
  out.push(...temple.parts);

  // Totem: big rotated cubes, far away in the centre.
  const totem = new Blueprint('totem', 4.2, -59.9, 0.2);
  totem.stack(0, 0, 0, [
    [box(5.2, 4.4, 5.2, P.basalt), 4.4, 0],
    [box(4.3, 3.8, 4.3, P.sand), 3.8, 0.5],
    [box(3.5, 3.2, 3.5, P.teal), 3.2, 1.0],
    [box(2.8, 2.7, 2.8, P.sand), 2.7, 1.5],
    [box(2.1, 2.2, 2.1, P.basalt), 2.2, 2.0],
    [prism(5, 1.0, 0, 3.0, P.gold), 3.0, 0],
  ]);
  out.push(...totem.parts);

  // Monolith: a lone slab close to the player.
  const monolith = new Blueprint('monolith', -4.8, -13.2, 0.45);
  monolith.stack(0, 0, 0, [
    [box(2.4, 0.5, 1.7, P.basalt), 0.5],
    [box(1.6, 2.6, 0.95, P.sand, 0.94), 2.6],
    [box(1.56, 0.22, 0.95, P.teal), 0.22],
    [box(1.5, 2.4, 0.9, P.sand, 0.78), 2.4],
  ]);
  out.push(...monolith.parts);

  // Standing stones: a trilithon and loose slabs, each its own target.
  const tri = new Blueprint('trilithon', 19.5, -26.0, -0.7);
  let t = 0;
  for (const lx of [-1.9, 1.9]) t = tri.stack(lx, 0, 0, [[box(1.5, 4.6, 1.1, P.sandDark, 0.85), 4.6]]);
  tri.stack(0, 0, t, [[box(5.8, 1.0, 1.4, P.sand), 1.0]]);
  out.push(...tri.parts);

  const stones = [[14.5, -31.5, 3.8, 0.3], [24.5, -32.0, 5.2, -0.4], [26.5, -24.0, 3.2, 1.1], [13.0, -15.5, 2.6, -0.9]];
  stones.forEach(([x, z, h, ry], i) => {
    const stone = new Blueprint('stone' + i, x, z, ry);
    stone.stack(0, 0, 0, [[box(1.5 + (i % 2) * 0.4, h, 0.9, i % 2 ? P.sand : P.sandDark, 0.7), h]]);
    out.push(...stone.parts);
  });

  return out;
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

function duneHeight(x, z) {
  // The play area is flat so pieces land where they appear to. Dunes rise beyond it.
  const far = smoothstep(85, 190, Math.hypot(x, z + 35));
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
  for (let i = 0; i < 500; i++) {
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
  const geometry = new THREE.PlaneGeometry(900, 900, 150, 150).toNonIndexed();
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
  for (let i = 0; i < 16; i++) {
    const angle = -Math.PI * (0.04 + 0.92 * (i + rand() * 0.6) / 16);   // spread across the far horizon
    const dist = 240 + rand() * 150;
    const w = 30 + rand() * 60, h = 18 + rand() * 46;
    const mesa = new THREE.Mesh(new THREE.CylinderGeometry(w * (0.45 + rand() * 0.3), w, h, 5 + Math.floor(rand() * 3)), material);
    mesa.position.set(Math.cos(angle) * dist, h / 2 - 2, Math.sin(angle) * dist);
    mesa.rotation.y = rand() * Math.PI;
    group.add(mesa);
  }
  return group;
}

function makeRocks(rand) {
  const count = 170;
  const rocks = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ color: '#7a6285', flatShading: true, roughness: 1 }),
    count,
  );
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const a = rand() * Math.PI * 2, d = 6 + rand() * 120;
    const size = 0.08 + rand() * rand() * 0.5;
    p.set(Math.cos(a) * d, 0, -Math.abs(Math.sin(a)) * d - 3);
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
  const spots = [[-12, -8], [9, -9], [-2.5, -24], [15, -40], [-17, -27], [-9, -52], [22, -55], [31, -18]];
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
  for (let i = 0; i < 9; i++) {
    const cloud = new THREE.Group();
    const puffs = 3 + Math.floor(rand() * 3);
    for (let k = 0; k < puffs; k++) {
      const puff = new THREE.Mesh(geometry, material);
      puff.scale.set(40 + rand() * 50, 3.5 + rand() * 4, 16 + rand() * 20);
      puff.position.set((k - puffs / 2) * 38, rand() * 5, rand() * 14);
      cloud.add(puff);
    }
    const a = -Math.PI * (0.1 + 0.8 * rand());
    cloud.position.set(Math.cos(a) * 520, 95 + rand() * 120, Math.sin(a) * 520);
    cloud.lookAt(0, cloud.position.y, 0);
    cloud.userData.speed = 0.6 + rand() * 0.8;
    group.add(cloud);
  }
  return group;
}

export function createEnvironment(scene) {
  const rand = mulberry(42);
  scene.fog = new THREE.Fog(HORIZON.clone().lerp(new THREE.Color('#8a5aa0'), 0.35), 70, 460);

  scene.add(makeSky(), makeStars(rand), makeGround(), makeMesas(rand), makeRocks(rand), makeCrystals(rand));
  const clouds = makeClouds(rand);
  scene.add(clouds);

  scene.add(new THREE.HemisphereLight('#a99cf5', '#8a5a70', 1.25));
  const sun = new THREE.DirectionalLight('#ffcf9a', 3.6);
  sun.position.copy(SUN_DIR).multiplyScalar(120).add(new THREE.Vector3(0, 0, -35));
  sun.target.position.set(0, 0, -35);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -55, right: 55, top: 45, bottom: -45, near: 10, far: 260 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.05;
  scene.add(sun, sun.target);

  return {
    update(dt) {
      for (const cloud of clouds.children) cloud.position.x += cloud.userData.speed * dt;
    },
  };
}
