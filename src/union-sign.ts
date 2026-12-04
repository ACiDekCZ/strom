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
