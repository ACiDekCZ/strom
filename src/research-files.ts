/**
 * The files (portraits, couples' photos, attachments) a tree has from its
 * research, kept with the tree's metadata (TreeMetadata.researchFiles): what
 * tells a file somebody took off from one that never got into the stored tree
 * (1222). A send that says it carries every file (`?media=app`) has the
 * research remove what is missing in it, so a file may be missing only when a
 * step here took it off. One missing without such a step is lost: the send
 * then only adds, and the file is asked from the research again.
 */

import { convertToStrom, parseGedcom } from './ged-parser.js';
import { takePendingImages, type FieldKey, type ImageFill, type PendingImage } from './image-loads.js';
import { placeKey, treeMedia } from './media.js';
import { knownSha } from './research-media-ref.js';
import { findImageRefs } from './research-image-refs.js';
import { stabilizeIds } from './research-link.js';
import type { FilesTold } from './files-told.js';
import { ORIGINAL_ONLY_DATA_URL } from './validation.js';
import type { Attachment, MediaPlace, PartnershipId, PersonId, PortraitSource, StromData } from './types.js';

/** A file's place in the tree (image-loads.ts FieldKey, never a source's crop) → the hash of its image, '' when not known. */
export type ResearchFiles = Record<FieldKey, string>;

const isFile = (key: string): boolean => /^(person|union|media):/.test(key);

function valueAt(data: StromData, key: string): Attachment | string | undefined {
    const [kind, id] = key.split(':');
    if (kind === 'person') return data.persons?.[id as PersonId]?.photo;
    if (kind === 'union') return data.partnerships?.[id as PartnershipId]?.photo;
    return data.media?.[id];
}

/** Is there nothing for the file to be in: its person or couple is gone. */
function ownerGone(data: StromData, key: string): boolean {
    const [kind, id] = key.split(':');
    return kind === 'person' ? !data.persons?.[id as PersonId] : kind === 'union' ? !data.partnerships?.[id as PartnershipId] : false;
}

const placeHere = (data: StromData, pl: MediaPlace): boolean => ('personId' in pl ? !!data.persons?.[pl.personId]
    : 'sourceId' in pl ? !!data.sources?.[pl.sourceId] : !!data.partnerships?.[pl.partnershipId]);

/** Every file `data` has, and those it waits for (`pending`). */
export function researchFilesOf(data: StromData, pending: readonly PendingImage[] = []): ResearchFiles {
    const out: ResearchFiles = {};
    for (const p of Object.values(data.persons ?? {})) if (p?.photo) out[`person:${p.id}:photo`] = knownSha(p.photo) ?? '';
    for (const u of Object.values(data.partnerships ?? {})) if (u?.photo) out[`union:${u.id}:photo`] = knownSha(u.photo) ?? '';
    for (const a of treeMedia(data)) out[`media:${a.id}`] = (a.originalOnly ? a.original?.sha256?.toLowerCase() : a.dataUrl ? knownSha(a.dataUrl) : undefined) ?? '';
    for (const p of pending) if (isFile(p.key)) out[p.key] = p.ref.sha.toLowerCase();
    return out;
}

/** `files` with those `data` has; the same object when it has no other. */
export function withResearchFilesOf(files: ResearchFiles, data: StromData): ResearchFiles {
    const fresh = Object.entries(researchFilesOf(data)).filter(([key, sha]) => files[key] === undefined || (!!sha && files[key] !== sha));
    return fresh.length ? { ...files, ...Object.fromEntries(fresh) } : files;
}

/** The files of `files` that `data` does not have, its people and couples being there. */
export function missingFiles(files: ResearchFiles, data: StromData): ResearchFiles {
    return Object.fromEntries(Object.entries(files).filter(([key]) => !valueAt(data, key) && !ownerGone(data, key)));
}

/** `data` without the files of `keys` (attachments, portraits, couples' photos): a comparison with it says nothing of them. */
export function withoutFiles(data: StromData, keys: readonly string[]): StromData {
    const of = (kind: string, end = ''): Set<string> => new Set(keys.filter(k => k.startsWith(`${kind}:`) && k.endsWith(end)).map(k => k.slice(kind.length + 1, k.length - end.length)));
    const ids = of('media'), persons = of('person', ':photo'), couples = of('union', ':photo');
    const bare = <T extends { photo?: string }>(all: Record<string, T>, off: Set<string>): Record<string, T> =>
        Object.fromEntries(Object.entries(all).map(([id, x]) => [id, off.has(id) ? { ...x, photo: undefined } : x]));
    return {
        ...data,
        ...(ids.size && data.media ? { media: Object.fromEntries(Object.entries(data.media).filter(([id]) => !ids.has(id))) } : {}),
        ...(persons.size ? { persons: bare(data.persons, persons) } : {}),
        ...(couples.size ? { partnerships: bare(data.partnerships, couples) } : {}),
    };
}

