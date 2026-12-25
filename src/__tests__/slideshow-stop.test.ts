import { describe, expect, it } from 'vitest';
import {
    SLIDESHOW_DEFAULT_DETAILS, SLIDESHOW_DETAILS, availableDetails, clipWords, firstSentences, houseStop, personStop, photoStop, stopContext, storyLine,
    type PersonStop, type StopContext,
} from '../slideshow-stop.js';
import { factSentence } from '../slideshow-sentence.js';
import { livingPersonIds } from '../privacy.js';
import { collectHouses } from '../houses.js';
import { graphemes } from '../text-clip.js';
import type { Attachment, LifeEvent, PersonId, Story, StromData } from '../types.js';
import type { HouseResearch } from '../house-bridge.js';
import type { Language } from '../strings.js';
import type { SlideshowFiles, SlideshowLiving } from '../slideshow-items.js';
import { bigTree } from './helpers/big-tree.js';
import { budgetReport, measureAgainstBudget } from './helpers/perf-budget.js';
import { PNG, family, person, tree } from './helpers/slideshow-tree.js';

const ALL = [...SLIDESHOW_DETAILS.persons, ...SLIDESHOW_DETAILS.houses, ...SLIDESHOW_DETAILS.photos];
const ctxOf = (data: StromData, o: { lang?: Language; details?: readonly string[]; living?: SlideshowLiving; homeId?: string } = {}): StopContext =>
    stopContext(data, {
        lang: o.lang ?? 'cs', details: o.details ?? ALL, living: o.living ?? 'full', livingIds: livingPersonIds(data, 2026), homeId: (o.homeId ?? null) as PersonId | null,
    });
const stop = (ctx: StopContext, id: string): PersonStop => personStop(ctx, { id })!;
const P = (data: StromData, id: string) => data.persons[id as PersonId];
const att = (id: string, more: Partial<Attachment> = {}): Attachment =>
    ({ id, name: `${id}.png`, mimeType: 'image/png', dataUrl: PNG, sizeBytes: 9, places: [], ...more });

