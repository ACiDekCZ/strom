/**
 * The archives of a research as HTML (spec 206): the group in "Research for
 * this tree", the list of the window "Archives" and the detail of one archive.
 * Plain data in, HTML out; `archives-settings-ui.ts` reads and shows it.
 *
 * An archive by hand only looks like any other: nothing in the list says that it
 * could be otherwise, and its detail only by the last row, where the running
 * research says so (`archiveSignRowShown`). What this version does not know is
 * said to be unknown, never shown as a permission.
 */

import { getCurrentLanguage, joinAnd, strings, type Language } from '../strings.js';
import { timeOfDay } from '../format.js';
import {
    ROUTE_STATES, archiveByCommon, archiveChosen, archiveRefusal, archiveRoutesShown, archiveSignRowShown, archiveTime, archivesCommonShown, archivesMatch, archivesOrder, signCoversAll, routeStateOf,
    type ArchiveHold, type ArchiveItem, type ArchiveKept, type ArchiveRoute, type ArchiveRouteNow, type ArchiveSaid, type ArchiveSigned, type ArchivesCommon, type ArchivesList, type RouteState,
} from '../research-archives.js';
import { researchLinkMark } from '../research-link.js';
import { MODAL_BACK_CHEVRON } from './modal-back.js';
import { researchActionLabel } from './research-open-mark.js';
import { stateChips, stateFilterEmptyHtml, stateFilterHtml } from './state-filter.js';
import { anyPend, isPend, pendAttrs, pendRefusalHtml, pendStatusHtml } from './switch-pend.js';

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const T = (): typeof strings.treeSettings.archives => strings.treeSettings.archives;

/** The window's state as it is shown. */
export interface ArchivesView {
    /** The list as last read; null: none known. */
    list: ArchivesList | null;
    /** When it was read. */
    at: number | null;
    /** The research's bridge answers. */
    up: boolean;
    /** The last read did not succeed although the research runs. */
    failed?: 'busy' | 'failed' | 'computer' | null;
    lang: Language;
    /** The choices can be changed here (else they are only shown). */
    write: boolean;
    /** A choice on its way to the research: shown at once, dashed and locked. */
    ask?: ArchivesChoice | null;
    /** The last choice the research confirmed, said as long as it holds. */
    ok?: (ArchivesChoice & { text: string }) | null;
    /** This is a device of the home network, not the computer with the research; `pc` its computer's name ('' not known). */
    device?: boolean;
    pc?: string;
    /** A signature can be taken back here (else its button is not drawn). */
    revoke?: boolean;
    /** The archives the running research has just said can be signed (their keys); never of the last known state. */
    signable?: ReadonlySet<string>;
    /** The research's window can be opened from here to return an archive to its usual treatment (its link is on offer). */
    back?: boolean;
    /** What has just happened to the signature of an archive (`key`), said in its detail; `n`: the tasks that went back by it. */
    note?: { key: string; kind: 'declined' | 'revoked' | 'changed' | 'signed'; at: number; n?: number } | null;
    /** The research tells what a signature covers (`archives.sign.scope`); without it the detail speaks of images as before. */
    scope?: boolean;
}

/** A choice: of an archive's way (`key` the archive), or for the archives without a decision (`key` ''). */
export interface ArchivesChoice {
    key: string;
    value: string;
}

/** Every write of the window (switch-pend.ts); while one is on its way the other choices are locked. */
export const ARCHIVES_PEND = 'archives:';

/** A signature being taken back. */
export function archiveRevokePendKey(key: string): string {
    return `${ARCHIVES_PEND}revoke:${key}`;
}

export function archivesPendKey(key: string): string {
    return key ? `${ARCHIVES_PEND}route:${key}` : `${ARCHIVES_PEND}common`;
}

/** Under a choice: it is being saved, the refusal with "Try again", or that the research confirmed. */
function writeNoteHtml(key: string, now: string | null, v: ArchivesView): string {
    const pend = archivesPendKey(key);
    if (isPend(pend)) return `<div class="archives-write">${pendStatusHtml(pend)}</div>`;
    const refusal = pendRefusalHtml(pend);
    if (refusal) return refusal;
    if (!v.ok || v.ok.key !== key || v.ok.value !== now) return '';
    return `<p class="research-stories-note research-readtask-note is-ok" role="status"><span class="research-readtask-ok" aria-hidden="true">✓</span><span>${esc(v.ok.text)}</span></p>`;
}

