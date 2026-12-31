/**
 * Every output that leaves the tree names a protected living person as its
 * mode does (spec 166 K1.5): one invented tree, every kind of output, the
 * modes "Initials", "Hide names" and "Leave out the living" — the string that
 * goes out never holds her given name or her surname. Where the UI builds the
 * output, the builder under it (as the UI calls it) writes the string.
 *
 * The living Ysolde Quillfeather (b. 1950, married name) is
 * - godmother of her deceased nephew Corran (linked: personId + the register's name),
 * - witness at her deceased brother Brennick's wedding (linked the same way),
 * - named in a hypothesis and in a waiting task of the research about her father,
 * - named in a decided conflict of the sources about her father's birth: its question, the claims, the
 *   decision, why it was decided so and the device (spec 177),
 * - the person of a book "Family tree of",
 * - on a highlighting list of people with a note on her and the list's note naming her (spec 189 U3).
 * - named in the tree's own texts of the deceased (B078): notes, a question, a story, events, a witness kept by
 *   name only, a couple's note, a source (its title, transcript, translation, excerpt, author), a file's note, a
 *   list's custom rule and description, lines kept from another program,
 * - named in dates written in words (IN_WORDS): a birth, a death, a wedding, a divorce, an event of a person and of
 *   a couple, a photo, a file, a source's entry.
 * Her surname is her own (not the deceased's), so a surname found is hers.
 * Fixed clock.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyContentOptions, privacyMarkFor, type PrivacyMode } from '../privacy.js';
import type { PartnershipId, PersonId, StromData } from '../types.js';
import { protectForOutput } from '../output-privacy.js';
import { buildProtectedChangePacket } from '../share-diff.js';
import { buildTableModel } from '../ui/table-view/table-model.js';
import { columnById, setResearchOffer, type ColumnDef } from '../ui/table-view/table-columns.js';
import { buildTableCsv, type TableCsvInput } from '../ui/table-view/table-export.js';
import { protectTableExport } from '../ui/table-view/table-privacy.js';
import { researchOffer, researchTableEnv } from '../ui/table-view/table-research.js';
import { bookTitlePage, buildFamilyBook } from '../book.js';
import { defaultBookOptions, type BookOptions } from '../book-options.js';
import {
    PERSON_PAGE_ALL_GROUPS, buildPersonPageDocument, preparePersonPageData, protectPersonPageTree, type PersonPageOptions,
} from '../person-page.js';
import { buildPageSet } from '../family-pages.js';
import { buildPageSetHtml } from '../family-pages-html.js';
import { buildTreeSvg, type PosterLayout } from '../export-image.js';
import { exportToGedcom } from '../ged-exporter.js';
import { buildPersonsCsv } from '../csv-export.js';
import { defaultGiftFan, defaultGiftParts, defaultGiftPrivacy, type GiftSettings } from '../gift-tree.js';
import { buildGiftPackage } from '../gift-package.js';
import { DEFAULT_STATS_OPTIONS, scopePersonIds, statsContext, statsCsv, statsTable } from '../tree-stats.js';
import { statsExport } from '../tree-stats-privacy.js';
import { buildLineages } from '../lineage.js';
import { healthErrorsFileHtml } from '../tree-health-file.js';
import { validateTreeData, type ValidationIssue } from '../validation.js';
import { blobBytes, readZipEntries } from './helpers/zip-read.js';

const NOW = new Date('2026-06-15T12:00:00Z');
const YEAR = 2026;
const GIVEN = 'Ysolde';
const SURNAME = 'Quillfeather';
/** A date written in words that names her: the app reads no date from it and shows it as it is. */
const IN_WORDS = `after the wedding of ${GIVEN} ${SURNAME}`;
const MODES: PrivacyMode[] = ['initials', 'anonymous', 'omit'];

/**
 * Orvald Tarnweck † 1970 × Ilvaine Ashgrove † 1980; children Brennick † 2010 and Ysolde (living, b. 1950).
 * Brennick × Thessra Corran † 2015, married 1975 (witness: Ysolde); their son Corran † 2020, baptised 1976 (godmother: Ysolde).
 */
