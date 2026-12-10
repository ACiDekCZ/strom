/**
 * Collaboration ("send to a relative") — pure helpers over the export envelope.
 * The flow: sender exports a file with a message; the recipient's saved copy
 * remembers the exportId (lineage); the reply export carries replyToExportId,
 * which lets the original sender's app offer a merge into the right tree.
 */

import { EmbeddedDataEnvelope, PersonId, StromData, TreeMetadata } from './types.js';
import { livingPersonIds, type PrivacyMode } from './privacy.js';

export type ShareFileKind =
    | { kind: 'reply'; tree: TreeMetadata }   // a relative returns MY tree → offer merge
    | { kind: 'welcome' }                     // a shared file with a sender → welcome screen
    | { kind: 'plain' };                      // regular export → today's behaviour

/**
 * Classify an opened embedded file. `findByExportId` is injected
 * (TreeManager.findTreeBySharedExportId) so the logic stays pure and testable.
 * Reply detection wins over the welcome screen: when a file both replies to
 * my export AND carries a message, the merge offer is the right surface.
 */
export function classifyShareFile(
    envelope: EmbeddedDataEnvelope | null,
    findByExportId: (exportId: string) => TreeMetadata | null
): ShareFileKind {
    if (!envelope) return { kind: 'plain' };
    if (envelope.replyToExportId) {
        const tree = findByExportId(envelope.replyToExportId);
        if (tree) return { kind: 'reply', tree };
    }
    if (envelope.senderName || envelope.senderMessage) return { kind: 'welcome' };
    return { kind: 'plain' };
}

/**
 * The people of the tree a reply holds protected (1210 C9): the share it
 * answers was written with `privacy` (the owner's baseline), and a mode that
 * protects the living gave the relative their initials and birth years only,
 * so the reply's living people of the tree's ids carry the share's shape, not
 * their details. Merged back, they take nothing of it (PlanSource.protectedIds).
 * None when the share was in full or its protection is not known.
 */
export function replyProtectedIds(
    tree: StromData, incoming: StromData, privacy: PrivacyMode | null,
    currentYear: number = new Date().getFullYear(),
): PersonId[] {
    if (!privacy || privacy === 'full') return [];
    const living = livingPersonIds(tree, currentYear);
    return (Object.keys(incoming.persons) as PersonId[]).filter(id => living.has(id) && !!tree.persons[id]);
}