/** The attributes of one choice: the asked one dashed while it is written, all of them at rest then or when nothing can be changed. */
function choiceAttrs(key: string, asked: boolean, v: ArchivesView): string {
    if (!v.up || !v.write) return ' aria-disabled="true"';
    if (asked && isPend(archivesPendKey(key))) return pendAttrs(archivesPendKey(key));
    return anyPend(ARCHIVES_PEND) ? ' aria-disabled="true"' : '';
}

/** A day as the app writes it ("20. 12. 2026"); '' when it is not one. */
export function archiveDay(at: string | number | null | undefined, lang: Language): string {
    const t = typeof at === 'string' ? archiveTime(at) : at ?? null;
    return t === null ? '' : new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'numeric', year: 'numeric' }).format(t);
}

const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

function commonLabel(common: ArchivesCommon | null): string {
    const t = T();
    return common === 'auto' ? t.commonAuto : common === 'ask' ? t.commonAsk : common === 'manual' ? t.commonManual : '–';
}

function optLabel(route: ArchiveRouteNow): string {
    const t = T();
    switch (route) {
        case 'direct': return t.optDirect;
        case 'slow': return t.optSlow;
        case 'browser': return t.optBrowser;
        case 'manual': return t.optManual;
        case 'ask': return t.commonAsk;
        case 'none': return t.route.none;
        case 'signed': return t.route.signed;
        default: return t.routeOther;
    }
}

/** On a device: which computer "this computer" is ("on the computer Attic"); null on that computer itself. */
function elsewhere(v: Pick<ArchivesView, 'device' | 'pc'>): string | null {
    const t = T();
    return !v.device ? null : v.pc ? t.where(v.pc) : t.whereResearch;
}

function optDesc(route: ArchiveRoute, v: ArchivesView): string {
    const t = T();
    const w = elsewhere(v);
    return { direct: t.dDirect, slow: t.dSlow, browser: w === null ? t.dBrowser : t.dBrowserDevice(w), manual: t.dManual }[route];
}

/** On a device: a milder way exists, on the computer with the research ('' where nothing milder can be chosen anywhere). */
function milderHtml(more: boolean): string {
    return more ? `<p class="archives-note archives-milder">${esc(T().deviceMilder)}</p>` : '';
}

/** Nothing can be downloaded: the downloader is not written, and nothing else shuts the archive (that is said then). */
function notYet(item: ArchiveItem): boolean {
    return !!item.unfinished && item.route !== 'manual' && item.route !== 'none' && item.route !== 'signed' && item.route !== 'other';
}

/** How the images come now, in a sentence's words. */
export function archiveRouteText(item: ArchiveItem): string {
    const t = T();
    if (notYet(item)) return t.routeUnfinished;
    return item.route === 'other' ? t.routeOther : item.route === 'ask' ? t.commonAsk : t.route[item.route];
}

/** Who decided the way, for the list's row ('' when it is not known). */
export function archiveWho(item: ArchiveItem, common: ArchivesCommon | null, lang: Language): string {
    const t = T();
    if (item.route === 'other') return '';
    if (item.signed) return t.whoSigned(archiveDay(item.signed.at, lang));
    if (item.route === 'signed') return '';
    if (item.paused) return t.whoPaused(archiveDay(item.paused.at, lang));
    if (item.lapsed) return t.whoLapsed(archiveDay(item.lapsed.at, lang));
    if (archiveRefusal(item)) return t.whoRefused;
    if (notYet(item)) return t.whoUnfinished;
    if (item.route === 'none' && !item.kept) return t.whoTerms;
    if (item.by === 'person') return item.decided ? t.whoDecided(archiveDay(item.decided.at, lang)) : '';
    if (item.kept) return item.kept.by === 'person' ? t.whoKeptPerson : item.kept.unknown ? t.whoUnknown : t.whoKept;
    if (item.reason.kind === 'unknown') return t.whoUnknown;
    return archiveByCommon(item, common) ? t.whoCommon : t.whoDefault;
}

// ==================== THE GROUP ====================