function tree(): StromData {
    const p = { isPlaceholder: false, partnerships: [] as string[], parentIds: [] as string[], childIds: [] as string[] };
    const linked = (id: string, role: 'witness' | 'godparent') => ({ id, role, personId: 'l1', name: `${GIVEN} ${SURNAME}`, note: `${GIVEN}, the aunt` });
    return {
        version: 28,
        persons: {
            d1: {
                ...p, id: 'd1', firstName: 'Orvald', lastName: 'Tarnweck', gender: 'male', birthDate: '1900', deathDate: '1970',
                partnerships: ['u0'], childIds: ['d2', 'l1'], refn: 'P0001', sourceIds: ['s1'],
                notes: `Told by ${GIVEN} ${SURNAME}, letters with ${SURNAME} ${GIVEN} (P0004).`,
                question: `Does ${GIVEN} ${SURNAME} know his brother?`,
                story: { title: `As ${GIVEN} ${SURNAME} told it`, text: `He taught ${GIVEN} ${SURNAME} to ride.`, facts: [`${GIVEN} ${SURNAME} has his watch`], note: `by ${GIVEN} ${SURNAME}` },
                gedcomExtra: [{ lines: [`1 _TOLD ${GIVEN} /${SURNAME}/`] }],
                research: {
                    hypotheses: [{ id: 'H0001', title: `Orvald had a brother (${GIVEN} ${SURNAME} remembers)`, note: `${GIVEN} ${SURNAME} keeps his letters.`, status: 'open' }],
                    waits: [{ id: 'T0001', type: 'letter', title: `Ask ${GIVEN} ${SURNAME} about the letters`, on: `${GIVEN} ${SURNAME}`, stat: 'todo' }],
                    conflicts: [{
                        id: 'X0001', fact: 'BIRT', title: `Orvald's birth (${GIVEN} asked)`, status: 'decided',
                        values: [{ value: `1900 (${GIVEN} ${SURNAME}'s bible)`, sourceIds: ['S0001'] }, { value: '1901', asWritten: `1901, says ${GIVEN} ${SURNAME}` }],
                        decision: { value: `1900 (${GIVEN} ${SURNAME})`, sourceIds: ['S0001'] },
                        decided: { why: `${GIVEN} ${SURNAME} confirmed it from the bible`, by: 'app', at: '2026-06-01', device: `${GIVEN}'s phone` },
                    }],
                },
            },
            d0: { ...p, id: 'd0', firstName: 'Ilvaine', lastName: 'Ashgrove', gender: 'female', birthDate: '1905', deathDate: IN_WORDS, photoDate: IN_WORDS, partnerships: ['u0'], childIds: ['d2', 'l1'], refn: 'P0002' },
            d2: { ...p, id: 'd2', firstName: 'Brennick', lastName: 'Tarnweck', gender: 'male', birthDate: '1930', deathDate: '2010', partnerships: ['u1'], parentIds: ['d1', 'd0'], childIds: ['d5'], refn: 'P0003' },
            l1: { ...p, id: 'l1', firstName: GIVEN, lastName: SURNAME, gender: 'female', birthDate: '1950-04-12', birthPlace: 'Harrowmoor', parentIds: ['d1', 'd0'], refn: 'P0004' },
            d4: { ...p, id: 'd4', firstName: 'Thessra', lastName: 'Corran', gender: 'female', birthDate: IN_WORDS, deathDate: '2015', partnerships: ['u1'], childIds: ['d5'], refn: 'P0005' },
            d5: {
                ...p, id: 'd5', firstName: 'Corran', lastName: 'Tarnweck', gender: 'male', birthDate: '1976', deathDate: '2020', parentIds: ['d2', 'd4'], refn: 'P0006',
                events: [{ id: 'e_bap', type: 'baptism', date: '1976-05-01', place: 'Harrowmoor', note: `Photo with ${GIVEN} ${SURNAME}`, participants: [linked('pa1', 'godparent'), { id: 'pa3', role: 'witness', name: `${GIVEN} ${SURNAME}`, note: 'by name only' }] }, { id: 'e_bur', type: 'burial', date: IN_WORDS, place: 'Harrowmoor' }],
            },
        },
        partnerships: {
            u0: { id: 'u0', person1Id: 'd1', person2Id: 'd0', status: 'divorced', startDate: IN_WORDS, endDate: IN_WORDS, photoDate: IN_WORDS, events: [{ id: 'ce1', type: 'banns', date: IN_WORDS }], childIds: ['d2', 'l1'], note: `Wedding photo from ${GIVEN} ${SURNAME}` },
            u1: { id: 'u1', person1Id: 'd2', person2Id: 'd4', status: 'married', startDate: '1975-06-11', childIds: ['d5'], participants: [linked('pa2', 'witness')] },
        },
        sources: {
            s1: {
                id: 's1', title: `Letters of ${GIVEN} ${SURNAME}`, reference: `owned by ${GIVEN} ${SURNAME}`, transcript: `Dear ${GIVEN} ${SURNAME}, greetings.`,
                note: `Lent by ${GIVEN} ${SURNAME}.\n\nTranslation:\nMy dear ${GIVEN} ${SURNAME}, greetings.`, gedcomAuthor: `${GIVEN} ${SURNAME}`, recordDate: IN_WORDS,
                excerpts: [{ id: 'x1', caption: `${GIVEN} ${SURNAME} on the left`, dataUrl: 'data:image/png;base64,AAAA' }],
            },
        },
        media: { m1: { id: 'm1', name: `${GIVEN} ${SURNAME}.pdf`, date: IN_WORDS, note: `scanned by ${GIVEN} ${SURNAME}`, mimeType: 'application/pdf', dataUrl: 'data:application/pdf;base64,AAAA', sizeBytes: 3, places: [{ personId: 'd1' }] } },
        personLists: [{
            id: 'L2', name: 'Family', dynamic: true, sort: 'name', personIds: [], updated: '2026-06-01T10:00:00Z', description: `The family of ${GIVEN} ${SURNAME}`,
            custom: { op: 'and', items: [{ kind: 'family', personId: 'l1', personName: `${GIVEN} ${SURNAME}` }] },
        }, {
            id: 'L1', name: 'Letters', dynamic: false, sort: 'manual', personIds: ['d1', 'l1'], updated: '2026-06-01T10:00:00Z',
            alert: { on: true, symbol: null, note: `Ask ${GIVEN} ${SURNAME} about the letters`, where: { card: true, table: true }, gift: true },
            personNotes: [{ person: 'l1', note: `${GIVEN} ${SURNAME} keeps them` }],
        }],
    } as unknown as StromData;
}

