/**
 * Merge Import - Matching Module
 * Smart algorithms for matching persons between existing and incoming data
 */

import { parseFlexDate, yearOf } from '../dates.js';
import { PersonId, Person, Partnership, PrimaryName, StromData } from '../types.js';
import { sameImageSync } from '../image-equal.js';
import { bothSurnames, gendersCompatible, sexDiffers } from '../model-values.js';
import { sameSurname, withSurnameRules } from '../surnames.js';
import { detectPartnershipConflicts, AUTO_CONFIRM_SCORE, incomingAddedAsNew, existingTargetOf } from './executor.js';
import { matchOfIncoming } from './match-index.js';
import { RESEARCH_REFN_TYPE } from '../research-link.js';
import { fileBytesKeys, fileRecordKeys, idEvidence, sameFileRecord, strongIdIndex, StrongIdIndex } from './id-match.js';
import {
    PersonMatch,
    MatchConfidence,
    MatchReason,
    FieldConflict,
    MergeState,
    MergeStats,
    MergeTarget,
    MatchDecision
} from './types.js';

// ==================== ONE MATCHING PASS ====================

/**
 * What one matching pass (findMatches, findSimilarPersons) works out once.
 * A pass compares every incoming person with every person of the tree, so
 * the same names, surname pairs and dates come up again and again; each
 * answer here is a pure function of its strings (and of a tree that does not
 * change during the pass), so remembering it changes no result.
 */
interface MatchPass {
    normalized: Map<string, string>;
    similarity: Map<string, Map<string, number>>;
    firstNames: Map<string, Map<string, FirstNamesResult>>;
    lastNames: Map<string, Map<string, LastNameResult>>;
    sameSurname: Map<StromData, Map<string, Map<string, boolean>>>;
    /** bestLastNameMatch by tree, file and the two persons' surname signatures. */
    bestLastNames: Map<StromData, Map<StromData, Map<string, Map<string, LastNameResult>>>>;
    signatures: WeakMap<object, string>;
    /** extractYear and parseFlexDate by the date's text. */
    years: Map<string, number | null>;
    dates: Map<string, ReturnType<typeof parseFlexDate>>;
    /** firstNameMayQuickMatch by the two normalized first names. */
    firstNameBound: Map<string, Map<string, boolean>>;
    /** A tree's persons (in order) and their strong ids, by tree. */
    strongIds: Map<StromData, TreeStrongIds>;
}

/** A tree's persons in their order and the index of their strong ids. */
interface TreeStrongIds {
    persons: Person[];
    index: StrongIdIndex;
}

let matchPass: MatchPass | null = null;

/** The answer for (a, b) in a two-level memo, computed once. */
function memo2<V>(table: Map<string, Map<string, V>>, a: string, b: string, compute: () => V): V {
    let row = table.get(a);
    if (!row) table.set(a, row = new Map());
    let value = row.get(b);
    if (value === undefined && !row.has(b)) {
        value = compute();
        row.set(b, value);
    }
    return value as V;
}

/**
 * Run `fn` as one matching pass over these trees (see MatchPass); passes do
 * not nest (inside a pass `fn` simply runs in it). The trees must not change
 * while it runs. Cross-tree matching ("Also in" on the cards) runs its card
 * loop in one pass over the current tree and every other tree.
 */
export function inMatchPass<T>(trees: StromData[], fn: () => T): T {
    if (matchPass) return fn();
    return runInPass(newMatchPass(), trees, fn);
}

function newMatchPass(): MatchPass {
    return { normalized: new Map(), similarity: new Map(), firstNames: new Map(), lastNames: new Map(), sameSurname: new Map(), bestLastNames: new Map(), signatures: new WeakMap(), years: new Map(), dates: new Map(), firstNameBound: new Map(), strongIds: new Map() };
}

/**
 * Run `fn` in the given pass (a pass resumed part by part by findMatchesAsync
 * keeps what it worked out; between the parts no pass runs).
 */
function runInPass<T>(pass: MatchPass, trees: StromData[], fn: () => T): T {
    matchPass = pass;
    try {
        const run = trees.reduceRight<() => T>((inner, data) => () => withSurnameRules(data, inner), fn);
        return run();
    } finally {
        matchPass = null;
    }
}

/** A tree's persons and their strong-id index, remembered for the pass. */
function strongIdsOf(data: StromData): TreeStrongIds {
    const have = matchPass?.strongIds.get(data);
    if (have) return have;
    const persons = Object.values(data.persons);
    const made: TreeStrongIds = { persons, index: strongIdIndex(persons, data) };
    matchPass?.strongIds.set(data, made);
    return made;
}

/**
 * The tree has more than one person (of a name, or more than one "?") with
 * a strong id the incoming person has: the id does not say which one it is,
 * so it pairs none of them by itself — a match is only offered (spec 066
 * K3.2, as the research's rule (a)).
 */
function idNamesSeveral(incoming: Person, existingData: StromData, incomingData: StromData): boolean {
    if (existingData === incomingData || !incoming.originalIds?.length) return false;
    const tree = strongIdsOf(existingData);
    let found = 0;
    for (const at of tree.index.sharing(incoming, incomingData)) {
        if (!!tree.persons[at].isPlaceholder === !!incoming.isPlaceholder && ++found > 1) return true;
    }
    return false;
}

/** sameSurname, remembered for the pass. */
function sameSurnameIn(a: string, b: string, data: StromData): boolean {
    if (!matchPass) return sameSurname(a, b, data);
    let table = matchPass.sameSurname.get(data);
    if (!table) matchPass.sameSurname.set(data, table = new Map());
    return memo2(table, a, b, () => sameSurname(a, b, data));
}

// ==================== NAME NORMALIZATION ====================

/**
 * Letters that carry no combining mark in Unicode, so NFD leaves them intact
 * although a reader of Latin script treats them as a plain letter with an
 * accent (Łukasz = Lukasz, Straße = Strasse). Folded explicitly.
 */
const LETTER_FOLDS: Record<string, string> = {
    'ł': 'l', 'ß': 'ss', 'ø': 'o', 'æ': 'ae', 'œ': 'oe', 'đ': 'd', 'ð': 'd',
    'þ': 'th', 'ħ': 'h', 'ı': 'i', 'ŀ': 'l', 'ŧ': 't', 'ĸ': 'k', 'ŋ': 'n',
};

/**
 * Normalize text for comparison
 * Removes diacritics, converts to lowercase, trims. Letters and digits of
 * EVERY script survive (Cyrillic, Greek, CJK …) — only punctuation and marks
 * are dropped. A name made only of punctuation normalizes to '' and means
 * "no name": callers must treat '' as unknown, never as equal to another ''.
 */
export function normalizeName(text: string): string {
    const cache = matchPass?.normalized;
    if (!cache) return normalizeNameNow(text);
    let out = cache.get(text);
    if (out === undefined) cache.set(text, out = normalizeNameNow(text));
    return out;
}

function normalizeNameNow(text: string): string {
    return text
        .toLowerCase()
        .normalize('NFD')
        .replace(/\p{M}/gu, '')                           // Remove diacritics
        .replace(/[łßøæœđðþħıŀŧĸŋ]/g, ch => LETTER_FOLDS[ch] ?? ch)
        .replace(/[^\p{L}\p{N}\s]/gu, '')                // Remove special characters
        .trim()
        .replace(/\s+/g, ' ');                             // Normalize spaces
}

/**
 * Calculate string similarity using Levenshtein distance
 * Returns value between 0 (no match) and 1 (exact match)
 */
export function stringSimilarity(a: string, b: string): number {
    if (matchPass) return memo2(matchPass.similarity, a, b, () => stringSimilarityNow(a, b));
    return stringSimilarityNow(a, b);
}

function stringSimilarityNow(a: string, b: string): number {
    return normalizedSimilarity(normalizeName(a), normalizeName(b));
}

/** stringSimilarity of two names already normalized (normalizeName). */
function normalizedSimilarity(normalizedA: string, normalizedB: string): number {
    // No name is not a name: two blanks (or two names in a script the
    // normalizer cannot read) must never count as the same name.
    if (normalizedA.length === 0 || normalizedB.length === 0) return 0;
    if (normalizedA === normalizedB) return 1;

    const distance = levenshteinDistance(normalizedA, normalizedB);
    const maxLength = Math.max(normalizedA.length, normalizedB.length);

    return 1 - distance / maxLength;
}

/**
 * Levenshtein distance between two strings
 */
function levenshteinDistance(a: string, b: string): number {
    // Two rows of the matrix (row i of b against every prefix of a) are enough.
    let previous: number[] = [];
    for (let j = 0; j <= a.length; j++) previous[j] = j;

    for (let i = 1; i <= b.length; i++) {
        const current: number[] = [i];
        for (let j = 1; j <= a.length; j++) {
            if (b.charAt(i - 1) === a.charAt(j - 1)) {
                current[j] = previous[j - 1];
            } else {
                current[j] = Math.min(
                    previous[j - 1] + 1,   // substitution
                    current[j - 1] + 1,    // insertion
                    previous[j] + 1        // deletion
                );
            }
        }
        previous = current;
    }

    return previous[a.length];
}

// ==================== DATE HELPERS ====================

/**
 * Extract year from date string (YYYY-MM-DD or similar)
 */
function extractYear(dateStr: string | undefined): number | null {
    if (!dateStr) return null;
    let year = matchPass?.years.get(dateStr);
    if (year === undefined) {
        year = extractYearNow(dateStr);
        matchPass?.years.set(dateStr, year);
    }
    return year;
}

function extractYearNow(dateStr: string): number | null {
    const y = yearOf(dateStr);   // flex-aware ('~1880', '<1905-06' …)
    if (y !== null) return y;
    const match = dateStr.match(/(\d{4})/);
    return match ? parseInt(match[1]) : null;
}

/** parseFlexDate, once per text within a matching pass. */
function dateOf(text: string): ReturnType<typeof parseFlexDate> {
    if (!matchPass) return parseFlexDate(text);
    let date = matchPass.dates.get(text);
    if (date === undefined) matchPass.dates.set(text, date = parseFlexDate(text));
    return date;
}

/**
 * Two dates match "exactly" when their known components agree, ignoring the
 * flex qualifier: '~1880-05-15' vs '1880-05-15' is the same day recorded with
 * different certainty (GEDCOM imports are full of ABT dates). Unparseable
 * values fall back to string equality.
 */
function datesMatch(date1: string | undefined, date2: string | undefined): boolean {
    if (!date1 || !date2) return false;
    if (date1 === date2) return true;
    const a = dateOf(date1);
    const b = dateOf(date2);
    if (!a || !b) return false;
    return a.year === b.year && a.month === b.month && a.day === b.day;
}

/**
 * Check if two birth years match
 */
function yearsMatch(date1: string | undefined, date2: string | undefined): boolean {
    const year1 = extractYear(date1);
    const year2 = extractYear(date2);
    if (year1 === null || year2 === null) return false;
    return year1 === year2;
}

/**
 * Check if years are close (within tolerance)
 */
function yearsClose(date1: string | undefined, date2: string | undefined, tolerance: number = 2): boolean {
    const year1 = extractYear(date1);
    const year2 = extractYear(date2);
    if (year1 === null || year2 === null) return false;
    return Math.abs(year1 - year2) <= tolerance;
}

/**
 * Check if first names match considering middle names
 * Handles first word match and any word match for multi-part names
 */
type FirstNamesResult = { exact: boolean; firstWord: boolean; anyWord: boolean; prefix: boolean; matchedWord?: string };

function firstNamesMatch(name1: string, name2: string): FirstNamesResult {
    if (matchPass) return memo2(matchPass.firstNames, name1, name2, () => firstNamesMatchNow(name1, name2));
    return firstNamesMatchNow(name1, name2);
}

function firstNamesMatchNow(name1: string, name2: string): FirstNamesResult {
    const n1 = normalizeName(name1);
    const n2 = normalizeName(name2);

    // A missing name matches nothing
    if (!n1 || !n2) {
        return { exact: false, firstWord: false, anyWord: false, prefix: false };
    }

    // Exact match
    if (n1 === n2) {
        return { exact: true, firstWord: true, anyWord: true, prefix: true };
    }

    // Split into words
    const words1 = n1.split(' ').filter(w => w.length > 0);
    const words2 = n2.split(' ').filter(w => w.length > 0);

    // First word match
    const firstWord = words1[0] === words2[0];

    // Any word match - check if any word from name1 matches any word from name2
    let anyWord = false;
    let matchedWord: string | undefined;
    for (const w1 of words1) {
        for (const w2 of words2) {
            if (w1 === w2 && w1.length >= 2) { // At least 2 chars to avoid matching initials
                anyWord = true;
                matchedWord = w1;
                break;
            }
        }
        if (anyWord) break;
    }

    // Prefix match (one name starts with the other)
    const prefix = n1.startsWith(n2) || n2.startsWith(n1);

    return { exact: false, firstWord, anyWord, prefix, matchedWord };
}

/** The written-name fields matching reads. */
type SurnameFields = { lastName: string; marriedSurname?: string; nameVariants?: string[]; primaryName?: PrimaryName };

/**
 * What is actually written for this person: their surname, their surname
 * after marriage (another program may keep that one as THE surname), both as
 * one official name (spec 192 K1.3: another program's file has "Nováková
 * Dvořáková" as one surname) and their own spellings.
 */
function writtenSurnames(person: SurnameFields): string[] {
    const both = person.primaryName === 'both' && person.marriedSurname?.trim() ? bothSurnames(person) : '';
    return [person.lastName, person.marriedSurname ?? '', both, ...(person.nameVariants ?? [])].filter(Boolean);
}

/** The surname fields bestLastNameMatch reads, as one key. */
function surnameSignature(person: SurnameFields): string {
    const cache = matchPass?.signatures;
    let key = cache?.get(person);
    if (key === undefined) {
        key = JSON.stringify([person.lastName, person.marriedSurname ?? null, person.nameVariants ?? null, person.primaryName === 'both' ? 'both' : null]);
        cache?.set(person, key);
    }
    return key;
}

/** The best match across every written form of both names. */
function bestLastNameMatch(
    existing: SurnameFields,
    incoming: SurnameFields,
    existingData?: StromData,
    incomingData?: StromData,
): LastNameResult {
    if (!matchPass || !existingData || !incomingData) return bestLastNameMatchNow(existing, incoming, existingData, incomingData);
    let byIncomingData = matchPass.bestLastNames.get(existingData);
    if (!byIncomingData) matchPass.bestLastNames.set(existingData, byIncomingData = new Map());
    let table = byIncomingData.get(incomingData);
    if (!table) byIncomingData.set(incomingData, table = new Map());
    return memo2(table, surnameSignature(existing), surnameSignature(incoming),
        () => bestLastNameMatchNow(existing, incoming, existingData, incomingData));
}

function bestLastNameMatchNow(
    existing: SurnameFields,
    incoming: SurnameFields,
    existingData?: StromData,
    incomingData?: StromData,
): LastNameResult {
    // A rule (Fíšek/Fíšková) or a group the user entered is not a similarity
    // question — it is an answer, so it does not go near the fuzzy comparison.
    // Both the birth surname and the one after marriage are asked.
    const surnames = (p: SurnameFields): string[] => [p.lastName, p.marriedSurname ?? ''].filter(Boolean);
    const rulesSay = (data?: StromData): boolean =>
        !!data && (sameSurnameIn(existing.lastName, incoming.lastName, data)
            || surnames(existing).some(a => surnames(incoming).some(b => sameSurnameIn(a, b, data))));
    if (rulesSay(existingData) || rulesSay(incomingData)) {
        return { exact: true, similar: true, similarity: 1.0 };
    }

    // Otherwise compare what is WRITTEN — never the generated forms. Every Czech
    // surname has an -ová form and they all rhyme: feeding those to the fuzzy
    // matcher made Fíšková/Svobodová look 0.33 alike where Fíšek/Svoboda are
    // 0, which was enough to push two unrelated families over the threshold.
    let best = lastNamesSimilar(existing.lastName, incoming.lastName);
    for (const a of writtenSurnames(existing)) {
        for (const b of writtenSurnames(incoming)) {
            const match = lastNamesSimilar(a, b);
            if (match.similarity > best.similarity || (match.exact && !best.exact)) best = match;
        }
    }
    return best;
}

/**
 * Check if last names are similar (handles typos and spelling variations)
 */
type LastNameResult = { exact: boolean; similar: boolean; similarity: number };

function lastNamesSimilar(name1: string, name2: string): LastNameResult {
    if (matchPass) return memo2(matchPass.lastNames, name1, name2, () => lastNamesSimilarNow(name1, name2));
    return lastNamesSimilarNow(name1, name2);
}

