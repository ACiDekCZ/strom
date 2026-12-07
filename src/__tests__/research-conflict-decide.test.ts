/**
 * Deciding a research conflict from the app (package R1): what the research
 * says about it (2 _STROM_TAKE Y, 3 _STROM_SIDE user|research, 3 _STROM_RAW
 * M|F|U under a SEX conflict's values; `take: true` in the bridge's JSON),
 * kept where conflicts are kept, when the app offers the choice
 * (canDecideInApp), how (decideMode), the shared request (postDecide — here
 * through a device's gateway; sealed as the app paired here:
 * research-decide-here.test.ts) and the link with a side. Invented data only.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import { sanitizeSyncReply, researchSchemeUrl } from '../research-link.js';
import { researchAutoState, patchResearchAutoState } from '../research-device.js';
import { heldConflicts } from '../research-sync.js';
import {
    canDecideInApp, decideMode, conflictFromEdit, conflictFactDecidable, conflictSides, decideReply, decideRequestBody,
    postDecide, decideTarget, DecideModeEnv, DecideResult, DecideTarget, DECIDE_HERE_FEATURE, DECIDE_PARENTS_FEATURE, DECIDE_PERSON_FEATURE,
} from '../research-decide.js';
import { Person, ResearchConflict, StromData } from '../types.js';

const FIXTURE = readFileSync(new URL('../../e2e/fixtures/research-conflict-decide.ged', import.meta.url), 'utf8');

const HEAD = `0 HEAD
1 SOUR STROM_RESEARCH
2 VERS 1.14.0
1 GEDC
2 VERS 5.5.1
1 CHAR UTF-8
1 _STROM_TREE 2c8e4f61-9a3b-4d7e-8f10-6b5a4c3d2e19
0 @S0001@ SOUR
1 TITL Křestní matrika Lipno
1 REFN S0001
0 @P0001@ INDI
1 NAME Eva /Málková/
1 SEX F
1 REFN P0001
2 TYPE strom-research
`;

/** The conflicts of the one person of a file made of HEAD and `body` (her _STROM_CONFLICT lines). */
function conflictsOf(body: string): ResearchConflict[] {
    const data = convertToStrom(parseGedcom(`${HEAD}${body}0 TRLR\n`)).data;
    return Object.values(data.persons)[0].research?.conflicts ?? [];
}

const byRefn = (data: StromData, refn: string): Person => Object.values(data.persons).find(p => p.refn === refn)!;

function memoryStorage(): Storage {
    const store = new Map<string, string>();
    return {
        get length() { return store.size; },
        clear: () => store.clear(),
        getItem: (k: string) => store.get(k) ?? null,
        key: (i: number) => [...store.keys()][i] ?? null,
        removeItem: (k: string) => { store.delete(k); },
        setItem: (k: string, v: string) => { store.set(k, String(v)); },
    };
}

describe('where a conflict comes from', () => {
    it('an edit in the app (a side is the user\'s, or decidable by a side), else sources that disagree', () => {
        expect(conflictFromEdit({ values: [{ value: '1865', side: 'user' }, { value: '1866', side: 'research' }] })).toBe(true);
        expect(conflictFromEdit({ take: true, values: [{ value: '1865' }, { value: '1866' }] })).toBe(true);
        expect(conflictFromEdit({ values: [{ value: '1865', sourceIds: ['S0001'] }, { value: '1866', sourceIds: ['S0002'] }] })).toBe(false);
    });
});