/** The group "Archives" in "Research for this tree". */
export function archivesGroupHtml(o: { used: number; common: ArchivesCommon | null; open: boolean }): string {
    const t = T();
    const common = o.common ? lowerFirst(commonLabel(o.common)) : commonLabel(null);
    return `
        <details class="research-group research-archives-group" id="research-archives-group"${o.open ? ' open' : ''}>
            <summary class="research-group-summary">
                <span class="research-group-caret" aria-hidden="true"></span>
                <span class="research-group-title">${esc(t.group)}</span>
                <span class="research-group-value"><span class="research-group-value-full">${esc(t.groupSum(o.used, common))}</span><span class="research-group-value-short">${esc(t.groupSumShort(o.used))}</span></span>
            </summary>
            <div class="research-archives" id="research-archives">
                <p class="settings-desc">${esc(t.groupDesc)}</p>
                <p class="research-archives-line">${esc(t.groupLine(o.used, common))}</p>
                <button type="button" class="archives-open" id="research-archives-open" aria-haspopup="dialog">${esc(t.open)}</button>
            </div>
        </details>`;
}

// ==================== THE LIST ====================

function rowHtml(item: ArchiveItem, v: ArchivesView): string {
    const who = archiveWho(item, v.list?.common ?? null, v.lang);
    return `<li><button type="button" class="archives-row" data-archive="${esc(item.key)}">`
        + `<span class="archives-row-name"><span class="archives-row-title">${esc(item.name)}</span>`
        + `<span class="archives-row-hosts">${esc(item.hosts.join(' · '))}</span></span>`
        + `<span class="archives-row-way"><span class="archives-row-route">${esc(archiveRouteText(item))}</span>`
        + `${who ? `<span class="archives-row-who">${esc(who)}</span>` : ''}</span>`
        + `<span class="archives-row-go" aria-hidden="true">›</span></button></li>`;
}

function groupHtml(title: string, items: ArchiveItem[], v: ArchivesView): string {
    return items.length === 0 ? '' : `<section class="archives-group"><h3 class="archives-group-title">${esc(title)}</h3>`
        + `<ul class="archives-rows">${items.map(i => rowHtml(i, v)).join('')}</ul></section>`;
}

/** The states of the list as chips (spec 211 K4), '' while there is nothing to choose between. */
function archivesFilterHtml(items: readonly ArchiveItem[], picked: RouteState | ''): string {
    const f = T().filter;
    return stateFilterHtml({ chips: stateChips(items, routeStateOf, ROUTE_STATES), total: items.length, picked, title: f.title, all: f.all, label: s => f.state[s] });
}

/** The rows: those the research uses, then the others (none used: one list of all); the search and the state narrow both. */
export function archivesRowsHtml(v: ArchivesView, query: string, picked: RouteState | '' = ''): string {
    const t = T();
    if (!v.list) return '';
    const shown = archivesOrder(v.list.items.filter(i => (!picked || routeStateOf(i) === picked) && archivesMatch(i, query)), v.lang);
    const q = query.trim();
    if (shown.length === 0 && picked) return stateFilterEmptyHtml(t.filter.empty(t.filter.state[picked], q), t.filter.clear);
    if (shown.length === 0) {
        return `${q ? `<p class="archives-p">${esc(t.searchNone(q))}</p>` : ''}<p class="archives-p archives-p--soft">${esc(t.searchMore)}</p>`;
    }
    if (!v.list.items.some(i => i.used)) return groupHtml(t.all(shown.length), shown, v);
    const used = shown.filter(i => i.used);
    const others = shown.filter(i => !i.used);
    return groupHtml(t.used(used.length), used, v) + groupHtml(t.others(others.length), others, v);
}

/** The choice for archives nobody decided about: three values, what it is for, how many archives it touches. */
export function archivesCommonHtml(v: ArchivesView): string {
    const t = T();
    const asked = v.ask?.key === '' ? v.ask.value : null;
    const now = asked ?? v.list!.common;
    const off = !v.up || !v.write ? ' disabled' : '';
    const real = v.list!.common;
    const shown = archivesCommonShown(real, v.device);
    const seg = shown.map((c, i) => `<button type="button" class="sel-opt" data-sel-form="seg" role="radio" data-common="${c}" aria-checked="${c === now}"`
        + ` tabindex="${c === now || (!now && i === 0) ? 0 : -1}"${off}${choiceAttrs('', c === asked, v)}>${esc(commonLabel(c))}</button>`).join('');
    return `<section class="archives-common-box"><h3 class="settings-sub" id="archives-common-title">${esc(t.commonTitle)}</h3>`
        // Nothing stricter to choose (a device, by hand already): the value alone.
        + (shown.length > 1 ? `<div class="sel-seg archives-common" role="radiogroup" aria-labelledby="archives-common-title">${seg}</div>`
            : `<p class="archives-p archives-common-now">${esc(commonLabel(real))}</p>`)
        + milderHtml(real !== null && shown.length < archivesCommonShown(real).length)
        + writeNoteHtml('', v.list!.common, v)
        + `<p class="archives-note">${esc(t.commonDesc)} ${esc(t.commonCount(v.list!.commonAffected))}</p></section>`;
}

