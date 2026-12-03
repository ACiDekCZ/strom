/**
 * The extended cut (spec 163 K1.1–K1.6): families outside the tree that a
 * hypothesis of the research would join to a person of the cut. Without the
 * choice the cut is the one by blood, unchanged (K1.5); with it each family
 * comes whole, the families left out by hand stay out, families joined to
 * no one of the cut never come. The GEDCOM carries the research's trace
 * (a NOTE and the research's marks, no tasks), its text cut and joined
 * back exactly.
 */

import { describe, it, expect } from 'vitest';
import { getDemoTree } from '../demo-tree.js';
import type { Gender, Partnership, PartnershipId, Person, PersonId, ResearchEdge, StromData } from '../types.js';
import {
    defaultGiftFan, defaultGiftParts, defaultGiftPrivacy, giftCutIds, giftIslandCount, giftIslandFamilies, giftIslandsIn,
    giftCutData, giftProtectedData, giftTreeCut, type GiftCut, type GiftSettings,
} from '../gift-tree.js';
import { shownName } from '../person-name.js';
import { applyLivingPrivacy, applyOutputPrivacy, cutOutside, inferBirthUpperBounds, isLivingPerson } from '../privacy.js';
import { getStringsForLang } from '../strings.js';
import { giftResearchTrace } from '../gift-research-trace.js';
import { exportToGedcom } from '../ged-exporter.js';
import { parseGiftMemory } from '../gift-memory.js';
import { giftMergeOwn, giftOwnDiff } from '../gift-batch.js';
import { giftPreviewModel } from '../gift-preview-model.js';
import { giftBranchCandidates } from '../gift-tree.js';

const P = (key: string) => `demo_${key}` as PersonId;

function addPerson(data: StromData, key: string, firstName: string, lastName: string, gender: Gender, opts: Partial<Person> = {}): PersonId {
    const id = P(key);
    data.persons[id] = { id, firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...opts };
    return id;
}

function addUnion(data: StromData, key: string, a: PersonId, b: PersonId, children: PersonId[] = [], extra: Partial<Partnership> = {}): PartnershipId {
    const id = `demo_u_${key}` as PartnershipId;
    data.partnerships[id] = { id, person1Id: a, person2Id: b, childIds: [...children], status: 'married', ...extra };
    for (const p of [a, b]) data.persons[p].partnerships.push(id);
    for (const ch of children) {
        for (const p of [a, b]) {
            if (!data.persons[p].childIds.includes(ch)) data.persons[p].childIds.push(ch);
            if (!data.persons[ch].parentIds.includes(p)) data.persons[ch].parentIds.push(p);
        }
    }
    return id;
}

function edge(hypos: ResearchEdge['hypos']): ResearchEdge {
    return {
        missing: 'father', scope: 'off-tree', books: [], covered: [], noRecords: [], conflicts: [], tried: ['T0009'],
        tasks: [{ id: 'T0001', title: 'Read the parish book of Voss secret-task' }], hypos,
    };
}

const island = (size: number, hypos: { id: string; join?: string; variants?: string[] }[] = []) => ({ size, hypos });

/**
 * The demo tree with families outside the tree: Torvald and Gudrun Lunde
 * with their son Halvar (group A: hypothesis H0001 of Johan Berg names
 * Torvald); Sigrun Hauge alone (joined by her own hypothesis H0002 to Erik);
 * the Moen couple (group D: a hypothesis naming no one of the tree) and
 * Ylva Fjeld (a hypothesis naming Marco Rossi, outside Daniel's cut).
 */
