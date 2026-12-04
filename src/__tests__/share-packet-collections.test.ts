/**
 * Share › Only the changes carries the houses, the lineages' corrections and
 * the lists of people (spec 166 C3), through the protection of the first file
 * of Share: a recipient who applies the packet onto the file it got holds the
 * same protected tree a new first file would give. An older recipient ignores
 * the new fields (no new format version). Invented data, fixed clock.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersonList, StromData } from '../types.js';
import type { PrivacyMode } from '../privacy.js';
import { protectForOutput } from '../output-privacy.js';
import {
    applyChangePacket, applyPacketOntoData, buildChangePacket, buildProtectedChangePacket, isChangePacket, isEmptyPacket,
    summarizeChangePacket,
} from '../share-diff.js';

const YEAR = 2026;
const HOUSE = 'harrowmoor|12';

/** Orvald Tarnweck † 1920 (house no. 12 of Harrowmoor), his living granddaughter Ysolde Tarnweck (b. 1984). */
function base(): StromData {
    const p = { isPlaceholder: false, partnerships: [] as string[], parentIds: [] as string[], childIds: [] as string[] };
    return {
        version: 28,
        persons: {
            d1: { ...p, id: 'd1', firstName: 'Orvald', lastName: 'Tarnweck', gender: 'male', birthDate: '1850', deathDate: '1920', childIds: ['d2'] },
            d2: { ...p, id: 'd2', firstName: 'Brennick', lastName: 'Tarnweck', gender: 'male', birthDate: '1890', deathDate: '1960', parentIds: ['d1'], childIds: ['l1'] },
            l1: { ...p, id: 'l1', firstName: 'Ysolde', lastName: 'Tarnweck', gender: 'female', birthDate: '1984', parentIds: ['d2'] },
        },
        partnerships: {},
        houses: { [HOUSE]: { location: { lat: 50.1, lng: 14.2, how: 'manual' }, hideLocation: true } },
    } as unknown as StromData;
}

/** The changes made after the share: a house's name, a lineage's founder, two lists naming Ysolde, a hypothesis naming her. */
function changed(from: StromData): StromData {
    const out = structuredClone(from);
    out.houses = { ...out.houses, [HOUSE]: { ...out.houses![HOUSE], name: 'At the Mill' } };
    out.lineageOverrides = { founders: ['d2', 'l1'] };
    const lists: PersonList[] = [
        { id: 'pl1', name: 'Ysolde Tarnweck to ask', dynamic: false, personIds: ['l1', 'd2'] as never, sort: 'manual', checklist: true, done: ['l1'] as never, updated: '2026-06-01T10:00:00Z' },
        { id: 'pl2', name: 'Ancestors', dynamic: true, rule: { kind: 'ancestors', personId: 'l1' as never, personName: 'Ysolde Tarnweck' }, sort: 'gen', updated: '2026-06-01T10:00:00Z' },
    ];
    out.personLists = lists;
    out.persons['d1' as never].research = {
        hypotheses: [{ id: 'H0001', title: 'Orvald had a brother', note: 'Ysolde Tarnweck remembers his letters.', status: 'open' }],
    } as never;
    return out;
}

/** The parts of a tree the packet carries. */
function carried(data: StromData): unknown {
    return {
        persons: data.persons, partnerships: data.partnerships, sources: data.sources ?? {},
        houses: data.houses ?? null, lineageOverrides: data.lineageOverrides ?? null, personLists: data.personLists ?? null,
    };
}

