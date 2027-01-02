/**
 * protectForOutput and the chosen content with the page let go between the parts: for the outputs that wait for the
 * whole protected tree (the exports). The result is the one of the two made at once.
 */
import { pauseWhenLong } from './ui/in-parts.js';
import { protectForOutputSteps, type OutputKind, type ProtectOptions } from './output-privacy.js';
import { runToEnd } from './steps.js';
import { applyContentOptionsSteps, type ContentOptions, type PrivacyMode } from './privacy.js';
import type { StromData } from './types.js';

/** The protected tree, then the chosen content of it (`content`; undefined: as it is), as one run of steps. */
function* outputSteps(data: StromData, mode: PrivacyMode, kind: OutputKind, opts: ProtectOptions, content: boolean | ContentOptions | undefined): Generator<void, StromData, void> {
    const out = yield* protectForOutputSteps(data, mode, kind, opts);
    return content === undefined ? out : yield* applyContentOptionsSteps(out, content);
}

/**
 * protectForOutput alone (`content` left out) or with applyContentOptions after it. `revision`: the open tree's
 * (DataManager.getContentRevision), which `data` may be or be cut from. An edit made during a pause, also one of the
 * content's steps, has it all made anew, at once: an output never holds a tree half before an edit, half after.
 */
export async function outputInParts(revision: () => number, data: StromData, mode: PrivacyMode, kind: OutputKind, opts: ProtectOptions = {}, content?: boolean | ContentOptions): Promise<StromData> {
    const was = revision();
    const pause = pauseWhenLong(40);
    const steps = outputSteps(data, mode, kind, opts, content);
    for (;;) {
        const r = steps.next();
        if (r.done) return r.value;
        await pause();
        if (revision() !== was) return runToEnd(outputSteps(data, mode, kind, opts, content));
    }
}
