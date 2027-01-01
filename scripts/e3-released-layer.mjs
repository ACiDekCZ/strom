/**
 * Keeps the data layer of a released version for the storage tests (spec 160,
 * E3): the released app's own code from its tag, built the way the tests build
 * today's (src/__tests__/helpers/app-bundle.mjs). A window of that build stands
 * for the older app over the same disk.
 *
 *   node scripts/e3-released-layer.mjs 3.43.0
 *   → test/fixtures/e3/strom-3.43.0-data-layer.js.gz
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { bundleApp, ENTRY } from '../src/__tests__/helpers/app-bundle.mjs';

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) {
    console.error('usage: node scripts/e3-released-layer.mjs <version>');
    process.exit(2);
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'strom-released-'));
try {
    const tar = execFileSync('git', ['archive', `v${version}`, 'src', 'package.json', 'tsconfig.json'], { cwd: root, maxBuffer: 1 << 30 });
    execFileSync('tar', ['-x', '-C', dir], { input: tar });
    symlinkSync(realpathSync(join(root, 'node_modules')), join(dir, 'node_modules'));
    const entry = join(dir, 'src/__tests__/helpers/app-entry.ts');
    mkdirSync(dirname(entry), { recursive: true });
    copyFileSync(ENTRY, entry);
    const code = await bundleApp({ entry, minify: true, version });
    const out = join(root, `test/fixtures/e3/strom-${version}-data-layer.js.gz`);
    mkdirSync(dirname(out), { recursive: true });
    // No time in the header: the same source gives the same file.
    const packed = gzipSync(code, { level: 9 });
    writeFileSync(out, packed);
    console.log(`${out}: ${Math.round(packed.length / 1024)} kB (${Math.round(code.length / 1024)} kB)`);
} finally {
    rmSync(dir, { recursive: true, force: true });
}
