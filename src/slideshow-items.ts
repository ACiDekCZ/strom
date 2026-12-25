/**
 * What the slideshow goes through and in what order (spec 056 §1, §11): the
 * people of a family line, a person's ancestors or descendants, the people on
 * the screen or of a list; houses and photos as their list or the place they
 * were started from gives them. Pure: nothing is drawn and nothing of the
 * tree changes. What a stop says is slideshow-stop.ts.
 */

import type { HouseId, PersonId, StromData } from './types.js';
import { ancestorSlots, isDescentLink, rodGenerations, type LineageIndex, type RodId } from './lineage.js';
import { inBirthOrder } from './marriage-order.js';
import { listPersonIds, proposedSet } from './person-lists.js';
import type { ListEnv } from './person-lists.js';
import { isItemList, isPeopleList } from './list-kinds.js';
import { collectHouses, type TreeHouse } from './houses.js';
import { shownFiles, shownHouses, type ItemFile } from './item-lists.js';
import { allMedia, findMedia } from './media.js';

export type SlideshowKind = 'persons' | 'houses' | 'photos';

export type SlideshowSource =
    | { kind: 'persons'; scope: 'rod'; rodId: RodId }
    | { kind: 'persons'; scope: 'ancestors' | 'descendants'; personId: PersonId }
    | { kind: 'persons'; scope: 'visible' }
    | { kind: 'persons'; scope: 'list'; listId: string }
    /** Handed over by the place it was started from, in its order; `title` names it. */
    | { kind: 'houses' | 'photos'; scope: 'given'; ids: string[]; title: string }
    | { kind: 'houses' | 'photos'; scope: 'list'; listId: string };

/** What is shown of living people: everything, the name and the photo, or nothing (left out). */
export type SlideshowLiving = 'full' | 'nameAndPhoto' | 'omit';

/** A person's generation within the scope: `n` from 1 in a family line, from 0 (the person) up or down from a person. */
export interface SlideshowGeneration { of: 'rod' | 'ancestors' | 'descendants'; n: number }

export interface SlideshowItem {
    /** The person's, the house's or the file's id. */
    id: string;
    living?: boolean;
    generation?: SlideshowGeneration;
}

export interface SlideshowItems {
    kind: SlideshowKind;
    items: SlideshowItem[];
    /** Items of the source that cannot be shown: no longer in the tree, a file without a picture. */
    skipped: number;
    /** The living among the source's people (with 'omit' they are not among `items`). */
    living: number;
}

export interface BuildItemsOptions {
    living: SlideshowLiving;
    /** The living of the tree (livingPersonIds), worked out once for the show. */
    livingIds: ReadonlySet<PersonId>;
    index: LineageIndex;
    /** The people on the screen in the show's order (buildSlideshowStops); for the scope 'visible'. */
    visible?: readonly PersonId[];
    listEnv?: ListEnv;
    houses?: readonly TreeHouse[];
    /** The files a list of files is matched against; without them the tree's own by their id. */
    files?: readonly ItemFile[];
}

const real = (data: StromData, id: PersonId): boolean => !!data.persons[id] && !data.persons[id].isPlaceholder;

/** The person, the children, the grandchildren…; brothers and sisters by birth, those without a year last. */
function descendantGenerations(data: StromData, personId: PersonId): PersonId[][] {
    if (!data.persons[personId]) return [];
    const seen = new Set<PersonId>([personId]);
    const out: PersonId[][] = [];
    for (let row: PersonId[] = [personId]; row.length;) {
        out.push(row);
        const next: PersonId[] = [];
        for (const id of row) {
            const children = data.persons[id].childIds.filter(c => data.persons[c] && isDescentLink(data.persons[c], id));
            for (const c of inBirthOrder(data, children)) {
                if (seen.has(c)) continue;
                seen.add(c);
                next.push(c);
            }
        }
        row = next;
    }
    return out;
}

