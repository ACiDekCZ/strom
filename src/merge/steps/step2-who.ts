/**
 * Step 2 – The same people (spec 204 §5): one question about one pair.
 *
 * One pair at a time: "Pair 1 of 3" with ‹ › to the others that waited, the
 * two people side by side (on a phone under each other, a value of both said
 * once), what is the same and what differs in two sentences. The answers
 * stand above the footer (`StepContext.ask`); a man and a woman of one name
 * and dates are asked for the sex that applies after Yes. "Show all 64
 * people" opens the overview: one list of everyone with their state in words,
 * the waiting ones on top.
 *
 * The step keeps no state of the merge: the decisions go through the
 * facade (`Step2Env`), the guide draws the step again. What is chosen in the
 * view (the pair, the search, the candidate, the ticked joins) is the view's,
 * kept per merge state.
 */

import { sourceFrom, sourceName, sourceWhere } from '../wizard-text.js';
import { getCurrentLanguage, strings } from '../../strings.js';
import type { MergeState, PersonMatch, MatchDecision, MatchReason } from '../types.js';
import type { Partnership, Person, PersonId, StromData } from '../../types.js';
import { AUTO_CONFIRM_SCORE, existingTargetOf } from '../executor.js';
import { candidatesFor, detectConflicts, timeConflict, type MatchCandidateInfo } from '../matching.js';
import { bringsNothingNew, planFates, type MergePlan, type PersonFate } from '../plan.js';
import type { StepContext, Step2Env, PairDecision } from './context.js';
import { escapeHtml, glyph } from './context.js';
import { shownName } from '../../person-name.js';
import { formatFlexDate, yearOf } from '../../dates.js';
import { personSourceRows } from '../../person-sources.js';
import { factReliability, reliabilityOptionsOf } from '../../reliability.js';
import { factReliabilityHtml } from '../../ui/fact-status.js';
import { SettingsManager } from '../../settings.js';
import { busyButtonHtml } from '../../ui/busy.js';
import { isMobile, MQ_MOBILE, MQ_PHONE_BAR, MQ_PHONE_LANDSCAPE } from '../../breakpoints.js';
import { attachScrollHint } from '../../ui/modal-skeleton.js';
import { getUI } from '../../ui-ref.js';
import { VirtualList } from '../virtual-list.js';
import { sexDiffers } from '../../model-values.js';

/** From how many waiting pairs the rest can be decided at once (spec 204 §5). */
export const BULK_FROM = 10;

export type PairGroup = 'maybe' | 'same' | 'new';

/** One row of the list: an import's person with its pair (none for a new one). */
export interface PairRow {
    id: PersonId;
    group: PairGroup;
    match: PersonMatch | null;
}

/** What the view holds of one merge (not saved: the decisions are the state's). */
interface PairView {
    /** One pair with its question, or the overview of everyone. */
    mode: 'one' | 'all';
    /** The pairs that waited since the step opened, in the list's order: "Pair 1 of 3"; a decided one keeps its place. */
    queue: PersonId[];
    selected: PersonId | null;
    query: string;
    /** The candidate chosen for a pair with several (rámec 4b). */
    cand: Map<PersonId, PersonId>;
    /** The joins ticked in the overview. */
    checked: Set<PersonId>;
    /** Answered Yes, a man and a woman: the pair waits for the sex that applies. */
    askingSex: PersonId | null;
    /** A decided pair whose answers were asked for again (Change); its decision holds until another. */
    changing: PersonId | null;
    /** After a decision: the next pair to decide after this one. */
    advanceFrom: PersonId | null;
    /** Where the focus goes once the step is drawn again. */
    focus: 'pair' | 'row' | 'change' | 'question' | null;
    scrollTop: number;
    /** The undecided pairs whose offer the last decision changed (K3.3). */
    recalc: PersonId[];
    /** The overview shows only those (Show). */
    onlyRecalc: boolean;
    /**
     * A copy of the tree (13b): the comparison shown on Show the comparison.
     * Also set by any decision made here: the sentence stands only right
     * after the comparison, never in place of the work.
     */
    showCopy: boolean;
    /** The pair whose records are shown whole ("2 more ▸", 4f); one pair at a time. */
    recordsOpen: PersonId | null;
}

const views = new WeakMap<MergeState, PairView>();

function viewOf(state: MergeState): PairView {
    let v = views.get(state);
    if (!v) {
        v = {
            mode: 'one', queue: [], selected: null, query: '', cand: new Map(), checked: new Set(), askingSex: null, changing: null,
            advanceFrom: null, focus: null, scrollTop: 0, recalc: [], onlyRecalc: false, showCopy: false, recordsOpen: null,
        };
        views.set(state, v);
    }
    return v;
}

/**
 * After a decision: the undecided pairs whose offer it changed (K3.3), said
 * under the decisions until the next one; Show filters the list to them.
 */
export function noteRecalc(state: MergeState, changed: readonly PersonId[]): void {
    const view = viewOf(state);
    view.recalc = [...changed];
    view.onlyRecalc = false;
}

/** The import's persons in the three groups, in the matching's order ("?" stand-ins go with their named partner). */
export function pairRows(state: MergeState): PairRow[] {
    const rows: PairRow[] = [];
    const seen = new Set<PersonId>();
    for (const m of state.matches) {
        const p = state.incomingData.persons[m.incomingId];
        if (!p || p.isPlaceholder || seen.has(m.incomingId)) continue;
        seen.add(m.incomingId);
        rows.push({ id: m.incomingId, group: m.score >= AUTO_CONFIRM_SCORE ? 'same' : 'maybe', match: m });
    }
    for (const id of state.unmatchedIncoming) {
        const p = state.incomingData.persons[id];
        if (!p || p.isPlaceholder || seen.has(id)) continue;
        seen.add(id);
        rows.push({ id, group: 'new', match: null });
    }
    return rows;
}

/** The pairs still to decide in the plan (K10.5): offered below the joining score, nobody decided (a person of an undecided unlinked group is step 3's). */
export function pendingPairs(plan: MergePlan | null): Set<PersonId> {
    const out = new Set<PersonId>();
    if (plan) for (const i of plan.items) if (i.kind === 'person-pending') out.add(i.id);
    return out;
}

/** The first pair still to decide (K10.5): the offered ones before the ones joined by their score, in the list's order. Null when none waits. */
export function firstPending(rows: readonly PairRow[], pending: ReadonlySet<PersonId>): PairRow | null {
    const waiting = rows.filter(r => pending.has(r.id));
    return waiting.find(r => r.group === 'maybe') ?? waiting[0] ?? null;
}

/** The tree's person a row stands against now: the hand-picked one, else the offered one. */
function treePersonOf(state: MergeState, row: PairRow): PersonId | null {
    const d = state.decisions.get(row.id);
    if (d?.type === 'manual_match') return d.targetId;
    return row.match?.existingId ?? null;
}

type DecKind = 'same' | 'new' | 'other' | 'skip';

/** Which decision stands on a row (null: none yet). */
export function decisionKind(state: MergeState, row: PairRow): DecKind | null {
    const d: MatchDecision | undefined = state.decisions.get(row.id);
    if (d?.type === 'skip') return 'skip';
    if (d?.type === 'reject') return 'new';
    if (d?.type === 'confirm') return 'same';
    if (d?.type === 'manual_match') return row.match && row.match.existingId === d.targetId ? 'same' : 'other';
    if (row.group === 'same') return 'same';
    if (row.group === 'new') return 'new';
    return null;
}

const FATE_GLYPH: Record<PersonFate, string> = {
    joined: glyph('joined', 12, 3),
    added: glyph('added', 12, 3),
    skipped: glyph('skipped', 12, 2.5),
    pending: '?',
};

function yearText(p: Person | undefined): string {
    if (!p) return '';
    const y = yearOf(p.birthDate);
    return y === null ? '' : String(y);
}

/** A given name the file does not know ('' or "?"). */
function noGiven(p: Person): boolean {
    const g = (p.firstName ?? '').trim();
    return g === '' || g === '?';
}

function nameText(p: Person): string {
    return shownName(p, '?');
}

/** A row's name: serif, the year beside it; a person of no given name says so (4c). */
function nameHtml(p: Person, cls = 'merge-pn'): string {
    const missing = noGiven(p) ? ` <span class="merge-mut">${escapeHtml(strings.mergeWizard.noName)}</span>` : '';
    return `<span class="${cls}">${escapeHtml(nameText(p))}</span>${missing}`;
}

function matchesQuery(state: MergeState, row: PairRow, q: string): boolean {
    if (!q) return true;
    const names: string[] = [];
    const inc = state.incomingData.persons[row.id];
    if (inc) names.push(nameText(inc));
    const at = treePersonOf(state, row);
    const tree = at ? state.existingData.persons[at] : undefined;
    if (tree) names.push(nameText(tree));
    const norm = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const needle = norm(q.trim());
    return names.some(n => norm(n).includes(needle));
}

