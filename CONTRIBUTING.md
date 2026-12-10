# Contributing to Wetter Hanau (Kesselstadt)

Thank you for your interest in contributing to **Wetter Hanau (Kesselstadt)**! Bug reports, accessibility improvements, documentation fixes, and focused code contributions are very welcome.

Please read [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) before participating. For security vulnerabilities, do **not** open a public issue — follow [`SECURITY.md`](SECURITY.md) instead.

## Before You Start

- Search existing issues and pull requests before opening a new one.
- Use the issue templates for bug reports and feature requests.
- Open an issue first for larger changes affecting the UI layout, data sources, caching behavior, or privacy/security posture. Small bug fixes, typo fixes, and documentation updates can go directly into a pull request.

## Local Development Setup

Requirements:

- [Node.js](https://nodejs.org/) **18 or newer** (no `npm install` or build step required)

Clone the repository and start the local simulator:

```bash
git clone https://github.com/nichu42/wetter-kesselstadt.git
cd wetter-kesselstadt
./dev.sh
```

Or run the server directly without auto-opening a browser:

```bash
node dev-server.mjs
```

The default local URL is `http://localhost:8080`. Override the port with `PORT=8081 ./dev.sh`.

## Architecture & Contribution Rules

Please keep these core design principles in mind when contributing:

### 1. Privacy-First / Zero Third-Party Browser Requests (GDPR / DSGVO)
- Do **not** load external fonts, icon kits, scripts, stylesheets, or images from third-party CDNs.
- All external weather/sensor data must be fetched via same-origin `/api/*` routes through the edge proxy (`bunny/edge-script.js`) and local simulator (`dev-server.mjs`).

### 2. Dev–Prod Parity
- Any change to `/api/*` routes, upstream URLs, cache TTLs, or response headers in [`bunny/edge-script.js`](bunny/edge-script.js) must be mirrored in [`dev-server.mjs`](dev-server.mjs).

### 3. Plain Static Stack
- Keep the site framework-free and build-free (plain HTML, CSS, and vanilla ES6+ JavaScript).
- Keep `dev-server.mjs` zero-dependency (Node.js built-in modules only).

### 4. Twin HTML Pages
- Subpages exist as both flat `.html` files and directory index files for clean URLs:
  - `ueber.html` and `ueber/index.html`
  - `links.html` and `links/index.html`
  - `impressum.html` and `impressum/index.html`
- When editing one of these pages, keep its twin in sync (keeping relative asset paths accurate).

## Project Layout

| Path | Purpose |
| --- | --- |
| `index.html` | Main weather dashboard markup and SEO/JSON-LD metadata |
| `ueber.html`, `ueber/index.html` | Station hardware, location, and open-data details |
| `links.html`, `links/index.html` | Related local weather stations and open-data links |
| `impressum.html`, `impressum/index.html` | Legal notice and privacy policy |
| `weather.js` | Client-side data fetching, AQI calculation, DWD warnings, forecast rendering, retry logic |
| `theme.js` | Light/dark theme switcher and system preference handling |
| `style.css` | Responsive styles and dark/light theme tokens |
| `bunny/edge-script.js` | Production Bunny Edge Scripting middleware (API proxy, caching, security headers) |
| `bunny/README.md` | Bunny.net dashboard setup guide |
| `dev-server.mjs` | Zero-dependency local dev server and Bunny Edge simulator |
| `dev.sh` | Convenience launcher for `dev-server.mjs` |
| `fonts/`, `fontawesome/`, `webfonts/`, `images/` | Self-hosted fonts, icons, and site imagery |
| `.github/workflows/deploy.yml` | Automated Bunny Storage + Edge Script deployment |

## Submitting a Pull Request

1. Fork the repository and create a branch from `main`.
2. Keep changes focused and consistent with the existing code style.
3. Verify syntax and formatting locally:
   ```bash
   node --check weather.js
   node --check theme.js
   node --check dev-server.mjs
   git diff --check
   ```
4. Test the site locally via `./dev.sh` (checking both light and dark modes, mobile and desktop viewports, and browser console for errors or CSP violations).
5. Fill out the pull request template explaining what changed and why.

## License

By contributing, you agree that your contribution is licensed under the same [GNU Affero General Public License v3.0](LICENSE) as the project. If you add third-party assets, confirm license compatibility and document attribution in `README.md`.