/** What stands above the list: the research does not run, or the last read did not succeed. */
function stateHtml(v: ArchivesView): string {
    const t = T();
    if (!v.up) {
        const text = v.list && v.at !== null ? t.down(archiveDay(v.at, v.lang), timeOfDay(v.at, v.lang)) : t.downNone;
        return `<p class="archives-state" role="status">${esc(text)}</p>`;
    }
    if (!v.failed) return '';
    if (v.failed === 'computer') return `<p class="archives-state" role="status">${esc(t.readComputer)}</p>`;
    return `<p class="archives-state" role="status">${esc(v.failed === 'busy' ? t.readBusy : t.readFailed)}`
        + ` <button type="button" class="link-button" id="archives-retry">${esc(strings.treeSettings.booksRetry)}</button></p>`;
}

/** The body of the window showing the list. */
export function archivesListHtml(v: ArchivesView, query: string, picked: RouteState | '' = ''): string {
    const t = T();
    if (!v.list) {
        return stateHtml(v) || `<p class="archives-state" role="status"><i class="busy-spin" aria-hidden="true"></i> ${esc(strings.busy.generic)}</p>`;
    }
    const empty = v.list.items.some(i => i.used) ? '' : `<p class="archives-p">${esc(t.empty)}</p>`;
    return stateHtml(v) + empty + archivesCommonHtml(v)
        + `<div class="archives-find"><input type="search" id="archives-search" value="${esc(query)}" placeholder="${esc(t.search)}" aria-label="${esc(t.search)}"`
        + ` autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="search">${archivesFilterHtml(v.list.items, picked)}</div>`
        + `<div id="archives-rows">${archivesRowsHtml(v, query, picked)}</div>`;
}

// ==================== THE DETAIL ====================

/** What holds an archive stricter, by its name where it has one. */
function holdText(h: ArchiveHold): string {
    const t = T().kept;
    switch (h.by) {
        case 'tree': return h.site ? t.holdBook(h.name ?? '', h.site) : t.holdRecord(h.name ?? '');
        case 'connector': return t.holdConnector(h.name ?? '');
        case 'host': return t.holdSite;
        default: return t.holdOther;
    }
}

/** Why an archive is treated more strictly than its terms (or any archive with unknown terms) would be: whose it is, what holds it. */
function keptText(kept: ArchiveKept, lang: Language): string {
    const t = T().kept;
    const whose = kept.by === 'person' ? t.byPerson : kept.by === 'agent' ? t.byAgent
        : kept.by === 'strom' ? (kept.connector ? t.byConnector(kept.connector) : t.byRecord) : '';
    const holds = [...new Set(kept.holds.map(holdText))];
    return [kept.unknown ? t.unknown : t.strict, whose, holds.length ? t.holds(joinAnd(lang, holds)) : ''].filter(Boolean).join(' ');
}

/** The return to the usual treatment: only in the research's window; on a device only where that is. */
function keptBackHtml(item: ArchiveItem, v: ArchivesView): string {
    const t = T().kept;
    if (!item.kept?.back || archiveRefusal(item) || !v.up || v.failed) return '';
    const w = elsewhere(v);
    if (w !== null) return `<p class="archives-note archives-kept-note">${esc(t.backDevice(w))}</p>`;
    if (!v.back) return '';
    return `<p class="archives-p">${esc(item.kept.unknown ? t.backUnknown : t.backTerms)}</p>`
        + `<button type="button" class="link-button archives-kept-back" id="archives-kept-back" data-host="${esc(item.kept.back)}">`
        + `${researchActionLabel(t.back, researchLinkMark('archive'), { size: 12 })}</button>`;
}

