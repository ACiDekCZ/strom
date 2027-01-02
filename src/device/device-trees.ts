/**
 * The research's trees a device may open, kept as the computer has them now
 * (spec 094, "the list of researches renews itself"): every status the gateway
 * gives a device says them in `device.trees`, in the shape of the pairing's
 * answer. A list other than the one kept is stored in the pairing and told to
 * who shows it. Missing (Strom Research 1.48 or older), not a list or empty:
 * nothing changes.
 *
 * Only the list changes here: a tree gone from it stays on the device with its
 * edits, and what is open stays open.
 */

import { deviceTreesOf, pairingNow, patchPairing, type DeviceTree } from './device-store';
import { setResearchDeviceTrees } from '../research-link.js';

const listeners = new Set<() => void>();

/** `cb` called after the trees offered changed. Returns the unsubscribe. */
export function onDeviceTrees(cb: () => void): () => void {
    listeners.add(cb);
    return () => listeners.delete(cb);
}

function sameTrees(a: readonly DeviceTree[], b: readonly DeviceTree[]): boolean {
    return a.length === b.length && a.every((t, i) => t.id === b[i].id && t.name === b[i].name && !!t.archive === !!b[i].archive);
}

/** The trees a status (`/status`, the stream's `hello`) says this device may open, taken in. True: the list changed. */
export function noteDeviceTrees(status: unknown): boolean {
    const device = (status as { device?: { trees?: unknown } | null } | null | undefined)?.device;
    const trees = deviceTreesOf(device?.trees);
    const pairing = pairingNow();
    // Unpaired meanwhile: a late status brings nothing back.
    if (!trees.length || !pairing || sameTrees(trees, pairing.trees)) return false;
    // In the page at once; not stored (a full disk): the next start takes it from its first status again.
    void patchPairing({ trees }).catch(() => undefined);
    setResearchDeviceTrees(trees.map(t => t.id));
    for (const cb of [...listeners]) {
        try { cb(); } catch { /* a listener's failure stays its own */ }
    }
    return true;
}
