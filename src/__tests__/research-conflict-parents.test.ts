/**
 * A conflict of a child's parents (FAMC) and of a person removed on one side
 * (PERSON) decided by side from the app (spec 174 U4): what the research's
 * file says of each side (3 _STROM_FAM, 3 _STROM_PARENT, 2 _STROM_CHILD,
 * 3 _STROM_EFFECT, 3 _STROM_SENT), when the app offers the choice with the
 * research's features, a waiting conflict of /status (`kind: conflict`), and
 * the words: "A + B" (an unknown parent, a protected living person, a new
 * pair), where the child moves by a choice, and which side keeps or removes a
 * person. Invented data only.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { sanitizeWaiting, waitingConflictFields } from '../research-link.js';
import { waitingSection } from '../research-waiting.js';
import { canDecideInApp, DECIDE_PARENTS_FEATURE, DECIDE_PERSON_FEATURE } from '../research-decide.js';
import { conflictParentsText, conflictMoveText, personConflictTake, personConflictSides } from '../research-conflict-parents.js';
import { setLanguage } from '../strings.js';
import { Person, ResearchConflict, ResearchConflictValue, StromData } from '../types.js';

const HEAD = `0 HEAD
1 SOUR STROM_RESEARCH
2 VERS 1.42.0
1 GEDC
2 VERS 5.5.1
1 CHAR UTF-8
1 _STROM_TREE 6d1f0a2e-3b4c-4d5e-8f60-7a8b9c0d1e2f
`;

const person = (id: string, name: string, sex: 'M' | 'F', fams: string[] = [], famc: string[] = [], extra = ''): string =>
    `0 @${id}@ INDI\n1 NAME ${name}\n1 SEX ${sex}\n1 REFN ${id}\n2 TYPE strom-research\n`
    + fams.map(f => `1 FAMS @${f}@\n`).join('') + famc.map(f => `1 FAMC @${f}@\n`).join('') + extra;

/** Karel's parents: the app's Hynek + Bohdana (F0002), the research's Radoslav + Věnceslava (F0001). */
const KAREL_FAMC = `1 _STROM_CONFLICT X0011
2 TYPE FAMC
2 TITL Rodiče Karla
2 STAT open
2 _STROM_TAKE Y
2 _STROM_CHILD @P0005@
2 VAL Hynek Mlhoň + Bohdana Mlhoňová
3 _STROM_SIDE user
3 _STROM_FAM @F0002@
3 _STROM_PARENT @P0003@
3 _STROM_PARENT @P0004@
2 VAL Radoslav Prskavec + Věnceslava Prskavcová
3 _STROM_SIDE research
3 _STROM_FAM @F0001@
3 _STROM_PARENT @P0001@
3 _STROM_PARENT @P0002@
`;

/** Ivana's parents: the app's only her mother Bohdana, a pair the research has no family of; one parent not in the file. */
const IVANA_FAMC = `1 _STROM_CONFLICT X0012
2 TYPE FAMC
2 TITL Rodiče Ivany
2 STAT open
2 _STROM_TAKE Y
2 _STROM_CHILD @P0006@
2 VAL Bohdana Mlhoňová
3 _STROM_SIDE user
3 _STROM_PARENT @P0004@
3 _STROM_PARENT @P0099@
3 _STROM_PARENT P0004
2 VAL Radoslav Prskavec + Věnceslava Prskavcová
3 _STROM_SIDE research
3 _STROM_FAM @F0001@
3 _STROM_FAM @F0002@
3 _STROM_PARENT @P0001@
3 _STROM_PARENT @P0002@
3 _STROM_PARENT @P0001@
`;

/** Kryštof removed by an earlier send of the app (I0042); the research keeps him. */
const KRYSTOF_PERSON = `1 _STROM_CONFLICT X0013
2 TYPE PERSON
2 TITL Kryštof Vrbozel
2 STAT open
2 _STROM_TAKE Y
2 VAL odebrán posláním I0042
3 _STROM_SIDE user
3 _STROM_EFFECT REMOVE
3 _STROM_SENT I0042
2 VAL ve výzkumu zůstává
3 _STROM_SIDE research
3 _STROM_EFFECT keep
3 _STROM_SENT I0043
`;

