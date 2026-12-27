/**
 * An action of a handover left without an answer (spec 201): nobody knows whether the research did it. The research
 * is only asked until it answers again — nothing is sent once more by itself — and what it says is the truth: the
 * work it has, or that there is none.
 */
import type { HandoverJob, HandoverJobKind, LiveHandover } from './task-handover.js';

export const LOST_EVERY_MS = 2000;
/** Reads once nobody looks (the dialog closed) before the app stops asking: about ten minutes. */
export const LOST_ASIDE_MAX = 300;
/** Reads that say "not here" before the app says that nothing came of it: the request may still be under way. */
export const LOST_NONE = 2;

export interface LostAsk<T> {
    /** One read; null: no answer. */
    read: () => Promise<T | null>;
    /** Whether the answer shows the action done. */
    landed: (said: T) => boolean;
    /** Still wanted: the person did not ask for it again themselves meanwhile. */
    on: () => boolean;
    /** The dialog is open: asked for as long as it is. */
    watched: () => boolean;
    later?: (ms: number) => Promise<void>;
}

/** What the research says when it is back: done (its answer), `none` of it, or null: no longer asked. */
export async function lostOutcome<T>(a: LostAsk<T>): Promise<{ said: T } | 'none' | null> {
    const later = a.later ?? ((ms: number): Promise<void> => new Promise(done => { setTimeout(done, ms); }));
    let none = 0;
    for (let aside = 0; aside < LOST_ASIDE_MAX;) {
        await later(LOST_EVERY_MS);
        if (!a.on()) return null;
        const said = await a.read();
        if (!a.on()) return null;
        if (said === null) none = 0;
        else if (a.landed(said)) return { said };
        else if (++none >= LOST_NONE) return 'none';
        if (!a.watched()) aside++;
    }
    return null;
}

/** The work of these tasks the research has and this page did not know before it asked. */
export function lostJob(h: LiveHandover | undefined, kinds: readonly HandoverJobKind[], tasks: readonly string[], known: ReadonlySet<string>): HandoverJob | null {
    const same = (j: HandoverJob): boolean => kinds.includes(j.kind) && j.tasks.length === tasks.length && j.tasks.every(t => tasks.includes(t));
    return h?.jobs?.find(j => !known.has(j.id) && same(j)) ?? null;
}

/** Whether taking tasks back is done: those asked for are no longer of that handover (none named: nothing of it is left). */
export function tookBack(h: LiveHandover | undefined, handover: string, tasks?: readonly string[]): boolean {
    return !!h && !Object.entries(h.handed).some(([task, m]) => m.handover === handover && (!tasks || tasks.includes(task)));
}
