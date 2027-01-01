/**
 * A task for the agent in the queue and what it changed (spec 173 U4 §3–§4, §6–§7): its row shown from a toast,
 * the toast when it is done, the overview of its changes and undoing them as a whole.
 *
 * The tasks are the research's, never the tree's: nothing here goes into the tree's journal, its export or its undo.
 */

import {
    agentTask, agentTaskChanges, agentTaskBlockedOf, agentTaskAddedPersons, agentTaskChangeCount, agentTaskGroupCount, agentTaskUndoPreview, undoAgentTask,
    AGENT_TASK_CHANGE_GROUPS, type AgentTask, type AgentTaskBlocked, type AgentTaskChangeGroup, type AgentTaskChanges,
    type AgentTaskError, type AgentTaskUndoPreview,
} from '../agent-task-bridge.js';
import { researchNow, researchDeviceAllows, TASK_INSTRUCTION_FEATURE, TASK_UNDO_FEATURE, type LiveQueueItem } from '../research-link.js';
import { patchResearchAutoState, researchAutoState } from '../research-device.js';
import { formatLiveClock } from '../live-time.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { shownName } from '../person-name.js';
import type { PersonId, ResearchLink } from '../types.js';
import { button, materialDialog, type MaterialDialog } from './material-actions-ui.js';
import { personByRefn, setQueueBranchFilter } from './research-offline-ui.js';
import { setQueueDirectionFilter } from './research-directions-ui.js';
import { clearQueueFilter } from './queue-filter-ui.js';
import { clearQueueSearch } from './queue-search-ui.js';
import { overviewMode } from './research-overview-ui.js';
import { researchSession, type LiveSession } from './research-ui.js';
import { showToast } from './toast.js';
import { closeImageViewer } from './image-viewer.js';
import { overviewInWindow } from '../windows/overview-window.js';
import { uiModule } from './module.js';
import { researchFactLabel, researchValueText } from './person-research-ui.js';
import { houseRefusalReason, writeRefusedText } from './house-write-said.js';
import { writeHeldOfCode } from '../research-write-held.js';

/** A group's rows shown before "More (n) ▸" (as the Diary's lists). */
export const AGENT_TASK_GROUP_SHOWN = 10;
/** Later changes named in a refused undo (the rest as "and n more"). */
export const AGENT_TASK_BLOCKED_SHOWN = 5;
/** How long a task's row shown from its toast stands lit. */
const ROW_FLASH_MS = 1600;
/** How long the row is looked for after the overview opened (its own window or a slow first draw). */
const ROW_WAIT_MS = 4000;
/** The list of tasks asked again for a task gone from the queue at most this often. */
const GONE_ASK_MS = 15_000;
/** Tasks remembered as seen open, and told done (per tree). */
const SEEN_MOST = 50;

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
};

// ==================== PURE PARTS ====================

/** A row of the overview of changes: who (a person of the research, P…), its words, its tags. */
export interface AgentTaskChangeRow {
    /** The person the row is about (a link to the tree), or none. */
    who?: string;
    /** The row's words (after the person; a relationship's whole text). */
    text?: string;
    /** Its years (`dv-status`). */
    span?: string;
    /** Details under the person (kind and text). */
    facts?: { kind: string; text: string; lead?: boolean }[];
    tags?: string[];
}

/** A group of the overview: its title and its rows (only groups with rows). */
export interface AgentTaskChangeSection {
    group: AgentTaskChangeGroup;
    rows: AgentTaskChangeRow[];
}

/**
 * The overview's groups as the Diary's "What happened" shows them (spec 173 U4 §6): added people, relationships
 * ("A ∞ B", "A → child C"), details by person (a lead of a new person tagged), alternatives (the research's
 * conflicts and leads of people the tree had), sources, hypotheses, places, tasks. Empty groups are left out.
 */
