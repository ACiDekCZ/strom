/**
 * Connecting a file the GEDCOM only names (ExternalMediaRef) to the freshly
 * converted data: an image becomes the person's portrait (the first one) or an
 * image attachment, a PDF a document; a family's picture becomes the couple's
 * photo (spec 107), shrunk like an attachment because portraits are cut from it;
 * a picture of a citation a file of the source entry the citation became (spec 214).
 *
 * The readers turning a file into a data URL are passed in (canvas work in the
 * browser), so the decisions here stay testable without one.
 */

import { addPersonMedia, givePortraitsRecords, putMedia, treeMedia } from './media.js';
import { Attachment, PersonId, PartnershipId, StromData } from './types.js';
import { uniqueIdSuffix } from './ids.js';
import { MAX_PDF_BYTES } from './attachments.js';
import { dropMediaLink, mediaFileName } from './import-origin.js';
import { strings } from './strings.js';

/** The part of an ExternalMediaRef the connecting needs. */
export interface GedcomMediaTarget {
    personId?: PersonId;
    partnershipId?: PartnershipId;
    sourceId?: string;
    title?: string;
    date?: string;
    filePath?: string;
}

/** File to data URL: a square-cropped portrait, an attachment-sized image, a file as it is. */
export interface GedcomMediaReaders {
    portrait(file: File): Promise<string>;
    image(file: File): Promise<string>;
    raw(file: File): Promise<string>;
}

/** What a connected file became (counted in the import's result). */
export type GedcomMediaAttached = 'portrait' | 'attachment' | 'couplePhoto' | 'sourceFile';

/** A picked file: its name, and with a whole folder picked its path from that folder (`foto/a/1.jpg`). */
export interface PickedMediaFile {
    name: string;
    path?: string;
}

