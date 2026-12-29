/**
 * The sources of one region (spec 210 §1, §2): what the window's second level says of the list the research gave
 * (`house-sources-bridge.ts`) — the groups by kind, the line under a source, what its row unfolds to. Plain data in,
 * text out; a source's own words are shown as they are (many in the agent's English, `lang`).
 */

import { strings } from '../strings.js';
import type { HouseSourceKind, HouseSourceWho } from '../house-bridge.js';
import { HOUSE_SOURCE_KINDS } from '../house-bridge.js';
import {
    SOURCE_TEXT_MAX, SOURCE_URL_MAX, SOURCE_YEARS_MAX, type HouseSourceFieldError, type HouseSourcesList, type RegionSourceRow,
} from '../house-sources-bridge.js';
import { safeHttpUrl } from '../validation.js';
import { regionDay } from './houses-regions-view.js';

/** The kinds in the order of the groups; "Other" (no kind) comes after them. */
export const SOURCE_KIND_ORDER: readonly HouseSourceKind[] = HOUSE_SOURCE_KINDS;

export function sourceKindLabel(kind: HouseSourceKind | undefined): string {
    return strings.houses.regions.src.kind[kind ?? 'other'];
}

/** Whether the research uses it: not excluded, and it answers. */
export const sourceApplies = (row: RegionSourceRow): boolean => !row.dropped && !row.invalid;

export interface SourceGroup {
    kind: HouseSourceKind | undefined;
    rows: RegionSourceRow[];
    /** Without a source: why; `add`: it was looked for in vain, one can be added right here. */
    none?: { text: string; add: boolean };
}

/** The groups of a list: every kind with its sources (or why it has none), the others, and what does not apply. */
export function sourceGroups(list: HouseSourcesList): { groups: SourceGroup[]; off: RegionSourceRow[] } {
    const S = strings.houses.regions.src;
    const groups: SourceGroup[] = SOURCE_KIND_ORDER.map(kind => {
        const all = list.sources.filter(r => r.kind === kind);
        const rows = all.filter(sourceApplies);
        if (rows.length) return { kind, rows };
        if (all.length) return { kind, rows, none: { text: all.every(r => r.dropped) ? S.onlyDropped(all.length) : S.onlyOff, add: true } };
        const missing = list.missing.find(m => m.kind === kind);
        if (missing || list.searched.includes(kind)) return { kind, rows, none: { text: S.missing(missing?.where ?? ''), add: true } };
        return { kind, rows, none: { text: S.notYet, add: false } };
    });
    const other = list.sources.filter(r => !r.kind && sourceApplies(r));
    if (other.length) groups.push({ kind: undefined, rows: other });
    return { groups, off: list.sources.filter(r => !sourceApplies(r)) };
}

/** The line under a source: its years, who goes through it, where it comes from; of one that does not apply, why. */
export function sourceMeta(row: RegionSourceRow, now: Date): string {
    const S = strings.houses.regions.src;
    if (row.dropped) return S.droppedMeta(regionDay(row.dropped.at, now), row.dropped.why ?? '');
    if (row.invalid) return S.invalidMeta(regionDay(row.invalid.since, now), row.invalid.why);
    return [row.years, S.who[row.who], S.origin[row.origin]].filter(Boolean).join(' · ');
}

export interface SourceFact { label: string; text: string; href?: string; lang?: string }

/** What a row unfolds to, beside its whole text. */
export function sourceFacts(row: RegionSourceRow, now: Date): SourceFact[] {
    const { f, droppedMeta, invalidMeta } = strings.houses.regions.src;
    const facts: SourceFact[] = [];
    if (row.url) facts.push({ label: f.where, text: row.url, href: row.url });
    else if (row.where) facts.push({ label: f.where, text: row.where, ...(row.lang ? { lang: row.lang } : {}) });
    facts.push({ label: f.years, text: row.years ?? f.noYears });
    facts.push({ label: f.who, text: row.who === 'person' ? f.whoPerson : f.whoResearch });
    facts.push({
        label: f.origin,
        text: row.origin === 'supplied' ? f.suppliedNote : row.origin === 'found' ? f.foundNote : f.added(regionDay(row.addedAt, now)),
    });
    // The research never opens what a person goes through by hand: "not opened yet" would promise it.
    if (row.openedAt || row.who === 'research') facts.push({ label: f.opened, text: regionDay(row.openedAt, now) || f.never });
    if (row.dropped) facts.push({ label: f.dropped, text: droppedMeta(regionDay(row.dropped.at, now), row.dropped.why ?? '') });
    if (row.invalid) facts.push({ label: f.invalid, text: invalidMeta(regionDay(row.invalid.since, now), row.invalid.why) });
    return facts;
}

