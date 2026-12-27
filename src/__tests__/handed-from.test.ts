/**
 * Whom a value came from (spec 201 U9, `_STROM_FROM` of the research's file): read at a fact, a source and a
 * search, shown only while the fact says what it said, gone with a version without it; in no output, whatever
 * the privacy; no change of the tree and nothing sent back to the research. Fixed clock.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import { migrateData } from '../data.js';
import { cleanHandedFrom, factHandedFrom, handedFromDiffers, handedNamesOf, withoutHandedFrom } from '../handed-from.js';
import { sanitizeResearchOrigin } from '../import-origin.js';
import { applyContentOptions, type PrivacyMode } from '../privacy.js';
import { protectForOutput, type OutputKind } from '../output-privacy.js';
import { baseCopy, diffByPerson, diffOther } from '../research-changes.js';
import { contentFingerprint } from '../research-link.js';
import { buildProtectedChangePacket } from '../share-diff.js';
import { buildFamilyBook } from '../book.js';
import { defaultBookOptions } from '../book-options.js';
import { PERSON_PAGE_ALL_GROUPS, buildPersonPageBody, buildPersonPageDocument, preparePersonPageData, protectPersonPageTree, type PersonPageOptions } from '../person-page.js';
import { buildPageSet } from '../family-pages.js';
import { buildPageSetHtml } from '../family-pages-html.js';
import { buildPersonsCsv } from '../csv-export.js';
import { buildTreeSvg } from '../export-image.js';
import { defaultGiftFan, defaultGiftParts, defaultGiftPrivacy } from '../gift-tree.js';
import { buildGiftPackage } from '../gift-package.js';
import { healthErrorsFileHtml } from '../tree-health-file.js';
import { handedFromAt, handedFromHtml } from '../ui/handed-from-ui.js';
import { strings } from '../strings.js';
import type { Partnership, Person, PersonId, StromData } from '../types.js';
import { blobBytes, readZipEntries } from './helpers/zip-read.js';

const NOW = new Date('2026-06-15T12:00:00Z');
const HELPER = 'Zdeslav Pokusnický';
const MARK = (level: number): string => `${level} _STROM_FROM ${HELPER}\n${level + 1} _RESULT 2\n${level + 1} _TASK T0042\n`;

const ged = (marks: boolean, app = 'STROM_RESEARCH'): string => {
    const m = (level: number): string => marks ? MARK(level) : '';
    return `0 HEAD
1 SOUR ${app}
2 VERS 1.60.0
1 _STROM_TREE 11111111-2222-3333-4444-555555555555
1 CHAR UTF-8
0 @I1@ INDI
1 REFN P0001
1 NAME Hostivít /Šmudlák/
2 GIVN Hostivít
2 SURN Šmudlák
${m(2)}1 SEX M
1 BIRT
2 DATE 2 FEB 1851
2 PLAC Hrachovec Dolní
2 SOUR @S1@
2 _STROM_ORIGIN research
${m(2)}1 OCCU mlynář
2 DATE 1880
${m(2)}1 DEAT
2 DATE 1910
1 _STROM_SEARCHED
2 TITL Matrika Hrachovec 1840–1860
2 DATE FROM 1840 TO 1860
2 RESN none
2 _AT 2026-05-01
${m(2)}1 FAMS @F1@
0 @I2@ INDI
1 REFN P0002
1 NAME Dobrava /Kvítková/
1 SEX F
1 DEAT
2 DATE 1920
1 FAMS @F1@
0 @F1@ FAM
1 HUSB @I1@
1 WIFE @I2@
1 MARR
2 DATE 1875
2 PLAC Hrachovec Dolní
2 SOUR @S1@
${m(2)}0 @S1@ SOUR
1 REFN S0001
1 TITL Matrika Lhotka
1 TEXT Hostivít, syn mlynáře
${m(1)}0 TRLR
`;
};

const load = (text: string): StromData => migrateData(convertToStrom(parseGedcom(text)).data);
/** The same people under the same ids in both versions (the reader gives new ones). */
const both = (): { marked: StromData; plain: StromData } => {
    const marked = load(ged(true));
    return { marked, plain: withoutHandedFrom(marked) };
};
const person = (d: StromData, first: string): Person => Object.values(d.persons).find(p => p.firstName === first)!;
const couple = (d: StromData): Partnership => Object.values(d.partnerships)[0];
const source = (d: StromData) => Object.values(d.sources ?? {})[0];

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
afterAll(() => { vi.useRealTimers(); });

