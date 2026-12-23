/**
 * Connectivity & Dynamic API Endpoint Registry Manager
 * Loads `config/api-registry.json`, applies user overrides from `localStorage`,
 * monitors browser `online`/`offline` events, performs endpoint health probes,
 * and triggers instant live re-sync callbacks whenever internet connectivity returns.
 */

const REGISTRY_OVERRIDES_KEY = "hk_traverse_api_overrides_v2";

const DEFAULT_FALLBACK_REGISTRY = {
  version: "1.0.0",
  refreshPolicy: {
    csdiTtlMinutes: 60,
    tileCacheMaxEntries: 800,
    requestTimeoutMs: 6000,
    viewportDebounceMs: 320,
    healthCheckIntervalMs: 45000
  },
  endpoints: {
    landsdBasemap: {
      name: "HK LandsD Topographic Basemap",
      urlTemplate: "https://mapapi.hkmapservice.gov.hk/gs/api/v1.0.0/xyz/basemap/{sr}/{z}/{x}/{y}.png",
      defaultSr: "WGS84",
      attribution: "© Map from Lands Department, HKSAR",
      enabled: true
    },
    landsdImagery: {
      name: "HK LandsD Aerial Imagery",
      urlTemplate: "https://mapapi.hkmapservice.gov.hk/gs/api/v1.0.0/xyz/imagery/{sr}/{z}/{x}/{y}.png",
      defaultSr: "WGS84",
      attribution: "© Aerial Photograph from Lands Department, HKSAR",
      enabled: true
    },
    landsdLabels: {
      name: "HK LandsD Map Labels Overlay",
      urlTemplate: "https://mapapi.hkmapservice.gov.hk/gs/api/v1.0.0/xyz/label/hk/{lang}/{sr}/{z}/{x}/{y}.png",
      defaultLang: "en",
      defaultSr: "WGS84",
      attribution: "© Lands Department, HKSAR",
      enabled: true
    },
    osmBasemap: {
      name: "OpenStreetMap Standard (Fallback)",
      urlTemplate: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      attribution: "© OpenStreetMap contributors",
      enabled: true
    },
    csdiGeodeticWfs: {
      name: "SMO Geodetic Survey Control Station Database (Trig / Traverse / USM / BM)",
      featureServerUrl: "https://portal.csdi.gov.hk/server/rest/services/common/landsd_rcd_1637226129981_91080/FeatureServer",
      restUrl: "https://portal.csdi.gov.hk/server/rest/services/common/landsd_rcd_1637226129981_91080/MapServer",
      wfsUrl: "https://portal.csdi.gov.hk/server/services/common/landsd_rcd_1637226129981_91080/MapServer/WFSServer",
      layers: {
        trig: { wfsTypeName: "csdi:Trig_point", restLayerId: 0, label: "Trigonometrical Stations" },
        traverse: { wfsTypeName: "csdi:Traverse_point", restLayerId: 1, label: "Traverse Stations & USMs (Main/Minor)" },
        bm: { wfsTypeName: "csdi:BM_point", restLayerId: 2, label: "Bench Marks & Levelled USMs" }
      },
      enabled: true
    },
    smoSatRefCsv: {
      name: "SMO SatRef Reference Stations CSV",
      url: "https://www.geodetic.gov.hk/common/data/pdf/SatRef_Coord.csv",
      enabled: true
    },
    landsdLocationSearch: {
      name: "HK LandsD Location Search API",
      urlTemplate: "https://www.map.gov.hk/gs/api/v1.0.0/locationSearch?q={query}",
      enabled: true
    },
    smoTransformApi: {
      name: "SMO Geodetic Coordinate Transformation API",
      url: "https://www.geodetic.gov.hk/transform/v2/",
      enabled: true
    },
    smoStationPortal: {
      name: "SMO Geodetic Control Station Summary Portal",
      url: "https://www.geodetic.gov.hk/en/gi/control_station.htm"
    }
  }
};

