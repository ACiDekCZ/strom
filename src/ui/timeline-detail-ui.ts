/**
 * The person's detail on the Timeline's axis (spec 128 §1–§3, §6): a click on
 * a life line, a name or a dot opens it — the row opens with the life chart in
 * the axis' scale (the renderer draws it, this module gives its chart), the
 * panel `aside.tld` on the right of the axis (a bottom sheet on a phone) tells
 * the life: the head, the chronology with the family seen from the person,
 * the kin whose life met theirs, the history during the life (after the 121
 * filter), the places. Its actions: the person page (back to the axis as it
 * stood), Family on the axis, Focus, Show in the tree, On the map.
 *
 * The chips on the view's bar (`span.tl-chips`): "Focused: … ×" (the × hides
 * the focused person on the axis, the focus stays) and "Family: … ×" (the rows
 * of the person's family until its ×, a tree switched or another scope).
 *
 * The open detail itself lives in the renderer (openTimelineDetail,
 * closeTimelineDetail, getTimelineState); this module draws what it says.
 */

import { DataManager } from '../data.js';
import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { SettingsManager } from '../settings.js';
import { shownName } from '../person-name.js';
import { personInitials } from '../initials.js';
import { lifeEventLabel, coupleEventLabelIn } from '../person-sources.js';
import { MQ_MOBILE, MQ_PHONE_LANDSCAPE } from '../breakpoints.js';
import { historyKindSvg } from '../history-symbols.js';
import { lifeChartInput, lifeChartHtml } from '../person-page-chart.js';
import {
    computeTimelineDetail, personFamilyIds,
    type TimelineDetail, type TimelineDetailEntry, type TimelineDetailWho, type TimelineDetailHistory, type TimelineRow,
} from '../timeline.js';
import type { TimelineOpenRow } from '../timeline-chart.js';
import type { Gender, PersonId } from '../types.js';
import { menuItemBody, type PersonMenuAction } from './context-menu.js';
import { ensurePageCss } from './person-page-ui.js';
import { uiModule } from './module.js';

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** The panel's sections, in their order. */
type SectionKey = 'chron' | 'who' | 'hist' | 'places';
/** Open unless folded on this device. */
const OPEN_BY_DEFAULT: Record<SectionKey, boolean> = { chron: true, who: true, hist: false, places: false };

/** Width of the panel (px): 360 on a wide screen, 320 up to 1180 px and on a phone held sideways. */
const PANEL_WIDE = 360;
const PANEL_NARROW = 320;
/** The open row's chart at most this high (px); a phone 200. */
const CHART_CAP = 240;
const CHART_CAP_PHONE = 200;

/** "Family on the axis" (spec 128 §3): the rows of the person's family (or of the kin shown) in this tree, until its ×. */
let family: { personId: PersonId; treeId: string | null; ids: PersonId[] } | null = null;
/** What the panel shows now (nothing drawn again while it stays). */
let drawnKey = '';
/** The open row's chart as measured (a redraw with the same row and width measures nothing). */
let chartCache: { key: string; row: TimelineOpenRow } | null = null;
/** The ⋯ menu of the actions. */
let moreMenu: { el: HTMLElement; close: (refocus: boolean) => void } | null = null;
/** The phone's sheet holding the detail. */
let sheet: HTMLElement | null = null;
/** The document's keys (Escape, ↑ / ↓) wired once. */
let keysWired = false;

/** A phone held upright: the detail is a sheet, not a panel (held sideways it is the panel, 320 px). */
function sheetMode(): boolean {
    if (typeof matchMedia !== 'function') return false;
    return matchMedia(MQ_MOBILE).matches && !matchMedia(MQ_PHONE_LANDSCAPE).matches;
}

function panelEl(): HTMLElement | null {
    return document.querySelector<HTMLElement>('#tree-container > aside.tld');
}

/** "Zoom to the life" leaves the row of actions for ⋯ when they do not fit (the panel at 320 px, a long German label). */
function fitDetailActs(root: HTMLElement): void {
    const acts = root.querySelector<HTMLElement>('.tld-acts');
    const life = acts?.querySelector<HTMLElement>('.tld-act-life');
    if (!acts || !life || !acts.clientWidth) return;
    life.hidden = false;
    // The row wraps (flex-wrap): a button below the first one means no room.
    const top = (acts.firstElementChild as HTMLElement | null)?.offsetTop ?? 0;
    if ([...acts.children].some(b => (b as HTMLElement).offsetTop > top + 2)) life.hidden = true;
}

/** The element the detail is drawn in now: the panel or the sheet's. */
function detailRoot(): HTMLElement | null {
    return panelEl() ?? (sheet?.isConnected ? sheet.querySelector<HTMLElement>('.tld') : null);
}

