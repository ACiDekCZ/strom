/**
 * The names of the living in the tree's own texts of a protected output
 * (B078): the notes, stories, events, witnesses and sources of the deceased
 * name a protected living person as the output does; a namesake, a given
 * name alone and an unprotected output stay as they are; a share that comes
 * back never puts a shortened name into the tree. Invented names, fixed clock.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Gender, Person, PersonId, PartnershipId, Source, StromData } from '../types.js';
import type { PrivacyMode } from '../privacy.js';
import { protectForOutput, type OutputKind } from '../output-privacy.js';
import { applyChangePacket, applyPacketOntoData, buildProtectedChangePacket, isEmptyPacket, sharedProtections, summarizeChangePacket, type KeptByTree } from '../share-diff.js';
import { restoreSharedTexts } from '../living-texts.js';
import { livingNames } from '../gift-research-trace.js';
import { housePrivacyContext } from '../house-privacy.js';
import { scopedExportData } from '../subtree.js';
import { bigTree } from './helpers/big-tree.js';
import { budgetReport, measureAgainstBudget } from './helpers/perf-budget.js';

const NOW = new Date('2026-06-15T12:00:00Z');
const YEAR = 2026;
const MODES = ['initials', 'minimal', 'anonymous', 'omit'] as const;

type Row = [id: string, first: string, last: string, gender: Gender, extra?: Partial<Person>];

function tree(rows: Row[], extra: Partial<StromData> = {}): StromData {
    const persons = {} as StromData['persons'];
    for (const [id, firstName, lastName, gender, more] of rows) {
        persons[id as PersonId] = { id: id as PersonId, firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...more };
    }
    return { version: 28, persons, partnerships: {}, ...extra } as StromData;
}

/** Jitka Kvrdlišová (living, married Lhotáková, "Jituš") beside the deceased Orvald, whose note is `notes`. */
const LIVING: Row = ['l1', 'Jitka', 'Kvrdlišová', 'female', {
    birthDate: '1961-03-04', marriedSurname: 'Lhotáková', refn: 'P0103', nameVariants: ['Jituš'], nameFormKinds: { 'jituš': 'nickname' },
}];
const withNote = (notes: string, more: Row[] = [], who: Row = LIVING): StromData =>
    tree([['d1', 'Orvald', 'Tarnweck', 'male', { birthDate: '1900', deathDate: '1970', refn: 'P0001', notes }], who, ...more]);
const noteOut = (data: StromData, mode: PrivacyMode = 'initials', kind: OutputKind = 'html'): string =>
    protectForOutput(data, mode, kind, { year: YEAR }).persons['d1' as PersonId].notes ?? '';

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
afterAll(() => { vi.useRealTimers(); });

describe('a text of a deceased names the living as the output does', () => {
    const expected: Record<(typeof MODES)[number], string> = { initials: 'J. L.', minimal: '', anonymous: '', omit: '' };
    for (const mode of MODES) {
        it(`${mode}: whole name in case forms, birth and married surname, initial, nickname, number`, () => {
            const out = noteOut(withNote('Dopis od Jitky Lhotákové, Jitce Kvrdlišové, Lhotáková Jitka, J. Lhotáková; říkali jí Jituš; viz P0103 i P0001.'), mode);
            for (const name of mode === 'minimal' ? ['Lhotákov'] : ['Lhotákov', 'Kvrdlišov']) expect(out).not.toContain(name);
            expect(out).not.toMatch(/Jit[kc]|Jituš|P0103/);
            expect(out).toContain('P0001');
            expect(out).toMatch(/^Dopis od .+; říkali jí .+; viz .+ i P0001\.$/);
            if (expected[mode]) expect(out).toBe('Dopis od J. L., J. L., J. L., J. L.; říkali jí J. L.; viz J. L. i P0001.');
        });
    }

    it('a sentence keeps one full stop, an ellipsis stays', () => {
        expect(noteOut(withNote('Psala Jitka Lhotáková. Pak odešla.'))).toBe('Psala J. L. Pak odešla.');
        expect(noteOut(withNote('Psala Jitka Lhotáková...'))).toBe('Psala J. L....');
    });

    it('a given name, a surname or a description alone stays', () => {
        const text = 'Jitka to ví. Lhotákovi bydleli vedle. Dcera, učitelka v Harrowmooru, má dopisy.';
        for (const mode of MODES) expect(noteOut(withNote(text), mode)).toBe(text);
    });

    it('a deceased namesake keeps the name; only the living person\'s number goes, and says who is meant', () => {
        const namesake: Row = ['d2', 'Jitka', 'Lhotáková', 'female', { birthDate: '1870', deathDate: '1931' }];
        expect(noteOut(withNote('Kmotra Jitka Lhotáková, dům J. Lhotákové, viz P0103.', [namesake]))).toBe('Kmotra Jitka Lhotáková, dům J. Lhotákové, viz J. L.');
        expect(noteOut(withNote('Kmotra Jitka Lhotáková (P0103).', [namesake]))).not.toMatch(/Jitka|P0103/);
    });

    it('a short name a deceased may bear stays, another one goes', () => {
        const josefa: Row = ['d2', 'Josefa', 'Lhotáková', 'female', { birthDate: '1870', deathDate: '1931' }];
        expect(noteOut(withNote('J. Lhotáková a Ji. Lhotáková', [josefa]))).toContain('J. Lhotáková a');
        expect(noteOut(withNote('Dům J. Lhotákové', [josefa]))).toBe('Dům J. Lhotákové');
        expect(noteOut(withNote('Dům J. Lhotákové', [['d2', 'Barbora', 'Lhotáková', 'female', { deathDate: '1931' }]]))).toBe('Dům J. L.');
    });

    it('case forms do not take a man for a woman of the same stem', () => {
        const jana: Row = ['l1', 'Jana', 'Tlumivarová', 'female', { birthDate: '1970' }];
        const jan: Row = ['d2', 'Jan', 'Tlumivar', 'male', { birthDate: '1850', deathDate: '1910' }];
        expect(noteOut(withNote('Grunt Jana Tlumivara; list Jany Tlumivarové.', [jan], jana))).toBe('Grunt Jana Tlumivara; list J. T.');
    });

    it('a nickname that is someone else\'s name stays', () => {
        const who: Row = ['l1', 'Kvetomila', 'Zelvodná', 'female', { birthDate: '1970', nameVariants: ['Velena'], nameFormKinds: { velena: 'nickname' } }];
        expect(noteOut(withNote('Velena přišla.', [['d2', 'Velena', 'Pelvorad', 'female', { deathDate: '1900' }]], who))).toBe('Velena přišla.');
        expect(noteOut(withNote('Velena přišla.', [], who))).toBe('K. Z. přišla.');
    });

    it('a comma in a list of people joins no name', () => {
        for (const text of ['Svědci Eva Lhotáková, Jitka a Pavel.', 'Svědkyně: Lhotáková, Jitka Nováková.', 'Eva, Jitka, Lhotáková.']) expect(noteOut(withNote(text))).toBe(text);
        expect(noteOut(withNote('Svědkyně: Lhotáková, Jitka.'))).toBe('Svědkyně: J. L.');
    });

    it('another program\'s number (not P…) is no name', () => {
        expect(noteOut(withNote('Krabice 12.', [], ['l1', 'Jitka', 'Kvrdlišová', 'female', { birthDate: '1961', refn: '12' }]))).toBe('Krabice 12.');
    });
});

