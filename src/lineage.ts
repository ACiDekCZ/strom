/**
 * Lineages ("rody") and selections for outputs (spec 028, P1).
 *
 * One definition of a lineage for every output: the tree overview, the family
 * book, the pages, the tree split. Computed from the data alone (Q5): nothing
 * is stored, so the same tree always yields the same lineages.
 *
 * WHAT A LINEAGE IS (Q1): the male line from its oldest documented bearer —
 * the descendants who carry the name, their daughters (members by birth) and
 * the wives who married in (shown beside the members, never counted as them).
 * Its KEY is the founder, not the surname: one surname can have several
 * unconnected lineages, and one lineage can carry several spellings.
 *
 * Every person has ONE birth lineage (Q2), found by walking up the "line
 * parent" — the parent the lineage passes through:
 *
 * - The father, as a rule. A documented father–child link carries the lineage
 *   even when the child's surname is written differently and the spelling is
 *   not grouped in the surname register: the key is the founder, and a spelling
 *   is evidence, not a family. Such a spelling is reported as an UNCONFIRMED
 *   form of the lineage (`otherForms`), a candidate for the user to confirm.
 * - The mother, when the child carries HER surname and not the father's: the
 *   child of an unmarried mother (with or without a recorded father) belongs to
 *   the mother's birth lineage, i.e. her father's line.
 * - Nobody, when there is no father and the child does not carry the mother's
 *   surname: the name is the trace of an undocumented father, so the child
 *   founds a lineage of its own.
 * - A person with no usable surname — a placeholder (even with a guessed
 *   surname), a nameless person, or a woman recorded under her husband's
 *   surname — follows the father (or the mother) whatever the names say: an
 *   unknown never splits a lineage, and never founds one (a lineage needs at
 *   least one named, real member; otherwise its people have no lineage).
 *
 * Step and foster parents never carry a lineage; adoptive ones do when no
 * other father is recorded (the child took the name).
 *
 * MARRIAGE (Q2): a daughter stays a member of her father's lineage and gets a
 * link into her husband's (`marriedInto`); a wife who married in is a spouse in
 * her husband's lineage with a link to her own birth lineage (`RodSpouse`). A
 * woman's birth and married surnames are never forms of one lineage.
 *
 * ITS NAME (spec 207) is not its key either: the surname most of its real
 * members carry (`autoNameOf`), whoever founded it. The founder's surname
 * stays known (`Rod.surname`) and is told beside it as the former one. A name
 * given by hand (`lineageOverrides.names`, applyLineNames) goes before it.
 *
 * MANUAL CORRECTIONS (package 1031, `StromData.lineageOverrides`): a person in
 * `founders` starts a lineage of their own (their line parent is cut); the
 * children of a person in `notCarriers` start their own lines (that person
 * passes nothing on — how a lineage's founder is moved down the line). Unknown
 * ids are ignored. `previewOverride` says what a change would do before it is
 * made; `applyLineageChange` gives the fields to store.
 *
 * The tree split (src/split-families.ts, mode 'surname') carves DISJOINT
 * families by first claim for creating separate trees. It uses the surname-
 * line walk and the "unnamed person" rule from here (walkSurnameLine), but its
 * cut stays its own: a disjoint partition cannot hold a woman in two lineages.
 */

import { shownPlace } from './living-places.js';
import { LineageOverrides, Partnership, PartnershipId, Person, PersonId, StromData } from './types.js';
import {
    masculineFormInTree,
    addSurnameGroup, feminineFormIn, isGapOnlyName, removeSurnameForm, sameSurname, surnameForms, surnameKey, surnameRulesInParts, withSurnameRules,
} from './surnames.js';
import { runToEnd } from './steps.js';
import { parseFlexDate, widenYearSpan, yearOf, yearSpanOf, type YearSpan } from './dates.js';
import { placeKey } from './places.js';
import { findHouse } from './houses.js';
import { graphemes } from './text-clip.js';
import { givenNamesOf, lineNameTells, surnamesOf } from './line-name-privacy.js';
import { inBirthOrder, marriagesLatestFirst, partnersInMarriageOrder, unionsInOrder } from './marriage-order.js';

/** A lineage's id: the id of the person at the top of its line. */
export type RodId = string & { readonly __brand: 'RodId' };

/**
 * A lineage with at most this many real members (married-in spouses not
 * counted) is small: in the book it goes into a summary chapter, in the
 * overview it is folded. On a real tree of 835 people, 113 of 147 surname
 * groups had 1–4 people — fragments rather than lineages (book analysis
 * 30 Oct 2026).
 */
export const SMALL_ROD_MAX_MEMBERS = 4;

/** A spouse shown in a lineage without being its member (Q2). */
export interface RodSpouse {
    personId: PersonId;
    /** The member they are married to. */
    spouseOfId: PersonId;
    partnershipId: PartnershipId;
    /** Their own birth lineage, or null when it is not known. */
    birthRodId: RodId | null;
}

/** A marriage of a person into another lineage (a daughter's link, Q2). */
export interface RodMarriage {
    partnershipId: PartnershipId;
    spouseId: PersonId;
    rodId: RodId;
}

/** A place named in a lineage's records, with how often. */
export interface RodPlace {
    /** The spelling used most. */
    name: string;
    count: number;
}

/** One lineage: who belongs to it and what the overview says about it (K1.2). */
export interface Rod {
    id: RodId;
    /** The top of the line — may be a placeholder bridging named siblings. */
    rootId: PersonId;
    /** The oldest documented bearer: a real person with a surname. */
    founderId: PersonId;
    /**
     * The founder's surname, as the founder (or the first male bearer) writes
     * it. Not the lineage's name: that is `name` (spec 207).
     */
    surname: string;
    /** The lineage's name for people, without the qualifier of `rodLabel`: the one given by hand, else `autoName`. */
    name: string;
    /** The surname most of the members carry (autoNameOf): what a spelling is linked to, by hand or not. */
    autoName: string;
    /** Spellings members carry that are forms of `autoName` (sameSurname), most used first. */
    forms: string[];
    /** Other spellings members carry, not confirmed as forms (most used first). */
    otherForms: string[];
    /** Members by birth, in line order (founder, then each child's line by birth). */
    memberIds: PersonId[];
    /** Spouses who married in, in the order of the members they married. */
    spouses: RodSpouse[];
    /** The lineage's families: unions it carries (see `rodFamilies`). */
    familyIds: PartnershipId[];
    /** Members who are real people (placeholders not counted). */
    realMemberCount: number;
    /** Married-in spouses who are real people. */
    realSpouseCount: number;
    /** First and last year in the members' and families' records, each as shown ("~1798", spec 166 C19). */
    period: YearSpan | null;
    /** Places in the members' and families' records, most used first. */
    places: RodPlace[];
    /** Generations of the line, the root's included. */
    generations: number;
    /** At most SMALL_ROD_MAX_MEMBERS real members. */
    small: boolean;
    /** One real member only (typically a wife whose parents are not recorded). */
    solitary: boolean;
    /** The founder's birth year (else the year of their earliest own record). */
    founderYear: number | null;
    /** That year is not exact: about / before / after, a period, or not a birth. */
    founderYearApprox: boolean;
    /**
     * Shaped by a manual correction (lineageOverrides): 'split' = the root is
     * in `founders` (a line split off by hand); 'founder' = the root's line
     * parent is in `notCarriers` (the founder moved down). Null = as computed.
     */
    manual: 'founder' | 'split' | null;
    /** The name was given by hand: the person it is stored under (lineageOverrides.names); null = `autoName`. */
    namedBy: PersonId | null;
}

/** Everything about the lineages of one tree, computed once (see buildLineages). */
export interface LineageIndex {
    readonly data: StromData;
    /** Each person's birth lineage; null = none (no named real bearer in the line). */
    readonly rodByPerson: ReadonlyMap<PersonId, RodId | null>;
    /** The lineages, largest first. */
    readonly rods: ReadonlyMap<RodId, Rod>;
    /** The parent each person's lineage passes through (null at a line's top). */
    readonly lineParent: ReadonlyMap<PersonId, PersonId | null>;
    /** Line parents a correction cut (lineageOverrides): person → the parent it would follow. */
    readonly cutParent: ReadonlyMap<PersonId, PersonId>;
}

// ---------------------------------------------------------------------------
// Graph helpers (shared with the tree split)

/**
 * Partners of a person across all their unions (ids missing from the data
 * included; an empty partner slot — an import's one-parent union with a null
 * id — is not a partner).
 */
export function partnersOf(data: StromData, id: PersonId): PersonId[] {
    const p = data.persons[id];
    if (!p) return [];
    const out: PersonId[] = [];
    for (const uid of p.partnerships) {
        const u = data.partnerships[uid];
        if (!u) continue;
        const other = u.person1Id === id ? u.person2Id : u.person1Id;
        if (other) out.push(other);
    }
    return out;
}

/** Siblings of a person (sharing at least one parent). */
export function siblingsOf(data: StromData, id: PersonId): PersonId[] {
    const p = data.persons[id];
    if (!p) return [];
    const out = new Set<PersonId>();
    for (const parentId of p.parentIds) {
        const parent = data.persons[parentId];
        if (!parent) continue;
        for (const childId of parent.childIds) {
            if (childId !== id) out.add(childId);
        }
    }
    return [...out];
}

/**
 * A person's family for "Who is in the photo?" (spec 178 §14): the person,
 * their parents, partners, children and siblings — each once, in this order,
 * only people the data has. Read from the person's own links (no walk of the
 * tree).
 */
export function familyGroupIds(data: StromData, id: PersonId): PersonId[] {
    const p = data.persons[id];
    if (!p) return [];
    const out = new Set<PersonId>([id]);
    for (const x of [...p.parentIds, ...partnersOf(data, id), ...p.childIds, ...siblingsOf(data, id)]) {
        if (data.persons[x]) out.add(x);
    }
    return [...out];
}

/**
 * Deterministic order: by birth as inBirthOrder reads it (the year, month and
 * day where known, "about 1840" before 1845, those without a birth date
 * last), then id, so nothing ever wobbles.
 */