function genderKey(g: Gender | undefined): 'm' | 'f' | 'u' {
    return g === 'male' ? 'm' : g === 'female' ? 'f' : 'u';
}

function personName(id: string): string {
    const p = DataManager.getPerson(id as PersonId);
    return p ? shownName(p, '?') : '?';
}

/** A person's name as a link in the panel: their detail on the axis (in its rows), else their page. */
function personLink(id: string | undefined, name: string): string {
    if (!id || !DataManager.getPerson(id as PersonId)) return esc(name);
    return `<button type="button" class="link-button tld-pl" data-person-id="${esc(id)}">${esc(name)}</button>`;
}

/** "1801–1859", "~1782–1850", "1950–" (living). */
function yearsText(start: number | undefined, end: number | undefined, estimated: boolean, living: boolean): string {
    if (start === undefined) return end !== undefined ? `–${end}` : '';
    const s = `${estimated ? '~' : ''}${start}`;
    return living ? `${s}–` : end !== undefined ? `${s}–${end}` : s;
}

/** The text of a person's own point in the chronology (the names as links). */
function pointText(e: TimelineDetailEntry): string {
    const pt = e.point!;
    const pm = strings.personModal;
    const who = pt.relatedName ? personLink(pt.relatedId, pt.relatedName) : '';
    const fill = (fn: (s: string) => string, html: string): string => fn('\u0000').split('\u0000').map(esc).join(html);
    switch (pt.kind) {
        case 'birth': return esc(pm.lifelineBorn);
        case 'death': return esc(pm.lifelineDied);
        case 'marriage': return who ? fill(pm.lifelineMarried, who) : esc(pm.lifelineMarriedUnknown);
        case 'divorce':
            if (pt.unmarried) return who ? fill(pm.lifelineRelationEnded, who) : esc(pm.lifelineRelationEndedUnknown);
            return who ? fill(pm.lifelineDivorced, who) : esc(pm.lifelineDivorcedUnknown);
        case 'child': return who ? fill(pm.lifelineChild, who) : esc(pm.lifelineChildUnknown);
        case 'childEvent': {
            const types = pm.lifelineChildEventTypes;
            const what = pt.childEvent === 'divorce' && pt.unmarried ? types.relationEnded : types[pt.childEvent ?? 'death'];
            return esc(pm.lifelineChildEvent('\u0000', '\u0001')).replace('\u0000', who || '?').replace('\u0001', esc(what));
        }
        case 'coupleEvent': {
            const label = esc(coupleEventLabelIn({ type: pt.coupleType ?? 'custom', customLabel: pt.customLabel }));
            return who ? pm.lifelinePartnerEvent('\u0000', '\u0001').split('\u0000').map(s => s.split('\u0001').map(esc).join(who)).join(label) : label;
        }
        case 'participation': return who || esc(pt.relatedName ?? '');
        default: {
            const label = lifeEventLabel({ type: pt.eventType ?? 'custom', customLabel: pt.customLabel });
            return esc(pt.detail ? `${label}: ${pt.detail}` : label);
        }
    }
}

/** A family point seen from the person: "brother Petr born", "sister Ludmila died (17 years)". */
function familyText(e: TimelineDetailEntry): string {
    const f = e.family!;
    const D = strings.timeline.detail;
    const fn = f.event === 'birth'
        ? D.famBirth[f.rel as keyof typeof D.famBirth] ?? D.famBirth.sibling
        : D.famDeath[f.rel];
    const text = fn('\u0000').split('\u0000').map(esc).join(personLink(f.personId, f.name));
    return f.age !== undefined ? `${text} (${esc(D.age(f.age))})` : text;
}

/** Whether a chronology row is the point a dot opened. */
function isClicked(e: TimelineDetailEntry, ev: { year: number; type?: string } | undefined, first: boolean): boolean {
    if (!ev || !e.point || e.year !== ev.year) return false;
    const pt = e.point;
    switch (ev.type) {
        case 'birth': return pt.kind === 'birth';
        case 'death': return pt.kind === 'death';
        case 'wedding': case 'marriage': return pt.kind === 'marriage';
        case undefined: return first;
        default: return pt.kind === 'event' ? pt.eventType === ev.type : first;
    }
}

