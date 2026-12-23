/**
 * Surveying Geometry Utilities:
 * Whole Circle Bearings (WCB, clockwise from North), DMS formatting,
 * traverse deflection/included angles, line-of-sight obstacle polygon intersection,
 * and point-to-segment hit testing.
 */

const TWO_PI = 2 * Math.PI;
const RAD2DEG = 180 / Math.PI;
const DEG2RAD = Math.PI / 180;

/**
 * Computes distance and Whole Circle Bearing (WCB in radians [0, 2*pi)) from p1(E,N) to p2(E,N).
 */
export function inverseBearingDistance(p1, p2) {
  const dE = p2.E - p1.E;
  const dN = p2.N - p1.N;
  const distance = Math.hypot(dE, dN);
  let bearingRad = Math.atan2(dE, dN);
  if (bearingRad < 0) bearingRad += TWO_PI;
  return {
    dE,
    dN,
    distance,
    bearingRad,
    bearingDeg: bearingRad * RAD2DEG
  };
}

/**
 * Formats radians or degrees into standard surveying WCB string: DDD° MM' SS"
 */
export function formatDMS(angleDeg, decimals = 0) {
  if (!Number.isFinite(angleDeg)) return "—";
  let norm = ((angleDeg % 360) + 360) % 360;
  let deg = Math.floor(norm);
  let remMin = (norm - deg) * 60;
  let min = Math.floor(remMin);
  let sec = (remMin - min) * 60;

  const factor = Math.pow(10, decimals);
  sec = Math.round(sec * factor) / factor;
  if (sec >= 60) {
    sec -= 60;
    min += 1;
  }
  if (min >= 60) {
    min -= 60;
    deg = (deg + 1) % 360;
  }

  const degStr = String(deg).padStart(3, "0");
  const minStr = String(min).padStart(2, "0");
  const secStr = decimals > 0 ? sec.toFixed(decimals).padStart(3 + decimals, "0") : String(Math.round(sec)).padStart(2, "0");
  return `${degStr}° ${minStr}' ${secStr}"`;
}

/**
 * Formats signed deflection angle in [-180°, +180°] as e.g. "12° 34' 10" R" or "05° 12' 00" L"
 */
export function formatDeflectionDMS(deflectionDeg) {
  if (!Number.isFinite(deflectionDeg)) return "—";
  const dir = deflectionDeg >= 0 ? "R" : "L";
  const absDeg = Math.abs(deflectionDeg);
  let deg = Math.floor(absDeg);
  let remMin = (absDeg - deg) * 60;
  let min = Math.floor(remMin);
  let sec = Math.round((remMin - min) * 60);
  if (sec >= 60) {
    sec -= 60;
    min += 1;
  }
  if (min >= 60) {
    min -= 60;
    deg += 1;
  }
  return `${deg}° ${String(min).padStart(2, "0")}' ${String(sec).padStart(2, "0")}" ${dir}`;
}

/**
 * Given three ordered stations prev -> curr -> next, returns:
 * - includedAngleDeg: clockwise angle from backsight (curr->prev) to foresight (curr->next) in [0, 360)
 * - interiorMinDeg: min(includedAngle, 360 - includedAngle) in [0, 180] (180° = straight line)
 * - deflectionDeg: signed turn from incoming forward bearing (prev->curr) to outgoing bearing (curr->next) in (-180, 180]
 */
export function computeBendAngles(prev, curr, next) {
  const inLeg = inverseBearingDistance(prev, curr);
  const backBearingDeg = (inLeg.bearingDeg + 180) % 360;
  const outLeg = inverseBearingDistance(curr, next);

  const includedAngleDeg = ((outLeg.bearingDeg - backBearingDeg) % 360 + 360) % 360;
  const interiorMinDeg = includedAngleDeg <= 180 ? includedAngleDeg : 360 - includedAngleDeg;

  let deflectionDeg = outLeg.bearingDeg - inLeg.bearingDeg;
  while (deflectionDeg > 180) deflectionDeg -= 360;
  while (deflectionDeg <= -180) deflectionDeg += 360;

  return {
    includedAngleDeg,
    interiorMinDeg,
    deflectionDeg,
    inDistance: inLeg.distance,
    outDistance: outLeg.distance
  };
}

/**
 * Proper 2D segment-segment intersection test between A-B and C-D.
 */
export function segmentsIntersect(a, b, c, d) {
  const orient = (p, q, r) => (q.E - p.E) * (r.N - p.N) - (q.N - p.N) * (r.E - p.E);
  const onSeg = (p, q, r) =>
    q.E <= Math.max(p.E, r.E) + 1e-9 &&
    q.E >= Math.min(p.E, r.E) - 1e-9 &&
    q.N <= Math.max(p.N, r.N) + 1e-9 &&
    q.N >= Math.min(p.N, r.N) - 1e-9;

  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);

  if (((o1 > 1e-9 && o2 < -1e-9) || (o1 < -1e-9 && o2 > 1e-9)) && ((o3 > 1e-9 && o4 < -1e-9) || (o3 < -1e-9 && o4 > 1e-9))) {
    return true;
  }
  if (Math.abs(o1) <= 1e-9 && onSeg(a, c, b)) return true;
  if (Math.abs(o2) <= 1e-9 && onSeg(a, d, b)) return true;
  if (Math.abs(o3) <= 1e-9 && onSeg(c, a, d)) return true;
  if (Math.abs(o4) <= 1e-9 && onSeg(c, b, d)) return true;
  return false;
}

export function pointInPolygon(pt, vertices) {
  if (!vertices || vertices.length < 3) return false;
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const xi = vertices[i].E, yi = vertices[i].N;
    const xj = vertices[j].E, yj = vertices[j].N;
    const intersect = yi > pt.N !== yj > pt.N && pt.E < ((xj - xi) * (pt.N - yi)) / (yj - yi + 1e-15) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Checks if sightline p1-p2 intersects any obstacle polygon in `obstacles`.
 * Returns array of blocking obstacle IDs/names.
 */
export function checkLineOfSight(p1, p2, obstacles = []) {
  const blockers = [];
  for (const obs of obstacles) {
    if (!obs.vertices || obs.vertices.length < 3 || obs.enabled === false) continue;
    let hit = pointInPolygon(p1, obs.vertices) || pointInPolygon(p2, obs.vertices);
    if (!hit) {
      const verts = obs.vertices;
      for (let i = 0; i < verts.length; i++) {
        const v1 = verts[i];
        const v2 = verts[(i + 1) % verts.length];
        if (segmentsIntersect(p1, p2, v1, v2)) {
          hit = true;
          break;
        }
      }
    }
    if (hit) {
      blockers.push({ id: obs.id, name: obs.name || "Obstacle" });
    }
  }
  return blockers;
}

/**
 * Shortest distance from point P to segment A-B in world coordinates.
 */
export function distancePointToSegment(p, a, b) {
  const dx = b.E - a.E;
  const dy = b.N - a.N;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-12) return Math.hypot(p.E - a.E, p.N - a.N);
  let t = ((p.E - a.E) * dx + (p.N - a.N) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.E - (a.E + t * dx), p.N - (a.N + t * dy));
}

export { DEG2RAD, RAD2DEG };
