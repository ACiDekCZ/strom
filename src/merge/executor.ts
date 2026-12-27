/**
 * Merge Import - Executor Module
 * Executes the merge operation based on user decisions
 */

import { earlierAddedAt } from '../person-lists-data.js';
import { addEmails, noteWithoutEmailLines } from '../person-contact.js';
import { rewriteStorySources } from '../story-sources.js';
import { remapCitations, unionCitations } from '../citation-quality.js';
import {
    PersonId,
    PartnershipId,
    Person,
    ParentChildRelType,
    Partnership,
    StromData,
    LifeEvent,
    EventParticipant,
    EventRoleAt,
    CoupleEvent,
    
    Attachment,
    MediaPlace,
    Source,
    
    ImportRecord,
    PortraitSource,
} from '../types.js';
import { generateLifeEventId, generatePersonId, generatePartnershipId, generateSourceId } from '../ids.js';
import { partnershipParticipants, PERSON_CITATION_FIELDS, PARTNERSHIP_CITATION_FIELDS, isGender, gendersCompatible, mergedPrimaryName } from '../model-values.js';
import { allMedia, findMedia, personMedia, putMedia, samePlace } from '../media.js';
import { keepSaidCouple } from '../single-parent.js';
import { dropDanglingPortraitSources } from '../photo.js';
import { sameImageSync, sameWithImages } from '../image-equal.js';
import { importProgramName } from '../import-next.js';
import { addSurnameGroup, surnameKey } from '../surnames.js';
import { buildLineages, cleanLineageOverrides } from '../lineage.js';
import { addGedcomExtra, addImportRecords, addOriginalIds, carryMergedImports, citeLines, pruneImportOrigin, remapHolderImports, remapSourceImports } from '../import-origin.js';
import { mergePlaceRecords } from '../place-records.js';
import { mergePlaceAliases } from '../place-groups.js';
import { sanitizeQualityDismissed, sanitizeSurnameRejections } from '../quality-dismiss.js';
import {
    MergeState,
    MergeResult,
    IdMapping,
    FieldConflict,
    PartnershipConflict,
    PartnershipConflictField,
    MergeTrace,
    MatchReason
} from './types.js';
import { StorageManager } from '../storage.js';
import { mergeNoteText } from './notes.js';
import { censusTypeText, isLegacyCensus } from '../events.js';
import { sourcePlaceKey } from '../source-location.js';
import { sameFileRecord } from './id-match.js';
import { writeStandInFills } from './real-parents.js';
import { checkMergeResult, isAncestorOrSelf } from './merge-check.js';
import { MARRIAGE_EVENT_ID, allShareCopies, joinSameShareCopies, shareIdMaker, tidyShares, treeShareIds } from '../shared-events.js';
import { mergeIncomingHouses } from '../houses.js';
import { incomingHousesWithoutHeld } from '../share-diff.js';
import { addNameForms } from '../name-forms.js';

// ==================== BACKUP ====================

/**
 * Create backup of existing data before merge
 */
export async function createMergeBackup(data: StromData): Promise<string> {
    const key = `backup-${Date.now()}`;
    await StorageManager.set('merge', key, data);
    return key;
}

/**
 * Restore data from backup
 */
export async function restoreFromBackup(key: string): Promise<StromData | null> {
    return StorageManager.get<StromData>('merge', key);
}

/**
 * Delete backup
 */
export async function deleteBackup(key: string): Promise<void> {
    await StorageManager.delete('merge', key);
}

// ==================== ID MAPPING ====================

/**
 * Build ID mapping for merge
 * - Confirmed matches: use existing ID
 * - Rejected/unmatched: generate new ID
 * - Partnerships: always new ID
 */
/**
 * UNDECIDED matches auto-confirm only when the score clears the same bar the
 * UI shows as pre-confirmed (✓, score >= 80). Anything weaker — a match from
 * 50 to 79 included — is only offered for review (?), and without an explicit
 * user decision it is treated as REJECTED: a duplicate person is recoverable
 * (person merge exists), a silent wrong merge is not.
 */
export const AUTO_CONFIRM_SCORE = 80;

export function isEffectivelyConfirmed(state: MergeState, match: { incomingId: PersonId; score: number; reasons?: readonly MatchReason[] }): boolean {
    const decision = state.decisions.get(match.incomingId);
    if (decision) return decision.type === 'confirm';
    // Of a man and a woman only a person's own answer makes one person (spec 204 §5), whatever the score.
    if (match.reasons?.includes('gender_differs')) return false;
    return match.score >= AUTO_CONFIRM_SCORE;
}

/**
 * The EXISTING person an incoming person merges into under the current
 * decisions, or undefined when it is added as new / skipped. Mirrors
 * buildIdMapping for the persons that keep an existing id.
 */
export function existingTargetOf(state: MergeState, incomingId: PersonId): PersonId | undefined {
    const decision = state.decisions.get(incomingId);
    if (decision?.type === 'manual_match') return decision.targetId;
    const match = state.matches.find(m => m.incomingId === incomingId);
    if (match && isEffectivelyConfirmed(state, match)) return match.existingId;
    return undefined;
}

/**
 * The incoming persons the merge adds as NEW persons under the current
 * decisions, each once: a match the person rejected or left undecided below
 * AUTO_CONFIRM_SCORE (the dialog promises "a separate person" for those), and
 * every person without a match — except one skipped or merged by hand. In
 * "update existing only" mode nothing is added. The one rule for both the
 * executor and the "will add" count.
 */
export function incomingAddedAsNew(state: MergeState): PersonId[] {
    if (state.updateOnly) return [];
    const out = new Set<PersonId>();
    const added = (id: PersonId): boolean => {
        const type = state.decisions.get(id)?.type;
        return type !== 'skip' && type !== 'manual_match';
    };
    for (const match of state.matches) {
        if (!isEffectivelyConfirmed(state, match) && added(match.incomingId)) out.add(match.incomingId);
    }
    for (const id of state.unmatchedIncoming) {
        if (added(id)) out.add(id);
    }
    return [...out];
}

const PARTNERSHIP_CONFLICT_FIELDS: readonly PartnershipConflictField[] = ['status', 'startDate', 'startPlace', 'endDate'];

/**
 * Unions both trees know (both partners merge into existing persons who
 * already share a partnership) whose status, start date, start place or end
 * date differ. Only fields filled on BOTH sides conflict; a value present on
 * one side only is filled in by mergePartnershipData. Recomputed from the
 * current decisions every time: confirming or rejecting a person changes which
 * unions coincide. The resolution comes from state.partnershipResolutions,
 * defaulting to keep_existing.
 */
export function detectPartnershipConflicts(state: MergeState): PartnershipConflict[] {
    const conflicts: PartnershipConflict[] = [];
    const target = new Map<PersonId, PersonId | undefined>();
    const targetOf = (id: PersonId): PersonId | undefined => {
        if (!target.has(id)) target.set(id, existingTargetOf(state, id));
        return target.get(id);
    };
    for (const [incomingPshipId, incoming] of Object.entries(state.incomingData.partnerships)) {
        const p1 = targetOf(incoming.person1Id);
        const p2 = targetOf(incoming.person2Id);
        if (!p1 || !p2 || p1 === p2) continue;
        if (!state.existingData.persons[p1] || !state.existingData.persons[p2]) continue;
        const existing = findExistingPartnership(state.existingData, p1, p2);
        if (!existing) continue;
        const answers = state.partnershipResolutions?.get(incomingPshipId as PartnershipId);
        for (const field of PARTNERSHIP_CONFLICT_FIELDS) {
            const a = existing[field];
            const b = incoming[field];
            if (!a || !b || a === b) continue;
            conflicts.push({
                incomingPartnershipId: incomingPshipId as PartnershipId,
                existingPartnershipId: existing.id,
                field,
                existingValue: a,
                incomingValue: b,
                resolution: answers?.[field] ?? 'keep_existing',
            });
        }
    }
    return conflicts;
}

/** Record the user's answer for one partnership conflict field. */
export function updatePartnershipConflictResolution(
    state: MergeState,
    incomingPartnershipId: PartnershipId,
    field: PartnershipConflictField,
    resolution: 'keep_existing' | 'use_incoming'
): void {
    const map = (state.partnershipResolutions ??= new Map());
    const entry = map.get(incomingPartnershipId) ?? {};
    entry[field] = resolution;
    map.set(incomingPartnershipId, entry);
}

export function buildIdMapping(state: MergeState): IdMapping {
    const personMapping = new Map<PersonId, PersonId>();
    const partnershipMapping = new Map<PartnershipId, PartnershipId>();

    // Process matches
    for (const match of state.matches) {
        const decision = state.decisions.get(match.incomingId);

        if (isEffectivelyConfirmed(state, match)) {
            // Confirmed (explicitly, or by a strong score): use existing ID
            personMapping.set(match.incomingId, match.existingId);
        } else if (decision?.type === 'manual_match') {
            // Manual match: use target ID
            personMapping.set(match.incomingId, decision.targetId);
        } else {
            // Rejected: generate new ID
            personMapping.set(match.incomingId, generatePersonId());
        }
    }

    // Process unmatched incoming persons
    for (const incomingId of state.unmatchedIncoming) {
        // Check if manually matched
        const decision = state.decisions.get(incomingId);
        if (decision?.type === 'manual_match') {
            personMapping.set(incomingId, decision.targetId);
        } else {
            // Generate new ID
            personMapping.set(incomingId, generatePersonId());
        }
    }

    // The "?" of a family of one named parent the tree already has is the
    // tree's "?" of that family (see standInsOfKnownFamilies).
    for (const [incomingId, existingId] of standInsOfKnownFamilies(state, personMapping)) {
        personMapping.set(incomingId, existingId);
    }

    // Also map placeholders that might be needed
    for (const id of Object.keys(state.incomingData.persons)) {
        const personId = id as PersonId;
        if (!personMapping.has(personId)) {
            personMapping.set(personId, generatePersonId());
        }
    }

    // Map all partnerships to new IDs
    for (const id of Object.keys(state.incomingData.partnerships)) {
        partnershipMapping.set(id as PartnershipId, generatePartnershipId());
    }

    return {
        persons: personMapping,
        partnerships: partnershipMapping
    };
}

/**
 * The "?" a family record of the file stands beside its one named parent (a
 * family of one spouse, a second family of one parent) comes with that
 * family when the named parent is in the merged tree (`named`: an incoming
 * person as the result holds it, its partnerships the result's) and the tree
 * does not hold that family record yet (a tree loaded before such families
 * were kept, spec 066). Never in "update existing only". The one rule for
 * the write and for the plan's count of couples (134 N4).
 */
export function standsInNewFamilyRecord(state: Pick<MergeState, 'existingData' | 'incomingData' | 'updateOnly'>, pid: PersonId, person: Person,
    named: (incomingId: PersonId) => Pick<Person, 'isPlaceholder' | 'partnerships'> | undefined): boolean {
    return !state.updateOnly && person.partnerships.some(uid => {
        const union = state.incomingData.partnerships[uid];
        if (!union?.originalIds?.length) return false;
        const other = named(union.person1Id === pid ? union.person2Id : union.person1Id);
        if (!other || other.isPlaceholder) return false;
        return !other.partnerships.some(eid => {
            const known = state.existingData.partnerships[eid];
            return !!known && sameFileRecord(known, union, state.existingData, state.incomingData);
        });
    });
}

/**
 * The incoming "?" partners (placeholders) of a family of one named parent
 * that the tree already holds, each with the tree's "?" of that family: the
 * same family record of the file (same program, same xref), or — in a tree
 * loaded before the families' ids were kept — the named parent's only family
 * with a "?" and no ids that has the same children: none on both sides, or
 * every child of the incoming family that merges into the tree in it and as
 * many "?" children (a nameless child) beside them as the incoming family
 * has, with at least one child told so. Those "?" children pair in their
 * order too. Mapped onto each other, the family merges instead of coming in
 * again beside the tree's own with a second "?". The named parent counts as
 * it merges under the current decisions; a "?" already paired (matching's
 * family-record stand-ins) is left as it is.
 */
