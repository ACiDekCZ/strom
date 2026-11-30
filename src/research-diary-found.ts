/**
 * The diary's "What happened" view of a day (spec 142 story 5, K5.2–K5.7):
 * the day's sessions folded into what was found (new people with their
 * details, details added to known people), what was searched for in vain,
 * what is waiting and the next steps, with the day's counts — for all
 * directions or one. Pure functions over the day as the bridge answered it
 * (`src/research-diary.ts`), no DOM.
 *
 * The headings count the rows drawn (K5.7): a merged or retracted person the
 * tree does not know still counts with its details; nothing is made up.
 */

import { strings } from './strings.js';
import type { DiaryDay, DiaryEntry, DiaryFact, DiaryLine, DiarySearch, DiaryWho } from './research-diary.js';

/** The filter's choice: all directions, the sessions without one, or one (G…). */
export type DiaryLinePick = 'all' | 'none' | string;

/** A detail with where it was found ('' = not said). */
export interface FoundFact { fact: DiaryFact; where: string }
/** A new person of the day with its details; `where`: said once for all of them ('' = at each detail, or none). */
export interface FoundPerson { who: DiaryWho; facts: FoundFact[]; where: string }
/** A known person (or a family, F…) with the details added that day. */
export interface FoundOwner { owner: string; name: string; family: boolean; facts: FoundFact[]; where: string }
/** One question searched in vain (the same question in the same book merged: `times`). */
export interface VainSearch { first: DiarySearch; times: number; pages: string[]; years: string[]; unclear: boolean }
/** One task (or session without one) waiting; `images`: for images. */
export interface WaitingTask { key: string; taskId?: string; what: string; images: boolean }
export interface NextStep { line: DiaryLine | null; next: string }
export interface DiaryCounts {
    sessions: number; tasksDone: number; tasksParked: number; persons: number; facts: number;
    costUsd?: number; costPartial: boolean; readersUsd?: number;
}
export interface DiaryFound {
    persons: FoundPerson[]; known: FoundOwner[]; vain: VainSearch[]; waiting: WaitingTask[];
    next: NextStep[]; counts: DiaryCounts;
}

/** The sessions of a day for the filter's choice (all; none: without a direction; G…: that one). */
export function diaryEntriesOf(day: DiaryDay, pick: DiaryLinePick): DiaryEntry[] {
    if (pick === 'all') return day.entries;
    if (pick === 'none') return day.entries.filter(e => e.line === null);
    return day.entries.filter(e => e.line?.id === pick);
}

/** Where a detail was found: book · archive · image (once the research says it), else its record's title, else ''. */
export function foundWhere(f: DiaryFact): string {
    const w = f.where;
    if (w) {
        const image = w.image ? strings.live.diary.image(w.image) : w.folio ?? '';
        const said = [w.book, w.archive, image].filter(Boolean).join(' · ');
        if (said) return said;
    }
    return f.source ?? '';
}

/** The one "where" all details share ('' when they differ or one has none). */
function sharedWhere(facts: FoundFact[]): string {
    const first = facts[0]?.where ?? '';
    return first && facts.every(f => f.where === first) ? first : '';
}

const vainKey = (q: DiarySearch): string => `${q.question.trim().replace(/\s+/g, ' ').toLocaleLowerCase()}\n${q.book ?? ''}`;

/** A session without a task named by its summary's first sentence ('' = nothing to name it by). */
function firstSentence(text: string | undefined): string {
    if (!text) return '';
    return text.match(/^.+?[.!?](\s|$)/)?.[0]?.trim() ?? text;
}

/** How each task of the day ended: its last session's outcome (by start). */
function lastOutcomes(day: DiaryDay): Map<string, string | undefined> {
    const last = new Map<string, DiaryEntry>();
    for (const e of day.entries) {
        const id = e.task?.id;
        if (!id) continue;
        const was = last.get(id);
        if (!was || was.started <= e.started) last.set(id, e);
    }
    return new Map([...last].map(([id, e]) => [id, e.task?.outcome]));
}

const finished = (o: string | undefined): boolean => o === 'done' || o === 'dropped';

/** The directions of the sessions in the data's order, "no direction" last. */
function lineOrder(entries: DiaryEntry[]): { line: DiaryLine | null; entries: DiaryEntry[] }[] {
    const groups: { key: string; line: DiaryLine | null; entries: DiaryEntry[] }[] = [];
    for (const e of entries) {
        const key = e.line?.id ?? '';
        let g = groups.find(x => x.key === key);
        if (!g) {
            g = { key, line: e.line, entries: [] };
            groups.push(g);
        }
        g.entries.push(e);
    }
    const none = groups.findIndex(g => g.key === '');
    if (none >= 0 && none < groups.length - 1) groups.push(...groups.splice(none, 1));
    return groups;
}

