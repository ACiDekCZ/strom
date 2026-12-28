/**
 * What a gift's app file takes of the research besides the tree (1220): the research's results of the package's
 * houses (their location, story, holders, residents, timeline and look), the pictures of the houses the research
 * keeps, and the history during a life. The gift's app has no research (its bridge is none in view mode), so these
 * go into the file's envelope (`EmbeddedDataEnvelope.giftResearch`) as outputs show them: through
 * houseOutputFilter and houseStoryForOutput, a living person the package protects never named or dated, the
 * locations by the package's switch and a house's own hiding, the pictures only with the photos and by the
 * private pictures' choice. Never: the materials, the originals, the tasks and questions, the research's states of
 * work, its maps and layers.
 *
 * Pure of the DOM; the reading over the bridge is the window's (gift-tree-ui.ts).
 */

import type { HouseId, PersonId, StromData } from './types.js';
import { houseResultDone, type HouseEvent, type HouseHolder, type HouseLookImage, type HouseResearch, type HouseResident } from './house-bridge.js';
import type { HistoryPayload } from './history.js';
import { collectHouses } from './houses.js';
import { houseOutputFilter, housePrivacyContext, houseRowPerson, houseStoryForOutput, houseStoryNamesLiving } from './house-privacy.js';
import { isStoredHousePicture } from './house-stored-pictures.js';
import type { GiftSettings } from './gift-tree.js';

/** The research's part of a gift's app file (EmbeddedDataEnvelope.giftResearch). */
export interface GiftResearchEnvelope {
    /** The research's results of the package's houses, as outputs show them, by the tree's house id. */
    houses?: Record<string, HouseResearch>;
    /** The pictures the research keeps of these houses (at most 800 px): sha (lower case) → data URL. */
    pictures?: Record<string, string>;
    /** The history during a life (spec 166 O3): the research's layer as the package's pages have it. */
    history?: HistoryPayload;
    /** The people the history is never shown for: the living the package protects. */
    historyShielded?: PersonId[];
}

export interface GiftHouseResearchOptions {
    now: Date;
    /** "House location in outputs" (spec 145 T10): false leaves every location out. */
    houseLocations?: boolean;
    /** The stories in which a living person appears (spec 145 T8): left out unless true. */
    houseStoriesLiving?: boolean;
    /** The photos and the web photos of outputs: false, no picture of a house at all. */
    pictures?: boolean;
    /** A picture kept for private use only (spec 145 T15): only with true. */
    privatePictures?: boolean;
    /** The pictures the research keeps, read from it: sha → data URL; one not here goes out as none. */
    stored?: ReadonlyMap<string, string> | null;
    /** The living of the whole tree the package does not show in full (giftShieldedLivingIds): never a holder or resident of a house in the file. */
    shielded?: ReadonlySet<PersonId> | null;
    /**
     * The sender's whole tree: who is living is judged by it (the package's protection may have taken a living
     * person's research id, so that a story naming them would read as of a stranger). None: by `data`.
     */
    whole?: StromData;
}

type HouseRow = HouseHolder | HouseResident;

/** What of a row a reader of an output sees; the rest is the research's work (hypotheses, candidates, who linked it). */
const ROW_FIELDS = ['id', 'name', 'person', 'from', 'to', 'how', 'certainty', 'role', 'sources', 'origin'] as const;
const EVENT_FIELDS = ['id', 'kind', 'date', 'text', 'certainty', 'sources', 'origin'] as const satisfies readonly (keyof HouseEvent)[];

/** `item` with only the `fields` it has. */
function picked<T extends object>(item: T, fields: readonly string[]): T {
    const from = item as Record<string, unknown>;
    return structuredClone(Object.fromEntries(fields.filter(f => from[f] !== undefined).map(f => [f, from[f]]))) as T;
}

/**
 * The research's results of the houses as every part of a gift gets them (its app, pages and book; 1222): no holder
 * or resident who is one of `shielded` – by the research's id or by the row taken into the tree, looked up in the
 * sender's `whole` tree, as the package's own data have neither the ids nor the links of the people they protect –,
 * no working fields of a row, and no story naming a living person of the tree unless the package says so.
 */
export function giftProtectedHouseResearch(research: ReadonlyMap<HouseId, HouseResearch>, opts: {
    whole: StromData; shielded: ReadonlySet<PersonId>; now: Date; houseStoriesLiving?: boolean;
}): Map<HouseId, HouseResearch> {
    const ctx = housePrivacyContext(opts.whole, opts.now);
    const out = new Map<HouseId, HouseResearch>();
    for (const [id, r] of research) {
        const rows = <T extends HouseRow>(list: readonly T[]): T[] => list.filter(item => {
            const person = houseRowPerson(opts.whole, id, ctx, item);
            return !person || !opts.shielded.has(person);
        }).map(item => picked(item, ROW_FIELDS));
        const { story, ...rest } = r;
        const storyOut = story && (opts.houseStoriesLiving || !houseStoryNamesLiving(r, ctx)) ? { story } : {};
        out.set(id, { ...rest, holders: rows(r.holders ?? []), residents: rows(r.residents ?? []), ...storyOut });
    }
    return out;
}

const withoutYears = <T extends HouseRow>(item: T): T => {
    const { from: _f, to: _t, ...rest } = item;
    return rest as T;
};

