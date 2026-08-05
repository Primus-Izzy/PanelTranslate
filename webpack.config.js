const path = require('path');
const webpack = require('webpack');
const CopyWebpackPlugin = require('copy-webpack-plugin');
const TerserPlugin = require('terser-webpack-plugin');

const isProduction = process.env.NODE_ENV === 'production';

// Personal builds only (scripts/build-personal.js sets PT_PERSONAL=1): embed
// the owner's API keys so the background can seed chrome.storage on first
// run. Every other build compiles __PT_SEEDED_KEYS__ to null, so store
// packages are strictly bring-your-own-key.
const seededKeys =
  process.env.PT_PERSONAL === '1'
    ? {
        google: process.env.GOOGLE_TRANSLATE_API_KEY || '',
        deepl: process.env.DEEPL_API_KEY || '',
        gemini: process.env.GEMINI_API_KEY || '',
        openai: process.env.OPENAI_API_KEY || '',
        anthropic: process.env.ANTHROPIC_API_KEY || '',
      }
    : null;

// Personal builds also carry OCR traineddata inside the extension, so classic
// mode never depends on the community tessdata CDN (which has real outages).
// The .gz files under tests/e2e/fixtures/tessdata are the pristine 4.0.0
// models (same content the CDN serves); they double as the bundle source.
const bundledTessdataLangs =
  process.env.PT_PERSONAL === '1' ? ['eng', 'jpn', 'kor', 'chi_sim'] : null;

module.exports = {
  mode: isProduction ? 'production' : 'development',
  devtool: isProduction ? false : 'cheap-module-source-map',

  entry: {
    background: './src/extension/background/index.ts',
    content: './src/extension/content/index.ts',
    popup: './src/extension/popup/index.ts',
    options: './src/extension/options/index.ts',
    offscreen: './src/extension/offscreen/index.ts',
    local: './src/extension/local/index.ts',
  },

  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
    clean: true,
  },

  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.jsx'],
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@core': path.resolve(__dirname, 'src/core'),
      '@utils': path.resolve(__dirname, 'src/utils'),
      '@extension': path.resolve(__dirname, 'src/extension'),
    },
  },

  module: {
    rules: [
      {
        test: /\.tsx?$/,
        use: {
          loader: 'ts-loader',
          options: {
            compilerOptions: {
              noEmit: false,
              declaration: false,
              declarationMap: false,
              sourceMap: false,
            },
          },
        },
        exclude: /node_modules/,
      },
      {
        test: /\.css$/,
        use: ['style-loader', 'css-loader'],
      },
      {
        test: /\.(png|svg|jpg|jpeg|gif)$/i,
        type: 'asset/resource',
        generator: {
          filename: 'assets/[name][ext]',
        },
      },
    ],
  },

  plugins: [
    new webpack.DefinePlugin({
      __PT_SEEDED_KEYS__: JSON.stringify(seededKeys),
      __PT_BUNDLED_TESSDATA__: JSON.stringify(bundledTessdataLangs),
    }),
    new CopyWebpackPlugin({
      patterns: [
        { from: 'manifest.json', to: 'manifest.json' },
        { from: 'icons', to: 'icons', noErrorOnMissing: true },
        { from: 'src/extension/content/content.css', to: 'content.css' },
        { from: 'src/extension/popup/popup.html', to: 'popup.html' },
        { from: 'src/extension/popup/popup.css', to: 'popup.css' },
        { from: 'src/extension/options/options.html', to: 'options.html' },
        { from: 'src/extension/options/options.css', to: 'options.css' },
        { from: 'src/extension/options/error-report.css', to: 'error-report.css', noErrorOnMissing: true },
        { from: 'src/extension/offscreen/offscreen.html', to: 'offscreen.html' },
        { from: 'src/extension/local/local.html', to: 'local.html' },
        { from: 'src/extension/local/local.css', to: 'local.css' },
        // Tesseract runtime: worker + the SIMD wasm core (self-contained .wasm.js).
        // Chrome 116+ always supports SIMD, so the plain variant is dead weight.
        { from: 'node_modules/tesseract.js/dist/worker.min.js', to: 'tesseract/worker.min.js' },
        {
          from: 'node_modules/tesseract.js-core/tesseract-core-simd.wasm.js',
          to: 'tesseract/core/tesseract-core-simd.wasm.js',
        },
        // Personal builds only: in-extension traineddata (see bundledTessdataLangs).
        ...(bundledTessdataLangs ?? []).map((lang) => ({
          from: `tests/e2e/fixtures/tessdata/${lang}.traineddata.gz`,
          to: `tessdata/${lang}.traineddata.gz`,
        })),
      ],
    }),
  ],

  optimization: {
    minimize: isProduction,
    minimizer: isProduction
      ? [
          new TerserPlugin({
            terserOptions: {
              compress: {
                drop_debugger: true,
              },
            },
          }),
        ]
      : [],
    // No chunk splitting: MV3 service workers and content scripts need
    // self-contained bundles; shared-chunk loading breaks both.
    splitChunks: false,
    runtimeChunk: false,
  },

  target: 'web',

  performance: {
    hints: false,
  },

  stats: {
    children: false,
    modules: false,
    chunks: false,
    chunkModules: false,
  },
};
