# Contributing to FlareDeck

1. Fork or clone `https://github.com/smile9493/FlareDeck` and run `npm install` (Node 22+).
2. Run `npm run dev` for live development, or toggle the built-in demo mode to develop without a Cloudflare token.
3. Keep pure validation and types in `src/shared/`, network/security logic in `src/main/api.ts`, product endpoints in `src/main/services/`, and React views in `src/renderer/`.
4. Add Vitest unit tests for new rules or service handlers using mocked `ApiClient` instances — tests must not make real network calls or require real credentials.
5. Before submitting a PR: `npm run typecheck`, `npm test`, `npm run build`, and `npm run smoke`.
6. Never commit API tokens or local workspace files. Report security vulnerabilities privately via GitHub Security Advisories on `smile9493/FlareDeck` instead of public issues.
