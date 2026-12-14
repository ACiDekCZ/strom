/**
 * No callout boxes (spec 122): a coloured stripe down the left edge of a box
 * (often on a tinted background) is not part of the app's look. A note, a
 * warning or a list says what it is in words, a severity dot or the app's
 * warning mark, never with a coloured left rim.
 *
 * The test reads the page's styles (index.html) and every CSS written in a
 * source file (src/**\/*.ts) and finds each left edge drawn in a signal colour:
 * `border-left`, `border-left-color`, `border-inline-start(-color)`, an inset
 * box-shadow that draws only a left line, or a rule whose `border-width`
 * (`border-style`, `border-color`) leaves only its left side drawn. A signal
 * colour is one of the app's accents or states, or a literal colour (`#hex`,
 * `rgb()`, `hsl()`, a named one) that is not a grey. Only the selectors in
 * ALLOWED may do so; a new callout fails here.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** Signal colours: the app's accents and states, and the saved report's own tokens for them. */
const SIGNAL_VAR = /var\(\s*--(?:kf-)?(?:primary|accent|warning|danger|success|info|error)[\w-]*/;

/** Named colours that are no signal: greys, black and white, none at all. */
const NEUTRAL_NAMES = new Set(['black', 'white', 'silver', 'gainsboro', 'whitesmoke', 'snow', 'transparent', 'currentcolor',
    'inherit', 'initial', 'unset', 'revert']);

/** The CSS named colours (CSS Color 4), greys among them. */
const NAMED = new Set(('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood '
    + 'cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey '
    + 'darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey '
    + 'darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite '
    + 'gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon '
    + 'lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue '
    + 'lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid '
    + 'mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin '
    + 'navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip '
    + 'peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell '
    + 'sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white '
    + 'whitesmoke yellow yellowgreen').split(' '));

/** How far a literal colour is from a grey: (max - min) of its channels, 0–1. A beige line (#ddd4c2, 0.11) is a grey here. */
const CHROMA_SIGNAL = 0.25;

function chroma(r: number, g: number, b: number): number {
    return (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
}

function hexChroma(hex: string): number {
    const h = hex.length <= 4 ? [...hex].map(c => c + c).join('') : hex.slice(0, 6);
    return chroma(parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16));
}

/** A colour in the value that signals: an accent or state token, or a literal colour that is no grey. */
function isSignal(value: string): boolean {
    if (SIGNAL_VAR.test(value)) return true;
    const v = value.toLowerCase();
    for (const m of v.matchAll(/#([0-9a-f]{3,8})\b/g)) {
        if ([3, 4, 6, 8].includes(m[1].length) && hexChroma(m[1]) >= CHROMA_SIGNAL) return true;
    }
    for (const m of v.matchAll(/rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)/g)) {
        const ch = [m[1], m[2], m[3]].map(x => x.endsWith('%') ? parseFloat(x) * 2.55 : parseFloat(x));
        if (chroma(ch[0], ch[1], ch[2]) >= CHROMA_SIGNAL) return true;
    }
    for (const m of v.matchAll(/hsla?\(\s*[\d.]+(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/g)) {
        const s = parseFloat(m[1]) / 100, l = parseFloat(m[2]) / 100;
        if (s * (1 - Math.abs(2 * l - 1)) >= CHROMA_SIGNAL) return true;
    }
    // Named colours outside var() fallbacks' greys: a word standing alone, not part of a name or a token.
    for (const m of v.replace(/var\(\s*--[\w-]+/g, ' ').matchAll(/(?<![\w-])([a-z]+)(?![\w-])/g)) {
        if (NAMED.has(m[1]) && !NEUTRAL_NAMES.has(m[1]) && !/gr[ae]y/.test(m[1])) return true;
    }
    return false;
}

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
 *   and its legend key.
 * - Never the lists of a person or a research (Sources, Materials, the Queue): their rows are cards, and a
 *   coloured rim on a rounded, tinted row reads as a callout (the "AI arc" of 12 Dec 2026, allowed here by
 *   mistake for the sources of a fact until 1214), nor the rows of a reading check (a stripe on a tinted row until
 *   1214, now the selection line). NEVER_ALLOWED keeps them out of this list.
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

/** 1–4 box values (top right bottom left) as the four sides. */
function sides(value: string): [string, string, string, string] {
    const v = value.trim().split(/\s+(?![^(]*\))/);
    const [t, r = t, b = t, l = r] = v;
    return [t, r, b, l];
}

const isZero = (w: string | undefined): boolean => w === undefined || /^(?:0(?:\.0+)?[a-z%]*|none|hidden)$/.test(w.trim());

/**
 * A rule whose border longhands draw only its left side in a signal colour:
 * `border-style: solid; border-width: 0 0 0 4px; border-color: var(--warning)`,
 * `border-left-width` / `border-inline-start-width` with the others none. The
 * declarations are taken in order, `border` and `border-width` setting every side.
 */
function longhandLeftEdges(file: string, text: string): Edge[] {
    const out: Edge[] = [];
    for (const m of text.matchAll(/([^{}`;]*)\{([^{}`]*)\}/g)) {
        const body = m[2];
        if (!/border-(?:width|style|color|left-width|inline-start-width)\s*:/.test(body)) continue;
        const width: string[] = ['', '', '', ''];
        const color: string[] = ['', '', '', ''];
        let style = '';
        for (const d of body.split(';')) {
            const i = d.indexOf(':');
            if (i < 0) continue;
            const prop = d.slice(0, i).trim().toLowerCase();
            const value = d.slice(i + 1).replace(/!important/, '').trim();
            if (prop === 'border' || prop === 'border-left' || prop === 'border-inline-start') {
                const w = value.match(/(?:^|\s)(\d[\d.]*[a-z]*|0|thin|medium|thick)(?=\s|$)/)?.[1] ?? 'medium';
                const none = /(?:^|\s)(?:none|hidden)(?:\s|$)/.test(value) || value === '0';
                const ws = none ? '0' : w;
                if (prop === 'border') { width.fill(ws); color.fill(value); style = none ? 'none' : 'solid'; } else { width[3] = ws; color[3] = value; }
            } else if (prop === 'border-width') {
                sides(value).forEach((w, k) => { width[k] = w; });
            } else if (prop === 'border-left-width' || prop === 'border-inline-start-width') {
                width[3] = value;
            } else if (/^border-(?:top|right|bottom|block-start|block-end|inline-end)-width$/.test(prop)) {
                width[{ top: 0, 'block-start': 0, right: 1, 'inline-end': 1, bottom: 2, 'block-end': 2 }[prop.slice(7, -6)]!] = value;
            } else if (prop === 'border-color') {
                sides(value).forEach((c, k) => { color[k] = c; });
            } else if (prop === 'border-left-color' || prop === 'border-inline-start-color') {
                color[3] = value;
            } else if (prop === 'border-style') {
                style = value;
            }
        }
        const drawn = (k: number): boolean => width[k] !== '' && !isZero(width[k]);
        if (!drawn(3) || drawn(0) || drawn(1) || drawn(2)) continue;
        if (width.slice(0, 3).some(w => w === '')) continue;
        if (/^(?:none|hidden)$/.test(sides(style || 'none')[3])) continue;
        if (!isSignal(color[3])) continue;
        out.push({ file, selector: m[1].replace(/\s+/g, ' ').trim(), decl: `border-width: ${width.join(' ')}; border-color: ${color[3]}` });
    }
    return out;
}

function findSignalEdges(file: string, raw: string): Edge[] {
    const text = stripComments(raw);
    const out: Edge[] = [];
    for (const m of text.matchAll(EDGE_DECL)) {
        if (isSignal(m[2])) out.push({ file, selector: selectorAt(text, m.index!), decl: `${m[1]}: ${m[2].trim()}` });
    }
    for (const m of text.matchAll(INSET_LEFT)) {
        if (isSignal(m[1])) out.push({ file, selector: selectorAt(text, m.index!), decl: `box-shadow: ${m[1].trim()}` });
    }
    for (const e of longhandLeftEdges(file, text)) {
        if (!out.some(o => o.selector === e.selector)) out.push(e);
    }
    return out;
}

function allEdges(): Edge[] {
    const edges = findSignalEdges('index.html', readFileSync(join(ROOT, 'index.html'), 'utf8'));
    for (const path of sourceFiles(join(ROOT, 'src'))) {
        const text = readFileSync(path, 'utf8');
        if (!/border-left|border-inline-start|box-shadow|border-width/.test(text)) continue;
        edges.push(...findSignalEdges(relative(ROOT, path), text));
    }
    return edges;
}

/** Rows of the person's and the research's lists and of a reading check, which never get a left stripe (1214). */
const NEVER_ALLOWED = /person-source|source-row|material|waiting|queue|read-check-row/;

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

    it('finds a stripe in a literal colour and one drawn by the border longhands (finding 2 of the 1207 check)', () => {
        const css = `.lit { border-inline-start: 3px solid #c0392b; background:#fff3cd }
            .rgb { border-left: 4px solid rgb(192, 57, 43); }
            .hsl { border-left: 4px solid hsl(6deg 63% 46%); }
            .named { border-left: 3px solid orange; }
            .long { border-style: solid; border-width: 0 0 0 4px; border-color: var(--warning) }
            .long-lit { border: 0 solid; border-left-width: 3px; border-left-color: #2e86de; }
            .grey-lit { border-left: 1px solid rgba(128,128,128,0.45); }
            .beige-lit { border-left: 2px solid var(--line-color, #ddd4c2); }
            .grey-name { border-left: 2px solid darkgray; }
            .frame { border-style: solid; border-width: 1px; border-color: var(--warning); }
            .two { border-width: 0 0 2px 4px; border-style: solid; border-color: var(--primary); }
            .grey-long { border-style: solid; border-width: 0 0 0 4px; border-color: #ccc; }
            .no-style { border-style: none; border-width: 0 0 0 4px; border-color: var(--danger); }`;
        expect(findSignalEdges('t.css', css).map(e => e.selector).sort()).toEqual(['.hsl', '.lit', '.long', '.long-lit', '.named', '.rgb']);
    });

    // A scan of every stylesheet and source file, not a measure of speed: about 2 s alone, five times that
    // under a full local run's load (the default 5 s cut it off twice), so it gets room to finish.
    const SCAN_TIMEOUT = 60_000;

    it('no left edge in a signal colour outside the allowed list', () => {
        const edges = allEdges();
        expect(edges.filter(e => !allowed(e)).map(e => `${e.file}: ${e.selector} { ${e.decl} }`)).toEqual([]);
    }, SCAN_TIMEOUT);

    it('the rows of the sources, materials and queue lists and of a reading check are never allowed a stripe (1214)', () => {
        expect(ALLOWED.filter(a => NEVER_ALLOWED.test(a.selector)).map(a => a.selector)).toEqual([]);
        expect(allEdges().filter(e => NEVER_ALLOWED.test(e.selector)).map(e => `${e.file}: ${e.selector}`)).toEqual([]);
    }, SCAN_TIMEOUT);

    it('every allowed selector is still in use (the list stays honest)', () => {
        const edges = allEdges();
        for (const a of ALLOWED) {
            expect(edges.some(e => e.file === a.file && allowed(e) && e.selector.includes(a.selector)), `${a.file} ${a.selector}`).toBe(true);
        }
    }, SCAN_TIMEOUT);
});
