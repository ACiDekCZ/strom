/**
 * The research bridge's routes of the houses' portraits chosen by hand (spec
 * 145 T38, `/status.features` `house.portrait`): one given, taken off or an
 * earlier one brought back (`POST <token>/houses/portrait`), all of them
 * (`GET /houses/portraits`) and one picture by its hash
 * (`GET /houses/portraits/<sha>`). Replies typed; never throws.
 */

import { HOUSE_READ_TIMEOUT_MS, jsonOf, postWrite, readFailure, request, TIMED_OUT, type HouseReadError } from './house-bridge.js';
import { sanitizePortraitRow, type PortraitRow } from './house-portrait-sync.js';
import { withAppVersion } from './research-link.js';
import { sha256OfBlob } from './sha256.js';
import type { HousePortraitSource } from './types.js';

/** What a picture may be at most (the research refuses more, `413 portrait.large`). */
export const PORTRAIT_LIMIT = { side: 1600, bytes: 1_000_000 };
export const PORTRAIT_PHOTO_LIMIT = { side: 2400, bytes: 2_000_000 };
/** How long one picture may take to come (a phone over a slow line). */
const PICTURE_TIMEOUT_MS = 60_000;

/** The body of `POST /houses/portrait`; the pictures are JPEG data URLs. */
export type PortraitBody =
    | { house: string; portrait: string; source: HousePortraitSource; photo?: string; top?: { image: string; source: HousePortraitSource }; at?: string; base?: string }
    | { house: string; remove: true; at?: string; base?: string }
    | { house: string; restore: string };

/**
 * Why a portrait was not taken: `later` worth asking again soon (no answer, the research busy or locked, its disk
 * full), `unknown-house` the research does not know the house yet, `unknown-portrait` the earlier one is gone,
 * `refused` this very one never will be.
 */
export type PortraitWriteResult =
    | { ok: true; applied: 'current' | 'earlier' | 'same'; entry: PortraitRow; rev: string }
    | { ok: false; code: 'later' | 'unknown-house' | 'unknown-portrait' | 'refused'; status: number; bridgeCode: string };

const rec = (v: unknown): Record<string, unknown> | null =>
    (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);

export function portraitWriteReply(status: number, body: unknown): PortraitWriteResult {
    const r = rec(body) ?? {};
    if (status >= 200 && status < 300) {
        const entry = sanitizePortraitRow(r.entry);
        if (entry && (r.applied === 'current' || r.applied === 'earlier' || r.applied === 'same')) {
            return { ok: true, applied: r.applied, entry, rev: typeof r.rev === 'string' ? r.rev : '' };
        }
        return { ok: false, code: 'later', status, bridgeCode: '' };
    }
    const bridgeCode = typeof r.code === 'string' && /^[a-z0-9.-]{1,40}$/.test(r.code) ? r.code : '';
    const code = bridgeCode === 'portrait.unknown' ? 'unknown-portrait' : status === 404 ? 'unknown-house'
        : status === 400 || status === 413 ? 'refused' : 'later';
    return { ok: false, code, status, bridgeCode };
}

export async function sendHousePortrait(base: string, body: PortraitBody): Promise<PortraitWriteResult> {
    const res = await postWrite(`${base}/houses/portrait`, JSON.stringify(body));
    if (!res || res.text === TIMED_OUT) return { ok: false, code: 'later', status: 0, bridgeCode: '' };
    return portraitWriteReply(res.status, jsonOf(res.text));
}

export type PortraitsReadResult = { ok: true; rev: string; rows: PortraitRow[] } | { ok: false; code: HouseReadError; status: number };

/** Every house's portrait the research keeps. A row the app cannot read is left out: its house stays as it is. */
export async function fetchHousePortraits(base: string): Promise<PortraitsReadResult> {
    const res = await request(`${base}/houses/portraits`, { method: 'GET' }, HOUSE_READ_TIMEOUT_MS);
    const failed = readFailure(res);
    if (failed) return failed;
    const r = rec(jsonOf(res!.text));
    if (!r || typeof r.rev !== 'string' || !Array.isArray(r.portraits)) return { ok: false, code: 'invalid', status: res!.status };
    return { ok: true, rev: r.rev, rows: r.portraits.map(sanitizePortraitRow).filter((x): x is PortraitRow => !!x) };
}

/** One picture, checked against its hash. `later`: not now; `none`: the research does not have it, or it is not what it says. */
export async function fetchHousePortraitImage(base: string, sha: string): Promise<Blob | 'later' | 'none'> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), PICTURE_TIMEOUT_MS);
    try {
        const res = await fetch(withAppVersion(`${base}/houses/portraits/${sha}`), { mode: 'cors', credentials: 'omit', cache: 'no-store', signal: ctl.signal });
        if (res.status === 404) return 'none';
        if (!res.ok) return 'later';
        const blob = new Blob([await res.arrayBuffer()], { type: 'image/jpeg' });
        return await sha256OfBlob(blob) === sha ? blob : 'none';
    } catch {
        return 'later';
    } finally {
        clearTimeout(timer);
    }
}
