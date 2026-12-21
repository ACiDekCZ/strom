/**
 * The recipient's start (1221 §1–§2): a file opened in view mode (a gift's
 * app, an export with the view-mode switch) opens on what there is to look at
 * and what works here — the recommended lists, the views the tree has, how
 * the tree reads, what a click does — in the window of the old welcome
 * (#share-welcome-modal, which stays as it was for shared files outside view
 * mode). Once closed it is remembered per file and opens again only on asking.
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import type { Person, PersonId } from '../types.js';
import { TreeRenderer } from '../renderer.js';
import { iconSvg, type IconName } from '../icons.js';
import { shownName } from '../person-name.js';
import { cardYears } from '../card-fields.js';
import { hasHelpData } from '../help/help-data.js';
import {
    browseStartKey, browseStartModel as buildBrowseStartModel, readBrowseStartSeen, writeBrowseStartSeen,
    type BrowseStartActionId, type BrowseStartCan, type BrowseStartLook, type BrowseStartModel,
} from '../browse-start.js';
import { recommendBlock, recommendOverviewHtml, recommendStartHtml, recommendTourOf, type RecommendBlock } from './person-list-alert-ui.js';
import { attachScrollHint } from './modal-skeleton.js';
import { uiModule } from './module.js';

const MODAL_ID = 'share-welcome-modal';

const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const STORES = [() => localStorage, () => sessionStorage];

/** The start open now: shown again from a menu (Close only), the person it shows, what Recommended offered. */
let open: { reopen: boolean; focusId: PersonId | null; rec: RecommendBlock | null } | null = null;

const SEARCH_ICON = '<svg class="ui-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>';
const icon = (name: IconName): string => iconSvg(name, { size: 18 });

/** "Houses…" → "Houses": a menu's name without its dots. */
const bare = (label: string): string => label.replace(/\s*…$/, '');

function initials(p: Person): string {
    return ((p.firstName?.trim()[0] ?? '') + (p.lastName?.trim()[0] ?? '')).toUpperCase() || '·';
}

/** A small card of the "How the tree reads" picture (not a tree card: never clicked, never counted). */
function miniCard(p: Person, x: number, y: number, focused: boolean): string {
    const g = p.gender === 'male' ? ' m' : p.gender === 'female' ? ' f' : '';
    const years = cardYears(p, false, 'signs');
    return `<div class="sw-pc${g}${focused ? ' fo' : ''}" style="left:${x}px;top:${y}px"><span class="sw-pc-av">${esc(initials(p))}</span>`
        + `<span class="sw-pc-t"><span class="sw-pc-n">${esc(shownName(p))}</span>${years ? `<span class="sw-pc-y">${esc(years)}</span>` : ''}</span></div>`;
}

/** The parents side by side with the couple's line, the person under them (or the person alone). */
function familyHtml(m: BrowseStartModel): string {
    const data = DataManager.getData();
    if (!m.focus) return '';
    const me = data.persons[m.focus.id];
    const parents = m.focus.parents.map(id => data.persons[id]);
    if (!parents.length) {
        return `<div class="sw-fam is-alone" aria-hidden="true"><div class="sw-fam-in">${miniCard(me, 108, 0, true)}</div></div>`;
    }
    const lines = parents.length === 2
        ? '<div class="sw-ln" style="left:188px;top:31px;width:28px;height:2px"></div><div class="sw-ln" style="left:201px;top:32px;width:2px;height:76px"></div>'
        : '<div class="sw-ln" style="left:201px;top:64px;width:2px;height:44px"></div>';
    const cards = parents.length === 2
        ? miniCard(parents[0], 0, 0, false) + miniCard(parents[1], 216, 0, false)
        : miniCard(parents[0], 108, 0, false);
    return `<div class="sw-fam" aria-hidden="true"><div class="sw-fam-in">${lines}${cards}${miniCard(me, 108, 108, true)}</div></div>`;
}

