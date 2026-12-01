// Pure geometry helpers: convex solids as triangle soup, and plane slicing.
// No rendering or physics imports, so this file can be tested on its own.
//
// A solid is { pos: Float32Array, col: Float32Array, kind } with 9 floats per
// triangle in each array. Triangles wind counter-clockwise seen from outside.
// `kind` names the material it is made of ('stone', 'wood', ...) and is taken
// from a `kind` property on the colour it was built with, when there is one.

const EPS = 1e-5;

/**
 * Build a solid from convex polygon faces. Face winding is corrected against
 * the centroid, so callers do not have to care about vertex order.
 * @param {number[][][]} faces polygons as arrays of [x, y, z]
 * @param {number[]} color [r, g, b] applied to every face
 */
export function makeSolid(faces, color) {
  let cx = 0, cy = 0, cz = 0, count = 0;
  for (const f of faces) {
    for (const p of f) { cx += p[0]; cy += p[1]; cz += p[2]; count++; }
  }
  cx /= count; cy /= count; cz /= count;

  const pos = [];
  for (const face of faces) {
    if (face.length < 3) continue;
    let nx = 0, ny = 0, nz = 0, fx = 0, fy = 0, fz = 0;
    for (let i = 0; i < face.length; i++) {
      const a = face[i], b = face[(i + 1) % face.length];
      nx += (a[1] - b[1]) * (a[2] + b[2]);
      ny += (a[2] - b[2]) * (a[0] + b[0]);
      nz += (a[0] - b[0]) * (a[1] + b[1]);
      fx += a[0]; fy += a[1]; fz += a[2];
    }
    fx /= face.length; fy /= face.length; fz /= face.length;
    const outward = nx * (fx - cx) + ny * (fy - cy) + nz * (fz - cz) >= 0;
    const f = outward ? face : face.slice().reverse();
    for (let i = 1; i < f.length - 1; i++) pushTri(pos, f[0], f[i], f[i + 1]);
  }
  const col = new Float32Array(pos.length);
  for (let i = 0; i < col.length; i += 3) {
    col[i] = color[0]; col[i + 1] = color[1]; col[i + 2] = color[2];
  }
  return { pos: new Float32Array(pos), col, kind: color.kind || 'plain' };
}

function pushTri(out, a, b, c) {
  // Skip degenerate triangles so normals stay well defined.
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
  if (x * x + y * y + z * z < 1e-14) return false;
  out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  return true;
}

/** Box centred on the origin. `taper` shrinks the top face (1 = straight). */
export function box(w, h, d, color, taper = 1, taperZ = taper) {
  const x = w / 2, y = h / 2, z = d / 2, tx = x * taper, tz = z * taperZ;
  const b = [[-x, -y, -z], [x, -y, -z], [x, -y, z], [-x, -y, z]];
  const t = [[-tx, y, -tz], [tx, y, -tz], [tx, y, tz], [-tx, y, tz]];
  return makeSolid([
    b, t,
    [b[0], b[1], t[1], t[0]], [b[1], b[2], t[2], t[1]],
    [b[2], b[3], t[3], t[2]], [b[3], b[0], t[0], t[3]],
  ], color);
}

/** N-sided prism along Y, centred on the origin. rTop = 0 gives a cone. */
export function prism(sides, rBottom, rTop, h, color, phase = 0) {
  const bottom = [], top = [], y = h / 2;
  for (let i = 0; i < sides; i++) {
    const a = phase + (i / sides) * Math.PI * 2;
    bottom.push([Math.cos(a) * rBottom, -y, Math.sin(a) * rBottom]);
    top.push([Math.cos(a) * rTop, y, Math.sin(a) * rTop]);
  }
  const faces = [bottom];
  if (rTop > 1e-6) faces.push(top);
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    faces.push(rTop > 1e-6 ? [bottom[i], bottom[j], top[j], top[i]] : [bottom[i], bottom[j], [0, y, 0]]);
  }
  return makeSolid(faces, color);
}

