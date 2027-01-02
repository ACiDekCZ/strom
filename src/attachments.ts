/**
 * Person attachments: inline documents (register scans, certificates, letters).
 * Images are downscaled to a bounded JPEG (aspect-preserving, unlike the square
 * avatar crop in photo.ts); PDFs are kept as-is up to a size cap. Payloads live
 * inline so they travel with the single-file export.
 */

import { MaterialKind, Person, StromData } from './types.js';
import { personSourceIds, partnershipSourceIds } from './model-values.js';
import { dataUrlByteSize, dataUrlImageSize, stripPhotos } from './photo.js';
import { HOUSE_IMAGE_FIELDS } from './image-places.js';
import { isImageValue } from './image-ref.js';
import { allMedia, personMedia as personMediaOf } from './media.js';
import { pendingImageOf } from './research-image-refs.js';

/** Longest edge (px) an attached image is downscaled to. */
export const ATTACHMENT_MAX_SIDE = 1600;
/** JPEG quality for compressed image attachments. */
export const ATTACHMENT_QUALITY = 0.8;
/** Largest PDF accepted (bytes). Larger PDFs are rejected. */
export const MAX_PDF_BYTES = 2 * 1024 * 1024;
/** Total attachment volume beyond which the UI warns about email size. */
export const ATTACHMENT_WARN_BYTES = 10 * 1024 * 1024;

/** Images the browser decodes, kept in the tree as a JPEG (compressImageAttachment). */
export const ATTACHMENT_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp'];

/**
 * Whether a file of the tree was downscaled when it was added, told by the
 * size of the image as stored (read from its header, cheap):
 * - 'resized': its longest side is ATTACHMENT_MAX_SIDE, the size
 *   compressImageAttachment brings a larger picture to;
 * - 'unknown': an image whose size cannot be read (said as "at most");
 * - null: not resized — a smaller or a larger image (one from a GEDCOM file
 *   or the research is kept as it came), not an image, or only the original
 *   the research keeps.
 */
export function attachmentResizeState(att: { mimeType: string; dataUrl: string; originalOnly?: true; original?: unknown }): 'resized' | 'unknown' | null {
    if (!att.mimeType.startsWith('image/') || att.originalOnly || att.original || !att.dataUrl) return null;
    const size = dataUrlImageSize(att.dataUrl);
    if (!size) return 'unknown';
    return Math.max(size.w, size.h) === ATTACHMENT_MAX_SIDE ? 'resized' : null;
}

/** An image compressed by compressImageBlob: its JPEG data URL, its size and the size it was made from. */
export interface CompressedImage {
    dataUrl: string;
    width: number;
    height: number;
    sourceWidth: number;
    sourceHeight: number;
}

/**
 * Compress an image (a picked file, or a tree's image read from the pool)
 * into an aspect-preserving JPEG data URL whose longest side is at most
 * ATTACHMENT_MAX_SIDE. Browser-only (needs canvas + createImageBitmap).
 */
export async function compressImageBlob(blob: Blob): Promise<CompressedImage> {
    const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    try {
        const scale = Math.min(1, ATTACHMENT_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D context unavailable');
        // A JPEG has no transparency: white under it, not black (writing on a transparent picture stays readable).
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(bitmap, 0, 0, width, height);
        return { dataUrl: canvas.toDataURL('image/jpeg', ATTACHMENT_QUALITY), width, height, sourceWidth: bitmap.width, sourceHeight: bitmap.height };
    } finally {
        bitmap.close();
    }
}

/**
 * Compress a user-selected image into an aspect-preserving JPEG data URL whose
 * longest side is at most ATTACHMENT_MAX_SIDE. Browser-only (needs canvas +
 * createImageBitmap).
 */
export async function compressImageAttachment(file: File): Promise<string> {
    return (await compressImageBlob(file)).dataUrl;
}

/** Read a file as a data URL (used for PDFs, kept verbatim). */
export function readFileAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
    });
}