describe('the research file: what makes a conflict decidable by a side', () => {
    it('reads _STROM_TAKE, each value\'s side and the raw sex of the fixture', () => {
        const data = convertToStrom(parseGedcom(FIXTURE)).data;
        const anna = byRefn(data, 'P0001').research!.conflicts!;
        const tomas = byRefn(data, 'P0002').research!.conflicts!;
        expect(anna.map(c => [c.id, c.take])).toEqual([['X0007', true], ['X0009', true]]);
        expect(anna[0].values.map(v => [v.value, v.side, v.raw])).toEqual([['12. 3. 1851', 'research', undefined], ['1852', 'user', undefined]]);
        expect(anna[0].values[0].sourceIds).toHaveLength(1);
        const sex = tomas.find(c => c.id === 'X0008')!;
        expect(sex.take).toBe(true);
        expect(sex.values.map(v => [v.value, v.side, v.raw])).toEqual([['muž', 'research', 'M'], ['žena', 'user', 'F']]);
        // the couple's conflict, the same at both partners
        expect(tomas.find(c => c.id === 'X0009')).toEqual(anna[1]);
        // one of the sources alone: none of it
        const sources = tomas.find(c => c.id === 'X0010')!;
        expect('take' in sources).toBe(false);
        expect(sources.values.every(v => !('side' in v) && !('raw' in v))).toBe(true);
    });

    it('_STROM_TAKE is only Y (any case, spaces around); anything else, or empty, is no take', () => {
        const one = (take: string) => conflictsOf(`1 _STROM_CONFLICT X0001\n2 TYPE BIRT\n2 STAT open\n${take}2 VAL 1850\n2 VAL 1851\n`)[0];
        expect(one('2 _STROM_TAKE Y\n').take).toBe(true);
        expect(one('2 _STROM_TAKE y \n').take).toBe(true);
        for (const bad of ['2 _STROM_TAKE N\n', '2 _STROM_TAKE YES\n', '2 _STROM_TAKE\n', '2 _STROM_TAKE 1\n', '']) {
            expect('take' in one(bad)).toBe(false);
        }
        // a take under a value is no take of the conflict
        expect('take' in one('2 VAL 1849\n3 _STROM_TAKE Y\n')).toBe(false);
    });

    it('_STROM_SIDE is user or research (any case); an unknown word, an empty one, or one under the decision goes', () => {
        const sides = (a: string, b: string) => conflictsOf(`1 _STROM_CONFLICT X0001\n2 TYPE BIRT\n2 STAT open\n2 _STROM_TAKE Y\n2 VAL 1850\n${a}2 VAL 1851\n${b}`)[0].values.map(v => v.side);
        expect(sides('3 _STROM_SIDE research\n', '3 _STROM_SIDE user\n')).toEqual(['research', 'user']);
        expect(sides('3 _STROM_SIDE Research \n', '3 _STROM_SIDE USER\n')).toEqual(['research', 'user']);
        expect(sides('3 _STROM_SIDE agent\n', '3 _STROM_SIDE\n')).toEqual([undefined, undefined]);
        expect(sides('', '3 _STROM_SIDE both\n')).toEqual([undefined, undefined]);
        // a side said at the conflict (level 2), not under a value: none
        expect(sides('', '2 _STROM_SIDE user\n')).toEqual([undefined, undefined]);
        const decided = conflictsOf('1 _STROM_CONFLICT X0001\n2 TYPE BIRT\n2 STAT decided\n2 VAL 1850\n2 VAL 1851\n2 DECI 1851\n3 _STROM_SIDE user\n3 _STROM_RAW M\n')[0];
        expect(decided.decision).toEqual({ value: '1851' });
        // the CONC of a value still glues on after its side
        expect(conflictsOf('1 _STROM_CONFLICT X0001\n2 TYPE NAME\n2 STAT open\n2 VAL Jan\n3 _STROM_SIDE user\n3 CONC a\n2 VAL Jan\n')[0].values[0])
            .toEqual({ value: 'Jana', side: 'user' });
    });

    it('_STROM_RAW: M, F or U under a SEX conflict\'s values only; anything else goes', () => {
        const raws = (fact: string, a: string, b: string) => conflictsOf(`1 _STROM_CONFLICT X0001\n2 TYPE ${fact}\n2 STAT open\n2 VAL muž\n3 _STROM_RAW ${a}\n2 VAL žena\n3 _STROM_RAW ${b}\n`)[0].values.map(v => v.raw);
        expect(raws('SEX', 'M', 'F')).toEqual(['M', 'F']);
        expect(raws('SEX', 'u', ' f ')).toEqual(['U', 'F']);
        expect(raws('SEX', 'X', 'male')).toEqual([undefined, undefined]);
        expect(raws('sex', 'M', 'U')).toEqual(['M', 'U']);
        // under any other fact: not read
        expect(raws('BIRT', 'M', 'F')).toEqual([undefined, undefined]);
        expect(raws('NAME', 'M', 'F')).toEqual([undefined, undefined]);
    });

    it('an empty VAL with a side is kept (a value deleted on that side); without a side it goes as before', () => {
        const npfx = (user: string, research = '2 VAL MUDr.\n3 SOUR @S0001@\n3 _STROM_SIDE research\n') =>
            conflictsOf(`1 _STROM_CONFLICT X0013\n2 TYPE NPFX\n2 STAT open\n2 _STROM_TAKE Y\n${research}${user}`)[0];
        const deleted = npfx('2 VAL\n3 _STROM_SIDE user\n');
        expect(deleted.values.map(v => [v.value, v.side])).toEqual([['MUDr.', 'research'], ['', 'user']]);
        expect(canDecideInApp(deleted, { refn: 'P0001' })).toBe(true);
        expect(conflictSides(deleted)?.user).toEqual({ value: '', side: 'user' });
        // Trailing spaces after the tag, or the side in capitals: the same.
        expect(npfx('2 VAL \n3 _STROM_SIDE User\n').values[1]).toEqual({ value: '', side: 'user' });
        // The research's side empty (a title the app added), the user's said.
        const added = npfx('2 VAL Ing.\n3 _STROM_SIDE user\n', '2 VAL\n3 _STROM_SIDE research\n');
        expect(added.values).toEqual([{ value: '', side: 'research' }, { value: 'Ing.', side: 'user' }]);
        expect(canDecideInApp(added, { refn: 'P0001' })).toBe(true);
        // Without a side (or an unknown one): ignored as before — one value left, nothing to decide here.
        for (const plain of ['2 VAL\n', '2 VAL\n3 SOUR @S0001@\n', '2 VAL\n3 _STROM_SIDE both\n']) {
            const c = npfx(plain);
            expect(c.values.map(v => v.value)).toEqual(['MUDr.']);
            expect(canDecideInApp(c, { refn: 'P0001' })).toBe(false);
        }
        // Only empty values: no conflict at all.
        expect(conflictsOf('1 _STROM_CONFLICT X0013\n2 TYPE NPFX\n2 STAT open\n2 _STROM_TAKE Y\n2 VAL\n3 _STROM_SIDE research\n2 VAL\n3 _STROM_SIDE user\n')).toEqual([]);
        // The sex keeps its machine value beside an empty side's.
        const sex = conflictsOf('1 _STROM_CONFLICT X0008\n2 TYPE SEX\n2 STAT open\n2 _STROM_TAKE Y\n2 VAL muž\n3 _STROM_SIDE research\n3 _STROM_RAW M\n2 VAL\n3 _STROM_SIDE user\n')[0];
        expect(sex.values).toEqual([{ value: 'muž', side: 'research', raw: 'M' }, { value: '', side: 'user' }]);
        // A GEDCOM export writes none of it, the empty value neither.
        const data = convertToStrom(parseGedcom(`${HEAD}1 _STROM_CONFLICT X0013\n2 TYPE NPFX\n2 STAT open\n2 _STROM_TAKE Y\n2 VAL MUDr.\n3 _STROM_SIDE research\n2 VAL\n3 _STROM_SIDE user\n0 TRLR\n`)).data;
        expect(Object.values(data.persons)[0].research?.conflicts?.[0].values).toHaveLength(2);
        expect(exportToGedcom(data, 'Málkovi').content).not.toMatch(/_STROM_(CONFLICT|TAKE|SIDE|RAW)|\bVAL\b|MUDr/);
    });

    it('the standard GEDCOM writes none of it', () => {
        const data = convertToStrom(parseGedcom(FIXTURE)).data;
        expect(exportToGedcom(data, 'Dvořákovi').content).not.toMatch(/_STROM_TAKE|_STROM_SIDE|_STROM_RAW|_STROM_CONFLICT/);
    });
});