// ==================== THE PAIR ====================

const partnerOf = (u: Partnership, id: PersonId): PersonId => u.person1Id === id ? u.person2Id : u.person1Id;

function partnersOf(p: Person, data: StromData): Array<{ id: PersonId; u: Partnership }> {
    return p.partnerships.map(id => data.partnerships[id]).filter((u): u is Partnership => !!u)
        .map(u => ({ id: partnerOf(u, p.id), u }));
}

/** The tree's ids the import's persons are joined with (for the ✓ beside a relative). */
function joinedTreeIds(state: MergeState, ids: readonly PersonId[]): Set<PersonId> {
    return new Set(ids.map(id => existingTargetOf(state, id)).filter((id): id is PersonId => !!id));
}

function lifeFact(p: Person | undefined, kind: 'birth' | 'death'): string {
    if (!p) return '';
    const date = kind === 'birth' ? p.birthDate : p.deathDate;
    const place = kind === 'birth' ? p.birthPlace : p.deathPlace;
    return [date ? formatFlexDate(date) : '', place ?? ''].filter(Boolean).join(', ');
}

/** The fact's pill of reliability (S7), only shown, nothing to click. */
function factMark(data: StromData, p: Person | undefined, fact: 'name' | 'birth' | 'death'): string {
    if (!p || !SettingsManager.isReliabilityCardEnabled()) return '';
    const opts = reliabilityOptionsOf(data, false, false);
    try {
        const r = factReliability(data, p, fact, opts);
        return r ? ` ${factReliabilityHtml(r, { inert: true, fact })}` : '';
    } catch {
        return '';
    }
}

const OK_MARK = `<span class="merge-ok" title="${'{t}'}">${glyph('joined', 11, 3)}</span>`;

function okMark(): string {
    return OK_MARK.replace('{t}', escapeHtml(strings.mergeWizard.cntJoined));
}

/** A relative's years ("1871–1933", "1873"); '' with none known. */
function lifeYears(p: Person): string {
    const by = yearOf(p.birthDate);
    const dy = yearOf(p.deathDate);
    if (by === null && dy === null) return '';
    return dy === null ? String(by) : `${by ?? ''}–${dy}`;
}

/** Every relative on a line of its own, "Name (1871–1933) ✓". */
function relativeLinesHtml(ids: readonly PersonId[], data: StromData, joined: (id: PersonId) => boolean): string {
    const list = ids.map(id => data.persons[id]).filter((p): p is Person => !!p);
    if (list.length === 0) return '—';
    return list.map(p => {
        const years = lifeYears(p);
        return `<span class="ln">${escapeHtml(nameText(p))}${years ? ` (${escapeHtml(years)})` : ''}${joined(p.id) ? ` ${okMark()}` : ''}</span>`;
    }).join('');
}

function partnersHtml(p: Person, data: StromData, joined: (id: PersonId) => boolean): string {
    const list = partnersOf(p, data).filter(x => data.persons[x.id] && !data.persons[x.id].isPlaceholder);
    if (list.length === 0) return '—';
    return list.map(({ id, u }) => {
        const y = yearOf(u.startDate);
        const name = `${escapeHtml(nameText(data.persons[id]))}${y !== null ? ` (${y})` : ''}`;
        return `<span class="ln">${name}${joined(id) ? ` ${okMark()}` : ''}</span>`;
    }).join('');
}

/** How many records are shown before "N more ▸" (4f). */
const RECORDS_SHOWN = 3;

function sourceRowsOf(data: StromData, p: Person): ReturnType<typeof personSourceRows> {
    try {
        return personSourceRows(data, p.id);
    } catch {
        return [];
    }
}

/** The first three records on lines, then "2 more ▸" (or all and Collapse). */
function recordLinesHtml(data: StromData, p: Person, open: boolean): string {
    const W = strings.mergeWizard;
    const rows = sourceRowsOf(data, p);
    if (rows.length === 0) return '—';
    const shown = open ? rows : rows.slice(0, RECORDS_SHOWN);
    const lines = shown.map(r => `<span class="ln">${escapeHtml(r.source.title || '?')}</span>`).join('');
    if (rows.length <= RECORDS_SHOWN) return lines;
    const label = open ? W.recordsLess : W.recordsMore(rows.length - RECORDS_SHOWN);
    return `${lines}<button type="button" class="link-button merge-records-more" aria-expanded="${open}">${escapeHtml(label)}</button>`;
}

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** One tree's side of a row: what is shown, and the text the two sides are compared by. */
interface Cell {
    html: string;
    plain: string;
}

const EMPTY = '—';

/** The text of a cell without its marks (the relatives and records, which are compared as they are shown). */
const cellOf = (html: string, plain?: string): Cell =>
    ({ html: html || EMPTY, plain: plain ?? (html === EMPTY ? '' : html.replace(/<button[\s\S]*?<\/button>|<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]*>/g, ' ')) });

/** What the grid needs beside the two people. */
interface GridOptions {
    /** The trees' names: the target's and the source's. */
    target: string;
    source: string;
    recordsOpen: boolean;
    /** A phone: the values under each other, one of both trees said once (spec 204 §10). */
    stack: boolean;
    /** The rows that differ right under the name: a phone on its side shows only two or three rows at once. */
    diffFirst?: boolean;
}

/** The grid of a pair (`tree` null: a new person, the source's column only). A row empty on both sides is not drawn. */
function pairGridHtml(state: MergeState, inc: Person, tree: Person | null, o: GridOptions): string {
    const W = strings.mergeWizard;
    const T = state.existingData;
    const F = state.incomingData;
    const [rName, rBirth, rDeath, rParents, rPartners, rChildren, rRecords] = W.rows;
    // The import's relatives as they stand in the tree, and the tree's own.
    const inTree = (ids: readonly PersonId[]) => {
        const set = joinedTreeIds(state, ids);
        return (id: PersonId): boolean => set.has(id);
    };
    const incJoined = (treeIds: readonly PersonId[]) => (id: PersonId): boolean => {
        const at = existingTargetOf(state, id);
        return !!at && treeIds.includes(at);
    };
    const partnerIds = (p: Person, data: StromData): PersonId[] => partnersOf(p, data).map(x => x.id);
    const rows: Array<{ label: string; a: Cell | null; b: Cell; diff: boolean }> = [];
    const add = (label: string, a: Cell | null, b: Cell, diffable = false): void => {
        if ((!a || a.html === EMPTY) && b.html === EMPTY) return;
        const diff = diffable && !!a && a.plain !== '' && b.plain !== '' && norm(a.plain) !== norm(b.plain);
        rows.push({ label, a, b, diff });
    };
    const name = (p: Person, data: StromData): Cell => cellOf(nameHtml(p) + factMark(data, p, 'name'), noGiven(p) ? '' : nameText(p));
    const life = (p: Person, data: StromData, kind: 'birth' | 'death'): Cell => {
        const text = lifeFact(p, kind);
        return cellOf(text ? escapeHtml(text) + factMark(data, p, kind) : '', text);
    };
    add(rName, tree && name(tree, T), name(inc, F), true);
    if (sexDiffers(tree, inc)) add(W.sexLabel, cellOf(escapeHtml(sexWord(tree!))), cellOf(escapeHtml(sexWord(inc))), true);
    add(rBirth, tree && life(tree, T, 'birth'), life(inc, F, 'birth'), true);
    add(rDeath, tree && life(tree, T, 'death'), life(inc, F, 'death'), true);
    const none = (): boolean => false;
    add(rParents, tree && cellOf(relativeLinesHtml(tree.parentIds, T, inTree(inc.parentIds))),
        cellOf(relativeLinesHtml(inc.parentIds, F, tree ? incJoined(tree.parentIds) : none)));
    add(rPartners, tree && cellOf(partnersHtml(tree, T, inTree(partnerIds(inc, F)))),
        cellOf(partnersHtml(inc, F, tree ? incJoined(partnerIds(tree, T)) : none)));
    add(rChildren, tree && cellOf(relativeLinesHtml(tree.childIds, T, inTree(inc.childIds))),
        cellOf(relativeLinesHtml(inc.childIds, F, tree ? incJoined(tree.childIds) : none)));
    add(rRecords, tree && cellOf(recordLinesHtml(T, tree, o.recordsOpen)), cellOf(recordLinesHtml(F, inc, o.recordsOpen)));

    const treeHead = escapeHtml(o.target);
    const sourceHead = escapeHtml(o.source);
    const head = o.stack ? '' : '<div class="hd" role="presentation"></div>'
        + (tree ? `<div class="hd c1" role="columnheader" title="${treeHead}">${treeHead}</div>` : '')
        + `<div class="hd c2" role="columnheader" title="${sourceHead}">${sourceHead}</div>`;
    const order = o.diffFirst ? [rows[0], ...rows.slice(1).filter(r => r.diff), ...rows.slice(1).filter(r => !r.diff)] : rows;
    const body = order.map(({ label, a, b, diff }) => {
        const x = diff ? ' x' : '';
        const once = o.stack && !!a && a.plain !== '' && norm(a.plain) === norm(b.plain);
        const note = diff ? W.differs : once ? W.sameInBoth : '';
        const k = `<div class="k" role="rowheader">${escapeHtml(label)}${note ? `<span class="merge-k-note">${escapeHtml(note)}</span>` : ''}</div>`;
        if (once) return `<div class="pair-row" role="row">${k}<div class="v" role="cell">${a!.html}</div></div>`;
        // Under each other the value says whose it is; a person of no counterpart has one side only.
        const from = (t: string): string => o.stack && tree ? ` data-tree="${t}"` : '';
        return `<div class="pair-row" role="row">${k}${a ? `<div class="v c1${x}" role="cell"${from(treeHead)}>${a.html}</div>` : ''}<div class="v c2${x}" role="cell"${from(sourceHead)}>${b.html}</div></div>`;
    }).join('');
    return `<div class="merge-pair-scroll"><div class="pair${tree ? '' : ' is-one'}${o.stack ? ' is-stack' : ''}" role="table" aria-label="${escapeHtml(W.rows.join(' · '))}">`
        + `${head ? `<div class="pair-row" role="row">${head}</div>` : ''}${body}</div></div>`;
}

