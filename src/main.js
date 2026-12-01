// Sunder: point, pinch, drag and let go to cut stone monuments in two.
// This file wires input (webcam hand or pointer) to the casting state machine
// and runs the frame loop.
import * as THREE from 'three';
import { createEnvironment } from './world.js';
import { Pieces } from './pieces.js';
import { Particles, Overlay } from './fx.js';
import { Sfx } from './audio.js';
import { HandTracker } from './tracker.js';
import { Hand3D } from './hand3d.js';
import { GestureReader, OneEuro, BONES, cursorFromHand } from './gestures.js';
import { Caster, Phase } from './caster.js';

const $ = (id) => document.getElementById(id);

const PROMPTS = {
  hand: {
    [Phase.NO_HAND]: 'Raise a hand in front of the camera',
    [Phase.READY]: 'Point one finger to summon the blade',
    [Phase.ARMED]: 'Pinch where the cut begins',
    [Phase.DRAWING]: 'Drag across the stone, then let go',
    [Phase.COOLDOWN]: 'Point again for another cut',
  },
  pointer: {
    [Phase.NO_HAND]: 'Press and drag across a monument',
    [Phase.READY]: 'Press and drag across a monument',
    [Phase.ARMED]: 'Press and drag across a monument',
    [Phase.DRAWING]: 'Drag across the stone, then let go',
    [Phase.COOLDOWN]: 'Drag again for another cut',
  },
};

const MIN_CUT = 0.09;          // shortest line that casts, as a fraction of the smaller screen side

// --- Scene -----------------------------------------------------------------

const renderer = new THREE.WebGLRenderer({ canvas: $('scene'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.05, 2000);
camera.position.set(0, 1.75, 0);
camera.lookAt(0, 5.2, -32);
const baseQuat = camera.quaternion.clone();
scene.add(camera);

const environment = createEnvironment(scene);
const particles = new Particles(scene);
const overlay = new Overlay($('overlay'));
const sfx = new Sfx();
const hand3d = new Hand3D(camera);
const tracker = new HandTracker($('video'));
const reader = new GestureReader();
const filterX = new OneEuro(), filterY = new OneEuro();
let pieces = null;

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // Keep a wide enough horizontal view on portrait screens so the monuments stay in frame.
  const minHorizontal = THREE.MathUtils.degToRad(70);
  const vertical = 2 * Math.atan(Math.tan(minHorizontal / 2) / camera.aspect);
  camera.fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(vertical), 62, 105);
  camera.updateProjectionMatrix();
  particles.setViewportHeight(h * renderer.getPixelRatio() / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)));
  overlay.resize();
}
window.addEventListener('resize', resize);
resize();

// --- Input -----------------------------------------------------------------

const pointer = { x: 0, y: 0, down: false, lastSeen: -Infinity };
let mode = null;               // 'hand' or 'pointer' once the game has started
let inputKind = 'pointer';     // which source drove the most recent frame

const canvas = $('scene');
canvas.addEventListener('pointerdown', (e) => {
  if (!mode) return;
  canvas.setPointerCapture(e.pointerId);
  Object.assign(pointer, { x: e.clientX, y: e.clientY, down: true, lastSeen: performance.now() });
});
canvas.addEventListener('pointermove', (e) => {
  Object.assign(pointer, { x: e.clientX, y: e.clientY, lastSeen: performance.now() });
});
const pointerUp = () => { pointer.down = false; };
canvas.addEventListener('pointerup', pointerUp);
canvas.addEventListener('pointercancel', pointerUp);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

/** One frame of input, whatever the source. */
function readInput(nowMs, dt) {
  const landmarks = mode === 'hand' ? tracker.detect(nowMs) : null;
  if (landmarks) {
    const g = reader.read(landmarks, tracker.aspect);
    const { u, v } = cursorFromHand(g);
    inputKind = 'hand';
    return {
      present: true, kind: 'hand', landmarks,
      x: filterX.filter(u * window.innerWidth, dt), y: filterY.filter(v * window.innerHeight, dt),
      pointing: g.pointing, pinching: g.pinching, fist: g.fist,
    };
  }
  reader.reset(); filterX.reset(); filterY.reset();
  const active = pointer.down || nowMs - pointer.lastSeen < 2500;
  // With a webcam running, a resting mouse should not hold the hand prompts back.
  if (mode === 'hand' && !active) {
    inputKind = 'hand';
    return { present: false, kind: 'hand', landmarks: null };
  }
  inputKind = 'pointer';
  return { present: active, kind: 'pointer', landmarks: null, x: pointer.x, y: pointer.y, pointing: true, pinching: pointer.down, fist: false };
}

