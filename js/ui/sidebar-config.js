/**
 * Left Configuration Sidebar & Right Real-Time Analytics / Diagnostics Sidebar
 *
 * Left Sidebar:
 * - Background Layer (HK1980 Grid, LandsD Basemap, LandsD Imagery, OSM, 2-Point Calibrated Site Plan)
 * - SMO Geodetic Overlay Toggles & Offline Bulk SMO File Import
 * - Instrument & Stochastic Error Budget (Presets, sigma_dir, EDM a+b*ppm, Centering, Rounds)
 * - Topology & Tolerance Standard Controls (HK Cap. 473 CoP v5, Engineering, Custom, Ellipse Scale)
 *
 * Right Sidebar:
 * - Live KPI Cards, SMO Coordinate Diff Alert Banner
 * - Tab 1: Error Budget Breakdown, Standards Compliance Table, Warnings & Counterfactual "What-If" Advisor
 * - Tab 2: Snapshots (Design A vs. Design B Ghost Comparison & KPI Delta Table)
 * - Tab 3: Observation Reliability (Local Redundancy r_i, Minimal Detectable Blunder MDB, External Shift)
 */

import { store } from "../state/store.js";
import { INSTRUMENT_PRESETS } from "../state/schema.js";
import { STANDARD_PRESETS, formatTopologyName } from "../engine/standards.js";
import { resolveStartAndCloseSetup } from "../engine/lsa.js";
import { csdiService } from "../services/csdi-service.js";

export function initSidebars(canvasWorkspace, showToast) {
  initBackgroundAndSmoPanel(canvasWorkspace, showToast);
  initInstrumentPanel();
  initStartCloseRoPanel(canvasWorkspace, showToast);
  initTopologyAndStandardPanel();
  initRightAnalyticsPanel(canvasWorkspace, showToast);

  // Initial render + reactive subscription
  syncLeftControlsFromState(store.getState(), canvasWorkspace, showToast);
  renderRightAnalytics(store.getState(), canvasWorkspace, showToast);

  store.subscribe((state, reason) => {
    if (reason !== "station_drag") {
      syncLeftControlsFromState(state, canvasWorkspace, showToast);
    }
    renderRightAnalytics(state, canvasWorkspace, showToast);
  });
}

