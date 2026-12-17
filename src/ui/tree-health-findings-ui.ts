/**
 * The tree check's AI part (spec 091 §3, §6, U4; research 1.38.0): the run in the research
 * (`POST /health`, its progress from `/status.health`, Stop), its findings in the report
 * (filter, groups by type, a finding's evidence) and the decisions on them (`POST /audit`,
 * one or a group, undo). Nothing in the tree changes here: an accepted finding is a task in
 * the research's queue (K2.3); the findings stay in the research, in its language (Q8).
 */

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { strings, getCurrentLanguage } from '../strings.js';
import type { Person, PersonId, TreeId } from '../types.js';
import { formatDateTime } from '../format.js';
import { shownNameOrEmpty } from '../person-name.js';
import { healthAiPatch, healthDay, hasUnreadAi, patchHealthReport, type HealthReport } from '../tree-health.js';
import { researchRunsHealthAi } from '../research-health.js';
import { researchDeviceAllows, researchDeviceState, researchLinkMark, researchPersonRef } from '../research-link.js';
import {
    AUDIT_MAX, FINDING_FILTERS, fetchHealthRun, fetchHealthRuns, filterFindings, findingsByType, healthRunScopeOf,
    aiOrderPlacesSteps, newestAiRun, orderedSteps, decideAudit, healthRefusalText, askHealthRun, healthAskBusy, healthStartMark, postHealthStop, readAcceptQueue, researchAcceptsNext, researchDecidesAudit, writeAcceptQueue, runInProgress, saidText,
    healthWaitMinutes, startedRunOf, type HealthRunScope,
    type AuditDo, type AuditType, type FindingFilter, type HealthFinding, type HealthRunInfo, type HealthStatus,
} from '../research-health-ai.js';
import { researchActionLabel, researchBridgeActionLabel } from './research-open-mark.js';
import { barHtml } from './prog-bar.js';
import { liveSession } from './research-ui.js';
import { uiModule } from './module.js';
import { HEALTH_OVERLAY_ID, openHealthRun, healthBridgeOf, type HealthBridge, type HealthRun } from './tree-health-ui.js';

/** The AI part of the open report. */
interface AiView {
    /** The app's report it belongs to. */
    reportId: string;
    runId: string | null;
    run: HealthRunInfo | null;
    findings: HealthFinding[];
    filter: FindingFilter;
    /** Asked from the research, not answered yet. */
    loading: boolean;
    loaded: boolean;
    /** The research not reached for the list. */
    unreachable: boolean;
    /** `POST /health` on its way (or its answer late, a run of the scope looked for: "AI check being set up…"). */
    asking: boolean;
    /**
     * Spec 184 §9: started Now (a run of the research's terminal takes it up at once): its line says the terminal.
     * False after the research said it waits (`now.can` false).
     */
    now: boolean;
    /** The 8 s drobnost: asked at (ms) and with these letters, the answer not come; the run of the scope found later is the one. */
    late: { since: number; types: string[] } | null;
    /** The research's sentence why it did not take the check (or did not stop it). */
    error: string | null;
    /**
     * The ask the research turned down as busy each time (503 research.busy, Milan 16. 12.): nothing set up,
     * its sentence and Try again with the same checks (without the choice opened again).
     */
    busyAsk: { types: AuditType[]; changed: boolean; now: boolean } | null;
    /** The research's sentence why a decision did not reach it. */
    note: string | null;
    /** Findings whose decision is on its way. */
    busy: Set<string>;
    /** Findings with their evidence open. */
    proof: Set<string>;
    /** The `health.rev` the view was read at. */
    rev: string | null;
}

let ai: AiView | null = null;
let loadSeq = 0;