function chronologyHtml(d: TimelineDetail, ev: { year: number; type?: string } | undefined): string {
    const D = strings.timeline.detail;
    // A dot whose type matches no row marks the first own point of its year.
    const exact = d.chronology.some(e => isClicked(e, ev, false));
    let marked = false;
    return `<ol class="tld-evs">${d.chronology.map(e => {
        const on = !marked && isClicked(e, ev, !exact);
        if (on) marked = true;
        const age = e.age !== undefined ? esc(D.ageShort(e.age)) : '';
        const cls = `tld-ev${e.family ? ' tld-ev--fam' : ''}${on ? ' is-on' : ''}`;
        const text = e.family ? familyText(e) : pointText(e);
        const meta: string[] = [];
        if (e.point?.place) meta.push(esc(e.point.place));
        if (e.proven !== undefined) {
            meta.push(`<span class="tld-proof${e.proven ? '' : ' tld-proof--no'}">${esc(e.proven ? D.proven : D.unproven)}</span>`);
        }
        return `<li class="${cls}"><span class="tld-ev-y">${e.point?.yearLabel ? esc(e.point.yearLabel) : e.year}</span>`
            + `<span class="tld-ev-a">${age}</span><span class="tld-ev-main"><span class="tld-ev-t">${text}</span>`
            + (meta.length ? `<span class="tld-ev-meta">${meta.join(' · ')}</span>` : '') + '</span></li>';
    }).join('')}</ol>`;
}

function whoHtml(d: TimelineDetail): string {
    const D = strings.timeline.detail;
    const pg = genderKey(d.gender);
    const first = DataManager.getPerson(d.personId as PersonId)?.firstName?.trim() || d.name;
    const rows = d.contemporaries.map((w: TimelineDetailWho) => {
        const g = genderKey(w.gender);
        const rel = D.who[w.rel][g];
        const met = w.diedAtAge !== undefined ? D.diedWhen(g, pg, first, w.diedAtAge)
            : w.knewYears !== undefined ? D.knew(pg, g, w.knewYears) : '';
        const years = yearsText(w.startYear, w.endYear, w.estimated, false);
        return `<li><span class="tld-who-r">${esc(rel)}</span><span>${personLink(w.personId, w.name)} `
            + `<span class="tld-who-m">${esc([years, met].filter(Boolean).join(' · '))}</span></span></li>`;
    }).join('');
    return `<ul class="tld-who">${rows}</ul>`
        + `<button type="button" class="link-button tld-sec-act" data-tld-act="who">${esc(D.showThem)}</button>`;
}

function historyHtml(d: TimelineDetail): string {
    const D = strings.timeline.detail;
    const kinds = strings.history.kinds as Record<string, string>;
    return `<ol class="tld-hist tl-pop-list">${d.history.map((h: TimelineDetailHistory) => {
        const item = h.event ?? h.local!;
        const years = h.year2 !== undefined ? `${h.year}–${h.year2}` : String(h.year);
        const kind = kinds[item.kind] ?? kinds.other ?? '';
        const meta = h.local ? [h.local.place, kind].filter(Boolean).join(' · ') : [kind, h.event?.region].filter(Boolean).join(' · ');
        return `<li class="tl-pop-ev tld-hev"><span class="tl-pop-y">${esc(years)}`
            + (h.age !== undefined ? `<span class="tld-hev-a">${esc(D.ageShort(h.age))}</span>` : '') + '</span>'
            + `<span class="tl-pop-sym is-${esc(item.scope)}" title="${esc(kind)}">${historyKindSvg(item.kind, 14)}</span>`
            + `<span class="tl-pop-main"><span class="tl-pop-text">${esc(item.text)}</span><span class="tl-pop-meta">${esc(meta)}</span></span></li>`;
    }).join('')}</ol>`;
}

function placesHtml(personId: PersonId): { html: string; n: number } {
    const input = lifeChartInput(DataManager.getData(), personId);
    const res = input?.residence ?? [];
    if (!res.length) return { html: '', n: 0 };
    return {
        n: res.length,
        html: `<ul class="tld-places">${res.map(r => `<li><span class="tld-ev-y">${Math.floor(r.from)}–${Math.floor(r.to)}</span>`
            + `<span>${esc(r.place)}</span></li>`).join('')}</ul>`,
    };
}

function sectionHtml(key: SectionKey, title: string, n: number, body: string, open: boolean): string {
    return `<section class="tld-sec${open ? ' is-open' : ''}" data-sec="${key}" aria-labelledby="tld-h-${key}">`
        + `<h3 class="tld-sec-h"><button type="button" class="tld-sec-btn" id="tld-h-${key}" aria-expanded="${open}">`
        + `<span class="tld-sec-chev" aria-hidden="true">${open ? '▾' : '▸'}</span><span class="tld-sec-t">${esc(title)}</span>`
        + `<span class="tld-sec-n">${n}</span></button></h3><div class="tld-sec-body">${body}</div></section>`;
}

