/**
 * "Missing from the file sent" (1224, `waiting.missing`): a file sent without many of the research's people asks once
 * instead of once per person. One waiting item for the last such send (`W-N-I…`), its people (`GET <token>/waiting/
 * W-N-I…/preview`, nothing written) and the decision (`POST <token>/waiting/W-N-I…`): `keep` keeps all of them for
 * good, `each` asks about every one on its own as before, `undo` takes the last decision back (the item waits again).
 * Taking all of them away at once is never offered. Pure but for the requests.
 *
 * Through the research's bridge, without a terminal and without an agent: no mark (CLAUDE.md, RESEARCH_LINK_MARKS).
 */

import { cleanText, importAskDay, isMissingAskId, researchPersonRef } from './research-link.js';
import { researchBridgeWrite, type BridgeWriteResult, type DirectionWriteRefused } from './research-directions-write.js';

/** So many people are listed at most. */
export const MISSING_ASK_MAX = 500;

/** One of the research's people the file sent does not have. */
export interface MissingAskItem {
    id: string;
    name: string;
    /** A record gives them. */
    backed?: true;
}

export interface MissingAskPreview {
    input: string;
    day: string;
    /** How many people are missing, and how many the research has. */
    count: number;
    of: number;
    items: MissingAskItem[];
}

export type MissingAskDo = 'keep' | 'each' | 'undo';

export interface MissingAskWritten {
    answer: MissingAskDo;
    /** keep: so many people stay (absent: not said). */
    kept?: number;
    /** each: so many questions now wait (absent: not said). */
    asked?: number;
}

const count = (v: unknown): number | null =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10_000_000 ? v : null;

const asRecord = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;

/** The research's list, checked (untrusted input); null when it is not one. The count is never under what it lists and leaves out (`more`). */
export function sanitizeMissingAskPreview(value: unknown): MissingAskPreview | null {
    const r = asRecord(value);
    if (!r || !Array.isArray(r.items)) return null;
    const items: MissingAskItem[] = [];
    const seen = new Set<string>();
    for (const raw of r.items) {
        if (items.length >= MISSING_ASK_MAX) break;
        const x = asRecord(raw);
        const id = x ? researchPersonRef(x.id) : null;
        if (!x || !id || seen.has(id)) continue;
        seen.add(id);
        items.push({ id, name: cleanText(x.name, 200), ...(x.backed === true ? { backed: true as const } : {}) });
    }
    const all = Math.max(count(r.count) ?? 0, items.length + (count(r.more) ?? 0));
    return {
        input: typeof r.input === 'string' && /^I\d{1,9}$/.test(r.input) ? r.input : '', day: importAskDay(r.day),
        count: all, of: Math.max(count(r.of) ?? 0, all), items,
    };
}

/** The research's answer to a decision, checked; null when it is not one. */
export function sanitizeMissingAskWritten(value: unknown, asked: MissingAskDo): MissingAskWritten | null {
    const r = asRecord(value);
    if (!r || r.ok === false) return null;
    const kept = asked === 'keep' ? count(r.kept) : null;
    const questions = asked === 'each' ? count(r.asked) : null;
    return { answer: asked, ...(kept !== null ? { kept } : {}), ...(questions !== null ? { asked: questions } : {}) };
}

/** A written decision as the overview's own window got it from the main window (null: not one). */
export function readMissingAskWritten(v: unknown): MissingAskWritten | null {
    const what = asRecord(v)?.answer;
    return what === 'keep' || what === 'each' || what === 'undo' ? sanitizeMissingAskWritten(v, what) : null;
}

const notSent = (): DirectionWriteRefused => ({ ok: false, code: 'invalid', status: 0, errorCode: '', retryAfter: null, reason: '' });

/** Whom the file sent does not have (404 `waiting.none`: it no longer waits). */
export function readMissingAskPreview(base: string, id: string): Promise<BridgeWriteResult<{ preview: MissingAskPreview }>> {
    if (!isMissingAskId(id)) return Promise.resolve(notSent());
    return researchBridgeWrite(base, 'GET', `waiting/${id}/preview`, undefined, r => {
        const preview = sanitizeMissingAskPreview(r);
        return preview ? { preview } : null;
    });
}

/** The decision (404 `waiting.none`: decided elsewhere or nothing to undo; 409 `missing.decided`: too late to undo). */
export function answerMissingAsk(base: string, id: string, what: MissingAskDo): Promise<BridgeWriteResult<{ written: MissingAskWritten }>> {
    if (!isMissingAskId(id)) return Promise.resolve(notSent());
    return researchBridgeWrite(base, 'POST', `waiting/${id}`, { do: what }, r => {
        const written = sanitizeMissingAskWritten(r, what);
        return written ? { written } : null;
    });
}
