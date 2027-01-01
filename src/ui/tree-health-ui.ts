/**
 * The tree check's report window (spec 091 §4, ZADANI_DEV 091): the built-in
 * part. One window in the shape of the Statistics: the report's sections on
 * the left, the sections on the right — Summary, What holds the tree back,
 * Suggested steps, Data issues (the former tree validation dialog, drawn by
 * tree-health-errors-ui.ts), AI findings, Built-in checks, Since the last check.
 *
 * Every open runs the built-in checks at once and keeps the report with the
 * tree (the last one and the one before it, `StromData.healthReports`); the
 * research's part (its rows, the AI checks and their findings) comes through
 * the bridge once it sends the `health` features.
 */

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import { strings, getCurrentLanguage } from '../strings.js';
import type { Language } from '../strings.js';
import type { PersonId, StromData, TreeId, Person } from '../types.js';
import { LAST_FOCUSED } from '../model-values.js';
import { validationCounts, translateValidationType, type ValidationResult } from '../validation.js';
import { checkTree } from '../tree-check.js';
import { computeEvidenceGaps } from '../stats.js';
import { findComponents } from '../components.js';
import { collectPlaces } from '../places.js';
import { hasNumberedHouse } from '../houses.js';
import { ancestorGenerations, ancestorGenerationLabel } from '../tree-overview.js';
import { hasUnsavedChanges } from '../file-copy.js';
import { shownNameOrEmpty } from '../person-name.js';
import {
    buildBuiltinReport, compareReports, healthScopePeople, healthScopeRoot, setHealthSteps, healthSummary, rebuildHealthReport,
    hasUnreadAi, olderHealthReport, healthRebuiltWhen, sameScope, healthDay, healthWhen, HEALTH_STEPS_SHOWN,
    type BuiltinFacts, type HealthReport, type HealthScope, type HealthSource, type HealthStep,
} from '../tree-health.js';
import {
    fetchResearchHealthBuiltin, HEALTH_BUILTIN_LATE_MS, healthBuiltinScopeParam, researchHealthRows, researchRunsHealthAi, researchSendsHealth,
    type ResearchHealthRow, type ResearchStepKind,
} from '../research-health.js';
import { researchPersonRef, parseLiveBridge, type LiveRunLimits, type LiveWork, type LiveWorker } from '../research-link.js';
import { storedResearchBridge } from '../research-device.js';
import { getUI } from '../ui-ref.js';
import { isLivingPerson } from '../privacy.js';
import { researchActionLabel } from './research-open-mark.js';
import { researchLinkMark, type ResearchActionMark, type ResearchLinkAction } from '../research-link.js';
import { liveSession, type LiveSession } from './research-ui.js';
import { uiModule } from './module.js';
import { forgetHealthAi, healthAiCounts, healthAiFollowedRun, healthAiOrder, healthAiOrderDay, healthAiSummary } from './tree-health-findings-ui.js';
import type { AuditType, HealthStatus } from '../research-health-ai.js';
import { runBusy, activatedElement, nextPaint } from './busy.js';
import { shownCount } from './file-pick.js';
import { evidenceIds } from './evidence-ui.js';
import {
    CHECK_SHOWN_AT_ONCE, HEALTH_ERRORS_ID, healthCountsHtml, validationSummaryText,
    type HealthErrorsFilter, type HealthErrorsOptions,
} from './tree-health-errors-ui.js';
import { guardEdit } from './browse-mode-ui.js';
import { healthScopeLabel } from './tree-health-dialog-ui.js';

export const HEALTH_OVERLAY_ID = 'tree-health-modal';

/** The report's sections, in their order (the left column names them). */
export const HEALTH_SECTIONS = ['summary', 'holds', 'steps', 'errors', 'findings', 'builtins', 'compare'] as const;
export type HealthSectionId = typeof HEALTH_SECTIONS[number];

export interface HealthReportOptions {
    /** The tree to check (default: the open one). */
    treeId?: string;
    /** What it covers (default: the whole tree). */
    scope?: HealthScope;
    /** The section to scroll to and open. */
    section?: HealthSectionId;
    /** Data issues: only one severity at first ("Leads n ›" of the Tree overview). */
    filter?: HealthErrorsFilter;
    /** Data issues: a finding's group opened and scrolled to (the Table view, spec 073 §7.4). */
    focus?: HealthErrorsOptions['focus'];
    /** The dialog the report was opened from: a plain close goes back to it. */
    parentDialogId?: string;
    /** After an import: no window when the check found nothing, only a toast with "Report ›". */
    quietWhenClean?: boolean;
    /**
     * Called once when the report is closed (or, quiet and clean, at once): the import's next offer.
     * `plain`: closed by hand (×, Close, Escape); false when another window took its place.
     */
    onClose?: (plain: boolean) => void;
    /** A kept report to show (Report ›, Older reports) instead of checking anew. */
    reportId?: string;
    /**
     * The AI checks to ask the research for with the report (§3): its letters and "only what changed"; `now`
     * (spec 184 §9): a run takes it up at once in the research's terminal (`work?do=tasks&task=`).
     */
    ai?: { types: AuditType[]; changed: boolean; now?: boolean };
    /** Spec 184 K0.9: the AI check of the scope already waiting or at work, shown in a new report (not asked again). */
    aiRun?: { id: string; types: string[] };
    /**
     * Spec 184 §10: recalculate the built-in checks of the kept report (`reportId`; without it the newest report
     * of the whole tree) in place: its id, time, AI run and research part stay, `rebuiltAt` says when. Without
     * such a report a new one is made (the only case a link to the data issues makes one).
     */
    rebuild?: boolean;
    /**
     * Spec 184 §11: what a phone (and a window too narrow for both) shows first: the list of reports, or the
     * report (default; a report opened from a person, a line, the menu or the list goes straight to it).
     */
    phoneView?: HealthPhoneView;
}

/** The two steps of the window on a phone (§11): the list of reports, the report. */
export type HealthPhoneView = 'list' | 'report';

/** The list's filter by scope (§3, more than eight reports); kept only while the window is open. */
export type HealthReportsFilter = 'all' | 'tree' | 'person' | 'line' | 'import';
const REPORTS_FILTERS: readonly HealthReportsFilter[] = ['all', 'tree', 'person', 'line', 'import'];
/** The list shows its filter above this many reports. */
export const HEALTH_REPORTS_FILTER_FROM = 8;

/** Whether the research's part is in the report: no research, a research without the `health` feature, not reached, sent. */
export type HealthResearchPart = 'none' | 'old' | 'off' | 'ok';

/** The open report. */
export interface HealthRun {
    treeId: string;
    treeName: string;
    data: StromData;
    result: ValidationResult;
    report: HealthReport;
    previous: HealthReport | null;
    stored: boolean;
    readOnly: boolean;
    active: boolean;
    research: boolean;
    rootId: PersonId | null;
    opts: HealthReportOptions;
    stepsAll: boolean;
    /** The research's part now (its steps' buttons work only with 'ok'). */
    researchPart: HealthResearchPart;
    /** A kept report older than the last one: its steps read only. */
    older: boolean;
    /** §11: the step the window shows on a phone. */
    phoneView: HealthPhoneView;
    /** Browse mode (spec 153): a kept report read, nothing checked, started or decided. */
    browse: boolean;
    /** An AI check asked in the choice that could not be asked of the research (the research not running): the report says so. */
    aiMissed?: boolean;
}

/**
 * What a step's button makes elsewhere (spec 184 §7): nothing (it shows or opens), a change of the tree's data
 * (undoable), a task in the research's queue, an agent's work (its AI and terminal marks say it).
 */
export type HealthStepEffect = 'none' | 'data' | 'task' | 'agent';

/** A step's effect by its kind and where its button goes (pure; `link` from researchStepTarget). */
export function healthStepEffect(kind: HealthStep['kind'], link: ResearchLinkAction | null): HealthStepEffect {
    if (link && researchLinkMark(link) === 'agent') return 'agent';
    if (kind === 'places' || kind === 'parts' || kind === 'fix') return 'data';
    return 'none';
}

let run: HealthRun | null = null;
let returnFocus: HTMLElement | null = null;
/** The list's filter (§3): the window's own, back to "All" once it closes. */
let reportsFilter: HealthReportsFilter = 'all';
/** The toast of an import that brought nothing to review ("Report ›"): it goes once another window takes over. */
let cleanImportToast: { close(): void } | null = null;

const OPEN_KEY = 'strom.health.open';
const DAY_MS = 24 * 60 * 60 * 1000;

const overlayEl = (): HTMLElement | null => document.getElementById(HEALTH_OVERLAY_ID);

/** The open report, or null (the AI part reads it). */
export function openHealthRun(): HealthRun | null {
    return overlayEl() ? run : null;
}
const lang = (): Language => getCurrentLanguage();
const capitalize = (s: string): string => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** Collapsed sections, as remembered (a missing entry is open). */
function readClosed(): Set<HealthSectionId> {
    try {
        const list: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]');
        return new Set(Array.isArray(list) ? list.filter((x): x is HealthSectionId => (HEALTH_SECTIONS as readonly unknown[]).includes(x)) : []);
    } catch { return new Set(); }
}

function writeClosed(closed: ReadonlySet<HealthSectionId>): void {
    try { localStorage.setItem(OPEN_KEY, JSON.stringify([...closed])); } catch { /* not kept */ }
}

/** The day of a report (pure, in tree-health.ts; kept importable from here). */
export { healthDay };

const realPerson = (data: StromData, id: string | null | undefined): Person | null => {
    const p = id ? data.persons[id as PersonId] : undefined;
    return p && !p.isPlaceholder ? p : null;
};

