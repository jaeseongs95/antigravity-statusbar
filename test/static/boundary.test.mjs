import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { veridgerCase, veridgerKind } from '@jaeseongs95/veridger-test-adapter/veridger-sdk.js';

veridgerKind('SEC');

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function walkFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

const VENDOR_FORBIDDEN_PATTERNS = [
  /antigravity/i,
  /sidecar_sdk/i,
  /window\.sidecar/i,
  /ANTIGRAVITY_/,
  /exa\./,
  /\/preload\.js/,
  /process\.env/,
  /node:fs/,
  /app\.asar/i,
  /SetMendelFlagOverrides/,
  /statusbar_autoinject/i,
];

test('src/core has zero vendor/host/filesystem references', () => {
  const files = walkFiles(path.join(REPO_ROOT, 'src', 'core'));
  assert.ok(files.length >= 5, 'Expected at least 5 files in src/core');

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(REPO_ROOT, file);
    for (const pattern of VENDOR_FORBIDDEN_PATTERNS) {
      assert.equal(
        pattern.test(content),
        false,
        `Forbidden pattern ${pattern} matched in ${rel}`,
      );
    }
  }
});

test('src/ui has zero vendor references, zero innerHTML, zero ../core imports, and zero inline scripts/styles', () => {
  const files = walkFiles(path.join(REPO_ROOT, 'src', 'ui'));
  assert.ok(files.length >= 5, 'Expected at least 5 files in src/ui');

  const uiForbidden = [
    ...VENDOR_FORBIDDEN_PATTERNS,
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /\.\.\/core\b/,
  ];

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(REPO_ROOT, file);
    for (const pattern of uiForbidden) {
      assert.equal(
        pattern.test(content),
        false,
        `Forbidden pattern ${pattern} matched in ${rel}`,
      );
    }

    if (file.endsWith('.html')) {
      assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(content), false, `Inline <script> in ${rel}`);
      assert.equal(/<style\b/i.test(content), false, `Inline <style> in ${rel}`);
      assert.equal(/\son[a-z]+\s*=/i.test(content), false, `Inline event handler in ${rel}`);
    }
  }
});

