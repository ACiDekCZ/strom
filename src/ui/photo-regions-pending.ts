/**
 * Who is in a frame of a research's photo, shown before the research has
 * written it (point 8 of the check of spec 188): the person or house picked
 * is on the frame at once, its label quietly "saving…" until the write ends;
 * a write the research refused takes the frame back to what it was, with
 * "Couldn't save · Try again" by it and in the panel (Try again repeats the
 * same write). The tree's own photos are written at once and never here.
 *
 * Kept by the research's file id (the viewer can close and open again while
 * a slow write goes on); a new write of a frame drops its earlier failure.
 */

import type { PhotoRegion } from '../types.js';
import { RegionEdit, applyRegionEdit } from '../photo-regions.js';

/** A frame's state while (or after) its write: saving, or refused with the way to try again. */
export type RegionWriteNote = { state: 'saving' } | { state: 'failed'; retry: () => void; who: string; why?: string };

interface PendingWrite {
    token: number;
    edit: RegionEdit<PhotoRegion>;
    /** The frames it changes or takes away. */
    ids: string[];
    note: RegionWriteNote;
}

const pending = new Map<string, PendingWrite[]>();
let tokens = 0;

function touched(edit: RegionEdit<PhotoRegion>): string[] {
    return [...edit.put.map(r => r.id), ...edit.remove];
}

/** A write of a file's frames begins: shown at once; an earlier failure of the same frames goes. Its token ends it. */
export function regionsWriteBegins(fileId: string, edit: RegionEdit<PhotoRegion>): number {
    const ids = touched(edit);
    const list = (pending.get(fileId) ?? []).filter(w => w.note.state !== 'failed' || !w.ids.some(id => ids.includes(id)));
    const token = ++tokens;
    list.push({ token, edit, ids, note: { state: 'saving' } });
    pending.set(fileId, list);
    return token;
}

/** The write went through (its frames now as the research has them). */
export function regionsWriteDone(fileId: string, token: number): void {
    const list = (pending.get(fileId) ?? []).filter(w => w.token !== token);
    if (list.length) pending.set(fileId, list);
    else pending.delete(fileId);
}

/** The research refused the write: its frames back as they were, the failure by them until tried again. */
export function regionsWriteFailed(fileId: string, token: number, failed: { retry: () => void; who: string; why?: string }): void {
    const w = pending.get(fileId)?.find(x => x.token === token);
    if (w) w.note = { state: 'failed', ...failed };
}

/** The frames shown: the stored ones with the writes still going on (a refused one is not applied). */
export function regionsShown(fileId: string | undefined, stored: PhotoRegion[]): PhotoRegion[] {
    const list = fileId ? pending.get(fileId) : undefined;
    if (!list?.length) return stored;
    let out = stored;
    for (const w of list) if (w.note.state === 'saving') out = applyRegionEdit(out, w.edit);
    return out;
}

/** A frame's note: saving (the newest write of it), or its failure. */
export function regionWriteNote(fileId: string | undefined, regionId: string): RegionWriteNote | null {
    const list = fileId ? pending.get(fileId) : undefined;
    if (!list) return null;
    for (let i = list.length - 1; i >= 0; i--) {
        const w = list[i];
        if (w.edit.put.some(r => r.id === regionId)) return w.note;
    }
    return null;
}

/** The refused writes of a file (the panel's line each: who, Try again). */
export function regionsWriteFailures(fileId: string | undefined): Array<{ who: string; retry: () => void; why?: string }> {
    const list = fileId ? pending.get(fileId) : undefined;
    return (list ?? []).flatMap(w => w.note.state === 'failed' ? [{ who: w.note.who, retry: w.note.retry, ...(w.note.why ? { why: w.note.why } : {}) }] : []);
}

/** Tests: nothing pending. */
export function resetRegionsPendingForTests(): void {
    pending.clear();
}
