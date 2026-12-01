// The world: a medieval castle town on green fields. This file holds the
// scenery (sky, ground, light, plants) and the blueprints for everything that
// can be broken. Buildings are described as lists of convex parts; the pieces
// module turns those into meshes and physics bodies.
import * as THREE from 'three';
import { makeFlare } from './fx.js';
import { box, prism, extrude } from './geom.js';

/** A colour for geom.js that also says which material the part is made of. */
function paint(hex, kind) {
  const c = new THREE.Color(hex), rgb = [c.r, c.g, c.b];
  rgb.kind = kind;
  return rgb;
}

export const PALETTE = {
  stone: paint('#b3b4bd', 'stone'),
  stoneDark: paint('#8a8b96', 'stone'),
  stoneLight: paint('#d0d0d8', 'stone'),
  plaster: paint('#f2e8cf', 'plaster'),
  plasterWarm: paint('#ead7ae', 'plaster'),
  wood: paint('#9a6a3e', 'wood'),
  woodDark: paint('#63432a', 'wood'),
  roofRed: paint('#c2513f', 'roof'),
  roofSlate: paint('#5b6f8f', 'roof'),
  roofPurple: paint('#7a55b0', 'roof'),
  thatch: paint('#d6b25e', 'thatch'),
  leaf: paint('#5aa84e', 'leaf'),
  leafDark: paint('#3f8a45', 'leaf'),
  pine: paint('#2f7048', 'leaf'),
  straw: paint('#e0c676', 'thatch'),
  red: paint('#c8323c', 'cloth'),
  blue: paint('#2f6fd0', 'cloth'),
  gold: paint('#f2c14e', 'cloth'),
  core: paint('#f6efdd', 'plain'),   // freshly cut faces
};

// The light comes from behind the player's left shoulder so the faces they look at are lit.
export const SUN_DIR = new THREE.Vector3(-0.62, 0.62, 0.48).normalize();
// A pale daytime moon hangs over the castle; it is scenery, not the light source.
// The warm haze along the bottom of the painted sky.
const HORIZON = new THREE.Color('#f4d6b2');

/** Where the walkable land is centred, and how far from that centre the player may go. */
export const ARENA = { x: 0, z: -40, radius: 135 };

// Dirt roads, as chains of [x, z] points. Also used to keep trees off them.
const ROADS = [
  [[0, 22], [0, -44], [0, -78]],
  [[-34, -14], [34, -14]],
  [[0, -30], [-18, -40], [-32, -46]],
  [[10, -14], [30, -34], [46, -52]],
];

// --- Buildings -------------------------------------------------------------

const GAP = 0.004; // keeps stacked parts from starting out interpenetrating
const Q = Math.PI / 4;
const P = PALETTE;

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
  /** A row of battlement blocks standing on y, centred on (lx, lz), running along local X or Z. */
  merlons(lx, lz, y, length, count, alongX, colour = P.stone) {
    for (let i = 0; i < count; i++) {
      const along = (i - (count - 1) / 2) * (length / count);
      this.add(box(alongX ? 1.1 : 0.9, 1.0, alongX ? 0.9 : 1.1, colour), lx + (alongX ? along : 0), y + 0.5 + GAP, lz + (alongX ? 0 : along));
    }
  }
}

// Each builder returns the parts of one structure. `id` must be unique: spells
// treat all parts sharing an id as one structure.

/** The castle keep: a square tower with four corner turrets. */
function keep(id, x, z, rot) {
  const b = new Blueprint(id, x, z, rot);
  const top = b.stack(0, 0, 0, [
    [box(14.8, 1.2, 14.8, P.stoneDark), 1.2],
    [box(14, 7, 14, P.stone), 7],
    [box(14.6, 0.5, 14.6, P.stoneLight), 0.5],
    [box(13.6, 7, 13.6, P.stone, 0.98), 7],
    [box(14.4, 0.9, 14.4, P.stoneDark), 0.9],
  ]);
  for (const side of [-1, 1]) {
    b.merlons(0, side * 6.7, top, 12, 5, true);
    b.merlons(side * 6.7, 0, top, 9.6, 4, false);
  }
  b.stack(0, 0, top, [[prism(4, 7.4, 0, 3.6, P.roofSlate, Q), 3.6]]);
  for (const [sx, sz, flag] of [[-1, -1, P.red], [1, -1, P.blue], [1, 1, P.red], [-1, 1, P.blue]]) {
    const lx = sx * 9.4, lz = sz * 9.4;   // just clear of the keep's corners
    const roof = b.stack(lx, lz, 0, [
      [prism(8, 2.5, 2.3, 9, P.stone), 9],
      [prism(8, 2.3, 2.2, 9, P.stone), 9],
      [prism(8, 2.7, 2.7, 0.7, P.stoneLight), 0.7],
      [prism(8, 3.0, 0, 4.6, P.roofSlate), 4.6],
      [prism(4, 0.09, 0.09, 2.6, P.woodDark), 2.6],
    ]);
    b.add(box(1.7, 0.9, 0.06, flag), lx + 0.95, roof - 0.55, lz);
  }
  return b.parts;
}