describe('the bridge\'s JSON and what the app keeps', () => {
    beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
    afterEach(() => vi.unstubAllGlobals());

    it('/sync: the conflicts decidable by a side are those with take: true (nothing else counts)', () => {
        const reply = sanitizeSyncReply({
            ok: true, changes: 3,
            conflicts: [
                { id: 'X0007', person: 'P0001', fact: 'BIRT', take: true },
                { id: 'X0009', person: 'P0002', family: 'F0001', fact: 'MARR', take: true },
                { id: 'X0010', person: 'P0002', fact: 'DEAT' },
                { id: 'X0011', person: 'P0002', fact: 'NAME', take: 'yes' },
                { id: 'X0012', fact: 'SEX', take: 1 },
                { id: 'bad', take: true },
                { conflict: 'X0013', take: true },
            ],
        });
        expect(reply.conflictIds).toEqual(['X0007', 'X0009', 'X0010', 'X0011', 'X0012', 'X0013']);
        expect(reply.conflictTakeIds).toEqual(['X0007', 'X0009', 'X0013']);
        expect(sanitizeSyncReply({ ok: true, conflicts: 2 }).conflictTakeIds).toEqual([]);
        expect(sanitizeSyncReply(null).conflictTakeIds).toEqual([]);
    });

    it('held: the conflicts of a version not loaded keep take and the sides through storage', () => {
        const here = convertToStrom(parseGedcom(FIXTURE.split('\n').filter(l => !/_STROM_(TAKE|SIDE|RAW)/.test(l)).join('\n'))).data;
        const there = convertToStrom(parseGedcom(FIXTURE)).data;
        // the same records: ids by REFN (as stabilizeIds would)
        const ids = new Map(Object.values(here.persons).map(p => [p.refn, p.id]));
        const theirs: StromData = { ...there, persons: Object.fromEntries(Object.values(there.persons).map(p => [ids.get(p.refn)!, { ...p, id: ids.get(p.refn)! }])) };
        const held = heldConflicts(here, theirs, 'base', 'head');
        const anna = ids.get('P0001')!;
        // they differ only by what the new lines say: read as the research's list
        expect(held.persons[anna].map(c => c.take)).toEqual([true, true]);
        patchResearchAutoState('t1', { held });
        const back = researchAutoState('t1').held!;
        expect(back).toEqual(held);
        expect(back.persons[ids.get('P0002')!].find(c => c.id === 'X0008')!.values.map(v => [v.side, v.raw])).toEqual([['research', 'M'], ['user', 'F']]);
        // ... and only what the parser itself would read
        expect(canDecideInApp(back.persons[anna][0], { refn: 'P0001' })).toBe(true);
    });

    it('held: an empty value with its side goes through storage as it is, still decidable', () => {
        const body = (user: string) => `${HEAD}1 _STROM_CONFLICT X0013\n2 TYPE NPFX\n2 STAT open\n2 _STROM_TAKE Y\n2 VAL MUDr.\n3 _STROM_SIDE research\n${user}0 TRLR\n`;
        const here = convertToStrom(parseGedcom(body('2 VAL Ing.\n3 _STROM_SIDE user\n'))).data;
        const there = convertToStrom(parseGedcom(body('2 VAL\n3 _STROM_SIDE user\n'))).data;
        const id = Object.keys(here.persons)[0];
        const theirs: StromData = { ...there, persons: { [id]: { ...Object.values(there.persons)[0], id } } as StromData['persons'] };
        const held = heldConflicts(here, theirs, 'base', 'head');
        expect(held.persons[id][0].values).toEqual([{ value: 'MUDr.', side: 'research' }, { value: '', side: 'user' }]);
        patchResearchAutoState('t1', { held });
        const back = researchAutoState('t1').held!;
        expect(back.persons[id][0].values).toEqual([{ value: 'MUDr.', side: 'research' }, { value: '', side: 'user' }]);
        expect(canDecideInApp(back.persons[id][0], { refn: 'P0001' })).toBe(true);
    });

    it('held: a stored take, side or raw sex that is not what the parser reads goes', () => {
        const conflict = {
            id: 'X0007', fact: 'BIRT', status: 'open', take: 'Y',
            values: [{ value: '1851', side: 'Research', raw: 'M' }, { value: '1852', side: 'user' }],
        };
        const sex = {
            id: 'X0008', fact: 'SEX', status: 'open', take: true,
            values: [{ value: 'muž', side: 'research', raw: 'M' }, { value: 'žena', side: 'user', raw: 'female' }],
        };
        localStorage.setItem('strom-research-auto:t1', JSON.stringify({ held: { base: 'a', head: 'b', persons: { p1: [conflict, sex] }, takeovers: [] } }));
        const [first, second] = researchAutoState('t1').held!.persons.p1;
        expect(first).toEqual({ id: 'X0007', fact: 'BIRT', status: 'open', values: [{ value: '1851' }, { value: '1852', side: 'user' }] });
        expect(second).toEqual({ ...sex, values: [{ value: 'muž', side: 'research', raw: 'M' }, { value: 'žena', side: 'user' }] });
        expect(canDecideInApp(first, { refn: 'P0001' })).toBe(false);
        expect(canDecideInApp(second, { refn: 'P0001' })).toBe(true);
    });
});