/**
 * The research's results of the houses of a package's protected data, as the gift's app file may carry them; the
 * pictures they show from the research's files beside. Houses without a result, and results with nothing left to
 * show, are not in it.
 */
export function giftHouseResearchSnapshot(data: StromData, research: ReadonlyMap<HouseId, HouseResearch> | null | undefined,
    opts: GiftHouseResearchOptions): Pick<GiftResearchEnvelope, 'houses' | 'pictures'> {
    if (!research?.size) return {};
    const whole = opts.whole ?? data;
    const ctx = housePrivacyContext(whole, opts.now);
    const clean = giftProtectedHouseResearch(research, {
        whole, shielded: opts.shielded ?? new Set(), now: opts.now, ...(opts.houseStoriesLiving ? { houseStoriesLiving: true } : {}),
    });
    const houses: Record<string, HouseResearch> = {};
    const pictures: Record<string, string> = {};
    const stored = new Map([...(opts.stored ?? new Map<string, string>())].map(([k, v]) => [k.toLowerCase(), v]));
    for (const house of collectHouses(data)) {
        const r = clean.get(house.id);
        if (!r) continue;
        const out = houseOutputFilter(house, r, data, opts.now, ctx, opts.houseLocations === false ? { location: false } : {});
        const keep = <T extends HouseRow>(list: { item: T; noYears: boolean }[]): T[] => list.map(h => h.noYears ? withoutYears(h.item) : h.item);
        const story = houseStoryForOutput(r);
        const image = (im: HouseLookImage): HouseLookImage | null => {
            if (opts.pictures === false) return null;
            if (im.private && !opts.privatePictures) return null;
            if (isStoredHousePicture(im)) {
                const url = stored.get(im.sha.toLowerCase());
                if (!url) return null;
                pictures[im.sha.toLowerCase()] = url;
            } else if (!im.url) return null;
            return { ...im };
        };
        const images = (r.look?.images ?? []).map(image).filter((im): im is HouseLookImage => !!im);
        const look = r.look && (r.look.text || images.length) ? { ...r.look, images } : undefined;
        // The location only as the output shows it: the package's switch and the house's own hiding (privacy.ts).
        const location = out.location && r.location ? { ...r.location } : undefined;
        const timeline = out.timeline.map(e => picked(e, EVENT_FIELDS));
        const holders = keep(out.holders);
        const residents = keep(out.residents);
        if (!location && !timeline.length && !holders.length && !residents.length && !look && !story) continue;
        houses[house.id] = {
            key: r.key, place: structuredClone(r.place), house: r.house,
            ...(r.name ? { name: r.name } : {}),
            state: houseResultDone(r) ? 'done' : 'none',
            persons: [], numbers: structuredClone(r.numbers ?? []),
            ...(location ? { location } : {}),
            timeline, holders, residents,
            ...(look ? { look } : {}),
            maps: [], passed: [], manual: [], unknown: [], archiveOnly: [], materials: [], sensitive: [], same: [],
            // The story as outputs print it (a draft as the story, a waiting version never), no task of it.
            ...(story ? { story: { ...structuredClone(story), status: 'final' as const } } : {}),
        };
    }
    return {
        ...(Object.keys(houses).length ? { houses } : {}),
        ...(Object.keys(pictures).length ? { pictures } : {}),
    };
}

/** The history layer as a gift's app file carries it: the events and places, none of the research's own bookkeeping. */
export function giftHistoryPayload(payload: HistoryPayload): HistoryPayload {
    const { suggest: _s, deleted: _d, rev: _r, ...rest } = payload;
    return structuredClone(rest);
}

/** What a gift's package chose that its app's research part follows. */
export interface GiftAppResearchOptions {
    now: Date;
    settings: Pick<GiftSettings, 'houseLocations' | 'houseStoriesLiving' | 'privatePictures'>;
    /** The photos and the web photos of outputs, both on. */
    webPhotos: boolean;
    /** The research's history layer read for the package; none: no history in the file. */
    history: HistoryPayload | null;
    /** The living of the whole tree the package does not show in full (giftShieldedLivingIds). */
    shielded: ReadonlySet<PersonId>;
    /** The sender's whole tree (who is living, GiftHouseResearchOptions.whole). */
    whole?: StromData;
}

/** The research's part of a gift's app file (EmbeddedDataEnvelope.giftResearch); empty when it has nothing of it. */
export function giftAppResearch(data: StromData, research: ReadonlyMap<HouseId, HouseResearch> | null | undefined,
    stored: ReadonlyMap<string, string> | null | undefined, opts: GiftAppResearchOptions): GiftResearchEnvelope {
    const houses = giftHouseResearchSnapshot(data, research, {
        now: opts.now,
        ...(opts.settings.houseLocations === false ? { houseLocations: false } : {}),
        ...(opts.settings.houseStoriesLiving ? { houseStoriesLiving: true } : {}),
        pictures: opts.webPhotos,
        ...(opts.settings.privatePictures ? { privatePictures: true } : {}),
        stored: stored ?? null,
        shielded: opts.shielded,
        ...(opts.whole ? { whole: opts.whole } : {}),
    });
    const shielded = [...opts.shielded].filter(id => !!data.persons[id]);
    return {
        ...houses,
        ...(opts.history ? { history: giftHistoryPayload(opts.history), ...(shielded.length ? { historyShielded: shielded } : {}) } : {}),
    };
}
