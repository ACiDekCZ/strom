/**
 * Which of a house's sources it is researched for (spec 210 §9), from the research's `scope` of the house to what the
 * request's dialog shows: the default without any choice, the sentence of what is gone through, the estimate, the
 * sources by kind with how each stands with the house. No DOM and no state here.
 */

import { strings } from '../strings.js';
import type { HouseRequestOptions, HouseScopeInfo, HouseScopeSource, HouseSourceKind } from '../house-bridge.js';
import { SOURCE_KIND_ORDER, sourceKindLabel } from './house-sources-view.js';
import { houseWorkDuration } from './houses-auto-view.js';
import { regionDay } from './houses-regions-view.js';
import { sourceRouteText } from './source-route-text.js';

const esc = (s: string): string => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export type HouseScopeWhich = 'unpassed' | 'selected' | 'all';

/** What is chosen in the dialog; `which` null: nothing yet (everything was gone through). */
export interface HouseScopeChoice {
    open: boolean;
    which: HouseScopeWhich | null;
    picked: Set<string>;
    what: 'house' | 'people';
}

/** The sources left: read in part, not opened, not reached. */
export const houseScopeUnfinished = (info: HouseScopeInfo): number => info.counts.partial + info.counts.failed + info.counts.left;

/** What the agent can go through; a source a person goes through by hand is never offered. */
export const houseScopeOffered = (info: HouseScopeInfo): HouseScopeSource[] => info.sources.filter(s => s.who === 'research');

/** Whether everything is gone through as for a house not researched yet: as the research says it, else as the house's action. */
export const houseScopeFirst = (info: HouseScopeInfo | null, again: boolean): boolean => (info ? info.default === 'all' : !again);

/**
 * What goes when nothing is chosen: a first research everything with the residents, a later one only what is left and
 * the house alone. With nothing left there is no default: the choice is open, and "Everything again" is never chosen
 * by itself.
 */
export function houseScopeDefault(info: HouseScopeInfo | null, again: boolean): HouseScopeChoice {
    const first = houseScopeFirst(info, again);
    const none = info?.default === 'none';
    return {
        open: none, which: none ? null : 'unpassed', what: first ? 'people' : 'house',
        picked: new Set(first || !info ? [] : houseScopeOffered(info).filter(s => s.unpassed).map(s => s.id)),
    };
}

/** How many sources the choice takes; null: not known, or nothing chosen. */
export function houseScopeCount(info: HouseScopeInfo, c: HouseScopeChoice): number | null {
    return c.which === 'unpassed' ? info.counts.new + houseScopeUnfinished(info) : c.which === 'all' ? houseScopeOffered(info).length
        : c.which === 'selected' ? c.picked.size : null;
}

/** The choice can be sent: one is made, and with chosen sources at least one of them. */
export const houseScopeReady = (c: HouseScopeChoice): boolean => c.which !== null && (c.which !== 'selected' || c.picked.size > 0);

/** Why it cannot be sent ('' it can). */
export const houseScopeWhy = (c: HouseScopeChoice): string =>
    (c.which === null ? strings.houses.req.scope.whyPick : houseScopeReady(c) ? '' : strings.houses.req.scope.whyNone);

/** The one sentence of what is gone through; it follows the choice, also with the choice unfolded. */
export function houseScopeArea(info: HouseScopeInfo | null, c: HouseScopeChoice, first: boolean): string {
    const S = strings.houses.req.scope;
    if (first) return c.what === 'people' ? S.areaFirst : S.areaFirstHouse;
    if (!info) return strings.houses.req.againWhat;
    const w = c.what === 'people' ? S.whatPeople : S.whatHouse;
    if (c.which === null) return S.areaNone;
    if (c.which === 'all') return S.areaAll(w);
    if (c.which === 'selected') return c.picked.size ? S.areaSelected(c.picked.size, w) : S.areaSelectedNone;
    const fresh = info.counts.new;
    const left = houseScopeUnfinished(info);
    return fresh && left ? S.areaMix(fresh, left, w) : fresh ? S.areaNew(fresh, w) : S.areaPart(left, w);
}