/** Two gate towers joined by a wall over the road. */
function gatehouse(id, x, z, rot) {
  const b = new Blueprint(id, x, z, rot);
  let top = 0;
  for (const lx of [-5.2, 5.2]) {
    top = b.stack(lx, 0, 0, [
      [box(4.8, 1.0, 4.8, P.stoneDark), 1.0],
      [box(4.1, 4.5, 4.1, P.stone), 4.5],
      [box(4.1, 4.5, 4.1, P.stone), 4.5],
      [box(4.7, 0.8, 4.7, P.stoneDark), 0.8],
    ]);
    for (const [mx, mz] of [[-1.7, -1.7], [1.7, -1.7], [1.7, 1.7], [-1.7, 1.7]]) {
      b.add(box(1.2, 1.1, 1.2, P.stone), lx + mx, top + 0.55 + GAP, mz);
    }
  }
  // The wall over the gate hangs between the towers.
  const over = b.stack(0, 0, 5.2, [
    [box(6.28, 3.0, 2.4, P.stone), 3.0],
    [box(6.28, 0.5, 2.9, P.stoneLight), 0.5],
  ]);
  b.merlons(0, 0, over, 6, 3, true);
  b.add(box(1.5, 2.4, 0.08, P.blue), 0, 6.6, 1.25);
  return b.parts;
}

/** A length of curtain wall with battlements. */
function wall(id, x, z, rot, length) {
  const b = new Blueprint(id, x, z, rot);
  const top = b.stack(0, 0, 0, [
    [box(length, 5.2, 1.8, P.stone), 5.2],
    [box(length, 0.5, 2.4, P.stoneDark), 0.5],
  ]);
  b.merlons(0, 0.7, top, length - 0.8, Math.floor(length / 2.2), true);
  return b.parts;
}

function roundTower(id, x, z, radius, height, roof) {
  const b = new Blueprint(id, x, z, 0);
  b.stack(0, 0, 0, [
    [prism(10, radius * 1.15, radius * 1.1, 1, P.stoneDark), 1],
    [prism(10, radius, radius * 0.96, height / 2, P.stone), height / 2],
    [prism(10, radius * 0.96, radius * 0.92, height / 2, P.stone), height / 2],
    [prism(10, radius * 1.15, radius * 1.15, 0.7, P.stoneLight), 0.7],
    [prism(10, radius * 1.35, 0, radius * 1.7, roof), radius * 1.7],
  ]);
  return b.parts;
}

/** A timber-framed house: stone footing, plaster walls, a pitched roof and a chimney. */
function house(id, x, z, rot, w, d, roof, storeys = 1) {
  const b = new Blueprint(id, x, z, rot);
  const items = [
    [box(w + 0.4, 0.6, d + 0.4, P.stoneDark), 0.6],
    [box(w, 2.9, d, P.plaster), 2.9],
    [box(w + 0.2, 0.3, d + 0.2, P.woodDark), 0.3],
  ];
  let width = w;
  if (storeys > 1) {
    // The upper floor juts out over the lower one.
    width = w + 0.7;
    items.push([box(width, 2.6, d + 0.7, P.plasterWarm), 2.6], [box(width + 0.2, 0.3, d + 0.9, P.woodDark), 0.3]);
  }
  const eaves = b.stack(0, 0, 0, items);
  const rise = width * 0.5, half = width / 2 + 0.6;
  b.add(extrude([[-half, -rise / 2], [half, -rise / 2], [0, rise / 2]], d + 1.2, roof), 0, eaves + rise / 2 + GAP, 0);
  // A chimney against the back gable, rising past the ridge, and a door on the front.
  b.stack(0, -((d + 1.2) / 2 + 0.52), 0, [[box(1.1, eaves + rise * 1.15, 1.0, P.stoneDark), eaves + rise * 1.15]]);
  b.add(box(1.1, 2.0, 0.12, P.woodDark), w * 0.15, 0.6 + 1.0 + GAP, d / 2 + 0.07);
  return b.parts;
}

