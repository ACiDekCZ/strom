/**
 * The devices of the research's sends in words (spec 094 K2.4): a conflict
 * between two sends named by the device each edit came from, and a send or a
 * line of the research's history from another browser marked "from …".
 * Every word here is read after "from" (a language's case follows it). A
 * device's name is never translated; without a name its id's first 8
 * characters stand in, this browser is "this browser", and a send that
 * named no device is "an earlier / the later send". Pure.
 */

import { strings } from './strings.js';
import { isThisDevice } from './device-client.js';
import type { ConflictSideDevice, ConflictSides } from './research-device.js';
import type { WaitingConflict } from './research-link.js';

/** Whether an id is this browser's (injected by tests). */
export type ThisDevice = (id: string) => boolean;

/** Characters of an id shown when a device has no name (as the research shows it). */
const ID_SHOWN = 8;

/** The id of a device paired at the research's gateway (spec 094 P3): the bridge writes it as a send's client. */
export const DEVICE_ID_PREFIX = 'dv_';

/** Whether a send's client is a device of the gateway (not a browser of the computer). */
export function isGatewayDevice(d: ConflictSideDevice | null | undefined): boolean {
    return !!d?.id && d.id.startsWith(DEVICE_ID_PREFIX);
}

/** A device's short name: the first part of "iPhone · Safari" (the whole name when it has no parts). */
export function shortDeviceName(name: string): string {
    return name.split(' · ')[0].trim() || name;
}

/**
 * Where a send or a line of the research's history came from, where the research has the gateway of the home
 * network's devices (spec 094 §9): a device by its name, the computer by its name (known on a device), another
 * browser as before, the agent; '' when not known (or this browser on the computer).
 */
export function sendSourceWords(client: ConflictSideDevice | null | undefined, byAgent: boolean, pc = '',
    thisDevice: ThisDevice = isThisDevice): string {
    const D = strings.device;
    if (client?.id) {
        if (isGatewayDevice(client)) return D.fromDevice(client.name || client.id.slice(0, ID_SHOWN));
        if (pc) return D.fromComputer(pc);
        const other = otherDeviceWords(client, thisDevice);
        return other ? strings.research.fromDevice(other) : '';
    }
    return byAgent ? D.byAgent : '';
}

/**
 * A device after "from": this browser, its name, or its id's first characters; '' when none is said. On a device
 * of the gateway (`pc`: its computer's name) a browser of the computer is that computer (spec 094 §9).
 */
export function deviceWords(d: ConflictSideDevice | null | undefined, thisDevice: ThisDevice = isThisDevice, pc = ''): string {
    if (!d?.id) return '';
    if (thisDevice(d.id)) return strings.conflict.device.thisBrowser;
    if (pc && !d.id.startsWith(DEVICE_ID_PREFIX)) return pc;
    return d.name || d.id.slice(0, ID_SHOWN);
}

/**
 * A send or a history line from another browser: that browser's words ('' for
 * this browser, or when the send named none — then nothing is added).
 */
export function otherDeviceWords(client: ConflictSideDevice | null | undefined, thisDevice: ThisDevice = isThisDevice): string {
    if (!client?.id || thisDevice(client.id)) return '';
    return deviceWords(client, thisDevice);
}

/** A conflict's two edits by device, per side: `user` the later send, `research` the earlier one whose value stands. */
export interface ConflictDeviceWords {
    user: string;
    research: string;
    /**
     * A side is a device of the gateway (spec 094 §9): each side's short words for its choice ("Keep from iPhone");
     * absent: the choices say the whole words, as before.
     */
    short?: { user: string; research: string };
}

/**
 * The two sides of a conflict between two sends in words (null: not such a
 * conflict, or none known here — shown as before). A side that named no device
 * is the earlier / the later send; two sides that would read the same (both
 * this browser, or one device twice) are told apart by their order.
 */
export function conflictDeviceWords(sides: ConflictSides | null | undefined, thisDevice: ThisDevice = isThisDevice,
    pc = ''): ConflictDeviceWords | null {
    if (!sides) return null;
    const d = strings.conflict.device;
    const user = deviceWords(sides.later, thisDevice, pc) || d.later;
    const research = deviceWords(sides.earlier, thisDevice, pc) || d.earlier;
    if (user === research) return { user: d.later, research: d.earlier };
    if (!isGatewayDevice(sides.later) && !isGatewayDevice(sides.earlier)) return { user, research };
    // A device's short name (its first part); two that would read the same keep their whole words.
    const shortOf = (side: ConflictSideDevice, words: string): string =>
        isGatewayDevice(side) && side.name && !thisDevice(side.id!) ? shortDeviceName(side.name) : words;
    const short = { user: shortOf(sides.later, user), research: shortOf(sides.earlier, research) };
    return { user, research, short: short.user === short.research ? { user, research } : short };
}

/** A side's choice: "Keep from iPhone" for a device of the gateway (spec 094 §9), else "Keep the edit from …". */
export function conflictKeepWords(words: ConflictDeviceWords, which: 'user' | 'research'): string {
    return words.short ? strings.device.keepFrom(words.short[which]) : strings.conflict.keepFrom(words[which]);
}

/** "edit from {earlier} × edit from {later}" (the research's order: the value standing there first). */
export function conflictDevicePair(words: ConflictDeviceWords): string {
    return strings.conflict.pair(words.research, words.user);
}

/** The same pair as a sentence of its own ("Edit from {earlier} × edit from {later}."). */
export function conflictDevicePairLine(words: ConflictDeviceWords): string {
    return strings.conflict.pairLine(words.research, words.user);
}

/**
 * The one pair said for several conflicts (a write's note): only when every one
 * of them is between the same two devices; null otherwise.
 */
export function sharedConflictWords(all: readonly (ConflictDeviceWords | null)[]): ConflictDeviceWords | null {
    if (all.length === 0 || all.some(w => !w)) return null;
    const first = all[0]!;
    return all.every(w => w!.user === first.user && w!.research === first.research) ? first : null;
}

/** What was deleted in the app, in words, by the research's kind of it ('' for a whole fact: its title names it). */
export function goneWhatWord(gone: string | undefined): string {
    const words = strings.changes.goneWhat;
    return gone && gone !== 'fact' ? words[gone] ?? words.other : '';
}

/** A waiting conflict's two sides in one line: a deletion (what of it), an older window's value beside the newer one, or both values. */
export function conflictSidesSaid(c: Pick<WaitingConflict, 'gone' | 'older'>, values: { user: string; research: string }): string {
    const k = strings.conflict;
    if (c.gone) return k.waitingGone(values.research, goneWhatWord(c.gone));
    const said = (v: string): string => v.trim() ? v : k.empty;
    return c.older ? k.waitingOlder(said(values.user), said(values.research)) : k.waitingSides(said(values.user), said(values.research));
}

/** A PERSON conflict's person by the research's name and year born (spec 175); undefined without a name. */
export function waitingConflictPersonName(c: Pick<WaitingConflict, 'name' | 'born'>): string | undefined {
    if (!c.name) return undefined;
    return c.born ? strings.conflict.personBorn(c.name, c.born) : c.name;
}