function lastNamesSimilarNow(name1: string, name2: string): LastNameResult {
    const n1 = normalizeName(name1);
    const n2 = normalizeName(name2);

    // A missing surname is unknown, not equal to another missing one
    if (!n1 || !n2) {
        return { exact: false, similar: false, similarity: 0 };
    }

    if (n1 === n2) {
        return { exact: true, similar: true, similarity: 1.0 };
    }

    const similarity = stringSimilarity(name1, name2);

    // Consider similar if one is prefix of other or high similarity
    const isPrefix = n1.startsWith(n2) || n2.startsWith(n1);
    const similar = similarity >= 0.7 || isPrefix;

    return { exact: false, similar, similarity };
}

// ==================== HELPER FUNCTIONS ====================

/**
 * Get partners of a person from data
 */
function getPartners(person: Person, data: StromData): Person[] {
    const partners: Person[] = [];
    for (const partnershipId of person.partnerships) {
        const partnership = data.partnerships[partnershipId];
        if (partnership) {
            const partnerId = partnership.person1Id === person.id
                ? partnership.person2Id
                : partnership.person1Id;
            const partner = data.persons[partnerId];
            if (partner) partners.push(partner);
        }
    }
    return partners;
}

/**
 * Get children of a person from data
 */
function getChildren(person: Person, data: StromData): Person[] {
    const children: Person[] = [];
    for (const childId of person.childIds) {
        const child = data.persons[childId];
        if (child) children.push(child);
    }
    return children;
}

/**
 * Get parents of a person from data
 */
function getParents(person: Person, data: StromData): Person[] {
    const parents: Person[] = [];
    for (const parentId of person.parentIds) {
        const parent = data.persons[parentId];
        if (parent) parents.push(parent);
    }
    return parents;
}

/**
 * The siblings of a person through a parent of no name (a "?"): nothing
 * pairs that parent by its name, so the siblings are what relate the person
 * to the matched ones. Siblings through a named parent are reached through
 * that parent.
 */
function getSiblingsThroughStandIns(person: Person, data: StromData): Person[] {
    const siblings = new Set<Person>();
    for (const parentId of person.parentIds) {
        const parent = data.persons[parentId];
        if (!parent?.isPlaceholder) continue;
        for (const childId of parent.childIds) {
            const child = data.persons[childId];
            if (child && child.id !== person.id) siblings.add(child);
        }
    }
    return [...siblings];
}

/**
 * The in-laws of a person through a spouse of no name (a "?"): the partners
 * of the person's "?" children and the parents of the person's "?" partners.
 * Nothing pairs that "?" by its name, so they are what relate the person to
 * the matched ones.
 */
function getInLawsThroughStandIns(person: Person, data: StromData): Person[] {
    const inLaws = new Set<Person>();
    for (const child of getChildren(person, data)) {
        if (!child.isPlaceholder) continue;
        for (const partner of getPartners(child, data)) if (partner.id !== person.id) inLaws.add(partner);
    }
    for (const partner of getPartners(person, data)) {
        if (!partner.isPlaceholder) continue;
        for (const parent of getParents(partner, data)) if (parent.id !== person.id) inLaws.add(parent);
    }
    return [...inLaws];
}

// ==================== MATCHING ALGORITHM ====================

/**
 * Match candidate with detailed scoring info
 */
interface MatchCandidate {
    existingId: PersonId;
    score: number;
    reasons: MatchReason[];
}

/** A pair's score; `cap` bounds it with any bonus added later (only offered, never auto-confirmed). */
interface ScoreResult {
    score: number;
    reasons: MatchReason[];
    cap?: number;
    /** A shared strong id the names, sex and birth years agree with: the same person. */
    idConfirmed?: boolean;
}

/** A strong id both files give the person (`_UID`, `_FSFTID`…) that the rest agrees with: the same person. */
const ID_MATCH_SCORE = 100;
/** A shared strong id the rest does not agree with: at least a candidate to look at, nothing more. */
const ID_CANDIDATE_SCORE = 60;
/** The most two birth (else baptism) years may differ for a shared strong id to confirm a match. */
const ID_MAX_YEAR_GAP = 3;
/** The same xref or RIN in files of one program: a contribution to a name match. */
const WEAK_ID_BONUS = 25;

/** The highest score of a match that is only offered (below the auto-confirm bar). */
function offerOnlyCap(): number {
    return AUTO_CONFIRM_SCORE - 1;
}

/** The year a person was born, else baptized; null when neither is known. */
function birthOrBaptismYear(person: Person): number | null {
    const born = yearOf(person.birthDate);
    if (born !== null) return born;
    const baptism = person.events?.find(e => e.type === 'baptism' && e.date);
    return baptism ? yearOf(baptism.date) : null;
}

/** A shared strong id that is only a hint: offered with its reason, below the auto-confirm bar. */
function idCandidate(score: number, reasons: MatchReason[]): ScoreResult {
    const cap = offerOnlyCap();
    const out: MatchReason[] = reasons.includes('id') ? [...reasons] : ['id', ...reasons];
    return { score: Math.min(Math.max(score, ID_CANDIDATE_SCORE), cap), reasons: out, cap };
}

/** A base score plus a relationship bonus, within 100 and the base's cap. */
function withBonus(base: ScoreResult, bonus: number): number {
    return Math.min(base.score + bonus, base.cap ?? 100);
}

/**
 * Find matches between incoming persons and existing persons
 * Uses multiple strategies for smart matching
 */
export function findMatches(
    existingData: StromData,
    incomingData: StromData,
    opts: MatchOptions = {}
): PersonMatch[] {
    return inMatchPass([existingData, incomingData], () => {
        const steps = findMatchesSteps(existingData, incomingData, { done: 0 }, opts);
        for (;;) {
            const step = steps.next();
            if (step.done) return step.value;
        }
    });
}

/** What the import is, for the matching. */
export interface MatchOptions {
    /**
     * The import answers a share of the tree (a relative's reply, a change
     * packet): its person of a tree person's id is that person, whatever its
     * names say (the living come back protected, as initials).
     */
    sameIds?: boolean;
}

/** The matching options of a merge: a reply to a share pairs by the tree's ids (1210 C5). */
export function matchOptionsOf(state: Pick<MergeState, 'wizard'>): MatchOptions {
    return state.wizard?.choices.source.kind === 'share' ? { sameIds: true } : {};
}

/** How far a matching run is: work units done (each incoming person with a name counts twice, see findMatchesAsync). */
interface MatchProgress {
    done: number;
}

/** Options of findMatchesAsync. */
export interface FindMatchesAsyncOptions {
    /** Called between the parts: `done` of `total` work units (each incoming person with a name twice: the scored pass and the relaxed one). */
    onProgress?: (done: number, total: number) => void;
    /** Stops the run: the promise rejects with an AbortError, nothing of the caller changes. */
    signal?: AbortSignal;
    /** The most incoming persons compared in one part (a part also ends after about 40 ms). */
    chunk?: number;
    /** What the import is (matchOptionsOf). */
    match?: MatchOptions;
}

/** A part of an asynchronous matching run ends after this long, so the window keeps answering. */
const MATCH_SLICE_MS = 40;

function abortError(): Error {
    try {
        return new DOMException('The comparison was stopped', 'AbortError');
    } catch {
        const e = new Error('The comparison was stopped');
        e.name = 'AbortError';
        return e;
    }
}

/**
 * findMatches in parts (spec 134 K3.5): the same result, with the event loop
 * free between the parts (a 10 000-person tree no longer freezes the window).
 * `onProgress` reports work units; `signal` stops it (AbortError). The trees
 * must not change while it runs.
 */
export async function findMatchesAsync(
    existingData: StromData,
    incomingData: StromData,
    options: FindMatchesAsyncOptions = {}
): Promise<PersonMatch[]> {
    const { onProgress, signal, chunk = 250, match = {} } = options;
    const total = 2 * Object.values(incomingData.persons).filter(p => !p.isPlaceholder).length;
    const progress: MatchProgress = { done: 0 };
    const pass = newMatchPass();
    const trees = [existingData, incomingData];
    const steps = findMatchesSteps(existingData, incomingData, progress, match);
    try {
        for (;;) {
            if (signal?.aborted) throw abortError();
            const started = Date.now();
            const result = runInPass(pass, trees, () => {
                for (let i = 0; i < Math.max(1, chunk); i++) {
                    const step = steps.next();
                    if (step.done) return step;
                    if (Date.now() - started >= MATCH_SLICE_MS) break;
                }
                return null;
            });
            if (result) {
                onProgress?.(total, total);
                return result.value;
            }
            onProgress?.(Math.min(progress.done, total), total);
            await new Promise<void>(resolve => setTimeout(resolve, 0));
        }
    } finally {
        steps.return([]);
    }
}

/**
 * The pairs findMatches gives for two trees do not depend on any decision,
 * so the comparison of a merge (step 1's, in parts) serves the later
 * recalculations of the same merge (K3.3): a decision on a 10 000-person tree
 * recalculates its undecided pairs without matching the trees again. Kept per
 * merge state while it stands over the same two trees of the same size;
 * handed out as copies (a pair's differences take answers).
 */
const matchMemo = new WeakMap<MergeState, { existing: StromData; incoming: StromData; size: string; matches: PersonMatch[] }>();

function treesSize(existingData: StromData, incomingData: StromData): string {
    const n = (d: StromData): string => `${Object.keys(d.persons).length}/${Object.keys(d.partnerships).length}`;
    return `${n(existingData)}|${n(incomingData)}`;
}

function copyMatch(m: PersonMatch): PersonMatch {
    return { ...m, reasons: [...m.reasons], conflicts: m.conflicts.map(c => ({ ...c })) };
}

/** The pairs of the merge's two trees, from its comparison when it stands over the same trees. */
function matchesOf(state: MergeState): PersonMatch[] {
    const memo = matchMemo.get(state);
    if (memo && memo.existing === state.existingData && memo.incoming === state.incomingData
        && memo.size === treesSize(state.existingData, state.incomingData)) {
        return memo.matches.map(copyMatch);
    }
    const found = findMatches(state.existingData, state.incomingData, matchOptionsOf(state));
    rememberMatches(state, found);
    return found;
}

function rememberMatches(state: MergeState, found: readonly PersonMatch[]): void {
    matchMemo.set(state, {
        existing: state.existingData, incoming: state.incomingData,
        size: treesSize(state.existingData, state.incomingData), matches: found.map(copyMatch),
    });
}

/** findMatches as steps: a step after each incoming person of the two scoring passes (the work of a pass runs in its caller's match pass). */
function* findMatchesSteps(
    existingData: StromData,
    incomingData: StromData,
    progress: MatchProgress,
    opts: MatchOptions = {}
): Generator<void, PersonMatch[], void> {
    const matches: PersonMatch[] = [];
    const usedExisting = new Set<PersonId>();
    const usedIncoming = new Set<PersonId>();

    // A reply to a share of the tree: its people of the tree's ids are the tree's people (1210 C5).
    if (opts.sameIds) matches.push(...matchSharedTree(existingData, incomingData, usedExisting, usedIncoming));

    // Phase 0: the people an earlier merge of the same source brought or
    // joined are those people again (K1.5), whatever their details score.
    matches.push(...matchMergedBefore(existingData, incomingData, usedExisting, usedIncoming));

    // Phase 0b: a person of one name only (or none) has too little to score by;
    // the same file read again names them by its record.
    matches.push(...matchSameFileOneNamed(existingData, incomingData, usedExisting, usedIncoming));
    matches.push(...matchSameResearchOneNamed(existingData, incomingData, usedExisting, usedIncoming));

    // Phase 1: Find direct matches (high confidence first)
    const directMatches = yield* findDirectMatches(existingData, incomingData, usedExisting, usedIncoming, progress);
    matches.push(...directMatches);

    // Phase 2: Propagate from confirmed matches (partner/family suggestions).
    // Runs to a FIXPOINT: a freshly propagated match seeds the next round, so
    // a chain grandparent->parent->child resolves even when only the first
    // link matched directly. Bounded by persons count (each round must claim
    // at least one new incoming person via usedIncoming).
    let seeds = matches;
    const maxRounds = Object.keys(incomingData.persons).length;
    for (let round = 0; round < maxRounds; round++) {
        const propagatedMatches = propagateFromMatches(
            existingData, incomingData, seeds, usedExisting, usedIncoming
        );
        if (propagatedMatches.length === 0) break;
        matches.push(...propagatedMatches);
        seeds = propagatedMatches;
    }

    // Phase 2a: a person the name scores leave out (no surname, no dates — a
    // tree loaded before files' ids were kept has nothing else to pair by)
    // is the one of the same name related the same way to a matched person.
    const sameNameBlocked = new Set<PersonId>();
    let sameNameSeeds = matches;
    for (let round = 0; round < maxRounds; round++) {
        const found = matchSameNamedRelatives(
            existingData, incomingData, sameNameSeeds, usedExisting, usedIncoming, sameNameBlocked, matches
        );
        if (found.length === 0) break;
        matches.push(...found);
        sameNameSeeds = found;
    }

    // Phase 2b: persons whose given name is unknown ('?' or empty) have no
    // name to match by. One is proposed through a matched relative instead —
    // always for review, and it seeds only further persons of unknown name.
    const unknownBlocked = new Set<PersonId>();
    let unknownSeeds = matches;
    for (let round = 0; round < maxRounds; round++) {
        const found = matchUnknownNamedRelatives(
            existingData, incomingData, unknownSeeds, usedExisting, usedIncoming, unknownBlocked, matches
        );
        if (found.length === 0) break;
        matches.push(...found);
        unknownSeeds = found;
    }

    // Phase 2c: the "?" a file's family of one named parent got for the other
    // parent pairs with the "?" of that very family record in the tree.
    matches.push(...matchFamilyRecordStandIns(existingData, incomingData, matches, usedExisting, usedIncoming));

    // Phase 2d (spec 134 K10.6): the partner of a joined person whose shared
    // children are joined too is the tree's partner of those children, even
    // under another surname (birth × after marriage) — offered, never joined
    // by this alone. A weaker pair without that evidence gives way (its
    // persons are free again for Phase 3); a pair found here seeds the
    // propagation again.
    const joined = new Map<PersonId, PersonId>();
    for (const m of matches) if (m.score >= AUTO_CONFIRM_SCORE) joined.set(m.incomingId, m.existingId);
    let familySeeds = applySharedChildrenSpouses(existingData, incomingData, joined, matches, usedExisting, usedIncoming, mayGiveWay);
    for (let round = 0; round < maxRounds && familySeeds.length; round++) {
        familySeeds = propagateFromMatches(existingData, incomingData, familySeeds, usedExisting, usedIncoming);
        matches.push(...familySeeds);
    }

    // Phase 3: Find remaining matches with lower threshold
    const remainingMatches = yield* findRemainingMatches(
        existingData, incomingData, usedExisting, usedIncoming, progress
    );
    matches.push(...remainingMatches);

    // Last, of the people nobody was found for: the same name and dates with another sex.
    matches.push(...findSexDiffering(existingData, incomingData, usedExisting, usedIncoming, !!opts.sameIds));

    // Sort by confidence and score
    matches.sort((a, b) => {
        const confOrder = { high: 0, medium: 1, low: 2 };
        const confDiff = confOrder[a.confidence] - confOrder[b.confidence];
        if (confDiff !== 0) return confDiff;
        return b.score - a.score;
    });

    return matches;
}

/**
 * A family record of a file names one parent; the import stands a "?" in for
 * the other (no ids: the file has no record of it). Merging the same file
 * again, that "?" is the "?" the tree has in the same family record (same
 * program, same xref) of the person the named parent merged into.
 */
function matchFamilyRecordStandIns(
    existingData: StromData,
    incomingData: StromData,
    matches: readonly PersonMatch[],
    usedExisting: Set<PersonId>,
    usedIncoming: Set<PersonId>
): PersonMatch[] {
    const target = new Map<PersonId, PersonId>();
    for (const m of matches) if (m.score >= AUTO_CONFIRM_SCORE) target.set(m.incomingId, m.existingId);
    const standIn = (p: Person | undefined): p is Person => !!p?.isPlaceholder && !p.originalIds?.length;
    const found: PersonMatch[] = [];
    for (const incomingUnion of Object.values(incomingData.partnerships)) {
        if (!incomingUnion.originalIds?.length) continue;
        for (const [named, other] of [[incomingUnion.person1Id, incomingUnion.person2Id], [incomingUnion.person2Id, incomingUnion.person1Id]]) {
            const incoming = incomingData.persons[other];
            const existingNamed = target.get(named);
            if (!existingNamed || !standIn(incoming) || usedIncoming.has(incoming.id)) continue;
            const existingUnion = (existingData.persons[existingNamed]?.partnerships ?? [])
                .map(id => existingData.partnerships[id])
                .find(u => !!u && sameFileRecord(u, incomingUnion, existingData, incomingData));
            if (!existingUnion) continue;
            const existingOther = existingUnion.person1Id === existingNamed ? existingUnion.person2Id : existingUnion.person1Id;
            const existing = existingData.persons[existingOther];
            if (!standIn(existing) || usedExisting.has(existing.id) || !gendersCompatible(existing.gender, incoming.gender)) continue;
            found.push({
                existingId: existing.id,
                incomingId: incoming.id,
                confidence: scoreToConfidence(ID_MATCH_SCORE),
                reasons: ['id'],
                score: ID_MATCH_SCORE,
                existingPerson: existing,
                incomingPerson: incoming,
                conflicts: detectConflicts(existing, incoming)
            });
            usedExisting.add(existing.id);
            usedIncoming.add(incoming.id);
        }
    }
    return found;
}

