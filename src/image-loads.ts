/**
 * Images arriving after the tree (spec 116): the tree from the research's
 * bridge shows at once with the images this browser holds; the others come
 * in the background, the ones on screen first.
 *
 * The parser puts a stand-in (pendingImageUrl) where such an image goes.
 * Before the data are loaded or stored, takePendingImages takes every
 * stand-in out: a portrait or a couple's photo keeps the image the stored
 * tree had there until the new one comes (else none), a file of the tree or
 * a crop of a source waits aside. What waits is the evidence of one load
 * (ImageLoadQueue): field by field (FieldKey), each with the image's hash,
 * its state and what is shown meanwhile. The queue asks the bridge in
 * batches, checks each image against its hash and puts it into the open
 * tree — no undo step, no edit of the user's — only while that tree and that
 * load are still the current ones. A stand-in is never stored (validation
 * drops one that would be). The images that came are stored as they come,
 * a part at a time (IMAGE_STORE_CHARS): the store puts them into the image
 * pool and every copy in memory takes their references (image-intern.ts),
 * so a phone never holds a big research's photos all at once.
 *
 * Pure of the UI: the network, the tree and the events come in as
 * dependencies (tests, the app's wiring in ui/research-ui.ts).
 */

import type { Attachment, HeldPortraitCrop, MediaPlace, PartnershipId, PersonId, PortraitSource, SourceExcerpt, StromData } from './types.js';
import { personSourceIds } from './model-values.js';
import { imageLengthMark } from './image-meta.js';
import {
    IMAGE_ASK_BYTES, IMAGE_BATCH, ImageBatchFailed, arrivedImageUrl, fetchImageBatch, imageConcurrency, isPendingImageUrl, pendingImageOf, pendingImageUrl,
    type ArrivedImage, type ImageFailReason, type ImageFetchDeps, type ImageRef,
} from './research-image-refs.js';
import { excerptImageUrl, imageSizeFromDataUrl } from './excerpts.js';
import { dataUrlByteSize } from './photo.js';
import { heldPortraitCropHolds, portraitSourceHolds } from './validation.js';
import { isPoolRef } from './image-ref.js';

export type { ImageFailReason } from './research-image-refs.js';

/**
 * A place an image goes in the tree:
 * `person:<id>:photo`, `union:<id>:photo`, `media:<attachment id>`,
 * `excerpt:<source id>:<excerpt id>`.
 */
export type FieldKey = string;

/**
 * `remote`: the image stays in the research (a very large tree, spec 160
 * K5.2): the tree waits for it like for one on its way, its small picture is
 * shown meanwhile (remote-thumbs.ts), and it is asked for only when wanted
 * (ImageLoadQueue.want, wantAll).
 */
export type ImageLoadState = 'pending' | 'loaded' | 'failed' | 'remote';

/** The first batch asked (the images on screen come quickly). */
export const IMAGE_FIRST_BATCH = 30;

/**
 * Images that came and are not stored yet, in characters of their data
 * URLs: once they reach this, the tree is stored (their references take
 * their place in memory), and no further batch is asked while that store
 * runs with this much waiting again.
 */
export const IMAGE_STORE_CHARS = 16 * 1024 * 1024;

/**
 * Where a write is prepared first (deps.prepare: a phone), images that came
 * go into the tree this many bytes at a time: every write costs several
 * passes over the whole tree (its fingerprint, its size, its store), so a
 * large tree with a write per answer took a few photos a second (spec 160).
 * The first answers (IMAGE_SINGLE_WRITES) go in one by one: the screen fills.
 */
export const IMAGE_WRITE_BYTES = 6 * 1024 * 1024;
export const IMAGE_SINGLE_WRITES = 2;

/** Event: images came into the open tree. Detail: ImagesArrivedDetail. */
export const IMAGES_ARRIVED_EVENT = 'strom:images-arrived';
/** Event: the state of the load changed. Detail: ImageLoadSnapshot. */
export const IMAGES_STATE_EVENT = 'strom:images-state';
/** The open tree's data were replaced by its own (a merge, a backup): the photos that stay in the research stay noted, to be shown again. */
export const IMAGES_CARRIED_EVENT = 'strom:images-carried';

/** Whose an image is: the people, couple, source or file it shows with (priority, events). */
export interface ImageOwner {
    /** The person whose portrait it is, the couple's two, the people of a file's places, the people citing a source. */
    personIds: PersonId[];
    partnershipId?: PartnershipId;
    sourceId?: string;
    mediaId?: string;
}

/** An image of the evidence, as the UI reads it. */
export interface ImageLoadEntry {
    key: FieldKey;
    sha: string;
    state: ImageLoadState;
    ref: ImageRef;
    /** The place shows an older image meanwhile (the research changed it): "refresh". */
    hasValue: boolean;
    /** Why it did not come (state 'failed'). */
    reason?: ImageFailReason;
    owner: ImageOwner;
}

/**
 * An image a load waits for (takePendingImages): what is in the data now
 * and, for a file or a crop, its record kept aside until the image comes.
 */
export interface PendingImage {
    key: FieldKey;
    ref: ImageRef;
    owner: ImageOwner;
    /** The value of the field in the data now (an older image, or none): the image goes in only over this. */
    expect?: string;
    /** A file of the tree waiting aside (key `media:`). */
    media?: Attachment;
    /** The ids of the files before it in the tree (it goes back to its place among them). */
    mediaAfter?: string[];
    /** A crop waiting aside (key `excerpt:`), with the ids of the crops before it in its source. */
    excerpt?: { record: SourceExcerpt; after: string[] };
    /**
     * Where portraits were cut from that need this image (its file, the
     * couple's photo, the person's own portrait not there yet): kept aside,
     * as validation would drop them, and put back once all they need is
     * here (spec 116). `held`: a crop held without its original
     * (Person.photoCropHeld, spec 168 U3) waits for the portrait itself.
     */
    portraits?: AsidePortrait[];
}

/** A portrait's source (`source`) or held crop (`held`) waiting aside for an image. */
export interface AsidePortrait {
    personId: PersonId;
    source?: PortraitSource;
    held?: HeldPortraitCrop;
}

/** One image put into the data. */
export interface ImageFill {
    entry: PendingImage;
    url: string;
}

/** What `strom:images-arrived` tells. */
export interface ImagesArrivedDetail {
    treeId: string;
    seq: number;
    keys: FieldKey[];
    personIds: PersonId[];
    partnershipIds: PartnershipId[];
    sourceIds: string[];
    mediaIds: string[];
}

export type ImageLoadPhase = 'idle' | 'running' | 'done';

/** What `strom:images-state` tells (and snapshot() gives). */
export interface ImageLoadSnapshot {
    treeId: string | null;
    seq: number;
    /** idle: nothing loads; running: images still to come; done: none left (some may have failed). */
    phase: ImageLoadPhase;
    /** Came. */
    done: number;
    /** In the evidence of this load (came, to come, failed); those that stay in the research are apart (`remote`). */
    total: number;
    /** Did not come. */
    failed: number;
    /** Still to come (waiting or asked). */
    left: number;
    /** Why the failed ones did not come, each once, in the order offline, timeout, missing. */
    reasons: ImageFailReason[];
    /** Of those not in: how many did not come in the load before either (ImageLoadOptions.failedBefore) — no news. */
    known?: number;
    /** Images that stay in the research until wanted. */
    remote?: number;
    /** Only single images are asked for, as they are opened: no count of the tree's photos is shown. */
    quiet?: true;
}

// ==================== TAKING THE STAND-INS OUT ====================

/** Is `url` a real image (no stand-in): a data URL, or a pooled image's reference (an image that came goes into the pool at once, spec 159)? */
const realImage = (url: unknown): url is string => typeof url === 'string' && (isPoolRef(url) || (url.startsWith('data:') && !isPendingImageUrl(url)));

function refOf(url: string, refs?: ReadonlyMap<string, ImageRef>): ImageRef {
    const p = pendingImageOf(url)!;
    return refs?.get(p.sha) ?? { sha: p.sha, mime: p.mime, ...(p.bytes ? { bytes: p.bytes } : {}) };
}

function placePersons(places: readonly MediaPlace[], data: StromData): PersonId[] {
    const out = new Set<PersonId>();
    for (const pl of places) {
        if ('personId' in pl && pl.personId) out.add(pl.personId);
        if ('partnershipId' in pl && pl.partnershipId) {
            const u = data.partnerships?.[pl.partnershipId];
            if (u?.person1Id) out.add(u.person1Id);
            if (u?.person2Id) out.add(u.person2Id);
        }
    }
    return [...out];
}

/**
 * The data to load or store: `data` without its stand-ins (`data` itself is
 * left as it is; only the records that held one are new). A portrait or a
 * couple's photo gets the image `previous` (the stored tree) had there,
 * else none; a file of the tree or a crop of a source is left out and waits
 * aside. `pending`: what waits, by its place in `data` (the ids it has
 * after a research's version was matched to the tree). `refs`: what the
 * file says of each image (sizes).
 */
