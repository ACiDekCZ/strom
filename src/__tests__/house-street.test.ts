/**
 * The portrait from the street (spec 145 T28 §1, §2, §6, §7): the view from above kept beside a street snapshot
 * (`topView`), its loading and zero send, the picks and removal (O3), the caption's order and date, the street
 * view's links (Mapy.com only in Czechia and Slovakia), the steps by system, the automatic portrait that leaves a
 * street snapshot alone and the output for others without the private snapshot. Invented data only.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataManager, migrateData } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { AuditLogManager } from '../audit-log.js';
import { UndoManager } from '../undo.js';
import { setLanguage } from '../strings.js';
import { treeHasPrivatePictures, collectHouses, sanitizeHousePortraitSource, sanitizeHouseUserData, type TreeHouse } from '../houses.js';
import {
    buildHousePage, buildHousePageDocument, formatTaken, housePanoramaLinks, housePortraitCredit, houseStreetLinksHtml, houseStreetStepsHtml,
    houseWalkHouses, parseSnapshotDate,
} from '../house-page.js';
import { houseInCzSk } from '../house-map.js';
import { housePortraitAfterPick, housePortraitAfterRemove, houseStreetPick } from '../ui/house-portrait-ui.js';
import { pastedImage, pasteKeyText } from '../ui/portrait-editor.js';
import { screenshotOs } from '../ui/misc.js';
import { autoPortraitNeed } from '../house-portrait-auto.js';
import { applyPrivatePictures } from '../privacy.js';
import { HOUSE_ID, HOUSE_NOW, OLD_HOUSE_ID, houseTree } from './helpers/house-book-fixture.js';
import type { HousePortraitSource, HouseUserData, StromData, TreeId } from '../types.js';
import type { HouseResearch } from '../house-bridge.js';

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SHA = 'a'.repeat(64);
const KEY = 'bělokamen|16';
const REGION = { x: 0, y: 0, w: 1, h: 1 };
const PANO = 'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=49.50000,15.20000';
/** A cut of the map: a picture the research keeps (its kind "map"). */
const MAP: HousePortraitSource = { by: 'user', from: { kind: 'research', file: 'I0008', sha: SHA }, region: REGION, view: 'map', credit: 'ČÚZK', license: 'CC BY 4.0' };
const STREET: HousePortraitSource = {
    by: 'user', from: { kind: 'own' }, region: REGION, private: true, view: 'street', source: PANO, credit: 'Google Street View', taken: '2023-06',
};
const RESEARCH: HousePortraitSource = { by: 'auto', from: { kind: 'research', file: 'I0007', sha: SHA }, region: REGION, credit: 'Foto Novák' };

beforeAll(() => setLanguage('en'));

const houseOf = (data: StromData, id: string): TreeHouse => collectHouses(data).find(h => h.id === id)!;
const opts = { lang: 'en' as const, now: HOUSE_NOW };
const withUser = (user: HouseUserData): StromData => {
    const data = houseTree();
    data.houses = { ...(data.houses ?? {}), [HOUSE_ID]: { ...(data.houses?.[HOUSE_ID] ?? {}), ...user } };
    return data;
};
const hero = (html: string): string => {
    const at = html.indexOf('id="hp-sec-facts"');
    return at < 0 ? '' : html.slice(html.lastIndexOf('<header', at), html.indexOf('</header>', at));
};
const app = (extra: Record<string, unknown> = {}) => ({ stateHtml: '', materialActionsHtml: '', canEdit: true, ...extra });