function row(iconHtml: string, title: string, text: string, go: BrowseStartActionId | null): string {
    const t = strings.browseStart;
    const btn = go
        ? `<button type="button" class="sw-go" data-sw="${go}" aria-label="${esc(`${bare(t.show.replace(/\s*›$/, ''))}: ${title}`)}">${esc(t.show)}</button>`
        : '';
    return `<div class="sw-row${go ? '' : ' sw-row-plain'}">${iconHtml}<div class="sw-rx"><span class="sw-rt">${esc(title)}</span>`
        + `<span class="sw-rd">${esc(text)}</span></div>${btn}</div>`;
}

function lookRow(l: BrowseStartLook): string {
    const t = strings.browseStart;
    const v = strings.viewModeSwitch;
    const data = DataManager.getData();
    switch (l.id) {
        case 'map': return row(icon('pin'), v.map, t.mapLine, 'map');
        case 'timeline': return row(icon('timer'), v.timeline, t.timelineLine(l.n ?? 0, l.since ?? 0), 'timeline');
        case 'houses': return row(icon('home'), bare(strings.houses.menu), t.housesLine(l.n ?? 1), 'houses');
        case 'fan': {
            const p = l.pid ? data.persons[l.pid] : null;
            return row(icon('users'), v.fan, t.fanLine(p ? shownName(p) : '', l.gens ?? 2), 'fan');
        }
        case 'overview': return row(icon('info'), strings.treeOverview.menu, t.overviewLine(l.names ?? [], !!l.more), 'overview');
    }
}

function canRow(c: BrowseStartCan, touch: boolean): string {
    const t = strings.browseStart;
    switch (c.id) {
        case 'person': {
            const rel = strings.contextMenu.relationship;
            return row(icon('user'), t.personTitle, touch ? t.personLine.touch(rel) : t.personLine.mouse(rel), 'person');
        }
        case 'search': return row(SEARCH_ICON, t.searchTitle, t.searchLine, 'search');
        case 'media': return row(icon('image'), t.mediaTitle, c.n ? t.mediaLine(c.n) : t.sourcesLine, null);
        case 'family': return row(icon('book'), t.familyTitle, t.familyLine, null);
    }
}

function bodyHtml(m: BrowseStartModel, rec: RecommendBlock | null, touch: boolean): string {
    const t = strings.browseStart;
    const a = strings.lists.alert;
    const data = DataManager.getData();
    const recHtml = rec
        ? `<section class="sw-sect sw-rec"><h3 class="sw-sec">${esc(a.recommendTitle)}</h3>`
            + `<p class="sw-lead">${esc(a.recommendLead(rec.rec.n, rec.rec.lists.length))}</p>`
            + recommendOverviewHtml(rec, 'text') + `<div class="sw-rec-start">${recommendStartHtml(rec, false)}</div></section>`
        : '';
    const look = `<section class="sw-sect"><h3 class="sw-sec">${esc(t.secLook)}</h3>${m.look.map(lookRow).join('')}</section>`;
    const me = m.focus ? data.persons[m.focus.id] : null;
    const name = me ? shownName(me) : '';
    const readText = !m.focus ? ''
        : !m.focus.parents.length ? t.readTextAlone(name)
        : m.kind === 'gift' ? t.readText(name) : t.readTextFocus(name);
    const read = m.focus
        ? `<section class="sw-sect"><h3 class="sw-sec">${esc(t.secRead)}</h3>${familyHtml(m)}<p class="sw-txt">${esc(readText)}</p></section>`
        : '';
    const can = `<section class="sw-sect"><h3 class="sw-sec">${esc(t.secCan)}</h3>${m.can.map(c => canRow(c, touch)).join('')}</section>`;
    return `<div class="sw-col">${recHtml}${look}</div><div class="sw-col sw-col-side">${read}${can}</div>`;
}

