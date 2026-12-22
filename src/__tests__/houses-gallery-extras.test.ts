/**
 * What a house's enlargement adds (spec 145 T32): the street view's row at its point (Mapy.com only in CZ/SK, none
 * without a point, K32.1), its pictures from its house page and the pictures it only links to (↗), in the app, the
 * saved gallery (K32.2) and the family pages (K32.3), and none in an output where living people of the tree lived
 * (house-privacy.ts, K32.4).
 */
import { describe, expect, it } from 'vitest';
import type { HouseId, HousePortraitSource, HouseUserData, PersonId, StromData } from '../types.js';
import type { HouseLookImage, HouseResearch } from '../house-bridge.js';
import { collectHouses, type TreeHouse } from '../houses.js';
import { galleryExtrasEmpty, houseGalleryExtras, houseGalleryOutputExtras } from '../houses-gallery-extras.js';
import { galleryFileModel, galleryModel, galleryOutputModel } from '../houses-gallery.js';
import { buildHousesGalleryDocument, galleryExtrasLinesHtml, galleryLightboxesHtml } from '../houses-gallery-html.js';
import { buildPageSet } from '../family-pages.js';
import { buildPageSetHtml } from '../family-pages-html.js';
import { houseElsewhereHtml } from '../house-map.js';
import { buildLineages, rods } from '../lineage.js';
import { HOUSE_ID, HOUSE_NOW, OLD_HOUSE_ID, houseTree } from './helpers/house-book-fixture.js';

const JPEG = (tag: string): string => `data:image/jpeg;base64,${btoa(tag)}`;
const OWN: HousePortraitSource = { by: 'user', from: { kind: 'own' }, region: { x: 0, y: 0, w: 1, h: 1 } };
const SHA_HOUSE = 'a'.repeat(64);
const SHA_PORTRAIT = 'b'.repeat(64);
const SHA_MATERIAL = 'c'.repeat(64);

const IMAGES: HouseLookImage[] = [
    // Taken over: the research keeps the file.
    { file: 'I0101', sha: SHA_HOUSE.toUpperCase(), mime: 'image/jpeg', house: true, url: 'https://pictures.example.org/stodola-1930.jpg',
        credit: 'Obecní kronika', license: 'CC BY 4.0', at: '2026-12-01', taken: true },
    // The portrait was cut from this one: not twice in the enlargement.
    { file: 'I0102', sha: SHA_PORTRAIT, mime: 'image/jpeg', house: true, url: 'https://pictures.example.org/dvur.jpg', taken: true },
    // From the web under a free licence and one for private use.
    { url: 'https://pictures.example.org/statek-1910.jpg', house: true, credit: 'J. Novotný', license: 'CC BY-SA 4.0' },
    { url: 'https://pictures.example.org/statek-1950.jpg', house: true, credit: 'Rodinné album', private: true },
    // A view from the map, a town overview (not the house), an address without a licence (not shown) and a page (a link).
    { url: 'https://pictures.example.org/mapa-1842.png', house: true, kind: 'map', credit: 'ČÚZK', license: 'CC BY 4.0' },
    { url: 'https://pictures.example.org/obec.jpg', house: false, license: 'CC0' },
    { url: 'https://pictures.example.org/bez-licence.jpg', house: true },
    { url: 'https://archiv.example.org/fotosbirka/statek', house: true, credit: 'Archiv obce', license: 'CC BY 4.0' },
];

function research(key: HouseId, over: Partial<HouseResearch> = {}): HouseResearch {
    return {
        id: 'A0002', key, place: { key: 'mlynkovice', id: 'L0002', name: 'Mlýnkovice' }, house: '3', state: 'done', persons: [], numbers: [],
        timeline: [], holders: [], residents: [], maps: [], passed: [], manual: [], unknown: [], archiveOnly: [], sensitive: [], same: [],
        materials: [
            { id: 'M0001', kind: 'photo', title: 'Dvůr po opravě', file: 'dvur.jpg', sha: SHA_MATERIAL, mime: 'image/jpeg' },
            { id: 'M0002', kind: 'memory', text: 'Vzpomínka' },
        ],
        look: { text: 'Roubené stavení', images: IMAGES },
        ...over,
    };
}

function treeHouse(data: StromData, id: HouseId): TreeHouse {
    return collectHouses(data).find(h => h.id === id)!;
}