describe('canDecideInApp: when the app offers to keep or take a value', () => {
    const base: ResearchConflict = {
        id: 'X0007', fact: 'BIRT', title: 'Rok narození', status: 'open', take: true,
        values: [{ value: '12. 3. 1851', sourceIds: ['s1'], side: 'research' }, { value: '1852', side: 'user' }],
    };
    const person = { refn: 'P0001' };
    const withFact = (fact: string): ResearchConflict => ({ ...base, fact });

    it('an open conflict made by an edit, both sides said, a fact of phase 1, a person of the research: yes', () => {
        expect(canDecideInApp(base, person)).toBe(true);
        // the order of the values is no contract
        expect(canDecideInApp({ ...base, values: [...base.values].reverse() }, person)).toBe(true);
    });

    it('without the research\'s take (a conflict of the sources, fact.detail, fact.part, an agent\'s): no', () => {
        const { take: _take, ...noTake } = base;
        expect(canDecideInApp(noTake, person)).toBe(false);
        expect(canDecideInApp({ ...base, take: false as unknown as true }, person)).toBe(false);
    });

    it('decided already: no', () => {
        expect(canDecideInApp({ ...base, status: 'decided' }, person)).toBe(false);
    });

    it('one side empty (a value deleted there): yes; both empty: no', () => {
        const c = (user: string, research: string): ResearchConflict => ({
            id: 'X0013', fact: 'NPFX', status: 'open', take: true, values: [{ value: research, side: 'research' }, { value: user, side: 'user' }],
        });
        expect(canDecideInApp(c('', 'MUDr.'), { refn: 'P0001' })).toBe(true);
        expect(canDecideInApp(c('Ing.', ''), { refn: 'P0001' })).toBe(true);
        expect(canDecideInApp(c('', ''), { refn: 'P0001' })).toBe(false);
        expect(canDecideInApp(c(' ', ''), { refn: 'P0001' })).toBe(false);
    });

    it('a side missing, the same side twice, one value, three values: no', () => {
        expect(canDecideInApp({ ...base, values: [{ value: '1851', side: 'research' }, { value: '1852' }] }, person)).toBe(false);
        expect(canDecideInApp({ ...base, values: [{ value: '1851' }, { value: '1852' }] }, person)).toBe(false);
        expect(canDecideInApp({ ...base, values: [{ value: '1851', side: 'user' }, { value: '1852', side: 'user' }] }, person)).toBe(false);
        expect(canDecideInApp({ ...base, values: [{ value: '1851', side: 'research' }] }, person)).toBe(false);
        expect(canDecideInApp({ ...base, values: [...base.values, { value: '1853', side: 'research' }] }, person)).toBe(false);
    });

    it('the facts of phase 1: an event\'s value (a person\'s or a couple\'s), the name, its titles, the sex', () => {
        for (const fact of ['BIRT', 'DEAT', 'CHR', 'BAPM', 'BURI', 'OCCU', 'RESI', 'MARR', 'DIV', 'NAME', 'NPFX', 'NSFX', 'SEX', 'birt', ' MARR ']) {
            expect(canDecideInApp(withFact(fact), person), fact).toBe(true);
        }
    });

    it('without their features never the parents (FAMC) nor a person removed (PERSON); never FAMS, EVEN (also "not known which"), nor anything else', () => {
        for (const fact of ['FAMC', 'PERSON', 'FAMS', 'HUSB', 'WIFE', 'EVEN', 'NOTE', 'SOUR', 'fact.detail', 'fact.part', '']) {
            expect(canDecideInApp(withFact(fact), person), fact).toBe(false);
            expect(conflictFactDecidable(fact)).toBe(false);
        }
    });

    it('a person who is not the research\'s (no number, another kind of number), or none: no', () => {
        expect(canDecideInApp(base, {})).toBe(false);
        expect(canDecideInApp(base, { refn: '' })).toBe(false);
        expect(canDecideInApp(base, { refn: '12345' })).toBe(false);
        expect(canDecideInApp(base, { refn: 'S0001' })).toBe(false);
        expect(canDecideInApp(base, null)).toBe(false);
        expect(canDecideInApp(base, undefined)).toBe(false);
        expect(canDecideInApp(null, person)).toBe(false);
    });

    it('a conflict without the research\'s id: no', () => {
        expect(canDecideInApp({ ...base, id: 'C0010' }, person)).toBe(false);
    });

    it('the fixture: Anna\'s birth, the couple\'s marriage (at both partners) and Tomáš\'s sex yes; the sources\' death no', () => {
        const data = convertToStrom(parseGedcom(FIXTURE)).data;
        const anna = byRefn(data, 'P0001');
        const tomas = byRefn(data, 'P0002');
        expect(anna.research!.conflicts!.map(c => canDecideInApp(c, anna))).toEqual([true, true]);
        expect(tomas.research!.conflicts!.map(c => [c.id, canDecideInApp(c, tomas)])).toEqual([['X0008', true], ['X0009', true], ['X0010', false]]);
    });

    it('the sides of a decidable conflict, by whose they are', () => {
        expect(conflictSides(base)).toEqual({ user: base.values[1], research: base.values[0] });
        expect(conflictSides({ ...base, values: [{ value: '1851' }, { value: '1852', side: 'user' }] })).toBeNull();
    });
});

