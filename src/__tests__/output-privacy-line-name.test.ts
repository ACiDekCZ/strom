/**
 * A lineage named by hand in every output that protects the living (spec 207
 * K1.4): a name telling a surname or a given name only a living person
 * carries, in any of its forms, gives way to the automatic one; a name the deceased carry too
 * stays. In the app and for the research nothing changes. Every name is
 * invented; the clock is fixed.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrivacyMode } from '../privacy.js';
import type { PersonId, StromData } from '../types.js';
import { protectForOutput } from '../output-privacy.js';
import { buildProtectedChangePacket } from '../share-diff.js';
import { bookTitlePage, buildFamilyBook } from '../book.js';
import { defaultBookOptions, type BookOptions } from '../book-options.js';
import { PERSON_PAGE_ALL_GROUPS, buildPersonPageDocument, preparePersonPageData, protectPersonPageTree, type PersonPageOptions } from '../person-page.js';
import { buildPageSet } from '../family-pages.js';
import { buildPageSetHtml } from '../family-pages-html.js';
import { buildTreeSvg } from '../export-image.js';
import { exportToGedcom } from '../ged-exporter.js';
import { buildPersonsCsv } from '../csv-export.js';
import { defaultGiftFan, defaultGiftParts, defaultGiftPrivacy } from '../gift-tree.js';
import { buildGiftPackage } from '../gift-package.js';
import { buildLineages, rodLabels, rods } from '../lineage.js';
import { lineNameTells } from '../line-name-privacy.js';
import { extractSubtree } from '../subtree.js';
import { STROM_DATA_VERSION } from '../version.js';
import { blobBytes, readZipEntries } from './helpers/zip-read.js';

const NOW = new Date('2026-06-15T12:00:00Z');
const YEAR = 2026;
const P = (id: string): PersonId => id as PersonId;
const MODES: PrivacyMode[] = ['initials', 'anonymous', 'omit'];

/**
 * Bořivoj Bobrník † and Zdislava †, their sons Bolemír Bobrník † and the living Lestek, who took the name Čmelda;
 * `married`: Čmelda is instead a living woman married into the lineage, no member of it.
 */
function tree(name: string, married = false): StromData {
    const person = (id: string, firstName: string, lastName: string, gender: string, born: string, died: string | null, parentIds: string[], unions: string[], childIds: string[] = []): unknown => ({
        id, firstName, lastName, gender, isPlaceholder: false, birthDate: born, ...(died ? { deathDate: died } : {}), parentIds, partnerships: unions, childIds,
    });
    const persons = {
        a: person('a', 'Bořivoj', 'Bobrník', 'male', '1900', '1970', [], ['u1'], ['b', 'c']),
        z: person('z', 'Zdislava', 'Ostružná', 'female', '1905', '1980', [], ['u1'], ['b', 'c']),
        b: person('b', 'Bolemír', 'Bobrník', 'male', '1930', '2001', ['a', 'z'], ['u2'], ['d']),
        c: person('c', 'Lestek', married ? 'Bobrník' : 'Čmelda', 'male', '1950', null, ['a', 'z'], []),
        w: person('w', 'Svatava', married ? 'Čmeldová' : 'Ostružná', 'female', '1951', married ? null : '2003', [], ['u2'], ['d']),
        d: person('d', 'Hostivít', 'Bobrník', 'male', '1955', '2010', ['b', 'w'], []),
    };
    const union = (id: string, person1Id: string, person2Id: string, childIds: string[]): unknown => ({ id, person1Id, person2Id, childIds, status: 'married' });
    return {
        version: STROM_DATA_VERSION, persons, partnerships: { u1: union('u1', 'a', 'z', ['b', 'c']), u2: union('u2', 'b', 'w', ['d']) },
        lineageOverrides: { names: { a: name } },
    } as unknown as StromData;
}

const bookOpts = (privacy: PrivacyMode, selection: BookOptions['selection']): BookOptions => ({ ...defaultBookOptions('cs'), selection, privacy, detail: 'all', notes: true });

