/**
 * Surveying Vector Overlays Renderer:
 * - Obstacle Polygons & Blocked Sightline Indicators
 * - Ghost Snapshot Comparison Layer (Design A vs. Design B)
 * - Official SMO Background Geodetic Control Markers (Trig / Traverse / BM)
 * - Traverse Legs, Cross-Ties, RO Sightlines & Live Geometric Readouts
 * - Exaggerated Absolute & Relative Error Ellipses (North-up bearing-true)
 * - Station Symbology, Deflection Angles, Ruler, Scale Bar & North Arrow
 */

import { formatDMS, formatDeflectionDMS, inverseBearingDistance } from "../engine/geometry.js";
import { resolveStartAndCloseSetup } from "../engine/lsa.js";

const COLORS = {
  pass: "#10b981",
  warn: "#f59e0b",
  fail: "#ef4444",
  ro: "#818cf8",
  roClose: "#fbbf24",
  crosstie: "#06b6d4",
  smoTrig: "#ff2a55",
  smoTrav: "#00e5ff",
  smoLvlUsm: "#00ffa3",
  smoBm: "#d946ef",
  ghost: "rgba(148, 163, 184, 0.55)",
  ghostFill: "rgba(148, 163, 184, 0.08)"
};

export function drawObstacles(ctx, obstacles, draftVertices, viewport) {
  for (const obs of obstacles || []) {
    if (obs.enabled === false || !obs.vertices || obs.vertices.length < 3) continue;
    ctx.save();
    ctx.beginPath();
    obs.vertices.forEach((v, idx) => {
      const p = viewport.worldToScreen(v.E, v.N);
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.fillStyle = "rgba(239, 68, 68, 0.14)";
    ctx.fill();
    ctx.strokeStyle = "rgba(239, 68, 68, 0.65)";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.stroke();

    // Centroid label
    const cx = obs.vertices.reduce((acc, v) => acc + v.E, 0) / obs.vertices.length;
    const cy = obs.vertices.reduce((acc, v) => acc + v.N, 0) / obs.vertices.length;
    const cp = viewport.worldToScreen(cx, cy);
    ctx.setLineDash([]);
    ctx.font = "600 11px Inter, system-ui, sans-serif";
    ctx.fillStyle = "rgba(252, 165, 165, 0.9)";
    ctx.textAlign = "center";
    ctx.fillText(obs.name || "Obstacle", cp.x, cp.y);
    ctx.restore();
  }

  // Active obstacle polygon being sketched
  if (draftVertices && draftVertices.length > 0) {
    ctx.save();
    ctx.beginPath();
    draftVertices.forEach((v, idx) => {
      const p = viewport.worldToScreen(v.E, v.N);
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.strokeStyle = "#f87171";
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    draftVertices.forEach((v) => {
      const p = viewport.worldToScreen(v.E, v.N);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = "#ef4444";
      ctx.fill();
    });
    ctx.restore();
  }
}

export function drawGhostSnapshot(ctx, snapshot, ellipseScale, viewport) {
  if (!snapshot || !snapshot.ghostStations) return;
  const stnMap = new Map(snapshot.ghostStations.map((s) => [s.id, s]));

  ctx.save();
  // Ghost legs
  ctx.strokeStyle = COLORS.ghost;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 5]);
  for (const leg of snapshot.ghostLegs || []) {
    const a = stnMap.get(leg.from);
    const b = stnMap.get(leg.to);
    if (!a || !b) continue;
    const p1 = viewport.worldToScreen(a.E, a.N);
    const p2 = viewport.worldToScreen(b.E, b.N);
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
  }

  // Ghost stations & ghost error ellipses
  for (const gs of snapshot.ghostStations) {
    const p = viewport.worldToScreen(gs.E, gs.N);
    if (gs.aMm > 0) {
      const rxPx = (gs.aMm / 1000.0) * ellipseScale * viewport.pxPerMeter;
      const ryPx = (gs.bMm / 1000.0) * ellipseScale * viewport.pxPerMeter;
      const canvasRot = gs.bearingRad - Math.PI / 2;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, Math.max(1, rxPx), Math.max(1, ryPx), canvasRot, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.ghostFill;
      ctx.fill();
      ctx.strokeStyle = "rgba(192, 132, 252, 0.65)";
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
    }

    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(192, 132, 252, 0.6)";
    ctx.fill();
  }
  ctx.restore();
}

export function drawSmoCatalogMarkers(ctx, smoCatalog, project, ui, viewport) {
  if (project.controlSourceMode === "self") return;
  const bg = project.background || {};
  const adoptedKeys = new Set(
    project.stations
      .filter((s) => s.smoMeta?.stnNo && s.source?.startsWith("smo_"))
      .map((s) => {
        const p =
          s.source === "smo_trig"
            ? "trig"
            : s.source === "smo_levelled_usm"
            ? "lvl_usm"
            : s.source === "smo_bm"
            ? "bm"
            : "traverse";
        return `${p}:${s.smoMeta.stnNo}`;
      })
  );

  const bounds = viewport.getWorldBounds();

  for (const rec of smoCatalog.values()) {
    if (rec.layerType === "smo_trig" && bg.showSmoTrig === false) continue;
    if (rec.layerType === "smo_traverse" && bg.showSmoTraverse === false) continue;
    if (rec.layerType === "smo_levelled_usm" && bg.showSmoLevelledUsm === false) continue;
    if (rec.layerType === "smo_bm" && bg.showSmoBm === false) continue;
    if (adoptedKeys.has(rec.smoKey)) continue; // already drawn as active project station

    if (rec.E < bounds.minE - 50 || rec.E > bounds.maxE + 50 || rec.N < bounds.minN - 50 || rec.N > bounds.maxN + 50) {
      continue;
    }

    const p = viewport.worldToScreen(rec.E, rec.N);
    const isSelected = ui.selectedSmoMarker?.smoKey === rec.smoKey;

    ctx.save();
    if (isSelected) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 14, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(56, 189, 248, 0.22)";
      ctx.fill();
    }

    if (rec.layerType === "smo_trig") {
      drawTriangleSymbol(ctx, p.x, p.y, 8.5, "rgba(255, 42, 85, 0.28)", COLORS.smoTrig, 2.0);
    } else if (rec.layerType === "smo_levelled_usm") {
      drawDiamondSymbol(ctx, p.x, p.y, 7.0, "rgba(15, 23, 42, 0.76)", COLORS.smoLvlUsm, 2.0);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.9, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.smoLvlUsm;
      ctx.fill();
    } else if (rec.layerType === "smo_bm") {
      drawDiamondSymbol(ctx, p.x, p.y, 6.5, "rgba(217, 70, 239, 0.24)", COLORS.smoBm, 1.8);
    } else {
      ctx.beginPath();
      ctx.rect(p.x - 5.5, p.y - 5.5, 11, 11);
      ctx.fillStyle = "rgba(15, 23, 42, 0.72)";
      ctx.fill();
      ctx.strokeStyle = COLORS.smoTrav;
      ctx.lineWidth = 2.0;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.0, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.smoTrav;
      ctx.fill();
    }

    if (viewport.pxPerMeter >= 0.25 || isSelected || rec.layerType === "smo_trig") {
      const labelColor =
        rec.layerType === "smo_trig"
          ? COLORS.smoTrig
          : rec.layerType === "smo_levelled_usm"
          ? COLORS.smoLvlUsm
          : rec.layerType === "smo_bm"
          ? COLORS.smoBm
          : COLORS.smoTrav;
      const prefixTag =
        rec.layerType === "smo_trig"
          ? `▲ ${rec.stnNo}`
          : rec.layerType === "smo_levelled_usm"
          ? `L-USM ${rec.stnNo}`
          : rec.isUsm
          ? `USM ${rec.stnNo}`
          : rec.layerType === "smo_bm"
          ? `BM ${rec.stnNo}`
          : `${rec.stnNo}`;

      ctx.font = "700 11px 'JetBrains Mono', monospace";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      // Crisp dark cartographic halo so vivid aqua/red text pops sharply on white LandsD maps & aerial photos
      ctx.strokeStyle = "rgba(9, 14, 26, 0.94)";
      ctx.lineWidth = 3.4;
      ctx.lineJoin = "round";
      ctx.strokeText(prefixTag, p.x + 9, p.y - 5);
      ctx.fillStyle = labelColor;
      ctx.fillText(prefixTag, p.x + 9, p.y - 5);
    }
    ctx.restore();
  }
}

export function drawLegsAndLabels(ctx, project, lsa, evaluation, ui, viewport, hoveredLegId = null) {
  const stnMap = new Map(project.stations.map((s) => [s.id, s]));
  const layers = project.layers || {};
  const scInfo = lsa?.startCloseInfo || resolveStartAndCloseSetup(project, lsa?.topology?.chainPath);
  const isDisconnectMode = ui.activeTool === "disconnect_leg";

  for (const leg of project.legs) {
    if (leg.enabled === false) continue;
    const s1 = stnMap.get(leg.from);
    const s2 = stnMap.get(leg.to);
    if (!s1 || !s2) continue;

    const p1 = viewport.worldToScreen(s1.E, s1.N);
    const p2 = viewport.worldToScreen(s2.E, s2.N);
    const lr = lsa?.legResults?.get(leg.id);
    const evalStatus = evaluation?.legStatus?.get(leg.id) || "pass";
    const isRoSight = s1.role === "ro" || s2.role === "ro" || leg.type === "ro_sight";
    const roMeta = isRoSight ? scInfo?.roLegMeta?.get(leg.id) : null;
    const roColor = roMeta?.group === "close" ? COLORS.roClose : COLORS.ro;
    const isSelected = ui.selectedLegId === leg.id;
    const isDisconnectHover = isDisconnectMode && hoveredLegId === leg.id;

    ctx.save();
    if (isDisconnectHover) {
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.strokeStyle = "rgba(239, 68, 68, 0.48)";
      ctx.lineWidth = 11;
      ctx.stroke();
    } else if (isSelected) {
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
      ctx.lineWidth = 8;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);

    if (isDisconnectHover) {
      ctx.strokeStyle = "#f87171";
      ctx.lineWidth = 3.0;
      ctx.setLineDash([5, 4]);
    } else if (lr?.losBlocked) {
      ctx.strokeStyle = COLORS.fail;
      ctx.lineWidth = 2.6;
      ctx.setLineDash([7, 4]);
    } else if (isRoSight) {
      ctx.strokeStyle = roColor;
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 4]);
    } else if (leg.type === "crosstie") {
      ctx.strokeStyle = evalStatus === "fail" ? COLORS.fail : COLORS.crosstie;
      ctx.lineWidth = 2.0;
      ctx.setLineDash([8, 5]);
    } else {
      ctx.strokeStyle =
        evalStatus === "fail" ? COLORS.fail : evalStatus === "warn" ? COLORS.warn : "#34d399";
      ctx.lineWidth = 2.4;
      ctx.setLineDash([]);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Draw directional sight arrow from occupied setup -> RO target
    if (isRoSight) {
      const fromIsS1 = roMeta ? s1.id === roMeta.anchorId : s1.role !== "ro";
      const fromP = fromIsS1 ? p1 : p2;
      const toP = fromIsS1 ? p2 : p1;
      drawMidArrow(ctx, fromP, toP, roColor);
    }

    // Leg geometric readout (Distance + Whole Circle Bearing + explicit START RO / CLOSE RO tag)
    const screenLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    if ((layers.showBearingsDistances !== false || layers.showRedundancy || lr?.losBlocked) && screenLen > 48) {
      const fromStnForBearing = isRoSight && roMeta && s2.id === roMeta.anchorId ? s2 : s1;
      const toStnForBearing = fromStnForBearing === s1 ? s2 : s1;
      const geom = inverseBearingDistance(fromStnForBearing, toStnForBearing);
      const midX = 0.5 * (p1.x + p2.x);
      const midY = 0.5 * (p1.y + p2.y);
      let angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      if (angle > Math.PI / 2 || angle < -Math.PI / 2) angle += Math.PI;

      ctx.save();
      ctx.translate(midX, midY);
      ctx.rotate(angle);

      const parts = [];
      if (isDisconnectHover) {
        parts.push(`✂ Click to Disconnect ${s1.name}–${s2.name}`);
      } else if (lr?.losBlocked) {
        parts.push("✖ LOS BLOCKED");
      } else if (layers.showBearingsDistances !== false) {
        if (isRoSight) {
          const roTag = roMeta?.tag || "RO";
          parts.push(`${roTag} · ${formatDMS(geom.bearingDeg)}`);
        } else {
          parts.push(`${geom.distance.toFixed(2)}m · ${formatDMS(geom.bearingDeg)}`);
        }
      }
      if (layers.showRedundancy && lr && !isRoSight) {
        parts.push(`r=${lr.minRedundancy.toFixed(2)}`);
      }

      if (parts.length > 0) {
        const label = parts.join(" | ");
        ctx.font = "600 10.5px 'JetBrains Mono', monospace";
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = isDisconnectHover || lr?.losBlocked ? "rgba(127, 29, 29, 0.94)" : "rgba(15, 23, 42, 0.86)";
        ctx.fillRect(-tw / 2 - 5, -18, tw + 10, 15);
        ctx.fillStyle = isDisconnectHover || lr?.losBlocked
          ? "#fecaca"
          : isRoSight
          ? roMeta?.group === "close"
            ? "#fde68a"
            : "#c7d2fe"
          : "#e2e8f0";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(label, 0, -10.5);
      }
      ctx.restore();
    }
    ctx.restore();
  }
}

