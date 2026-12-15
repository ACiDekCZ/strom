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
import { healthDay, healthScopePeople, type HealthScope } from '../tree-health.js';
import { researchRunsHealthAi, RESEARCH_HEALTH_ROWS } from '../research-health.js';
import { researchDeviceAllows, researchDeviceState, researchLinkMark, researchPersonRef } from '../research-link.js';
import {
    AUDIT_TYPES, activeRun, fetchHealthRuns, healthAiOffered, healthAiPickOf, healthAiRecommended, healthRunScopeOf, healthStartMark,
    healthWaitMinutes, healthWhenDefault, healthWhenOffer, lastDoneRun, postHealthDry, runInProgress, sameRunScope,
    type AuditType, type HealthEstimate, type HealthRunInfo, type HealthRunScope, type HealthWhen, type HealthWhenOffer,
} from '../research-health-ai.js';
import { formatRelativeDateTime } from '../format.js';
import { shownNameOrEmpty } from '../person-name.js';
import { SettingsManager } from '../settings.js';
import { placeMenuVertically } from './menu-place.js';
import { normalizeModal } from './modal-skeleton.js';
import { HEALTH_ERRORS_ID } from './tree-health-errors-ui.js';
import { HEALTH_ERRORS_FILE_CSS, healthLivingReplacements } from '../tree-health-file.js';
import { countLivingPersons } from '../privacy.js';
import { privacyCountText } from './privacy-block.js';
import { researchActionLabel, researchBridgeActionLabel } from './research-open-mark.js';
import { directionPersonIds } from './research-directions-ui.js';
import { liveSession } from './research-ui.js';
import { uiModule } from './module.js';
import { HEALTH_OVERLAY_ID, healthResearchPart, healthBridgeOf, openHealthRun, type HealthRun } from './tree-health-ui.js';
import { hasNumberedHouse } from '../houses.js';
import { guardEdit } from './browse-mode-ui.js';
import { onResearchCameUp } from './research-came-up.js';
import { helpMark } from './help-mark.js';
import type { HelpTopic } from '../help/topics.js';

// Spec 172 §7 (M6): switched on from the mark, the open choice shows the research's rows and AI checks, and an
// open report takes in only the research's part (its rows and steps), without running the check again.
onResearchCameUp(function (rid) {
    this.healthDialogResearchCameUp(rid);
});

export const HEALTH_DIALOG_ID = 'tree-health-dlg';
const POP_ID = 'tree-health-pop';
/** The frame a report is printed from (printHealthReport). */
export const HEALTH_PRINT_FRAME_ID = 'tree-health-print';

export interface HealthDialogOptions {
    /** The tree to check (default: the open one). */
    treeId?: string;
    /** The scope chosen beforehand (a person's or a line's menu). */
    scope?: HealthScope;
    /** The dialog it was opened from (the Tree overview): the report goes back to it. */
    parentDialogId?: string;
    /** "Only what changed since {d}" ticked at first (an import's "Check the import with AI"). */
    aiChanged?: boolean;
}

interface DialogState {
    treeId: string;
    scope: HealthScope;
    opts: HealthDialogOptions;
    opener: HTMLElement | null;
    /** The AI checks ticked (none at first, spec 184 K0.7). */
    pick: AuditType[];
    /** The AI checks of the tree's last check with AI ("As last time"). */
    last: AuditType[];
    /** When the AI check starts (§9), chosen; null: the offer's default. */
    when: HealthWhen | null;
    /** "Only what changed since {d}" ticked. */
    changed: boolean;
    /** The research's reports (for the last done AI check of the scope); null until read. */
    runs: HealthRunInfo[] | null;
    /** The research's estimate of the choice (`dry`), null until it comes. */
    estimate: HealthEstimate | null;
    /** The choice the estimate is of. */
    estimateKey: string;
}

let dlg: DialogState | null = null;
let estimateTimer: ReturnType<typeof setTimeout> | null = null;
const PICK_KEY = 'strom.health.pick.';
/** From this many people the whole tree's AI check says that a line is quicker (§2). */
export const HEALTH_BIG_TREE = 2000;

function readPick(treeId: string, hasHouses: boolean): AuditType[] {
    let raw: string | null = null;
    try { raw = localStorage.getItem(PICK_KEY + treeId); } catch { raw = null; }
    return healthAiPickOf(raw, hasHouses);
}

/** The help mark "?" of the choice's sections (with or without the research): the last item of each heading row. */
const HELP_OF_SECTION: Record<string, HelpTopic> = { builtins: 'treeCheckBuiltins', ai: 'treeCheckAi' };

function addHealthDialogHelpMarks(root: HTMLElement): void {
    for (const [sec, topic] of Object.entries(HELP_OF_SECTION)) {
        root.querySelector(`[data-kdlg-sec="${sec}"] > .kst-sec-h`)?.append(helpMark(topic));
    }
}

