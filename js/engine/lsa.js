/**
 * Real-Time 2D Geodetic A-Priori Least Squares Adjustment (LSA) Engine
 *
 * Implements:
 * 1. Direction Model with per-setup orientation unknowns (z_i), handling single chains,
 *    closed links, closed loops, braced networks, multi-RO checks, and hanging traverses.
 * 2. Block-correlated stochastic model C_l separating round-reducible instrument noise
 *    from setup-fixed centering error (including exact ray-to-ray setup centering correlation).
 * 3. Weighted (stochastic) vs. strictly fixed control stations.
 * 4. 1-sigma and 95% 2D confidence (chi-square = 5.9915 -> k = 2.4477) absolute & relative ellipses.
 * 5. Local redundancy numbers r_i, Minimal Detectable Blunder (MDB), and External Reliability.
 * 6. Exact additive variance-covariance error budget breakdown (Angular vs. Centering vs. EDM vs. Control).
 */

import { zeros, transpose, matMul, computeNormalMatrix, invertSymmetricPD, eigen2x2Ellipse } from "./matrix.js";
import { inverseBearingDistance, computeBendAngles, checkLineOfSight } from "./geometry.js";

export const CHI2_2D_95_SCALE = Math.sqrt(5.99146454710798); // ~2.447746830680816
export const MDB_DELTA0 = 4.13; // Baarda non-centrality parameter (alpha = 0.1%, power = 80%)
const ARCSEC2RAD = Math.PI / (180 * 3600);
const RAD2ARCSEC = (180 * 3600) / Math.PI;

/**
 * Resolves effective instrument/centering parameters for a station or leg.
 */
export function resolveStationSetupParams(station, globalInstrument) {
  const ov = station.overrides || {};
  const forced = ov.forcedCentering === true || globalInstrument.forcedCentering === true;
  const rounds = Math.max(1, Number(ov.rounds ?? globalInstrument.rounds ?? 2));
  const instCentMm = forced
    ? Number(ov.centeringInstMm ?? 0.2)
    : Number(ov.centeringInstMm ?? globalInstrument.centeringInstMm ?? 1.5);
  const tgtCentMm = forced
    ? Number(ov.centeringTgtMm ?? 0.2)
    : Number(ov.centeringTgtMm ?? globalInstrument.centeringTgtMm ?? 1.5);

  return {
    rounds,
    forced,
    sigmaDirArcsec: Number(ov.sigmaDirArcsec ?? globalInstrument.sigmaDirArcsec ?? 3.0),
    edmConstMm: Number(globalInstrument.edmConstMm ?? 1.0),
    edmPpm: Number(globalInstrument.edmPpm ?? 1.5),
    instCentM: Math.max(0, instCentMm) / 1000.0,
    tgtCentM: Math.max(0, tgtCentMm) / 1000.0
  };
}

/**
 * Detects traverse topology classification and extracts ordered chain path if present.
 */
export function classifyTopology(stations, legs) {
  const stnMap = new Map(stations.map((s) => [s.id, s]));
  const activeLegs = legs.filter((l) => l.enabled !== false && stnMap.has(l.from) && stnMap.has(l.to));

  // Separate non-RO structural legs from RO sightlines
  const structuralLegs = activeLegs.filter((l) => {
    const a = stnMap.get(l.from);
    const b = stnMap.get(l.to);
    return a.role !== "ro" && b.role !== "ro" && l.type !== "ro_sight";
  });

  const roLegs = activeLegs.filter((l) => {
    const a = stnMap.get(l.from);
    const b = stnMap.get(l.to);
    return a.role === "ro" || b.role === "ro" || l.type === "ro_sight";
  });

  const traverseStations = stations.filter((s) => s.role === "traverse");
  const controlStations = stations.filter((s) => s.role === "fixed");

  // Adjacency on structural graph
  const adj = new Map();
  for (const s of stations) {
    if (s.role !== "ro") adj.set(s.id, []);
  }
  for (const leg of structuralLegs) {
    adj.get(leg.from)?.push({ neighborId: leg.to, leg });
    adj.get(leg.to)?.push({ neighborId: leg.from, leg });
  }

  // Connected components among stations with >= 1 structural leg + traverse stations
  const relevantIds = stations
    .filter((s) => s.role === "traverse" || (adj.get(s.id)?.length || 0) > 0)
    .map((s) => s.id);

  let componentCount = 0;
  const visited = new Set();
  for (const id of relevantIds) {
    if (visited.has(id)) continue;
    componentCount++;
    const queue = [id];
    visited.add(id);
    while (queue.length) {
      const curr = queue.shift();
      for (const edge of adj.get(curr) || []) {
        if (!visited.has(edge.neighborId)) {
          visited.add(edge.neighborId);
          queue.push(edge.neighborId);
        }
      }
    }
  }

  // Count degree & hanging traverse nodes
  let maxTraverseDegree = 0;
  let hangingTraverseCount = 0;
  for (const s of traverseStations) {
    const deg = (adj.get(s.id) || []).length;
    if (deg > maxTraverseDegree) maxTraverseDegree = deg;
    if (deg <= 1) hangingTraverseCount++;
  }

  const hasCrossTies = structuralLegs.some((l) => l.type === "crosstie") || maxTraverseDegree > 2;
  const connectedControls = controlStations.filter((c) => (adj.get(c.id) || []).length > 0);

  // Cycle check: E - V + C on structural subgraph
  const activeNodes = relevantIds.length;
  const cycleRank = Math.max(0, structuralLegs.length - activeNodes + componentCount);

  let detectedType = "empty";
  if (traverseStations.length === 0 && structuralLegs.length === 0) {
    detectedType = "empty";
  } else if (componentCount > 1) {
    detectedType = "disconnected";
  } else if (hangingTraverseCount > 0 || (connectedControls.length === 1 && cycleRank === 0)) {
    detectedType = "open";
  } else if (hasCrossTies || cycleRank > 1) {
    detectedType = "braced";
  } else if (connectedControls.length >= 2 && hangingTraverseCount === 0) {
    detectedType = "closed_link";
  } else if (connectedControls.length === 1 && cycleRank >= 1) {
    detectedType = "closed_loop";
  } else {
    detectedType = "custom";
  }

  // Reconstruct primary chain sequence for bend/deflection & Cap. 473 station-between-control checks
  const chainLegs = structuralLegs.filter((l) => l.type !== "crosstie");
  const chainPath = extractOrderedChain(stations, chainLegs);

  return {
    detectedType,
    structuralLegs,
    roLegs,
    activeLegs,
    traverseCount: traverseStations.length,
    controlCount: connectedControls.length,
    hangingTraverseCount,
    componentCount,
    cycleRank,
    chainPath
  };
}