export function drawErrorEllipses(ctx, project, lsa, evaluation, viewport) {
  if (!lsa || !lsa.ok) return;
  const layers = project.layers || {};
  const scale = Number(project.ellipseScale ?? 1500);
  const stnMap = new Map(project.stations.map((s) => [s.id, s]));

  // 1. Relative Error Ellipses at structural leg midpoints
  if (layers.showRelEllipses !== false) {
    for (const lr of lsa.legResults.values()) {
      if (!lr.isStructural || lr.relAMm <= 0) continue;
      const p = viewport.worldToScreen(lr.midE, lr.midN);
      const rxPx = (lr.relAMm / 1000.0) * scale * viewport.pxPerMeter;
      const ryPx = (lr.relBMm / 1000.0) * scale * viewport.pxPerMeter;
      if (rxPx < 2) continue;

      const rot = lr.relBearingRad - Math.PI / 2;
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, rxPx, Math.max(1.2, ryPx), rot, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(6, 182, 212, 0.08)";
      ctx.fill();
      ctx.strokeStyle = "rgba(34, 211, 238, 0.65)";
      ctx.lineWidth = 1.25;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 2. Absolute Error Ellipses at Stations
  if (layers.showAbsEllipses !== false) {
    for (const [stnId, sr] of lsa.stationResults.entries()) {
      if (sr.isFixed || sr.aMm <= 0) continue;
      const stn = stnMap.get(stnId);
      if (!stn) continue;

      const p = viewport.worldToScreen(stn.E, stn.N);
      const rxPx = (sr.aMm / 1000.0) * scale * viewport.pxPerMeter;
      const ryPx = (sr.bMm / 1000.0) * scale * viewport.pxPerMeter;
      const rot = sr.bearingRad - Math.PI / 2;

      const status = evaluation?.stationStatus?.get(stnId) || "pass";
      const stroke = status === "fail" ? COLORS.fail : status === "warn" ? COLORS.warn : COLORS.pass;
      const fill =
        status === "fail"
          ? "rgba(239, 68, 68, 0.16)"
          : status === "warn"
          ? "rgba(245, 158, 11, 0.16)"
          : "rgba(16, 185, 129, 0.15)";

      ctx.save();
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, Math.max(2, rxPx), Math.max(1.5, ryPx), rot, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Semi-major & semi-minor principal axis crosshairs inside ellipse
      if (rxPx >= 10) {
        ctx.translate(p.x, p.y);
        ctx.rotate(rot);
        ctx.beginPath();
        ctx.moveTo(-rxPx, 0);
        ctx.lineTo(rxPx, 0);
        ctx.moveTo(0, -ryPx);
        ctx.lineTo(0, ryPx);
        ctx.strokeStyle = stroke;
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.restore();
    }
  }
}

export function drawStationsAndAngles(ctx, project, lsa, evaluation, ui, viewport) {
  const stnMap = new Map(project.stations.map((s) => [s.id, s]));
  const scInfo = lsa?.startCloseInfo || resolveStartAndCloseSetup(project, lsa?.topology?.chainPath);

  // Optional deflection / bend angle readouts
  if (project.layers?.showDeflections && lsa?.bendAngles) {
    for (const [stnId, bend] of lsa.bendAngles.entries()) {
      const stn = stnMap.get(stnId);
      if (!stn) continue;
      const p = viewport.worldToScreen(stn.E, stn.N);
      ctx.save();
      ctx.font = "500 10px 'JetBrains Mono', monospace";
      const txt = `Δ ${formatDeflectionDMS(bend.deflectionDeg)}`;
      ctx.fillStyle = "#fde68a";
      ctx.textAlign = "center";
      ctx.fillText(txt, p.x, p.y + 24);
      ctx.restore();
    }
  }

  for (const stn of project.stations) {
    const p = viewport.worldToScreen(stn.E, stn.N);
    const isSelected = ui.selectedStationId === stn.id;
    const isTiePending = ui.pendingTieFromId === stn.id;
    const status = evaluation?.stationStatus?.get(stn.id) || "pass";
    const sr = lsa?.stationResults?.get(stn.id);
    const isSmo = stn.source?.startsWith("smo_");

    ctx.save();

    if (isSelected || isTiePending) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 15, 0, Math.PI * 2);
      ctx.fillStyle = isTiePending ? "rgba(6, 182, 212, 0.3)" : "rgba(56, 189, 248, 0.25)";
      ctx.fill();
      ctx.strokeStyle = isTiePending ? "#22d3ee" : "#38bdf8";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    if (stn.role === "fixed") {
      const col = stn.weighted ? "#f59e0b" : "#f43f5e";
      drawTriangleSymbol(ctx, p.x, p.y, 9.5, "#0f172a", col, 2.3);
    } else if (stn.role === "ro") {
      // Bullseye target symbol for RO (Indigo for Start RO, Amber-Gold for Close RO)
      const rTags = scInfo?.roStationTags?.get(stn.id) || [];
      const isCloseOnlyRo = rTags.length > 0 && rTags.every((t) => t.startsWith("CLOSE"));
      const roSymCol = isCloseOnlyRo ? COLORS.roClose : COLORS.ro;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = "#0f172a";
      ctx.fill();
      ctx.strokeStyle = roSymCol;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(p.x - 10, p.y);
      ctx.lineTo(p.x + 10, p.y);
      ctx.moveTo(p.x, p.y - 10);
      ctx.lineTo(p.x, p.y + 10);
      ctx.strokeStyle = roSymCol;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else {
      // Traverse station circle
      const col = status === "fail" ? COLORS.fail : status === "warn" ? COLORS.warn : COLORS.pass;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 6.5, 0, Math.PI * 2);
      ctx.fillStyle = "#0f172a";
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
    }

    // Station Name + START / CLOSE / RO Reference / SMO / Forced badge
    const badges = [];
    if (scInfo?.startStation?.id === stn.id && scInfo?.isSameStartClose) {
      badges.push("START & CLOSE");
    } else if (scInfo?.startStation?.id === stn.id) {
      badges.push("START");
    } else if (scInfo?.closeStation?.id === stn.id) {
      badges.push("CLOSE");
    }
    const roRefs = scInfo?.roStationTags?.get(stn.id);
    if (roRefs && roRefs.length > 0) {
      badges.push(roRefs.join(" & "));
    } else if (isSmo) {
      badges.push("SMO");
    }
    if (stn.overrides?.forcedCentering) badges.push("FC");
    const title = badges.length ? `${stn.name} [${badges.join("·")}]` : stn.name;

    ctx.font = "600 11.5px Inter, system-ui, sans-serif";
    const tw = ctx.measureText(title).width;
    ctx.fillStyle = "rgba(15, 23, 42, 0.84)";
    ctx.fillRect(p.x + 10, p.y - 17, tw + 8, 16);
    ctx.fillStyle = "#f8fafc";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(title, p.x + 14, p.y - 9);

    if (sr && !sr.isFixed && sr.aMm > 0) {
      const sub = `±${sr.aMm.toFixed(1)}mm`;
      ctx.font = "500 10px 'JetBrains Mono', monospace";
      ctx.fillStyle =
        status === "fail" ? "#fca5a5" : status === "warn" ? "#fcd34d" : "#6ee7b7";
      ctx.fillText(sub, p.x + 14, p.y + 6);
    }

    ctx.restore();
  }
}

export function drawMeasureRuler(ctx, ptA, ptB, viewport) {
  if (!ptA || !ptB) return;
  const s1 = viewport.worldToScreen(ptA.E, ptA.N);
  const s2 = viewport.worldToScreen(ptB.E, ptB.N);
  const geom = inverseBearingDistance(ptA, ptB);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(s1.x, s1.y);
  ctx.lineTo(s2.x, s2.y);
  ctx.strokeStyle = "#facc15";
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 4]);
  ctx.stroke();
  ctx.setLineDash([]);

  const mx = 0.5 * (s1.x + s2.x);
  const my = 0.5 * (s1.y + s2.y);
  const text = `${geom.distance.toFixed(3)} m · WCB ${formatDMS(geom.bearingDeg, 1)}`;
  ctx.font = "600 11px 'JetBrains Mono', monospace";
  const tw = ctx.measureText(text).width;
  ctx.fillStyle = "rgba(15, 23, 42, 0.92)";
  ctx.fillRect(mx - tw / 2 - 7, my - 22, tw + 14, 20);
  ctx.strokeStyle = "#facc15";
  ctx.strokeRect(mx - tw / 2 - 7, my - 22, tw + 14, 20);
  ctx.fillStyle = "#fef08a";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, mx, my - 12);
  ctx.restore();
}