export function standInsOfKnownFamilies(state: Pick<MergeState, 'existingData' | 'incomingData'>, personMapping: ReadonlyMap<PersonId, PersonId>): Map<PersonId, PersonId> {
    const { existingData, incomingData } = state;
    const out = new Map<PersonId, PersonId>();
    const inTree = (incomingId: PersonId): PersonId | undefined => {
        const id = out.get(incomingId) ?? personMapping.get(incomingId);
        return id && existingData.persons[id] ? id : undefined;
    };
    const claimed = new Set<PersonId>();
    for (const id of personMapping.values()) if (existingData.persons[id]?.isPlaceholder) claimed.add(id);
    const freeStandIn = (id: PersonId): boolean => !!existingData.persons[id]?.isPlaceholder && !claimed.has(id);
    const otherOf = (union: Partnership, id: PersonId): PersonId => union.person1Id === id ? union.person2Id : union.person1Id;
    /** The pairs of "?" children when the two families have the same children, else null. */
    const sameChildren = (existingUnion: Partnership, incomingUnion: Partnership): [PersonId, PersonId][] | null => {
        if (incomingUnion.childIds.length === 0) return existingUnion.childIds.length === 0 ? [] : null;
        const mapped = incomingUnion.childIds.map(inTree).filter((id): id is PersonId => !!id);
        if (!mapped.every(id => existingUnion.childIds.includes(id))) return null;
        const incomingStandIns = incomingUnion.childIds.filter(id => !inTree(id) && incomingData.persons[id]?.isPlaceholder);
        const existingStandIns = existingUnion.childIds.filter(id => !mapped.includes(id) && freeStandIn(id));
        if (incomingStandIns.length !== existingStandIns.length || mapped.length + incomingStandIns.length === 0) return null;
        const pairs = incomingStandIns.map((id, i): [PersonId, PersonId] => [id, existingStandIns[i]]);
        return pairs.every(([a, b]) => gendersCompatible(existingData.persons[b].gender, incomingData.persons[a].gender)) ? pairs : null;
    };
    for (const incomingUnion of Object.values(incomingData.partnerships)) {
        for (const [named, other] of [[incomingUnion.person1Id, incomingUnion.person2Id], [incomingUnion.person2Id, incomingUnion.person1Id]]) {
            const standIn = incomingData.persons[other];
            if (!standIn?.isPlaceholder || inTree(other)) continue;
            if (incomingData.persons[named]?.isPlaceholder) continue;
            const namedId = inTree(named);
            if (!namedId) continue;
            const candidates = (existingData.persons[namedId].partnerships ?? [])
                .map(id => existingData.partnerships[id])
                .filter((u): u is Partnership => !!u && freeStandIn(otherOf(u, namedId)));
            const byRecord = candidates.filter(u => sameFileRecord(u, incomingUnion, existingData, incomingData));
            const loadedBefore = byRecord.length > 0 ? [] : candidates
                .filter(u => !u.originalIds?.length)
                .map(u => ({ union: u, children: sameChildren(u, incomingUnion) }))
                .filter((c): c is { union: Partnership; children: [PersonId, PersonId][] } => !!c.children);
            const union = byRecord.length === 1 ? byRecord[0] : loadedBefore.length === 1 ? loadedBefore[0].union : undefined;
            if (!union) continue;
            const existing = existingData.persons[otherOf(union, namedId)];
            if (!gendersCompatible(existing.gender, standIn.gender)) continue;
            const pairs: [PersonId, PersonId][] = [[other, existing.id], ...(byRecord.length ? [] : loadedBefore[0].children)];
            for (const [incomingId, existingId] of pairs) {
                out.set(incomingId, existingId);
                claimed.add(existingId);
            }
        }
    }

    // Further, in a tree loaded before the families' ids were kept (its
    // families of no ids), until nothing changes — each pairing can tell
    // another family who its people are:
    //  - a family both of whose parents merge (a "?" of them paired too): its
    //    "?" children are the tree's "?" children of that couple, in order,
    //    when it has as many free ones (see sameChildren);
    //  - a family of one parent that merges (a "?" too) and a "?": the "?" of
    //    that parent's only family of a free "?" with the same children;
    //  - a family of two "?" (a file's record that names neither parent, or
    //    two nameless records): the tree's only family of two free "?" that
    //    has the same children, at least one of them merging.
    const pairPartners = (existingUnion: Partnership, incomingUnion: Partnership): [PersonId, PersonId][] | null => {
        const fits = (e: PersonId, i: PersonId): boolean => inTree(i) === e
            || (!inTree(i) && !!incomingData.persons[i]?.isPlaceholder && freeStandIn(e)
                && gendersCompatible(existingData.persons[e].gender, incomingData.persons[i].gender));
        const { person1Id: e1, person2Id: e2 } = existingUnion;
        const { person1Id: i1, person2Id: i2 } = incomingUnion;
        if (fits(e1, i1) && fits(e2, i2)) return [[i1, e1], [i2, e2]];
        if (fits(e1, i2) && fits(e2, i1)) return [[i2, e1], [i1, e2]];
        return null;
    };
    const loadedBefore = (u: Partnership | undefined): u is Partnership => !!u && !u.originalIds?.length;
    /**
     * Families nothing tells apart: each pairs the same partners but one "?"
     * of nothing (only this family, no parents, children, name or facts) in
     * a family of no children and nothing said of it. Whichever is taken, the
     * tree is the same.
     */
    const interchangeable = (choices: [PersonId, PersonId][][]): boolean => {
        const signature = (pairs: [PersonId, PersonId][]): string | null => {
            const blank = pairs.filter(([i, e]) => inTree(i) !== e).map(([, e]) => existingData.persons[e]);
            if (blank.length !== 1) return null;
            const p = blank[0];
            const union = existingData.partnerships[p.partnerships[0]];
            const blankPerson = p.partnerships.length === 1 && !p.parentIds.length && !p.childIds.length
                && !(p.firstName ?? '').replace(/[?\s]/g, '') && !(p.lastName ?? '').trim()
                && Object.entries(p).every(([k, v]) => v === undefined || BLANK_STAND_IN_FIELDS.has(k));
            const blankUnion = !!union && !union.childIds.length
                && Object.entries(union).every(([k, v]) => v === undefined || BLANK_UNION_FIELDS.has(k));
            return blankPerson && blankUnion ? `${p.gender}\u0000${union.status}` : null;
        };
        const first = signature(choices[0]);
        return first !== null && choices.every(c => signature(c) === first);
    };
    for (let changed = true; changed;) {
        changed = false;
        for (const incomingUnion of Object.values(incomingData.partnerships)) {
            const p1 = inTree(incomingUnion.person1Id);
            const p2 = inTree(incomingUnion.person2Id);
            const unions = new Set<Partnership>();
            if (p1 || p2) {
                for (const unionId of existingData.persons[(p1 ?? p2)!].partnerships ?? []) {
                    const u = existingData.partnerships[unionId];
                    if (loadedBefore(u)) unions.add(u);
                }
            } else {
                if (!incomingData.persons[incomingUnion.person1Id]?.isPlaceholder || !incomingData.persons[incomingUnion.person2Id]?.isPlaceholder) continue;
                for (const childId of incomingUnion.childIds.map(inTree).filter((id): id is PersonId => !!id)) {
                    for (const parentId of existingData.persons[childId].parentIds) {
                        for (const unionId of existingData.persons[parentId]?.partnerships ?? []) {
                            const u = existingData.partnerships[unionId];
                            if (loadedBefore(u) && u.childIds.includes(childId)) unions.add(u);
                        }
                    }
                }
            }
            const fitting = [...unions]
                .map(u => ({ partners: pairPartners(u, incomingUnion), children: sameChildren(u, incomingUnion) }))
                .filter((c): c is { partners: [PersonId, PersonId][]; children: [PersonId, PersonId][] } => !!c.partners && !!c.children);
            if (fitting.length === 0 || (fitting.length > 1 && !interchangeable(fitting.map(c => c.partners)))) continue;
            const pairs = [...fitting[0].partners, ...fitting[0].children].filter(([i]) => !inTree(i));
            if (pairs.length === 0) continue;
            for (const [incomingId, existingId] of pairs) {
                out.set(incomingId, existingId);
                claimed.add(existingId);
            }
            changed = true;
        }
    }
    return out;
}

/** What a "?" of nothing has: its sex and its one family. */
const BLANK_STAND_IN_FIELDS = new Set(['id', 'firstName', 'lastName', 'gender', 'isPlaceholder', 'partnerships', 'parentIds', 'childIds']);
/** What a family that says nothing has: its two people and its status. */
const BLANK_UNION_FIELDS = new Set(['id', 'person1Id', 'person2Id', 'childIds', 'status']);

// ==================== MERGE EXECUTION ====================

/**
 * Execute the merge operation
 */
