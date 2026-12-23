/**
 * Project Schema, Instrument Presets, Built-in SMO Seed Control Stations,
 * and Ready-to-Run Surveying Design Templates.
 */

export const INSTRUMENT_PRESETS = {
  leica_ts16_1: {
    id: "leica_ts16_1",
    name: 'Leica TS16 1" (High Precision)',
    sigmaDirArcsec: 1.0,
    edmConstMm: 1.0,
    edmPpm: 1.5,
    centeringInstMm: 1.5,
    centeringTgtMm: 1.5,
    rounds: 2,
    forcedCentering: false
  },
  leica_ts16_3: {
    id: "leica_ts16_3",
    name: 'Leica TS16 3" (Cadastral / Cap. 473)',
    sigmaDirArcsec: 3.0,
    edmConstMm: 1.0,
    edmPpm: 1.5,
    centeringInstMm: 1.5,
    centeringTgtMm: 1.5,
    rounds: 2,
    forcedCentering: false
  },
  standard_5: {
    id: "standard_5",
    name: 'Standard 5" Total Station',
    sigmaDirArcsec: 5.0,
    edmConstMm: 2.0,
    edmPpm: 2.0,
    centeringInstMm: 2.0,
    centeringTgtMm: 2.0,
    rounds: 2,
    forcedCentering: false
  },
  trimble_s9_05: {
    id: "trimble_s9_05",
    name: 'Trimble S9 0.5" (Forced Centering)',
    sigmaDirArcsec: 0.5,
    edmConstMm: 0.8,
    edmPpm: 1.0,
    centeringInstMm: 0.2,
    centeringTgtMm: 0.2,
    rounds: 4,
    forcedCentering: true
  },
  custom: {
    id: "custom",
    name: "Custom Stochastic Model",
    sigmaDirArcsec: 3.0,
    edmConstMm: 1.5,
    edmPpm: 2.0,
    centeringInstMm: 1.5,
    centeringTgtMm: 1.5,
    rounds: 2,
    forcedCentering: false
  }
};

/**
 * Representative HK1980 SMO Geodetic Control Stations (Tsim Sha Tsui / Victoria Harbour / Central corridor)
 * Available immediately offline and merged/updated seamlessly when live CSDI WFS connects.
 */
