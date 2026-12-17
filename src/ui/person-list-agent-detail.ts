/**
 * A list from the agent in the detail of Lists of people (spec 190 U4, §5–§6).
 *
 * - §5 The brief (`requestRowHtml`), in the place of a rule (under it when the list has both): its words (2 lines,
 *   4 and "Whole brief ›" on a phone), when it was given and when the agent last added, "Add from the brief" (the AI
 *   badge: a POST `{list}` through the bridge) and "Edit the brief…" (opens a dialog, no mark). An open task of the
 *   list shows its state and "In the queue ›" instead of Add. Without the gate: the words and the day only; the
 *   research off: Add greyed with its reason; a device (the research in the home network): "Adding works on the
 *   computer…" instead of Add.
 * - §6 The rows the agent proposed: the AI tag after the name, ✓ Confirm (always shown), the reason under the name
 *   (the person's note) with the tree's sources it rests on, the filter "To check n" and "Confirm all (n)". A research
 *   without `lists.agent` (the archive) says nothing of the agent: no tag, no ✓, no filter.
 *
 * Markup and the pure parts here (tested in src/__tests__/person-list-agent-detail.test.ts); ./person-lists-ui.ts
 * draws them and runs the clicks. Outside Lists of people the AI tag shows nowhere.
 */

import { DataManager } from '../data.js';
import { strings, getCurrentLanguage } from '../strings.js';
import type { PersonId, PersonList, Source, TreeId } from '../types.js';
import { listIsAuto } from '../person-lists-data.js';
import { LISTS_AGENT_FEATURE, researchDeviceAllows, researchSourceRef, DEVICE_COMPUTER_ONLY_EVENT } from '../research-link.js';
import { createListTask } from '../list-task-bridge.js';
import { LIST_TASK_GRACE_MS, pendingListTasks, rememberListTask, type ListTaskState, type PendingListTask } from '../list-task-store.js';
import { getWindowRole } from '../windows/window-role.js';
import type { AgentTaskGate } from './agent-task-ui.js';
import { listAgentErrorView, listTaskRowsOf, pendingStateText } from './person-list-agent-ui.js';
import { listDisplayName } from '../person-lists.js';
import { researchBridgeActionLabel } from './research-open-mark.js';
import { busySpinHtml, setBusy } from './busy.js';
import { showToast } from './toast.js';
import { uiModule } from './module.js';

const TOAST_MS = 8000;

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---------------------------------------------------------------------------------------------------------------
// Pure parts
// ---------------------------------------------------------------------------------------------------------------

/**
 * What the brief's block offers: the gate of a list from the agent (`on`, `offRun`, null: nothing), or `device` —
 * a research with its agent seen from a device, where the brief is only edited (§10).
 */
export type ListAgentDetailGate = AgentTaskGate | 'device';

/** A task of the list the queue has open (waiting or at work). */
export interface OpenListTask {
    task: string;
    state: Extract<ListTaskState, 'queued' | 'running'>;
}

/** A task given here is trusted as waiting for this long, before the research's status lists it. */
export const OPEN_TASK_GRACE_MS = LIST_TASK_GRACE_MS;

/**
 * A list's open task (§5): by the list's own task or its "Add" remembered here. The research's live queue decides
 * (`rows`; null: its status is not known): a task it lists waits or runs; one it does not list has ended, unless it
 * was given here moments ago. Without a status the remembered state stands.
 */
export function listOpenTask(
    list: PersonList, pending: readonly PendingListTask[], rows: readonly { id: string; state: ListTaskState }[] | null,
    now: number = Date.now(),
): OpenListTask | null {
    const fill = pending.find(p => p.list === list.id && p.fill) ?? null;
    const ids = [...new Set([list.request?.task, fill?.task].filter((t): t is string => !!t))];
    for (const id of ids) {
        const live = rows?.find(r => r.id === id);
        if (live && (live.state === 'queued' || live.state === 'running')) return { task: id, state: live.state };
    }
    if (!fill || (fill.state !== 'queued' && fill.state !== 'running')) return null;
    if (rows && now - Date.parse(fill.at) > OPEN_TASK_GRACE_MS) return null;
    return { task: fill.task, state: fill.state };
}

/** When the agent last added to the list (its latest proposal still waiting), else undefined. */
export function lastAgentRun(list: PersonList): string | undefined {
    let best: string | undefined;
    let bestT = -Infinity;
    for (const p of list.proposed ?? []) {
        const t = Date.parse(p.at);
        if (Number.isFinite(t) && t > bestT) { bestT = t; best = p.at; }
    }
    return best;
}