function extendedTree(): StromData {
    const d = getDemoTree();
    d.persons[P('johan')].refn = 'P0001';
    d.persons[P('erik')].refn = 'P0002';
    const marco = addPerson(d, 'marco', 'Marco', 'Rossi', 'male', { birthDate: '1830', deathDate: '1900', refn: 'P0003' });
    d.persons[P('rosa')].parentIds.push(marco);
    d.persons[marco].childIds.push(P('rosa'));

    const torvald = addPerson(d, 'torvald', 'Torvald', 'Lunde', 'male', { birthDate: '1790', deathDate: '1850', refn: 'P0101', research: { island: island(3) } });
    const gudrun = addPerson(d, 'gudrun', 'Gudrun', 'Lunde', 'female', { birthDate: '1795', deathDate: '1860', refn: 'P0102', research: { island: island(3) } });
    const halvar = addPerson(d, 'halvar', 'Halvar', 'Lunde', 'male', { birthDate: '1822', deathDate: '1880', refn: 'P0103', research: { island: island(3) } });
    addUnion(d, 'lunde', torvald, gudrun, [halvar]);
    d.persons[P('johan')].research = {
        edge: edge([{ id: 'H0001', tests: ['T0001'], held: 2, join: 'P0101', island: 3, joins: [{ person: 'P0101', variants: ['B'], island: 3, held: 1 }] }]),
        hypotheses: [{
            id: 'H0001', title: 'Johan is a son of Torvald Lunde', note: 'The farm Lunde lies next to the Berg farm.', status: 'open',
            variants: [
                { id: 'A', title: 'Johan is a son of an unknown Berg', links: [] },
                { id: 'B', title: 'Johan is a son of Torvald Lunde', links: [] },
            ],
        }],
    };

    addPerson(d, 'sigrun', 'Sigrun', 'Hauge', 'female', {
        birthDate: '1855', deathDate: '1920', refn: 'P0104',
        research: { island: island(1, [{ id: 'H0002', join: 'P0002', variants: ['A'] }]) },
    });
    d.persons[P('erik')].research = {
        hypotheses: [{ id: 'H0002', title: 'Sigrun was the first wife of Erik', status: 'decided', chosen: 'A', variants: [] }],
    };

    const knut = addPerson(d, 'knut', 'Knut', 'Moen', 'male', { birthDate: '1800', refn: 'P0201', research: { island: island(2, [{ id: 'H0003' }]) } });
    const tove = addPerson(d, 'tove', 'Tove', 'Moen', 'female', { birthDate: '1805', refn: 'P0202', research: { island: island(2) } });
    addUnion(d, 'moen', knut, tove);
    addPerson(d, 'ylva', 'Ylva', 'Fjeld', 'female', {
        birthDate: '1810', deathDate: '1870', refn: 'P0203', research: { island: island(1, [{ id: 'H0004', join: 'P0003' }]) },
    });
    return d;
}

/** The demo tree without the families outside the tree (no research at all). */
function plainTree(): StromData {
    const d = extendedTree();
    for (const k of ['torvald', 'gudrun', 'halvar', 'sigrun', 'knut', 'tove', 'ylva']) delete d.persons[P(k)];
    delete d.partnerships['demo_u_lunde' as PartnershipId];
    delete d.partnerships['demo_u_moen' as PartnershipId];
    for (const p of Object.values(d.persons)) {
        delete p.research;
        p.partnerships = p.partnerships.filter(u => !!d.partnerships[u]);
    }
    return d;
}

const cutOf = (extra: Partial<GiftCut> = {}): GiftCut => ({ recipients: [P('daniel')], depth: 2, branches: {}, ...extra });
const keys = (ids: Iterable<PersonId>) => [...ids].map(id => id.replace(/^demo_/, '')).sort();
const OUTSIDE = ['torvald', 'gudrun', 'halvar', 'sigrun', 'knut', 'tove', 'ylva'];

describe('the cut without the choice (K1.5)', () => {
    it('is the cut by blood: the same people and the same data as in a tree without any family outside it', () => {
        const d = extendedTree();
        const base = giftCutIds(d, cutOf());
        expect(base.has(P('johan'))).toBe(true);
        expect(base.has(P('erik'))).toBe(true);
        expect(base.has(P('marco'))).toBe(false);
        for (const k of OUTSIDE) expect(base.has(P(k)), k).toBe(false);
        expect(keys(base)).toEqual(keys(giftCutIds(plainTree(), cutOf())));
        expect(keys(giftCutIds(d, cutOf({ extended: false, islandsOff: [P('torvald')] })))).toEqual(keys(base));
        // The data given away (its fingerprint) is the very same without the choice.
        const year = { photos: true, currentYear: 2026 };
        expect(JSON.stringify(giftProtectedData(d, cutOf(), defaultGiftPrivacy(), year)))
            .toBe(JSON.stringify(giftProtectedData(d, cutOf({ extended: false }), defaultGiftPrivacy(), year)));
        expect(giftIslandsIn(d, cutOf())).toBe(0);
    });

    it('giftTreeCut drops the choice and leaves a cut without it untouched', () => {
        const plain = cutOf();
        expect(giftTreeCut(plain)).toBe(plain);
        expect(giftTreeCut(cutOf({ extended: true, islandsOff: [P('torvald')] }))).toEqual(plain);
    });
});