function sexWord(p: Person): string {
    return strings.mergeWizard.sexWord[p.gender] ?? p.gender;
}

/** Why the comparison offers a pair, in words ("the name and the birth year"). */
function reasonText(reason: MatchReason): string {
    return (strings.mergeWizard.whyReasons as Record<string, string>)[reason] ?? '';
}

/** A detail's name inside a sentence; German keeps its capitals. */
function inSentence(label: string): string {
    return getCurrentLanguage() === 'de' ? label : label.charAt(0).toLocaleLowerCase() + label.slice(1);
}

/** The longest value said whole in "Differs:" (a note can be a page). */
const VALUE_SHOWN = 60;

function shortValue(v: unknown): string {
    const text = v === undefined || v === null ? '' : String(v).replace(/\s+/g, ' ').trim();
    const chars = Array.from(text);
    return chars.length > VALUE_SHOWN ? `${chars.slice(0, VALUE_SHOWN).join('')}…` : text || EMPTY;
}

/** What differs between the two, each as "the birth year 1840 / 1841", and another period. */
function differenceLines(state: MergeState, inc: Person, tree: Person, match: PersonMatch | null): string[] {
    const W = strings.mergeWizard;
    const out: string[] = [];
    if (sexDiffers(tree, inc)) out.push(inSentence(W.sexLabel));
    for (const c of match && match.existingId === tree.id ? match.conflicts : detectConflicts(tree, inc)) {
        if (c.field === 'gender') continue;
        const [a, b] = [String(c.existingValue ?? ''), String(c.incomingValue ?? '')];
        if (c.field === 'photo') {
            out.push(inSentence(strings.labels.photo));
        } else if (c.field === 'birthDate' || c.field === 'deathDate') {
            const birth = c.field === 'birthDate';
            const [ya, yb] = [yearOf(a), yearOf(b)];
            out.push(ya !== null && yb !== null && ya !== yb
                ? `${birth ? W.diffBirthYear : W.diffDeathYear} ${ya} / ${yb}`
                : `${birth ? W.diffBirthDate : W.diffDeathDate} ${a ? formatFlexDate(a) : EMPTY} / ${b ? formatFlexDate(b) : EMPTY}`);
        } else {
            const label = strings.labels[c.field as keyof typeof strings.labels];
            out.push(`${inSentence(typeof label === 'string' ? label : String(c.field))} ${shortValue(a)} / ${shortValue(b)}`);
        }
    }
    if (timeConflict(tree, inc, state)) out.push(W.notFirstTime);
    return out;
}

const DEC_ORDER: DecKind[] = ['same', 'new', 'other', 'skip'];

function decKey(kind: DecKind): string {
    return strings.mergeWizard.decKeys[DEC_ORDER.indexOf(kind)] ?? '';
}

function keysHintHtml(): string {
    return escapeHtml(strings.mergeWizard.keysHint).replace(/[↑↓]/g, k => `<span class="kbd">${k}</span>`);
}

// ==================== RENDER ====================

interface Drawn {
    rows: PairRow[];
    fates: Map<PersonId, PersonFate>;
    row: PairRow | null;
}

/** The people, their fates in the plan and the pair shown; after a decision the next one that waits. */
function drawData(ctx: StepContext, view: PairView): Drawn {
    const state = ctx.state;
    const rows = pairRows(state);
    const fates = ctx.plan ? planFates(ctx.plan) : new Map<PersonId, PersonFate>();
    // Someone of an unlinked group is new here; whether the group is added is asked in step 3, not about a pair.
    for (const i of ctx.plan?.items ?? []) if (i.kind === 'group-pending') fates.set(i.id, 'added');
    if (view.onlyRecalc && view.recalc.length === 0) view.onlyRecalc = false;
    // The pairs that waited: the new ones at the end, one nobody asks about any more out.
    const byId = new Map(rows.map(r => [r.id, r] as const));
    const waits = (id: PersonId): boolean => fates.get(id) === 'pending';
    view.queue = view.queue.filter(id => byId.has(id) && (waits(id) || state.decisions.has(id)));
    const known = new Set(view.queue);
    const waiting = rows.filter(r => waits(r.id) && !known.has(r.id));
    view.queue.push(...waiting.filter(r => r.group === 'maybe').map(r => r.id), ...waiting.filter(r => r.group !== 'maybe').map(r => r.id));
    if (view.advanceFrom) {
        const at = view.queue.indexOf(view.advanceFrom);
        view.advanceFrom = null;
        view.selected = [...view.queue.slice(at + 1), ...view.queue.slice(0, Math.max(0, at))].find(waits) ?? view.selected;
    }
    let row = view.selected ? byId.get(view.selected) ?? null : null;
    if (!row && view.mode === 'one') {
        const first = view.queue.find(waits) ?? view.queue[0];
        row = first ? byId.get(first) ?? null : null;
        // Nothing to ask about: everyone to look through.
        if (!row) view.mode = 'all';
        view.selected = row?.id ?? null;
    }
    if (view.askingSex !== row?.id) view.askingSex = null;
    if (view.changing !== row?.id) view.changing = null;
    return { rows, fates, row };
}

// ==================== THE OVERVIEW ====================

type ListPart = 'waiting' | 'decided' | 'auto' | 'new';
type ListLine = { head: string } | { row: PairRow; part: ListPart };

function partOf(state: MergeState, row: PairRow, fate: PersonFate | undefined): ListPart {
    if (fate === 'pending') return 'waiting';
    if (state.decisions.has(row.id)) return 'decided';
    return row.group === 'same' ? 'auto' : 'new';
}

/** Everyone in one list: the waiting pairs, the decided ones, those joined by themselves and the new people, each part headed by its count. */
function listLines(state: MergeState, view: PairView, d: Drawn): ListLine[] {
    const W = strings.mergeWizard;
    const only = view.onlyRecalc ? new Set(view.recalc) : null;
    const parts: Record<ListPart, PairRow[]> = { waiting: [], decided: [], auto: [], new: [] };
    for (const r of d.rows) if ((!only || only.has(r.id)) && matchesQuery(state, r, view.query)) parts[partOf(state, r, d.fates.get(r.id))].push(r);
    const heads: Array<[ListPart, (n: number) => string]> = [['waiting', W.grpWaiting], ['decided', W.grpDecided], ['auto', W.grpAuto], ['new', W.grpNew]];
    return heads.flatMap(([part, head]): ListLine[] =>
        parts[part].length ? [{ head: head(parts[part].length) }, ...parts[part].map(row => ({ row, part }))] : []);
}

/** A person's state in words. */
function stateWord(state: MergeState, row: PairRow, part: ListPart, fate: PersonFate | undefined): string {
    const W = strings.mergeWizard;
    if (part === 'waiting') return W.rowWaiting;
    if (fate === 'skipped') return W.rowSkipped;
    if (part === 'auto') return W.rowAuto;
    if (part === 'new') return W.rowNew;
    const kind = decisionKind(state, row);
    return kind === 'same' || kind === 'other' ? W.rowDecidedSame : W.rowDecidedNew;
}

