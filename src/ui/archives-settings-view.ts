/**
 * The archives of a research as HTML (spec 206): the group in "Research for
 * this tree", the list of the window "Archives" and the detail of one archive.
 * Plain data in, HTML out; `archives-settings-ui.ts` reads and shows it.
 *
 * An archive by hand only looks like any other: nothing in the list nor in the
 * detail says that it could be otherwise. What this version does not know is
 * said to be unknown, never shown as a permission.
 */

import { strings, type Language } from '../strings.js';
import { timeOfDay } from '../format.js';
import {
    ARCHIVES_COMMON_ORDER, archiveByCommon, archiveChosen, archiveRefusal, archiveRoutesShown, archiveTime, archivesMatch, archivesOrder,
    type ArchiveItem, type ArchiveRoute, type ArchiveRouteNow, type ArchiveSaid, type ArchivesCommon, type ArchivesList,
} from '../research-archives.js';
import { MODAL_BACK_CHEVRON } from './modal-back.js';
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
    failed?: 'busy' | 'failed' | null;
    lang: Language;
    /** The choices can be changed here (else they are only shown). */
    write: boolean;
    /** A choice on its way to the research: shown at once, dashed and locked. */
    ask?: ArchivesChoice | null;
    /** The last choice the research confirmed, said as long as it holds. */
    ok?: (ArchivesChoice & { text: string }) | null;
}

/** A choice: of an archive's way (`key` the archive), or for the archives without a decision (`key` ''). */
export interface ArchivesChoice {
    key: string;
    value: string;
}

/** Every write of the window (switch-pend.ts); while one is on its way the other choices are locked. */
export const ARCHIVES_PEND = 'archives:';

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

function optDesc(route: ArchiveRoute): string {
    const t = T();
    return { direct: t.dDirect, slow: t.dSlow, browser: t.dBrowser, manual: t.dManual }[route];
}

/** How the images come now, in a sentence's words. */
export function archiveRouteText(item: ArchiveItem): string {
    const t = T();
    return item.route === 'other' ? t.routeOther : item.route === 'ask' ? t.commonAsk : t.route[item.route];
}

