/**
 * The family book ("Kniha rodu 2", 1031 §5): the orchestrator and its blocks.
 * Determinism, living-person privacy in the text, the line tree, the contents
 * and the index (all four modes), no stray markdown, sources numbered once by
 * first occurrence, the order of chapters along the line, the research
 * controls on screen only, the parts, the CSS of the running heads, the
 * estimate. Pure — no DOM. Invented names only.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { buildFamilyBook, tocHtml } from '../book.js';
import { BOOK_PART_KEYS, BookOptions, bookPartAvailability, defaultBookOptions, effectiveBookParts, estimateBook } from '../book-options.js';
import { buildBookModel } from '../book-model.js';
import { cssString, rodPagesCss } from '../book-css.js';
import { BOOK_WINDOW_SCRIPT } from '../book-window.js';
import { printedUrl } from '../book-blocks.js';
import { buildLineages, rodPlaceSpans, rods } from '../lineage.js';
import { cleanWorkNote } from '../person-page.js';
import { proseHtml } from '../story-text.js';
import { getDemoTree } from '../demo-tree.js';
import { setLanguage } from '../strings.js';
import { StromData, PersonId, PartnershipId, Person, Partnership, Source, Gender } from '../types.js';
import { PrivacyMode } from '../privacy.js';
import { budgetReport, measureAgainstBudget } from './helpers/perf-budget.js';

/** Calibration rounds for the estimate's budget: about as long as the estimate itself. */
const ESTIMATE_CALIBRATION_ROUNDS = 4;
/** Best time of those rounds on the reference machine at rest (Apple M-series laptop, vitest). */
const ESTIMATE_CALIBRATION_REFERENCE_MS = 22;
/** The estimate's budget on a thousand people (normalized ms). */
const ESTIMATE_BUDGET_MS = 50;

const NOW = new Date('2026-10-31T12:00:00Z');
const ENV = { now: NOW, dateLabel: 'sestaveno 31. 10. 2026' };

afterEach(() => setLanguage('cs'));

interface Opts {
    birthDate?: string; deathDate?: string; birthPlace?: string; deathPlace?: string;
    notes?: string; isDeceased?: boolean; marriedSurname?: string;
    parentIds?: string[]; childIds?: string[]; partnerships?: string[]; sourceIds?: string[]; birthSourceIds?: string[];
}

function p(id: string, first: string, last: string, gender: Gender, o: Opts = {}): Person {
    return {
        id: id as PersonId, firstName: first, lastName: last, gender, isPlaceholder: false,
        parentIds: (o.parentIds ?? []) as PersonId[],
        childIds: (o.childIds ?? []) as PersonId[],
        partnerships: (o.partnerships ?? []) as PartnershipId[],
        ...(o.birthDate ? { birthDate: o.birthDate } : {}),
        ...(o.deathDate ? { deathDate: o.deathDate } : {}),
        ...(o.birthPlace ? { birthPlace: o.birthPlace } : {}),
        ...(o.deathPlace ? { deathPlace: o.deathPlace } : {}),
        ...(o.notes ? { notes: o.notes } : {}),
        ...(o.isDeceased !== undefined ? { isDeceased: o.isDeceased } : {}),
        ...(o.marriedSurname ? { marriedSurname: o.marriedSurname } : {}),
        ...(o.sourceIds ? { sourceIds: o.sourceIds } : {}),
        ...(o.birthSourceIds ? { birthSourceIds: o.birthSourceIds } : {}),
    };
}

function u(id: string, a: string, b: string, kids: string[], extra: Partial<Partnership> = {}): Partnership {
    return { id: id as PartnershipId, person1Id: a as PersonId, person2Id: b as PersonId, status: 'married', childIds: kids as PersonId[], ...extra };
}

function tree(persons: Person[], unions: Partnership[], sources?: Record<string, Source>): StromData {
    return {
        persons: Object.fromEntries(persons.map(x => [x.id, x])) as StromData['persons'],
        partnerships: Object.fromEntries(unions.map(x => [x.id, x])) as StromData['partnerships'],
        ...(sources ? { sources } : {}),
    };
}

/**
 * The Ostružník line over four generations; the last two are living
 * (Zdeněk * 1950 and his wife Radmila Mlhovcová * 1952, their son Ondřej * 1980).
 */
function ostruznik(): StromData {
    return tree([
        p('f', 'Bohumil', 'Ostružník', 'male', { birthDate: '1850', deathDate: '1920', birthPlace: 'Lhota', partnerships: ['u1'], childIds: ['v', 'a'], sourceIds: ['s1'] }),
        p('fw', 'Ludmila', 'Sejková', 'female', { birthDate: '1855', deathDate: '1930', partnerships: ['u1'], childIds: ['v', 'a'] }),
        p('v', 'Vojtěch', 'Ostružník', 'male', { birthDate: '1880', deathDate: '1950', birthPlace: 'Lhota', parentIds: ['f', 'fw'], partnerships: ['u2'], childIds: ['z'], birthSourceIds: ['s3'], sourceIds: ['s1'] }),
        p('a', 'Anna', 'Ostružníková', 'female', { birthDate: '1883', deathDate: '1960', parentIds: ['f', 'fw'] }),
        p('vw', 'Terezie', 'Hrabcová', 'female', { birthDate: '1885', deathDate: '1960', partnerships: ['u2'], childIds: ['z'] }),
        p('z', 'Zdeněk', 'Ostružník', 'male', { birthDate: '1950', birthPlace: 'Brno', isDeceased: false, parentIds: ['v', 'vw'], partnerships: ['u3'], childIds: ['o'], sourceIds: ['s5'] }),
        p('zw', 'Radmila', 'Mlhovcová', 'female', { birthDate: '1952', isDeceased: false, marriedSurname: 'Ostružníková', partnerships: ['u3'], childIds: ['o'] }),
        p('o', 'Ondřej', 'Ostružník', 'male', { birthDate: '1980', isDeceased: false, parentIds: ['z', 'zw'] }),
    ], [
        u('u1', 'f', 'fw', ['v', 'a'], { startDate: '1878', startPlace: 'Lhota', sourceIds: ['s2'] }),
        u('u2', 'v', 'vw', ['z'], { startDate: '1905' }),
        u('u3', 'z', 'zw', ['o'], { startDate: '1975', startPlace: 'Brno' }),
    ], {
        s1: { id: 's1', title: 'Matrika Lhota 1850', repository: 'Archiv Kapradina', reference: 'sv. 3, s. 12' },
        s2: { id: 's2', title: 'Matrika oddaných Lhota 1878' },
        s3: { id: 's3', title: 'Matrika narozených Lhota 1880', url: 'https://example.org/scan/lhota/1880/page-0012' },
        s4: { id: 's4', title: 'Nikým necitovaný pramen' },
        s5: { id: 's5', title: 'Matrika narozených Brno 1950' },
    });
}