export function agentTaskChangeSections(c: Pick<AgentTaskChanges, 'groups'>, nameOf: (ref: string) => string,
    words: { living: string; child: string }): AgentTaskChangeSection[] {
    const g = c.groups;
    const people = agentTaskAddedPersons(c);
    const added = new Set(people.map(p => p.id));
    const rows: Record<AgentTaskChangeGroup, AgentTaskChangeRow[]> = {
        persons: people.map(p => ({ who: p.id, ...(p.span ? { span: p.span } : {}), ...(p.living ? { tags: [words.living] } : {}) })),
        families: g.families.flatMap(f => {
            const out: AgentTaskChangeRow[] = [];
            const partners = f.partners.map(nameOf);
            if (partners.length >= 2) out.push({ text: partners.join(' ∞ ') });
            // The child's parent the tree knows (else the first named): "Ilsa → child Aino".
            const parent = f.partners.find(p => !added.has(p)) ?? f.partners[0];
            for (const ch of f.children) out.push({ text: parent ? `${nameOf(parent)} → ${words.child} ${nameOf(ch)}` : `${words.child} ${nameOf(ch)}` });
            if (!out.length && partners.length === 1) out.push({ text: partners[0] });
            return out;
        }),
        facts: [],
        conflicts: g.conflicts.map(x => ({ text: x.title })),
        sources: g.sources.map(x => ({ text: x.title })),
        hypotheses: g.hypotheses.map(x => ({ text: x.title })),
        places: g.places.map(x => ({ text: x.name })),
        tasks: g.tasks.filter(x => x.what).map(x => ({ text: x.what })),
    };
    // Details by their person, in the order they came; a lead of someone the tree had is an alternative.
    const byOwner = new Map<string, AgentTaskChangeRow>();
    const altByOwner = new Map<string, AgentTaskChangeRow>();
    for (const f of g.facts) {
        const lead = f.status === 'lead';
        const alt = lead && !!f.owner && !added.has(f.owner);
        const map = alt ? altByOwner : byOwner;
        let row = map.get(f.owner);
        if (!row) {
            row = { ...(f.owner ? { who: f.owner } : {}), facts: [] };
            map.set(f.owner, row);
            (alt ? rows.conflicts : rows.facts).push(row);
        }
        row.facts!.push({ kind: agentTaskFactKind(f.kind), text: agentTaskFactText(f), ...(lead ? { lead: true } : {}) });
    }
    return AGENT_TASK_CHANGE_GROUPS.filter(k => rows[k].length > 0).map(group => ({ group, rows: rows[group] }));
}

/** A GEDCOM tag as the research says a fact's kind ("BIRT", "_MILT"); words ("Birth") are not one. */
const FACT_TAG = /^_?[A-Z][A-Z0-9_]{1,30}$/;

/**
 * A fact's kind as the overview names it (1206 finding 2): a tag by the app's own name of it (BIRT "Birth", cs
 * "Narození"), a tag the app has no name for as a fact or an event in general, never the bare tag; words as they come.
 */
export function agentTaskFactKind(kind: string): string {
    const k = kind.trim();
    if (!FACT_TAG.test(k)) return k;
    const named = researchFactLabel(k);
    if (named !== k) return named;
    return strings.gedcomNotes.factLabels[k] ?? strings.gedcomNotes.genericEvent;
}

/**
 * A fact's words under its kind (1206 finding 2): its date (in the app's date style), place and value when the
 * research says them apart, else its text without the tag it starts with ("BIRT 1878" → "1878").
 */
export function agentTaskFactText(f: { kind: string; text: string; date?: string; place?: string; value?: string }): string {
    const kind = f.kind.trim();
    if (f.date || f.place || f.value) {
        return [f.date ? researchValueText('DATE', f.date) : '', f.place ?? '', f.value ? researchValueText(kind, f.value) : '']
            .filter(Boolean).join(', ');
    }
    const rest = kind && FACT_TAG.test(kind) && (f.text === kind || f.text.startsWith(`${kind} `)) ? f.text.slice(kind.length).trim() : f.text;
    return rest ? researchValueText(kind, rest) : '';
}

/** The undo's list: each group the task wrote with its count (`/changes`), only the groups with any. */
export function agentTaskUndoRows(c: Pick<AgentTaskChanges, 'groups'>): { group: AgentTaskChangeGroup; n: number }[] {
    return AGENT_TASK_CHANGE_GROUPS.map(group => ({ group, n: agentTaskGroupCount(c, group) })).filter(r => r.n > 0);
}

/**
 * The changes are in the research but not in the tree yet (§6 "pending"): the tree's version is one the task wrote
 * before its last, or older than the task's last commit.
 */
export function agentTaskChangesPending(commits: AgentTaskChanges['commits'], link: Pick<ResearchLink, 'head' | 'syncedAt'> | null | undefined): boolean {
    if (!commits.length || !link) return false;
    const last = commits[commits.length - 1];
    if (link.head && link.head === last.head) return false;
    if (link.head && commits.some(c => c.head === link.head)) return true;
    const at = Date.parse(last.at);
    const synced = Date.parse(link.syncedAt);
    return Number.isFinite(at) && Number.isFinite(synced) && synced < at;
}

