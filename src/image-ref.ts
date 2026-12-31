/**
 * A pooled image's reference as it stands in tree data: `\u0000sm:` and the
 * image's content id (`p:` or `e:` and 40 hex digits, media-pool.ts). Pure,
 * no imports: the sanitizer, the size helpers and the fingerprints ask it
 * without loading the pool.
 */

/** What every reference starts with (the NUL makes it impossible as real tree text). */
export const POOL_REF = '\u0000sm:';

/** A reference exactly as the pool writes one: nothing before, nothing after. */
const REF = /^\u0000sm:([pe]:[0-9a-f]{40})$/;

/** The pool id a reference names, or null when the value is not exactly one. */
export function poolIdOf(value: unknown): string | null {
    if (typeof value !== 'string' || value.length !== 46 || !value.startsWith(POOL_REF)) return null;
    const m = REF.exec(value);
    return m ? m[1] : null;
}

/** The value is exactly a pooled image's reference. */
export function isPoolRef(value: unknown): boolean {
    return poolIdOf(value) !== null;
}

/**
 * The value starts like a reference (valid or not): text no person writes,
 * so where no image may be it can only be a stray or forged one.
 */
export function looksLikePoolRef(value: unknown): value is string {
    return typeof value === 'string' && value.charCodeAt(0) === 0 && value.startsWith(POOL_REF);
}

/**
 * An address to show a pooled image by, never stored in the tree: its
 * reference, or its reference turned by an EXIF orientation (`@o2`…`@o8`, a
 * research crop lying as its original is stored; excerpts.ts
 * excerptImageUrl). The pool key is what the resolver and the hydrator read:
 * the pool id, with `@oN` when turned.
 */
const KEY = /^\u0000sm:([pe]:[0-9a-f]{40}(?:@o[2-8]|@t)?)$/;

/**
 * The small picture of an image that stays in the research (spec 160 K5.2):
 * the key and the address it is shown by, by the hash of the original. Only
 * for showing: no reference of the pool (poolIdOf gives null), so nothing
 * that stores, sends or exports an image ever takes it for one, and no
 * reader of an image's bytes gives it (image-src.ts imageBlob).
 */
const REMOTE_KEY = /^\u0000sm:(s:[0-9a-f]{64})$/;
const REMOTE_LENGTH = POOL_REF.length + 2 + 64;

/** The address to show the image of hash `sha` by while it stays in the research. */
export function remoteThumbAddr(sha: string): string {
    return `${POOL_REF}s:${sha.toLowerCase()}`;
}

/** The hash of the original a key or an address of its small picture names; null for any other value. */
export function remoteThumbSha(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const key = value.startsWith(POOL_REF) ? value.slice(POOL_REF.length) : value;
    return /^s:[0-9a-f]{64}$/.test(key) ? key.slice(2) : null;
}

/** The pool key an address names (pool id, pool id + `@oN`, pool id + `@t`, `s:` + hash: remoteThumbAddr), or null for any other value. */
export function poolKeyOf(value: unknown): string | null {
    if (typeof value === 'string' && value.length === REMOTE_LENGTH && value.startsWith(POOL_REF)) return REMOTE_KEY.exec(value)?.[1] ?? null;
    if (typeof value !== 'string' || (value.length !== 46 && value.length !== 48 && value.length !== 49) || !value.startsWith(POOL_REF)) return null;
    const m = KEY.exec(value);
    return m ? m[1] : null;
}

/**
 * A pool key's image id, the EXIF orientation it is shown turned by (0: as
 * stored) and whether it asks for the image's preview (`@t`, image-thumb.ts).
 */
export function poolKeyParts(key: string): { id: string; orient: number; thumb: boolean } {
    if (key.endsWith(THUMB_SUFFIX)) return { id: key.slice(0, -THUMB_SUFFIX.length), orient: 0, thumb: true };
    const at = key.indexOf('@o');
    return at < 0 ? { id: key, orient: 0, thumb: false } : { id: key.slice(0, at), orient: Number(key.slice(at + 2)), thumb: false };
}

/**
 * What a pool key ends with when it asks for the image's preview (spec 159
 * U4): a small copy (PREVIEW_PX on its shorter side) the cards, the fan and
 * the lists show instead of the whole photo. Only for showing: the tree keeps
 * the image's reference.
 */
export const THUMB_SUFFIX = '@t';

/** A preview is made of an image larger than this on its shorter side (px); a smaller one is shown as it is. */
export const PREVIEW_PX = 256;
export const PREVIEW_MIN_SOURCE_PX = 320;

