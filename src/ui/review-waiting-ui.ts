/**
 * Tasks to reconsider in "What waits" (spec 194 U4 §1, §2, §7): a group of its
 * own under Decide, after Hypotheses and Conflicts. Its band says how many
 * tasks and how many with the agent's proposal and, once, the changes that
 * marked them (H… opens the hypothesis' card, X… the conflict, a person their
 * place in the tree). Each task's row: its number and wording (cut at three
 * lines, "More ›"), its people, when it was made (or dropped), what changed
 * since, the agent's proposal and its reason, the new wording as a diff or the
 * task it merges into; the proposal's action first, then Keep / Give up. A
 * person's task given up asks in its row. A decision goes through the bridge
 * (`POST review`, no terminal, no mark), the row leaves at once, a toast says
 * it with Undo (`POST review/undo`). A refusal is said at the row; a list
 * changed meanwhile is read again. The research not answering: the group as
 * last said, as of when, its buttons off.
 *
 * Reconsider with the agent (§1, a computer with the research's agent): its
 * estimate (`POST review/run {dry}`, by the list's print), the run asked as a
 * tree check's is (`POST review/run`: a task first in the queue, through the
 * bridge, the AI badge alone; D1: with no run at work, at once in the research's
 * terminal, AI + the terminal, and a waiting run's "Start now" the same), its
 * state under the band (waiting, n of N, the
 * research's own run, stopping, not finished), Stop, the row the agent is on,
 * one toast when its proposals are ready. In the overview's own window the
 * writes are the main window's (`review` action), the rest is drawn there.
 *
 * All as proposed and the selection (§3): the band asks in place with what the
 * proposals do counted ("Keep 1 · Reword 1 · … · Skipped: 1"), Apply sends one
 * `POST review {do: proposal}`; one toast with Undo takes the whole write back.
 * A box before each row, "Select all tasks to reconsider" and the bar (As
 * proposed / Keep / Give up, Apply) as Hypotheses and Conflicts have them
 * (`decide-bulk-ui.ts`, one group at a time). A person's task is given up or
 * merged only in its row: skipped, its row says so.
 *
 * Decided by the agent (K6.6, `task.review.agent`): where the agent decides by itself, a list of its own beside the
 * group – each task, what became of it, the agent's reason, Undo while it can be taken back. None of it waits, so it
 * counts nowhere; of the marked tasks only those that wait for a person count.
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import type { Person, PersonId } from '../types.js';
import {
    TASK_REVIEW_FEATURE, TASK_REVIEW_RUN_FEATURE, WORK_TASKS_FEATURE, researchDeviceAllows, researchLinkMark, reviewPersonCount, reviewWaitsForPerson,
    REVIEW_DECIDED_DIDS, type LiveReview, type ReviewChange, type ReviewDecidedDid, type ReviewDecidedItem, type ReviewItem, type ReviewRunInfo,
} from '../research-link.js';
import {
    onReviewRunDone, postReview, reviewRunStartsInTerminal, runReview, stopReview, syncReview, undoReview,
    type ReviewDecideBody, type ReviewDecided, type ReviewWindowWrite, type ReviewDo, type ReviewRunAsked, type ReviewUndone, type ReviewWriteRefused, type ReviewWriteResult,
} from '../research-review-write.js';
import {
    DECIDED_STEP, decidedKey, decidedList, decidedPaged, decidedQuery, dropDecidedRow, fetchDecidedPage, lateDecidedRow, moreDecided, retryDecidedList,
    type DecidedAsk, type DecidedList, type DecidedPageResult,
} from '../research-decided-pages.js';
import { researchAgentless } from '../research-others.js';
import { getUI } from '../ui-ref.js';
import { researchActionLabel, researchBridgeActionLabel } from './research-open-mark.js';
import { withBusyRetry } from '../research-directions.js';
import { directionRetryHelps } from '../research-directions-write.js';
import { shownName } from '../person-name.js';
import { foldSearch2, idNumber, matchDoc, type SearchDoc, type SearchHit, type SearchToken } from '../section-search-match.js';
import { getCurrentLanguage } from '../strings.js';
import { TASK_HANDED_CODE, taskHandedText } from '../task-handed.js';
import { directionRefusedText } from './research-directions-ui.js';
import { personByRefn } from './research-offline-ui.js';
import { el, overviewViewing, researchDateLabel, researchSession, type LiveSession } from './research-ui.js';
import { RowBusy } from './row-busy.js';
import { phoneReviewChangeText } from './phone-review.js';
import { busyStatusEl } from './busy.js';
import {
    clearDecideBatchRun, clearDecideSelection, decideBatchSummary, decideSelection, pruneDecideSelection, reviewPartsText,
    startDecideBatchRun, type DecideChoice, type DecideEntry, type DecideReviewEntry,
} from '../research-decide-bulk.js';
import { undoInToast } from './toast.js';
import { uiModule } from './module.js';
import { inDeviceMode } from './device-mode-ui.js';
import { researchWorking } from './queue-work-dialog.js';

type Mode = 'docked' | 'overlay' | 'sheet' | 'window';

/** Rows the group shows at first, and how many more each "Next 20 ›" adds (§7). */
export const REVIEW_ROWS_STEP = 20;
/** Changes the band names before "and N more". */
const BAND_CHANGES = 3;
/** People a row names before "+N". */
const ROW_PEOPLE = 3;
/** How long the toast of a decision stays (with Undo). */
const TOAST_MS = 8000;
/** An estimate not said is asked again at a redraw after this long. */
const ESTIMATE_AGAIN_MS = 3000;
/** The key of the group's fold in `waitingView.open`, and of the rows shown (`group:review:40`). */
export const REVIEW_OPEN_KEY = 'group:review';
/** The same of what the agent decided (`group:reviewDecided:40`). */
export const REVIEW_DECIDED_OPEN_KEY = 'group:reviewDecided';

/** Rows with a decision on its way ("Saving…"; their buttons off). */
const reviewRows = new RowBusy();
/** What a refused decision says at its row (task → the text). */
const reviewProblems = new Map<string, string>();
/** "Try again" of a refused decision, where another try may help (a busy or silent research). */
const reviewRetries = new Map<string, () => void>();
/** Rows whose whole wording is shown ("More ›" pressed). */
const reviewFull = new Set<string>();
/** The row whose person's task asks before it is given up (null: none). */
let reviewAsking: { task: string; what: ReviewDo } | null = null;
/** Runs of the agent asked here (their id): "Reconsidering n of N"; another one is the research's own (Q3). */
const ownRuns = new Set<string>();
/** Runs asked to stop here (their id): "Stopping…" while the research says them waiting or at work. */
const stoppingRuns = new Set<string>();
/** A run's estimate by the research and the list's print (`R…:rev`; null: asked, or none said). */
const runEstimates = new Map<string, [number, number] | null>();
/** Researches that refused a run for want of an agent (403 `review.agentless`): F0 said in its place. */
const agentlessSaid = new Set<string>();
/** A run asked and not answered yet (its button off). */
let runAsking = false;
/** Runs started here in the research's terminal (D1; id → when): "starting in the terminal" while the research says them waiting. */
const terminalRuns = new Map<string, number>();
/** How long a run started in the terminal is said so while it still waits; then "Start now" is offered again. */
const TERMINAL_START_MS = 120_000;
/** Rows skipped by the last "All as proposed" or the bar (task → the research's code): said at the row. */
const reviewSkipped = new Map<string, string>();
/** "All as proposed" asking in the band (its research), and whether its write is on its way. */
let reviewConfirm: { rid: string; saving: boolean } | null = null;

/** Test hook: every row at rest, nothing said, nothing asked. */
export function resetReviewRows(): void {
    reviewRows.clear();
    reviewProblems.clear();
    reviewRetries.clear();
    reviewFull.clear();
    reviewAsking = null;
    ownRuns.clear();
    stoppingRuns.clear();
    runEstimates.clear();
    agentlessSaid.clear();
    runAsking = false;
    terminalRuns.clear();
    reviewSkipped.clear();
    reviewConfirm = null;
}

/**
 * A person's task to ask in its row before it is given up (spec 194 U4 §4: "Give up…" of its ⋯ in the Queue): the
 * row asks as its own Give up asks; another row asking stops asking.
 */
export function askReviewDropOf(task: string): void {
    reviewAsking = { task, what: 'drop' };
}

/** The tasks to reconsider a change marked (a hypothesis decided: `hypothesis`, its H…). */
export function reviewMarkedBy(items: readonly ReviewItem[] | null | undefined, kind: ReviewChange['kind'], ref: string): ReviewItem[] {
    return (items ?? []).filter(x => x.review.changes.some(c => c.kind === kind && c.ref === ref));
}

/** The research's tasks to reconsider read now (none without `task.review`). */
export function reviewItemsOf(s: LiveSession | null | undefined): readonly ReviewItem[] {
    return s?.features?.includes(TASK_REVIEW_FEATURE) ? s.reviewItems ?? [] : [];
}

/**
 * "Out of the queue to reconsider: n" over the Queue (§4): the tasks marked that stand outside it — the research's
 * `queueCounts.review`, else the marked ones that are no person's (those stay queued). 0: nothing said.
 */
export function reviewOutOfQueue(s: LiveSession | null | undefined): number {
    if (!s?.features?.includes(TASK_REVIEW_FEATURE) || !s.review) return 0;
    return Math.max(0, s.queueCounts?.review ?? s.review.count - s.review.human);
}

/** A change's sentence in plain words, by the tree's names (the queue's note, the Table's bubble). */
export function reviewChangePlain(c: ReviewChange): string {
    const refs = [c.ref, c.outcome].filter((x): x is string => !!x);
    const people: Record<string, { name: string }> = {};
    for (const ref of refs) {
        const p = personByRefn(ref);
        if (p) people[ref] = { name: shownName(p) };
    }
    return phoneReviewChangeText(c, people);
}

/** What the main window knows of the runs (asked there, stopping, refused for want of an agent): the overview's window draws it. */
export function reviewRunWindowState(): { own: string[]; stopping: string[]; agentless: string[] } {
    return { own: [...ownRuns], stopping: [...stoppingRuns], agentless: [...agentlessSaid] };
}

/** The main window's state of the runs taken in the overview's window (ids as strings only). */
export function applyReviewRunWindowState(raw: unknown): void {
    if (!raw || typeof raw !== 'object') return;
    const r = raw as Record<string, unknown>;
    const ids = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length <= 200).slice(0, 50) : [];
    for (const id of ids(r.own)) ownRuns.add(id);
    stoppingRuns.clear();
    for (const id of ids(r.stopping)) stoppingRuns.add(id);
    for (const id of ids(r.agentless)) agentlessSaid.add(id);
}

