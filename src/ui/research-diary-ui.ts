/**
 * The section Diary of the Research overview (spec 142 U3, K2.1–K2.3, K3.3,
 * §17, §18): one section for the research's diary and its changes (Progress
 * before it). Over its content the views (What happened, Sessions, Changes;
 * By person once it has its content), then one day at a time — its row with
 * ‹ › and Today — and the view: the day's counts and summary sentences with
 * its sessions (folded rows that unfold into where it was searched, the new
 * people and details, the next step and the task in the research), grouped
 * and filtered by direction when the day had more than one; or the changes
 * by step. Without the diary (an older research, none with an agent, an
 * archive) only Changes, without the views. Read through the bridge
 * (`src/research-diary.ts`), no AI, no terminal: nothing here has a mark but
 * "Open the task in the research" and "Older in the research" (the
 * research's terminal).
 *
 * The research's text is set as text, never HTML, and without its ids. The
 * view shown, the sessions unfolded by hand, the direction picked and "Show
 * more" last while the overview is open (`resetDiaryView`).
 */

import { DataManager } from '../data.js';
import { strings, getCurrentLanguage } from '../strings.js';
import type { Person, PersonId } from '../types.js';
import { researchLinkMark } from '../research-link.js';
import { shownName } from '../person-name.js';
import {
    DiaryDay, DiaryEntry, DiaryFact, DiarySearch, DiaryShown, DiaryWho, diaryDayLabel, diaryOffered, diaryShown, diaryStep, diaryGo,
    localDay, noteDiaryLive, onDiaryChange, retryDiary, setDiaryLine,
} from '../research-diary.js';
import { DIARY_VIEWS, type DiaryView, diaryFound } from '../research-diary-found.js';
import type { OverviewSourceKind } from '../research-overview-source.js';
import { uiModule } from './module.js';
import { LiveFold, LiveSession, el, liveSection } from './research-ui.js';
import { segmentArrowTarget } from './live-section-edit.js';
import { setResearchActionLabel } from './research-open-mark.js';
import { topPrefs } from './live-section-prefs.js';
import { noteOverviewSectionRows } from './overview-columns-ui.js';

type Mode = 'docked' | 'overlay' | 'sheet' | 'window';

/** Sessions of a day shown before "Show N more sessions". */
export const DIARY_SESSIONS_SHOWN = 10;
/** Searches of a session shown before "and N more searches". */
export const DIARY_SEARCHES_SHOWN = 5;
/** "Loading the diary…" only after this long (a quick answer does not flash it). */
const LOADING_SHOWN_MS = 150;

/** The filter's choice: all directions, one (G…), or the sessions without one. */
type LineFilter = 'all' | 'none' | string;

/** The views the switch offers (spec 142 §18): By person comes with its content (`appendDiaryByPerson`). */
export const DIARY_VIEWS_OFFERED: readonly DiaryView[] = DIARY_VIEWS.filter(v => v !== 'persons');

/** The view a Diary opened anew starts with: What happened (the default saved by the user once there is one, §22). */
function startView(): DiaryView {
    return 'found';
}

/** Sessions unfolded or folded by hand (`${day}:${started}:${line}`), while the overview is open. */
const toggledSessions = new Set<string>();
/** Days whose every session is shown ("Show N more sessions"). */
const allShown = new Set<string>();
let lineFilter: LineFilter = 'all';
/** The picked direction's name (said in its chip on a day without it). */
let lineFilterName = '';
/** The view shown while the overview is open (switching changes nothing else: day, direction, unfolded sessions). */
let shownView: DiaryView = startView();
/** Since when the diary is being read (0: it is not), for "Loading…" after LOADING_SHOWN_MS. */
let loadingSince = 0;
let loadingTimer: ReturnType<typeof setTimeout> | null = null;

/** The overview closed (or another tree): nothing of the diary's view is kept. */
export function resetDiaryView(): void {
    toggledSessions.clear();
    allShown.clear();
    lineFilter = 'all';
    lineFilterName = '';
    shownView = startView();
    loadingSince = 0;
    if (loadingTimer) clearTimeout(loadingTimer);
    loadingTimer = null;
}

