/**
 * Top Header Bar & Floating Canvas Toolbars:
 * - Project title & quick template switcher
 * - Control Source Mode selector (Hybrid / SMO Official Geodetic / Self-Established)
 * - Live Hong Kong Location & SMO Station Search dropdown
 * - Live Connectivity & SMO Real-Time Sync button + API Settings trigger
 * - Undo / Redo / Zoom-to-Fit / Export triggers
 * - Canvas Interaction Mode Toolbar & Overlay Layer Toggles
 */

import { store } from "../state/store.js";
import { searchService } from "../services/search-service.js";
import { csdiService } from "../services/csdi-service.js";
import {
  exportProjectJSON,
  exportProjectCSV,
  exportProjectDXF,
  buildReportHTML,
  triggerPrintReport
} from "./exporter.js";

export function initToolbar(canvasWorkspace, openApiModalFn, showToast) {
  // 1. Project Title
  const titleInput = document.getElementById("project-title-input");
  titleInput.addEventListener("change", () => {
    store.updateProject((p) => {
      p.meta.title = titleInput.value.trim() || "Untitled Traverse Design";
    });
  });

  // 2. Template Selector
  const tplSelect = document.getElementById("template-select");
  tplSelect.addEventListener("change", () => {
    if (!tplSelect.value) return;
    store.loadTemplate(tplSelect.value);
    canvasWorkspace.fitToProject();
    showToast(`Loaded template: ${store.getState().project.meta.title}`, "success");
    tplSelect.value = "";
  });

  // 2b. Bearing & Distance label toggle (mirrors the canvas "WCB & Dist" pill; both share one state flag)
  const bearingDistBtn = document.getElementById("btn-toggle-bearing-dist");
  const syncBearingDistBtn = (state) => {
    if (!bearingDistBtn) return;
    const on = state.project.layers?.showBearingsDistances !== false;
    bearingDistBtn.classList.toggle("active", on);
    bearingDistBtn.setAttribute("aria-pressed", on ? "true" : "false");
    bearingDistBtn.textContent = on ? "📐 WCB & Dist" : "📐 WCB & Dist Off";
    bearingDistBtn.title = on
      ? "Hide bearing & distance labels on map legs"
      : "Show bearing & distance labels on map legs";
  };
  if (bearingDistBtn) {
    bearingDistBtn.addEventListener("click", () => {
      store.updateProject(
        (p) => {
          p.layers.showBearingsDistances = p.layers.showBearingsDistances === false;
        },
        { recordUndo: false, computeAdvisor: false, reason: "layer_toggle" }
      );
    });
  }

  // 3. Control Source Mode Switcher (Hybrid / SMO / Self-Established)
  const modeButtons = document.querySelectorAll("[data-source-mode]");
  modeButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.sourceMode;
      store.updateProject((p) => {
        p.controlSourceMode = mode;
      });
      if (mode !== "self") {
        canvasWorkspace.triggerViewportSync();
      }
      const desc =
        mode === "smo"
          ? "SMO Geodetic Mode: Click live SMO Trig/Traverse stations on canvas to adopt official control."
          : mode === "self"
          ? "Self-Established Mode: SMO markers hidden for local/custom control networks."
          : "Hybrid Mode: Combine official SMO Geodetic Control Stations with self-established stations.";
      showToast(desc, "info");
    });
  });

  // 4. Hong Kong Location & SMO Station Search Bar
  const searchInput = document.getElementById("hk-search-input");
  const searchResultsEl = document.getElementById("hk-search-results");
  let searchTimer = null;

  searchInput.addEventListener("input", () => {
    const q = searchInput.value.trim();
    if (searchTimer) clearTimeout(searchTimer);
    if (!q) {
      searchResultsEl.classList.add("hidden");
      return;
    }
    searchTimer = setTimeout(async () => {
      const items = await searchService.searchHongKong(q);
      renderSearchResults(items, searchResultsEl, canvasWorkspace, showToast);
    }, 280);
  });

  document.addEventListener("click", (e) => {
    if (!searchResultsEl.contains(e.target) && e.target !== searchInput) {
      searchResultsEl.classList.add("hidden");
    }
  });

  // 5. Live SMO Sync Buttons (Header + On-Map Force-Load + Territory-Wide Load All HK)
  const triggerForceLoadSmoInView = async (btnEl = null) => {
    if (store.getState().project.controlSourceMode === "self") {
      store.updateProject((p) => {
        p.controlSourceMode = "hybrid";
      }, { recordUndo: false, computeAdvisor: false });
    }
    const origText = btnEl?.textContent;
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = "⏳ Loading…";
    }
    const fetched = await csdiService.syncViewport(canvasWorkspace.getWorldBounds(), {
      forceNetwork: true,
      includeAllZooms: true
    });
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = origText;
    }
    const st = store.getState().connectivity;
    if (!st.online) {
      showToast("Offline — displaying locally cached SMO geodetic control stations.", "warn");
    } else {
      showToast(
        `Loaded ${fetched.length} SMO control stations in current map view (${st.smoCount} total cached).`,
        fetched.length > 0 ? "success" : "info"
      );
    }
  };

  document.getElementById("btn-sync-smo").addEventListener("click", (e) => triggerForceLoadSmoInView(e.currentTarget));
  document.getElementById("btn-map-load-smo").addEventListener("click", (e) => triggerForceLoadSmoInView(e.currentTarget));

  const loadAllHkBtn = document.getElementById("btn-load-all-hk-smo");
  if (loadAllHkBtn) {
    loadAllHkBtn.addEventListener("click", async () => {
      loadAllHkBtn.disabled = true;
      const orig = loadAllHkBtn.textContent;
      loadAllHkBtn.textContent = "⏳ Syncing All HK…";
      const all = await csdiService.syncAllHongKong({
        includeBm:
          store.getState().project.background?.showSmoBm !== false ||
          store.getState().project.background?.showSmoLevelledUsm !== false
      });
      loadAllHkBtn.disabled = false;
      loadAllHkBtn.textContent = orig;
      showToast(
        all.length > 0
          ? `Loaded ${all.length} official SMO control stations across all 18 HK districts!`
          : "All available HK SMO stations synced (check internet if 0).",
        all.length > 0 ? "success" : "warn"
      );
    });
  }

  // On-Map +/- Zoom, Fit, Context Options & Obstacle Finish Controls
  document.getElementById("btn-map-zoom-in").addEventListener("click", () => canvasWorkspace.zoomByFactor(1.4));
  document.getElementById("btn-map-zoom-out").addEventListener("click", () => canvasWorkspace.zoomByFactor(1 / 1.4));
  document.getElementById("btn-map-fit").addEventListener("click", () => canvasWorkspace.fitToProject());
  document.getElementById("btn-map-context").addEventListener("click", () => canvasWorkspace.openContextForSelected());
  document.getElementById("btn-disconnect-selected-leg").addEventListener("click", () => {
    const legId = store.getState().ui.selectedLegId;
    if (legId) canvasWorkspace.disconnectLegById(legId);
  });
  document.getElementById("btn-finish-obstacle").addEventListener("click", () => canvasWorkspace.finishObstacleDraft());

  // Mobile / Tablet Responsive Workspace Pane Switcher
  const mobileNavBtns = document.querySelectorAll("[data-mobile-pane]");
  const setMobilePane = (pane) => {
    document.body.dataset.mobilePane = pane;
    mobileNavBtns.forEach((b) => b.classList.toggle("active", b.dataset.mobilePane === pane));
    if (pane === "map") {
      setTimeout(() => {
        canvasWorkspace.syncCanvasDimensions();
        canvasWorkspace.requestRender();
      }, 30);
    }
  };
  mobileNavBtns.forEach((btn) => {
    btn.addEventListener("click", () => setMobilePane(btn.dataset.mobilePane));
  });
  document.body.dataset.mobilePane = "map";

  document.getElementById("btn-open-api-modal").addEventListener("click", () => {
    openApiModalFn();
  });

  // 6. Undo / Redo / Fit / Project Import & Exports
  document.getElementById("btn-undo").addEventListener("click", () => store.undo());
  document.getElementById("btn-redo").addEventListener("click", () => store.redo());
  document.getElementById("btn-zoom-fit").addEventListener("click", () => canvasWorkspace.fitToProject());

  // Export menu dropdown
  const exportBtn = document.getElementById("btn-export-menu");
  const exportDropdown = document.getElementById("export-dropdown");
  exportBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    exportDropdown.classList.toggle("hidden");
  });
  document.addEventListener("click", () => exportDropdown.classList.add("hidden"));

  document.getElementById("exp-print-report").addEventListener("click", () => {
    triggerPrintReport(document.getElementById("print-report-root"));
  });
  document.getElementById("exp-html-report").addEventListener("click", () => {
    buildReportHTML({ downloadStandalone: true });
    showToast("Downloaded standalone HTML Design Report & Field Schedule.", "success");
  });
  document.getElementById("exp-json").addEventListener("click", () => {
    exportProjectJSON();
    showToast("Exported post-processing JSON project file.", "success");
  });
  document.getElementById("exp-csv").addEventListener("click", () => {
    exportProjectCSV();
    showToast("Exported planned coordinates & leg schedule CSV.", "success");
  });
  document.getElementById("exp-dxf").addEventListener("click", () => {
    exportProjectDXF();
    showToast("Exported AutoCAD DXF with scaled error ellipses.", "success");
  });

  // JSON Project File Import
  const jsonFileInput = document.getElementById("import-json-input");
  document.getElementById("btn-import-json").addEventListener("click", () => jsonFileInput.click());
  jsonFileInput.addEventListener("change", async () => {
    const file = jsonFileInput.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const projObj = parsed.project || parsed;
      store.importProjectObject(projObj);
      canvasWorkspace.fitToProject();
      showToast(`Imported project: ${projObj.meta?.title || file.name}`, "success");
    } catch (err) {
      showToast(`Import failed: ${err.message}`, "error");
    }
    jsonFileInput.value = "";
  });

  // Quick Canvas Top-Bar "+Start RO" & "+Close RO" Guided Picker Buttons
  document.querySelectorAll("[data-quick-ro]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kind = btn.dataset.quickRo; // 'start_ro' | 'close_ro'
      canvasWorkspace.draftObstacleVertices = [];
      store.updateUI({ activeTool: "pick_control_or_ro", roPickTarget: { kind }, pendingTieFromId: null });
      canvasWorkspace.updateCursorStyle();
      showToast(
        kind === "start_ro"
          ? "Tap any SMO station, existing mark, or map location to add a START RO."
          : "Tap any SMO station, existing mark, or map location to add a CLOSING RO.",
        "info"
      );
    });
  });

  document.getElementById("btn-cancel-ro-pick").addEventListener("click", () => {
    canvasWorkspace.cancelActiveDrafts();
  });

  // 7. Floating Canvas Interaction Mode Buttons
  document.querySelectorAll("[data-tool]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tool = btn.dataset.tool;
      canvasWorkspace.draftObstacleVertices = [];
      store.updateUI({ activeTool: tool, pendingTieFromId: null });
      canvasWorkspace.updateCursorStyle();
      if (tool === "draw_obstacle") {
        showToast("Click vertices to trace a building/obstacle polygon; double-click to finish.", "info");
      } else if (tool === "add_ro") {
        showToast("Select an occupied station, then click canvas or an SMO marker to attach an RO backsight.", "info");
      } else if (tool === "add_crosstie") {
        showToast("Click first station, then second station to add a braced cross-tie.", "info");
      } else if (tool === "disconnect_leg") {
        showToast("Disconnect Mode: Click/tap any link line (or click two connected stations) to sever the link while keeping stations.", "info");
      }
    });
  });

  // 8. Floating Canvas Layer Visibility Pills
  document.querySelectorAll("[data-layer-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.layerToggle;
      store.updateProject(
        (p) => {
          p.layers[key] = !p.layers[key];
        },
        { recordUndo: false, computeAdvisor: false, reason: "layer_toggle" }
      );
    });
  });

  // Subscribe to store updates & sync initial toolbar state immediately
  const syncToolbarFromState = (state) => {
    if (document.activeElement !== titleInput) {
      titleInput.value = state.project.meta?.title || "";
    }

    modeButtons.forEach((b) => {
      b.classList.toggle("active", b.dataset.sourceMode === state.project.controlSourceMode);
    });

    document.querySelectorAll("[data-tool]").forEach((b) => {
      b.classList.toggle("active", b.dataset.tool === state.ui.activeTool);
    });

    document.querySelectorAll("[data-quick-ro]").forEach((b) => {
      b.classList.toggle(
        "active",
        state.ui.activeTool === "pick_control_or_ro" && state.ui.roPickTarget?.kind === b.dataset.quickRo
      );
    });

    const cancelPickBtn = document.getElementById("btn-cancel-ro-pick");
    if (cancelPickBtn) {
      const pt = state.ui.roPickTarget;
      const isPicking = state.ui.activeTool === "pick_control_or_ro" && Boolean(pt);
      cancelPickBtn.classList.toggle("hidden", !isPicking);
      if (isPicking) {
        const desc =
          pt.kind === "start_stn"
            ? "START Station"
            : pt.kind === "close_stn"
            ? "CLOSING Station"
            : pt.kind === "start_ro"
            ? "START RO"
            : "CLOSING RO";
        cancelPickBtn.textContent = `🎯 Tap SMO or Map for ${desc} · ✕ Cancel`;
      }
    }

    document.querySelectorAll("[data-layer-toggle]").forEach((b) => {
      const k = b.dataset.layerToggle;
      b.classList.toggle("active", state.project.layers?.[k] !== false);
    });
    syncBearingDistBtn(state);

    // Show/hide touch helper pills on map (Options button when entity selected; Finish Polygon when sketching obstacle)
    const ctxBtn = document.getElementById("btn-map-context");
    if (ctxBtn) {
      ctxBtn.classList.toggle("hidden", !(state.ui.selectedStationId || state.ui.selectedLegId));
    }
    const cutSelBtn = document.getElementById("btn-disconnect-selected-leg");
    if (cutSelBtn) {
      cutSelBtn.classList.toggle("hidden", !state.ui.selectedLegId);
    }
    const finObsBtn = document.getElementById("btn-finish-obstacle");
    if (finObsBtn) {
      const nPts = canvasWorkspace.draftObstacleVertices?.length || 0;
      finObsBtn.classList.toggle("hidden", state.ui.activeTool !== "draw_obstacle");
      finObsBtn.textContent = `✓ Finish Obstacle (${nPts} pts)`;
    }

    // Connectivity & SMO Sync Status Pill
    const pill = document.getElementById("conn-status-pill");
    const c = state.connectivity;
    if (!c.online) {
      pill.className = "conn-pill offline";
      pill.textContent = `Offline · Cached SMO (${c.smoCount})`;
    } else if (c.smoSyncState === "syncing") {
      pill.className = "conn-pill syncing";
      pill.textContent = "Syncing SMO WFS…";
    } else if (c.smoSyncState === "live") {
      pill.className = "conn-pill online";
      pill.textContent = `Online · SMO Live (${c.smoCount})`;
    } else {
      pill.className = "conn-pill online";
      pill.textContent = `Online · SMO Ready (${c.smoCount})`;
    }
  };

  syncToolbarFromState(store.getState());
  store.subscribe(syncToolbarFromState);
}