/** The tree before the research's texts and the participants: a change packet's base. */
function before(): StromData {
    const out = tree();
    delete out.persons['d1' as PersonId].research;
    delete out.persons['d5' as PersonId].events;
    delete out.partnerships['u1' as PartnershipId].participants;
    return out;
}

/** The output names her neither by her given name nor by her surname. */
function expectNoName(out: string, what: string): void {
    expect(out.length, `${what}: something written`).toBeGreaterThan(0);
    expect(out, what).not.toContain(GIVEN);
    expect(out, what).not.toContain(SURNAME);
}

/** A poster's cards side by side, one per person of the protected tree. */
function posterLayout(data: StromData): PosterLayout {
    const positions = new Map(Object.keys(data.persons).map((id, i) => [id as PersonId, { x: i * 260, y: 0 }]));
    return { positions, connections: [], spouseLines: [] };
}

function pageOpts(personId: string, privacy: PrivacyMode): PersonPageOptions {
    return {
        personId: personId as PersonId, lang: 'en', mode: 'file', links: 'plain',
        groups: { ...PERSON_PAGE_ALL_GROUPS }, privacy, toggles: { history: true, childEvents: true }, research: true, now: NOW, toc: true,
    };
}

function bookOpts(privacy: PrivacyMode, selection: BookOptions['selection']): BookOptions {
    const base = defaultBookOptions('en');
    return { ...base, selection, privacy, detail: 'all', notes: true, research: true };
}

function giftSettings(others: PrivacyMode): GiftSettings {
    return {
        cut: { recipients: ['d5' as PersonId], depth: 'all', branches: {} }, privacy: { ...defaultGiftPrivacy(), others },
        parts: { ...defaultGiftParts(), app: false, fan: false, gedcom: true, pages: true, book: true },
        photos: true, fan: defaultGiftFan(), cards: 'detailed',
        letter: { lang: 'en', motif: 'none', salutation: 'Dear', message: 'For [name].', signature: 'Uncle', date: '2026-12-20' },
    };
}

