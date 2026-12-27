/**
 * Merge Import - Type Definitions
 * Types for smart merge import functionality
 */

import { PersonId, PartnershipId, Person, StromData, TreeId } from '../types.js';

// ==================== VALIDATION ====================

/** Result of file validation */
export interface ValidationResult {
    valid: boolean;
    errors: string[];
    warnings: string[];
    data?: StromData;
}

// ==================== MATCHING ====================

/** Confidence level for match */
export type MatchConfidence = 'high' | 'medium' | 'low';

/** Reason for match */
export type MatchReason =
    | 'exact_name_gender_birthdate'   // High: name + gender + date (both records give the date)
    | 'exact_name'                    // The exact name, no birth date or year on both sides
    | 'name_gender_birthyear'         // Medium: name + gender + year
    | 'name_gender_parents'           // Medium: name + gender + parents
    | 'name_similarity_relationships' // Low: similar name + relationships
    | 'first_name_match'              // First name exact, last name differs (married women)
    | 'first_name_birthyear'          // First name + birth year (relaxed)
    | 'lastname_birthyear'            // Last name + birth year (could be relative)
    | 'partner_of_matched'            // Partner of already matched person
    | 'partner_shared_children'       // Partner of a joined person, with shared joined children (spec 134 K10.6)
    | 'child_of_matched'              // Child of already matched person
    | 'parent_of_matched'             // Parent of already matched person
    | 'sibling_of_matched'            // Sibling of already matched person (through parents of no name)
    | 'in_law_of_matched'             // Parent-in-law or child-in-law of a matched person (through a spouse of no name)
    | 'partner_similarity'            // Partners have similar names
    | 'unknown_name_relative'         // Unknown given name, paired through a matched relative
    | 'id'                            // The same id in the loaded files (_UID, _FSFTID…; xref/RIN of one program)
    | 'merged_before'                 // Brought or joined by an earlier merge of the same source (spec 134 K1.5)
    | 'shared_tree'                   // The same id in a reply to a share of the tree: the tree's own person (1210 C5)
    | 'gender_differs'                // The same name and dates, the sex differs: only offered, never joined by itself (spec 204 §5)
    | 'manual';                       // Manual assignment

/** Person match between existing and incoming data */
export interface PersonMatch {
    existingId: PersonId;
    incomingId: PersonId;
    confidence: MatchConfidence;
    reasons: MatchReason[];
    score: number;                    // 0-100
    existingPerson: Person;
    incomingPerson: Person;
    conflicts: FieldConflict[];
}

/** Field conflict between existing and incoming data */
export interface FieldConflict {
    field: keyof Person;
    existingValue: string | undefined;
    incomingValue: string | undefined;
    resolution: 'keep_existing' | 'use_incoming' | 'manual';
    resolvedValue?: string;
    /**
     * Why the pre-selected resolution was suggested (heuristics in
     * suggestResolution). Absent = plain keep-existing default, no opinion.
     */
    suggestedReason?: 'more_precise_date' | 'more_complete';
    /**
     * The side the heuristics recommend (with suggestedReason). Only a hint
     * the dialog shows: `resolution` starts as keep_existing and changes only
     * by a person's choice, so nothing existing is replaced without one.
     */
    suggested?: 'keep_existing' | 'use_incoming';
}

/** Partnership fields that can conflict when both trees know the same union. */
export type PartnershipConflictField = 'status' | 'startDate' | 'startPlace' | 'endDate';

/** Resolution of one conflicting value. */
export type ConflictResolution = 'keep_existing' | 'use_incoming';

/**
 * A union that exists in both trees (both partners resolve to existing
 * persons who already share a partnership) and disagrees on one field.
 * Derived from the current decisions, never stored: which unions coincide
 * depends on which person matches the user confirmed.
 */
export interface PartnershipConflict {
    incomingPartnershipId: PartnershipId;
    existingPartnershipId: PartnershipId;
    field: PartnershipConflictField;
    existingValue: string;
    incomingValue: string;
    resolution: ConflictResolution;
}

// ==================== MERGE DECISIONS ====================