test('no runtime source code touches app.asar, hooks.json, SetMendelFlagOverrides, legacy statusbar_autoinject, HTML sinks, or direct <style> creation', () => {
  const runtimeDirs = [
    path.join(REPO_ROOT, 'src'),
    path.join(REPO_ROOT, 'sidecars'),
    path.join(REPO_ROOT, 'scripts'),
  ];

  const banned = [
    /app\.asar/i,
    /hooks\.json/i,
    /SetMendelFlagOverrides/,
    /SidecarApp\.sendMessage/,
    /execFileSync/,
    /statusbar_autoinject/i,
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /createElement\s*\(\s*['"]style['"]\s*\)/,
  ];
  for (const dir of runtimeDirs) {
    for (const file of walkFiles(dir)) {
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(REPO_ROOT, file);
      for (const pattern of banned) {
        assert.equal(
          pattern.test(content),
          false,
          `Banned runtime pattern ${pattern} found in ${rel}`,
        );
      }
    }
  }
});

test('TC-ADDON-06: addon renderer modules obey v3 API-First invariants (zero HTML sinks, zero raw <style>, zero hostProfileId, zero GM_xmlhttpRequest, zero manual overlay positioning)', veridgerCase('ANTIGRAVITY_STATUSBAR-TC-SEC-0001', () => {
  const addonDir = path.join(REPO_ROOT, 'src', 'adapters', 'antigravity', 'addon');
  const files = walkFiles(addonDir);
  assert.ok(files.length >= 10, `Expected SOLID addon modules in ${addonDir}, got ${files.length}`);

  const bannedInAddon = [
    /\binnerHTML\b/,
    /\bouterHTML\b/,
    /\binsertAdjacentHTML\b/,
    /\bdocument\.write\b/,
    /createElement\s*\(\s*['"]style['"]\s*\)/,
    /document\.head\.appendChild/,
    /window\.__agyStatusbarInline/,
    /\bGM_xmlhttpRequest\b/,
    /\bGM\.xmlHttpRequest\b/,
    /\bpositionPopoverPortal\b/,
    /\bapplyModalPortalLayout\b/,
    /\.hostProfileId\b/,
    /['"]set-remote-url['"]/,
    /['"]set-remote-token['"]/,
    /['"]remote-connect['"]/,
    /['"]remote-disconnect['"]/,
    /\buserApprovedHttps\b/,
    /data-addon-host-/,
  ];

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(REPO_ROOT, file);
    for (const pattern of bannedInAddon) {
      assert.equal(
        pattern.test(content),
        false,
        `Forbidden v3 pattern ${pattern} matched in ${rel}`,
      );
    }
  }
}));

test('json-settings-store.mjs has zero direct process.env reads', () => {
  const storeFile = path.join(REPO_ROOT, 'src', 'adapters', 'storage', 'json-settings-store.mjs');
  const content = fs.readFileSync(storeFile, 'utf8');
  assert.equal(/process\.env/.test(content), false, 'json-settings-store.mjs must inject dataDir');
});

test('plugin.json, sidecars/statusbar/sidecar.json, and addon-manifest.v4.json declare official v4 schemas', () => {
  const pluginManifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'plugin.json'), 'utf8'));
  const sidecarManifest = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'sidecars', 'statusbar', 'sidecar.json'), 'utf8'),
  );
  const addonManifest = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, 'addon-manifest.v4.json'), 'utf8'),
  );
  assert.equal(fs.existsSync(path.join(REPO_ROOT, 'addon-manifest.v3.json')), false, 'Legacy v3 manifest must be removed');
  assert.equal(pluginManifest.name, 'antigravity-statusbar');
  assert.equal(pluginManifest.version, '6.1.0');
  assert.equal(sidecarManifest.has_web_ui, false);
  assert.equal(sidecarManifest.ui_config, undefined);

  assert.equal(
    addonManifest.$schema,
    'https://github.com/jaeseongs95/extenra/schemas/addon-manifest.v4.schema.json',
  );
  assert.equal(addonManifest.schemaVersion, 4);
  assert.equal(addonManifest.apiVersion, 3);
  assert.equal(addonManifest.pluginId, 'antigravity-statusbar');
  assert.equal(addonManifest.version, '6.1.0');
  assert.equal(addonManifest.trustLevel, 'trusted');
  assert.deepEqual(addonManifest.compatibility?.surfaces, ['desktop', 'remote-web']);
  assert.equal(addonManifest.compatibility?.minHostVersion, '6.1.0');
  assert.deepEqual(addonManifest.update, {
    github: 'jaeseongs95/antigravity-statusbar',
    checksumAsset: 'SHA256SUMS.txt',
    channel: 'stable',
  });
  assert.deepEqual(addonManifest.capabilities, ['renderer']);
  assert.deepEqual(addonManifest.entry?.rendererBundle, {
    rootDir: 'runtime/renderer',
    entryFile: 'index.js',
    format: 'cjs',
  });
  assert.equal(addonManifest.entry?.mainHookScript, null);
  assert.match(addonManifest.integrity?.rendererBundleSha256 || '', /^[a-f0-9]{64}$/);
  assert.deepEqual(addonManifest.permissions, {
    ui: {
      toasts: true,
      dialogs: true,
      overlays: true,
      commands: true,
      statusItems: false,
      settingsPages: true,
      canvas: true,
    },
    services: {
      provide: [
        {
          name: 'host.statusbar',
          allowedCallers: [],
        },
      ],
    },
    net: {
      localLoopback: ['antigravity-sidecar'],
    },
    dom: {
      documentTransform: false,
      anchors: ['status-bar', 'active-composer', 'conversation-view'],
    },
  });
  assert.deepEqual(addonManifest.settingsBridge, {
    fileName: 'antigravity-statusbar-runtime.json',
    maxBytes: 16384,
    rejectSecrets: true,
  });
  assert.equal(addonManifest.configBridge, undefined);
  assert.equal(addonManifest.uiSlots.length, 1, 'v3 manifest must declare only the status-bar Tier-3 slot (no manual overlay/modal slots)');
  assert.equal(addonManifest.uiSlots[0].slot, 'status-bar');
  assert.equal(addonManifest.uiSlots[0].exclusive, true);
  assert.equal(addonManifest.uiSlots[0].anchor, 'status-bar');
  assert.equal(addonManifest.uiSlots[0].shadow, true);
  assert.equal(addonManifest.loadOrder, 50);
});