describe('the change packet carries houses, lineages\' corrections and lists (spec 166 C3)', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-06-15T12:00:00Z')); });
    afterEach(() => { vi.useRealTimers(); });

    for (const mode of ['full', 'initials', 'minimal', 'anonymous', 'omit'] as PrivacyMode[]) {
        it(`${mode}: the recipient's file with the packet applied is the protected tree a new first file would give`, () => {
            const before = base();
            const after = changed(before);
            const firstFile = protectForOutput(before, mode, 'share', { year: YEAR });
            const packet = buildProtectedChangePacket(before, after, mode, { baseExportId: 'x1' }, YEAR);
            const newFile = protectForOutput(after, mode, 'share', { year: YEAR });

            expect(packet.formatVersion).toBeLessThanOrEqual(3);
            expect(isChangePacket(JSON.parse(JSON.stringify(packet)))).toBe(true);
            expect(isEmptyPacket(packet)).toBe(false);
            // "Leave out the living" writes no houses into a file (omitLivingPersons keeps none): the packet neither.
            expect(packet.houses?.changed.map(h => h.id)).toEqual(mode === 'omit' ? undefined : [HOUSE]);
            expect(packet.lineageOverrides).toBeDefined();
            expect(packet.personLists?.added.map(l => l.id)).toEqual(['pl1', 'pl2']);

            // Rebuilt from the file (the merge's path) and taken onto it (Accept): the new first file's tree.
            expect(carried(applyChangePacket(firstFile, packet))).toEqual(carried(newFile));
            expect(carried(applyPacketOntoData(firstFile, packet, firstFile))).toEqual(carried(newFile));

            // A house's location hidden by hand never goes, under full data either.
            const text = JSON.stringify(packet);
            expect(text).not.toContain('50.1');
            if (mode !== 'omit') expect(text).toContain('At the Mill');
            if (mode === 'full') {
                expect(text).toContain('Ysolde Tarnweck');
            } else {
                // Her given name nowhere: not in a list's name, its rule's person, the hypothesis.
                expect(text).not.toContain('Ysolde');
                if (mode !== 'minimal') expect(text).not.toContain('Tarnweck remembers');
            }
            if (mode === 'omit') {
                // Left out: in no fixed list and no correction (an automatic list keeps its rule, its person's name as the file names her).
                const pl1 = packet.personLists?.added.find(l => l.id === 'pl1');
                expect(pl1?.personIds).toEqual(['d2']);
                expect(pl1?.done ?? []).toEqual([]);
                expect(packet.persons.added.concat(packet.persons.changed).some(p => p.id === 'l1')).toBe(false);
                expect(packet.lineageOverrides?.founders?.added).toEqual(['d2']);
            }
        });
    }

    it('the preview counts them; a packet applied before has no effect', () => {
        const before = base();
        const packet = buildProtectedChangePacket(before, changed(before), 'initials', { baseExportId: 'x1' }, YEAR);
        const file = protectForOutput(before, 'initials', 'share', { year: YEAR });
        const summary = summarizeChangePacket(file, packet, file);
        expect(summary).toMatchObject({ houseCount: 1, lineageCount: 2, listCount: 2, hasEffect: true });
        const applied = applyPacketOntoData(file, packet, file);
        expect(summarizeChangePacket(applied, packet, file).hasEffect).toBe(false);
    });

    it('a list changed and one deleted, a correction taken back: applied as such, the recipient\'s own kept', () => {
        const before = changed(base());
        const after = structuredClone(before);
        after.personLists = [{ ...after.personLists![0], name: 'To ask', personIds: ['d2'] as never }];
        after.lineageOverrides = { founders: ['d2'] };
        const packet = buildChangePacket(before, after, { baseExportId: 'x1' });
        expect(packet.personLists).toMatchObject({ changed: [{ id: 'pl1' }], removedIds: ['pl2'] });
        expect(packet.lineageOverrides).toEqual({ founders: { added: [], removed: ['l1'] } });
        // The recipient made a list and a correction of its own meanwhile.
        const mine = structuredClone(before);
        mine.personLists = [...mine.personLists!, { id: 'pl9', name: 'Mine', dynamic: false, personIds: [], sort: 'manual', updated: '2026-06-02T10:00:00Z' }];
        mine.lineageOverrides = { founders: ['d2', 'l1'], notCarriers: ['d1'] };
        const out = applyPacketOntoData(mine, packet, before);
        expect(out.personLists?.map(l => [l.id, l.name])).toEqual([['pl1', 'To ask'], ['pl9', 'Mine']]);
        expect(out.lineageOverrides).toEqual({ founders: ['d2'], notCarriers: ['d1'] });
    });

    it('a house\'s location kept home stays at the recipient when the sender renames the house', () => {
        const before = base();
        const after = changed(before);
        const packet = buildProtectedChangePacket(before, after, 'full', { baseExportId: 'x1' }, YEAR);
        const out = applyPacketOntoData(before, packet, protectForOutput(before, 'full', 'share', { year: YEAR }));
        expect(out.houses?.[HOUSE]).toMatchObject({ name: 'At the Mill', location: { lat: 50.1 }, hideLocation: true });
    });

    it('an older recipient: the packet without the new fields is what it reads, and applies without them', () => {
        const before = base();
        const packet = buildProtectedChangePacket(before, changed(before), 'initials', { baseExportId: 'x1' }, YEAR);
        const { houses: _h, lineageOverrides: _l, personLists: _p, ...older } = packet;
        expect(isChangePacket(older)).toBe(true);
        expect(() => applyChangePacket(protectForOutput(before, 'initials', 'share', { year: YEAR }), older)).not.toThrow();
    });
});
