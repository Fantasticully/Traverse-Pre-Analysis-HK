/**
 * Collapsible Bottom Data Drawer (Bi-Directional Station, Leg/Obstacle, and SMO Geodetic Catalog Editor)
 * Lets surveyors enter exact Easting/Northing coordinates for self-established control or ROs,
 * paste CSV tables, toggle per-station forced centering, edit leg EDM modes, and browse/adopt SMO stations.
 */

import { store } from "../state/store.js";
import { formatDMS, inverseBearingDistance } from "../engine/geometry.js";
import { resolveStartAndCloseSetup } from "../engine/lsa.js";
import { parseImportedStationsCSV } from "./exporter.js";

export function initBottomDrawer(canvasWorkspace, showToast) {
  const drawerEl = document.getElementById("bottom-drawer");
  const toggleBtn = document.getElementById("btn-toggle-drawer");

  toggleBtn.addEventListener("click", () => {
    const isOpen = !store.getState().ui.bottomTableOpen;
    store.updateUI({ bottomTableOpen: isOpen });
    drawerEl.classList.toggle("collapsed", !isOpen);
  });

  document.querySelectorAll("[data-drawer-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      store.updateUI({ bottomTableTab: btn.dataset.drawerTab, bottomTableOpen: true });
      drawerEl.classList.remove("collapsed");
    });
  });

  // Add Self-Established Station Button
  document.getElementById("btn-add-self-station").addEventListener("click", () => {
    const cE = Number(canvasWorkspace.centerE.toFixed(3));
    const cN = Number(canvasWorkspace.centerN.toFixed(3));
    store.updateProject((p) => {
      const idx = p.stations.length + 1;
      const isCtrl = p.controlSourceMode === "self" && p.stations.filter((s) => s.role === "fixed").length < 2;
      const id = `STN_${idx}_${Date.now().toString(36).slice(-2)}`;
      p.stations.push({
        id,
        name: isCtrl ? `CTRL-${idx}` : `T${idx}`,
        role: isCtrl ? "fixed" : "traverse",
        source: isCtrl ? "user_control" : "user_traverse",
        E: cE,
        N: cN,
        locked: false
      });
    });
    showToast("Added self-established station at viewport center — edit E/N in table or drag on canvas.", "success");
  });

  // Paste / Import CSV Coordinates Modal prompt
  document.getElementById("btn-paste-csv").addEventListener("click", () => {
    const sample = "CTRL-A, 835520.000, 817280.000, fixed\nT10, 835610.500, 817340.250, traverse";
    const raw = prompt(
      "Paste CSV rows (Name, Easting, Northing, Role[fixed|ro|traverse]):",
      sample
    );
    if (!raw) return;
    const rows = parseImportedStationsCSV(raw);
    if (rows.length === 0) {
      showToast("No valid Name, Easting, Northing rows found.", "warn");
      return;
    }
    store.updateProject((p) => {
      let prevId = null;
      for (const r of rows) {
        const id = `CSV_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
        p.stations.push({
          id,
          name: r.name,
          role: r.role,
          source: r.role === "traverse" ? "user_traverse" : "user_control",
          E: r.E,
          N: r.N,
          locked: false
        });
        if (prevId && r.role !== "ro") {
          p.legs.push({
            id: `L_${id}`,
            from: prevId,
            to: id,
            type: "chain",
            edmMode: "reciprocal",
            enabled: true
          });
        }
        if (r.role !== "ro") prevId = id;
      }
    });
    canvasWorkspace.fitToProject();
    showToast(`Imported ${rows.length} stations from CSV.`, "success");
  });

  // SMO Catalog filter input
  const smoFilterInput = document.getElementById("smo-table-filter");
  smoFilterInput.addEventListener("input", () => {
    renderBottomDrawer(store.getState(), canvasWorkspace, showToast);
  });

  renderBottomDrawer(store.getState(), canvasWorkspace, showToast);

  store.subscribe((state, reason) => {
    // Avoid rebuilding focused inputs while typing, update smoothly even during drag
    const activeTag = document.activeElement?.tagName;
    if (reason === "station_drag" || activeTag !== "INPUT") {
      renderBottomDrawer(state, canvasWorkspace, showToast);
    }
  });
}

function renderBottomDrawer(state, canvasWorkspace, showToast) {
  const { project, lsa, evaluation, ui, smoCatalog } = state;

  document.querySelectorAll("[data-drawer-tab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.drawerTab === ui.bottomTableTab);
  });

  const bodyEl = document.getElementById("drawer-table-container");

  if (ui.bottomTableTab === "stations") {
    renderStationsTable(bodyEl, project, lsa, evaluation, ui, canvasWorkspace);
  } else if (ui.bottomTableTab === "legs") {
    renderLegsAndObstaclesTable(bodyEl, project, lsa, evaluation);
  } else {
    const filterVal = document.getElementById("smo-table-filter")?.value?.trim()?.toUpperCase() || "";
    renderSmoCatalogTable(bodyEl, smoCatalog, filterVal, canvasWorkspace, showToast);
  }

  document.getElementById("smo-filter-wrap").classList.toggle("hidden", ui.bottomTableTab !== "smo_catalog");
  document.getElementById("station-table-actions").classList.toggle("hidden", ui.bottomTableTab !== "stations");
}

function renderStationsTable(container, project, lsa, evaluation, ui, canvasWorkspace) {
  const confLbl = project.confidenceLevel === "1sigma" ? "1σ" : "95%";
  const sc = lsa?.startCloseInfo || resolveStartAndCloseSetup(project, lsa?.topology?.chainPath);
  const startStn = sc.startStation;
  const closeStn = sc.closeStation && !sc.isSameStartClose ? sc.closeStation : null;

  container.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Name</th>
          <th>Source</th>
          <th>Role</th>
          <th>Start / Close / RO Reference</th>
          <th>Easting (m)</th>
          <th>Northing (m)</th>
          <th>Prior σ (mm)</th>
          <th>Forced Cent.</th>
          <th>a_${confLbl} (mm)</th>
          <th>b_${confLbl} (mm)</th>
          <th>Azimuth</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${project.stations
          .map((s) => {
            const sr = lsa?.stationResults?.get(s.id);
            const st = evaluation?.stationStatus?.get(s.id) || "pass";
            const isSmo = s.source?.startsWith("smo_");
            const roleVal = s.role === "fixed" && s.weighted ? "weighted" : s.role;

            let refCellHtml = `<span class="muted">—</span>`;
            if (s.role === "fixed") {
              const cRole =
                startStn?.id === s.id ? "start" : closeStn?.id === s.id ? "close" : "control";
              refCellHtml = `
                <select class="tbl-sel" data-field="controlRole">
                  <option value="start" ${cRole === "start" ? "selected" : ""}>▲ START Station</option>
                  <option value="close" ${cRole === "close" ? "selected" : ""}>🏁 CLOSE Station</option>
                  <option value="control" ${cRole === "control" ? "selected" : ""}>Intermediate Ctrl</option>
                </select>`;
            } else if (s.role === "ro") {
              const startLeg = sc.startRos.find((r) => r.roStation.id === s.id)?.leg;
              const closeLeg = closeStn ? sc.closeRos.find((r) => r.roStation.id === s.id)?.leg : null;
              refCellHtml = `
                <div class="ro-ref-toggles">
                  ${
                    startStn
                      ? `<button type="button" class="btn-xs ${startLeg ? "btn-ro-start active" : ""}" data-toggle-ro-ref="start" data-leg-id="${startLeg?.id || ""}">
                          ${startLeg ? "✓ " : "+ "}START (${startStn.name})
                        </button>`
                      : ""
                  }
                  ${
                    closeStn
                      ? `<button type="button" class="btn-xs ${closeLeg ? "btn-ro-close active" : ""}" data-toggle-ro-ref="close" data-leg-id="${closeLeg?.id || ""}">
                          ${closeLeg ? "✓ " : "+ "}CLOSE (${closeStn.name})
                        </button>`
                      : ""
                  }
                </div>`;
            }

            return `
            <tr class="${ui.selectedStationId === s.id ? "row-selected" : ""}" data-stn-id="${s.id}">
              <td><input class="tbl-in w-name" data-field="name" value="${escapeAttr(s.name)}" /></td>
              <td>
                <span class="badge ${isSmo ? "badge-smo" : "badge-user"}">
                  ${isSmo ? `SMO #${s.smoMeta?.stnNo || ""}` : "SELF"}
                </span>
              </td>
              <td>
                <select class="tbl-sel" data-field="role">
                  <option value="fixed" ${roleVal === "fixed" ? "selected" : ""}>Fixed Control</option>
                  <option value="weighted" ${roleVal === "weighted" ? "selected" : ""}>Weighted Ctrl</option>
                  <option value="ro" ${roleVal === "ro" ? "selected" : ""}>Ref Object (RO)</option>
                  <option value="traverse" ${roleVal === "traverse" ? "selected" : ""}>New Traverse</option>
                </select>
              </td>
              <td>${refCellHtml}</td>
              <td><input type="number" step="0.001" class="tbl-in mono w-coord" data-field="E" value="${s.E.toFixed(3)}" ${s.locked ? "disabled title='Locked SMO/Pinned coordinate'" : ""} /></td>
              <td><input type="number" step="0.001" class="tbl-in mono w-coord" data-field="N" value="${s.N.toFixed(3)}" ${s.locked ? "disabled title='Locked SMO/Pinned coordinate'" : ""} /></td>
              <td>
                ${
                  roleVal === "weighted"
                    ? `<input type="number" step="0.5" min="0.5" class="tbl-in mono w-sm" data-field="sigma" value="${(s.sigmaEMm || 5).toFixed(1)}" />`
                    : `<span class="muted">—</span>`
                }
              </td>
              <td class="center">
                <input type="checkbox" data-field="fc" ${s.overrides?.forcedCentering ? "checked" : ""} />
              </td>
              <td class="mono st-${st}">${sr && !sr.isFixed ? sr.aMm.toFixed(2) : "Fixed"}</td>
              <td class="mono">${sr && !sr.isFixed ? sr.bMm.toFixed(2) : "—"}</td>
              <td class="mono">${sr && !sr.isFixed ? formatDMS(sr.bearingDeg) : "—"}</td>
              <td>
                <button class="btn-icon" title="${s.locked ? "Unlock coordinate" : "Lock coordinate"}" data-act="lock">${s.locked ? "🔒" : "🔓"}</button>
                <button class="btn-icon" title="Pan to station" data-act="pan">⌖</button>
                <button class="btn-icon danger" title="Delete station" data-act="del">✕</button>
              </td>
            </tr>`;
          })
          .join("")}
      </tbody>
    </table>
  `;

  container.querySelectorAll("tr[data-stn-id]").forEach((tr) => {
    const id = tr.dataset.stnId;

    tr.querySelectorAll("input, select").forEach((inp) => {
      inp.addEventListener("change", () => {
        const field = inp.dataset.field;
        store.updateProject((p) => {
          const stn = p.stations.find((x) => x.id === id);
          if (!stn) return;
          if (field === "name") stn.name = inp.value.trim() || stn.name;
          else if (field === "role") {
            if (inp.value === "weighted") {
              stn.role = "fixed";
              stn.weighted = true;
              stn.sigmaEMm = stn.sigmaEMm || 5.0;
              stn.sigmaNMm = stn.sigmaNMm || 5.0;
            } else {
              stn.role = inp.value;
              stn.weighted = false;
            }
          } else if (field === "E" && Number.isFinite(Number(inp.value))) {
            stn.E = Number(inp.value);
          } else if (field === "N" && Number.isFinite(Number(inp.value))) {
            stn.N = Number(inp.value);
          } else if (field === "sigma" && Number.isFinite(Number(inp.value))) {
            stn.sigmaEMm = Math.max(0.5, Number(inp.value));
            stn.sigmaNMm = stn.sigmaEMm;
          } else if (field === "fc") {
            stn.overrides = { ...(stn.overrides || {}), forcedCentering: inp.checked };
          }
        });
        if (field === "controlRole") {
          store.setControlStationRole(id, inp.value);
        }
      });
    });

    tr.querySelectorAll("button[data-toggle-ro-ref]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const grp = btn.dataset.toggleRoRef;
        const existingLegId = btn.dataset.legId;
        if (existingLegId) {
          store.unlinkRoSightline(existingLegId);
        } else {
          const anchor = grp === "start" ? startStn : closeStn;
          if (anchor) {
            store.linkRoToSetup(anchor.id, id, grp);
          }
        }
      });
    });

    tr.querySelectorAll("button[data-act]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = btn.dataset.act;
        if (act === "lock") {
          store.updateProject((p) => {
            const stn = p.stations.find((x) => x.id === id);
            if (stn) stn.locked = !stn.locked;
          });
        } else if (act === "pan") {
          const stn = store.getState().project.stations.find((x) => x.id === id);
          if (stn) {
            store.updateUI({ selectedStationId: id });
            canvasWorkspace.panTo(stn.E, stn.N);
          }
        } else if (act === "del") {
          store.updateProject((p) => {
            p.stations = p.stations.filter((x) => x.id !== id);
            p.legs = p.legs.filter((l) => l.from !== id && l.to !== id);
          });
        }
      });
    });
  });
}

