/**
 * The sentences of the summary (spec 204 §8, §9) on the page: each opens on
 * the people it speaks of and leads to the step that changes it. Step 5
 * draws them before the write, step 6 in the past tense, without Change.
 */

import { strings } from '../../strings.js';
import type { SummaryKey, SummaryLine } from '../summary.js';
import { escapeHtml } from './context.js';
import type { PlanLine, PlanListGroup } from './step5-plan.js';

/** One person (or decision) under a sentence. */
export interface SumRow {
    name: string;
    years: string;
    text: string;
    living: boolean;
}

/** So many people under a sentence; the rest is in the detailed list. */
export const SUM_ROWS = 8;

/** Sentences whose lines are a detail each: several of one person (or couple) become one row. */
const BY_PERSON: ReadonlySet<SummaryKey> = new Set(['fills', 'couples', 'changes', 'decided']);

/** The rows of a sentence, from the lines of the detailed list it names and the decided conflicts of relations. */
export function sumRows(line: SummaryLine, groups: readonly PlanListGroup[], relations: readonly SumRow[]): SumRow[] {
    const want = new Set(line.keys);
    const lines: PlanLine[] = groups.filter(g => line.groups.includes(g.key)).flatMap(g => [...g.lines, ...g.kept].filter(l => want.has(l.key)));
    const row = (l: PlanLine): SumRow => ({ name: l.name, years: l.years, text: l.text, living: !!l.living });
    if (!BY_PERSON.has(line.key)) return [...lines.map(row), ...relations];
    const people = new Map<string, SumRow>();
    for (const l of lines) {
        const id = l.key.slice(2).split('|')[0];
        const had = people.get(id);
        if (had) had.text = [had.text, l.text].filter(Boolean).join('; ');
        else people.set(id, row(l));
    }
    return [...people.values(), ...relations];
}

/** A sentence's own name on the page: two of one kind (a group's own tree) stay apart. */
export function sumId(line: SummaryLine, i: number): string {
    return `${line.key}-${i}`;
}

export interface SumListOptions {
    open: ReadonlySet<string>;
    rows(line: SummaryLine): SumRow[];
    /** Written: nothing to change any more. */
    past: boolean;
    /** Under the opened sentence about unknown parents: what it means, and the way to keep them. */
    unknown?: { note: string; keep: string };
}

/** The list of the sentences (`ul.merge-sum`). */
export function sumListHtml(lines: readonly SummaryLine[], o: SumListOptions): string {
    const W = strings.mergeWizard;
    return `<ul class="merge-sum">${lines.map((l, i) => {
        const id = sumId(l, i);
        const opens = l.keys.length > 0 || l.relations.length > 0;
        const open = opens && o.open.has(id);
        const text = `<span class="merge-sum-text">${escapeHtml(l.text)}</span>`;
        const head = opens
            ? `<button type="button" class="merge-sum-line" data-sum="${id}" aria-expanded="${open}"${open ? ` aria-controls="merge-sum-${id}"` : ''}><span class="merge-sum-caret" aria-hidden="true">›</span>${text}</button>`
            : `<p class="merge-sum-line">${text}</p>`;
        const change = !o.past && l.step !== null
            ? `<button type="button" class="link-button merge-sum-change" data-sum-step="${l.step}" aria-label="${escapeHtml(l.key === 'added' ? `${W.pickSome} ${l.text}` : W.sumChangeAria(l.text))}">${escapeHtml(l.key === 'added' ? W.pickSome : W.sumChange)}</button>` : '';
        return `<li class="merge-sum-item${open ? ' is-open' : ''}" data-sum-key="${l.key}">${head}${change}${open ? bodyHtml(l, id, o) : ''}</li>`;
    }).join('')}</ul>`;
}

function bodyHtml(line: SummaryLine, id: string, o: SumListOptions): string {
    const W = strings.mergeWizard;
    const rows = o.rows(line);
    const shown = rows.length > SUM_ROWS + 1 ? rows.slice(0, SUM_ROWS) : rows;
    const items = shown.map(r => `<li class="merge-sum-row"><span class="merge-s5-name is-person">${escapeHtml(r.name)}</span>`
        + (r.years ? `<span class="merge-s5-years">${escapeHtml(r.years)}</span>` : '')
        + (r.living ? `<span class="merge-s5-tag">${escapeHtml(W.livingTag)}</span>` : '')
        + (r.text ? `<span class="merge-sum-what">${escapeHtml(r.text)}</span>` : '') + '</li>').join('');
    const more = rows.length > shown.length
        ? `<li class="merge-sum-row"><button type="button" class="link-button" data-sum-detail="${line.groups[0] ?? ''}">${escapeHtml(W.moreItems(rows.length - shown.length))}</button></li>` : '';
    const unknown = line.key === 'placeholders' && o.unknown
        ? `<p class="merge-step-note">${escapeHtml(o.unknown.note)} <button type="button" class="link-button" data-sum-step="4">${escapeHtml(o.unknown.keep)}</button></p>` : '';
    return `<div class="merge-sum-body" id="merge-sum-${id}"><ul class="merge-sum-rows">${items}${more}</ul>${unknown}</div>`;
}