// --- Casting ---------------------------------------------------------------

const view = { slowmo: 0, hitstop: 0, shake: 0, flash: 0, yaw: 0, pitch: 0 };
const stats = { cuts: 0 };
let mendFx = 0;

const cast = new Caster({
  minLength: () => MIN_CUT * Math.min(window.innerWidth, window.innerHeight),
  onArm: () => { if (inputKind === 'hand') sfx.arm(); },
  onDraw: (start, end) => {
    const reach = Math.hypot(end.x - start.x, end.y - start.y) / Math.hypot(window.innerWidth, window.innerHeight);
    sfx.drawing(Math.min(reach * 2, 1));
  },
  onIdle: () => sfx.stopDrawing(),
  onFizzle: () => sfx.fizzle(),
  onCut: (start, end) => {
    camera.updateMatrixWorld();
    const cuts = pieces.cut(camera.getWorldPosition(new THREE.Vector3()), ray(start.x, start.y), ray(end.x, end.y));
    const hit = cuts.length > 0;
    for (const p of cuts) particles.cutBurst(p);
    overlay.flash(start.x, start.y, end.x, end.y, hit);
    sfx.slash(hit);
    if (hit) {
      stats.cuts++;
      view.hitstop = 0.07; view.slowmo = 0.7; view.shake = 1; view.flash = 0.55;
    }
  },
  onMend: () => {
    pieces.rebuild(true);
    mendFx = 1.6;
    sfx.mend();
    view.flash = 0.25;
  },
});

/** World direction through a screen pixel. */
function ray(px, py) {
  const ndc = new THREE.Vector3((px / window.innerWidth) * 2 - 1, -(py / window.innerHeight) * 2 + 1, 0.5);
  return ndc.unproject(camera).sub(camera.getWorldPosition(new THREE.Vector3())).normalize();
}

// --- HUD -------------------------------------------------------------------

const promptText = $('prompt-text'), steps = [...$('steps').children];
let shownPrompt = '';

function updateHud() {
  const text = PROMPTS[inputKind][cast.phase];
  if (text !== shownPrompt) { promptText.textContent = text; shownPrompt = text; }
  const stage = { [Phase.NO_HAND]: -1, [Phase.READY]: 0, [Phase.ARMED]: 1, [Phase.DRAWING]: 2, [Phase.COOLDOWN]: 3 }[cast.phase];
  steps.forEach((step, i) => {
    step.classList.toggle('done', i < stage);
    step.classList.toggle('now', i === stage);
  });
  const mending = cast.fist > 0.05 || mendFx > 0;
  $('spell-mend').classList.toggle('active', mending);
  $('spell-cut').classList.toggle('active', !mending);
}

const camCanvas = $('cam-overlay'), camCtx = camCanvas.getContext('2d');

function drawCamOverlay(input) {
  const video = $('video');
  if (video.videoWidth && camCanvas.width !== video.videoWidth) {
    camCanvas.width = video.videoWidth; camCanvas.height = video.videoHeight;
    $('cam').style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
  }
  const w = camCanvas.width, h = camCanvas.height;
  camCtx.clearRect(0, 0, w, h);
  const lm = input.landmarks;
  if (!lm) return;
  const hot = cast.phase === Phase.ARMED || cast.phase === Phase.DRAWING;
  camCtx.lineWidth = Math.max(w / 160, 2);
  camCtx.lineCap = 'round';
  camCtx.strokeStyle = hot ? '#ffb347' : '#5eead4';
  camCtx.beginPath();
  for (const [a, b] of BONES) {
    camCtx.moveTo(lm[a].x * w, lm[a].y * h);
    camCtx.lineTo(lm[b].x * w, lm[b].y * h);
  }
  camCtx.stroke();
  camCtx.fillStyle = '#ffffff';
  for (const i of input.pinching ? [4, 8] : [8]) {
    camCtx.beginPath(); camCtx.arc(lm[i].x * w, lm[i].y * h, Math.max(w / 70, 4), 0, Math.PI * 2); camCtx.fill();
  }
}