export function sortByBirth(data: StromData, ids: PersonId[]): PersonId[] {
    if (ids.length < 2) return ids.slice();   // no order to find, no date to read
    return inBirthOrder(data, ids.slice().sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
}

function compareByBirth(data: StromData, a: PersonId, b: PersonId): number {
    return a === b ? 0 : sortByBirth(data, [a, b])[0] === a ? -1 : 1;
}

/**
 * A person who can neither split a surname line nor found one: a placeholder
 * (GEDCOM slots often inherit a guessed surname) or someone with no surname.
 */
export function isLineless(data: StromData, id: PersonId): boolean {
    const p = data.persons[id];
    return !!p && (!!p.isPlaceholder || !surnameKey(p.lastName ?? ''));
}

// ---------------------------------------------------------------------------
// The surname-line walk of the tree split (mode 'surname'), kept here so both
// cuts share one rule for names and unknown people.

/**
 * Does this spouse found a surname line of their own (rather than staying with
 * the partner)? Yes with parents in the data, or with a child after their own
 * name; an unnamed person never does.
 */
export function foundsOwnSurnameLine(data: StromData, id: PersonId): boolean {
    const p = data.persons[id]!;
    if (isLineless(data, id)) return false;
    if (p.parentIds.some(x => !!data.persons[x])) return true;
    const n = p.lastName ?? '';
    if (!surnameKey(n)) return false;
    return p.childIds.some(ch =>
        data.persons[ch] && sameSurname(data.persons[ch]!.lastName ?? '', n, data));
}

/**
 * Grow a surname line ("rod" of the tree split) from the people in `work`:
 * everyone joined by parent–child links along ONE surname (sameSurname —
 * feminine forms and grouped spellings count), up to the founder and down to
 * the last bearer. `push` claims a person (and queues it) unless an earlier
 * family has it — first claim. A person with no surname stays with whichever
 * line reaches them first; a spouse is absorbed only when they have no line of
 * their own (see foundsOwnSurnameLine). Antonín (no parents recorded, children
 * named after him) FOUNDS his line; a childless in-law stays with her husband.
 */
export function walkSurnameLine(
    data: StromData,
    rodSurname: string,
    work: PersonId[],
    push: (id: PersonId) => void
): void {
    const rodKey = surnameKey(rodSurname);
    const inLine = (id: PersonId): boolean => {
        if (isLineless(data, id)) return true;
        return !!rodKey && sameSurname(data.persons[id]!.lastName!, rodSurname, data);
    };
    while (work.length > 0) {
        const id = work.shift()!;
        const p = data.persons[id];
        for (const ch of sortByBirth(data, p.childIds.filter(x => !!data.persons[x]))) {
            if (inLine(ch)) push(ch);
        }
        for (const par of sortByBirth(data, p.parentIds.filter(x => !!data.persons[x]))) {
            if (inLine(par)) push(par);
        }
        // Same-name SIBLINGS belong to the line even when the shared parent is
        // written differently (brothers under a father registered in another
        // spelling) — the parent stays free to found the differently-written
        // line; grouping the spellings in the surname register merges them.
        for (const sib of sortByBirth(data, siblingsOf(data, id).filter(x => !!data.persons[x]))) {
            if (inLine(sib)) push(sib);
        }
        for (const sp of sortByBirth(data, partnersOf(data, id).filter(x => !!data.persons[x]))) {
            if (!foundsOwnSurnameLine(data, sp)) push(sp);
        }
    }
}

// ---------------------------------------------------------------------------
// Lineages

/** Does this parent link carry descent? Step and foster parents do not. */
export function isDescentLink(child: Person, parentId: PersonId): boolean {
    const rel = child.parentRelTypes?.[parentId];
    return rel !== 'step' && rel !== 'foster';
}

/** The child's parents that carry descent, existing in the data. */
function descentParents(data: StromData, child: Person): Person[] {
    return child.parentIds
        .filter(id => isDescentLink(child, id))
        .map(id => data.persons[id])
        .filter((p): p is Person => !!p);
}

/**
 * The father: the male parent (a biological one before an adoptive one); with
 * a mother and one parent of unrecorded sex, that one.
 */
function fatherOf(data: StromData, child: Person): Person | null {
    const parents = descentParents(data, child);
    const bio = (p: Person): boolean => (child.parentRelTypes?.[p.id] ?? 'biological') === 'biological';
    const males = parents.filter(p => p.gender === 'male');
    if (males.length) return males.find(bio) ?? males[0];
    const females = parents.filter(p => p.gender === 'female');
    const others = parents.filter(p => p.gender !== 'female');
    return females.length >= 1 && others.length === 1 ? others[0] : null;
}

function motherOf(data: StromData, child: Person): Person | null {
    const parents = descentParents(data, child).filter(p => p.gender === 'female');
    const bio = (p: Person): boolean => (child.parentRelTypes?.[p.id] ?? 'biological') === 'biological';
    return parents.find(bio) ?? parents[0] ?? null;
}

/**
 * Is this woman's recorded surname really her husband's? Registers and imports
 * often file a wife under her married name; it is never a form of her birth
 * lineage (021 K2.3).
 */
function surnameLooksMarried(data: StromData, p: Person): boolean {
    if (p.gender !== 'female') return false;
    const name = p.lastName ?? '';
    if (p.marriedSurname && same(name, p.marriedSurname, data)) return true;
    return partnersOf(data, p.id).some(sp => {
        const s = data.persons[sp];
        return !!s && !s.isPlaceholder && same(name, s.lastName ?? '', data);
    });
}

/** The person's own surname as lineage evidence, or '' when it is none. */
function birthSurname(data: StromData, p: Person): string {
    if (isLineless(data, p.id)) return '';
    const name = (p.lastName ?? '').trim();
    // With a father on record the married-name check is not needed (the father
    // wins anyway) — and it would wrongly blank a woman of the same name as
    // her husband (a cousin marriage).
    return surnameLooksMarried(data, p) && !fatherOf(data, p) ? '' : name;
}

/**
 * Build the lineage index of a tree. Pure and deterministic; call it once per
 * output and pass the index around (cheap: linear in the tree's size).
 */
export function buildLineages(data: StromData): LineageIndex {
    return runToEnd(buildLineagesSteps(data));
}

/** buildLineages in steps (src/steps.ts): the same index. The tree must not change between them. */
export function* buildLineagesSteps(data: StromData): Generator<void, LineageIndex, void> {
    const pass = surnameRulesInParts(data);
    const memo = new Map<string, boolean>();
    const steps = computeLineagesSteps(data);
    for (;;) {
        const prev = sameMemo;
        sameMemo = memo;
        try {
            const r = pass(() => steps.next());
            if (r.done) return r.value;
        } finally {
            sameMemo = prev;
        }
        yield;
    }
}

/** A step of buildLineagesSteps: this many people (or lineages). */
const STEP_OF = 500;

/**
 * sameSurname, remembered for one build: a lineage asks about the same few
 * names hundreds of times, and each answer normalises both names again.
 */
let sameMemo: Map<string, boolean> | null = null;

function same(a: string, b: string, data: StromData): boolean {
    if (!sameMemo) return sameSurname(a, b, data);
    const key = a + '\u0000' + b;
    let hit = sameMemo.get(key);
    if (hit === undefined) {
        hit = sameSurname(a, b, data);
        sameMemo.set(key, hit);
    }
    return hit;
}

/** The longest name a lineage can be given by hand, in characters as a person sees them. */
export const ROD_NAME_MAX = 60;

/** A lineage's name as it is stored: one line, single spaces, at most ROD_NAME_MAX characters; '' = none. */
export function cleanRodName(raw: string): string {
    const one = raw.normalize('NFC').replace(/[\s\p{Cc}]+/gu, ' ').trim();
    return graphemes(one).slice(0, ROD_NAME_MAX).join('').trim();
}

/** The tree's lineage corrections as sets (a person in both lists is a founder), and the names given by hand. */
export function lineageOverridesOf(data: StromData): { founders: Set<PersonId>; notCarriers: Set<PersonId>; names: Map<PersonId, string> } {
    const o = data.lineageOverrides;
    const founders = new Set<PersonId>((o?.founders ?? []).filter(id => !!data.persons[id as PersonId]) as PersonId[]);
    const notCarriers = new Set<PersonId>((o?.notCarriers ?? [])
        .filter(id => !!data.persons[id as PersonId] && !founders.has(id as PersonId)) as PersonId[]);
    const names = new Map<PersonId, string>();
    for (const [id, name] of Object.entries(o?.names ?? {})) {
        if (data.persons[id as PersonId] && name.trim()) names.set(id as PersonId, name);
    }
    return { founders, notCarriers, names };
}

/**
 * The corrections as they are worth storing: known ids only, each person in
 * one list (founders wins), sorted; undefined when nothing is left.
 */
export function cleanLineageOverrides(data: StromData, o: LineageOverrides | undefined = data.lineageOverrides): LineageOverrides | undefined {
    const known = (id: unknown): id is string => typeof id === 'string' && !!data.persons[id as PersonId];
    const founders = [...new Set((o?.founders ?? []).filter(known))].sort();
    const fset = new Set(founders);
    const notCarriers = [...new Set((o?.notCarriers ?? []).filter(known))].filter(id => !fset.has(id)).sort();
    const named = Object.entries(o?.names ?? {})
        .map(([id, name]) => [id, typeof name === 'string' ? cleanRodName(name) : ''] as const)
        .filter(([id, name]) => known(id) && !!name)
        .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    if (!founders.length && !notCarriers.length && !named.length) return undefined;
    return {
        ...(founders.length ? { founders } : {}),
        ...(notCarriers.length ? { notCarriers } : {}),
        ...(named.length ? { names: Object.fromEntries(named) } : {}),
    };
}

function* computeLineagesSteps(data: StromData): Generator<void, LineageIndex, void> {
    const ids = sortByBirth(data, Object.keys(data.persons) as PersonId[]);
    const { founders, notCarriers, names } = lineageOverridesOf(data);
    // The line parent a correction cut (what the computation would have chosen).
    const cut = new Map<PersonId, PersonId>();
    const surnameOf = new Map<PersonId, string>();
    yield;
    for (const [i, id] of ids.entries()) {
        surnameOf.set(id, birthSurname(data, data.persons[id]));
        if (i % STEP_OF === 0) yield;
    }

    // 1. The line parent of every person (see the module comment).
    const lineParent = new Map<PersonId, PersonId | null>();
    // The surname a person's line carries: their own, or the nearest one above.
    const lineSurname = new Map<PersonId, string>();
    const resolving = new Set<PersonId>();

    const resolve = (id: PersonId): void => {
        if (lineParent.has(id)) return;
        if (resolving.has(id)) {          // a cycle in bad data: cut it here
            lineParent.set(id, null);
            lineSurname.set(id, surnameOf.get(id) ?? '');
            return;
        }
        resolving.add(id);
        const p = data.persons[id];
        const own = surnameOf.get(id) ?? '';
        const father = fatherOf(data, p);
        const mother = motherOf(data, p);
        let via: Person | null;
        if (!own) {
            via = father ?? mother;
        } else if (father) {
            resolve(father.id);
            const fatherName = lineSurname.get(father.id) ?? '';
            const carriesFather = !!fatherName && same(own, fatherName, data);
            const carriesMother = !!mother && same(own, (mother.lastName ?? '').trim(), data);
            via = !carriesFather && carriesMother ? mother : father;
        } else if (mother && same(own, (mother.lastName ?? '').trim(), data)) {
            via = mother;
        } else {
            via = null;
        }
        if (via && (founders.has(id) || notCarriers.has(via.id))) {
            cut.set(id, via.id);
            via = null;
        }
        if (via && !lineParent.has(id)) resolve(via.id);
        resolving.delete(id);
        if (lineParent.has(id)) return;   // set by the cycle guard meanwhile
        lineParent.set(id, via ? via.id : null);
        lineSurname.set(id, own || (via ? lineSurname.get(via.id) ?? '' : ''));
    };
    for (const [i, id] of ids.entries()) {
        resolve(id);
        if (i % STEP_OF === 0) yield;
    }

    // 2. Line roots and the line tree (children in birth order).
    const rootOf = new Map<PersonId, PersonId>();
    const findRoot = (id: PersonId): PersonId => {
        const path: PersonId[] = [];
        let cur = id;
        const seen = new Set<PersonId>();
        while (!rootOf.has(cur)) {
            const up = lineParent.get(cur) ?? null;
            if (!up || seen.has(up)) break;
            seen.add(cur);
            path.push(cur);
            cur = up;
        }
        const root = rootOf.get(cur) ?? cur;
        rootOf.set(cur, root);
        for (const x of path) rootOf.set(x, root);
        return root;
    };
    const lineChildren = new Map<PersonId, PersonId[]>();
    for (const id of ids) {
        findRoot(id);
        const up = lineParent.get(id);
        if (up) lineChildren.set(up, [...(lineChildren.get(up) ?? []), id]);   // ids are birth-sorted
    }

    // 3. Members in line order, depth from the root.
    yield;
    const byRoot = new Map<PersonId, { ordered: PersonId[]; depth: Map<PersonId, number> }>();
    for (const id of ids) {
        const root = rootOf.get(id)!;
        if (byRoot.has(root)) continue;
        const ordered: PersonId[] = [];
        const depth = new Map<PersonId, number>();
        const stack: [PersonId, number][] = [[root, 0]];
        while (stack.length) {
            const [cur, d] = stack.pop()!;
            if (depth.has(cur)) continue;
            depth.set(cur, d);
            ordered.push(cur);
            const kids = lineChildren.get(cur) ?? [];
            for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i], d + 1]);
        }
        byRoot.set(root, { ordered, depth });
    }

    // 4. Which lines are lineages: those with a named real bearer.
    const isBearer = (id: PersonId): boolean => !data.persons[id].isPlaceholder && !!surnameOf.get(id);
    const rodByPerson = new Map<PersonId, RodId | null>();
    yield;
    const drafts: { root: PersonId; ordered: PersonId[]; depth: Map<PersonId, number>; founder: PersonId }[] = [];
    for (const [root, { ordered, depth }] of byRoot) {
        const bearers = ordered.filter(isBearer);
        if (!bearers.length) {
            for (const id of ordered) rodByPerson.set(id, null);
            continue;
        }
        // The founder: the root when it is a named real person; otherwise the
        // oldest bearer of the shallowest generation that has one.
        const top = Math.min(...bearers.map(id => depth.get(id)!));
        const founder = sortByBirth(data, bearers.filter(id => depth.get(id) === top))[0];
        for (const id of ordered) rodByPerson.set(id, root as string as RodId);
        drafts.push({ root, ordered, depth, founder });
    }

    // 5. Families, spouses and the overview of each lineage.
    yield;
    const rodsList: Rod[] = [];
    for (const [i, d] of drafts.entries()) {
        const rod = summarise(data, d, rodByPerson, lineParent, surnameOf);
        const cutFrom = cut.get(d.root);
        rod.manual = !cutFrom ? null : founders.has(d.root) ? 'split' : 'founder';
        rodsList.push(rod);
        if (i % 50 === 0) yield;
    }
    rodsList.sort((a, b) => b.realMemberCount - a.realMemberCount || compareByBirth(data, a.founderId, b.founderId));
    const rods = new Map<RodId, Rod>(rodsList.map(r => [r.id, r]));
    if (names.size) applyLineNames(data, names, rods, rodByPerson, lineParent, surnameOf);
    return { data, rodByPerson, rods, lineParent, cutParent: cut };
}

/** The people of a lineage in the line of `top`, `top` included, each with the depth under it. */
function branchDepths(rod: Rod, top: PersonId, lineParent: ReadonlyMap<PersonId, PersonId | null>): Map<PersonId, number> {
    const out = new Map<PersonId, number>([[top, 0]]);
    // memberIds: a parent always before the children.
    for (const m of rod.memberIds) {
        const up = lineParent.get(m);
        const d = up ? out.get(up) : undefined;
        if (d !== undefined && !out.has(m)) out.set(m, d + 1);
    }
    return out;
}

/**
 * Names given by hand (spec 207 U2). One names the lineage its person is in
 * when the person's own line is at least half of the lineage's real members,
 * or the line taken alone would be named as the whole one is. So the name
 * stays when an older ancestor is added above the person, and does not pass
 * to a lineage of another name the person's line was joined to: there it
 * sleeps in the data, and comes back when the lines part again. Of two names
 * in one lineage the one of the larger line stands, then the one nearer the root.
 */
function applyLineNames(
    data: StromData,
    names: ReadonlyMap<PersonId, string>,
    rods: ReadonlyMap<RodId, Rod>,
    rodByPerson: ReadonlyMap<PersonId, RodId | null>,
    lineParent: ReadonlyMap<PersonId, PersonId | null>,
    surnameOf: ReadonlyMap<PersonId, string>
): void {
    const size = new Map<RodId, number>();
    for (const rod of rods.values()) {
        for (const id of rod.memberIds) {
            const name = names.get(id);
            if (!name) continue;
            const branch = branchDepths(rod, id, lineParent);
            const people = rod.memberIds.filter(m => branch.has(m));
            const real = people.filter(m => !data.persons[m].isPlaceholder).length;
            if (real * 2 < rod.realMemberCount
                && !same(autoNameOf(data, people, branch, surnameOf, surnameOf.get(id) ?? ''), rod.autoName, data)) continue;
            // In line order: a line as large as one above it does not take its place.
            if (real <= (size.get(rod.id) ?? 0)) continue;
            size.set(rod.id, real);
            rod.name = name;
            rod.namedBy = id;
        }
    }
}

/**
 * The names given by hand once `gone` people leave the tree: a name stored
 * under one of them passes to the largest line of its lineage that stays
 * (the first in line order of equal ones). Undefined when there are none.
 */
export function lineNamesWithout(data: StromData, gone: (id: PersonId) => boolean): Record<string, string> | undefined {
    const names = data.lineageOverrides?.names;
    if (!names || !Object.keys(names).length) return undefined;
    const out: Record<string, string> = {};
    for (const [id, name] of Object.entries(names)) if (!gone(id as PersonId)) out[id] = name;
    if (Object.keys(out).length === Object.keys(names).length) return out;
    const index = buildLineages(data);
    for (const rod of index.rods.values()) {
        if (!rod.namedBy || !gone(rod.namedBy)) continue;
        let heir: PersonId | null = null;
        let most = 0;
        const line = new Map<PersonId, PersonId>();
        const count = new Map<PersonId, number>();
        for (const m of rod.memberIds) {
            if (gone(m)) continue;
            const up = index.lineParent.get(m);
            const top = (up && line.get(up)) || m;
            line.set(m, top);
            if (!data.persons[m].isPlaceholder) count.set(top, (count.get(top) ?? 0) + 1);
        }
        for (const [top, n] of count) if (n > most) { most = n; heir = top; }
        if (heir && !out[heir]) out[heir] = names[rod.namedBy];
    }
    return Object.keys(out).length ? out : undefined;
}

/**
 * The names given by hand that an output protecting `hidden` people may
 * carry: not one telling a surname only they carry (withShownNames), nor one
 * that names no lineage now. Undefined when there are none.
 */
