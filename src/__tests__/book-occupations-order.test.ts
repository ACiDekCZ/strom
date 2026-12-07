/**
 * Occupations and homes in the book in the order of their dates (K068 b):
 * entered as 1790, 1805, 1778, 1797 and one undated, the person's facts
 * read 1778, 1790, 1797, 1805 and the undated last; places of living the
 * same. Invented data.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildFamilyBook } from '../book.js';
import { defaultBookOptions } from '../book-options.js';
import type { StromData } from '../types.js';

const NOW = new Date('2026-06-15T12:00:00Z');

function tree(): StromData {
    const base = { isPlaceholder: false, partnerships: [] as string[], parentIds: [] as string[], childIds: [] as string[] };
    return {
        version: 28,
        persons: {
            ov: {
                ...base, id: 'ov', firstName: 'Orvald', lastName: 'Brennick', gender: 'male', birthDate: '1765', deathDate: '1830',
                partnerships: ['u1'], childIds: ['ch'],
                events: [
                    { id: 'e1', type: 'occupation', date: '1790', note: 'weaver' },
                    { id: 'e2', type: 'occupation', note: 'pensioner' },
                    { id: 'e3', type: 'occupation', date: '1805', note: 'reeve' },
                    { id: 'e4', type: 'occupation', date: '1778', note: 'farmhand' },
                    { id: 'e5', type: 'occupation', date: '1797', note: 'cottager' },
                    { id: 'r1', type: 'residence', date: '1800', place: 'Lowmere' },
                    { id: 'r2', type: 'residence', place: 'Fennick' },
                    { id: 'r3', type: 'residence', date: '1785', place: 'Asterholt' },
                ],
            },
            wf: { ...base, id: 'wf', firstName: 'Ysolde', lastName: 'Marrow', gender: 'female', birthDate: '1770', deathDate: '1840', partnerships: ['u1'], childIds: ['ch'] },
            ch: { ...base, id: 'ch', firstName: 'Tamsin', lastName: 'Brennick', gender: 'female', birthDate: '1795', deathDate: '1860', parentIds: ['ov', 'wf'] },
        },
        partnerships: {
            u1: { id: 'u1', person1Id: 'ov', person2Id: 'wf', status: 'married', startDate: '1792', childIds: ['ch'] },
        },
    } as unknown as StromData;
}

/** The text without tags and source marks' markup. */
const text = (html: string) => html.replace(/<[^>]+>/g, '');

describe('occupations and homes in the book by their dates (K068 b)', () => {
    beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
    afterAll(() => { vi.useRealTimers(); });

    it('the undated last, whatever order they were entered in', () => {
        const html = text(buildFamilyBook(tree(), { ...defaultBookOptions('en'), selection: { kind: 'tree' }, privacy: 'full' }, { now: NOW, dateLabel: 'x', treeName: 'Tree' }));
        expect(html).toContain('farmhand (1778), weaver (1790), cottager (1797), reeve (1805), pensioner');
        expect(html).toContain('Asterholt (1785), Lowmere (1800), Fennick');
    });
});
