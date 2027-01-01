/**
 * Tree Validation Module
 * Smart heuristics to detect genealogical inconsistencies and data errors
 */

import { StromData, Person, Partnership, PersonId, PartnershipId, Source, LifeEventType, PortraitSource } from './types.js';
import { personSourceIds, partnershipSourceIds, partnershipParticipants, gendersCompatible } from './model-values.js';
import { parseFlexDate, FlexDate, ageRangeBetween, approxAgeBetween, yearOf } from './dates.js';
import { dataUrlImageSize, isHeldPortraitCropShape, isPortraitRegionSquare, isPortraitSourceShape } from './photo.js';
import { collectPlaces } from './places.js';
import { allMedia, filterMedia, mediaSourceId, personMediaById, personMediaIndex } from './media.js';
import { godparentLeads } from './godparents.js';
import { strings, getStringsForLang } from './strings.js';
import { feminineFormIn, surnameKey, surnameRulesInParts } from './surnames.js';
import { runToEnd } from './steps.js';
import { shownNameOrEmpty } from './person-name.js';
import { readRecordedAge, recordedAgeGap } from './recorded-age.js';
import { findDivergentShares, findSeparateSameEvents } from './shared-events.js';
import { divergenceSentence, divergentPersons } from './shared-divergence.js';
import { nameLinkLeads, type ParticipantRef } from './participant-match.js';
import { isPendingImageUrl } from './research-image-refs.js';
import { forEachImagePlace } from './image-places.js';
import { isPoolRef, looksLikePoolRef } from './image-ref.js';
import { imageMetaOf, isOwnImage } from './image-meta.js';
import { marriageOrder, marriageOrderClash } from './marriage-order.js';
import { marriageClashText } from './marriage-order-text.js';
import { collectHousesSteps, houseNumberWithoutTown, houseTitle, withResearchNumbers, type HouseNumber, type ResearchHouseNumber, type TreeHouse } from './houses.js';
import { forEachPlaceFact } from './places.js';
import { leftoverParentCouples } from './single-parent.js';

// ==================== ISSUE TYPES ====================

export type IssueSeverity = 'error' | 'warning' | 'info';

/**
 * Which fact of the person a finding is about, where its type does not say
 * it (spec 073 §7.1): the recorded age at the birth, the wedding or the
 * death (recordedAgeMismatch), the wedding of an age finding, the event of
 * an event finding (its LifeEventType). The Table view puts the finding's
 * mark on that fact's cells.
 */
export type IssueField = 'birth' | 'death' | 'wedding' | LifeEventType;

export interface ValidationIssue {
    id: string;
    severity: IssueSeverity;
    type: string;
    message: string;
    personIds?: PersonId[];
    partnershipIds?: PartnershipId[];
    /** Language-neutral specifics (years, labels) shown under the localized message. */
    detail?: string;
    /**
     * Who or what the finding is about when that is not a person of the tree:
     * the recurring godparent's name, the place written several ways.
     */
    subject?: string;
    /**
     * The year of the dated fact the finding is about, where the type has one
     * (eventAfterDeath: the event, weddingAfterDeath: the wedding): the earliest
     * year its date can mean. Part of the finding's key (qualityFinding).
     */
    year?: number;
    /** The fact the finding is about where the type does not say it (IssueField). */
    field?: IssueField;
    /** sharedCopiesDiffer: the shared event (spec 085 §4) whose copies went apart. */
    shareId?: string;
    /** nameLink: the participant recorded by name who matches persons of the tree (spec 085 §6). */
    participant?: ParticipantRef;
    /**
     * marriageOrderClash: the person's unions in the order set by hand (spec
     * 152 §4). Part of the finding's key (qualityFinding): "Not an error"
     * holds for this order, a changed one brings the finding back.
     */
    marriageOrder?: PartnershipId[];
    /** houseNumbersOverlap, houseNoLocation: the house (TreeHouse.id) the finding is about (spec 145 T9). */
    houseId?: string;
    /** houseNumbersOverlap: the two numbers whose periods overlap, as written. Part of the finding's key. */
    houseNumbers?: [string, string];
    /** houseNumberNoTown: the fact (PlaceFact.ref) with a house number and no place. */
    factRef?: string;
    /** houseNumberNoTown: the number as written ("čp. 27"). Part of the finding's key. */
    houseNumber?: string;
}

/** What the checks of houses read of a row of the research's `GET /houses` (src/house-bridge.ts HouseListRow). */
export interface HouseResearchFacts {
    /** The research placed the house on the map; missing = not known (an older research). */
    located?: boolean;
    numbers?: readonly ResearchHouseNumber[];
}

/**
 * What the research says of the tree's houses, for the checks of houses (spec 145 T9):
 * - a function: the research's list is here; it gives a house's row, null when the research does not know the house;
 * - null: the tree has no research that knows houses, only a location set by hand counts;
 * - 'unknown': a research whose list is not here (its bridge down, not read yet, another tree than the open one):
 *   a house without a location by hand is not reported (no false leads).
 */
export type HouseResearchOf = ((house: TreeHouse) => HouseResearchFacts | null) | null | 'unknown';

/** The app's source of HouseResearchOf for a tree's data (src/ui/house-state-ui.ts); none: null. */
let houseResearchSource: (data: StromData) => HouseResearchOf = () => null;
/** What that answer is read from: the same value = the same answers (null and 'unknown' stand for themselves). */
let houseResearchStateSource: ((data: StromData) => unknown) | null = null;

export function setHouseResearchSource(source: ((data: StromData) => HouseResearchOf) | null, state: ((data: StromData) => unknown) | null = null): void {
    houseResearchSource = source ?? (() => null);
    houseResearchStateSource = state;
}

/** What the checks of houses read of the research now, for a kept result (src/tree-check.ts): another value = another result. */
export function houseResearchState(data: StromData): unknown {
    try {
        const of = houseResearchSource(data);
        return typeof of === 'function' && houseResearchStateSource ? houseResearchStateSource(data) : of;
    } catch {
        return 'unknown';
    }
}

export interface ValidationOptions {
    /** What the research says of the houses (else the app's source, setHouseResearchSource). */
    houseResearch?: HouseResearchOf;
    /**
     * Only the errors and warnings (a summary that reads their counts, as after an import
     * or before a merge): the checks that give only information (possible duplicates, place
     * spellings, …) are not run at all and no information is kept, so `stats.infos` is 0.
     * The errors and warnings are the same as those of the full check.
     */
    summary?: boolean;
}

export interface ValidationResult {
    valid: boolean;
    issues: ValidationIssue[];
    stats: {
        errors: number;
        warnings: number;
        infos: number;
    };
}

// ==================== VALIDATION FUNCTIONS ====================

/**
 * Run all validation checks on tree data
 */
export function validateTreeData(data: StromData, opts: ValidationOptions = {}): ValidationResult {
    return runToEnd(validateTreeDataSteps(data, opts));
}

/** validateTreeData in steps (src/steps.ts), one per check: the same result. */
export function* validateTreeDataSteps(data: StromData, opts: ValidationOptions = {}): Generator<void, ValidationResult, void> {
    // One pass: the rules of the tree's surnames worked out once, not for every person.
    const pass = surnameRulesInParts(data);
    const steps = checkTreeDataSteps(data, opts);
    for (;;) {
        const r = pass(() => steps.next());
        if (r.done) return r.value;
        yield;
    }
}

function* checkTreeDataSteps(data: StromData, opts: ValidationOptions): Generator<void, ValidationResult, void> {
    const issues: ValidationIssue[] = [];
    let issueId = 0;

    const addIssue = (
        severity: IssueSeverity,
        type: string,
        message: string,
        personIds?: PersonId[],
        partnershipIds?: PartnershipId[],
        detail?: string,
        subject?: string,
        extra?: IssueExtra
    ) => {
        if (opts.summary && severity === 'info') return;
        issues.push({
            id: `issue_${++issueId}`,
            severity,
            type,
            message,
            personIds,
            partnershipIds,
            ...(detail ? { detail } : {}),
            ...(subject ? { subject } : {}),
            ...(extra?.year !== undefined ? { year: extra.year } : {}),
            ...(extra?.field ? { field: extra.field } : {}),
            ...(extra?.shareId ? { shareId: extra.shareId } : {}),
            ...(extra?.participant ? { participant: extra.participant } : {}),
            ...(extra?.marriageOrder ? { marriageOrder: extra.marriageOrder } : {}),
            ...(extra?.houseId ? { houseId: extra.houseId } : {}),
            ...(extra?.houseNumbers ? { houseNumbers: extra.houseNumbers } : {}),
            ...(extra?.factRef ? { factRef: extra.factRef } : {}),
            ...(extra?.houseNumber ? { houseNumber: extra.houseNumber } : {})
        });
    };

    // Run all checks
    checkCycles(data, addIssue);
    yield;
    checkSelfPartnerships(data, addIssue);
    yield;
    checkDuplicatePartnerships(data, addIssue);
    yield;
    checkBidirectionalReferences(data, addIssue);
    yield;
    checkPartnershipConsistency(data, addIssue);
    yield;
    checkOrphanedReferences(data, addIssue);
    yield;
    checkParentCount(data, addIssue);
    yield;
    checkAgePlausibility(data, addIssue);
    yield;
    checkRecordedAges(data, addIssue);
    yield;
    checkGenerationConsistency(data, addIssue);
    yield;
    checkCrossbranchAnomalies(data, addIssue);
    yield;
    checkLifeEvents(data, addIssue);
    yield;
    checkDateConsistency(data, addIssue);
    yield;
    checkAltRecords(data, addIssue);
    yield;
    checkSameNameSiblings(data, addIssue);
    yield;
    checkSiblingsTooClose(data, addIssue);
    yield;
    checkPhotoData(data, addIssue);
    yield;
    checkSourceIntegrity(data, addIssue);
    yield;
    // The checks that give only information: not run for a summary (a tree with many people of
    // one name would otherwise build all their pairs only to count none of them).
    if (!opts.summary) {
        checkPossibleDuplicates(data, addIssue);
        yield;
        checkSurnameAsHusband(data, addIssue);
        yield;
        checkPlaceSpellings(data, addIssue);
        yield;
        checkRecurringGodparents(data, addIssue);
        yield;
    }
    checkSharedCopies(data, addIssue);
    yield;
    if (!opts.summary) {
        checkNameLinks(data, addIssue);
        yield;
        checkSeparateSameEvents(data, addIssue);
        yield;
    }
    checkImportMerges(data, addIssue);
    yield;
    checkMarriageOrders(data, addIssue);
    yield;
    if (!opts.summary) checkLeftoverCouples(data, addIssue);
    yield;
    yield* checkHouses(data, addIssue, () => opts.houseResearch !== undefined ? opts.houseResearch : houseResearchSource(data));
    yield;

    const stats = {
        errors: issues.filter(i => i.severity === 'error').length,
        warnings: issues.filter(i => i.severity === 'warning').length,
        infos: issues.filter(i => i.severity === 'info').length
    };

    return {
        valid: stats.errors === 0,
        issues,
        stats
    };
}

// ==================== CHECK: CYCLES ====================

/**
 * Detect ancestor cycles (person is their own ancestor)
 */
function checkLifeEvents(
    data: StromData,
    addIssue: (s: IssueSeverity, t: string, m: string, p?: PersonId[], pp?: PartnershipId[]) => void
): void {
    for (const person of Object.values(data.persons)) {
        if (!person.events) continue;
        const name = shownNameOrEmpty(person) || person.id;
        for (const ev of person.events) {
            if (ev.type === 'birth' || ev.type === 'death') {
                addIssue('error', 'event-birth-death',
                    `${name}: birth/death belong to the dedicated date fields, not the events list`, [person.id]);
            }
            if (ev.type === 'custom' && !ev.customLabel?.trim()) {
                addIssue('warning', 'event-no-label', `${name}: a custom event has no label`, [person.id]);
            }
            if (ev.date && !parseFlexDate(ev.date)) {
                addIssue('warning', 'event-bad-date', `${name}: an event has an invalid date "${ev.date}"`, [person.id]);
            }
        }
    }
}

function checkCycles(
    data: StromData,
    addIssue: (s: IssueSeverity, t: string, m: string, p?: PersonId[], pp?: PartnershipId[]) => void
): void {
    const cycle = findAncestorCycle(data);
    if (!cycle) return;
    const names = cycle.map(id => getPersonName(data.persons[id])).join(' → ');
    // Only the first cycle found is reported.
    addIssue('error', 'cycle', `Cycle detected: ${names} → ${getPersonName(data.persons[cycle[0]])}`, cycle);
}

/**
 * The first cycle of child → parent links (a person who is their own ancestor), walking from
 * each person in the tree's order: only the people on the cycle, from the one it was entered
 * at; null without one. One iterative walk over the whole tree (each person is left once
 * finished and never walked again), so a very deep line neither repeats work nor exhausts the stack.
 */