function lineHtml(state: MergeState, view: PairView, d: Drawn, lines: readonly ListLine[], i: number): string {
    const line = lines[i];
    if ('head' in line) return `<li class="merge-item-head" role="presentation">${escapeHtml(line.head)}</li>`;
    const { row, part } = line;
    const inc = state.incomingData.persons[row.id];
    const at = treePersonOf(state, row);
    const tree = at ? state.existingData.persons[at] : undefined;
    const fate: PersonFate = d.fates.get(row.id) ?? 'pending';
    const selected = row.id === view.selected;
    const other = tree
        ? `<span class="merge-item-other">↔ ${escapeHtml(nameText(tree))}${yearText(tree) ? ` ${escapeHtml(yearText(tree))}` : ''}${sexDiffers(tree, inc) ? ` · ${escapeHtml(strings.mergeWizard.rowSexDiffers)}` : ''}</span>` : '';
    // The box is the mouse's: the row (an option) carries the tick for a keyboard and a reader (Space), no control inside an option.
    const pick = `<span class="merge-item-pick">${part === 'auto'
        ? `<input type="checkbox" class="merge-item-check" tabindex="-1" aria-hidden="true"${view.checked.has(row.id) ? ' checked' : ''}>` : ''}</span>`;
    return `<li class="merge-item sel-opt is-${fate}" data-sel-form="row" role="option" aria-selected="${selected}"${part === 'auto' ? ` aria-checked="${view.checked.has(row.id)}"` : ''}`
        + ` tabindex="${selected ? 0 : -1}" data-incoming-id="${escapeHtml(row.id)}" data-vkey="${escapeHtml(row.id)}" data-fate="${fate}" data-part="${part}" data-group="${row.group}">`
        + pick
        + `<span class="merge-item-status" data-fate="${fate}" aria-hidden="true">${FATE_GLYPH[fate]}</span>`
        + `<span class="merge-item-names"><span class="merge-item-name">${nameHtml(inc)}${yearText(inc) ? ` <span class="merge-item-year">${escapeHtml(yearText(inc))}</span>` : ''}</span>${other}</span>`
        + `<span class="merge-item-state">${escapeHtml(stateWord(state, row, part, fate))}</span></li>`;
}

/** The overview: a search, the one list and what can be done with the joins (spec 204 §5). */
function allHtml(ctx: StepContext, view: PairView, d: Drawn): string {
    const W = strings.mergeWizard;
    const back = waitingCount(d) > 0 ? `<button type="button" class="link-button merge-back-pairs">${escapeHtml(W.backToPairs)}</button>` : '';
    return '<div class="merge-s2-tools">'
        + `<input type="search" class="merge-s2-q" value="${escapeHtml(view.query)}" placeholder="${escapeHtml(W.searchName)}" aria-label="${escapeHtml(W.searchName)}">`
        + `${recalcHtml(ctx.state, view)}<span class="merge-cand-sp"></span>${back}</div>`
        + `<div class="merge-match-list" id="merge-match-list"><ul class="merge-s2-rows" role="listbox" aria-label="${escapeHtml(W.taskOverview(d.rows.length, sourceFrom(ctx.choices.source)))}"></ul>`
        + `<div class="merge-empty" hidden>${escapeHtml(strings.merge.noItems)}</div></div>`
        + `<div class="merge-s2-foot"><button type="button" class="secondary merge-unjoin"${view.checked.size === 0 ? ' disabled' : ''}>${escapeHtml(W.unjoinSel)}</button>`
        + `<button type="button" class="link-button merge-reanalyze" data-busy="idle">${busyButtonHtml(escapeHtml(strings.merge.reanalyze), strings.busy.analyzing, undefined, { own: true })}</button></div>`;
}

/** The list's rows drawn (only those in view, `VirtualList`); the lines it shows are kept for the keys. */
interface ListHost {
    list: VirtualList;
    lines: ListLine[];
    html(i: number): string;
}
const lists = new WeakMap<HTMLElement, ListHost>();

function rowHeight(list: HTMLElement): number {
    const h = parseFloat(getComputedStyle(list).getPropertyValue('--s2-row'));
    return Number.isFinite(h) && h > 0 ? h : 48;
}

function fillList(host: HTMLElement, ctx: StepContext, view: PairView, d: Drawn): void {
    const scroller = host.querySelector<HTMLElement>('#merge-match-list');
    const ul = scroller?.querySelector<HTMLElement>('.merge-s2-rows');
    if (!scroller || !ul) return;
    const lines = listLines(ctx.state, view, d);
    if (!lines.some(l => 'row' in l && l.row.id === view.selected)) {
        const first = lines.find((l): l is { row: PairRow; part: ListPart } => 'row' in l);
        view.selected = first?.row.id ?? null;
    }
    const draw = (i: number): string => lineHtml(ctx.state, view, d, lines, i);
    const now = lists.get(host) ?? { list: new VirtualList(scroller, ul, () => rowHeight(scroller), draw), lines, html: draw };
    now.lines = lines;
    now.html = draw;
    lists.set(host, now);
    now.list.refresh(lines.length, draw);
    scroller.querySelector<HTMLElement>('.merge-empty')!.hidden = lines.length > 0;
}

// ==================== ONE PAIR ====================

/** The tree's candidates of a pair with several (4b), one chosen: the grid shows it. */
function candidatesHtml(ctx: StepContext, cands: readonly MatchCandidateInfo[], chosen: PersonId | null): string {
    const W = strings.mergeWizard;
    const items = cands.map(c => {
        const p = ctx.state.existingData.persons[c.existingId];
        if (!p) return '';
        const facts = [lifeYears(p), p.birthPlace ?? ''].filter(Boolean).join(' · ');
        return `<label class="sel-opt merge-cand" data-sel-form="row" data-cand="${escapeHtml(c.existingId)}">`
            + `<input type="radio" name="merge-cand" value="${escapeHtml(c.existingId)}"${c.existingId === chosen ? ' checked' : ''}>`
            + `<span class="merge-pn">${escapeHtml(nameText(p))}</span>`
            + (facts ? `<span class="merge-mut">${escapeHtml(facts)}</span>` : '')
            + (c.relativesJoined > 0 ? okMark() : '')
            + (c.timeConflict ? `<span class="merge-cand-why">· ${escapeHtml(W.notFirstTime)}</span>` : '')
            + '</label>';
    }).join('');
    return `<div class="merge-cands-box"><div class="merge-cands-head"><span class="merge-mut">${escapeHtml(W.candidatesIn(ctx.choices.targetName, cands.length))}</span></div>`
        + `<div class="merge-cands" role="radiogroup" aria-label="${escapeHtml(W.candidates(cands.length))}">${items}</div></div>`;
}

/** The chosen pair: the import's person, the tree's candidates (several: 4b), the chosen one and the tree's person shown. */
interface PairShown {
    inc: Person;
    cands: MatchCandidateInfo[];
    chosen: PersonId | null;
    tree: Person | null;
}

function pairShown(state: MergeState, view: PairView, row: PairRow): PairShown | null {
    const inc = state.incomingData.persons[row.id];
    if (!inc) return null;
    // Several candidates of the tree (4b): the chosen one stands in the grid.
    let cands: MatchCandidateInfo[] = [];
    if (row.group === 'maybe') {
        try {
            cands = candidatesFor(row.id, state, 3);
        } catch {
            cands = [];
        }
        if (row.match && !cands.some(c => c.existingId === row.match!.existingId)) cands = [];
    }
    const decided = state.decisions.get(row.id);
    const picked = decided?.type === 'manual_match' ? decided.targetId : null;
    const chosen = view.cand.get(row.id) ?? picked ?? treePersonOf(state, row);
    const treeId = row.group === 'new' ? picked : chosen;
    const tree = treeId ? state.existingData.persons[treeId] ?? null : null;
    return { inc, cands, chosen, tree };
}

/** The sex chosen for the pair ("Which sex applies?"), or null when it was not asked. */
function chosenSexOf(ctx: StepContext, tree: Person): 'mine' | 'import' | null {
    const c = ctx.choices.rules?.value?.[`${tree.id}|gender`];
    return c === 'mine' || c === 'import' ? c : null;
}

/** Yes needs the sex too: a man in one tree, a woman in the other (a protected person keeps the tree's). */
function asksSex(ctx: StepContext, pair: PairShown): boolean {
    return sexDiffers(pair.tree, pair.inc) && !ctx.choices.source.protectedIds?.includes(pair.inc.id);
}