/**
 * Decode a non-image attachment into a Blob that is safe to open in a new tab.
 * Attachments arrive in foreign files, and a blob URL shares the app's origin:
 * opening e.g. `data:text/html` as-is would run its scripts with access to all
 * trees. Only PDFs are opened, and the blob type is always forced to
 * application/pdf regardless of what the data URL claims. Returns null for
 * anything else (or an undecodable payload).
 */
export function pdfBlobFromDataUrl(dataUrl: string, mimeType: string): Blob | null {
    const header = /^data:([^;,]*)(;[^,]*)?,/i.exec(dataUrl);
    if (!header) return null;
    const declared = header[1].trim().toLowerCase();
    if (declared !== 'application/pdf' || mimeType.toLowerCase() !== 'application/pdf') return null;
    if (!/;base64$/i.test(header[2] ?? '')) return null;
    try {
        const bin = atob(dataUrl.slice(header[0].length));
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return new Blob([arr], { type: 'application/pdf' });
    } catch {
        return null;
    }
}

/** Total bytes of all source excerpts (register-entry crops) in a tree. */
export function totalExcerptBytes(data: StromData): number {
    let total = 0;
    for (const src of Object.values(data.sources ?? {})) {
        for (const exc of src.excerpts ?? []) total += exc.sizeBytes || dataUrlByteSize(exc.dataUrl);
    }
    return total;
}

/**
 * Total bytes of all documents in a tree: attachments plus source excerpts.
 * Both are scans the user added, and both count against the same size warning.
 */
export function totalAttachmentBytes(data: StromData): number {
    let total = totalExcerptBytes(data);
    for (const att of allMedia(data)) total += att.sizeBytes || dataUrlByteSize(att.dataUrl);
    return total;
}

/** The images one person brings into the tree file: their photo, attachments, and the excerpts of the sources citing them. */
export interface PersonMedia {
    photoBytes: number;
    attachments: number;
    attachmentBytes: number;
    excerpts: number;
    excerptBytes: number;
}

export function personMedia(person: Person, data: StromData): PersonMedia {
    const out: PersonMedia = {
        // One on its way (the app's view, spec 116 §5) weighs as the image it stands for.
        photoBytes: person.photo ? pendingImageOf(person.photo)?.bytes ?? dataUrlByteSize(person.photo) : 0,
        attachments: 0, attachmentBytes: 0, excerpts: 0, excerptBytes: 0,
    };
    for (const att of personMediaOf(data, person.id)) {
        out.attachments++;
        out.attachmentBytes += att.sizeBytes || dataUrlByteSize(att.dataUrl);
    }
    // Sources citing the person, their events or their unions (each once).
    const cited = new Set(personSourceIds(person));
    for (const ev of person.events ?? []) for (const id of ev.sourceIds ?? []) cited.add(id);
    for (const u of Object.values(data.partnerships)) {
        if (u.person1Id !== person.id && u.person2Id !== person.id) continue;
        for (const id of partnershipSourceIds(u)) cited.add(id);
    }
    for (const id of cited) {
        for (const exc of data.sources?.[id]?.excerpts ?? []) {
            out.excerpts++;
            out.excerptBytes += exc.sizeBytes || dataUrlByteSize(exc.dataUrl);
        }
    }
    return out;
}

/** Remove every source excerpt from `data` in place (the text of the source stays). */
function dropExcerptsInPlace(data: StromData): void {
    for (const src of Object.values(data.sources ?? {})) delete src.excerpts;
}

/** Deep copy with every source excerpt removed. Does not mutate original. */
export function stripExcerpts(data: StromData): StromData {
    return stripExcerptsInPlace(structuredClone(data));
}

/** stripExcerpts on a copy of one's own: changes `copy`. */
export function stripExcerptsInPlace(copy: StromData): StromData {
    dropExcerptsInPlace(copy);
    return copy;
}

