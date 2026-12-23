/**
 * Automated Counterfactual "What-If" Design Advisor
 * Runs rapid in-memory LSA simulations on candidate design improvements
 * (forced centering, doubling rounds, adding an unblocked cross-tie, upgrading instrument)
 * to tell the surveyor *which* field change yields the biggest reduction in a_max and redundancy.
 */

import { runPreAnalysisLSA } from "./lsa.js";
import { inverseBearingDistance, checkLineOfSight } from "./geometry.js";

export function generateWhatIfAdvice(project, baseLsa) {
  if (!baseLsa || !baseLsa.ok || !baseLsa.summary) return [];
  const baseMax = baseLsa.summary.maxSemiMajorMm;
  const baseMinR = baseLsa.summary.minRedundancy;
  if (baseMax <= 0.01) return [];

  const suggestions = [];

  // 1. Test Global Forced Centering (0.2 mm) if not already enabled
  if (!project.instrument?.forcedCentering && (project.instrument?.centeringInstMm ?? 1.5) > 0.3) {
    const simProj = structuredCloneProject(project);
    simProj.instrument.forcedCentering = true;
    const res = runPreAnalysisLSA(simProj);
    if (res.ok) {
      const dropPct = ((baseMax - res.summary.maxSemiMajorMm) / baseMax) * 100;
      suggestions.push({
        id: "forced_all",
        impactPct: dropPct,
        newMaxMm: res.summary.maxSemiMajorMm,
        title: "Use Forced Centering (0.2 mm)",
        detail:
          dropPct >= 10
            ? `Reduces max error ellipse by ${dropPct.toFixed(0)}% (${baseMax.toFixed(1)} → ${res.summary.maxSemiMajorMm.toFixed(1)} mm).`
            : `Only improves max ellipse by ${dropPct.toFixed(0)}% — tripod centering is not the primary bottleneck.`
      });
    }
  }

  // 2. Test Forced Centering ONLY on the shortest-leg station(s)
  const structuralLegs = Array.from(baseLsa.legResults.values()).filter((l) => l.isStructural);
  structuralLegs.sort((a, b) => a.distance - b.distance);
  if (structuralLegs.length > 0 && structuralLegs[0].distance < 35 && !project.instrument?.forcedCentering) {
    const shortLeg = structuralLegs[0];
    const simProj = structuredCloneProject(project);
    for (const s of simProj.stations) {
      if (s.id === shortLeg.fromId || s.id === shortLeg.toId) {
        s.overrides = { ...(s.overrides || {}), forcedCentering: true };
      }
    }
    const res = runPreAnalysisLSA(simProj);
    if (res.ok) {
      const dropPct = ((baseMax - res.summary.maxSemiMajorMm) / baseMax) * 100;
      if (dropPct >= 8) {
        suggestions.push({
          id: "forced_short",
          impactPct: dropPct,
          newMaxMm: res.summary.maxSemiMajorMm,
          title: `Forced Centering on Short Leg (${shortLeg.fromName}–${shortLeg.toName})`,
          detail: `Targeted forced centering on just ${shortLeg.fromName} & ${shortLeg.toName} (${shortLeg.distance.toFixed(1)} m) cuts a_max by ${dropPct.toFixed(0)}% (${baseMax.toFixed(1)} → ${res.summary.maxSemiMajorMm.toFixed(1)} mm).`
        });
      }
    }
  }

  // 3. Test Doubling Observation Rounds (e.g., 2 -> 4 rounds)
  const currentRounds = Number(project.instrument?.rounds ?? 2);
  if (currentRounds < 8) {
    const nextRounds = currentRounds * 2;
    const simProj = structuredCloneProject(project);
    simProj.instrument.rounds = nextRounds;
    const res = runPreAnalysisLSA(simProj);
    if (res.ok) {
      const dropPct = ((baseMax - res.summary.maxSemiMajorMm) / baseMax) * 100;
      suggestions.push({
        id: "double_rounds",
        impactPct: dropPct,
        newMaxMm: res.summary.maxSemiMajorMm,
        title: `Increase Sets from ${currentRounds} to ${nextRounds} Rounds`,
        detail:
          dropPct >= 12
            ? `Reduces a_max by ${dropPct.toFixed(0)}% (${baseMax.toFixed(1)} → ${res.summary.maxSemiMajorMm.toFixed(1)} mm).`
            : `Only reduces a_max by ${dropPct.toFixed(0)}% (${baseMax.toFixed(1)} → ${res.summary.maxSemiMajorMm.toFixed(1)} mm) because setup centering or geometry dominates.`
      });
    }
  }

  // 4. Test Best Candidate Unblocked Cross-Tie (among non-adjacent traverse/control stations)
  const nonRoStations = project.stations.filter((s) => s.role !== "ro");
  const existingPairs = new Set(
    project.legs.map((l) => (l.from < l.to ? `${l.from}|${l.to}` : `${l.to}|${l.from}`))
  );

  if (nonRoStations.length >= 4 && nonRoStations.length <= 28) {
    let bestTie = null;
    for (let i = 0; i < nonRoStations.length; i++) {
      for (let j = i + 1; j < nonRoStations.length; j++) {
        const sA = nonRoStations[i];
        const sB = nonRoStations[j];
        if (sA.role === "fixed" && sB.role === "fixed") continue;
        const key = sA.id < sB.id ? `${sA.id}|${sB.id}` : `${sB.id}|${sA.id}`;
        if (existingPairs.has(key)) continue;

        // Skip if blocked by obstacle polygon
        const blockers = checkLineOfSight(sA, sB, project.obstacles);
        if (blockers.length > 0) continue;

        const dist = inverseBearingDistance(sA, sB).distance;
        if (dist < 12) continue;

        const simProj = structuredCloneProject(project);
        simProj.legs.push({
          id: "__sim_tie__",
          from: sA.id,
          to: sB.id,
          type: "crosstie",
          edmMode: "reciprocal",
          enabled: true
        });
        const res = runPreAnalysisLSA(simProj);
        if (res.ok) {
          const dropPct = ((baseMax - res.summary.maxSemiMajorMm) / baseMax) * 100;
          const rGain = res.summary.minRedundancy - baseMinR;
          const score = dropPct + rGain * 35;
          if (!bestTie || score > bestTie.score) {
            bestTie = {
              sA,
              sB,
              dropPct,
              newMaxMm: res.summary.maxSemiMajorMm,
              newMinR: res.summary.minRedundancy,
              score
            };
          }
        }
      }
    }

    if (bestTie && (bestTie.dropPct >= 8 || bestTie.newMinR - baseMinR >= 0.12)) {
      suggestions.push({
        id: "best_crosstie",
        impactPct: Math.max(bestTie.dropPct, 10),
        newMaxMm: bestTie.newMaxMm,
        actionCrossTie: { from: bestTie.sA.id, to: bestTie.sB.id },
        title: `Add Cross-Tie ${bestTie.sA.name} ↔ ${bestTie.sB.name}`,
        detail: `Clear line-of-sight tie cuts a_max by ${bestTie.dropPct.toFixed(0)}% (${baseMax.toFixed(1)} → ${bestTie.newMaxMm.toFixed(1)} mm) and boosts min redundancy r_min from ${baseMinR.toFixed(2)} to ${bestTie.newMinR.toFixed(2)}.`
      });
    }
  }

  suggestions.sort((a, b) => b.impactPct - a.impactPct);
  return suggestions.slice(0, 4);
}

function structuredCloneProject(project) {
  return {
    ...project,
    instrument: { ...(project.instrument || {}) },
    stations: project.stations.map((s) => ({
      ...s,
      overrides: s.overrides ? { ...s.overrides } : undefined
    })),
    legs: project.legs.map((l) => ({ ...l }))
  };
}