export function lineNamesShown(data: StromData, hidden: ReadonlySet<PersonId>): Record<string, string> | undefined {
    if (!Object.keys(data.lineageOverrides?.names ?? {}).length) return undefined;
    const index = buildLineages(data);
    const shown = withShownNames(index, hidden);
    const out: Record<string, string> = {};
    for (const rod of index.rods.values()) {
        if (rod.namedBy && shown.rods.get(rod.id)!.name === rod.name) out[rod.namedBy] = rod.name;
    }
    return Object.keys(out).length ? out : undefined;
}

/**
 * Who carries a lineage in this union: the man; in a couple of a woman and a
 * partner of unrecorded sex, that partner. Null for other couples (their
 * children follow their own line parents).
 */
function lineCarrier(data: StromData, u: Partnership): PersonId | null {
    const a = data.persons[u.person1Id];
    const b = data.persons[u.person2Id];
    if (!a || !b) return a?.gender === 'male' ? a.id : b?.gender === 'male' ? b.id : null;
    if (a.gender === 'male' && b.gender !== 'male') return a.id;
    if (b.gender === 'male' && a.gender !== 'male') return b.id;
    if (a.gender === 'female' && b.gender === 'unknown') return b.id;
    if (b.gender === 'female' && a.gender === 'unknown') return a.id;
    return null;
}

/**
 * The unions a lineage tells as its families: those whose carrier is a member,
 * and those that gave the lineage a child through the partner who is a member
 * (an unmarried mother's union with the recorded father).
 */
function rodFamilies(
    data: StromData,
    members: ReadonlySet<PersonId>,
    lineParent: ReadonlyMap<PersonId, PersonId | null>,
    ordered: PersonId[]
): PartnershipId[] {
    const out: PartnershipId[] = [];
    const seen = new Set<PartnershipId>();
    for (const id of ordered) {
        // The member's unions in the order of the marriages (spec 152: set by hand, else by dates).
        const unions = unionsInOrder(data, id)
            .map(uid => data.partnerships[uid])
            .filter((u): u is Partnership => !!u);
        for (const u of unions) {
            if (seen.has(u.id)) continue;
            const carrier = lineCarrier(data, u);
            const carries = carrier === id
                || (carrier === null && members.has(u.person1Id) && members.has(u.person2Id))
                || u.childIds.some(ch => lineParent.get(ch) === id && members.has(ch));
            if (carries) { seen.add(u.id); out.push(u.id); }
        }
    }
    return out;
}

/** A surname that can name a lineage: letters in it, no "[?]", no initial a protected output leaves ("H."). */
const canName = (name: string): boolean => /\p{L}/u.test(name) && !isGapOnlyName(name) && !/^\p{L}\p{M}*\.$/u.test(name);

/**
 * The surname most of the people carry (spec 207 K1.1): real people only,
 * all spellings and gender forms of one name counted together (sameSurname),
 * the most used male spelling of it. Of names carried equally often the one
 * a later generation carries; when that does not decide either, `founders`
 * (the founder's surname, Rod.surname). A woman filed under her husband's
 * surname counts for no name. A name only women carry is told in its male
 * form: a man's of the line it is made from, else the one the rules give.
 */
function autoNameOf(
    data: StromData,
    memberIds: readonly PersonId[],
    depth: ReadonlyMap<PersonId, number>,
    surnameOf: ReadonlyMap<PersonId, string>,
    founders: string
): string {
    interface Use { name: string; count: number; men: number; last: number }
    const bySpelling = new Map<string, Use>();
    for (const m of memberIds) {
        const p = data.persons[m];
        const name = surnameOf.get(m)?.trim();
        if (!name || p.isPlaceholder || !canName(name)) continue;
        // A woman's surname that is her husband's too is hers by birth only when her father carries it.
        if (surnameLooksMarried(data, p) && !same(name, fatherOf(data, p)?.lastName ?? '', data)) continue;
        let u = bySpelling.get(name);
        if (!u) bySpelling.set(name, u = { name, count: 0, men: 0, last: 0 });
        u.count++;
        if (p.gender === 'male') u.men++;
        u.last = Math.max(u.last, depth.get(m) ?? 0);
    }
    if (bySpelling.size === 0) return founders;

    // The spellings of one name together: a spelling joining two groups makes them one.
    let groups: Use[][] = [];
    for (const u of bySpelling.values()) {
        const joined = groups.filter(g => g.some(o => same(o.name, u.name, data)));
        groups = [...groups.filter(g => !joined.includes(g)), [...joined.flat(), u]];
    }
    const best = <T>(list: readonly T[], ...by: ((x: T) => number)[]): T[] => {
        let left = [...list];
        for (const f of by) {
            const top = Math.max(...left.map(f));
            left = left.filter(x => f(x) === top);
        }
        return left;
    };
    const top = best(groups,
        g => g.reduce((n, u) => n + u.count, 0),
        g => Math.max(...g.map(u => u.last)));
    if (top.length > 1) return founders;
    const spellings = best(top[0], u => u.men, u => u.count, u => u.last);
    const name = (spellings.find(u => u.name === founders) ?? spellings.sort((a, b) => a.name.localeCompare(b.name))[0]).name;
    // `founders` among the spellings: the founder is a woman and so is every bearer — named as she is.
    if (spellings[0].men > 0 || top[0].some(u => u.name === founders)) return name;
    // The feminine form of a name in -o drops that vowel, which the rules cannot put back.
    const key = surnameKey(name);
    const his = [...bySpelling.values()].find(u => u.men > 0 && /[aeiouy]$/.test(surnameKey(u.name)) && surnameKey(u.name).slice(0, -1) + 'ova' === key);
    return his?.name ?? masculineFormInTree(name, data) ?? name;
}

