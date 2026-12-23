# HK Traverse Design & Real-Time A-Priori LSA Pre-Analysis Studio

A zero-dependency browser application (**HTML5, CSS3, Vanilla JavaScript**) for land surveying traverse layout design, stochastic error-budget modeling, and real-time **A-Priori Least Squares Adjustment (LSA)** pre-analysis on the **Hong Kong 1980 Grid (EPSG:2326)**.

🚀 **Live Web App (GitHub Pages):** <https://fantasticully.github.io/Traverse-Pre-Analysis-HK/>

[![Verify Build & Deploy GitHub Pages](https://github.com/Fantasticully/Traverse-Pre-Analysis-HK/actions/workflows/pages.yml/badge.svg)](https://github.com/Fantasticully/Traverse-Pre-Analysis-HK/actions/workflows/pages.yml)

---

## Quick Start

### Option 1 — Launch the Hosted Web App (GitHub Pages)
Open **<https://fantasticully.github.io/Traverse-Pre-Analysis-HK/>** in any modern browser — nothing to install. Live SMO geodetic control stations and HK LandsD map tiles stream automatically when online, with local IndexedDB caching for offline use.

### Option 2 — Single-File Portable Standalone HTML (Zero Setup)
Double-click **`traverse_pre_analysis_standalone.html`** directly in any modern browser (Chrome, Edge, Safari, Firefox). All styles, geodetic math engines, and API configurations are embedded in a single self-contained file.

### Option 3 — Direct Local `index.html` or Static Web Server
* You can open **`index.html`** directly in your browser (`dist/app.bundle.js` works over `file://` without ES-module CORS blocks), **or**
* Serve over HTTP for live `config/api-registry.json` hot-reloading:
  ```bash
  python3 -m http.server 8080
  # Open http://localhost:8080
  ```

---

## Core Features

1. **Interactive HK1980 Map & Site Plan Canvas**
   * Toggle between **HK LandsD Topographic Map**, **HK LandsD Aerial Imagery** (with bilingual EN / 繁 / 简 labels), **OpenStreetMap**, **Blank HK1980 Coordinate Grid**, and **2-Point Helmert Georeferenced CAD / Site Plan Images**.
   * Click-to-place (or tap on mobile/tablet) chain stations, braced cross-ties, Reference Objects (ROs), and building/keep-out **Obstacle Polygons** with automatic **Line-of-Sight (LOS)** blockage checks.
   * On-map **`+` / `−` / `⛶` zoom controls**, **`📍 Load SMO Here`** force-load button, and full **mobile & tablet multi-touch gestures** (2-finger pinch-zoom, 1-finger drag/pan, long-press / `⚙ Station Options` menu, and a 4-pane mobile bottom navigation bar).
   * Drag stations in real time and right-click any station or leg to assign roles (`Fixed Control`, `Weighted Control`, `Reference Object (RO)`, `New Traverse Station`), per-station **Forced Centering**, or coordinate locking.
   * Live Whole Circle Bearings (`DDD° MM' SS"`), horizontal distances, and deflection angles rendered directly on the canvas.

2. **SMO Geodetic Section Control vs. Self-Established Control**
   * Switch seamlessly between **Hybrid (SMO + Self)**, **SMO Geodetic**, and **Self-Established** control modes.
   * Streams official **LandsD Survey and Mapping Office (SMO)** Trigonometrical Stations (`Trig_point`), Traverse Stations (`Traverse_point`), and Bench Marks (`BM_point`) from the Hong Kong CSDI WFS/REST portal in real time when connected to the internet, caching them locally in IndexedDB for offline field use.
   * Non-destructive **Coordinate Diff Protection** notifies you if a live SMO sync detects updated coordinates on an already-adopted control mark rather than silently shifting your design.

3. **Rigorous A-Priori LSA & Stochastic Error Budget Engine**
   * Uses the **Horizontal Direction Model** ($N = A^T P A$) with per-setup orientation unknowns ($z_i$), handling closed link traverses, closed loops, braced networks, multi-RO origin checks, and hanging traverses.
   * Forms horizontal **EDM distance observations** for every chain leg and cross-tie (`edmMode: reciprocal` or `single`), plus any Reference Object (RO) sightline where EDM is explicitly enabled (one-way, anchor → RO). EDM distances are essential to fix network scale and drive the predicted linear misclosure.
   * Separates round-reducible pointing/EDM noise from setup-fixed centering error, including exact setup-centering ray covariance:
     $$\text{Cov}(D_{ij}, D_{ik}) = \sigma_{c,\text{inst},i}^2 \frac{\cos(\alpha_{ij} - \alpha_{ik})}{S_{ij} S_{ik}}$$
   * Draws **95% 2D confidence** ($k = \sqrt{\chi^2_{2,0.95}} \approx 2.448$) or **1σ** absolute and relative error ellipses with a live exaggeration slider (`100×` to `5000×`).
   * Decomposes the worst-case station's positional variance additively (`100%`) across **Angular Pointing**, **Centering**, **EDM Distance**, and **Control Datum Prior**.
   * Computes Baarda local redundancy numbers ($r_i$), **Minimal Detectable Blunder ($\text{MDB}_i$)**, and **External Reliability** coordinate shifts, plus an automated **"What-If" Optimization Advisor** with one-click apply.

4. **Statutory & Project Tolerance Presets (HK Cap. 473 CoP v5)**
   * Built-in **Code of Practice under the Land Survey Ordinance (Cap. 473, 5th Edition)** checks:
     * Predicted angular misclosure $\le 30\sqrt{n}$ seconds
     * Predicted linear misclosure $\le \left(10 + \frac{2S}{15}\right)$ mm
     * Long-traverse control bearing spacing warning ($> 1.5\text{ km}$ / $> 15$ stations)
     * Automatic non-compliance flagging for unclosed / hanging traverses
   * Presets for High-Precision Engineering (`10 mm / 1:15,000`), General Topographic (`25 mm / 1:5,000`), and Custom thresholds.

5. **Design A / B Snapshots, Reports & CAD Exports**
   * Save **Design A vs. Design B** snapshots with purple dashed ghost error ellipses overlaid on the canvas and a live KPI delta table.
   * Export printable **HTML/PDF Pre-Analysis Design Reports & Field Observation Schedules**, post-processing **JSON**, **CSV**, and **AutoCAD R12 ASCII DXF** (layered stations, legs, obstacles, and scaled error ellipses).

---

## Live Hong Kong Geospatial APIs & Runtime Configurability

All external APIs are declared in [`config/api-registry.json`](./config/api-registry.json) and can also be tested or overridden directly in the browser via the **APIs** modal (`localStorage` override, zero code changes needed):

* **HK LandsD Topographic Basemap, Aerial Imagery & Labels**: `https://mapapi.hkmapservice.gov.hk/gs/api/v1.0.0/xyz/...`
* **SMO Geodetic Survey Control Station Database (CSDI WFS / REST)**: `https://portal.csdi.gov.hk/server/services/common/landsd_rcd_1637226129981_91080/MapServer/WFSServer`
* **HK LandsD Location Search API**: `https://www.map.gov.hk/gs/api/v1.0.0/locationSearch`
* **SMO Geodetic Transformation API**: `https://www.geodetic.gov.hk/transform/v2/` *(paired with a `< 1 mm` local pure-JS HK1980 ↔ WGS84 7-parameter Helmert engine)*
* **OpenStreetMap Standard Tiles**: Automatic global fallback.

*Map attribution: Map and aerial imagery tiles in Hong Kong are provided by the Lands Department of the Government of the HKSAR and OpenStreetMap contributors.*

---

## Repository Structure & Rebuilding Bundles

```text
Traverse_Pre_Analysis/
├── index.html                              # Main web application (GitHub Pages & local compatible)
├── traverse_pre_analysis_standalone.html   # Single-file portable standalone HTML build
├── config/
│   └── api-registry.json                   # External API endpoint URLs, versions & refresh policies
├── styles/
│   ├── main.css                            # Workspace layout & surveying UI theme
│   └── print.css                           # A4/Letter printable report & field schedule styles
├── js/
│   ├── main.js                             # Synchronous UI bootstrap & async live-sync hydration
│   ├── engine/                             # Pure-JS matrix, HK1980 projection, LSA, Cap. 473, advisor
│   ├── state/                              # Project schema, templates, undo/redo & snapshot store
│   ├── services/                           # Connectivity manager, tile loader, CSDI SMO WFS, search
│   ├── renderer/                           # Interactive HK1980 canvas, overlays & 2-pt image georef
│   └── ui/                                 # Toolbar, config/analytics sidebars, table & exporters
├── dist/
│   └── app.bundle.js                       # Compiled classic JS bundle for index.html
└── scripts/
    └── build.py                            # Zero-dependency bundler for dist/ & standalone HTML
```

After editing any file under `js/`, `styles/`, `config/`, or `index.html`, regenerate `dist/app.bundle.js` and `traverse_pre_analysis_standalone.html` with:

```bash
python3 scripts/build.py
```

---

## License

This program is free software: you can redistribute it and/or modify it under the terms of the **GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version**. See [LICENSE](./LICENSE) for the full license text.