/** What the choice takes, shared out over the sources; null: nothing to go through. The price only once measured. */
export function houseScopeEstimate(info: HouseScopeInfo, c: HouseScopeChoice): { minutes: number; usd: number | null } | null {
    const n = houseScopeCount(info, c);
    if (!n) return null;
    const { base, perSource, measured } = info.estimate;
    return {
        minutes: base.minutes + perSource.minutes * n,
        usd: measured && base.usd !== undefined && perSource.usd !== undefined ? base.usd + perSource.usd * n : null,
    };
}

/** What goes with the request: which sources and whether the people; one of them always (spec 210, the research's §3.2). */
export function houseScopeAsked(info: HouseScopeInfo | null, c: HouseScopeChoice, first: boolean): Pick<HouseRequestOptions, 'scope' | 'what'> {
    if (first) return { what: c.what };
    const sources = info ? houseScopeOffered(info).filter(s => c.picked.has(s.id)).map(s => s.id) : [];
    return {
        scope: c.which === 'selected' ? { kind: 'selected', sources } : { kind: c.which === 'all' ? 'all' : 'unpassed' },
        what: c.what,
    };
}

/** The offered sources by kind, in the order of the region's list; those without a kind last. */
export function houseScopeGroups(info: HouseScopeInfo): { kind?: HouseSourceKind; rows: HouseScopeSource[] }[] {
    const all = houseScopeOffered(info);
    return [
        ...SOURCE_KIND_ORDER.map(kind => ({ kind, rows: all.filter(s => s.kind === kind) })),
        { rows: all.filter(s => !s.kind) },
    ].filter(g => g.rows.length);
}

/** How a source stands with the house; one a person goes through, also why (when the research says it). */
export function houseScopeStateText(s: Pick<HouseScopeSource, 'state' | 'at' | 'who' | 'route' | 'sign' | 'why' | 'covers'>, now: Date): string {
    const S = strings.houses.req.scope.st;
    if (s.who === 'person') {
        const how = sourceRouteText(s);
        return how ? strings.houses.page.unpassedHow(how) : strings.houses.page.unpassedPerson;
    }
    if (s.state === 'new' || s.state === 'unknown') return S[s.state];
    return S[s.state](regionDay(s.at, now));
}

/** A source's years and how it stands with the house. */
export const houseScopeMeta = (s: HouseScopeSource, now: Date): string => [s.years, houseScopeStateText(s, now)].filter(Boolean).join(' · ');

/** The sources the house's page lists: what is left, then what only a person goes through and nothing of it is attached yet. */
export function houseScopeLeft(info: HouseScopeInfo): HouseScopeSource[] {
    return [...info.sources.filter(s => s.unpassed), ...info.sources.filter(s => s.who === 'person' && s.state !== 'passed')];
}

const FEW = 5;