/**
 * Phase 1: Find direct matches using multiple strategies
 */
/**
 * A reply to a share of the tree (MatchOptions.sameIds, 1210 C5): the file
 * the relative answers was made from this tree, so its person of a tree
 * person's id is that person, also a living one whose names came back as
 * initials (never a "maybe" or a new person). A person the relative added
 * has an id of its own. Only while the "?" and the sex agree.
 */
function matchSharedTree(
    existingData: StromData,
    incomingData: StromData,
    usedExisting: Set<PersonId>,
    usedIncoming: Set<PersonId>,
): PersonMatch[] {
    const out: PersonMatch[] = [];
    for (const incoming of Object.values(incomingData.persons)) {
        const existing = existingData.persons[incoming.id];
        if (!existing || usedExisting.has(existing.id) || usedIncoming.has(incoming.id)) continue;
        if (!!existing.isPlaceholder !== !!incoming.isPlaceholder || !gendersCompatible(existing.gender, incoming.gender)) continue;
        out.push({
            existingId: existing.id,
            incomingId: incoming.id,
            confidence: scoreToConfidence(MERGED_BEFORE_SCORE),
            reasons: ['shared_tree'],
            score: MERGED_BEFORE_SCORE,
            existingPerson: existing,
            incomingPerson: incoming,
            conflicts: detectConflicts(existing, incoming),
        });
        usedExisting.add(existing.id);
        usedIncoming.add(incoming.id);
    }
    return out;
}

/** A person an earlier merge of the same source brought or joined (Phase 0). */
const MERGED_BEFORE_SCORE = 100;

/**
 * Phase 0 (spec 134 K1.5, K0.7): the people an earlier merge of the same
 * source brought into the tree or joined with its people. The tree's merge
 * records name the source's id of each (MergeRecord.joined, .from; an added
 * person without an entry kept its id): the incoming person of that id is
 * the tree's person again — a name alone, or a pair added as new after
 * step 2, would otherwise be offered to decide once more, and adding it as
 * new would duplicate it. A file read again gives its people new ids: there
 * the record's people pair by the record of the file they came from
 * (program + xref) when the file is the same (its import's SHA-256 is the
 * record's fingerprint). Only while both persons are there (an undone merge,
 * a person removed since: no pair), the sex and the "?" agree; the latest
 * merge first, each person pairs once.
 */
function matchMergedBefore(
    existingData: StromData,
    incomingData: StromData,
    usedExisting: Set<PersonId>,
    usedIncoming: Set<PersonId>,
): PersonMatch[] {
    const records = (existingData.merges ?? []).filter(r => r.state !== 'undone')
        .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    if (records.length === 0) return [];
    const out: PersonMatch[] = [];
    const pair = (treeId: PersonId, incomingId: PersonId): void => {
        if (usedExisting.has(treeId) || usedIncoming.has(incomingId)) return;
        const existing = existingData.persons[treeId];
        const incoming = incomingData.persons[incomingId];
        if (!existing || !incoming || !!existing.isPlaceholder !== !!incoming.isPlaceholder) return;
        if (!gendersCompatible(existing.gender, incoming.gender)) return;
        out.push({
            existingId: treeId,
            incomingId,
            confidence: scoreToConfidence(MERGED_BEFORE_SCORE),
            reasons: ['merged_before'],
            score: MERGED_BEFORE_SCORE,
            existingPerson: existing,
            incomingPerson: incoming,
            conflicts: detectConflicts(existing, incoming),
        });
        usedExisting.add(treeId);
        usedIncoming.add(incomingId);
    };
    const shas = new Set((incomingData.imports ?? []).map(r => r.sha).filter((sha): sha is string => !!sha));
    let incomingKeys: Array<[PersonId, Set<string>]> | null = null;
    for (const record of records) {
        for (const [treeId, sourceId] of record.joined) pair(treeId, sourceId);
        for (const treeId of record.added) pair(treeId, (record.from?.[treeId] ?? treeId) as PersonId);
        if (!record.source.fingerprint || !shas.has(record.source.fingerprint)) continue;
        const byKey = new Map<string, PersonId>();
        for (const treeId of [...record.added, ...record.joined.map(([id]) => id)]) {
            const person = existingData.persons[treeId];
            if (!person || usedExisting.has(treeId)) continue;
            for (const key of fileRecordKeys(person, existingData)) if (!byKey.has(key)) byKey.set(key, treeId);
        }
        if (byKey.size === 0) continue;
        incomingKeys ??= Object.values(incomingData.persons).map(p => [p.id, fileRecordKeys(p, incomingData)]);
        for (const [incomingId, keys] of incomingKeys) {
            if (usedIncoming.has(incomingId)) continue;
            for (const key of keys) {
                const treeId = byKey.get(key);
                if (treeId && !usedExisting.has(treeId)) { pair(treeId, incomingId); break; }
            }
        }
    }
    return out;
}

/** A person of a surname alone, a given name alone or no name. */
function isOneNamed(p: Person): boolean {
    return hasUnknownGivenName(p) || normalizeName(p.lastName) === '';
}

/** The sex and what the file gives of the name agree with the tree's person. */
function givenNamesAgree(existing: Person, incoming: Person, existingData: StromData, incomingData: StromData): boolean {
    return gendersCompatible(existing.gender, incoming.gender)
        && (hasUnknownGivenName(incoming) || firstNamesMatch(existing.firstName, incoming.firstName).exact)
        && (normalizeName(incoming.lastName) === '' || bestLastNameMatch(existing, incoming, existingData, incomingData).exact);
}

/** A person's number in a research (its REFN of the research's type), or ''. */
function researchNumber(p: Person): string {
    return p.refnType === RESEARCH_REFN_TYPE ? p.refn?.trim() ?? '' : '';
}

/** What a person's record says besides the name, compared as one text. */
function ownDetails(p: Person): string {
    return JSON.stringify([p.birthDate, p.birthPlace, p.deathDate, p.deathPlace, p.notes].map(v => v ?? '')
        .concat((p.events ?? []).map(e => JSON.stringify([e.type, e.date ?? '', e.place ?? '', e.note ?? ''])).sort()));
}

/**
 * Phase 0b for a file of Strom Research: the tree keeps no import record of
 * it (no SHA-256), but its people carry their numbers of the research. Two
 * researches number from P0001 both, so a number counts only when the file
 * and the tree are of one research: most of the fully named people of a
 * shared number are of one name too. The person of one name is then the
 * tree's of the same number, name, sex and details; anything that differs
 * (a changed file) is left to the scores as before.
 */
function matchSameResearchOneNamed(
    existingData: StromData,
    incomingData: StromData,
    usedExisting: Set<PersonId>,
    usedIncoming: Set<PersonId>,
): PersonMatch[] {
    if (existingData === incomingData) return [];
    const wanted = Object.values(incomingData.persons)
        .filter(p => !p.isPlaceholder && !usedIncoming.has(p.id) && isOneNamed(p) && researchNumber(p));
    if (wanted.length === 0) return [];

    const byNumber = new Map<string, Person[]>();
    for (const person of Object.values(existingData.persons)) {
        const number = person.isPlaceholder ? '' : researchNumber(person);
        if (!number) continue;
        const list = byNumber.get(number);
        if (list) list.push(person); else byNumber.set(number, [person]);
    }
    let agree = 0;
    let differ = 0;
    for (const incoming of Object.values(incomingData.persons)) {
        if (incoming.isPlaceholder || isOneNamed(incoming)) continue;
        const same = byNumber.get(researchNumber(incoming));
        if (!same) continue;
        if (same.some(p => givenNamesAgree(p, incoming, existingData, incomingData))) agree++; else differ++;
    }
    if (agree <= differ) return [];

    const out: PersonMatch[] = [];
    for (const incoming of wanted) {
        const details = ownDetails(incoming);
        const existing = byNumber.get(researchNumber(incoming))?.find(p => !usedExisting.has(p.id)
            && isOneNamed(p) && givenNamesAgree(p, incoming, existingData, incomingData) && ownDetails(p) === details);
        if (!existing) continue;
        out.push({
            existingId: existing.id,
            incomingId: incoming.id,
            confidence: scoreToConfidence(ID_MATCH_SCORE),
            reasons: ['id'],
            score: ID_MATCH_SCORE,
            existingPerson: existing,
            incomingPerson: incoming,
            conflicts: detectConflicts(existing, incoming),
        });
        usedExisting.add(existing.id);
        usedIncoming.add(incoming.id);
    }
    return out;
}

/**
 * Phase 0b: a person the file knows by a surname alone, a given name alone or
 * no name at all (`1 NAME /Habr/`, no family) is too little for the name
 * scores and was added once more by every merge of the same file. The record
 * of that number in the very same file (its bytes, by SHA-256) is that
 * person: joined while what the file gives of the name and the sex still
 * agrees with the tree; when the tree says otherwise since, only offered. Two
 * records of one surname are two people: their numbers differ. Another file
 * (also a changed export of the same program) tells nothing here.
 */
function matchSameFileOneNamed(
    existingData: StromData,
    incomingData: StromData,
    usedExisting: Set<PersonId>,
    usedIncoming: Set<PersonId>,
): PersonMatch[] {
    const treeShas = new Set((existingData.imports ?? []).map(r => r.sha).filter(sha => !!sha));
    if (existingData === incomingData || !(incomingData.imports ?? []).some(r => treeShas.has(r.sha))) return [];

    const byKey = new Map<string, Person[]>();
    for (const person of Object.values(existingData.persons)) {
        if (usedExisting.has(person.id)) continue;
        for (const key of fileBytesKeys(person, existingData)) {
            const list = byKey.get(key);
            if (list) list.push(person); else byKey.set(key, [person]);
        }
    }
    const agrees = (existing: Person, incoming: Person): boolean => givenNamesAgree(existing, incoming, existingData, incomingData);

    const out: PersonMatch[] = [];
    for (const incoming of Object.values(incomingData.persons)) {
        if (usedIncoming.has(incoming.id)) continue;
        if (!isOneNamed(incoming)) continue;
        const same = [...fileBytesKeys(incoming, incomingData)].flatMap(key => byKey.get(key) ?? [])
            .filter(p => !usedExisting.has(p.id) && !!p.isPlaceholder === !!incoming.isPlaceholder);
        // Several: copies the earlier merges of the file added; the first of them that agrees.
        const sure = same.find(p => agrees(p, incoming));
        const existing = sure ?? same[0];
        if (!existing) continue;
        const score = sure ? ID_MATCH_SCORE : ID_CANDIDATE_SCORE;
        out.push({
            existingId: existing.id,
            incomingId: incoming.id,
            confidence: scoreToConfidence(score),
            reasons: ['id'],
            score,
            existingPerson: existing,
            incomingPerson: incoming,
            conflicts: detectConflicts(existing, incoming),
        });
        usedExisting.add(existing.id);
        usedIncoming.add(incoming.id);
    }
    return out;
}

function* findDirectMatches(
    existingData: StromData,
    incomingData: StromData,
    usedExisting: Set<PersonId>,
    usedIncoming: Set<PersonId>,
    progress: MatchProgress
): Generator<void, PersonMatch[], void> {
    const matches: PersonMatch[] = [];

    // A strong id both files give a person decides first: a name match of
    // another incoming person must not take the existing person it names.
    // A nameless record of the file (a MyHeritage spouse known by its ids alone,
    // read as a "?") pairs only with such a record of the same id: the same
    // file merged again, its couples then are the same couples (P-c, spec 066).
    // Only the tree's persons sharing a strong id with the record can pass the
    // id check below: the index finds them, in the tree's order.
    // An id more persons of the tree have pairs none of them here (only offered below).
    // Persons of the file sharing an id: the first in the file's order the
    // id confirms takes the person, the others cannot take it again.
    const { persons: existingPersons, index: idIndex } = strongIdsOf(existingData);
    const incomingPersons = Object.values(incomingData.persons);
    for (const incoming of incomingPersons) {
        if (!incoming.originalIds?.length) continue;
        if (usedIncoming.has(incoming.id)) continue;
        if (idNamesSeveral(incoming, existingData, incomingData)) continue;
        for (const at of idIndex.sharing(incoming, incomingData)) {
            const existing = existingPersons[at];
            if (!!existing.isPlaceholder !== !!incoming.isPlaceholder || usedExisting.has(existing.id)) continue;
            if (!gendersCompatible(existing.gender, incoming.gender)) continue;
            if (!idEvidence(existing, incoming, existingData, incomingData).same) continue;
            // (No name to compare for a nameless one: its strong id is all the file says of it.)
            if (!incoming.isPlaceholder && !calculateMatchScore(existing, incoming, existingData, incomingData).idConfirmed) continue;
            matches.push({
                existingId: existing.id,
                incomingId: incoming.id,
                confidence: scoreToConfidence(ID_MATCH_SCORE),
                reasons: ['id'],
                score: ID_MATCH_SCORE,
                existingPerson: existing,
                incomingPerson: incoming,
                conflicts: detectConflicts(existing, incoming)
            });
            usedExisting.add(existing.id);
            usedIncoming.add(incoming.id);
            break;
        }
    }

    // Process each incoming person. Names too different score nothing (unless
    // a strong id is shared): only the people whose names may pass are scored.
    const byName = new NameIndex(existingPersons);
    for (const incoming of incomingPersons) {
        if (incoming.isPlaceholder) continue;
        progress.done++;
        yield;
        if (usedIncoming.has(incoming.id)) continue;

        const candidates: MatchCandidate[] = [];

        // Find potential candidates
        for (const at of byName.mayMatch(incoming, existingData, incomingData, idIndex.sharing(incoming, incomingData))) {
            const existing = existingPersons[at];
            if (existing.isPlaceholder) continue;
            if (usedExisting.has(existing.id)) continue;

            const result = calculateMatchScore(existing, incoming, existingData, incomingData);

            if (result.score >= 35) { // Lower threshold to catch more candidates
                candidates.push({
                    existingId: existing.id,
                    score: result.score,
                    reasons: result.reasons
                });
            }
        }

        // Sort by score (highest first)
        candidates.sort((a, b) => b.score - a.score);

        // Take best candidate if score is high enough
        if (candidates.length > 0) {
            const best = candidates[0];

            // Only accept if score is reasonable
            if (best.score >= 35) {
                const existingPerson = existingData.persons[best.existingId];
                const confidence = scoreToConfidence(best.score);
                const conflicts = detectConflicts(existingPerson, incoming);

                matches.push({
                    existingId: best.existingId,
                    incomingId: incoming.id,
                    confidence,
                    reasons: best.reasons,
                    score: best.score,
                    existingPerson,
                    incomingPerson: incoming,
                    conflicts
                });

                usedExisting.add(best.existingId);
                usedIncoming.add(incoming.id);
            }
        }
    }

    return matches;
}

/**
 * Phase 2: Propagate matches from confirmed ones
 * If A matches A', check if A's partner B matches A's partner B'
 */
