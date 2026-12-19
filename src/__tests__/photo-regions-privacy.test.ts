/**
 * Frames on pictures in protected outputs (Z1 of the 3.39.0 check): a frame or
 * a proposal naming a protected living person never leaves with its link —
 * under "Leave out the living" not at all, under the other modes as a frame
 * of someone not named. Every output kind × every protecting mode, a cut too.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrivacyMode } from '../privacy.js';
import { protectPhotoRegions } from '../privacy.js';
import type { PersonId, PhotoRegion, StromData } from '../types.js';
import { OUTPUT_STEPS, protectForOutput, type OutputKind } from '../output-privacy.js';
import { buildProtectedChangePacket } from '../share-diff.js';

const NOW = new Date('2026-06-15T12:00:00Z');
const YEAR = 2026;
const KINDS = Object.keys(OUTPUT_STEPS) as OutputKind[];
const MODES: PrivacyMode[] = ['initials', 'anonymous', 'minimal', 'omit'];
const IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

function tree(): StromData {
    const p = { isPlaceholder: false, partnerships: [] as string[], parentIds: [] as string[], childIds: [] as string[] };
    return {
        version: 32,
        persons: {
            d1: { ...p, id: 'd1', firstName: 'Orvald', lastName: 'Tarnweck', gender: 'male', birthDate: '1900', deathDate: '1970', childIds: ['l1', 'l2'] },
            l1: { ...p, id: 'l1', firstName: 'Ysolde', lastName: 'Quillfeather', gender: 'female', birthDate: '1990-04-12', parentIds: ['d1'] },
            l2: { ...p, id: 'l2', firstName: 'Orlaith', lastName: 'Vexmoor', gender: 'male', birthDate: '1992', parentIds: ['d1'] },
        },
        partnerships: {},
        media: {
            a1: {
                id: 'a1', fileName: 'family.png', mimeType: 'image/png', dataUrl: IMG, sizeBytes: 70, kind: 'photo',
                title: 'Orvald with family', places: [{ personId: 'd1' }],
                regions: [
                    { id: 'r1', x: 0.1, y: 0.1, w: 0.2, h: 0.2, kind: 'person', part: 'head', by: 'user', state: 'confirmed', personId: 'l1' },
                    { id: 'r2', x: 0.5, y: 0.1, w: 0.2, h: 0.2, kind: 'person', by: 'agent', state: 'proposal', suggestPersonId: 'l2' },
                    { id: 'r3', x: 0.1, y: 0.5, w: 0.2, h: 0.2, kind: 'person', by: 'user', state: 'confirmed', personId: 'd1' },
                ],
            },
        },
    } as unknown as StromData;
}

const regionsOf = (data: StromData): PhotoRegion[] => Object.values(data.media ?? {}).flatMap(a => a.regions ?? []);

function expectProtected(out: StromData, mode: PrivacyMode): void {
    const s = JSON.stringify(out);
    expect(s).not.toMatch(/"(personId|suggestPersonId)":"l[12]"/);
    const regions = regionsOf(out);
    const ids = regions.map(r => r.id);
    // The deceased's own frame stays as it was (the photo itself is the deceased's).
    expect(regions.find(r => r.id === 'r3')?.personId).toBe('d1');
    if (mode === 'omit') expect(ids.filter(id => id !== 'r3')).toEqual([]);
    else {
        expect(ids).toEqual(expect.arrayContaining(['r1', 'r2']));
        expect(regions.find(r => r.id === 'r1')?.personId).toBeUndefined();
        expect(regions.find(r => r.id === 'r2')?.suggestPersonId).toBeUndefined();
    }
}

describe('frames of the protected living in outputs (Z1)', () => {
    beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
    afterAll(() => { vi.useRealTimers(); });

    it('the unprotected output keeps every frame with its person', () => {
        const regions = regionsOf(protectForOutput(tree(), 'full', 'html', { year: YEAR }));
        expect(regions.map(r => r.personId ?? r.suggestPersonId)).toEqual(['l1', 'l2', 'd1']);
    });

    for (const kind of KINDS) for (const mode of MODES) {
        it(`${kind} · ${mode}`, () => {
            const out = protectForOutput(tree(), mode, kind, { year: YEAR });
            if (out.media) expectProtected(out, mode);
            else expect(JSON.stringify(out)).not.toContain('"regions"');
        });
        it(`${kind} · ${mode} · a cut`, () => {
            const whole = tree();
            const cut = structuredClone(whole);
            delete (cut.persons as Record<string, unknown>).l2;
            cut.persons['d1' as PersonId].childIds = ['l1' as PersonId];
            const out = protectForOutput(cut, mode, kind, { year: YEAR, whole });
            expect(JSON.stringify(out)).not.toMatch(/"(personId|suggestPersonId)":"l[12]"/);
        });
    }

    for (const mode of MODES) {
        it(`a change packet · ${mode}`, () => {
            const base = tree();
            const cur = structuredClone(base);
            cur.persons['d1' as PersonId].notes = 'changed';
            const pk = buildProtectedChangePacket(base, cur, mode, { exportId: 'e1', treeName: 'T' } as never, YEAR, { addedWhole: false });
            expect(JSON.stringify(pk)).not.toMatch(/"(personId|suggestPersonId)":"l[12]"/);
        });
    }

    it('protectPhotoRegions: drop takes the frame, otherwise only the person', () => {
        const kept = tree();
        protectPhotoRegions(kept, id => id !== 'd1', false);
        expect(regionsOf(kept).map(r => [r.id, r.personId ?? r.suggestPersonId ?? null])).toEqual([['r1', null], ['r2', null], ['r3', 'd1']]);
        const dropped = tree();
        protectPhotoRegions(dropped, id => id !== 'd1', true);
        expect(regionsOf(dropped).map(r => r.id)).toEqual(['r3']);
        const none = tree();
        protectPhotoRegions(none, () => true, true);
        expect(none.media?.a1.regions).toBeUndefined();
    });
});
