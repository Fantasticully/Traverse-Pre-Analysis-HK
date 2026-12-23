/**
 * Import, Export & Engineering Reporting Module:
 * 1. Printable / Standalone HTML Traverse Design & Pre-Analysis Report
 * 2. Printable Field Observation Schedule (setup-by-setup backsights, foresights, rounds, centering)
 * 3. JSON Project Export / Import (post-processing ready)
 * 4. CSV Coordinates & Observations Export + CSV Bulk Coordinate Import
 * 5. AutoCAD DXF (R12 ASCII) Vector Export (stations, legs, obstacles, scaled error ellipses)
 */

import { store } from "../state/store.js";
import { formatDMS, inverseBearingDistance } from "../engine/geometry.js";
import { formatTopologyName } from "../engine/standards.js";
import { resolveStationSetupParams, resolveStartAndCloseSetup } from "../engine/lsa.js";

function downloadBlob(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function safeSlug(str) {
  return String(str || "traverse_design")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

/**
 * Exports full project JSON including pre-analysis outputs for downstream post-processing tools.
 */
export function exportProjectJSON() {
  const { project, lsa, evaluation } = store.getState();
  const payload = {
    schemaVersion: "1.0.0",
    exportedAt: new Date().toISOString(),
    project,
    preAnalysisSummary: lsa?.ok
      ? {
          overallCompliance: evaluation?.overall,
          standard: evaluation?.stdConfig?.name,
          summary: lsa.summary,
          errorBudget: lsa.errorBudget,
          plannedStations: project.stations.map((s) => {
            const sr = lsa.stationResults.get(s.id);
            return {
              id: s.id,
              name: s.name,
              role: s.role,
              source: s.source,
              E: s.E,
              N: s.N,
              smoStnNo: s.smoMeta?.stnNo || null,
              semiMajorMm: sr?.aMm ?? 0,
              semiMinorMm: sr?.bMm ?? 0,
              ellipseBearingDeg: sr?.bearingDeg ?? 0
            };
          }),
          plannedObservations: lsa.observations.map((o) => ({
            type: o.type,
            label: o.label,
            fromId: o.fromId || o.stationId,
            toId: o.toId || null,
            distanceM: o.distance ?? null,
            bearingDeg: o.bearingRad !== undefined ? (o.bearingRad * 180) / Math.PI : null,
            aPrioriSigma: o.unit === "arcsec" ? (o.sigmaTotal * 180 * 3600) / Math.PI : o.sigmaTotal * 1000,
            unit: o.unit,
            redundancy: o.redundancy,
            mdb: o.mdbDisplay
          }))
        }
      : null
  };
  downloadBlob(
    JSON.stringify(payload, null, 2),
    `${safeSlug(project.meta?.title)}.json`,
    "application/json"
  );
}

/**
 * Exports Stations + Planned Legs/Observations as CSV.
 */
export function exportProjectCSV() {
  const { project, lsa, evaluation } = store.getState();
  const lines = [];
  lines.push("# STATIONS (HK1980 Grid Coordinates & Predicted Error Ellipses)");
  lines.push("Station_ID,Name,Role,Source,SMO_Stn_No,Easting_m,Northing_m,Weighted,Prior_Sigma_mm,SemiMajor_a_mm,SemiMinor_b_mm,Azimuth_deg,Status");

  for (const s of project.stations) {
    const sr = lsa?.stationResults?.get(s.id);
    const st = evaluation?.stationStatus?.get(s.id) || "pass";
    lines.push(
      [
        s.id,
        `"${s.name}"`,
        s.role,
        s.source || "user",
        s.smoMeta?.stnNo || "",
        s.E.toFixed(3),
        s.N.toFixed(3),
        s.weighted ? "YES" : "NO",
        s.weighted ? (s.sigmaEMm || 5).toFixed(1) : "0.0",
        (sr?.aMm || 0).toFixed(2),
        (sr?.bMm || 0).toFixed(2),
        (sr?.bearingDeg || 0).toFixed(1),
        st.toUpperCase()
      ].join(",")
    );
  }

  lines.push("");
  lines.push("# PLANNED TRAVERSE LEGS & SIGHTLINES");
  lines.push("Leg_ID,From,To,Type,EDM_Mode,Distance_m,WCB_DMS,Rel_SemiMajor_mm,Rel_Precision_Ratio,Min_Redundancy,LOS_Blocked");
  const stnMap = new Map(project.stations.map((s) => [s.id, s]));
  for (const leg of project.legs) {
    if (leg.enabled === false) continue;
    const s1 = stnMap.get(leg.from);
    const s2 = stnMap.get(leg.to);
    if (!s1 || !s2) continue;
    const lr = lsa?.legResults?.get(leg.id);
    const geom = lr || inverseBearingDistance(s1, s2);
    lines.push(
      [
        leg.id,
        `"${s1.name}"`,
        `"${s2.name}"`,
        leg.type,
        leg.edmMode || "reciprocal",
        geom.distance.toFixed(3),
        `"${formatDMS(geom.bearingDeg)}"`,
        (lr?.relAMm || 0).toFixed(2),
        lr?.relativeRatioDenom && Number.isFinite(lr.relativeRatioDenom) ? `1:${Math.round(lr.relativeRatioDenom)}` : "N/A",
        (lr?.minRedundancy ?? 0).toFixed(3),
        lr?.losBlocked ? "BLOCKED" : "CLEAR"
      ].join(",")
    );
  }

  downloadBlob(lines.join("\n"), `${safeSlug(project.meta?.title)}_schedule.csv`, "text/csv;charset=utf-8");
}

/**
 * Parses pasted or uploaded CSV rows of stations: Name, Easting, Northing [, Role]
 */
export function parseImportedStationsCSV(csvText) {
  const rows = csvText
    .split(/\r?\n/)
    .map((r) => r.trim())
    .filter((r) => r && !r.startsWith("#"));
  const out = [];
  for (const row of rows) {
    const cols = row.split(/[\t,;]+/).map((c) => c.trim().replace(/^"|"$/g, ""));
    if (cols.length < 3) continue;
    const E = Number(cols[1]);
    const N = Number(cols[2]);
    if (!Number.isFinite(E) || !Number.isFinite(N)) continue; // skips header row automatically
    const rawRole = (cols[3] || "traverse").toLowerCase();
    const role = rawRole.includes("fix") || rawRole.includes("ctrl")
      ? "fixed"
      : rawRole === "ro"
      ? "ro"
      : "traverse";
    out.push({
      name: cols[0] || `STN-${out.length + 1}`,
      E,
      N,
      role
    });
  }
  return out;
}

/**
 * Exports true-coordinate AutoCAD R12 ASCII DXF containing stations, legs, obstacles, and scaled error ellipses.
 */
export function exportProjectDXF() {
  const { project, lsa } = store.getState();
  const stnMap = new Map(project.stations.map((s) => [s.id, s]));
  const scale = Number(project.ellipseScale ?? 1500);

  const dxf = [];
  const push = (...items) => dxf.push(...items);

  // Minimal universal R12 DXF Header & Layer Table
  push(
    "0", "SECTION",
    "2", "TABLES",
    "0", "TABLE",
    "2", "LAYER",
    "70", "6"
  );

  const layers = [
    ["CONTROL_STATIONS", 1], // Red
    ["TRAVERSE_STATIONS", 3], // Green
    ["TRAVERSE_LEGS", 3],
    ["RO_SIGHTLINES", 5], // Blue
    ["ERROR_ELLIPSES", 2], // Yellow
    ["OBSTACLES", 1]
  ];
  for (const [lname, color] of layers) {
    push("0", "LAYER", "2", lname, "70", "0", "62", String(color), "6", "CONTINUOUS");
  }
  push("0", "ENDTAB", "0", "ENDSEC");

  // Entities section
  push("0", "SECTION", "2", "ENTITIES");

  // 1. Legs
  for (const leg of project.legs) {
    if (leg.enabled === false) continue;
    const s1 = stnMap.get(leg.from);
    const s2 = stnMap.get(leg.to);
    if (!s1 || !s2) continue;
    const layer = s1.role === "ro" || s2.role === "ro" || leg.type === "ro_sight" ? "RO_SIGHTLINES" : "TRAVERSE_LEGS";
    push(
      "0", "LINE",
      "8", layer,
      "10", s1.E.toFixed(4),
      "20", s1.N.toFixed(4),
      "30", "0.0",
      "11", s2.E.toFixed(4),
      "21", s2.N.toFixed(4),
      "31", "0.0"
    );
  }

  // 2. Obstacles
  for (const obs of project.obstacles || []) {
    if (!obs.vertices || obs.vertices.length < 3) continue;
    const verts = obs.vertices;
    for (let i = 0; i < verts.length; i++) {
      const v1 = verts[i];
      const v2 = verts[(i + 1) % verts.length];
      push(
        "0", "LINE",
        "8", "OBSTACLES",
        "10", v1.E.toFixed(4),
        "20", v1.N.toFixed(4),
        "30", "0.0",
        "11", v2.E.toFixed(4),
        "21", v2.N.toFixed(4),
        "31", "0.0"
      );
    }
  }

  // 3. Stations & Scaled Error Ellipses (36-segment closed polylines)
  for (const s of project.stations) {
    const layer = s.role === "traverse" ? "TRAVERSE_STATIONS" : "CONTROL_STATIONS";
    push(
      "0", "POINT",
      "8", layer,
      "10", s.E.toFixed(4),
      "20", s.N.toFixed(4),
      "30", "0.0"
    );
    push(
      "0", "TEXT",
      "8", layer,
      "10", (s.E + 1.5).toFixed(4),
      "20", (s.N + 1.5).toFixed(4),
      "30", "0.0",
      "40", "2.5",
      "1", s.name
    );

    const sr = lsa?.stationResults?.get(s.id);
    if (sr && !sr.isFixed && sr.aMm > 0) {
      const aWorld = (sr.aMm / 1000.0) * scale;
      const bWorld = (sr.bMm / 1000.0) * scale;
      // Semi-major unit vector in (E, N): (sin(bearing), cos(bearing))
      const sinB = Math.sin(sr.bearingRad);
      const cosB = Math.cos(sr.bearingRad);
      const segs = 36;
      for (let k = 0; k < segs; k++) {
        const t1 = (2 * Math.PI * k) / segs;
        const t2 = (2 * Math.PI * (k + 1)) / segs;
        const u1 = aWorld * Math.cos(t1), v1 = bWorld * Math.sin(t1);
        const u2 = aWorld * Math.cos(t2), v2 = bWorld * Math.sin(t2);
        const e1 = s.E + u1 * sinB + v1 * cosB;
        const n1 = s.N + u1 * cosB - v1 * sinB;
        const e2 = s.E + u2 * sinB + v2 * cosB;
        const n2 = s.N + u2 * cosB - v2 * sinB;
        push(
          "0", "LINE",
          "8", "ERROR_ELLIPSES",
          "10", e1.toFixed(4),
          "20", n1.toFixed(4),
          "30", "0.0",
          "11", e2.toFixed(4),
          "21", n2.toFixed(4),
          "31", "0.0"
        );
      }
    }
  }

  push("0", "ENDSEC", "0", "EOF");
  downloadBlob(dxf.join("\n"), `${safeSlug(project.meta?.title)}_ellipses_${scale}x.dxf`, "application/dxf");
}

/**
 * Generates clean HTML for both the Printable Pre-Analysis Design Report & Field Observation Schedule.
 */
export function buildReportHTML({ downloadStandalone = false } = {}) {
  const { project, lsa, evaluation, connectivity } = store.getState();
  const inst = project.instrument || {};
  const stnMap = new Map(project.stations.map((s) => [s.id, s]));
  const confLabel = project.confidenceLevel === "1sigma" ? "1σ (39.4% 2D)" : "95% Confidence (2.448σ)";

  // Build Field Observation Schedule per occupied setup
  const incident = new Map();
  for (const s of project.stations) incident.set(s.id, []);
  for (const leg of project.legs) {
    if (leg.enabled === false) continue;
    if (stnMap.has(leg.from) && stnMap.has(leg.to)) {
      incident.get(leg.from).push({ target: stnMap.get(leg.to), leg });
      incident.get(leg.to).push({ target: stnMap.get(leg.from), leg });
    }
  }

  const scheduleRows = [];
  const scInfo = lsa?.startCloseInfo || resolveStartAndCloseSetup(project, lsa?.topology?.chainPath);
  for (const s of project.stations) {
    if (s.role === "ro") continue;
    const rays = incident.get(s.id) || [];
    if (rays.length < 2) continue;
    const params = resolveStationSetupParams(s, inst);
    const setupRoleTag =
      scInfo?.startStation?.id === s.id && scInfo?.isSameStartClose
        ? " (START & CLOSE)"
        : scInfo?.startStation?.id === s.id
        ? " (START)"
        : scInfo?.closeStation?.id === s.id
        ? " (CLOSE)"
        : "";

    for (const r of rays) {
      const geom = inverseBearingDistance(s, r.target);
      const isRo = r.target.role === "ro" || r.leg.type === "ro_sight";
      const roMeta = isRo ? scInfo?.roLegMeta?.get(r.leg.id) : null;
      scheduleRows.push({
        occupied: `${s.name}${setupRoleTag}`,
        centering: params.forced ? "Forced (0.2 mm)" : `Tripod (${(params.instCentM * 1000).toFixed(1)} mm)`,
        rounds: r.leg.roundsOverride ?? params.rounds,
        target: r.target.name,
        targetRole: isRo
          ? roMeta?.tag
            ? `${roMeta.tag} (Ref → ${roMeta.anchorName})`
            : "RO Orientation Sight"
          : r.leg.type === "crosstie"
          ? "Cross-Tie"
          : "Traverse Foresight/BS",
        wcb: formatDMS(geom.bearingDeg),
        dist: isRo && r.leg.edmMode === "none" ? "Dir Only" : `${geom.distance.toFixed(3)} m`
      });
    }
  }

  const badgeCol =
    evaluation?.overall === "pass" ? "#059669" : evaluation?.overall === "warn" ? "#d97706" : "#dc2626";

  const bodyHtml = `
    <div class="rpt-header">
      <div>
        <h1>Land Surveying Traverse Design & Pre-Analysis Report</h1>
        <p class="rpt-sub">${escapeHtml(project.meta?.title || "Untitled Traverse")} · ${escapeHtml(project.meta?.coordinateSystem || "HK1980 Grid")}</p>
      </div>
      <div class="rpt-status" style="border-color:${badgeCol};color:${badgeCol}">
        ${(evaluation?.overall || "FAIL").toUpperCase()}
      </div>
    </div>

    <div class="rpt-meta-grid">
      <div><strong>Generated:</strong> ${new Date().toLocaleString()}</div>
      <div><strong>Topology:</strong> ${formatTopologyName(lsa?.topology?.detectedType)}</div>
      <div><strong>Control Mode:</strong> ${project.controlSourceMode.toUpperCase()} (${connectivity.lastSmoSyncAt ? "SMO Synced " + new Date(connectivity.lastSmoSyncAt).toLocaleTimeString() : "Local / Seed SMO"})</div>
      <div><strong>Tolerance Standard:</strong> ${escapeHtml(evaluation?.stdConfig?.name || "HK Cap. 473")}</div>
      <div><strong>Instrument Model:</strong> ${escapeHtml(inst.name || "Custom")} (σ_dir = ${inst.sigmaDirArcsec}", EDM = ${inst.edmConstMm} mm + ${inst.edmPpm} ppm)</div>
      <div><strong>Setup / Centering:</strong> ${inst.rounds} Rounds · Inst ${inst.forcedCentering ? "0.2" : inst.centeringInstMm} mm / Tgt ${inst.forcedCentering ? "0.2" : inst.centeringTgtMm} mm</div>
    </div>

    ${
      lsa?.ok
        ? `
    <h2>1. Executive A-Priori LSA Summary (${confLabel})</h2>
    <table class="rpt-table">
      <thead>
        <tr>
          <th>Observations (n)</th>
          <th>Unknowns (u)</th>
          <th>Redundancy (DOF)</th>
          <th>Total Chain Length</th>
          <th>Max Semi-Major (a_max)</th>
          <th>Min Local Redundancy (r_min)</th>
          <th>Error Budget (Worst Stn)</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>${lsa.summary.nObs}</td>
          <td>${lsa.summary.uCount}</td>
          <td>${lsa.summary.dof}</td>
          <td>${lsa.summary.totalTraverseLengthM.toFixed(2)} m</td>
          <td><strong>${lsa.summary.maxSemiMajorMm.toFixed(2)} mm</strong> (${escapeHtml(lsa.summary.worstStationName)})</td>
          <td>${lsa.summary.minRedundancy.toFixed(3)}</td>
          <td>Ang ${lsa.errorBudget.angularPct.toFixed(0)}% · Cent ${lsa.errorBudget.centeringPct.toFixed(0)}% · EDM ${lsa.errorBudget.edmPct.toFixed(0)}%</td>
        </tr>
      </tbody>
    </table>
    `
        : `<p class="rpt-err">LSA Incomplete: ${escapeHtml(lsa?.message || "Datum defect")}</p>`
    }

    <h2>2. Statutory & Project Compliance Checks</h2>
    <table class="rpt-table">
      <thead><tr><th>Check Criterion</th><th>Allowable Limit</th><th>Predicted Design Value</th><th>Result</th></tr></thead>
      <tbody>
        ${(evaluation?.checks || [])
          .map(
            (c) => `
          <tr>
            <td>${escapeHtml(c.label)}</td>
            <td>${escapeHtml(c.expected)}</td>
            <td>${escapeHtml(c.actual)}</td>
            <td class="st-${c.status}">${c.status.toUpperCase()}</td>
          </tr>`
          )
          .join("")}
      </tbody>
    </table>

    <h2>3. Planned Station Coordinates & Predicted Error Ellipses (${confLabel})</h2>
    <table class="rpt-table">
      <thead>
        <tr>
          <th>Station</th>
          <th>Role</th>
          <th>Provenance / SMO Metadata</th>
          <th>Easting (m)</th>
          <th>Northing (m)</th>
          <th>a (mm)</th>
          <th>b (mm)</th>
          <th>Major Axis WCB</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        ${project.stations
          .map((s) => {
            const sr = lsa?.stationResults?.get(s.id);
            const st = evaluation?.stationStatus?.get(s.id) || "pass";
            const prov = s.source?.startsWith("smo_")
              ? `Official SMO #${s.smoMeta?.stnNo || ""} (${s.smoMeta?.monuType || ""})`
              : s.role === "fixed"
              ? `Self-Established Control${s.weighted ? ` (±${s.sigmaEMm || 5}mm)` : " (Fixed)"}`
              : "Planned Station";
            return `
            <tr>
              <td><strong>${escapeHtml(s.name)}</strong></td>
              <td>${s.role.toUpperCase()}</td>
              <td>${escapeHtml(prov)}</td>
              <td class="num">${s.E.toFixed(3)}</td>
              <td class="num">${s.N.toFixed(3)}</td>
              <td class="num">${sr && !sr.isFixed ? sr.aMm.toFixed(2) : "Fixed"}</td>
              <td class="num">${sr && !sr.isFixed ? sr.bMm.toFixed(2) : "Fixed"}</td>
              <td class="num">${sr && !sr.isFixed ? formatDMS(sr.bearingDeg) : "—"}</td>
              <td class="st-${st}">${st.toUpperCase()}</td>
            </tr>`;
          })
          .join("")}
      </tbody>
    </table>

    <h2>4. Field Observation Schedule (Setup Execution Plan)</h2>
    <table class="rpt-table">
      <thead>
        <tr>
          <th>Occupied Setup</th>
          <th>Centering Mode</th>
          <th>Rounds</th>
          <th>Target Station</th>
          <th>Observation Role</th>
          <th>Approx. WCB</th>
          <th>Approx. Horiz. Dist</th>
        </tr>
      </thead>
      <tbody>
        ${scheduleRows
          .map(
            (r) => `
          <tr>
            <td><strong>${escapeHtml(r.occupied)}</strong></td>
            <td>${escapeHtml(r.centering)}</td>
            <td>${r.rounds}</td>
            <td>${escapeHtml(r.target)}</td>
            <td>${escapeHtml(r.targetRole)}</td>
            <td class="num">${r.wcb}</td>
            <td class="num">${r.dist}</td>
          </tr>`
          )
          .join("")}
      </tbody>
    </table>
  `;

  if (!downloadStandalone) return bodyHtml;

  const fullDoc = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${escapeHtml(project.meta?.title || "Traverse Design Report")}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; max-width: 1020px; margin: 28px auto; padding: 0 20px; font-size: 13px; line-height: 1.45; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 14.5px; margin: 22px 0 8px; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; color: #1e293b; }
  .rpt-header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 14px; }
  .rpt-sub { margin: 0; color: #475569; font-size: 12.5px; }
  .rpt-status { font-size: 16px; font-weight: 800; border: 2px solid; padding: 6px 14px; border-radius: 6px; }
  .rpt-meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 18px; background: #f8fafc; border: 1px solid #e2e8f0; padding: 10px 14px; border-radius: 6px; }
  .rpt-table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 12px; }
  .rpt-table th, .rpt-table td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
  .rpt-table th { background: #f1f5f9; font-weight: 600; }
  .num { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; text-align: right !important; }
  .st-pass { color: #059669; font-weight: 700; }
  .st-warn { color: #d97706; font-weight: 700; }
  .st-fail { color: #dc2626; font-weight: 700; }
  @media print { body { margin: 0; } }
</style>
</head>
<body>${bodyHtml}</body>
</html>`;

  downloadBlob(fullDoc, `${safeSlug(project.meta?.title)}_report.html`, "text/html;charset=utf-8");
  return fullDoc;
}

export function triggerPrintReport(printContainerEl) {
  printContainerEl.innerHTML = buildReportHTML({ downloadStandalone: false });
  window.print();
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