/** The files of `files` that `data` neither has nor waits for: nobody took them off, they are lost. */
export function lostFiles(files: ResearchFiles, data: StromData, pending: readonly PendingImage[]): FieldKey[] {
    const waits = new Set<string>(pending.map(p => p.key));
    return Object.keys(missingFiles(files, data)).filter(key => !waits.has(key));
}

/** `files` after a step here from `before` to `after`: what the step took off is expected no more. The same object when nothing. */
export function researchFilesAfterStep(files: ResearchFiles, before: StromData, after: StromData, pending: readonly PendingImage[]): ResearchFiles {
    const off = new Set<string>(Object.keys(files).filter(key => (!!valueAt(before, key) && !valueAt(after, key)) || (ownerGone(after, key) && !ownerGone(before, key))));
    // A file still on its way whose every place went with the step (its person deleted).
    for (const p of pending) {
        if (p.media && files[p.key] !== undefined && p.media.places.some(pl => placeHere(before, pl)) && !p.media.places.some(pl => placeHere(after, pl))) off.add(p.key);
    }
    return off.size ? Object.fromEntries(Object.entries(files).filter(([key]) => !off.has(key))) : files;
}

/** The research's version `text` (its images by their hash) as the tree `data` would take it, each image a stand-in. */
export function researchVersionStandIns(text: string, data: StromData): StromData {
    const refs = new Map(findImageRefs(text).map(r => [r.sha, r]));
    return stabilizeIds(convertToStrom(parseGedcom(text), { pendingImages: refs }).data, data);
}

/** Whose file it is, without the event: what a step noted of a file (files-told.ts) is compared by. */
const ownerOf = (place: string): string => place.split(':').slice(0, 2).join(':');

/** What a comparison with the research's version says of the files a tree lost (findLostFiles). */
export interface FoundFiles {
    /** Those the research gives: to be asked for as any image still on its way, in their old place. */
    pending: PendingImage[];
    /** Those it has but gives no copy of (a PDF named alone): put back as a load of the version has them, named by their original (1223). */
    named: ImageFill[];
    /** Those it has in another form, or a portrait it only names: expected on, the tree's sends only add. */
    kept: ResearchFiles;
}

/**
 * What of the research's version (`research`, researchVersionStandIns) tree
 * `data` lost: files it neither has nor waits for (`waiting`). `lost`: the
 * keys lost by the tree's own record (`files`, TreeManager.researchFilesLost)
 * — only those come back, in their old place; 'unknown' for a tree of an older
 * app: what a step here is known to have taken off (`told`) stays off, the
 * rest counts as lost. `shas`: the hashes of the tree's images. One in
 * neither list the research does not have. `names`: does the version's file say this hash anywhere.
 */