export const browseStartMethods = uiModule({
    /** Whether this file's start was closed once in this browser. */
    browseStartSeen(): boolean {
        return readBrowseStartSeen(browseStartKey(DataManager.getEmbeddedEnvelope(), location.pathname), STORES);
    },

    /** What the start shows for the tree open now. */
    browseStartModel(focusId: PersonId | null = TreeRenderer.getFocusPersonId()): BrowseStartModel {
        const rec = recommendBlock();
        let mapPlaces = 0;
        try { mapPlaces = this.mapPlacesFor(undefined).length; } catch { /* no map data */ }
        return buildBrowseStartModel({
            data: DataManager.getData(),
            index: DataManager.getLineageIndex(),
            envelope: DataManager.getEmbeddedEnvelope(),
            browseFromFile: DataManager.isBrowseFromFile(),
            focusId,
            mapPlaces,
            materials: this.materialsAppCount(),
            sourcesOffered: this.isSourcesMenuOffered(),
            rec: { n: rec?.rec.n ?? 0, lists: rec?.rec.lists.length ?? 0 },
        });
    },

    /**
     * Fill and open the start. `reopen`: shown again from a menu or the tour's
     * end — Close alone and × (it was seen already).
     */
    showBrowseStart(opts: { reopen?: boolean } = {}): void {
        const modal = document.getElementById(MODAL_ID);
        const box = modal?.querySelector<HTMLElement>(':scope > .modal');
        const body = document.getElementById('share-welcome-body');
        if (!modal || !box || !body) return;
        const reopen = !!opts.reopen;
        const focusId = TreeRenderer.getFocusPersonId();
        const m = this.browseStartModel(focusId);
        const rec = recommendBlock();
        const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
        const t = strings.browseStart;
        open = { reopen, focusId, rec };

        box.classList.add('sw-start');
        box.classList.remove('modal--sm');
        const title = document.getElementById('share-welcome-title');
        if (title) title.textContent = m.withSender ? strings.share.welcomeTitle(m.sender || strings.share.unknownSender) : m.treeName;
        const counts = document.getElementById('share-welcome-counts');
        if (counts) {
            counts.textContent = m.withSender
                ? strings.share.welcomeCounts(m.treeName, m.persons)
                : t.countsNoSender(m.persons, m.generations, m.since);
        }
        const msg = document.getElementById('share-welcome-message');
        if (msg) {
            msg.style.display = m.message ? '' : 'none';
            // textContent (not innerHTML) — the message comes from the file.
            msg.textContent = m.message ?? '';
        }
        body.innerHTML = bodyHtml(m, rec, touch);
        body.hidden = false;
        body.scrollTop = 0;
        if (!body.dataset.swBound) {
            body.dataset.swBound = '1';
            body.addEventListener('click', (e) => this.browseStartClick(e.target as HTMLElement));
        }
        attachScrollHint(body, true);

        // The buttons: "Add what I know" + Browse with a signature or a message; Browse alone without; Close when shown again.
        const close = document.getElementById('share-welcome-close');
        const edit = document.getElementById('share-welcome-edit');
        const x = document.getElementById('share-welcome-x');
        if (close) {
            close.dataset.i18n = reopen ? 'buttons.close' : 'share.welcomeBrowse';
            close.textContent = reopen ? strings.buttons.close : strings.share.welcomeBrowse;
            close.className = 'primary';
            if (edit) close.parentElement?.insertBefore(edit, close);
        }
        if (edit) {
            edit.className = 'secondary';
            edit.hidden = reopen || !m.withSender;
        }
        if (x) x.hidden = !reopen;

        // Under the buttons: moving the tree, nothing changes by mistake, where changes stay, the help.
        const local = document.getElementById('share-welcome-local');
        if (local) {
            local.removeAttribute('data-i18n');
            const editable = !reopen && m.withSender;
            const help = hasHelpData()
                ? ` <button type="button" class="sw-go" data-sw="help">${esc(t.help(strings.help.title))}</button>` : '';
            local.innerHTML = esc(`${touch ? t.move.touch : t.move.mouse} ${t.safe} ${editable ? t.safeLocal : t.safeEdit(strings.viewMode.edit)}`) + help;
            local.hidden = false;
            if (!local.dataset.swBound) {
                local.dataset.swBound = '1';
                local.addEventListener('click', (e) => {
                    if ((e.target as HTMLElement).closest('[data-sw="help"]')) this.browseStartAction('help');
                });
            }
        }

        this.dialogStack = this.dialogStack.filter(id => id !== MODAL_ID);
        this.pushDialog(MODAL_ID);
        modal.classList.add('active');
        (close as HTMLElement | null)?.focus({ preventScroll: true });
        // At a file's opening the start comes before the first drawing picks the person in focus:
        // its fan and "How the tree reads" are filled in once there is one.
        if (!focusId) this.browseStartAwaitFocus(touch);
    },

    /** Fill the start's body again when the tree has a person in focus (at most 5 s; only while it is open). */
    browseStartAwaitFocus(touch: boolean): void {
        const until = Date.now() + 5000;
        const tick = (): void => {
            if (!open || open.focusId) return;
            const pid = TreeRenderer.getFocusPersonId();
            if (!pid) { if (Date.now() < until) setTimeout(tick, 50); return; }
            const body = document.getElementById('share-welcome-body');
            if (!body) return;
            open.focusId = pid;
            const top = body.scrollTop;
            body.innerHTML = bodyHtml(this.browseStartModel(pid), open.rec, touch);
            body.scrollTop = top;
        };
        setTimeout(tick, 0);
    },

    /** A press in the start's body: a "View ›", or a tour of Recommended. */
    browseStartClick(target: HTMLElement): void {
        const go = target.closest<HTMLElement>('[data-sw]');
        if (go?.dataset.sw) { this.browseStartAction(go.dataset.sw as BrowseStartActionId); return; }
        const rec = open?.rec;
        const tourOf = rec ? recommendTourOf(target, rec) : null;
        if (!tourOf) return;
        this.closeBrowseStart('action');
        void this.startAlertTour(tourOf);
    },

    /**
     * Close the start: remembered as seen (a file in view mode), "Recommended"
     * lit up if it waited, the focus on the person's card unless something
     * opens next (`action`).
     */
    closeBrowseStart(how: 'browse' | 'action' | 'esc'): void {
        const modal = document.getElementById(MODAL_ID);
        const was = open;
        open = null;
        if (DataManager.isBrowseFromFile()) {
            writeBrowseStartSeen(browseStartKey(DataManager.getEmbeddedEnvelope(), location.pathname), STORES);
        }
        this.dialogStack = this.dialogStack.filter(id => id !== MODAL_ID);
        modal?.classList.remove('active');
        this.flashAlertRecommend();
        if (how === 'action' || !was) return;
        const pid = TreeRenderer.getFocusPersonId();
        const card = pid ? document.querySelector<HTMLElement>(`#tree-canvas .person-card[data-id="${CSS.escape(pid)}"]`) : null;
        const active = document.activeElement;
        if (card && (!active || active === document.body || modal?.contains(active))) card.focus({ preventScroll: true });
    },

    /** "View ›": the start closes and the view or window opens, in the person in focus. */
    browseStartAction(id: BrowseStartActionId): void {
        const focusId = open?.focusId ?? TreeRenderer.getFocusPersonId();
        this.closeBrowseStart('action');
        switch (id) {
            case 'map':
                this.setDisplayViewMode('map');
                // Migration over time when the tree has dated places (toggleMapTime does nothing without).
                if (!this.mapTimeOn) this.toggleMapTime();
                return;
            case 'timeline': this.setDisplayViewMode('timeline'); return;
            case 'fan': this.setDisplayViewMode('fan'); return;
            case 'houses': this.showHousesWindow(); return;
            case 'overview': this.showActiveTreeOverview(); return;
            case 'person': if (focusId) this.showPersonReadDetail(focusId, null); return;
            case 'search': this.toolbarSearchPicker?.focusInput(); return;
            case 'help': this.showHelp('A9.9'); return;
        }
    },
});
