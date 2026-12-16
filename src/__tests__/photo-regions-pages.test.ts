/**
 * Frames on a person's and a house's page (spec 188 §8): the gallery's
 * preview aimed at the person's confirmed frame (`object-position` in the
 * window, `background-position` in the file), "and N others in the photo"
 * counting only the others confirmed (no proposals, not the person), a
 * house's material aimed at its frame with "house frame". Invented data.
 */

import { describe, it, expect } from 'vitest';
import { buildPersonPageBody, buildPersonPageDocument, preparePersonPageData, PERSON_PAGE_ALL_GROUPS, type PersonPageOptions } from '../person-page.js';
import { houseFrameOn, othersOnPhoto, personFrameOn, portraitOtherFrames, regionFocus } from '../photo-regions.js';
import { houseMaterialRowHtml } from '../ui/house-material-ui.js';
import { addPersonMedia } from '../media.js';
import type { Attachment, Person, PersonId, PhotoRegion, StromData } from '../types.js';

const IMG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';
const NOW = new Date('2026-12-16T12:00:00Z');

const frame = (id: string, x: number, y: number, extra: Partial<PhotoRegion> = {}): PhotoRegion =>
    ({ id, x, y, w: 0.1, h: 0.2, kind: 'person', by: 'user', state: 'confirmed', ...extra });

function p(id: string, first: string, last: string, extra: Partial<Person> = {}): Person {
    return { id: id as PersonId, firstName: first, lastName: last, gender: 'male', isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra } as Person;
}

function tree(regions: PhotoRegion[]): StromData {
    const d = {
        persons: {
            jan: p('jan', 'Jan', 'Prouzal', { birthDate: '1900', deathDate: '1970' }),
            vaclav: p('vaclav', 'Václav', 'Prouzal', { birthDate: '1898', deathDate: '1960' }),
            anna: p('anna', 'Anna', 'Kvitelková', { gender: 'female', birthDate: '1902', deathDate: '1980' }),
        },
        partnerships: {},
    } as unknown as StromData;
    const att: Omit<Attachment, 'places'> = {
        id: 'a1', name: 'rodina.jpg', mimeType: 'image/jpeg', dataUrl: IMG, sizeBytes: 100, kind: 'photo',
        title: 'Rodina před domem čp. 16, Bělokamen, 1931', ...(regions.length ? { regions } : {}),
    };
    addPersonMedia(d, 'jan' as PersonId, att);
    return d;
}

function opts(o: Partial<PersonPageOptions> = {}): PersonPageOptions {
    return {
        personId: 'jan' as PersonId, lang: 'cs', mode: 'app', links: 'app', groups: { ...PERSON_PAGE_ALL_GROUPS },
        privacy: 'full', toggles: { history: true, childEvents: true }, research: false, now: NOW, ...o,
    };
}