function renderSearchResults(items, container, canvasWorkspace, showToast) {
  if (!items.length) {
    container.innerHTML = `<div class="search-empty">No matching Hong Kong location or SMO station.</div>`;
    container.classList.remove("hidden");
    return;
  }

  container.innerHTML = items
    .map(
      (it, idx) => `
    <div class="search-item" data-idx="${idx}">
      <div class="search-item-main">
        <span class="badge ${it.type === "smo" ? "badge-smo" : "badge-place"}">${it.type === "smo" ? "SMO" : it.type === "coord" ? "GRID" : "MAP"}</span>
        <div>
          <div class="search-title">${it.title}</div>
          <div class="search-sub">${it.subtitle}</div>
        </div>
      </div>
      ${it.type === "smo" ? `<button class="btn-xs btn-primary" data-adopt-idx="${idx}">Adopt</button>` : ""}
    </div>`
    )
    .join("");
  container.classList.remove("hidden");

  container.querySelectorAll(".search-item").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.dataset.adoptIdx !== undefined) return;
      const item = items[Number(row.dataset.idx)];
      canvasWorkspace.panTo(item.E, item.N, 1.5);
      if (item.smoRecord) {
        store.updateUI({ selectedSmoMarker: item.smoRecord });
      }
      container.classList.add("hidden");
    });
  });

  container.querySelectorAll("[data-adopt-idx]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const item = items[Number(btn.dataset.adoptIdx)];
      if (item?.smoRecord) {
        const id = store.adoptSmoStation(item.smoRecord, "fixed");
        store.updateUI({ selectedStationId: id });
        canvasWorkspace.panTo(item.E, item.N, 1.5);
        showToast(`Adopted SMO ${item.smoRecord.stnName} as Fixed Control.`, "success");
      }
      container.classList.add("hidden");
    });
  });
}
