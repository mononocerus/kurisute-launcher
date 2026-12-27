'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

// Hot-updatable frontend & helper files (keeps update payload ~40KB!)
const PATCH_FILES = [
  'ui/index.html',
  'ui/styles.css',
  'ui/i18n.js',
  'ui/renderer.js',
  'ui/training.js',
  'ui/accounts.js',
  'services/training-planner.js',
  'services/training-sources.js',
  'services/game-scripts.js',
  'services/subscription-parser.js',
  'services/proxy-manager.js',
  'services/cache-manager.js',
  'services/config-store.js',
  'services/translator.js',
  'services/localization-patcher.js',
  'services/auto-runner.js',
  'services/growth-tracker.js',
  'services/tower-helper.js',
  'services/quest-helper.js',
  'services/gacha-helper.js',
  'assets/zh-missing-dict.json',
  'assets/en-ui-dict.json',
  'assets/name-glossary.json'
];

const filesMap = {};
for (const rel of PATCH_FILES) {
  const full = path.join(ROOT, 'src', rel);
  if (fs.existsSync(full)) {
    filesMap[rel] = fs.readFileSync(full, 'utf8');
  }
}

const outDir = path.join(ROOT, 'dist');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'hot-patch.json');

const payload = {
  version: pkg.version,
  minCoreVersion: '2.2.0',
  generatedAt: new Date().toISOString(),
  files: filesMap
};

fs.writeFileSync(outFile, JSON.stringify(payload), 'utf8');
const kb = (fs.statSync(outFile).size / 1024).toFixed(1);
console.log(`Generated ${outFile} (v${pkg.version}, ${Object.keys(filesMap).length} files, ${kb} KB)`);
