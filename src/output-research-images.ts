/**
 * The research's source images in an output (B094): a file, a book, saved
 * pages or a gift takes the images the app keeps from the research and, while
 * the research runs, those loaded for it (research-images-ui.ts). An output
 * has no research: its sources never say an image is held there.
 *
 * Pure: no DOM, no storage. The sources an output takes images for are always
 * those its protection of the living left in it.
 */

import type { Source, SourceExcerpt, StromData } from './types.js';

/** Images by the source's id, as an output gets them. */
export type OutputExcerpts = Readonly<Record<string, readonly SourceExcerpt[]>>;

/**
 * The images of `sources` only in the research that the output does not get:
 * held there, neither in the tree's file nor among `excerpts`. Each as
 * "source|mark". A source without marks (nothing to load) has none.
 */
export function missingImageKeys(sources: Iterable<Source>, excerpts?: OutputExcerpts | null): Set<string> {
    const out = new Set<string>();
    for (const src of sources) {
        if (!src?.imageHeld || !src.heldClips?.length) continue;
        const have = new Set([...(src.excerpts ?? []), ...(excerpts?.[src.id] ?? [])].map(e => e.clip));
        for (const clip of src.heldClips) if (!have.has(clip)) out.add(`${src.id}|${clip}`);
    }
    return out;
}

/** A source with `extra` put after its own excerpts (one it has already left out) and without the marks of a held image. */
function outputSource(src: Source, extra: readonly SourceExcerpt[]): Source {
    const { imageHeld: _held, heldClips: _clips, ...rest } = src;
    if (extra.length) {
        const have = new Set((src.excerpts ?? []).map(e => e.clip).filter(Boolean));
        // Copied shallowly: the images' data are strings, shared and never changed in place.
        const add = extra.filter(e => !e.clip || !have.has(e.clip)).map(e => ({ ...e }));
        if (add.length) rest.excerpts = [...(src.excerpts ?? []), ...add];
    }
    return rest;
}

/** The catalog of an output's sources: the images put in, no mark of an image held in the research. */
function outputCatalog(sources: Readonly<Record<string, Source>>, excerpts?: OutputExcerpts | null): Record<string, Source> {
    const out: Record<string, Source> = {};
    for (const [id, src] of Object.entries(sources)) {
        const extra = excerpts?.[id] ?? [];
        out[id] = src && (extra.length || src.imageHeld || src.heldClips) ? outputSource(src, extra) : src;
    }
    return out;
}

/** `data` with the research's images in its sources, for an output's builder; the tree itself stays as it is. */
export function withOutputImages(data: StromData, excerpts?: OutputExcerpts | null): StromData {
    return data.sources ? { ...data, sources: outputCatalog(data.sources, excerpts) } : data;
}

/** As withOutputImages in an output's own copy: mutates `data`. */
export function applyOutputImages(data: StromData, excerpts?: OutputExcerpts | null): StromData {
    if (data.sources) data.sources = outputCatalog(data.sources, excerpts);
    return data;
}
