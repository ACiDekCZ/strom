/**
 * The files the rules of lists of materials work with (spec 202), made of the items of the Materials window, so a
 * condition takes what the window's filter of the same name takes. Metadata only: no image is read here. Who tells the
 * rules the files of a tree is `setMediaFilesSource` (item-list-rules-media.ts).
 */

import type { HouseId, Person } from './types.js';
import type { MediaFacts, RuleFile } from './item-list-rules-media.js';
import { dateSortKey, parseFlexDate } from './dates.js';
import { parseGedcomDate } from './gedcom-date-read.js';
import { itemKindFilter, itemWithoutPerson } from './materials-overview.js';
import { mediaPersonIds } from './media.js';
import { materialSearchText, type MaterialItem } from './materials.js';
import { researchPersonRef } from './research-link.js';

const flexOf = (date: string | undefined): string | undefined => (!date ? undefined : (parseFlexDate(date) ? date : parseGedcomDate(date)) || undefined);

/** What a file is ordered by: its date as an ISO-like text, none when it cannot be read. */
export function materialSortDate(date: string | undefined): string | undefined {
    const flex = flexOf(date);
    return (flex && dateSortKey(flex)) || undefined;
}

/** One item of the Materials window as the rules see it. */
export function ruleFileOf(item: MaterialItem): RuleFile {
    const sha = (item.file?.sha ?? item.attachment?.original?.sha256)?.toLowerCase();
    const flex = flexOf(item.date), date = materialSortDate(item.date);
    return {
        id: item.key, name: item.title, text: materialSearchText(item),
        ...(sha ? { sha } : {}), ...(item.attachment ? { att: item.attachment.id } : {}), ...(item.file ? { file: item.file.id } : {}),
        ...(flex ? { flex } : {}), ...(date ? { date } : {}), ...(item.hidden ? { hidden: true } : {}),
        people: item.persons, inTree: item.attachment?.places?.length ? mediaPersonIds({ places: item.attachment.places }) : [],
        noPerson: itemWithoutPerson(item), houses: (item.file?.houses ?? []).map(h => h.key), kind: itemKindFilter(item),
        ...(item.batch ? { batch: item.batch.id } : {}), ...(item.at ? { at: item.at } : {}),
    };
}

/**
 * The facts of these items. `archive`: beside a research, whose people go by their number (REFN) and which has batches;
 * without one people go by the tree's id. The newest batch is first. `houseKeys`: MediaFacts.houseKeys.
 */
export function mediaFactsOf(items: readonly MaterialItem[], more: { archive: boolean; batches?: readonly { id: string; name: string; at?: string }[]; houseKeys?: ReadonlyMap<HouseId, string> | null }): Omit<MediaFacts, 'key'> {
    const time = (b: { at?: string }): number => Date.parse(b.at ?? '') || 0;
    return {
        files: items.map(ruleFileOf),
        batches: new Map([...(more.archive ? more.batches ?? [] : [])].sort((a, b) => time(b) - time(a)).map(b => [b.id, b.name])),
        houseKeys: more.houseKeys === undefined ? new Map() : more.houseKeys,
        personKey: more.archive ? (p: Person) => researchPersonRef(p.refn) || null : (p: Person) => p.id,
    };
}

/** What the facts say, as one text: the same text = the rules give the same. */
export function mediaFactsText(facts: Omit<MediaFacts, 'key'>, archive: boolean): string {
    return JSON.stringify([archive, facts.files, [...facts.batches], facts.houseKeys && [...facts.houseKeys]]);
}
