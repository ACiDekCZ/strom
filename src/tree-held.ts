/**
 * What the windows ask again and again of the whole open tree (its houses, the spellings of its places, the check of
 * their locations, the years people can be born at the latest), worked out once per state of the tree
 * (DataManager.derived) and shared: a caller never changes it.
 */
import { DataManager } from './data.js';
import { collectHouses, collectHousesSteps, houseContext, houseContextSteps, type HouseContext, type TreeHouse } from './houses.js';
import { checkFacts, checkPlaces, liveCheckKey, type CheckFinding, type FactIndex } from './place-check.js';
import { buildLineages, rodLabels, type LineageIndex, type RodId } from './lineage.js';
import { treeHouseIndex, treeHouseIndexSteps, type TreeHouseIndex } from './person-houses.js';
import { mapSpellingPlaces } from './place-groups.js';
import { placeYearSpans } from './places-dialog.js';
import { collectPlaces, knownStreets, knownStreetsSteps, type PlaceUsage } from './places.js';
import { inferBirthUpperBounds, type PrivacyMode } from './privacy.js';
import type { BridgePlaces } from './places-bridge.js';
import { protectPersonPageTreeSteps, type ProtectedPersonPageTree } from './person-page.js';
import { runToEnd } from './steps.js';
import { paintPause } from './ui/in-parts.js';
import type { KnownStreets } from './streets.js';
import type { Language } from './strings.js';
import type { StromData } from './types.js';

export const treeHouses = (): readonly TreeHouse[] => DataManager.derived('houses', '', collectHouses);

/** The houses of a tree; the open one's are worked out once per its state. */
export const treeHousesOf = (data: StromData): readonly TreeHouse[] => DataManager.holds(data) ? treeHouses() : collectHouses(data);

/** houseContext of a tree; the open one's is worked out once per its state. */
export const houseContextOf = (data: StromData): HouseContext => DataManager.holds(data) ? treeHouseContext() : houseContext(data);

export const treeHouseContext = (): HouseContext => DataManager.derived('house-context', '', houseContext);

/** The house of every address the open tree writes. */
export const treeAddresses = (): TreeHouseIndex =>
    DataManager.derived('house-index', '', data => treeHouseIndex(data, { houses: treeHouses(), context: treeHouseContext }));

/** The lineages of a tree; the open one's are worked out once per its state. */
export const lineagesOf = (data: StromData): LineageIndex => DataManager.holds(data) ? DataManager.getLineageIndex() : buildLineages(data);

/** The lineages of a tree and the name of each, held as `lineagesOf`. */
export function namedLineagesOf(data: StromData): { index: LineageIndex; labels: Map<RodId, string> } {
    const index = lineagesOf(data);
    return { index, labels: DataManager.holds(data) ? DataManager.derived('rod-labels', '', () => rodLabels(index)) : rodLabels(index) };
}

type Steps = (data: StromData) => Generator<unknown, unknown, void>;

/** What the pages of people are protected for: each of these changed gives another protected tree. */
export interface PagesAsked {
    mode: PrivacyMode;
    lang: Language;
    now: Date;
    /** The open tree as its pages show it while images are on their way (imageLoads.view) and its mark (viewMark). */
    view: StromData;
    viewMark: string;
}
const pagesKey = (a: PagesAsked): string => [a.mode, a.lang, a.now.toDateString(), a.viewMark].join(' ');
const pagesSteps = (a: PagesAsked) => function* (data: StromData): Generator<void, ProtectedPersonPageTree, void> {
    return yield* protectPersonPageTreeSteps(a.view, a.mode, a.now, a.lang, a.view === data ? DataManager.getLineageIndex() : undefined);
};
const PAGES_SLOT = 'person-page-tree';

/**
 * The open tree protected for the pages of its people (protectPersonPageTree): one is held, for the tree as it is
 * now and for what was last asked for; any change of the tree, of the protection, the language, the day or the
 * images waited for makes it anew.
 */
export const treeForPersonPages = (a: PagesAsked): ProtectedPersonPageTree =>
    DataManager.derived(PAGES_SLOT, pagesKey(a), data => runToEnd(pagesSteps(a)(data)));

/** Can a page be drawn at once (a small tree, or one protected already)? */
export const personPagesHeld = (a: PagesAsked): boolean => isSmall() || DataManager.derivedHeld(PAGES_SLOT, pagesKey(a));

/** What a page's map of the path to the ancestors reads of the open tree (mapPathLocate). */
const pageParts: readonly [string, Steps][] = [
    ['places', function* (data) { yield; return collectPlaces(data); }],
    ['known-streets', knownStreetsSteps],
];

/** Protect it in parts while `wanted`; false when it was not finished (the tree changed meanwhile, or nobody waits). */
export async function readPersonPages(a: PagesAsked, wanted: () => boolean): Promise<boolean> {
    await paintPause();
    if (a.view === DataManager.getData() && !await DataManager.lineageIndexAhead(wanted)) return false;
    for (const [slot, steps] of pageParts) {
        if (!wanted() || !await DataManager.deriveInParts(slot, '', steps, wanted)) return false;
    }
    return wanted() && DataManager.deriveInParts(PAGES_SLOT, pagesKey(a), function* (data) {
        const prot = yield* pagesSteps(a)(data);
        prot.houseIndex ??= yield* treeHouseIndexSteps(prot.tree);
        return prot;
    }, wanted);
}