export function findLostFiles(o: { research: StromData; data: StromData; files: ResearchFiles | null; lost: readonly FieldKey[] | 'unknown';
    told: FilesTold | undefined; waiting: readonly PendingImage[]; shas: ReadonlyMap<string, string>;
    names?: (sha: string) => boolean }): FoundFiles {
    const { data, lost } = o;
    const files = o.files ?? {};
    const shaOf = (p: PendingImage): string => p.ref.sha.toLowerCase();
    const originalOf = (a: Attachment | undefined): string => a?.original?.sha256?.toLowerCase() ?? '';
    const version = takePendingImages(o.research, null).pending.filter(p => isFile(p.key));
    const waits = new Set<string>(o.waiting.map(p => p.key));
    const photos = version.filter(p => !p.media && !waits.has(p.key) && !valueAt(data, p.key) && !ownerGone(data, p.key) && (lost === 'unknown' || lost.includes(p.key)));

    /** The tree's own file of each hash (its picture's, its original's), here or on its way. */
    const here = new Map<string, string>();
    for (const a of treeMedia(data)) for (const sha of [originalOf(a), a.dataUrl ? o.shas.get(a.dataUrl) : undefined]) if (sha && a.id) here.set(sha, a.id);
    for (const p of o.waiting) if (p.media?.id) for (const sha of [originalOf(p.media), shaOf(p)]) if (sha) here.set(sha, p.media.id);
    /** The version's file → the tree's: the one it has, or the lost one it was. */
    const ids = new Map<string, string>();
    /** The version's files the tree has not; `alone`: one the research gives no copy of. */
    let missing: Array<{ p: PendingImage; media: Attachment; alone: boolean }> = [];
    const order = Object.keys(o.research.media ?? {});
    const alone = treeMedia(o.research).filter(a => a.originalOnly && originalOf(a))
        .map((a): PendingImage => ({ key: `media:${a.id}`, ref: { sha: originalOf(a) } as PendingImage['ref'], owner: { personIds: [], mediaId: a.id }, media: a,
            mediaAfter: order.slice(0, order.indexOf(a.id!)) }));
    for (const p of [...version, ...alone]) {
        if (!p.media?.id) continue;
        const id = here.get(shaOf(p)) ?? here.get(originalOf(p.media));
        const places = p.media.places.filter(pl => placeHere(data, pl));
        if (id) ids.set(p.media.id, id);
        else if (places.length) missing.push({ p, media: { ...p.media, places }, alone: alone.includes(p) });
    }
    const out: PendingImage[] = [];
    const named: ImageFill[] = [];
    const kept: ResearchFiles = {};
    const take = (m: (typeof missing)[number], key: string): void => {
        const id = key.slice('media:'.length);
        ids.set(m.media.id!, id);
        const entry: PendingImage = { ...m.p, key, media: { ...m.media, id }, owner: { ...m.p.owner, mediaId: id } };
        if (m.alone) named.push({ entry, url: ORIGINAL_ONLY_DATA_URL });
        else out.push(entry);
        missing = missing.filter(x => x !== m);
    };
    const gone = new Set(lost === 'unknown' ? [] : lost.filter(k => k.startsWith('media:')));
    for (const key of gone) {
        const m = files[key] && missing.find(x => shaOf(x.p) === files[key] || originalOf(x.media) === files[key]);
        if (!m) continue;
        gone.delete(key);
        take(m, key);
    }
    // A portrait or a couple's photo the version only names (nothing to ask for): never lost for good, never sent as taken away.
    if (lost !== 'unknown') for (const key of lost) {
        if (!key.startsWith('media:') && files[key] && !photos.some(p => p.key === key) && o.names?.(files[key])) kept[key] = files[key];
    }
    // The files steps here took off, by whose they were (their ids name nothing in the version): as many taken off
    // there as are missing are those. Some of them lost too: not known which, none is taken off.
    const off = new Map<string, number>();
    for (const [k, has] of Object.entries(o.told ?? {})) {
        const [id, place] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)];
        if (!has || !id || id.startsWith('~') || !place || place.startsWith('~') || data.media?.[id]) continue;
        off.set(ownerOf(place), (off.get(ownerOf(place)) ?? 0) + 1);
    }
    const owners = (m: (typeof missing)[number]): Set<string> => new Set(m.media.places.map(pl => ownerOf(placeKey(pl))));
    const lacks = new Map<string, number>();
    for (const m of missing) for (const w of owners(m)) lacks.set(w, (lacks.get(w) ?? 0) + 1);
    missing = missing.filter(m => ![...owners(m)].some(w => (off.get(w) ?? 0) >= lacks.get(w)!));
    if (lost === 'unknown') for (const m of missing) take(m, `media:${m.media.id}`);
    // One noted before its hash was known: any the tree has not is taken for it. One of another hash: maybe one of those.
    else for (const key of gone) {
        if (missing.length && !files[key]) take(missing[0], key);
        else if (missing.length) kept[key] = files[key];
    }
    // A portrait's crop names the file it was cut from: the tree's own record of it.
    const source = (s: PortraitSource): PortraitSource => {
        const id = s.attachmentId && ids.get(s.attachmentId);
        return id ? { ...s, attachmentId: id } : s;
    };
    return {
        pending: [...photos, ...out].map(p => (p.portraits ? { ...p, portraits: p.portraits.map(a => (a.source ? { ...a, source: source(a.source) } : a)) } : p)),
        named,
        kept,
    };
}