describe('read from the research\'s file', () => {
    it('at a fact, a couple\'s fact, a source and a search, with the result and the task', () => {
        const d = load(ged(true));
        const p = person(d, 'Hostivít');
        const mark = { from: HELPER, result: 2, task: 'T0042' };
        const occupation = `event:${p.events![0].id}`;
        for (const fact of ['name', 'birth', occupation]) expect(factHandedFrom(p, fact), fact).toMatchObject(mark);
        for (const fact of ['sex', 'death']) expect(factHandedFrom(p, fact), fact).toBeNull();
        expect(factHandedFrom(couple(d), 'marriage')).toMatchObject(mark);
        expect(source(d).handedFrom).toEqual(mark);
        expect(p.research!.searched![0].handedFrom).toEqual(mark);
        // The research's own origin of the fact stays beside it; the lines are no note of anything.
        expect(p.researchOrigins!.birth.kind).toBe('research');
        expect(JSON.stringify(withoutHandedFrom(d))).not.toMatch(/_STROM_FROM|_RESULT|T0042|Pokusnick/);
    });

    it('from no other file: another program\'s, or an export of the app', () => {
        for (const app of ['OTHER', 'STROM']) expect(JSON.stringify(load(ged(true, app)).persons), app).not.toContain('handedFrom');
    });

    it('a version without the marks (the accepting undone) has none, and is otherwise the same', () => {
        const undone = load(ged(false));
        expect(JSON.stringify(undone)).not.toContain('handedFrom');
        const p = person(undone, 'Hostivít'), q = person(both().plain, 'Hostivít');
        expect([p.birthDate, p.birthPlace, Object.keys(p.researchOrigins!), p.researchOrigins!.birth.kind])
            .toEqual([q.birthDate, q.birthPlace, Object.keys(q.researchOrigins!), q.researchOrigins!.birth.kind]);
    });

    it('a stored mark is cleaned: no name, no mark; odd fields left out', () => {
        expect(cleanHandedFrom({ from: '  ' })).toBeNull();
        expect(cleanHandedFrom({ from: 5 })).toBeNull();
        expect(cleanHandedFrom({ from: ' A\n B ', result: -1, task: 'rm -rf' })).toEqual({ from: 'A B' });
        expect(sanitizeResearchOrigin({ handedFrom: { from: 'A' } }, {})).toEqual({ handedFrom: { from: 'A' } });
        expect(sanitizeResearchOrigin({ handedFrom: { from: '' } }, {})).toBeNull();
    });
});

describe('shown', () => {
    it('after the fact, the citation and the source, until the fact is changed here', () => {
        const d = load(ged(true));
        const p = person(d, 'Hostivít');
        const words = strings.live.handover.originFrom(HELPER);
        expect(handedFromHtml(factHandedFrom(p, 'birth'))).toContain(words);
        expect(handedFromHtml(handedFromAt(d, { personId: p.id, fact: 'birth' }))).toContain(words);
        expect(handedFromHtml(handedFromAt(d, { partnershipId: couple(d).id }))).toContain(words);
        expect(handedFromAt(d, { personId: p.id })).toBeNull();
        expect(handedNamesOf(d, source(d), [{ ctx: { personId: p.id, fact: 'birth' } }])).toEqual([HELPER]);
        p.birthDate = '1852';
        expect(factHandedFrom(p, 'birth')).toBeNull();
        expect(factHandedFrom(p, 'name')).not.toBeNull();
        expect(handedFromHtml({ from: '<b>x' })).toContain('&lt;b&gt;x');
    });

    it('the person page: in the window at the source, never in the file or the print', () => {
        const d = load(ged(true));
        const id = person(d, 'Hostivít').id;
        const opts = (mode: PersonPageOptions['mode']): PersonPageOptions => ({
            personId: id, lang: 'en', mode, links: mode === 'app' ? 'app' : 'plain', groups: { ...PERSON_PAGE_ALL_GROUPS }, privacy: 'full',
            toggles: { history: true, childEvents: true }, research: true, now: NOW,
            handedNames: row => handedNamesOf(d, d.sources![row.source.id], row.cites),
        });
        const body = (mode: PersonPageOptions['mode']): string => JSON.stringify(buildPersonPageBody(preparePersonPageData(d, opts(mode)), opts(mode)));
        expect(body('app')).toContain(HELPER);
        expect(body('file')).not.toContain(HELPER);
        expect(buildPersonPageDocument(preparePersonPageData(d, opts('file')), opts('file'))).not.toContain(HELPER);
    });
});

