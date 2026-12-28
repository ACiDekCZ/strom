/**
 * Deciding several at once in "What waits" (spec 174 U4 §6): a box before
 * each conflict decided by a side and each open hypothesis, "Select all in
 * {group}", the picked ones only of one group at a time (the other group's
 * boxes switched off, a sentence under its band), at most 50. The bar under
 * the group: "{n} selected" with "Clear selection", one choice (the app's or
 * the research's side; the agent's proposals or leave open), what it does to
 * the tree said beforehand, the reason (§4) and "Decide" — through the
 * research's bridge as the app paired here (no mark), or a device's gateway.
 * A choice that deletes a person asks once more. A toast says how many were
 * decided; when some did not go through, one line on top of "What waits" says
 * it, with × and, unfolded, only those with their reason. The research's
 * version follows (§9): the tree's own head when nothing of it changes, else
 * its version loaded.
 */

import { waitingConflictPersonName } from '../conflict-devices.js';
import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import type { ResearchConflict, TreeId } from '../types.js';
import { researchConflictRef, type LiveWaiting } from '../research-link.js';
import { DECIDE_BULK_FEATURE, type DecideBulkResult } from '../research-decide.js';
import {
    DecideChoice, DecideEntry, DecideGroup, clearDecideBatchRun, decideBatchCounts, decideBatchRun, decideBatchSummary,
    decideBatchProblems, decideBatchSummaryText, decideBulkItems, decideChoices, decideGroupOf, decideOtherGroup, decideSelection,
    decideSelectionFull, entryRemoves, finishDecideBatchRun, pruneDecideSelection, selectAllDecide, startDecideBatchRun,
    toggleDecideSelection,
} from '../research-decide-bulk.js';
import { hypothesisOpenProposal } from '../research-hypothesis-waiting.js';
import { researchHypotheses, isOpenHypothesis } from '../view-links.js';
import { diffValues } from '../research-changes.js';
import { otherLoadChanges } from '../research-conflict-card.js';
import { researchAutoState } from '../research-device.js';
import { bulkBoxState } from '../section-search-filter.js';
import { decideReasonHtml, growDecideReasons, updateDecideReasonCount } from './decide-reason.js';
import { conflictShield, decidedByWords, shieldedName } from './conflict-decide-ui.js';
import { personByRefn } from './research-offline-ui.js';
import { startTreeLoad, currentTreeLoad } from './tree-load-progress.js';
import { researchDateLabel, el } from './research-ui.js';
import { lastBridgeStatus, researchSendMode } from './research-sync-ui.js';
import { TreeManager } from '../tree-manager.js';
import { uiModule } from './module.js';

type Mode = 'docked' | 'overlay' | 'sheet' | 'window';

/** How long the notice of a run stays. */
const TOAST_MS = 8000;

/** The choice and the reason of a group's bar, kept while the overview draws again (per research and group). */
const bars = new Map<string, { choice: DecideChoice; note: string }>();

function barOf(rid: string, group: DecideGroup): { choice: DecideChoice; note: string } {
    const k = `${rid.toLowerCase()}|${group}`;
    let b = bars.get(k);
    if (!b) bars.set(k, b = { choice: decideChoices(group)[0]!, note: '' });
    return b;
}

/** The keyboard back where it was after a redraw (the elements carry `data-focus-key`). */
function refocus(key: string | undefined): void {
    if (!key) return;
    const target = document.querySelector<HTMLElement>(`#research-overview [data-focus-key="${CSS.escape(key)}"]`);
    if (target && !(target as HTMLButtonElement).disabled) target.focus({ preventScroll: true });
}

/** A research conflict by its id, at whichever person of the tree holds it. */
function conflictById(id: string): ResearchConflict | null {
    for (const p of Object.values(DataManager.getData().persons)) {
        const c = (p.research?.conflicts ?? []).find(x => researchConflictRef(x.id) === id);
        if (c) return c;
    }
    return null;
}