const N = 'Jitka Lhotáková';

/** Every kind of text of the deceased, each naming the living Jitka. */
function everyText(): StromData {
    return tree([
        ['d1', 'Orvald', 'Tarnweck', 'male', {
            birthDate: '1900', deathDate: '1970', partnerships: ['u1' as PartnershipId], notes: `n ${N}`, question: `q ${N}?`, deathCause: `c ${N}`, sourceIds: ['s1'],
            story: { title: `t ${N}`, text: `x ${N}`, facts: [`f ${N}`, 'plain'], note: `sn ${N}` },
            events: [{ id: 'e1', type: 'other', customLabel: `l ${N}`, note: `en ${N}`, cause: `ec ${N}`, participants: [{ id: 'w1', role: 'witness', name: N, note: `wn ${N}` }] }],
            importedValues: { notes: { value: `n ${N}` } },
            gedcomExtra: [{ lines: ['1 _KEEP yes'] }, { lines: ['1 _TOLD Jitka /Lhotáková/'] }],
        } as unknown as Partial<Person>],
        ['d3', 'Ilvaine', 'Ashgrove', 'female', { birthDate: '1904', deathDate: '1980', partnerships: ['u1' as PartnershipId] }],
        LIVING,
    ], {
        partnerships: { u1: { id: 'u1', person1Id: 'd1', person2Id: 'd3', status: 'married', childIds: [], note: `pn ${N}`, participants: [{ id: 'w2', role: 'witness', name: N }] } },
        sources: {
            s1: {
                id: 's1', title: `Letters of ${N}`, reference: `ref ${N}`, transcript: `Milá ${N}, J. Lhotáková. Jitka.`,
                note: `lent by ${N}\n\nPřeklad:\nDear ${N}, J. Lhotáková`, excerpts: [{ id: 'x1', caption: `cap ${N}`, dataUrl: 'data:image/png;base64,AAAA' }], gedcomText: `Milá ${N}`,
            } as unknown as Source,
        },
        media: { m1: { id: 'm1', name: 'a.pdf', title: `mt ${N}`, note: `mn ${N}`, mimeType: 'application/pdf', dataUrl: 'data:application/pdf;base64,AAAA', sizeBytes: 3, places: [{ personId: 'd1' }] } },
    } as unknown as Partial<StromData>);
}