function propagateFromMatches(
    existingData: StromData,
    incomingData: StromData,
    confirmedMatches: PersonMatch[],
    usedExisting: Set<PersonId>,
    usedIncoming: Set<PersonId>
): PersonMatch[] {
    const propagated: PersonMatch[] = [];

    for (const match of confirmedMatches) {
        // Only propagate from high/medium confidence matches
        if (match.confidence === 'low') continue;

        // Get partners of matched persons
        const existingPartners = getPartners(match.existingPerson, existingData);
        const incomingPartners = getPartners(match.incomingPerson, incomingData);

        // Try to match partners
        for (const incomingPartner of incomingPartners) {
            if (usedIncoming.has(incomingPartner.id)) continue;
            if (incomingPartner.isPlaceholder) continue;

            for (const existingPartner of existingPartners) {
                if (usedExisting.has(existingPartner.id)) continue;
                if (existingPartner.isPlaceholder) continue;

                // Calculate base score
                const baseResult = calculateMatchScore(
                    existingPartner, incomingPartner, existingData, incomingData
                );

                // Add bonus for being partner of matched person
                const partnerBonus = 20;
                const totalScore = withBonus(baseResult, partnerBonus);

                // Accept with lower threshold due to relationship context
                if (totalScore >= 30 || baseResult.score >= 25) {
                    const confidence = scoreToConfidence(totalScore);
                    const conflicts = detectConflicts(existingPartner, incomingPartner);
                    const reasons = [...baseResult.reasons];
                    if (!reasons.includes('partner_of_matched')) {
                        reasons.push('partner_of_matched');
                    }

                    propagated.push({
                        existingId: existingPartner.id,
                        incomingId: incomingPartner.id,
                        confidence,
                        reasons,
                        score: totalScore,
                        existingPerson: existingPartner,
                        incomingPerson: incomingPartner,
                        conflicts
                    });

                    usedExisting.add(existingPartner.id);
                    usedIncoming.add(incomingPartner.id);
                    break; // Only one partner match per incoming partner
                }
            }
        }

        // Get children and try to match them
        const existingChildren = getChildren(match.existingPerson, existingData);
        const incomingChildren = getChildren(match.incomingPerson, incomingData);

        for (const incomingChild of incomingChildren) {
            if (usedIncoming.has(incomingChild.id)) continue;
            if (incomingChild.isPlaceholder) continue;

            for (const existingChild of existingChildren) {
                if (usedExisting.has(existingChild.id)) continue;
                if (existingChild.isPlaceholder) continue;

                const baseResult = calculateMatchScore(
                    existingChild, incomingChild, existingData, incomingData
                );

                // Add bonus for being child of matched person
                const childBonus = 15;
                const totalScore = withBonus(baseResult, childBonus);

                if (totalScore >= 30 || baseResult.score >= 25) {
                    const confidence = scoreToConfidence(totalScore);
                    const conflicts = detectConflicts(existingChild, incomingChild);
                    const reasons = [...baseResult.reasons];
                    if (!reasons.includes('child_of_matched')) {
                        reasons.push('child_of_matched');
                    }

                    propagated.push({
                        existingId: existingChild.id,
                        incomingId: incomingChild.id,
                        confidence,
                        reasons,
                        score: totalScore,
                        existingPerson: existingChild,
                        incomingPerson: incomingChild,
                        conflicts
                    });

                    usedExisting.add(existingChild.id);
                    usedIncoming.add(incomingChild.id);
                    break;
                }
            }
        }

        // Get parents and try to match them
        const existingParents = getParents(match.existingPerson, existingData);
        const incomingParents = getParents(match.incomingPerson, incomingData);

        for (const incomingParent of incomingParents) {
            if (usedIncoming.has(incomingParent.id)) continue;
            if (incomingParent.isPlaceholder) continue;

            for (const existingParent of existingParents) {
                if (usedExisting.has(existingParent.id)) continue;
                if (existingParent.isPlaceholder) continue;

                // Gender must match for parents
                if (!gendersCompatible(existingParent.gender, incomingParent.gender)) continue;

                const baseResult = calculateMatchScore(
                    existingParent, incomingParent, existingData, incomingData
                );

                // Add bonus for being parent of matched person
                const parentBonus = 15;
                const totalScore = withBonus(baseResult, parentBonus);

                if (totalScore >= 30 || baseResult.score >= 25) {
                    const confidence = scoreToConfidence(totalScore);
                    const conflicts = detectConflicts(existingParent, incomingParent);
                    const reasons = [...baseResult.reasons];
                    if (!reasons.includes('parent_of_matched')) {
                        reasons.push('parent_of_matched');
                    }

                    propagated.push({
                        existingId: existingParent.id,
                        incomingId: incomingParent.id,
                        confidence,
                        reasons,
                        score: totalScore,
                        existingPerson: existingParent,
                        incomingPerson: incomingParent,
                        conflicts
                    });

                    usedExisting.add(existingParent.id);
                    usedIncoming.add(incomingParent.id);
                    break;
                }
            }
        }
    }

    return propagated;
}

/**
 * The least score of a partner offered through shared joined children
 * (spec 134 K10.6): 'medium', in Maybe the same; never above the
 * auto-confirm bar (a person decides).
 */
const SHARED_CHILDREN_SPOUSE_SCORE = 60;
/** What shared joined children add to the pair's own score. */
const SHARED_CHILDREN_BONUS = 20;

/** A pair of a weaker kind than shared joined children: it gives way to them (Phase 2d). */
function mayGiveWay(m: PersonMatch): boolean {
    return m.score < AUTO_CONFIRM_SCORE && !m.reasons.includes('id') && !m.reasons.includes('merged_before')
        && !m.reasons.includes('partner_shared_children') && !m.reasons.includes('manual');
}

/**
 * The surname one of a couple carries is the other's (Modřínová of a
 * Modřín): the surname after marriage, whatever field holds it.
 */
function surnameOfPartner(person: Person, partner: Person, data: StromData): boolean {
    const own = [person.lastName, person.marriedSurname ?? ''].filter(Boolean);
    return !!partner.lastName && own.some(s => sameSurnameIn(s, partner.lastName, data) || normalizeName(s) === normalizeName(partner.lastName));
}

/** A tree's person and an import's person a K10.6 pairing proposes, with the number of shared joined children. */
interface SharedChildrenSpouse {
    existing: Person;
    incoming: Person;
    children: number;
}

/**
 * The partners the shared children of joined persons name (spec 134 K10.6).
 * For every joined person of the import, each of their children that is
 * joined to a child of the joined counterpart names the child's other parent
 * on both sides: the import's parent and the tree's. An import's person
 * named so is proposed with the tree's person the most such children name
 * (a tie between two of the tree: none), when neither is joined already,
 * neither is a "?", their sex may be the same and their given names agree
 * (one of the given names the same, or one given name the start of the
 * other: an initial or a short form). A given name agreeing only as a start
 * also needs the surnames to agree: alike, or one of them the surname of the
 * person's partner there (the surname after marriage against the birth one).
 * A person of the tree proposed for two of the import: the one with more
 * children, a tie: none. Only the partners of joined persons are visited.
 */
function sharedChildrenSpouses(
    existingData: StromData,
    incomingData: StromData,
    joined: ReadonlyMap<PersonId, PersonId>
): SharedChildrenSpouse[] {
    const joinedTargets = new Set(joined.values());
    const named = new Map<PersonId, Map<PersonId, number>>();
    /** The import's partner of each proposed person, for the surname check (one joined parent the pair shares). */
    const partnersOf = new Map<string, [Person, Person]>();
    for (const [incomingId, existingId] of joined) {
        const incomingParent = incomingData.persons[incomingId];
        const existingParent = existingData.persons[existingId];
        if (!incomingParent || !existingParent) continue;
        for (const childId of incomingParent.childIds) {
            const existingChildId = joined.get(childId);
            const child = incomingData.persons[childId];
            const existingChild = existingChildId ? existingData.persons[existingChildId] : undefined;
            if (!child || !existingChild || !existingChild.parentIds.includes(existingParent.id)) continue;
            const incomingOthers = child.parentIds.filter(id => id !== incomingId);
            const existingOthers = existingChild.parentIds.filter(id => id !== existingParent.id);
            if (incomingOthers.length !== 1 || existingOthers.length !== 1) continue;
            const [incomingOther] = incomingOthers;
            const [existingOther] = existingOthers;
            if (joined.has(incomingOther) || joinedTargets.has(existingOther)) continue;
            let counts = named.get(incomingOther);
            if (!counts) named.set(incomingOther, counts = new Map());
            counts.set(existingOther, (counts.get(existingOther) ?? 0) + 1);
            partnersOf.set(`${incomingOther}\u0000${existingOther}`, [incomingParent, existingParent]);
        }
    }
    const proposals: SharedChildrenSpouse[] = [];
    for (const [incomingId, counts] of named) {
        let best: PersonId | null = null;
        let bestCount = 0;
        let tie = false;
        for (const [existingId, n] of counts) {
            if (n > bestCount) { best = existingId; bestCount = n; tie = false; }
            else if (n === bestCount) tie = true;
        }
        if (!best || tie) continue;
        const incoming = incomingData.persons[incomingId];
        const existing = existingData.persons[best];
        if (!incoming || !existing || incoming.isPlaceholder || existing.isPlaceholder) continue;
        if (!gendersCompatible(existing.gender, incoming.gender)) continue;
        const given = firstNamesMatch(existing.firstName, incoming.firstName);
        if (!given.exact && !given.firstWord && !given.anyWord) {
            if (!given.prefix) continue;
            const [incomingPartner, existingPartner] = partnersOf.get(`${incomingId}\u0000${best}`)!;
            const surnamesAgree = bestLastNameMatch(existing, incoming, existingData, incomingData).similar
                || surnameOfPartner(existing, existingPartner, existingData)
                || surnameOfPartner(incoming, incomingPartner, incomingData);
            if (!surnamesAgree) continue;
        }
        proposals.push({ existing, incoming, children: bestCount });
    }
    // One person of the tree for one person of the import.
    const byExisting = new Map<PersonId, SharedChildrenSpouse[]>();
    for (const p of proposals) {
        const list = byExisting.get(p.existing.id);
        if (list) list.push(p); else byExisting.set(p.existing.id, [p]);
    }
    const out: SharedChildrenSpouse[] = [];
    for (const list of byExisting.values()) {
        list.sort((a, b) => b.children - a.children);
        if (list.length > 1 && list[0].children === list[1].children) continue;
        out.push(list[0]);
    }
    return out;
}

/**
 * Phase 2d (spec 134 K10.6): the pairs sharedChildrenSpouses proposes, put
 * into `matches`. A pair already there gets the reason in front and at least
 * the offer's score (below the auto-confirm bar). Otherwise a pair of either
 * person that `mayGiveWay` lets go leaves `matches` (its other person is free
 * again); a pair it does not let go keeps the proposal out. Returns the new
 * pairs.
 */
function applySharedChildrenSpouses(
    existingData: StromData,
    incomingData: StromData,
    joined: ReadonlyMap<PersonId, PersonId>,
    matches: PersonMatch[],
    usedExisting: Set<PersonId>,
    usedIncoming: Set<PersonId>,
    giveWay: (m: PersonMatch) => boolean
): PersonMatch[] {
    const proposals = sharedChildrenSpouses(existingData, incomingData, joined);
    if (proposals.length === 0) return [];
    const added: PersonMatch[] = [];
    for (const { existing, incoming } of proposals) {
        const ofIncoming = matches.find(m => m.incomingId === incoming.id);
        const ofExisting = matches.find(m => m.existingId === existing.id);
        if (ofIncoming && ofIncoming === ofExisting) {
            if (ofIncoming.score >= AUTO_CONFIRM_SCORE || !giveWay(ofIncoming)) continue;
            ofIncoming.reasons = ['partner_shared_children', ...ofIncoming.reasons.filter(r => r !== 'partner_of_matched')];
            ofIncoming.score = Math.min(Math.max(ofIncoming.score, SHARED_CHILDREN_SPOUSE_SCORE), offerOnlyCap());
            ofIncoming.confidence = scoreToConfidence(ofIncoming.score);
            continue;
        }
        if ((ofIncoming && !giveWay(ofIncoming)) || (ofExisting && !giveWay(ofExisting))) continue;
        if (!ofIncoming && usedIncoming.has(incoming.id)) continue;
        if (!ofExisting && usedExisting.has(existing.id)) continue;
        for (const m of [ofIncoming, ofExisting]) {
            if (!m) continue;
            matches.splice(matches.indexOf(m), 1);
            usedIncoming.delete(m.incomingId);
            usedExisting.delete(m.existingId);
        }
        const base = calculateMatchScore(existing, incoming, existingData, incomingData);
        const score = Math.min(Math.max(base.score + SHARED_CHILDREN_BONUS, SHARED_CHILDREN_SPOUSE_SCORE), offerOnlyCap());
        const match: PersonMatch = {
            existingId: existing.id,
            incomingId: incoming.id,
            confidence: scoreToConfidence(score),
            reasons: ['partner_shared_children', ...base.reasons.filter(r => r !== 'partner_of_matched')],
            score,
            existingPerson: existing,
            incomingPerson: incoming,
            conflicts: detectConflicts(existing, incoming)
        };
        matches.push(match);
        added.push(match);
        usedExisting.add(existing.id);
        usedIncoming.add(incoming.id);
    }
    return added;
}

/**
 * The score of a match found through a relative of a person of the same name
 * whom the name scores left out: for review (below the auto-confirm bar),
 * above a match of unknown given name.
 */
const SAME_NAME_RELATIVE_SCORE = 50;

/**
 * Phase 2a: a person the name scores leave out — a given name alone ("Henry",
 * no surname) and no dates, so a tree loaded before files' ids were kept
 * (3.25.0) has nothing to pair the same file's record with — is the person in
 * the tree of the same given name and surname (both empty too) who stands in
 * the same relation (partner, child, parent, a sibling through a parent of
 * no name, or an in-law through a spouse or child of no name) to the matched
 * counterpart of a matched relative, when that relative has exactly one such
 * person on each side. Their sex may not differ, their birth and death dates may not
 * conflict, and every matched relative of the incoming person must be the
 * same relative of the tree's person. Anything ambiguous on any path (two
 * sons of one name, two seeds proposing different persons, one tree person
 * proposed for two) leaves the person unmatched; `blocked` remembers that
 * across rounds. Always 'medium', for review; a match found here seeds this
 * phase again.
 */
function matchSameNamedRelatives(
    existingData: StromData,
    incomingData: StromData,
    seeds: PersonMatch[],
    usedExisting: Set<PersonId>,
    usedIncoming: Set<PersonId>,
    blocked: Set<PersonId>,
    matched: readonly PersonMatch[] = seeds
): PersonMatch[] {
    const matchedTo = new Map<PersonId, PersonId>(matched.map(m => [m.incomingId, m.existingId] as const));
    const nameKey = (p: Person): string | null => {
        const first = normalizeName(p.firstName);
        return first ? `${first}|${normalizeName(p.lastName)}` : null;
    };
    const candidate = (p: Person, used: Set<PersonId>): boolean => !p.isPlaceholder && !used.has(p.id) && nameKey(p) !== null;
    const compatible = (existing: Person, incoming: Person): boolean =>
        gendersCompatible(existing.gender, incoming.gender)
        && compareEventDates(existing.birthDate, incoming.birthDate) !== 'conflict'
        && compareEventDates(existing.deathDate, incoming.deathDate) !== 'conflict';
    /** Every matched relative of the incoming person is the tree person's relative of the same kind. */
    const consistent = (existing: Person, incoming: Person): boolean => UNKNOWN_NAME_RELATIONS.every(({ relatives }) => {
        const theirs = new Set(relatives(existing, existingData).map(p => p.id));
        return relatives(incoming, incomingData).every(r => {
            const to = matchedTo.get(r.id);
            return to === undefined || theirs.has(to);
        });
    });

    const proposals = new Map<PersonId, { existing: Person; incoming: Person; reason: MatchReason }>();
    for (const seed of seeds) {
        for (const relation of UNKNOWN_NAME_RELATIONS) {
            const incomingRelatives = relation.relatives(seed.incomingPerson, incomingData).filter(p => candidate(p, usedIncoming));
            if (incomingRelatives.length === 0) continue;
            const existingRelatives = relation.relatives(seed.existingPerson, existingData).filter(p => candidate(p, usedExisting));
            for (const incoming of incomingRelatives) {
                if (blocked.has(incoming.id)) continue;
                const key = nameKey(incoming);
                const twins = incomingRelatives.filter(p => nameKey(p) === key);
                const named = existingRelatives.filter(p => nameKey(p) === key);
                const existing = named.length === 1 && twins.length === 1 ? named[0] : undefined;
                const earlier = proposals.get(incoming.id);
                if (!existing || !compatible(existing, incoming) || !consistent(existing, incoming)
                    || (earlier && earlier.existing.id !== existing.id)) {
                    // No one of that name here: other seeds may still find the person.
                    if (named.length === 0 && twins.length === 1 && !earlier) continue;
                    blocked.add(incoming.id);
                    proposals.delete(incoming.id);
                    continue;
                }
                if (!earlier) proposals.set(incoming.id, { existing, incoming, reason: relation.reason });
            }
        }
    }

    const proposedFor = new Map<PersonId, number>();
    for (const { existing } of proposals.values()) proposedFor.set(existing.id, (proposedFor.get(existing.id) ?? 0) + 1);
    const found: PersonMatch[] = [];
    for (const { existing, incoming, reason } of proposals.values()) {
        if (proposedFor.get(existing.id)! > 1) {
            blocked.add(incoming.id);
            continue;
        }
        found.push({
            existingId: existing.id,
            incomingId: incoming.id,
            confidence: 'medium',
            reasons: ['name_similarity_relationships', reason],
            score: SAME_NAME_RELATIVE_SCORE,
            existingPerson: existing,
            incomingPerson: incoming,
            conflicts: detectConflicts(existing, incoming)
        });
        usedExisting.add(existing.id);
        usedIncoming.add(incoming.id);
    }
    return found;
}

/** A person whose given name is unknown: '?', empty or punctuation only. */
function hasUnknownGivenName(person: Person): boolean {
    return normalizeName(person.firstName) === '';
}

/**
 * Two records the file knows by the surname alone (a MyHeritage spouse
 * written `/Novák/`): their names agree as far as they go, so a strong id
 * they share can confirm them (the same file merged again).
 */
function sameSurnameOnly(existing: Person, incoming: Person, surnameSimilarity: number): boolean {
    return hasUnknownGivenName(existing) && hasUnknownGivenName(incoming)
        && normalizeName(existing.lastName) !== '' && surnameSimilarity >= 0.95;
}

