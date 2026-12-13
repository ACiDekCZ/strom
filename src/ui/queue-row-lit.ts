/**
 * A task's row of the overview's Queue lit with the "Line" selection for a while (spec 185 §3: "Queue ›" of the
 * toast of an answer taken). The row is drawn anew by every status: while lit, each drawing of it carries `is-lit`.
 */

/** How long the row stays lit. */
export const QUEUE_ROW_LIT_MS = 4000;

let lit: { id: string; until: number } | null = null;

/** The task's row lit from now (any other one no longer). */
export function lightQueueRow(id: string, now = Date.now()): void {
    lit = { id, until: now + QUEUE_ROW_LIT_MS };
}

/** The task's row is lit now. */
export function queueRowLit(id: string, now = Date.now()): boolean {
    return !!lit && lit.id === id && now < lit.until;
}
