/**
 * The tree's files taken off since its research was last told of them. The
 * tree's fingerprint (contentFingerprint) does not count its files, so a file
 * taken off, with nothing else changed, read as nothing to send. Kept per file
 * and place touched (ResearchAutoState.filesTold): whether the research has it
 * there as last told. A send is due while the tree differs from that — a file
 * taken off, or put back (Undo) after its removal went; taken off and put
 * back before any send, nothing is due.
 */

import { placeKey } from './media.js';
import type { StromData } from './types.js';

/** `<file id>|<place>` (a file of no place: `<file id>|`) → the research has it there as last told. */
export type FilesTold = Record<string, boolean>;

/** At most so many files are kept: one that differs is enough for a send, and a send carries them all. */
export const FILES_TOLD_MAX = 500;
export const FILES_TOLD_KEY_MAX = 300;

function filePlaces(data: Pick<StromData, 'media'>): Set<string> {
    const out = new Set<string>();
    for (const [id, a] of Object.entries(data.media ?? {})) {
        out.add(`${id}|`);
        for (const p of a?.places ?? []) out.add(`${id}|${placeKey(p)}`);
    }
    return out;
}

/** `told` with the files of `before` not in `after` any more; the same object when none was taken off. */
export function noteFilesTakenOff(told: FilesTold | undefined, before: Pick<StromData, 'media'>, after: Pick<StromData, 'media'>): FilesTold | undefined {
    if (!before.media || before.media === after.media) return told;
    const now = filePlaces(after);
    const off = [...filePlaces(before)].filter(k => !now.has(k) && told?.[k] === undefined && k.length <= FILES_TOLD_KEY_MAX);
    if (!off.length) return told;
    return Object.fromEntries([...Object.entries(told ?? {}), ...off.map(k => [k, true] as const)].slice(-FILES_TOLD_MAX));
}

/** The tree's files differ from what its research was last told. */
export function filesDifferFromTold(told: FilesTold | undefined, data: Pick<StromData, 'media'>): boolean {
    const keys = Object.entries(told ?? {});
    if (!keys.length) return false;
    const now = filePlaces(data);
    return keys.some(([k, has]) => now.has(k) !== has);
}

/** After a send of `sent` that said it carries every file: those it left out stay noted (put back later, they are due). */
export function filesToldAfterSend(told: FilesTold | undefined, sent: Pick<StromData, 'media'>): FilesTold | undefined {
    const now = filePlaces(sent);
    const left = Object.keys(told ?? {}).filter(k => !now.has(k));
    return left.length ? Object.fromEntries(left.map(k => [k, false])) : undefined;
}
