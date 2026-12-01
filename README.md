# Sunder

A browser game: walk a field of stone monuments and take them apart with spells cast by hand gestures, tracked by your webcam.

## Spells

| Gesture | Spell | What it does |
| --- | --- | --- |
| ☝ point, then 🤏 pinch, drag, let go | **Sunder** | Cuts every monument the line crosses. Whatever is above the cut slides off. |
| ✋ open hand, then ✊ close it | **Ember** | The open hand charges a fireball (longer is stronger); closing it throws the fireball where the hand was aiming. It explodes on impact. |
| ✌ victory sign, held | **Lift** | Pulls the stone you aim at loose and floats it. Move your hand to carry it, drop the sign to let go. |
| 🤘 horns, held | **Storm** | Lightning strikes where you aim and shatters what it hits. Keeps striking while held. |
| 👍 thumbs-up, held | **Mend** | Rebuilds everything. |

No webcam? Choose "Play with mouse or touch": pick a spell in the bar (or keys `1`–`4`), then press, hold, drag or click as the prompt says.

## Walking

| Input | Action |
| --- | --- |
| `W` `S` or `↑` `↓` | Walk forward / back |
| `A` `D` | Step left / right |
| `Q` `E` or `←` `→` | Turn |
| `Shift` | Run |
| Right mouse button drag | Look around |
| On-screen stick (bottom right) | Up/down walks, left/right turns |
| Second hand, closed | An air joystick: close your other hand and move it up to walk, sideways to turn. Open it to stop. |
| Casting hand near a screen edge | The view turns that way |

Standing stone blocks your way; loose rubble does not. `R` mends, `M` toggles sound.

Tips for the webcam: sit so your hands are well lit and fully in frame. The first hand the camera sees casts spells; a second hand steers.

## Run it

The game is plain static files with no build step, but it has to be served over HTTP (browsers do not load modules or open the camera from `file://`).

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

Any static server works. The camera only opens on `localhost` or over HTTPS, so to play from another device, host the folder on an HTTPS static host such as GitHub Pages.

## Privacy

Hand tracking runs entirely in the browser. The tracking model and its runtime are served from this folder, and the camera image is never uploaded or stored.

## How it works

| File | Role |
| --- | --- |
| `src/main.js` | Wires input to the game and runs the frame loop |
| `src/tracker.js` | Webcam and hand landmark detection (MediaPipe Hand Landmarker, up to two hands) |
| `src/gestures.js` | Turns 21 hand landmarks into a pose: pinch, point, victory, horns, open, thumb, fist |
| `src/hands.js` | Decides which hand casts and which steers; the air joystick |
| `src/spellbook.js` | State machine that turns poses over time into spell events |
| `src/spells.js` | Ember, Storm and Lift: what they do and how they look |
| `src/geom.js` | Convex solids and plane slicing |
| `src/pieces.js` | Stone pieces and their physics (Rapier): cutting, blasting, fracturing, lifting |
| `src/player.js` | Walking, view direction and collision |
| `src/world.js` | Sky, ground, lighting and the monument blueprints |
| `src/hand3d.js` | The on-screen hand that mirrors yours |
| `src/fx.js`, `src/audio.js` | Particles, cursors, and synthesised sound |

Every monument is a stack of convex stone parts held fixed until a spell frees them. A cut splits parts along the plane through your eye and the line you drew. A blast frees everything at or above the lowest part it reaches, breaks the nearest parts into chunks with random planes, and throws them outward. Loose parts are ordinary rigid bodies.

## Tests

```sh
node --test tests/*.test.mjs
```

These cover the slicing maths, pose classification, the two-hand logic and the spell state machine. They need Node 20 or newer and no dependencies.

## Third-party code

Bundled under `vendor/` so the game works without any external requests. See `vendor/README.md` for versions and licences.