function chapel(id, x, z, rot) {
  const b = new Blueprint(id, x, z, rot);
  const eaves = b.stack(0, 0, 0, [
    [box(8.4, 0.7, 13.4, P.stoneDark), 0.7],
    [box(7.6, 5.2, 12.6, P.stoneLight), 5.2],
    [box(8.0, 0.4, 13.0, P.stoneDark), 0.4],
  ]);
  b.add(extrude([[-4.6, -1.9], [4.6, -1.9], [0, 1.9]], 13.6, P.roofSlate), 0, eaves + 1.9 + GAP, 0);
  // Bell tower at the front, with a spire and a gold cross.
  const spire = b.stack(0, 9.25, 0, [
    [box(5.0, 0.8, 5.0, P.stoneDark), 0.8],
    [box(4.2, 6.5, 4.2, P.stone), 6.5],
    [box(4.2, 5.5, 4.2, P.stone), 5.5],
    [box(4.8, 0.6, 4.8, P.stoneLight), 0.6],
    [prism(4, 3.3, 0, 6.5, P.roofSlate, Q), 6.5],
    [box(0.16, 1.6, 0.16, P.gold), 1.6],
  ]);
  b.add(box(0.9, 0.16, 0.16, P.gold), 0, spire - 0.5, 9.25 + 0.17);
  return b.parts;
}

/** A wizard's tower: thin, tall, with a wider room under a pointed purple roof. */
function wizardTower(id, x, z) {
  const b = new Blueprint(id, x, z, 0.3);
  b.stack(0, 0, 0, [
    [prism(8, 3.6, 3.2, 2, P.stoneDark), 2],
    [prism(8, 2.7, 2.5, 8, P.stone), 8],
    [prism(8, 2.5, 2.3, 8, P.stone), 8],
    [prism(8, 2.3, 3.6, 1.5, P.stoneLight), 1.5],
    [prism(8, 3.6, 3.6, 4.2, P.plaster), 4.2],
    [prism(8, 4.0, 4.0, 0.5, P.woodDark), 0.5],
    [prism(8, 4.4, 0, 8, P.roofPurple), 8],
    [prism(6, 0.55, 0.55, 0.9, P.gold), 0.9],
  ]);
  return b.parts;
}

function marketStall(id, x, z, rot, cloth) {
  const b = new Blueprint(id, x, z, rot);
  for (const [lx, lz] of [[-1.5, -1.0], [1.5, -1.0], [1.5, 1.0], [-1.5, 1.0]]) {
    b.stack(lx, lz, 0, [[box(0.2, 2.5, 0.2, P.woodDark), 2.5]]);
  }
  b.stack(0, 0, 0, [[box(2.6, 0.95, 1.6, P.wood), 0.95]]);
  b.add(extrude([[-1.9, -0.45], [1.9, -0.45], [0, 0.45]], 2.6, cloth), 0, 2.5 + 0.45 + GAP * 2, 0);
  return b.parts;
}

function well(id, x, z) {
  const b = new Blueprint(id, x, z, 0.4);
  b.stack(0, 0, 0, [[prism(10, 1.35, 1.35, 1.0, P.stone), 1.0]]);
  for (const lx of [-1.55, 1.55]) b.stack(lx, 0, 0, [[box(0.22, 2.9, 0.22, P.woodDark), 2.9]]);
  b.add(extrude([[-2.0, -0.4], [2.0, -0.4], [0, 0.4]], 1.8, P.roofRed), 0, 2.9 + 0.4 + GAP * 2, 0);
  return b.parts;
}

/** A straw training dummy on a post. */
function dummy(id, x, z, rot) {
  const b = new Blueprint(id, x, z, rot);
  b.stack(0, 0, 0, [
    [box(0.9, 0.15, 0.9, P.woodDark), 0.15],
    [box(0.22, 0.9, 0.22, P.wood), 0.9],
    [prism(8, 0.42, 0.34, 0.95, P.straw), 0.95],
    [box(1.6, 0.16, 0.16, P.wood), 0.16],
    [prism(8, 0.25, 0.25, 0.44, P.straw), 0.44],
  ]);
  return b.parts;
}

