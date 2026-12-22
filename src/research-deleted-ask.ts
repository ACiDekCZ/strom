/**
 * "Deleted in the app, still in the research" (1222, `waiting.deleted`): what was deleted here earlier and the research
 * only noted then. One waiting item for the whole research (`W-D`), its list (`GET <token>/waiting/W-D/preview`,
 * nothing written) and the decision (`POST <token>/waiting/W-D`): `take` takes the picked ones away there with their
 * history and keeps the rest for good, `keep` keeps all of them, `undo` takes the last decision back (the item waits
 * again). Pure but for the requests.
 *
 * Through the research's bridge, without a terminal and without an agent: no mark (CLAUDE.md, RESEARCH_LINK_MARKS).
 */

import { cleanText, researchPersonRef, WAITING_DELETED_ID } from './research-link.js';
import { researchBridgeWrite, type BridgeWriteResult, type DirectionWriteRefused } from './research-directions-write.js';

export const DELETED_ASK_WHATS = ['person', 'fact', 'child', 'partner', 'name', 'note', 'story'] as const;
export type DeletedAskWhat = typeof DELETED_ASK_WHATS[number] | 'other';

/** So many one answer names at most, and so many are listed. */
export const DELETED_ASK_MAX = 2000;

/** One thing deleted here that the research still has; `name` and `text` in the research's words. */
export interface DeletedAskItem {
    /** The research's lasting key of it, sent back ("d1a2b3c4d5"). */
    key: string;
    what: DeletedAskWhat;
    person?: string;
    name: string;
    text: string;
    /** When the app sent the deletion ('' = not said). */
    sentAt: string;
    /** A record gives it. */
    backed?: true;
}

export interface DeletedAskPreview {
    count: number;
    items: DeletedAskItem[];
    /** So many changes more the same sends did not write that nothing tells any more (left out: none, or an older research). */
    more?: number;
}

export type DeletedAskAnswer = { do: 'take'; items: string[] } | { do: 'keep' } | { do: 'undo' };

export interface DeletedAskWritten {
    answer: 'take' | 'keep' | 'undo';
    /** take: taken away there; take, keep: left there for good; undo: put back. */
    taken?: number;
    kept?: number;
    restored?: number;
    /** take: of the picked ones, gone or decided elsewhere meanwhile. */
    missing?: number;
}

const count = (v: unknown): number | null =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10_000_000 ? v : null;

const isKey = (v: unknown): v is string => typeof v === 'string' && /^d[0-9a-f]{10}$/.test(v);

/** The research's list, checked (untrusted input); null when it is not one. */
export function sanitizeDeletedAskPreview(value: unknown): DeletedAskPreview | null {
    const r = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
    if (!r || !Array.isArray(r.items)) return null;
    const items: DeletedAskItem[] = [];
    const seen = new Set<string>();
    for (const raw of r.items) {
        if (items.length >= DELETED_ASK_MAX) break;
        const x = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null;
        if (!x || !isKey(x.key) || seen.has(x.key)) continue;
        seen.add(x.key);
        const person = researchPersonRef(x.person);
        items.push({
            key: x.key,
            what: (DELETED_ASK_WHATS as readonly unknown[]).includes(x.what) ? x.what as DeletedAskWhat : 'other',
            ...(person ? { person } : {}),
            name: cleanText(x.name, 200), text: cleanText(x.text, 400),
            sentAt: typeof x.sentAt === 'string' && Number.isFinite(Date.parse(x.sentAt)) ? x.sentAt : '',
            ...(x.backed === true ? { backed: true as const } : {}),
        });
    }
    const more = count(r.more);
    return { count: Math.max(count(r.count) ?? 0, items.length), items, ...(more ? { more } : {}) };
}

/** The research's answer to a decision, checked; null when it is not one. `missing`: a list, or its count (between windows). */
export function sanitizeDeletedAskWritten(r: Record<string, unknown>, asked: DeletedAskWritten['answer']): DeletedAskWritten | null {
    if (r.answer !== undefined && r.answer !== asked) return null;
    const missing = Array.isArray(r.missing) ? r.missing.length : count(r.missing) ?? 0;
    const num = (k: 'taken' | 'kept' | 'restored'): Partial<DeletedAskWritten> => {
        const n = count(r[k]);
        return n === null ? {} : { [k]: n };
    };
    return {
        answer: asked,
        ...(asked === 'undo' ? num('restored') : num('kept')),
        ...(asked === 'take' ? num('taken') : {}),
        ...(asked === 'take' && missing ? { missing } : {}),
    };
}

/** A written decision as the overview's own window got it from the main window (null: not one). */
export function readDeletedAskWritten(v: unknown): DeletedAskWritten | null {
    const r = v && typeof v === 'object' ? v as Record<string, unknown> : null;
    return r && (r.answer === 'take' || r.answer === 'keep' || r.answer === 'undo') ? sanitizeDeletedAskWritten(r, r.answer) : null;
}

/** A decision as it may be sent: `take` with 1 to DELETED_ASK_MAX keys, each once; null when it is none. */
export function deletedAskAnswer(what: unknown, items?: unknown): DeletedAskAnswer | null {
    if (what === 'keep' || what === 'undo') return items === undefined ? { do: what } : null;
    if (what !== 'take' || !Array.isArray(items) || !items.every(isKey)) return null;
    const keys = [...new Set(items as string[])];
    return keys.length >= 1 && keys.length <= DELETED_ASK_MAX ? { do: 'take', items: keys } : null;
}

const notSent = (): DirectionWriteRefused => ({ ok: false, code: 'invalid', status: 0, errorCode: '', retryAfter: null, reason: '' });

/** Everything deleted here the research still has (404 `waiting.none`: nothing waits any more). */
export function readDeletedAskPreview(base: string): Promise<BridgeWriteResult<{ preview: DeletedAskPreview }>> {
    return researchBridgeWrite(base, 'GET', `waiting/${WAITING_DELETED_ID}/preview`, undefined, r => {
        const preview = sanitizeDeletedAskPreview(r);
        return preview ? { preview } : null;
    });
}

/** The decision (404 `waiting.none`: decided elsewhere, none of the picked waits any more, or nothing to undo). */
export function answerDeletedAsk(base: string, answer: DeletedAskAnswer): Promise<BridgeWriteResult<{ written: DeletedAskWritten }>> {
    const body = deletedAskAnswer(answer.do, answer.do === 'take' ? answer.items : undefined);
    if (!body) return Promise.resolve(notSent());
    return researchBridgeWrite(base, 'POST', `waiting/${WAITING_DELETED_ID}`, body, r => {
        const written = sanitizeDeletedAskWritten(r, body.do);
        return written ? { written } : null;
    });
}