describe('every kind of text', () => {
    for (const mode of MODES) {
        it(`${mode}: nowhere the whole name; the tree itself not touched`, () => {
            const data = everyText(), before = structuredClone(data);
            const out = JSON.stringify(protectForOutput(data, mode, 'html', { year: YEAR }));
            expect(out).not.toMatch(/Jitka Lhotákov|Jitka \/|Jitka", *"/);
            if (mode !== 'omit') expect(out).toContain('_KEEP');
            expect(data).toEqual(before);
        });
    }

    it('initials: each text by its rule; a record\'s words only in square brackets', () => {
        const out = protectForOutput(everyText(), 'initials', 'html', { year: YEAR });
        const p = out.persons['d1' as PersonId], s = out.sources!['s1' as keyof typeof out.sources] as Source;
        expect(p).toMatchObject({
            notes: 'n J. L.', question: 'q J. L.?', deathCause: 'c J. L.',
            story: { title: 't J. L.', text: 'x J. L.', facts: ['f J. L.', 'plain'], note: 'sn J. L.' },
            gedcomExtra: [{ lines: ['1 _KEEP yes'] }],
        });
        expect(p.events![0]).toMatchObject({ customLabel: 'l J. L.', note: 'en J. L.', cause: 'ec J. L.', participants: [{ name: 'J. L.', note: 'wn J. L.' }] });
        expect(out.partnerships['u1' as PartnershipId]).toMatchObject({ note: 'pn J. L.', participants: [{ name: 'J. L.' }] });
        expect(s).toMatchObject({
            title: 'Letters of [J. L.]', reference: 'ref [J. L.]', transcript: 'Milá [J. L.], J. Lhotáková. Jitka.',
            note: 'lent by J. L.\n\nPřeklad:\nDear [J. L.], J. Lhotáková', excerpts: [{ caption: 'cap [J. L.]' }],
        });
        expect(s.gedcomText).toBeUndefined();
    });

    it('full details, and a tree whose texts name nobody living: nothing changes', () => {
        const data = everyText();
        const full = protectForOutput(data, 'full', 'html', { year: YEAR });
        expect(full.persons).toEqual(data.persons);
        expect(full.sources).toEqual(data.sources);
        const plain = JSON.parse(JSON.stringify(data).split(N).join('Ilvaine Ashgrove').split('J. Lhotáková').join('I. Ashgrove').split('Jitka /Lhotáková/').join('Ilvaine /Ashgrove/')) as StromData;
        plain.persons['l1' as PersonId] = data.persons['l1' as PersonId];
        // "Leave out the living" keeps no lines of another program, whoever they name.
        delete plain.persons['d1' as PersonId].gedcomExtra;
        delete plain.persons['d1' as PersonId].importedValues;
        for (const mode of MODES) {
            const out = protectForOutput(plain, mode, 'html', { year: YEAR });
            for (const id of ['d1', 'd3'] as PersonId[]) expect(out.persons[id]).toEqual(plain.persons[id]);
            expect(out.partnerships).toEqual(plain.partnerships);
            expect(out.sources).toEqual(plain.sources);
            expect(out.media).toEqual(plain.media);
        }
    });

    it('a cut protects the living outside it, and keeps a deceased namesake outside it', () => {
        const whole = withNote('Psala Jitka Lhotáková a Velena Pelvorad.', [['l2', 'Velena', 'Pelvorad', 'female', { birthDate: '1980' }], ['d2', 'Jitka', 'Lhotáková', 'female', { deathDate: '1931' }]]);
        const cut = scopedExportData(whole, { ids: new Set(['d1' as PersonId]) });
        const out = protectForOutput(cut, 'initials', 'csv', { year: YEAR, whole }).persons['d1' as PersonId].notes!;
        expect(out).toContain('Jitka Lhotáková');
        expect(out).not.toContain('Velena');
    });
});

describe('a date written in words', () => {
    const D = 'd1' as PersonId, U = 'u1' as PartnershipId, S1 = 's1' as keyof NonNullable<StromData['sources']>, WORDS = `po svatbě ${N}`;
    /** Every date's field of the deceased, their couple, a source and a file, each `date`. */
    const dated = (date: string): StromData => {
        const data = everyText();
        Object.assign(data.persons[D], { birthDate: date, deathDate: date, photoDate: date });
        data.persons[D].events!.push({ id: 'b1', type: 'burial', date });
        Object.assign(data.partnerships[U], { startDate: date, endDate: date, photoDate: date, events: [{ id: 'c1', type: 'banns', date }] });
        data.sources![S1].recordDate = date;
        Object.values(data.media!)[0]!.date = date;
        data.persons[D].confirmed = { death: { value: date, at: '2026-01-01' } } as unknown as Person['confirmed'];
        return data;
    };
    const datesOf = (d: StromData): (string | undefined)[] => {
        const p = d.persons[D], u = d.partnerships[U];
        return [p.birthDate, p.deathDate, p.photoDate, p.events![1]!.date, u.startDate, u.endDate, u.photoDate, u.events![0]!.date,
            d.sources![S1].recordDate, Object.values(d.media!)[0]!.date];
    };

    for (const kind of ['html', 'share', 'gedcom', 'csv', 'gift', 'book', 'personPage', 'familyPages', 'table', 'print'] as const) {
        it(`${kind}: names her as the output does, in every field and mode`, () => {
            expect(new Set(datesOf(protectForOutput(dated(WORDS), 'initials', kind, { year: YEAR })))).toEqual(new Set(['po svatbě J. L.']));
            for (const mode of MODES) expect(datesOf(protectForOutput(dated(WORDS), mode, kind, { year: YEAR })).join('|')).not.toContain('Jitk');
        });
    }

    it('words naming nobody living, a date and full details stay to the letter', () => {
        for (const date of ['po svatbě Ilvaine Ashgrove', 'o  žních (snad), Jitka ví', 'po velké vodě', '1950', '~1950-05', '1950..1952', 'Cca 5/1850']) {
            for (const mode of MODES) expect(new Set(datesOf(protectForOutput(dated(date), mode, 'gedcom', { year: YEAR })))).toEqual(new Set([date]));
        }
        expect(datesOf(protectForOutput(dated(WORDS), 'full', 'gedcom', { year: YEAR }))).toEqual(datesOf(dated(WORDS)));
    });

    it('a nickname that is a month too never changes a date', () => {
        const may: Row = ['l1', 'Jitka', 'Kvrdlišová', 'female', { birthDate: '1961', nameVariants: ['May'], nameFormKinds: { may: 'nickname' } }];
        const data = withNote('x', [], may);
        data.persons[D].deathDate = 'May 1850';
        expect(protectForOutput(data, 'initials', 'csv', { year: YEAR }).persons[D].deathDate).toBe('May 1850');
    });

    for (const mode of MODES) {
        it(`${mode}: a share that comes back leaves the tree's own words, and a date given instead of them is taken`, () => {
            const base = protectForOutput(dated(WORDS), mode, 'share', { year: YEAR });
            const accept = (change: (d: StromData) => void): { out: StromData; kept: KeptByTree[] } => {
                const now = structuredClone(base), kept: KeptByTree[] = [];
                change(now);
                return { out: applyPacketOntoData(dated(WORDS), buildProtectedChangePacket(base, now, mode, { baseExportId: 'x1' }, YEAR), null, kept), kept };
            };
            const other = accept(d => { d.persons[D].birthPlace = 'Quenby'; d.persons[D].events![1]!.place = 'Quenby'; });
            expect(other.out.persons[D].birthPlace).toBe('Quenby');
            expect(datesOf(other.out)).toEqual(datesOf(dated(WORDS)));
            expect(other.kept).toEqual([]);
            const given = accept(d => { d.persons[D].deathDate = '1970-02'; });
            expect(given.out.persons[D].deathDate).toBe('1970-02');
            expect(given.out.persons[D].birthDate).toBe(WORDS);
            expect(given.kept).toEqual([]);
        });
    }
});

