/**
 * Writes of this app on their way to a research's bridge (Awaiting action, directions, runs, a verification).
 *
 * The research may commit such a write (its answer then says the new `head`, written on its `parent`) and its
 * stream or the next status says that head too — sometimes before the write's answer has come back. Following
 * read such a head as a change made elsewhere and loaded the tree once more for a version that is the tree's
 * own (the e2e of "Sent committed by the research": three loads instead of two on a loaded runner). A change
 * heard while a write to the same bridge is on its way waits for its answer (researchTakeOwnWriteHead takes the
 * head first), at most OWN_WRITE_WAIT_MS, so a long upload never holds following up for long.
 */

/** The longest a change of the followed research waits for a write of this app to the same bridge. */
export const OWN_WRITE_WAIT_MS = 5000;

const running = new Map<string, number>();
const waiters = new Map<string, Array<() => void>>();

/**
 * A write to `base` is on its way until `job` settles. It counts as settled a task later, so whatever awaited
 * its answer (taking the research's new head) has run by then.
 */
export function noteOwnWrite(base: string, job: Promise<unknown>): void {
    running.set(base, (running.get(base) ?? 0) + 1);
    const done = (): void => {
        setTimeout(() => {
            const left = (running.get(base) ?? 1) - 1;
            if (left > 0) {
                running.set(base, left);
                return;
            }
            running.delete(base);
            const wake = waiters.get(base) ?? [];
            waiters.delete(base);
            for (const w of wake) w();
        }, 0);
    };
    job.then(done, done);
}

/** Whether a write of this app to `base` is on its way. */
export function ownWriteRunning(base: string): boolean {
    return (running.get(base) ?? 0) > 0;
}

/**
 * Resolves once no write of this app to `base` is on its way (at once when none is), or after `maxMs` at the
 * latest.
 */
export function ownWritesSettled(base: string, maxMs: number = OWN_WRITE_WAIT_MS): Promise<void> {
    if (!ownWriteRunning(base)) return Promise.resolve();
    return new Promise(resolve => {
        let over = false;
        const finish = (): void => {
            if (over) return;
            over = true;
            clearTimeout(timer);
            resolve();
        };
        const timer = setTimeout(finish, maxMs);
        const list = waiters.get(base) ?? [];
        list.push(finish);
        waiters.set(base, list);
    });
}