/** The new tags where they mean nothing: under a birth's conflict, an unknown effect, no side. */
const KRYSTOF_BIRT = `1 _STROM_CONFLICT X0014
2 TYPE BIRT
2 TITL Rok narození Kryštofa
2 STAT open
2 _STROM_TAKE Y
2 _STROM_CHILD @P0007@
2 VAL 1901
3 _STROM_SIDE user
3 _STROM_FAM @F0001@
3 _STROM_PARENT @P0001@
3 _STROM_EFFECT remove
3 _STROM_SENT I0042
2 VAL 1902
3 _STROM_SIDE research
1 _STROM_CONFLICT X0015
2 TYPE PERSON
2 TITL Kryštof
2 STAT open
2 _STROM_TAKE Y
2 VAL a
3 _STROM_SIDE user
3 _STROM_EFFECT vanish
2 VAL b
3 _STROM_EFFECT keep
`;

const FILE = HEAD
    + person('P0001', 'Radoslav /Prskavec/', 'M', ['F0001'])
    + person('P0002', 'Věnceslava /Prskavcová/', 'F', ['F0001'])
    + person('P0003', 'Hynek /Mlhoň/', 'M', ['F0002'])
    + person('P0004', 'Bohdana /Mlhoňová/', 'F', ['F0002'])
    + person('P0005', 'Karel /Mlhoň/', 'M', [], ['F0002'], KAREL_FAMC)
    + person('P0006', 'Ivana /Prskavcová/', 'F', [], ['F0001'], IVANA_FAMC)
    + person('P0007', 'Kryštof /Vrbozel/', 'M', [], [], KRYSTOF_PERSON + KRYSTOF_BIRT)
    + `0 @F0001@ FAM\n1 HUSB @P0001@\n1 WIFE @P0002@\n1 CHIL @P0006@\n`
    + `0 @F0002@ FAM\n1 HUSB @P0003@\n1 WIFE @P0004@\n1 CHIL @P0005@\n`
    + '0 TRLR\n';

let data: StromData;
const byRefn = (refn: string): Person => Object.values(data.persons).find(p => p.refn === refn)!;
const conflict = (refn: string, id: string): ResearchConflict => byRefn(refn).research!.conflicts!.find(c => c.id === id)!;
const side = (c: ResearchConflict, s: 'user' | 'research'): ResearchConflictValue => c.values.find(v => v.side === s)!;

beforeAll(() => {
    setLanguage('en');
    data = convertToStrom(parseGedcom(FILE)).data;
});
afterAll(() => setLanguage('en'));

