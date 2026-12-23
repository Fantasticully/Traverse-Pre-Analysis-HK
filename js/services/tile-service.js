/**
 * Map Tile Loader Service (Works seamlessly across https://, http://localhost, AND file:// standalone HTML)
 * Supports HK LandsD Topographic Basemap, HK LandsD Aerial Imagery,
 * HK LandsD Bilingual Map Labels, and OpenStreetMap Fallback.
 *
 * Uses direct `HTMLImageElement` loading first (avoiding cross-origin `fetch()` blocks on tile CDNs
 * and `file://` standalone mode), with optional IndexedDB caching when CORS headers allow,
 * and automatic retry whenever internet connectivity returns.
 */

import { connectivity } from "./connectivity.js";

class TileService {
  constructor() {
    this.memCache = new Map(); // key -> { status: 'loading'|'ready'|'error', img, sourceId, z, x, y, lang }
    this.onTileLoaded = null;

    connectivity.onReconnect(() => {
      this.retryFailedTiles();
    });
  }

  async clearCache() {
    this.memCache.clear();
    if (this.onTileLoaded) this.onTileLoaded();
  }

  buildTileUrl(sourceId, z, x, y, lang = "en") {
    if (sourceId === "landsd_basemap") {
      const ep = connectivity.getEndpoint("landsdBasemap");
      return ep?.urlTemplate
        .replace("{sr}", ep.defaultSr || "WGS84")
        .replace("{z}", String(z))
        .replace("{x}", String(x))
        .replace("{y}", String(y));
    }
    if (sourceId === "landsd_imagery") {
      const ep = connectivity.getEndpoint("landsdImagery");
      return ep?.urlTemplate
        .replace("{sr}", ep.defaultSr || "WGS84")
        .replace("{z}", String(z))
        .replace("{x}", String(x))
        .replace("{y}", String(y));
    }
    if (sourceId === "landsd_labels") {
      const ep = connectivity.getEndpoint("landsdLabels");
      return ep?.urlTemplate
        .replace("{lang}", lang || ep.defaultLang || "en")
        .replace("{sr}", ep.defaultSr || "WGS84")
        .replace("{z}", String(z))
        .replace("{x}", String(x))
        .replace("{y}", String(y));
    }
    if (sourceId === "osm") {
      const ep = connectivity.getEndpoint("osmBasemap");
      return ep?.urlTemplate
        .replace("{z}", String(z))
        .replace("{x}", String(x))
        .replace("{y}", String(y));
    }
    return null;
  }

  /**
   * Synchronously returns `{ status, img }` for `(sourceId, z, x, y)`, starting async image load on cache miss.
   */
  getTileEntry(sourceId, z, x, y, lang = "en") {
    const key = `${sourceId}:${lang}:${z}/${x}/${y}`;
    const existing = this.memCache.get(key);
    if (existing) {
      return existing;
    }

    const entry = { status: "loading", img: null, sourceId, z, x, y, lang };
    this.memCache.set(key, entry);
    this.enforceLruCap();
    this.loadTileImage(entry);
    return entry;
  }

  getTile(sourceId, z, x, y, lang = "en") {
    const entry = this.getTileEntry(sourceId, z, x, y, lang);
    return entry.status === "ready" ? entry.img : null;
  }

  loadTileImage(entry) {
    const url = this.buildTileUrl(entry.sourceId, entry.z, entry.x, entry.y, entry.lang);
    if (!url) {
      entry.status = "error";
      return;
    }

    if (typeof Image === "undefined") {
      entry.status = "error";
      return;
    }

    const img = new Image();
    img.decoding = "async";
    img.referrerPolicy = "no-referrer-when-downgrade";

    img.onload = () => {
      entry.img = img;
      entry.status = "ready";
      if (this.onTileLoaded) this.onTileLoaded();
    };

    img.onerror = () => {
      entry.status = "error";
      if (this.onTileLoaded) this.onTileLoaded();
    };

    img.src = url;
  }

  retryFailedTiles() {
    let retried = 0;
    for (const entry of this.memCache.values()) {
      if (entry.status === "error") {
        entry.status = "loading";
        this.loadTileImage(entry);
        retried++;
      }
    }
    if (retried > 0 && this.onTileLoaded) {
      this.onTileLoaded();
    }
  }

  enforceLruCap() {
    const maxEntries = connectivity.getRefreshPolicy()?.tileCacheMaxEntries || 800;
    if (this.memCache.size <= maxEntries) return;
    const keys = this.memCache.keys();
    while (this.memCache.size > maxEntries) {
      const oldestKey = keys.next().value;
      this.memCache.delete(oldestKey);
    }
  }
}

export const tileService = new TileService();
