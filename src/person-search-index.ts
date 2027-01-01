/**
 * What the person search reads of each person, folded once per state of the
 * tree instead of at every character typed: the names in every form, the
 * birth year, the details the toolbar's search reads (detailTexts) and the
 * person's place in the alphabet. The results and their order are those of
 * `filterAndSort` (src/person-picker.ts) and `filterPersons`
 * (src/search-filter.ts); only the folding is not repeated.
 *
 * Everything long runs in steps (src/steps.ts): the index is built and a
 * search runs between the characters typed, and the next character ends it.
 */

import { Person, PersonId, StromData } from './types.js';
import { DataManager } from './data.js';
import { getCurrentLanguage } from './strings.js';
import { alternateNames, normalizeSearchText } from './name-search.js';
import { detailTexts } from './search-filter.js';
import { surnameRulesInParts } from './surnames.js';

/** What the search reads of one person. */
export interface PersonSearchRow {
    person: Person;
    first: string;
    last: string;
    /** The other names: surname forms, the surname after marriage, the name variants. */
    alternates: string[];
    /** Every name in one text (searchableNameText). */
    text: string;
    /** The birth year as the search reads it. */
    year: string;
    /** The details outside the names, one per line (a folded text has no line break). */
    details: string;
    /** What the alphabet compares. */
    sortKey: string;
}

/** Work between two looks at the clock. */
const STEP = 64;
/** Names sorted in one go before the parts are merged. */
const SORT_RUN = 512;

/** One person as the search reads them. */
export function personSearchRow(person: Person, data: StromData | null): PersonSearchRow {
    const first = normalizeSearchText(person.firstName);
    const last = normalizeSearchText(person.lastName);
    const alternates = alternateNames(person, data);
    return {
        person, first, last, alternates,
        text: [first, last, ...alternates].filter(Boolean).join(' '),
        year: person.birthDate?.split('-')[0] || '',
        details: detailTexts(person, data).map(normalizeSearchText).filter(Boolean).join('\n'),
        sortKey: `${person.lastName} ${person.firstName}`.toLowerCase(),
    };
}

/**
 * The match score of a person (higher = better, 0 = not found): the given
 * name's start, the surname's start, the whole name's start, inside the
 * names, the other forms of the surname, the birth year, and last a detail
 * (a cause of death, a house — the toolbar's search only).
 */
export function personRowScore(row: PersonSearchRow, query: string, details = false): number {
    if (row.first.startsWith(query)) return 100;
    if (row.last.startsWith(query)) return 90;
    if (`${row.first} ${row.last}`.startsWith(query)) return 85;
    const inFirst = row.first.indexOf(query);
    if (inFirst >= 0) return 70 - inFirst;
    const inLast = row.last.indexOf(query);
    if (inLast >= 0) return 60 - inLast;
    // Someone searching "Fisek" must find "Fíšková", "Fischek" the alias.
    let inside = false;
    for (const n of row.alternates) {
        const at = n.indexOf(query);
        if (at === 0) return 55;
        if (at > 0) inside = true;
    }
    if (inside) return 45;
    // Several words spread over the given name and another surname.
    if (query.includes(' ') && rowNamesMatch(row, query)) return 40;
    if (row.year.includes(query)) return 30;
    if (details && rowDetailMatches(row, query)) return 20;
    return 0;
}

/** nameMatchesQuery over the folded names (`query` folded). */
export function rowNamesMatch(row: PersonSearchRow, query: string): boolean {
    return query.split(' ').every(w => row.text.includes(w));
}

/** Whether detailMatch finds the person by `query` (folded). */
export function rowDetailMatches(row: PersonSearchRow, query: string): boolean {
    return query.length >= 3 && row.details.includes(query);
}

/** The same order as `localeCompare` of the page's language. */
const collator = new Intl.Collator();

/** The place of each text in the alphabet, equal texts sharing one: a sort in parts, each part short. */
function* alphabetSteps(texts: Iterable<string>): Generator<void, Map<string, number>, void> {
    let runs: string[][] = [];
    const all = [...new Set(texts)];
    for (let i = 0; i < all.length; i += SORT_RUN) {
        runs.push(all.slice(i, i + SORT_RUN).sort(collator.compare));
        yield;
    }
    while (runs.length > 1) {
        const next: string[][] = [];
        for (let r = 0; r < runs.length; r += 2) {
            const a = runs[r];
            const b = runs[r + 1];
            if (!b) { next.push(a); continue; }
            const out: string[] = [];
            let i = 0, j = 0;
            while (i < a.length || j < b.length) {
                out.push(j >= b.length || (i < a.length && collator.compare(a[i], b[j]) <= 0) ? a[i++] : b[j++]);
                if (out.length % SORT_RUN === 0) yield;
            }
            next.push(out);
        }
        runs = next;
    }
    const rank = new Map<string, number>();
    const sorted = runs[0] ?? [];
    let n = 0;
    for (let i = 0; i < sorted.length; i++) {
        if (i && collator.compare(sorted[i - 1], sorted[i]) !== 0) n++;
        rank.set(sorted[i], n);
        if (i % 2048 === 2047) yield;
    }
    return rank;
}