describe('the data (spec 145 T28 §1)', () => {
    it('keeps the view from above with its source only beside a cut of the map; a street view and the date it shows', () => {
        const v = sanitizeHouseUserData(KEY, { portrait: PNG, portraitSource: STREET, topView: JPEG, topViewSource: MAP });
        expect(v).toEqual({ portrait: PNG, portraitSource: STREET, topView: JPEG, topViewSource: MAP });
        // Without its source, with a source that is not the map's, or not a picture: gone together.
        expect(sanitizeHouseUserData(KEY, { portrait: PNG, topView: JPEG })).toEqual({ portrait: PNG });
        expect(sanitizeHouseUserData(KEY, { portrait: PNG, topView: JPEG, topViewSource: STREET })).toEqual({ portrait: PNG });
        expect(sanitizeHouseUserData(KEY, { portrait: PNG, topView: 'https://example.org/a.jpg', topViewSource: MAP })).toEqual({ portrait: PNG });
        expect(sanitizeHouseUserData(KEY, { portrait: PNG, topViewSource: MAP })).toEqual({ portrait: PNG });
    });

    it('a source keeps the view map or street and a date "YYYY" or "YYYY-MM"; anything else is left out', () => {
        const base = { by: 'user', from: { kind: 'own' }, region: REGION };
        expect(sanitizeHousePortraitSource({ ...base, view: 'street', taken: '2023' })).toEqual({ ...base, view: 'street', taken: '2023' });
        expect(sanitizeHousePortraitSource({ ...base, view: 'map', taken: '2023-12' })).toEqual({ ...base, view: 'map', taken: '2023-12' });
        for (const taken of ['2023-13', '2023-00', '23', '2023-6', '6/2023', 2023, '2023-06-01']) {
            expect(sanitizeHousePortraitSource({ ...base, taken })).toEqual(base);
        }
        expect(sanitizeHousePortraitSource({ ...base, view: 'aerial' })).toEqual(base);
    });

    it('zero send (K1.7): a load of an unchanged tree gives it back the same, so a save writes nothing new', () => {
        const houses = { [KEY]: { portrait: PNG, portraitSource: STREET, topView: JPEG, topViewSource: MAP }, 'bělokamen|9': { portrait: JPEG, portraitSource: MAP } };
        const once = migrateData({ ...houseTree(), houses: structuredClone(houses) } as StromData);
        expect(once.houses).toEqual(houses);
        expect(migrateData(structuredClone(once)).houses).toEqual(once.houses);
        // A tree without any of it gets none of it.
        const plain = migrateData(houseTree());
        expect(JSON.stringify(plain.houses)).not.toMatch(/topView|privateLeft|"view"|"taken"/);
    });

    describe('stored without a change', () => {
        const TREE = 'tree-house-street' as TreeId;
        beforeEach(() => {
            vi.restoreAllMocks();
            vi.spyOn(TreeManager, 'saveTreeData').mockImplementation(() => {});
            vi.spyOn(AuditLogManager, 'log').mockImplementation(() => {});
            const dm = DataManager as unknown as { data: StromData; currentTreeId: TreeId | null; viewMode: boolean; pendingBefore: StromData | null };
            dm.data = migrateData({ ...houseTree(), houses: { [KEY]: { portrait: PNG, portraitSource: STREET, topView: JPEG, topViewSource: MAP } } } as StromData);
            dm.currentTreeId = TREE;
            dm.viewMode = false;
            dm.pendingBefore = null;
            UndoManager.setActiveTree(null);
            UndoManager.setActiveTree(TREE);
        });

        it('the same entry again is no change: nothing saved', () => {
            const now = structuredClone(DataManager.getData().houses![KEY]!);
            expect(DataManager.setHouseUserDataQuiet(KEY, now, 'x')).toBe(false);
            expect(TreeManager.saveTreeData).not.toHaveBeenCalled();
        });
    });
});