describe('a person’s stop', () => {
    it('tells the years, places, occupation, partner, children and age', () => {
        const data = family();
        P(data, 'gf').events = [{ id: 'e1', type: 'occupation', note: 'kovář' } as LifeEvent];
        const s = stop(ctxOf(data, { details: SLIDESHOW_DEFAULT_DETAILS.persons }), 'gf');
        expect(s).toMatchObject({
            name: 'Kesmar Kroppwendt', living: false, sex: 'm', birth: { year: '1868', place: 'Mrholín' }, death: { year: '1930', place: 'Pazderov' },
            partner: { name: 'Lorvina Ulbernaskel', sex: 'f', wed: true, allChildren: true }, children: 2,
        });
        expect(s.ageAtDeath?.years).toBeGreaterThanOrEqual(61);
        expect(s.extra).toBeUndefined();
    });

    it('a fact marked as a lead or only possible is left out, without a question mark (K1.1)', () => {
        for (const status of ['lead', 'possible'] as const) {
            const data = family();
            Object.assign(P(data, 'gf'), { birthStatus: status, deathStatus: status, events: [{ id: 'e1', type: 'occupation', note: 'kovář', status }] });
            Object.values(data.partnerships)[0].startStatus = status;
            const s = stop(ctxOf(data), 'gf');
            expect(s.birth ?? s.death ?? s.ageAtDeath ?? s.occupation ?? s.partner).toBeUndefined();
            expect(s.children).toBe(2);
            expect(JSON.stringify(s)).not.toContain('?');
        }
    });

    it('a place without a date still stands', () => {
        const data = family();
        delete P(data, 'gf').birthDate;
        expect(stop(ctxOf(data), 'gf').birth).toEqual({ place: 'Mrholín' });
    });

    it('living people: everything, or the name and the photo only', () => {
        const data = family();
        expect(stop(ctxOf(data), 's').birth?.year).toBe('1980');
        expect(stop(ctxOf(data, { living: 'nameAndPhoto' }), 's')).toEqual({
            kind: 'person', personId: 's', living: true, sex: 'm', name: 'Radhost Kroppwendt', portrait: { src: PNG, sharp: false, w: 256, h: 256 },
        });
        // A living wife is not named on her late husband's stop either.
        expect(stop(ctxOf(data), 'f').partner?.name).toBe('Pastela Trubanec');
        expect(stop(ctxOf(data, { living: 'nameAndPhoto' }), 'f').partner).toBeUndefined();
    });

    it('says the generation, or the relationship to the default person', () => {
        const ctx = ctxOf(family(), { lang: 'en', homeId: 's' });
        expect(personStop(ctx, { id: 'gf', generation: { of: 'ancestors', n: 2 } })!.kicker).toMatch(/2|Grand/i);
        expect(stop(ctx, 'gf').kicker).toBe('Grandfather');
        expect(stop(ctx, 's').kicker).toBeUndefined();
        expect(stop(ctxOf(family(), { homeId: 's', details: ['yearsPlaces'] }), 'gf').kicker).toBeUndefined();
    });

    it('at most one extra: more photos before the map', () => {
        const data = family({ media: { a1: att('a1', { places: [{ personId: 'gf' as PersonId }], title: 'Svatba' }) } });
        expect(stop(ctxOf(data), 'gf').extra).toEqual({ kind: 'morePhotos', photos: [{ id: 'a1', src: PNG, title: 'Svatba' }] });
    });

    it('more photos leave out documents, the portrait’s own picture and one with a hidden living person', () => {
        const at = (id: string) => ({ personId: id as PersonId });
        const data = family({
            media: {
                a1: att('a1', { places: [at('gf')], kind: 'record' }),
                a2: att('a2', { places: [at('gf')] }),
                a3: att('a3', { places: [at('gf'), at('s')] }),
            },
        });
        P(data, 'gf').photoSource = { attachmentId: 'a2' } as never;
        expect(stop(ctxOf(data, { living: 'nameAndPhoto', details: ['morePhotos'] }), 'gf').extra).toBeUndefined();
        expect(stop(ctxOf(data, { details: ['morePhotos'] }), 'gf').extra).toMatchObject({ photos: [{ id: 'a3' }] });
    });

    describe('the entry in a register', () => {
        const clip = (id: string) => ({ id, title: 'sign. 12', excerpts: [{ id: `x${id}`, dataUrl: `${PNG}${id}`, width: 9, height: 9, sizeBytes: 9, caption: 'WORK' }] });
        const withEntry = () => family({ sources: { s1: clip('s1'), s2: clip('s2'), s3: { id: 's3', title: 'no picture' } } } as unknown as Partial<StromData>);
        const entry = (data: StromData, id: string, o: Parameters<typeof ctxOf>[1] = {}) => stop(ctxOf(data, { details: ['registerEntry'], ...o }), id).extra;

        it('is the picture alone, of the birth before the wedding before the death', () => {
            const data = withEntry();
            Object.assign(P(data, 'gf'), { birthSourceIds: ['s3'], deathSourceIds: ['s2'] });
            Object.values(data.partnerships)[0].sourceIds = ['s1'];
            expect(entry(data, 'gf')).toEqual({ kind: 'registerEntry', src: `${PNG}s1` });
            P(data, 'gf').birthSourceIds = ['s2'];
            expect(entry(data, 'gf')).toEqual({ kind: 'registerEntry', src: `${PNG}s2` });
        });

        it('is never one a living person may be read in, whatever the choice about the living', () => {
            const data = withEntry();
            P(data, 's').birthSourceIds = ['s1'];
            P(data, 'f').birthSourceIds = ['s1'];
            // The wife and the son of 1980 may stand in the entry of the death.
            P(data, 'f').deathSourceIds = ['s2'];
            for (const living of ['full', 'nameAndPhoto'] as const) for (const id of ['s', 'f']) expect(entry(data, id, { living })).toBeUndefined();
            P(data, 'a').events = [{ id: 'b', type: 'baptism', sourceIds: ['s1'], participants: [{ id: 'g', role: 'godparent', personId: 'm' }] } as unknown as LifeEvent];
            delete P(data, 's').birthSourceIds;
            expect(entry(data, 'a')).toBeUndefined();
            delete P(data, 'a').events![0].participants;
            expect(entry(data, 'a')).toEqual({ kind: 'registerEntry', src: `${PNG}s1` });
        });

        it('is not of a fact that is only possible', () => {
            const data = withEntry();
            Object.assign(P(data, 'gf'), { birthSourceIds: ['s1'], birthStatus: 'lead', events: [{ id: 'b', type: 'baptism', sourceIds: ['s1'], status: 'possible' }] });
            expect(entry(data, 'gf')).toBeUndefined();
        });
    });

    describe('the time axis', () => {
        const axis = (data: StromData, id: string, o: Parameters<typeof ctxOf>[1] = {}) => {
            const x = stop(ctxOf(data, { details: ['timeline'], ...o }), id).extra;
            return x?.kind === 'timeline' ? x.points.map(p => `${p.what} ${p.year}`) : undefined;
        };

        it('has the birth, the wedding, the children together and the death in the order of time', () => {
            expect(axis(family(), 'gf')).toEqual(['birth 1868', 'wedding 1893', 'children 1895–1902', 'death 1930']);
        });

        it('is not there under three years, nor of facts that are not sure', () => {
            const data = family();
            expect(axis(data, 's')).toBeUndefined();
            Object.values(data.partnerships)[0].startStatus = 'possible';
            P(data, 'a').birthStatus = 'lead';
            expect(axis(data, 'gf')).toBeUndefined();
        });

        it('says a guess in words and keeps five points at most', () => {
            const data = family();
            P(data, 'a').birthDate = '~1895';
            P(data, 'gf').events = [{ id: 'e1', type: 'military', date: '1888' }, { id: 'e2', type: 'emigration', date: '1910' }] as LifeEvent[];
            expect(axis(data, 'gf')).toEqual(['birth 1868', 'wedding 1893', 'children kolem 1895 – 1902', 'emigration 1910', 'death 1930']);
        });

        it('leaves out a living partner and living children who are not told', () => {
            const data = family();
            Object.values(data.partnerships)[1].startDate = '1970';
            expect(axis(data, 'f')).toEqual(['birth 1902', 'wedding 1970', 'death 1975', 'children 1980']);
            expect(axis(data, 'f', { living: 'nameAndPhoto' })).toBeUndefined();
        });
    });

    it('nobody for a person no longer in the tree', () => {
        expect(personStop(ctxOf(family()), { id: 'gone' })).toBeNull();
    });
});

