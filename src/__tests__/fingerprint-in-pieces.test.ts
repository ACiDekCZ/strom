import { describe, it, expect } from 'vitest';
import { contentFingerprint, contentFingerprintSteps } from '../research-link.js';
import { runToEnd } from '../steps.js';
import type { StromData } from '../types.js';

/** The fingerprint's definition on the whole text at once: length and the two FNV-1a numbers. */
function ofWholeText(text: string): string {
    const fnv = (seed: number): string => {
        let h = seed;
        for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
        return (h >>> 0).toString(36);
    };
    return `v2-${text.length.toString(36)}-${fnv(0x811c9dc5)}-${fnv(0x01000193)}`;
}

function tree(people: number, note: string): StromData {
    const persons: Record<string, unknown> = {};
    for (let i = 0; i < people; i++) {
        persons[`p${i} "é😀`] = { id: `p${i}`, firstName: 'Anna', lastName: `Vymyšlená${i}`, gender: 'female', isPlaceholder: false,
            notes: `${note} ${i} \\ "q" \n😀 e\u0301 漢`, partnerships: [], parentIds: [], childIds: [], left: undefined };
    }
    return { version: 1, persons, partnerships: { u1: { id: 'u1' } }, sources: {} } as unknown as StromData;
}

const textOf = (d: StromData): string => JSON.stringify([d.persons, d.partnerships, d.sources ?? null, null, null]);

describe('the fingerprint of a tree read record by record', () => {
    it('is that of the whole text, for a small tree, one without records and one past what is kept together', () => {
        const long = 'Poznámka delší než jméno. '.repeat(40);
        const large = tree(18000, long);
        expect(textOf(large).length).toBeGreaterThan(16 * 1024 * 1024);
        for (const data of [tree(0, ''), tree(3, 'x'), large]) {
            const expected = ofWholeText(textOf(data));
            expect(contentFingerprint(data)).toBe(expected);
            expect(runToEnd(contentFingerprintSteps(data))).toBe(expected);
        }
    });

    it('tells a change of one letter in a large tree', () => {
        const data = tree(18000, 'Poznámka delší než jméno. '.repeat(40));
        const before = contentFingerprint(data);
        (Object.values(data.persons)[17999] as { lastName: string }).lastName = 'Jiná';
        expect(contentFingerprint(data)).not.toBe(before);
    });
});
