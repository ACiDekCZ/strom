/**
 * Web photos in outputs › Embed in file (1129 part B): the saved house page, the book and the family pages with the
 * houses' and towns' web pictures downloaded when saving and put in as data URLs — each address once per save,
 * without the referrer and credentials, a Commons Special:FilePath through the wiki's API; a picture that does not
 * come (offline, an error, CORS, too late) keeps its <img> from the web, the caption with its link stays. The
 * setting: an unsaved one is Embed in file, a stored `true` (the choice made before) stays Load from web.
 * Invented data (helpers/house-book-fixture.ts), the network stubbed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSettings, StromData } from '../types.js';
import type { HouseResearch } from '../house-bridge.js';
import { collectHouses, type TreeHouse } from '../houses.js';
import { buildHousePageDocument } from '../house-page.js';
import { defaultBookOptions } from '../book-options.js';
import { buildFamilyBook } from '../book.js';
import { buildPageSet } from '../family-pages.js';
import { buildPageSetHtml } from '../family-pages-html.js';
import { buildLineages, rods } from '../lineage.js';
import { SettingsManager } from '../settings.js';
import { SETTINGS_KEY } from '../model-values.js';
import { embedWebPictures, webPictureEmbedder, webPictureSources, type WebPictureDeps } from '../web-pictures.js';
import { HOUSE_ID, HOUSE_NOW, houseResearch, houseTree } from './helpers/house-book-fixture.js';

const HOUSE_IMG = 'https://example.org/dum.jpg';
const TOWN_IMG = 'https://pictures.example.org/naves.png?v=1&w=800';
const COMMONS_PAGE = 'https://commons.wikimedia.org/wiki/File:N%C3%A1ves_od_kaple.jpg';
const COMMONS_SRC = 'https://commons.wikimedia.org/wiki/Special:FilePath/N%C3%A1ves_od_kaple.jpg?width=800';
const COMMONS_THUMB = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/N%C3%A1ves_od_kaple.jpg/800px-N%C3%A1ves_od_kaple.jpg';
const DATA = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

function withPictures(town = TOWN_IMG): HouseResearch {
    const r = houseResearch();
    r.look = { text: 'Zděné přízemní stavení.', images: [{ url: HOUSE_IMG, license: 'CC BY 4.0', credit: 'Archiv Brodek' }] };
    r.town = {
        id: 'A0002', place: { id: 'L0001', name: 'Bělokamen' }, text: '', passed: [], manual: [], archiveOnly: [], maps: [], unknown: [],
        pictures: [{ id: 'i1', url: town, license: 'CC BY-SA 4.0', credit: 'Jan Brodský', shows: 'Náves od kaple, 1912' }],
    };
    return r;
}

const houseOf = (data: StromData, id: string): TreeHouse => collectHouses(data).find(h => h.id === id)!;
const housePage = (r: HouseResearch = withPictures()): string => {
    const data = houseTree();
    return buildHousePageDocument(data, houseOf(data, HOUSE_ID), r, { lang: 'en', now: HOUSE_NOW });
};
const imgSrcs = (html: string): string[] => [...html.matchAll(/<img class="(?:hp-img hp-img--web|book-house-img)" src="([^"]+)"/g)].map(m => m[1]);

interface Net { asked: { url: string; init: RequestInit }[]; deps: WebPictureDeps }

/** The network as `answer` says (a Response, or a rejection), each request noted. */
function net(answer: (url: string) => Promise<Response>, timeoutMs?: number): Net {
    const asked: Net['asked'] = [];
    return {
        asked,
        deps: {
            fetch: (url, init) => { asked.push({ url, init }); return answer(url); },
            encode: async blob => (blob.type.startsWith('image/') ? DATA : null),
            ...(timeoutMs ? { timeoutMs } : {}),
        },
    };
}
const picture = (type = 'image/jpeg'): Promise<Response> => Promise.resolve(new Response(new Blob([new Uint8Array([1, 2, 3])], { type }), { status: 200 }));