describe('the extended cut (K1.1, K1.2)', () => {
    it('adds each family a hypothesis joins to a person of the cut, whole; not the families joined to no one of it', () => {
        const d = extendedTree();
        const ext = giftCutIds(d, cutOf({ extended: true }));
        const base = giftCutIds(d, cutOf());
        expect(keys([...ext].filter(id => !base.has(id)))).toEqual(['gudrun', 'halvar', 'sigrun', 'torvald']);
        expect(giftIslandCount(d, cutOf())).toBe(4);
        expect(giftIslandsIn(d, cutOf({ extended: true }))).toBe(4);
    });

    it('lists the families with whom they would join, the hypotheses and the people of the cut', () => {
        const fams = giftIslandFamilies(extendedTree(), cutOf({ extended: true }));
        expect(fams.map(f => ({ ids: keys(f.ids), joins: keys(f.joinIds), anchors: keys(f.anchorIds), hypos: f.hypos, on: f.included }))).toEqual([
            { ids: ['sigrun'], joins: ['sigrun'], anchors: ['erik'], hypos: ['H0002'], on: true },
            { ids: ['gudrun', 'halvar', 'torvald'], joins: ['torvald'], anchors: ['johan'], hypos: ['H0001'], on: true },
        ]);
    });

    it('a family left out by hand stays out, and is still offered', () => {
        const d = extendedTree();
        const cut = cutOf({ extended: true, islandsOff: [P('torvald')] });
        const ext = giftCutIds(d, cut);
        expect(ext.has(P('torvald'))).toBe(false);
        expect(ext.has(P('halvar'))).toBe(false);
        expect(ext.has(P('sigrun'))).toBe(true);
        expect(giftIslandsIn(d, cut)).toBe(1);
        expect(giftIslandCount(d, cut)).toBe(4);
        expect(giftIslandFamilies(d, cut).find(f => f.key === P('torvald'))?.included).toBe(false);
    });

    it('two hypotheses into one family make one family, counted once', () => {
        const d = extendedTree();
        d.persons[P('erik')].research!.edge = edge([{ id: 'H0005', tests: [], join: 'P0103', joins: [{ person: 'P0103', variants: ['A'] }] }]);
        const fams = giftIslandFamilies(d, cutOf({ extended: true }));
        const lunde = fams.find(f => f.ids.includes(P('halvar')))!;
        expect(keys(lunde.ids)).toEqual(['gudrun', 'halvar', 'torvald']);
        expect(keys(lunde.anchorIds)).toEqual(['erik', 'johan']);
        expect([...lunde.hypos].sort()).toEqual(['H0001', 'H0005']);
        expect(giftIslandCount(d, cutOf())).toBe(4);
    });

    it('offers nothing when no family outside the tree is joined to the cut', () => {
        expect(giftIslandCount(plainTree(), cutOf())).toBe(0);
        expect(giftIslandCount(extendedTree(), { recipients: [P('ylva')], depth: 0, branches: {} })).toBe(0);
    });
});

const NOW_YEAR = { photos: true, currentYear: 2026 };

