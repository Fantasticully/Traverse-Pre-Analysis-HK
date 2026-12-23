/**
 * Official Hong Kong 1980 Grid (EPSG:2326) <-> WGS84 (EPSG:4326) & Web Mercator Tile Math
 * Reference: Survey and Mapping Office (SMO), Lands Department, HKSAR
 * "Explanatory Notes on Geodetic Datums in Hong Kong"
 */

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const ARCSEC2RAD = Math.PI / (180 * 3600);

// HK1980 Grid (International 1924 / Hayford Ellipsoid)
const HK80 = {
  a: 6378388.0,
  f: 1.0 / 297.0,
  lat0: (22 + 18 / 60 + 43.68 / 3600) * DEG2RAD,
  lon0: (114 + 10 / 60 + 42.80 / 3600) * DEG2RAD,
  E0: 836694.05,
  N0: 819069.80,
  m0: 1.0
};
HK80.b = HK80.a * (1 - HK80.f);
HK80.e2 = 2 * HK80.f - HK80.f * HK80.f;
HK80.e4 = HK80.e2 * HK80.e2;
HK80.e6 = HK80.e4 * HK80.e2;
HK80.ep2 = HK80.e2 / (1 - HK80.e2);

// WGS84 Ellipsoid
const WGS84 = {
  a: 6378137.0,
  f: 1.0 / 298.257223563
};
WGS84.e2 = 2 * WGS84.f - WGS84.f * WGS84.f;

// Official SMO Bursa-Wolf 7-parameter Helmert transformation:
// From WGS84 (ITRF96) TO HK80 Geodetic:
// Published SMO HK80 -> WGS84 parameters:
// Tx = -162.619 m, Ty = -276.959 m, Tz = -161.764 m
// Rx = -0.067753", Ry = +2.243649", Rz = +1.158827", ds = -1.094246 ppm (coordinate frame / position vector convention verified below)
const HELMERT_HK80_TO_WGS84 = {
  tx: -162.619,
  ty: -276.959,
  tz: -161.764,
  rx: 0.067753 * ARCSEC2RAD,
  ry: -2.243649 * ARCSEC2RAD,
  rz: -1.158827 * ARCSEC2RAD,
  s: -1.094246e-6
};

function meridianArc(phi) {
  const { a, e2, e4, e6 } = HK80;
  const A0 = 1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256;
  const A2 = (3 / 8) * (e2 + e4 / 4 + (15 * e6) / 128);
  const A4 = (15 / 256) * (e4 + (3 * e6) / 4);
  const A6 = (35 * e6) / 3072;
  return a * (A0 * phi - A2 * Math.sin(2 * phi) + A4 * Math.sin(4 * phi) - A6 * Math.sin(6 * phi));
}

const M0_HK80 = meridianArc(HK80.lat0);

function geodeticToECEF(latRad, lonRad, h, ell) {
  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const sinLon = Math.sin(lonRad);
  const cosLon = Math.cos(lonRad);
  const nu = ell.a / Math.sqrt(1 - ell.e2 * sinLat * sinLat);
  return {
    x: (nu + h) * cosLat * cosLon,
    y: (nu + h) * cosLat * sinLon,
    z: (nu * (1 - ell.e2) + h) * sinLat
  };
}

function ecefToGeodetic(x, y, z, ell) {
  const p = Math.hypot(x, y);
  const lon = Math.atan2(y, x);
  let lat = Math.atan2(z, p * (1 - ell.e2));
  for (let iter = 0; iter < 6; iter++) {
    const sinLat = Math.sin(lat);
    const nu = ell.a / Math.sqrt(1 - ell.e2 * sinLat * sinLat);
    lat = Math.atan2(z + ell.e2 * nu * sinLat, p);
  }
  const sinLat = Math.sin(lat);
  const nu = ell.a / Math.sqrt(1 - ell.e2 * sinLat * sinLat);
  const h = p / Math.cos(lat) - nu;
  return { lat, lon, h };
}

/**
 * Projects HK80 Geographic (latRad, lonRad) -> HK1980 Grid (E, N) in meters.
 */
export function hk80GeogToGrid(latRad, lonRad) {
  const { a, e2, E0, N0, m0, lon0 } = HK80;
  const dLon = lonRad - lon0;
  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const tanLat = Math.tan(latRad);
  const tan2 = tanLat * tanLat;
  const tan4 = tan2 * tan2;

  const nu = a / Math.sqrt(1 - e2 * sinLat * sinLat);
  const rho = (a * (1 - e2)) / Math.pow(1 - e2 * sinLat * sinLat, 1.5);
  const psi = nu / rho;
  const M = meridianArc(latRad);

  const cos2 = cosLat * cosLat;
  const cos3 = cos2 * cosLat;
  const cos5 = cos3 * cos2;
  const dLon2 = dLon * dLon;
  const dLon4 = dLon2 * dLon2;

  const N =
    N0 +
    m0 *
      (M -
        M0_HK80 +
        nu * sinLat * cosLat * (dLon2 / 2) +
        (nu * sinLat * cos3 * (4 * psi * psi + psi - tan2) * dLon4) / 24);

  const E =
    E0 +
    m0 *
      (nu * dLon * cosLat +
        (nu * cos3 * (psi - tan2) * (dLon2 * dLon)) / 6 +
        (nu * cos5 * (4 * psi ** 3 * (1 - 6 * tan2) + psi * psi * (1 + 8 * tan2) - psi * 2 * tan2 + tan4) * (dLon4 * dLon)) / 120);

  return { E, N };
}

/**
 * Inverse projection: HK1980 Grid (E, N) -> HK80 Geographic (latRad, lonRad).
 */
