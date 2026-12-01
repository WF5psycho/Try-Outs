// Sunder: walk a field of stone monuments and take them apart with spells
// cast by hand gestures. This file wires input (webcam hands, pointer,
// keyboard) to the spellbook and the player, and runs the frame loop.
import * as THREE from 'three';
import { createEnvironment } from './world.js';
import { Pieces } from './pieces.js';
import { Player } from './player.js';
import { Spells } from './spells.js';
import { Cataclysms } from './cataclysms.js';
import { addStatue } from './props.js';
import { Particles, Overlay } from './fx.js';
import { Sfx } from './audio.js';
import { HandTracker } from './tracker.js';
import { Hand3D } from './hand3d.js';
import { GestureReader, OneEuro, BONES, cursorFromHand } from './gestures.js';
import { HandRoles, AirStick, combinedPose, handsTogether } from './hands.js';
import { HeadLook } from './gaze.js';
import { Progress } from './progress.js';
import { ARENA } from './world.js';
import { Spellbook, Phase } from './spellbook.js';

const $ = (id) => document.getElementById(id);

// Castable with the pointer, in key order 1-9 then 0. Mend has its own button.
const SPELLS = ['sunder', 'ember', 'lift', 'storm', 'meteor', 'stasis', 'singularity', 'lance', 'rapture', 'tempest'];

const HAND_PROMPTS = {
  [Phase.NO_HAND]: 'Raise a hand in front of the camera',
  [Phase.READY]: 'Make a sign to cast  ·  two hands together for the big ones  ·  ? for the list',
  [Phase.ARMED]: 'Pinch where the cut begins',
  [Phase.DRAWING]: 'Drag across the stone, then let go',
  [Phase.CHARGING]: 'Close your hand to throw',
  [Phase.LIFTING]: 'Move your hand to carry, drop the sign to let go',
  [Phase.GATHERING]: 'Close both hands to release the singularity',
  [Phase.BEAMING]: 'Sweep the beam across the stone',
};
const POINTER_PROMPTS = {
  sunder: 'Press and drag across a monument',
  ember: 'Hold to charge, release to throw',
  lift: 'Hold on some stone and move to carry it',
  storm: 'Click where lightning should strike',
  meteor: 'Click where the meteor should land',
  stasis: 'Click to stop time for the stone',
  singularity: 'Hold to gather a black hole, release to open it there',
  lance: 'Hold and sweep the beam across the stone',
  rapture: 'Click to make everything there fall upward',
  tempest: 'Click to call a lightning storm',
};
// What the pointer stands in for, per selected spell: [pose while pressed, pose on release, pose otherwise].
const POINTER_POSES = {
  sunder: ['pinch', 'point', 'point'],
  ember: ['open', 'fist', 'other'],
  lift: ['victory', 'other', 'other'],
  storm: ['horns', 'other', 'other'],
  meteor: ['three', 'other', 'other'],
  stasis: ['pinky', 'other', 'other'],
  singularity: ['both-open', 'fist', 'other'],
  lance: ['both-point', 'other', 'other'],
  rapture: ['both-victory', 'other', 'other'],
  tempest: ['both-horns', 'other', 'other'],
};

const MIN_CUT = 0.09;          // shortest line that casts, as a fraction of the smaller screen side
const EDGE_LOOK = 0.7;         // the view turns once the hand cursor passes this fraction of the half-screen
const HAND_DEPTH = 0.75;       // metres in front of the eye where an ember forms
const STASIS_TIME = 6;         // seconds a stasis holds the stone still
const BASE_PITCH = 0.1;        // resting view tilt, radians

// CSS filters that turn a frame into an anime-style impact frame, as [seconds, filter] steps.
const IMPACT_FRAMES = {
  light: [[0.06, 'invert(1) grayscale(1) contrast(5)']],
  heavy: [
    [0.07, 'invert(1) grayscale(1) contrast(7)'],
    [0.06, 'grayscale(1) contrast(7) brightness(1.3)'],
    [0.07, 'invert(1) hue-rotate(180deg) saturate(3) contrast(1.5)'],
    [0.05, 'grayscale(1) contrast(7) brightness(1.3)'],
  ],
};

// --- Scene -----------------------------------------------------------------