/**
 * User decision for a match.
 * - confirm: same person → merge incoming into the existing one
 * - reject: NOT the same person → import the incoming person as a NEW person
 * - skip: don't bring this incoming person at all (neither merged nor added)
 * - manual_match: merge into a hand-picked existing person
 */
export type MatchDecision =
    | { type: 'confirm' }
    | { type: 'reject' }
    | { type: 'skip' }
    | {
        type: 'manual_match'; targetId: PersonId;
        /** Joined by "Same person" on a conflict of relations in step 4 (spec 134 K10.7). */
        via?: 'step4';
        /** The decision "Same person" replaced (absent: none): Undo puts it back. */
        prev?: MatchDecision;
    };

// ==================== MERGE STATE ====================

/** Current phase of merge process */
export type MergePhase = 'analyzing' | 'reviewing' | 'executing' | 'complete';

/** Full state of merge process */
export interface MergeState {
    existingData: StromData;
    incomingData: StromData;
    matches: PersonMatch[];
    unmatchedExisting: PersonId[];
    unmatchedIncoming: PersonId[];
    decisions: Map<PersonId, MatchDecision>;
    conflictResolutions: Map<PersonId, FieldConflict[]>;
    /**
     * The user's answers for partnership conflicts, keyed by the INCOMING
     * partnership id. A union with an entry counts as resolved; a field
     * without an answer keeps the existing value. Optional: sessions saved
     * before partnership conflicts existed lack it.
     */
    partnershipResolutions?: Map<PartnershipId, Partial<Record<PartnershipConflictField, ConflictResolution>>>;
    phase: MergePhase;
    /**
     * "Update existing only" mode. When true, the merge only enriches persons
     * that matched (confirmed/manual) and adds NO unmatched/rejected incoming
     * persons (nor placeholders/partnerships that would depend on them).
     * Absent/false = normal mode (add new persons too). Old saved sessions
     * without this field default to false.
     */
    updateOnly?: boolean;
    /**
     * What a merged (joined) person of the tree takes from the import (the
     * plan's scope, spec 134 K2.3). Absent = everything as today (missing
     * values filled, differences by their resolution, notes, events and
     * citations joined). 'empty': only what the tree's person lacks (a note
     * only when it has none; differences keep the tree's value). 'none':
     * nothing of the person's or the couple's details changes; only links to
     * the people the import brings, the files and the record ids come along.
     */
    joinedDetails?: 'none' | 'empty';
    /**
     * The incoming people a protected file leaves without details (spec 151
     * §13): joined with a person of the tree, they take nothing of the
     * person's own details (names, dates), only links, files and record ids.
     */
    protectedIncoming?: PersonId[];
    /**
     * A reply's changes of the tree's protected houses (spec 179 K5.2,
     * PlanSource.heldBack's houses): their listed details are not written.
     */
    heldHouses?: { id: string; fields: string[] }[];
    /**
     * A reply to a share (spec 179 §5): the tree as it was shared (its
     * baseline). Scope 's' takes only what the reply changed against it.
     */
    base?: StromData;
    /**
     * What the conflicts of relations decided (spec 134 K5.5), when the
     * import guide's plan has any. Absent: every couple and parent link of
     * the import comes as before.
     */
    relations?: MergeRelations;
    /**
     * The tree the merge goes into and the fingerprint of its data when the
     * matching ran (contentFingerprint). A resumed merge compares it with the
     * tree as it is now (spec 134 K0.6). Optional: older sessions lack it.
     */
    target?: MergeTarget;
    /**
     * The import guide's place and choices (spec 134 §1), saved with the
     * merge so a resumed one opens at its step. Optional: older sessions lack it.
     */
    wizard?: MergeWizardState;
}

/**
 * The write's part of the conflicts of relations (spec 134 K5.5): what of
 * the import is not written ("Keep mine") and what of the tree the import's
 * version replaces ("From the import").
 */