export const decideBulkMethods = uiModule({
    /**
     * Several of a group can be decided at once here: `run` — paired here with a research that decides several at
     * once (`decide.bulk`), or a device whose gateway decides them; `pair` — not paired yet (Decide pairs first);
     * null — today's ways (an older research: its link for the hypotheses' proposals).
     */
    decideBulkAvailable(group: DecideGroup): 'run' | 'pair' | null {
        const rid = this.activeResearchId();
        if (!rid || DataManager.isReadOnly()) return null;
        // Tasks to reconsider (spec 194 U4 §3): `task.review`, through the bridge (no mark) on a computer or a device.
        if (group === 'review') return this.reviewBulkOn() ? 'run' : null;
        const mode = this.researchDecideMode(group === 'conflicts' ? 'conflict' : 'hypothesis');
        if (mode === 'device') return 'run';
        const features = (this.researchStatusOf(rid) ?? lastBridgeStatus(rid))?.features ?? [];
        if (!features.includes(DECIDE_BULK_FEATURE)) return null;
        return mode === 'here' ? 'run' : mode === 'pair' ? 'pair' : null;
    },

    /** A waiting item as the bar needs it (null: not decided at once here). */
    decideWaitingEntry(w: LiveWaiting): DecideEntry | null {
        const group = decideGroupOf(w);
        if (group === 'conflicts' && w.conflict) {
            const p = personByRefn(w.person);
            return { kind: 'conflict', id: w.id, fact: w.conflict.fact, ...(w.conflict.sides ? { sides: w.conflict.sides } : {}), ...(w.conflict.gone ? { gone: true as const } : {}), ...(w.conflict.older ? { older: true as const } : {}),
                name: p ? shieldedName(p, conflictShield()) : waitingConflictPersonName(w.conflict) ?? w.person ?? '' };
        }
        if (group === 'hypotheses') {
            const h = researchHypotheses(DataManager.getData()).get(w.id);
            if (!h || !isOpenHypothesis(h)) return null;
            return { kind: 'hypothesis', id: w.id, proposal: hypothesisOpenProposal(h, w) !== undefined };
        }
        return null;
    },

    /** The run of a group still writes (its boxes and bar are switched off meanwhile). */
    decideBulkRunning(rid: string): boolean {
        return !!decideBatchRun(rid)?.running;
    },

    /** A box before a row of a group: switched off while a run writes, while another group has picked ones, or at 50. */
    decideBoxEl(rid: string, group: DecideGroup, id: string, where: string, label?: string): HTMLInputElement {
        const box = el('input', 'hp2-box dbk-box');
        box.type = 'checkbox';
        box.dataset.decide = id;
        box.dataset.focusKey = `dbk:${where}:${id}`;
        box.setAttribute('aria-label', label ?? strings.research.hypoAcceptPick(id));
        const sel = decideSelection(rid);
        const picked = sel.group === group && sel.ids.has(id);
        box.checked = picked;
        if (this.decideBulkRunning(rid) || decideOtherGroup(rid, group)) box.disabled = true;
        else if (!picked && decideSelectionFull(rid)) {
            box.disabled = true;
            box.title = strings.conflict.decideMax;
        }
        box.onchange = () => {
            toggleDecideSelection(rid, group, id, box.checked);
            this.renderResearchOverview();
            refocus(box.dataset.focusKey);
        };
        return box;
    },

    /**
     * Above a group's rows: "Select all in {group}" (its box empty, – or ✓), or — another group has picked ones —
     * the sentence that only one group is picked at a time. Null when there is nothing to pick.
     */
    decideHeadEl(rid: string, group: DecideGroup, ids: readonly string[], where: string): HTMLElement | null {
        const k = strings.conflict;
        if (ids.length === 0) return null;
        const head = el('div', 'hp2-head dbk-head');
        if (decideOtherGroup(rid, group)) {
            head.appendChild(el('p', 'dbk-one', k.decideOneGroup(decideSelection(rid).group!)));
            return head;
        }
        const sel = decideSelection(rid);
        const state = bulkBoxState(ids, sel.group === group ? sel.ids : new Set());
        const all = el('label', 'hp2-all');
        const box = el('input', 'hp2-all-box');
        box.type = 'checkbox';
        box.checked = state === 'all';
        box.indeterminate = state === 'some';
        box.setAttribute('aria-checked', state === 'some' ? 'mixed' : String(state === 'all'));
        box.dataset.focusKey = `dbk:${where}:all:${group}`;
        box.disabled = this.decideBulkRunning(rid);
        // At 50 no more can be added: the box (– or ✓) then clears this list's picked ones.
        const clears = state === 'all' || (state === 'some' && decideSelectionFull(rid));
        box.onchange = () => {
            if (clears) for (const id of ids) toggleDecideSelection(rid, group, id, false);
            else selectAllDecide(rid, group, ids);
            this.renderResearchOverview();
            refocus(box.dataset.focusKey);
        };
        all.append(box, el('span', 'hp2-all-text', group === 'review' ? strings.research.reconsider.selectAll : k.decideSelectAll(group)));
        head.appendChild(all);
        return head;
    },

    /** What became of a row in the last run (a line under it), or null. */
    decideRowLineEl(rid: string, id: string, where = 'row'): HTMLElement | null {
        const k = strings.conflict;
        const run = decideBatchRun(rid);
        const o = run?.items.get(id);
        if (!run || !o) return null;
        const line = el('p', `dbk-line dbk-line--${o.state}`);
        line.dataset.state = o.state;
        if (o.state === 'running') line.textContent = k.decideItemRunning;
        else if (o.state === 'done') line.textContent = k.decideItemDone;
        else if (o.state === 'already') {
            const by = o.decided ? decidedByWords({ by: o.decided.by, at: o.decided.at, ...(o.decided.device?.name ? { device: o.decided.device.name } : {}) }) : null;
            line.textContent = k.decideItemAlready(by?.who ?? '');
        } else if (o.state === 'refused') line.textContent = k.notPossible(o.reason ?? k.refusedPlain);
        else {
            line.append(`${k.decideItemFailed} `);
            const again = el('button', 'link-button dbk-retry', k.retry);
            again.type = 'button';
            again.dataset.focusKey = `dbk:retry:${where}:${id}`;
            again.onclick = () => void this.decideBatch(rid, run.group);
            line.appendChild(again);
        }
        return line;
    },

    /**
     * The bar under a group with picked ones (DEV §6): "{n} selected" (at 50 "At most 50 can be selected"), "Clear
     * selection", the choice, what it does, the reason and "Decide" ("Pair and send" before pairing). While a run
     * writes: all switched off with "Writing to the research…". A phone: held at the bottom of the panel.
     */
    decideBarEl(rid: string, group: DecideGroup, mode: Mode, entries: ReadonlyMap<string, DecideEntry>): HTMLElement | null {
        const k = strings.conflict;
        const sel = decideSelection(rid);
        const run = decideBatchRun(rid);
        const running = !!run?.running && run.group === group;
        if (sel.group !== group && !running) return null;
        const ids = running ? run!.ids : [...sel.ids];
        if (ids.length === 0) return null;
        const bar = barOf(rid, group);
        const host = el('div', `dbk-bar${mode === 'sheet' ? ' dbk-bar--sheet' : ''}`);
        host.dataset.group = group;
        const top = host.appendChild(el('div', 'dbk-top'));
        const count = top.appendChild(el('p', 'dbk-count'));
        count.appendChild(el('strong', undefined, k.decideSelected(ids.length)));
        if (decideSelectionFull(rid)) count.appendChild(el('span', 'dbk-max', k.decideMax));
        const clear = el('button', 'link-button dbk-clear', k.decideClear);
        clear.type = 'button';
        clear.dataset.focusKey = `dbk:clear:${group}`;
        clear.disabled = running;
        clear.onclick = () => {
            for (const id of ids) toggleDecideSelection(rid, group, id, false);
            this.renderResearchOverview();
            refocus(`dbk:waiting:all:${group}`);
        };
        top.appendChild(clear);
        // One choice for all of them (a segment).
        const seg = host.appendChild(el('div', 'sel-seg dbk-seg'));
        seg.setAttribute('role', 'radiogroup');
        const rk = strings.research.reconsider;
        const review = group === 'review';
        seg.setAttribute('aria-label', review ? rk.choiceLabel : k.decideChoiceLabel);
        for (const c of decideChoices(group)) {
            const opt = el('button', 'sel-opt dbk-choice', review ? (c === 'proposal' ? rk.byProposal : c === 'keep' ? rk.keep : strings.research.drop)
                : c === 'keep' ? k.decideKeep : c === 'take' ? k.decideTake : c === 'accept' ? k.decideAcceptAll : k.decideLeaveAll);
            opt.type = 'button';
            opt.dataset.selForm = 'seg';
            opt.dataset.choice = c;
            opt.dataset.focusKey = `dbk:choice:${group}:${c}`;
            opt.setAttribute('role', 'radio');
            opt.setAttribute('aria-checked', String(bar.choice === c));
            opt.disabled = running;
            opt.onclick = () => {
                bar.choice = c;
                this.renderResearchOverview();
                refocus(opt.dataset.focusKey);
            };
            seg.appendChild(opt);
        }
        const picked = ids.map(id => entries.get(id)).filter((e): e is DecideEntry => !!e);
        const sum = decideBatchSummaryText(decideBatchSummary(picked, bar.choice));
        if (sum) host.appendChild(el('p', 'dbk-sum', sum));
        // A task to reconsider is decided without a reason (the change that marked it is the reason).
        if (!review) {
            const reason = host.appendChild(el('div', 'dbk-reason'));
            reason.innerHTML = decideReasonHtml(`bulk-${group}`, bar.note, { disabled: running });
            const field = reason.querySelector<HTMLTextAreaElement>('textarea');
            if (field) {
                field.dataset.focusKey = `dbk:reason:${group}`;
                field.addEventListener('input', () => {
                    bar.note = field.value;
                    updateDecideReasonCount(field);
                });
            }
            growDecideReasons(reason);
        }
        const foot = host.appendChild(el('div', 'dbk-foot'));
        if (running) {
            const busy = foot.appendChild(el('p', 'dbk-busy', k.decideWriting(ids.length)));
            busy.setAttribute('role', 'status');
        }
        const pair = this.decideBulkAvailable(group) === 'pair';
        const go = el('button', 'primary dbk-run', pair ? k.pairSend : review ? rk.go : k.decideRun);
        go.type = 'button';
        go.dataset.focusKey = `dbk:run:${group}`;
        // Busy: still focusable, so the keyboard stays on the bar.
        if (running) go.setAttribute('aria-disabled', 'true');
        go.onclick = () => { if (!running) void this.decideBatch(rid, group); };
        foot.appendChild(go);
        return host;
    },

    /**
     * The last run's items that did not go through (`decideNoticeEl` says them). `researchId`: the research whose
     * "What waits" it is (another's than the open tree's: none).
     */
    decideProblemIds(researchId: string): string[] {
        const rid = this.activeResearchId();
        return rid && rid.toLowerCase() === researchId.toLowerCase() ? decideBatchProblems(rid) : [];
    },

    /** The lines the notice takes (a section's guessed height). */
    decideNoticeRows(researchId: string): number {
        const n = this.decideProblemIds(researchId).length;
        return n === 0 ? 0 : decideBatchRun(researchId)?.open ? n + 1 : 1;
    },

    /**
     * On top of "What waits", when something of the last run did not go through: one line "Decided 3 of 5 · 2 not
     * possible" with ×; unfolded, only those that did not, each with its reason. A run written whole says nothing
     * here (its toast does). Until × or the overview closes. Null: nothing to say.
     */
    decideNoticeEl(researchId: string): HTMLElement | null {
        const rid = this.activeResearchId();
        const run = rid ? decideBatchRun(rid) : null;
        const ids = this.decideProblemIds(researchId);
        if (!rid || !run || ids.length === 0) return null;
        const wrap = el('div', 'dbk-note');
        wrap.dataset.group = run.group;
        const head = wrap.appendChild(el('div', 'dbk-note-head'));
        const toggle = head.appendChild(el('button', 'dbk-note-toggle'));
        toggle.type = 'button';
        toggle.dataset.focusKey = 'dbk:note';
        toggle.setAttribute('aria-expanded', String(run.open));
        toggle.appendChild(el('span', 'dbk-note-chev', run.open ? '▾' : '▸')).setAttribute('aria-hidden', 'true');
        toggle.appendChild(el('span', 'dbk-result', strings.conflict.decideResult(decideBatchCounts(run)))).setAttribute('role', 'status');
        toggle.onclick = () => {
            run.open = !run.open;
            this.renderResearchOverview();
            refocus('dbk:note');
        };
        const close = head.appendChild(el('button', 'close-btn dbk-note-x', '×'));
        close.type = 'button';
        close.setAttribute('aria-label', strings.buttons.close);
        close.title = strings.buttons.close;
        close.onclick = () => {
            run.closed = true;
            this.renderResearchOverview();
            refocus(`dbk:waiting:all:${run.group}`);
        };
        if (!run.open) return wrap;
        const list = wrap.appendChild(el('ul', 'dbk-note-rows'));
        for (const id of ids) {
            const li = list.appendChild(el('li', 'dbk-note-row'));
            li.dataset.id = id;
            li.appendChild(el('span', 'dbk-note-what', run.labels.get(id) ?? id));
            const line = this.decideRowLineEl(rid, id, 'note');
            if (line) li.appendChild(line);
        }
        return wrap;
    },

    /** The items of a group "What waits" holds now, as the bar needs them (empty: not known). */
    decideWaitingEntries(group: DecideGroup): Map<string, DecideEntry> {
        if (group === 'review') return this.reviewBulkEntries();
        const rid = this.activeResearchId();
        const s = rid ? this.researchStatusOf(rid) ?? lastBridgeStatus(rid) : null;
        const out = new Map<string, DecideEntry>();
        for (const w of s?.waiting ?? []) {
            if (decideGroupOf(w) !== group) continue;
            const e = this.decideWaitingEntry(w);
            if (e) out.set(w.id, e);
        }
        return out;
    },

    /**
     * The rows of one list of "What waits" with a box before each conflict decided by a side and each open hypothesis
     * (where several are decided at once here), "Select all in {group}" over them (or the sentence that only one
     * group is picked at a time).
     */
    decidePickList(items: readonly LiveWaiting[], rows: HTMLElement): HTMLElement {
        const rid = this.activeResearchId();
        if (!rid) return rows;
        const list = rows.matches('ul') ? rows : rows.querySelector<HTMLElement>('ul.research-overview__waiting-rows') ?? rows;
        const tops: HTMLElement[] = [];
        for (const group of ['conflicts', 'hypotheses'] as const) {
            const mine = items.filter(w => decideGroupOf(w) === group);
            if (mine.length === 0 || !this.decideBulkAvailable(group)) continue;
            const all = this.decideWaitingEntries(group);
            // Picked ones gone from "What waits" (decided meanwhile): no longer picked.
            if (all.size > 0) pruneDecideSelection(rid, group, new Set(all.keys()));
            const ids = mine.map(w => w.id).filter(id => all.has(id));
            if (ids.length === 0) continue;
            list.classList.add('has-pick');
            for (const li of [...list.querySelectorAll<HTMLElement>(':scope > li.research-overview__waiting-item')]) {
                const id = li.dataset.id ?? '';
                if (!ids.includes(id)) continue;
                li.classList.add('dbk-item');
                li.prepend(this.decideBoxEl(rid, group, id, 'waiting'));
                const line = this.decideRowLineEl(rid, id);
                if (line) li.appendChild(line);
            }
            const head = this.decideHeadEl(rid, group, ids, 'waiting');
            if (head) tops.push(head);
        }
        // A conflict of the sources among them (spec 177 §8): decided one by one — no box, the same room kept, "one by one".
        if (list.classList.contains('has-pick')) {
            const one = new Set(items.filter(w => w.kind === 'conflict' && w.claims).map(w => w.id));
            // A child's move (spec 194 U4 §5, N10): decided one by one too — no box, the same room kept.
            const moves = new Set(items.filter(w => w.kind === 'move' || w.kind === 'moved').map(w => w.id));
            for (const li of [...list.querySelectorAll<HTMLElement>(':scope > li.research-overview__waiting-item')]) {
                const id = li.dataset.id ?? '';
                if ((!one.has(id) && !moves.has(id)) || li.classList.contains('dbk-item')) continue;
                li.classList.add('dbk-item');
                const nobox = el('span', 'prs-nobox');
                nobox.setAttribute('aria-hidden', 'true');
                li.prepend(nobox);
                if (moves.has(id)) continue;
                // Before the time, as the design has it (person · claims · "one by one" · time).
                const meta = li.querySelector<HTMLElement>('.research-overview__waiting-meta');
                if (meta) meta.insertBefore(el('span', 'prs-one', strings.conflict.claimsOneByOne), meta.querySelector(':scope > .live-time, :scope > .research-overview__waiting-sent'));
            }
        }
        if (tops.length === 0) return rows;
        const wrap = el('div', 'dbk-list');
        wrap.append(...tops, rows);
        return wrap;
    },

    /** The bar of the picked group (or of a run still writing), once under "What waits" — on a phone held at the bottom. */
    decideBarAppend(host: HTMLElement, mode: Mode): void {
        const rid = this.activeResearchId();
        if (!rid) return;
        const run = decideBatchRun(rid);
        const group = run?.running ? run.group : decideSelection(rid).group;
        if (!group || !this.decideBulkAvailable(group)) return;
        const bar = this.decideBarEl(rid, group, mode, this.decideWaitingEntries(group));
        if (bar) host.appendChild(bar);
    },

    /**
     * "Decide" of a group's bar: the picked ones with the choice and the reason go to the research at once (a person
     * deleted only once confirmed here); each row still there says what became of it, a toast the whole, a line
     * on top what did not go through; then the research's version (§9).
     */
    async decideBatch(rid: string, group: DecideGroup): Promise<void> {
        if (this.decideBulkRunning(rid) || this.activeResearchId() !== rid) return;
        const available = this.decideBulkAvailable(group);
        if (!available) return;
        const k = strings.conflict;
        const bar = barOf(rid, group);
        // Tasks to reconsider: one `POST review` with the picked ones (spec 194 U4 §3).
        if (group === 'review') {
            await this.reviewBatch(rid, bar.choice);
            refocus(`dbk:run:${group}`);
            return;
        }
        const status = this.researchStatusOf(rid) ?? lastBridgeStatus(rid);
        const byId = new Map((status?.waiting ?? []).map(w => [w.id, w]));
        const sel = decideSelection(rid);
        if (sel.group !== group) return;
        const entries: DecideEntry[] = [];
        for (const id of sel.ids) {
            const w = byId.get(id);
            const e = w ? this.decideWaitingEntry(w) : null;
            if (e) entries.push(e);
        }
        const items = decideBulkItems(entries, bar.choice);
        if (items.length === 0) return;
        // Deleting a person: asked once more, naming them (DEV §6, Milan's decision 4).
        const removed = entries.filter(e => entryRemoves(e, bar.choice));
        if (removed.length > 0) {
            const summary = decideBatchSummaryText(decideBatchSummary(entries, bar.choice));
            const ok = await this.showConfirm(`${k.decideConfirmLead(items.length, bar.choice === 'take')} ${summary}`, k.decideConfirmTitle(items.length),
                { confirmLabel: k.decideConfirmDelete, cancel: k.decideConfirmBack, variant: 'danger' });
            if (!ok || this.decideBulkRunning(rid)) return;
        }
        if (available === 'pair' && !await this.researchPairHereDialog()) return;
        const treeId = DataManager.getCurrentTreeId();
        const ids = items.map(it => it.id);
        startDecideBatchRun(rid, group, bar.choice, ids, new Map(ids.map(id => [id, byId.get(id)?.what ?? id])));
        this.renderResearchOverview();
        refocus(`dbk:run:${group}`);
        // The tree's data stay as they are only when every one keeps the app's side and none of it is a child's
        // parents (the research writes them anew), a person deleted, nor an older window's value (the tree may have the newer one): then the research's head is the tree's own.
        const ownHead = group === 'conflicts' && bar.choice === 'keep' && removed.length === 0
            && entries.every(e => e.kind === 'conflict' && !e.older && e.fact.trim().toUpperCase() !== 'FAMC');
        const result: DecideBulkResult = await this.postDecideBulk(group === 'conflicts' ? 'conflict' : 'hypothesis', items, bar.note, { ownHead });
        try {
            await this.decideBatchAnswered(rid, group, treeId, entries, bar, ownHead, result);
        } finally {
            // Its version loaded or left for later: from now on said as any (K1.5: never "newer" while it loads).
            if (result.ok) this.researchDecideLoadEnd(result.head);
        }
    },

    /** The research answered a run: each row's outcome, the toast (and the line of what did not go through), then the research's version (§9). */
    async decideBatchAnswered(rid: string, group: DecideGroup, treeId: TreeId | null, entries: readonly DecideEntry[],
        bar: { choice: DecideChoice; note: string }, ownHead: boolean, result: DecideBulkResult): Promise<void> {
        const k = strings.conflict;
        if (DataManager.getCurrentTreeId() !== treeId) {
            clearDecideBatchRun(rid);
            return;
        }
        const run = result.ok ? finishDecideBatchRun(rid, result.results) : finishDecideBatchRun(rid, null, result);
        const counts = run ? decideBatchCounts(run) : null;
        if (!result.ok && result.code === 'unpaired') this.showToast(k.pairLost, 6000);
        // The conflicts decided (here or meanwhile elsewhere) stop counting at once.
        if (treeId && result.ok && group === 'conflicts') {
            for (const e of result.results) {
                if (e.result.ok || e.result.code === 'conflict.decided' || e.result.code === 'conflict.none') await this.researchConflictSettle(treeId, e.id);
            }
        }
        if (result.ok && result.decided > 0) bar.note = '';
        this.renderResearchOverview();
        refocus(`dbk:run:${group}`);
        if (counts && result.ok) this.showToast(k.decideBatchToast(group === 'conflicts' ? 'conflicts' : 'hypotheses', counts.done, counts.of), TOAST_MS, { kind: group === 'conflicts' ? 'conflict-decided' : 'hypothesis-decided' });
        if (!result.ok || result.decided === 0) return;
        if (ownHead) await this.researchConflictKeptLoad(result.head, true);
        else await this.decideBulkLoad(group, entries, bar.choice);
        this.refreshResearchConflictCards();
    },

    /**
     * The research's version after a run that changes the tree (§9): loaded quietly when it changes nothing here but
     * what was decided (a backup first), else through the Load dialog ("Later": it waits as any newer version).
     */
    async decideBulkLoad(group: DecideGroup, entries: readonly DecideEntry[], choice: DecideChoice): Promise<boolean> {
        const ctx = this.researchSyncLink();
        if (!ctx || currentTreeLoad()) return false;
        const { treeId, link } = ctx;
        const load = startTreeLoad({ treeId });
        try {
            const version = await this.researchVersionRead(true, load);
            if (!version || DataManager.getCurrentTreeId() !== treeId) return false;
            const here = DataManager.getData();
            const there = this.researchVersionAsLoaded(version.data);
            // The facts the conflicts decided for the research's side (an older window's value: either side) bring: not counted as other changes.
            const decided = group === 'conflicts' ? entries.flatMap(e => {
                if (e.kind !== 'conflict' || (choice !== 'take' && !e.older)) return [];
                const c = conflictById(e.id);
                return c ? this.researchConflictsTakenFacts(e.id, c) : [];
            }) : [];
            const quiet = otherLoadChanges(diffValues(here, there), decided) === 0
                && this.researchReturning(there).length <= (group === 'conflicts' && choice === 'take' ? entries.filter(e => e.kind === 'conflict' && e.gone).length : 0);
            if (!quiet) {
                const st = researchAutoState(treeId);
                const nw = st.notWritten && link.sent?.state === 'written' && st.notWritten.fingerprint === link.sent.fingerprint
                    ? st.notWritten.items.length + st.notWritten.unexplained : 0;
                const answer = await this.askResearchLoad(TreeManager.getTreeMetadata(treeId)?.name ?? '', researchDateLabel(version.header.date, version.header.asOf), here, there, {
                    off: researchSendMode(link) === 'off', notWritten: nw,
                    ...(group === 'hypotheses' ? { hypotheses: this.researchHypothesisRowsFor(here, version.data, new Set(entries.map(e => e.id))) } : {}),
                });
                if (!answer || DataManager.getCurrentTreeId() !== treeId) return false;
            }
            if (!await this.ensureLocalUnlocked()) return false;
            const done = await this.applyResearch(version.data, version.header, { force: true, quiet, ...(version.header.head ? { head: version.header.head } : {}) });
            if (done !== treeId) return false;
            this.syncPersonFormWithData();
            return true;
        } finally {
            load.done();
        }
    },
});