describe('decideMode: sealed here, pair first, a device, a link, or not on this device', () => {
    const env = (over: Partial<DecideModeEnv>): DecideModeEnv => ({
        features: null, paired: false, device: false, deviceAllows: false, linkAvailable: false, ...over,
    });
    const HERE = ['sync.since', DECIDE_HERE_FEATURE];

    it('the bridge pairs the app here (decide.here): paired — here, else pair (links or not)', () => {
        for (const linkAvailable of [true, false]) {
            expect(decideMode(env({ features: HERE, paired: true, linkAvailable }))).toBe('here');
            expect(decideMode(env({ features: HERE, paired: false, linkAvailable }))).toBe('pair');
        }
    });

    it('an older research (no decide.here) or none answering: the link where it is taken, else none — a pairing kept changes nothing', () => {
        for (const paired of [true, false]) {
            for (const features of [['sync.since', 'hypothesis.links', 'conflict.decide'], [], null, undefined]) {
                expect(decideMode(env({ features, paired, linkAvailable: true }))).toBe('link');
                expect(decideMode(env({ features, paired, linkAvailable: false }))).toBe('none');
            }
        }
    });

    it('a device of the home network: its gateway when announced, else none — never a link, never a pairing here', () => {
        for (const features of [HERE, null]) {
            for (const paired of [true, false]) {
                for (const linkAvailable of [true, false]) {
                    expect(decideMode(env({ device: true, deviceAllows: true, features, paired, linkAvailable }))).toBe('device');
                    expect(decideMode(env({ device: true, deviceAllows: false, features, paired, linkAvailable }))).toBe('none');
                }
            }
        }
    });

    it('the target: here and device only; pair, link and none decide nothing in the app', () => {
        expect(decideTarget('here', 'http://b/t', 'R1')).toEqual({ mode: 'here', base: 'http://b/t', researchId: 'R1' });
        expect(decideTarget('here', 'http://b/t', '')).toBeNull();
        expect(decideTarget('device', 'http://g/t', null)).toEqual({ mode: 'device', base: 'http://g/t' });
        expect(decideTarget('device', 'http://g/t', null, ['conflict.decide', 'decide.bulk'])).toEqual({ mode: 'device', base: 'http://g/t', bulk: true });
        for (const mode of ['pair', 'link', 'none'] as const) expect(decideTarget(mode, 'http://b/t', 'R1')).toBeNull();
        expect(decideTarget('here', null, 'R1')).toBeNull();
    });

    it('the facts by the features: FAMC with decide.parents, PERSON with decide.person; FAMS, HUSB, WIFE never', () => {
        const all = [DECIDE_PARENTS_FEATURE, DECIDE_PERSON_FEATURE, DECIDE_HERE_FEATURE];
        expect(conflictFactDecidable('FAMC', [DECIDE_PARENTS_FEATURE])).toBe(true);
        expect(conflictFactDecidable('famc ', [DECIDE_PARENTS_FEATURE])).toBe(true);
        expect(conflictFactDecidable('FAMC', [DECIDE_PERSON_FEATURE])).toBe(false);
        expect(conflictFactDecidable('PERSON', [DECIDE_PERSON_FEATURE])).toBe(true);
        expect(conflictFactDecidable('PERSON', [DECIDE_PARENTS_FEATURE])).toBe(false);
        expect(conflictFactDecidable('FAMC', null)).toBe(false);
        for (const fact of ['FAMS', 'HUSB', 'WIFE', 'EVEN']) expect(conflictFactDecidable(fact, all), fact).toBe(false);
        expect(conflictFactDecidable('BIRT', [])).toBe(true);
    });
});