/** Who decided the way, for the list's row ('' when it is not known). */
export function archiveWho(item: ArchiveItem, common: ArchivesCommon | null, lang: Language): string {
    const t = T();
    if (item.route === 'other') return '';
    if (archiveRefusal(item)) return t.whoRefused;
    if (item.route === 'none') return t.whoTerms;
    if (item.by === 'person') return item.decided ? t.whoDecided(archiveDay(item.decided.at, lang)) : '';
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

/** The rows: those the research uses, then the others (none used: one list of all); the search narrows both. */
export function archivesRowsHtml(v: ArchivesView, query: string): string {
    const t = T();
    if (!v.list) return '';
    const shown = archivesOrder(v.list.items.filter(i => archivesMatch(i, query)), v.lang);
    const q = query.trim();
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
    const seg = ARCHIVES_COMMON_ORDER.map((c, i) => `<button type="button" class="sel-opt" data-sel-form="seg" role="radio" data-common="${c}" aria-checked="${c === now}"`
        + ` tabindex="${c === now || (!now && i === 0) ? 0 : -1}"${off}${choiceAttrs('', c === asked, v)}>${esc(commonLabel(c))}</button>`).join('');
    return `<section class="archives-common-box"><h3 class="settings-sub" id="archives-common-title">${esc(t.commonTitle)}</h3>`
        + `<div class="sel-seg archives-common" role="radiogroup" aria-labelledby="archives-common-title">${seg}</div>`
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
    return `<p class="archives-state" role="status">${esc(v.failed === 'busy' ? t.readBusy : t.readFailed)}`
        + ` <button type="button" class="link-button" id="archives-retry">${esc(strings.treeSettings.booksRetry)}</button></p>`;
}

/** The body of the window showing the list. */
export function archivesListHtml(v: ArchivesView, query: string): string {
    const t = T();
    if (!v.list) {
        return stateHtml(v) || `<p class="archives-state" role="status"><i class="busy-spin" aria-hidden="true"></i> ${esc(strings.busy.generic)}</p>`;
    }
    const empty = v.list.items.some(i => i.used) ? '' : `<p class="archives-p">${esc(t.empty)}</p>`;
    return stateHtml(v) + empty + archivesCommonHtml(v)
        + `<div class="archives-find"><input type="search" id="archives-search" value="${esc(query)}" placeholder="${esc(t.search)}" aria-label="${esc(t.search)}"`
        + ` autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="search"></div>`
        + `<div id="archives-rows">${archivesRowsHtml(v, query)}</div>`;
}

// ==================== THE DETAIL ====================

/** Why the way is what it is, in one sentence (or two). */
export function archiveWhyText(item: ArchiveItem): string {
    const t = T();
    const { kind, refuses } = item.reason;
    const human = refuses?.humanCheck ? ` ${t.humanCheck}` : '';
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
function saidHtml(said: ArchiveSaid, lang: Language): string {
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

/** Who decided and since when; without the research running also when the state was last known. */
function nowLine(item: ArchiveItem, v: ArchivesView): string {
    const t = T();
    const checked = archiveDay(item.reason.checked, v.lang);
    const decided = item.by === 'person' && item.decided ? t.nowDecided(archiveDay(item.decided.at, v.lang), item.decided.where) : '';
    const known = !v.up && v.at !== null ? t.lastKnown(archiveDay(v.at, v.lang), timeOfDay(v.at, v.lang)) : '';
    let line: string;
    if (item.route === 'other' || archiveRefusal(item) || (item.by === 'person' && item.route !== 'none')) line = decided;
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
    const shown = archiveRoutesShown(item);
    if (shown.length === 0) return '';
    const asked = v.ask?.key === item.key ? v.ask.value : null;
    const chosen = asked ?? archiveChosen(item);
    const strom = lowerFirst(optLabel(item.defaultRoute));
    const known = item.defaultRoute !== 'other';
    const tiles = shown.map(r => {
        const title = r === 'default' ? t.optDefault : optLabel(r);
        const desc = r !== 'default' ? optDesc(r)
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
    const effect = !v.up || !v.write ? '' : item.browser === 'not-connected' ? t.effectNow : `${t.effectTasks} ${t.effectNow}`;
    return `<div class="archives-tiles" role="radiogroup" aria-labelledby="archives-h-route">${tiles}</div>${writeNoteHtml(item.key, archiveChosen(item), v)}${cannot}`
        + (effect ? `<p class="archives-note">${esc(effect)}</p>` : '');
}

function section(id: string, title: string, body: string): string {
    return `<section class="archives-sec"><h3 class="settings-sub" id="archives-h-${id}">${esc(title)}</h3>${body}</section>`;
}

/** How the images of an archive without a choice are saved ('' where there is nothing to say). */
function howHtml(item: ArchiveItem): string {
    const t = T();
    if (item.route === 'none') return section('how', t.hHow, `<p class="archives-p">${esc(t.howNone)}</p>`);
    if (item.route !== 'manual') return '';
    const first = item.waiting.first;
    const waiting = item.waiting.n > 0 && first ? `<p class="archives-p">${esc(t.waitingFirst(item.waiting.n, first.id, first.title))}</p>` : '';
    return section('how', t.hHow, `<p class="archives-p">${esc(item.reason.kind === 'unknown' ? t.dManual : t.howManual)}</p>${waiting}`);
}

/** The body of the window showing one archive. */
export function archiveDetailHtml(item: ArchiveItem, v: ArchivesView): string {
    const t = T();
    const line = nowLine(item, v);
    const refusal = archiveRefusal(item);
    const at = refusal ? archiveTime(refusal.at) : null;
    const refused = at === null ? '' : refusal!.answer
        ? t.paused(archiveDay(at, v.lang), timeOfDay(at, v.lang), refusal!.answer)
        : t.pausedNoAnswer(archiveDay(at, v.lang), timeOfDay(at, v.lang));
    const why = item.route === 'other' ? '' : `<p class="archives-p">${esc(archiveWhyText(item))}</p>`;
    const said = [item.reason, ...item.reason.more ?? []].map(s => saidHtml(s, v.lang)).join('');
    const tiles = archiveRouteTilesHtml(item, v);
    return (v.up ? stateHtml(v) : '')
        + section('now', t.hNow, `<p class="archives-now">${esc(archiveRouteText(item))}</p>`
            + (line ? `<p class="archives-note">${esc(line)}</p>` : '')
            + (refused ? `<p class="archives-p">${esc(refused)}</p>` : ''))
        + (why || said ? section('why', t.hWhy, why + said) : '')
        + (tiles ? section('route', t.hRoute, (v.up ? '' : `<p class="archives-note">${esc(t.downDetail)}</p>`) + tiles) : writeNoteHtml(item.key, archiveChosen(item), v) + howHtml(item));
}

/** The window's header: the list's title and its line, or the way back, the archive's name and its websites. */
export function archivesHeadHtml(item: ArchiveItem | null): string {
    const t = T();
    if (!item) {
        return `<h2 id="research-archives-title">${esc(t.winTitle)}</h2><div class="audit-log-subtitle">${esc(t.winSub)}</div>`;
    }
    return `<button type="button" class="modal-back archives-back" id="archives-back">${MODAL_BACK_CHEVRON}<span>${esc(t.back)}</span></button>`
        + `<h2 id="research-archives-title" tabindex="-1">${esc(item.name)}</h2>`
        + `<div class="audit-log-subtitle">${esc(item.hosts.join(' · '))}</div>`;
}