/** Why the way is what it is, in one sentence (or two). */
export function archiveWhyText(item: ArchiveItem): string {
    const t = T();
    const { kind, refuses } = item.reason;
    const human = refuses?.humanCheck ? ` ${t.humanCheck}` : '';
    if (item.kept) return keptText(item.kept, getCurrentLanguage()) + human;
    // Nothing is downloaded from there, so nothing is said of how it would be treated.
    if (kind === 'unknown' && item.unfinished) return t.kept.unknown;
    if (kind === 'unknown') return t.unknownWhy;
    if (item.route === 'none') return t.why.none + human;
    const mildest = item.archiveAllows[0];
    if (item.by === 'person' && mildest && mildest !== 'manual' && item.route !== 'signed') return t.whyDecided(lowerFirst(optLabel(mildest)), optLabel(item.route));
    if (kind === 'letter' && refuses?.slow) return t.why.slowLetter + human;
    if (kind === 'robots' && refuses?.all) return t.why.all + human;
    if (refuses?.ai) return (kind === 'robots' && refuses.ai.length > 0 ? t.why.ai : t.whyAiAny) + human;
    if (refuses?.selectedOnly) return t.why.selectedOnly + human;
    if (refuses?.all || refuses?.slow) return t.why.terms + human;
    if (mildest === 'direct') return t.why.allowed + human;
    if (mildest === 'slow') return t.why.limited + human;
    return t.why.terms + human;
}

/** The archive's own words, their source, the day they were checked and the link. */
export function archiveSaidHtml(said: ArchiveSaid, lang: Language): string {
    const t = T();
    const day = archiveDay(said.checked, lang);
    const source = said.kind === 'unknown' ? ''
        : said.kind === 'robots' && day ? t.srcRobots(day)
            : said.kind === 'letter' && day ? t.srcLetter(day)
                : said.source && day ? t.srcTerms(said.source, day)
                    : said.source ?? (day ? t.src(day) : '');
    const link = !said.url ? ''
        : `<a href="${esc(said.url)}" target="_blank" rel="noopener noreferrer">${esc(said.kind === 'robots' ? 'robots.txt ↗' : t.termsLink)}</a>`;
    return (said.quote ? `<blockquote class="archives-quote">${esc(t.quote(said.quote))}</blockquote>` : '')
        + (source || link ? `<p class="archives-src">${[esc(source), link].filter(Boolean).join(' · ')}</p>` : '');
}

/** The time of a moment as the app writes it. */
function clock(at: string, lang: Language): string {
    const ms = archiveTime(at);
    return ms === null ? '' : timeOfDay(ms, lang);
}

/** When it was signed, and on which computer. */
function signedLine(at: string, v: ArchivesView): string {
    const t = T();
    const w = elsewhere(v);
    const [day, time] = [archiveDay(at, v.lang), clock(at, v.lang)];
    return w === null ? t.signedSub(day, time) : t.signedSubDevice(day, time, w);
}

/** Who keeps an archive stricter and since when. */
function keptLine(kept: ArchiveKept, lang: Language): string {
    const t = T().kept;
    const day = archiveDay(kept.at, lang);
    return kept.by === 'person' ? t.nowPerson(day) : kept.by === 'agent' ? t.nowAgent(day) : kept.by === 'strom' ? t.nowStrom(day) : '';
}

/** The downloader is not written yet ('' where it is, or none is known of). */
function unfinishedHtml(item: ArchiveItem): string {
    return item.unfinished ? `<p class="archives-p archives-unfinished">${esc(T().unfinished(item.unfinished.title))}</p>` : '';
}

/** Who decided and since when; without the research running also when the state was last known. */
function nowLine(item: ArchiveItem, v: ArchivesView): string {
    const t = T();
    const checked = archiveDay(item.reason.checked, v.lang);
    const decided = item.by === 'person' && item.decided ? t.nowDecided(archiveDay(item.decided.at, v.lang), item.decided.where) : '';
    const known = !v.up && v.at !== null ? t.lastKnown(archiveDay(v.at, v.lang), timeOfDay(v.at, v.lang)) : '';
    let line: string;
    if (item.route === 'signed') line = item.signed ? signedLine(item.signed.at, v) : '';
    else if (item.paused) line = item.paused.signedAt ? t.pausedSub(archiveDay(item.paused.signedAt, v.lang)) : '';
    else if (item.route === 'other' || archiveRefusal(item) || (item.by === 'person' && item.route !== 'none')) line = decided;
    else if (notYet(item)) line = '';
    else if (item.kept) line = keptLine(item.kept, v.lang);
    else if (item.route === 'none') line = t.nowNone;
    else if (archiveByCommon(item, v.list?.common ?? null)) line = t.nowCommon;
    else if (item.reason.kind === 'unknown') line = known ? t.nowPlain : `${t.nowPlain} · ${t.whoUnknown}`;
    else if (known || !checked) line = t.nowPlain;
    else line = item.reason.kind === 'letter' ? t.nowLetter(checked) : t.nowDefault(checked);
    return [line, known].filter(Boolean).join(' · ');
}

