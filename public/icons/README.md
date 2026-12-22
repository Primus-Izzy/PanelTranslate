# Placeholder icons

The SVG files here are placeholders drawn by `scripts/create-icons.js` (`npm run icons`). They are not part of the extension. The icons it uses are the PNG files in [`icons/`](../../icons), which the build copies into `dist/`.

`npm run icons:convert` turns the placeholders into PNG files. It needs the `sharp` package, which the project does not install.
