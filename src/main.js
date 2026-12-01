// Sunder: walk a field of stone monuments and take them apart with spells
// cast by hand gestures. This file wires input (webcam hands, pointer,
// keyboard) to the spellbook and the player, and runs the frame loop.
import * as THREE from 'three';
import { createEnvironment } from './world.js';
import { Pieces } from './pieces.js';
import { Player } from './player.js';
import { Spells } from './spells.js';
import { Particles, Overlay } from './fx.js';
import { Sfx } from './audio.js';
import { HandTracker } from './tracker.js';
import { Hand3D } from './hand3d.js';
import { GestureReader, OneEuro, BONES, cursorFromHand } from './gestures.js';
import { HandRoles, AirStick } from './hands.js';
import { Spellbook, Phase } from './spellbook.js';

const $ = (id) => document.getElementById(id);

const SPELLS = ['sunder', 'ember', 'lift', 'storm'];   // castable with the pointer; mend has its own button

const HAND_PROMPTS = {
  [Phase.NO_HAND]: 'Raise a hand in front of the camera',
  [Phase.READY]: '☝ cut  ·  ✋ ember  ·  ✌ lift  ·  🤘 storm  ·  👍 mend',
  [Phase.ARMED]: 'Pinch where the cut begins',
  [Phase.DRAWING]: 'Drag across the stone, then let go',
  [Phase.CHARGING]: 'Close your hand to throw',
  [Phase.LIFTING]: 'Move your hand to carry, drop the sign to let go',
};
const POINTER_PROMPTS = {
  sunder: 'Press and drag across a monument',
  ember: 'Hold to charge, release to throw',
  lift: 'Hold on some stone and move to carry it',
  storm: 'Click where lightning should strike',
};
// What the pointer stands in for, per selected spell: [pose while pressed, pose on release, pose otherwise].
const POINTER_POSES = {
  sunder: ['pinch', 'point', 'point'],
  ember: ['open', 'fist', 'other'],
  lift: ['victory', 'other', 'other'],
  storm: ['horns', 'other', 'other'],
};

const MIN_CUT = 0.09;          // shortest line that casts, as a fraction of the smaller screen side
const EDGE_LOOK = 0.7;         // the view turns once the hand cursor passes this fraction of the half-screen
const HAND_DEPTH = 0.75;       // metres in front of the eye where an ember forms

// --- Scene -----------------------------------------------------------------

