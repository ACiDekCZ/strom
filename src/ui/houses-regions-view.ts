/**
 * "Sources for houses" in "Research for this tree" (spec 209 K5.1, K5.2): the texts of the row and of its window
 * from `/status.houses.regions` — the regions the tree's houses lie in, the state of their sources, what is
 * preselected, the time (the price only once measured). Plain data in, text out.
 */

import { getCurrentLanguage, strings } from '../strings.js';
import type { LiveHouseRegion, LiveHouseRegions } from '../research-link.js';
import { houseUsd, houseWorkDuration } from './houses-auto-view.js';
import { readStateLongDate, readStateShortDate } from './read-source-state-view.js';

/** The most regions the row names one by one; from one more on it sums them up. */
const ROW_NAMES_MAX = 3;

/** The day the sources were found, in the app's language; the year only when it is not this one. */
export function regionDay(at: string | undefined, now: Date): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(at ?? '');
    if (!m) return '';
    const day = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return day.getFullYear() === now.getFullYear()
        ? readStateShortDate(day, getCurrentLanguage()) : readStateLongDate(day, getCurrentLanguage());
}

/** Whether the region can be asked for: no task of it waits or runs (keeping the list up is one too). */
export function regionFree(r: LiveHouseRegion): boolean {
    return (r.state === 'found' || r.state === 'none') && !r.refreshing;
}

/** The state in the row. */
export function regionShortState(r: LiveHouseRegion, now: Date): string {
    const S = strings.houses.regions.short;
    const said = r.state === 'found' ? (r.refreshing ? S.refreshing : S.found)(regionDay(r.at, now)).trim() : S[r.state];
    return said.replace(/ +,/, ',') + (r.failed ? S.failed : '');
}

/** The state in the window: what applies until the sources are found, why it cannot be asked for. */
export function regionLongState(r: LiveHouseRegion, now: Date): string {
    const S = strings.houses.regions.w.st;
    const said = r.state === 'found' ? (r.refreshing ? S.refreshing : S.found)(regionDay(r.at, now)).trim()
        : r.state === 'none' ? (r.base === 'list' ? S.base : S.guide) : S[r.state];
    return said.replace(/ +,/, ',') + (r.failed ? S.failed : '');
}

/** The row's sentence: up to three regions each with its state, from four on their counts by state. */
export function regionsRowStatus(r: LiveHouseRegions, now: Date): string {
    const R = strings.houses.regions;
    if (!r.items.length) return R.allUnknown;
    if (r.items.length <= ROW_NAMES_MAX) return r.items.map(i => R.item(i.name, regionShortState(i, now))).join(' · ');
    const count = (...states: LiveHouseRegion['state'][]): number => r.items.filter(i => states.includes(i.state)).length;
    return R.rowSummary(r.items.length, count('found'), count('queued', 'running'), count('none'));
}

/** The regions ticked when the window opens: those with no sources found yet. */
export function regionsPreselected(items: readonly LiveHouseRegion[]): string[] {
    return items.filter(i => i.state === 'none' && regionFree(i)).map(i => i.key);
}

/** How many of the regions chosen have no sources found yet: the research keeps their houses until the task is done. */
export function regionsWaiting(items: readonly LiveHouseRegion[], picked: ReadonlySet<string>): number {
    return items.filter(i => picked.has(i.key) && i.state !== 'found').length;
}

/** The sum under the list: the tasks, the time, the price only once measured. */
export function regionsCostText(n: number, estimate: LiveHouseRegions['estimate']): string {
    const W = strings.houses.regions.w;
    if (n <= 0) return W.none;
    const usd = estimate.measured && estimate.usd !== undefined ? houseUsd(n * estimate.usd) : null;
    return W.cost(n, houseWorkDuration(n * estimate.minutes), usd);
}