export function findAncestorCycle(data: StromData): PersonId[] | null {
    const ON_PATH = 1, DONE = 2;
    const state = new Map<PersonId, number>();
    /** Position of each person on the current path. */
    const pathIndex = new Map<PersonId, number>();
    const path: PersonId[] = [];
    /** The parents of each person on the path, and the next one to walk. */
    const parentsOf: PersonId[][] = [];
    const next: number[] = [];

    const enter = (id: PersonId): void => {
        state.set(id, ON_PATH);
        pathIndex.set(id, path.length);
        path.push(id);
        parentsOf.push(data.persons[id]?.parentIds ?? []);
        next.push(0);
    };

    for (const start of Object.keys(data.persons) as PersonId[]) {
        if (state.has(start)) continue;
        enter(start);
        while (path.length > 0) {
            const top = path.length - 1;
            const parents = parentsOf[top];
            if (next[top] >= parents.length) {
                const done = path.pop()!;
                parentsOf.pop();
                next.pop();
                pathIndex.delete(done);
                state.set(done, DONE);
                continue;
            }
            const parentId = parents[next[top]++];
            const st = state.get(parentId);
            if (st === ON_PATH) return path.slice(pathIndex.get(parentId)!);
            if (st === undefined) enter(parentId);
        }
    }
    return null;
}

// ==================== CHECK: SELF-PARTNERSHIPS ====================

/**
 * Detect partnerships where a person is partnered with themselves
 */
function checkSelfPartnerships(
    data: StromData,
    addIssue: (s: IssueSeverity, t: string, m: string, p?: PersonId[], pp?: PartnershipId[]) => void
): void {
    for (const [partnershipId, partnership] of Object.entries(data.partnerships) as [PartnershipId, Partnership][]) {
        if (partnership.person1Id === partnership.person2Id) {
            const person = data.persons[partnership.person1Id];
            addIssue(
                'error',
                'selfPartnership',
                `Self-partnership: ${getPersonName(person)}`,
                [partnership.person1Id],
                [partnershipId]
            );
        }
    }
}

// ==================== CHECK: DUPLICATE PARTNERSHIPS ====================

/**
 * Detect duplicate partnerships between same two people
 */
function checkDuplicatePartnerships(
    data: StromData,
    addIssue: (s: IssueSeverity, t: string, m: string, p?: PersonId[], pp?: PartnershipId[]) => void
): void {
    const seen = new Map<string, PartnershipId>();

    for (const [partnershipId, partnership] of Object.entries(data.partnerships) as [PartnershipId, Partnership][]) {
        // Create canonical key (sorted IDs)
        const key = [partnership.person1Id, partnership.person2Id].sort().join('|');

        if (seen.has(key)) {
            const existingId = seen.get(key)!;
            const p1 = data.persons[partnership.person1Id];
            const p2 = data.persons[partnership.person2Id];
            addIssue(
                'warning',
                'duplicatePartnership',
                `Duplicate partnership: ${getPersonName(p1)} & ${getPersonName(p2)}`,
                [partnership.person1Id, partnership.person2Id],
                [existingId, partnershipId]
            );
        } else {
            seen.set(key, partnershipId);
        }
    }
}

// ==================== CHECK: BIDIRECTIONAL REFERENCES ====================

/**
 * Check parent-child references are bidirectional
 */
function checkBidirectionalReferences(
    data: StromData,
    addIssue: (s: IssueSeverity, t: string, m: string, p?: PersonId[], pp?: PartnershipId[]) => void
): void {
    for (const [personId, person] of Object.entries(data.persons) as [PersonId, Person][]) {
        // Check each parent
        for (const parentId of person.parentIds) {
            const parent = data.persons[parentId];
            if (parent && !parent.childIds.includes(personId)) {
                addIssue(
                    'error',
                    'missingChildRef',
                    `${getPersonName(person)} has ${getPersonName(parent)} as parent, but parent doesn't list them as child`,
                    [personId, parentId]
                );
            }
        }

        // Check each child
        for (const childId of person.childIds) {
            const child = data.persons[childId];
            if (child && !child.parentIds.includes(personId)) {
                addIssue(
                    'error',
                    'missingParentRef',
                    `${getPersonName(person)} has ${getPersonName(child)} as child, but child doesn't list them as parent`,
                    [personId, childId]
                );
            }
        }
    }
}

// ==================== CHECK: PARTNERSHIP CONSISTENCY ====================

/**
 * Check partnership members have the partnership in their list
 */
function checkPartnershipConsistency(
    data: StromData,
    addIssue: (s: IssueSeverity, t: string, m: string, p?: PersonId[], pp?: PartnershipId[]) => void
): void {
    for (const [partnershipId, partnership] of Object.entries(data.partnerships) as [PartnershipId, Partnership][]) {
        const p1 = data.persons[partnership.person1Id];
        const p2 = data.persons[partnership.person2Id];

        if (p1 && !p1.partnerships.includes(partnershipId)) {
            addIssue(
                'error',
                'missingPartnershipRef',
                `${getPersonName(p1)} doesn't have partnership in their list`,
                [partnership.person1Id],
                [partnershipId]
            );
        }

        if (p2 && !p2.partnerships.includes(partnershipId)) {
            addIssue(
                'error',
                'missingPartnershipRef',
                `${getPersonName(p2)} doesn't have partnership in their list`,
                [partnership.person2Id],
                [partnershipId]
            );
        }

        // Check children in partnership
        for (const childId of partnership.childIds) {
            const child = data.persons[childId];
            if (child) {
                const hasParent1 = child.parentIds.includes(partnership.person1Id);
                const hasParent2 = child.parentIds.includes(partnership.person2Id);
                if (!hasParent1 || !hasParent2) {
                    addIssue(
                        'error',
                        'partnershipChildMismatch',
                        `${getPersonName(child)} is in partnership children but doesn't have both parents in parentIds`,
                        [childId, partnership.person1Id, partnership.person2Id],
                        [partnershipId]
                    );
                }
            }
        }
    }
}

// ==================== CHECK: ORPHANED REFERENCES ====================

/**
 * Check for references to non-existent persons or partnerships
 */
function checkOrphanedReferences(
    data: StromData,
    addIssue: AddIssue
): void {
    const personIds = new Set(Object.keys(data.persons) as PersonId[]);
    const partnershipIds = new Set(Object.keys(data.partnerships) as PartnershipId[]);

    for (const [personId, person] of Object.entries(data.persons) as [PersonId, Person][]) {
        // Check parentIds
        for (const parentId of person.parentIds) {
            if (!personIds.has(parentId)) {
                addIssue(
                    'error',
                    'orphanedParentRef',
                    `${getPersonName(person)} references non-existent parent: ${parentId}`,
                    [personId]
                );
            }
        }

        // Check childIds
        for (const childId of person.childIds) {
            if (!personIds.has(childId)) {
                addIssue(
                    'error',
                    'orphanedChildRef',
                    `${getPersonName(person)} references non-existent child: ${childId}`,
                    [personId]
                );
            }
        }

        // Check partnerships
        for (const partnershipId of person.partnerships) {
            if (!partnershipIds.has(partnershipId)) {
                addIssue(
                    'error',
                    'orphanedPartnershipRef',
                    `${getPersonName(person)} references non-existent partnership: ${partnershipId}`,
                    [personId]
                );
            }
        }

        // Check event participants (godparents / witnesses) linked to a person
        // who no longer exists. A dangling personId is silently skipped by every
        // consumer, so the written name it should have kept is lost invisibly —
        // report it so the user can restore the name or drop the link.
        for (const event of person.events ?? []) {
            for (const part of event.participants ?? []) {
                if (part.personId && !personIds.has(part.personId)) {
                    const eventLabel = event.customLabel?.trim()
                        || strings.events.types[event.type] || event.type;
                    const who = part.name?.trim()
                        || strings.events.roles[part.role] || part.role;
                    addIssue(
                        'error',
                        'orphanedParticipantRef',
                        `${getPersonName(person)} has an event participant referencing a non-existent person: ${part.personId}`,
                        [personId],
                        undefined,
                        strings.treeManager.valOrphanedParticipantDetail(
                            getPersonName(person), eventLabel, who)
                    );
                }
            }
        }
    }

    for (const [partnershipId, partnership] of Object.entries(data.partnerships) as [PartnershipId, Partnership][]) {
        if (!personIds.has(partnership.person1Id)) {
            addIssue(
                'error',
                'orphanedPartnerRef',
                `Partnership ${partnershipId} references non-existent person1: ${partnership.person1Id}`,
                undefined,
                [partnershipId]
            );
        }
        if (!personIds.has(partnership.person2Id)) {
            addIssue(
                'error',
                'orphanedPartnerRef',
                `Partnership ${partnershipId} references non-existent person2: ${partnership.person2Id}`,
                undefined,
                [partnershipId]
            );
        }
        // Wedding witnesses linked to a person who no longer exists (same
        // class as the event participants above; review S6).
        for (const part of partnershipParticipants(partnership)) {
            if (part.personId && !personIds.has(part.personId)) {
                const couple = `${getPersonName(data.persons[partnership.person1Id])} & ${getPersonName(data.persons[partnership.person2Id])}`;
                const who = part.name?.trim()
                    || strings.events.roles[part.role] || part.role;
                addIssue(
                    'error',
                    'orphanedParticipantRef',
                    `Partnership ${partnershipId} has a witness referencing a non-existent person: ${part.personId}`,
                    undefined,
                    [partnershipId],
                    strings.treeManager.valOrphanedParticipantDetail(
                        couple, strings.partnershipStatus[partnership.status] ?? partnership.status, who)
                );
            }
        }
        for (const childId of partnership.childIds) {
            if (!personIds.has(childId)) {
                addIssue(
                    'error',
                    'orphanedPartnershipChildRef',
                    `Partnership ${partnershipId} references non-existent child: ${childId}`,
                    undefined,
                    [partnershipId]
                );
            }
        }
    }
}

// ==================== CHECK: PARENT COUNT ====================

/**
 * Check that no person has more than 2 parents
 */
function checkParentCount(
    data: StromData,
    addIssue: (s: IssueSeverity, t: string, m: string, p?: PersonId[], pp?: PartnershipId[]) => void
): void {
    for (const [personId, person] of Object.entries(data.persons) as [PersonId, Person][]) {
        if (person.parentIds.length > 2) {
            const parentNames = person.parentIds.map(id => getPersonName(data.persons[id])).join(', ');
            addIssue(
                'error',
                'tooManyParents',
                `${getPersonName(person)} has ${person.parentIds.length} parents: ${parentNames}`,
                [personId, ...person.parentIds]
            );
        }
    }
}

// ==================== CHECK: AGE PLAUSIBILITY ====================

/**
 * The years an age between two dates can be (spec 073 §7.6): the exact range
 * on day, month or year dates; an estimate (~) on either side gives the
 * difference of the years as one value; a "before" or "after" date gives no
 * age to judge. Null without both dates or with the end before the start.
 */
function ageSpan(from: FlexDate, to: FlexDate, fromText: string | undefined, toText: string | undefined): { min: number; max: number } | null {
    if (from.qualifier === '<' || from.qualifier === '>' || to.qualifier === '<' || to.qualifier === '>') return null;
    const range = ageRangeBetween(fromText, toText);
    if (range) return range;
    const approx = approxAgeBetween(fromText, toText);
    return approx === null ? null : { min: approx, max: approx };
}

/** "15", "15–16": an age span as the detail line writes it. */
function spanText(span: { min: number; max: number }): string {
    return span.min === span.max ? String(span.min) : `${span.min}–${span.max}`;
}

/** The milder age limits of a mother and a father at a child's birth (spec 073 §7.6). */
const MOTHER_MIN_AGE = 16;
const MOTHER_MAX_AGE = 45;
const FATHER_MIN_AGE = 18;
const FATHER_MAX_AGE = 60;

/**
 * Check birth dates for plausibility (parent should be older than child).
 *
 * Beside the hard limits (a parent under 12 or over 80, only when CERTAIN),
 * a mother under 16 or over 45 and a father under 18 or over 60 are to be
 * checked (spec 073 §7.6, warnings): a biological parent of known sex, the
 * age from both birth dates, reported when at least one end of its range
 * crosses the limit ("15–16" is under 16). A pair already reported by a
 * stricter type (younger than the child, under 12, over 80) gets no milder
 * finding: one mark per cell.
 */
function checkAgePlausibility(data: StromData, addIssue: AddIssue): void {
    const MIN_PARENT_AGE = 12; // Minimum age to be a parent
    const MAX_PARENT_AGE = 80; // Maximum plausible age to have a child

    for (const [personId, person] of Object.entries(data.persons) as [PersonId, Person][]) {
        const childDate = parseFlexDate(person.birthDate);
        if (!childDate) continue;
        const childRange = monthRange(childDate);

        for (const parentId of person.parentIds) {
            const parent = data.persons[parentId];
            if (!parent) continue;

            const parentDate = parseFlexDate(parent.birthDate);
            if (!parentDate) continue;
            const parentRange = monthRange(parentDate);

            // Qualifiers and ranges widen each date (see monthRange): only a
            // CERTAIN violation is reported — '~1850' vs '~1848' is not an
            // error (review S7).
            const childBirth = childDate.year;
            const parentBirth = parentDate.year;
            const ageAtBirth = childBirth - parentBirth;
            const maxAgeYears = (childRange.max - parentRange.min) / 12;
            const minAgeYears = (childRange.min - parentRange.max) / 12;

            if (childRange.max < parentRange.min) {
                addIssue(
                    'error',
                    'parentYoungerThanChild',
                    `${getPersonName(parent)} (${parentBirth}) is younger than their child ${getPersonName(person)} (${childBirth})`,
                    [parentId, personId]
                );
            } else if (maxAgeYears < MIN_PARENT_AGE) {
                addIssue(
                    'warning',
                    'parentTooYoung',
                    `${getPersonName(parent)} was only ${ageAtBirth} when ${getPersonName(person)} was born`,
                    [parentId, personId]
                );
            } else if (minAgeYears > MAX_PARENT_AGE) {
                addIssue(
                    'warning',
                    'parentTooOld',
                    `${getPersonName(parent)} was ${ageAtBirth} when ${getPersonName(person)} was born`,
                    [parentId, personId]
                );
            } else {
                checkParentAgeLimits(person, parent, parentDate, childDate, addIssue);
            }
        }
    }
}