describe('Embed in file: the saved house page', () => {
    it('each web picture put in as a data URL, downloaded once without the referrer and credentials; the captions with their links stay', async () => {
        const html = housePage();
        expect(webPictureSources(html)).toEqual([HOUSE_IMG, TOWN_IMG]);
        const n = net(() => picture());
        const out = await embedWebPictures(html, { deps: n.deps });
        expect(imgSrcs(out)).toEqual([DATA, DATA]);
        expect(out).not.toContain(`src="${HOUSE_IMG}"`);
        expect(n.asked.map(a => a.url)).toEqual([HOUSE_IMG, TOWN_IMG]);
        for (const a of n.asked) {
            expect(a.init.referrerPolicy).toBe('no-referrer');
            expect(a.init.credentials).toBe('omit');
            expect(a.init.mode).toBe('cors');
        }
        expect(out).toContain('Archiv Brodek · CC BY 4.0');
        expect(out).toContain(`href="${HOUSE_IMG}"`);
        expect(out).toContain('Náves od kaple, 1912');
        // No script comes with them (the page's own stay as they were).
        expect(out.match(/<script[\s>]/g)?.length ?? 0).toBe(html.match(/<script[\s>]/g)?.length ?? 0);
        // Only the pictures changed.
        expect(out.replace(/src="data:image\/jpeg;base64,[^"]+"/g, 'src=""'))
            .toBe(html.replace(/(<img class="hp-img hp-img--web" )src="[^"]+"/g, '$1src=""'));
    });

    it('a picture that does not come keeps its <img> from the web: offline, an error answer, not a picture, too late', async () => {
        const html = housePage();
        const cases: Net[] = [
            net(() => Promise.reject(new TypeError('Failed to fetch'))),
            net(() => Promise.resolve(new Response('no', { status: 404 }))),
            net(() => picture('text/html')),
            net(() => new Promise<Response>(() => { /* never */ }), 30),
        ];
        for (const n of cases) expect(await embedWebPictures(html, { deps: n.deps })).toBe(html);
        // One fails, the other comes.
        const half = net(url => (url === HOUSE_IMG ? Promise.reject(new TypeError('offline')) : picture('image/png')));
        expect(imgSrcs(await embedWebPictures(html, { deps: half.deps }))).toEqual([HOUSE_IMG, DATA]);
    });

    it('a data URL the drawing gives must be a picture\'s base64', async () => {
        const html = housePage();
        const n = net(() => picture());
        n.deps.encode = async () => 'data:text/html;base64,PHNjcmlwdD4=';
        expect(await embedWebPictures(html, { deps: n.deps })).toBe(html);
    });

    it('a Commons Special:FilePath through the wiki\'s API to its thumbnail on upload.wikimedia.org; another host the API names is not taken', async () => {
        const r = withPictures();
        r.look!.images = [{ url: COMMONS_PAGE, license: 'CC BY 4.0', credit: 'Archiv Brodek' }];
        const html = housePage(r);
        expect(webPictureSources(html)).toEqual([COMMONS_SRC, TOWN_IMG]);
        const api = (thumb: string) => (url: string): Promise<Response> => (url.includes('/w/api.php')
            ? Promise.resolve(new Response(JSON.stringify({ query: { pages: [{ imageinfo: [{ thumburl: thumb }] }] } }), { status: 200 }))
            : picture());
        const n = net(api(COMMONS_THUMB));
        expect(imgSrcs(await embedWebPictures(html, { deps: n.deps }))).toEqual([DATA, DATA]);
        const ask = new URL(n.asked[0].url);
        expect(ask.origin + ask.pathname).toBe('https://commons.wikimedia.org/w/api.php');
        expect(ask.searchParams.get('origin')).toBe('*');
        expect(ask.searchParams.get('titles')).toBe('File:Náves_od_kaple.jpg');
        expect(ask.searchParams.get('iiurlwidth')).toBe('800');
        expect(n.asked.map(a => a.url)).toContain(COMMONS_THUMB);
        const bad = net(api('https://evil.example.org/x.jpg'));
        expect(imgSrcs(await embedWebPictures(html, { deps: bad.deps }))).toEqual([COMMONS_SRC, DATA]);
        expect(bad.asked.map(a => a.url)).not.toContain('https://evil.example.org/x.jpg');
    });

    it('only the addresses pictureSrc gives: a page in such an <img> is not asked for', async () => {
        const html = '<img class="hp-img hp-img--web" src="https://example.org/obec/fotogalerie" alt="">';
        expect(webPictureSources(html)).toEqual([]);
        const n = net(() => picture());
        expect(await embedWebPictures(html, { deps: n.deps })).toBe(html);
        expect(n.asked).toEqual([]);
    });
});

describe('Embed in file: the book and the family pages', () => {
    it('the Houses chapter\'s pictures put in; one embedder downloads a picture once for all files of a save', async () => {
        const book = buildFamilyBook(houseTree(), {
            ...defaultBookOptions('en'), selection: { kind: 'tree' }, privacy: 'full',
            parts: { ...defaultBookOptions('en').parts, houses: true },
        }, { dateLabel: 'x', now: HOUSE_NOW, forSave: true, houseResearch: h => (h.id === HOUSE_ID ? withPictures() : null) });
        const data = houseTree();
        const rod = rods(buildLineages(data)).find(r => r.surname === 'Prouzal')!;
        const pages = buildPageSetHtml(buildPageSet(data, { kind: 'rods', rods: [rod.id] }, {
            lang: 'en', now: HOUSE_NOW, houseResearch: new Map([[HOUSE_ID, withPictures()]]),
        }));
        const n = net(() => picture());
        const embed = webPictureEmbedder(n.deps);
        const [b, p] = await Promise.all([embed(book), embed(pages)]);
        expect(imgSrcs(book)).toEqual([HOUSE_IMG, TOWN_IMG.replace('&', '&amp;')]);
        expect(imgSrcs(b)).toEqual([DATA, DATA]);
        expect(b).toContain('<img class="book-house-img" src="data:image/jpeg;base64,');
        expect(imgSrcs(p)).toEqual([DATA, DATA]);
        expect(n.asked.map(a => a.url)).toEqual([HOUSE_IMG, TOWN_IMG]);
    });
});

describe('the setting "Web photos in outputs" with Embed in file', () => {
    let store: Map<string, string>;
    const internals = SettingsManager as unknown as { load(): void; settings: AppSettings };
    const restart = (): void => {
        internals.settings = { theme: 'system', language: 'system', encryption: false, auditLog: false };
        internals.load();
    };
    const stored = (v: unknown): void => { store.set(SETTINGS_KEY, JSON.stringify({ outputWebPhotos: v })); restart(); };
    beforeEach(() => {
        store = new Map<string, string>();
        vi.stubGlobal('localStorage', {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => { store.set(k, v); },
            removeItem: (k: string) => { store.delete(k); },
        });
        restart();
    });
    afterEach(() => { restart(); vi.unstubAllGlobals(); });

    it('not saved: Embed in file; a stored true (chosen before): Load from web; false: Link only', () => {
        expect(SettingsManager.getOutputWebPhotos()).toBe('embed');
        expect(SettingsManager.isOutputWebPhotosEmbed()).toBe(true);
        stored(true);
        expect(SettingsManager.getOutputWebPhotos()).toBe('load');
        expect(SettingsManager.isOutputWebPhotos()).toBe(true);
        expect(SettingsManager.isOutputWebPhotosEmbed()).toBe(false);
        stored(false);
        expect(SettingsManager.getOutputWebPhotos()).toBe('link');
        expect(SettingsManager.isOutputWebPhotos()).toBe(false);
        expect(SettingsManager.isOutputWebPhotosEmbed()).toBe(false);
        stored('embed');
        expect(SettingsManager.getOutputWebPhotos()).toBe('embed');
    });

    it('each choice remembered after a restart', () => {
        for (const mode of ['link', 'load', 'embed'] as const) {
            SettingsManager.setOutputWebPhotosMode(mode);
            restart();
            expect(SettingsManager.getOutputWebPhotos()).toBe(mode);
        }
        SettingsManager.setOutputWebPhotosMode('load');
        expect(JSON.parse(store.get(SETTINGS_KEY) ?? '{}').outputWebPhotos).toBe(true);
    });

    it('an output\'s switch: off = Link only; on = Embed in file unless Settings say Load from web; a dialog\'s switch on its own', () => {
        SettingsManager.setOutputWebPhotos(false);
        expect(SettingsManager.getOutputWebPhotos()).toBe('link');
        SettingsManager.setOutputWebPhotos(true);
        expect(SettingsManager.getOutputWebPhotos()).toBe('embed');
        SettingsManager.setOutputWebPhotosMode('load');
        SettingsManager.setOutputWebPhotos(true);
        expect(SettingsManager.getOutputWebPhotos()).toBe('load');
        // The house page's dialog (its switch not the setting): on with Link only in Settings puts them in.
        SettingsManager.setOutputWebPhotosMode('link');
        expect(SettingsManager.isOutputWebPhotosEmbed(true)).toBe(true);
        expect(SettingsManager.isOutputWebPhotosEmbed(false)).toBe(false);
        SettingsManager.setOutputWebPhotosMode('load');
        expect(SettingsManager.isOutputWebPhotosEmbed(true)).toBe(false);
    });
});