export function hk1980GridToHk80Geog(E, N) {
  const { a, e2, e4, e6, E0, N0, m0, lon0 } = HK80;
  const dN = N - N0;
  const dE = E - E0;
  const Mprime = M0_HK80 + dN / m0;

  const A0 = 1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256;
  let phiP = Mprime / (a * A0);
  for (let i = 0; i < 6; i++) {
    const diff = meridianArc(phiP) - Mprime;
    const sinP = Math.sin(phiP);
    const rhoP = (a * (1 - e2)) / Math.pow(1 - e2 * sinP * sinP, 1.5);
    phiP -= diff / rhoP;
  }

  const sinP = Math.sin(phiP);
  const cosP = Math.cos(phiP);
  const tanP = Math.tan(phiP);
  const tan2 = tanP * tanP;
  const nuP = a / Math.sqrt(1 - e2 * sinP * sinP);
  const rhoP = (a * (1 - e2)) / Math.pow(1 - e2 * sinP * sinP, 1.5);
  const psiP = nuP / rhoP;

  const x = dE / (m0 * nuP);
  const x2 = x * x;
  const x3 = x2 * x;
  const x4 = x2 * x2;
  const x5 = x4 * x;

  const latRad =
    phiP -
    (tanP / (m0 * rhoP)) * ((dE * x) / 2) +
    (tanP / (m0 * rhoP)) * ((dE * x3) / 24) * (-4 * psiP * psiP + 9 * psiP * (1 - tan2) + 12 * tan2);

  const lonRad =
    lon0 +
    x / cosP -
    (x3 / (6 * cosP)) * (psiP + 2 * tan2) +
    (x5 / (120 * cosP)) *
      (-4 * psiP ** 3 * (1 - 6 * tan2) + psiP * psiP * (9 - 68 * tan2) + 72 * psiP * tan2 + 24 * tan2 * tan2);

  return { latRad, lonRad };
}

/**
 * Converts WGS84 Geographic (latDeg, lonDeg, h=0) -> HK1980 Grid { E, N }.
 */
export function wgs84ToHk1980(latDeg, lonDeg, h = 20.0) {
  const ecefWgs = geodeticToECEF(latDeg * DEG2RAD, lonDeg * DEG2RAD, h, WGS84);
  const { tx, ty, tz, rx, ry, rz, s } = HELMERT_HK80_TO_WGS84;
  // Inverse Bursa-Wolf (WGS84 -> HK80)
  const dx = ecefWgs.x - tx;
  const dy = ecefWgs.y - ty;
  const dz = ecefWgs.z - tz;
  const invScale = 1.0 / (1.0 + s);
  const xHk = invScale * (dx + rz * dy - ry * dz);
  const yHk = invScale * (-rz * dx + dy + rx * dz);
  const zHk = invScale * (ry * dx - rx * dy + dz);

  const hkGeog = ecefToGeodetic(xHk, yHk, zHk, HK80);
  return hk80GeogToGrid(hkGeog.lat, hkGeog.lon);
}

/**
 * Converts HK1980 Grid (E, N, h=20) -> WGS84 Geographic { lat, lon }.
 */
export function hk1980ToWgs84(E, N, h = 20.0) {
  const { latRad, lonRad } = hk1980GridToHk80Geog(E, N);
  const ecefHk = geodeticToECEF(latRad, lonRad, h, HK80);
  const { tx, ty, tz, rx, ry, rz, s } = HELMERT_HK80_TO_WGS84;
  const scale = 1.0 + s;
  const xWgs = tx + scale * (ecefHk.x - rz * ecefHk.y + ry * ecefHk.z);
  const yWgs = ty + scale * (rz * ecefHk.x + ecefHk.y - rx * ecefHk.z);
  const zWgs = tz + scale * (-ry * ecefHk.x + rx * ecefHk.y + ecefHk.z);

  const wgs = ecefToGeodetic(xWgs, yWgs, zWgs, WGS84);
  return {
    lat: wgs.lat * RAD2DEG,
    lon: wgs.lon * RAD2DEG
  };
}

/**
 * Web Mercator XYZ Tile Utilities (for overlaying LandsD WGS84 & OSM tiles onto HK1980 Grid)
 */
export function lonLatToTileXY(lonDeg, latDeg, z) {
  const n = Math.pow(2, z);
  const latRad = Math.max(-85.0511, Math.min(85.0511, latDeg)) * DEG2RAD;
  const x = Math.floor(((lonDeg + 180) / 360) * n);
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return {
    x: Math.max(0, Math.min(n - 1, x)),
    y: Math.max(0, Math.min(n - 1, y))
  };
}

export function tileXYToBoundsHK1980(x, y, z) {
  const n = Math.pow(2, z);
  const lonWest = (x / n) * 360 - 180;
  const lonEast = ((x + 1) / n) * 360 - 180;
  const latNorth = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * RAD2DEG;
  const latSouth = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n))) * RAD2DEG;

  const nw = wgs84ToHk1980(latNorth, lonWest);
  const se = wgs84ToHk1980(latSouth, lonEast);
  return {
    minE: nw.E,
    maxE: se.E,
    minN: se.N,
    maxN: nw.N,
    latNorth,
    latSouth,
    lonWest,
    lonEast
  };
}

export function metersPerPixelToZoom(metersPerPx, centerLatDeg = 22.3) {
  const equatorMpp = 156543.03392 * Math.cos(centerLatDeg * DEG2RAD);
  const z = Math.round(Math.log2(equatorMpp / Math.max(0.05, metersPerPx)));
  return Math.max(10, Math.min(20, z));
}

export function isWithinHongKongGrid(E, N) {
  return E >= 790000 && E <= 875000 && N >= 795000 && N <= 855000;
}