const lang = (): string => getCurrentLanguage();
const esc = (s: string): string => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** The running research of a tree (followed, or an editable tree's own bridge), or null. */
function liveOf(treeId: string): HealthBridge | null {
    return healthBridgeOf(treeId);
}

/** A refusal of the research in the app's language (by its code, never the research's English sentence). */
const refusalSentence = healthRefusalText;

/** "about 1 h 20 min" of minutes. */
function leftText(min: number): string {
    const h = strings.health;
    const m = Math.max(1, Math.round(min));
    return m >= 60 ? h.hours(Math.floor(m / 60), m % 60) : h.mins(m);
}

function freshView(reportId: string, runId: string | null): AiView {
    return {
        reportId, runId, run: null, findings: [], filter: 'new', loading: false, loaded: false, unreachable: false,
        asking: false, now: false, late: null, error: null, busyAsk: null, note: null, busy: new Set(), proof: new Set(), rev: null,
    };
}

/** The view of the open report (a new one when the report changed). */
function viewOf(r: HealthRun): AiView {
    if (!ai || ai.reportId !== r.report.id) ai = freshView(r.report.id, r.report.aiRun ?? null);
    return ai;
}

/** The app's person of a research record (P…), or null. */
function personOfRecord(r: HealthRun, rec: string): Person | null {
    if (!/^P\d+$/.test(rec)) return null;
    for (const p of Object.values(r.data.persons)) {
        if (!p.isPlaceholder && researchPersonRef(p.refn) === rec) return p;
    }
    return null;
}

/**
 * Whether the findings of this report can be decided here (§8, §9). An older report's findings too (spec 184
 * D5): they belong to its AI run, not to the report.
 */
/** An accept here asks its tasks next in the research's queue: the research knows how and that was the last choice. */
function acceptsNext(r: HealthRun): boolean {
    return researchAcceptsNext(liveOf(r.treeId)?.features) && readAcceptQueue() === 'next';
}

function decideGate(r: HealthRun): 'ok' | 'device' | 'readOnly' | 'off' {
    const live = liveOf(r.treeId);
    if (!live || r.researchPart !== 'ok' || !researchDecidesAudit(live.features)) return 'off';
    if (researchDeviceState() && !researchDeviceAllows('audit-decide')) return 'device';
    if (r.readOnly) return 'readOnly';
    return 'ok';
}

export const treeHealthFindingsMethods = uiModule({
    /** The section's summary in its head: the open findings, the run's state, or "Nothing." */
    healthAiSum(r: HealthRun): string {
        const h = strings.health;
        const v = ai && ai.reportId === r.report.id ? ai : null;
        if (v?.run && runInProgress(v.run)) {
            return v.run.state === 'queued' ? h.rowQueued : h.rowRunning(v.run.done ?? 0, v.run.total ?? v.run.ai.length);
        }
        const open = v?.findings.filter(f => f.state === 'new').length ?? 0;
        return open > 0 ? String(open) : v?.findings.length ? String(v.findings.length) : h.nothing;
    },

    /** "AI findings" (§6): the research's run and its findings, or why there are none. */
    healthAiSectionHtml(r: HealthRun): string {
        const h = strings.health;
        const muted = (t: string): string => `<p class="tov-muted">${esc(t)}</p>`;
        if (!r.research) return muted(`${h.nothing} ${h.findingsNoResearch}`);
        const live = liveOf(r.treeId);
        const aiOk = r.researchPart === 'ok' && !!live && researchRunsHealthAi(live.features);
        if (r.report.scope.kind === 'import') {
            const btn = aiOk && !r.older && !r.readOnly
                ? ` <button type="button" class="tov-link" data-kai="import">${esc(h.importAi)} ›</button>` : '';
            return `<p class="tov-muted">${esc(h.nothing)} ${esc(h.importAiNote)}${btn}</p>`;
        }
        // An AI check asked in the choice that could not be asked (1215): said, with the way to ask again.
        const checkWith = !r.older && !r.readOnly && !r.browse && decideGate(r) !== 'device'
            ? ` <button type="button" class="tov-link" data-kai="check">${esc(h.aiCheckWith)}</button>` : '';
        if (!aiOk) {
            if (r.aiMissed) return `<p class="tov-muted">${esc(h.aiNotStarted)}${checkWith}</p>`;
            if (r.researchPart === 'old' || (live && !researchRunsHealthAi(live.features))) return muted(`${h.nothing} ${h.findingsOldResearch}`);
            // Off (spec 172 §7): the mark by the report's title says it; findings already read stay greyed, without
            // their actions and without a sentence; none read: a report without an AI check says so (A5.1.7, Milan
            // 15. 12.), a run of the report: a dash.
            const v = ai && ai.reportId === r.report.id ? ai : null;
            if (v?.findings.length) return `<div class="kst-ai-off">${this.healthAiFindingsHtml(r, v)}</div>`;
            return muted(r.report.aiRun ? '–' : h.aiNotRun);
        }
        const v = viewOf(r);
        if (!v.loaded && !v.loading && !v.asking) void this.healthAiLoad(r);
        // Spec 184 §8: at once after the click (and while a late answer's run is looked for), never "needs the research".
        if (v.asking) return `<div class="kst-run" data-run="asking">${barHtml(null)}<p class="kst-run-t">${esc(h.aiCreating)}</p></div>`;
        const err = v.error
            ? `<p class="kst-run-err" role="alert">${esc(v.error)}</p>` : '';
        if (!v.run && v.busyAsk) {
            // Busy with other work each time it was asked: nothing set up; Try again asks the same checks once more.
            const again = !r.older && !r.readOnly && decideGate(r) !== 'device' ? this.healthAiBusyRetryHtml(v.busyAsk.now) : '';
            return `<div class="kst-run" data-run="busy"><div class="kst-run-line"><p class="kst-run-t" role="alert">${esc(h.aiAskBusy)}</p>${again}</div></div>`;
        }
        if (!v.run) {
            if (v.loading || !v.loaded) return `${err}<div class="kst-run" data-run="loading">${barHtml(null)}</div>`;
            if (v.unreachable) return `${err}${muted(h.fUnreachable)}`;
            const again = !r.older && !r.readOnly && decideGate(r) !== 'device'
                ? ` <button type="button" class="tov-link" data-kai="check">${esc(h.aiCheckWith)}</button>` : '';
            return `${err}<p class="tov-muted">${esc(h.aiNotRun)}${again}</p>`;
        }
        return `${err}${this.healthAiRunHtml(r, v.run)}${this.healthAiFindingsHtml(r, v)}`;
    },

    /** Try again after a busy research: the mark of the start it repeats (Now: the research's terminal). */
    healthAiBusyRetryHtml(now: boolean): string {
        const h = strings.health;
        const m = healthStartMark(now ? 'now' : 'after');
        const label = m.via === 'link' ? researchActionLabel(h.runRetry, m.mark) : researchBridgeActionLabel(h.runRetry, 'health-run');
        return `<button type="button" class="stv-btn" data-kai="busy-retry">${label}</button>`;
    },

    /** The run's line (§3): queued, running with its share, done, stopped, not finished. */
    healthAiRunHtml(r: HealthRun, run: HealthRunInfo): string {
        const h = strings.health;
        const live = liveOf(r.treeId);
        const status = live?.health?.last?.id === run.id ? live.health : undefined;
        const canStop = !r.older && !r.readOnly && (!researchDeviceState() || researchDeviceAllows('health-stop'));
        const stop = canStop
            ? `<button type="button" class="stv-btn kst-run-stop" data-kai="stop">${researchBridgeActionLabel(h.runStop, 'health-stop')}</button>` : '';
        const day = (): string => formatDateTime(Date.parse(run.at), getCurrentLanguage());
        const n = run.findings ?? (ai?.findings.length ?? 0);
        switch (run.state) {
            case 'queued': {
                // Spec 184 §8: when it starts (after the current task, about when) under the queue's line.
                const now = !!ai?.now && ai.runId === run.id;
                const total = Math.max(run.total ?? run.ai.length, 1);
                const t = now ? h.runInTerminal(0, total) : h.runQueued(status?.before ?? null);
                const meta = now ? '' : h.runStartsAfter(live ? healthWaitMinutes(live.working, live.work, Date.now()) : null);
                return `<div class="kst-run" data-run="queued">${barHtml(null)}<div class="kst-run-line"><div class="kst-run-text">
                    <p class="kst-run-t">${esc(t)}</p>${meta ? `<p class="kst-run-meta">${esc(meta)}</p>` : ''}</div>${stop}</div></div>`;
            }
            case 'running': {
                const done = run.done ?? 0;
                const total = Math.max(run.total ?? run.ai.length, 1);
                const left = status?.left !== undefined ? h.runLeft(leftText(status.left)) : '';
                const meta = [left, h.runSoFar(n)].filter(Boolean).join(' · ');
                const t = ai?.now && ai.runId === run.id ? h.runInTerminal(done, total) : h.runRunning(done, total);
                return `<div class="kst-run" data-run="running">${barHtml(done / total, {
                    attrs: `role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}" aria-label="${esc(t)}"`,
                })}<div class="kst-run-line"><div class="kst-run-text"><p class="kst-run-t">${esc(t)}</p>
                    <p class="kst-run-meta">${esc(meta)}</p></div>${stop}</div></div>`;
            }
            case 'stopped': {
                const again = !r.older && !r.readOnly && decideGate(r) !== 'device'
                    ? `<button type="button" class="tov-link" data-kai="check">${esc(h.aiCheckWith)}</button>` : '';
                return `<div class="kst-run" data-run="stopped"><div class="kst-run-line"><p class="kst-run-t">${esc(h.runStopped(day(), n))}</p>${again}</div></div>`;
            }
            case 'failed': {
                const retry = !r.older && !r.readOnly && decideGate(r) !== 'device'
                    ? `<button type="button" class="stv-btn" data-kai="retry">${researchBridgeActionLabel(h.runRetry, 'health-run')}</button>` : '';
                const why = run.reason ? h.runFailed(run.reason) : h.runFailedNoReason;
                return `<div class="kst-run" data-run="failed"><div class="kst-run-line"><p class="kst-run-t">${esc(why)}</p>${retry}</div></div>`;
            }
            default:
                return `<div class="kst-run" data-run="done"><p class="kst-run-t">${esc(h.runDone(day(), n))}</p></div>`;
        }
    },

    /** The findings (§6): the filter, the groups in the catalogue's order, a finding a row. */
    healthAiFindingsHtml(r: HealthRun, v: AiView): string {
        const h = strings.health;
        if (!v.findings.length) return '';
        const gate = decideGate(r);
        const canDecide = gate === 'ok';
        const count = (f: FindingFilter): number => filterFindings(v.findings, f).length;
        const chips = FINDING_FILTERS.map(f => `<button type="button" class="sel-opt" data-sel-form="chip" data-kai="filter" data-filter="${f}"
            aria-pressed="${v.filter === f}">${esc(h.fFilter[f])} <span class="kst-cnt">${count(f)}</span></button>`).join('');
        const filter = `<div class="kst-filter kst-ai-filter" role="group" aria-label="${esc(h.fFilterLabel)}">${chips}</div>`;
        // Where an accepted finding's task goes (1217): next or in the queue, one choice for Accept and Accept all.
        const queue = canDecide && researchAcceptsNext(liveOf(r.treeId)?.features) && v.findings.some(f => f.state === 'new')
            ? this.healthAiQueueChoiceHtml() : '';
        const shown = filterFindings(v.findings, v.filter);
        // A device through the gateway (spec 184 §11): one sentence in place of the findings' actions.
        const gateNote = gate === 'device' ? h.deviceDecide : gate === 'readOnly' ? h.readOnly : '';
        const groups = findingsByType(shown).map(g => {
            const [name] = h.aiTypes[g.type] ?? [g.type];
            const open = g.findings.filter(f => f.state === 'new' && !v.busy.has(f.id));
            const bulk = canDecide && open.length > 1
                ? `<span class="kst-grp-acts"><button type="button" class="tov-link" data-kai="bulk" data-do="accept" data-type="${g.type}">${esc(h.fAcceptAll(open.length))}</button>
                    <button type="button" class="tov-link" data-kai="bulk" data-do="dismiss" data-type="${g.type}">${esc(h.fDismissAll)}</button></span>
                    <button type="button" class="kst-more-btn kst-grp-more" data-kai="grp-more" data-type="${g.type}" aria-label="${esc(h.fGroupMore)}" aria-haspopup="menu">…</button>` : '';
            return `<div class="kst-grp" data-type="${g.type}">
                <div class="kst-grp-h"><span class="kst-grp-t"><span class="kst-grp-code">${g.type}</span> ${esc(name)}</span>
                    <span class="kst-cnt">${g.findings.length}</span>${bulk}</div>
                ${g.findings.map(f => this.healthAiFindingHtml(r, v, f, canDecide)).join('')}</div>`;
        }).join('');
        const list = groups || `<p class="tov-muted">${esc(h.fNoneInFilter)}</p>`;
        const note = v.note ? `<p class="kst-run-err" role="alert">${esc(v.note)}</p>` : '';
        const limit = v.findings.length >= AUDIT_MAX ? `<p class="kst-muted kst-ai-limit">${esc(h.fLimit)}</p>` : '';
        return `${filter}${queue}${gateNote ? `<p class="${gate === 'device' ? 'kst-faint' : 'kst-muted'} kst-ai-gate">${esc(gateNote)}</p>` : ''}${note}<div class="kst-afs">${list}</div>${limit}`;
    },

    /** The choice of where an accepted finding's task goes (1217): Next (the default) or In the queue. */
    healthAiQueueChoiceHtml(): string {
        const h = strings.health;
        const now = readAcceptQueue();
        const opt = (q: 'next' | 'queue'): string => `<button type="button" class="sel-opt" data-sel-form="chip" data-kai="queue" data-queue="${q}"
            aria-pressed="${now === q}">${esc(q === 'next' ? h.fQueueNext : h.fQueueEnd)}</button>`;
        return `<div class="kst-ai-queue"><span class="kst-faint" id="kst-ai-queue-l">${esc(h.fQueueLabel)}</span>
            <div class="kst-filter" role="group" aria-labelledby="kst-ai-queue-l">${opt('next')}${opt('queue')}</div></div>`;
    },

    /** One finding: severity, whom and what, the suggestion, its evidence, its decision. */
    healthAiFindingHtml(r: HealthRun, v: AiView, f: HealthFinding, canDecide: boolean): string {
        const h = strings.health;
        const l = lang();
        const who = f.records.slice(0, 3).map(rec => {
            const p = personOfRecord(r, rec);
            const name = p ? shownNameOrEmpty(p) : '';
            return name
                ? `<button type="button" class="tov-link kst-name" data-kst="person" data-id="${esc(p!.id)}">${esc(name)}</button>`
                : `<span class="kst-id">${esc(rec)}</span>`;
        }).join(', ');
        const what = saidText(f.what, l);
        const fix = saidText(f.fix, l);
        const est = f.estimate ? h.aiMinutes(f.estimate.minutes[0], f.estimate.minutes[1]) : '';
        const proofOpen = v.proof.has(f.id);
        const proof = f.proof.length
            ? `<button type="button" class="tov-link kst-proof-btn" data-kai="proof" data-id="${f.id}" aria-expanded="${proofOpen}">${esc(h.fProof)} ${proofOpen ? '▾' : '▸'}</button>` : '';
        const proofBody = f.proof.length
            ? `<div class="kst-proof"${proofOpen ? '' : ' hidden'}>${f.proof.map(p => `<div class="kst-proof-row"><span class="kst-id">${esc(p.id)}</span>${p.quote ? ` <q>${esc(p.quote)}</q>` : ''}</div>`).join('')}</div>` : '';
        const meta = [est ? `<span>${esc(est)}</span>` : '', f.suggestOnly ? `<span class="tov-chip">${esc(h.fSuggestOnly)}</span>` : '', proof].filter(Boolean).join('');
        const busy = v.busy.has(f.id);
        let acts = '';
        if (f.state === 'new') {
            // What Accept makes elsewhere (spec 184 §7): a task in the research's queue, said under the buttons.
            acts = canDecide ? `<div class="kst-fd-acts"><div class="kst-fd-btns">
                <button type="button" class="tov-btn" data-kai="decide" data-do="accept" data-id="${f.id}"${busy ? ' disabled aria-busy="true"' : ''}>${esc(h.fAccept)}</button>
                <button type="button" class="stv-btn" data-kai="decide" data-do="dismiss" data-id="${f.id}"${busy ? ' disabled' : ''}>${esc(h.fDismiss)}</button>
                <button type="button" class="kst-more-btn" data-kai="more" data-id="${f.id}" aria-label="${esc(h.fMore)}" aria-haspopup="menu">…</button></div>
                <span class="kst-faint kst-effect">${esc(acceptsNext(r) ? h.effectTaskNext : h.effectTask)}</span></div>` : '';
        } else {
            const undo = canDecide && !(f.state === 'accepted' && f.taskStarted)
                ? `<button type="button" class="tov-link" data-kai="decide" data-do="undo" data-id="${f.id}"${busy ? ' disabled' : ''}>${esc(h.fUndo)}</button>` : '';
            const chip = f.state === 'accepted'
                ? (f.task && canDecide
                    // One chip as "Dismissed" (§6, the design): its task part is the link into the queue.
                    ? `<span class="tov-chip">${esc(h.fAcceptedNoTask)} · <button type="button" class="tov-link kst-fd-task" data-kai="task" data-id="${f.id}">${esc(h.fAcceptedTask(f.task))}</button></span>`
                    : `<span class="tov-chip">${esc(f.task ? h.fAccepted(f.task).replace(/\s*›$/, '') : h.fAcceptedNoTask)}</span>`)
                : `<span class="tov-chip">${esc(h.fDismissed)}</span>`;
            const line = f.state === 'accepted' ? h.fFixLater : h.fDismissedNote;
            const more = canDecide ? `<button type="button" class="kst-more-btn" data-kai="more" data-id="${f.id}" aria-label="${esc(h.fMore)}" aria-haspopup="menu">…</button>` : '';
            acts = `<div class="kst-fd-state">${chip}${undo || more ? `<span class="kst-fd-state-acts">${undo}${more}</span>` : ''}${line ? `<span class="kst-faint">${esc(line)}</span>` : ''}</div>`;
        }
        return `<div class="kst-fd kst-fd--${f.severity}${f.state === 'new' ? '' : ' is-done'}" data-finding="${f.id}" data-state="${f.state}">
            <span class="tov-dot" aria-hidden="true"></span>
            <div class="kst-fd-text">
                <p class="kst-fd-what">${who ? `${who} · ` : ''}${esc(what)}</p>
                ${fix ? `<p class="kst-fd-fix"><span class="kst-faint">${esc(h.fSuggest)}</span> ${esc(fix)}</p>` : ''}
                ${meta ? `<div class="kst-fd-meta">${meta}</div>` : ''}${proofBody}
            </div>${acts}</div>`;
    },

    /** Redraw the AI section (its body and the head's summary) and the steps when the run reordered them. */
    healthAiRedraw(steps = false): void {
        const r = openHealthRun();
        const overlay = document.getElementById(HEALTH_OVERLAY_ID);
        if (!r || !overlay) return;
        const sec = overlay.querySelector<HTMLElement>('[data-kst-sec="findings"]');
        const body = sec?.querySelector<HTMLElement>('.tov-sec-body');
        if (body) body.innerHTML = this.healthAiSectionHtml(r);
        const sum = sec?.querySelector<HTMLElement>('.tov-sum');
        if (sum) sum.textContent = this.healthAiSum(r);
        const topicN = overlay.querySelector<HTMLElement>('[data-kst-topic="findings"] .stv-topic-n');
        if (topicN) topicN.textContent = ai?.findings.length ? String(ai.findings.filter(f => f.state === 'new').length) : '–';
        // The subtitle says the run the report follows (a run found for it later included).
        const sub = overlay.querySelector<HTMLElement>('.kst-sub');
        if (sub) sub.innerHTML = this.healthSubHtml(r);
        if (steps) {
            const sb = overlay.querySelector<HTMLElement>('[data-kst-sec="steps"] .tov-sec-body');
            if (sb) sb.innerHTML = this.healthStepsHtml(r);
            const lead = overlay.querySelector<HTMLElement>('[data-kst-sec="summary"] .tov-sec-body');
            if (lead) lead.innerHTML = this.healthSummaryHtml(r);
        }
    },

    /** The run of the report as the research has it: by the report's own run, else the newest AI run of the scope. */
    async healthAiLoad(r: HealthRun): Promise<void> {
        const live = liveOf(r.treeId);
        const v = viewOf(r);
        if (!live) return;
        const seq = ++loadSeq;
        v.loading = true;
        const rev = live.health?.rev ?? null;
        let id = v.runId;
        if (!id) {
            const runs = await fetchHealthRuns(live.base);
            if (runs) for (const run of runs) this.healthAiRecord(r.treeId, run);
            if (seq !== loadSeq || ai !== v) return;
            if (!runs) {
                v.loading = false; v.loaded = true; v.unreachable = true;
                this.healthAiRedraw();
                return;
            }
            // The newest report of the tree shows the newest AI run of its scope; an older one only its own.
            const personRef = r.report.scope.kind === 'person' ? researchPersonRef(r.data.persons[r.report.scope.id as PersonId]?.refn) : null;
            const scope = healthRunScopeOf(r.report.scope, personRef);
            // A late answer (the 8 s drobnost): the check of the scope made since the ask is this report's run.
            const late = v.late && scope ? startedRunOf(runs, scope, v.late.since) : null;
            if (late && v.late) {
                this.healthAiSetReportRun(r, [...v.late.types], late.id);
                v.late = null;
                v.error = null;
            }
            id = late?.id ?? (!r.older && scope ? newestAiRun(runs, scope)?.id ?? null : null);
        }
        const got = id ? await fetchHealthRun(live.base, id) : null;
        if (got) this.healthAiRecord(r.treeId, got.run);
        if (seq !== loadSeq || ai !== v) return;
        v.loading = false;
        v.loaded = true;
        v.unreachable = !!id && !got;
        v.rev = rev;
        const reordered = !!got?.run.order?.length !== !!v.run?.order?.length || got?.run.state !== v.run?.state;
        if (got) {
            v.runId = got.run.id;
            v.run = got.run;
            v.findings = got.findings;
        }
        this.healthAiRedraw(reordered);
    },

    /**
     * "Start check" with AI (§3): the research asked, the report keeps its run. `now` (spec 184 §9): then the
     * research's terminal takes its task up at once (`work?do=tasks&task=`). An answer that does not come in time
     * (the 8 s drobnost) is no refusal: the check of the scope made since the ask is looked for, "being set up"
     * meanwhile; only a refusal of the research (4xx) takes the AI from the report. A research busy with other work
     * (503 research.busy) set nothing up: asked again after its Retry-After up to three times, "being set up"
     * meanwhile; still busy, it says so with Try again (Milan 16. 12.), never "did not answer in time".
     */
    async healthAiStart(r: HealthRun, types: readonly AuditType[], changed: boolean, now = false): Promise<void> {
        const h = strings.health;
        const live = liveOf(r.treeId);
        if (!live || !types.length) return;
        const personRef = r.report.scope.kind === 'person' ? researchPersonRef(r.data.persons[r.report.scope.id as PersonId]?.refn) : null;
        const scope = healthRunScopeOf(r.report.scope, personRef);
        const v = viewOf(r);
        if (!scope) {
            v.error = h.aiAskFailed(h.runFailedNoReason);
            this.healthAiRedraw();
            return;
        }
        const since = Date.now();
        v.asking = true;
        v.now = now;
        v.late = null;
        v.error = null;
        v.busyAsk = null;
        this.healthAiRedraw();
        const a = await askHealthRun(live.base, types, scope, changed, () => ai === v);
        if (ai !== v) return;
        if (healthAskBusy(a)) {
            // Busy each time: nothing set up, the report keeps no AI until Try again sets it up.
            v.asking = false;
            v.now = false;
            v.busyAsk = { types: [...types], changed, now };
            v.runId = null;
            v.run = null;
            v.loaded = true;
            this.healthAiSetReportRun(r, [], undefined);
            this.healthAiRedraw();
            return;
        }
        const runningId = a.code === 'health.running' && typeof a.raw?.id === 'string' ? a.raw.id : null;
        let id = a.ok && a.body ? a.body.id : runningId;
        let task = a.ok && a.body ? a.body.task : undefined;
        if (!id && a.status >= 400 && a.status < 500) {
            // A refusal of the research: the report keeps no AI.
            v.asking = false;
            v.error = h.aiAskFailed(refusalSentence(a.raw, a.status));
            this.healthAiSetReportRun(r, [], undefined);
            this.healthAiRedraw();
            return;
        }
        if (!id) {
            // No answer in time (or none readable): the research may have made it; "being set up" while it is looked for.
            const found = await this.healthAiFindStarted(r, scope, since);
            if (ai !== v) return;
            if (!found) {
                v.asking = false;
                v.now = false;
                v.late = { since, types: [...types] };
                v.runId = null;
                v.run = null;
                v.loaded = true;
                v.error = liveOf(r.treeId) ? h.aiTimeout : refusalSentence(a.raw, a.status, a.timedOut);
                this.healthAiRedraw();
                return;
            }
            id = found.id;
            task = found.task;
        }
        // 409: the scope's check at work is kept by another report: that one opens (spec 184 K0.9).
        const kept = runningId && r.active && TreeManager.getActiveTreeId() === r.treeId
            ? (DataManager.getData().healthReports ?? []).find(x => x.aiRun === runningId && x.id !== r.report.id) : undefined;
        if (kept) {
            this.healthAiSetReportRun(r, [], undefined);
            void this.openTreeHealthReport({ treeId: r.treeId, reportId: kept.id, section: 'findings' });
            return;
        }
        v.asking = false;
        v.runId = id;
        v.run = null;
        v.loaded = false;
        // Now: a run takes it up in the research's terminal, unless the research said it waits (`now.can` false).
        if (runningId || (a.body?.now && !a.body.now.can)) v.now = false;
        this.healthAiSetReportRun(r, runningId ? r.report.ai : [...types], id);
        if (v.now && task) this.healthAiRunNow(task);
        await this.healthAiLoad(r);
    },

    /** The AI check of the scope the research made since `since` (an answer late), or null. */
    async healthAiFindStarted(r: HealthRun, scope: HealthRunScope, since: number): Promise<HealthRunInfo | null> {
        const live = liveOf(r.treeId);
        if (!live) return null;
        const runs = await fetchHealthRuns(live.base);
        return runs ? startedRunOf(runs, scope, since) : null;
    },

    /** Spec 184 §9 Now: the research's terminal takes the check's task up at once (as "Work on the queue" on one task). */
    healthAiRunNow(task: string): void {
        const url = this.activeResearchLink('work', { workDo: 'tasks', workTasks: [task] });
        if (url) this.beginRunWork(url);
    },

    /**
     * Spec 184 §3: the state of a kept report's AI run (its own `aiRun`) kept in the report, so the list of
     * reports, the menu's dot and the keeping know it without the research. Stored only when it changed. A
     * finished run of the report open in the window is read at once.
     */
    healthAiRecord(treeId: string, run: HealthRunInfo): void {
        if (TreeManager.getActiveTreeId() !== treeId) return;
        const kept = DataManager.getData().healthReports?.find(x => x.aiRun === run.id);
        if (!kept) return;
        const patch = healthAiPatch(kept, run);
        const open = openHealthRun();
        const shown = open && open.treeId === treeId && open.report.id === kept.id ? open : null;
        let now = patch ? DataManager.updateHealthReport(treeId as TreeId, kept.id, patch) : kept;
        if (now && shown && hasUnreadAi(now) && DataManager.markHealthReportRead(treeId as TreeId, now.id)) {
            now = DataManager.getData().healthReports?.find(x => x.id === kept.id) ?? now;
        }
        if (shown && now) shown.report = patchHealthReport(shown.report, {
            aiState: now.aiState, aiOpen: now.aiOpen, aiNew: now.aiNew, aiFound: now.aiFound, readAt: now.readAt,
        });
        // The window's list of reports says each report's AI state (§3).
        if (open && open.treeId === treeId && patch) this.healthReportsRedraw();
    },

    /** The report's AI letters and its research run, kept with the tree (the subtitle follows). */
    healthAiSetReportRun(r: HealthRun, types: string[], runId: string | undefined): void {
        const next: HealthReport = { ...r.report, ai: types };
        if (runId) next.aiRun = runId; else delete next.aiRun;
        // Another run (or none): the state of the one before does not hold for it (spec 184 §3).
        if (runId !== r.report.aiRun) {
            delete next.aiState; delete next.aiOpen; delete next.aiNew; delete next.readAt;
        }
        r.report = next;
        if (ai) ai.reportId = next.id;
        if (r.stored && r.active && TreeManager.getActiveTreeId() === r.treeId) DataManager.storeHealthReport(r.treeId as TreeId, next);
        const sub = document.querySelector<HTMLElement>(`#${HEALTH_OVERLAY_ID} .kst-sub`);
        if (sub) sub.innerHTML = this.healthSubHtml(r);
        // The list of reports says the same as the subtitle (no "+ N AI" for a check not set up).
        this.healthReportsRedraw();
    },

    /** Stop (§3): `POST /health/stop`. */
    async healthAiStop(r: HealthRun): Promise<void> {
        const live = liveOf(r.treeId);
        const v = viewOf(r);
        if (!live || !v.runId) return;
        const a = await postHealthStop(live.base, v.runId);
        if (ai !== v) return;
        v.error = a.ok || a.code === 'health.none' ? null : strings.health.runStopFailed(refusalSentence(a.raw, a.status));
        await this.healthAiLoad(r);
    },

    /** A decision on findings (§6): accept, dismiss or undo; one or many. True when the research took it. */
    async healthAiDecide(r: HealthRun, ids: string[], what: AuditDo): Promise<boolean> {
        const live = liveOf(r.treeId);
        const v = viewOf(r);
        if (!live || !ids.length || decideGate(r) !== 'ok') return false;
        ids.forEach(id => v.busy.add(id));
        v.note = null;
        this.healthAiRedraw();
        // Queued behind the earlier decisions (shown busy meanwhile): asked after the previous answer, over its rev
        // (the poll of /status comes later; /status read at its turn); a moved rev or a busy research once more.
        // An accept asks its tasks next only of a research that knows how (an older one: in the queue, as before).
        const next = what === 'accept' && acceptsNext(r);
        const a = await decideAudit(live.base, ids, what, () => (liveOf(r.treeId) ?? live).health?.rev, undefined, next);
        ids.forEach(id => v.busy.delete(id));
        if (ai !== v) return false;
        if (a.ok && a.body) {
            const got = new Map(a.body.findings.map(f => [f.id, f]));
            v.findings = v.findings.map(f => got.get(f.id) ?? f);
            if (a.body.rev) v.rev = a.body.rev;
        } else {
            v.note = strings.health.fFailed(refusalSentence(a.raw, a.status));
        }
        this.healthAiRedraw();
        return a.ok;
    },

    /** "Accept all" / "Dismiss all" of a group: asked first, then a toast with Undo. */
    async healthAiBulk(r: HealthRun, type: string, what: 'accept' | 'dismiss'): Promise<void> {
        const h = strings.health;
        const v = viewOf(r);
        const ids = v.findings.filter(f => f.type === type && f.state === 'new' && !v.busy.has(f.id)).map(f => f.id);
        if (!ids.length) return;
        const group = `${type} ${h.aiTypes[type]?.[0] ?? ''}`.trim();
        const ok = await this.showConfirm(
            what === 'accept' ? (acceptsNext(r) ? h.fBulkNoteNext : h.fBulkNote) : h.fBulkDismissNote,
            what === 'accept' ? h.fBulkAsk(ids.length, group) : h.fBulkDismissAsk(ids.length, group),
            { confirmLabel: what === 'accept' ? h.fAcceptAll(ids.length) : h.fDismissAll },
        );
        if (!ok) return;
        const r2 = openHealthRun();
        if (!r2 || r2.report.id !== r.report.id) return;
        if (!(await this.healthAiDecide(r2, ids, what))) return;
        this.showToast(what === 'accept' ? h.fBulkAccepted(ids.length) : h.fBulkDismissed(ids.length), 6000, {
            kind: 'tree-health', closable: true, clearOf: '#tree-health-modal.active .stv-foot',
            action: { label: h.fUndo, run: () => {
                const now = openHealthRun();
                if (now) void this.healthAiDecide(now, ids, 'undo');
            } },
        });
    },

    /** A finding's "…" (§6): discuss with the agent, show in the tree. */
    healthAiFindingMenu(r: HealthRun, f: HealthFinding): void {
        const h = strings.health;
        const person = f.records.map(rec => personOfRecord(r, rec)).find((p): p is Person => !!p) ?? null;
        const rec = f.records.find(x => /^P\d+$/.test(x)) ?? null;
        const discuss = f.task
            ? this.activeResearchLink('task', { task: f.task, taskDo: 'chat' })
            : rec ? this.activeResearchLink('chat', { person: rec }) : null;
        const mark = f.task ? researchLinkMark('task', { taskDo: 'chat' }) : researchLinkMark('chat');
        const rows = [
            ...(discuss ? [{ label: h.fDiscuss, ai: mark === 'agent', ext: mark !== 'none', run: () => void this.launchResearchLink(discuss, mark === 'agent' ? 'agent' : 'terminal') }] : []),
            ...(person ? [{ label: h.fShowInTree, run: () => void this.focusPersonFromHealth(r.treeId, person.id) }] : []),
        ];
        if (!rows.length) return;
        this.presentMenuSheet(saidText(f.what, lang()).slice(0, 80), [{ rows }]);
    },

    /** A group's "…" on the phone (§8): its bulk decisions. */
    healthAiGroupMenu(r: HealthRun, type: string): void {
        const h = strings.health;
        const v = viewOf(r);
        const n = v.findings.filter(f => f.type === type && f.state === 'new').length;
        this.presentMenuSheet(`${type} ${h.aiTypes[type]?.[0] ?? ''}`, [{ rows: [
            { label: h.fAcceptAll(n), run: () => void this.healthAiBulk(r, type, 'accept') },
            { label: h.fDismissAll, run: () => void this.healthAiBulk(r, type, 'dismiss') },
        ] }]);
    },

    /** A click in the AI section (`data-kai`); true when it was one. */
    healthAiClick(r: HealthRun, el: HTMLElement): boolean {
        const what = el.dataset.kai;
        if (!what) return false;
        const v = viewOf(r);
        const f = el.dataset.id ? v.findings.find(x => x.id === el.dataset.id) : undefined;
        switch (what) {
            case 'filter':
                v.filter = (FINDING_FILTERS as readonly string[]).includes(el.dataset.filter ?? '') ? el.dataset.filter as FindingFilter : 'new';
                this.healthAiRedraw();
                break;
            case 'queue':
                writeAcceptQueue(el.dataset.queue === 'queue' ? 'queue' : 'next');
                this.healthAiRedraw();
                break;
            case 'proof':
                if (f) {
                    if (v.proof.has(f.id)) v.proof.delete(f.id); else v.proof.add(f.id);
                    this.healthAiRedraw();
                }
                break;
            case 'decide':
                if (f) void this.healthAiDecide(r, [f.id], el.dataset.do as AuditDo);
                break;
            case 'bulk':
                void this.healthAiBulk(r, el.dataset.type ?? '', el.dataset.do === 'dismiss' ? 'dismiss' : 'accept');
                break;
            case 'grp-more':
                this.healthAiGroupMenu(r, el.dataset.type ?? '');
                break;
            case 'more':
                if (f) this.healthAiFindingMenu(r, f);
                break;
            case 'task':
                // The accepted finding's task: the research's queue (the overview), its search for that task.
                this.closeTreeHealthReport(false);
                if (this.isTreeOverviewOpen()) this.closeTreeOverview();
                this.openQueueSearch(f?.task || undefined);
                break;
            case 'stop':
                void this.healthAiStop(r);
                break;
            case 'retry':
                if (v.run) void this.healthAiStart(r, v.run.ai, !!v.run.changed);
                break;
            case 'busy-retry':
                if (v.busyAsk) void this.healthAiStart(r, v.busyAsk.types, v.busyAsk.changed, v.busyAsk.now);
                break;
            case 'check':
                this.openTreeHealthDialog({ treeId: r.treeId, scope: r.report.scope, ...(r.opts.parentDialogId ? { parentDialogId: r.opts.parentDialogId } : {}) });
                break;
            case 'import':
                // The research checks no import of its own: the whole tree, only what changed (a question to the designer).
                this.openTreeHealthDialog({ treeId: r.treeId, scope: { kind: 'tree' }, aiChanged: true, ...(r.opts.parentDialogId ? { parentDialogId: r.opts.parentDialogId } : {}) });
                break;
            default:
                return false;
        }
        return true;
    },

    /** `/status.health` moved (research-ui's status): the open report reads its run again, a finished run says so once. */
    treeHealthStatusChanged(before?: HealthStatus, after?: HealthStatus): void {
        const h = strings.health;
        const r = openHealthRun();
        if (r && ai && ai.reportId === r.report.id && after?.rev !== ai.rev && !ai.asking) {
            const last = after?.last;
            if (!ai.runId || !last || last.id === ai.runId || !ai.run) void this.healthAiLoad(r);
        }
        const last = after?.last;
        const was = before?.last;
        // Spec 184 §3: the run's state kept in its report (the open tree's, when the status is of its research).
        const active = TreeManager.getActiveTreeId();
        const live = liveSession();
        if (last && active && (live && !live.ended ? live.treeId === active : !!healthBridgeOf(active))) this.healthAiRecord(active, last);
        if (before && last && last.state === 'done' && (was?.id !== last.id || was.state !== 'done') && last.ai.length) {
            const s = liveSession();
            const active = TreeManager.getActiveTreeId();
            const treeId = s && !s.ended ? s.treeId : active && healthBridgeOf(active) ? active : null;
            this.showToast(h.doneToast(last.findings ?? last.counts.new), 10000, {
                kind: 'tree-health', closable: true, clearOf: '#tree-health-modal.active .stv-foot',
                ...(treeId ? { action: { label: h.openReport, run: () => {
                    const open = openHealthRun();
                    if (open && open.treeId === treeId) { this.scrollTreeHealthTo('findings'); return; }
                    const kept = TreeManager.getActiveTreeId() === treeId ? (DataManager.getData().healthReports ?? []).find(x => x.aiRun === last.id) : undefined;
                    void this.openTreeHealthReport({ treeId, section: 'findings', ...(kept ? { reportId: kept.id } : {}) });
                } } } : {}),
            });
        }
        // The Tree overview's row of the check (§3) follows the run's state.
        if ((runInProgress(was) || runInProgress(last) || was?.state !== last?.state) && this.isTreeOverviewOpen()) this.refreshTreeOverview();
    },
});