describe('picks and removal (§1, O3)', () => {
    const own = { from: { kind: 'own' as const } };

    it('a street snapshot over a view from above keeps it as the second picture; over another photo none', () => {
        const next = housePortraitAfterPick({ name: 'U Fíšků', portrait: JPEG, portraitSource: MAP, portraitOff: true }, {
            portrait: PNG, crop: { region: REGION }, pick: { ...own, private: true, view: 'street', source: PANO, credit: 'Google Street View', taken: '2023-06' },
        });
        expect(next).toEqual({
            name: 'U Fíšků', portrait: PNG, topView: JPEG, topViewSource: MAP,
            portraitSource: { by: 'user', from: { kind: 'own' }, region: REGION, private: true, view: 'street', source: PANO, credit: 'Google Street View', taken: '2023-06' },
        });
        const overPhoto = housePortraitAfterPick({ portrait: JPEG, portraitSource: RESEARCH }, { portrait: PNG, crop: { region: REGION }, pick: { ...own, view: 'street' } });
        expect(overPhoto).not.toHaveProperty('topView');
    });

    it('a second street snapshot keeps the view from above; a photo keeps it too; the view from above as the portrait forgets it', () => {
        const two: HouseUserData = { portrait: PNG, portraitSource: STREET, topView: JPEG, topViewSource: MAP, privateLeft: {} };
        const again = housePortraitAfterPick(two, { portrait: JPEG, crop: { region: REGION }, pick: { ...own, view: 'street' } });
        expect(again).toMatchObject({ topView: JPEG, topViewSource: MAP });
        expect(again).not.toHaveProperty('privateLeft');
        expect(housePortraitAfterPick(two, { portrait: JPEG, crop: { region: REGION }, pick: { from: RESEARCH.from } })).toMatchObject({ topView: JPEG });
        const map = housePortraitAfterPick(two, { portrait: JPEG, crop: { region: REGION }, pick: { ...own, view: 'map', credit: 'ČÚZK' } });
        expect(map).not.toHaveProperty('topView');
        expect(map).not.toHaveProperty('topViewSource');
        expect(map.portraitSource?.view).toBe('map');
    });

    it('O3: removing the street snapshot gives the view from above back as the portrait; without it the portrait goes', () => {
        const two: HouseUserData = { name: 'U Fíšků', portrait: PNG, portraitSource: STREET, photo: PNG, topView: JPEG, topViewSource: MAP };
        expect(housePortraitAfterRemove(two, true)).toEqual({ name: 'U Fíšků', portrait: JPEG, portraitSource: MAP });
        expect(housePortraitAfterRemove({ name: 'U Fíšků', portrait: PNG, portraitSource: STREET }, false)).toEqual({ name: 'U Fíšků' });
        expect(housePortraitAfterRemove({ portrait: PNG, portraitSource: STREET }, true)).toEqual({ portraitOff: true });
    });

    it('the automatic portrait leaves a street snapshot alone, also one of the research\'s houses', () => {
        const picture = { file: 'I0007', sha: 'b'.repeat(64), at: '2027-03-02T10:00:00Z' };
        expect(autoPortraitNeed({ portrait: PNG, portraitSource: { ...STREET, by: 'auto' } }, { picture })).toBe(false);
        expect(autoPortraitNeed({ portrait: PNG, portraitSource: STREET }, { picture })).toBe(false);
        expect(autoPortraitNeed({ portrait: JPEG, portraitSource: { ...RESEARCH } }, { picture })).toBe(true);
    });
});

describe('the caption (§1)', () => {
    it('the view first, then the source, the date it shows, the licence or private use', () => {
        expect(housePortraitCredit(STREET, 'en')).toBe('Street view · Google Street View · 6/2023 · licence unknown · private use');
        expect(housePortraitCredit(STREET, 'cs')).toMatch(/^Pohled z ulice · Google Street View · 6\/2023 · /);
        expect(housePortraitCredit(MAP, 'en')).toBe('View from above · ČÚZK · CC BY 4.0');
        expect(housePortraitCredit({ by: 'user', from: { kind: 'own' }, region: REGION, view: 'street', taken: '2021' }, 'en')).toBe('Street view · 2021');
        expect(housePortraitCredit({ by: 'user', from: { kind: 'own' }, region: REGION }, 'en')).toBe('');
    });

    it('formatTaken: "2023", "6/2023"; anything else nothing', () => {
        expect(formatTaken('2023')).toBe('2023');
        expect(formatTaken('2023-06')).toBe('6/2023');
        expect(formatTaken('2023-11')).toBe('11/2023');
        expect(formatTaken('June 2023')).toBe('');
    });
});