describe('the link into the research with a side', () => {
    const tree = '2c8e4f61-9a3b-4d7e-8f10-6b5a4c3d2e19';

    it('do=decide&take=user|research; without a side as before', () => {
        expect(researchSchemeUrl('conflict', { tree, conflict: 'X0007', conflictDo: 'decide', take: 'user' }))
            .toBe(`strom-research://conflict?tree=${tree}&id=X0007&do=decide&take=user`);
        expect(researchSchemeUrl('conflict', { tree, conflict: 'X0007', take: 'research' }))
            .toBe(`strom-research://conflict?tree=${tree}&id=X0007&do=decide&take=research`);
        expect(researchSchemeUrl('conflict', { tree, conflict: 'X0007', conflictDo: 'decide' }))
            .toBe(`strom-research://conflict?tree=${tree}&id=X0007&do=decide`);
        expect(researchSchemeUrl('conflict', { tree, conflict: 'X0007', conflictDo: 'agent' }))
            .toBe(`strom-research://conflict?tree=${tree}&id=X0007&do=agent`);
        expect(researchSchemeUrl('conflict', { tree, conflict: 'X0007', conflictDo: 'decide', take: 'user' }, 'strom-research-beta'))
            .toBe(`strom-research-beta://conflict?tree=${tree}&id=X0007&do=decide&take=user`);
    });

    it('a side for the agent, or an unknown side: no link', () => {
        expect(researchSchemeUrl('conflict', { tree, conflict: 'X0007', conflictDo: 'agent', take: 'user' })).toBeNull();
        expect(researchSchemeUrl('conflict', { tree, conflict: 'X0007', take: 'both' as never })).toBeNull();
        expect(researchSchemeUrl('conflict', { tree, conflict: 'X0007', take: 'user&x=1' as never })).toBeNull();
    });
});