/** What the diary's view holds (the view, sessions folded by hand, days shown whole, the filter), for the overview's own window. */
export interface DiaryViewHandover {
    view: DiaryView;
    toggled: string[];
    allShown: string[];
    lineFilter: string;
    lineFilterName: string;
}

export function diaryViewHandover(): DiaryViewHandover {
    return { view: shownView, toggled: [...toggledSessions], allShown: [...allShown], lineFilter, lineFilterName };
}

/** The view shown (for the tests and the parts that draw beside it). */
export function diaryViewShown(): DiaryView {
    return DIARY_VIEWS_OFFERED.includes(shownView) ? shownView : startView();
}

/** The overview's own window takes the view the main window had (spec 142 §7). */
export function applyDiaryViewHandover(raw: unknown): void {
    resetDiaryView();
    const v = raw && typeof raw === 'object' ? raw as Partial<Record<keyof DiaryViewHandover, unknown>> : null;
    if (!v) return;
    const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string' && y.length <= 120).slice(0, 500) : []);
    if (typeof v.view === 'string' && (DIARY_VIEWS_OFFERED as readonly string[]).includes(v.view)) shownView = v.view as DiaryView;
    for (const k of strs(v.toggled)) toggledSessions.add(k);
    for (const k of strs(v.allShown)) allShown.add(k);
    if (typeof v.lineFilter === 'string' && (v.lineFilter === 'all' || v.lineFilter === 'none' || /^G\d{1,9}$/.test(v.lineFilter))) {
        lineFilter = v.lineFilter;
        lineFilterName = typeof v.lineFilterName === 'string' ? v.lineFilterName.slice(0, 200) : '';
    }
}

/** The control of the Diary's views or day row focused before a redraw gets the focus back after it (else the page has it). */
export function keepDiaryFocus(): () => void {
    const a = document.activeElement as HTMLElement | null;
    const key = a?.closest?.('#research-overview') ? a.dataset?.diaryFocus : undefined;
    if (!key) return () => {};
    return () => {
        const now = document.activeElement;
        if (now && now !== document.body && now.isConnected) return;
        const root = document.querySelector('#research-overview');
        const t = root?.querySelector<HTMLElement>(`[data-diary-focus="${key}"]`)
            ?? root?.querySelector<HTMLElement>('[data-diary-focus="prev"]');
        t?.focus({ preventScroll: true });
    };
}

const SESSION_KEY = (day: string, e: DiaryEntry): string => `${day}:${e.started}:${e.line?.id ?? ''}`;

function hhmm(iso: string | undefined): string {
    const t = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(t) ? new Date(t).toLocaleTimeString(getCurrentLanguage(), { hour: 'numeric', minute: '2-digit' }) : '';
}

function money(usd: number): string {
    try {
        return new Intl.NumberFormat(getCurrentLanguage(), { style: 'currency', currency: 'USD' }).format(usd);
    } catch {
        return `${usd.toFixed(2)} $`;
    }
}

/** The groups of a day by direction, in the data's order; "No direction" last. */
function lineGroups(day: DiaryDay): { key: string; name: string; entries: DiaryEntry[] }[] {
    const L = strings.live;
    const groups: { key: string; name: string; entries: DiaryEntry[] }[] = [];
    for (const e of day.entries) {
        const key = e.line?.id ?? '';
        let g = groups.find(x => x.key === key);
        if (!g) {
            g = { key, name: e.line?.name ?? L.knowsGroupNoLine, entries: [] };
            groups.push(g);
        }
        g.entries.push(e);
    }
    const none = groups.findIndex(g => g.key === '');
    if (none >= 0 && none < groups.length - 1) groups.push(...groups.splice(none, 1));
    return groups;
}

/** What a session did: its task, else its summary's first sentence, else "Session without a task". */
function sessionWhat(e: DiaryEntry): string {
    if (e.task?.what) return e.task.what;
    const first = e.summary?.match(/^.+?[.!?](\s|$)/)?.[0]?.trim() ?? e.summary;
    return first || strings.live.diary.noTask;
}

