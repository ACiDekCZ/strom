/**
 * Spec 203: the lists of houses and files for recipients in a gift — the plan the guide shows and the data the package
 * carries: fixed, only of the houses and files that are in it, nothing of the protected living in the cut or outside
 * it, no hidden location, no research's numbers; the finished files searched for all of it. Every name is invented.
 */
import { inAppHtml, recommendSectionHtml } from '../gift-cover.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportToGedcom } from '../ged-exporter.js';
import { defaultGiftAlertLists, giftAlertSummary, hasAlertLists, planGiftItemLists } from '../gift-alerts.js';
import { buildGiftBatch, buildGiftPackage, type GiftPackageEnv } from '../gift-package.js';
import {
    defaultGiftFan, defaultGiftParts, defaultGiftPrivacy, giftAlertPlans, giftProtectedData, type GiftCut, type GiftSettings,
} from '../gift-tree.js';
import { liveItemList, itemListForOut, setHouseFactsSource } from '../item-list-rules.js';
import { setMediaFilesSource } from '../item-list-rules-media.js';
import { shownHouses } from '../item-lists.js';
import { lineageIndexOf } from '../person-lists.js';
import { protectForOutput } from '../output-privacy.js';
import type { ItemList } from '../list-kinds.js';
import type { Attachment, PersonId, PersonList, StromData } from '../types.js';
import { person, village } from './helpers/house-village-fixture.js';
import { blobBytes, readZipEntries } from './helpers/zip-read.js';

const YEAR = 2026;
const NOW = new Date(2026, 11, 20, 14, 0, 0);
const AT = '2026-06-01T10:00:00.000Z';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const SHA = (c: string): string => c.repeat(64);

const file = (id: string, of: string, name: string, sha: string, more: Partial<Attachment> = {}): Attachment =>
    ({ id, name, mimeType: 'image/png', dataUrl: PNG, sizeBytes: 70, original: { name, sha256: sha, mimeType: 'image/png', bytes: 10 }, places: [{ personId: of }], ...more } as unknown as Attachment);
const alert = (gift: boolean, note?: string): NonNullable<PersonList['alert']> =>
    ({ on: true, symbol: { t: 'emoji', v: '⭐' }, where: { card: true, table: false }, gift, ...(note ? { note } : {}) });
const list = (id: string, more: object): PersonList =>
    ({ id, name: id, dynamic: false, sort: 'manual', updated: AT, personIds: [], ...more } as unknown as PersonList);

/**
 * The village, its recipient Lubor's living brother Ctirad (protected) and a living stranger, Quillon Marrow, alone in
 * a house of Zadov nobody else is of; a photo of Hostivít, one of Quillon only, one of Ctirad only, one without a picture.
 */
