## Description

Please include a summary of the change and which issue it fixes (if applicable), along with relevant motivation and context.

Fixes #

## Type of change

- [ ] Bug fix (non-breaking change which fixes an issue)
- [ ] New feature (non-breaking change which adds functionality)
- [ ] UI / accessibility / responsive improvement
- [ ] Edge script / local dev server change (`bunny/edge-script.js`, `dev-server.mjs`)
- [ ] Documentation update (`README.md`, `CONTRIBUTING.md`, etc.)

## Checklist

- [ ] My code follows the style guidelines of this project.
- [ ] I have read the **[Contributing Guidelines](CONTRIBUTING.md)**.
- [ ] My changes do not introduce any third-party browser requests (fonts, scripts, CDNs, or direct external API calls).
- [ ] If I changed `/api/*` routes or caching, I updated both `bunny/edge-script.js` and `dev-server.mjs`.
- [ ] If I edited `ueber.html`, `links.html`, or `impressum.html`, I kept the matching `<page>/index.html` twin in sync.
- [ ] I ran `node --check` on modified JavaScript files and tested locally via `./dev.sh`.
