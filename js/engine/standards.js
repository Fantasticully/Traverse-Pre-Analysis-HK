/**
 * Statutory & Engineering Survey Tolerance Evaluator
 * Includes Hong Kong Cap. 473 Code of Practice (5th Edition),
 * Engineering Traverse Class Presets, and Custom User Thresholds.
 */

import { formatDeflectionDMS } from "./geometry.js";

export const STANDARD_PRESETS = {
  hk_cap473_v5: {
    id: "hk_cap473_v5",
    name: "HK Cap. 473 CoP (5th Edition)",
    description: "Land Survey Ordinance Cap. 473: Angular <= 30*sqrt(n)\", Linear <= (10 + 2S/15) mm, closed traverse mandatory.",
    maxSemiMajorMm: 15.0,
    minRelativeRatio: 7500,
    minRedundancy: 0.2,
    shortLegM: 20.0,
    maxAdjacentLegRatio: 3.0,
    sharpBendInteriorDeg: 45.0,
    requireClosedTraverse: true,
    useCap473MisclosureRules: true
  },
  engineering_1st: {
    id: "engineering_1st",
    name: "High-Precision Engineering (10 mm / 1:15,000)",
    description: "Tunneling, bridge deformation & primary site control.",
    maxSemiMajorMm: 10.0,
    minRelativeRatio: 15000,
    minRedundancy: 0.3,
    shortLegM: 25.0,
    maxAdjacentLegRatio: 2.5,
    sharpBendInteriorDeg: 50.0,
    requireClosedTraverse: true,
    useCap473MisclosureRules: false
  },
  topographic_general: {
    id: "topographic_general",
    name: "General Topographic / Detail (25 mm / 1:5,000)",
    description: "Topographic mapping and general utility surveys.",
    maxSemiMajorMm: 25.0,
    minRelativeRatio: 5000,
    minRedundancy: 0.15,
    shortLegM: 15.0,
    maxAdjacentLegRatio: 4.0,
    sharpBendInteriorDeg: 35.0,
    requireClosedTraverse: false,
    useCap473MisclosureRules: false
  },
  custom: {
    id: "custom",
    name: "Custom Project Tolerance",
    description: "User-defined maximum semi-major axis, relative ratio, and redundancy thresholds.",
    maxSemiMajorMm: 15.0,
    minRelativeRatio: 10000,
    minRedundancy: 0.2,
    shortLegM: 20.0,
    maxAdjacentLegRatio: 3.0,
    sharpBendInteriorDeg: 45.0,
    requireClosedTraverse: true,
    useCap473MisclosureRules: false
  }
};

/**
 * Evaluates LSA results and geometry against the active tolerance standard.
 */
