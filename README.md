# FlareDeck

**Cross-platform Cloudflare desktop client in TypeScript — for Windows and macOS.**

FlareDeck is a cross-platform Cloudflare management desktop client built with **Electron + React + TypeScript**. It connects directly to your configured services with no telemetry or background polling. Legacy upstream source files have been moved out of the main repository tree to an ignored external archive — see [Archive & retrieval notes](./docs/legacy-archive.md).

Documentation:
- [Official API Coverage Roadmap (8 detailed module specs)](./docs/roadmap/README.md) (Chinese)
- [Token Permissions Guide](./docs/legacy-permissions-reference.md) (Chinese)

[简体中文 README](README.zh-CN.md) · [GitHub Releases](https://github.com/smile9493/FlareDeck/releases)

## Features

- **Accounts & credentials**: multiple accounts, multiple tokens per account (default + product-specific tokens take precedence), explicit per-token write permission, optional HTTP / SOCKS5 proxy per account or app-wide, encrypted local storage via Electron `safeStorage` (with AES-256-GCM fallback).
- **Overview**: 7-day zone traffic charts (GraphQL), expiring registrar domains, tunnel health and recent Pages deployments — partial API permissions degrade gracefully instead of failing the whole page.
- **Zones & DNS**: create/pause/delete zones, global cross-zone DNS search (<kbd>Ctrl/Cmd</kbd>+<kbd>K</kbd>), editor for 21 DNS record types, proxy toggle & bulk proxying, BIND import/export, public DNS-over-HTTPS checks, SSL/TLS mode settings, certificate packs & origin certificates.
- **Workers**: code editor & module upload, Cron schedules, workers.dev subdomain, Secrets, custom domains & routes, versions and percentage-based traffic splitting.
- **Pages**: projects, deployments, Git branch deploys, retry & rollback, build logs, environment variables / build config patches, custom domains, build-cache purge.
- **Tunnels & Access**: tunnel lifecycle, connector tokens, cloud-managed Ingress JSON config, connections; private network routes, virtual networks & private hostnames; Access apps, policies and service tokens.
- **R2**: buckets & custom domains plus an S3 object browser (list, upload, download, delete, presigned GET/PUT URLs) using a pure Node SigV4 signer.
- **Email Routing**: status, DNS records, verified destination addresses, forwarding / Worker / drop rules and catch-all.
- **AI**: AI Gateway (routes, domains, model aliases, request logs) and a Workers AI model search + inference playground.
- **API Tokens**: permission groups, scope/resource/CIDR policy builder, create, roll, revoke — new token secret is shown once.
- **Demo mode**: one click to explore every page against a rich in-memory dataset without a Cloudflare token; edits never leave memory.

## Develop & verify

Requires Node.js 22+.

```bash
npm install
npm run dev        # Vite HMR + Electron
npm run typecheck
npm test
npm run build
npm run smoke      # Launches Electron against demo data, asserts IPC payloads and sidebar navigation
```

## Package

```bash
npm run pack:win   # NSIS installer + portable EXE -> release/
npm run pack:mac   # DMG + ZIP (unsigned by default: identity=null) -> release/
```

Pushing a `v*` tag to `smile9493/FlareDeck` runs the GitHub Actions release workflow, builds Windows and macOS packages on native runners, writes `SHA256SUMS-*.txt` and publishes a GitHub Release. Unsigned macOS builds can be opened via Finder right-click → **Open**.

## Security notes

Renderer never receives token secrets (`hasSecret` only; blank secret on save keeps the stored one). The network layer blocks non-GET requests unless the selected token has `writes` enabled (GraphQL analytics POST excepted), forbids redirects and path traversal, enforces HTTPS origins and redacts credentials from error messages. Electron runs with `contextIsolation` and `sandbox` enabled and `nodeIntegration` disabled.

MIT License — derived from an upstream MIT-licensed project (original copyright © 2026 Bevelic preserved in `LICENSE`); FlareDeck changes Copyright © 2026 smile9493. Independent open-source project, not affiliated with Cloudflare.

UI attribution: the Windows 11 Fluent restrained theme (color tokens, radii, typography and motion rules) follows Argus 0.9.2 as curated by the `argus-ui` skill in `uiskill`; original theme tokens are from Argus 0.9.2 (`resources/theme.json`, AGPL-3.0). This attribution notice is retained as requested by that skill.
