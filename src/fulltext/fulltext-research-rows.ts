/**
 * The rows of the research in the search of the tree (spec 165 §7): a record of the research as a row of the
 * group "In the research" (its id and name with the match marked, the field and the snippet under it, "In the
 * queue ›" on a task, "Open in the research" with the terminal mark on the others), a house's story or history
 * as a row of Stories or Houses (the tree's house by its name), the subgroups' headings and the line of the
 * research's files. Plain HTML, shared by the toolbar's list and the panel of all results.
 */

import { strings } from '../strings.js';
import { researchLinkMark } from '../research-link.js';
import { researchActionLabel } from '../ui/research-open-mark.js';
import { FIND_SUBS, type FindRow, type FindSorted, type FindSub } from '../research-find.js';
import type { FtToken } from './fulltext-query.js';
import type { FtType } from './fulltext-index.js';
import { snippet } from './fulltext-snippet.js';
import { storyPlainText } from '../story-text.js';

function esc(s: string): string {
    return (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** The rows of the research shown in one subgroup before "Show all (n)" (the toolbar's list). */
export const FT_RES_SUB_LIMIT = 3;

/** The key of a row of the research among all of the list (a row's `data-res`). */
export function ftResKey(row: FindRow): string {
    return `${row.hit.type}|${row.hit.id}|${row.hit.field ?? ''}`;
}

/** What a row of the research does: the queue at its task, the overview's waiting, the house's page, the terminal. */
export type FtResAction = 'queue' | 'waiting' | 'house' | 'show';

export function ftResAction(row: FindRow): FtResAction {
    if (row.treeHouse) return 'house';
    if (row.hit.type === 'task') return row.hit.waiting ? 'waiting' : 'queue';
    return 'show';
}

/** The label of the research's field before a snippet ("what · …"), '' for a field shown without one. */
export function ftResFieldLabel(field: string | undefined): string {
    const F = strings.search.ft.field;
    switch (field) {
        case 'what': return F.what;
        case 'why': return F.why;
        case 'question': return F.question;
        case 'note': return F.note;
        case 'transcript': return F.transcript;
        case 'occupation': return F.occupation;
        case 'place': return F.place;
        case 'title': return F.title;
        case 'story': return F.story;
        case 'timeline': return F.timeline;
        default: return '';
    }
}

/**
 * The fields of the research (`strom find`'s `field`) written in markdown: a note, a story, a task's what and
 * why, a house's history. Their snippet is shown without markdown's marks; a name, a title, a place, an
 * occupation or a transcript as written (`_scan_.jpg` stays). A hit without a field (an older research) is read
 * as prose.
 */
const RES_PROSE_FIELDS: ReadonlySet<string> = new Set(['note', 'story', 'what', 'why', 'timeline']);

/** A research hit's snippet as the row shows it (`RES_PROSE_FIELDS`). */
export function ftResSnippetText(hit: { snippet: string; field?: string }): string {
    return hit.field === undefined || RES_PROSE_FIELDS.has(hit.field) ? storyPlainText(hit.snippet) : hit.snippet;
}

/** The text marked where the query matches it, whole. */
function marked(text: string, toks: readonly FtToken[]): string {
    return snippet(text, toks, Math.max(text.length, 1));
}

/** A row of the research (an option of the list): in "In the research", or a house's story / history in Stories / Houses. */
export function ftResRowHtml(row: FindRow, toks: readonly FtToken[]): string {
    const F = strings.search.ft;
    const hit = row.hit;
    const action = ftResAction(row);
    const nameText = row.treeHouse ? row.treeHouse.title : [hit.id, hit.label].filter(Boolean).join(' ');
    const complement = action === 'waiting' ? F.waiting : '';
    // The story's own group says what it is; the history in Houses and a record of the research say their field.
    const fieldLabel = row.treeHouse && hit.field === 'story' ? '' : ftResFieldLabel(hit.field);
    const snipSource = hit.snippet ? ftResSnippetText(hit) : '';
    const snipText = snipSource ? snippet(snipSource, toks, Math.max(120, snipSource.length)) : '';
    const snip = snipText ? `<div class="person-picker-match person-picker-snip">${fieldLabel ? `${esc(fieldLabel)} · ` : ''}${snipText}</div>` : '';
    const group = row.treeHouse ? (hit.field === 'story' ? F.group.story : F.group.house) : F.group.inres;
    const label = [group, nameText, complement].filter(Boolean).join(', ');
    let act = '';
    if (action === 'queue') {
        act = `<button type="button" class="link-button person-picker-resact" data-res-act="queue" tabindex="-1">${esc(F.inQueue)}</button>`;
    } else if (action === 'show') {
        act = `<button type="button" class="link-button person-picker-resact" data-res-act="show" tabindex="-1">`
            + `${researchActionLabel(F.openInResearch, researchLinkMark('open'), { size: 14 })}</button>`;
    }
    return `<div class="person-picker-item person-picker-hit person-picker-res sel-opt" data-sel-form="row" role="option" aria-selected="false"`
        + ` data-res="${esc(ftResKey(row))}" aria-label="${esc(label)}">`
        + `<span class="person-picker-name"><span class="person-picker-nm">${marked(nameText, toks)}</span>`
        + `${complement ? ` <span class="birth-year">· ${esc(complement)}</span>` : ''}</span>${snip}${act}</div>`;
}

/** A group's heading with the research in it: "Stories · 4 · including the research" (not an option). */
export function ftGroupHeadResHtml(type: FtType, label: string, n: number, withResearch: boolean): string {
    const F = strings.search.ft;
    const note = withResearch ? ` <span class="person-picker-group-note">· ${esc(F.inclResearch)}</span>` : '';
    return `<div class="person-picker-group" role="presentation" data-group="${type}">${esc(F.groupHead(label, n))}${note}</div>`;
}

/** The heading of a subgroup of "In the research" ("Tasks · 2"); `other` has none. */
function subHeadHtml(sub: FindSub, n: number): string {
    if (sub === 'other') return '';
    const F = strings.search.ft;
    return `<div class="person-picker-group person-picker-group--sub" role="presentation" data-sub="${sub}">${esc(F.groupHead(F.res[sub], n))}</div>`;
}

/** The line of the research's files: "In the research files: 4 lines › strom grep" with the terminal mark. */
export function ftResFilesHtml(files: FindSorted['files']): string {
    if (!files?.lines) return '';
    return `<div class="person-picker-note"><button type="button" class="link-button person-picker-resact person-picker-files">`
        + `${researchActionLabel(strings.search.ft.files(files.lines), researchLinkMark('open'), { size: 14 })}</button></div>`;
}

/**
 * The group "In the research" under its heading: the subgroups in their order, each with at most `limit` rows
 * ("Show all (n)" under a longer one; null: every row), the line of the files last. Each row drawn goes into `rows`.
 * `totals`: the counts as the research has them (the panel of all results; else the rows sent).
 * `collapsed`: some subgroup was cut. `houses`: the stories and histories of the tree's houses, first, when they
 * would come between rows already shown (the list of the search never moves a row it shows).
 */
export function ftResInresHtml(sorted: FindSorted, toks: readonly FtToken[], limit: number | null, rows: Map<string, FindRow>,
    totals?: { inres: number; subs: ReadonlyMap<FindSub, number> },
    houses: readonly { type: FtType; label: string; rows: readonly FindRow[] }[] = []): { html: string; collapsed: boolean } {
    const F = strings.search.ft;
    const extra = houses.reduce((n, g) => n + g.rows.length, 0);
    let html = ftGroupHeadResHtml('inres', F.group.inres, (totals?.inres ?? sorted.inres) + extra, false);
    let collapsed = false;
    for (const g of houses) {
        if (!g.rows.length) continue;
        html += `<div class="person-picker-group person-picker-group--sub" role="presentation" data-sub="tree-${g.type}">${esc(F.groupHead(g.label, g.rows.length))}</div>`;
        for (const row of limit === null ? g.rows : g.rows.slice(0, limit)) {
            rows.set(ftResKey(row), row);
            html += ftResRowHtml(row, toks);
        }
        if (limit !== null && g.rows.length > limit) {
            collapsed = true;
            html += `<button type="button" class="link-button person-picker-more" data-type="${g.type}">${esc(F.more(g.rows.length))}</button>`;
        }
    }
    for (const sub of FIND_SUBS) {
        const list = sorted.subs.get(sub);
        if (!list?.length) continue;
        html += subHeadHtml(sub, totals?.subs.get(sub) ?? list.length);
        const shown = limit === null ? list : list.slice(0, limit);
        for (const row of shown) {
            rows.set(ftResKey(row), row);
            html += ftResRowHtml(row, toks);
        }
        if (shown.length < list.length) {
            collapsed = true;
            html += `<button type="button" class="link-button person-picker-more" data-type="inres">${esc(F.more(list.length))}</button>`;
        }
    }
    html += ftResFilesHtml(sorted.files);
    return { html, collapsed };
}

/** The status line of the research under the chips: searching, or did not answer with "Try again" ('' otherwise). */
export function ftResNoteHtml(phase: 'pending' | 'failed' | null): string {
    const F = strings.search.ft;
    if (phase === 'pending') return esc(F.researchPending);
    if (phase === 'failed') {
        return `${esc(F.researchFailed)} <button type="button" class="link-button person-picker-whole person-picker-retry">${esc(strings.busy.retry)}</button>`;
    }
    return '';
}