/** Its result and how its task ended ("found · continues"; "interrupted, nothing written"; "no task"). */
function sessionState(e: DiaryEntry): string {
    const D = strings.live.diary;
    const parts: string[] = [];
    if (e.interrupted && !e.summary) parts.push(D.interrupted);
    else if (e.result && e.result !== 'none') parts.push(D.result[e.result] ?? '');
    if (e.task?.outcome) parts.push(D.outcome[e.task.outcome] ?? '');
    const said = parts.filter(Boolean);
    if (said.length === 0 && !e.task) said.push(D.noTaskState);
    return said.join(' · ');
}

/** When a session ran: "09:00–09:40", an open one "from 13:05 · in progress". */
function sessionSpan(e: DiaryEntry): string {
    const D = strings.live.diary;
    const from = hhmm(e.started);
    if (e.state === 'open') return `${D.from(from)} · ${D.running}`;
    const to = hhmm(e.ended);
    return to ? `${from}–${to}` : from;
}

/** Where a search looked: book · archive · images 12–30 · years · how. */
function searchWhere(q: DiarySearch): string {
    const D = strings.live.diary;
    const pages = q.pages ? q.pages.split('-') : [];
    const images = pages.length === 2 ? D.images(pages[0], pages[1]) : pages.length === 1 ? D.image(pages[0]) : '';
    const method = q.method ? D.method[q.method] ?? '' : '';
    // years as written ("1883-1887") read as a range: 1883–1887
    const years = q.years ? q.years.replace(/(\d)-(\d)/g, '$1–$2') : '';
    return [q.book, q.archive, images, years, method].filter(Boolean).join(' · ');
}

/** The counts of a day: "3 sessions · 1 task done · 2 new people" (the zero ones left out). */
export function diaryCountsText(d: DiaryDay): string {
    const D = strings.live.diary;
    return [
        D.sessions(d.sessions),
        d.tasksDone ? D.tasksDone(d.tasksDone) : '',
        d.tasksParked ? D.tasksParked(d.tasksParked) : '',
        d.persons ? D.persons(d.persons) : '',
        d.facts ? D.facts(d.facts) : '',
    ].filter(Boolean).join(' · ');
}

/** The heading's summary: the day shown · sessions · new people ("Today · no work" on a day without it). */
export function diaryHeadSummary(label: string, v: Pick<DiaryShown, 'data'>): string {
    const D = strings.live.diary;
    if (v.data === null) return `${label} · ${D.noWork}`;
    if (!v.data) return label;
    return [label, D.sessions(v.data.sessions), v.data.persons ? D.persons(v.data.persons) : ''].filter(Boolean).join(' · ');
}

/** The direction picked as the day has it: 'none' only on a day with sessions without a direction. */
function pickedLine(day: DiaryDay, groups = lineGroups(day)): LineFilter {
    return lineFilter !== 'all' && (groups.some(g => (g.key || 'none') === lineFilter) || lineFilter !== 'none') ? lineFilter : 'all';
}

/** A view's name in the switch. */
function diaryViewLabel(view: DiaryView): string {
    const D = strings.live.diary;
    return view === 'found' ? D.viewFound : view === 'persons' ? D.viewPersons : view === 'sessions' ? D.viewSessions : D.viewChanges;
}

/** The tree's people the day's view shows (new people, owners of details) for the direction picked. */
function diaryShownPersonIds(day: DiaryDay): PersonId[] {
    const f = diaryFound(day, pickedLine(day));
    const refs = [...f.persons.map(p => p.who.id), ...f.known.filter(k => !k.family).map(k => k.owner)];
    return refs.map(r => diaryPerson(r)?.id).filter((id): id is PersonId => !!id);
}

/** Whether a session opens by itself: the running ones; on a day of 1–3 sessions also the first finished one that found something. */
function openByDefault(day: DiaryDay, e: DiaryEntry): boolean {
    if (e.state === 'open') return true;
    if (day.entries.length > 3) return false;
    return day.entries.find(x => x.state !== 'open' && x.result === 'found') === e;
}

