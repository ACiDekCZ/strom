/**
 * Spec 203, story 3 and K4.1: what "Recommended to look at" offers with lists of people, houses and files — its
 * counts by kind in four languages, the tour only for people, a slideshow for every list — and that the slideshow of
 * a gift's list shows no more than the gift has, whatever was chosen earlier in this browser. Every name is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataManager } from '../data.js';
import { defaultGiftPrivacy, giftProtectedData } from '../gift-tree.js';
import { collectHouses } from '../houses.js';
import { livingPersonIds } from '../privacy.js';
import { SLIDESHOW_DETAILS, stopContext, stopOf } from '../slideshow-stop.js';
import { setLanguage } from '../strings.js';
import type { SlideshowKind, SlideshowSource } from '../slideshow-items.js';
import type { Attachment, EmbeddedDataEnvelope, PersonId, PersonList, StromData } from '../types.js';
import { UI } from '../ui/index.js';
import { recommendBlock, recommended, recommendLeadText, recommendOverviewHtml, recommendStartHtml } from '../ui/person-list-alert-ui.js';
import { SLIDESHOW_PREFS_KEY } from '../ui/slideshow-prefs.js';
import type { SlideshowRun } from '../ui/slideshow.js';
import { person, village } from './helpers/house-village-fixture.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const file = (id: string, of: string[], name: string, more: object = {}): Attachment =>
    ({ id, name, mimeType: 'image/png', dataUrl: PNG, sizeBytes: 70, places: of.map(personId => ({ personId })), ...more } as unknown as Attachment);
const list = (id: string, more: object, gift = true): PersonList => ({
    id, name: id, dynamic: false, sort: 'manual', updated: '2026-06-01T10:00:00.000Z', personIds: [],
    alert: { on: true, symbol: { t: 'emoji', v: '⭐' }, where: { card: true, table: false }, gift }, ...more,
} as unknown as PersonList);

const PEOPLE = list('l-people', { name: 'Lidé z mlýna', personIds: ['dobromil', 'hostivit'] });
const HOUSES = list('l-houses', { kind: 'houses', name: 'Kde se žilo', houses: [{ house: 'belokamen|16', name: 'Bělokamen čp. 16' }, { house: 'mlynkovice|8', name: 'Mlýnkovice čp. 8' }] });
const FILES = list('l-files', { kind: 'media', name: 'Krásné fotky', media: [{ att: 'm-host' }] });

/** The village with a living brother nobody may be told of, in a house and on a photo with Hostivít; one location hidden. */
function tree(lists: PersonList[]): StromData {
    const d = village();
    d.persons['ctirad' as PersonId] = person('ctirad', 'Ctirad', 'Prouzal', 'male', {
        birthDate: '1999-04-05', birthPlace: 'Bělokamen', birthAddress: 'čp. 16', parentIds: ['hostivit', 'kunhuta'] as PersonId[],
    });
    (d.partnerships['u2' as never] as unknown as { childIds: string[] }).childIds.push('ctirad');
    for (const p of ['hostivit', 'kunhuta']) d.persons[p as PersonId].childIds.push('ctirad' as PersonId);
    d.media = {
        'm-host': file('m-host', ['hostivit', 'ctirad'], 'rodina.png', { title: 'Hostivít a Ctirad Prouzal', note: 'Vlevo Ctirad' }),
        'm-cti': file('m-cti', ['ctirad'], 'ctirad-skola.png'),
    } as never;
    d.houses = { 'belokamen|16': { location: { lat: 50.1234, lng: 14.5678, how: 'manual' }, hideLocation: true } } as never;
    d.personLists = lists;
    return d;
}

/** The page is a gift's file with these data. */
function openGift(d: StromData): void {
    Object.assign(DataManager as unknown as object, {
        data: d, viewMode: true, browseFromFile: true, currentTreeId: null, embeddedEnvelope: { gift: true, viewMode: true } as unknown as EmbeddedDataEnvelope,
    });
    (DataManager as unknown as { dataReplaced?: () => void }).dataReplaced?.();
}

let store: Map<string, string>;
beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 20, 14, 0, 0));
    store = new Map();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } });
    setLanguage('cs');
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    Object.assign(DataManager as unknown as object, { viewMode: false, browseFromFile: false, embeddedEnvelope: null });
});

const acts = (html: string, rec: string): string[] => [...html.matchAll(new RegExp(`data-rec="${rec}" data-list="([^"]+)"`, 'g'))].map(m => m[1]);