/** Convex 2D polygon (in XY) extruded along Z, centred in Z. */
export function extrude(poly, depth, color) {
  const z = depth / 2;
  const front = poly.map(p => [p[0], p[1], z]);
  const back = poly.map(p => [p[0], p[1], -z]);
  const faces = [front, back];
  for (let i = 0; i < poly.length; i++) {
    const j = (i + 1) % poly.length;
    faces.push([front[i], front[j], back[j], back[i]]);
  }
  return makeSolid(faces, color);
}

/** Signed volume of a closed triangle soup (positive for outward winding). */
export function volume(pos) {
  let v = 0;
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
    const bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5];
    const cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];
    v += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  }
  return v / 6;
}

/** Volume-weighted centroid of a closed triangle soup. */
export function centroid(pos) {
  let v = 0, x = 0, y = 0, z = 0;
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
    const bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5];
    const cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];
    const t = ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
    v += t;
    x += t * (ax + bx + cx); y += t * (ay + by + cy); z += t * (az + bz + cz);
  }
  if (Math.abs(v) < 1e-12) return [pos[0] || 0, pos[1] || 0, pos[2] || 0];
  return [x / (4 * v), y / (4 * v), z / (4 * v)];
}

/** Unique vertices of a solid, for building a physics hull. */
export function uniquePoints(pos, tolerance = 1e-4) {
  const seen = new Set(), out = [], inv = 1 / tolerance;
  for (let i = 0; i < pos.length; i += 3) {
    const key = Math.round(pos[i] * inv) + ',' + Math.round(pos[i + 1] * inv) + ',' + Math.round(pos[i + 2] * inv);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(pos[i], pos[i + 1], pos[i + 2]);
  }
  return new Float32Array(out);
}

/** True when the plane n·p = d has solid vertices clearly on both sides. */
export function straddles(pos, nx, ny, nz, d, margin = 1e-3) {
  let above = false, below = false;
  for (let i = 0; i < pos.length; i += 3) {
    const s = nx * pos[i] + ny * pos[i + 1] + nz * pos[i + 2] - d;
    if (s > margin) above = true; else if (s < -margin) below = true;
    if (above && below) return true;
  }
  return false;
}

/**
 * Cut a convex solid with the plane n·p = d.
 * Returns null when the plane misses the solid or would leave a sliver.
 * Otherwise returns the half on the normal side (`above`), the other half
 * (`below`), and the cut face as triangles for each half.
 */