/** "Same: …" and "Differs: …" (spec 204 §5). */
function whysHtml(ctx: StepContext, row: PairRow, pair: PairShown): string {
    const { state, step2: env } = ctx;
    const W = strings.mergeWizard;
    const { inc, tree, cands } = pair;
    if (!tree) return '';
    const cand = cands.find(c => c.existingId === tree.id);
    const reasons = (row.match && row.match.existingId === tree.id ? row.match.reasons : cand?.reasons ?? [])
        // A partner known to be the same person says more than one of a similar name.
        .filter((r, _i, all) => r !== 'manual' && !(r === 'partner_similarity' && all.some(o => o === 'partner_of_matched' || o === 'partner_shared_children')))
        .map(reasonText).filter(Boolean);
    // Joined by "Same person" on a conflict of relations of step 4 (K10.7): said first.
    const decided = state.decisions.get(row.id);
    if (decided?.type === 'manual_match' && decided.via === 'step4' && decided.targetId === tree.id) reasons.unshift(W.joinedInStep4);
    // "the name and the parents" says the name too.
    const said = [...new Set(reasons)].filter((r, _i, all) => !all.some(o => o !== r && o.startsWith(`${r} `)));
    const against = differenceLines(state, inc, tree, row.match);
    const unions = env?.unionConflicts(row.id) ?? [];
    const why: string[] = [];
    if (said.length) why.push(`<p class="merge-why"><b>${escapeHtml(W.whySame)}</b> ${escapeHtml(said.join(', '))}.</p>`);
    if (against.length || unions.length) {
        const unionLines = unions.map(u => `<span class="merge-why-union" data-union="${escapeHtml(u.id)}">${escapeHtml(u.text)}</span>`).join('');
        why.push(`<p class="merge-why-no"><b>${escapeHtml(W.whyDiff)}</b> ${against.length ? `${escapeHtml(against.join(', '))}.` : ''}${unionLines}</p>`);
    }
    if (sexDiffers(tree, inc)) why.push(`<p class="merge-sex-differs">${escapeHtml(W.genderDiffers(W.whereTree(ctx.choices.targetName), sexWord(tree), sourceWhere(ctx.choices.source), sexWord(inc)))}</p>`);
    return why.length ? `<div class="merge-whys">${why.join('')}</div>` : '';
}

/** The pair waits for its answer. */
function isWaiting(d: Drawn, state: MergeState): boolean {
    return !!d.row && d.fates.get(d.row.id) === 'pending' && decisionKind(state, d.row) === null;
}

function waitingCount(d: Drawn): number {
    let n = 0;
    for (const f of d.fates.values()) if (f === 'pending') n++;
    return n;
}

/** What the pair shown asks above the footer: Yes or No, the sex that applies, or nothing (it is decided). */
type Question = 'same' | 'sex' | null;

function questionOf(ctx: StepContext, view: PairView, d: Drawn): Question {
    if (view.mode !== 'one' || !d.row) return null;
    if (view.askingSex === d.row.id) return 'sex';
    return isWaiting(d, ctx.state) || view.changing === d.row.id ? 'same' : null;
}

/** The other two ways are offered with the question, and to a new person (nobody to be the same as). */
function otherWaysShown(ctx: StepContext, view: PairView, d: Drawn): boolean {
    return questionOf(ctx, view, d) === 'same' || view.mode === 'one' && d.row?.group === 'new' && !ctx.state.decisions.has(d.row.id) && d.fates.get(d.row.id) !== 'skipped';
}

function otherWaysHtml(): string {
    const W = strings.mergeWizard;
    return `<div class="merge-other-ways">${([['other', W.decOther], ['skip', W.decSkip]] as const).map(([k, label]) =>
        `<span><button type="button" class="link-button merge-dec" data-dec="${k}" aria-keyshortcuts="${escapeHtml(decKey(k))}">${escapeHtml(label)}</button>`
        + ` <span class="kbd" aria-hidden="true">${escapeHtml(decKey(k))}</span></span>`).join('')}</div>`;
}

/** A decided pair: what was decided in one sentence and Change, which asks again. */
function decidedHtml(ctx: StepContext, d: Drawn, pair: PairShown): string {
    const W = strings.mergeWizard;
    const row = d.row!;
    const kind = decisionKind(ctx.state, row);
    const own = ctx.state.decisions.has(row.id);
    const skipped = d.fates.get(row.id) === 'skipped';
    const joined = !skipped && (kind === 'same' || kind === 'other');
    let text = skipped ? W.rowSkipped : joined ? `${W.decSame} · ${W.decSameSub}` : `${W.decNew} · ${W.decNewSub}`;
    if (!own && !skipped) text = joined ? W.rowAuto : W.rowNew;
    const asked = joined && pair.tree && sexDiffers(pair.tree, pair.inc);
    const sex = asked ? chosenSexOf(ctx, pair.tree!) : null;
    if (asked) {
        text += ` · ${W.decidedSex(sex === 'import' ? W.genderOpt(sexWord(pair.inc), sourceName(ctx.choices.source)) : W.genderOpt(sexWord(pair.tree!), W.colTree(ctx.choices.targetName)))}`;
    }
    const line = escapeHtml(own ? W.decidedLine(text) : text).replace(/^[^:<]+:/, m => own ? `<b>${m}</b>` : m);
    // A new person left to itself has nothing to take back, a person left out by a setting of step 3 is changed there.
    const change = own || row.group === 'same' && !skipped
        ? `<button type="button" class="link-button merge-change">${escapeHtml(W.change)}</button>` : '';
    return `<div class="merge-decided"><span class="merge-decided-t">${line}</span>${change}</div>`
        + (sex ? `<p class="merge-sex-note">${escapeHtml(W.genderNote)}</p>` : '');
}