const renderer = new THREE.WebGLRenderer({ canvas: $('scene'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.05, 2500);
camera.position.set(0, 1.75, 0);
camera.rotation.set(0.1, 0, 0, 'YXZ');
scene.add(camera);

const environment = createEnvironment(scene);
const particles = new Particles(scene, 2400);
const overlay = new Overlay($('overlay'));
const sfx = new Sfx();
const hand3d = new Hand3D(camera);
const tracker = new HandTracker($('video'));
const roles = new HandRoles(), airStick = new AirStick();
const casterReader = new GestureReader(), moverReader = new GestureReader();
const filterX = new OneEuro(), filterY = new OneEuro();
const headLook = new HeadLook();
const progress = new Progress();
let pieces = null, player = null, spells = null, cataclysms = null;
let eyesOn = true;             // the view follows the player's head and eyes (webcam only)
let flashesOn = true;          // impact frames and screen flashes

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // Keep a wide enough horizontal view on portrait screens.
  const minHorizontal = THREE.MathUtils.degToRad(70);
  const vertical = 2 * Math.atan(Math.tan(minHorizontal / 2) / camera.aspect);
  camera.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(vertical), 62, 105);
  camera.updateProjectionMatrix();
  particles.setViewportHeight(h * renderer.getPixelRatio() / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)));
  overlay.resize();
}
window.addEventListener('resize', resize);
resize();

/** World direction through a screen pixel. */
function ray(px, py) {
  const ndc = new THREE.Vector3((px / window.innerWidth) * 2 - 1, -(py / window.innerHeight) * 2 + 1, 0.5);
  return ndc.unproject(camera).sub(camera.position).normalize();
}
/** A point just in front of the eye, under a screen pixel: where the casting hand "is" in the world. */
const handPoint = (px, py) => camera.position.clone().addScaledVector(ray(px, py), HAND_DEPTH);

// --- Input: pointer, keyboard, on-screen stick -----------------------------

// `pressed` latches a press until a frame has seen it, so a click shorter than one frame still casts.
const pointer = { x: 0, y: 0, down: false, pressed: false, wasDown: false, lastSeen: -Infinity, looking: false };
const keys = new Set();
const stick = { forward: 0, turn: 0 };
let mode = null;               // 'hand' or 'pointer' once the game has started
let inputKind = 'pointer';     // which source drove the most recent frame
let selected = 'sunder';       // spell the pointer casts

const canvas = $('scene');
canvas.addEventListener('pointerdown', (e) => {
  if (!mode) return;
  canvas.setPointerCapture(e.pointerId);
  if (e.button === 2) { pointer.looking = true; return; }
  if (e.button !== 0) return;
  Object.assign(pointer, { x: e.clientX, y: e.clientY, down: true, pressed: true, lastSeen: performance.now() });
});
canvas.addEventListener('pointermove', (e) => {
  if (pointer.looking && player) {
    // Right-button drag looks around.
    player.yaw -= e.movementX * 0.0035;
    player.pitch = THREE.MathUtils.clamp(player.pitch - e.movementY * 0.003, -0.55, 0.85);
    return;
  }
  Object.assign(pointer, { x: e.clientX, y: e.clientY, lastSeen: performance.now() });
});
const pointerUp = (e) => { if (e.button === 2) pointer.looking = false; else pointer.down = false; };
canvas.addEventListener('pointerup', pointerUp);
canvas.addEventListener('pointercancel', () => { pointer.down = pointer.looking = false; });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// On-screen stick: push up/down to walk, left/right to turn.
const stickEl = $('stick'), knobEl = $('stick-knob');
function stickMove(e) {
  const box = stickEl.getBoundingClientRect(), reach = box.width / 2;
  let dx = (e.clientX - box.left - reach) / reach, dy = (e.clientY - box.top - reach) / reach;
  const length = Math.hypot(dx, dy);
  if (length > 1) { dx /= length; dy /= length; }
  stick.turn = Math.abs(dx) < 0.15 ? 0 : dx;
  stick.forward = Math.abs(dy) < 0.15 ? 0 : -dy;
  knobEl.style.transform = `translate(${dx * reach * 0.6}px, ${dy * reach * 0.6}px)`;
}
function stickRelease() {
  stick.forward = stick.turn = 0;
  knobEl.style.transform = '';
}
stickEl.addEventListener('pointerdown', (e) => { stickEl.setPointerCapture(e.pointerId); stickMove(e); });
stickEl.addEventListener('pointermove', (e) => { if (stickEl.hasPointerCapture(e.pointerId)) stickMove(e); });
stickEl.addEventListener('pointerup', stickRelease);
stickEl.addEventListener('pointercancel', stickRelease);

window.addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (!mode || e.repeat) return;
  if (e.code === 'KeyR') book.mend();
  if (e.code === 'KeyM') toggleSound();
  if (e.code === 'KeyC') headLook.recenter();
  const digit = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'].indexOf(e.code);
  if (digit >= 0) select(SPELLS[digit]);
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

const held = (...codes) => codes.some(code => keys.has(code)) ? 1 : 0;

