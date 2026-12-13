/**
 * Other forms of the name with their kinds (spec 178 K11, §18): a nickname,
 * the name after the farm, a Latin form, another spelling. The forms stay in
 * Person.nameVariants, their kinds beside them (Person.nameFormKinds, data
 * version 30): a tree before them reads unchanged, every form another
 * spelling; GEDCOM NICK and NAME TYPE aka go out and come back with the kind;
 * merging two people, merging trees, a relative's reply and the research's
 * load keep the kinds.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    nameFormsOf, nameFormKind, nameFormKey, setNameForms, addNameForms, tidyNameFormKinds, nicknamesOfNick,
} from '../name-forms.js';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import { exportToGedcom } from '../ged-exporter.js';
import { DataManager, migrateData } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { fillMergeGaps } from '../person-merge-fill.js';
import { buildChangePacket, applyPacketOntoData } from '../share-diff.js';
import { keepNameFormKinds } from '../research-link.js';
import { nameMatchesQuery } from '../name-search.js';
import { STROM_DATA_VERSION } from '../version.js';
import { StromData, Person, PersonId, TreeId } from '../types.js';

function person(id: string, first: string, last: string, o: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName: first, lastName: last, gender: 'male',
        isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...o,
    };
}

const ged = (lines: string[]): string => ['0 HEAD', '1 SOUR PAF', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8', ...lines, '0 TRLR', ''].join('\n');
const importGed = (text: string): StromData => convertToStrom(parseGedcom(text)).data;
const only = (data: StromData): Person => Object.values(data.persons)[0];
/** The forms as a set of "kind:form", whatever their order. */
const formSet = (p: Pick<Person, 'nameVariants' | 'nameFormKinds'>): string[] => nameFormsOf(p).map(f => `${f.kind}:${f.value}`).sort();

describe('the model (src/name-forms.ts)', () => {
    it('a form without a kind is another spelling; the key folds case, spaces and composition', () => {
        const p = { nameVariants: ['Wenceslaus  Ostrovid', 'Vašek'], nameFormKinds: { 'vašek': 'nickname' as const } };
        expect(nameFormsOf(p)).toEqual([
            { value: 'Wenceslaus  Ostrovid', kind: 'other' },
            { value: 'Vašek', kind: 'nickname' },
        ]);
        expect(nameFormKey(' VAŠEK ')).toBe('vašek');
        expect(nameFormKind(p, 'VAŠEK')).toBe('nickname');
    });

    it('setNameForms writes each form once, kinds only for typed ones, nothing for none', () => {
        const p: Pick<Person, 'nameVariants' | 'nameFormKinds'> = {};
        setNameForms(p, [
            { value: ' Vašek ', kind: 'nickname' }, { value: 'u Velhornů', kind: 'houseName' },
            { value: 'vašek', kind: 'other' }, { value: '', kind: 'latin' }, { value: 'Wenceslaus', kind: 'latin' }, { value: 'Ostrowid', kind: 'other' },
        ]);
        expect(p.nameVariants).toEqual(['Vašek', 'u Velhornů', 'Wenceslaus', 'Ostrowid']);
        expect(p.nameFormKinds).toEqual({ 'vašek': 'nickname', 'u velhornů': 'houseName', wenceslaus: 'latin' });
        setNameForms(p, []);
        expect(p).toEqual({});
    });

    it('tidy drops kinds of forms no longer there and unknown kinds', () => {
        expect(tidyNameFormKinds(['Vašek'], { 'vašek': 'nickname', gone: 'latin', 'x': 'bogus' })).toEqual({ 'vašek': 'nickname' });
        expect(tidyNameFormKinds([], { 'vašek': 'nickname' })).toBeUndefined();
        expect(tidyNameFormKinds(['Vašek'], { 'vašek': 'bogus' })).toBeUndefined();
    });

    it('addNameForms appends the other person\'s forms with their kinds; a kind fills an untyped form, never replaces one', () => {
        const keep = { nameVariants: ['Vašek', 'Ostrowid'], nameFormKinds: { 'ostrowid': 'latin' as const } };
        addNameForms(keep, { nameVariants: ['vašek', 'Ostrowid', 'u Velhornů'], nameFormKinds: { 'vašek': 'nickname', 'ostrowid': 'houseName', 'u velhornů': 'houseName' } });
        expect(keep.nameVariants).toEqual(['Vašek', 'Ostrowid', 'u Velhornů']);
        expect(keep.nameFormKinds).toEqual({ 'vašek': 'nickname', 'ostrowid': 'latin', 'u velhornů': 'houseName' });
    });
});