/** The main window's answer to a review write, as the window reads it (none, or not one: no answer). */
export function readReviewWindowAnswer<T>(raw: unknown): ReviewWriteResult<T> {
    const r = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null;
    if (r?.ok === true) {
        if ('done' in r && (!Array.isArray(r.done) || !Array.isArray(r.skipped))) return windowSilent();
        return r as unknown as ReviewWriteResult<T>;
    }
    if (r?.ok === false && typeof r.code === 'string' && typeof r.errorCode === 'string') return r as unknown as ReviewWriteRefused;
    return windowSilent();
}

function windowSilent(): ReviewWriteRefused {
    return { ok: false, code: 'network', status: 0, errorCode: '', retryAfter: null, reason: '' } as ReviewWriteRefused;
}

/** The run waiting or at work (null: none). */
function activeRun(review: LiveReview | undefined): ReviewRunInfo | null {
    const run = review?.run;
    return run && (run.state === 'queued' || run.state === 'running') ? run : null;
}

// The end of a run said once, in the window whose research it is (the main window: the overview's window takes no status).
onReviewRunDone((holder, run) => {
    try { getUI().reviewRunDone(holder as LiveSession, run); } catch { /* no UI (tests of the data) */ }
});

/** The rows with a decision on their way (the overview's own window draws them as the main window has them). */
export function reviewRowsWindowState(): { busy: string[]; problems: Record<string, string> } {
    return { busy: reviewRows.ids(), problems: Object.fromEntries(reviewProblems) };
}

/** The tasks to reconsider of a research: the band's counts and the rows read (null: none, the group is not drawn). */
export interface ReviewGroup {
    review: LiveReview;
    /** The tasks as read last (empty while not read yet: the band alone). */
    items: ReviewItem[];
    /** More than the research gave (`truncated`): how many past them. */
    beyond: number;
}

/** The research's tasks to reconsider, when it says any (`task.review`, count above 0). */
export function reviewGroupOf(s: LiveSession | null | undefined): ReviewGroup | null {
    if (!s || !s.features?.includes(TASK_REVIEW_FEATURE) || !s.review || s.review.count <= 0) return null;
    const items = s.reviewItems ?? [];
    return { review: s.review, items, beyond: s.reviewMore ? Math.max(0, s.review.count - items.length) : 0 };
}

/** How many tasks to reconsider count as to do (the heading, the chips, the phase): those that wait for a person. */
export function reviewTodoCount(s: LiveSession | null | undefined): number {
    return reviewPersonCount(reviewGroupOf(s)?.review);
}

/** What the agent decided itself (`task.review.agent`, K6.6), the newest first; empty: nothing drawn. */
export function reviewDecidedOf(s: LiveSession | null | undefined): readonly ReviewDecidedItem[] {
    return s?.features?.includes(TASK_REVIEW_FEATURE) && s.review?.decided ? s.reviewDecided ?? [] : [];
}

/** How many the agent decided at all (the research's count; an older research: of its latest hundred). */
export function reviewDecidedTotal(s: LiveSession | null | undefined): number {
    const items = reviewDecidedOf(s).length;
    return items === 0 ? 0 : Math.max(s?.review?.decided?.total ?? s?.review?.decided?.count ?? 0, items);
}

/** What "Decided by the agent" shows now: its rows, and for a research that gives all of it the list read by pages. */
export interface DecidedShown {
    /** The band is drawn. */
    on: boolean;
    /** The rows had (the pages read, else the latest hundred searched here). */
    items: readonly ReviewDecidedItem[];
    /** The pages (null: an older research, one that does not answer now, or a folded list that reads nothing). */
    list: DecidedList | null;
    /** Searching and not answered yet: what was found is not known. */
    pending: boolean;
    /** How many the search finds. */
    found: number;
}

/**
 * The words of the new wording against the old one (§2): what went `<del>`, what came `<ins>`, the rest as it
 * was; everything escaped. Long texts whose table would be too large: the old one out, the new one in.
 */
export function reviewDiffHtml(old: string, neu: string): string {
    const a = old.split(/\s+/).filter(Boolean);
    const b = neu.split(/\s+/).filter(Boolean);
    const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    type Op = { kind: 'same' | 'del' | 'ins'; word: string };
    const ops: Op[] = [];
    if (a.length * b.length > 250_000) {
        for (const w of a) ops.push({ kind: 'del', word: w });
        for (const w of b) ops.push({ kind: 'ins', word: w });
    } else {
        // The longest common run of words from each place on (suffixes), walked from the start: a change's old words first.
        const n = a.length;
        const m = b.length;
        const lcs: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
        for (let i = n - 1; i >= 0; i--) {
            for (let j = m - 1; j >= 0; j--) {
                lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
            }
        }
        let i = 0;
        let j = 0;
        while (i < n || j < m) {
            if (i < n && j < m && a[i] === b[j]) { ops.push({ kind: 'same', word: a[i] }); i++; j++; }
            else if (j >= m || (i < n && lcs[i + 1][j] >= lcs[i][j + 1])) { ops.push({ kind: 'del', word: a[i] }); i++; }
            else { ops.push({ kind: 'ins', word: b[j] }); j++; }
        }
    }
    const parts: string[] = [];
    for (let k = 0; k < ops.length;) {
        const kind = ops[k].kind;
        const words: string[] = [];
        while (k < ops.length && ops[k].kind === kind) words.push(esc(ops[k++].word));
        const text = words.join(' ');
        parts.push(kind === 'same' ? text : `<${kind}>${text}</${kind}>`);
    }
    return parts.join(' ');
}

/** The people of the tree holding a hypothesis or a conflict (its card opens at the first). */
function holderOf(kind: 'hypotheses' | 'conflicts', id: string): PersonId | null {
    for (const [pid, p] of Object.entries(DataManager.getData().persons ?? {})) {
        if (p?.isPlaceholder) continue;
        if ((p?.research?.[kind] ?? []).some(x => x.id === id)) return pid as PersonId;
    }
    return null;
}

/** A sentence with one link in it: the string made with a placeholder, the link put in its place. */
const SLOT = '\u0001';
function withLink(host: HTMLElement, text: string, link: HTMLElement | null): void {
    const at = text.indexOf(SLOT);
    if (at < 0 || !link) {
        host.append(text.split(SLOT).join(link?.textContent ?? ''));
        return;
    }
    host.append(text.slice(0, at), link, text.slice(at + SLOT.length));
}

/** A change's key: the same change of several tasks is named once in the band. */
const changeKey = (c: ReviewChange): string => `${c.kind}|${c.ref}|${c.outcome ?? ''}`;

/** The search's doc of a task to reconsider: its wording, number, people, what changed and the proposal (§1). */
function reviewSearchDoc(item: ReviewItem): SearchDoc {
    const people = (item.persons ?? []).map(ref => personByRefn(ref)).filter((p): p is Person => !!p).map(p => shownName(p));
    const refs = item.review.changes.flatMap(c => [c.ref, c.outcome ?? '', c.title ?? '']);
    const prop = item.review.proposal;
    const hypo = item.review.changes.find(c => c.kind === 'hypothesis')?.ref;
    const hay = [item.text, item.task, ...people, ...(item.persons ?? []), ...refs, prop?.why, prop?.text, prop?.into].filter(Boolean).join(' ');
    return { hay: foldSearch2(hay), tn: idNumber(item.task), hn: idNumber(hypo) };
}

/** The tasks a search finds, with what matched (no search: all). */
export function reviewSearch(items: readonly ReviewItem[], toks: readonly SearchToken[]): { shown: ReviewItem[]; hits: Map<string, SearchHit> } {
    const hits = new Map<string, SearchHit>();
    if (toks.length === 0) return { shown: [...items], hits };
    const shown: ReviewItem[] = [];
    for (const item of items) {
        const hit = matchDoc(reviewSearchDoc(item), toks);
        if (!hit) continue;
        shown.push(item);
        hits.set(item.task, hit);
    }
    return { shown, hits };
}

/** What the agent decided that a search finds: by the wording, number, people and the reason. */
export function reviewDecidedSearch(items: readonly ReviewDecidedItem[], toks: readonly SearchToken[]): ReviewDecidedItem[] {
    if (toks.length === 0) return [...items];
    return items.filter(item => {
        const people = (item.persons ?? []).map(ref => personByRefn(ref)).filter((p): p is Person => !!p).map(p => shownName(p));
        const hay = [item.text, item.task, ...people, ...(item.persons ?? []), item.why, item.was, item.into].filter(Boolean).join(' ');
        return !!matchDoc({ hay: foldSearch2(hay), tn: idNumber(item.task), hn: idNumber(undefined) }, toks);
    });
}

/** How many rows the group (or the list `key`) shows now (20, then 20 more at each "Next 20 ›"). */
export function reviewRowsShown(open: ReadonlyMap<string, boolean>, listKey = REVIEW_OPEN_KEY): number {
    let n = REVIEW_ROWS_STEP;
    for (const key of open.keys()) {
        const m = key.startsWith(`${listKey}:`) ? Number(key.slice(listKey.length + 1)) : 0;
        if (Number.isInteger(m)) n = Math.max(n, m);
    }
    return n;
}

/**
 * What a refused write of the tasks to reconsider says (1224): a busy research and one that does not answer in words
 * of their own, not the directions' ("Directions can be changed once it runs"); the rest as a direction's refusal.
 */
export function reviewRefusedText(r: ReviewWriteRefused): string {
    const k = strings.research.reconsider;
    return r.code === 'busy' ? k.errBusy : r.code === 'network' ? k.errDown : directionRefusedText(r);
}

