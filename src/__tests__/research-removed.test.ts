import { describe, it, expect } from 'vitest';
import { sanitizeLiveStatus, sanitizeSyncReply, personConflictsOf } from '../research-link.js';
import { conflictsGoneThere, removedAskOpen, withoutAskedConflicts } from '../research-sync.js';
import { ResearchSendRecord } from '../research-link.js';

/**
 * A person removed by an earlier send of another window (`why: removed`,
 * `removedBy`), and whether a person comes back or goes (`fact: "PERSON"`
 * conflicts of a send's answer, Strom Research `sync.removed`).
 */
describe('a send\'s answer: removed, and PERSON conflicts', () => {
    it('keeps why "removed" with the send that removed the person; a removedBy that is no send mark goes', () => {
        const r = sanitizeSyncReply({ ok: true, notWritten: [
            { kind: 'person.removed', person: 'P0003', why: 'removed', removedBy: 'I0042' },
            { kind: 'person.removed', person: 'P0004', why: 'removed', removedBy: '<b>x</b>' },
            { kind: 'person.delete', person: 'P0005', why: 'kept', removedBy: 'I0042' },
        ] });
        expect(r.notWritten.map(n => [n.person, n.why, n.removedBy])).toEqual([
            ['P0003', 'removed', 'I0042'], ['P0004', 'removed', ''], ['P0005', 'kept', ''],
        ]);
        expect(sanitizeSyncReply(null).personConflicts).toEqual([]);
    });

    it('one question per id: that person\'s fact conflicts go with it, the same id asked twice is one, an undecidable one is none', () => {
        const asks = personConflictsOf([
            { id: 'X0007', person: 'P0003', fact: 'BIRT', take: true, sides: { user: '1900', research: '1901' } },
            { id: 'X0008', person: 'P0003', fact: 'PERSON', take: true, sides: { user: 'edited <i>here</i>', research: 'removed by I0042' } },
            { id: 'X0008', person: 'P0003', fact: 'PERSON', take: true, sides: { user: 'again', research: 'again' } },
            { id: 'X0009', person: 'P0004', fact: 'PERSON', sides: { user: 'a', research: 'b' } },
            { id: 'X0010', person: 'P0005', fact: 'NAME', take: true, sides: { user: 'a', research: 'b' } },
            { id: 'Y1', person: 'P0006', fact: 'PERSON', take: true, sides: { user: 'a', research: 'b' } },
        ]);
        expect(asks).toEqual([{ id: 'X0008', person: 'P0003', user: 'edited <i>here</i>', research: 'removed by I0042', facts: ['X0007'] }]);
        expect(sanitizeSyncReply({ ok: true, conflicts: [{ id: 'X0008', person: 'P0003', fact: 'PERSON', take: true, sides: { user: 'a', research: 'b' } }] })
            .personConflicts.map(a => a.id)).toEqual(['X0008']);
    });

    it('open while any send lists it; settled when its send lists others or none; not known otherwise', () => {
        const rec = (intake: string, conflicts: number | null, ids?: string[]): ResearchSendRecord =>
            ({ intake, conflicts, conflictPersons: [], ...(ids ? { conflictIds: ids } : {}) } as unknown as ResearchSendRecord);
        const ask = { id: 'X0008', intake: 'R1' };
        expect(removedAskOpen(ask, [rec('R1', 1, ['X0008'])])).toBe(true);
        expect(removedAskOpen(ask, [rec('R1', 0), rec('R2', 1, ['X0008'])])).toBe(true);
        expect(removedAskOpen(ask, [rec('R1', 0)])).toBe(false);
        expect(removedAskOpen(ask, [rec('R1', 1, ['X0002'])])).toBe(false);
        expect(removedAskOpen(ask, [rec('R1', 1)])).toBeNull();
        expect(removedAskOpen(ask, [rec('R9', 0)])).toBeNull();
        expect(removedAskOpen(ask, null)).toBeNull();
        expect(withoutAskedConflicts([rec('R1', 2, ['X0008', 'X0002'])], new Set(['X0008'])).map(r => [r.conflicts, r.conflictIds]))
            .toEqual([[1, ['X0002']]]);
    });

    it('two windows\' questions about one person are two, each with the person\'s fact conflicts', () => {
        const sides = (user: string) => ({ sides: { user, research: 'removed by I0042' }, person: 'P0003', fact: 'PERSON', take: true });
        expect(personConflictsOf([{ id: 'X0008', ...sides('born 1865') }, { id: 'X0009', ...sides('born 1866') }, { id: 'X0007', person: 'P0003', fact: 'BIRT' }])
            .map(a => [a.id, a.user, a.facts])).toEqual([['X0008', 'born 1865', ['X0007']], ['X0009', 'born 1866', ['X0007']]]);
    });
});

describe('a question the research no longer has (what was deleted came back by Undo and was sent)', () => {
    const FEATURES = ['waiting.groups', 'sync.base', 'decide.here'];
    const ask = (id: string, more: object = {}) => ({ id, what: 'Birth', on: 'user', at: '2026-12-22T08:00:00Z', kind: 'conflict', section: 'decide', phase: 'todo',
        group: { key: 'conflicts', name: 'Conflicts', kind: 'other' }, person: 'P0003', take: true, fact: 'BIRT', actions: [], ...more });
    const sent = (conflicts: unknown[]) => ({ intake: 'R1', at: '2026-12-22T08:00:00Z', state: 'written', changes: 1, tree: 't', sent: 'f', conflicts });
    const status = (waiting: unknown[], sends: unknown[] | undefined = [sent([])], features = FEATURES) =>
        sanitizeLiveStatus({ tree: { id: '3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77', name: 'Brambůrkovi' }, features, waiting, sends })!;

    it('in neither list: gone; still waiting or named by a send: kept; each by its id', () => {
        expect(conflictsGoneThere(['X0007'], status([]))).toEqual(['X0007']);
        expect(conflictsGoneThere(['X0007'], status([ask('X0007')]))).toEqual([]);
        expect(conflictsGoneThere(['X0007'], status([], [sent([{ id: 'X0007', person: 'P0003' }])]))).toEqual([]);
        // Two questions about one fact of one person: the one settled goes, the other stays.
        expect(conflictsGoneThere(['X0007', 'X0021', 'X0007'], status([ask('X0021')]))).toEqual(['X0007']);
    });

    it('a birth\'s date and place emptied at once are one question, gone as one', () => {
        expect(conflictsGoneThere(['X0001'], status([ask('X0001', { sides: { user: '', research: '1812, Lhotka' } })]))).toEqual([]);
        expect(conflictsGoneThere(['X0001'], status([]))).toEqual(['X0001']);
    });

    it('never from a research that does not say all of it, or a list cut', () => {
        for (const f of FEATURES) expect(conflictsGoneThere(['X0007'], status([], undefined, FEATURES.filter(x => x !== f)))).toEqual([]);
        expect(conflictsGoneThere(['X0007'], { ...status([]), sends: null })).toEqual([]);
        expect(conflictsGoneThere(['X0007'], status([], [sent(Array.from({ length: 25 }, (_, i) => ({ id: `X01${10 + i}`, person: 'P0003' })))]))).toEqual([]);
        const long = status(Array.from({ length: 201 }, (_, i) => ask(`X${1000 + i}`)));
        expect(long.waitingCut).toBe(true);
        expect(conflictsGoneThere(['X0007'], long)).toEqual([]);
        expect(status([]).waitingCut).toBeUndefined();
    });
});
