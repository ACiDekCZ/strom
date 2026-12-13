/**
 * The research's stored pictures of houses in a saved output (spec 145 T14 §8, D6): the picture of a house the
 * research took over and keeps as its file (`look.images[]` with `house: true`, `file` and `sha`) goes into the
 * saved house page, the family pages' house pages, the gift's pages and the book's Houses chapter as a data URL,
 * whatever the setting Embed in file says (the research's bridge is not on the web: a file could never load it).
 * It is read from the bridge once per save, the file itself (`GET /media/<sha>?file=1`) drawn at most
 * WEB_PICTURE_EDGE_PX (800 px) on its longer side, as the web pictures put in a file are; when the file does not
 * come (an old research, gone from the computer), its preview of 512 px (`?thumb=512`, the largest the bridge
 * makes). A picture that does not come at all is left out: its caption with the link to its source stays.
 * Only with "Web photos in outputs" on (the outputs' switch of the houses' pictures) and never through the gateway
 * (a phone reads no research's files).
 */

import type { HouseLookImage, HouseResearch } from './house-bridge.js';
import { fetchThumb, fileUrl } from './materials.js';
import { WEB_PICTURE_EDGE_PX, WEB_PICTURE_PARALLEL, WEB_PICTURE_TIMEOUT_MS, browserWebPictureDeps } from './web-pictures.js';

/** A picture of the house the research took over and keeps (its file), not an address, not an overview. */
export function isStoredHousePicture(im: HouseLookImage): im is HouseLookImage & { file: string; sha: string } {
    return !!im.file && !!im.sha && im.house === true;
}

/** The SHA-256 of the stored pictures of these houses' research, each once, lower case. */
export function houseStoredPictureShas(research: Iterable<HouseResearch | null | undefined>): string[] {
    const out = new Set<string>();
    for (const r of research) {
        for (const im of r?.look?.images ?? []) if (isStoredHousePicture(im) && /^[0-9a-f]{64}$/i.test(im.sha)) out.add(im.sha.toLowerCase());
    }
    return [...out];
}

/** What reading the stored pictures takes (tests: stubs). */
export interface StoredPictureDeps {
    /** The file itself; null when it does not come. */
    file: (sha: string, signal: AbortSignal) => Promise<Blob | null>;
    /** Its preview of 512 px; null when it does not come. */
    thumb: (sha: string, signal: AbortSignal) => Promise<Blob | null>;
    /** A picture as a data URL at most `edgePx` on its longer side; null when it cannot be read. */
    encode: (blob: Blob, edgePx: number) => Promise<string | null>;
    /** One picture's time (default WEB_PICTURE_TIMEOUT_MS). */
    timeoutMs?: number;
}

/** The bridge's file and preview, the browser's drawing; null outside a page. */
export function bridgeStoredPictureDeps(base: string): StoredPictureDeps | null {
    const web = browserWebPictureDeps();
    if (!web) return null;
    return {
        file: async (sha, signal) => {
            try {
                const res = await fetch(fileUrl(base, sha), { method: 'GET', mode: 'cors', credentials: 'omit', signal });
                return res.ok ? await res.blob() : null;
            } catch { return null; }
        },
        thumb: async (sha, signal) => {
            const got = await fetchThumb(base, sha, 512, { signal });
            return got.ok ? got.value : null;
        },
        encode: web.encode,
    };
}

async function onePicture(sha: string, deps: StoredPictureDeps): Promise<string | null> {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), deps.timeoutMs ?? WEB_PICTURE_TIMEOUT_MS);
    try {
        const file = await deps.file(sha, timeout.signal).catch(() => null);
        const fromFile = file && file.type.startsWith('image/') ? await deps.encode(file, WEB_PICTURE_EDGE_PX).catch(() => null) : null;
        if (fromFile) return fromFile;
        if (timeout.signal.aborted) return null;
        const thumb = await deps.thumb(sha, timeout.signal).catch(() => null);
        return thumb ? await deps.encode(thumb, WEB_PICTURE_EDGE_PX).catch(() => null) : null;
    } finally {
        clearTimeout(timer);
    }
}

/** The stored pictures `shas` as data URLs (sha → its picture; one that did not come is not in the map). */
export async function loadHouseStoredPictures(shas: readonly string[], deps: StoredPictureDeps | null): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!deps || !shas.length) return out;
    const queue = [...new Set(shas.map(s => s.toLowerCase()))];
    const worker = async (): Promise<void> => {
        for (let sha = queue.shift(); sha !== undefined; sha = queue.shift()) {
            const url = await onePicture(sha, deps);
            if (url) out.set(sha, url);
        }
    };
    await Promise.all(Array.from({ length: Math.min(WEB_PICTURE_PARALLEL, queue.length) }, worker));
    return out;
}

/** A lookup of the stored pictures read for a save (its sha in any case). */
export function storedPictureLookup(pictures: ReadonlyMap<string, string> | null | undefined): ((sha: string) => string | null) | undefined {
    if (!pictures?.size) return undefined;
    return (sha) => pictures.get(sha.toLowerCase()) ?? null;
}
