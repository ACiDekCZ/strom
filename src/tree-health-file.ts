/**
 * The tree check's Data issues section in the saved report (spec 091 §7,
 * verification 091 finding 1): its own template, not the window's DOM. The
 * findings by severity (Errors · To check · Leads, the window's words), by
 * group (the group's title as the window shows it), one finding a line (the
 * people with their years, the research's word, the detail), the names as
 * plain text (no links into the app), and the file's styles for it.
 *
 * Text is escaped as a text node is (&, <, >): the saved report then leaves
 * the living out by their names as written (healthLivingNames), quotes too.
 */

import { strings, getStringsForLang, getCurrentLanguage, type Language } from './strings.js';
import type { Person, PersonId, StromData } from './types.js';
import {
    groupValidationIssues, validationCounts, translateValidationType,
    type IssueSeverity, type ValidationGroup, type ValidationIssue,
} from './validation.js';
import { summaryKind } from './quality-dismiss.js';
import { yearOf } from './dates.js';
import { shownNameOrEmpty } from './person-name.js';
import { inferBirthUpperBounds, isLivingPerson, namedAsLiving, textPrivacyMode, type PrivacyMode } from './privacy.js';
import { livingIdsOf, protectForOutput } from './output-privacy.js';

/** The title of a group: the type's name; a possible duplicate without the old "(same name and birth year)". */
/**
 * The names a saved report leaves out (spec 091 §7, spec 151 K1.1/K1.3): of
 * the people living by the one rule of the outputs (their latest possible
 * birth inferred from the tree too), under the mode of Settings › Protecting
 * living people in outputs; full data leaves none out. Longest first, so a
 * longer name is replaced before a shorter one inside it.
 */
export function healthLivingNames(data: StromData, mode: PrivacyMode, currentYear: number = new Date().getFullYear()): string[] {
    if (mode === 'full') return [];
    const bounds = inferBirthUpperBounds(data);
    return Object.values(data.persons)
        .filter(p => !p.isPlaceholder && isLivingPerson(p, currentYear, bounds))
        .map(p => shownNameOrEmpty(p))
        .filter(n => n.length > 1)
        .sort((a, b) => b.length - a.length);
}

/**
 * What a saved or printed report writes in place of each living person's
 * name (spec 151, 091 §7; N12 of the review of 4 Dec 2026): the name as the
 * mode of Settings names them (initials, "Living person", "Living person"
 * with the surname; under "Leave out the living" as a text names them,
 * `textPrivacyMode`), "…" where the mode leaves no name. Longest name first,
 * so a longer name is replaced before a shorter one inside it; none at full
 * data.
 */
export function healthLivingReplacements(data: StromData, mode: PrivacyMode, currentYear: number = new Date().getFullYear()): [string, string][] {
    if (mode === 'full') return [];
    const bounds = inferBirthUpperBounds(data);
    const textMode = textPrivacyMode(mode);
    return Object.values(data.persons)
        .filter(p => !p.isPlaceholder && isLivingPerson(p, currentYear, bounds))
        .map((p): [string, string] => [shownNameOrEmpty(p), shownNameOrEmpty(namedAsLiving(p, textMode)).trim() || '…'])
        .filter(([n]) => n.length > 1)
        .sort((a, b) => b[0].length - a[0].length);
}

export function validationGroupTitle(type: string): string {
    return type === 'possibleDuplicate' ? strings.treeManager.valGroupPossibleDuplicate : translateValidationType(type);
}

/** The counts of the data issues (errors, to check, leads). */
export interface HealthCounts {
    errors: number;
    warnings: number;
    traces: number;
}

/**
 * Spec 184 §1: the data issues' counts in one form everywhere ("2 errors, 7 to check · 11 leads"): the
 * errors and what is to check (together the number of "Data issues"), the leads only after " · ", never
 * added to it. Nothing at all: "no errors".
 */
export function healthCountsText(c: HealthCounts, lang: Language = getCurrentLanguage()): string {
    return getStringsForLang(lang).health.countsText(c.errors, c.warnings, c.traces);
}

/** The same counts as HTML, the errors in red (`.tov-sum-err`). */
export function healthCountsHtml(c: HealthCounts, lang: Language = getCurrentLanguage()): string {
    const text = healthCountsText(c, lang);
    const err = c.errors > 0 ? getStringsForLang(lang).treeOverview.countErrors(c.errors) : '';
    if (!err || !text.startsWith(err)) return textEsc(text);
    return `<span class="tov-sum-err">${textEsc(err)}</span>${textEsc(text.slice(err.length))}`;
}

/** The summary sentence of the Data issues and the saved report, from the counts shown (spec 184 §1: the counts' one form). */
export function validationSummaryText(c: HealthCounts): string {
    return summaryKind(c) === null ? strings.treeManager.validationPassed : healthCountsText(c);
}