describe('no working data on the screen (K1.1)', () => {
    /** Every text field a person, a couple, an event, a file and a house can carry holds its own mark; only the told ones may come out. */
    it('a mark in any other field never reaches a stop', () => {
        const mark = (f: string): string => `WORK-${f}`;
        const data = family({
            media: { a1: att('a1', { name: mark('filename'), note: mark('filenote'), title: 'sign. 12, fol. 23', places: [{ personId: 'gf' as PersonId }] }) },
            houses: {}, sources: { s1: { id: 's1', title: mark('source'), citation: mark('citation') } },
        } as unknown as Partial<StromData>);
        const texts = ['notes', 'refn', 'refnType', 'question', 'deathCause', 'photoOriginalName', 'photoDate', 'importId', 'birthAge'];
        Object.assign(P(data, 'gf'), Object.fromEntries(texts.map(f => [f, mark(f)])), {
            emails: [mark('email')], nameVariants: [mark('variant')], sourceIds: ['s1'], birthSourceIds: ['s1'], birthAddress: '16', birthStatus: 'confirmed',
            research: { id: mark('rid'), hypotheses: [mark('hyp')], questions: [mark('q')] }, gedcomExtra: [{ tag: mark('ged') }], gedcomDates: { birth: mark('gd') },
            importedValues: { x: { value: mark('imp') } }, originalIds: [{ id: mark('oid') }],
            events: [
                { id: 'WORK-eventid', type: 'residence', date: '1900', place: 'Mrholín', address: '16', note: mark('eventnote'), sourceIds: ['s1'], cause: mark('cause') },
                { id: 'e2', type: 'custom', customLabel: mark('label'), note: mark('custom') },
            ],
            story: { text: 'Kovář z Mrholína.', updated: mark('storyat') },
        });
        Object.assign(Object.values(data.partnerships)[0], { note: mark('couple'), address: mark('coupleaddr'), sourceIds: ['s1'] });
        const house = collectHouses(data).find(h => h.text.includes('16'))!;
        data.houses = { [house.id]: { name: 'U Kováře', portrait: PNG, portraitSource: { from: { note: mark('from') }, credit: 'Obecní album' }, note: mark('housenote') } } as never;
        const research = {
            story: { text: 'Dům kováře.', facts: [mark('hfact')], sources: [{ title: mark('hsrc') }], people: [], status: 'approved' },
            location: { lat: 49, lon: 16, certainty: 'guess', note: mark('hloc') },
        } as unknown as HouseResearch;
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            const ctx = ctxOf(data, { lang, homeId: 's' });
            const out: unknown[] = [];
            for (const id of Object.keys(data.persons)) {
                const s = stop(ctx, id);
                out.push(s, factSentence(s, lang));
                for (const d of SLIDESHOW_DETAILS.persons) out.push(stop(ctxOf(data, { lang, homeId: 's', details: [d] }), id));
            }
            for (const h of collectHouses(data)) out.push(houseStop(ctx, h, research));
            out.push(photoStop(ctx, 'a1'));
            const text = JSON.stringify(out);
            expect(text).not.toMatch(/WORK-|sign\.|fol\./);
            expect(text).toContain('Kovář z Mrholína.');
        }
    });

    it('a story with marks of the research is not told at all, in any place of its first paragraph', () => {
        for (const bad of ['Otec P12.', 'Podle [matriky].', 'Viz https://a.b.', 'Viz www.a.cz.', 'Doklad S104 a E7.', 'Rodina F3.']) {
            expect(storyLine(`Dobrá věta. Další věta. ${bad}`)).toBe('');
        }
        const data = family();
        P(data, 'gf').story = { text: 'Zápis S12.' } as Story;
        (P(data, 'gf') as unknown as { occupation: string }).occupation = 'kovář [S12]';
        expect(stop(ctxOf(data), 'gf').story).toBeUndefined();
        expect(JSON.stringify(stop(ctxOf(data), 'gf'))).not.toContain('S12');
    });
});

