/**
 * Interactive HK1980 Grid & Map Tile Canvas Workspace Controller
 * Handles pan/zoom, adaptive HK1980 coordinate grid, Web Mercator LandsD/OSM tile projection,
 * click-to-place, station drag-editing, obstacle polygon sketching, ruler measurement,
 * 2-point site plan calibration clicks, SMO marker popovers, and right-click context menu.
 */

import { store } from "../state/store.js";
import { tileService } from "../services/tile-service.js";
import { csdiService } from "../services/csdi-service.js";
import { connectivity } from "../services/connectivity.js";
import {
  hk1980ToWgs84,
  lonLatToTileXY,
  tileXYToBoundsHK1980,
  metersPerPixelToZoom
} from "../engine/projection.js";
import { distancePointToSegment } from "../engine/geometry.js";
import { resolveStartAndCloseSetup } from "../engine/lsa.js";
import { imageGeoref } from "./image-georef.js";
import {
  drawObstacles,
  drawGhostSnapshot,
  drawSmoCatalogMarkers,
  drawLegsAndLabels,
  drawErrorEllipses,
  drawStationsAndAngles,
  drawMeasureRuler,
  drawHudScaleAndNorth
} from "./overlays.js";

export class CanvasWorkspace {
  constructor(canvasEl, coordsReadoutEl, attributionEl, contextMenuEl, smoPopoverEl, toastFn) {
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext("2d");
    this.coordsReadoutEl = coordsReadoutEl;
    this.attributionEl = attributionEl;
    this.contextMenuEl = contextMenuEl;
    this.smoPopoverEl = smoPopoverEl;
    this.showToast = toastFn || (() => {});

    // Viewport state in HK1980 Grid meters
    this.centerE = 835710;
    this.centerN = 817410;
    this.pxPerMeter = 1.45; // 1.45 px = 1 meter
    this.width = 800;
    this.height = 600;

    // Interaction state
    this.isPanning = false;
    this.isSpaceHeld = false;
    this.panStartScreen = null;
    this.panStartCenter = null;

    this.draggingStationId = null;
    this.dragMoved = false;

    this.draftObstacleVertices = [];
    this.measureStartWorld = null;
    this.measureEndWorld = null;
    this.hoveredLegId = null;
    this.cursorWorld = { E: this.centerE, N: this.centerN };

    // Site-plan 2-point calibration callback hook
    this.onCalibrationClick = null;

    this.rafPending = false;

    tileService.onTileLoaded = () => this.requestRender();
    imageGeoref.onLoadCallback = () => this.requestRender();

    this.hasInitialResizeFit = false;
    this.initEvents();
    this.syncCanvasDimensions();
    this.fitToProject(false);
  }