describe('the lists of people', () => {
    it('a custom rule names her as the output does, at any depth, and so does the list\'s description', () => {
        const rule = { kind: 'family', personId: 'l1', personName: N };
        const data = { ...withNote('x'), personLists: [{
            id: 'L1', name: 'A', dynamic: true, sort: 'name', personIds: [], updated: '', description: `rodina ${N}`,
            custom: { v: 1, root: { op: 'and', items: [rule, { op: 'or', items: [{ ...rule }] }] } },
        }] } as unknown as StromData;
        for (const mode of MODES) {
            const out = JSON.stringify(protectForOutput(data, mode, 'html', { year: YEAR }).personLists);
            expect(out).toContain('"personName"');
            expect(out).not.toContain('Jitka');
        }
        expect(JSON.stringify(data.personLists)).toContain(N);
    });
});

describe('a share and back', () => {
    const META = { baseExportId: 'x1' };
    const D1 = 'd1' as PersonId;
    const owner = (): StromData => everyText();
    /** What the relative has: the share as it went. */
    const received = (mode: PrivacyMode): StromData => protectForOutput(owner(), mode, 'share', { year: YEAR });
    const packetOf = (mode: PrivacyMode, change: (d: StromData) => void) => {
        const base = received(mode), now = structuredClone(base);
        change(now);
        return buildProtectedChangePacket(base, now, mode, META, YEAR);
    };

    for (const mode of MODES) {
        it(`${mode}: another detail changed, every text stays the owner's own`, () => {
            const packet = packetOf(mode, d => {
                d.persons[D1].birthPlace = 'Quenby';
                d.persons[D1].events![0].date = '1950';
                d.persons[D1].story!.facts = [...d.persons[D1].story!.facts!];
                (d.sources as Record<string, Source>)['s1'].url = 'https://example.org/1';
            });
            const kept: KeptByTree[] = [];
            const out = applyPacketOntoData(owner(), packet, null, kept);
            const want = owner();
            want.persons[D1].birthPlace = 'Quenby';
            want.persons[D1].events![0].date = '1950';
            (want.sources as Record<string, Source>)['s1'].url = 'https://example.org/1';
            expect(out.persons[D1]).toEqual(want.persons[D1]);
            expect(out.sources).toEqual(want.sources);
            expect(kept).toEqual([]);
        });

        it(`${mode}: a changed note is offered, never taken silently; Accept twice says the same`, () => {
            const packet = packetOf(mode, d => { d.persons[D1].notes += ' Umřel doma.'; });
            const sum = summarizeChangePacket(owner(), packet);
            expect(sum.toDecide).toHaveLength(1);
            expect(sum.toDecide[0]).toMatchObject({ field: 'notes', tree: `n ${N}` });
            expect(sum.toDecide[0]!.theirs).toContain('Umřel doma.');
            const out = applyPacketOntoData(owner(), packet);
            expect(out.persons[D1].notes).toBe(`n ${N}`);
            expect(summarizeChangePacket(out, packet).toDecide).toEqual(sum.toDecide);
        });

        it(`${mode}: a returned whole file and the review in detail offer only the changed text`, () => {
            const back = received(mode);
            back.persons[D1].question = 'Kdo to ví?';
            for (const original of [owner()]) {
                for (const known of [mode, null]) {
                    const incoming = structuredClone(back);
                    restoreSharedTexts(incoming, original, sharedProtections(original, known));
                    expect(incoming.persons[D1].notes).toBe(`n ${N}`);
                    expect(incoming.persons[D1].story!.facts).toEqual([`f ${N}`, 'plain']);
                    expect(incoming.persons[D1].question).toBe('Kdo to ví?');
                    expect((incoming.sources as Record<string, Source>)['s1'].transcript).toBe(owner().sources!['s1' as never]['transcript']);
                }
            }
            const packet = packetOf(mode, d => { d.persons[D1].question = 'Kdo to ví?'; });
            const viaPacket = structuredClone(applyChangePacket(owner(), packet));
            restoreSharedTexts(viaPacket, owner(), sharedProtections(owner(), mode));
            expect(viaPacket.persons[D1].notes).toBe(`n ${N}`);
        });
    }

    it('a text naming nobody living is taken as before, and a share in full too', () => {
        const plain = (): StromData => withNote('Rolník.');
        const base = protectForOutput(plain(), 'initials', 'share', { year: YEAR }), now = structuredClone(base);
        now.persons[D1].notes = 'Rolník a rychtář.';
        const packet = buildProtectedChangePacket(base, now, 'initials', META, YEAR);
        expect(applyPacketOntoData(plain(), packet).persons[D1].notes).toBe('Rolník a rychtář.');
        const full = packetOf('full', d => { d.persons[D1].notes = `n ${N}, 1950`; });
        const sum = summarizeChangePacket(owner(), full);
        expect(sum.toDecide).toEqual([]);
        expect(applyPacketOntoData(owner(), full).persons[D1].notes).toBe(`n ${N}, 1950`);
    });

    it('someone living added since the share is no change of the texts that name them', () => {
        const base = withNote('Psala Velena Pelvorad.'), now = structuredClone(base);
        now.persons['l2' as PersonId] = { ...now.persons['l1' as PersonId], id: 'l2' as PersonId, firstName: 'Velena', lastName: 'Pelvorad', marriedSurname: '', nameVariants: [], refn: 'P0200' };
        const packet = buildProtectedChangePacket(base, now, 'initials', META, YEAR, { addedWhole: false });
        expect(packet.persons.changed).toEqual([]);
        expect(isEmptyPacket(packet)).toBe(false);
    });
});

