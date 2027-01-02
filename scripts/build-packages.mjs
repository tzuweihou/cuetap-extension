#!/usr/bin/env node
/**
 * CueTap Single-Codebase Dual-Platform Packager
 * Generates clean, store-ready archives from the single Manifest V3 source tree:
 *   1. cuetap-v<version>-chrome-edge.zip  (Chrome Web Store + Microsoft Edge Add-ons)
 *   2. cuetap-v<version>-firefox.zip      (Mozilla Add-ons / AMO, Firefox 140+ MV3)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT = path.resolve(__dirname, '..');

const CHROME_ONLY_PERMISSIONS = new Set(['sidePanel', 'tabCapture', 'offscreen']);
const SHARED_DIRS = ['_locales', 'background', 'content', 'icons', 'popup', 'shared', 'sidepanel'];

export function buildFirefoxManifest(chromeManifest) {
  const fx = structuredClone(chromeManifest);
  delete fx.minimum_chrome_version;
  delete fx.side_panel;

  fx.background = {
    scripts: [chromeManifest.background?.service_worker || 'background/service-worker.js'],
    type: chromeManifest.background?.type || 'module'
  };

  fx.sidebar_action = {
    default_title: chromeManifest.action?.default_title || '__MSG_extName__',
    default_panel: chromeManifest.side_panel?.default_path || 'sidepanel/sidepanel.html',
    default_icon: chromeManifest.action?.default_icon || chromeManifest.icons
  };

  fx.permissions = (chromeManifest.permissions || []).filter(
    (perm) => !CHROME_ONLY_PERMISSIONS.has(perm)
  );

  fx.browser_specific_settings = {
    gecko: {
      id: 'cuetap@tzuweihou.github.io',
      strict_min_version: '140.0',
      data_collection_permissions: {
        required: ['websiteContent']
      }
    }
  };

  return fx;
}

function copyFilteredDir(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyFilteredDir(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function zipStageDir(stageDir, outZipPath) {
  fs.rmSync(outZipPath, { force: true });
  execFileSync('zip', ['-r', '-q', outZipPath, '.'], { cwd: stageDir, stdio: 'inherit' });
}

export function buildAllPackages(outDir = path.resolve(ROOT, '..')) {
  const chromeManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const version = chromeManifest.version;
  fs.mkdirSync(outDir, { recursive: true });

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cuetap-build-'));
  try {
    // 1. Chrome & Edge package
    const chromeStage = path.join(tmpRoot, 'chrome-edge');
    fs.mkdirSync(chromeStage, { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'manifest.json'), path.join(chromeStage, 'manifest.json'));
    for (const dir of [...SHARED_DIRS, 'offscreen']) {
      copyFilteredDir(path.join(ROOT, dir), path.join(chromeStage, dir));
    }
    const chromeZip = path.join(outDir, `cuetap-v${version}-chrome-edge.zip`);
    zipStageDir(chromeStage, chromeZip);

    // 2. Firefox AMO package (excludes Chrome-only offscreen/ and injects Firefox MV3 manifest)
    const firefoxStage = path.join(tmpRoot, 'firefox');
    fs.mkdirSync(firefoxStage, { recursive: true });
    const firefoxManifest = buildFirefoxManifest(chromeManifest);
    fs.writeFileSync(
      path.join(firefoxStage, 'manifest.json'),
      `${JSON.stringify(firefoxManifest, null, 2)}\n`,
      'utf8'
    );
    for (const dir of SHARED_DIRS) {
      copyFilteredDir(path.join(ROOT, dir), path.join(firefoxStage, dir));
    }
    const firefoxZip = path.join(outDir, `cuetap-v${version}-firefox.zip`);
    zipStageDir(firefoxStage, firefoxZip);

    return {
      version,
      chromeZip,
      firefoxZip,
      chromeSize: fs.statSync(chromeZip).size,
      firefoxSize: fs.statSync(firefoxZip).size,
      firefoxManifest
    };
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const customOutDir = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(ROOT, '..');
  const result = buildAllPackages(customOutDir);
  console.log(`✅ Built CueTap v${result.version} store packages:`);
  console.log(`   - Chrome/Edge: ${result.chromeZip} (${(result.chromeSize / 1024).toFixed(1)} KB)`);
  console.log(`   - Firefox AMO: ${result.firefoxZip} (${(result.firefoxSize / 1024).toFixed(1)} KB)`);
}
