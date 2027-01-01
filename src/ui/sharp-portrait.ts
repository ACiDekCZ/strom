/**
 * The portrait on a person's page while its photo stays in the research
 * (spec 160 K5.2): its small picture is made for cards, and on a fine display
 * the page's square is larger than it. The research's larger preview is then
 * laid over it, only shown (never the tree's image, never kept). The photo
 * itself still comes only once it is opened.
 */

import { IMAGE_PLACEHOLDER, POOL_REF_ATTR, remoteThumbSha } from '../image-ref.js';
import { REMOTE_THUMB_PX } from '../research-image-refs.js';
import { loadLargeRemoteThumb } from '../remote-thumbs.js';

/** Previews of the people seen last, shown at once when the page is drawn again. */
const KEPT = 8;
/** Drawn larger than it is by less than this is not seen. */
const SOFT_FROM = 1.1;

const kept = new Map<string, string>();

function keep(sha: string, blob: Blob): string {
    const url = URL.createObjectURL(blob);
    kept.set(sha, url);
    for (const [old, gone] of kept) {
        if (kept.size <= KEPT) break;
        kept.delete(old);
        URL.revokeObjectURL(gone);
    }
    return url;
}

/**
 * Is a preview of `w` × `h` px too small for a square filled by it at `box` CSS px and this display? One smaller than
 * the previews are made is the whole photo: nothing larger is to be had.
 */
export function portraitIsSoft(w: number, h: number, box: { width: number; height: number }, ratio: number): boolean {
    if (!w || !h || Math.max(w, h) < REMOTE_THUMB_PX) return false;
    return Math.max(box.width * ratio / w, box.height * ratio / h) >= SOFT_FROM;
}

/** Lay the larger preview over the portrait in `root` once its small one shows and is too small for this display. */
export function sharpenPortrait(root: Element): void {
    const img = root.querySelector<HTMLImageElement>(`.pp-portrait .pp-photo[${POOL_REF_ATTR}^="s:"]`);
    const key = img?.getAttribute(POOL_REF_ATTR) ?? '';
    const sha = remoteThumbSha(key);
    if (!img || !sha) return;
    const here = (): boolean => img.isConnected && img.getAttribute(POOL_REF_ATTR) === key;
    const over = (url: string): void => {
        const sharp = document.createElement('img');
        sharp.className = 'pp-photo pp-photo--sharp';
        sharp.alt = '';
        sharp.src = url;
        // In once it can be drawn: the small one stays seen until then.
        void sharp.decode().then(() => { if (here()) img.after(sharp); }, () => { /* the small one stays */ });
    };
    const known = kept.get(sha);
    if (known) { over(known); return; }
    const look = (): void => {
        if (img.getAttribute('src') === IMAGE_PLACEHOLDER) return;
        img.removeEventListener('load', look);
        if (!here() || !portraitIsSoft(img.naturalWidth, img.naturalHeight, img.getBoundingClientRect(), window.devicePixelRatio || 1)) return;
        void loadLargeRemoteThumb(sha, here).then(blob => { if (blob && here()) over(kept.get(sha) ?? keep(sha, blob)); });
    };
    img.addEventListener('load', look);
    if (img.complete && img.naturalWidth) look();
}
