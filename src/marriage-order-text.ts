/**
 * The words of an order of marriages set by hand that goes against the dates
 * (spec 152 §4, §8): the detail of the tree check's finding and of the note in
 * the editors, one text for both ("3. Anna Kmínková (children from 1879) after
 * 2. Terezie Jeřabinová (⚭ 1885)").
 */

import type { PartnershipId, PersonId, StromData } from './types.js';
import { strings } from './strings.js';
import { shownNameOrEmpty } from './person-name.js';
import { marriageClashDetail, type MarriageClashSide, type MarriageDateOverrides } from './marriage-order.js';

/** When a union of the clash took place as the detail says it: "⚭ 1885", "children from 1879", "end 1870". */
export function marriageClashWhen(side: Pick<MarriageClashSide, 'whenKind' | 'year'>): string {
    if (side.whenKind === 'children') return strings.personPage.tree.kidsFrom(side.year);
    if (side.whenKind === 'end') return strings.marriageOrder.endFrom(side.year);
    return side.year ? `⚭ ${side.year}` : '⚭';
}

/**
 * The detail of the person's first clashing pair (marriageClashDetail, same
 * arguments: `order` and `overrides` of an editing session not saved yet), ""
 * when the order does not clash with the dates.
 */
export function marriageClashText(
    data: StromData,
    personId: PersonId,
    order?: readonly PartnershipId[],
    overrides?: MarriageDateOverrides,
): string {
    const detail = marriageClashDetail(data, personId, order, overrides);
    if (!detail) return '';
    const side = (s: MarriageClashSide) => ({
        n: s.number,
        partner: (s.partnerId ? shownNameOrEmpty(data.persons[s.partnerId]) : '') || '?',
        when: marriageClashWhen(s),
    });
    return strings.marriageOrder.clashDetail(side(detail.later), side(detail.earlier), detail.more);
}
