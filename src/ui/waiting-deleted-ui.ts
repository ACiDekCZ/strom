/**
 * "Deleted in the app, still in the research: N" in Awaiting action (1222,
 * `waiting.deleted`): the list of what was deleted here earlier (read when the
 * item opens), a box at each — nothing picked beforehand — and two decisions:
 * the picked ones taken away there too, or everything kept. Either way what is
 * not picked stays in the research for good, said above the buttons. Undo of
 * the decision stands in its toast. The pure half is research-deleted-ask.ts.
 *
 * Through the bridge, without a terminal and without an agent: no mark
 * (CLAUDE.md). The overview's own window asks the main window to read and
 * write (readDeletedAskItem / writeDeletedAskAnswer are overridden there).
 */

import { strings, getCurrentLanguage } from '../strings.js';
import { LiveWaiting, WAITING_DELETED_ID, inShowcase, researchDeviceAllows } from '../research-link.js';
import { importAskOutcomeOf, type ImportAskOutcome } from '../research-import-ask.js';
import {
    answerDeletedAsk, readDeletedAskPreview,
    type DeletedAskAnswer, type DeletedAskItem, type DeletedAskPreview, type DeletedAskWritten,
} from '../research-deleted-ask.js';
import { conflictShield, shieldedName } from './conflict-decide-ui.js';
import { el, liveSession, type LiveSession } from './research-ui.js';
import { personByRefn } from './research-offline-ui.js';
import { itemKey } from './waiting-images-ui.js';
import { markShowcaseOff } from './sample-why.js';
import { runBusy } from './busy.js';
import type { ToastWorkEnd } from './toast.js';
import type { UIClass } from './index.js';

/** So many rows at first; "Show all" gives the rest. */
const ROWS_FIRST = 50;

type ListState =
    | { phase: 'loading' }
    /** `said`: how many the item said when the list was read (another count: read again). */
    | { phase: 'ok'; preview: DeletedAskPreview; said: number }
    | { phase: 'failed'; text: string; retry: boolean; base: string };

/** What a person did with an item's list: the keys picked, every row shown, how far it is scrolled. */
interface PickState { picked: Set<string>; all: boolean; scroll: number }

const lists = new Map<string, ListState>();
const picks = new Map<string, PickState>();
/** Decisions on their way (their button works, the other and the boxes wait). */
const answering = new Map<string, 'take' | 'keep'>();
const problems = new Map<string, { text: string; tone: 'warn' | 'danger'; retry: (() => void) | null }>();
/** Items decided here (or gone), by item and research: hidden while a status read before still lists them. */
const answered = new Set<string>();

function pickOf(key: string): PickState {
    let p = picks.get(key);
    if (!p) picks.set(key, p = { picked: new Set(), all: false, scroll: 0 });
    return p;
}

/** The day of a send, by this computer's clock ('' when not said). */
function sentDay(iso: string): string {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '';
    return new Date(t).toLocaleDateString(getCurrentLanguage(), { day: 'numeric', month: 'numeric', year: 'numeric' });
}

/** Whose it was: the person here (a living one of a protected file by its label), else as the research says. */
function nameOf(item: DeletedAskItem): string {
    const p = item.what === 'person' || item.what === 'name' || !item.name ? personByRefn(item.person) : null;
    return p ? shieldedName(p, conflictShield()) : item.name;
}