/** The names on a path, compared as names of one file are: either slash, no case, one form of accented letters. */
const pathNames = (path: string): string[] => {
    let p = path;
    if (/^https?:\/\//i.test(p)) {
        p = p.split(/[?#]/)[0];
        try { p = decodeURIComponent(p); } catch { /* as written */ }
    }
    return p.normalize('NFC').toLowerCase().split(/[\\/]/).filter(s => s && s !== '.');
};

/**
 * Which picked file each path a GEDCOM names is. A file of the same name; of
 * several the one whose folders agree with the path the furthest from its
 * end. Nothing is guessed: two files that agree as far (one name in two
 * folders), or one file two paths name as well, are `ambiguous` (indexes of
 * `paths`); a path whose file another path names better is not among the files.
 * The paths are another program's words: only compared, never opened.
 */
export function matchGedcomMediaFiles(paths: readonly string[], files: readonly PickedMediaFile[]): { files: Map<number, number>; ambiguous: number[] } {
    const byName = new Map<string, { i: number; names: string[] }[]>();
    files.forEach((f, i) => {
        const names = pathNames(f.path || f.name);
        const last = names[names.length - 1];
        if (!last) return;
        const list = byName.get(last);
        if (list) list.push({ i, names });
        else byName.set(last, [{ i, names }]);
    });
    const agree = (a: readonly string[], b: readonly string[]): number => {
        let n = 0;
        while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
        return n;
    };
    // One path of several records (the same picture at two events) is asked once.
    const found = new Map<string, { file: number; score: number } | 'ambiguous' | null>();
    const claims = new Map<number, { key: string; score: number }[]>();
    const keys = paths.map(p => pathNames(p));
    for (const names of keys) {
        const key = names.join('/');
        if (found.has(key)) continue;
        const scored = (byName.get(names[names.length - 1] ?? '') ?? []).map(f => ({ file: f.i, score: agree(names, f.names) }));
        const best = Math.max(0, ...scored.map(s => s.score));
        const top = scored.filter(s => s.score === best);
        found.set(key, top.length === 0 ? null : top.length > 1 ? 'ambiguous' : top[0]);
        if (top.length === 1) claims.set(top[0].file, [...(claims.get(top[0].file) ?? []), { key, score: best }]);
    }
    for (const list of claims.values()) {
        if (list.length < 2) continue;
        const best = Math.max(...list.map(c => c.score));
        const alone = list.filter(c => c.score === best).length === 1;
        for (const c of list) if (c.score < best) found.set(c.key, null); else if (!alone) found.set(c.key, 'ambiguous');
    }
    const out = { files: new Map<number, number>(), ambiguous: [] as number[] };
    keys.forEach((names, i) => {
        const f = found.get(names.join('/'));
        if (f === 'ambiguous') out.ambiguous.push(i);
        else if (f) out.files.set(i, f.file);
    });
    return out;
}

/**
 * Connect one file to the person, couple or source of its reference. Returns what it
 * became, or null when it fits nowhere (an unknown target, a couple that has
 * its photo already, a type that is neither an image nor a PDF within the
 * limit, a file that cannot be read). The reference's lines kept for "Back to
 * {prog}" go once the file takes their place.
 */
export async function attachGedcomMediaFile(
    data: StromData, ref: GedcomMediaTarget, file: File, read: GedcomMediaReaders,
): Promise<GedcomMediaAttached | null> {
    const image = file.type.startsWith('image/');
    try {
        if (ref.partnershipId) {
            const union = data.partnerships[ref.partnershipId];
            if (!union || !image || union.photo) return null;
            union.photo = await read.image(file);
            union.photoOriginalName = ref.title || file.name;
            if (ref.date) union.photoDate = ref.date;
            if (ref.filePath) dropMediaLink(union, ref.filePath);
            return 'couplePhoto';
        }
        if (ref.sourceId) {
            if (!data.sources?.[ref.sourceId]) return null;
            const pdf = file.type === 'application/pdf' && file.size <= MAX_PDF_BYTES;
            if (!image && !pdf) return null;
            const dataUrl = image ? await read.image(file) : await read.raw(file);
            const place = { sourceId: ref.sourceId };
            // One picture two citations point at is one file of the tree at both. The path stays as the
            // citation wrote it: "Back to {prog}" gives it back in place of the file (named by it).
            const had = treeMedia(data).find(a => a.dataUrl === dataUrl);
            const att: Attachment = had ? { ...had, places: [place] } : {
                id: `att_${Date.now()}_${uniqueIdSuffix()}`,
                name: ref.filePath ? mediaFileName(ref.filePath) : file.name,
                ...(ref.title ? { title: ref.title } : {}),
                mimeType: image ? 'image/jpeg' : 'application/pdf',
                dataUrl,
                sizeBytes: image ? 0 : file.size,
                ...(ref.date ? { date: ref.date } : {}),
                places: [place],
            };
            putMedia(data, att);
            return 'sourceFile';
        }
        const person = ref.personId ? data.persons[ref.personId] : undefined;
        if (!person) return null;
        // The picture's date from the file goes with it (spec 066 G8).
        const date = ref.date ? { date: ref.date } : {};
        let kind: GedcomMediaAttached;
        if (image) {
            if (!person.photo) {
                person.photo = await read.portrait(file);
                person.photoOriginalName = file.name;
                if (ref.date) person.photoDate = ref.date;
                // Every portrait is in a record of the tree's files (data v25).
                givePortraitsRecords(data, typeof data.researchAsOf === 'string');
                kind = 'portrait';
            } else {
                addPersonMedia(data, person.id, {
                    id: `att_${Date.now()}_${uniqueIdSuffix()}`,
                    name: ref.title || file.name,
                    mimeType: 'image/jpeg',
                    dataUrl: await read.image(file),
                    sizeBytes: 0,
                    ...date,
                });
                kind = 'attachment';
            }
        } else if (file.type === 'application/pdf' && file.size <= MAX_PDF_BYTES) {
            addPersonMedia(data, person.id, {
                id: `att_${Date.now()}_${uniqueIdSuffix()}`,
                name: ref.title || file.name,
                mimeType: 'application/pdf',
                dataUrl: await read.raw(file),
                sizeBytes: file.size,
                ...date,
            });
            kind = 'attachment';
        } else {
            return null;
        }
        if (ref.filePath) dropMediaLink(person, ref.filePath);
        return kind;
    } catch {
        return null;
    }
}

/**
 * The sentence after connecting files: the plain count, split into portraits,
 * attachments, couples' photos and sources' files when at least one of the last two came in.
 */
export function gedcomMediaAttachedText(became: ReadonlyMap<GedcomMediaAttached, number>, total: number): string {
    const n = (k: GedcomMediaAttached): number => became.get(k) ?? 0;
    const matched = n('portrait') + n('attachment') + n('couplePhoto') + n('sourceFile');
    return n('couplePhoto') + n('sourceFile') > 0
        ? strings.gedcom.mediaAttachedParts(matched, total, n('portrait'), n('attachment'), n('couplePhoto'), n('sourceFile'))
        : strings.gedcom.mediaAttached(matched, total);
}