/** One frame of casting input, whatever the source, plus what the steering hand asks for. */
function readInput(nowMs, dt) {
  const hands = mode === 'hand' ? roles.assign(tracker.detect(nowMs), dt) : { caster: null, mover: null };
  const aspect = tracker.aspect;
  const mover = hands.mover ? moverReader.read(hands.mover, aspect) : null;
  if (!hands.mover) moverReader.reset();
  const caster = hands.caster ? casterReader.read(hands.caster, aspect) : null;
  // Two hands close together in the same pose cast as one; then the second hand is not steering.
  const combined = caster ? combinedPose(caster, mover, aspect) : null;
  const steer = airStick.update(handsTogether(caster, mover, aspect) ? null : mover, dt);
  const extra = { steer, moverLandmarks: hands.mover };

  if (caster) {
    let { u, v } = cursorFromHand(caster);
    if (combined.paired) {
      // A two-hand spell aims from between the hands.
      const other = cursorFromHand(mover);
      u = (u + other.u) / 2; v = (v + other.v) / 2;
    }
    inputKind = 'hand';
    return {
      present: true, kind: 'hand', landmarks: hands.caster, pose: combined.pose, handPose: caster.pose,
      x: filterX.filter(u * window.innerWidth, dt), y: filterY.filter(v * window.innerHeight, dt), ...extra,
    };
  }
  casterReader.reset(); filterX.reset(); filterY.reset();

  const down = pointer.down || pointer.pressed;
  pointer.pressed = false;
  const active = down || pointer.wasDown || nowMs - pointer.lastSeen < 2500;
  // With a webcam running, a resting mouse should not hold the hand prompts back.
  if (mode === 'hand' && !active) {
    inputKind = 'hand';
    return { present: false, kind: 'hand', landmarks: null, ...extra };
  }
  inputKind = 'pointer';
  const [pressed, released, idle] = POINTER_POSES[selected];
  const pose = down ? pressed : pointer.wasDown ? released : idle;
  pointer.wasDown = down;
  return { present: active, kind: 'pointer', landmarks: null, pose, x: pointer.x, y: pointer.y, ...extra };
}

// --- Spells ----------------------------------------------------------------

const view = {
  slowmo: 0, hitstop: 0, shake: 0, flash: 0,
  stasis: 0,                    // seconds of stopped time left
  frames: [], frameTime: 0,     // impact frames still to show, and seconds into the current one
  cosmos: null,                 // { t, bearing } while the universe is showing
};
const stats = { cuts: 0, embers: 0, strikes: 0, lifts: 0, mends: 0, meteors: 0, stases: 0, singularities: 0, lances: 0, raptures: 0, tempests: 0, universes: 0 };
let mendFx = 0;
let freedCounted = 0;          // pieces.freed already turned into experience

function flash(amount, colour = '#fff3d6') {
  if (!flashesOn) amount *= 0.25;
  if (amount <= view.flash) return;
  view.flash = amount;
  $('flash').style.background = colour;
}

/** Screen pixel of a world position. */
function screenOf(point) {
  const p = point.clone().project(camera);
  return { x: (p.x + 1) / 2 * window.innerWidth, y: (1 - p.y) / 2 * window.innerHeight };
}

/** A hit that deserves impact frames: a freeze, a few stylised frames, and speed lines toward it. */
function impact(kind, point) {
  view.hitstop = Math.max(view.hitstop, kind === 'heavy' ? 0.22 : 0.06);
  if (!flashesOn) return;
  view.frames = IMPACT_FRAMES[kind].map(step => [...step]);
  view.frameTime = 0;
  const at = screenOf(point);
  overlay.burstLines(at.x, at.y, kind === 'heavy' ? 0.45 : 0.16, kind !== 'heavy');
}

/** A singularity collapsed: for a few seconds the sky is the whole universe. */
function showUniverse(centre) {
  stats.universes++;
  view.cosmos = { t: 0, bearing: Math.atan2(centre.z - camera.position.z, centre.x - camera.position.x) };
  view.slowmo = 0.7;
  impact('heavy', centre);
  flash(0.7, '#ffffff');
  if (!sfx.play('universe', 1)) sfx.boom(1, 1);
}

// What a spell event costs when it actually goes off.
const PAID_ON = {
  cut: 'sunder', launch: 'ember', 'lift-start': 'lift', strike: 'storm', meteor: 'meteor', stasis: 'stasis',
  tempest: 'tempest', rapture: 'rapture', singularity: 'singularity', 'lance-start': 'lance',
};