const ARROW = (d: string): string => `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;

/** The pair of the queue before or after the shown one; from a pair outside it (opened from the overview) the first that waits. */
function neighbour(view: PairView, d: Drawn, dir: -1 | 1): PersonId | null {
    const i = d.row ? view.queue.indexOf(d.row.id) : -1;
    if (i < 0) return dir > 0 ? view.queue.find(id => d.fates.get(id) === 'pending') ?? view.queue[0] ?? null : null;
    return view.queue[i + dir] ?? null;
}

/** One pair (spec 204 §5): its place, the two side by side, what is the same and what differs, the other ways or the decision, the way to everyone. */
function oneHtml(ctx: StepContext, view: PairView, d: Drawn): string {
    const W = strings.mergeWizard;
    const state = ctx.state;
    const row = d.row!;
    const pair = pairShown(state, view, row);
    if (!pair) return '';
    const { inc, cands, chosen, tree } = pair;
    const i = view.queue.indexOf(row.id);
    const title = i >= 0 ? escapeHtml(W.pairOf(i + 1, view.queue.length))
        : `<span class="merge-pn">${escapeHtml(nameText(inc))}</span>${yearText(inc) ? ` ${escapeHtml(yearText(inc))}` : ''}`;
    const move = (dir: -1 | 1, label: string, icon: string): string =>
        `<button type="button" class="merge-icon-btn merge-pair-move" data-move="${dir}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}"${neighbour(view, d, dir) ? '' : ' disabled'}>${ARROW(icon)}</button>`;
    const moves = view.queue.length > 1 || i < 0 && view.queue.length > 0
        ? `${move(-1, W.prevPair, 'M15 6l-6 6 6 6')}${move(1, W.nextPair, 'M9 6l6 6-6 6')}<span class="merge-keys">${keysHintHtml()}</span>` : '';
    const question = questionOf(ctx, view, d);
    const parts = [`<div class="merge-pair-head"><b class="merge-pair-title" tabindex="-1">${title}</b>${moves}</div>`];
    if (question === 'same' && cands.length > 1) parts.push(candidatesHtml(ctx, cands, chosen));
    parts.push(pairGridHtml(state, inc, tree, {
        target: W.colTree(ctx.choices.targetName), source: sourceName(ctx.choices.source), recordsOpen: view.recordsOpen === row.id, stack: isMobile(), diffFirst: window.matchMedia?.(MQ_PHONE_LANDSCAPE).matches ?? false,
    }));
    parts.push(whysHtml(ctx, row, pair));
    if (question === 'sex') parts.push(`<p class="merge-sex-wait">${escapeHtml(W.genderWait)}</p>`);
    else if (question === null) parts.push(decidedHtml(ctx, d, pair));
    if (otherWaysShown(ctx, view, d)) parts.push(otherWaysHtml());
    parts.push(recalcHtml(state, view));
    if (isWaiting(d, state) && question === 'same') parts.push(restHtml(state, d));
    const compare = ctx.step2
        ? `<button type="button" class="link-button merge-btn-preview" data-action="${tree ? 'compare' : 'preview'}"${tree ? ` data-tree="${escapeHtml(tree.id)}"` : ''}>${escapeHtml(tree ? strings.treePreview.comparePersons : strings.treePreview.preview)}</button>` : '';
    parts.push(`<div class="merge-pair-foot"><button type="button" class="link-button merge-show-all">${escapeHtml(W.showAllPeople(d.rows.length))}</button>${compare}</div>`);
    return parts.join('');
}

/** "The decision recalculated 3 suggestions for relatives (…). Decided pairs do not change." + Show, which lists them (K3.3). */
function recalcHtml(state: MergeState, view: PairView): string {
    const W = strings.mergeWizard;
    const ids = view.recalc;
    if (ids.length === 0 || view.mode === 'all' && !view.onlyRecalc) return '';
    const names = ids.map(id => state.incomingData.persons[id]).filter((p): p is Person => !!p).map(nameText);
    const list = names.length > 3 ? `${names.slice(0, 3).join(', ')}…` : names.join(', ');
    return `<p class="merge-recalc" role="status">${escapeHtml(W.recalc(ids.length, list))} `
        + `<button type="button" class="link-button merge-recalc-show">${escapeHtml(view.onlyRecalc ? W.showAll : W.recalcShow)}</button></p>`;
}

/** Why yes of a pair that shares its parents (one of them), a child or a partner with the tree's person. */
const FAMILY_REASONS: ReadonlySet<MatchReason> = new Set<MatchReason>(['name_gender_parents', 'child_of_matched', 'parent_of_matched', 'sibling_of_matched', 'partner_of_matched', 'partner_shared_children', 'partner_similarity']);

/** The ids of a person's parents, children or partners in one data set. */
function relativeIds(p: Person, data: StromData, rel: 'parents' | 'children' | 'partners'): PersonId[] {
    if (rel === 'parents') return p.parentIds;
    if (rel === 'children') return p.childIds;
    const ids: PersonId[] = [];
    for (const uid of p.partnerships) {
        const u = data.partnerships[uid];
        if (u) ids.push(u.person1Id === p.id ? u.person2Id : u.person1Id);
    }
    return ids;
}

/**
 * The file's person of a row and the tree's person it stands against share a
 * family: a parent, child or partner of the one is paired with the same
 * relative of the other, whatever the reasons of the pair say (a parent with
 * nothing but the exact name is still the joined child's parent).
 */
function sharesFamily(state: MergeState, row: PairRow, byIncoming: ReadonlyMap<PersonId, PersonId>): boolean {
    const treeId = treePersonOf(state, row);
    const p = state.incomingData.persons[row.id];
    const t = treeId ? state.existingData.persons[treeId] : undefined;
    if (!p || !t) return false;
    for (const rel of ['parents', 'children', 'partners'] as const) {
        const treeRelatives = new Set(relativeIds(t, state.existingData, rel));
        if (relativeIds(p, state.incomingData, rel).some(r => {
            const paired = byIncoming.get(r);
            return !!paired && treeRelatives.has(paired);
        })) return true;
    }
    return false;
}

/**
 * The undecided pairs (`fates` pending) the rest decides at once, and the ones
 * with the same parents, child or partner as the tree's person: added as new
 * they would double a family (a third parent, a second spouse of one name), so
 * they are decided one by one (134 N2) and Continue waits for them.
 */
export function restSplit(state: MergeState, rows: readonly PairRow[], fates: ReadonlyMap<PersonId, PersonFate>): { bulk: PersonId[]; oneByOne: PersonId[] } {
    const byIncoming = new Map<PersonId, PersonId>();
    for (const r of rows) {
        const t = treePersonOf(state, r);
        if (t) byIncoming.set(r.id, t);
    }
    const bulk: PersonId[] = [];
    const oneByOne: PersonId[] = [];
    for (const r of rows) {
        if (fates.get(r.id) !== 'pending') continue;
        const family = r.match?.reasons.some(x => FAMILY_REASONS.has(x)) || sharesFamily(state, r, byIncoming);
        (family ? oneByOne : bulk).push(r.id);
    }
    return { bulk, oneByOne };
}

/**
 * "117 pairs left. Decide all at once: Add all as new · Add none" (K3.4),
 * from BULK_FROM waiting pairs on; the pairs of one family are not among them,
 * a sentence says how many are decided one by one.
 */
function restHtml(state: MergeState, d: Drawn): string {
    const W = strings.mergeWizard;
    const { bulk, oneByOne } = restSplit(state, d.rows, d.fates);
    const waiting = bulk.length + oneByOne.length;
    if (waiting < BULK_FROM || bulk.length === 0) return '';
    const n = bulk.length;
    return `<div class="merge-rest" id="merge-rest"><span class="merge-rest-label">${escapeHtml(W.restLabel(waiting))}</span>`
        + `<button type="button" class="secondary" data-rest="reject">${escapeHtml(W.restAdd(n))}</button>`
        + `<button type="button" class="secondary" data-rest="skip">${escapeHtml(W.restSkip(n))}</button>`
        + `<span class="merge-rest-note">${oneByOne.length ? `${escapeHtml(W.restOneByOne(oneByOne.length))} ` : ''}${escapeHtml(W.restAddWarn)}</span></div>`;
}

/**
 * The import is a copy of the target: everyone joined, the write would change
 * nothing (13b). In scopes c) and d) a differing detail the rules keep is
 * still the import's to bring: step 4 decides it, so that is no copy.
 */
export function isCopyOfTarget(ctx: Pick<StepContext, 'counts' | 'choices'> & { plan?: MergePlan | null }): boolean {
    if (ctx.choices.mode === 'new' || !ctx.counts || !bringsNothingNew(ctx.counts, ctx.plan?.items)) return false;
    return !((ctx.choices.scope === 'c' || ctx.choices.scope === 'd' || ctx.choices.scope === 's') && ctx.counts.differencesKept > 0);
}

/** The pairs in numbers for the task line (spec 204 §2): found, joined by themselves, decided by hand. */
export function pairTally(state: MergeState): { of: number; auto: number; decided: number } {
    const rows = pairRows(state).filter(r => r.group !== 'new');
    const own = (r: PairRow): boolean => state.decisions.has(r.id);
    return {
        of: rows.length,
        auto: rows.filter(r => r.group === 'same' && !own(r)).length,
        decided: rows.filter(r => r.group === 'maybe' && own(r)).length,
    };
}

/** The view stands on one pair, nothing asked about it yet. */
function showRow(view: PairView, id: PersonId | null): void {
    view.mode = 'one';
    view.onlyRecalc = false;
    view.selected = id;
    view.askingSex = null;
    view.changing = null;
}

/** The overview is shown: the task line says so (`TaskContext.overview`). */
export function overviewShown(state: MergeState): boolean {
    return viewOf(state).mode === 'all';
}

/**
 * Step 2 opened (entered from another step, or the guide opened or resumed
 * on it, K10.5): on the first pair that waits, the waiting ones counted anew;
 * with none waiting on the overview, where every pair can be looked at and
 * changed. This runs only when the step opens.
 */
export function step2Opened(state: MergeState, plan: MergePlan | null): void {
    const view = viewOf(state);
    view.queue = [];
    const first = firstPending(pairRows(state), pendingPairs(plan));
    if (first) {
        showRow(view, first.id);
        return;
    }
    view.mode = 'all';
    view.askingSex = null;
    view.changing = null;
}

/**
 * "Next to decide (3)" chosen (K10.5): the first pair that waits, its title
 * to take the focus when the step is drawn. False when none waits.
 */
export function showFirstPending(state: MergeState, plan: MergePlan | null): boolean {
    const view = viewOf(state);
    const row = firstPending(pairRows(state), pendingPairs(plan));
    if (!row) return false;
    showRow(view, row.id);
    view.focus = 'pair';
    return true;
}

type StepHost = HTMLElement & { __step2?: StepContext; __step2Width?: boolean };

/** Esc: the question about the sex or the answers asked for again are taken back, the overview goes back to the pairs. True when there was something to close. */
export function closeStep2Overlay(): boolean {
    const host = document.getElementById('merge-step-body') as StepHost | null;
    const ctx = host?.__step2;
    if (!host || !ctx || host.dataset.step !== '2' || !host.querySelector('.merge-s2')) return false;
    const view = viewOf(ctx.state);
    if (view.askingSex) {
        view.askingSex = null;
        redraw(host, ctx, 'pair');
        return true;
    }
    if (view.changing) {
        view.changing = null;
        redraw(host, ctx, 'change');
        return true;
    }
    if (view.mode === 'all' && view.queue.length > 0) {
        backToPairs(host, ctx);
        return true;
    }
    // Someone opened from the overview with no pair to go back to.
    if (view.mode === 'one' && view.queue.length === 0) {
        view.mode = 'all';
        redraw(host, ctx, 'row');
        return true;
    }
    return false;
}

function backToPairs(host: HTMLElement, ctx: StepContext): void {
    const view = viewOf(ctx.state);
    const first = firstPending(pairRows(ctx.state), pendingPairs(ctx.plan));
    showRow(view, first?.id ?? view.queue[0] ?? null);
    redraw(host, ctx, 'pair');
}

export function renderStep2(host: HTMLElement, ctx: StepContext): void {
    const view = viewOf(ctx.state);
    lists.get(host)?.list.destroy();
    lists.delete(host);
    // A copy of the tree (13b): the task line says so, the comparison is behind a link.
    if (!view.showCopy && isCopyOfTarget(ctx)) {
        ctx.ask?.(null);
        host.innerHTML = `<button type="button" class="link-button merge-s2-show-copy">${escapeHtml(strings.mergeWizard.showComparison)}</button>`;
        host.querySelector<HTMLButtonElement>('.merge-s2-show-copy')?.addEventListener('click', () => {
            view.showCopy = true;
            view.focus = 'row';
            renderStep2(host, ctx);
        });
        return;
    }
    const oldList = host.querySelector<HTMLElement>('#merge-match-list');
    if (oldList) view.scrollTop = oldList.scrollTop;
    const d = drawData(ctx, view);
    host.innerHTML = view.mode === 'all'
        ? `<div class="merge-s2 is-all">${allHtml(ctx, view, d)}</div>`
        : `<div class="merge-s2 is-one" id="merge-pair">${oneHtml(ctx, view, d)}</div>`;
    if (view.mode === 'all') {
        fillList(host, ctx, view, d);
        const list = host.querySelector<HTMLElement>('#merge-match-list');
        if (list && view.scrollTop) list.scrollTop = view.scrollTop;
    } else {
        host.scrollTop = 0;
    }
    wire(host, ctx, view);
    // The question stands above the footer before the focus moves (the primary button gives way, or comes back).
    ask(ctx, view, d);
    setFocus(host, ctx, view, d);
    installKeys(host);
    watchWidth(host);
    attachScrollHint(host, true);
}

/** The answers of the pair shown, above the footer (spec 204 §3). */
function ask(ctx: StepContext, view: PairView, d: Drawn): void {
    const W = strings.mergeWizard;
    const question = questionOf(ctx, view, d);
    const pair = question && d.row ? pairShown(ctx.state, view, d.row) : null;
    if (!question || !pair) {
        ctx.ask?.(null);
        return;
    }
    if (question === 'sex') {
        ctx.ask?.(W.genderAsk, [
            { key: 'mine', label: sexWord(pair.tree!), sub: W.colTree(ctx.choices.targetName), kbd: '1', act: () => decide(ctx, 'same', 'mine') },
            { key: 'import', label: sexWord(pair.inc), sub: sourceName(ctx.choices.source), kbd: '2', act: () => decide(ctx, 'same', 'import') },
        ], { label: W.genderUndo, act: () => { closeStep2Overlay(); } });
        return;
    }
    // Asked again (Change): the answer that holds is marked.
    const kind = view.changing ? decisionKind(ctx.state, d.row!) : null;
    const mark = (on: boolean): { pressed?: boolean } => view.changing ? { pressed: on } : {};
    ctx.ask?.(W.taskPairsQ, [
        { key: 'same', label: W.decSame, sub: W.decSameSub, kbd: decKey('same'), act: () => decide(ctx, 'same'), ...mark(kind === 'same' || kind === 'other') },
        { key: 'new', label: W.decNew, sub: W.decNewSub, kbd: decKey('new'), act: () => decide(ctx, 'new'), ...mark(kind === 'new') },
    ]);
}

function setFocus(host: HTMLElement, ctx: StepContext, view: PairView, d: Drawn): void {
    const want = view.focus;
    view.focus = null;
    if (!want) return;
    const title = host.querySelector<HTMLElement>('.merge-pair-title');
    const row = host.querySelector<HTMLElement>('.merge-item[aria-selected="true"]');
    const target = want === 'question' ? document.getElementById('merge-answer')
        : want === 'change' ? host.querySelector<HTMLElement>('.merge-change') ?? title
        // After the last answer the way on; no answer is ever focused by itself.
        : want === 'pair' && questionOf(ctx, view, d) === null && waitingCount(d) === 0 ? document.getElementById('merge-next')
        : want === 'pair' ? title : null;
    (target && target.getClientRects().length > 0 ? target : title ?? row)?.focus({ preventScroll: true });
}

/** The window crossing the phone's width (a turn, a resize): step 2 drawn again in its other form. */
function watchWidth(host: StepHost): void {
    if (host.__step2Width || typeof window.matchMedia !== 'function') return;
    host.__step2Width = true;
    for (const mq of [MQ_MOBILE, MQ_PHONE_BAR]) {
        window.matchMedia(mq).addEventListener?.('change', () => {
            const ctx = host.__step2;
            if (!ctx || host.dataset.step !== '2' || !host.isConnected || !host.querySelector('.merge-s2')) return;
            redraw(host, ctx);
        });
    }
}

/** The view changed (the pair, the overview, a candidate): the step drawn again, the focus where it belongs. */
function redraw(host: HTMLElement, ctx: StepContext, focus: PairView['focus'] = null): void {
    viewOf(ctx.state).focus = focus;
    renderStep2(host, ctx);
}

function hostOf(): HTMLElement | null {
    return document.getElementById('merge-step-body');
}

/**
 * An answer to the pair shown (by its button or its key); then the next pair
 * that waits. Yes to a man and a woman asks for the sex first: nothing is
 * decided until it is chosen.
 */
function decide(ctx: StepContext, kind: DecKind, sex?: 'mine' | 'import'): void {
    const env = ctx.step2;
    const view = viewOf(ctx.state);
    const row = view.selected ? pairRows(ctx.state).find(r => r.id === view.selected) ?? null : null;
    if (!env || !row) return;
    view.showCopy = true;
    if (kind === 'other') {
        env.other(row.id);
        return;
    }
    const pair = pairShown(ctx.state, view, row);
    if (kind === 'same' && (!pair?.tree || !row.match)) return;
    if (kind === 'same' && !sex && asksSex(ctx, pair!)) {
        const host = hostOf();
        view.askingSex = row.id;
        if (host) redraw(host, ctx, 'question');
        return;
    }
    let decision: PairDecision | null;
    if (kind === 'skip') decision = 'skip';
    else if (kind === 'new') decision = row.group === 'new' ? null : 'reject';
    else decision = pair!.tree!.id !== row.match!.existingId ? { type: 'manual_match', targetId: pair!.tree!.id } : 'confirm';
    // A decision that waited goes on to the next one that waits; a changed one stays where it is.
    const waited = pendingPairs(ctx.plan).has(row.id);
    if (waited) view.advanceFrom = row.id;
    view.focus = waited ? 'pair' : 'change';
    view.askingSex = null;
    view.changing = null;
    view.checked.delete(row.id);
    env.decide(row.id, decision, kind === 'same' ? sex : undefined);
}

/** A join ticked or not: the box, the row's state and Undo the joins of the selected. */
function setChecked(host: HTMLElement, view: PairView, id: PersonId, on: boolean): void {
    if (on) view.checked.add(id);
    else view.checked.delete(id);
    const item = host.querySelector<HTMLElement>(`#merge-match-list .merge-item[data-incoming-id="${CSS.escape(id)}"]`);
    item?.setAttribute('aria-checked', String(on));
    const box = item?.querySelector<HTMLInputElement>('.merge-item-check');
    if (box) box.checked = on;
    const unjoin = host.querySelector<HTMLButtonElement>('.merge-unjoin');
    if (unjoin) unjoin.disabled = view.checked.size === 0;
}