describe('the story’s first two sentences', () => {
    it('plain text of the first paragraph, abbreviations and ordinals end nothing', () => {
        expect(storyLine('# Kesmar\n\n**Kesmar** se narodil 3. května 1868 v čp. 16. Vyučil se kovářem. Potom odešel.\n\nDruhý odstavec.'))
            .toBe('Kesmar se narodil 3. května 1868 v čp. 16. Vyučil se kovářem.');
        expect(storyLine('- jedna\n- dvě\n\nVěta.')).toBe('Věta.');
        expect(storyLine('')).toBe('');
        expect(storyLine('一つ目。二つ目。三つ目。')).toBe('一つ目。二つ目。');
        expect(storyLine('Er kam im 19. Jahrhundert. Er blieb! Er ging.')).toBe('Er kam im 19. Jahrhundert. Er blieb!');
    });

    it('fuzz: a cut is always the beginning of the text and never splits a character', () => {
        let seed = 56;
        const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
        const bits = ['👨‍👩‍👧‍👦', '🇨🇿', 'é', 'ž̌', '家', '族。', 'Ař', 'b.', ' ', ' ', 'Č!', '?', '… ', '1. ', 'ok', '”', '👍🏽', '!» '];
        for (let i = 0; i < 3000; i++) {
            const text = Array.from({ length: 1 + rnd(30) }, () => bits[rnd(bits.length)]).join('');
            const head = firstSentences(text, 1 + rnd(3));
            expect(head + text.slice(head.length)).toBe(text);
            expect(graphemes(head).length + graphemes(text.slice(head.length)).length).toBe(graphemes(text).length);
            const max = 2 + rnd(20);
            const cut = clipWords(text, max);
            expect(graphemes(cut).length).toBeLessThanOrEqual(max);
            if (cut !== text) {
                const kept = cut.slice(0, -1);
                expect(text.startsWith(kept)).toBe(true);
                expect(graphemes(kept)).toEqual(graphemes(text).slice(0, graphemes(kept).length));
            }
        }
    });
});