describe('the street view (§2, §6)', () => {
    it('houseInCzSk: Prague, Bratislava, Brno and Košice yes; Vienna, Dresden, Kraków no', () => {
        for (const [lat, lng] of [[50.0875, 14.4214], [48.1486, 17.1077], [49.1951, 16.6068], [48.7164, 21.2611], [50.9583, 14.5703]]) {
            expect(houseInCzSk({ lat: lat!, lng: lng! })).toBe(true);
        }
        for (const [lat, lng] of [[48.2082, 16.3738], [51.0504, 13.7373], [50.0647, 19.945], [47.4979, 19.0402], [48.5667, 13.4319]]) {
            expect(houseInCzSk({ lat: lat!, lng: lng! })).toBe(false);
        }
    });

    it('the links: Mapy.com then Google at a point in Czechia, Google alone elsewhere, none without a point', () => {
        const data = houseTree();
        const cz = housePanoramaLinks(data, houseOf(data, HOUSE_ID), null, 'en');
        expect(cz.map(l => [l.id, l.label])).toEqual([['mapy', 'Mapy.com'], ['streetview', 'Google']]);
        expect(cz[1]!.url).toBe(PANO);
        const vienna = withUser({ location: { lat: 48.2082, lng: 16.3738, how: 'manual' } });
        expect(housePanoramaLinks(vienna, houseOf(vienna, HOUSE_ID), null, 'en').map(l => l.id)).toEqual(['streetview']);
        const html = houseStreetLinksHtml(cz, 'en');
        expect(html).toMatch(/^<p class="hps-links"><span class="hps-l">Street view:<\/span><a href="https:\/\/mapy\.com\/[^"]+" target="_blank" rel="noopener noreferrer" data-pano="mapy" title="[^"]+">Mapy\.com ↗<\/a>/);
        expect(html).toContain('<span class="hps-sep" aria-hidden="true">·</span>');
        expect(html).toContain(`data-pano="streetview">Google ↗</a></p>`);
        expect(houseStreetLinksHtml([], 'en')).toBe('');
    });

    it('the steps for one system with its keys; folded under "How it works", open when a person opened it', () => {
        const mac = houseStreetStepsHtml('mac', 'open', 'en');
        expect(mac.match(/<li>/g)).toHaveLength(4);
        expect(mac).toContain('<span class="kbd">⌘⇧⌃4</span>');
        expect(mac).toContain('<span class="kbd">⌘V</span>');
        expect(houseStreetStepsHtml('win', 'open', 'en')).toContain('<span class="kbd">Win+Shift+S</span>');
        expect(houseStreetStepsHtml('touch', 'open', 'en')).not.toContain('kbd');
        expect(houseStreetStepsHtml('other', 'closed', 'en')).toMatch(/^<details class="hps-how"><summary>How it works<\/summary><ol class="hps-steps">/);
        expect(houseStreetStepsHtml('other', 'closed', 'en', true)).toMatch(/^<details class="hps-how" open>/);
        for (const lang of ['cs', 'de', 'pl'] as const) {
            for (const os of ['mac', 'win', 'other', 'touch'] as const) expect(houseStreetStepsHtml(os, 'open', lang).match(/<li>/g)).toHaveLength(4);
        }
    });

    it('screenshotOs: a touch screen first, then the platform', () => {
        expect(screenshotOs({ coarse: true, platform: 'MacIntel' })).toBe('touch');
        expect(screenshotOs({ coarse: false, platform: 'macOS' })).toBe('mac');
        expect(screenshotOs({ coarse: false, platform: 'Win32' })).toBe('win');
        expect(screenshotOs({ coarse: false, platform: 'Linux x86_64' })).toBe('other');
    });

    it('on the page: the row under the facts in a tree that can change, the sentence without a point, the links alone read-only, nothing in the file', () => {
        const data = houseTree();
        const street = { how: 'open', os: 'mac' };
        const page = hero(buildHousePage(data, houseOf(data, HOUSE_ID), null, 'app', { ...opts, app: app({ street }) }));
        expect(page).toContain('<div class="hps" data-hps="open"><p class="hps-links">');
        expect(page).toContain('<button type="button" class="hp-mini" data-hp-act="street-paste">Paste snapshot…</button>');
        expect(hero(buildHousePage(data, houseOf(data, HOUSE_ID), null, 'app', { ...opts, app: app({ canEdit: false }) }))).not.toContain('hps');
        // A tree that cannot be changed: the links alone; one followed live says when a snapshot can be pasted (T38).
        const links = (linksOnly: string) => hero(buildHousePage(data, houseOf(data, HOUSE_ID), null, 'app', { ...opts, app: app({ street: { ...street, linksOnly }, canEdit: false }) }));
        for (const how of ['readOnly', 'followed']) {
            expect(links(how)).toContain('<div class="hps" data-hps="links"><p class="hps-links">');
            expect(links(how)).not.toMatch(/street-paste|hps-steps/);
        }
        expect(links('readOnly')).not.toContain('stop-following');
        expect(links('followed')).toContain('data-hp-act="stop-following">End following</button>');
        expect(hero(buildHousePageDocument(data, houseOf(data, HOUSE_ID), null, opts))).not.toContain('hps');
        // No point: the muted sentence to the Map section (N5), only when the page has one (the town's point).
        const none = houseTree();
        delete none.houses![HOUSE_ID]!.location;
        const nonePage = (d: StromData) => hero(buildHousePage(d, houseOf(d, HOUSE_ID), null, 'app', { ...opts, app: app() }));
        expect(nonePage(none)).not.toContain('hps');
        const town = houseOf(none, HOUSE_ID).townKey;
        none.places = { ...(none.places ?? {}), [town]: { ...(none.places?.[town] ?? {}), lat: 49.5, lon: 15.2 } } as StromData['places'];
        expect(nonePage(none)).toContain('<p class="hps-none">Street view opens once the house’s location is set in the <a href="#hp-sec-map" class="hps-none-a">Map section</a>.</p>');
    });
});