/** The people of a source in the show's order (before the living are left out), each once. */
function personItems(data: StromData, source: SlideshowSource & { kind: 'persons' }, opts: BuildItemsOptions): { items: SlideshowItem[]; skipped: number } {
    const items: SlideshowItem[] = [];
    const seen = new Set<PersonId>();
    const add = (id: PersonId, generation?: SlideshowGeneration): void => {
        if (seen.has(id) || !real(data, id)) return;
        seen.add(id);
        items.push({ id, ...(opts.livingIds.has(id) ? { living: true } : {}), ...(generation ? { generation } : {}) });
    };
    switch (source.scope) {
        case 'rod':
            rodGenerations(opts.index, source.rodId).forEach((ids, g) => ids.forEach(id => add(id, { of: 'rod', n: g + 1 })));
            return { items, skipped: 0 };
        case 'ancestors':
            ancestorSlots(data, source.personId).forEach((slots, g) => [...slots].sort((a, b) => a.k - b.k)
                .forEach(slot => add(slot.id, { of: 'ancestors', n: g })));
            return { items, skipped: 0 };
        case 'descendants':
            descendantGenerations(data, source.personId).forEach((ids, g) => ids.forEach(id => add(id, { of: 'descendants', n: g })));
            return { items, skipped: 0 };
        case 'visible':
            (opts.visible ?? []).forEach(id => add(id));
            return { items, skipped: 0 };
        case 'list': {
            const list = data.personLists?.find(l => l.id === source.listId);
            if (!list || !isPeopleList(list)) return { items, skipped: 0 };
            const proposed = proposedSet(list);
            for (const id of listPersonIds(opts.index, list, opts.listEnv)) if (!proposed.has(id)) add(id);
            // Only a list of chosen people can name somebody the tree no longer has.
            const chosen = list.dynamic || list.custom?.auto ? [] : list.personIds ?? [];
            return { items, skipped: new Set(chosen.filter(id => !data.persons[id] && !proposed.has(id))).size };
        }
    }
}

function houseItems(data: StromData, source: SlideshowSource & { kind: 'houses' | 'photos' }, opts: BuildItemsOptions): { items: SlideshowItem[]; skipped: number } {
    const houses = opts.houses ?? collectHouses(data);
    const ids = new Set<HouseId>();
    let skipped = 0;
    if (source.scope === 'given') {
        const known = new Set(houses.map(h => h.id));
        for (const id of source.ids) if (known.has(id)) ids.add(id); else skipped++;
    } else {
        const list = data.personLists?.find(l => l.id === source.listId);
        if (!list || !isItemList(list) || list.kind !== 'houses') return { items: [], skipped: 0 };
        for (const row of shownHouses(data, list, [], houses)) if (row.house) ids.add(row.house.id); else skipped++;
    }
    return { items: [...ids].map(id => ({ id })), skipped };
}

/** Whether a file has a picture the show can put on the screen (a PDF or an original kept only by the research has none). */
export function isShownPicture(data: StromData, id: string): boolean {
    const file = findMedia(data, id);
    return !!file && !file.removed && file.mimeType.startsWith('image/') && !!file.dataUrl;
}

function photoItems(data: StromData, source: SlideshowSource & { kind: 'houses' | 'photos' }, opts: BuildItemsOptions): { items: SlideshowItem[]; skipped: number } {
    let ids: string[];
    let skipped = 0;
    if (source.scope === 'given') ids = source.ids;
    else {
        const list = data.personLists?.find(l => l.id === source.listId);
        if (!list || !isItemList(list) || list.kind !== 'media') return { items: [], skipped: 0 };
        const files: readonly ItemFile[] = opts.files ?? allMedia(data).map(a => ({
            att: a.id, ...(a.original?.sha256 ? { sha: a.original.sha256 } : {}), name: a.title || a.name, ...(a.date ? { date: a.date } : {}),
        }));
        const shown = shownFiles(list, files);
        ids = shown.map(s => s.file.att ?? '');
        skipped = (list.media?.length ?? 0) - shown.length;
    }
    const seen = new Set<string>();
    const items: SlideshowItem[] = [];
    for (const id of ids) {
        if (seen.has(id) && id) continue;
        seen.add(id);
        if (isShownPicture(data, id)) items.push({ id });
        else skipped++;
    }
    return { items, skipped };
}

/** The items of a source in the show's order, with what was left out counted. */
export function buildItems(data: StromData, source: SlideshowSource, opts: BuildItemsOptions): SlideshowItems {
    if (source.kind !== 'persons') {
        const built = source.kind === 'houses' ? houseItems(data, source, opts) : photoItems(data, source, opts);
        return { kind: source.kind, ...built, living: 0 };
    }
    const { items, skipped } = personItems(data, source, opts);
    const living = items.reduce((n, item) => n + (item.living ? 1 : 0), 0);
    return { kind: 'persons', items: opts.living === 'omit' && living ? items.filter(i => !i.living) : items, skipped, living };
}
