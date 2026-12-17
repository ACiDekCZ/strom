/**
 * "Highlight…" from a person's menu (spec 189 §5, V1): the person into a
 * fixed list that highlights its people, with a note on the person; or a new
 * such list (a ready-made symbol, its name, where it shows); or, when the
 * person is in the chosen list already, their note changed or the person
 * taken out. Every change is one undo step with its toast (DataManager).
 */

import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import type { PersonId, PersonList, PersonListAlertPreset, PersonListAlertSymbol } from '../types.js';
import { listDisplayName, listIsAuto } from '../person-lists.js';
import { ALERT_PERSON_NOTE_MAX, ALERT_PRESETS, cleanEmoji, cleanShortText, FLAG_LETTER, graphemeCount } from '../person-lists-data.js';
import { alertIndex, alertListPeople, alertLists, alertsStale, alertSymbolHtml, flagText, PRESET_EMOJI, presetName, type AlertCtx, type AlertMark } from '../person-list-alerts.js';
import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import { isMobile, MQ_PHONE_LANDSCAPE } from '../breakpoints.js';
import { closeStatusTip, openPanelTip, statusTipTrigger } from './status-tip.js';
import { selectionGroup } from './view-selection-ui.js';
import { shownName } from '../person-name.js';
import { cardYears } from '../card-fields.js';
import { uiModule } from './module.js';

const DIALOG_ID = 'person-list-alert';

const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface HighlightState {
    pid: PersonId;
    mode: 'pick' | 'new';
    listId: string | null;
    note: string;
    noteTouched: boolean;
    /** New highlight: the ready-made symbol, or "Other" with its field. */
    preset: PersonListAlertPreset | 'other' | null;
    other: string;
    otherErr: string | null;
    name: string;
    nameTouched: boolean;
    card: boolean;
    table: boolean;
    gift: boolean;
    opener: HTMLElement | null;
}

let hl: HighlightState | null = null;

/** The highlight's panel (spec 189 §8): whose, which list, where its marks are, the note being edited. */
interface PanelState {
    pid: PersonId;
    listId: string;
    where: AlertCtx['where'];
    editing: boolean;
    sheet: boolean;
}
let panel: PanelState | null = null;

function alertCtx(where: AlertCtx['where']): AlertCtx {
    return { mode: DataManager.isBrowse() ? 'browse' : 'edit', where };
}

function marksOf(pid: PersonId, where: AlertCtx['where']): readonly AlertMark[] {
    return alertIndex(DataManager.getLineageIndex(), alertCtx(where)).get(pid) ?? [];
}

/** The panel's markup: tabs of the lists, the list with ‹ ›, its note, the person, the actions. */
function panelHtml(st: PanelState, marks: readonly AlertMark[]): string {
    const a = strings.lists.alert;
    const mark = marks.find(m => m.listId === st.listId) ?? marks[0];
    const list = DataManager.getPersonList(mark.listId);
    const p = DataManager.getData().persons[st.pid];
    if (!list || !p) return '';
    const browse = DataManager.isBrowse();
    const ro = browse || DataManager.listsReadOnly();
    const people = alertListPeople(DataManager.getLineageIndex(), list);
    const i = people.indexOf(st.pid);
    const tabs = marks.length > 1
        ? `<div class="ua-p-tabs" role="tablist" aria-label="${esc(a.head)}">` + marks.map(m => {
            const on = m.listId === mark.listId;
            const symOnly = marks.length >= 3;
            return `<button type="button" class="sel-tab${symOnly ? ' ua-tab-sym' : ''}" role="tab" aria-selected="${on}" data-ua="tab" data-list="${esc(m.listId)}"`
                + `${symOnly ? ` title="${esc(m.name)}" aria-label="${esc(m.name)}"` : ''}>${alertSymbolHtml(m.symbol)}`
                + `${symOnly ? '' : `<span class="ua-p-tab-t">${esc(m.name)}</span>`}</button>`;
        }).join('') + '</div>'
        : '';
    const nav = people.length > 1
        ? `<span class="ua-p-nav"><button type="button" data-ua="prev" aria-label="${esc(a.prev)}" aria-disabled="${i <= 0}">‹</button>`
            + `<span class="ua-p-pos">${esc(a.pos(i + 1, people.length))}</span>`
            + `<button type="button" data-ua="next" aria-label="${esc(a.next)}" aria-disabled="${i < 0 || i >= people.length - 1}">›</button></span>`
        : '';
    const head = `<div class="ua-p-head"><span class="ua-p-title">${alertSymbolHtml(mark.symbol)}<span class="ua-p-title-t" title="${esc(mark.name)}">${esc(mark.name)}</span></span>${nav}</div>`;
    const lnote = mark.note ? `<div class="ua-p-lnote">${esc(mark.note)}</div>` : '';
    const years = cardYears(p, false, 'signs');
    const pn = mark.personNote ?? '';
    const noteEditable = !ro && !mark.auto;
    const pnote = st.editing && noteEditable
        ? `<div class="ua-p-edit"><textarea class="ua-ta" id="ua-p-ta" rows="3" aria-label="${esc(a.personNote)}" aria-describedby="ua-p-ta-n">${esc(pn)}</textarea>`
            + `<span class="ua-count" id="ua-p-ta-n">${esc(a.count(graphemeCount(pn), ALERT_PERSON_NOTE_MAX))}</span></div>`
        : pn ? `<div class="ua-p-pnote">${esc(pn)}</div>`
        : mark.auto ? '' : `<div class="ua-p-pnote is-empty">${esc(a.noPersonNote)}</div>`;
    const act = (key: string, label: string, danger = false): string =>
        `<button type="button" class="st-link${danger ? ' ua-danger' : ''}" data-ua="${key}">${esc(label)}</button>`;
    const acts: string[] = [];
    if (browse) {
        acts.push(act('person', a.openPerson));
    } else if (st.editing && noteEditable) {
        acts.push(act('save', a.save), act('cancel', strings.buttons.cancel));
    } else {
        if (noteEditable) acts.push(act('note', pn ? a.editNote : a.addNote));
        acts.push(act('tree', a.highlightTree), act('list', a.openList));
        if (noteEditable) acts.push(act('remove', a.removeFromList, true));
    }
    return tabs + head + lnote
        + `<div class="ua-p-person"><span class="ua-p-name">${esc(shownName(p))}</span>${years ? `<span class="ua-p-years">${esc(years)}</span>` : ''}${pnote}</div>`
        + `<div class="ua-p-acts">${acts.join('')}</div>`;
}

