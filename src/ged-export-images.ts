/**
 * A GEDCOM of a tree holding pooled image references (spec 135, part D10b):
 * the tree is not expanded. exportToGedcom writes each pooled image's FILE as
 * a slot line (FILE_SLOT); here each slot gets its image's lines, read from
 * the pool a few images at a time, exactly as the export writes a data URL
 * (`gedcomFileLines`). The text comes back in parts (a file is a Blob of
 * them), byte for byte the GEDCOM of the tree with its images expanded.
 *
 * Every FORM and portrait check of the export reads the catalog (image-meta.ts),
 * so its entries are made first. An image the catalog or the pool cannot give
 * (not in the pool, encrypted while the session is locked) makes it fall back
 * to the export of the expanded tree, which writes such an image as empty text.
 */

import { runToEnd } from './steps.js';
import { exportToGedcom, exportToGedcomSteps, FILE_SLOT, gedcomFileLines, type GedcomExportOptions, type GedcomExportResult } from './ged-exporter.js';
import { expandedData, poolRefIds, poolRefSnapshot, withPoolRefsReplaced } from './image-expand.js';
import { imageMetaOf } from './image-meta.js';
import { excerptsWhole } from './image-standin.js';
import { ensureImageMeta, loadImageUrls } from './media-pool.js';
import { poolIdOf, POOL_REF } from './image-ref.js';
import type { StromData } from './types.js';
import { blobOut, type BlobOut, type Spool } from './spool.js';

/** exportToGedcom's result with its text in parts: `parts.join('')` is the content. */
export interface GedcomWithImages extends Omit<GedcomExportResult, 'content'> {
    parts: string[];
}

/** Slots filled per read of the pool: an output holds only these images at a time besides the text written. */
const IMAGES_PER_READ = 8;

interface Slot { start: number; end: number; level: number; id: string }

function slotsOf(content: string): Slot[] | null {
    const out: Slot[] = [];
    for (let at = content.indexOf(FILE_SLOT); at >= 0; at = content.indexOf(FILE_SLOT, at + 1)) {
        const nl = content.indexOf('\n', at);
        const end = nl < 0 ? content.length : nl;
        const line = content.slice(at + FILE_SLOT.length, end);
        const space = line.indexOf(' ');
        const level = Number(line.slice(0, space));
        const id = poolIdOf(line.slice(space + 1));
        if (space < 1 || !Number.isInteger(level) || !id) return null;
        out.push({ start: at, end, level, id });
    }
    return out;
}

/**
 * The text with every slot filled, a few images read at a time, written
 * piece by piece to `put` (`flush` after each read: a file's parts let go of
 * at once); false when an image is not readable now.
 */
async function fillSlots(content: string, put: (piece: string) => void, flush: () => Promise<void>): Promise<boolean> {
    const slots = slotsOf(content);
    if (!slots) return false;
    let from = 0;
    for (let i = 0; i < slots.length; i += IMAGES_PER_READ) {
        const group = slots.slice(i, i + IMAGES_PER_READ);
        const urls = await loadImageUrls([...new Set(group.map(s => s.id))]);
        for (const s of group) {
            const url = urls.get(s.id);
            if (!url) return false;
            put(content.slice(from, s.start));
            put(gedcomFileLines(s.level, url));
            from = s.end;
        }
        await flush();
    }
    put(content.slice(from));
    await flush();
    return true;
}

/** The parts with every slot filled, or null when an image is not readable now. */
async function filled(content: string): Promise<string[] | null> {
    const parts: string[] = [];
    return (await fillSlots(content, p => { parts.push(p); }, async () => { /* kept as strings */ })) ? parts : null;
}

/** The text with every slot filled written to `out` (a file, its images never held together); false when an image is not readable now. */
function filledInto(content: string, out: BlobOut): Promise<boolean> {
    return fillSlots(content, p => out.write(p), () => out.ready());
}

function withParts(r: GedcomExportResult, parts: string[] = [r.content]): GedcomWithImages {
    return { stats: r.stats, xrefs: r.xrefs, media: r.media, parts };
}

/**
 * The options for an export of expanded data: the research's images they bring (`content.researchExcerpts`)
 * are references too, read whole here; one that is gone meanwhile is left out.
 */
async function expandedOptions(options: GedcomExportOptions): Promise<GedcomExportOptions> {
    const content = options.content;
    if (!content?.researchExcerpts || poolRefIds(content.researchExcerpts).size === 0) return options;
    return { ...options, content: { ...content, researchExcerpts: await excerptsWhole(content.researchExcerpts) } };
}

/** The pooled images an export writes: those of the tree and those its options bring. */
function imageIdsOf(data: StromData, options: GedcomExportOptions): Set<string> {
    return new Set([...poolRefIds(data), ...poolRefIds(options.content?.researchExcerpts)]);
}

/** How the text's steps are run: at once, or in parts of the page's time (a hand-over, the tree held unchanged meanwhile). */
export type GedcomRun = (steps: Generator<void, GedcomExportResult, void>) => GedcomExportResult | Promise<GedcomExportResult>;
const atOnce: GedcomRun = steps => runToEnd(steps);

/**
 * exportToGedcom of `data` (with or without pooled image references), its
 * images read as the text is written. Taken at the call: a change of the
 * data while the images are read does not reach it. `options.mediaRef`
 * gets a pooled image as its reference (prepareMediaRef knows both forms).
 */
export async function exportGedcomWithImages(data: StromData, treeName?: string, options: GedcomExportOptions = {}, run: GedcomRun = atOnce): Promise<GedcomWithImages> {
    const tree = poolRefSnapshot(data);
    const ids = imageIdsOf(tree, options);
    if (ids.size === 0) return withParts(await run(exportToGedcomSteps(tree, treeName, options)));
    await ensureImageMeta(ids);
    if ([...ids].every(id => imageMetaOf(id))) {
        const r = await run(exportToGedcomSteps(tree, treeName, options));
        const parts = await filled(r.content);
        if (parts) return withParts(r, parts);
    }
    return withParts(await run(exportToGedcomSteps(await expandedData(tree), treeName, await expandedOptions(options))));
}

/** The GEDCOM's text (a send, a kept copy). */
export function gedcomText(g: GedcomWithImages): string {
    return g.parts.length === 1 ? g.parts[0] : g.parts.join('');
}

/**
 * exportGedcomWithImages as a file: a Blob of the text with every image in
 * place, read a few at a time and put into the Blob at once (a large tree,
 * 1127: its images never held together). An image not readable now: the
 * export of the expanded tree, as there.
 */
export async function exportGedcomBlobWithImages(data: StromData, treeName?: string, options: GedcomExportOptions = {}, spool?: Spool | null): Promise<Blob> {
    const ids = imageIdsOf(data, options);
    if (ids.size === 0) return new Blob([exportToGedcom(data, treeName, options).content]);
    await ensureImageMeta(ids);
    // An image the catalog has no entry for even now is not readable (not in the pool, locked): empty
    // text, as the expanded tree has it — the rest is not read whole for it.
    const tree = withPoolRefsReplaced(data, id => (imageMetaOf(id) ? POOL_REF + id : ''));
    const out = await blobOut(spool);
    try {
        if (await filledInto(exportToGedcom(tree, treeName, options).content, out)) return await out.close();
    } catch (e) {
        await out.abort();
        throw e;
    }
    await out.abort();
    return new Blob([exportToGedcom(await expandedData(tree), treeName, await expandedOptions(options)).content]);
}