describe('data version 30: a tree before it reads unchanged', () => {
    it('is in the current version (31 since a house\'s portrait, spec 145 T14)', () => {
        expect(STROM_DATA_VERSION).toBeGreaterThanOrEqual(30);
    });

    it('a v29 tree keeps its forms as they were, each another spelling, no kinds made', () => {
        const v29 = {
            version: 29,
            persons: { p1: person('p1', 'Václav', 'Ostrovid', { nameVariants: ['Wenceslaus Ostrovid', 'u Velhornů', 'Vašek'] }) },
            partnerships: {},
        };
        const loaded = migrateData(structuredClone(v29));
        const p = loaded.persons['p1' as PersonId];
        expect(p.nameVariants).toEqual(['Wenceslaus Ostrovid', 'u Velhornů', 'Vašek']);
        expect(p.nameFormKinds).toBeUndefined();
        expect(nameFormsOf(p).every(f => f.kind === 'other')).toBe(true);
    });
});

describe('GEDCOM NICK and NAME TYPE aka (K11)', () => {
    it('reads a NICK under the name (and one straight under the person) as a nickname, no longer dropping it', () => {
        const r = convertToStrom(parseGedcom(ged([
            '0 @I1@ INDI', '1 NAME Václav /Ostrovid/', '2 GIVN Václav', '2 SURN Ostrovid', '2 NICK Vašek',
            '1 NAME Wenceslaus /Ostrovid/', '2 TYPE aka', '1 NICK Venca', '1 SEX M',
        ])));
        const p = only(r.data);
        expect(formSet(p)).toEqual(['nickname:Vašek', 'nickname:Venca', 'other:Wenceslaus Ostrovid']);
        expect(r.stats.droppedTagSummary).not.toContain('NICK');
    });

    it('a nickname also written as a NAME is one form, a nickname; TYPE nickname of another program too', () => {
        const p = only(importGed(ged([
            '0 @I1@ INDI', '1 NAME Václav /Ostrovid/', '2 NICK Vašek', '1 NAME Vašek', '2 TYPE aka', '1 NAME Venca', '2 TYPE nickname', '1 SEX M',
        ])));
        expect(formSet(p)).toEqual(['nickname:Vašek', 'nickname:Venca']);
    });

    it('writes a nickname as NICK under the primary name and every form as NAME TYPE aka with Strom\'s kind', () => {
        const data: StromData = {
            persons: {
                p1: person('p1', 'Václav', 'Ostrovid', {
                    nameVariants: ['Vašek', 'u Velhornů', 'Wenceslaus Ostrovid', 'Ostrowid'],
                    nameFormKinds: { 'vašek': 'nickname', 'u velhornů': 'houseName', 'wenceslaus ostrovid': 'latin' },
                }),
            } as unknown as StromData['persons'],
            partnerships: {},
        };
        const lines = exportToGedcom(data).content.split(/\r?\n/);
        const at = lines.findIndex(l => l === '1 NAME Václav /Ostrovid/');
        expect(at).toBeGreaterThanOrEqual(0);
        const indi = lines.slice(at, lines.findIndex((l, i) => i > at && /^1 SEX/.test(l)));
        expect(indi).toContain('2 NICK Vašek');
        expect(indi.join('\n')).toContain('1 NAME u Velhornů\n2 TYPE aka\n2 _STROM_NAME_KIND house');
        // The surname between slashes, as a reader takes the name apart.
        expect(indi.join('\n')).toContain('1 NAME Wenceslaus /Ostrovid/\n2 TYPE aka\n2 _STROM_NAME_KIND latin');
        expect(indi.join('\n')).toMatch(/1 NAME Ostrowid\n2 TYPE aka(\n|$)/);
        // The nickname is also a NAME of its own: the research keeps no NICK (ověření 178 P3 N1).
        expect(indi.join('\n')).toContain('1 NAME Vašek\n2 TYPE aka\n2 _STROM_NAME_KIND nickname');
        // NICK sits under the primary NAME, before the next level-1 line.
        const nick = indi.indexOf('2 NICK Vašek');
        expect(indi.slice(1, nick).every(l => l.startsWith('2 '))).toBe(true);
    });

    it('a round trip loses no form and no kind', () => {
        const forms = {
            nameVariants: ['Wenceslaus Ostrovid', 'Vašek', 'u Velhornů', 'Ostrowid'],
            nameFormKinds: { 'vašek': 'nickname' as const, 'u velhornů': 'houseName' as const, 'wenceslaus ostrovid': 'latin' as const },
        };
        const data: StromData = {
            persons: { p1: person('p1', 'Václav', 'Ostrovid', forms) } as unknown as StromData['persons'],
            partnerships: {},
        };
        const once = only(importGed(exportToGedcom(data).content));
        expect(formSet(once)).toEqual(formSet(forms));
        const twice = only(importGed(exportToGedcom({ persons: { [once.id]: once }, partnerships: {} } as StromData).content));
        expect(twice.nameVariants).toEqual(once.nameVariants);
        expect(twice.nameFormKinds).toEqual(once.nameFormKinds);
    });

    it('NICK is a list: "Kája, Karlík" is two nicknames (ověření 178 P3 N2)', () => {
        const p = only(importGed(ged([
            '0 @I1@ INDI', '1 NAME Karel /Ostrovid/', '2 NICK Kája, Karlík', '1 NICK  Káča ,, Kajda ', '1 SEX M',
        ])));
        expect(p.nameVariants).toEqual(['Kája', 'Karlík', 'Káča', 'Kajda']);
        expect(formSet(p)).toEqual(['nickname:Kajda', 'nickname:Karlík', 'nickname:Kája', 'nickname:Káča']);
    });

    it('several nicknames go out as one NICK list and come back as they were, a nickname with a comma whole', () => {
        const forms = {
            nameVariants: ['Kája', 'Wenceslaus Ostrovid', 'Karlík', 'Kája, ten mladší'],
            nameFormKinds: { 'kája': 'nickname' as const, 'karlík': 'nickname' as const, 'kája, ten mladší': 'nickname' as const, 'wenceslaus ostrovid': 'latin' as const },
        };
        const data: StromData = {
            persons: { p1: person('p1', 'Karel', 'Ostrovid', forms) } as unknown as StromData['persons'],
            partnerships: {},
        };
        const content = exportToGedcom(data).content;
        expect(content.split(/\r?\n/).filter(l => /^\d NICK /.test(l))).toEqual(['2 NICK Kája, Karlík, Kája, ten mladší']);
        const back = only(importGed(content));
        expect(back.nameVariants).toEqual(forms.nameVariants);
        expect(back.nameFormKinds).toEqual(forms.nameFormKinds);
    });

    it('nicknamesOfNick: a NICK that lists the forms already read, or is one of them, is not split', () => {
        const forms = [{ value: 'Kája', kind: 'nickname' as const }, { value: 'Karlík, malý', kind: 'nickname' as const }];
        expect(nicknamesOfNick(['Kája, Karlík, malý'], forms)).toEqual([]);
        expect(nicknamesOfNick(['karlík,  malý'], forms)).toEqual(['karlík, malý']);
        expect(nicknamesOfNick(['Kája, Venca', ' , '], forms)).toEqual(['Kája', 'Venca']);
        expect(nicknamesOfNick(['Kája, Venca'], [])).toEqual(['Kája', 'Venca']);
    });

    it('a file without kinds reads as before: other spellings in file order, duplicates as written', () => {
        const p = only(importGed(ged([
            '0 @I1@ INDI', '1 NAME Václav /Ostrovid/', '1 NAME Ostrowid', '1 NAME OSTROWID', '2 TYPE aka', '1 SEX M',
        ])));
        expect(p.nameVariants).toEqual(['Ostrowid', 'OSTROWID']);
        expect(p.nameFormKinds).toBeUndefined();
    });
});