describe('the research file: a child\'s parents and a person removed on one side', () => {
    it('FAMC: the child, each side\'s family and parents by their research numbers', () => {
        const c = conflict('P0005', 'X0011');
        expect(c).toMatchObject({ fact: 'FAMC', take: true, child: 'P0005', status: 'open' });
        expect(side(c, 'user')).toMatchObject({ value: 'Hynek Mlhoň + Bohdana Mlhoňová', parents: { family: 'F0002', persons: ['P0003', 'P0004'] } });
        expect(side(c, 'research')).toMatchObject({ parents: { family: 'F0001', persons: ['P0001', 'P0002'] } });
    });

    it('FAMC: no family (a new pair), a parent not in the file or not a pointer not named, a parent twice once, the first family', () => {
        const c = conflict('P0006', 'X0012');
        expect(side(c, 'user').parents).toEqual({ persons: ['P0004'] });
        expect(side(c, 'research').parents).toEqual({ family: 'F0001', persons: ['P0001', 'P0002'] });
    });

    it('PERSON: what each side does (any case), the send only on the removing side', () => {
        const c = conflict('P0007', 'X0013');
        expect(c.fact).toBe('PERSON');
        expect(c.child).toBeUndefined();
        expect(side(c, 'user')).toMatchObject({ effect: 'remove', sent: 'I0042' });
        expect(side(c, 'research')).toMatchObject({ effect: 'keep' });
        expect(side(c, 'research').sent).toBeUndefined();
    });

    it('the tags where they mean nothing go: under another fact, an unknown effect, a value without a side', () => {
        const birt = conflict('P0007', 'X0014');
        expect(birt.child).toBeUndefined();
        for (const v of birt.values) {
            expect(v.parents).toBeUndefined();
            expect(v.effect).toBeUndefined();
            expect(v.sent).toBeUndefined();
        }
        const odd = conflict('P0007', 'X0015');
        expect(odd.values.map(v => v.effect)).toEqual([undefined, undefined]);
    });

    it('an older research\'s FAMC conflict (no new tags): no parents told, not decidable', () => {
        const older = convertToStrom(parseGedcom(FILE.replace(/^3 _STROM_(FAM|PARENT) .*\n/gm, '').replace(/^2 _STROM_CHILD .*\n/gm, ''))).data;
        const p = Object.values(older.persons).find(x => x.refn === 'P0005')!;
        const c = p.research!.conflicts!.find(x => x.id === 'X0011')!;
        expect(c.child).toBeUndefined();
        expect(c.values.every(v => v.parents === undefined)).toBe(true);
        expect(canDecideInApp(c, p, [DECIDE_PARENTS_FEATURE])).toBe(false);
    });
});

describe('canDecideInApp: a child\'s parents and a person removed, only with their features', () => {
    it('FAMC with decide.parents and both sides\' parents told: yes; without the feature: no', () => {
        const c = conflict('P0005', 'X0011');
        expect(canDecideInApp(c, byRefn('P0005'), [DECIDE_PARENTS_FEATURE])).toBe(true);
        expect(canDecideInApp(c, byRefn('P0005'), [DECIDE_PERSON_FEATURE])).toBe(false);
        expect(canDecideInApp(c, byRefn('P0005'))).toBe(false);
        // one side's parents not told
        const half: ResearchConflict = { ...c, values: [side(c, 'user'), { ...side(c, 'research'), parents: undefined }] };
        expect(canDecideInApp(half, byRefn('P0005'), [DECIDE_PARENTS_FEATURE])).toBe(false);
        // a new pair (no family) with a parent: told
        expect(canDecideInApp(conflict('P0006', 'X0012'), byRefn('P0006'), [DECIDE_PARENTS_FEATURE])).toBe(true);
    });

    it('PERSON with decide.person and one side keeping, the other removing: yes; else no', () => {
        const c = conflict('P0007', 'X0013');
        expect(canDecideInApp(c, byRefn('P0007'), [DECIDE_PERSON_FEATURE])).toBe(true);
        expect(canDecideInApp(c, byRefn('P0007'), [DECIDE_PARENTS_FEATURE])).toBe(false);
        const same: ResearchConflict = { ...c, values: c.values.map(v => ({ ...v, effect: 'keep' as const })) };
        expect(canDecideInApp(same, byRefn('P0007'), [DECIDE_PERSON_FEATURE])).toBe(false);
        const untold: ResearchConflict = { ...c, values: c.values.map(v => ({ ...v, effect: undefined })) };
        expect(canDecideInApp(untold, byRefn('P0007'), [DECIDE_PERSON_FEATURE])).toBe(false);
    });
});

