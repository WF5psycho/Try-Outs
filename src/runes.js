// Rune recognition: which shape did the player just draw? A stroke is
// resampled, moved and scaled to a standard size, and compared point by
// point against every known shape in every way it can reasonably be drawn
// (either direction, any starting corner for closed shapes, a little tilt).
// Pure logic, no browser APIs.

const POINTS = 48;             // every stroke is resampled to this many points
const TILTS = [-0.3, -0.15, 0, 0.15, 0.3];   // radians a drawing may be rotated and still match
const MAX_DISTANCE = 0.2;      // average point-to-point distance (in shape sizes) beyond which nothing matches
const STRAIGHT = 0.88;         // end-to-end distance / path length above which a stroke is a line

const arc = (n, f) => Array.from({ length: n + 1 }, (_, i) => f(i / n));

// The shapes, in a unit box with y pointing down, as on screen.
// `closed` shapes may be started anywhere along their outline.
const SHAPES = {
  circle: { closed: true, points: arc(32, t => [0.5 + 0.5 * Math.cos(t * 2 * Math.PI), 0.5 + 0.5 * Math.sin(t * 2 * Math.PI)]) },
  triangle: { closed: true, points: [[0.5, 0], [1, 1], [0, 1], [0.5, 0]] },
  square: { closed: true, points: [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]] },
  // Five-pointed star in one stroke: every second point of a pentagon.
  star: { closed: true, points: arc(5, t => { const a = -Math.PI / 2 + t * 4 * Math.PI; return [0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a)]; }) },
  infinity: { closed: true, points: arc(40, t => { const a = t * 2 * Math.PI; return [0.5 + 0.5 * Math.sin(a), 0.5 + 0.25 * Math.sin(2 * a)]; }) },
  // Two and a quarter turns, winding outward. Mirrored too, since it can be wound either way.
  spiral: { mirror: true, points: arc(48, t => { const a = t * 4.5 * Math.PI, r = 0.08 + 0.42 * t; return [0.5 + r * Math.cos(a), 0.5 + r * Math.sin(a)]; }) },
  zigzag: { points: [[0, 0], [1, 0], [0, 1], [1, 1]] },                       // Z
  chevron: { mirror: true, points: [[0, 0], [1, 0.5], [0, 1]] },              // > or <
  caret: { points: [[0, 1], [0.5, 0], [1, 1]] },                              // ^
  vee: { points: [[0, 0], [0.5, 1], [1, 0]] },                                // V
  // An S: the top half bulges left, the bottom half bulges right.
  ess: { points: arc(32, t => [0.5 - 0.3 * Math.sin(t * 2 * Math.PI), t]) },
  wave: { points: [[0, 0], [0.25, 1], [0.5, 0.25], [0.75, 1], [1, 0]] },      // W
  em: { points: [[0, 1], [0.25, 0], [0.5, 0.75], [0.75, 0], [1, 1]] },        // M
};

/** Outlines of every rune in a unit box, for drawing them as icons. `line` is included. */
export const RUNE_OUTLINES = Object.fromEntries([
  ['line', [[0, 0.75], [1, 0.25]]],
  ...Object.entries(SHAPES).map(([name, shape]) => [name, shape.points]),
]);

const pathLength = (pts) => pts.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

/** `count` points evenly spaced along the path. */
function resample(pts, count) {
  const step = pathLength(pts) / (count - 1), out = [pts[0].slice()];
  let carried = 0;
  for (let i = 1; i < pts.length; i++) {
    let [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    let segment = Math.hypot(bx - ax, by - ay);
    while (carried + segment >= step && out.length < count) {
      const t = (step - carried) / segment;
      ax += (bx - ax) * t; ay += (by - ay) * t;
      out.push([ax, ay]);
      segment = Math.hypot(bx - ax, by - ay);
      carried = 0;
    }
    carried += segment;
  }
  while (out.length < count) out.push(pts[pts.length - 1].slice());
  return out;
}

const MAX_STRETCH = 2.5;       // how much more one axis may be scaled than the other

/**
 * Centre on the middle of the bounding box and scale both sides toward 1, so
 * a shape drawn too wide or too tall still matches. The stretch is limited:
 * a shallow curve must not be blown up into a deep V.
 */
function normalise(pts) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  const w = maxX - minX, h = maxY - minY, long = Math.max(w, h) || 1;
  const sx = 1 / Math.max(w, long / MAX_STRETCH), sy = 1 / Math.max(h, long / MAX_STRETCH);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  return pts.map(([x, y]) => [(x - cx) * sx, (y - cy) * sy]);
}

const rotate = (pts, angle) => { const c = Math.cos(angle), s = Math.sin(angle); return pts.map(([x, y]) => [x * c - y * s, x * s + y * c]); };

function distance(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1]);
  return sum / a.length;
}

// Every way each shape can be drawn, prepared once.
const TEMPLATES = [];
for (const [name, shape] of Object.entries(SHAPES)) {
  const outlines = [shape.points];
  if (shape.mirror) outlines.push(shape.points.map(([x, y]) => [1 - x, y]));
  for (const outline of outlines) {
    const base = resample(outline, POINTS);
    // A closed shape can be started at any point of its outline: prepare every one, or a square
    // begun mid-side lines up worse with the square than with a circle.
    const starts = shape.closed ? POINTS - 1 : 1;
    for (let k = 0; k < starts; k++) {
      // A closed outline started a fraction of the way round. Its last point repeats its first, so drop it before turning.
      const shift = Math.round((k / starts) * (POINTS - 1));
      const turned = shape.closed ? [...base.slice(shift, POINTS - 1), ...base.slice(0, shift), base[shift]] : base;
      for (const points of [turned, turned.slice().reverse()]) TEMPLATES.push({ name, points: normalise(resample(points, POINTS)) });
    }
  }
}

/**
 * Recognise a drawn stroke.
 * @param {{x:number, y:number}[]} stroke points in screen pixels, in the order drawn
 * @param {number} minSize strokes smaller than this (pixels across) are ignored
 * @returns {{name:string, score:number, centre:{x:number,y:number}, size:number, start:{x:number,y:number}, end:{x:number,y:number}}|null}
 *   `name` is 'line' or a shape name; `score` is 0..1; `size` is the larger side of the bounding box in pixels.
 */
export function recognise(stroke, minSize = 40) {
  if (stroke.length < 2) return null;
  const pts = stroke.map(p => [p.x, p.y]);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  const size = Math.max(maxX - minX, maxY - minY), length = pathLength(pts);
  if (size < minSize || length === 0) return null;
  const start = stroke[0], end = stroke[stroke.length - 1];
  const found = (name, score) => ({ name, score, centre: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }, size, start: { x: start.x, y: start.y }, end: { x: end.x, y: end.y } });

  // A straight stroke is a line, whatever its direction.
  const straightness = Math.hypot(end.x - start.x, end.y - start.y) / length;
  if (straightness > STRAIGHT) return found('line', straightness);

  const drawn = resample(pts, POINTS);
  let best = null, bestDistance = MAX_DISTANCE;
  for (const tilt of TILTS) {
    // Straighten first, then measure the box: a tilted square has a bigger box than an upright one.
    const candidate = normalise(tilt ? rotate(drawn, tilt) : drawn);
    for (const template of TEMPLATES) {
      const d = distance(candidate, template.points);
      if (d < bestDistance) { bestDistance = d; best = template.name; }
    }
  }
  return best ? found(best, 1 - bestDistance / MAX_DISTANCE) : null;
}
