/**
 * Do the photos of a tree stay in its research (spec 160 K5.1, K5.2)? A very
 * large tree joined to a research that gives small pictures keeps only those
 * in this browser; the photos themselves come as they are opened. A smaller
 * tree, a research without small pictures, an encrypted storage and a tree
 * set to keep all its photos here (K5.3) load them all, as always.
 */

/** The bridge gives small pictures of the tree's images (`thumb` in its asks for images). */
export const IMAGE_THUMBS_FEATURE = 'ged.imageThumbs';

/** From how many photos, or how many bytes of them, they stay in the research. */
export interface RemotePhotosLimit {
    count: number;
    bytes: number;
}

export const REMOTE_PHOTOS_PHONE: RemotePhotosLimit = { count: 500, bytes: 150 * 1024 * 1024 };
export const REMOTE_PHOTOS_COMPUTER: RemotePhotosLimit = { count: 5000, bytes: 2 * 1024 * 1024 * 1024 };

/** What the decision is made of. */
export interface RemotePhotosAsk {
    /** All the tree's photos, files and crops: those held here and those still in the research. */
    count: number;
    bytes: number;
    phone: boolean;
    /** What the research says it can do; null: not known (no connection yet). */
    features: readonly string[] | null | undefined;
    encrypted: boolean;
    /** "Keep all photos on this device" of the tree. */
    keepAll: boolean;
}

/** Is the tree large enough for its photos to stay in the research? */
export function photosAreMany(a: Pick<RemotePhotosAsk, 'count' | 'bytes' | 'phone'>): boolean {
    const limit = a.phone ? REMOTE_PHOTOS_PHONE : REMOTE_PHOTOS_COMPUTER;
    return a.count >= limit.count || a.bytes >= limit.bytes;
}

/**
 * The photos stay in the research. Not known what it can do: they stay for
 * now (nothing can be loaded anyway), decided again once it answers.
 */
export function photosStayInResearch(a: RemotePhotosAsk): boolean {
    if (a.encrypted || a.keepAll || !photosAreMany(a)) return false;
    return !a.features || a.features.includes(IMAGE_THUMBS_FEATURE);
}
