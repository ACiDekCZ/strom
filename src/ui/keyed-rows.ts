/**
 * The rows of a list standing open brought to `next` in place (each row's
 * `data-row-key` says what it shows): a row with the same key stays the very
 * element it was — its focus, a finger on it, its second line — only what came
 * is added and what went is removed. A focused row that went hands the focus
 * to the one in its place. Returns the rows standing now.
 */
export function syncKeyedRows(shown: readonly HTMLElement[], next: readonly HTMLElement[]): HTMLElement[] {
    const list = shown[0]?.parentElement;
    if (!list) return [...shown];
    const end = shown[shown.length - 1].nextSibling;
    const focused = shown.findIndex(el => el === document.activeElement);
    const kept = new Map(shown.map(el => [el.dataset.rowKey, el]));
    const rows = next.map(el => {
        const was = kept.get(el.dataset.rowKey);
        if (!was) return el;
        kept.delete(el.dataset.rowKey);
        was.id = el.id;
        return was;
    });
    for (const el of shown) if (!rows.includes(el)) el.remove();
    let after: ChildNode | null = end;
    for (const el of [...rows].reverse()) {
        if (el.parentElement !== list || el.nextSibling !== after) list.insertBefore(el, after);
        after = el;
    }
    if (focused >= 0 && document.activeElement !== shown[focused]) {
        const to = rows.includes(shown[focused]) ? shown[focused] : rows[Math.min(focused, rows.length - 1)];
        to?.focus({ preventScroll: true });
    }
    return rows;
}
