/**
 * The materials' previews stay small (1216): a tree file's tile and row show
 * its small copy (the pooled image's preview, as the tree's cards do),
 * decoded off the main thread; a research file made smaller here is decoded
 * by the browser straight at the preview's size where it can, without
 * stretching a turned photo. Invented bytes only.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { smallImgHtml } from '../ui/image-slot.js';
import { resizedBitmap, shownImageSize, shrinkSize } from '../material-thumbs.js';
import { IMAGE_PLACEHOLDER } from '../image-ref.js';

const REF = '\u0000sm:p:' + '3c'.repeat(20);

/** The head of a JPEG of `w` × `h` (as stored), with an EXIF orientation when given. */
function jpegHead(w: number, h: number, orientation?: number): Uint8Array<ArrayBuffer> {
    const bytes: number[] = [0xff, 0xd8];
    if (orientation) {
        const tiff = [0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0, 0, 0, 1, 0x00, orientation, 0, 0, 0, 0, 0, 0];
        const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
        bytes.push(0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 0xff, ...app1);
    }
    bytes.push(0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1);
    bytes.push(...new Array(64).fill(0));
    return new Uint8Array(bytes);
}

/** A stand-in ImageBitmap the stubbed createImageBitmap answers with. */
function bitmap(width: number, height: number) {
    return { width, height, close: vi.fn() } as unknown as ImageBitmap & { close: ReturnType<typeof vi.fn> };
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('a tree file\'s picture in the materials (1216)', () => {
    it('a pooled image is shown by its preview, decoded off the main thread', () => {
        const html = smallImgHtml(REF, true);
        expect(html).toContain(`data-pool-ref="${REF.slice(4)}@t"`);
        expect(html).toContain(`src="${IMAGE_PLACEHOLDER}"`);
        expect(html).toContain('loading="lazy"');
        expect(html).toContain('decoding="async"');
    });

    it('a data URL stays as it is; without lazy, no loading attribute', () => {
        const url = 'data:image/png;base64,iVBORw0KGgo=';
        const html = smallImgHtml(url);
        expect(html).toBe(`<img src="${url}" alt="" decoding="async">`);
    });
});

describe('a research file made smaller here (1216)', () => {
    it('the size: the shorter side at px, never larger than the image', () => {
        expect(shrinkSize(1600, 1200, 256)).toEqual({ w: 341, h: 256 });
        expect(shrinkSize(1200, 1600, 256)).toEqual({ w: 256, h: 341 });
        expect(shrinkSize(200, 100, 256)).toEqual({ w: 200, h: 100 });
    });

    it('the shown size from the head: a JPEG turned by its EXIF orientation', () => {
        expect(shownImageSize(jpegHead(1600, 1200))).toEqual({ w: 1600, h: 1200 });
        expect(shownImageSize(jpegHead(1600, 1200, 3))).toEqual({ w: 1600, h: 1200 });
        expect(shownImageSize(jpegHead(1600, 1200, 6))).toEqual({ w: 1200, h: 1600 });
        expect(shownImageSize(new Uint8Array([1, 2, 3]))).toBeNull();
    });

    it('decoded at the preview\'s size, only its shorter side asked for', async () => {
        const make = vi.fn(async () => bitmap(341, 256));
        vi.stubGlobal('createImageBitmap', make);
        const out = await resizedBitmap(new Blob([jpegHead(1600, 1200)], { type: 'image/jpeg' }), 256);
        expect(out?.width).toBe(341);
        expect(make).toHaveBeenCalledTimes(1);
        expect((make.mock.calls[0] as unknown[])[1]).toEqual({ resizeHeight: 256, resizeQuality: 'high' });
    });

    it('a turned JPEG asks for its shown shorter side', async () => {
        const make = vi.fn(async () => bitmap(256, 341));
        vi.stubGlobal('createImageBitmap', make);
        const out = await resizedBitmap(new Blob([jpegHead(1600, 1200, 6)], { type: 'image/jpeg' }), 256);
        expect(out?.height).toBe(341);
        expect((make.mock.calls[0] as unknown[])[1]).toEqual({ resizeWidth: 256, resizeQuality: 'high' });
    });

    it('an answer of another size (a turn the head did not tell) is let go: decoded whole by the caller', async () => {
        const wrong = bitmap(256, 192);
        vi.stubGlobal('createImageBitmap', vi.fn(async () => wrong));
        expect(await resizedBitmap(new Blob([jpegHead(1600, 1200)], { type: 'image/jpeg' }), 192 + 64)).toBeNull();
        expect(wrong.close).toHaveBeenCalled();
    });

    it('a browser that ignores the resize gives the whole image, scaled by the caller', async () => {
        vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap(1600, 1200)));
        const out = await resizedBitmap(new Blob([jpegHead(1600, 1200)], { type: 'image/jpeg' }), 256);
        expect(out?.width).toBe(1600);
    });

    it('an image small enough, or a head without its size: nothing asked here', async () => {
        const make = vi.fn(async () => bitmap(1, 1));
        vi.stubGlobal('createImageBitmap', make);
        expect(await resizedBitmap(new Blob([jpegHead(200, 150)], { type: 'image/jpeg' }), 256)).toBeNull();
        expect(await resizedBitmap(new Blob([new Uint8Array(16)], { type: 'image/jpeg' }), 256)).toBeNull();
        expect(make).not.toHaveBeenCalled();
    });
});