const gallery = (html: string) => html.match(/<figure class="pp-gal-item[\s\S]*?<\/figure>/)?.[0] ?? '';

describe('the pages’ frames (spec 188 §8)', () => {
    const ON_PHOTO: PhotoRegion[] = [
        frame('r1', 0.2, 0.1, { personId: 'jan' as PersonId, part: 'figure' }),
        frame('r1h', 0.3, 0.05, { personId: 'jan' as PersonId, part: 'head', w: 0.04, h: 0.06 }),
        frame('r2', 0.5, 0.1, { personId: 'vaclav' as PersonId }),
        frame('r3', 0.6, 0.1, { personId: 'vaclav' as PersonId, part: 'head' }),
        frame('r4', 0.7, 0.1),
        frame('r5', 0.8, 0.1, { state: 'proposal', suggestPersonId: 'anna' as PersonId }),
        { id: 'h1', x: 0, y: 0, w: 1, h: 0.6, kind: 'house', houseId: 'house-16', by: 'user', state: 'confirmed' },
    ];

    it('the person’s frame (a head first), the others counted once each with the unknown ones, no proposals or houses', () => {
        expect(personFrameOn(ON_PHOTO, 'jan')?.id).toBe('r1h');
        expect(personFrameOn(ON_PHOTO, 'anna')).toBe(null);
        expect(othersOnPhoto(ON_PHOTO, 'jan')).toBe(2);
        expect(othersOnPhoto(ON_PHOTO, 'vaclav')).toBe(2);
        expect(houseFrameOn(ON_PHOTO, 'house-16')?.id).toBe('h1');
        expect(houseFrameOn(ON_PHOTO, 'other')).toBe(null);
        expect(regionFocus({ x: 0.3, y: 0.05, w: 0.04, h: 0.06 })).toBe('32% 8%');
        expect(regionFocus({ x: 0.95, y: 0.9, w: 0.2, h: 0.2 })).toBe('100% 100%');
    });

    it('the gallery’s preview aims at the frame and says how many others are in the photo, in the window', () => {
        const op = opts();
        const html = gallery(buildPersonPageBody(preparePersonPageData(tree(ON_PHOTO), op), op));
        expect(html).toContain('style="object-position:32% 8%"');
        expect(html).toContain('<span class="pp-gal-sub">a 2 další na fotce</span>');
        expect(html).toContain('data-pp-att="a1"');
        const en = opts({ lang: 'en' });
        expect(gallery(buildPersonPageBody(preparePersonPageData(tree(ON_PHOTO), en), en))).toContain('and 2 others in the photo');
    });

    it('in the file the background is aimed at the frame', () => {
        const op = opts({ mode: 'file', links: 'plain' });
        const html = buildPersonPageDocument(preparePersonPageData(tree(ON_PHOTO), op), op);
        expect(html).toMatch(/class="pp-img pp-gal-img img-\d+" style="background-position:32% 8%"/);
        expect(html).toContain('a 2 další na fotce');
    });

    it('a photo without the person’s frame stays as it was: centred, no count', () => {
        const others = ON_PHOTO.filter(r => r.personId !== 'jan');
        for (const list of [others, []]) {
            const op = opts();
            const html = gallery(buildPersonPageBody(preparePersonPageData(tree(list), op), op));
            expect(html).not.toContain('object-position');
            expect(html).not.toContain('na fotce');
        }
        // Alone in the photo: aimed, no count.
        const op = opts();
        const alone = gallery(buildPersonPageBody(preparePersonPageData(tree([frame('r1', 0.2, 0.1, { personId: 'jan' as PersonId })]), op), op));
        expect(alone).toContain('object-position:25% 20%');
        expect(alone).not.toContain('na fotce');
    });

    it('a house’s material aims at the house’s frame and says so', () => {
        const m = { id: 'I0001', kind: 'file', title: 'Rodina před domem čp. 16', file: 'rodina.jpg', mime: 'image/jpeg', sha: 'ab' };
        const row = houseMaterialRowHtml(m, 'cs', { url: 'blob:x', wanted: false }, { x: 0, y: 0, w: 1, h: 0.6 });
        expect(row).toContain('style="object-position:50% 30%"');
        expect(row).toContain('<span class="s">rodina.jpg · house frame</span>');
        const plain = houseMaterialRowHtml(m, 'cs', { url: 'blob:x', wanted: false });
        expect(plain).not.toContain('object-position');
        expect(plain).not.toContain('house frame');
        // Still on its way: the place the picture comes to keeps the aim.
        expect(houseMaterialRowHtml(m, 'cs', { url: null, wanted: true }, { x: 0, y: 0, w: 1, h: 0.6 })).toContain('data-focus="50% 30%"');
    });

    it('the portrait editor shows the other people’s confirmed frames: one each, the head first; no proposals, no unknown, not the person (§6)', () => {
        const regions: PhotoRegion[] = [
            frame('r1', 0.1, 0.1, { personId: 'jan' as PersonId }),
            frame('r2', 0.3, 0.1, { personId: 'bohumila' as PersonId, part: 'figure' }),
            frame('r3', 0.3, 0.05, { personId: 'bohumila' as PersonId, part: 'head' }),
            frame('r4', 0.5, 0.1, { personId: 'marie' as PersonId, state: 'proposal', by: 'agent' }),
            frame('r5', 0.7, 0.1),
            frame('r6', 0.8, 0.1, { personId: 'vaclav' as PersonId }),
            { id: 'rh', x: 0, y: 0, w: 1, h: 0.6, kind: 'house', houseId: 'h16', by: 'user', state: 'confirmed' },
        ];
        expect(portraitOtherFrames(regions, 'jan').map(r => r.id)).toEqual(['r3', 'r6']);
        expect(portraitOtherFrames(regions, 'vaclav').map(r => r.id)).toEqual(['r1', 'r3']);
        expect(portraitOtherFrames(undefined, 'jan')).toEqual([]);
    });
});