export const SEED_SMO_STATIONS = [
  {
    smoKey: "trig:86",
    layerType: "smo_trig",
    stnNo: "86",
    stnName: "SIGNAL HILL",
    locality: "TSIM SHA TSUI (BLACKHEAD POINT)",
    monuType: "TYPE B BEACON PILLAR",
    E: 836015.421,
    N: 817496.284,
    hkpd: 42.15,
    suggestedSigmaMm: 3.0,
    isSeed: true
  },
  {
    smoKey: "trig:99",
    layerType: "smo_trig",
    stnNo: "99",
    stnName: "VICTORIA PEAK",
    locality: "THE PEAK, HONG KONG ISLAND",
    monuType: "TYPE A TRIG PILLAR",
    E: 833008.112,
    N: 815192.64,
    hkpd: 552.0,
    suggestedSigmaMm: 3.0,
    isSeed: true
  },
  {
    smoKey: "trig:202",
    layerType: "smo_trig",
    stnNo: "202",
    stnName: "KING'S PARK",
    locality: "HO MAN TIN / KING'S PARK",
    monuType: "BEACON PILLAR",
    E: 835852.735,
    N: 819214.118,
    hkpd: 66.42,
    suggestedSigmaMm: 3.0,
    isSeed: true
  },
  {
    smoKey: "traverse:1104.01",
    layerType: "smo_traverse",
    stnNo: "1104.01",
    stnName: "TSM 1104.01",
    locality: "SALISBURY ROAD, CULTURAL CENTRE",
    monuType: "PICKET BOX (MAIN TRAVERSE)",
    E: 835560.24,
    N: 817255.61,
    hkpd: 4.82,
    suggestedSigmaMm: 5.0,
    isSeed: true
  },
  {
    smoKey: "traverse:1104.02",
    layerType: "smo_traverse",
    stnNo: "1104.02",
    stnName: "TSM 1104.02",
    locality: "CANTON ROAD / STAR FERRY PIER",
    monuType: "STEEL ROD IN PICKET BOX",
    E: 835398.815,
    N: 817318.92,
    hkpd: 4.55,
    suggestedSigmaMm: 5.0,
    isSeed: true
  },
  {
    smoKey: "traverse:1104.03",
    layerType: "smo_traverse",
    stnNo: "1104.03",
    stnName: "TSM 1104.03",
    locality: "SALISBURY ROAD / NATHAN ROAD",
    monuType: "PICKET BOX (MAIN TRAVERSE)",
    E: 835718.32,
    N: 817268.4,
    hkpd: 4.65,
    suggestedSigmaMm: 5.0,
    isSeed: true
  },
  {
    smoKey: "traverse:1104.08",
    layerType: "smo_traverse",
    stnNo: "1104.08",
    stnName: "TSM 1104.08",
    locality: "CHATHAM ROAD SOUTH / MODY ROAD",
    monuType: "PICKET BOX (MAIN TRAVERSE)",
    E: 835886.105,
    N: 817582.44,
    hkpd: 6.18,
    suggestedSigmaMm: 5.0,
    isSeed: true
  },
  {
    smoKey: "traverse:1104.09",
    layerType: "smo_traverse",
    stnNo: "1104.09",
    stnName: "TSM 1104.09",
    locality: "CHATHAM ROAD SOUTH / CAMERON ROAD",
    monuType: "PICKET BOX (MAIN TRAVERSE)",
    E: 835918.42,
    N: 817708.85,
    hkpd: 6.45,
    suggestedSigmaMm: 5.0,
    isSeed: true
  },
  {
    smoKey: "traverse:4077.02",
    layerType: "smo_traverse",
    isUsm: true,
    stnNo: "4077.02",
    stnName: "USM 4077.02",
    locality: "MODY ROAD EAST / CHATHAM ROAD SOUTH",
    monuType: "USM",
    E: 836010.85,
    N: 817614.2,
    hkpd: 5.92,
    suggestedSigmaMm: 5.0,
    isSeed: true
  },
  {
    smoKey: "traverse:2108.014",
    layerType: "smo_traverse",
    stnNo: "2108.014",
    stnName: "TSM 2108.014",
    locality: "PEKING ROAD / NATHAN ROAD",
    monuType: "BRASS NAIL (MINOR TRAVERSE)",
    E: 835692.45,
    N: 817512.11,
    hkpd: 8.31,
    suggestedSigmaMm: 8.0,
    isSeed: true
  },
  {
    smoKey: "traverse:2108.019",
    layerType: "smo_traverse",
    stnNo: "2108.019",
    stnName: "TSM 2108.019",
    locality: "HANKOW ROAD / MIDDLE ROAD",
    monuType: "SURVEY NAIL (MINOR TRAVERSE)",
    E: 835604.9,
    N: 817435.75,
    hkpd: 6.94,
    suggestedSigmaMm: 8.0,
    isSeed: true
  },
  {
    smoKey: "lvl_usm:201088",
    layerType: "smo_levelled_usm",
    isUsm: true,
    stnNo: "201088",
    stnName: "L-USM 201088",
    locality: "CHATHAM ROAD SOUTH FOOTWAY",
    monuType: "USM",
    E: 835812.64,
    N: 817488.15,
    hkpd: 5.74,
    claAccuracy: "1ST",
    levAccuracy: "1ST",
    suggestedSigmaMm: 6.0,
    isSeed: true
  },
  {
    smoKey: "bm:201045",
    layerType: "smo_bm",
    stnNo: "201045",
    stnName: "BM 201045",
    locality: "SALISBURY ROAD PROMENADE",
    monuType: "STAINLESS STEEL BOLT",
    E: 835718.32,
    N: 817268.4,
    hkpd: 4.19,
    claAccuracy: "1ST",
    levAccuracy: "1ST",
    suggestedSigmaMm: 10.0,
    isSeed: true
  }
];

/**
 * Generates pre-built traverse design templates so users can immediately explore
 * closed link, braced network, closed loop, or hanging traverse behavior.
 */
