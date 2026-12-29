/**
 * How a source is gone through now, in words (spec 211 K3.3), the same at the sources of a region and of a house, and
 * why a task stays with a person (K1.6). A signature is only named as a state here; what it means and how it comes to
 * be is told in the archive's detail alone.
 */

import { strings } from '../strings.js';
import { signedImagesOnly, type SourceRouteInfo, type WaitingByHand } from '../source-route.js';

/** '' when the research does not say how it is gone through (an older one). */
export function sourceRouteText(s: SourceRouteInfo & { who?: 'research' | 'person' }): string {
    const T = strings.treeSettings.archives.source;
    if (!s.route) return '';
    if (s.sign) return T.state[s.sign];
    if (signedImagesOnly(s)) return T.state.signedImages;
    const why = s.why ? T.why[s.why] : '';
    switch (s.route) {
        case 'manual': return why ? T.handBecause(why) : T.state.hand;
        case 'none': return why ? T.noneBecause(why) : T.state.none;
        case 'browser': case 'signed': case 'ask': return T.state[s.route];
        default: return T.state.agent;
    }
}

/** The line of a waiting task: why a person does it. */
export function byHandText(b: WaitingByHand): string {
    const T = strings.treeSettings.archives.source;
    return T.task(T.why[b.why]);
}
