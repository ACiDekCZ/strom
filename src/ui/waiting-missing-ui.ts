/**
 * "The file sent is missing N of M people" in Awaiting action (1224,
 * `waiting.missing`): who is missing (read when the item opens, only to look
 * at) and two decisions: all of them stay in the research, or a question for
 * each as before. Taking all of them away at once is not offered. Undo of the
 * decision stands in its toast. The pure half is research-missing-ask.ts.
 *
 * Through the bridge, without a terminal and without an agent: no mark
 * (CLAUDE.md). The overview's own window asks the main window to read and
 * write (readMissingAskItem / writeMissingAskAnswer are overridden there).
 */

import { strings } from '../strings.js';
import { LiveWaiting, inShowcase, researchDeviceAllows } from '../research-link.js';
import { inDeviceMode } from './device-mode-ui.js';
import { importAskOutcomeOf, type ImportAskOutcome } from '../research-import-ask.js';
import {
    answerMissingAsk, readMissingAskPreview,
    type MissingAskDo, type MissingAskPreview, type MissingAskWritten,
} from '../research-missing-ask.js';
import { conflictShield, shieldedName } from './conflict-decide-ui.js';
import { el, liveSession, type LiveSession } from './research-ui.js';
import { personByRefn } from './research-offline-ui.js';
import { importAskDayText } from './waiting-import-ui.js';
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
    | { phase: 'ok'; preview: MissingAskPreview; said: number }
    | { phase: 'failed'; text: string; retry: boolean; base: string };

const lists = new Map<string, ListState>();
/** How an item's list is looked at: every row shown, how far it is scrolled. */
const looks = new Map<string, { all: boolean; scroll: number }>();
/** Decisions on their way (their button works, the other waits). */
const answering = new Map<string, 'keep' | 'each'>();
const problems = new Map<string, { text: string; tone: 'warn' | 'danger'; retry: (() => void) | null }>();
/** Items decided here (or gone), by research and item: hidden while a status read before still lists them. */
const answered = new Set<string>();

/** Who it is: the person here (a living one of a protected file by its label), else as the research says, never empty. */
function nameOf(p: { id: string; name: string }): string {
    const here = personByRefn(p.id);
    return here ? shieldedName(here, conflictShield()) : p.name || p.id;
}

/** The item's row in a list: the day of the send and up to three of the people. */
export function missingAskWho(w: Pick<LiveWaiting, 'missingAsk'>): string {
    const a = w.missingAsk;
    if (!a) return '';
    const names = a.samples.map(nameOf).join(', ');
    return [importAskDayText(a.day), names ? `${names}${a.count > a.samples.length ? '…' : ''}` : ''].filter(Boolean).join(' · ');
}

/** The people an item names, for its search. */
export const missingAskNames = (w: Pick<LiveWaiting, 'missingAsk'>): string[] => (w.missingAsk?.samples ?? []).map(nameOf);