export async function executeMerge(givenState: MergeState): Promise<MergeResult> {
    try {
        // A source of the import under an id the tree uses for another source
        // comes as a source of its own (spec 134 K0.3): the tree's is never replaced.
        const { state, renamedSources } = withOwnSourceIds(givenState);

        // Create backup
        const backupKey = await createMergeBackup(state.existingData);

        // Build ID mapping
        const mapping = buildIdMapping(state);

        // Clone existing data
        const mergedData = deepCloneStromData(state.existingData);

        // Union the source catalogs (ids are unique per tree). Incoming persons'
        // sourceIds keep resolving because their catalog entries come along.
        // A source the tree already holds under another id (every GEDCOM
        // import mints fresh ids, so re-merging the same file would otherwise
        // double the catalog) is not added again: its citations are pointed at
        // the kept entry once the merge is done (remapSourceReferences).
        // The incoming tree's GEDCOM imports join the tree's own (an import
        // both share keeps one record); its marks are renamed to the ids here.
        const importMap = addImportRecords(mergedData, state.incomingData.imports);
        const sourceRemap = mergeSourceCatalogs(mergedData, state.incomingData.sources, state.incomingData.imports);
        for (const [id, incomingSrc] of Object.entries(state.incomingData.sources ?? {})) {
            const kept = sourceRemap.get(id);
            if (kept) {
                // Deduplicated: the kept entry takes the other program's own tags of both.
                const into = mergedData.sources?.[kept];
                for (const entry of incomingSrc.gedcomExtra ?? []) {
                    if (into) addGedcomExtra(into, { ...entry, from: importMap.get(entry.from) ?? entry.from });
                }
                // ... and the record it was in the other program's file, with its author.
                for (const entry of incomingSrc.originalIds ?? []) {
                    if (into) addOriginalIds(into, { ...entry, from: importMap.get(entry.from) ?? entry.from });
                }
                if (into && !into.gedcomAuthor && incomingSrc.gedcomAuthor) into.gedcomAuthor = incomingSrc.gedcomAuthor;
                if (into && !into.gedcomText && incomingSrc.gedcomText && incomingSrc.transcript) {
                    // A tree loaded before a link's address was kept has the link's text alone: unedited, it takes the address.
                    const before = incomingSrc.gedcomText.replace(/<[^>]*>/g, '').trim();
                    if (into.transcript === before) into.transcript = incomingSrc.transcript;
                    if (into.transcript === incomingSrc.transcript) into.gedcomText = incomingSrc.gedcomText;
                }
                continue;
            }
            // The tree's own source (the same one under the same id) keeps its marks.
            if (state.existingData.sources?.[id]) continue;
            const src = mergedData.sources?.[id];
            if (src?.importId) src.importId = importMap.get(src.importId) ?? src.importId;
            if (src) remapSourceImports(src, importMap);
        }

        // Tree-level registries come along too — the user curated them.
        // Coordinates: union, the existing tree wins where both know a place.
        if (state.incomingData.places && Object.keys(state.incomingData.places).length > 0) {
            mergedData.places = { ...structuredClone(state.incomingData.places), ...(mergedData.places ?? {}) };
        }
        // The research's place records: union, the existing tree wins.
        if (state.incomingData.placeRefs && Object.keys(state.incomingData.placeRefs).length > 0) {
            const merged = mergePlaceRecords(mergedData, state.incomingData);
            if (merged.placeRecords) mergedData.placeRecords = structuredClone(merged.placeRecords);
            if (merged.placeRefs) mergedData.placeRefs = merged.placeRefs;
        }
        // Other names of places: union.
        if (state.incomingData.placeAliases) {
            const aliases = mergePlaceAliases(mergedData, state.incomingData);
            if (aliases) mergedData.placeAliases = structuredClone(aliases);
        }
        // Surname groups: addSurnameGroup merges overlapping groups transitively,
        // so both trees' equivalences end up in one consistent registry.
        for (const group of state.incomingData.surnameVariants ?? []) {
            const next = addSurnameGroup(mergedData, group);
            if (next.length > 0) mergedData.surnameVariants = next;
        }

        // What was said about houses: the incoming tree's joins and splits
        // come along where ours says nothing against them; ours keeps names.
        // A reply's protected houses keep the tree's details (spec 179 K5.2).
        const incomingHouses = state.heldHouses?.length
            ? incomingHousesWithoutHeld(state.incomingData.houses, state.heldHouses.map(h => ({ ...h, kind: 'house' as const })))
            : state.incomingData.houses;
        if (incomingHouses && Object.keys(incomingHouses).length > 0) {
            const houses = mergeIncomingHouses(mergedData.houses, incomingHouses);
            if (houses) mergedData.houses = houses;
        }

        // Clear focus settings - new tree should start fresh
        delete mergedData.lastFocusPersonId;
        delete mergedData.lastFocusDepthUp;
        delete mergedData.lastFocusDepthDown;
        delete mergedData.defaultPersonId;
        delete mergedData.defaultView;

        // Shared events (spec 085 §7): an incoming share the tree already holds
        // takes the tree's id, so its copies join it instead of doubling; one
        // whose id the tree uses for another event gets a new id.
        const sharePlan = planIncomingShares(state, mapping);
        const shared = (person: Person): Person => withRenamedShares(person, sharePlan.rename);

        let mergedCount = 0;
        let addedCount = 0;
        // Incoming persons the user chose to skip (Primitive 2). Counted for the
        // completion summary; these are never merged nor added by construction.
        let skippedCount = 0;
        for (const decision of state.decisions.values()) {
            if (decision.type === 'skip') skippedCount++;
        }

        // When this merge brings people into the tree (spec 084 §8).
        const mergedAt = new Date().toISOString();
        /** A merged person of the tree takes the import's details (see MergeState.joinedDetails). */
        const takeDetails = state.joinedDetails !== 'none';
        const detailOptions = { notesOnlyWhenEmpty: state.joinedDetails === 'empty' };
        // A protected file's living (spec 151 §13): their names and dates in the file are not theirs.
        const protectedIncoming = new Set<PersonId>(state.protectedIncoming ?? []);
        const joinDetails = (existingPerson: Person, incoming: Person, conflicts: FieldConflict[]): void => {
            if (!takeDetails || protectedIncoming.has(incoming.id)) return;
            const asked = state.joinedDetails === 'empty' ? conflicts.map(c => ({ ...c, resolution: 'keep_existing' as const })) : conflicts;
            mergePersonData(existingPerson, shared(incoming), asked, mapping.persons, state.incomingData.persons, detailOptions);
        };
        /** Incoming persons whose data came into the tree (merged or added): their files come along. */
        const carriedPersons = new Set<PersonId>();
        // Process confirmed matches - merge person data
        for (const match of state.matches) {
            const decision = state.decisions.get(match.incomingId);

            if (isEffectivelyConfirmed(state, match)) {
                const existingPerson = mergedData.persons[match.existingId];
                if (existingPerson) {
                    // Merge data according to conflict resolutions
                    joinDetails(existingPerson, match.incomingPerson, match.conflicts);
                    carriedPersons.add(match.incomingId);
                    carryMergedImports(existingPerson, state.existingData.persons[match.existingId], match.incomingPerson, importMap);
                    if (takeDetails) keepEarlierAddedAt(existingPerson, match.incomingPerson);
                    mergedCount++;
                }
            } else if (decision?.type === 'manual_match') {
                const existingPerson = mergedData.persons[decision.targetId];
                if (existingPerson) {
                    joinDetails(existingPerson, match.incomingPerson, match.conflicts);
                    carriedPersons.add(match.incomingId);
                    carryMergedImports(existingPerson, state.existingData.persons[decision.targetId], match.incomingPerson, importMap);
                    if (takeDetails) keepEarlierAddedAt(existingPerson, match.incomingPerson);
                    mergedCount++;
                }
            }
            // Rejected matches are added as new persons below
        }
        // A person merged by hand without an offered match (buildIdMapping
        // already sends its links to the chosen person): its data and files
        // come along like a match's. Without a conflict asked about, only
        // what the tree lacks is filled in.
        for (const incomingId of state.unmatchedIncoming) {
            const decision = state.decisions.get(incomingId);
            if (decision?.type !== 'manual_match') continue;
            const existingPerson = mergedData.persons[decision.targetId];
            const incoming = state.incomingData.persons[incomingId];
            if (!existingPerson || !incoming) continue;
            joinDetails(existingPerson, incoming, state.conflictResolutions.get(incomingId) ?? []);
            carriedPersons.add(incomingId);
            carryMergedImports(existingPerson, state.existingData.persons[decision.targetId], incoming, importMap);
            if (takeDetails) keepEarlierAddedAt(existingPerson, incoming);
            mergedCount++;
        }
        // A "?" of a family the tree already has (standInsOfKnownFamilies) is
        // the tree's "?": it takes what the file says of it (its ids).
        const matchedIncoming = new Set(state.matches.map(m => m.incomingId));
        for (const [incomingId, incoming] of Object.entries(state.incomingData.persons) as [PersonId, Person][]) {
            if (!incoming.isPlaceholder || matchedIncoming.has(incomingId)) continue;
            const existingId = mapping.persons.get(incomingId)!;
            const existingPerson = mergedData.persons[existingId];
            if (!existingPerson?.isPlaceholder) continue;
            joinDetails(existingPerson, incoming, []);
            carriedPersons.add(incomingId);
            carryMergedImports(existingPerson, state.existingData.persons[existingId], incoming, importMap);
        }

        // Which incoming persons get added as NEW persons (incomingAddedAsNew):
        //  - updateOnly (Primitive 1): the whole-import toggle. When on, nothing
        //    is added — only matched persons are enriched. The placeholder block
        //    and the partnership loop below key off `toAdd`/added persons, so an
        //    empty toAdd also keeps their referenced placeholders and member-
        //    incomplete partnerships out at the source (not left for
        //    enforceRelationshipSymmetry to sweep up).
        //  - per-match skip (Primitive 2): "don't bring this person at all".
        //    A skipped incoming person is neither merged nor added, regardless of
        //    updateOnly. A rejected match, and an undecided one below the
        //    auto-confirm score, is imported as a NEW separate person.
        const toAdd: PersonId[] = incomingAddedAsNew(state);

        for (const incomingId of toAdd) {
            const incoming = state.incomingData.persons[incomingId] && shared(state.incomingData.persons[incomingId]);
            if (!incoming) continue;

            const newId = mapping.persons.get(incomingId)!;
            carriedPersons.add(incomingId);

            // Create new person with remapped IDs
            const newPerson: Person = {
                ...incoming,
                id: newId,
                partnerships: incoming.partnerships
                    .map(pid => mapping.partnerships.get(pid))
                    .filter((pid): pid is PartnershipId => pid !== undefined),
                parentIds: incoming.parentIds
                    .map(pid => mapping.persons.get(pid))
                    .filter((pid): pid is PersonId => pid !== undefined),
                childIds: incoming.childIds
                    .map(cid => mapping.persons.get(cid))
                    .filter((cid): cid is PersonId => cid !== undefined)
            };
            // parentRelTypes is keyed by parent id — remap the keys too
            // (the plain spread above would carry the incoming tree's ids)
            const remappedRel = incoming.parentRelTypes
                ? remapParentRelTypes(incoming.parentRelTypes, mapping.persons)
                : undefined;
            if (remappedRel) newPerson.parentRelTypes = remappedRel;
            else delete newPerson.parentRelTypes;

            // Events came from the incoming tree: clone them (the spread above
            // shares the array) and remap their participants like parentRelTypes.
            if (newPerson.events) {
                newPerson.events = structuredClone(newPerson.events);
                remapEventParticipants(newPerson.events, mapping.persons, state.incomingData.persons);
            }
            adoptIncomingMarks(newPerson, mapping.persons, importMap);
            // A person new to this tree comes into it now (spec 084 §8).
            if (!newPerson.isPlaceholder) newPerson.addedAt = mergedAt;
            else delete newPerson.addedAt;

            mergedData.persons[newId] = newPerson;
            addedCount++;
        }

        // An incoming person as the merged tree holds it so far (standsInNewFamilyRecord).
        const inResult = (id: PersonId): Person | undefined => {
            const to = mapping.persons.get(id);
            return to ? mergedData.persons[to] : undefined;
        };

        // Also add placeholders that are referenced
        for (const [incomingId, person] of Object.entries(state.incomingData.persons)) {
            const pid = incomingId as PersonId;
            if (person.isPlaceholder && !mergedData.persons[mapping.persons.get(pid)!]) {
                const newId = mapping.persons.get(pid)!;

                // Check if this placeholder is referenced by any person we're adding
                const isReferenced = toAdd.some(addedId => {
                    const addedPerson = state.incomingData.persons[addedId];
                    return addedPerson?.parentIds.includes(pid);
                }) || standsInNewFamilyRecord(state, pid, person, inResult);

                if (isReferenced) {
                    const newPerson: Person = {
                        ...shared(person),
                        id: newId,
                        partnerships: person.partnerships
                            .map(pship => mapping.partnerships.get(pship))
                            .filter((pship): pship is PartnershipId => pship !== undefined),
                        parentIds: person.parentIds
                            .map(parentId => mapping.persons.get(parentId))
                            .filter((parentId): parentId is PersonId => parentId !== undefined),
                        childIds: person.childIds
                            .map(childId => mapping.persons.get(childId))
                            .filter((childId): childId is PersonId => childId !== undefined)
                    };
                    const remappedPhRel = person.parentRelTypes
                        ? remapParentRelTypes(person.parentRelTypes, mapping.persons)
                        : undefined;
                    if (remappedPhRel) newPerson.parentRelTypes = remappedPhRel;
                    else delete newPerson.parentRelTypes;
                    if (newPerson.events) {
                        newPerson.events = structuredClone(newPerson.events);
                        remapEventParticipants(newPerson.events, mapping.persons, state.incomingData.persons);
                    }
                    adoptIncomingMarks(newPerson, mapping.persons, importMap);
                    mergedData.persons[newId] = newPerson;
                    carriedPersons.add(pid);
                }
            }
        }

        // Partnership conflicts the user resolved towards the incoming value,
        // per incoming union: applied only onto the existing union they were
        // detected against.
        const partnershipWins = new Map<PartnershipId, { existingId: PartnershipId; fields: PartnershipConflictField[] }>();
        for (const c of detectPartnershipConflicts(state)) {
            if (c.resolution !== 'use_incoming') continue;
            const entry = partnershipWins.get(c.incomingPartnershipId)
                ?? { existingId: c.existingPartnershipId, fields: [] };
            entry.fields.push(c.field);
            partnershipWins.set(c.incomingPartnershipId, entry);
        }

        // Where each incoming union ended up: the tree's own, or its new copy.
        const unionTarget = new Map<PartnershipId, PartnershipId>();

        // Process partnerships
        for (const [incomingPshipId, partnership] of Object.entries(state.incomingData.partnerships)) {
            const pshipId = incomingPshipId as PartnershipId;

            const person1Id = mapping.persons.get(partnership.person1Id);
            const person2Id = mapping.persons.get(partnership.person2Id);

            if (!person1Id || !person2Id) continue;
            if (!mergedData.persons[person1Id] || !mergedData.persons[person2Id]) continue;
            // A couple a conflict of relations kept the tree's version without (spec 134 K5.5).
            if (state.relations?.leftUnions?.includes(pshipId)) continue;

            // Check if partnership already exists between these persons
            const existingPartnership = findExistingPartnership(mergedData, person1Id, person2Id);

            if (existingPartnership) {
                unionTarget.set(pshipId, existingPartnership.id);
                keepSaidCouple(existingPartnership, partnership);
                // Merge partnership data (none of it when the tree's details stay
                // as they are, the couple's children from the import all the same)
                if (takeDetails) mergePartnershipData(existingPartnership, partnership, mapping.persons, state.incomingData.persons, id => !!mergedData.persons[id]);
                else joinUnionChildren(existingPartnership, partnership, mapping.persons);
                const wins = takeDetails ? partnershipWins.get(pshipId) : undefined;
                if (wins && wins.existingId === existingPartnership.id) {
                    for (const field of wins.fields) {
                        if (field === 'status') existingPartnership.status = partnership.status;
                        else if (partnership[field]) existingPartnership[field] = partnership[field];
                    }
                }
                carryMergedImports(existingPartnership, state.existingData.partnerships[existingPartnership.id], partnership, importMap);
                if (takeDetails) takeUnrecordedMarriage(existingPartnership, state.existingData.partnerships[existingPartnership.id], partnership,
                    state.existingData.imports, state.incomingData.imports);
            } else {
                // Create new partnership with remapped IDs. Cloned wholesale so
                // nothing (witnesses, story, citations) stays shared with the
                // incoming tree; witnesses' person ids are the incoming tree's.
                const newPshipId = mapping.partnerships.get(pshipId)!;
                const cloned = structuredClone(partnership);
                const newPartnership: Partnership = {
                    ...cloned,
                    id: newPshipId,
                    person1Id,
                    person2Id,
                    childIds: partnership.childIds
                        .map(cid => mapping.persons.get(cid))
                        .filter((cid): cid is PersonId => cid !== undefined)
                };
                if (newPartnership.participants) {
                    remapParticipants(newPartnership.participants, mapping.persons, state.incomingData.persons);
                }
                // Ages at the wedding are keyed by the incoming tree's person ids.
                if (newPartnership.ages) {
                    newPartnership.ages = Object.fromEntries(Object.entries(newPartnership.ages)
                        .map(([pid, age]) => [mapping.persons.get(pid as PersonId) ?? pid, age]));
                }
                // The couple's events: their people and ages too.
                for (const ev of newPartnership.events ?? []) {
                    remapCoupleEvent(ev, mapping.persons, state.incomingData.persons);
                }
                remapHolderImports(newPartnership, importMap);

                mergedData.partnerships[newPshipId] = newPartnership;
                unionTarget.set(pshipId, newPshipId);

                // Update persons' partnerships arrays
                const p1 = mergedData.persons[person1Id];
                const p2 = mergedData.persons[person2Id];
                if (p1 && !p1.partnerships.includes(newPshipId)) {
                    p1.partnerships.push(newPshipId);
                }
                if (p2 && !p2.partnerships.includes(newPshipId)) {
                    p2.partnerships.push(newPshipId);
                }
            }
        }

        // A person new to the tree lists only the couples that came along: a
        // couple whose other partner was skipped or left out is not there, and
        // its id would point at nothing (spec 134 K0.2). The tree's own
        // persons are not touched.
        for (const person of Object.values(mergedData.persons)) {
            if (state.existingData.persons[person.id]) continue;
            person.partnerships = person.partnerships.filter(id => !!mergedData.partnerships[id]);
        }

        // The incoming tree's files at the persons, couples and sources that came along (data v24).
        carryIncomingMedia(mergedData, state.incomingData, mapping.persons, carriedPersons, unionTarget, sourceRemap);
        // The original of each portrait that came from the incoming tree (spec 107).
        carryPortraitSources(mergedData, state, mapping.persons, unionTarget);
        carryAlsoChildOf(mergedData, state, mapping, unionTarget);
        // Own godparent / witness events of the incoming tree point at the merged couples and events.
        resolveIncomingRoleAt(mergedData, state.incomingData, unionTarget);

        // What of the tree the import's version replaces (spec 134 K5.5),
        // before the import's links find their place.
        if (state.relations) dropTreeRelations(mergedData, state.relations);

        // Update parent-child relationships for merged persons
        updateRelationships(mergedData, state, mapping);
        // A merged child's link to a parent that came along, when the union
        // it came through stayed out (the other parent skipped or left).
        carryLoneParentLinks(mergedData, state, mapping.persons);
        // The import's parent links a conflict of relations kept out (K5.5).
        for (const key of state.relations?.leftLinks ?? []) {
            const [c, p] = key.split('<') as [PersonId, PersonId];
            const child = mergedData.persons[mapping.persons.get(c) ?? ('' as PersonId)];
            const parentId = mapping.persons.get(p);
            if (!child || !parentId || state.existingData.persons[child.id]?.parentIds.includes(parentId)) continue;
            child.parentIds = child.parentIds.filter(id => id !== parentId);
            const parent = mergedData.persons[parentId];
            if (parent) parent.childIds = parent.childIds.filter(id => id !== child.id);
        }

        // Unknown parents the import knows: the real ones take the place of the "?" (spec 204 §7).
        writeStandInFills(mergedData, (state.relations?.fillStandIns ?? []).flatMap(f => {
            const by = mapping.persons.get(f.by);
            return by ? [{ standIn: f.standIn, by, children: f.children }] : [];
        }));

        // Guarantee childIds/parentIds are symmetric and partnership children
        // agree with parentIds — no dangling or one-sided links survive.
        enforceRelationshipSymmetry(mergedData);

        // No participant may point outside the merged tree: whoever did not
        // come along stays by name (snapshotted during remap), never as a
        // dangling id. Wedding witnesses included.
        for (const person of Object.values(mergedData.persons)) {
            for (const ev of person.events ?? []) {
                for (const part of ev.participants ?? []) {
                    if (part.personId && !mergedData.persons[part.personId]) delete part.personId;
                }
            }
        }
        for (const partnership of Object.values(mergedData.partnerships)) {
            for (const part of partnershipParticipants(partnership)) {
                if (part.personId && !mergedData.persons[part.personId]) delete part.personId;
            }
        }

        // The incoming tree's decisions on its data quality come along too:
        // rejected spelling suggestions whole, its "not an error" marks with
        // their people as they are in the merged tree (a mark naming someone
        // left behind is dropped); the existing tree's own marks stay.
        mergeTreeDecisions(mergedData, state.incomingData, mapping.persons);

        // Parent links the incoming file gave a person already in the tree:
        // from that import when the link is new here.
        carryMergedParentLinks(mergedData, state, mapping.persons, importMap);
        // Marks of links or facts the merge did not keep go.
        pruneImportOrigin(mergedData);

        // Citations of a source that was already in the tree now name the kept entry.
        remapSourceReferences(mergedData, sourceRemap, state.incomingData.sources);
        unlinkOrphanExcerpts(mergedData, [state.existingData, state.incomingData]);

        // A person holding two alike copies of one shared event keeps one; a
        // share left with one copy is an ordinary event.
        for (const person of Object.values(mergedData.persons)) joinSameShareCopies(person);
        tidyShares(mergedData);

        // Validate result
        const validationErrors = validateMergedData(mergedData);
        if (validationErrors.length > 0) {
            console.warn('Merge validation warnings:', validationErrors);
        }

        // The check before saving (spec 134 K0.2): nothing of either tree is
        // lost and no reference points at nothing. When it fails nothing is
        // saved and the problems say why.
        // Sources by the ids the merge used and, for a renamed one, by its id in the given import.
        const sourceTrace = new Map(sourceRemap);
        for (const [was, now] of renamedSources) sourceTrace.set(was, sourceRemap.get(now) ?? now);
        const trace: MergeTrace = { persons: mapping.persons, partnerships: unionTarget, sources: sourceTrace };
        const check = checkMergeResult(state, { mergedData, trace });
        if (!check.ok) {
            console.warn('Merge check failed:', check.problems);
            return {
                success: false,
                mergedData: state.existingData,
                stats: { merged: 0, added: 0, skipped: 0, partnerships: 0 },
                errors: check.problems.map(p => `${p.kind}: ${p.count}`),
                check,
            };
        }

        return {
            success: true,
            mergedData,
            trace,
            check,
            stats: {
                merged: mergedCount,
                added: addedCount,
                skipped: skippedCount,
                partnerships: Object.keys(mergedData.partnerships).length,
                sharedJoined: sharePlan.joined,
            },
            backupKey,
            importMap,
        };

    } catch (error) {
        console.error('Merge execution failed:', error);
        return {
            success: false,
            mergedData: givenState.existingData,
            stats: { merged: 0, added: 0, skipped: 0, partnerships: 0 },
            errors: [String(error)]
        };
    }
}