function tree(): StromData {
    const d = village();
    d.persons['ctirad' as PersonId] = person('ctirad', 'Ctirad', 'Prouzal', 'male', {
        birthDate: '1999', birthPlace: 'Ctiradov', birthAddress: 'čp. 3', parentIds: ['hostivit', 'kunhuta'] as PersonId[], refn: 'P0044',
    });
    (d.partnerships['u2' as never] as unknown as { childIds: string[] }).childIds.push('ctirad');
    for (const p of ['hostivit', 'kunhuta']) d.persons[p as PersonId].childIds.push('ctirad' as PersonId);
    d.persons['quillon' as PersonId] = person('quillon', 'Quillon', 'Marrow', 'male', {
        birthDate: '1990', birthPlace: 'Zadov', birthAddress: 'čp. 77', refn: 'P0099',
    });
    d.media = {
        'm-host': file('m-host', 'hostivit', 'hostivit.png', SHA('a')),
        'm-qui': file('m-qui', 'quillon', 'quillon-pas.png', SHA('b')),
        'm-cti': file('m-cti', 'ctirad', 'ctirad-skola.png', SHA('c')),
        'm-none': file('m-none', 'hostivit', 'velky-sken.png', SHA('d'), { dataUrl: '' }),
    } as never;
    d.houses = { 'belokamen|16': { merged: ['belokamen|9'], location: { lat: 50.1234, lng: 14.2, how: 'manual' }, hideLocation: true } } as never;
    d.personLists = [
        list('l-work', { kind: 'houses', name: 'Pracovní domy', houses: [{ house: 'mlynkovice|8', name: 'Mlýnkovice čp. 8' }], alert: alert(false) }),
        list('l-people', { name: 'Lidé z mlýna', personIds: ['dobromil', 'hostivit'], alert: alert(true) }),
        list('l-houses', {
            kind: 'houses', name: 'Kde se žilo', description: 'Vypráví Quillon Marrow', alert: alert(true, 'Po pradědovi'),
            houses: [
                { house: 'mlynkovice|8', name: 'Mlýnkovice – dům Quillona', id: 'A0008', note: 'Klíče má Quillon Marrow' },
                { house: 'zadov|77', name: 'Zadov čp. 77', id: 'A0077', note: 'Tajná poznámka' },
                { house: 'ctiradov|3', name: 'Ctiradov čp. 3' },
                { house: 'belokamen|16', name: 'Bělokamen čp. 16', note: 'Rodný dům' },
            ],
        }),
        list('l-files', {
            kind: 'media', name: 'Krásné fotky', alert: alert(true, 'Půjčil P0099'),
            media: [
                { sha: SHA('b'), att: 'm-qui', file: 'I0002', name: 'quillon-pas.png' },
                { sha: SHA('a'), att: 'm-host', file: 'I0001', name: 'hostivit.png', note: 'U stodoly' },
                { sha: SHA('c'), att: 'm-cti', file: 'I0003', name: 'ctirad-skola.png' },
                { sha: SHA('d'), att: 'm-none', file: 'I0004', name: 'velky-sken.png' },
            ],
        }),
        list('l-quiet', { kind: 'media', name: 'Bez upozornění', media: [{ att: 'm-host' }] }),
        list('l-empty', { kind: 'houses', name: 'Samota', houses: [{ house: 'zadov|77', name: 'Zadov čp. 77' }], alert: alert(true) }),
    ];
    return d;
}

const cut = (): GiftCut => ({ recipients: ['lubor' as PersonId], depth: 'all' as GiftCut['depth'], branches: {} });
const plansOf = (d: StromData, photos = true) => giftAlertPlans(d, cut(), defaultGiftPrivacy(), YEAR, { photos });
const gift = (d: StromData, alertLists?: string[], photos = true): StromData =>
    giftProtectedData(d, cut(), defaultGiftPrivacy(), { photos, currentYear: YEAR, lang: 'cs', ...(alertLists ? { alertLists } : {}) });
/** What nothing of the package may tell. */
const SECRET = ['Quillon', 'Marrow', 'P0099', 'P0044', 'zadov|77', 'Zadov', 'ctiradov|3', 'Ctiradov', 'quillon-pas', 'ctirad-skola', 'A0077', 'A0008', 'I0001', 'I0002', 'Tajná poznámka', SHA('b'), SHA('c')];

