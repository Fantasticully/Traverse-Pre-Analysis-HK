/**
 * Application Bootstrap & Module Wiring
 * Mounts the Canvas, Toolbar, Sidebars, Bottom Drawer, and API Modal IMMEDIATELY & SYNCHRONOUSLY
 * so all buttons, templates, and map rendering respond instantaneously even offline or via file://,
 * then initializes background live SMO WFS & connectivity services asynchronously.
 */

import { store } from "./state/store.js";
import { connectivity } from "./services/connectivity.js";
import { csdiService } from "./services/csdi-service.js";
import { CanvasWorkspace } from "./renderer/canvas-view.js";
import { initToolbar } from "./ui/toolbar.js";
import { initSidebars } from "./ui/sidebar-config.js";
import { initBottomDrawer } from "./ui/station-table.js";
import { initApiSettingsModal } from "./ui/api-settings.js";
import { initHelpAndGuide } from "./ui/help-guide.js";

function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.25s";
    setTimeout(() => el.remove(), 260);
  }, 3800);
}

function bootstrap() {
  // 1. Mount interactive HK1980 Grid & Map Tile Canvas synchronously
  const canvasWorkspace = new CanvasWorkspace(
    document.getElementById("traverse-canvas"),
    document.getElementById("cursor-coords-readout"),
    document.getElementById("map-attribution"),
    document.getElementById("canvas-context-menu"),
    document.getElementById("smo-station-popover"),
    showToast
  );

  // 2. Initialize API Settings Modal, Top Toolbar, Left/Right Sidebars & Bottom Table immediately
  const openApiModal = initApiSettingsModal(canvasWorkspace, showToast);
  initToolbar(canvasWorkspace, openApiModal, showToast);
  initSidebars(canvasWorkspace, showToast);
  initBottomDrawer(canvasWorkspace, showToast);
  initHelpAndGuide();

  // 3. Re-render canvas whenever store state updates
  store.subscribe(() => {
    canvasWorkspace.requestRender();
  });

  // 4. Notify user on live network transitions
  window.addEventListener("online", () => {
    showToast("Internet connected — syncing live SMO geodetic stations & map tiles.", "success");
  });
  window.addEventListener("offline", () => {
    showToast("Offline mode — using cached SMO geodetic stations & local HK1980 grid.", "warn");
  });

  // 5. Hydrate external API registry & live SMO CSDI services asynchronously without blocking UI
  (async () => {
    try {
      await connectivity.init();
      canvasWorkspace.requestRender(); // trigger map tiles with hydrated registry
    } catch (e) {
      console.warn("Connectivity init fallback:", e);
    }

    try {
      await csdiService.init();
      if (connectivity.online && store.getState().project.controlSourceMode !== "self") {
        csdiService.scheduleViewportSync(canvasWorkspace.getWorldBounds());
      }
    } catch (e) {
      console.warn("CSDI init fallback:", e);
    }
  })();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap);
} else {
  bootstrap();
}
