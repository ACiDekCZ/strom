/**
 * A read the overview's own window asks of the main window at a moment the
 * main one cannot give it: it is being reloaded, has just lost the research or
 * is connecting to it again. That lasts seconds and ends by itself, so the
 * window asks again instead of saying the read failed.
 */

/** The main window's answer "not now": the research's session is being opened or restored. */
export const READ_AWAY = { ok: false as const, code: 'away' as const };

/** Between two askings. */
export const AWAY_RETRY_MS = 500;

const isAway = (v: unknown): boolean => v === null || v === undefined
    || (typeof v === 'object' && (v as { ok?: unknown }).ok === false && (v as { code?: unknown }).code === 'away');

/**
 * Ask until there is an answer, at most `waitMs` in all. `again`: whether it is
 * worth asking again (the main window is open and its research connected, as
 * last told). The last answer is given even when it is "not now".
 */
export async function askWhileAway(ask: (waitMs: number) => Promise<unknown>, waitMs: number, again: () => boolean): Promise<unknown> {
    let over = false;
    const timer = setTimeout(() => { over = true; }, waitMs);
    try {
        for (let left = waitMs; ; left -= AWAY_RETRY_MS) {
            const answer = await ask(Math.max(left, AWAY_RETRY_MS));
            if (!isAway(answer) || over || left <= AWAY_RETRY_MS || !again()) return answer;
            await new Promise(r => setTimeout(r, AWAY_RETRY_MS));
            if (over || !again()) return answer;
        }
    } finally {
        clearTimeout(timer);
    }
}
