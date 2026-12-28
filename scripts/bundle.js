/**
 * Build script - creates a single strom.html file with inlined JS
 */

import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'fs';
import { relative, resolve } from 'path';
import { deflateRawSync } from 'zlib';
import { build, buildSync, transformSync } from 'esbuild';

// Build the TypeScript bundle first. Inject the app version from package.json
// so the About dialog and export metadata always match the released version.
console.log('Building TypeScript...');
const pkgVersion = JSON.parse(readFileSync('package.json', 'utf-8')).version;

// "What's new" after an update: the section of this version from each
// changelog (CHANGELOG.md, .cs.md, .de.md, .pl.md), cut by the same code the app's
// tests check (src/release-notes.ts), embedded so the dialog needs no network.
const notesHelper = buildSync({
    entryPoints: ['src/release-notes.ts'], bundle: true, format: 'esm', platform: 'neutral', write: false,
});
const { changelogSection, changelogFileName, CHANGELOG_LANGUAGES } = await import(
    'data:text/javascript;base64,' + Buffer.from(notesHelper.outputFiles[0].text).toString('base64'));
const sections = {};
for (const lang of CHANGELOG_LANGUAGES) {
    const file = changelogFileName(lang);
    sections[lang] = existsSync(file) ? changelogSection(readFileSync(file, 'utf-8'), pkgVersion) : null;
}
const releaseNotes = { version: pkgVersion, sections };
console.log('What\'s new sections: ' + CHANGELOG_LANGUAGES.map(l => `${l} ${sections[l] ? 'yes' : 'none'}`).join(', '));

// "How Strom works": strom-doc at the commit package.json "stromDoc" pins,
// vendored in vendor/strom-doc (scripts/pin-strom-doc.mjs). Converted by the
// code the tests check (src/help/help-convert.ts; it throws on a link to a
// missing number or a chapter missing in a language), each language deflated
// and embedded: the help needs no network and no file next to the app.
const helpData = await buildHelpData();
console.log('Help: strom-doc ' + helpData.docVersion.slice(0, 12) + ', '
    + Object.entries(helpData.langs).map(([l, b64]) => `${l} ${Math.round(b64.length / 1024)}kb`).join(', '));

async function buildHelpData() {
    const pin = JSON.parse(readFileSync('package.json', 'utf-8')).stromDoc;
    const dir = 'vendor/strom-doc';
    const vendored = existsSync(`${dir}/PIN`) ? readFileSync(`${dir}/PIN`, 'utf-8').trim() : '';
    if (!pin || vendored !== pin) {
        throw new Error(`help: vendor/strom-doc is at "${vendored}", package.json "stromDoc" is "${pin}" (npm run help:pin)`);
    }
    const files = {};
    const walk = (path, rel) => {
        for (const name of readdirSync(path).sort()) {
            const full = `${path}/${name}`;
            const key = rel ? `${rel}/${name}` : name;
            if (statSync(full).isDirectory()) walk(full, key);
            else if (name.endsWith('.md')) files[key] = readFileSync(full, 'utf-8');
        }
    };
    walk(dir, '');
    const helper = buildSync({
        entryPoints: ['src/help/help-convert.ts'], bundle: true, format: 'esm', platform: 'neutral', write: false,
    });
    const { convertHelp, embedHelp } = await import(
        'data:text/javascript;base64,' + Buffer.from(helper.outputFiles[0].text).toString('base64'));
    return embedHelp(convertHelp(files, pin), data => deflateRawSync(data, { level: 9 }));
}

// The worker that seals a device's photo for PUT /device/media (spec 094 P3):
// bundled on its own and embedded as text, started from a blob URL.
const mediaSealWorker = buildSync({
    entryPoints: ['src/device/media-seal-worker.ts'], bundle: true, minify: true, format: 'iife', platform: 'browser', write: false,
}).outputFiles[0].text;

// The worker of the page's heavy pure-JS work without WebCrypto (SHA-256, a
// gateway's answer opened: src/heavy-job.ts), embedded likewise.
const heavyWorker = buildSync({
    entryPoints: ['src/heavy-worker.ts'], bundle: true, minify: true, format: 'iife', platform: 'browser', write: false,
}).outputFiles[0].text;

// The start of the app is mostly the browser reading its script (before this,
// two thirds of the time to a ready page), so what a start does not need is
// beside the script, as text the browser does not read as code:
// - the packs of the languages other than English (src/strings.ts reads one
//   when the app first needs it), each bundled on its own from strings.ts,
// - the help (src/help/help-data.ts).
const besideScript = [
    ...[['cs', 'stringsCZ'], ['de', 'stringsDE'], ['pl', 'stringsPL']].map(([lang, name]) => {
        const pack = minify => buildSync({
            stdin: { contents: `import { ${name} } from './src/strings.ts'; globalThis.__stromLangPack = ${name};`, resolveDir: '.', loader: 'ts' },
            bundle: true, minify, format: 'iife', platform: 'browser', write: false,
            define: { __LANG_PACKS_BESIDE__: 'true' },
        }).outputFiles[0].text;
        // A pack has a copy of what it uses: the app's current language would stay at its first value there.
        const live = /^\s*(?:var|let|const) (strings|currentLanguage|stringsEN) =/m.exec(pack(false));
        if (live) throw new Error(`the ${lang} strings use "${live[1]}" of src/strings.ts: name the pack itself (${name}.…)`);
        const code = pack(true);
        return embedText(`strom-lang-${lang}`, 'text/plain', code);
    }),
    // '<' as an escape, as jsonForScript in src/export.ts: no value can end the element.
    embedText('strom-help-data', 'application/json', JSON.stringify(helpData).replace(/</g, '\\u003c')),
].join('\n');

