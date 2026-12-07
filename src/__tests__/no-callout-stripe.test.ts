/**
 * No callout boxes (spec 122): a coloured stripe down the left edge of a box
 * (often on a tinted background) is not part of the app's look. A note, a
 * warning or a list says what it is in words, a severity dot or the app's
 * warning mark, never with a coloured left rim.
 *
 * The test reads the page's styles (index.html) and every CSS written in a
 * source file (src/**\/*.ts) and finds each left edge drawn in a signal colour:
 * `border-left`, `border-left-color`, `border-inline-start(-color)`, or an
 * inset box-shadow that draws only a left line. Only the selectors in ALLOWED
 * may do so; a new callout fails here.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** Signal colours: the app's accents and states, and the saved report's own tokens for them. */
const SIGNAL = /var\(\s*--(?:kf-)?(?:primary|accent|warning|danger|success|info|error)[\w-]*/;

const EDGE_DECL = /(?:^|[;{\s])(border-left(?:-color)?|border-inline-start(?:-color)?)\s*:\s*([^;}`]*)/g;
/** An inset shadow with an x offset and 0 y offset and 0 blur: a vertical line on the left. */
const INSET_LEFT = /box-shadow\s*:\s*([^;}`]*\binset\s+(?!0\s)[^\s;}]+\s+0\s+0\s+[^;}`]*)/g;

/**
 * The only left edges in a signal colour, by file and selector, with why.
 * - .kf-row--error / --warning: the saved report's rows (a document to read and
 *   print, no tint behind them), a thin 2 px rule by the severity, under the
 *   severity's own heading with its dot (spec 122 point 5: kept).
 * - The rest mark the state of a row in a list or a table, not a box of content:
 *   the row shared with other windows or shown outside the filter/list (table
 *   view), the item with the keyboard focus (menus), the chosen line of a scan
 *   and its legend key, the focused row of a reading check and of a fact's sources.
 */
const ALLOWED: ReadonlyArray<{ file: string; selector: string }> = [
    { file: 'src/tree-health-file.ts', selector: '.kf-row--error' },
    { file: 'src/tree-health-file.ts', selector: '.kf-row--warning' },
    { file: 'index.html', selector: '.tv-body .tv-row.is-shared > .tv-cell:first-child' },
    { file: 'index.html', selector: '.tv-body .tv-row.is-shared.sel-opt[aria-selected="true"] > .tv-cell:first-child' },
    { file: 'index.html', selector: '.tv-body .tv-row.is-temp > .tv-cell:first-child' },
    { file: 'index.html', selector: '.tv-body .tv-row.is-outside-list > .tv-cell:first-child' },
    { file: 'index.html', selector: '.tv-menu-item:focus-visible' },
    { file: 'index.html', selector: '.tv-xopt-pick:focus-visible' },
    { file: 'index.html', selector: '.read-scan-line' },
    { file: 'index.html', selector: '.read-lg-key.is-line' },
    { file: 'index.html', selector: '.modal .read-check-row.is-focus' },
    { file: 'index.html', selector: '.person-source-row.is-focus' },
];

function sourceFiles(dir: string): string[] {
    const out: string[] = [];
    for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
            if (name === '__tests__' || name === 'node_modules') continue;
            out.push(...sourceFiles(path));
        } else if (name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts')) {
            out.push(path);
        }
    }
    return out;
}

function stripComments(text: string): string {
    return text.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
}

/** The selector of the rule a declaration at `at` sits in: the text between the rule's `{` and the end before it. */
function selectorAt(text: string, at: number): string {
    const open = text.lastIndexOf('{', at);
    if (open < 0) return '';
    let start = open - 1;
    while (start >= 0 && !'{};`'.includes(text[start])) start--;
    return text.slice(start + 1, open).replace(/\s+/g, ' ').trim();
}

interface Edge { file: string; selector: string; decl: string; }

function findSignalEdges(file: string, raw: string): Edge[] {
    const text = stripComments(raw);
    const out: Edge[] = [];
    for (const m of text.matchAll(EDGE_DECL)) {
        if (SIGNAL.test(m[2])) out.push({ file, selector: selectorAt(text, m.index!), decl: `${m[1]}: ${m[2].trim()}` });
    }
    for (const m of text.matchAll(INSET_LEFT)) {
        if (SIGNAL.test(m[1])) out.push({ file, selector: selectorAt(text, m.index!), decl: `box-shadow: ${m[1].trim()}` });
    }
    return out;
}

function allEdges(): Edge[] {
    const edges = findSignalEdges('index.html', readFileSync(join(ROOT, 'index.html'), 'utf8'));
    for (const path of sourceFiles(join(ROOT, 'src'))) {
        const text = readFileSync(path, 'utf8');
        if (!/border-left|border-inline-start|box-shadow/.test(text)) continue;
        edges.push(...findSignalEdges(relative(ROOT, path), text));
    }
    return edges;
}

const allowed = (e: Edge): boolean => ALLOWED.some(a => a.file === e.file && e.selector.split(',').map(s => s.trim()).includes(a.selector));

describe('no callout boxes (spec 122)', () => {
    it('finds a callout stripe written the usual ways (the scan works)', () => {
        const css = `.note { padding: 8px; border-left: 3px solid var(--accent); background: var(--surface-2); }
            .warn{border-left-color:var(--warning)}
            @media (max-width: 640px) { .x .y { border-inline-start: 2px solid var(--primary-soft); } }
            .z { box-shadow: inset 3px 0 0 var(--danger); }
            .grey { border-left: 1px solid var(--border); }
            .tab { box-shadow: inset 0 -2px 0 var(--primary); }`;
        expect(findSignalEdges('t.css', css).map(e => e.selector)).toEqual(['.note', '.warn', '.x .y', '.z']);
        const ts = 'const CSS = `.a{color:red}\n.b { border-left: 2px solid var(--kf-error) }`;';
        expect(findSignalEdges('t.ts', ts).map(e => e.selector)).toEqual(['.b']);
    });

    it('no left edge in a signal colour outside the allowed list', () => {
        const edges = allEdges();
        expect(edges.filter(e => !allowed(e)).map(e => `${e.file}: ${e.selector} { ${e.decl} }`)).toEqual([]);
    });

    it('every allowed selector is still in use (the list stays honest)', () => {
        const edges = allEdges();
        for (const a of ALLOWED) {
            expect(edges.some(e => e.file === a.file && allowed(e) && e.selector.includes(a.selector)), `${a.file} ${a.selector}`).toBe(true);
        }
    });
});