/** The milder limits of checkAgePlausibility for one parent and child. */
function checkParentAgeLimits(child: Person, parent: Person, parentDate: FlexDate, childDate: FlexDate, addIssue: AddIssue): void {
    if (parent.gender !== 'female' && parent.gender !== 'male') return;
    if ((child.parentRelTypes?.[parent.id] ?? 'biological') !== 'biological') return;
    const span = ageSpan(parentDate, childDate, parent.birthDate, child.birthDate);
    if (!span) return;
    const mother = parent.gender === 'female';
    const min = mother ? MOTHER_MIN_AGE : FATHER_MIN_AGE;
    const max = mother ? MOTHER_MAX_AGE : FATHER_MAX_AGE;
    let type: string | null = null;
    let message = '';
    if (span.min < min) {
        type = mother ? 'motherTooYoung16' : 'fatherTooYoung18';
        message = `${getPersonName(parent)} was under ${min} when ${getPersonName(child)} was born`;
    } else if (span.max > max) {
        type = mother ? 'motherTooOld45' : 'fatherTooOld60';
        message = `${getPersonName(parent)} was over ${max} when ${getPersonName(child)} was born`;
    }
    if (!type) return;
    addIssue('warning', type, message, [parent.id, child.id], undefined,
        `* ${parent.birthDate} → * ${child.birthDate}: ${spanText(span)}`, undefined, { field: 'birth' });
}

/**
 * A recorded age more than two years off the one the dates give (spec 073
 * §7.6, a warning): the age at the wedding (Partnership.ages), at the death
 * (deathAge) and at the birth (birthAge), each against the birth date.
 * A word ("infant"), an age with a qualifier or one that cannot be read is
 * not compared (recordedAgeGap).
 */
function checkRecordedAges(data: StromData, addIssue: AddIssue): void {
    const SLACK_YEARS = 2;
    const report = (p: Person, field: 'birth' | 'death' | 'wedding', recorded: string, event: string,
        mark: string, partnershipId?: PartnershipId) => {
        const gap = recordedAgeGap(recorded, p.birthDate, event);
        if (gap === null || gap <= SLACK_YEARS) return;
        const span = ageRangeBetween(p.birthDate, event)!;
        const eventDate = parseFlexDate(event);
        addIssue('warning', 'recordedAgeMismatch',
            `${getPersonName(p)}: the recorded age differs by ${gap} years from the dates`,
            [p.id], partnershipId ? [partnershipId] : undefined,
            `${mark} ${event}: ${recorded.trim()} ≠ ${spanText(span)}`, undefined,
            { field, ...(field === 'wedding' && eventDate ? { year: earliestYear(eventDate) } : {}) });
    };
    for (const p of Object.values(data.persons)) {
        if (!p.birthDate) continue;
        if (p.birthAge) report(p, 'birth', p.birthAge, p.birthDate, '*');
        if (p.deathAge && p.deathDate) report(p, 'death', p.deathAge, p.deathDate, '†');
    }
    for (const [partnershipId, u] of Object.entries(data.partnerships) as [PartnershipId, Partnership][]) {
        if (!u.ages || !u.startDate) continue;
        for (const id of [u.person1Id, u.person2Id]) {
            const p = data.persons[id];
            const recorded = u.ages[id];
            if (p?.birthDate && recorded) report(p, 'wedding', recorded, u.startDate, '⚭', partnershipId);
        }
    }
}

// ==================== CHECK: GENERATION CONSISTENCY ====================

/**
 * Check that a person doesn't appear at multiple generations
 * This catches cases where someone is incorrectly linked as both ancestor and descendant
 */
function checkGenerationConsistency(
    data: StromData,
    addIssue: (s: IssueSeverity, t: string, m: string, p?: PersonId[], pp?: PartnershipId[]) => void
): void {
    // Every group of linked people, each from a stable first person (the first by id with
    // parents, else the first by id), so the order of the persons changes nothing.
    // Each person is reported once.
    const personIds = (Object.keys(data.persons) as PersonId[]).sort();
    if (personIds.length === 0) return;
    const starts = [
        ...personIds.filter(id => data.persons[id].parentIds.length > 0),
        ...personIds.filter(id => data.persons[id].parentIds.length === 0),
    ];

    const generations = new Map<PersonId, number>();
    const reported = new Set<PersonId>();

    for (const refPerson of starts) {
        if (generations.has(refPerson)) continue;
        const queue: Array<{ id: PersonId; gen: number }> = [{ id: refPerson, gen: 0 }];
        for (let head = 0; head < queue.length; head++) {
            const { id, gen } = queue[head];
            const existingGen = generations.get(id);
            if (existingGen !== undefined) {
                // Check if generation is different
                if (existingGen !== gen && !reported.has(id)) {
                    reported.add(id);
                    const person = data.persons[id];
                    addIssue(
                        'error',
                        'generationConflict',
                        `${getPersonName(person)} appears at multiple generations (${existingGen} and ${gen}) - possible incorrect link`,
                        [id]
                    );
                }
                continue;
            }

            generations.set(id, gen);

            const person = data.persons[id];
            if (!person) continue;

            // Parents are one generation up
            for (const parentId of person.parentIds) {
                queue.push({ id: parentId, gen: gen - 1 });
            }

            // Children are one generation down
            for (const childId of person.childIds) {
                queue.push({ id: childId, gen: gen + 1 });
            }

            // Partners are same generation
            for (const partnershipId of person.partnerships) {
                const partnership = data.partnerships[partnershipId];
                if (partnership) {
                    const partnerId = partnership.person1Id === id ? partnership.person2Id : partnership.person1Id;
                    queue.push({ id: partnerId, gen: gen });
                }
            }
        }
    }
}

// ==================== CHECK: CROSS-BRANCH ANOMALIES ====================

/**
 * Detect unusual cross-branch connections that might indicate errors
 * - Person who is both parent and partner of another
 * - Sibling who is also a parent/child
 */
function checkCrossbranchAnomalies(
    data: StromData,
    addIssue: (s: IssueSeverity, t: string, m: string, p?: PersonId[], pp?: PartnershipId[]) => void
): void {
    for (const [personId, person] of Object.entries(data.persons) as [PersonId, Person][]) {
        // Get all partners
        const partnerIds = new Set<PersonId>();
        for (const partnershipId of person.partnerships) {
            const partnership = data.partnerships[partnershipId];
            if (partnership) {
                const partnerId = partnership.person1Id === personId
                    ? partnership.person2Id
                    : partnership.person1Id;
                partnerIds.add(partnerId);
            }
        }

        // Check if any partner is also a parent or child
        for (const partnerId of partnerIds) {
            if (person.parentIds.includes(partnerId)) {
                const partner = data.persons[partnerId];
                addIssue(
                    'error',
                    'partnerIsParent',
                    `${getPersonName(person)} has ${getPersonName(partner)} as both partner and parent`,
                    [personId, partnerId]
                );
            }
            if (person.childIds.includes(partnerId)) {
                const partner = data.persons[partnerId];
                addIssue(
                    'error',
                    'partnerIsChild',
                    `${getPersonName(person)} has ${getPersonName(partner)} as both partner and child`,
                    [personId, partnerId]
                );
            }
        }

        // Get siblings (people with same parents)
        const siblings = new Set<PersonId>();
        for (const parentId of person.parentIds) {
            const parent = data.persons[parentId];
            if (parent) {
                for (const siblingId of parent.childIds) {
                    if (siblingId !== personId) {
                        siblings.add(siblingId);
                    }
                }
            }
        }

        // Check if any sibling is also a parent or child
        for (const siblingId of siblings) {
            if (person.parentIds.includes(siblingId)) {
                const sibling = data.persons[siblingId];
                addIssue(
                    'error',
                    'siblingIsParent',
                    `${getPersonName(person)} has ${getPersonName(sibling)} as both sibling and parent`,
                    [personId, siblingId]
                );
            }
            if (person.childIds.includes(siblingId)) {
                const sibling = data.persons[siblingId];
                addIssue(
                    'error',
                    'siblingIsChild',
                    `${getPersonName(person)} has ${getPersonName(sibling)} as both sibling and child`,
                    [personId, siblingId]
                );
            }
        }
    }
}

// ==================== MEDIA DATA URLS ====================

const SAFE_IMAGE_DATA_URL = /^data:image\/(jpeg|png|webp|gif);base64,/i;
const SAFE_PDF_DATA_URL = /^data:application\/pdf;base64,/i;

/**
 * A pooled image's reference (`\u0000sm:<id>`, media-pool.ts) stands where a
 * data URL may: exactly as the pool writes one, naming an image of this
 * browser's own pool (image-meta.ts isOwnImage: the catalog has it, or a
 * tree record or backup read from this browser's storage names it), and —
 * when the catalog knows the image — of a type the place allows (the same
 * test as for a data URL, on the data URL's head).
 *
 * The one load sanitizer (migrateData) runs on this browser's own trees and
 * on every file from elsewhere alike, so where it is called cannot tell them
 * apart; what the reference names can. A file from elsewhere (JSON, GEDCOM,
 * HTML) carries data URLs, never references: one that does was crafted, and
 * the image it names is not in this pool, so it goes like any unsafe
 * payload. One naming an image this pool holds can only show a picture
 * already here, of a type allowed at its place.
 */
function isSafePoolRef(value: string, ...allowed: RegExp[]): boolean {
    if (!isPoolRef(value) || !isOwnImage(value)) return false;
    const meta = imageMetaOf(value);
    return !meta || allowed.some(re => re.test(meta.head));
}

/** A person photo must be a base64 JPEG/PNG/WebP/GIF data URL (or an own pooled one, isSafePoolRef). */
export function isSafePhotoDataUrl(url: string): boolean {
    return SAFE_IMAGE_DATA_URL.test(url) || isSafePoolRef(url, SAFE_IMAGE_DATA_URL);
}

/**
 * The picture of an attachment held only as its original (a page icon, 163
 * bytes). Older apps (3.8.x) drop an attachment whose data is not an image or
 * a PDF when they load a tree; with this one they keep it — and the original's
 * hash with it — when they save a tree 3.9 wrote. Never shown here.
 */
export const ORIGINAL_ONLY_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAAaklEQVR42u3YsQ2AMAwEwOw/AGuwGDtAQRsky2Aw0n3h+qT/NBlbswwgICCgyyzhvAfaA7lpKgGdtxcobSoE5Uy1oISpatTpd/c8aEoEAmoPWgNRGZBRqwzIqFUGBAT0PSgdP2hAQED/AR2hzcxJL1f+tQAAAABJRU5ErkJggg==';

/** An attachment held only as its original by the research: no data of its own here, the file named by its hash. */
export function isOriginalOnlyAttachment(att: { dataUrl?: unknown; originalOnly?: unknown; original?: { sha256?: unknown } }): boolean {
    return att.originalOnly === true && (att.dataUrl === '' || att.dataUrl === ORIGINAL_ONLY_DATA_URL)
        && typeof att.original?.sha256 === 'string' && /^[0-9a-f]{64}$/.test(att.original.sha256);
}

/** An attachment may also be a base64 PDF — nothing else (no HTML, SVG, script); a pooled one alike. */
export function isSafeAttachmentDataUrl(url: string): boolean {
    return SAFE_IMAGE_DATA_URL.test(url) || SAFE_PDF_DATA_URL.test(url) || isSafePoolRef(url, SAFE_IMAGE_DATA_URL, SAFE_PDF_DATA_URL);
}

/** A source excerpt is a crop — a raster image only (a pooled one alike). */
export function isSafeExcerptDataUrl(url: string): boolean {
    return SAFE_IMAGE_DATA_URL.test(url) || isSafePoolRef(url, SAFE_IMAGE_DATA_URL);
}

/**
 * A link a user or an imported file put on a source, made safe to render as
 * an href: only absolute http(s) URLs pass. Anything else — javascript:,
 * data:, a relative path — returns null and is shown as plain text, if at all.
 */