describe('lists of houses and files in a gift (spec 203)', () => {
    it('are offered with the lists of people, those for recipients first and chosen beforehand', () => {
        const d = tree();
        expect(hasAlertLists(d)).toBe(true);
        expect(defaultGiftAlertLists(d)).toEqual(['l-people', 'l-houses', 'l-files', 'l-empty']);
        expect(plansOf(d).map(p => [p.listId, p.kind])).toEqual([
            ['l-people', 'people'], ['l-houses', 'houses'], ['l-files', 'media'], ['l-empty', 'houses'], ['l-work', 'houses'],
        ]);
    });

    it('count what the package has of what the tree has', () => {
        const by = new Map(plansOf(tree()).map(p => [p.listId, p]));
        expect([by.get('l-houses')!.items, by.get('l-houses')!.inCut]).toEqual([2, 4]);
        expect([by.get('l-files')!.items, by.get('l-files')!.inCut]).toEqual([1, 4]);
        expect(by.get('l-empty')!.items).toBe(0);
        expect(by.get('l-files')!.noteHidden).toBe(true);
        expect(by.get('l-houses')!.personNotesHidden).toBe(1);
    });

    it('an empty list is left out and the summary says so; without photos the files too', () => {
        const all = defaultGiftAlertLists(tree());
        const sum = giftAlertSummary(plansOf(tree()), all);
        expect(sum.lists.map(l => [l.listId, l.items])).toEqual([['l-people', 1], ['l-houses', 2], ['l-files', 1]]);
        expect(sum.empty.map(l => l.listId)).toEqual(['l-empty']);
        expect(giftAlertSummary(plansOf(tree(), false), all).empty.map(l => l.listId)).toEqual(['l-files', 'l-empty']);
        expect(gift(tree(), undefined, false).personLists!.map(l => l.id)).toEqual(['l-people', 'l-houses']);
    });

    it('the package has the chosen ones, fixed, in the order of the choice', () => {
        const out = gift(tree(), ['l-files', 'l-people', 'l-houses']);
        expect(out.personLists!.map(l => l.id)).toEqual(['l-files', 'l-people', 'l-houses']);
        const [files, , houses] = out.personLists as ItemList[];
        expect(files.media).toEqual([{ att: 'm-host', note: 'U stodoly' }]);
        expect(houses.houses).toEqual([
            { house: 'mlynkovice|8', name: expect.stringContaining('Mlýnkovice') },
            { house: 'belokamen|16', name: expect.stringContaining('Bělokamen'), note: 'Rodný dům' },
        ]);
        expect('description' in houses).toBe(false);
        expect(shownHouses(out, houses).every(r => !!r.house)).toBe(true);
    });

    it('not chosen, not in: the working list and one without a highlight stay home; the choice by hand takes the working one', () => {
        expect(gift(tree()).personLists!.map(l => l.id)).toEqual(['l-people', 'l-houses', 'l-files']);
        expect(gift(tree(), []).personLists ?? []).toEqual([]);
        expect(gift(tree(), ['l-quiet']).personLists ?? []).toEqual([]);
        expect(gift(tree(), ['l-work']).personLists!.map(l => l.id)).toEqual(['l-work']);
    });

    it('a list adds no house and no file to the package', () => {
        const bare = gift(tree(), []);
        const full = gift(tree());
        expect(Object.keys(full.media ?? {}).sort()).toEqual(Object.keys(bare.media ?? {}).sort());
        expect(full.houses).toEqual(bare.houses);
        expect(Object.keys(full.persons).sort()).toEqual(Object.keys(bare.persons).sort());
    });

    it('nothing of the protected living in the lists, however the others are shown', () => {
        for (const others of ['initials', 'full', 'omit', 'anonymize'] as const) {
            const out = giftProtectedData(tree(), cut(), { ...defaultGiftPrivacy(), others } as never, { photos: true, currentYear: YEAR, lang: 'cs' });
            const told = JSON.stringify(out.personLists);
            for (const s of ['Quillon', 'Marrow', 'P0099', 'zadov', 'quillon-pas', 'A0077', 'I0002', 'Tajná', SHA('b')]) expect(told, `${others}: ${s}`).not.toContain(s);
        }
    });

    it("a hidden location is in no list, nor behind an automatic one's content", () => {
        const d = tree();
        d.personLists!.push(list('l-auto', {
            kind: 'houses', name: 'Automatický', sort: 'place', houses: [], alert: alert(true),
            custom: { v: 1, auto: true, root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'hText', p: { query: 'belokamen' } }] } },
        }));
        const out = gift(d);
        const auto = out.personLists!.find(l => l.id === 'l-auto') as ItemList;
        expect(auto.houses!.map(h => h.house)).toEqual(['belokamen|16']);
        expect(auto.custom).toBeUndefined();
        expect(JSON.stringify(out)).not.toContain('50.1234');
    });

    /** Lists by where Bělokamen no. 16 stands: its point, placed by a person or found by the research, is near Zálesí, its town is not. */
    function byPoint(hidden: boolean, by: 'person' | 'research', town = { lat: 50, lon: 14 }): StromData {
        const d = tree();
        d.places = { belokamen: { name: 'Bělokamen', ...town }, zalesi: { name: 'Zálesí', lat: 50.2, lon: 14 } } as never;
        d.houses = { 'belokamen|16': { merged: ['belokamen|9'], ...(by === 'person' ? { location: { lat: 50.2, lng: 14, how: 'manual' } } : {}), ...(hidden ? { hideLocation: true } : {}) } } as never;
        const auto = (c: string, p: object): object => ({ custom: { v: 1, auto: true, root: { t: 'group', op: 'all', items: [{ t: 'cond', c, p }] } } });
        const near = { placeKey: 'zalesi', placeName: 'Zálesí', km: 10 };
        // The content stored in the app, where the point is known.
        const houses = [{ house: 'belokamen|16', name: 'Bělokamen čp. 16' }];
        const of = (id: string, more: object): PersonList => list(id, { name: id, alert: alert(true), ...more });
        d.personLists = [
            of('has', { kind: 'houses', sort: 'place', houses, ...auto('hHas', { what: 'location', have: true }) }),
            of('near', { kind: 'houses', sort: 'place', houses, ...auto('hNear', near) }),
            of('through', { kind: 'houses', sort: 'place', houses, ...auto('hList', { listId: 'has', listName: 'has' }) }),
            of('lived-has', { sort: 'old', ...auto('livedInHouseList', { listId: 'has', listName: 'has' }) }),
            of('lived-near', { sort: 'old', ...auto('livedInHouseList', { listId: 'near', listName: 'near' }) }),
        ];
        return d;
    }
    const BY_POINT = ['has', 'near', 'through', 'lived-has', 'lived-near'];

    for (const by of ['person', 'research'] as const) {
        it(`a house whose location is hidden is judged as one without a point, whoever gave it (${by}); one not hidden is in`, () => {
            const known = { key: 'k', located: new Set(by === 'research' ? ['belokamen|16'] : []), points: new Map(by === 'research' ? [['belokamen|16', { lat: 50.2, lon: 14 }]] : []) };
            try {
                // The research answers, and it is off (the lists keep their last content).
                for (const facts of [known, null]) {
                    setHouseFactsSource(() => facts as never);
                    expect((gift(byPoint(false, by)).personLists ?? []).map(l => l.id).sort(), `shown ${!!facts}`).toEqual([...BY_POINT].sort());
                    const out = gift(byPoint(true, by));
                    expect((out.personLists ?? []).map(l => l.id), `hidden ${!!facts}`).toEqual([]);
                    // Its town alone is near: the house stays by it, not by its point.
                    const town = gift(byPoint(true, by, { lat: 50.19, lon: 14 }));
                    expect((town.personLists ?? []).map(l => l.id).sort(), `town ${!!facts}`).toEqual(['lived-near', 'near']);
                }
            } finally { setHouseFactsSource(null); }
        });
    }

    /** Lists of files by where their house stands, through lists of houses and people; `m-host` is of Bělokamen no. 16, `m-plain` of no house. */
    function filesByPoint(hidden: boolean): StromData {
        const d = byPoint(hidden, 'person');
        d.media = { 'm-host': file('m-host', 'hostivit', 'hostivit.png', SHA('a')), 'm-plain': file('m-plain', 'lubor', 'lubor.png', SHA('e')) } as never;
        const both = [{ sha: SHA('a'), att: 'm-host', name: 'hostivit.png' }, { sha: SHA('e'), att: 'm-plain', name: 'lubor.png' }];
        const of = (id: string, c: string, p: object, media = both.slice(0, 1), more: object[] = []): PersonList => list(id, {
            kind: 'media', name: id, alert: alert(true), sort: 'date', media,
            custom: { v: 1, auto: true, root: { t: 'group', op: 'any', items: [{ t: 'cond', c, p }, ...more] } },
        });
        const text = { t: 'cond', c: 'mText', p: { query: 'lubor' } };
        for (const id of ['has', 'near', 'through']) {
            d.personLists!.push(of(`m-${id}`, 'mHouse', { by: 'list', listId: id, listName: id }));
            d.personLists!.push(of(`m-in-${id}`, 'mList', { listId: `m-${id}`, listName: `m-${id}` }));
        }
        d.personLists!.push(of('m-lived', 'mPeople', { by: 'list', listId: 'lived-has', listName: 'lived-has' }));
        d.personLists!.push(of('m-mixed', 'mHouse', { by: 'list', listId: 'has', listName: 'has' }, both, [text]));
        // A rule that goes by no point keeps its content.
        d.personLists!.push(of('m-text', 'mText', { query: 'lubor' }, both.slice(1)));
        return d;
    }
    const BY_HOUSE = ['m-has', 'm-near', 'm-through', 'm-in-has', 'm-in-near', 'm-in-through', 'm-lived'];
    /** The files as a research tells them; its keys of the houses known (`row`: the hidden house goes by one of its own), or not. */
    const filesOf = (keys: 'known' | 'unknown', row: string) => ({
        key: `f-${keys}-${row}`, batches: new Map(), houseKeys: keys === 'known' ? new Map([['belokamen|16', row]]) : null, personKey: (p: { id: string }) => p.id,
        files: ([['m-host', 'a', ['hostivit'], [row]], ['m-plain', 'e', ['lubor'], []]] as const).map(([att, c, people, houses]) => ({
            id: att, att, sha: SHA(c), name: att, text: att === 'm-plain' ? 'lubor' : 'hostivit', people, inTree: people, noPerson: false, houses, kind: 'photo',
        })),
    });

    it('a file of a house whose location is hidden is in no list for its point, with the research on, off and never read', () => {
        const media = (d: StromData): Record<string, string[]> => Object.fromEntries((gift(d).personLists ?? []).flatMap(l => (l.kind === 'media' ? [[l.id, (l as ItemList).media!.map(i => i.att!)]] : [])));
        const houses = { key: 'k', located: new Set(), points: new Map() };
        try {
            for (const [name, facts, files] of [
                ['on', houses, filesOf('known', 'h:A16')], ['houses off', null, filesOf('known', 'h:A16')],
                ['off, its own key', null, filesOf('unknown', 'h:A16')], ['off, the tree’s key', null, filesOf('unknown', 'belokamen|16')], ['never read', null, null],
            ] as const) {
                setHouseFactsSource(() => facts as never);
                setMediaFilesSource(() => files as never);
                const shown = media(filesByPoint(false));
                expect(Object.keys(shown).sort(), `${name}: shown`).toEqual([...BY_HOUSE, 'm-mixed', 'm-text'].sort());
                expect(shown['m-mixed'].slice().sort(), `${name}: shown`).toEqual(['m-host', 'm-plain']);
                const hidden = media(filesByPoint(true));
                // Files never read: which of them is of the hidden house is not known, so a list that goes by it says nothing.
                expect(hidden, `${name}: hidden`).toEqual({ ...(files ? { 'm-mixed': ['m-plain'] } : {}), 'm-text': ['m-plain'] });
                // The app itself goes by the point as before.
                const d = filesByPoint(true), index = lineageIndexOf(d);
                expect(liveItemList(index, d.personLists!.find(l => l.id === 'm-has') as ItemList).media!.map(i => i.att), name).toEqual(['m-host']);
            }
        } finally { setHouseFactsSource(null); setMediaFilesSource(null); }
    });

    it('the app itself still goes by the hidden point', () => {
        const d = byPoint(true, 'person');
        const index = lineageIndexOf(d);
        for (const id of ['has', 'near', 'through']) expect(liveItemList(index, d.personLists!.find(l => l.id === id) as ItemList).houses!.map(h => h.house), id).toEqual(['belokamen|16']);
    });

    it('the summary counts a house and a file in two lists once, as it does people', () => {
        const d = tree();
        const again = (id: string, of: string): PersonList => ({ ...structuredClone(d.personLists!.find(l => l.id === of)!), id, name: id });
        d.personLists!.push(again('l-houses-2', 'l-houses'), again('l-files-2', 'l-files'), again('l-people-2', 'l-people'));
        const sum = giftAlertSummary(plansOf(d), defaultGiftAlertLists(d));
        expect(sum.lists).toHaveLength(6);
        expect([sum.people, sum.houses, sum.media]).toEqual([1, 2, 1]);
    });

    it('the content for an output is never taken from the one worked out for the app', () => {
        const d = tree();
        const byPoint = list('l-pt', {
            kind: 'houses', name: 'S polohou', sort: 'place', houses: [],
            custom: { v: 1, auto: true, root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'hText', p: { query: 'belokamen' } }] } },
        }) as ItemList;
        const index = lineageIndexOf(d);
        const app = liveItemList(index, byPoint);
        expect(liveItemList(index, byPoint, { out: true })).not.toBe(app);
        expect(itemListForOut(index, byPoint).houses!.map(h => h.house)).toEqual(app.houses!.map(h => h.house));
    });

    it('the lists of many gifts at once (the tree itself): all the houses and the files with a picture', () => {
        const d = tree();
        const plans = planGiftItemLists(d, d, d);
        expect(plans.map(p => [p.listId, p.items, p.inCut])).toEqual([['l-work', 1, 1], ['l-houses', 4, 4], ['l-files', 3, 4], ['l-empty', 1, 1]]);
    });

    it('no other output for people carries them (only the file of the tree and its GEDCOM of full data, as before)', () => {
        for (const kind of ['share', 'sharePacket', 'familyPages', 'personPage', 'book', 'csv', 'print', 'poster'] as const) {
            const out = protectForOutput(tree(), 'full' as never, kind);
            expect((out.personLists ?? []).filter(l => l.kind), kind).toEqual([]);
        }
    });
});