/** "15. 12. 2026" — the day a brief was given. */
export function givenDate(iso: string, lang: string = getCurrentLanguage()): string {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '';
    const opts: Intl.DateTimeFormatOptions = lang === 'en'
        ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'numeric', year: 'numeric' };
    return new Date(t).toLocaleDateString(lang, opts);
}

/** "17. 12. 14:05" — when the agent last added (with the year when it is not this year). */
export function lastRunDate(iso: string, lang: string = getCurrentLanguage(), now: number = Date.now()): string {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '';
    const d = new Date(t);
    const year = d.getFullYear() !== new Date(now).getFullYear();
    return d.toLocaleString(lang, {
        day: 'numeric', month: lang === 'en' ? 'short' : 'numeric', ...(year ? { year: 'numeric' } : {}), hour: '2-digit', minute: '2-digit',
    });
}

/** The brief's meta line: "Given 15. 12. 2026 · agent last 17. 12. 14:05" (the last only when known and asked for). */
export function reqMetaText(list: PersonList, withLast: boolean): string {
    const given = givenDate(list.request?.at ?? '');
    const last = withLast ? lastAgentRun(list) : undefined;
    const lastText = last ? lastRunDate(last) : '';
    if (!given) return lastText ? strings.lists.agent.reqMeta('–', lastText) : '';
    return strings.lists.agent.reqMeta(given, lastText || undefined);
}

/** "Add from the brief" with the AI badge (§5); `offRun` greyed with its reason; `title` says what Add does (the brief on one line). */
export function fillLinkHtml(gate: ListAgentDetailGate, cls = 'pl-link', key = 'pa-fill', title = ''): string {
    const a = strings.lists.agent;
    const off = gate === 'offRun' ? ` aria-disabled="true" title="${esc(a.offRun)}"` : title ? ` title="${esc(title)}"` : '';
    return `<button type="button" class="${cls}" data-act="pa-fill" data-key="${key}"${off}>${researchBridgeActionLabel(a.fill, 'list-task')}</button>`;
}

export interface RequestRowOpts {
    gate: ListAgentDetailGate;
    /** A phone (or one held sideways): 4 lines and "Whole brief ›". */
    narrow: boolean;
    /** The lists cannot be changed here. */
    ro: boolean;
    open: OpenListTask | null;
    /**
     * The brief on one line (spec 189 K1.13 §2.3): its words shortened, "Whole brief ›" after them, the links at the
     * end; the meta and the hint go into the words' tooltip (the hint into Add's too).
     */
    line?: boolean;
    /** The brief unfolded by "Whole brief ›" (§2.3): today's whole block, words not clamped, "Collapse" after them. */
    whole?: boolean;
}

/**
 * The brief's block (§5), '' for a list without one. The links only with a gate, in a list that can change and is
 * not automatic (an automatic list keeps its brief as words).
 */
export function requestRowHtml(list: PersonList, o: RequestRowOpts): string {
    const req = list.request;
    if (!req?.text) return '';
    const a = strings.lists.agent;
    const links = !o.ro && !listIsAuto(list) && !list.builtin && o.gate !== null;
    const meta = reqMetaText(list, o.gate !== null);
    const line = !!o.line && !o.whole;
    let acts = '';
    let hint = '';
    if (links) {
        const edit = `<button type="button" class="pl-link" data-act="pa-edit" data-key="pa-edit">${esc(a.menuEdit)}</button>`;
        if (o.gate === 'device') {
            acts = edit;
            hint = a.computerOnly;
        } else if (o.open) {
            const spin = o.open.state === 'running' ? busySpinHtml(12) : '';
            acts = `<span class="pa-state">${spin}${esc(pendingStateText(o.open.state))}</span>`
                + `<button type="button" class="pl-link" data-act="pa-in-queue" data-key="pa-req-queue" data-task="${esc(o.open.task)}">${esc(strings.agentTask.inQueue)}</button>${edit}`;
        } else {
            hint = a.fillHint;
            acts = fillLinkHtml(o.gate, 'pl-link', 'pa-fill', line ? hint : '') + edit;
        }
    }
    // "Whole brief ›" on one line (a computer too) and on a phone; "Collapse" once unfolded by it.
    const whole = o.whole
        ? `<button type="button" class="pl-link pl-rule-whole" data-act="rule-fold" data-key="fold-req">${esc(strings.lists.fold)}</button>`
        : line ? `<button type="button" class="pl-link pl-rule-whole" data-act="rule-whole" data-key="whole-req">${esc(a.wholeReq)}</button>`
            : o.narrow ? `<button type="button" class="pl-link pl-rule-whole" data-act="whole-rule" data-key="whole-req">${esc(a.wholeReq)}</button>` : '';
    const title = line ? [req.text, meta, hint].filter(Boolean).join('\n') : req.text;
    return `<div class="pl-rule pa-req${line ? ' is-line' : ''}${o.whole ? ' is-whole' : ''}"><div class="pl-rule-t" title="${esc(title)}"><span class="pl-rule-k">${esc(a.reqKey)}</span> <span class="pl-rule-v">${esc(req.text)}</span></div>`
        + whole
        + (meta && !line ? `<div class="pa-req-meta">${esc(meta)}</div>` : '')
        + (acts ? `<div class="pl-rule-acts">${acts}</div>` : '')
        + (hint && !line ? `<div class="pa-req-hint">${esc(hint)}</div>` : '')
        + '</div>';
}