describe('the view from above beside a street snapshot and outputs for others (§1, §7)', () => {
    const two = (): StromData => withUser({ portrait: PNG, portraitSource: STREET, topView: JPEG, topViewSource: MAP });

    it('the app: a small button that opens it large, "View from above" and its source', () => {
        const data = two();
        const h = hero(buildHousePage(data, houseOf(data, HOUSE_ID), null, 'app', { ...opts, app: app() }));
        expect(h).toMatch(/<button type="button" class="hps-top" data-hp-act="top-zoom" aria-label="Enlarge the view from above"><img class="hps-top-img" [^>]*alt="">/);
        expect(h).toContain('<span class="hps-top-h">View from above</span><span class="hps-top-by">ČÚZK · CC BY 4.0</span>');
    });

    it('the own file: both pictures; an output for others: the view from above as the portrait and the snapshot\'s link', () => {
        const data = two();
        const own = hero(buildHousePageDocument(data, houseOf(data, HOUSE_ID), null, opts));
        expect(own).toContain(PNG);
        expect(own).toContain('<figure class="hps-top">');
        const out = hero(buildHousePageDocument(data, houseOf(data, HOUSE_ID), null, { ...opts, privatePictures: false }));
        expect(out).not.toContain(PNG);
        expect(out).toContain(JPEG);
        expect(out).toContain('View from above · ČÚZK · CC BY 4.0');
        expect(out).not.toContain('hps-top');
        expect(out).toContain('Picture for private use only · <a href="https://www.google.com/maps/');
    });

    it('applyPrivatePictures: the view from above takes the portrait\'s place, the snapshot\'s link stays apart; without it the portrait goes', () => {
        const out = applyPrivatePictures(two(), false).houses![HOUSE_ID]!;
        expect(out.portrait).toBe(JPEG);
        expect(out.portraitSource).toEqual(MAP);
        expect(out.privateLeft).toEqual({ source: PANO });
        expect(out).not.toHaveProperty('topView');
        expect(out).not.toHaveProperty('topViewSource');
        const sent = applyPrivatePictures(two(), false);
        const page = hero(buildHousePage(sent, houseOf(sent, HOUSE_ID), null, 'app', { ...opts, app: app() }));
        expect(page).toContain('Picture for private use only · <a href="https://www.google.com/maps/');
        // The sanitized copy keeps the link (a share or gift read into another app).
        expect(sanitizeHouseUserData(KEY, out)).toMatchObject({ privateLeft: { source: PANO } });
        const alone = applyPrivatePictures(withUser({ portrait: PNG, portraitSource: STREET }), false).houses![HOUSE_ID]!;
        expect(alone).not.toHaveProperty('portrait');
        expect(alone).not.toHaveProperty('privateLeft');
        expect(applyPrivatePictures(two(), true).houses![HOUSE_ID]!.topView).toBe(JPEG);
    });

    it('a view from above for private use goes nowhere either: not as the portrait, not beside one that may go (0101)', () => {
        const hidden = { ...MAP, private: true as const };
        const both = withUser({ portrait: PNG, portraitSource: STREET, topView: JPEG, topViewSource: hidden });
        const beside = withUser({ portrait: PNG, portraitSource: MAP, topView: JPEG, topViewSource: hidden });
        const sent = applyPrivatePictures(structuredClone(both), false).houses![HOUSE_ID]!;
        expect(JSON.stringify(sent)).not.toContain('data:image');
        expect(sent.portraitSource).toEqual(STREET);
        const kept = applyPrivatePictures(structuredClone(beside), false).houses![HOUSE_ID]!;
        expect(kept).toEqual(expect.objectContaining({ portrait: PNG, portraitSource: MAP }));
        expect(JSON.stringify(kept)).not.toContain(JPEG);
        expect(treeHasPrivatePictures(beside)).toBe(true);
        for (const data of [both, beside]) {
            expect(hero(buildHousePageDocument(data, houseOf(data, HOUSE_ID), null, { ...opts, privatePictures: false }))).not.toContain(JPEG);
            expect(hero(buildHousePageDocument(data, houseOf(data, HOUSE_ID), null, opts))).toContain(JPEG);
        }
    });
});