export function evaluateStandards(project, lsaResult) {
  const stdConfig = {
    ...(STANDARD_PRESETS[project.standard?.presetId] || STANDARD_PRESETS.hk_cap473_v5),
    ...(project.standard?.overrides || {})
  };

  const stationStatus = new Map(); // stationId -> 'pass' | 'warn' | 'fail'
  const legStatus = new Map();     // legId -> 'pass' | 'warn' | 'fail'
  const checks = [];
  const warnings = [];

  if (!lsaResult || !lsaResult.ok) {
    return {
      overall: "fail",
      stdConfig,
      stationStatus,
      legStatus,
      checks: [
        {
          id: "lsa_valid",
          label: "Network Solvability",
          expected: "Constrained LSA",
          actual: lsaResult?.status || "Incomplete",
          status: "fail"
        }
      ],
      warnings: lsaResult?.message ? [{ severity: "fail", text: lsaResult.message }] : []
    };
  }

  const { summary, topology, stationResults, legResults, bendAngles, roChecks } = lsaResult;
  const stnMap = new Map(project.stations.map((s) => [s.id, s]));

  // 1. Closure & Topology Compliance
  const isOpen = topology.detectedType === "open";
  if (isOpen) {
    const sev = stdConfig.requireClosedTraverse ? "fail" : "warn";
    warnings.push({
      severity: sev,
      text: stdConfig.useCap473MisclosureRules
        ? "Open / Hanging Traverse Detected: Unclosed traverses are strictly prohibited under HK Cap. 473 CoP v5."
        : "Open / Hanging Traverse: Zero blunder redundancy on hanging legs. Close onto a known station or loop back."
    });
    checks.push({
      id: "closure",
      label: "Traverse Closure",
      expected: stdConfig.requireClosedTraverse ? "Closed Link / Loop" : "Closed Recommended",
      actual: "Open / Hanging",
      status: sev
    });
  } else {
    checks.push({
      id: "closure",
      label: "Traverse Closure",
      expected: "Closed Network",
      actual: formatTopologyName(topology.detectedType),
      status: "pass"
    });
  }

  // 2. Maximum Semi-Major Axis (a_max)
  const aMaxLim = Number(stdConfig.maxSemiMajorMm);
  let maxAxisStatus = "pass";
  if (summary.maxSemiMajorMm > aMaxLim) maxAxisStatus = "fail";
  else if (summary.maxSemiMajorMm > 0.85 * aMaxLim) maxAxisStatus = "warn";

  checks.push({
    id: "amax",
    label: `Max Error Ellipse (a_max, ${summary.confidenceLevel === "1sigma" ? "1σ" : "95%"})`,
    expected: `≤ ${aMaxLim.toFixed(1)} mm`,
    actual: `${summary.maxSemiMajorMm.toFixed(2)} mm (${summary.worstStationName})`,
    status: maxAxisStatus
  });

  // Per-station status coloring
  for (const [stnId, res] of stationResults.entries()) {
    if (res.isFixed) {
      stationStatus.set(stnId, "pass");
      continue;
    }
    if (res.aMm > aMaxLim) stationStatus.set(stnId, "fail");
    else if (res.aMm > 0.85 * aMaxLim) stationStatus.set(stnId, "warn");
    else stationStatus.set(stnId, "pass");
  }

  // 3. HK Cap. 473 CoP v5 Specific Statutory Rules
  if (stdConfig.useCap473MisclosureRules) {
    const nStn = Math.max(2, summary.nAngleStations);
    const cap473AngLim = 30.0 * Math.sqrt(nStn);
    const predAng = summary.predictedAngular95Arcsec;
    const angStatus = isOpen ? "fail" : predAng > cap473AngLim ? "fail" : predAng > 0.8 * cap473AngLim ? "warn" : "pass";

    checks.push({
      id: "cap473_ang",
      label: `Cap. 473 Angular Misclosure (30√n, n=${nStn})`,
      expected: `≤ ${cap473AngLim.toFixed(1)}"`,
      actual: isOpen ? "Unchecked (Open)" : `${predAng.toFixed(1)}" (pred. 95%)`,
      status: angStatus
    });

    const S = summary.totalTraverseLengthM;
    const cap473LinLimMm = 10.0 + (2.0 * S) / 15.0;
    const predLinMm = summary.predictedLinear95Mm;
    const linStatus = isOpen ? "fail" : predLinMm > cap473LinLimMm ? "fail" : predLinMm > 0.8 * cap473LinLimMm ? "warn" : "pass";

    checks.push({
      id: "cap473_lin",
      label: `Cap. 473 Linear Misclosure (10 + 2S/15)`,
      expected: `≤ ${cap473LinLimMm.toFixed(1)} mm`,
      actual: isOpen ? "Unchecked (Open)" : `${predLinMm.toFixed(1)} mm (pred. 95%)`,
      status: linStatus
    });

    // Cap. 473 Control Bearing Spacing (> 1.5 km or > 15 traverse stations between control bearings)
    const chain = topology.chainPath;
    let maxStnsBetweenControl = 0;
    let runCount = 0;
    for (const id of chain) {
      const s = stnMap.get(id);
      if (s?.role === "fixed") {
        if (runCount > maxStnsBetweenControl) maxStnsBetweenControl = runCount;
        runCount = 0;
      } else if (s?.role === "traverse") {
        runCount++;
      }
    }
    if (runCount > maxStnsBetweenControl) maxStnsBetweenControl = runCount;

    if (S > 1500 && maxStnsBetweenControl > 15) {
      warnings.push({
        severity: "fail",
        text: `Cap. 473 Control Bearing Rule: Traverse length is ${(S / 1000).toFixed(2)} km (> 1.5 km) with ${maxStnsBetweenControl} stations (> 15) between control bearings.`
      });
    } else if (maxStnsBetweenControl > 15) {
      warnings.push({
        severity: "warn",
        text: `Long Chain Warning: ${maxStnsBetweenControl} intermediate stations without an intermediate control bearing check (Cap. 473 max is 15 for > 1.5 km traverses).`
      });
    }
  }

  // 4. Relative Precision Ratio & Per-Leg Checks (Short legs, LOS obstacles, low redundancy)
  const minRelLim = Number(stdConfig.minRelativeRatio);
  const minRLim = Number(stdConfig.minRedundancy);
  const shortLegLim = Number(stdConfig.shortLegM);

  const relActual = summary.worstRelativeRatio;
  let relStatus = "pass";
  if (relActual !== null) {
    if (relActual < minRelLim) relStatus = "fail";
    else if (relActual < minRelLim * 1.2) relStatus = "warn";
  }
  checks.push({
    id: "rel_ratio",
    label: "Worst Relative Leg Precision",
    expected: `≥ 1 : ${minRelLim.toLocaleString()}`,
    actual: relActual ? `1 : ${relActual.toLocaleString()}` : "—",
    status: relStatus
  });

  const rStatus = summary.minRedundancy < 0.05 ? "fail" : summary.minRedundancy < minRLim ? "warn" : "pass";
  checks.push({
    id: "redundancy",
    label: "Minimum Local Redundancy (r_min)",
    expected: `≥ ${minRLim.toFixed(2)}`,
    actual: `${summary.minRedundancy.toFixed(2)} (${summary.minRedundancyLabel})`,
    status: rStatus
  });

  for (const [legId, lr] of legResults.entries()) {
    let status = "pass";

    if (lr.losBlocked) {
      status = "fail";
      warnings.push({
        severity: "fail",
        text: `Blocked Sightline: Leg ${lr.fromName}–${lr.toName} intersects ${lr.blockers.map((b) => b.name).join(", ")}.`
      });
    }

    if (lr.isStructural) {
      if (lr.relativeRatioDenom < minRelLim) {
        status = "fail";
      } else if (status !== "fail" && lr.relativeRatioDenom < minRelLim * 1.15) {
        status = "warn";
      }

      if (lr.distance < shortLegLim) {
        if (status === "pass") status = "warn";
        const fromStn = stnMap.get(lr.fromId);
        const toStn = stnMap.get(lr.toId);
        const hasForced = fromStn?.overrides?.forcedCentering || toStn?.overrides?.forcedCentering || project.instrument?.forcedCentering;
        warnings.push({
          severity: "warn",
          text: `Short Leg (${lr.fromName}–${lr.toName}: ${lr.distance.toFixed(1)} m < ${shortLegLim} m): Centering error heavily amplifies angular uncertainty${hasForced ? " (mitigated by forced centering)." : " — consider forced centering."}`
        });
      }

      if (lr.minRedundancy < 0.05) {
        if (status === "pass") status = "warn";
      }
    }

    legStatus.set(legId, status);
  }

  // 5. Adjacent Leg Length Ratio & Sharp Deflection / Acute Angle Warnings
  for (const [stnId, bend] of bendAngles.entries()) {
    const stn = stnMap.get(stnId);
    const ratio = Math.max(bend.inDistance, bend.outDistance) / Math.max(0.1, Math.min(bend.inDistance, bend.outDistance));
    if (ratio > stdConfig.maxAdjacentLegRatio) {
      warnings.push({
        severity: "warn",
        text: `Adjacent Leg Ratio 1:${ratio.toFixed(1)} at ${stn?.name} (${bend.inDistance.toFixed(1)} m vs. ${bend.outDistance.toFixed(1)} m exceeds 1:${stdConfig.maxAdjacentLegRatio}): Sighting from a short backsight to a long foresight magnifies lateral error.`
      });
      if (stationStatus.get(stnId) === "pass") stationStatus.set(stnId, "warn");
    }

    if (bend.interiorMinDeg < stdConfig.sharpBendInteriorDeg) {
      warnings.push({
        severity: "warn",
        text: `Sharp Bend / Hairpin Turn at ${stn?.name} (deflection ${formatDeflectionDMS(bend.deflectionDeg)}, included ${bend.interiorMinDeg.toFixed(1)}°): Weakens longitudinal-transverse error separation.`
      });
      if (stationStatus.get(stnId) === "pass") stationStatus.set(stnId, "warn");
    }
  }

  // 6. Hong Kong Starting & Closing Station Reference Object (RO) Integrity Checks
  const sc = lsaResult.startCloseInfo;
  if (sc?.startStation) {
    const nStartRo = sc.startRos.length;
    const reqTwoStart = project.requireTwoStartRos !== false;
    const startRoStatus =
      nStartRo >= 2 ? "pass" : nStartRo === 1 ? (reqTwoStart ? "warn" : "pass") : "fail";

    checks.push({
      id: "hk_start_ro",
      label: `Starting Station ROs (${sc.startStation.name})`,
      expected: reqTwoStart ? "≥ 2 Known ROs" : "≥ 1 Known RO",
      actual: `${nStartRo} RO${nStartRo === 1 ? "" : "s"} (${sc.startRos.map((r) => r.roStation.name).join(", ") || "None"})`,
      status: startRoStatus
    });

    if (nStartRo === 0) {
      warnings.push({
        severity: "fail",
        text: `Starting Station ${sc.startStation.name} has 0 Reference Objects (ROs). Assign 2 known ROs at the starting station to orient and check origin integrity.`
      });
    } else if (nStartRo === 1 && reqTwoStart) {
      warnings.push({
        severity: "warn",
        text: `Starting Station ${sc.startStation.name} only observes 1 RO (${sc.startRos[0].roStation.name}). In Hong Kong practice, observe a 2nd RO at the starting station to check against mark disturbance.`
      });
    }
  }

  if (sc?.closeStation && !sc.isSameStartClose && !isOpen) {
    const nCloseRo = sc.closeRos.length;
    const reqTwoClose = project.requireTwoCloseRos === true;
    const closeRoStatus =
      nCloseRo >= 2 ? "pass" : nCloseRo === 1 ? (reqTwoClose ? "warn" : "pass") : "warn";

    checks.push({
      id: "hk_close_ro",
      label: `Closing Station ROs (${sc.closeStation.name})`,
      expected: reqTwoClose ? "≥ 2 Known ROs" : "1 or 2 Known ROs",
      actual: `${nCloseRo} RO${nCloseRo === 1 ? "" : "s"} (${sc.closeRos.map((r) => r.roStation.name).join(", ") || "Coord-only"})`,
      status: closeRoStatus
    });

    if (nCloseRo === 0) {
      warnings.push({
        severity: "warn",
        text: `Closing Station ${sc.closeStation.name} has 0 ROs (coordinate closure only). Add 1 or 2 ROs at ${sc.closeStation.name} to check angular misclosure.`
      });
    } else if (nCloseRo === 1 && reqTwoClose) {
      warnings.push({
        severity: "warn",
        text: `Closing Station ${sc.closeStation.name} observes 1 RO (${sc.closeRos[0].roStation.name}); 2 Closing ROs requested in settings.`
      });
    }
  }

  // Compute overall badge
  let overall = "pass";
  for (const c of checks) {
    if (c.status === "fail") {
      overall = "fail";
      break;
    }
    if (c.status === "warn") overall = "warn";
  }
  if (overall !== "fail" && warnings.some((w) => w.severity === "fail")) {
    overall = "fail";
  }

  return {
    overall,
    stdConfig,
    stationStatus,
    legStatus,
    checks,
    warnings
  };
}

export function formatTopologyName(type) {
  switch (type) {
    case "closed_link":
      return "Closed Link Traverse";
    case "closed_loop":
      return "Closed Loop Traverse";
    case "braced":
      return "Braced / Network Traverse";
    case "open":
      return "Open / Hanging Traverse";
    case "disconnected":
      return "Disconnected Subgraphs";
    default:
      return "Custom Network";
  }
}