export function slice(solid, nx, ny, nz, d, capColor, minVolume = 1e-4) {
  const { pos, col } = solid;
  const aPos = [], aCol = [], bPos = [], bCol = [], cut = [];
  const v = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], s = [0, 0, 0];

  for (let i = 0; i < pos.length; i += 9) {
    for (let k = 0; k < 3; k++) {
      const x = pos[i + k * 3], y = pos[i + k * 3 + 1], z = pos[i + k * 3 + 2];
      v[k] = [x, y, z];
      const dist = nx * x + ny * y + nz * z - d;
      s[k] = Math.abs(dist) < EPS ? 0 : dist;
      if (s[k] === 0) cut.push(v[k]);
    }
    const color = [col[i], col[i + 1], col[i + 2]];
    const hasAbove = s[0] > 0 || s[1] > 0 || s[2] > 0;
    const hasBelow = s[0] < 0 || s[1] < 0 || s[2] < 0;

    if (!hasBelow && !hasAbove) {
      // Triangle lies in the plane: it bounds whichever half its normal faces away from.
      const ux = v[1][0] - v[0][0], uy = v[1][1] - v[0][1], uz = v[1][2] - v[0][2];
      const wx = v[2][0] - v[0][0], wy = v[2][1] - v[0][1], wz = v[2][2] - v[0][2];
      const facing = (uy * wz - uz * wy) * nx + (uz * wx - ux * wz) * ny + (ux * wy - uy * wx) * nz;
      emit(facing > 0 ? bPos : aPos, facing > 0 ? bCol : aCol, v, color);
    } else if (!hasBelow) {
      emit(aPos, aCol, v, color);
    } else if (!hasAbove) {
      emit(bPos, bCol, v, color);
    } else {
      const polyA = [], polyB = [];
      for (let k = 0; k < 3; k++) {
        const cur = v[k], nxt = v[(k + 1) % 3], sc = s[k], sn = s[(k + 1) % 3];
        if (sc >= 0) polyA.push(cur);
        if (sc <= 0) polyB.push(cur);
        if ((sc > 0 && sn < 0) || (sc < 0 && sn > 0)) {
          const t = sc / (sc - sn);
          const p = [cur[0] + (nxt[0] - cur[0]) * t, cur[1] + (nxt[1] - cur[1]) * t, cur[2] + (nxt[2] - cur[2]) * t];
          polyA.push(p); polyB.push(p); cut.push(p);
        }
      }
      emit(aPos, aCol, polyA, color);
      emit(bPos, bCol, polyB, color);
    }
  }
  if (aPos.length === 0 || bPos.length === 0) return null;

  // Order the cut points around the plane normal to form the cap polygon.
  const ring = dedupe(cut);
  if (ring.length < 3) return null;
  let cx = 0, cy = 0, cz = 0;
  for (const p of ring) { cx += p[0]; cy += p[1]; cz += p[2]; }
  cx /= ring.length; cy /= ring.length; cz /= ring.length;
  // Basis (u, w) in the plane with u × w = n, so increasing angle is CCW seen from +n.
  let ux, uy, uz;
  if (Math.abs(nx) < 0.9) { ux = 0; uy = -nz; uz = ny; } else { ux = nz; uy = 0; uz = -nx; }
  const ul = Math.hypot(ux, uy, uz); ux /= ul; uy /= ul; uz /= ul;
  const wx = ny * uz - nz * uy, wy = nz * ux - nx * uz, wz = nx * uy - ny * ux;
  for (const p of ring) {
    const rx = p[0] - cx, ry = p[1] - cy, rz = p[2] - cz;
    p.angle = Math.atan2(rx * wx + ry * wy + rz * wz, rx * ux + ry * uy + rz * uz);
  }
  ring.sort((p, q) => p.angle - q.angle);

  // Fan from the centre so every boundary edge is used exactly once, even when
  // some ring points are collinear (no T-junctions against the side faces).
  const capBelow = [], capAbove = [], centre = [cx, cy, cz];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    pushTri(capBelow, centre, p, q);      // faces +n: closes the lower half
    pushTri(capAbove, centre, q, p);      // faces -n: closes the upper half
  }
  if (capBelow.length === 0) return null;
  appendCap(aPos, aCol, capAbove, capColor);
  appendCap(bPos, bCol, capBelow, capColor);

  const above = { pos: new Float32Array(aPos), col: new Float32Array(aCol), kind: solid.kind };
  const below = { pos: new Float32Array(bPos), col: new Float32Array(bCol), kind: solid.kind };
  if (volume(above.pos) < minVolume || volume(below.pos) < minVolume) return null;
  return { above, below, capAbove: new Float32Array(capAbove), capBelow: new Float32Array(capBelow) };
}

function emit(outPos, outCol, poly, color) {
  for (let i = 1; i < poly.length - 1; i++) {
    if (pushTri(outPos, poly[0], poly[i], poly[i + 1])) {
      for (let k = 0; k < 3; k++) outCol.push(color[0], color[1], color[2]);
    }
  }
}

function appendCap(outPos, outCol, cap, color) {
  for (let i = 0; i < cap.length; i += 3) {
    outPos.push(cap[i], cap[i + 1], cap[i + 2]);
    outCol.push(color[0], color[1], color[2]);
  }
}

function dedupe(points, tolerance = 1e-4) {
  const seen = new Set(), out = [], inv = 1 / tolerance;
  for (const p of points) {
    const key = Math.round(p[0] * inv) + ',' + Math.round(p[1] * inv) + ',' + Math.round(p[2] * inv);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push([p[0], p[1], p[2]]);
  }
  return out;
}
