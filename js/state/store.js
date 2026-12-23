/**
 * Reactive Application State Store with Undo/Redo History,
 * Design A / Design B Snapshots, Auto-Recomputed LSA + Standards + Advisor,
 * and LocalStorage Persistence.
 */

import { createTemplateProject, SEED_SMO_STATIONS } from "./schema.js";
import { runPreAnalysisLSA } from "../engine/lsa.js";
import { evaluateStandards } from "../engine/standards.js";
import { generateWhatIfAdvice } from "../engine/advisor.js";

const STORAGE_KEY = "hk_traverse_preanalysis_project_v6";
const SNAPSHOTS_KEY = "hk_traverse_preanalysis_snapshots_v2";
const MAX_HISTORY = 60;

class Store {
  constructor() {
    this.listeners = new Set();
    this.undoStack = [];
    this.redoStack = [];
    this.isDraggingTransaction = false;
    this.preDragSnapshot = null;

    // Load persisted project or default template
    let initialProject = null;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) initialProject = JSON.parse(saved);
    } catch (_) {
      initialProject = null;
    }
    if (!initialProject || !Array.isArray(initialProject.stations)) {
      initialProject = createTemplateProject("hk_smo_link");
    }

    let initialSnapshots = [];
    try {
      const savedSnaps = localStorage.getItem(SNAPSHOTS_KEY);
      if (savedSnaps) initialSnapshots = JSON.parse(savedSnaps);
    } catch (_) {
      initialSnapshots = [];
    }

    this.state = {
      project: initialProject,
      // Derived real-time analysis
      lsa: null,
      evaluation: null,
      advice: [],
      // UI interaction state (non-undoable)
      ui: {
        activeTool: "select", // 'select' | 'add_chain' | 'add_crosstie' | 'add_ro' | 'draw_obstacle' | 'measure' | 'calibrate_image' | 'pick_control_or_ro'
        roPickTarget: null, // { kind: 'start_stn' | 'close_stn' | 'start_ro' | 'close_ro', anchorId?: string }
        selectedStationId: null,
        selectedLegId: null,
        pendingTieFromId: null,
        pairEllipseIds: null, // [idA, idB]
        selectedSmoMarker: null,
        activeRightTab: "diagnostics", // 'diagnostics' | 'snapshots' | 'observations'
        bottomTableOpen: true,
        bottomTableTab: "stations" // 'stations' | 'legs' | 'smo_catalog'
      },
      // Live SMO stations catalog (keyed by smoKey)
      smoCatalog: new Map(SEED_SMO_STATIONS.map((s) => [s.smoKey, s])),
      smoCoordinateUpdates: [], // [{ stationId, stationName, stnNo, oldE, oldN, newE, newN, dEMm, dNMm }]
      // Snapshots for Design A vs Design B comparison
      snapshots: initialSnapshots,
      activeGhostSnapshotId: initialSnapshots[0]?.id || null,
      // Connectivity status summary
      connectivity: {
        online: typeof navigator !== "undefined" ? navigator.onLine : true,
        smoSyncState: "idle", // 'idle' | 'syncing' | 'live' | 'cached' | 'error'
        lastSmoSyncAt: null,
        smoCount: SEED_SMO_STATIONS.length,
        tileSourceActive: "grid"
      }
    };

    this.recomputeAnalysis(true);
  }

  getState() {
    return this.state;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify(reason = "update") {
    for (const fn of this.listeners) {
      try {
        fn(this.state, reason);
      } catch (err) {
        console.error("Store subscriber error:", err);
      }
    }
  }

  cloneProject(proj = this.state.project) {
    return JSON.parse(JSON.stringify(proj));
  }

  pushUndoSnapshot() {
    this.undoStack.push(this.cloneProject());
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack = [];
  }

  /**
   * Begins a continuous drag operation so intermediate mousemove frames
   * recompute LSA at 60fps without polluting the undo stack.
   */
  beginDragTransaction() {
    if (!this.isDraggingTransaction) {
      this.isDraggingTransaction = true;
      this.preDragSnapshot = this.cloneProject();
    }
  }

  endDragTransaction(didMove = true) {
    if (this.isDraggingTransaction) {
      if (didMove && this.preDragSnapshot) {
        this.undoStack.push(this.preDragSnapshot);
        if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
        this.redoStack = [];
      }
      this.isDraggingTransaction = false;
      this.preDragSnapshot = null;
      this.recomputeAnalysis(true);
      this.persistProject();
      this.notify("drag_end");
    }
  }

  /**
   * Mutates `state.project` cleanly, records undo history (unless transient), and runs LSA.
   */
  updateProject(mutatorFn, { recordUndo = true, computeAdvisor = true, reason = "project_update" } = {}) {
    if (recordUndo && !this.isDraggingTransaction) {
      this.pushUndoSnapshot();
    }
    mutatorFn(this.state.project);
    this.recomputeAnalysis(computeAdvisor && !this.isDraggingTransaction);
    if (!this.isDraggingTransaction) {
      this.persistProject();
    }
    this.notify(reason);
  }

  updateUI(partialUi, reason = "ui_update") {
    this.state.ui = { ...this.state.ui, ...partialUi };
    this.notify(reason);
  }

  updateConnectivity(partialConn) {
    this.state.connectivity = { ...this.state.connectivity, ...partialConn };
    this.notify("connectivity");
  }

  recomputeAnalysis(includeAdvisor = true) {
    const lsa = runPreAnalysisLSA(this.state.project);
    const evaluation = evaluateStandards(this.state.project, lsa);
    this.state.lsa = lsa;
    this.state.evaluation = evaluation;
    if (includeAdvisor) {
      this.state.advice = lsa.ok ? generateWhatIfAdvice(this.state.project, lsa) : [];
    }
  }

  undo() {
    if (this.undoStack.length === 0) return false;
    this.redoStack.push(this.cloneProject());
    this.state.project = this.undoStack.pop();
    this.recomputeAnalysis(true);
    this.persistProject();
    this.notify("undo");
    return true;
  }

  redo() {
    if (this.redoStack.length === 0) return false;
    this.undoStack.push(this.cloneProject());
    this.state.project = this.redoStack.pop();
    this.recomputeAnalysis(true);
    this.persistProject();
    this.notify("redo");
    return true;
  }

  loadTemplate(templateId) {
    this.pushUndoSnapshot();
    this.state.project = createTemplateProject(templateId);
    this.state.ui.selectedStationId = null;
    this.state.ui.selectedLegId = null;
    this.state.smoCoordinateUpdates = [];
    this.recomputeAnalysis(true);
    this.persistProject();
    this.notify("template_loaded");
  }

  importProjectObject(projObj) {
    if (!projObj || !Array.isArray(projObj.stations) || !Array.isArray(projObj.legs)) {
      throw new Error("Invalid project JSON: missing stations or legs arrays.");
    }
    this.pushUndoSnapshot();
    const fallback = createTemplateProject("blank");
    this.state.project = {
      ...fallback,
      ...projObj,
      instrument: { ...fallback.instrument, ...(projObj.instrument || {}) },
      standard: { ...fallback.standard, ...(projObj.standard || {}) },
      background: { ...fallback.background, ...(projObj.background || {}) },
      layers: { ...fallback.layers, ...(projObj.layers || {}) }
    };
    this.recomputeAnalysis(true);
    this.persistProject();
    this.notify("project_imported");
  }

  // --- SMO Geodetic Catalog & Coordinate Diff Protection ---

  mergeSmoStations(newStations, sourceLabel = "live") {
    let addedOrUpdated = 0;
    for (const stn of newStations) {
      if (!stn.smoKey || !Number.isFinite(stn.E) || !Number.isFinite(stn.N)) continue;
      this.state.smoCatalog.set(stn.smoKey, {
        ...this.state.smoCatalog.get(stn.smoKey),
        ...stn,
        isSeed: false,
        syncedAt: new Date().toISOString()
      });
      addedOrUpdated++;
    }

    // Check if any adopted SMO station in the current project has an updated coordinate on SMO server
    const updates = [];
    for (const projStn of this.state.project.stations) {
      if (!projStn.smoMeta?.stnNo || !projStn.source?.startsWith("smo_")) continue;
      const prefix =
        projStn.source === "smo_trig"
          ? "trig"
          : projStn.source === "smo_levelled_usm"
          ? "lvl_usm"
          : projStn.source === "smo_bm"
          ? "bm"
          : "traverse";
      const key = `${prefix}:${projStn.smoMeta.stnNo}`;
      const liveRec = this.state.smoCatalog.get(key);
      if (liveRec) {
        const dEMm = (liveRec.E - projStn.E) * 1000.0;
        const dNMm = (liveRec.N - projStn.N) * 1000.0;
        if (Math.hypot(dEMm, dNMm) >= 1.5) {
          updates.push({
            stationId: projStn.id,
            stationName: projStn.name,
            stnNo: projStn.smoMeta.stnNo,
            oldE: projStn.E,
            oldN: projStn.N,
            newE: liveRec.E,
            newN: liveRec.N,
            dEMm,
            dNMm,
            liveRec
          });
        }
      }
    }

    this.state.smoCoordinateUpdates = updates;
    this.state.connectivity.smoCount = this.state.smoCatalog.size;
    if (sourceLabel === "live") {
      this.state.connectivity.smoSyncState = "live";
      this.state.connectivity.lastSmoSyncAt = new Date().toISOString();
    }
    this.notify("smo_catalog_updated");
    return addedOrUpdated;
  }

  applySmoCoordinateUpdate(stationId) {
    const upd = this.state.smoCoordinateUpdates.find((u) => u.stationId === stationId);
    if (!upd) return;
    this.updateProject(
      (proj) => {
        const stn = proj.stations.find((s) => s.id === stationId);
        if (stn) {
          stn.E = upd.newE;
          stn.N = upd.newN;
          stn.smoMeta = {
            ...stn.smoMeta,
            monuType: upd.liveRec.monuType || stn.smoMeta.monuType,
            locality: upd.liveRec.locality || stn.smoMeta.locality,
            hkpd: upd.liveRec.hkpd ?? stn.smoMeta.hkpd,
            syncedAt: new Date().toISOString()
          };
        }
      },
      { reason: "smo_coord_applied" }
    );
    this.state.smoCoordinateUpdates = this.state.smoCoordinateUpdates.filter((u) => u.stationId !== stationId);
    this.notify("smo_coord_applied");
  }

  setControlStationRole(stationId, controlRole) {
    this.updateProject((proj) => {
      for (const s of proj.stations) {
        if (controlRole === "start" && s.controlRole === "start" && s.id !== stationId) {
          delete s.controlRole;
        }
        if (controlRole === "close" && s.controlRole === "close" && s.id !== stationId) {
          delete s.controlRole;
        }
      }
      const target = proj.stations.find((s) => s.id === stationId);
      if (target) {
        target.role = "fixed";
        if (controlRole === "start" || controlRole === "close") {
          target.controlRole = controlRole;
        } else {
          delete target.controlRole;
        }
      }
    }, { reason: "control_role_changed" });
  }

  linkRoToSetup(anchorStationId, roStationId, roGroup = "start") {
    if (!anchorStationId || !roStationId || anchorStationId === roStationId) return null;
    let legId = null;
    this.updateProject((proj) => {
      const existing = proj.legs.find(
        (l) =>
          (l.from === anchorStationId && l.to === roStationId) ||
          (l.from === roStationId && l.to === anchorStationId)
      );
      if (existing) {
        existing.enabled = true;
        existing.roGroup = roGroup;
        legId = existing.id;
      } else {
        legId = `L_RO_${roGroup}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 4)}`;
        proj.legs.push({
          id: legId,
          from: anchorStationId,
          to: roStationId,
          type: "ro_sight",
          roGroup,
          edmMode: "none",
          enabled: true
        });
      }
    }, { reason: "ro_linked" });
    return legId;
  }

  unlinkRoSightline(legId) {
    this.updateProject((proj) => {
      proj.legs = proj.legs.filter((l) => l.id !== legId);
    }, { reason: "ro_unlinked" });
  }

  /**
   * Adopts an SMO catalog station into the active traverse project as Fixed Control (Start / Close / General),
   * Weighted Control, or Reference Object (RO) explicitly referenced to `connectToStationId` (`roGroup`: 'start' | 'close').
   */
  adoptSmoStation(
    smoRecord,
    adoptRole = "fixed",
    { weighted = false, connectToStationId = null, controlRole = null, roGroup = null } = {}
  ) {
    let createdId = null;
    this.updateProject(
      (proj) => {
        if (controlRole === "start" || controlRole === "close") {
          for (const s of proj.stations) {
            if (s.controlRole === controlRole) delete s.controlRole;
          }
        }

        const existing = proj.stations.find(
          (s) => s.smoMeta?.stnNo === smoRecord.stnNo && s.source === smoRecord.layerType
        );
        if (existing) {
          if (adoptRole === "fixed") {
            existing.role = "fixed";
            existing.weighted = weighted;
            if (controlRole) existing.controlRole = controlRole;
          }
          createdId = existing.id;
        } else {
          const prefix =
            smoRecord.layerType === "smo_trig"
              ? "TRIG"
              : smoRecord.layerType === "smo_levelled_usm"
              ? "L-USM"
              : smoRecord.isUsm
              ? "USM"
              : smoRecord.layerType === "smo_bm"
              ? "BM"
              : "TSM";
          const id = `SMO_${prefix}_${String(smoRecord.stnNo).replace(/[^a-zA-Z0-9]/g, "_")}`;
          const name =
            smoRecord.layerType === "smo_trig" && smoRecord.stnName && !smoRecord.stnName.startsWith("TRIG")
              ? `TRIG ${smoRecord.stnNo}`
              : `${prefix} ${smoRecord.stnNo}`;

          const newStn = {
            id,
            name,
            role: adoptRole,
            source: smoRecord.layerType,
            E: Number(smoRecord.E),
            N: Number(smoRecord.N),
            weighted: adoptRole === "fixed" ? weighted : false,
            sigmaEMm: smoRecord.suggestedSigmaMm || 5.0,
            sigmaNMm: smoRecord.suggestedSigmaMm || 5.0,
            locked: true,
            smoMeta: {
              stnNo: smoRecord.stnNo,
              stnName: smoRecord.stnName || name,
              monuType: smoRecord.monuType || "SMO MARK",
              locality: smoRecord.locality || "",
              hkpd: smoRecord.hkpd ?? null,
              syncedAt: smoRecord.syncedAt || new Date().toISOString()
            }
          };
          if (controlRole) newStn.controlRole = controlRole;
          proj.stations.push(newStn);
          createdId = id;
        }

        if (connectToStationId && connectToStationId !== createdId) {
          const existingLeg = proj.legs.find(
            (l) =>
              (l.from === connectToStationId && l.to === createdId) ||
              (l.from === createdId && l.to === connectToStationId)
          );
          if (!existingLeg) {
            proj.legs.push({
              id: `L_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 4)}`,
              from: connectToStationId,
              to: createdId,
              type: adoptRole === "ro" ? "ro_sight" : "chain",
              roGroup: adoptRole === "ro" ? roGroup || undefined : undefined,
              edmMode: adoptRole === "ro" ? "none" : "reciprocal",
              enabled: true
            });
          } else if (roGroup) {
            existingLeg.roGroup = roGroup;
          }
        }
      },
      { reason: "smo_adopted" }
    );
    return createdId;
  }

  // --- Design A vs. Design B Snapshots ---

  saveSnapshot(label) {
    const snapName = label?.trim() || `Design ${String.fromCharCode(65 + (this.state.snapshots.length % 26))}`;
    const projectCopy = this.cloneProject();
    const lsa = this.state.lsa;
    const evalRes = this.state.evaluation;

    // Store pre-computed ellipse geometry for lightweight canvas ghost overlay
    const ghostStations = projectCopy.stations.map((s) => {
      const sr = lsa?.stationResults?.get(s.id);
      return {
        id: s.id,
        name: s.name,
        role: s.role,
        E: s.E,
        N: s.N,
        aMm: sr?.aMm || 0,
        bMm: sr?.bMm || 0,
        bearingRad: sr?.bearingRad || 0
      };
    });

    const snap = {
      id: `snap_${Date.now().toString(36)}`,
      name: snapName,
      createdAt: new Date().toISOString(),
      project: projectCopy,
      ghostStations,
      ghostLegs: projectCopy.legs.filter((l) => l.enabled !== false),
      kpis: {
        overall: evalRes?.overall || "fail",
        maxSemiMajorMm: lsa?.summary?.maxSemiMajorMm ?? null,
        worstStationName: lsa?.summary?.worstStationName ?? "—",
        minRedundancy: lsa?.summary?.minRedundancy ?? 0,
        worstRelativeRatio: lsa?.summary?.worstRelativeRatio ?? null,
        totalLengthM: lsa?.summary?.totalTraverseLengthM ?? 0,
        stationCount: projectCopy.stations.filter((s) => s.role === "traverse").length,
        rounds: projectCopy.instrument?.rounds ?? 2,
        forcedCentering: Boolean(projectCopy.instrument?.forcedCentering)
      }
    };

    this.state.snapshots = [snap, ...this.state.snapshots].slice(0, 12);
    this.state.activeGhostSnapshotId = snap.id;
    this.persistSnapshots();
    this.notify("snapshot_saved");
    return snap;
  }

  setActiveGhostSnapshot(snapId) {
    this.state.activeGhostSnapshotId = snapId;
    this.notify("snapshot_selected");
  }

  restoreSnapshot(snapId) {
    const snap = this.state.snapshots.find((s) => s.id === snapId);
    if (!snap) return;
    this.pushUndoSnapshot();
    this.state.project = this.cloneProject(snap.project);
    this.recomputeAnalysis(true);
    this.persistProject();
    this.notify("snapshot_restored");
  }

  deleteSnapshot(snapId) {
    this.state.snapshots = this.state.snapshots.filter((s) => s.id !== snapId);
    if (this.state.activeGhostSnapshotId === snapId) {
      this.state.activeGhostSnapshotId = this.state.snapshots[0]?.id || null;
    }
    this.persistSnapshots();
    this.notify("snapshot_deleted");
  }

  persistProject() {
    try {
      // Avoid blowing localStorage quota if a massive raw image is embedded; still attempt save
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state.project));
    } catch (e) {
      console.warn("Project persistence skipped (quota or private mode):", e.message);
    }
  }

  persistSnapshots() {
    try {
      localStorage.setItem(SNAPSHOTS_KEY, JSON.stringify(this.state.snapshots));
    } catch (e) {
      console.warn("Snapshot persistence skipped:", e.message);
    }
  }
}

export const store = new Store();