/** The tiles of the ways to choose from (none: ''), each with what it means in practice. */
export function archiveRouteTilesHtml(item: ArchiveItem, v: ArchivesView): string {
    const t = T();
    const shown = archiveRoutesShown(item, v.device);
    if (shown.length === 0) return '';
    const asked = v.ask?.key === item.key ? v.ask.value : null;
    const chosen = asked ?? archiveChosen(item);
    const strom = lowerFirst(optLabel(item.defaultRoute));
    const known = item.defaultRoute !== 'other';
    const tiles = shown.map(r => {
        const title = r === 'default' ? t.optDefault : optLabel(r);
        const desc = r !== 'default' ? optDesc(r, v)
            : !known ? ''
                : item.by === 'person' && item.decided ? t.defaultForget(archiveDay(item.decided.at, v.lang), strom) : t.defaultNow(strom);
        const extra = r === 'browser' && item.browser === 'not-connected' ? `<span class="archives-tile-desc">${esc(t.browserNotConnected)}</span>` : '';
        const on = r === chosen;
        return `<label class="sel-opt archives-tile${on ? ' selected' : ''}" data-sel-form="tile"${choiceAttrs(item.key, r === asked, v)}>`
            + `<input type="radio" name="archives-route" value="${r}"${on ? ' checked' : ''}${!v.up || !v.write ? ' disabled' : ''}>`
            + `<span class="archives-tile-text"><span class="archives-tile-title">${esc(title)}</span>`
            + `${desc ? `<span class="archives-tile-desc">${esc(desc)}</span>` : ''}${extra}</span></label>`;
    }).join('');
    const cannot = item.browser === 'agent-cannot' && item.agent && item.archiveAllows.includes('browser') && !item.allowed.includes('browser')
        ? `<p class="archives-note">${esc(t.browserAgentCannot(item.agent))}</p>` : '';
    // Images through a browser not connected yet wait for it: no promise that the tasks return.
    const w = elsewhere(v);
    const effectNow = w === null ? t.effectNow : t.effectNowDevice(w);
    // On a device with nothing stricter left nothing changes here.
    const effect = !v.up || !v.write || shown.length < 2 ? '' : item.browser === 'not-connected' ? effectNow : `${t.effectTasks} ${effectNow}`;
    return `<div class="archives-tiles" role="radiogroup" aria-labelledby="archives-h-route">${tiles}</div>${writeNoteHtml(item.key, archiveChosen(item), v)}${cannot}`
        + milderHtml(shown.length < archiveRoutesShown(item).length)
        + (effect ? `<p class="archives-note">${esc(effect)}</p>` : '');
}

export function archiveSectionHtml(id: string, title: string, body: string): string {
    return `<section class="archives-sec"><h3 class="settings-sub" id="archives-h-${id}">${esc(title)}</h3>${body}</section>`;
}

/** How the images of an archive without a choice are saved ('' where there is nothing to say). */
function howHtml(item: ArchiveItem): string {
    const t = T();
    if (item.route === 'none') return archiveSectionHtml('how', t.hHow, `<p class="archives-p">${esc(t.howNone)}</p>`);
    if (item.route !== 'manual' && !notYet(item)) return '';
    const first = item.waiting.first;
    const waiting = item.waiting.n > 0 && first ? `<p class="archives-p">${esc(t.waitingFirst(item.waiting.n, first.id, first.title))}</p>` : '';
    return archiveSectionHtml('how', t.hHow, `<p class="archives-p">${esc(item.reason.kind === 'unknown' || notYet(item) ? t.dManual : t.howManual)}</p>${waiting}`);
}

