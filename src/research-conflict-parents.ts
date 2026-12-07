/**
 * What a conflict decided by side says in words (spec 174 U4, DEV §1–§2):
 * a side of a child's parents (FAMC) as "A + B" — a parent the side does not
 * name an unknown mother or father, a protected file's living person by the
 * file's own label —, where the child moves by a choice, and which side a
 * choice of a person removed on one side (PERSON) is. Pure functions: the
 * tree's data in, words out.
 */

import { strings } from './strings.js';
import { shownName } from './person-name.js';
import { Person, ResearchConflict, ResearchConflictValue, StromData } from './types.js';
import type { ResearchConflictTake } from './research-link.js';

/** Who is shown as a living person of a protected file (spec 151): their label in place of the name. */
export interface ConflictShield {
    /** The ids of the living (livingPersonIds). */
    living: ReadonlySet<string>;
    /** The open file protects them (protectsLiving of its privacy). */
    protectedFile: boolean;
}

/** A side of a child's parents in words. */
export interface ConflictParentsText {
    /** "A + B" (an unknown parent named so). */
    text: string;
    /** Each parent's words, in the order shown (father first). */
    names: string[];
    /** The side names a pair the research has no family of yet (no _STROM_FAM). */
    newPair: boolean;
    /** The parents were not found in the tree here: `text` is the side's value as the research wrote it. */
    fallback: boolean;
}

const byRefn = new WeakMap<StromData, Map<string, Person>>();

/** The tree's person with this research number ("P0012"), or null. */
function personOf(data: StromData, refn: string): Person | null {
    let m = byRefn.get(data);
    if (!m) {
        m = new Map();
        for (const p of Object.values(data.persons)) if (p.refn) m.set(p.refn.trim(), p);
        byRefn.set(data, m);
    }
    return m.get(refn) ?? null;
}

function nameOf(p: Person, shield?: ConflictShield | null): string {
    if (shield?.protectedFile && shield.living.has(p.id)) return strings.privacy.livingPerson;
    return shownName(p);
}

/**
 * A side of a child's parents in words: the parents the research names, found here by their numbers — one missing
 * is the unknown mother or father (by the other's sex; none named: both). Not found here (or no parents told):
 * the side's value as written, `fallback`.
 */
export function conflictParentsText(value: ResearchConflictValue, data: StromData, shield?: ConflictShield | null): ConflictParentsText {
    const said = value.parents;
    const asWritten = (): ConflictParentsText => ({ text: value.value, names: value.value ? [value.value] : [], newPair: !!said && !said.family, fallback: true });
    if (!said) return asWritten();
    const persons = said.persons.map(id => personOf(data, id));
    if (persons.some(p => !p)) return asWritten();
    const found = persons as Person[];
    const k = strings.conflict;
    // Father first, then mother; a parent of another sex keeps the research's order.
    const father = found.find(p => p.gender === 'male');
    const mother = found.find(p => p.gender === 'female' && p !== father);
    const ordered = found.length === 2 && father && mother ? [father, mother] : found;
    const names = ordered.slice(0, 2).map(p => nameOf(p, shield));
    if (ordered.length === 1) {
        const only = ordered[0]!;
        if (only.gender === 'female') names.unshift(k.parentUnknownFather);
        else names.push(k.parentUnknownMother);
    } else if (ordered.length === 0) {
        names.push(k.parentUnknownFather, k.parentUnknownMother);
    }
    return { text: k.parentsPair(names), names, newPair: !said.family, fallback: false };
}

/** Where a child moves by a choice: the label of where it happens, the child, the parents from and to. */
export interface ConflictMoveText {
    /** take user: in the research (it writes the app's parents); take research: in the app (it loads the research's). */
    where: 'research' | 'app';
    label: string;
    child: string;
    from: string;
    to: string;
    /** "{child}: {from} → {to}". */
    text: string;
}

/**
 * Where the child of a conflict of its parents moves by `take`: keeping the app's parents moves it in the research
 * (from the research's parents to the app's), taking the research's moves it here (from the app's to the
 * research's). Null: not a conflict of parents with both sides, or its child not in the tree here.
 */
export function conflictMoveText(c: ResearchConflict, take: ResearchConflictTake, data: StromData, shield?: ConflictShield | null): ConflictMoveText | null {
    if (c.fact.trim().toUpperCase() !== 'FAMC' || !c.child) return null;
    const user = c.values.find(v => v.side === 'user');
    const research = c.values.find(v => v.side === 'research');
    const child = personOf(data, c.child);
    if (!user || !research || !child) return null;
    const app = conflictParentsText(user, data, shield).text;
    const theirs = conflictParentsText(research, data, shield).text;
    const where = take === 'user' ? 'research' as const : 'app' as const;
    const from = take === 'user' ? theirs : app;
    const to = take === 'user' ? app : theirs;
    const name = nameOf(child, shield);
    const k = strings.conflict;
    return { where, label: where === 'research' ? k.moveInResearch : k.moveInApp, child: name, from, to, text: k.moveLine(name, from, to) };
}

/** What a side does to a person removed on one side: as a word, or as the side's value (`effect`). */
type SideEffect = 'keep' | 'remove' | Pick<ResearchConflictValue, 'effect'> | null | undefined;

const effectOf = (s: SideEffect): 'keep' | 'remove' | undefined =>
    s === 'keep' || s === 'remove' ? s : s && typeof s === 'object' ? s.effect : undefined;

/**
 * The side that does `effect` to a person removed on one side (PERSON): keep them in the tree, or remove them —
 * as the research told it (_STROM_EFFECT of the sides, or `/status.waiting`'s `sides`), never assumed. Null:
 * not told, or both sides the same.
 */
export function personConflictTake(effect: 'keep' | 'remove',
    sides: { user?: SideEffect; research?: SideEffect } | null | undefined): ResearchConflictTake | null {
    const user = effectOf(sides?.user);
    const research = effectOf(sides?.research);
    if (!user || !research || user === research) return null;
    return user === effect ? 'user' : 'research';
}

/** The sides of a PERSON conflict by their values (for personConflictTake). */
export function personConflictSides(c: ResearchConflict): { user?: ResearchConflictValue; research?: ResearchConflictValue } {
    return { user: c.values.find(v => v.side === 'user'), research: c.values.find(v => v.side === 'research') };
}