describe('Recommended with lists of every kind (spec 203)', () => {
    it('only people: the tour as before, one slideshow button beside it, no rows', () => {
        openGift(tree([PEOPLE]));
        const b = recommendBlock(UI)!;
        expect(b).toMatchObject({ rows: false, many: false, scope: 'l-people' });
        expect(recommendOverviewHtml(b, 'button')).toBe('');
        const start = recommendStartHtml(b, true);
        expect(start).toContain('Prohlédnout 2 osoby ▶');
        expect(acts(start, 'play')).toEqual(['l-people']);
        expect(recommendLeadText(b.rec)).toBe('2 osoby v 1 seznamu, v pořadí, jak je vybral dárce.');
    });

    it('only houses, only files: offered, a row with its window and its slideshow, no tour', () => {
        for (const [only, lead] of [[HOUSES, '2 domy v 1 seznamu'], [FILES, '1 materiál v 1 seznamu']] as const) {
            openGift(tree([only]));
            const b = recommendBlock(UI)!;
            expect(b.rec).toMatchObject({ n: 0, lists: [] });
            expect(recommendStartHtml(b, true)).toBe('');
            const rows = recommendOverviewHtml(b, 'text');
            expect(acts(rows, 'open')).toEqual([only.id]);
            expect(acts(rows, 'play')).toEqual([only.id]);
            expect(rows).not.toContain('data-rec="list"');
            expect(recommendLeadText(b.rec)).toBe(`${lead}, v pořadí, jak je vybral dárce.`);
            expect(UI.alertRecommendSheetRow()?.label).toBe(`Doporučujeme prohlédnout (${b.rec.total})`);
        }
    });

    it("all three: the giver's order, the tour says how many people it goes through, never houses as people", () => {
        openGift(tree([FILES, PEOPLE, HOUSES]));
        const b = recommendBlock(UI)!;
        expect(b.rec.all.map(l => [l.list.id, l.kind, l.count])).toEqual([['l-files', 'media', 1], ['l-people', 'people', 2], ['l-houses', 'houses', 2]]);
        expect(b.rec).toMatchObject({ n: 2, houses: 2, files: 1, total: 5 });
        expect(b.rec.lists.map(l => l.list.id)).toEqual(['l-people']);
        const rows = recommendOverviewHtml(b, 'button');
        expect(acts(rows, 'play')).toEqual(['l-files', 'l-people', 'l-houses']);
        expect(acts(rows, 'open')).toEqual(['l-files', 'l-houses']);
        expect(acts(rows, 'list')).toEqual(['l-people']);
        expect(recommendStartHtml(b, true)).toContain('Prohlédnout 2 osoby ▶');
        // More lists of people beside houses: still so many people, not "all".
        openGift(tree([PEOPLE, list('l-more', { personIds: ['lubor'] }), HOUSES]));
        expect(recommendStartHtml(recommendBlock(UI)!, true)).toContain('Prohlédnout 3 osoby ▶');
        openGift(tree([PEOPLE, list('l-more', { personIds: ['lubor'] })]));
        expect(recommendStartHtml(recommendBlock(UI)!, true)).toContain('Prohlédnout vše · 3 ▶');
    });

    it('a house in two lists counts once; a list not for recipients, an empty one and one of gone houses are not offered', () => {
        openGift(tree([
            HOUSES, list('l-two', { kind: 'houses', houses: [{ house: 'belokamen|16', name: 'x' }] }),
            list('l-home', { kind: 'houses', houses: [{ house: 'belokamen|16', name: 'x' }] }, false),
            list('l-none', { kind: 'media', media: [] }), list('l-gone', { kind: 'houses', houses: [{ house: 'nikde|1', name: 'Nikde čp. 1' }] }),
        ]));
        const rec = recommended(UI);
        expect(rec.all.map(l => l.list.id)).toEqual(['l-houses', 'l-two']);
        expect(rec.houses).toBe(2);
    });

    it('nothing outside view mode, nothing without a list', () => {
        openGift(tree([]));
        expect(recommendBlock(UI)).toBeNull();
        expect(UI.alertRecommendSheetRow()).toBeNull();
        openGift(tree([HOUSES]));
        Object.assign(DataManager as unknown as object, { viewMode: false, browseFromFile: false });
        expect(recommended(UI).all).toEqual([]);
    });

    it.each([
        ['en', '2 people, 2 houses, 1 material in 3 lists, in the giver\'s order.', 'Slideshow'],
        ['cs', '2 osoby, 2 domy, 1 materiál ve 3 seznamech, v pořadí, jak je vybral dárce.', 'Promítnout'],
        ['de', '2 Personen, 2 Häuser, 1 Material in 3 Listen, in der Reihenfolge des Schenkenden.', 'Diashow'],
        ['pl', '2 osoby, 2 domy, 1 materiał na 3 listach, w kolejności wybranej przez darczyńcę.', 'Pokaz slajdów'],
    ] as const)('the sentence and the buttons in %s', (lang, lead, play) => {
        setLanguage(lang);
        openGift(tree([PEOPLE, HOUSES, FILES]));
        const b = recommendBlock(UI)!;
        expect(recommendLeadText(b.rec)).toBe(lead);
        expect(recommendOverviewHtml(b, 'text')).toContain(`>${play}</button>`);
    });
});

