# Contributing to PanelTranslate

Bug reports, fixes, tests, better documentation and ideas are all welcome. This page explains how to set the project up, what a change needs, and how to report a problem.

## Set it up

You need Node.js 22.18 or newer with npm, Git, and Chrome 116 or newer.

1. Fork the repository on GitHub, then clone your fork:

   ```bash
   git clone https://github.com/YOUR_USERNAME/PanelTranslate.git
   cd PanelTranslate
   git remote add upstream https://github.com/Primus-Izzy/PanelTranslate.git
   ```

2. Install the dependencies. This also makes a first build in `dist/`:

   ```bash
   npm ci
   ```

3. Load the extension: open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose `dist/`.

4. While you work, let the build follow your changes:

   ```bash
   npm run dev
   ```

   After a change, click the reload arrow on the extension's card in `chrome://extensions`, then reload the page you test on.

You add API keys on the extension's own settings page. No `.env` file is needed; only `npm run build:personal` reads one (see the [README](README.md)).

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains how the parts work together, and [BUILD.md](BUILD.md) lists every command.

## Make a change

1. For a new feature, open an issue first, so that we can agree on it before you spend time on it. The [roadmap](ROADMAP.md) lists the ideas so far, and what will not be built.
2. Work on a branch of your own, for example `fix/linked-images`.
3. Add or change tests along with the code. A bug fix needs a test that fails without it.
4. Add a line to [CHANGELOG.md](CHANGELOG.md) for anything a user would notice, and correct any document that your change makes untrue.
5. Run the checks:

   ```bash
   npm run validate
   npm run format:check
   npm run build
   npm run test:e2e
   ```

   `validate` checks the types, runs the linter, and runs the unit tests with the coverage floor. The browser tests need `npx playwright install chromium` once; [TESTING_NOTES.md](TESTING_NOTES.md) has the details.

6. Commit with a message like `fix(content): keep the overlay on the image`: the kind of change, the part of the extension, and what it does.
7. Push your branch and open a pull request. The template asks what the change does and how you tested it. GitHub runs the same checks, and they have to pass before a maintainer merges it.

## How the code is written

- **TypeScript** for everything in `src/`. A message from another part of the extension arrives as `unknown`: check it before you use it, with `src/core/message-payload.ts`.
- **Prettier** decides the format: 2 spaces, single quotes, semicolons, lines of up to 100 characters. `npm run format` applies it.
- **ESLint** uses the recommended rules for JavaScript and TypeScript; `eslint.config.js` has the settings. An unused variable is an error unless its name starts with `_`.
- **Names:** camelCase for variables and functions, PascalCase for classes and types.
- **Comments** say why the code is the way it is, not what it does.
- **Everything that runs is in the package.** Chrome does not allow an extension to load code from elsewhere.
- **No new permission without a good reason.** Chrome shows permissions to the user, and the store asks about each of them.

## Tests

Unit tests are in `tests/core`, `tests/extension` and `tests/unit`. `tests/setup.ts` replaces Chrome, Tesseract and the canvas with stand-ins, and provides `TestUtils` with a few ready-made images, regions and translations. `tests/unit/history.test.ts` is a short example to start from.

Browser tests are in `tests/e2e`. They load the built extension into a real Chromium, so build first.

No test may need an API key or call a real provider. If a test needs a picture, draw it yourself or use a work whose license allows it.

## Report a problem or suggest something

Open an issue at <https://github.com/Primus-Izzy/PanelTranslate/issues/new/choose> and pick a template. For a bug, these help most:

- the address of the page, or a screenshot of it;
- your Chrome version (at `chrome://version`) and the extension's version (at `chrome://extensions`);
- whether you use Classic or AI mode, and which provider;
- what the message on the page said.

**Never post an API key.** Chrome's console can show one: a failed request to Google is listed with its full address, which ends in `key=` and your key. Remove it before you paste.

## Code of conduct

We want everyone to feel welcome here, regardless of age, body size, disability, ethnicity, gender identity and expression, level of experience, nationality, personal appearance, race, religion, or sexual identity and orientation.

So be respectful, accept criticism of your work with good grace, and be kind to people who know less than you do. Sexualized language or images, insults, personal or political attacks, harassment, and publishing someone's private information without their permission are not acceptable.

Maintainers may edit or remove contributions that break these rules. Report a problem by opening an issue at <https://github.com/Primus-Izzy/PanelTranslate/issues>, or privately to the maintainer through their GitHub profile, <https://github.com/Primus-Izzy>.
