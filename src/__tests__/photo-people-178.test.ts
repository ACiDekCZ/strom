import { describe, it, expect } from 'vitest';
import { familyGroupIds } from '../lineage.js';
import { defaultPortraitCrop, zoomedPortraitCrop } from '../photo.js';
import { initialPortraitSteps } from '../portrait-editor-model.js';
import { groupPhotoZoom } from '../ui/portrait-actions-ui.js';
import type { Person, PersonId, Partnership, PartnershipId, StromData } from '../types.js';

const P = (id: string, o: Partial<Person> = {}): Person => ({
    id: id as PersonId, firstName: id, lastName: 'Ostrovid', gender: 'male', isPlaceholder: false,
    partnerships: [], parentIds: [], childIds: [], ...o,
} as Person);

/** Erik (with parents Hanna + Olaf, a sister Ida, a wife Rosa, a son David); Adam is far away. */
function tree(): StromData {
    const ids = (...x: string[]) => x as PersonId[];
    const persons: Record<string, Person> = {
        olaf: P('olaf', { childIds: ids('erik', 'ida'), partnerships: ['u0' as PartnershipId] }),
        hanna: P('hanna', { gender: 'female', childIds: ids('erik', 'ida'), partnerships: ['u0' as PartnershipId] }),
        erik: P('erik', { parentIds: ids('olaf', 'hanna'), childIds: ids('david'), partnerships: ['u1' as PartnershipId] }),
        ida: P('ida', { gender: 'female', parentIds: ids('olaf', 'hanna') }),
        rosa: P('rosa', { gender: 'female', childIds: ids('david'), partnerships: ['u1' as PartnershipId] }),
        david: P('david', { parentIds: ids('erik', 'rosa') }),
        adam: P('adam'),
    };
    const u = (id: string, a: string, b: string, children: string[]): Partnership =>
        ({ id, person1Id: a, person2Id: b, childIds: children, status: 'married' } as unknown as Partnership);
    return {
        persons, partnerships: { u0: u('u0', 'olaf', 'hanna', ['erik', 'ida']), u1: u('u1', 'erik', 'rosa', ['david']) },
    } as unknown as StromData;
}

describe('familyGroupIds (spec 178 §14)', () => {
    it('the person, parents, partners, children, siblings — each once, nobody else', () => {
        expect(familyGroupIds(tree(), 'erik' as PersonId)).toEqual(['erik', 'olaf', 'hanna', 'rosa', 'david', 'ida']);
    });
    it('a person alone has only themselves; an unknown id nobody', () => {
        expect(familyGroupIds(tree(), 'adam' as PersonId)).toEqual(['adam']);
        expect(familyGroupIds(tree(), 'nobody' as PersonId)).toEqual([]);
    });
    it('ids the data does not have are left out', () => {
        const data = tree();
        data.persons['erik' as PersonId].childIds.push('gone' as PersonId);
        expect(familyGroupIds(data, 'erik' as PersonId)).not.toContain('gone');
    });
});

describe('the opening crop of a group photo (spec 178 §14)', () => {
    it('2× is the centred square of half the side', () => {
        const d = defaultPortraitCrop(1200, 800).region;
        const z = zoomedPortraitCrop(1200, 800, 2).region;
        expect(z.w).toBeCloseTo(d.w / 2);
        expect(z.h).toBeCloseTo(d.h / 2);
        expect(z.x + z.w / 2).toBeCloseTo(d.x + d.w / 2);
        expect(z.y + z.h / 2).toBeCloseTo(d.y + d.h / 2);
    });
    it('the editor step with zoom opens twice as close as without; a given crop wins', () => {
        const [plain] = initialPortraitSteps({ steps: [{}], couple: false }, 1200, 800);
        const [zoomed] = initialPortraitSteps({ steps: [{ zoom: 2 }], couple: false }, 1200, 800);
        expect(zoomed.view.zoom / plain.view.zoom).toBeCloseTo(2);
        const initial = defaultPortraitCrop(1200, 800);
        const [given] = initialPortraitSteps({ steps: [{ initial, zoom: 2 }], couple: false }, 1200, 800);
        expect(given.view.zoom).toBeCloseTo(plain.view.zoom);
    });
    it('from two people on: zoomed; one person: the whole square', () => {
        expect(groupPhotoZoom(0)).toEqual({});
        expect(groupPhotoZoom(1)).toEqual({});
        expect(groupPhotoZoom(2)).toEqual({ zoom: 2 });
        expect(groupPhotoZoom(5)).toEqual({ zoom: 2 });
    });
});
