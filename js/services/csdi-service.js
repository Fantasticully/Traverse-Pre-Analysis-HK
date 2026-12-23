/**
 * Hong Kong LandsD Survey & Mapping Office (SMO) Geodetic Control Station Service
 *
 * Connects to the official CSDI Geodetic Survey Control Station Database
 * (`landsd_rcd_1637226129981_91080`), covering ALL ~6,000 GeoInfo Map stations:
 * - Trigonometrical Stations (`csdi:Trig_point`)
 * - Main & Minor Traverse Stations + Urban Survey Marks / USMs (`csdi:Traverse_point`, e.g., 4077.01, 5177.010)
 * - Bench Marks & Levelled USMs (`csdi:BM_point`)
 *
 * Multi-Protocol Resilient Architecture:
 * 1. Official CSDI ArcGIS REST FeatureServer (`/server/rest/services/.../FeatureServer/{id}/query`)
 * 2. Official CSDI ArcGIS REST MapServer (`/server/rest/services/.../MapServer/{id}/query`)
 * 3. Official CSDI OGC WFS 2.0.0 / 1.0.0 (`/server/services/.../MapServer/WFSServer` with `csdi:` namespace
 *    andGetCapabilities auto-discovery, paginated `startIndex` / `count`)
 *
 * Includes exact SMO `STN_NO` decimal-precision restoration (so IEEE-754 Double `5177.01` in 5000-series
 * Minor Traverse / USM displays accurately as `5177.010`, and `4077.01` in 4000-series displays as `4077.01`).
 */

import { connectivity } from "./connectivity.js";
import { store } from "../state/store.js";
import { wgs84ToHk1980, isWithinHongKongGrid } from "../engine/projection.js";

const IDB_NAME = "hk_traverse_smo_stations_v4";
const IDB_STORE = "stations";

const HK_FULL_BBOX = {
  minE: 798000,
  minN: 799000,
  maxE: 868000,
  maxN: 849000
};

/**
 * Restores official LandsD SMO trailing zero conventions stripped when `STN_NO` is stored as a JSON float (`Double`):
 * - Main Traverse / USM series (1000-1999, 4000-4999, 7000-7999 with decimals): 2 decimal places (e.g., `4077.01`, `1104.10`)
 * - Minor Traverse / USM series (2000-3999, 5000-6999, 8000-9999 with decimals): 3 decimal places (e.g., `5177.010`, `2108.014`)
 * - Integer Trig / BM IDs (e.g., `86`, `201045`) or 1-decimal re-valued BMs (e.g., `20013.1`): preserved as-is.
 */
export function formatSmoStationNumber(rawVal, layerType = "smo_traverse") {
  const str = String(rawVal ?? "").trim();
  if (!str) return "";
  if (!/^\d+(\.\d+)?$/.test(str)) return str;

  const num = Number(str);
  if (!Number.isFinite(num)) return str;

  if (layerType === "smo_traverse" && str.includes(".")) {
    const intPart = Math.floor(num);
    const decimals = (str.split(".")[1] || "").length;
    const isMinorSeries =
      (intPart >= 2000 && intPart < 4000) ||
      (intPart >= 5000 && intPart < 7000) ||
      (intPart >= 8000 && intPart < 10000);
    const isMainSeries =
      (intPart >= 1000 && intPart < 2000) ||
      (intPart >= 4000 && intPart < 5000) ||
      (intPart >= 7000 && intPart < 8000);

    if (isMinorSeries && decimals < 3) {
      return num.toFixed(3);
    }
    if (isMainSeries && decimals < 2) {
      return num.toFixed(2);
    }
  }
  return str;
}

class CsdiGeodeticService {
  constructor() {
    this.activeAbort = null;
    this.debounceTimer = null;
    this.lastViewportBbox = null;
    this.dbPromise = null;
    this.discoveredLayers = null; // Array of { key, layerType, restLayerId, wfsTypeName, activeRestBase }
    this.discoveryPromise = null;
    this.fullHkSyncedThisSession = false;

    connectivity.onReconnect(() => {
      this.discoveredLayers = null;
      if (this.lastViewportBbox) {
        this.syncViewport(this.lastViewportBbox, { forceNetwork: true, includeAllZooms: true });
      }
      if (!this.fullHkSyncedThisSession) {
        this.syncAllHongKong({ includeBm: true }).catch(() => {});
      }
    });
  }