/**
 * The words of a refused undo, the research's own when they are for a person; "not running" only without its answer
 * (or a refusal it gave no words for). What holds the write (the seal, the cloud) is in the app's words: the
 * research's `text` is English there, and no edit waits unsent because of an undo. `failed`: what a failure says,
 * "could not record it" only of a write.
 */
export function agentTaskUndoRefusedText(e: Pick<AgentTaskError, 'status' | 'code' | 'text' | 'params'>, failed = strings.live.waitingWrite.writeFailed): string {
    const held = writeHeldOfCode(e.code, '', e.params);
    if (held?.kind === 'seal') return strings.sync.held.aheadSeal;
    if (held?.kind === 'cloud') return strings.sync.held.aheadCloud(held.n ?? 0);
    if (e.status === 423 && !e.text) return strings.live.waitingWrite.locked;
    return writeRefusedText({ code: e.code, status: e.status, reason: e.text }, () => '', e.status >= 500 || e.text ? failed : strings.agentTask.uRunErr);
}

/**
 * Who made a later change of a refused undo (§7): the agent, a send from the tree; a person's change where it was
 * made (`by.via`: in the app, in the terminal), nothing said of the place when the research does not say it.
 */
export function agentTaskBlockedBy(b: AgentTaskBlocked, w: { byApp: string; byTerminal: string; byAgent: string; bySend: string }): string {
    if (b.by.user) return b.by.via === 'app' ? w.byApp : b.by.via === 'terminal' ? w.byTerminal : '';
    if (b.by.send) return w.bySend;
    if (b.by.session || b.by.task) return w.byAgent;
    return '';
}

/**
 * A later change of a refused undo as the research says it (§7), with the research's person identifiers the tree
 * knows put in words (drobnosti 1207): "Edited: Ludmila Drnkalová (*1880) [P0008]" loses the bracket (the line named
 * the person before it), "Edits sent from the Strom app (with P0008 of the task)" says the name; an identifier the
 * tree does not know stays as the research said it.
 */
export function agentTaskBlockedWhat(what: string, nameOf: (refn: string) => string | null): string {
    return what
        .replace(/\s*\[(P\d+)\]/g, (all, id: string) => nameOf(id) ? '' : all)
        .replace(/\b(P\d+)\b/g, (id: string) => nameOf(id) ?? id);
}

/**
 * What a queued task's row shows of its instruction besides its text (spec 173 U4 §4): the rest after the first line,
 * or the whole instruction when the row's text is its first line cut.
 */
export function instructionRest(full: string, shown: string): string {
    const text = full.trim();
    const nl = text.indexOf('\n');
    const first = (nl < 0 ? text : text.slice(0, nl)).trim();
    if (first !== shown.trim()) return text;
    return nl < 0 ? '' : text.slice(nl + 1).trim();
}

/** Tasks for the agent as this app saw them (`ResearchAutoState.agentTasksSeen`). */
export interface AgentTasksSeen {
    /** Seen open or at work in the queue. */
    open: string[];
    /** Told done (its toast shown once). */
    told: string[];
}

/** The ids of the queue's tasks with an instruction. */
export function queueInstructionIds(queue: readonly Pick<LiveQueueItem, 'id' | 'taskKind' | 'instruction'>[]): string[] {
    return queue.filter(q => q.taskKind === 'instruction' || !!q.instruction).map(q => q.id);
}

/**
 * What the queue's new state says of the tasks seen (§3 N3): every task with an instruction in the queue is open,
 * a task seen open and gone from the queue is to be looked up (`gone`).
 */
export function agentTasksQueueSeen(seen: AgentTasksSeen, inQueue: readonly string[]): { seen: AgentTasksSeen; gone: string[]; changed: boolean } {
    const open = [...seen.open];
    let changed = false;
    for (const id of inQueue) {
        if (!open.includes(id)) {
            open.push(id);
            changed = true;
        }
    }
    const gone = open.filter(id => !inQueue.includes(id));
    return { seen: { open: open.slice(-SEEN_MOST), told: seen.told }, gone, changed };
}

/**
 * The tasks gone from the queue as the research's list says them: done ones to be told (once), the others no longer
 * open (dropped, undone, not listed) forgotten; one still open or at work outside the queue's window stays.
 */
