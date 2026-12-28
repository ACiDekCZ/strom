/**
 * The recipient's start (1221 §1–§2): what it offers, when it opens by itself
 * and where "seen" is kept. Fictional names only.
 */

import { describe, it, expect } from 'vitest';
import {
    browseStartKey, browseStartModel, openingSurface, playHashList, readBrowseStartSeen, tourHashScope, writeBrowseStartSeen,
    type BrowseStartInput, type OpeningInput,
} from '../browse-start.js';
import { buildLineages } from '../lineage.js';
import type { EmbeddedDataEnvelope, Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';

const P = (id: string): PersonId => id as PersonId;

function person(id: string, first: string, last: string, gender: Person['gender'], o: Partial<Person> = {}): Person {
    return {
        id: P(id), firstName: first, lastName: last, gender, isPlaceholder: false,
        partnerships: [], parentIds: [], childIds: [], ...o,
    } as Person;
}

/** Three generations of Bažantovec, a numbered house and a placeholder. */
function family(o: { house?: boolean; years?: boolean } = {}): StromData {
    const years = o.years !== false;
    const persons: Record<string, Person> = {
        kvido: person('kvido', 'Kvido', 'Bažantovec', 'male', {
            birthDate: years ? '1890' : undefined,
            events: o.house ? [{ id: 'e1', type: 'residence', place: 'Bělokamen', address: 'čp. 40', date: '1920' }] : undefined,
        } as Partial<Person>),
        dobra: person('dobra', 'Dobromila', 'Kapradinová', 'female', { birthDate: years ? '1895' : undefined }),
        hroz: person('hroz', 'Hroznata', 'Bažantovec', 'male', { birthDate: years ? '1921' : undefined, parentIds: [P('dobra'), P('kvido')] }),
        vlasta: person('vlasta', 'Vlastimila', 'Trnovcová', 'female', { birthDate: years ? '1924' : undefined }),
        kuba: person('kuba', 'Kubislav', 'Bažantovec', 'male', { birthDate: years ? '1950' : undefined, parentIds: [P('hroz'), P('vlasta')] }),
        ghost: person('ghost', '', '', 'unknown', { isPlaceholder: true, birthDate: '1700' }),
    };
    persons.kvido.childIds = [P('hroz')];
    persons.dobra.childIds = [P('hroz')];
    persons.hroz.childIds = [P('kuba')];
    persons.vlasta.childIds = [P('kuba')];
    const partnerships: Record<string, Partnership> = {
        u1: { id: 'u1' as PartnershipId, person1Id: P('kvido'), person2Id: P('dobra'), childIds: [P('hroz')], status: 'married' },
        u2: { id: 'u2' as PartnershipId, person1Id: P('hroz'), person2Id: P('vlasta'), childIds: [P('kuba')], status: 'married' },
    };
    persons.kvido.partnerships = ['u1' as PartnershipId];
    persons.dobra.partnerships = ['u1' as PartnershipId];
    persons.hroz.partnerships = ['u2' as PartnershipId];
    persons.vlasta.partnerships = ['u2' as PartnershipId];
    return { version: 13, persons, partnerships } as unknown as StromData;
}

function envelope(o: Partial<EmbeddedDataEnvelope> = {}): EmbeddedDataEnvelope {
    return { exportId: 'exp-1', exportedAt: '2026-12-21', appVersion: '3.40.0', treeName: 'Bažantovci z Bělokamene', data: {} as StromData, ...o } as EmbeddedDataEnvelope;
}

function input(data: StromData, o: Partial<BrowseStartInput> = {}): BrowseStartInput {
    return {
        data, index: buildLineages(data), envelope: envelope({ gift: true }), browseFromFile: true,
        focusId: P('kuba'), mapPlaces: 0, materials: 0, sourcesOffered: false, rec: { n: 0, lists: 0 }, ...o,
    };
}

describe('browseStartModel', () => {
    it('tells a gift, another file in view mode and the own app apart', () => {
        const data = family();
        expect(browseStartModel(input(data)).kind).toBe('gift');
        expect(browseStartModel(input(data, { envelope: envelope({ view: { cardDensity: 'normal' } }) })).kind).toBe('gift');
        expect(browseStartModel(input(data, { envelope: envelope({ viewMode: true }) })).kind).toBe('file');
        expect(browseStartModel(input(data, { browseFromFile: false })).kind).toBe('own');
    });

    it('counts real people only, the generations and the first birth year', () => {
        const m = browseStartModel(input(family()));
        expect(m.persons).toBe(5);
        expect(m.generations).toBe(3);
        expect(m.since).toBe(1890);
        expect(m.treeName).toBe('Bažantovci z Bělokamene');
    });

    it('carries the sender and the message only when the file has them', () => {
        expect(browseStartModel(input(family())).withSender).toBe(false);
        const m = browseStartModel(input(family(), { envelope: envelope({ gift: true, senderName: '  Kvido  ', senderMessage: 'Pro Kubu' }) }));
        expect(m).toMatchObject({ withSender: true, sender: 'Kvido', message: 'Pro Kubu' });
        expect(browseStartModel(input(family(), { envelope: envelope({ gift: true, senderMessage: '   ' }) })).withSender).toBe(false);
    });

    it('offers the map with places, the timeline with years, houses with a numbered house, the fan with parents', () => {
        const ids = (i: BrowseStartInput) => browseStartModel(i).look.map(l => l.id);
        expect(ids(input(family()))).toEqual(['timeline', 'fan', 'overview']);
        expect(ids(input(family({ house: true }), { mapPlaces: 3 }))).toEqual(['map', 'timeline', 'houses', 'fan', 'overview']);
        expect(ids(input(family({ years: false })))).toEqual(['fan', 'overview']);
        // Focus without parents in the tree: no fan; a placeholder focus: no focus at all.
        expect(ids(input(family(), { focusId: P('kvido') }))).toEqual(['timeline', 'overview']);
        expect(browseStartModel(input(family(), { focusId: P('ghost') })).focus).toBeNull();
    });

    it('fills each look: places, people with a year since the first, generations of the fan, lineage names', () => {
        const m = browseStartModel(input(family({ house: true }), { mapPlaces: 4 }));
        const by = Object.fromEntries(m.look.map(l => [l.id, l]));
        expect(by.map.n).toBe(4);
        expect(by.timeline).toMatchObject({ n: 5, since: 1890 });
        expect(by.houses.n).toBeGreaterThanOrEqual(1);
        expect(by.fan).toMatchObject({ pid: 'kuba', gens: 3 });
        expect(by.overview.names).toContain('Bažantovec');
        expect(by.overview.more).toBe(false);
        expect(m.focus).toEqual({ id: 'kuba', parents: ['hroz', 'vlasta'] });
    });

    it('lists photos and documents with materials or sources, recommended lists when there are some', () => {
        const can = (i: BrowseStartInput) => browseStartModel(i).can;
        expect(can(input(family())).map(c => c.id)).toEqual(['person', 'search', 'family']);
        expect(can(input(family(), { materials: 7 }))).toContainEqual({ id: 'media', n: 7 });
        expect(can(input(family(), { sourcesOffered: true }))).toContainEqual({ id: 'media', n: 0 });
        expect(browseStartModel(input(family())).rec).toBeNull();
        expect(browseStartModel(input(family(), { rec: { n: 4, lists: 2 } })).rec).toEqual({ n: 4, lists: 2 });
    });
});

describe('openingSurface', () => {
    const base: OpeningInput = { reply: false, tour: false, browseFromFile: true, seen: false, welcome: false };

    it('opens the start the first time a file opens in view mode, then nothing', () => {
        expect(openingSurface(base)).toBe('start');
        expect(openingSurface({ ...base, seen: true })).toBe('none');
    });

    it('a valid #tour= goes to its tour without the start', () => {
        expect(openingSurface({ ...base, tour: true })).toBe('none');
    });

    it('a newer data version, a tree saved here already and a reply keep their own dialogs', () => {
        expect(openingSurface({ ...base, newer: true })).toBe('newer');
        expect(openingSurface({ ...base, existing: true })).toBe('existing');
        expect(openingSurface({ ...base, existing: true, reply: true })).toBe('reply');
        expect(openingSurface({ ...base, reply: true })).toBe('reply');
    });

    it('outside view mode the old welcome with a signature, else nothing', () => {
        expect(openingSurface({ ...base, browseFromFile: false, welcome: true })).toBe('welcome');
        expect(openingSurface({ ...base, browseFromFile: false })).toBe('none');
    });
});

describe('tourHashScope', () => {
    const lists = ['l-mlyn', 'l-vojaci'];

    it('takes "all" and a recommended list', () => {
        expect(tourHashScope('#tour=all', lists)).toBe('all');
        expect(tourHashScope('#tour=l-mlyn', lists)).toBe('l-mlyn');
        expect(tourHashScope(`#tour=${encodeURIComponent('l mlýn')}`, ['l mlýn'])).toBe('l mlýn');
    });

    it('an unknown list, no lists, a broken escape or no hash: no tour (the start as without it)', () => {
        expect(tourHashScope('#tour=l-nic', lists)).toBeNull();
        expect(tourHashScope('#tour=all', [])).toBeNull();
        expect(tourHashScope('#tour=%E0%A4%A', lists)).toBeNull();
        expect(tourHashScope('#tour=', lists)).toBeNull();
        expect(tourHashScope('', lists)).toBeNull();
        expect(tourHashScope('#person=kuba', lists)).toBeNull();
    });
});

describe('playHashList (spec 203)', () => {
    it('takes a recommended list; anything else is an ordinary opening', () => {
        expect(playHashList('#play=l-domy', ['l-domy'])).toBe('l-domy');
        expect(playHashList(`#play=${encodeURIComponent('l dům')}`, ['l dům'])).toBe('l dům');
        for (const h of ['#play=l-nic', '#play=all', '#play=', '#play=%E0%A4%A', '#tour=l-domy', '']) expect(playHashList(h, ['l-domy']), h).toBeNull();
        expect(playHashList('#play=l-domy', [])).toBeNull();
    });
});

describe('seen', () => {
    const store = (): Storage & { map: Map<string, string> } => {
        const map = new Map<string, string>();
        return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } } as unknown as Storage & { map: Map<string, string> };
    };
    const refusing = (): Storage => ({
        getItem: () => { throw new Error('SecurityError'); },
        setItem: () => { throw new Error('SecurityError'); },
    }) as unknown as Storage;

    it('is kept per file (exportId), else per address', () => {
        expect(browseStartKey({ exportId: 'exp-9' }, '/dar/strom.html')).toBe('strom.browseStart.exp-9');
        expect(browseStartKey(null, '/dar/strom.html')).toBe('strom.browseStart./dar/strom.html');
        expect(browseStartKey({ exportId: '' }, '/x.html')).toBe('strom.browseStart./x.html');
    });

    it('is written to every store that takes it and read from any: a localStorage write lost over a reload does not show the start again', () => {
        const local = store();
        const session = store();
        expect(readBrowseStartSeen('k', [() => local, () => session])).toBe(false);
        expect(writeBrowseStartSeen('k', [() => local, () => session])).toBe(true);
        expect(local.map.get('k')).toBe('1');
        expect(session.map.get('k')).toBe('1');
        expect(readBrowseStartSeen('k', [() => local, () => session])).toBe(true);
        local.map.clear();
        expect(readBrowseStartSeen('k', [() => local, () => session])).toBe(true);
    });

    it('a refusing localStorage falls back to sessionStorage; both refused: never seen, no throw', () => {
        const session = store();
        expect(writeBrowseStartSeen('k', [refusing, () => session])).toBe(true);
        expect(readBrowseStartSeen('k', [refusing, () => session])).toBe(true);
        const throwing = (): Storage => { throw new Error('SecurityError'); };
        expect(writeBrowseStartSeen('k', [throwing, refusing])).toBe(false);
        expect(readBrowseStartSeen('k', [throwing, refusing])).toBe(false);
    });
});
