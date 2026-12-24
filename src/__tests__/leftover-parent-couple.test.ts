/**
 * Both parents of a child replaced one by one: the couple the app made on the
 * way (the new father and the old mother, say) goes with the child, in the same
 * undo step. A couple a person entered, one with anything of its own and one
 * from a file stay. Couples left behind earlier are only shown by the tree check.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { validateTreeData, qualityFinding } from '../validation.js';
import { isParentsOnlyCouple } from '../single-parent.js';
import { contentFingerprint } from '../research-link.js';
import { parseGedcom, convertToStrom } from '../ged-parser.js';
import type { Gender, Partnership, PersonId, StromData, TreeId } from '../types.js';

const TREE = 'leftover-couple-test' as TreeId;

const internals = DataManager as unknown as {
    data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null; isPersonLocked(id: PersonId): boolean;
};

beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
    vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
    internals.data = { persons: {}, partnerships: {} };
    internals.currentTreeId = TREE;
    internals.viewMode = false;
    internals.pendingBefore = null;
    UndoManager.setActiveTree(null);
    UndoManager.setActiveTree(TREE);
});

const data = (): StromData => DataManager.getData();
const person = (firstName: string, gender: Gender): PersonId => DataManager.createPerson({ firstName, lastName: 'Berg', gender }).id;
const between = (a: PersonId, b: PersonId): Partnership | null => DataManager.getPartnershipBetween(a, b);
const errors = (): number => validateTreeData(data()).stats.errors;
const leads = (d: StromData = data()) => validateTreeData(d).issues.filter(i => i.type === 'leftoverCouple');

/** "Add parent" as the dialog links it (relation-modal createRelationshipInner, case 'parent'), one undo step. */
function addParent(child: PersonId, parent: PersonId): void {
    DataManager.runBatch(null, () => {
        DataManager.addParentChild(parent, child, undefined, []);
        const other = DataManager.getPerson(child)!.parentIds.find(id => id !== parent);
        if (DataManager.getPerson(child)!.parentIds.length === 2 && other) {
            const u = between(parent, other) ?? DataManager.createPartnership(parent, other, undefined, true);
            if (u) DataManager.addParentChild(parent, child, u.id);
        }
        DataManager.ensureSingleParentFamilies();
    });
}

function wrongParents() {
    const child = person('Child', 'male');
    const x = person('WrongFather', 'male'), y = person('WrongMother', 'female');
    const a = person('Father', 'male'), b = person('Mother', 'female');
    addParent(child, x);
    addParent(child, y);
    return { child, x, y, a, b };
}

/** Only the child's own couple is left; the replaced people have none. */
function settled(f: ReturnType<typeof wrongParents>): void {
    expect([...data().persons[f.child].parentIds].sort()).toEqual([f.a, f.b].sort());
    expect(Object.values(data().partnerships)).toHaveLength(1);
    expect(between(f.a, f.b)!.childIds).toEqual([f.child]);
    expect(data().persons[f.x].partnerships).toEqual([]);
    expect(data().persons[f.y].partnerships).toEqual([]);
    expect(Object.values(data().persons).filter(p => p.isPlaceholder)).toEqual([]);
    expect(errors()).toBe(0);
    expect(leads()).toEqual([]);
}

describe('both parents replaced one by one leave no couple behind', () => {
    for (const order of ['father first', 'mother first'] as const) {
        const steps = (f: ReturnType<typeof wrongParents>): [PersonId, PersonId][] =>
            order === 'father first' ? [[f.x, f.a], [f.y, f.b]] : [[f.y, f.b], [f.x, f.a]];

        it(`remove and add, ${order}`, () => {
            const f = wrongParents();
            for (const [old, now] of steps(f)) {
                DataManager.removeParentChild(old, f.child);
                addParent(f.child, now);
            }
            settled(f);
        });

        it(`"Relink…", ${order}`, () => {
            const f = wrongParents();
            for (const [old, now] of steps(f)) expect(DataManager.reassignParentChild(f.child, old, now)).toBe(true);
            settled(f);
        });
    }

    it('the couple goes in the step of the removal: one Undo brings both back', () => {
        const f = wrongParents();
        const before = structuredClone(data());
        DataManager.removeParentChild(f.x, f.child);
        expect(between(f.x, f.y)).toBeNull();
        DataManager.undo();
        expect(data().partnerships).toEqual(before.partnerships);
        expect(data().persons[f.child].parentIds).toEqual(before.persons[f.child].parentIds);
    });

    it('"Relink…" is one step too', () => {
        const f = wrongParents();
        const before = structuredClone(data());
        DataManager.reassignParentChild(f.child, f.x, f.a);
        DataManager.undo();
        expect(data().partnerships).toEqual(before.partnerships);
    });

    it('"Move to another couple…" takes the old couple along', () => {
        const f = wrongParents();
        const u = DataManager.createPartnership(f.a, f.b)!;
        expect(DataManager.moveChildToCouple(f.child, u.id)).toBe(true);
        settled(f);
    });

    it('a couple with another child stays until its last child goes', () => {
        const f = wrongParents();
        const sister = person('Sister', 'female');
        const u = between(f.x, f.y)!;
        DataManager.addParentChild(f.x, sister, u.id);
        DataManager.addParentChild(f.y, sister, u.id);
        DataManager.removeParentChild(f.x, f.child);
        expect(between(f.x, f.y)!.childIds).toEqual([sister]);
        DataManager.removeParentChild(f.x, sister);
        expect(between(f.x, f.y)).toBeNull();
    });
});