const book = new Spellbook({
  minLength: () => MIN_CUT * Math.min(window.innerWidth, window.innerHeight),
  allow: (spell) => progress.canAfford(spell),
  emit(event, data) {
    if (PAID_ON[event]) progress.spend(PAID_ON[event]);
    switch (event) {
      case 'denied':
        toast(`Not enough mana for ${data.spell[0].toUpperCase()}${data.spell.slice(1)}`);
        sfx.fizzle();
        break;
      case 'arm':
        if (inputKind === 'hand') sfx.arm();
        break;
      case 'draw': {
        const reach = Math.hypot(data.end.x - data.start.x, data.end.y - data.start.y) / Math.hypot(window.innerWidth, window.innerHeight);
        sfx.drawing(Math.min(reach * 2, 1));
        break;
      }
      case 'idle': sfx.stopDrawing(); break;
      case 'fizzle': sfx.fizzle(); break;
      case 'cut': {
        const { start, end } = data;
        const cuts = pieces.cut(camera.position.clone(), ray(start.x, start.y), ray(end.x, end.y));
        const hit = cuts.length > 0;
        for (const p of cuts) particles.cutBurst(p);
        overlay.flash(start.x, start.y, end.x, end.y, hit);
        sfx.slash(hit);
        if (hit) {
          stats.cuts++;
          view.slowmo = 0.7; view.shake = 1;
          flash(0.55);
          impact('light', cuts[0]);
        }
        break;
      }
      case 'charge': spells.charge(data.power, handPoint(data.x, data.y)); break;
      case 'charge-cancel': spells.chargeCancel(); break;
      case 'launch':
        stats.embers++;
        spells.launch(data.power, handPoint(data.x, data.y), ray(data.x, data.y));
        break;
      case 'lift-start':
        stats.lifts++;
        spells.liftStart(camera.position, ray(data.x, data.y));
        break;
      case 'lift': spells.liftAim(camera.position, ray(data.x, data.y)); break;
      case 'lift-end': spells.liftEnd(); break;
      case 'strike':
        stats.strikes++;
        spells.strike(camera.position, ray(data.x, data.y));
        break;
      case 'meteor':
        stats.meteors++;
        cataclysms.callMeteor(camera.position, ray(data.x, data.y));
        break;
      case 'stasis':
        stats.stases++;
        view.stasis = STASIS_TIME;
        flash(0.45, '#bcd6ff');
        if (!sfx.play('stasis', 0.9)) sfx.fizzle();
        break;
      case 'tempest':
        stats.tempests++;
        cataclysms.callTempest(camera.position, ray(data.x, data.y));
        break;
      case 'rapture':
        stats.raptures++;
        cataclysms.callRapture(camera.position, ray(data.x, data.y));
        break;
      case 'gather': cataclysms.gather(data.power, handPoint(data.x, data.y)); break;
      case 'gather-cancel': cataclysms.gatherCancel(); break;
      case 'singularity':
        stats.singularities++;
        cataclysms.releaseSingularity(data.power, handPoint(data.x, data.y), ray(data.x, data.y));
        break;
      case 'lance-start':
        stats.lances++;
        cataclysms.lanceStart(camera.position, ray(data.x, data.y));
        break;
      case 'lance': cataclysms.lanceAim(camera.position, ray(data.x, data.y)); break;
      case 'lance-end': cataclysms.lanceEnd(); break;
      case 'mend':
        stats.mends++;
        spells.clear();
        cataclysms.clear();
        view.stasis = 0;
        pieces.rebuild(true);
        mendFx = 1.6;
        sfx.mend();
        flash(0.25, '#c9fff4');
        break;
    }
  },
});

function select(spell) {
  selected = spell;
  // Switching spells mid-cast with the pointer drops whatever was held.
  const holding = [Phase.CHARGING, Phase.LIFTING, Phase.ARMED, Phase.GATHERING, Phase.BEAMING].includes(book.phase);
  if (inputKind === 'pointer' && holding) {
    if (book.phase === Phase.CHARGING) spells.chargeCancel();
    if (book.phase === Phase.LIFTING) spells.liftEnd();
    if (book.phase === Phase.GATHERING) cataclysms.gatherCancel();
    if (book.phase === Phase.BEAMING) cataclysms.lanceEnd();
    book.setPhase(Phase.READY);
  }
}

// --- HUD -------------------------------------------------------------------

const promptText = $('prompt-text');
const spellButtons = [...document.querySelectorAll('#spells .spell')];
let shownPrompt = '';

for (const button of spellButtons) {
  button.addEventListener('click', () => {
    const spell = button.dataset.spell;
    if (spell === 'mend') book.mend(); else select(spell);
  });
}

