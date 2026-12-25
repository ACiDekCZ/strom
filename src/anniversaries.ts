/**
 * Anniversaries and the "on this day" window — pure computations over StromData.
 *
 * `today` is always injected (never `new Date()` inside) so the logic is fully
 * testable and deterministic. Only full dates (month AND day) are considered;
 * flex dates with just a year are skipped. All returned dates are real
 * occurrences (this year's or next year's) within the given horizon.
 */

import type { PersonId, StromData } from './types.js';
import { LAST_FOCUSED } from './model-values.js';
import { collectBloodRelatives } from './layout/index.js';
import { parseFlexDate } from './dates.js';
import { isLivingPerson, inferBirthUpperBounds } from './privacy.js';

/**
 * Without the anniversaries of anyone in `shielded` (the living a file protects, DataManager.fileShielded), a couple's
 * with either partner in it: neither their name nor a date shows.
 */
export function withoutShielded<T extends { personIds: string[] }>(items: T[], shielded: ReadonlySet<string> | null): T[] {
    return shielded ? items.filter(i => !i.personIds.some(id => shielded.has(id))) : items;
}

/**
 * The people whose anniversaries show under "Only relatives of the default person and their partners" (spec 078):
 * `blood`: the person and their blood relatives of any degree; `near`: these and all their partners.
 */
export interface AnniversaryCircle {
    blood: ReadonlySet<string>;
    near: ReadonlySet<string>;
}

/**
 * Why that option has no person to go by: no specific person set as the tree's default one (the first or the last
 * focused person is nobody's choice of whose relatives to show), or the one set is not in the tree (any more).
 */
export type NoCircleReason = 'notSet' | 'missing';

/** The default person the option goes by, or why there is none (then it hides nothing). */
export function circlePerson(data: Pick<StromData, 'persons' | 'defaultPersonId'>): { id: PersonId } | { none: NoCircleReason } {
    const id = data.defaultPersonId;
    if (id === undefined || id === LAST_FOCUSED) return { none: 'notSet' };
    return data.persons[id] ? { id } : { none: 'missing' };
}

/** The circle of the tree's default person; null without one (nothing is hidden). One pass over the tree: keep it. */
export function anniversaryCircle(data: StromData): AnniversaryCircle | null {
    const who = circlePerson(data);
    if ('none' in who) return null;
    const blood = collectBloodRelatives(data, who.id);
    const near = new Set<string>(blood);
    for (const u of Object.values(data.partnerships)) {
        if (blood.has(u.person1Id)) near.add(u.person2Id);
        if (blood.has(u.person2Id)) near.add(u.person1Id);
    }
    return { blood, near };
}

/** Only the anniversaries of the circle: a person in it, a wedding with a blood relative; all of them without a circle. */
export function withinCircle<T extends { type: string; personIds: string[] }>(items: T[], circle: AnniversaryCircle | null): T[] {
    if (!circle) return items;
    return items.filter(i => i.type === 'wedding' ? i.personIds.some(id => circle.blood.has(id)) : i.personIds.every(id => circle.near.has(id)));
}

export type AnniversaryType = 'birthday' | 'wedding' | 'birth-milestone' | 'death-milestone' | 'death';

export interface Anniversary {
    /** The occurrence date within the horizon (midnight, local). */
    date: Date;
    type: AnniversaryType;
    /** People involved (one for birth/death, two for a wedding). */
    personIds: string[];
    partnershipId?: string;
    /** Age turned / marriage years / milestone number at this occurrence. */
    years: number;
    daysUntil: number;
}

export interface OnThisDayEvent {
    type: 'birth' | 'death' | 'wedding';
    personIds: string[];
    partnershipId?: string;
    years: number;   // years since the original event
}

/** Milestones counted for deceased births / deaths (round anniversaries). */
const BIRTH_MILESTONES = new Set([100, 150, 200, 250, 300]);
const DEATH_MILESTONES = new Set([50, 100, 150, 200, 250, 300]);

/** Month (1..12) and day (1..31) if the value is a full flex date, else null. */
function monthDay(value?: string): { month: number; day: number } | null {
    const d = parseFlexDate(value);
    if (!d || d.month === undefined || d.day === undefined) return null;
    return { month: d.month, day: d.day };
}

