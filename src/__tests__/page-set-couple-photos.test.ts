/**
 * The family pages' images count the couples' photos (spec 166 D-a): the
 * set's size estimate and the images the set waits for (pageSetImages) take
 * a family page's couple photo as the page shows it, so never the photo of a
 * couple with a protected living partner. All data is invented.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { setLanguage } from '../strings.js';
import { buildPageSet, pageSetImages } from '../family-pages.js';
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';
import type { PrivacyMode } from '../privacy.js';

const NOW = new Date('2026-11-20T12:00:00Z');
const OLD = 'data:image/png;base64,T0xEQ09VUExF';
const LIVING = 'data:image/png;base64,TElWSU5HQ09VUExF';
const id = (s: string) => s as PersonId;

function p(pid: string, first: string, gender: 'male' | 'female', extra: Partial<Person> = {}): Person {
    return { id: id(pid), firstName: first, lastName: gender === 'male' ? 'Pastiňák' : 'Pastiňáková', gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra } as Person;
}

/**
 * Radomil (1880–1950) ⚭ Radomila (1885–1960), a photo of the couple; their son
 * Kvirín (1910–1980) ⚭ Ludomíra (born 1950, living), a photo of that couple too.
 */
function tree(): StromData {
    const u1 = { id: 'u1' as PartnershipId, person1Id: id('ra'), person2Id: id('rl'), status: 'married', childIds: [id('bo')], photo: OLD } as Partnership;
    const u2 = { id: 'u2' as PartnershipId, person1Id: id('bo'), person2Id: id('vl'), status: 'married', childIds: [], photo: LIVING } as Partnership;
    const dead = { isDeceased: true };
    return {
        persons: {
            ra: p('ra', 'Radomil', 'male', { ...dead, birthDate: '1880', deathDate: '1950', partnerships: [u1.id], childIds: [id('bo')] }),
            rl: p('rl', 'Radomila', 'female', { ...dead, birthDate: '1885', deathDate: '1960', partnerships: [u1.id], childIds: [id('bo')] }),
            bo: p('bo', 'Kvirín', 'male', { ...dead, birthDate: '1910', deathDate: '1980', parentIds: [id('ra'), id('rl')], partnerships: [u2.id] }),
            vl: p('vl', 'Ludomíra', 'female', { birthDate: '1950', partnerships: [u2.id] }),
        },
        partnerships: { u1, u2 },
    } as unknown as StromData;
}

function photosOf(privacy: PrivacyMode): string[] {
    const set = buildPageSet(tree(), { kind: 'descendants', person: id('ra') }, { lang: 'en', now: NOW, privacy });
    return pageSetImages(set).filter(i => i.kind === 'photo').map(i => i.dataUrl);
}

beforeAll(() => setLanguage('en'));

describe('the couples\' photos in the set\'s images (spec 166 D-a)', () => {
    it('a couple of the dead with a photo counts, under full details and under protection', () => {
        expect(photosOf('full')).toContain(OLD);
        expect(photosOf('initials')).toContain(OLD);
        expect(photosOf('omit')).toContain(OLD);
    });

    it('a couple with a protected living partner: its photo counts only under full details', () => {
        expect(photosOf('full')).toContain(LIVING);
        for (const mode of ['initials', 'minimal', 'anonymous', 'omit'] as const) expect(photosOf(mode)).not.toContain(LIVING);
    });

    it('each photo once', () => {
        const all = photosOf('full');
        expect(all.filter(u => u === OLD)).toHaveLength(1);
        expect(all.filter(u => u === LIVING)).toHaveLength(1);
    });
});
