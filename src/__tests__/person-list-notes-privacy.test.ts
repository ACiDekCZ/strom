/**
 * The notes of a list of people (spec 189 U3) under the protection of the
 * living: a list's note on a protected living person goes as her own notes
 * go, and a highlight's note names her as the output does (by name or by her
 * number), for every kind of output through protectForOutput; without notes
 * (applyContentOptions, stripNotes) no list note goes at all. The deceased's
 * notes stay as their own notes stay. Fixed clock.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyContentOptions, applyLivingPrivacy, stripNotes, type PrivacyMode } from '../privacy.js';
import type { PersonId, StromData } from '../types.js';
import { OUTPUT_STEPS, protectForOutput, type OutputKind } from '../output-privacy.js';
import { buildProtectedChangePacket } from '../share-diff.js';

const NOW = new Date('2026-06-15T12:00:00Z');
const YEAR = 2026;
const GIVEN = 'Ysolde';
const SURNAME = 'Quillfeather';
/** Her note in the list: no name in it, so only its own words find it. */
const HER_NOTE = 'Kestrel ring under the floorboards';
const HIS_NOTE = 'Fought at the river in 1916';
const KINDS = Object.keys(OUTPUT_STEPS) as OutputKind[];
const PROTECTED: PrivacyMode[] = ['initials', 'anonymous', 'minimal', 'omit'];

/** Orvald † 1970 and his daughter Ysolde (living, b. 1990), both on a highlighting list with notes. */
function tree(lists = true): StromData {
    const p = { isPlaceholder: false, partnerships: [] as string[], parentIds: [] as string[], childIds: [] as string[] };
    return {
        version: 32,
        persons: {
            d1: { ...p, id: 'd1', firstName: 'Orvald', lastName: 'Tarnweck', gender: 'male', birthDate: '1900', deathDate: '1970', childIds: ['l1'], refn: 'P0001', notes: 'His own note' },
            l1: { ...p, id: 'l1', firstName: GIVEN, lastName: SURNAME, gender: 'female', birthDate: '1990-04-12', parentIds: ['d1'], refn: 'P0004', notes: 'Her own note' },
        },
        partnerships: {},
        ...(lists ? {
            personLists: [{
                id: 'L1', name: 'Letters', dynamic: false, sort: 'manual', personIds: ['d1', 'l1'], updated: '2026-06-01T10:00:00Z',
                alert: { on: true, symbol: { t: 'emoji', v: '✉️' }, note: `Ask ${GIVEN} ${SURNAME} (P0004) about the letters`, where: { card: true, table: true }, gift: true },
                personNotes: [{ person: 'd1', note: HIS_NOTE }, { person: 'l1', note: HER_NOTE }],
            }],
        } : {}),
    } as unknown as StromData;
}

const listsOf = (data: StromData): string => JSON.stringify(data.personLists ?? []);

describe('the notes of a list of people under the protection of the living (spec 189 U3)', () => {
    beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
    afterAll(() => { vi.useRealTimers(); });

    it('the tree holds both notes and her name in the highlight (the test reads them)', () => {
        const lists = listsOf(tree());
        for (const s of [HER_NOTE, HIS_NOTE, GIVEN, SURNAME, 'P0004']) expect(lists).toContain(s);
    });

    for (const kind of KINDS) {
        describe(kind, () => {
            for (const mode of PROTECTED) {
                it(mode, () => {
                    const out = protectForOutput(tree(), mode, kind, { year: YEAR });
                    const lists = listsOf(out);
                    // "Minimal" keeps the surname of the living, on her card too.
                    const hidden = mode === 'minimal' ? [HER_NOTE, GIVEN, 'P0004'] : [HER_NOTE, GIVEN, SURNAME, 'P0004'];
                    for (const s of hidden) expect(lists, `${kind} ${mode}: ${s}`).not.toContain(s);
                    // His note stays as his own notes do (a list still in the output).
                    const list = out.personLists?.find(l => l.id === 'L1');
                    if (list) {
                        expect(list.personNotes, `${kind} ${mode}`).toEqual([{ person: 'd1', note: HIS_NOTE }]);
                        expect(list.alert?.note, `${kind} ${mode}`).toContain('about the letters');
                    }
                });
            }

            it('full: the notes as they are', () => {
                const out = protectForOutput(tree(), 'full', kind, { year: YEAR });
                expect(out.personLists).toEqual(tree().personLists);
            });
        });
    }

    it('the source tree is untouched', () => {
        const data = tree();
        protectForOutput(data, 'initials', 'html', { year: YEAR });
        expect(data).toEqual(tree());
    });

    it('a share\'s change packet carries neither her note nor her name in the highlight', () => {
        for (const mode of PROTECTED) {
            const packet = JSON.stringify(buildProtectedChangePacket(tree(false), tree(), mode, { baseExportId: 'x1' }, YEAR));
            expect(packet, mode).toContain('L1');
            for (const s of mode === 'minimal' ? [HER_NOTE, GIVEN, 'P0004'] : [HER_NOTE, GIVEN, SURNAME, 'P0004']) expect(packet, `${mode}: ${s}`).not.toContain(s);
        }
    });

    it('a person kept in full (spec 179) keeps her note', () => {
        const out = protectForOutput(tree(), 'initials', 'share', { year: YEAR, keepFull: new Set(['l1' as PersonId]) });
        expect(listsOf(out)).toContain(HER_NOTE);
    });

    it('a gift: her note as her mask says, the deceased\'s as their choice says', () => {
        const mask = { birthDates: true, addresses: true, contacts: true, photos: true, religion: true, sources: true };
        const shown = (notes: boolean) => listsOf(protectForOutput(tree(), 'initials', 'gift', {
            year: YEAR, gift: { fullIds: ['l1' as PersonId], sensitive: { ...mask, notes } },
        }));
        expect(shown(true)).toContain(HER_NOTE);
        expect(shown(false)).not.toContain(HER_NOTE);
        const dead = (notes: boolean) => listsOf(applyLivingPrivacy(tree(), 'initials', YEAR, { dead: { causes: true, sources: true, notes } }));
        expect(dead(true)).toContain(HIS_NOTE);
        expect(dead(false)).not.toContain(HIS_NOTE);
    });

    it('a house page: the notes of people named as the living go with them', () => {
        const out = protectForOutput(tree(), 'initials', 'housePage', {
            year: YEAR, recentNamed: { isRecent: id => id === 'd1', label: 'Living person' },
        });
        expect(listsOf(out)).not.toContain(HIS_NOTE);
    });

    it('without notes (the content choice, stripNotes): no note of a list goes, under any mode', () => {
        for (const mode of ['full', ...PROTECTED] as PrivacyMode[]) {
            const out = applyContentOptions(protectForOutput(tree(), mode, 'html', { year: YEAR }), { photos: true, attachments: true, notes: false, sources: true });
            const list = out.personLists?.find(l => l.id === 'L1');
            expect(list?.personNotes, mode).toBeUndefined();
            expect(list?.alert, mode).toBeDefined();
            expect(list?.alert?.note, mode).toBeUndefined();
        }
        const bare = stripNotes(tree());
        expect(listsOf(bare)).not.toContain(HER_NOTE);
        expect(listsOf(bare)).not.toContain(HIS_NOTE);
        expect(bare.personLists?.[0].alert?.symbol).toEqual({ t: 'emoji', v: '✉️' });
        // Pure.
        expect(listsOf(tree())).toContain(HER_NOTE);
    });
});