/** The rest decided at once, with a way back in the toast. */
function decideRest(ctx: StepContext, view: PairView, decision: 'reject' | 'skip'): void {
    const env = ctx.step2;
    if (!env) return;
    const W = strings.mergeWizard;
    const d = drawData(ctx, view);
    const { bulk } = restSplit(ctx.state, d.rows, d.fates);
    const from = view.selected;
    view.showCopy = true;
    view.advanceFrom = from;
    view.focus = 'pair';
    env.decideMany(bulk, decision);
    getUI().showToast(decision === 'reject' ? W.restDoneAdd(bulk.length) : W.restDoneSkip(bulk.length), 8000, {
        kind: 'merge-guide',
        action: {
            label: W.undo,
            run: () => {
                // Only what still stands as the rest was decided.
                const back = bulk.filter(id => ctx.state.decisions.get(id)?.type === decision);
                if (hostOf()?.dataset.step === '2') {
                    showRow(view, from);
                    view.focus = 'pair';
                }
                env.decideMany(back, null);
            },
        },
        clearOf: '#merge-modal .merge-actions',
    });
}

function openFromList(host: HTMLElement, ctx: StepContext, id: PersonId): void {
    showRow(viewOf(ctx.state), id);
    redraw(host, ctx, 'pair');
    // Nothing waits: the focus stays with the person opened, not with the way on.
    host.querySelector<HTMLElement>('.merge-pair-title')?.focus({ preventScroll: true });
}