/** The choice under the sentence: its link, and unfolded which sources and what is searched for. */
export function houseScopeHtml(o: {
    info: HouseScopeInfo | null; choice: HouseScopeChoice; first: boolean; touched: boolean; now: Date;
    /** The list could not be read again: the chosen ones cannot be picked from it. */
    failed: boolean;
    /** A source can be added to the region's list from here. */
    canAdd: boolean;
    /** Neighbouring houses go with it. */
    neighbours: boolean;
}): string {
    const S = strings.houses.req.scope;
    const { info, choice: c, first } = o;
    if (!first && !info) return '';
    // With nothing left the choice is always unfolded: the way back only once something is chosen.
    const always = !first && info?.default === 'none';
    const link = always && !o.touched ? '' : `<p class="hrq-scope-line"><button type="button" class="link" id="hrq-scope-link" data-hrq="scope-toggle" aria-expanded="${c.open}"${
        c.open ? ' aria-controls="hrq-scope"' : ''}>${esc(c.open ? S.reset : S.change)}</button></p>`;
    if (!c.open) return link;
    const option = (name: 'which' | 'what', value: string, checked: boolean, label: string, hint: string, off = false): string =>
        `<label class="sel-opt" data-sel-form="row"><input type="radio" name="hrq-${name}" data-hrq-${name}="${value}"${checked ? ' checked' : ''}${off ? ' disabled' : ''}>`
        + `<span>${esc(label)}<small>${esc(hint)}</small></span></label>`;
    const group = (name: string, inner: string): string => `<fieldset class="hrq-scope"><legend>${esc(name)}</legend>${inner}</fieldset>`;
    let which = '';
    if (!first && info) {
        const left = houseScopeOffered(info).filter(s => s.unpassed);
        const offered = houseScopeOffered(info);
        const few = c.which === 'unpassed' && left.length
            ? `<ul class="hrq-few">${left.slice(0, FEW).map(s => `<li${s.lang ? ` lang="${esc(s.lang)}"` : ''}>${esc(s.text)}</li>`).join('')}${
                left.length > FEW ? `<li>${esc(S.andMore(left.length - FEW))}</li>` : ''}</ul>` : '';
        const retry = o.failed
            ? `<p class="hrq-sub">${esc(strings.houses.regions.src.err.loadFailed)} <button type="button" class="link" data-hrq="scope-retry">${esc(strings.sync.retry)}</button></p>` : '';
        const name = info.region?.name ?? '';
        which = (always ? '' : option('which', 'unpassed', c.which === 'unpassed', S.unpassed, S.unpassedHint(info.counts.new, houseScopeUnfinished(info))) + few)
            + (offered.length || o.canAdd ? option('which', 'selected', c.which === 'selected', S.selected, S.selectedHint(name), o.failed && c.which !== 'selected') : '')
            + retry
            + (c.which === 'selected' ? sourcesHtml(info, c, o.canAdd, o.now) : '')
            + option('which', 'all', c.which === 'all', S.all, S.allHint)
            + (c.which === 'all' ? `<p class="hrq-sub">${esc(S.allKeep)}</p>` : '');
        which = group(S.which, which);
    }
    const what = option('what', 'house', c.what === 'house', S.house, S.houseHint) + option('what', 'people', c.what === 'people', S.people, S.peopleHint)
        + (c.what === 'people' ? `<p class="hrq-sub">${esc(S.living)}</p>` : '')
        + (first && o.neighbours ? `<p class="hrq-sub">${esc(S.withNeighbours)}</p>` : '');
    return `${link}<div id="hrq-scope">${which}${group(S.what, what)}</div>`;
}

/** "4 of 12 chosen · about 20 min" under the list. */
export function houseScopeCountText(info: HouseScopeInfo, c: HouseScopeChoice): string {
    const est = houseScopeEstimate(info, c);
    return strings.houses.req.scope.count(c.picked.size, houseScopeOffered(info).length, est ? houseWorkDuration(est.minutes) : '');
}

function sourcesHtml(info: HouseScopeInfo, c: HouseScopeChoice, canAdd: boolean, now: Date): string {
    const S = strings.houses.req.scope;
    const groups = houseScopeGroups(info).map((g, i) => `<div role="group" aria-labelledby="hrq-kind-${i}"><p class="hrq-kind" id="hrq-kind-${i}">${esc(sourceKindLabel(g.kind))}</p>`
        + g.rows.map(s => `<label class="hrq-src"><input type="checkbox" data-hrq-src="${esc(s.id)}"${c.picked.has(s.id) ? ' checked' : ''}>`
            + `<span class="hrq-src-t"><span class="hrq-src-text"${s.lang ? ` lang="${esc(s.lang)}"` : ''}>${esc(s.text)}</span>`
            + `<span class="hrq-src-meta">${esc(houseScopeMeta(s, now))}</span></span></label>`).join('') + '</div>').join('');
    return `<div class="hrq-srcs">${groups}</div><p class="hrq-count" id="hrq-count" role="status">${esc(houseScopeCountText(info, c))}</p>`
        + `<p class="hrq-sub">${esc(S.manualNote(info.counts.person))}${canAdd ? ` <button type="button" class="link" data-hrq="scope-add">${esc(S.addToList)}</button>` : ''}</p>`;
}