const renderer = new THREE.WebGLRenderer({ canvas: $('scene'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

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
let pieces = null, player = null, spells = null;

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

const pointer = { x: 0, y: 0, down: false, wasDown: false, lastSeen: -Infinity, looking: false };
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
  Object.assign(pointer, { x: e.clientX, y: e.clientY, down: true, lastSeen: performance.now() });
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
  const digit = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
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
  const steer = airStick.update(mover, dt);
  const extra = { steer, moverLandmarks: hands.mover };

  if (hands.caster) {
    const g = casterReader.read(hands.caster, aspect);
    const { u, v } = cursorFromHand(g);
    inputKind = 'hand';
    return {
      present: true, kind: 'hand', landmarks: hands.caster, pose: g.pose,
      x: filterX.filter(u * window.innerWidth, dt), y: filterY.filter(v * window.innerHeight, dt), ...extra,
    };
  }
  casterReader.reset(); filterX.reset(); filterY.reset();

  const active = pointer.down || pointer.wasDown || nowMs - pointer.lastSeen < 2500;
  // With a webcam running, a resting mouse should not hold the hand prompts back.
  if (mode === 'hand' && !active) {
    inputKind = 'hand';
    return { present: false, kind: 'hand', landmarks: null, ...extra };
  }
  inputKind = 'pointer';
  const [pressed, released, idle] = POINTER_POSES[selected];
  const pose = pointer.down ? pressed : pointer.wasDown ? released : idle;
  pointer.wasDown = pointer.down;
  return { present: active, kind: 'pointer', landmarks: null, pose, x: pointer.x, y: pointer.y, ...extra };
}

// --- Spells ----------------------------------------------------------------

const view = { slowmo: 0, hitstop: 0, shake: 0, flash: 0 };
const stats = { cuts: 0, embers: 0, strikes: 0, lifts: 0, mends: 0 };
let mendFx = 0;

function flash(amount, colour = '#fff3d6') {
  if (amount <= view.flash) return;
  view.flash = amount;
  $('flash').style.background = colour;
}

const book = new Spellbook({
  minLength: () => MIN_CUT * Math.min(window.innerWidth, window.innerHeight),
  emit(event, data) {
    switch (event) {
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
          view.hitstop = 0.07; view.slowmo = 0.7; view.shake = 1;
          flash(0.55);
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
      case 'mend':
        stats.mends++;
        spells.clear();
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
  if (inputKind === 'pointer' && (book.phase === Phase.CHARGING || book.phase === Phase.LIFTING || book.phase === Phase.ARMED)) {
    if (book.phase === Phase.CHARGING) spells.chargeCancel();
    if (book.phase === Phase.LIFTING) spells.liftEnd();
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
  for (const button of spellButtons) button.classList.toggle('active', button.dataset.spell === lit);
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

function frame() {
  requestAnimationFrame(frame);
  const nowMs = performance.now();
  const dt = Math.min((nowMs - lastFrame) / 1000, 0.05);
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
  // With a hand, pushing the cursor to a screen edge turns the view that way (not while drawing a cut).
  if (input.present && input.kind === 'hand' && !drawing) {
    const nx = (book.x / window.innerWidth) * 2 - 1, ny = (book.y / window.innerHeight) * 2 - 1;
    const past = (n) => Math.sign(n) * Math.max(0, Math.abs(n) - EDGE_LOOK) / (1 - EDGE_LOOK);
    move.turn += past(nx) * 0.8;
    move.look -= past(ny) * 0.6;
  }
  move.turn = clamp1(move.turn);
  view.shake = Math.max(0, view.shake - dt * 2.2);
  player.update(mode ? dt : 0, move, view.shake);

  // A brief freeze, then slow motion, so a cut lands with weight.
  let timeScale = 1;
  if (view.hitstop > 0) { view.hitstop -= dt; timeScale = 0; }
  else if (view.slowmo > 0) { view.slowmo -= dt; timeScale = THREE.MathUtils.lerp(1, 0.28, Math.max(view.slowmo, 0) / 0.7); }

  spells.update(dt, dt * timeScale);
  pieces.update(dt, timeScale);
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
    const heat = drawing ? 1 : book.phase === Phase.ARMED ? 0.6 : book.phase === Phase.CHARGING ? 0.3 + book.charge * 0.7 : 0;
    const anchor = input.pose === 'pinch' ? 'pinch' : input.pose === 'point' ? 'tip' : 'centre';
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
    charge: book.phase === Phase.CHARGING ? book.charge : null,
    lifting: book.phase === Phase.LIFTING,
    aim: inputKind === 'pointer' ? selected : 'sunder',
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
  spells = new Spells({
    scene, camera, pieces, particles, sfx,
    shake: (amount) => { view.shake = Math.max(view.shake, amount); },
    flash,
  });
  setStatus('');
  $('btn-webcam').disabled = $('btn-mouse').disabled = false;
}).catch((error) => {
  console.error(error);
  setStatus(`The game failed to load: ${error?.message || error}`, true);
});

// Small handle for automated checks; not used by the game itself.
window.__sunder = {
  book, stats, view, tracker, select,
  /** Screen pixel of a world position, for aiming in tests. */
  screenOf(x, y, z) {
    const p = new THREE.Vector3(x, y, z).project(camera);
    return { x: (p.x + 1) / 2 * window.innerWidth, y: (1 - p.y) / 2 * window.innerHeight };
  },
  get pieces() { return pieces; }, get player() { return player; }, get spells() { return spells; }, get mode() { return mode; },
};

frame();
