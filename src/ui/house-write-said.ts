/**
 * What a refused write about houses says of the research's own words, shared by every request about houses.
 * A failed write (500 house.failed) comes with a technical sentence, often a path of the computer, so the app says its
 * own; a full disk (507) likewise, and without unsent edits: what is said about houses is not among the changes the
 * tree sends (contentFingerprint), so none waits because of it.
 */

import { strings } from '../strings.js';
import type { ResearchWriteHeld } from '../types.js';

/** An absolute path (/…, ~/…, C:\…, \\…) anywhere in a sentence. */
const PATH = /(^|[\s"'`(<=:,„“”‚‘’«»])(~?\/[^\s/]|[a-z]:[\\/]|\\\\\S)/i;

/** The research's sentence of a refusal when it is for a person; '' when it is not: a failure, or a path in it. */
export function houseRefusalReason(r: { status: number; reason: string }): string {
    return r.status >= 500 || PATH.test(r.reason) ? '' : r.reason;
}

/** The research's disk is full, whether or not its bridge announces that refusal; null: another refusal. */
export function houseDiskFullText(r: { code: string; status: number; held?: ResearchWriteHeld }): string | null {
    return r.code === 'full' || r.status === 507 || r.held?.kind === 'disk' ? strings.houses.regions.errDisk : null;
}