/**
 * The person whose ancestors the report counts: the person or the line's start person checked; else the one in
 * focus, for a tree not open its start person.
 */
function rootOf(data: StromData, active: boolean, scope: HealthScope): PersonId | null {
    const checked = healthScopeRoot(scope, data);
    if (checked) return checked as PersonId;
    // A person no longer in the tree: nobody else stands in for them (spec 184 §11).
    if (scope.kind === 'person') return null;
    if (active) {
        const focus = realPerson(data, TreeRenderer.getFocusPersonId());
        if (focus) return focus.id;
    }
    const setting = data.defaultPersonId;
    const chosen = setting === LAST_FOCUSED ? data.lastFocusPersonId : setting;
    return realPerson(data, chosen)?.id ?? Object.values(data.persons).find(p => !p.isPlaceholder)?.id ?? null;
}

/** An import's people for the Data issues' view (undefined: the whole tree). */
/** The people whose findings a report's Data issues lists and counts (null: the whole tree). */
function healthScopeIds(scope: HealthScope, data: StromData): string[] | undefined {
    const people = healthScopePeople(scope, data);
    return people ? [...people] : undefined;
}

/** The live session of this tree's research (null: none, or not this tree). */
function liveOf(treeId: string): LiveSession | null {
    const s = liveSession();
    return s && !s.ended && s.treeId === treeId ? s : null;
}

/** The running research a tree's check talks to: its bridge's address, what it can do, its last `health`. */
export interface HealthBridge {
    base: string;
    features: string[] | null;
    health?: HealthStatus;
    /** Spec 184 §9: the most runs at once and how many run (`run.lines`), who works now, a session's length. */
    limits?: LiveRunLimits;
    working?: LiveWorker[];
    work?: LiveWork;
}

/**
 * The research of a tree that runs now, for its check (§9): the followed tree's live session, or an editable
 * tree tied to its research (`?send=` → Keep) whose bridge answers (prod 3.33.0 finding N2: the check said
 * "the research is not running" there while the Research menu offered it). Null: none runs for this tree.
 */
export function healthBridgeOf(treeId: string): HealthBridge | null {
    const s = liveOf(treeId);
    if (s) {
        return {
            base: s.bridge.base, features: s.features, ...(s.health ? { health: s.health } : {}), ...(s.limits ? { limits: s.limits } : {}),
            working: s.working, ...(s.work ? { work: s.work } : {}),
        };
    }
    const link = TreeManager.getTreeMetadata(treeId as TreeId)?.research;
    if (!link || !TreeManager.canSendToResearch(treeId as TreeId)) return null;
    const ui = getUI();
    if (!ui.researchBridgeUp(link.id)) return null;
    const status = ui.researchStatusOf(link.id);
    const base = parseLiveBridge(storedResearchBridge(link.id)?.base)?.base;
    if (!status || !base) return null;
    return {
        base, features: status.features, ...(status.health ? { health: status.health } : {}), ...(status.limits ? { limits: status.limits } : {}),
        working: status.working, ...(status.work ? { work: status.work } : {}),
    };
}

/** The research's part of a tree now (§9). */
export function healthResearchPart(treeId: string): HealthResearchPart {
    const meta = TreeManager.getTreeMetadata(treeId as TreeId);
    if (!meta?.research || DataManager.isViewMode()) return 'none';
    const s = healthBridgeOf(treeId);
    if (!s) return 'off';
    return researchSendsHealth(s.features) ? 'ok' : 'old';
}

/** The research steps' kinds (their buttons need the running research). */
const RESEARCH_KINDS: ReadonlySet<string> = new Set<ResearchStepKind>(['line-stuck', 'sent-old', 'decide', 'queue-empty', 'fix', 'verify-line', 'edge', 'material', 'check']);
const BLOCKING_KINDS: ReadonlySet<string> = new Set(['line-stuck', 'sent-old', 'decide', 'queue-empty']);
/** A person's report: the steps about the person (gone from the tree, they have nothing to show, §11). */
const PERSON_KINDS: ReadonlySet<string> = new Set(['noSource', 'ancestors', 'places']);

/** A person's or a line's report: only its own things, the whole tree's counted in one line (§6). */
function healthOwnScope(r: HealthRun): boolean {
    return r.report.scope.kind === 'person' || r.report.scope.kind === 'line';
}

/** The reports of the open report's tree, newest first; the open one too when it is not kept (§3). */
function healthReportsOf(r: HealthRun): HealthReport[] {
    const kept = r.active && TreeManager.getActiveTreeId() === r.treeId ? DataManager.getData().healthReports ?? [] : r.data.healthReports ?? [];
    const list = kept.some(x => x.id === r.report.id) ? kept.map(x => x.id === r.report.id ? r.report : x) : [r.report, ...kept];
    return list.map((x, i) => ({ x, i, t: Date.parse(x.at) })).sort((a, b) => (b.t - a.t) || (a.i - b.i)).map(e => e.x);
}

/**
 * Where a research step's button goes (V7 `steps[].action`): a research link (`work?research=G…`, `open`,
 * `direction?research=G…`) by its own mark, or a place of the app (`waiting?research=G…`, `waiting`, `decide`,
 * `fixes…`, `verify-line:G…`, `materials`, `direction-new…`), which has none.
 */
export interface ResearchStepTarget {
    link: ResearchLinkAction | null;
    params: Record<string, string>;
    app: 'waiting' | 'fixes' | 'verify' | 'materials' | 'new-line' | null;
}

export function researchStepTarget(action: string | undefined): ResearchStepTarget {
    const a = action ?? '';
    const [head, query = ''] = a.split('?');
    const params: Record<string, string> = {};
    for (const [k, v] of new URLSearchParams(query)) params[k] = v;
    const out = (link: ResearchLinkAction | null, app: ResearchStepTarget['app'] = null): ResearchStepTarget => ({ link, params, app });
    if (head.startsWith('verify-line')) return out(null, 'verify');
    switch (head) {
        case 'waiting': case 'decide': return out(null, 'waiting');
        case 'fixes': return out(null, 'fixes');
        case 'materials': return out(null, 'materials');
        case 'direction-new': case 'new-line': return out(null, 'new-line');
        // A line's work (`work?research=G…`): the conversation with its agent, as the line's "Work on it" (its own run
        // is a choice of its own, Run the line…); without a line the research's terminal.
        case 'work': return out(params.research ? 'chat' : 'open');
        case 'open': case 'direction': case 'research': return out(head as ResearchLinkAction);
    }
    return out(a ? 'open' : null);
}

/** A line's id from a research action (`waiting?research=G12`, `work?research=G12`, `verify-line:G12`). */
function actionLine(action: string | undefined): string | null {
    const m = action ? /(?:research=|verify-line:)(G\d+)/.exec(action) : null;
    return m ? m[1] : null;
}