/**
 * The agent's proposals are shown (§6): not in view mode or an exported page, not beside a linked research that
 * says nothing of the agent (the archive, a research without `lists.agent`); without a research (a phone, a backup)
 * they are.
 */
export function proposedShownOf(o: { hidden: boolean; research: { agent: boolean; features: readonly string[] | null } | null }): boolean {
    if (o.hidden) return false;
    const r = o.research;
    if (!r) return true;
    if (!r.agent) return false;
    return !r.features || r.features.includes(LISTS_AGENT_FEATURE);
}

/** The people of a list the agent proposed and not confirmed yet (only those in `ids`), in the list's order. */
export function reviewIds(ids: readonly PersonId[], proposed: ReadonlySet<PersonId>): PersonId[] {
    return proposed.size ? ids.filter(id => proposed.has(id)) : [];
}

/** What the people of a list show (spec 084 §13, spec 190 §6): everyone, a checklist's left or done, those to check. */
export type PeopleFilter = 'all' | 'left' | 'done' | 'review';

/** The filter in force: To check with nobody left to check falls back to All. */
export function shownPeopleFilter(filter: PeopleFilter, review: number): PeopleFilter {
    return filter === 'review' && !review ? 'all' : filter;
}

/**
 * The segment's choices: a checklist All · Left n · Done n, then To check n when the agent proposed people (one
 * segment); another list All · To check n; none without either.
 */
export function peopleFilterOpts(o: { checklist: boolean; total: number; done: number; review: number }): Array<[PeopleFilter, string]> {
    const t = strings.lists;
    const opts: Array<[PeopleFilter, string]> = [];
    if (o.checklist) opts.push(['all', t.filter.all], ['left', t.filter.left(o.total - o.done)], ['done', t.filter.done(o.done)]);
    else if (o.review) opts.push(['all', t.filter.all]);
    if (o.review) opts.push(['review', t.agent.filterReview(o.review)]);
    return opts;
}

/** The segment (a .sel-seg of the "Line" choice), '' without choices. */
export function peopleFilterHtml(opts: ReadonlyArray<[PeopleFilter, string]>, filter: PeopleFilter, label: string): string {
    if (!opts.length) return '';
    return `<div class="sel-seg pl-filter" role="group" aria-label="${esc(label)}">${opts.map(([k, text]) => `<button type="button" class="sel-opt pl-filter-opt" data-sel-form="seg" data-act="filter" data-filter="${k}" data-key="filter-${k}" aria-pressed="${filter === k}">${esc(text)}</button>`).join('')}</div>`;
}

/** "Confirm all (n)" under To check (it confirms every person to check, the rows not drawn too); '' otherwise. */
export function confirmAllHtml(filter: PeopleFilter, review: number, ro: boolean): string {
    return filter === 'review' && review > 0 && !ro
        ? `<button type="button" class="pl-link pa-all" data-act="pa-all" data-key="pa-all">${esc(strings.lists.agent.confirmAll(review))}</button>` : '';
}

/** The AI tag after a proposed person's name (its words for a screen reader in the name). */
export function proposedTagHtml(): string {
    const a = strings.lists.agent;
    return `<span class="research-ai-badge" title="${esc(a.proposedTitle)}" aria-hidden="true">${esc(strings.research.aiBadge)}</span>`;
}

/** The words a screen reader hears after a proposed person's name. */
export function proposedSrHtml(): string {
    return `<span class="research-open-sr">, ${esc(strings.lists.agent.proposedSr)}</span>`;
}