export function createTemplateProject(templateId = "hk_smo_link") {
  const base = {
    meta: {
      title: "TST Salisbury–Chatham Road Cadastral Link Traverse",
      createdAt: new Date().toISOString(),
      coordinateSystem: "HK1980 Grid (EPSG:2326)"
    },
    controlSourceMode: "hybrid", // 'hybrid' | 'smo' | 'self'
    intendedTopology: "closed_link",
    requireTwoStartRos: true,
    requireTwoCloseRos: false, // false = allows 1 or 2 ROs at Closing Station; true = requires 2 ROs at Close too
    confidenceLevel: "95",
    ellipseScale: 1500,
    instrument: { ...INSTRUMENT_PRESETS.leica_ts16_3 },
    standard: {
      presetId: "hk_cap473_v5",
      overrides: {}
    },
    background: {
      mode: "landsd_basemap", // 'grid' | 'landsd_basemap' | 'landsd_imagery' | 'osm' | 'site_image'
      showLabelsOverlay: true,
      labelLang: "en",
      tileOpacity: 0.85,
      showSmoTrig: true,
      showSmoTraverse: true,
      showSmoLevelledUsm: true,
      showSmoBm: true,
      siteImage: null // { dataUrl, width, height, opacity, locked, calibration: { p1Px, p1World, p2Px, p2World } }
    },
    layers: {
      showBearingsDistances: true,
      showDeflections: false,
      showAbsEllipses: true,
      showRelEllipses: true,
      showRedundancy: false,
      showObstacles: true,
      showGhostSnapshot: true
    },
    stations: [],
    legs: [],
    obstacles: []
  };

  if (templateId === "blank") {
    base.meta.title = "New Traverse Pre-Analysis Design";
    return base;
  }

  if (templateId === "hk_smo_link") {
    base.stations = [
      {
        id: "C1",
        name: "TSM 1104.01",
        role: "fixed",
        controlRole: "start",
        source: "smo_traverse",
        E: 835560.24,
        N: 817255.61,
        weighted: false,
        sigmaEMm: 5.0,
        sigmaNMm: 5.0,
        locked: true,
        smoMeta: { stnNo: "1104.01", stnName: "TSM 1104.01", monuType: "PICKET BOX (MAIN TRAVERSE)", locality: "SALISBURY ROAD", hkpd: 4.82 }
      },
      {
        id: "RO_1104_02",
        name: "TSM 1104.02",
        role: "ro",
        source: "smo_traverse",
        E: 835398.815,
        N: 817318.92,
        locked: true,
        smoMeta: { stnNo: "1104.02", stnName: "TSM 1104.02", monuType: "STEEL ROD IN PICKET BOX", locality: "STAR FERRY PIER", hkpd: 4.55 }
      },
      {
        id: "RO_1104_03",
        name: "TSM 1104.03",
        role: "ro",
        source: "smo_traverse",
        E: 835718.32,
        N: 817268.4,
        locked: true,
        smoMeta: { stnNo: "1104.03", stnName: "TSM 1104.03", monuType: "PICKET BOX (MAIN TRAVERSE)", locality: "SALISBURY ROAD / NATHAN ROAD", hkpd: 4.65 }
      },
      {
        id: "T1",
        name: "T1",
        role: "traverse",
        source: "user_traverse",
        E: 835638.0,
        N: 817302.0,
        locked: false
      },
      {
        id: "T2",
        name: "T2",
        role: "traverse",
        source: "user_traverse",
        E: 835724.0,
        N: 817355.0,
        locked: false
      },
      {
        id: "T3",
        name: "T3",
        role: "traverse",
        source: "user_traverse",
        E: 835792.0,
        N: 817440.0,
        locked: false
      },
      {
        id: "T4",
        name: "T4",
        role: "traverse",
        source: "user_traverse",
        E: 835842.0,
        N: 817516.0,
        locked: false
      },
      {
        id: "C2",
        name: "TSM 1104.08",
        role: "fixed",
        controlRole: "close",
        source: "smo_traverse",
        E: 835886.105,
        N: 817582.44,
        weighted: false,
        sigmaEMm: 5.0,
        sigmaNMm: 5.0,
        locked: true,
        smoMeta: { stnNo: "1104.08", stnName: "TSM 1104.08", monuType: "PICKET BOX (MAIN TRAVERSE)", locality: "CHATHAM ROAD SOUTH / MODY ROAD", hkpd: 6.18 }
      },
      {
        id: "RO_1104_09",
        name: "TSM 1104.09",
        role: "ro",
        source: "smo_traverse",
        E: 835918.42,
        N: 817708.85,
        locked: true,
        smoMeta: { stnNo: "1104.09", stnName: "TSM 1104.09", monuType: "PICKET BOX (MAIN TRAVERSE)", locality: "CHATHAM ROAD SOUTH / CAMERON ROAD", hkpd: 6.45 }
      },
      {
        id: "RO_4077_02",
        name: "USM 4077.02",
        role: "ro",
        source: "smo_traverse",
        E: 836010.85,
        N: 817614.2,
        locked: true,
        smoMeta: { stnNo: "4077.02", stnName: "USM 4077.02", monuType: "USM", locality: "MODY ROAD EAST / CHATHAM ROAD SOUTH", hkpd: 5.92 }
      }
    ];
    base.legs = [
      { id: "L_S_RO1", from: "C1", to: "RO_1104_02", type: "ro_sight", roGroup: "start", edmMode: "none", enabled: true },
      { id: "L_S_RO2", from: "C1", to: "RO_1104_03", type: "ro_sight", roGroup: "start", edmMode: "none", enabled: true },
      { id: "L1", from: "C1", to: "T1", type: "chain", edmMode: "reciprocal", enabled: true },
      { id: "L2", from: "T1", to: "T2", type: "chain", edmMode: "reciprocal", enabled: true },
      { id: "L3", from: "T2", to: "T3", type: "chain", edmMode: "reciprocal", enabled: true },
      { id: "L4", from: "T3", to: "T4", type: "chain", edmMode: "reciprocal", enabled: true },
      { id: "L5", from: "T4", to: "C2", type: "chain", edmMode: "reciprocal", enabled: true },
      { id: "L_C_RO1", from: "C2", to: "RO_1104_09", type: "ro_sight", roGroup: "close", edmMode: "none", enabled: true },
      { id: "L_C_RO2", from: "C2", to: "RO_4077_02", type: "ro_sight", roGroup: "close", edmMode: "none", enabled: true }
    ];
    base.obstacles = [
      {
        id: "OBS_BLDG_1",
        name: "Hotel / Commercial Block",
        enabled: true,
        vertices: [
          { E: 835665, N: 817375 },
          { E: 835742, N: 817415 },
          { E: 835718, N: 817465 },
          { E: 835642, N: 817425 }
        ]
      }
    ];
    return base;
  }

  if (templateId === "braced_short_leg") {
    base.meta.title = "Braced Urban Network with Short Leg (2 Start ROs + 1 Close RO)";
    base.controlSourceMode = "self";
    base.intendedTopology = "braced";
    base.stations = [
      { id: "RO1", name: "RO-N1", role: "ro", source: "user_control", E: 835500.0, N: 817620.0, locked: false },
      { id: "RO2", name: "RO-W2", role: "ro", source: "user_control", E: 835345.0, N: 817415.0, locked: false },
      { id: "RO3", name: "RO-E1", role: "ro", source: "user_control", E: 835900.0, N: 817555.0, locked: false },
      { id: "C1", name: "CTRL-A", role: "fixed", controlRole: "start", source: "user_control", E: 835500.0, N: 817400.0, weighted: true, sigmaEMm: 4.0, sigmaNMm: 4.0, locked: false },
      { id: "S1", name: "S1", role: "traverse", source: "user_traverse", E: 835585.0, N: 817410.0, locked: false },
      { id: "S2", name: "S2", role: "traverse", source: "user_traverse", E: 835601.0, N: 817414.0, locked: false }, // 16.5m short leg!
      { id: "S3", name: "S3", role: "traverse", source: "user_traverse", E: 835680.0, N: 817485.0, locked: false },
      { id: "S4", name: "S4", role: "traverse", source: "user_traverse", E: 835610.0, N: 817535.0, locked: false },
      { id: "C2", name: "CTRL-B", role: "fixed", controlRole: "close", source: "user_control", E: 835755.0, N: 817525.0, weighted: true, sigmaEMm: 4.0, sigmaNMm: 4.0, locked: false }
    ];
    base.legs = [
      { id: "L0A", from: "C1", to: "RO1", type: "ro_sight", roGroup: "start", edmMode: "none", enabled: true },
      { id: "L0B", from: "C1", to: "RO2", type: "ro_sight", roGroup: "start", edmMode: "none", enabled: true },
      { id: "L0C", from: "C2", to: "RO3", type: "ro_sight", roGroup: "close", edmMode: "none", enabled: true },
      { id: "L1", from: "C1", to: "S1", type: "chain", edmMode: "reciprocal", enabled: true },
      { id: "L2", from: "S1", to: "S2", type: "chain", edmMode: "reciprocal", enabled: true },
      { id: "L3", from: "S2", to: "S3", type: "chain", edmMode: "reciprocal", enabled: true },
      { id: "L4", from: "S3", to: "C2", type: "chain", edmMode: "reciprocal", enabled: true },
      { id: "L5", from: "S1", to: "S4", type: "crosstie", edmMode: "reciprocal", enabled: true },
      { id: "L6", from: "S4", to: "S3", type: "crosstie", edmMode: "reciprocal", enabled: true }
    ];
    return base;
  }

  if (templateId === "closed_loop") {
    base.meta.title = "Closed Loop Site Boundary Traverse (2 Origin ROs)";
    base.intendedTopology = "closed_loop";
    base.stations = [
      {
        id: "RO_86",
        name: "TRIG 86",
        role: "ro",
        source: "smo_trig",
        E: 836015.421,
        N: 817496.284,
        locked: true,
        smoMeta: { stnNo: "86", stnName: "SIGNAL HILL", monuType: "TYPE B BEACON PILLAR", locality: "TSIM SHA TSUI", hkpd: 42.15 }
      },
      {
        id: "RO_1104_02",
        name: "TSM 1104.02",
        role: "ro",
        source: "smo_traverse",
        E: 835398.815,
        N: 817318.92,
        locked: true,
        smoMeta: { stnNo: "1104.02", stnName: "TSM 1104.02", monuType: "STEEL ROD IN PICKET BOX", locality: "STAR FERRY PIER", hkpd: 4.55 }
      },
      {
        id: "C1",
        name: "TSM 1104.01",
        role: "fixed",
        controlRole: "start",
        source: "smo_traverse",
        E: 835560.24,
        N: 817255.61,
        weighted: false,
        locked: true,
        smoMeta: { stnNo: "1104.01", stnName: "TSM 1104.01", monuType: "PICKET BOX", locality: "SALISBURY ROAD", hkpd: 4.82 }
      },
      { id: "LP1", name: "P1", role: "traverse", source: "user_traverse", E: 835665.0, N: 817265.0, locked: false },
      { id: "LP2", name: "P2", role: "traverse", source: "user_traverse", E: 835690.0, N: 817360.0, locked: false },
      { id: "LP3", name: "P3", role: "traverse", source: "user_traverse", E: 835595.0, N: 817382.0, locked: false },
      { id: "LP4", name: "P4", role: "traverse", source: "user_traverse", E: 835535.0, N: 817325.0, locked: false }
    ];
    base.legs = [
      { id: "LR1", from: "C1", to: "RO_86", type: "ro_sight", roGroup: "start", edmMode: "none", enabled: true },
      { id: "LR2", from: "C1", to: "RO_1104_02", type: "ro_sight", roGroup: "start", edmMode: "none", enabled: true },
      { id: "LL1", from: "C1", to: "LP1", type: "chain", edmMode: "reciprocal", enabled: true },
      { id: "LL2", from: "LP1", to: "LP2", type: "chain", edmMode: "reciprocal", enabled: true },
      { id: "LL3", from: "LP2", to: "LP3", type: "chain", edmMode: "reciprocal", enabled: true },
      { id: "LL4", from: "LP3", to: "LP4", type: "chain", edmMode: "reciprocal", enabled: true },
      { id: "LL5", from: "LP4", to: "C1", type: "chain", edmMode: "reciprocal", enabled: true }
    ];
    return base;
  }

  if (templateId === "open_hanging") {
    base.meta.title = "Open / Hanging Spur Traverse (Cap. 473 Non-Compliance Demo)";
    base.intendedTopology = "open";
    base.stations = [
      {
        id: "RO_86",
        name: "TRIG 86",
        role: "ro",
        source: "smo_trig",
        E: 836015.421,
        N: 817496.284,
        locked: true,
        smoMeta: { stnNo: "86", stnName: "SIGNAL HILL", monuType: "TYPE B BEACON PILLAR", locality: "TSIM SHA TSUI", hkpd: 42.15 }
      },
      {
        id: "C1",
        name: "TSM 1104.01",
        role: "fixed",
        source: "smo_traverse",
        E: 835560.24,
        N: 817255.61,
        weighted: false,
        locked: true,
        smoMeta: { stnNo: "1104.01", stnName: "TSM 1104.01", monuType: "PICKET BOX", locality: "SALISBURY ROAD", hkpd: 4.82 }
      },
      { id: "H1", name: "H1", role: "traverse", source: "user_traverse", E: 835645.0, N: 817295.0, locked: false },
      { id: "H2", name: "H2", role: "traverse", source: "user_traverse", E: 835735.0, N: 817348.0, locked: false },
      { id: "H3", name: "H3", role: "traverse", source: "user_traverse", E: 835815.0, N: 817420.0, locked: false }
    ];
    base.legs = [
      { id: "LH0", from: "C1", to: "RO_86", type: "ro_sight", edmMode: "none", enabled: true },
      { id: "LH1", from: "C1", to: "H1", type: "chain", edmMode: "reciprocal", enabled: true },
      { id: "LH2", from: "H1", to: "H2", type: "chain", edmMode: "reciprocal", enabled: true },
      { id: "LH3", from: "H2", to: "H3", type: "chain", edmMode: "single", enabled: true }
    ];
    return base;
  }

  return base;
}