function updateHud() {
  const text = inputKind === 'hand' ? (HAND_PROMPTS[book.phase] || HAND_PROMPTS[Phase.READY]) : POINTER_PROMPTS[selected];
  if (text !== shownPrompt) { promptText.textContent = text; shownPrompt = text; }
  // With hands the bar shows what is being cast; with the pointer it shows what is selected.
  const lit = mendFx > 0 ? 'mend' : inputKind === 'hand' ? book.activeSpell : (book.activeSpell === 'mend' ? 'mend' : selected);
  for (const button of spellButtons) {
    button.classList.toggle('active', button.dataset.spell === lit);
    button.classList.toggle('broke', !progress.canAfford(button.dataset.spell));
  }
  $('mana-fill').style.width = `${progress.manaFraction * 100}%`;
  $('mana-text').textContent = `${Math.floor(progress.mana)} / ${progress.maxMana}`;
  $('xp-fill').style.width = `${progress.xpFraction * 100}%`;
  $('level').textContent = progress.level;
}

let toastTimer = 0;
/** A short message in the middle of the screen. */
function toast(text, good = false) {
  const el = $('toast');
  el.textContent = text;
  el.classList.toggle('good', good);
  el.hidden = false;
  toastTimer = good ? 2.6 : 1.4;
}

const mapCanvas = $('minimap'), mapCtx = mapCanvas.getContext('2d');
const MAP_RANGE = 70;          // metres from the player to the edge of the minimap
let mapTimer = 0;

/** The minimap: what still stands, turned so the way the player faces is up. */
function drawMinimap() {
  const size = mapCanvas.width, half = size / 2, scale = half / MAP_RANGE;
  mapCtx.clearRect(0, 0, size, size);
  mapCtx.save();
  mapCtx.beginPath(); mapCtx.arc(half, half, half, 0, Math.PI * 2); mapCtx.clip();
  mapCtx.fillStyle = 'rgba(58, 110, 60, 0.85)';
  mapCtx.fillRect(0, 0, size, size);
  mapCtx.translate(half, half);
  mapCtx.rotate(player.yaw);
  mapCtx.translate(-player.position.x * scale, -player.position.z * scale);
  // The edge of the land.
  mapCtx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
  mapCtx.lineWidth = 3;
  mapCtx.beginPath(); mapCtx.arc(ARENA.x * scale, ARENA.z * scale, ARENA.radius * scale, 0, Math.PI * 2); mapCtx.stroke();
  const colours = { stone: '#d9d9e2', plaster: '#f2e8cf', wood: '#b07a48', roof: '#c2513f', plain: '#2f7a3a' };
  for (const piece of pieces.list) {
    if (!piece.fixed) continue;
    const p = piece.mesh.position, r = Math.max(piece.mesh.geometry.boundingSphere.radius * 0.55 * scale, 2);
    if (Math.hypot(p.x - player.position.x, p.z - player.position.z) > MAP_RANGE + 12) continue;
    mapCtx.fillStyle = colours[piece.solid.kind] || colours.plain;
    mapCtx.fillRect(p.x * scale - r, p.z * scale - r, r * 2, r * 2);
  }
  mapCtx.restore();
  // The player: an arrow in the middle, always pointing up.
  mapCtx.fillStyle = '#ffd24a';
  mapCtx.strokeStyle = '#000000';
  mapCtx.lineWidth = 2;
  mapCtx.beginPath();
  mapCtx.moveTo(half, half - 13); mapCtx.lineTo(half + 9, half + 10); mapCtx.lineTo(half, half + 4); mapCtx.lineTo(half - 9, half + 10);
  mapCtx.closePath(); mapCtx.stroke(); mapCtx.fill();
}

const camCanvas = $('cam-overlay'), camCtx = camCanvas.getContext('2d');

function drawSkeleton(lm, colour, w, h) {
  camCtx.strokeStyle = colour;
  camCtx.beginPath();
  for (const [a, b] of BONES) {
    camCtx.moveTo(lm[a].x * w, lm[a].y * h);
    camCtx.lineTo(lm[b].x * w, lm[b].y * h);
  }
  camCtx.stroke();
}

