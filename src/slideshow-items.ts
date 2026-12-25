/**
 * What the slideshow goes through and in what order (spec 056 §1, §11): the
 * people of a family line, a person's ancestors or descendants, the people on
 * the screen or of a list; houses and photos as their list or the place they
 * were started from gives them. Pure: nothing is drawn and nothing of the
 * tree changes. What a stop says is slideshow-stop.ts.
 */

import type { Attachment, HouseId, PersonId, PhotoRegion, StromData } from './types.js';
import { ancestorSlots, isDescentLink, rodGenerations, type LineageIndex, type RodId } from './lineage.js';
import { inBirthOrder } from './marriage-order.js';
import { listPersonIds, personListsOf } from './person-lists.js';
import type { ListEnv } from './person-lists.js';
import { liveItemList } from './item-list-rules.js';
import { isItemList } from './list-kinds.js';
import { collectHouses, type TreeHouse } from './houses.js';
import { itemListSort, shownFiles, shownHouses, type ItemFile } from './item-lists.js';
import { allMedia, findMedia } from './media.js';
import { peopleOfFile } from './file-people.js';

export type SlideshowKind = 'persons' | 'houses' | 'photos';

export type SlideshowSource =
    | { kind: 'persons'; scope: 'rod'; rodId: RodId }
    | { kind: 'persons'; scope: 'ancestors' | 'descendants'; personId: PersonId }
    | { kind: 'persons'; scope: 'visible' }
    | { kind: 'persons'; scope: 'list'; listId: string }
    /** Handed over by the place it was started from, in its order; `title` names it, `byDate` = that order is by date. */
    | { kind: 'houses' | 'photos'; scope: 'given'; ids: string[]; title: string; byDate?: boolean }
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
    /** The living among the source's people (with 'omit' they are not among `items`); of photos the living they show or belong to (the photos stay). */
    living: number;
    /** The items go by date (photos): cards with the year make sense. */
    byDate?: boolean;
}

/** What the research knows of a file beside the tree's record of it. */
export interface SlideshowFile {
    /** The frames of the picture, instead of the tree's. */
    regions?: PhotoRegion[];
    /** The record of a file the tree does not have. */
    record?: Attachment;
    /** The address of its picture where the tree has none (ARCHIVE_PICTURE). */
    src?: string;
}

/** Files by their id in the show: an attachment's, or archiveFileId() of one only the research has. */
export type SlideshowFiles = Pick<ReadonlyMap<string, SlideshowFile>, 'get'>;

/** The address of a picture only the research has: this and its hash. The show reads it when its turn comes. */
export const ARCHIVE_PICTURE = 'archive:';

export const archiveFileId = (sha: string): string => ARCHIVE_PICTURE + sha;

/** A file of a list with its id in the show (none: its attachment's). */
export interface ShowItemFile extends ItemFile { id?: string }

export interface BuildItemsOptions {
    living: SlideshowLiving;
    /** The living of the tree (livingPersonIds), worked out once for the show. */
    livingIds: ReadonlySet<PersonId>;
    index: LineageIndex;
    /** The people on the screen in the show's order (buildSlideshowStops); for the scope 'visible'. */
    visible?: readonly PersonId[];
    listEnv?: ListEnv;
    houses?: readonly TreeHouse[];
    /** The files a list of files is matched against, `id` = its id in the show; without them the tree's own by their id. */
    files?: readonly ShowItemFile[];
    /** What the research knows of the files. */
    known?: SlideshowFiles;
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
            // As the Lists window has them: the ready-made list is not stored with the tree.
            const list = personListsOf(data).find(l => l.id === source.listId);
            if (!list) return { items, skipped: 0 };
            // People the agent proposed belong to the list as the confirmed ones do.
            for (const id of listPersonIds(opts.index, list, opts.listEnv)) add(id);
            // Only a list of chosen people can name somebody the tree no longer has.
            const chosen = list.dynamic || list.custom?.auto ? [] : list.personIds ?? [];
            return { items, skipped: new Set(chosen.filter(id => !data.persons[id])).size };
        }
    }
}