describe('"Use as portrait?" (§3)', () => {
    it('parseSnapshotDate: "2023", "6/2023", "06/2023", "2023-06" stored as "2023" / "2023-06"; empty none; another form null', () => {
        expect(parseSnapshotDate('2023')).toBe('2023');
        expect(parseSnapshotDate(' 6/2023 ')).toBe('2023-06');
        expect(parseSnapshotDate('06/2023')).toBe('2023-06');
        expect(parseSnapshotDate('2023-06')).toBe('2023-06');
        expect(parseSnapshotDate('2023-6')).toBe('2023-06');
        expect(parseSnapshotDate('')).toBe('');
        expect(parseSnapshotDate('   ')).toBe('');
        for (const bad of ['13/2023', '0/2023', '23', 'June 2023', '2023-13', '1. 6. 2023', '20234']) expect(parseSnapshotDate(bad)).toBeNull();
        // Back as the field shows it again.
        expect(formatTaken(parseSnapshotDate('06/2023')!)).toBe('6/2023');
    });

    it('houseStreetPick: the own private street snapshot, its credit and link by the source chosen, the date', () => {
        const data = houseTree();
        const links = housePanoramaLinks(data, houseOf(data, HOUSE_ID), null, 'en');
        expect(houseStreetPick({ pick: 'google', other: '', taken: '2023-06' }, links)).toEqual({
            from: { kind: 'own' }, private: true, view: 'street', credit: 'Google Street View', source: PANO, taken: '2023-06',
        });
        const mapy = houseStreetPick({ pick: 'mapy', other: 'ignored', taken: '' }, links);
        expect(mapy.credit).toBe('Mapy.com');
        expect(mapy.source).toBe(links.find(l => l.id === 'mapy')!.url);
        expect(mapy).not.toHaveProperty('taken');
        expect(houseStreetPick({ pick: 'other', other: '  Seznam Panorama 2009 ', taken: '2009' }, links)).toEqual({
            from: { kind: 'own' }, private: true, view: 'street', credit: 'Seznam Panorama 2009', taken: '2009',
        });
        expect(houseStreetPick({ pick: 'other', other: '', taken: '' }, links)).toEqual({ from: { kind: 'own' }, private: true, view: 'street' });
    });

    it('pastedImage: the first picture of the files, else of the file items; none without a picture', () => {
        const png = { type: 'image/png', name: 'a.png' } as unknown as File;
        const ev = (files: unknown[], items: unknown[]): ClipboardEvent => ({ clipboardData: { files, items } }) as unknown as ClipboardEvent;
        expect(pastedImage(ev([{ type: 'text/plain' }, png], []))).toBe(png);
        expect(pastedImage(ev([], [{ kind: 'string', type: 'text/plain' }, { kind: 'file', type: 'image/png', getAsFile: () => png }]))).toBe(png);
        expect(pastedImage(ev([], [{ kind: 'string', type: 'text/plain', getAsFile: () => null }]))).toBeNull();
        expect(pastedImage({ clipboardData: null } as unknown as ClipboardEvent)).toBeNull();
        expect(pasteKeyText('mac')).toBe('⌘V');
        expect(pasteKeyText('win')).toBe('Ctrl+V');
    });
});

