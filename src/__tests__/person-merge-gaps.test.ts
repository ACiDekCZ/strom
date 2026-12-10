/**
 * Merging two persons by hand loses nothing only one side has (1210 N1):
 * the kept person's empty details are filled from the removed one, in
 * whichever order the dialog was opened, and the GEDCOM export after the
 * merge still says every fact either record said.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { exportToGedcom } from '../ged-exporter.js';
import { StromData, Person, Partnership, PersonId, PartnershipId, TreeId } from '../types.js';

function person(id: string, first: string, last: string, o: Partial<Person> = {}): Person {
    return {
        id: id as PersonId, firstName: first, lastName: last, gender: 'male',
        isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...o,
    };
}
function union(id: string, p1: string, p2: string, o: Partial<Partnership> = {}): Partnership {
    return { id: id as PartnershipId, person1Id: p1 as PersonId, person2Id: p2 as PersonId, childIds: [], status: 'married', ...o };
}

const TREE = 'merge-gaps-tree' as TreeId;
const dm = DataManager as unknown as {
    data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null;
};

/** A: dates, places and a family; B: the same man with his own other details. */
function tree(): StromData {
    return {
        persons: {
            a: person('a', 'Halvar', 'Quennby', {
                birthDate: '1851-08-10', birthPlace: 'Velmorov', deathDate: '1910', deathPlace: 'Norhamn',
                partnerships: ['u1' as PartnershipId], childIds: ['c' as PersonId], sourceIds: ['s1'],
            }),
            b: person('b', 'Halvar', 'Quenby', {
                birthDate: '1851', nameVariants: ['Halvard'], emails: ['halvar@example.org'],
                story: { text: 'Grew up at the ferry.' }, question: 'Which parish?', refn: 'R-17', refnType: 'research',
                deathCause: 'typhus', notes: 'Ferryman.',
                events: [{ id: 'e1', type: 'occupation', note: 'ferryman' } as never],
            }),
            w: person('w', 'Ysolde', 'Quennby', { gender: 'female', partnerships: ['u1' as PartnershipId], childIds: ['c' as PersonId] }),
            c: person('c', 'Tavrin', 'Quennby', { parentIds: ['a', 'w'] as PersonId[] }),
        } as unknown as StromData['persons'],
        partnerships: { u1: union('u1', 'a', 'w', { childIds: ['c' as PersonId] }) } as unknown as StromData['partnerships'],
        sources: { s1: { id: 's1', title: 'Parish register Velmorov' } } as unknown as StromData['sources'],
    };
}

function load(): void {
    dm.data = tree();
    dm.currentTreeId = TREE;
    dm.viewMode = false;
    dm.pendingBefore = null;
    UndoManager.setActiveTree(null);
    UndoManager.setActiveTree(TREE);
}

/** The fact lines a GEDCOM export says about people (without ids and change stamps). */
function factLines(data: StromData): Set<string> {
    const out = new Set<string>();
    for (const line of exportToGedcom(data).content.split(/\r?\n/)) {
        if (/^0 |@[^@]+@|^\d (CHAN|DATE \d+ [A-Z]{3} 20\d\d|TIME|_UID|RIN)\b/.test(line)) continue;
        if (/^1 NAME /.test(line)) out.add(line.replace(/\/Quenby\//, '/Quennby/'));
        else out.add(line);
    }
    return out;
}

describe('merging two persons by hand keeps what only one side has (1210 N1)', () => {
    beforeEach(() => {
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
        vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());

    for (const [keep, remove] of [['a', 'b'], ['b', 'a']] as const) {
        it(`kept ${keep}, removed ${remove}: every one-sided detail is there after the merge`, () => {
            load();
            // The dialog's conflicts (both filled) chosen as A has them: the surname and the birth date.
            const fields = keep === 'b' ? { lastName: 'Quennby', birthDate: '1851-08-10' } : {};
            expect(DataManager.mergePersons(keep as PersonId, remove as PersonId, fields, new Map())).toBe(true);
            const p = dm.data.persons[keep as PersonId];
            expect(dm.data.persons[remove as PersonId]).toBeUndefined();
            expect(p.lastName).toBe('Quennby');
            expect(p.birthDate).toBe('1851-08-10');
            expect(p.birthPlace).toBe('Velmorov');
            expect(p.deathDate).toBe('1910');
            expect(p.deathPlace).toBe('Norhamn');
            expect(p.deathCause).toBe('typhus');
            expect(p.nameVariants).toContain('Halvard');
            expect(p.emails).toEqual(['halvar@example.org']);
            expect(p.story?.text).toBe('Grew up at the ferry.');
            expect(p.question).toBe('Which parish?');
            expect(p.refn).toBe('R-17');
            expect(p.refnType).toBe('research');
            expect(p.notes).toBe('Ferryman.');
            expect(p.events?.map(e => e.id)).toEqual(['e1']);
            expect(p.sourceIds).toEqual(['s1']);
            expect(p.partnerships).toEqual(['u1']);
            expect(p.childIds).toEqual(['c']);
        });

        it(`kept ${keep}, removed ${remove}: the GEDCOM export loses no fact line`, () => {
            load();
            const before = factLines(dm.data);
            const fields = keep === 'b' ? { lastName: 'Quennby', birthDate: '1851-08-10' } : {};
            DataManager.mergePersons(keep as PersonId, remove as PersonId, fields, new Map());
            const after = factLines(dm.data);
            // The only lines that may go: the losing birth date "1851" (the more exact one was chosen).
            const lost = [...before].filter(l => !after.has(l) && l !== '2 DATE 1851');
            expect(lost).toEqual([]);
        });
    }

    it('the kept value wins where both have one; an unknown sex and a "?" name are gaps', () => {
        load();
        const d = dm.data;
        d.persons['a' as PersonId].firstName = '?';
        d.persons['a' as PersonId].gender = 'unknown';
        d.persons['b' as PersonId].deathPlace = 'Elsewhere';
        d.persons['b' as PersonId].emails = ['halvar@example.org', 'h2@example.org'];
        d.persons['a' as PersonId].emails = ['h2@example.org'];
        DataManager.mergePersons('a' as PersonId, 'b' as PersonId, {}, new Map());
        const p = dm.data.persons['a' as PersonId];
        expect(p.firstName).toBe('Halvar');
        expect(p.gender).toBe('male');
        expect(p.deathPlace).toBe('Norhamn');
        expect(p.emails).toEqual(['h2@example.org', 'halvar@example.org']);
    });
});