/**
 * The score of a match found through a relative of a person of unknown given
 * name: below the auto-confirm bar, so the wizard always asks for a look, and
 * below the 50 a name match with its context usually reaches, so it sorts
 * after those.
 */
const UNKNOWN_NAME_MATCH_SCORE = 45;

/** The relations a person of unknown given name is paired through. */
const UNKNOWN_NAME_RELATIONS: Array<{
    relatives: (person: Person, data: StromData) => Person[];
    reason: MatchReason;
}> = [
    { relatives: getPartners, reason: 'partner_of_matched' },
    { relatives: getChildren, reason: 'child_of_matched' },
    { relatives: getParents, reason: 'parent_of_matched' },
    { relatives: getSiblingsThroughStandIns, reason: 'sibling_of_matched' },
    { relatives: getInLawsThroughStandIns, reason: 'in_law_of_matched' },
];

/**
 * Phase 2b: a person of unknown given name ("1 NAME /Nováková/" — MyHeritage
 * writes a wife known only by her surname this way) is the person in the tree
 * who stands in the same relation (partner, child, parent, a sibling through
 * a parent of no name, or an in-law through a spouse or child of no name) to
 * the matched counterpart of a matched relative, when there is exactly one such person in
 * the tree of the same sex and surname (birth or after marriage) with an
 * unknown given name, no conflicting dates, and exactly one such person on the
 * incoming side too. Anything ambiguous on any path, or a tree person already
 * taken, leaves the person unmatched (`blocked` remembers that across rounds).
 *
 * Siblings nothing tells apart (`1 NAME /Legge/` four times in one family,
 * nothing else): as many in the tree as in the file, each of them the same
 * as each on the other side, pair by their place among the parent's children
 * when their matched parents are the same (the same file merged again, or
 * one more of its program). Without that, they stay unmatched.
 *
 * Such a match is always 'medium' with a score below AUTO_CONFIRM_SCORE: a
 * surname alone never confirms itself. Every match found by name or by
 * propagation is a seed, an uncertain one too: what comes of it is for review
 * just like the seed (the relaxed phase 3 runs later and seeds nothing). A
 * match found here seeds only this phase again, never the name-based
 * propagation.
 */
function matchUnknownNamedRelatives(
    existingData: StromData,
    incomingData: StromData,
    seeds: PersonMatch[],
    usedExisting: Set<PersonId>,
    usedIncoming: Set<PersonId>,
    blocked: Set<PersonId>,
    matched: readonly PersonMatch[] = seeds
): PersonMatch[] {
    const proposals = new Map<PersonId, { existing: Person; incoming: Person; reason: MatchReason }>();
    const matchedTo = new Map<PersonId, PersonId>(matched.map(m => [m.incomingId, m.existingId] as const));
    /** The incoming child's parents (but a "?") are the existing child's, through the matches so far. */
    const sameParents = (existing: Person, incoming: Person): boolean => {
        const named = (ids: readonly PersonId[], data: StromData): PersonId[] =>
            ids.filter(id => !!data.persons[id] && !data.persons[id].isPlaceholder);
        const theirs = named(existing.parentIds, existingData);
        const ours = named(incoming.parentIds, incomingData);
        return ours.length > 0 && ours.length === theirs.length && ours.every(id => theirs.includes(matchedTo.get(id) as PersonId));
    };
    /**
     * The existing sibling an incoming one is by place among the parent's children, when
     * `candidates` (≥ 2) and the incoming ones like them are as many, none told apart.
     */
    const byPlace = (incoming: Person, candidates: Person[], incomingRelatives: Person[]): Person | undefined => {
        if (candidates.length < 2) return undefined;
        const twins = incomingRelatives.filter(i => samePerson(candidates[0], i));
        if (twins.length !== candidates.length || !twins.includes(incoming)) return undefined;
        if (!twins.every(t => candidates.every(c => samePerson(c, t)))) return undefined;
        if (!twins.every((t, k) => sameParents(candidates[k], t))) return undefined;
        return candidates[twins.indexOf(incoming)];
    };

    const samePerson = (existing: Person, incoming: Person): boolean =>
        existing.gender === incoming.gender
        && bestLastNameMatch(existing, incoming, existingData, incomingData).exact
        && compareEventDates(existing.birthDate, incoming.birthDate) !== 'conflict'
        && compareEventDates(existing.deathDate, incoming.deathDate) !== 'conflict';
    const unknownNamed = (people: Person[]): Person[] =>
        people.filter(p => !p.isPlaceholder && hasUnknownGivenName(p));

    for (const seed of seeds) {
        for (const relation of UNKNOWN_NAME_RELATIONS) {
            const incomingRelatives = unknownNamed(relation.relatives(seed.incomingPerson, incomingData));
            if (incomingRelatives.length === 0) continue;
            const existingRelatives = unknownNamed(relation.relatives(seed.existingPerson, existingData));

            for (const incoming of incomingRelatives) {
                if (usedIncoming.has(incoming.id) || blocked.has(incoming.id)) continue;
                const candidates = existingRelatives.filter(e => samePerson(e, incoming));
                const placed = relation.reason === 'child_of_matched' ? byPlace(incoming, candidates, incomingRelatives) : undefined;
                const existing = placed ?? (candidates.length === 1 ? candidates[0] : undefined);
                const earlier = proposals.get(incoming.id);
                if (!existing
                    || usedExisting.has(existing.id)
                    || (!placed && incomingRelatives.filter(i => samePerson(existing, i)).length !== 1)
                    || (earlier && earlier.existing.id !== existing.id)) {
                    blocked.add(incoming.id);
                    proposals.delete(incoming.id);
                    continue;
                }
                if (!earlier) proposals.set(incoming.id, { existing, incoming, reason: relation.reason });
            }
        }
    }

    // One tree person proposed for two incoming persons: neither is certain.
    const proposedFor = new Map<PersonId, number>();
    for (const { existing } of proposals.values()) {
        proposedFor.set(existing.id, (proposedFor.get(existing.id) ?? 0) + 1);
    }

    const found: PersonMatch[] = [];
    for (const { existing, incoming, reason } of proposals.values()) {
        if (proposedFor.get(existing.id)! > 1) {
            blocked.add(incoming.id);
            continue;
        }
        found.push({
            existingId: existing.id,
            incomingId: incoming.id,
            confidence: 'medium',
            reasons: ['unknown_name_relative', reason],
            score: UNKNOWN_NAME_MATCH_SCORE,
            existingPerson: existing,
            incomingPerson: incoming,
            conflicts: detectConflicts(existing, incoming)
        });
        usedExisting.add(existing.id);
        usedIncoming.add(incoming.id);
    }
    return found;
}

/**
 * Phase 3: Find remaining matches with more relaxed criteria
 */
function* findRemainingMatches(
    existingData: StromData,
    incomingData: StromData,
    usedExisting: Set<PersonId>,
    usedIncoming: Set<PersonId>,
    progress: MatchProgress
): Generator<void, PersonMatch[], void> {
    const matches: PersonMatch[] = [];
    const existingPersons = Object.values(existingData.persons);
    const byBirth = new BirthIndex(existingPersons);

    for (const incoming of Object.values(incomingData.persons)) {
        if (incoming.isPlaceholder) continue;
        progress.done++;
        if (usedIncoming.has(incoming.id)) continue;
        yield;

        const candidates: MatchCandidate[] = [];

        for (const at of byBirth.near(incoming.birthDate)) {
            const existing = existingPersons[at];
            if (existing.isPlaceholder) continue;
            if (usedExisting.has(existing.id)) continue;

            // Try relaxed matching
            const result = calculateRelaxedMatchScore(existing, incoming);

            if (result.score >= 25) {
                candidates.push({
                    existingId: existing.id,
                    score: result.score,
                    reasons: result.reasons
                });
            }
        }

        candidates.sort((a, b) => b.score - a.score);

        if (candidates.length > 0 && candidates[0].score >= 25) {
            const best = candidates[0];
            const existingPerson = existingData.persons[best.existingId];
            const confidence = scoreToConfidence(best.score);
            const conflicts = detectConflicts(existingPerson, incoming);

            matches.push({
                existingId: best.existingId,
                incomingId: incoming.id,
                confidence,
                reasons: best.reasons,
                score: best.score,
                existingPerson,
                incomingPerson: incoming,
                conflicts
            });

            usedExisting.add(best.existingId);
            usedIncoming.add(incoming.id);
        }
    }

    return matches;
}

/** The score of a pair whose name and dates agree and the sex does not: offered, below the bar that joins by itself. */
export const GENDER_DIFF_SCORE = 60;

/**
 * The same person of two records but for the sex (spec 204 §5): a man and a
 * woman of the exact same given name and surname (the one after marriage and
 * the surname's variants count), born on the same full date, or in the same
 * year and died on the same full date.
 */
function sameButSex(existing: Person, incoming: Person, existingData: StromData, incomingData: StromData): boolean {
    if (!sexDiffers(existing, incoming)) return false;
    const born = datesMatch(existing.birthDate, incoming.birthDate) && !!parseFlexDate(existing.birthDate!)?.day;
    const died = (): boolean => yearsMatch(existing.birthDate, incoming.birthDate)
        && datesMatch(existing.deathDate, incoming.deathDate) && !!parseFlexDate(existing.deathDate!)?.day;
    if (!born && !died()) return false;
    return firstNamesMatch(existing.firstName, incoming.firstName).exact
        && bestLastNameMatch(existing, incoming, existingData, incomingData).exact;
}

/**
 * The pairs of sameButSex among the people no other phase paired: without
 * this they were added a second time and nobody said so (zádrhel 6). It runs
 * last and takes only free people, so no other pair changes by it. In a reply
 * to a share (`sameIds`) the person of the tree's id is asked about as well,
 * whatever its details say.
 */
function findSexDiffering(existingData: StromData, incomingData: StromData, usedExisting: Set<PersonId>, usedIncoming: Set<PersonId>, sameIds: boolean): PersonMatch[] {
    const out: PersonMatch[] = [];
    const free = Object.values(incomingData.persons).filter(p => !p.isPlaceholder && !usedIncoming.has(p.id));
    if (free.length === 0) return out;
    const pair = (existing: Person, incoming: Person): void => {
        out.push({
            existingId: existing.id,
            incomingId: incoming.id,
            confidence: scoreToConfidence(GENDER_DIFF_SCORE),
            reasons: ['gender_differs'],
            score: GENDER_DIFF_SCORE,
            existingPerson: existing,
            incomingPerson: incoming,
            conflicts: detectConflicts(existing, incoming),
        });
        usedExisting.add(existing.id);
        usedIncoming.add(incoming.id);
    };
    if (sameIds) {
        for (const incoming of free) {
            const existing = existingData.persons[incoming.id];
            if (existing && !existing.isPlaceholder && !usedExisting.has(existing.id) && sexDiffers(existing, incoming)) pair(existing, incoming);
        }
    }
    // Only a birth in the same year can agree: the tree's free people by it.
    const byYear = new Map<number, Person[]>();
    for (const p of Object.values(existingData.persons)) {
        if (p.isPlaceholder || usedExisting.has(p.id)) continue;
        const year = extractYear(p.birthDate);
        if (year === null) continue;
        const list = byYear.get(year);
        if (list) list.push(p); else byYear.set(year, [p]);
    }
    for (const incoming of free) {
        if (usedIncoming.has(incoming.id)) continue;
        const year = extractYear(incoming.birthDate);
        const existing = year === null ? undefined
            : byYear.get(year)?.find(p => !usedExisting.has(p.id) && sameButSex(p, incoming, existingData, incomingData));
        if (existing) pair(existing, incoming);
    }
    return out;
}

/**
 * Convert score to confidence level
 */
function scoreToConfidence(score: number): MatchConfidence {
    if (score >= 85) return 'high';
    if (score >= 55) return 'medium';
    return 'low';
}

/**
 * The names of a pair pass calculateMatchScore's name score: any of its
 * branches but the last ("names too different"). A change there changes this.
 */
function firstNamesPass(match: FirstNamesResult): boolean {
    return match.exact || match.firstWord || match.anyWord;
}

function bothNamesPass(match: FirstNamesResult, firstSimilarity: number, last: LastNameResult): boolean {
    return (firstSimilarity + last.similarity) / 2 >= 0.7
        || (firstSimilarity >= 0.85 && last.similarity >= 0.6)
        || (match.prefix && last.similar);
}

/** Below this similarity of the first names no surname brings the two names to 0.7 together. */
const FIRST_SIMILARITY_FLOOR = 0.39;

/**
 * A tree's people by their first name and, within it, by their surnames, so
 * that an incoming person is compared with every name of the tree once and
 * not with every person who carries it.
 */
class NameIndex {
    private readonly byFirst = new Map<string, { all: number[]; bySurnames: Map<string, number[]> }>();
    /** Per first name asked for: the people of a matching first name, and the groups their surname decides. */
    private readonly asked = new Map<string, {
        sure: number[];
        bySurname: { match: FirstNamesResult; similarity: number; groups: number[][] }[];
    }>();

    constructor(private readonly persons: readonly Person[]) {
        persons.forEach((person, at) => {
            if (person.isPlaceholder) return;
            let first = this.byFirst.get(person.firstName);
            if (!first) this.byFirst.set(person.firstName, first = { all: [], bySurnames: new Map() });
            first.all.push(at);
            const key = surnameSignature(person);
            const group = first.bySurnames.get(key);
            if (group) group.push(at); else first.bySurnames.set(key, [at]);
        });
    }

    /** Positions (ascending) of the people whose names with `incoming` may score, and of `always`. */
    mayMatch(incoming: Person, existingData: StromData, incomingData: StromData, always: readonly number[]): number[] {
        let names = this.asked.get(incoming.firstName);
        if (!names) {
            names = { sure: [], bySurname: [] };
            for (const [firstName, people] of this.byFirst) {
                const match = firstNamesMatch(firstName, incoming.firstName);
                if (firstNamesPass(match)) {
                    for (const at of people.all) names.sure.push(at);
                    continue;
                }
                const similarity = stringSimilarity(firstName, incoming.firstName);
                if (match.prefix || similarity >= FIRST_SIMILARITY_FLOOR) {
                    names.bySurname.push({ match, similarity, groups: [...people.bySurnames.values()] });
                }
            }
            this.asked.set(incoming.firstName, names);
        }
        const found = new Set(names.sure);
        for (const { match, similarity, groups } of names.bySurname) {
            for (const group of groups) {
                const last = bestLastNameMatch(this.persons[group[0]], incoming, existingData, incomingData);
                if (bothNamesPass(match, similarity, last)) for (const at of group) found.add(at);
            }
        }
        for (const at of always) found.add(at);
        return [...found].sort((a, b) => a - b);
    }
}

/** The most years between two births calculateRelaxedMatchScore gives anything for. */
const RELAXED_MAX_YEARS = 5;

/** A tree's people by birth: the relaxed score is nothing without near birth years or the same birth date. */
class BirthIndex {
    private readonly byYear = new Map<number, number[]>();
    private readonly byDate = new Map<string, number[]>();

    constructor(persons: readonly Person[]) {
        const put = <K>(map: Map<K, number[]>, key: K, at: number): void => {
            const list = map.get(key);
            if (list) list.push(at); else map.set(key, [at]);
        };
        persons.forEach((person, at) => {
            if (person.isPlaceholder || !person.birthDate) return;
            const year = extractYear(person.birthDate);
            if (year !== null) put(this.byYear, year, at);
            else put(this.byDate, person.birthDate, at);
        });
    }

    /** Positions (ascending) of the people born near `birthDate`. */
    near(birthDate: string | undefined): number[] {
        if (!birthDate) return [];
        const year = extractYear(birthDate);
        if (year === null) return this.byDate.get(birthDate) ?? [];
        const found: number[] = [];
        for (let y = year - RELAXED_MAX_YEARS; y <= year + RELAXED_MAX_YEARS; y++) {
            for (const at of this.byYear.get(y) ?? []) found.push(at);
        }
        return found.sort((a, b) => a - b);
    }
}

/**
 * Calculate match score between two persons
 * Uses multiple matching strategies
 */