/** The card's mark of the person (or the card, or the Table's symbols). */
function panelTrigger(pid: PersonId, where: AlertCtx['where']): HTMLElement | null {
    const id = CSS.escape(pid);
    if (where === 'table') return document.querySelector<HTMLElement>(`.ua-cellsyms[data-person-id="${id}"]`);
    return document.querySelector<HTMLElement>(`#tree-canvas .person-card[data-id="${id}"] .ua-pill`)
        ?? document.querySelector<HTMLElement>(`#tree-canvas .person-card[data-id="${id}"]`);
}

/** The lists for recipients in view mode (spec 189 §11) with their people, and how many people in all. */
function recommended(): { lists: { list: PersonList; people: PersonId[] }[]; n: number } {
    if (!DataManager.isBrowse()) return { lists: [], n: 0 };
    const index = DataManager.getLineageIndex();
    const lists = alertLists(DataManager.getPersonLists(), { mode: 'browse', where: 'card' })
        .map(list => ({ list, people: alertListPeople(index, list).filter(id => !!index.data.persons[id] && !index.data.persons[id].isPlaceholder) }))
        .filter(l => l.people.length > 0);
    return { lists, n: new Set(lists.flatMap(l => l.people)).size };
}

/** The relation of a highlighted person to the recipient, as the gift worked it out (spec 189 V3); '' without one. */
function giftRelation(pid: PersonId): string {
    const rel = DataManager.getEmbeddedEnvelope()?.giftAlerts?.relations;
    return rel?.find(r => r.person === pid)?.text ?? '';
}

/** A step of the tour: a person once, at their first list, with the notes of every list they are in. */
interface TourStep {
    pid: PersonId;
    list: PersonList;
    /** The other lists the person is in (their symbols after "also"). */
    also: PersonList[];
    notes: string[];
    /** The list's note on its first person. */
    listNote: string;
}

/** The tour's steps (spec 189 §14): the lists in their order, inside a list its own order, a person once. */
function tourSteps(): TourStep[] {
    const rec = recommended();
    const seen = new Map<PersonId, TourStep>();
    const steps: TourStep[] = [];
    for (const { list, people } of rec.lists) {
        people.forEach((pid, i) => {
            const note = noteOf(list, pid);
            const had = seen.get(pid);
            if (had) {
                had.also.push(list);
                if (note) had.notes.push(note);
                return;
            }
            const step: TourStep = { pid, list, also: [], notes: note ? [note] : [], listNote: i === 0 ? list.alert?.note ?? '' : '' };
            seen.set(pid, step);
            steps.push(step);
        });
    }
    return steps;
}

const TOUR_ID = 'ua-tour';
let tour: { steps: TourStep[]; i: number; back: PersonId | null; onKey: (e: KeyboardEvent) => void } | null = null;

const REC_ID = 'ua-rec';
const REC_BTN_ID = 'ua-rec-btn';
const REC_HL_MS = 4000;
let recHlTimer: ReturnType<typeof setTimeout> | null = null;

const isSheetView = (): boolean => isMobile() || (typeof window.matchMedia === 'function' && window.matchMedia(MQ_PHONE_LANDSCAPE).matches);

/** The fixed lists that highlight, the most recently changed first. */
function highlightLists(): PersonList[] {
    return DataManager.getPersonLists().filter(l => !listIsAuto(l) && l.alert?.on)
        .sort((a, b) => (a.updated < b.updated ? 1 : a.updated > b.updated ? -1 : 0));
}

function noteOf(list: PersonList | undefined, pid: PersonId): string {
    return list?.personNotes?.find(n => n.person === pid)?.note ?? '';
}

/** The new highlight's symbol from the chips (null: the app's general mark), or an error. */
function newSymbol(st: HighlightState): { symbol: PersonListAlertSymbol; err?: string; flag?: string | null } {
    if (st.preset === null) return { symbol: null };
    if (st.preset !== 'other') return { symbol: { t: 'emoji', v: PRESET_EMOJI[st.preset] } };
    const raw = st.other.trim();
    if (!raw) return { symbol: null };
    const a = strings.lists.alert;
    if (FLAG_LETTER.test(raw)) return { symbol: null, err: a.flag, flag: flagText(raw) };
    const text = cleanShortText(raw);
    if (text) return { symbol: { t: 'text', v: text } };
    const emoji = cleanEmoji(raw);
    return emoji ? { symbol: { t: 'emoji', v: emoji } } : { symbol: null, err: a.badEmoji };
}

let staleCheck = 0;

