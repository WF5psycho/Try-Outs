# Sunder

A browser game set in Eldermere Vale, a medieval castle town. Walk through it and take it apart with spells cast by drawing runes in the air, tracked by your webcam.

## Casting

Draw a rune and the spell lands where you drew it.

- **Webcam:** pinch thumb and index finger together, draw the shape in the air, let go.
- **Mouse or touch:** press, draw, release.

Each key casts its spell at the cursor without drawing. The buttons on the action bar cast at the middle of the screen.

| Rune | Spell | Key | Mana | What it does |
| --- | --- | --- | --- | --- |
| A straight line | **Sunder** | `1` | 8 | Cuts every building the line crosses. Whatever is above the cut slides off. |
| `>` or `<` | **Ember** | `2` | 12 | A fireball. Draw it bigger for a bigger one. |
| `∞` | **Lift** | `3` | 6 + 4/s | Pulls what you aim at loose and carries it with your hand for up to seven seconds. Pinch or click to drop it. |
| `V` | **Lance** | `4` | 10 + 12/s | A beam from the sky that follows your hand for four seconds. |
| Triangle | **Meteor** | `5` | 35 | A meteor falls there. |
| `Z` | **Tempest** | `6` | 40 | A lightning storm. |
| Circle | **Singularity** | `7` | 70 | A black hole that tears buildings apart and swallows them. When it collapses, the sky becomes deep space for a few seconds. A bigger circle makes a bigger one. |
| Spiral | **Tornado** | `8` | 45 | A tornado that whirls everything up and wanders off. |
| `S` | **Dragon** | `9` | 60 | A dragon swoops over and strafes the spot with fire. |
| Five-pointed star | **Supernova** | `0` | 85 | A star swells above the spot and explodes. |
| Square | **Stasis** | `T` | 30 | Stops time for everything breakable for six seconds. Your spells still land; their effects all happen at once when time resumes. |
| `^` | **Rapture** | `G` | 50 | Everything nearby falls upward, then crashes back down. |
| `W` | **Quake** | `B` | 40 | An earthquake spreads outward and throws everything into the air. |
| `M` | **Mend** | `R` | 0 | Rebuilds everything. |

Runes can be drawn at any size, in either direction, starting anywhere, and a little crooked. While you draw, the name of the spell your stroke reads as so far appears beside the pen, so you can see what letting go will cast. A stroke that matches no rune fizzles.

Mana comes back over time. Knocking pieces loose earns experience; each level adds 10 to your mana.

## Looking and walking

| Input | Action |
| --- | --- |
| Turn your head | The view swings with your head, several times further than your head turns, and swings back when you look back. Turn further and you keep turning. `C` or the Centre button sets "straight ahead"; the Eyes button turns head tracking off. |
| `W` `S` or `↑` `↓` | Walk forward / back |
| `A` `D` | Step left / right |
| `Q` `E` or `←` `→` | Turn |
| `Shift` | Run |
| Right mouse button drag | Look around |
| On-screen stick (bottom right) | Up/down walks, left/right turns |
| Second hand, closed | An air joystick: move it up to walk, sideways to turn. Open it to stop. |

Standing buildings block your way; loose rubble does not. `M` toggles sound.

Tips for the webcam: sit so your face and hands are well lit and in frame, and look straight at the screen for the first second so head tracking can calibrate. The first hand the camera sees draws; a second hand steers. The view holds still while you draw. The pinch has to close properly to start a stroke, but then holds through a loosened grip, so a rune does not break off halfway.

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
| `src/gestures.js` | Turns 21 hand landmarks into a pose (the pinch is the pen) |
| `src/runes.js` | Recognises the shape of a drawn stroke |
| `src/spellbook.js` | State machine: pen down, stroke, rune, spell |
| `src/hands.js` | Which hand draws and which steers; the air joystick |
| `src/gaze.js` | Head and eye direction from face landmarks, and how it steers the view |
| `src/progress.js` | Mana, experience and levels |
| `src/spells.js` | Ember, lightning strikes and Lift |
| `src/cataclysms.js` | Singularity, Meteor, Tempest, Rapture, Lance, Tornado, Supernova, Dragon and Quake |
| `src/geom.js` | Convex solids and plane slicing |
| `src/pieces.js` | Breakable pieces and their physics (Rapier) |
| `src/player.js` | Walking, view direction and collision |
| `src/world.js` | The painted sky, ground, mountains, lighting and the building blueprints |
| `src/props.js` | The statue in the town square |
| `src/hand3d.js` | The on-screen hand that mirrors yours |
| `src/fx.js`, `src/audio.js` | Particles (painted smoke, fire and sparkles), light flares, the rune trail, impact-frame speed lines, and sound |

A stroke is resampled to a fixed number of points, scaled to a standard box, and compared point by point with every rune in every way it can be drawn; the closest match within a tolerance wins. A straight stroke is a line whatever its direction.

Every building is a stack of convex parts held fixed until a spell frees them. A cut splits parts along the plane through your eye and the line you drew. A blast frees everything at or above the lowest part it reaches, breaks the nearest parts into chunks with random planes, and throws them outward. Loose parts are ordinary rigid bodies.

## Tests

```sh
node --test tests/*.test.mjs
```

These cover the slicing maths, pose classification, rune recognition (including sloppy drawings), the casting state machine, gaze steering, the two-hand logic and mana/levels. They need Node 20 or newer and no dependencies.

## Assets and third-party code

- `assets/` holds everything generated for this project with Higgsfield: the sound effects (`sfx/`), the surface textures for stone, plaster, wood, roof tiles, thatch, leaves, cloth, grass, cobbles and dirt (`tex/`), the painted day sky, the deep-space panorama, the black hole's disc, the light flare, the particle sheet and the start-screen art (`img/`), and three 3D models: the meteor, the statue and the dragon (`models/`).
- `vendor/` holds the libraries and tracking models, bundled so the game makes no external requests. See `vendor/README.md` for versions and licences.
