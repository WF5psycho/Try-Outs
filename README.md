# Sunder

A browser game set in Eldermere Vale, a medieval castle town. Walk through it and take it apart with spells cast by hand gestures, tracked by your webcam. The view follows your head.

## Spells

One hand:

| Gesture | Spell | Mana | What it does |
| --- | --- | --- | --- |
| ☝ point, then 🤏 pinch, drag, let go | **Sunder** | 10 | Cuts every building the line crosses. Whatever is above the cut slides off. |
| ✋ open hand, then ✊ close it | **Ember** | 14 | Charges a fireball (longer is stronger) and throws it where the hand was aiming. |
| ✌ victory sign, held | **Lift** | 6 + 5/s | Pulls what you aim at loose and floats it. Move your hand to carry, drop the sign to let go. |
| 🤘 horns, held | **Storm** | 16 | Lightning strikes where you aim. Keeps striking while held. |
| Three fingers, held | **Meteor** | 35 | A meteor falls where you aim. |
| 🤙 raised pinky, held | **Stasis** | 30 | Stops time for everything breakable for six seconds. Your spells still land; their effects all happen at once when time resumes. |
| 👍 thumbs-up, held | **Mend** | 0 | Rebuilds everything. |

Two hands, close together in the same pose:

| Gesture | Spell | Mana | What it does |
| --- | --- | --- | --- |
| ✋✋ both open, then close them | **Singularity** | 70 | A black hole that tears buildings apart and swallows them. When it collapses, the sky becomes deep space for a few seconds. |
| ☝☝ both pointing, held | **Lance** | 10 + 14/s | A beam from the sky that follows your aim. |
| ✌✌ both victory signs | **Rapture** | 50 | Everything near the aim point falls upward, then crashes back down. |
| 🤘🤘 both horns | **Tempest** | 45 | A lightning storm over the aim point. |

Mana comes back over time. Knocking pieces loose earns experience; each level adds 10 to your mana.

No webcam? Choose "Play with mouse or touch": pick a spell on the action bar (or keys `1`–`9`, `0`), then press, hold, drag or click as the prompt says.

## Looking and walking

| Input | Action |
| --- | --- |
| Turn your head | The view turns that way until what you looked at is in front of you. Tilting your head tilts the view. `C` or the Centre button sets "straight ahead"; the Eyes button turns this off. |
| `W` `S` or `↑` `↓` | Walk forward / back |
| `A` `D` | Step left / right |
| `Q` `E` or `←` `→` | Turn |
| `Shift` | Run |
| Right mouse button drag | Look around |
| On-screen stick (bottom right) | Up/down walks, left/right turns |
| Second hand, closed, away from the casting hand | An air joystick: move it up to walk, sideways to turn. Open it to stop. |

Standing buildings block your way; loose rubble does not. `R` mends, `M` toggles sound.

Tips for the webcam: sit so your face and hands are well lit and in frame, and look straight at the screen for the first second so head tracking can calibrate. The first hand the camera sees casts spells.

The big spells flash the screen with inverted "impact frames". The Flashes button turns that down.

## Run it

The game is plain static files with no build step, but it has to be served over HTTP (browsers do not load modules or open the camera from `file://`).

```sh
python3 -m http.server 8000
# then open http://localhost:8000
```

Any static server works. The camera only opens on `localhost` or over HTTPS, so to play from another device, host the folder on an HTTPS static host such as GitHub Pages.

## Privacy

Hand and face tracking run entirely in the browser. The tracking models and their runtime are served from this folder, and the camera image is never uploaded or stored.

## How it works

| File | Role |
| --- | --- |
| `src/main.js` | Wires input to the game and runs the frame loop |
| `src/tracker.js` | Webcam, hand landmarks (up to two hands) and face landmarks (MediaPipe) |
| `src/gestures.js` | Turns 21 hand landmarks into a pose |
| `src/hands.js` | Which hand casts and which steers; two-hand poses; the air joystick |
| `src/gaze.js` | Head and eye direction from face landmarks, and how it steers the view |
| `src/spellbook.js` | State machine that turns poses over time into spell events |
| `src/progress.js` | Mana, experience and levels |
| `src/spells.js` | Ember, Storm and Lift |
| `src/cataclysms.js` | Singularity, Meteor, Tempest, Rapture and Lance |
| `src/geom.js` | Convex solids and plane slicing |
| `src/pieces.js` | Breakable pieces and their physics (Rapier): cutting, blasting, fracturing, lifting, the black hole's pull |
| `src/player.js` | Walking, view direction and collision |
| `src/world.js` | Sky, ground, lighting and the building blueprints |
| `src/props.js` | The statue in the town square |
| `src/hand3d.js` | The on-screen hand that mirrors yours |
| `src/fx.js`, `src/audio.js` | Particles, cursors, impact-frame speed lines, and sound |

Every building is a stack of convex parts held fixed until a spell frees them. A cut splits parts along the plane through your eye and the line you drew. A blast frees everything at or above the lowest part it reaches, breaks the nearest parts into chunks with random planes, and throws them outward. Loose parts are ordinary rigid bodies.

## Tests

```sh
node --test tests/*.test.mjs
```

These cover the slicing maths, pose classification, two-hand logic, gaze steering, the spell state machine and mana/levels. They need Node 20 or newer and no dependencies.

## Assets and third-party code

- `assets/` holds sound effects, surface textures, the deep-space panorama and two 3D models (the meteor and the statue), all generated for this project with Higgsfield.
- `vendor/` holds the libraries and tracking models, bundled so the game makes no external requests. See `vendor/README.md` for versions and licences.
