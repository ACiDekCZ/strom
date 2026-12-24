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

/** How long a branch's row stays lit ("Show the branch" of an item outside the directions, spec 050), or until the next click. */
export const BRANCH_ROW_LIT_MS = 10_000;

let litBranch: { id: string; until: number } | null = null;

/** The branch's row lit from now (null: none any longer). */
export function lightBranchRow(id: string | null, now = Date.now()): void {
    litBranch = id ? { id, until: now + BRANCH_ROW_LIT_MS } : null;
}

/** The branch's row is lit now. */
export function branchRowLit(id: string, now = Date.now()): boolean {
    return !!litBranch && litBranch.id === id && now < litBranch.until;
}

/** The task's row is lit now. */
export function queueRowLit(id: string, now = Date.now()): boolean {
    return !!lit && lit.id === id && now < lit.until;
}
