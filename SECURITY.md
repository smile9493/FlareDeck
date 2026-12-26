# Security Policy

FlareDeck stores Cloudflare API tokens locally and sends them directly to the configured API endpoints (Cloudflare API by default, plus explicitly configured R2 S3 endpoints).

## Reporting a vulnerability

Please use GitHub Security Advisories on <https://github.com/smile9493/FlareDeck/security/advisories/new>. Do not include real API tokens, account IDs or production DNS data in reports.

## Security model

- Tokens and S3 secrets never cross the preload bridge back to the renderer; workspace views expose `hasSecret` only.
- Workspace files are encrypted with Electron `safeStorage` (DPAPI / macOS Keychain) when available, otherwise AES-256-GCM with a local `device.key` file. Anyone with read access to both the user profile and key file can decrypt the workspace, so protect OS user accounts.
- Non-GET requests require the selected token's `writes` flag (except Cloudflare GraphQL analytics POST). Destructive deletes require exact object-name confirmation in the UI.
- Requests enforce HTTPS, reject redirects and dot-segment / encoded-dot path traversal, block IP/format-invalid proxies, and redact token strings from surfaced error messages.
- Renderer runs sandboxed with `contextIsolation` and without `nodeIntegration`. External links are opened via the OS browser and new windows are denied.
