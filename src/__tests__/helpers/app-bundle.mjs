/**
 * The app's data layer as one script whose globals come from outside: every
 * call of it is a window of its own (app-page.ts). Plain JavaScript, so the
 * tool that keeps the released version's layer (scripts/e3-released-layer.mjs)
 * builds it the same way from another folder.
 */
import { build } from 'esbuild';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ENTRY = join(HERE, 'app-entry.ts');

/** What the script gets in place of the browser's globals. */
export const PAGE_GLOBALS = [
    'window', 'document', 'navigator', 'location', 'indexedDB', 'IDBKeyRange', 'localStorage', 'sessionStorage', 'BroadcastChannel',
    'Date', 'Math', 'crypto', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'console', 'fetch', 'URL', '__page',
];

/**
 * @param {{ entry?: string, minify?: boolean, version?: string, change?: (code: string, path: string) => string }} [o]
 *   `change`: rewrites a module of the app before it is bundled (a deliberate fault, undo-frozen.mjs)
 * @returns {Promise<string>} the script's text: a body for `(function(<PAGE_GLOBALS>) { … })`, returning the exports
 */
export async function bundleApp(o = {}) {
    const built = await build({
        entryPoints: [resolve(o.entry ?? ENTRY)],
        bundle: true, write: false, format: 'iife', globalName: '__app', platform: 'browser', target: 'es2022',
        minify: o.minify ?? false, minifySyntax: true, legalComments: 'none', logLevel: 'silent',
        // The other languages' texts are not part of the data.
        define: { globalThis: '__page', __LANG_PACKS_BESIDE__: 'true', ...(o.version ? { __APP_VERSION__: JSON.stringify(o.version) } : {}) },
        loader: { '.json': 'json' },
        plugins: o.change ? [{
            name: 'change',
            setup(b) {
                b.onLoad({ filter: /[\\/]src[\\/][^_]*\.ts$/ }, async args => {
                    const { readFile } = await import('node:fs/promises');
                    const text = await readFile(args.path, 'utf8');
                    return { contents: o.change(text, args.path.replaceAll('\\', '/')), loader: 'ts' };
                });
            },
        }] : [],
    });
    return `${built.outputFiles[0].text}\nreturn __app;`;
}

/** The script as a function to call once per window. */
export function pageFunction(code) {
    return new Function(...PAGE_GLOBALS, code);
}
