/**
 * The export dialog's estimate measured in parts (contentBytesSteps): the same numbers as the JSON of the whole,
 * for a tree small enough to be one part and for one cut in several.
 */
import { describe, expect, it } from 'vitest';
import { applyContentOptions, contentBytesSteps } from '../privacy.js';
import { runToEnd } from '../steps.js';
import type { Person, PersonId, StromData } from '../types.js';

const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;

function tree(people: number, sourced: boolean): StromData {
    const persons: Record<string, unknown> = {};
    for (let i = 0; i < people; i++) {
        persons[`p${i}`] = {
            id: `p${i}`, firstName: 'Žofka', lastName: `Šípková ${i}`, gender: 'female', isPlaceholder: false,
            partnerships: [], parentIds: [], childIds: [], birthDate: String(1700 + i % 200),
            ...(i % 3 ? {} : { notes: 'poznámka 🌳' }), ...(sourced && i % 2 ? { sourceIds: [`s${i}`] } : {}),
        };
    }
    const sources = Object.fromEntries(Array.from({ length: sourced ? people : 0 }, (_, i) => [`s${i}`, { id: `s${i}`, title: `Matrika č. ${i}` }]));
    return { version: 11, persons, partnerships: {}, ...(sourced ? { sources } : {}) } as unknown as StromData;
}

describe('the size of an export by its content', () => {
    for (const people of [0, 3, 1000, 1001, 2500]) for (const sourced of [true, false]) {
        it(`${people} people, ${sourced ? 'with' : 'without'} sources`, () => {
            const data = tree(people, sourced);
            const all = Object.values(data.persons) as Person[];
            const got = runToEnd(contentBytesSteps(data));
            expect(got.base).toBe(bytes(applyContentOptions(data, { photos: false, attachments: false, notes: false, sources: false })));
            expect(got.notes).toBe(bytes(all.filter(p => p.notes).map(p => p.notes)));
            expect(got.sources).toBe(bytes([data.sources ?? null, ...all.filter(p => p.sourceIds).map(p => p.sourceIds)]));
            expect(data.persons['p0' as PersonId]?.notes).toBe(people ? 'poznámka 🌳' : undefined);
        });
    }
});
