/**
 * HK LandsD Location Search API & SMO Coordinate Transformation Service
 * Provides instant jump-to-site address/building/lot search in Hong Kong,
 * seamlessly falling back to local SMO control station search when offline.
 */

import { connectivity } from "./connectivity.js";
import { csdiService } from "./csdi-service.js";
import { wgs84ToHk1980, hk1980ToWgs84 } from "../engine/projection.js";

class SearchService {
  constructor() {
    this.activeAbort = null;
  }

  /**
   * Searches both SMO Geodetic Control Stations and HK LandsD Location Search API.
   * Returns unified results: [{ type: 'smo' | 'place', title, subtitle, E, N, smoRecord? }]
   */
  async searchHongKong(queryText) {
    const q = String(queryText || "").trim();
    if (!q) return [];

    // 1. Always search SMO Geodetic Control Stations (local + live CSDI)
    const smoPromise = csdiService.searchStationByQuery(q);

    // 2. Check if user entered raw HK1980 E, N coordinates (e.g. "835600, 817300")
    const coordMatch = q.match(/^\s*(\d{6}(?:\.\d+)?)\s*[,/\s]\s*(\d{6}(?:\.\d+)?)\s*$/);
    const directCoords = [];
    if (coordMatch) {
      const E = Number(coordMatch[1]);
      const N = Number(coordMatch[2]);
      directCoords.push({
        type: "coord",
        title: `HK1980 Grid: ${E.toFixed(2)} E, ${N.toFixed(2)} N`,
        subtitle: "Direct HK1980 Grid Coordinate Jump",
        E,
        N
      });
    }

    // 3. Query HK LandsD Location Search API if online
    let placeResults = [];
    if (connectivity.online) {
      placeResults = await this.queryLandsdLocationSearch(q);
    }

    const smoMatches = await smoPromise;
    const smoFormatted = smoMatches.slice(0, 8).map((rec) => ({
      type: "smo",
      title: `${rec.stnName || rec.stnNo} (#${rec.stnNo})`,
      subtitle: `${rec.locality || rec.monuType} · ${rec.E.toFixed(2)}E, ${rec.N.toFixed(2)}N`,
      E: rec.E,
      N: rec.N,
      smoRecord: rec
    }));

    return [...directCoords, ...smoFormatted, ...placeResults].slice(0, 15);
  }

  async queryLandsdLocationSearch(queryText) {
    const ep = connectivity.getEndpoint("landsdLocationSearch");
    if (!ep || ep.enabled === false) return [];

    if (this.activeAbort) this.activeAbort.abort();
    const ctrl = new AbortController();
    this.activeAbort = ctrl;

    try {
      const url = ep.urlTemplate.replace("{query}", encodeURIComponent(queryText));
      const resp = await fetch(url, { signal: ctrl.signal });
      if (!resp.ok) return [];
      const data = await resp.json();
      const list = Array.isArray(data) ? data : data?.results || data?.data || [];

      const out = [];
      for (const item of list) {
        let E = Number(item.x ?? item.easting ?? item.hkE);
        let N = Number(item.y ?? item.northing ?? item.hkN);
        if ((!Number.isFinite(E) || !Number.isFinite(N)) && item.lat && (item.lon || item.lng)) {
          const conv = wgs84ToHk1980(Number(item.lat), Number(item.lon ?? item.lng));
          E = conv.E;
          N = conv.N;
        }
        if (!Number.isFinite(E) || !Number.isFinite(N)) continue;

        const name = item.nameEN || item.name || item.addressEN || item.nameZH || "Hong Kong Location";
        const addr = item.addressEN || item.districtEN || item.nameZH || "";
        out.push({
          type: "place",
          title: name,
          subtitle: `${addr ? addr + " · " : ""}${E.toFixed(1)}E, ${N.toFixed(1)}N`,
          E,
          N
        });
      }
      return out.slice(0, 8);
    } catch (_) {
      return [];
    }
  }

  /**
   * Optional authoritative cross-check against SMO Transformation API (with instant local fallback).
   */
  async transformHk1980ToWgs84(E, N) {
    const local = hk1980ToWgs84(E, N);
    const ep = connectivity.getEndpoint("smoTransformApi");
    if (!connectivity.online || !ep?.url) {
      return { ...local, source: "local_helmert_1mm" };
    }

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 3000);
      const url = `${ep.url}?inSys=hkgrid&outSys=wgsgeog&e=${E.toFixed(3)}&n=${N.toFixed(3)}`;
      const resp = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (resp.ok) {
        const json = await resp.json();
        if (json.wgsLat && json.wgsLong) {
          return { lat: Number(json.wgsLat), lon: Number(json.wgsLong), source: "smo_api" };
        }
      }
    } catch (_) {}

    return { ...local, source: "local_helmert_1mm" };
  }
}

export const searchService = new SearchService();