/** What is said over the list: it is only the default, there is nothing in it, it is being put together. */
export function sourcesNotes(list: HouseSourcesList): { building: boolean; default: boolean; empty: boolean; supplied: boolean } {
    const building = list.building === true || list.region.state === 'queued' || list.region.state === 'running';
    const none = !building && list.region.state === 'none';
    return {
        building,
        default: none && list.sources.length > 0 && list.sources.every(r => r.origin === 'supplied'),
        empty: none && !list.sources.length && !list.missing.length && list.region.base === 'guide',
        supplied: list.sources.some(r => r.origin === 'supplied'),
    };
}

/** The way from a region to its sources: how many apply, when the research says so. */
export function sourceLinkLabel(sources: number | undefined): string {
    const W = strings.houses.regions.w;
    return sources === undefined ? W.linkNone : W.link(sources);
}

/** What of a source its row lets a person do: one own whole, a supplied or found one its address and years. */
export function sourceActs(row: RegionSourceRow): ('edit' | 'fix' | 'drop' | 'restore' | 'delete')[] {
    const { can } = row;
    if (row.dropped) return ['restore', ...(can.delete ? ['delete' as const] : [])];
    return [
        ...(can.text ? ['edit' as const] : can.url || can.years ? ['fix' as const] : []),
        ...(can.drop ? ['drop' as const] : []), ...(can.delete ? ['delete' as const] : []),
    ];
}

/** A source named in a sentence: its text, a long one by its beginning. */
export function sourceName(text: string): string {
    const chars = [...text];
    return chars.length > 120 ? `${chars.slice(0, 117).join('').trimEnd()}…` : text;
}

export interface SourceFields { kind: HouseSourceKind | ''; text: string; url: string; years: string; who: HouseSourceWho }
export type SourceField = 'kind' | 'text' | 'url' | 'years';

/** The field a refusal of the research is about. */
export const sourceErrorField = (e: HouseSourceFieldError): SourceField | null =>
    (e === 'source.readonly' ? null : e.slice(0, e.indexOf('.')) as SourceField);

/** What is wrong with the fields before they are sent, as the research would refuse them; `fix`: the address and years alone. */
export function houseSourceFieldErrors(f: SourceFields, fix = false): Partial<Record<SourceField, HouseSourceFieldError>> {
    const url = f.url.trim(), text = f.text.trim();
    const wrongUrl = (): HouseSourceFieldError | undefined => {
        if (!url) return !fix && f.who === 'research' ? 'url.missing' : undefined;
        if (url.length > SOURCE_URL_MAX) return 'url.long';
        if (!/^https?:\/\//i.test(url)) return 'url.scheme';
        if (/^https?:\/\/[^/?#]*@/i.test(url)) return 'url.login';
        return safeHttpUrl(url) ? undefined : 'url.scheme';
    };
    const all: [SourceField, HouseSourceFieldError | undefined | false][] = [
        ['kind', !fix && !f.kind && 'kind.missing'],
        ['text', !fix && (!text ? 'text.empty' : text.length > SOURCE_TEXT_MAX && 'text.long')],
        ['url', wrongUrl()],
        ['years', f.years.trim().length > SOURCE_YEARS_MAX && 'years.long'],
    ];
    return Object.fromEntries(all.filter(([, e]) => e));
}

/** Why a field cannot be taken, in the app's words. */
export function sourceFieldErrorText(e: HouseSourceFieldError, text: string): string {
    const F = strings.houses.regions.src.form;
    switch (e) {
        case 'kind.missing': return F.errKind;
        case 'text.empty': return F.errText;
        case 'text.long': return F.errLong(Math.max(1, text.trim().length - SOURCE_TEXT_MAX));
        case 'url.scheme': return F.errUrl;
        case 'url.login': return F.errUrlLogin;
        case 'url.missing': return F.errUrlMissing;
        case 'url.long': return F.errUrlLong;
        case 'years.long': return F.errYearsLong;
        default: return strings.live.waitingWrite.writeFailed;
    }
}