function initBackgroundAndSmoPanel(canvasWorkspace, showToast) {
  const bgModeEl = document.getElementById("bg-mode-select");
  const labelsChk = document.getElementById("bg-labels-chk");
  const labelLangEl = document.getElementById("bg-label-lang");
  const opacityEl = document.getElementById("bg-opacity-slider");

  const smoTrigChk = document.getElementById("smo-trig-chk");
  const smoTravChk = document.getElementById("smo-trav-chk");
  const smoLvlUsmChk = document.getElementById("smo-lvl-usm-chk");
  const smoBmChk = document.getElementById("smo-bm-chk");

  bgModeEl.addEventListener("change", () => {
    store.updateProject(
      (p) => {
        p.background.mode = bgModeEl.value;
      },
      { recordUndo: false, computeAdvisor: false }
    );
  });

  labelsChk.addEventListener("change", () => {
    store.updateProject(
      (p) => {
        p.background.showLabelsOverlay = labelsChk.checked;
      },
      { recordUndo: false, computeAdvisor: false }
    );
  });

  labelLangEl.addEventListener("change", () => {
    store.updateProject(
      (p) => {
        p.background.labelLang = labelLangEl.value;
      },
      { recordUndo: false, computeAdvisor: false }
    );
  });

  opacityEl.addEventListener("input", () => {
    store.updateProject(
      (p) => {
        p.background.tileOpacity = Number(opacityEl.value);
        if (p.background.siteImage) p.background.siteImage.opacity = Number(opacityEl.value);
      },
      { recordUndo: false, computeAdvisor: false }
    );
  });

  const onSmoLayerToggle = () => {
    store.updateProject(
      (p) => {
        p.background.showSmoTrig = smoTrigChk.checked;
        p.background.showSmoTraverse = smoTravChk.checked;
        p.background.showSmoLevelledUsm = smoLvlUsmChk.checked;
        p.background.showSmoBm = smoBmChk.checked;
      },
      { recordUndo: false, computeAdvisor: false }
    );
    canvasWorkspace.triggerViewportSync();
  };
  smoTrigChk.addEventListener("change", onSmoLayerToggle);
  smoTravChk.addEventListener("change", onSmoLayerToggle);
  smoLvlUsmChk.addEventListener("change", onSmoLayerToggle);
  smoBmChk.addEventListener("change", onSmoLayerToggle);

  // Offline Bulk SMO File Import
  const smoFileInput = document.getElementById("smo-offline-file");
  document.getElementById("btn-import-smo-file").addEventListener("click", () => smoFileInput.click());
  smoFileInput.addEventListener("change", async () => {
    const file = smoFileInput.files?.[0];
    if (!file) return;
    const layerGuess = file.name.toLowerCase().includes("trig")
      ? "smo_trig"
      : file.name.toLowerCase().includes("bm")
      ? "smo_bm"
      : "smo_traverse";
    const count = await csdiService.importOfflineSmoFile(file, layerGuess);
    showToast(`Imported ${count} SMO geodetic control stations into offline cache.`, count > 0 ? "success" : "warn");
    smoFileInput.value = "";
  });

  // Site Plan / CAD Raster Image Upload & 2-Point Helmert Calibration
  const siteImgInput = document.getElementById("site-image-file");
  document.getElementById("btn-upload-site-img").addEventListener("click", () => siteImgInput.click());
  siteImgInput.addEventListener("change", () => {
    const file = siteImgInput.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const bounds = canvasWorkspace.getWorldBounds();
        const cE = 0.5 * (bounds.minE + bounds.maxE);
        const cN = 0.5 * (bounds.minN + bounds.maxN);
        const spanE = (bounds.maxE - bounds.minE) * 0.65;
        store.updateProject((p) => {
          p.background.mode = "site_image";
          p.background.siteImage = {
            name: file.name,
            dataUrl: reader.result,
            width: img.width,
            height: img.height,
            opacity: Number(opacityEl.value || 0.75),
            calibration: {
              p1Px: { u: 0, v: img.height },
              p1World: { E: Number((cE - spanE * 0.5).toFixed(2)), N: Number((cN - (spanE * 0.5 * img.height) / img.width).toFixed(2)) },
              p2Px: { u: img.width, v: img.height },
              p2World: { E: Number((cE + spanE * 0.5).toFixed(2)), N: Number((cN - (spanE * 0.5 * img.height) / img.width).toFixed(2)) }
            }
          };
        });
        showToast("Site plan loaded! Use 2-Point Calibration below to scale & orient it to HK1980 Grid.", "success");
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
    siteImgInput.value = "";
  });

  // 2-Point Calibration interactive picker
  let calStep = 0;
  let tempP1Px = null;
  let tempP1World = null;

  document.getElementById("btn-calibrate-site-img").addEventListener("click", () => {
    const siteImg = store.getState().project.background?.siteImage;
    if (!siteImg?.dataUrl) {
      showToast("Upload a site plan image first before calibrating.", "warn");
      return;
    }
    calStep = 1;
    store.updateUI({ activeTool: "calibrate_image" });
    canvasWorkspace.updateCursorStyle();
    showToast("Calibration Step 1/2: Click known Point 1 on the site plan image.", "info");

    canvasWorkspace.onCalibrationClick = (worldClicked, imgPx) => {
      if (!imgPx) return;
      if (calStep === 1) {
        tempP1Px = imgPx;
        const eStr = prompt("Enter HK1980 Easting (m) for Point 1:", worldClicked.E.toFixed(3));
        if (eStr === null) return canvasWorkspace.cancelActiveDrafts();
        const nStr = prompt("Enter HK1980 Northing (m) for Point 1:", worldClicked.N.toFixed(3));
        if (nStr === null) return canvasWorkspace.cancelActiveDrafts();
        tempP1World = { E: Number(eStr), N: Number(nStr) };
        calStep = 2;
        showToast("Calibration Step 2/2: Now click known Point 2 on the site plan image.", "info");
      } else if (calStep === 2) {
        const p2Px = imgPx;
        const eStr = prompt("Enter HK1980 Easting (m) for Point 2:", worldClicked.E.toFixed(3));
        if (eStr === null) return canvasWorkspace.cancelActiveDrafts();
        const nStr = prompt("Enter HK1980 Northing (m) for Point 2:", worldClicked.N.toFixed(3));
        if (nStr === null) return canvasWorkspace.cancelActiveDrafts();
        const p2World = { E: Number(eStr), N: Number(nStr) };

        if (Number.isFinite(tempP1World.E) && Number.isFinite(p2World.E)) {
          store.updateProject((p) => {
            if (p.background.siteImage) {
              p.background.siteImage.calibration = {
                p1Px: tempP1Px,
                p1World: tempP1World,
                p2Px,
                p2World
              };
            }
          });
          showToast("2-Point Helmert site plan calibration applied!", "success");
        }
        calStep = 0;
        canvasWorkspace.cancelActiveDrafts();
      }
    };
  });

  document.getElementById("btn-clear-site-img").addEventListener("click", () => {
    store.updateProject((p) => {
      p.background.siteImage = null;
      if (p.background.mode === "site_image") p.background.mode = "grid";
    });
  });
}

function initInstrumentPanel() {
  const presetEl = document.getElementById("inst-preset-select");
  const sigmaDirEl = document.getElementById("inst-sigma-dir");
  const edmConstEl = document.getElementById("inst-edm-const");
  const edmPpmEl = document.getElementById("inst-edm-ppm");
  const centInstEl = document.getElementById("inst-cent-inst");
  const centTgtEl = document.getElementById("inst-cent-tgt");
  const forcedChk = document.getElementById("inst-forced-chk");
  const roundsEl = document.getElementById("inst-rounds");

  presetEl.addEventListener("change", () => {
    const preset = INSTRUMENT_PRESETS[presetEl.value];
    if (!preset) return;
    store.updateProject((p) => {
      p.instrument = { ...preset };
    });
  });

  const onParamEdit = () => {
    store.updateProject((p) => {
      p.instrument.id = "custom";
      p.instrument.name = "Custom Stochastic Model";
      p.instrument.sigmaDirArcsec = Math.max(0.1, Number(sigmaDirEl.value) || 3.0);
      p.instrument.edmConstMm = Math.max(0, Number(edmConstEl.value) || 1.0);
      p.instrument.edmPpm = Math.max(0, Number(edmPpmEl.value) || 1.5);
      p.instrument.centeringInstMm = Math.max(0, Number(centInstEl.value) || 0);
      p.instrument.centeringTgtMm = Math.max(0, Number(centTgtEl.value) || 0);
      p.instrument.forcedCentering = forcedChk.checked;
      p.instrument.rounds = Math.max(1, Math.round(Number(roundsEl.value) || 2));
    });
  };

  [sigmaDirEl, edmConstEl, edmPpmEl, centInstEl, centTgtEl, forcedChk, roundsEl].forEach((el) => {
    el.addEventListener("change", onParamEdit);
  });
}