/** ✓ Confirm of a proposed row (always shown). */
export function confirmButtonHtml(pid: PersonId, name: string): string {
    const a = strings.lists.agent;
    return `<button type="button" class="pa-ok" data-act="pa-ok" data-key="ok-${esc(pid)}" aria-label="${esc(`${a.confirm}: ${name}`)}" title="${esc(a.confirm)}"><span aria-hidden="true">✓</span></button>`;
}

/** The tree's sources by their research id ("S0012" → the source), for the proposals' sources. */
export function sourcesByRef(sources: Record<string, Source> | undefined): Map<string, Source> {
    const out = new Map<string, Source>();
    for (const src of Object.values(sources ?? {})) {
        const ref = researchSourceRef(src.refn);
        if (ref && !out.has(ref)) out.set(ref, src);
    }
    return out;
}

/**
 * "Source: Service record – Arvo Talvanen (S0012)" under a proposed person's reason: the sources the tree has
 * (a click opens one); '' when none of them is in the tree (its name is in the reason already).
 */
export function proposedSourcesHtml(list: PersonList, pid: PersonId, byRef: ReadonlyMap<string, Source>): string {
    const refs = list.proposed?.find(p => p.person === pid)?.sources ?? [];
    const btns = refs.map(ref => {
        const src = byRef.get(ref);
        return src ? `<button type="button" class="pl-link" data-act="pa-src" data-source="${esc(src.id)}" data-key="src-${esc(pid)}-${esc(ref)}">${esc(`${src.title} (${ref})`)}</button>` : '';
    }).filter(Boolean);
    return btns.length ? `<span class="pa-src">${esc(strings.lists.agent.source)}: ${btns.join(', ')}</span>` : '';
}

// ---------------------------------------------------------------------------------------------------------------
// §7 The people taken out by hand, §11 the agent found nobody
// ---------------------------------------------------------------------------------------------------------------

/** A person taken out by hand, as "Removed by hand" lists them. */
export interface RemovedPerson {
    id: PersonId;
    name: string;
    years: string;
}

/**
 * The people taken out of a list by hand that the tree still has (§7), in the order they were taken out; none for
 * an automatic list (nothing to put back) or one that cannot change here.
 */
export function removedPeopleOf(
    list: PersonList, person: (id: PersonId) => { name: string; years: string } | null, ro: boolean,
): RemovedPerson[] {
    if (ro || listIsAuto(list)) return [];
    const out: RemovedPerson[] = [];
    for (const pid of new Set(list.removed ?? [])) {
        if (list.personIds?.includes(pid)) continue;
        const p = person(pid);
        if (p) out.push({ id: pid, ...p });
    }
    return out;
}

/** "Removed by hand: n ›" in the detail's foot (§7), '' without anyone. */
export function removedLinkHtml(n: number, open: boolean): string {
    return n > 0
        ? `<button type="button" class="pl-link pa-rm-link" data-act="pa-removed" data-key="pa-removed" aria-haspopup="dialog" aria-expanded="${open}">${esc(strings.lists.agent.removedLink(n))}</button>`
        : '';
}

/** The popup of the people taken out by hand (§7): its head, then name, years and "Put back in the list" per person. */
export function removedMenuHtml(people: readonly RemovedPerson[]): string {
    if (!people.length) return '';
    const a = strings.lists.agent;
    const title = a.removedTitle(people.length);
    const rows = people.map(p => `<div class="pa-rm-row" data-pid="${esc(p.id)}"><span class="pa-rm-name" title="${esc(p.name)}">${esc(p.name)}</span>`
        + (p.years ? `<span class="pa-rm-years">${esc(p.years)}</span>` : '')
        + `<button type="button" class="pl-link" data-act="pa-putback" data-pid="${esc(p.id)}" data-key="pa-putback-${esc(p.id)}" aria-label="${esc(`${a.putBack}: ${p.name}`)}">${esc(a.putBack)}</button></div>`).join('');
    return `<div class="pl-menu pa-rm" role="dialog" aria-label="${esc(title)}" data-anchor="pa-removed">`
        + `<div class="pa-rm-head"><div class="pa-rm-title">${esc(title)}</div><div class="pa-rm-lead">${esc(a.removedLead)}</div></div>${rows}</div>`;
}

/**
 * An empty list with a brief (§11, the agent found nobody): its words and, with the gate, "Add from the brief" (AI)
 * and "Edit the brief…" as buttons (an open task: only Edit; a device: Edit and why Add is not here). '' when it
 * is not such a list (an automatic one, no brief, no gate): today's empty list then.
 */