function summarise(
    data: StromData,
    d: { root: PersonId; ordered: PersonId[]; depth: Map<PersonId, number>; founder: PersonId },
    rodByPerson: ReadonlyMap<PersonId, RodId | null>,
    lineParent: ReadonlyMap<PersonId, PersonId | null>,
    surnameOf: ReadonlyMap<PersonId, string>
): Rod {
    const id = d.root as string as RodId;
    const members = new Set(d.ordered);
    const familyIds = rodFamilies(data, members, lineParent, d.ordered);

    const spouses: RodSpouse[] = [];
    const spouseSeen = new Set<PersonId>();
    for (const uid of familyIds) {
        const u = data.partnerships[uid];
        for (const [self, other] of [[u.person1Id, u.person2Id], [u.person2Id, u.person1Id]] as const) {
            if (!members.has(self) || members.has(other) || !data.persons[other] || spouseSeen.has(other)) continue;
            spouseSeen.add(other);
            spouses.push({ personId: other, spouseOfId: self, partnershipId: uid, birthRodId: rodByPerson.get(other) ?? null });
        }
    }

    // The founder's surname, or — for a line founded by a woman — the first
    // male bearer's form of it (a Svobodová's sons make the Svoboda lineage).
    const founder = data.persons[d.founder];
    let surname = surnameOf.get(d.founder) ?? '';
    if (founder.gender !== 'male') {
        const man = d.ordered.find(m => data.persons[m].gender === 'male' && !data.persons[m].isPlaceholder
            && !!surnameOf.get(m) && same(surnameOf.get(m)!, surname, data));
        if (man) surname = surnameOf.get(man)!;
    }

    // Spellings: confirmed forms of the name vs the rest. A married name filed
    // as a woman's surname is not a form of anything here.
    const counts = new Map<string, { name: string; count: number }>();
    for (const m of d.ordered) {
        const name = surnameOf.get(m);
        if (!name || data.persons[m].isPlaceholder) continue;
        const key = surnameKey(name);
        const e = counts.get(key) ?? { name, count: 0 };
        e.count++;
        counts.set(key, e);
    }
    const byUse = [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    const autoName = autoNameOf(data, d.ordered, d.depth, surnameOf, surname);
    const forms = byUse.filter(f => same(f.name, autoName, data)).map(f => f.name);
    const otherForms = byUse.filter(f => !same(f.name, autoName, data))
        .filter(f => !d.ordered.some(m => surnameOf.get(m) === f.name && surnameLooksMarried(data, data.persons[m])))
        .map(f => f.name);

    // Period and places from the members' own records and the families'.
    const years: (string | undefined)[] = [];
    const addYear = (v?: string): void => { years.push(v); };
    for (const m of d.ordered) {
        const p = data.persons[m];
        if (p.isPlaceholder) continue;
        addYear(p.birthDate); addYear(p.deathDate);
        for (const ev of p.events ?? []) addYear(ev.date);
    }
    for (const uid of familyIds) {
        const u = data.partnerships[uid];
        addYear(u.startDate);
        for (const ev of u.events ?? []) addYear(ev.date);
    }
    const places = rodPlacesOf(data, d.ordered, familyIds);

    const realMemberCount = d.ordered.filter(m => !data.persons[m].isPlaceholder).length;
    const fy = founderYearOf(founder);
    return {
        id,
        rootId: d.root,
        founderId: d.founder,
        surname,
        name: autoName,
        autoName,
        forms,
        otherForms,
        memberIds: d.ordered,
        spouses,
        familyIds,
        realMemberCount,
        realSpouseCount: spouses.filter(s => !data.persons[s.personId].isPlaceholder).length,
        period: yearSpanOf(years),
        places,
        generations: Math.max(...d.ordered.map(m => d.depth.get(m)!)) + 1,
        small: realMemberCount <= SMALL_ROD_MAX_MEMBERS,
        solitary: realMemberCount === 1,
        founderYear: fy.year,
        founderYearApprox: fy.approx,
        manual: null,
        namedBy: null,
    };
}

/** The founder's year for labels: birth, else baptism, else the earliest own record (approx). */
/**
 * The places of a lineage's members' own records and of its families, the
 * most records first (Rod.places). `skip`: people whose records are not
 * counted, nor the families with one of them as a partner.
 */
function rodPlacesOf(data: StromData, members: readonly PersonId[], familyIds: readonly PartnershipId[], skip?: ReadonlySet<PersonId>): RodPlace[] {
    const placeCounts = new Map<string, Map<string, number>>();
    const addPlace = (raw?: string): void => {
        const v = raw?.trim();
        if (!v) return;
        const key = placeKey(v);
        if (!key) return;
        const spellings = placeCounts.get(key) ?? new Map<string, number>();
        spellings.set(v, (spellings.get(v) ?? 0) + 1);
        placeCounts.set(key, spellings);
    };
    for (const m of members) {
        const p = data.persons[m];
        if (!p || p.isPlaceholder || skip?.has(m)) continue;
        addPlace(p.birthPlace); addPlace(p.deathPlace);
        for (const ev of p.events ?? []) addPlace(ev.place);
    }
    for (const uid of familyIds) {
        const u = data.partnerships[uid];
        if (!u || skip?.has(u.person1Id) || skip?.has(u.person2Id)) continue;
        addPlace(u.startPlace);
        for (const ev of u.events ?? []) addPlace(ev.place);
    }
    return [...placeCounts.values()].map(spellings => {
        const sorted = [...spellings.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
        return { name: sorted[0][0], count: sorted.reduce((s, [, n]) => s + n, 0) };
    }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

function founderYearOf(p: Person): { year: number | null; approx: boolean } {
    const exactOf = (v?: string): boolean => {
        const d = parseFlexDate(v);
        return !!d && !d.qualifier && !d.end && !d.period;
    };
    const birth = yearOf(p.birthDate);
    if (birth != null) return { year: birth, approx: !exactOf(p.birthDate) };
    const events = (p.events ?? []).filter(e => yearOf(e.date) != null);
    const baptism = events.find(e => e.type === 'baptism');
    if (baptism) return { year: yearOf(baptism.date), approx: true };
    const years = [...events.map(e => yearOf(e.date)!), yearOf(p.deathDate)].filter((y): y is number => y != null);
    return years.length ? { year: Math.min(...years), approx: true } : { year: null, approx: false };
}

/** The lineages of the tree, largest first. */
export function rods(index: LineageIndex): Rod[] {
    return [...index.rods.values()];
}

const marriedInCache = new WeakMap<LineageIndex, Set<PersonId>>();

/** Everyone who married into some lineage (computed once per index). */
function marriedInPersons(index: LineageIndex): Set<PersonId> {
    let set = marriedInCache.get(index);
    if (!set) {
        set = new Set();
        for (const rod of index.rods.values()) for (const sp of rod.spouses) set.add(sp.personId);
        marriedInCache.set(index, set);
    }
    return set;
}

/**
 * A lineage that is only a spouse who married in: one real member, without
 * recorded parents, married into another lineage. Not a family of its own —
 * it is shown with the lineage of the marriage (spec 1031 §1, decided for the
 * tree overview and the family book alike).
 */
export function isMarriedInOnly(index: LineageIndex, rod: Rod): boolean {
    if (!rod.solitary) return false;
    const married = marriedInPersons(index);
    return rod.memberIds.every(id => !index.data.persons[id] || index.data.persons[id].isPlaceholder || married.has(id));
}

/**
 * "Other families": the small lineages (at most SMALL_ROD_MAX_MEMBERS real
 * members) without the married-in spouses' one-person lineages, largest
 * first. The one definition of the tree overview, the book dialog's count,
 * the book's "Other families" part and its estimate.
 */
export function otherFamilyRods(index: LineageIndex): Rod[] {
    return rods(index).filter(r => r.small && !isMarriedInOnly(index, r));
}

/** A person's birth lineage (Q2), or null when it is not known. */
export function rodOf(index: LineageIndex, personId: PersonId): RodId | null {
    return index.rodByPerson.get(personId) ?? null;
}

/** The lineage's members by birth, in line order. */
export function rodMembers(index: LineageIndex, rodId: RodId): PersonId[] {
    return index.rods.get(rodId)?.memberIds ?? [];
}

/** The real members of a lineage (placeholders left out), in line order. */
export function realRodMembers(index: LineageIndex, rodId: RodId): PersonId[] {
    const rod = index.rods.get(rodId);
    return rod ? rod.memberIds.filter(m => index.data.persons[m] && !index.data.persons[m].isPlaceholder) : [];
}

/** The real spouses who married into a lineage. */
export function realRodSpouses(index: LineageIndex, rodId: RodId): PersonId[] {
    const rod = index.rods.get(rodId);
    return rod ? rod.spouses.map(s => s.personId).filter(m => index.data.persons[m] && !index.data.persons[m].isPlaceholder) : [];
}

/**
 * The lineage's real members by generation: index 0 = the founder's
 * generation (I), then each step down the line. Depth is counted along the
 * line parents, so a placeholder bridging two generations keeps the people
 * below it in their own generation (it is left out itself, which can leave a
 * generation empty). Members above the founder (a placeholder root, a nameless
 * person) count as the founder's generation. Line order within a generation.
 */
export function rodGenerations(index: LineageIndex, rodId: RodId): PersonId[][] {
    const rod = index.rods.get(rodId);
    if (!rod) return [];
    const depth = new Map<PersonId, number>();
    const depthOf = (id: PersonId): number => {
        const path: PersonId[] = [];
        let cur: PersonId | null = id;
        while (cur && !depth.has(cur) && cur !== rod.rootId) {
            if (path.includes(cur)) break;   // a cycle in bad data
            path.push(cur);
            cur = index.lineParent.get(cur) ?? null;
        }
        if (cur === rod.rootId && !depth.has(cur)) depth.set(cur, 0);
        let d = cur && depth.has(cur) ? depth.get(cur)! : -1;
        for (let i = path.length - 1; i >= 0; i--) depth.set(path[i], ++d);
        return depth.get(id) ?? 0;
    };
    const top = depthOf(rod.founderId);
    const out: PersonId[][] = [];
    for (const id of rod.memberIds) {
        if (index.data.persons[id]?.isPlaceholder) continue;
        const g = Math.max(0, depthOf(id) - top);
        while (out.length <= g) out.push([]);
        out[g].push(id);
    }
    return out;
}

/** The spouses who married into the lineage, each with a link to their birth lineage. */
export function rodSpouses(index: LineageIndex, rodId: RodId): RodSpouse[] {
    return index.rods.get(rodId)?.spouses ?? [];
}

/**
 * The lineages a person married into: each union in which the partner carries
 * another lineage than the person's own (a daughter's "married into …" link).
 */
export function marriedInto(index: LineageIndex, personId: PersonId): RodMarriage[] {
    const { data } = index;
    const p = data.persons[personId];
    if (!p) return [];
    const own = rodOf(index, personId);
    const out: RodMarriage[] = [];
    for (const uid of p.partnerships) {
        const u = data.partnerships[uid];
        if (!u) continue;
        const spouseId = u.person1Id === personId ? u.person2Id : u.person1Id;
        if (lineCarrier(data, u) !== spouseId) continue;
        const rodId = rodOf(index, spouseId);
        if (rodId && rodId !== own) out.push({ partnershipId: uid, spouseId, rodId });
    }
    return out;
}

/**
 * What the "Family line" row of a person's card and page says (spec 1031
 * §3.1). A member: their birth lineage, with the other lineages they married
 * into. A spouse who married in: the lineage of the marriage, with the birth
 * lineage when it is one worth naming. Null: no row.
 */
export type PersonRodRow =
    | { kind: 'member'; rodId: RodId; marriedInto: RodId[] }
    | { kind: 'spouse'; rodId: RodId; birthRodId: RodId | null };

/** Per index: each spouse who married in → the lineages they married into (see spouseRodsOf). */
const spouseRodsCache = new WeakMap<LineageIndex, Map<PersonId, { rodId: RodId; partnershipId: PartnershipId }[]>>();

/** The cached map of spouseRodsCache for this index. */
function spouseRodsMap(index: LineageIndex): Map<PersonId, { rodId: RodId; partnershipId: PartnershipId }[]> {
    let map = spouseRodsCache.get(index);
    if (!map) {
        map = new Map();
        for (const rod of index.rods.values()) {
            for (const s of rod.spouses) {
                const list = map.get(s.personId) ?? [];
                list.push({ rodId: rod.id, partnershipId: s.partnershipId });
                map.set(s.personId, list);
            }
        }
        spouseRodsCache.set(index, map);
    }
    return map;
}

/**
 * The lineages a person is a spouse in (each lineage's `spouses`, as the
 * overview shows them), in the order of the person's unions.
 */
export function spouseRodsOf(index: LineageIndex, personId: PersonId): RodId[] {
    const map = spouseRodsMap(index);
    const unions = index.data.persons[personId]?.partnerships ?? [];
    const list = inUnionOrder(map.get(personId) ?? [], unions);
    const out: RodId[] = [];
    for (const e of list) if (!out.includes(e.rodId)) out.push(e.rodId);
    return out;
}

/** The entries in the order of the given unions (one not among them last), a stable sort. */
function inUnionOrder<T extends { partnershipId: PartnershipId }>(list: readonly T[], unions: readonly PartnershipId[]): T[] {
    const pos = (uid: PartnershipId): number => { const i = unions.indexOf(uid); return i < 0 ? unions.length : i; };
    return [...list].sort((a, b) => pos(a.partnershipId) - pos(b.partnershipId));
}

/**
 * The entries (each of one of the person's unions) the last marriage first:
 * the latest wedding by date, else the last in order (marriagesLatestFirst,
 * the rule of the married surname, spec 010 K4.1).
 */
export function byLatestMarriage<T extends { partnershipId: PartnershipId }>(data: StromData, personId: PersonId, list: readonly T[]): T[] {
    return inUnionOrder(list, marriagesLatestFirst(data, personId));
}

/**
 * The lineage a person is told a spouse in ("wife in the Novák line"): of the
 * lineages they married into that `accept` keeps, a big one before a small
 * one, and of those the one of the last marriage (byLatestMarriage), the same
 * marriage the married surname comes from. Null: none. The person stays a
 * spouse in every lineage they married into (spouseRodsOf); this only picks
 * the one a single sentence names.
 */
export function spouseRodOf(index: LineageIndex, personId: PersonId, accept: (rodId: RodId) => boolean = () => true): RodId | null {
    const list = byLatestMarriage(index.data, personId, spouseRodsMap(index).get(personId) ?? []).map(e => e.rodId).filter(accept);
    return list.find(id => !index.rods.get(id)?.small) ?? list[0] ?? null;
}

/**
 * The row of a person (see PersonRodRow). A person is told as a spouse who
 * married in when their own lineage says little — none, one person only, or
 * a small family while the marriage is into a lineage over the threshold —
 * and as a member otherwise (a daughter of a lineage keeps it and "married
 * into" the other). The birth lineage of a spouse is named only when it has
 * more than one person. A placeholder, or a person with no lineage of more
 * than themselves and no marriage into one, has no row.
 */
export function personRodRow(index: LineageIndex, personId: PersonId): PersonRodRow | null {
    const p = index.data.persons[personId];
    if (!p || p.isPlaceholder) return null;
    const ownId = rodOf(index, personId);
    const own = ownId ? index.rods.get(ownId) ?? null : null;
    const into = spouseRodsOf(index, personId).filter(id => id !== ownId);
    const big = into.filter(id => !index.rods.get(id)!.small);
    const asSpouse = into.length > 0 && (!own || own.solitary || (own.small && big.length > 0));
    if (asSpouse) {
        const rodId = spouseRodOf(index, personId, id => id !== ownId) ?? big[0] ?? into[0];
        return { kind: 'spouse', rodId, birthRodId: own && !own.solitary && own.id !== rodId ? own.id : null };
    }
    if (!own || own.solitary) return null;
    return { kind: 'member', rodId: own.id, marriedInto: into };
}

/** Where a person stands for the breadcrumbs of the whole tree's pages (spec 026 P3 §2.1). */
export interface CrumbRod {
    /** The lineage the person is shown under; null: none (the set's "Other families"). */
    rodId: RodId | null;
    /** Married in: the union with the spouse of that lineage (the family crumb); null for a member. */
    unionId: PartnershipId | null;
}

/**
 * The lineage a person's page stands under in the whole tree (spec 026 P3
 * §2.1). A spouse who married in (their row is "wife in …", or a daughter of
 * a big lineage who took the surname of her husband's big lineage, recorded
 * as her married surname) stands under the husband's lineage, through the
 * family of the last such marriage; everyone else under their own lineage
 * (a daughter married elsewhere keeps hers). Small lineages are the caller's
 * to place ("Other families").
 */
export function rodOfPersonForCrumbs(index: LineageIndex, personId: PersonId): CrumbRod {
    const { data } = index;
    const p = data.persons[personId];
    if (!p || p.isPlaceholder) return { rodId: null, unionId: null };
    const ownId = rodOf(index, personId);
    const own = ownId ? index.rods.get(ownId) ?? null : null;
    // The last marriage into another big lineage (byLatestMarriage: the latest wedding by date, else the last in order).
    const candidates: { rodId: RodId; unionId: PartnershipId; partnershipId: PartnershipId }[] = [];
    for (const uid of p.partnerships) {
        const u = data.partnerships[uid];
        if (!u) continue;
        const spouseId = u.person1Id === personId ? u.person2Id : u.person1Id;
        if (!spouseId || lineCarrier(data, u) !== spouseId) continue;
        const rodId = rodOf(index, spouseId);
        const rod = rodId ? index.rods.get(rodId) : undefined;
        if (!rod || rod.small || rodId === ownId) continue;
        candidates.push({ rodId: rod.id, unionId: uid, partnershipId: uid });
    }
    const into = byLatestMarriage(data, personId, candidates)[0] ?? null;
    const row = personRodRow(index, personId);
    if (row?.kind === 'spouse') {
        if (into) return { rodId: into.rodId, unionId: into.unionId };
        const uid = p.partnerships.find(id => {
            const u = data.partnerships[id];
            const s = u ? (u.person1Id === personId ? u.person2Id : u.person1Id) : null;
            return !!s && rodOf(index, s) === row.rodId;
        });
        return { rodId: row.rodId, unionId: uid ?? null };
    }
    if (own && !own.small && into && p.gender === 'female') {
        const married = p.marriedSurname?.trim();
        const rod = index.rods.get(into.rodId)!;
        if (married && [rod.surname, rod.autoName, ...rod.forms].some(f => sameSurname(married, f, data))) return { rodId: into.rodId, unionId: into.unionId };
    }
    return { rodId: own?.id ?? null, unionId: null };
}

// ---------------------------------------------------------------------------
// Labels

/**
 * The lineage's name for people (spec 1031 §0.3): its name (Rod.name), and when other
 * lineages share it a qualifier in brackets — the place it lived most, else
 * its founder's year, else the founder's first name. A big lineage is told
 * apart from the other big ones only (a one-person "Fíšek" elsewhere does not
 * rename the main Fíšek line); a small one from every lineage of its name.
 */
export function rodLabel(rod: Rod, all: readonly Rod[], data?: StromData): string {
    const key = surnameKey(rod.name);
    const peers = all.filter(r => r.id !== rod.id && surnameKey(r.name) === key && (rod.small || !r.small));
    return labelAmong(rod, peers, wholeQualifiers(data));
}

/** What tells lineages of one name apart: the place lived most, the founder's year and first name. */
interface RodQualifiers {
    place(r: Rod): { name: string; key: string } | null;
    year(r: Rod): number | null;
    first(r: Rod): string;
}

/** The qualifiers from the whole tree. */
function wholeQualifiers(data?: StromData): RodQualifiers {
    return {
        place: (r) => {
            const name = r.places[0]?.name;
            const key = name ? placeKey(name) : '';
            return name && key ? { name, key } : null;
        },
        year: (r) => r.founderYear,
        first: (r) => (data?.persons[r.founderId]?.firstName ?? '').trim(),
    };
}

/**
 * The qualifiers an output may show (spec 166 D-b): with `hidden` people (the
 * living an output protects) none comes from them — the place from the
 * records of the others only, no founder's year or first name of a hidden
 * founder. A place known only from a living person's birth would else name
 * the lineage in a book or on the pages that hide that birth.
 */
function shownQualifiers(data: StromData, hidden: ReadonlySet<PersonId>): RodQualifiers {
    const whole = wholeQualifiers(data);
    const touches = (r: Rod): boolean => r.memberIds.some(id => hidden.has(id)) || r.familyIds.some(uid => {
        const u = data.partnerships[uid];
        return !!u && (hidden.has(u.person1Id) || hidden.has(u.person2Id));
    });
    return {
        place: (r) => {
            if (!touches(r)) return whole.place(r);
            const name = rodPlacesOf(data, r.memberIds, r.familyIds, hidden)[0]?.name;
            const key = name ? placeKey(name) : '';
            return name && key ? { name, key } : null;
        },
        year: (r) => (hidden.has(r.founderId) ? null : r.founderYear),
        first: (r) => (hidden.has(r.founderId) ? '' : whole.first(r)),
    };
}

/** rodLabel's rule over the peers already found (`q`: the qualifiers, possibly remembered). */
function labelAmong(rod: Rod, peers: readonly Rod[], q: RodQualifiers): string {
    if (!peers.length || !rod.name) return rod.name;
    const place = q.place(rod);
    if (place && !peers.some(r => q.place(r)?.key === place.key)) return `${rod.name} (${place.name})`;
    const year = q.year(rod);
    if (year != null && !peers.some(r => q.year(r) === year)) return `${rod.name} (${year})`;
    const first = q.first(rod);
    if (first) {
        if (!peers.some(r => q.first(r) === first) || year == null) return `${rod.name} (${first})`;
        return `${rod.name} (${first}, ${year})`;
    }
    if (year != null) return `${rod.name} (${year})`;
    return place ? `${rod.name} (${place.name})` : rod.name;
}

/**
 * The surnames a lineage's members were born with, the most frequent first,
 * to name the lineage by: a woman's form counts with the man's.
 */
export function rodSurnames(index: LineageIndex, rod: Rod): { surname: string; count: number }[] {
    const { data } = index;
    return withSurnameRules(data, () => {
        const found = new Map<string, { surname: string; count: number }>();
        for (const id of rod.memberIds) {
            const name = data.persons[id].isPlaceholder ? '' : birthSurname(data, data.persons[id]);
            if (!name || isGapOnlyName(name)) continue;
            const at = found.get(surnameKey(name)) ?? { surname: name, count: 0 };
            at.count++;
            found.set(surnameKey(name), at);
        }
        const out = new Map<string, { surname: string; count: number }>();
        for (const f of found.values()) {
            const his = [...found.values()].find(o => o !== f && surnameKey(feminineFormIn(o.surname, data) ?? '') === surnameKey(f.surname));
            const surname = his?.surname ?? masculineFormInTree(f.surname, data) ?? f.surname;
            const at = out.get(surnameKey(surname)) ?? { surname, count: 0 };
            at.count += f.count;
            out.set(surnameKey(surname), at);
        }
        return [...out.values()].sort((a, b) => b.count - a.count || a.surname.localeCompare(b.surname));
    });
}

/**
 * The founder's surname where the lineage is no longer named by it ("formerly
 * …", spec 207 K1.3), or null: another spelling or the other gender's form of
 * the shown name is not a former name.
 */
export function rodFormerSurname(rod: Rod, data: StromData): string | null {
    const s = rod.surname.trim();
    return s && surnameKey(s) !== surnameKey(rod.name) && !sameSurname(s, rod.name, data) ? s : null;
}

/** The surnames (with the other spellings of each) and given names only the hidden of `ids` (null: of the tree) carry, and those of the shown. */
function hiddenNames(data: StromData, ids: readonly PersonId[] | null, hidden: ReadonlySet<PersonId>): { secret: string[]; open: string[] } {
    const secret = new Set<string>(), open = new Set<string>(), given = new Set<string>();
    for (const p of ids ? ids.map(id => data.persons[id]) : Object.values(data.persons)) {
        if (!p || p.isPlaceholder) continue;
        for (const s of surnamesOf(p)) (hidden.has(p.id) ? secret : open).add(s);
        for (const g of givenNamesOf(p)) (hidden.has(p.id) ? given : open).add(g);
    }
    const openKeys = new Set([...open].map(surnameKey));
    const only = [...secret].filter(s => !openKeys.has(surnameKey(s)));
    return { secret: [...new Set([...only.flatMap(s => [s, ...surnameForms(s, data)]), ...given])].filter(s => !openKeys.has(surnameKey(s))), open: [...open] };
}

/**
 * The names of `names` (by person) an output of a cut of `whole` may carry:
 * not one telling a surname or a given name that in the whole tree only the
 * `hidden` carry.
 */
export function lineNamesOfCut(names: Readonly<Record<string, string>>, whole: StromData, hidden: ReadonlySet<PersonId>): Record<string, string> | undefined {
    const of = withSurnameRules(whole, () => hiddenNames(whole, null, hidden));
    const out = Object.fromEntries(Object.entries(names).filter(([, name]) => !lineNameTells(name, of.secret, of.open)));
    return Object.keys(out).length ? out : undefined;
}

/**
 * The lineages as an output that protects `hidden` people may name them
 * (spec 207 K1.4): a name only the hidden carry gives way to the founder's
 * surname, a spelling only they carry is not among the other ones. A name
 * given by hand gives way the same when a word of it is such a surname, a
 * given name only they have, or a form of one (lineNameTells): of the lineage's hidden, or of anyone hidden
 * in the tree nobody shown carries.
 * The index itself when nothing changes; who belongs where never does.
 */
export function withShownNames(index: LineageIndex, hidden?: ReadonlySet<PersonId>): LineageIndex {
    if (!hidden?.size) return index;
    const { data } = index;
    return withSurnameRules(data, () => {
        const changed = new Map<RodId, Rod>();
        let tree: ReturnType<typeof hiddenNames> | undefined;
        for (const rod of index.rods.values()) {
            const tellsHidden = !!rod.namedBy && [hiddenNames(data, rod.memberIds, hidden), tree ??= hiddenNames(data, null, hidden)]
                .some(of => lineNameTells(rod.name, of.secret, of.open));
            if (!tellsHidden && !rod.memberIds.some(id => hidden.has(id))) continue;
            const names = (of: boolean): string[] => [...new Set(rod.memberIds
                .filter(id => hidden.has(id) === of && !data.persons[id].isPlaceholder)
                .map(id => (data.persons[id].lastName ?? '').trim()).filter(Boolean))];
            const open = names(false);
            const openKeys = new Set(open.map(surnameKey));
            const secret = names(true).filter(n => !openKeys.has(surnameKey(n)));
            if (!secret.length && !tellsHidden) continue;
            // The spelling of a visible member, or the other gender's form of it.
            const shown = (n: string): boolean => openKeys.has(surnameKey(n))
                || open.some(o => surnameKey(feminineFormIn(n, data) ?? '') === surnameKey(o) || surnameKey(feminineFormIn(o, data) ?? '') === surnameKey(n));
            const words = (n: string): string[] => [n, ...n.split(/[^\p{L}\p{M}'-]+/u)].filter(Boolean);
            const autoName = shown(rod.autoName) ? rod.autoName : rod.surname;
            const tells = tellsHidden || !!rod.namedBy && words(rod.name).some(w => secret.some(x => sameSurname(w, x, data) && !shown(w)));
            const name = !rod.namedBy || tells ? autoName : rod.name;
            const otherForms = [...rod.forms, ...rod.otherForms]
                .filter(f => openKeys.has(surnameKey(f)) && !sameSurname(f, autoName, data));
            const forms = [...rod.forms, ...rod.otherForms].filter(f => sameSurname(f, autoName, data));
            if (name === rod.name && autoName === rod.autoName && otherForms.length === rod.otherForms.length) continue;
            changed.set(rod.id, { ...rod, name, autoName, forms, otherForms });
        }
        if (!changed.size) return index;
        return { ...index, rods: new Map([...index.rods].map(([id, rod]) => [id, changed.get(id) ?? rod])) };
    });
}

/**
 * Every lineage's label, by id (see rodLabel). The same rule with each
 * surname's lineages found once and each lineage's keys computed once: a tree
 * of a thousand lineages no longer compares every one with every other.
 * `hidden`: the people an output protects (the living under any mode but
 * Full details); no qualifier comes from them (shownQualifiers).
 */
export function rodLabels(index: LineageIndex, hidden?: ReadonlySet<PersonId>): Map<RodId, string> {
    const all = rods(withShownNames(index, hidden));
    const data = index.data;
    // The lineages of each surname key, in the order of `all` (as rodLabel's filter keeps them).
    const keys = all.map(r => surnameKey(r.name));
    const byKey = new Map<string, Rod[]>();
    all.forEach((r, i) => {
        const group = byKey.get(keys[i]);
        if (group) group.push(r);
        else byKey.set(keys[i], [r]);
    });
    const remembered = <T>(f: (r: Rod) => T): ((r: Rod) => T) => {
        const seen = new Map<Rod, T>();
        return (r) => {
            if (seen.has(r)) return seen.get(r)!;
            const v = f(r);
            seen.set(r, v);
            return v;
        };
    };
    const base = hidden?.size ? shownQualifiers(data, hidden) : wholeQualifiers(data);
    const q: RodQualifiers = { place: remembered(base.place), year: base.year, first: remembered(base.first) };
    return new Map(all.map((rod, i) => {
        const peers = byKey.get(keys[i])!.filter(r => r.id !== rod.id && (rod.small || !r.small));
        return [rod.id, labelAmong(rod, peers, q)];
    }));
}

/** A place a lineage lived in, over time (the book's "Where the line lived", §5.3). */
export interface RodPlaceSpan extends YearSpan {
    /** The spelling used most. */
    name: string;
    /** First and last year of a dated record there (YearSpan: each as shown, "~1798"). */
    from: number;
    to: number;
    /** Members and married-in spouses with a record there. */
    persons: number;
}

/**
 * The places of a lineage's members, its married-in spouses and its families
 * with the span of dated records there; most people first, then the earlier
 * start, then the name. A place without any dated record is left out (it has
 * no span on the common axis).
 */
export function rodPlaceSpans(index: LineageIndex, rodId: RodId, skip?: (personId: PersonId) => boolean): RodPlaceSpan[] {
    const rod = index.rods.get(rodId);
    if (!rod) return [];
    return placeSpans(index.data, [...rod.memberIds, ...rod.spouses.map(s => s.personId)], rod.familyIds, new Set(rod.memberIds), skip);
}

/**
 * The places of any group of people and families (a lineage, a branch), as
 * `rodPlaceSpans` counts them: each person's birth, death and events, each
 * family's wedding (counted for its partner among `members`); a family of a
 * skipped partner says nothing.
 */
export function placeSpans(
    data: StromData, people: readonly PersonId[], familyIds: readonly PartnershipId[],
    members: ReadonlySet<PersonId>, skip?: (personId: PersonId) => boolean,
): RodPlaceSpan[] {
    const acc = new Map<string, { names: Map<string, number>; span: YearSpan; persons: Set<string> }>();
    const note = (place: string | undefined, date: string | undefined, who: string): void => {
        const name = place?.trim();
        const one = widenYearSpan(null, date);
        if (!name || !one) return;
        const key = placeKey(name) || name.toLowerCase();
        let a = acc.get(key);
        if (!a) { a = { names: new Map(), span: one, persons: new Set() }; acc.set(key, a); }
        a.names.set(name, (a.names.get(name) ?? 0) + 1);
        a.span = widenYearSpan(a.span, date)!;
        a.persons.add(who);
    };
    for (const id of people) {
        const p = data.persons[id];
        if (!p || p.isPlaceholder || skip?.(id)) continue;
        note(p.birthPlace, p.birthDate, id);
        note(p.deathPlace, p.deathDate, id);
        for (const ev of p.events ?? []) note(ev.place, ev.date, id);
    }
    for (const uid of familyIds) {
        const u = data.partnerships[uid];
        // A family of a skipped (living, protected) partner says nothing of where they wed either.
        if (!u || (skip && (skip(u.person1Id) || (!!u.person2Id && skip(u.person2Id))))) continue;
        const who = members.has(u.person1Id) ? u.person1Id : u.person2Id;
        note(u.startPlace, u.startDate, who);
    }
    return [...acc.values()]
        .map(a => ({
            name: [...a.names.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0][0],
            ...a.span, persons: a.persons.size,
        }))
        .sort((x, y) => y.persons - x.persons || x.from - y.from || x.name.localeCompare(y.name));
}

// ---------------------------------------------------------------------------
// Corrections and their preview (package 1031 §2)

/** A change of a lineage's boundary or name forms, as the edit dialog offers it. */
export type LineageChange =
    /** Make a member the founder: the line above them passes nothing on. */
    | { kind: 'founder'; personId: PersonId }
    /** A member and their line start a lineage of their own. */
    | { kind: 'split'; personId: PersonId }
    /** Take back the correction that shaped this lineage. */
    | { kind: 'revert'; rodId: RodId }
    /** Name the lineage by hand (a name that is the automatic one: as `revertName`). */
    | { kind: 'name'; rodId: RodId; name: string }
    /** Name it by its members' surname again. */
    | { kind: 'revertName'; rodId: RodId }
    /** Group another spelling with the lineage's name (whole tree). */
    | { kind: 'addForm'; rodId: RodId; form: string }
    /**
     * Take a spelling out of the name's group (whole tree). `rodId` = the
     * lineage the dialog is about (null: the group concerns no lineage).
     */
    | { kind: 'removeForm'; rodId: RodId | null; form: string };

/** What a change stores (only the fields it touches). */
export interface LineagePatch {
    lineageOverrides?: LineageOverrides | undefined;
    surnameVariants?: string[][] | undefined;
    /** For removeForm: the pair to remember as rejected ([removed, main]). */
    rejection?: string[];
    /** Which fields the patch sets (an undefined value clears the field). */
    fields: ('lineageOverrides' | 'surnameVariants')[];
}

/** A lineage in a preview: what the sentences need. */
export interface RodSummary {
    id: RodId;
    label: string;
    founderId: PersonId;
    founderYear: number | null;
    members: number;
    spouses: number;
    small: boolean;
}

/** One sentence of the preview (texts in strings.lineage.preview). */
export type PreviewLine =
    | { kind: 'startsWith'; personId: PersonId; year: number | null; members: number; spouses: number }
    | { kind: 'toSmall'; personIds: PersonId[] }
    | { kind: 'becomeRod'; personIds: PersonId[]; label: string }
    | { kind: 'ownLine'; personId: PersonId; year: number | null; label: string; members: number; spouses: number }
    | { kind: 'wholeTreeKeeps' }
    | { kind: 'newRod'; personId: PersonId; year: number | null; label: string; members: number; spouses: number }
    | { kind: 'splitMoves'; personId: PersonId; label: string; members: number; spouses: number }
    | { kind: 'merge'; label: string; otherLabel: string; members: number; otherMembers: number }
    | { kind: 'staySeparate' }
    | { kind: 'formWholeTree' }
    | { kind: 'splitByForm'; label: string; before: number; after: number; newLabel: string; personId: PersonId; year: number | null; members: number }
    | { kind: 'groupGone'; forms: string[] }
    /** The line is joined by a parent–child link; `personId` = the first member carrying the form. */
    | { kind: 'linkedByRelation'; personId: PersonId | null }
    /** The lineage's name after the change; `auto` = the automatic one again. */
    | { kind: 'named'; label: string; auto: boolean }
    /** People's surnames stay as they are written. */
    | { kind: 'surnamesStay' }
    | { kind: 'restored'; label: string; members: number; spouses: number }
    | { kind: 'noChange' };

export interface LineagePreview {
    before: RodSummary[];
    after: RodSummary[];
    lines: PreviewLine[];
    /** What applying it stores; null when the change does nothing. */
    patch: LineagePatch | null;
}

const summaryOf = (r: Rod, labels: ReadonlyMap<RodId, string>): RodSummary => ({
    id: r.id, label: labels.get(r.id) ?? r.name, founderId: r.founderId, founderYear: r.founderYear,
    members: r.realMemberCount, spouses: r.realSpouseCount, small: r.small,
});

/** The ids above a person along their line, nearest first (cut links followed too). */
function lineAncestors(index: LineageIndex, personId: PersonId): PersonId[] {
    const out: PersonId[] = [];
    const seen = new Set<PersonId>([personId]);
    let cur = index.lineParent.get(personId) ?? null;
    while (cur && !seen.has(cur)) {
        seen.add(cur);
        out.push(cur);
        cur = index.lineParent.get(cur) ?? null;
    }
    return out;
}

/**
 * The first real member (in line order) who writes the lineage's name in this
 * form, or null. Same spelling as search compares (case and diacritics aside).
 */
export function formCarrier(index: LineageIndex, rod: Rod, form: string): PersonId | null {
    const key = surnameKey(form);
    if (!key) return null;
    const p = index.data.persons;
    return rod.memberIds.find(m => !!p[m] && !p[m].isPlaceholder && surnameKey(p[m].lastName ?? '') === key) ?? null;
}

/**
 * The name forms a lineage's edit dialog lists (spec 1031 §2.1): the main
 * form first, then the other spellings — those members carry and those the
 * name's group in the tree holds. Where the rules apply (genderRulesApply:
 * the Czech ones on a Czech tree, the Polish -ski/-ska anywhere), a
 * feminine form of a listed one is not listed: it pairs by itself, and
 * `feminine` names those pairs for the sentence under the forms.
 */
export function rodNameForms(rod: Rod, data: StromData): { forms: string[]; feminine: string[] } {
    return withSurnameRules(data, () => {
        const forms: string[] = [];
        const add = (f: string): void => {
            const t = f.trim();
            // An unknown surname ("[?]") is no form of the line's name (1102).
            if (t && (!forms.length || !isGapOnlyName(t)) && !forms.some(o => surnameKey(o) === surnameKey(t))) forms.push(t);
        };
        add(rod.autoName);
        const group = (data.surnameVariants ?? []).find(g => g.some(n => surnameKey(n) === surnameKey(rod.autoName)));
        [...rod.forms, ...(group ?? []), ...rod.otherForms].forEach(add);
        const isFeminineOf = (f: string, of: string): boolean => {
            const fem = feminineFormIn(of, data);
            return !!fem && surnameKey(fem) === surnameKey(f);
        };
        const kept = forms.filter((f, i) => i === 0 || !forms.some(o => o !== f && isFeminineOf(f, o)));
        const feminine: string[] = [];
        for (const f of kept) {
            const fem = feminineFormIn(f, data);
            if (fem && !feminine.some(o => surnameKey(o) === surnameKey(fem))) feminine.push(fem);
        }
        return { forms: kept, feminine };
    });
}

/**
 * The lineages (over the small threshold) a spelling group concerns: those
 * whose name or forms are in it, largest first (spec 1031 §2.7).
 */
export function rodsOfSurnameGroup(index: LineageIndex, group: readonly string[]): RodId[] {
    const keys = new Set(group.map(surnameKey));
    return rods(index)
        .filter(r => !r.small && [r.surname, r.autoName, ...r.forms].some(f => keys.has(surnameKey(f))))
        .map(r => r.id);
}

/**
 * The fields a change stores, computed on `index` (built from the tree as it
 * is now). Null when it would change nothing.
 */
export function applyLineageChange(index: LineageIndex, change: LineageChange): LineagePatch | null {
    const { data } = index;
    const { founders, notCarriers, names } = lineageOverridesOf(data);
    const withSets = (): LineagePatch => {
        const next = cleanLineageOverrides(data, { founders: [...founders], notCarriers: [...notCarriers], names: Object.fromEntries(names) });
        const same = JSON.stringify(next ?? null) === JSON.stringify(cleanLineageOverrides(data) ?? null);
        return same ? { fields: [] } : { lineageOverrides: next, fields: ['lineageOverrides'] };
    };
    switch (change.kind) {
        case 'founder': {
            if (!data.persons[change.personId]) return null;
            const above = lineAncestors(index, change.personId);
            for (const id of above) { notCarriers.add(id); founders.delete(id); }
            // The name given by hand goes with the lineage to its new founder.
            const rod = index.rods.get(rodOf(index, change.personId)!);
            if (rod?.namedBy && above.includes(rod.namedBy)) {
                names.delete(rod.namedBy);
                names.set(change.personId, rod.name);
            }
            founders.delete(change.personId);
            notCarriers.delete(change.personId);
            break;
        }
        case 'split': {
            if (!data.persons[change.personId]) return null;
            founders.add(change.personId);
            notCarriers.delete(change.personId);
            break;
        }
        case 'revert': {
            const rod = index.rods.get(change.rodId);
            if (!rod) return null;
            founders.delete(rod.rootId);
            let up: PersonId | null = index.cutParent.get(rod.rootId) ?? null;
            const seen = new Set<PersonId>();
            while (up && notCarriers.has(up) && !seen.has(up)) {
                seen.add(up);
                notCarriers.delete(up);
                up = index.lineParent.get(up) ?? index.cutParent.get(up) ?? null;
            }
            break;
        }
        case 'name':
        case 'revertName': {
            const rod = index.rods.get(change.rodId);
            if (!rod) return null;
            const name = change.kind === 'name' ? cleanRodName(change.name) : rod.autoName;
            if (!name || name === rod.name) return null;
            // One name for the lineage: those of its other lines, asleep or not, go.
            for (const id of rod.memberIds) names.delete(id);
            if (name !== rod.autoName) names.set(rod.founderId, name);
            break;
        }
        case 'addForm': {
            const rod = index.rods.get(change.rodId);
            const form = change.form.trim();
            if (!rod || !form || !rod.autoName) return null;
            const before = JSON.stringify(data.surnameVariants ?? []);
            const variants = addSurnameGroup(data, [rod.autoName, form]);
            if (JSON.stringify(variants) === before) return null;
            return { surnameVariants: variants, fields: ['surnameVariants'] };
        }
        case 'removeForm': {
            const rod = change.rodId ? index.rods.get(change.rodId) : undefined;
            if (change.rodId && !rod) return null;
            const r = removeSurnameForm(data, change.form, rod?.autoName);
            if (!r) return null;
            return { surnameVariants: r.variants.length ? r.variants : undefined, rejection: r.rejection, fields: ['surnameVariants'] };
        }
    }
    const patch = withSets();
    return patch.fields.length ? patch : null;
}

/** The tree with a patch applied (a shallow copy; the tree itself is untouched). */
export function withLineagePatch(data: StromData, patch: LineagePatch): StromData {
    const next: StromData = { ...data };
    for (const f of patch.fields) {
        if (f === 'lineageOverrides') next.lineageOverrides = patch.lineageOverrides;
        else next.surnameVariants = patch.surnameVariants;
    }
    return next;
}

/**
 * What a change would do, before it is made (spec 1031 §2.2): the lineages
 * before and after, and the sentences of the preview. Pure: the same
 * computation on a copy with the changed fields.
 */
export function previewOverride(data: StromData, change: LineageChange, beforeIndex?: LineageIndex): LineagePreview {
    const bi = beforeIndex && beforeIndex.data === data ? beforeIndex : buildLineages(data);
    const bLabels = rodLabels(bi);
    const before = rods(bi).map(r => summaryOf(r, bLabels));
    const patch = applyLineageChange(bi, change);
    if (!patch) {
        // A spelling outside every group that members carry: the line is held
        // together by a parent–child link, not by the form (§2.2).
        const rod = change.kind === 'removeForm' && change.rodId ? bi.rods.get(change.rodId) : undefined;
        const carrier = rod && change.kind === 'removeForm' ? formCarrier(bi, rod, change.form) : null;
        const lines: PreviewLine[] = carrier ? [{ kind: 'linkedByRelation', personId: carrier }] : [{ kind: 'noChange' }];
        return { before, after: before, lines, patch: null };
    }
    const ai = buildLineages(withLineagePatch(data, patch));
    const aLabels = rodLabels(ai);
    const after = rods(ai).map(r => summaryOf(r, aLabels));
    const lines: PreviewLine[] = [];
    const real = (id: PersonId): boolean => !!data.persons[id] && !data.persons[id].isPlaceholder;
    const afterRodOf = (id: PersonId): Rod | null => { const r = rodOf(ai, id); return r ? ai.rods.get(r)! : null; };
    const beforeRodOf = (id: PersonId): Rod | null => { const r = rodOf(bi, id); return r ? bi.rods.get(r)! : null; };
    const label = (r: Rod): string => aLabels.get(r.id) ?? r.name;

    // The people of a before-lineage, grouped by where they end up.
    const scatter = (from: Rod, except: RodId | null): void => {
        const toSmall: PersonId[] = [];
        const own = new Map<RodId, PersonId[]>();
        for (const id of from.memberIds) {
            if (!real(id)) continue;
            const r = afterRodOf(id);
            if (r && r.id === except) continue;
            if (!r || r.small) toSmall.push(id);
            else own.set(r.id, [...(own.get(r.id) ?? []), id]);
        }
        for (const [rid, ids] of own) {
            const r = ai.rods.get(rid)!;
            if (ids.includes(r.founderId) && r.founderId !== (bi.rods.get(rid)?.founderId ?? null)) {
                lines.push({ kind: 'ownLine', personId: r.founderId, year: r.founderYear, label: label(r), members: r.realMemberCount, spouses: r.realSpouseCount });
            } else {
                lines.push({ kind: 'becomeRod', personIds: ids, label: label(r) });
            }
        }
        if (toSmall.length) lines.push({ kind: 'toSmall', personIds: toSmall });
    };

    switch (change.kind) {
        case 'name':
        case 'revertName': {
            const r = ai.rods.get(change.rodId);
            if (r) lines.push({ kind: 'named', label: label(r), auto: !r.namedBy }, { kind: 'surnamesStay' });
            break;
        }
        case 'founder': {
            const r = afterRodOf(change.personId);
            const was = beforeRodOf(change.personId);
            if (r) lines.push({ kind: 'startsWith', personId: change.personId, year: r.founderYear, members: r.realMemberCount, spouses: r.realSpouseCount });
            if (was) scatter(was, r?.id ?? null);
            lines.push({ kind: 'wholeTreeKeeps' });
            break;
        }
        case 'split': {
            const r = afterRodOf(change.personId);
            const was = beforeRodOf(change.personId);
            if (r) lines.push({ kind: 'newRod', personId: change.personId, year: r.founderYear, label: label(r), members: r.realMemberCount, spouses: r.realSpouseCount });
            const rest = was ? afterRodOf(was.founderId) : null;
            if (rest && rest.id !== r?.id) {
                lines.push({ kind: 'splitMoves', personId: change.personId, label: label(rest), members: rest.realMemberCount, spouses: rest.realSpouseCount });
            }
            break;
        }
        case 'revert': {
            const was = bi.rods.get(change.rodId);
            const r = was ? afterRodOf(was.founderId) : null;
            if (r) lines.push({ kind: 'restored', label: label(r), members: r.realMemberCount, spouses: r.realSpouseCount });
            lines.push({ kind: 'wholeTreeKeeps' });
            break;
        }
        case 'addForm': {
            const rod = bi.rods.get(change.rodId)!;
            const merged = afterRodOf(rod.founderId);
            const joined = merged
                ? rods(bi).filter(o => o.id !== rod.id && o.memberIds.some(m => afterRodOf(m)?.id === merged.id))
                : [];
            if (joined.length) {
                for (const o of joined) {
                    lines.push({ kind: 'merge', label: bLabels.get(rod.id)!, otherLabel: bLabels.get(o.id)!, members: rod.realMemberCount, otherMembers: o.realMemberCount });
                }
            } else {
                lines.push({ kind: 'staySeparate' });
            }
            lines.push({ kind: 'formWholeTree' });
            break;
        }
        case 'removeForm': {
            const rod = change.rodId ? bi.rods.get(change.rodId) : undefined;
            if (!rod) {
                lines.push({ kind: 'formWholeTree' });
                const g = (data.surnameVariants ?? []).find(gr => gr.some(n => n.normalize('NFC').trim().toLowerCase() === change.form.normalize('NFC').trim().toLowerCase()));
                if (g && g.length <= 2) lines.push({ kind: 'groupGone', forms: g });
                break;
            }
            const kept = afterRodOf(rod.founderId);
            const gone = rod.memberIds.filter(m => real(m) && afterRodOf(m)?.id !== kept?.id);
            const newRods = [...new Set(gone.map(m => afterRodOf(m)).filter((r): r is Rod => !!r))];
            for (const nr of newRods) {
                lines.push({
                    kind: 'splitByForm', label: bLabels.get(rod.id)!, before: rod.realMemberCount,
                    after: kept?.realMemberCount ?? 0, newLabel: label(nr), personId: nr.founderId,
                    year: nr.founderYear, members: nr.realMemberCount,
                });
            }
            if (!newRods.length) {
                const carrier = formCarrier(bi, rod, change.form);
                lines.push(carrier ? { kind: 'linkedByRelation', personId: carrier } : { kind: 'formWholeTree' });
            }
            const exact = (v: string): string => v.normalize('NFC').trim().toLowerCase();
            const group = (data.surnameVariants ?? []).find(g => g.some(n => exact(n) === exact(change.form)));
            if (group && group.length <= 2) lines.push({ kind: 'groupGone', forms: group });
            break;
        }
    }
    if (!lines.length) lines.push({ kind: 'noChange' });
    return { before, after, lines, patch };
}

// ---------------------------------------------------------------------------
// Selections for outputs (book, pages, later the web)

/**
 * What goes into an output (Q3) — one mechanism for the book and the pages.
 * `generations` limits the depth from the chosen person (1 = parents or
 * children only); missing = no limit.
 *
 * A house (spec 030 §8, P3 spec 028 Q4): `place` is the town, `house` the
 * house as the tree writes it (findHouse) — the people with a record at the
 * house across lineages (the children born there among them), with their
 * spouses and their families.
 */
export type SelectionSpec =
    | { kind: 'tree' }
    | { kind: 'rods'; rodIds: RodId[] }
    | { kind: 'ancestors'; personId: PersonId; generations?: number }
    | { kind: 'descendants'; personId: PersonId; generations?: number }
    | { kind: 'persons'; personIds: PersonId[] }
    | { kind: 'house'; place: string; house: string };

/** The people and families of one output. */
export interface Selection {
    /** The people the output is about, in reading order. */
    memberIds: PersonId[];
    /** People shown beside them by marriage only (married-in spouses). */
    spouseIds: PersonId[];
    /** Members first, then spouses. */
    personIds: PersonId[];
    /** The unions the output tells as families, in reading order. */
    familyIds: PartnershipId[];
}

/** The partners of the families who are not members, in family order. */
function spousesOfFamilies(data: StromData, members: ReadonlySet<PersonId>, familyIds: PartnershipId[]): PersonId[] {
    const out: PersonId[] = [];
    const seen = new Set<PersonId>();
    for (const uid of familyIds) {
        const u = data.partnerships[uid];
        for (const id of [u.person1Id, u.person2Id]) {
            if (!members.has(id) && data.persons[id] && !seen.has(id)) { seen.add(id); out.push(id); }
        }
    }
    return out;
}

function makeSelection(data: StromData, memberIds: PersonId[], familyIds: PartnershipId[], spouseIds?: PersonId[]): Selection {
    const spouses = spouseIds ?? spousesOfFamilies(data, new Set(memberIds), familyIds);
    return { memberIds, spouseIds: spouses, personIds: [...memberIds, ...spouses], familyIds };
}

/** Unions with a member partner, in the members' order, each member's in the order of the marriages (each union once). */
function unionsOfMembers(data: StromData, ordered: PersonId[]): PartnershipId[] {
    const out: PartnershipId[] = [];
    const seen = new Set<PartnershipId>();
    for (const id of ordered) {
        for (const uid of unionsInOrder(data, id)) {
            if (data.partnerships[uid] && !seen.has(uid)) { seen.add(uid); out.push(uid); }
        }
    }
    return out;
}

/**
 * A branch (Q1): the ancestor and all their descendants through sons and
 * daughters alike, in reading order (each child's line in birth order), with
 * the spouses who married in and every union of a member.
 */
export function branch(data: StromData, ancestorId: PersonId, generations?: number): Selection {
    if (!data.persons[ancestorId]) return makeSelection(data, [], []);
    const ordered: PersonId[] = [];
    const seen = new Set<PersonId>();
    const stack: [PersonId, number][] = [[ancestorId, 0]];
    while (stack.length) {
        const [id, d] = stack.pop()!;
        if (seen.has(id)) continue;
        seen.add(id);
        ordered.push(id);
        if (generations != null && d >= generations) continue;
        const p = data.persons[id];
        const kids = sortByBirth(data, p.childIds.filter(ch => {
            const c = data.persons[ch];
            return !!c && isDescentLink(c, id);
        }));
        for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i], d + 1]);
    }
    return makeSelection(data, ordered, unionsOfMembers(data, ordered));
}

/** The person and their ancestors, generation by generation, with the unions that produced them. */
function ancestors(data: StromData, personId: PersonId, generations?: number): Selection {
    if (!data.persons[personId]) return makeSelection(data, [], []);
    const ordered: PersonId[] = [personId];
    const seen = new Set<PersonId>([personId]);
    let frontier: PersonId[] = [personId];
    for (let d = 1; frontier.length && (generations == null || d <= generations); d++) {
        const next: PersonId[] = [];
        for (const id of frontier) {
            const p = data.persons[id];
            // Father before mother, as a pedigree reads.
            const parents = descentParents(data, p)
                .sort((a, b) => (a.gender === 'male' ? 0 : 1) - (b.gender === 'male' ? 0 : 1));
            for (const par of parents) {
                if (seen.has(par.id)) continue;
                seen.add(par.id);
                next.push(par.id);
            }
        }
        ordered.push(...next);
        frontier = next;
    }
    const members = new Set(ordered);
    // The unions that produced a member: both partners (or the only recorded
    // one) are the member's parents.
    const families: PartnershipId[] = [];
    const famSeen = new Set<PartnershipId>();
    for (const id of ordered) {
        const p = data.persons[id];
        const parents = new Set(descentParents(data, p).map(x => x.id));
        for (const par of parents) {
            for (const uid of data.persons[par].partnerships) {
                const u = data.partnerships[uid];
                if (!u || famSeen.has(uid) || !u.childIds.includes(id)) continue;
                if (!members.has(u.person1Id) && !members.has(u.person2Id)) continue;
                famSeen.add(uid);
                families.push(uid);
            }
        }
    }
    return makeSelection(data, ordered, families);
}

/** A known ancestor in a pedigree: Kekulé number `k` (1 = the starting person, 2k the father, 2k+1 the mother). */
export interface AncestorSlot { k: number; id: PersonId }

/** The deepest pedigree the pages count (Kekulé numbers stay exact far beyond it). */
export const ANCESTOR_SLOTS_MAX_GENERATIONS = 40;

/**
 * The known ancestors by generation and Kekulé number (1102 §4.3): [0] the
 * person, [1] the parents, [2] the grandparents…, each by its number; the
 * father and mother as fatherOf / motherOf choose them, placeholders unknown.
 * Up to `generations` generations above the person (none = until nobody is known).
 */
export function ancestorSlots(data: StromData, personId: PersonId, generations?: number): AncestorSlot[][] {
    const root = data.persons[personId];
    if (!root) return [];
    const out: AncestorSlot[][] = [[{ k: 1, id: personId }]];
    const limit = Math.min(generations ?? ANCESTOR_SLOTS_MAX_GENERATIONS, ANCESTOR_SLOTS_MAX_GENERATIONS);
    for (let g = 1; g <= limit; g++) {
        const next: AncestorSlot[] = [];
        for (const slot of out[g - 1]) {
            const child = data.persons[slot.id];
            if (!child) continue;
            const f = fatherOf(data, child);
            const m = motherOf(data, child);
            if (f && !f.isPlaceholder) next.push({ k: slot.k * 2, id: f.id });
            if (m && !m.isPlaceholder && m.id !== f?.id) next.push({ k: slot.k * 2 + 1, id: m.id });
        }
        if (!next.length && generations == null) break;
        out.push(next);
    }
    return out;
}

/** "26 of 30": the known ancestors' slots over `generations` generations and all possible (2 + 4 + … = 2^(n+1) − 2). */
export function ancestorCount(data: StromData, personId: PersonId, generations?: number): { known: number; total: number; generations: number } {
    const gens = ancestorSlots(data, personId, generations);
    const n = generations ?? Math.max(0, gens.length - 1);
    const known = gens.slice(1).reduce((sum, g) => sum + g.length, 0);
    return { known, total: Math.pow(2, n + 1) - 2, generations: n };
}

/** What one output shows: people and families for the chosen part of the tree. */
export function selection(source: StromData | LineageIndex, spec: SelectionSpec): Selection {
    const index = 'rodByPerson' in source ? source : null;
    const data = index ? index.data : source as StromData;
    switch (spec.kind) {
        case 'tree': {
            const all = sortByBirth(data, Object.keys(data.persons) as PersonId[]);
            const families = (Object.keys(data.partnerships) as PartnershipId[]).sort();
            return makeSelection(data, all, families, []);
        }
        case 'rods': {
            const idx = index ?? buildLineages(data);
            const memberIds: PersonId[] = [];
            const familyIds: PartnershipId[] = [];
            const spouseIds: PersonId[] = [];
            const seenM = new Set<PersonId>();
            const seenF = new Set<PartnershipId>();
            for (const rodId of spec.rodIds) {
                const rod = idx.rods.get(rodId);
                if (!rod) continue;
                for (const m of rod.memberIds) if (!seenM.has(m)) { seenM.add(m); memberIds.push(m); }
                for (const f of rod.familyIds) if (!seenF.has(f)) { seenF.add(f); familyIds.push(f); }
            }
            // A spouse of one chosen lineage may be a member of another one.
            const seenS = new Set<PersonId>();
            for (const rodId of spec.rodIds) {
                for (const s of idx.rods.get(rodId)?.spouses ?? []) {
                    if (!seenM.has(s.personId) && !seenS.has(s.personId)) { seenS.add(s.personId); spouseIds.push(s.personId); }
                }
            }
            return makeSelection(data, memberIds, familyIds, spouseIds);
        }
        case 'ancestors':
            return ancestors(data, spec.personId, spec.generations);
        case 'descendants':
            return branch(data, spec.personId, spec.generations);
        case 'persons': {
            // Chosen people (1102 §4.2): only them, by birth; a family only when both partners are chosen.
            const chosen = new Set(spec.personIds.filter(id => !!data.persons[id]));
            const memberIds = sortByBirth(data, [...chosen]);
            const familyIds = unionsOfMembers(data, memberIds).filter(uid => {
                const u = data.partnerships[uid];
                return chosen.has(u.person1Id) && chosen.has(u.person2Id);
            });
            return makeSelection(data, memberIds, familyIds, []);
        }
        case 'house': {
            // The house's family across generations (spec 030 §8): everyone with a record there (born,
            // married, died, lived there), by birth; the spouses who married in beside them; their families.
            // A protected copy writes a living person's name in the address its way (B078); the choice is by the tree's own.
            const house = findHouse(data, shownPlace(data, spec.place), shownPlace(data, spec.house));
            if (!house) return makeSelection(data, [], [], []);
            const memberIds = sortByBirth(data, house.personIds.filter(id => data.persons[id] && !data.persons[id].isPlaceholder));
            return makeSelection(data, memberIds, unionsOfMembers(data, memberIds));
        }
        default: {
            const never: never = spec;
            return never;
        }
    }
}

// ---------------------------------------------------------------------------
// A person's family by axes (spec 136 §4, spec 113 P1)

/**
 * The axes of "Family of a person": `up` generations of ancestors through
 * both parents or the father's / mother's side only (at every step), `down`
 * generations of descendants of the person, sideways the direct line only,
 * the siblings of the person and of every ancestor in range, or the cousins
 * (`cousins` = the degree, 1 = first cousins; 'all' = every blood descendant
 * of every ancestor in range), and the spouses: none, the partners of
 * everyone included, or also the parents and siblings of those partners.
 */
export interface FamilySpec {
    personId: PersonId;
    up: number | 'all';
    via: 'both' | 'father' | 'mother';
    down: number | 'all';
    width: 'line' | 'siblings' | 'cousins';
    cousins?: number | 'all';
    spouses: 'none' | 'spouses' | 'families';
    /**
     * Exceptions by sibling (of the person or of an ancestor in range, with
     * width 'siblings' or 'cousins'): true takes the sibling's descendants
     * along whatever the cousin degree, false keeps the sibling alone (their
     * descendants only when another line reaches them). Missing = as the
     * degree says. The tree gift's "branches" (spec 093 §3).
     */
    siblingFamilies?: ReadonlyMap<PersonId, boolean>;
    /**
     * A circle of kinship (spec 164 O1): when set, the other axes are not
     * used and the people are ringSet's (the axes stay for an older app).
     */
    ring?: FamilyRing;
}

/** A circle of kinship (spec 164 §1): 1 the closest family … 4, 'all' every blood relative. */
export type FamilyRing = 1 | 2 | 3 | 4 | 'all';

/** The circles in order, smallest first. */
export const FAMILY_RINGS: readonly FamilyRing[] = [1, 2, 3, 4, 'all'];

/** The axes of "Family of a person" without the person, the circle and the gift's branches: own axes (spec 164 §5). */
export type FamilyAxes = Omit<FamilySpec, 'personId' | 'ring' | 'siblingFamilies'>;

/** The quick choices of "Family of a person" (spec 136 §4); a choice is on exactly when the axes match. */
export type FamilyPreset = 'closest' | 'ancestors' | 'descendants' | 'blood' | 'wholeFamily' | 'paternal' | 'maternal';

export const FAMILY_PRESETS: Readonly<Record<FamilyPreset, Omit<FamilySpec, 'personId'>>> = {
    closest: { up: 1, via: 'both', down: 1, width: 'siblings', spouses: 'spouses' },
    ancestors: { up: 'all', via: 'both', down: 0, width: 'line', spouses: 'none' },
    descendants: { up: 0, via: 'both', down: 'all', width: 'line', spouses: 'none' },
    blood: { up: 'all', via: 'both', down: 'all', width: 'cousins', cousins: 'all', spouses: 'none' },
    wholeFamily: { up: 'all', via: 'both', down: 'all', width: 'cousins', cousins: 'all', spouses: 'families' },
    paternal: { up: 'all', via: 'father', down: 0, width: 'line', spouses: 'none' },
    maternal: { up: 'all', via: 'mother', down: 0, width: 'line', spouses: 'none' },
};

/** The quick choice the axes match exactly, or null (a cousin degree counts only with width 'cousins'). */
export function familyPresetOf(spec: Omit<FamilySpec, 'personId'>): FamilyPreset | null {
    for (const [name, p] of Object.entries(FAMILY_PRESETS) as [FamilyPreset, Omit<FamilySpec, 'personId'>][]) {
        if (p.up === spec.up && p.via === spec.via && p.down === spec.down && p.width === spec.width && p.spouses === spec.spouses
            && (p.width !== 'cousins' || (p.cousins ?? 'all') === (spec.cousins ?? 'all'))) return name;
    }
    return null;
}

/**
 * The parent of `child` in the role of father or mother: by sex as fatherOf /
 * motherOf choose, but with two parents of the same sex by the order of the
 * parents (the first is the "father's side", the second the "mother's";
 * spec 113, decision on same-sex parents).
 */
function parentInRole(data: StromData, child: Person, role: 'father' | 'mother'): Person | null {
    const parents = descentParents(data, child);
    if (parents.length === 2 && parents[0].gender === parents[1].gender && parents[0].gender !== 'unknown') {
        return role === 'father' ? parents[0] : parents[1];
    }
    return role === 'father' ? fatherOf(data, child) : motherOf(data, child);
}

/** The children of `id` that carry descent from them. */
function descentChildren(data: StromData, id: PersonId): PersonId[] {
    const p = data.persons[id];
    if (!p) return [];
    return p.childIds.filter(ch => {
        const c = data.persons[ch];
        return !!c && isDescentLink(c, id);
    });
}

/**
 * `id` and their descendants down to `depth` generations (null = all), into
 * `out`. A descendant `stop` marks false is taken but not walked below.
 */
function addDescendants(data: StromData, id: PersonId, depth: number | null, out: Set<PersonId>, stop?: ReadonlyMap<PersonId, boolean>): void {
    let frontier = [id];
    const seen = new Set<PersonId>([id]);
    out.add(id);
    for (let d = 1; frontier.length && (depth == null || d <= depth); d++) {
        const next: PersonId[] = [];
        for (const pid of frontier) {
            for (const ch of descentChildren(data, pid)) {
                if (seen.has(ch)) continue;
                seen.add(ch);
                out.add(ch);
                if (stop?.get(ch) !== false) next.push(ch);
            }
        }
        frontier = next;
    }
}

/** The parents of a person that carry descent (not step or foster), existing in the data. */
export function descentParentIds(data: StromData, id: PersonId): PersonId[] {
    const p = data.persons[id];
    return p ? descentParents(data, p).map(x => x.id) : [];
}

/**
 * A person's ancestors by generation (index 0 = parents) up to `up`
 * generations, through both parents or the father's / mother's side only (at
 * every step); each ancestor once, at the nearest generation. Placeholders
 * are included (familySet walks through them).
 */
export function ancestorGenerations(source: StromData | LineageIndex, personId: PersonId, via: FamilySpec['via'] = 'both', up: number | 'all' = 'all'): PersonId[][] {
    const data = 'rodByPerson' in source ? source.data : source;
    const start = data.persons[personId];
    if (!start) return [];
    const out: PersonId[][] = [];
    const upLimit = up === 'all' ? Infinity : Math.max(0, up);
    const seenUp = new Set<PersonId>([personId]);
    let frontier: Person[] = [start];
    for (let g = 1; frontier.length && g <= upLimit; g++) {
        const next: Person[] = [];
        for (const child of frontier) {
            const parents = via === 'both'
                ? descentParents(data, child)
                : [parentInRole(data, child, via)].filter((x): x is Person => !!x);
            for (const par of parents) {
                if (seenUp.has(par.id)) continue;
                seenUp.add(par.id);
                next.push(par);
            }
        }
        if (next.length) out.push(next.map(p => p.id));
        frontier = next;
    }
    return out;
}

/** The siblings of a person through the parents that carry descent (half-siblings included). */
export function descentSiblingsOf(data: StromData, id: PersonId): PersonId[] {
    return descentSiblings(data, id);
}

/** The siblings of `id` through the parents that carry descent. */
function descentSiblings(data: StromData, id: PersonId): PersonId[] {
    const p = data.persons[id];
    if (!p) return [];
    const out = new Set<PersonId>();
    for (const par of descentParents(data, p)) {
        for (const ch of descentChildren(data, par.id)) if (ch !== id) out.add(ch);
    }
    return [...out];
}

/**
 * The people of "Family of a person" (spec 136 §4): the person, their
 * ancestors and descendants by the axes, sideways and with spouses as
 * FamilySpec says. Placeholders are walked through but never in the result;
 * a person not in the tree gives an empty set. With the axes of the
 * ancestors / descendants quick choices it equals selection('ancestors' /
 * 'descendants').memberIds without placeholders.
 */
export function familySet(source: StromData | LineageIndex, spec: FamilySpec): Set<PersonId> {
    if (spec.ring !== undefined && isFamilyRing(spec.ring)) return ringSet(source, spec.personId, spec.ring);
    const data = 'rodByPerson' in source ? source.data : source;
    const start = data.persons[spec.personId];
    if (!start) return new Set();
    const all = new Set<PersonId>([spec.personId]);
    // Ancestors in range by generation (1 = parents).
    const ancestorsByGen = ancestorGenerations(data, spec.personId, spec.via, spec.up);
    for (const gen of ancestorsByGen) for (const id of gen) all.add(id);
    // Down from the person.
    const downLimit = spec.down === 'all' ? null : Math.max(0, spec.down);
    if (downLimit !== 0) addDescendants(data, spec.personId, downLimit, all);
    // Sideways.
    if (spec.width !== 'line') {
        const line = [spec.personId, ...ancestorsByGen.flat()];
        const exceptions = spec.siblingFamilies?.size ? spec.siblingFamilies : undefined;
        const withFamily: PersonId[] = [];
        for (const id of line) {
            for (const sib of descentSiblings(data, id)) {
                all.add(sib);
                if (exceptions?.get(sib) === true) withFamily.push(sib);
            }
        }
        if (spec.width === 'cousins') {
            const degree = spec.cousins ?? 'all';
            const top = degree === 'all' ? ancestorsByGen.length : Math.min(ancestorsByGen.length, degree + 1);
            for (let g = 0; g < top; g++) for (const id of ancestorsByGen[g]) addDescendants(data, id, null, all, exceptions);
        }
        for (const sib of withFamily) addDescendants(data, sib, null, all, exceptions);
    }
    // Spouses.
    if (spec.spouses !== 'none') {
        const blood = [...all];
        const partners = new Set<PersonId>();
        for (const id of blood) for (const pid of partnersOf(data, id)) if (data.persons[pid] && !all.has(pid)) partners.add(pid);
        for (const pid of partners) {
            all.add(pid);
            if (spec.spouses !== 'families') continue;
            const p = data.persons[pid];
            for (const par of descentParents(data, p)) all.add(par.id);
            for (const sib of descentSiblings(data, pid)) all.add(sib);
        }
    }
    for (const id of all) if (data.persons[id]?.isPlaceholder || !data.persons[id]) all.delete(id);
    return all;
}

// ---------------------------------------------------------------------------
// Circles of kinship (spec 164 §1, O2)

/** Whether a value is a circle of kinship. */
export function isFamilyRing(v: unknown): v is FamilyRing {
    return v === 1 || v === 2 || v === 3 || v === 4 || v === 'all';
}

/**
 * A relative's place towards the person: `a` generations up to the nearest
 * common ancestor, `b` generations down from it, and the circle. A partner of
 * the person is a: 0, b: 0, circle 1.
 */
export interface KinRing { ring: number; a: number; b: number }

/**
 * The circle of a blood relative `a` generations below the person's ancestor
 * and `b` generations under it (spec 164 table): the direct line counts its
 * generations (parents 1, grandparents 2 …; children 1, grandchildren 2 …),
 * a side line one less than the steps between them (siblings 1, uncles and
 * nephews 2, cousins, great-uncles and great-nephews 3, parents' cousins,
 * cousins' children 4). So circle 3 holds the great-nephews (1, 3) and circle
 * 4 the great-great-uncles (4, 1), as O2 lists them.
 */
export function kinRingOf(a: number, b: number): number {
    return a > 0 && b > 0 ? a + b - 1 : a + b;
}

const kinRingsCache = new WeakMap<LineageIndex, Map<PersonId, ReadonlyMap<PersonId, KinRing>>>();

/**
 * Every blood relative of a person with their circle (the smallest when two
 * lines lead to them, a marriage of relatives), and the person's partners
 * (circle 1). One pass: the ancestors by generation (through the parents
 * that carry descent, placeholders too as links) and the descendants of each;
 * a person reached again no closer is not walked again. Placeholders and the
 * person never in the result. Cached per lineage index.
 */
export function kinRings(source: StromData | LineageIndex, personId: PersonId): ReadonlyMap<PersonId, KinRing> {
    const index = 'rodByPerson' in source ? source : null;
    if (index) {
        const hit = kinRingsCache.get(index)?.get(personId);
        if (hit) return hit;
    }
    const data = index ? index.data : source as StromData;
    const out = new Map<PersonId, KinRing>();
    if (data.persons[personId]) {
        const best = new Map<PersonId, KinRing>();
        const put = (id: PersonId, k: KinRing): void => {
            const had = best.get(id);
            if (!had || k.ring < had.ring || (k.ring === had.ring && k.a < had.a)) best.set(id, k);
        };
        // The circle of the descendants below a person reached as (a, b) grows by one per
        // generation from `a + b - [a > 0]`: a later visit no smaller is not walked.
        const walked = new Map<PersonId, number>();
        const ancestors = ancestorGenerations(data, personId, 'both', 'all');
        const tops: PersonId[][] = [[personId], ...ancestors];
        for (let a = 0; a < tops.length; a++) {
            for (const top of tops[a]) {
                let frontier: PersonId[] = [top];
                for (let b = 0; frontier.length; b++) {
                    const next: PersonId[] = [];
                    const reach = a + b - (a > 0 ? 1 : 0);
                    for (const id of frontier) {
                        if (id !== personId) put(id, { ring: kinRingOf(a, b), a, b });
                        const had = walked.get(id);
                        if (had !== undefined && had <= reach) continue;
                        walked.set(id, reach);
                        for (const ch of descentChildren(data, id)) next.push(ch);
                    }
                    frontier = next;
                }
            }
        }
        for (const pid of partnersOf(data, personId)) if (pid !== personId && data.persons[pid]) put(pid, { ring: 1, a: 0, b: 0 });
        for (const [id, k] of best) if (id !== personId && !data.persons[id]?.isPlaceholder) out.set(id, k);
    }
    if (index) {
        let byPerson = kinRingsCache.get(index);
        if (!byPerson) { byPerson = new Map(); kinRingsCache.set(index, byPerson); }
        byPerson.set(personId, out);
    }
    return out;
}

/**
 * The people of a circle: the person and every relative of kinRings in that
 * circle or a smaller one ('all' = all of them; partners only the person's).
 * A person not in the tree (or a placeholder) gives an empty set.
 */
export function ringSet(source: StromData | LineageIndex, personId: PersonId, ring: FamilyRing): Set<PersonId> {
    const data = 'rodByPerson' in source ? source.data : source;
    const p = data.persons[personId];
    if (!p || p.isPlaceholder) return new Set();
    const out = new Set<PersonId>([personId]);
    const max = ring === 'all' ? Infinity : ring;
    for (const [id, k] of kinRings(source, personId)) if (k.ring <= max) out.add(id);
    return out;
}

/** The groups of the Family section (spec 164 §2), circle by circle; `blood` past circle 4, `inLaws` outside the circles (own axes). */
export type RingGroupKey =
    | 'parents' | 'siblings' | 'partners' | 'children'
    | 'grandparents' | 'uncles' | 'nephews' | 'grandchildren'
    | 'ggp' | 'greatUncles' | 'cousins' | 'greatNephews' | 'ggc'
    | 'gggp' | 'greatGreatUncles' | 'parentsCousins' | 'cousinsKids' | 'siblingsGgc' | 'gggc'
    | 'blood' | 'inLaws';

/** The group of each (a, b) within circles 1 – 4, in the order of the section. */
const RING_GROUPS: readonly (readonly [RingGroupKey, number, number])[] = [
    ['parents', 1, 0], ['siblings', 1, 1], ['partners', 0, 0], ['children', 0, 1],
    ['grandparents', 2, 0], ['uncles', 2, 1], ['nephews', 1, 2], ['grandchildren', 0, 2],
    ['ggp', 3, 0], ['greatUncles', 3, 1], ['cousins', 2, 2], ['greatNephews', 1, 3], ['ggc', 0, 3],
    ['gggp', 4, 0], ['greatGreatUncles', 4, 1], ['parentsCousins', 3, 2], ['cousinsKids', 2, 3], ['siblingsGgc', 1, 4], ['gggc', 0, 4],
];
const GROUP_ORDER = new Map<RingGroupKey, number>(RING_GROUPS.map(([k], i) => [k, i]));

/** A relative's group by (a, b). */
export function ringGroupKey(k: KinRing): RingGroupKey {
    const hit = RING_GROUPS.find(([, a, b]) => a === k.a && b === k.b);
    return hit && k.ring <= 4 ? hit[0] : 'blood';
}

/** One circle of the Family section: its groups in order, each with its people. */
export interface RingGroups {
    /** 1 … 4; 5 = past circle 4 (the rest of the blood relatives); 6 = outside the circles (`inLaws`). */
    ring: number;
    groups: { key: RingGroupKey; ids: PersonId[] }[];
}

/**
 * Any set of a person's family by circle and group (spec 164 §2): the people
 * of `ids` but the person, circle 1 first; the people outside kinRings (the
 * partners of relatives by own axes) last as `inLaws`. Within a group by
 * birth; `blood` by circle, then `a`, then birth. Empty circles left out.
 */
export function groupByRing(source: StromData | LineageIndex, personId: PersonId, ids: Iterable<PersonId>): RingGroups[] {
    const data = 'rodByPerson' in source ? source.data : source;
    const rings = kinRings(source, personId);
    const byKey = new Map<RingGroupKey, PersonId[]>();
    for (const id of ids) {
        if (id === personId || !data.persons[id] || data.persons[id].isPlaceholder) continue;
        const k = rings.get(id);
        const key: RingGroupKey = k ? ringGroupKey(k) : 'inLaws';
        let list = byKey.get(key);
        if (!list) { list = []; byKey.set(key, list); }
        list.push(id);
    }
    const out: RingGroups[] = [];
    const circle = (n: number): RingGroups => {
        let r = out.find(x => x.ring === n);
        if (!r) { r = { ring: n, groups: [] }; out.push(r); }
        return r;
    };
    for (const [key, , ] of RING_GROUPS) {
        const list = byKey.get(key);
        if (!list?.length) continue;
        // The partners in the order of the marriages (spec 152), the others by birth.
        const sorted = key === 'partners' ? partnersInMarriageOrder(data, personId, sortByBirth(data, list)) : sortByBirth(data, list);
        // The (a, b) of a group sets its circle; a person in it has exactly that circle.
        circle(rings.get(sorted[0])!.ring).groups.push({ key, ids: sorted });
    }
    const blood = byKey.get('blood');
    if (blood?.length) {
        const order = sortByBirth(data, blood);
        const pos = new Map(order.map((id, i) => [id, i]));
        order.sort((x, y) => rings.get(x)!.ring - rings.get(y)!.ring || rings.get(x)!.a - rings.get(y)!.a || pos.get(x)! - pos.get(y)!);
        circle(5).groups.push({ key: 'blood', ids: order });
    }
    const inLaws = byKey.get('inLaws');
    if (inLaws?.length) circle(6).groups.push({ key: 'inLaws', ids: sortByBirth(data, inLaws) });
    out.sort((x, y) => x.ring - y.ring);
    for (const r of out) r.groups.sort((x, y) => (GROUP_ORDER.get(x.key) ?? 99) - (GROUP_ORDER.get(y.key) ?? 99));
    return out;
}

/** The Family section's groups of a circle (spec 164 §2): ringSet grouped by groupByRing. */
export function ringGroups(source: StromData | LineageIndex, personId: PersonId, ring: FamilyRing): RingGroups[] {
    return groupByRing(source, personId, ringSet(source, personId, ring));
}

/** The circle a family's axes stand for exactly (only a set `ring`; own axes never say one). */
export function ringOf(spec: { ring?: FamilyRing | unknown }): FamilyRing | null {
    return isFamilyRing(spec.ring) ? spec.ring : null;
}

/**
 * One step − / + of the circle (spec 164 §1, K2.3). From a circle: the next
 * one (null past 1 or 'all'). From own axes: − the largest circle whose people
 * are all in the axes' set (none: 1), + the smallest circle that holds the
 * whole set (none: 'all'): a step never drops people the axes added, nor adds
 * others than a circle would.
 */
export function stepRing(source: StromData | LineageIndex, personId: PersonId, from: FamilyRing | FamilyAxes, dir: 1 | -1): FamilyRing | null {
    if (isFamilyRing(from)) {
        const i = FAMILY_RINGS.indexOf(from) + dir;
        return i >= 0 && i < FAMILY_RINGS.length ? FAMILY_RINGS[i] : null;
    }
    const own = familySet(source, { personId, ...from });
    const holds = (big: ReadonlySet<PersonId>, small: ReadonlySet<PersonId>): boolean => {
        if (small.size > big.size) return false;
        for (const id of small) if (!big.has(id)) return false;
        return true;
    };
    if (dir < 0) {
        for (let i = FAMILY_RINGS.length - 1; i >= 0; i--) if (holds(own, ringSet(source, personId, FAMILY_RINGS[i]))) return FAMILY_RINGS[i];
        return 1;
    }
    for (const r of FAMILY_RINGS) if (holds(ringSet(source, personId, r), own)) return r;
    return 'all';
}

/**
 * Axes near a circle, stored beside `ring` in a list's condition (spec 164
 * §7): an app that does not know `ring` uses them and shows a close list.
 */
export function ringApproxAxes(ring: FamilyRing): FamilyAxes {
    switch (ring) {
        case 1: return { ...FAMILY_PRESETS.closest };
        case 2: return { up: 2, via: 'both', down: 2, width: 'siblings', spouses: 'spouses' };
        case 3: return { up: 3, via: 'both', down: 3, width: 'cousins', cousins: 1, spouses: 'none' };
        case 4: return { up: 4, via: 'both', down: 4, width: 'cousins', cousins: 2, spouses: 'none' };
        case 'all': return { ...FAMILY_PRESETS.blood };
    }
}