// ==================== HELPER FUNCTIONS ====================

/**
 * An incoming person added as new: its import marks become its own copies
 * (the spread shares them), parent links keyed by the merged ids, import ids
 * renamed to the merged tree's.
 */
function adoptIncomingMarks(person: Person, personIds: Map<PersonId, PersonId>, importMap: Map<string, string>): void {
    if (person.importedValues) person.importedValues = structuredClone(person.importedValues);
    if (person.researchOrigins) person.researchOrigins = structuredClone(person.researchOrigins);
    if (person.confirmed) person.confirmed = structuredClone(person.confirmed);
    if (person.researchVerify) person.researchVerify = structuredClone(person.researchVerify);
    if (person.originalIds) person.originalIds = structuredClone(person.originalIds);
    if (person.importedParents) {
        const out: Record<string, string> = {};
        for (const [pid, from] of Object.entries(person.importedParents)) {
            const mapped = personIds.get(pid as PersonId);
            if (mapped) out[mapped] = from;
        }
        person.importedParents = out;
    }
    remapHolderImports(person, importMap);
}

/**
 * A matched person's parent links the incoming file gave: a link the tree did
 * not have before the merge is from that file's import; one it had keeps its
 * own (a person's link never becomes an import's).
 */
function carryMergedParentLinks(
    merged: StromData,
    state: MergeState,
    personIds: Map<PersonId, PersonId>,
    importMap: Map<string, string>,
): void {
    for (const [incomingId, incoming] of Object.entries(state.incomingData.persons)) {
        if (!incoming.importedParents) continue;
        const childId = personIds.get(incomingId as PersonId);
        const before = childId ? state.existingData.persons[childId] : undefined;
        const child = childId ? merged.persons[childId] : undefined;
        if (!child || !before) continue;
        for (const [parent, from] of Object.entries(incoming.importedParents)) {
            const parentId = personIds.get(parent as PersonId);
            if (!parentId || !child.parentIds.includes(parentId) || before.parentIds.includes(parentId)) continue;
            (child.importedParents ??= {})[parentId] = importMap.get(from) ?? from;
        }
    }
}

/**
 * Remap event participants to the merged tree's ids, and snapshot the written
 * name while the incoming tree can still be asked for it. Whoever ends up
 * without a live person in the merged tree keeps the name instead of a
 * dangling id, which every consumer (UI, export, analysis) silently skips.
 */
function remapEventParticipants(
    events: LifeEvent[] | undefined,
    idMap: Map<PersonId, PersonId>,
    incomingPersons: Record<PersonId, Person>,
): void {
    for (const ev of events ?? []) {
        if (ev.participants) remapParticipants(ev.participants, idMap, incomingPersons);
        // An own record of a part at another's event (spec 085 §6) follows that person,
        // or loses the link (the couple's link is checked when the tree is read).
        if (ev.roleAt) {
            // Whose event it pointed at in the incoming tree: the couple and the event itself are
            // resolved once the couples are merged (resolveIncomingRoleAt).
            incomingRoleAt.set(ev.roleAt, {
                personId: ev.roleAt.personId, partnershipId: ev.roleAt.partnershipId, eventId: ev.roleAt.eventId,
            });
            if (ev.roleAt.personId) {
                const mapped = idMap.get(ev.roleAt.personId);
                if (mapped) ev.roleAt.personId = mapped;
                else delete ev.roleAt.personId;
            }
        }
    }
}

/** An incoming event's roleAt as the incoming tree wrote it (filled by remapEventParticipants). */
const incomingRoleAt = new WeakMap<EventRoleAt, { personId?: PersonId; partnershipId?: PartnershipId; eventId?: string }>();

/**
 * The couple and the event an incoming own godparent / witness event points
 * at (spec 085 §6), as they are in the merged tree: the couple where the
 * incoming one ended up, the event the incoming one became there (the same
 * id of the same type, else the event saying the same; a couple event by
 * what it says first, its id may have been renamed). What cannot be found
 * is left out, never left pointing at the incoming tree's ids.
 */
function resolveIncomingRoleAt(
    merged: StromData,
    incoming: StromData,
    unionTarget: ReadonlyMap<PartnershipId, PartnershipId>,
): void {
    for (const person of Object.values(merged.persons)) {
        for (const ev of person.events ?? []) {
            const at = ev.roleAt;
            const from = at ? incomingRoleAt.get(at) : undefined;
            if (!at || !from) continue;
            incomingRoleAt.delete(at);
            if (from.partnershipId) {
                const target = unionTarget.get(from.partnershipId);
                if (target && merged.partnerships[target]) at.partnershipId = target;
                else delete at.partnershipId;
            }
            if (!from.eventId) continue;
            let eventId: string | undefined;
            if (from.eventId === MARRIAGE_EVENT_ID) {
                if (at.partnershipId) eventId = MARRIAGE_EVENT_ID;
            } else if (from.personId && at.personId) {
                const before = incoming.persons[from.personId]?.events?.find(e => e.id === from.eventId);
                const list = merged.persons[at.personId]?.events ?? [];
                const found = before && (list.find(e => e.id === before.id && e.type === before.type)
                    ?? list.find(e => eventKey(e) === eventKey(before)));
                eventId = found?.id;
            } else if (from.partnershipId && at.partnershipId) {
                const before = incoming.partnerships[from.partnershipId]?.events?.find(e => e.id === from.eventId);
                const list = merged.partnerships[at.partnershipId]?.events ?? [];
                const found = before && (list.find(e => coupleEventKey(e) === coupleEventKey(before))
                    ?? list.find(e => e.id === before.id && e.type === before.type));
                eventId = found?.id;
            }
            if (eventId) at.eventId = eventId;
            else delete at.eventId;
        }
    }
}

/**
 * One witness written once as a person and once by name only: an earlier
 * merge left the person out and kept the name, or this one does. Never two
 * linked people, one the user said the name is not, nor two different notes.
 */
function sameByName(kept: EventParticipant, incoming: EventParticipant): boolean {
    if (kept.role !== incoming.role || !!kept.personId === !!incoming.personId) return false;
    if (!contentKey(kept.name) || contentKey(kept.name) !== contentKey(incoming.name)) return false;
    if (incoming.personId && kept.linkRejected?.includes(incoming.personId)) return false;
    return !kept.note || !incoming.note || contentKey(kept.note) === contentKey(incoming.note);
}

/** Same as remapEventParticipants, for one list (event or wedding witnesses). */
function remapParticipants(
    participants: EventParticipant[],
    idMap: Map<PersonId, PersonId>,
    incomingPersons: Record<PersonId, Person>,
): void {
    for (const part of participants) {
        if (!part.personId) continue;
        const source = incomingPersons[part.personId];
        const written = `${source?.firstName ?? ''} ${source?.lastName ?? ''}`.trim();
        if (!part.name && written && written !== '?') part.name = written;
        const mapped = idMap.get(part.personId);
        if (mapped) part.personId = mapped;
        else delete part.personId;
    }
    // "Not this person" follows the persons rejected (spec 085 §6).
    for (const part of participants) {
        if (!part.linkRejected) continue;
        const kept = [...new Set(part.linkRejected.flatMap(pid => idMap.get(pid) ?? []))];
        if (kept.length > 0) part.linkRejected = kept;
        else delete part.linkRejected;
    }
}

// ==================== SHARED EVENTS ====================

/** What the tree merge does with the incoming shares: their ids in the merged tree, and how many joined one there. */
interface IncomingSharePlan {
    rename: Map<string, string>;
    joined: number;
}

/**
 * Each incoming share (spec 085 §7): its copies at persons merged into the
 * tree's are paired with the tree's events (the same id, else the same
 * record — kind, date, place, label, note — in the same share, else the same
 * record). Paired with the tree's copies of a share, it takes that share's id
 * (the most copies decide); paired only with events of no share, it keeps its
 * id (a new one when the tree uses it); both count as joined. A share paired
 * with nothing whose id the tree uses for another event gets a new id.
 */
function planIncomingShares(state: MergeState, mapping: IdMapping): IncomingSharePlan {
    const rename = new Map<string, string>();
    let joined = 0;
    const existingIds = treeShareIds(state.existingData);
    const taken = new Set([...existingIds, ...treeShareIds(state.incomingData)]);
    const fresh = shareIdMaker(taken);
    for (const [shareId, copies] of allShareCopies(state.incomingData)) {
        const votes = new Map<string, number>();
        let pairedPlain = false;
        for (const { personId, event } of copies) {
            const targetId = existingTargetOf(state, personId) ?? mapping.persons.get(personId);
            const target = targetId ? state.existingData.persons[targetId] : undefined;
            if (!target) continue;
            const events = target.events ?? [];
            const key = eventKey(event);
            const twin = events.find(e => e.id === event.id && eventKey(e) === key)
                ?? events.find(e => e.shareId === shareId && eventKey(e) === key)
                ?? events.find(e => eventKey(e) === key);
            if (!twin) continue;
            if (twin.shareId) votes.set(twin.shareId, (votes.get(twin.shareId) ?? 0) + 1);
            else pairedPlain = true;
        }
        if (votes.size > 0) {
            const best = [...votes].sort((a, b) => b[1] - a[1] || (a[0] === shareId ? -1 : b[0] === shareId ? 1 : 0))[0][0];
            if (best !== shareId) rename.set(shareId, best);
            joined++;
        } else {
            if (existingIds.has(shareId)) rename.set(shareId, fresh());
            if (pairedPlain) joined++;
        }
    }
    return { rename, joined };
}

/** `person` with its events' share ids renamed (a copy; the person itself when nothing changes). */
function withRenamedShares(person: Person, rename: ReadonlyMap<string, string>): Person {
    if (!person.events?.some(e => e.shareId && rename.has(e.shareId))) return person;
    return {
        ...person,
        events: person.events.map(e => e.shareId && rename.has(e.shareId) ? { ...e, shareId: rename.get(e.shareId)! } : e),
    };
}

/**
 * The tree's record of an event the incoming tree has in a share: one in no
 * share joins it with its role; one in the same share takes the role and the
 * age it lacks. One in another share stays in it.
 */