/**
 * The address to show a portrait by in a small place (a card, the fan, a
 * list): a pooled image's preview (`<ref>@t`), unless the catalog knows the
 * image is small already (or an animated-capable GIF); any other value as it
 * is. `size`: the catalog's width and height of the image, when known.
 */
export function previewRef(value: string, size?: { w?: number; h?: number; head?: string } | null): string {
    const id = poolIdOf(value);
    if (!id) return value;
    if (size?.head && /^data:image\/gif/i.test(size.head)) return value;
    if (size?.w && size?.h && Math.min(size.w, size.h) <= PREVIEW_MIN_SOURCE_PX) return value;
    return `${POOL_REF}${id}${THUMB_SUFFIX}`;
}

/** The image's own reference of an address that asks for its preview; any other value as it is. */
export function previewSource(value: string): string {
    return typeof value === 'string' && value.length === 48 && value.endsWith(THUMB_SUFFIX) && poolKeyOf(value)
        ? value.slice(0, -THUMB_SUFFIX.length) : value;
}

/**
 * The address to show a pooled image by turned by an EXIF orientation (2–8);
 * the reference itself for any other orientation. Only for showing: the tree
 * keeps the reference and the orientation apart.
 */
export function turnedPoolRef(ref: string, orientation: number | undefined): string {
    const id = poolIdOf(ref);
    if (!id || !orientation || orientation < 2 || orientation > 8 || !Number.isInteger(orientation)) return ref;
    return `${POOL_REF}${id}@o${orientation}`;
}

/** The value is an image as tree data holds one: a data URL or a pooled image's reference. */
export function isImageValue(value: unknown): value is string {
    return typeof value === 'string' && (value.startsWith('data:') || isPoolRef(value));
}

/** A transparent 1×1 GIF: what an element shows until its pooled image is in. */
export const IMAGE_PLACEHOLDER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/** The attribute naming the pooled image of an element built as HTML text (image-src.ts fills it). */
export const POOL_REF_ATTR = 'data-pool-ref';

function escAttr(text: string): string {
    return text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

/**
 * The address attribute of an image built as HTML or SVG text, without
 * starting anything (image-src.ts imgSrcAttr starts the hydrator too):
 * `<attr>="…"` for a data URL or any other address, for a reference the
 * placeholder and `data-pool-ref="<key>"` (its pool key: the id, turned ones
 * with `@oN`).
 */
export function imageAddrAttr(value: string, attr: 'src' | 'href' = 'src'): string {
    const id = poolKeyOf(value);
    if (!id) return `${attr}="${escAttr(value)}"`;
    return `${attr}="${IMAGE_PLACEHOLDER}" ${POOL_REF_ATTR}="${id}"`;
}

/**
 * A stand-in data URL of a pooled image, for a builder that takes an image
 * only as a data URL (the family pages in the app's window): it passes as an
 * image of its type and carries the image's id (and the orientation it is
 * shown by), so the built text gets the image put in afterwards
 * (ui/family-pages-images.ts). Never stored, never an output.
 */
const STAND_IN = /^data:[a-z0-9.+/-]+;base64,STROMPOOL([pe])([0-9a-f]{40})(?:O([2-8]))?A*$/;

/** The stand-ins in a built text (HTML, CSS): the whole data URL, the kind, the id's hex digits, the orientation. */
export const STAND_IN_IN_TEXT = /data:[a-z0-9.+/-]+;base64,STROMPOOL([pe])([0-9a-f]{40})(?:O([2-8]))?A*/g;

export function poolStandIn(id: string, mime: string, orientation = 0): string {
    const m = /^([pe]):([0-9a-f]{40})$/.exec(id);
    if (!m) return '';
    let body = `STROMPOOL${m[1]}${m[2]}${orientation >= 2 && orientation <= 8 ? `O${Math.round(orientation)}` : ''}`;
    while (body.length % 4) body += 'A';
    return `data:${/^[a-z0-9.+/-]+$/i.test(mime) ? mime.toLowerCase() : 'image/jpeg'};base64,${body}`;
}

/** The pooled image a stand-in names (and its orientation), or null for any other value. */
export function standInOf(value: unknown): { id: string; orient: number } | null {
    if (typeof value !== 'string' || value.length > 120 || !value.startsWith('data:')) return null;
    const m = STAND_IN.exec(value);
    return m ? { id: `${m[1]}:${m[2]}`, orient: m[3] ? Number(m[3]) : 0 } : null;
}