describe('"Start here.html" (spec 203 K3.3)', () => {
    const APP = { part: 'app' as const, path: 'Strom (app).html', bytes: 1 };
    const page = (d: StromData, app = true, lang: 'en' | 'cs' | 'de' | 'pl' = 'cs'): string =>
        recommendSectionHtml(d, { lang, files: app ? [APP] : [], parts: { ...defaultGiftParts(), app } } as never);
    const links = (html: string): string[] => [...html.matchAll(/#((?:tour|play)=[^"]+)"/g)].map(m => m[1]);
    const names = (html: string): string[] => [...html.matchAll(/<\/span><span>([^<]*)<\/span><\/h3>/g)].map(m => m[1]);

    it('every kind in the order of the choice: people have a tour, each a slideshow in the app', () => {
        const html = page(gift(tree(), ['l-files', 'l-people', 'l-houses']));
        expect(names(html)).toHaveLength(3);
        expect(links(html)).toEqual(['play=l-files', 'tour=l-people', 'play=l-people', 'play=l-houses']);
        expect(html).toContain('1 materiál<span');
        expect(html).toContain('Rodný dům');
        expect(html).toContain('Promítnout v aplikaci ›');
    });

    it('only houses, only files: the section is there, and the point on the recommended lists too', () => {
        for (const [id, play] of [['l-houses', 'play=l-houses'], ['l-files', 'play=l-files'], ['l-people', 'play=l-people']] as const) {
            const d = gift(tree(), [id]);
            expect(links(page(d)).filter(l => l.startsWith('play'))).toEqual([play]);
            expect(inAppHtml(d, 'cs')).toContain('⭐');
        }
        expect(page(gift(tree(), []))).toBe('');
    });

    it('the texts are in the language of the package; without the app no link', () => {
        const d = gift(tree());
        for (const [lang, text] of [['en', 'Slideshow in the app ›'], ['de', 'Diashow in der App ›'], ['pl', 'Pokaz slajdów w aplikacji ›']] as const) expect(page(d, true, lang)).toContain(text);
        const bare = page(d, false);
        expect(bare).not.toContain('href');
        expect(names(bare)).toHaveLength(3);
        expect(bare).toContain('1 materiál');
    });

    it('files without a picture have no slideshow', () => {
        const d = gift(tree());
        for (const m of Object.values(d.media!)) m.mimeType = 'application/pdf';
        expect(links(page(d))).toEqual(['tour=l-people', 'play=l-people', 'play=l-houses']);
    });
});

describe('the finished package (spec 203 K4.1)', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
    afterEach(() => { vi.useRealTimers(); });

    const settings = (more: Partial<GiftSettings> = {}): GiftSettings => ({
        cut: cut(), privacy: defaultGiftPrivacy(), parts: { ...defaultGiftParts(), fan: false }, photos: true, fan: defaultGiftFan(), cards: 'detailed',
        letter: { lang: 'cs', motif: 'xmas', salutation: 'Milý Lubore', message: 'Vše dobré.', signature: 'Děda', date: '2026-12-20' }, ...more,
    } as GiftSettings);
    const env = (app: StromData[]): GiftPackageEnv => ({
        now: NOW,
        app: async (data: StromData) => { app.push(data); return new Blob([JSON.stringify(data)]); },
        png: async () => new Blob(['']),
    } as unknown as GiftPackageEnv);
    const texts = async (blob: Blob): Promise<[string, string][]> => {
        const dec = new TextDecoder();
        return readZipEntries(await blobBytes(blob)).map(e => [e.path, dec.decode(e.data)]);
    };

    it('no file of it tells what the protection hides; the GEDCOM has no list of houses or files', async () => {
        const app: StromData[] = [];
        const r = await buildGiftPackage({ data: tree(), settings: settings(), treeName: 'Prouzal', env: env(app) });
        expect(app[0].personLists!.map(l => l.id)).toEqual(['l-people', 'l-houses', 'l-files']);
        const files = await texts(r.blob);
        expect(files.length).toBeGreaterThan(3);
        for (const [path, text] of files) for (const s of SECRET) expect(`${path} ${text}`.includes(s), `${path}: ${s}`).toBe(false);
        const ged = files.find(([p]) => p.endsWith('.ged'))![1];
        expect(ged).not.toContain('Kde se žilo');
        expect(ged).not.toContain('Krásné fotky');
        expect(exportToGedcom(app[0], 'x')).toBeTruthy();
    });

    it('many gifts at once: each carries the lists of its own houses and files', async () => {
        const app: StromData[] = [];
        const dobromil = settings({ cut: { ...cut(), recipients: ['dobromil' as PersonId] } });
        const r = await buildGiftBatch({ data: tree(), items: [{ settings: settings() }, { settings: dobromil }], treeName: 'Prouzal', lang: 'cs', env: env(app) });
        expect(r.rows.map(x => x.ok)).toEqual([true, true]);
        const housesOf = (d: StromData) => (d.personLists?.find(l => l.id === 'l-houses') as ItemList | undefined)?.houses?.map(h => h.house);
        expect(housesOf(app[0])).toEqual(['mlynkovice|8', 'belokamen|16']);
        expect(housesOf(app[1])).toEqual(['mlynkovice|8']);
        expect(app[1].personLists!.map(l => l.id)).toEqual(['l-people', 'l-houses']);
    });
});
