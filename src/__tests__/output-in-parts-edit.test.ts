/**
 * An export made in parts while the tree is edited: the file is the tree before the edit or after it, whole, never
 * half of each — in the protection of the living and in the choice of the content after it alike.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

/** What happens in the n-th pause; every step of a run in parts pauses here. */
const hooks = vi.hoisted(() => ({ at: -1, n: 0, run: (() => undefined) as () => void }));
vi.mock('../ui/in-parts.js', async original => {
    const real = await original<typeof import('../ui/in-parts.js')>();
    const pause = async (): Promise<void> => { if (hooks.n++ === hooks.at) hooks.run(); };
    return {
        ...real,
        pauseWhenLong: () => pause,
        runInParts: async <T>(steps: Generator<unknown, T, void>): Promise<T> => {
            for (;;) { const r = steps.next(); if (r.done) return r.value; await pause(); }
        },
    };
});

import { outputInParts } from '../protect-in-parts.js';
import { protectForOutput } from '../output-privacy.js';
import { applyContentOptions, type PrivacyMode } from '../privacy.js';
import { bigTree } from './helpers/big-tree.js';
import type { StromData } from '../types.js';

const CONTENT = { photos: false, attachments: false, notes: true, sources: true };
const atOnce = (d: StromData, mode: PrivacyMode): string => JSON.stringify(applyContentOptions(protectForOutput(d, mode, 'html'), CONTENT));

/** One edit of two records far apart: the first and the last person, one of them alive from now on. */
function edit(d: StromData): void {
    const people = Object.values(d.persons);
    people[0].firstName = 'Změněná';
    people[0].birthDate = '2010';
    delete people[0].deathDate;
    people[people.length - 1].firstName = 'Změněný';
}

afterEach(() => { hooks.at = -1; hooks.n = 0; });

describe('an export in parts with an edit meanwhile', () => {
    for (const mode of ['full', 'initials', 'omit'] as PrivacyMode[]) {
        it(`${mode}: the tree before the edit or after it, at each pause`, async () => {
            const make = (): StromData => structuredClone(bigTree(3000, 7));
            const before = atOnce(make(), mode);
            const edited = make(); edit(edited);
            const after = atOnce(edited, mode);
            expect(after).not.toBe(before);
            hooks.n = 0;
            expect(JSON.stringify(await outputInParts(() => 0, make(), mode, 'html', {}, CONTENT))).toBe(before);
            const pauses = hooks.n;
            expect(pauses).toBeGreaterThan(8);
            for (let at = 0; at < pauses; at++) {
                const data = make();
                let revision = 0;
                hooks.n = 0; hooks.at = at; hooks.run = () => { edit(data); revision++; };
                const out = JSON.stringify(await outputInParts(() => revision, data, mode, 'html', {}, CONTENT));
                // Edited before the output was done: it is the tree as it is now.
                expect(out === after || at === pauses - 1 && out === before, `pause ${at} of ${pauses}`).toBe(true);
            }
        }, 60_000);
    }
});
