/**
 * The house gallery (spec 145 T29): the app's model by town in the Houses list's order (§1, O1 a view from above in
 * it), the houses without a picture and the walk (§4), the enlargement's picture (O2) and an output's gallery equal
 * to its house pages (§7: the same houses, the same pictures, none of a protected living person).
 */
import { describe, expect, it } from 'vitest';
import type { HouseId, HousePortraitSource, PersonId, StromData } from '../types.js';
import type { TreeHouse } from '../houses.js';
import { collectHouses } from '../houses.js';
import { POOL_REF, remoteThumbAddr } from '../image-ref.js';
import { galleryFileCount, galleryFileModel, galleryModel, galleryOutputModel, galleryZoomSource } from '../houses-gallery.js';
import { buildPageSet } from '../family-pages.js';
import { buildPageSetHtml } from '../family-pages-html.js';
import { buildHousesGalleryDocument, galleryArticleHtml } from '../houses-gallery-html.js';
import { buildLineages, rods } from '../lineage.js';
import { HOUSE_ID, HOUSE_NOW, OLD_HOUSE_ID, houseTree } from './helpers/house-book-fixture.js';

const JPEG = (tag: string): string => `data:image/jpeg;base64,${btoa(tag)}`;
const MAP: HousePortraitSource = { by: 'user', from: { kind: 'research', file: 'I0008', sha: 'A'.repeat(64) }, region: { x: 0, y: 0, w: 1, h: 1 }, view: 'map', credit: 'ČÚZK', license: 'CC BY 4.0' };
const STREET: HousePortraitSource = { by: 'user', from: { kind: 'own' }, region: { x: 0, y: 0, w: 1, h: 1 }, view: 'street', private: true, source: 'https://www.google.com/maps/@49.5,15.2' };
const OWN: HousePortraitSource = { by: 'user', from: { kind: 'own' }, region: { x: 0, y: 0, w: 1, h: 1 } };

/** A house of the window as collectHouses gives it, only what the gallery reads. */
function house(town: string, text: string, over: boolean, from = 1800): TreeHouse {
    const townKey = town.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
    const id = `${townKey}|${text.replace(/\D/g, '')}` as HouseId;
    return {
        id, ref: { town, house: text } as TreeHouse['ref'], townKey, text, numbers: [{ house: text } as TreeHouse['numbers'][number]],
        facts: [{ kind: 'birth', personId: 'p' as PersonId, year: from } as TreeHouse['facts'][number]],
        surnames: [], period: { from, to: from + (over ? 40 : 1) }, generations: over ? 2 : 1, persons: 1, personIds: ['p' as PersonId],
        marriedIn: [], overThreshold: over,
    };
}

function windowTree() {
    const houses = [
        house('Lomnava', 'čp. 47', true, 1750), house('Lomnava', 'čp. 3', true, 1780), house('Lomnava', 'čp. 12', true, 1800),
        house('Lomnava', 'čp. 2', false), house('Lomnava', 'čp. 9', true, 1850),
        house('Kozlotín', 'čp. 214', true), house('Kozlotín', 'čp. 5', true),
        house('Velké Smrkovišťany u Lomnavy', 'čp. 1', true),
    ];
    const id = (town: string, n: number): HouseId => houses.find(h => h.ref.town === town && h.text === `čp. ${n}`)!.id;
    const data = {
        persons: {}, partnerships: {},
        houses: {
            [id('Lomnava', 47)]: { portrait: JPEG('47'), portraitSource: OWN, name: 'U Mlynářů', location: { lat: 49.5, lng: 15.2, how: 'manual' } },
            [id('Lomnava', 3)]: { portrait: JPEG('3'), portraitSource: MAP, location: { lat: 49.5, lng: 15.21, how: 'manual' } },
            [id('Lomnava', 12)]: { location: { lat: 49.5, lng: 15.22, how: 'manual' } },
            [id('Lomnava', 2)]: { portrait: JPEG('2') },
            [id('Kozlotín', 214)]: { portrait: JPEG('214'), portraitSource: STREET, name: 'Hospodářský dvůr Pod Lipovou strání' },
        },
    } as unknown as StromData;
    return { houses, data, id };
}