export function takePendingImages(data: StromData, previous?: StromData | null, refs?: ReadonlyMap<string, ImageRef>): { data: StromData; pending: PendingImage[] } {
    const pending: PendingImage[] = [];
    const out: StromData = { ...data };
    for (const [id, p] of Object.entries(data.persons ?? {})) {
        if (!p || !isPendingImageUrl(p.photo)) continue;
        const ref = refOf(p.photo, refs);
        const old = previous?.persons?.[id as PersonId]?.photo;
        const { photo: _standIn, ...rest } = p;
        if (out.persons === data.persons) out.persons = { ...data.persons };
        out.persons[id as PersonId] = realImage(old) ? { ...rest, photo: old } : rest;
        pending.push({ key: `person:${id}:photo`, ref, owner: { personIds: [id as PersonId] }, ...(realImage(old) ? { expect: old } : {}) });
    }
    for (const [id, u] of Object.entries(data.partnerships ?? {})) {
        if (!u || !isPendingImageUrl(u.photo)) continue;
        const ref = refOf(u.photo, refs);
        const old = previous?.partnerships?.[id as PartnershipId]?.photo;
        const { photo: _standIn, ...rest } = u;
        if (out.partnerships === data.partnerships) out.partnerships = { ...data.partnerships };
        out.partnerships[id as PartnershipId] = realImage(old) ? { ...rest, photo: old } : rest;
        pending.push({
            key: `union:${id}:photo`, ref,
            owner: { personIds: [u.person1Id, u.person2Id].filter(Boolean), partnershipId: id as PartnershipId },
            ...(realImage(old) ? { expect: old } : {}),
        });
    }
    const mediaBefore: string[] = [];
    for (const [id, att] of Object.entries(data.media ?? {})) {
        mediaBefore.push(id);
        if (!att || !isPendingImageUrl(att.dataUrl)) continue;
        const ref = refOf(att.dataUrl, refs);
        if (out.media === data.media) out.media = { ...data.media };
        delete out.media![id];
        const sourceId = att.places?.find((pl): pl is { sourceId: string } => 'sourceId' in pl)?.sourceId;
        pending.push({
            key: `media:${id}`, ref, media: { ...att, places: [...(att.places ?? [])] }, mediaAfter: mediaBefore.slice(0, -1),
            owner: { personIds: placePersons(att.places ?? [], data), mediaId: id, ...(sourceId ? { sourceId } : {}) },
        });
    }
    let citing: Map<string, PersonId[]> | null = null;
    for (const [sid, src] of Object.entries(data.sources ?? {})) {
        if (!src?.excerpts?.some(e => isPendingImageUrl(e?.dataUrl))) continue;
        if (!citing) {
            citing = new Map();
            for (const [pid, p] of Object.entries(data.persons ?? {})) {
                if (!p) continue;
                for (const s of personSourceIds(p)) {
                    const list = citing.get(s) ?? citing.set(s, []).get(s)!;
                    if (list.length < 8) list.push(pid as PersonId);
                }
            }
        }
        const kept: SourceExcerpt[] = [];
        const before: string[] = [];
        for (const exc of src.excerpts) {
            if (!exc || !isPendingImageUrl(exc.dataUrl)) {
                kept.push(exc);
                if (exc?.id) before.push(exc.id);
                continue;
            }
            const ref = refOf(exc.dataUrl, refs);
            const record = { ...exc };
            if (!(record.width > 0 && record.height > 0) && ref.width && ref.height) {
                const turned = (record.orient ?? 1) >= 5;
                record.width = turned ? ref.height : ref.width;
                record.height = turned ? ref.width : ref.height;
            }
            pending.push({
                key: `excerpt:${sid}:${exc.id}`, ref,
                excerpt: { record, after: [...before] },
                owner: { personIds: citing.get(sid) ?? [], sourceId: sid },
            });
            before.push(exc.id);
        }
        if (out.sources === data.sources) out.sources = { ...data.sources };
        const { excerpts: _all, ...rest } = src;
        out.sources![sid] = kept.length ? { ...rest, excerpts: kept } : rest;
    }
    if (pending.length) portraitsAside(out, pending, data);
    return { data: pending.length ? out : data, pending };
}

/**
 * A portrait cut from an image still on its way (a file, a couple's photo)
 * or whose own image is not there yet: its source waits aside with each of
 * the images it needs (`out` gets fresh person records without it). A crop
 * held without its original (photoCropHeld) waits aside likewise for the
 * portrait itself, as validation drops it beside no portrait (1215).
 */
function portraitsAside(out: StromData, pending: PendingImage[], input: StromData): void {
    const byKey = new Map(pending.map(p => [p.key, p]));
    for (const [id, p] of Object.entries(out.persons ?? {})) {
        const src = p?.photoSource;
        const held = !src ? p?.photoCropHeld : undefined;
        if (!src && !held) continue;
        const needs = [
            byKey.get(`person:${id}:photo`),
            src?.attachmentId ? byKey.get(`media:${src.attachmentId}`) : undefined,
            src?.partnershipId ? byKey.get(`union:${src.partnershipId}:photo`) : undefined,
        ].filter((e): e is PendingImage => !!e && (e.key.startsWith('media:') || e.expect === undefined));
        if (!needs.length) continue;
        for (const e of needs) (e.portraits ??= []).push(src ? { personId: id as PersonId, source: src } : { personId: id as PersonId, held });
        if (out.persons === input.persons) out.persons = { ...input.persons };
        const rest = { ...p };
        if (src) delete rest.photoSource;
        else delete rest.photoCropHeld;
        out.persons[id as PersonId] = rest;
    }
}

/**
 * `data` (a research's version as read, its stand-ins in it) with the images
 * that came in place of their stand-ins and the others left out — what the
 * version holds by now, for what is read of its images (the base of its own
 * files, spec 108). `data` is left as it is.
 */
export function withArrivedImages(data: StromData, arrived: ReadonlyMap<string, string>): StromData {
    // Its records that held a stand-in are fresh ones: filled here, the input's own stay untouched.
    const { data: out, pending } = takePendingImages(data);
    if (!pending.length) return data;
    const fills: ImageFill[] = [];
    for (const entry of pending) {
        const url = arrived.get(entry.ref.sha);
        if (url) fills.push({ entry, url });
    }
    applyImageFills(out, fills);
    return out;
}

/**
 * A version about to be put in place (takePendingImages) with the images
 * that came for the tree while it was read (`came`, imageLoads.cameFor):
 * they are in it at once — never out of the tree for a moment, never asked
 * again. `pending`: what still waits.
 */
export function withCameImages(taken: { data: StromData; pending: PendingImage[] }, came: ReadonlyMap<string, string>): { data: StromData; pending: PendingImage[] } {
    const fills = taken.pending.flatMap(entry => {
        const url = came.get(entry.ref.sha);
        return url ? [{ entry, url }] : [];
    });
    if (!fills.length) return taken;
    const { data, written } = withFilledImages(taken.data, fills);
    const here = new Set(written);
    return { data, pending: taken.pending.filter(p => !here.has(p.key)) };
}

/** `data` with images put in (applyImageFills), itself left as it is: only the records written are fresh copies. */
export function withFilledImages(data: StromData, fills: readonly ImageFill[]): { data: StromData; written: FieldKey[] } {
    const out: StromData = { ...data };
    const persons = new Set<string>(), unions = new Set<string>(), sources = new Set<string>();
    for (const { entry } of fills) {
        const [kind, id] = entry.key.split(':');
        if (kind === 'person') persons.add(id);
        else if (kind === 'union') unions.add(id);
        else if (kind === 'excerpt') sources.add(id);
        for (const a of entry.portraits ?? []) persons.add(a.personId);
    }
    if (persons.size) {
        out.persons = { ...data.persons };
        for (const id of persons) {
            const p = data.persons?.[id as PersonId];
            if (p) out.persons[id as PersonId] = { ...p };
        }
    }
    if (unions.size) {
        out.partnerships = { ...data.partnerships };
        for (const id of unions) {
            const u = data.partnerships?.[id as PartnershipId];
            if (u) out.partnerships[id as PartnershipId] = { ...u };
        }
    }
    if (sources.size) {
        out.sources = { ...data.sources };
        for (const id of sources) {
            const s = data.sources?.[id];
            if (s) out.sources[id] = { ...s };
        }
    }
    const written = applyImageFills(out, fills);
    return { data: out, written };
}

/**
 * The research's version kept for the tree's changes (research-changes.ts
 * baseCopy: images by their length) with images of it that came later: they
 * are the research's, never a change of the user's. `tree`: the open tree
 * with them in it — a portrait's source comes back in the copy once it does
 * there. `base` is left as it is; itself when nothing of it waits for them.
 */
export function copyWithImages(base: StromData, fills: readonly ImageFill[], tree: StromData): StromData {
    const mark = (v: string): string => imageLengthMark(v, 256) ?? v;
    const { data: out, written } = withFilledImages(base, fills.map(({ entry: { portraits: _source, ...entry }, url }) =>
        ({ entry: { ...entry, ...(entry.expect !== undefined ? { expect: mark(entry.expect) } : {}) }, url })));
    for (const key of written) {
        const [kind, id, sub] = key.split(':');
        if (kind === 'person') out.persons[id as PersonId].photo = mark(out.persons[id as PersonId].photo!);
        else if (kind === 'union') out.partnerships[id as PartnershipId].photo = mark(out.partnerships[id as PartnershipId].photo!);
        else if (kind === 'media') out.media![id].dataUrl = mark(out.media![id].dataUrl);
        else out.sources![id].excerpts = out.sources![id].excerpts!.map(e => (e.id === sub ? { ...e, dataUrl: mark(e.dataUrl) } : e));
    }
    let sourced = false;
    for (const { entry } of fills) {
        for (const { personId, source } of entry.portraits ?? []) {
            const p = out.persons[personId];
            if (!source || !p || p.photoSource || !tree.persons[personId]?.photoSource) continue;
            if (!sourced && !written.length) out.persons = { ...out.persons };
            out.persons[personId] = { ...p, photoSource: source };
            sourced = true;
        }
    }
    return written.length || sourced ? out : base;
}

/**
 * What the app shows of `data` while images are on their way (spec 116 §5):
 * each image of `waiting` the data hold nothing for (a portrait or a
 * couple's photo without an older one, a file or a crop waiting aside) put
 * in place as its stand-in (pendingImageUrl), so a page lists it where it
 * goes and counts it as an image; one that keeps an older image meanwhile
 * keeps it. Only for showing and counting — never stored, never an output.
 * `data` is left as it is (the records written are fresh copies).
 */
export function withWaitingImages(data: StromData, waiting: readonly PendingImage[]): StromData {
    const fills: ImageFill[] = [];
    for (const p of waiting) {
        if (p.expect !== undefined) continue;
        // Without the portraits' sources: their place is the data's, not the view's.
        const { portraits: _aside, ...entry } = p;
        fills.push({ entry, url: pendingImageUrl(p.ref) });
    }
    if (!fills.length) return data;
    const out = withFilledImages(data, fills).data;
    // A file's size is the image's, not its stand-in's (the counts of sizes).
    for (const { entry } of fills) {
        const id = entry.key.startsWith('media:') ? entry.key.slice(6) : '';
        const rec = id ? out.media?.[id] : undefined;
        if (rec && isPendingImageUrl(rec.dataUrl)) rec.sizeBytes = entry.ref.bytes || entry.media?.sizeBytes || 0;
        const [kind, sid, eid] = entry.key.split(':');
        if (kind !== 'excerpt') continue;
        const exc = out.sources?.[sid]?.excerpts?.find(e => e?.id === eid);
        if (exc && isPendingImageUrl(exc.dataUrl)) exc.sizeBytes = entry.ref.bytes || entry.excerpt?.record.sizeBytes || 0;
    }
    return out;
}

/**
 * The files of a tree with those that arrived put back in their place (their order is the galleries'), many at once:
 * each goes right after the last of the files that were before it, at the start when none of them is here.
 */
class FilesInOrder {
    private readonly head: FileAt = { id: '', record: null, rank: 0, next: null };
    private readonly at = new Map<string, FileAt>();

