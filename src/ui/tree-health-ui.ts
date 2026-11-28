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
import { validateTreeData, validationCounts, translateValidationType, type ValidationResult } from '../validation.js';
import { computeEvidenceGaps } from '../stats.js';
import { findComponents } from '../components.js';
import { collectPlaces } from '../places.js';
import { ancestorGenerations, ancestorGenerationLabel } from '../tree-overview.js';
import { hasUnsavedChanges } from '../file-copy.js';
import { formatDateTime } from '../format.js';
import { shownNameOrEmpty } from '../person-name.js';
import {
    buildBuiltinReport, compareReports, healthSummary, sameScope, HEALTH_STEPS_SHOWN,
    type BuiltinFacts, type HealthReport, type HealthScope, type HealthSource, type HealthStep,
} from '../tree-health.js';
import { uiModule } from './module.js';
import { runBusy, activatedElement, nextPaint } from './busy.js';
import { shownCount } from './file-pick.js';
import { evidenceIds } from './evidence-ui.js';
import {
    CHECK_SHOWN_AT_ONCE, HEALTH_ERRORS_ID, validationSummaryText,
    type HealthErrorsFilter, type HealthErrorsOptions,
} from './tree-health-errors-ui.js';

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
}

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
}

let run: HealthRun | null = null;
let returnFocus: HTMLElement | null = null;

const OPEN_KEY = 'strom.health.open';
const DAY_MS = 24 * 60 * 60 * 1000;

const overlayEl = (): HTMLElement | null => document.getElementById(HEALTH_OVERLAY_ID);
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

/** "21. 11." / "21 Nov" / "21.11." — the year too when it is not this one. */
export function healthDay(iso: string, language: Language, now = new Date()): string {
    const d = new Date(iso);
    const year = d.getFullYear() !== now.getFullYear();
    if (language === 'en') {
        return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) }).format(d);
    }
    const dm = language === 'cs' ? `${d.getDate()}. ${d.getMonth() + 1}.` : `${d.getDate()}.${d.getMonth() + 1}.`;
    return year ? `${dm}${language === 'cs' ? ' ' : ''}${d.getFullYear()}` : dm;
}

const realPerson = (data: StromData, id: string | null | undefined): Person | null => {
    const p = id ? data.persons[id as PersonId] : undefined;
    return p && !p.isPlaceholder ? p : null;
};

/** The person whose ancestors the report counts: the one in focus, for a tree not open its start person. */
function rootOf(data: StromData, active: boolean): PersonId | null {
    if (active) {
        const focus = realPerson(data, TreeRenderer.getFocusPersonId());
        if (focus) return focus.id;
    }
    const setting = data.defaultPersonId;
    const chosen = setting === LAST_FOCUSED ? data.lastFocusPersonId : setting;
    return realPerson(data, chosen)?.id ?? Object.values(data.persons).find(p => !p.isPlaceholder)?.id ?? null;
}

/** The people of a narrower scope (null: the whole tree). */
function scopePeople(scope: HealthScope): ReadonlySet<string> | null {
    if (scope.kind === 'import') return scope.personIds ? new Set(scope.personIds) : null;
    if (scope.kind === 'person') return new Set([scope.id]);
    return null;
}