function extractOrderedChain(stations, chainLegs) {
  if (chainLegs.length === 0) return [];
  const stnMap = new Map(stations.map((s) => [s.id, s]));
  const adj = new Map();
  for (const l of chainLegs) {
    if (!adj.has(l.from)) adj.set(l.from, []);
    if (!adj.has(l.to)) adj.set(l.to, []);
    adj.get(l.from).push(l.to);
    adj.get(l.to).push(l.from);
  }
  // Prefer starting at a degree-1 fixed control station, else any fixed control, else degree-1 node
  let startId = null;
  for (const [id, nbrs] of adj.entries()) {
    if (stnMap.get(id)?.role === "fixed" && nbrs.length === 1) {
      startId = id;
      break;
    }
  }
  if (!startId) {
    for (const [id] of adj.entries()) {
      if (stnMap.get(id)?.role === "fixed") {
        startId = id;
        break;
      }
    }
  }
  if (!startId) {
    for (const [id, nbrs] of adj.entries()) {
      if (nbrs.length === 1) {
        startId = id;
        break;
      }
    }
  }
  if (!startId) startId = chainLegs[0].from;

  const path = [startId];
  const usedEdges = new Set();
  let curr = startId;
  while (true) {
    const nbrs = adj.get(curr) || [];
    let next = null;
    for (const cand of nbrs) {
      const edgeKey = curr < cand ? `${curr}|${cand}` : `${cand}|${curr}`;
      if (!usedEdges.has(edgeKey)) {
        usedEdges.add(edgeKey);
        next = cand;
        break;
      }
    }
    if (!next) break;
    path.push(next);
    curr = next;
    if (curr === startId) break;
  }
  return path;
}

/**
 * Resolves the Starting Known Station (`startStation`), Closing Known Station (`closeStation`),
 * and all Reference Object (RO) sightlines explicitly attached to Start vs. Close.
 * Supports:
 * - Closed Link Traverse (distinct Start & Close stations, e.g., 2 Start ROs + 2 Close ROs, or 2 Start ROs + 1 Close RO)
 * - Closed Loop Traverse (Start === Close, sharing Start ROs)
 * - Shared ROs sighted from BOTH Start and Close setups (e.g., a prominent hilltop Trig beacon).
 */