function renderLegsAndObstaclesTable(container, project, lsa, evaluation) {
  const stnMap = new Map(project.stations.map((s) => [s.id, s]));

  container.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>From</th>
          <th>To</th>
          <th>Type</th>
          <th>EDM Mode</th>
          <th>Horiz. Dist (m)</th>
          <th>WCB</th>
          <th>Rel. a (mm)</th>
          <th>Precision</th>
          <th>Min r_i</th>
          <th>LOS</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        ${project.legs
          .map((leg) => {
            const s1 = stnMap.get(leg.from);
            const s2 = stnMap.get(leg.to);
            if (!s1 || !s2) return "";
            const lr = lsa?.legResults?.get(leg.id);
            const geom = lr || inverseBearingDistance(s1, s2);
            const st = evaluation?.legStatus?.get(leg.id) || "pass";
            return `
            <tr data-leg-id="${leg.id}">
              <td><strong>${s1.name}</strong></td>
              <td><strong>${s2.name}</strong></td>
              <td>
                <select class="tbl-sel" data-lfield="type">
                  <option value="chain" ${leg.type === "chain" ? "selected" : ""}>Primary Chain</option>
                  <option value="crosstie" ${leg.type === "crosstie" ? "selected" : ""}>Cross-Tie</option>
                  <option value="ro_sight" ${leg.type === "ro_sight" ? "selected" : ""}>RO Sightline</option>
                </select>
              </td>
              <td>
                <select class="tbl-sel" data-lfield="edmMode">
                  <option value="reciprocal" ${leg.edmMode === "reciprocal" ? "selected" : ""}>Reciprocal</option>
                  <option value="single" ${leg.edmMode === "single" ? "selected" : ""}>One-Way</option>
                  <option value="none" ${leg.edmMode === "none" ? "selected" : ""}>Dir Only</option>
                </select>
              </td>
              <td class="mono">${geom.distance.toFixed(3)}</td>
              <td class="mono">${formatDMS(geom.bearingDeg)}</td>
              <td class="mono">${lr ? lr.relAMm.toFixed(2) : "—"}</td>
              <td class="mono st-${st}">${lr && Number.isFinite(lr.relativeRatioDenom) ? `1:${Math.round(lr.relativeRatioDenom).toLocaleString()}` : "—"}</td>
              <td class="mono">${lr ? lr.minRedundancy.toFixed(2) : "—"}</td>
              <td class="${lr?.losBlocked ? "st-fail" : "st-pass"}">${lr?.losBlocked ? "BLOCKED" : "CLEAR"}</td>
              <td><button class="btn-icon danger" data-del-leg="${leg.id}">✕</button></td>
            </tr>`;
          })
          .join("")}
      </tbody>
    </table>
    ${
      project.obstacles?.length
        ? `<div class="obs-bar">
            <strong>Obstacle Polygons:</strong>
            ${project.obstacles
              .map(
                (o) => `
              <span class="obs-chip">
                ${o.name} (${o.vertices.length} pts)
                <button class="btn-icon danger" data-del-obs="${o.id}">✕</button>
              </span>`
              )
              .join("")}
          </div>`
        : ""
    }
  `;

  container.querySelectorAll("tr[data-leg-id]").forEach((tr) => {
    const legId = tr.dataset.legId;
    tr.querySelectorAll("select").forEach((sel) => {
      sel.addEventListener("change", () => {
        const f = sel.dataset.lfield;
        store.updateProject((p) => {
          const l = p.legs.find((x) => x.id === legId);
          if (l) l[f] = sel.value;
        });
      });
    });
  });

  container.querySelectorAll("[data-del-leg]").forEach((btn) => {
    btn.onclick = () => {
      store.updateProject((p) => {
        p.legs = p.legs.filter((x) => x.id !== btn.dataset.delLeg);
      });
    };
  });

  container.querySelectorAll("[data-del-obs]").forEach((btn) => {
    btn.onclick = () => {
      store.updateProject((p) => {
        p.obstacles = p.obstacles.filter((x) => x.id !== btn.dataset.delObs);
      });
    };
  });
}

function renderSmoCatalogTable(container, smoCatalog, filterUpper, canvasWorkspace, showToast) {
  const list = [];
  for (const rec of smoCatalog.values()) {
    if (
      !filterUpper ||
      String(rec.stnNo).toUpperCase().includes(filterUpper) ||
      String(rec.stnName || "").toUpperCase().includes(filterUpper) ||
      String(rec.locality || "").toUpperCase().includes(filterUpper) ||
      String(rec.monuType || "").toUpperCase().includes(filterUpper)
    ) {
      list.push(rec);
    }
  }

  container.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Type</th>
          <th>Station No</th>
          <th>Name / Locality</th>
          <th>Monument</th>
          <th>Easting (m)</th>
          <th>Northing (m)</th>
          <th>HKPD (m)</th>
          <th>Adopt into Traverse</th>
        </tr>
      </thead>
      <tbody>
        ${list
          .slice(0, 120)
          .map(
            (r) => `
          <tr>
            <td><span class="badge badge-smo">${r.layerType === "smo_trig" ? "TRIG" : r.layerType === "smo_levelled_usm" ? "L-USM" : r.isUsm ? "USM" : r.layerType === "smo_bm" ? "BM" : "TRAV"}</span></td>
            <td class="mono"><strong>${r.stnNo}</strong></td>
            <td>${r.stnName ? `<strong>${r.stnName}</strong> · ` : ""}${r.locality || "—"}</td>
            <td>${r.monuType || "—"}</td>
            <td class="mono">${r.E.toFixed(3)}</td>
            <td class="mono">${r.N.toFixed(3)}</td>
            <td class="mono">${r.hkpd !== null && r.hkpd !== undefined ? Number(r.hkpd).toFixed(2) : "—"}</td>
            <td>
              <button class="btn-xs" data-pan-smo="${r.smoKey}">⌖ View</button>
              <button class="btn-xs btn-primary" data-adopt-smo="${r.smoKey}" data-mode="start">START</button>
              <button class="btn-xs btn-primary" data-adopt-smo="${r.smoKey}" data-mode="close">CLOSE</button>
              <button class="btn-xs btn-ro-start" data-adopt-smo="${r.smoKey}" data-mode="ro_start">+Start RO</button>
              <button class="btn-xs btn-ro-close" data-adopt-smo="${r.smoKey}" data-mode="ro_close">+Close RO</button>
            </td>
          </tr>`
          )
          .join("")}
      </tbody>
    </table>
  `;

  container.querySelectorAll("[data-pan-smo]").forEach((btn) => {
    btn.onclick = () => {
      const rec = smoCatalog.get(btn.dataset.panSmo);
      if (rec) {
        store.updateUI({ selectedSmoMarker: rec });
        canvasWorkspace.panTo(rec.E, rec.N, 1.5);
      }
    };
  });

  container.querySelectorAll("[data-adopt-smo]").forEach((btn) => {
    btn.onclick = () => {
      const rec = smoCatalog.get(btn.dataset.adoptSmo);
      if (!rec) return;
      const mode = btn.dataset.mode;
      const state = store.getState();
      const sc = state.lsa?.startCloseInfo || resolveStartAndCloseSetup(state.project, state.lsa?.topology?.chainPath);

      let id = null;
      if (mode === "start") {
        id = store.adoptSmoStation(rec, "fixed", { controlRole: "start" });
        showToast(`Set SMO #${rec.stnNo} as START Known Station.`, "success");
      } else if (mode === "close") {
        id = store.adoptSmoStation(rec, "fixed", { controlRole: "close" });
        showToast(`Set SMO #${rec.stnNo} as CLOSING Known Station.`, "success");
      } else if (mode === "ro_start") {
        if (!sc.startStation) {
          showToast("Set a START Known Station first before assigning Start ROs.", "warn");
          return;
        }
        id = store.adoptSmoStation(rec, "ro", { connectToStationId: sc.startStation.id, roGroup: "start" });
        showToast(`Assigned SMO #${rec.stnNo} as START RO → ${sc.startStation.name}.`, "success");
      } else if (mode === "ro_close") {
        if (!sc.closeStation || sc.isSameStartClose) {
          showToast("Set a separate CLOSING Known Station first before assigning Closing ROs.", "warn");
          return;
        }
        id = store.adoptSmoStation(rec, "ro", { connectToStationId: sc.closeStation.id, roGroup: "close" });
        showToast(`Assigned SMO #${rec.stnNo} as CLOSING RO → ${sc.closeStation.name}.`, "success");
      }

      if (id) {
        store.updateUI({ selectedStationId: id });
        canvasWorkspace.panTo(rec.E, rec.N, 1.4);
      }
    };
  });
}

function escapeAttr(s) {
  return String(s ?? "").replace(/"/g, "&quot;");
}