export const waitingDeletedMethods = {
    /** A new status's waiting items: one decided here stays hidden while a status read before the decision still lists it. */
    withoutDeletedAnswers(s: LiveSession, items: LiveWaiting[]): LiveWaiting[] {
        const item = items.find(w => w.kind === 'deleted');
        const key = itemKey(s, item?.id ?? WAITING_DELETED_ID);
        if (!item) answered.delete(key);
        return item && answered.has(key) ? items.filter(w => w !== item) : items;
    },

    /** The item's detail: the list to pick from, what happens with the rest, the two decisions, a refusal's sentence. */
    appendDeletedAskDetail(this: UIClass, host: HTMLElement, w: LiveWaiting, s: LiveSession): void {
        if (!w.deletedAsk) return;
        const T = strings.live.deletedAsk;
        const L = strings.live;
        const key = itemKey(s, w.id);
        const showcase = inShowcase();
        const down = s.ended || s.lostSince !== null;
        const allowed = researchDeviceAllows('waiting-deleted');
        const known = lists.get(key);
        // Not read while the bridge was not known yet (a page just loaded): read again once it is.
        const missed = known?.phase === 'failed' && known.retry && known.base !== s.bridge.base;
        if (!showcase && !down && (!known || missed || (known.phase === 'ok' && known.said !== w.deletedAsk.count && !answering.has(key)))) void this.loadDeletedAskList(s, w);
        const state = lists.get(key) ?? null;
        const pick = pickOf(key);
        const box = el('div', 'research-overview__deleted-ask');
        box.appendChild(el('p', 'research-overview__muted', T.lead));
        host.appendChild(box);

        const take = el('button', 'live-waiting-answer research-overview__waiting-action is-primary');
        const busy = answering.get(key);
        const refresh = (): void => {
            const n = pick.picked.size;
            take.textContent = T.take(n);
            const off = down || !!busy || n === 0;
            if (off) take.setAttribute('aria-disabled', 'true');
            else take.removeAttribute('aria-disabled');
            take.title = down ? L.waitBranchDown : n === 0 ? T.takeNone : '';
        };
        if (!showcase) box.appendChild(this.deletedAskListEl(s, w, state, pick, allowed && !down && !busy, refresh));
        if (!allowed) {
            host.appendChild(el('p', 'research-overview__muted research-offline__elsewhere', L.waitBranchElsewhere));
            return;
        }
        host.appendChild(el('p', 'research-overview__deleted-rest', T.rest));
        const actions = el('div', 'research-offline__wait-actions research-overview__import-actions');
        const button = (btn: HTMLButtonElement, what: 'take' | 'keep'): void => {
            btn.type = 'button';
            btn.dataset.do = what;
            btn.dataset.action = `deleted-${what}`;
            btn.dataset.focusKey = `deleted-${what}:${w.id}`;
            if (showcase) markShowcaseOff(btn, 'none');
            else btn.onclick = (e) => {
                e.stopPropagation();
                if (btn.getAttribute('aria-disabled') === 'true') return;
                this.answerDeletedAskFrom(btn, s, w, what === 'keep' ? { do: 'keep' } : { do: 'take', items: [...pick.picked] });
            };
            actions.appendChild(btn);
        };
        button(take, 'take');
        refresh();
        const keep = el('button', 'live-waiting-answer research-overview__waiting-action', T.keep);
        button(keep, 'keep');
        // Everything is kept only once it is seen what it is.
        if (!showcase && (down || busy || state?.phase !== 'ok')) keep.setAttribute('aria-disabled', 'true');
        host.appendChild(actions);
        if (down && !showcase) host.appendChild(el('p', 'research-overview__muted research-offline__held', L.waitBranchDown));
        const problem = problems.get(key);
        if (problem) host.appendChild(this.importAskProblemEl(problem.text, problem.tone, problem.retry));
    },

    /** The list: being read, its rows with a box each and "Select all", or why it was not read. */
    deletedAskListEl(this: UIClass, s: LiveSession, w: LiveWaiting, state: ListState | null, pick: PickState, canPick: boolean, changed: () => void): HTMLElement {
        const T = strings.live.deletedAsk;
        const wrap = el('div', 'research-overview__deleted-wrap');
        if (!state || state.phase === 'loading') {
            wrap.appendChild(el('p', 'research-overview__muted', T.loading));
            return wrap;
        }
        if (state.phase === 'failed') {
            wrap.appendChild(this.importAskProblemEl(state.text, 'danger', state.retry ? () => {
                lists.delete(itemKey(s, w.id));
                void this.loadDeletedAskList(s, w);
            } : null));
            return wrap;
        }
        const items = state.preview.items;
        const boxes: HTMLInputElement[] = [];
        const checkbox = (focus: string, on: boolean, set: (on: boolean) => void): HTMLInputElement => {
            const c = el('input', 'hp2-box dbk-box');
            c.type = 'checkbox';
            c.checked = on;
            c.disabled = !canPick;
            c.dataset.focusKey = focus;
            c.onchange = () => set(c.checked);
            return c;
        };
        const whole = checkbox(`deleted-all:${w.id}`, false, (on) => {
            pick.picked = new Set(on ? items.map(i => i.key) : []);
            // Everything picked is everything seen: the folded rows show too.
            if (on && !pick.all && items.length > ROWS_FIRST) {
                pick.all = true;
                changed();
                this.renderResearchOverview();
                return;
            }
            for (const b of boxes) b.checked = on;
            settle();
        });
        const settle = (): void => {
            whole.checked = items.length > 0 && pick.picked.size === items.length;
            whole.indeterminate = pick.picked.size > 0 && pick.picked.size < items.length;
            changed();
        };
        if (items.length > 1) {
            const all = el('label', 'research-overview__deleted-all');
            all.append(whole, el('span', undefined, T.selectAll));
            wrap.appendChild(all);
        }
        const list = el('ul', 'research-overview__deleted-list');
        for (const item of pick.all ? items : items.slice(0, ROWS_FIRST)) {
            const li = el('li');
            const label = el('label', 'research-overview__deleted-item');
            const c = checkbox(`deleted:${item.key}`, pick.picked.has(item.key), (on) => {
                if (on) pick.picked.add(item.key);
                else pick.picked.delete(item.key);
                settle();
            });
            boxes.push(c);
            const text = el('span', 'research-overview__deleted-text');
            const name = nameOf(item);
            const head = el('span');
            if (name) head.append(el('b', undefined, name), ' ');
            head.appendChild(el('span', 'research-overview__muted', T.what[item.what]));
            text.appendChild(head);
            if (item.text && item.text !== name) text.appendChild(el('span', undefined, item.text));
            const day = sentDay(item.sentAt);
            const meta = [day ? T.sent(day) : '', item.backed ? T.backed : ''].filter(Boolean).join(' · ');
            if (meta) text.appendChild(el('span', 'research-overview__deleted-meta', meta));
            label.append(c, text);
            li.appendChild(label);
            list.appendChild(li);
        }
        // The overview is drawn anew: the list stays where it was scrolled.
        list.addEventListener('scroll', () => { if (list.isConnected) pick.scroll = list.scrollTop; });
        if (pick.scroll) requestAnimationFrame(() => { list.scrollTop = pick.scroll; });
        wrap.appendChild(list);
        if (!pick.all && items.length > ROWS_FIRST) {
            const more = el('button', 'link-button research-overview__deleted-more', T.showAll(items.length));
            more.type = 'button';
            more.dataset.focusKey = `deleted-more:${w.id}`;
            more.onclick = (e) => {
                e.stopPropagation();
                pick.all = true;
                this.renderResearchOverview();
            };
            wrap.appendChild(more);
        }
        const unseen = state.preview.count - items.length;
        if (unseen > 0) wrap.appendChild(el('p', 'research-overview__muted', T.unseen(unseen)));
        if (state.preview.more) wrap.appendChild(el('p', 'research-overview__muted research-overview__deleted-untold', T.untold(state.preview.more)));
        settle();
        return wrap;
    },

    /** Read the list (its state drawn when it ends); gone (404): the item goes, a toast says why. */
    async loadDeletedAskList(this: UIClass, s: LiveSession, w: LiveWaiting): Promise<void> {
        const key = itemKey(s, w.id);
        const base = s.bridge.base;
        lists.set(key, { phase: 'loading' });
        const out = await this.readDeletedAskItem(s, w);
        if (lists.get(key)?.phase !== 'loading') return;
        if (out.ok) {
            lists.set(key, { phase: 'ok', preview: out.value, said: w.deletedAsk?.count ?? 0 });
            const there = new Set(out.value.items.map(i => i.key));
            const pick = pickOf(key);
            pick.picked = new Set([...pick.picked].filter(k => there.has(k)));
        } else if (out.gone) {
            this.deletedAskGone(s, w);
            return;
        } else lists.set(key, { phase: 'failed', text: out.retry ? out.text : strings.live.deletedAsk.listFailed, retry: out.retry, base });
        this.renderResearchOverview();
    },

    /** The list through this page's bridge (the overview's own window asks the main window). */
    async readDeletedAskItem(this: UIClass, s: LiveSession, w: LiveWaiting): Promise<ImportAskOutcome<DeletedAskPreview>> {
        void w;
        if (s.ended) return { ok: false, gone: true };
        const r = await readDeletedAskPreview(s.bridge.base);
        if (s.ended) return { ok: false, gone: true };
        return r.ok ? { ok: true, value: r.preview } : importAskOutcomeOf(r, this.importAskTexts());
    },

    /** A decision from its button: the button works until the outcome; a refusal stands under it. */
    answerDeletedAskFrom(this: UIClass, btn: HTMLElement, s: LiveSession, w: LiveWaiting, answer: DeletedAskAnswer & { do: 'take' | 'keep' }): void {
        const key = itemKey(s, w.id);
        if (answering.has(key)) return;
        answering.set(key, answer.do);
        problems.delete(key);
        void runBusy(btn, async () => {
            let out: ImportAskOutcome<DeletedAskWritten>;
            try {
                out = await this.writeDeletedAskAnswer(s, w, answer);
            } finally {
                answering.delete(key);
            }
            if (out.ok || out.gone) {
                lists.delete(key);
                picks.delete(key);
            } else {
                // A list that no longer holds is read again under the reason.
                if (answer.do === 'take' && !out.retry) lists.delete(key);
                problems.set(key, { text: out.text, tone: out.tone, retry: out.retry ? () => this.answerDeletedAskFrom(btn, s, w, answer) : null });
            }
            this.renderResearchOverview();
            return out.ok;
        }, { label: strings.busy.saving, timeoutMs: Infinity });
    },

    /** The decision through the bridge, once more after a short "busy" (503 with Retry-After). */
    async postDeletedAsk(s: LiveSession, answer: DeletedAskAnswer): ReturnType<typeof answerDeletedAsk> {
        const r = await answerDeletedAsk(s.bridge.base, answer);
        const wait = !r.ok && r.code === 'busy' ? Math.max(1, r.retryAfter ?? 2) : null;
        if (wait === null || wait > 5 || s.ended) return r;
        await new Promise(res => setTimeout(res, wait * 1000));
        return s.ended ? r : answerDeletedAsk(s.bridge.base, answer);
    },

    /**
     * Write the decision: done — the item goes, a toast says what was taken away and what stays, with Undo, and
     * after something taken away the research's tree is loaded again; 404 — decided elsewhere (of picked ones: only those);
     * else why not.
     */
    async writeDeletedAskAnswer(this: UIClass, s: LiveSession, w: LiveWaiting, answer: DeletedAskAnswer): Promise<ImportAskOutcome<DeletedAskWritten>> {
        if (s.ended) return { ok: false, gone: true };
        const T = strings.live.deletedAsk;
        const r = await this.postDeletedAsk(s, answer);
        if (s.ended) return { ok: false, gone: true };
        if (!r.ok) {
            const out = importAskOutcomeOf(r, this.importAskTexts());
            // None of the picked ones waits any more; the rest of the list may: it is read again (gone only when that says so).
            if (!out.ok && out.gone && answer.do === 'take') return { ok: false, text: T.takeGone, retry: false, tone: 'warn' };
            if (!out.ok && out.gone) this.deletedAskGone(s, w);
            return out;
        }
        this.settleDeletedAsk(s, w.id);
        const done = r.written;
        const text = done.answer === 'keep' ? T.doneKeep(done.kept ?? null)
            : [T.doneTake(done.taken ?? null, done.kept ?? 0), done.missing ? T.missing(done.missing) : ''].filter(Boolean).join(' ');
        this.showToast(text, 12000, {
            kind: 'deleted-ask',
            action: { label: T.undo, work: { label: strings.busy.reverting, sub: T.title(w.deletedAsk?.count ?? 0) }, run: () => this.undoDeletedAsk(s, w) },
        });
        if (done.answer === 'take' && done.taken !== 0) await this.importAskLoadTree(s, r.head);
        this.researchStatusAfterWrite(s);
        return { ok: true, value: done };
    },

    /** Undo of the last decision: what was taken away is back in the research, the item waits again. */
    async undoDeletedAsk(this: UIClass, s: LiveSession, w: LiveWaiting): Promise<ToastWorkEnd> {
        const T = strings.live.deletedAsk;
        if (s.ended) return { ok: false, text: strings.live.waitBranchDown, whole: true, retry: false };
        const r = await this.postDeletedAsk(s, { do: 'undo' });
        if (!r.ok) {
            const out = importAskOutcomeOf(r, this.importAskTexts());
            return !out.ok && !out.gone ? { ok: false, text: out.text, whole: true, retry: out.retry } : { ok: false, text: T.undoGone, whole: true, retry: false };
        }
        answered.delete(itemKey(s, w.id));
        lists.delete(itemKey(s, w.id));
        if (r.written.restored !== 0) await this.importAskLoadTree(s, r.head);
        this.researchStatusAfterWrite(s);
        return { ok: true, text: strings.busy.undone };
    },

    /** Decided elsewhere, or it no longer waits (404 `waiting.none`): the item goes, a toast says why. */
    deletedAskGone(this: UIClass, s: LiveSession, w: LiveWaiting): void {
        this.settleDeletedAsk(s, w.id);
        this.showToast(strings.live.deletedAsk.gone, 6000, { kind: 'deleted-ask' });
        this.researchStatusAfterWrite(s);
    },

    /** The item goes at once and stays hidden until a status leaves it out. */
    settleDeletedAsk(this: UIClass, s: LiveSession, id: string): void {
        const key = itemKey(s, id);
        answered.add(key);
        lists.delete(key);
        picks.delete(key);
        problems.delete(key);
        s.waiting = s.waiting.filter(x => x.id !== id);
        if (s.waitingView.detail === id) s.waitingView.detail = null;
        if (liveSession() === s) this.renderLivePanel();
        this.renderResearchOverview();
    },
};

/** Forget every state (tests). */
export function resetWaitingDeleted(): void {
    lists.clear();
    picks.clear();
    answering.clear();
    problems.clear();
    answered.clear();
}
