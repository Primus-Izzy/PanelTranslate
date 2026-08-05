# Repository Guidelines

## Project Structure & Module Organization
- `src/core` hosts OCR, translation, and overlay services; `src/extension` contains background, content, and popup code; shared helpers stay in `src/utils`.
- Browser assets sit in `public`; build artifacts land in `dist`; contributor docs and playbooks live under `docs/`; automation and packaging scripts live in `scripts/`.
- Tests live in `tests/` (unit and integration) with fixtures in `test-assets/`; Playwright output and traces persist in `test-results/` for review.

## Build, Test, and Development Commands
- `npm run dev` watches the extension bundle for local work; load the unpacked build via `npm run load:chrome` or `npm run load:firefox` once `dist/` is ready.
- `npm run build` emits the production bundle; `npm run build:full` executes the scripted packaging workflow used by CI.
- `npm run test`, `npm run test:coverage`, and `npm run test:e2e` cover Jest coverage and Playwright suites; run `npm run verify` before release tagging.
- `npm run lint`, `npm run format:check`, and `npm run type-check` enforce linting, formatting, and TS sanity; `npm run validate` chains the quality gates plus CI-safe tests.

## Coding Style & Naming Conventions
- TypeScript/JavaScript uses 2-space indentation, LF endings, and the repo Prettier defaults (`semi: true`, `singleQuote: true`, `printWidth: 100`).
- Favor explicit return types for exported APIs and keep `console` usage behind feature flags or debug wrappers to satisfy the ESLint `no-console` rule.
- Use path aliases (`@/`, `@core/`, `@extension/`, `@utils/`) to avoid brittle relatives and name files by feature (`ocr-engine.ts`, `popup.store.ts`).

## Testing Guidelines
- Jest drives unit coverage with a 70% global threshold; place specs as `*.test.ts` under `tests/` or beside the source they exercise.
- Snapshot-heavy UI work belongs in Playwright (`tests/e2e/`); use `npm run test:e2e:headed` when reproducing flakiness before filing issues.
- Keep fixtures in `test-assets/` synced with expectations and only update `test-results/` baselines when reviewers sign off.

## Commit & Pull Request Guidelines
- Commits follow `type(scope): summary` in imperative mood, e.g. `feat(extension): add overlay hotkeys`, and include issue references in the footer when relevant.
- Maintain short-lived topic branches (`feature/*`, `fix/*`), document user-visible updates in `CHANGELOG.md`, and link issues via `Fixes #123` in PR descriptions.
- Pull requests must provide test evidence, documentation updates, and UI screenshots when applicable; complete the template checklist before requesting review.

## Environment & Configuration
- Copy `.env.example` to `.env`, supply API keys for Google Translate, DeepL, and Tesseract worker paths, and never commit populated secrets.
- Use Node 18+ with npm 9+; run `npm run clean` before packaging and rely on `scripts/package.js` plus `npm run package:chrome|firefox` for release artifacts.