/** inferBirthUpperBounds of the open tree. */
export const treeBirthBounds = (): Map<string, number> => DataManager.derived('birth-bounds', '', inferBirthUpperBounds);

/** Every place of the open tree with its use, every kind and everybody. */
export const treePlaces = (): ReadonlyMap<string, PlaceUsage> => DataManager.derived('places', '', data => collectPlaces(data));

export const treeStreets = (): KnownStreets => DataManager.derived('known-streets', '', knownStreets);

/** The spelling of a place joined to another one on the map → that place's key (mapSpellingPlaces over the whole tree). */
export const treeSpellings = (): ReadonlyMap<string, string> => DataManager.derived('place-spellings', '', spellingsOf);

function spellingsOf(data: StromData): ReadonlyMap<string, string> {
    if (!data.placeRefs && !data.placeAliases) return new Map();
    const entries = [...collectPlaces(data)].map(([key, usage]) => ({ key, usage, geo: data.places?.[key] }));
    return mapSpellingPlaces(data, entries, knownStreets(data)).keyOf;
}

const placeFacts = (): FactIndex => DataManager.derived('place-facts', '', checkFacts);

/** checkPlaces for these places: each is checked once per state of the tree and of what the research says of it. */
export function treePlaceChecks(keys: Iterable<string>, live: BridgePlaces | null): ReadonlyMap<string, CheckFinding[]> {
    const held = DataManager.derived('place-checks', liveCheckKey(live), () => ({ asked: new Set<string>(), found: new Map<string, CheckFinding[]>() }));
    const data = DataManager.getData();
    const missing = [...new Set(keys)].filter(k => !held.asked.has(k) && data.places?.[k]);
    if (missing.length) {
        for (const [k, found] of checkPlaces(data, { keys: missing, live, facts: placeFacts() })) held.found.set(k, found);
        for (const k of missing) held.asked.add(k);
    }
    return held.found;
}

/** A tree of fewer people is read at once. */
export const READ_IN_PARTS_FROM = 3000;

/** What the lineage and the houses in a person's header need. */
const headerParts: readonly [string, Steps][] = [
    ['rod-labels', function* () { yield; return rodLabels(DataManager.getLineageIndex()); }],
    ['house-context', houseContextSteps],
    ['houses', collectHousesSteps],
    ['house-index', data => treeHouseIndexSteps(data, { houses: treeHouses(), context: treeHouseContext })],
];
const timelineParts: readonly [string, Steps][] = [
    ['house-context', houseContextSteps],
    ['houses', collectHousesSteps],
    ['place-spellings', function* (data) { yield; return spellingsOf(data); }],
    ['place-facts', function* (data) { yield; return checkFacts(data); }],
];

/** The open tree is small: what its windows read of the whole of it is read at once. */
export const isSmall = (): boolean => Object.keys(DataManager.getData().persons).length < READ_IN_PARTS_FROM;
const held = (parts: readonly [string, Steps][]): boolean => parts.every(([slot]) => DataManager.derivedHeld(slot, ''));

/** Can a person's header name their lineage and houses at once (a small tree, or one read already)? */
export const personHeaderHeld = (): boolean => isSmall() || (DataManager.lineageIndexHeld() && held(headerParts));

/** Can a person's timeline name its houses and its places' states at once? */
export const timelineHeld = (): boolean => isSmall() || held(timelineParts);

/** What the Places dialog reads of the whole tree. */
const placesParts: readonly [string, Steps][] = [
    ...pageParts,
    ['house-context', houseContextSteps],
    ['houses', collectHousesSteps],
    ['place-facts', function* (data) { yield; return checkFacts(data); }],
    ['place-years', function* (data) { yield; return placeYearSpans(data); }],
];

/** placeYearSpans of the open tree. */
export const treePlaceYears = (): ReadonlyMap<string, [number, number]> => DataManager.derived('place-years', '', placeYearSpans);

/** Can the Places dialog be drawn at once (a small tree, or one read already)? */
export const placesHeld = (): boolean => isSmall() || held(placesParts);

/** Read it in parts while `wanted`; false when the dialog is not to be drawn for it (closed, or the tree changed). */
export const readPlaces = (wanted: () => boolean): Promise<boolean> => readParts(placesParts, false, wanted);

/** One reading at a time: the header and the timeline of one window ask for the same houses. */
let reading: Promise<unknown> = Promise.resolve();

function readParts(parts: readonly [string, Steps][], lineages: boolean, wanted: () => boolean): Promise<boolean> {
    const read = async (): Promise<boolean> => {
        await paintPause();
        if (!wanted() || (lineages && !await DataManager.lineageIndexAhead(wanted))) return false;
        for (const [slot, steps] of parts) {
            if (!wanted() || !await DataManager.deriveInParts(slot, '', steps, wanted)) return false;
        }
        return wanted();
    };
    const mine = reading.then(read, read);
    reading = mine;
    return mine;
}

/** Read what a person's header needs, in parts, while `wanted` (its window is open); false when it is not to be drawn again. */
export const readPersonHeader = (wanted: () => boolean): Promise<boolean> => readParts(headerParts, true, wanted);

/** The same for the timeline. */
export const readTimeline = (wanted: () => boolean): Promise<boolean> => readParts(timelineParts, false, wanted);
