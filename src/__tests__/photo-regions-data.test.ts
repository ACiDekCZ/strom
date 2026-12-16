/**
 * Frames on a file of the tree (spec 188 §0.3): DataManager.setMediaRegions as one undo step with the
 * refusals of a title's write; the frames kept by stored data (an older app's JSON keeps them too), never in
 * the GEDCOM and never a change to send to the research.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { sanitizeMediaRecords } from '../media.js';
import { exportToGedcom } from '../ged-exporter.js';
import { diffByPerson, diffOther } from '../research-changes.js';
import type { Gender, PersonId, PhotoRegion, StromData, TreeId } from '../types.js';

const TREE = 'photo-regions-tree' as TreeId;
const frame = (id: string, over: Partial<PhotoRegion> = {}): PhotoRegion =>
    ({ id, x: 0.1, y: 0.2, w: 0.1, h: 0.15, kind: 'person', by: 'user', state: 'confirmed', ...over });

describe('DataManager.setMediaRegions', () => {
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
        const p = DataManager.createPerson({ firstName: 'Jan', lastName: 'Prouzal', gender: 'male' as Gender });
        const a = DataManager.addAttachment(p.id, { name: 'rodina-1931.jpg', mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,AAAA', sizeBytes: 3 })!;
        return { p, a };
    }

    it('writes the whole list as one undo step; an empty list removes the key', () => {
        const { p, a } = photo();
        expect(DataManager.setMediaRegions(a.id, [frame('r1', { personId: p.id }), frame('r2', { kind: 'house', houseId: 'h16', x: 0, y: 0, w: 1, h: 0.9 })])).toBe(true);
        expect(DataManager.getMedia(a.id)!.regions!.map(r => r.id)).toEqual(['r1', 'r2']);
        expect(DataManager.setMediaRegions(a.id, [frame('r1', { personId: p.id })])).toBe(true);
        expect(DataManager.getMedia(a.id)!.regions!.map(r => r.id)).toEqual(['r1']);
        expect(DataManager.setMediaRegions(a.id, [])).toBe(true);
        expect(DataManager.getMedia(a.id)).not.toHaveProperty('regions');
        DataManager.undo();
        expect(DataManager.getMedia(a.id)!.regions!.map(r => r.id)).toEqual(['r1']);
        DataManager.undo();
        expect(DataManager.getMedia(a.id)!.regions!.map(r => r.id)).toEqual(['r1', 'r2']);
        DataManager.undo();
        expect(DataManager.getMedia(a.id)).not.toHaveProperty('regions');
    });

    it('keeps only valid frames, without the research\'s ids; the same list again changes nothing', () => {
        const { a } = photo();
        expect(DataManager.setMediaRegions(a.id, [
            frame('r1', { ref: 'P0099', x: 0.95 }),
            frame('r1'),
            { ...frame('bad') },
        ])).toBe(true);
        const kept = DataManager.getMedia(a.id)!.regions!;
        expect(kept).toEqual([{ id: 'r1', x: 0.9, y: 0.2, w: 0.1, h: 0.15, kind: 'person', by: 'user', state: 'confirmed' }]);
        expect(DataManager.setMediaRegions(a.id, kept)).toBe(false);
    });

    it('a read-only or viewed tree, or a missing file, changes nothing', () => {
        const { a } = photo();
        (DataManager as unknown as { viewMode: boolean }).viewMode = true;
        expect(DataManager.setMediaRegions(a.id, [frame('r1')])).toBe(false);
        (DataManager as unknown as { viewMode: boolean }).viewMode = false;
        const browse = vi.spyOn(DataManager, 'isBrowse').mockReturnValue(true);
        expect(DataManager.setMediaRegions(a.id, [frame('r1')])).toBe(false);
        browse.mockRestore();
        expect(DataManager.setMediaRegions('missing', [frame('r1')])).toBe(false);
        expect(DataManager.getMedia(a.id)).not.toHaveProperty('regions');
    });
});

describe('frames in stored data, the GEDCOM and the changes to send', () => {
    const pid = 'p1' as PersonId;
    const data = (regions?: PhotoRegion[]): StromData => ({
        persons: {
            [pid]: { id: pid, firstName: 'Jan', lastName: 'Prouzal', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], refn: 'P0001' },
        } as StromData['persons'],
        partnerships: {},
        media: {
            a1: {
                id: 'a1', name: 'rodina-1931.jpg', mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,AAAA', sizeBytes: 3,
                places: [{ personId: pid }], ...(regions ? { regions } : {}),
            },
        },
    });

    it('stored data keeps valid frames (a JSON import or a share brings them as they are)', () => {
        const raw = JSON.parse(JSON.stringify(data([frame('r1', { personId: pid }), frame('rbad', { w: -1 })]).media));
        const media = sanitizeMediaRecords(raw)!;
        expect(media.a1.regions).toEqual([frame('r1', { personId: pid })]);
        const none = sanitizeMediaRecords(JSON.parse(JSON.stringify(data([frame('rbad', { w: -1 })]).media)))!;
        expect(none.a1).not.toHaveProperty('regions');
    });

    it('the GEDCOM is the same with frames and without', () => {
        const strip = (s: string) => s.split('\n').filter(l => !/^1 DATE|^2 TIME|^0 HEAD|^1 SOUR|^2 VERS/.test(l)).join('\n');
        const without = exportToGedcom(data()).content;
        const withFrames = exportToGedcom(data([frame('r1', { personId: pid })])).content;
        expect(strip(withFrames)).toBe(strip(without));
        expect(withFrames).not.toMatch(/regions|r1/);
    });

    it('a change of frames is nothing to send to the research', () => {
        const before = data();
        const after = data([frame('r1', { personId: pid })]);
        expect(diffByPerson(before, after)).toEqual([]);
        expect(diffOther(before, after)?.sources ?? []).toEqual([]);
    });
});
