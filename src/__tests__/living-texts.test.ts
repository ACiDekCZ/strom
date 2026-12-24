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