function writePick(treeId: string, pick: readonly AuditType[]): void {
    try { localStorage.setItem(PICK_KEY + treeId, JSON.stringify(pick)); } catch { /* not kept */ }
}

const esc = (s: string): string => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const phone = (): boolean => typeof matchMedia === 'function' && matchMedia('(max-width: 640px)').matches;

/** The research's lines of a tree, as its running research sends them (none: no research, not running). */
function treeLines(treeId: string): Array<{ id: string; name: string; state: string }> {
    const s = liveSession();
    if (!s || s.ended || s.treeId !== treeId) return [];
    return s.researches.filter(d => /^G\d+$/.test(d.id)).map(d => ({ id: d.id, name: d.name || d.id, state: d.state }));
}

/**
 * A scope's words. `short` (the choice, a subtitle): "whole tree", "line Lhoták from Čapkov", a person's name,
 * "What the import added". `row` (a report in the list of reports, spec 184 §3): "Whole tree", "Person …",
 * "Direction …", "Import file.ged" / "What the merge added". A person no longer in the tree, a line whose people
 * are all gone: "Person (no longer in the tree)", "Direction (no longer there)" in both forms.
 */
export function healthScopeLabel(scope: HealthScope, data: StromData | null, form: 'short' | 'row' = 'short'): string {
    const h = strings.health;
    const row = form === 'row';
    switch (scope.kind) {
        case 'tree': return row ? h.repTree : h.scopeTree;
        case 'line': {
            const gone = !!data && !!scope.personIds?.length && !scope.personIds.some(id => {
                const p = data.persons[id as PersonId];
                return p && !p.isPlaceholder;
            });
            if (gone) return h.repLineGone;
            const name = scope.name ?? scope.id;
            return row ? h.repLine(name) : h.scopeLine(name);
        }
        case 'person': {
            if (!data) return h.segPerson;
            const p = data.persons[scope.id as PersonId];
            const name = p && !p.isPlaceholder ? shownNameOrEmpty(p) : '';
            if (!p || p.isPlaceholder) return h.repPersonGone;
            return row ? h.repPerson(name || '…') : name || h.segPerson;
        }
        case 'import': {
            if (scope.merge) return h.scopeMerge;
            const file = scope.importId ? data?.imports?.find(i => i.id === scope.importId)?.file : undefined;
            return row && file ? h.repImport(file) : h.scopeImport;
        }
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
.kst-grp-h{display:flex;gap:8px;align-items:baseline;font-weight:600;margin-top:14px;padding-bottom:4px;border-bottom:1px solid var(--kf-rule)}
.kst-fd{display:grid;grid-template-columns:10px 1fr;gap:2px 10px;padding:8px 0;border-bottom:1px solid var(--kf-line)}.kst-fd>.tov-dot{width:8px;height:8px;border-radius:50%;border:1px solid var(--kf-faint);margin-top:7px}
.kst-fd--error>.tov-dot{background:var(--kf-error);border:0}.kst-fd--warning>.tov-dot{background:var(--kf-warning);border:0}.kst-fd-text p{margin:0}.kst-fd-state{grid-column:2;display:flex;flex-wrap:wrap;gap:4px 10px}
.kst-fd-fix,.kst-fd-meta,.kst-fd-state,.kst-run-meta{color:var(--kf-muted);font-size:13px}.kst-fd-meta{display:flex;gap:10px}.kst-proof{font-size:13px;color:var(--kf-muted);margin-top:4px}.kst-proof q{font-family:Georgia,serif;color:var(--kf-ink)}
.kst-id,.kst-grp-code{font-family:ui-monospace,Menlo,monospace;font-size:12px}.kst-run-t{margin:0}.bar{display:none}
@media print{:root{color-scheme:light;--kf-bg:#fff;--kf-ink:#2b2620;--kf-muted:#6b6257;--kf-faint:#8b8174;--kf-line:#eee5d6;--kf-rule:#ddd3c2;--kf-error:#b3261e;--kf-warning:#b7791f;--kf-trace:#5b7a99}body{padding:0}h2,.kst-grp-h{break-after:avoid}}
@media(max-width:640px){body{padding:20px 16px}main{overflow-wrap:anywhere}.kst-src{grid-template-columns:minmax(0,2fr) minmax(0,3fr)}}
${HEALTH_ERRORS_FILE_CSS}`;

export const treeHealthDialogMethods = uiModule({
    /** "Check the tree…" (§2): the scope and the checks, then "Create report". */
    openTreeHealthDialog(opts: HealthDialogOptions = {}): void {
        // View mode (spec 153 §4): the tree check is not opened, also not from a key or a link.
        if (!guardEdit('check')) return;
        const treeId = opts.treeId ?? TreeManager.getActiveTreeId();
        if (!treeId || !TreeManager.getTreeMetadata(treeId as TreeId)) return;
        const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
        this.closeTreeHealthDialog(false);
        const active = TreeManager.getActiveTreeId() === treeId && !DataManager.isViewMode();
        const houses = active && hasNumberedHouse(DataManager.getData());
        dlg = {
            treeId, scope: opts.scope ?? { kind: 'tree' }, opts, opener,
            pick: [], last: readPick(treeId, houses), when: null, changed: !!opts.aiChanged, runs: null, estimate: null, estimateKey: '',
        };
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active kst-dlg-overlay';
        overlay.id = HEALTH_DIALOG_ID;
        overlay.innerHTML = this.healthDialogHtml();
        addHealthDialogHelpMarks(overlay);
        document.body.appendChild(overlay);
        normalizeModal(overlay.querySelector('.modal') as HTMLElement);
        this.wireTreeHealthDialog(overlay);
        this.pushDialog(HEALTH_DIALOG_ID);
        overlay.querySelector<HTMLElement>('[data-kdlg="go"]')?.focus({ preventScroll: true });
        void this.healthDialogAiRead();
    },

    /** The research of a tree came up (spec 172 §7): the open choice and the open report of that tree take it in. */
    healthDialogResearchCameUp(researchId: string): void {
        const ofTree = (treeId: string): boolean =>
            TreeManager.getTreeMetadata(treeId as TreeId)?.research?.id.toLowerCase() === researchId.toLowerCase();
        const st = dlg;
        if (st && ofTree(st.treeId) && document.getElementById(HEALTH_DIALOG_ID)) {
            this.healthDialogRedraw(true);
            void this.healthDialogAiRead();
        }
        const r = openHealthRun();
        if (r && ofTree(r.treeId)) void this.healthResearchPartRun(r);
    },

    /** The AI part's state of the dialog: whether it can start here, and why not. */
    healthDialogAiGate(): { ready: boolean; gated: boolean } {
        const st = dlg;
        if (!st) return { ready: false, gated: false };
        const live = healthBridgeOf(st.treeId);
        const ready = healthResearchPart(st.treeId) === 'ok' && researchRunsHealthAi(live?.features);
        // A device of the home network: the research runs the AI check only from the computer (Q9, D4).
        const gated = ready && !!researchDeviceState() && !researchDeviceAllows('health-run');
        return { ready, gated };
    },

    /** The research's scope of the dialog's choice (an import's: none). */
    healthDialogRunScope(): HealthRunScope | null {
        const st = dlg;
        if (!st) return null;
        const person = st.scope.kind === 'person' && TreeManager.getActiveTreeId() === st.treeId
            ? researchPersonRef(DataManager.getData().persons[st.scope.id as PersonId]?.refn) : null;
        return healthRunScopeOf(st.scope, person);
    },

    /** The research's reports (the last AI check of the scope) and the estimate of the choice. */
    async healthDialogAiRead(): Promise<void> {
        const st = dlg;
        const live = st ? healthBridgeOf(st.treeId) : null;
        if (!st || !live || !this.healthDialogAiGate().ready) return;
        if (st.runs === null) {
            const runs = await fetchHealthRuns(live.base);
            if (dlg !== st) return;
            st.runs = runs ?? [];
            this.healthDialogRedraw(true);
        }
        this.healthDialogEstimate();
    },

    /** The estimate of the choice asked again a moment after the last change (`POST /health {dry}`). */
    healthDialogEstimate(): void {
        const st = dlg;
        const live = st ? healthBridgeOf(st.treeId) : null;
        const scope = this.healthDialogRunScope();
        if (estimateTimer) clearTimeout(estimateTimer);
        estimateTimer = null;
        if (!st || !live || !scope || !st.pick.length || !this.healthDialogAiGate().ready) return;
        const changed = st.changed && !!this.healthDialogLastDone();
        const key = this.healthDialogEstimateKey();
        if (key === st.estimateKey) return;
        estimateTimer = setTimeout(() => {
            estimateTimer = null;
            void postHealthDry(live.base, st.pick, scope, changed).then(est => {
                if (dlg !== st) return;
                st.estimate = est;
                st.estimateKey = key;
                this.healthDialogRedraw(true);
            });
        }, 250);
    },

    /** The key of the choice an estimate is of ('' without a research scope). */
    healthDialogEstimateKey(): string {
        const st = dlg;
        const scope = this.healthDialogRunScope();
        return st && scope ? JSON.stringify([st.pick, scope, st.changed && !!this.healthDialogLastDone()]) : '';
    },

    /** The last done AI check of the dialog's scope, or null. */
    healthDialogLastDone(): HealthRunInfo | null {
        const st = dlg;
        const scope = this.healthDialogRunScope();
        return st?.runs && scope ? lastDoneRun(st.runs, scope) : null;
    },

    /** The AI checks' part of the dialog (§2): the catalogue, "only what changed", the estimate. */
    healthDialogAiHtml(active: boolean, data: StromData | null, personCount: number): string {
        const st = dlg!;
        const h = strings.health;
        const { gated } = this.healthDialogAiGate();
        if (st.scope.kind === 'import') {
            return `<section class="kst-sec" data-kdlg-sec="ai"><div class="kst-sec-h"><h3 class="kst-sec-t">${esc(h.aiTitle)}</h3></div>
                <p class="kst-muted">${esc(h.importAiNote)}</p></section>`;
        }
        const houses = !!data && hasNumberedHouse(data);
        const est = st.estimate && st.estimateKey === this.healthDialogEstimateKey() ? st.estimate : null;
        // K0.9: the scope's AI check waits or works already: its letters shown, nothing to tick (Create report: built-in only).
        const busy = this.healthDialogBusy();
        const off = gated || !!busy;
        const dis = off ? ' disabled aria-disabled="true"' : '';
        const rows = healthAiOffered(houses).map(c => {
            const [name, why] = h.aiTypes[c.code] ?? [c.code, ''];
            const on = busy ? busy.ai.includes(c.code) : st.pick.includes(c.code);
            const m = busy ? undefined : est?.byType[c.code];
            return `<label class="kst-ck${off ? ' is-off' : ''}" data-ai="${c.code}">
                <input type="checkbox" data-kdlg-ai="${c.code}"${on ? ' checked' : ''}${dis}>
                <span class="kst-ck-text"><span class="kst-ck-t"><span><span class="kst-grp-code">${c.code}</span> ${esc(name)}</span>${c.heavy ? `<span class="tov-chip">${esc(h.aiHeavy)}</span>` : ''}</span>
                    <span class="kst-ck-d">${esc(why)}</span></span>
                ${m ? `<span class="kst-ck-est">${esc(h.aiMinutes(m[0], m[1]))}</span>` : '<span></span>'}</label>`;
        }).join('');
        const last = this.healthDialogLastDone();
        const changed = last
            ? `<label class="kst-chk-line"><input type="checkbox" data-kdlg-changed${st.changed ? ' checked' : ''}${dis}>
                <span>${esc(h.aiChanged(healthDay(last.at, getCurrentLanguage())))}</span></label>` : '';
        const big = st.scope.kind === 'tree' && (est ? est.large : personCount >= HEALTH_BIG_TREE)
            ? `<p class="kst-faint kst-ai-big">${esc(h.aiBigTree)}</p>` : '';
        // K0.7: "As last time (n)" (only with a pick kept), "Recommended (n)", "None" (only with something ticked).
        const link = (k: string, t: string): string => `<button type="button" class="tov-link" data-kdlg="${k}">${esc(t)}</button>`;
        const shown = [
            st.last.length ? link('ai-last', h.aiLast(st.last.length)) : '',
            link('ai-rec', h.aiRecommended(healthAiRecommended(houses).length)),
            st.pick.length ? link('ai-none', h.aiNone) : '',
        ].filter(Boolean);
        const links = off ? '' : `<span class="kst-sec-links">${shown.join('<span aria-hidden="true">·</span>')}</span>`;
        void active;
        const note = busy ? `<p class="kst-muted kst-busy" role="status">${esc(this.healthDialogBusyText(busy, data))}</p>`
            : `<p class="kst-muted">${esc(gated ? h.aiPhone : h.aiNote)}</p>`;
        return `<section class="kst-sec" data-kdlg-sec="ai">
                <div class="kst-sec-h"><h3 class="kst-sec-t">${esc(h.aiTitle)}</h3>${links}</div>
                ${note}
                <div class="kst-aichk" role="group" aria-label="${esc(h.aiTitle)}">${rows}</div>
                ${busy ? '' : changed}${busy ? '' : big}</section>${busy ? '' : this.healthDialogWhenHtml()}`;
    },

    /** The AI check of the dialog's scope that waits or works already (K0.9), or null. */
    healthDialogBusy(): HealthRunInfo | null {
        const st = dlg;
        const scope = this.healthDialogRunScope();
        if (!st || !scope || st.scope.kind === 'import') return null;
        const found = st.runs ? activeRun(st.runs, scope) : null;
        if (found) return found;
        // The status may know it before the list (a check started a moment ago); the list read now knows it better.
        const last = healthBridgeOf(st.treeId)?.health?.last;
        if (!last || st.runs?.some(r => r.id === last.id)) return null;
        return last.ai.length && runInProgress(last) && sameRunScope(last.scope, scope) ? last : null;
    },

    /** "An AI check of this person is already running (since 10:42)." */
    healthDialogBusyText(run: HealthRunInfo, data: StromData | null): string {
        const st = dlg!;
        const lang = getCurrentLanguage();
        const at = Date.parse(run.at);
        const today = Number.isFinite(at) && new Date(at).toDateString() === new Date().toDateString();
        const time = !Number.isFinite(at) ? '' : today
            ? new Intl.DateTimeFormat(lang, { hour: 'numeric', minute: '2-digit' }).format(at) : formatRelativeDateTime(at, lang);
        const name = st.scope.kind === 'line' ? (st.scope.name ?? st.scope.id) : '';
        void data;
        const kind = st.scope.kind === 'line' || st.scope.kind === 'person' ? st.scope.kind : 'tree';
        return strings.health.aiBusy(kind, name, time);
    },

    /** What the dialog offers for the AI check's start (§9). */
    healthDialogWhenOffer(): HealthWhenOffer {
        const st = dlg;
        const live = st ? healthBridgeOf(st.treeId) : null;
        return healthWhenOffer(live?.features, { device: !!researchDeviceState(), limits: live?.limits ?? null, health: live?.health ?? null });
    },

    /** When the AI check starts, as chosen (or by default). */
    healthDialogWhen(): HealthWhen {
        const offer = this.healthDialogWhenOffer();
        if (offer.mode !== 'choose') return offer.mode === 'idle' ? 'now' : 'after';
        if (offer.limit) return 'after';
        return dlg?.when ?? healthWhenDefault(offer);
    },

    /** "Starts" (§9): Now × After the current task, with the sentence of the choice; only with AI ticked. */
    healthDialogWhenHtml(): string {
        const st = dlg!;
        const h = strings.health;
        if (!this.healthDialogWithAi()) return '';
        const offer = this.healthDialogWhenOffer();
        if (offer.mode !== 'choose') return '';
        const when = this.healthDialogWhen();
        const seg = (w: HealthWhen, long: string, short: string, off: boolean): string =>
            `<button type="button" class="sel-opt" data-sel-form="seg" data-kdlg="when" data-when="${w}" aria-pressed="${when === w}"${off ? ' aria-disabled="true"' : ''}>`
            + `<span class="kst-when-long">${esc(long)}</span><span class="kst-when-short" aria-hidden="true">${esc(short)}</span></button>`;
        const est = st.estimate && st.estimateKey === this.healthDialogEstimateKey() ? st.estimate : null;
        const said = offer.limit
            // One sentence (184 C1): "starts after the current task" said once, the wait in its brackets.
            ? [h.nowLimit(offer.limit.running, offer.limit.max, ...this.healthDialogAfterWait())]
            : when === 'now'
                ? [h.nowTwoAgents, h.nowOpens, ...(!offer.finishes && est && est.sessions > 1 ? [h.nowBigA] : [])]
                : [this.healthDialogAfterText(), h.effectQueue];
        return `<section class="kst-sec kst-when" data-kdlg-sec="when">
                <div class="kst-sec-h"><h3 class="kst-sec-t">${esc(h.whenLabel)}</h3></div>
                <div class="sel-seg kst-seg" role="group" aria-label="${esc(h.whenLabel)}">${seg('now', h.now, h.nowShort, !!offer.limit)}${seg('after', h.after, h.after, false)}</div>
                <p class="kst-muted kst-when-t" aria-live="polite">${esc(said.join(' '))}</p></section>`;
    },

    /** What waits before the check (tasks ahead, about how many minutes); null: not known. */
    healthDialogAfterWait(): [number | null, number | null] {
        const st = dlg;
        const live = st ? healthBridgeOf(st.treeId) : null;
        // Ahead of it (the check is first in the queue): what works now, by the runs at work (`run.lines`) or the workers.
        const working = live?.limits?.running ?? live?.working?.length ?? 0;
        const before = working > 0 ? working : null;
        return [before, live ? healthWaitMinutes(live.working, live.work, Date.now()) : null];
    },

    /** "Starts after the current task (2 tasks ahead, in about 20 min)." */
    healthDialogAfterText(): string {
        return strings.health.afterWait(...this.healthDialogAfterWait());
    },

    /** The estimate line over the footer (§2): built-in at once, the AI's minutes when asked. */
    healthDialogEstimateHtml(): string {
        const st = dlg!;
        const h = strings.health;
        const { ready, gated } = this.healthDialogAiGate();
        if (ready && !gated && this.healthDialogBusy()) return `<p class="kst-est" aria-live="polite">${esc(h.estBusy)}</p>`;
        if (!this.healthDialogWithAi()) return `<p class="kst-est" aria-live="polite">${esc(h.estBuiltinOnly)}</p>`;
        // §8: the scope, how many, about how long, the subscription; where the findings arrive.
        const est = st.estimate && st.estimateKey === this.healthDialogEstimateKey() ? st.estimate : null;
        const active = TreeManager.getActiveTreeId() === st.treeId && !DataManager.isViewMode();
        const label = healthScopeLabel(st.scope, active ? DataManager.getData() : null);
        const scope = label.charAt(0).toLocaleUpperCase(getCurrentLanguage()) + label.slice(1);
        const parts = [h.estWithAi(scope, st.pick.length, est?.minutes[0] ?? null, est?.minutes[1] ?? null)];
        if (!est) parts.push(h.aiEstimateWait);
        else if (est.usd !== undefined) parts.push(h.aiUsd(est.usd.toFixed(2)));
        // §9 without the choice of the start: today's queue (an older research, a device), or the idle research.
        const offer = this.healthDialogWhenOffer();
        if (offer.mode === 'idle') parts.push(h.idleNow);
        else if (offer.mode === 'after') parts.push(this.healthDialogAfterText(), h.effectQueue);
        return `<p class="kst-est" aria-live="polite">${esc(parts.join(' '))}</p>`;
    },

    closeTreeHealthDialog(restoreFocus = true): void {
        this.closeTreeHealthPop();
        if (estimateTimer) clearTimeout(estimateTimer);
        estimateTimer = null;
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
        // Off (spec 172 §7): the research's rows named, greyed; the mark in the header says why, no sentence here.
        const withResearch = part === 'ok' || part === 'off';
        const names: Array<{ name: string; off: boolean }> = withResearch
            ? [app[0], app[1]].map(name => ({ name, off: false }))
                .concat(RESEARCH_HEALTH_ROWS.map(id => ({ name: researchRows[id], off: part === 'off' })), app.slice(2).map(name => ({ name, off: false })))
            : app.map(name => ({ name, off: false }));
        const why = !meta.research ? h.builtinsMore : part === 'old' ? h.builtinsWhyOld : '';
        const builtins = `<section class="kst-sec" data-kdlg-sec="builtins">
                <div class="kst-sec-h"><h3 class="kst-sec-t">${esc(h.builtinsTitle)}</h3></div>
                <p class="kst-muted">${esc(h.builtinsNote)}</p>
                <div class="kst-builtins">${names.map(n => `<span${n.off ? ' class="is-off"' : ''}>${esc(n.name)}</span>`).join('')}</div>
                ${why ? `<p class="kst-faint">${esc(why)}</p>` : ''}</section>`;
        // AI checks (U4): the catalogue, or why there are none.
        const aiReady = this.healthDialogAiGate().ready;
        const updateMark = researchLinkMark('update');
        const ai = aiReady ? this.healthDialogAiHtml(active, data, meta.personCount) : `<section class="kst-sec" data-kdlg-sec="ai">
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
                <h2 id="kst-dlg-title">${esc(h.title)}</h2>${meta.research ? this.researchLiveBadgeSlotHtml(st.treeId, h.researchOffWhy) : ''}
                <button type="button" class="close-btn" data-kdlg="cancel" aria-label="${esc(h.cancel)}">&times;</button>
            </div>
            <div class="modal-content">
                <p class="kst-muted kst-dlg-sub">${esc(h.dlgSub(meta.name, people, !!meta.research))}</p>
                <div class="kst-scope-row"><span class="kst-sec-t">${esc(h.scopeLabel)}</span>
                    <div class="sel-seg kst-seg" role="group" aria-label="${esc(h.scopeLabel)}">${segs}</div></div>
                ${builtins}${ai}
            </div>
            ${this.healthDialogEstimateHtml()}
            <div class="buttons">${this.healthDialogButtonsHtml()}</div>
        </div>`;
    },

    /**
     * The footer (§8, §9): Cancel and "Create report" (built-in only, no mark) or "Start check" with its mark by
     * when it starts; while the scope's AI check waits or works, "Create report" beside "AI check already
     * running · open" (K0.9).
     */
    healthDialogButtonsHtml(): string {
        const h = strings.health;
        const cancel = `<button type="button" class="secondary" data-kdlg="cancel" data-dismiss>${esc(h.cancel)}</button>`;
        const { ready, gated } = this.healthDialogAiGate();
        const busy = ready && !gated ? this.healthDialogBusy() : null;
        if (busy) {
            return `${cancel}<button type="button" class="secondary" data-kdlg="go">${esc(h.createReport)}</button>
                <button type="button" class="primary kst-go" data-kdlg="open-run">${esc(busy.state === 'queued' ? h.aiWaitOpen : h.aiBusyOpen)}</button>`;
        }
        let label = esc(h.createReport);
        if (this.healthDialogWithAi()) {
            const m = healthStartMark(this.healthDialogWhen());
            label = m.via === 'link' ? researchActionLabel(h.startCheck, m.mark) : researchBridgeActionLabel(h.startCheck, 'health-run');
        }
        return `${cancel}<button type="button" class="primary kst-go" data-kdlg="go">${label}</button>`;
    },

    /** Whether "Start check" asks the research for AI checks too. */
    healthDialogWithAi(): boolean {
        const st = dlg;
        const { ready, gated } = this.healthDialogAiGate();
        return !!st && ready && !gated && st.scope.kind !== 'import' && st.pick.length > 0 && !!this.healthDialogRunScope();
    },

    /** Draw the dialog again; `keep`: the focus and the scroll stay where they were. */
    healthDialogRedraw(keep = false): void {
        const el = document.getElementById(HEALTH_DIALOG_ID);
        if (!el || !dlg) return;
        const focused = keep && document.activeElement instanceof HTMLElement && el.contains(document.activeElement) ? document.activeElement : null;
        const key = focused?.dataset.kdlgAi ? `[data-kdlg-ai="${focused.dataset.kdlgAi}"]`
            : focused?.hasAttribute('data-kdlg-changed') ? '[data-kdlg-changed]'
            : focused?.dataset.kdlg === 'when' ? `[data-kdlg="when"][data-when="${focused.dataset.when}"]`
            : focused?.dataset.kdlg ? `[data-kdlg="${focused.dataset.kdlg}"]` : null;
        const scroll = el.querySelector<HTMLElement>('.modal-content')?.scrollTop ?? 0;
        // The mark "Research off" keeps its place and state across redraws (switched on: reserved until the dialog closes).
        const badge = el.querySelector<HTMLElement>('.modal-header > .research-live--badge');
        el.innerHTML = this.healthDialogHtml();
        addHealthDialogHelpMarks(el);
        if (badge) el.querySelector('.modal-header > .research-live--badge')?.replaceWith(badge);
        normalizeModal(el.querySelector('.modal') as HTMLElement);
        this.healthDialogEstimate();
        if (!keep) return;
        const content = el.querySelector<HTMLElement>('.modal-content');
        if (content) content.scrollTop = scroll;
        if (key) el.querySelector<HTMLElement>(key)?.focus({ preventScroll: true });
        else if (focused && badge?.contains(focused) && focused.isConnected) focused.focus({ preventScroll: true });
    },

    wireTreeHealthDialog(overlay: HTMLElement): void {
        overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) this.closeTreeHealthDialog(); });
        overlay.addEventListener('change', (e) => {
            const input = e.target as HTMLInputElement;
            const st = dlg;
            if (!st || !(input instanceof HTMLInputElement)) return;
            if (input.dataset.kdlgAi) {
                const code = input.dataset.kdlgAi as AuditType;
                const set = new Set(st.pick);
                if (input.checked) set.add(code); else set.delete(code);
                st.pick = AUDIT_TYPES.filter(t => set.has(t));
            } else if (input.hasAttribute('data-kdlg-changed')) {
                st.changed = input.checked;
            } else return;
            this.healthDialogRedraw(true);
            this.healthDialogEstimate();
        });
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
                    // K0.9: while the scope's AI check waits or works, only the built-in checks.
                    const busy = this.healthDialogBusy();
                    const ai = !busy && this.healthDialogWithAi()
                        ? { types: [...st.pick], changed: st.changed && !!this.healthDialogLastDone(), now: this.healthDialogWhen() === 'now' } : undefined;
                    // "As last time" ticks the pick of the last check started with AI (K0.7).
                    if (ai) writePick(treeId, ai.types);
                    this.closeTreeHealthDialog(false);
                    void this.openTreeHealthReport({ treeId, scope, ...(opts.parentDialogId ? { parentDialogId: opts.parentDialogId } : {}), ...(ai ? { ai } : {}) });
                    return;
                }
                case 'open-run': {
                    // K0.9: the report of the check that waits or works (kept, else a new one following it).
                    const busy = this.healthDialogBusy();
                    if (!busy) return;
                    const { treeId, scope, opts } = st;
                    const kept = TreeManager.getActiveTreeId() === treeId ? (DataManager.getData().healthReports ?? []).find(r => r.aiRun === busy.id) : undefined;
                    this.closeTreeHealthDialog(false);
                    const parent = opts.parentDialogId ? { parentDialogId: opts.parentDialogId } : {};
                    void this.openTreeHealthReport(kept
                        ? { treeId, reportId: kept.id, section: 'findings', ...parent }
                        : { treeId, scope, section: 'findings', aiRun: { id: busy.id, types: [...busy.ai] }, ...parent });
                    return;
                }
                case 'when': {
                    if (el.getAttribute('aria-disabled') === 'true') return;
                    st.when = el.dataset.when === 'now' ? 'now' : 'after';
                    this.healthDialogRedraw(true);
                    return;
                }
                case 'ai-last':
                case 'ai-rec':
                case 'ai-none': {
                    const houses = TreeManager.getActiveTreeId() === st.treeId && hasNumberedHouse(DataManager.getData());
                    const k = el.dataset.kdlg;
                    st.pick = k === 'ai-rec' ? healthAiRecommended(houses) : k === 'ai-last' ? [...st.last] : [];
                    this.healthDialogRedraw(true);
                    this.healthDialogEstimate();
                    // "None" goes away with nothing ticked: the focus stays in the section.
                    if (k === 'ai-none') document.querySelector<HTMLElement>(`#${HEALTH_DIALOG_ID} [data-kdlg="ai-rec"]`)?.focus({ preventScroll: true });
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

    /**
     * The report as one document (§7): what "Save HTML" writes and "Print" prints (spec 151: every print
     * goes out protected, O2 of the review of 4 Dec 2026). The living named as the mode of Settings ›
     * outputs names them, and a line with that mode and how many living people the report has (N12).
     */
    healthReportFile(r: HealthRun): { html: string; fileName: string } | null {
        const h = strings.health;
        const overlay = document.getElementById(HEALTH_OVERLAY_ID);
        const main = overlay?.querySelector<HTMLElement>('.kst-main');
        if (!main) return null;
        const copy = main.cloneNode(true) as HTMLElement;
        // Data issues by its own template (091): groups, severities, a finding a line, names as text.
        const errors = copy.querySelector<HTMLElement>(`#${HEALTH_ERRORS_ID}`);
        if (errors) {
            errors.removeAttribute('id');
            errors.className = 'kst-errors';
            errors.innerHTML = this.healthErrorsFileHtml(r.result, r.data, r.treeId, SettingsManager.getOutputPrivacy());
        }
        copy.querySelectorAll('button, .tov-disabled-hint, .kst-ro, .kst-effect').forEach(el => {
            // A person's name stays as text; the rest of the buttons go.
            if (el.matches('.kst-name, .kst-fd-task')) el.replaceWith(document.createTextNode(el.textContent ?? ''));
            else if (el.matches('.tov-sec-head')) {
                const t = el.querySelector('.tov-sec-title')?.textContent ?? '';
                const sum = el.querySelector('.tov-sum')?.textContent ?? '';
                const h2 = document.createElement('h2');
                h2.textContent = sum ? `${t} · ${sum}` : t;
                el.closest('.tov-sec-h')?.replaceWith(h2);
            } else el.remove();
        });
        copy.querySelectorAll('[hidden]').forEach(el => el.removeAttribute('hidden'));
        // The living (spec 091 §7, spec 151): named as the mode of Settings › outputs names them.
        const mode = SettingsManager.getOutputPrivacy();
        let body = copy.innerHTML;
        const textEsc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        for (const [name, shown] of healthLivingReplacements(r.data, mode)) body = body.split(textEsc(name)).join(textEsc(shown));
        const day = r.report.at.slice(0, 10);
        const title = h.fileName(r.treeName, day).replace(/\.html$/, '');
        const sub = overlay?.querySelector('.kst-sub')?.textContent ?? '';
        const living = countLivingPersons(r.data);
        const html = healthReportFileHtml(title, `<main><h1>${esc(h.title)}</h1><p class="sub">${esc(sub)}</p>
            ${living ? `<p class="kst-muted kst-pv">${privacyCountText(living, mode)}</p>` : ''}${body}</main>`, FILE_CSS, getCurrentLanguage());
        return { html, fileName: h.fileName(r.treeName.replace(/[\\/:*?"<>|]/g, '-'), day) };
    },

    /** "Save HTML" (§7): the report as one file (healthReportFile). */
    saveHealthReportHtml(r: HealthRun): void {
        const h = strings.health;
        const file = this.healthReportFile(r);
        if (!file) return;
        const { html } = file;
        try {
            const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = file.fileName;
            a.rel = 'noopener';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            this.showToast(h.saved, 4000, { kind: 'tree-health' });
        } catch { /* the browser refused the download */ }
    },

    /**
     * "Print" (§7, spec 151 O2): the protected document of "Save HTML", printed from a frame of its own
     * (never the window with the full names under it). The frame goes after the print.
     */
    printHealthReport(r: HealthRun): void {
        const file = this.healthReportFile(r);
        if (!file) return;
        document.getElementById(HEALTH_PRINT_FRAME_ID)?.remove();
        const frame = document.createElement('iframe');
        frame.id = HEALTH_PRINT_FRAME_ID;
        frame.setAttribute('aria-hidden', 'true');
        frame.tabIndex = -1;
        frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
        frame.addEventListener('load', () => {
            const w = frame.contentWindow;
            if (!w) { frame.remove(); return; }
            w.addEventListener('afterprint', () => setTimeout(() => frame.remove(), 0), { once: true });
            w.focus();
            w.print();
        }, { once: true });
        frame.srcdoc = file.html;
        document.body.appendChild(frame);
    },

    /** The window's line of what Print and Save HTML do with the living (N12): '' without living people. */
    healthPrivacyLineHtml(data: StromData): string {
        const living = countLivingPersons(data);
        if (!living) return '';
        const p = strings.privacy;
        return `<p class="kst-pv">${strings.health.outputsLine(privacyCountText(living, SettingsManager.getOutputPrivacy()))}`
            + ` · ${esc(p.originSettings(p.originSettingsLink))}</p>`;
    },

    /** The phone's "…" of the report (§8): Save HTML, Check again…. */
    openHealthMoreSheet(r: HealthRun): void {
        const h = strings.health;
        this.presentMenuSheet(h.title, [{
            rows: [
                { label: h.saveHtml, run: () => this.saveHealthReportHtml(r) },
                // Browse mode (spec 184 §11): no check from here.
                ...(r.browse ? [] : [{ label: h.checkAgain, run: () => this.healthCheckAgain(r) }]),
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