describe('houses and photos', () => {
    function housed(): StromData {
        const data = family();
        Object.assign(P(data, 'gf'), { birthAddress: '16' });
        Object.assign(P(data, 's'), { birthAddress: '16' });
        return data;
    }

    it('a house tells its families and years; a guessed location is only its town', () => {
        const data = housed();
        const house = collectHouses(data)[0];
        const guess = { location: { lat: 1, lon: 2, certainty: 'guess' } } as unknown as HouseResearch;
        const s = houseStop(ctxOf(data), house, guess);
        expect(s.number).toBe('čp.\u00a016');
        expect(s.families).toEqual([{ surname: 'Kroppwendt', from: 1868, to: 1980 }]);
        expect(s.location?.exact ?? false).toBe(false);
        expect(s.bornHere).toEqual(['Kesmar Kroppwendt', 'Radhost Kroppwendt']);
        const exact = { location: { lat: 1, lon: 2, certainty: 'high' } } as unknown as HouseResearch;
        expect(houseStop(ctxOf(data), house, exact).location).toEqual({ lat: 1, lng: 2, exact: true });
        data.houses = { [house.id]: { hideLocation: true, location: { lat: 1, lng: 2, how: 'manual' } } } as never;
        expect(houseStop(ctxOf(data), house, exact).location?.exact ?? false).toBe(false);
    });

    it('the living of a house follow the choice', () => {
        const data = housed();
        const s = houseStop(ctxOf(data, { living: 'omit' }), collectHouses(data)[0]);
        expect(s.bornHere).toEqual(['Kesmar Kroppwendt']);
        expect(s.period).toEqual({ from: 1868, to: 1868 });
    });

    it('a photo names only confirmed faces, an outdated frame only among its people', () => {
        const box = { x: 0.1, y: 0.1, w: 0.2, h: 0.2, kind: 'person' as const };
        const data = family({
            media: {
                a1: att('a1', {
                    date: '1925', regions: [
                        { ...box, id: 'r1', by: 'user', state: 'confirmed', personId: 'gf' as PersonId },
                        { ...box, id: 'r2', x: 0.5, by: 'agent', state: 'proposal', suggestPersonId: 'a' as PersonId },
                        { ...box, id: 'r3', x: 0.7, by: 'user', state: 'confirmed', personId: 'gm' as PersonId, stale: true },
                    ],
                }),
            },
        });
        const s = photoStop(ctxOf(data), 'a1')!;
        expect(s.faces.map(f => f.name)).toEqual(['Kesmar Kroppwendt']);
        expect(s.faces[0].age?.years).toBeGreaterThanOrEqual(56);
        expect(s.people).toEqual(['Lorvina Ulbernaskel']);
        expect(JSON.stringify(s)).not.toContain('Velena');
        expect(s.year).toBe(1925);
        expect(s.title).toBeUndefined();
    });

    it('the living at a face follow the choice: all, no age, or no name and no zoom; the dead beside them stay told (K6.5)', () => {
        const box = { y: 0.1, w: 0.2, h: 0.2, kind: 'person' as const, by: 'user' as const, state: 'confirmed' as const };
        const data = family({
            media: {
                a1: att('a1', {
                    date: '1970', places: [{ personId: 'm' as PersonId }, { personId: 's' as PersonId }], regions: [
                        { ...box, x: 0.1, id: 'r1', personId: 'f' as PersonId }, { ...box, x: 0.5, id: 'r2', personId: 'm' as PersonId },
                    ],
                }),
            },
        });
        const told = (living: SlideshowLiving) => {
            const s = photoStop(ctxOf(data, { living }), 'a1')!;
            return { src: s.src, faces: s.faces.map(f => [f.name, !!f.age]), people: s.people, zooms: s.zooms?.length };
        };
        expect(told('full')).toEqual({ src: PNG, faces: [['Hostivít Kroppwendt', true], ['Pastela Trubanec', true]], people: ['Radhost Kroppwendt'], zooms: 2 });
        expect(told('nameAndPhoto')).toEqual({ src: PNG, faces: [['Hostivít Kroppwendt', true], ['Pastela Trubanec', false]], people: ['Radhost Kroppwendt'], zooms: 2 });
        expect(told('omit')).toEqual({ src: PNG, faces: [['Hostivít Kroppwendt', true]], people: [], zooms: 1 });
    });

    it('a file only the research has is told by its record, the frames of the research go before the tree’s', () => {
        const data = family({ media: { a1: att('a1') } });
        const regions = [{ id: 'r1', x: 0.1, y: 0.1, w: 0.2, h: 0.2, kind: 'person' as const, by: 'user' as const, state: 'confirmed' as const, personId: 'gf' as PersonId }];
        const files: SlideshowFiles = new Map([
            ['a1', { regions }], ['archive:ff', { record: att('archive:ff', { dataUrl: '', title: 'Svatba', regions }), src: 'archive:ff' }],
        ]);
        const ctx = { ...ctxOf(data), files };
        expect(photoStop(ctx, 'a1')).toMatchObject({ src: PNG, faces: [{ given: 'Kesmar' }] });
        expect(photoStop(ctx, 'archive:ff')).toMatchObject({ src: 'archive:ff', title: 'Svatba', faces: [{ given: 'Kesmar' }] });
        expect(photoStop(ctxOf(data), 'archive:ff')).toBeNull();
    });

    it('a guessed year stays a guess in words', () => {
        const data = family({ media: { a1: att('a1', { date: '~1912' }) } });
        const s = photoStop(ctxOf(data), 'a1')!;
        expect(s.year).toBe(1912);
        expect(s.yearText).not.toBe('1912');
        expect(s.yearText).toContain('1912');
    });
});