function drawCamOverlay(input) {
  const video = $('video');
  if (video.videoWidth && camCanvas.width !== video.videoWidth) {
    camCanvas.width = video.videoWidth; camCanvas.height = video.videoHeight;
    $('cam').style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
  }
  const w = camCanvas.width, h = camCanvas.height;
  camCtx.clearRect(0, 0, w, h);
  camCtx.lineWidth = Math.max(w / 160, 2);
  camCtx.lineCap = 'round';
  if (input.landmarks) {
    const hot = book.phase !== Phase.READY && book.phase !== Phase.NO_HAND && book.phase !== Phase.COOLDOWN;
    drawSkeleton(input.landmarks, hot ? '#ffb347' : '#5eead4', w, h);
  }
  if (view.gaze && eyesOn) {
    // Head tracking: a bar at the top showing which way the view is being turned.
    camCtx.fillStyle = view.gaze.tracking ? '#5eead4' : 'rgba(255, 255, 255, 0.5)';
    // The preview is mirrored, so "turn right" is drawn toward the image's left.
    camCtx.fillRect(w / 2 - view.gaze.turn * w * 0.3 - w * 0.02, h * 0.03, w * 0.04, h * 0.03);
    camCtx.fillRect(w * 0.2, h * 0.042, w * 0.6, h * 0.006);
  }
  if (input.moverLandmarks) {
    drawSkeleton(input.moverLandmarks, 'rgba(255, 255, 255, 0.75)', w, h);
    if (airStick.active) {
      // The air stick: a ring where the hand closed, and a line to where it is now.
      const a = airStick.anchor, c = input.moverLandmarks[9];
      camCtx.strokeStyle = '#ffffff';
      camCtx.beginPath(); camCtx.arc(a.x * w, a.y * h, w * 0.05, 0, Math.PI * 2);
      camCtx.moveTo(a.x * w, a.y * h); camCtx.lineTo(c.x * w, c.y * h);
      camCtx.stroke();
    }
  }
}

// --- Frame loop ------------------------------------------------------------

let lastFrame = performance.now();
const clamp1 = (n) => Math.min(1, Math.max(-1, n));

// If the game runs slowly, trade sharpness and then shadows for speed. Each step is taken once.
const quality = { smoothed: 1 / 60, slowFor: 0, step: 0 };
function watchFrameRate(rawDt) {
  quality.smoothed += (rawDt - quality.smoothed) * 0.05;
  quality.slowFor = quality.smoothed > 1 / 28 ? quality.slowFor + rawDt : 0;
  if (quality.slowFor < 3 || quality.step >= 2) return;
  quality.slowFor = 0;
  quality.step++;
  if (quality.step === 1 && renderer.getPixelRatio() > 1) {
    renderer.setPixelRatio(1);
    resize();
  } else {
    quality.step = 2;
    renderer.shadowMap.enabled = false;
    scene.traverse((node) => { if (node.material) node.material.needsUpdate = true; });
  }
}