    constructor(media: Record<string, Attachment>) {
        let last = this.head;
        for (const [id, record] of Object.entries(media)) {
            last = last.next = { id, record, rank: last.rank + 1, next: null };
            this.at.set(id, last);
        }
    }

    has(id: string): boolean { return this.at.has(id); }

    put(id: string, record: Attachment, after: readonly string[]): void {
        let last = this.head;
        for (const before of after) {
            const f = this.at.get(before);
            if (f && f.rank > last.rank) last = f;
        }
        const rank = last.next ? (last.rank + last.next.rank) / 2 : last.rank + 1;
        const own: FileAt = { id, record, rank, next: last.next };
        last.next = own;
        this.at.set(id, own);
        // No number left between the two: all anew.
        if (rank <= last.rank || (own.next && rank >= own.next.rank)) for (let f: FileAt | null = this.head, n = 0; f; f = f.next) f.rank = n++;
    }

    all(): Record<string, Attachment> {
        const out: Record<string, Attachment> = {};
        for (let f = this.head.next; f; f = f.next) out[f.id] = f.record!;
        return out;
    }
}
interface FileAt { id: string; record: Attachment | null; rank: number; next: FileAt | null }

/**
 * Put arrived images into `data` (changed in place). An image goes only
 * where its place still waits for it: the field still holds what it held
 * when the load began (a change of the user's wins), the person, couple or
 * source is still there, the file or crop is not there already. Returns the
 * keys written; the others are no longer waited for.
 */
export function applyImageFills(data: StromData, fills: readonly ImageFill[]): FieldKey[] {
    const written: FieldKey[] = [];
    let files: FilesInOrder | null = null;
    for (const { entry, url } of fills) {
        const [kind, id, sub] = entry.key.split(':');
        if (kind === 'person') {
            const p = data.persons?.[id as PersonId];
            if (!p || p.photo !== entry.expect) continue;
            p.photo = url;
        } else if (kind === 'union') {
            const u = data.partnerships?.[id as PartnershipId];
            if (!u || u.photo !== entry.expect) continue;
            u.photo = url;
        } else if (kind === 'media' && entry.media) {
            if (files ? files.has(id) : data.media?.[id]) continue;
            const places = entry.media.places.filter(pl =>
                'personId' in pl ? !!data.persons?.[pl.personId]
                    : 'sourceId' in pl ? !!data.sources?.[pl.sourceId]
                        : !!data.partnerships?.[pl.partnershipId]);
            if (!places.length) continue;
            const record: Attachment = { ...entry.media, places, dataUrl: url, sizeBytes: entry.media.originalOnly ? 0 : dataUrlByteSize(url) };
            files ??= new FilesInOrder(data.media ?? {});
            files.put(id, record, entry.mediaAfter ?? []);
        } else if (kind === 'excerpt' && entry.excerpt) {
            const src = data.sources?.[id];
            if (!src || src.excerpts?.some(e => e?.id === sub)) continue;
            const exc: SourceExcerpt = { ...entry.excerpt.record, dataUrl: url, sizeBytes: dataUrlByteSize(url) };
            if (!(exc.width > 0 && exc.height > 0)) {
                const size = imageSizeFromDataUrl(url);
                if (size) {
                    const turned = (exc.orient ?? 1) >= 5;
                    exc.width = turned ? size.height : size.width;
                    exc.height = turned ? size.width : size.height;
                }
            }
            const list = src.excerpts ?? [];
            // After the last crop that was before it in the research's version and is here.
            let at = 0;
            for (const before of entry.excerpt.after) {
                const i = list.findIndex(e => e?.id === before);
                if (i >= 0) at = Math.max(at, i + 1);
            }
            src.excerpts = [...list.slice(0, at), exc, ...list.slice(at)];
        } else continue;
        written.push(entry.key);
    }
    if (files) data.media = (files as FilesInOrder).all();
    // A portrait's source back once all it was cut from is here (none of the user's in its place).
    for (const { entry } of fills) {
        if (!entry.portraits || !written.includes(entry.key)) continue;
        for (const { personId, source, held } of entry.portraits) {
            const p = data.persons?.[personId];
            if (!p || p.photoSource || !realImage(p.photo)) continue;
            if (source) {
                p.photoSource = source;
                if (!portraitSourceHolds(data, p)) delete p.photoSource;
                else delete p.photoCropHeld;
            } else if (held && !p.photoCropHeld) {
                p.photoCropHeld = held;
                if (!heldPortraitCropHolds(data, p)) delete p.photoCropHeld;
            }
        }
    }
    return written;
}

// ==================== NOTED FOR THE NEXT TIME ====================

/**
 * An image of a load that had not come when the tree was stored, noted in
 * the tree's metadata (TreeMetadata.pendingImages, the index — never the
 * data): the next connect to the research asks for it (spec 116, I1).
 */
export interface PendingImageNote {
    ref: ImageRef;
    owner: ImageOwner;
    /** The field held an older image meanwhile: its tag (the image goes in only over that one). */
    expectTag?: string;
    /** A file waiting aside, without its image (none when the tree is encrypted: the index is not). */
    media?: Omit<Attachment, 'dataUrl'>;
    mediaAfter?: string[];
    /** A crop waiting aside, without its image (likewise). */
    excerpt?: { record: Omit<SourceExcerpt, 'dataUrl'>; after: string[] };
    portraits?: AsidePortrait[];
}

export type PendingImageNotes = Record<FieldKey, PendingImageNote>;

/** A short tag of an image (FNV-1a over its text, with its length): the same image, the same tag. */
export function imageTag(url: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < url.length; i++) {
        h ^= url.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return `${url.length.toString(36)}.${(h >>> 0).toString(36)}`;
}

/** The notes of images a load waits for (ImageLoadQueue.notes), for one that does not begin now. */
export function notesOf(pending: readonly PendingImage[], records: boolean): PendingImageNotes {
    return Object.fromEntries(pending.map(p => [p.key, noteOf(p, records)]));
}

/** The note of an image still to come; `records`: with the file's or crop's record (not when the tree is encrypted). */
export function noteOf(p: PendingImage & { expectTag?: string }, records: boolean): PendingImageNote {
    const note: PendingImageNote = { ref: p.ref, owner: p.owner };
    if (p.expect !== undefined) note.expectTag = p.expectTag ?? imageTag(p.expect);
    if (records && p.media) {
        const { dataUrl: _standIn, ...m } = p.media;
        note.media = m;
        if (p.mediaAfter?.length) note.mediaAfter = p.mediaAfter;
    }
    if (records && p.excerpt) {
        const { dataUrl: _standIn, ...r } = p.excerpt.record;
        note.excerpt = { record: r, after: p.excerpt.after };
    }
    if (p.portraits?.length) note.portraits = p.portraits;
    return note;
}

/**
 * The images `notes` names that `data` still waits for: the field holds
 * what it held then (the same older image, or none), the person or couple
 * is there, the file or crop is not there yet and its record was noted.
 */
export function pendingFromNotes(data: StromData, notes: PendingImageNotes | undefined): PendingImage[] {
    const out: PendingImage[] = [];
    for (const [key, n] of Object.entries(notes ?? {})) {
        if (!n?.ref?.sha) continue;
        const [kind, id, sub] = key.split(':');
        const base = { key, ref: n.ref, owner: n.owner ?? { personIds: [] }, ...(n.portraits?.length ? { portraits: n.portraits } : {}) };
        if (kind === 'person' || kind === 'union') {
            const rec = kind === 'person' ? data.persons?.[id as PersonId] : data.partnerships?.[id as PartnershipId];
            if (!rec) continue;
            const now = realImage(rec.photo) ? rec.photo : undefined;
            if (n.expectTag ? !now || imageTag(now) !== n.expectTag : now !== undefined) continue;
            out.push({ ...base, ...(now !== undefined ? { expect: now } : {}) });
        } else if (kind === 'media') {
            if (!n.media || data.media?.[id]) continue;
            out.push({ ...base, media: { ...n.media, dataUrl: '' } as Attachment, ...(n.mediaAfter ? { mediaAfter: n.mediaAfter } : {}) });
        } else if (kind === 'excerpt') {
            const src = data.sources?.[id];
            if (!n.excerpt || !src || src.excerpts?.some(e => e?.id === sub)) continue;
            out.push({ ...base, excerpt: { record: { ...n.excerpt.record, dataUrl: '' } as SourceExcerpt, after: n.excerpt.after ?? [] } });
        }
    }
    return out;
}

/**
 * The notes whose image is in `data` already: it came, though the note stayed (the load stopped before the next
 * save noted what is left). Kept, such a note would read the image as still to come once the user takes it off.
 * A field that held an older image (`expectTag`) is not here: empty, it waits for nothing (pendingFromNotes).
 */
export function notesInPlace(data: StromData, notes: PendingImageNotes | undefined): FieldKey[] {
    return Object.entries(notes ?? {}).filter(([key, n]) => {
        const [kind, id, sub] = key.split(':');
        if (kind === 'media') return !!data.media?.[id];
        if (kind === 'excerpt') return !!data.sources?.[id]?.excerpts?.some(e => e?.id === sub);
        if (n?.expectTag) return false;
        return realImage(kind === 'person' ? data.persons?.[id as PersonId]?.photo : data.partnerships?.[id as PartnershipId]?.photo);
    }).map(([key]) => key);
}

/** The image `data` has at a place now ('' none): the portrait, the couple's photo, the file, the crop. */
export function imageAtPlace(data: StromData, key: FieldKey): string {
    const [kind, id, sub] = key.split(':');
    const crop = kind === 'excerpt' ? data.sources?.[id]?.excerpts?.find(e => e?.id === sub) : undefined;
    const v = kind === 'person' ? data.persons?.[id as PersonId]?.photo
        : kind === 'union' ? data.partnerships?.[id as PartnershipId]?.photo
            : kind === 'media' ? data.media?.[id]?.dataUrl
                : crop?.dataUrl && excerptImageUrl(crop);
    return typeof v === 'string' && !isPendingImageUrl(v) ? v : '';
}

/** Images a tree still waits for, as a send of it to its research takes them (waitingToSend). */
export interface WaitingToSend {
    pending: PendingImage[];
    /** Some files wait whose records are not known here (noted without them, an encrypted tree): the tree cannot name them. */
    unknown: boolean;
}

/**
 * What tree `treeId` still waits for: its load running now, else what was
 * noted with it (`notes`: a page closed, a bridge gone while they came).
 * A tree that waits for a file does not lack it: a send never lets the
 * research read it as taken away (withWaitingToSend).
 */