/** Every output that may write a lineage's name, as text. */
async function outputs(data: () => StromData, mode: PrivacyMode): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const kind of ['html', 'share', 'sharePacket', 'table', 'book', 'personPage', 'familyPages', 'poster', 'print', 'gedcom', 'csv', 'gift', 'housePage', 'statsCsv', 'treeHealth'] as const) {
        const tree = protectForOutput(data(), mode, kind, { year: YEAR });
        out[`the tree of ${kind}`] = JSON.stringify(tree) + [...rodLabels(buildLineages(tree)).values()].join('\n');
    }
    const before = data();
    delete before.lineageOverrides;
    out.packet = JSON.stringify(buildProtectedChangePacket(before, data(), mode, { baseExportId: 'x1' }, YEAR));
    const env = { dateLabel: 'x', now: NOW };
    const rod = rods(buildLineages(data()))[0].id;
    const selections: Record<string, BookOptions['selection']> = {
        'the whole tree': { kind: 'tree' }, 'the lineage': { kind: 'rods', rods: [rod] },
        'descendants': { kind: 'descendants', person: P('a') },
        'a family tree': { kind: 'gift', personId: P('d'), depth: 'all' },
    };
    for (const [what, selection] of Object.entries(selections)) {
        const o = bookOpts(mode, selection);
        out[`the book of ${what}`] = JSON.stringify(bookTitlePage(data(), o)) + buildFamilyBook(data(), o, env);
    }
    const prot = protectPersonPageTree(data(), mode, NOW, 'cs');
    for (const id of ['a', 'b', 'd']) {
        const o: PersonPageOptions = {
            personId: P(id), lang: 'cs', mode: 'file', links: 'plain', groups: { ...PERSON_PAGE_ALL_GROUPS }, privacy: mode,
            toggles: { history: true, childEvents: true }, research: true, now: NOW, toc: true,
        };
        out[`the page of ${id}`] = buildPersonPageDocument(preparePersonPageData(data(), o, { protected: prot }), o);
    }
    out['the family pages'] = buildPageSetHtml(buildPageSet(data(), { kind: 'tree' }, { lang: 'cs', now: NOW, privacy: mode }));
    const drawn = protectForOutput(data(), mode, 'poster', { year: YEAR });
    out['the poster'] = buildTreeSvg(drawn, { positions: new Map(Object.keys(drawn.persons).map((id, i) => [P(id), { x: i * 260, y: 0 }])), connections: [], spouseLines: [] });
    out.gedcom = exportToGedcom(protectForOutput(data(), mode, 'gedcom', { year: YEAR }), 'x').content;
    out.csv = buildPersonsCsv(protectForOutput(data(), mode, 'csv', { year: YEAR }));
    const gift = await buildGiftPackage({
        data: data(), treeName: 'x', settings: {
            cut: { recipients: [P('d')], depth: 'all', branches: {} }, privacy: { ...defaultGiftPrivacy(), others: mode },
            parts: { ...defaultGiftParts(), app: true, fan: false, gedcom: true, pages: true, book: true }, photos: true, fan: defaultGiftFan(), cards: 'detailed',
            letter: { lang: 'cs', motif: 'none', salutation: 'x', message: 'x', signature: 'x', date: '2026-12-20' },
        },
        env: {
            now: NOW, pause: async () => {}, embedWeb: async (html: string) => html,
            app: async (t: unknown) => { out['the gift\'s app'] = JSON.stringify(t); return new Blob(['app']); },
        },
    });
    for (const f of readZipEntries(await blobBytes(gift.blob))) {
        if (!/\.(png|jpe?g|webp|pdf)$/i.test(f.path)) out[`the gift, ${f.path}`] = new TextDecoder().decode(f.data);
    }
    return out;
}

const TELLS = /[čc]meld|leste?k/iu;
/** The names of a lineage that tell the living man's surname or given name (TELLS finds each). */
const NAMES = [
    'Čmelda', 'ČMELDA', 'Čmeldovi ze mlýna', 'Rod Čmeldů', 'Potomci Čmeldových', 'Cmeldové', 'Čmeldova větev', 'Čmeldí hnízdo',
    'Bobrníkovi-Čmeldovi', 'Bobrník/Čmelda', 'Bobrník (Čmelda)', 'Bobrník_Čmelda', 'Lestkův rod', 'Lestkova větev', 'Rod Lestka z Podhůří',
];

