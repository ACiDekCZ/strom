/**
 * A list narrowed by a state (spec 211 K4): chips "All · n" and one for each state that occurs, one picked at a time.
 * Plain data in, HTML out; the window keeps what is picked and draws the list again. A state nothing is in has no chip
 * (K4.2), and a picked one that emptied is told by the list itself (`stateFilterEmptyHtml`), with the way back to All.
 * The counts are of the whole list, whatever the search beside it holds.
 */

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export interface StateChip<S extends string> {
    state: S;
    n: number;
}

/** The states that occur among the items, in the given order; `of` null: an item of no state (only All has it). */
export function stateChips<T, S extends string>(items: readonly T[], of: (item: T) => S | null, order: readonly S[]): StateChip<S>[] {
    const n = new Map<S, number>();
    for (const item of items) {
        const state = of(item);
        if (state) n.set(state, (n.get(state) ?? 0) + 1);
    }
    return order.filter(s => n.has(s)).map(state => ({ state, n: n.get(state)! }));
}

/** The row of chips; '' when there is nothing to choose between (every item in one state, or none) and nothing is picked. */
export function stateFilterHtml<S extends string>(o: {
    chips: readonly StateChip<S>[]; total: number; picked: S | ''; title: string; all: string; label: (state: S) => string;
}): string {
    if (!o.picked && !o.chips.some(c => c.n < o.total)) return '';
    const chip = (state: S | '', label: string, n: number): string =>
        `<button type="button" class="hd-chip sel-opt" data-state-filter="${esc(state)}" aria-pressed="${state === o.picked}">`
        + `${esc(label)} <span class="hd-chip-n">${n}</span></button>`;
    return `<div class="hd-chips state-filter" role="group" aria-label="${esc(o.title)}">${chip('', o.all, o.total)}`
        + `${o.chips.map(c => chip(c.state, o.label(c.state), c.n)).join('')}</div>`;
}

/** Nothing left by the filter: the window's sentence and "Clear filter". */
export function stateFilterEmptyHtml(text: string, clear: string): string {
    return `<p class="archives-p">${esc(text)} <button type="button" class="link-button" data-state-filter="">${esc(clear)}</button></p>`;
}