export function drawHudScaleAndNorth(ctx, width, height, project, viewport) {
  ctx.save();

  // 1. North Arrow (Top-Right of Canvas)
  const nx = width - 38;
  const ny = 46;
  ctx.fillStyle = "rgba(15, 23, 42, 0.78)";
  ctx.beginPath();
  ctx.arc(nx, ny, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "rgba(148, 163, 184, 0.35)";
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(nx, ny - 14);
  ctx.lineTo(nx + 6, ny + 8);
  ctx.lineTo(nx, ny + 4);
  ctx.closePath();
  ctx.fillStyle = "#38bdf8";
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(nx, ny - 14);
  ctx.lineTo(nx - 6, ny + 8);
  ctx.lineTo(nx, ny + 4);
  ctx.closePath();
  ctx.fillStyle = "#e2e8f0";
  ctx.fill();

  ctx.font = "700 10px Inter, sans-serif";
  ctx.fillStyle = "#38bdf8";
  ctx.textAlign = "center";
  ctx.fillText("N", nx, ny + 18);

  // 2. Dynamic Metric Ground Scale Bar + Ellipse Scale Bar (Bottom-Left)
  const targetPx = 110;
  const rawMeters = targetPx / viewport.pxPerMeter;
  const niceSteps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
  let barMeters = niceSteps[0];
  for (const s of niceSteps) {
    if (s <= rawMeters * 1.35) barMeters = s;
  }
  const barPx = barMeters * viewport.pxPerMeter;

  const bx = 18;
  const by = width < 640 ? height - 34 : height - 20;
  ctx.fillStyle = "rgba(15, 23, 42, 0.84)";
  ctx.fillRect(bx - 8, by - 44, Math.max(barPx + 24, 195), 52);
  ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
  ctx.strokeRect(bx - 8, by - 44, Math.max(barPx + 24, 195), 52);

  // Ground bar
  ctx.strokeStyle = "#f8fafc";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(bx, by - 12);
  ctx.lineTo(bx, by - 6);
  ctx.lineTo(bx + barPx, by - 6);
  ctx.lineTo(bx + barPx, by - 12);
  ctx.stroke();

  ctx.font = "600 10.5px 'JetBrains Mono', monospace";
  ctx.fillStyle = "#e2e8f0";
  ctx.textAlign = "left";
  ctx.fillText(barMeters >= 1000 ? `${barMeters / 1000} km` : `${barMeters} m`, bx + barPx + 6, by - 6);

  // Ellipse reference bar (10 mm at current exaggeration)
  const ellScale = Number(project.ellipseScale ?? 1500);
  const refMm = 10;
  const ellBarPx = Math.min(120, (refMm / 1000.0) * ellScale * viewport.pxPerMeter);
  const equivMm = ((ellBarPx / viewport.pxPerMeter / ellScale) * 1000.0).toFixed(1);

  ctx.strokeStyle = "#10b981";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(bx, by - 28);
  ctx.lineTo(bx + Math.max(8, ellBarPx), by - 28);
  ctx.stroke();

  ctx.fillStyle = "#6ee7b7";
  ctx.fillText(`Ellipse ${ellScale}× (${equivMm} mm)`, bx + Math.max(8, ellBarPx) + 6, by - 25);

  ctx.restore();
}

function drawTriangleSymbol(ctx, x, y, r, fill, stroke, lineWidth) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r * 0.92, y + r * 0.72);
  ctx.lineTo(x - r * 0.92, y + r * 0.72);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(x, y + r * 0.15, 1.8, 0, Math.PI * 2);
  ctx.fillStyle = stroke;
  ctx.fill();
}

function drawDiamondSymbol(ctx, x, y, r, fill, stroke, lineWidth) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function drawMidArrow(ctx, fromP, toP, color) {
  const mx = fromP.x + 0.62 * (toP.x - fromP.x);
  const my = fromP.y + 0.62 * (toP.y - fromP.y);
  const ang = Math.atan2(toP.y - fromP.y, toP.x - fromP.x);
  ctx.save();
  ctx.translate(mx, my);
  ctx.rotate(ang);
  ctx.beginPath();
  ctx.moveTo(5, 0);
  ctx.lineTo(-4, -4);
  ctx.lineTo(-4, 4);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}
