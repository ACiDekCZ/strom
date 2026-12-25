/** The research's images and Share (B094): no mark of an image held in the research goes out, and none is ever a change. */
import { describe, expect, it } from 'vitest';
import { applyPacketOntoData, buildProtectedChangePacket, isEmptyPacket } from '../share-diff.js';
import { withOutputImages } from '../output-research-images.js';
import type { SourceExcerpt, StromData } from '../types.js';

const YEAR = 2026;
const img = (clip: string): SourceExcerpt => ({ id: `e-${clip}`, clip, dataUrl: `data:image/jpeg;base64,${clip}` }) as SourceExcerpt;
const tree = (more: Record<string, unknown> = {}): StromData => ({
    persons: { karel: { id: 'karel', firstName: 'Karel', lastName: 'Zkouška', gender: 'male', partnerships: [], parentIds: [], childIds: [], birthDate: '1850', deathDate: '1910', birthSourceIds: ['s'] } },
    partnerships: {},
    sources: { s: { id: 's', title: 'Matrika', imageHeld: 'scope', heldClips: ['c1', 'c2'], ...more } },
}) as unknown as StromData;
const packet = (base: StromData, current: StromData, addedWhole = false) =>
    buildProtectedChangePacket(base, current, 'full', { baseExportId: 'x' }, YEAR, { addedWhole });

describe('the marks of held images and only the changes', () => {
    it.each([['the shared file had none', withOutputImages(tree())], ['an older shared file had them', tree()]])('no change when %s', (_n, base) => {
        expect(isEmptyPacket(packet(base, tree()))).toBe(true);
        expect(isEmptyPacket(packet(base, tree({ heldClips: ['c1'] })))).toBe(true);
    });

    it('a source changed otherwise goes without them', () => {
        const p = packet(withOutputImages(tree()), tree({ title: 'Matrika narozených' }));
        expect(p.sources.changed).toHaveLength(1);
        expect(JSON.stringify(p)).not.toMatch(/imageHeld|heldClips/);
    });

    it('a reply leaves the owner’s marks, whether the share had them or not', () => {
        for (const base of [tree(), withOutputImages(tree())]) {
            const reply = packet(base, withOutputImages(tree({ title: 'Oprava' })), true);
            const got = applyPacketOntoData(tree(), reply, base).sources!.s;
            expect(got).toMatchObject({ title: 'Oprava', imageHeld: 'scope', heldClips: ['c1', 'c2'] });
        }
    });

    it('why the images themselves do not go: the next file of changes would take them away from the relative', () => {
        const shared = withOutputImages(tree(), { s: [img('c1')] });
        const next = packet(shared, tree());
        expect(isEmptyPacket(next)).toBe(false);
        expect(applyPacketOntoData(shared, next, shared).sources!.s.excerpts ?? []).toEqual([]);
    });
});