/**
 * Dedicated Hong Kong Starting & Closing Known Station + Reference Object (RO) Setup Panel.
 * Makes assigning 2 ROs to START and 2 ROs (or 1 RO) to CLOSE effortless via dropdowns or 1-click Map Pick!
 */
function initStartCloseRoPanel(canvasWorkspace, showToast) {
  const startStnSel = document.getElementById("start-stn-select");
  const closeStnSel = document.getElementById("close-stn-select");
  const addStartRoSel = document.getElementById("add-start-ro-select");
  const addCloseRoSel = document.getElementById("add-close-ro-select");
  const closeRoPolicySel = document.getElementById("close-ro-policy-select");

  startStnSel.addEventListener("change", () => {
    if (startStnSel.value) {
      store.setControlStationRole(startStnSel.value, "start");
    }
  });

  closeStnSel.addEventListener("change", () => {
    const val = closeStnSel.value;
    if (val === "__same_loop__") {
      store.updateProject((p) => {
        p.intendedTopology = "closed_loop";
        for (const s of p.stations) {
          if (s.controlRole === "close") delete s.controlRole;
        }
      });
    } else if (val === "__none_open__") {
      store.updateProject((p) => {
        p.intendedTopology = "open";
        for (const s of p.stations) {
          if (s.controlRole === "close") delete s.controlRole;
        }
      });
    } else if (val) {
      store.updateProject((p) => {
        if (p.intendedTopology === "closed_loop" || p.intendedTopology === "open") {
          p.intendedTopology = "closed_link";
        }
      }, { recordUndo: false, computeAdvisor: false });
      store.setControlStationRole(val, "close");
    }
  });

  closeRoPolicySel.addEventListener("change", () => {
    store.updateProject((p) => {
      p.requireTwoCloseRos = closeRoPolicySel.value === "2_strict";
    });
  });

  addStartRoSel.addEventListener("change", () => {
    const roId = addStartRoSel.value;
    addStartRoSel.value = "";
    if (!roId) return;
    const sc = resolveStartAndCloseSetup(store.getState().project, store.getState().lsa?.topology?.chainPath);
    if (!sc.startStation) {
      showToast("Select a Starting Known Station first.", "warn");
      return;
    }
    store.linkRoToSetup(sc.startStation.id, roId, "start");
    showToast(`Assigned RO to START (${sc.startStation.name}).`, "success");
  });

  addCloseRoSel.addEventListener("change", () => {
    const roId = addCloseRoSel.value;
    addCloseRoSel.value = "";
    if (!roId) return;
    const sc = resolveStartAndCloseSetup(store.getState().project, store.getState().lsa?.topology?.chainPath);
    if (!sc.closeStation || sc.isSameStartClose) {
      showToast("Select a separate Closing Known Station first.", "warn");
      return;
    }
    store.linkRoToSetup(sc.closeStation.id, roId, "close");
    showToast(`Assigned RO to CLOSE (${sc.closeStation.name}).`, "success");
  });

  const startMapPick = (kind, msg) => {
    store.updateUI({ activeTool: "pick_control_or_ro", roPickTarget: { kind } });
    canvasWorkspace.updateCursorStyle();
    // On mobile/tablet, switch automatically to Map view so the user can tap the station right away!
    if (window.innerWidth <= 1024 && document.body.dataset.mobilePane !== "map") {
      document.body.dataset.mobilePane = "map";
      document.querySelectorAll("[data-mobile-pane]").forEach((b) =>
        b.classList.toggle("active", b.dataset.mobilePane === "map")
      );
      setTimeout(() => {
        canvasWorkspace.syncCanvasDimensions();
        canvasWorkspace.requestRender();
      }, 30);
    }
    showToast(msg, "info");
  };

  document.getElementById("btn-pick-start-stn").addEventListener("click", () => {
    startMapPick("start_stn", "Tap any SMO control mark or station on the map to set as START Known Station.");
  });
  document.getElementById("btn-pick-close-stn").addEventListener("click", () => {
    startMapPick("close_stn", "Tap any SMO control mark or station on the map to set as CLOSING Known Station.");
  });
  document.getElementById("btn-pick-start-ro").addEventListener("click", () => {
    startMapPick("start_ro", "Tap any SMO mark, existing station, or map point to add a START RO.");
  });
  document.getElementById("btn-pick-close-ro").addEventListener("click", () => {
    startMapPick("close_ro", "Tap any SMO mark, existing station, or map point to add a CLOSING RO.");
  });
}

