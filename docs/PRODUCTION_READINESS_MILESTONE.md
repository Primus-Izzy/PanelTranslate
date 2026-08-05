# Production Readiness Milestone

## 1. Secure Translation Credentials (Critical)
- Remove hard-coded API keys from `src/core/translation/index.ts` and ensure providers are configured only when user-supplied keys exist.
- Add secure key management in the options UI (input, validation, masked display) and persist to `chrome.storage.local` with background sanitisation.
- Update the background service to react to key changes, wire providers dynamically, and surface clear error messaging when credentials are missing or invalid.
- [x] Expand unit tests around translation engine configuration to cover missing keys, provider fallback, and cache invalidation (2025-09-25).

## 2. Provider Health & Rate Limiting (High)
- Track provider availability metrics and bubble them to the popup/options UI so users can see throttling or outages.
- Implement exponential backoff and per-provider circuit breakers to protect against API bans.
- Enforce cost controls via `costOptimizer` thresholds wired to user settings (daily/monthly limits) and emit notifications when thresholds approach limits.
- Capture structured error logs via the error reporter with anonymised payloads for easier triage.

## 3. Packaging & Release Hygiene (High)
- Automate `npm run verify`, `npm run build`, and `npm run package:{chrome,firefox}` in CI with artifact uploads for QA.
- Validate manifest permissions against Chrome Web Store policies and document required review notes (external API usage, telemetry flags).
- Produce a release checklist detailing smoke tests, version bumps, and changelog updates for each cut.

## 4. End-to-End Reliability (Medium)
- Add Playwright scenarios that exercise translation of sample panels, including OCR failure fallbacks and overlay rendering validation.
- Seed deterministic fixtures in `test-assets/` for non-Latin scripts (JP, KR, CN) and assert translation overlay accuracy.
- Wire Playwright traces to `test-results/` and integrate into CI gating to catch regressions before release.

## 5. Documentation & Support (Medium)
- Update onboarding docs to describe credential setup, privacy controls, and troubleshooting flow for rate-limit errors.
- Publish a user-facing status page (static JSON) and teach the extension to display maintenance notices when outages occur.
- Capture FAQs in `docs/` with escalation paths for enterprise users and bug-report templates tied to provider diagnostics.