function moveTo(host: HTMLElement, ctx: StepContext, dir: -1 | 1): boolean {
    const view = viewOf(ctx.state);
    const next = neighbour(view, drawData(ctx, view), dir);
    if (!next) return false;
    showRow(view, next);
    redraw(host, ctx);
    return true;
}

function wire(host: StepHost, ctx: StepContext, view: PairView): void {
    const env = ctx.step2;
    // The keys reach the step through the window's handler (installKeys) with this context.
    host.__step2 = ctx;
    const on = (sel: string, act: (el: HTMLButtonElement) => void): void =>
        host.querySelectorAll<HTMLButtonElement>(sel).forEach(b => b.addEventListener('click', () => act(b)));
    on('.merge-recalc-show', () => {
        view.onlyRecalc = !view.onlyRecalc;
        view.mode = 'all';
        view.query = '';
        view.scrollTop = 0;
        redraw(host, ctx, 'row');
    });
    if (view.mode === 'all') {
        const q = host.querySelector<HTMLInputElement>('.merge-s2-q');
        q?.addEventListener('input', () => {
            view.query = q.value;
            const list = host.querySelector<HTMLElement>('#merge-match-list');
            if (list) list.scrollTop = 0;
            fillList(host, ctx, view, drawData(ctx, view));
        });
        const list = host.querySelector<HTMLElement>('#merge-match-list');
        const idOf = (t: EventTarget | null): PersonId | undefined => (t as HTMLElement | null)?.closest<HTMLElement>('[data-incoming-id]')?.dataset.incomingId as PersonId | undefined;
        list?.addEventListener('click', e => {
            const id = idOf(e.target);
            if (id && !(e.target as HTMLElement).closest('.merge-item-check')) openFromList(host, ctx, id);
        });
        list?.addEventListener('change', e => {
            const box = (e.target as HTMLElement).closest<HTMLInputElement>('.merge-item-check');
            const id = idOf(box);
            if (box && id) setChecked(host, view, id, box.checked);
        });
        on('.merge-back-pairs', () => backToPairs(host, ctx));
        on('.merge-unjoin', () => {
            if (!env || view.checked.size === 0) return;
            const ids = [...view.checked];
            view.checked.clear();
            view.showCopy = true;
            view.focus = 'row';
            env.decideMany(ids, 'reject');
        });
        on('.merge-reanalyze', () => env?.reanalyze());
        return;
    }
    on('.merge-show-all', () => {
        view.mode = 'all';
        view.query = '';
        view.scrollTop = 0;
        view.askingSex = null;
        view.changing = null;
        redraw(host, ctx, 'row');
    });
    on('.merge-change', () => {
        const row = view.selected ? pairRows(ctx.state).find(r => r.id === view.selected) : undefined;
        if (!row || !env) return;
        // A person of no pair has no Yes or No to choose again: the decision is taken back.
        if (row.group === 'new') {
            view.focus = 'change';
            env.decide(row.id, null);
            return;
        }
        view.changing = row.id;
        redraw(host, ctx);
        host.querySelector<HTMLElement>('.merge-pair-title')?.focus({ preventScroll: true });
    });
    on('.merge-pair-move', b => {
        const dir = b.dataset.move;
        moveTo(host, ctx, Number(dir) as -1 | 1);
        const again = host.querySelector<HTMLButtonElement>(`.merge-pair-move[data-move="${dir}"]`);
        (again && !again.disabled ? again : host.querySelector<HTMLElement>('.merge-pair-move:not(:disabled)'))?.focus({ preventScroll: true });
    });
    on('.merge-records-more', () => {
        view.recordsOpen = view.recordsOpen === view.selected ? null : view.selected;
        redraw(host, ctx);
        host.querySelector<HTMLElement>('.merge-records-more')?.focus();
    });
    on('.merge-dec', b => decide(ctx, b.dataset.dec as DecKind));
    on('[data-rest]', b => decideRest(ctx, view, b.dataset.rest as 'reject' | 'skip'));
    on('.merge-btn-preview', b => {
        if (!env || !view.selected) return;
        if (b.dataset.action === 'compare') env.compare(view.selected, b.dataset.tree as PersonId | undefined);
        else env.preview(view.selected);
    });
    host.querySelector<HTMLElement>('.merge-cands')?.addEventListener('change', e => {
        const radio = (e.target as HTMLElement).closest<HTMLInputElement>('input[name="merge-cand"]');
        if (!radio || !view.selected) return;
        view.cand.set(view.selected, radio.value as PersonId);
        redraw(host, ctx);
        host.querySelector<HTMLInputElement>(`input[name="merge-cand"][value="${CSS.escape(radio.value)}"]`)?.focus();
    });
}

/** A key typed into a field, or with a modifier, is the field's own. */
function isTyping(e: KeyboardEvent): boolean {
    if (e.ctrlKey || e.metaKey || e.altKey) return true;
    const t = e.target as HTMLElement | null;
    if (!t) return false;
    if (t.isContentEditable) return true;
    const tag = t.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') {
        const type = (t as HTMLInputElement).type;
        return type !== 'checkbox' && type !== 'radio' && type !== 'button';
    }
    return false;
}

/** ↑ ↓ in the overview: the next person of the list, over the parts' heads. */
function moveInList(host: HTMLElement, view: PairView, dir: -1 | 1): boolean {
    const now = lists.get(host);
    if (!now) return false;
    let i = now.lines.findIndex(l => 'row' in l && l.row.id === view.selected);
    do i += dir; while (now.lines[i] && 'head' in now.lines[i]);
    const line = now.lines[i];
    if (!line || !('row' in line)) return false;
    view.selected = line.row.id;
    now.list.refresh(now.lines.length, now.html);
    now.list.reveal(i);
    host.querySelector<HTMLElement>('.merge-item[aria-selected="true"]')?.focus({ preventScroll: true });
    return true;
}

/**
 * The keys of step 2 (§4, §10): the answers' letters of the pair that is
 * asked about, 1 and 2 for the sex, ↑ ↓ for the previous and next pair (in
 * the overview for the list), on the guide's window only (not a global
 * handler), and only when the focus is not in a field. Enter answers nothing.
 */
function installKeys(host: HTMLElement): void {
    const modal = host.closest<HTMLElement>('#merge-modal') ?? document.getElementById('merge-modal');
    if (!modal || modal.dataset.step2Keys === '1') return;
    modal.dataset.step2Keys = '1';
    modal.addEventListener('keydown', e => {
        const body = hostOf() as StepHost | null;
        if (!body || body.dataset.step !== '2' || e.defaultPrevented || isTyping(e) || !body.querySelector('.merge-s2')) return;
        const ctx = body.__step2;
        if (!ctx) return;
        const view = viewOf(ctx.state);
        const target = e.target as HTMLElement;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            const dir = e.key === 'ArrowDown' ? 1 : -1;
            // The candidates (a radio group) and the open way keep their own arrows.
            if (target.closest?.('.merge-cands, .merge-progress')) return;
            if (view.mode === 'all') {
                if (moveInList(body, view, dir)) e.preventDefault();
            } else if (moveTo(body, ctx, dir)) {
                e.preventDefault();
                body.querySelector<HTMLElement>('.merge-pair-title')?.focus({ preventScroll: true });
            }
            return;
        }
        // On a row of the overview Space ticks a join (its box is the mouse's) and Enter opens the pair.
        const item = target.closest?.<HTMLElement>('.merge-item');
        const id = item?.dataset.incomingId as PersonId | undefined;
        if (id && e.key === ' ' && item!.hasAttribute('aria-checked')) {
            e.preventDefault();
            setChecked(body, view, id, !view.checked.has(id));
            return;
        }
        if (id && e.key === 'Enter') {
            e.preventDefault();
            openFromList(body, ctx, id);
            return;
        }
        if (e.key.length !== 1) return;
        const d = drawData(ctx, view);
        const question = questionOf(ctx, view, d);
        if (question === 'sex') {
            if (e.key !== '1' && e.key !== '2') return;
            e.preventDefault();
            decide(ctx, 'same', e.key === '1' ? 'mine' : 'import');
            return;
        }
        const key = e.key.toUpperCase();
        const kind = DEC_ORDER.find(k => decKey(k).toUpperCase() === key);
        // Only what the pair shown offers: the answers with the question, the other two with their links.
        if (!kind || !(kind === 'same' || kind === 'new' ? question === 'same' : otherWaysShown(ctx, view, d))) return;
        e.preventDefault();
        decide(ctx, kind);
    });
}