/**
 * The finished AI run the report follows: its own run, or (a report without one, the newest of its scope) the
 * newest AI run the window found for it. Its order, its day and the subtitle's letters all come from it.
 */
export function healthAiFollowedRun(r: HealthRun): HealthRunInfo | null {
    const v = ai && ai.reportId === r.report.id ? ai : null;
    return v?.run && (v.run.id === r.report.aiRun || !r.report.aiRun) && v.run.state === 'done' ? v.run : null;
}

/** The report's steps in the order of its AI run (K6.10): `i` is the step's place in the report. */
export function healthAiOrder<T extends { kind: string; subject?: string }>(r: HealthRun, steps: readonly T[]): { step: T; i: number; why?: string }[] {
    const run = healthAiFollowedRun(r);
    if (!run?.order?.length) return steps.map((step, i) => ({ step, i }));
    return orderedSteps(steps, run.order).map(x => ({
        step: x.step, i: steps.indexOf(x.step), ...(x.why ? { why: saidText(x.why, lang()) } : {}),
    }));
}

/**
 * The day the AI run of the report ordered its steps, or null (its "Order adjusted by the AI check on {d}."):
 * the same run `healthAiOrder` follows, and only when its order placed at least one of the report's steps.
 */
export function healthAiOrderDay<T extends { kind: string; subject?: string }>(r: HealthRun, steps: readonly T[]): string | null {
    const run = healthAiFollowedRun(r);
    return run && aiOrderPlacesSteps(steps, run.order) ? healthDay(run.at, getCurrentLanguage()) : null;
}

/** The AI run's summary sentence for the report (its language as the research wrote it), or null. */
export function healthAiSummary(r: HealthRun): string | null {
    const v = ai && ai.reportId === r.report.id ? ai : null;
    const said = v?.run?.state === 'done' ? v.run.summary : undefined;
    const t = said ? saidText(said, getCurrentLanguage()) : '';
    return t || null;
}

/**
 * The AI findings of a report for its summary (spec 184 §6, "AI findings 14 · 5 new"): all of them and the new
 * ones, from its loaded run, else as the report keeps them; null without a finished run.
 */
export function healthAiCounts(r: HealthRun): { n: number; m: number } | null {
    const v = ai && ai.reportId === r.report.id ? ai : null;
    if (v?.run && v.findings.length) return { n: v.findings.length, m: v.findings.filter(f => f.state === 'new').length };
    const rep = r.report;
    if (rep.aiState !== 'done' && rep.aiState !== 'stopped') return null;
    const m = rep.aiOpen ?? 0;
    return { n: Math.max(rep.aiFound ?? m, m), m };
}

/** The open report's AI view forgotten (the report closed). */
export function forgetHealthAi(): void {
    ai = null;
    loadSeq++;
}