  syncCanvasDimensions() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const dpr = window.devicePixelRatio || 1;
      this.width = rect.width;
      this.height = rect.height;
      this.canvas.width = Math.round(rect.width * dpr);
      this.canvas.height = Math.round(rect.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  // --- Coordinate Transforms (North-Up: +E right, +N up) ---

  worldToScreen(E, N) {
    return {
      x: this.width * 0.5 + (E - this.centerE) * this.pxPerMeter,
      y: this.height * 0.5 - (N - this.centerN) * this.pxPerMeter
    };
  }

  screenToWorld(x, y) {
    return {
      E: this.centerE + (x - this.width * 0.5) / this.pxPerMeter,
      N: this.centerN - (y - this.height * 0.5) / this.pxPerMeter
    };
  }

  getWorldBounds() {
    const halfW = (this.width * 0.5) / this.pxPerMeter;
    const halfH = (this.height * 0.5) / this.pxPerMeter;
    return {
      minE: this.centerE - halfW,
      maxE: this.centerE + halfW,
      minN: this.centerN - halfH,
      maxN: this.centerN + halfH
    };
  }

  zoomByFactor(factor, pivotScreenX = this.width * 0.5, pivotScreenY = this.height * 0.5) {
    const worldBefore = this.screenToWorld(pivotScreenX, pivotScreenY);
    this.pxPerMeter = Math.max(0.015, Math.min(80, this.pxPerMeter * factor));
    this.centerE = worldBefore.E - (pivotScreenX - this.width * 0.5) / this.pxPerMeter;
    this.centerN = worldBefore.N + (pivotScreenY - this.height * 0.5) / this.pxPerMeter;
    this.triggerViewportSync();
    this.requestRender();
  }

  panTo(E, N, minPxPerMeter = null) {
    this.centerE = E;
    this.centerN = N;
    if (minPxPerMeter && this.pxPerMeter < minPxPerMeter) {
      this.pxPerMeter = minPxPerMeter;
    }
    this.triggerViewportSync();
    this.requestRender();
  }

  fitToProject(animate = false) {
    const stations = store.getState().project.stations;
    if (!stations || stations.length === 0) {
      this.triggerViewportSync();
      this.requestRender();
      return;
    }
    let minE = Infinity, maxE = -Infinity, minN = Infinity, maxN = -Infinity;
    for (const s of stations) {
      if (s.E < minE) minE = s.E;
      if (s.E > maxE) maxE = s.E;
      if (s.N < minN) minN = s.N;
      if (s.N > maxN) maxN = s.N;
    }
    this.centerE = 0.5 * (minE + maxE);
    this.centerN = 0.5 * (minN + maxN);

    const spanE = Math.max(80, (maxE - minE) * 1.45);
    const spanN = Math.max(80, (maxN - minN) * 1.45);
    const w = Math.max(320, this.width);
    const h = Math.max(240, this.height);
    this.pxPerMeter = Math.max(0.04, Math.min(25, Math.min(w / spanE, h / spanN)));

    this.triggerViewportSync();
    this.requestRender();
  }

  triggerViewportSync() {
    csdiService.scheduleViewportSync(this.getWorldBounds());
  }

  initEvents() {
    if (typeof ResizeObserver !== "undefined" && this.canvas.parentElement) {
      const ro = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const rect = entry.contentRect;
          if (rect.width > 0 && rect.height > 0) {
            const dpr = window.devicePixelRatio || 1;
            this.width = rect.width;
            this.height = rect.height;
            this.canvas.width = Math.round(rect.width * dpr);
            this.canvas.height = Math.round(rect.height * dpr);
            this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            if (!this.hasInitialResizeFit) {
              this.hasInitialResizeFit = true;
              this.fitToProject(false);
            } else {
              this.requestRender();
            }
          }
        }
      });
      ro.observe(this.canvas.parentElement);
    }

    window.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT") return;
      if (e.code === "Space") {
        this.isSpaceHeld = true;
        this.canvas.style.cursor = "grab";
      } else if (e.key === "Escape") {
        this.cancelActiveDrafts();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        this.deleteSelectedEntity();
      }
    });

    window.addEventListener("keyup", (e) => {
      if (e.code === "Space") {
        this.isSpaceHeld = false;
        this.updateCursorStyle();
      }
    });

    // Wheel zoom centered at mouse cursor
    this.canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.hidePopovers();
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const worldBefore = this.screenToWorld(sx, sy);

        const zoomFactor = Math.exp(-e.deltaY * 0.0014);
        this.pxPerMeter = Math.max(0.015, Math.min(80, this.pxPerMeter * zoomFactor));

        // Keep worldBefore pinned under cursor
        this.centerE = worldBefore.E - (sx - this.width * 0.5) / this.pxPerMeter;
        this.centerN = worldBefore.N + (sy - this.height * 0.5) / this.pxPerMeter;

        this.triggerViewportSync();
        this.requestRender();
      },
      { passive: false }
    );

    this.canvas.addEventListener("mousedown", (e) => this.onMouseDown(e));
    window.addEventListener("mousemove", (e) => this.onMouseMove(e));
    window.addEventListener("mouseup", (e) => this.onMouseUp(e));
    this.canvas.addEventListener("dblclick", (e) => this.onDoubleClick(e));
    this.canvas.addEventListener("contextmenu", (e) => this.onContextMenu(e));

    // Mobile & Tablet Multi-Touch Gestures (1-finger drag/tap/long-press + 2-finger pinch-zoom & pan)
    this.initTouchEvents();

    document.addEventListener("click", (e) => {
      if (!this.contextMenuEl.contains(e.target)) {
        this.contextMenuEl.classList.add("hidden");
      }
      if (!this.smoPopoverEl.contains(e.target) && e.target !== this.canvas) {
        this.smoPopoverEl.classList.add("hidden");
      }
    });
  }

  hidePopovers() {
    this.contextMenuEl.classList.add("hidden");
    this.smoPopoverEl.classList.add("hidden");
  }

  cancelActiveDrafts() {
    this.draftObstacleVertices = [];
    this.measureStartWorld = null;
    this.measureEndWorld = null;
    this.hoveredLegId = null;
    this.hidePopovers();
    store.updateUI({
      activeTool: "select",
      roPickTarget: null,
      pendingTieFromId: null,
      selectedSmoMarker: null
    });
    this.updateCursorStyle();
    this.requestRender();
  }

  disconnectLegById(legId) {
    const { project } = store.getState();
    const leg = project.legs.find((l) => l.id === legId);
    if (!leg) return false;
    const s1 = project.stations.find((s) => s.id === leg.from);
    const s2 = project.stations.find((s) => s.id === leg.to);
    const label = `${s1?.name || leg.from} ↔ ${s2?.name || leg.to}`;
    store.updateProject((p) => {
      p.legs = p.legs.filter((l) => l.id !== legId);
    }, { reason: "leg_disconnected" });
    if (store.getState().ui.selectedLegId === legId) {
      store.updateUI({ selectedLegId: null });
    }
    this.hoveredLegId = null;
    this.showToast(`Disconnected link ${label} (Ctrl/Cmd+Z or Undo to restore).`, "info");
    return true;
  }

  updateCursorStyle() {
    const tool = store.getState().ui.activeTool;
    if (this.isSpaceHeld) {
      this.canvas.style.cursor = "grab";
    } else if (tool === "select") {
      this.canvas.style.cursor = "default";
    } else {
      this.canvas.style.cursor = "crosshair";
    }
  }

  // --- Hit Testing ---

  hitTestStation(sx, sy, radiusPx = 13) {
    const stations = store.getState().project.stations;
    let best = null;
    let bestDist = radiusPx;
    for (let i = stations.length - 1; i >= 0; i--) {
      const s = stations[i];
      const p = this.worldToScreen(s.E, s.N);
      const d = Math.hypot(p.x - sx, p.y - sy);
      if (d <= bestDist) {
        bestDist = d;
        best = s;
      }
    }
    return best;
  }

  hitTestSmoCatalog(sx, sy, radiusPx = 11) {
    const state = store.getState();
    if (state.project.controlSourceMode === "self") return null;
    const bg = state.project.background || {};
    let best = null;
    let bestDist = radiusPx;

    for (const rec of state.smoCatalog.values()) {
      if (rec.layerType === "smo_trig" && bg.showSmoTrig === false) continue;
      if (rec.layerType === "smo_traverse" && bg.showSmoTraverse === false) continue;
      if (rec.layerType === "smo_levelled_usm" && bg.showSmoLevelledUsm === false) continue;
      if (rec.layerType === "smo_bm" && bg.showSmoBm === false) continue;
      const p = this.worldToScreen(rec.E, rec.N);
      const d = Math.hypot(p.x - sx, p.y - sy);
      if (d <= bestDist) {
        bestDist = d;
        best = rec;
      }
    }
    return best;
  }

  hitTestLeg(sx, sy, thresholdPx = 8) {
    const { stations, legs } = store.getState().project;
    const stnMap = new Map(stations.map((s) => [s.id, s]));
    const worldPt = this.screenToWorld(sx, sy);
    const threshWorld = thresholdPx / this.pxPerMeter;

    for (const leg of legs) {
      if (leg.enabled === false) continue;
      const a = stnMap.get(leg.from);
      const b = stnMap.get(leg.to);
      if (!a || !b) continue;
      const d = distancePointToSegment(worldPt, a, b);
      if (d <= threshWorld) return leg;
    }
    return null;
  }

  // --- Mouse Interaction Handlers ---

  onMouseDown(e) {
    if (e.button === 2) return; // handled by contextmenu
    this.contextMenuEl.classList.add("hidden");

    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const world = this.screenToWorld(sx, sy);

    // Middle button or Spacebar -> Pan
    if (e.button === 1 || this.isSpaceHeld) {
      this.isPanning = true;
      this.panStartScreen = { x: e.clientX, y: e.clientY };
      this.panStartCenter = { E: this.centerE, N: this.centerN };
      this.canvas.style.cursor = "grabbing";
      return;
    }

    const state = store.getState();
    const tool = state.ui.activeTool;

    if (tool === "disconnect_leg") {
      const hitLegToCut = this.hitTestLeg(sx, sy, 12);
      if (hitLegToCut) {
        this.disconnectLegById(hitLegToCut.id);
        return;
      }
      const hitStnCut = this.hitTestStation(sx, sy);
      if (hitStnCut) {
        const pendingFrom = state.ui.pendingTieFromId;
        if (!pendingFrom) {
          store.updateUI({ pendingTieFromId: hitStnCut.id, selectedStationId: hitStnCut.id });
          this.showToast(`Selected ${hitStnCut.name} — click a connected neighbor station (or click any link line directly) to disconnect.`, "info");
        } else if (pendingFrom !== hitStnCut.id) {
          const betweenLeg = state.project.legs.find(
            (l) =>
              l.enabled !== false &&
              ((l.from === pendingFrom && l.to === hitStnCut.id) ||
                (l.from === hitStnCut.id && l.to === pendingFrom))
          );
          store.updateUI({ pendingTieFromId: null, selectedStationId: null });
          if (betweenLeg) {
            this.disconnectLegById(betweenLeg.id);
          } else {
            this.showToast("No active link exists between those two stations.", "warn");
          }
        } else {
          store.updateUI({ pendingTieFromId: null });
        }
        return;
      }
      this.showToast("Click directly on any link/sightline (or click two connected stations) to disconnect it.", "info");
      return;
    }

    if (tool === "pick_control_or_ro" && state.ui.roPickTarget) {
      const hitStnPick = this.hitTestStation(sx, sy);
      const hitSmoPick = !hitStnPick ? this.hitTestSmoCatalog(sx, sy) : null;
      this.handleGuidedControlOrRoPick(state.ui.roPickTarget, hitStnPick, hitSmoPick, world);
      return;
    }

    if (tool === "calibrate_image" && this.onCalibrationClick) {
      const siteImg = state.project.background?.siteImage;
      const imgPx = imageGeoref.screenToImagePixel(sx, sy, siteImg, this);
      this.onCalibrationClick(world, imgPx);
      return;
    }

    if (tool === "measure") {
      const snapStn = this.hitTestStation(sx, sy);
      const pt = snapStn ? { E: snapStn.E, N: snapStn.N } : world;
      if (!this.measureStartWorld || (this.measureStartWorld && this.measureEndWorld)) {
        this.measureStartWorld = pt;
        this.measureEndWorld = pt;
      } else {
        this.measureEndWorld = pt;
      }
      this.requestRender();
      return;
    }

    if (tool === "draw_obstacle") {
      this.draftObstacleVertices.push({
        E: Number(world.E.toFixed(2)),
        N: Number(world.N.toFixed(2))
      });
      this.requestRender();
      return;
    }

    const hitStn = this.hitTestStation(sx, sy);

    if (tool === "add_chain") {
      this.handleAddChainClick(hitStn, world);
      return;
    }

    if (tool === "add_crosstie") {
      if (!hitStn) {
        this.showToast("Click an existing station to start or finish a cross-tie sightline.", "info");
        return;
      }
      const pending = state.ui.pendingTieFromId;
      if (!pending) {
        store.updateUI({ pendingTieFromId: hitStn.id, selectedStationId: hitStn.id });
        this.showToast(`Select target station to connect cross-tie from ${hitStn.name}.`, "info");
      } else if (pending !== hitStn.id) {
        this.createConnectionLeg(pending, hitStn.id, "crosstie");
        store.updateUI({ pendingTieFromId: null, selectedStationId: hitStn.id });
      }
      return;
    }

    if (tool === "add_ro") {
      this.handleAddRoClick(hitStn, world, sx, sy);
      return;
    }

    // Default 'select' mode:
    if (hitStn) {
      this.smoPopoverEl.classList.add("hidden");
      store.updateUI({ selectedStationId: hitStn.id, selectedLegId: null, selectedSmoMarker: null });

      if (hitStn.locked) {
        this.showToast(`${hitStn.name} is coordinate-locked (official SMO or pinned mark). Right-click to unlock if needed.`, "info");
        return;
      }

      this.draggingStationId = hitStn.id;
      this.dragMoved = false;
      store.beginDragTransaction();
      return;
    }

    // Check SMO background geodetic station marker
    const hitSmo = this.hitTestSmoCatalog(sx, sy);
    if (hitSmo) {
      store.updateUI({ selectedSmoMarker: hitSmo, selectedStationId: null, selectedLegId: null });
      this.openSmoPopover(hitSmo, e.clientX, e.clientY);
      this.requestRender();
      return;
    }

    this.smoPopoverEl.classList.add("hidden");

    // Check leg selection
    const hitLeg = this.hitTestLeg(sx, sy);
    if (hitLeg) {
      store.updateUI({ selectedLegId: hitLeg.id, selectedStationId: null, selectedSmoMarker: null });
      this.requestRender();
      return;
    }

    // Empty canvas drag -> Pan
    store.updateUI({ selectedStationId: null, selectedLegId: null, selectedSmoMarker: null });
    this.isPanning = true;
    this.panStartScreen = { x: e.clientX, y: e.clientY };
    this.panStartCenter = { E: this.centerE, N: this.centerN };
    this.canvas.style.cursor = "grabbing";
  }

  onMouseMove(e) {
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (sx >= 0 && sy >= 0 && sx <= this.width && sy <= this.height) {
      this.cursorWorld = this.screenToWorld(sx, sy);
      if (this.coordsReadoutEl) {
        this.coordsReadoutEl.textContent = `E ${this.cursorWorld.E.toFixed(3)} m  ·  N ${this.cursorWorld.N.toFixed(3)} m`;
      }
    }

    if (this.isPanning && this.panStartScreen) {
      const dx = e.clientX - this.panStartScreen.x;
      const dy = e.clientY - this.panStartScreen.y;
      this.centerE = this.panStartCenter.E - dx / this.pxPerMeter;
      this.centerN = this.panStartCenter.N + dy / this.pxPerMeter;
      this.requestRender();
      return;
    }

    if (this.draggingStationId) {
      this.dragMoved = true;
      const newE = Number(this.cursorWorld.E.toFixed(3));
      const newN = Number(this.cursorWorld.N.toFixed(3));
      store.updateProject(
        (proj) => {
          const stn = proj.stations.find((s) => s.id === this.draggingStationId);
          if (stn && !stn.locked) {
            stn.E = newE;
            stn.N = newN;
          }
        },
        { recordUndo: false, computeAdvisor: false, reason: "station_drag" }
      );
      return;
    }

    // Live hover highlight on links when in 'disconnect_leg' mode
    if (store.getState().ui.activeTool === "disconnect_leg") {
      const hitL = this.hitTestLeg(sx, sy, 12);
      const nextId = hitL?.id || null;
      if (nextId !== this.hoveredLegId) {
        this.hoveredLegId = nextId;
        this.canvas.style.cursor = nextId ? "pointer" : "crosshair";
        this.requestRender();
      }
    } else if (this.hoveredLegId) {
      this.hoveredLegId = null;
      this.requestRender();
    }
  }

  onMouseUp() {
    if (this.isPanning) {
      this.isPanning = false;
      this.updateCursorStyle();
      this.triggerViewportSync();
    }
    if (this.draggingStationId) {
      const moved = this.dragMoved;
      this.draggingStationId = null;
      this.dragMoved = false;
      store.endDragTransaction(moved);
    }
  }

  onDoubleClick(e) {
    const tool = store.getState().ui.activeTool;
    if (tool === "draw_obstacle" && this.draftObstacleVertices.length >= 3) {
      e.preventDefault();
      this.finishObstacleDraft();
    }
  }

  finishObstacleDraft() {
    if (this.draftObstacleVertices.length < 3) {
      this.showToast("Tap at least 3 corner points before finishing the obstacle polygon.", "warn");
      return false;
    }
    const verts = [...this.draftObstacleVertices];
    this.draftObstacleVertices = [];
    store.updateProject(
      (proj) => {
        const idx = (proj.obstacles?.length || 0) + 1;
        proj.obstacles.push({
          id: `OBS_${Date.now().toString(36)}`,
          name: `Building / Obstacle ${idx}`,
          enabled: true,
          vertices: verts
        });
      },
      { reason: "obstacle_added" }
    );
    store.updateUI({ activeTool: "select" });
    this.updateCursorStyle();
    this.showToast("Obstacle polygon added — sightlines crossing it are checked automatically.", "success");
    return true;
  }

  openContextForSelected(anchorClientX = null, anchorClientY = null) {
    const { ui, project } = store.getState();
    const rect = this.canvas.getBoundingClientRect();
    const cx = anchorClientX ?? rect.left + this.width * 0.5;
    const cy = anchorClientY ?? rect.top + this.height * 0.35;

    if (ui.selectedStationId) {
      const stn = project.stations.find((s) => s.id === ui.selectedStationId);
      if (stn) {
        const sp = this.worldToScreen(stn.E, stn.N);
        this.renderStationContextMenu(stn, anchorClientX ?? rect.left + sp.x, anchorClientY ?? rect.top + sp.y);
        return true;
      }
    }
    if (ui.selectedLegId) {
      const leg = project.legs.find((l) => l.id === ui.selectedLegId);
      if (leg) {
        this.renderLegContextMenu(leg, cx, cy);
        return true;
      }
    }
    this.showToast("Tap a station or traverse leg first to open its options menu.", "info");
    return false;
  }

  initTouchEvents() {
    let touchMode = null; // 'single' | 'pinch'
    let startTouch = null; // { x, y, clientX, clientY, time }
    let movedSignificantly = false;
    let longPressTimer = null;
    let longPressFired = false;

    let pinchStartDist = 0;
    let pinchStartScale = 1;
    let pinchWorldAnchor = null;

    const clearLongPress = () => {
      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };

    this.canvas.addEventListener(
      "touchstart",
      (e) => {
        if (e.touches.length === 2) {
          e.preventDefault();
          clearLongPress();
          if (this.draggingStationId) {
            this.draggingStationId = null;
            this.dragMoved = false;
            store.endDragTransaction(false);
          }
          this.isPanning = false;
          touchMode = "pinch";

          const rect = this.canvas.getBoundingClientRect();
          const t0 = e.touches[0];
          const t1 = e.touches[1];
          const mx = 0.5 * (t0.clientX + t1.clientX) - rect.left;
          const my = 0.5 * (t0.clientY + t1.clientY) - rect.top;
          pinchStartDist = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
          pinchStartScale = this.pxPerMeter;
          pinchWorldAnchor = this.screenToWorld(mx, my);
          return;
        }

        if (e.touches.length === 1) {
          e.preventDefault();
          this.hidePopovers();
          touchMode = "single";
          movedSignificantly = false;
          longPressFired = false;

          const t = e.touches[0];
          const rect = this.canvas.getBoundingClientRect();
          const sx = t.clientX - rect.left;
          const sy = t.clientY - rect.top;
          startTouch = { sx, sy, clientX: t.clientX, clientY: t.clientY, time: Date.now() };
          this.cursorWorld = this.screenToWorld(sx, sy);
          if (this.coordsReadoutEl) {
            this.coordsReadoutEl.textContent = `E ${this.cursorWorld.E.toFixed(2)} m · N ${this.cursorWorld.N.toFixed(2)} m`;
          }

          const tool = store.getState().ui.activeTool;
          const hitStn = this.hitTestStation(sx, sy, 22);
          const hitLeg = !hitStn ? this.hitTestLeg(sx, sy, 14) : null;

          // Long-press (480 ms) on station or leg opens context menu on touch devices
          if (hitStn || hitLeg) {
            longPressTimer = setTimeout(() => {
              longPressFired = true;
              this.isPanning = false;
              if (this.draggingStationId) {
                this.draggingStationId = null;
                this.dragMoved = false;
                store.endDragTransaction(false);
              }
              if (typeof navigator !== "undefined" && navigator.vibrate) {
                try { navigator.vibrate(18); } catch (_) {}
              }
              if (hitStn) {
                store.updateUI({ selectedStationId: hitStn.id, selectedLegId: null });
                this.renderStationContextMenu(hitStn, startTouch.clientX, startTouch.clientY);
              } else if (hitLeg) {
                store.updateUI({ selectedLegId: hitLeg.id, selectedStationId: null });
                this.renderLegContextMenu(hitLeg, startTouch.clientX, startTouch.clientY);
              }
            }, 480);
          }

          if (tool === "select") {
            if (hitStn) {
              store.updateUI({ selectedStationId: hitStn.id, selectedLegId: null, selectedSmoMarker: null });
              if (!hitStn.locked) {
                this.draggingStationId = hitStn.id;
                this.dragMoved = false;
                store.beginDragTransaction();
              }
            } else {
              this.isPanning = true;
              this.panStartScreen = { x: t.clientX, y: t.clientY };
              this.panStartCenter = { E: this.centerE, N: this.centerN };
            }
          } else {
            // In placement tools, dragging pans so user can still scroll the map before tapping
            this.isPanning = true;
            this.panStartScreen = { x: t.clientX, y: t.clientY };
            this.panStartCenter = { E: this.centerE, N: this.centerN };
          }
        }
      },
      { passive: false }
    );

    this.canvas.addEventListener(
      "touchmove",
      (e) => {
        if (touchMode === "pinch" && e.touches.length === 2 && pinchWorldAnchor) {
          e.preventDefault();
          const rect = this.canvas.getBoundingClientRect();
          const t0 = e.touches[0];
          const t1 = e.touches[1];
          const mx = 0.5 * (t0.clientX + t1.clientX) - rect.left;
          const my = 0.5 * (t0.clientY + t1.clientY) - rect.top;
          const dist = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));

          this.pxPerMeter = Math.max(0.015, Math.min(80, pinchStartScale * (dist / pinchStartDist)));
          this.centerE = pinchWorldAnchor.E - (mx - this.width * 0.5) / this.pxPerMeter;
          this.centerN = pinchWorldAnchor.N + (my - this.height * 0.5) / this.pxPerMeter;
          this.requestRender();
          return;
        }

        if (touchMode === "single" && e.touches.length === 1 && startTouch && !longPressFired) {
          e.preventDefault();
          const t = e.touches[0];
          const rect = this.canvas.getBoundingClientRect();
          const sx = t.clientX - rect.left;
          const sy = t.clientY - rect.top;
          const movePx = Math.hypot(t.clientX - startTouch.clientX, t.clientY - startTouch.clientY);

          if (movePx > 8) {
            movedSignificantly = true;
            clearLongPress();
          }

          this.cursorWorld = this.screenToWorld(sx, sy);
          if (this.coordsReadoutEl) {
            this.coordsReadoutEl.textContent = `E ${this.cursorWorld.E.toFixed(2)} m · N ${this.cursorWorld.N.toFixed(2)} m`;
          }

          if (this.draggingStationId && movedSignificantly) {
            this.dragMoved = true;
            const newE = Number(this.cursorWorld.E.toFixed(3));
            const newN = Number(this.cursorWorld.N.toFixed(3));
            store.updateProject(
              (proj) => {
                const stn = proj.stations.find((s) => s.id === this.draggingStationId);
                if (stn && !stn.locked) {
                  stn.E = newE;
                  stn.N = newN;
                }
              },
              { recordUndo: false, computeAdvisor: false, reason: "station_drag" }
            );
          } else if (this.isPanning && this.panStartScreen && movedSignificantly) {
            const dx = t.clientX - this.panStartScreen.x;
            const dy = t.clientY - this.panStartScreen.y;
            this.centerE = this.panStartCenter.E - dx / this.pxPerMeter;
            this.centerN = this.panStartCenter.N + dy / this.pxPerMeter;
            this.requestRender();
          }
        }
      },
      { passive: false }
    );

    const onTouchFinish = (e) => {
      clearLongPress();

      if (touchMode === "pinch") {
        if (e.touches.length === 0) {
          touchMode = null;
          pinchWorldAnchor = null;
          this.triggerViewportSync();
        }
        return;
      }

      if (this.draggingStationId) {
        const moved = this.dragMoved;
        const draggedStn = store.getState().project.stations.find((s) => s.id === this.draggingStationId);
        this.draggingStationId = null;
        this.dragMoved = false;
        store.endDragTransaction(moved);
        if (!moved && draggedStn) {
          this.requestRender();
        }
      }

      if (this.isPanning) {
        this.isPanning = false;
        if (movedSignificantly) {
          this.triggerViewportSync();
        }
      }

      // Handle crisp tap (no drag, no long-press)
      if (touchMode === "single" && !movedSignificantly && !longPressFired && startTouch) {
        this.handleTouchTap(startTouch.sx, startTouch.sy, startTouch.clientX, startTouch.clientY);
      }

      if (e.touches.length === 0) {
        touchMode = null;
        startTouch = null;
      }
    };

    this.canvas.addEventListener("touchend", onTouchFinish);
    this.canvas.addEventListener("touchcancel", onTouchFinish);
  }

  handleTouchTap(sx, sy, clientX, clientY) {
    const world = this.screenToWorld(sx, sy);
    const state = store.getState();
    const tool = state.ui.activeTool;

    if (tool === "disconnect_leg") {
      const hitLegTap = this.hitTestLeg(sx, sy, 18);
      if (hitLegTap) {
        this.disconnectLegById(hitLegTap.id);
        return;
      }
      const hitStnTap = this.hitTestStation(sx, sy, 22);
      if (hitStnTap) {
        const pendingFrom = state.ui.pendingTieFromId;
        if (!pendingFrom) {
          store.updateUI({ pendingTieFromId: hitStnTap.id, selectedStationId: hitStnTap.id });
          this.showToast(`Tap a connected station to disconnect its link with ${hitStnTap.name} (or tap any link line).`, "info");
        } else if (pendingFrom !== hitStnTap.id) {
          const betweenLeg = state.project.legs.find(
            (l) =>
              l.enabled !== false &&
              ((l.from === pendingFrom && l.to === hitStnTap.id) ||
                (l.from === hitStnTap.id && l.to === pendingFrom))
          );
          store.updateUI({ pendingTieFromId: null, selectedStationId: null });
          if (betweenLeg) this.disconnectLegById(betweenLeg.id);
          else this.showToast("No active link exists between those two stations.", "warn");
        }
        return;
      }
      this.showToast("Tap directly on any link line (or tap two connected stations) to disconnect.", "info");
      return;
    }

    if (tool === "pick_control_or_ro" && state.ui.roPickTarget) {
      const hitStnPick = this.hitTestStation(sx, sy, 22);
      const hitSmoPick = !hitStnPick ? this.hitTestSmoCatalog(sx, sy, 20) : null;
      this.handleGuidedControlOrRoPick(state.ui.roPickTarget, hitStnPick, hitSmoPick, world);
      return;
    }

    if (tool === "calibrate_image" && this.onCalibrationClick) {
      const siteImg = state.project.background?.siteImage;
      const imgPx = imageGeoref.screenToImagePixel(sx, sy, siteImg, this);
      this.onCalibrationClick(world, imgPx);
      return;
    }

    if (tool === "measure") {
      const snapStn = this.hitTestStation(sx, sy, 22);
      const pt = snapStn ? { E: snapStn.E, N: snapStn.N } : world;
      if (!this.measureStartWorld || (this.measureStartWorld && this.measureEndWorld && (this.measureStartWorld.E !== this.measureEndWorld.E))) {
        this.measureStartWorld = pt;
        this.measureEndWorld = pt;
      } else {
        this.measureEndWorld = pt;
      }
      this.requestRender();
      return;
    }

    if (tool === "draw_obstacle") {
      this.draftObstacleVertices.push({
        E: Number(world.E.toFixed(2)),
        N: Number(world.N.toFixed(2))
      });
      store.notify("obstacle_vertex");
      this.requestRender();
      return;
    }

    const hitStn = this.hitTestStation(sx, sy, 22);

    if (tool === "add_chain") {
      this.handleAddChainClick(hitStn, world);
      return;
    }

    if (tool === "add_crosstie") {
      if (!hitStn) {
        this.showToast("Tap an existing station to start or finish a cross-tie.", "info");
        return;
      }
      const pending = state.ui.pendingTieFromId;
      if (!pending) {
        store.updateUI({ pendingTieFromId: hitStn.id, selectedStationId: hitStn.id });
        this.showToast(`Now tap target station to connect cross-tie from ${hitStn.name}.`, "info");
      } else if (pending !== hitStn.id) {
        this.createConnectionLeg(pending, hitStn.id, "crosstie");
        store.updateUI({ pendingTieFromId: null, selectedStationId: hitStn.id });
      }
      return;
    }

    if (tool === "add_ro") {
      this.handleAddRoClick(hitStn, world, sx, sy);
      return;
    }

    // Select mode tap:
    if (hitStn) {
      store.updateUI({ selectedStationId: hitStn.id, selectedLegId: null, selectedSmoMarker: null });
      if (hitStn.locked) {
        this.showToast(`${hitStn.name} is locked. Tap '⚙ Options' or long-press to edit role/unlock.`, "info");
      }
      this.requestRender();
      return;
    }

    const hitSmo = this.hitTestSmoCatalog(sx, sy, 20);
    if (hitSmo) {
      store.updateUI({ selectedSmoMarker: hitSmo, selectedStationId: null, selectedLegId: null });
      this.openSmoPopover(hitSmo, clientX, clientY);
      this.requestRender();
      return;
    }

    const hitLeg = this.hitTestLeg(sx, sy, 14);
    if (hitLeg) {
      store.updateUI({ selectedLegId: hitLeg.id, selectedStationId: null, selectedSmoMarker: null });
      this.requestRender();
      return;
    }

    store.updateUI({ selectedStationId: null, selectedLegId: null, selectedSmoMarker: null });
    this.requestRender();
  }

  // --- Tool Click Helpers ---

  handleAddChainClick(hitStn, world) {
    const state = store.getState();
    const prevSelectedId = state.ui.selectedStationId;

    // If user clicked an SMO catalog point in SMO/Hybrid mode, offer instant adoption
    if (!hitStn) {
      const rect = this.canvas.getBoundingClientRect();
      const sc = this.worldToScreen(world.E, world.N);
      const hitSmo = this.hitTestSmoCatalog(sc.x, sc.y);
      if (hitSmo) {
        const adoptedId = store.adoptSmoStation(hitSmo, "fixed", { connectToStationId: prevSelectedId });
        store.updateUI({ selectedStationId: adoptedId });
        this.showToast(`Adopted SMO ${hitSmo.stnName} as Fixed Control.`, "success");
        return;
      }
    }

    if (hitStn) {
      if (prevSelectedId && prevSelectedId !== hitStn.id) {
        this.createConnectionLeg(prevSelectedId, hitStn.id, "chain");
      }
      store.updateUI({ selectedStationId: hitStn.id });
      return;
    }

    // Create new traverse station (or self-established control if project has 0 stations)
    let newId = null;
    store.updateProject((proj) => {
      const isFirst = proj.stations.filter((s) => s.role !== "ro").length === 0;
      const tCount = proj.stations.filter((s) => s.role === "traverse").length + 1;
      newId = isFirst ? `CTRL_1` : `T${tCount}_${Date.now().toString(36).slice(-2)}`;
      const name = isFirst ? "CTRL-1" : `T${tCount}`;

      proj.stations.push({
        id: newId,
        name,
        role: isFirst ? "fixed" : "traverse",
        source: isFirst ? "user_control" : "user_traverse",
        E: Number(world.E.toFixed(3)),
        N: Number(world.N.toFixed(3)),
        locked: false
      });

      const connectFrom =
        prevSelectedId ||
        proj.stations
          .slice(0, -1)
          .reverse()
          .find((s) => s.role !== "ro")?.id;

      if (connectFrom && connectFrom !== newId) {
        proj.legs.push({
          id: `L_${Date.now().toString(36)}`,
          from: connectFrom,
          to: newId,
          type: "chain",
          edmMode: "reciprocal",
          enabled: true
        });
      }
    });
    store.updateUI({ selectedStationId: newId });
  }

  handleAddRoClick(hitStn, world, sx, sy) {
    const state = store.getState();
    const occupiedAnchor =
      state.project.stations.find((s) => s.id === state.ui.selectedStationId && s.role !== "ro") ||
      state.project.stations.find((s) => s.role === "fixed");

    if (!occupiedAnchor) {
      this.showToast("Select an occupied Control or Traverse Station first, then click where to place/adopt its RO.", "warn");
      return;
    }

    const hitSmo = !hitStn ? this.hitTestSmoCatalog(sx, sy) : null;
    if (hitSmo) {
      store.adoptSmoStation(hitSmo, "ro", { connectToStationId: occupiedAnchor.id });
      this.showToast(`Connected SMO ${hitSmo.stnName} as RO to ${occupiedAnchor.name}.`, "success");
      return;
    }

    if (hitStn && hitStn.id !== occupiedAnchor.id) {
      this.createConnectionLeg(occupiedAnchor.id, hitStn.id, "ro_sight");
      this.showToast(`Added orientation sightline ${occupiedAnchor.name} → ${hitStn.name}.`, "success");
      return;
    }

    store.updateProject((proj) => {
      const roNum = proj.stations.filter((s) => s.role === "ro").length + 1;
      const roId = `RO_${roNum}_${Date.now().toString(36).slice(-2)}`;
      proj.stations.push({
        id: roId,
        name: `RO-${roNum}`,
        role: "ro",
        source: "user_control",
        E: Number(world.E.toFixed(3)),
        N: Number(world.N.toFixed(3)),
        locked: false
      });
      proj.legs.push({
        id: `L_RO_${Date.now().toString(36)}`,
        from: occupiedAnchor.id,
        to: roId,
        type: "ro_sight",
        edmMode: "none",
        enabled: true
      });
    });
    this.showToast(`Placed new Reference Object sighted from ${occupiedAnchor.name}.`, "success");
  }

  createConnectionLeg(fromId, toId, legType = "chain") {
    store.updateProject((proj) => {
      const exists = proj.legs.some(
        (l) => (l.from === fromId && l.to === toId) || (l.from === toId && l.to === fromId)
      );
      if (!exists) {
        const sA = proj.stations.find((s) => s.id === fromId);
        const sB = proj.stations.find((s) => s.id === toId);
        const isRo = legType === "ro_sight" || sA?.role === "ro" || sB?.role === "ro";
        proj.legs.push({
          id: `L_${Date.now().toString(36)}`,
          from: fromId,
          to: toId,
          type: isRo ? "ro_sight" : legType,
          edmMode: isRo ? "none" : "reciprocal",
          enabled: true
        });
      }
    });
  }

  deleteSelectedEntity() {
    const { selectedStationId, selectedLegId } = store.getState().ui;
    if (selectedStationId) {
      store.updateProject((proj) => {
        proj.stations = proj.stations.filter((s) => s.id !== selectedStationId);
        proj.legs = proj.legs.filter((l) => l.from !== selectedStationId && l.to !== selectedStationId);
      });
      store.updateUI({ selectedStationId: null });
    } else if (selectedLegId) {
      store.updateProject((proj) => {
        proj.legs = proj.legs.filter((l) => l.id !== selectedLegId);
      });
      store.updateUI({ selectedLegId: null });
    }
  }

  // --- Context Menu & SMO Adoption Popover ---

  onContextMenu(e) {
    e.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const hitStn = this.hitTestStation(sx, sy);
    if (hitStn) {
      store.updateUI({ selectedStationId: hitStn.id, selectedLegId: null });
      this.renderStationContextMenu(hitStn, e.clientX, e.clientY);
      return;
    }

    const hitSmo = this.hitTestSmoCatalog(sx, sy);
    if (hitSmo) {
      this.openSmoPopover(hitSmo, e.clientX, e.clientY);
      return;
    }

    const hitLeg = this.hitTestLeg(sx, sy);
    if (hitLeg) {
      store.updateUI({ selectedLegId: hitLeg.id, selectedStationId: null });
      this.renderLegContextMenu(hitLeg, e.clientX, e.clientY);
      return;
    }

    this.contextMenuEl.classList.add("hidden");
  }

  /**
   * Handles one-click guided map assignment for START Station, CLOSE Station, START RO, or CLOSE RO.
   */
  handleGuidedControlOrRoPick(pickTarget, hitStn, hitSmo, world) {
    const { kind } = pickTarget;
    const sc = resolveStartAndCloseSetup(store.getState().project, store.getState().lsa?.topology?.chainPath);

    if (kind === "start_stn" || kind === "close_stn") {
      const ctrlRole = kind === "start_stn" ? "start" : "close";
      const label = ctrlRole === "start" ? "START Known Station" : "CLOSING Known Station";
      if (hitSmo) {
        const id = store.adoptSmoStation(hitSmo, "fixed", { controlRole: ctrlRole });
        store.updateUI({ activeTool: "select", roPickTarget: null, selectedStationId: id });
        this.showToast(`Set SMO ${hitSmo.stnName} as ${label}.`, "success");
      } else if (hitStn) {
        store.setControlStationRole(hitStn.id, ctrlRole);
        store.updateUI({ activeTool: "select", roPickTarget: null, selectedStationId: hitStn.id });
        this.showToast(`Designated ${hitStn.name} as ${label}.`, "success");
      } else {
        let newId = null;
        store.updateProject((proj) => {
          for (const s of proj.stations) {
            if (s.controlRole === ctrlRole) delete s.controlRole;
          }
          newId = `CTRL_${ctrlRole.toUpperCase()}_${Date.now().toString(36).slice(-2)}`;
          proj.stations.push({
            id: newId,
            name: ctrlRole === "start" ? "START-CTRL" : "CLOSE-CTRL",
            role: "fixed",
            controlRole: ctrlRole,
            source: "user_control",
            E: Number(world.E.toFixed(3)),
            N: Number(world.N.toFixed(3)),
            locked: false
          });
        });
        store.updateUI({ activeTool: "select", roPickTarget: null, selectedStationId: newId });
        this.showToast(`Created self-established ${label} at clicked coordinates.`, "success");
      }
      this.updateCursorStyle();
      return;
    }

    // Assigning START RO or CLOSE RO
    const isStartRo = kind === "start_ro";
    const anchor = isStartRo ? sc.startStation : sc.closeStation;
    const roGroup = isStartRo ? "start" : "close";
    const groupTitle = isStartRo ? "START RO" : "CLOSING RO";

    if (!anchor) {
      this.showToast(`Define a ${isStartRo ? "Starting" : "Closing"} Known Station first before attaching its RO.`, "warn");
      store.updateUI({ activeTool: "select", roPickTarget: null });
      this.updateCursorStyle();
      return;
    }

    if (hitSmo) {
      store.adoptSmoStation(hitSmo, "ro", { connectToStationId: anchor.id, roGroup });
      this.showToast(`Assigned SMO ${hitSmo.stnName} as ${groupTitle} → ${anchor.name}.`, "success");
    } else if (hitStn) {
      if (hitStn.id === anchor.id) {
        this.showToast("Cannot assign an occupied station as an RO to itself — pick a different mark.", "warn");
        return;
      }
      store.linkRoToSetup(anchor.id, hitStn.id, roGroup);
      this.showToast(`Linked ${hitStn.name} as ${groupTitle} → ${anchor.name}.`, "success");
    } else {
      store.updateProject((proj) => {
        const count = (isStartRo ? sc.startRos.length : sc.closeRos.length) + 1;
        const roId = `RO_${roGroup.toUpperCase()}_${count}_${Date.now().toString(36).slice(-2)}`;
        proj.stations.push({
          id: roId,
          name: `${isStartRo ? "S-RO" : "C-RO"}${count}`,
          role: "ro",
          source: "user_control",
          E: Number(world.E.toFixed(3)),
          N: Number(world.N.toFixed(3)),
          locked: false
        });
        proj.legs.push({
          id: `L_RO_${roGroup}_${Date.now().toString(36)}`,
          from: anchor.id,
          to: roId,
          type: "ro_sight",
          roGroup,
          edmMode: "none",
          enabled: true
        });
      });
      this.showToast(`Placed new ${groupTitle} sighted from ${anchor.name}.`, "success");
    }

    store.updateUI({ activeTool: "select", roPickTarget: null });
    this.updateCursorStyle();
  }

  renderStationContextMenu(stn, clientX, clientY) {
    const forced = Boolean(stn.overrides?.forcedCentering);
    const project = store.getState().project;
    const stnMap = new Map(project.stations.map((s) => [s.id, s]));
    const sc = resolveStartAndCloseSetup(project, store.getState().lsa?.topology?.chainPath);
    const startStn = sc.startStation;
    const closeStn = sc.closeStation && !sc.isSameStartClose ? sc.closeStation : null;
    const connectedLegs = project.legs.filter(
      (l) => l.enabled !== false && (l.from === stn.id || l.to === stn.id)
    );

    this.contextMenuEl.innerHTML = `
      <div class="ctx-header">${stn.name} <span class="ctx-sub">${stn.source?.startsWith("smo_") ? "SMO Official" : "User Station"}</span></div>
      <button data-act="set_start">▲ Set as START Known Station</button>
      <button data-act="set_close">🏁 Set as CLOSING Known Station</button>
      <button data-act="role_weighted">△ Set as Weighted Control (±${stn.sigmaEMm || 5} mm)</button>
      <button data-act="role_traverse">● Set as New Traverse Station</button>
      <div class="ctx-sep"></div>
      ${startStn && startStn.id !== stn.id ? `<button data-act="ro_to_start">⊕ Assign as RO → START (${startStn.name})</button>` : ""}
      ${closeStn && closeStn.id !== stn.id ? `<button data-act="ro_to_close">⊕ Assign as RO → CLOSE (${closeStn.name})</button>` : ""}
      <button data-act="pick_ro_for_this">🎯 Pick RO on Map for ${stn.name}…</button>
      <div class="ctx-sep"></div>
      <button data-act="toggle_fc">${forced ? "✓ " : ""}Forced Centering on ${stn.name} (0.2 mm)</button>
      <button data-act="start_tie">↔ Connect Cross-Tie / Leg From Here</button>
      ${connectedLegs
        .map((l) => {
          const otherId = l.from === stn.id ? l.to : l.from;
          const otherName = stnMap.get(otherId)?.name || otherId;
          return `<button class="danger" data-cut-leg="${l.id}">✂ Disconnect Link ↔ ${otherName}</button>`;
        })
        .join("")}
      ${connectedLegs.length >= 2 ? `<button class="danger" data-act="disconnect_all">✂ Disconnect All (${connectedLegs.length}) Links</button>` : ""}
      <button data-act="toggle_lock">${stn.locked ? "🔓 Unlock Coordinates (Allow Drag)" : "🔒 Lock Coordinates"}</button>
      <div class="ctx-sep"></div>
      <button class="danger" data-act="delete">🗑 Delete Station</button>
    `;

    this.positionFloatingEl(this.contextMenuEl, clientX, clientY);

    this.contextMenuEl.querySelectorAll("button").forEach((btn) => {
      btn.onclick = () => {
        const cutLegId = btn.dataset.cutLeg;
        if (cutLegId) {
          this.contextMenuEl.classList.add("hidden");
          this.disconnectLegById(cutLegId);
          return;
        }
        const act = btn.dataset.act;
        this.contextMenuEl.classList.add("hidden");
        if (act === "disconnect_all") {
          store.updateProject((p) => {
            p.legs = p.legs.filter((l) => l.from !== stn.id && l.to !== stn.id);
          }, { reason: "all_station_legs_disconnected" });
          this.showToast(`Disconnected all links from ${stn.name} (station kept on map).`, "info");
          return;
        }
        if (act === "set_start") {
          store.setControlStationRole(stn.id, "start");
          this.showToast(`${stn.name} designated as START Known Station.`, "success");
        } else if (act === "set_close") {
          store.setControlStationRole(stn.id, "close");
          this.showToast(`${stn.name} designated as CLOSING Known Station.`, "success");
        } else if (act === "role_weighted") {
          store.updateProject((p) => {
            const s = p.stations.find((x) => x.id === stn.id);
            if (s) {
              s.role = "fixed";
              s.weighted = true;
              s.sigmaEMm = s.sigmaEMm || 5.0;
              s.sigmaNMm = s.sigmaNMm || 5.0;
            }
          });
        } else if (act === "role_traverse") {
          store.updateProject((p) => {
            const s = p.stations.find((x) => x.id === stn.id);
            if (s) {
              s.role = "traverse";
              delete s.controlRole;
              if (s.source?.startsWith("smo_")) s.source = "user_traverse";
              s.locked = false;
            }
          });
        } else if (act === "ro_to_start" && startStn) {
          if (stn.role === "traverse") {
            store.updateProject((p) => {
              const s = p.stations.find((x) => x.id === stn.id);
              if (s) s.role = "ro";
            });
          }
          store.linkRoToSetup(startStn.id, stn.id, "start");
          this.showToast(`Linked ${stn.name} as START RO → ${startStn.name}.`, "success");
        } else if (act === "ro_to_close" && closeStn) {
          if (stn.role === "traverse") {
            store.updateProject((p) => {
              const s = p.stations.find((x) => x.id === stn.id);
              if (s) s.role = "ro";
            });
          }
          store.linkRoToSetup(closeStn.id, stn.id, "close");
          this.showToast(`Linked ${stn.name} as CLOSING RO → ${closeStn.name}.`, "success");
        } else if (act === "pick_ro_for_this") {
          const isClose = closeStn?.id === stn.id;
          if (stn.role !== "fixed") store.setControlStationRole(stn.id, isClose ? "close" : "start");
          store.updateUI({
            activeTool: "pick_control_or_ro",
            roPickTarget: { kind: isClose ? "close_ro" : "start_ro", anchorId: stn.id }
          });
          this.updateCursorStyle();
          this.showToast(`Tap any SMO marker or map location to add an RO for ${stn.name}.`, "info");
        } else if (act === "toggle_fc") {
          store.updateProject((p) => {
            const s = p.stations.find((x) => x.id === stn.id);
            if (s) {
              s.overrides = { ...(s.overrides || {}), forcedCentering: !forced };
            }
          });
        } else if (act === "start_tie") {
          store.updateUI({ activeTool: "add_crosstie", pendingTieFromId: stn.id, selectedStationId: stn.id });
          this.updateCursorStyle();
          this.showToast(`Click target station to complete sightline from ${stn.name}.`, "info");
        } else if (act === "toggle_lock") {
          store.updateProject((p) => {
            const s = p.stations.find((x) => x.id === stn.id);
            if (s) s.locked = !s.locked;
          });
        } else if (act === "delete") {
          this.deleteSelectedEntity();
        }
      };
    });
  }

  renderLegContextMenu(leg, clientX, clientY) {
    const stnMap = new Map(store.getState().project.stations.map((s) => [s.id, s]));
    const a = stnMap.get(leg.from)?.name || leg.from;
    const b = stnMap.get(leg.to)?.name || leg.to;

    this.contextMenuEl.innerHTML = `
      <div class="ctx-header">Leg ${a} ↔ ${b}</div>
      <button data-act="edm_recip">${leg.edmMode === "reciprocal" ? "✓ " : ""}Reciprocal EDM (Forward & Back)</button>
      <button data-act="edm_single">${leg.edmMode === "single" ? "✓ " : ""}One-Way EDM Only</button>
      <button data-act="edm_none">${leg.edmMode === "none" ? "✓ " : ""}Direction-Only Sightline (No EDM)</button>
      <div class="ctx-sep"></div>
      <button data-act="type_toggle">Switch Type (${leg.type === "crosstie" ? "Make Primary Chain" : "Make Cross-Tie"})</button>
      <button class="danger" data-act="delete">✂ Disconnect Link (${a} ↔ ${b})</button>
    `;
    this.positionFloatingEl(this.contextMenuEl, clientX, clientY);

    this.contextMenuEl.querySelectorAll("button").forEach((btn) => {
      btn.onclick = () => {
        const act = btn.dataset.act;
        this.contextMenuEl.classList.add("hidden");
        if (act.startsWith("edm_")) {
          const mode = act === "edm_recip" ? "reciprocal" : act === "edm_single" ? "single" : "none";
          store.updateProject((p) => {
            const l = p.legs.find((x) => x.id === leg.id);
            if (l) l.edmMode = mode;
          });
        } else if (act === "type_toggle") {
          store.updateProject((p) => {
            const l = p.legs.find((x) => x.id === leg.id);
            if (l) l.type = l.type === "crosstie" ? "chain" : "crosstie";
          });
        } else if (act === "delete") {
          this.deleteSelectedEntity();
        }
      };
    });
  }

  openSmoPopover(smoRec, clientX, clientY) {
    const portalUrl = connectivity.getEndpoint("smoStationPortal")?.url || "https://www.geodetic.gov.hk/";
    const state = store.getState();
    const sc = resolveStartAndCloseSetup(state.project, state.lsa?.topology?.chainPath);
    const startStn = sc.startStation;
    const closeStn = sc.closeStation && !sc.isSameStartClose ? sc.closeStation : null;

    const badgeLabel =
      smoRec.layerType === "smo_trig"
        ? "SMO TRIG"
        : smoRec.layerType === "smo_levelled_usm"
        ? "SMO LEVELLED USM"
        : smoRec.isUsm
        ? "SMO USM"
        : smoRec.layerType === "smo_bm"
        ? "SMO BM"
        : "SMO TRAVERSE";

    this.smoPopoverEl.innerHTML = `
      <div class="smo-pop-head">
        <span class="badge badge-smo">${badgeLabel}</span>
        <strong>${smoRec.stnName || smoRec.stnNo}</strong>
      </div>
      <div class="smo-pop-meta">
        <div><span>Station No:</span> <code>${smoRec.stnNo}</code></div>
        <div><span>HK1980 E / N:</span> <code>${smoRec.E.toFixed(3)} E, ${smoRec.N.toFixed(3)} N</code></div>
        ${smoRec.hkpd !== null && smoRec.hkpd !== undefined ? `<div><span>Height (HKPD):</span> <code>${Number(smoRec.hkpd).toFixed(3)} m</code></div>` : ""}
        <div><span>Monument:</span> ${smoRec.monuType || "—"}</div>
        <div><span>Locality:</span> ${smoRec.locality || "—"}</div>
      </div>
      <div class="smo-pop-section-lbl">1. Set as Occupied Known Station:</div>
      <div class="smo-pop-actions">
        <button class="btn-xs btn-primary" data-adopt="start_ctrl">▲ START Station</button>
        <button class="btn-xs btn-primary" data-adopt="close_ctrl">🏁 CLOSING Station</button>
        <button class="btn-xs" data-adopt="weighted">△ Weighted (±${smoRec.suggestedSigmaMm || 5}mm)</button>
      </div>
      <div class="smo-pop-section-lbl">2. Observe as Reference Object (RO):</div>
      <div class="smo-pop-actions">
        <button class="btn-xs btn-ro-start" data-adopt="ro_start" ${!startStn ? "disabled title='Set a START Station first'" : ""}>
          ⊕ RO → START ${startStn ? `(${startStn.name})` : "(Set Start first)"}
        </button>
        <button class="btn-xs btn-ro-close" data-adopt="ro_close" ${!closeStn ? "disabled title='Set a separate CLOSING Station first'" : ""}>
          ⊕ RO → CLOSE ${closeStn ? `(${closeStn.name})` : "(No separate Close)"}
        </button>
        <a class="smo-portal-link" href="${portalUrl}" target="_blank" rel="noopener">Open SMO Summary Portal ↗</a>
      </div>
    `;

    this.positionFloatingEl(this.smoPopoverEl, clientX, clientY);

    this.smoPopoverEl.querySelectorAll("button[data-adopt]").forEach((btn) => {
      btn.onclick = () => {
        const mode = btn.dataset.adopt;
        let id = null;
        if (mode === "start_ctrl") {
          id = store.adoptSmoStation(smoRec, "fixed", { controlRole: "start" });
          this.showToast(`Set SMO ${smoRec.stnName} as START Known Station.`, "success");
        } else if (mode === "close_ctrl") {
          id = store.adoptSmoStation(smoRec, "fixed", { controlRole: "close" });
          this.showToast(`Set SMO ${smoRec.stnName} as CLOSING Known Station.`, "success");
        } else if (mode === "weighted") {
          id = store.adoptSmoStation(smoRec, "fixed", { weighted: true });
          this.showToast(`Adopted SMO ${smoRec.stnName} as Weighted Control.`, "success");
        } else if (mode === "ro_start" && startStn) {
          id = store.adoptSmoStation(smoRec, "ro", { connectToStationId: startStn.id, roGroup: "start" });
          this.showToast(`Added SMO ${smoRec.stnName} as START RO → ${startStn.name} (${sc.startRos.length + 1} Start ROs).`, "success");
        } else if (mode === "ro_close" && closeStn) {
          id = store.adoptSmoStation(smoRec, "ro", { connectToStationId: closeStn.id, roGroup: "close" });
          this.showToast(`Added SMO ${smoRec.stnName} as CLOSING RO → ${closeStn.name} (${sc.closeRos.length + 1} Close ROs).`, "success");
        }
        if (id) store.updateUI({ selectedStationId: id, selectedSmoMarker: null });
        this.smoPopoverEl.classList.add("hidden");
      };
    });
  }

  positionFloatingEl(el, clientX, clientY) {
    el.classList.remove("hidden");
    const pad = 12;
    const w = el.offsetWidth || 240;
    const h = el.offsetHeight || 200;
    const left = Math.min(window.innerWidth - w - pad, Math.max(pad, clientX + 6));
    const top = Math.min(window.innerHeight - h - pad, Math.max(pad, clientY + 6));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }

  // --- Main Render Pipeline ---

  requestRender() {
    if (this.rafPending) return;
    this.rafPending = true;
    requestAnimationFrame(() => {
      this.rafPending = false;
      this.render();
    });
  }

  render() {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const state = store.getState();
    const { project, lsa, evaluation, ui } = state;
    const bg = project.background || {};

    // 1. Clear background
    ctx.fillStyle = "#0b1120";
    ctx.fillRect(0, 0, w, h);

    // 2. Map Tiles Underlay (HK LandsD Basemap / Aerial Imagery / OSM)
    if (bg.mode === "landsd_basemap" || bg.mode === "landsd_imagery" || bg.mode === "osm") {
      this.drawMapTilesLayer(ctx, bg);
    }

    // 3. Calibrated Site Plan / CAD Image Underlay
    if ((bg.mode === "site_image" || bg.siteImage?.alwaysOverlay) && bg.siteImage?.dataUrl) {
      imageGeoref.drawSiteImage(ctx, bg.siteImage, this);
    }

    // 4. HK1980 Coordinate Grid Lines & Labels
    this.drawCoordinateGrid(ctx, bg.mode !== "grid");

    // 5. Obstacle Polygons & Active Sketch
    if (project.layers?.showObstacles !== false || ui.activeTool === "draw_obstacle") {
      drawObstacles(ctx, project.obstacles, this.draftObstacleVertices, this);
    }

    // 6. Ghost Snapshot Comparison Overlay (Design A vs. Design B)
    if (project.layers?.showGhostSnapshot !== false && state.activeGhostSnapshotId) {
      const ghostSnap = state.snapshots.find((s) => s.id === state.activeGhostSnapshotId);
      if (ghostSnap) {
        drawGhostSnapshot(ctx, ghostSnap, project.ellipseScale, this);
      }
    }

    // 7. Live SMO Background Geodetic Control Stations
    drawSmoCatalogMarkers(ctx, state.smoCatalog, project, ui, this);

    // 8. Error Ellipses (Absolute & Relative)
    drawErrorEllipses(ctx, project, lsa, evaluation, this);

    // 9. Traverse Legs, Cross-Ties, RO Sightlines & Readouts
    drawLegsAndLabels(ctx, project, lsa, evaluation, ui, this, this.hoveredLegId);

    // 10. Stations & Deflection Angles
    drawStationsAndAngles(ctx, project, lsa, evaluation, ui, this);

    // 11. Ruler Overlay
    if (ui.activeTool === "measure" && this.measureStartWorld && this.measureEndWorld) {
      drawMeasureRuler(ctx, this.measureStartWorld, this.measureEndWorld, this);
    }

    // 12. HUD North Arrow & Metric / Ellipse Scale Bars
    drawHudScaleAndNorth(ctx, w, h, project, this);

    // Update map attribution text
    this.updateAttribution(bg.mode);
  }

  drawCoordinateGrid(ctx, subtleOverMap = false) {
    const bounds = this.getWorldBounds();
    const targetGridPx = 95;
    const rawStep = targetGridPx / this.pxPerMeter;
    const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 2000, 5000];
    let step = steps[steps.length - 1];
    for (const s of steps) {
      if (s >= rawStep) {
        step = s;
        break;
      }
    }

    const startE = Math.floor(bounds.minE / step) * step;
    const startN = Math.floor(bounds.minN / step) * step;

    ctx.save();
    ctx.lineWidth = 1;
    const minorCol = subtleOverMap ? "rgba(148, 163, 184, 0.14)" : "rgba(51, 65, 85, 0.45)";
    const majorCol = subtleOverMap ? "rgba(148, 163, 184, 0.28)" : "rgba(71, 85, 105, 0.78)";

    ctx.font = "500 10px 'JetBrains Mono', monospace";
    ctx.fillStyle = subtleOverMap ? "rgba(226, 232, 240, 0.75)" : "rgba(148, 163, 184, 0.75)";

    for (let E = startE; E <= bounds.maxE; E += step) {
      const p = this.worldToScreen(E, this.centerN);
      const isMajor = Math.round(E / step) % 5 === 0;
      ctx.strokeStyle = isMajor ? majorCol : minorCol;
      ctx.beginPath();
      ctx.moveTo(p.x, 0);
      ctx.lineTo(p.x, this.height);
      ctx.stroke();

      if (isMajor || step >= 50) {
        ctx.textAlign = "left";
        ctx.fillText(`${E}E`, p.x + 4, 14);
      }
    }

    for (let N = startN; N <= bounds.maxN; N += step) {
      const p = this.worldToScreen(this.centerE, N);
      const isMajor = Math.round(N / step) % 5 === 0;
      ctx.strokeStyle = isMajor ? majorCol : minorCol;
      ctx.beginPath();
      ctx.moveTo(0, p.y);
      ctx.lineTo(this.width, p.y);
      ctx.stroke();

      if (isMajor || step >= 50) {
        ctx.textAlign = "left";
        ctx.fillText(`${N}N`, 6, p.y - 4);
      }
    }
    ctx.restore();
  }

  drawMapTilesLayer(ctx, bg) {
    const bounds = this.getWorldBounds();
    const mpp = 1.0 / this.pxPerMeter;
    const centerWgs = hk1980ToWgs84(this.centerE, this.centerN);
    const maxZ = bg.mode === "osm" ? 19 : 20;
    const z = Math.min(maxZ, metersPerPixelToZoom(mpp, centerWgs.lat));

    const nwWgs = hk1980ToWgs84(bounds.minE, bounds.maxN);
    const seWgs = hk1980ToWgs84(bounds.maxE, bounds.minN);

    const tMin = lonLatToTileXY(nwWgs.lon, nwWgs.lat, z);
    const tMax = lonLatToTileXY(seWgs.lon, seWgs.lat, z);

    // Safety cap against huge tile loops
    if ((tMax.x - tMin.x + 1) * (tMax.y - tMin.y + 1) > 80) return;

    ctx.save();
    ctx.globalAlpha = Math.max(0.15, Math.min(1.0, Number(bg.tileOpacity ?? 0.82)));

    let anyTileDrawn = false;
    let allPrimaryFailed = true;

    for (let tx = tMin.x; tx <= tMax.x; tx++) {
      for (let ty = tMin.y; ty <= tMax.y; ty++) {
        const tb = tileXYToBoundsHK1980(tx, ty, z);
        const tl = this.worldToScreen(tb.minE, tb.maxN);
        const br = this.worldToScreen(tb.maxE, tb.minN);
        const dw = br.x - tl.x + 0.6;
        const dh = br.y - tl.y + 0.6;

        const entry = tileService.getTileEntry(bg.mode, z, tx, ty, bg.labelLang || "en");
        if (entry.status !== "error") {
          allPrimaryFailed = false;
        }
        if (entry.status === "ready" && entry.img) {
          ctx.drawImage(entry.img, tl.x, tl.y, dw, dh);
          anyTileDrawn = true;
        }

        // Optional LandsD place-name labels overlay on top of Basemap or Aerial Imagery
        if (bg.showLabelsOverlay && (bg.mode === "landsd_basemap" || bg.mode === "landsd_imagery")) {
          const lblImg = tileService.getTile("landsd_labels", z, tx, ty, bg.labelLang || "en");
          if (lblImg) {
            ctx.drawImage(lblImg, tl.x, tl.y, dw, dh);
          }
        }
      }
    }

    // Automatic seamless fallback to OSM if LandsD tiles failed (e.g. outside HK or maintenance)
    if (!anyTileDrawn && allPrimaryFailed && bg.mode === "landsd_basemap") {
      const osmZ = Math.min(19, z);
      const oMin = lonLatToTileXY(nwWgs.lon, nwWgs.lat, osmZ);
      const oMax = lonLatToTileXY(seWgs.lon, seWgs.lat, osmZ);
      for (let ox = oMin.x; ox <= oMax.x; ox++) {
        for (let oy = oMin.y; oy <= oMax.y; oy++) {
          const ob = tileXYToBoundsHK1980(ox, oy, osmZ);
          const otl = this.worldToScreen(ob.minE, ob.maxN);
          const obr = this.worldToScreen(ob.maxE, ob.minN);
          const osmImg = tileService.getTile("osm", osmZ, ox, oy);
          if (osmImg) {
            ctx.drawImage(osmImg, otl.x, otl.y, obr.x - otl.x + 0.6, obr.y - otl.y + 0.6);
            anyTileDrawn = true;
          }
        }
      }
    }
    ctx.restore();
    return anyTileDrawn;
  }

  updateAttribution(mode) {
    if (!this.attributionEl) return;
    if (mode === "landsd_basemap") {
      this.attributionEl.textContent =
        connectivity.getEndpoint("landsdBasemap")?.attribution || "© Map from Lands Department, HKSAR";
    } else if (mode === "landsd_imagery") {
      this.attributionEl.textContent =
        connectivity.getEndpoint("landsdImagery")?.attribution ||
        "© Aerial Photograph from Lands Department, HKSAR";
    } else if (mode === "osm") {
      this.attributionEl.textContent = "© OpenStreetMap contributors";
    } else if (mode === "site_image") {
      this.attributionEl.textContent = "HK1980 Grid · Calibrated Site Plan Overlay";
    } else {
      this.attributionEl.textContent = "HK1980 Local Coordinate Grid (EPSG:2326)";
    }
  }
}