function tree(id, x, z, size, pine) {
  const b = new Blueprint(id, x, z, x * 1.7);
  const k = size;
  if (pine) {
    b.stack(0, 0, 0, [
      [prism(6, 0.38 * k, 0.28 * k, 2.0 * k, P.woodDark), 2.0 * k],
      [prism(7, 2.3 * k, 1.0 * k, 2.1 * k, P.pine), 2.1 * k],
      [prism(7, 1.8 * k, 0.7 * k, 2.0 * k, P.pine), 2.0 * k],
      [prism(7, 1.25 * k, 0, 2.4 * k, P.pine), 2.4 * k],
    ]);
  } else {
    b.stack(0, 0, 0, [
      [prism(6, 0.5 * k, 0.38 * k, 2.6 * k, P.wood), 2.6 * k],
      [prism(8, 1.5 * k, 2.7 * k, 1.5 * k, P.leafDark), 1.5 * k],
      [prism(8, 2.7 * k, 2.5 * k, 1.5 * k, P.leaf), 1.5 * k],
      [prism(8, 2.5 * k, 0.9 * k, 1.9 * k, P.leaf), 1.9 * k],
    ]);
  }
  return b.parts;
}

/** A little pile of crates and a barrel. Each one is its own target. */
function goods(id, x, z, rot) {
  const parts = [];
  const spots = [[0, 0, 1.0], [1.15, 0.1, 0.9], [0.5, 0.05, 0.8, 1.0]];
  spots.forEach(([lx, lz, size, lift = 0], i) => {
    const b = new Blueprint(`${id}-${i}`, x, z, rot);
    b.add(box(size, size, size, i % 2 ? P.woodDark : P.wood), lx, lift + size / 2 + (lift ? GAP : 0), lz, i * 0.3);
    parts.push(...b.parts);
  });
  const barrel = new Blueprint(`${id}-barrel`, x, z, rot);
  barrel.stack(-1.2, 0.3, 0, [[prism(10, 0.45, 0.45, 1.1, P.wood), 1.1]]);
  parts.push(...barrel.parts);
  return parts;
}

function bannerPole(id, x, z, rot, cloth) {
  const b = new Blueprint(id, x, z, rot);
  const top = b.stack(0, 0, 0, [[box(0.5, 0.3, 0.5, P.stoneDark), 0.3], [box(0.14, 5.2, 0.14, P.woodDark), 5.2]]);
  b.add(box(1.5, 2.2, 0.06, cloth), 0.83, top - 1.2, 0);
  return b.parts;
}