/** The people of one state of a tree as the search reads them, folded in steps. */
export class PersonSearchIndex {
    private readonly rows = new Map<PersonId, PersonSearchRow>();
    private ranks: Map<string, number> | null = null;
    private building: Generator<void, void, void> | null;
    private rowsDone = false;
    /** The tree's surname rules, worked out once for the whole reading. */
    private readonly pass: <T>(fn: () => T) => T;

    constructor(private readonly data: StromData | null, persons?: readonly Person[]) {
        this.pass = data ? surnameRulesInParts(data) : fn => fn();
        this.building = this.build(persons ?? Object.values(data?.persons ?? {}));
    }

    /** Everything is read: the people and their order. */
    get ready(): boolean {
        return !this.building;
    }

    /** Every person is read (their order may not be worked out yet): a search needs no more. */
    get readable(): boolean {
        return this.rowsDone;
    }


    private *build(persons: readonly Person[]): Generator<void, void, void> {
        for (let i = 0; i < persons.length; i += STEP) {
            this.pass(() => {
                for (const p of persons.slice(i, i + STEP)) this.rows.set(p.id, personSearchRow(p, this.data));
            });
            yield;
        }
        this.rowsDone = true;
        const texts: string[] = [];
        for (const r of this.rows.values()) texts.push(r.sortKey);
        this.ranks = yield* alphabetSteps(texts);
    }

    /** One step of the reading; false when there is none left. */
    step(): boolean {
        if (!this.building) return false;
        if (this.building.next().done) this.building = null;
        return !!this.building;
    }

    /** A person as the search reads them (one the index does not hold is read now). */
    row(person: Person): PersonSearchRow {
        const r = this.rows.get(person.id);
        return r && r.person === person ? r : this.pass(() => personSearchRow(person, this.data));
    }

    /**
     * The people `query` (as typed) finds, in the order of the list
     * (filterAndSort): by the score, then by the alphabet, then as the tree has them.
     */
    *search(query: string, persons: readonly Person[], details = false): Generator<void, Person[], void> {
        while (!this.rowsDone) { this.step(); yield; }
        const q = normalizeSearchText(query.trim());
        const found: { row: PersonSearchRow; score: number; rank: number }[] = [];
        for (let i = 0; i < persons.length; i++) {
            const row = this.row(persons[i]);
            const score = q ? personRowScore(row, q, details) : 1;
            if (score > 0) found.push({ row, score, rank: 0 });
            if (i % 1024 === 1023) yield;
        }
        let ranks = this.ranks;
        // Found people only, while the whole tree's order is not there yet; the whole tree: its own order.
        if (!ranks && found.length * 2 > this.rows.size) {
            while (this.step()) yield;
            ranks = this.ranks;
        }
        if (!ranks || found.some(f => !ranks!.has(f.row.sortKey))) ranks = yield* alphabetSteps(found.map(f => f.row.sortKey));
        for (const f of found) f.rank = ranks.get(f.row.sortKey)!;
        yield;
        found.sort((a, b) => b.score - a.score || a.rank - b.rank);
        return found.map(f => f.row.person);
    }
}

let cache: { data: StromData; revision: number; lang: string; index: PersonSearchIndex } | null = null;

/** The index of the open tree as it is now (started anew after a change of its content or of the language). */
export function personSearchIndex(): PersonSearchIndex {
    const data = DataManager.getData();
    const revision = DataManager.getContentRevision();
    const lang = getCurrentLanguage();
    if (cache && cache.data === data && cache.revision === revision && cache.lang === lang) return cache.index;
    cache = { data, revision, lang, index: new PersonSearchIndex(data) };
    return cache.index;
}

/** Work in one task of the page while somebody may be typing. */
export const TYPING_SLICE_MS = 8;

/** Run steps for about `ms`; the result when they ended, null when there is more. */
export function runFor<T>(steps: Generator<unknown, T, void>, ms: number): { value: T } | null {
    const until = performance.now() + ms;
    do {
        const r = steps.next();
        if (r.done) return { value: r.value };
    } while (performance.now() < until);
    return null;
}

let warming: Promise<void> | null = null;

/** Read the open tree's people in short tasks; resolves when the search has them (at once when it does already). */
export function warmPersonSearch(): Promise<void> {
    if (personSearchIndex().ready) return Promise.resolve();
    warming ??= new Promise<void>((resolve, reject) => {
        const go = (): void => {
            try {
                // Taken anew each time: an edit made meanwhile starts a new one.
                const index = personSearchIndex();
                const until = performance.now() + TYPING_SLICE_MS;
                while (index.step()) if (performance.now() >= until) break;
                if (!index.ready) { setTimeout(go, 0); return; }
                warming = null;
                resolve();
            } catch (err) {
                warming = null;
                reject(err);
            }
        };
        setTimeout(go, 0);
    });
    return warming;
}

/** Forget what was read (tests). */
export function resetPersonSearch(): void {
    cache = null;
    warming = null;
}
