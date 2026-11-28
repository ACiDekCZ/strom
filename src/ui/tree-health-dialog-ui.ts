/**
 * The tree check's choice (spec 091 §2, ZADANI_DEV 091 §1–§2, §7–§8): the
 * dialog before a report — its scope (whole tree, a line of the research, a
 * person), the built-in checks it runs (always, no AI) and the state of the
 * AI checks (a later part, U4: here only why they are not offered). Also the
 * report's "Older reports ▾" list, its HTML file and the phone's "…" menu.
 */

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { strings, getCurrentLanguage } from '../strings.js';
import type { PersonId, StromData, TreeId } from '../types.js';
import { healthReportDays, healthScopePeople, type HealthReport, type HealthScope } from '../tree-health.js';
import { researchRunsHealthAi, RESEARCH_HEALTH_ROWS } from '../research-health.js';
import { researchLinkMark } from '../research-link.js';
import { shownNameOrEmpty } from '../person-name.js';
import { SettingsManager } from '../settings.js';
import { placeMenuVertically } from './menu-place.js';
import { normalizeModal } from './modal-skeleton.js';
import { HEALTH_ERRORS_ID } from './tree-health-errors-ui.js';
import { HEALTH_ERRORS_FILE_CSS, healthLivingNames } from '../tree-health-file.js';
import { researchActionLabel } from './research-open-mark.js';
import { directionPersonIds } from './research-directions-ui.js';
import { liveSession } from './research-ui.js';
import { uiModule } from './module.js';
import { HEALTH_OVERLAY_ID, healthResearchPart, type HealthRun } from './tree-health-ui.js';
import { hasNumberedHouse } from '../houses.js';

export const HEALTH_DIALOG_ID = 'tree-health-dlg';
const POP_ID = 'tree-health-pop';

export interface HealthDialogOptions {
    /** The tree to check (default: the open one). */
    treeId?: string;
    /** The scope chosen beforehand (a person's or a line's menu). */
    scope?: HealthScope;
    /** The dialog it was opened from (the Tree overview): the report goes back to it. */
    parentDialogId?: string;
}

interface DialogState {
    treeId: string;
    scope: HealthScope;
    opts: HealthDialogOptions;
    opener: HTMLElement | null;
}

let dlg: DialogState | null = null;

const esc = (s: string): string => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const phone = (): boolean => typeof matchMedia === 'function' && matchMedia('(max-width: 640px)').matches;

/** The research's lines of a tree, as its running research sends them (none: no research, not running). */
function treeLines(treeId: string): Array<{ id: string; name: string; state: string }> {
    const s = liveSession();
    if (!s || s.ended || s.treeId !== treeId) return [];
    return s.researches.filter(d => /^G\d+$/.test(d.id)).map(d => ({ id: d.id, name: d.name || d.id, state: d.state }));
}

/** A scope's words: "whole tree", "line Lhoták from Čapkov", a person's name, "What the import added". */
export function healthScopeLabel(scope: HealthScope, data: StromData | null): string {
    const h = strings.health;
    switch (scope.kind) {
        case 'tree': return h.scopeTree;
        case 'line': return h.scopeLine(scope.name ?? scope.id);
        case 'person': return (data && shownNameOrEmpty(data.persons[scope.id as PersonId])) || h.segPerson;
        case 'import': return scope.merge ? h.scopeMerge : h.scopeImport;
    }
}

/**
 * The report as one HTML file (§7): the window's sections as on paper, the styles inlined, living people
 * by the output settings (their names left out where the report names them, the counts stay).
 */
export function healthReportFileHtml(title: string, bodyHtml: string, css: string, lang: string): string {
    return `<!doctype html><html lang="${esc(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><style>${css}</style></head><body class="kst-file">${bodyHtml}</body></html>`;
}

