/**
 * The files a show of photos goes through (spec 056 §7, §9): every file as
 * the lists and the Materials window know it, under the id the show has for
 * it. A picture the tree has is read from the tree. One only the research has
 * is read from its bridge while it runs, else from the previews kept in this
 * browser; one with neither is left out and counted before the show starts.
 * Nothing here changes the lists, the files or the tree.
 */

import { DataManager } from '../data.js';
import { cachedThumbShas, fetchThumb, fileUrl, getCachedThumb, materialType, THUMB_SIZES, type MaterialItem } from '../materials.js';
import { archiveFileId, type ShowItemFile, type SlideshowFile, type SlideshowFiles, type SlideshowSource } from '../slideshow-items.js';
import type { Attachment, MediaPlace } from '../types.js';
import type { ArchivePictureReader } from './slideshow-pictures.js';
import { allListedFiles } from './item-lists-ui.js';
import { isFullPictureAtBridge } from './material-viewer-ui.js';
import { materialItemSha, type MaterialsContext } from './materials-ui.js';
import type { SlideshowDialogInput } from './slideshow-dialog.js';
import { uiModule } from './module.js';
import type { UIClass } from './index.js';

export interface ShowFiles {
    /** The files a list of files is matched against, each with its id in the show. */
    list: readonly ShowItemFile[];
    /** What the research knows of them; worked out for a file when it is asked for. */
    known: SlideshowFiles;
    /** Reads a picture only the research has. */
    archive: ArchivePictureReader;
}

/** A large file through a slow connection: after this the preview is shown instead. */
const FULL_FILE_MS = 30_000;

const isImage = (item: MaterialItem): boolean =>
    !item.tree && materialType(item.mime, item.file?.name ?? item.attachment?.name ?? item.title) === 'image';

/** The tree has the picture itself (or it is on its way there). */
const inTree = (item: MaterialItem): boolean =>
    !!item.attachment?.dataUrl && !item.attachment.originalOnly && item.attachment.mimeType.startsWith('image/');

const shaOf = (item: MaterialItem): string | undefined => materialItemSha(item)?.toLowerCase();

/** The file's id in the show; one that is no picture has an id the show passes over and counts. */
export function showFileId(item: MaterialItem): string {
    const sha = shaOf(item);
    if (inTree(item)) return item.attachment!.id;
    return isImage(item) && sha ? archiveFileId(sha) : `none:${item.key}`;
}

/** Whether the Slideshow of some files has anything to show. */
export const hasPicture = (items: Iterable<MaterialItem>): boolean => {
    for (const item of items) if (isImage(item)) return true;
    return false;
};

/** The record of a picture the tree does not have, as far as the research tells it. */
function archiveRecord(item: MaterialItem, id: string, places: MediaPlace[]): Attachment {
    const mime = (item.mime ?? '').toLowerCase();
    return {
        id, name: item.name, mimeType: mime.startsWith('image/') ? mime : 'image/jpeg', dataUrl: '', sizeBytes: item.bytes ?? 0, places,
        ...(item.titled ? { title: item.title } : {}), ...(item.date ? { date: item.date } : {}),
    } as Attachment;
}

/** The bytes of a picture of the research: the file itself, else its preview, else the preview kept here. */
function archiveReader(ctx: MaterialsContext | null, bySha: ReadonlyMap<string, MaterialItem>): ArchivePictureReader {
    return async sha => {
        const item = bySha.get(sha);
        if (!item || !ctx) return null;
        if (ctx.caps.bridgeUp && ctx.base && item.here) {
            if (isFullPictureAtBridge(item)) {
                try {
                    const res = await fetch(fileUrl(ctx.base, sha), { method: 'GET', mode: 'cors', credentials: 'omit', signal: AbortSignal.timeout(FULL_FILE_MS) });
                    const blob = res.ok ? await res.blob() : null;
                    if (blob?.type.startsWith('image/')) return blob;
                } catch { /* the preview then */ }
            }
            const thumb = await fetchThumb(ctx.base, sha, 512);
            if (thumb.ok) return thumb.value;
        }
        for (const px of [...THUMB_SIZES].reverse()) {
            const kept = await getCachedThumb(ctx.treeId, sha, px);
            if (kept) return kept;
        }
        return null;
    };
}

/** The files for a show, read once when its dialog opens. */
export async function showFiles(ui: UIClass): Promise<ShowFiles> {
    const ctx = ui.materialsContext();
    const items = new Map<string, MaterialItem>();
    const bySha = new Map<string, MaterialItem>();
    const list = allListedFiles(ui).map(({ item, ...file }): ShowItemFile => {
        const id = showFileId(item);
        if (!items.has(id)) items.set(id, item);
        const sha = shaOf(item);
        if (sha && !bySha.has(sha)) bySha.set(sha, item);
        return { ...file, id };
    });
    const up = !!ctx?.caps.bridgeUp && !!ctx.base;
    const onlyKept = [...items.values()].some(item => !inTree(item) && isImage(item) && !(up && item.here));
    const kept = ctx && onlyKept ? await cachedThumbShas(ctx.treeId) : new Set<string>();

    let persons: ReturnType<UIClass['materialPersonRefs']> | null = null;
    const work = (id: string): SlideshowFile | undefined => {
        const item = items.get(id);
        if (!item || !isImage(item)) return undefined;
        persons ??= ui.materialPersonRefs();
        const regions = item.file && ctx?.caps.regions ? { regions: ui.materialPhotoRegions(item, ctx, persons) } : {};
        // The tree's own record goes first; this one stands in for a file still on its way to the tree.
        if (inTree(item)) return { ...regions, record: item.attachment! };
        const sha = shaOf(item);
        const here = !!sha && ((up && item.here) || kept.has(sha));
        const places = item.attachment?.places ?? item.persons.flatMap((ref): MediaPlace[] => {
            const personId = persons!.get(ref);
            return personId ? [{ personId }] : [];
        });
        return { ...regions, record: { ...archiveRecord(item, id, places), ...(item.attachment?.regions ? { regions: item.attachment.regions } : {}) }, ...(here ? { src: archiveFileId(sha) } : {}) };
    };
    const worked = new Map<string, SlideshowFile | undefined>();
    const known: SlideshowFiles = {
        get(id) {
            if (!worked.has(id)) worked.set(id, work(id));
            return worked.get(id);
        },
    };
    return { list, known, archive: archiveReader(ctx, bySha) };
}

export const slideshowFilesMethods = uiModule({
    /** The dialog for the files of a place, in its order: the Materials window's shown or selected ones. */
    showFilesSlideshow(items: readonly MaterialItem[], opts: { title: string; byDate: boolean; from: SlideshowDialogInput['from']; returnFocus: HTMLElement | null }): void {
        const source: SlideshowSource = { kind: 'photos', scope: 'given', ids: items.map(showFileId), title: opts.title, ...(opts.byDate ? { byDate: true } : {}) };
        void this.showPhotosSlideshow(source, opts.from, opts.returnFocus);
    },

    /** The dialog for photos: the files are read first (the previews kept here only when a file needs them). */
    async showPhotosSlideshow(source: SlideshowSource & { kind: 'houses' | 'photos' }, from: SlideshowDialogInput['from'], returnFocus: HTMLElement | null): Promise<void> {
        const tree = DataManager.getCurrentTreeId();
        const files = await showFiles(this);
        // Another tree opened meanwhile: nothing of the old one is shown.
        if (DataManager.getCurrentTreeId() !== tree) return;
        this.showSlideshowDialog({ source, from, returnFocus, files });
    },
});