describe('what the dialog offers (K6.6)', () => {
    it('only details some item has, with their counts', () => {
        const data = family();
        P(data, 'gf').story = { text: 'Kovář.' } as Story;
        const items = Object.keys(data.persons).map(id => ({ id }));
        const found = Object.fromEntries(availableDetails(ctxOf(data, { homeId: 's', details: [] }), 'persons', items).map(d => [d.key, d.count]));
        expect(found).toMatchObject({ yearsPlaces: 6, story: 1, partnerChildren: 4, relationship: 5 });
        expect(found).not.toHaveProperty('occupation');
        expect(found).not.toHaveProperty('morePhotos');
        const rod = items.map(i => ({ ...i, generation: { of: 'rod' as const, n: 1 } }));
        expect(availableDetails(ctxOf(data, { homeId: 's' }), 'persons', rod).map(d => d.key)).not.toContain('relationship');
        expect(availableDetails(ctxOf(tree([person('x', 'Velena', 'X', 'female')], [])), 'persons', [{ id: 'x' }])).toEqual([]);
    });
});

describe('the living left out are named in no text (1225 N1)', () => {
    const HOUSE = 'mrholin|16';
    /** Every text somebody wrote names Radhost, who lives; Hostivít, his father, is dead. */
    const named = (living: SlideshowLiving, text = 'Na dvoře stojí Radhost Kroppwendt a Hostivít Kroppwendt.') => {
        const data = family({
            media: { a1: att('a1', { title: text, places: [{ personId: 'gf' as PersonId }], date: '1912' }) },
            houses: { [HOUSE]: { name: 'U Radhosta Kroppwendta' } } as unknown as StromData['houses'],
        });
        Object.assign(P(data, 'gf'), {
            story: { text } as Story, birthPlace: 'Mrholín', birthAddress: 'čp. 16',
            events: [{ id: 'e1', type: 'occupation', note: 'kovář u Radhosta Kroppwendta' } as LifeEvent, { id: 'e2', type: 'residence', date: '1890', place: 'Mrholín, čp. 16' } as LifeEvent],
        });
        const before = structuredClone(data);
        const ctx = ctxOf(data, { living });
        const house = collectHouses(data).find(h => h.name)!;
        const all = [
            stop(ctxOf(data, { living, details: ['yearsPlaces', 'occupation', 'story', 'house'] }), 'gf'), stop(ctxOf(data, { living, details: ['morePhotos'] }), 'gf'),
            houseStop(ctx, house, { story: { text, status: 'approved' } } as unknown as HouseResearch), photoStop(ctx, 'a1')!,
        ];
        expect(data).toEqual(before);
        // Each of them says its text: the check below would pass over a missing one.
        for (const [i, key] of (['story', 'extra', 'story', 'title'] as const).entries()) expect(all[i]).toHaveProperty(key);
        return { all, json: JSON.stringify(all) };
    };

    it('a story, a title, a house’s name and story, an occupation: only the dead are named', () => {
        const { json } = named('omit');
        expect(json).not.toMatch(/Radhost/);
        expect(json).toContain('žijící osoba (vynechána)');
        expect(json).toContain('Hostivít Kroppwendt');
    });

    it('a declined name goes too, and one the cut would leave in half', () => {
        expect(named('omit', 'Dopis poslali Radhostu Kroppwendtovi z města.').json).not.toMatch(/Radhost/);
        const long = `${'Mlýn stál u řeky a mlel celému kraji '.repeat(6)}a pak přišel Radhost Kroppwendt a všechno prodal do města.`;
        expect(named('omit', long).json).not.toMatch(/Radhost/);
    });

    it('a dead namesake keeps the name', () => {
        const data = family();
        data.persons['old' as PersonId] = person('old', 'Radhost', 'Kroppwendt', 'male', { birthDate: '1840', deathDate: '1899' });
        P(data, 'gf').story = { text: 'Bratr Radhost Kroppwendt byl mlynář.' } as Story;
        expect(stop(ctxOf(data, { living: 'omit' }), 'gf').story).toBe('Bratr Radhost Kroppwendt byl mlynář.');
    });

    it('with the name and the photo, or with everything, the texts stay as written', () => {
        for (const living of ['nameAndPhoto', 'full'] as const) {
            const { json } = named(living);
            expect(json).toContain('Radhost Kroppwendt a Hostivít');
            expect(json).toContain('U Radhosta Kroppwendta');
            expect(json).not.toContain('vynechána');
        }
    });
});