describe('a couple that is more than its child\'s parents stays', () => {
    it('entered by a person before the child', () => {
        const x = person('X', 'male'), y = person('Y', 'female'), child = person('Child', 'male');
        const u = DataManager.createPartnership(x, y)!;
        DataManager.addParentChild(x, child, u.id);
        DataManager.addParentChild(y, child, u.id);
        DataManager.removeParentChild(x, child);
        expect(between(x, y)!.childIds).toEqual([]);
        expect(leads()).toEqual([]);
    });

    it('said by a person after the app made it', () => {
        const f = wrongParents();
        DataManager.createPartnership(f.x, f.y);
        DataManager.removeParentChild(f.x, f.child);
        expect(between(f.x, f.y)).not.toBeNull();
    });

    for (const [what, change] of [
        ['a date', { startDate: '1901' }], ['a note', { note: 'n' }], ['a status', { status: 'partners' }],
    ] as const) it(`with ${what}`, () => {
        const f = wrongParents();
        DataManager.updatePartnership(between(f.x, f.y)!.id, change);
        DataManager.removeParentChild(f.x, f.child);
        expect(between(f.x, f.y)).not.toBeNull();
    });

    it('a status set and set back', () => {
        const f = wrongParents();
        const id = between(f.x, f.y)!.id;
        DataManager.updatePartnershipStatus(id, 'partners');
        DataManager.updatePartnershipStatus(id, 'married');
        DataManager.removeParentChild(f.x, f.child);
        expect(data().partnerships[id]).toBeDefined();
    });

    it('from a GEDCOM file, also a family of one parent the other was added to', () => {
        const ged = ['0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8',
            '0 @I1@ INDI', '1 NAME Karl /Berg/', '1 SEX M', '1 FAMS @F1@',
            '0 @I2@ INDI', '1 NAME Yva /Berg/', '1 SEX F', '1 FAMS @F1@',
            '0 @I3@ INDI', '1 NAME Kurt /Berg/', '1 SEX M', '1 FAMC @F1@',
            '0 @I4@ INDI', '1 NAME Lone /Berg/', '1 SEX F', '1 FAMS @F2@',
            '0 @I5@ INDI', '1 NAME Sven /Berg/', '1 SEX M', '1 FAMC @F2@',
            '0 @F1@ FAM', '1 HUSB @I1@', '1 WIFE @I2@', '1 CHIL @I3@',
            '0 @F2@ FAM', '1 WIFE @I4@', '1 CHIL @I5@', '0 TRLR'].join('\n');
        internals.data = convertToStrom(parseGedcom(ged)).data;
        const byName = (n: string): PersonId => Object.values(data().persons).find(p => p.firstName === n)!.id;
        DataManager.removeParentChild(byName('Karl'), byName('Kurt'));
        expect(between(byName('Karl'), byName('Yva'))).not.toBeNull();
        const father = person('Father', 'male');
        addParent(byName('Sven'), father);
        DataManager.removeParentChild(father, byName('Sven'));
        expect(between(father, byName('Lone'))).not.toBeNull();
        expect(leads()).toEqual([]);
    });

    it('of a locked person', () => {
        const f = wrongParents();
        const real = DataManager.isPersonLocked.bind(DataManager);
        vi.spyOn(internals, 'isPersonLocked').mockImplementation(id => id === f.y || real(id));
        DataManager.removeParentChild(f.x, f.child);
        expect(between(f.x, f.y)).not.toBeNull();
    });
});

it('a relink refused halfway puts the couple back whole', () => {
    const f = wrongParents();
    const before = structuredClone(between(f.x, f.y)!);
    const add = DataManager.addParentChild.bind(DataManager);
    vi.spyOn(DataManager, 'addParentChild').mockImplementation((p, c, u, also) => p === f.a ? false : add(p, c, u, also));
    expect(DataManager.reassignParentChild(f.child, f.x, f.a)).toBe(false);
    expect(Object.values(data().partnerships)).toEqual([before]);
    expect([...data().persons[f.child].parentIds].sort()).toEqual([f.x, f.y].sort());
    expect(Object.values(data().persons).filter(p => p.isPlaceholder)).toEqual([]);
    expect(errors()).toBe(0);
});

describe('couples left behind earlier', () => {
    const old = (over: Partial<Partnership> = {}, id = 'u_single_a_c'): StromData => ({
        persons: {
            a: { id: 'a', firstName: 'A', lastName: 'Berg', gender: 'male', partnerships: [id], parentIds: [], childIds: [] },
            b: { id: 'b', firstName: 'B', lastName: 'Berg', gender: 'female', partnerships: [id], parentIds: [], childIds: [] },
        },
        partnerships: { [id]: { id, person1Id: 'a', person2Id: 'b', childIds: [], status: 'married', ...over } },
    } as unknown as StromData);

    it('are a lead of the tree check, never repaired by "Fix all"', () => {
        const [issue, ...rest] = leads(old());
        expect(rest).toEqual([]);
        expect(issue.severity).toBe('info');
        expect(qualityFinding(issue)).toEqual({ kind: 'leftoverCouple', persons: ['a', 'b'] });
        expect(DataManager.isFixableIssue(issue)).toBe(false);
    });

    it('not one with data, one said by a person, or any couple without children', () => {
        expect(leads(old({ startDate: '1900' }))).toEqual([]);
        expect(leads(old({ forChild: false }))).toEqual([]);
        expect(leads(old({}, 'u_1'))).toEqual([]);
    });
});

it('who made the couple is no change of the tree for the research', () => {
    const f = wrongParents();
    const u = between(f.x, f.y)!;
    expect(isParentsOnlyCouple(u)).toBe(true);
    const before = contentFingerprint(data());
    u.forChild = false;
    expect(contentFingerprint(data())).toBe(before);
});