test('STATUSBAR_STYLES and OVERLAY_SURFACE_STYLES comply with addon-host v3 strict owner-CSS security rules', async () => {
  const { STATUSBAR_STYLES } = await import('../../src/adapters/antigravity/addon/styles.mjs');
  const { OVERLAY_SURFACE_STYLES } = await import('../../src/adapters/antigravity/addon/surface-styles.mjs');
  const allowedAtRules = new Set([
    '@media',
    '@supports',
    '@keyframes',
    '@-webkit-keyframes',
    '@layer',
  ]);
  for (const [name, css] of [
    ['STATUSBAR_STYLES', STATUSBAR_STYLES],
    ['OVERLAY_SURFACE_STYLES', OVERLAY_SURFACE_STYLES],
  ]) {
    const atMatches = css.match(/@[a-z-]+/gi) || [];
    for (const rule of atMatches) {
      assert.ok(
        allowedAtRules.has(rule.toLowerCase()),
        `Forbidden @-rule in ${name}: ${rule}`,
      );
    }
    assert.equal(/:\s*has\s*\(/i.test(css), false, `:has() is forbidden in ${name}`);
    assert.equal(/&[^;{}]*[+~]/.test(css), false, `Nested sibling selector forbidden in ${name}`);
    assert.equal(/<\s*\/\s*style/i.test(css), false, `Closing style tag forbidden in ${name}`);
    const stack = [];
    let quote = null;
    for (let i = 0; i < css.length; i += 1) {
      const ch = css[i];
      if (quote) {
        if (ch === '\\') {
          i += 1;
        } else if (ch === quote) {
          quote = null;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '{') {
        stack.push('}');
      } else if (ch === '(') {
        stack.push(')');
      } else if (ch === '[') {
        stack.push(']');
      } else if (ch === '}' || ch === ')' || ch === ']') {
        assert.equal(stack.pop(), ch, `Unbalanced delimiter ${ch} in ${name} at offset ${i}`);
      }
    }
    assert.equal(quote, null, `Unclosed string literal in ${name}`);
    assert.equal(stack.length, 0, `Unclosed block delimiter in ${name}`);
  }
  assert.equal(STATUSBAR_STYLES.includes('.agy-inline-popover'), false, 'Manual popover CSS must be removed in v3');
  assert.equal(STATUSBAR_STYLES.includes('.agy-inline-modal'), false, 'Manual modal CSS must be removed in v3');
});

test('TC-ZERO-DEP-01: runtime has zero external npm dependencies (compatible with Extenra zero-node_modules GitHub installer)', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.deepEqual(
    Object.keys(pkg.dependencies || {}),
    [],
    'package.json dependencies must remain empty so Extenra GitHub Release updates never crash on missing node_modules',
  );

  const runtimeDirs = [
    path.join(REPO_ROOT, 'src'),
    path.join(REPO_ROOT, 'sidecars'),
    path.join(REPO_ROOT, 'scripts'),
  ];
  const importSpecRe = /\b(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const dir of runtimeDirs) {
    for (const file of walkFiles(dir)) {
      if (!file.endsWith('.mjs') && !file.endsWith('.js')) continue;
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(REPO_ROOT, file);
      for (const m of content.matchAll(importSpecRe)) {
        const spec = m[1] || m[2];
        if (!spec) continue;
        const allowed = spec.startsWith('node:') || spec.startsWith('./') || spec.startsWith('../');
        assert.equal(
          allowed,
          true,
          `External bare import '${spec}' is forbidden in runtime file ${rel} (Extenra strips node_modules on update)`,
        );
      }
    }
  }

  const installDocPairs = [
    ['README.md', 'README.ko.md'],
    ['docs/guides/installation.md', 'docs/guides/installation.ko.md'],
    ['docs/tutorials/getting-started.md', 'docs/tutorials/getting-started.ko.md'],
    ['docs/guides/migration.md', 'docs/guides/migration.ko.md'],
  ];
  const staleInstallRe = /--omit=dev|install (?:production|runtime) dependencies|(?:프로덕션\s*)?런타임\s*의존성(?:을)?\s*설치/i;
  for (const [enDoc, koDoc] of installDocPairs) {
    for (const relDoc of [enDoc, koDoc]) {
      const docText = fs.readFileSync(path.join(REPO_ROOT, relDoc), 'utf8');
      assert.ok(
        docText.includes('npm run install-plugin'),
        `${relDoc} must document npm run install-plugin`,
      );
      assert.equal(
        staleInstallRe.test(docText),
        false,
        `${relDoc} must not instruct installing external runtime dependencies (--omit=dev)`,
      );
    }
  }
});

test('TC-BOUNDARY-STORAGE-01: src/adapters/storage has zero imports from src/adapters/antigravity (shared fs-safety decoupling)', () => {
  const storageDir = path.join(REPO_ROOT, 'src', 'adapters', 'storage');
  const files = walkFiles(storageDir);
  assert.ok(files.length > 0, 'Expected storage adapter modules');
  for (const file of files) {
    const rel = path.relative(REPO_ROOT, file);
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(
      /\.\.\/antigravity\//.test(content),
      false,
      `${rel} must not import from ../antigravity/ (use ../shared/fs-safety.mjs instead)`,
    );
  }
  assert.equal(
    fs.existsSync(path.join(REPO_ROOT, 'src', 'adapters', 'antigravity', 'fs-safety.mjs')),
    false,
    'Legacy src/adapters/antigravity/fs-safety.mjs must not exist',
  );
  assert.equal(
    fs.existsSync(path.join(REPO_ROOT, 'src', 'adapters', 'shared', 'fs-safety.mjs')),
    true,
    'Shared src/adapters/shared/fs-safety.mjs must exist',
  );
});

test('TC-NO-VM-OR-DYNAMIC-EVAL-01: repository source, scripts, sidecars, and tests contain zero node:vm or dynamic eval/Function usage', () => {
  const selfPath = path.resolve(fileURLToPath(import.meta.url));
  const scanDirs = ['src', 'sidecars', 'scripts', 'test'].map((d) => path.join(REPO_ROOT, d));
  const forbidden = [
    /['"]node:vm['"]/,
    /\bvm\.runIn\w*\b/,
    /\bnew\s+vm\.Script\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
  ];
  for (const dir of scanDirs) {
    for (const file of walkFiles(dir)) {
      if (path.resolve(file) === selfPath) continue;
      if (!file.endsWith('.mjs') && !file.endsWith('.js') && !file.endsWith('.cjs')) continue;
      const rel = path.relative(REPO_ROOT, file);
      const content = fs.readFileSync(file, 'utf8');
      for (const re of forbidden) {
        assert.equal(re.test(content), false, `Forbidden dynamic execution pattern ${re} matched in ${rel}`);
      }
    }
  }
});