function renderStartCloseRoWidget(state, canvasWorkspace) {
  const { project, lsa } = state;
  const sc = lsa?.startCloseInfo || resolveStartAndCloseSetup(project, lsa?.topology?.chainPath);
  const fixedStations = project.stations.filter((s) => s.role === "fixed");
  const candidateRos = project.stations.filter((s) => s.role === "ro" || s.role === "fixed");

  // 1. Populate Start Station dropdown
  const startSel = document.getElementById("start-stn-select");
  if (startSel && document.activeElement !== startSel) {
    startSel.innerHTML =
      fixedStations.length === 0
        ? `<option value="">— No Fixed Station —</option>`
        : fixedStations
            .map(
              (s) =>
                `<option value="${s.id}" ${sc.startStation?.id === s.id ? "selected" : ""}>${s.name}${
                  s.smoMeta?.stnNo ? ` (SMO #${s.smoMeta.stnNo})` : ""
                }</option>`
            )
            .join("");
  }

  // 2. Populate Close Station dropdown
  const closeSel = document.getElementById("close-stn-select");
  if (closeSel && document.activeElement !== closeSel) {
    const otherFixed = fixedStations.filter((s) => s.id !== sc.startStation?.id);
    const isOpen = project.intendedTopology === "open" && !sc.closeStation;
    const isLoop = sc.isSameStartClose || project.intendedTopology === "closed_loop";
    closeSel.innerHTML = [
      ...otherFixed.map(
        (s) =>
          `<option value="${s.id}" ${!isLoop && sc.closeStation?.id === s.id ? "selected" : ""}>${s.name}${
            s.smoMeta?.stnNo ? ` (SMO #${s.smoMeta.stnNo})` : ""
          }</option>`
      ),
      `<option value="__same_loop__" ${isLoop ? "selected" : ""}>Same as START (Closed Loop)</option>`,
      `<option value="__none_open__" ${isOpen ? "selected" : ""}>None (Open / Hanging)</option>`
    ].join("");
  }

  // 3. Start RO Status Badge & Chip List
  const nStart = sc.startRos.length;
  const startBadge = document.getElementById("start-ro-status-badge");
  if (startBadge) {
    startBadge.className = `badge ${nStart >= 2 ? "status-pass" : nStart === 1 ? "status-warn" : "status-fail"}`;
    startBadge.textContent = nStart >= 2 ? `✓ ${nStart} ROs` : nStart === 1 ? "⚠ 1/2 ROs" : "✖ 0 ROs";
  }

  const startListEl = document.getElementById("start-ros-list");
  if (startListEl) {
    startListEl.innerHTML =
      sc.startRos.length === 0
        ? `<div class="ro-empty">No Start ROs linked yet — pick 2 known stations.</div>`
        : sc.startRos
            .map(
              (item, idx) => `
          <div class="ro-slot-chip start-chip">
            <span><strong>START RO-${idx + 1}:</strong> ${item.roStation.name}</span>
            <div>
              <button type="button" class="btn-icon" data-pan-ro="${item.roStation.id}" title="View RO">⌖</button>
              <button type="button" class="btn-icon danger" data-unlink-ro="${item.leg.id}" title="Remove RO reference">✕</button>
            </div>
          </div>`
            )
            .join("");
  }

  // Populate Add Start RO dropdown (excluding already linked to Start & Start itself)
  const usedStartIds = new Set([sc.startStation?.id, ...sc.startRos.map((r) => r.roStation.id)]);
  const addStartSel = document.getElementById("add-start-ro-select");
  if (addStartSel && document.activeElement !== addStartSel) {
    const avail = candidateRos.filter((s) => !usedStartIds.has(s.id));
    addStartSel.innerHTML =
      `<option value="">+ Link Known Station as Start RO…</option>` +
      avail.map((s) => `<option value="${s.id}">${s.name}</option>`).join("");
  }

  // 4. Close RO Policy, Status Badge & Chip List
  const policySel = document.getElementById("close-ro-policy-select");
  if (policySel && document.activeElement !== policySel) {
    policySel.value = project.requireTwoCloseRos ? "2_strict" : "1_or_2";
  }

  const closeBox = document.getElementById("close-ros-section");
  const isDistinctClose = Boolean(sc.closeStation && !sc.isSameStartClose);
  if (closeBox) {
    closeBox.classList.toggle("hidden", !isDistinctClose);
  }

  if (isDistinctClose) {
    const nClose = sc.closeRos.length;
    const req2 = project.requireTwoCloseRos === true;
    const closeBadge = document.getElementById("close-ro-status-badge");
    if (closeBadge) {
      const ok = req2 ? nClose >= 2 : nClose >= 1;
      closeBadge.className = `badge ${ok ? "status-pass" : "status-warn"}`;
      closeBadge.textContent = ok ? `✓ ${nClose} RO${nClose > 1 ? "s" : ""}` : `⚠ ${nClose} RO`;
    }

    const closeListEl = document.getElementById("close-ros-list");
    if (closeListEl) {
      closeListEl.innerHTML =
        sc.closeRos.length === 0
          ? `<div class="ro-empty">No Closing RO linked — pick 1 or 2 known stations.</div>`
          : sc.closeRos
              .map(
                (item, idx) => `
            <div class="ro-slot-chip close-chip">
              <span><strong>CLOSE RO-${idx + 1}:</strong> ${item.roStation.name}</span>
              <div>
                <button type="button" class="btn-icon" data-pan-ro="${item.roStation.id}" title="View RO">⌖</button>
                <button type="button" class="btn-icon danger" data-unlink-ro="${item.leg.id}" title="Remove RO reference">✕</button>
              </div>
            </div>`
              )
              .join("");
    }

    const usedCloseIds = new Set([sc.closeStation?.id, ...sc.closeRos.map((r) => r.roStation.id)]);
    const addCloseSel = document.getElementById("add-close-ro-select");
    if (addCloseSel && document.activeElement !== addCloseSel) {
      // Notice: Start ROs (like a distant Trig beacon) ARE allowed in `avail` so the same Trig can be sighted from Close too!
      const availClose = candidateRos.filter((s) => !usedCloseIds.has(s.id));
      addCloseSel.innerHTML =
        `<option value="">+ Link Known Station as Close RO…</option>` +
        availClose.map((s) => `<option value="${s.id}">${s.name}</option>`).join("");
    }
  }

  // Wire pan & unlink buttons inside both lists
  document.querySelectorAll("[data-unlink-ro]").forEach((btn) => {
    btn.onclick = () => store.unlinkRoSightline(btn.dataset.unlinkRo);
  });
  document.querySelectorAll("[data-pan-ro]").forEach((btn) => {
    btn.onclick = () => {
      const stn = project.stations.find((s) => s.id === btn.dataset.panRo);
      if (stn && canvasWorkspace) {
        store.updateUI({ selectedStationId: stn.id });
        canvasWorkspace.panTo(stn.E, stn.N);
      }
    };
  });
}

function initTopologyAndStandardPanel() {
  const topoSelect = document.getElementById("intended-topology-select");
  const reqTwoStartChk = document.getElementById("req-two-start-ro-chk");
  const stdSelect = document.getElementById("standard-preset-select");
  const amaxInput = document.getElementById("std-amax-input");
  const relRatioInput = document.getElementById("std-rel-input");
  const minRInput = document.getElementById("std-minr-input");
  const shortLegInput = document.getElementById("std-shortleg-input");
  const confSelect = document.getElementById("confidence-level-select");
  const scaleSlider = document.getElementById("ellipse-scale-slider");

  topoSelect.addEventListener("change", () => {
    store.updateProject((p) => {
      p.intendedTopology = topoSelect.value;
    });
  });

  reqTwoStartChk.addEventListener("change", () => {
    store.updateProject((p) => {
      p.requireTwoStartRos = reqTwoStartChk.checked;
    });
  });

  stdSelect.addEventListener("change", () => {
    store.updateProject((p) => {
      p.standard.presetId = stdSelect.value;
      p.standard.overrides = {};
    });
  });

  const onThresholdOverride = () => {
    store.updateProject((p) => {
      p.standard.overrides = {
        ...(p.standard.overrides || {}),
        maxSemiMajorMm: Math.max(1, Number(amaxInput.value) || 15),
        minRelativeRatio: Math.max(500, Number(relRatioInput.value) || 7500),
        minRedundancy: Math.max(0, Math.min(0.95, Number(minRInput.value) || 0.2)),
        shortLegM: Math.max(2, Number(shortLegInput.value) || 20)
      };
    });
  };
  [amaxInput, relRatioInput, minRInput, shortLegInput].forEach((el) => {
    el.addEventListener("change", onThresholdOverride);
  });

  confSelect.addEventListener("change", () => {
    store.updateProject((p) => {
      p.confidenceLevel = confSelect.value;
    });
  });

  scaleSlider.addEventListener("input", () => {
    document.getElementById("ellipse-scale-val").textContent = `${scaleSlider.value}×`;
    store.updateProject(
      (p) => {
        p.ellipseScale = Number(scaleSlider.value);
      },
      { recordUndo: false, computeAdvisor: false, reason: "ellipse_scale" }
    );
  });
}

function syncLeftControlsFromState(state, canvasWorkspace) {
  const { project } = state;
  const bg = project.background || {};
  const inst = project.instrument || {};
  const stdCfg = {
    ...(STANDARD_PRESETS[project.standard?.presetId] || STANDARD_PRESETS.hk_cap473_v5),
    ...(project.standard?.overrides || {})
  };

  setValIfIdle("bg-mode-select", bg.mode || "grid");
  document.getElementById("bg-labels-chk").checked = bg.showLabelsOverlay !== false;
  setValIfIdle("bg-label-lang", bg.labelLang || "en");
  setValIfIdle("bg-opacity-slider", bg.tileOpacity ?? 0.82);

  document.getElementById("smo-trig-chk").checked = bg.showSmoTrig !== false;
  document.getElementById("smo-trav-chk").checked = bg.showSmoTraverse !== false;
  document.getElementById("smo-lvl-usm-chk").checked = bg.showSmoLevelledUsm !== false;
  document.getElementById("smo-bm-chk").checked = bg.showSmoBm !== false;

  const siteBox = document.getElementById("site-img-controls");
  siteBox.classList.toggle("hidden", !(bg.mode === "site_image" || bg.siteImage?.dataUrl));

  setValIfIdle("inst-preset-select", INSTRUMENT_PRESETS[inst.id] ? inst.id : "custom");
  setValIfIdle("inst-sigma-dir", inst.sigmaDirArcsec ?? 3.0);
  setValIfIdle("inst-edm-const", inst.edmConstMm ?? 1.0);
  setValIfIdle("inst-edm-ppm", inst.edmPpm ?? 1.5);
  setValIfIdle("inst-cent-inst", inst.centeringInstMm ?? 1.5);
  setValIfIdle("inst-cent-tgt", inst.centeringTgtMm ?? 1.5);
  document.getElementById("inst-forced-chk").checked = Boolean(inst.forcedCentering);
  setValIfIdle("inst-rounds", inst.rounds ?? 2);

  const derivedAngle = ((inst.sigmaDirArcsec ?? 3.0) * Math.SQRT2) / Math.sqrt(inst.rounds ?? 2);
  document.getElementById("derived-angle-hint").textContent = `Net angle σ_θ (${inst.rounds || 2} sets): ${derivedAngle.toFixed(2)}" (excl. centering)`;

  setValIfIdle("intended-topology-select", project.intendedTopology || "closed_link");
  document.getElementById("req-two-start-ro-chk").checked = project.requireTwoStartRos !== false;
  renderStartCloseRoWidget(state, canvasWorkspace);
  setValIfIdle("standard-preset-select", project.standard?.presetId || "hk_cap473_v5");
  setValIfIdle("std-amax-input", stdCfg.maxSemiMajorMm);
  setValIfIdle("std-rel-input", stdCfg.minRelativeRatio);
  setValIfIdle("std-minr-input", stdCfg.minRedundancy);
  setValIfIdle("std-shortleg-input", stdCfg.shortLegM);
  setValIfIdle("confidence-level-select", project.confidenceLevel || "95");
  setValIfIdle("ellipse-scale-slider", project.ellipseScale ?? 1500);
  document.getElementById("ellipse-scale-val").textContent = `${project.ellipseScale ?? 1500}×`;
}

function setValIfIdle(id, val) {
  const el = document.getElementById(id);
  if (el && document.activeElement !== el) {
    el.value = String(val);
  }
}

// --- Right Analytics Panel ---

function initRightAnalyticsPanel(canvasWorkspace, showToast) {
  document.querySelectorAll("[data-right-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      store.updateUI({ activeRightTab: btn.dataset.rightTab });
    });
  });

  // Snapshot save action
  document.getElementById("btn-save-snapshot").addEventListener("click", () => {
    const input = document.getElementById("snapshot-name-input");
    const snap = store.saveSnapshot(input.value);
    input.value = "";
    showToast(`Saved "${snap.name}" and enabled ghost ellipse overlay on canvas.`, "success");
  });
}

