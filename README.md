# Wetter Hanau (Kesselstadt)

<p align="center">
  <img src="images/weather-icon.png" alt="Wetter Hanau (Kesselstadt) Icon" width="128">
</p>

<p align="center">
  <strong>Privacy-first local weather dashboard for Hanau-Kesselstadt — live senseBox telemetry, US EPA AQI, official DWD warnings, and DWD-ICON forecasts.</strong>
</p>

<p align="center">
  <a href="https://wetter-kesselstadt.de">Live Dashboard</a>
  &nbsp; | &nbsp;
  <a href="https://opensensemap.org/explore/62f77dc305b75c001bb659fc">openSenseMap Station</a>
  &nbsp; | &nbsp;
  <a href="https://github.com/nichu42/wetter-kesselstadt/issues">Issues</a>
  &nbsp; | &nbsp;
  <a href="LICENSE">AGPL-3.0</a>
</p>

<p align="center">
  <a href="https://github.com/nichu42/wetter-kesselstadt/actions/workflows/deploy.yml"><img src="https://github.com/nichu42/wetter-kesselstadt/actions/workflows/deploy.yml/badge.svg" alt="Deploy workflow"></a>
  <a href="https://github.com/nichu42/wetter-kesselstadt/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg" alt="AGPL-3.0 license"></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-18%2B-339933.svg?logo=node.js&logoColor=white" alt="Node.js 18 or newer"></a>
</p>

---