export function waitingToSend(treeId: string, data: StromData, notes: PendingImageNotes | undefined): WaitingToSend {
    const load = currentLoad;
    // The crops of the sources are the research's own: it never reads one as taken away.
    const files = (all: PendingImage[]) => all.filter(p => !p.key.startsWith('excerpt:'));
    if (load && load.treeId === treeId && !load.isAborted()) return { pending: files(load.notIn()), unknown: false };
    return { pending: files(pendingFromNotes(data, notes)), unknown: notesWithoutRecord(data, notes) };
}

/** Does a note name a file the tree lacks without its record (noted while the tree was encrypted)? */
export function notesWithoutRecord(data: StromData, notes: PendingImageNotes | undefined): boolean {
    return Object.entries(notes ?? {}).some(([key, n]) => key.startsWith('media:') && !!n?.ref?.sha && !n.media && !data.media?.[key.slice('media:'.length)]);
}

/** A copy of the data whose people, couples and files may be changed: the records themselves are copied, the rest is shared. */
function sendCopy(data: StromData): StromData {
    const each = <T extends object>(recs: T | undefined): T =>
        Object.fromEntries(Object.entries(recs ?? {}).map(([id, r]) => [id, r && typeof r === 'object' ? { ...r } : r])) as T;
    return { ...data, persons: each(data.persons), partnerships: each(data.partnerships), ...(data.media ? { media: { ...data.media } } : {}) };
}

/**
 * The data of a send with the waiting portraits, couples' photos and files
 * in their place as stand-ins, for a send that names them by their hash
 * (prepareMediaRef); `standIns` those put in. `data` is not changed.
 */
export function withWaitingToSend(data: StromData, pending: readonly PendingImage[]): { data: StromData; standIns: string[] } {
    const out = sendCopy(data);
    const fills = pending.map(entry => ({ entry, url: pendingImageUrl(entry.ref) }));
    const written = new Set(applyImageFills(out, fills));
    // applyImageFills puts a crop back only on an image that is here: here a portrait may be a stand-in too.
    for (const { portraits } of pending) {
        for (const { personId, source, held } of portraits ?? []) {
            const p = out.persons[personId];
            if (!p?.photo || p.photoSource || p.photoCropHeld) continue;
            if (source) {
                p.photoSource = source;
                if (!portraitSourceHolds(out, p)) delete p.photoSource;
            } else if (held) {
                p.photoCropHeld = held;
                if (!heldPortraitCropHolds(out, p)) delete p.photoCropHeld;
            }
        }
    }
    return { data: out, standIns: [...new Set(fills.filter(f => written.has(f.entry.key)).map(f => f.url))] };
}

/**
 * The data of a send that cannot name the waiting images and so only adds:
 * without the older image a newer one is awaited for, and without a portrait
 * whose crop waits aside — sent, they would put the older image back there
 * or take the crop off. `data` is not changed.
 */
export function withoutOutdatedToSend(data: StromData, pending: readonly PendingImage[]): StromData {
    const out = sendCopy(data);
    for (const { key, expect, portraits } of pending) {
        const [kind, id] = key.split(':');
        const rec = kind === 'person' ? out.persons[id as PersonId] : kind === 'union' ? out.partnerships[id as PartnershipId] : undefined;
        if (rec && expect !== undefined && rec.photo === expect) delete rec.photo;
        for (const { personId } of portraits ?? []) {
            const p = out.persons[personId];
            if (p && !p.photoSource && !p.photoCropHeld) delete p.photo;
        }
    }
    return out;
}

// ==================== PRIORITY ====================

/**
 * People in the order their images are wanted: `first` (the cards on
 * screen), then the focus and the people around it generation by
 * generation (parents, children, partners), then nobody else (the rest
 * keeps the file's order).
 */
export function personsByNearness(data: StromData, focusId: string | null | undefined, first: Iterable<string> = [], max = 5000): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    const add = (id: string): void => {
        if (!seen.has(id) && data.persons?.[id as PersonId]) {
            seen.add(id);
            out.push(id);
        }
    };
    for (const id of first) add(id);
    if (!focusId || !data.persons?.[focusId as PersonId]) return out;
    let ring = [focusId];
    add(focusId);
    const reached = new Set<string>([focusId]);
    while (ring.length && out.length < max) {
        const next: string[] = [];
        for (const id of ring) {
            const p = data.persons[id as PersonId];
            if (!p) continue;
            const near = [...(p.parentIds ?? []), ...(p.childIds ?? [])];
            for (const uid of p.partnerships ?? []) {
                const u = data.partnerships?.[uid];
                if (u) near.push(u.person1Id === id ? u.person2Id : u.person1Id);
            }
            for (const n of near) {
                if (!n || reached.has(n)) continue;
                reached.add(n);
                next.push(n);
                add(n);
            }
        }
        ring = next;
    }
    return out;
}

// ==================== THE QUEUE ====================

/** What a load takes from the app (tests give their own). */
export interface ImageLoadDeps {
    /** The network and the hashing. */
    fetch: ImageFetchDeps;
    /** The tree open now. */
    currentTreeId(): string | null;
    /** Waited for before each batch is asked (a phone: the person's finger rests first, spec 160 K6.1). */
    rest?(): Promise<unknown>;
    /** Work that `write` of these images needs, done in parts before it (a phone); the tree may change meanwhile. */
    prepare?(treeId: string, fills: readonly ImageFill[]): Promise<void>;
    /** Put the images into the open tree `treeId` (applyImageFills on its data, no undo step); the keys written. */
    write(treeId: string, fills: readonly ImageFill[]): FieldKey[];
    /**
     * Store the open tree `treeId` with the images that came so far (each
     * IMAGE_STORE_CHARS of them, and after the last); a promise: settled
     * once that store landed (its images then references in memory).
     */
    store(treeId: string): void | Promise<unknown>;
    /** Tell the app (window events by default). */
    emit(type: string, detail: unknown): void;
    /** Images came and were checked (the images held for the research grow, spec 116). */
    arrived?(images: ReadonlyMap<string, string>): void;
    /**
     * Put images that came into the image pool now (spec 159): their
     * references by hash (one missing: its data URL goes into the tree). The
     * references are held in memory until a stored record names them
     * (media-pool.ts poolArrivedImages).
     */
    pool?(images: readonly ArrivedImage[]): Promise<ReadonlyMap<string, string>>;
    /**
     * Have the bridge make the tree's file anew: it knows only the images of
     * the last file it made (none after an update of the research), so
     * "missing" is true only after one. Throws ImageBatchFailed with why when
     * the file could not be had.
     */
    renew?(signal: AbortSignal | undefined): Promise<void>;
}

interface Item extends PendingImage {
    state: ImageLoadState;
    /** imageTag(expect), once asked for. */
    expectTag?: string;
    reason?: ImageFailReason;
    order: number;
}

const REASON_ORDER: readonly ImageFailReason[] = ['offline', 'timeout', 'missing'];

/** The events go to the window (when there is one). */
export function windowEmit(type: string, detail: unknown): void {
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') window.dispatchEvent(new CustomEvent(type, { detail }));
}

export interface ImageLoadOptions {
    treeId: string;
    /** The bridge's `<token>/images`. */
    url: string;
    pending: readonly PendingImage[];
    deps: ImageLoadDeps;
    /** People in the order their images are wanted (personsByNearness). */
    priority?: readonly string[];
    /** The hashes that did not come in the load before (a newer version of the same tree): asked, and no news when they fail again. */
    failedBefore?: ReadonlySet<string>;
    /** The hashes the bridge did not have in the load before, asked after a new file (absentShas): not a reason for another. */
    absentBefore?: ReadonlySet<string>;
    /** Images that came in the load before of the same tree (hash → image) and may not be in it: put in, not asked again. */
    came?: ReadonlyMap<string, string>;
    /** Every image came or failed (once per round; again after a retry). */
    onDone?(o: { arrived: ReadonlyMap<string, string>; failed: number }): void;
    firstBatch?: number;
    batch?: number;
    concurrency?: number;
    /** Image bytes asked at once, as far as their sizes are known (IMAGE_ASK_BYTES). */
    askBytes?: number;
    /** Images go into the tree this many bytes at a time where a write is prepared (IMAGE_WRITE_BYTES). */
    writeBytes?: number;
    /** Store after this many characters of images came (IMAGE_STORE_CHARS). */
    storeChars?: number;
    /**
     * The images stay in the research (a very large tree, spec 160 K5.2):
     * each is asked for when wanted, none by itself.
     */
    onDemand?: boolean;
    /** Those wanted are asked for by someone else (another window's load): the images come with the tree's next data. */
    askElsewhere?(keys: FieldKey[]): void;
    /**
     * A load beside the app's own, of a stored tree that is not the open one
     * (src/stored-images.ts): not the current load, its state told only here.
     */
    apart?(s: ImageLoadSnapshot): void;
}

/** The images of one load of a tree: their evidence and the asking. */
export class ImageLoadQueue {
    readonly treeId: string;
    readonly seq: number;
    private readonly items = new Map<FieldKey, Item>();
    private readonly bySha = new Map<string, FieldKey[]>();
    /** Hashes to ask, in the order wanted. */
    private waiting: string[] = [];
    private readonly inFlight = new Set<string>();
    private running = 0;
    private batches = 0;
    private rank = new Map<string, number>();
    private readonly ctl: AbortController | null = typeof AbortController === 'function' ? new AbortController() : null;
    private aborted = false;
    private unstored = false;
    /** Images that came and wait for the next write into the tree (putGathered): by hash, their values and bytes. */
    private gathered: { values: Map<string, string>; images: Map<string, ArrivedImage> } = { values: new Map(), images: new Map() };
    /** Characters of the images written and not stored yet. */
    private unstoredChars = 0;
    /** A store of the images that came, still landing. */
    private storing: Promise<void> | null = null;
    /** The batch being prepared and written now (deps.prepare). */
    private writing: Promise<void> = Promise.resolve();
    /** A round (the start, a retry) not yet told done. */
    private roundOpen = true;
    private readonly arrived = new Map<string, string>();
    private idleWaiters: (() => void)[] = [];
    /** Hashes that failed before (ImageLoadOptions.failedBefore), until the person asks for them. */
    private known: ReadonlySet<string>;
    /** Hashes the bridge does not have even after a new file of the tree (deps.renew), in this load or the one before. */
    private readonly absent: Set<string>;
    /** The one new file of this round (deps.renew): asked for when the first image is said missing. */
    private renewal: Promise<ImageFailReason | null> | null = null;
    /** Hashes asked again after that file: missing once more, they are. */
    private readonly askedAnew = new Set<string>();
    /** onDemand: all of them are wanted now (an output, a copy) — how many asked so. */
    private allWanted = 0;
    /** Where the bridge is, once it moved (reachAt). */
    private at: string | null = null;