describe('the app\'s gallery (§1, §4)', () => {
    it('towns as the Houses list orders them, a town without a picture left out and counted; houses by number, those below the threshold after', () => {
        const { houses, data } = windowTree();
        const m = galleryModel(data, houses, { lang: 'cs' });
        expect(m.towns.map(t => t.town)).toEqual(['Lomnava', 'Kozlotín']);
        expect(m.restTowns).toBe(1);
        expect(m.count).toBe(4);
        const lom = m.towns[0];
        // O1: the view from above (čp. 3) is in it, with its mark; čp. 2 is below the threshold, after.
        expect(lom.items.map(i => i.label)).toEqual(['čp.\u00a03', 'čp.\u00a047', 'čp.\u00a02']);
        expect(lom.items[0].view).toBe('map');
        expect(lom.items[1]).toMatchObject({ name: 'U Mlynářů', title: 'Lomnava čp.\u00a047' });
        expect(lom.all).toBe(5);
        expect(lom.missing).toBe(2);
        expect(m.towns[1].items[0]).toMatchObject({ view: 'street', privateUse: true });
    });

    it('a house shown with the research\'s picture has its tile; the walk and the output read the tree alone (T38)', () => {
        const { houses, data, id } = windowTree();
        const twelve = id('Lomnava', 12);
        const shownOf = (h: TreeHouse) => h.id === twelve ? { ...data.houses![twelve], portrait: remoteThumbAddr('a'.repeat(64)) } : data.houses?.[h.id];
        const plain = galleryModel(data, houses, { lang: 'cs' }).towns[0];
        const lom = galleryModel(data, houses, { lang: 'cs', shownOf }).towns[0];
        expect(lom.items.map(i => i.id)).toContain(twelve);
        expect(lom.missing).toBe(plain.missing - 1);
        expect(lom.walkN).toBe(plain.walkN);
        expect(data.houses![twelve]).not.toHaveProperty('portrait');
    });

    it('the window\'s sort orders the houses ("oldest")', () => {
        const { houses, data } = windowTree();
        const lom = galleryModel(data, houses, { sort: 'oldest' }).towns[0];
        expect(lom.items.map(i => i.label)).toEqual(['čp.\u00a047', 'čp.\u00a03', 'čp.\u00a02']);
        const people = galleryModel(data, houses, { sort: 'number' }).towns[0];
        expect(people.items.map(i => i.label)).toEqual(['čp.\u00a03', 'čp.\u00a047', 'čp.\u00a02']);
    });

    it('one town: only its houses, no other towns counted; a town without a picture is empty', () => {
        const { houses, data } = windowTree();
        const one = galleryModel(data, houses, { town: 'Kozlotín' });
        expect(one.towns.map(t => t.town)).toEqual(['Kozlotín']);
        expect(one.restTowns).toBe(0);
        expect(one.towns[0]).toMatchObject({ all: 2, missing: 1 });
        const none = galleryModel(data, houses, { town: 'Velké Smrkovišťany u Lomnavy' });
        expect(none.towns).toEqual([]);
        expect(none.count).toBe(0);
    });

    it('an empty gallery of the whole tree: its text and button only, no "other towns" line (§9, N2 of the 1219 check)', () => {
        const { houses, data } = windowTree();
        for (const h of Object.values(data.houses!)) delete h.portrait;
        const m = galleryModel(data, houses, { lang: 'de' });
        expect(m.count).toBe(0);
        expect(m.restTowns).toBe(3);
        const html = galleryArticleHtml(m, { lang: 'de', mode: 'app', name: 'Strom', missing: { walk: true }, emptyHtml: '<div class="hg-empty">x</div>' });
        expect(html).toContain('hg-empty');
        expect(html).not.toContain('hg-rest');
        // With a town shown the line stays.
        const full = windowTree();
        const shown = galleryArticleHtml(galleryModel(full.data, full.houses, { lang: 'de' }), { lang: 'de', mode: 'app', name: 'Strom', missing: { walk: true } });
        expect(shown).toContain('hg-rest');
    });

    it('the walk: houses with a point without a portrait or with the view from above alone (O1)', () => {
        const { houses, data } = windowTree();
        const m = galleryModel(data, houses, { researchOf: () => null });
        // čp. 12 (no portrait) and čp. 3 (view from above); čp. 47 has a photo, čp. 9 and čp. 2 no point.
        expect(m.towns[0].walkN).toBe(2);
        expect(m.towns[1].walkN).toBe(0);
        expect(galleryModel(data, houses).towns[0].walkN).toBe(0);
    });
});