function calculateMatchScore(
    existing: Person,
    incoming: Person,
    existingData: StromData,
    incomingData: StromData
): ScoreResult {
    let score = 0;
    const reasons: MatchReason[] = [];

    // The ids the loaded files gave both records. A shared strong id is the
    // same person only when the names are alike, the sex is not a man and a
    // woman, the birth years (when both are known) are at most 3 apart and
    // no global id (_FSFTID, AFN, EXID) differs; otherwise it is a candidate
    // to look at. A global id that differs keeps a name match below the
    // auto-confirm bar.
    const ids = idEvidence(existing, incoming, existingData, incomingData);

    // Gender must match
    if (!gendersCompatible(existing.gender, incoming.gender)) {
        return ids.same ? idCandidate(0, []) : { score: 0, reasons: [] };
    }

    // Analyze first names (handles middle names, multi-part names)
    const firstNameMatch = firstNamesMatch(existing.firstName, incoming.firstName);
    const firstNameSimilarity = stringSimilarity(existing.firstName, incoming.firstName);

    // Analyze last names (handles typos and spelling variations). Recorded name
    // variants count as this person's surname too: a family written Fischek in
    // one register and Fíšek in another is one family, and without this the
    // merge sees two — exactly when merging matters most.
    const lastNameMatch = bestLastNameMatch(existing, incoming, existingData, incomingData);

    // Full name similarity for traditional matching
    const fullNameSimilarity = (firstNameSimilarity + lastNameMatch.similarity) / 2;

    // Calculate name score with improved strategies. A reason names only
    // what both records give (134 N3): an exact name is "exact name" until
    // the birth dates say more below.
    const exactName = fullNameSimilarity >= 0.95;
    if (exactName) {
        score += 40;
        reasons.push('exact_name');
    } else if (fullNameSimilarity >= 0.85) {
        score += 32;
    } else if (fullNameSimilarity >= 0.7) {
        score += 22;
    } else if (firstNameMatch.firstWord && lastNameMatch.similar) {
        // First word of first name matches AND last names similar
        score += 28;
        reasons.push('first_name_match');
    } else if (firstNameMatch.anyWord && lastNameMatch.similar) {
        // Any word in first name matches AND last names similar
        score += 26;
        reasons.push('first_name_match');
    } else if (firstNameMatch.exact && lastNameMatch.similarity >= 0.5) {
        // First name exact but last name differs - could be married name
        score += 18;
        reasons.push('first_name_match');
    } else if (firstNameMatch.firstWord && lastNameMatch.similarity >= 0.5) {
        // First word matches, last name somewhat similar
        score += 16;
        reasons.push('first_name_match');
    } else if (firstNameMatch.anyWord && lastNameMatch.similarity >= 0.5) {
        // Any word matches, last name somewhat similar
        score += 14;
        reasons.push('first_name_match');
    } else if (firstNameSimilarity >= 0.85 && lastNameMatch.similarity >= 0.6) {
        score += 15;
    } else if (firstNameMatch.exact || firstNameMatch.firstWord) {
        // Only first name matches - still a candidate with other evidence
        score += 10;
    } else if (firstNameMatch.anyWord) {
        // Any word in first name matches - weaker but still candidate
        score += 8;
    } else if (firstNameMatch.prefix && lastNameMatch.similar) {
        // Prefix match on first name + similar last name
        score += 12;
    } else if (!(ids.same && sameSurnameOnly(existing, incoming, lastNameMatch.similarity))) {
        // Names too different
        return ids.same ? idCandidate(0, []) : { score: 0, reasons: [] };
    }

    // Birth date matching
    if (datesMatch(existing.birthDate, incoming.birthDate)) {
        score += 35;
        // A (near-)exact full name plus an identical full birth date is as
        // certain as person matching gets — day-precision collisions between
        // different people with the same name are vanishingly rare. Promote
        // straight to the high-confidence band (name 40 + date 35 = 75 would
        // otherwise land in 'medium' and demand a manual look every time).
        if (exactName && existing.birthDate!.length >= 10) {
            score = Math.max(score, 85);
        }
        // Both give the birth date (a year alone: the birth year) — with an
        // exact name, "exact name and birth date".
        const fullDate = parseFlexDate(existing.birthDate)?.day !== undefined;
        if (exactName) reasons[reasons.indexOf('exact_name')] = fullDate ? 'exact_name_gender_birthdate' : 'name_gender_birthyear';
        else reasons.push('name_gender_birthyear');
    } else if (yearsMatch(existing.birthDate, incoming.birthDate)) {
        score += 22;
        if (exactName) reasons[reasons.indexOf('exact_name')] = 'name_gender_birthyear';
        else reasons.push('name_gender_birthyear');
    } else if (yearsClose(existing.birthDate, incoming.birthDate, 2)) {
        // Birth year within 2 years - could be uncertainty in records
        score += 12;
    }

    // Death date matching
    if (datesMatch(existing.deathDate, incoming.deathDate)) {
        score += 12;
    } else if (yearsMatch(existing.deathDate, incoming.deathDate)) {
        score += 6;
    }

    // Birth place matching
    if (existing.birthPlace && incoming.birthPlace) {
        const placeSimilarity = stringSimilarity(existing.birthPlace, incoming.birthPlace);
        if (placeSimilarity >= 0.9) {
            score += 12;
        } else if (placeSimilarity >= 0.7) {
            score += 6;
        }
    }

    // Parent matching bonus
    const parentScore = calculateParentMatchScore(existing, incoming, existingData, incomingData);
    if (parentScore > 0) {
        score += parentScore;
        reasons.push('name_gender_parents');
    }

    // Partner matching bonus (if partners have similar names)
    const partnerScore = calculatePartnerMatchScore(existing, incoming, existingData, incomingData);
    if (partnerScore > 0) {
        score += partnerScore;
        if (!reasons.includes('partner_similarity')) {
            reasons.push('partner_similarity');
        }
    }

    // The same xref or RIN in files of one program: only on top of a name
    // match (the names passed above), never on its own.
    if (ids.weak) {
        score += WEAK_ID_BONUS;
        reasons.unshift('id');
    }

    // Ensure we have at least one reason
    if (score >= 30 && reasons.length === 0) {
        reasons.push('name_similarity_relationships');
    }

    if (ids.same) {
        const y1 = birthOrBaptismYear(existing);
        const y2 = birthOrBaptismYear(incoming);
        const yearsAgree = y1 === null || y2 === null || Math.abs(y1 - y2) <= ID_MAX_YEAR_GAP;
        if (yearsAgree && !ids.globalDiffers && !idNamesSeveral(incoming, existingData, incomingData)) {
            return { score: ID_MATCH_SCORE, reasons: ['id'], idConfirmed: true };
        }
        return idCandidate(score, reasons);
    }
    if (ids.globalDiffers) {
        const cap = offerOnlyCap();
        return { score: Math.min(score, cap), reasons, cap };
    }
    return { score: Math.min(score, 100), reasons };
}

/**
 * Relaxed matching for remaining unmatched persons
 * Used when normal matching fails
 */
function calculateRelaxedMatchScore(
    existing: Person,
    incoming: Person
): { score: number; reasons: MatchReason[] } {
    const reasons: MatchReason[] = [];

    // Gender must still match
    if (!gendersCompatible(existing.gender, incoming.gender)) {
        return { score: 0, reasons: [] };
    }

    // Use improved name matching
    const firstNameMatch = firstNamesMatch(existing.firstName, incoming.firstName);
    const lastNameMatch = lastNamesSimilar(existing.lastName, incoming.lastName);
    const firstNameSimilarity = stringSimilarity(existing.firstName, incoming.firstName);
    const lastNameSimilarity = stringSimilarity(existing.lastName, incoming.lastName);

    let score = 0;

    // First word of first name + similar last name + birth year = strong candidate
    if (firstNameMatch.firstWord && lastNameMatch.similar && yearsMatch(existing.birthDate, incoming.birthDate)) {
        score = 55;
        reasons.push('first_name_birthyear');
    }
    // Any word match + similar last name + birth year (close)
    else if (firstNameMatch.anyWord && lastNameMatch.similar && yearsClose(existing.birthDate, incoming.birthDate, 5)) {
        score = 52;
        reasons.push('first_name_birthyear');
    }
    // First name exact + birth year match = strong candidate
    else if (firstNameMatch.exact && yearsMatch(existing.birthDate, incoming.birthDate)) {
        score = 45;
        reasons.push('first_name_birthyear');
    }
    // Any word match + similar last name + same birth year
    else if (firstNameMatch.anyWord && lastNameMatch.similar && yearsMatch(existing.birthDate, incoming.birthDate)) {
        score = 48;
        reasons.push('first_name_birthyear');
    }
    // First word match + birth year
    else if (firstNameMatch.firstWord && yearsMatch(existing.birthDate, incoming.birthDate)) {
        score = 42;
        reasons.push('first_name_birthyear');
    }
    // Any word match + birth year
    else if (firstNameMatch.anyWord && yearsMatch(existing.birthDate, incoming.birthDate)) {
        score = 40;
        reasons.push('first_name_birthyear');
    }
    // First name exact + close birth year
    else if (firstNameMatch.exact && yearsClose(existing.birthDate, incoming.birthDate, 3)) {
        score = 35;
        reasons.push('first_name_birthyear');
    }
    // First word match + close birth year
    else if (firstNameMatch.firstWord && yearsClose(existing.birthDate, incoming.birthDate, 3)) {
        score = 33;
        reasons.push('first_name_birthyear');
    }
    // Any word match + close birth year
    else if (firstNameMatch.anyWord && yearsClose(existing.birthDate, incoming.birthDate, 5)) {
        score = 32;
        reasons.push('first_name_birthyear');
    }
    // First name similar + exact birth date
    else if (firstNameSimilarity >= 0.8 && datesMatch(existing.birthDate, incoming.birthDate)) {
        score = 40;
        reasons.push('name_gender_birthyear');
    }
    // Last name similar + birth year (could be sibling or relative)
    else if (lastNameMatch.similarity >= 0.85 && yearsMatch(existing.birthDate, incoming.birthDate)) {
        score = 32;
        reasons.push('lastname_birthyear');
    }
    // Any name similarity (>50%) + exact birth year + gender = weak candidate
    else if ((firstNameSimilarity >= 0.5 || lastNameSimilarity >= 0.5) && yearsMatch(existing.birthDate, incoming.birthDate)) {
        score = 30;
        reasons.push('name_gender_birthyear');
    }
    // Close birth year (within 5 years) + any word match in name
    else if (yearsClose(existing.birthDate, incoming.birthDate, 5) && firstNameMatch.anyWord) {
        score = 28;
        reasons.push('name_gender_birthyear');
    }
    // Same birth year + some name similarity - very weak, but offer for review
    else if (yearsClose(existing.birthDate, incoming.birthDate, 1) && (firstNameSimilarity >= 0.4 || lastNameSimilarity >= 0.6)) {
        score = 25;
        reasons.push('name_gender_birthyear');
    }

    return { score, reasons };
}

/**
 * Calculate parent match score
 */
function calculateParentMatchScore(
    existing: Person,
    incoming: Person,
    existingData: StromData,
    incomingData: StromData
): number {
    const matchingParents = countMatchingParents(existing, incoming, existingData, incomingData, false);
    // Score based on matching parents
    if (matchingParents >= 2) return 18;
    if (matchingParents >= 1) return 10;
    return 0;
}

/**
 * How many parents of the two persons are the same people, compared by name
 * (the persons come from different data sets, so ids say nothing). With
 * `checkYears`, parents whose known birth years lie more than 5 years apart
 * are different people even when the names agree.
 */
function countMatchingParents(
    existing: Person,
    incoming: Person,
    existingData: StromData,
    incomingData: StromData,
    checkYears: boolean,
    fatherBySurname = false
): number {
    if (existing.parentIds.length === 0 || incoming.parentIds.length === 0) {
        return 0;
    }

    let matchingParents = 0;

    for (const existingParentId of existing.parentIds) {
        const existingParent = existingData.persons[existingParentId];
        if (!existingParent) continue;

        for (const incomingParentId of incoming.parentIds) {
            const incomingParent = incomingData.persons[incomingParentId];
            if (!incomingParent) continue;

            // Gender must match for parents
            if (!gendersCompatible(existingParent.gender, incomingParent.gender)) continue;

            // Check if parents match by name
            const firstNameSim = stringSimilarity(existingParent.firstName, incomingParent.firstName);
            const lastNameSim = stringSimilarity(existingParent.lastName, incomingParent.lastName);

            // Accept if first name is similar (last name may differ for women)
            if (firstNameSim >= 0.85 && (lastNameSim >= 0.7 || firstNameSim >= 0.95)) {
                // A father keeps his surname: with fatherBySurname, a man of the
                // same first name and another surname is another man.
                if (fatherBySurname && (existingParent.gender === 'male' || incomingParent.gender === 'male')
                    && lastNameSim < 0.85
                    && !sameSurnameIn(existingParent.lastName, incomingParent.lastName, existingData)
                    && !sameSurnameIn(existingParent.lastName, incomingParent.lastName, incomingData)) {
                    continue;
                }
                if (checkYears) {
                    const y1 = extractYear(existingParent.birthDate);
                    const y2 = extractYear(incomingParent.birthDate);
                    if (y1 !== null && y2 !== null && Math.abs(y1 - y2) > 5) continue;
                }
                matchingParents++;
                break;
            }
        }
    }

    return matchingParents;
}

/**
 * Calculate partner match score
 * If both persons have partners with similar names, it's a good sign
 */
function calculatePartnerMatchScore(
    existing: Person,
    incoming: Person,
    existingData: StromData,
    incomingData: StromData
): number {
    const existingPartners = getPartners(existing, existingData);
    const incomingPartners = getPartners(incoming, incomingData);

    if (existingPartners.length === 0 || incomingPartners.length === 0) {
        return 0;
    }

    let bestPartnerScore = 0;

    for (const existingPartner of existingPartners) {
        for (const incomingPartner of incomingPartners) {
            // Gender must match
            if (!gendersCompatible(existingPartner.gender, incomingPartner.gender)) continue;

            const firstNameSim = stringSimilarity(existingPartner.firstName, incomingPartner.firstName);
            const lastNameSim = stringSimilarity(existingPartner.lastName, incomingPartner.lastName);

            // Partner has similar name
            if (firstNameSim >= 0.85) {
                let partnerScore = 8;
                if (lastNameSim >= 0.85) partnerScore = 12;
                if (yearsMatch(existingPartner.birthDate, incomingPartner.birthDate)) {
                    partnerScore += 5;
                }
                bestPartnerScore = Math.max(bestPartnerScore, partnerScore);
            }
        }
    }

    return bestPartnerScore;
}

// ==================== CONFLICT DETECTION ====================

/**
 * Detect conflicting fields between two persons
 */
/**
 * Suggest which side of a conflict is objectively MORE INFORMATIVE — a hint
 * the conflict dialog shows, never the default (the default keeps existing):
 * - dates: same year, but one side has more precision (day > month > year) or
 *   no ~/</> qualifier — prefer it; contradicting components stay for a human;
 * - names/places: one normalized value contains the other ("Praha" vs
 *   "Praha, Žižkov") — prefer the more complete one.
 * Anything genuinely contradictory keeps the existing value with no opinion.
 */
export function suggestResolution(
    field: keyof Person,
    existingValue: string,
    incomingValue: string
): { resolution: 'keep_existing' | 'use_incoming'; reason?: FieldConflict['suggestedReason'] } {
    if (field === 'birthDate' || field === 'deathDate') {
        const a = parseFlexDate(existingValue);
        const b = parseFlexDate(incomingValue);
        if (a && b && a.year === b.year) {
            const contradicts =
                (a.month !== undefined && b.month !== undefined && a.month !== b.month) ||
                (a.day !== undefined && b.day !== undefined && a.day !== b.day);
            if (!contradicts) {
                const rank = (d: NonNullable<ReturnType<typeof parseFlexDate>>) =>
                    (d.day !== undefined ? 3 : d.month !== undefined ? 2 : 1) * 2
                    + (d.qualifier === '' ? 1 : 0);
                if (rank(b) > rank(a)) return { resolution: 'use_incoming', reason: 'more_precise_date' };
                if (rank(a) > rank(b)) return { resolution: 'keep_existing', reason: 'more_precise_date' };
            }
        }
        return { resolution: 'keep_existing' };
    }
    if (field === 'gender') return { resolution: 'keep_existing' };   // never auto-flip
    if (field === 'photo') return { resolution: 'keep_existing' };    // two portraits — a human decides, no opinion

    const na = normalizeName(existingValue);
    const nb = normalizeName(incomingValue);
    if (na && nb && na !== nb) {
        if (nb.includes(na)) return { resolution: 'use_incoming', reason: 'more_complete' };
        if (na.includes(nb)) return { resolution: 'keep_existing', reason: 'more_complete' };
    }
    return { resolution: 'keep_existing' };
}

export function detectConflicts(existing: Person, incoming: Person): FieldConflict[] {
    const conflicts: FieldConflict[] = [];
    const fieldsToCheck: (keyof Person)[] = [
        'firstName',
        'lastName',
        'gender',
        'birthDate',
        'birthPlace',
        'deathDate',
        'deathPlace',
        // The surname after marriage: a gap is filled (mergePersonData), two
        // different ones are a choice like the birth surname, never a silent keep.
        'marriedSurname',
        // Two different portraits cannot both be kept on one person — offer the
        // choice instead of silently keeping one. The conflict dialog renders a
        // thumbnail for this field, never the data URL as text.
        'photo'
    ];

    for (const field of fieldsToCheck) {
        const existingValue = existing[field] as string | undefined;
        const incomingValue = incoming[field] as string | undefined;

        // Skip if both are empty
        if (!existingValue && !incomingValue) continue;
        // An unknown sex is no value: the known one fills it (mergePersonData), no conflict.
        if (field === 'gender' && (existingValue === 'unknown' || incomingValue === 'unknown')) continue;

        // Conflict if both have values and they differ
        // A portrait the same picture in either form (the tree's pooled reference, the file's data URL) is no difference.
        const differs = field === 'photo' ? !sameImageSync(existingValue, incomingValue) : existingValue !== incomingValue;
        if (existingValue && incomingValue && differs) {
            // The suggestion is a hint only: an undecided difference keeps the
            // existing value (spec 134 K0.3).
            const suggestion = suggestResolution(field, existingValue, incomingValue);
            conflicts.push({
                field,
                existingValue,
                incomingValue,
                resolution: 'keep_existing',
                ...(suggestion.reason ? { suggestedReason: suggestion.reason, suggested: suggestion.resolution } : {})
            });
        }
        // Not a conflict if only one has value (can be merged)
    }

    return conflicts;
}

