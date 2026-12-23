/**
 * Live APIs & Data Sources Management Modal
 * Allows surveyors to inspect live connectivity & latency of all Hong Kong LandsD / SMO CSDI / OSM APIs,
 * override endpoint URLs if government service versions update, clear local IndexedDB caches,
 * and trigger immediate live synchronization.
 */

import { connectivity } from "../services/connectivity.js";
import { tileService } from "../services/tile-service.js";
import { csdiService } from "../services/csdi-service.js";
import { store } from "../state/store.js";

export function initApiSettingsModal(canvasWorkspace, showToast) {
  const modal = document.getElementById("api-settings-modal");
  const closeBtn = document.getElementById("btn-close-api-modal");
  const testAllBtn = document.getElementById("btn-probe-all-apis");
  const resetBtn = document.getElementById("btn-reset-api-defaults");
  const clearCacheBtn = document.getElementById("btn-clear-all-caches");

  const openModal = () => {
    renderApiEndpointsList();
    modal.classList.remove("hidden");
  };

  closeBtn.addEventListener("click", () => modal.classList.add("hidden"));
  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.classList.add("hidden");
  });

  testAllBtn.addEventListener("click", async () => {
    testAllBtn.disabled = true;
    testAllBtn.textContent = "Testing Live Endpoints…";
    await connectivity.probeAllEndpoints();
    renderApiEndpointsList();
    testAllBtn.disabled = false;
    testAllBtn.textContent = "⚡ Test All Live APIs";
    showToast("Completed live API reachability and latency check.", "info");
  });

  resetBtn.addEventListener("click", async () => {
    await connectivity.resetEndpointOverrides();
    renderApiEndpointsList();
    showToast("Restored default LandsD & SMO CSDI API endpoints.", "success");
  });

  clearCacheBtn.addEventListener("click", async () => {
    await Promise.all([tileService.clearCache(), csdiService.clearCache()]);
    await csdiService.syncViewport(canvasWorkspace.getWorldBounds(), { forceNetwork: true });
    showToast("Cleared local tile & SMO IndexedDB caches and re-synced live data.", "success");
  });

  connectivity.onStatusChange(() => {
    if (!modal.classList.contains("hidden")) {
      renderApiEndpointsList();
    }
    store.updateConnectivity({ online: connectivity.online });
  });

  return openModal;
}

function renderApiEndpointsList() {
  const container = document.getElementById("api-endpoints-list");
  const endpoints = connectivity.registry?.endpoints || {};
  const health = connectivity.endpointHealth || {};

  const editableKeys = [
    { key: "csdiGeodeticWfs", field: "wfsUrl", desc: "Real-time SMO Trig, Traverse & Benchmark WFS stream" },
    { key: "landsdBasemap", field: "urlTemplate", desc: "Official HK LandsD Topographic XYZ Tiles (mapapi.hkmapservice.gov.hk)" },
    { key: "landsdImagery", field: "urlTemplate", desc: "Official HK LandsD Orthophoto Aerial Imagery XYZ Tiles" },
    { key: "landsdLabels", field: "urlTemplate", desc: "Bilingual EN/TC/SC Place & Street Name Overlay Tiles" },
    { key: "landsdLocationSearch", field: "urlTemplate", desc: "Hong Kong Building, Lot & Street Location Search API" },
    { key: "smoTransformApi", field: "url", desc: "SMO HK1980 Grid ↔ WGS84 Transformation Cross-Check API" },
    { key: "osmBasemap", field: "urlTemplate", desc: "Global OpenStreetMap Tile Fallback" }
  ];

  container.innerHTML = editableKeys
    .map(({ key, field, desc }) => {
      const ep = endpoints[key] || {};
      const h = health[key];
      const statusBadge = !h
        ? `<span class="badge">Not Probed</span>`
        : h.status === "ok"
        ? `<span class="badge status-pass">LIVE · ${h.latencyMs} ms</span>`
        : `<span class="badge status-warn" title="${h.detail || ""}">Fallback / Offline</span>`;

      return `
      <div class="api-row">
        <div class="api-row-head">
          <div>
            <strong>${ep.name || key}</strong>
            <div class="api-desc">${desc}</div>
          </div>
          ${statusBadge}
        </div>
        <div class="api-row-edit">
          <input class="api-url-input mono" data-ep-key="${key}" data-ep-field="${field}" value="${ep[field] || ""}" />
          <button class="btn-xs btn-primary" data-save-ep="${key}" data-ep-field="${field}">Update</button>
        </div>
      </div>`;
    })
    .join("");

  container.querySelectorAll("[data-save-ep]").forEach((btn) => {
    btn.onclick = () => {
      const key = btn.dataset.saveEp;
      const field = btn.dataset.epField;
      const inp = container.querySelector(`input[data-ep-key="${key}"]`);
      if (inp && inp.value.trim()) {
        connectivity.saveEndpointOverride(key, { [field]: inp.value.trim() });
        btn.textContent = "Saved ✓";
        setTimeout(() => (btn.textContent = "Update"), 1200);
      }
    };
  });
}