**Wetter Hanau (Kesselstadt)** is a lightweight, static citizen-science weather dashboard for the Hanau-Kesselstadt district (Hesse, Germany). It combines real-time measurements from a private [senseBox](https://sensebox.de) weather station on [openSenseMap](https://opensensemap.org) with official German Weather Service (DWD) warnings and DWD-ICON forecasts — without frameworks, build steps, trackers, or third-party browser requests.

## Contents

- [Highlights](#highlights)
- [Architecture & Privacy](#architecture--privacy)
- [Station Hardware](#station-hardware)
- [Local Development](#local-development)
- [Adapting for Your Own senseBox](#adapting-for-your-own-sensebox)
- [Data Sources & Attribution](#data-sources--attribution)
- [Support the Developer](#support-the-developer)
- [License](#license)

## Highlights

- **Live senseBox Telemetry**: Temperature, relative humidity, barometric pressure (hPa), and particulate matter (PM₂.₅ & PM₁₀), auto-refreshing every 90 seconds with a manual refresh button and cooldown.
- **Air Quality Index (AQI)**: Client-side US EPA AQI (2024 standard) computed from PM₂.₅ and PM₁₀ readings with color-coded bands.
- **Official DWD Weather Warnings**: Real-time WFS alerts from Deutscher Wetterdienst for both the municipality (`Stadt Hanau`) and district (`Main-Kinzig-Kreis`) in official DWD severity levels and colors.
- **DWD-ICON Forecast**: 24-hour hourly forecast and 7-day trend (temperature, precipitation, wind gusts, sunrise/sunset) via Open-Meteo's DWD-ICON model.
- **Resilient & API-Friendly**: Bunny Edge Scripting caches upstream responses (60 s for sensors, 90 s for DWD, 30 min for forecasts) and automatically serves stale cached data (`X-Edge-Cache: STALE`) if an upstream API is temporarily unreachable. The frontend retains last-known values in memory and retries every 10 seconds on error, displaying transparent `live` / `backup` / `offline` status indicators.
- **Privacy-First (GDPR / DSGVO)**: Zero third-party requests from visitors' browsers. All API calls go through same-origin `/api/*` edge endpoints; fonts (Ubuntu, Ubuntu Mono) and icons (Font Awesome) are self-hosted.
- **Zero-Dependency Static Stack**: Plain HTML, CSS, and vanilla ES6+ JavaScript with system-aware light/dark mode, PWA manifest, structured data (JSON-LD), and hardened security headers (CSP, HSTS, COOP, `X-Frame-Options: DENY`).

## Architecture & Privacy

```text
Browser ──(same-origin GET /api/*)──▶ Bunny CDN Edge Script (bunny/edge-script.js)
                                            │
                                            ├── /api/sensors       ──▶ openSenseMap API (60 s cache)
                                            ├── /api/dwd/gemeinde  ──▶ DWD WFS Geoserver (90 s cache)
                                            ├── /api/dwd/kreis     ──▶ DWD WFS Geoserver (90 s cache)
                                            └── /api/forecast      ──▶ Open-Meteo DWD-ICON (30 min cache)
```

- **Static files** are deployed from the repository root to Bunny Storage via GitHub Actions (`.github/workflows/deploy.yml`).
- **Edge middleware** (`bunny/edge-script.js`) proxies `/api/*`, enforces `GET`/`HEAD` and same-origin `Sec-Fetch-Site` checks, caches responses in memory with stale-if-error fallback, and injects security headers site-wide. See [`bunny/README.md`](bunny/README.md) for dashboard setup details.
- **Local simulator** (`dev-server.mjs`) replicates the exact static serving, API proxying, and cache TTL behavior locally with zero npm dependencies.

## Station Hardware

The live station in Alt-Kesselstadt (63454 Hanau, ~370 m from the Main river, 106 m above sea level) runs on:

- **Controller**: senseBox MCU (Wi-Fi, encrypted HTTPS upload every 10 seconds to openSenseMap)
- **Atmosphere**: Bosch BME680 (temperature, relative humidity, barometric pressure)
- **Particulate Matter**: Nova Fitness SDS011 (PM₁₀ & PM₂.₅)
- **Display & Enclosure**: Local OLED display inside a custom, actively ventilated wooden radiation shield in full shade at ~2 m height

## Local Development

Requirements: **Node.js 18+** (no `npm install` or build step required).

```bash
git clone https://github.com/nichu42/wetter-kesselstadt.git
cd wetter-kesselstadt
./dev.sh
```

Or run the Node server directly:

```bash
node dev-server.mjs
```

The site opens at `http://localhost:8080`. To use a different port:

```bash
PORT=8081 ./dev.sh
```

## Adapting for Your Own senseBox

To repurpose this dashboard for your own openSenseMap station:

1. **Upstream endpoints** — Update the openSenseMap Box ID, DWD `WARNCELLID` / `GC_WARNCELLID`, and Open-Meteo latitude/longitude in both [`bunny/edge-script.js`](bunny/edge-script.js) and [`dev-server.mjs`](dev-server.mjs).
2. **Pull Zone URL & CSP** — Update the Pull Zone origin URL and `img-src` domain in [`bunny/edge-script.js`](bunny/edge-script.js).
3. **Site content & metadata** — Update the station name, location details, links, legal notice (`impressum.html` / `impressum/index.html`), and SEO metadata (`index.html`, `ueber.html`, `links.html`, `manifest.json`, `sitemap.xml`).
4. **Deployment** — Follow [`bunny/README.md`](bunny/README.md) to deploy the edge script on Bunny.net, or adapt the proxy routes to Cloudflare Workers / nginx / Caddy.

## Data Sources & Attribution

- **[openSenseMap](https://opensensemap.org)** — Open environmental sensor data operated by **openSenseLab gGmbH** (Münster, Germany). Consider supporting them via [Betterplace](https://www.betterplace.org/en/projects/89947-opensensemap-org-the-free-map-for-environmental-data).
- **[Deutscher Wetterdienst (DWD)](https://www.dwd.de)** — Official weather warnings via the DWD Open Data WFS Geoserver.
- **[Open-Meteo](https://open-meteo.com)** — Weather forecast API serving the DWD-ICON model (CC BY 4.0).
- **[BoxViewer](https://github.com/nichu42/boxviewer)** — Companion open-source Android client for openSenseMap (also by [@nichu42](https://github.com/nichu42)).
- **Self-hosted assets**: [Ubuntu Font Family](https://design.ubuntu.com/font) (Ubuntu Font Licence) and [Font Awesome Free](https://fontawesome.com) (CC BY 4.0 / SIL OFL 1.1 / MIT).

## Support the Developer

This project is maintained in my spare time as free, open-source citizen science. If you find it useful, consider supporting ongoing development and hosting:

<p align="left">
  <a href="https://ko-fi.com/nichu42"><img src="https://img.shields.io/badge/Support_on_Ko--fi-FF5E5B?style=for-the-badge&logo=ko-fi&logoColor=white" alt="Support on Ko-fi" /></a>
  <a href="https://liberapay.com/nichu42"><img src="https://img.shields.io/badge/Donate_via_Liberapay-F6C915?style=for-the-badge&logo=liberapay&logoColor=black" alt="Donate via Liberapay" /></a>
</p>

## License

Licensed under the **[GNU Affero General Public License v3.0](LICENSE)** (AGPL-3.0).

For contributing guidelines, see [`CONTRIBUTING.md`](CONTRIBUTING.md). For security reports, see [`SECURITY.md`](SECURITY.md).