export interface MergeRelations {
    /** Couples of the import not written (the import's ids). */
    leftUnions?: PartnershipId[];
    /** Parent links of the import not written: `${child}<${parent}`, the import's ids. */
    leftLinks?: string[];
    /** Couples of the tree removed (the tree's ids); their files stay with the two persons. */
    dropUnions?: PartnershipId[];
    /** Parent links of the tree removed: `${child}<${parent}`, the tree's ids. */
    dropLinks?: string[];
    /** "?" of the tree a parent of the import takes the place of (`by`: the import's id), for these children of the tree. */
    fillStandIns?: Array<{ standIn: PersonId; by: PersonId; children: PersonId[] }>;
}

/** Where the import guide stands: its step, the furthest step reached, its choices. */
export interface MergeWizardState {
    step: 1 | 2 | 3 | 4 | 5 | 6;
    /** The furthest step reached: a reached step can be entered again from the step list. */
    reached: 1 | 2 | 3 | 4 | 5 | 6;
    /** The comparison of step 1 ran: the plan exists from here on. */
    compared: boolean;
    /** The steps of this merge's way so far (spec 204 §1): it does not get shorter while the merge goes on. Absent in a merge saved before the way: worked out from the plan. */
    path?: Array<1 | 2 | 3 | 4 | 5 | 6>;
    choices: import('./plan.js').WizardChoices;
    /** What was decided in the other directions of two trees before Swap (spec 204 §4, direction.ts). */
    parked?: import('./direction.js').ParkedDirection[];
}

/** The target of a merge: its tree and the fingerprint of the data the matching ran over. */
export interface MergeTarget {
    treeId: TreeId;
    fingerprint: string;
}

// ==================== ID MAPPING ====================

/** Mapping from incoming IDs to final IDs */
export interface IdMapping {
    persons: Map<PersonId, PersonId>;       // incoming -> final
    partnerships: Map<PartnershipId, PartnershipId>;  // incoming -> final
}

// ==================== MERGE RESULT ====================

/**
 * Where the merge put each record of the incoming tree: a person's id in the
 * merged tree (an existing one when merged), a couple's (the tree's own or
 * its new copy) and a source's when it joined one the tree holds.
 */
export interface MergeTrace {
    persons: ReadonlyMap<PersonId, PersonId>;
    partnerships: ReadonlyMap<PartnershipId, PartnershipId>;
    sources: ReadonlyMap<string, string>;
}

/** Result of merge execution */
export interface MergeResult {
    success: boolean;
    mergedData: StromData;
    stats: {
        merged: number;        // Persons merged with existing
        added: number;         // New persons added
        skipped: number;       // Incoming persons skipped (neither merged nor added)
        partnerships: number;  // Total partnerships in result
        /** Incoming shared events joined with one the tree holds (spec 085 §7). */
        sharedJoined?: number;
    };
    backupKey?: string;        // localStorage key for backup
    errors?: string[];
    /** Incoming import record id -> its id in the merged tree (spec 066). */
    importMap?: Map<string, string>;
    /** Where the incoming records went (see MergeTrace). */
    trace?: MergeTrace;
    /**
     * The check before saving (spec 134 K0.2). When it fails, `success` is
     * false, `mergedData` is the tree as it was and `problems` say what would
     * have gone wrong (mergeCheckMessage in merge-check.ts).
     */
    check?: import('./merge-check.js').MergeCheckResult;
}

// ==================== UI STATE ====================

/** Stats for merge review */
export interface MergeStats {
    total: number;
    matched: number;
    highConfidence: number;
    mediumConfidence: number;
    lowConfidence: number;
    unmatched: number;
    withConflicts: number;
    /** Unions present in both trees that disagree on status or dates. */
    partnershipConflicts: number;
    /** Of those, how many the user already went through in the dialog. */
    partnershipConflictsResolved: number;
    /**
     * Persons that will actually be ADDED as new given the current decisions
     * and updateOnly mode (0 in updateOnly mode). Unlike `unmatched` (how many
     * are listed for review), this is the truthful "will add N" number.
     */
    willAdd: number;
    /** Incoming persons the user chose to skip (neither merged nor added). */
    skipped: number;
}