class ConnectivityManager {
  constructor() {
    this.registry = JSON.parse(JSON.stringify(DEFAULT_FALLBACK_REGISTRY));
    this.online = typeof navigator !== "undefined" ? navigator.onLine : true;
    this.reconnectCallbacks = new Set();
    this.statusListeners = new Set();
    this.endpointHealth = {}; // key -> { status: 'unknown'|'ok'|'error', latencyMs, checkedAt, detail }
    this.healthTimer = null;
  }

  async init() {
    // 1. Over HTTP/HTTPS (GitHub Pages / local server), fetch latest config/api-registry.json first for rapid live updates;
    //    on file:// (standalone or local double-click) or offline failure, use inline registry immediately without CORS errors.
    const fallbackReg =
      (typeof window !== "undefined" && window.__INLINE_API_REGISTRY__) || DEFAULT_FALLBACK_REGISTRY;

    if (typeof window !== "undefined" && window.location && window.location.protocol !== "file:") {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 2500);
        const resp = await fetch("./config/api-registry.json", { cache: "no-cache", signal: ctrl.signal });
        clearTimeout(timer);
        if (resp.ok) {
          const json = await resp.json();
          this.registry = this.mergeOverrides(json);
        } else {
          this.registry = this.mergeOverrides(fallbackReg);
        }
      } catch (_) {
        this.registry = this.mergeOverrides(fallbackReg);
      }
    } else {
      this.registry = this.mergeOverrides(fallbackReg);
    }

    // 2. Wire browser online / offline events for immediate reaction
    if (typeof window !== "undefined") {
      window.addEventListener("online", () => this.handleOnlineTransition(true));
      window.addEventListener("offline", () => this.handleOnlineTransition(false));
    }

    // 3. Periodic background health check while online
    const interval = this.registry.refreshPolicy?.healthCheckIntervalMs || 45000;
    if (typeof window !== "undefined") {
      this.healthTimer = window.setInterval(() => {
        if (navigator.onLine) {
          this.checkOnlineReachability();
        }
      }, interval);
    }

    return this.registry;
  }

  mergeOverrides(baseRegistry) {
    const merged = JSON.parse(JSON.stringify(baseRegistry));
    try {
      const raw = localStorage.getItem(REGISTRY_OVERRIDES_KEY);
      if (!raw) return merged;
      const overrides = JSON.parse(raw);
      for (const [key, val] of Object.entries(overrides)) {
        if (merged.endpoints[key]) {
          merged.endpoints[key] = { ...merged.endpoints[key], ...val };
        }
      }
    } catch (_) {
      // ignore malformed overrides
    }
    return merged;
  }

  saveEndpointOverride(endpointKey, patch) {
    try {
      const raw = localStorage.getItem(REGISTRY_OVERRIDES_KEY);
      const overrides = raw ? JSON.parse(raw) : {};
      overrides[endpointKey] = { ...(overrides[endpointKey] || {}), ...patch };
      localStorage.setItem(REGISTRY_OVERRIDES_KEY, JSON.stringify(overrides));
      if (this.registry.endpoints[endpointKey]) {
        this.registry.endpoints[endpointKey] = {
          ...this.registry.endpoints[endpointKey],
          ...patch
        };
      }
      this.emitStatus();
      this.triggerReconnectSync("config_updated");
    } catch (e) {
      console.warn("Failed to save API override:", e);
    }
  }

  resetEndpointOverrides() {
    localStorage.removeItem(REGISTRY_OVERRIDES_KEY);
    return this.init().then(() => {
      this.emitStatus();
      this.triggerReconnectSync("config_reset");
    });
  }

  getEndpoint(key) {
    return this.registry.endpoints[key];
  }

  getRefreshPolicy() {
    return this.registry.refreshPolicy;
  }

  onReconnect(cb) {
    this.reconnectCallbacks.add(cb);
    return () => this.reconnectCallbacks.delete(cb);
  }

  onStatusChange(cb) {
    this.statusListeners.add(cb);
    return () => this.statusListeners.delete(cb);
  }

  emitStatus() {
    const snapshot = {
      online: this.online,
      endpointHealth: { ...this.endpointHealth },
      registry: this.registry
    };
    for (const cb of this.statusListeners) {
      try {
        cb(snapshot);
      } catch (_) {}
    }
  }

  async handleOnlineTransition(isOnline) {
    const wasOffline = !this.online;
    this.online = isOnline;
    this.emitStatus();

    if (isOnline && wasOffline) {
      // Refresh api-registry.json first in case endpoint config was updated remotely
      try {
        const resp = await fetch("./config/api-registry.json", { cache: "no-store" });
        if (resp.ok) {
          const fresh = await resp.json();
          this.registry = this.mergeOverrides(fresh);
        }
      } catch (_) {}

      this.triggerReconnectSync("network_reconnected");
    }
  }

  triggerReconnectSync(reason = "manual") {
    for (const cb of this.reconnectCallbacks) {
      try {
        cb(reason);
      } catch (e) {
        console.warn("Reconnect callback error:", e);
      }
    }
  }

  async checkOnlineReachability() {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      this.online = false;
      this.emitStatus();
      return false;
    }
    this.online = true;
    this.emitStatus();
    return true;
  }

  /**
   * Actively tests reachability & latency of LandsD Map Tiles, SMO CSDI WFS, and Location Search.
   */
  async probeAllEndpoints() {
    const probes = [
      {
        key: "landsdBasemap",
        testFn: () =>
          this.probeImageTile(
            this.getEndpoint("landsdBasemap")
              .urlTemplate.replace("{sr}", "WGS84")
              .replace("{z}", "13")
              .replace("{x}", "6693")
              .replace("{y}", "3573")
          )
      },
      {
        key: "landsdImagery",
        testFn: () =>
          this.probeImageTile(
            this.getEndpoint("landsdImagery")
              .urlTemplate.replace("{sr}", "WGS84")
              .replace("{z}", "13")
              .replace("{x}", "6693")
              .replace("{y}", "3573")
          )
      },
      {
        key: "csdiGeodeticWfs",
        testFn: () =>
          this.probeFetch(
            `${this.getEndpoint("csdiGeodeticWfs").wfsUrl}?service=WFS&request=GetCapabilities`
          )
      },
      {
        key: "landsdLocationSearch",
        testFn: () =>
          this.probeFetch(
            this.getEndpoint("landsdLocationSearch").urlTemplate.replace("{query}", "Star%20Ferry")
          )
      },
      {
        key: "osmBasemap",
        testFn: () =>
          this.probeImageTile(
            this.getEndpoint("osmBasemap")
              .urlTemplate.replace("{z}", "13")
              .replace("{x}", "6693")
              .replace("{y}", "3573")
          )
      }
    ];

    await Promise.all(
      probes.map(async ({ key, testFn }) => {
        const t0 = performance.now();
        try {
          await testFn();
          this.endpointHealth[key] = {
            status: "ok",
            latencyMs: Math.round(performance.now() - t0),
            checkedAt: new Date().toISOString()
          };
        } catch (err) {
          this.endpointHealth[key] = {
            status: "error",
            latencyMs: Math.round(performance.now() - t0),
            checkedAt: new Date().toISOString(),
            detail: err?.message || "Unreachable"
          };
        }
      })
    );

    this.emitStatus();
    return this.endpointHealth;
  }

  probeImageTile(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const timer = setTimeout(() => {
        img.src = "";
        reject(new Error("Timeout"));
      }, 5500);
      img.onload = () => {
        clearTimeout(timer);
        resolve(true);
      };
      img.onerror = () => {
        clearTimeout(timer);
        reject(new Error("Tile load failed"));
      };
      img.src = `${url}${url.includes("?") ? "&" : "?"}_t=${Date.now()}`;
    });
  }

  async probeFetch(url) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5500);
    try {
      const resp = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return true;
    } finally {
      clearTimeout(timer);
    }
  }
}

export const connectivity = new ConnectivityManager();