export const reviewWaitingMethods = uiModule({
    /**
     * The research does not answer now (§7, F2): the group as last said, its buttons off; null when it answers.
     * The text is "As of …, the research is not running." with when it last answered.
     */
    reviewOffText(s: LiveSession): string | null {
        const viewed = overviewViewing();
        const here = researchSession() === s && s.lostSince === null && !s.ended;
        if (here) return null;
        const at = s.lostSince ?? (viewed?.session === s ? viewed.refreshedAt : 0);
        const when = at ? new Date(at).toLocaleString(getCurrentLanguage(), { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
        return when ? strings.research.waitingAsOf(when) : '';
    },

    /** Decisions can be made here: the research answers, the device may (a showcase: not shown). */
    reviewDecideOn(s: LiveSession): boolean {
        return researchDeviceAllows('review-decide') && this.reviewOffText(s) === null;
    },

    /**
     * The group's band (§1): the fold button with how many tasks, under it the summary (how many with the agent's
     * proposal) and the changes that marked them, each named once (H…, X…, a person as links), "and N more" past
     * three. The research not answering: "As of …" and its buttons off (`is-off`).
     */
    overviewReviewGroupHead(s: LiveSession, g: ReviewGroup, open: boolean, toggle: () => void, mode: Mode): HTMLElement {
        const k = strings.research.reconsider;
        const count = g.review.count;
        // The number beside the title as in the heading: what waits for a person; the rest the agent's run decides (K6.6).
        const person = reviewPersonCount(g.review);
        const head = el('div', 'research-overview__waiting-grouphead rvw-head');
        head.dataset.group = 'review';
        const off = this.reviewOffText(s);
        if (off !== null) head.classList.add('is-off');
        const { button } = this.groupBandButton({
            name: k.group, titleAttr: k.group, side: person > 0 ? [el('span', 'research-overview__group-span', String(person))] : [],
            label: person > 0 ? `${k.group} · ${person}` : k.group, open, toggle,
        });
        button.dataset.group = 'review';
        head.appendChild(button);
        const sum = head.appendChild(el('p', 'rvw-line rvw-sum'));
        sum.appendChild(el('span', undefined, g.review.proposed > 0 ? k.sum(count, g.review.proposed) : k.sumNone(count)));
        if (person < count) sum.appendChild(el('span', undefined, k.sumAgent(count - person)));
        // The changes of every task read, each once, in the list's order (the newest first).
        const seen = new Map<string, { change: ReviewChange; item: ReviewItem }>();
        for (const item of g.items) for (const c of item.review.changes) if (!seen.has(changeKey(c))) seen.set(changeKey(c), { change: c, item });
        if (seen.size > 0) {
            const line = head.appendChild(el('p', 'rvw-line rvw-changes'));
            const list = [...seen.values()];
            for (const { change, item } of list.slice(0, BAND_CHANGES)) {
                const span = line.appendChild(el('span'));
                this.reviewChangeText(span, change, item, mode, false);
            }
            if (list.length > BAND_CHANGES) line.appendChild(el('span', undefined, k.more(list.length - BAND_CHANGES)));
        }
        if (off) head.appendChild(el('p', 'rvw-line rvw-asof')).appendChild(el('span', undefined, off));
        const actions = this.reviewGroupActionsEl(s, g, mode);
        if (actions) head.appendChild(actions);
        const state = this.reviewRunLineEl(s, g);
        if (state) head.appendChild(state);
        return head;
    },

    /**
     * The band's actions (§1, §3): "All as proposed" (§3) and "Reconsider with the agent" with its estimate (off,
     * without the estimate, while a run waits or works); null where none is offered.
     */
    reviewGroupActionsEl(s: LiveSession, g: ReviewGroup, mode: Mode): HTMLElement | null {
        const box = el('div', 'research-overview__waiting-groupactions');
        const all = this.reviewAllEl(s, g, mode);
        if (all) box.appendChild(all);
        if (this.reviewRunOffered(s, g) === 'run') {
            const active = activeRun(g.review);
            const btn = box.appendChild(el('button', 'live-waiting-answer research-overview__waiting-groupwrite rvw-run'));
            btn.type = 'button';
            // D1: no run works and one may start here: at once in the research's terminal (AI + the terminal), else
            // the next run takes it (through the bridge, the AI badge alone).
            const now = !active && this.reviewRunNowOffered(s, true);
            btn.innerHTML = now ? researchActionLabel(strings.research.reconsider.run, researchLinkMark('work'))
                : researchBridgeActionLabel(strings.research.reconsider.run, 'review-run');
            btn.dataset.focusKey = 'rvw:run';
            if (now) btn.dataset.now = '1';
            btn.disabled = !!active || runAsking || this.reviewOffText(s) !== null;
            btn.onclick = () => void this.reviewRunStart(s, now);
            if (!active) {
                const est = this.reviewRunEstimate(s, g);
                if (est) box.appendChild(el('span', 'research-overview__muted rvw-est', strings.research.reconsider.est(est[0], est[1])));
            }
        }
        return box.childElementCount > 0 ? box : null;
    },

    /**
     * "All as proposed" of the band (§3, N6): a task with the agent's proposal and decisions here (also while the
     * research does not answer: off). Pressed, the band asks in place — what the proposals do, counted, and how many
     * are skipped; Apply (focused), Cancel, Escape cancels; "Saving…" while it goes. Null: not offered.
     */
    reviewAllEl(s: LiveSession, g: ReviewGroup, _mode: Mode): HTMLElement | null {
        const k = strings.research.reconsider;
        if (g.review.proposed <= 0 || (this.reviewOffText(s) === null && !researchDeviceAllows('review-decide'))) return null;
        const off = !this.reviewDecideOn(s);
        if (reviewConfirm && (reviewConfirm.rid !== s.researchId || off)) reviewConfirm = null;
        if (!reviewConfirm) {
            const btn = el('button', 'live-waiting-answer research-overview__waiting-groupwrite rvw-all', k.all);
            btn.type = 'button';
            btn.dataset.focusKey = 'rvw:all';
            btn.dataset.write = 'bridge';
            btn.disabled = off || this.decideBulkRunning(s.researchId);
            btn.onclick = () => {
                reviewConfirm = { rid: s.researchId, saving: false };
                this.renderResearchOverview();
                this.reviewRefocus('rvw:all-yes');
            };
            return btn;
        }
        const saving = reviewConfirm.saving;
        const entries = g.items.map(reviewEntryOf);
        const sum = decideBatchSummary(entries, 'proposal').review ?? { by: {}, tasks: [], human: [], none: [] };
        const ask = el('div', 'research-overview__retry-confirm rvw-confirm');
        ask.setAttribute('role', 'group');
        ask.setAttribute('aria-label', k.all);
        ask.appendChild(el('span', 'research-overview__retry-question', k.confirmAll(sum.tasks.length, reviewPartsText(sum.by), sum.human.length + sum.none.length)));
        const cancel = (): void => {
            if (!reviewConfirm || reviewConfirm.saving) return;
            reviewConfirm = null;
            this.renderResearchOverview();
            this.reviewRefocus('rvw:all');
        };
        const yes = el('button', 'waiting-action waiting-action--primary research-overview__retry-yes rvw-all-yes', k.go);
        yes.type = 'button';
        yes.dataset.write = 'bridge';
        yes.dataset.focusKey = 'rvw:all-yes';
        yes.disabled = saving || sum.tasks.length === 0;
        yes.onclick = (e) => {
            e.stopPropagation();
            void this.reviewAllRun(s);
        };
        const no = el('button', 'waiting-action waiting-action--link research-overview__retry-no rvw-all-no', k.cancel);
        no.type = 'button';
        no.disabled = saving;
        no.onclick = (e) => {
            e.stopPropagation();
            cancel();
        };
        ask.append(yes, no);
        if (saving) ask.appendChild(busyStatusEl(strings.busy.savingRow));
        ask.onclick = (e) => e.stopPropagation();
        ask.onkeydown = (e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            cancel();
        };
        return ask;
    },

    /**
     * "Apply" of All as proposed: one `POST review {do: proposal}` with the list's print (no tasks: every one with a
     * proposal); the tasks done leave, the skipped ones stay with their reason, one toast with Undo of the whole.
     */
    async reviewAllRun(s: LiveSession): Promise<void> {
        if (!reviewConfirm || reviewConfirm.saving || !this.reviewDecideOn(s)) return;
        reviewConfirm = { rid: s.researchId, saving: true };
        reviewSkipped.clear();
        this.renderResearchOverview();
        const r = await this.reviewPost(s, { do: 'proposal', ...(s.reviewRev ? { expect: s.reviewRev } : {}) });
        reviewConfirm = null;
        const now = researchSession();
        if (!now || now.researchId !== s.researchId || now.ended) return;
        this.reviewBatchAnswered(now, 'proposal', r, []);
        this.reviewRefocus('rvw:all');
    },

    /**
     * The bar's Apply (§3): the picked tasks to reconsider in one `POST review` — as proposed, kept or given up (a
     * person's task given up or merged is skipped: only one by one, in its row). The boxes and the bar are off
     * meanwhile ("Writing to the research…"); then as All as proposed: the done ones leave, one toast with Undo.
     */
    async reviewBatch(rid: string, choice: DecideChoice): Promise<void> {
        const s = researchSession();
        if (!s || s.researchId.toLowerCase() !== rid.toLowerCase() || !this.reviewDecideOn(s)) return;
        if (choice !== 'proposal' && choice !== 'keep' && choice !== 'drop') return;
        const all = this.reviewBulkEntries();
        const picked = [...decideSelection(rid).ids].map(id => all.get(id)).filter((e): e is DecideEntry => !!e);
        const sum = decideBatchSummary(picked, choice).review;
        if (!sum) return;
        reviewSkipped.clear();
        const local = [...sum.human.map(task => ({ task, code: 'review.human' })), ...sum.none.map(task => ({ task, code: 'review.no-proposal' }))];
        if (sum.tasks.length === 0) {
            for (const x of local) reviewSkipped.set(x.task, x.code);
            clearDecideSelection(rid, 'review');
            this.renderResearchOverview();
            return;
        }
        startDecideBatchRun(rid, 'review', choice, sum.tasks);
        this.renderResearchOverview();
        const r = await this.reviewPost(s, { do: choice, tasks: sum.tasks, ...(s.reviewRev ? { expect: s.reviewRev } : {}) });
        clearDecideBatchRun(rid);
        const now = researchSession();
        if (!now || now.researchId !== s.researchId || now.ended) return;
        if (r.ok) clearDecideSelection(rid, 'review');
        this.reviewBatchAnswered(now, choice, r, local);
    },

    /** A write of several answered: the done ones leave, the skipped ones say why at their row, one toast with Undo; a refusal in a toast. */
    reviewBatchAnswered(s: LiveSession, choice: 'proposal' | 'keep' | 'drop', r: ReviewWriteResult<ReviewDecided>, local: readonly { task: string; code: string }[]): void {
        const k = strings.research.reconsider;
        if (!r.ok) {
            const text = r.errorCode === 'review.changed' || r.errorCode === 'review.none' ? k.errChanged
                : r.errorCode === 'queue.doing' ? k.errDoing : reviewRefusedText(r);
            if (r.errorCode === 'review.changed' || r.errorCode === 'review.none') this.reviewReadAgain(s, r.rev);
            this.renderResearchOverview();
            this.showToast(text, TOAST_MS, { kind: 'review' });
            return;
        }
        for (const x of [...local, ...r.skipped]) {
            if (x.code === 'queue.doing') reviewProblems.set(x.task, k.errDoing);
            else if (x.code === TASK_HANDED_CODE) reviewProblems.set(x.task, taskHandedText(undefined, getCurrentLanguage()));
            else if (x.code === 'review.human' || x.code === 'review.no-proposal') reviewSkipped.set(x.task, x.code);
        }
        this.reviewTakeGone(s, r);
        // A task no longer marked (decided elsewhere meanwhile): the list read again.
        if (r.skipped.some(x => x.code === 'review.none')) this.reviewReadAgain(s, r.rev);
        this.renderResearchOverview();
        const n = r.done.length;
        if (n > 0) {
            const undo = r.undo;
            this.showToast(choice === 'proposal' ? k.toast.all(n) : choice === 'keep' ? k.toast.keptAll(n) : k.toast.droppedAll(n), TOAST_MS, {
                kind: 'review',
                ...(undo ? {
                    action: {
                        label: strings.live.dirUndo, work: { label: strings.busy.reverting, sub: String(n) },
                        run: () => undoInToast(said => this.reviewUndo(undo, said)),
                    },
                } : {}),
            });
        }
        this.researchStatusAfterWrite(s);
    },

    /** Several tasks to reconsider are decided at once here (§3): the open tree's research, its tasks, decisions here. */
    reviewBulkOn(): boolean {
        const s = researchSession();
        const rid = this.activeResearchId();
        return !!s && !!rid && s.researchId.toLowerCase() === rid.toLowerCase() && !!reviewGroupOf(s) && this.reviewDecideOn(s);
    },

    /** The tasks to reconsider as read, as the bar needs them. */
    reviewBulkEntries(): Map<string, DecideEntry> {
        const s = researchSession();
        return new Map((s?.reviewItems ?? []).map(item => [item.task, reviewEntryOf(item)]));
    },

    /**
     * Whether the band offers "Reconsider with the agent" (§1, §6): `task.review.run`, a computer, a task without
     * the agent's proposal (or a run waiting or at work); `agentless` where the research has no agent now (F0, also
     * after its 403); null: nothing said.
     */
    reviewRunOffered(s: LiveSession, g: ReviewGroup): 'run' | 'agentless' | null {
        if (!s.features?.includes(TASK_REVIEW_RUN_FEATURE) || !researchDeviceAllows('review-run')) return null;
        if (g.review.count - g.review.proposed <= 0 && !activeRun(g.review)) return null;
        return researchAgentless(s.accepts) || agentlessSaid.has(s.researchId) ? 'agentless' : 'run';
    },

    /**
     * The run's line under the band (§1, A3a–A3e): waiting to start; "Reconsidering 2 of 5" in bold with Stop (the
     * research's own run says so); stopping; not finished with the research's reason; F0 without an agent.
     */
    reviewRunLineEl(s: LiveSession, g: ReviewGroup): HTMLElement | null {
        const k = strings.research.reconsider;
        const offered = this.reviewRunOffered(s, g);
        const run = g.review.run;
        const active = activeRun(g.review);
        for (const id of [...stoppingRuns]) if (id !== active?.id) stoppingRuns.delete(id);
        const line = el('p', 'rvw-line rvw-runline');
        const status = (text: string, bold = false): HTMLElement => {
            const span = line.appendChild(el('span'));
            span.setAttribute('role', 'status');
            if (bold) span.appendChild(el('b', undefined, text));
            else span.textContent = text;
            return span;
        };
        if (active) {
            if (stoppingRuns.has(active.id)) status(k.stopping);
            else if (active.state === 'queued') {
                const started = terminalRuns.get(active.id);
                if (started !== undefined && Date.now() - started < TERMINAL_START_MS) status(k.queuedTerminal);
                else {
                    status(k.queued);
                    // D1: "Start now" (AI + the terminal) where a run may start here now.
                    if (active.task && this.reviewOffText(s) === null && this.reviewRunNowOffered(s, false)) {
                        const go = line.appendChild(el('span')).appendChild(el('button', 'link-button rvw-now'));
                        go.type = 'button';
                        go.innerHTML = researchActionLabel(k.runNow, researchLinkMark('work'));
                        go.dataset.focusKey = 'rvw:now';
                        go.onclick = () => {
                            if (this.reviewRunInTerminal(active.id, active.task)) this.renderResearchOverview();
                        };
                    }
                }
            }
            else {
                status(ownRuns.has(active.id) ? k.running(active.done, active.total) : k.auto(active.done, active.total), true);
                if (researchDeviceAllows('review-run') && this.reviewOffText(s) === null) {
                    const stop = line.appendChild(el('span')).appendChild(el('button', 'link-button rvw-stop', k.stop));
                    stop.type = 'button';
                    stop.dataset.focusKey = 'rvw:stop';
                    stop.onclick = () => void this.reviewRunStop(s, active.id);
                }
            }
            return line;
        }
        if (run && (run.state === 'failed' || run.state === 'stopped') && run.reason) {
            line.classList.add('rvw-line--warn');
            line.appendChild(el('span', undefined, k.failed(strings.materials.quoted(run.reason))));
            return line;
        }
        if (offered === 'agentless') {
            line.appendChild(el('span', undefined, k.agentless));
            return line;
        }
        return null;
    },

    /** The run's estimate for the list's print (asked once per print; null while asked or none said). */
    reviewRunEstimate(s: LiveSession, g: ReviewGroup): [number, number] | null {
        const key = `${s.researchId}:${g.review.rev}`;
        if (runEstimates.has(key)) return runEstimates.get(key) ?? null;
        if (this.reviewOffText(s) !== null) return null;
        runEstimates.set(key, null);
        void this.reviewEstimateAsk(s).then(est => {
            // None said (no answer yet, the overview's window before the main window answers): asked again later.
            if (!est) {
                setTimeout(() => { if (runEstimates.get(key) === null) runEstimates.delete(key); }, ESTIMATE_AGAIN_MS);
                return;
            }
            runEstimates.set(key, est);
            this.renderResearchOverview();
        });
        return null;
    },

    /**
     * Whether a run of the review may start here in the research's terminal (spec 194 D1, as a tree check's Now):
     * a computer (not a device, not the phone's sheet) whose research takes `work?do=tasks&task=` and can start a
     * run now (`queueWorkOfferFor`: not at the most runs at once). `idle`: also no agent works now (the button's
     * own condition; while one works, it takes the run up through the bridge).
     */
    reviewRunNowOffered(s: LiveSession, idle: boolean): boolean {
        if (inDeviceMode() || !s.features?.includes(WORK_TASKS_FEATURE) || !this.researchLinkAvailable('work')) return false;
        if (idle && (researchWorking(s) || s.working.length > 0)) return false;
        return this.queueWorkOfferFor(s) === 'offer';
    },

    /** D1: the run's task taken up at once in the research's terminal (`work?do=tasks&task=`); false: the link does not open here. */
    reviewRunInTerminal(run: string, task: string): boolean {
        const url = this.activeResearchLink('work', { workDo: 'tasks', workTasks: [task] });
        if (!url) return false;
        terminalRuns.set(run, Date.now());
        this.beginRunWork(url);
        return true;
    },

    /**
     * Reconsider with the agent (§1): `POST review/run` as a tree check's run is asked (a task first in the queue,
     * through the bridge). `now` (D1, the button drawn with AI + the terminal): the research saying no run works and
     * one may take it up now, its task opens at once in the research's terminal; else it waits for the next run.
     * Its state waits at once; a run at work already or nothing to reconsider: the status says it; no agent: F0;
     * busy or silent: a toast with Try again.
     */
    async reviewRunStart(s: LiveSession, now = false): Promise<boolean> {
        if (runAsking || activeRun(s.review)) return false;
        const k = strings.research.reconsider;
        runAsking = true;
        this.renderResearchOverview();
        const r = await this.reviewRunPost(s);
        runAsking = false;
        const at = researchSession();
        if (!at || at.researchId !== s.researchId || at.ended) return false;
        if (r.ok) {
            ownRuns.add(r.run);
            this.reviewNoteRun(at, r.run, r.task);
            if (reviewRunStartsInTerminal(now, r)) this.reviewRunInTerminal(r.run, r.task);
            this.renderResearchOverview();
            return true;
        }
        if (r.errorCode === 'review.agentless') agentlessSaid.add(s.researchId);
        else if (r.errorCode === 'review.running' && r.run) this.reviewNoteRun(at, r.run, r.task ?? '');
        else if (r.errorCode !== 'review.empty') {
            const retry = directionRetryHelps(r);
            this.showToast(`${k.run}: ${reviewRefusedText(r)}`, TOAST_MS, {
                kind: 'review-run',
                ...(retry ? { action: { label: strings.busy.retry, run: () => { const t = researchSession(); if (t) void this.reviewRunStart(t); } } } : {}),
            });
        }
        this.renderResearchOverview();
        return false;
    },

    /** A run asked here or found at work: waiting in the band at once (the status brings its state). */
    reviewNoteRun(s: LiveSession, id: string, task: string): void {
        if (!s.review || s.review.run?.id === id) return;
        s.review = {
            ...s.review,
            run: { id, state: 'queued', done: 0, total: Math.max(0, s.review.count - s.review.proposed), at: new Date().toISOString(), task },
        };
    },

    /** Stop (§1): `POST review/stop`; the task in progress is finished ("Stopping…" until the research says the run's end). */
    async reviewRunStop(s: LiveSession, run: string): Promise<boolean> {
        if (stoppingRuns.has(run)) return false;
        stoppingRuns.add(run);
        this.renderResearchOverview();
        const r = await this.reviewStopPost(s);
        if (r.ok) return true;
        stoppingRuns.delete(run);
        this.showToast(`${strings.research.reconsider.stop}: ${reviewRefusedText(r)}`, TOAST_MS, { kind: 'review-run' });
        this.renderResearchOverview();
        return false;
    },

    /** A run's end said by the status or the stream (once): its toast, for the research the overview acts on. */
    reviewRunDone(s: LiveSession, run: ReviewRunInfo): void {
        ownRuns.delete(run.id);
        stoppingRuns.delete(run.id);
        if (researchSession() !== s) return;
        const n = run.done > 0 ? run.done : run.total;
        this.showToast(strings.research.reconsider.doneToast(n), TOAST_MS, { kind: 'review-run' });
        this.renderResearchOverview();
    },

    // ---- the bridge's writes (the overview's own window asks the main window for each: `review`) ----

    /** `POST review` with the research's commit taken as the tree's own. */
    async reviewPost(s: LiveSession, body: ReviewDecideBody): Promise<ReviewWriteResult<ReviewDecided>> {
        const head = await this.waitingHeadBeforeWrite(s);
        const r = await withBusyRetry(() => postReview(s.bridge.base, body));
        if (r.ok && r.head) this.researchTakeOwnWriteHead(s.researchId, head, r.head, r.parent);
        return r;
    },

    /** `POST review/undo` with the research's commit taken as the tree's own. */
    async reviewUndoPost(s: LiveSession, undo: string): Promise<ReviewWriteResult<ReviewUndone>> {
        const head = await this.waitingHeadBeforeWrite(s);
        const r = await withBusyRetry(() => undoReview(s.bridge.base, undo));
        if (r.ok && r.head) this.researchTakeOwnWriteHead(s.researchId, head, r.head, r.parent);
        return r;
    },

    /** `POST review/run {}` (one ask: busy is said with Try again), the run's task taken as the tree's own commit. */
    async reviewRunPost(s: LiveSession): Promise<ReviewWriteResult<ReviewRunAsked>> {
        const head = await this.waitingHeadBeforeWrite(s);
        const r = await runReview(s.bridge.base);
        if (r.ok && r.head) this.researchTakeOwnWriteHead(s.researchId, head, r.head, r.parent);
        this.researchStatusAfterWrite(s);
        return r;
    },

    /** `POST review/stop`. */
    async reviewStopPost(s: LiveSession): Promise<ReviewWriteResult<{ stopped: true }>> {
        const r = await stopReview(s.bridge.base);
        this.researchStatusAfterWrite(s);
        return r;
    },

    /** `POST review/run {dry: true}`: the minutes from–to (null: none said). */
    async reviewEstimateAsk(s: LiveSession): Promise<[number, number] | null> {
        const r = await runReview(s.bridge.base, { dry: true });
        return r.ok ? r.estimate.minutes : null;
    },

    /**
     * A review write the overview's window asked for (`review`): written here, the main window's list and run
     * kept as the window's will be, the outcome answered.
     */
    async reviewWindowWrite(s: LiveSession | null, w: ReviewWindowWrite): Promise<unknown> {
        if (!s || s.ended || !s.bridge?.base) return windowSilent();
        switch (w.do) {
            case 'dry':
                return this.reviewEstimateAsk(s);
            case 'stop': {
                const run = activeRun(s.review);
                if (run) stoppingRuns.add(run.id);
                const r = await this.reviewStopPost(s);
                if (!r.ok && run) stoppingRuns.delete(run.id);
                return r;
            }
            case 'run': {
                const r = await this.reviewRunPost(s);
                if (r.ok) {
                    ownRuns.add(r.run);
                    this.reviewNoteRun(s, r.run, r.task);
                } else if (r.errorCode === 'review.agentless') agentlessSaid.add(s.researchId);
                this.renderResearchOverview();
                return r;
            }
            case 'undo': {
                const r = await this.reviewUndoPost(s, w.undo);
                if (r.ok) {
                    this.reviewReadAgain(s, r.rev);
                    this.researchStatusAfterWrite(s);
                } else if (r.errorCode === 'review.undo-late' || r.errorCode === 'review.undo-none') this.reviewReadAgain(s);
                return r;
            }
            default: {
                const r = await this.reviewPost(s, w);
                if (r.ok) {
                    this.reviewTakeGone(s, r);
                    this.researchStatusAfterWrite(s);
                } else if (r.errorCode === 'review.changed' || r.errorCode === 'review.none') this.reviewReadAgain(s, r.rev);
                this.renderResearchOverview();
                return r;
            }
        }
    },

    /**
     * A change's sentence (§1, §2): the hypothesis decided (its number a link to its card), a conflict resolved,
     * people merged or detached (the name a link to the person), the same task, a fact proven, a book searched.
     */
    reviewChangeText(host: HTMLElement, c: ReviewChange, item: ReviewItem, mode: Mode, lower: boolean): void {
        const ch = strings.research.reconsider.change;
        const refLink = (label: string, open: (() => void) | null): HTMLElement => {
            if (!open) return el('span', 'rvw-ref-text', label);
            const b = el('button', 'link-button rvw-ref', label);
            b.type = 'button';
            b.onclick = open;
            return b;
        };
        const personLink = (ref: string | undefined): HTMLElement => {
            const p = personByRefn(ref);
            if (!p) return el('span', 'rvw-ref-text', c.title || ref || c.ref);
            const b = el('button', 'link-button rvw-person', shownName(p));
            b.type = 'button';
            b.onclick = () => this.overviewShowPerson(p.id as PersonId, mode);
            return b;
        };
        let text: string;
        let link: HTMLElement | null = null;
        switch (c.kind) {
            case 'hypothesis': {
                const holder = holderOf('hypotheses', c.ref) ?? (personByRefn(item.persons?.[0])?.id as PersonId | undefined) ?? null;
                link = refLink(c.ref, holder ? () => this.showPersonResearchDialog(holder, { hypo: { id: c.ref } }) : null);
                text = c.outcome === 'reopened' ? ch.hypothesisOpen(SLOT) : c.outcome === 'abandoned' ? ch.hypothesisAbandoned(SLOT)
                    : ch.hypothesis(SLOT, c.outcome ?? '');
                break;
            }
            case 'conflict': {
                const holder = holderOf('conflicts', c.ref);
                link = refLink(c.ref, holder ? () => this.showPersonResearchDialog(holder, { conflict: c.ref }) : null);
                text = ch.conflict(SLOT);
                break;
            }
            case 'merge':
                link = personLink(c.outcome ?? c.ref);
                text = ch.merge(SLOT);
                break;
            case 'detach':
                link = personLink(c.ref);
                text = ch.detach(SLOT);
                break;
            case 'proven':
                link = /^P\d/.test(c.ref) ? personLink(c.ref) : null;
                text = ch.proven(link ? SLOT : c.title || c.ref);
                break;
            case 'duplicate':
                text = ch.duplicate(c.ref);
                break;
            case 'searched':
                text = ch.searched(c.title || c.ref);
                break;
            default:
                text = c.title || c.ref;
        }
        // After "Since created:" the sentence goes on (a capital only where the language keeps it).
        if (lower && getCurrentLanguage() !== 'de' && text.length > 0 && text[0] !== SLOT) text = text[0].toLocaleLowerCase() + text.slice(1);
        withLink(host, text, link);
    },

    /**
     * The group's rows (§2, §7): in the list's order, the first 20 (then 20 more at a time), "And N more in the
     * terminal: strom task list --review" when the research gave fewer than it has. Its boxes and bar come with the
     * selection (§3) around this list.
     */
    overviewReviewRows(s: LiveSession, g: ReviewGroup, items: readonly ReviewItem[], mode: Mode, hits: ReadonlyMap<string, SearchHit> | null): HTMLElement {
        const k = strings.research.reconsider;
        const off = this.reviewOffText(s) !== null;
        const wrap = el('div', `dbk-list rvw-list${off ? ' is-off' : ''}`);
        const list = wrap.appendChild(el('ul', 'research-overview__waiting-rows is-grouped rvw-rows'));
        const view = s.waitingView;
        const shown = reviewRowsShown(view.open);
        for (const item of items.slice(0, shown)) list.appendChild(this.reviewWaitingRow(s, g, item, mode, hits?.get(item.task)));
        // Several decided at once (§3): a box before each row, "Select all tasks to reconsider" over them.
        const rid = this.activeResearchId();
        if (rid && !off && this.decideBulkAvailable('review')) {
            pruneDecideSelection(rid, 'review', new Set(g.items.map(x => x.task)));
            list.classList.add('has-pick');
            for (const li of [...list.querySelectorAll<HTMLElement>(':scope > li.rvw-item')]) {
                const task = li.dataset.id ?? '';
                const item = items.find(x => x.task === task);
                li.classList.add('dbk-item');
                li.prepend(this.decideBoxEl(rid, 'review', task, 'waiting', item ? `${task} · ${item.text}` : task));
            }
            const head = this.decideHeadEl(rid, 'review', items.map(x => x.task), 'waiting');
            if (head) wrap.insertBefore(head, list);
        }
        const left = items.length - shown;
        if (left > 0 || g.beyond > 0) {
            const more = wrap.appendChild(el('p', 'rvw-moreline'));
            if (left > 0) {
                const btn = more.appendChild(el('button', 'link-button', k.moreRows(Math.min(REVIEW_ROWS_STEP, left))));
                btn.type = 'button';
                btn.onclick = () => {
                    for (const key of [...view.open.keys()]) if (/^group:review:\d+$/.test(key)) view.open.delete(key);
                    view.open.set(`${REVIEW_OPEN_KEY}:${shown + REVIEW_ROWS_STEP}`, true);
                    this.renderResearchOverview();
                };
            }
            if (g.beyond > 0) {
                if (left > 0) more.append(' · ');
                more.append(`${k.inTerminal(g.beyond)} `);
                more.appendChild(el('code', 'rvw-cmd', 'strom task list --review'));
            }
        }
        return wrap;
    },

    /**
     * One task to reconsider (§2): number and wording (three lines, "More ›"), its people, made or given up when,
     * what changed since, the agent's proposal and reason (the new wording, the target task), the buttons by the
     * proposal or a person's task asking in the row, and the row's state (saving, a refusal).
     */
    reviewWaitingRow(s: LiveSession, g: ReviewGroup, item: ReviewItem, mode: Mode, hit?: SearchHit): HTMLElement {
        const r = strings.research;
        const k = r.reconsider;
        const task = item.task;
        const li = el('li', 'research-overview__waiting-item hwr-item rvw-item');
        li.dataset.id = task;
        li.dataset.row = '';
        const busy = reviewRows.view(task);
        if (busy) li.classList.add('is-busy');
        const main = li.appendChild(el('div', 'hwr-main'));
        // 1. Its number and wording, cut at three lines; "More ›" only where it is cut.
        const what = main.appendChild(el('p', `hwr-what rvw-what${reviewFull.has(task) ? ' is-full' : ''}`));
        what.appendChild(el('strong', `hwr-id${hit?.t ? ' research-overview__hit' : ''}`, task));
        what.append(` · ${item.text}`);
        if (!reviewFull.has(task)) {
            const more = main.appendChild(el('button', 'link-button rvw-more', r.hypoMore));
            more.type = 'button';
            more.onclick = () => {
                reviewFull.add(task);
                what.classList.add('is-full');
                more.remove();
            };
            // Shown only when the wording overflows its three lines (measured once it is laid out).
            requestAnimationFrame(() => {
                if (what.isConnected && what.scrollHeight <= what.clientHeight + 1) more.remove();
            });
        }
        // 2. Its people (serif links, three, then "+N"), made or given up when, a person's task.
        const meta = main.appendChild(el('p', 'rvw-meta'));
        const people = (item.persons ?? []).map(ref => personByRefn(ref)).filter((p): p is Person => !!p);
        if (people.length > 0) {
            const box = meta.appendChild(el('span', 'rvw-people'));
            people.slice(0, ROW_PEOPLE).forEach((p, i) => {
                if (i > 0) box.append(', ');
                const b = box.appendChild(el('button', 'link-button rvw-person', shownName(p)));
                b.type = 'button';
                b.onclick = () => this.overviewShowPerson(p.id as PersonId, mode);
            });
            if (people.length > ROW_PEOPLE) box.append(` +${people.length - ROW_PEOPLE}`);
        }
        const dropped = item.state === 'dropped';
        const first = item.review.changes[0];
        if (dropped) {
            const why = first ? [first.ref, first.outcome].filter(Boolean).join(' – ') : '';
            meta.appendChild(el('span', 'rvw-when', k.dropped(researchDateLabel(null, item.review.at), why)));
        } else {
            meta.appendChild(el('span', 'rvw-when', k.created(researchDateLabel(null, item.created))));
        }
        if (item.human) meta.appendChild(el('span', 'rvw-human', k.human));
        if (item.review.person) meta.appendChild(el('span', 'rvw-human', k.returned));
        // 3. What changed since: the first change, "and N more" with all of them in its title.
        if (first) {
            const change = main.appendChild(el('p', 'rvw-change'));
            change.append(`${dropped ? k.sinceDrop : k.since} `);
            this.reviewChangeText(change, first, item, mode, true);
            const rest = item.review.changes.length - 1;
            if (rest > 0) {
                change.append(` ${k.more(rest)}`);
                change.title = item.review.changes.map(c => {
                    const tmp = el('span');
                    this.reviewChangeText(tmp, c, item, mode, false);
                    return tmp.textContent ?? '';
                }).join('\n');
            }
        }
        // 4. The agent's proposal and why; the new wording or the target task. None: what can be done.
        const prop = item.review.proposal;
        const running = g.review.run?.state === 'queued' || g.review.run?.state === 'running';
        if (prop) {
            const line = main.appendChild(el('p', 'rvw-prop'));
            const word = prop.do === 'merge' ? k.kinds.merge(prop.into ?? '') : k.kinds[prop.do];
            line.appendChild(el('span', 'rok-tag', r.hypoProposal(word)));
            if (prop.unsure) line.appendChild(el('span', 'rvw-unsure', k.unsure));
            if (prop.why) line.appendChild(el('span', 'rvw-why', strings.materials.quoted(prop.why)));
            if (prop.do === 'reword' && prop.text) {
                const p = main.appendChild(el('p', 'rvw-new'));
                p.appendChild(el('span', 'rvw-label', `${k.newText} `));
                const diff = p.appendChild(el('span', 'rvw-diff'));
                diff.innerHTML = reviewDiffHtml(item.text, prop.text);
            } else if (prop.do === 'merge' && prop.into) {
                const p = main.appendChild(el('p', 'rvw-into'));
                p.appendChild(el('span', 'rvw-label', `${k.into(prop.into)} `));
                const target = g.items.find(x => x.task === prop.into)?.text ?? s.queue.find(q => q.id === prop.into)?.text;
                if (target) p.append(target);
            }
        } else {
            const agent = s.features?.includes(TASK_REVIEW_RUN_FEATURE) && researchDeviceAllows('review-run');
            main.appendChild(el('p', 'rvw-note', s.review?.decides === 'agent' && !reviewWaitsForPerson(item) ? k.byAgentNext
                : running ? k.pending : agent ? k.none : k.noneDevice));
        }
        // 5. The buttons (the proposal's first), or a person's task asking in the row; the row's state under them.
        if (this.reviewOffText(s) !== null || researchDeviceAllows('review-decide')) {
            if (reviewAsking?.task === task) main.appendChild(this.askReviewDrop(item));
            else main.appendChild(this.reviewRowActions(s, item));
        }
        return li;
    },

    /**
     * "Decided by the agent" (K6.6): the band, folded at first, with how many beside its title and, under it, that they
     * wait for nothing. Its rows are `overviewReviewDecidedRows`.
     */
    overviewReviewDecidedHead(s: LiveSession, open: boolean, toggle: () => void): HTMLElement {
        const k = strings.research.reconsider;
        const count = reviewDecidedTotal(s);
        const head = el('div', 'research-overview__waiting-grouphead rvw-head rvw-dhead');
        head.dataset.group = 'reviewDecided';
        if (this.reviewOffText(s) !== null) head.classList.add('is-off');
        const { button } = this.groupBandButton({
            name: k.decided.group, titleAttr: k.decided.group, side: [el('span', 'research-overview__group-span', String(count))],
            label: `${k.decided.group} · ${count}`, open, toggle,
        });
        button.dataset.group = 'reviewDecided';
        head.appendChild(button);
        head.appendChild(el('p', 'rvw-line rvw-sum')).appendChild(el('span', undefined, k.decided.sum(count)));
        return head;
    },

    /** One page of what the agent decided, from the bridge (the overview's own window asks the main one); once more when it is busy. */
    reviewDecidedPage(s: LiveSession, ask: DecidedAsk, from: number, count: number): Promise<DecidedPageResult> {
        return withBusyRetry(() => fetchDecidedPage(s.bridge.base, ask, from, count));
    },

    /**
     * What "Decided by the agent" shows (B097): a research that gives all of it is asked for the pages, but only while
     * the list is open or searched, never by a redraw alone. Until the answer the latest hundred stand in; an older
     * research, and one that does not answer now, has them alone.
     */
    reviewDecidedShown(s: LiveSession, open: boolean, text: string, toks: readonly SearchToken[]): DecidedShown {
        const latest = reviewDecidedOf(s);
        const searching = toks.length > 0;
        const here = reviewDecidedSearch(latest, toks);
        if (latest.length === 0 || !decidedPaged(s) || this.reviewOffText(s) !== null) {
            return { on: here.length > 0, items: here, list: null, pending: false, found: searching ? here.length : 0 };
        }
        if (!open && !searching) return { on: true, items: latest, list: null, pending: false, found: 0 };
        const dids = s.waitingView.decidedDids ?? [];
        const list = decidedList(s, { dids, q: searching ? decidedQuery(text) : '' },
            (ask, from, count) => this.reviewDecidedPage(s, ask, from, count), () => this.renderResearchOverview());
        const known = list.items !== null;
        const items = list.items ?? here.filter(x => dids.length === 0 || dids.includes(x.did));
        // The search finds none of any kind: no band. Narrowed to a kind it finds none of: the band with its chips.
        const any = !known || dids.length > 0 && Object.values(list.counts).some(n => n > 0) || list.total > 0;
        return {
            on: !searching || (known ? any : items.length > 0 || list.error !== null), items, list,
            pending: searching && !known && !list.error, found: searching ? (known ? list.total : items.length) : 0,
        };
    },

    /** What the agent did, as switches over the rows (several at once; All drops them), with how many of each. */
    reviewDecidedChips(s: LiveSession, list: DecidedList): HTMLElement | null {
        const k = strings.research.reconsider.decided;
        const picked = s.waitingView.decidedDids ?? [];
        const kinds = REVIEW_DECIDED_DIDS.filter(d => (list.counts[d] ?? 0) > 0 || picked.includes(d));
        if (kinds.length < 2 && picked.length === 0) return null;
        const bar = el('div', 'research-overview__filters research-overview__waiting-filters rvw-dids');
        bar.setAttribute('role', 'group');
        bar.setAttribute('aria-label', k.filterLabel);
        const add = (did: ReviewDecidedDid | null, label: string, count: number): void => {
            const on = did ? picked.includes(did) : picked.length === 0;
            const chip = bar.appendChild(el('button', 'research-overview__filter sel-opt', `${label} ${count}`));
            chip.type = 'button';
            chip.dataset.did = did ?? 'all';
            chip.dataset.focusKey = `rvw-did:${did ?? 'all'}`;
            chip.setAttribute('aria-pressed', String(on));
            chip.onclick = () => {
                const next = did ? REVIEW_DECIDED_DIDS.filter(d => (d === did ? !on : picked.includes(d))) : [];
                if (next.length === 0) delete s.waitingView.decidedDids;
                else s.waitingView.decidedDids = next;
                this.renderResearchOverview();
            };
        };
        add(null, strings.live.filterAll, REVIEW_DECIDED_DIDS.reduce((n, d) => n + (list.counts[d] ?? 0), 0));
        for (const d of kinds) add(d, k.filter[d], list.counts[d] ?? 0);
        return bar;
    },

    /** The rows read by pages (B097): the chips, the rows wanted, then "Next 20 ›", the read under way or its refusal. */
    overviewReviewDecidedPages(s: LiveSession, d: DecidedShown, list: DecidedList, mode: Mode): HTMLElement {
        const k = strings.research.reconsider;
        const wrap = el('div', 'dbk-list rvw-list');
        const chips = this.reviewDecidedChips(s, list);
        if (chips) wrap.appendChild(chips);
        const rows = d.items.slice(0, list.want);
        const ul = wrap.appendChild(el('ul', 'research-overview__waiting-rows is-grouped rvw-rows rvw-drows'));
        if (list.loading) ul.setAttribute('aria-busy', 'true');
        for (const item of rows) ul.appendChild(this.reviewDecidedRow(s, item, mode));
        const foot = (): HTMLElement => wrap.appendChild(el('p', 'rvw-moreline'));
        const left = list.items ? list.total - rows.length : 0;
        if (list.error) {
            const p = foot();
            p.setAttribute('role', 'status');
            p.append(`${list.error === 'busy' ? k.decided.loadBusy : k.decided.loadFailed} `);
            const again = p.appendChild(el('button', 'link-button', strings.live.dirRetry));
            again.type = 'button';
            again.dataset.focusKey = 'rvw-decided-more';
            again.onclick = () => {
                retryDecidedList(list);
                this.renderResearchOverview();
            };
        } else if (list.loading && (!list.items || rows.length < list.want)) {
            const p = foot();
            p.setAttribute('role', 'status');
            p.appendChild(busyStatusEl(k.decided.loading));
        } else if (left > 0) {
            const btn = foot().appendChild(el('button', 'link-button', k.moreRows(Math.min(DECIDED_STEP, left))));
            btn.type = 'button';
            btn.dataset.focusKey = 'rvw-decided-more';
            btn.onclick = () => {
                moreDecided(list);
                this.renderResearchOverview();
            };
        } else if (rows.length === 0) foot().textContent = k.decided.none;
        return wrap;
    },

    /** The tasks the agent decided (the newest first, 20 at a time). */
    overviewReviewDecidedRows(s: LiveSession, d: DecidedShown, mode: Mode): HTMLElement {
        if (d.list) return this.overviewReviewDecidedPages(s, d, d.list, mode);
        const items = d.items;
        const wrap = el('div', `dbk-list rvw-list${this.reviewOffText(s) !== null ? ' is-off' : ''}`);
        const list = wrap.appendChild(el('ul', 'research-overview__waiting-rows is-grouped rvw-rows rvw-drows'));
        const view = s.waitingView;
        const shown = reviewRowsShown(view.open, REVIEW_DECIDED_OPEN_KEY);
        for (const item of items.slice(0, shown)) list.appendChild(this.reviewDecidedRow(s, item, mode));
        const left = items.length - shown;
        if (left > 0) {
            const btn = wrap.appendChild(el('p', 'rvw-moreline')).appendChild(el('button', 'link-button', strings.research.reconsider.moreRows(Math.min(REVIEW_ROWS_STEP, left))));
            btn.type = 'button';
            btn.onclick = () => {
                view.open.set(`${REVIEW_DECIDED_OPEN_KEY}:${shown + REVIEW_ROWS_STEP}`, true);
                this.renderResearchOverview();
            };
        } else if (decidedPaged(s) && this.reviewOffText(s) !== null && reviewDecidedTotal(s) > reviewDecidedOf(s).length) {
            // The research does not answer now: the older ones are only there.
            wrap.appendChild(el('p', 'rvw-moreline', strings.research.reconsider.decided.olderOff));
        }
        return wrap;
    },

    /** A task the agent decided: number and wording, people and when, what it did and why, Undo while it can be taken back. */
    reviewDecidedRow(s: LiveSession, item: ReviewDecidedItem, mode: Mode): HTMLElement {
        const k = strings.research.reconsider;
        const key = decidedKey(item);
        const li = el('li', 'research-overview__waiting-item hwr-item rvw-item rvw-ditem');
        li.dataset.id = item.task;
        const busy = reviewRows.view(key);
        if (busy) li.classList.add('is-busy');
        const main = li.appendChild(el('div', 'hwr-main'));
        const what = main.appendChild(el('p', 'hwr-what rvw-what is-full'));
        what.appendChild(el('strong', 'hwr-id', item.task));
        what.append(` · ${item.text}`);
        const meta = main.appendChild(el('p', 'rvw-meta'));
        const people = (item.persons ?? []).map(ref => personByRefn(ref)).filter((p): p is Person => !!p);
        if (people.length > 0) {
            const box = meta.appendChild(el('span', 'rvw-people'));
            people.slice(0, ROW_PEOPLE).forEach((p, i) => {
                if (i > 0) box.append(', ');
                const b = box.appendChild(el('button', 'link-button rvw-person', shownName(p)));
                b.type = 'button';
                b.onclick = () => this.overviewShowPerson(p.id as PersonId, mode);
            });
            if (people.length > ROW_PEOPLE) box.append(` +${people.length - ROW_PEOPLE}`);
        }
        meta.appendChild(el('span', 'rvw-when', researchDateLabel(null, item.at)));
        const line = main.appendChild(el('p', 'rvw-prop'));
        line.appendChild(el('span', 'rok-tag', k.decided.tag(item.did === 'merged' ? k.decided.did.merged(item.into ?? '') : k.decided.did[item.did])));
        if (item.why) line.appendChild(el('span', 'rvw-why', strings.materials.quoted(item.why)));
        if (item.did === 'reworded' && item.was) {
            const p = main.appendChild(el('p', 'rvw-new'));
            p.appendChild(el('span', 'rvw-label', `${k.newText} `));
            p.appendChild(el('span', 'rvw-diff')).innerHTML = reviewDiffHtml(item.was, item.text);
        } else if (item.did === 'merged' && item.into) {
            const target = s.queue.find(q => q.id === item.into)?.text;
            if (target) {
                const p = main.appendChild(el('p', 'rvw-into'));
                p.appendChild(el('span', 'rvw-label', `${k.into(item.into)} `));
                p.append(target);
            }
        }
        const problem = reviewProblems.get(key);
        if (!item.undo) {
            main.appendChild(el('p', 'rvw-note', k.decided.late));
            return li;
        }
        if (this.reviewOffText(s) === null && !researchDeviceAllows('review-decide')) return li;
        const actions = main.appendChild(el('div', 'hwr-actions'));
        const undo = actions.appendChild(el('button', 'secondary hwr-leave rvw-btn rvw-undo', strings.live.dirUndo));
        undo.type = 'button';
        undo.dataset.focusKey = `rvw:${key}:undo`;
        undo.dataset.write = 'bridge';
        undo.setAttribute('aria-label', `${strings.live.dirUndo}: ${item.task}`);
        undo.disabled = !this.reviewDecideOn(s) || reviewRows.has(key);
        undo.onclick = () => void this.reviewDecidedUndo(item);
        if (busy?.shown) actions.appendChild(el('p', 'dbk-line', busy.label));
        else if (problem) actions.appendChild(el('p', 'dbk-line dbk-line--refused', problem)).setAttribute('role', 'status');
        return li;
    },

    /**
     * Undo of what the agent decided: `POST review/undo` with the row's id. The task is marked again with the agent's
     * proposal and waits for a person; both lists are read again. Too late: said in a toast, the list read again (the
     * row stays, without Undo). Another refusal is said at the row, whose Undo stays.
     */
    async reviewDecidedUndo(item: ReviewDecidedItem): Promise<boolean> {
        const s = researchSession();
        const key = decidedKey(item);
        if (!s || !item.undo || !this.reviewDecideOn(s) || reviewRows.has(key)) return false;
        const k = strings.research.reconsider;
        const redraw = (): void => this.renderResearchOverview();
        reviewRows.start(key, strings.busy.reverting, redraw);
        reviewProblems.delete(key);
        redraw();
        const r = await this.reviewUndoPost(s, item.undo);
        await reviewRows.end(key);
        const now = researchSession();
        if (!now || now.researchId !== s.researchId || now.ended) return false;
        if (!r.ok) {
            if (r.errorCode === 'review.undo-late' || r.errorCode === 'review.undo-none') {
                now.reviewDecided = (now.reviewDecided ?? []).map(x => {
                    if (decidedKey(x) !== key) return x;
                    const { undo: _late, ...rest } = x;
                    return rest;
                });
                lateDecidedRow(item);
                this.reviewReadAgain(now);
                this.showToast(k.undoLate, TOAST_MS, { kind: 'review' });
            } else reviewProblems.set(key, reviewRefusedText(r));
            redraw();
            return false;
        }
        now.reviewDecided = (now.reviewDecided ?? []).filter(x => decidedKey(x) !== key);
        dropDecidedRow(item);
        this.reviewReadAgain(now, r.rev);
        redraw();
        this.showToast(k.decided.undone(item.task), TOAST_MS, { kind: 'review' });
        this.researchStatusAfterWrite(now);
        return true;
    },

    /** The row's buttons by the proposal (N4), off while it is saved or the research does not answer; its state line. */
    reviewRowActions(s: LiveSession, item: ReviewItem): HTMLElement {
        const k = strings.research.reconsider;
        const task = item.task;
        const actions = el('div', 'hwr-actions');
        const on = this.reviewDecideOn(s) && !reviewRows.has(task);
        const add = (label: string, accent: boolean, what: ReviewDo, key: string): void => {
            const b = actions.appendChild(el('button', `secondary ${accent ? 'hwr-accept' : 'hwr-leave'} rvw-btn`, label));
            b.type = 'button';
            b.dataset.do = key;
            b.dataset.focusKey = `rvw:${task}:${key}`;
            b.disabled = !on;
            b.onclick = () => this.reviewDecideRow(item, what);
        };
        const drop = strings.research.drop;
        const p = item.review.proposal;
        if (item.state === 'dropped') {
            // Given up already: Restore (the proposal) and Leave given up.
            if (p?.do === 'restore') add(k.restore, true, 'proposal', 'restore');
            add(k.keepDropped, false, 'keep', 'keep');
        } else if (p?.do === 'drop') {
            add(drop, true, 'proposal', 'drop');
            add(k.keep, false, 'keep', 'keep');
        } else if (p?.do === 'keep') {
            add(k.keep, true, 'proposal', 'keep');
            add(drop, false, 'drop', 'drop');
        } else if (p?.do === 'reword' || p?.do === 'merge') {
            add(p.do === 'reword' ? k.reword : k.merge(p.into ?? ''), true, 'proposal', p.do);
            add(k.keep, false, 'keep', 'keep');
            add(drop, false, 'drop', 'drop');
        } else {
            add(k.keep, false, 'keep', 'keep');
            add(drop, false, 'drop', 'drop');
        }
        const busy = reviewRows.view(task);
        const problem = reviewProblems.get(task);
        const run = s.review?.run;
        const skipped = reviewSkipped.get(task);
        if (busy?.shown) actions.appendChild(el('p', 'dbk-line', busy.label));
        else if (skipped && !problem) {
            actions.appendChild(el('p', 'dbk-line dbk-line--skipped rvw-skipped', skipped === 'review.human' ? k.skipHuman : k.skipNone)).setAttribute('role', 'status');
        } else if (!problem && run?.state === 'running' && run.current === task) {
            // N13: the agent on this task now; its buttons stay.
            actions.appendChild(el('p', 'dbk-line rvw-agentrow', strings.research.reconsider.agentRow)).setAttribute('role', 'status');
        } else if (problem) {
            const line = actions.appendChild(el('p', 'dbk-line dbk-line--refused', problem));
            line.setAttribute('role', 'status');
            const retry = reviewRetries.get(task);
            if (retry) {
                line.append(' ');
                const again = line.appendChild(el('button', 'link-button dbk-retry', strings.busy.retry));
                again.type = 'button';
                again.dataset.focusKey = `rvw:${task}:retry`;
                again.onclick = retry;
            }
        }
        return actions;
    },

    /**
     * A person's task given up (or merged by the proposal) asks in its row (N7): the question, Give up (focused),
     * Cancel; Escape cancels.
     */
    askReviewDrop(item: ReviewItem): HTMLElement {
        const k = strings.research.reconsider;
        const task = item.task;
        const what = reviewAsking?.task === task ? reviewAsking.what : 'drop';
        const box = el('div', 'rvw-ask');
        box.setAttribute('role', 'group');
        box.appendChild(el('span', undefined, k.askHuman(task)));
        const cancel = (): void => {
            reviewAsking = null;
            this.renderResearchOverview();
            this.reviewRefocus(`rvw:${task}:drop`);
        };
        const go = box.appendChild(el('button', 'waiting-action waiting-action--primary rvw-go', what === 'proposal' && item.review.proposal?.do === 'merge'
            ? k.merge(item.review.proposal.into ?? '') : strings.research.drop));
        go.type = 'button';
        go.dataset.focusKey = `rvw:${task}:go`;
        go.onclick = () => {
            reviewAsking = null;
            void this.reviewDecide(item, what);
        };
        const no = box.appendChild(el('button', 'waiting-action waiting-action--link rvw-cancel', k.cancel));
        no.type = 'button';
        no.onclick = cancel;
        box.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            cancel();
        });
        requestAnimationFrame(() => { if (go.isConnected) go.focus({ preventScroll: true }); });
        return box;
    },

    /** The keyboard back on a row's button after a redraw (else the section). */
    reviewRefocus(key: string): void {
        requestAnimationFrame(() => {
            const b = document.querySelector<HTMLElement>(`#research-overview [data-focus-key="${CSS.escape(key)}"]`);
            if (b && !(b as HTMLButtonElement).disabled) b.focus({ preventScroll: true });
        });
    },

    /** A row's button: a person's task given up (or merged) asks first, the rest goes at once. */
    reviewDecideRow(item: ReviewItem, what: ReviewDo): void {
        const p = item.review.proposal;
        const gone = what === 'drop' || (what === 'proposal' && (p?.do === 'drop' || p?.do === 'merge'));
        if (item.human && gone && item.state !== 'dropped') {
            reviewAsking = { task: item.task, what };
            this.renderResearchOverview();
            return;
        }
        void this.reviewDecide(item, what);
    },

    /**
     * One task decided through the bridge (§2): `POST review` with the list's print; the row leaves at once, the
     * tree takes the research's commit as its own, a toast says what was done with Undo. A refusal is said at the
     * row (the agent at work on it; a list changed meanwhile: read again; busy or silent: Try again).
     */
    async reviewDecide(item: ReviewItem, what: ReviewDo): Promise<boolean> {
        const s = researchSession();
        const task = item.task;
        if (!s || !this.reviewDecideOn(s) || reviewRows.has(task)) return false;
        const k = strings.research.reconsider;
        const redraw = (): void => this.renderResearchOverview();
        reviewRows.start(task, strings.busy.saving, redraw);
        reviewProblems.delete(task);
        reviewSkipped.delete(task);
        reviewRetries.delete(task);
        redraw();
        const r = await this.reviewPost(s, { do: what, tasks: [task], ...(s.reviewRev ? { expect: s.reviewRev } : {}) });
        await reviewRows.end(task);
        // The overview's window takes a new copy of the session with each state of the main window: the same research.
        const now = researchSession();
        if (!now || now.researchId !== s.researchId || now.ended) return false;
        if (!r.ok) {
            this.reviewRefused(now, task, r, () => void this.reviewDecide(item, what));
            return false;
        }
        const done = r.done.find(d => d.task === task) ?? r.done[0];
        const skipped = r.skipped.find(x => x.task === task);
        if (!done && skipped) {
            // Skipped by the research (the agent at work on it, not marked any more): said at the row.
            this.reviewRefused(now, task, { ok: false, code: 'invalid', errorCode: skipped.code } as ReviewWriteRefused, () => void this.reviewDecide(item, what));
            return false;
        }
        this.reviewTakeGone(now, r);
        redraw();
        if (done) {
            const t = k.toast;
            const text = done.did === 'dropped' ? t.dropped(task) : done.did === 'reworded' ? t.reworded(task)
                : done.did === 'merged' ? t.merged(task, done.into ?? item.review.proposal?.into ?? '')
                    : done.did === 'restored' ? t.restored(task) : t.kept(task);
            const undo = r.undo;
            this.showToast(text, TOAST_MS, {
                kind: 'review',
                ...(undo ? {
                    action: {
                        label: strings.live.dirUndo, work: { label: strings.busy.reverting, sub: task },
                        run: () => undoInToast(said => this.reviewUndo(undo, said)),
                    },
                } : {}),
            });
        }
        this.researchStatusAfterWrite(now);
        return true;
    },

    /** The tasks decided leave the list at once; the counts and the print go with them (no read of the list again). */
    reviewTakeGone(s: LiveSession, r: ReviewDecided): void {
        const gone = new Set(r.done.map(d => d.task));
        const before = s.reviewItems ?? [];
        const left = before.filter(x => !gone.has(x.task));
        const went = before.filter(x => gone.has(x.task));
        s.reviewItems = left;
        s.reviewRev = r.rev;
        if (s.review) {
            s.review = {
                ...s.review, rev: r.rev,
                count: Math.max(0, s.review.count - gone.size),
                human: Math.max(0, s.review.human - went.filter(x => x.human).length),
                proposed: Math.max(0, s.review.proposed - went.filter(x => x.review.proposal).length),
                ...(s.review.person !== undefined ? {
                    // One not read here had a proposal ("All as proposed"): it waited for a person.
                    person: Math.max(0, s.review.person - (s.review.decides === 'agent' ? went.filter(reviewWaitsForPerson).length + gone.size - went.length : gone.size)),
                } : {}),
            };
        }
    },

    /** A refused decision said at its row; a list changed meanwhile (or a task no longer marked) read again. */
    reviewRefused(s: LiveSession, task: string, r: ReviewWriteRefused, again: () => void): void {
        const k = strings.research.reconsider;
        const code = r.errorCode;
        if (code === 'review.changed' || code === 'review.none') {
            reviewProblems.set(task, k.errChanged);
            this.reviewReadAgain(s, r.rev);
        } else if (code === 'queue.doing') {
            reviewProblems.set(task, k.errDoing);
        } else {
            reviewProblems.set(task, reviewRefusedText(r));
            if (directionRetryHelps(r)) reviewRetries.set(task, again);
        }
        this.renderResearchOverview();
    },

    /**
     * The list read again from the bridge (its print `rev` when the research said it), whatever the counts say: after
     * the undo of the last decision they still say none is marked.
     */
    reviewReadAgain(s: LiveSession, rev?: string): void {
        if (!s.review) return;
        if (rev) s.review = { ...s.review, rev };
        delete s.reviewRev;
        syncReview(s, s.bridge.base, s.review, () => this.renderResearchOverview(), undefined, true);
    },

    /** Undo of a toast: `POST review/undo`, the list read again; too late said in the toast. */
    async reviewUndo(undo: string, said: (text: string, final?: boolean) => void): Promise<boolean> {
        const s = researchSession();
        if (!s) return false;
        const r = await this.reviewUndoPost(s, undo);
        const now = researchSession();
        if (!now || now.researchId !== s.researchId || now.ended) return false;
        if (!r.ok) {
            said(r.errorCode === 'review.undo-late' || r.errorCode === 'review.undo-none' ? strings.research.reconsider.undoLate : reviewRefusedText(r),
                r.errorCode === 'review.undo-late' || r.errorCode === 'review.undo-none');
            return false;
        }
        reviewSkipped.clear();
        this.reviewReadAgain(now, r.rev);
        this.researchStatusAfterWrite(now);
        return true;
    },

    /**
     * The followed research's list of tasks to reconsider read anew (§4): the panel and the overview, an open
     * hypothesis' card (its "marked n tasks" line) and the Table's bubbles and Research column follow it.
     */
    reviewListChanged(): void {
        this.renderLivePanel();
        this.refreshResearchHypothesisCards();
        this.tableResearchAgentChanged();
    },

    /**
     * Over the Queue (§4): "Out of the queue to reconsider: n · Show ›" — Show opens What waits with the group
     * unfolded and its band focused. Null: none outside the queue.
     */
    reviewQueueOutEl(s: LiveSession): HTMLElement | null {
        const n = reviewOutOfQueue(s);
        if (n <= 0) return null;
        const k = strings.research.reconsider;
        const p = el('p', 'rvw-qout');
        p.appendChild(el('span', undefined, k.queueOut(n)));
        const show = p.appendChild(el('button', 'link-button rvw-qout-show', k.show));
        show.type = 'button';
        show.onclick = () => this.showOverviewReview();
        return p;
    },

    /**
     * A queued task marked to reconsider (a person's task, §4): "to reconsider" after its text and, under it, the
     * first change in one quiet sentence (when the list is read).
     */
    appendReviewQueueMark(text: HTMLElement, s: LiveSession, q: { id: string; review?: { count: number } }): void {
        if (!q.review || !s.features?.includes(TASK_REVIEW_FEATURE)) return;
        const k = strings.research.reconsider;
        text.appendChild(el('span', 'rvw-qtag', k.tag));
        const first = s.reviewItems?.find(x => x.task === q.id)?.review.changes[0];
        if (first) text.appendChild(el('span', 'rvw-qwhy', reviewChangePlain(first)));
    },

    /**
     * "Keep" of a marked task's ⋯ in the Queue (§4): the same write as its row's Keep (`POST review keep`), the
     * mark leaves the queue's row at once; a refusal is said in a toast.
     */
    async reviewQueueKeep(task: string): Promise<void> {
        const s = researchSession();
        if (!s) return;
        const q = s.queue.find(x => x.id === task);
        const item: ReviewItem = s.reviewItems?.find(x => x.task === task) ?? {
            task, text: q?.text ?? task, state: 'open', human: true, created: '', review: { at: '', changes: [] },
        };
        if (!this.reviewDecideOn(s)) return;
        const ok = await this.reviewDecide(item, 'keep');
        const now = researchSession();
        if (!now || now.researchId !== s.researchId) return;
        if (ok) {
            now.queue = now.queue.map(x => {
                if (x.id !== task || !x.review) return x;
                const { review: _gone, ...rest } = x;
                return rest;
            });
            this.renderLivePanel();
            return;
        }
        const problem = reviewProblems.get(task);
        if (problem) this.showToast(problem, TOAST_MS, { kind: 'review' });
    },
});

/** A task to reconsider as the selection's summary needs it. */
function reviewEntryOf(item: ReviewItem): DecideReviewEntry {
    return { kind: 'review', id: item.task, proposal: item.review.proposal?.do ?? null, human: item.human === true };
}