function renderRightAnalytics(state, canvasWorkspace, showToast) {
  const { lsa, evaluation, advice, ui, snapshots, activeGhostSnapshotId, smoCoordinateUpdates } = state;

  // Sync tab headers & bodies
  document.querySelectorAll("[data-right-tab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.rightTab === ui.activeRightTab);
  });
  document.getElementById("rtab-diagnostics").classList.toggle("hidden", ui.activeRightTab !== "diagnostics");
  document.getElementById("rtab-snapshots").classList.toggle("hidden", ui.activeRightTab !== "snapshots");
  document.getElementById("rtab-observations").classList.toggle("hidden", ui.activeRightTab !== "observations");

  // 1. Live SMO Coordinate Diff Banner (non-destructive protection)
  const diffContainer = document.getElementById("smo-diff-banner");
  if (smoCoordinateUpdates && smoCoordinateUpdates.length > 0) {
    diffContainer.classList.remove("hidden");
    diffContainer.innerHTML = smoCoordinateUpdates
      .map(
        (u) => `
      <div class="smo-diff-card">
        <div class="smo-diff-title">⚡ Live SMO Update for ${u.stationName} (#${u.stnNo})</div>
        <div class="smo-diff-sub">ΔE = ${u.dEMm >= 0 ? "+" : ""}${u.dEMm.toFixed(1)} mm, ΔN = ${u.dNMm >= 0 ? "+" : ""}${u.dNMm.toFixed(1)} mm</div>
        <button class="btn-xs btn-primary" data-apply-smo="${u.stationId}">Update Official Coords</button>
      </div>`
      )
      .join("");
    diffContainer.querySelectorAll("[data-apply-smo]").forEach((btn) => {
      btn.onclick = () => {
        store.applySmoCoordinateUpdate(btn.dataset.applySmo);
        showToast("Updated station to latest live SMO coordinates.", "success");
      };
    });
  } else {
    diffContainer.classList.add("hidden");
  }

  // 2. Top KPI Cards
  const overall = evaluation?.overall || "fail";
  const badgeEl = document.getElementById("kpi-overall-badge");
  badgeEl.className = `kpi-badge status-${overall}`;
  badgeEl.textContent = overall === "pass" ? "PASS" : overall === "warn" ? "WARN" : "FAIL";

  document.getElementById("kpi-detected-topo").textContent = formatTopologyName(lsa?.topology?.detectedType);

  if (lsa?.ok && lsa.summary) {
    document.getElementById("kpi-amax").textContent = `${lsa.summary.maxSemiMajorMm.toFixed(2)} mm`;
    document.getElementById("kpi-amax-sub").textContent = `at ${lsa.summary.worstStationName} (${lsa.summary.confidenceLevel === "1sigma" ? "1σ" : "95%"})`;
    document.getElementById("kpi-rmin").textContent = lsa.summary.minRedundancy.toFixed(2);
    document.getElementById("kpi-rmin-sub").textContent = `DOF = ${lsa.summary.dof} (${lsa.summary.nObs} obs)`;
    document.getElementById("kpi-length").textContent = `${lsa.summary.totalTraverseLengthM.toFixed(1)} m`;
    document.getElementById("kpi-length-sub").textContent = lsa.summary.worstRelativeRatio
      ? `Min Rel 1:${lsa.summary.worstRelativeRatio.toLocaleString()}`
      : "—";
  } else {
    document.getElementById("kpi-amax").textContent = "—";
    document.getElementById("kpi-amax-sub").textContent = "Unsolved";
    document.getElementById("kpi-rmin").textContent = "—";
    document.getElementById("kpi-rmin-sub").textContent = lsa?.status || "—";
    document.getElementById("kpi-length").textContent = "—";
    document.getElementById("kpi-length-sub").textContent = "—";
  }

  // 3. Tab 1: Error Budget, Compliance Checklist, Warnings, and "What-If" Advisor
  if (ui.activeRightTab === "diagnostics") {
    renderErrorBudget(lsa);
    renderChecksAndWarnings(evaluation);
    renderAdvisor(advice, showToast);
  } else if (ui.activeRightTab === "snapshots") {
    renderSnapshotsComparison(snapshots, activeGhostSnapshotId, lsa, evaluation);
  } else if (ui.activeRightTab === "observations") {
    renderObservationsReliability(lsa);
  }
}

