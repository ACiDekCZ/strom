/**
 * What a gift takes from the research besides the tree (1220): the source
 * images the research left out of its file (`Source.imageHeld`), put into the
 * package's sources. The package never has a research: its sources carry no
 * mark of an image held there, whether the image came or not.
 *
 * Pure of the DOM: the images the app keeps from the research are read from
 * research-images.ts (its cache, primed by the caller); the loading of the rest
 * is the window's (research-images-ui.ts).
 */

import type { Source, SourceExcerpt, StromData } from './types.js';
import { pendingClips, sourceRefOf, storedImagesOf, type MissingList } from './research-images.js';

/**
 * The sources of a package's protected data whose image is (partly) only in the research, or that the app keeps
 * images of from it: the package's protection has already taken the sources only a protected living person cited,
 * so what is here may go out. Each source once (the tree's cut and the cut by blood may both have it).
 */
export function giftHeldSources(datas: readonly StromData[], treeId: string | null | undefined): Source[] {
    const out = new Map<string, Source>();
    for (const data of datas) {
        for (const src of Object.values(data.sources ?? {})) {
            if (!src || out.has(src.id)) continue;
            if (src.imageHeld || storedImagesOf(treeId, src).length > 0) out.set(src.id, src);
        }
    }
    return [...out.values()];
}

/** The research's images of a package's sources, as the guide offers them. */
export interface GiftResearchImages {
    /** Images the app keeps from the research already (loaded earlier). */
    stored: number;
    storedBytes: number;
    /** Images only in the research that could be loaded while it runs. */
    pending: number;
    /** Their approximate size from the research's list (0: not known yet). */
    pendingBytes: number;
}

/**
 * How many of the research's images the package's sources could take, and how heavy they are. The size of those
 * only in the research comes from its list of what it left out (`list`, per source), a source it does not name at
 * the average of those it does.
 */
export function giftResearchImages(
    sources: readonly Source[], treeId: string | null | undefined, head?: string, list?: MissingList | null,
): GiftResearchImages {
    const out: GiftResearchImages = { stored: 0, storedBytes: 0, pending: 0, pendingBytes: 0 };
    const known = new Map((list?.sources ?? []).map(s => [s.source, s]));
    const perClip: number[] = [];
    let unknownClips = 0;
    for (const src of sources) {
        const stored = storedImagesOf(treeId, src);
        out.stored += stored.length;
        out.storedBytes += stored.reduce((n, r) => n + (r.excerpt.sizeBytes || 0), 0);
        const pending = pendingClips(treeId, src, head);
        if (!pending.length) continue;
        out.pending += pending.length;
        const entry = known.get(sourceRefOf(src) ?? '');
        if (entry && entry.bytes > 0) {
            const each = entry.bytes / Math.max(1, entry.clips.length || pending.length);
            out.pendingBytes += each * pending.length;
            perClip.push(each);
        } else unknownClips += pending.length;
    }
    if (list && unknownClips && perClip.length) out.pendingBytes += unknownClips * (perClip.reduce((a, b) => a + b, 0) / perClip.length);
    out.pendingBytes = Math.round(out.pendingBytes);
    return out;
}

/**
 * The package's sources with the research's images put in (`excerpts` by source id, those the source has already
 * left out) and without any mark of an image held in the research (`imageHeld`, `heldClips`): the package has no
 * research, so a source whose image did not come is a source without an image. Mutates `data`.
 */
export function applyGiftResearchImages(data: StromData, excerpts: Readonly<Record<string, readonly SourceExcerpt[]>> | null | undefined): StromData {
    for (const src of Object.values(data.sources ?? {})) {
        if (!src) continue;
        const extra = excerpts?.[src.id] ?? [];
        if (extra.length) {
            const have = new Set((src.excerpts ?? []).map(e => e.clip).filter(Boolean));
            const add = extra.filter(e => !e.clip || !have.has(e.clip));
            if (add.length) src.excerpts = [...(src.excerpts ?? []), ...structuredClone(add)];
        }
        delete src.imageHeld;
        delete src.heldClips;
    }
    return data;
}