/** Deterministic pseudo-random numbers so the world is the same every load. */
function mulberry(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Distance from (x, z) to the nearest road. */
function roadDistance(x, z) {
  let best = Infinity;
  for (const road of ROADS) {
    for (let i = 0; i < road.length - 1; i++) {
      const [ax, az] = road[i], [bx, bz] = road[i + 1];
      const dx = bx - ax, dz = bz - az;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
      best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
    }
  }
  return best;
}

// Where buildings stand, as [x, z, radius]: trees and grass keep clear of these.
const FOOTPRINTS = [
  [0, -86, 16], [0, -48, 30], [-34, -52, 12], [48, -58, 7], [0, -14, 16], [20, -6, 9],
  [-20, -12, 8], [-25, -30, 8], [20, -27, 8], [28, -13, 8], [-12, -36, 8], [15, 17, 8], [-17, 19, 8], [3, 31, 8],
  [-52, -20, 6], [56, -12, 6], [0, 0, 9],
];

function trees() {
  const rand = mulberry(11), parts = [];
  let placed = 0;
  for (let attempt = 0; attempt < 400 && placed < 34; attempt++) {
    const a = rand() * Math.PI * 2, r = 24 + Math.sqrt(rand()) * 105;
    const x = ARENA.x + Math.cos(a) * r, z = ARENA.z + Math.sin(a) * r;
    if (roadDistance(x, z) < 6 || FOOTPRINTS.some(([fx, fz, fr]) => Math.hypot(x - fx, z - fz) < fr + 3)) continue;
    parts.push(...tree(`tree${placed}`, x, z, 0.85 + rand() * 0.7, rand() < 0.45));
    placed++;
  }
  return parts;
}

/** Every breakable part in the world, in its starting pose. */
export function monumentParts() {
  return [
    // The town square, where the player starts.
    ...well('well', -7.5, -8.5),
    ...marketStall('stall-red', 7.5, -9.5, -0.4, P.red),
    ...marketStall('stall-blue', 11.5, -19, -1.0, P.blue),
    ...marketStall('stall-gold', -10.5, -20, 0.7, P.gold),
    ...goods('goods-a', 10.5, -6.5, 0.5),
    ...goods('goods-b', -13.5, -16, -0.7),
    ...goods('goods-c', 14.5, -23, 1.2),
    ...bannerPole('pole-a', -4.5, -24, 0, P.red),
    ...bannerPole('pole-b', 4.5, -24, 0, P.blue),
    // The training yard.
    ...[0, 1, 2, 3, 4].flatMap(i => dummy(`dummy${i}`, 16 + i * 2.3, -3.5 - i * 0.5, -0.5)),

    // Houses around the square, and a few behind the starting point.
    ...house('house-smith', -20, -12, 0.5, 6.5, 7.5, P.roofRed),
    ...house('house-inn', -25, -30, 0.25, 7.5, 9, P.thatch, 2),
    ...house('house-baker', 20, -27, -0.5, 6.5, 7, P.thatch),
    ...house('house-guild', 28, -13, -1.2, 7, 8.5, P.roofRed, 2),
    ...house('house-weaver', -12, -36, 0.1, 6, 7, P.roofSlate),
    ...house('house-farm', 15, 17, 2.8, 7, 8, P.thatch),
    ...house('house-mill', -17, 19, -2.6, 6.5, 7.5, P.roofRed, 2),
    ...house('house-south', 3, 31, 3.1, 6, 7, P.roofSlate),

    // The castle: gatehouse, curtain wall with corner towers, and the keep behind them.
    ...gatehouse('gatehouse', 0, -48, 0),
    ...wall('wall-west', -15.4, -48, 0, 15.6),
    ...wall('wall-east', 15.4, -48, 0, 15.6),
    ...roundTower('tower-west', -26.2, -48, 3.0, 9, P.roofSlate),
    ...roundTower('tower-east', 26.2, -48, 3.0, 9, P.roofSlate),
    ...keep('keep', 0, -86, 0),

    // Landmarks further out.
    ...chapel('chapel', -34, -52, 0.6),
    ...wizardTower('wizard-tower', 48, -58),
    ...roundTower('watch-west', -52, -20, 2.4, 8, P.roofRed),
    ...roundTower('watch-east', 56, -12, 2.4, 8, P.roofRed),

    ...trees(),
  ];
}

// --- Scenery ---------------------------------------------------------------

const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function hillHeight(x, z) {
  // The land is flat where things stand and fall, so pieces land where they appear to. Hills rise beyond it.
  const far = smoothstep(ARENA.radius + 20, ARENA.radius + 150, Math.hypot(x - ARENA.x, z - ARENA.z));
  const waves = Math.sin(x * 0.019 + 1.3) * Math.cos(z * 0.016) * 9 + Math.sin(x * 0.045 + z * 0.04) * 3 + 9;
  return far * waves;
}

function loadTexture(name) {
  const texture = new THREE.TextureLoader().load(new URL(`../assets/tex/${name}.jpg`, import.meta.url).href);
  texture.colorSpace = THREE.SRGBColorSpace;
  // Mirrored tiling: every tile meets its own reflection, so no seams show.
  texture.wrapS = texture.wrapT = THREE.MirroredRepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

// The painted day sky: clouds from the horizon (bottom of the image) to high overhead (top).
const SKY_IMAGE = new URL('../assets/img/sky.jpg', import.meta.url).href;
// How far up the sky the painting reaches, as a fraction of the way from horizon to straight up.
const SKY_REACH = 0.8;
// The generated deep-space panorama shown when a singularity collapses.
const COSMOS_IMAGE = new URL('../assets/img/cosmos.jpg', import.meta.url).href;
// Where the big galaxy sits in that image, as a fraction of its width.
const GALAXY_U = 0.52;

function makeSky() {
  const panorama = (url) => {
    const map = new THREE.TextureLoader().load(url);
    map.colorSpace = THREE.SRGBColorSpace;
    // Wrapped twice around the sky, mirrored, so the left and right edges always meet themselves.
    map.wrapS = THREE.MirroredRepeatWrapping;
    map.wrapT = THREE.ClampToEdgeWrapping;
    // No mipmaps: the wrap-around seam would otherwise show as a thin line.
    map.generateMipmaps = false;
    map.minFilter = THREE.LinearFilter;
    return map;
  };
  const cosmosMap = panorama(COSMOS_IMAGE), skyMap = panorama(SKY_IMAGE);

  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      top: { value: new THREE.Color('#0a47a8') },      // the painting's own blue, continued to straight up
      horizon: { value: HORIZON },
      skyMap: { value: skyMap },
      skyTurn: { value: 0 },       // the clouds drift: turns of the painting around the horizon
      skyReach: { value: SKY_REACH },
      cosmosMap: { value: cosmosMap },
      cosmos: { value: 0 },        // 0 = day sky, 1 = deep space
      cosmosTurn: { value: 0 },    // rotates the panorama around the horizon, in turns
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 top; uniform vec3 horizon;
      uniform sampler2D skyMap; uniform float skyTurn; uniform float skyReach;
      uniform sampler2D cosmosMap; uniform float cosmos; uniform float cosmosTurn;
      varying vec3 vDir;
      void main() {
        vec3 dir = normalize(vDir);
        float around = atan(dir.z, dir.x) / 6.2831853;
        // Height above the horizon: 0 at the horizon, 1 straight up.
        float h = asin(clamp(dir.y, 0.0, 1.0)) / 1.5707963;
        vec3 c = texture2D(skyMap, vec2((around + skyTurn) * 2.0, h / skyReach)).rgb;
        // Above the painting the sky is plain blue; at the very bottom it melts into the haze.
        c = mix(c, top, smoothstep(skyReach * 0.72, skyReach, h));
        c = mix(horizon, c, smoothstep(0.0, 0.05, h));
        if (cosmos > 0.0) {
          vec2 uv = vec2((around + cosmosTurn) * 2.0, 0.5 + asin(clamp(dir.y, -1.0, 1.0)) / 3.1415927 * 1.1);
          vec3 space = texture2D(cosmosMap, uv).rgb;
          c = mix(c, space * 2.2, cosmos);
        }
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 24), material);
  sky.frustumCulled = false;
  return sky;
}

function makeGround() {
  const size = 1400, geometry = new THREE.PlaneGeometry(size, size, 200, 200).toNonIndexed();
  geometry.rotateX(-Math.PI / 2);
  const pos = geometry.attributes.position, uv = geometry.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, hillHeight(pos.getX(i), pos.getZ(i)));
    // One grass tile every six metres.
    uv.setXY(i, pos.getX(i) / 6, pos.getZ(i) / 6);
  }
  const colors = new Float32Array(pos.count * 3);
  const meadow = new THREE.Color('#ffffff'), lush = new THREE.Color('#c9e6b0'), dry = new THREE.Color('#f0e6a8');
  const c = new THREE.Color(), rand = mulberry(7);
  for (let i = 0; i < pos.count; i++) {
    // Patches of richer and drier grass. The texture is tinted by these.
    const x = pos.getX(i), z = pos.getZ(i);
    const patch = 0.5 + 0.5 * Math.sin(x * 0.07 + Math.sin(z * 0.05) * 2) * Math.cos(z * 0.06);
    c.copy(meadow).lerp(patch > 0.5 ? lush : dry, Math.abs(patch - 0.5) * 1.2 + rand() * 0.08);
    c.toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const ground = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map: loadTexture('grass'), vertexColors: true, roughness: 1 }));
  ground.receiveShadow = true;
  return ground;
}

