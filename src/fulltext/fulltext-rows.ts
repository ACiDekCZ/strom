/**
 * The rows of the search of the tree (spec 165 §2, §3): a result of a type
 * other than a person as a row of the list (its name with the match marked,
 * a complement after it, a snippet under it), the groups' headings and the
 * type chips. Plain HTML, shared by the toolbar's list and the panel of all
 * results.
 */

import type { PersonId, StromData } from '../types.js';
import { strings } from '../strings.js';
import { shownName } from '../person-name.js';
import type { FtType, FtFieldKey } from './fulltext-index.js';
import type { FtHit } from './fulltext-search.js';
import type { FtToken } from './fulltext-query.js';
import { snippet, ftHitSnippet } from './fulltext-snippet.js';

function esc(s: string): string {
    return (s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** The types the list can narrow by the scope of spec 137: they belong to people. */
export const FT_NARROWED: ReadonlySet<FtType> = new Set<FtType>(['person', 'couple', 'story', 'note', 'research']);

/** The key of a result among all of the list (a row's `data-hit`). */
export function ftHitKey(hit: Pick<FtHit, 'type' | 'id'>): string {
    return `${hit.type}|${hit.id}`;
}

/** A group's label ("Stories"). */
export function ftGroupLabel(type: FtType): string {
    return strings.search.ft.group[type];
}

/** A field's label before a snippet ("transcript · …"), '' for a field shown without one. */
export function ftFieldLabel(key: FtFieldKey): string {
    const F = strings.search.ft.field;
    switch (key) {
        case 'occupation': return F.occupation;
        case 'transcript': return F.transcript;
        case 'repository': return F.repository;
        case 'callNumber': return F.callNumber;
        case 'caption': case 'clip': return F.caption;
        case 'mediaNote': return F.mediaNote;
        case 'why': return F.why;
        case 'place': return F.place;
        case 'address': return F.address;
        case 'cause': return F.cause;
        case 'note': return F.note;
        case 'title': return F.title;
        case 'text': return F.text;
        default: return '';
    }
}

/** "H0022" → "H22": a research number as it is read. */
function researchId(ref: string | undefined): string {
    return (ref ?? '').replace(/^([HXhx])0*(?=\d)/, (_m, l: string) => l.toUpperCase());
}

function personName(data: StromData | null, id: PersonId | undefined): string {
    const p = id && data ? data.persons[id] : undefined;
    return p ? shownName(p) : '';
}

/** The names of a couple ("Jan and Marie"); '' when it is not in the tree. */
function coupleNames(data: StromData | null, id: string | undefined): string {
    const u = id && data ? data.partnerships[id as keyof StromData['partnerships']] : undefined;
    if (!u) return '';
    const a = personName(data, u.person1Id);
    const b = personName(data, u.person2Id);
    return a && b ? strings.search.ft.pair(a, b) : a || b;
}

/** What a row shows: the name (HTML, the match marked), the complement after it (text), the snippet under it (HTML). */
export interface FtRowParts {
    name: string;
    complement: string;
    snip: string;
    /** The accessible name: "{type}, {name}, {complement}". */
    label: string;
}

/** The text marked where the query matches it, whole (a name is short). */
function marked(text: string, toks: readonly FtToken[]): string {
    return snippet(text, toks, Math.max(text.length, 1));
}

/** The snippet of the field the result was found in, its label before it where the type has one. */
function snipOf(hit: FtHit, toks: readonly FtToken[], withLabel: boolean): string {
    const text = ftHitSnippet(hit, toks);
    if (!text) return '';
    const label = withLabel ? ftFieldLabel(hit.fieldKey) : '';
    return label ? `${esc(label)} · ${text}` : text;
}

/** A result's parts by its type (spec 165 §2, the rows of frame 2.1). */
export function ftRowParts(hit: FtHit, data: StromData | null, toks: readonly FtToken[]): FtRowParts {
    const F = strings.search.ft;
    let nameText = hit.title;
    let name = '';
    let complement = '';
    let snip = '';
    switch (hit.type) {
        case 'story': {
            // The owner (a person, a couple's names), the story's own title after it.
            nameText = hit.kind === 'couple' ? coupleNames(data, hit.ref) : personName(data, hit.ref as PersonId);
            if (!nameText) nameText = hit.title;
            complement = hit.titleOwn ? hit.title : '';
            snip = hit.byTitle && hit.fieldKey === 'title' ? '' : snipOf(hit, toks, hit.fieldKey !== 'text');
            break;
        }
        case 'note': {
            const couple = hit.kind === 'coupleNote' || hit.kind === 'coupleEvent' || hit.kind === 'coupleStory';
            const own = couple ? coupleNames(data, hit.id.slice(0, hit.id.length - (hit.ref?.length ?? 0) - 1)) : personName(data, hit.owner);
            if (own) nameText = own;
            snip = snipOf(hit, toks, false);
            break;
        }
        case 'couple': {
            nameText = coupleNames(data, hit.id) || hit.title;
            snip = snipOf(hit, toks, true);
            break;
        }
        case 'source': {
            const s = data?.sources?.[hit.id];
            complement = s?.repository ?? '';
            snip = hit.fieldKey === 'title' ? '' : snipOf(hit, toks, true);
            break;
        }
        case 'media': {
            const m = data?.media?.[hit.id];
            complement = hit.titleOwn && m?.name ? m.name : '';
            snip = hit.fieldKey === 'title' || hit.fieldKey === 'mediaName' ? '' : snipOf(hit, toks, true);
            break;
        }
        case 'research': {
            nameText = hit.kind === 'hypo' ? F.hypo(researchId(hit.ref))
                : hit.kind === 'conflict' ? F.conflict(researchId(hit.ref))
                : hit.kind === 'searched' ? F.searched : F.waiting;
            name = esc(nameText);
            complement = personName(data, hit.owner);
            snip = snipOf(hit, toks, hit.fieldKey !== 'title');
            break;
        }
        case 'place': {
            snip = hit.fieldKey === 'title' ? '' : snipOf(hit, toks, true);
            break;
        }
        case 'list': {
            if (hit.kind === 'line') complement = F.line;
            else {
                const list = data?.personLists?.find(l => l.id === hit.ref);
                complement = list ? F.list(list.personIds?.length ?? 0) : '';
            }
            snip = hit.fieldKey === 'title' ? '' : snipOf(hit, toks, true);
            break;
        }
        default:
            snip = snipOf(hit, toks, true);
    }
    if (!name) name = marked(nameText, toks);
    const label = [ftGroupLabel(hit.type), nameText, complement].filter(Boolean).join(', ');
    return { name, complement, snip, label };
}

/** A result's row (`.person-picker-item.person-picker-hit`, an option of the list). */
export function ftHitRowHtml(hit: FtHit, data: StromData | null, toks: readonly FtToken[]): string {
    const p = ftRowParts(hit, data, toks);
    const complement = p.complement ? ` <span class="birth-year">· ${esc(p.complement)}</span>` : '';
    const snip = p.snip ? `<div class="person-picker-match person-picker-snip">${p.snip}</div>` : '';
    return `<div class="person-picker-item person-picker-hit sel-opt" data-sel-form="row" role="option" aria-selected="false"`
        + ` data-hit="${esc(ftHitKey(hit))}" aria-label="${esc(p.label)}">`
        + `<span class="person-picker-name"><span class="person-picker-nm">${p.name}</span>${complement}</span>${snip}</div>`;
}

/** A group's heading "Stories · 3" (not an option: the arrows skip it). */
export function ftGroupHeadHtml(type: FtType, n: number): string {
    return `<div class="person-picker-group" role="presentation" data-group="${type}">${esc(strings.search.ft.groupHead(ftGroupLabel(type), n))}</div>`;
}

/**
 * The type chips (spec 165 §3): "All {n}", then the types in the groups'
 * order that have results, or are chosen (to be turned off); a chosen type
 * without results is dashed. `chosen` null: All. `pending`: the types still
 * being searched, there from the first moment without a number.
 */
export function ftChipsHtml(counts: ReadonlyMap<FtType, number>, chosen: ReadonlySet<FtType> | null, order: readonly FtType[],
    pending?: ReadonlySet<FtType>): string {
    const F = strings.search.ft;
    let total = 0;
    for (const n of counts.values()) total += n;
    const chip = (type: string, label: string, n: number | null, checked: boolean, empty: boolean, first: boolean) =>
        `<button type="button" class="research-overview__filter sel-opt${empty ? ' research-overview__filter--empty' : ''}"`
        + ` role="checkbox" aria-checked="${checked}" data-type="${type}" tabindex="${first ? 0 : -1}">${esc(label)}${n === null ? '' : ` ${n}`}</button>`;
    let html = chip('all', F.allTypes, pending?.size ? null : total, !chosen, false, true);
    for (const t of order) {
        const n = counts.get(t) ?? 0;
        const on = !!chosen?.has(t);
        if (pending?.has(t)) {
            html += chip(t, ftGroupLabel(t), null, on, false, false);
            continue;
        }
        if (!n && !on) continue;
        html += chip(t, ftGroupLabel(t), n, on, !n, false);
    }
    return html;
}
