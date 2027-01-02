/**
 * protectForOutput with the page let go between its parts: for the outputs that wait for the whole protected tree
 * (the exports). The result is the one of protectForOutput.
 */
import { pauseWhenLong } from './ui/in-parts.js';
import { protectForOutputSteps, type OutputKind, type ProtectOptions } from './output-privacy.js';
import { runToEnd } from './steps.js';
import type { PrivacyMode } from './privacy.js';
import type { StromData } from './types.js';

/**
 * `revision`: the open tree's (DataManager.getContentRevision), which `data` may be or be cut from. An edit made
 * during a pause has it protected anew, at once: an output never holds a tree half before an edit, half after.
 */
export async function protectInParts(revision: () => number, data: StromData, mode: PrivacyMode, kind: OutputKind, opts: ProtectOptions = {}): Promise<StromData> {
    const was = revision();
    const pause = pauseWhenLong(40);
    const steps = protectForOutputSteps(data, mode, kind, opts);
    for (;;) {
        const r = steps.next();
        if (r.done) return r.value;
        await pause();
        if (revision() !== was) return runToEnd(protectForOutputSteps(data, mode, kind, opts));
    }
}