describe('a waiting conflict of /status (kind: conflict)', () => {
    it('waitingConflictFields: a fact the app knows, decidable by side; PERSON only with both sides\' effects, different', () => {
        expect(waitingConflictFields({ take: true, fact: 'value' })).toEqual({ conflict: { take: true, fact: 'value' } });
        expect(waitingConflictFields({ take: true, fact: 'FAMC' })).toEqual({ conflict: { take: true, fact: 'FAMC' } });
        // sides only for a person removed
        expect(waitingConflictFields({ take: true, fact: 'NAME', sides: { user: 'keep', research: 'remove' } })).toEqual({ conflict: { take: true, fact: 'NAME' } });
        expect(waitingConflictFields({ take: true, fact: 'PERSON', sides: { user: 'remove', research: 'keep' } }))
            .toEqual({ conflict: { take: true, fact: 'PERSON', sides: { user: 'remove', research: 'keep' } } });
        for (const sides of [undefined, {}, { user: 'keep', research: 'keep' }, { user: 'remove', research: 'gone' }, 'keep']) {
            expect(waitingConflictFields({ take: true, fact: 'PERSON', sides }), JSON.stringify(sides)).toEqual({});
        }
        for (const r of [{ take: false, fact: 'value' }, { take: 'yes', fact: 'value' }, { fact: 'value' }, { take: true, fact: 'FAMS' },
            { take: true, fact: 'famc' }, { take: true, fact: 7 }, { take: true }]) {
            expect(waitingConflictFields(r as Record<string, unknown>), JSON.stringify(r)).toEqual({});
        }
    });

    it('sanitizeWaiting: a conflict by its id goes to Decide, its person kept; a bad id is no conflict', () => {
        const items = sanitizeWaiting([
            { id: 'X0013', what: 'Kryštof Vrbozel', on: '', at: '2026-12-01', kind: 'conflict', take: true, fact: 'PERSON', person: 'P0007',
                sides: { user: 'remove', research: 'keep' } },
            { id: 'X0011', what: 'Rodiče Karla', on: '', at: '2026-12-01', kind: 'conflict', take: true, fact: 'FAMC', person: 'P0005' },
            { id: 'nope', what: 'Rodiče', on: '', at: '2026-12-01', kind: 'conflict', take: true, fact: 'FAMC' },
        ], true);
        expect(items[0]).toMatchObject({ id: 'X0013', kind: 'conflict', person: 'P0007',
            conflict: { take: true, fact: 'PERSON', sides: { user: 'remove', research: 'keep' } } });
        expect(items[1]).toMatchObject({ id: 'X0011', kind: 'conflict', conflict: { take: true, fact: 'FAMC' } });
        expect(items[2]?.kind).not.toBe('conflict');
        expect(waitingSection(items[0]!)).toBe('decide');
        // without waiting.groups: no conflict of its own
        expect(sanitizeWaiting([{ id: 'X0011', what: 'Rodiče', on: '', at: '', kind: 'conflict', take: true, fact: 'FAMC' }], false)[0]?.kind).not.toBe('conflict');
    });
});

describe('the words of a side of a child\'s parents', () => {
    it('"A + B" by the tree\'s names, father first; not a new pair', () => {
        const c = conflict('P0005', 'X0011');
        expect(conflictParentsText(side(c, 'user'), data)).toEqual({
            text: 'Hynek Mlhoň + Bohdana Mlhoňová', names: ['Hynek Mlhoň', 'Bohdana Mlhoňová'], newPair: false, fallback: false,
        });
        // the research's order mother first: still father first
        const swapped: ResearchConflictValue = { ...side(c, 'research'), parents: { family: 'F0001', persons: ['P0002', 'P0001'] } };
        expect(conflictParentsText(swapped, data).names).toEqual(['Radoslav Prskavec', 'Věnceslava Prskavcová']);
    });

    it('one parent named: the other unknown by the named one\'s sex; none named: both unknown; no family: a new pair', () => {
        const mother = conflictParentsText(side(conflict('P0006', 'X0012'), 'user'), data);
        expect(mother).toEqual({ text: 'unknown father + Bohdana Mlhoňová', names: ['unknown father', 'Bohdana Mlhoňová'], newPair: true, fallback: false });
        const father = conflictParentsText({ value: 'x', side: 'user', parents: { family: 'F0001', persons: ['P0001'] } }, data);
        expect(father.text).toBe('Radoslav Prskavec + unknown mother');
        expect(father.newPair).toBe(false);
        expect(conflictParentsText({ value: 'x', side: 'user', parents: { persons: [] } }, data).text).toBe('unknown father + unknown mother');
    });

    it('a protected file\'s living parent: the file\'s label, never the name', () => {
        const c = conflict('P0005', 'X0011');
        const shield = { living: new Set([byRefn('P0004').id]), protectedFile: true };
        const t = conflictParentsText(side(c, 'user'), data, shield);
        expect(t.text).toBe('Hynek Mlhoň + Living person');
        expect(t.text).not.toContain('Bohdana');
        // not protected: the name
        expect(conflictParentsText(side(c, 'user'), data, { ...shield, protectedFile: false }).text).toBe('Hynek Mlhoň + Bohdana Mlhoňová');
    });

    it('a parent not in the tree here, or no parents told: the side\'s value as the research wrote it', () => {
        expect(conflictParentsText({ value: 'Jan + Eva', side: 'user', parents: { family: 'F0001', persons: ['P0404'] } }, data))
            .toEqual({ text: 'Jan + Eva', names: ['Jan + Eva'], newPair: false, fallback: true });
        expect(conflictParentsText({ value: 'Jan + Eva', side: 'user' }, data)).toMatchObject({ text: 'Jan + Eva', newPair: false, fallback: true });
    });

    it('in Czech: the unknown parent\'s words of the language', () => {
        setLanguage('cs');
        try {
            expect(conflictParentsText({ value: 'x', side: 'user', parents: { persons: ['P0004'] } }, data).text).toBe('neznámý otec + Bohdana Mlhoňová');
        } finally {
            setLanguage('en');
        }
    });
});

