/**
 * Collaboration ("send to a relative") — pure helpers over the export envelope.
 * The flow: sender exports a file with a message; the recipient's saved copy
 * remembers the exportId (lineage); the reply export carries replyToExportId,
 * which lets the original sender's app offer a merge into the right tree.
 */

import { EmbeddedDataEnvelope, Person, PersonId, StromData, TreeMetadata } from './types.js';
import { livingPersonIds, type PrivacyMode } from './privacy.js';
import { getStringsForLang, type Language } from './strings.js';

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
 * None when the share was in full. Its protection not known (a share of 3.36,
 * 3.37, or no baseline; spec 179 K5.3): the tree's living people the reply
 * shows as a protection shows them (looksProtected). People the reply adds
 * are never among them: only the tree's own.
 */
export function replyProtectedIds(
    tree: StromData, incoming: StromData, privacy: PrivacyMode | null,
    currentYear: number = new Date().getFullYear(),
): PersonId[] {
    if (privacy === 'full') return [];
    const living = livingPersonIds(tree, currentYear);
    return (Object.keys(incoming.persons) as PersonId[]).filter(id => living.has(id) && !!tree.persons[id]
        && (!!privacy || looksProtected(incoming.persons[id])));
}

const LANGUAGES: readonly Language[] = ['en', 'cs', 'de', 'pl'];
/** "Living person" in every language of the app: the name a protection without names gives. */
let livingLabels: Set<string> | null = null;
const INITIALS = /^(\p{Lu}\.\s?)+$/u;

/**
 * A person as a protection of the living shows them (spec 179 K5.3): a first
 * name of initials only, none, or "Living person"; a birth date of a year at
 * most; no places.
 */
export function looksProtected(p: Person): boolean {
    livingLabels ??= new Set(LANGUAGES.map(l => getStringsForLang(l).privacy.livingPerson.toLowerCase()));
    const first = (p.firstName ?? '').trim();
    const named = !first || INITIALS.test(first) || livingLabels.has(first.toLowerCase());
    const dated = !p.birthDate || /^\d{1,4}$/.test(p.birthDate.trim());
    return named && dated && !p.birthPlace && !p.deathPlace;
}