export function agentTasksSettle(seen: AgentTasksSeen, gone: readonly string[], tasks: readonly Pick<AgentTask, 'id' | 'state' | 'undone'>[]):
    { seen: AgentTasksSeen; tell: string[] } {
    const tell: string[] = [];
    const drop = new Set<string>();
    for (const id of gone) {
        const t = tasks.find(x => x.id === id);
        if (t && (t.state === 'open' || t.state === 'doing' || t.state === 'parked' || t.state === 'waiting')) continue;
        drop.add(id);
        if (t?.state === 'done' && !t.undone && !seen.told.includes(id)) tell.push(id);
    }
    return {
        seen: { open: seen.open.filter(id => !drop.has(id)), told: [...seen.told, ...tell].slice(-SEEN_MOST) },
        tell,
    };
}

// ==================== STATE OF THIS WINDOW ====================

/** The task's row shown from its toast: lit until `until`. */
let flash: { id: string; until: number } | null = null;
/** The last task and changes read per task (the undo's list, the overview drawn again after an undo). */
const read = new Map<string, { task: AgentTask; changes: AgentTaskChanges }>();
/** Rows of the queue whose whole instruction is shown (this window only). */
const instrOpen = new Set<string>();
/** "Finished tasks for the agent" unfolded (this window only). */
let doneOpen = false;
/** The groups of the open overview shown whole. */
const groupsWhole = new Set<string>();
/** The last time the list was asked for a task gone from the queue, and whether it is being asked. */
let goneAskedAt = 0;
let goneAsking = false;

/** The queue's row of the task shown from its toast is lit now. */
export function agentTaskRowFlash(id: string): boolean {
    return !!flash && flash.id === id && Date.now() < flash.until;
}

/** The whole instruction of a queued task is shown. */
export function queueInstructionOpen(id: string): boolean {
    return instrOpen.has(id);
}

export function toggleQueueInstruction(id: string): void {
    if (instrOpen.has(id)) instrOpen.delete(id);
    else instrOpen.add(id);
}

export function agentTasksDoneOpen(): boolean {
    return doneOpen;
}

export function setAgentTasksDoneOpen(open: boolean): void {
    doneOpen = open;
}

function seenOf(treeId: string): AgentTasksSeen {
    const st = researchAutoState(treeId).agentTasksSeen;
    return { open: st?.open ?? [], told: st?.told ?? [] };
}

const clock = (iso: string | undefined): string => {
    const at = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(at) ? formatLiveClock(at, researchNow(), getCurrentLanguage()) : '';
};

/** The person behind a research id: the tree's (by REFN), else the overview's own name. */
function personName(ref: string, c: AgentTaskChanges | null): string {
    const p = personByRefn(ref);
    if (p) return shownName(p) || ref;
    return c?.groups.persons.find(x => x.id === ref)?.name ?? ref;
}

