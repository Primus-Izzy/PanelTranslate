#!/usr/bin/env node

/**
 * Personal build: compiles the extension with YOUR API keys embedded, which
 * the background copies into chrome.storage.local on first run. The result
 * is for loading unpacked in your own browser only.
 *
 *   node scripts/build-personal.js        (or: npm run build:personal)
 *
 * Keys are read from .env in the project root (never printed, never
 * committed; .env is gitignored):
 *
 *   GOOGLE_TRANSLATE_API_KEY=...
 *   DEEPL_API_KEY=...
 *   GEMINI_API_KEY=...
 *   OPENAI_API_KEY=...
 *   ANTHROPIC_API_KEY=...
 *
 * The build drops dist/PERSONAL-BUILD-DO-NOT-PUBLISH.txt as a marker, and
 * scripts/package.js refuses to zip a dist that contains it. Run a plain
 * "npm run build" to get a clean, key-free build for the store.
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const envPath = path.join(root, '.env');
const env = { ...process.env, PT_PERSONAL: '1', NODE_ENV: 'production' };

if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    if (line.trim().startsWith('#')) continue;
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !env[m[1]]) {
      env[m[1]] = m[2].trim();
    }
  }
}

const keyVars = [
  'GOOGLE_TRANSLATE_API_KEY',
  'DEEPL_API_KEY',
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
];
const present = keyVars.filter((k) => env[k] && env[k].trim().length > 0);

if (present.length === 0) {
  console.error('No API keys found in .env or the environment; nothing to seed.');
  console.error('Fill .env in the project root, for example:');
  console.error('  GOOGLE_TRANSLATE_API_KEY=AIza...');
  console.error('  DEEPL_API_KEY=xxxxxxxx-...:fx');
  console.error('  GEMINI_API_KEY=AIza...');
  console.error('  OPENAI_API_KEY=sk-...');
  console.error('  ANTHROPIC_API_KEY=sk-ant-...');
  process.exit(1);
}

const names = {
  GOOGLE_TRANSLATE_API_KEY: 'google',
  DEEPL_API_KEY: 'deepl',
  GEMINI_API_KEY: 'gemini',
  OPENAI_API_KEY: 'openai',
  ANTHROPIC_API_KEY: 'anthropic',
};
console.log(`Personal build: seeding keys for ${present.map((k) => names[k]).join(', ')}\n`);

const result = spawnSync('npx', ['webpack', '--mode', 'production'], {
  cwd: root,
  env,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

if (result.status !== 0) {
  process.exit(result.status === null ? 1 : result.status);
}

const marker = path.join(root, 'dist', 'PERSONAL-BUILD-DO-NOT-PUBLISH.txt');
fs.writeFileSync(
  marker,
  [
    'This build embeds personal API keys (seeded into chrome.storage on first run).',
    'Load it unpacked in your own browser only.',
    'Never upload this dist, or a zip of it, to the Chrome Web Store.',
    'For a clean store build, run: npm run build',
    '',
  ].join('\n')
);

console.log('\nPersonal build ready in dist/.');
console.log('Load it at chrome://extensions (Developer mode, Load unpacked), or press Reload if already loaded.');
console.log('Marker written: dist/PERSONAL-BUILD-DO-NOT-PUBLISH.txt — scripts/package.js refuses to zip this build.');