describe('a form\'s surname goes between slashes (ověření 178 P2)', () => {
    const lines = (o: Partial<Person>): string[] => exportToGedcom({
        persons: { p1: person('p1', 'Halvar', 'Quennby', o) } as unknown as StromData['persons'], partnerships: {},
    }).content.split(/\r?\n/).filter(l => /^1 NAME /.test(l) && l !== '1 NAME Strom User');

    it('the surname not taken in a merge, the given names kept: Halvar /Quenby/, read back as it was', () => {
        expect(lines({ nameVariants: ['Halvar Quenby', 'Halwar Quennby', 'Quenby', 'u Brodu', 'Halvar /Quenby/ Jr.'] })).toEqual([
            '1 NAME Halvar /Quennby/', '1 NAME Halvar /Quenby/', '1 NAME Halwar /Quennby/', '1 NAME Quenby', '1 NAME u Brodu', '1 NAME Halvar /Quenby/ Jr.',
        ]);
        const back = only(importGed(exportToGedcom({
            persons: { p1: person('p1', 'Halvar', 'Quennby', { nameVariants: ['Halvar Quenby', 'Halwar Quennby'] }) } as unknown as StromData['persons'], partnerships: {},
        }).content));
        expect(back.nameVariants).toEqual(['Halvar Quenby', 'Halwar Quennby']);
    });

    it('a married surname at the end; a name after the farm never split', () => {
        expect(lines({ gender: 'female', firstName: 'Ysolde', lastName: 'Velhornská', marriedSurname: 'Quennbyová',
            nameVariants: ['Isolda Quennbyová', 'u Velhornská'], nameFormKinds: { 'u velhornská': 'houseName' } }))
            .toEqual(['1 NAME Ysolde /Velhornská/', '1 NAME Ysolde /Quennbyová/', '1 NAME Isolda /Quennbyová/', '1 NAME u Velhornská']);
    });

    it('merging by hand stores the surname not taken as a whole name (namesNotTaken)', async () => {
        const { namesNotTaken } = await import('../person-merge-defaults.js');
        const keep = person('a', 'Halvar', 'Quennby');
        expect(namesNotTaken(keep, [{ field: 'lastName', keepValue: 'Quennby', otherValue: 'Quenby' }], new Map([['lastName', 'keep']])))
            .toEqual(['Halvar Quenby']);
    });
});