describe('the enlargement\'s picture (O2)', () => {
    it('the app: the own photo whole, the research\'s picture, else the portrait at most twice; the file: the portrait', () => {
        expect(galleryZoomSource({ portrait: 'p', photo: 'ph', portraitSource: OWN }, 'app')).toEqual({ src: 'ph', capTwice: false });
        expect(galleryZoomSource({ portrait: 'p', portraitSource: MAP }, 'app')).toEqual({ src: 'p', research: { sha: 'a'.repeat(64) }, capTwice: true });
        expect(galleryZoomSource({ portrait: 'p', photo: 'ph' }, 'file')).toEqual({ src: 'p', capTwice: true });
        expect(galleryZoomSource({ portrait: 'p', portraitSource: STREET }, 'app')).toEqual({ src: 'p', capTwice: true });
        expect(galleryZoomSource({}, 'app')).toBeNull();
    });

    it('a research portrait of 512 px and more shows itself, an older smaller one the research preview (spec 145 T30)', () => {
        expect(galleryZoomSource({ portrait: 'p', portraitSource: MAP }, 'app', 1200)).toEqual({ src: 'p', capTwice: true });
        expect(galleryZoomSource({ portrait: 'p', portraitSource: MAP }, 'app', 512)).toEqual({ src: 'p', capTwice: true });
        expect(galleryZoomSource({ portrait: 'p', portraitSource: MAP }, 'app', 256)).toEqual({ src: 'p', research: { sha: 'a'.repeat(64) }, capTwice: true });
        expect(galleryZoomSource({ portrait: 'p', portraitSource: MAP }, 'app', null)).toEqual({ src: 'p', research: { sha: 'a'.repeat(64) }, capTwice: true });
    });
});

