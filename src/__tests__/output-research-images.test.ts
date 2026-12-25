/** The research's images in an output (B094): what is missing, and an output's sources without the marks of a held image. */
import { describe, expect, it } from 'vitest';
import { applyOutputImages, missingImageKeys, withOutputImages } from '../output-research-images.js';
import type { Source, SourceExcerpt, StromData } from '../types.js';

const img = (clip: string): SourceExcerpt => ({ clip, dataUrl: `data:image/jpeg;base64,${clip}` }) as SourceExcerpt;
const src = (id: string, more: Partial<Source> = {}): Source => ({ id, title: id, ...more }) as Source;
const tree = (sources: Source[]): StromData =>
    ({ persons: {}, partnerships: {}, sources: Object.fromEntries(sources.map(s => [s.id, s])) }) as unknown as StromData;

describe('the research images of an output', () => {
    it('counts the held images neither in the file nor loaded', () => {
        const a = src('a', { imageHeld: 'scope', heldClips: ['c1', 'c2', 'c3'], excerpts: [img('c1')] } as Partial<Source>);
        expect([...missingImageKeys([a, src('b')], { a: [img('c2')] })]).toEqual(['a|c3']);
        expect(missingImageKeys([a], null).size).toBe(2);
    });

    it('puts the images in and leaves no mark, whether the image came or not', () => {
        const data = tree([
            src('a', { imageHeld: 'scope', heldClips: ['c1', 'c2'], excerpts: [img('c1')] } as Partial<Source>),
            src('b', { imageHeld: 'scope', heldClips: ['c9'] } as Partial<Source>),
        ]);
        const before = structuredClone(data);
        const out = withOutputImages(data, { a: [img('c1'), img('c2')] });
        expect(out.sources!.a.excerpts!.map(e => e.clip)).toEqual(['c1', 'c2']);
        expect(JSON.stringify(out)).not.toMatch(/imageHeld|heldClips/);
        // The tree itself stays as it is: a loaded image is no edit.
        expect(data).toEqual(before);
    });

    it('changes an output’s own copy in place', () => {
        const data = tree([src('a', { imageHeld: 'scope', heldClips: ['c1'] } as Partial<Source>)]);
        expect(applyOutputImages(data, null)).toBe(data);
        expect(data.sources!.a).toEqual({ id: 'a', title: 'a' });
    });
});