    constructor(private readonly o: ImageLoadOptions, seq: number) {
        this.treeId = o.treeId;
        this.known = o.failedBefore ?? new Set();
        this.absent = new Set(o.absentBefore);
        this.seq = seq;
        let order = 0;
        for (const p of o.pending) {
            if (this.items.has(p.key)) continue;
            this.items.set(p.key, { ...p, state: o.onDemand && !o.came?.has(p.ref.sha) ? 'remote' : 'pending', order: order++ });
            const keys = this.bySha.get(p.ref.sha) ?? this.bySha.set(p.ref.sha, []).get(p.ref.sha)!;
            keys.push(p.key);
        }
        for (const [sha, url] of o.came ?? []) this.arrived.set(sha, url);
        if (o.priority) this.rankBy(o.priority);
        this.waiting = this.sorted([...this.bySha.keys()].filter(sha => this.waitsNow(sha)));
    }

    /** Begin asking (call once the tree with its stand-ins taken out is the open one). */
    start(): void {
        this.emitState();
        this.pump();
        // Nothing asked by itself: the load is over as it begins.
        if (this.o.onDemand) this.settle();
    }

    /** The research's bridge now (`<token>/images`; '' while it cannot be reached). */
    get url(): string {
        return this.at ?? this.o.url;
    }

    /** The bridge is at `url` now (a tree opened before its research answered, a bridge started again). True: at another address than before. */
    reachAt(url: string): boolean {
        const moved = this.url !== url;
        this.at = url;
        if (moved) this.renewal = null;
        return moved;
    }

    /** The images stay in the research until wanted. */
    isOnDemand(): boolean {
        return !!this.o.onDemand;
    }

    /**
     * Images that stay in the research are wanted now (a photo opened, a file
     * read): asked for before the others. `keys`: their places.
     */
    want(keys: readonly FieldKey[]): void {
        this.ask(keys.map(k => this.items.get(k)).filter((it): it is Item => !!it));
    }

    /**
     * Every image is wanted (an output, a copy, the tree let go of its
     * research), or those `only` takes. Ends with releaseAll.
     */
    wantAll(only?: (e: ImageLoadEntry) => boolean): void {
        this.allWanted++;
        this.ask([...this.items.values()].filter(it => !only || only(this.publicEntry(it))));
        this.emitState();
    }

    /** The output is over: what did not come (or was not asked yet) stays in the research again. */
    releaseAll(): void {
        if (!this.allWanted || --this.allWanted > 0 || this.aborted) return;
        for (const it of this.items.values()) {
            if (it.state !== 'pending' && !(it.state === 'failed' && it.reason !== 'missing')) continue;
            it.state = 'remote';
        }
        this.waiting = [];
        this.emitState();
        this.settle();
    }

    /** The research is reached again: what was opened meanwhile and did not come is asked for now. */
    wantAgain(): void {
        this.ask([...this.items.values()].filter(it => it.state === 'remote' && it.reason === 'offline'));
    }

    /** What a load asked elsewhere knows of it: `asked` are on their way, `offline` stay while the research is away. No new ask. */
    markAsked(asked: readonly FieldKey[], offline: readonly FieldKey[]): void {
        if (this.aborted) return;
        for (const k of asked) {
            const it = this.items.get(k);
            if (it?.state === 'remote') it.state = 'pending';
        }
        for (const k of offline) {
            const it = this.items.get(k);
            if (!it || it.state === 'loaded') continue;
            it.state = 'remote';
            it.reason = 'offline';
        }
        this.emitState();
    }

    private ask(items: readonly Item[]): void {
        if (this.aborted) return;
        const shas = new Set(items.filter(it => it.state === 'remote').map(it => it.ref.sha));
        if (!shas.size) return;
        for (const sha of shas) {
            for (const k of this.bySha.get(sha) ?? []) {
                const it = this.items.get(k);
                if (it?.state !== 'remote') continue;
                it.state = 'pending';
                delete it.reason;
            }
        }
        if (this.o.askElsewhere) {
            this.emitState();
            this.o.askElsewhere([...shas].flatMap(sha => this.bySha.get(sha) ?? []));
            return;
        }
        // The bridge may have started anew since: one more new file of the tree may be asked for.
        if (!this.running && !this.waiting.length) {
            this.renewal = null;
            this.askedAnew.clear();
        }
        this.roundOpen = true;
        this.waiting = [...[...shas].filter(sha => !this.inFlight.has(sha)), ...this.waiting.filter(sha => !shas.has(sha))];
        this.emitState();
        this.pump();
    }

    private waitsNow(sha: string): boolean {
        return (this.bySha.get(sha) ?? []).some(k => this.items.get(k)?.state === 'pending');
    }

    /** The bridge makes the tree's file anew (deps.renew), at most once a round: it knows the images of its last file only. */
    renewFile(): Promise<ImageFailReason | null> {
        const renew = this.o.deps.renew;
        if (!renew) return Promise.resolve(null);
        return this.renewal ??= renew(this.ctl?.signal).then(() => null, (err: unknown) => (err instanceof ImageBatchFailed ? err.reason : 'offline'));
    }

    /** The people whose images are wanted first, in order (the cards on screen, then around the focus): the queue is ordered anew. */
    setPriority(personIds: readonly string[]): void {
        if (this.aborted) return;
        this.rankBy(personIds);
        this.waiting = this.sorted(this.waiting);
    }

    /** Ask again for the images that did not come (all, or those of `keys`). */
    retry(keys?: readonly FieldKey[]): void {
        if (this.aborted) return;
        const want = keys ? new Set(keys) : null;
        const shas = new Set<string>();
        for (const it of this.items.values()) {
            if (it.state !== 'failed' || (want && !want.has(it.key))) continue;
            it.state = 'pending';
            delete it.reason;
            shas.add(it.ref.sha);
        }
        if (!shas.size) return;
        this.known = new Set();
        this.absent.clear();
        this.renewal = null;
        this.askedAnew.clear();
        this.roundOpen = true;
        for (const sha of shas) if (!this.inFlight.has(sha) && !this.waiting.includes(sha)) this.waiting.push(sha);
        this.waiting = this.sorted(this.waiting);
        this.emitState();
        this.pump();
    }

    /** No longer wait for the image of `key` (the user put another value there: their will wins). */
    drop(key: FieldKey): void {
        const it = this.items.get(key);
        if (!it) return;
        this.items.delete(key);
        const keys = (this.bySha.get(it.ref.sha) ?? []).filter(k => k !== key);
        if (keys.length) this.bySha.set(it.ref.sha, keys);
        else {
            this.bySha.delete(it.ref.sha);
            this.waiting = this.waiting.filter(s => s !== it.ref.sha);
        }
        this.emitState();
        this.settle();
    }

    /** Stop: nothing more is asked, and nothing of what is on its way goes into any tree. */
    abort(): void {
        if (this.aborted) return;
        this.aborted = true;
        this.ctl?.abort();
        this.waiting = [];
        this.wakeIdle();
    }

    isAborted(): boolean {
        return this.aborted;
    }

    /** Is its tree the open one? */
    holdsOpenTree(): boolean {
        return this.o.deps.currentTreeId() === this.treeId;
    }

    stateOf(key: FieldKey): ImageLoadState | null {
        return this.items.get(key)?.state ?? null;
    }

    entryOf(key: FieldKey): ImageLoadEntry | null {
        const it = this.items.get(key);
        return it ? this.publicEntry(it) : null;
    }

    /** Every image of the evidence. */
    entries(): ImageLoadEntry[] {
        return [...this.items.values()].map(it => this.publicEntry(it));
    }

    /** The hashes that did not come (also those of the load before, not answered yet). */
    failedShas(): Set<string> {
        return new Set([...this.items.values()].filter(it => it.state === 'failed' || (it.state === 'pending' && this.known.has(it.ref.sha))).map(it => it.ref.sha));
    }

    /** The hashes the bridge does not have, asked after a new file of the tree. */
    absentShas(): Set<string> {
        return new Set([...this.absent].filter(sha => this.bySha.has(sha)));
    }

    failedKeys(): FieldKey[] {
        return [...this.items.values()].filter(it => it.state === 'failed').map(it => it.key);
    }

    /** The images not in yet (still to come, or did not come), with what each waits with (withWaitingImages). */
    notIn(): PendingImage[] {
        if (this.aborted) return [];
        return [...this.items.values()].filter(it => it.state !== 'loaded');
    }

    /** The state of the image of hash `sha` (any of its places): on its way while one waits for it, else failed / loaded; null when not in the evidence. */
    stateOfSha(sha: string): { state: ImageLoadState; entry: ImageLoadEntry } | null {
        const keys = this.bySha.get(sha.toLowerCase()) ?? this.bySha.get(sha);
        if (!keys?.length) return null;
        const items = keys.map(k => this.items.get(k)).filter((it): it is Item => !!it);
        const it = items.find(i => i.state === 'pending') ?? items.find(i => i.state === 'failed') ?? items.find(i => i.state === 'remote') ?? items[0];
        return it ? { state: it.state, entry: this.publicEntry(it) } : null;
    }

    /**
     * What has not come (still to come or failed), as noted with the stored
     * tree (I1); empty once all came. `records`: with the records of files
     * and crops (not for an encrypted tree).
     */
    notes(records: boolean): PendingImageNotes {
        const out: PendingImageNotes = {};
        if (this.aborted) return out;
        for (const it of this.items.values()) {
            if (it.state === 'loaded') continue;
            if (it.expect !== undefined) it.expectTag ??= imageTag(it.expect);
            out[it.key] = noteOf(it, records);
        }
        return out;
    }

    /** Every image that came, by its hash (also one not in the tree yet: a load of a version holds the writes). */
    came(): ReadonlyMap<string, string> {
        return this.arrived;
    }

    /** The writes were held (holdImageWrites) and go again: asking goes on. */
    resume(): void {
        this.pump();
    }

    /** The images put into the tree so far, each where it went (for other copies of the data: I3, I5). */
    fillsWritten(): ImageFill[] {
        const out: ImageFill[] = [];
        for (const it of this.items.values()) {
            const url = it.state === 'loaded' ? this.arrived.get(it.ref.sha) : undefined;
            if (url) out.push({ entry: it, url });
        }
        return out;
    }