// ==================== CROSS-TREE MATCHING ====================

/** What a quick (cross-tree) match was found by, in display order. */
export type QuickMatchReason = 'name' | 'birth' | 'death' | 'parents' | 'partner';

export interface QuickMatchResult {
    score: number;
    reasons: QuickMatchReason[];
}

const NO_QUICK_MATCH: QuickMatchResult = { score: 0, reasons: [] };

/** Years further apart than this on plain or "about" dates mean two people. */
const QUICK_MAX_YEAR_GAP = 5;

/**
 * How two recorded dates of one event compare:
 * - 'conflict': they cannot be the same event — both are plain dates known to
 *   the month and their known components differ (twin-named siblings born a
 *   year or a few months apart), or plain/"about" years lie more than
 *   QUICK_MAX_YEAR_GAP apart;
 * - 'day' / 'month' / 'year': they agree to that precision;
 * - 'near': the years differ by one (a recording slip or a sibling);
 * - 'none': nothing to say (a date missing, or years 2–5 apart, or
 *   before/after/range dates that cannot be compared).
 */
export function compareEventDates(
    d1: string | undefined,
    d2: string | undefined
): 'conflict' | 'day' | 'month' | 'year' | 'near' | 'none' {
    if (!d1 || !d2) return 'none';
    const a = parseFlexDate(d1);
    const b = parseFlexDate(d2);
    if (a && b && !a.end && !b.end) {
        const plain = a.qualifier === '' && b.qualifier === '';
        if (plain && a.month !== undefined && b.month !== undefined) {
            const sameDay = a.day === undefined || b.day === undefined || a.day === b.day;
            if (a.year !== b.year || a.month !== b.month || !sameDay) return 'conflict';
            return a.day !== undefined && b.day !== undefined ? 'day' : 'month';
        }
        const comparable = (a.qualifier === '' || a.qualifier === '~') && (b.qualifier === '' || b.qualifier === '~');
        if (comparable && Math.abs(a.year - b.year) > QUICK_MAX_YEAR_GAP) return 'conflict';
        if (a.year === b.year) {
            if (a.month !== undefined && a.month === b.month) {
                return a.day !== undefined && a.day === b.day ? 'day' : 'month';
            }
            return 'year';
        }
        return Math.abs(a.year - b.year) === 1 ? 'near' : 'none';
    }
    if (datesMatch(d1, d2)) return 'day';
    if (yearsMatch(d1, d2)) return 'year';
    return yearsClose(d1, d2, 1) ? 'near' : 'none';
}

/**
 * Both birth dates give a plain year (exact, to any precision; not "about",
 * before/after or a range) and the years differ.
 */
function birthYearsDiffer(d1: string | undefined, d2: string | undefined): boolean {
    const a = parseFlexDate(d1);
    const b = parseFlexDate(d2);
    if (!a || !b || a.end || b.end || a.qualifier !== '' || b.qualifier !== '') return false;
    return a.year !== b.year;
}

/**
 * Quick match for cross-tree comparison ("Also in" on a card): the persons
 * come from different trees, so relatives are compared by name, never by id.
 * Returns a score 0-100 (50+ = match) and what the match was found by.
 *
 * - The name is required and carries the base (45 for a near-identical name).
 * - Birth: the same day +40, month +30, year +25; a year apart +3 only, so a
 *   name and a neighbouring year alone never pass (two sisters of one name).
 *   Precise dates that disagree, or years far apart, rule the match out.
 * - Death: the same day +10, the same year/month +3; a disagreeing date rules
 *   the match out as for birth.
 * - Parents of the same names: one +10, both +18, but never when plain birth
 *   years differ (namesake siblings share parents); partners as in full
 *   merge, and a partner of the same name may outweigh a year apart.
 *
 * `strict` (matching between trees, "Also in"; merging and the reading
 * proposal keep the plain rules) asks more of a weak match:
 * - the full 45 for the name only with the same surname (or a form of it by
 *   the surname rules); a merely similar surname gets 35;
 * - a father counts only with his surname the same too (a mother by her first
 *   name, her surname may be her married one);
 * - with no birth or death date in agreement, both parents or a partner are
 *   needed (one parent is not enough);
 * - another surname passes only with the same birth day or the same parents
 *   (the same birth year is not enough).
 */
export function quickMatch(
    p1: Person, p2: Person, data1?: StromData, data2?: StromData,
    options: { strict?: boolean } = {}
): QuickMatchResult {
    const strict = options.strict === true;
    // Gender must match
    if (!gendersCompatible(p1.gender, p2.gender)) return NO_QUICK_MATCH;

    // A name is required: two unnamed people share an empty string (similarity
    // 1.0) and would otherwise match on a coincidental birth year alone.
    if (!`${p1.firstName}${p1.lastName}`.trim() || !`${p2.firstName}${p2.lastName}`.trim()) return NO_QUICK_MATCH;

    const firstNameSim = stringSimilarity(p1.firstName, p2.firstName);
    // The same rule/group answer full matching uses (Fíšek/Fíšková is one
    // family), so cross-tree suggestions agree with the merge matcher.
    const rulesSay = (data?: StromData): boolean =>
        !!data && sameSurnameIn(p1.lastName, p2.lastName, data);
    const lastNameSim = rulesSay(data1) || rulesSay(data2)
        ? 1.0
        : stringSimilarity(p1.lastName, p2.lastName);
    const nameSim = (firstNameSim + lastNameSim) / 2;
    // The same surname: the same normalized name, or one by the surname rules.
    const sameLastName = lastNameSim === 1;

    // Names too different - no match
    if (nameSim < QUICK_NAME_MIN) return NO_QUICK_MATCH;

    const birth = compareEventDates(p1.birthDate, p2.birthDate);
    const death = compareEventDates(p1.deathDate, p2.deathDate);
    if (birth === 'conflict' || death === 'conflict') return NO_QUICK_MATCH;

    const reasons: QuickMatchReason[] = ['name'];
    // Base score from name similarity
    let score = nameSim >= 0.9 && (sameLastName || !strict) ? 45 : nameSim >= 0.8 ? 35 : 25;

    const birthPoints = { day: 40, month: 30, year: 25, near: 3, none: 0 }[birth];
    score += birthPoints;
    if (birth === 'day' || birth === 'month' || birth === 'year') reasons.push('birth');

    if (death === 'day') score += 10;
    else if (death === 'month' || death === 'year') score += 3;
    if (death === 'day' || death === 'month' || death === 'year') reasons.push('death');

    let parents = 0;
    let partner = 0;
    if (data1 && data2) {
        // Namesake siblings share their parents (a child named after an
        // earlier one who died): the same parents never make up for plain
        // birth years that differ. The same partner still can.
        parents = birthYearsDiffer(p1.birthDate, p2.birthDate)
            ? 0
            : countMatchingParents(p1, p2, data1, data2, true, strict);
        if (parents > 0) {
            score += parents >= 2 ? 18 : 10;
            reasons.push('parents');
        }
        partner = calculatePartnerMatchScore(p1, p2, data1, data2);
        if (partner > 0) {
            score += partner;
            reasons.push('partner');
        }
    }

    if (strict) {
        const dated = reasons.includes('birth') || reasons.includes('death');
        if (!dated && parents < 2 && partner === 0) return NO_QUICK_MATCH;
        if (!sameLastName && birth !== 'day' && parents === 0) return NO_QUICK_MATCH;
    }

    return { score: Math.min(score, 100), reasons };
}

/** The least name similarity ((first + last) / 2) quickMatch takes. */
const QUICK_NAME_MIN = 0.7;

/**
 * Whether two persons of these first names (both normalized, normalizeName)
 * can pass quickMatch's name test at all: even with the surnames the same
 * (similarity 1) the first names must carry the rest. Exact, never a guess:
 * the test is the very expression quickMatch computes, with the surname's
 * part at its most (floating-point addition is monotone, so a smaller part
 * never gives more), and the similarity (1 - distance / longer length)
 * falls as the edit distance grows, so it is the same as the distance
 * staying within the largest one that still passes — which a distance
 * computation may stop at as soon as it is exceeded. Lets cross-tree
 * matching skip whole groups of people by their first name.
 */
export function firstNameMayQuickMatch(normalizedA: string, normalizedB: string): boolean {
    if (matchPass) return memo2(matchPass.firstNameBound, normalizedA, normalizedB, () => firstNameMayQuickMatchNow(normalizedA, normalizedB));
    return firstNameMayQuickMatchNow(normalizedA, normalizedB);
}

function firstNameMayQuickMatchNow(normalizedA: string, normalizedB: string): boolean {
    const passes = (firstSim: number): boolean => (firstSim + 1.0) / 2 >= QUICK_NAME_MIN;
    // As normalizedSimilarity: no name is 0, the same name 1.
    if (normalizedA.length === 0 || normalizedB.length === 0) return passes(0);
    if (normalizedA === normalizedB) return passes(1);
    const maxLength = Math.max(normalizedA.length, normalizedB.length);
    // The largest distance whose similarity, computed as normalizedSimilarity does, still passes.
    let allowed = 0;
    while (allowed < maxLength && passes(1 - (allowed + 1) / maxLength)) allowed++;
    if (!passes(1 - allowed / maxLength)) return false;
    // The distance is at least the difference of the lengths.
    if (Math.abs(normalizedA.length - normalizedB.length) > allowed) return false;
    return levenshteinWithin(normalizedA, normalizedB, allowed);
}

/** Two rows of levenshteinWithin's matrix, kept between calls. */
let withinRows = new Int32Array(64);

/**
 * levenshteinDistance(a, b) <= limit, the same matrix row by row, stopping
 * once a whole row exceeds the limit (the distance is at least a row's least
 * value: every edit path crosses each row and no step costs less than 0).
 */
function levenshteinWithin(a: string, b: string, limit: number): boolean {
    const width = a.length + 1;
    if (withinRows.length < 2 * width) withinRows = new Int32Array(2 * width);
    const rows = withinRows;
    let previous = 0;
    let current = width;
    for (let j = 0; j < width; j++) rows[j] = j;
    for (let i = 1; i <= b.length; i++) {
        rows[current] = i;
        let least = i;
        const ch = b.charCodeAt(i - 1);
        for (let j = 1; j < width; j++) {
            const value = ch === a.charCodeAt(j - 1)
                ? rows[previous + j - 1]
                : Math.min(rows[previous + j - 1], rows[current + j - 1], rows[previous + j]) + 1;
            rows[current + j] = value;
            if (value < least) least = value;
        }
        if (least > limit) return false;
        const done = previous;
        previous = current;
        current = done;
    }
    return rows[previous + width - 1] <= limit;
}

/** The score part of quickMatch (0-100, threshold 50+ = match). */
export function quickMatchScore(p1: Person, p2: Person, data1?: StromData, data2?: StromData): number {
    return quickMatch(p1, p2, data1, data2).score;
}

// ==================== MERGE STATE HELPERS ====================

/**
 * Create initial merge state from data. With `match: false` nobody is
 * compared yet (the guide's step 1, spec 134 §3): the comparison runs when
 * it is asked for (`rebaseMergeState` over the chosen target).
 */
export function createMergeState(
    existingData: StromData,
    incomingData: StromData,
    opts: { match?: boolean } = {},
): MergeState {
    const matches = opts.match === false ? [] : findMatches(existingData, incomingData);

    // Find unmatched persons
    const matchedExisting = new Set(matches.map(m => m.existingId));
    const matchedIncoming = new Set(matches.map(m => m.incomingId));

    const unmatchedExisting = Object.keys(existingData.persons)
        .filter(id => !matchedExisting.has(id as PersonId))
        .map(id => id as PersonId);

    const unmatchedIncoming = Object.keys(incomingData.persons)
        .filter(id => !matchedIncoming.has(id as PersonId))
        .filter(id => !incomingData.persons[id as PersonId].isPlaceholder) // Skip placeholders
        .map(id => id as PersonId);

    return {
        existingData,
        incomingData,
        matches,
        unmatchedExisting,
        unmatchedIncoming,
        decisions: new Map(),
        conflictResolutions: new Map(),
        partnershipResolutions: new Map(),
        phase: 'analyzing'
    };
}

/**
 * Calculate merge statistics
 */
export function calculateMergeStats(state: MergeState): MergeStats {
    const highConfidence = state.matches.filter(m => m.confidence === 'high').length;
    const mediumConfidence = state.matches.filter(m => m.confidence === 'medium').length;
    const lowConfidence = state.matches.filter(m => m.confidence === 'low').length;
    const withConflicts = state.matches.filter(m => m.conflicts.length > 0).length;
    const conflictingUnions = new Set(detectPartnershipConflicts(state).map(c => c.incomingPartnershipId));
    let partnershipConflictsResolved = 0;
    for (const id of conflictingUnions) {
        if (state.partnershipResolutions?.has(id)) partnershipConflictsResolved++;
    }

    // How many incoming persons the user chose to skip (independent of updateOnly).
    let skipped = 0;
    for (const decision of state.decisions.values()) {
        if (decision.type === 'skip') skipped++;
    }

    // Truthful "will add N new persons" count: exactly whom the executor adds
    // (updateOnly adds nothing; skip and manual matches never add; a rejected
    // match and an undecided one below the auto-confirm score are added).
    const willAdd = incomingAddedAsNew(state).length;

    return {
        total: Object.keys(state.incomingData.persons).length,
        matched: state.matches.length,
        highConfidence,
        mediumConfidence,
        lowConfidence,
        unmatched: state.unmatchedIncoming.length,
        withConflicts,
        partnershipConflicts: conflictingUnions.size,
        partnershipConflictsResolved,
        willAdd,
        skipped
    };
}

/**
 * Update match decision
 */
export function updateMatchDecision(
    state: MergeState,
    incomingId: PersonId,
    decision: 'confirm' | 'reject' | 'skip' | Extract<MatchDecision, { type: 'manual_match' }>
): void {
    if (typeof decision === 'string') {
        state.decisions.set(incomingId, { type: decision });
    } else {
        state.decisions.set(incomingId, decision);
    }
}

/**
 * Update conflict resolution
 */
export function updateConflictResolution(
    state: MergeState,
    incomingId: PersonId,
    field: keyof Person,
    resolution: 'keep_existing' | 'use_incoming'
): void {
    const match = matchOfIncoming(state.matches, incomingId);
    if (!match) return;

    const conflict = match.conflicts.find(c => c.field === field);
    if (conflict) {
        conflict.resolution = resolution;
    }

    // Store updated conflicts
    state.conflictResolutions.set(incomingId, match.conflicts);
}

/**
 * Re-analyze matches after user changes
 * Preserves manual matches and propagates from them
 */
