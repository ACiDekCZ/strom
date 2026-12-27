/**
 * The two writes of the archives (spec 206 §2, §3): the way of one archive
 * (`POST <token>/archives/route {key, route}`) and the choice for the
 * archives without a decision (`POST <token>/archives/common {value}`),
 * exactly these keys. Both only from the person's click in the window
 * "Archives". What the research answers is what holds; a write without an
 * answer is never sent again by itself.
 */

import { bridgeSentence, postWrite } from './history-bridge.js';
import { ARCHIVES_COMMON_ORDER, sanitizeArchiveItem, type ArchiveItem, type ArchiveRoute, type ArchivesCommon } from './research-archives.js';

/**
 * Why the research did not take the change: `raise` a milder way only on its own computer; `not-allowed` the archive
 * does not allow the way any more (`item`: as it is now); `unknown-archive`; `archive` the tree is an archive;
 * `unsupported` this research cannot write it; `network` no answer (the write may have gone through).
 */
export type ArchivesWriteError =
    | 'raise' | 'not-allowed' | 'unknown-archive' | 'archive' | 'settings' | 'locked' | 'busy' | 'full' | 'invalid' | 'unsupported' | 'network' | 'unknown';

export interface ArchivesWriteRefusal {
    ok: false;
    code: ArchivesWriteError;
    /** The research's own sentence ('' when it said none). */
    reason: string;
    item?: ArchiveItem;
}

/** `requeued`: how many tasks went back to the queue (0: none, also when the browser is not connected yet). */
export type ArchiveRouteResult = { ok: true; item: ArchiveItem | null; requeued: number } | ArchivesWriteRefusal;
export type ArchivesCommonResult = { ok: true; common: ArchivesCommon | null; affected: number | null; requeued: number } | ArchivesWriteRefusal;

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);

function refusalOf(status: number, body: unknown): ArchivesWriteRefusal {
    const r = rec(body);
    const code = typeof r.code === 'string' ? r.code : '';
    const out = (c: ArchivesWriteError, item?: ArchiveItem | null): ArchivesWriteRefusal =>
        ({ ok: false, code: c, reason: bridgeSentence(body), ...(item ? { item } : {}) });
    if (code === 'archives.raise') return out('raise');
    if (code === 'archives.not-allowed') return out('not-allowed', sanitizeArchiveItem(r.item));
    if (code === 'archives.unknown') return out('unknown-archive');
    if (code === 'archives.archive') return out('archive');
    if (code === 'archives.settings') return out('settings');
    if (status === 423 || code === 'locked') return out('locked');
    if (status === 503 || code === 'research.busy') return out('busy');
    if (status === 507 || code === 'disk.full') return out('full');
    if (status === 400) return out('invalid');
    // No such route: a research that only reads them out.
    if (status === 404 || status === 405 || status === 501) return out('unsupported');
    return out('unknown');
}

const NO_ANSWER: ArchivesWriteRefusal = { ok: false, code: 'network', reason: '' };

/** The reply to `POST /archives/route`, typed. */
export function archiveRouteReply(status: number, body: unknown): ArchiveRouteResult {
    if (status < 200 || status >= 300) return refusalOf(status, body);
    const r = rec(body);
    return { ok: true, item: sanitizeArchiveItem(r.item), requeued: count(r.requeued) ?? 0 };
}

/** The reply to `POST /archives/common`, typed. */
export function archivesCommonReply(status: number, body: unknown): ArchivesCommonResult {
    if (status < 200 || status >= 300) return refusalOf(status, body);
    const r = rec(body);
    const common = ARCHIVES_COMMON_ORDER.find(c => c === r.common) ?? null;
    return { ok: true, common, affected: count(r.affected), requeued: count(r.requeued) ?? 0 };
}

export async function postArchiveRoute(base: string, key: string, route: ArchiveRoute | 'default'): Promise<ArchiveRouteResult> {
    const res = await postWrite(base, '/archives/route', { key, route });
    return res ? archiveRouteReply(res.status, res.body) : NO_ANSWER;
}

export async function postArchivesCommon(base: string, value: ArchivesCommon): Promise<ArchivesCommonResult> {
    const res = await postWrite(base, '/archives/common', { value });
    return res ? archivesCommonReply(res.status, res.body) : NO_ANSWER;
}
