/**
 * The research's results in a gift's app file (1220, drobnosti 20 Dec 2026): the app has no research, so its file
 * carries the houses' results as outputs show them (location by the package's switch and a house's own hiding; the
 * timeline, holders and residents through houseOutputFilter, a living person the package protects never named; the
 * story by "Stories of houses with living people"; the pictures with the photos, a private one by its choice), and
 * the history during a life with the living it protects listed apart. Never the materials, tasks or the research's
 * states. Fictional houses (helpers/house-book-fixture.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HouseId, PersonId, StromData } from '../types.js';
import type { HouseResearch } from '../house-bridge.js';
import type { HistoryPayload } from '../history.js';
import { defaultGiftFan, defaultGiftParts, defaultGiftPrivacy, type GiftSettings } from '../gift-tree.js';
import { buildGiftPackage, type GiftPackageEnv } from '../gift-package.js';
import type { GiftResearchEnvelope } from '../gift-house-research.js';
import { HOUSE_ID, HOUSE_NOW, LIVING_NAME, SENSITIVE_TEXT, houseResearch, houseTree } from './helpers/house-book-fixture.js';

const SHA = 'ab'.repeat(32);
const STORED = 'data:image/png;base64,STOREDPIC';
const STORY = 'The farm on the green was founded by Svatobor.';

function research(): HouseResearch {
    const r = houseResearch();
    r.story = { status: 'final', text: STORY, facts: [], sources: [], people: [{ id: 'P0001', died: true }, { id: 'P0005', died: false }] };
    r.look = {
        text: 'A brick farmhouse with a gable roof.',
        images: [
            { file: 'I0001', sha: SHA, house: true, taken: true },
            { url: 'https://example.invalid/private.jpg', private: true },
        ],
    };
    r.materials = [{ id: 'M0001', name: 'Land register extract.pdf' } as never];
    r.task = 'T0042';
    return r;
}

function settings(extra: Partial<GiftSettings> = {}): GiftSettings {
    return {
        cut: { recipients: ['lubor' as PersonId], depth: 'all', branches: {} }, privacy: defaultGiftPrivacy(),
        parts: { ...defaultGiftParts(), app: true, pages: false, book: false, fan: false, gedcom: false },
        photos: true, fan: defaultGiftFan(), cards: 'detailed',
        letter: { lang: 'en', motif: 'none', salutation: 'Dear', message: 'For [name].', signature: 'Aunt', date: '2026-12-20' },
        ...extra,
    };
}

const HISTORY: HistoryPayload = {
    state: { on: true, search: 'none' } as HistoryPayload['state'], events: [], places: {}, hidden: [], cachedAt: '2026-11-01',
    suggest: ['somewhere'], deleted: [], rev: 'r7',
};

async function appResearch(s: GiftSettings, env: Partial<GiftPackageEnv> = {}, data: StromData = houseTree(),
    r: HouseResearch | null = research()): Promise<GiftResearchEnvelope | undefined> {
    let got: GiftResearchEnvelope | undefined;
    await buildGiftPackage({
        data, settings: s, treeName: 'Prouzal',
        env: {
            now: HOUSE_NOW, pause: async () => {},
            app: async (_d, o) => { got = o.giftResearch; return new Blob(['<html></html>']); },
            cover: () => '<html></html>',
            houseResearch: async () => (r ? new Map([[HOUSE_ID as HouseId, r]]) : null),
            houseStoredPictures: async () => new Map([[SHA, STORED]]),
            ...env,
        },
    });
    return got;
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(HOUSE_NOW); });
afterEach(() => { vi.useRealTimers(); });

describe('the houses\' research in the gift\'s app file (1220)', () => {
    it('as outputs show it: the location, the timeline, holders and residents filtered; nothing of the research\'s work', async () => {
        const g = await appResearch(settings());
        const h = g!.houses![HOUSE_ID]!;
        expect(h.location).toMatchObject({ lat: 49.51, lon: 15.21 });
        expect(h.timeline.map(e => e.id)).toEqual(['e1', 'e2', 'e11']);
        expect(h.holders.map(x => x.id)).toEqual(['h1', 'h2', 'h3']);
        // A holder of the last ~100 years: named, without years.
        expect(h.holders.find(x => x.id === 'h3')).not.toHaveProperty('from');
        expect(h.residents.map(x => x.id)).toEqual(['r1']);
        expect(h.materials).toEqual([]);
        expect(h.task).toBeUndefined();
        expect(h.persons).toEqual([]);
        expect(h.sensitive).toEqual([]);
        const text = JSON.stringify(g);
        for (const never of [LIVING_NAME, SENSITIVE_TEXT, 'Kvido', 'Land register', 'T0042']) expect(text.includes(never), never).toBe(false);
    });

    it('the locations by the package\'s switch and by a house\'s own hiding', async () => {
        expect((await appResearch(settings({ houseLocations: false })))!.houses![HOUSE_ID]!.location).toBeUndefined();
        const hidden = houseTree();
        hidden.houses![HOUSE_ID as HouseId] = { ...hidden.houses![HOUSE_ID as HouseId], hideLocation: true };
        expect((await appResearch(settings(), {}, hidden))!.houses![HOUSE_ID]!.location).toBeUndefined();
        // A house the tree has no location of: the research's alone, then on the map.
        const own = houseTree();
        delete own.houses![HOUSE_ID as HouseId]!.location;
        expect((await appResearch(settings(), {}, own))!.houses![HOUSE_ID]!.location).toMatchObject({ lat: 49.51 });
    });

    it('a story naming a living person only with "Stories of houses with living people"', async () => {
        expect((await appResearch(settings()))!.houses![HOUSE_ID]!.story).toBeUndefined();
        const on = (await appResearch(settings({ houseStoriesLiving: true })))!.houses![HOUSE_ID]!.story;
        expect(on).toMatchObject({ status: 'final', text: STORY });
    });

    it('the pictures: the research\'s kept one with the photos, a private one only by its choice; none without photos', async () => {
        const g = (await appResearch(settings()))!;
        expect(g.houses![HOUSE_ID]!.look!.images).toEqual([{ file: 'I0001', sha: SHA, house: true, taken: true }]);
        expect(g.pictures).toEqual({ [SHA]: STORED });
        const priv = (await appResearch(settings({ privatePictures: true })))!;
        expect(priv.houses![HOUSE_ID]!.look!.images).toHaveLength(2);
        const none = (await appResearch(settings({ photos: false })))!;
        expect(none.houses![HOUSE_ID]!.look!.images).toEqual([]);
        expect(none.pictures).toBeUndefined();
        // A kept picture that did not come from the research: not in the file.
        const missing = (await appResearch(settings(), { houseStoredPictures: async () => new Map() }))!;
        expect(missing.houses![HOUSE_ID]!.look!.images).toEqual([]);
    });

    it('the history during a life, without the research\'s bookkeeping, the living the package protects listed apart', async () => {
        const g = (await appResearch(settings(), { history: { payload: HISTORY } }))!;
        expect(g.history).toEqual({ state: HISTORY.state, events: [], places: {}, hidden: [], cachedAt: '2026-11-01' });
        expect(g.historyShielded).toContain('bohuslava');
        expect(g.historyShielded).not.toContain('lubor');
    });

    it('nothing read from the research (it does not run): no research part in the file', async () => {
        expect(await appResearch(settings(), {}, houseTree(), null)).toBeUndefined();
    });
});