/** The archive's refusal in a sentence; one that only asks for a pause also says until when. */
function refusedText(item: ArchiveItem, lang: Language): string {
    const t = T();
    const refusal = archiveRefusal(item);
    if (!refusal) return '';
    const [day, time] = [archiveDay(refusal.at, lang), clock(refusal.at, lang)];
    const until = item.refused?.until;
    const ends = until ? archiveTime(until) : null;
    return (refusal.answer ? t.paused(day, time, refusal.answer) : t.pausedNoAnswer(day, time))
        + (ends !== null && ends > Date.now() ? ` ${t.refusedUntil(archiveDay(ends, lang), timeOfDay(ends, lang))}` : '');
}

/** What has just happened to the signature: not given in the research's window, taken back, or not asked for at all. */
function signNoteHtml(item: ArchiveItem, v: ArchivesView): string {
    const t = T();
    if (v.note?.key !== item.key) return '';
    const [day, time] = [archiveDay(v.note.at, v.lang), timeOfDay(v.note.at, v.lang)];
    if (v.note.kind === 'declined' || v.note.kind === 'changed') {
        return `<p class="archives-p archives-sign-note" role="status">${esc(v.note.kind === 'declined' ? t.declined(day, time) : t.signChanged)}</p>`;
    }
    return `<p class="research-stories-note research-readtask-note is-ok archives-sign-note" role="status"><span class="research-readtask-ok" aria-hidden="true">✓</span>`
        + `<span>${esc(v.note.kind === 'signed' ? t.scope.requeued(v.note.n ?? 0) : [t.revoked(day, time), v.note.n ? t.scope.returned(v.note.n) : ''].filter(Boolean).join(' '))}</span></p>`;
}

/** What the archive said on the day of the signature: word for word, its source, the page of its terms as a link. */
function atSignHtml(at: Omit<ArchiveSigned, 'at'>, item: ArchiveItem, v: ArchivesView): string {
    if (!at.quoteAtSign && !at.sourceAtSign && !at.urlAtSign) return '';
    // The reason of today may be of another kind than the one signed for: the source says which it was.
    const now = item.reason.kind;
    const kind = at.urlAtSign ? 'terms' : at.sourceAtSign === 'robots.txt' ? 'robots' : now === 'letter' && !at.sourceAtSign ? 'letter' : 'terms';
    return archiveSectionHtml('atsign', T().atSign, archiveSaidHtml({
        kind,
        ...(at.quoteAtSign ? { quote: at.quoteAtSign } : {}), ...(at.sourceAtSign ? { source: at.sourceAtSign } : {}),
        ...(at.urlAtSign ? { url: at.urlAtSign } : {}),
        ...(at.checkedAtSign ? { checked: at.checkedAtSign } : {}),
    }, v.lang));
}

/** What a signature allows; one for the images alone also says what a person still does (spec 211 K2.2). */
function allowedHtml(item: ArchiveItem, v: ArchivesView): string {
    const t = T();
    const w = elsewhere(v);
    const all = !!v.scope && signCoversAll(item.signed);
    const text = all ? (w === null ? t.scope.allowed : t.scope.allowedDevice(w)) : w === null ? t.sAllowed : t.sAllowedDevice(w);
    return archiveSectionHtml('allowed', t.allowedHead, `<p class="archives-p">${esc(text)}</p>`
        + (v.scope && !all ? `<p class="archives-p">${esc(t.scope.imagesOnly)}</p>` : ''));
}

/** What a signature that does not apply now covered ('' nothing to say). */
function coveredText(item: ArchiveItem, v: ArchivesView): string {
    const was = item.paused ?? item.lapsed;
    if (!v.scope || !was) return '';
    return signCoversAll(was) ? T().scope.covered : T().scope.coveredImages;
}

/** The last row: the page of a signature (`archiveSignRowShown`). */
function ownRiskHtml(item: ArchiveItem, v: ArchivesView): string {
    const t = T();
    if (!archiveSignRowShown(item, { signable: !v.failed && !!v.signable?.has(item.key), up: v.up, device: !!v.device, scope: v.scope })) return '';
    return `<button type="button" class="link-button archives-own-risk" id="archives-own-risk">${esc(v.scope ? `${t.signTitle}…` : t.ownRisk)}</button>`;
}