    snapshot(): ImageLoadSnapshot {
        let done = 0, failed = 0, left = 0, known = 0, remote = 0;
        const reasons = new Set<ImageFailReason>();
        for (const it of this.items.values()) {
            if (it.state === 'remote') {
                remote++;
                continue;
            }
            if (it.state !== 'loaded' && this.known.has(it.ref.sha)) known++;
            if (it.state === 'loaded') done++;
            else if (it.state === 'failed') {
                failed++;
                if (it.reason) reasons.add(it.reason);
            } else left++;
        }
        const total = this.items.size - remote;
        return {
            treeId: this.treeId, seq: this.seq,
            phase: this.aborted || total === 0 ? 'idle' : left > 0 ? 'running' : 'done',
            done, total, failed, left,
            reasons: REASON_ORDER.filter(r => reasons.has(r)),
            ...(known ? { known } : {}),
            ...(remote ? { remote } : {}),
            ...(this.o.onDemand && !this.allWanted ? { quiet: true as const } : {}),
        };
    }

    /** Resolves once nothing is to come (or the load stopped). */
    whenIdle(): Promise<void> {
        if (this.aborted || (this.running === 0 && !this.hasPending())) return Promise.resolve();
        return new Promise(resolve => this.idleWaiters.push(resolve));
    }

    private publicEntry(it: Item): ImageLoadEntry {
        return {
            key: it.key, sha: it.ref.sha, state: it.state, ref: it.ref,
            hasValue: it.expect !== undefined,
            ...(it.reason ? { reason: it.reason } : {}),
            owner: it.owner,
        };
    }

    private hasPending(): boolean {
        for (const it of this.items.values()) if (it.state === 'pending') return true;
        return false;
    }

    private rankBy(ids: readonly string[]): void {
        const pos = new Map<string, number>();
        ids.forEach((id, i) => { if (!pos.has(id)) pos.set(id, i); });
        this.rank = new Map();
        for (const [sha, keys] of this.bySha) {
            let best = Infinity;
            for (const k of keys) {
                for (const pid of this.items.get(k)?.owner.personIds ?? []) best = Math.min(best, pos.get(pid) ?? Infinity);
            }
            this.rank.set(sha, best);
        }
    }

    private firstOrder(sha: string): number {
        let best = Infinity;
        for (const k of this.bySha.get(sha) ?? []) best = Math.min(best, this.items.get(k)?.order ?? Infinity);
        return best;
    }

    private sorted(shas: string[]): string[] {
        const at = new Map(shas.map(s => [s, [this.rank.get(s) ?? Infinity, this.firstOrder(s)] as const]));
        return [...new Set(shas)].sort((a, b) => {
            const [ra, oa] = at.get(a)!, [rb, ob] = at.get(b)!;
            return ra !== rb ? (ra < rb ? -1 : 1) : oa - ob;
        });
    }

    /** Still the current load of the open tree. */
    private current(): boolean {
        return !this.aborted && this.o.deps.currentTreeId() === this.treeId && (currentLoad === this || !!this.o.apart);
    }

    /** A version is being put into the open tree: nothing is written into it meanwhile (a load apart writes into none). */
    private held(): boolean {
        return !this.o.apart && writesHeld();
    }

    private pump(): void {
        if (this.aborted || this.held()) return;
        const concurrency = this.o.concurrency ?? imageConcurrency(this.url, this.o.deps.fetch);
        while (this.running < concurrency && this.waiting.length) {
            // A store still landing and as much come again: no more asked until it landed (memory).
            if (this.storing && this.unstoredChars >= this.storeChars()) return;
            if (!this.current()) {
                this.abort();
                return;
            }
            const size = this.batches === 0 ? (this.o.firstBatch ?? IMAGE_FIRST_BATCH) : (this.o.batch ?? IMAGE_BATCH);
            const shas = this.waiting.splice(0, this.batchLength(Math.max(1, Math.min(size, IMAGE_BATCH))));
            this.batches++;
            this.running++;
            for (const s of shas) this.inFlight.add(s);
            void this.runBatch(shas).then(() => this.putGathered()).finally(() => {
                this.running--;
                for (const s of shas) this.inFlight.delete(s);
                this.pump();
                this.settle();
            });
        }
    }

    /**
     * How many of the waiting hashes the next ask takes: at most `max`, and
     * as far as their sizes are known no more than IMAGE_ASK_BYTES (always
     * one) — a small answer at a time (spec 159).
     */
    private batchLength(max: number): number {
        const limit = this.o.askBytes ?? IMAGE_ASK_BYTES;
        let n = 0;
        let size = 0;
        for (const sha of this.waiting) {
            if (n >= max) break;
            const k = this.bySha.get(sha)?.[0];
            const bytes = (k ? this.items.get(k)?.ref.bytes : 0) ?? 0;
            if (n > 0 && size + bytes > limit) break;
            size += bytes;
            n++;
        }
        return Math.max(1, n);
    }

    private async runBatch(shas: string[]): Promise<void> {
        const refs: ImageRef[] = [];
        for (const sha of shas) {
            const k = this.bySha.get(sha)?.[0];
            const it = k ? this.items.get(k) : undefined;
            if (it && !this.arrived.has(sha)) refs.push(it.ref);
        }
        if (!refs.length && !shas.some(s => this.bySha.has(s))) return;
        // Not joined yet: said at once, nothing is asked of the page's own address.
        if (refs.length && !this.url) return void this.fail(shas, 'offline');
        if (this.o.deps.rest) {
            await this.o.deps.rest();
            if (this.aborted) return;
        }
        let got: Awaited<ReturnType<typeof fetchImageBatch>>;
        try {
            // Those that came in the load before are here already.
            got = !refs.length ? { images: new Map(), missing: [], more: [] } : await fetchImageBatch(this.url, refs, this.o.deps.fetch, this.ctl?.signal);
        } catch (err) {
            if (this.aborted) return;
            this.fail(refs.map(r => r.sha), err instanceof ImageBatchFailed ? err.reason : 'offline');
            // Those here already go in all the same.
            if (refs.length === shas.length) return;
            got = { images: new Map(), missing: [], more: [] };
        }
        // Another tree open, another load: nothing of this goes anywhere.
        if (!this.current()) {
            this.abort();
            return;
        }
        if (got.more.length) {
            this.waiting = [...got.more.filter(s => this.bySha.has(s)), ...this.waiting];
        }
        const missing = this.missingNow(got.missing);
        const values = await this.valuesOf(got.images);
        if (!this.current()) {
            this.abort();
            return;
        }
        for (const [sha, url] of values) this.arrived.set(sha, url);
        if (values.size) this.o.deps.arrived?.(values);
        for (const sha of shas) {
            const url = this.arrived.get(sha);
            if (url !== undefined) values.set(sha, url);
        }
        for (const [sha, url] of values) this.gathered.values.set(sha, url);
        for (const [sha, img] of got.images) this.gathered.images.set(sha, img);
        // At once: a new file of the tree (missingNow) may take long.
        await this.putGathered();
        return missing;
    }

    /** Is it time to put the images that came into the tree: enough of them, nothing more to come now, or one was asked for by itself. */
    private gatheredDue(): boolean {
        if (!this.o.deps.prepare || !this.waiting.length || this.batches <= IMAGE_SINGLE_WRITES || (this.o.onDemand && !this.allWanted)) return true;
        let bytes = 0;
        for (const img of this.gathered.images.values()) bytes += img.bytes.byteLength;
        return bytes >= (this.o.writeBytes ?? IMAGE_WRITE_BYTES);
    }

    /** The images that came and are in no place yet go into the tree in one write, once it is time (gatheredDue). */
    private async putGathered(): Promise<void> {
        if (this.aborted || !this.gathered.values.size || !this.gatheredDue()) return;
        const { values, images } = this.gathered;
        this.gathered = { values: new Map(), images: new Map() };
        // A version of the tree is being put in place: they go in with it, or once it is over (cameFor, resume).
        while (this.held()) {
            await writesFree();
            if (!this.current()) {
                this.abort();
                return;
            }
        }
        const fillsNow = (): ImageFill[] => [...values].flatMap(([sha, url]) => (this.bySha.get(sha) ?? [])
            .map(k => this.items.get(k)).filter((it): it is Item => it?.state === 'pending' || it?.state === 'remote').map(entry => ({ entry, url })));
        let fills = fillsNow();
        if (!fills.length) return;
        if (!this.o.deps.prepare) {
            this.putIn(fills, values, images);
            return;
        }
        // One write at a time: the next is prepared over the tree with this one in it.
        const before = this.writing;
        let landed!: () => void;
        this.writing = new Promise<void>(resolve => { landed = resolve; });
        try {
            await before;
            if (this.current()) await this.o.deps.prepare(this.treeId, fills);
            while (this.current() && writesHeld()) await writesFree();
            if (!this.current()) {
                this.abort();
                return;
            }
            fills = fillsNow();
            this.putIn(fills, values, images);
        } finally {
            landed();
        }
    }

    /**
     * Images the bridge says it does not have. Its word holds only for the
     * last file it made, so the first time in a round it makes a new one
     * (deps.renew, at most one a round) and they are asked once more; what is
     * missing then is not there. Resolves once they are failed or asked again.
     */
    private async missingNow(shas: readonly string[]): Promise<void> {
        const renew = this.o.deps.renew;
        const again = renew ? shas.filter(s => !this.absent.has(s) && !this.askedAnew.has(s)) : [];
        const gone = shas.filter(s => !again.includes(s));
        if (renew) for (const s of gone) this.absent.add(s);
        this.fail(gone, 'missing');
        if (!renew || !again.length) return;
        const failed = await this.renewFile();
        if (this.aborted) return;
        if (failed) return void this.fail(again, failed);
        for (const s of again) {
            this.askedAnew.add(s);
            if (this.bySha.has(s) && !this.waiting.includes(s)) this.waiting.push(s);
        }
        this.waiting = this.sorted(this.waiting);
    }