describe('the street view\'s row (K32.1)', () => {
    it('Mapy.com and Google in CZ/SK, Google alone elsewhere, none without a point', () => {
        const data = houseTree();
        const h = treeHouse(data, OLD_HOUSE_ID);
        const at = (point: { lat: number; lng: number } | null) =>
            houseGalleryExtras(data, h, null, { lang: 'en', mode: 'app', point }).street.map(l => l.id);
        expect(at({ lat: 49.6, lng: 15.3 })).toEqual(['mapy', 'streetview']);
        expect(at({ lat: 48.15, lng: 17.1 })).toEqual(['mapy', 'streetview']);
        expect(at({ lat: 48.85, lng: 2.35 })).toEqual(['streetview']);
        expect(at(null)).toEqual([]);
        // Without `point` the house's shown point (its own location here).
        const own = houseGalleryExtras(data, h, null, { lang: 'cs', mode: 'app' }).street;
        expect(own.map(l => l.label)).toEqual(['Mapy.com', 'Google']);
        expect(own.every(l => /^https:\/\//.test(l.url))).toBe(true);
        const none = houseTree();
        delete none.houses![OLD_HOUSE_ID].location;
        expect(houseGalleryExtras(none, treeHouse(none, OLD_HOUSE_ID), null, { lang: 'en', mode: 'app' }).street).toEqual([]);
    });
});

describe('the house\'s pictures in the app (K32.1)', () => {
    it('the house page\'s pictures in its order, the materials\' photos, not the portrait\'s picture again; links for the rest', () => {
        const data = houseTree();
        const h = treeHouse(data, OLD_HOUSE_ID);
        const got = new Set<string>();
        const x = houseGalleryExtras(data, h, research(OLD_HOUSE_ID), {
            lang: 'en', mode: 'app', pending: true, skipSha: SHA_PORTRAIT.toUpperCase(),
            stored: (sha) => { got.add(sha); return sha === SHA_HOUSE ? 'blob:stored-house' : null; },
            material: () => null,
        });
        expect(got.has(SHA_HOUSE)).toBe(true);
        expect(got.has(SHA_PORTRAIT)).toBe(false);
        expect(x.pictures.map(p => p.src)).toEqual([
            'blob:stored-house',
            'https://pictures.example.org/statek-1910.jpg',
            'https://pictures.example.org/statek-1950.jpg',
            'https://pictures.example.org/mapa-1842.png',
            // The material's photo still on its way from the research.
            null,
        ]);
        expect(x.pictures[0].caption).toBe('Obecní kronika · CC BY 4.0');
        expect(x.pictures[2].caption).toContain('Rodinné album');
        expect(x.pictures[3].caption.startsWith(x.pictures[3].caption.split(' · ')[0])).toBe(true);
        expect(x.pictures[4].caption).toBe('Dvůr po opravě');
        // The town overview and the address without a licence are not the house's pictures; a page is a link.
        expect(JSON.stringify(x)).not.toContain('obec.jpg');
        expect(JSON.stringify(x)).not.toContain('bez-licence');
        expect(x.links).toEqual([{ caption: 'Archiv obce · CC BY 4.0', url: 'https://archiv.example.org/fotosbirka/statek' }]);
    });

    it('a gift without the stored picture (not pending): its web address as a link', () => {
        const data = houseTree();
        const x = houseGalleryExtras(data, treeHouse(data, OLD_HOUSE_ID), research(OLD_HOUSE_ID), {
            lang: 'en', mode: 'app', stored: () => null,
        });
        expect(x.pictures.some(p => p.src === null)).toBe(false);
        expect(x.links.map(l => l.url)).toContain('https://pictures.example.org/stodola-1930.jpg');
    });
});

describe('an output\'s additions (K32.2–K32.4)', () => {
    const o = { lang: 'en' as const, now: HOUSE_NOW };
    it('a house where a living person of the tree lived gets none (house-privacy.ts)', () => {
        const data = houseTree();
        const living = houseGalleryOutputExtras(data, treeHouse(data, HOUSE_ID), research(HOUSE_ID), { ...o, stored: () => JPEG('x') });
        expect(galleryExtrasEmpty(living)).toBe(true);
        const old = houseGalleryOutputExtras(data, treeHouse(data, OLD_HOUSE_ID), research(OLD_HOUSE_ID), o);
        expect(old.street.length).toBeGreaterThan(0);
        expect(old.pictures.length).toBeGreaterThan(0);
    });

    it('the output\'s choices: no location → no street view; no web photos → links; no private pictures → their link only', () => {
        const data = houseTree();
        const h = treeHouse(data, OLD_HOUSE_ID);
        const r = research(OLD_HOUSE_ID);
        expect(houseGalleryOutputExtras(data, h, r, { ...o, location: false }).street).toEqual([]);
        const noWeb = houseGalleryOutputExtras(data, h, r, { ...o, webPhotos: false, stored: () => JPEG('s') });
        expect(noWeb.pictures).toEqual([]);
        expect(noWeb.links.map(l => l.url)).toEqual(expect.arrayContaining([
            'https://pictures.example.org/stodola-1930.jpg', 'https://pictures.example.org/statek-1910.jpg']));
        const noPrivate = houseGalleryOutputExtras(data, h, r, { ...o, privatePictures: false });
        expect(noPrivate.pictures.some(p => p.src?.includes('statek-1950'))).toBe(false);
        const link = noPrivate.links.find(l => l.url.includes('statek-1950'));
        expect(link?.caption).not.toContain('Rodinné album');
        // The stored picture put in as the file holds it; the materials' photos are the app's only.
        const withStored = houseGalleryOutputExtras(data, h, r, { ...o, stored: (sha) => sha === SHA_HOUSE ? JPEG('stored') : null });
        expect(withStored.pictures[0].src).toBe(JPEG('stored'));
        expect(withStored.pictures.some(p => p.caption === 'Dvůr po opravě')).toBe(false);
        // A location hidden by hand: no street view in an output.
        const hidden = houseTree();
        hidden.houses![OLD_HOUSE_ID] = { ...hidden.houses![OLD_HOUSE_ID], hideLocation: true } satisfies HouseUserData;
        expect(houseGalleryOutputExtras(hidden, treeHouse(hidden, OLD_HOUSE_ID), r, o).street).toEqual([]);
    });
});

function outputTree(): StromData {
    const d = houseTree();
    d.houses = {
        ...d.houses,
        [HOUSE_ID]: { ...d.houses![HOUSE_ID], portrait: JPEG('own16'), portraitSource: OWN },
        [OLD_HOUSE_ID]: { ...d.houses![OLD_HOUSE_ID], portrait: JPEG('own3'), portraitSource: OWN },
    };
    // Both houses' people are of the old days but čp. 16's last one lives (the fixture's Bohuslava, 2015).
    expect(d.persons['bohuslava' as PersonId]).toBeTruthy();
    return d;
}

describe('the saved gallery and the family pages (K32.2, K32.3)', () => {
    it('the saved gallery: the old house\'s row, "More pictures (N)" and its pictures\' lightboxes; nothing for the house of the living', () => {
        const data = outputTree();
        const app = galleryModel(data, collectHouses(data), { lang: 'de' });
        const file = galleryFileModel(data, app, {
            privatePictures: true, now: HOUSE_NOW, lang: 'de', researchOf: (h) => research(h.id),
            stored: (sha) => sha === SHA_HOUSE ? JPEG('stored') : null,
        });
        const items = file.towns.flatMap(t => t.items);
        // čp. 16 is in the file (its people of the old days), without additions: a living person of the tree lived there.
        expect(items.find(i => i.id === HOUSE_ID)).toBeTruthy();
        expect(items.find(i => i.id === HOUSE_ID)?.extras).toBeUndefined();
        const old = items.find(i => i.id === OLD_HOUSE_ID)!;
        // The stored picture, the two from the web and the map's view (the portrait's own file not stored: a link).
        expect(old.extras?.pictures.length).toBe(4);
        const html = buildHousesGalleryDocument(file, { lang: 'de', name: 'Familie Prouzal', now: HOUSE_NOW });
        expect(html).toContain('Weitere Bilder (4)');
        expect(html).toContain('Bilder im Web:');
        expect(html).toContain('Mapy.com ↗');
        expect(html).toContain('Google ↗');
        // Each picture its lightbox, ‹ › among them, then on (the last one's → leaves the house).
        const n = items.indexOf(old) + 1;
        for (let k = 1; k <= 4; k++) expect(html).toContain(`id="hg--obr-${n}-${k}"`);
        expect(html).not.toContain(`id="hg--obr-${n}-5"`);
        expect(html).toContain('Bild 1 von 4');
        const box = (id: string): string => { const at = html.indexOf(`id="${id}"`); return html.slice(at, html.indexOf('<div class="pp-lb ', at + 5)); };
        // The house's enlargement leads to its first picture; the first goes back to the house, the last on past the house.
        expect(box(`hg--obr-${n}`)).toContain(`href="#hg--obr-${n}-1"`);
        expect(box(`hg--obr-${n}-1`)).toContain(`href="#hg--obr-${n}"`);
        expect(box(`hg--obr-${n}-2`)).toContain(`href="#hg--obr-${n}-3"`);
        const last = box(`hg--obr-${n}-4`);
        expect(last).toContain(`href="#hg--obr-${n}-3"`);
        expect(last).toContain(n < items.length ? `href="#hg--obr-${n + 1}"` : 'data-pp-lb="prev"');
        expect(html).toContain('src="https://pictures.example.org/statek-1910.jpg"');
        expect(html).toContain(JPEG('stored'));
        expect(html).not.toContain('obec.jpg');
        // Without the research no additions but the street view.
        const bare = galleryFileModel(data, app, { privatePictures: true, now: HOUSE_NOW });
        expect(bare.towns.flatMap(t => t.items).every(i => !i.extras)).toBe(true);
    });

    it('no "Paste snapshot…" in a file, also for a house with the view from above alone: the links stay as they were (1222)', () => {
        const data = houseTree();
        data.houses = { ...data.houses, [OLD_HOUSE_ID]: { ...data.houses?.[OLD_HOUSE_ID], portrait: JPEG('top'), portraitSource: { ...OWN, view: 'map' },
            location: { lat: 49.6118, lng: 15.2251, how: 'manual' } } };
        const x = houseGalleryExtras(data, treeHouse(data, OLD_HOUSE_ID), null, { lang: 'de', mode: 'file' });
        for (const html of [galleryExtrasLinesHtml(x, 'de', '#n'), galleryExtrasLinesHtml(x, 'de', null), houseElsewhereHtml({ lat: 49.6118, lng: 15.2251 }, 'de')]) {
            expect(html).toContain('Mapy.com ↗');
            expect(html).not.toMatch(/street-paste|Bild einfügen/);
        }
        const file = galleryFileModel(data, galleryModel(data, collectHouses(data), { lang: 'de' }), { privatePictures: true, now: HOUSE_NOW, lang: 'de', researchOf: () => null });
        const html = buildHousesGalleryDocument(file, { lang: 'de', name: 'Familie Prouzal', now: HOUSE_NOW });
        expect(html).toContain('Mapy.com ↗');
        expect(html).not.toMatch(/data-street-paste|Bild einfügen/);
    });

    it('the family pages\' gallery: the old house\'s additions by the set\'s choices, none for a house of the living', () => {
        const data = outputTree();
        // The living person's house is in the set (left out: the person, not the house of the old days).
        delete data.persons['bohuslava' as PersonId].events;
        const rod = rods(buildLineages(data)).find(r => r.surname === 'Prouzal')!;
        const houseResearch = new Map<HouseId, HouseResearch>([[HOUSE_ID as HouseId, research(HOUSE_ID as HouseId)], [OLD_HOUSE_ID as HouseId, research(OLD_HOUSE_ID as HouseId)]]);
        const s = buildPageSet(data, { kind: 'rods', rods: [rod.id] }, { lang: 'en', now: HOUSE_NOW, houseResearch });
        const items = galleryOutputModel(s).towns.flatMap(t => t.items);
        const old = items.find(i => i.id === OLD_HOUSE_ID);
        expect(old?.extras?.street.map(l => l.id)).toEqual(['mapy', 'streetview']);
        expect(old?.extras?.pictures.length).toBeGreaterThan(0);
        const html = buildPageSetHtml(s);
        expect(html).toContain('More pictures (');
        expect(html).toContain('Pictures on the web:');
        // Without the house location choice: no street view; without web photos: links only.
        const s2 = buildPageSet(data, { kind: 'rods', rods: [rod.id] }, { lang: 'en', now: HOUSE_NOW, houseResearch, houseLocations: false, webPhotos: false });
        const old2 = galleryOutputModel(s2).towns.flatMap(t => t.items).find(i => i.id === OLD_HOUSE_ID);
        expect(old2?.extras?.street ?? []).toEqual([]);
        expect(old2?.extras?.pictures ?? []).toEqual([]);
        expect(old2?.extras?.links.length).toBeGreaterThan(0);
    });

    it('the living house in the family pages: no additions, no picture\'s lightbox', () => {
        const data = outputTree();
        const rod = rods(buildLineages(data)).find(r => r.surname === 'Prouzal')!;
        const houseResearch = new Map<HouseId, HouseResearch>([[HOUSE_ID as HouseId, research(HOUSE_ID as HouseId)]]);
        const s = buildPageSet(data, { kind: 'rods', rods: [rod.id] }, { lang: 'en', now: HOUSE_NOW, houseResearch });
        const model = galleryOutputModel(s);
        expect(model.towns.flatMap(t => t.items).every(i => i.id !== HOUSE_ID || !i.extras)).toBe(true);
        const lb = galleryLightboxesHtml(model, { lang: 'en', mode: 'file', name: 'Prouzal', anchor: 'g', closeHref: '#g' });
        expect(lb).not.toMatch(/--obr-\d+-\d+/);
    });
});