export const treeHealthMethods = uiModule({
    /**
     * Open the tree check's report (§4): the built-in checks run now and the
     * report is kept with the tree. `opts.section` opens and scrolls to one
     * section (the Data issues for every former entry of the validation).
     */
    /** The clean import's toast closed: another window (a merge guide, a report) came over it. */
    closeCleanImportToast(): void {
        cleanImportToast?.close();
        cleanImportToast = null;
    },

    /**
     * Spec 184 §10: the data issues of the tree without a new check — the newest report of the whole tree opened
     * on its Data issues, its built-in checks recalculated in place; a tree without one gets its first.
     * Every link to the data issues (the Tree overview, its focus card, the Table view) goes here.
     */
    async openTreeHealthErrors(opts: Pick<HealthReportOptions, 'treeId' | 'filter' | 'focus' | 'parentDialogId'> = {}): Promise<void> {
        await this.openTreeHealthReport({ ...opts, scope: { kind: 'tree' }, section: 'errors', rebuild: true });
    },

    async openTreeHealthReport(opts: HealthReportOptions = {}): Promise<void> {
        // Browse mode (spec 153 §4, spec 184 §11): a kept report opens to be read; a new check does not run.
        const browse = DataManager.isBrowse();
        if (browse && !opts.reportId && !opts.rebuild) { guardEdit('check'); return; }
        this.closeCleanImportToast();
        const treeId = opts.treeId ?? TreeManager.getActiveTreeId();
        if (!treeId) return;
        const meta = TreeManager.getTreeMetadata(treeId as TreeId);
        if (!meta) return;
        // §10: the kept report to recalculate (the newest of the whole tree unless one is named), known before
        // the check so it is counted over its own scope; none kept: a new report, as any check.
        // A kept report opened by its id has its own scope (its person, its line), whatever opts.scope says.
        const keptBefore = opts.rebuild || opts.reportId ? (await this.healthTreeData(treeId))?.healthReports ?? [] : [];
        const rebuildOf = opts.rebuild
            ? (opts.reportId ? keptBefore.find(r => r.id === opts.reportId) : keptBefore.find(r => r.scope.kind === 'tree')) ?? null
            : null;
        if (opts.rebuild && !rebuildOf) opts = { ...opts, rebuild: false, reportId: undefined };
        if (rebuildOf) opts = { ...opts, reportId: rebuildOf.id };
        if (browse && !opts.reportId) { guardEdit('check'); return; }
        const named = !rebuildOf && opts.reportId ? keptBefore.find(r => r.id === opts.reportId) ?? null : null;
        const scope: HealthScope = rebuildOf?.scope ?? named?.scope ?? opts.scope ?? { kind: 'tree' };
        let researchPart = healthResearchPart(treeId);
        const live = healthBridgeOf(treeId);
        // The research's own rows (feature `health`), asked for while the app checks its own data.
        const personRef = scope.kind === 'person' ? researchPersonRef(DataManager.getData().persons[scope.id as PersonId]?.refn) : null;
        const param = healthBuiltinScopeParam(scope, personRef);
        const researchJob = !opts.reportId && researchPart === 'ok' && live && param
            ? fetchResearchHealthBuiltin(live.base, param) : Promise.resolve(null);
        // §3: one computation over the tree; the element of the click says it first
        // ("Checking 2,400 people…"), at once for a large tree (timers do not run while it computes).
        // After an import there is no button of the check (the import's own button is gone with its dialog).
        const el = opts.quietWhenClean ? null : activatedElement();
        const check = async (): Promise<{ data: StromData; result: ValidationResult } | null> => {
            const data = await this.healthTreeData(treeId);
            if (!data) return null;
            if (el) await nextPaint();
            return { data, result: checkTree(data) };
        };
        const n = meta.personCount;
        const checked = el && el.isConnected
            ? await runBusy(el, check, { heavy: n >= CHECK_SHOWN_AT_ONCE ? 'now' : true, label: strings.busy.checkingPeople(n, shownCount(n)) })
            : await check();
        if (!checked) return;
        const { data, result } = checked;
        const active = !DataManager.isViewMode() && TreeManager.getActiveTreeId() === treeId;
        const rootId = rootOf(data, active, scope);
        const facts = this.healthFacts(treeId, data, result, scope, rootId);
        const builtin = await researchJob;
        const list = data.healthReports ?? [];
        let shown = opts.reportId ? list.find(r => r.id === opts.reportId) ?? null : null;
        // Browse mode reads only what is kept.
        if (browse && !shown) return;
        // The research's rows did not come in time: off (spec 172 §7). But a research at work may only be slow to
        // count them: with an AI check asked and the bridge still up, the research stays on, the AI check is asked
        // all the same and the rows are read again with more time (never an AI check dropped without a word).
        const aiAsked = !opts.reportId && !!opts.ai?.types.length;
        const rowsLate = researchPart === 'ok' && !builtin && !opts.reportId && !!param;
        if (rowsLate) researchPart = aiAsked && healthResearchPart(treeId) === 'ok' && researchRunsHealthAi(healthBridgeOf(treeId)?.features) ? 'ok' : 'off';
        const at = shown ? list.findIndex(r => r.id === shown!.id) : -1;
        const previous = shown
            ? list.slice(at + 1).find(r => sameScope(r.scope, shown!.scope)) ?? null
            : list.find(r => sameScope(r.scope, scope)) ?? null;
        let stored = !!shown;
        if (shown && opts.rebuild) {
            // §10: the built-in part counted anew in the kept report; stored where a check would be (else only shown).
            const rebuilt = rebuildHealthReport(shown, facts, new Date());
            const kept = active ? DataManager.updateHealthReport(treeId as TreeId, shown.id, {
                persons: rebuilt.persons, errors: rebuilt.errors, sources: rebuilt.sources, steps: rebuilt.steps,
                treeSteps: rebuilt.treeSteps, rebuiltAt: rebuilt.rebuiltAt,
            }) : null;
            stored = !!kept;
            shown = kept ?? rebuilt;
        }
        // A kept report opened after its AI run finished: its findings are read now (spec 184 §3, the dot goes).
        if (shown && active && hasUnreadAi(shown) && DataManager.markHealthReportRead(treeId as TreeId, shown.id)) {
            shown = DataManager.getData().healthReports?.find(r => r.id === shown!.id) ?? shown;
        }
        const built = shown ?? buildBuiltinReport(facts, scope, new Date(), undefined, builtin);
        // With AI (§3): the report says its letters at once, the research's run follows.
        const withAi = !shown && opts.ai?.types.length && researchPart === 'ok' && researchRunsHealthAi(live?.features) ? opts.ai : null;
        const followed = !shown && !withAi && opts.aiRun && researchPart === 'ok' ? opts.aiRun : null;
        const report = withAi ? { ...built, ai: [...withAi.types] } : followed ? { ...built, ai: [...followed.types], aiRun: followed.id } : built;
        if (!shown) stored = active && !browse && DataManager.storeHealthReport(treeId as TreeId, report);

        // After an import that brought nothing to review (traces alone are nothing to review, spec 196 K4.1): a toast,
        // the report a click away (D1).
        const e = report.errors;
        if (opts.quietWhenClean && e.errors + e.warnings === 0) {
            cleanImportToast = this.showToast(e.traces ? strings.health.importTraces(e.traces) : strings.health.importClean, 8000, {
                kind: 'tree-health', closable: true,
                action: { label: strings.health.report, run: () => void this.openTreeHealthReport({ ...opts, quietWhenClean: false, onClose: undefined }) },
            });
            opts.onClose?.(true);
            return;
        }

        const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
            && !overlayEl()?.contains(document.activeElement) ? document.activeElement : null;
        const keepParent = this.healthRunParent();
        this.closeTreeHealthReport(false, true);
        returnFocus = opener;
        run = {
            treeId, treeName: meta.name, data, result, report, previous, stored, active,
            readOnly: this.healthReadOnly(treeId), research: !!meta.research, rootId, opts, stepsAll: false,
            // Older only beside a newer report of the same scope (spec 184 §3): a person's report does not age by a check of the tree.
            researchPart, older: !!shown && olderHealthReport(list, shown),
            phoneView: opts.phoneView ?? 'report', browse, ...(aiAsked && !withAi ? { aiMissed: true } : {}),
        };
        // "Check again" keeps the dialog it was opened from.
        const parent = opts.parentDialogId ?? keepParent ?? undefined;
        run.opts = { ...opts, parentDialogId: parent };
        // The overview stays under the report (like the Statistics); another dialog hides until the report closes.
        if (parent && parent !== 'tree-overview-modal') this.closeDialogById(parent);
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = HEALTH_OVERLAY_ID;
        overlay.innerHTML = this.healthShellHtml(run);
        document.body.appendChild(overlay);
        this.wireTreeHealth(overlay);
        if (!parent || parent !== 'tree-overview-modal') this.clearDialogStack();
        if (parent && parent !== 'tree-overview-modal') this.pushDialog(parent);
        this.pushDialog(HEALTH_OVERLAY_ID);

        const host = document.getElementById(HEALTH_ERRORS_ID);
        if (host && !run.older) {
            this.renderHealthErrors(host, treeId, data, result, {
                // The scope's people, as its Summary and section head count them (a person's report: that
                // person's findings only, spec 184 K0.2), never the whole tree's beside them.
                filter: opts.filter, focus: opts.focus, personIds: healthScopeIds(scope, data),
            });
        }
        const section = opts.focus ? 'errors' : opts.section;
        if (section) this.scrollTreeHealthTo(section, opts.focus ? this.healthErrorsTarget(opts) : null);
        else overlay.querySelector<HTMLElement>('.stv-close')?.focus({ preventScroll: true });
        if (withAi) void this.healthAiStart(run, withAi.types, withAi.changed, !!withAi.now);
        if (withAi && rowsLate) void this.healthResearchPartRun(run, { late: true });
    },

    /** The facts of the built-in report (each source counted once, on the checked data). */
    healthFacts(treeId: string, data: StromData, result: ValidationResult, scope: HealthScope, rootId: PersonId | null): BuiltinFacts {
        const people = healthScopePeople(scope, data);
        const shown = this.healthErrorsShown(result, data, treeId, people);
        const counts = validationCounts(shown.issues);
        const persons = Object.values(data.persons).filter(p => !p.isPlaceholder && (!people || people.has(p.id)));
        const noSource = computeEvidenceGaps(data).noSource.filter(id => !people || people.has(id)).length;
        const parts = findComponents(data).filter(c => c.count > 0).length;
        const meta = TreeManager.getTreeMetadata(treeId as TreeId);
        let backup: BuiltinFacts['backup'] = null;
        if (meta && !DataManager.isViewMode()) {
            const lastAt = meta.fileCopyAt ?? null;
            const from = Date.parse(lastAt ?? meta.createdAt);
            backup = {
                lastAt,
                days: Number.isFinite(from) ? Math.max(0, Math.floor((Date.now() - from) / DAY_MS)) : 0,
                unsaved: hasUnsavedChanges(meta),
            };
        }
        let ancestors: BuiltinFacts['ancestors'] = null;
        if (rootId) {
            const gens = ancestorGenerations(data, rootId).generations;
            const gap = gens.find(g => g.filled < g.expected);
            if (gap) ancestors = { n: gap.n, known: gap.filled, expected: gap.expected };
            else if (gens.length) ancestors = { n: gens[gens.length - 1].n, known: gens[gens.length - 1].expected, expected: gens[gens.length - 1].expected };
            else ancestors = { n: 1, known: 0, expected: 2 };
        }
        const geos = data.places ?? {};
        // A person's report: the places of its own facts (spec 184 §6); else the whole tree's.
        const placesOf = scope.kind === 'person' && people ? people as ReadonlySet<PersonId> : undefined;
        const placesUnplaced = [...collectPlaces(data, placesOf).keys()].filter(k => !geos[k]).length;
        // The checks of houses (spec 145 T9): counted as Data issues shows them (those marked "not an error" left
        // out; a narrower scope keeps a house's findings, they name no one); a tree without houses has no row.
        let houses: BuiltinFacts['houses'] = null;
        if (hasNumberedHouse(data)) {
            const n = (type: string): number => shown.issues.filter(i => i.type === type).length;
            houses = { overlap: n('houseNumbersOverlap'), noTown: n('houseNumberNoTown'), noLocation: n('houseNoLocation') };
        }
        return { persons: persons.length, errors: counts, noSource, parts, backup, ancestors, placesUnplaced, houses };
    },

    isTreeHealthOpen(): boolean {
        return !!overlayEl();
    },

    /** The dialog the open report returns to, or null. */
    healthRunParent(): string | null {
        return run && overlayEl() ? run.opts.parentDialogId ?? null : null;
    },

    /**
     * Close the report. `toParent`: back to the dialog it was opened from (a
     * plain close: ×, Close, Escape, the backdrop) and the focus to where it was.
     * `replaced`: a new report takes its place ("Check again"), `onClose` waits for that one.
     */
    closeTreeHealthReport(toParent = true, replaced = false): void {
        const overlay = overlayEl();
        const closing = run;
        run = null;
        forgetHealthAi();
        if (!overlay) return;
        overlay.remove();
        this.endHealthErrors();
        this.dialogStack = this.dialogStack.filter(id => id !== HEALTH_OVERLAY_ID);
        if (!replaced) {
            reportsFilter = 'all';
            closing?.opts.onClose?.(toParent);
        }
        if (!toParent) return;
        const parent = closing?.opts.parentDialogId;
        if (parent && parent !== 'tree-overview-modal') {
            this.dialogStack = this.dialogStack.filter(id => id !== parent);
            this.clearDialogStack();
            this.pushDialog(parent);
            this.openDialogById(parent);
        }
        const focus = returnFocus;
        returnFocus = null;
        if (focus?.isConnected) focus.focus({ preventScroll: true });
    },

    /** The Data issues changed (a fix, a mark): the counts of the left column and of the summary follow. */
    healthReportErrorsChanged(treeId: string, data: StromData, result: ValidationResult): void {
        if (!run || run.treeId !== treeId) return;
        run.data = data;
        run.result = result;
        const people = healthScopePeople(run.report.scope, run.data);
        const counts = validationCounts(this.healthErrorsShown(result, data, treeId, people).issues);
        const overlay = overlayEl();
        const n = overlay?.querySelector<HTMLElement>('.stv-topic[data-kst-topic="errors"] .stv-topic-n');
        if (n) n.textContent = String(counts.errors + counts.warnings);
        const sum = overlay?.querySelector<HTMLElement>('[data-kst-sec="errors"] .tov-sum');
        if (sum) sum.innerHTML = this.healthErrorsSum(counts);
    },

    /** The Data issues' line in a section's head: "2 errors, 7 to check · 11 leads" (spec 184 §1) or "Nothing.". */
    healthErrorsSum(c: { errors: number; warnings: number; traces: number }): string {
        if (c.errors + c.warnings + c.traces === 0) return this.escapeHtml(strings.health.nothing);
        return healthCountsHtml(c);
    },

    /** The subtitle: tree · scope · day and time · built-in only / + AI (letters). */
    healthSubParts(r: HealthRun): string[] {
        const h = strings.health;
        const rep = r.report;
        // A person or a line no longer in the tree says so (spec 184 §11), never a name it does not have.
        const scope = healthScopeLabel(rep.scope, r.data, 'short');
        // The AI letters of the report, else of the finished run it follows (found for it later, healthAiFollowedRun).
        const letters = rep.ai.length ? rep.ai : healthAiFollowedRun(r)?.ai ?? [];
        const rebuilt = rep.rebuiltAt ? [h.rebuiltAt(healthRebuiltWhen(rep, lang()))] : [];
        return [r.treeName, scope, healthWhen(rep.at, lang()), letters.length ? h.withAi(letters.join(', ')) : h.builtinOnly, ...rebuilt];
    },

    /**
     * The subtitle as its parts (§11): the tree, the scope, when and what. A phone's list shows the tree only,
     * its report when and what (the scope is its title there); the text reads the same everywhere.
     */
    healthSubHtml(r: HealthRun): string {
        const esc = (s: string): string => this.escapeHtml(s);
        const [tree, scope, ...when] = this.healthSubParts(r);
        const sep = '<span class="kst-sub-sep"> · </span>';
        return `<span class="kst-sub-tree">${esc(tree)}</span><span class="kst-sub-scope">${sep}${esc(scope)}</span>`
            + `<span class="kst-sub-when">${sep}${esc(when.join(' · '))}</span>`;
    },

    /** The window: head, the reports and the sections' column, the sections, the footer. */
    healthShellHtml(r: HealthRun): string {
        const h = strings.health;
        const esc = (s: string): string => this.escapeHtml(s);
        const rep = r.report;
        const closed = readClosed();
        const want = r.opts.focus ? 'errors' : r.opts.section;
        const counts = rep.errors;
        // The number of "Data issues": errors and what is to check, never the leads (spec 184 §1).
        const errTotal = counts.errors + counts.warnings;
        // A person's or a line's report: what holds the whole tree back is in the tree's report (§6).
        const own = healthOwnScope(r);
        const holds = own ? [] : this.healthHoldsLines(r);
        const topicN: Record<HealthSectionId, string> = {
            summary: '', holds: own ? '–' : String(holds.length), steps: String(rep.steps.length), errors: String(errTotal),
            findings: this.healthAiSum(r) === h.nothing ? '–' : this.healthAiSum(r), builtins: String(rep.sources.length + (rep.research?.rows.length ?? 0)), compare: '',
        };
        const titles: Record<HealthSectionId, string> = {
            summary: h.secSummary, holds: h.secHolds, steps: h.secSteps, errors: h.secErrors,
            findings: h.secFindings, builtins: h.secBuiltins, compare: h.secCompare,
        };
        const topics = HEALTH_SECTIONS.map((id, i) => `<button type="button" class="stv-topic sel-opt" data-sel-form="row" data-kst="topic"
                data-kst-topic="${id}"${(want ? id === want : i === 0) ? ' aria-current="true"' : ''}>
                <span class="stv-topic-t">${esc(titles[id])}</span><span class="stv-topic-n">${esc(topicN[id])}</span></button>`).join('');
        const body: Record<HealthSectionId, { sum: string; html: string }> = {
            summary: { sum: '', html: this.healthSummaryHtml(r) },
            holds: own ? { sum: '–', html: this.healthTreeLineHtml(r) || `<p class="tov-muted">${esc(h.nothing)}</p>` } : {
                sum: holds.length ? String(holds.length) : esc(h.nothing),
                html: holds.length ? `<div class="kst-block">${holds.join('')}</div>` : `<p class="tov-muted">${esc(h.nothing)}</p>`,
            },
            steps: { sum: rep.steps.length ? String(rep.steps.length) : esc(h.nothing), html: this.healthStepsHtml(r) },
            errors: {
                sum: this.healthErrorsSum(counts),
                html: r.older ? `<p class="kst-muted">${esc(h.olderErrors)}</p>`
                    : `<div id="${HEALTH_ERRORS_ID}" class="validation-content kst-errors"></div>`,
            },
            findings: { sum: esc(this.healthAiSum(r)), html: this.healthAiSectionHtml(r) },
            builtins: { sum: esc(h.srcCount(rep.sources.length + (rep.research?.rows.length ?? 0))), html: this.healthBuiltinsHtml(r) },
            compare: this.healthCompareParts(r),
        };
        const sections = HEALTH_SECTIONS.map(id => {
            const open = id === want || !closed.has(id);
            return `<section class="tov-sec" data-kst-sec="${id}">
                <h3 class="tov-sec-h"><button type="button" class="tov-sec-head" data-kst="sec" data-sec="${id}" aria-expanded="${open}">
                    <span class="tov-chev" aria-hidden="true">${open ? '▾' : '▸'}</span>
                    <span class="tov-sec-title">${esc(titles[id])}</span><span class="tov-sum">${body[id].sum}</span></button></h3>
                <div class="tov-sec-body"${open ? '' : ' hidden'}>${body[id].html}</div></section>`;
        }).join('');
        const foot = r.stored ? h.footKept : h.footNotStored;
        const back = r.opts.parentDialogId === 'merge-modal' || (rep.scope.kind === 'import' && rep.scope.merge && r.opts.parentDialogId)
            ? `<button type="button" class="stv-btn" data-kst="close">${esc(h.backToMerge)}</button>` : '';
        // Browse mode (§11): read only, no check started from here.
        const again = r.browse ? '' : `<button type="button" class="stv-btn" data-kst="again">${esc(h.checkAgain)}</button>`;
        const checkLink = r.browse ? '' : `<button type="button" class="tov-link kst-reps-check" data-kst="check">${esc(h.checkDots)}</button>`;
        // An older report (§6): one sentence and two actions above the sections, its steps without buttons.
        const olderRow = r.older ? `<div class="kst-ro kst-ro-older"><p class="kst-muted">${esc(h.olderReadOnly(healthDay(rep.at, lang())))}</p>
                <span class="kst-ro-acts"><button type="button" class="stv-btn" data-kst="current">${esc(h.openCurrent)}</button>${again}</span></div>` : '';
        const readOnlyRow = r.readOnly ? `<p class="kst-muted kst-ro">${esc(h.readOnly)}</p>` : '';
        return `<div class="modal stv kst${r.older ? ' kst--older' : ''}" role="dialog" aria-modal="true" aria-labelledby="kst-title" data-view="${r.phoneView}">
            <header class="stv-head">
                <div class="stv-titlebar">
                    <button type="button" class="stv-btn kst-back" data-kst="back" aria-label="${esc(h.backToReports)}">‹</button>
                    <h2 class="stv-title" id="kst-title">${esc(h.title)}</h2><p class="kst-title-scope">${esc(healthScopeLabel(rep.scope, r.data, 'row'))}</p>${r.research && !r.older ? this.researchLiveBadgeSlotHtml(r.treeId, h.researchOffWhy) : ''}
                    <div class="kst-head-acts">
                        <button type="button" class="stv-btn kst-print" data-kst="print">${esc(h.print)}</button>
                        <button type="button" class="stv-btn kst-save" data-kst="save">${esc(h.saveHtml)}</button>
                        ${again}
                    </div>
                    <button type="button" class="stv-btn kst-icon" data-kst="more" aria-label="${esc(h.moreActs)}" aria-haspopup="menu">…</button>
                    <button type="button" class="stv-close" data-kst="close" aria-label="${esc(h.closeLabel)}">&times;</button>
                </div>
                <p class="kst-sub">${this.healthSubHtml(r)}</p>
                ${this.healthPrivacyLineHtml(r.data)}
            </header>
            <div class="stv-body">
                <nav class="stv-topics" aria-label="${esc(h.sectionsLabel)}">
                    <div class="kst-reps" role="group" aria-labelledby="kst-reps-h">
                        <div class="stv-group kst-reps-h"><span id="kst-reps-h">${esc(h.reportsTitle)}</span>${checkLink}</div>
                        <div class="kst-reps-list">${this.healthReportsListHtml(r)}</div>
                    </div>
                    <div class="kst-secs"><div class="stv-group" role="presentation">${esc(h.sectionsLabel)}</div>${topics}</div></nav>
                <div class="kst-main">${olderRow}${readOnlyRow}${sections}</div>
            </div>
            <footer class="stv-foot">
                <span class="stv-foot-what">${esc(foot)}</span>
                ${back}
                ${r.browse ? '' : `<button type="button" class="stv-btn kst-foot-check" data-kst="check">${esc(h.checkDots)}</button>
                <button type="button" class="stv-btn kst-foot-again" data-kst="again">${esc(h.checkAgain)}</button>`}
                <button type="button" class="primary stv-foot-close" data-kst="close">${esc(h.close)}</button>
            </footer>
        </div>`;
    },

    /**
     * The reports of the tree (§3), newest first: scope (+ "older", + the dot of unread AI findings), when and
     * what, the state. The open report is the selected row; one not kept (a read-only tree) stays in the list.
     */
    healthReportsListHtml(r: HealthRun): string {
        const h = strings.health;
        const esc = (s: string): string => this.escapeHtml(s);
        const all = healthReportsOf(r);
        const kinds = new Set(all.map(x => x.scope.kind));
        const useFilter = all.length > HEALTH_REPORTS_FILTER_FROM;
        if (!useFilter || (reportsFilter !== 'all' && !kinds.has(reportsFilter))) reportsFilter = 'all';
        const filter = useFilter ? `<div class="kst-reps-filter" role="group" aria-label="${esc(h.repsFilterLabel)}">${REPORTS_FILTERS
            .filter(f => f === 'all' || kinds.has(f))
            .map(f => `<button type="button" class="sel-opt" data-sel-form="row" data-kst="reps-filter" data-f="${f}" aria-pressed="${reportsFilter === f}">${esc(h.repsFilter[f])}</button>`)
            .join('')}</div>` : '';
        const shown = reportsFilter === 'all' ? all : all.filter(x => x.scope.kind === reportsFilter || x.id === r.report.id);
        const live = healthBridgeOf(r.treeId)?.health?.last;
        const l = lang();
        const rows = shown.map(rep => {
            const current = rep.id === r.report.id;
            const older = olderHealthReport(all, rep);
            const dot = !current && hasUnreadAi(rep) ? '<span class="kst-dot" aria-hidden="true"></span>' : '';
            const ai = rep.ai.length;
            let state: string;
            switch (rep.aiState) {
                case 'queued': state = h.rowQueued; break;
                case 'running': {
                    const now = live && live.id === rep.aiRun ? live : null;
                    state = h.repRunning(now?.done ?? 0, now?.total ?? (now?.ai.length || ai));
                    break;
                }
                case 'done': {
                    const m = rep.aiOpen ?? 0;
                    state = h.repDone(Math.max(rep.aiFound ?? m, m), m);
                    break;
                }
                case 'stopped': state = h.repStopped; break;
                case 'failed': state = h.repFailed; break;
                default: state = h.stepsCount(rep.steps.length);
            }
            if (rep.rebuiltAt) state += ` · ${h.rebuiltAt(healthRebuiltWhen(rep, l))}`;
            return `<button type="button" class="sel-opt kst-rep${older ? ' is-older' : ''}" data-sel-form="row" data-kst="rep" data-id="${esc(rep.id)}"${current ? ' aria-current="true"' : ''}>
                <span class="kst-rep-t"><span class="kst-rep-scope">${esc(healthScopeLabel(rep.scope, r.data, 'row'))}</span>${older ? `<span class="kst-tag">${esc(h.olderTag)}</span>` : ''}${dot}</span>
                <span class="kst-rep-m">${esc(h.repMeta(healthWhen(rep.at, l), ai))}</span>
                <span class="kst-rep-s">${esc(state)}</span></button>`;
        }).join('');
        return `${filter}<div class="kst-reps-rows">${rows}</div>`;
    },

    /** The list of reports drawn again (a report's AI state moved, the filter changed). */
    healthReportsRedraw(): void {
        const r = openHealthRun();
        const host = overlayEl()?.querySelector<HTMLElement>('.kst-reps-list');
        if (!r || !host) return;
        const focused = document.activeElement instanceof HTMLElement && host.contains(document.activeElement)
            ? document.activeElement.dataset.f ?? document.activeElement.dataset.id ?? null : null;
        host.innerHTML = this.healthReportsListHtml(r);
        if (focused) host.querySelector<HTMLElement>(`[data-f="${focused}"], [data-id="${focused}"]`)?.focus({ preventScroll: true });
    },

    /** §11: the phone's step (list or report) changed in place. */
    setHealthPhoneView(r: HealthRun, view: HealthPhoneView): void {
        r.phoneView = view;
        const modal = overlayEl()?.querySelector<HTMLElement>('.modal.kst');
        if (!modal) return;
        modal.dataset.view = view;
        const to = view === 'list' ? modal.querySelector<HTMLElement>('.kst-rep[aria-current="true"]') : modal.querySelector<HTMLElement>('.kst-back');
        to?.focus({ preventScroll: true });
    },

    /** A person's or a line's report: the whole tree's steps counted, with the link to the tree's report (§6). */
    healthTreeLineHtml(r: HealthRun): string {
        const h = strings.health;
        const esc = (s: string): string => this.escapeHtml(s);
        if (!healthOwnScope(r)) return '';
        const n = r.report.treeSteps;
        const hasTree = healthReportsOf(r).some(x => x.scope.kind === 'tree');
        // Browse mode reads kept reports only: without one of the tree, no link.
        const link = hasTree || !r.browse ? `<button type="button" class="tov-link" data-kst="tree-report">${esc(h.treeReport)}</button>` : '';
        if (n === undefined && !link) return '';
        return `<div class="kst-line kst-tree-line">${n !== undefined ? `<span class="kst-line-t">${esc(h.treeSteps(n))}</span>` : '<span class="kst-line-t"></span>'}${link}</div>`;
    },

    /** Summary: the first step with its action, then the counts (§6). */
    healthSummaryHtml(r: HealthRun): string {
        const h = strings.health;
        const esc = (s: string): string => this.escapeHtml(s);
        const s = healthSummary(r.report);
        const c = r.report.errors;
        const counts = c.errors + c.warnings + c.traces > 0 ? ` <span class="kst-counts">${healthCountsHtml(c)}</span>` : '';
        const aiN = healthAiCounts(r);
        const aiNums = aiN ? `<span>${esc(h.secFindings)} <span class="kst-cnt">${aiN.n}</span>${aiN.m ? ` <span class="kst-counts">${esc(h.aiNewN(aiN.m))}</span>` : ''}</span>` : '';
        const nums = `<div class="kst-nums"><span>${esc(h.secSteps)} <span class="kst-cnt">${r.report.steps.length}</span></span>
            <span>${esc(h.secErrors)} <span class="kst-cnt">${c.errors + c.warnings}</span>${counts}</span>${aiNums}</div>`;
        // The AI run's own sentence may take the template's place (§4), as the research wrote it.
        const said = healthAiSummary(r);
        const first = healthAiOrder(r, r.report.steps)[0];
        if (said || !first) {
            const lead = said ?? (s.kind === 'clean' ? h.summaryClean : s.kind === 'steps' ? h.summarySteps(s.steps) : h.summaryCheckOnly);
            return `<p class="kst-lead">${esc(lead)}</p>${nums}`;
        }
        // "First: <the first step> [its action]": the button only when the step's action runs here (never greyed).
        const parts = this.healthStepParts(r, first.step);
        const act = !r.older && !this.healthStepHint(r, first.step, parts)
            ? ` <button type="button" class="tov-link" data-kst="step" data-kind="${first.step.kind}" data-i="${first.i}">${researchActionLabel(parts.act, parts.mark)}</button>` : '';
        return `<p class="kst-first"><span>${esc(h.firstStep)} <b>${esc(parts.title)}</b></span>${act}</p>${nums}`;
    },

    /** What holds the tree back, by the built-in checks: the families not connected with it. */
    healthHoldsLines(r: HealthRun): string[] {
        const h = strings.health;
        const esc = (s: string): string => this.escapeHtml(s);
        const parts = r.report.sources.find(s => s.id === 'structure');
        const out: string[] = [];
        if (parts && parts.state === 'found') {
            out.push(`<div class="kst-line"><span class="kst-line-t">${esc(h.holdsParts((parts.count ?? 1) - 1))}</span>
            <button type="button" class="tov-link" data-kst="goto" data-sec="builtins">${esc(h.linkStructure)}</button></div>`);
        }
        // The research's blocking steps (K6.10): what stops the research's work.
        for (const step of r.report.steps.filter(s => BLOCKING_KINDS.has(s.kind))) {
            const { title } = this.healthStepParts(r, step);
            out.push(`<div class="kst-line" data-hold="${step.kind}"><span class="kst-line-t">${esc(title)}</span>
            <button type="button" class="tov-link" data-kst="goto" data-sec="steps">${esc(h.linkSteps)}</button></div>`);
        }
        return out;
    },

    /** Suggested steps (§5): the first ten, the rest behind "and n more steps ›"; an older report's without buttons (§6). */
    healthStepsHtml(r: HealthRun): string {
        const h = strings.health;
        const esc = (s: string): string => this.escapeHtml(s);
        const steps = r.report.steps;
        const treeLine = this.healthTreeLineHtml(r);
        if (!steps.length) return `<p class="tov-muted">${esc(h.nothing)}</p>${treeLine}`;
        // The AI run's order and its "why" (K6.10), when it sent them; `i` stays the step's place in the report.
        const ordered = healthAiOrder(r, steps);
        const shown = r.stepsAll ? ordered : ordered.slice(0, HEALTH_STEPS_SHOWN);
        const rows = shown.map(({ step, i, why: aiWhy }, n) => {
            const parts = this.healthStepParts(r, step);
            const why = aiWhy ?? parts.why;
            const act = r.older ? '' : this.healthStepActHtml(r, step, i, parts);
            return `<div class="kst-step" data-step="${step.kind}"><span class="kst-step-n">${n + 1}</span>
                <div class="kst-step-text"><span class="kst-step-t">${esc(parts.title)}</span>${why ? `<span class="kst-step-why">${esc(why)}</span>` : ''}</div>
                ${act ? `<div class="kst-step-act">${act}</div>` : ''}</div>`;
        }).join('');
        const more = steps.length > shown.length
            ? `<button type="button" class="tov-link kst-more" data-kst="more-steps">${esc(h.moreSteps(steps.length - shown.length))}</button>` : '';
        const aiDay = healthAiOrderDay(r, steps);
        const byAi = aiDay ? `<p class="kst-muted kst-ai-order">${esc(h.orderByAi(aiDay))}</p>` : '';
        return `${byAi}<div class="kst-steps">${rows}</div>${more}${treeLine}`;
    },

    /**
     * Why a step's action does not run here, said next to it (§6: never a greyed button without a sentence):
     * the person of the report gone, the research not running, the tree read-only. '' when it runs.
     */
    healthStepHint(r: HealthRun, step: HealthStep, parts: { effect: HealthStepEffect }): string {
        const h = strings.health;
        if (r.report.scope.kind === 'person' && PERSON_KINDS.has(step.kind) && !realPerson(r.data, r.report.scope.id)) return h.personGone;
        const research = RESEARCH_KINDS.has(step.kind);
        if (research && r.researchPart !== 'ok') return h.researchOff;
        if ((parts.effect === 'data' || research) && r.readOnly) return h.readOnly;
        return '';
    },

    /** A step's action (§6, §7): its button and what it makes elsewhere, or why it does not run here. */
    healthStepActHtml(r: HealthRun, step: HealthStep, i: number, parts: ReturnType<typeof this.healthStepParts>): string {
        const h = strings.health;
        const esc = (s: string): string => this.escapeHtml(s);
        const hint = this.healthStepHint(r, step, parts);
        // The person is gone: nothing to show or open, the sentence in the button's place.
        if (hint === h.personGone) return `<span class="tov-disabled-hint">${esc(hint)}</span>`;
        const label = researchActionLabel(parts.act, parts.mark);
        const btn = `<button type="button" class="tov-btn${hint ? ' is-disabled' : ''}" data-kst="step" data-kind="${step.kind}" data-i="${i}"
                ${hint ? 'disabled aria-disabled="true"' : ''}>${label}</button>`;
        if (hint) return `<span class="tov-disabled-wrap">${btn}<span class="tov-disabled-hint">${esc(hint)}</span></span>`;
        const effect = parts.effect === 'data' ? h.effectData : parts.effect === 'task' ? h.effectTask : '';
        return `${btn}${effect ? `<span class="kst-faint kst-effect">${esc(effect)}</span>` : ''}`;
    },

    /** A step's sentence, its "why", its button, what it makes elsewhere (§7) and its research mark. */
    healthStepParts(r: HealthRun, step: HealthStep): { title: string; why: string; act: string; effect: HealthStepEffect; mark: ResearchActionMark } {
        const h = strings.health;
        const target = researchStepTarget(step.action);
        const mark: ResearchActionMark = target.link ? researchLinkMark(target.link) : 'none';
        const effect = healthStepEffect(step.kind, target.link);
        const line = step.subject ?? '';
        const parts = (title: string, why: string, act: string): ReturnType<typeof this.healthStepParts> =>
            ({ title, why, act, effect, mark });
        switch (step.kind) {
            case 'line-stuck':
                return parts(h.stepLineStuck(line), h.stepLineStuckWhy, target.link === 'work' ? h.actWork : h.actOpen);
            case 'sent-old':
                return parts(h.stepSentOld(step.count), h.stepSentOldWhy, h.actAnswer);
            case 'decide':
                return parts(h.stepDecide(step.count), h.stepDecideWhy, h.actOpen);
            case 'queue-empty':
                return parts(h.stepQueueEmpty, h.stepQueueEmptyWhy, target.link === 'work' ? h.actWork : h.actResearch);
            case 'fix':
                return parts(h.stepFix(step.count), h.stepFixWhy, h.actFix);
            case 'verify-line':
                return parts(h.stepVerifyLine(step.count, line), h.stepVerifyLineWhy, h.actVerify);
            case 'check':
                return parts(h.stepCheck(step.count), h.stepCheckWhy, target.link ? h.actResearch : h.actOpen);
            case 'edge':
                return parts(h.stepEdge(step.count), h.stepEdgeWhy, h.actNewLine);
            case 'material':
                return parts(h.stepMaterial(step.count), h.stepMaterialWhy, h.actMaterials);
            case 'backup':
                return parts(h.stepBackup(step.n ?? 0), h.stepBackupWhy, h.stepBackupAct);
            case 'errors': {
                // The kinds of the first errors, as the Data issues name them.
                const kinds = [...new Set(this.healthErrorsShown(r.result, r.data, r.treeId, healthScopePeople(r.report.scope, r.data)).issues
                    .filter(i => i.severity === 'error').map(i => translateValidationType(i.type)))];
                return parts(h.stepErrors(step.count), kinds.slice(0, 2).join('; '), h.stepErrorsAct);
            }
            case 'noSource':
                return parts(h.stepNoSource(step.count), h.stepNoSourceWhy, h.stepNoSourceAct);
            case 'ancestors': {
                const root = r.rootId ? r.data.persons[r.rootId] : undefined;
                const name = root ? shownNameOrEmpty(root) || '' : '';
                const gen = capitalize(ancestorGenerationLabel(step.n ?? 1, lang()));
                return parts(h.stepAncestors(gen, name, (step.of ?? 0) - step.count, step.of ?? 0), h.stepAncestorsWhy, h.stepAncestorsAct);
            }
            case 'places':
                return parts(h.stepPlaces(step.count), h.stepPlacesWhy, h.stepPlacesAct);
            case 'parts':
                return parts(h.stepParts(step.count), h.stepPartsWhy(step.count - 1), h.stepPartsAct);
        }
    },

    /** Built-in checks (P7): source · state · where to go. */
    healthBuiltinsHtml(r: HealthRun): string {
        const h = strings.health;
        const t = strings.treeOverview;
        const esc = (s: string): string => this.escapeHtml(s);
        const rows = r.report.sources.map(src => {
            const { label, value, go } = this.healthSourceRow(r, src);
            return `<div data-src="${src.id}"><span class="kst-src-n">${esc(label)}</span><span class="kst-src-v">${value}</span>
                <span class="kst-src-go">${go}</span></div>`;
        }).join('');
        void t;
        // Rows a research would add, and why they are not here (§9; the card: hidden until the bridge sends them).
        // Off (spec 172 §7): no sentence, the mark by the title says it and the rows come in place once it runs.
        const why = r.report.research ? ''
            : !r.research ? h.builtinsMore
            : r.researchPart === 'old' ? h.builtinsWhyOld : '';
        return `<div class="kst-src">${rows}${this.healthResearchRowsHtml(r)}</div>${why ? `<p class="kst-muted kst-src-why">${esc(why)}</p>` : ''}`;
    },

    /** The research's own rows of the built-in checks (`data-src="r-…"`), '' without them. */
    healthResearchRowsHtml(r: HealthRun): string {
        const h = strings.health;
        const esc = (s: string): string => this.escapeHtml(s);
        const narrow = r.report.scope.kind !== 'tree';
        return (r.report.research?.rows ?? []).map(row => {
            const { label, value } = this.healthResearchRow(row);
            const whole = narrow && row.wholeTree ? ` <span class="kst-scope">${esc(h.srcWholeTree)}</span>` : '';
            return `<div data-src="r-${row.id}" data-state="${row.state}"><span class="kst-src-n">${esc(label)}${whole}</span>
                <span class="kst-src-v">${esc(value)}</span><span class="kst-src-go"><span class="kst-faint">–</span></span></div>`;
        }).join('');
    },

    /**
     * The research came up while the report is open (spec 172 §7, M6): only its part runs — its own rows asked
     * (`GET /health/builtin`) and put in place with its steps; the built-in check is not run again. A kept or
     * older report stays as it was.
     */
    async healthResearchPartRun(r: HealthRun, o: { late?: boolean } = {}): Promise<void> {
        if (r.older || r.opts.reportId || !r.research) return;
        const part = healthResearchPart(r.treeId);
        const live = healthBridgeOf(r.treeId);
        const personRef = r.report.scope.kind === 'person' ? researchPersonRef(r.data.persons[r.report.scope.id as PersonId]?.refn) : null;
        const param = healthBuiltinScopeParam(r.report.scope, personRef);
        const builtin = part === 'ok' && live && param && !r.report.research
            ? await fetchResearchHealthBuiltin(live.base, param, o.late ? HEALTH_BUILTIN_LATE_MS : undefined) : null;
        if (run !== r || !overlayEl()) return;
        // The rows read again beside an AI check asked: none still, the report stays as it is.
        if (o.late && !builtin) return;
        r.researchPart = part === 'ok' && param && !r.report.research && !builtin ? 'off' : part;
        if (builtin) {
            const report: HealthReport = { ...r.report, research: { at: builtin.at, rows: researchHealthRows(builtin, r.report.scope) } };
            r.report = setHealthSteps(report, builtin.steps);
            if (r.stored && r.active && TreeManager.getActiveTreeId() === r.treeId) DataManager.storeHealthReport(r.treeId as TreeId, report);
        }
        this.healthResearchPartRedraw(r);
    },

    /** The report's research part drawn again in place: its rows, steps, what holds the tree back, the counts. */
    healthResearchPartRedraw(r: HealthRun): void {
        const overlay = overlayEl();
        if (!overlay) return;
        const h = strings.health;
        const rep = r.report;
        const sec = (id: HealthSectionId): HTMLElement | null => overlay.querySelector<HTMLElement>(`[data-kst-sec="${id}"]`);
        const topic = (id: HealthSectionId, n: string): void => {
            const el = overlay.querySelector<HTMLElement>(`.stv-topic[data-kst-topic="${id}"] .stv-topic-n`);
            if (el) el.textContent = n;
        };
        const sum = (id: HealthSectionId, html: string): void => {
            const el = sec(id)?.querySelector<HTMLElement>('.tov-sum');
            if (el) el.innerHTML = html;
        };
        const esc = (s: string): string => this.escapeHtml(s);
        // Built-in checks: the research's rows added after the app's (the app's rows, their focus, stay).
        const src = sec('builtins')?.querySelector<HTMLElement>('.kst-src');
        if (src && !src.querySelector('[data-src^="r-"]')) src.insertAdjacentHTML('beforeend', this.healthResearchRowsHtml(r));
        if (rep.research) sec('builtins')?.querySelector('.kst-src-why')?.remove();
        const nSrc = rep.sources.length + (rep.research?.rows.length ?? 0);
        sum('builtins', esc(h.srcCount(nSrc)));
        topic('builtins', String(nSrc));
        // Suggested steps and what holds the tree back: the research's steps in their order, its buttons working.
        const steps = sec('steps')?.querySelector<HTMLElement>('.tov-sec-body');
        if (steps) steps.innerHTML = this.healthStepsHtml(r);
        sum('steps', rep.steps.length ? String(rep.steps.length) : esc(h.nothing));
        topic('steps', String(rep.steps.length));
        const holds = this.healthHoldsLines(r);
        const holdsBody = sec('holds')?.querySelector<HTMLElement>('.tov-sec-body');
        if (holdsBody) holdsBody.innerHTML = holds.length ? `<div class="kst-block">${holds.join('')}</div>` : `<p class="tov-muted">${esc(h.nothing)}</p>`;
        sum('holds', holds.length ? String(holds.length) : esc(h.nothing));
        topic('holds', String(holds.length));
        const lead = sec('summary')?.querySelector<HTMLElement>('.tov-sec-body');
        if (lead) lead.innerHTML = this.healthSummaryHtml(r);
        // AI findings: shown now the research runs (they load themselves).
        this.healthAiRedraw();
    },

    /** A research row's label and value (ZADANI_DEV 091 §2, the research's built-in rows). */
    healthResearchRow(row: ResearchHealthRow): { label: string; value: string } {
        const h = strings.health;
        const n = (k: string): number => row.n[k] ?? 0;
        switch (row.id) {
            case 'confirm': return { label: h.srcConfirm, value: h.srcConfirmValue(n('waiting')) };
            case 'waiting': return { label: h.srcWaiting, value: h.srcWaitingValue(n('sentOld'), n('tasksAudit')) };
            case 'lines': return { label: h.srcLines, value: h.srcLinesValue(n('lines'), n('stuck'), n('open'), n('parked')) };
            case 'fixes': return { label: h.srcFixes, value: h.srcFixesValue(n('fixes')) };
            case 'originals': return { label: h.srcOriginals, value: h.srcOriginalsValue(n('noPage'), n('noImage')) };
            case 'decide': return { label: h.srcDecide, value: h.srcDecideValue(n('decide')) };
            case 'edges': return { label: h.srcEdges, value: h.srcEdgesValue(n('unsearched')) };
            case 'material': return { label: h.srcMaterial, value: h.srcMaterialValue(n('unsorted'), n('unlinked')) };
            case 'consistency': return { label: h.srcConsistency, value: h.srcConsistencyValue(n('errors'), n('warnings')) };
            case 'growth': return { label: h.srcGrowth, value: h.srcGrowthValue(n('persons'), n('facts'), n('sources')) };
        }
    },

    healthSourceRow(r: HealthRun, src: HealthSource): { label: string; value: string; go: string } {
        const h = strings.health;
        const t = strings.treeOverview;
        const esc = (s: string): string => this.escapeHtml(s);
        const link = (what: string, label: string): string => `<button type="button" class="tov-link" data-kst="src" data-go="${what}">${esc(label)}</button>`;
        const faint = '<span class="kst-faint">–</span>';
        switch (src.id) {
            case 'errors': {
                const c = r.report.errors;
                const text = c.errors + c.warnings + c.traces === 0 ? h.nothingToCheck : h.srcErrorsValue(validationSummaryText(c).replace(/\.$/, ''));
                return { label: h.secErrors, value: esc(text), go: `<button type="button" class="tov-link" data-kst="goto" data-sec="errors">${esc(h.linkErrors)}</button>` };
            }
            case 'evidence':
                return { label: h.srcEvidence, value: esc(h.srcEvidenceValue(src.count ?? 0, src.of ?? 0)), go: link('quality', h.linkQuality) };
            case 'structure': {
                const unions = Object.keys(r.data.partnerships).length;
                const parts = src.count ?? 1;
                const value = parts > 1 ? `${t.unions(unions)} · ${t.qualityParts(parts)}` : `${t.unions(unions)}. ${t.allConnected}`;
                return { label: h.srcStructure, value: esc(value), go: link('quality', h.linkQuality) };
            }
            case 'safety': {
                const value = src.state === 'unknown' ? h.srcSafetyUnknown
                    : src.at ? h.srcSafetySaved(healthDay(src.at, lang())) : h.srcSafetyNever;
                return { label: h.srcSafety, value: esc(value), go: faint };
            }
            case 'ancestors': {
                if (src.state === 'unknown' || !r.rootId) return { label: h.srcAncestors, value: esc(h.srcAncestorsNone), go: faint };
                const name = esc(shownNameOrEmpty(r.data.persons[r.rootId]) || '');
                const person = `<button type="button" class="tov-link kst-name" data-kst="person" data-id="${esc(r.rootId)}">${name}</button>`;
                const value = src.state === 'ok'
                    ? esc(h.srcAncestorsFull('\u0000')).replace('\u0000', person)
                    : esc(h.srcAncestorsValue('\u0000', ancestorGenerationLabel(src.n ?? 1, lang()), src.count ?? 0, src.of ?? 0)).replace('\u0000', person);
                return { label: h.srcAncestors, value, go: link('ancestors', h.linkAncestors) };
            }
            case 'places':
                return {
                    label: h.srcPlaces,
                    value: esc(src.state === 'ok' ? h.srcPlacesOk : h.stepPlaces(src.count ?? 0)),
                    go: r.active && src.state === 'found' ? link('places', h.linkPlaces) : faint,
                };
            case 'houses':
                // The findings are in Data issues (spec 145 T9): the link goes there.
                return {
                    label: h.srcHouses,
                    value: esc(src.state === 'found' ? h.srcHousesValue(src.count ?? 0, src.traces ?? 0) : h.srcHousesOk),
                    go: src.state === 'found'
                        ? `<button type="button" class="tov-link" data-kst="goto" data-sec="errors">${esc(h.linkErrors)}</button>` : faint,
                };
        }
    },

    /** Since the last check (P2): only against a report of the same scope. */
    healthCompareParts(r: HealthRun): { sum: string; html: string } {
        const h = strings.health;
        const esc = (s: string): string => this.escapeHtml(s);
        if (!r.previous) return { sum: '', html: `<p class="kst-muted">${esc(h.firstCheck)}</p>` };
        const day = healthDay(r.previous.at, lang());
        const d = compareReports(r.previous, r.report);
        const b = r.previous.errors, a = r.report.errors;
        const what: string[] = [];
        if (d.errors) what.push(h.compareErrors(b.errors, a.errors));
        if (d.warnings) what.push(h.compareWarnings(b.warnings, a.warnings));
        if (d.traces) what.push(h.compareTraces(b.traces, a.traces));
        if (d.newSteps.length) what.push(h.compareStepsNew(d.newSteps.length));
        if (d.goneSteps.length) what.push(h.compareStepsGone(d.goneSteps.length));
        return { sum: esc(day), html: `<p class="kst-muted">${esc(h.compareLine(day, what.length ? what.join(' · ') : h.compareSame))}</p>` };
    },

    /** Open a section (when collapsed) and bring it, or `target` inside it, to the top. */
    scrollTreeHealthTo(section: HealthSectionId, target: HTMLElement | null = null): void {
        const overlay = overlayEl();
        const sec = overlay?.querySelector<HTMLElement>(`[data-kst-sec="${section}"]`);
        if (!overlay || !sec) return;
        this.setTreeHealthSection(section, true);
        for (const b of overlay.querySelectorAll<HTMLElement>('.stv-topic')) {
            if (b.dataset.kstTopic === section) b.setAttribute('aria-current', 'true');
            else b.removeAttribute('aria-current');
        }
        requestAnimationFrame(() => (target ?? sec).scrollIntoView({ block: 'start' }));
    },

    setTreeHealthSection(section: HealthSectionId, open: boolean): void {
        const sec = overlayEl()?.querySelector<HTMLElement>(`[data-kst-sec="${section}"]`);
        const head = sec?.querySelector<HTMLElement>('.tov-sec-head');
        const body = sec?.querySelector<HTMLElement>('.tov-sec-body');
        if (!head || !body) return;
        head.setAttribute('aria-expanded', String(open));
        const chev = head.querySelector('.tov-chev');
        if (chev) chev.textContent = open ? '▾' : '▸';
        body.hidden = !open;
        const closed = readClosed();
        if (open) closed.delete(section); else closed.add(section);
        writeClosed(closed);
    },

    wireTreeHealth(overlay: HTMLElement): void {
        overlay.addEventListener('mousedown', (e) => {
            if (e.target === overlay) this.closeTreeHealthReport();
        });
        overlay.addEventListener('click', (e) => {
            const aiEl = (e.target as HTMLElement).closest<HTMLElement>('[data-kai]');
            if (aiEl && overlay.contains(aiEl) && run && this.healthAiClick(run, aiEl)) return;
            const el = (e.target as HTMLElement).closest<HTMLElement>('[data-kst]');
            if (!el || !overlay.contains(el)) return;
            const r = run;
            if (!r) return;
            switch (el.dataset.kst) {
                case 'close':
                    this.closeTreeHealthReport();
                    return;
                case 'print':
                    // The protected document of "Save HTML" on paper (spec 151, O2), every section open.
                    this.printHealthReport(r);
                    return;
                case 'again':
                    this.healthCheckAgain(r);
                    return;
                case 'check':
                    // "Check…" (§3): the choice, the open report's scope chosen.
                    this.healthCheckAgain(r);
                    return;
                case 'rep': {
                    // A report of the list (§3): opened in the window's place; the open one, on a phone, shown again.
                    const id = el.dataset.id ?? '';
                    if (id === r.report.id) { this.setHealthPhoneView(r, 'report'); return; }
                    void this.openTreeHealthReport({
                        treeId: r.treeId, reportId: id, phoneView: 'report', ...(r.opts.onClose ? { onClose: r.opts.onClose } : {}),
                        ...(r.opts.parentDialogId ? { parentDialogId: r.opts.parentDialogId } : {}),
                    });
                    return;
                }
                case 'reps-filter':
                    reportsFilter = (REPORTS_FILTERS as readonly string[]).includes(el.dataset.f ?? '') ? el.dataset.f as HealthReportsFilter : 'all';
                    this.healthReportsRedraw();
                    return;
                case 'back':
                    this.setHealthPhoneView(r, 'list');
                    return;
                case 'current': {
                    // "Open the current one" (§6): the newest report of the same scope.
                    const now = healthReportsOf(r).find(x => sameScope(x.scope, r.report.scope));
                    if (now && now.id !== r.report.id) void this.openTreeHealthReport({ treeId: r.treeId, reportId: now.id, ...(r.opts.parentDialogId ? { parentDialogId: r.opts.parentDialogId } : {}) });
                    return;
                }
                case 'tree-report': {
                    // "Whole-tree report ›" (§6, D2): the newest report of the whole tree, else the choice with the tree.
                    const tree = healthReportsOf(r).find(x => x.scope.kind === 'tree');
                    const parent = r.opts.parentDialogId ? { parentDialogId: r.opts.parentDialogId } : {};
                    if (tree) void this.openTreeHealthReport({ treeId: r.treeId, reportId: tree.id, ...parent });
                    else if (!r.browse) this.openTreeHealthDialog({ treeId: r.treeId, scope: { kind: 'tree' }, ...parent });
                    return;
                }
                case 'save':
                    this.saveHealthReportHtml(r);
                    return;
                case 'more':
                    this.openHealthMoreSheet(r);
                    return;
                case 'topic':
                    this.scrollTreeHealthTo(el.dataset.kstTopic as HealthSectionId);
                    return;
                case 'goto':
                    this.scrollTreeHealthTo(el.dataset.sec as HealthSectionId);
                    return;
                case 'sec': {
                    const id = el.dataset.sec as HealthSectionId;
                    this.setTreeHealthSection(id, el.getAttribute('aria-expanded') !== 'true');
                    return;
                }
                case 'more-steps': {
                    r.stepsAll = true;
                    const body = overlay.querySelector<HTMLElement>('[data-kst-sec="steps"] .tov-sec-body');
                    if (body) body.innerHTML = this.healthStepsHtml(r);
                    return;
                }
                case 'step': {
                    const step = r.report.steps[Number(el.dataset.i)];
                    if (step && !r.older) void this.runHealthStep(r, step.kind, step);
                    return;
                }
                case 'src':
                    void this.runHealthSource(r, el.dataset.go ?? '');
                    return;
                case 'person':
                    void this.focusPersonFromHealth(r.treeId, el.dataset.id ?? '');
                    return;
            }
        });
    },

    /** A step's button (§5). Whatever leaves the report opens the checked tree first. */
    async runHealthStep(r: HealthRun, kind: HealthStep['kind'], step?: HealthStep): Promise<void> {
        if (RESEARCH_KINDS.has(kind)) {
            await this.runHealthResearchStep(r, step ?? r.report.steps.find(s => s.kind === kind) ?? null);
            return;
        }
        switch (kind) {
            case 'errors':
                this.scrollTreeHealthTo('errors');
                return;
            case 'backup':
                if (!(await this.healthOpenTree(r))) return;
                this.closeTreeHealthReport(false);
                this.saveTreeCopy();
                return;
            case 'noSource': {
                if (!(await this.healthOpenTree(r))) return;
                const opts = r.opts;
                const people = healthScopePeople(r.report.scope, r.data);
                const ids = (data: StromData): PersonId[] => evidenceIds(data, 'noSource', null).filter(id => !people || people.has(id));
                this.closeTreeHealthReport(false);
                if (this.isTreeOverviewOpen()) this.closeTreeOverview();
                this.highlightGroup({
                    kind: 'noSource', cite: true, title: strings.treeOverview.hlNoSource,
                    personIds: ids(DataManager.getData()), recount: () => ids(DataManager.getData()),
                    returnTo: () => void this.openTreeHealthReport({ ...opts, section: 'steps', focus: undefined, quietWhenClean: false }),
                    returnLabel: strings.health.title,
                });
                return;
            }
            case 'ancestors':
                await this.runHealthSource(r, 'ancestors');
                return;
            case 'places':
                await this.runHealthSource(r, 'places');
                return;
            case 'parts':
                void this.showSplitDialog(r.treeId, HEALTH_OVERLAY_ID);
                return;
        }
    },

    /** A research step's button (§5, K6.1–K6.8): the research running and the tree open. */
    async runHealthResearchStep(r: HealthRun, step: HealthStep | null): Promise<void> {
        if (!step || r.researchPart !== 'ok') return;
        if (!(await this.healthOpenTree(r))) return;
        const target = researchStepTarget(step.action);
        const lineId = actionLine(step.action) ?? (target.params.research || null);
        const lineName = step.subject ?? lineId ?? '';
        if (target.link) {
            const params: Record<string, string> = {};
            if (target.params.research) params.research = target.params.research;
            const url = this.activeResearchLink(target.link, params);
            if (url) void this.launchResearchLink(url, researchLinkMark(target.link) === 'agent' ? 'agent' : 'terminal');
            return;
        }
        this.closeTreeHealthReport(false);
        if (this.isTreeOverviewOpen()) this.closeTreeOverview();
        switch (target.app) {
            case 'waiting':
                if (lineId) this.openWaitingScope({ kind: 'line', id: lineId, name: lineName });
                else this.openResearchOverview({ showWaiting: true });
                return;
            case 'fixes':
                this.showResearchFixesDialog();
                return;
            case 'verify':
                this.showVerifyBulkDialog();
                return;
            case 'materials':
                this.openMaterials(target.params.batch ? { batch: target.params.batch, group: 'batch' } : {});
                return;
            case 'new-line':
                this.openDirectionForm({ mode: 'new', ...(target.params.person ? { person: target.params.person } : {}) });
                return;
        }
    },

    /** A built-in row's link: the Tree overview's section, the places. */
    async runHealthSource(r: HealthRun, go: string): Promise<void> {
        if (go === 'quality' || go === 'ancestors') {
            this.closeTreeHealthReport(false);
            await this.showTreeOverview(r.treeId, { section: go, scroll: true });
            return;
        }
        if (go === 'places') {
            if (!(await this.healthOpenTree(r))) return;
            this.showPlacesManager(undefined, HEALTH_OVERLAY_ID, 'tree', { unplaced: true });
        }
    },

    /** The checked tree open in the app (a report of another tree switches to it). False when it did not open. */
    async healthOpenTree(r: HealthRun): Promise<boolean> {
        if (TreeManager.getActiveTreeId() === r.treeId && !DataManager.isViewMode()) return true;
        this.closeTreeHealthReport(false);
        await this.switchToTree(r.treeId as TreeId);
        return TreeManager.getActiveTreeId() === r.treeId;
    },
});