    /** The images `values` that came go to their places (`fills`), and the app is told. */
    private putIn(fills: readonly ImageFill[], values: ReadonlyMap<string, string>, images: ReadonlyMap<string, ArrivedImage>): void {
        if (!fills.length) return;
        const written = new Set(this.o.deps.write(this.treeId, fills));
        const keys: FieldKey[] = [];
        for (const { entry } of fills) {
            if (written.has(entry.key)) {
                const it = this.items.get(entry.key);
                if (it) it.state = 'loaded';
                keys.push(entry.key);
            } else {
                // Its place no longer waits for it (the user's value, the person gone).
                this.drop(entry.key);
            }
        }
        if (keys.length) {
            this.unstored = true;
            // As many characters as their data URLs (a reference is short): the tree is stored as often as before.
            for (const { entry } of fills) {
                if (!written.has(entry.key)) continue;
                const img = images.get(entry.ref.sha);
                this.unstoredChars += 'data:;base64,'.length + (img?.mime ?? entry.ref.mime).length + 4 * Math.ceil((img ? img.bytes.byteLength : entry.ref.bytes ?? 0) / 3);
            }
            this.o.deps.emit(IMAGES_ARRIVED_EVENT, this.arrivedDetail(keys));
        }
        this.emitState();
        // Enough came: stored now (not after all of them), their references in memory from then on.
        if (!this.storing && this.unstoredChars >= this.storeChars() && this.current()) this.storeNow();
    }

    /**
     * The images that came as the tree takes them: put into the image pool at
     * once and named by their references (deps.pool) — the tree, the undo
     * steps and the images held never hold their text (spec 159) — or, without
     * a pool (or when it fails), their data URLs, as before.
     */
    private async valuesOf(images: ReadonlyMap<string, ArrivedImage>): Promise<Map<string, string>> {
        const out = new Map<string, string>();
        if (!images.size) return out;
        let refs: ReadonlyMap<string, string> | null = null;
        if (this.o.deps.pool) {
            try {
                refs = await this.o.deps.pool([...images.values()]);
            } catch (err) {
                console.warn('Images that came could not go into the pool now: kept as text until the tree is stored', err);
            }
        }
        for (const [sha, img] of images) out.set(sha, refs?.get(sha) ?? arrivedImageUrl(img));
        return out;
    }

    private storeChars(): number {
        return this.o.storeChars ?? IMAGE_STORE_CHARS;
    }

    /** Store the tree with the images that came (deps.store); a store still landing is waited for before more is asked. */
    private storeNow(): void {
        this.unstored = false;
        this.unstoredChars = 0;
        const out = this.o.deps.store(this.treeId);
        if (!out || typeof (out as Promise<unknown>).then !== 'function') return;
        const landed: Promise<void> = Promise.resolve(out).then(() => undefined, () => undefined).then(() => {
            if (this.storing !== landed) return;
            this.storing = null;
            if (this.aborted) return;
            if (this.unstoredChars >= this.storeChars() && this.current()) this.storeNow();
            this.pump();
            this.settle();
        });
        this.storing = landed;
    }

    /** Images of the tree stored (image-intern.ts): those kept here take their references too. */
    internArrived(map: ReadonlyMap<string, string>): void {
        for (const [sha, url] of this.arrived) {
            const ref = map.get(url);
            if (ref !== undefined) this.arrived.set(sha, ref);
        }
        for (const [sha, url] of this.gathered.values) {
            const ref = map.get(url);
            if (ref !== undefined) this.gathered.values.set(sha, ref);
        }
    }

    private fail(asked: readonly string[], reason: ImageFailReason): void {
        if (!asked.length) return;
        let shas = asked;
        // The research cannot be reached: the rest of a very large tree is not tried one ask after another.
        if (this.o.onDemand && reason === 'offline') {
            shas = [...asked, ...this.waiting];
            this.waiting = [];
        }
        // A single photo that was opened: it is still in the research, and is asked for again when opened again.
        const back = this.o.onDemand && !this.allWanted && reason !== 'missing';
        for (const sha of shas) {
            // Answered: wanted again from here on (also by a listener of the state below), it is asked anew.
            this.inFlight.delete(sha);
            for (const k of this.bySha.get(sha) ?? []) {
                const it = this.items.get(k);
                if (it && it.state === 'pending') {
                    it.state = back ? 'remote' : 'failed';
                    it.reason = reason;
                }
            }
        }
        this.emitState();
    }

    private arrivedDetail(keys: FieldKey[]): ImagesArrivedDetail {
        const persons = new Set<PersonId>(), unions = new Set<PartnershipId>(), sources = new Set<string>(), media = new Set<string>();
        for (const k of keys) {
            const it = this.items.get(k);
            if (!it) continue;
            if (k.startsWith('person:')) persons.add(it.owner.personIds[0]);
            else if (k.startsWith('media:')) for (const p of it.owner.personIds) persons.add(p);
            if (it.owner.partnershipId) unions.add(it.owner.partnershipId);
            if (it.owner.sourceId) sources.add(it.owner.sourceId);
            if (it.owner.mediaId) media.add(it.owner.mediaId);
        }
        return { treeId: this.treeId, seq: this.seq, keys, personIds: [...persons], partnershipIds: [...unions], sourceIds: [...sources], mediaIds: [...media] };
    }

    private emitState(): void {
        if (this.o.apart) return void this.o.apart(this.snapshot());
        if (currentLoad !== this) return;
        const s = this.snapshot();
        this.o.deps.emit(IMAGES_STATE_EVENT, s);
        tellState(s);
    }

    /** Tell that nothing loads any more (this load was let go). */
    emitIdle(): void {
        const s: ImageLoadSnapshot = { treeId: null, seq: this.seq, phase: 'idle', done: 0, total: 0, failed: 0, left: 0, reasons: [] };
        this.o.deps.emit(IMAGES_STATE_EVENT, s);
        tellState(s);
    }

    /** Nothing more to come: the tree is stored once, and whoever waits is told. */
    private settle(): void {
        if (this.aborted || this.running > 0 || this.waiting.length || this.hasPending()) return;
        if (this.unstored && this.current()) this.storeNow();
        if (this.roundOpen) {
            this.roundOpen = false;
            this.o.onDone?.({ arrived: this.arrived, failed: this.failedKeys().length });
        }
        this.wakeIdle();
    }

    private wakeIdle(): void {
        const list = this.idleWaiters;
        this.idleWaiters = [];
        for (const fn of list) fn();
    }
}

// ==================== THE APP'S ONE LOAD ====================

let currentLoad: ImageLoadQueue | null = null;
let loadSeq = 0;
/** What came for a tree whose data were just replaced (hash → image): for the load that follows of the same tree. */
let cameBefore: { treeId: string; images: ReadonlyMap<string, string> } | null = null;
/** How many loads of a version hold the writes of images now, and who waits for the last of them. */
let writeHolds = 0;
let freeWaiters: (() => void)[] = [];

const writesHeld = (): boolean => writeHolds > 0;
const writesFree = (): Promise<void> => new Promise(resolve => { freeWaiters.push(resolve); });

/** The images' writes held (holdImageWrites). */
export interface ImageWritesHold {
    /** The writes go again (nothing when released already). */
    release(): void;
    /** Held again after a release (a question asked on the way). */
    again(): void;
}

/**
 * Images on their way write nothing into the tree until this is released:
 * a research's version is being read against the tree in parts, and the tree
 * must stand still under it. What comes meanwhile waits, goes in with the
 * version (cameFor) or after it; nothing more is asked.
 */
export function holdImageWrites(): ImageWritesHold {
    let held = false;
    const hold: ImageWritesHold = {
        release(): void {
            if (!held) return;
            held = false;
            if (--writeHolds > 0) return;
            cameBefore = null;
            const list = freeWaiters;
            freeWaiters = [];
            for (const fn of list) fn();
            currentLoad?.resume();
        },
        again(): void {
            if (held) return;
            held = true;
            writeHolds++;
        },
    };
    hold.again();
    return hold;
}

/**
 * Once no load of a version holds the tree still (holdImageWrites): the app's other writes of its own (a house's
 * automatic portrait, the marks of quality) wait here, then read the tree anew, so a load is not matched again for them.
 */
export async function treeWritesFree(): Promise<void> {
    while (writesHeld()) await writesFree();
}
const stateListeners = new Set<(s: ImageLoadSnapshot) => void>();

function tellState(s: ImageLoadSnapshot): void {
    for (const fn of [...stateListeners]) fn(s);
}

/** Listen to the state of the current load (as `strom:images-state`, without a window); returns the unsubscribe. */
export function onImageLoadState(fn: (s: ImageLoadSnapshot) => void): () => void {
    stateListeners.add(fn);
    return () => { stateListeners.delete(fn); };
}

/**
 * Begin loading the images of `o.pending` into tree `o.treeId` (the open
 * one): any earlier load stops (its images go nowhere). Null when nothing
 * waits.
 */
export function startImageLoad(o: ImageLoadOptions): ImageLoadQueue | null {
    const came = imageLoads.cameFor(o.treeId);
    resetImageLoads();
    if (!o.pending.length) return null;
    const q = new ImageLoadQueue({ ...o, ...(came.size && !o.came ? { came } : {}) }, ++loadSeq);
    currentLoad = q;
    q.start();
    return q;
}

/** A load of the images of a stored tree that is not the open one, beside the app's own (`o.apart`). */
export function startImageLoadApart(o: ImageLoadOptions & Required<Pick<ImageLoadOptions, 'apart'>>): ImageLoadQueue {
    const q = new ImageLoadQueue(o, ++loadSeq);
    q.start();
    return q;
}

/** Stop the current load and forget its evidence (another load of the research, tests). */
export function resetImageLoads(): void {
    cameBefore = null;
    const q = currentLoad;
    if (!q) return;
    currentLoad = null;
    q.abort();
    q.emitIdle();
}

const IDLE: ImageLoadSnapshot = { treeId: null, seq: 0, phase: 'idle', done: 0, total: 0, failed: 0, left: 0, reasons: [] };

/** The images of the current load, as the UI asks about them. */
/** The images waited for when a view was last made (imageLoads.viewMark). */
let viewed: { load: ImageLoadQueue; keys: string[] } | null = null;
let viewMarks = 0;

