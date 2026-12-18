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
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import type { Person, PersonId } from '../types.js';
import { TASK_REVIEW_FEATURE, TASK_REVIEW_RUN_FEATURE, researchDeviceAllows, type LiveReview, type ReviewChange, type ReviewItem } from '../research-link.js';
import { postReview, syncReview, undoReview, type ReviewDecided, type ReviewDo, type ReviewWriteRefused } from '../research-review-write.js';
import { withBusyRetry } from '../research-directions.js';
import { directionRetryHelps } from '../research-directions-write.js';
import { shownName } from '../person-name.js';
import { foldSearch2, idNumber, matchDoc, type SearchDoc, type SearchHit, type SearchToken } from '../section-search-match.js';
import { getCurrentLanguage } from '../strings.js';
import { directionRefusedText } from './research-directions-ui.js';
import { personByRefn } from './research-offline-ui.js';
import { el, overviewViewing, researchDateLabel, researchSession, type LiveSession } from './research-ui.js';
import { RowBusy } from './row-busy.js';
import { undoInToast } from './toast.js';
import { uiModule } from './module.js';

type Mode = 'docked' | 'overlay' | 'sheet' | 'window';

/** Rows the group shows at first, and how many more each "Next 20 ›" adds (§7). */
export const REVIEW_ROWS_STEP = 20;
/** Changes the band names before "and N more". */
const BAND_CHANGES = 3;
/** People a row names before "+N". */
const ROW_PEOPLE = 3;
/** How long the toast of a decision stays (with Undo). */
const TOAST_MS = 8000;
/** The key of the group's fold in `waitingView.open`, and of the rows shown (`group:review:40`). */
export const REVIEW_OPEN_KEY = 'group:review';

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

/** Test hook: every row at rest, nothing said, nothing asked. */
export function resetReviewRows(): void {
    reviewRows.clear();
    reviewProblems.clear();
    reviewRetries.clear();
    reviewFull.clear();
    reviewAsking = null;
}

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

/** How many tasks to reconsider count as to do (the heading, the chips, the phase). */
export function reviewTodoCount(s: LiveSession | null | undefined): number {
    return reviewGroupOf(s)?.review.count ?? 0;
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

/** How many rows the group shows now (20, then 20 more at each "Next 20 ›"). */
export function reviewRowsShown(open: ReadonlyMap<string, boolean>): number {
    let n = REVIEW_ROWS_STEP;
    for (const key of open.keys()) {
        const m = /^group:review:(\d+)$/.exec(key);
        if (m) n = Math.max(n, Number(m[1]));
    }
    return n;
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
        const head = el('div', 'research-overview__waiting-grouphead rvw-head');
        head.dataset.group = 'review';
        const off = this.reviewOffText(s);
        if (off !== null) head.classList.add('is-off');
        const { button } = this.groupBandButton({
            name: k.group, titleAttr: k.group, side: [el('span', 'research-overview__group-span', String(count))],
            label: `${k.group} · ${count}`, open, toggle,
        });
        button.dataset.group = 'review';
        head.appendChild(button);
        const sum = head.appendChild(el('p', 'rvw-line rvw-sum'));
        sum.appendChild(el('span', undefined, g.review.proposed > 0 ? k.sum(count, g.review.proposed) : k.sumNone(count)));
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
        return head;
    },

    /**
     * The band's actions (§1, §3): "All as proposed" and "Reconsider with the agent" with its estimate and its
     * run's state; null where none is offered. (Drawn by the parts that offer them.)
     */
    reviewGroupActionsEl(_s: LiveSession, _g: ReviewGroup, _mode: Mode): HTMLElement | null {
        return null;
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
            main.appendChild(el('p', 'rvw-note', running ? k.pending : agent ? k.none : k.noneDevice));
        }
        // 5. The buttons (the proposal's first), or a person's task asking in the row; the row's state under them.
        if (this.reviewOffText(s) !== null || researchDeviceAllows('review-decide')) {
            if (reviewAsking?.task === task) main.appendChild(this.askReviewDrop(item));
            else main.appendChild(this.reviewRowActions(s, item));
        }
        return li;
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
        if (busy?.shown) actions.appendChild(el('p', 'dbk-line', busy.label));
        else if (problem) {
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
        reviewRetries.delete(task);
        redraw();
        const head = await this.waitingHeadBeforeWrite(s);
        const r = await withBusyRetry(() => postReview(s.bridge.base, { do: what, tasks: [task], ...(s.reviewRev ? { expect: s.reviewRev } : {}) }));
        await reviewRows.end(task);
        if (researchSession() !== s || s.ended) return false;
        if (!r.ok) {
            this.reviewRefused(s, task, r, () => void this.reviewDecide(item, what));
            return false;
        }
        const done = r.done.find(d => d.task === task) ?? r.done[0];
        const skipped = r.skipped.find(x => x.task === task);
        if (!done && skipped) {
            // Skipped by the research (the agent at work on it, not marked any more): said at the row.
            this.reviewRefused(s, task, { ok: false, code: 'invalid', errorCode: skipped.code } as ReviewWriteRefused, () => void this.reviewDecide(item, what));
            return false;
        }
        if (r.head) this.researchTakeOwnWriteHead(s.researchId, head, r.head, r.parent);
        this.reviewTakeGone(s, r);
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
        this.researchStatusAfterWrite(s);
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
            reviewProblems.set(task, directionRefusedText(r));
            if (directionRetryHelps(r)) reviewRetries.set(task, again);
        }
        this.renderResearchOverview();
    },

    /** The list read again from the bridge (its print `rev` when the research said it). */
    reviewReadAgain(s: LiveSession, rev?: string): void {
        if (!s.review) return;
        if (rev) s.review = { ...s.review, rev };
        delete s.reviewRev;
        syncReview(s, s.bridge.base, s.review, () => this.renderResearchOverview());
    },

    /** Undo of a toast: `POST review/undo`, the list read again; too late said in the toast. */
    async reviewUndo(undo: string, said: (text: string, final?: boolean) => void): Promise<boolean> {
        const s = researchSession();
        if (!s) return false;
        const head = await this.waitingHeadBeforeWrite(s);
        const r = await withBusyRetry(() => undoReview(s.bridge.base, undo));
        if (researchSession() !== s || s.ended) return false;
        if (!r.ok) {
            said(r.errorCode === 'review.undo-late' || r.errorCode === 'review.undo-none' ? strings.research.reconsider.undoLate : directionRefusedText(r),
                r.errorCode === 'review.undo-late' || r.errorCode === 'review.undo-none');
            return false;
        }
        if (r.head) this.researchTakeOwnWriteHead(s.researchId, head, r.head, r.parent);
        this.reviewReadAgain(s, r.rev);
        this.researchStatusAfterWrite(s);
        return true;
    },
});