describe('where the child moves by a choice', () => {
    it('keep the app\'s parents: in the research, from theirs to the app\'s; take the research\'s: in the app, the other way', () => {
        const c = conflict('P0005', 'X0011');
        expect(conflictMoveText(c, 'user', data)).toEqual({
            where: 'research', label: 'In the research', child: 'Karel Mlhoň',
            from: 'Radoslav Prskavec + Věnceslava Prskavcová', to: 'Hynek Mlhoň + Bohdana Mlhoňová',
            text: 'Karel Mlhoň: Radoslav Prskavec + Věnceslava Prskavcová → Hynek Mlhoň + Bohdana Mlhoňová',
        });
        expect(conflictMoveText(c, 'research', data)).toMatchObject({
            where: 'app', label: 'In the app', from: 'Hynek Mlhoň + Bohdana Mlhoňová', to: 'Radoslav Prskavec + Věnceslava Prskavcová',
        });
    });

    it('a protected living child by the label; not a parents\' conflict, no child, a child not here, one side missing: none', () => {
        const c = conflict('P0005', 'X0011');
        const shield = { living: new Set([byRefn('P0005').id]), protectedFile: true };
        expect(conflictMoveText(c, 'user', data, shield)?.child).toBe('Living person');
        expect(conflictMoveText(conflict('P0007', 'X0013'), 'user', data)).toBeNull();
        expect(conflictMoveText({ ...c, child: undefined }, 'user', data)).toBeNull();
        expect(conflictMoveText({ ...c, child: 'P0404' }, 'user', data)).toBeNull();
        expect(conflictMoveText({ ...c, values: [side(c, 'user')] }, 'user', data)).toBeNull();
    });
});

describe('which side keeps or removes a person', () => {
    it('as the research told it (the file\'s effects or /status sides), never assumed', () => {
        const c = conflict('P0007', 'X0013');
        expect(personConflictTake('remove', personConflictSides(c))).toBe('user');
        expect(personConflictTake('keep', personConflictSides(c))).toBe('research');
        // the other way round: the research removes
        expect(personConflictTake('remove', { user: 'keep', research: 'remove' })).toBe('research');
        expect(personConflictTake('keep', { user: 'keep', research: 'remove' })).toBe('user');
    });

    it('not told, one side only, or both the same: none', () => {
        expect(personConflictTake('remove', null)).toBeNull();
        expect(personConflictTake('remove', {})).toBeNull();
        expect(personConflictTake('remove', { user: 'remove' })).toBeNull();
        expect(personConflictTake('keep', { user: 'keep', research: 'keep' })).toBeNull();
        expect(personConflictTake('keep', { user: { effect: undefined }, research: { effect: 'keep' } })).toBeNull();
    });
});