describe('a large tree', () => {
    it('3000 people with texts, 600 of them living, are protected within the budget', () => {
        const data = bigTree(3000);
        const people = Object.values(data.persons);
        people.forEach((p, i) => { const o = people[(i * 7919) % people.length]!; p.notes = `Zápis v matrice. Svědek ${o.firstName} ${o.lastName}, kmotra ${o.lastName} ${o.firstName}. ${'Rolník v Horní Zvonivé, čp. 12. '.repeat(6)}`; });
        people.slice(-600).forEach(p => { p.birthDate = '1970'; delete p.deathDate; });
        const budget = { budgetMs: 1000, calibrationRounds: 8, referenceMs: 44, minPairs: 1, maxPairs: 4 };
        const m = measureAgainstBudget(() => protectForOutput(data, 'initials', 'html', { year: YEAR }), budget);
        console.log(budgetReport('protectForOutput 3000', m, budget.budgetMs));
        if (m.judged) expect(m.ms).toBeLessThan(budget.budgetMs);
    }, 60_000);
});

// ─── Several people, small letters, a partner's surname, another language ───

/** Orvald's note over Jitka Kvrdlišová (living), her living husband Prokop Lhoták and their living son Vít; `married`: her surname after the wedding is in the tree. */
const family = (notes: string, more: Row[] = [], married = true): StromData => {
    const data = tree([
        ['d1', 'Orvald', 'Tarnweck', 'male', { birthDate: '1900', deathDate: '1970', notes }],
        ['l1', 'Jitka', 'Kvrdlišová', 'female', { birthDate: '1961', refn: 'P0103', ...(married ? { marriedSurname: 'Lhotáková' } : {}) }],
        ['l2', 'Prokop', 'Lhoták', 'male', { birthDate: '1960' }], ['l3', 'Vít', 'Lhoták', 'male', { birthDate: '1990' }], ...more,
    ]);
    (data.partnerships as Record<string, unknown>)['u1'] = { id: 'u1', person1Id: 'l2', person2Id: 'l1', status: 'married', childIds: [] };
    return data;
};
const DEAD: Row[] = [
    ['d2', 'Orvald', 'Lhoták', 'male', { birthDate: '1870', deathDate: '1930' }],
    ['d3', 'Barbora', 'Lhotáková', 'female', { birthDate: '1872', deathDate: '1931' }],
];
const each = (cases: readonly (readonly [string, string])[], out: (text: string) => string): void => {
    for (const [text, want] of cases) expect(out(text), text).toBe(want);
};