export function reanalyzeMatches(state: MergeState, found?: readonly PersonMatch[]): void {
    // The pairs of a comparison just made (findMatchesAsync over these trees): kept for the merge's recalculations.
    if (found) rememberMatches(state, found);
    // Get rejected and confirmed matches
    const rejectedIncoming = new Set<PersonId>();
    const manualMatches: PersonMatch[] = [];
    const confirmedMatches: PersonMatch[] = [];

    for (const [incomingId, decision] of state.decisions) {
        if (decision.type === 'reject') {
            rejectedIncoming.add(incomingId);
        } else if (decision.type === 'manual_match') {
            const incoming = state.incomingData.persons[incomingId];
            const existing = state.existingData.persons[decision.targetId];
            if (incoming && existing) {
                manualMatches.push({
                    existingId: decision.targetId,
                    incomingId,
                    confidence: 'high',
                    reasons: ['manual'],
                    score: 100,
                    existingPerson: existing,
                    incomingPerson: incoming,
                    conflicts: detectConflicts(existing, incoming)
                });
            }
        } else if (decision.type === 'confirm') {
            const match = matchOfIncoming(state.matches, incomingId);
            if (match) {
                confirmedMatches.push(match);
            }
        }
    }

    // Track used persons
    const usedExisting = new Set<PersonId>(manualMatches.map(m => m.existingId));
    const usedIncoming = new Set<PersonId>(manualMatches.map(m => m.incomingId));

    // Add confirmed matches
    for (const match of confirmedMatches) {
        if (!usedExisting.has(match.existingId) && !usedIncoming.has(match.incomingId)) {
            usedExisting.add(match.existingId);
            usedIncoming.add(match.incomingId);
        }
    }

    // Add rejected to used incoming
    for (const id of rejectedIncoming) {
        usedIncoming.add(id);
    }

    // Find new automatic matches
    const autoMatches = matchesOf(state)
        .filter(m => !rejectedIncoming.has(m.incomingId))
        .filter(m => !usedExisting.has(m.existingId))
        .filter(m => !usedIncoming.has(m.incomingId));

    // Combine all matches
    const allMatches = [...manualMatches, ...confirmedMatches, ...autoMatches];

    // Deduplicate by incoming ID
    const seenIncoming = new Set<PersonId>();
    const uniqueMatches: PersonMatch[] = [];
    for (const match of allMatches) {
        if (!seenIncoming.has(match.incomingId)) {
            seenIncoming.add(match.incomingId);
            uniqueMatches.push(match);
        }
    }

    // A partner of persons joined now (confirmed, picked by hand or joined
    // by the comparison) through shared joined children (spec 134 K10.6):
    // an undecided pair gives way as in the comparison; a decided one and a
    // person told "not the same" stay as they are.
    const joinedNow = new Map<PersonId, PersonId>();
    for (const m of uniqueMatches) {
        const decided = state.decisions.get(m.incomingId)?.type;
        if (decided === 'manual_match' || decided === 'confirm' || m.score >= AUTO_CONFIRM_SCORE) joinedNow.set(m.incomingId, m.existingId);
    }
    const takenExisting = new Set(uniqueMatches.map(m => m.existingId));
    const takenIncoming = new Set([...uniqueMatches.map(m => m.incomingId), ...rejectedIncoming]);
    applySharedChildrenSpouses(state.existingData, state.incomingData, joinedNow, uniqueMatches, takenExisting, takenIncoming,
        m => !state.decisions.has(m.incomingId) && mayGiveWay(m));

    // Update state
    state.matches = uniqueMatches;

    // Recalculate unmatched
    const matchedIncoming = new Set(uniqueMatches.map(m => m.incomingId));
    // A rejected person ("not the same person") stays in unmatchedIncoming:
    // it is added as new, exactly like any other person without a match.
    state.unmatchedIncoming = Object.keys(state.incomingData.persons)
        .filter(id => !matchedIncoming.has(id as PersonId))
        .filter(id => !state.incomingData.persons[id as PersonId].isPlaceholder)
        .map(id => id as PersonId);
}

/**
 * The merge over the target tree as it is now (spec 134 K0.6: a saved merge
 * resumed after the tree changed). The matching runs again over `target`;
 * the answers stay where their people still exist: not the same / leave out
 * always, a match confirmed or picked by hand when its person of the tree is
 * still there, an answered difference when both values are still the same.
 * The given state is not changed.
 */
export function rebaseMergeState(state: MergeState, target: StromData, targetOf?: MergeTarget, found?: readonly PersonMatch[]): MergeState {
    const decisions = new Map<PersonId, MatchDecision>();
    const confirmed: PersonMatch[] = [];
    for (const [incomingId, decision] of state.decisions) {
        if (!state.incomingData.persons[incomingId]) continue;
        if (decision.type === 'manual_match' && !target.persons[decision.targetId]) continue;
        if (decision.type === 'confirm') {
            const match = matchOfIncoming(state.matches, incomingId);
            const existing = match ? target.persons[match.existingId] : undefined;
            if (!match || !existing) continue;
            confirmed.push({ ...match, existingPerson: existing, conflicts: detectConflicts(existing, match.incomingPerson) });
        }
        decisions.set(incomingId, decision);
    }
    const rebased: MergeState = {
        ...state,
        existingData: target,
        matches: confirmed,
        decisions,
        conflictResolutions: new Map(),
        partnershipResolutions: new Map(state.partnershipResolutions ?? []),
        ...(targetOf ? { target: targetOf } : {}),
    };
    reanalyzeMatches(rebased, found);
    const matched = new Set(rebased.matches.map(m => m.existingId));
    rebased.unmatchedExisting = (Object.keys(target.persons) as PersonId[]).filter(id => !matched.has(id));
    // An answered difference keeps its answer while both of its values are the same.
    for (const match of rebased.matches) {
        const answered = state.conflictResolutions.get(match.incomingId);
        if (!answered) continue;
        let kept = false;
        for (const conflict of match.conflicts) {
            const was = answered.find(c => c.field === conflict.field
                && c.existingValue === conflict.existingValue && c.incomingValue === conflict.incomingValue);
            if (!was) continue;
            conflict.resolution = was.resolution;
            if (was.resolvedValue !== undefined) conflict.resolvedValue = was.resolvedValue;
            kept = true;
        }
        if (kept) rebased.conflictResolutions.set(match.incomingId, match.conflicts);
    }
    return rebased;
}

// ==================== WHO IS WHO (spec 134 §4) ====================

/**
 * After a decision, the undecided pairs again (spec 134 K3.3) over
 * reanalyzeMatches: a decided person never changes — its pair stays as it
 * was (a person left out or told "not the same" keeps the pair it was
 * offered). `changed` = the undecided incoming persons whose offer changed
 * (another person of the tree, another score, an offer gained or lost).
 */
export function recalcUndecided(state: MergeState, decidedId: PersonId): { changed: PersonId[] } {
    const offerOf = (m: PersonMatch | undefined): string => m ? `${m.existingId}\u0000${m.score}` : '';
    const before = new Map(state.matches.map(m => [m.incomingId, m] as const));
    reanalyzeMatches(state);
    const again = new Map(state.matches.map(m => [m.incomingId, m] as const));
    // Decided persons keep their pairs as they were; the person just decided
    // with a person of the tree picked by hand ("Another person…", another
    // candidate) gets that pair.
    const decidedPairs: PersonMatch[] = [];
    for (const [id, d] of state.decisions) {
        let was = before.get(id);
        if (id === decidedId && d.type === 'manual_match' && was?.existingId !== d.targetId) was = again.get(id) ?? was;
        if (was) decidedPairs.push(was);
    }
    const undecided = state.matches.filter(m => !state.decisions.has(m.incomingId));
    state.matches = [...decidedPairs, ...undecided];
    const matched = new Set(state.matches.map(m => m.incomingId));
    state.unmatchedIncoming = (Object.keys(state.incomingData.persons) as PersonId[])
        .filter(id => !matched.has(id) && !state.incomingData.persons[id].isPlaceholder);
    const after = new Map(state.matches.map(m => [m.incomingId, m] as const));
    const changed: PersonId[] = [];
    for (const id of new Set([...before.keys(), ...after.keys()])) {
        if (id === decidedId || state.decisions.has(id)) continue;
        if (offerOf(before.get(id)) !== offerOf(after.get(id))) changed.push(id);
    }
    return { changed };
}

/** Why a candidate is not offered first (spec 134 K3.3): another generation, or a death before a child's birth. */
export interface TimeConflict {
    reason: 'generation' | 'deathBeforeChild';
}

/** Birth years further apart than this are more than one generation. */
const GENERATION_GAP_YEARS = 50;

/** The generation of `to` minus that of `from` in one tree (parents −1, children +1), within a few steps; null when not related so. */
function generationOffset(data: StromData, from: PersonId, to: PersonId, maxSteps = 8): number | null {
    if (from === to) return 0;
    const seen = new Map<PersonId, number>([[from, 0]]);
    let frontier: PersonId[] = [from];
    for (let step = 0; step < maxSteps && frontier.length; step++) {
        const next: PersonId[] = [];
        for (const id of frontier) {
            const p = data.persons[id];
            if (!p) continue;
            const gen = seen.get(id)!;
            const around: Array<[PersonId, number]> = [
                ...p.parentIds.map(x => [x, gen - 1] as [PersonId, number]),
                ...p.childIds.map(x => [x, gen + 1] as [PersonId, number]),
                ...p.partnerships.map(u => data.partnerships[u]).filter(u => !!u)
                    .map(u => [u.person1Id === id ? u.person2Id : u.person1Id, gen] as [PersonId, number]),
            ];
            for (const [other, g] of around) {
                if (seen.has(other)) continue;
                if (other === to) return g;
                seen.set(other, g);
                next.push(other);
            }
        }
        frontier = next;
    }
    return null;
}

/**
 * Whether the tree's person `existing` cannot be the import's `incoming` by
 * time (spec 134 K3.3): more than a generation apart (by the relatives the
 * import's person has that are already joined, or by birth years more than
 * 50 years apart), or one of them died before a child of the other was born
 * while the other's own record has that parent alive then.
 * Null when nothing speaks against it.
 */
export function timeConflict(existing: Person, incoming: Person, state: MergeState): TimeConflict | null {
    const tree = state.existingData;
    const file = state.incomingData;
    // A joined relative says in which generation of the tree the person is.
    const relatives: Array<[PersonId, number]> = [
        ...incoming.parentIds.map(id => [id, 1] as [PersonId, number]),
        ...incoming.childIds.map(id => [id, -1] as [PersonId, number]),
        ...incoming.partnerships.map(u => file.partnerships[u]).filter(u => !!u)
            .map(u => [u.person1Id === incoming.id ? u.person2Id : u.person1Id, 0] as [PersonId, number]),
    ];
    for (const [relId, expected] of relatives) {
        const at = existingTargetOf(state, relId);
        if (!at || at === existing.id) continue;
        const off = generationOffset(tree, at, existing.id);
        if (off !== null && Math.abs(off - expected) > 1) return { reason: 'generation' };
    }
    const born = [birthOrBaptismYear(existing), birthOrBaptismYear(incoming)];
    if (born[0] !== null && born[1] !== null && Math.abs(born[0] - born[1]) > GENERATION_GAP_YEARS) return { reason: 'generation' };
    // Died before a child of the other was born (a father up to a year
    // before). Only a contradiction between the two counts: when the
    // child's own parent died as early in its own file (or the tree already
    // has that child under this person), the records agree with each other.
    const late = (died: number | null, born: number | null): boolean => died !== null && born !== null && born > died + 1;
    const diedBeforeChild = (person: Person, other: Person, data: StromData, skip: (child: PersonId) => boolean): boolean => {
        const died = yearOf(person.deathDate);
        if (died === null) return false;
        const otherDied = yearOf(other.deathDate);
        return other.childIds.some(id => {
            const child = data.persons[id];
            const childBorn = child ? birthOrBaptismYear(child) : null;
            return late(died, childBorn) && !late(otherDied, childBorn) && !skip(id);
        });
    };
    const knownChild = (id: PersonId): boolean => {
        const at = existingTargetOf(state, id);
        return !!at && existing.childIds.includes(at);
    };
    if (diedBeforeChild(existing, incoming, file, knownChild) || diedBeforeChild(incoming, existing, tree, () => false)) {
        return { reason: 'deathBeforeChild' };
    }
    return null;
}

/** A person of the tree offered for an incoming person (spec 134 §4, rámec 4b). */
export interface MatchCandidateInfo {
    existingId: PersonId;
    score: number;
    reasons: MatchReason[];
    /** How many of the incoming person's relatives are joined with this candidate's relatives of the same kind. */
    relativesJoined: number;
    /** Set when the candidate is not offered first: another period. */
    timeConflict: TimeConflict | null;
}

/**
 * The tree's persons that could be the incoming person, best first, at most
 * `max`: a candidate whose relatives are joined with the import person's
 * relatives comes first, one that does not fit the time (timeConflict) never
 * comes first, otherwise by score. Persons of the tree another incoming
 * person is joined with are not offered.
 */
export function candidatesFor(incomingId: PersonId, state: MergeState, max = 3): MatchCandidateInfo[] {
    const incoming = state.incomingData.persons[incomingId];
    if (!incoming) return [];
    const tree = state.existingData;
    const file = state.incomingData;
    const taken = new Set<PersonId>();
    for (const m of state.matches) {
        if (m.incomingId === incomingId) continue;
        const at = existingTargetOf(state, m.incomingId);
        if (at) taken.add(at);
    }
    for (const [id, d] of state.decisions) if (id !== incomingId && d.type === 'manual_match') taken.add(d.targetId);
    // The incoming person's relatives where they are joined in the tree, by kind.
    const joined = (ids: readonly PersonId[]): Set<PersonId> =>
        new Set(ids.map(id => existingTargetOf(state, id)).filter((id): id is PersonId => !!id));
    const partnersOf = (p: Person, data: StromData): PersonId[] => p.partnerships.map(u => data.partnerships[u]).filter(u => !!u)
        .map(u => u.person1Id === p.id ? u.person2Id : u.person1Id);
    const parentsIn = joined(incoming.parentIds);
    const childrenIn = joined(incoming.childIds);
    const partnersIn = joined(partnersOf(incoming, file));
    const out: MatchCandidateInfo[] = [];
    inMatchPass([tree, file], () => {
        for (const existing of Object.values(tree.persons)) {
            if (existing.isPlaceholder !== incoming.isPlaceholder && (existing.isPlaceholder || incoming.isPlaceholder)) continue;
            if (taken.has(existing.id)) continue;
            const scored = calculateMatchScore(existing, incoming, tree, file);
            const result: { score: number; reasons: MatchReason[] } = scored.score < 35 && sameButSex(existing, incoming, tree, file)
                ? { score: GENDER_DIFF_SCORE, reasons: ['gender_differs'] } : scored;
            const current = state.matches.find(m => m.incomingId === incomingId && m.existingId === existing.id);
            if (result.score < 35 && !current) continue;
            const relativesJoined = existing.parentIds.filter(id => parentsIn.has(id)).length
                + existing.childIds.filter(id => childrenIn.has(id)).length
                + partnersOf(existing, tree).filter(id => partnersIn.has(id)).length;
            out.push({
                existingId: existing.id,
                score: current ? Math.max(current.score, result.score) : result.score,
                reasons: current?.reasons ?? result.reasons,
                relativesJoined,
                timeConflict: timeConflict(existing, incoming, state),
            });
        }
    });
    out.sort((a, b) => (a.timeConflict ? 1 : 0) - (b.timeConflict ? 1 : 0)
        || (b.relativesJoined > 0 ? 1 : 0) - (a.relativesJoined > 0 ? 1 : 0)
        || b.score - a.score
        || b.relativesJoined - a.relativesJoined);
    return out.slice(0, Math.max(0, max));
}

// ==================== DUPLICATE SUGGESTIONS ====================

/** A draft person being entered, matched against existing persons. */
export interface SimilarPersonDraft {
    firstName: string;
    lastName: string;
    gender: import('../types.js').Gender;
    birthDate?: string;
}

export interface SimilarPersonResult {
    person: Person;
    score: number;
}

/**
 * Minimum match score (0-100) for a person to be suggested as a possible
 * duplicate. Same threshold the merge engine uses to accept a candidate, so
 * suggestion and merge share one notion of "similar enough".
 */
export const SIMILAR_PERSON_THRESHOLD = 35;

/**
 * Find existing persons similar to a draft being entered (duplicate hint).
 * Reuses the merge scoring so there is a single source of truth. Returns
 * matches at/above SIMILAR_PERSON_THRESHOLD, highest score first.
 */
export function findSimilarPersons(
    data: StromData,
    draft: SimilarPersonDraft,
    excludeId?: PersonId
): SimilarPersonResult[] {
    if (!draft.firstName.trim() && !draft.lastName.trim()) return [];

    // Synthetic person so we can reuse calculateMatchScore unchanged.
    const incoming: Person = {
        id: '__draft__' as PersonId,
        firstName: draft.firstName,
        lastName: draft.lastName,
        gender: draft.gender,
        isPlaceholder: false,
        partnerships: [],
        parentIds: [],
        childIds: [],
        ...(draft.birthDate ? { birthDate: draft.birthDate } : {}),
    };

    const results: SimilarPersonResult[] = [];
    inMatchPass([data], () => {
        for (const person of Object.values(data.persons)) {
            if (person.id === excludeId || person.isPlaceholder) continue;
            const { score } = calculateMatchScore(person, incoming, data, data);
            if (score >= SIMILAR_PERSON_THRESHOLD) results.push({ person, score });
        }
    });
    results.sort((a, b) => b.score - a.score);
    return results;
}

/**
 * The existing person most like `personId` (spec 178 §10: Merge with… filled
 * in): the merge scoring of the person as recorded (name, birth, parents)
 * against everyone else, once when the dialog opens. Never the person, a
 * placeholder, or a parent or child of the person; null below the hint's bar.
 */
export function bestDuplicateOf(data: StromData, personId: PersonId): Person | null {
    const person = data.persons[personId];
    if (!person || person.isPlaceholder) return null;
    const near = new Set<PersonId>([personId, ...person.parentIds, ...person.childIds]);
    let best: SimilarPersonResult | null = null;
    inMatchPass([data], () => {
        for (const other of Object.values(data.persons)) {
            if (near.has(other.id) || other.isPlaceholder) continue;
            const { score } = calculateMatchScore(other, person, data, data);
            if (score >= SIMILAR_PERSON_THRESHOLD && (!best || score > best.score)) best = { person: other, score };
        }
    });
    return (best as SimilarPersonResult | null)?.person ?? null;
}
