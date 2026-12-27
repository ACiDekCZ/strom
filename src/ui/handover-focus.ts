/**
 * Where the focus goes when a dialog of a handed-over task closes. What opened it may be gone by then: a task just handed over
 * left the queue for its own list, a returned one changed its row. The keyboard and a screen reader stay at the task, or at least
 * in the overview, never at the top of the page.
 */

function takes(e: HTMLElement | null | undefined): boolean {
    if (!e?.isConnected) return false;
    e.focus({ preventScroll: true });
    return document.activeElement === e;
}

/** The opener; else a control of the same task in the overview; else the overview's first control. */
export function focusBack(from: HTMLElement | null, also = ''): void {
    if (takes(from)) return;
    if (!from) return;
    const overview = document.getElementById('research-overview');
    if (!overview) return;
    const task = from.dataset.task ?? from.closest<HTMLElement>('[data-task]')?.dataset.task ?? '';
    const near = [
        ...(also ? overview.querySelectorAll<HTMLElement>(also) : []),
        ...(task ? overview.querySelectorAll<HTMLElement>(`button[data-task="${CSS.escape(task)}"], [data-task="${CSS.escape(task)}"] button`) : []),
        ...overview.querySelectorAll<HTMLElement>('button'),
    ];
    for (const e of near) if (takes(e)) return;
}
