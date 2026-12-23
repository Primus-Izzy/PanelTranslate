# Repository Guidelines

## Project Structure & Module Organization
- `src/core` holds OCR, translation, overlay and history; `src/extension` holds the background service worker, the content script, the popup, the settings page, the offscreen page and the local image page. `docs/ARCHITECTURE.md` explains how they work together.
- `manifest.json` is in the root, the icons that ship are in `icons/`, and build output lands in `dist/`. Build, packaging and icon scripts live in `scripts/`.
- Unit tests live in `tests/` (Jest). Browser tests live in `tests/e2e/` (Playwright), with their pages, images and language data in `tests/e2e/fixtures/`. Playwright writes its reports to `test-results/`, which is not committed.

## Build, Test, and Development Commands
- `npm run dev` rebuilds `dist/` on every change; load it through `chrome://extensions` or with `npm run load:chrome`.
- `npm run build` makes the production build; `npm run verify` checks it. `npm run build:full` runs the type check, lint, unit tests and the build in one go.
- `npm run test` runs the unit tests, `npm run test:ci` adds the coverage floor, and `npm run test:e2e` runs the browser tests against `dist/`, so build first.
- `npm run lint`, `npm run format:check` and `npm run type-check` check style, formatting and types; `npm run validate` runs the type check, lint and `test:ci`.
- `npm run package` validates and then zips `dist/` into `paneltranslate-v<version>.zip`. Pushing a `v*` tag publishes a GitHub release with that file, so do not push one without being asked.

## Coding Style & Naming Conventions
- TypeScript/JavaScript uses 2-space indentation, LF endings, and Prettier with `semi: true`, `singleQuote: true`, `printWidth: 100`. `npm run format` covers `src/`.
- Favor explicit return types for exported APIs. Message payloads are `unknown`: check them with `src/core/message-payload.ts` before use.
- Use the path aliases `@core/` and `@extension/` between the two folders, and name files by feature (`usage-limiter.ts`, `bubble-snap.ts`).

## Testing Guidelines
- Place unit specs as `*.test.ts` under `tests/`. The coverage floor is set in `package.json` under `jest.coverageThreshold`.
- Test what a reader sees on a page in `tests/e2e/`; use `npm run test:e2e:headed` to watch it. The browser tests need no network and no API key: a local server and a stand-in for the provider answer everything.
- A fix comes with a test that fails without it.

## Commit & Pull Request Guidelines
- Commits follow `type(scope): summary` in imperative mood, e.g. `feat(extension): add overlay hotkeys`, and include issue references in the footer when relevant.
- Maintain short-lived topic branches (`feature/*`, `fix/*`), document user-visible updates in `CHANGELOG.md`, and link issues via `Fixes #123` in PR descriptions.
- Keep the documents true: a change that a document describes changes that document too, `PRIVACY_POLICY.md` above all.
- Pull requests must provide test evidence, documentation updates, and UI screenshots when applicable; complete the template checklist before requesting review.

## Environment & Configuration
- No configuration is needed to build and test. API keys are entered on the extension's settings page. Only `npm run build:personal` reads a `.env` file, with the key names listed in `README.md`; never commit one.
- Use Node 22.18+ with npm 9+.
- Take package versions that are at least three days old: `npm install --save-dev <package> --before=<date>`. Dependabot waits as long before it offers one, and its updates fail while `package-lock.json` holds a younger one.
