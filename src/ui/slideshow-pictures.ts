/**
 * The photos of a running slideshow (spec 056 §7, §9): read and decoded
 * before their turn, only the current one and the next kept, so a show of
 * hundreds of large photos holds two of them. What the show does with one
 * that does not come is slideshow.ts.
 */

import { imageLoads } from '../image-loads.js';
import { imageUrl, remoteShaOf } from '../image-src.js';
import { ARCHIVE_PICTURE } from '../slideshow-items.js';
import { standInState } from './image-slot.js';

/** `awaited` = still on its way from the research to the tree; asked again when images arrive (refresh). */
export type ShowPictureState = 'loading' | 'awaited' | 'ready' | 'failed';

export interface ShowPicture {
    id: string;
    state: ShowPictureState;
    img: HTMLImageElement;
}

/** Reads a picture only the research has, by its hash; null = it cannot be had. */
export type ArchivePictureReader = (sha: string) => Promise<Blob | null>;

export class SlideshowPictures {
    private kept = new Map<string, ShowPicture>();

    /** `changed` is told when a kept picture is ready or failed. */
    constructor(private readonly changed: (picture: ShowPicture) => void, private readonly archive?: ArchivePictureReader) {}

    /** The picture of an item; read when it is not at hand yet. */
    take(id: string, src: string): ShowPicture {
        let picture = this.kept.get(id);
        if (!picture) {
            picture = { id, state: 'loading', img: new Image() };
            this.kept.set(id, picture);
            this.read(picture, src);
        }
        return picture;
    }

    /** Let go of all but these. */
    keep(ids: readonly string[]): void {
        for (const id of [...this.kept.keys()]) if (!ids.includes(id)) this.kept.delete(id);
    }

    /** Images arrived from the research, or did not: look again at those awaited. */
    refresh(srcOf: (id: string) => string | undefined): void {
        for (const picture of [...this.kept.values()]) {
            if (picture.state === 'awaited') this.read(picture, srcOf(picture.id) ?? '');
        }
    }

    private read(picture: ShowPicture, src: string): void {
        // One that stays in the research is asked for as its turn comes; its small picture is not shown large (spec 160 K5.2).
        const sha = remoteShaOf(src);
        const key = sha ? imageLoads.placeOfSha(sha) : null;
        if (key) imageLoads.want([key]);
        const wait = key ? (imageLoads.openState(key) === 'loading' ? 'loading' : 'failed') : standInState(src);
        if (wait === 'loading') {
            picture.state = 'awaited';
            return;
        }
        picture.state = 'loading';
        void (wait === 'failed' || !src ? Promise.resolve(false) : this.load(picture.img, src)).then(ok => {
            picture.state = ok ? 'ready' : 'failed';
            if (this.kept.get(picture.id) === picture) this.changed(picture);
        });
    }

    private async load(img: HTMLImageElement, src: string): Promise<boolean> {
        let own = '';
        try {
            let url: string;
            if (src.startsWith(ARCHIVE_PICTURE)) {
                const blob = await this.archive?.(src.slice(ARCHIVE_PICTURE.length));
                url = own = blob?.type.startsWith('image/') ? URL.createObjectURL(blob) : '';
            } else url = await imageUrl(src);
            if (!url) return false;
            img.alt = '';
            img.src = url;
            await img.decode();
            return img.naturalWidth > 0;
        } catch {
            return false;
        } finally {
            // The picture keeps its pixels; the bytes need no address any more.
            if (own) URL.revokeObjectURL(own);
        }
    }
}