export function noneFoundHtml(list: PersonList, o: RequestRowOpts): string {
    if (!list.request?.text || listIsAuto(list) || list.builtin || o.gate === null || (list.personIds?.length ?? 0) > 0) return '';
    const a = strings.lists.agent;
    let acts = '';
    let hint = '';
    if (!o.ro) {
        const edit = `<button type="button" class="secondary" data-act="pa-edit" data-key="pa-edit-empty">${esc(a.menuEdit)}</button>`;
        if (o.gate === 'device') { acts = edit; hint = a.computerOnly; } else if (o.open) acts = edit;
        else acts = fillLinkHtml(o.gate, 'secondary', 'pa-fill-empty') + edit;
    }
    return `<div class="pl-people pl-people--empty pa-none"><p class="pl-empty-text">${esc(a.noneFound)}</p>`
        + (acts ? `<div class="pa-empty-acts">${acts}</div>` : '')
        + (hint ? `<p class="pa-req-hint">${esc(hint)}</p>` : '') + '</div>';
}

// ---------------------------------------------------------------------------------------------------------------
// The UI: the gate, the open task, Add from the brief
// ---------------------------------------------------------------------------------------------------------------

/** Lists whose "Add from the brief" is on its way (a second click waits). */
const filling = new Set<string>();

export const personListAgentDetailMethods = uiModule({
    /** What the brief's block offers here (§5, §10). */
    listAgentDetailGate(): ListAgentDetailGate {
        const gate = this.listAgentGate();
        if (gate) return gate;
        const mc = this.materialsContext();
        if (!mc?.agent || !mc.env.features?.includes(LISTS_AGENT_FEATURE)) return null;
        if (researchDeviceAllows('list-task') || DataManager.listsReadOnly() || getWindowRole() === 'satellite') return null;
        return 'device';
    },

    /** The agent's proposals are shown here (§6). */
    listProposedShown(): boolean {
        const mc = this.materialsContext();
        return proposedShownOf({
            hidden: DataManager.isViewMode() || DataManager.isBrowse(),
            research: mc ? { agent: mc.agent, features: mc.env.features ?? null } : null,
        });
    },

    /** The list's task the queue has open, else null. */
    listOpenTaskOf(list: PersonList): OpenListTask | null {
        const treeId = DataManager.getCurrentTreeId();
        const mc = this.materialsContext();
        const status = mc ? this.researchStatusOf(mc.researchId) : null;
        return listOpenTask(list, treeId ? pendingListTasks(treeId) : [], status ? listTaskRowsOf(status) : null);
    },

    /**
     * Add from the brief (§5): the list's task given to the research (POST `{list}`, no brief: the list's own), the
     * addition remembered (its state in the detail until it ends); a refusal said in a toast.
     */
    async fillPersonListFromBrief(listId: string, btn: HTMLElement | null): Promise<void> {
        const list = DataManager.getPersonList(listId);
        if (!list?.request?.text || listIsAuto(list) || filling.has(listId)) return;
        const a = strings.lists.agent;
        const mc = this.materialsContext();
        if (!mc?.base || this.listAgentGate() !== 'on') { showToast(a.offRun, TOAST_MS); return; }
        filling.add(listId);
        if (btn) setBusy(btn, true, { label: strings.busy.sending, kind: 'write' });
        const treeId = mc.treeId;
        try {
            const before = await this.researchHeadBeforeWrite(mc.researchId, { ask: true, base: mc.base });
            const res = await createListTask(mc.base, { list: listId }, { sendTree: () => this.postResearchSend(treeId as TreeId, { auto: true }) });
            if (btn?.isConnected) setBusy(btn, false);
            if (!res.ok) {
                if (res.error.kind === 'lists.task') window.dispatchEvent(new CustomEvent(DEVICE_COMPUTER_ONLY_EVENT, { detail: { action: 'list-task' } }));
                showToast(listAgentErrorView(res.error).text, TOAST_MS);
                return;
            }
            this.researchTakeOwnWriteHead(mc.researchId, before, res.value.head, res.value.parent);
            rememberListTask(treeId, {
                list: listId, name: listDisplayName(list), request: list.request.text, task: res.value.task,
                state: 'queued', at: new Date().toISOString(), fill: true,
            });
            const task = res.value.task;
            showToast(res.value.again ? a.toastAgain : strings.agentTask.toastIdle, TOAST_MS, {
                action: { label: strings.agentTask.inQueue, run: () => this.showQueueTask(task) },
            });
        } finally {
            filling.delete(listId);
            if (this.isPersonListsOpen()) this.queuePersonListsRender();
        }
    },
});