describe('search finds a person by another form (K11)', () => {
    it('by a nickname and by a name after the farm', () => {
        const p = person('p1', 'Václav', 'Ostrovid', { nameVariants: ['Vašek', 'u Velhornů'], nameFormKinds: { 'vašek': 'nickname', 'u velhornů': 'houseName' } });
        const data = { persons: { p1: p }, partnerships: {} } as unknown as StromData;
        expect(nameMatchesQuery(p, 'vasek', data)).toBe(true);
        expect(nameMatchesQuery(p, 'velhornu', data)).toBe(true);
    });
});

const TREE = 'name-forms-tree' as TreeId;
const dm = DataManager as unknown as { data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null };
function load(data: StromData): void {
    dm.data = data;
    dm.currentTreeId = TREE;
    dm.viewMode = false;
    dm.pendingBefore = null;
    UndoManager.setActiveTree(null);
    UndoManager.setActiveTree(TREE);
}

describe('editing and merging keep the kinds', () => {
    beforeEach(() => {
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
        vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());

    it('updatePerson writes the forms with their kinds and keeps the kinds of forms still there', () => {
        load({ persons: { a: person('a', 'Václav', 'Ostrovid') } as unknown as StromData['persons'], partnerships: {} });
        DataManager.updatePerson('a' as PersonId, { nameVariants: ['Vašek', 'u Velhornů'], nameFormKinds: { 'vašek': 'nickname', 'u velhornů': 'houseName' } });
        const p = () => dm.data.persons['a' as PersonId];
        expect(formSet(p())).toEqual(['houseName:u Velhornů', 'nickname:Vašek']);
        // The forms alone (an older caller): the kinds of the forms kept stay, the one taken out goes.
        DataManager.updatePerson('a' as PersonId, { nameVariants: ['Vašek'] });
        expect(p().nameFormKinds).toEqual({ 'vašek': 'nickname' });
        DataManager.updatePerson('a' as PersonId, { nameVariants: [], nameFormKinds: {} });
        expect(p().nameVariants).toBeUndefined();
        expect(p().nameFormKinds).toBeUndefined();
    });

    it('merging two people by hand (fillMergeGaps) brings the removed person\'s forms with their kinds', () => {
        for (const [keepId, removeId] of [['a', 'b'], ['b', 'a']] as const) {
            load({
                persons: {
                    a: person('a', 'Václav', 'Ostrovid', { nameVariants: ['Wenceslaus'], nameFormKinds: { wenceslaus: 'latin' } }),
                    b: person('b', 'Václav', 'Ostrovid', { nameVariants: ['Vašek', 'u Velhornů'], nameFormKinds: { 'vašek': 'nickname', 'u velhornů': 'houseName' } }),
                } as unknown as StromData['persons'],
                partnerships: {},
            });
            expect(DataManager.mergePersons(keepId as PersonId, removeId as PersonId, {}, new Map())).toBe(true);
            expect(formSet(dm.data.persons[keepId as PersonId])).toEqual(['houseName:u Velhornů', 'latin:Wenceslaus', 'nickname:Vašek']);
        }
    });

    it('fillMergeGaps alone: a kind of the removed one fills the kept one\'s untyped form', () => {
        const keep = person('a', 'Václav', 'Ostrovid', { nameVariants: ['Vašek'] });
        const remove = person('b', 'Václav', 'Ostrovid', { nameVariants: ['Vašek'], nameFormKinds: { 'vašek': 'nickname' } });
        fillMergeGaps(keep, remove, structuredClone(keep));
        expect(formSet(keep)).toEqual(['nickname:Vašek']);
    });
});

describe('a relative\'s reply and the research keep the kinds', () => {
    it('a change packet carries a new form with its kind onto the tree', () => {
        const base: StromData = { persons: { a: person('a', 'Václav', 'Ostrovid') } as unknown as StromData['persons'], partnerships: {} };
        const current = structuredClone(base);
        current.persons['a' as PersonId].nameVariants = ['u Velhornů'];
        current.persons['a' as PersonId].nameFormKinds = { 'u velhornů': 'houseName' };
        const packet = buildChangePacket(base, current, { baseExportId: 'X' });
        const out = applyPacketOntoData(structuredClone(base), packet, base);
        expect(formSet(out.persons['a' as PersonId])).toEqual(['houseName:u Velhornů']);
    });

    it('a research load that gives the forms back without kinds keeps the kinds they had here', () => {
        const previous: StromData = {
            persons: { a: person('a', 'Václav', 'Ostrovid', { refn: 'R1', nameVariants: ['Vašek', 'u Velhornů'], nameFormKinds: { 'vašek': 'nickname', 'u velhornů': 'houseName' } }) } as unknown as StromData['persons'],
            partnerships: {},
        };
        // The research kept one form, took the other away, added a new spelling.
        const next: StromData = {
            persons: { x: person('x', 'Václav', 'Ostrovid', { refn: 'R1', nameVariants: ['Vašek', 'Ostrowid'] }) } as unknown as StromData['persons'],
            partnerships: {},
        };
        const out = keepNameFormKinds(next, previous);
        expect(formSet(out.persons['x' as PersonId])).toEqual(['nickname:Vašek', 'other:Ostrowid']);
        // Nothing to keep: the same object.
        expect(keepNameFormKinds(next, { persons: {}, partnerships: {} } as unknown as StromData)).toBe(next);
    });

    it('a nickname survives a trip through a research that keeps no NICK and no kind (ověření 178 P3 N1)', () => {
        const forms = {
            nameVariants: ['Pepa', 'u Velhornů', 'Josephus Ostrovid', 'Kája, Karlík'],
            nameFormKinds: { 'pepa': 'nickname' as const, 'u velhornů': 'houseName' as const, 'josephus ostrovid': 'latin' as const, 'kája, karlík': 'nickname' as const },
        };
        const previous: StromData = {
            persons: { a: person('a', 'Josef', 'Ostrovid', { refn: 'R1', ...forms }) } as unknown as StromData['persons'],
            partnerships: {},
        };
        const sent = exportToGedcom(previous).content;
        // What the research gives back: no NICK, no Strom kind (research 1.42.0), the NAME TYPE aka lines kept.
        const back = sent.split(/\r?\n/).filter(l => !/^\d (NICK|_STROM_NAME_KIND) /.test(l)).join('\n');
        expect(back).not.toContain('NICK');
        const next = importGed(back);
        const out = keepNameFormKinds(next, previous);
        const p = only(out);
        expect(p.nameVariants).toEqual(forms.nameVariants);
        expect(p.nameFormKinds).toEqual(forms.nameFormKinds);
    });
});