describe('several people under one surname', () => {
    // The same texts as the research's tests, so both programs write the same.
    it('every living one of them, in any case and language', () => {
        each([
            ['Prokop a Jitka Lhotákovi.', 'P. L. a J. L.'],
            ['Manželé Jitka a Prokop Lhotákovi žili v Lhotě.', 'Manželé J. L. a P. L. žili v Lhotě.'],
            ['Prokop, Jitka a Vít Lhotákovi', 'P. L., J. L. a V. L.'],
            ['dopis Vítovi a Jitce Lhotákovým', 'dopis V. L. a J. L.'],
            ['s Vítem a Jitkou Lhotákovými', 's V. L. a J. L.'],
            ['Prokop & Jitka Lhotákovi; Prokop s Jitkou Lhotákovi', 'P. L. & J. L.; P. L. s J. L.'],
            ['Prokop und Jitka Lhoták; Prokop u. Jitka Lhoták', 'P. L. und J. L.; P. L. u. J. L.'],
            ['Prokop and Jitka Lhotáks, Prokop, Jitka, and Vít Lhoták', 'P. L. and J. L., P. L., J. L., and V. L.'],
            ['Prokop i Jitka Lhotákowie', 'P. L. i J. L.'],
            ['PROKOP A JITKA LHOTÁKOVI', 'P. L. A J. L.'],
            ['Prokop (1950) a Jitka (P0103) Lhotákovi.', 'P. L. (1950) a J. L.'],
            ['Lhotákovi Prokop a Jitka', 'P. L. a J. L.'],
            ['manželé Lhotákovi (Prokop, Jitka a Vít)', 'manželé Lhotákovi (P. L., J. L. a V. L.)'],
            ['Prokop a Jitka Lhotákovi'.normalize('NFD'), 'P. L. a J. L.'],
        ], text => noteOut(family(text, DEAD)));
    });

    it('the deceased of the list keep the name and the surname; other lists stay', () => {
        each([
            ['Prokop a Barbora Lhotákovi', 'P. L. a Barbora Lhotákovi'],
            ['Orvald a Jitka Lhotákovi žili', 'Orvald Lhoták a J. L. žili'],
            ['dům Orvalda a Jitky Lhotákových', 'dům Orvalda Lhotákových a J. L.'],
            ['Orvald, Jitka a Barbora Lhotákovi', 'Orvald, J. L. a Barbora Lhotákovi'],
            ['Lhotákovi Prokop a Barbora', 'Lhotákovi P. L. a Barbora'],
            ['Kvido a Jitka Lhotákovi', 'Kvido Lhotákovi a J. L.'],
            ['Orvald und Jitka Lhoták', 'Orvald Lhoták und J. L.'],
            ['Orvald a Jitka Lhotáková', 'Orvald a J. L.'],
            ...['Orvald a Barbora Lhotákovi', 'Prokop a Jitka Novákovi', 'Prokop a Jitka, Lhota', 'Barbora Lhotáková, Prokop a Vít'].map(t => [t, t] as const),
        ], text => noteOut(family(text, DEAD)));
        const namesake = [...DEAD, ['d4', 'Jitka', 'Lhotáková', 'female', { deathDate: '1931' }] as Row];
        for (const text of ['Orvald a Jitka Lhotákovi', 'Lhotákovi Orvald, Barbora a Jitka']) expect(noteOut(family(text, namesake))).toBe(text);
    });

    it('a place joined with a given name is no list of people; a real list of the same surname is', () => {
        const rough: Row = ['l1', 'Alžběta', 'Hrubá', 'female', { birthDate: '1961' }];
        const more: Row[] = [
            ['l4', 'Jiří', 'Brod', 'male', { birthDate: '1970' }], ['l5', 'Prokop', 'Hrubý', 'male', { birthDate: '1965' }],
            ['l6', 'Jitka', 'Lhotáková', 'female', { birthDate: '1961' }], ['d5', 'Kunhilda', 'Tarnwecková', 'female', { deathDate: '1931' }],
        ];
        each([
            // a surname in the shape of an adjective before a word that is nobody's given name, in any case
            ...['Hrubá Skála a Alžběta', 'z Hrubé Skály a Alžběty', 'v Hrubé Skále, Alžběta a Prokop', 'Alžběta a Dolní Hrubá', 'Jiří a Český Brod'].map(t => [t, t] as const),
            // a given name of the tree or of the lists, whoever bears it
            ['Hrubá Kunhilda a Alžběta', 'Hrubá Kunhilda a A. H.'],
            ['Hrubá Marcela a Alžběta', 'Hrubá Marcela a A. H.'],
            ['Alžběta a Marcela Hrubá', 'A. H. a Marcela Hrubá'],
            ['Hrubá Alžběta a Marcela', 'A. H. a Marcela'],
            // the plural, a surname of another shape, anything but a space between
            ['u Hrubých Kvida a Alžběty', 'u Hrubých Kvida a A. H.'],
            ['Lhotáková Norberta a Jitka', 'Lhotáková Norberta a J. L.'],
            ['Hrubá K a Alžběta', 'Hrubá K a A. H.'],
            ['Hrubá P0109 a Alžběta', 'Hrubá P0109 a A. H.'],
            ['Jitka a Tarnweckové Lhotáková', 'J. L. a Tarnweckové Lhotáková'],
            ['Hrubá: Norberta a Alžběta', 'Hrubá: Norberta a A. H.'],
            ['Alžběta a Prokop Hrubí', 'A. H. a P. H.'],
        ], text => noteOut(withNote(text, more, rough)));
    });

    it('a common given name or pet name is no place, though nobody in the tree bears it', () => {
        const rough: Row = ['l1', 'Bohdana', 'Škvrnitá', 'female', { birthDate: '1961' }];
        each(['Květa', 'Jarka', 'Vanesa', 'Máňa', 'Maruška', 'Bětka'].map(n => [`Škvrnitá ${n} a Bohdana`, `Škvrnitá ${n} a B. Š.`] as const),
            text => noteOut(withNote(text, [], rough)));
        expect(noteOut(withNote('Škvrnitá Skála a Bohdana', [], rough))).toBe('Škvrnitá Skála a Bohdana');
    });

    it('in capitals an "A" between a name and a place is the word "and", else a middle initial', () => {
        const ota: Row = ['l1', 'Ota', 'Úlehla', 'male', { birthDate: '1961' }];
        const more: Row[] = [['l2', 'Alžběta', 'Hrubá', 'female', { birthDate: '1961' }], ['l3', 'Jana', 'Malá', 'female', { birthDate: '1970', marriedSurname: 'Kvrdlišová' }]];
        const out = (text: string, others: Row[]): string => noteOut(withNote(text, others, ota));
        each([
            ...['OTA A MALÁ ÚLEHLA – VÝLET', 'VÝLET: OTA A DOLNÍ ÚLEHLA', 'OTA A MALÁ ÚLEHLA'.normalize('NFD')].map(t => [t, t] as const),
            // an initial: with its full stop, before the surname, before a given name or a word that is no adjective
            ['OTA A. MALÁ ÚLEHLA', 'O. Ú.'],
            ['OTA A ÚLEHLA', 'O. Ú.'],
            ['OTA A NORBERT ÚLEHLA', 'O. Ú. A NORBERT ÚLEHLA'],
            ['OTA A NORWIN ÚLEHLA', 'O. Ú. A NORWIN ÚLEHLA'],
            ['Ota A Malá Úlehla', 'O. Ú.'],
        ], text => out(text, []));
        each([
            ['HRUBÁ A. A ALŽBĚTA', 'A. H. A ALŽBĚTA'],
            // the adjective is a protected surname
            ['JANA A MALÁ – VÝLET', 'J. K. – VÝLET'],
        ], text => out(text, more));
    });

    it('a wife of the family who stays is not given her husband\'s form of the surname; the reflexive "se" joins nobody', () => {
        const data = family('Anna a Jitka Lhotáková; Anna a Jitka Lhotákovi', [...DEAD, ['d4', 'Anna', 'Tlumivarová', 'female', { deathDate: '1931' }]]);
        (data.partnerships as Record<string, unknown>)['u2'] = { id: 'u2', person1Id: 'd2', person2Id: 'd4', status: 'married', childIds: [] };
        expect(noteOut(data)).toBe('Anna a J. L.; Anna Lhotákovi a J. L.');
        const shed: Row = ['l1', 'Vít', 'Kůlna', 'male', { birthDate: '1970' }];
        const text = 'S VÍTEM [čp. 5] SE V KŮLNĚ NIKDO NESEŠEL';
        expect(noteOut(withNote(text, [], shed))).toBe(text);
        expect(noteOut(withNote('Zuzana se Vítem Kůlnou', [['l9', 'Zuzana', 'Kůlna', 'female', { birthDate: '1972' }]], shed))).toBe('Z. K. se V. K.');
    });

    it('a record\'s words: in square brackets', () => {
        const data = family('');
        data.persons['d1' as PersonId].sourceIds = ['s1'] as unknown as Person['sourceIds'];
        data.sources = { s1: { id: 's1', title: 'Prokop a Jitka Lhotákovi, 1985' } } as unknown as StromData['sources'];
        expect(protectForOutput(data, 'initials', 'html', { year: YEAR }).sources!['s1' as never]['title']).toBe('[P. L.] a [J. L.], 1985');
    });
});