function adoptShare(kept: LifeEvent, incoming: LifeEvent): void {
    if (!incoming.shareId || eventKey(kept) !== eventKey(incoming)) return;
    if (!kept.shareId) kept.shareId = incoming.shareId;
    if (kept.shareId !== incoming.shareId) return;
    if (!kept.shareRole && incoming.shareRole) kept.shareRole = incoming.shareRole;
    if (!kept.age?.trim() && incoming.age?.trim()) kept.age = incoming.age;
}

// ==================== DUPLICATE CONTENT ====================
//
// Every GEDCOM import mints fresh ids, so merging the same file twice cannot
// recognise its events, sources or documents by id. They are recognised by
// what they say instead.

/** Case-, accent- and whitespace-insensitive form of one free-text field. */
function contentKey(text: string | undefined): string {
    return (text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * What makes two events the same record: kind, date, place, label — and the
 * note, because for occupations and titles the note IS the fact
 * ("blacksmith" vs "innkeeper" with no date are two events, not one).
 *
 * A census is the census an older import read as a custom event: a custom
 * event named only "Census" (a tree not updated to data version 20), and a
 * custom event named by the census's TYPE with the rest of the note (Strom
 * 3.27 named it so, and nothing tells it from another custom event), so the
 * same file loaded again adds no census twice.
 */
function eventKey(ev: LifeEvent): string {
    const typed = censusTypeText(ev);
    const as: Pick<LifeEvent, 'type' | 'customLabel' | 'note'> = typed
        ? { type: 'custom', customLabel: typed.text, note: typed.note }
        : { type: ev.type, customLabel: ev.customLabel, note: ev.note };
    if (isLegacyCensus(as)) { as.type = 'census'; delete as.customLabel; }
    return [as.type, ev.date ?? '', contentKey(ev.place), contentKey(as.customLabel), contentKey(as.note)].join('\u0001');
}

/**
 * The tree's event an incoming one with a value on its line (LifeEvent.gedcomValue)
 * is when the tree was loaded before that value was kept: the same event with
 * the note it has without the value, and no value of its own.
 */
function lineValueTwin(byContent: ReadonlyMap<string, LifeEvent>, event: LifeEvent): LifeEvent | undefined {
    const value = event.gedcomValue;
    if (!value || !event.note || (event.note !== value && !event.note.startsWith(`${value}\n`))) return undefined;
    const rest = event.note.slice(value.length).replace(/^\n/, '');
    const twin = byContent.get(eventKey({ ...event, note: rest || undefined }));
    return twin && !twin.gedcomValue ? twin : undefined;
}

/**
 * The tree's event an incoming one with the e-mails its file wrote under it
 * (LifeEvent.gedcomEmails, data v26: the person's contact, no note line) is
 * when an older app loaded the file: the same event whose note has a line
 * "E-mail: x@y" of each of them besides the incoming note, and no record of
 * the e-mails of its own.
 */
function emailTwin(events: readonly LifeEvent[], event: LifeEvent): LifeEvent | undefined {
    const emails = event.gedcomEmails;
    if (!emails?.length) return undefined;
    const key = eventKey(event);
    return events.find(e => {
        if (e.type !== event.type || e.gedcomEmails?.length || !e.note) return false;
        const rest = noteWithoutEmailLines(e.note, emails);
        return rest !== null && eventKey({ ...e, note: rest }) === key;
    });
}

/**
 * The other families the incoming file recorded a person in as a child
 * (Person.alsoChildOf) follow the person into the merged tree, naming the
 * union each family became there; a link to a family that did not come
 * along is dropped.
 */
function carryAlsoChildOf(
    mergedData: StromData,
    state: MergeState,
    mapping: IdMapping,
    unionTarget: Map<PartnershipId, PartnershipId>,
): void {
    for (const [incomingId, incoming] of Object.entries(state.incomingData.persons) as [PersonId, Person][]) {
        const targetId = mapping.persons.get(incomingId);
        const target = targetId ? mergedData.persons[targetId] : undefined;
        if (!target) continue;
        // An added person spread the incoming links, with the incoming union ids.
        const kept = target.alsoChildOf === incoming.alsoChildOf ? [] : [...(target.alsoChildOf ?? [])];
        for (const link of incoming.alsoChildOf ?? []) {
            const union = unionTarget.get(link.partnershipId);
            if (!union || kept.some(l => l.partnershipId === union)) continue;
            kept.push({ ...link, partnershipId: union });
        }
        if (kept.length) target.alsoChildOf = kept;
        else delete target.alsoChildOf;
    }
}

/**
 * Title + repository + where the entry stands; '' for a source with none of
 * them (never deduplicated). The place is the composed PAGE (the same whether
 * the folio and image are fields or words of the location) and the call
 * number when the source has one (spec 075): an older source's key is as before.
 */
function sourceKey(src: Source): string {
    const parts = [contentKey(src.title), contentKey(src.repository), contentKey(sourcePlaceKey(src)),
        ...(src.callNumber?.trim() ? [contentKey(src.callNumber)] : [])];
    return parts.some(Boolean) ? parts.join('\u0001') : '';
}

/**
 * sourceKey with the citation's own date and kept lines: a file citing one
 * page twice with another DATA > DATE or DATA > TEXT gives two entries, and
 * each is kept by its own twin. Not the QUAY: it is the citation's (spec 077),
 * kept at each citation pointed at the twin (remapSourceReferences), so an
 * entry with another default QUAY is still the same entry, never a second one.
 */
function citationKey(src: Source): string {
    const key = sourceKey(src);
    const said = (src.gedcomExtra ?? []).map(e => citeLines(e.lines)).find(l => l.length) ?? [];
    return key ? [key, src.recordDate ?? '', said.join('\n')].join('\u0001') : '';
}

/** Two attachments are the same document when they carry the same bytes. */
function sameAttachment(a: Attachment, b: Attachment): boolean {
    if (a.id === b.id) return true;
    // Originals only share the page icon as their data: the same document by the original's hash.
    if (a.originalOnly || b.originalOnly) return !!a.originalOnly && !!b.originalOnly && !!a.original?.sha256 && a.original.sha256 === b.original?.sha256;
    // The same file in either form: the tree's pooled reference, the import's data URL.
    return !!a.dataUrl && !!b.dataUrl && sameImageSync(a.dataUrl, b.dataUrl);
}

/**
 * Whether an incoming source under the id of a tree's source is that source:
 * the same research number, the same citation, or the same title, repository
 * and place (not two citations of one file record at another QUAY).
 */
function sameSourceUnderOneId(kept: Source, incoming: Source): boolean {
    if (sameWithImages(kept, incoming)) return true;
    if (kept.refn || incoming.refn) return !!kept.refn && kept.refn === incoming.refn;
    const cite = citationKey(incoming);
    if (cite && cite === citationKey(kept)) return true;
    const key = sourceKey(incoming);
    if (!key || key !== sourceKey(kept)) return false;
    const otherCitation = !!incoming.originalIds?.length && !!kept.originalIds?.length
        && incoming.quality !== undefined && kept.quality !== undefined && incoming.quality !== kept.quality;
    return !otherCitation;
}

/**
 * The merge's view of its input with every incoming source that shares an id
 * with another source of the tree under a new id, its citations, files and
 * stories in the incoming tree following it. The given state is not changed;
 * without such a source it is returned as it is.
 */
function withOwnSourceIds(state: MergeState): { state: MergeState; renamedSources: Map<string, string> } {
    const existing = state.existingData.sources ?? {};
    const renamed = new Map<string, string>();
    for (const [id, src] of Object.entries(state.incomingData.sources ?? {})) {
        const kept = existing[id];
        if (kept && !sameSourceUnderOneId(kept, src)) renamed.set(id, generateSourceId());
    }
    if (renamed.size === 0) return { state, renamedSources: renamed };
    const incomingData = structuredClone(state.incomingData);
    const before = incomingData.sources!;
    const sources: Record<string, Source> = {};
    for (const [id, src] of Object.entries(before)) {
        const to = renamed.get(id) ?? id;
        sources[to] = to === id ? src : { ...src, id: to };
    }
    incomingData.sources = sources;
    remapSourceReferences(incomingData, renamed, before);
    const matches = state.matches.map(m => ({ ...m, incomingPerson: incomingData.persons[m.incomingId] ?? m.incomingPerson }));
    return { state: { ...state, incomingData, matches }, renamedSources: renamed };
}

/**
 * Which sources of the import join a source the tree already has (the
 * import's id → the tree's): the same research number, the same citation (a
 * twin), or the same title, repository and place (not two citations of one
 * file record at another QUAY). Same id = the same source when
 * sameSourceUnderOneId says so (the two trees share an ancestry); another
 * source under the tree's id comes as one of its own (withOwnSourceIds).
 * Only the tree's sources are candidates: two sources of the import stay two,
 * as the import has them (134 S-N3: folding them into each other lost one
 * whenever the bigger tree was the source, not when it was the target).
 * Step 5 says these joins (buildPlan) and the write makes them.
 */
export function sourceJoins(tree: Readonly<Record<string, Source>> | undefined, incoming: Readonly<Record<string, Source>> | undefined): Map<string, string> {
    const joins = new Map<string, string>();
    if (!incoming || Object.keys(incoming).length === 0) return joins;
    const catalog = tree ?? {};
    const byKey = new Map<string, string>();
    const byCitation = new Map<string, string>();
    // An external record id (research "S0042") is the strongest identity:
    // same refn = same entry, even when its title was edited since.
    const byRefn = new Map<string, string>();
    for (const src of Object.values(catalog)) {
        const key = sourceKey(src);
        if (key && !byKey.has(key)) byKey.set(key, src.id);
        const cite = citationKey(src);
        if (cite && !byCitation.has(cite)) byCitation.set(cite, src.id);
        if (src.refn && !byRefn.has(src.refn)) byRefn.set(src.refn, src.id);
    }
    for (const [id, src] of Object.entries(incoming)) {
        const own = catalog[id];
        if (own && sameSourceUnderOneId(own, src)) {
            joins.set(id, id);
            continue;
        }
        const key = sourceKey(src);
        const cite = citationKey(src);
        const twin = cite ? byCitation.get(cite) : undefined;
        const byTitle = key ? byKey.get(key) : undefined;
        // A citation of the same file record with its own date or lines (no twin) at another QUAY
        // than the entry the tree kept of it (both read with the file's ids and a QUAY) is a
        // citation of its own: folding it in lost what it says. An entry kept without a QUAY still
        // takes the incoming one's details. Another QUAY alone is no other entry (a twin, spec 077):
        // the citations pointed at the kept one keep theirs.
        const keptByTitle = byTitle ? catalog[byTitle] : undefined;
        const otherCitation = !twin && !!keptByTitle && !!src.originalIds?.length && !!keptByTitle.originalIds?.length
            && src.quality !== undefined && keptByTitle.quality !== undefined && src.quality !== keptByTitle.quality;
        const kept = (src.refn ? byRefn.get(src.refn) : undefined) ?? twin ?? (otherCitation ? undefined : byTitle);
        if (kept && kept !== id) joins.set(id, kept);
    }
    return joins;
}

/**
 * Add the incoming source catalog to the merged tree (still the tree's own
 * catalog): a source sourceJoins joins with the tree's is NOT added, the
 * returned map sends its id to the kept one; the same source under the same
 * id fills in what the tree's lacks.
 */
function mergeSourceCatalogs(
    mergedData: StromData,
    incoming: Record<string, Source> | undefined,
    incomingImports: readonly ImportRecord[] | undefined,
): Map<string, string> {
    const remap = new Map<string, string>();
    if (!incoming || Object.keys(incoming).length === 0) return remap;
    const catalog = (mergedData.sources ??= {});
    const joins = sourceJoins(catalog, incoming);
    for (const [id, src] of Object.entries(incoming)) {
        const kept = joins.get(id);
        if (kept && kept !== id) {
            remap.set(id, kept);
            takeCitationQuality(catalog[kept], src, mergedData, incomingImports);
            absorbSourceDetails(catalog[kept], src);
            continue;
        }
        if (kept === id) {
            // The same source under the same id (withOwnSourceIds renamed any
            // other): it fills in what the tree's lacks, never replaces it.
            absorbSourceDetails(catalog[id], src);
            continue;
        }
        catalog[id] = structuredClone(src);
    }
    return remap;
}

/**
 * An entry an older build read from a file (no record ids kept) gave every
 * page of one source record the quality of its first citation. The same
 * program's file merged again gives the page's own QUAY back.
 */
function takeCitationQuality(kept: Source, incoming: Source, mergedData: StromData, incomingImports: readonly ImportRecord[] | undefined): void {
    if (incoming.quality === undefined || kept.quality === incoming.quality || kept.originalIds?.length) return;
    const program = (list: readonly ImportRecord[] | undefined, id: string | undefined): string | undefined => {
        const rec = id ? list?.find(r => r.id === id) : undefined;
        return rec ? importProgramName(rec) : undefined;
    };
    const was = program(mergedData.imports, kept.importId);
    if (was !== undefined && was === program(incomingImports, incoming.importId)) kept.quality = incoming.quality;
}

/**
 * A deduplicated incoming source still brings what the kept one lacks: its
 * excerpts (same image = same excerpt), any empty text field and the parts of
 * its note the kept note does not say yet.
 */
/**
 * The same family record of a file of the same program merged again, which
 * wrote no marriage for the couple (no MARR): a tree loaded before that was
 * noted (marriageUnrecorded) takes it, while it says nothing else of the
 * wedding and has the same status — "Back to {prog}" then adds no empty MARR.
 * A tree loaded before files' records kept their ids (no import record, the
 * couple no ids) has no record to compare: there the file's couple of the
 * same two people is that family record.
 */
function takeUnrecordedMarriage(
    merged: Partnership,
    before: Partnership | undefined,
    incoming: Partnership,
    existingImports: readonly ImportRecord[] | undefined,
    incomingImports: readonly ImportRecord[] | undefined,
): void {
    if (!before || before.marriageUnrecorded || !incoming.marriageUnrecorded) return;
    if (merged.status !== incoming.status || before.status !== incoming.status) return;
    if (merged.startDate || merged.startPlace || merged.address || merged.participants?.length || merged.startStatus) return;
    if (!existingImports?.length && !before.originalIds?.length && !before.importId && incoming.originalIds?.length) {
        merged.marriageUnrecorded = true;
        return;
    }
    const program = (list: readonly ImportRecord[] | undefined, id: string): string | undefined => {
        const rec = list?.find(r => r.id === id);
        return rec ? importProgramName(rec) : undefined;
    };
    const sameRecord = (incoming.originalIds ?? []).some(inc => inc.xref && (before.originalIds ?? []).some(ex =>
        ex.xref === inc.xref && program(existingImports, ex.from) !== undefined && program(existingImports, ex.from) === program(incomingImports, inc.from)));
    if (sameRecord) merged.marriageUnrecorded = true;
}

function absorbSourceDetails(kept: Source, incoming: Source): void {
    if (!kept.transcript && incoming.transcript) kept.transcript = incoming.transcript;
    if (!kept.recordDate && incoming.recordDate) kept.recordDate = incoming.recordDate;
    if (!kept.refn && incoming.refn) kept.refn = incoming.refn;
    if (!kept.events?.length && incoming.events?.length) kept.events = [...incoming.events];
    const sourceNote = mergeNoteText(kept.note, incoming.note);
    if (sourceNote !== kept.note) kept.note = sourceNote;
    if (!kept.reading && incoming.reading) {
        kept.reading = incoming.reading;
        if (incoming.readingEntry) kept.readingEntry = incoming.readingEntry;
        if (incoming.readingSha) kept.readingSha = incoming.readingSha;
    }
    // "Transcription verified" belongs to that very wording.
    if (!kept.transcriptVerified && incoming.transcriptVerified && kept.transcript === incoming.transcript) kept.transcriptVerified = true;
    for (const exc of incoming.excerpts ?? []) {
        if (kept.excerpts?.some(e => e.dataUrl === exc.dataUrl || (!!e.dataUrl && !!exc.dataUrl && sameImageSync(e.dataUrl, exc.dataUrl)))) continue;
        (kept.excerpts ??= []).push(structuredClone(exc));
    }
}

/**
 * The original a portrait was cut from follows the portrait that won (spec
 * 107): a person whose portrait is the incoming one takes the incoming
 * photoSource, its attachment found among the merged person's by its bytes
 * (an attachment kept under another id) and its union by where the incoming
 * union went — when that union shows the same photo. A person who kept the
 * tree's own portrait keeps its own source. One that no longer leads to its
 * original goes (dropDanglingPortraitSources).
 */
function carryPortraitSources(
    data: StromData,
    state: MergeState,
    personMap: ReadonlyMap<PersonId, PersonId>,
    unionTarget: ReadonlyMap<PartnershipId, PartnershipId>,
): void {
    for (const [incomingId, incoming] of Object.entries(state.incomingData.persons) as [PersonId, Person][]) {
        const targetId = personMap.get(incomingId);
        const target = targetId ? data.persons[targetId] : undefined;
        if (!target) continue;
        const own = state.existingData.persons[target.id];
        // A crop held without its original (spec 168 U3) follows the portrait that won, as a source does.
        const heldFrom = own?.photoCropHeld && target.photo && sameImageSync(own.photo, target.photo) ? own
            : incoming.photoCropHeld && incoming.photo && sameImageSync(incoming.photo, target.photo) ? incoming : undefined;
        delete target.photoCropHeld;
        if (heldFrom?.photoCropHeld) {
            const held = structuredClone(heldFrom.photoCropHeld);
            const union = held.partnershipId && heldFrom === incoming ? unionTarget.get(held.partnershipId) : held.partnershipId;
            if (!held.partnershipId || union) target.photoCropHeld = { ...held, ...(union ? { partnershipId: union } : {}) };
        }
        delete target.photoSource;
        // The tree's own portrait stayed: its own source, if it has one.
        if (own?.photoSource && target.photo && sameImageSync(own.photo, target.photo)) {
            target.photoSource = structuredClone(own.photoSource);
            delete target.photoCropHeld;
            continue;
        }
        const src = incoming.photoSource;
        if (!src || !incoming.photo || !sameImageSync(incoming.photo, target.photo)) continue;
        const next: PortraitSource = structuredClone(src);
        if (src.attachmentId) {
            const att = findMedia(state.incomingData, src.attachmentId);
            const kept = att?.dataUrl && personMedia(data, target.id).find(a => !a.originalOnly && sameImageSync(a.dataUrl, att.dataUrl));
            if (!kept) continue;
            next.attachmentId = kept.id;
        } else if (src.partnershipId) {
            const union = unionTarget.get(src.partnershipId);
            const photo = state.incomingData.partnerships[src.partnershipId]?.photo;
            if (!union || !photo || !sameImageSync(data.partnerships[union]?.photo, photo)) continue;
            next.partnershipId = union;
        }
        target.photoSource = next;
        delete target.photoCropHeld;
    }
    dropDanglingPortraitSources(data);
}

/**
 * The incoming tree's files (data v24) at what came into the tree: a place at
 * a merged or added person, a couple that came along or a source (the kept
 * one when deduplicated). A file the tree already holds (same id, or the same
 * bytes) takes the places; otherwise it comes as its own record. Places at
 * what stayed behind go.
 */
function carryIncomingMedia(
    data: StromData,
    incoming: StromData,
    personMap: ReadonlyMap<PersonId, PersonId>,
    carriedPersons: ReadonlySet<PersonId>,
    unionTarget: ReadonlyMap<PartnershipId, PartnershipId>,
    sourceRemap: ReadonlyMap<string, string>,
): void {
    for (const att of allMedia(incoming)) {
        const places: MediaPlace[] = [];
        for (const pl of att.places) {
            const by = pl.by ? { by: pl.by } : {};
            if ('personId' in pl) {
                const target = carriedPersons.has(pl.personId) ? personMap.get(pl.personId) : undefined;
                if (target && data.persons[target]) places.push({ ...pl, personId: target, ...by });
            } else if ('partnershipId' in pl) {
                const target = unionTarget.get(pl.partnershipId);
                if (target && data.partnerships[target]) places.push({ ...pl, partnershipId: target, ...by });
            } else {
                const target = sourceRemap.get(pl.sourceId) ?? pl.sourceId;
                if (data.sources?.[target]) places.push({ ...pl, sourceId: target, ...by });
            }
        }
        if (places.length === 0) continue;
        const same = allMedia(data).find(a => sameAttachment(a, att));
        if (same) {
            for (const pl of places) if (!same.places.some(o => samePlace(o, pl))) same.places.push(pl);
            continue;
        }
        const copy: Attachment = structuredClone(att);
        delete copy.removed;
        copy.places = places;
        putMedia(data, copy);
    }
}

/**
 * Excerpts whose full-page attachment did not survive the merge (dropped as a
 * duplicate of the same bytes under another id) lose only their re-crop link.
 * Only an attachment one of the trees had (`before`) and the merge dropped: a
 * link that named no file already stays as it was (the merge did not touch
 * that source, its undo has nothing of it to take back).
 */
function unlinkOrphanExcerpts(data: StromData, before: readonly StromData[]): void {
    const attachmentIds = new Set(allMedia(data).map(a => a.id));
    const hadIds = new Set(before.flatMap(d => allMedia(d).map(a => a.id)));
    for (const src of Object.values(data.sources ?? {})) {
        for (const exc of src.excerpts ?? []) {
            if (exc.fromAttachmentId && hadIds.has(exc.fromAttachmentId) && !attachmentIds.has(exc.fromAttachmentId)) {
                delete exc.fromAttachmentId;
                delete exc.region;
            }
        }
    }
}

/**
 * Point every citation of a deduplicated source at the kept entry (no
 * duplicates left in a list); each keeps its QUAY, its own or that of the
 * incoming source it cited (`incoming`), as its own where the kept entry's
 * differs (spec 077).
 */
function remapSourceReferences(data: StromData, remap: Map<string, string>, incoming: Record<string, Source> | undefined): void {
    if (remap.size === 0) return;
    remapCitations(data, remap, incoming);
    for (const att of allMedia(data)) {
        const places = att.places.map(pl => ('sourceId' in pl && remap.has(pl.sourceId) ? { ...pl, sourceId: remap.get(pl.sourceId)! } : pl));
        att.places = places.filter((pl, i) => places.findIndex(o => samePlace(o, pl)) === i);
    }
    for (const person of Object.values(data.persons)) {
        rewriteStorySources(person.story, ids => ids.map(id => remap.get(id) ?? id));
    }
    for (const partnership of Object.values(data.partnerships)) {
        rewriteStorySources(partnership.story, ids => ids.map(id => remap.get(id) ?? id));
    }
}

/** A couple's event from the incoming tree: its people and its ages keyed by the merged tree's ids. */
function remapCoupleEvent(ev: CoupleEvent, idMap: Map<PersonId, PersonId>, incomingPersons: Record<PersonId, Person>): void {
    if (ev.participants) remapParticipants(ev.participants, idMap, incomingPersons);
    if (ev.ages) {
        ev.ages = Object.fromEntries(Object.entries(ev.ages)
            .map(([pid, age]) => [idMap.get(pid as PersonId) ?? pid, age]));
    }
}

/** What makes two couple events the same record (see eventKey). */
function coupleEventKey(ev: CoupleEvent): string {
    return [ev.type, ev.date ?? '', contentKey(ev.place), contentKey(ev.customLabel), contentKey(ev.note)].join('\u0001');
}

/**
 * Remap parentRelTypes keys (parent ids) through an id mapping. Keys whose
 * parent did not come along are dropped. Returns undefined when empty.
 */
function remapParentRelTypes(
    rel: Record<PersonId, ParentChildRelType>,
    idMap: Map<PersonId, PersonId>
): Record<PersonId, ParentChildRelType> | undefined {
    const out: Record<PersonId, ParentChildRelType> = {};
    for (const [pid, type] of Object.entries(rel)) {
        const mapped = idMap.get(pid as PersonId);
        if (mapped) out[mapped] = type;
    }
    return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Deep clone StromData — wholesale on purpose. This used to copy field by
 * field and silently dropped every field it did not know about (places,
 * surnameVariants — the exact class of bug the whitelist-guard test exists
 * for). A wholesale clone cannot forget a field, present or future.
 */
function deepCloneStromData(data: StromData): StromData {
    return structuredClone(data);
}

function mergeTreeDecisions(merged: StromData, incoming: StromData, personMap: Map<PersonId, PersonId>): void {
    const rejections = sanitizeSurnameRejections([...(merged.surnameRejections ?? []), ...(incoming.surnameRejections ?? [])]);
    if (rejections?.length) merged.surnameRejections = rejections;
    const own = (merged.qualityDismissed ?? []).filter(d => d.persons.every(id => merged.persons[id as PersonId]));
    const brought = (incoming.qualityDismissed ?? []).flatMap(d => {
        const persons = d.persons.map(id => personMap.get(id as PersonId) ?? null);
        if (persons.some(id => !id || !merged.persons[id])) return [];
        const copy = { ...d, persons: (persons as string[]).sort() };
        delete copy.sync;
        delete copy.by;
        return [copy];
    });
    // The existing tree's mark wins where both have one (sanitize keeps the last).
    const marks = sanitizeQualityDismissed([...brought, ...own]);
    if (marks?.length) merged.qualityDismissed = marks;
    else delete merged.qualityDismissed;
    // Lineage corrections of both trees, the incoming ones under their merged
    // ids; the existing tree's list wins for a person in both (founders first).
    const mapIds = (ids?: string[]): string[] => (ids ?? []).map(id => personMap.get(id as PersonId) ?? '').filter(Boolean);
    const inc = incoming.lineageOverrides;
    const own2 = merged.lineageOverrides;
    const ownIds = new Set([...(own2?.founders ?? []), ...(own2?.notCarriers ?? [])]);
    const lineage = cleanLineageOverrides(merged, {
        founders: [...(own2?.founders ?? []), ...mapIds(inc?.founders).filter(id => !ownIds.has(id))],
        notCarriers: [...(own2?.notCarriers ?? []), ...mapIds(inc?.notCarriers).filter(id => !ownIds.has(id))],
        names: { ...broughtLineNames(incoming, merged, personMap), ...own2?.names },
    });
    if (lineage) merged.lineageOverrides = lineage;
    else delete merged.lineageOverrides;
}

/**
 * Record the spelling that lost a name conflict (first, last or married
 * surname) as a name variant,
 * so a later import of the same source matches this person under that spelling
 * instead of adding a duplicate. Skips empty/'?' values and anything already
 * present (case/diacritics-insensitive), including the winning spelling itself.
 */
function addLosingNameVariant(existing: Person, winner: string, loser: string): void {
    const v = loser.trim();
    if (!v || v === '?') return;
    const key = surnameKey(v);
    if (!key || key === surnameKey(winner)) return;
    const have = new Set<string>([surnameKey(existing.firstName), surnameKey(existing.lastName), surnameKey(existing.marriedSurname ?? '')]);
    for (const nv of existing.nameVariants ?? []) have.add(surnameKey(nv));
    if (have.has(key)) return;
    (existing.nameVariants ??= []).push(v);
}

/**
 * Merge person data according to conflict resolutions
 */
export function mergePersonData(
    existing: Person,
    incoming: Person,
    conflicts: FieldConflict[],
    personIdMap?: Map<PersonId, PersonId>,
    incomingPersons?: Record<PersonId, Person>,
    options: { notesOnlyWhenEmpty?: boolean } = {}
): void {
    const marriedBefore = existing.marriedSurname;
    // Merge non-conflicting data (fill in missing values). An unknown sex is
    // a missing value: the other side's known one fills it.
    if (existing.gender === 'unknown' && incoming.gender !== 'unknown' && isGender(incoming.gender)) {
        existing.gender = incoming.gender;
    }
    // An empty name is a gap like the others (the plan's step 5 says it fills it, 134 N4).
    if (!existing.firstName?.trim() && incoming.firstName?.trim()) existing.firstName = incoming.firstName;
    if (!existing.lastName?.trim() && incoming.lastName?.trim()) existing.lastName = incoming.lastName;
    if (!existing.birthDate && incoming.birthDate) {
        existing.birthDate = incoming.birthDate;
    }
    if (!existing.birthPlace && incoming.birthPlace) {
        existing.birthPlace = incoming.birthPlace;
    }
    if (!existing.deathDate && incoming.deathDate) {
        existing.deathDate = incoming.deathDate;
    }
    if (!existing.deathPlace && incoming.deathPlace) {
        existing.deathPlace = incoming.deathPlace;
    }
    for (const key of ['birthAddress', 'birthAge', 'deathCause', 'deathAge', 'deathAddress'] as const) {
        if (!existing[key] && incoming[key]) existing[key] = incoming[key];
    }

    // Photo: fill only when we have none. photoOriginalName always rides along
    // with the photo it names — never on its own. When BOTH sides have a
    // (different) photo it is a conflict (see detectConflicts) the user resolves.
    if (!existing.photo && incoming.photo) {
        existing.photo = incoming.photo;
        if (incoming.photoOriginalName) existing.photoOriginalName = incoming.photoOriginalName;
        if (incoming.photoDate) existing.photoDate = incoming.photoDate;
        else delete existing.photoDate;
    }

    // Titles of the name: fill when missing. Two different titles are no
    // conflict to ask about (they never decide who the person is): the
    // existing tree's stay.
    if (!existing.titleBefore && incoming.titleBefore) existing.titleBefore = incoming.titleBefore;
    if (!existing.titleAfter && incoming.titleAfter) existing.titleAfter = incoming.titleAfter;
    // The surname after marriage: the incoming one fills a gap; two different
    // ones are a conflict (detectConflicts) resolved below.
    if (!existing.marriedSurname && incoming.marriedSurname) {
        existing.marriedSurname = incoming.marriedSurname;
        // With the married name's own given names, when it has them.
        if (incoming.marriedFirstName) existing.marriedFirstName = incoming.marriedFirstName;
    } else if (!existing.marriedFirstName && incoming.marriedFirstName && existing.marriedSurname === incoming.marriedSurname
        && incoming.marriedFirstName !== existing.firstName) {
        // The same married name read again from a file that gives its own given names (a tree loaded before they were kept).
        existing.marriedFirstName = incoming.marriedFirstName;
    }

    // Open question / reference number / death-status: fill when missing.
    if (!existing.question && incoming.question) existing.question = incoming.question;
    // The contact (spec 134 K0.10): the incoming addresses join the existing
    // ones, each once ("Only empty details": only when the person has none).
    if (incoming.emails?.length && !(options.notesOnlyWhenEmpty && existing.emails?.length)) addEmails(existing, incoming.emails);
    if (!existing.refn && incoming.refn) {
        existing.refn = incoming.refn;
        if (incoming.refnType) existing.refnType = incoming.refnType;
    }
    if (existing.isDeceased === undefined && incoming.isDeceased !== undefined) {
        existing.isDeceased = incoming.isDeceased;
    }

    // Notes: keep both. Genealogy notes are cheap to store and expensive to
    // re-research, so the incoming note's parts the existing one does not
    // already say are appended (mergeNoteText) — never the same text twice.
    // ("Only empty details": a note only when the person has none.)
    const notes = options.notesOnlyWhenEmpty && existing.notes?.trim() ? existing.notes : mergeNoteText(existing.notes, incoming.notes);
    if (notes !== existing.notes) existing.notes = notes;

    // Apply conflict resolutions
    for (const conflict of conflicts) {
        const useIncoming = conflict.resolution === 'use_incoming';
        switch (conflict.field) {
            case 'firstName':
            case 'lastName':
            case 'marriedSurname': {
                // The spelling that LOSES the conflict is not thrown away: it is
                // recorded as a name variant so the next import of the same
                // source matches this person again instead of re-adding them.
                // Compared case/diacritics-insensitively (surnameKey), so
                // "Novák" vs "Novak" adds nothing.
                const winner = (useIncoming ? conflict.incomingValue : conflict.existingValue) ?? '';
                const loser = (useIncoming ? conflict.existingValue : conflict.incomingValue) ?? '';
                if (useIncoming) {
                    if (conflict.field === 'firstName') existing.firstName = incoming.firstName;
                    else if (conflict.field === 'lastName') existing.lastName = incoming.lastName;
                    else {
                        existing.marriedSurname = incoming.marriedSurname;
                        if (incoming.marriedFirstName) existing.marriedFirstName = incoming.marriedFirstName;
                        else delete existing.marriedFirstName;
                    }
                }
                addLosingNameVariant(existing, winner, loser);
                break;
            }
            case 'photo':
                if (useIncoming) {
                    existing.photo = incoming.photo;
                    // photoOriginalName always travels WITH the photo it names.
                    if (incoming.photoOriginalName) existing.photoOriginalName = incoming.photoOriginalName;
                    else delete existing.photoOriginalName;
                    if (incoming.photoDate) existing.photoDate = incoming.photoDate;
                    else delete existing.photoDate;
                    // The original of the losing portrait goes with it; the
                    // winner's comes in carryPortraitSources (spec 107).
                    delete existing.photoSource;
                    delete existing.photoCropHeld;
                }
                break;
            default:
                if (useIncoming) {
                    switch (conflict.field) {
                        case 'birthDate': existing.birthDate = incoming.birthDate; break;
                        case 'birthPlace': existing.birthPlace = incoming.birthPlace; break;
                        case 'deathDate': existing.deathDate = incoming.deathDate; break;
                        case 'deathPlace': existing.deathPlace = incoming.deathPlace; break;
                        case 'gender': existing.gender = incoming.gender; break;
                    }
                }
        }
        // 'keep_existing' on non-name fields - do nothing
    }
    // Which surname the person goes by travels with the married surname she
    // ends up with (never one without it).
    const primary = mergedPrimaryName(existing, incoming, marriedBefore);
    if (primary) existing.primaryName = primary;
    else delete existing.primaryName;

    // Narrative: fill when missing (two different texts are not merged).
    if (!existing.story && incoming.story) existing.story = structuredClone(incoming.story);

    // Merge life events: union by id, keeping the existing event on id clash.
    // An event with a fresh id but the same content (kind, date, place, label,
    // note) is the same record imported again — its citations join the kept
    // event instead of a second copy appearing.
    if (incoming.events && incoming.events.length > 0) {
        if (!existing.events) existing.events = [];
        const seen = new Set(existing.events.map(e => e.id));
        const byContent = new Map(existing.events.map(e => [eventKey(e), e] as const));
        for (const event of incoming.events) {
            if (seen.has(event.id)) {
                // The same event of the same tree: it takes the share the incoming copy is in.
                const same = existing.events.find(e => e.id === event.id);
                if (same) adoptShare(same, event);
                continue;
            }
            // A tree loaded before the value on the event's line was kept (`1 EDUC Gymnázium`): its
            // event without it is this one, and takes it.
            const valued = !byContent.has(eventKey(event)) ? lineValueTwin(byContent, event) : undefined;
            if (valued) {
                valued.note = event.note;
                valued.gedcomValue = event.gedcomValue;
                byContent.set(eventKey(valued), valued);
            }
            // A tree loaded before the file's e-mails were the person's contact: its event with
            // the e-mails as lines of the note is this one, and its lines go (the contact has them).
            const mailed = !byContent.has(eventKey(event)) ? emailTwin(existing.events, event) : undefined;
            if (mailed) {
                byContent.delete(eventKey(mailed));
                if (event.note) mailed.note = event.note; else delete mailed.note;
                mailed.gedcomEmails = [...event.gedcomEmails!];
                byContent.set(eventKey(mailed), mailed);
            }
            const twin = byContent.get(eventKey(event));
            if (twin) {
                // …and so does one without the address it wrote in parts (`2 ADDR` / `3 ADR1 …`).
                if (!twin.address && event.address && event.gedcomAddress) {
                    twin.address = event.address;
                    twin.gedcomAddress = structuredClone(event.gedcomAddress);
                }
                if (!twin.gedcomValue && event.gedcomValue && twin.note === event.note) twin.gedcomValue = event.gedcomValue;
                if (!twin.gedcomAddress && event.gedcomAddress && twin.address === event.address) twin.gedcomAddress = structuredClone(event.gedcomAddress);
                unionCitations(twin, event, 'sourceIds');
                // The same record of a shared event: the kept copy is in it.
                adoptShare(twin, event);
                // The e-mail the file wrote (its note line is the same): a tree loaded before it was kept takes it.
                if (!twin.gedcomEmails?.length && event.gedcomEmails?.length) twin.gedcomEmails = [...event.gedcomEmails];
                continue;
            }
            // Wholesale clone: participants and sourceIds must not stay
            // shared with the incoming tree. Participant ids are the
            // incoming tree's — remap them like parentRelTypes below.
            const cloned = structuredClone(event);
            if (personIdMap) remapEventParticipants([cloned], personIdMap, incomingPersons ?? {});
            existing.events.push(cloned);
            seen.add(event.id);
            byContent.set(eventKey(cloned), cloned);
        }
    }

    // Merge source citations: union of source ids (the person, the birth, the death),
    // a citation only the incoming person has with its own QUAY.
    for (const field of PERSON_CITATION_FIELDS) unionCitations(existing, incoming, field);

    // Merge written name variants: the spelling that made the match possible
    // ("Fischek") must survive the merge, or the next import of the same
    // source falls back to fuzzy matching again.
    // Their kinds go with them (spec 178 K11).
    if (incoming.nameVariants && incoming.nameVariants.length > 0) addNameForms(existing, incoming);

    // Merge parent relationship types: keys are parent ids from the INCOMING
    // tree — remap them; the existing person's own value wins on clash.
    if (incoming.parentRelTypes) {
        const remapped = personIdMap
            ? remapParentRelTypes(incoming.parentRelTypes, personIdMap)
            : { ...incoming.parentRelTypes };
        if (remapped) {
            if (!existing.parentRelTypes) existing.parentRelTypes = {};
            for (const [pid, type] of Object.entries(remapped)) {
                if (!(pid in existing.parentRelTypes)) {
                    existing.parentRelTypes[pid as PersonId] = type;
                }
            }
        }
    }

    // Update placeholder status
    if (existing.isPlaceholder && !incoming.isPlaceholder) {
        existing.isPlaceholder = false;
    }
}

/**
 * Find existing partnership between two persons
 */
function findExistingPartnership(
    data: StromData,
    person1Id: PersonId,
    person2Id: PersonId
): Partnership | null {
    for (const partnership of Object.values(data.partnerships)) {
        if ((partnership.person1Id === person1Id && partnership.person2Id === person2Id) ||
            (partnership.person1Id === person2Id && partnership.person2Id === person1Id)) {
            return partnership;
        }
    }
    return null;
}

/**
 * Merge partnership data. The incoming union's children and witnesses carry
 * the incoming tree's person ids — remapped through personIdMap, like events.
 *
 * Status, start date/place and end date: when both sides say something
 * different, the existing value stays here; the user's choice from the
 * partnership conflict dialog (detectPartnershipConflicts) is applied by
 * executeMerge afterwards.
 */
/**
 * A child the incoming tree gives a couple both trees know belongs under it,
 * whatever the scope: the child is a person of the import, not a detail of the
 * couple (enforceRelationshipSymmetry later keeps only children that list both).
 */
function joinUnionChildren(existing: Partnership, incoming: Partnership, personIdMap?: Map<PersonId, PersonId>): void {
    for (const cid of incoming.childIds) {
        const mapped = personIdMap ? personIdMap.get(cid) : cid;
        if (mapped && !existing.childIds.includes(mapped)) existing.childIds.push(mapped);
    }
}

export function mergePartnershipData(
    existing: Partnership,
    incoming: Partnership,
    personIdMap?: Map<PersonId, PersonId>,
    incomingPersons?: Record<PersonId, Person>,
    /** Whether someone of the merged tree is really in it: a witness left out stays by name. All of them when not given. */
    isThere?: (id: PersonId) => boolean,
): void {
    // Fill in missing values
    if (!existing.startDate && incoming.startDate) {
        existing.startDate = incoming.startDate;
    }
    if (!existing.startPlace && incoming.startPlace) {
        existing.startPlace = incoming.startPlace;
    }
    if (!existing.endDate && incoming.endDate) {
        existing.endDate = incoming.endDate;
    }
    if (!existing.endPlace && incoming.endPlace) existing.endPlace = incoming.endPlace;
    if (!existing.address && incoming.address) existing.address = incoming.address;
    // The couple's photo (spec 107): the tree's own stays, the incoming one
    // fills a gap, its name, date and original riding along.
    if (!existing.photo && incoming.photo) {
        existing.photo = incoming.photo;
        if (incoming.photoOriginalName) existing.photoOriginalName = incoming.photoOriginalName;
        else delete existing.photoOriginalName;
        if (incoming.photoDate) existing.photoDate = incoming.photoDate;
        else delete existing.photoDate;
        if (incoming.photoOriginal) existing.photoOriginal = incoming.photoOriginal;
        else delete existing.photoOriginal;
    }
    // Ages are keyed by person: incoming ids become the merged tree's ids.
    for (const [pid, age] of Object.entries(incoming.ages ?? {})) {
        const key = personIdMap?.get(pid as PersonId) ?? pid;
        if (!existing.ages?.[key]) existing.ages = { ...(existing.ages ?? {}), [key]: age };
    }
    // The couple's note: both sides' text, each part once (mergeNoteText).
    const note = mergeNoteText(existing.note, incoming.note);
    if (note !== existing.note) existing.note = note;
    // Source citations: union like persons' sourceIds — a marriage record cited
    // on either side is evidence for the union and must survive the merge.
    // The divorce's own the same way (a tree loaded before they were read takes them).
    for (const field of PARTNERSHIP_CITATION_FIELDS) unionCitations(existing, incoming, field);
    // status is required, so a well-formed partnership always has one; fill only
    // if the existing side somehow lacks it. isPrimary is deliberately left
    // alone — which union shows first is the existing tree's own arrangement.
    if (!existing.status && incoming.status) {
        existing.status = incoming.status;
    }

    joinUnionChildren(existing, incoming, personIdMap);

    // Wedding witnesses: union, one entry per person (or written name) and role.
    if (incoming.participants && incoming.participants.length > 0) {
        const incomingParts = structuredClone(incoming.participants);
        if (personIdMap) remapParticipants(incomingParts, personIdMap, incomingPersons ?? {});
        if (isThere) for (const p of incomingParts) if (p.personId && !isThere(p.personId)) delete p.personId;
        const list = (existing.participants ??= []);
        const who = (p: EventParticipant): string => `${p.role}\u0001${p.personId ?? ''}\u0001${p.personId ? '' : contentKey(p.name)}`;
        const have = new Set(list.map(who));
        const same = new Set(incomingParts.map(who));
        // The tree's entries this import does not name the same way: one of them may be the same witness (each once).
        const others = list.filter(p => !same.has(who(p)));
        for (const part of incomingParts) {
            if (have.has(who(part))) continue;
            const at = others.findIndex(p => sameByName(p, part));
            if (at >= 0) {
                const [twin] = others.splice(at, 1);
                if (part.personId && !twin.personId) twin.personId = part.personId;
                if (part.note && !twin.note) twin.note = part.note;
                have.add(who(twin));
                have.add(who(part));
                continue;
            }
            list.push(part);
            have.add(who(part));
        }
    }

    // The couple's events: union by what they say (the same banns imported
    // twice stay one); a twin keeps the citations of both.
    if (incoming.events && incoming.events.length > 0) {
        const list = (existing.events ??= []);
        const byContent = new Map(list.map(e => [coupleEventKey(e), e] as const));
        const ids = new Set(list.map(e => e.id));
        for (const event of incoming.events) {
            const twin = byContent.get(coupleEventKey(event));
            if (twin) {
                unionCitations(twin, event, 'sourceIds');
                continue;
            }
            const cloned = structuredClone(event);
            if (ids.has(cloned.id)) cloned.id = generateLifeEventId();
            if (personIdMap) remapCoupleEvent(cloned, personIdMap, incomingPersons ?? {});
            list.push(cloned);
            ids.add(cloned.id);
            byContent.set(coupleEventKey(cloned), cloned);
        }
    }

    // The couple's narrative: fill when missing.
    if (!existing.story && incoming.story) existing.story = structuredClone(incoming.story);
}

/**
 * After a merge, parent/child links can be left one-sided: the by-hand build
 * adds a child to a parent's childIds but the child already has two parents and
 * cannot take a third, so the reverse link is never written. That asymmetry is
 * exactly what the validator reports as missingParentRef / partnershipChildMismatch.
 *
 * The honest rule: a child that already has two parents does not gain a third —
 * so the surplus link is dropped on BOTH sides. We take parentIds (capped at 2,
 * dangling/self entries removed) as the source of truth and rebuild childIds
 * from it, which makes every parent↔child link mutual by construction. Then
 * each partnership keeps only the children that list BOTH partners as parents.
 */
function enforceRelationshipSymmetry(data: StromData): void {
    const persons = data.persons;

    for (const person of Object.values(persons)) {
        const seen = new Set<PersonId>();
        const valid: PersonId[] = [];
        for (const pid of person.parentIds) {
            if (pid === person.id) continue;              // never self-parent
            if (!persons[pid] || seen.has(pid)) continue; // drop dangling / dup
            seen.add(pid);
            valid.push(pid);
        }
        person.parentIds = valid.slice(0, 2);             // a child has at most 2 parents
        // Drop parentRelTypes entries for parents that no longer apply.
        if (person.parentRelTypes) {
            for (const key of Object.keys(person.parentRelTypes) as PersonId[]) {
                if (!person.parentIds.includes(key)) delete person.parentRelTypes[key];
            }
        }
    }

    // childIds is derived from parentIds: C ∈ P.childIds ⇔ P ∈ C.parentIds.
    const childrenOf = new Map<PersonId, PersonId[]>();
    for (const person of Object.values(persons)) {
        for (const pid of person.parentIds) {
            const list = childrenOf.get(pid) ?? childrenOf.set(pid, []).get(pid)!;
            list.push(person.id);
        }
    }
    // The order a person's children already had stays (a hand reorder, a
    // file's CHIL order); a child new to the person comes after them. Taking
    // the derived list as it is would reorder every parent's children by the
    // order the persons are stored in (spec 134 K0.8).
    for (const person of Object.values(persons)) {
        const derived = childrenOf.get(person.id) ?? [];
        const valid = new Set(derived);
        const kept = [...new Set(person.childIds.filter(cid => valid.has(cid)))];
        const keptSet = new Set(kept);
        person.childIds = [...kept, ...derived.filter(cid => !keptSet.has(cid))];
    }

    // A partnership may only list children that acknowledge BOTH partners as
    // parents, or the validator flags partnershipChildMismatch.
    for (const partnership of Object.values(data.partnerships)) {
        const kept = partnership.childIds.filter(cid => {
            const child = persons[cid];
            return !!child
                && child.parentIds.includes(partnership.person1Id)
                && child.parentIds.includes(partnership.person2Id);
        });
        partnership.childIds = [...new Set(kept)];
    }
}

/**
 * Remove what of the tree a conflict of relations replaces with the
 * import's (spec 134 K5.5 "From the import"): parent links (the child's
 * couples with that parent no longer list it) and couples (their persons,
 * children and links stay; the couple's files stay with its two persons,
 * portraits cut from its photo lose the link).
 */
function dropTreeRelations(data: StromData, relations: NonNullable<MergeState['relations']>): void {
    for (const key of relations.dropLinks ?? []) {
        const [childId, parentId] = key.split('<') as [PersonId, PersonId];
        const child = data.persons[childId];
        const parent = data.persons[parentId];
        if (!child) continue;
        child.parentIds = child.parentIds.filter(id => id !== parentId);
        if (child.parentRelTypes?.[parentId]) {
            delete child.parentRelTypes[parentId];
            if (!Object.keys(child.parentRelTypes).length) delete child.parentRelTypes;
        }
        if (parent) parent.childIds = parent.childIds.filter(id => id !== childId);
        for (const u of Object.values(data.partnerships)) {
            if ((u.person1Id === parentId || u.person2Id === parentId) && u.childIds.includes(childId)) u.childIds = u.childIds.filter(id => id !== childId);
        }
    }
    for (const id of relations.dropUnions ?? []) {
        const u = data.partnerships[id];
        if (!u) continue;
        for (const pid of [u.person1Id, u.person2Id]) {
            const p = data.persons[pid];
            if (p) p.partnerships = p.partnerships.filter(x => x !== id);
            if (p?.photoSource?.partnershipId === id) delete p.photoSource;
        }
        for (const att of Object.values(data.media ?? {})) {
            if (!att.places?.some(pl => 'partnershipId' in pl && pl.partnershipId === id)) continue;
            const kept = att.places.filter(pl => !('partnershipId' in pl && pl.partnershipId === id));
            for (const pid of [u.person1Id, u.person2Id]) {
                if (data.persons[pid] && !kept.some(pl => 'personId' in pl && pl.personId === pid && !('fact' in pl && pl.fact) && !('eventId' in pl && pl.eventId))) kept.push({ personId: pid });
            }
            att.places = kept;
        }
        delete data.partnerships[id];
    }
}

/**
 * Parent links of the incoming tree between two persons that both came into
 * the merged tree, which no union brought (its other partner was skipped or
 * left out): the link comes alone, as it does for an added child. A child
 * with two parents takes no third, and a link that would make a person its
 * own ancestor (a hand-picked match into the wrong generation) stays out.
 */
function carryLoneParentLinks(
    mergedData: StromData,
    state: MergeState,
    personMap: ReadonlyMap<PersonId, PersonId>,
): void {
    for (const [incomingId, incoming] of Object.entries(state.incomingData.persons) as [PersonId, Person][]) {
        const childId = personMap.get(incomingId);
        const child = childId ? mergedData.persons[childId] : undefined;
        if (!child) continue;
        for (const incomingParent of incoming.parentIds ?? []) {
            const parentId = personMap.get(incomingParent);
            const parent = parentId ? mergedData.persons[parentId] : undefined;
            if (!parent || parent.id === child.id || child.parentIds.includes(parent.id)) continue;
            // Counted as the tree will hold them: a link to oneself does not stay.
            if (child.parentIds.filter(id => id !== child.id && mergedData.persons[id]).length >= 2) continue;
            if (isAncestorOrSelf(mergedData, child.id, parent.id)) continue;
            child.parentIds.push(parent.id);
            if (!parent.childIds.includes(child.id)) parent.childIds.push(child.id);
        }
    }
}

/**
 * Update parent-child relationships after merge
 */
function updateRelationships(
    mergedData: StromData,
    _state: MergeState,
    _mapping: IdMapping
): void {
    // For each person that was added, ensure relationships are properly set
    for (const person of Object.values(mergedData.persons)) {
        // Update parent relationships
        for (const parentId of person.parentIds) {
            const parent = mergedData.persons[parentId];
            if (parent && !parent.childIds.includes(person.id)) {
                parent.childIds.push(person.id);
            }
        }

        // Update child relationships
        for (const childId of person.childIds) {
            const child = mergedData.persons[childId];
            if (child && !child.parentIds.includes(person.id) && child.parentIds.length < 2) {
                child.parentIds.push(person.id);
            }
        }
    }

    // Update partnership child relationships
    for (const partnership of Object.values(mergedData.partnerships)) {
        for (const childId of partnership.childIds) {
            const child = mergedData.persons[childId];
            if (!child) continue;

            // Ensure child has both parents
            if (!child.parentIds.includes(partnership.person1Id) && child.parentIds.length < 2) {
                child.parentIds.push(partnership.person1Id);
            }
            if (!child.parentIds.includes(partnership.person2Id) && child.parentIds.length < 2) {
                child.parentIds.push(partnership.person2Id);
            }
        }
    }

    // Limit to max 2 parents per person
    for (const person of Object.values(mergedData.persons)) {
        if (person.parentIds.length > 2) {
            console.warn(`Person ${person.id} has more than 2 parents, truncating`);
            person.parentIds = person.parentIds.slice(0, 2);
        }
    }
}

/**
 * Validate merged data
 */
function validateMergedData(data: StromData): string[] {
    const errors: string[] = [];
    const personIds = new Set(Object.keys(data.persons));

    // Check person references
    for (const person of Object.values(data.persons)) {
        for (const parentId of person.parentIds) {
            if (!personIds.has(parentId)) {
                errors.push(`Invalid parent reference: ${person.id} -> ${parentId}`);
            }
        }
        for (const childId of person.childIds) {
            if (!personIds.has(childId)) {
                errors.push(`Invalid child reference: ${person.id} -> ${childId}`);
            }
        }
    }

    // Check partnership references
    for (const partnership of Object.values(data.partnerships)) {
        if (!personIds.has(partnership.person1Id)) {
            errors.push(`Invalid partnership person1: ${partnership.id} -> ${partnership.person1Id}`);
        }
        if (!personIds.has(partnership.person2Id)) {
            errors.push(`Invalid partnership person2: ${partnership.id} -> ${partnership.person2Id}`);
        }
        for (const childId of partnership.childIds) {
            if (!personIds.has(childId)) {
                errors.push(`Invalid partnership child: ${partnership.id} -> ${childId}`);
            }
        }
    }

    // Check for circular parent relationships
    for (const person of Object.values(data.persons)) {
        const visited = new Set<PersonId>();
        const queue = [...person.parentIds];

        while (queue.length > 0) {
            const current = queue.shift()!;
            if (current === person.id) {
                errors.push(`Circular parent relationship detected for: ${person.id}`);
                break;
            }
            if (visited.has(current)) continue;
            visited.add(current);

            const parent = data.persons[current];
            if (parent) {
                queue.push(...parent.parentIds);
            }
        }
    }

    return errors;
}

/**
 * The same person in both trees keeps the earlier date of coming into a tree;
 * without one here the person is older than the date (it stays without).
 */
function keepEarlierAddedAt(kept: Person, incoming: Person): void {
    if (kept.addedAt && incoming.addedAt) kept.addedAt = earlierAddedAt(kept.addedAt, incoming.addedAt);
}

/** The names given to lineages by hand in the incoming tree, for those the existing tree has not named itself. */
function broughtLineNames(incoming: StromData, merged: StromData, personMap: ReadonlyMap<PersonId, PersonId>): Record<string, string> {
    const out: Record<string, string> = {};
    const names = Object.entries(incoming.lineageOverrides?.names ?? {});
    if (!names.length) return out;
    const index = buildLineages(merged);
    for (const [id, name] of names) {
        const to = personMap.get(id as PersonId);
        const rod = to ? index.rods.get(index.rodByPerson.get(to)!) : undefined;
        if (to && rod && !rod.namedBy) out[to] = name;
    }
    return out;
}
