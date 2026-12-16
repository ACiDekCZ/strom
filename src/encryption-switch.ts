/**
 * Switching the local encryption on or off (audit of 16. 12. 2026, point 1).
 *
 * Every stored record is brought to the target mode: the trees (with the
 * pooled photos their records name), then the side stores (backups, share
 * baselines, audit logs, the open tree's undo steps). Success is said only
 * once each tree as stored matches the target and no side record failed —
 * a refused write used to be followed by "Encryption enabled" with the tree
 * still in plain text (or "disabled" with it still asking for the password).
 *
 * The settings keep the write mode (the target, from the first step on) and,
 * until everything matches, the switch as pending — never the password. The
 * next unlock, or the next opening, finishes it (also after the page was
 * left midway: part of the trees may be converted already, so going back is
 * no answer). A switch on that encrypted nothing at all leaves encryption off.
 */

import { TreeManager } from './tree-manager.js';
import { SettingsManager } from './settings.js';
import { CryptoSession } from './crypto.js';
import { reencodeSideStores, reencodeMemoryImages, findAnyEncryptedRecord } from './encryption-migrate.js';
import type { TreeId } from './types.js';

export type EncryptionMode = 'on' | 'off';

/**
 * How a switch ended: `done` every stored record is in the target mode;
 * `unfinished` some are not (the switch stays pending, the password is still
 * needed); `unchanged` switching on encrypted nothing (encryption stays off).
 */
export type SwitchOutcome = 'done' | 'unfinished' | 'unchanged';

/** The stored form of a tree is the mode's (no record: nothing to convert). */
function inMode(form: { encrypted: boolean; media: string[] } | null, mode: EncryptionMode): boolean {
    if (!form) return true;
    const on = mode === 'on';
    const kind = on ? 'e:' : 'p:';
    return form.encrypted === on && form.media.every(id => id.startsWith(kind));
}

/** How many trees are not stored in the mode (one that cannot be read counts). */
export async function storedTreesNotIn(mode: EncryptionMode): Promise<number> {
    let n = 0;
    for (const tree of TreeManager.getTrees()) {
        try {
            if (!inMode(await TreeManager.storedForm(tree.id as TreeId), mode)) n++;
        } catch (err) {
            console.error('Checking the stored form of a tree failed', tree.id, err);
            n++;
        }
    }
    return n;
}

/**
 * Each tree not stored in the mode read and written again (confirmed, its
 * version kept). A tree that cannot be read or written is left as it is:
 * the check that follows counts it. `progress`: k of n trees.
 */
async function convertTrees(mode: EncryptionMode, progress?: (k: number, n: number) => void): Promise<void> {
    const trees = TreeManager.getTrees();
    let k = 0;
    for (const tree of trees) {
        progress?.(++k, trees.length);
        const id = tree.id as TreeId;
        try {
            if (inMode(await TreeManager.storedForm(id), mode)) continue;
            const read = await TreeManager.readTreeData(id);
            if (read.status !== 'ok') continue;
            await TreeManager.saveTreeDataConfirmed(id, read.data, { asStored: true, quiet: true });
        } catch (err) {
            console.error('Converting a tree to the encryption mode failed', id, err);
        }
    }
}

/**
 * Switch the encryption to `mode`: the write mode at once, then every stored
 * record converted and checked. The session must be unlocked when anything
 * encrypted is to be read or written (the old key off, the new key on).
 */
export async function switchEncryption(mode: EncryptionMode, progress?: (k: number, n: number) => void): Promise<SwitchOutcome> {
    const on = mode === 'on';
    SettingsManager.setEncryption(on, mode);
    let left: number;
    try {
        // Saves queued before the switch land first (in the new mode).
        await TreeManager.flush();
        await convertTrees(mode, progress);
        left = await reencodeSideStores();
        left += await storedTreesNotIn(mode);
    } catch (err) {
        console.error('Switching the encryption failed', err);
        left = 1;
    }
    if (left === 0) {
        SettingsManager.setEncryption(on, null);
        return 'done';
    }
    if (on && !(await anyEncryptedRecord())) {
        // Nothing got encrypted: encryption stays off, as it was.
        SettingsManager.setEncryption(false, null);
        await reencodeMemoryImages();
        return 'unchanged';
    }
    return 'unfinished';
}

/** Any encrypted record stored (when the storage cannot say: assumed so). */
async function anyEncryptedRecord(): Promise<boolean> {
    try {
        return (await findAnyEncryptedRecord()) !== null;
    } catch (err) {
        console.error('Looking for encrypted records failed', err);
        return true;
    }
}

/**
 * A switch left pending (a refused write, the page left midway), at an
 * opening or right after the unlock: `none` nothing pending; `needs-unlock`
 * encrypted records wait for the password first; otherwise the switch was
 * run (or, switching on, nothing was encrypted yet: `unchanged`).
 */
export async function settlePendingSwitchAtStart(): Promise<'none' | 'needs-unlock' | SwitchOutcome> {
    const mode = SettingsManager.getEncryptionPending();
    if (!mode) return 'none';
    if (CryptoSession.isUnlocked()) return switchEncryption(mode);
    // A state rescued when the page was left (written at start, plain only) lands first.
    await TreeManager.flush();
    if (await anyEncryptedRecord()) return 'needs-unlock';
    if (mode === 'on') {
        SettingsManager.setEncryption(false, null);
        return 'unchanged';
    }
    // Switching off with nothing encrypted left: only the side stores and the check (no key needed).
    return switchEncryption('off');
}