// --- Frame loop ------------------------------------------------------------

let lastFrame = performance.now();
const look = new THREE.Quaternion(), euler = new THREE.Euler(0, 0, 0, 'YXZ');

function frame() {
  requestAnimationFrame(frame);
  const nowMs = performance.now();
  const dt = Math.min((nowMs - lastFrame) / 1000, 0.05);
  lastFrame = nowMs;
  if (!pieces) { renderer.render(scene, camera); return; }

  const input = mode ? readInput(nowMs, dt) : { present: false, kind: 'pointer', landmarks: null };
  if (mode) cast.update(input, dt);

  // A brief freeze, then slow motion, so the cut lands with weight.
  let timeScale = 1;
  if (view.hitstop > 0) { view.hitstop -= dt; timeScale = 0; }
  else if (view.slowmo > 0) { view.slowmo -= dt; timeScale = THREE.MathUtils.lerp(1, 0.28, Math.max(view.slowmo, 0) / 0.7); }

  pieces.update(dt, timeScale);
  for (const hit of pieces.impacts) {
    particles.impactDust(hit, hit.strength);
    sfx.thud(hit.strength);
    view.shake = Math.max(view.shake, hit.strength * 0.5);
  }
  if (mendFx > 0) {
    mendFx -= dt;
    for (let i = 0; i < 6; i++) {
      const piece = pieces.list[Math.floor(Math.random() * pieces.list.length)];
      if (piece) particles.mendMotes(piece.mesh.position);
    }
  }
  particles.update(dt * Math.max(timeScale, 0.15));
  environment.update(dt);

  // The view leans a little toward the cursor; it holds still while a line is drawn.
  const drawing = cast.phase === Phase.DRAWING;
  if (!drawing && input.present) {
    const nx = (cast.x / window.innerWidth) * 2 - 1, ny = (cast.y / window.innerHeight) * 2 - 1;
    const ease = 1 - Math.exp(-dt * 1.5);
    view.yaw += (-nx * 0.07 - view.yaw) * ease;
    view.pitch += (-ny * 0.035 - view.pitch) * ease;
  }
  view.shake = Math.max(0, view.shake - dt * 2.2);
  const jitter = view.shake * view.shake * 0.012;
  euler.set(view.pitch + (Math.random() - 0.5) * jitter, view.yaw + (Math.random() - 0.5) * jitter, 0);
  camera.quaternion.copy(baseQuat).multiply(look.setFromEuler(euler));
  camera.updateMatrixWorld();

  if (input.landmarks) {
    const ndcX = (cast.x / window.innerWidth) * 2 - 1, ndcY = -(cast.y / window.innerHeight) * 2 + 1;
    const heat = cast.phase === Phase.DRAWING ? 1 : cast.phase === Phase.ARMED ? 0.6 : 0;
    hand3d.update(input.landmarks, tracker.aspect, ndcX, ndcY, input.pinching, heat, dt);
  } else {
    hand3d.hide();
  }

  view.flash = Math.max(0, view.flash - dt * 2.4);
  $('flash').style.opacity = view.flash.toFixed(3);

  overlay.draw({
    present: mode !== null && (input.present || drawing),
    x: drawing ? cast.end.x : cast.x, y: drawing ? cast.end.y : cast.y,
    armed: cast.phase === Phase.ARMED,
    line: drawing ? cast.start : null,
    mend: cast.mendProgress,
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
  cast.setPhase(Phase.NO_HAND);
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

$('btn-mend').addEventListener('click', () => { if (pieces && mode) cast.mend(); });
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

window.addEventListener('keydown', (e) => {
  if (!mode || e.repeat) return;
  if (e.key === 'r' || e.key === 'R') cast.mend();
  if (e.key === 'm' || e.key === 'M') toggleSound();
});

Pieces.create(scene).then((created) => {
  pieces = created;
  setStatus('');
  $('btn-webcam').disabled = $('btn-mouse').disabled = false;
}).catch((error) => {
  console.error(error);
  setStatus(`The physics engine failed to load: ${error?.message || error}`, true);
});

// Small handle for automated checks; not used by the game itself.
window.__sunder = { cast, stats, view, get pieces() { return pieces; }, get mode() { return mode; }, tracker };

frame();