function frame() {
  requestAnimationFrame(frame);
  const nowMs = performance.now();
  const dt = Math.min((nowMs - lastFrame) / 1000, 0.05);
  if (mode && document.visibilityState === 'visible') watchFrameRate(Math.min((nowMs - lastFrame) / 1000, 0.25));
  lastFrame = nowMs;
  if (!pieces) { renderer.render(scene, camera); return; }

  const input = mode ? readInput(nowMs, dt) : { present: false, kind: 'pointer', landmarks: null, steer: { forward: 0, turn: 0 } };
  if (mode) book.update(input, dt);
  const drawing = book.phase === Phase.DRAWING;

  // Walking: keys, the on-screen stick and the steering hand all add up.
  const move = {
    forward: clamp1(held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown') + stick.forward + input.steer.forward),
    strafe: clamp1(held('KeyD') - held('KeyA')),
    turn: held('KeyE', 'ArrowRight') - held('KeyQ', 'ArrowLeft') + stick.turn + input.steer.turn,
    look: 0,
    run: keys.has('ShiftLeft') || keys.has('ShiftRight'),
  };
  // Where I look, you look: the head and eyes steer the view (not while drawing a cut, so the line stays put).
  const face = mode === 'hand' && eyesOn ? tracker.detectFace(nowMs) : null;
  const gaze = headLook.update(face, dt);
  view.gaze = gaze;
  if (gaze.tracking && !drawing) {
    move.turn += gaze.turn * 0.85;
    move.look += THREE.MathUtils.clamp((BASE_PITCH + gaze.pitch - player.pitch) * 4, -1, 1);
  }
  // Without head tracking, pushing the hand cursor to a screen edge turns the view that way.
  if (input.present && input.kind === 'hand' && !drawing && !gaze.tracking) {
    const nx = (book.x / window.innerWidth) * 2 - 1, ny = (book.y / window.innerHeight) * 2 - 1;
    const past = (n) => Math.sign(n) * Math.max(0, Math.abs(n) - EDGE_LOOK) / (1 - EDGE_LOOK);
    move.turn += past(nx) * 0.8;
    move.look -= past(ny) * 0.6;
  }
  move.turn = clamp1(move.turn);
  view.shake = Math.max(0, view.shake - dt * 2.2);
  player.update(mode ? dt : 0, move, view.shake);

  // A brief freeze, then slow motion, so a hit lands with weight.
  let timeScale = 1;
  if (view.hitstop > 0) { view.hitstop -= dt; timeScale = 0; }
  else if (view.slowmo > 0) { view.slowmo -= dt; timeScale = THREE.MathUtils.lerp(1, 0.28, Math.max(view.slowmo, 0) / 0.7); }

  // Mana: held spells drain it and end when it runs out; otherwise it comes back.
  const draining = book.phase === Phase.LIFTING ? 'lift' : book.phase === Phase.BEAMING ? 'lance' : null;
  if (draining && !progress.drain(draining, dt)) { book.interrupt(); toast('Out of mana'); }
  progress.regen(dt, Boolean(draining));

  // Stasis stops the stone, not the caster: spells still fly and land, and
  // everything they did to the stone happens at once when time resumes.
  const wasStopped = view.stasis > 0;
  view.stasis = Math.max(0, view.stasis - dt);
  if (wasStopped && view.stasis === 0) { flash(0.35, '#ffffff'); view.shake = Math.max(view.shake, 0.5); }

  spells.update(dt, dt * timeScale);
  cataclysms.update(dt, dt * timeScale);
  pieces.update(dt, view.stasis > 0 ? 0 : timeScale);

  // Experience for everything knocked loose since the last frame (cuts made by the spellbook included).
  const broken = pieces.freed - freedCounted;
  freedCounted = pieces.freed;
  if (broken > 0 && progress.reward(broken) > 0) {
    toast(`Level ${progress.level}`, true);
    sfx.arm();
    flash(0.3, '#ffe9b0');
  }
  if (toastTimer > 0) { toastTimer -= dt; if (toastTimer <= 0) $('toast').hidden = true; }
  mapTimer -= dt;
  if (mode && mapTimer <= 0) { mapTimer = 0.15; drawMinimap(); }

  // The universe: fades in fast, holds, fades out.
  if (view.cosmos) {
    const c = view.cosmos;
    c.t += dt;
    const amount = c.t < 0.2 ? c.t / 0.2 : c.t < 2.6 ? 1 : Math.max(0, 1 - (c.t - 2.6) / 1.3);
    environment.setCosmos(amount, c.bearing);
    if (c.t >= 3.9) { environment.setCosmos(0); view.cosmos = null; }
  }

  // Impact frames, then whatever standing filter applies (stasis drains the colour).
  let filter = view.stasis > 0 ? 'saturate(0.25) contrast(1.1) brightness(0.95)' : '';
  if (view.frames.length) {
    view.frameTime += dt;
    if (view.frameTime >= view.frames[0][0]) { view.frames.shift(); view.frameTime = 0; }
    if (view.frames.length) filter = view.frames[0][1];
  }
  if (canvas.style.filter !== filter) canvas.style.filter = filter;
  for (const hit of pieces.impacts) {
    particles.impactDust(hit, hit.strength);
    const nearness = THREE.MathUtils.clamp(1 - Math.hypot(hit.x - camera.position.x, hit.z - camera.position.z) / 90, 0, 1);
    sfx.thud(hit.strength * nearness);
    view.shake = Math.max(view.shake, hit.strength * 0.5 * nearness);
  }
  if (mendFx > 0) {
    mendFx -= dt;
    for (let i = 0; i < 10; i++) {
      const piece = pieces.list[Math.floor(Math.random() * pieces.list.length)];
      if (piece) particles.mendMotes(piece.mesh.position);
    }
  }
  particles.update(dt * Math.max(timeScale, 0.15));
  environment.update(dt, camera.position);

  if (input.landmarks) {
    const ndcX = (book.x / window.innerWidth) * 2 - 1, ndcY = -(book.y / window.innerHeight) * 2 + 1;
    const charging = book.phase === Phase.CHARGING || book.phase === Phase.GATHERING;
    const heat = drawing || book.phase === Phase.BEAMING ? 1 : book.phase === Phase.ARMED ? 0.6 : charging ? 0.3 + book.charge * 0.7 : 0;
    const anchor = input.handPose === 'pinch' ? 'pinch' : input.handPose === 'point' ? 'tip' : 'centre';
    hand3d.update(input.landmarks, tracker.aspect, ndcX, ndcY, anchor, heat, dt);
  } else {
    hand3d.hide();
  }

  view.flash = Math.max(0, view.flash - dt * 2.4);
  $('flash').style.opacity = view.flash.toFixed(3);

  overlay.draw({
    present: mode !== null && (input.present || drawing),
    x: drawing ? book.end.x : book.x, y: drawing ? book.end.y : book.y,
    armed: book.phase === Phase.ARMED,
    line: drawing ? book.start : null,
    mend: book.mendProgress,
    charge: book.phase === Phase.CHARGING || book.phase === Phase.GATHERING ? book.charge : null,
    lifting: book.phase === Phase.LIFTING,
    aim: inputKind === 'pointer' ? selected : 'sunder',
    stasis: view.stasis / STASIS_TIME,
  }, dt);
  if (mode === 'hand') drawCamOverlay(input);
  if (mode) updateHud();

  renderer.render(scene, camera);
}

// --- Start screen and buttons ----------------------------------------------

const status = $('status');
function setStatus(text, isError = false) {
  status.textContent = text;
  status.classList.toggle('error', isError);
}

function begin(chosen) {
  mode = chosen;
  inputKind = chosen;
  $('start').hidden = true;
  $('hud').hidden = false;
  $('cam').hidden = chosen !== 'hand';
  document.body.dataset.mode = chosen;
  book.setPhase(Phase.NO_HAND);
  // Announce the zone, as on arriving somewhere new.
  $('zone').hidden = false;
  setTimeout(() => { $('zone').hidden = true; }, 4600);
}

$('btn-webcam').addEventListener('click', async () => {
  sfx.unlock();
  if (mode === 'hand') { $('start').hidden = true; return; }
  $('btn-webcam').disabled = $('btn-mouse').disabled = true;
  try {
    await tracker.start(setStatus);
    begin('hand');
  } catch (error) {
    console.error(error);
    tracker.stop();
    const denied = error && (error.name === 'NotAllowedError' || error.name === 'SecurityError');
    const missing = error && (error.name === 'NotFoundError' || error.name === 'OverconstrainedError');
    setStatus(denied ? 'Camera access was blocked. Allow it in the browser, or play with the mouse.'
      : missing ? 'No camera found. You can play with the mouse instead.'
      : `Could not start hand tracking: ${error?.message || error}`, true);
    $('btn-webcam').disabled = $('btn-mouse').disabled = false;
  }
});

$('btn-mouse').addEventListener('click', () => {
  sfx.unlock();
  if (mode) $('start').hidden = true; else begin('pointer');
});

$('btn-sound').addEventListener('click', toggleSound);
$('btn-eyes').addEventListener('click', () => {
  eyesOn = !eyesOn;
  if (eyesOn) headLook.recenter();
  $('btn-eyes').textContent = eyesOn ? 'Eyes on' : 'Eyes off';
  $('btn-eyes').setAttribute('aria-pressed', String(eyesOn));
});
$('btn-center').addEventListener('click', () => headLook.recenter());
$('btn-flashes').addEventListener('click', () => {
  flashesOn = !flashesOn;
  $('btn-flashes').textContent = flashesOn ? 'Flashes on' : 'Flashes off';
  $('btn-flashes').setAttribute('aria-pressed', String(flashesOn));
});
$('btn-help').addEventListener('click', () => {
  // Reopen the instructions. The game keeps running with its current input.
  setStatus('');
  $('btn-webcam').textContent = mode === 'hand' ? 'Back to the game' : 'Switch to webcam';
  $('btn-mouse').textContent = 'Back to the game';
  $('btn-mouse').hidden = mode === 'hand';
  $('start').hidden = false;
});

function toggleSound() {
  sfx.setMuted(!sfx.muted);
  $('btn-sound').textContent = sfx.muted ? 'Sound off' : 'Sound on';
  $('btn-sound').setAttribute('aria-pressed', String(!sfx.muted));
}

Pieces.create(scene).then((created) => {
  pieces = created;
  player = new Player(pieces.world, camera);
  addStatue(scene, pieces.world, { x: 0, z: -15 });
  const shake = (amount) => { view.shake = Math.max(view.shake, amount); };
  spells = new Spells({ scene, camera, pieces, particles, sfx, shake, flash, impact });
  cataclysms = new Cataclysms({ scene, camera, pieces, particles, sfx, spells, shake, flash, impact, onUniverse: showUniverse });
  setStatus('');
  $('btn-webcam').disabled = $('btn-mouse').disabled = false;
}).catch((error) => {
  console.error(error);
  setStatus(`The game failed to load: ${error?.message || error}`, true);
});

// Small handle for automated checks; not used by the game itself.
window.__sunder = {
  book, stats, view, tracker, select, headLook, progress, quality,
  get cataclysms() { return cataclysms; },
  /** Screen pixel of a world position, for aiming in tests. */
  screenOf(x, y, z) {
    return screenOf(new THREE.Vector3(x, y, z));
  },
  get pieces() { return pieces; }, get player() { return player; }, get spells() { return spells; }, get mode() { return mode; },
};

frame();