describe('a lineage named by hand in what goes out', () => {
    beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
    afterAll(() => { vi.useRealTimers(); });

    for (const married of [false, true]) {
        for (const mode of MODES) {
            for (const name of NAMES) {
                it(`${mode}: "${name}" of a living ${married ? 'wife' : 'member'} gives way everywhere`, async () => {
                    const all = await outputs(() => tree(name, married), mode);
                    const told = Object.entries(all).filter(([, text]) => TELLS.test(text)).map(([what]) => what);
                    expect(told).toEqual([]);
                    expect(all['the family pages']).toContain('Bobrník');
                });
            }
        }
    }

    for (const mode of MODES) {
        it(`${mode}: a name of the deceased's surname stays`, async () => {
            const all = await outputs(() => tree('Bobrníci z Podhůří'), mode);
            for (const what of ['the tree of html', 'the tree of share', 'packet', 'gedcom', 'the book of the whole tree', 'the family pages', 'the page of b', 'the gift\'s app']) {
                expect(all[what], what).toContain('Bobrníci z Podhůří');
            }
        });
    }

    it('a lineage called by the given name of its deceased founder keeps it, also with a living namesake', async () => {
        const data = (): StromData => {
            const t = tree('Bořivojův rod');
            t.persons[P('c')].firstName = 'Bořivoj';
            return t;
        };
        for (const mode of MODES) {
            const all = await outputs(data, mode);
            for (const what of ['the tree of html', 'gedcom', 'the family pages', 'the book of the whole tree']) expect(all[what], `${mode} ${what}`).toContain('Bořivojův rod');
        }
    });

    it('under Full details the outputs carry it (the test reads where it would be)', async () => {
        const all = await outputs(() => tree('Čmeldovi ze mlýna'), 'full');
        for (const what of ['the tree of html', 'the tree of share', 'packet', 'gedcom', 'the book of the whole tree', 'the family pages', 'the page of b', 'the gift\'s app']) {
            expect(all[what], what).toContain('Čmeldovi ze mlýna');
        }
    });

    it('a part of the tree without the living man is judged by the whole tree', () => {
        const whole = tree('Čmeldovi ze mlýna');
        const cut = extractSubtree(whole, new Set([P('a'), P('b'), P('d')]));
        for (const mode of MODES) for (const kind of ['html', 'gedcom', 'gift'] as const) {
            expect(JSON.stringify(protectForOutput(cut, mode, kind, { year: YEAR, whole })), `${mode} ${kind}`).not.toMatch(TELLS);
        }
        const open = tree('Bobrníci z Podhůří');
        const openCut = extractSubtree(open, new Set([P('a'), P('b'), P('d')]));
        expect(JSON.stringify(protectForOutput(openCut, 'initials', 'html', { year: YEAR, whole: open }))).toContain('Bobrníci');
    });

    it('for the research, and in the app, the name stays as it is', () => {
        const data = tree('Čmeldovi ze mlýna');
        expect(rods(buildLineages(data))[0].name).toBe('Čmeldovi ze mlýna');
        expect(exportToGedcom(data, 'x', { research: { id: 'R1' } }).content).toContain('Čmeldovi ze mlýna');
    });
});

describe('lineNameTells: the forms of a surname', () => {
    const told: [string, string][] = [
        ['Kvíčalek', 'Kvíčalkovi od lesa'], ['Kvíčalek', 'Rod Kvíčalků'], ['Hrabošek', 'Hraboškovic'], ['Bobrník', 'Bobrníci'], ['Plšek', 'Plškovi'],
        ['Tchoř', 'Tchořů'], ['Lasička', 'Lasičkové'], ['Rejsková', 'Rejskovi'], ['Ježdík', 'Ježdíci'], ['Sýkorný', 'Sýkorných'], ['Mlžecký', 'Mlžečtí'],
        ['Rybaczek', 'Rybaczkowie'], ['Borsuczak', 'Borsuczacy'], ['Dachsner', 'Die Dachsners'], ['Dachsner', 'Dachsnersche Linie'], ['Badgerly', 'The Badgerlys'],
        ['von Dachsner', 'Haus Dachsner'], ['Plšek-Tchoř', 'Tchořovi'], ['PLŠEK', 'plškovi'], ['Vydrý', 'Vydří'],
    ];
    for (const [surname, name] of told) {
        it(`"${name}" tells ${surname}`, () => {
            expect(lineNameTells(name, [surname], ['Ostružný'])).toBe(true);
            expect(lineNameTells(name, [], [surname])).toBe(false);
        });
    }

    it('whose it is tells a given name, a short one too', () => {
        for (const [given, name] of [['Vít', 'Vítův rod'], ['Vít', 'Vítova větev'], ['Eva', 'Evin rod'], ['Zdenka', 'Zdenčin rod'], ['Veit', 'Veits Linie'], ['Ota', "Ota's line"], ['Kvidon', 'Kvidonův rod'], ['Wit', 'Ród Witowy']]) {
            expect(lineNameTells(name, [given], ['Tchoř']), name).toBe(true);
            expect(lineNameTells(name, [given], ['Tchoř', given]), name).toBe(false);
        }
        expect(lineNameTells('Vítězné návrší', ['Vít'], [])).toBe(false);
    });

    it('a name of other words tells nothing; nor does a word someone shown carries', () => {
        expect(lineNameTells('Mlynáři z Podhůří', ['Kvíčalek', 'Tchoř'], [])).toBe(false);
        expect(lineNameTells('Haus von der Heide', ['von Dachsner'], [])).toBe(false);
        expect(lineNameTells('Bobrníci', ['Bobrníková'], ['Bobrník'])).toBe(false);
    });
});