/** The parts of a document: contents, the line tree, the chapters, the index. */
function regions(html: string): { toc: string; lineage: string; text: string; index: string } {
    const cut = (from: string, to: string): string => {
        const a = html.indexOf(from);
        if (a < 0) return '';
        const b = html.indexOf(to, a);
        return html.slice(a, b < 0 ? undefined : b);
    };
    return {
        toc: cut('<nav class="book-sheet book-front book-toc"', '</nav>'),
        lineage: cut('<section class="book-rod-lineage', '</section>'),
        text: cut('<article', '<section class="book-sheet book-back'),
        index: cut('class="book-index"', '</section>'),
    };
}

describe('buildFamilyBook: the document', () => {
    it('is the same for the same data and options (now and the date injected)', () => {
        const a = buildFamilyBook(ostruznik(), { lang: 'cs', detail: 'all' }, ENV);
        const b = buildFamilyBook(ostruznik(), { lang: 'cs', detail: 'all' }, ENV);
        expect(a).toBe(b);
        expect(buildFamilyBook(getDemoTree(), { lang: 'en' }, ENV)).toBe(buildFamilyBook(getDemoTree(), { lang: 'en' }, ENV));
        expect(a.startsWith('<!DOCTYPE html>')).toBe(true);
        expect(a).toContain('sestaveno 31. 10. 2026');
        // The only script is the window's own (contents, the "⋯" menu, the current chapter): nothing from the data.
        expect(a.split('<script').length - 1).toBe(1);
        expect(a).toContain(`<script>${BOOK_WINDOW_SCRIPT}</script>`);
    });

    it('has a title page and contents as front matter, a part per lineage with its named page, the back matter', () => {
        const html = buildFamilyBook(ostruznik(), { lang: 'cs', privacy: 'full' }, { ...ENV, treeName: 'Rodina z Lhoty' });
        expect(html).toContain('<section class="book-sheet book-front book-title-page" id="book-title-page">');
        expect(html).toContain('<h1>Rodina z Lhoty</h1>');
        expect(html).toContain('<div class="book-title-sub">1850–1980</div>');
        expect(html).toContain('<nav class="book-sheet book-front book-toc" id="book-toc">');
        expect(html).toContain('<section class="book-sheet book-rod rod-1" id="rod-1">');
        expect(html).toContain('.rod-1 { page: rod-1; }');
        expect(html).toContain('@page rod-1 { @top-left { content: "Rod Ostružník";');
        expect(html).toContain('@bottom-center { content: counter(page);');
        expect(html).toContain('id="book-sources"');
        expect(html).toContain('id="book-index"');
        // No drawn tree page any more (no SVG with HTML inside it).
        expect(html).not.toContain('foreignObject');
    });

    it('an embedded font carries its license notice', () => {
        const html = buildFamilyBook(ostruznik(), { lang: 'cs' }, { ...ENV, fontCss: "@font-face { font-family: 'Strom Serif'; }" });
        expect(html).toMatch(/<!-- Strom Serif: [^>]*Source Serif 4[^>]*SIL Open Font License, Version 1\.1[^>]*-->\n<style>@font-face/);
        expect(buildFamilyBook(ostruznik(), { lang: 'cs' }, ENV)).not.toContain('Open Font License');
    });

    it('leaves out the parts switched off', () => {
        const off = { ...defaultBookOptions('cs').parts, toc: false, index: false, sources: false, tree: false };
        const html = buildFamilyBook(ostruznik(), { lang: 'cs', privacy: 'full', parts: off }, ENV);
        expect(html).not.toContain('id="book-toc"');
        expect(html).not.toContain('id="book-index"');
        expect(html).not.toContain('id="book-sources"');
        expect(html).not.toContain('class="book-p"');
        expect(html).not.toContain('class="book-rod-lineage');
        // The families are always in.
        expect(html).toContain('id="kap-1"');
    });

    it('takes its headings from the book language, not the app language', () => {
        setLanguage('cs');
        const de = buildFamilyBook(ostruznik(), { lang: 'de', privacy: 'full' }, ENV);
        expect(de).toContain('<html lang="de">');
        expect(de).toContain('Stammlinie Ostružník');
        expect(de).not.toContain('Rejstřík');
    });

    it('a saved file has no research controls and a toolbar with Print only', () => {
        const d = ostruznik();
        d.persons['v' as PersonId].story = { status: 'draft', text: 'Vojtěch byl kovář.' };
        const env = { ...ENV, approveStoryUrl: () => 'strom-research://story?tree=x&person=P0001&do=final' };
        const screen = buildFamilyBook(d, { lang: 'cs', privacy: 'full' }, env);
        expect(screen).toContain('<p class="book-story-approve"><a href="strom-research://story?tree=x&amp;person=P0001&amp;do=final">Schválit ve výzkumu<span class="book-open-mark"');
        expect(screen).toMatch(/@media print \{[\s\S]*?\.book-story-approve[^{]*\{ display: none !important; \}/);
        for (const act of ['options', 'save', 'share']) expect(screen).toContain(`data-book-act="${act}"`);
        expect(screen).toMatch(/<button[^>]*data-book-ui="close"/);
        const saved = buildFamilyBook(d, { lang: 'cs', privacy: 'full' }, { ...env, forSave: true });
        expect(saved).not.toContain('book-story-approve"><a');
        expect(saved).not.toContain('data-book-act="');
        expect(saved).not.toMatch(/<button[^>]*data-book-ui="close"/);
        expect(saved).not.toMatch(/<button[^>]*data-book-ui="more"/);
        expect(saved).toContain('data-book-ui="print"');
        expect(saved).toContain('class="book-side"');
        expect(saved).toContain('Vojtěch byl kovář.');
    });

    it('the window has a toolbar with the title and the estimate and a side contents linking every anchor (§6.1)', () => {
        const html = buildFamilyBook(ostruznik(), { lang: 'cs', privacy: 'full' }, { ...ENV, treeName: 'Rodina z Lhoty' });
        const pages = estimateBook(ostruznik(), { ...defaultBookOptions('cs'), privacy: 'full' }).pages;
        expect(html).toContain(`<span class="book-bar-name">Rodina z Lhoty</span><span class="book-bar-pages"> · asi ${pages} `);
        const start = html.indexOf('<nav class="book-side"');
        const side = html.slice(start, html.indexOf('</nav>', start));
        const hrefs = [...side.matchAll(/href="#([^"]+)"/g)].map(m => m[1]);
        expect(hrefs.slice(0, 5)).toEqual(['book-title-page', 'book-toc', 'rod-1', 'rod-1-tree', 'kap-1']);
        expect(hrefs).toContain('book-index');
        // Every link of the side contents has its anchor in the book.
        for (const id of hrefs) expect(html).toContain(`id="${id}"`);
        expect(side).toContain('>1 · Bohumil a Ludmila</a>');
        expect(side).toContain('>Rod Ostružník</a>');
        // Print hides the window's controls.
        expect(html).toContain('.book-toolbar, .book-side, .book-more { display: none !important; }');
        // Each life chart carries the printed column's set and the phone's set (switched by @media), as a saved file does.
        const chart = html.slice(html.indexOf('<div class="book-chart">'));
        expect(chart).toMatch(/^<div class="book-chart"><div class="pp-chart"[^>]*><div class="pp-chart-set pp-chart-set--wide">/);
        expect(chart).toContain('<div class="pp-chart-set pp-chart-set--narrow" aria-hidden="true">');
        expect(html).toMatch(/@media \(max-width: 640px\) \{\s*\.pp-chart-set--wide \{ display: none; \}\s*\.pp-chart-set--narrow \{ display: block; \}/);
    });
});

describe('living-person privacy in the text, the line tree, the contents and the index', () => {
    const living = ['Zdeněk', 'Radmila', 'Ondřej'];

    it('full: the living are named everywhere', () => {
        const r = regions(buildFamilyBook(ostruznik(), { lang: 'cs', privacy: 'full' }, ENV));
        expect(r.toc).toContain('Zdeněk Ostružník a Radmila Ostružníková');
        expect(r.lineage).toContain('Zdeněk Ostružník');
        expect(r.text).toContain('Radmila Ostružníková');
        expect(r.index).toContain('Ostružník Ondřej');
        expect(r.lineage.match(/class="book-lineage-row"/g)).toHaveLength(5);
    });

    for (const mode of ['initials', 'anonymous', 'minimal'] as PrivacyMode[]) {
        it(`${mode}: no living first name anywhere; the regions are there`, () => {
            const html = buildFamilyBook(ostruznik(), { lang: 'cs', privacy: mode }, ENV);
            const r = regions(html);
            for (const region of [r.toc, r.lineage, r.text, r.index]) expect(region.length).toBeGreaterThan(0);
            for (const name of living) expect(html, name).not.toContain(name);
            // The dead stay readable.
            expect(r.toc).toContain('Vojtěch Ostružník a Terezie Hrabcová');
            expect(r.index).toContain('Ostružník Bohumil');
            // A living person's source is gone, a dead one's stays.
            expect(html).not.toContain('Matrika narozených Brno 1950');
            expect(html).toContain('Matrika Lhota 1850');
        });
    }

    it('initials and hidden names: no lineage is named for the living, no surname of theirs leaks', () => {
        for (const mode of ['initials', 'anonymous'] as PrivacyMode[]) {
            const html = buildFamilyBook(ostruznik(), { lang: 'cs', privacy: mode }, ENV);
            expect(html, mode).not.toContain('Mlhovc');
            expect(html, mode).not.toContain('Brno');
            // The living are not rows of the line tree (full: five rows).
            expect(regions(html).lineage.match(/class="book-lineage-row"/g)).toHaveLength(3);
        }
        const r = regions(buildFamilyBook(ostruznik(), { lang: 'cs', privacy: 'initials' }, ENV));
        expect(r.index).toContain('(* 1950)');
    });

    it('"Living person" in the book language', () => {
        setLanguage('cs');
        const en = buildFamilyBook(ostruznik(), { lang: 'en', privacy: 'anonymous' }, ENV);
        expect(en).toContain('Living person');
        expect(en).not.toContain('Žijící osoba');
        const cs = buildFamilyBook(ostruznik(), { lang: 'cs', privacy: 'minimal' }, ENV);
        expect(regions(cs).toc).toContain('Žijící osoba Ostružník');
        expect(regions(cs).index).toContain('Žijící osoba');
    });
});

describe('the text', () => {
    it('has no markdown marks left (stories, notes)', () => {
        const d = ostruznik();
        d.persons['v' as PersonId].story = { status: 'final', text: 'Byl to **kovář** z Lhoty.\nA ** taky sedlák.\n\n**' };
        d.persons['v' as PersonId].notes = '**Pozor:**\n- [ ] ověřit 🔍 křest (jistota: nízká)';
        d.partnerships['u2' as PartnershipId].story = { status: 'final', text: 'Svatba *v zimě* a **tanec**.' };
        const html = buildFamilyBook(d, { lang: 'cs', privacy: 'full', notes: true, detail: 'all' }, ENV);
        expect(html).not.toContain('**');
        expect(html).toContain('<strong>kovář</strong>');
        expect(html).toContain('<em>v zimě</em>');
        // The note is printed cleaned, under its heading, only with the notes on.
        expect(html).toContain('class="book-notes');
        expect(html).not.toContain('🔍');
        expect(html).not.toContain('[ ]');
        expect(html).not.toContain('jistota');
        expect(buildFamilyBook(d, { lang: 'cs', privacy: 'full' }, ENV)).not.toContain('class="book-notes');
    });

    it('a story\'s sources: nothing under the text, numbered in the list at the end; a bare code reads as the title; none without the Sources part (1104)', () => {
        const d = ostruznik();
        d.sources!['s4'].refn = 'S0004';
        d.partnerships['u2' as PartnershipId].story = { status: 'final', text: 'Svatba byla v zimě [S0004].', sources: ['s4', 's3'], facts: ['MARR 1878 Lhota [S0004]'] };
        const html = buildFamilyBook(d, { lang: 'cs', privacy: 'full' }, ENV);
        expect(html).toContain('Svatba byla v zimě (Nikým necitovaný pramen).');
        // No block, no facts, no section under the story's text.
        expect(html).not.toMatch(/book-story-src|Z čeho text vychází|Opírá se o prameny|MARR 1878/);
        // The source only the story rests on is in the list at the end under a number.
        expect(html).toMatch(/<span class="book-pn">P\d+<\/span>Nikým necitovaný pramen/);
        const off = buildFamilyBook(d, { lang: 'cs', privacy: 'full', parts: { ...defaultBookOptions('cs').parts, sources: false } }, ENV);
        expect(off).not.toContain('Nikým necitovaný pramen<');
        expect(off).toContain('Svatba byla v zimě (Nikým necitovaný pramen).');
    });

    it('escapes the text before it renders emphasis', () => {
        const d = ostruznik();
        d.persons['v' as PersonId].story = { status: 'final', text: '<script>alert(1)</script> a **tučně**' };
        const html = buildFamilyBook(d, { lang: 'cs', privacy: 'full' }, ENV);
        expect(html).not.toContain('<script>alert(1)</script>');
        expect(html).toContain('&lt;script&gt;');
        expect(html).toContain('<strong>tučně</strong>');
    });
});

describe('sources', () => {
    it('each cited source once in the list, P-numbers by first occurrence, back references to chapters', () => {
        const html = buildFamilyBook(ostruznik(), { lang: 'cs', privacy: 'full' }, ENV);
        const list = html.slice(html.indexOf('id="book-sources"'));
        const listed = [...list.matchAll(/<p class="book-source"><span class="book-pn">P(\d+)<\/span>([^<]*)/g)].map(m => [Number(m[1]), m[2]] as const);
        expect(listed.map(x => x[0])).toEqual([1, 2, 3, 4]);
        const titles = listed.map(x => x[1].split(',')[0]);
        expect(new Set(titles).size).toBe(titles.length);
        expect(titles).toEqual(expect.arrayContaining(['Matrika Lhota 1850', 'Matrika oddaných Lhota 1878', 'Matrika narozených Lhota 1880', 'Matrika narozených Brno 1950']));
        expect(list).not.toContain('Nikým necitovaný pramen');
        // Numbers first appear in order in the text: 1, 2, 3, …
        const body = html.slice(0, html.indexOf('id="book-sources"'));
        let max = 0;
        for (const m of body.matchAll(/<sup class="book-p">P(\d+)<\/sup>/g)) {
            const n = Number(m[1]);
            if (n > max) { expect(n).toBe(max + 1); max = n; }
        }
        expect(max).toBe(4);
        // The scan's address, printed short; the chapters that cite it.
        expect(list).toContain('data-print="example.org/scan/lhota/1880/page-0012"');
        expect(list).toMatch(/Matrika Lhota 1850[\s\S]*?book-source-refs"><a href="#kap-1">kap\. 1<\/a>, <a href="#kap-2">kap\. 2<\/a>/);
        // A chapter lists its own sources at its end.
        expect(html).toContain('Prameny ke kapitole');
    });

    it('printedUrl: without the scheme when short, else domain/…/last two parts', () => {
        expect(printedUrl('https://example.org/a/b')).toBe('example.org/a/b');
        expect(printedUrl('https://archives.example.org/matriky/fond/12345/kniha/678/strana/0042')).toBe('archives.example.org/…/strana/0042');
    });
});

describe('chapters along the line', () => {
    /** Founder Adam (sons Bedřich 1830 and Cyril 1832); Bedřich's son Dalibor has a family; Cyril's marriage is childless. */
    const line = (): StromData => tree([
        p('a', 'Adam', 'Trnkopal', 'male', { birthDate: '1800', deathDate: '1870', partnerships: ['ua'], childIds: ['b', 'c'] }),
        p('aw', 'Eva', 'Vlnovská', 'female', { birthDate: '1805', deathDate: '1880', partnerships: ['ua'], childIds: ['b', 'c'] }),
        p('b', 'Bedřich', 'Trnkopal', 'male', { birthDate: '1830', deathDate: '1900', parentIds: ['a', 'aw'], partnerships: ['ub'], childIds: ['d'] }),
        p('bw', 'Bára', 'Hvozdecká', 'female', { birthDate: '1835', deathDate: '1905', partnerships: ['ub'], childIds: ['d'] }),
        p('c', 'Cyril', 'Trnkopal', 'male', { birthDate: '1832', deathDate: '1899', parentIds: ['a', 'aw'], partnerships: ['uc'] }),
        p('cw', 'Cecílie', 'Mlhovcová', 'female', { birthDate: '1836', deathDate: '1910', partnerships: ['uc'] }),
        p('d', 'Dalibor', 'Trnkopal', 'male', { birthDate: '1860', deathDate: '1930', parentIds: ['b', 'bw'], partnerships: ['ud'], childIds: ['e'] }),
        p('dw', 'Dana', 'Kapradinová', 'female', { birthDate: '1862', deathDate: '1940', partnerships: ['ud'], childIds: ['e'] }),
        p('e', 'Emil', 'Trnkopal', 'male', { birthDate: '1890', deathDate: '1960', parentIds: ['d', 'dw'] }),
    ], [
        u('ua', 'a', 'aw', ['b', 'c'], { startDate: '1828' }),
        u('ub', 'b', 'bw', ['d'], { startDate: '1858' }),
        u('uc', 'c', 'cw', [], { startDate: '1860' }),
        u('ud', 'd', 'dw', ['e'], { startDate: '1888' }),
    ]);

    it('walk the line depth first: a son with his descendants before the next son; a childless union is a subchapter', () => {
        const model = buildBookModel(line(), { kind: 'tree' });
        expect(model.chapters.map(c => c.unionId)).toEqual(['ua', 'ub', 'ud', 'uc']);
        expect(model.chapters.map(c => c.sub)).toEqual([false, false, false, true]);
        expect(model.chapters.map(c => c.gen)).toEqual([1, 2, 3, 2]);
        const html = buildFamilyBook(line(), { lang: 'cs', privacy: 'full' }, ENV);
        const order = [...html.matchAll(/<article class="book-family( is-sub)?" id="kap-(\d+)">/g)].map(m => `${m[2]}${m[1] ? 's' : ''}`);
        expect(order).toEqual(['1', '2', '3', '4s']);
    });

    it('the contents: "{no} {couple} · {gen}. gen. · {wedding year}", 18 px per generation, a subchapter one step further', () => {
        const html = buildFamilyBook(line(), { lang: 'cs', privacy: 'full' }, ENV);
        const toc = regions(html).toc;
        expect(toc).toContain('<a href="#rod-1">Rod Trnkopal</a> <span class="book-muted">· kap. 1–4</span>');
        expect(toc).toContain('<li class="book-toc-fam" style="padding-left:0px"><a href="#kap-1"><span class="book-toc-no">1</span>Adam Trnkopal a Eva Vlnovská · 1. gen. · 1828</a></li>');
        expect(toc).toContain('style="padding-left:36px"><a href="#kap-3"><span class="book-toc-no">3</span>Dalibor Trnkopal a Dana Kapradinová · 3. gen. · 1888');
        expect(toc).toContain('<li class="book-toc-fam book-toc-sub" style="padding-left:36px"><a href="#kap-4">');
        // No page numbers: browsers cannot count them.
        expect(toc).not.toContain('target-counter');
    });

    it('partners who never married: "začátek vztahu 1858" in the lineage and the text, not the sign ⚯ that reads "oo" in small print (1206)', () => {
        const d = line();
        d.partnerships['ub' as PartnershipId]!.status = 'partners';
        const html = buildFamilyBook(d, { lang: 'cs', privacy: 'full' }, ENV);
        expect(regions(html).lineage).toContain('<span class="book-marr">začátek vztahu 1858 ');
        // The sign stays only as the life chart's mark, with its words in the title.
        expect(html.replace(/<span class="pp-ch-gl">⚯<\/span>/g, '')).not.toContain('⚯');
        expect(regions(html).lineage).toContain('<span class="book-marr">⚭ 1888 ');
    });

    it('a married-in spouse is "from the … line" only when that line has more than the spouse in it', () => {
        setLanguage('en');
        const d = line();
        // Bára comes from the Hvozdecký family (her parents are recorded); Cecílie married in alone.
        d.persons['h' as PersonId] = p('h', 'Hynek', 'Hvozdecký', 'male', { birthDate: '1805', deathDate: '1870', partnerships: ['uh'], childIds: ['bw'] });
        d.persons['hw' as PersonId] = p('hw', 'Hana', 'Sejková', 'female', { birthDate: '1808', deathDate: '1872', partnerships: ['uh'], childIds: ['bw'] });
        d.persons['bw' as PersonId]!.parentIds = ['h', 'hw'] as PersonId[];
        d.partnerships['uh' as PartnershipId] = u('uh', 'h', 'hw', ['bw']);
        const html = buildFamilyBook(d, { lang: 'en', privacy: 'full' }, ENV);
        const { lineage, text } = regions(html);
        expect(text).toMatch(/class="book-from">· from the Hvozdeck[^<]* line/);
        expect(lineage).toMatch(/\(Hvozdeck[^)<]* line\)/);
        expect(text).not.toMatch(/from the Mlhovc/);
        expect(lineage).not.toMatch(/Mlhovc[^)<]* line\)/);
    });

    it('the line\'s opening page and line tree: the female form once, lines only among the links, an approximate year as "asi", no "⚭ ?" (1031)', () => {
        setLanguage('cs');
        const d = line();
        // The founder's birth is approximate; a daughter carries the female form.
        d.persons['a' as PersonId]!.birthDate = '~1800';
        d.persons['f' as PersonId] = p('f', 'Františka', 'Trnkopalová', 'female', { birthDate: '1834', deathDate: '1880', parentIds: ['a', 'aw'] });
        d.persons['a' as PersonId]!.childIds.push('f' as PersonId);
        d.persons['aw' as PersonId]!.childIds.push('f' as PersonId);
        d.partnerships['ua' as PartnershipId]!.childIds.push('f' as PersonId);
        // Emil's wife is not known: one union with its year, one without.
        d.persons['ex' as PersonId] = { ...p('ex', '', '', 'female', { partnerships: ['ue1', 'ue2'], childIds: ['g', 'h'] }), isPlaceholder: true };
        d.persons['g' as PersonId] = p('g', 'Gabriel', 'Trnkopal', 'male', { birthDate: '1915', deathDate: '1980', parentIds: ['e', 'ex'] });
        d.persons['h' as PersonId] = p('h', 'Hubert', 'Trnkopal', 'male', { birthDate: '1925', deathDate: '1990', parentIds: ['e', 'ex'] });
        d.persons['e' as PersonId]!.partnerships = ['ue1', 'ue2'] as PartnershipId[];
        d.persons['e' as PersonId]!.childIds = ['g', 'h'] as PersonId[];
        d.partnerships['ue1' as PartnershipId] = u('ue1', 'e', 'ex', ['g'], { startDate: '1914' });
        d.partnerships['ue2' as PartnershipId] = u('ue2', 'e', 'ex', ['h']);
        const opening = (html: string): string => {
            const a = html.indexOf('<dl class="book-grid">');
            return html.slice(a, html.indexOf('</dl>', a));
        };

        let html = buildFamilyBook(d, { lang: 'cs', privacy: 'full' }, ENV);
        let head = opening(html);
        expect(head).toContain('<dt>Zakladatel</dt><dd>Adam Trnkopal (* asi 1800, † 1870)</dd>');
        expect(head).toContain('<dt>Tvary jména</dt><dd>Trnkopal; ženské: Trnkopalová</dd>');
        // The wives married in alone (Vlnovská, Hvozdecká, Mlhovcová, Kapradinová) are no lines to link.
        expect(head).not.toContain('Spojení s rody');
        const { lineage } = regions(html);
        expect(lineage).toContain('<span class="book-marr">⚭ 1914</span>');
        expect(lineage).not.toContain('⚭ ?');
        expect(lineage).not.toMatch(/<span class="book-marr">⚭ <\/span>/);

        // Bára's parents recorded: the Hvozdecký line is a line, and it is linked.
        d.persons['hv' as PersonId] = p('hv', 'Hynek', 'Hvozdecký', 'male', { birthDate: '1805', deathDate: '1870', partnerships: ['uh'], childIds: ['bw'] });
        d.persons['hvw' as PersonId] = p('hvw', 'Hana', 'Sejková', 'female', { birthDate: '1808', deathDate: '1872', partnerships: ['uh'], childIds: ['bw'] });
        d.persons['bw' as PersonId]!.parentIds = ['hv', 'hvw'] as PersonId[];
        d.partnerships['uh' as PartnershipId] = u('uh', 'hv', 'hvw', ['bw']);
        html = buildFamilyBook(d, { lang: 'cs', privacy: 'full' }, ENV);
        head = opening(html);
        expect(head).toMatch(/<dt>Spojení s rody<\/dt><dd>Hvozdeck[^<,]*<\/dd>/);
    });

    it('children point to their own chapter', () => {
        const html = buildFamilyBook(line(), { lang: 'cs', privacy: 'full' }, ENV);
        const first = html.slice(html.indexOf('id="kap-1"'), html.indexOf('id="kap-2"'));
        expect(first).toContain('<a href="#kap-2">→ kap. 2</a>');
        expect(first).toContain('<a href="#kap-4">→ kap. 4</a>');
    });

    it('the tocHtml block alone lists the back of the book by the parts', () => {
        const html = buildFamilyBook(line(), { lang: 'en', privacy: 'full' }, ENV);
        expect(regions(html).toc).toContain('<a href="#book-index">Person index</a>');
        expect(typeof tocHtml).toBe('function');
    });
});

describe('stories, research controls and the detail', () => {
    it('a new version of a story: the banner and the comparison on screen, never in a saved file', () => {
        const d = ostruznik();
        d.persons['v' as PersonId].story = { status: 'final', text: 'Starý text.', draft: { text: 'Nový text.' } };
        const env = { ...ENV, storyDraftUrls: () => ({ final: 'strom-research://story?do=final', keep: 'strom-research://story?do=keep' }) };
        const screen = buildFamilyBook(d, { lang: 'cs', privacy: 'full' }, env);
        expect(screen).toContain('<div class="book-nv">');
        expect(screen).toContain('<dialog class="book-compare" id="bc-1" data-story-person="v"');
        // The approved text is printed, the draft only in the comparison.
        expect(screen.slice(0, screen.indexOf('<dialog'))).not.toContain('Nový text.');
        const saved = buildFamilyBook(d, { lang: 'cs', privacy: 'full' }, { ...env, forSave: true });
        expect(saved).not.toContain('<dialog');
        expect(saved).not.toContain('book-nv"');
    });

    it('"All" shows every excerpt in a grid of three; "Brief" sets two partners side by side', () => {
        const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
        const d = ostruznik();
        d.sources!['s3'].excerpts = [{ id: 'x1', dataUrl: png, width: 1, height: 1, sizeBytes: 70 } as never, { id: 'x2', dataUrl: png, width: 1, height: 1, sizeBytes: 70 } as never];
        const all = buildFamilyBook(d, { lang: 'cs', privacy: 'full', detail: 'all' }, ENV);
        expect(all).toMatch(/<div class="book-clips"><figure class="pp-fig book-clip">[\s\S]*?<figure class="pp-fig book-clip">/);
        const normal = buildFamilyBook(d, { lang: 'cs', privacy: 'full', detail: 'normal' }, ENV);
        expect(normal).not.toContain('<div class="book-clips">');
        const brief = buildFamilyBook(d, { lang: 'cs', privacy: 'full', detail: 'brief' }, ENV);
        expect(brief).toContain('<div class="book-pair">');
        expect(brief).not.toContain('class="book-chart');
    });
});

describe('the book options', () => {
    const opts = (o: Partial<BookOptions> = {}): BookOptions => ({ ...defaultBookOptions('en'), ...o });

    it('part availability says why a part cannot be had', () => {
        const d = ostruznik();
        const a = bookPartAvailability(d, opts({ detail: 'brief' }));
        expect(a.story).toEqual({ available: false, reason: 'The selection has no stories.' });
        expect(a.chart).toEqual({ available: false, reason: 'Only with the Normal and All detail.' });
        expect(a.history).toEqual({ available: false, reason: 'The tree has no history.' });
        expect(a.media).toEqual({ available: false, reason: 'The tree has no photos or record clippings.' });
        expect(a.sources.available).toBe(true);
        expect(a.smallRods.available).toBe(true);
        expect(bookPartAvailability(d, opts(), { hasHistory: true }).history.available).toBe(true);
        const rod = rods(buildLineages(d))[0];
        const forRods = bookPartAvailability(d, opts({ selection: { kind: 'rods', rods: [rod.id] } }));
        expect(forRods.smallRods).toEqual({ available: false, reason: 'Only in a book of the whole tree.' });
        const noSources = structuredClone(d);
        delete noSources.sources;
        expect(bookPartAvailability(noSources, opts()).sources.reason).toBe('The selection has no sources.');
        // What is unavailable is left out whatever is ticked; the families always stay.
        const eff = effectiveBookParts(d, opts({ detail: 'brief', parts: Object.fromEntries(BOOK_PART_KEYS.map(k => [k, false])) as BookOptions['parts'] }));
        expect(eff.families).toBe(true);
        expect(eff.chart).toBe(false);
        expect(effectiveBookParts(d, opts()).story).toBe(false);
    });

    it('estimateBook: under 50 ms on a thousand people, sizes ordered by detail, about half a page a person at Normal', () => {
        const big = generatedTree(22);
        const persons = Object.keys(big.persons).length;
        expect(persons).toBeGreaterThan(950);
        const index = buildLineages(big);
        // Each measured run right after a calibration run (helpers/perf-budget.ts):
        // a slower or busy machine (CI runners, parallel workers) scales the run by
        // its slowdown at that moment; a slower estimate does not slow the
        // calibration, so it still fails. A machine over 5× slower than the
        // reference in every pair is too busy to judge: reported, not failed.
        const m = measureAgainstBudget(() => estimateBook(big, opts(), { index }), {
            budgetMs: ESTIMATE_BUDGET_MS, calibrationRounds: ESTIMATE_CALIBRATION_ROUNDS, referenceMs: ESTIMATE_CALIBRATION_REFERENCE_MS,
            maxWallMs: 2_000,
        });
        console.log(budgetReport('estimateBook 1000 people', m, ESTIMATE_BUDGET_MS));
        if (m.judged) expect(m.ms).toBeLessThan(ESTIMATE_BUDGET_MS);
        const normal = estimateBook(big, opts(), { index });
        const brief = estimateBook(big, opts({ detail: 'brief' }), { index });
        const all = estimateBook(big, opts({ detail: 'all' }), { index });
        expect(brief.pages).toBeLessThan(normal.pages);
        expect(normal.pages).toBeLessThan(all.pages);
        // Calibration (30 Oct 2026: 835 people at Normal ≈ 430 pages, about 0.5 a person).
        expect(normal.pages / normal.persons).toBeGreaterThan(0.3);
        expect(normal.pages / normal.persons).toBeLessThan(0.9);
        expect(normal.chapters).toBeGreaterThan(300);
        expect(normal.outline[normal.outline.length - 1]).toBe('Index of people');
    });
});

describe('typesetting helpers', () => {
    it('cssString escapes quotes, backslashes, line breaks and angle brackets for @page', () => {
        expect(cssString('Rod O"Brien')).toBe('"Rod O\\"Brien"');
        expect(cssString('a\\b')).toBe('"a\\\\b"');
        expect(cssString('a\nb')).toBe('"a b"');
        expect(cssString('</style><script>')).not.toMatch(/[<>]/);
        const css = rodPagesCss(['Rod O"Brien</style>']);
        expect(css).toContain('@page rod-1 { @top-left { content: "Rod O\\"Brien\\3c /style\\3e ";');
    });

    it('a lineage label cannot close the book\'s style element', () => {
        const d = ostruznik();
        for (const id of ['f', 'v', 'a', 'z', 'o']) d.persons[id as PersonId].lastName = 'Ostr"úž</style>';
        const html = buildFamilyBook(d, { lang: 'cs', privacy: 'full' }, ENV);
        const style = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
        expect(style).toContain('@page rod-1');
        expect(html.match(/<\/style>/g)).toHaveLength(1);
    });

    it('rodPlaceSpans: places with the span of dated records, most people first; protected people and their weddings skipped', () => {
        const d = ostruznik();
        const index = buildLineages(d);
        const rod = rods(index).find(r => r.surname === 'Ostružník')!;
        const spans = rodPlaceSpans(index, rod.id);
        expect(spans[0]).toMatchObject({ name: 'Lhota', from: 1850, to: 1880, persons: 2 });
        expect(spans.map(s => s.name)).toContain('Brno');
        const living = new Set(['z', 'zw', 'o']);
        expect(rodPlaceSpans(index, rod.id, id => living.has(id)).map(s => s.name)).toEqual(['Lhota']);
    });

    it('cleanWorkNote drops research ids, emoji, task boxes, stage and certainty marks', () => {
        expect(cleanWorkNote('- [ ] ověřit křest 🔍\n- [x] hotovo ✓\nText (jistota: nízká) zůstane.')).toBe('ověřit křest\nhotovo\nText zůstane.');
        expect(cleanWorkNote('Plain text.')).toBe('Plain text.');
    });

    it('proseHtml: paragraphs on empty lines, a single line break as a space, emphasis, no stray marks', () => {
        expect(proseHtml('One\nline.\n\nTwo **bold** *it*.', { softBreak: 'space', dropStrayMarks: true }))
            .toBe('<p>One line.</p><p>Two <strong>bold</strong> <em>it</em>.</p>');
        expect(proseHtml('A ** b *', { dropStrayMarks: true })).not.toContain('*');
        expect(proseHtml('A\nB')).toContain('<br>');
    });
});

/** `lines` independent lines of five generations (two sons each), every son married: about 46 people a line. */
function generatedTree(lines: number): StromData {
    const persons: Person[] = [];
    const unions: Partnership[] = [];
    let n = 0;
    const grow = (id: string, gen: number, born: number, surname: string, parents: string[]): void => {
        const kids: string[] = [];
        const person = p(id, `Jméno${n++}`, surname, 'male', { birthDate: String(born), deathDate: String(born + 60), parentIds: parents });
        persons.push(person);
        if (gen >= 5) return;
        const wife = `${id}w`;
        const uid = `${id}u`;
        for (let k = 0; k < 2; k++) kids.push(`${id}${k}`);
        persons.push(p(wife, `Žena${n++}`, `Rodná${n}`, 'female', { birthDate: String(born + 2), deathDate: String(born + 70), partnerships: [uid], childIds: kids }));
        person.partnerships = [uid as PartnershipId];
        person.childIds = kids as PersonId[];
        unions.push(u(uid, id, wife, kids, { startDate: String(born + 25) }));
        kids.forEach((k, i) => grow(k, gen + 1, born + 28 + i * 2, surname, [id, wife]));
    };
    for (let l = 0; l < lines; l++) grow(`L${l}_`, 1, 1700 + l, `Linie${String.fromCharCode(65 + (l % 26))}${l}`, []);
    return tree(persons, unions);
}

describe('Family together (spec 085 §2h)', () => {
    /** The census of 1890 at Bohumil, Ludmila and their children Vojtěch and Anna; `extra`: one more person in it. */
    function census(extra?: Person): StromData {
        const d = ostruznik();
        const ages: Record<string, string> = { f: '40', fw: '35', v: '10', a: '7' };
        if (extra) { d.persons[extra.id] = extra; ages[extra.id] = '60'; }
        for (const [pid, age] of Object.entries(ages)) {
            d.persons[pid as PersonId].events = [{
                id: `c_${pid}`, type: 'census', date: '1890-12-31', place: 'Lhota', address: 'č. 12', age, shareId: 'sh_c1890', sourceIds: ['s4'],
            }];
        }
        return d;
    }
    const chapterOf = (html: string, no: number): string => {
        const a = html.indexOf(`id="kap-${no}"`);
        return a < 0 ? '' : html.slice(a, html.indexOf('</article>', a));
    };

    it('lists an event of the whole family once, with the ages and its footnote, and the partners do not repeat it', () => {
        const html = buildFamilyBook(census(), { lang: 'cs', privacy: 'full', detail: 'all' }, ENV);
        const ch = chapterOf(html, 1);
        expect(ch).toContain('<div class="book-section book-together"><h3 class="book-sub">Rodina spolu</h3>');
        expect(ch).toMatch(/<strong>Sčítání lidu 1890<\/strong>, 31\. 12\. 1890, Lhota č\. 12: Bohumil 40 let, Ludmila 35, Vojtěch 10, Anna 7\.<sup class="book-p">/);
        // Once in the text (the life charts keep their tick, titled, as for any event).
        expect(ch.match(/(?<!title=")Sčítání lidu/g)).toHaveLength(1);
        expect(ch).not.toContain('class="shared-line');
    });

    it('a person outside the family among most of it: the block names that person whole (K-D3), the partners do not repeat it', () => {
        const cizi = p('cizi', 'Ctimír', 'Pokusník', 'male', { birthDate: '1830', deathDate: '1900' });
        const html = buildFamilyBook(census(cizi), { lang: 'cs', privacy: 'full', detail: 'all' }, ENV);
        const ch = chapterOf(html, 1);
        expect(ch).toContain('book-together');
        expect(ch).toMatch(/Bohumil 40 let, Ludmila 35, Vojtěch 10, Anna 7, Ctimír Pokusník 60\./);
        expect(ch).not.toContain('class="shared-line');
    });

    it('a household most of which is outside the family: no block, each partner gets the "with" line with whole names', () => {
        const d = census();
        // Four more outside: four of the family among eight is only half.
        for (const [id, name] of [['cizi1', 'Ctimír'], ['cizi2', 'Radimír'], ['cizi3', 'Florentýn'], ['cizi4', 'Ingomar']] as const) {
            d.persons[id as PersonId] = p(id, name, 'Pokusník', 'male', { birthDate: '1830', deathDate: '1900' });
            d.persons[id as PersonId].events = [{ id: `c_${id}`, type: 'census', date: '1890-12-31', place: 'Lhota', address: 'č. 12', age: '60', shareId: 'sh_c1890' }];
        }
        const html = buildFamilyBook(d, { lang: 'cs', privacy: 'full', detail: 'all' }, ENV);
        const ch = chapterOf(html, 1);
        expect(ch).not.toContain('book-together');
        expect(ch.replace(/<span class="shared-line-item">([^<]*)<\/span>/g, '$1')).toContain('spolu: Ludmila Sejková, Vojtěch Ostružník <span class="shared-line-more">a další 5</span>');
        expect(ch).not.toContain('shared-line-mark');
    });
});

describe('a person’s family tree as the book’s choice (spec 093 §10)', () => {
    it('tells the gift’s cut of the person, named after them', async () => {
        const { giftCutIds } = await import('../gift-tree.js');
        const { autoBookTitle } = await import('../book-options.js');
        const d = getDemoTree();
        const index = buildLineages(d);
        const personId = (d.defaultPersonId ?? Object.keys(d.persons)[0]) as PersonId;
        const cut = giftCutIds(index, { recipients: [personId], depth: 1, branches: {} });
        const model = buildBookModel(d, { kind: 'gift', personId, depth: 1 }, index);
        expect([...model.personIds].sort()).toEqual([...cut].sort());
        expect(model.personIds.size).toBeLessThan(Object.keys(d.persons).length);
        // A deeper cut never has fewer people.
        expect(buildBookModel(d, { kind: 'gift', personId, depth: 'all' }, index).personIds.size).toBeGreaterThanOrEqual(model.personIds.size);
        expect(autoBookTitle(d, { kind: 'gift', personId, depth: 1 }, 'en')).toMatch(/^Family tree of /);
        // Its chapters count the generations from the oldest ancestors, the oldest family first.
        const gens = model.chapters.map(c => c.gen);
        expect(Math.max(...gens)).toBeGreaterThan(1);
        expect(gens[0]).toBe(1);
    });
});

describe('the book\'s Normal detail knows a census, military service, naturalization (spec 166 B-N3)', () => {
    /** Vojtěch's census, service, naturalization, and a fire brigade's feast shared with Hostivít Pečivál, a neighbour outside the family. */
    function data(): StromData {
        const d = ostruznik();
        d.persons['h' as PersonId] = p('h', 'Hostivít', 'Pečivál', 'male', { birthDate: '1878', deathDate: '1945' });
        d.persons['v' as PersonId].events = [
            { id: 'vc', type: 'census', date: '1910-12-31', place: 'Kapradinov' },
            { id: 'vm', type: 'military', date: '1914', place: 'Hrbolatov', note: 'pěší pluk' },
            { id: 'vn', type: 'naturalization', date: '1921', place: 'Vídeň' },
            { id: 'vf', type: 'custom', customLabel: 'Hasičská slavnost', date: '1912', place: 'Lhota', shareId: 'sh_f' },
            { id: 'vs', type: 'education', date: '1894', place: 'Škola Šťovíkov' },
        ] as never;
        d.persons['h' as PersonId].events = [{ id: 'hf', type: 'custom', customLabel: 'Hasičská slavnost', date: '1912', place: 'Lhota', shareId: 'sh_f' }] as never;
        return d;
    }
    const chapterOfV = (html: string): string => {
        const a = html.indexOf('<h3>Vojtěch Ostružník');
        return html.slice(a, html.indexOf('</section>', a));
    };

    it('the facts list them as "place (year)"', () => {
        const v = chapterOfV(buildFamilyBook(data(), { lang: 'en', privacy: 'full', detail: 'brief' }, ENV));
        expect(v).toContain('<dt>Census</dt><dd>Kapradinov (1910)</dd>');
        expect(v).toContain('<dt>Military service</dt><dd>Hrbolatov (1914)</dd>');
        expect(v).toContain('<dt>Naturalization</dt><dd>Vídeň (1921)</dd>');
    });

    it('the Normal timeline keeps them and an event shared with someone outside the family; schooling stays for All', () => {
        const normal = chapterOfV(buildFamilyBook(data(), { lang: 'en', privacy: 'full', detail: 'normal' }, ENV));
        for (const place of ['Kapradinov', 'Hrbolatov', 'Vídeň']) expect(normal).toMatch(new RegExp(`class="pp-row pp-row--own">[\\s\\S]*?${place}`));
        expect(normal).toContain('Hasičská slavnost');
        expect(normal).toContain('Hostivít Pečivál');
        // The chart above the timeline draws every move; the timeline's rows leave the schooling out.
        expect(normal.slice(normal.indexOf('<div class="pp-seg">'))).not.toContain('Škola Šťovíkov');
        const all = chapterOfV(buildFamilyBook(data(), { lang: 'en', privacy: 'full', detail: 'all' }, ENV));
        expect(all.slice(all.indexOf('<div class="pp-seg">'))).toContain('Škola Šťovíkov');
    });
});