describe('postDecide through a device\'s gateway: the request and its answers', () => {
    const BASE = 'http://127.0.0.1:47321/tok123';
    const DEV: DecideTarget = { mode: 'device', base: BASE };
    let calls: { url: string; init: RequestInit }[] = [];
    const answer = (status: number, body: unknown) => {
        calls = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
            calls.push({ url, init });
            return new Response(body === undefined ? 'not json' : JSON.stringify(body), { status });
        }));
    };
    afterEach(() => vi.unstubAllGlobals());

    it('sends {"take":…} to <base>/device/conflict/<X…>, a simple request without cookies, with the app\'s version', async () => {
        answer(200, { decided: 'X0007', take: 'user', head: 'a'.repeat(40), written: 'E0102 BIRT 1852', person: 'P0012', parent: '' });
        const r = await postDecide(DEV, 'conflict', 'X0007', { take: 'user' });
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toMatch(/^http:\/\/127\.0\.0\.1:47321\/tok123\/device\/conflict\/X0007\?app=/);
        expect(calls[0].init).toMatchObject({ method: 'POST', mode: 'cors', credentials: 'omit', cache: 'no-store' });
        expect((calls[0].init.headers as Record<string, string>)['Content-Type']).toMatch(/^text\/plain/);
        expect(JSON.parse(calls[0].init.body as string)).toEqual({ take: 'user' });
        expect(r).toEqual({ ok: true, decided: 'X0007', take: 'user', head: 'a'.repeat(40), written: 'E0102 BIRT 1852', person: 'P0012', parent: '' });
    });

    it('a device of the home network (spec 094 §2.7): <base>/device/conflict/<X> with {take, reasoning}; 409 conflict.gone reads as decided elsewhere', async () => {
        answer(200, { decided: 'X0007', take: 'research', head: 'a'.repeat(40) });
        const r = await postDecide(DEV, 'conflict', 'X0007', { take: 'research', reasoning: 'Matrika' });
        expect(calls[0].url).toMatch(/^http:\/\/127\.0\.0\.1:47321\/tok123\/device\/conflict\/X0007\?app=/);
        expect(JSON.parse(calls[0].init.body as string)).toEqual({ take: 'research', reasoning: 'Matrika' });
        expect(r).toMatchObject({ ok: true, decided: 'X0007', take: 'research' });
        answer(409, { code: 'conflict.gone' });
        expect(await postDecide(DEV, 'conflict', 'X0007', { take: 'user' }))
            .toMatchObject({ ok: false, code: 'conflict.decided', status: 409 });
        answer(200, { decided: 'H0031', variant: 'B', head: 'a'.repeat(40) });
        await postDecide(DEV, 'hypothesis', 'H0031', { variant: 'B' });
        expect(calls[0].url).toMatch(/\/tok123\/device\/hypothesis\/H0031\?app=/);
        expect(JSON.parse(calls[0].init.body as string)).toEqual({ variant: 'B' });
    });

    it('200 of a couple\'s conflict: the family', async () => {
        answer(200, { decided: 'X0009', take: 'research', head: 'b'.repeat(40), written: 'F0003 MARR', family: 'F0003' });
        const r = await postDecide(DEV, 'conflict', 'X0009', { take: 'research' });
        expect(r).toEqual({ ok: true, decided: 'X0009', take: 'research', head: 'b'.repeat(40), parent: '', written: 'F0003 MARR', family: 'F0003' });
    });

    it('200 with both, with nothing but the id, with garbage beside it', async () => {
        answer(200, { decided: 'X0009', take: 'user', head: 'c'.repeat(40), written: '', person: 'P0002', family: 'F0001' });
        expect(await postDecide(DEV, 'conflict', 'X0009', { take: 'user' }))
            .toMatchObject({ ok: true, person: 'P0002', family: 'F0001' });
        answer(200, {});
        expect(await postDecide(DEV, 'conflict', 'X0009', { take: 'user' }))
            .toEqual({ ok: true, decided: 'X0009', head: '', parent: '', written: '' });
        answer(200, { decided: 'X0009', take: 'both', head: 'not a head', person: 'Jan', family: 'X1' });
        expect(await postDecide(DEV, 'conflict', 'X0009', { take: 'user' }))
            .toEqual({ ok: true, decided: 'X0009', head: '', parent: '', written: '' });
    });

    it('200 naming another conflict, or no JSON: unknown, never taken for decided', async () => {
        answer(200, { decided: 'X0010', take: 'user' });
        expect(await postDecide(DEV, 'conflict', 'X0009', { take: 'user' })).toMatchObject({ ok: false, code: 'unknown', status: 200 });
        answer(200, undefined);
        expect(await postDecide(DEV, 'conflict', 'X0009', { take: 'user' })).toMatchObject({ ok: false, code: 'unknown', status: 200 });
    });

    it('404 conflict.none', async () => {
        answer(404, { error: 'žádný rozpor X0007', code: 'conflict.none', text: 'no conflict X0007' });
        expect(await postDecide(DEV, 'conflict', 'X0007', { take: 'user' }))
            .toEqual({ ok: false, code: 'conflict.none', status: 404, reason: 'no conflict X0007' });
    });

    it('404 without the code (an older bridge without the route): unknown, not "gone"', async () => {
        answer(404, { error: 'not found' });
        expect(await postDecide(DEV, 'conflict', 'X0007', { take: 'user' })).toMatchObject({ ok: false, code: 'unknown', status: 404 });
        answer(404, undefined);
        expect(await postDecide(DEV, 'conflict', 'X0007', { take: 'user' })).toMatchObject({ ok: false, code: 'unknown', status: 404 });
    });

    it('409 conflict.decided with the decision made elsewhere', async () => {
        answer(409, { error: 'už rozhodnuto', code: 'conflict.decided', text: 'decided already', resolution: '12. 3. 1851 (S0001)', take: 'research' });
        expect(await postDecide(DEV, 'conflict', 'X0007', { take: 'user' }))
            .toEqual({ ok: false, code: 'conflict.decided', status: 409, resolution: '12. 3. 1851 (S0001)', take: 'research', reason: 'decided already' });
        // the resolution among the params, no side said
        answer(409, { code: 'conflict.decided', params: { resolution: '1852' } });
        expect(await postDecide(DEV, 'conflict', 'X0007', { take: 'user' }))
            .toEqual({ ok: false, code: 'conflict.decided', status: 409, resolution: '1852', reason: '' });
    });

    it('422 conflict.no-edit', async () => {
        answer(422, { code: 'conflict.no-edit', text: 'not made by an edit' });
        expect(await postDecide(DEV, 'conflict', 'X0007', { take: 'user' }))
            .toEqual({ ok: false, code: 'conflict.no-edit', status: 422, reason: 'not made by an edit' });
        answer(422, { code: 'something.else' });
        expect(await postDecide(DEV, 'conflict', 'X0007', { take: 'user' })).toMatchObject({ code: 'unknown', status: 422 });
    });

    it('409 busy (a send being written), and the research busy (503): busy', async () => {
        answer(409, { code: 'busy', text: 'a send is being written' });
        expect(await postDecide(DEV, 'conflict', 'X0007', { take: 'user' }))
            .toEqual({ ok: false, code: 'busy', status: 409, reason: 'a send is being written' });
        answer(503, { code: 'research.busy', retry: 30 });
        expect(await postDecide(DEV, 'conflict', 'X0007', { take: 'user' })).toMatchObject({ ok: false, code: 'busy', status: 503 });
    });

    it('423 locked', async () => {
        answer(423, { code: 'locked', text: 'held by another session' });
        expect(await postDecide(DEV, 'conflict', 'X0007', { take: 'research' }))
            .toEqual({ ok: false, code: 'locked', status: 423, reason: 'held by another session' });
    });

    it('any other answer: unknown', async () => {
        answer(500, { error: 'boom' });
        expect(await postDecide(DEV, 'conflict', 'X0007', { take: 'user' }))
            .toEqual({ ok: false, code: 'unknown', status: 500, reason: 'boom' });
    });

    it('no answer (not running, refused, not in time): network, never a throw', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
        expect(await postDecide(DEV, 'conflict', 'X0007', { take: 'user' }))
            .toEqual({ ok: false, code: 'network', status: 0, reason: '' });
        vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        })));
        expect(await postDecide(DEV, 'conflict', 'X0007', { take: 'user' }, { timeoutMs: 20 }))
            .toEqual({ ok: false, code: 'network', status: 0, reason: '' });
    });

    it('a second ask for the same conflict while the first runs: one request, the same answer', async () => {
        let release: (r: Response) => void = () => {};
        const fetchMock = vi.fn(() => new Promise<Response>(resolve => { release = resolve; }));
        vi.stubGlobal('fetch', fetchMock);
        const first = postDecide(DEV, 'conflict', 'X0007', { take: 'user' });
        const second = postDecide(DEV, 'conflict', 'X0007', { take: 'user' });
        expect(second).toBe(first);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        release(new Response(JSON.stringify({ decided: 'X0007', take: 'user' }), { status: 200 }));
        const [a, b] = await Promise.all([first, second]);
        expect(a).toEqual(b);
        // done: a new ask goes again
        answer(409, { code: 'conflict.decided', resolution: '1852' });
        await postDecide(DEV, 'conflict', 'X0007', { take: 'user' });
        expect(calls).toHaveLength(1);
    });

    it('a reason goes trimmed and cut to 200 characters; an empty one not at all', async () => {
        answer(200, { decided: 'X0007', take: 'user' });
        await postDecide(DEV, 'conflict', 'X0007', { take: 'user', reasoning: `  ${'x'.repeat(250)}  ` });
        expect(JSON.parse(calls[0].init.body as string)).toEqual({ take: 'user', reasoning: 'x'.repeat(200) });
        answer(200, { decided: 'X0007', take: 'user' });
        await postDecide(DEV, 'conflict', 'X0007', { take: 'user', reasoning: '   ' });
        expect(JSON.parse(calls[0].init.body as string)).toEqual({ take: 'user' });
    });

    it('an id or a body the research does not take: nothing sent, invalid', async () => {
        answer(200, {});
        const bad: DecideResult[] = [
            await postDecide(DEV, 'conflict', 'H0001', { take: 'user' }),
            await postDecide(DEV, 'conflict', 'X0007/../sync', { take: 'user' }),
            await postDecide(DEV, 'conflict', ' X0007', { take: 'user' }),
            await postDecide(DEV, 'conflict', 'X0007', { take: 'both' as never }),
            await postDecide(DEV, 'conflict', 'X0007', { take: 'user', confirm: 'stays' as never }),
            await postDecide(DEV, 'hypothesis', 'H0022', { variant: 'b' }),
        ];
        for (const r of bad) expect(r).toEqual({ ok: false, code: 'invalid', status: 0, reason: '' });
        expect(calls).toHaveLength(0);
    });

    it('a hypothesis: {"variant":…} to <base>/device/hypothesis/<H…>, its own codes', async () => {
        answer(200, { decided: 'H0022', variant: 'B', head: 'd'.repeat(40), written: 'P0010 FAMC F0042' });
        expect(await postDecide(DEV, 'hypothesis', 'H0022', { variant: 'B' }))
            .toEqual({ ok: true, decided: 'H0022', variant: 'B', head: 'd'.repeat(40), parent: '', written: 'P0010 FAMC F0042' });
        expect(calls[0].url).toMatch(/\/tok123\/device\/hypothesis\/H0022\?app=/);
        expect(JSON.parse(calls[0].init.body as string)).toEqual({ variant: 'B' });
        answer(409, { code: 'hypothesis.decided', resolution: 'A', variant: 'A' });
        expect(await postDecide(DEV, 'hypothesis', 'H0022', { variant: 'B' }))
            .toEqual({ ok: false, code: 'hypothesis.decided', status: 409, variant: 'A', reason: '' });
        answer(404, { code: 'hypothesis.none' });
        expect(await postDecide(DEV, 'hypothesis', 'H0022', { variant: 'B' })).toMatchObject({ code: 'hypothesis.none' });
        // a conflict's code is no hypothesis's
        answer(404, { code: 'conflict.none' });
        expect(await postDecide(DEV, 'hypothesis', 'H0022', { variant: 'B' })).toMatchObject({ code: 'unknown' });
    });
});

describe('decideReply / decideRequestBody directly', () => {
    it('a non-object body is no answer of the research', () => {
        expect(decideReply('conflict', 'X0007', 200, ['X0007'])).toMatchObject({ ok: false, code: 'unknown' });
        expect(decideReply('conflict', 'X0007', 423, null)).toEqual({ ok: false, code: 'locked', status: 423, reason: '' });
    });

    it('the body of a conflict carries no variant, of a hypothesis no side', () => {
        expect(decideRequestBody('conflict', { take: 'user', variant: 'B' } as never)).toEqual({ take: 'user' });
        expect(decideRequestBody('hypothesis', { variant: 'B', take: 'user' } as never)).toEqual({ variant: 'B' });
    });
});