function renderErrorBudget(lsa) {
  const wrap = document.getElementById("error-budget-box");
  if (!lsa?.ok || !lsa.summary) {
    wrap.innerHTML = `<div class="muted-note">${lsa?.message || "Complete network constraints to inspect error budget."}</div>`;
    return;
  }
  const b = lsa.errorBudget;
  let driverText = "Balanced angular and EDM uncertainty.";
  if (b.centeringPct >= 42) {
    driverText = "Centering error dominates — switch critical short legs to Forced Centering.";
  } else if (b.angularPct >= 45) {
    driverText = "Angular pointing/reading dominates — add observation rounds or use a higher-grade TS.";
  } else if (b.edmPct >= 45) {
    driverText = "EDM distance noise dominates — improve bend geometry or add reciprocal EDM ties.";
  } else if (b.controlPct >= 40) {
    driverText = "Control station prior uncertainty dominates relative station ellipses.";
  }

  wrap.innerHTML = `
    <div class="budget-bar">
      <div class="b-seg b-ang" style="width:${b.angularPct.toFixed(1)}%" title="Angular Pointing: ${b.angularPct.toFixed(1)}%"></div>
      <div class="b-seg b-cent" style="width:${b.centeringPct.toFixed(1)}%" title="Centering: ${b.centeringPct.toFixed(1)}%"></div>
      <div class="b-seg b-edm" style="width:${b.edmPct.toFixed(1)}%" title="EDM Distance: ${b.edmPct.toFixed(1)}%"></div>
      <div class="b-seg b-ctrl" style="width:${b.controlPct.toFixed(1)}%" title="Control Datum: ${b.controlPct.toFixed(1)}%"></div>
    </div>
    <div class="budget-legend">
      <span><i class="dot b-ang"></i>Angle ${b.angularPct.toFixed(0)}%</span>
      <span><i class="dot b-cent"></i>Centering ${b.centeringPct.toFixed(0)}%</span>
      <span><i class="dot b-edm"></i>EDM ${b.edmPct.toFixed(0)}%</span>
      ${b.controlPct > 0.5 ? `<span><i class="dot b-ctrl"></i>Ctrl ${b.controlPct.toFixed(0)}%</span>` : ""}
    </div>
    <div class="budget-insight">${driverText}</div>
  `;
}