export const imageLoads = {
    /** The current load (null when none). */
    current(): ImageLoadQueue | null {
        return currentLoad;
    },
    /** The images that came for tree `treeId` in its load now, or in the one its data's replacement just ended (hash → image). */
    cameFor(treeId: string): ReadonlyMap<string, string> {
        if (currentLoad?.treeId === treeId) return currentLoad.came();
        return cameBefore?.treeId === treeId ? cameBefore.images : new Map();
    },
    /** The state of the image of `key` in the open tree; null when it is not waited for. */
    stateOf(key: FieldKey): ImageLoadState | null {
        return currentLoad?.stateOf(key) ?? null;
    },
    /** The image of `key` is still on its way. */
    isPending(key: FieldKey): boolean {
        return currentLoad?.stateOf(key) === 'pending';
    },
    entryOf(key: FieldKey): ImageLoadEntry | null {
        return currentLoad?.entryOf(key) ?? null;
    },
    snapshot(): ImageLoadSnapshot {
        return currentLoad?.snapshot() ?? { ...IDLE, seq: loadSeq };
    },
    /** The user put another value there: the image is no longer waited for. */
    drop(key: FieldKey): void {
        currentLoad?.drop(key);
    },
    /** Ask again for those that did not come (all, or `keys`). */
    retry(keys?: readonly FieldKey[]): void {
        currentLoad?.retry(keys);
    },
    failedKeys(): FieldKey[] {
        return currentLoad?.failedKeys() ?? [];
    },
    /** The image of `key` is not in yet: on its way, or did not come (it still counts as the tree's image). */
    onItsWay(key: FieldKey): boolean {
        const s = currentLoad?.stateOf(key);
        return s === 'pending' || s === 'failed' || s === 'remote';
    },
    /** The image of `key` stays in the research (its small picture is shown). */
    isRemote(key: FieldKey): boolean {
        return currentLoad?.stateOf(key) === 'remote';
    },
    /**
     * The hash of the image of `key` shown by its small picture: one that
     * stays in the research, also while it is on its way because it was
     * opened or an output wants it. Null: shown as ever.
     */
    thumbOf(key: FieldKey): string | null {
        const e = currentLoad?.isOnDemand() ? currentLoad.entryOf(key) : null;
        return e && (e.state === 'remote' || e.state === 'pending') ? e.ref.sha : null;
    },
    /** The same of an image named by its hash (a stand-in of the shown data). */
    thumbOfSha(sha: string): boolean {
        const s = currentLoad?.isOnDemand() ? currentLoad.stateOfSha(sha)?.state : null;
        return s === 'remote' || s === 'pending';
    },
    /**
     * An image opened whole: on its way, not come, or only in the research
     * while that cannot be reached ('research'). Null: nothing is waited for.
     */
    openState(key: FieldKey): 'loading' | 'failed' | 'research' | null {
        const e = currentLoad?.entryOf(key);
        if (!e || e.state === 'loaded') return null;
        return e.state === 'pending' ? 'loading' : e.state === 'failed' ? 'failed' : 'research';
    },
    /** Images that stay in the research are wanted now (opened, edited, read): `keys` their places. */
    want(keys: readonly FieldKey[]): void {
        currentLoad?.want(keys);
    },
    /** The place of the image with this hash in the open tree (one still on its way first); null: not of this load. */
    placeOfSha(sha: string): FieldKey | null {
        return currentLoad?.stateOfSha(sha)?.entry.key ?? null;
    },
    /** The state of a stand-in's image (pendingImageOf(url).sha) in the current load; null when not waited for. */
    stateOfSha(sha: string): { state: ImageLoadState; entry: ImageLoadEntry } | null {
        return currentLoad?.stateOfSha(sha) ?? null;
    },
    /**
     * The open tree's data as the app shows and counts them while images
     * are on their way (withWaitingImages): `data` itself when nothing waits.
     * Never stored, never an output.
     */
    view(data: StromData): StromData {
        const q = currentLoad;
        if (!q || q.isAborted() || !q.holdsOpenTree()) return data;
        const waiting = q.notIn();
        return waiting.length ? withWaitingImages(data, waiting) : data;
    },
    /** What `view` adds to the open tree's data: the same number while the same images are waited for, '' for nothing. */
    viewMark(): string {
        const q = currentLoad;
        if (!q || q.isAborted() || !q.holdsOpenTree()) return '';
        const waiting = q.notIn();
        if (!waiting.length) return '';
        const was = viewed;
        if (!was || was.load !== q || was.keys.length !== waiting.length || was.keys.some((k, i) => k !== waiting[i]!.key)) {
            viewed = { load: q, keys: waiting.map(w => w.key) };
            viewMarks++;
        }
        return String(viewMarks);
    },
    /**
     * The crops of source `sourceId` not in the open tree yet (on their way,
     * or did not come), in their order: what a source's thumbnail, viewer and
     * editor show for them (spec 116 §5). Display only.
     */
    waitingExcerpts(sourceId: string): { key: FieldKey; state: ImageLoadState; reason?: ImageFailReason; ref: ImageRef; record: SourceExcerpt }[] {
        const q = currentLoad;
        if (!q || q.isAborted() || !q.holdsOpenTree()) return [];
        const prefix = `excerpt:${sourceId}:`;
        const out: { key: FieldKey; state: ImageLoadState; reason?: ImageFailReason; ref: ImageRef; record: SourceExcerpt }[] = [];
        for (const p of q.notIn()) {
            if (!p.key.startsWith(prefix) || !p.excerpt) continue;
            const state = q.stateOf(p.key);
            const reason = q.entryOf(p.key)?.reason;
            if (state && state !== 'loaded') out.push({ key: p.key, state, ...(reason ? { reason } : {}), ref: p.ref, record: p.excerpt.record });
        }
        return out;
    },
    setPriority(personIds: readonly string[]): void {
        currentLoad?.setPriority(personIds);
    },
    /** The data of tree `treeId` were replaced as a whole (a load, an import): its images on their way go nowhere. */
    onDataReplaced(treeId: string | null): void {
        if (!currentLoad || currentLoad.treeId !== treeId) return;
        const images = currentLoad.came();
        resetImageLoads();
        // Kept only for the load of a version under way: its own load of images follows in the same step.
        if (writesHeld()) cameBefore = { treeId, images };
    },
    /** Another tree is open now: a load of any other tree stops, its evidence forgotten. */
    onTreeSwitch(treeId: string | null): void {
        if (cameBefore && cameBefore.treeId !== treeId) cameBefore = null;
        if (currentLoad && currentLoad.treeId !== treeId) resetImageLoads();
    },
    reset: resetImageLoads,
};

// ==================== OUTPUTS WAIT FOR THE PHOTOS (§8, K1.7) ====================

/** How the wait before an output ended: all came, made without those that did not, or not made. */
export type AwaitImagesResult = 'ready' | 'without' | 'cancelled';
/** The choice once some did not come: ask again, make the output without them, or not at all. */
export type AwaitImagesChoice = 'retry' | 'without' | 'cancel';

export interface AwaitImagesOptions {
    /** The output (its toast's title). */
    title: string;
    /** Aborted: the wait ends 'cancelled' (the output's window closed…). */
    signal?: AbortSignal;
    /** The tree the output is made of (none: any); the photos of another tree are not waited for. */
    treeId?: string | null;
    /** Of a very large tree, whose images stay in the research: those the output needs (none given: all). */
    only?(e: ImageLoadEntry): boolean;
    /** A load apart (startImageLoadApart) to wait for instead of the app's own. */
    apart?: ImageLoadQueue;
}

/** What the wait shows (the app's progress toast; a test's record). */
export interface AwaitImagesView {
    /** Photos on their way: the count anew (the first call shows the wait; `cancel` ends it 'cancelled'). */
    waiting(title: string, s: ImageLoadSnapshot, cancel: () => void): void;
    /** Some did not come: the three choices (Try again, Continue without N photos, Cancel). */
    ask(title: string, s: ImageLoadSnapshot): Promise<AwaitImagesChoice>;
    /** The wait is over: what it showed goes. */
    close(): void;
}

/** Has an output of tree `treeId` (none: any) photos to wait for: some still on their way, or not loaded? */
export function imagesToAwait(treeId?: string | null, only?: AwaitImagesOptions['only']): boolean {
    const q = currentLoad;
    if (!q || q.isAborted() || (treeId != null && q.treeId !== treeId)) return false;
    const s = q.snapshot();
    if (s.left > 0 || s.failed > 0) return true;
    return !!s.remote && (!only || q.entries().some(e => e.state === 'remote' && only(e)));
}

/**
 * Before an output (print, a file, the book): wait until the tree's photos
 * came, so none is made without them. Nothing to wait for: 'ready' at once,
 * nothing shown. Else the view counts them (Cancel: 'cancelled'); all came:
 * 'ready'; some did not: the view asks — Try again waits anew, Continue
 * without makes the output from the data as they are ('without', the one
 * deliberate way to an output without them), Cancel ('cancelled'). The load
 * let go meanwhile: a new load of the same tree is waited for instead; the
 * same tree still open without one: 'ready'; another tree open: 'cancelled'.
 */
export async function awaitTreeImages(o: AwaitImagesOptions, view: AwaitImagesView): Promise<AwaitImagesResult> {
    let q = o.apart ?? currentLoad;
    if (!q || (!o.apart && !imagesToAwait(o.treeId, o.only))) return 'ready';
    if (o.signal?.aborted) return 'cancelled';
    let cancelled = false;
    let wake: (() => void) | null = null;
    const cancel = (): void => {
        cancelled = true;
        wake?.();
    };
    o.signal?.addEventListener('abort', cancel, { once: true });
    let counting = false;
    /** The loads whose images all were wanted for this (a very large tree). */
    const wanted = new Set<ImageLoadQueue>();
    const off = onImageLoadState(s => {
        if (counting && !cancelled && q && s.treeId === q.treeId && s.seq === q.seq && s.phase === 'running') view.waiting(o.title, s, cancel);
    });
    try {
        for (;;) {
            const load: ImageLoadQueue = q!;
            if (!o.apart && (load.isAborted() || currentLoad !== load)) {
                const next = currentLoad;
                if (next && next.treeId === load.treeId && !next.isAborted()) {
                    q = next;
                    continue;
                }
                return load.holdsOpenTree() ? 'ready' : 'cancelled';
            }
            if (load.isOnDemand() && !wanted.has(load)) {
                wanted.add(load);
                load.wantAll(o.only);
            }
            const s = load.snapshot();
            if (s.left > 0) {
                counting = true;
                view.waiting(o.title, s, cancel);
                await new Promise<void>(resolve => {
                    wake = resolve;
                    void load.whenIdle().then(resolve);
                });
                wake = null;
                counting = false;
                if (cancelled) return 'cancelled';
                continue;
            }
            if (s.failed === 0) return 'ready';
            const choice = await new Promise<AwaitImagesChoice>(resolve => {
                wake = () => resolve('cancel');
                void view.ask(o.title, s).then(resolve);
            });
            wake = null;
            if (cancelled || choice === 'cancel') return 'cancelled';
            if (choice === 'without') return 'without';
            load.retry(load.failedKeys());
        }
    } finally {
        off();
        o.signal?.removeEventListener('abort', cancel);
        for (const load of wanted) load.releaseAll();
        view.close();
    }
}