export function safeHttpUrl(url: string | undefined | null): string | null {
    if (!url) return null;
    const trimmed = url.trim();
    if (!/^https?:\/\//i.test(trimmed)) return null;
    try {
        const parsed = new URL(trimmed);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
    } catch {
        return null;
    }
}

/**
 * A web address as people write it, made safe to render as an href: an
 * absolute http(s) URL as safeHttpUrl, and an address without its scheme
 * ("www.archiv.cz/kniha", "matriky.example.org/12") as https. Anything else —
 * another scheme, text with spaces, a bare word — returns null.
 */
export function safeWebUrl(url: string | undefined | null): string | null {
    const trimmed = (url ?? '').trim();
    if (!trimmed) return null;
    // A scheme ("javascript:", "ftp:"); a host's port ("archiv.cz:8080") is not one.
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(trimmed)) return safeHttpUrl(trimmed);
    // A host with a dot and a letter top-level domain, then a path, a query or nothing.
    if (!/^[^\s/?#:@.]+(?:\.[^\s/?#:@.]+)*\.[\p{L}]{2,}(?::\d{1,5})?(?:[/?#]\S*)?$/u.test(trimmed)) return null;
    return safeHttpUrl(`https://${trimmed}`);
}

/**
 * Drop photos and attachments whose payload is not an allowed data URL
 * (e.g. data:text/html from a crafted file — it would open with the app's
 * origin). Mutates `data`; returns how many were dropped. Run on load, so
 * such payloads never reach storage or the DOM. The stand-in of an image
 * still on its way (pendingImageUrl, spec 116) is never data: one that got
 * stored goes too.
 */
export function stripUnsafeMediaDataUrls(data: StromData): number {
    let dropped = 0;
    for (const person of Object.values(data.persons ?? {}) as Person[]) {
        if (!person || typeof person !== 'object') continue;
        if (person.photo !== undefined && (typeof person.photo !== 'string' || !isSafePhotoDataUrl(person.photo) || isPendingImageUrl(person.photo))) {
            delete person.photo;
            dropped++;
        }
    }
    // The tree's files (data v24): an image or a PDF, or a file held as its original only.
    dropped += filterMedia(data, att =>
        !!att && typeof att.dataUrl === 'string' && !isPendingImageUrl(att.dataUrl) && (isSafeAttachmentDataUrl(att.dataUrl) || isOriginalOnlyAttachment(att)));
    // Held as an original only: the page icon as its data, so an older app keeps it (see ORIGINAL_ONLY_DATA_URL).
    for (const att of allMedia(data)) if (att.dataUrl === '' && isOriginalOnlyAttachment(att)) att.dataUrl = ORIGINAL_ONLY_DATA_URL;
    // The couple's photo (spec 107): the same rule as a person's.
    for (const union of Object.values(data.partnerships ?? {}) as Partnership[]) {
        if (!union || typeof union !== 'object') continue;
        if (union.photo !== undefined && (typeof union.photo !== 'string' || !isSafePhotoDataUrl(union.photo) || isPendingImageUrl(union.photo))) {
            delete union.photo;
            delete union.photoOriginalName;
            delete union.photoDate;
            delete union.photoOriginal;
            dropped++;
        }
    }
    // Source excerpts: raster crops only. A region outside the image is
    // meaningless (and would break re-cropping), so it goes too.
    for (const src of Object.values(data.sources ?? {}) as Source[]) {
        if (!src || typeof src !== 'object' || !Array.isArray(src.excerpts)) continue;
        const kept = src.excerpts.filter(exc =>
            exc && typeof exc.dataUrl === 'string' && isSafeExcerptDataUrl(exc.dataUrl) && !isPendingImageUrl(exc.dataUrl));
        dropped += src.excerpts.length - kept.length;
        for (const exc of kept) {
            if (exc.region !== undefined && !isValidRegion(exc.region)) delete exc.region;
        }
        if (kept.length > 0) src.excerpts = kept;
        else delete src.excerpts;
    }
    return dropped;
}

/**
 * The original of each portrait (Person.photoSource, spec 107) brought in
 * line on load; one that breaks a rule goes, the portrait stays:
 * - exactly one of attachmentId / partnershipId, a valid region (its
 *   centre on the image; the frame may reach past the edge), quarter
 *   turns 1–3, an angle within ±45° and mirror only as true;
 * - the attachment is the person's own (not one held as an original only),
 *   the union is one of the person's and has a photo;
 * - the region is a square in the original's pixels within 1 % (checked
 *   when the image's size can be read from its header).
 * Mutates `data`; returns how many went.
 */
export function cleanPortraitSources(data: StromData): number {
    let dropped = 0;
    for (const person of Object.values(data.persons ?? {}) as Person[]) {
        if (!person || typeof person !== 'object' || person.photoSource === undefined) continue;
        if (portraitSourceHolds(data, person)) continue;
        delete person.photoSource;
        dropped++;
    }
    return dropped;
}

/**
 * A crop held without its original (Person.photoCropHeld, spec 168 U3)
 * stays only beside a portrait and without a photoSource, well-formed, its
 * union (if any) one of the person's. Mutates `data`; returns how many went.
 */
export function cleanHeldPortraitCrops(data: StromData): number {
    let dropped = 0;
    for (const person of Object.values(data.persons ?? {}) as Person[]) {
        if (!person || typeof person !== 'object' || person.photoCropHeld === undefined) continue;
        if (heldPortraitCropHolds(data, person)) continue;
        delete person.photoCropHeld;
        dropped++;
    }
    return dropped;
}

/** The person's held crop (photoCropHeld) holds in `data`, by the rules of cleanHeldPortraitCrops. */
export function heldPortraitCropHolds(data: StromData, person: Person): boolean {
    const held = person.photoCropHeld as unknown;
    if (!person.photo || person.photoSource || !isHeldPortraitCropShape(held)) return false;
    if (!held.partnershipId) return true;
    const union = data.partnerships?.[held.partnershipId];
    return !!union && (union.person1Id === person.id || union.person2Id === person.id);
}

/** The person's portrait source (photoSource) holds in `data`, by the rules of cleanPortraitSources. */
export function portraitSourceHolds(data: StromData, person: Person): boolean {
    const src = person.photoSource as unknown;
    let image: string | undefined;
    if (person.photo && isPortraitSourceShape(src)) {
        if (src.attachmentId) {
            const att = personMediaById(data, person.id, src.attachmentId);
            if (att && !isOriginalOnlyAttachment(att) && isSafeExcerptDataUrl(att.dataUrl)) image = att.dataUrl;
        } else if (src.partnershipId) {
            const union = data.partnerships?.[src.partnershipId];
            if (union?.photo && (union.person1Id === person.id || union.person2Id === person.id)) image = union.photo;
        }
    }
    const size = image ? dataUrlImageSize(image) : null;
    return !!image && (!size || isPortraitRegionSquare((src as PortraitSource).region, size.w, size.h, (src as PortraitSource).quarterTurns));
}

/**
 * Drop every pooled image reference — or text that starts like one — that
 * stands where no image may: anywhere but the places of image-places.ts
 * (a house's are checked by houses.ts sanitizeHouseUserData, the others by
 * stripUnsafeMediaDataUrls). Text no person writes (it starts with NUL): a
 * forged or stray reference, which must not turn into a picture where text
 * belongs once images are put back. A reference inside longer text is only
 * text and stays. Run last on load (migrateData), over everything kept.
 * Mutates `data`; returns how many went.
 */
export function dropStrayPoolRefs(data: StromData): number {
    // The places an image may be (built only once a reference is met: almost never).
    let places: Map<object, Set<string>> | null = null;
    const imageKeysOf = (holder: object): ReadonlySet<string> | undefined => {
        if (!places) {
            const all = places = new Map<object, Set<string>>();
            forEachImagePlace(data, (h, key) => { const keys = all.get(h); if (keys) keys.add(key); else all.set(h, new Set([key])); });
        }
        return places.get(holder);
    };
    let dropped = 0;
    // Tree data is a tree (it comes from JSON): no object is met twice on one path. Deeper than
    // any tree goes (64 levels) is not walked, so a crafted file cannot exhaust the stack.
    const walk = (value: object, depth: number): void => {
        if (depth > 64) return;
        if (Array.isArray(value)) {
            for (let i = value.length - 1; i >= 0; i--) {
                const v: unknown = value[i];
                if (typeof v === 'string') {
                    if (v.charCodeAt(0) === 0 && looksLikePoolRef(v)) { value.splice(i, 1); dropped++; }
                } else if (v && typeof v === 'object') walk(v, depth + 1);
            }
            return;
        }
        const obj = value as Record<string, unknown>;
        let own: ReadonlySet<string> | undefined | null = null;
        for (const key in obj) {
            const v = obj[key];
            if (typeof v === 'string') {
                if (v.charCodeAt(0) !== 0 || !looksLikePoolRef(v)) continue;
                if (own === null) own = imageKeysOf(value);
                if (!own?.has(key)) { delete obj[key]; dropped++; }
            } else if (v && typeof v === 'object') walk(v, depth + 1);
        }
    };
    walk(data, 0);
    return dropped;
}

/** An excerpt's crop region in fractions of the image: inside 0–1 with a positive size (a portrait's: isPortraitRegionShape). */
function isValidRegion(r: unknown): boolean {
    if (!r || typeof r !== 'object') return false;
    const { x, y, w, h } = r as Record<string, unknown>;
    if (![x, y, w, h].every(v => typeof v === 'number' && Number.isFinite(v))) return false;
    const [nx, ny, nw, nh] = [x, y, w, h] as number[];
    return nx >= 0 && ny >= 0 && nw > 0 && nh > 0 && nx + nw <= 1.0001 && ny + nh <= 1.0001;
}

/** Warn about photos whose payload is not an allowed image data URL. */
function checkPhotoData(data: StromData, addIssue: AddIssue): void {
    for (const [personId, person] of Object.entries(data.persons) as [PersonId, Person][]) {
        if (person.photo && !isSafePhotoDataUrl(person.photo)) {
            addIssue('warning', 'photoUnsafeData',
                `${getPersonName(person)}: photo is not a JPEG/PNG/WebP/GIF image`,
                [personId]);
        }
    }
    for (const [unionId, union] of Object.entries(data.partnerships) as [PartnershipId, Partnership][]) {
        if (union.photo && !isSafePhotoDataUrl(union.photo)) {
            addIssue('warning', 'photoUnsafeData',
                `Union ${unionId}: photo is not a JPEG/PNG/WebP/GIF image`,
                [union.person1Id, union.person2Id], [unionId]);
        }
    }
}

// ==================== CHECK: ORDER OF MARRIAGES (spec 152 §4) ====================

/**
 * A person whose marriages were put in an order by hand that goes against
 * their dates (marriageOrderClash): one warning per person, however many
 * pairs are out of order, with the first pair's unions and its detail
 * ("3. Anna Kmínková (children from 1879) after 2. Terezie Jeřabinová (⚭ 1885)").
 * Nothing to repair: the order was chosen; "By dates" is in the editor.
 */
function checkMarriageOrders(data: StromData, addIssue: AddIssue): void {
    for (const person of Object.values(data.persons)) {
        if (person?.marriageOrderManual !== true) continue;
        const { pairs } = marriageOrderClash(data, person.id);
        if (pairs.length === 0) continue;
        addIssue('warning', 'marriageOrderClash', strings.validation.marriageOrderClash(getPersonName(person)),
            [person.id], [...pairs[0]], marriageClashText(data, person.id), undefined,
            { marriageOrder: marriageOrder(data, person.id) });
    }
}

// ==================== CHECK: DATE CONSISTENCY ====================

type IssueExtra = Pick<ValidationIssue, 'year' | 'field' | 'shareId' | 'participant' | 'marriageOrder'
    | 'houseId' | 'houseNumbers' | 'factRef' | 'houseNumber'>;

type AddIssue = (
    s: IssueSeverity, t: string, m: string,
    p?: PersonId[], pp?: PartnershipId[], detail?: string, subject?: string,
    extra?: IssueExtra
) => void;

/**
 * Month-scale interval [min,max] a flex date can cover, including slack for
 * its qualifier (~ about, < before, > after) and missing month precision.
 * All certainty comparisons work on these intervals so approximate dates
 * never produce false positives.
 */
function monthRange(d: FlexDate): { min: number; max: number } {
    let min = d.year * 12 + ((d.month ?? 1) - 1);
    let max = d.year * 12 + ((d.month ?? 12) - 1);
    // A range ('1900..1910') reaches to its END bound, not just its start.
    if (d.end) {
        const endMax = d.end.year * 12 + ((d.end.month ?? 12) - 1);
        const endMin = d.end.year * 12 + ((d.end.month ?? 1) - 1);
        max = Math.max(max, endMax);
        min = Math.min(min, endMin);
    }
    if (d.qualifier === '~') { min -= 24; max += 24; }
    if (d.qualifier === '<') min -= 240;
    if (d.qualifier === '>') max += 240;
    return { min, max };
}

/** True when `a` is CERTAINLY at least `gapMonths` before `b`, even reading both dates as loosely as their precision allows. */
function certainlyBefore(a: FlexDate | null, b: FlexDate | null, gapMonths = 0): boolean {
    if (!a || !b) return false;
    return monthRange(a).max + gapMonths < monthRange(b).min;
}

/**
 * A person's events that come after the death by their nature: burial,
 * cremation, exhumation (spec 196 K5.1), probate and the will (read and proved
 * after it). The research's `strom check` after-death warning leaves out the
 * same (BURI, CREM, PROB, WILL, and EVEN with the exhumation's TYPE), so both
 * report the same events.
 */
export const AFTER_DEATH_EVENT_TYPES: ReadonlySet<string> = new Set(['burial', 'cremation', 'exhumation', 'probate', 'will']);

/** The earliest year a date can mean: "~1861" → 1861, "1860..1862" → 1860. */
function earliestYear(d: FlexDate): number {
    return Math.min(d.year, d.end?.year ?? d.year);
}

/**
 * Checks over dated facts: events vs the person's lifespan, weddings vs both
 * partners' lifespans (incl. child marriages), children born after a parent's
 * death, death before birth, implausible lifespans and extreme partner age
 * gaps. Only CERTAIN violations are reported (see monthRange).
 */
function checkDateConsistency(data: StromData, addIssue: AddIssue): void {
    const MAX_LIFESPAN_YEARS = 115;
    const CHILD_MARRIAGE_YEARS = 14;
    const MARRIAGE_MIN_YEARS = 16;
    const PARTNER_AGE_GAP_YEARS = 40;
    const POSTHUMOUS_FATHER_MONTHS = 10; // conception before death + gestation

    for (const [personId, person] of Object.entries(data.persons) as [PersonId, Person][]) {
        const name = getPersonName(person);
        const birth = parseFlexDate(person.birthDate);
        const death = parseFlexDate(person.deathDate);

        if (certainlyBefore(death, birth)) {
            addIssue('error', 'deathBeforeBirth', `${name}: death date is before birth date`,
                [personId], undefined, `† ${person.deathDate} < * ${person.birthDate}`);
        } else if (birth && death) {
            const certainYears = (monthRange(death).min - monthRange(birth).max) / 12;
            if (certainYears > MAX_LIFESPAN_YEARS) {
                addIssue('warning', 'implausibleLifespan', `${name}: lifespan over ${MAX_LIFESPAN_YEARS} years`,
                    [personId], undefined, `* ${person.birthDate} – † ${person.deathDate}`);
            }
        }

        for (const ev of person.events ?? []) {
            const evDate = parseFlexDate(ev.date);
            if (!evDate) continue;
            const label = ev.type === 'custom' ? (ev.customLabel?.trim() || 'custom') : ev.type;
            // An alternative record of the birth or death (spec 196 K1.1) is told by
            // altBirthDiffers / altDeathDiffers, not as an event out of the lifespan
            // (the research reads it as a second BIRT / DEAT, never after the death).
            const alt = altRecordOf(ev);
            if (alt !== 'birth' && certainlyBefore(evDate, birth)) {
                addIssue('warning', 'eventBeforeBirth', `${name}: event dated before birth`,
                    [personId], undefined, `${label} ${ev.date} < * ${person.birthDate}`, undefined, { field: ev.type });
            }
            // Burial, cremation, exhumation, probate and a will's reading
            // naturally come after death; anything else is suspicious.
            if (alt !== 'death' && !AFTER_DEATH_EVENT_TYPES.has(ev.type) && certainlyBefore(death, evDate)) {
                addIssue('warning', 'eventAfterDeath', `${name}: event dated after death`,
                    [personId], undefined, `${label} ${ev.date} > † ${person.deathDate}`,
                    undefined, { year: earliestYear(evDate), field: ev.type });
            }
        }

        // Child born after a parent's death (biological parents only —
        // adoptive/step/foster links have no biological timing constraint).
        if (birth) {
            for (const parentId of person.parentIds) {
                const parent = data.persons[parentId];
                if (!parent || !parent.deathDate) continue;
                const relType = person.parentRelTypes?.[parentId] ?? 'biological';
                if (relType !== 'biological') continue;
                const parentDeath = parseFlexDate(parent.deathDate);
                if (parent.gender === 'female') {
                    // One month of slack for death in childbirth.
                    if (certainlyBefore(parentDeath, birth, 1)) {
                        addIssue('error', 'childAfterMotherDeath',
                            `${name}: born after the death of mother ${getPersonName(parent)}`,
                            [personId, parentId], undefined, `* ${person.birthDate} > † ${parent.deathDate}`);
                    }
                } else if (certainlyBefore(parentDeath, birth, POSTHUMOUS_FATHER_MONTHS)) {
                    // A parent of unknown sex: the father's slack (the milder rule), said of a parent.
                    const father = parent.gender === 'male';
                    addIssue('warning', father ? 'childAfterFatherDeath' : 'childAfterParentDeath',
                        `${name}: born more than ${POSTHUMOUS_FATHER_MONTHS} months after the death of ${father ? 'father' : 'parent'} ${getPersonName(parent)}`,
                        [personId, parentId], undefined, `* ${person.birthDate} > † ${parent.deathDate}`);
                }
            }
        }
    }

    for (const [partnershipId, partnership] of Object.entries(data.partnerships) as [PartnershipId, Partnership][]) {
        const p1 = data.persons[partnership.person1Id];
        const p2 = data.persons[partnership.person2Id];
        const wedding = parseFlexDate(partnership.startDate);

        if (wedding) {
            for (const p of [p1, p2]) {
                if (!p) continue;
                const birth = parseFlexDate(p.birthDate);
                const death = parseFlexDate(p.deathDate);
                if (certainlyBefore(wedding, birth)) {
                    addIssue('error', 'weddingBeforeBirth',
                        `${getPersonName(p)}: wedding dated before birth`,
                        [p.id], [partnershipId], `⚭ ${partnership.startDate} < * ${p.birthDate}`,
                        undefined, { field: 'wedding' });
                } else if (birth) {
                    const maxAgeYears = (monthRange(wedding).max - monthRange(birth).min) / 12;
                    const span = ageSpan(birth, wedding, p.birthDate, partnership.startDate);
                    if (maxAgeYears < CHILD_MARRIAGE_YEARS) {
                        addIssue('warning', 'childMarriage',
                            `${getPersonName(p)}: married before the age of ${CHILD_MARRIAGE_YEARS}`,
                            [p.id], [partnershipId], `⚭ ${partnership.startDate}, * ${p.birthDate}`,
                            undefined, { field: 'wedding' });
                    } else if (span && span.min < MARRIAGE_MIN_YEARS) {
                        // The milder limit (spec 073 §7.6): one end of the age's range is enough.
                        addIssue('warning', 'marriageUnder16',
                            `${getPersonName(p)}: married under the age of ${MARRIAGE_MIN_YEARS}`,
                            [p.id], [partnershipId], `⚭ ${partnership.startDate}, * ${p.birthDate}: ${spanText(span)}`,
                            undefined, { year: earliestYear(wedding), field: 'wedding' });
                    }
                }
                if (certainlyBefore(death, wedding)) {
                    addIssue('warning', 'weddingAfterDeath',
                        `${getPersonName(p)}: wedding dated after death`,
                        [p.id], [partnershipId], `⚭ ${partnership.startDate} > † ${p.deathDate}`,
                        undefined, { year: earliestYear(wedding), field: 'wedding' });
                }
            }
        }

        // Extreme age difference between partners (informational).
        const b1 = p1 ? parseFlexDate(p1.birthDate) : null;
        const b2 = p2 ? parseFlexDate(p2.birthDate) : null;
        if (b1 && b2) {
            const r1 = monthRange(b1), r2 = monthRange(b2);
            const certainGapYears = Math.max(r1.min - r2.max, r2.min - r1.max) / 12;
            if (certainGapYears >= PARTNER_AGE_GAP_YEARS) {
                addIssue('info', 'partnerAgeGap',
                    `${getPersonName(p1)} & ${getPersonName(p2)}: over ${PARTNER_AGE_GAP_YEARS} years apart`,
                    [partnership.person1Id, partnership.person2Id], [partnershipId],
                    `* ${p1!.birthDate} / * ${p2!.birthDate}`);
            }
        }
    }
}

// ==================== CHECK: SOURCE & ATTACHMENT INTEGRITY ====================

/**
 * Citations must point to sources that exist in the per-tree catalog, and
 * attachments must actually carry data (a broken import/merge can leave both).
 */
function checkSourceIntegrity(data: StromData, addIssue: AddIssue): void {
    const sourceIds = new Set(Object.keys(data.sources ?? {}));
    const missing = (ids?: string[]) => (ids ?? []).filter(id => !sourceIds.has(id));
    const files = personMediaIndex(data);

    for (const partnership of Object.values(data.partnerships)) {
        for (const id of missing(partnershipSourceIds(partnership))) {
            addIssue('warning', 'citationMissingSource',
                `partnership citation points to a source that no longer exists`,
                [partnership.person1Id, partnership.person2Id], undefined, id);
        }
    }

    for (const [personId, person] of Object.entries(data.persons) as [PersonId, Person][]) {
        const name = getPersonName(person);

        for (const id of missing(personSourceIds(person))) {
            addIssue('warning', 'citationMissingSource',
                `${name}: citation points to a source that no longer exists`,
                [personId], undefined, id);
        }
        for (const ev of person.events ?? []) {
            const label = ev.type === 'custom' ? (ev.customLabel?.trim() || 'custom') : ev.type;
            for (const id of missing(ev.sourceIds)) {
                addIssue('warning', 'citationMissingSource',
                    `${name}: event citation points to a source that no longer exists`,
                    [personId], undefined, `${label}: ${id}`);
            }
        }
        for (const att of files.get(personId) ?? []) {
            const attSource = mediaSourceId(att);
            if (attSource && !sourceIds.has(attSource)) {
                addIssue('warning', 'citationMissingSource',
                    `${name}: attachment links a source that no longer exists`,
                    [personId], undefined, att.name);
            }
            // Only an image or a PDF payload is usable (and safe to open).
            if (!isOriginalOnlyAttachment(att) && (!att.dataUrl || !isSafeAttachmentDataUrl(att.dataUrl) || att.dataUrl.length < 32)) {
                addIssue('warning', 'attachmentNoData',
                    `${name}: attachment "${att.name}" has no usable data`,
                    [personId], undefined, att.name);
            }
        }
    }
}

// ==================== HELPERS ====================

/**
 * One place written several ways ("Děčín" / "decin") splits the same village in
 * two: filters, statistics and any later map treat them as different. Info-level
 * and auto-fixable — the fix rewrites every use to the most-used spelling.
 * `detail` carries the normalized key so the repair knows what to unify.
 */
/**
 * A shared event whose copies went apart (spec 085 §4, 4c): a warning per
 * share, about the persons of the differing copies. The age, the role, the
 * research's status and the verification are each copy's own and never
 * compared (findDivergentShares). The message is the English sentence; the
 * Data quality dialog says it in the UI's language.
 */
function checkSharedCopies(data: StromData, addIssue: AddIssue): void {
    for (const d of findDivergentShares(data)) {
        addIssue('warning', 'sharedCopiesDiffer', divergenceSentence(data, d, 'en'), divergentPersons(d),
            undefined, undefined, undefined, { shareId: d.shareId });
    }
}

function checkPlaceSpellings(
    data: StromData,
    addIssue: AddIssue
): void {
    for (const place of collectPlaces(data).values()) {
        if (place.variants.size < 2) continue;
        // Most-used spelling first — that is the one a fix would unify to.
        const ranked = [...place.variants.entries()]
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
        const spellings = ranked.map(([name, n]) => `${name} (${n}×)`).join('  ·  ');
        addIssue('info', 'placeSpelling',
            `"${place.display}" is written in ${place.variants.size} ways`,
            undefined, undefined, spellings, ranked[0][0]);
    }
}

// ==================== CHECK: HOUSES (spec 145 T9) ====================

/** Two numbers of a house overlap in time when their periods share more than this many years (a renumbering's year). */
const HOUSE_OVERLAP_YEARS = 1;

/** "Residence", "Birth", "Marriage": what a fact with a house field is, in the UI's language. */
function placeFactLabel(fact: { ref: string; event?: { type: LifeEventType; customLabel?: string }; coupleEvent?: { type: string; customLabel?: string } }): string {
    if (fact.event) {
        return fact.event.type === 'custom' && fact.event.customLabel?.trim() ? fact.event.customLabel.trim() : strings.events.types[fact.event.type];
    }
    if (fact.coupleEvent) {
        const types = strings.partnerEvents.types as Record<string, string>;
        return fact.coupleEvent.type === 'custom' && fact.coupleEvent.customLabel?.trim()
            ? fact.coupleEvent.customLabel.trim() : types[fact.coupleEvent.type] ?? fact.coupleEvent.type;
    }
    if (fact.ref.startsWith('birth:')) return strings.events.types.birth;
    if (fact.ref.startsWith('death:')) return strings.events.types.death;
    const m = strings.houses.ev.marriage;
    return m.charAt(0).toLocaleUpperCase() + m.slice(1);
}

/**
 * The three checks of houses (spec 145 T9), only in a tree with houses:
 * - houseNumbersOverlap (to check): two numbers of one house (its own, joined by hand, the research's)
 *   whose periods overlap by more than a year;
 * - houseNumberNoTown (to check): a fact with a house number and no place, so no house is made of it;
 * - houseNoLocation (a lead): a house with history without a location by hand and without the research's
 *   (HouseResearchOf: without the research's list here, such a house is not reported).
 */
function* checkHouses(data: StromData, addIssue: AddIssue, researchOf: () => HouseResearchOf): Generator<void, void, void> {
    const houses = yield* collectHousesSteps(data);
    if (houses.length === 0) return;
    let research: HouseResearchOf;
    try {
        research = researchOf();
    } catch {
        research = 'unknown';
    }
    const T = strings.houses.integration;
    const span = (n: HouseNumber): string => `${n.from}–${n.to}`;
    for (const house of houses) {
        const row = typeof research === 'function' ? research(house) : null;
        const numbers = row?.numbers?.length ? withResearchNumbers(house, row.numbers, data.houses?.[house.id]) : house.numbers;
        const dated = numbers.filter(n => n.from !== undefined && n.to !== undefined);
        for (let i = 0; i < dated.length; i++) {
            for (let j = i + 1; j < dated.length; j++) {
                const a = dated[i], b = dated[j];
                if (Math.min(a.to!, b.to!) - Math.max(a.from!, b.from!) <= HOUSE_OVERLAP_YEARS) continue;
                addIssue('warning', 'houseNumbersOverlap',
                    `${houseTitle(house)}: house numbers ${a.house} (${span(a)}) and ${b.house} (${span(b)}) overlap in time`,
                    undefined, undefined, T.overlapDetail(`${a.house} (${span(a)})`, `${b.house} (${span(b)})`), houseTitle(house),
                    { houseId: house.id, houseNumbers: [a.house, b.house] });
            }
        }
        if (!house.overThreshold || data.houses?.[house.id]?.location) continue;
        // The research's location: reported only when the research does not know the house, or says it did not
        // place it; a research whose list is not here, or that does not say (an older one), may have placed it.
        if (research === 'unknown') continue;
        if (row && row.located !== false) continue;
        const period = house.period ? `${house.period.from}–${house.period.to}` : '';
        addIssue('info', 'houseNoLocation', `${houseTitle(house)}: a house with history has no location`,
            undefined, undefined, T.noLocationDetail(period, house.persons), houseTitle(house), { houseId: house.id });
    }
    forEachPlaceFact(data, fact => {
        if (!fact.hasHouseField) return;
        const number = houseNumberWithoutTown(fact);
        if (!number) return;
        const persons = fact.persons.filter(id => data.persons[id] && !data.persons[id].isPlaceholder);
        if (persons.length === 0) return;
        const year = yearOf(fact.date) ?? undefined;
        const what = placeFactLabel(fact);
        addIssue('warning', 'houseNumberNoTown',
            `${persons.map(id => getPersonName(data.persons[id])).join(', ')}: house number ${number} without a place`,
            persons, undefined, T.noTownDetail, T.noTownSubject(what, year, number),
            { factRef: fact.ref, houseNumber: number, ...(year !== undefined ? { year } : {}) });
    });
}

/** Where the year a person was born comes from: the birth, the baptism, or the death and the age at it. */
export type BirthYearSource = 'birth' | 'baptism' | 'death';

/** The years a person can have been born in, and what says so. */
export interface BirthYears {
    min: number;
    max: number;
    from: BirthYearSource;
    /** Language-neutral words for the detail line: "* 1850", "~ 1851", "† 1922, 72 let". */
    shown: string;
}

/** The person's death, else burial or cremation, as a date and the age the record gives with it. */
function deathRecord(p: Person): { date: FlexDate; text: string; age?: string } | null {
    const death = parseFlexDate(p.deathDate);
    if (death) {
        const burialAge = (p.events ?? []).find(e => e.type === 'burial' && e.age)?.age;
        return { date: death, text: p.deathDate!, age: p.deathAge || burialAge };
    }
    for (const type of ['burial', 'cremation'] as const) {
        const ev = (p.events ?? []).find(e => e.type === type && parseFlexDate(e.date));
        if (ev) return { date: parseFlexDate(ev.date)!, text: ev.date!, age: ev.age || p.deathAge };
    }
    return null;
}

/**
 * The year a person was born, or a stand-in when the birth is not known
 * (spec 021 K1.3): research trees often know only the baptism, or only the
 * burial with the age the priest wrote. The baptism follows the birth within
 * days (so the birth is that year or the one before); the age at death gives
 * the birth within a year — and a register's age is often a year or two off,
 * which the comparison allows for.
 */
export function birthYears(p: Person): BirthYears | null {
    const year = parseYear(p.birthDate);
    if (year !== null) return { min: year, max: year, from: 'birth', shown: `* ${year}` };
    const baptism = (p.events ?? []).find(e => e.type === 'baptism' && parseYear(e.date) !== null);
    if (baptism) {
        const y = parseYear(baptism.date)!;
        return { min: y - 1, max: y, from: 'baptism', shown: `~ ${y}` };
    }
    const death = deathRecord(p);
    const age = death?.age ? readRecordedAge(death.age) : null;
    if (death && age) {
        const d = death.date.year;
        if (age.kind === 'word') {
            if (age.word === 'CHILD') return null;
            return { min: d - 1, max: d, from: 'death', shown: `† ${d}, ${death.age}` };
        }
        if (age.qualifier === '>') return null;   // "over 60": no birth year to speak of
        if (age.qualifier === '<') {
            return { min: d - Math.max(age.years, 1) - 1, max: d, from: 'death', shown: `† ${d}, ${death.age!.trim()}` };
        }
        return { min: d - age.years - 1, max: d - age.years, from: 'death', shown: `† ${d}, ${death.age!.trim()}` };
    }
    return null;
}

/** How far apart two stand-in birth years may be and still be the same person. */
const STAND_IN_YEARS_SLACK = 2;

/**
 * Flag likely-accidental DUPLICATE persons within one tree: same sex, the
 * same surname, the same given name (or none on one side) and the same birth
 * year. Info-level — it never blocks; it surfaces pairs worth a look.
 *
 * Spec 021 K1.3:
 * - Without a birth date the year comes from the baptism, else from the death
 *   or burial and the age at it (birthYears); a stand-in year allows a little
 *   slack. Two people with no year at all are compared only by their exact
 *   name, as before; a dated person is never paired with an undated one.
 * - A parent and their child of the same name are two people.
 * - So are siblings when one died before the other was born: the second child
 *   was given the name of the one who died, as was the custom.
 * - So are two people when one certainly died before the other was born.
 */
function checkPossibleDuplicates(data: StromData, addIssue: AddIssue): void {
    const norm = (s: string): string => s.trim().toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    interface Entry { p: Person; first: string; years: BirthYears | null; order: number }
    // Compared within one surname (it has to match anyway): the dated ones by
    // a window over their years, the undated ones by their exact given name.
    const dated = new Map<string, Entry[]>();
    const undated = new Map<string, Entry[]>();
    let order = 0;
    for (const p of Object.values(data.persons)) {
        if (p.isPlaceholder) continue;
        if (!`${p.firstName}${p.lastName}`.trim()) continue;   // unnamed people never flagged
        const e: Entry = { p, first: norm(p.firstName), years: birthYears(p), order: order++ };
        const key = e.years ? norm(p.lastName) : `${norm(p.lastName)}|${e.first}`;
        const into = e.years ? dated : undated;
        (into.get(key) ?? into.set(key, []).get(key)!).push(e);
    }

    /** The earliest the person can have been born: the birth, else the baptism. */
    const bornBy = (p: Person): FlexDate | null => parseFlexDate(p.birthDate)
        ?? parseFlexDate((p.events ?? []).find(e => e.type === 'baptism' && parseFlexDate(e.date))?.date);
    const diedBeforeBorn = (a: Person, b: Person): boolean =>
        certainlyBefore(deathRecord(a)?.date ?? null, bornBy(b));

    const report = (first: Entry, second: Entry): void => {
        // The pair in the tree's order, whichever was born first.
        const [x, y] = first.order < second.order ? [first, second] : [second, first];
        const a = x.p, b = y.p;
        if (!gendersCompatible(a.gender, b.gender)) return;
        if (a.parentIds.includes(b.id) || b.parentIds.includes(a.id)
            || a.childIds.includes(b.id) || b.childIds.includes(a.id)) return;
        if (diedBeforeBorn(a, b) || diedBeforeBorn(b, a)) return;
        const detail = x.years && y.years
            ? (x.years.shown === y.years.shown ? x.years.shown : `${x.years.shown} / ${y.years.shown}`)
            : undefined;
        addIssue('info', 'possibleDuplicate',
            `${getPersonName(a)} and ${getPersonName(b)} look like the same person`,
            [a.id, b.id], undefined, detail);
    };

    for (const group of undated.values()) {
        for (let i = 0; i < group.length; i++) {
            for (let j = i + 1; j < group.length; j++) report(group[i], group[j]);
        }
    }
    for (const group of dated.values()) {
        group.sort((x, y) => x.years!.min - y.years!.min);
        for (let i = 0; i < group.length; i++) {
            const x = group[i], ya = x.years!;
            for (let j = i + 1; j < group.length; j++) {
                const y = group[j], yb = y.years!;
                if (yb.min - ya.max > STAND_IN_YEARS_SLACK) break;   // sorted: no one later is closer
                // Same given name, or none on one side (initials, partial records).
                if (x.first !== y.first && x.first && y.first) continue;
                const gap = Math.max(0, ya.min - yb.max, yb.min - ya.max);
                const slack = ya.from === 'birth' && yb.from === 'birth' ? 0 : STAND_IN_YEARS_SLACK;
                if (gap <= slack) report(x, y);
            }
        }
    }
}

// ==================== CHECKS OF SPEC 196 (K1.1, K2.1, K3.1, K4.1) ====================
// The research's `strom check` gives the same findings (test/fixtures/quality/cases.json).

/** A date as the days it can mean, read as loosely as monthRange reads it (spec 196 §A): [first, last] day numbers. */
function dayRange(d: FlexDate): { first: number; last: number } {
    const startFirst = dayNumber(d.year, d.month ?? 1, d.day ?? 1);
    const startLast = d.day !== undefined ? dayNumber(d.year, d.month!, d.day) : lastDayOf(d.year, d.month ?? 12);
    let first = startFirst, last = startLast;
    if (d.end) {
        const e = d.end;
        first = Math.min(first, dayNumber(e.year, e.month ?? 1, e.day ?? 1));
        last = Math.max(last, e.day !== undefined ? dayNumber(e.year, e.month!, e.day) : lastDayOf(e.year, e.month ?? 12));
    }
    const shifted = (day: number, years: number): number => {
        const at = new Date(day * DAY_MS);
        return dayNumber(at.getUTCFullYear() + years, at.getUTCMonth() + 1, at.getUTCDate());
    };
    if (d.qualifier === '~') { first = shifted(first, -2); last = shifted(last, 2); }
    if (d.qualifier === '<') first = shifted(first, -20);
    if (d.qualifier === '>') last = shifted(last, 20);
    return { first, last };
}

const DAY_MS = 86_400_000;

/** Days since 1970-01-01 of a calendar day (proleptic Gregorian; any year, also below 100). A day past the month's end is its last day. */
function dayNumber(year: number, month: number, day: number): number {
    const at = new Date(0);
    at.setUTCFullYear(year, month - 1, 1);
    return Math.round(at.getTime() / DAY_MS) + Math.min(day, daysInMonth(year, month)) - 1;
}

function lastDayOf(year: number, month: number): number {
    return dayNumber(year, month, daysInMonth(year, month));
}

function daysInMonth(year: number, month: number): number {
    const at = new Date(0);
    at.setUTCFullYear(year, month, 0);
    return at.getUTCDate();
}

/** The day `months` calendar months after a day; a day past the target month's end is its last day (31 May + 9 → 29 Feb or 28 Feb). */
function addMonths(day: number, months: number): number {
    const at = new Date(day * DAY_MS);
    const total = at.getUTCMonth() + months;
    return dayNumber(at.getUTCFullYear() + Math.floor(total / 12), (total % 12) + 1, at.getUTCDate());
}

/** A label compared as written in any language: trimmed, NFC, without case. */
const labelKey = (label: string): string => label.trim().normalize('NFC').toLowerCase();

let altLabelKeys: { birth: Set<string>; death: Set<string> } | null = null;

/**
 * The labels of an alternative birth / death record (the second 1 BIRT / 1 DEAT of a file, or "both" of a
 * merge, strings.gedcomNotes.altBirth / altDeath) in every language the app speaks: a tree imported in one
 * language is checked in another.
 */
function altRecordLabels(): { birth: Set<string>; death: Set<string> } {
    if (!altLabelKeys) {
        const langs = ['en', 'cs', 'de', 'pl'] as const;
        altLabelKeys = {
            birth: new Set(langs.map(l => labelKey(getStringsForLang(l).gedcomNotes.altBirth))),
            death: new Set(langs.map(l => labelKey(getStringsForLang(l).gedcomNotes.altDeath))),
        };
    }
    return altLabelKeys;
}

/** Whether an event is an alternative record of the birth or the death (altRecordLabels), else null. */
export function altRecordOf(ev: { type: string; customLabel?: string }): 'birth' | 'death' | null {
    if (ev.type !== 'custom' || !ev.customLabel) return null;
    const labels = altRecordLabels();
    const key = labelKey(ev.customLabel);
    return labels.birth.has(key) ? 'birth' : labels.death.has(key) ? 'death' : null;
}

/**
 * K1.1: an alternative birth (death) record whose date is certainly another than the person's birth (death):
 * their days do not overlap (1850 and 12 MAR 1850 do; 12 and 14 MAR 1850 do not). One finding for each
 * earliest year of the alternative dates. No main date, an alternative without a date, or an open conflict
 * of the research on the same fact: none (the conflict already shows it).
 */
function checkAltRecords(data: StromData, addIssue: AddIssue): void {
    for (const person of Object.values(data.persons)) {
        if (!person || person.isPlaceholder || !person.events?.length) continue;
        const open = new Set((person.research?.conflicts ?? []).filter(c => c.status === 'open').map(c => c.fact.toUpperCase()));
        for (const side of ['birth', 'death'] as const) {
            const mainText = side === 'birth' ? person.birthDate : person.deathDate;
            const main = parseFlexDate(mainText);
            if (!main || open.has(side === 'birth' ? 'BIRT' : 'DEAT')) continue;
            const mainDays = dayRange(main);
            const years = new Set<number>();
            for (const ev of person.events) {
                if (altRecordOf(ev) !== side) continue;
                const alt = parseFlexDate(ev.date);
                if (!alt) continue;
                const altDays = dayRange(alt);
                if (altDays.last >= mainDays.first && altDays.first <= mainDays.last) continue;
                const year = earliestYear(alt);
                if (years.has(year)) continue;
                years.add(year);
                const name = getPersonName(person);
                addIssue('warning', side === 'birth' ? 'altBirthDiffers' : 'altDeathDiffers',
                    `${name}: an alternative ${side} record has another date`, [person.id], undefined,
                    `${side === 'birth' ? '*' : '†'} ${mainText} / ${ev.date}`, undefined, { year, field: side });
            }
        }
    }
}

/**
 * The children of each person by their own (birth) link (spec 196 §A): no rel type or 'biological';
 * an adoptive, step or foster link makes no siblings. Placeholders are left out on both sides: a
 * placeholder parent is the import's stand-in for the parent a one-parent family lacks (the GEDCOM
 * has no such person, and the PEDI of an adopted child covers only the real parent).
 */
function ownChildrenByParent(data: StromData): Map<PersonId, Person[]> {
    const out = new Map<PersonId, Person[]>();
    for (const child of Object.values(data.persons)) {
        if (!child || child.isPlaceholder) continue;
        for (const pid of new Set(child.parentIds)) {
            const rel = child.parentRelTypes?.[pid];
            if (rel && rel !== 'biological') continue;
            if (!data.persons[pid] || data.persons[pid].isPlaceholder) continue;
            (out.get(pid) ?? out.set(pid, []).get(pid)!).push(child);
        }
    }
    return out;
}

/** The earliest the person can have been born: the birth, else the baptism (as checkPossibleDuplicates reads it). */
function bornDate(p: Person): FlexDate | null {
    return parseFlexDate(p.birthDate)
        ?? parseFlexDate((p.events ?? []).find(e => e.type === 'baptism' && parseFlexDate(e.date))?.date);
}

/** A given name compared the way checkPossibleDuplicates compares it: trimmed, no case, no diacritics. */
const givenNameKey = (s: string | undefined): string => (s ?? '').trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/**
 * K2.1, K2.2: two siblings (a common own parent) of the same whole given name, A certainly the elder
 * (by birthYears, with the slack of checkPossibleDuplicates: a pair that can be a possible duplicate never
 * is this), and A without a death (death, else burial or cremation with a date) or dead certainly only after
 * B's birth (else baptism). Each pair once, by the children of each parent.
 */
function checkSameNameSiblings(data: StromData, addIssue: AddIssue): void {
    const seen = new Set<string>();
    for (const children of ownChildrenByParent(data).values()) {
        if (children.length < 2) continue;
        const byName = new Map<string, Person[]>();
        for (const c of children) {
            const key = givenNameKey(c.firstName);
            if (key) (byName.get(key) ?? byName.set(key, []).get(key)!).push(c);
        }
        for (const group of byName.values()) {
            for (let i = 0; i < group.length; i++) {
                for (let j = i + 1; j < group.length; j++) {
                    const pairKey = [group[i].id, group[j].id].sort().join('|');
                    if (seen.has(pairKey)) continue;
                    seen.add(pairKey);
                    sameNameSiblingPair(group[i], group[j], addIssue);
                }
            }
        }
    }
}

function sameNameSiblingPair(x: Person, y: Person, addIssue: AddIssue): void {
    if (!gendersCompatible(x.gender, y.gender)) return;
    const yx = birthYears(x), yy = birthYears(y);
    if (!yx || !yy) return;
    const slack = yx.from === 'birth' && yy.from === 'birth' ? 0 : STAND_IN_YEARS_SLACK;
    let older: Person, younger: Person, yo: BirthYears, yn: BirthYears;
    if (yy.min - yx.max > slack) [older, younger, yo, yn] = [x, y, yx, yy];
    else if (yx.min - yy.max > slack) [older, younger, yo, yn] = [y, x, yy, yx];
    else return;
    const death = deathRecord(older);
    if (death && !certainlyBefore(bornDate(younger), death.date)) return;
    addIssue('warning', 'sameNameSibling',
        `${getPersonName(older)} and ${getPersonName(younger)}: siblings of the same given name, the elder not dead before the younger's birth`,
        [older.id, younger.id], undefined, `${yo.shown} / ${yn.shown}`);
}

/** Nine calendar months: the least time between two births of one mother, but for twins (spec 196 K3.1). */
const SIBLING_MIN_MONTHS = 9;
/** Births up to two days apart are twins. */
const TWIN_DAYS = 2;

/**
 * K3.1: two children of one mother (an own parent who is a woman) whose birth dates, each exact at least to
 * the month and without a qualifier or range, are certainly less than nine calendar months apart and more
 * than two days (twins). Every pair, not only neighbours (twins of one date have no order).
 */
function checkSiblingsTooClose(data: StromData, addIssue: AddIssue): void {
    const seen = new Set<string>();
    for (const [parentId, children] of ownChildrenByParent(data)) {
        if (children.length < 2 || data.persons[parentId]?.gender !== 'female') continue;
        const dated: { p: Person; first: number; last: number }[] = [];
        for (const c of children) {
            const d = parseFlexDate(c.birthDate);
            if (!d || d.month === undefined || d.qualifier || d.end || d.period) continue;
            dated.push({ p: c, ...dayRange(d) });
        }
        for (let i = 0; i < dated.length; i++) {
            for (let j = i + 1; j < dated.length; j++) {
                const [a, b] = dated[i].first <= dated[j].first ? [dated[i], dated[j]] : [dated[j], dated[i]];
                const pairKey = [a.p.id, b.p.id].sort().join('|');
                if (seen.has(pairKey)) continue;
                seen.add(pairKey);
                if (b.last >= addMonths(a.first, SIBLING_MIN_MONTHS)) continue;
                if (Math.max(0, b.first - a.last) <= TWIN_DAYS) continue;
                addIssue('warning', 'siblingsTooClose',
                    `${getPersonName(a.p)} and ${getPersonName(b.p)}: born less than ${SIBLING_MIN_MONTHS} months apart`,
                    [a.p.id, b.p.id], undefined, `* ${a.p.birthDate} / * ${b.p.birthDate}`);
            }
        }
    }
}

/**
 * K4.1 (a lead): a woman whose birth surname is her husband's (or its feminine form by the tree's rules:
 * Novák → Nováková, Jaworski → Jaworska) in a union that is or was a marriage, and who has no father in
 * the tree (no own parent who is a man; a placeholder is no father) by whom the surname could be checked.
 * One finding for each such husband. Surnames compared composed (NFC), the import may keep them decomposed.
 */
function checkSurnameAsHusband(data: StromData, addIssue: AddIssue): void {
    const seen = new Set<string>();
    for (const union of Object.values(data.partnerships)) {
        if (!union || (union.status !== 'married' && union.status !== 'divorced')) continue;
        const a = data.persons[union.person1Id], b = data.persons[union.person2Id];
        if (!a || !b) continue;
        const [wife, husband] = a.gender === 'female' && b.gender === 'male' ? [a, b]
            : b.gender === 'female' && a.gender === 'male' ? [b, a] : [null, null];
        if (!wife || !husband || wife.isPlaceholder || husband.isPlaceholder) continue;
        const own = surnameKey((wife.lastName ?? '').normalize('NFC'));
        const his = (husband.lastName ?? '').normalize('NFC');
        if (!own || !surnameKey(his)) continue;
        if (own !== surnameKey(his) && own !== surnameKey(feminineFormIn(his, data) ?? '')) continue;
        const hasFather = wife.parentIds.some(pid => {
            const rel = wife.parentRelTypes?.[pid];
            const parent = data.persons[pid];
            return (!rel || rel === 'biological') && parent?.gender === 'male' && !parent.isPlaceholder;
        });
        if (hasFather) continue;
        const pairKey = `${wife.id}|${husband.id}`;
        if (seen.has(pairKey)) continue;
        seen.add(pairKey);
        addIssue('info', 'surnameAsHusband',
            `${getPersonName(wife)}: the birth surname may be the husband's (${getPersonName(husband)}), no father in the tree`,
            [wife.id, husband.id], undefined, `${wife.lastName.trim()} ~ ${husband.lastName.trim()}`);
    }
}

/**
 * A lead: a couple the app made only as a child's two parents, left without a
 * child when both parents were replaced one by one. It
 * may be a real couple all the same, so it is only shown: nothing removes it
 * but a person, in Relationships.
 */
function checkLeftoverCouples(data: StromData, addIssue: AddIssue): void {
    for (const u of leftoverParentCouples(data)) {
        addIssue('info', 'leftoverCouple',
            `${getPersonName(data.persons[u.person1Id])} and ${getPersonName(data.persons[u.person2Id])}: a couple made only by adding a parent, without children`,
            [u.person1Id, u.person2Id], [u.id]);
    }
}

/**
 * Strom 3.8.1 and older could give two people of a large GEDCOM import the
 * same id: the later one replaced the earlier, and the one left holds both
 * people's relations (more than two parents, two fathers or two mothers, a
 * partner of the same sex, children born before or soon after them, itself
 * among its parents, children or partners). One clear sign, or a child born
 * too early together with a same-sex parent couple or partner: reported with
 * the way out — import the original file again. Two mothers and a daughter
 * with a wife are a family, not a merge: same-sex signs never add up alone.
 */
function checkImportMerges(data: StromData, addIssue: AddIssue): void {
    const CHILD_MIN_GAP = 12;
    for (const [id, person] of Object.entries(data.persons) as [PersonId, Person][]) {
        if (!person) continue;
        const strong = new Set<string>();
        const weak = new Set<string>();
        const parents = person.parentIds.map(pid => data.persons[pid]).filter((p): p is Person => !!p);
        if (person.parentIds.length > 2) strong.add('parents');
        else if (parents.length === 2 && parents[0].gender === parents[1].gender && (parents[0].gender === 'male' || parents[0].gender === 'female')) weak.add('parentsSameSex');
        if (person.parentIds.includes(id) || person.childIds.includes(id)) strong.add('self');
        for (const uid of person.partnerships) {
            const u = data.partnerships[uid];
            if (!u) continue;
            const otherId = u.person1Id === id ? u.person2Id : u.person1Id;
            if (otherId === id) { strong.add('self'); continue; }
            const other = data.persons[otherId];
            if (other && other.gender === person.gender && (person.gender === 'male' || person.gender === 'female')) weak.add('partnerSameSex');
        }
        const born = parseYear(person.birthDate);
        if (born !== null && person.childIds.some(cid => {
            const childBorn = parseYear(data.persons[cid]?.birthDate);
            return childBorn !== null && childBorn - born < CHILD_MIN_GAP;
        })) weak.add('childTooEarly');
        if (strong.size === 0 && !(weak.has('childTooEarly') && weak.size >= 2)) continue;
        addIssue('error', 'importMerge',
            `${getPersonName(person)} looks like two people merged into one at a GEDCOM import (${[...strong, ...weak].join(', ')})`,
            [id, ...person.parentIds.filter(pid => pid !== id)]);
    }
}

/**
 * A godparent at one baptism is a neighbour; the same name at three baptisms in
 * one family is almost always a relative. That pattern is the whole reason for
 * recording godparents as data, and nobody sees it by reading one event at a
 * time. Reported as info, not a problem — it is a lead, not an error.
 *
 * People already related to the children are left out: a grandmother standing at
 * her grandchildren's baptisms is not news.
 */
function checkRecurringGodparents(data: StromData, addIssue: AddIssue): void {
    for (const lead of godparentLeads(data)) {
        // The dialog shows the type's label and the DETAIL — not the message —
        // so the name has to be in the detail, or the finding says "a godparent
        // keeps turning up" without ever saying which one.
        const whose = lead.subjects.map(s => s.name).join(', ');
        // State exactly what was counted: events across DISTINCT people, not
        // "in this family" (which read as one clan even when the two events
        // belonged to one person). An unlinked lead is matched by spelling, so
        // it carries the same-name caveat.
        const detail = strings.treeManager.valRecurringGodparentDetail(
            lead.name, lead.count, lead.subjects.length, whose)
            + (lead.personId ? '' : ` · ${strings.treeManager.valRecurringGodparentByName}`);
        addIssue('info', 'recurringGodparent',
            `${lead.name} appears at ${lead.count} events of ${lead.subjects.length} people`,
            lead.subjects.map(s => s.id), undefined, detail, lead.name);
    }
}

/**
 * A godparent or a witness recorded by name whom persons of the tree match
 * (spec 085 §6, K1.4): a lead, never linked by itself. One finding for each
 * such participant; those whose candidates were all turned down are none.
 */
function checkNameLinks(data: StromData, addIssue: AddIssue): void {
    for (const lead of nameLinkLeads(data)) {
        addIssue('info', 'nameLink',
            `${lead.name} recorded by name matches ${lead.candidates.length} person(s) of the tree`,
            lead.subjects, lead.ref.partnershipId ? [lead.ref.partnershipId] : undefined, undefined, lead.name,
            { participant: lead.ref });
    }
}

/**
 * The same event recorded separately at several persons (spec 085 K1.6 b):
 * a lead, one finding for each group of findSeparateSameEvents, never joined
 * by itself (Data quality offers Join into one event).
 */
function checkSeparateSameEvents(data: StromData, addIssue: AddIssue): void {
    for (const g of findSeparateSameEvents(data)) {
        const ev = g.target.event;
        addIssue('info', 'separateSameEvent',
            `${ev.type === 'custom' ? ev.customLabel ?? '' : ev.type} ${ev.date ?? ''}, ${ev.place ?? ''} is recorded separately for ${g.persons.length} persons`,
            g.persons);
    }
}

function getPersonName(person: Person | undefined): string {
    if (!person) return '(unknown)';
    return shownNameOrEmpty(person) || '(unnamed)';
}

function parseYear(dateStr: string | undefined): number | null {
    if (!dateStr) return null;

    // Try to extract year from various formats
    // "1985", "1985-03-15", "15.3.1985", "March 1985", etc.
    const match = dateStr.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
    return match ? parseInt(match[1], 10) : null;
}

/** Maps a validation issue `type` to its localized treeManager string key. */
const VALIDATION_TYPE_KEYS: Record<string, string> = {
    'cycle': 'valCycle',
    'selfPartnership': 'valSelfPartnership',
    'duplicatePartnership': 'valDuplicatePartnership',
    'missingChildRef': 'valMissingChildRef',
    'missingParentRef': 'valMissingParentRef',
    'missingPartnershipRef': 'valMissingPartnershipRef',
    'partnershipChildMismatch': 'valPartnershipChildMismatch',
    'orphanedParentRef': 'valOrphanedRef',
    'orphanedChildRef': 'valOrphanedRef',
    'orphanedPartnershipRef': 'valOrphanedRef',
    'orphanedPartnerRef': 'valOrphanedRef',
    'orphanedPartnershipChildRef': 'valOrphanedRef',
    'orphanedParticipantRef': 'valOrphanedParticipantRef',
    'tooManyParents': 'valTooManyParents',
    'parentYoungerThanChild': 'valParentYoungerThanChild',
    'parentTooYoung': 'valParentTooYoung',
    'parentTooOld': 'valParentTooOld',
    'generationConflict': 'valGenerationConflict',
    'partnerIsParent': 'valPartnerIsParent',
    'partnerIsChild': 'valPartnerIsChild',
    'siblingIsParent': 'valSiblingIsParent',
    'siblingIsChild': 'valSiblingIsChild',
    'event-birth-death': 'valEventBirthDeath',
    'event-no-label': 'valEventNoLabel',
    'event-bad-date': 'valEventBadDate',
    'deathBeforeBirth': 'valDeathBeforeBirth',
    'implausibleLifespan': 'valImplausibleLifespan',
    'eventBeforeBirth': 'valEventBeforeBirth',
    'eventAfterDeath': 'valEventAfterDeath',
    'weddingBeforeBirth': 'valWeddingBeforeBirth',
    'weddingAfterDeath': 'valWeddingAfterDeath',
    'childMarriage': 'valChildMarriage',
    'marriageUnder16': 'valMarriageUnder16',
    'motherTooYoung16': 'valMotherTooYoung16',
    'motherTooOld45': 'valMotherTooOld45',
    'fatherTooYoung18': 'valFatherTooYoung18',
    'fatherTooOld60': 'valFatherTooOld60',
    'recordedAgeMismatch': 'valRecordedAgeMismatch',
    'childAfterMotherDeath': 'valChildAfterMotherDeath',
    'childAfterFatherDeath': 'valChildAfterFatherDeath',
    'childAfterParentDeath': 'valChildAfterParentDeath',
    'citationMissingSource': 'valCitationMissingSource',
    'attachmentNoData': 'valAttachmentNoData',
    'partnerAgeGap': 'valPartnerAgeGap',
    'possibleDuplicate': 'valPossibleDuplicate',
    'placeSpelling': 'valPlaceSpelling',
    'recurringGodparent': 'valRecurringGodparent',
    'sharedCopiesDiffer': 'valSharedCopiesDiffer',
    'nameLink': 'valNameLink',
    'separateSameEvent': 'valSeparateSameEvent',
    'photoUnsafeData': 'valPhotoUnsafeData',
    'importMerge': 'valImportMerge',
    'marriageOrderClash': 'valMarriageOrderClash',
    'altBirthDiffers': 'valAltBirthDiffers',
    'altDeathDiffers': 'valAltDeathDiffers',
    'sameNameSibling': 'valSameNameSibling',
    'siblingsTooClose': 'valSiblingsTooClose',
    'surnameAsHusband': 'valSurnameAsHusband',
    'houseNumbersOverlap': 'valHouseNumbersOverlap',
    'houseNumberNoTown': 'valHouseNumberNoTown',
    'houseNoLocation': 'valHouseNoLocation',
    'leftoverCouple': 'valLeftoverCouple',
};

/** Localized message for a validation issue type (falls back to the raw type). */
export function translateValidationType(type: string): string {
    const s = strings.treeManager as Record<string, unknown>;
    const key = VALIDATION_TYPE_KEYS[type];
    const val = key ? s[key] : undefined;
    return typeof val === 'string' ? val : type;
}

// ==================== PROBLEMS AND LEADS (spec 021 K1.4) ====================

/**
 * Which part of the validation a finding belongs to: a PROBLEM (errors and
 * warnings: a contradiction to fix) or a TRACE — a lead that may help the
 * research and is not an error (info: a recurring godparent, a possible
 * duplicate, a place written several ways).
 */
export type IssueCategory = 'problem' | 'trace';

export function issueCategory(issue: Pick<ValidationIssue, 'severity'>): IssueCategory {
    return issue.severity === 'info' ? 'trace' : 'problem';
}

const SEVERITY_RANK: Record<IssueSeverity, number> = { error: 0, warning: 1, info: 2 };

/** All findings of one type (`ValidationIssue.type`), the unit the dialog shows. */
export interface ValidationGroup {
    /** The `ValidationIssue.type` every finding of the group has. */
    type: string;
    /** The most severe of the group's findings. */
    severity: IssueSeverity;
    category: IssueCategory;
    issues: ValidationIssue[];
    /** Shown open by default: the group holds at least one error. */
    expanded: boolean;
}

/** Problems or Traces, with their groups in the order the dialog shows them. */
export interface ValidationSection {
    category: IssueCategory;
    /** Findings in the section (sum over its groups). */
    count: number;
    groups: ValidationGroup[];
}

/**
 * The findings grouped by type and split into Problems and Traces
 * (ZADANI_DEV §1.2–§1.3): Problems first, a section with no findings left
 * out. Within a section the error groups come first, then warnings, then the
 * rest; within one severity the larger group first, then by its title.
 * Findings keep their order inside a group. Pass the findings that are to be
 * shown (those marked "not an error" already left out).
 */
export function groupValidationIssues(
    issues: readonly ValidationIssue[],
    title: (type: string) => string = translateValidationType,
): ValidationSection[] {
    const byType = new Map<string, ValidationIssue[]>();
    for (const issue of issues) {
        (byType.get(issue.type) ?? byType.set(issue.type, []).get(issue.type)!).push(issue);
    }
    const groups: ValidationGroup[] = [...byType].map(([type, list]) => {
        const severity = list.reduce<IssueSeverity>(
            (worst, i) => SEVERITY_RANK[i.severity] < SEVERITY_RANK[worst] ? i.severity : worst, 'info');
        return { type, severity, category: issueCategory({ severity }), issues: list, expanded: severity === 'error' };
    });
    const titles = new Map(groups.map(g => [g.type, title(g.type)]));
    groups.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]
        || b.issues.length - a.issues.length
        || titles.get(a.type)!.localeCompare(titles.get(b.type)!));
    const sections: ValidationSection[] = [];
    for (const category of ['problem', 'trace'] as const) {
        const inSection = groups.filter(g => g.category === category);
        if (inSection.length === 0) continue;
        sections.push({ category, count: inSection.reduce((n, g) => n + g.issues.length, 0), groups: inSection });
    }
    return sections;
}

