/**
 * The pictures of houses and towns from the web put into a saved file (1129
 * part B, spec 145 T8 "Web photos in outputs" › Embed in file): a file opened
 * without the network (a phone's file preview, offline) shows them too.
 *
 * The builders stay synchronous and write the pictures as today — an <img> of
 * the address `pictureSrc` gives (the saved house page's `hp-img hp-img--web`,
 * the book's `book-house-img`). `embedWebPictures(html)` then reads that text,
 * downloads each picture once (a cache for one save, shared by its files), at
 * most WEB_PICTURE_EDGE_PX on its longer side, and puts it in its <img> as a
 * data URL (JPEG, PNG where it is transparent, or its own bytes when they are
 * already small enough). A picture that does not come (offline, an error,
 * CORS, over WEB_PICTURE_TIMEOUT_MS) keeps its <img> from the web: the save
 * goes on, without a dialog. The caption with its author, licence and link
 * stays as it is; the file gets no script.
 *
 * Wikimedia Commons' `Special:FilePath/<name>` (what `pictureSrc` makes of a
 * file page) answers with a redirect a page may not read (no CORS): the same
 * picture is asked of the wiki's API (CORS for anyone, `origin=*`), which
 * names its thumbnail on upload.wikimedia.org (CORS for anyone).
 */

import { pictureSrc } from './house-page.js';

/** One picture's time: asking, downloading and reducing it. */
export const WEB_PICTURE_TIMEOUT_MS = 10_000;
/** The longer side of a picture put in a file (Commons' thumbnail of `pictureSrc` is 800 px wide). */
export const WEB_PICTURE_EDGE_PX = 800;
/** Pictures downloaded at once. */
export const WEB_PICTURE_PARALLEL = 4;
const JPEG_QUALITY = 0.85;

/**
 * The web pictures of a saved file, as the builders write them (src/house-page.ts pictureImg, src/book-houses.ts,
 * the house gallery's enlargements: src/houses-gallery-html.ts).
 */
const WEB_IMG = /<img class="(?:hp-img hp-img--web|book-house-img|pp-lb-img hg-lb-web)" src="([^"]*)"/g;

export interface WebPictureDeps {
    /** `fetch` (tests: a stub). */
    fetch: (url: string, init: RequestInit) => Promise<Response>;
    /** A picture's bytes as a data URL at most `edgePx` on its longer side; null when it cannot be read. */
    encode: (blob: Blob, edgePx: number) => Promise<string | null>;
    /** One picture's time (default WEB_PICTURE_TIMEOUT_MS). */
    timeoutMs?: number;
}

/** The pictures of one save (its files share it): address → its data URL, null when it did not come. */
export type WebPictureCache = Map<string, Promise<string | null>>;

