/**
 * What was taken off a tree since its research was last told of it, of what
 * the tree's fingerprint (contentFingerprint) does not count: its files, their
 * titles, notes and dates, what was said about its houses, its lists and saved
 * views. Taken off with nothing else changed, it read as nothing to send. Kept
 * per thing touched (ResearchAutoState.filesTold): whether the research has it
 * as last told. A send is due while the tree differs from that — a thing taken
 * off, or put back (Undo) after its removal went; taken off and put back
 * before any send, nothing is due.
 */

import { placeKey } from './media.js';
import type { StromData } from './types.js';

/**
 * `<file id>|<place>` (a file of no place: `<file id>|`), `<file id>|~title` (~note, ~date), `~h|<house>|<what>`,
 * `~l|<list>`, `~v|<view>` → the research has it there as last told.
 */
export type FilesTold = Record<string, boolean>;

/** At most so many are kept: one that differs is enough for a send, and a send carries them all. */
export const FILES_TOLD_MAX = 500;
export const FILES_TOLD_KEY_MAX = 300;

type Told = Pick<StromData, 'media' | 'houses' | 'personLists' | 'tableViews'>;

/** `file`: where a file is; `text`: its title, note or date; `house`: what was said of a house; `list`: a list or a saved view. */
export type ToldKind = 'file' | 'text' | 'house' | 'list';
export function toldKind(key: string): ToldKind {
    if (key.startsWith('~h|')) return 'house';
    if (key.startsWith('~l|') || key.startsWith('~v|')) return 'list';
    return /\|~(title|note|date)$/.test(key) ? 'text' : 'file';
}

function thingsOf(data: Told): Set<string> {
    const out = new Set<string>();
    for (const [id, a] of Object.entries(data.media ?? {})) {
        out.add(`${id}|`);
        for (const p of a?.places ?? []) out.add(`${id}|${placeKey(p)}`);
        for (const f of ['title', 'note', 'date'] as const) if (a?.[f]?.trim()) out.add(`${id}|~${f}`);
    }
    for (const [id, h] of Object.entries(data.houses ?? {})) {
        if (h.name?.trim()) out.add(`~h|${id}|name`);
        if (h.location) out.add(`~h|${id}|location`);
        if (h.hideLocation) out.add(`~h|${id}|hide`);
        for (const m of h.merged ?? []) out.add(`~h|${id}|merged ${m}`);
        for (const s of h.split ?? []) out.add(`~h|${id}|split ${s}`);
        for (const e of h.revealInOutputs ?? []) out.add(`~h|${id}|reveal ${e}`);
    }
    for (const l of data.personLists ?? []) out.add(`~l|${l.id}`);
    for (const v of data.tableViews ?? []) out.add(`~v|${v.id}`);
    return out;
}

/** `told` with what `before` had and `after` has not; the same object when nothing was taken off. `files`: the research has the tree's files. */
export function noteFilesTakenOff(told: FilesTold | undefined, before: Told, after: Told, files = true): FilesTold | undefined {
    if (before.media === after.media && before.houses === after.houses && before.personLists === after.personLists && before.tableViews === after.tableViews) return told;
    const now = thingsOf(after);
    const all = thingsOf(before);
    const off = [...all].filter(k => {
        if (now.has(k) || told?.[k] !== undefined || k.length > FILES_TOLD_KEY_MAX) return false;
        const kind = toldKind(k);
        // A file gone whole is told as that, never also its title.
        if (kind === 'text' && !after.media?.[k.slice(0, k.lastIndexOf('|'))]) return false;
        return files || kind === 'house' || kind === 'list';
    });
    if (!off.length) return told;
    return Object.fromEntries([...Object.entries(told ?? {}), ...off.map(k => [k, true] as const)].slice(-FILES_TOLD_MAX));
}

/** What of `kinds` the tree has otherwise than its research was last told: taken off (`off`), or put back since. */
export function toldDifferences(told: FilesTold | undefined, data: Told, kinds: readonly ToldKind[]): { key: string; off: boolean }[] {
    const keys = Object.entries(told ?? {}).filter(([k]) => kinds.includes(toldKind(k)));
    if (!keys.length) return [];
    const now = thingsOf(data);
    return keys.filter(([k, has]) => now.has(k) !== has).map(([key, has]) => ({ key, off: has }));
}

/** After a send of `sent` that carried all of `kinds`: what it left out stays noted (put back later, it is due); other kinds as they were. */
export function filesToldAfterSend(told: FilesTold | undefined, sent: Told, kinds: readonly ToldKind[] = ['file', 'text']): FilesTold | undefined {
    const now = thingsOf(sent);
    const left = Object.entries(told ?? {}).filter(([k]) => !kinds.includes(toldKind(k)) || !now.has(k))
        .map(([k, has]): [string, boolean] => [k, kinds.includes(toldKind(k)) ? false : has]);
    return left.length ? Object.fromEntries(left) : undefined;
}

/** `told` without `kinds` (a version of the research with them was loaded: the tree has them as it does). */
export function filesToldWithout(told: FilesTold | undefined, kinds: readonly ToldKind[]): FilesTold | undefined {
    const left = Object.entries(told ?? {}).filter(([k]) => !kinds.includes(toldKind(k)));
    return left.length ? Object.fromEntries(left) : undefined;
}