export function resolveStartAndCloseSetup(project, chainPath = null) {
  const stations = project?.stations || [];
  const legs = (project?.legs || []).filter((l) => l.enabled !== false);
  const stnMap = new Map(stations.map((s) => [s.id, s]));
  const fixedStations = stations.filter((s) => s.role === "fixed");

  let startStation = fixedStations.find((s) => s.controlRole === "start") || null;
  let closeStation = fixedStations.find((s) => s.controlRole === "close") || null;

  const pathFixed = (chainPath || [])
    .map((id) => stnMap.get(id))
    .filter((s) => s && s.role === "fixed");

  if (!startStation) {
    startStation = pathFixed[0] || fixedStations[0] || null;
  }

  const isLoop =
    project?.intendedTopology === "closed_loop" ||
    (chainPath && chainPath.length >= 3 && chainPath[0] === chainPath[chainPath.length - 1]);

  if (!closeStation) {
    if (isLoop && startStation) {
      closeStation = startStation;
    } else {
      const otherFixed =
        pathFixed.filter((s) => s.id !== startStation?.id).pop() ||
        fixedStations.filter((s) => s.id !== startStation?.id).pop() ||
        null;
      closeStation = otherFixed;
    }
  }

  const collectRosForAnchor = (anchor) => {
    if (!anchor) return [];
    const list = [];
    for (const leg of legs) {
      const isRoLeg =
        leg.type === "ro_sight" ||
        stnMap.get(leg.from)?.role === "ro" ||
        stnMap.get(leg.to)?.role === "ro";
      if (!isRoLeg) continue;

      if (leg.from === anchor.id && stnMap.has(leg.to)) {
        list.push({ leg, roStation: stnMap.get(leg.to) });
      } else if (leg.to === anchor.id && stnMap.has(leg.from)) {
        list.push({ leg, roStation: stnMap.get(leg.from) });
      }
    }
    return list;
  };

  const startRos = collectRosForAnchor(startStation);
  const closeRos =
    closeStation && closeStation.id !== startStation?.id
      ? collectRosForAnchor(closeStation)
      : startRos;

  const roLegMeta = new Map();
  const roStationTags = new Map();

  startRos.forEach((item, idx) => {
    const tag = `START RO-${idx + 1}`;
    roLegMeta.set(item.leg.id, { group: "start", slot: idx + 1, tag, anchorId: startStation.id, anchorName: startStation.name });
    if (!roStationTags.has(item.roStation.id)) roStationTags.set(item.roStation.id, []);
    roStationTags.get(item.roStation.id).push(tag);
  });

  if (closeStation && closeStation.id !== startStation?.id) {
    closeRos.forEach((item, idx) => {
      const tag = `CLOSE RO-${idx + 1}`;
      roLegMeta.set(item.leg.id, { group: "close", slot: idx + 1, tag, anchorId: closeStation.id, anchorName: closeStation.name });
      if (!roStationTags.has(item.roStation.id)) roStationTags.set(item.roStation.id, []);
      roStationTags.get(item.roStation.id).push(tag);
    });
  }

  return {
    startStation,
    closeStation,
    isSameStartClose: Boolean(startStation && closeStation && startStation.id === closeStation.id),
    startRos,
    closeRos,
    roLegMeta,
    roStationTags
  };
}

/**
 * Main A-Priori LSA Entry Point.
 */