/** "* 1820, † 1881" of a person, or '' without either year. */
export function healthLifeYears(p: Person | undefined): string {
    if (!p) return '';
    const b = yearOf(p.birthDate);
    const d = yearOf(p.deathDate);
    return [b !== null ? `* ${b}` : '', d !== null ? `† ${d}` : ''].filter(Boolean).join(', ');
}

/** What the window shows of a finding besides the app's own word (the research's verdict, a shared event's sentence). */
export interface HealthFileRowExtra {
    /** The row's sentence as plain text (a verdict and its reason, a shared event's differences). */
    text?: string;
    hidePeople?: boolean;
    hideDetail?: boolean;
    /** Order inside the group: lower first (as the window). */
    rank?: number;
}

export interface HealthErrorsFileInput {
    /** The findings the window counts (healthErrorsShown: the marked ones and those set aside left out). */
    issues: readonly ValidationIssue[];
    data: StromData;
    extra?: (issue: ValidationIssue) => HealthFileRowExtra | null;
    /** The findings marked "not an error" (a line with their count). */
    dismissed?: number;
    /** The protection of the living (the mode of Settings; missing: full data). */
    privacy?: PrivacyMode;
    /** The year the living are judged by (default: this year). */
    year?: number;
}

type FileSeverity = 'error' | 'warning' | 'trace';

const textEsc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The severities in the window's order, each with its groups (the Problems split into Errors and To check). */
function fileParts(issues: readonly ValidationIssue[]): Array<{ id: FileSeverity; groups: ValidationGroup[]; count: number }> {
    const parts: Array<{ id: FileSeverity; groups: ValidationGroup[]; count: number }> = [];
    for (const sec of groupValidationIssues(issues, validationGroupTitle)) {
        const split: FileSeverity[] = sec.category === 'trace' ? ['trace'] : ['error', 'warning'];
        for (const id of split) {
            const groups = id === 'trace' ? sec.groups : sec.groups.filter(g => (g.severity === 'error') === (id === 'error'));
            const count = groups.reduce((n, g) => n + g.issues.length, 0);
            if (count > 0) parts.push({ id, groups, count });
        }
    }
    const order: FileSeverity[] = ['error', 'warning', 'trace'];
    return parts.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}

/** One finding: its people with their years, the research's word, what it is about, the detail. */
function fileRowHtml(issue: ValidationIssue, data: StromData, extra: HealthFileRowExtra | null, living: ReadonlySet<string>): string {
    const dup = issue.type === 'possibleDuplicate';
    // A person "Leave out the living" left out of the protected tree goes from the row too.
    const ids = extra?.hidePeople ? [] : (issue.personIds ?? []).filter(id => !living.has(id) || !!data.persons[id as PersonId]);
    const people = ids.map((id, k) => {
        const person = data.persons[id as PersonId];
        const name = person ? (shownNameOrEmpty(person) || id) : id;
        const years = healthLifeYears(person);
        const sep = k < ids.length - 1 ? (dup ? ' ×' : ',') : '';
        return `<span class="kf-person"><span class="kf-name">${textEsc(name)}</span>${years ? ` <span class="kf-years">(${textEsc(years)})</span>` : ''}${sep}</span>`;
    }).join(' ');
    // The godparent's detail begins with the name the row already shows (as the window).
    let detail = issue.detail ?? '';
    if (issue.subject && detail.startsWith(`${issue.subject} — `)) detail = detail.slice(issue.subject.length + 3);
    if (extra?.hideDetail) detail = '';
    // The detail of a finding about a protected living person writes their dates and places: never in the file (spec 166 K1.5).
    if (living.size && (issue.personIds ?? []).some(id => living.has(id))) detail = '';
    const lines = [
        issue.subject ? `<span class="kf-subject">${textEsc(issue.subject)}</span>` : '',
        people ? `<span class="kf-people">${people}</span>` : '',
        extra?.text ? `<span class="kf-text">${textEsc(extra.text)}</span>` : '',
        detail ? `<span class="kf-detail">${textEsc(detail)}</span>` : '',
    ].filter(Boolean);
    return `<li class="kf-row kf-row--${issue.severity === 'info' ? 'trace' : issue.severity}">${lines.join(' ')}</li>`;
}

/**
 * The Data issues section of the saved report: the summary sentence, then per
 * severity its heading and count, per group its title and count and its
 * findings, each on its own line. No buttons, no links, no attributes of the
 * app (data-person-id, data-tree-id).
 */