export const waitingMissingMethods = {
    /** A new status's waiting items: one decided here stays hidden while a status read before the decision still lists it. */
    withoutMissingAnswers(s: LiveSession, items: LiveWaiting[]): LiveWaiting[] {
        const there = new Set(items.filter(w => w.kind === 'missing').map(w => itemKey(s, w.id)));
        for (const key of [...answered]) if (key.startsWith(itemKey(s, '')) && !there.has(key)) answered.delete(key);
        return answered.size ? items.filter(w => w.kind !== 'missing' || !answered.has(itemKey(s, w.id))) : items;
    },

    /** The item's detail: who is missing, what each decision does, the two decisions, a refusal's sentence. */
    appendMissingAskDetail(this: UIClass, host: HTMLElement, w: LiveWaiting, s: LiveSession): void {
        const ask = w.missingAsk;
        if (!ask) return;
        const T = strings.live.missingAsk;
        const L = strings.live;
        const key = itemKey(s, w.id);
        const showcase = inShowcase();
        const down = s.ended || s.lostSince !== null;
        const known = lists.get(key);
        // Not read while the bridge was not known yet (a page just loaded): read again once it is.
        const missed = known?.phase === 'failed' && known.retry && known.base !== s.bridge.base;
        if (!showcase && !down && (!known || missed || (known.phase === 'ok' && known.said !== ask.count && !answering.has(key)))) void this.loadMissingAskList(s, w);
        const box = el('div', 'research-overview__deleted-ask');
        box.appendChild(el('p', 'research-overview__muted', T.lead(importAskDayText(ask.day))));
        if (!showcase) box.appendChild(this.missingAskListEl(s, w, lists.get(key) ?? null));
        host.appendChild(box);
        if (!researchDeviceAllows('waiting-missing')) {
            host.appendChild(el('p', 'research-overview__muted research-offline__elsewhere', L.waitBranchElsewhere));
            return;
        }
        host.appendChild(el('p', 'research-overview__deleted-rest', T.rest));
        const busy = answering.get(key);
        // On a device nothing is decided unseen (spec 157 K2.3): the decisions wait for the list.
        const unseen = inDeviceMode() && lists.get(key)?.phase !== 'ok';
        const actions = el('div', 'research-offline__wait-actions research-overview__import-actions');
        for (const what of ['keep', 'each'] as const) {
            const btn = el('button', `live-waiting-answer research-overview__waiting-action${what === 'keep' ? ' is-primary' : ''}`, T[what]);
            btn.type = 'button';
            btn.dataset.do = what;
            btn.dataset.action = `missing-${what}`;
            btn.dataset.focusKey = `missing-${what}:${w.id}`;
            if (showcase) markShowcaseOff(btn, 'none');
            else {
                if (down || busy || unseen) btn.setAttribute('aria-disabled', 'true');
                if (down) btn.title = L.waitBranchDown;
                btn.onclick = (e) => {
                    e.stopPropagation();
                    if (btn.getAttribute('aria-disabled') !== 'true') this.answerMissingAskFrom(btn, s, w, what);
                };
            }
            actions.appendChild(btn);
        }
        host.appendChild(actions);
        if (down && !showcase) host.appendChild(el('p', 'research-overview__muted research-offline__held', L.waitBranchDown));
        const problem = problems.get(key);
        if (problem) host.appendChild(this.importAskProblemEl(problem.text, problem.tone, problem.retry));
    },

    /** The list: being read, its people, or why it was not read. */
    missingAskListEl(this: UIClass, s: LiveSession, w: LiveWaiting, state: ListState | null): HTMLElement {
        const T = strings.live.missingAsk;
        const key = itemKey(s, w.id);
        const wrap = el('div', 'research-overview__deleted-wrap');
        if (!state || state.phase === 'loading') {
            wrap.appendChild(el('p', 'research-overview__muted', T.loading));
            return wrap;
        }
        if (state.phase === 'failed') {
            wrap.appendChild(this.importAskProblemEl(state.text, 'danger', state.retry ? () => {
                lists.delete(key);
                void this.loadMissingAskList(s, w);
            } : null));
            return wrap;
        }
        const look = looks.get(key) ?? { all: false, scroll: 0 };
        looks.set(key, look);
        const items = state.preview.items;
        const list = el('ul', 'research-overview__deleted-list');
        // A list that scrolls is reached by the keyboard too.
        list.tabIndex = 0;
        list.dataset.focusKey = `missing-list:${w.id}`;
        list.setAttribute('aria-label', T.title(state.preview.count, state.preview.of));
        for (const item of look.all ? items : items.slice(0, ROWS_FIRST)) {
            const li = el('li', 'research-overview__missing-item');
            li.appendChild(el('b', undefined, nameOf(item)));
            if (item.backed) li.appendChild(el('span', 'research-overview__deleted-meta', T.backed));
            list.appendChild(li);
        }
        // The overview is drawn anew: the list stays where it was scrolled.
        list.addEventListener('scroll', () => { if (list.isConnected) look.scroll = list.scrollTop; });
        if (look.scroll) requestAnimationFrame(() => { list.scrollTop = look.scroll; });
        wrap.appendChild(list);
        if (!look.all && items.length > ROWS_FIRST) {
            const more = el('button', 'link-button research-overview__deleted-more', T.showAll(items.length));
            more.type = 'button';
            more.dataset.focusKey = `missing-more:${w.id}`;
            more.onclick = (e) => {
                e.stopPropagation();
                look.all = true;
                this.renderResearchOverview();
            };
            wrap.appendChild(more);
        }
        const unseen = state.preview.count - items.length;
        if (unseen > 0) wrap.appendChild(el('p', 'research-overview__muted research-overview__missing-unseen', T.unseen(unseen)));
        return wrap;
    },

    /** Read the list (its state drawn when it ends); gone (404): the item goes, a toast says why. */
    async loadMissingAskList(this: UIClass, s: LiveSession, w: LiveWaiting): Promise<void> {
        const key = itemKey(s, w.id);
        const base = s.bridge.base;
        lists.set(key, { phase: 'loading' });
        const out = await this.readMissingAskItem(s, w);
        if (lists.get(key)?.phase !== 'loading') return;
        if (out.ok) lists.set(key, { phase: 'ok', preview: out.value, said: w.missingAsk?.count ?? 0 });
        else if (out.gone) {
            this.missingAskGone(s, w);
            return;
        } else lists.set(key, { phase: 'failed', text: out.retry ? out.text : strings.live.missingAsk.listFailed, retry: out.retry, base });
        this.renderResearchOverview();
    },

    /** The list through this page's bridge (the overview's own window asks the main window). */
    async readMissingAskItem(this: UIClass, s: LiveSession, w: LiveWaiting): Promise<ImportAskOutcome<MissingAskPreview>> {
        if (s.ended) return { ok: false, gone: true };
        const r = await readMissingAskPreview(s.bridge.base, w.id);
        if (s.ended) return { ok: false, gone: true };
        return r.ok ? { ok: true, value: r.preview } : importAskOutcomeOf(r, this.importAskTexts());
    },

    /** A decision from its button: the button works until the outcome; a refusal stands under it. */
    answerMissingAskFrom(this: UIClass, btn: HTMLElement, s: LiveSession, w: LiveWaiting, what: 'keep' | 'each'): void {
        const key = itemKey(s, w.id);
        if (answering.has(key)) return;
        answering.set(key, what);
        problems.delete(key);
        void runBusy(btn, async () => {
            let out: ImportAskOutcome<MissingAskWritten>;
            try {
                out = await this.writeMissingAskAnswer(s, w, what);
            } finally {
                answering.delete(key);
            }
            if (out.ok || out.gone) {
                lists.delete(key);
                looks.delete(key);
            } else problems.set(key, { text: out.text, tone: out.tone, retry: out.retry ? () => this.answerMissingAskFrom(btn, s, w, what) : null });
            this.renderResearchOverview();
            return out.ok;
        }, { label: strings.busy.saving, timeoutMs: Infinity });
    },

    /** The decision through the bridge, once more after a short "busy" (503 with Retry-After). */
    async postMissingAsk(s: LiveSession, id: string, what: MissingAskDo): ReturnType<typeof answerMissingAsk> {
        const r = await answerMissingAsk(s.bridge.base, id, what);
        const wait = !r.ok && r.code === 'busy' ? Math.max(1, r.retryAfter ?? 2) : null;
        if (wait === null || wait > 5 || s.ended) return r;
        await new Promise(res => setTimeout(res, wait * 1000));
        return s.ended ? r : answerMissingAsk(s.bridge.base, id, what);
    },

    /**
     * Write the decision: done — the item goes, a toast says what became of it, with Undo (the tree here is not loaded
     * again: what it misses comes with the research's version, loaded as ever); 404 — decided elsewhere; else why not.
     */
    async writeMissingAskAnswer(this: UIClass, s: LiveSession, w: LiveWaiting, what: 'keep' | 'each'): Promise<ImportAskOutcome<MissingAskWritten>> {
        if (s.ended) return { ok: false, gone: true };
        const T = strings.live.missingAsk;
        const r = await this.postMissingAsk(s, w.id, what);
        if (s.ended) return { ok: false, gone: true };
        if (!r.ok) {
            const out = importAskOutcomeOf(r, this.importAskTexts());
            if (!out.ok && out.gone) this.missingAskGone(s, w);
            return out;
        }
        this.settleMissingAsk(s, w.id);
        this.showToast(what === 'keep' ? T.doneKeep(r.written.kept ?? null) : T.doneEach(r.written.asked ?? null), 12000, {
            kind: 'missing-ask',
            action: { label: T.undo, work: { label: strings.busy.reverting, sub: T.title(w.missingAsk?.count ?? 0, w.missingAsk?.of ?? 0) }, run: () => this.undoMissingAsk(s, w) },
        });
        this.researchStatusAfterWrite(s);
        return { ok: true, value: r.written };
    },

    /** Undo of the last decision: the item waits again; not once one of its questions is decided (409 `missing.decided`). */
    async undoMissingAsk(this: UIClass, s: LiveSession, w: LiveWaiting): Promise<ToastWorkEnd> {
        const T = strings.live.missingAsk;
        if (s.ended) return { ok: false, text: strings.live.waitBranchDown, whole: true, retry: false };
        const r = await this.postMissingAsk(s, w.id, 'undo');
        if (!r.ok) {
            if (r.errorCode === 'missing.decided') return { ok: false, text: T.undoDecided, whole: true, retry: false };
            const out = importAskOutcomeOf(r, this.importAskTexts());
            return !out.ok && !out.gone ? { ok: false, text: out.text, whole: true, retry: out.retry } : { ok: false, text: T.undoGone, whole: true, retry: false };
        }
        answered.delete(itemKey(s, w.id));
        lists.delete(itemKey(s, w.id));
        this.researchStatusAfterWrite(s);
        return { ok: true, text: strings.busy.undone };
    },

    /** Decided elsewhere, or it no longer waits (404 `waiting.none`): the item goes, a toast says why. */
    missingAskGone(this: UIClass, s: LiveSession, w: LiveWaiting): void {
        this.settleMissingAsk(s, w.id);
        this.showToast(strings.live.missingAsk.gone, 6000, { kind: 'missing-ask' });
        this.researchStatusAfterWrite(s);
    },

    /** The item goes at once and stays hidden until a status leaves it out. */
    settleMissingAsk(this: UIClass, s: LiveSession, id: string): void {
        const key = itemKey(s, id);
        answered.add(key);
        lists.delete(key);
        looks.delete(key);
        problems.delete(key);
        s.waiting = s.waiting.filter(x => x.id !== id);
        if (s.waitingView.detail === id) s.waitingView.detail = null;
        if (liveSession() === s) this.renderLivePanel();
        this.renderResearchOverview();
    },
};

/** Forget every state (tests). */
export function resetWaitingMissing(): void {
    lists.clear();
    looks.clear();
    answering.clear();
    problems.clear();
    answered.clear();
}