function houseItems(data: StromData, source: SlideshowSource & { kind: 'houses' | 'photos' }, opts: BuildItemsOptions): Omit<SlideshowItems, 'kind'> {
    const houses = opts.houses ?? collectHouses(data);
    const ids = new Set<HouseId>();
    let skipped = 0;
    if (source.scope === 'given') {
        const known = new Set(houses.map(h => h.id));
        for (const id of source.ids) if (known.has(id)) ids.add(id); else skipped++;
    } else {
        const stored = data.personLists?.find(l => l.id === source.listId);
        if (!stored || !isItemList(stored) || stored.kind !== 'houses') return { items: [], skipped: 0, living: 0 };
        for (const row of shownHouses(data, liveItemList(opts.index, stored, opts.listEnv), [], houses)) if (row.house) ids.add(row.house.id); else skipped++;
    }
    // Who of the living has a record in them: the choice about the living says how they are told.
    const living = new Set<PersonId>();
    for (const h of houses) if (ids.has(h.id)) for (const f of h.facts) if (opts.livingIds.has(f.personId)) living.add(f.personId);
    return { items: [...ids].map(id => ({ id })), skipped, living: living.size };
}

/** A file of the show with what the research knows of it; null for one taken out of the tree or without a picture. */
export function slideshowFile(data: StromData, id: string, known?: SlideshowFiles): Attachment | null {
    const more = known?.get(id);
    const file = findMedia(data, id) ?? more?.record;
    if (!file || file.removed || !file.mimeType.startsWith('image/')) return null;
    const dataUrl = file.dataUrl || more?.src || '';
    return !dataUrl ? null : more ? { ...file, dataUrl, ...(more.regions ? { regions: more.regions } : {}) } : file;
}

function photoItems(data: StromData, source: SlideshowSource & { kind: 'houses' | 'photos' }, opts: BuildItemsOptions): Omit<SlideshowItems, 'kind'> {
    let ids: string[];
    let skipped = 0;
    let byDate = false;
    if (source.scope === 'given') {
        ids = source.ids;
        byDate = !!source.byDate;
    }
    else {
        const stored = data.personLists?.find(l => l.id === source.listId);
        if (!stored || !isItemList(stored) || stored.kind !== 'media') return { items: [], skipped: 0, living: 0 };
        const list = liveItemList(opts.index, stored, opts.listEnv);
        byDate = itemListSort(list) === 'date';
        const files: readonly ShowItemFile[] = opts.files ?? allMedia(data).map(a => ({
            att: a.id, ...(a.original?.sha256 ? { sha: a.original.sha256 } : {}), name: a.title || a.name, ...(a.date ? { date: a.date } : {}),
        }));
        const shown = shownFiles(list, files);
        ids = shown.map(s => s.file.id ?? s.file.att ?? '');
        skipped = (list.media?.length ?? 0) - shown.length;
    }
    const seen = new Set<string>();
    const living = new Set<PersonId>();
    const items: SlideshowItem[] = [];
    for (const id of ids) {
        if (seen.has(id) && id) continue;
        seen.add(id);
        const file = slideshowFile(data, id, opts.known);
        if (!file) { skipped++; continue; }
        const people = peopleOfFile(data, file).filter(p => opts.livingIds.has(p));
        people.forEach(p => living.add(p));
        items.push({ id, ...(people.length ? { living: true } : {}) });
    }
    return { items, skipped, living: living.size, byDate };
}

/** The items of a source in the show's order, with what was left out counted. */
export function buildItems(data: StromData, source: SlideshowSource, opts: BuildItemsOptions): SlideshowItems {
    if (source.kind !== 'persons') {
        return source.kind === 'photos' ? { kind: 'photos', ...photoItems(data, source, opts) }
            : { kind: 'houses', ...houseItems(data, source, opts) };
    }
    const { items, skipped } = personItems(data, source, opts);
    const living = items.reduce((n, item) => n + (item.living ? 1 : 0), 0);
    return { kind: 'persons', items: opts.living === 'omit' && living ? items.filter(i => !i.living) : items, skipped, living };
}
