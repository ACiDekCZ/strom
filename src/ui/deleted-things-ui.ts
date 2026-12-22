/**
 * Things deleted in the tree, in words (src/deleted-things.ts): under a row
 * of "What will be sent", what was said of a house or a list taken off, and
 * what loading the research's version brings back.
 */

import { strings } from '../strings.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { formatFlexDate } from '../dates.js';
import type { StromData, TreeId } from '../types.js';
import type { DeletedField, DeletedThing } from '../deleted-things.js';
import type { ToldDifference } from '../files-told.js';
import { listDisplayName } from '../person-lists.js';
import { SYNC_DELETED_FEATURE } from '../research-link.js';
import { featuresOf } from './surname-suggest-ui.js';

/** A value longer than this is cut. */
const VALUE_SHOWN = 40;
/** At most this many things on a row, then "+ N more". */
const THINGS_SHOWN = 4;
/** Long texts: named, their words left out. */
const TEXTS: ReadonlySet<DeletedField> = new Set(['notes', 'question', 'story', 'eventNote', 'participantNote', 'coupleNote', 'attachmentNote', 'sourceNote', 'sourceTranscript', 'sourceUrl']);

/** Does the research of this tree (the open one when none is given) take over what is deleted here (bridge feature `sync.deleted`)? */
export function deletionsTakenByResearch(treeId?: string | null): boolean {
    const id = treeId ?? DataManager.getCurrentTreeId();
    const rid = id ? TreeManager.getTreeMetadata(id as TreeId)?.research?.id?.toLowerCase() : undefined;
    return !!rid && featuresOf(rid).includes(SYNC_DELETED_FEATURE);
}

const own = (map: object, key: string): string => Object.prototype.hasOwnProperty.call(map, key) ? (map as Record<string, string>)[key] : '';

/** What a thing was at, in words: a role, a relationship, an event's name (its own label as written). */
function atText(t: DeletedThing): string {
    const of = t.of ?? '';
    if (!of) return '';
    if (t.field === 'participant') return own(strings.events.roles, of);
    if (t.field === 'relation') return own(strings.parentRelType, of) || of;
    if (of === 'marriage') return strings.table.evKind.marriage;
    if (of === 'divorce') return strings.table.evKind.divorce;
    return own(strings.events.types, of) || own(strings.partnerEvents.types, of) || of;
}

/** One thing: "birth date 12 Mar 1850", "event (Occupation) 1870", "note". */
export function deletedThingText(t: DeletedThing): string {
    const at = atText(t);
    const raw = TEXTS.has(t.field) ? '' : t.date ? formatFlexDate(t.value) || t.value : t.value;
    const value = [...raw].length > VALUE_SHOWN ? `${[...raw].slice(0, VALUE_SHOWN - 1).join('')}…` : raw;
    return `${strings.deletedThings.field[t.field]}${at ? ` (${at})` : ''}${value ? ` ${value}` : ''}`;
}

/** "Deleted: birth date 12 Mar 1850 · note · + 2 more"; '' for nothing. */
export function deletedLine(things: readonly DeletedThing[], all = false): string {
    if (!things.length) return '';
    const shown = !all && things.length > THINGS_SHOWN ? things.slice(0, THINGS_SHOWN - 1) : things;
    const rest = things.length - shown.length;
    return strings.deletedThings.line([...shown.map(deletedThingText), ...(rest ? [strings.changes.more(rest)] : [])].join(' · '));
}

/** What was added, changed or taken off of a house, a list or a view (files-told.ts), as a row: its type, its name, what. `houseOf`: the title of a house without a name. */
export function toldRowText(d: ToldDifference, data: StromData, base: StromData | null, houseOf?: (id: string) => string): { type: string; name: string; what: string } | null {
    const s = strings.deletedThings;
    const [kind, id] = d.key.split('|');
    const state = s[d.how];
    if (kind === '~h') {
        // A house's id has a "|" of its own (the place and the number), and so has the house joined to it.
        const [, house = '', what = ''] = /^~h\|(.*?)\|(name|location|hide|merged|split|reveal)(?: |$)/.exec(d.key) ?? [];
        const h = data.houses?.[house], was = base?.houses?.[house];
        const [place = '', nr = ''] = house.split('|');
        return { type: s.house, name: h?.name?.trim() || was?.name?.trim() || houseOf?.(house) || [place, nr].filter(Boolean).join(' '), what: `${own(s.houseWhat, what) || what}: ${state}` };
    }
    if (kind === '~l') {
        const l = [...(data.personLists ?? []), ...(base?.personLists ?? [])].find(x => x.id === id);
        return { type: s.list, name: l ? listDisplayName(l).trim() : '', what: state };
    }
    if (kind === '~d') return { type: s.list, name: strings.lists.builtin.added30, what: d.how === 'off' ? s.add : s.off };
    if (kind === '~v') {
        const v = [...(data.tableViews ?? []), ...(base?.tableViews ?? [])].find(x => x.id === id);
        return { type: s.view, name: v?.name?.trim() ?? '', what: state };
    }
    return null;
}