function renderChecksAndWarnings(evaluation) {
  const checksEl = document.getElementById("compliance-checks-list");
  checksEl.innerHTML = (evaluation?.checks || [])
    .map(
      (c) => `
    <div class="check-row">
      <span class="st-dot st-${c.status}"></span>
      <div class="check-info">
        <div class="check-lbl">${c.label}</div>
        <div class="check-vals">Target: ${c.expected} · <strong>${c.actual}</strong></div>
      </div>
    </div>`
    )
    .join("");

  const warnEl = document.getElementById("diagnostics-warnings-list");
  const warnings = evaluation?.warnings || [];
  if (!warnings.length) {
    warnEl.innerHTML = `<div class="pass-banner">✓ No geometric, short-leg, deflection, or sightline warnings.</div>`;
  } else {
    warnEl.innerHTML = warnings
      .map(
        (w) => `
      <div class="warn-item sev-${w.severity}">
        <strong>${w.severity === "fail" ? "✖" : "⚠"}</strong>
        <span>${w.text}</span>
      </div>`
      )
      .join("");
  }
}

function renderAdvisor(advice, showToast) {
  const el = document.getElementById("whatif-advisor-list");
  if (!advice || advice.length === 0) {
    el.innerHTML = `<div class="muted-note">Add stations and close the traverse to generate automated optimization counterfactuals.</div>`;
    return;
  }

  el.innerHTML = advice
    .map(
      (item, idx) => `
    <div class="advice-card">
      <div class="advice-head">
        <strong>${item.title}</strong>
        <button class="btn-xs btn-primary" data-apply-advice="${idx}">Apply</button>
      </div>
      <p>${item.detail}</p>
    </div>`
    )
    .join("");

  el.querySelectorAll("[data-apply-advice]").forEach((btn) => {
    btn.onclick = () => {
      const item = advice[Number(btn.dataset.applyAdvice)];
      if (!item) return;
      if (item.id === "forced_all") {
        store.updateProject((p) => {
          p.instrument.forcedCentering = true;
        });
        showToast("Enabled global Forced Centering (0.2 mm).", "success");
      } else if (item.id === "forced_short") {
        const structural = Array.from(store.getState().lsa.legResults.values()).filter((l) => l.isStructural);
        structural.sort((a, b) => a.distance - b.distance);
        const sl = structural[0];
        if (sl) {
          store.updateProject((p) => {
            for (const s of p.stations) {
              if (s.id === sl.fromId || s.id === sl.toId) {
                s.overrides = { ...(s.overrides || {}), forcedCentering: true };
              }
            }
          });
          showToast(`Enabled Forced Centering on ${sl.fromName} & ${sl.toName}.`, "success");
        }
      } else if (item.id === "double_rounds") {
        store.updateProject((p) => {
          p.instrument.rounds = (p.instrument.rounds || 2) * 2;
        });
        showToast(`Increased observation rounds to ${store.getState().project.instrument.rounds}.`, "success");
      } else if (item.actionCrossTie) {
        store.updateProject((p) => {
          p.legs.push({
            id: `L_TIE_${Date.now().toString(36)}`,
            from: item.actionCrossTie.from,
            to: item.actionCrossTie.to,
            type: "crosstie",
            edmMode: "reciprocal",
            enabled: true
          });
        });
        showToast("Added recommended braced cross-tie.", "success");
      }
    };
  });
}