/** A signed archive: what applies, whether it runs now, what is allowed, the wording then, and the way to take it back. */
function signedDetailHtml(item: ArchiveItem, v: ArchivesView): string {
    const t = T();
    const w = elsewhere(v);
    const line = nowLine(item, v);
    const idle = item.browser === 'not-connected' ? t.signedNoBrowser
        : item.browser === 'agent-cannot' && item.agent ? t.signedAgentCannot(item.agent) : '';
    const pend = archiveRevokePendKey(item.key);
    const busy = isPend(pend) ? `<div class="archives-write">${pendStatusHtml(pend)}</div>` : pendRefusalHtml(pend);
    // A research that does not run cannot take it back; one that would not take it at all has no button.
    const revoke = v.revoke === false || (v.up && !v.write) ? ''
        : `<section class="archives-sec archives-revoke"><button type="button" class="secondary" id="archives-revoke"${v.up ? pendAttrs(pend) : ' disabled'}>${esc(t.revoke)}</button>`
            + `<p class="archives-note">${esc(!v.up ? t.revokeDown : v.scope && signCoversAll(item.signed) ? t.revokeNoteAll : t.revokeNote)}</p>${busy}</section>`;
    return (v.up ? stateHtml(v) : '')
        + archiveSectionHtml('now', t.hNow, `<p class="archives-now">${esc(archiveRouteText(item))}</p>`
            + (line ? `<p class="archives-note">${esc(line)}</p>` : '') + signNoteHtml(item, v)
            + unfinishedHtml(item) + (idle ? `<p class="archives-p">${esc(idle)}</p>` : '')
            + (item.browser === 'agent-cannot' ? '' : `<p class="archives-p">${esc(t.multiFiles)}</p>`))
        + allowedHtml(item, v)
        + (item.signed ? atSignHtml(item.signed, item, v) : '') + revoke + ownRiskHtml(item, v);
}

/** The body of the window showing one archive. */
export function archiveDetailHtml(item: ArchiveItem, v: ArchivesView): string {
    const t = T();
    if (item.route === 'signed') return signedDetailHtml(item, v);
    const line = nowLine(item, v);
    const refused = refusedText(item, v.lang);
    const lapsed = item.lapsed?.signedAt ? t.lapsed(archiveDay(item.lapsed.signedAt, v.lang), archiveDay(item.lapsed.at, v.lang)) : '';
    const why = item.route === 'other' ? '' : `<p class="archives-p">${esc(archiveWhyText(item))}</p>${keptBackHtml(item, v)}`;
    const said = [item.reason, ...item.reason.more ?? []].map(s => archiveSaidHtml(s, v.lang)).join('');
    const tiles = archiveRouteTilesHtml(item, v);
    return (v.up ? stateHtml(v) : '')
        + archiveSectionHtml('now', t.hNow, `<p class="archives-now">${esc(archiveRouteText(item))}</p>`
            + (line ? `<p class="archives-note">${esc(line)}</p>` : '') + signNoteHtml(item, v)
            + (refused || lapsed ? `<p class="archives-p">${esc([refused || lapsed, coveredText(item, v)].filter(Boolean).join(' '))}</p>` : '') + unfinishedHtml(item))
        // The archive changed its terms: the new words by themselves, beside those of the day of the signature.
        + (item.lapsed ? archiveSectionHtml('why', t.hWhy, why) + (said ? archiveSectionHtml('new', t.lapsedNew, said) : '') + atSignHtml(item.lapsed, item, v)
            : why || said ? archiveSectionHtml('why', t.hWhy, why + said) : '')
        + (tiles ? archiveSectionHtml('route', t.hRoute, (v.up ? '' : `<p class="archives-note">${esc(t.downDetail)}</p>`) + tiles) : writeNoteHtml(item.key, archiveChosen(item), v) + howHtml(item))
        + ownRiskHtml(item, v);
}

/** The window's header: the list's title and its line, or the way back, the archive's name and its websites. */
export function archivesHeadHtml(item: ArchiveItem | null, v: Pick<ArchivesView, 'device' | 'pc'> = {}): string {
    const t = T();
    const w = elsewhere(v);
    if (!item) {
        return `<h2 id="research-archives-title">${esc(t.winTitle)}</h2><div class="audit-log-subtitle">${esc(w === null ? t.winSub : t.winSubDevice(w))}</div>`;
    }
    return `<button type="button" class="modal-back archives-back" id="archives-back">${MODAL_BACK_CHEVRON}<span>${esc(t.back)}</span></button>`
        + `<h2 id="research-archives-title" tabindex="-1">${esc(item.name)}</h2>`
        + `<div class="audit-log-subtitle">${esc(item.hosts.join(' · '))}</div>`;
}