  async init() {
    // 1. Hydrate cached SMO stations from IndexedDB immediately
    const cached = await this.loadAllFromCache();
    if (cached.length > 0) {
      store.mergeSmoStations(cached, "cache");
      store.updateConnectivity({
        smoSyncState: connectivity.online ? "idle" : "cached"
      });
    }

    // 2. When online, automatically preload the ENTIRE Hong Kong SMO database (~6,000 Trig + Traverse/USM + BM points)
    //    in the background so USMs like 4077.01, 5177.010, Trigs, and BMs across all 18 districts are immediately available!
    if (connectivity.online && cached.length < 3000) {
      setTimeout(() => {
        this.syncAllHongKong({ includeBm: true }).catch(() => {});
      }, 400);
    }
  }

  openDb() {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === "undefined") return Promise.resolve(null);

    this.dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          try {
            const db = req.result;
            if (!db.objectStoreNames.contains(IDB_STORE)) {
              db.createObjectStore(IDB_STORE, { keyPath: "smoKey" });
            }
          } catch (_) {}
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
    return this.dbPromise;
  }

  async loadAllFromCache() {
    const db = await this.openDb();
    if (!db) return [];
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, "readonly");
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      } catch (_) {
        resolve([]);
      }
    });
  }

  async saveToCache(records) {
    const db = await this.openDb();
    if (!db || !records.length) return;
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const os = tx.objectStore(IDB_STORE);
      for (const rec of records) {
        if (rec.smoKey) os.put(rec);
      }
    } catch (_) {}
  }

  async clearCache() {
    this.fullHkSyncedThisSession = false;
    const db = await this.openDb();
    if (!db) return;
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).clear();
        tx.oncomplete = resolve;
        tx.onerror = resolve;
      } catch (_) {
        resolve();
      }
    });
  }

  /**
   * Auto-discovers ALL sub-layers from FeatureServer (`?f=json`), MapServer (`?f=json`),
   * or WFS (`GetCapabilities`), classifying each into `smo_trig`, `smo_traverse` (incl. USMs), or `smo_bm`.
   */
  async ensureLayerMetadata(ep) {
    if (this.discoveredLayers) return this.discoveredLayers;
    if (this.discoveryPromise) return this.discoveryPromise;

    const restCandidates = [
      ep.featureServerUrl,
      ep.restUrl,
      // Auto-upgrade legacy non-/rest/ URL if present
      ep.restUrl?.includes("/server/services/")
        ? ep.restUrl.replace("/server/services/", "/server/rest/services/")
        : null
    ].filter(Boolean);

    const buildFallbackList = (restBase = restCandidates[0] || null) => [
      {
        key: "trig",
        layerType: "smo_trig",
        restLayerId: ep.layers?.trig?.restLayerId ?? 0,
        wfsTypeName: ep.layers?.trig?.wfsTypeName || "csdi:Trig_point",
        restBase
      },
      {
        key: "traverse",
        layerType: "smo_traverse",
        restLayerId: ep.layers?.traverse?.restLayerId ?? 1,
        wfsTypeName: ep.layers?.traverse?.wfsTypeName || "csdi:Traverse_point",
        restBase
      },
      {
        key: "bm",
        layerType: "smo_bm",
        restLayerId: ep.layers?.bm?.restLayerId ?? 2,
        wfsTypeName: ep.layers?.bm?.wfsTypeName || "csdi:BM_point",
        restBase
      }
    ];

    if (!connectivity.online) {
      return buildFallbackList();
    }

    this.discoveryPromise = (async () => {
      // 1. Try ArcGIS REST FeatureServer & MapServer `?f=json`
      for (const baseUrl of restCandidates) {
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 5000);
          const resp = await fetch(`${baseUrl}?f=json`, { signal: ctrl.signal });
          clearTimeout(timer);
          if (resp.ok) {
            const meta = await resp.json();
            if (Array.isArray(meta?.layers) && meta.layers.length > 0) {
              const discovered = meta.layers.map((lyr) => {
                const rawName = String(lyr.name || "").trim();
                const nm = rawName.toLowerCase();
                let layerType = "smo_traverse";
                let key = "traverse";
                if (nm.includes("trig")) {
                  layerType = "smo_trig";
                  key = "trig";
                } else if (nm.includes("bm") || nm.includes("bench")) {
                  layerType = "smo_bm";
                  key = "bm";
                } else {
                  // Covers Traverse_point, USM, Urban Survey Mark, etc.
                  layerType = "smo_traverse";
                  key = "traverse";
                }
                const wfsName = rawName.includes(":") ? rawName : `csdi:${rawName}`;
                return {
                  key,
                  layerType,
                  restLayerId: lyr.id,
                  wfsTypeName: wfsName,
                  bareTypeName: rawName,
                  restBase: baseUrl
                };
              });
              this.discoveredLayers = discovered;
              return discovered;
            }
          }
        } catch (_) {}
      }

      // 2. Fallback: Discover exact WFS `<Name>csdi:...</Name>` from WFS GetCapabilities
      if (ep.wfsUrl) {
        try {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 5000);
          const resp = await fetch(`${ep.wfsUrl}?service=WFS&request=GetCapabilities`, { signal: ctrl.signal });
          clearTimeout(timer);
          if (resp.ok) {
            const xml = await resp.text();
            const matches = Array.from(xml.matchAll(/<(?:\w+:)?FeatureType[^>]*>[\s\S]*?<(?:\w+:)?Name>([^<]+)<\/(?:\w+:)?Name>/gi));
            if (matches.length > 0) {
              const wfsDiscovered = matches.map((m, idx) => {
                const fullType = m[1].trim();
                const nm = fullType.toLowerCase();
                const layerType = nm.includes("trig")
                  ? "smo_trig"
                  : nm.includes("bm") || nm.includes("bench")
                  ? "smo_bm"
                  : "smo_traverse";
                const key = layerType === "smo_trig" ? "trig" : layerType === "smo_bm" ? "bm" : "traverse";
                return {
                  key,
                  layerType,
                  restLayerId: idx,
                  wfsTypeName: fullType,
                  bareTypeName: fullType.split(":").pop(),
                  restBase: null
                };
              });
              this.discoveredLayers = wfsDiscovered;
              return wfsDiscovered;
            }
          }
        } catch (_) {}
      }

      return buildFallbackList();
    })();

    const out = await this.discoveryPromise;
    this.discoveryPromise = null;
    return out;
  }

  /**
   * Force-loads ALL ~6,000 SMO control stations (Trig + Main/Minor Traverse + USMs + Bench Marks)
   * across the ENTIRE territory of Hong Kong using paginated REST or WFS requests.
   */
  async syncAllHongKong({ includeBm = true } = {}) {
    if (!connectivity.online) {
      store.updateConnectivity({ smoSyncState: "cached" });
      return [];
    }
    const ep = connectivity.getEndpoint("csdiGeodeticWfs");
    if (!ep || ep.enabled === false) return [];

    store.updateConnectivity({ smoSyncState: "syncing" });
    const allLayers = await this.ensureLayerMetadata(ep);
    const targets = allLayers.filter((lyr) => includeBm || lyr.layerType !== "smo_bm");

    try {
      const results = await Promise.all(
        targets.map((lyr) => this.fetchLayerPaginated(ep, lyr, HK_FULL_BBOX, 6000, null, true))
      );
      const flat = results.flat();
      if (flat.length > 0) {
        this.fullHkSyncedThisSession = true;
        await this.saveToCache(flat);
        store.mergeSmoStations(flat, "live");
      } else {
        store.updateConnectivity({ smoSyncState: "live", lastSmoSyncAt: new Date().toISOString() });
      }
      return flat;
    } catch (_) {
      store.updateConnectivity({ smoSyncState: "cached" });
      return [];
    }
  }

  scheduleViewportSync(bboxHk1980) {
    this.lastViewportBbox = bboxHk1980;
    const state = store.getState();
    if (state.project.controlSourceMode === "self") return;

    const spanE = bboxHk1980.maxE - bboxHk1980.minE;
    const centerE = 0.5 * (bboxHk1980.minE + bboxHk1980.maxE);
    const centerN = 0.5 * (bboxHk1980.minN + bboxHk1980.maxN);
    if (!isWithinHongKongGrid(centerE, centerN) || spanE > 80000) return;

    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    const delay = connectivity.getRefreshPolicy()?.viewportDebounceMs || 280;
    this.debounceTimer = setTimeout(() => {
      this.syncViewport(bboxHk1980, { forceNetwork: false });
    }, delay);
  }

  async syncViewport(bbox, { forceNetwork = false, includeAllZooms = false } = {}) {
    this.lastViewportBbox = bbox;
    if (!connectivity.online) {
      store.updateConnectivity({ smoSyncState: "cached" });
      return [];
    }

    const ep = connectivity.getEndpoint("csdiGeodeticWfs");
    if (!ep || ep.enabled === false) return [];

    const allLayers = await this.ensureLayerMetadata(ep);
    const bg = store.getState().project.background || {};
    const activeLayers = allLayers.filter((lyr) => {
      if (lyr.layerType === "smo_trig" && bg.showSmoTrig === false) return false;
      if (lyr.layerType === "smo_traverse" && bg.showSmoTraverse === false) return false;
      // CSDI's `BM_point` layer hosts BOTH regular Bench Marks (`smo_bm`) AND Levelled USMs (`smo_levelled_usm`),
      // so query it whenever either checkbox is enabled (or on explicit force-load).
      if (
        lyr.layerType === "smo_bm" &&
        bg.showSmoBm === false &&
        bg.showSmoLevelledUsm === false &&
        !forceNetwork
      ) {
        return false;
      }
      return true;
    });

    if (activeLayers.length === 0) return [];

    if (this.activeAbort) this.activeAbort.abort();
    const abortCtrl = new AbortController();
    this.activeAbort = abortCtrl;

    store.updateConnectivity({ smoSyncState: "syncing" });

    const padE = Math.max(200, (bbox.maxE - bbox.minE) * 0.25);
    const padN = Math.max(200, (bbox.maxN - bbox.minN) * 0.25);
    const qBox = {
      minE: Math.max(HK_FULL_BBOX.minE, Math.round(bbox.minE - padE)),
      minN: Math.max(HK_FULL_BBOX.minN, Math.round(bbox.minN - padN)),
      maxE: Math.min(HK_FULL_BBOX.maxE, Math.round(bbox.maxE + padE)),
      maxN: Math.min(HK_FULL_BBOX.maxN, Math.round(bbox.maxN + padN))
    };

    if (qBox.minE >= qBox.maxE || qBox.minN >= qBox.maxN) {
      if (!includeAllZooms) {
        store.updateConnectivity({ smoSyncState: "live" });
        return [];
      }
      Object.assign(qBox, HK_FULL_BBOX);
    }

    const isFullTerritory =
      qBox.maxE - qBox.minE >= 55000 && qBox.maxN - qBox.minN >= 38000;
    const maxPerLayer = forceNetwork ? 5000 : 2000;

    try {
      const results = await Promise.all(
        activeLayers.map((layer) =>
          this.fetchLayerPaginated(ep, layer, qBox, maxPerLayer, abortCtrl.signal, isFullTerritory)
        )
      );
      const flat = results.flat();
      if (flat.length > 0) {
        await this.saveToCache(flat);
        store.mergeSmoStations(flat, "live");
      } else {
        store.updateConnectivity({
          smoSyncState: "live",
          lastSmoSyncAt: new Date().toISOString()
        });
      }
      return flat;
    } catch (err) {
      if (err?.name === "AbortError") return [];
      store.updateConnectivity({ smoSyncState: "cached" });
      return [];
    }
  }

  /**
   * Multi-page loader across ArcGIS REST (`FeatureServer` -> `MapServer`) with automatic WFS paginated fallback.
   */
  async fetchLayerPaginated(ep, layer, qBox, maxTotal = 5000, signal = null, isFullTerritory = false) {
    const collected = [];
    const pageSize = 1000;
    let offset = 0;

    while (offset < maxTotal) {
      const batch = await this.fetchArcGisRestPage(ep, layer, qBox, pageSize, offset, signal, isFullTerritory);
      if (!batch) {
        if (offset === 0) {
          return this.fetchWfsPaginated(ep, layer, qBox, signal, maxTotal, isFullTerritory);
        }
        break;
      }
      collected.push(...batch.records);
      if (!batch.hasMore || batch.records.length === 0) break;
      offset += batch.records.length;
    }
    return collected;
  }

  async fetchArcGisRestPage(ep, layer, qBox, count, offset, signal, isFullTerritory = false) {
    const bases = [
      layer.restBase,
      ep.featureServerUrl,
      ep.restUrl,
      ep.restUrl?.includes("/server/services/")
        ? ep.restUrl.replace("/server/services/", "/server/rest/services/")
        : null
    ].filter((v, idx, arr) => v && arr.indexOf(v) === idx);

    if (bases.length === 0 || layer.restLayerId === undefined) return null;
    const fetchOpts = { signal: signal || undefined };

    for (const baseUrl of bases) {
      // Query A: Explicit SQL attribute filter (or `1=1` for full-HK download) — 100% immune to CRS axis order!
      const sqlWhere = isFullTerritory
        ? "1=1"
        : `Easting_m >= ${qBox.minE} AND Easting_m <= ${qBox.maxE} AND Northing_m >= ${qBox.minN} AND Northing_m <= ${qBox.maxN}`;
      const sqlParams = new URLSearchParams({
        where: sqlWhere,
        outFields: "*",
        outSR: "2326",
        resultRecordCount: String(count),
        resultOffset: String(offset),
        f: "json"
      });

      try {
        const resp = await fetch(`${baseUrl}/${layer.restLayerId}/query?${sqlParams.toString()}`, fetchOpts);
        if (resp.ok) {
          const data = await resp.json();
          if (!data.error && Array.isArray(data.features)) {
            return {
              records: this.parseEsriOrGeoJsonFeatures(data, layer.layerType),
              hasMore: Boolean(data.exceededTransferLimit) || data.features.length >= count
            };
          }
        }
      } catch (e) {
        if (e?.name === "AbortError") throw e;
      }

      // Query B: Spatial Envelope Geometry Query (`xmin=Easting, ymin=Northing` in wkid 2326)
      if (!isFullTerritory) {
        const envParams = new URLSearchParams({
          where: "1=1",
          geometry: JSON.stringify({
            xmin: qBox.minE,
            ymin: qBox.minN,
            xmax: qBox.maxE,
            ymax: qBox.maxN,
            spatialReference: { wkid: 2326 }
          }),
          geometryType: "esriGeometryEnvelope",
          inSR: "2326",
          spatialRel: "esriSpatialRelIntersects",
          outFields: "*",
          outSR: "2326",
          resultRecordCount: String(count),
          resultOffset: String(offset),
          f: "json"
        });

        try {
          const resp2 = await fetch(`${baseUrl}/${layer.restLayerId}/query?${envParams.toString()}`, fetchOpts);
          if (resp2.ok) {
            const data2 = await resp2.json();
            if (!data2.error && Array.isArray(data2.features)) {
              return {
                records: this.parseEsriOrGeoJsonFeatures(data2, layer.layerType),
                hasMore: Boolean(data2.exceededTransferLimit) || data2.features.length >= count
              };
            }
          }
        } catch (e) {
          if (e?.name === "AbortError") throw e;
        }
      }
    }

    return null;
  }

  /**
   * OGC WFS 2.0.0 / 1.0.0 fallback using official `csdi:` namespace prefix (`csdi:Traverse_point`, etc.)
   * with local client-side bbox filtering when `isFullTerritory` is used so WFS axis order never drops stations!
   */
  async fetchWfsPaginated(ep, layer, qBox, signal, maxTotal = 5000, isFullTerritory = false) {
    if (!ep.wfsUrl) return [];
    const fetchOpts = { signal: signal || undefined };

    const bare = (layer.bareTypeName || layer.wfsTypeName || "").split(":").pop();
    const typeCandidates = [
      layer.wfsTypeName,
      `csdi:${bare}`,
      bare
    ].filter((v, i, a) => v && a.indexOf(v) === i);

    for (const typeName of typeCandidates) {
      // Strategy 1: WFS 2.0.0 GeoJSON (no bbox for full-territory or paginated batch, then exact E/N filter in JS!)
      // Because the entire layer is <= 4,000 points, fetching without WFS bbox completely eliminates WFS Northing/Easting bugs!
      const allFromType = [];
      const pageSize = 2000;
      let startIndex = 0;
      let typeSucceeded = false;

      while (startIndex < maxTotal) {
        const paramsObj = {
          service: "WFS",
          version: "2.0.0",
          request: "GetFeature",
          typeNames: typeName,
          srsName: "EPSG:2326",
          count: String(pageSize),
          startIndex: String(startIndex),
          outputFormat: "GeoJSON"
        };

        try {
          const resp = await fetch(`${ep.wfsUrl}?${new URLSearchParams(paramsObj).toString()}`, fetchOpts);
          if (!resp.ok) break;
          const text = await resp.text();
          if (text.includes("ExceptionReport")) break;

          let parsed = [];
          if (text.trim().startsWith("{")) {
            parsed = this.parseEsriOrGeoJsonFeatures(JSON.parse(text), layer.layerType);
          } else if (text.includes("<")) {
            parsed = this.parseGmlXmlFeatures(text, layer.layerType);
          } else {
            break;
          }

          typeSucceeded = true;
          allFromType.push(...parsed);
          if (parsed.length < pageSize) break;
          startIndex += parsed.length;
        } catch (e) {
          if (e?.name === "AbortError") throw e;
          break;
        }
      }

      if (typeSucceeded && allFromType.length > 0) {
        // Save ALL downloaded stations for the entire territory directly so future pans are instantaneous!
        await this.saveToCache(allFromType);
        store.mergeSmoStations(allFromType, "live");
        if (isFullTerritory) return allFromType;
        return allFromType.filter(
          (r) => r.E >= qBox.minE && r.E <= qBox.maxE && r.N >= qBox.minN && r.N <= qBox.maxN
        );
      }
    }

    return [];
  }

  /**
   * Searches SMO geodetic station by station number (e.g. "4077.01", "5177.010", "86"),
   * monument type ("USM"), or name/locality.
   */
  async searchStationByQuery(queryText) {
    const q = String(queryText || "").trim();
    if (!q) return [];
    const qUpper = q.toUpperCase();
    const qNum = /^\d+(\.\d+)?$/.test(q) ? Number(q) : NaN;

    const matchLocal = () => {
      const matches = [];
      for (const rec of store.getState().smoCatalog.values()) {
        const stnStr = String(rec.stnNo).toUpperCase();
        const numericEqual = Number.isFinite(qNum) && Math.abs(Number(rec.stnNo) - qNum) < 1e-6;
        if (
          numericEqual ||
          stnStr.includes(qUpper) ||
          String(rec.stnName || "").toUpperCase().includes(qUpper) ||
          String(rec.locality || "").toUpperCase().includes(qUpper) ||
          String(rec.monuType || "").toUpperCase().includes(qUpper)
        ) {
          matches.push(rec);
        }
      }
      return matches;
    };

    const localMatches = matchLocal();
    if (!connectivity.online) return localMatches.slice(0, 30);

    const ep = connectivity.getEndpoint("csdiGeodeticWfs");
    const safeQ = qUpper.replace(/[^A-Z0-9.\s_-]/g, "");
    if (!ep || !safeQ) return localMatches.slice(0, 30);

    const allLayers = await this.ensureLayerMetadata(ep);

    try {
      const remoteLists = await Promise.all(
        allLayers.map(async (layer) => {
          const baseUrl = layer.restBase || ep.featureServerUrl || ep.restUrl;
          if (!baseUrl) return [];
          const isNum = /^\d+(\.\d+)?$/.test(safeQ);
          const numVal = Number(safeQ);
          // Match exact float tolerance (so 5177.010 matches Double 5177.01!) OR prefix string
          const where = isNum
            ? `(STN_NO >= ${numVal - 0.0001} AND STN_NO <= ${numVal + 0.0001}) OR CAST(STN_NO AS VARCHAR(32)) LIKE '${safeQ.replace(/0+$/, "")}%'`
            : `UPPER(LOCALITY) LIKE '%${safeQ}%' OR UPPER(MONU_TYPE) LIKE '%${safeQ}%'${
                layer.layerType === "smo_trig" ? ` OR UPPER(STN_NAME) LIKE '%${safeQ}%'` : ""
              }`;
          const params = new URLSearchParams({
            where,
            outFields: "*",
            outSR: "2326",
            resultRecordCount: "25",
            f: "json"
          });
          const resp = await fetch(`${baseUrl}/${layer.restLayerId}/query?${params.toString()}`, {
            cache: "no-store"
          });
          if (!resp.ok) return [];
          const json = await resp.json();
          return this.parseEsriOrGeoJsonFeatures(json, layer.layerType);
        })
      );
      const remoteFlat = remoteLists.flat();
      if (remoteFlat.length > 0) {
        await this.saveToCache(remoteFlat);
        store.mergeSmoStations(remoteFlat, "live");
      }

      const mergedMap = new Map();
      for (const r of [...remoteFlat, ...matchLocal()]) mergedMap.set(r.smoKey, r);
      return Array.from(mergedMap.values()).slice(0, 35);
    } catch (_) {
      return localMatches.slice(0, 30);
    }
  }

  parseEsriOrGeoJsonFeatures(data, defaultLayerType = "smo_traverse") {
    const features = data?.features || [];
    const out = [];
    for (const f of features) {
      const props = f.attributes || f.properties || {};
      let geom = f.geometry || null;
      if (geom && typeof geom.x === "number" && typeof geom.y === "number" && !geom.coordinates) {
        geom = { type: "Point", coordinates: [geom.x, geom.y] };
      }
      const rec = this.normalizeSmoAttributes(props, geom, defaultLayerType);
      if (rec) out.push(rec);
    }
    return out;
  }

  parseGeoJsonFeatures(geojson, defaultLayerType = "smo_traverse") {
    return this.parseEsriOrGeoJsonFeatures(geojson, defaultLayerType);
  }

  parseGmlXmlFeatures(xmlText, defaultLayerType = "smo_traverse") {
    if (typeof DOMParser === "undefined") return [];
    const doc = new DOMParser().parseFromString(xmlText, "application/xml");
    const candidates = doc.querySelectorAll("member > *, featureMember > *, Placemark");
    const out = [];

    candidates.forEach((node) => {
      const props = {};
      for (const child of node.children) {
        const rawTag = child.localName || child.tagName || "";
        const cleanTag = rawTag.includes(":") ? rawTag.split(":").pop() : rawTag;
        if (cleanTag === "Point" || cleanTag === "geom" || cleanTag === "Shape" || cleanTag === "msGeometry") {
          const nums = (child.textContent || "")
            .trim()
            .split(/[\s,]+/)
            .map(Number)
            .filter((n) => Number.isFinite(n));
          if (nums.length >= 2) {
            props.__gmlNums = nums;
          }
        } else {
          props[cleanTag] = child.textContent?.trim();
        }
      }
      const geom = props.__gmlNums ? { type: "Point", coordinates: [props.__gmlNums[0], props.__gmlNums[1]] } : null;
      const rec = this.normalizeSmoAttributes(props, geom, defaultLayerType);
      if (rec) out.push(rec);
    });
    return out;
  }

  normalizeSmoAttributes(props, geometry, defaultLayerType) {
    const cleanKeysMap = {};
    for (const [k, v] of Object.entries(props || {})) {
      const bare = (k.includes(":") ? k.split(":").pop() : k).toLowerCase();
      cleanKeysMap[bare] = v;
    }

    const getProp = (...names) => {
      for (const n of names) {
        if (props[n] !== undefined && props[n] !== null && props[n] !== "") return props[n];
        const v = cleanKeysMap[n.toLowerCase()];
        if (v !== undefined && v !== null && v !== "") return v;
      }
      return null;
    };

    const rawNo = getProp("STN_NO", "Station_No", "STN_ID", "STATION", "NAME", "OBJECTID", "id");
    if (rawNo === null) return null;

    let E = Number(getProp("Easting_m", "EASTING", "HK80_E", "hkE", "E", "X"));
    let N = Number(getProp("Northing_m", "NORTHING", "HK80_N", "hkN", "N", "Y"));

    if ((!Number.isFinite(E) || !Number.isFinite(N) || E === 0 || N === 0) && geometry?.coordinates) {
      const [c0, c1] = geometry.coordinates;
      if (c0 > 750000 && c1 > 750000) {
        E = c0;
        N = c1;
      } else if (Math.abs(c1) <= 90 && Math.abs(c0) <= 180) {
        const hk = wgs84ToHk1980(c1, c0);
        E = hk.E;
        N = hk.N;
      } else if (Math.abs(c0) <= 90 && Math.abs(c1) <= 180) {
        const hk = wgs84ToHk1980(c0, c1);
        E = hk.E;
        N = hk.N;
      }
    }

    if (!Number.isFinite(E) || !Number.isFinite(N)) return null;

    const rawStnName = String(getProp("STN_NAME", "TRIG_NAME", "NAME") || "").trim();
    const locality = String(getProp("LOCALITY", "LOCATION", "DESC") || "").trim();
    const monuType = String(getProp("MONU_TYPE", "MARK_TYPE", "TYPE") || "SMO CONTROL MARK").trim();
    const hkpdRaw = getProp("HKPD_m", "HEIGHT_m", "HKPD", "ELEVATION");
    const hkpd = hkpdRaw !== null && Number.isFinite(Number(hkpdRaw)) ? Number(hkpdRaw) : null;

    let layerType = defaultLayerType;
    if (getProp("LEV_ACURCY") && !rawStnName) {
      layerType = "smo_bm";
    } else if (rawStnName && defaultLayerType === "smo_trig") {
      layerType = "smo_trig";
    }

    const isUsm = /\bUSM\b/i.test(monuType) || /URBAN SURVEY MARK/i.test(monuType);
    // Separate Levelled USMs (USM monuments inside `BM_point` / levelling database) from regular Bench Marks!
    if (layerType === "smo_bm" && isUsm) {
      layerType = "smo_levelled_usm";
    }

    const stnNo = formatSmoStationNumber(rawNo, layerType);
    const prefix =
      layerType === "smo_trig"
        ? "trig"
        : layerType === "smo_levelled_usm"
        ? "lvl_usm"
        : layerType === "smo_bm"
        ? "bm"
        : "traverse";
    const isMinorTraverse = layerType === "smo_traverse" && /\.\d{3}$/.test(stnNo);
    const suggestedSigmaMm =
      layerType === "smo_trig"
        ? 3.0
        : layerType === "smo_levelled_usm"
        ? 6.0
        : layerType === "smo_bm"
        ? 8.0
        : isMinorTraverse
        ? 7.0
        : 5.0;

    const defaultLabelPrefix =
      layerType === "smo_trig"
        ? "TRIG"
        : layerType === "smo_levelled_usm"
        ? "L-USM"
        : isUsm
        ? "USM"
        : layerType === "smo_bm"
        ? "BM"
        : "TSM";

    return {
      smoKey: `${prefix}:${stnNo}`,
      layerType,
      isUsm,
      stnNo,
      stnName: rawStnName || `${defaultLabelPrefix} ${stnNo}`,
      locality,
      monuType,
      E,
      N,
      hkpd,
      suggestedSigmaMm
    };
  }

  async importOfflineSmoFile(file, layerType = "smo_traverse") {
    const text = await file.text();
    const lower = file.name.toLowerCase();
    let records = [];

    if (lower.endsWith(".json") || lower.endsWith(".geojson")) {
      records = this.parseEsriOrGeoJsonFeatures(JSON.parse(text), layerType);
    } else if (lower.endsWith(".xml") || lower.endsWith(".gml") || lower.endsWith(".kml")) {
      records = this.parseGmlXmlFeatures(text, layerType);
    } else if (lower.endsWith(".csv")) {
      records = this.parseCsvStations(text, layerType);
    }

    if (records.length > 0) {
      await this.saveToCache(records);
      store.mergeSmoStations(records, "offline_import");
    }
    return records.length;
  }

  parseCsvStations(csvText, layerType = "smo_traverse") {
    const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) return [];
    const headers = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
    const out = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = cols[idx];
      });
      const rec = this.normalizeSmoAttributes(obj, null, layerType);
      if (rec) out.push(rec);
    }
    return out;
  }
}

export const csdiService = new CsdiGeodeticService();