describe('a large show', () => {
    it('the counts and every stop of 2 000 people (the most worked out at once) without a pause', () => {
        const data = bigTree(2000);
        const items = Object.keys(data.persons).map(id => ({ id }));
        const livingIds = livingPersonIds(data, 2026);
        const m = measureAgainstBudget(() => {
            const ctx = stopContext(data, { lang: 'cs', details: ALL, living: 'full', livingIds, homeId: items[0].id as PersonId });
            availableDetails(ctx, 'persons', items);
            for (const i of items) personStop(ctx, i);
        }, { budgetMs: 400, calibrationRounds: 8, referenceMs: 44 });
        console.log(budgetReport('Slideshow stops, 2000 people', m, 400));
        if (m.judged) expect(m.ms).toBeLessThan(400);
    }, 60_000);

    it('340 people with a story each, the living left out: the start and every step without a pause', () => {
        const data = bigTree(2000);
        const everyone = Object.values(data.persons);
        const alive = everyone.slice(-60);
        const livingIds = new Set(alive.map(p => p.id));
        const items = everyone.filter(p => !livingIds.has(p.id)).slice(0, 340).map(p => ({ id: p.id }));
        items.forEach((item, i) => {
            const who = alive[i % alive.length];
            P(data, item.id).story = { text: `Dům č. ${i} koupil ${who.firstName} ${who.lastName}. ${'Mlýn stál u řeky a mlel celému kraji. '.repeat(20)}` } as Story;
        });
        const m = measureAgainstBudget(() => {
            const ctx = stopContext(data, { lang: 'cs', details: ALL, living: 'omit', livingIds, homeId: null });
            for (const i of items) personStop(ctx, i);
        }, { budgetMs: 400, calibrationRounds: 8, referenceMs: 44 });
        console.log(budgetReport('Slideshow stops, 340 stories without the living', m, 400));
        if (m.judged) expect(m.ms).toBeLessThan(400);
    }, 60_000);
});