/** Styles of the saved report (a reading page, no buttons), on its tokens; the Data issues section's own (091). */
const FILE_CSS = `:root{--kf-bg:#fbf8f2;--kf-ink:#2b2620;--kf-muted:#6b6257;--kf-faint:#8b8174;--kf-line:#eee5d6;--kf-rule:#ddd3c2;
--kf-error:#b3261e;--kf-warning:#b7791f;--kf-trace:#5b7a99}
@media(prefers-color-scheme:dark){:root{--kf-bg:#1e1b17;--kf-ink:#ece4d6;--kf-muted:#b5aa9a;--kf-faint:#9a8f80;--kf-line:#3a342c;--kf-rule:#4a4238;
--kf-error:#f28b82;--kf-warning:#e0b15a;--kf-trace:#8fb0d0}}
body{margin:0;padding:32px 20px;font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--kf-ink);background:var(--kf-bg)}
main{max-width:860px;margin:0 auto}h1{font-family:Georgia,serif;font-size:26px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px;padding-bottom:4px;border-bottom:1px solid var(--kf-rule)}
.sub,.kst-muted,.kst-step-why,.kst-src-v,.tov-muted,.kst-faint{color:var(--kf-muted)}.kst-step{display:grid;grid-template-columns:24px 1fr;gap:4px 10px;padding:8px 0;border-bottom:1px solid var(--kf-line)}
.kst-step-act,.kst-src-go,.tov-chev,button,.tov-disabled-hint{display:none!important}.kst-step-text{display:flex;flex-direction:column}.kst-step-t{font-weight:500}
.kst-src{display:grid;grid-template-columns:minmax(160px,240px) 1fr;column-gap:16px}.kst-src>div{display:contents}.kst-src>div>*{padding:6px 0;border-bottom:1px solid var(--kf-line)}
.kst-line{padding:6px 0;border-bottom:1px solid var(--kf-line)}.kst-scope{font-size:12px;color:var(--kf-faint)}.kst-nums{display:flex;gap:16px;color:var(--kf-muted)}
@media(max-width:640px){body{padding:20px 16px}main{overflow-wrap:anywhere}.kst-src{grid-template-columns:minmax(0,2fr) minmax(0,3fr)}}
${HEALTH_ERRORS_FILE_CSS}`;