export const agentTaskChangesMethods = uiModule({
    /**
     * Spec 173 U4 §6: what the task changed – its instruction, the groups as the Diary shows them (a person a link
     * to the tree), the state on top (not in the tree yet, undone), and in the foot "Undo the task's changes…"
     * where it can be undone (the bridge down: greyed; a device: its sentence instead).
     */
    openAgentTaskChanges(id: string): void {
        const s = strings.agentTask;
        const mc = this.materialsContext();
        const base = mc?.base;
        const dialog = materialDialog({ title: s.chTitle, sub: strings.busy.generic, modifier: 'changes', onClose: () => groupsWhole.clear() });
        dialog.box.classList.add('mdlg-changes');
        dialog.box.dataset.task = id;
        const close = button(strings.buttons.close, '', () => dialog.close());
        const acts = h('div', 'mdlg-foot-acts');
        acts.appendChild(close);
        dialog.foot.appendChild(acts);
        const kept = read.get(id);
        if (kept) {
            this.drawAgentTaskChanges(dialog, kept.task, kept.changes);
        } else {
            dialog.box.setAttribute('aria-busy', 'true');
            dialog.body.appendChild(h('p', 'mdlg-note', strings.busy.generic));
        }
        close.focus();
        if (!base) {
            if (!kept) dialog.error(s.uRunErr);
            return;
        }
        void Promise.all([agentTask(base, id), agentTaskChanges(base, id)]).then(([t, c]) => {
            if (!dialog.box.isConnected) return;
            dialog.box.setAttribute('aria-busy', 'false');
            if (!t.ok || !c.ok) {
                if (!kept) {
                    dialog.body.replaceChildren();
                    const err = !t.ok ? t.error : !c.ok ? c.error : null;
                    dialog.error(err ? agentTaskUndoRefusedText(err, strings.busy.failed) : s.uRunErr);
                }
                return;
            }
            read.set(id, { task: t.value, changes: c.value });
            this.drawAgentTaskChanges(dialog, t.value, c.value);
        });
    },

    /** The overview's body and its undo (drawn again after an undo or when it is read anew). */
    drawAgentTaskChanges(dialog: MaterialDialog, task: AgentTask, changes: AgentTaskChanges): void {
        const s = strings.agentTask;
        const n = agentTaskChangeCount(changes);
        const sub = dialog.box.querySelector('.mdlg-sub');
        if (sub) sub.textContent = s.chSub(clock(task.at), n);
        dialog.error(null);
        const body = dialog.body;
        body.replaceChildren();
        // The instruction, two lines, "Whole instruction" when cut.
        const meta = body.appendChild(h('div', 'mdlg-changes-meta'));
        const instr = meta.appendChild(h('p', 'mdlg-task-instr is-cut', task.instruction.text));
        const whole = meta.appendChild(h('button', 'link-button', s.whole));
        whole.type = 'button';
        whole.setAttribute('aria-expanded', 'false');
        whole.onclick = () => {
            const open = instr.classList.toggle('is-cut') === false;
            whole.textContent = open ? s.less : s.whole;
            whole.setAttribute('aria-expanded', String(open));
        };
        requestAnimationFrame(() => {
            if (instr.isConnected && instr.classList.contains('is-cut') && instr.scrollHeight <= instr.clientHeight + 1) whole.remove();
        });
        // What the answer to its question let it take back (`task.takeBack`): allowed, and what was not.
        if (task.takeBack) {
            const refused = task.takeBack.asked.filter(x => !task.takeBack!.allowed.includes(x));
            if (task.takeBack.allowed.length) meta.appendChild(h('p', 'mdlg-note mdlg-task-take-back is-allowed', s.takeBackAllowed(task.takeBack.allowed.join(', '))));
            if (refused.length) meta.appendChild(h('p', 'mdlg-note mdlg-task-take-back is-refused', s.takeBackRefused(refused.join(', '))));
        }
        const link = this.researchSyncLink()?.link ?? null;
        const pending = !task.undone && agentTaskChangesPending(changes.commits, link);
        if (task.undone) {
            const p = body.appendChild(h('p', 'mdlg-text mdlg-changes-undone'));
            p.appendChild(h('b', '', s.undoneTop(clock(task.undone.at))));
        } else if (pending) {
            body.appendChild(h('p', 'mdlg-note mdlg-changes-pending', s.pending));
        }
        const sections = agentTaskChangeSections(changes, ref => personName(ref, changes),
            { living: s.living, child: s.child });
        if (!sections.length) {
            // Only people it touched, nothing of a group: the research's own lines say what changed.
            if (changes.groups.persons.length && changes.text.length) for (const line of changes.text) body.appendChild(h('p', 'mdlg-text', line));
            else body.appendChild(h('p', 'mdlg-note mdlg-changes-none', s.none));
            if (changes.summary) body.appendChild(h('p', 'mdlg-text', changes.summary));
        } else {
            const found = body.appendChild(h('div', 'dv-found'));
            for (const sec of sections) {
                found.appendChild(h('h5', 'dv-sub', `${s.groups[sec.group] ?? sec.group} · ${sec.rows.length}`));
                const ul = found.appendChild(h('ul', 'research-overview__rows'));
                ul.dataset.group = sec.group;
                const all = groupsWhole.has(sec.group) || sec.rows.length <= AGENT_TASK_GROUP_SHOWN;
                for (const row of all ? sec.rows : sec.rows.slice(0, AGENT_TASK_GROUP_SHOWN)) {
                    ul.appendChild(this.agentTaskChangeRowEl(dialog, row, changes, pending));
                }
                if (!all) {
                    const more = found.appendChild(h('button', 'link-button research-overview__group-more', s.more(sec.rows.length - AGENT_TASK_GROUP_SHOWN)));
                    more.type = 'button';
                    more.setAttribute('aria-expanded', 'false');
                    more.onclick = () => {
                        groupsWhole.add(sec.group);
                        this.drawAgentTaskChanges(dialog, task, changes);
                        dialog.body.querySelector<HTMLElement>(`ul[data-group="${sec.group}"] > li:nth-child(${AGENT_TASK_GROUP_SHOWN + 1})`)?.focus();
                    };
                }
            }
        }
        // The foot: undo on the left (where it can be), Close on the right.
        dialog.foot.querySelector('.mdlg-changes-undo')?.remove();
        if (task.state !== 'done' || task.undone) return;
        const gate = this.agentTaskUndoGate();
        if (gate) {
            const undo = button(s.undo, 'is-danger mdlg-changes-undo', () => {
                if (gate === 'on') this.openAgentTaskUndo(task.id);
            });
            if (gate === 'offRun') {
                undo.disabled = true;
                undo.title = s.undoOff;
            }
            dialog.foot.prepend(undo);
        } else if (this.materialsContext()?.env.features?.includes(TASK_UNDO_FEATURE) && !this.agentTaskOnComputer()) {
            dialog.foot.prepend(h('p', 'mdlg-note mdlg-changes-undo', s.undoPhone));
        }
    },

    /** One row of the overview: a person as a link to the tree (a person not in the tree yet greyed), words, tags. */
    agentTaskChangeRowEl(dialog: MaterialDialog, row: AgentTaskChangeRow, changes: AgentTaskChanges, pending: boolean): HTMLLIElement {
        const s = strings.agentTask;
        const li = h('li', 'research-overview__row dv-find');
        li.tabIndex = -1;
        const text = li.appendChild(h('span', 'research-overview__row-text'));
        const who = text.appendChild(h('span', 'dv-who'));
        if (row.who) {
            const person = personByRefn(row.who);
            const name = personName(row.who, changes);
            if (person) {
                const b = h('button', 'live-person-link', name);
                b.type = 'button';
                b.dataset.person = person.id;
                b.onclick = () => {
                    dialog.close();
                    this.overviewShowPerson(person.id as PersonId, overviewMode());
                };
                who.appendChild(b);
            } else if (pending) {
                // In the research, not in the tree yet: a link greyed until the tree takes the changes.
                const b = h('button', 'live-person-link is-pending', name);
                b.type = 'button';
                b.setAttribute('aria-disabled', 'true');
                who.appendChild(b);
            } else {
                who.appendChild(h('span', 'live-person-unknown', name));
            }
            if (row.span) who.append(' ', h('span', 'dv-status', row.span));
            if (row.text) who.append(' ', h('span', 'dv-status', row.text));
        } else if (row.text) {
            who.textContent = row.text;
        }
        for (const tag of row.tags ?? []) who.appendChild(h('span', 'dv-tag', tag));
        if (row.facts?.length) {
            const ul = text.appendChild(h('ul', 'dv-facts'));
            for (const f of row.facts) {
                const item = ul.appendChild(h('li'));
                if (f.kind) item.append(h('span', 'dv-fact-kind', f.kind), ' ');
                if (f.text) item.appendChild(h('span', '', f.text));
                if (f.lead) item.appendChild(h('span', 'dv-tag', s.lead));
            }
        }
        return li;
    },

    /** The task's changes can be undone here: the computer with the research, or a device whose gateway takes it (spec 157 K3.8). */
    agentTaskOnComputer(): boolean {
        const mc = this.materialsContext();
        return !!mc?.env.onComputer && researchDeviceAllows('agent-task-undo');
    },

    /**
     * Spec 173 U4 §7: undoing the task's changes. The preview first (nothing written); its dialog says what goes,
     * or which later changes stand in the way (never undone halfway), or the research's reason. Closed, the overview
     * of changes comes back (undone: with its sentence on top).
     */
    openAgentTaskUndo(id: string, preview?: AgentTaskUndoPreview): void {
        const s = strings.agentTask;
        const mc = this.materialsContext();
        const base = mc?.base;
        const kept = read.get(id);
        if (!preview) {
            if (!base || this.agentTaskUndoGate() !== 'on') {
                showToast(s.uRunErr, 6000, { kind: 'error' });
                return;
            }
            const btn = document.querySelector<HTMLButtonElement>('.mdlg--changes .mdlg-changes-undo');
            btn?.setAttribute('aria-busy', 'true');
            if (btn) btn.disabled = true;
            void agentTaskUndoPreview(base, id).then(r => {
                if (btn?.isConnected) {
                    btn.removeAttribute('aria-busy');
                    btn.disabled = false;
                }
                if (r.ok) this.openAgentTaskUndo(id, r.value);
                else this.openAgentTaskUndo(id, { task: id, can: false, reason: agentTaskUndoRefusedText(r.error, strings.busy.failed),
                    counts: { back: 0, out: 0, tasks: 0 }, blocked: [] });
            });
            return;
        }
        let done = false;
        const dialog = materialDialog({
            title: s.uTitle, modifier: 'remove',
            // Closed without undoing (or undone): the overview of changes again, as it was under this dialog.
            onClose: () => queueMicrotask(() => { if (kept || done) this.openAgentTaskChanges(id); }),
        });
        dialog.box.classList.add('mdlg-task-undo');
        dialog.box.dataset.task = id;
        const go = button(s.uGo, 'is-danger', () => void run());
        const cancel = button(strings.buttons.cancel, '', () => dialog.close());
        dialog.foot.append(cancel, go);
        const draw = (p: AgentTaskUndoPreview): void => {
            dialog.body.replaceChildren();
            dialog.error(null);
            if (kept) dialog.body.appendChild(h('p', 'mdlg-task-instr is-cut', kept.task.instruction.text));
            if (p.blocked.length) {
                const warn = dialog.body.appendChild(h('div', 'mdlg-warn'));
                warn.appendChild(h('p', 'mdlg-warn-title', s.uDepTitle));
                for (const b of p.blocked.slice(0, AGENT_TASK_BLOCKED_SHOWN)) {
                    const row = warn.appendChild(h('div', 'mdlg-warn-row'));
                    row.dataset.id = b.id;
                    const who = [agentTaskBlockedBy(b, s), clock(b.at)].filter(Boolean).join(' · ');
                    const what = agentTaskBlockedWhat(b.what, refn => { const p = personByRefn(refn); return p ? shownName(p) : null; });
                    row.append(h('span', 'mdlg-warn-ref', what), h('span', 'mdlg-warn-keep', who));
                }
                if (p.blocked.length > AGENT_TASK_BLOCKED_SHOWN) {
                    warn.appendChild(h('p', 'mdlg-warn-text mdlg-warn-keep', s.uDepMore(p.blocked.length - AGENT_TASK_BLOCKED_SHOWN)));
                }
                dialog.body.appendChild(h('p', 'mdlg-note', s.uDepNote));
                go.disabled = true;
                return;
            }
            if (!p.can) {
                dialog.error(houseRefusalReason({ reason: p.reason }) || s.uRunErr);
                go.disabled = true;
                return;
            }
            dialog.body.appendChild(h('p', 'mdlg-text', s.uLead));
            const rows = kept ? agentTaskUndoRows(kept.changes) : [];
            if (rows.length) {
                const ul = dialog.body.appendChild(h('ul', 'mdlg-undo-list'));
                for (const r of rows) {
                    const li = ul.appendChild(h('li'));
                    li.dataset.group = r.group;
                    li.append(h('span', '', s.groups[r.group] ?? r.group), h('span', 'n', String(r.n)));
                }
            }
            dialog.body.appendChild(h('p', 'mdlg-note', s.uBackup));
            go.disabled = false;
        };
        const run = async (): Promise<void> => {
            const now = this.materialsContext();
            if (!now?.base || this.agentTaskUndoGate() !== 'on') {
                dialog.error(s.uRunErr);
                return;
            }
            dialog.busy(true, s.undoing);
            const r = await undoAgentTask(now.base, id);
            if (!dialog.box.isConnected) return;
            dialog.busy(false);
            if (!r.ok) {
                // Something changed between the preview and the confirmation: drawn anew from the refusal.
                const blocked = agentTaskBlockedOf(r.error);
                if (blocked.length) draw({ task: id, can: false, counts: { back: 0, out: 0, tasks: 0 }, blocked });
                else {
                    dialog.error(agentTaskUndoRefusedText(r.error));
                    if (r.error.code.startsWith('task.undo.')) go.disabled = true;
                }
                return;
            }
            done = true;
            const at = new Date(researchNow()).toISOString();
            if (kept) read.set(id, { task: { ...kept.task, undone: { at, givenIn: 'app' } }, changes: kept.changes });
            this.agentTasksStale();
            dialog.close();
            showToast(s.toastUndone, 6000);
            this.renderResearchOverview();
        };
        draw(preview);
        (go.disabled ? cancel : cancel).focus();
    },

    /**
     * Spec 173 U4 §3: the task's row in the overview's Queue – every narrowing cleared (line, branch, kind, search),
     * the Queue unfolded, the row in view, focused and lit for a while. The overview in this window: a photo and the
     * window of Materials give way first, else it opens under them and nothing seems to happen (1216; a photo's
     * "In the queue ›" of its search). The overview in its own window comes to the front and leaves them as they are.
     */
    showQueueTask(id: string): void {
        flash = { id, until: Date.now() + ROW_FLASH_MS + ROW_WAIT_MS };
        if (!overviewInWindow()) {
            if (document.getElementById('attachment-overlay')?.classList.contains('active')) closeImageViewer();
            if (document.getElementById('materials-modal')) this.closeMaterials();
        }
        const s = researchSession();
        if (s) {
            setQueueBranchFilter(s, null);
            clearQueueFilter(s, true);
        }
        setQueueDirectionFilter('all');
        clearQueueSearch(false);
        this.showOverviewQueue();
        const started = Date.now();
        const find = (): void => {
            const row = document.querySelector<HTMLElement>(`#research-overview li.live-queue-row[data-task="${CSS.escape(id)}"]`);
            if (row) {
                flash = { id, until: Date.now() + ROW_FLASH_MS };
                row.classList.add('research-queue__row--flash');
                if (!row.hasAttribute('tabindex')) row.tabIndex = -1;
                row.scrollIntoView({ block: 'nearest' });
                row.focus({ preventScroll: true });
                // A redraw meanwhile (the next status) puts a new row in its place: the focus follows it while nothing else took it.
                const keep = setInterval(() => {
                    const at = document.activeElement;
                    if (at && at !== document.body) return;
                    const now = document.querySelector<HTMLElement>(`#research-overview li.live-queue-row[data-task="${CSS.escape(id)}"]`);
                    if (!now) return;
                    if (!now.hasAttribute('tabindex')) now.tabIndex = -1;
                    now.focus({ preventScroll: true });
                }, 100);
                setTimeout(() => {
                    clearInterval(keep);
                    document.querySelectorAll(`li.live-queue-row[data-task="${CSS.escape(id)}"].research-queue__row--flash`)
                        .forEach(e => e.classList.remove('research-queue__row--flash'));
                }, ROW_FLASH_MS);
                return;
            }
            if (Date.now() - started < ROW_WAIT_MS) setTimeout(find, 100);
        };
        find();
    },

    /**
     * After each status of the followed research (§3 N3): a task with an instruction seen in the queue and gone
     * from it is looked up in the research's list; done, its toast says so once (with "Show changes").
     */
    noteAgentTasksQueue(s: LiveSession): void {
        if (!s.features?.includes(TASK_INSTRUCTION_FEATURE) || !this.agentTaskReadOn()) return;
        const treeId = s.treeId;
        const before = seenOf(treeId);
        const step = agentTasksQueueSeen(before, queueInstructionIds(s.queue));
        if (step.changed) patchResearchAutoState(treeId, { agentTasksSeen: step.seen });
        if (!step.gone.length || goneAsking) return;
        const force = Date.now() - goneAskedAt > GONE_ASK_MS;
        if (force) goneAskedAt = Date.now();
        goneAsking = true;
        void this.agentTasksKnown(force).then(tasks => {
            goneAsking = false;
            if (!tasks) return;
            const now = seenOf(treeId);
            const settled = agentTasksSettle(now, step.gone, tasks);
            if (settled.seen.open.length !== now.open.length || settled.tell.length) patchResearchAutoState(treeId, { agentTasksSeen: settled.seen });
            for (const id of settled.tell) void this.tellAgentTaskDone(id);
        }, () => { goneAsking = false; });
    },

    /** "Task for the agent done: 4 people, 5 relationships, 3 details." with "Show changes". */
    async tellAgentTaskDone(id: string): Promise<void> {
        const s = strings.agentTask;
        const base = this.materialsContext()?.base;
        const c = base ? await agentTaskChanges(base, id) : null;
        const sum = c?.ok ? s.sum(agentTaskAddedPersons(c.value).length, c.value.groups.families.length, c.value.groups.facts.length) : '';
        showToast(s.doneToast(sum), 10_000, { action: { label: s.showChanges, run: () => this.openAgentTaskChanges(id) } });
    },
});
