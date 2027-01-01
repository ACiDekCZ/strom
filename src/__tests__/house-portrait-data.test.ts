/**
 * A house's portrait in the tree (spec 145 T14 §5, data version 31): what a load keeps of `portrait`,
 * `portraitSource`, `photo` and `portraitOff`, houses merged (another tree, a house joined to another), the image's
 * places (interning, stray references), stripping and counting photos, and the write without an undo step.
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataManager, migrateData } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { setLanguage } from '../strings.js';
import { isHouseImage, mergeIncomingHouses, sanitizeHousePortraitSource, sanitizeHouseUserData } from '../houses.js';
import { mergeHouseChanges } from '../houses-view.js';
import { forEachImagePlace, withImagesReplaced } from '../image-intern.js';
import { HOUSE_IMAGE_FIELDS } from '../image-places.js';
import { dropStrayPoolRefs } from '../validation.js';
import { stripPhotos, totalPhotoBytes } from '../photo.js';
import { countImages, stripMedia, stripPhotosKeepFiles } from '../attachments.js';
import { POOL_REF } from '../image-ref.js';
import { noteOwnImages } from '../image-meta.js';
import { STROM_DATA_VERSION } from '../version.js';
import type { HouseUserData, PartnershipId, PersonId, StromData, TreeId } from '../types.js';

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SHA = 'a'.repeat(64);
const KEY = 'bělokamen|16';
const KEY2 = 'bělokamen|9';
const REGION = { x: 0.1, y: 0.1, w: 0.6, h: 0.6 };
const AUTO = { by: 'auto' as const, from: { kind: 'research' as const, file: 'I0007', sha: SHA }, region: REGION };

function tree(houses?: Record<string, unknown>): StromData {
    return {
        version: STROM_DATA_VERSION,
        persons: {
            a: {
                id: 'a' as PersonId, firstName: 'Matouš', lastName: 'Fíšek', gender: 'male', isPlaceholder: false,
                parentIds: [], childIds: [], partnerships: [], birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1820',
            },
        },
        partnerships: {},
        ...(houses ? { houses } : {}),
    } as StromData;
}

beforeAll(() => setLanguage('en'));

describe('sanitizeHouseUserData: the portrait\'s fields', () => {
    it('keeps a portrait, its source, the photo and the word it was removed', () => {
        const v = sanitizeHouseUserData(KEY, {
            name: 'U Fíšků', portrait: JPEG, photo: PNG, portraitOff: true,
            portraitSource: { ...AUTO, quarterTurns: 1, angle: 3.5, mirror: true, credit: ' Obecní kronika ', license: 'CC BY 4.0', source: 'https://example.org/dum' },
        });
        expect(v).toEqual({
            name: 'U Fíšků', portrait: JPEG, photo: PNG, portraitOff: true,
            portraitSource: { ...AUTO, quarterTurns: 1, angle: 3.5, mirror: true, credit: 'Obecní kronika', license: 'CC BY 4.0', source: 'https://example.org/dum' },
        });
    });

    it('drops pictures of another kind, forged references and the research\'s stand-ins', () => {
        for (const bad of ['data:image/gif;base64,R0lGOD', 'data:image/svg+xml;base64,PHN2Zz4=', 'javascript:alert(1)', 'https://example.org/a.jpg',
            `${POOL_REF}p:${'0'.repeat(40)}`, 'data:image/jpeg;base64,STROMPENDING' + 'c'.repeat(64) + 'X1200AAA', 'data:image/jpeg;base64,ab cd', 42, '']) {
            expect(isHouseImage(bad)).toBe(false);
            expect(sanitizeHouseUserData(KEY, { portrait: bad, photo: bad })).toBeNull();
        }
        expect(isHouseImage(JPEG)).toBe(true);
        expect(isHouseImage('data:image/webp;base64,UklGRg==')).toBe(true);
    });

    it('keeps a source only whole: who chose it, a valid origin and crop', () => {
        expect(sanitizeHousePortraitSource({ ...AUTO, by: 'agent' })).toBeNull();
        expect(sanitizeHousePortraitSource({ ...AUTO, from: { kind: 'research', file: 'I0007', sha: 'short' } })).toBeNull();
        expect(sanitizeHousePortraitSource({ ...AUTO, from: { kind: 'research', file: '../x', sha: SHA } })).toBeNull();
        expect(sanitizeHousePortraitSource({ ...AUTO, from: { kind: 'web', url: 'javascript:alert(1)' } })).toBeNull();
        expect(sanitizeHousePortraitSource({ ...AUTO, from: { kind: 'web', url: 'https://example.org/dum.jpg' } }))
            .toEqual({ ...AUTO, from: { kind: 'web', url: 'https://example.org/dum.jpg' } });
        expect(sanitizeHousePortraitSource({ by: 'user', from: { kind: 'own', extra: 1 }, region: REGION })).toEqual({ by: 'user', from: { kind: 'own' }, region: REGION });
        expect(sanitizeHousePortraitSource({ ...AUTO, region: { x: 2, y: 2, w: 0.5, h: 0.5 } })).toBeNull();
        expect(sanitizeHousePortraitSource({ ...AUTO, quarterTurns: 4 })).toBeNull();
        expect(sanitizeHousePortraitSource({ ...AUTO, angle: 60 })).toBeNull();
        expect(sanitizeHousePortraitSource({ ...AUTO, mirror: false })).toBeNull();
        // Bad extras are left out, the rest stays.
        expect(sanitizeHousePortraitSource({ ...AUTO, angle: 0, credit: '  ', license: 'x'.repeat(500), source: 'ftp://x' }))
            .toEqual({ ...AUTO, license: 'x'.repeat(400) });
        expect(sanitizeHouseUserData(KEY, { portraitOff: 'yes', portraitSource: 'x' })).toBeNull();
    });

    it('a load keeps them (data version 31) and an older version reads the same', () => {
        expect(STROM_DATA_VERSION).toBeGreaterThanOrEqual(31);
        const loaded = migrateData(tree({ [KEY]: { portrait: JPEG, portraitSource: AUTO, junk: 1 }, [KEY2]: { portrait: 'data:image/gif;base64,R0lGOD' } }));
        expect(loaded.houses).toEqual({ [KEY]: { portrait: JPEG, portraitSource: AUTO } });
    });
});

describe('houses merged', () => {
    it('another tree: ours keeps its portrait; theirs fills a house without one, not one removed by hand', () => {
        const ours: Record<string, HouseUserData> = {
            [KEY]: { name: 'U Fíšků' },
            [KEY2]: { portraitOff: true },
            'bělokamen|3': { portrait: PNG, portraitSource: { ...AUTO, by: 'user', from: { kind: 'own' } } },
        };
        const theirs: Record<string, HouseUserData> = {
            [KEY]: { portrait: JPEG, portraitSource: AUTO, photo: PNG },
            [KEY2]: { portrait: JPEG, portraitSource: AUTO },
            'bělokamen|3': { portrait: JPEG, portraitSource: AUTO },
            'bělokamen|5': { portrait: JPEG, portraitSource: AUTO },
        };
        const out = mergeIncomingHouses(ours, theirs)!;
        expect(out[KEY]).toEqual({ name: 'U Fíšků', portrait: JPEG, portraitSource: AUTO, photo: PNG });
        expect(out[KEY2]).toEqual({ portraitOff: true });
        expect(out['bělokamen|3']).toEqual(ours['bělokamen|3']);
        expect(out['bělokamen|5']).toEqual({ portrait: JPEG, portraitSource: AUTO });
    });

    it('a house joined to another: the portrait stays with the house kept, one only the other had moves over', () => {
        const moved = mergeHouseChanges({ [KEY2]: { portrait: JPEG, portraitSource: AUTO, photo: PNG, name: 'Výměnek' } }, KEY, KEY2);
        expect(moved[KEY]).toEqual({ merged: [KEY2], portrait: JPEG, portraitSource: AUTO, photo: PNG });
        expect(moved[KEY2]).toEqual({ name: 'Výměnek' });
        const kept = mergeHouseChanges({ [KEY]: { portrait: PNG }, [KEY2]: { portrait: JPEG } }, KEY, KEY2);
        expect(kept[KEY]).toEqual({ portrait: PNG, merged: [KEY2] });
        expect(kept[KEY2]).toBeUndefined();
    });
});

describe('the places of an image', () => {
    it('a house\'s portrait and photo are places of an image: visited and replaced', () => {
        const data = tree({ [KEY]: { portrait: JPEG, photo: PNG, name: 'U Fíšků' } });
        const seen: string[] = [];
        forEachImagePlace(data, (holder, key) => { if (holder === data.houses![KEY]) seen.push(key); });
        // The view from above kept beside a street snapshot is one too (spec 145 T28 §1), visited even when empty.
        expect(seen).toEqual(['portrait', 'photo', 'topView']);
        const ref = `${POOL_REF}p:${'1'.repeat(40)}`;
        const ref2 = `${POOL_REF}p:${'2'.repeat(40)}`;
        const swapped = withImagesReplaced(data, new Map([[JPEG, ref], [PNG, ref2]]));
        expect(swapped.houses![KEY]).toEqual({ portrait: ref, photo: ref2, name: 'U Fíšků' });
        expect(data.houses![KEY].portrait).toBe(JPEG);
    });

    it('a pooled reference stays in a house\'s portrait and photo, goes anywhere else in the entry', () => {
        const ref = `${POOL_REF}p:${'1'.repeat(40)}`;
        const data = tree({ [KEY]: { portrait: ref, photo: ref, name: ref } });
        expect(dropStrayPoolRefs(data)).toBe(1);
        expect(data.houses![KEY]).toEqual({ portrait: ref, photo: ref });
    });

    it('a view from above beside a street snapshot is there after the tree is read again (0101 N4)', () => {
        const ref = (c: string): string => `${POOL_REF}p:${c.repeat(40)}`;
        const entry: HouseUserData = {
            portrait: ref('1'), portraitSource: { ...AUTO, by: 'user', view: 'street' }, topView: ref('2'), topViewSource: { ...AUTO, by: 'user', view: 'map' },
        };
        noteOwnImages({ [`p:${'1'.repeat(40)}`]: 9, [`p:${'2'.repeat(40)}`]: 9 });
        const once = migrateData(JSON.parse(JSON.stringify(tree({ [KEY]: entry }))) as StromData);
        expect(once.houses![KEY]).toEqual(entry);
        expect(migrateData(JSON.parse(JSON.stringify(once)) as StromData).houses![KEY]).toEqual(entry);
    });

    it('every place of an image keeps its picture when the tree is read again (0101 N4)', () => {
        const A = 'p_a' as PersonId, B = 'p_b' as PersonId, U = 'u_1' as PartnershipId;
        const source = { ...AUTO, by: 'user' as const };
        const data = {
            ...tree({ [KEY]: { portraitSource: { ...source, view: 'street' }, topViewSource: { ...source, view: 'map' } } }),
            persons: {
                [A]: { id: A, firstName: 'Matouš', lastName: 'Fíšek', gender: 'male', isPlaceholder: false, partnerships: [U], parentIds: [], childIds: [] },
                [B]: { id: B, firstName: 'Apolena', lastName: 'Fíšková', gender: 'female', isPlaceholder: false, partnerships: [U], parentIds: [], childIds: [] },
            },
            partnerships: { [U]: { id: U, person1Id: A, person2Id: B, childIds: [], status: 'married' } },
            media: { m1: { id: 'm1', name: 'dum.jpg', mimeType: 'image/jpeg', dataUrl: '', sizeBytes: 9, places: [{ personId: A }] } },
            sources: { s1: { id: 's1', title: 'Matrika', excerpts: [{ id: 'e1', dataUrl: '' }] } },
        } as unknown as StromData;
        data.persons[A].sourceIds = ['s1'] as never;
        let n = 0;
        const put: string[] = [];
        forEachImagePlace(data, (holder, key) => { holder[key] = `${POOL_REF}p:${(++n).toString(16).padStart(40, '0')}`; put.push(holder[key] as string); });
        // Two people, a couple, a file, an excerpt and a house's own pictures.
        expect(put).toHaveLength(5 + HOUSE_IMAGE_FIELDS.length);
        noteOwnImages(Object.fromEntries(put.map(v => [v.slice(POOL_REF.length), 9])));
        const loaded = migrateData(JSON.parse(JSON.stringify(data)) as StromData);
        const there: unknown[] = [];
        forEachImagePlace(loaded, (holder, key) => there.push(holder[key]));
        expect(there).toEqual(put);
    });
});

describe('photos stripped and counted', () => {
    it('stripPhotos takes the portrait and the photo, keeps the source; an entry left empty goes', () => {
        const data = tree({ [KEY]: { portrait: JPEG, portraitSource: AUTO, photo: PNG, name: 'U Fíšků' }, [KEY2]: { portrait: JPEG } });
        for (const strip of [stripPhotos, stripMedia, stripPhotosKeepFiles]) {
            const out = strip(data);
            expect(out.houses).toEqual({ [KEY]: { portraitSource: AUTO, name: 'U Fíšků' } });
        }
        expect(data.houses![KEY].portrait).toBe(JPEG);
        expect(stripPhotos(tree({ [KEY2]: { photo: PNG } })).houses).toBeUndefined();
    });

    it('the houses\' portraits and photos count as photos and weigh in the tree\'s size', () => {
        const none = tree();
        const data = tree({ [KEY]: { portrait: JPEG, photo: PNG } });
        expect(countImages(data).photos - countImages(none).photos).toBe(2);
        expect(countImages(data).bytes).toBeGreaterThan(countImages(none).bytes);
        expect(totalPhotoBytes(data)).toBeGreaterThan(totalPhotoBytes(none));
    });
});

describe('DataManager.setHouseUserDataQuiet', () => {
    const TREE = 'tree-house-portrait' as TreeId;
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
        vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
        const dm = DataManager as unknown as { data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null };
        dm.data = migrateData(tree());
        dm.currentTreeId = TREE;
        dm.viewMode = false;
        dm.pendingBefore = null;
        UndoManager.setActiveTree(null);
        UndoManager.setActiveTree(TREE);
    });

    it('stores without an undo step, with a change-log entry; nothing to change: false', () => {
        const label = 'House portrait added from the research: Bělokamen čp. 16';
        expect(DataManager.setHouseUserDataQuiet(KEY, { portrait: JPEG, portraitSource: AUTO }, label)).toBe(true);
        expect(DataManager.getData().houses).toEqual({ [KEY]: { portrait: JPEG, portraitSource: AUTO } });
        expect(AuditLogManager.log).toHaveBeenCalledWith(TREE, 'house.edit', label);
        expect(TreeManager.saveTreeData).toHaveBeenCalled();
        expect(DataManager.lastUndoDescription()).toBeNull();
        expect(DataManager.setHouseUserDataQuiet(KEY, { portrait: JPEG, portraitSource: AUTO }, label)).toBe(false);
    });

    it('is a change of the tree, but no person\'s: a load begins anew with it and asks nobody again', () => {
        const edits = DataManager.getEditRevision(), hand = DataManager.getHandRevision();
        DataManager.setHouseUserDataQuiet(KEY, { portrait: JPEG, portraitSource: AUTO }, 'x');
        DataManager.replaceQualityDismissed([{ kind: 'eventAfterDeath', persons: [], at: '2026-12-31T00:00:00.000Z' }]);
        expect(DataManager.getEditRevision()).toBe(edits + 2);
        expect(DataManager.getHandRevision()).toBe(hand);
        // Asked for by a person (a family unlinked), or an edit: a person's.
        DataManager.setHouseUserDataQuiet(KEY, { portrait: JPEG, portraitSource: AUTO, name: 'Na Kopci' }, 'x', true);
        expect(DataManager.getHandRevision()).toBe(hand + 1);
        DataManager.setHouseUserData(KEY, undefined, 'x');
        expect(DataManager.getHandRevision()).toBeGreaterThan(hand + 1);
    });

    it('refuses while read-only and a bad id', () => {
        expect(DataManager.setHouseUserDataQuiet('no bar', { portrait: JPEG }, 'x')).toBe(false);
        (DataManager as unknown as { viewMode: boolean }).viewMode = true;
        expect(DataManager.setHouseUserDataQuiet(KEY, { portrait: JPEG }, 'x')).toBe(false);
        expect(DataManager.getData().houses).toBeUndefined();
    });
});