function renderSnapshotsComparison(snapshots, activeGhostId, lsa, evaluation) {
  const listEl = document.getElementById("snapshots-list");
  const deltaEl = document.getElementById("snapshot-delta-box");

  if (!snapshots.length) {
    listEl.innerHTML = `<div class="muted-note">Save "Design A" before modifying legs, adding cross-ties, or changing centering to compare ellipses side-by-side.</div>`;
    deltaEl.innerHTML = "";
    return;
  }

  listEl.innerHTML = snapshots
    .map(
      (sn) => `
    <div class="snap-card ${sn.id === activeGhostId ? "active" : ""}">
      <div class="snap-row">
        <div>
          <strong>${sn.name}</strong>
          <span class="badge status-${sn.kpis.overall}">${sn.kpis.overall.toUpperCase()}</span>
        </div>
        <div class="snap-btns">
          <button class="btn-xs" data-ghost="${sn.id}">${sn.id === activeGhostId ? "Ghost On" : "Compare"}</button>
          <button class="btn-xs" data-restore="${sn.id}">Restore</button>
          <button class="btn-xs danger" data-del-snap="${sn.id}">✕</button>
        </div>
      </div>
      <div class="snap-meta">
        a_max: ${sn.kpis.maxSemiMajorMm !== null ? sn.kpis.maxSemiMajorMm.toFixed(2) + " mm" : "—"} · r_min: ${sn.kpis.minRedundancy.toFixed(2)} · ${sn.kpis.rounds} sets${sn.kpis.forcedCentering ? " (FC)" : ""}
      </div>
    </div>`
    )
    .join("");

  listEl.querySelectorAll("[data-ghost]").forEach((b) => {
    b.onclick = () => store.setActiveGhostSnapshot(b.dataset.ghost === activeGhostId ? null : b.dataset.ghost);
  });
  listEl.querySelectorAll("[data-restore]").forEach((b) => {
    b.onclick = () => store.restoreSnapshot(b.dataset.restore);
  });
  listEl.querySelectorAll("[data-del-snap]").forEach((b) => {
    b.onclick = () => store.deleteSnapshot(b.dataset.delSnap);
  });

  const activeSnap = snapshots.find((s) => s.id === activeGhostId);
  if (activeSnap && lsa?.ok && lsa.summary) {
    const da = lsa.summary.maxSemiMajorMm - (activeSnap.kpis.maxSemiMajorMm ?? 0);
    const dr = lsa.summary.minRedundancy - (activeSnap.kpis.minRedundancy ?? 0);
    deltaEl.innerHTML = `
      <div class="delta-title">KPI Delta: Current vs. ${activeSnap.name} (Purple Dashed Ghost)</div>
      <table class="mini-table">
        <thead><tr><th>Metric</th><th>${activeSnap.name}</th><th>Current</th><th>Delta</th></tr></thead>
        <tbody>
          <tr>
            <td>Max Ellipse a_max</td>
            <td>${(activeSnap.kpis.maxSemiMajorMm ?? 0).toFixed(2)} mm</td>
            <td>${lsa.summary.maxSemiMajorMm.toFixed(2)} mm</td>
            <td class="${da <= 0 ? "good" : "bad"}">${da >= 0 ? "+" : ""}${da.toFixed(2)} mm</td>
          </tr>
          <tr>
            <td>Min Redundancy r_min</td>
            <td>${activeSnap.kpis.minRedundancy.toFixed(2)}</td>
            <td>${lsa.summary.minRedundancy.toFixed(2)}</td>
            <td class="${dr >= 0 ? "good" : "bad"}">${dr >= 0 ? "+" : ""}${dr.toFixed(2)}</td>
          </tr>
          <tr>
            <td>Total Length</td>
            <td>${activeSnap.kpis.totalLengthM.toFixed(1)} m</td>
            <td>${lsa.summary.totalTraverseLengthM.toFixed(1)} m</td>
            <td>${(lsa.summary.totalTraverseLengthM - activeSnap.kpis.totalLengthM).toFixed(1)} m</td>
          </tr>
          <tr>
            <td>Compliance</td>
            <td>${activeSnap.kpis.overall.toUpperCase()}</td>
            <td>${(evaluation?.overall || "fail").toUpperCase()}</td>
            <td>—</td>
          </tr>
        </tbody>
      </table>
    `;
  } else {
    deltaEl.innerHTML = "";
  }
}

function renderObservationsReliability(lsa) {
  const wrap = document.getElementById("obs-reliability-list");
  if (!lsa?.ok || !lsa.observations?.length) {
    wrap.innerHTML = `<div class="muted-note">No solved observations to analyze.</div>`;
    return;
  }

  const fieldObs = lsa.observations.filter((o) => o.type === "direction" || o.type === "distance");
  wrap.innerHTML = `
    <table class="mini-table">
      <thead>
        <tr>
          <th>Observation</th>
          <th>σ_0</th>
          <th>r_i</th>
          <th>MDB</th>
          <th>Ext. Shift</th>
        </tr>
      </thead>
      <tbody>
        ${fieldObs
          .map((o) => {
            const sigDisp =
              o.unit === "arcsec"
                ? `${((o.sigmaTotal * 180 * 3600) / Math.PI).toFixed(1)}"`
                : `${(o.sigmaTotal * 1000).toFixed(1)}mm`;
            const mdbStr = Number.isFinite(o.mdbDisplay)
              ? `${o.mdbDisplay.toFixed(1)}${o.unit === "arcsec" ? '"' : "mm"}`
              : "∞";
            const extStr = Number.isFinite(o.extRelMm) ? `${o.extRelMm.toFixed(1)}mm` : "∞";
            const rCls = o.redundancy < 0.08 ? "bad" : o.redundancy < 0.22 ? "warn-txt" : "good";
            return `
            <tr>
              <td>${o.label}</td>
              <td class="mono">${sigDisp}</td>
              <td class="mono ${rCls}">${o.redundancy.toFixed(2)}</td>
              <td class="mono">${mdbStr}</td>
              <td class="mono">${extStr}</td>
            </tr>`;
          })
          .join("")}
      </tbody>
    </table>
  `;
}