describe("the slideshow of a gift's list (spec 203 K4.1)", () => {
    const giftOf = (d: StromData): StromData => giftProtectedData(d, { recipients: ['lubor' as PersonId], depth: 'all' as never, branches: {} },
        defaultGiftPrivacy(), { photos: true, currentYear: 2026, lang: 'cs' });
    const SECRET = ['Ctirad', '1999', 'ctirad-skola', '50.1234', '14.5678', 'l-secret'];
    const run = (source: SlideshowSource): SlideshowRun => {
        const show = vi.spyOn(UI, 'startSlideshow').mockResolvedValue(undefined as never);
        UI.startSlideshowOf(source);
        expect(show).toHaveBeenCalledTimes(1);
        const got = show.mock.calls[0][0]!;
        show.mockRestore();
        return got;
    };

    it.each([['persons', 'l-people'], ['houses', 'l-houses'], ['photos', 'l-files']] as [SlideshowKind, string][])(
        'of %s: earlier choices of this browser are not read; with every detail and the living in full it tells only what the gift has', (kind, listId) => {
            // Earlier, on the same origin: everything of the living, for a tree of the app and under an empty id.
            const everything = Object.fromEntries((['persons', 'houses', 'photos'] as const)
                .map(k => [k, { advance: 'click', pace: 'fast', living: 'full', intro: false, details: [...SLIDESHOW_DETAILS[k]] }]));
            store.set(SLIDESHOW_PREFS_KEY, JSON.stringify({ '': everything, 'tree-1': everything }));
            const d = giftOf(tree([PEOPLE, HOUSES, FILES]));
            openGift(d);
            const show = run({ kind, scope: 'list', listId } as SlideshowSource);
            expect(show.prefs).toMatchObject({ advance: 'auto', pace: 'medium', intro: true });
            expect(show.items.length).toBeGreaterThan(0);
            const livingIds = livingPersonIds(d);
            const ctx = stopContext(d, { lang: 'cs', details: SLIDESHOW_DETAILS[kind], living: 'full', livingIds, homeId: 'lubor' as PersonId });
            const houses = collectHouses(d);
            const told = show.items.map(i => {
                const house = kind === 'houses' ? houses.find(h => h.id === i.id) : undefined;
                const stop = stopOf(ctx, kind, i, house ? UI.housePageResearch(house, false) : null);
                expect(stop).not.toBeNull();
                return JSON.stringify(stop);
            }).join('\n');
            for (const s of SECRET) expect(told, s).not.toContain(s);
            if (kind === 'persons') expect(told).toContain('Hostivít');
        });

    it('the same from the whole tree would tell them (the test has something to find)', () => {
        const d = tree([PEOPLE, HOUSES, FILES]);
        const ctx = stopContext(d, { lang: 'cs', details: SLIDESHOW_DETAILS.photos, living: 'full', livingIds: livingPersonIds(d) });
        expect(JSON.stringify(stopOf(ctx, 'photos', { id: 'm-host' }))).toContain('Ctirad');
    });

    it('a list with nothing to show opens the dialog that says why', () => {
        openGift(tree([list('l-docs', { kind: 'media', media: [{ att: 'm-doc' }] })]));
        (DataManager.getData() as { media: Record<string, Attachment> }).media['m-doc'] = file('m-doc', ['hostivit'], 'opis.pdf', { mimeType: 'application/pdf', dataUrl: 'data:application/pdf;base64,AA==' });
        const dialog = vi.spyOn(UI, 'showSlideshowDialog').mockImplementation(() => undefined);
        const show = vi.spyOn(UI, 'startSlideshow').mockResolvedValue(undefined as never);
        UI.startSlideshowOf({ kind: 'photos', scope: 'list', listId: 'l-docs' });
        expect(show).not.toHaveBeenCalled();
        expect(dialog).toHaveBeenCalledWith(expect.objectContaining({ source: { kind: 'photos', scope: 'list', listId: 'l-docs' } }));
    });
});
