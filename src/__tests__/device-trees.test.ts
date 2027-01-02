import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    setDeviceKv, memoryKv, savePairing, loadPairing, pairingNow, forgetPairing, chooseTree, chosenTreeId, patchPairing, hasPairingMark,
    type DeviceKv, type DevicePairing,
} from '../device/device-store';
import { noteDeviceTrees, onDeviceTrees } from '../device/device-trees';
import { deviceTreeChoices } from '../device/device-start';
import { setResearchDeviceState, researchDeviceState } from '../research-link';

/** The list of researches renews itself on a paired device (spec 094): `device.trees` of a status. Invented data only. */

const A = { id: 'pychavkovi', name: 'Pýchavkovi z Mlýnků' };
const B = { id: 'hrotkovi', name: 'Hrotkovi' };
const C = { id: 'mlynarovi', name: 'Mlynářovi' };
const key = (n: number): Uint8Array => new Uint8Array(32).fill(n);

const PAIRING: DevicePairing = {
    deviceId: 'dv_abcdefghijklmnop', key: key(7), name: 'iPhone · Safari', kind: 'phone', computer: { name: 'Pracovna.local', label: 'Pracovna' },
    trees: [A, B], treeId: A.id, origin: 'http://192.168.1.20:47800', pairedAt: '2026-11-24T10:30:00.000Z',
};
const said = (trees: unknown): unknown => ({ ok: true, device: { id: PAIRING.deviceId, actions: [], trees } });

let kv: DeviceKv;
let told: number;
let off: () => void;

/** The pairing as the next start reads it (from the storage, not from the page). */
async function stored(): Promise<DevicePairing | null> {
    await new Promise(r => setTimeout(r, 0));
    setDeviceKv(kv);
    return loadPairing();
}

beforeEach(async () => {
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } });
    kv = memoryKv();
    setDeviceKv(kv);
    await savePairing(PAIRING);
    setResearchDeviceState({ origin: PAIRING.origin, trees: [A.id, B.id], computer: 'Pracovna', actions: ['ask'] });
    told = 0;
    off = onDeviceTrees(() => { told++; });
});
afterEach(() => {
    off();
    setResearchDeviceState(null);
    setDeviceKv(null);
    vi.unstubAllGlobals();
});

describe('the trees a status says are offered', () => {
    it('a research added later: in the pairing, in the device\'s state and told once; the rest of the pairing as it was', async () => {
        expect(noteDeviceTrees(said([A, B, { ...C, archive: true }]))).toBe(true);
        expect(pairingNow()?.trees.map(t => t.id)).toEqual([A.id, B.id, C.id]);
        expect(researchDeviceState()).toMatchObject({ trees: [A.id, B.id, C.id], actions: ['ask'], computer: 'Pracovna' });
        expect(told).toBe(1);
        expect(await stored()).toEqual({ ...PAIRING, trees: [A, B, { ...C, archive: true }] });
    });

    it('the same list: nothing stored, nobody told', () => {
        const update = vi.spyOn(kv, 'update');
        expect(noteDeviceTrees(said([{ ...A, archive: false }, { ...B, archive: false }]))).toBe(false);
        expect(update).not.toHaveBeenCalled();
        expect(told).toBe(0);
    });

    it('missing, invalid or empty: as before (Strom Research 1.48)', async () => {
        for (const status of [null, undefined, 'x', {}, { device: null }, { device: { actions: [] } }, said([]), said('a'), said({ id: A.id }), said([{ name: 'no id' }, null, { id: '' }])]) {
            expect(noteDeviceTrees(status)).toBe(false);
        }
        expect(told).toBe(0);
        expect(await stored()).toEqual(PAIRING);
    });

    it('a research renamed on the computer: its new name', () => {
        expect(noteDeviceTrees(said([A, { ...B, name: 'Hrotkovi z Horní' }]))).toBe(true);
        expect(pairingNow()?.trees[1].name).toBe('Hrotkovi z Horní');
    });

    it('a tree chosen and the device renamed at the same moment: each change stays', async () => {
        const choosing = chooseTree(B.id);
        const renaming = patchPairing({ name: 'Telefon' });
        noteDeviceTrees(said([A, B, C]));
        await Promise.all([choosing, renaming]);
        const kept = await stored();
        expect(kept).toMatchObject({ treeId: B.id, name: 'Telefon' });
        expect(kept?.trees.map(t => t.id)).toEqual([A.id, B.id, C.id]);
        expect(chosenTreeId()).toBe(B.id);
    });

    it('unpaired: a late status brings no pairing back', async () => {
        const forgetting = forgetPairing();
        expect(noteDeviceTrees(said([A, B, C]))).toBe(false);
        await forgetting;
        expect(noteDeviceTrees(said([A, B, C]))).toBe(false);
        expect(hasPairingMark()).toBe(false);
        expect(await stored()).toBeNull();
    });

    it('unpaired or paired again in another window: what is stored there stays', async () => {
        await kv.delete('pairing', 'this');
        noteDeviceTrees(said([A, B, C]));
        expect(await stored()).toBeNull();

        await savePairing({ ...PAIRING, deviceId: 'dv_newnewnewnewnewn', key: key(9) });
        const other = await kv.get('pairing', 'this');
        setDeviceKv(kv);
        await savePairing(PAIRING);
        await kv.put('pairing', 'this', other);
        noteDeviceTrees(said([A, B, C]));
        expect((await stored())?.deviceId).toBe('dv_newnewnewnewnewn');
        expect(pairingNow()?.trees.map(t => t.id)).toEqual([A.id, B.id]);
    });

    it('a storage that fails: the page shows the new list all the same', async () => {
        kv.update = async () => { throw new DOMException('full', 'QuotaExceededError'); };
        expect(noteDeviceTrees(said([A, C]))).toBe(true);
        await new Promise(r => setTimeout(r, 0));
        expect(pairingNow()?.trees.map(t => t.id)).toEqual([A.id, C.id]);
    });

    it('a research gone from the list: not offered, its tree held here with edits still is, also when it is the open one', () => {
        const held = [{ id: 'local-a', name: A.name, researchId: A.id, persons: 3 }, { id: 'local-b', name: B.name, researchId: B.id, persons: 3 }];
        noteDeviceTrees(said([A, C]));
        const rows = (currentId: string) => deviceTreeChoices(pairingNow()!.trees, held, { currentId }).map(c => [c.researchId, c.localId, c.current]);
        expect(rows('local-a')).toEqual([[A.id, 'local-a', true], [C.id, null, false], [null, 'local-b', false]]);
        expect(rows('local-b')).toEqual([[A.id, 'local-a', false], [C.id, null, false], [null, 'local-b', true]]);
        // Not held here: gone from the choices whole.
        expect(deviceTreeChoices(pairingNow()!.trees, [held[0]], { currentId: 'local-a' }).map(c => c.researchId)).toEqual([A.id, C.id]);
    });
});
