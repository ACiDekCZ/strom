/**
 * A task handed over to another person or computer (spec 201): what a refused write of it says and how its item of
 * Awaiting a reply reads. Taken back in the app where the research can (`task.handover`), else in its command line.
 */

import { researchTaskRef, type LiveWaiting, type TaskHanded } from './research-link.js';
import { waitingDayShown } from './research-waiting-write.js';
import { handedDaysOf, handedOf, handoverMaking } from './task-handover-view.js';
import type { LiveHandover } from './task-handover.js';
import { getStringsForLang, type Language } from './strings.js';

/** The research's code of a refused write of such a task (409; `params`: task, to, since). */
export const TASK_HANDED_CODE = 'task.handed';

/** The key of the research's group of these tasks (its name comes in the research's language; here the app's word). */
export const HANDED_GROUP = 'handed';

/** Whether the research shown lets the app take a task back (told with each status). */
let takenBackHere = false;
export function noteHandedTakenBackHere(on: boolean): void { takenBackHere = on; }

/** Why a write of a task handed over was refused: to whom, since when (each when said) and where it is taken back. */
export function taskHandedText(h: TaskHanded | undefined, lang: Language, now: number = Date.now()): string {
    const L = getStringsForLang(lang).live;
    return (takenBackHere ? L.handover.handedBlocks : L.taskHanded)(h?.to ?? '', h?.since ? waitingDayShown(h.since, now, lang) : '');
}

/**
 * An item handed over in one line: "handed over to Karel · 12/25 · 2 results back". With what the research says of its
 * handovers: the file being made, no result yet, after 30 days how long.
 */
export function waitingHandedLine(w: LiveWaiting, lang: Language, now: number = Date.now(), handover?: LiveHandover): string {
    const L = getStringsForLang(lang).live;
    const h = w.handed;
    const task = researchTaskRef(w.id) ?? w.id;
    const more = handedOf(handover, task);
    const job = handoverMaking(handover, task);
    const state = !more ? '' : job ? L.handover.handedMaking(job.done ?? 0, job.total ?? 0) : more.remind ? L.handover.handedDays(handedDaysOf(more, now)) : L.handover.handedNoResult;
    return [
        L.waitingHandedTo(h?.to ?? ''),
        h?.since ? waitingDayShown(h.since, now, lang) : '',
        h?.results ? L.waitingHandedResults(h.results) : state,
    ].filter(Boolean).join(' · ');
}

/** What an answer form of a task needs to be told (`setHanded`), without the DOM. */
export interface HandedForm { readonly task: string; setHanded(why: string | null): void }

/**
 * The open answer forms by the list as the research says it now: one of a task handed over says why nothing can be
 * written, one of a task taken back no longer does. A task gone from the list says nothing here.
 */
export function syncHandedForms(waiting: readonly LiveWaiting[], forms: Iterable<HandedForm>, lang: Language, now: number = Date.now()): void {
    for (const form of forms) {
        const w = waiting.find(x => researchTaskRef(x.id) === form.task);
        if (w) form.setHanded(w.kind === 'handed' ? taskHandedText(w.handed, lang, now) : null);
    }
}

/** The item an answer goes to: as the list says it now, but as it was before it was handed over (its kind, what it waits for). */
export function answeredItem(waiting: readonly LiveWaiting[], w: LiveWaiting): LiveWaiting {
    const now = waiting.find(x => x.id === w.id);
    return now && now.kind !== 'handed' ? now : w;
}