/** The dirt roads, laid just above the grass. */
function makeRoads() {
  const group = new THREE.Group();
  const surface = (name, colour) => new THREE.MeshStandardMaterial({ color: colour, map: loadTexture(name), roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const material = surface('dirt', '#efe2cf'), cobbles = surface('cobble', '#f2ece4');
  const width = 4.4;
  for (const road of ROADS) {
    for (let i = 0; i < road.length - 1; i++) {
      const [ax, az] = road[i], [bx, bz] = road[i + 1];
      const length = Math.hypot(bx - ax, bz - az);
      const geometry = new THREE.PlaneGeometry(width, length);
      // Tile the dirt every four metres instead of stretching it along the road.
      const uv = geometry.attributes.uv;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * width / 4, uv.getY(k) * length / 4);
      const strip = new THREE.Mesh(geometry, material);
      // Lay it flat, then turn it about the vertical so its length runs from a to b.
      strip.rotation.order = 'YXZ';
      strip.rotation.set(-Math.PI / 2, Math.atan2(bx - ax, bz - az), 0);
      strip.position.set((ax + bx) / 2, 0.03, (az + bz) / 2);
      strip.receiveShadow = true;
      group.add(strip);
    }
    // A round patch at every corner hides the joints.
    for (const [x, z] of road) {
      const patch = new THREE.Mesh(new THREE.CircleGeometry(width / 2, 20), material);
      patch.rotation.x = -Math.PI / 2;
      patch.position.set(x, 0.035, z);
      patch.receiveShadow = true;
      group.add(patch);
    }
  }
  // The town square: cobbles around the statue, one tile of them every five metres.
  const square = new THREE.Mesh(new THREE.CircleGeometry(11, 40), cobbles);
  square.geometry.attributes.uv.array.forEach((v, k, a) => { a[k] = v * 4.4; });
  square.rotation.x = -Math.PI / 2;
  square.position.set(0, 0.04, -15);
  square.receiveShadow = true;
  group.add(square);
  return group;
}

function makeMountains(rand) {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 });
  const foot = new THREE.Color('#566a86'), rock = new THREE.Color('#8b93a8'), snow = new THREE.Color('#f6f9ff'), c = new THREE.Color();
  for (let i = 0; i < 26; i++) {
    const angle = Math.PI * 2 * (i + rand() * 0.6) / 26;
    const dist = 420 + rand() * 170;
    const w = 70 + rand() * 90, h = 80 + rand() * 120;
    // A cone, roughened: every ring of it is pushed in and out, more so lower down, so no two peaks match.
    const geometry = new THREE.ConeGeometry(w, h, 11, 7);
    const pos = geometry.attributes.position, shifts = new Map();
    for (let k = 0; k < pos.count; k++) {
      const x = pos.getX(k), y = pos.getY(k), z = pos.getZ(k);
      const up = y / h + 0.5;                       // 0 at the foot, 1 at the tip
      // Vertices that share a place must move together, or the surface tears.
      const key = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`;
      if (!shifts.has(key)) shifts.set(key, [1 + (rand() - 0.5) * 0.5 * (1 - up), (rand() - 0.5) * h * 0.09 * (up < 0.99 ? 1 : 0)]);
      const [push, lift] = shifts.get(key);
      pos.setXYZ(k, x * push, y + lift, z * push);
    }
    const flat = geometry.toNonIndexed(), p = flat.attributes.position;
    const colors = new Float32Array(p.count * 3);
    for (let k = 0; k < p.count; k += 3) {
      // One colour per face, from its height: blue-grey foot, paler rock, then snow above a ragged line.
      const up = (p.getY(k) + p.getY(k + 1) + p.getY(k + 2)) / 3 / h + 0.5;
      if (up > 0.56 + rand() * 0.1) c.copy(snow); else c.copy(foot).lerp(rock, Math.min(1, up * 1.7 + rand() * 0.15));
      for (let n = 0; n < 3; n++) c.toArray(colors, (k + n) * 3);
    }
    flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    flat.computeVertexNormals();
    const peak = new THREE.Mesh(flat, material);
    peak.position.set(ARENA.x + Math.cos(angle) * dist, h / 2 - 6, ARENA.z + Math.sin(angle) * dist);
    peak.rotation.y = rand() * Math.PI;
    group.add(peak);
  }
  return group;
}

/** Tufts of grass, flowers and stones scattered over the fields. They are scenery only. */
function makePlants(rand) {
  const group = new THREE.Group();
  const scatter = (mesh, count, place) => {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
    let n = 0;
    for (let tries = 0; tries < count * 4 && n < count; tries++) {
      const a = rand() * Math.PI * 2, d = Math.sqrt(rand()) * (ARENA.radius + 40);
      p.set(ARENA.x + Math.cos(a) * d, 0, ARENA.z + Math.sin(a) * d);
      if (roadDistance(p.x, p.z) < 2.6 || FOOTPRINTS.some(([fx, fz, fr]) => Math.hypot(p.x - fx, p.z - fz) < fr * 0.55)) continue;
      p.y = hillHeight(p.x, p.z);
      place(p, e, s, c);
      mesh.setMatrixAt(n, m.compose(p, q.setFromEuler(e), s));
      mesh.setColorAt(n, c);
      n++;
    }
    mesh.count = n;
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  const greens = ['#4f9a45', '#63b052', '#3f8a3f', '#7cc05a'];
  scatter(new THREE.InstancedMesh(new THREE.ConeGeometry(0.1, 0.34, 4), new THREE.MeshStandardMaterial({ flatShading: true, roughness: 1 }), 3000), 3000, (p, e, s, c) => {
    p.y += 0.13; e.set((rand() - 0.5) * 0.5, rand() * 3, (rand() - 0.5) * 0.5);
    s.set(0.7 + rand() * 0.9, 0.7 + rand() * 1.1, 0.7 + rand() * 0.9);
    c.set(greens[Math.floor(rand() * greens.length)]);
  });
  const petals = ['#ffffff', '#ffe066', '#ff8fb1', '#b28dff', '#ff7a5c'];
  scatter(new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.11, 0), new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.8 }), 420), 420, (p, e, s, c) => {
    p.y += 0.28 + rand() * 0.12; e.set(rand() * 3, rand() * 3, 0);
    s.setScalar(0.8 + rand() * 0.8);
    c.set(petals[Math.floor(rand() * petals.length)]);
  });
  scatter(new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ flatShading: true, roughness: 1 }), 150), 150, (p, e, s, c) => {
    const size = 0.1 + rand() * rand() * 0.55;
    p.y += size * 0.3; e.set(rand() * 3, rand() * 3, rand() * 3);
    s.set(size * (0.7 + rand()), size * (0.5 + rand() * 0.5), size * (0.7 + rand()));
    c.set(rand() < 0.5 ? '#9a9aa6' : '#b9b6ae');
  });
  return group;
}

export function createEnvironment(scene) {
  const rand = mulberry(42);
  const dayFog = HORIZON.clone().lerp(new THREE.Color('#b4c4e0'), 0.45), spaceFog = new THREE.Color('#0a0518');
  scene.fog = new THREE.Fog(dayFog.clone(), 110, 760);

  const sky = makeSky();
  // The sun itself: a glare in the sky where the light comes from.
  const glare = makeFlare('#fff3d6', 520);
  scene.add(sky, glare, makeGround(), makeRoads(), makeMountains(rand), makePlants(rand));

  const dayAmbient = new THREE.Color('#d6e6ff'), spaceAmbient = new THREE.Color('#b080ff');
  const ambient = new THREE.HemisphereLight(dayAmbient.clone(), '#7f9a66', 1.55);
  const sun = new THREE.DirectionalLight('#fff1d8', 3.3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -75, right: 75, top: 75, bottom: -75, near: 10, far: 340 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.06;
  scene.add(ambient, sun, sun.target);

  return {
    /**
     * Blend the world toward deep space: the sky becomes the galaxy panorama and the land falls into shadow.
     * @param {number} amount 0 = daylight, 1 = deep space
     * @param {number} [bearing] compass angle (atan2(z, x)) at which the big galaxy should appear
     */
    setCosmos(amount, bearing) {
      sky.material.uniforms.cosmos.value = amount;
      // The panorama is mirrored twice around the sky, so each turn of it spans half the horizon.
      if (bearing !== undefined) sky.material.uniforms.cosmosTurn.value = GALAXY_U / 2 - bearing / (Math.PI * 2);
      scene.fog.color.lerpColors(dayFog, spaceFog, amount);
      ambient.color.lerpColors(dayAmbient, spaceAmbient, amount);
      ambient.intensity = 1.55 - 1.1 * amount;
      sun.intensity = 3.3 * (1 - 0.94 * amount);
      glare.material.opacity = 1 - amount;
    },
    /**
     * @param {THREE.Vector3} eye where the player is looking from
     * @returns {boolean} whether the shadow-casting light moved this frame
     */
    update(dt, eye) {
      // The clouds drift round: once around the horizon in about half an hour.
      sky.material.uniforms.skyTurn.value = (sky.material.uniforms.skyTurn.value + dt / 1800) % 1;
      // The sky is infinitely far away: keep it, and the sun in it, centred on the viewer.
      sky.position.copy(eye);
      glare.position.copy(eye).addScaledVector(SUN_DIR, 840);
      // Shadows are only drawn around the player. Moving the light in whole
      // steps stops shadow edges from shimmering as the player walks.
      const step = 4;
      const x = Math.round(eye.x / step) * step, z = Math.round(eye.z / step) * step;
      const moved = x !== sun.target.position.x || z !== sun.target.position.z;
      sun.target.position.set(x, 0, z);
      sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 170);
      // True when the light has moved, so the caller knows the shadows need redrawing.
      return moved;
    },
  };
}