/**
 * What "Fix all (n)" fixes (T54 G15), from the fixable findings shown: the
 * broken links (a reference to a person, a union or a participant that is
 * gone, a back reference missing), a union of a person with themselves, a
 * duplicate union, a place written several ways; '' without any.
 */
export function fixAllNoteText(fixable: readonly ValidationIssue[]): string {
    const n = { links: 0, self: 0, duplicate: 0, places: 0 };
    for (const i of fixable) {
        if (i.type === 'selfPartnership') n.self++;
        else if (i.type === 'duplicatePartnership') n.duplicate++;
        else if (i.type === 'placeSpelling') n.places++;
        else if (/^(orphaned|missing)/.test(i.type)) n.links++;
    }
    return n.links + n.self + n.duplicate + n.places ? strings.treeManager.valFixAllNote(n) : '';
}

/** The counts the summary sentence is made of (ZADANI_DEV §1.1). */
export function validationCounts(issues: readonly ValidationIssue[]): { errors: number; warnings: number; traces: number } {
    let errors = 0, warnings = 0, traces = 0;
    for (const i of issues) {
        if (i.severity === 'error') errors++;
        else if (i.severity === 'warning') warnings++;
        else traces++;
    }
    return { errors, warnings, traces };
}

/**
 * What a finding is, the same way the research names it (ZADANI_DEV §2.4,
 * ZADANI_VYZKUM "Reakce aplikace" (3)): the type, the sorted ids of its
 * people, and the subject where the type has one — the year of the event or
 * the wedding after death, the earliest year of an alternative birth or death
 * record's date (spec 196 K1.1; four digits), the godparent's name (NFC, trimmed);
 * none for a possible duplicate. The app's own types (spec 073 §7.6) name the
 * wedding's year of a marriage under 16, and the fact (and the wedding's year)
 * of a recorded age that differs. A finding marked "not an error" is matched by
 * this, so the same finding found again stays hidden.
 */