describe('the research trace in the GEDCOM (K1.6)', () => {
    it('a NOTE with the hypothesis, versions and status, and the research marks: hypotheses and joins only', () => {
        const d = extendedTree();
        const out = giftProtectedData(d, cutOf({ extended: true }), defaultGiftPrivacy(), NOW_YEAR);
        const trace = giftResearchTrace(out, 'en', [{ hypo: 'H0001', variant: 'B' }])!;
        expect(trace).not.toBeNull();
        const ged = exportToGedcom(out, 'Berg', { researchTrace: trace }).content;
        expect(ged).toContain('1 NOTE Research hypothesis H0001 (open) – Johan is a son of Torvald Lunde');
        expect(ged).toContain('The farm Lunde lies next to the Berg farm.');
        expect(ged).toContain('Versions: A – Johan is a son of an unknown Berg; B – Johan is a son of Torvald Lunde');
        expect(ged).toContain('Possible join: Torvald Lunde');
        expect(ged).toContain('Shown as joined: version B');
        expect(ged).toMatch(/1 _STROM_EDGE father\r?\n2 _SCOPE off-tree\r?\n2 _HYPO H0001\r?\n3 _JOIN P0101\r?\n4 _VAR B/);
        expect(ged).toMatch(/1 _STROM_ISLAND 1\r?\n2 _HYPO H0002\r?\n3 _JOIN P0002\r?\n3 _VAR A/);
        expect(ged).toContain('Family outside the tree (research): possible join to Erik Berg, hypothesis H0002');
        // No tasks, no waiting, no tried searches.
        for (const word of ['_TASK', '_TEST', '_HELD', '_TRIED', 'secret-task', 'T0001', 'T0009']) expect(ged, word).not.toContain(word);
        // Nothing of the families never offered.
        for (const word of ['H0003', 'H0004', 'Moen', 'Fjeld']) expect(ged, word).not.toContain(word);
    });

    it('no trace without a family outside the tree in the data', () => {
        const out = giftProtectedData(extendedTree(), cutOf(), defaultGiftPrivacy(), NOW_YEAR);
        expect(giftResearchTrace(out, 'en')).toBeNull();
    });

    it('a person protected as living has no number and no research: nothing of them in the trace', () => {
        const d = extendedTree();
        Object.assign(d.persons[P('halvar')], { birthDate: '1990', deathDate: undefined });
        d.persons[P('halvar')].research!.island = island(3, [{ id: 'H0006', join: 'P0001' }]);
        const privacy = { ...defaultGiftPrivacy(), others: 'initials' as const };
        const out = giftProtectedData(d, cutOf({ extended: true }), privacy, NOW_YEAR);
        if (out.persons[P('halvar')]) {
            expect(out.persons[P('halvar')].refn).toBeUndefined();
            expect(out.persons[P('halvar')].research).toBeUndefined();
        }
        const ged = exportToGedcom(out, 'Berg', { researchTrace: giftResearchTrace(out, 'en') ?? undefined }).content;
        expect(ged).not.toContain('P0103');
        expect(ged).not.toContain('H0006');
    });

    /** The tree with Johan's hypothesis joining Halvar Lunde, living (finding 2 of the 1202 check). */
    function joinsLiving(): StromData {
        const d = extendedTree();
        Object.assign(d.persons[P('halvar')], { birthDate: '1990', deathDate: undefined });
        const r = d.persons[P('johan')].research!;
        r.edge = edge([{ id: 'H0001', tests: [], join: 'P0103', joins: [{ person: 'P0103', variants: ['B'] }] }]);
        r.hypotheses = [{
            id: 'H0001', title: 'Johan is the grandfather of Halvar Lunde', note: 'Halvar was seen at the Berg farm.', status: 'open',
            variants: [{ id: 'B', title: 'Halvar Lunde is a son of a son of Johan', links: [] }],
        }];
        return d;
    }

    it('protection first, the trace stays: a join to a living person is a NOTE naming them as the file does, at every level', () => {
        const d = joinsLiving();
        const cut = cutOf({ extended: true });
        for (const mode of ['initials', 'minimal', 'anonymous', 'omit'] as const) {
            const privacy = { ...defaultGiftPrivacy(), others: mode };
            const out = giftProtectedData(d, cut, privacy, NOW_YEAR);
            const trace = giftResearchTrace(out, 'en', [], giftCutData(d, cut));
            expect(trace, mode).not.toBeNull();
            const ged = exportToGedcom(out, 'Berg', { researchTrace: trace! }).content;
            const note = notesOf(ged).find(n => n.startsWith('Research hypothesis H0001 (open)'));
            expect(note, mode).toBeDefined();
            const halvar = out.persons[P('halvar')];
            if (mode === 'omit') {
                expect(halvar, mode).toBeUndefined();
                expect(note).toContain('Possible join: living person (left out)');
                expect(note).toContain('Johan is the grandfather of living person (left out)');
            } else {
                expect(halvar.refn, mode).toBeUndefined();
                const name = shownName(halvar);
                expect(note).toContain(`Possible join: ${name}`);
                expect(note).toContain(`Johan is the grandfather of ${name}`);
                // The name the NOTE uses is the person's own name in the file.
                expect(ged.split(/\r?\n/).some(l => l.startsWith('1 NAME ') && l.replace(/\//g, '').replace(/^1 NAME /, '').replace(/\s+/g, ' ').trim() === name), mode).toBe(true);
            }
            // The research's marks name no one without their number in the file; nothing more of Halvar than the file has.
            expect(ged, mode).not.toContain('_STROM_EDGE');
            for (const word of ['Halvar', 'P0103', 'H0006']) expect(ged.includes(word), `${word} under ${mode}`).toBe(false);
            expect(note, mode).toContain('was seen at the Berg farm.');
            // The family the hypothesis brings is still in the file (no floating family without its reason).
            expect(ged, mode).toContain('Torvald');
        }
    });

    it('under full data the join keeps its number and the research marks', () => {
        const d = joinsLiving();
        const cut = cutOf({ extended: true });
        const out = giftProtectedData(d, cut, { ...defaultGiftPrivacy(), others: 'full' }, NOW_YEAR);
        const ged = exportToGedcom(out, 'Berg', { researchTrace: giftResearchTrace(out, 'en', [], giftCutData(d, cut))! }).content;
        expect(ged).toContain('Possible join: Halvar Lunde');
        expect(ged).toMatch(/1 _STROM_EDGE father\r?\n2 _SCOPE off-tree\r?\n2 _HYPO H0001\r?\n3 _JOIN P0103\r?\n4 _VAR B/);
    });

    it('a family joined to a person of the tree protected as living: the island NOTE names them as the file does, no _JOIN', () => {
        const d = extendedTree();
        const cut = cutOf({ extended: true });
        const source = giftCutData(d, cut);
        const out = giftProtectedData(d, cut, defaultGiftPrivacy(), NOW_YEAR);
        // Erik protected as the file would protect a living person: initials, no number.
        Object.assign(out.persons[P('erik')], { firstName: 'E.', lastName: 'B.', refn: undefined });
        const ged = exportToGedcom(out, 'Berg', { researchTrace: giftResearchTrace(out, 'en', [], source)! }).content;
        expect(ged).toContain('Family outside the tree (research): possible join to E. B., hypothesis H0002');
        expect(ged).not.toMatch(/_STROM_ISLAND 1\r?\n2 _HYPO H0002/);
        expect(ged).not.toContain('P0002');
        // Left out altogether: the NOTE says so, with no reference.
        delete out.persons[P('erik')];
        const omitted = exportToGedcom(out, 'Berg', { researchTrace: giftResearchTrace(out, 'en', [], source)! }).content;
        expect(omitted).toContain('possible join to living person (left out), hypothesis H0002');
    });

    it("Export's filter of an output (app, JSON, Send to family) protects the research's texts and numbers the same way", () => {
        const d = joinsLiving();
        d.persons[P('johan')].research!.hypotheses![0].variants![0].links = [
            { kind: 'child', child: 'P0103', parents: ['P0001'] }, { kind: 'child', child: 'P0101', parents: ['P0001'] },
        ];
        const scoped = giftCutData(d, cutOf({ extended: true }));
        for (const mode of ['initials', 'minimal', 'anonymous', 'omit'] as const) {
            const json = JSON.stringify(applyOutputPrivacy(scoped, mode, 2026));
            for (const word of ['Halvar', 'P0103']) expect(json.includes(word), `${word} under ${mode}`).toBe(false);
            expect(json, mode).toContain('"child":"P0101"');
            expect(json, mode).toContain('was seen at the Berg farm.');
        }
        // Full data: as it is.
        expect(JSON.stringify(applyOutputPrivacy(scoped, 'full', 2026))).toContain('Johan is the grandfather of Halvar Lunde');
    });

    it("the gift's texts name a person left out in the package's language, not the UI's (spec 163 U1)", () => {
        const d = joinsLiving();
        const cut = cutOf({ extended: true });
        const privacy = { ...defaultGiftPrivacy(), others: 'omit' as const };
        const cs = giftProtectedData(d, cut, privacy, { ...NOW_YEAR, lang: 'cs' });
        expect(cs.persons[P('johan')].research!.hypotheses![0].title).toBe('Johan is the grandfather of žijící osoba (vynechána)');
        const trace = giftResearchTrace(cs, 'cs', [], giftCutData(d, cut))!;
        const note = [...trace.persons.values()].flatMap(p => p.notes).join('\n');
        expect(note).toContain('žijící osoba (vynechána)');
        expect(note).not.toContain('living person (left out)');
        // Without a language: the UI's (the Export's outputs, whose trace is in the UI's language too).
        expect(giftProtectedData(d, cut, privacy, NOW_YEAR).persons[P('johan')].research!.hypotheses![0].title).toBe('Johan is the grandfather of living person (left out)');
    });

    it('the omitted-person label in every language', () => {
        expect(getStringsForLang('cs').giftTree.trace.omitted).toBe('žijící osoba (vynechána)');
        expect(getStringsForLang('de').giftTree.trace.omitted).toBe('lebende Person (ausgelassen)');
        expect(getStringsForLang('pl').giftTree.trace.omitted).toBe('osoba żyjąca (pominięta)');
    });

    /** NOTE + CONC/CONT lines joined back into the text (GEDCOM 5.5.1). */
    function notesOf(ged: string): string[] {
        const out: string[] = [];
        let cur: string | null = null;
        for (const line of ged.split(/\r?\n/)) {
            const m = /^(\d+) (\S+)(?: (.*))?$/.exec(line);
            if (!m) continue;
            const [, level, tag, value = ''] = m;
            if (level === '1' && tag === 'NOTE') { if (cur !== null) out.push(cur); cur = value; continue; }
            if (cur !== null && level === '2' && tag === 'CONC') { cur += value; continue; }
            if (cur !== null && level === '2' && tag === 'CONT') { cur += '\n' + value; continue; }
            if (cur !== null) { out.push(cur); cur = null; }
        }
        if (cur !== null) out.push(cur);
        return out;
    }

    it('fuzz: the NOTE cut into lines and joined back is the text, with emoji, combining marks and CJK at every boundary', () => {
        const specials = ['😀', '👩‍👩‍👧', 'é', 'é', 'ñ̃', '漢', '字', '𠀋', ' ', ' '];
        let seed = 163;
        const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
        for (let round = 0; round < 120; round++) {
            const d = extendedTree();
            // Lengths around the line limit, each ending on a special character.
            let note = 'x'.repeat(200 + rnd(80));
            for (let i = 0; i < 6; i++) note += specials[rnd(specials.length)] + 'y'.repeat(rnd(260)) + specials[rnd(specials.length)];
            d.persons[P('johan')].research!.hypotheses![0].note = note;
            const out = giftProtectedData(d, cutOf({ extended: true }), defaultGiftPrivacy(), NOW_YEAR);
            const trace = giftResearchTrace(out, 'cs')!;
            const want = trace.persons.get(P('johan'))!.notes[0];
            expect(want).toContain(note.trim());
            const ged = exportToGedcom(out, 'Berg', { researchTrace: trace }).content;
            expect(notesOf(ged), `round ${round}`).toContain(want);
        }
    });
});

describe('a living person of the tree outside the cut (spec 163 K1.4)', () => {
    const TEXT = 'DNA match: Halvar Lunde (P0103), Ingrid Vik (P0300) and Julia; P0300 alone; the Vik farm';

    /** Halvar living (outside the cut by blood, inside the extended one); Ingrid Vik living, outside any cut of Daniel. */
    function withOutside(): StromData {
        const d = extendedTree();
        Object.assign(d.persons[P('halvar')], { birthDate: '1990', deathDate: undefined });
        addPerson(d, 'ingrid', 'Ingrid', 'Vik', 'female', { birthDate: '1985', refn: 'P0300' });
        d.persons[P('johan')].research!.hypotheses![0].note = TEXT;
        return d;
    }
    const noteOf = (data: StromData): string => data.persons[P('johan')].research!.hypotheses![0].note!;

    /** The names and numbers of the living of `d` outside `ids` a text writes (folded words). */
    function livingWords(d: StromData, ids: ReadonlySet<PersonId>, text: string): string[] {
        const bounds = inferBirthUpperBounds(d);
        const words = new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u));
        const out: string[] = [];
        for (const p of Object.values(d.persons)) {
            if (p.isPlaceholder || ids.has(p.id) || !isLivingPerson(p, 2026, bounds)) continue;
            for (const w of [p.firstName, p.lastName, p.refn ?? '']) if (w && words.has(w.toLowerCase())) out.push(w);
        }
        return out;
    }

    it('the gift (by blood and extended) and Export › a person\'s family tree say of them no more than the whole tree\'s output', () => {
        const d = withOutside();
        for (const mode of ['initials', 'omit'] as const) {
            const whole = noteOf(applyOutputPrivacy(structuredClone(d), mode, 2026));
            for (const extended of [false, true]) {
                const cut = cutOf({ extended });
                const ids = giftCutIds(d, cut);
                expect(ids.has(P('halvar')), `extended ${extended}`).toBe(extended);
                const gift = noteOf(giftProtectedData(d, cut, { ...defaultGiftPrivacy(), others: mode }, { ...NOW_YEAR, lang: 'en' }));
                const scoped = noteOf(applyOutputPrivacy(giftCutData(d, cut), mode, 2026, { whole: d }));
                for (const [what, text] of [['gift', gift], ['export', scoped]] as const) {
                    const label = `${what} ${mode} extended ${extended}`;
                    for (const word of ['Halvar', 'P0103', 'Ingrid', 'P0300', 'Vik']) expect(text.includes(word), `${word}: ${label}: ${text}`).toBe(false);
                    expect(livingWords(d, ids, text), label).toEqual([]);
                    // Export's cut under the same protection as the whole tree: no living person's name it does not write
                    // (the gift shows its household in full, so only the people outside the cut compare there).
                    if (what === 'export') for (const w of livingWords(d, new Set(), text)) expect(livingWords(d, new Set(), whole), `${w}: ${label}`).toContain(w);
                    // Not in the file: as a person left out.
                    expect(text, label).toContain('living person (left out)');
                    expect(text, label).toContain('… alone; the … farm');
                }
            }
        }
        // By blood under initials: both outside the file, the number alone "…".
        expect(noteOf(giftProtectedData(d, cutOf(), { ...defaultGiftPrivacy(), others: 'initials' }, { ...NOW_YEAR, lang: 'en' })))
            .toBe('DNA match: living person (left out), living person (left out) and Julia; … alone; the … farm');
        // Extended: Halvar is in the file, as the file names him.
        expect(noteOf(giftProtectedData(d, cutOf({ extended: true }), { ...defaultGiftPrivacy(), others: 'initials' }, { ...NOW_YEAR, lang: 'en' })))
            .toContain('DNA match: H. L., living person (left out) and Julia');
    });

    it('the others in full: their names stay, as in the whole tree\'s output in full', () => {
        const d = withOutside();
        expect(noteOf(giftProtectedData(d, cutOf(), { ...defaultGiftPrivacy(), others: 'full' }, NOW_YEAR))).toBe(TEXT);
        expect(noteOf(applyOutputPrivacy(giftCutData(d, cutOf()), 'full', 2026, { whole: d }))).toBe(TEXT);
    });

    it("a deceased of the tree outside the cut keeps their whole name; Export's GEDCOM trace of a cut knows the living outside it", () => {
        const d = withOutside();
        d.persons[P('johan')].research!.hypotheses![0].note = 'Ylva Fjeld knew Ingrid Vik';
        const cut = cutOf({ extended: true });
        const cutData = giftCutData(d, cut);
        expect(cutData.persons[P('ylva')]).toBeUndefined();
        expect(noteOf(applyOutputPrivacy(cutData, 'initials', 2026, { whole: d }))).toBe('Ylva Fjeld knew living person (left out)');
        // The GEDCOM of Export protects the living without the research filter: the trace's own texts.
        const filtered = applyLivingPrivacy(cutData, 'initials', 2026, { keepDeceasedSources: true });
        const trace = giftResearchTrace(filtered, 'en', [], cutData, cutOutside(d, cutData, 2026))!;
        const notes = [...trace.persons.values()].flatMap(p => p.notes).join('\n');
        expect(notes).toContain('Ylva Fjeld knew living person (left out)');
        expect(notes).not.toContain('Ingrid');
    });
});

describe('a cut\'s research texts as the whole tree\'s output with the same protection (spec 163 K1.4)', () => {
    const MODES = ['initials', 'anonymous', 'minimal', 'omit'] as const;
    /** Halvar Lunde living, outside the cut by blood; his surname carried by the deceased Lundes outside it too. */
    function withLivingLunde(note: string): StromData {
        const d = extendedTree();
        Object.assign(d.persons[P('halvar')], { birthDate: '1990', deathDate: undefined });
        d.persons[P('johan')].research!.hypotheses![0].note = note;
        return d;
    }
    const noteOf = (data: StromData): string => data.persons[P('johan')].research!.hypotheses![0].note!;

    it('a name word of the deceased outside the cut stays beside a living person carrying it ("the farm Lunde"): the cut writes what the whole tree writes', () => {
        const text = 'The farm Lunde lies next to the Berg farm; Lundes and Gudrun; Torvald Lunde, Johan Berg; Halvar went away';
        const d = withLivingLunde(text);
        const cut = cutOf();
        expect(giftCutIds(d, cut).has(P('halvar'))).toBe(false);
        for (const mode of MODES) {
            const whole = noteOf(applyOutputPrivacy(structuredClone(d), mode, 2026));
            expect(whole, mode).toContain('The farm Lunde lies next to the Berg farm');
            const scoped = noteOf(applyOutputPrivacy(giftCutData(d, cut), mode, 2026, { whole: d }));
            const gift = noteOf(giftProtectedData(d, cut, { ...defaultGiftPrivacy(), others: mode }, { ...NOW_YEAR, lang: 'en' }));
            expect(scoped, `export ${mode}`).toBe(whole);
            expect(gift, `gift ${mode}`).toBe(whole);
            expect(whole, mode).not.toContain('Halvar');
        }
    });

    it('a short name before the number of a person left out of the cut goes with it ("H. Lunde (P0103)" → "…")', () => {
        const d = withLivingLunde('DNA: H. Lunde (P0103) and Lunde H. (P0103); Halvar L. (P0103); seen');
        for (const mode of MODES) {
            const scoped = noteOf(applyOutputPrivacy(giftCutData(d, cutOf()), mode, 2026, { whole: d }));
            const gift = noteOf(giftProtectedData(d, cutOf(), { ...defaultGiftPrivacy(), others: mode }, { ...NOW_YEAR, lang: 'en' }));
            for (const text of [scoped, gift]) expect(text, mode).toBe('DNA: … and …; …; seen');
        }
    });
});

describe('the choice is remembered (K1.1) and the same for a batch', () => {
    it('gift memory keeps the choice and the families left out', () => {
        const settings: GiftSettings = {
            cut: cutOf({ extended: true, islandsOff: [P('torvald')] }), privacy: defaultGiftPrivacy(), parts: defaultGiftParts(),
            photos: true, fan: defaultGiftFan(), cards: 'detailed',
            letter: { lang: 'en', motif: 'none', salutation: '', message: '', signature: '', date: '' },
        };
        const back = parseGiftMemory(JSON.parse(JSON.stringify({ settings, cutSize: 10, lastAt: '2026-12-01' })), [P('daniel')]);
        expect(back?.settings.cut.extended).toBe(true);
        expect(back?.settings.cut.islandsOff).toEqual([P('torvald')]);
        const plain = parseGiftMemory(JSON.parse(JSON.stringify({ settings: { ...settings, cut: cutOf() }, cutSize: 10, lastAt: '2026-12-01' })), [P('daniel')]);
        expect(plain?.settings.cut).toEqual(cutOf());
    });

    it('a batch row differing in the choice keeps its own; the same choice is common', () => {
        const common: GiftSettings = {
            cut: cutOf({ extended: true }), privacy: defaultGiftPrivacy(), parts: defaultGiftParts(), photos: true,
            fan: defaultGiftFan(), cards: 'detailed', letter: { lang: 'en', motif: 'none', salutation: '', message: '', signature: '', date: '' },
        };
        expect(giftOwnDiff(common, giftMergeOwn(common, undefined, [P('daniel')], ''))).toBeNull();
        const own = giftOwnDiff(common, { ...common, cut: { ...common.cut, extended: false, islandsOff: [P('torvald')] } });
        expect(own?.cut).toEqual({ extended: false, islandsOff: [P('torvald')] });
        const merged = giftMergeOwn(common, own!, [P('daniel')], '');
        expect(merged.cut.extended).toBe(false);
        expect(merged.cut.islandsOff).toEqual([P('torvald')]);
    });
});

describe('the preview (K1.3)', () => {
    it('draws a family outside the tree a generation above the person its hypothesis would join, apart from the tree', () => {
        const d = extendedTree();
        const cut = cutOf({ extended: true });
        const ids = giftCutIds(d, cut);
        const offTree = new Map<PersonId, PersonId>();
        for (const f of giftIslandFamilies(d, cut)) for (const j of f.joinIds) offTree.set(j, f.anchorIds[0]);
        const model = giftPreviewModel({
            data: d, ids, recipients: cut.recipients, branches: giftBranchCandidates(d, cut), stubLabel: () => '+', collapseFrom: 10_000, offTree,
        });
        const at = new Map(model.cards.map(c => [c.id, c]));
        for (const k of ['torvald', 'gudrun', 'halvar', 'sigrun']) expect(at.has(P(k)), k).toBe(true);
        expect(at.get(P('torvald'))!.y).toBeLessThan(at.get(P('johan'))!.y);
        expect(at.get(P('halvar'))!.y).toBe(at.get(P('johan'))!.y);
        expect(at.get(P('sigrun'))!.y).toBeLessThan(at.get(P('erik'))!.y);
    });
});
