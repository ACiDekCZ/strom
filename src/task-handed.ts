/**
 * A task handed over to another person or computer (spec 201): what a refused write of it says and how its item of
 * Awaiting a reply reads. Handing over and taking back is done only in the research's command line.
 */

import type { LiveWaiting, TaskHanded } from './research-link.js';
import { waitingDayShown } from './research-waiting-write.js';
import { getStringsForLang, type Language } from './strings.js';

/** The research's code of a refused write of such a task (409; `params`: task, to, since). */
export const TASK_HANDED_CODE = 'task.handed';

/** The key of the research's group of these tasks (its name comes in the research's language; here the app's word). */
export const HANDED_GROUP = 'handed';

/** Why a write of a task handed over was refused: to whom, since when (each when said) and where it is taken back. */
export function taskHandedText(h: TaskHanded | undefined, lang: Language, now: number = Date.now()): string {
    return getStringsForLang(lang).live.taskHanded(h?.to ?? '', h?.since ? waitingDayShown(h.since, now, lang) : '');
}

/** An item handed over in one line: "handed over to Karel · 12/25 · 2 results back". */
export function waitingHandedLine(w: LiveWaiting, lang: Language, now: number = Date.now()): string {
    const L = getStringsForLang(lang).live;
    const h = w.handed;
    return [
        L.waitingHandedTo(h?.to ?? ''),
        h?.since ? waitingDayShown(h.since, now, lang) : '',
        h?.results ? L.waitingHandedResults(h.results) : '',
    ].filter(Boolean).join(' · ');
}
