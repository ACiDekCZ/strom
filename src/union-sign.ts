/**
 * The sign before a union (spec 166 X2): the rings of a marriage, "⚭", and
 * the unmarried partnership's sign, "⚯", for partners who never married
 * (living together, separated) — no rings for a union without a wedding.
 */

import type { Partnership } from './types.js';

export const WEDDING_SIGN = '⚭';
export const PARTNERSHIP_SIGN = '⚯';

/** A union that never was a marriage. */
export function isUnmarriedUnion(u: Pick<Partnership, 'status'>): boolean {
    return u.status === 'partners' || u.status === 'separated';
}

export function unionSign(u: Pick<Partnership, 'status'>): string {
    return isUnmarriedUnion(u) ? PARTNERSHIP_SIGN : WEDDING_SIGN;
}

/**
 * What a line of text puts before a union's year (1206, Milan 4. 12.): the
 * rings for a marriage ("⚭ 1823"); for partners who never married the words
 * of its start ("začátek vztahu 1852"), as the sign ⚯ reads as "oo" in small
 * print. Without a year the partners' union gets nothing (no start to name),
 * a marriage still its rings. Plain text: the caller escapes.
 */
export function unionLead(u: Pick<Partnership, 'status'>, year: string, startWords: string): string {
    if (!isUnmarriedUnion(u)) return year ? `${WEDDING_SIGN} ${year}` : WEDDING_SIGN;
    return year ? `${startWords} ${year}` : '';
}
