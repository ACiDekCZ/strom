/**
 * What a refused write says of the research's own words, shared by every request about houses, by the history of
 * regions and places, a person's research and the research's settings.
 * A failed write (500 house.failed, history.failed, settings.failed…) comes with a technical sentence, often a path of
 * the computer, so the app says its own; a full disk (507) likewise, and without unsent edits: such a request is not
 * among the changes the tree sends (contentFingerprint), so none waits because of it. The one exception, a house's
 * point, is told where it is saved (saveHousePoint).
 */

import { strings } from '../strings.js';
import type { ResearchWriteHeld } from '../types.js';

/** A refused write, as far as its words go. */
export interface WriteRefusal { code?: string; status?: number; reason?: string; held?: ResearchWriteHeld }

/** An absolute path (/…, ~/…, C:\…, \\…) anywhere in a sentence. */
const PATH = /(^|[\s"'`(<=:,„“”‚‘’«»])(~?\/[^\s/]|[a-z]:[\\/]|\\\\\S)/i;

/** The research's sentence of a refusal when it is for a person; '' when it is not: a failure, or a path in it. */
export function houseRefusalReason(r: WriteRefusal): string {
    return !r.reason || (r.status ?? 0) >= 500 || PATH.test(r.reason) ? '' : r.reason;
}

/** The research's disk is full, whether or not its bridge announces that refusal; null: another refusal. */
export function houseDiskFullText(r: WriteRefusal): string | null {
    return r.code === 'full' || r.status === 507 || r.held?.kind === 'disk' ? strings.houses.regions.errDisk : null;
}

/**
 * The sentence of a refused write that has no words of its own for its code: the full disk, a busy research (503:
 * nothing failed, it can be tried again), the research's sentence for a person, what holds the write (`heldText`),
 * else `failed` ("The research could not record it.").
 */
export function writeRefusedText(r: WriteRefusal, heldText: (held: ResearchWriteHeld) => string, failed = strings.live.waitingWrite.writeFailed): string {
    if (r.status === 503) return strings.history.errBusy;
    return houseDiskFullText(r) ?? (houseRefusalReason(r) || (r.held && heldText(r.held)) || failed);
}

/**
 * What holds a write, where nothing waits unsent because of it: the full disk in the app's words, the seal and the cloud
 * in the research's sentence (its language) when it is for a person, else the app's.
 */
export function heldSentence(held: ResearchWriteHeld): string {
    if (held.kind === 'disk') return strings.houses.regions.errDisk;
    return houseRefusalReason({ reason: held.said })
        || (held.kind === 'seal' ? strings.sync.held.aheadSeal : strings.sync.held.aheadCloud(held.n ?? 0));
}

/** The same where the app's sentence of what holds the write goes before the research's own (the seal, the cloud). */
export function writeHeldText(r: WriteRefusal, heldText: (held: ResearchWriteHeld) => string, failed?: string): string {
    return writeRefusedText(r.held ? { ...r, reason: '' } : r, heldText, failed);
}
