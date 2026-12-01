# Sunder

A browser game where you cut stone monuments in two with your bare hand, tracked by your webcam.

1. **Point** one finger to summon the blade.
2. **Pinch** thumb and finger where the cut should begin.
3. **Drag** across a monument, then **let go**. The stone splits along the line you drew and whatever is above the cut slides off and collapses.
4. Hold a **fist** for a second to rebuild everything.

No webcam? Choose "Play with mouse or touch" and press, drag and release instead.

## Run it

The game is plain static files with no build step, but it has to be served over HTTP (browsers do not load modules or open the camera from `file://`).

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

Any static server works. The camera only opens on `localhost` or over HTTPS, so to play from another device, host the folder on an HTTPS static host.

## Controls

| Input | Action |
| --- | --- |
| Point, pinch, drag, let go | Cut |
| Hold a fist | Mend (rebuild the monuments) |
| Mouse or touch drag | Cut |
| `R` or the Mend button | Mend |
| `M` or the Sound button | Sound on/off |

Tips for the webcam: sit so your hand is well lit and fully in frame, and keep the pinch closed while you drag. The line ends where the pinch was last closed.

## Privacy

Hand tracking runs entirely in the browser. The tracking model and its runtime are served from this folder, and the camera image is never uploaded or stored.

## How it works

| File | Role |
| --- | --- |
| `src/main.js` | Wires input to the game and runs the frame loop |
| `src/tracker.js` | Webcam and hand landmark detection (MediaPipe Hand Landmarker) |
| `src/gestures.js` | Turns 21 hand landmarks into pointing / pinching / fist |
| `src/caster.js` | State machine for the point, pinch, drag, release sequence |
| `src/geom.js` | Convex solids and plane slicing |
| `src/pieces.js` | Stone pieces, physics bodies (Rapier) and the cut itself |
| `src/world.js` | Sky, ground, lighting and the monument blueprints |
| `src/hand3d.js` | The on-screen hand that mirrors yours |
| `src/fx.js`, `src/audio.js` | Particles, the cut line, and synthesised sound |

A drawn line and the camera position define a plane. Every monument the line passes over is split by that plane: each stone part is cut into two closed convex halves, the halves beyond the cut become loose physics bodies, and the rest stays standing.

## Tests

```sh
node --test tests/*.test.mjs
```

These cover the slicing maths, gesture classification and the casting state machine. They need Node 20 or newer and no dependencies.

## Third-party code

Bundled under `vendor/` so the game works without any external requests. See `vendor/README.md` for versions and licences.