/** An element that only carries text. Its code may not end it or open a comment in it (HTML's rules for a script's text). */
function embedText(id, type, text) {
    if (/<\/script|<!--/i.test(text)) throw new Error(`${id}: its text would break out of its element`);
    return `<script type="${type}" id="${id}">${text.trimEnd()}</script>`;
}

// `import('./x.js')` in one file makes esbuild wrap x and all it imports in
// functions run on demand. The whole app was so wrapped, and a wrapped module
// is read twice: once skipped over, once run. All of it is in this one file
// anyway, so the import becomes the module's entry in a list, filled after
// main.ts has run: the same promise, one microtask later as before, and the
// modules run in the order of their static imports.
const lazyImports = new Map();
const inlineDynamicImports = {
    name: 'inline-dynamic-imports',
    setup(b) {
        const tsconfigRaw = readFileSync('tsconfig.json', 'utf-8');
        b.onResolve({ filter: /^strom:/ }, a => ({ path: a.path, namespace: 'strom' }));
        b.onLoad({ filter: /^strom:lazy$/, namespace: 'strom' }, () => ({ contents: 'export const lazy = [];', loader: 'js' }));
        b.onLoad({ filter: /[\\/]src[\\/].*\.ts$/ }, a => {
            const source = readFileSync(a.path, 'utf-8');
            if (!source.includes('import(')) return undefined;
            // Types first: an import('…') left after that is a real one.
            const js = transformSync(source, { loader: 'ts', target: 'esnext', tsconfigRaw, sourcefile: a.path }).code;
            let found = false;
            const contents = js.replace(/\bimport\("(\.[^"]+)\.js"\)/g, (_m, path) => {
                found = true;
                return `Promise.resolve().then(() => __lazy[${lazyImports.get(resolve(a.path, '..', path))}])`;
            });
            return found ? { contents: `import { lazy as __lazy } from 'strom:lazy';\n${contents}`, loader: 'js' } : undefined;
        });
    },
};
// Which modules those are, before the bundle: its entry names them.
for (const [file, input] of Object.entries((await build({
    entryPoints: ['src/main.ts'], bundle: true, write: false, metafile: true, outfile: 'dist/bundle.js', logLevel: 'warning',
})).metafile.inputs)) {
    for (const i of input.imports) {
        if (i.kind !== 'dynamic-import' || i.external) continue;
        const path = resolve(i.path).replace(/\.ts$/, '');
        if (!lazyImports.has(path)) lazyImports.set(path, lazyImports.size);
    }
}
const lazyList = [...lazyImports.keys()].map(p => './' + relative('.', p).replace(/\\/g, '/') + '.ts');

const bundled = await build({
    stdin: {
        contents: [
            "import './src/main.ts';",
            "import { lazy } from 'strom:lazy';",
            ...lazyList.map((p, i) => `import * as m${i} from '${p}';`),
            `lazy.push(${lazyList.map((_, i) => `m${i}`).join(', ')});`,
        ].join('\n'),
        resolveDir: '.', loader: 'js',
    },
    bundle: true,
    minify: true,
    metafile: true,
    outfile: 'dist/bundle.js',
    define: {
        __APP_VERSION__: JSON.stringify(pkgVersion),
        __RELEASE_NOTES__: JSON.stringify(releaseNotes),
        __MEDIA_SEAL_WORKER__: JSON.stringify(mediaSealWorker),
        __HEAVY_WORKER__: JSON.stringify(heavyWorker),
        __LANG_PACKS_BESIDE__: 'true',
    },
    plugins: [inlineDynamicImports],
    logLevel: 'warning',
});
const leftDynamic = Object.entries(bundled.metafile.inputs)
    .filter(([, input]) => input.imports.some(i => i.kind === 'dynamic-import')).map(([file]) => file);
if (leftDynamic.length) throw new Error(`a dynamic import the build does not know: ${leftDynamic.join(', ')}`);

// Read the HTML template and JS bundle
const html = readFileSync('index.html', 'utf-8');
const js = readFileSync('dist/bundle.js', 'utf-8');

// Replace external script with inline script
// Note: We must escape $ in the replacement string to prevent backreference interpretation
// $$ in the replacement string becomes a literal $
const escapedJs = js.replace(/\$/g, '$$$$');
const output = html.replace(
    '<script src="dist/bundle.js"></script>',
    `${besideScript.replace(/\$/g, '$$$$')}\n    <script>${escapedJs}</script>`
)
    // The styles without their comments and indents (a third of them), the
    // rules as they are: esbuild's whitespace pass only, no merging.
    .replace(/<style>([\s\S]*?)<\/style>/, (_m, css) => `<style>${transformSync(css, { loader: 'css', minifyWhitespace: true }).code}</style>`)
    // Closed dialogs arrive hidden, as src/ui/closed-popups.ts would mark them at the start: in WebKit one
    // write of `hidden` on a styled page takes 5-10 ms (every `:has(… [hidden])` rule is checked), times 61.
    .replace(/<div class="modal-overlay"(?=[ >])/g, '$& hidden data-closed-guard="hidden"')
    // Stamp the About dialog's version into the static HTML too. The runtime
    // overwrites it anyway (ui/misc.ts), but the release process polls the
    // deployed page for '>X.Y.Z<' — that marker must exist in the raw HTML.
    .replace(/(<span id="about-version">)[^<]*(<\/span>)/, `$1${pkgVersion}$2`);

// Write the single-file output
writeFileSync('strom.html', output);

console.log('✓ Created strom.html (single file, ' + Math.round(output.length / 1024) + 'kb)');