describe('"Go through the town\'s houses" (§4)', () => {
    const atVienna = { location: { lat: 48.2082, lng: 16.3738, how: 'manual' as const } };

    it('a house with a point, without a portrait or with the view from above alone; never one with a street snapshot or a photo', () => {
        const data = houseTree();
        const ids = (d: StromData): string[] => houseWalkHouses(collectHouses(d), d, () => null).map(h => h.id);
        expect(ids(data)).toEqual(expect.arrayContaining([HOUSE_ID, OLD_HOUSE_ID]));
        // A house without a point: not in the walk.
        const noPoint = houseTree();
        if (noPoint.houses?.[OLD_HOUSE_ID]) delete noPoint.houses[OLD_HOUSE_ID].location;
        expect(ids(noPoint)).not.toContain(OLD_HOUSE_ID);
        expect(ids(withUser({ portrait: JPEG, portraitSource: MAP }))).toContain(HOUSE_ID);
        expect(ids(withUser({ portrait: JPEG, portraitSource: STREET }))).not.toContain(HOUSE_ID);
        expect(ids(withUser({ portrait: JPEG, portraitSource: RESEARCH }))).not.toContain(HOUSE_ID);
        expect(ids(withUser({ portrait: JPEG }))).not.toContain(HOUSE_ID);
    });

    it('the research\'s point counts as the page shows it; the list\'s order, the houses below the threshold after', () => {
        const data = houseTree();
        const research = { location: { lat: 49.4, lon: 15.1 } } as unknown as HouseResearch;
        const houses = collectHouses(data);
        if (data.houses?.[OLD_HOUSE_ID]) delete data.houses[OLD_HOUSE_ID].location;
        const walk = houseWalkHouses(houses, data, h => (h.id === OLD_HOUSE_ID ? research : null));
        expect(houseWalkHouses(houses, data, () => null).map(h => h.id)).not.toContain(OLD_HOUSE_ID);
        expect(walk.map(h => h.id)).toEqual(expect.arrayContaining([HOUSE_ID, OLD_HOUSE_ID]));
        const firstBelow = walk.findIndex(h => !h.overThreshold);
        if (firstBelow >= 0) expect(walk.slice(firstBelow).every(h => !h.overThreshold)).toBe(true);
        // A house's own point stays first (the research's elsewhere changes nothing).
        const vienna = withUser(atVienna);
        expect(houseWalkHouses(collectHouses(vienna), vienna, () => research).map(h => h.id)).toContain(HOUSE_ID);
    });
});