export function runPreAnalysisLSA(project) {
  const { stations = [], legs = [], obstacles = [], instrument = {}, confidenceLevel = "95" } = project;
  const confScale = confidenceLevel === "1sigma" ? 1.0 : CHI2_2D_95_SCALE;

  const stnMap = new Map(stations.map((s) => [s.id, s]));
  const topology = classifyTopology(stations, legs);

  // Early return if no unknown stations
  const traverseStations = stations.filter((s) => s.role === "traverse");
  const weightedControls = stations.filter((s) => s.role === "fixed" && s.weighted === true);

  if (traverseStations.length === 0 && weightedControls.length === 0) {
    return {
      ok: false,
      status: "empty",
      message: "Place at least one Fixed Control Station and one New Traverse Station to run pre-analysis.",
      topology,
      stationResults: new Map(),
      legResults: new Map(),
      observations: [],
      errorBudget: { angularPct: 0, centeringPct: 0, edmPct: 0, controlPct: 0 },
      summary: null
    };
  }

  // Check for zero-length legs (< 0.2 m)
  for (const leg of topology.activeLegs) {
    const s1 = stnMap.get(leg.from);
    const s2 = stnMap.get(leg.to);
    const { distance } = inverseBearingDistance(s1, s2);
    if (distance < 0.2) {
      return {
        ok: false,
        status: "coincident",
        message: `Stations ${s1.name} and ${s2.name} are nearly coincident (${distance.toFixed(2)} m). Drag them apart.`,
        topology,
        stationResults: new Map(),
        legResults: new Map(),
        observations: [],
        errorBudget: { angularPct: 0, centeringPct: 0, edmPct: 0, controlPct: 0 },
        summary: null
      };
    }
  }

  // 1. Determine occupied stations:
  // Any non-RO station with >= 2 active sightlines (including RO sightlines) is an occupied direction setup.
  const incidentByStn = new Map();
  for (const s of stations) incidentByStn.set(s.id, []);
  for (const leg of topology.activeLegs) {
    incidentByStn.get(leg.from)?.push({ targetId: leg.to, leg });
    incidentByStn.get(leg.to)?.push({ targetId: leg.from, leg });
  }

  const occupiedSetups = [];
  const occupiedSet = new Set();
  for (const s of stations) {
    if (s.role === "ro") continue;
    const rays = incidentByStn.get(s.id) || [];
    if (rays.length >= 2) {
      occupiedSetups.push({ station: s, rays });
      occupiedSet.add(s.id);
    }
  }

  // 2. Index Unknowns:
  // Coordinate unknowns (dE, dN) for all `traverse` stations AND `weighted` control stations
  const coordUnknownIndex = new Map(); // stationId -> base index (dE at idx, dN at idx+1)
  const unknownMeta = [];
  let uCount = 0;

  for (const s of stations) {
    if (s.role === "traverse" || (s.role === "fixed" && s.weighted === true)) {
      coordUnknownIndex.set(s.id, uCount);
      unknownMeta.push({ type: "E", stationId: s.id, name: s.name });
      unknownMeta.push({ type: "N", stationId: s.id, name: s.name });
      uCount += 2;
    }
  }

  const orientUnknownIndex = new Map(); // stationId -> index of dz_i
  for (const setup of occupiedSetups) {
    orientUnknownIndex.set(setup.station.id, uCount);
    unknownMeta.push({ type: "Z", stationId: setup.station.id, name: setup.station.name });
    uCount += 1;
  }

  // 3. Build Observations + Design Matrix A + Additive Covariance Components
  const observations = [];
  const setupBlocks = []; // tracks groups of direction indices sharing an instrument setup

  // 3a. Horizontal Direction Observations per occupied setup
  for (const setup of occupiedSetups) {
    const stnI = setup.station;
    const pI = resolveStationSetupParams(stnI, instrument);
    const dirObsIndices = [];

    for (const ray of setup.rays) {
      const stnJ = stnMap.get(ray.targetId);
      const pJ = resolveStationSetupParams(stnJ, instrument);
      const geom = inverseBearingDistance(stnI, stnJ);
      const legRounds = Number(ray.leg.roundsOverride ?? pI.rounds);

      const sigmaPointingRad = (pI.sigmaDirArcsec * ARCSEC2RAD) / Math.sqrt(legRounds);
      const varPointing = sigmaPointingRad * sigmaPointingRad;
      const varInstCent = (pI.instCentM / geom.distance) ** 2;
      const varTgtCent = stnJ.role === "ro" && geom.distance > 300 ? 0 : (pJ.tgtCentM / geom.distance) ** 2;

      const idx = observations.length;
      dirObsIndices.push(idx);
      observations.push({
        index: idx,
        type: "direction",
        fromId: stnI.id,
        toId: stnJ.id,
        legId: ray.leg.id,
        label: `Dir ${stnI.name} → ${stnJ.name}`,
        distance: geom.distance,
        bearingRad: geom.bearingRad,
        dE: geom.dE,
        dN: geom.dN,
        instCentM: pI.instCentM,
        varAngle: varPointing,
        varCent: varInstCent + varTgtCent,
        varEdm: 0,
        varCtrl: 0,
        sigmaTotal: Math.sqrt(varPointing + varInstCent + varTgtCent),
        unit: "arcsec"
      });
    }
    setupBlocks.push({ stationId: stnI.id, indices: dirObsIndices, instCentM: pI.instCentM });
  }

  // 3b. Horizontal EDM Distance Observations
  // Covers chain/cross-tie structural legs (reciprocal or one-way) AND any Reference Object (RO)
  // sightline whose EDM mode has been explicitly enabled. An RO is never an occupied setup, so a
  // reciprocal setting degrades safely to a single one-way shot from the non-RO anchor to the RO.
  // When both marks are strictly fixed this is a redundant check observation (zero design row);
  // when the anchor or RO is a weighted (unknown) control station it constrains those coordinates.
  for (const leg of topology.activeLegs) {
    if (!leg.edmMode || leg.edmMode === "none") continue;
    const stnA = stnMap.get(leg.from);
    const stnB = stnMap.get(leg.to);
    const mode = leg.edmMode || "reciprocal";
    const isRoLeg = stnA.role === "ro" || stnB.role === "ro" || leg.type === "ro_sight";

    const pairs = [];
    if (isRoLeg) {
      const anchor = stnA.role === "ro" ? stnB : stnA;
      const roStn = anchor === stnA ? stnB : stnA;
      pairs.push([anchor, roStn]);
    } else if (mode === "reciprocal") {
      if (occupiedSet.has(stnA.id) || !occupiedSet.has(stnB.id)) pairs.push([stnA, stnB]);
      if (occupiedSet.has(stnB.id)) pairs.push([stnB, stnA]);
      if (pairs.length === 0) pairs.push([stnA, stnB]);
    } else {
      pairs.push([stnA, stnB]);
    }

    for (const [fromStn, toStn] of pairs) {
      const pFrom = resolveStationSetupParams(fromStn, instrument);
      const pTo = resolveStationSetupParams(toStn, instrument);
      const geom = inverseBearingDistance(fromStn, toStn);
      const rounds = Number(leg.roundsOverride ?? pFrom.rounds);

      const edmBaseM = Math.hypot(pFrom.edmConstMm / 1000.0, pFrom.edmPpm * 1e-6 * geom.distance);
      const varEdm = (edmBaseM * edmBaseM) / rounds;
      const varCent = pFrom.instCentM ** 2 + pTo.tgtCentM ** 2;

      const idx = observations.length;
      observations.push({
        index: idx,
        type: "distance",
        fromId: fromStn.id,
        toId: toStn.id,
        legId: leg.id,
        label: `Dist ${fromStn.name} → ${toStn.name}`,
        distance: geom.distance,
        bearingRad: geom.bearingRad,
        dE: geom.dE,
        dN: geom.dN,
        varAngle: 0,
        varCent,
        varEdm,
        varCtrl: 0,
        sigmaTotal: Math.sqrt(varEdm + varCent),
        unit: "mm"
      });
    }
  }

  // 3c. Weighted Control Pseudo-Observations
  for (const ctrl of weightedControls) {
    const sigEM = Math.max(0.5, Number(ctrl.sigmaEMm ?? 5.0)) / 1000.0;
    const sigNM = Math.max(0.5, Number(ctrl.sigmaNMm ?? 5.0)) / 1000.0;

    observations.push({
      index: observations.length,
      type: "control_E",
      stationId: ctrl.id,
      label: `Prior E (${ctrl.name})`,
      varAngle: 0,
      varCent: 0,
      varEdm: 0,
      varCtrl: sigEM * sigEM,
      sigmaTotal: sigEM,
      unit: "mm"
    });
    observations.push({
      index: observations.length,
      type: "control_N",
      stationId: ctrl.id,
      label: `Prior N (${ctrl.name})`,
      varAngle: 0,
      varCent: 0,
      varEdm: 0,
      varCtrl: sigNM * sigNM,
      sigmaTotal: sigNM,
      unit: "mm"
    });
  }

  const nObs = observations.length;
  const dof = nObs - uCount;

  if (nObs === 0 || uCount === 0 || nObs < uCount) {
    return {
      ok: false,
      status: "underconstrained",
      message: buildDatumDiagnostic(stations, topology, nObs, uCount),
      topology,
      stationResults: new Map(),
      legResults: new Map(),
      observations,
      errorBudget: { angularPct: 0, centeringPct: 0, edmPct: 0, controlPct: 0 },
      summary: { nObs, uCount, dof }
    };
  }

  // 4. Populate Design Matrix A (nObs x uCount) and Covariance Matrices
  const A = zeros(nObs, uCount);
  const Cl = zeros(nObs, nObs);
  const ClAngle = zeros(nObs, nObs);
  const ClCent = zeros(nObs, nObs);
  const ClEdm = zeros(nObs, nObs);
  const ClCtrl = zeros(nObs, nObs);

  for (let k = 0; k < nObs; k++) {
    const obs = observations[k];
    if (obs.type === "direction") {
      const S2 = obs.distance * obs.distance;
      const idxI = coordUnknownIndex.get(obs.fromId);
      const idxJ = coordUnknownIndex.get(obs.toId);
      const idxZ = orientUnknownIndex.get(obs.fromId);

      // Direction D_ij = atan2(E_j - E_i, N_j - N_i) - z_i
      // dD/dE_i = -dN / S^2, dD/dN_i = +dE / S^2, dD/dE_j = +dN / S^2, dD/dN_j = -dE / S^2, dD/dz_i = -1
      if (idxI !== undefined) {
        A[k][idxI] = -obs.dN / S2;
        A[k][idxI + 1] = obs.dE / S2;
      }
      if (idxJ !== undefined) {
        A[k][idxJ] = obs.dN / S2;
        A[k][idxJ + 1] = -obs.dE / S2;
      }
      if (idxZ !== undefined) {
        A[k][idxZ] = -1.0;
      }
    } else if (obs.type === "distance") {
      const S = obs.distance;
      const idxI = coordUnknownIndex.get(obs.fromId);
      const idxJ = coordUnknownIndex.get(obs.toId);
      if (idxI !== undefined) {
        A[k][idxI] = -obs.dE / S;
        A[k][idxI + 1] = -obs.dN / S;
      }
      if (idxJ !== undefined) {
        A[k][idxJ] = obs.dE / S;
        A[k][idxJ + 1] = obs.dN / S;
      }
    } else if (obs.type === "control_E") {
      const idx = coordUnknownIndex.get(obs.stationId);
      A[k][idx] = 1.0;
    } else if (obs.type === "control_N") {
      const idx = coordUnknownIndex.get(obs.stationId);
      A[k][idx + 1] = 1.0;
    }

    ClAngle[k][k] = obs.varAngle;
    ClCent[k][k] = obs.varCent;
    ClEdm[k][k] = obs.varEdm;
    ClCtrl[k][k] = obs.varCtrl;
    Cl[k][k] = obs.varAngle + obs.varCent + obs.varEdm + obs.varCtrl;
  }

  // Off-diagonal setup centering correlation between rays at the same occupied setup:
  // Cov(D_ij, D_ik) = sigma_c_inst^2 * cos(alpha_ij - alpha_ik) / (S_ij * S_ik)
  for (const block of setupBlocks) {
    if (block.instCentM <= 0 || block.indices.length < 2) continue;
    const varC = block.instCentM * block.instCentM;
    const idxs = block.indices;
    for (let a = 0; a < idxs.length; a++) {
      for (let b = a + 1; b < idxs.length; b++) {
        const i1 = idxs[a];
        const i2 = idxs[b];
        const o1 = observations[i1];
        const o2 = observations[i2];
        const cov = (varC * Math.cos(o1.bearingRad - o2.bearingRad)) / (o1.distance * o2.distance);
        ClCent[i1][i2] = cov;
        ClCent[i2][i1] = cov;
        Cl[i1][i2] = cov;
        Cl[i2][i1] = cov;
      }
    }
  }

  // 5. Invert C_l -> Weight Matrix P, solve N = A^T P A -> Q_xx = N^-1
  const invClRes = invertSymmetricPD(Cl);
  if (!invClRes.ok) {
    return {
      ok: false,
      status: "singular_weights",
      message: "Observation stochastic model is singular (check zero standard deviations).",
      topology,
      stationResults: new Map(),
      legResults: new Map(),
      observations,
      errorBudget: { angularPct: 0, centeringPct: 0, edmPct: 0, controlPct: 0 },
      summary: { nObs, uCount, dof }
    };
  }
  const P = invClRes.inv;

  const { N, ATP } = computeNormalMatrix(A, P);
  const invNRes = invertSymmetricPD(N);

  if (!invNRes.ok) {
    const defMeta = invNRes.deficientIndex >= 0 ? unknownMeta[invNRes.deficientIndex] : null;
    return {
      ok: false,
      status: "datum_defect",
      message: buildDatumDiagnostic(stations, topology, nObs, uCount, defMeta),
      topology,
      stationResults: new Map(),
      legResults: new Map(),
      observations,
      errorBudget: { angularPct: 0, centeringPct: 0, edmPct: 0, controlPct: 0 },
      summary: { nObs, uCount, dof }
    };
  }

  const Qxx = invNRes.inv;

  // 6. Gain Matrix K = Q_xx * A^T * P for Redundancy & Exact Error Budget Decomposition
  const K = matMul(Qxx, ATP); // (uCount x nObs)
  const KT = transpose(K);

  // Decomposed parameter covariances: C_x_src = K * C_l_src * K^T
  const CxAngle = matMul(matMul(K, ClAngle), KT);
  const CxCent = matMul(matMul(K, ClCent), KT);
  const CxEdm = matMul(matMul(K, ClEdm), KT);
  const CxCtrl = matMul(matMul(K, ClCtrl), KT);

  // Hat matrix H = A * K (so R = I - A * Q_xx * A^T * P = I - H)
  const H = matMul(A, K);

  // 7. Observation Redundancy (r_i), MDB, and External Reliability
  let minRedundancy = Infinity;
  let minRedundancyObs = null;

  for (let k = 0; k < nObs; k++) {
    const obs = observations[k];
    const ri = Math.max(0, Math.min(1, 1.0 - H[k][k]));
    obs.redundancy = ri;

    if (obs.type !== "control_E" && obs.type !== "control_N") {
      if (ri < minRedundancy) {
        minRedundancy = ri;
        minRedundancyObs = obs;
      }
    }

    if (ri > 1e-4) {
      const mdbRaw = (MDB_DELTA0 * obs.sigmaTotal) / Math.sqrt(ri); // in rad or meters
      obs.mdbDisplay = obs.unit === "arcsec" ? mdbRaw * RAD2ARCSEC : mdbRaw * 1000.0;

      // External reliability: maximum 2D station coordinate shift caused by an undetected MDB_k:
      // dx = K[:, k] * mdbRaw
      let maxShiftM = 0;
      let maxShiftStn = "";
      for (const s of traverseStations) {
        const uIdx = coordUnknownIndex.get(s.id);
        const shiftE = K[uIdx][k] * mdbRaw;
        const shiftN = K[uIdx + 1][k] * mdbRaw;
        const shift2D = Math.hypot(shiftE, shiftN);
        if (shift2D > maxShiftM) {
          maxShiftM = shift2D;
          maxShiftStn = s.name;
        }
      }
      obs.extRelMm = maxShiftM * 1000.0;
      obs.extRelStation = maxShiftStn;
    } else {
      obs.mdbDisplay = Infinity;
      obs.extRelMm = Infinity;
      obs.extRelStation = "Unchecked";
    }
  }
  if (!Number.isFinite(minRedundancy)) minRedundancy = 0;

  // 8. Station Error Ellipses & Per-Station Error Budget
  const stationResults = new Map();
  let worstStation = null;
  let maxSemiMajorMm = 0;

  for (const s of stations) {
    const uIdx = coordUnknownIndex.get(s.id);
    if (uIdx === undefined) {
      stationResults.set(s.id, {
        stationId: s.id,
        isFixed: true,
        aMm: 0,
        bMm: 0,
        bearingDeg: 0,
        sigmaEMm: 0,
        sigmaNMm: 0
      });
      continue;
    }

    const varE = Qxx[uIdx][uIdx];
    const varN = Qxx[uIdx + 1][uIdx + 1];
    const covEN = Qxx[uIdx][uIdx + 1];
    const ell1 = eigen2x2Ellipse(varE, varN, covEN);

    const aMm = ell1.a * confScale * 1000.0;
    const bMm = ell1.b * confScale * 1000.0;

    // Project each noise source's 2x2 covariance along semi-major axis unit vector u = (uE, uN)
    const projVar = (Cx) => {
      const cEE = Cx[uIdx][uIdx];
      const cNN = Cx[uIdx + 1][uIdx + 1];
      const cEN = Cx[uIdx][uIdx + 1];
      return Math.max(0, ell1.uE * ell1.uE * cEE + 2 * ell1.uE * ell1.uN * cEN + ell1.uN * ell1.uN * cNN);
    };

    const vAng = projVar(CxAngle);
    const vCent = projVar(CxCent);
    const vEdm = projVar(CxEdm);
    const vCtrl = projVar(CxCtrl);
    const vSum = vAng + vCent + vEdm + vCtrl || 1e-18;

    const budget = {
      angularPct: (100 * vAng) / vSum,
      centeringPct: (100 * vCent) / vSum,
      edmPct: (100 * vEdm) / vSum,
      controlPct: (100 * vCtrl) / vSum
    };

    const res = {
      stationId: s.id,
      stationName: s.name,
      role: s.role,
      isFixed: false,
      a1SigmaM: ell1.a,
      b1SigmaM: ell1.b,
      aMm,
      bMm,
      bearingRad: ell1.bearingRad,
      bearingDeg: ell1.bearingDeg,
      sigmaEMm: ell1.sigmaE * confScale * 1000.0,
      sigmaNMm: ell1.sigmaN * confScale * 1000.0,
      sigma2DMm: ell1.sigma2D * 1000.0,
      confScale,
      budget
    };
    stationResults.set(s.id, res);

    if (s.role === "traverse" && aMm >= maxSemiMajorMm) {
      maxSemiMajorMm = aMm;
      worstStation = res;
    }
  }

  // 9. Relative Error Ellipses & LOS / Short-Leg Diagnostics per Leg
  const legResults = new Map();
  let totalTraverseLengthM = 0;
  let worstRelativeRatio = Infinity; // smaller denominator = worse (e.g. 1 : 4500)

  for (const leg of topology.activeLegs) {
    const s1 = stnMap.get(leg.from);
    const s2 = stnMap.get(leg.to);
    const geom = inverseBearingDistance(s1, s2);
    const blockers = checkLineOfSight(s1, s2, obstacles);

    const isStructural = s1.role !== "ro" && s2.role !== "ro" && leg.type !== "ro_sight";
    if (isStructural && leg.type !== "crosstie") {
      totalTraverseLengthM += geom.distance;
    }

    // Relative covariance Q_d = Q_ii + Q_jj - Q_ij - Q_ji
    const i1 = coordUnknownIndex.get(s1.id);
    const i2 = coordUnknownIndex.get(s2.id);
    let qEE = 0, qNN = 0, qEN = 0;
    if (i1 !== undefined) {
      qEE += Qxx[i1][i1];
      qNN += Qxx[i1 + 1][i1 + 1];
      qEN += Qxx[i1][i1 + 1];
    }
    if (i2 !== undefined) {
      qEE += Qxx[i2][i2];
      qNN += Qxx[i2 + 1][i2 + 1];
      qEN += Qxx[i2][i2 + 1];
    }
    if (i1 !== undefined && i2 !== undefined) {
      qEE -= 2 * Qxx[i1][i2];
      qNN -= 2 * Qxx[i1 + 1][i2 + 1];
      qEN -= Qxx[i1][i2 + 1] + Qxx[i1 + 1][i2];
    }

    const relEll = eigen2x2Ellipse(qEE, qNN, qEN);
    const relAMm = relEll.a * confScale * 1000.0;
    const relBMm = relEll.b * confScale * 1000.0;
    const relativePpm = geom.distance > 0 ? (relAMm / 1000.0 / geom.distance) * 1e6 : 0;
    const relativeRatioDenom = relAMm > 0.001 ? (geom.distance * 1000.0) / relAMm : Infinity;

    if (isStructural && relativeRatioDenom < worstRelativeRatio) {
      worstRelativeRatio = relativeRatioDenom;
    }

    // Min observation redundancy on this leg
    const legObs = observations.filter((o) => o.legId === leg.id);
    const legMinR = legObs.length > 0 ? Math.min(...legObs.map((o) => o.redundancy ?? 0)) : 0;

    legResults.set(leg.id, {
      legId: leg.id,
      fromId: s1.id,
      toId: s2.id,
      fromName: s1.name,
      toName: s2.name,
      isStructural,
      distance: geom.distance,
      bearingRad: geom.bearingRad,
      bearingDeg: geom.bearingDeg,
      midE: 0.5 * (s1.E + s2.E),
      midN: 0.5 * (s1.N + s2.N),
      relAMm,
      relBMm,
      relBearingRad: relEll.bearingRad,
      relBearingDeg: relEll.bearingDeg,
      relativePpm,
      relativeRatioDenom,
      minRedundancy: legMinR,
      losBlocked: blockers.length > 0,
      blockers
    });
  }

  // 10. Bend Angles & Predicted A-Priori Angular / Linear Misclosures along Chain
  const bendAngles = new Map(); // stationId -> bend info
  const chain = topology.chainPath;
  let sumAngleVarRad2 = 0;
  let sumLongVarM2 = 0;
  let nAngleStations = 0;

  if (chain.length >= 2) {
    for (let idx = 0; idx < chain.length; idx++) {
      const currId = chain[idx];
      const currStn = stnMap.get(currId);
      if (!currStn) continue;

      if (idx > 0 && idx < chain.length - 1) {
        const prevStn = stnMap.get(chain[idx - 1]);
        const nextStn = stnMap.get(chain[idx + 1]);
        const bend = computeBendAngles(prevStn, currStn, nextStn);
        bendAngles.set(currId, bend);

        // A-priori angle variance at this bend (including exact -2*cos(theta) centering term)
        const pCurr = resolveStationSetupParams(currStn, instrument);
        const pPrev = resolveStationSetupParams(prevStn, instrument);
        const pNext = resolveStationSetupParams(nextStn, instrument);
        const thetaRad = (bend.includedAngleDeg * Math.PI) / 180;
        const varInstPointing = 2 * ((pCurr.sigmaDirArcsec * ARCSEC2RAD) / Math.sqrt(pCurr.rounds)) ** 2;
        const varCentAngle =
          (pPrev.tgtCentM / bend.inDistance) ** 2 +
          (pNext.tgtCentM / bend.outDistance) ** 2 +
          pCurr.instCentM ** 2 *
            (1 / bend.inDistance ** 2 +
              1 / bend.outDistance ** 2 -
              (2 * Math.cos(thetaRad)) / (bend.inDistance * bend.outDistance));

        sumAngleVarRad2 += varInstPointing + Math.max(0, varCentAngle);
        nAngleStations++;
      } else if ((idx === 0 || idx === chain.length - 1) && occupiedSet.has(currId)) {
        // Occupied start/end control station with RO
        const pCurr = resolveStationSetupParams(currStn, instrument);
        const adjStn = stnMap.get(idx === 0 ? chain[1] : chain[chain.length - 2]);
        const dist = inverseBearingDistance(currStn, adjStn).distance;
        const varStartEnd =
          2 * ((pCurr.sigmaDirArcsec * ARCSEC2RAD) / Math.sqrt(pCurr.rounds)) ** 2 +
          (pCurr.instCentM / dist) ** 2 +
          (pCurr.tgtCentM / dist) ** 2;
        sumAngleVarRad2 += varStartEnd;
        nAngleStations++;
      }

      if (idx < chain.length - 1) {
        const nextStn = stnMap.get(chain[idx + 1]);
        const pCurr = resolveStationSetupParams(currStn, instrument);
        const pNext = resolveStationSetupParams(nextStn, instrument);
        const dist = inverseBearingDistance(currStn, nextStn).distance;
        const edmM = Math.hypot(pCurr.edmConstMm / 1000, pCurr.edmPpm * 1e-6 * dist) / Math.sqrt(pCurr.rounds);
        sumLongVarM2 += edmM * edmM + pCurr.instCentM ** 2 + pNext.tgtCentM ** 2;
      }
    }
  }

  // Approximate unadjusted linear misclosure prediction (combine longitudinal EDM + transverse angular propagation)
  const avgLegM = chain.length > 1 ? totalTraverseLengthM / (chain.length - 1) : 0;
  const approxTransverseVarM2 =
    nAngleStations > 0 ? ((nAngleStations + 1) * (2 * nAngleStations + 1) / 6) * (sumAngleVarRad2 / nAngleStations) * avgLegM * avgLegM : 0;
  const predictedLinearSigmaMm = Math.sqrt(sumLongVarM2 + approxTransverseVarM2) * 1000.0;
  const predictedLinear95Mm = predictedLinearSigmaMm * CHI2_2D_95_SCALE;
  const predictedAngularSigmaArcsec = Math.sqrt(sumAngleVarRad2) * RAD2ARCSEC;
  const predictedAngular95Arcsec = predictedAngularSigmaArcsec * 1.95996;

  // Origin / End Multi-RO Integrity Check Summary
  const roChecks = [];
  for (const setup of occupiedSetups) {
    const roTargets = setup.rays.filter((r) => stnMap.get(r.targetId)?.role === "ro");
    if (roTargets.length > 0) {
      roChecks.push({
        stationId: setup.station.id,
        stationName: setup.station.name,
        roCount: roTargets.length,
        hasOriginCheck: roTargets.length >= 2
      });
    }
  }

  const errorBudget = worstStation
    ? worstStation.budget
    : { angularPct: 0, centeringPct: 0, edmPct: 0, controlPct: 0 };

  const startCloseInfo = resolveStartAndCloseSetup(project, topology.chainPath);

  return {
    ok: true,
    status: "solved",
    message: "LSA pre-analysis converged.",
    topology,
    startCloseInfo,
    stationResults,
    legResults,
    bendAngles,
    observations,
    roChecks,
    errorBudget,
    summary: {
      nObs,
      uCount,
      dof,
      confScale,
      confidenceLevel,
      maxSemiMajorMm,
      worstStationId: worstStation?.stationId ?? null,
      worstStationName: worstStation?.stationName ?? "—",
      minRedundancy,
      minRedundancyLabel: minRedundancyObs?.label ?? "—",
      worstRelativeRatio: Number.isFinite(worstRelativeRatio) ? Math.round(worstRelativeRatio) : null,
      totalTraverseLengthM,
      nAngleStations: Math.max(nAngleStations, traverseStations.length),
      predictedAngularSigmaArcsec,
      predictedAngular95Arcsec,
      predictedLinearSigmaMm,
      predictedLinear95Mm,
      predictedLinear95Ratio:
        predictedLinear95Mm > 0.01 ? Math.round((totalTraverseLengthM * 1000) / predictedLinear95Mm) : null
    }
  };
}

function buildDatumDiagnostic(stations, topology, nObs, uCount, defMeta = null) {
  const fixedCount = stations.filter((s) => s.role === "fixed").length;
  const roCount = stations.filter((s) => s.role === "ro").length;

  if (fixedCount === 0) {
    return "Datum Defect: No Fixed Control Station defined. Right-click a station (or adopt an SMO station) to set it as Fixed Control.";
  }
  if (topology.componentCount > 1) {
    return "Network Disconnected: One or more stations are not connected by sightlines/legs.";
  }
  if (fixedCount === 1 && roCount === 0) {
    return "Orientation Defect: Only 1 Fixed Control Station and 0 Reference Objects (RO). Add an RO sightline at the starting control station or add a second Fixed Control Station.";
  }
  if (nObs < uCount) {
    return `Under-constrained geometry (${nObs} observations < ${uCount} unknowns). Add an RO backsight, distance tie, or second control station.`;
  }
  if (defMeta) {
    return `Rank deficiency near ${defMeta.name} (${defMeta.type}). Ensure every new traverse station has sufficient angle/distance ties and fixed orientation.`;
  }
  return "Singular normal matrix (N = AᵀPA). Check that control stations constrain both position and orientation.";
}