describe('every output names a protected living person as its mode does (spec 166 K1.5)', () => {
    beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
    afterAll(() => { vi.useRealTimers(); setResearchOffer({}); });

    it('the tree holds her name where every output would take it from (the test reads them)', () => {
        const full = JSON.stringify(tree());
        for (const where of ['"name":"Ysolde Quillfeather"', 'Ysolde Quillfeather keeps his letters', 'Ask Ysolde Quillfeather', 'Ysolde Quillfeather confirmed it', 'Ysolde\'s phone']) expect(full).toContain(where);
        expect(bookTitlePage(tree(), bookOpts('full', { kind: 'gift', personId: 'l1' as PersonId, depth: 'all' })).title).toContain(GIVEN);
    });

    it('under Full details the builders write her (the godmother on the godson\'s page, the book, the pages, GEDCOM, the report)', () => {
        const prot = protectPersonPageTree(tree(), 'full', NOW, 'en');
        const o = pageOpts('d5', 'full');
        expect(buildPersonPageDocument(preparePersonPageData(tree(), o, { protected: prot }), o)).toContain(GIVEN);
        expect(buildFamilyBook(tree(), bookOpts('full', { kind: 'tree' }), { dateLabel: 'x', now: NOW })).toContain(GIVEN);
        expect(buildPageSetHtml(buildPageSet(tree(), { kind: 'tree' }, { lang: 'en', now: NOW, privacy: 'full' }))).toContain(SURNAME);
        expect(exportToGedcom(protectForOutput(tree(), 'full', 'gedcom', { year: YEAR }), 'Tarnweck').content).toMatch(/^2 ASSO /m);
        expect(healthErrorsFileHtml({ issues: validateTreeData(tree()).issues, data: tree(), privacy: 'full', year: YEAR }).length).toBeGreaterThan(0);
    });

    for (const mode of MODES) {
        describe(mode, () => {
            it('HTML and JSON (the embedded tree)', () => {
                expectNoName(JSON.stringify(applyContentOptions(protectForOutput(tree(), mode, 'html', { year: YEAR }), true)), 'html');
            });

            it('Share: the first file and the change packet', () => {
                expectNoName(JSON.stringify(protectForOutput(tree(), mode, 'share', { year: YEAR })), 'share');
                const packet = buildProtectedChangePacket(before(), tree(), mode, { baseExportId: 'x1' }, YEAR);
                expectNoName(JSON.stringify(packet), 'packet');
            });

            it('Table CSV (the names and the research\'s columns)', () => {
                const data = tree();
                const model = buildTableModel(data, { rev: 1, homeId: null, lang: 'en', year: YEAR });
                model.ctx.research = researchTableEnv(data, {
                    kind: 'research', live: true, now: NOW.getTime(),
                    waiting: [{ id: 'T0001', what: `Ask ${GIVEN} ${SURNAME} about the letters`, on: '', at: '2026-06-01T10:00:00Z', person: 'P0001' }],
                    working: [{ person: 'P0003', task: `Letters from ${GIVEN} ${SURNAME} (P0004)`, who: 'agent' }],
                });
                setResearchOffer(researchOffer(model.ctx.research));
                const columns = ['name', 'bDate', 'dDate', 'rWait', 'rAgent', 'alert'].map(id => columnById('persons', id)).filter((c): c is ColumnDef => !!c);
                const rows = Object.keys(data.persons).map(id => model.personRows.get(id as PersonId)!);
                const input: TableCsvInput = { model, type: 'persons', rows, columns, pass: null };
                expect(buildTableCsv(input).csv).toContain(GIVEN);
                const csv = buildTableCsv(protectTableExport(input, mode, YEAR)).csv;
                setResearchOffer({});
                expectNoName(csv, 'table');
            });

            it('the book of the tree, and the book "Family tree of" her (its title)', () => {
                const env = { dateLabel: 'x', now: NOW };
                expectNoName(buildFamilyBook(tree(), bookOpts(mode, { kind: 'tree' }), env), 'book');
                const hers = bookOpts(mode, { kind: 'gift', personId: 'l1' as PersonId, depth: 'all' });
                expectNoName(bookTitlePage(tree(), hers).title, 'book title');
                expectNoName(buildFamilyBook(tree(), hers, env), 'her book');
            });

            it('the person page of the godson and of her father (the research shown)', () => {
                const prot = protectPersonPageTree(tree(), mode, NOW, 'en');
                for (const id of ['d5', 'd1', 'd2']) {
                    const o = pageOpts(id, mode);
                    expectNoName(buildPersonPageDocument(preparePersonPageData(tree(), o, { protected: prot }), o), `person page ${id}`);
                }
            });

            it('the family pages', () => {
                const set = buildPageSet(tree(), { kind: 'tree' }, { lang: 'en', now: NOW, privacy: mode });
                expectNoName(buildPageSetHtml(set), 'family pages');
            });

            it('the poster', () => {
                const data = protectForOutput(tree(), mode, 'poster', { year: YEAR });
                expectNoName(buildTreeSvg(data, posterLayout(data)), 'poster');
            });

            it('GEDCOM and CSV', () => {
                const data = tree();
                const mark = privacyMarkFor(data, mode, YEAR) ?? undefined;
                expectNoName(exportToGedcom(protectForOutput(data, mode, 'gedcom', { year: YEAR }), 'Tarnweck', { privacy: mark }).content, 'gedcom');
                expectNoName(buildPersonsCsv(protectForOutput(data, mode, 'csv', { year: YEAR })), 'csv');
            });

            it('the Gift (its book, pages and GEDCOM), she one of the others', async () => {
                const result = await buildGiftPackage({
                    data: tree(), settings: giftSettings(mode), treeName: 'Tarnweck',
                    env: { now: NOW, pause: async () => {}, embedWeb: async (html: string) => html },
                });
                const files = readZipEntries(await blobBytes(result.blob));
                // The book, the pages and the GEDCOM are in it.
                expect(files.some(f => f.path.endsWith('.ged')), 'a GEDCOM').toBe(true);
                expect(files.filter(f => f.path.endsWith('.html')).length).toBeGreaterThan(1);
                for (const f of files) {
                    if (/\.(png|jpe?g|webp|pdf)$/i.test(f.path)) continue;
                    expectNoName(new TextDecoder().decode(f.data), `gift ${f.path}`);
                }
            });

            it('the Gift\'s app (the tree it embeds: the research\'s conflicts of her father, spec 177)', async () => {
                let embedded = '';
                const result = await buildGiftPackage({
                    data: tree(), settings: { ...giftSettings(mode), parts: { ...giftSettings(mode).parts, app: true } }, treeName: 'Tarnweck',
                    env: {
                        now: NOW, pause: async () => {}, embedWeb: async (html: string) => html,
                        app: async data => { embedded = JSON.stringify(data); return new Blob([embedded]); },
                    },
                });
                expect(result.blob.size).toBeGreaterThan(0);
                expect(embedded, 'the conflict goes with the app').toContain('X0001');
                expectNoName(embedded, 'gift app');
            });

            it('the Statistics\' CSV (given names, surnames, the scope of her family)', () => {
                const data = tree();
                const ids = scopePersonIds(data, buildLineages(data), { ref: null }).ids;
                const ctx = statsContext(data, { lang: 'en' });
                for (const topic of ['firstNames', 'surnames', 'birthPlaces'] as const) {
                    const shown = statsTable(data, ids, topic, DEFAULT_STATS_OPTIONS, ctx);
                    const out = statsExport(data, ids, shown, DEFAULT_STATS_OPTIONS, ctx, mode, YEAR);
                    // The scope named as the UI names it: her name from the tree the file's texts come from.
                    const her = out.names.persons['l1' as PersonId];
                    const desc = `${topic}: ${her ? `${her.firstName} ${her.lastName}` : 'the whole tree'}`;
                    expectNoName(statsCsv(out.table, out.table.rows, { desc, head: ['Value', 'Count', 'Share %'], none: 'Not given', total: 'Total' }, 'en'), `stats ${topic}`);
                }
            });

            it('the tree check\'s report (its rows, a finding of her and of the godparent)', () => {
                const data = tree();
                const issues: ValidationIssue[] = [
                    ...validateTreeData(data).issues,
                    {
                        id: 'x1', severity: 'warning', type: 'possibleDuplicate', message: 'Possible duplicate',
                        personIds: ['l1', 'd5'] as PersonId[], detail: `${GIVEN} ${SURNAME} * 1950 / Corran Tarnweck * 1976`,
                    },
                ];
                expectNoName(healthErrorsFileHtml({ issues, data, privacy: mode, year: YEAR }), 'tree check');
            });
        });
    }
});
