/**
 * "· from: …" (spec 201 U9): whom a fact, a source or a search came from, quietly after what the app says of
 * it. On the screen only; no output has it (src/handed-from.ts).
 */

import { cleanHandedFrom, handedFactKey, factHandedFrom } from '../handed-from.js';
import { strings } from '../strings.js';
import type { CitationContext } from './sources.js';
import type { HandedFrom, StromData } from '../types.js';

const esc = (s: string): string => s
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The words of a mark ('' for none), after something else in the line. */
export function handedFromHtml(h: HandedFrom | null | undefined): string {
    const mark = cleanHandedFrom(h);
    return mark ? ` <span class="handed-from">${esc(strings.live.handover.originFrom(mark.from))}</span>` : '';
}

/** The mark of the fact a citation stands at (none at the person as a whole). */
export function handedFromAt(data: Pick<StromData, 'persons' | 'partnerships'>, ctx: CitationContext | null | undefined): HandedFrom | null {
    const fact = ctx ? handedFactKey(ctx) : null;
    if (!ctx || !fact) return null;
    const holder = 'personId' in ctx ? data.persons[ctx.personId] : data.partnerships[ctx.partnershipId];
    return holder ? factHandedFrom(holder, fact) : null;
}
