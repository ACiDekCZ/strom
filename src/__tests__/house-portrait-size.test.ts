/**
 * A house's portrait is saved larger than a person's (spec 145 T30): up to
 * 1200 px (as an excerpt of a scan), as many pixels as its frame covers,
 * never below 256; a person's portrait stays 256 px.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { compressPhoto, housePortraitSide, HOUSE_PORTRAIT_MAX_SIDE, PHOTO_SIZE, PHOTO_QUALITY, portraitSourcePixels, defaultPortraitCrop } from '../photo.js';
import { EXCERPT_MAX_SIDE, EXCERPT_QUALITY } from '../excerpts.js';

/** compressPhoto over a stubbed bitmap of `w` × `h`: the canvas's side and what was drawn. */
async function compressed(w: number, h: number, opts?: { house?: boolean }): Promise<{ side: number; drawn: number[]; quality: unknown }> {
    const canvas = { width: 0, height: 0, quality: undefined as unknown, drawn: [] as number[] };
    vi.stubGlobal('createImageBitmap', async () => ({ width: w, height: h, close: () => {} }));
    vi.stubGlobal('document', {
        createElement: () => ({
            set width(v: number) { canvas.width = v; },
            get width() { return canvas.width; },
            set height(v: number) { canvas.height = v; },
            get height() { return canvas.height; },
            getContext: () => ({ drawImage: (_b: unknown, ...args: number[]) => { canvas.drawn = args; } }),
            toDataURL: (_t: string, q: unknown) => { canvas.quality = q; return 'data:image/jpeg;base64,AA=='; },
        }),
    });
    await compressPhoto(new File([new Uint8Array([1])], 'x.jpg', { type: 'image/jpeg' }), opts);
    expect(canvas.width).toBe(canvas.height);
    return { side: canvas.width, drawn: canvas.drawn, quality: canvas.quality };
}

describe('house portrait size (spec 145 T30)', () => {
    afterEach(() => { vi.unstubAllGlobals(); });

    it('is the excerpt size and quality; a person keeps 256', () => {
        expect(HOUSE_PORTRAIT_MAX_SIDE).toBe(EXCERPT_MAX_SIDE);
        expect(PHOTO_QUALITY).toBe(EXCERPT_QUALITY);
        expect(PHOTO_SIZE).toBe(256);
    });

    it('takes the pixels under the frame, between 256 and 1200', () => {
        expect(housePortraitSide(4000)).toBe(1200);
        expect(housePortraitSide(1200)).toBe(1200);
        expect(housePortraitSide(900.4)).toBe(900);
        expect(housePortraitSide(256)).toBe(256);
        expect(housePortraitSide(120)).toBe(256);
        expect(housePortraitSide(Number.NaN)).toBe(256);
    });

    it('a 4000 × 3000 photo cut whole: long side 1200', () => {
        const crop = defaultPortraitCrop(4000, 3000);
        expect(housePortraitSide(portraitSourcePixels(crop, 4000, 3000))).toBe(1200);
    });

    it('compressPhoto: a house 1200 px from a large photo, a person 256 px', async () => {
        const house = await compressed(4000, 3000, { house: true });
        expect(house.side).toBe(1200);
        expect(house.drawn).toEqual([500, 0, 3000, 3000, 0, 0, 1200, 1200]);
        expect(house.quality).toBe(PHOTO_QUALITY);
        const person = await compressed(4000, 3000);
        expect(person.side).toBe(256);
        expect(person.drawn).toEqual([500, 0, 3000, 3000, 0, 0, 256, 256]);
    });

    it('compressPhoto: a house from a small picture is not upscaled', async () => {
        expect((await compressed(512, 384, { house: true })).side).toBe(384);
        expect((await compressed(200, 150, { house: true })).side).toBe(256);
    });
});