export const personListAlertMethods = uiModule({
    /**
     * After every commit and undo: when the lists' highlights changed and no
     * render followed (a list's change draws no tree of its own), the tree or
     * the Table is drawn again, once a frame; "Recommended" follows too.
     */
    alertMarksChanged(): void {
        if (typeof requestAnimationFrame === 'undefined' || staleCheck) return;
        staleCheck = requestAnimationFrame(() => {
            staleCheck = 0;
            if (!alertsStale(DataManager.getData())) return;
            TreeRenderer.render();
            this.syncAlertRecommend();
        });
    },

    /**
     * View mode (spec 189 §11): "⭐ Recommended 7" after Edit in the toolbar
     * while lists for recipients have people, lit up once per file.
     */
    syncAlertRecommend(): void {
        if (typeof document === 'undefined') return;
        const group = document.getElementById('vw-mode-group');
        if (!group) return;
        const rec = recommended();
        let btn = document.getElementById(REC_BTN_ID) as HTMLButtonElement | null;
        if (rec.n === 0) {
            if (btn) btn.hidden = true;
            this.closeAlertRecommend(false);
            this.endAlertTour(false);
            return;
        }
        const a = strings.lists.alert;
        if (!btn) {
            btn = document.createElement('button');
            btn.type = 'button';
            btn.id = REC_BTN_ID;
            btn.className = 'secondary vw-edit ua-rec-btn';
            btn.setAttribute('aria-haspopup', 'dialog');
            btn.setAttribute('aria-expanded', 'false');
            btn.addEventListener('click', () => this.toggleAlertRecommend());
            group.appendChild(btn);
        }
        btn.hidden = false;
        btn.innerHTML = `${alertSymbolHtml(rec.lists[0].list.alert!.symbol)}<span class="ua-rec-label">${esc(a.recommend)}</span><span class="ua-rec-n">${rec.n}</span>`;
        btn.setAttribute('aria-label', a.recommendAria(rec.n));
        btn.title = a.recommendTitle;
        // Lit up the first time in an opening of the file (sessionStorage), 4 s.
        const key = `strom.uaRecHl.${DataManager.getCurrentTreeId() ?? location.pathname}`;
        try {
            if (!sessionStorage.getItem(key)) {
                sessionStorage.setItem(key, '1');
                btn.classList.add('is-hl');
                if (recHlTimer) clearTimeout(recHlTimer);
                recHlTimer = setTimeout(() => { recHlTimer = null; document.getElementById(REC_BTN_ID)?.classList.remove('is-hl'); }, REC_HL_MS);
            }
        } catch { /* storage refused: no light */ }
    },

    /** The row "Recommended to look at (7)" of the phone's More sheet (none without such a list). */
    alertRecommendSheetRow(): { id: string; label: string; run: () => void } | null {
        const rec = recommended();
        return rec.n ? { id: 'sheet-ua-rec', label: strings.lists.alert.recommendRow(rec.n), run: () => this.openAlertRecommend() } : null;
    },

    toggleAlertRecommend(): void {
        if (document.getElementById(REC_ID)) this.closeAlertRecommend();
        else this.openAlertRecommend();
    },

    /** The panel of the lists for recipients and their people in the giver's order; a person shown in the tree. */
    openAlertRecommend(): void {
        this.closeAlertRecommend(false);
        const rec = recommended();
        if (rec.n === 0) return;
        const a = strings.lists.alert;
        const data = DataManager.getData();
        const lists = rec.lists.map(({ list, people }) => {
            const notes = new Map((list.personNotes ?? []).map(n => [n.person, n.note]));
            const rows = people.map(pid => {
                const p = data.persons[pid];
                const years = cardYears(p, false, 'signs');
                const pn = notes.get(pid);
                const rel = giftRelation(pid);
                return `<button type="button" class="ua-rec-p" data-pid="${esc(pid)}" data-list="${esc(list.id)}"><span class="ua-rec-pn">${esc(shownName(p))}</span>`
                    + (years ? `<span class="ua-rec-py">${esc(years)}</span>` : '')
                    + (rel ? `<span class="ua-rec-pr">${esc(rel)}</span>` : '')
                    + (pn ? `<span class="ua-rec-pt">${esc(pn)}</span>` : '') + '</button>';
            }).join('');
            return `<section class="ua-rec-list"><div class="ua-rec-lname">${alertSymbolHtml(list.alert!.symbol)}<span class="ua-rec-lname-t">${esc(listDisplayName(list))}</span>`
                + `<span class="ua-rec-cnt">${people.length}</span></div>`
                + (list.alert?.note ? `<p class="ua-rec-lnote">${esc(list.alert.note)}</p>` : '') + rows + '</section>';
        }).join('');
        const box = document.createElement('div');
        box.id = REC_ID;
        box.className = 'ua-rec';
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-labelledby', 'ua-rec-title');
        box.innerHTML = `<div class="ua-rec-head"><h2 class="ua-rec-title" id="ua-rec-title">${esc(a.recommendTitle)}</h2>`
            + `<button type="button" class="ua-rec-close" data-rec="close" aria-label="${esc(strings.buttons.close)}">&times;</button></div>`
            + `<div class="ua-rec-top"><p class="ua-rec-lead">${esc(a.recommendLead(rec.n, rec.lists.length))}</p>`
            + `<button type="button" class="primary ua-rec-tour" data-rec="tour">${esc(a.tourStart(rec.n))}</button></div>`
            + `<div class="ua-rec-body">${lists}</div>`;
        box.addEventListener('click', (e) => {
            const t = e.target as HTMLElement;
            if (t.closest('[data-rec="close"]')) { this.closeAlertRecommend(); return; }
            if (t.closest('[data-rec="tour"]')) { this.closeAlertRecommend(false); void this.startAlertTour(); return; }
            const row = t.closest<HTMLElement>('.ua-rec-p');
            if (row) void this.showRecommendedPerson(row.dataset.pid as PersonId, row.dataset.list ?? null);
        });
        box.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.closeAlertRecommend(); }
        });
        document.body.appendChild(box);
        const btn = document.getElementById(REC_BTN_ID);
        const r = btn && !btn.hidden && btn.offsetParent ? btn.getBoundingClientRect() : null;
        if (r) {
            box.style.top = `${Math.round(r.bottom + 8)}px`;
            box.style.left = `${Math.round(Math.max(12, Math.min(r.left, window.innerWidth - box.offsetWidth - 12)))}px`;
            btn!.setAttribute('aria-expanded', 'true');
        } else {
            box.style.top = '72px';
            box.style.left = `${Math.round(Math.max(12, (window.innerWidth - box.offsetWidth) / 2))}px`;
        }
        // A press beside the panel closes it (not the button: that toggles).
        const away = (e: PointerEvent): void => {
            const t = e.target as HTMLElement | null;
            if (!document.getElementById(REC_ID)) { document.removeEventListener('pointerdown', away, true); return; }
            if (t?.closest?.(`#${REC_ID}, #${REC_BTN_ID}, #status-tip, .bottom-sheet`)) return;
            this.closeAlertRecommend(false);
        };
        document.addEventListener('pointerdown', away, true);
        box.querySelector<HTMLElement>('.ua-rec-p, .ua-rec-close')?.focus({ preventScroll: true });
    },

    /**
     * The tour of the recommended people (spec 189 §14): a card at the bottom
     * (on a phone held sideways a panel on the right) with the list, the
     * person, their relation to the recipient and the notes; each step puts
     * the person in focus (no history step) and in the middle; the end brings
     * back the focus it started from. The tree stays usable meanwhile.
     */
    async startAlertTour(): Promise<void> {
        this.endAlertTour(false);
        const steps = tourSteps();
        if (steps.length === 0) return;
        const box = document.createElement('div');
        box.id = TOUR_ID;
        box.className = 'ua-tour';
        box.setAttribute('role', 'region');
        box.setAttribute('aria-label', strings.lists.alert.tourAria);
        // The parts stay (the live region is announced when its content changes, not when it is made anew).
        box.innerHTML = '<div class="ua-tour-top"></div><div class="ua-tour-progress" aria-hidden="true"></div>'
            + '<div class="ua-tour-live" aria-live="polite"></div><div class="ua-tour-bar"></div>';
        box.addEventListener('click', (e) => {
            const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tour]');
            if (!b) return;
            const act = b.dataset.tour;
            if (act === 'prev') void this.alertTourGo(-1);
            else if (act === 'next') void this.alertTourGo(1);
            else this.endAlertTour();
        });
        const onKey = (e: KeyboardEvent): void => {
            if (!document.getElementById(TOUR_ID)) return;
            const t = e.target as HTMLElement | null;
            if (t?.closest?.('input, textarea, select, [contenteditable="true"], .modal, [role="dialog"]')) return;
            if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); void this.alertTourGo(-1); }
            else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); void this.alertTourGo(1); }
            else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.endAlertTour(); }
        };
        document.addEventListener('keydown', onKey, true);
        tour = { steps, i: 0, back: TreeRenderer.getFocusPersonId(), onKey };
        document.body.appendChild(box);
        await this.alertTourShow();
        box.querySelector<HTMLElement>('[data-tour="next"], [data-tour="end"]')?.focus({ preventScroll: true });
    },

    isAlertTourOn(): boolean {
        return !!tour && !!document.getElementById(TOUR_ID);
    },

    /** One step back or on (not past the ends). */
    async alertTourGo(d: number): Promise<void> {
        if (!tour) return;
        const i = Math.max(0, Math.min(tour.steps.length - 1, tour.i + d));
        if (i === tour.i) return;
        tour.i = i;
        await this.alertTourShow();
    },

    /** The card of the step now, and the tree on its person. */
    async alertTourShow(): Promise<void> {
        const box = document.getElementById(TOUR_ID);
        if (!tour || !box) return;
        const { steps, i } = tour;
        const st = steps[i];
        const a = strings.lists.alert;
        const p = DataManager.getData().persons[st.pid];
        if (!p) return;
        const last = i === steps.length - 1;
        const years = cardYears(p, false, 'signs');
        const rel = giftRelation(st.pid);
        const also = st.also.length
            ? `<span class="ua-tour-also">· ${esc(a.tourAlso)} ${st.also.map(l => alertSymbolHtml(l.alert?.symbol ?? null)).join(' ')}</span>` : '';
        const progress = steps.map((_, k) => `<i${k <= i ? ' class="on"' : ''}></i>`).join('');
        const btns = last
            ? `<button type="button" class="secondary ua-tour-end" data-tour="close">${esc(a.tourClose)}</button>`
              + `<span class="ua-tour-keys">${esc(a.tourKeys)}</span>`
              + `<button type="button" class="secondary" data-tour="prev"${i === 0 ? ' disabled' : ''}>${esc(a.tourPrev)}</button>`
              + `<button type="button" class="primary" data-tour="end">${esc(a.tourEnd)}</button>`
            : `<button type="button" class="secondary ua-tour-end" data-tour="end">${esc(a.tourEnd)}</button>`
              + `<span class="ua-tour-keys">${esc(a.tourKeys)}</span>`
              + `<button type="button" class="secondary" data-tour="prev"${i === 0 ? ' disabled' : ''}>${esc(a.tourPrev)}</button>`
              + `<button type="button" class="primary" data-tour="next">${esc(a.tourNext)}</button>`;
        const part = (cls: string): HTMLElement => box.querySelector<HTMLElement>(`.${cls}`)!;
        const hadFocus = box.contains(document.activeElement);
        part('ua-tour-top').innerHTML = `${alertSymbolHtml(st.list.alert?.symbol ?? null)}<span class="ua-tour-list">${esc(listDisplayName(st.list))}</span>${also}`
            + `<span class="ua-tour-pos">${esc(a.tourPos(i + 1, steps.length))}</span>`;
        part('ua-tour-progress').innerHTML = progress;
        part('ua-tour-live').innerHTML = (st.listNote ? `<div class="ua-tour-lnote">${esc(st.listNote)}</div>` : '')
            + `<div class="ua-tour-name">${esc(shownName(p))}${years ? `<span class="ua-tour-years">${esc(years)}</span>` : ''}</div>`
            + (rel ? `<div class="ua-tour-rel">${esc(rel)}</div>` : '')
            + st.notes.map(n => `<div class="ua-tour-note">${esc(n)}</div>`).join('');
        part('ua-tour-bar').innerHTML = btns;
        box.dataset.pid = st.pid;
        // The focused button again after the redraw (the keys and a press on Next keep going).
        const focusAct = last ? 'end' : 'next';
        if (hadFocus || document.activeElement === document.body) {
            box.querySelector<HTMLElement>(`[data-tour="${focusAct}"]`)?.focus({ preventScroll: true });
        }
        if (TreeRenderer.getFocusPersonId() !== st.pid) await TreeRenderer.setFocus(st.pid, true, undefined, { history: 'replace' });
        ZoomPan.centerOnPerson(st.pid, { avoid: document.getElementById(TOUR_ID) });
    },

    /** The tour ended: the card gone, the focus back where it started (the recipient in a gift). */
    endAlertTour(restore = true): void {
        const t = tour;
        tour = null;
        document.getElementById(TOUR_ID)?.remove();
        if (!t) return;
        document.removeEventListener('keydown', t.onKey, true);
        if (restore && t.back && DataManager.getData().persons[t.back] && TreeRenderer.getFocusPersonId() !== t.back) {
            void TreeRenderer.setFocus(t.back, true, undefined, { history: 'replace' }).then(() => ZoomPan.centerOnPerson(t.back!));
        } else if (restore && t.back) {
            ZoomPan.centerOnPerson(t.back);
        }
    },

    isAlertRecommendOpen(): boolean {
        return !!document.getElementById(REC_ID);
    },

    closeAlertRecommend(restoreFocus = true): void {
        const box = document.getElementById(REC_ID);
        if (!box) return;
        box.remove();
        const btn = document.getElementById(REC_BTN_ID);
        btn?.setAttribute('aria-expanded', 'false');
        if (restoreFocus && btn && !btn.hidden && btn.offsetParent) btn.focus({ preventScroll: true });
    },

    /** A person of the panel: the tree moved to them (the focus there when they are not drawn), their highlight's panel. */
    async showRecommendedPerson(pid: PersonId, listId: string | null): Promise<void> {
        if (isSheetView()) this.closeAlertRecommend(false);
        if (!TreeRenderer.isVisible(pid)) await TreeRenderer.setFocus(pid);
        ZoomPan.centerOnPerson(pid);
        this.openAlertPanel(pid, listId);
    },

    /**
     * The highlight's panel (spec 189 §8) by a person's mark: the lists as
     * tabs, the list's note, the person and their note, ‹ › through the
     * list's people; on a phone a sheet from below.
     */
    openAlertPanel(personId: PersonId, listId: string | null, trigger?: HTMLElement | null, opts: { where?: AlertCtx['where']; focus?: string } = {}): void {
        const where = opts.where ?? 'card';
        const marks = marksOf(personId, where);
        if (marks.length === 0) { this.closeAlertPanel(); return; }
        const keep = panel && panel.pid === personId ? panel : null;
        const chosen = marks.find(m => m.listId === (listId ?? keep?.listId)) ?? marks[0];
        const st: PanelState = { pid: personId, listId: chosen.listId, where, editing: !!keep?.editing && keep.listId === chosen.listId, sheet: isSheetView() };
        panel = st;
        const a = strings.lists.alert;
        const html = panelHtml(st, marks);
        let box: HTMLElement | null;
        if (st.sheet) {
            const open = document.querySelector<HTMLElement>('.bottom-sheet .ua-panel.ua-sheet');
            if (open) box = open;
            else {
                const body = this.presentPortraitSheet(esc(a.head), { label: a.head, onClose: () => { if (panel === st) panel = null; } });
                box = document.createElement('div');
                box.className = 'ua-panel ua-sheet';
                body.appendChild(box);
                this.bindAlertPanel(box);
            }
            box.innerHTML = html;
        } else {
            const t = trigger ?? panelTrigger(personId, where);
            if (!t) { panel = null; return; }
            box = openPanelTip(t, 'ua-panel', a.head, html);
            if (box) this.bindAlertPanel(box);
        }
        if (!box) { panel = null; return; }
        if (opts.focus) box.querySelector<HTMLElement>(opts.focus)?.focus({ preventScroll: true });
        if (st.editing) {
            const ta = box.querySelector<HTMLTextAreaElement>('#ua-p-ta');
            if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
        }
    },

    closeAlertPanel(): void {
        const st = panel;
        panel = null;
        if (!st) return;
        if (st.sheet) this.hideBottomSheet();
        else if (statusTipTrigger()) closeStatusTip();
    },

    bindAlertPanel(box: HTMLElement): void {
        box.addEventListener('click', (e) => {
            const el = (e.target as HTMLElement).closest<HTMLElement>('[data-ua]');
            if (!el || !panel) return;
            e.stopPropagation();
            this.runAlertPanel(el.dataset.ua ?? '', el);
        });
        box.addEventListener('keydown', (e) => {
            const st = panel;
            if (!st) return;
            const t = e.target as HTMLElement;
            if (t.id === 'ua-p-ta') {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.runAlertPanel('save', t); }
                return;
            }
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                void this.stepAlertPanel(e.key === 'ArrowLeft' ? -1 : 1);
            }
        });
        box.addEventListener('input', (e) => {
            const ta = e.target as HTMLTextAreaElement;
            if (ta.id !== 'ua-p-ta') return;
            const n = graphemeCount(ta.value);
            const c = box.querySelector<HTMLElement>('#ua-p-ta-n');
            if (c) {
                c.textContent = strings.lists.alert.count(n, ALERT_PERSON_NOTE_MAX);
                c.classList.toggle('is-over', n > ALERT_PERSON_NOTE_MAX);
            }
        });
    },

    runAlertPanel(act: string, el: HTMLElement): void {
        const st = panel;
        if (!st) return;
        const a = strings.lists.alert;
        const list = DataManager.getPersonList(st.listId);
        switch (act) {
            case 'tab':
                this.openAlertPanel(st.pid, el.dataset.list ?? null, null, { where: st.where, focus: `[data-ua="tab"][data-list="${CSS.escape(el.dataset.list ?? '')}"]` });
                return;
            case 'prev': case 'next':
                if (el.getAttribute('aria-disabled') === 'true') return;
                void this.stepAlertPanel(act === 'prev' ? -1 : 1);
                return;
            case 'note':
                st.editing = true;
                this.openAlertPanel(st.pid, st.listId, statusTipTrigger(), { where: st.where });
                return;
            case 'cancel':
                st.editing = false;
                this.openAlertPanel(st.pid, st.listId, statusTipTrigger(), { where: st.where, focus: '[data-ua="note"]' });
                return;
            case 'save': {
                const ta = document.getElementById('ua-p-ta') as HTMLTextAreaElement | null;
                st.editing = false;
                if (list && ta) {
                    const over = graphemeCount(ta.value.trim()) > ALERT_PERSON_NOTE_MAX;
                    if (DataManager.setPersonListNote(list.id, st.pid, ta.value)) this.showToast(a.savedToast(listDisplayName(list)));
                    if (over) this.showToast(a.noteClipped(ALERT_PERSON_NOTE_MAX));
                }
                // The card (or the Table) is drawn again with the note: the panel at its new mark.
                void TreeRenderer.renderAsync().then(() => {
                    if (panel === st) this.openAlertPanel(st.pid, st.listId, null, { where: st.where, focus: '[data-ua="note"]' });
                });
                return;
            }
            case 'tree': {
                this.closeAlertPanel();
                const group = list ? selectionGroup({ kind: 'list', listId: list.id }) : null;
                if (group) this.highlightGroup(group);
                return;
            }
            case 'list':
                this.closeAlertPanel();
                if (list) this.showPersonLists({ listId: list.id });
                return;
            case 'remove':
                this.closeAlertPanel();
                if (list) DataManager.removePersonsFromList(list.id, [st.pid]);
                return;
            case 'person':
                this.closeAlertPanel();
                this.showPersonReadDetail(st.pid, null);
                return;
        }
    },

    /** ‹ ›: the list's previous or next person, the tree moved to them (the focus there when they are not drawn). */
    async stepAlertPanel(dir: -1 | 1): Promise<void> {
        const st = panel;
        const list = st ? DataManager.getPersonList(st.listId) : undefined;
        if (!st || !list) return;
        const people = alertListPeople(DataManager.getLineageIndex(), list);
        const next = people[people.indexOf(st.pid) + dir];
        if (!next) return;
        st.editing = false;
        st.pid = next;
        if (st.where === 'card') {
            if (!TreeRenderer.isVisible(next)) {
                if (!st.sheet) closeStatusTip();
                await TreeRenderer.setFocus(next);
                if (panel !== st) panel = st;
            }
            ZoomPan.centerOnPerson(next);
        }
        this.openAlertPanel(next, st.listId, null, { where: st.where, focus: `[data-ua="${dir < 0 ? 'prev' : 'next'}"]` });
        // At the list's edge the arrow is unavailable: the focus on the other one.
        const box = document.querySelector<HTMLElement>(st.sheet ? '.ua-panel.ua-sheet' : '#status-tip');
        const f = document.activeElement as HTMLElement | null;
        if (box && f?.getAttribute('aria-disabled') === 'true') box.querySelector<HTMLElement>(`[data-ua="${dir < 0 ? 'next' : 'prev'}"]`)?.focus();
    },

    /** Open "Highlight…" for a person (not in a read-only tree). */
    showHighlightPerson(personId: PersonId): void {
        const p = DataManager.getData().persons[personId];
        if (!p || p.isPlaceholder || DataManager.listsReadOnly()) return;
        this.closeHighlightPerson(false);
        const lists = highlightLists();
        const inOne = lists.find(l => l.personIds?.includes(personId));
        const first = inOne ?? lists[0];
        const active = document.activeElement;
        hl = {
            pid: personId, mode: lists.length ? 'pick' : 'new', listId: first?.id ?? null,
            note: noteOf(inOne, personId), noteTouched: false,
            preset: null, other: '', otherErr: null, name: '', nameTouched: false,
            card: true, table: false, gift: false,
            opener: active instanceof HTMLElement ? active : null,
        };
        const a = strings.lists.alert;
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active pln-overlay';
        overlay.id = DIALOG_ID;
        overlay.innerHTML = `<div class="modal modal--md pln-modal ua-modal" role="dialog" aria-modal="true" aria-labelledby="ua-dlg-title" data-dialog-kind="form">`
            + `<div class="modal-header pln-head"><h2 id="ua-dlg-title">${esc(a.dlgTitle)}</h2>`
            + `<button type="button" class="close-btn" data-act="close" aria-label="${esc(strings.buttons.close)}">&times;</button></div>`
            + `<div class="modal-content ua-body"></div><div class="buttons ua-foot"></div></div>`;
        overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) this.closeHighlightPerson(); });
        overlay.addEventListener('click', (e) => this.onHighlightClick(e));
        overlay.addEventListener('input', (e) => this.onHighlightInput(e));
        overlay.addEventListener('keydown', (e) => {
            const t = e.target as HTMLElement;
            if (e.key === 'Enter' && (t.matches('input.ua-name, input.ua-input') || (t.matches('textarea') && (e.ctrlKey || e.metaKey)))) {
                e.preventDefault();
                this.confirmHighlightPerson();
            }
        });
        document.body.appendChild(overlay);
        this.pushDialog(DIALOG_ID);
        this.renderHighlightPerson();
        const focus = overlay.querySelector<HTMLElement>('.ua-pick[aria-selected="true"], .ua-chips .sel-opt, .ua-pick');
        focus?.focus({ preventScroll: true });
    },

    isHighlightPersonOpen(): boolean {
        return !!hl && !!document.getElementById(DIALOG_ID);
    },

    closeHighlightPerson(restoreFocus = true): void {
        const st = hl;
        hl = null;
        document.getElementById(DIALOG_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== DIALOG_ID);
        if (restoreFocus && st?.opener?.isConnected) st.opener.focus({ preventScroll: true });
    },

    /** Escape: the new highlight goes back to the lists (when there are any), else the dialog closes. */
    highlightPersonEscape(): void {
        if (hl?.mode === 'new' && highlightLists().length) {
            hl.mode = 'pick';
            this.renderHighlightPerson();
            document.querySelector<HTMLElement>(`#${DIALOG_ID} .ua-pick[aria-selected="true"]`)?.focus();
            return;
        }
        this.closeHighlightPerson();
    },

    renderHighlightPerson(): void {
        const st = hl;
        const body = document.querySelector<HTMLElement>(`#${DIALOG_ID} .ua-body`);
        const foot = document.querySelector<HTMLElement>(`#${DIALOG_ID} .ua-foot`);
        const p = st ? DataManager.getData().persons[st.pid] : undefined;
        if (!st || !body || !foot || !p) return;
        const a = strings.lists.alert;
        const years = cardYears(p, false, 'signs');
        const who = `<p class="ua-who"><b>${esc(shownName(p))}</b>${years ? ` ${esc(years)}` : ''}</p>`;
        const n = graphemeCount(st.note);
        const noteField = `<div class="ua-field"><label for="ua-dlg-note">${esc(a.personNote)}</label>`
            + `<textarea class="ua-ta" id="ua-dlg-note" rows="2" aria-describedby="ua-dlg-note-n">${esc(st.note)}</textarea>`
            + `<span class="ua-count${n > ALERT_PERSON_NOTE_MAX ? ' is-over' : ''}" id="ua-dlg-note-n">${esc(a.count(n, ALERT_PERSON_NOTE_MAX))}</span></div>`;
        const cancel = `<button type="button" class="secondary" data-act="close">${esc(strings.buttons.cancel)}</button>`;
        if (st.mode === 'pick') {
            const lists = highlightLists();
            const rows = lists.map(l => {
                const on = l.id === st.listId;
                const has = !!l.personIds?.includes(st.pid);
                const meta = has ? a.inList : a.pickMeta(l.personIds?.length ?? 0, !!l.alert?.gift);
                return `<button type="button" class="sel-opt ua-pick" data-sel-form="row" role="option" aria-selected="${on}" data-act="pick" data-list="${esc(l.id)}">`
                    + `${alertSymbolHtml(l.alert!.symbol)}<span class="ua-pick-name" title="${esc(listDisplayName(l))}">${esc(listDisplayName(l))}</span><span class="ua-pick-meta">${esc(meta)}</span></button>`;
            }).join('');
            const newRow = `<button type="button" class="sel-opt ua-pick is-new" data-sel-form="row" data-act="new"><span class="ua-sym" aria-hidden="true"></span><span class="ua-pick-name">${esc(a.newAlert)}</span></button>`;
            body.innerHTML = `${who}<div class="ua-field"><span class="ua-flabel" id="ua-dlg-pick">${esc(a.pickList)}</span>`
                + `<div class="ua-picks" role="listbox" aria-labelledby="ua-dlg-pick">${rows}</div>${newRow}</div>${noteField}`;
            const chosen = lists.find(l => l.id === st.listId);
            const already = !!chosen?.personIds?.includes(st.pid);
            foot.innerHTML = (already ? `<span class="ua-foot-left"><button type="button" class="pl-link is-danger" data-act="remove">${esc(a.remove)}</button></span>` : '')
                + cancel + `<button type="button" class="primary" data-act="ok"${chosen ? '' : ' disabled'}>${esc(already ? a.save : a.highlight)}</button>`;
            return;
        }
        const chips = ALERT_PRESETS.map(pr => `<button type="button" class="sel-opt" data-sel-form="chip" aria-pressed="${st.preset === pr}" data-act="preset" data-preset="${pr}">`
            + `${alertSymbolHtml({ t: 'emoji', v: PRESET_EMOJI[pr] })}<span>${esc(presetName(pr))}</span></button>`).join('')
            + `<button type="button" class="sel-opt" data-sel-form="chip" aria-pressed="${st.preset === 'other'}" data-act="preset" data-preset="other"><span>${esc(a.other)}</span></button>`;
        const sym = newSymbol(st);
        const other = st.preset === 'other'
            ? `<div class="ua-own-row"><input type="text" class="ua-input" id="ua-dlg-other" value="${esc(st.other)}" aria-label="${esc(`${a.emojiField} / ${a.shortTextField}`)}" autocomplete="off" spellcheck="false"${st.otherErr ? ' aria-invalid="true" aria-describedby="ua-dlg-other-err"' : ''}></div>`
                + (st.otherErr ? `<p class="ua-err" id="ua-dlg-other-err">${esc(st.otherErr)}</p>` : '')
                + (sym.flag ? `<button type="button" class="pl-link" data-act="flag" data-flag="${esc(sym.flag)}">${esc(a.useText(sym.flag))}</button>` : '')
            : '';
        const check = (key: 'card' | 'table' | 'gift', label: string): string =>
            `<label class="ua-check"><input type="checkbox" data-act="where" data-where="${key}"${st[key] ? ' checked' : ''}><span>${esc(label)}</span></label>`;
        body.innerHTML = `${who}<div class="ua-field"><span class="ua-flabel" id="ua-dlg-sym">${esc(a.symbol)}</span><div class="ua-chips" role="group" aria-labelledby="ua-dlg-sym">${chips}</div>${other}</div>`
            + `<div class="ua-field"><label for="ua-dlg-name">${esc(a.listName)}</label><input type="text" class="ua-name" id="ua-dlg-name" maxlength="200" value="${esc(st.name)}" autocomplete="off"></div>`
            + `<div class="ua-field" role="group" aria-labelledby="ua-dlg-where"><span class="ua-flabel" id="ua-dlg-where">${esc(a.whereShort)}</span><div class="ua-row">${check('card', a.card)}${check('table', a.table)}${check('gift', a.gift)}</div>`
            + `<span class="ua-hint">${esc(a.newHint)}</span></div>${noteField}`;
        const back = highlightLists().length ? `<span class="ua-foot-left"><button type="button" class="pl-link" data-act="back">${esc(a.back)}</button></span>` : '';
        foot.innerHTML = back + cancel + `<button type="button" class="primary" data-act="ok"${st.name.trim() ? '' : ' disabled'}>${esc(a.createHighlight)}</button>`;
    },

    onHighlightClick(e: MouseEvent): void {
        const st = hl;
        const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
        if (!st || !el) return;
        const a = strings.lists.alert;
        switch (el.dataset.act) {
            case 'close': this.closeHighlightPerson(); return;
            case 'ok': this.confirmHighlightPerson(); return;
            case 'pick': {
                st.listId = el.dataset.list ?? null;
                const list = st.listId ? DataManager.getPersonList(st.listId) : undefined;
                if (!st.noteTouched) st.note = noteOf(list, st.pid);
                this.renderHighlightPerson();
                document.querySelector<HTMLElement>(`#${DIALOG_ID} .ua-pick[data-list="${CSS.escape(st.listId ?? '')}"]`)?.focus();
                return;
            }
            case 'new':
                st.mode = 'new';
                if (!st.noteTouched) st.note = '';
                this.renderHighlightPerson();
                document.querySelector<HTMLElement>(`#${DIALOG_ID} .ua-chips .sel-opt`)?.focus();
                return;
            case 'back':
                st.mode = 'pick';
                this.renderHighlightPerson();
                document.querySelector<HTMLElement>(`#${DIALOG_ID} .ua-pick[aria-selected="true"]`)?.focus();
                return;
            case 'preset': {
                const pr = el.dataset.preset as PersonListAlertPreset | 'other';
                st.preset = st.preset === pr ? null : pr;
                st.otherErr = null;
                if (!st.nameTouched) st.name = st.preset && st.preset !== 'other' ? presetName(st.preset) : '';
                this.renderHighlightPerson();
                const next = st.preset === 'other' ? `#ua-dlg-other` : `.ua-chips [data-preset="${pr}"]`;
                document.querySelector<HTMLElement>(`#${DIALOG_ID} ${next}`)?.focus();
                return;
            }
            case 'flag':
                st.other = el.dataset.flag ?? '';
                st.otherErr = null;
                this.renderHighlightPerson();
                document.getElementById('ua-dlg-other')?.focus();
                return;
            case 'where': {
                const key = el.dataset.where as 'card' | 'table' | 'gift';
                if (el instanceof HTMLInputElement) st[key] = el.checked;
                return;
            }
            case 'remove': {
                // Out of the list (its note goes with it); the list's own toast offers Undo.
                const list = st.listId ? DataManager.getPersonList(st.listId) : undefined;
                this.closeHighlightPerson();
                if (list) DataManager.removePersonsFromList(list.id, [st.pid]);
                return;
            }
        }
    },

    onHighlightInput(e: Event): void {
        const st = hl;
        const el = e.target as HTMLInputElement | HTMLTextAreaElement;
        if (!st) return;
        if (el.id === 'ua-dlg-note') {
            st.note = el.value;
            st.noteTouched = true;
            const n = graphemeCount(el.value);
            const c = document.getElementById('ua-dlg-note-n');
            if (c) {
                c.textContent = strings.lists.alert.count(n, ALERT_PERSON_NOTE_MAX);
                c.classList.toggle('is-over', n > ALERT_PERSON_NOTE_MAX);
            }
        } else if (el.id === 'ua-dlg-name') {
            st.name = el.value;
            st.nameTouched = true;
            const ok = document.querySelector<HTMLButtonElement>(`#${DIALOG_ID} [data-act="ok"]`);
            if (ok) ok.disabled = !st.name.trim();
        } else if (el.id === 'ua-dlg-other') {
            st.other = el.value;
            if (st.otherErr) {
                st.otherErr = null;
                el.removeAttribute('aria-invalid');
                el.removeAttribute('aria-describedby');
                document.getElementById('ua-dlg-other-err')?.remove();
            }
        }
    },

    /** Highlight (into the chosen list), Save (the note of a person in it already), or Create and highlight. */
    confirmHighlightPerson(): void {
        const st = hl;
        if (!st) return;
        const a = strings.lists.alert;
        const over = graphemeCount(st.note.trim()) > ALERT_PERSON_NOTE_MAX;
        if (st.mode === 'pick') {
            const list = st.listId ? DataManager.getPersonList(st.listId) : undefined;
            if (!list) return;
            this.closeHighlightPerson();
            if (list.personIds?.includes(st.pid)) {
                if (DataManager.setPersonListNote(list.id, st.pid, st.note)) this.showToast(a.savedToast(listDisplayName(list)));
            } else {
                DataManager.highlightPerson(st.pid, { listId: list.id }, st.note);
            }
            if (over) this.showToast(a.noteClipped(ALERT_PERSON_NOTE_MAX));
            return;
        }
        const name = st.name.trim();
        if (!name) return;
        const sym = newSymbol(st);
        if (sym.err) {
            st.otherErr = sym.err;
            this.renderHighlightPerson();
            document.getElementById('ua-dlg-other')?.focus();
            return;
        }
        const preset = st.preset && st.preset !== 'other' ? st.preset : undefined;
        this.closeHighlightPerson();
        DataManager.highlightPerson(st.pid, {
            create: { name, alert: { on: true, symbol: sym.symbol, ...(preset ? { preset } : {}), where: { card: st.card, table: st.table }, gift: st.gift } },
        }, st.note);
        if (over) this.showToast(a.noteClipped(ALERT_PERSON_NOTE_MAX));
    },
});
