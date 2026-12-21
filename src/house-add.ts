/**
 * "Add to the tree…" of a house's row off the tree (spec 145 T34 §3): what the dialog is filled with and what it
 * writes, without the page — the name split, the house's place and address for the residence, the row's sources as
 * the tree's sources, the people of the tree the relation may go to and the residence's date.
 */

import type { HouseFamilyRelation, HouseHolder, HouseResearch, HouseResident, HouseSource } from './house-bridge.js';
import { houseContext, houseIdOf, houseOfFact, type TreeHouse } from './houses.js';
import { forEachPlaceFact } from './places.js';
import { composePage } from './source-location.js';
import { researchSourceRef } from './research-link.js';
import { normalizeDateInput } from './dates.js';
import { houseRowPerson, type HousePrivacyContext } from './house-privacy.js';
import type { PersonId, Source, StromData } from './types.js';

/** The relations the dialog offers (the new person's to the person of the tree), `none`: only the house. */
export type HouseAddRelation = 'parent' | 'child' | 'sibling' | 'partner' | 'none';
export const HOUSE_ADD_RELATIONS: readonly Exclude<HouseAddRelation, 'none'>[] = ['parent', 'child', 'sibling', 'partner'];

/** The row's name as the given name and the surname: exactly two words are split, anything else is the given name. */
export function splitRowName(name: string): { first: string; last: string } {
    const words = name.trim().split(/\s+/).filter(Boolean);
    if (words.length === 2) return { first: words[0]!, last: words[1]! };
    return { first: words.join(' '), last: '' };
}

/**
 * The place and the house field a fact of the house writes, so a new residence lands in the same house: those of a
 * fact of the house's own number first, else of a number joined into it, else the house's town and its text.
 */
export function houseFactPlace(data: StromData, house: Pick<TreeHouse, 'id' | 'facts' | 'ref' | 'text'>): { place: string; address?: string } {
    const refs = new Set(house.facts.map(f => f.factRef));
    const ctx = houseContext(data);
    let own: { place: string; address?: string } | null = null;
    let joined: { place: string; address?: string } | null = null;
    forEachPlaceFact(data, f => {
        if (own || !refs.has(f.ref) || !f.place?.trim()) return;
        const ref = houseOfFact(f, ctx);
        if (!ref) return;
        const pair = { place: f.place, ...(f.house?.trim() ? { address: f.house } : {}) };
        if (houseIdOf(ref.town, ref.house) === house.id) own = pair;
        else joined ??= pair;
    });
    return own ?? joined ?? { place: house.ref.town, address: house.text };
}

/** One source a row brings along: the tree's source it is (`id`), or one to make (`make`, another page of a book). */
export interface HouseAddSource {
    label: string;
    hypothesis: boolean;
    id?: string;
    make?: Omit<Source, 'id'>;
}

/**
 * The row's sources (and its hypothesis' ones, marked) as the tree's: a research source (S…) is its record of the
 * tree, or for another page the tree's copy of that page (same title, that page), else a copy to make; a web
 * address is a source of the tree with that address. A source the tree does not have is left out. Each once.
 */
export function houseAddSources(data: StromData, row: Pick<HouseHolder | HouseResident, 'sources' | 'family'>): HouseAddSource[] {
    const all = Object.values(data.sources ?? {});
    const out: HouseAddSource[] = [];
    const seen = new Set<string>();
    const one = (s: HouseSource, hypothesis: boolean): void => {
        if ('url' in s) {
            const src = all.find(x => x.url?.trim() === s.url.trim());
            if (!src || seen.has(src.id)) return;
            seen.add(src.id);
            out.push({ label: src.title, hypothesis, id: src.id });
            return;
        }
        const base = all.find(x => researchSourceRef(x.refn) === s.source);
        if (!base) return;
        const page = s.page?.trim();
        const label = [base.title, page].filter(Boolean).join(', ');
        const key = `${base.id}\u0000${page ?? ''}`;
        if (seen.has(key)) return;
        seen.add(key);
        if (!page || composePage(base) === page) { out.push({ label, hypothesis, id: base.id }); return; }
        const copy = all.find(x => !researchSourceRef(x.refn) && x.title === base.title && (x.reference?.trim() === page || composePage(x) === page));
        if (copy) { out.push({ label, hypothesis, id: copy.id }); return; }
        out.push({
            label, hypothesis, make: {
                title: base.title, reference: page,
                ...(base.repository ? { repository: base.repository } : {}),
                ...(base.callNumber ? { callNumber: base.callNumber } : {}),
                ...(base.url ? { url: base.url } : {}),
            },
        });
    };
    for (const s of row.sources) one(s, false);
    for (const s of row.family?.sources ?? []) one(s, true);
    return out;
}

/**
 * The people of the tree the relation may go to: the hypothesis' person first, then the holders and the residents
 * that are people of the tree (holders first), then the house's people; each once, no placeholder.
 */
export function houseAddCandidates(data: StromData, house: Pick<TreeHouse, 'id' | 'personIds'>, research: HouseResearch | null,
    ctx: Pick<HousePrivacyContext, 'personOfRef'>, row: Pick<HouseHolder | HouseResident, 'id' | 'family'>): PersonId[] {
    const out: PersonId[] = [];
    const add = (id: PersonId | null | undefined): void => {
        if (!id || out.includes(id)) return;
        const p = data.persons[id];
        if (p && !p.isPlaceholder) out.push(id);
    };
    add(ctx.personOfRef(row.family?.to));
    for (const item of [...(research?.holders ?? []), ...(research?.residents ?? [])]) {
        if (item.id !== row.id) add(houseRowPerson(data, house.id, ctx, item));
    }
    for (const id of house.personIds) add(id);
    return out;
}

/** The relation the research's hypothesis gives for the dialog, none for `relative` (no relation preselected). */
export function houseAddPreset(relation: HouseFamilyRelation | undefined): HouseAddRelation | null {
    return relation && relation !== 'relative' ? relation : null;
}

/**
 * The residence's date from the fields "from" and "to": a period ("1845/1891", "1845/", "/1891"), '' with both
 * empty, null when a field does not read as a date. A side with a qualifier ("about 1845") keeps its date only.
 */
export function houseStayDate(from: string, to: string): string | null {
    const side = (v: string): string | null => {
        const n = normalizeDateInput(v);
        if (n === null) return null;
        const plain = n.replace(/^[~<>]/, '');
        return plain === '' || /^\d{3,4}(?:-\d{1,2}(?:-\d{1,2})?)?$/.test(plain) ? plain : null;
    };
    const a = side(from);
    const b = side(to);
    if (a === null || b === null) return null;
    if (!a && !b) return '';
    if (a && b && a === b) return a;
    return `${a}/${b}`;
}