export const researchDiaryMethods = uiModule({
    /**
     * The overview's section Diary (spec 142 §17, §18; Progress and the diary before it). Where the research
     * offers the diary (`diaryOffered`): the views, the day row and the view shown; else Changes alone, as
     * Progress was (no views). `source` 'live': following (today is read again after a change).
     */
    appendOverviewDiarySection(body: HTMLElement, s: LiveSession, fold: LiveFold, mode: Mode, source: OverviewSourceKind): void {
        const D = strings.live.diary;
        if (source === 'tree' || !diaryOffered(s, this.activeResearchAgentless())) {
            const d = this.changesViewData(s);
            const host = liveSection(body, { ...fold, title: D.title, summary: this.timelineSummary(d) });
            host.classList.add('research-overview__timeline');
            this.appendChangesView(host, s, mode, d, !fold.collapsed);
            return;
        }
        const lang = getCurrentLanguage();
        // The own window hears its reads itself (its states drawn over the overview).
        if (mode !== 'window') {
            onDiaryChange(() => {
                const back = keepDiaryFocus();
                this.renderResearchOverview();
                back();
            });
        }
        const v = diaryShown(s.bridge.base, lang);
        // The direction picked is gone from the research (or the days were read anew): all directions again.
        if (lineFilter !== 'all' && lineFilter !== 'none' && v.line !== lineFilter) {
            lineFilter = 'all';
            lineFilterName = '';
        }
        if (source === 'live') noteDiaryLive([s.headAt, s.changes[0]?.at ?? '', s.working.length, s.queueCounts?.rev ?? ''].join('|'));
        const today = v.today || localDay();
        const label = v.day ? diaryDayLabel(v.day, today, lang, D) : D.today;
        const view = diaryViewShown();
        // Changes of the day shown: today's are the last 24 hours, as Progress had them.
        const changes = this.changesViewData(s, view === 'changes' && v.day && !v.isToday ? v.day : null);
        const summary = changes.device && changes.unseen > 0 ? strings.live.newChanges(changes.unseen) : diaryHeadSummary(label, v);
        const host = liveSection(body, { ...fold, title: D.title, summary });
        host.classList.add('dv', 'research-overview__timeline');
        host.appendChild(this.diaryViewSwitch(view, mode));
        host.appendChild(this.diaryDayRow(v, label));
        if (v.lineGone) host.appendChild(el('p', 'dv-note', D.lineGone));
        if (view === 'changes') {
            this.appendChangesView(host, s, mode, changes, !fold.collapsed);
            return;
        }
        const shownDay = v.data !== undefined ? v.data : v.old;
        noteOverviewSectionRows('changes', (shownDay?.entries.length ?? 0) + (shownDay?.summary.length ?? 0) + 2);
        // "Loading the diary…" only after a moment; meanwhile nothing new (no flash).
        if (v.loading) {
            if (!loadingSince) loadingSince = Date.now();
        } else loadingSince = 0;
        const loadingShown = v.loading && Date.now() - loadingSince >= LOADING_SHOWN_MS;
        if (v.loading && !loadingShown && !loadingTimer) {
            loadingTimer = setTimeout(() => {
                loadingTimer = null;
                if (loadingSince) this.renderResearchOverview();
            }, LOADING_SHOWN_MS - (Date.now() - loadingSince) + 10);
        }
        if (v.loading) {
            if (loadingShown) {
                const p = host.appendChild(el('p', 'live-empty', D.loading));
                p.setAttribute('role', 'status');
            }
            // What was shown stays, dimmed, until the answer comes: the section keeps its height.
            if (shownDay) {
                const old = host.appendChild(el('div', 'dv-loading-old'));
                old.setAttribute('aria-hidden', 'true');
                old.inert = true;
                this.appendDiaryView(old, view, shownDay, mode, false);
            }
            return;
        }
        if (v.error) {
            const st = host.appendChild(el('div', 'dv-state'));
            st.appendChild(el('p', 'live-empty', v.error === 'busy' ? D.busy : D.failed));
            const retry = st.appendChild(el('button', 'link-button', D.retry));
            retry.type = 'button';
            retry.dataset.diaryFocus = 'retry';
            retry.onclick = () => retryDiary();
            return;
        }
        if (v.data === undefined) return;
        if (v.data === null) {
            const st = host.appendChild(el('div', 'dv-state'));
            if (!v.last) {
                st.appendChild(el('p', 'live-empty', D.noDays));
                return;
            }
            st.appendChild(el('p', 'live-empty', D.emptyDay));
            const last = v.last;
            const go = st.appendChild(el('button', 'link-button dv-last', D.lastDay(diaryDayLabel(last, today, lang, D))));
            go.type = 'button';
            go.onclick = () => diaryGo(last);
            return;
        }
        // "Show changed in the tree" for what the view shows (the kinds of §20 join it in this row).
        const lit = this.changedInTreeButton(diaryShownPersonIds(v.data), [strings.live.changedTitle, diaryViewLabel(view)].join(' · '), mode);
        if (lit) {
            const bar = host.appendChild(el('div', 'research-overview__timeline-bar dv-kinds-bar'));
            bar.appendChild(lit);
        }
        this.appendDiaryView(host, view, v.data, mode, true);
    },

    /**
     * The views over the day row (spec 142 §18, §1): a segment of radios with a roving tab stop; ← → Home End
     * switch and move the focus. Switching reads nothing and keeps the day, the direction and what is unfolded.
     */
    diaryViewSwitch(view: DiaryView, mode: Mode): HTMLElement {
        const D = strings.live.diary;
        const seg = el('div', 'dv-views live-sec-seg sel-seg');
        seg.setAttribute('role', 'radiogroup');
        seg.setAttribute('aria-label', D.viewAria);
        const pick = (to: DiaryView): void => {
            if (to === shownView) return;
            const back = keepDiaryFocus();
            shownView = to;
            this.renderResearchOverview();
            back();
            // The changed people lit in the tree follow the view.
            this.relightChangedPeople(mode);
        };
        DIARY_VIEWS_OFFERED.forEach((to, i) => {
            const b = el('button', 'live-sec-seg__opt sel-opt', diaryViewLabel(to));
            b.type = 'button';
            b.dataset.selForm = 'seg';
            b.dataset.diaryFocus = `view:${to}`;
            b.dataset.view = to;
            b.setAttribute('role', 'radio');
            b.setAttribute('aria-checked', String(to === view));
            b.tabIndex = to === view ? 0 : -1;
            b.onclick = () => pick(to);
            b.onkeydown = (e) => {
                const t = segmentArrowTarget(e.key, i, DIARY_VIEWS_OFFERED.length);
                if (t === null) return;
                e.preventDefault();
                // Focus first: the redraw keeps it on the view picked.
                (seg.children[t] as HTMLElement).focus();
                pick(DIARY_VIEWS_OFFERED[t]);
            };
            seg.appendChild(b);
        });
        return seg;
    },

    /** The view of a day: What happened, By person or Sessions (Changes is drawn from the changes, `appendChangesView`). */
    appendDiaryView(host: HTMLElement, view: DiaryView, day: DiaryDay, mode: Mode, live: boolean): void {
        if (view === 'persons') this.appendDiaryByPerson(host, day, mode, live);
        else if (view === 'sessions') this.appendDiarySessions(host, day, mode, live);
        else this.appendDiaryFound(host, day, mode, live);
    },

    /** What happened (spec 142 §2–§8): for now the day as the diary had it, its counts and sentences over its sessions. */
    appendDiaryFound(host: HTMLElement, day: DiaryDay, mode: Mode, live: boolean): void {
        this.appendDiaryDay(host, day, mode, live, true);
    },

    /** Sessions (spec 142 §9): the day's sessions under its counts, without the summary sentences (K5.4). */
    appendDiarySessions(host: HTMLElement, day: DiaryDay, mode: Mode, live: boolean): void {
        this.appendDiaryDay(host, day, mode, live, false);
    },

    /** By person (spec 142 §18): not offered in the switch until it has its content; meanwhile the sessions. */
    appendDiaryByPerson(host: HTMLElement, day: DiaryDay, mode: Mode, live: boolean): void {
        this.appendDiarySessions(host, day, mode, live);
    },

    /** ‹ the day › and Today (when another day is shown). */
    diaryDayRow(v: DiaryShown, label: string): HTMLElement {
        const D = strings.live.diary;
        const row = el('div', 'dv-day');
        row.setAttribute('role', 'group');
        row.setAttribute('aria-label', D.dayGroup);
        const step = (dir: 'prev' | 'next', on: boolean): HTMLButtonElement => {
            const b = el('button', 'dv-day-step', dir === 'prev' ? '‹' : '›');
            b.type = 'button';
            b.dataset.diaryFocus = dir;
            b.setAttribute('aria-label', dir === 'prev' ? D.prevDay : D.nextDay);
            b.title = dir === 'prev' ? D.prevDay : D.nextDay;
            // aria-disabled, not disabled: it stays in the Tab order and is read.
            if (!on) b.setAttribute('aria-disabled', 'true');
            b.onclick = () => { if (on) diaryStep(dir); };
            return b;
        };
        const name = el('span', 'dv-day-label', label);
        name.setAttribute('aria-live', 'polite');
        row.append(step('prev', v.prev), name, step('next', v.next));
        if (!v.isToday) {
            const t = row.appendChild(el('button', 'link-button dv-day-today', D.backToday));
            t.type = 'button';
            t.dataset.diaryFocus = 'today';
            t.onclick = () => diaryGo(null);
        }
        return row;
    },

    /**
     * A day: its counts, its summary sentences (`sentences`; not in Sessions, K5.4), the direction filter, the sessions.
     * `live`: its controls work (not the dimmed old day).
     */
    appendDiaryDay(host: HTMLElement, day: DiaryDay, mode: Mode, live: boolean, sentences = true): void {
        const D = strings.live.diary;
        const L = strings.live;
        const price = !!topPrefs()['month.price'] && mode !== 'sheet';
        const counts = host.appendChild(el('p', 'dv-counts', diaryCountsText(day)));
        if (price && day.costUsd !== undefined) {
            counts.append(' · ');
            const cost = counts.appendChild(el('span', 'dv-cost-day', `${day.costPartial ? '≥ ' : ''}${money(day.costUsd)}`));
            if (day.costPartial) cost.title = D.costPartial;
            if (day.readersUsd) counts.append(` · ${L.scanReaders(money(day.readersUsd))}`);
        }
        if (sentences && day.summary.length > 0) {
            const sum = host.appendChild(el('div', 'dv-summary'));
            for (const line of day.summary) sum.appendChild(el('p', '', line));
        }
        const groups = lineGroups(day);
        const picked = pickedLine(day, groups);
        if (groups.length >= 2 || picked !== 'all') {
            const filters = host.appendChild(el('div', 'research-overview__filters dv-line-filters'));
            filters.setAttribute('role', 'radiogroup');
            filters.setAttribute('aria-label', D.lineFilter);
            const chips: { key: LineFilter; name: string; n: number }[] = [
                { key: 'all', name: D.all, n: day.entries.length },
                ...groups.map(g => ({ key: g.key || 'none', name: g.name, n: g.entries.length })),
            ];
            if (picked !== 'all' && !chips.some(c => c.key === picked)) {
                const none = chips.findIndex(c => c.key === 'none');
                chips.splice(none >= 0 ? none : chips.length, 0, { key: picked, name: lineFilterName || picked, n: 0 });
            }
            for (const c of chips) {
                const chip = filters.appendChild(el('button', 'research-overview__filter sel-opt', `${c.name} ${c.n}`));
                chip.type = 'button';
                chip.setAttribute('role', 'radio');
                chip.setAttribute('aria-checked', String(c.key === picked));
                chip.dataset.selForm = 'chip';
                chip.dataset.filter = `diary:${c.key}`;
                if (!live) continue;
                chip.onclick = () => {
                    lineFilter = c.key;
                    lineFilterName = c.key === 'all' || c.key === 'none' ? '' : c.name;
                    // ‹ › step over the days of the direction picked (the sessions without one: over all days).
                    setDiaryLine(c.key === 'all' || c.key === 'none' ? null : c.key);
                };
            }
            // On a phone the chips scroll sideways: the one picked in sight.
            if (mode === 'sheet' && live) {
                queueMicrotask(() => filters.querySelector<HTMLElement>('[aria-checked="true"]')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' }));
            }
        }
        const shown = picked === 'all' ? groups : groups.filter(g => (g.key || 'none') === picked);
        const total = shown.reduce((n, g) => n + g.entries.length, 0);
        const limit = allShown.has(day.day) ? Infinity : DIARY_SESSIONS_SHOWN;
        const heads = picked === 'all' && groups.length >= 2;
        let drawn = 0;
        for (const g of shown) {
            if (drawn >= limit) break;
            if (heads) {
                const h = host.appendChild(el('div', 'dv-line-head'));
                h.setAttribute('role', 'heading');
                h.setAttribute('aria-level', '4');
                h.append(el('span', 'dv-line-name', g.name), el('span', 'dv-line-count', ` · ${D.sessions(g.entries.length)}`));
            }
            for (const e of g.entries) {
                if (drawn >= limit) break;
                this.appendDiarySession(host, day, e, mode, live, groups.length < 2);
                drawn++;
            }
        }
        if (total > drawn) {
            const more = host.appendChild(el('div', 'dv-more'));
            const btn = more.appendChild(el('button', 'link-button', D.showMore(total - drawn)));
            btn.type = 'button';
            if (live) btn.onclick = () => {
                allShown.add(day.day);
                this.renderResearchOverview();
            };
            more.appendChild(el('span', 'dv-more-shown', L.queueShown(drawn, total)));
        }
    },

    /** One session: its row (unfolds) and, unfolded, its detail. `oneLine`: the day had one direction (named in the row). */
    appendDiarySession(host: HTMLElement, day: DiaryDay, e: DiaryEntry, mode: Mode, live: boolean, oneLine: boolean): void {
        const D = strings.live.diary;
        const key = SESSION_KEY(day.day, e);
        const open = openByDefault(day, e) !== toggledSessions.has(key);
        const head = host.appendChild(el('button', 'research-overview__group-head dv-sess-head'));
        head.type = 'button';
        head.setAttribute('aria-expanded', String(open));
        const chevron = el('span', 'live-section__chevron', open ? '▾' : '▸');
        chevron.setAttribute('aria-hidden', 'true');
        const title = el('span', 'research-overview__group-title');
        const what = title.appendChild(el('span', 'dv-sess-what', sessionWhat(e)));
        if (oneLine && e.line) what.appendChild(el('span', 'research-overview__dir', ` · ${e.line.name}`));
        const state = sessionState(e);
        if (state) title.appendChild(el('span', 'dv-sess-state', state));
        head.append(chevron, title, el('span', 'research-overview__group-span', sessionSpan(e)));
        if (live) head.onclick = () => {
            if (toggledSessions.has(key)) toggledSessions.delete(key);
            else toggledSessions.add(key);
            this.renderResearchOverview();
        };
        if (!open) return;
        const box = host.appendChild(el('div', 'dv-sess'));
        if (e.summary) box.appendChild(el('p', 'dv-sess-summary', e.summary));
        if (e.searches.length > 0) {
            box.appendChild(el('h4', 'dv-sub', D.searched));
            const ul = box.appendChild(el('ul', 'research-overview__rows'));
            for (const q of e.searches.slice(0, DIARY_SEARCHES_SHOWN)) {
                const li = ul.appendChild(el('li', 'research-overview__row'));
                li.appendChild(el('span', 'research-overview__row-time', q.result ? D.search[q.result] ?? '' : '…'));
                const text = li.appendChild(el('span', 'research-overview__row-text'));
                if (q.question) text.appendChild(el('span', 'dv-q', q.question));
                const where = searchWhere(q);
                if (where) text.appendChild(el('span', 'dv-where', where));
            }
            const more = Math.max(e.searchCount, e.searches.length) - DIARY_SEARCHES_SHOWN;
            if (more > 0) box.appendChild(el('p', 'research-overview__group-more', D.moreSearches(more)));
        }
        if (e.persons.length > 0) {
            box.appendChild(el('h4', 'dv-sub', D.newPersons));
            const ul = box.appendChild(el('ul', 'research-overview__rows'));
            for (const w of e.persons) {
                const li = ul.appendChild(el('li', 'research-overview__row'));
                li.appendChild(el('span', 'research-overview__row-time', w.years ?? ''));
                li.appendChild(el('span', 'research-overview__row-text')).appendChild(this.diaryWho(w, mode, live));
            }
        }
        if (e.facts.length > 0) {
            box.appendChild(el('h4', 'dv-sub', D.newFacts));
            const ul = box.appendChild(el('ul', 'research-overview__rows'));
            for (const f of e.facts) ul.appendChild(this.diaryFactRow(f, mode, live));
        }
        if (e.next) {
            const p = box.appendChild(el('p', 'dv-next'));
            p.append(el('b', '', D.next), ` ${e.next}`);
        }
        if (e.costUsd !== undefined && topPrefs()['month.price'] && mode !== 'sheet') {
            const c = box.appendChild(el('p', 'dv-cost', `${e.costPartial ? '≥ ' : ''}${money(e.costUsd)}`));
            if (e.costPartial) c.title = D.costPartial;
        }
        // The task in the research's terminal (not on a phone, a device of the home network, another computer).
        const task = e.task?.id;
        const url = task && mode !== 'sheet' && live ? this.activeResearchLink('task', { task }) : null;
        if (url) {
            const link = setResearchActionLabel(el('button', 'link-button dv-task'), D.openTask, researchLinkMark('task'));
            link.type = 'button';
            link.onclick = () => this.launchResearchLink(url);
            box.appendChild(link);
        }
    },

    /** A new or changed detail: what (birth, occupation…), whose · when and where · how sure. */
    diaryFactRow(f: DiaryFact, mode: Mode, live: boolean): HTMLElement {
        const facts = strings.research.changeWords.facts as Record<string, string>;
        const li = el('li', 'research-overview__row');
        li.appendChild(el('span', 'research-overview__row-time', f.label || facts[f.kind] || f.kind.toLowerCase()));
        const text = li.appendChild(el('span', 'research-overview__row-text'));
        text.appendChild(this.diaryWho({ id: f.owner, name: f.name }, mode, live));
        const said = [f.date, f.place ?? '', f.value ?? ''].filter(Boolean).join(' ');
        if (said) text.append(` · ${said}`);
        const status = f.status ? (strings.factStatus as Record<string, unknown>)[f.status] : undefined;
        if (typeof status === 'string') text.appendChild(el('span', 'dv-status', ` · ${status.toLocaleLowerCase(getCurrentLanguage())}`));
        return li;
    },

    /** A person named by the research: a link to the card in the tree, else the name and "not in the tree yet". */
    diaryWho(w: DiaryWho, mode: Mode, live: boolean): HTMLElement {
        const person = diaryPerson(w.id);
        if (person) {
            const b = el('button', 'live-person-link', shownName(person) || w.name);
            b.type = 'button';
            b.dataset.person = person.id;
            if (live) b.onclick = () => this.overviewShowPerson(person.id as PersonId, mode);
            return b;
        }
        const span = el('span', 'live-person-unknown', w.name || '');
        span.appendChild(el('span', 'dv-not-in-tree', ` · ${strings.live.diary.notInTree}`));
        return span;
    },
});

/** The tree's person of a research id (its REFN, P…). */
function diaryPerson(refn: string): Person | null {
    if (!refn) return null;
    return Object.values(DataManager.getData().persons).find(p => p.refn === refn) ?? null;
}
