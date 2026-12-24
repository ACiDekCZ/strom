/**
 * The keyboard's focus over a redraw that rebuilds a part of the page: a window drawn anew when the research's state
 * comes over the bridge would otherwise drop the focus to the page, with no key pressed.
 */

/** What says which control it is: words that change with its state (pressed, its label) are left out. */
function controlSelector(el: HTMLElement): string {
    if (el.id) return `#${CSS.escape(el.id)}`;
    const act = el.dataset.hpAct;
    if (act) return `[data-hp-act="${CSS.escape(act)}"]`;
    const first = el.classList[0];
    return el.tagName.toLowerCase() + (first ? `.${CSS.escape(first)}` : '');
}

/**
 * Call before `root` is drawn anew; what it returns gives the focus back to the same control (the same place among
 * those alike). Nothing is focused when the focus was elsewhere, has moved meanwhile, or the control is gone,
 * disabled or no longer one of as many.
 */
export function keepRedrawFocus(root: HTMLElement): () => void {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement) || el === root || !root.contains(el)) return () => {};
    const selector = controlSelector(el);
    const before = [...root.querySelectorAll<HTMLElement>(selector)];
    const at = before.indexOf(el);
    return () => {
        const now = document.activeElement;
        if (now && now !== document.body && now.isConnected) return;
        const after = [...root.querySelectorAll<HTMLElement>(selector)];
        if (after.length !== before.length) return;
        const again = after[at];
        if (again && !(again as HTMLButtonElement).disabled) again.focus({ preventScroll: true });
    };
}