describe('in no output', () => {
    const KINDS: OutputKind[] = ['html', 'share', 'sharePacket', 'table', 'book', 'personPage', 'familyPages', 'poster', 'gedcom', 'csv', 'gift',
        'housePage', 'statsCsv', 'treeHealth', 'print'];
    const MODES: PrivacyMode[] = ['full', 'initials', 'anonymous', 'omit'];
    const none = (out: string, what: string): void => {
        expect(out.length, `${what}: something written`).toBeGreaterThan(0);
        expect(out, what).not.toMatch(/Pokusnick|Zdeslav|handedFrom|_STROM_FROM/);
    };

    it('every kind protected in every mode', () => {
        const d = load(ged(true));
        for (const kind of KINDS) for (const mode of MODES) {
            const out = JSON.stringify(protectForOutput(d, mode, kind, { year: 2026 }));
            none(out, `${kind} ${mode}`);
            expect(out).toContain('Hostivít');
        }
        // The tree itself keeps it.
        expect(JSON.stringify(d)).toContain(HELPER);
    });

    it('the choices of content alone (backups for others, HTML)', () => {
        for (const all of [true, false]) none(JSON.stringify(applyContentOptions(load(ged(true)), all)), `content ${all}`);
    });

    it('a change packet', () => {
        const before = load(ged(false));
        none(JSON.stringify(buildProtectedChangePacket(before, load(ged(true)), 'full', { baseExportId: 'x1' }, 2026)), 'packet');
    });

    it('GEDCOM: with the research\'s origins and without protection too', () => {
        const d = load(ged(true));
        none(exportToGedcom(d, 'T', { origins: true, titles: undefined }).content, 'raw');
        none(exportToGedcom(protectForOutput(d, 'full', 'gedcom', { year: 2026 }), 'T').content, 'protected');
    });

    it('the book, the pages, the poster, CSV, the tree check\'s report', () => {
        const d = load(ged(true));
        none(buildFamilyBook(d, { ...defaultBookOptions('en'), privacy: 'full', detail: 'all', notes: true, research: true }, { dateLabel: 'x', now: NOW }), 'book');
        none(buildPageSetHtml(buildPageSet(d, { kind: 'tree' }, { lang: 'en', now: NOW, privacy: 'full' })), 'pages');
        none(JSON.stringify(protectPersonPageTree(d, 'full', NOW, 'en').tree), 'page tree');
        const poster = protectForOutput(d, 'full', 'poster', { year: 2026 });
        const positions = new Map(Object.keys(poster.persons).map((id, i) => [id as PersonId, { x: i * 260, y: 0 }]));
        none(buildTreeSvg(poster, { positions, connections: [], spouseLines: [] }), 'poster');
        none(buildPersonsCsv(protectForOutput(d, 'full', 'csv', { year: 2026 })), 'csv');
        none(healthErrorsFileHtml({ issues: [], data: d, privacy: 'full', year: 2026 }), 'report');
    });

    it('the Gift: its book, pages, GEDCOM and app', async () => {
        const d = load(ged(true));
        let embedded = '';
        const result = await buildGiftPackage({
            data: d, treeName: 'T',
            settings: {
                cut: { recipients: [person(d, 'Hostivít').id], depth: 'all', branches: {} }, privacy: { ...defaultGiftPrivacy(), others: 'full' },
                parts: { ...defaultGiftParts(), app: true, fan: false, gedcom: true, pages: true, book: true }, photos: true, fan: defaultGiftFan(), cards: 'detailed',
                letter: { lang: 'en', motif: 'none', salutation: 'Dear', message: 'x', signature: 'y', date: '2026-12-20' },
            },
            env: {
                now: NOW, pause: async () => {}, embedWeb: async (html: string) => html,
                app: async data => { embedded = JSON.stringify(data); return new Blob([embedded]); },
            },
        });
        none(embedded, 'gift app');
        for (const f of readZipEntries(await blobBytes(result.blob))) {
            if (!/\.(png|jpe?g|webp|pdf)$/i.test(f.path)) none(new TextDecoder().decode(f.data), `gift ${f.path}`);
        }
    });
});

describe('nothing to send', () => {
    it('a loaded tree with the marks has the fingerprint of one without them', () => {
        const { marked, plain } = both();
        expect(JSON.stringify(marked)).not.toBe(JSON.stringify(plain));
        expect(contentFingerprint(marked)).toBe(contentFingerprint(plain));
    });

    it('but a version that says it otherwise is one to load', () => {
        const { marked, plain } = both();
        expect(handedFromDiffers(marked, plain)).toBe(true);
        expect(handedFromDiffers(plain, plain)).toBe(false);
        expect(handedFromDiffers(marked, structuredClone(marked))).toBe(false);
        const other = structuredClone(marked);
        source(other).handedFrom!.result = 3;
        expect(handedFromDiffers(marked, other)).toBe(true);
    });

    it('marks that came or went are no change, and what goes to the research is the same', () => {
        const { marked, plain } = both();
        for (const [a, b] of [[marked, plain], [plain, marked]]) {
            expect(diffByPerson(baseCopy(a), b)).toEqual([]);
            const other = diffOther(baseCopy(a), b);
            expect(other?.sources ?? []).toEqual([]);
        }
        expect(exportToGedcom(marked, 'T', { origins: true }).content).toBe(exportToGedcom(plain, 'T', { origins: true }).content);
    });

    it('a tree of production 3.41.0 loads as it did: nothing added, the same object with nothing to leave out', () => {
        const raw = JSON.parse(readFileSync(new URL('./fixtures/lists-191/3.41.0.json', import.meta.url), 'utf8')) as { app: string; trees: { stored: StromData }[] };
        expect(raw.app).toBe('3.41.0');
        for (const { stored } of raw.trees) {
            const d = migrateData(stored);
            expect(Object.keys(d.persons).length).toBeGreaterThan(0);
            expect(JSON.stringify(d)).not.toContain('handedFrom');
            expect(withoutHandedFrom(d)).toBe(d);
        }
    });
});
