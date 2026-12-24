/**
 * Who is in a frame (spec 188 §3.4) and a portrait from a frame (§6): the
 * suggested people in their order (Perhaps, without a frame, opened for, same
 * batch) at most six; a frame given a person, a house or none (a proposal
 * becomes a confirmed frame); Move the frame here; the tree's write — the
 * frame and today's link only when the person is not at the photo, one undo
 * step for both, a deleted frame taking nothing away; the portrait's start
 * from the person's frame. Invented data (Prouzal, Kvitelka).
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import type { Gender, PersonId, PhotoRegion, StromData, TreeId } from '../types.js';
import type { MaterialItem } from '../materials.js';
import { PICK_SUGGESTED_MAX, peopleOnTreeFile, pickOnTreeFile, regionMoveHere, regionPickSuggestions, regionWithWho } from '../photo-region-pick.js';
import { canPortraitFrom, regionPortraitCrop } from '../photo-regions.js';
import { portraitInitialFor, regionPortraitStart } from '../portrait-candidates.js';

const TREE = 'photo-region-pick-tree' as TreeId;
const P = (n: number) => `p${n}` as PersonId;
const frame = (id: string, over: Partial<PhotoRegion> = {}): PhotoRegion =>
    ({ id, x: 0.1, y: 0.2, w: 0.1, h: 0.15, kind: 'person', by: 'user', state: 'confirmed', ...over });

describe('the suggested people (§3.1)', () => {
    it('Perhaps first, then without a frame, the person opened for, the same batch; each once', () => {
        const out = regionPickSuggestions({
            maybe: P(9), withoutFrame: [P(1), P(2)], openedFor: P(3), batch: [P(4), P(1)], framed: new Set(), current: null,
        });
        expect(out).toEqual([
            { id: P(9), tag: 'maybe' }, { id: P(1), tag: 'noFrame' }, { id: P(2), tag: 'noFrame' },
            { id: P(3), tag: 'openedFor' }, { id: P(4), tag: 'batch' },
        ]);
    });

    it('at most six; people with a frame and the frame’s own person are not suggested (Perhaps is)', () => {
        const many = Array.from({ length: 10 }, (_, i) => P(i + 10));
        expect(regionPickSuggestions({ withoutFrame: many, batch: [], framed: new Set() })).toHaveLength(PICK_SUGGESTED_MAX);
        const out = regionPickSuggestions({ maybe: P(5), withoutFrame: [P(1)], openedFor: P(5), batch: [P(2), P(3)], framed: new Set([P(5), P(2)]), current: P(3) });
        expect(out.map(x => x.id)).toEqual([P(5), P(1)]);
    });
});

describe('a frame given who is in it', () => {
    it('a person, a house, none; a proposal becomes a confirmed frame without its suggestion', () => {
        const prop = frame('r1', { state: 'proposal', by: 'agent', suggestPersonId: P(1), confidence: 'low' });
        expect(regionWithWho(prop, { personId: P(2) })).toEqual({ ...frame('r1', { by: 'agent' }), personId: P(2) });
        expect(regionWithWho(frame('r1', { personId: P(1) }), { houseId: 'belokamen|16' })).toEqual({ ...frame('r1'), kind: 'house', houseId: 'belokamen|16' });
        expect(regionWithWho(frame('r1', { personId: P(1) }), { unknown: 'person' })).toEqual(frame('r1'));
        expect(regionWithWho(frame('r1', { kind: 'house', houseId: 'h' }), { unknown: 'house' })).toEqual(frame('r1', { kind: 'house' }));
    });

    it('Move the frame here: the person’s old frame goes, the new one has them', () => {
        const list = [frame('old', { personId: P(1) }), frame('new'), frame('other', { personId: P(2) })];
        expect(regionMoveHere(list, list[1], 'old', P(1))).toEqual([frame('new', { personId: P(1) }), list[2]]);
    });
});

describe('the tree’s write (§3.2)', () => {
    beforeEach(() => {
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
        vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
        const dm = DataManager as unknown as { data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null };
        dm.data = { persons: {}, partnerships: {} };
        dm.currentTreeId = TREE;
        dm.viewMode = false;
        dm.pendingBefore = null;
        UndoManager.setActiveTree(null);
        UndoManager.setActiveTree(TREE);
    });

    function photo() {
        const jan = DataManager.createPerson({ firstName: 'Jan', lastName: 'Prouzal', gender: 'male' as Gender });
        const marie = DataManager.createPerson({ firstName: 'Marie', lastName: 'Kvitelková', gender: 'female' as Gender });
        const a = DataManager.addAttachment(jan.id, { name: 'rodina-1931.jpg', mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,AAAA', sizeBytes: 3 })!;
        DataManager.setMediaRegions(a.id, [frame('r1')]);
        return { jan, marie, a };
    }
    const places = (id: string) => DataManager.getMedia(id)!.places.map(p => ('personId' in p ? p.personId : '?'));

    it('a person not at the photo: the frame and the link as one undo step', () => {
        const { jan, marie, a } = photo();
        const before = DataManager.getMedia(a.id)!.regions!;
        const done = pickOnTreeFile(a.id, before, [frame('r1', { personId: marie.id })], marie.id, { text: 'Photo assigned: Marie Kvitelková' });
        expect(done).toEqual({ written: true, linked: true });
        expect(DataManager.getMedia(a.id)!.regions![0].personId).toBe(marie.id);
        expect(places(a.id)).toEqual([jan.id, marie.id]);
        DataManager.undo();
        expect(DataManager.getMedia(a.id)!.regions![0].personId).toBeUndefined();
        expect(places(a.id)).toEqual([jan.id]);
    });

    it('a person at the photo already: only the frame; deleting the frame later takes no place away', () => {
        const { jan, a } = photo();
        const before = DataManager.getMedia(a.id)!.regions!;
        expect(pickOnTreeFile(a.id, before, [frame('r1', { personId: jan.id })], jan.id)).toEqual({ written: true, linked: false });
        expect(places(a.id)).toEqual([jan.id]);
        DataManager.setMediaRegions(a.id, []);
        expect(places(a.id)).toEqual([jan.id]);
    });

    it('several people of one photo (199 §7): their frames and links as one undo step', () => {
        const { jan, marie, a } = photo();
        const before = [frame('r1'), frame('r2', { x: 0.5 })];
        DataManager.setMediaRegions(a.id, before);
        const after = [frame('r1', { personId: jan.id }), frame('r2', { x: 0.5, personId: marie.id })];
        expect(peopleOnTreeFile(a.id, before, after, [jan.id, marie.id], { text: '2 named' })).toEqual({ written: true, linked: true });
        expect(DataManager.getMedia(a.id)!.regions).toEqual(after);
        expect(places(a.id)).toEqual([jan.id, marie.id]);
        DataManager.undo();
        expect(DataManager.getMedia(a.id)!.regions).toEqual(before);
        expect(places(a.id)).toEqual([jan.id]);
    });

    it('an unknown person: the frame only', () => {
        const { jan, a } = photo();
        DataManager.setMediaRegions(a.id, [frame('r1', { personId: jan.id })]);
        const before = DataManager.getMedia(a.id)!.regions!;
        expect(pickOnTreeFile(a.id, before, [frame('r1')], null)).toEqual({ written: true, linked: false });
        expect(places(a.id)).toEqual([jan.id]);
    });
});

describe('a portrait from a frame (§6)', () => {
    const item = { key: 'a:x', attachment: { id: 'x' } } as unknown as MaterialItem;
    const head = frame('r1', { personId: P(1), x: 0.4, y: 0.2, w: 0.1, h: 0.15 });

    it('starts from the person’s frame: the square regionPortraitCrop gives', () => {
        expect(regionPortraitStart(item, P(1), [head], { w: 1200, h: 800 })).toEqual(regionPortraitCrop(head, 1200, 800));
        expect(portraitInitialFor(item, { photo: undefined, photoSource: undefined }, undefined, { personId: P(1), regions: [head], size: { w: 1200, h: 800 } }))
            .toEqual(regionPortraitCrop(head, 1200, 800));
    });

    it('none from a figure, a proposal, an unsure or too small frame, another person’s, or without the size', () => {
        expect(regionPortraitStart(item, P(1), [{ ...head, part: 'figure' }], { w: 1200, h: 800 })).toBeUndefined();
        expect(regionPortraitStart(item, P(1), [{ ...head, state: 'proposal' }], { w: 1200, h: 800 })).toBeUndefined();
        expect(regionPortraitStart(item, P(1), [{ ...head, confidence: 'low' }], { w: 1200, h: 800 })).toBeUndefined();
        // 79 px high in the original: too small.
        expect(canPortraitFrom({ ...head, h: 79 / 800 }, 1200, 800)).toBe(false);
        expect(regionPortraitStart(item, P(1), [{ ...head, h: 79 / 800 }], { w: 1200, h: 800 })).toBeUndefined();
        expect(regionPortraitStart(item, P(2), [head], { w: 1200, h: 800 })).toBeUndefined();
        expect(regionPortraitStart(item, P(1), [head])).toBeUndefined();
    });

    it('the person’s crop from this photo wins over the frame', () => {
        const source = { attachmentId: 'x', region: { x: 0, y: 0, w: 0.5, h: 0.5 } };
        expect(portraitInitialFor(item, { photo: 'data:x', photoSource: source as never }, undefined, { personId: P(1), regions: [head], size: { w: 1200, h: 800 } }))
            .toEqual({ region: source.region });
    });
});