export const treeHealthDialogMethods = uiModule({
    /** "Check the tree…" (§2): the scope and the checks, then "Create report". */
    openTreeHealthDialog(opts: HealthDialogOptions = {}): void {
        const treeId = opts.treeId ?? TreeManager.getActiveTreeId();
        if (!treeId || !TreeManager.getTreeMetadata(treeId as TreeId)) return;
        const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
        this.closeTreeHealthDialog(false);
        dlg = { treeId, scope: opts.scope ?? { kind: 'tree' }, opts, opener };
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active kst-dlg-overlay';
        overlay.id = HEALTH_DIALOG_ID;
        overlay.innerHTML = this.healthDialogHtml();
        document.body.appendChild(overlay);
        normalizeModal(overlay.querySelector('.modal') as HTMLElement);
        this.wireTreeHealthDialog(overlay);
        this.pushDialog(HEALTH_DIALOG_ID);
        overlay.querySelector<HTMLElement>('[data-kdlg="go"]')?.focus({ preventScroll: true });
    },

    closeTreeHealthDialog(restoreFocus = true): void {
        this.closeTreeHealthPop();
        const el = document.getElementById(HEALTH_DIALOG_ID);
        const opener = dlg?.opener ?? null;
        dlg = null;
        if (!el) return;
        el.remove();
        this.dialogStack = this.dialogStack.filter(id => id !== HEALTH_DIALOG_ID);
        if (restoreFocus && opener?.isConnected) opener.focus({ preventScroll: true });
    },

    healthDialogHtml(): string {
        const st = dlg!;
        const h = strings.health;
        const meta = TreeManager.getTreeMetadata(st.treeId as TreeId)!;
        const part = healthResearchPart(st.treeId);
        const active = TreeManager.getActiveTreeId() === st.treeId && !DataManager.isViewMode();
        const data = active ? DataManager.getData() : null;
        const lines = treeLines(st.treeId);
        const seg = (kind: HealthScope['kind'], label: string, more: boolean, disabled = false): string =>
            `<button type="button" class="sel-opt" data-sel-form="seg" data-kdlg="scope" data-scope="${kind}" aria-pressed="${st.scope.kind === kind}"
                ${disabled ? 'disabled aria-disabled="true"' : ''}><span>${esc(label)}</span>${more ? '<span class="scope-cv" aria-hidden="true">▾</span>' : ''}</button>`;
        const lineName = st.scope.kind === 'line' ? (st.scope.name ?? st.scope.id) : '';
        const personName = st.scope.kind === 'person' ? healthScopeLabel(st.scope, data) : '';
        // What an import or a merge added (D1): offered while the choice came from that report, to go back to it.
        const imported = st.opts.scope?.kind === 'import' ? st.opts.scope : null;
        const segs = [
            seg('tree', h.segTree, false),
            meta.research && lines.length ? seg('line', lineName || h.segLine, true) : '',
            seg('person', personName || h.segPerson, true, !active),
            imported ? seg('import', imported.merge ? h.scopeMerge : h.scopeImport, false) : '',
        ].join('');
        // The built-in checks it runs: the app's always, the research's while it sends them (`health`).
        // Houses (spec 145 T9): only in a tree with houses (one not open here is not read for it).
        const app = [strings.health.secErrors, h.srcEvidence, h.srcStructure, h.srcSafety, h.srcAncestors, h.srcPlaces,
            ...(data && hasNumberedHouse(data) ? [h.srcHouses] : [])];
        const researchRows: Record<typeof RESEARCH_HEALTH_ROWS[number], string> = {
            confirm: h.srcConfirm, waiting: h.srcWaiting, lines: h.srcLines, fixes: h.srcFixes, originals: h.srcOriginals,
            decide: h.srcDecide, edges: h.srcEdges, material: h.srcMaterial, consistency: h.srcConsistency, growth: h.srcGrowth,
        };
        const names = part === 'ok' ? [app[0], app[1], ...RESEARCH_HEALTH_ROWS.map(id => researchRows[id]), ...app.slice(2)] : app;
        const why = !meta.research ? h.builtinsMore : part === 'old' ? h.builtinsWhyOld : part === 'off' ? h.builtinsWhyOff : '';
        const builtins = `<section class="kst-sec" data-kdlg-sec="builtins">
                <div class="kst-sec-h"><h3 class="kst-sec-t">${esc(h.builtinsTitle)}</h3></div>
                <p class="kst-muted">${esc(h.builtinsNote)}</p>
                <div class="kst-builtins">${names.map(n => `<span>${esc(n)}</span>`).join('')}</div>
                ${why ? `<p class="kst-faint">${esc(why)}</p>` : ''}</section>`;
        // AI checks (U4): here only why there are none yet.
        const live = liveSession();
        const aiReady = part === 'ok' && researchRunsHealthAi(live?.features);
        const updateMark = researchLinkMark('update');
        const ai = aiReady ? '' : `<section class="kst-sec" data-kdlg-sec="ai">
                <div class="kst-sec-h"><h3 class="kst-sec-t">${esc(h.aiTitle)}</h3></div>
                ${!meta.research
                    ? `<p class="kst-muted">${esc(h.aiNoResearch)} <button type="button" class="tov-link" data-kdlg="what">${esc(h.aiWhatIs)}</button></p>`
                    : part === 'off'
                        ? `<p class="kst-muted">${esc(phone() ? h.aiPhone : h.aiOff)}</p>`
                        : `<p class="kst-muted">${esc(h.aiOld)}</p>${active
                            ? `<p><button type="button" class="tov-link" data-kdlg="update"><span>${researchActionLabel(h.aiUpdate, updateMark)}</span></button></p>` : ''}`}
            </section>`;
        const people = h.dlgPersons(meta.personCount);
        return `<div class="modal modal--lg kst-dlg" role="dialog" aria-modal="true" aria-labelledby="kst-dlg-title">
            <div class="modal-header">
                <h2 id="kst-dlg-title">${esc(h.title)}</h2>
                <button type="button" class="close-btn" data-kdlg="cancel" aria-label="${esc(h.cancel)}">&times;</button>
            </div>
            <div class="modal-content">
                <p class="kst-muted kst-dlg-sub">${esc(h.dlgSub(meta.name, people, !!meta.research))}</p>
                <div class="kst-scope-row"><span class="kst-sec-t">${esc(h.scopeLabel)}</span>
                    <div class="sel-seg kst-seg" role="group" aria-label="${esc(h.scopeLabel)}">${segs}</div></div>
                ${builtins}${ai}
            </div>
            <div class="buttons">
                <button type="button" class="secondary" data-kdlg="cancel" data-dismiss>${esc(h.cancel)}</button>
                <button type="button" class="primary kst-go" data-kdlg="go">${esc(h.createReport)}</button>
            </div>
        </div>`;
    },

    healthDialogRedraw(): void {
        const el = document.getElementById(HEALTH_DIALOG_ID);
        if (!el || !dlg) return;
        el.innerHTML = this.healthDialogHtml();
        normalizeModal(el.querySelector('.modal') as HTMLElement);
    },

    wireTreeHealthDialog(overlay: HTMLElement): void {
        overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) this.closeTreeHealthDialog(); });
        overlay.addEventListener('click', (e) => {
            const el = (e.target as HTMLElement).closest<HTMLElement>('[data-kdlg]');
            if (!el || !overlay.contains(el) || !dlg) return;
            const st = dlg;
            switch (el.dataset.kdlg) {
                case 'cancel':
                    this.closeTreeHealthDialog();
                    return;
                case 'go': {
                    const { treeId, scope, opts } = st;
                    this.closeTreeHealthDialog(false);
                    void this.openTreeHealthReport({ treeId, scope, ...(opts.parentDialogId ? { parentDialogId: opts.parentDialogId } : {}) });
                    return;
                }
                case 'what':
                    this.closeTreeHealthDialog(false);
                    this.showResearchInfoDialog();
                    return;
                case 'update': {
                    const url = this.activeResearchLink('update');
                    if (url) void this.launchResearchLink(url, 'terminal', el);
                    return;
                }
                case 'scope':
                    void this.healthDialogScope(el, el.dataset.scope as HealthScope['kind']);
                    return;
            }
        });
    },

    /** A scope's cell: the whole tree at once, a line from the list, a person from the picker. */
    async healthDialogScope(el: HTMLElement, kind: HealthScope['kind']): Promise<void> {
        const st = dlg;
        if (!st) return;
        if (kind === 'tree') {
            st.scope = { kind: 'tree' };
            this.healthDialogRedraw();
            return;
        }
        if (kind === 'import') {
            if (st.opts.scope?.kind !== 'import') return;
            st.scope = st.opts.scope;
            this.healthDialogRedraw();
            return;
        }
        if (kind === 'person') {
            const id = await this.pickPerson(strings.health.pickPerson);
            if (!id || dlg !== st) return;
            st.scope = { kind: 'person', id };
            this.healthDialogRedraw();
            return;
        }
        if (kind === 'line') {
            const lines = treeLines(st.treeId);
            const s = liveSession();
            this.openTreeHealthPop(el, strings.health.pickLine, lines.map(l => ({
                label: l.name, aside: l.id, selected: st.scope.kind === 'line' && st.scope.id === l.id,
                run: () => {
                    const d = s?.researches.find(x => x.id === l.id);
                    const ids = d ? directionPersonIds(d) : null;
                    st.scope = { kind: 'line', id: l.id, name: l.name, ...(ids ? { personIds: ids } : {}) };
                    this.healthDialogRedraw();
                },
            })), strings.health.noLines);
        }
    },

    /** A small list under a button (lines, older reports): `context-menu[role=listbox]` with `sel-opt` rows. */
    openTreeHealthPop(anchor: HTMLElement, label: string, rows: Array<{ label: string; aside?: string; selected?: boolean; run: () => void }>, empty: string): void {
        this.closeTreeHealthPop();
        const pop = document.createElement('div');
        pop.id = POP_ID;
        pop.className = 'context-menu kst-pop';
        pop.setAttribute('role', 'listbox');
        pop.setAttribute('aria-label', label);
        pop.innerHTML = rows.length
            ? rows.map((r, i) => `<button type="button" class="sel-opt kst-pop-row" data-sel-form="row" role="option" data-i="${i}"
                aria-selected="${!!r.selected}"><span class="kst-pop-t">${esc(r.label)}</span>${r.aside ? `<span class="kst-id">${esc(r.aside)}</span>` : ''}</button>`).join('')
            : `<p class="kst-muted kst-pop-empty">${esc(empty)}</p>`;
        document.body.appendChild(pop);
        const a = anchor.getBoundingClientRect();
        const width = Math.min(Math.max(a.width, 280), window.innerWidth - 16);
        pop.style.width = `${width}px`;
        pop.style.left = `${Math.max(8, Math.min(a.left, window.innerWidth - width - 8))}px`;
        const place = placeMenuVertically(a, pop.offsetHeight, window.innerHeight);
        pop.style.top = `${place.top}px`;
        if (place.maxHeight) { pop.style.maxHeight = `${place.maxHeight}px`; pop.style.overflowY = 'auto'; }
        pop.addEventListener('click', (e) => {
            const b = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
            if (!b) return;
            const row = rows[Number(b.dataset.i)];
            this.closeTreeHealthPop();
            row?.run();
        });
        const away = (e: Event): void => {
            if (pop.contains(e.target as Node) || anchor.contains(e.target as Node)) return;
            this.closeTreeHealthPop();
        };
        setTimeout(() => document.addEventListener('mousedown', away, true), 0);
        (pop as HTMLElement & { _away?: (e: Event) => void })._away = away;
        (pop.querySelector<HTMLElement>('[aria-selected="true"]') ?? pop.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
    },

    /** Close the small list; true when one was open (Escape closes it first). */
    closeTreeHealthPop(): boolean {
        const pop = document.getElementById(POP_ID) as (HTMLElement & { _away?: (e: Event) => void }) | null;
        if (!pop) return false;
        if (pop._away) document.removeEventListener('mousedown', pop._away, true);
        pop.remove();
        return true;
    },

    /** "Older reports ▾" (§7): the reports kept with the tree, the one shown selected. */
    openOlderHealthReports(r: HealthRun, anchor: HTMLElement): void {
        const h = strings.health;
        const list: HealthReport[] = r.data.healthReports ?? [];
        // Two reports of one day: their times too (091).
        const days = healthReportDays(list, getCurrentLanguage());
        this.openTreeHealthPop(anchor, h.olderLabel, list.map((rep, i) => ({
            label: h.olderRow(days[i], healthScopeLabel(rep.scope, r.data), rep.ai.length > 0, h.stepsCount(rep.steps.length)),
            selected: rep.id === r.report.id,
            run: () => {
                if (rep.id === r.report.id) return;
                void this.openTreeHealthReport({ treeId: r.treeId, reportId: rep.id, ...(r.opts.parentDialogId ? { parentDialogId: r.opts.parentDialogId } : {}) });
            },
        })), h.olderNone);
    },

    /** "Save HTML" (§7): the report as one file; living people's names as the output settings say. */
    saveHealthReportHtml(r: HealthRun): void {
        const h = strings.health;
        const overlay = document.getElementById(HEALTH_OVERLAY_ID);
        const main = overlay?.querySelector<HTMLElement>('.kst-main');
        if (!main) return;
        const copy = main.cloneNode(true) as HTMLElement;
        // Data issues by its own template (091): groups, severities, a finding a line, names as text.
        const errors = copy.querySelector<HTMLElement>(`#${HEALTH_ERRORS_ID}`);
        if (errors) {
            errors.removeAttribute('id');
            errors.className = 'kst-errors';
            errors.innerHTML = this.healthErrorsFileHtml(r.result, r.data, r.treeId);
        }
        copy.querySelectorAll('button, .tov-disabled-hint, .kst-ro').forEach(el => {
            // A person's name stays as text; the rest of the buttons go.
            if (el.matches('.kst-name')) el.replaceWith(document.createTextNode(el.textContent ?? ''));
            else if (el.matches('.tov-sec-head')) {
                const t = el.querySelector('.tov-sec-title')?.textContent ?? '';
                const sum = el.querySelector('.tov-sum')?.textContent ?? '';
                const h2 = document.createElement('h2');
                h2.textContent = sum ? `${t} · ${sum}` : t;
                el.closest('.tov-sec-h')?.replaceWith(h2);
            } else el.remove();
        });
        copy.querySelectorAll('[hidden]').forEach(el => el.removeAttribute('hidden'));
        // The living (spec 091 §7, output settings): their names out of the file.
        const living = this.healthLivingNames(r.data);
        let body = copy.innerHTML;
        const textEsc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        for (const name of living) body = body.split(textEsc(name)).join('…');
        const day = r.report.at.slice(0, 10);
        const title = h.fileName(r.treeName, day).replace(/\.html$/, '');
        const sub = overlay?.querySelector('.kst-sub')?.textContent ?? '';
        const html = healthReportFileHtml(title, `<main><h1>${esc(h.title)}</h1><p class="sub">${esc(sub)}</p>
            ${living.length ? `<p class="kst-muted">${esc(h.livingHidden)}</p>` : ''}${body}</main>`, FILE_CSS, getCurrentLanguage());
        try {
            const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = h.fileName(r.treeName.replace(/[\\/:*?"<>|]/g, '-'), day);
            a.rel = 'noopener';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            this.showToast(h.saved, 4000, { kind: 'tree-health' });
        } catch { /* the browser refused the download */ }
    },

    /** The names of living people to leave out of a saved report: the mode of Settings › outputs (spec 151 S11.3). */
    healthLivingNames(data: StromData): string[] {
        return healthLivingNames(data, SettingsManager.getOutputPrivacy());
    },

    /** The phone's "…" of the report (§8): Older reports, Save HTML, Check again…. */
    openHealthMoreSheet(r: HealthRun): void {
        const h = strings.health;
        this.presentMenuSheet(h.title, [{
            rows: [
                { label: h.olderReports.replace(/\s*▾$/, ''), run: () => {
                    const btn = document.querySelector<HTMLElement>(`#${HEALTH_OVERLAY_ID} [data-kst="more"]`);
                    if (btn) this.openOlderHealthReports(r, btn);
                } },
                { label: h.saveHtml, run: () => this.saveHealthReportHtml(r) },
                { label: h.checkAgain, run: () => this.healthCheckAgain(r) },
            ],
        }]);
    },

    /**
     * "Check again…": the choice over the report, its scope chosen; an import's with its people (D1), the whole
     * tree a click away (an import without people of its own, such as a JSON file's new tree: the whole tree).
     */
    healthCheckAgain(r: HealthRun): void {
        const scope = r.report.scope.kind === 'import' && !healthScopePeople(r.report.scope, r.data) ? { kind: 'tree' as const } : r.report.scope;
        this.openTreeHealthDialog({ treeId: r.treeId, scope, ...(r.opts.parentDialogId ? { parentDialogId: r.opts.parentDialogId } : {}) });
    },
});