export const treeHealthMethods = uiModule({
    /**
     * Open the tree check's report (§4): the built-in checks run now and the
     * report is kept with the tree. `opts.section` opens and scrolls to one
     * section (the Data issues for every former entry of the validation).
     */
    async openTreeHealthReport(opts: HealthReportOptions = {}): Promise<void> {
        const treeId = opts.treeId ?? TreeManager.getActiveTreeId();
        if (!treeId) return;
        const meta = TreeManager.getTreeMetadata(treeId as TreeId);
        if (!meta) return;
        const scope: HealthScope = opts.scope ?? { kind: 'tree' };
        // §3: one computation over the tree; the element of the click says it first
        // ("Checking 2,400 people…"), at once for a large tree (timers do not run while it computes).
        // After an import there is no button of the check (the import's own button is gone with its dialog).
        const el = opts.quietWhenClean ? null : activatedElement();
        const check = async (): Promise<{ data: StromData; result: ValidationResult } | null> => {
            const data = await this.healthTreeData(treeId);
            if (!data) return null;
            if (el) await nextPaint();
            return { data, result: validateTreeData(data) };
        };
        const n = meta.personCount;
        const checked = el && el.isConnected
            ? await runBusy(el, check, { heavy: n >= CHECK_SHOWN_AT_ONCE ? 'now' : true, label: strings.busy.checkingPeople(n, shownCount(n)) })
            : await check();
        if (!checked) return;
        const { data, result } = checked;
        const active = !DataManager.isViewMode() && TreeManager.getActiveTreeId() === treeId;
        const rootId = rootOf(data, active);
        const facts = this.healthFacts(treeId, data, result, scope, rootId);
        const previous = (data.healthReports ?? []).find(r => sameScope(r.scope, scope)) ?? null;
        const report = buildBuiltinReport(facts, scope, new Date());
        const stored = active && DataManager.storeHealthReport(treeId as TreeId, report);

        // After an import that brought nothing to review: a toast, the report a click away (D1).
        const e = report.errors;
        if (opts.quietWhenClean && e.errors + e.warnings + e.traces === 0) {
            this.showToast(strings.health.importClean, 8000, {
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
        if (host) {
            this.renderHealthErrors(host, treeId, data, result, {
                filter: opts.filter, focus: opts.focus, personIds: scope.kind === 'import' ? scope.personIds : undefined,
            });
        }
        const section = opts.focus ? 'errors' : opts.section;
        if (section) this.scrollTreeHealthTo(section, opts.focus ? this.healthErrorsTarget(opts) : null);
        else overlay.querySelector<HTMLElement>('.stv-close')?.focus({ preventScroll: true });
    },

    /** The facts of the built-in report (each source counted once, on the checked data). */
    healthFacts(treeId: string, data: StromData, result: ValidationResult, scope: HealthScope, rootId: PersonId | null): BuiltinFacts {
        const people = scopePeople(scope);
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
        const placesUnplaced = [...collectPlaces(data).keys()].filter(k => !geos[k]).length;
        return { persons: persons.length, errors: counts, noSource, parts, backup, ancestors, placesUnplaced };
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
        if (!overlay) return;
        overlay.remove();
        this.endHealthErrors();
        this.dialogStack = this.dialogStack.filter(id => id !== HEALTH_OVERLAY_ID);
        if (!replaced) closing?.opts.onClose?.(toParent);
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
        const people = scopePeople(run.report.scope);
        const counts = validationCounts(this.healthErrorsShown(result, data, treeId, people).issues);
        const total = counts.errors + counts.warnings + counts.traces;
        const overlay = overlayEl();
        const n = overlay?.querySelector<HTMLElement>('.stv-topic[data-kst-topic="errors"] .stv-topic-n');
        if (n) n.textContent = String(total);
        const sum = overlay?.querySelector<HTMLElement>('[data-kst-sec="errors"] .tov-sum');
        if (sum) sum.innerHTML = this.healthErrorsSum(counts);
    },

    /** The Data issues' line in a section's head: "2 errors, 7 to check" or "Nothing.". */
    healthErrorsSum(c: { errors: number; warnings: number; traces: number }): string {
        const esc = (s: string): string => this.escapeHtml(s);
        const t = strings.treeOverview;
        if (c.errors + c.warnings + c.traces === 0) return esc(strings.health.nothing);
        const parts: string[] = [];
        if (c.errors > 0) parts.push(`<span class="tov-sum-err">${esc(t.countErrors(c.errors))}</span>`);
        if (c.warnings > 0) parts.push(esc(t.countWarnings(c.warnings)));
        if (c.traces > 0) parts.push(esc(strings.treeManager.overviewLeads(c.traces)));
        return parts.join(', ');
    },

    /** The window: head, the sections' column, the sections, the footer. */
    healthShellHtml(r: HealthRun): string {
        const h = strings.health;
        const esc = (s: string): string => this.escapeHtml(s);
        const rep = r.report;
        const scope = rep.scope.kind === 'import'
            ? (rep.scope.merge ? h.scopeMerge : h.scopeImport)
            : rep.scope.kind === 'person' ? shownNameOrEmpty(r.data.persons[rep.scope.id as PersonId]) || h.scopeTree
            : h.scopeTree;
        const sub = [r.treeName, scope, formatDateTime(Date.parse(rep.at), lang()), rep.ai.length ? h.withAi(rep.ai.join(', ')) : h.builtinOnly];
        const closed = readClosed();
        const want = r.opts.focus ? 'errors' : r.opts.section;
        const counts = rep.errors;
        const errTotal = counts.errors + counts.warnings + counts.traces;
        const holds = this.healthHoldsLines(r);
        const topicN: Record<HealthSectionId, string> = {
            summary: '', holds: String(holds.length), steps: String(rep.steps.length), errors: String(errTotal),
            findings: '–', builtins: String(rep.sources.length), compare: '',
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
            holds: {
                sum: holds.length ? String(holds.length) : esc(h.nothing),
                html: holds.length ? `<div class="kst-block">${holds.join('')}</div>` : `<p class="tov-muted">${esc(h.nothing)}</p>`,
            },
            steps: { sum: rep.steps.length ? String(rep.steps.length) : esc(h.nothing), html: this.healthStepsHtml(r) },
            errors: {
                sum: this.healthErrorsSum(counts),
                html: `<div id="${HEALTH_ERRORS_ID}" class="validation-content kst-errors"></div>`,
            },
            findings: { sum: esc(h.nothing), html: this.healthFindingsHtml(r) },
            builtins: { sum: esc(h.srcCount(rep.sources.length)), html: this.healthBuiltinsHtml(r) },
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
        const foot = r.stored
            ? `${h.footStored} · ${r.previous ? h.footPrevious(healthDay(r.previous.at, lang())) : h.footNoPrevious}`
            : h.footNotStored;
        const back = r.opts.parentDialogId === 'merge-modal' || (rep.scope.kind === 'import' && rep.scope.merge && r.opts.parentDialogId)
            ? `<button type="button" class="stv-btn" data-kst="close">${esc(h.backToMerge)}</button>` : '';
        return `<div class="modal stv kst" role="dialog" aria-modal="true" aria-labelledby="kst-title">
            <header class="stv-head">
                <div class="stv-titlebar">
                    <h2 class="stv-title" id="kst-title">${esc(h.title)}</h2>
                    <div class="kst-head-acts">
                        <button type="button" class="stv-btn kst-print" data-kst="print">${esc(h.print)}</button>
                        <button type="button" class="stv-btn" data-kst="again">${esc(h.checkAgain)}</button>
                    </div>
                    <button type="button" class="stv-close" data-kst="close" aria-label="${esc(h.closeLabel)}">&times;</button>
                </div>
                <p class="kst-sub">${sub.map(esc).join(' · ')}</p>
            </header>
            <div class="stv-body">
                <nav class="stv-topics" aria-label="${esc(h.sectionsLabel)}">
                    <div class="stv-group" role="presentation">${esc(h.sectionsLabel)}</div>${topics}</nav>
                <div class="kst-main">${r.readOnly ? `<p class="kst-muted kst-ro">${esc(h.readOnly)}</p>` : ''}${sections}</div>
            </div>
            <footer class="stv-foot">
                <span class="stv-foot-what">${esc(foot)}</span>
                ${back}
                <button type="button" class="primary stv-foot-close" data-kst="close">${esc(h.close)}</button>
            </footer>
        </div>`;
    },

    /** Summary: the sentence and the counts. */
    healthSummaryHtml(r: HealthRun): string {
        const h = strings.health;
        const esc = (s: string): string => this.escapeHtml(s);
        const s = healthSummary(r.report);
        const lead = s.kind === 'clean' ? h.summaryClean : s.kind === 'steps' ? h.summarySteps(s.steps) : h.summaryCheckOnly;
        const c = r.report.errors;
        return `<p class="kst-lead">${esc(lead)}</p>
            <div class="kst-nums"><span>${esc(h.secSteps)} <span class="kst-cnt">${r.report.steps.length}</span></span>
            <span>${esc(h.secErrors)} <span class="kst-cnt">${c.errors + c.warnings + c.traces}</span></span></div>`;
    },

    /** What holds the tree back, by the built-in checks: the families not connected with it. */
    healthHoldsLines(r: HealthRun): string[] {
        const h = strings.health;
        const esc = (s: string): string => this.escapeHtml(s);
        const parts = r.report.sources.find(s => s.id === 'structure');
        if (!parts || parts.state !== 'found') return [];
        return [`<div class="kst-line"><span class="kst-line-t">${esc(h.holdsParts((parts.count ?? 1) - 1))}</span>
            <button type="button" class="tov-link" data-kst="goto" data-sec="builtins">${esc(h.linkStructure)}</button></div>`];
    },

    /** Suggested steps (§5): the first ten, the rest behind "and n more steps ›". */
    healthStepsHtml(r: HealthRun): string {
        const h = strings.health;
        const esc = (s: string): string => this.escapeHtml(s);
        const steps = r.report.steps;
        if (!steps.length) return `<p class="tov-muted">${esc(h.nothing)}</p>`;
        const shown = r.stepsAll ? steps : steps.slice(0, HEALTH_STEPS_SHOWN);
        const rows = shown.map((step, i) => {
            const { title, why, act, changes } = this.healthStepParts(r, step);
            const off = changes && r.readOnly;
            return `<div class="kst-step" data-step="${step.kind}"><span class="kst-step-n">${i + 1}</span>
                <div class="kst-step-text"><span class="kst-step-t">${esc(title)}</span>${why ? `<span class="kst-step-why">${esc(why)}</span>` : ''}</div>
                <div class="kst-step-act"><button type="button" class="tov-btn${off ? ' is-disabled' : ''}" data-kst="step" data-kind="${step.kind}"
                    ${off ? 'disabled aria-disabled="true"' : ''}>${esc(act)}</button></div></div>`;
        }).join('');
        const more = steps.length > shown.length
            ? `<button type="button" class="tov-link kst-more" data-kst="more-steps">${esc(h.moreSteps(steps.length - shown.length))}</button>` : '';
        return `<div class="kst-steps">${rows}</div>${more}`;
    },

    /** A step's sentence, its "why", its button and whether it changes the tree. */
    healthStepParts(r: HealthRun, step: HealthStep): { title: string; why: string; act: string; changes: boolean } {
        const h = strings.health;
        switch (step.kind) {
            case 'backup':
                return { title: h.stepBackup(step.n ?? 0), why: h.stepBackupWhy, act: h.stepBackupAct, changes: false };
            case 'errors': {
                // The kinds of the first errors, as the Data issues name them.
                const kinds = [...new Set(this.healthErrorsShown(r.result, r.data, r.treeId, scopePeople(r.report.scope)).issues
                    .filter(i => i.severity === 'error').map(i => translateValidationType(i.type)))];
                return { title: h.stepErrors(step.count), why: kinds.slice(0, 2).join('; '), act: h.stepErrorsAct, changes: false };
            }
            case 'noSource':
                return { title: h.stepNoSource(step.count), why: h.stepNoSourceWhy, act: h.stepNoSourceAct, changes: false };
            case 'ancestors': {
                const name = shownNameOrEmpty(r.data.persons[r.rootId as PersonId]) || '';
                const gen = capitalize(ancestorGenerationLabel(step.n ?? 1, lang()));
                return { title: h.stepAncestors(gen, name, (step.of ?? 0) - step.count, step.of ?? 0), why: h.stepAncestorsWhy, act: h.stepAncestorsAct, changes: false };
            }
            case 'places':
                return { title: h.stepPlaces(step.count), why: h.stepPlacesWhy, act: h.stepPlacesAct, changes: true };
            case 'parts':
                return { title: h.stepParts(step.count), why: h.stepPartsWhy(step.count - 1), act: h.stepPartsAct, changes: true };
        }
    },

    /** AI findings: none without a research that sends them (§9). */
    healthFindingsHtml(r: HealthRun): string {
        const h = strings.health;
        const esc = (s: string): string => this.escapeHtml(s);
        const why = r.report.scope.kind === 'import' && r.research ? h.importAiNote
            : r.research ? h.findingsOldResearch : h.findingsNoResearch;
        return `<p class="tov-muted">${esc(h.nothing)} ${esc(why)}</p>`;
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
        return `<div class="kst-src">${rows}</div>`;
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
            const el = (e.target as HTMLElement).closest<HTMLElement>('[data-kst]');
            if (!el || !overlay.contains(el)) return;
            const r = run;
            if (!r) return;
            switch (el.dataset.kst) {
                case 'close':
                    this.closeTreeHealthReport();
                    return;
                case 'print': {
                    // The report alone on paper (every section open), not the app under it.
                    document.body.classList.add('printing-health');
                    const done = (): void => {
                        document.body.classList.remove('printing-health');
                        window.removeEventListener('afterprint', done);
                    };
                    window.addEventListener('afterprint', done);
                    window.print();
                    return;
                }
                case 'again':
                    void this.openTreeHealthReport({ ...r.opts, quietWhenClean: false, section: undefined, focus: undefined });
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
                case 'step':
                    void this.runHealthStep(r, el.dataset.kind as HealthStep['kind']);
                    return;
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
    async runHealthStep(r: HealthRun, kind: HealthStep['kind']): Promise<void> {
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
                const people = scopePeople(r.report.scope);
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
