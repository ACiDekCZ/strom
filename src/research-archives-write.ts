/**
 * The writes of the archives (spec 206 §2, §3): the way of one archive
 * (`POST <token>/archives/route {key, route}`) and the choice for the
 * archives without a decision (`POST <token>/archives/common {value}`),
 * exactly these keys. A signature is only asked for and taken back here
 * (`/archives/sign`, `/archives/revoke`); its question is answered in the
 * research's own window. All only from the person's click in the window
 * "Archives". What the research answers is what holds; a write without an
 * answer is never sent again by itself.
 */

import { bridgeSentence, postWrite } from './history-bridge.js';
import {
    ARCHIVES_COMMON_ORDER, ARCHIVE_SIGN_STATES, archiveSignReq, sanitizeArchiveItem,
    type ArchiveItem, type ArchiveRoute, type ArchiveSignState, type ArchivesCommon,
} from './research-archives.js';
import { researchArchiveHost } from './research-link.js';

/**
 * Why the research did not take the change: `raise` a milder way only on its own computer; `not-allowed` the archive
 * does not allow the way any more (`item`: as it is now); `unknown-archive`; `archive` the tree is an archive;
 * `computer` only on the computer with the research (this is a device); `sign-none` the archive cannot be signed any
 * more (`item`: as it is now); `sign-raise` the research takes the question only from a browser;
 * `unsupported` this research cannot write it; `network` no answer (the write may have gone through).
 */
export type ArchivesWriteError =
    | 'raise' | 'computer' | 'sign-none' | 'sign-raise' | 'not-allowed' | 'unknown-archive' | 'archive' | 'settings' | 'locked' | 'busy' | 'full' | 'invalid' | 'unsupported' | 'network' | 'unknown';

export interface ArchivesWriteRefusal {
    ok: false;
    code: ArchivesWriteError;
    /** The research's own sentence ('' when it said none, or when it failed: a technical one, not for a person). */
    reason: string;
    item?: ArchiveItem;
    /** `raise`: the command that allows the milder way on the research's computer. */
    command?: string;
}

/** `requeued`: how many tasks went back to the queue (0: none, also when the browser is not connected yet). */
export type ArchiveRouteResult = { ok: true; item: ArchiveItem | null; requeued: number } | ArchivesWriteRefusal;
export type ArchivesCommonResult = { ok: true; common: ArchivesCommon | null; affected: number | null; requeued: number } | ArchivesWriteRefusal;

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);

/** A command to show and copy: one line, whole (a cut command would be another one), else ''. */
function commandOf(v: unknown): string {
    // eslint-disable-next-line no-control-regex
    return typeof v === 'string' && v.length <= 300 && !/[\u0000-\u001f\u007f]/.test(v) ? v.trim() : '';
}

function refusalOf(status: number, body: unknown): ArchivesWriteRefusal {
    const r = rec(body);
    const code = typeof r.code === 'string' ? r.code : '';
    const out = (c: ArchivesWriteError, item?: ArchiveItem | null): ArchivesWriteRefusal =>
        ({ ok: false, code: c, reason: status >= 500 ? '' : bridgeSentence(body), ...(item ? { item } : {}) });
    if (code === 'archives.raise') {
        const command = commandOf(r.command);
        return { ...out('raise'), ...(command ? { command } : {}) };
    }
    if (code === 'device.computer-only') return out('computer');
    if (code === 'archives.sign.none') return out('sign-none', sanitizeArchiveItem(r.item));
    if (code === 'archives.sign.raise') return out('sign-raise');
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

/** The question was made: its id and the archive's website, both for the link that opens the research's window. */
export type ArchiveSignResult = { ok: true; req: string; host: string } | ArchivesWriteRefusal;
/** `state`: how the question stands now (a signature given meanwhile stays one). */
export type ArchiveSignCancelResult = { ok: true; state: ArchiveSignState | null } | ArchivesWriteRefusal;
/** `returned`: how many tasks went back to a person, over all the researches of the computer. */
export type ArchiveRevokeResult = { ok: true; item: ArchiveItem | null; returned: number } | ArchivesWriteRefusal;

/** The reply to `POST /archives/sign {key, do: 'start'}`, typed. */
export function archiveSignReply(status: number, body: unknown): ArchiveSignResult {
    if (status < 200 || status >= 300) return refusalOf(status, body);
    const r = rec(body);
    const req = archiveSignReq(r.req);
    const host = researchArchiveHost(r.host);
    return req && host ? { ok: true, req, host } : { ok: false, code: 'unknown', reason: '' };
}

/** The reply to `POST /archives/sign {key, do: 'cancel', req}`, typed. */
export function archiveSignCancelReply(status: number, body: unknown): ArchiveSignCancelResult {
    if (status < 200 || status >= 300) return refusalOf(status, body);
    const state = rec(body).state;
    return { ok: true, state: ARCHIVE_SIGN_STATES.find(s => s === state) ?? null };
}

/** The reply to `POST /archives/revoke`, typed. */
export function archiveRevokeReply(status: number, body: unknown): ArchiveRevokeResult {
    if (status < 200 || status >= 300) return refusalOf(status, body);
    const r = rec(body);
    return { ok: true, item: sanitizeArchiveItem(r.item), returned: count(r.returned) ?? 0 };
}

/** Ask for the question of a signature: nothing is signed by this, the person answers in the research's window. */
export async function postArchiveSign(base: string, key: string): Promise<ArchiveSignResult> {
    const res = await postWrite(base, '/archives/sign', { key, do: 'start' });
    return res ? archiveSignReply(res.status, res.body) : NO_ANSWER;
}

export async function postArchiveSignCancel(base: string, key: string, req: string): Promise<ArchiveSignCancelResult> {
    const res = await postWrite(base, '/archives/sign', { key, do: 'cancel', req });
    return res ? archiveSignCancelReply(res.status, res.body) : NO_ANSWER;
}

export async function postArchiveRevoke(base: string, key: string): Promise<ArchiveRevokeResult> {
    const res = await postWrite(base, '/archives/revoke', { key });
    return res ? archiveRevokeReply(res.status, res.body) : NO_ANSWER;
}