export function healthErrorsFileHtml(input: HealthErrorsFileInput): string {
    const s = strings.treeManager;
    const h = strings.health;
    // One protection for the outputs (spec 166 K1.5, finding 1 of the check of 4 Dec 2026): the rows are written from
    // the protected tree (the treeHealth row of OUTPUT_STEPS), so a living person keeps no more than the mode leaves
    // (no birth year under "Hide names"); under "Leave out the living" a finding of the living alone is not in the file.
    const mode = input.privacy ?? 'full';
    const year = input.year ?? new Date().getFullYear();
    const living: ReadonlySet<string> = mode === 'full' ? new Set() : livingIdsOf(input.data, year);
    const data = living.size ? protectForOutput(input.data, mode, 'treeHealth', { year, living }) : input.data;
    const issues = mode === 'omit' && living.size
        ? input.issues.filter(i => !(i.personIds?.length && i.personIds.every(id => living.has(id))))
        : input.issues;
    let html = '<div class="kf-errors">';
    if (issues.length === 0) {
        html += `<p class="kf-passed">${textEsc(s.validationPassed)}</p>`;
    } else {
        html += `<p class="kf-summary">${textEsc(validationSummaryText(validationCounts(issues)))}</p>`;
        const labels: Record<FileSeverity, string> = { error: h.filterErrors, warning: s.valProblems, trace: s.valLeads };
        for (const part of fileParts(issues)) {
            html += `<section class="kf-sev kf-sev--${part.id}"><h3 class="kf-sev-h"><span class="kf-dot" aria-hidden="true"></span>`
                + `${textEsc(labels[part.id])} <span class="kf-n">${part.count}</span></h3>`;
            // Two sentences, a space between them (the window's two spans).
            if (part.id === 'trace') html += `<p class="kf-intro">${textEsc(s.leadsIntro)} ${textEsc(s.leadsSkipped)}</p>`;
            for (const group of part.groups) {
                const extras = new Map(group.issues.map(i => [i, input.extra?.(i) ?? null]));
                const rows = group.issues.some(i => extras.get(i)?.rank !== undefined)
                    ? group.issues.map((issue, at) => ({ issue, at }))
                        .sort((a, b) => (extras.get(a.issue)?.rank ?? Infinity) - (extras.get(b.issue)?.rank ?? Infinity) || a.at - b.at)
                        .map(x => x.issue)
                    : group.issues;
                html += `<section class="kf-group kf-group--${severityClass(group.severity)}"><h4 class="kf-group-h">`
                    + `${textEsc(validationGroupTitle(group.type))} <span class="kf-n">${group.issues.length}</span></h4><ul class="kf-rows">`
                    + rows.map(issue => fileRowHtml(issue, data, extras.get(issue) ?? null, living)).join('')
                    + '</ul></section>';
            }
            html += '</section>';
        }
    }
    if (input.dismissed) html += `<p class="kf-dismissed">${textEsc(s.dismissedRow(input.dismissed))}</p>`;
    return html + '</div>';
}

const severityClass = (s: IssueSeverity): FileSeverity => s === 'info' ? 'trace' : s;

/**
 * The styles of the section in the saved report, on the file's tokens
 * (--kf-ink, --kf-muted, --kf-line, --kf-error, --kf-warning, --kf-trace),
 * the dark scheme with the rest of the file.
 */
export const HEALTH_ERRORS_FILE_CSS = `.kf-errors{display:flex;flex-direction:column;gap:6px}
.kf-summary{margin:0 0 4px;font-weight:500}.kf-passed{margin:0;color:var(--kf-muted)}
.kf-sev{margin-top:10px}.kf-sev-h{display:flex;align-items:center;gap:8px;margin:0 0 4px;font-size:15px}
.kf-dot{flex:none;width:9px;height:9px;border-radius:50%;background:var(--kf-trace)}
.kf-sev--error .kf-dot{background:var(--kf-error)}.kf-sev--warning .kf-dot{background:var(--kf-warning)}
.kf-n{font-weight:400;color:var(--kf-muted);font-variant-numeric:tabular-nums}
.kf-intro{margin:0 0 6px 17px;color:var(--kf-muted);font-size:14px}
.kf-group{margin:8px 0 0 17px}.kf-group-h{margin:0;font-size:14px;font-weight:600}
.kf-rows{list-style:none;margin:2px 0 0;padding:0}
.kf-row{display:flex;flex-direction:column;gap:1px;padding:6px 0 6px 12px;border-bottom:1px solid var(--kf-line);border-left:2px solid var(--kf-trace);overflow-wrap:anywhere}
.kf-row--error{border-left-color:var(--kf-error)}.kf-row--warning{border-left-color:var(--kf-warning)}
.kf-subject{font-weight:600}.kf-name{font-weight:500}.kf-years,.kf-detail,.kf-dismissed{color:var(--kf-muted)}
.kf-detail{font-size:13px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.kf-dismissed{margin:12px 0 0;font-size:14px}
@media(max-width:640px){.kf-group,.kf-intro{margin-left:0}}`;