function countsOf(day: DiaryDay, pick: DiaryLinePick, entries: DiaryEntry[], persons: number, facts: number): DiaryCounts {
    if (pick === 'all') {
        return {
            sessions: day.sessions, tasksDone: day.tasksDone, tasksParked: day.tasksParked, persons, facts,
            ...(day.costUsd !== undefined ? { costUsd: day.costUsd } : {}),
            costPartial: !!day.costPartial,
            ...(day.readersUsd !== undefined ? { readersUsd: day.readersUsd } : {}),
        };
    }
    const done = new Set<string>();
    const parked = new Set<string>();
    let cost: number | undefined;
    let partial = false;
    let readers: number | undefined;
    for (const e of entries) {
        if (e.task?.outcome === 'done') done.add(e.task.id);
        if (e.task?.outcome === 'parked') parked.add(e.task.id);
        if (e.costUsd !== undefined) cost = (cost ?? 0) + e.costUsd;
        if (e.costPartial || e.costUsd === undefined) partial = true;
        if (e.readersUsd !== undefined) readers = (readers ?? 0) + e.readersUsd;
    }
    return {
        sessions: entries.length, tasksDone: done.size, tasksParked: parked.size, persons, facts,
        ...(cost !== undefined ? { costUsd: cost } : {}),
        costPartial: cost !== undefined && partial,
        ...(readers !== undefined ? { readersUsd: readers } : {}),
    };
}

function compose(day: DiaryDay, pick: DiaryLinePick): DiaryFound {
    const entries = diaryEntriesOf(day, pick);
    // New people: each once, in the order first named.
    const persons: FoundPerson[] = [];
    const personOf = new Map<string, FoundPerson>();
    for (const e of entries) {
        for (const w of e.persons) {
            if (personOf.has(w.id)) continue;
            const p: FoundPerson = { who: w, facts: [], where: '' };
            personOf.set(w.id, p);
            persons.push(p);
        }
    }
    // Details: to their new person, else to the known owner (in the order of its first detail).
    const known: FoundOwner[] = [];
    const ownerOf = new Map<string, FoundOwner>();
    for (const e of entries) {
        for (const f of e.facts) {
            const ff: FoundFact = { fact: f, where: foundWhere(f) };
            const p = personOf.get(f.owner);
            if (p) {
                p.facts.push(ff);
                continue;
            }
            let o = ownerOf.get(f.owner);
            if (!o) {
                o = { owner: f.owner, name: f.name, family: f.owner.startsWith('F'), facts: [], where: '' };
                ownerOf.set(f.owner, o);
                known.push(o);
            }
            if (!o.name && f.name) o.name = f.name;
            o.facts.push(ff);
        }
    }
    for (const p of persons) p.where = sharedWhere(p.facts);
    for (const o of known) o.where = sharedWhere(o.facts);
    // Searched in vain: nothing found or unclear; the same question in the same book once.
    const vain: VainSearch[] = [];
    const vainOf = new Map<string, VainSearch>();
    for (const e of entries) {
        for (const q of e.searches) {
            if (q.result !== 'negative' && q.result !== 'inconclusive') continue;
            const key = vainKey(q);
            let v = vainOf.get(key);
            if (!v) {
                v = { first: q, times: 0, pages: [], years: [], unclear: true };
                vainOf.set(key, v);
                vain.push(v);
            }
            v.times++;
            if (q.pages && !v.pages.includes(q.pages)) v.pages.push(q.pages);
            if (q.years && !v.years.includes(q.years)) v.years.push(q.years);
            if (q.result === 'negative') v.unclear = false;
        }
    }
    // Waiting: one row per task (a session without one: its own), unless the task was finished later that day.
    const outcomes = lastOutcomes(day);
    const waiting: WaitingTask[] = [];
    const waitOf = new Map<string, WaitingTask>();
    for (const e of entries) {
        if (e.result !== 'waiting-images' && e.task?.outcome !== 'waiting') continue;
        const taskId = e.task?.id;
        if (taskId && finished(outcomes.get(taskId))) continue;
        const key = taskId ?? `session:${e.id || e.started}`;
        const images = e.result === 'waiting-images';
        const was = waitOf.get(key);
        if (was) {
            was.images = images;
            continue;
        }
        const w: WaitingTask = { key, ...(taskId ? { taskId } : {}), what: e.task?.what || firstSentence(e.summary), images };
        waitOf.set(key, w);
        waiting.push(w);
    }
    // Next: each direction's last step said, unless its task was finished that day.
    const next: NextStep[] = [];
    for (const g of lineOrder(entries)) {
        const last = [...g.entries].reverse().find(e => e.next);
        if (!last?.next) continue;
        if (last.task?.id && finished(outcomes.get(last.task.id))) continue;
        next.push({ line: g.line, next: last.next });
    }
    const facts = persons.reduce((n, p) => n + p.facts.length, 0) + known.reduce((n, o) => n + o.facts.length, 0);
    return { persons, known, vain, waiting, next, counts: countsOf(day, pick, entries, persons.length, facts) };
}

const memo = new WeakMap<DiaryDay, Map<string, DiaryFound>>();

/** What happened on a day for the filter's choice (worked out once per day and choice). */
export function diaryFound(day: DiaryDay, pick: DiaryLinePick): DiaryFound {
    let byPick = memo.get(day);
    if (!byPick) {
        byPick = new Map();
        memo.set(day, byPick);
    }
    let found = byPick.get(pick);
    if (!found) {
        found = compose(day, pick);
        byPick.set(pick, found);
    }
    return found;
}