function midnight(d: Date): Date {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Next occurrence of month/day on or after `today`, with whole-day distance. */
function nextOccurrence(today: Date, month: number, day: number): { date: Date; daysUntil: number } {
    const t0 = midnight(today);
    let occ = new Date(t0.getFullYear(), month - 1, day);
    if (occ < t0) occ = new Date(t0.getFullYear() + 1, month - 1, day);
    const daysUntil = Math.round((occ.getTime() - t0.getTime()) / 86_400_000);
    return { date: occ, daysUntil };
}

function fullYear(value?: string): number | null {
    const d = parseFlexDate(value);
    return d ? d.year : null;
}

/**
 * Upcoming anniversaries within `horizonDays`: birthdays of living people,
 * wedding anniversaries of living couples, and round birth/death milestones of
 * the deceased. Sorted by soonest, then by type for stability.
 */
export function upcomingAnniversaries(
    data: StromData, today: Date, horizonDays = 30, includeDeaths = false
): Anniversary[] {
    const out: Anniversary[] = [];
    const currentYear = today.getFullYear();

    const add = (
        type: AnniversaryType, personIds: string[], years: number,
        occ: { date: Date; daysUntil: number }, partnershipId?: string
    ) => {
        if (occ.daysUntil <= horizonDays) out.push({ ...occ, type, personIds, years, partnershipId });
    };

    // Smart liveness shared with the privacy filter (indirect evidence).
    const bounds = inferBirthUpperBounds(data);

    for (const p of Object.values(data.persons)) {
        if (p.isPlaceholder) continue;
        const md = monthDay(p.birthDate);
        const birthYear = fullYear(p.birthDate);
        const living = isLivingPerson(p, currentYear, bounds);

        if (md && birthYear !== null) {
            const occ = nextOccurrence(today, md.month, md.day);
            const years = occ.date.getFullYear() - birthYear;
            if (living) {
                add('birthday', [p.id], years, occ);
            } else if (BIRTH_MILESTONES.has(years)) {
                add('birth-milestone', [p.id], years, occ);
            }
        }

        // Death milestones (deceased only, by definition a death date exists).
        const dmd = monthDay(p.deathDate);
        const deathYear = fullYear(p.deathDate);
        if (dmd && deathYear !== null) {
            const occ = nextOccurrence(today, dmd.month, dmd.day);
            const years = occ.date.getFullYear() - deathYear;
            if (DEATH_MILESTONES.has(years)) add('death-milestone', [p.id], years, occ);
            else if (includeDeaths && years > 0) add('death', [p.id], years, occ);
        }
    }

    for (const u of Object.values(data.partnerships)) {
        const md = monthDay(u.startDate);
        const weddingYear = fullYear(u.startDate);
        if (!md || weddingYear === null) continue;
        // "N years married" only for a marriage that still lasts: not for
        // divorced/separated couples, a recorded end, or unmarried partners.
        if (u.status !== 'married' || u.endDate) continue;
        const p1 = data.persons[u.person1Id], p2 = data.persons[u.person2Id];
        if (!p1 || !p2) continue;
        // Living couples only (both partners presumed living).
        if (!isLivingPerson(p1, currentYear, bounds) || !isLivingPerson(p2, currentYear, bounds)) continue;
        const occ = nextOccurrence(today, md.month, md.day);
        const years = occ.date.getFullYear() - weddingYear;
        if (years > 0) add('wedding', [u.person1Id, u.person2Id], years, occ, u.id);
    }

    return out.sort((a, b) =>
        a.daysUntil - b.daysUntil || a.type.localeCompare(b.type) || a.years - b.years);
}

/** How many upcoming anniversaries fall within `days` (badge count). */
export function countWithin(data: StromData, today: Date, days: number): number {
    return upcomingAnniversaries(data, today, days).length;
}

/**
 * Events that happened on exactly today's month+day in any year — births,
 * deaths and weddings, historical included. Newest-first by years-since.
 */
export function onThisDay(data: StromData, today: Date): OnThisDayEvent[] {
    const out: OnThisDayEvent[] = [];
    const tm = today.getMonth() + 1, td = today.getDate(), ty = today.getFullYear();

    const matches = (value?: string): number | null => {
        const md = monthDay(value);
        const y = fullYear(value);
        if (!md || y === null || md.month !== tm || md.day !== td) return null;
        return ty - y;
    };

    for (const p of Object.values(data.persons)) {
        if (p.isPlaceholder) continue;
        const bAgo = matches(p.birthDate);
        if (bAgo !== null && bAgo > 0) out.push({ type: 'birth', personIds: [p.id], years: bAgo });
        const dAgo = matches(p.deathDate);
        if (dAgo !== null && dAgo > 0) out.push({ type: 'death', personIds: [p.id], years: dAgo });
    }
    for (const u of Object.values(data.partnerships)) {
        // History keeps weddings that later ended (the wedding happened), but
        // a union that was never a marriage has no wedding day.
        if (u.status === 'partners') continue;
        const wAgo = matches(u.startDate);
        if (wAgo !== null && wAgo > 0) {
            out.push({ type: 'wedding', personIds: [u.person1Id, u.person2Id], years: wAgo, partnershipId: u.id });
        }
    }

    return out.sort((a, b) => b.years - a.years);
}

/** The local calendar day of `d` as "YYYY-MM-DD" (the anniversaries' own clock, not UTC). */
export function localDayKey(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * A short fingerprint of an anniversary list: who, what and on which day (T51).
 * Order-independent; a person added, a date changed or a type switched gives
 * another fingerprint, the same list on another day keeps it.
 */
export function anniversaryListFingerprint(items: readonly Anniversary[]): string {
    const text = items
        .map(i => `${i.type}|${i.personIds.join(',')}|${localDayKey(i.date)}`)
        .sort()
        .join(';');
    // FNV-1a, 32 bits: enough to tell two lists of one tree apart.
    let h = 0x811c9dc5;
    for (let k = 0; k < text.length; k++) {
        h ^= text.charCodeAt(k);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return `${items.length}-${h.toString(36)}`;
}

/** What was on the anniversaries list when it was last opened, and on which day. */
export interface AnniversariesSeen {
    day: string;
    list: string;
}

/**
 * The menu's anniversaries dot (T51): lit while anniversaries are coming up,
 * until the list is opened; lit again on another day or when the list differs
 * from the one opened.
 */
export function anniversaryDotLit(items: readonly Anniversary[], today: Date, seen: AnniversariesSeen | null): boolean {
    if (items.length === 0) return false;
    if (!seen) return true;
    return seen.day !== localDayKey(today) || seen.list !== anniversaryListFingerprint(items);
}