export function qualityFinding(issue: ValidationIssue): { kind: string; persons: string[]; subject?: string } {
    const persons = [...new Set((issue.personIds ?? []).map(String))].sort();
    let subject: string | undefined;
    if (issue.type === 'eventAfterDeath' || issue.type === 'weddingAfterDeath' || issue.type === 'marriageUnder16'
        || issue.type === 'altBirthDiffers' || issue.type === 'altDeathDiffers') {
        subject = issue.year !== undefined ? String(issue.year).padStart(4, '0') : undefined;
    } else if (issue.type === 'recordedAgeMismatch') {
        // The fact, and the wedding's year: a person's ages at two weddings and at the death are three findings.
        subject = [issue.field ?? '', issue.year !== undefined ? String(issue.year).padStart(4, '0') : ''].filter(Boolean).join(' ') || undefined;
    } else if (issue.type === 'sharedCopiesDiffer') {
        // The share itself: "Not an error" stays while its copies differ in whatever way.
        subject = issue.shareId;
    } else if (issue.type === 'marriageOrderClash') {
        // The order set by hand (spec 152 §4): "Not an error" holds for this order only.
        subject = issue.marriageOrder?.join(' ') || undefined;
    } else if (issue.type === 'houseNumbersOverlap') {
        // The house's id and both numbers (spec 145 T9): another pair of its numbers is another finding; the id
        // stays when the house's spelling or name changes.
        subject = [issue.houseId ?? issue.subject, ...(issue.houseNumbers ?? [])].map(x => x?.normalize('NFC').trim()).filter(Boolean).join(' · ') || undefined;
    } else if (issue.type === 'houseNoLocation') {
        subject = (issue.houseId ?? issue.subject)?.normalize('NFC').trim() || undefined;
    } else if (issue.type === 'houseNumberNoTown') {
        // The number and the fact's year, the same in every language (the subject shown is in the UI's).
        subject = [issue.houseNumber?.normalize('NFC').trim(), issue.year !== undefined ? String(issue.year).padStart(4, '0') : '']
            .filter(Boolean).join(' · ') || undefined;
    } else if (issue.type !== 'possibleDuplicate') {
        subject = issue.subject?.normalize('NFC').trim() || undefined;
    }
    return { kind: issue.type, persons, ...(subject ? { subject } : {}) };
}

/** One string for a finding (qualityFinding), to look it up in a set. */
export function qualityFindingKey(f: { kind: string; persons: readonly string[]; subject?: string }): string {
    return JSON.stringify([f.kind, [...f.persons].sort(), f.subject ?? '']);
}