describe('an output\'s gallery = its house pages (§7)', () => {
    const LIVING_HOUSE = 'hvozdnice|8';
    function tree(): StromData {
        const d = houseTree();
        // A house only the living person lived at: never in an output.
        const living = d.persons['bohuslava' as PersonId];
        living.events = [...(living.events ?? []), { id: 'e-living-8', type: 'residence', place: 'Hvozdnice', address: 'čp. 8', date: '2018' }];
        d.houses = {
            ...d.houses,
            [HOUSE_ID]: { ...d.houses![HOUSE_ID], portrait: JPEG('street16'), portraitSource: STREET, topView: JPEG('top16'), topViewSource: MAP },
            [OLD_HOUSE_ID]: { ...d.houses![OLD_HOUSE_ID], portrait: JPEG('own3'), portraitSource: OWN },
            [LIVING_HOUSE]: { portrait: JPEG('living8'), portraitSource: OWN },
        };
        return d;
    }
    function set(data: StromData, extra: Record<string, unknown>) {
        const rod = rods(buildLineages(data)).find(r => r.surname === 'Prouzal')!;
        return buildPageSet(data, { kind: 'rods', rods: [rod.id] }, { lang: 'en', now: HOUSE_NOW, ...extra });
    }
    /** The portrait each house page of the set shows (its img in the portrait's button or link). */
    function pagePortraits(s: ReturnType<typeof set>): Map<string, string> {
        const html = buildPageSetHtml(s);
        const out = new Map<string, string>();
        for (const [id, slug] of s.houseSlug ?? []) {
            const at = html.indexOf(`id="${slug}"`);
            const end = html.indexOf('<section class="sp-page', at + 10);
            const page = html.slice(at, end < 0 ? undefined : end);
            const m = /<a class="pp-portrait"[^>]*><img class="pp-photo" src="([^"]+)"/.exec(page);
            if (m) out.set(id, m[1]);
        }
        return out;
    }

    const variants: [string, Record<string, unknown>, number][] = [
        ['default', {}, 2],
        ['leave out the living', { privacy: 'omit' }, 2],
        ['no photos', { photos: 'none' }, 0],
        ['without pictures for private use', { privatePictures: false }, 2],
    ];
    for (const [name, extra, n] of variants) {
        it(`${name}: the same houses and pictures as the house pages, none of the living person`, () => {
            const data = tree();
            expect(collectHouses(data).some(h => h.id === LIVING_HOUSE)).toBe(true);
            const s = set(data, extra);
            const model = galleryOutputModel({ ...s, options: s.options });
            const shown = new Map(model.towns.flatMap(t => t.items.map(i => [i.id, i.src] as const)));
            expect(shown).toEqual(pagePortraits(s));
            expect(shown.size).toBe(n);
            expect(shown.has(LIVING_HOUSE)).toBe(false);
            expect(model.towns.every(t => t.all === t.items.length && t.missing === 0)).toBe(true);
        });
    }

    it('the Houses window\'s Save HTML (§5): the houses and names the outputs show, never a house of only the living (N1)', () => {
        const data = tree();
        const app = galleryModel(data, collectHouses(data), { lang: 'en' });
        // The window's gallery shows the living person's house (the app is for the tree's keeper)…
        expect(app.towns.flatMap(t => t.items).some(i => i.id === LIVING_HOUSE)).toBe(true);
        for (const privatePictures of [true, false]) {
            const saved = galleryFileModel(data, app, { privatePictures, now: HOUSE_NOW });
            const items = saved.towns.flatMap(t => t.items);
            // …the saved file does not: the same houses, pictures and names as the family pages' gallery.
            expect(items.some(i => i.id === LIVING_HOUSE)).toBe(false);
            const s = set(data, privatePictures ? {} : { privatePictures: false });
            const out = galleryOutputModel(s).towns.flatMap(t => t.items);
            expect(items.map(i => [i.id, i.src, i.name ?? ''])).toEqual(out.map(i => [i.id, i.src, i.name ?? '']));
            expect(saved.count).toBe(items.length);
            expect(saved.restTowns).toBe(0);
        }
        // A house of people of the last ~100 years keeps its name after the farm to itself; an old one keeps it.
        const items = galleryFileModel(data, app, { privatePictures: true, now: HOUSE_NOW }).towns.flatMap(t => t.items);
        expect(items.find(i => i.id === HOUSE_ID)?.name).toBeUndefined();
        expect(items.find(i => i.id === OLD_HOUSE_ID)?.name).toBe('Na Mlýnku');
    });

    it('the Save HTML dialog\'s count is the file\'s, not the window\'s, also before the pictures are loaded whole (drobnosti 19 Dec 2026)', () => {
        const data = tree();
        const app = galleryModel(data, collectHouses(data), { lang: 'en' });
        for (const privatePictures of [true, false]) {
            const file = galleryFileModel(data, app, { privatePictures, now: HOUSE_NOW }).count;
            expect(galleryFileCount(data, app, { privatePictures, now: HOUSE_NOW })).toBe(file);
            // Fewer than the window's: the living person's house is not in the file.
            expect(file).toBeLessThan(app.count);
            expect(file).toBeGreaterThan(0);
        }
        // The tree as the app holds it: the portraits in the image pool (a reference, not a data: URL) still counted.
        const pooled: StromData = { ...data, houses: Object.fromEntries(Object.entries(data.houses ?? {}).map(([id, u]) =>
            [id, { ...u, ...(u.portrait ? { portrait: `${POOL_REF}p:${'a'.repeat(40)}` } : {}) }])) };
        expect(galleryFileModel(pooled, app, { privatePictures: true, now: HOUSE_NOW }).count).toBe(0);
        expect(galleryFileCount(pooled, app, { privatePictures: true, now: HOUSE_NOW }))
            .toBe(galleryFileModel(data, app, { privatePictures: true, now: HOUSE_NOW }).count);
    });

    it('without pictures for private use the view from above takes the snapshot\'s place; without one the house is not in it', () => {
        const s = set(tree(), { privatePictures: false });
        const items = galleryOutputModel(s).towns.flatMap(t => t.items);
        expect(items.find(i => i.id === HOUSE_ID)).toMatchObject({ src: JPEG('top16'), view: 'map' });
        const noTop = tree();
        delete noTop.houses![HOUSE_ID].topView;
        const s2 = set(noTop, { privatePictures: false });
        expect(galleryOutputModel(s2).towns.flatMap(t => t.items).some(i => i.id === HOUSE_ID)).toBe(false);
        expect(galleryOutputModel(set(tree(), { photos: 'none' })).count).toBe(0);
    });

    it('the family pages\' gallery page (§8): under the index of houses, linked from it and from each house page with a tile', () => {
        const s = set(tree(), {});
        expect(s.gallerySlug).toBe('galerie-domu');
        const page = s.bySlug.get('galerie-domu')!;
        expect(page.kind).toBe('housesGallery');
        expect(page.crumbs.map(c => c.slug)).toEqual([s.introSlug, s.bySlug.get(page.crumbs[1].slug)!.slug, 'galerie-domu']);
        expect(s.bySlug.get(page.crumbs[1].slug)!.kind).toBe('index');
        const html = buildPageSetHtml(s);
        const items = galleryOutputModel(s).towns.flatMap(t => t.items);
        // One enlargement per tile, ‹ › between them, "House page ›" to the house's page.
        expect(html.match(/class="pp-lb hg-lb" id="galerie-domu--obr-\d+"/g)?.length).toBe(items.length);
        expect(html).toContain('href="#galerie-domu--obr-1"');
        expect(html).toContain(`class="pp-lb-nav hg-lb-page" href="#${s.houseSlug!.get(HOUSE_ID)}"`);
        // The index's line and the house pages' link, the swipe in the script.
        expect(html).toContain('<p class="hg-ixline"><a class="pp-act" href="#galerie-domu">');
        expect(html.match(/hp-gal-link" href="#galerie-domu"/g)?.length).toBe(items.length);
        expect(html).toContain("addEventListener('touchend'");
        // The tiles are the set's images (one copy in the file's styles).
        expect(html).toMatch(/<span class="pp-img pp-gal-img img-\d+" role="img"/);
    });

    it('a tile\'s name (1221): a link to the house\'s page in the app and the family pages, plain text in the saved gallery', () => {
        const data = tree();
        const app = galleryModel(data, collectHouses(data), { lang: 'cs' });
        const ids = app.towns.flatMap(t => t.items).map(i => i.id);
        // The app: each name is a link (with the house's id and "Stránka domu: …"); the picture still enlarges.
        const html = galleryArticleHtml(app, { lang: 'cs', mode: 'app', name: 'Strom' });
        expect(html.match(/<a class="hg-page" href="#" data-house="[^"]+" aria-label="Stránka domu: [^"]+">/g)?.length).toBe(ids.length);
        for (const id of ids) expect(html).toContain(`data-house="${id}" aria-label="Stránka domu:`);
        expect(html.match(/<button type="button" class="pp-gal-thumb" data-hg-i="\d+"/g)?.length).toBe(ids.length);
        // Save HTML: one file without house pages, the names as text.
        const file = buildHousesGalleryDocument(galleryFileModel(data, app, { privatePictures: true, now: HOUSE_NOW }),
            { lang: 'cs', name: 'Strom', now: HOUSE_NOW });
        expect(file).not.toContain('class="hg-page"');
        expect(file).toMatch(/<span class="pp-gal-cap" title="[^"]+"><b>/);
        expect(file).not.toMatch(/<span class="pp-gal-cap" title="[^"]+"><a /);
        // The family pages (houses with pages): the name leads to the house's page.
        const s = set(data, {});
        const pages = buildPageSetHtml(s);
        const items = galleryOutputModel(s).towns.flatMap(t => t.items);
        expect(items.length).toBeGreaterThan(0);
        for (const it of items) {
            expect(pages).toMatch(new RegExp(`data-house="${it.id.replace(/[|]/g, '\\|')}">.*?<span class="pp-gal-cap" title="[^"]+"><a class="pp-link" href="#${s.houseSlug!.get(it.id)}">`));
        }
    });

    it('"maybe family N" on a tile (spec 145 T34): in the app with the research\'s count, never in a file', () => {
        const data = tree();
        const app = galleryModel(data, collectHouses(data), { lang: 'cs' });
        const first = app.towns[0].items[0].id;
        const family = (id: string): number => (id === first ? 2 : 0);
        const html = galleryArticleHtml(app, { lang: 'cs', mode: 'app', name: 'Strom', family });
        expect(html.match(/house-tag--family/g)?.length).toBe(1);
        expect(html).toContain('title="2 možní příbuzní mimo strom">možná rodina 2</span>');
        expect(galleryArticleHtml(app, { lang: 'cs', mode: 'file', name: 'Strom', family })).not.toContain('house-tag--family');
        expect(galleryArticleHtml(app, { lang: 'cs', mode: 'app', name: 'Strom' })).not.toContain('house-tag--family');
    });

    it('no gallery page without house pictures in the output, and no link to one', () => {
        for (const extra of [{ photos: 'none' }, { houses: 'mention' }]) {
            const s = set(tree(), extra);
            expect(s.gallerySlug).toBeUndefined();
            expect(s.bySlug.has('galerie-domu')).toBe(false);
            const html = buildPageSetHtml(s);
            expect(html).not.toContain('galerie-domu');
            expect(html).not.toContain('hg-ixline');
        }
    });
});