describe('a whole name in small letters', () => {
    it('goes; ordinary words of the same letters stay', () => {
        each([
            ['psala jitka lhotáková, lhotáková jitka, jitka lhotakova', 'psala J. L., J. L., J. L.'],
            ['dopis od jitky lhotákové; Jitka lhotáková', 'dopis od J. L.; J. L.'],
            ['orvald lhoták a jitka to ví', 'orvald lhoták a jitka to ví'],
        ], text => noteOut(family(text, DEAD)));
        const dana: Row = ['l1', 'Dana', 'Malá', 'female', { birthDate: '1970' }];
        for (const text of ['daň daná malá', 'daně malé i velké', 'Dana malá, sestra větší']) expect(noteOut(withNote(text, [], dana))).toBe(text);
        expect(noteOut(withNote('přišla dana malá', [], dana))).toBe('přišla D. M.');
    });
});

describe('a woman under her partner\'s surname, which the tree does not have as hers', () => {
    const out = (text: string, more: Row[] = DEAD): string => noteOut(family(text, more, false));

    it('alone, in any case, the surname first, with both surnames or another given name', () => {
        each([
            ['Psala Jitka Lhotáková.', 'Psala J. K.'],
            ['dopis od Jitky Lhotákové, s Jitkou Lhotákovou', 'dopis od J. K., s J. K.'],
            ['Lhotáková Jitka; Lhotáková, Jitka', 'J. K.; J. K.'],
            ['Jitka Kvrdlišová Lhotáková, Jitka Lhotáková Kvrdlišová', 'J. K., J. K.'],
            ['Jitka Marie Lhotáková', 'J. K.'],
            ['Jitka Lhoták; Jitka Lhotáks Brief', 'J. K.; J. K. Brief'],
            ['psala jitka lhotáková', 'psala J. K.'],
            ['Prokop a Jitka Lhotákovi; Prokop a Jitka Kvrdlišovi', 'P. L. a J. K.; Prokop Kvrdlišovi a J. K.'],
        ], out);
    });

    it('not a deceased namesake, a man of a like name, a short name or either word alone', () => {
        const namesake: Row = ['d4', 'Jitka', 'Lhotáková', 'female', { birthDate: '1870', deathDate: '1931' }];
        for (const text of ['Kmotra Jitka Lhotáková', 'od Jitky Lhotákové', 'Lhotáková Jitka', 'jitka lhotáková']) expect(out(text, [namesake]), text).toBe(text);
        for (const text of ['J. Lhotáková', 'Jitka a Lhotákovi', 'Jitka, Lhotáková', 'Barbora Lhotáková', 'Eva Lhotáková, Jitka']) expect(out(text), text).toBe(text);
        const jana = family('grunt Jana Lhotáka, Janem Lhotákem; Jany Lhotákové', [], false);
        jana.persons['l1' as PersonId].firstName = 'Jana';
        expect(noteOut(jana)).toBe('grunt Jana Lhotáka, Janem Lhotákem; J. K.');
    });

    it('a deceased who bears it only by the same guess does not keep it', () => {
        const data = family('Jitka Lhotáková', [['d4', 'Jitka', 'Tlumivarová', 'female', { deathDate: '1931' }], ...DEAD], false);
        (data.partnerships as Record<string, unknown>)['u2'] = { id: 'u2', person1Id: 'd2', person2Id: 'd4', status: 'married', childIds: [] };
        expect(noteOut(data)).toBe('J. K.');
    });

    it('surnames of other kinds', () => {
        for (const [his, hers] of [['Černý', 'Černá'], ['Kowalski', 'Kowalska'], ['Zvonek', 'Zvonková'], ['Weber', 'Weberová'], ['Hora', 'Horová'], ['Jarní', 'Jarní'], ['Ashgrove', 'Ashgrove']]) {
            const data = family(`Psala Jitka ${hers}, pak odešla`, [], false);
            data.persons['l2' as PersonId].lastName = his!;
            expect(noteOut(data), hers).toBe('Psala J. K., pak odešla');
        }
    });

    it('a partner outside the cut', () => {
        const whole = family('Psala Jitka Lhotáková', [], false);
        const cut = scopedExportData(whole, { ids: new Set(['d1', 'l1'] as PersonId[]) });
        expect(protectForOutput(cut, 'initials', 'gift', { year: YEAR, whole }).persons['d1' as PersonId].notes).toBe('Psala J. K.');
        const without = scopedExportData(whole, { ids: new Set(['d1'] as PersonId[]) });
        expect(protectForOutput(without, 'initials', 'gift', { year: YEAR, whole }).persons['d1' as PersonId].notes).not.toMatch(/Jitka|Lhot/);
    });
});