/**
 * Deep copy of `data` with every attachment removed — and the source excerpts
 * with them: both are scans, and a lean file should lose both. Does not mutate
 * the original.
 */
export function stripAttachments(data: StromData): StromData {
    return stripAttachmentsInPlace(structuredClone(data));
}

/** stripAttachments on a copy of one's own: changes `copy`. */
export function stripAttachmentsInPlace(copy: StromData): StromData {
    delete copy.media;
    dropExcerptsInPlace(copy);
    return copy;
}

/**
 * Deep copy without the portraits, the couples' photos and the source excerpts, every attachment kept: a book
 * without its photos and clippings that shows the people's own materials (spec 166 C33).
 */
export function stripPhotosKeepFiles(data: StromData): StromData {
    const copy = stripPhotos(data);
    if (data.media) copy.media = structuredClone(data.media);
    dropExcerptsInPlace(copy);
    return copy;
}

/** Deep copy with all images (photos, attachments, excerpts) removed, for lean files. */
export function stripMedia(data: StromData): StromData {
    const copy = stripPhotos(data);
    delete copy.media;
    dropExcerptsInPlace(copy);
    return copy;
}

/** How many images a tree carries and how heavy they are — for the import filter. */
export interface ImageCount {
    photos: number;
    attachments: number;
    excerpts: number;
    /**
     * Bytes of the image data the tree carries: each distinct picture once (the
     * same scan as an attachment and as the excerpts of several sources, or one
     * photo of several people, is one picture), measured by its data URL — the
     * preview in the tree, never the size of an original the research keeps.
     */
    bytes: number;
}

/** Count photos, attachments and source excerpts with their total payload size. */
export function countImages(data: StromData): ImageCount {
    const out: ImageCount = { photos: 0, attachments: 0, excerpts: 0, bytes: 0 };
    const seen = new Set<string>();
    const weigh = (dataUrl: string | undefined): void => {
        if (!isImageValue(dataUrl) || seen.has(dataUrl)) return;
        seen.add(dataUrl);
        // An image still on its way (spec 116): the size its stand-in says.
        out.bytes += pendingImageOf(dataUrl)?.bytes ?? dataUrlByteSize(dataUrl);
    };
    const portraits = new Set<string>();
    for (const person of Object.values(data.persons)) {
        if (person.photo) {
            out.photos++;
            weigh(person.photo);
            portraits.add(person.photo);
        }
    }
    for (const att of allMedia(data)) {
        // A portrait's own record (data v25) is the same picture: counted once, as the portrait.
        if (att.dataUrl && portraits.has(att.dataUrl)) continue;
        out.attachments++;
        weigh(att.dataUrl);
    }
    // The couples' photos count with the photos (spec 107); a portrait's
    // original is an attachment already.
    for (const union of Object.values(data.partnerships ?? {})) {
        if (union.photo) {
            out.photos++;
            weigh(union.photo);
        }
    }
    // The houses' portraits and own photos count with the photos (spec 145 T14).
    for (const house of Object.values(data.houses ?? {})) {
        for (const img of HOUSE_IMAGE_FIELDS.map(key => house[key])) {
            if (!img) continue;
            out.photos++;
            weigh(img);
        }
    }
    for (const src of Object.values(data.sources ?? {})) {
        for (const exc of src.excerpts ?? []) {
            out.excerpts++;
            weigh(exc.dataUrl);
        }
    }
    return out;
}

/**
 * The kind a newly added file starts with (spec 178 §13): a picture is a
 * photo, a PDF a document, anything else other. Only a suggestion: the
 * opened row says "from the file" beside it until the kind is changed.
 */
export function kindFromFile(mimeType: string, name = ''): MaterialKind {
    const mime = mimeType.toLowerCase();
    const ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
    if (mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'tif', 'tiff', 'heic', 'heif'].includes(ext)) return 'photo';
    if (mime === 'application/pdf' || ext === 'pdf') return 'document';
    return 'other';
}