function unescapeAttr(text: string): string {
    return text.replace(/&(amp|lt|gt|quot|#39);/g, (_m, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[e]!));
}

/** The addresses of the web pictures `html` shows (each once, as `pictureSrc` gives them). */
export function webPictureSources(html: string): string[] {
    if (!html.includes('<img class="')) return [];
    const out = new Set<string>();
    for (const m of html.matchAll(WEB_IMG)) {
        const src = unescapeAttr(m[1]);
        if (pictureSrc(src) === src) out.add(src);
    }
    return [...out];
}

/** The file's name of a wiki's `Special:FilePath/<name>` or `Special:Redirect/file/<name>` (null: another address). */
function wikiFilePathName(u: URL): string | null {
    if (!/(^|\.)(wikimedia|wikipedia)\.org$/i.test(u.hostname) || u.hostname.toLowerCase() === 'upload.wikimedia.org') return null;
    let path = u.pathname;
    try { path = decodeURIComponent(path); } catch { /* as written */ }
    const title = path.startsWith('/wiki/') ? path.slice(6) : (u.searchParams.get('title') ?? '');
    const m = title.match(/^Special:(?:FilePath|Redirect\/file)\/(.+)$/i);
    return m ? m[1] : null;
}

/**
 * The address the picture is downloaded from: a wiki's Special:FilePath through its API (see the module's
 * comment), any other picture's address as it is; null when the wiki does not name the file's picture.
 */
async function downloadAddress(src: string, deps: WebPictureDeps, signal: AbortSignal): Promise<string | null> {
    let u: URL;
    try { u = new URL(src); } catch { return null; }
    const name = wikiFilePathName(u);
    if (!name) return src;
    const width = Number(u.searchParams.get('width')) || WEB_PICTURE_EDGE_PX;
    const api = `${u.origin}/w/api.php?action=query&format=json&formatversion=2&origin=*&prop=imageinfo&iiprop=url%7Cmime`
        + `&iiurlwidth=${Math.min(width, WEB_PICTURE_EDGE_PX)}&titles=${encodeURIComponent(`File:${name}`)}`;
    const res = await deps.fetch(api, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal });
    if (!res.ok) return null;
    const json = await res.json() as { query?: { pages?: { imageinfo?: { thumburl?: string; url?: string }[] }[] } };
    const info = json.query?.pages?.[0]?.imageinfo?.[0];
    const file = info?.thumburl || info?.url;
    if (!file) return null;
    try {
        const f = new URL(file);
        return f.protocol === 'https:' && f.hostname.toLowerCase() === 'upload.wikimedia.org' ? f.href : null;
    } catch { return null; }
}

/** One picture as a data URL, null when it does not come in time (see the module's comment). */
async function loadPicture(src: string, deps: WebPictureDeps): Promise<string | null> {
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>(resolve => {
        timer = setTimeout(() => { ac.abort(); resolve(null); }, deps.timeoutMs ?? WEB_PICTURE_TIMEOUT_MS);
    });
    const work = (async (): Promise<string | null> => {
        const from = await downloadAddress(src, deps, ac.signal);
        if (!from) return null;
        const res = await deps.fetch(from, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ac.signal });
        if (!res.ok) return null;
        const blob = await res.blob();
        if (!/^image\//i.test(blob.type)) return null;
        const url = await deps.encode(blob, WEB_PICTURE_EDGE_PX);
        return url && /^data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+$/i.test(url) ? url : null;
    })().catch(() => null);
    try {
        return await Promise.race([work, late]);
    } finally {
        clearTimeout(timer);
    }
}

/**
 * `html` with each web picture put in as a data URL (see the module's comment); a picture that does not come keeps
 * its address. `cache`: the pictures of the whole save (several files), each downloaded once.
 */
export async function embedWebPictures(html: string, o: { cache?: WebPictureCache; deps?: WebPictureDeps } = {}): Promise<string> {
    const sources = webPictureSources(html);
    if (!sources.length) return html;
    const deps = o.deps ?? browserWebPictureDeps();
    if (!deps) return html;
    const cache = o.cache ?? new Map<string, Promise<string | null>>();
    const todo = sources.filter(s => !cache.has(s));
    // A few at a time, each in the cache at once (another file of the save waits for the same download).
    let next = 0;
    const gates: Promise<void>[] = [];
    const lane = async (): Promise<void> => {
        while (next < todo.length) {
            const src = todo[next++];
            const p = loadPicture(src, deps);
            cache.set(src, p);
            await p;
        }
    };
    for (let i = 0; i < Math.min(WEB_PICTURE_PARALLEL, todo.length); i++) gates.push(lane());
    await Promise.all(gates);
    const got = new Map<string, string>();
    for (const s of sources) {
        const url = await cache.get(s);
        if (url) got.set(s, url);
    }
    if (!got.size) return html;
    return html.replace(WEB_IMG, (m, raw: string) => {
        const url = got.get(unescapeAttr(raw));
        return url ? m.replace(`src="${raw}"`, `src="${url}"`) : m;
    });
}

/** One save's embedder: its files share the downloaded pictures (the family pages, the gift's pages and book). */
export function webPictureEmbedder(deps?: WebPictureDeps): (html: string) => Promise<string> {
    const cache: WebPictureCache = new Map();
    return (html) => embedWebPictures(html, { cache, ...(deps ? { deps } : {}) });
}

// ==================== THE BROWSER ====================

/** Pictures a file may take as they came (their own bytes) when they need no reducing. */
const AS_THEY_CAME = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

function blobDataUrl(blob: Blob): Promise<string | null> {
    return new Promise(resolve => {
        const r = new FileReader();
        r.onload = () => resolve(typeof r.result === 'string' ? r.result : null);
        r.onerror = () => resolve(null);
        r.readAsDataURL(blob);
    });
}

/**
 * The picture drawn at most `edgePx` on its longer side: JPEG, PNG when it has transparency; its own bytes when it
 * needs no reducing and they are smaller.
 */
async function browserEncode(blob: Blob, edgePx: number): Promise<string | null> {
    const url = URL.createObjectURL(blob);
    try {
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
        await img.decode();
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        if (!w || !h) return null;
        const k = Math.min(1, edgePx / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * k));
        canvas.height = Math.max(1, Math.round(h * k));
        const g = canvas.getContext('2d');
        if (!g) return null;
        g.drawImage(img, 0, 0, canvas.width, canvas.height);
        const mime = blob.type.split(';')[0].trim().toLowerCase();
        let alpha = false;
        if (mime !== 'image/jpeg') {
            const px = g.getImageData(0, 0, canvas.width, canvas.height).data;
            for (let i = 3; i < px.length; i += 4) if (px[i] < 255) { alpha = true; break; }
        }
        const drawn = canvas.toDataURL(alpha ? 'image/png' : 'image/jpeg', JPEG_QUALITY);
        if (k === 1 && AS_THEY_CAME.has(mime) && Math.ceil(blob.size / 3) * 4 < drawn.length) {
            const own = await blobDataUrl(new Blob([blob], { type: mime }));
            if (own) return own;
        }
        return drawn.startsWith('data:image/') ? drawn : null;
    } catch {
        return null;
    } finally {
        URL.revokeObjectURL(url);
    }
}

/** The browser's download and drawing; null outside a page (nothing put in). */
export function browserWebPictureDeps(): WebPictureDeps | null {
    if (typeof fetch !== 'function' || typeof document === 'undefined' || typeof Image === 'undefined') return null;
    return { fetch: (url, init) => fetch(url, init), encode: browserEncode };
}