describe('a given name in another language of the registers', () => {
    const jiri = (notes: string, more: Row[] = []): string => noteOut(withNote(notes, more, ['l1', 'Jiří', 'Lhoták', 'male', { birthDate: '1970' }]));

    it('goes beside the surname only', () => {
        each([
            ['Georgius Lhoták, Georg Lhoták; Lhoták Georgius', 'J. L., J. L.; J. L.'],
            ['dům Georga Lhotáka', 'dům J. L.'],
            ['Georgius a Lhoták; Georg Novák; Georg', 'Georgius a Lhoták; Georg Novák; Georg'],
            ['Georgius a Barbora Lhotákovi', 'J. L. a Barbora Lhotákovi'],
        ], text => jiri(text, DEAD));
    });

    it('a deceased of that name in any language keeps it, another name of the same letters too', () => {
        for (const first of ['Georg', 'Jiří']) {
            const text = 'Georgius Lhoták';
            expect(jiri(text, [['d4', first, 'Lhoták', 'male', { deathDate: '1880' }]]), first).toBe(text);
        }
        const jan: Row = ['l1', 'Jan', 'Lhoták', 'male', { birthDate: '1970' }];
        for (const text of ['Johanna Lhoták', 'Johanna Lhotáková', 'Josef Lhoták']) expect(noteOut(withNote(text, [], jan)), text).toBe(text);
        expect(noteOut(withNote('Paula Lhoták', [], ['l1', 'Pavel', 'Lhoták', 'male', { birthDate: '1970' }]))).toBe('Paula Lhoták');
    });

    it('with a partner\'s surname', () => {
        const data = family('Catharina Lhotáková', [], false);
        data.persons['l1' as PersonId].firstName = 'Kateřina';
        expect(noteOut(data)).toBe('K. K.');
    });
});

describe('the research\'s texts and a house\'s story know the same names', () => {
    const TEXT = 'Orvald a Jitka Lhotákovi, jitka lhotáková, Jitka Lhotáková';
    // The deceased Jitka and Prokop: the given names alone are no one's secret, so only the whole names go.
    const others: Row[] = [...DEAD, ['d5', 'Jitka', 'Novotná', 'female', { deathDate: '1931' }]];

    it('livingNames', () => {
        const data = family('', others, false);
        const out = protectForOutput(data, 'initials', 'html', { year: YEAR });
        expect(livingNames(out, data, '…')(TEXT)).toBe('Orvald Lhoták a J. K., J. K., J. K.');
        // A surname nobody of the output carries goes alone too, so it is not put after the one who stays.
        const alone = family('', [], false);
        expect(livingNames(protectForOutput(alone, 'initials', 'html', { year: YEAR }), alone, '…')('Orvald a Jitka Lhotákovi')).toBe('Orvald a J. K.');
    });

    it('namesLiving', () => {
        const ctx = housePrivacyContext(family('', DEAD, false), NOW);
        for (const text of ['Orvald a Jitka Lhotákovi', 'jitka lhotáková', 'Jitka Lhotáková']) expect(ctx.namesLiving(text), text).toBe(true);
        for (const text of ['Orvald a Barbora Lhotákovi', 'Jitka a Lhotákovi']) expect(ctx.namesLiving(text), text).toBe(false);
    });
});

describe('the new forms in a share and back', () => {
    const D1 = 'd1' as PersonId;
    const NOTE = 'Jitka Kvrdlišová; Orvald a Jitka Lhotákovi; jitka lhotáková; Jitka Lhotáková';
    const owner = (): StromData => family(NOTE, DEAD, false);

    for (const mode of MODES) {
        for (const textsBefore of [false, true]) {
            it(`${mode}${textsBefore ? ', sent by an older version' : ''}: the texts come back as the owner's own, a change of one is offered`, () => {
                const base = protectForOutput(owner(), mode, 'share', { year: YEAR, textsBefore });
                expect(base.persons[D1].notes).not.toContain('Jitka Kvrdlišová');
                expect(base.persons[D1].notes!.includes('Jitka Lhotáková')).toBe(textsBefore);
                const back = structuredClone(base);
                back.persons[D1].birthPlace = 'Quenby';
                const incoming = structuredClone(back);
                restoreSharedTexts(incoming, owner(), sharedProtections(owner(), mode));
                expect(incoming.persons[D1].notes).toBe(NOTE);
                const packet = buildProtectedChangePacket(base, back, mode, { baseExportId: 'x1' }, YEAR);
                const kept: KeptByTree[] = [];
                const out = applyPacketOntoData(owner(), packet, null, kept);
                expect(out.persons[D1]).toMatchObject({ notes: NOTE, birthPlace: 'Quenby' });
                expect(kept).toEqual([]);
                back.persons[D1].notes += ' Umřel doma.';
                const changed = buildProtectedChangePacket(base, back, mode, { baseExportId: 'x1' }, YEAR);
                expect(applyPacketOntoData(owner(), changed).persons[D1].notes).toBe(NOTE);
                expect(summarizeChangePacket(owner(), changed).toDecide).toHaveLength(1);
            });
        }
    }
});