/** The input of the history shown during the life: the history row's events (filtered), the person's own local ones. */
function historyInput(personId: PersonId): { events?: readonly import('../timeline.js').TimelineHistoryItem[]; local?: readonly import('../timeline.js').TimelineLocalItem[] } | null {
    const model = TreeRenderer.getTimelineModel();
    if (!model?.history) return null;
    const row = model.rows.find(r => r.personId === personId);
    return { events: model.history.events, ...(row?.local ? { local: row.local } : {}) };
}

export const timelineDetailMethods = uiModule({
    /**
     * The panel, the phone's sheet and the chips after the Timeline was drawn
     * (or left): what the renderer's open detail says now.
     */
    syncTimelineDetail(): void {
        this.wireTimelineDetailKeys();
        this.renderTimelineChips();
        const det = TreeRenderer.getTimelineDetail();
        const onTimeline = TreeRenderer.getViewMode() === 'timeline';
        if (!det || !onTimeline || !DataManager.getPerson(det.personId)) {
            moreMenu?.close(false);
            panelEl()?.remove();
            this.closeTimelineDetailSheet();
            drawnKey = '';
            if (!onTimeline || !det) document.body.style.setProperty('--tl-detail-w', '0px');
            return;
        }
        const key = JSON.stringify([det.personId, det.ev ?? null, DataManager.getContentRevision(), getCurrentLanguage(),
            TreeRenderer.getFocusPersonId() ?? null, TreeRenderer.isTimelineFocusShown(), family?.personId ?? null,
            TreeRenderer.getTimelineModel()?.history?.events.length ?? -1, sheetMode()]);
        let root: HTMLElement | null;
        if (sheetMode()) {
            panelEl()?.remove();
            root = this.ensureTimelineDetailSheet();
        } else {
            this.closeTimelineDetailSheet();
            root = panelEl();
            if (!root) {
                root = document.createElement('aside');
                root.className = 'tld';
                root.addEventListener('click', (e) => this.onTimelineDetailClick(e));
                document.getElementById('tree-container')?.appendChild(root);
                drawnKey = '';
            }
        }
        if (!root || key === drawnKey) return;
        const before = drawnKey ? (JSON.parse(drawnKey) as unknown[])[0] : null;
        const hadFocus = root.contains(document.activeElement) ? document.activeElement : null;
        const scroll = before === det.personId ? this.timelineDetailPanelScroll() : 0;
        drawnKey = key;
        root.setAttribute('aria-label', strings.timeline.detail.region(personName(det.personId)));
        root.innerHTML = this.timelineDetailHtml(det.personId, det.ev);
        fitDetailActs(root);
        this.setTimelineDetailPanelScroll(scroll);
        const on = root.querySelector<HTMLElement>('.tld-ev.is-on');
        if (on) {
            root.querySelector<HTMLElement>('[data-sec="chron"]')?.classList.add('is-open');
            on.scrollIntoView({ block: 'nearest' });
        }
        // The keyboard stays in the panel (a step with ↑ / ↓ from it, an action's redraw): on the name.
        if (hadFocus) root.querySelector<HTMLElement>('.tld-name')?.focus({ preventScroll: true });
    },

    /** The panel's markup for a person: the head with the actions, the sections. */
    timelineDetailHtml(personId: PersonId, ev?: { year: number; type?: string }): string {
        const D = strings.timeline.detail;
        const A = strings.timeline.actions;
        const d = computeTimelineDetail(DataManager.getData(), personId, { history: historyInput(personId) });
        const p = DataManager.getPerson(personId);
        if (!d || !p) return '';
        const age = d.age ? `${d.age.approx ? '~' : ''}${D.age(d.age.years)}` : '';
        const years = [yearsText(d.startYear, d.endYear, d.birthEstimated, d.living), age].filter(Boolean).join(' · ');
        const notes = [d.birthEstimated ? D.estimatedBirth : '', d.lastRecord !== undefined ? D.lastRecord(d.lastRecord) : '']
            .filter(Boolean).map(n => `<p class="tld-note">${esc(n)}</p>`).join('');
        const initials = personInitials(p.firstName, p.lastName) || '?';
        const head = `<div class="tld-top"><div class="tld-head"><span class="tld-av" aria-hidden="true">${esc(initials)}</span>`
            + `<div class="tld-id"><h2 class="tld-name" tabindex="-1">${esc(d.name)}</h2>`
            + (years ? `<p class="tld-years">${esc(years)}</p>` : '') + notes + '</div>'
            + `<button type="button" class="tl-pop-x tld-x" aria-label="${esc(D.close)}" title="${esc(D.closeTitle)}">×</button></div>`
            + `<div class="tld-acts"><button type="button" class="primary tld-act-main" data-tld-act="page">${esc(A.page)}</button>`
            // Zoom to the life (spec 128 §7): beside the page; into ⋯ where the panel is too narrow for it.
            + `<button type="button" class="secondary tld-act tld-act-life" data-tld-act="life">${esc(A.life)}</button>`
            + `<button type="button" class="secondary tld-act tld-more" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(A.more)}" title="${esc(A.more)}">⋯</button>`
            + '</div></div>';
        const mem = SettingsManager.getTimelineDetailOpen();
        const open = (k: SectionKey): boolean => mem[k] ?? OPEN_BY_DEFAULT[k];
        const secs: string[] = [];
        if (d.chronology.length) secs.push(sectionHtml('chron', D.secChron, d.chronology.length, chronologyHtml(d, ev), open('chron') || !!ev));
        if (d.contemporaries.length) secs.push(sectionHtml('who', D.secWho, d.contemporaries.length, whoHtml(d), open('who')));
        if (d.history.length) secs.push(sectionHtml('hist', D.secHist, d.history.length, historyHtml(d), open('hist')));
        const places = placesHtml(personId);
        if (places.n) secs.push(sectionHtml('places', D.secPlaces, places.n, places.html, open('places')));
        return `${head}<div class="tld-body">${secs.join('')}</div>`;
    },

    /** A click in the panel: close, a section folded, a name, an action. */
    onTimelineDetailClick(e: MouseEvent): void {
        const t = e.target as Element;
        const det = TreeRenderer.getTimelineDetail();
        if (!det) return;
        if (t.closest('.tld-x')) { TreeRenderer.closeTimelineDetail({ restoreFocus: true }); return; }
        const secBtn = t.closest<HTMLElement>('.tld-sec-btn');
        if (secBtn) {
            const sec = secBtn.closest<HTMLElement>('.tld-sec');
            const key = sec?.dataset.sec;
            if (!sec || !key) return;
            const open = !sec.classList.contains('is-open');
            sec.classList.toggle('is-open', open);
            secBtn.setAttribute('aria-expanded', String(open));
            const chev = secBtn.querySelector('.tld-sec-chev');
            if (chev) chev.textContent = open ? '▾' : '▸';
            SettingsManager.setTimelineDetailOpen(key, open);
            return;
        }
        const link = t.closest<HTMLElement>('.tld-pl[data-person-id]');
        if (link) {
            const id = link.dataset.personId as PersonId;
            if (TreeRenderer.getTimelineModel()?.rows.some(r => r.personId === id)) TreeRenderer.openTimelineDetail(id);
            else this.openTimelinePersonPage(id);
            return;
        }
        const more = t.closest<HTMLElement>('.tld-more');
        if (more) { this.toggleTimelineDetailMenu(more, det.personId); return; }
        const act = t.closest<HTMLElement>('[data-tld-act]')?.dataset.tldAct;
        if (act === 'who') {
            const d = computeTimelineDetail(DataManager.getData(), det.personId);
            this.showTimelineFamily(det.personId, [det.personId, ...(d?.contemporaries ?? []).map(w => w.personId as PersonId)]);
            return;
        }
        if (act) this.runTimelineDetailAction(act, det.personId);
    },

    /** The actions of ⋯ (spec 128 §3); the person page is the panel's main button. */
    timelineDetailActions(personId: PersonId): PersonMenuAction[] {
        const A = strings.timeline.actions;
        const focused = TreeRenderer.getFocusPersonId() === personId && TreeRenderer.isTimelineFocusShown();
        const map = this.showOnMapState();
        // "Zoom to the life" waits here when the panel had no room for it beside the page (spec 128 §7).
        const lifeHidden = !!document.querySelector('.tld .tld-act-life[hidden]');
        return [
            ...(lifeHidden ? [{ action: 'life', label: A.life }] : []),
            { action: 'family', label: A.family },
            focused ? { action: 'focus', label: A.focused, disabled: true } : { action: 'focus', label: A.focus },
            { action: 'tree', label: A.tree },
            map.disabled ? { action: 'map', label: A.map, disabled: true, ...(map.why ? { note: map.why } : {}) } : { action: 'map', label: A.map },
        ];
    },

    /** ⋯ beside the person page: the other actions in the app's context menu, anchored under the button. */
    toggleTimelineDetailMenu(btn: HTMLElement, personId: PersonId): void {
        if (moreMenu) { moreMenu.close(false); return; }
        const items = this.timelineDetailActions(personId);
        const menu = document.createElement('div');
        menu.className = 'context-menu tld-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', strings.timeline.actions.more);
        menu.innerHTML = items.map(a => a.disabled
            ? `<div class="context-menu-item is-disabled" role="menuitem" tabindex="-1" aria-disabled="true">${menuItemBody(a)}</div>`
            : `<div class="context-menu-item" role="menuitem" tabindex="-1" data-action="${esc(a.action)}">${menuItemBody(a)}</div>`).join('');
        document.body.appendChild(menu);
        const r = btn.getBoundingClientRect();
        const M = 8;
        const x = Math.max(M, Math.min(r.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - M));
        const below = r.bottom + 4 + menu.offsetHeight <= window.innerHeight - M;
        menu.style.left = `${Math.round(x)}px`;
        menu.style.top = `${Math.round(below ? r.bottom + 4 : Math.max(M, r.top - 4 - menu.offsetHeight))}px`;
        btn.setAttribute('aria-expanded', 'true');
        const rows = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
        const onKey = (e: KeyboardEvent): void => {
            const i = rows.indexOf(document.activeElement as HTMLElement);
            if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); close(true); return; }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
                e.preventDefault(); e.stopPropagation();
                const n = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1
                    : (i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
                rows[n]?.focus();
                return;
            }
            if ((e.key === 'Enter' || e.key === ' ') && i >= 0) { e.preventDefault(); e.stopPropagation(); rows[i].click(); }
        };
        const onDown = (e: PointerEvent): void => {
            if (menu.contains(e.target as Node) || btn.contains(e.target as Node)) return;
            close(false);
        };
        const close = (refocus: boolean): void => {
            if (moreMenu?.el !== menu) return;
            moreMenu = null;
            window.removeEventListener('keydown', onKey, true);
            document.removeEventListener('pointerdown', onDown, true);
            menu.remove();
            btn.setAttribute('aria-expanded', 'false');
            if (refocus && btn.isConnected) btn.focus({ preventScroll: true });
        };
        menu.addEventListener('click', (e) => {
            const item = (e.target as Element).closest<HTMLElement>('[data-action]');
            if (!item) return;
            close(false);
            this.runTimelineDetailAction(item.dataset.action!, personId);
        });
        window.addEventListener('keydown', onKey, true);
        document.addEventListener('pointerdown', onDown, true);
        moreMenu = { el: menu, close };
        rows.find(r => r.getAttribute('aria-disabled') !== 'true')?.focus({ preventScroll: true });
    },

    /** One of the detail's actions (spec 128 §3). */
    runTimelineDetailAction(action: string, personId: PersonId): void {
        switch (action) {
            case 'page': this.openTimelinePersonPage(personId); return;
            case 'family': this.showTimelineFamily(personId); return;
            case 'life': TreeRenderer.zoomTimelineToLife(personId); return;
            case 'focus': void TreeRenderer.setFocus(personId); return;
            case 'tree':
                // As the Table's "In the tree": the family diagram with the person in the middle.
                TreeRenderer.presetViewMode('family');
                void TreeRenderer.setFocus(personId).then(() => {
                    ZoomPan.centerOnPerson(personId);
                    ZoomPan.highlightPerson(personId);
                });
                return;
            case 'map':
                if (this.showOnMapState().disabled) return;
                this.setDisplayViewMode('map');
                requestAnimationFrame(() => requestAnimationFrame(() => this.revealMapPerson(personId)));
                return;
        }
    },

    /**
     * The person page from the Timeline (spec 128 §3): its close brings the
     * axis back as it stood — the open detail, the rows' and the panel's scroll.
     */
    openTimelinePersonPage(personId: PersonId): void {
        const st = TreeRenderer.getTimelineState();
        this.showPersonPage(personId, {
            onClose: () => {
                if (TreeRenderer.getViewMode() !== 'timeline') return;
                TreeRenderer.setTimelineState(st);
                requestAnimationFrame(() => detailRoot()?.querySelector<HTMLElement>('.tld-name')?.focus({ preventScroll: true }));
            },
        });
    },

    /** "N children ›" over the open row's chart (the larger detail is not there yet): the person page. */
    timelineKidsMore(): void {
        const det = TreeRenderer.getTimelineDetail();
        if (det) this.openTimelinePersonPage(det.personId);
    },

    // ── Family on the axis (spec 128 §3) ──

    /** The rows of the person's family (or of `ids`) until the chip's ×; the scope's switch stays as it was. */
    showTimelineFamily(personId: PersonId, ids?: PersonId[]): void {
        const list = ids ?? personFamilyIds(DataManager.getData(), personId) as PersonId[];
        family = { personId, treeId: DataManager.getCurrentTreeId(), ids: [...new Set(list)] };
        const box = document.getElementById('timeline-container');
        if (box) box.scrollTop = 0;
        TreeRenderer.redrawTimeline();
    },

    /** The family on the axis ended (its ×, another scope chosen): the scope's rows again. */
    clearTimelineFamily(redraw = true): void {
        if (!family) return;
        family = null;
        if (redraw) TreeRenderer.redrawTimeline();
    },

    /** The rows of "Family on the axis" while it stands in this tree (else null). */
    timelineFamilyIds(): PersonId[] | null {
        if (!family) return null;
        if (family.treeId !== DataManager.getCurrentTreeId()) { family = null; return null; }
        const persons = DataManager.getData().persons;
        return family.ids.filter(id => !!persons[id]);
    },

    // ── The chips on the view's bar (spec 128 §6, §3) ──

    renderTimelineChips(): void {
        const box = document.querySelector<HTMLElement>('#timeline-toolbar .tl-chips');
        if (!box) return;
        if (!box.dataset.wired) {
            box.dataset.wired = '1';
            box.addEventListener('click', (e) => {
                const chip = (e.target as Element).closest<HTMLElement>('.tl-chip[data-chip]');
                if (!chip) return;
                const id = chip.dataset.personId as PersonId;
                if ((e.target as Element).closest('.tl-chip-x')) {
                    if (chip.dataset.chip === 'focus') TreeRenderer.hideTimelineFocus();
                    else this.clearTimelineFamily();
                    return;
                }
                if ((e.target as Element).closest('.tl-chip-name') && id && !chip.classList.contains('is-off')) TreeRenderer.openTimelineDetail(id);
            });
        }
        const C = strings.timeline.chips;
        const rows = new Set(TreeRenderer.getTimelineModel()?.rows.map(r => r.personId) ?? []);
        const chip = (kind: 'focus' | 'family', id: PersonId, label: string, clear: string): string => {
            const name = personName(id);
            const off = !rows.has(id);
            return `<span class="tl-chip${off ? ' is-off' : ''}" role="group" aria-label="${esc(`${label} ${name}`)}" data-chip="${kind}" data-person-id="${esc(id)}">`
                + `<span class="tl-chip-k">${esc(label)}</span><button type="button" class="tl-chip-name">${esc(name)}</button>`
                + (off ? `<span class="tl-chip-note">${esc(C.offAxis)}</span>` : '')
                + `<button type="button" class="tl-chip-x" aria-label="${esc(clear)}" title="${esc(clear)}">×</button></span>`;
        };
        const parts: string[] = [];
        const focusId = TreeRenderer.getFocusPersonId() ?? null;
        if (focusId && TreeRenderer.isTimelineFocusShown() && DataManager.getPerson(focusId)) {
            parts.push(chip('focus', focusId, C.focus, C.clearFocus(personName(focusId))));
        }
        const fam = this.timelineFamilyIds() ? family : null;
        if (fam) parts.push(chip('family', fam.personId, C.family, C.clearFamily(personName(fam.personId))));
        const html = parts.join('');
        if (box.innerHTML !== html) box.innerHTML = html;
    },

    // ── Geometry and state for the renderer ──

    /** The panel's width on the right of the axis (`--tl-detail-w`): 360 / 320 px; none on a phone (a sheet) or closed. */
    applyTimelineDetailWidth(open: boolean): void {
        const w = open && !sheetMode() ? (window.innerWidth > 1180 ? PANEL_WIDE : PANEL_NARROW) : 0;
        document.body.style.setProperty('--tl-detail-w', `${w}px`);
    },

    /**
     * The open row of a person (spec 128 §1): their life chart in the axis'
     * scale under the line, measured off screen and capped (240 px, a phone
     * 200); the children's lines left out when they do not fit ("N children ›").
     * No chart (a protected living person, fewer than two dated points): a sentence or the name alone.
     */
    timelineOpenRow(row: TimelineRow, o: { plotW: number; axis: { from: number; to: number }; rowH: number; narrow: boolean }): TimelineOpenRow {
        const D = strings.timeline.detail;
        const data = DataManager.getData();
        const id = row.personId as PersonId;
        const key = JSON.stringify([id, o.plotW, o.axis, o.rowH, o.narrow, DataManager.getContentRevision(), getCurrentLanguage()]);
        if (chartCache?.key === key) return chartCache.row;
        const d = computeTimelineDetail(data, id);
        const own = d?.chronology.filter(e => e.point).length ?? row.events.length;
        const age = d?.age ? `${d.age.approx ? '~' : ''}${D.age(d.age.years)}` : '';
        const meta = D.meta(age, own);
        const input = lifeChartInput(data, id);
        let chartHtml: string;
        let chartH: number;
        if (!input) {
            const p = data.persons[id];
            // A protected file's living person carries initials only (spec 151): said so, quietly.
            const shielded = !!p && row.isLiving && /^\p{L}\.?$/u.test(p.firstName.trim()) && /^\p{L}?\.?$/u.test(p.lastName.trim());
            chartHtml = shielded ? `<p class="tl-chart-note">${esc(D.protectedLiving)}</p>` : '';
            chartH = shielded ? 28 : 0;
        } else {
            ensurePageCss();
            const lang = getCurrentLanguage();
            const chart = lifeChartHtml(input, { lang, mode: 'app', width: o.plotW, axis: o.axis });
            const cap = o.narrow ? CHART_CAP_PHONE : CHART_CAP;
            const host = document.createElement('div');
            host.className = 'tl-chart';
            host.style.cssText = `position:absolute;left:-10000px;top:0;width:${o.plotW}px;height:auto;visibility:hidden;`;
            host.innerHTML = `<div class="tl-chart-in pp-no-history">${chart}</div>`;
            document.body.appendChild(host);
            let h = host.scrollHeight;
            const kids = input.lines.filter(l => l.kind === 'child').length;
            let noKids = false;
            if (h > cap && kids > 0) {
                host.firstElementChild!.classList.add('pp-no-kids');
                h = host.scrollHeight + 18;
                noKids = true;
            }
            host.remove();
            chartH = Math.min(cap, Math.ceil(h));
            chartHtml = `<div class="tl-chart-in pp-no-history${noKids ? ' pp-no-kids' : ''}">${chart}</div>`
                + (noKids ? `<button type="button" class="link-button tl-kids-more">${esc(D.kidsMore(kids))}</button>` : '');
        }
        const height = Math.max(o.rowH + (chartH ? chartH + 8 : 0), o.rowH + 18);
        const out: TimelineOpenRow = { personId: id, height, chartHtml, meta };
        chartCache = { key, row: out };
        return out;
    },

    /** The panel's sections scrolled (px). */
    timelineDetailPanelScroll(): number {
        return detailRoot()?.querySelector<HTMLElement>('.tld-body')?.scrollTop ?? 0;
    },

    setTimelineDetailPanelScroll(px: number): void {
        const body = detailRoot()?.querySelector<HTMLElement>('.tld-body');
        if (body) body.scrollTop = px;
    },

    // ── A phone (≤ 640 px upright): the detail as a bottom sheet ──

    ensureTimelineDetailSheet(): HTMLElement | null {
        if (sheet?.isConnected && this.bottomSheet?.contains(sheet)) return sheet.querySelector<HTMLElement>('.tld');
        const el = this.showLifelineHistorySheet('tld-sheet', 'dialog', strings.timeline.detail.region(''), '<div class="tld"></div>');
        sheet = el;
        drawnKey = '';
        const root = el.querySelector<HTMLElement>('.tld')!;
        root.addEventListener('click', (e) => this.onTimelineDetailClick(e));
        // The sheet closed (a tap beside it, its gesture): the detail with it.
        this.bottomSheetOnClose = () => {
            if (sheet !== el) return;
            sheet = null;
            drawnKey = '';
            if (TreeRenderer.getTimelineDetail()) TreeRenderer.closeTimelineDetail();
        };
        return root;
    },

    closeTimelineDetailSheet(): void {
        if (!sheet) return;
        const el = sheet;
        sheet = null;
        if (this.bottomSheet?.contains(el)) this.hideBottomSheet();
    },

    // ── Keys (spec 128 §1): Escape closes, ↑ / ↓ the previous / next row's detail ──

    wireTimelineDetailKeys(): void {
        if (keysWired) return;
        keysWired = true;
        document.addEventListener('keydown', (e) => {
            if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
            if (e.key !== 'Escape' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
            if (TreeRenderer.getViewMode() !== 'timeline' || !TreeRenderer.getTimelineDetail()) return;
            // A dialog, a menu, a popover or another sheet over the axis has the keys first.
            if (document.querySelector('.modal-overlay.active, .context-menu, .tl-pop, .scope-pick')) return;
            if (this.bottomSheet && !(sheet && this.bottomSheet.contains(sheet))) return;
            const t = e.target as HTMLElement | null;
            if (t?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
            if (e.key === 'Escape') {
                e.preventDefault();
                TreeRenderer.closeTimelineDetail({ restoreFocus: true });
                return;
            }
            // The arrows only where the axis or its panel has the keyboard (or nothing has it).
            const inAxis = !t || t === document.body || !!t.closest?.('#timeline-container, aside.tld, .tld-sheet');
            if (!inAxis || t?.closest?.('.tld-body')) return;
            e.preventDefault();
            TreeRenderer.stepTimelineDetail(e.key === 'ArrowDown' ? 1 : -1);
        });
    },
});
