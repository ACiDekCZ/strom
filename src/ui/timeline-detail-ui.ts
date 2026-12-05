/**
 * The person's detail on the Timeline's axis (spec 128 §1–§3, §6): a click on
 * a life line, a name or a dot opens it — the row opens with the life chart in
 * the axis' scale (the renderer draws it, this module gives its chart), the
 * panel `aside.tld` on the right of the axis (a bottom sheet on a phone) tells
 * the life: the head, the chronology with the family seen from the person,
 * the family by circles of kinship (spec 164 §2), the history during the life
 * (after the 121 filter), the places. Its actions: the person page (back to
 * the axis as it stood), Family on the axis, Focus, Show in the tree, On the map.
 *
 * Family on the axis and the Family section's "Show on the axis" set the
 * window's selection "Family of a person" and the axis' scope Selection
 * (spec 164 §3); the bar shows its circle − / + and × (back to the selection
 * and the scope before it, O4). The chip on the view's bar (`span.tl-chips`):
 * "Focused: … ×" (the × hides the focused person on the axis, the focus stays).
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
import { imgSrcAttr } from '../image-src.js';
import { smallPhoto } from './image-slot.js';
import { placeKey } from '../places.js';
import { houseLabel, type TreeHouse } from '../houses.js';
import { branchSignLines, branchSignsHtml } from '../branch-sign.js';
import { branchLineText } from '../branch-marker-attrs.js';
import {
    computeTimelineDetail, computeTimelineFamily, sharedTime, shieldedLiving,
    type SharedTime, type TimelineLiving, type TimelineDetail, type TimelineDetailEntry, type TimelineDetailHistory, type TimelineFamilyMember, type TimelineRow,
} from '../timeline.js';
import { FAMILY_RINGS, ringSet, stepRing, type FamilyAxes, type FamilyRing, type RingGroupKey } from '../lineage.js';
import type { KinshipTerm } from '../kinship.js';
import { kinPointHtml, kinCoupleEventHtml, kinFamilyHtml, twinNames, familyRelTerm, type KinRowCtx } from '../chronology-kin.js';
import { livingPersonIds, protectsLiving } from '../privacy.js';
import { familyRingOf, sanitizeFamilyAxes, type SelectionRef } from '../view-selection-ref.js';
import type { ViewScope } from '../view-scope.js';
import { clearSelection, getSelection, selectionIds, selectionIndex, selectionText, setSelection } from './view-selection-ui.js';
import { ringStepperHtml } from './ring-stepper.js';
import { familyRuleWords } from './family-axes-dialog.js';
import { saveListOptions } from './selection-picker-ui.js';
import { eventLabelFor, sharedMarkLabel, type TimelineOpenRow, type TimelineSharedTime } from '../timeline-chart.js';
import { formatFlexDate, yearOf } from '../dates.js';
import type { Gender, PersonId } from '../types.js';
import { menuItemBody, type PersonMenuAction } from './context-menu.js';
import { ensurePageCss } from './person-page-ui.js';
import { uiModule } from './module.js';

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** The panel's sections, in their order. */
type SectionKey = 'chron' | 'fam' | 'hist' | 'places';
/** Open unless folded on this device. */
const OPEN_BY_DEFAULT: Record<SectionKey, boolean> = { chron: true, fam: true, hist: false, places: false };

/** Width of the panel (px): 360 on a wide screen, 320 up to 1180 px and on a phone held sideways. */
const PANEL_WIDE = 360;
const PANEL_NARROW = 320;
/** The open row's chart at most this high (px); a phone 200. */
const CHART_CAP = 240;
const CHART_CAP_PHONE = 200;

/** The Family section's circle (spec 164 O6): the last one chosen, until the window closes; 1 at first. */
let detailRing: FamilyRing = 1;
/** After + the rows of the circles added light up a moment (spec 164 §2): circles above `above`. */
let newRings: { personId: PersonId; above: number; until: number } | null = null;
/** The light of the added rows lasts this long (ms). */
const NEW_RING_MS = 1600;
/**
 * "Show on the axis" / "Family on the axis" (spec 164 §3, O4): the window's
 * selection and the axis' scope before it, back with the ×.
 */
let familyBack: { personId: PersonId; treeId: string | null; ref: SelectionRef | null; scope: ViewScope } | null = null;
/** A group of the Family section lists this many; "and n more" adds the next ones. */
const FAM_SHOWN = 12;
const FAM_MORE = 50;
/** What a relative is to the person (familyRelTerm), per content revision. */
let relCache: { rev: number; map: Map<string, KinshipTerm | null> } = { rev: -1, map: new Map() };
/** What the panel shows now (nothing drawn again while it stays). */
let drawnKey = '';
/** The open row's chart as measured (a redraw with the same row and width measures nothing). */
let chartCache: { key: string; row: TimelineOpenRow } | null = null;
/** The ⋯ menu of the actions. */
let moreMenu: { el: HTMLElement; close: (refocus: boolean) => void } | null = null;
/** The phone's sheet holding the detail. */
let sheet: HTMLElement | null = null;
/** The sheet at half the height (the head, the main actions, the chronology's start) or the whole (spec 128 §11). */
let sheetHeight: 'half' | 'full' = 'half';
/** A drag on the sheet's handle or head this far (px) changes its height or closes it. */
const SHEET_DRAG_PX = 48;
/** The document's keys (Escape, ↑ / ↓) wired once. */
let keysWired = false;
/** The panel's scroll when the larger detail opened (spec 128 §4): back with it. */
let bigReturn: { panelScroll: number } | null = null;
/** The hover card (spec 128 §5): what it is over, its timer, the card. */
let hover: { key: string; timer: number; el: HTMLElement | null } = { key: '', timer: 0, el: null };
/** The card waits this long on a thing (ms). */
const HOVER_DELAY = 300;
/** The card's distance from the pointer (px). */
const HOVER_GAP = 14;
/** A finger held this long on a name or a line shows the card (ms, as a long-press elsewhere in the app; DEV osa-jmena §4). */
const HOLD_MS = 500;
/** A finger moved this far (px) is a drag, no hold. */
const HOLD_MOVE_PX = 10;

/** The living and the file's word on them, for this tree, its revision and this year. */
let whoCache: { data: object; rev: number; year: number; who: TimelineLiving } | null = null;

/**
 * Who the Timeline takes for living (the one set of the cards and the outputs,
 * spec 166 K2.8) and whether the open file protects them (its privacy, spec
 * 151): a protected file's living person gets no years and no shared time.
 */
function timelineWho(): TimelineLiving {
    const data = DataManager.getData();
    const rev = DataManager.getContentRevision();
    const year = new Date().getFullYear();
    if (whoCache?.data !== data || whoCache.rev !== rev || whoCache.year !== year) {
        whoCache = { data, rev, year, who: { living: livingPersonIds(data, year), protectedFile: protectsLiving(DataManager.getEmbeddedEnvelope()?.privacy) } };
    }
    return whoCache.who;
}

/** A protected file's living person (spec 151): no years, no shared time. */
function shieldedPerson(personId: string): boolean {
    return shieldedLiving(timelineWho(), personId);
}

/** A point's full date as written (the birth, the death, the wedding, an event); '' when only the year is known. */
function pointDate(personId: PersonId, e: TimelineDetailEntry): string {
    const pt = e.point;
    const p = DataManager.getPerson(personId);
    if (!pt || !p) return '';
    let date: string | undefined;
    if (pt.kind === 'birth') date = p.birthDate;
    else if (pt.kind === 'death') date = p.deathDate;
    else if (pt.partnershipId) {
        const u = DataManager.getData().partnerships[pt.partnershipId];
        date = pt.kind === 'marriage' ? u?.startDate : pt.eventId ? u?.events?.find(ev => ev.id === pt.eventId)?.date : undefined;
    } else if (pt.eventId) date = p.events?.find(ev => ev.id === pt.eventId)?.date;
    if (!date || !/\d{1,2}\D+\d{1,2}\D+\d{3,4}|\d{4}-\d{2}/.test(date)) return '';
    const lang = getCurrentLanguage();
    return formatFlexDate(date, lang === 'en' || lang === 'cs' || lang === 'de' || lang === 'pl' ? lang : undefined);
}

/** The larger detail at most this wide (px) for two columns; narrower: the chart on top (`--one`). */
const BIG_TWO_COLUMNS = 1180;

/** A phone held upright: the detail is a sheet, not a panel (held sideways it is the panel, 320 px). */
function sheetMode(): boolean {
    if (typeof matchMedia !== 'function') return false;
    return matchMedia(MQ_MOBILE).matches && !matchMedia(MQ_PHONE_LANDSCAPE).matches;
}

function panelEl(): HTMLElement | null {
    return document.querySelector<HTMLElement>('#tree-container > aside.tld');
}

/** The larger detail (spec 128 §4) over the axis, under the view's bar. */
function bigEl(): HTMLElement | null {
    return document.querySelector<HTMLElement>('#tree-container > section.tld-big');
}

/** The larger detail gone: the axis under it shown again as it stood. */
function removeBig(): void {
    bigEl()?.remove();
    document.body.classList.remove('tl-big-on');
    const body = document.querySelector<HTMLElement>('#timeline-container > .tl-body');
    if (body) body.inert = false;
}

/**
 * "Zoom to the life", then "Larger detail" leave the row of actions for ⋯
 * when they do not fit (the panel at 320 px, a long German label).
 */
function fitDetailActs(root: HTMLElement): void {
    const acts = root.querySelector<HTMLElement>('.tld-acts');
    if (!acts || !acts.clientWidth) return;
    const movable = [acts.querySelector<HTMLElement>('.tld-act-life'), acts.querySelector<HTMLElement>('.tld-act-big')].filter((b): b is HTMLElement => !!b);
    movable.forEach(b => { b.hidden = false; });
    // The row wraps (flex-wrap): a button below the first one means no room.
    const wraps = (): boolean => {
        const top = (acts.firstElementChild as HTMLElement | null)?.offsetTop ?? 0;
        return [...acts.children].some(b => !(b as HTMLElement).hidden && (b as HTMLElement).offsetTop > top + 2);
    };
    for (const b of movable) {
        if (!wraps()) break;
        b.hidden = true;
    }
}

/** The element the detail is drawn in now: the panel or the sheet's. */
function detailRoot(): HTMLElement | null {
    return panelEl() ?? bigEl() ?? (sheet?.isConnected ? sheet.querySelector<HTMLElement>('.tld') : null);
}

/** The portrait (44 px circle): the photo, else the initials. */
function avatarHtml(personId: PersonId): string {
    const p = DataManager.getPerson(personId);
    if (!p) return '';
    const initials = personInitials(p.firstName, p.lastName) || '?';
    const inner = p.photo ? `<img ${imgSrcAttr(smallPhoto(p.photo))} alt="" decoding="async">` : esc(initials);
    return `<span class="tld-av${p.photo ? ' has-photo' : ''}" aria-hidden="true">${inner}</span>`;
}

/** The lineage sign before the name (spec 112), as the row shows it. */
function signHtml(personId: PersonId): string {
    const signs = TreeRenderer.getTimelineBranchSigns();
    if (!signs || signs.marker === 'none') return '';
    const set = signs.lines.get(personId);
    const lines = branchSignLines(set, signs.marker);
    if (!lines.length) return '';
    const text = branchLineText(set, signs.numbered);
    return `<span class="branch-sign-slot tld-sign"${text ? ` title="${esc(text)}" role="img" aria-label="${esc(text)}"` : ' aria-hidden="true"'}>`
        + `${branchSignsHtml(lines, signs.marker, signs.numbered)}</span>`;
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

/** How the detail writes the relation to the person in its chronology (spec 164 §12): its texts, its links, the twin names. */
function kinCtx(d: TimelineDetail): KinRowCtx {
    const data = DataManager.getData();
    const points = d.chronology.flatMap(e => (e.point ? [e.point] : []));
    const family = d.chronology.flatMap(e => (e.family ? [e.family.personId] : []));
    return {
        data, xId: d.personId, lang: getCurrentLanguage(), S: strings, esc,
        twins: twinNames(points, data, family),
        nameHtml: (id, name) => personLink(id, name),
        shielded: id => shieldedPerson(id),
    };
}

/** The text of a person's own point in the chronology (the names as links, another person with the relation, spec 164 §12). */
function pointText(e: TimelineDetailEntry, k: KinRowCtx): string {
    const pt = e.point!;
    const pm = strings.personModal;
    const kin = kinPointHtml(k, pt);
    if (kin !== null) return kin;
    switch (pt.kind) {
        case 'birth': return esc(pm.lifelineBorn);
        case 'death': return esc(pm.lifelineDied);
        case 'coupleEvent':
            return kinCoupleEventHtml(k, pt, esc(coupleEventLabelIn({ type: pt.coupleType ?? 'custom', customLabel: pt.customLabel })));
        case 'participation': return pt.relatedName ? personLink(pt.relatedId, pt.relatedName) : '';
        default: {
            const label = lifeEventLabel({ type: pt.eventType ?? 'custom', customLabel: pt.customLabel });
            return esc(pt.detail ? `${label}: ${pt.detail}` : label);
        }
    }
}

/** A family point seen from the person: "brother Petr born", "sister Ludmila died (17 years)"; the relation word muted (spec 164 §12). */
function familyText(e: TimelineDetailEntry, k: KinRowCtx): string {
    const f = e.family!;
    const D = strings.timeline.detail;
    const fn = f.event === 'birth'
        ? D.famBirth[f.rel as keyof typeof D.famBirth] ?? D.famBirth.sibling
        : D.famDeath[f.rel];
    const text = kinFamilyHtml(esc, fn('\u0000'), personLink(f.personId, f.name));
    // A name two people of the chronology carry: the birth year with the age, muted (as the kin rows).
    const p = DataManager.getPerson(f.personId as PersonId);
    const year = p && k.twins.has(f.name) && !k.shielded?.(f.personId) ? yearOf(p.birthDate) : null;
    if (year !== null) {
        const pm = strings.personModal;
        return `${text} <span class="ev-rel">${esc(pm.kinTwin(year, f.age !== undefined ? D.age(f.age) : undefined))}</span>`;
    }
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
    const k = kinCtx(d);
    return `<ol class="tld-evs">${d.chronology.map(e => {
        const on = !marked && isClicked(e, ev, !exact);
        if (on) marked = true;
        const age = e.age !== undefined ? esc(D.ageShort(e.age)) : '';
        const cls = `tld-ev${e.family ? ' tld-ev--fam' : ''}${on ? ' is-on' : ''}`;
        const text = e.family ? familyText(e, k) : pointText(e, k);
        const meta: string[] = [];
        if (e.point?.place) meta.push(esc(e.point.place));
        if (e.proven !== undefined) {
            meta.push(`<span class="tld-proof${e.proven ? '' : ' tld-proof--no'}">${esc(e.proven ? D.proven : D.unproven)}</span>`);
        }
        // Enter on the row pins its year on the axis (spec 128 §10).
        return `<li class="${cls}" tabindex="0" data-y="${e.year}"><span class="tld-ev-y">${e.point?.yearLabel ? esc(e.point.yearLabel) : e.year}</span>`
            + `<span class="tld-ev-a">${age}</span><span class="tld-ev-main"><span class="tld-ev-t">${text}</span>`
            + (meta.length ? `<span class="tld-ev-meta">${meta.join(' · ')}</span>` : '') + '</span></li>';
    }).join('')}</ol>`;
}

/** The circle or own axes of the Family section for a person: the window's selection when it is their family (spec 164 O5), else the detail's circle. */
function familySelOf(personId: PersonId): { ring?: FamilyRing; axes?: FamilyAxes } {
    const ref = getSelection().ref;
    if (ref?.kind === 'family' && ref.personId === personId) {
        const axes = ref.axes ? sanitizeFamilyAxes(ref.axes) : undefined;
        return axes ? { axes } : { ring: familyRingOf(ref.ring) ?? 1 };
    }
    return { ring: detailRing };
}

/** What a relative is to the person, in the UI language ('' when no word is found). */
function relWord(term: KinshipTerm | null): string {
    if (!term) return '';
    const lang = getCurrentLanguage();
    return lang === 'cs' || lang === 'de' || lang === 'pl' ? term[lang] : term.en;
}

/** The person and a relative's shared time as a note without the person's name (spec 164 §2, K1.5). */
function sharedText(t: SharedTime, g: 'm' | 'f' | 'u', pg: 'm' | 'f' | 'u'): string {
    const S = strings.timeline.shared;
    switch (t.kind) {
        case 'never': return S.never;
        case 'bothLiving': return S.bothLiving;
        case 'together': return t.atLeast ? S.atLeast(t.years) : S.together(t.years, t.approx);
        case 'born': return t.age < 1 ? S.bornBirthYear(g, pg) : S.born(g, pg, t.age, t.approx);
        case 'died': return S.died(g, pg, t.age, t.approx);
        case 'diedBirthYear': return S.diedBirthYear(g, pg);
    }
}

/** The shared time as the note beside a relative's line (spec 164 §4): short, without the person's name. */
function sharedShort(t: SharedTime, pg: 'm' | 'f' | 'u'): string {
    const S = strings.timeline.shared.short;
    switch (t.kind) {
        case 'never': return S.never;
        case 'bothLiving': return S.bothLiving;
        case 'together': return t.atLeast ? S.atLeast(t.years) : S.together(t.years, t.approx);
        case 'born': return t.age < 1 ? S.bornBirthYear(pg) : S.born(pg, t.age, t.approx);
        case 'died': return S.died(pg, t.age, t.approx);
        case 'diedBirthYear': return S.diedBirthYear(pg);
    }
}

/** The axis' notes of the family's relatives (spec 164 §4), per person; anew when the data, the language, the day or the person change. */
let axisShared: { key: string; byId: Map<string, { rel: string; text: string }> } = { key: '', byId: new Map() };

/** The relation of `id` to `xId`, cached until the data changes. */
function relOf(xId: PersonId, id: PersonId, compute: () => KinshipTerm | null): KinshipTerm | null {
    const rev = DataManager.getContentRevision();
    if (relCache.rev !== rev) relCache = { rev, map: new Map() };
    const key = `${xId}|${id}`;
    if (!relCache.map.has(key)) relCache.map.set(key, compute());
    return relCache.map.get(key)!;
}

/** One relative's row: the relation, the name, the years and the shared time (a protected living person: initials only). */
function familyRowHtml(m: TimelineFamilyMember, pg: 'm' | 'f' | 'u', isNew: boolean): string {
    const years = m.shielded ? '' : yearsText(m.startYear, m.endYear, m.estimated, m.living);
    const shared = m.shared ? `<span class="tld-with">${esc(sharedText(m.shared, genderKey(m.gender), pg))}</span>` : '';
    const meta = [years ? esc(years) : '', shared].filter(Boolean).join(' · ');
    return `<li${isNew ? ' class="is-new"' : ''}><span class="tld-who-r">${esc(relWord(m.rel))}</span><span>${personLink(m.personId, personName(m.personId))}`
        + (meta ? ` <span class="tld-who-m">${meta}</span>` : '') + '</span></li>';
}

/** "and n more ›" under a group cut short. */
function familyMoreHtml(key: RingGroupKey, rest: number): string {
    return rest > 0 ? `<button type="button" class="link-button tld-fam-more" data-group="${key}">${esc(strings.timeline.detail.famMore(rest))}</button>` : '';
}

/** The person's family for the section: by circle and group, `shown` rows of a group computed. */
function familyOf(personId: PersonId, shown: (key: RingGroupKey) => number): ReturnType<typeof computeTimelineFamily> {
    const { index } = selectionIndex();
    return computeTimelineFamily(DataManager.getData(), index, personId, familySelOf(personId), {
        shown, relOf: (x, y, compute) => relOf(x, y, compute), who: timelineWho(),
    });
}

/**
 * The Family section (spec 164 §2): the circle − / +, the relatives by circle
 * and group (12 a group, "and n more"), Show on the axis and Save as list….
 * No relative in the whole tree: a sentence, no control.
 */
function familyHtml(d: TimelineDetail): { n: number; html: string } {
    const D = strings.timeline.detail;
    const id = d.personId as PersonId;
    const { index } = selectionIndex();
    if (ringSet(index, id, 'all').size <= 1) return { n: 0, html: `<p class="tld-fam-empty">${esc(D.famNone)}</p>` };
    const sel = familySelOf(id);
    const fam = familyOf(id, () => FAM_SHOWN);
    let nobody = false;
    if (sel.ring && sel.ring !== 1) {
        const below = FAMILY_RINGS[FAMILY_RINGS.indexOf(sel.ring) - 1];
        nobody = ringSet(index, id, sel.ring).size === ringSet(index, id, below).size;
    }
    const pg = genderKey(d.gender);
    const lit = newRings && newRings.personId === id && Date.now() < newRings.until ? newRings.above : Infinity;
    const rings = fam.rings.map(r => `<div class="tld-fam-ring" data-ring="${r.ring}">${r.groups.map(g =>
        `<div class="tld-fam-grp" data-group="${g.key}"><h4 class="tld-fam-g">${esc(D.famGroups[g.key])}</h4>`
        + `<ul class="tld-who">${g.members.map(m => familyRowHtml(m, pg, r.ring > lit)).join('')}</ul>`
        + familyMoreHtml(g.key, g.total - g.members.length) + '</div>').join('')}</div>`).join('');
    const ref: SelectionRef = { kind: 'family', personId: id, ...(sel.axes ? { axes: sel.axes } : sel.ring && sel.ring !== 1 ? { ring: sel.ring } : {}) };
    const save = !DataManager.listsReadOnly() && saveListOptions(ref)
        ? `<button type="button" class="link-button" data-tld-act="fam-save">${esc(D.famSave)}</button>` : '';
    // Own axes: "custom" and the rule in words; "Edit…" (spec 164 §5) where the data can change.
    const words = sel.axes ? familyRuleWords(id, sel.axes) : null;
    const edit = DataManager.isReadOnly() ? '' : `<button type="button" class="link-button tld-fam-edit" data-tld-act="fam-edit">${esc(strings.selection.edit)}</button>`;
    const html = `<div class="tld-fam-top">${ringStepperHtml({ value: sel.axes ? 'custom' : sel.ring ?? 1, nobody, ...(words ? { ruleText: words.text, ruleTitle: words.title } : {}) })}${edit}</div>`
        + `<div class="tld-fam-cols">${rings}</div>`
        + `<div class="tld-fam-acts"><button type="button" class="link-button" data-tld-act="fam-show">${esc(D.famShow)}</button>${save}</div>`;
    return { n: fam.count, html };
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

/**
 * Places and houses (spec 128 §2.5): each place lived with its years; a house
 * of the tree recorded there (an event's address) as the link to its page; On the map.
 */
function placesHtml(d: TimelineDetail, houseOf: (place: string | undefined, address: string | undefined) => TreeHouse | null, map: boolean): { html: string; n: number } {
    const input = lifeChartInput(DataManager.getData(), d.personId as PersonId);
    const res = input?.residence ?? [];
    if (!res.length) return { html: '', n: 0 };
    const houseAt = (place: string): { house: TreeHouse; address: string } | null => {
        const key = placeKey(place);
        for (const e of d.chronology) {
            const pt = e.point;
            const address = pt?.details?.address;
            if (!pt?.place || !address || placeKey(pt.place) !== key) continue;
            const house = houseOf(pt.place, address);
            if (house) return { house, address };
        }
        return null;
    };
    const rows = res.map(r => {
        const h = houseAt(r.place);
        const house = h ? `, <button type="button" class="link-button tld-house" data-house="${esc(h.house.id)}">${esc(houseLabel(h.address))}</button>` : '';
        return `<li><span class="tld-ev-y">${Math.floor(r.from)}–${Math.floor(r.to)}</span><span class="tld-place">${esc(r.place)}${house}</span></li>`;
    }).join('');
    const onMap = map ? `<button type="button" class="link-button tld-sec-act" data-tld-act="map">${esc(strings.timeline.detail.onMap)}</button>` : '';
    return { n: res.length, html: `<ul class="tld-places">${rows}</ul>${onMap}` };
}

function sectionHtml(key: SectionKey, title: string, n: number, body: string, open: boolean): string {
    return `<section class="tld-sec${open ? ' is-open' : ''}" data-sec="${key}" aria-labelledby="tld-h-${key}">`
        + `<h3 class="tld-sec-h"><button type="button" class="tld-sec-btn" id="tld-h-${key}" aria-expanded="${open}">`
        + `<span class="tld-sec-chev" aria-hidden="true">${open ? '▾' : '▸'}</span><span class="tld-sec-t">${esc(title)}</span>`
        + `<span class="tld-sec-n">${n}</span></button></h3><div class="tld-sec-body">${body}</div></section>`;
}

export const timelineDetailMethods = uiModule({
    /**
     * The panel, the phone's sheet and the chips after the Timeline was drawn
     * (or left): what the renderer's open detail says now.
     */
    syncTimelineDetail(): void {
        this.wireTimelineDetailKeys();
        this.wireTimelineHover();
        this.renderTimelineChips();
        const det = TreeRenderer.getTimelineDetail();
        const onTimeline = TreeRenderer.getViewMode() === 'timeline';
        if (!det || !onTimeline || !DataManager.getPerson(det.personId)) {
            moreMenu?.close(false);
            panelEl()?.remove();
            removeBig();
            this.closeTimelineDetailSheet();
            drawnKey = '';
            bigReturn = null;
            if (!onTimeline || !det) document.body.style.setProperty('--tl-detail-w', '0px');
            return;
        }
        const big = !!det.big && !sheetMode();
        const key = JSON.stringify([det.personId, det.ev ?? null, DataManager.getContentRevision(), getCurrentLanguage(),
            TreeRenderer.getFocusPersonId() ?? null, TreeRenderer.isTimelineFocusShown(), JSON.stringify(familySelOf(det.personId)),
            DataManager.listsReadOnly(),
            TreeRenderer.getTimelineModel()?.history?.events.length ?? -1,
            JSON.stringify(SettingsManager.getTimelineHistory(DataManager.getCurrentTreeId())), sheetMode(), !!det.big, sheetMode() ? sheetHeight : '',
            big ? window.innerWidth : 0, TreeRenderer.getTimelineBranchSigns()?.marker ?? null]);
        let root: HTMLElement | null;
        if (sheetMode()) {
            panelEl()?.remove();
            removeBig();
            root = this.ensureTimelineDetailSheet();
        } else if (big) {
            this.closeTimelineDetailSheet();
            if (panelEl()) { moreMenu?.close(false); panelEl()!.remove(); }
            root = this.ensureTimelineBigSection();
        } else {
            this.closeTimelineDetailSheet();
            if (bigEl()) { moreMenu?.close(false); removeBig(); drawnKey = ''; }
            root = panelEl();
            if (!root) {
                root = document.createElement('aside');
                root.className = 'tld';
                root.id = 'tl-detail';
                this.wireTimelineDetailRoot(root);
                document.getElementById('tree-container')?.appendChild(root);
                drawnKey = '';
            }
        }
        if (!root) return;
        if (big) this.placeTimelineBigSection(root);
        if (key === drawnKey) return;
        const before = drawnKey ? (JSON.parse(drawnKey) as unknown[])[0] : null;
        const hadFocus = root.contains(document.activeElement) ? document.activeElement : null;
        const scroll = before === det.personId ? this.timelineDetailPanelScroll() : 0;
        drawnKey = key;
        const name = personName(det.personId);
        root.setAttribute('aria-label', big ? strings.timeline.detail.bigRegion(name) : strings.timeline.detail.region(name));
        if (big) {
            root.innerHTML = this.timelineBigHtml(det.personId, det.ev);
            this.fillTimelineBigChart(root, det.personId);
        } else if (sheetMode()) {
            root.innerHTML = this.timelineSheetHtml(det.personId, det.ev);
        } else {
            root.innerHTML = this.timelineDetailHtml(det.personId, det.ev);
        }
        fitDetailActs(root);
        if (!big) this.setTimelineDetailPanelScroll(scroll);
        const on = root.querySelector<HTMLElement>('.tld-ev.is-on');
        if (on) {
            root.querySelector<HTMLElement>('[data-sec="chron"]')?.classList.add('is-open');
            on.scrollIntoView({ block: 'nearest' });
        }
        // The keyboard stays in the panel (a step with ↑ / ↓ from it, an action's redraw): on the name.
        if (hadFocus) root.querySelector<HTMLElement>('.tld-name')?.focus({ preventScroll: true });
    },

    /** The detail's root wired once: its clicks, Enter on a chronology row (its year pinned, spec 128 §10). */
    wireTimelineDetailRoot(root: HTMLElement): void {
        root.addEventListener('click', (e) => this.onTimelineDetailClick(e));
        root.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey) return;
            const li = (e.target as Element).closest?.<HTMLElement>('li.tld-ev[data-y]');
            if (!li || e.target !== li) return;
            e.preventDefault();
            TreeRenderer.pinTimelineYear(Number(li.dataset.y));
        });
    },

    /** The keyboard on the open detail's name (Enter on a row, the larger detail in or out). */
    focusTimelineDetailName(): void {
        detailRoot()?.querySelector<HTMLElement>('.tld-name')?.focus({ preventScroll: true });
    },

    /** The detail's head: portrait, lineage sign, name, years, the notes. */
    timelineDetailHeadHtml(d: TimelineDetail): string {
        const D = strings.timeline.detail;
        const age = d.age ? `${d.age.approx ? '~' : ''}${D.age(d.age.years)}` : '';
        const years = [yearsText(d.startYear, d.endYear, d.birthEstimated, d.living), age].filter(Boolean).join(' · ');
        const notes = [d.birthEstimated ? D.estimatedBirth : '', d.lastRecord !== undefined ? D.lastRecord(d.lastRecord) : '']
            .filter(Boolean).map(n => `<p class="tld-note">${esc(n)}</p>`).join('');
        const pid = d.personId as PersonId;
        return `${avatarHtml(pid)}<div class="tld-id"><h2 class="tld-name" tabindex="-1">${signHtml(pid)}<span class="tld-name-t">${esc(d.name)}</span></h2>`
            + (years ? `<p class="tld-years">${esc(years)}</p>` : '') + notes + '</div>';
    },

    /** The row of actions (spec 128 §3): the person page, Larger detail (not in it), Zoom to the life, ⋯. */
    timelineDetailActsHtml(big: boolean): string {
        const A = strings.timeline.actions;
        return `<div class="tld-acts"><button type="button" class="primary tld-act-main" data-tld-act="page">${esc(A.page)}</button>`
            + (big ? '' : `<button type="button" class="secondary tld-act tld-act-big" data-tld-act="big">${esc(A.big)}</button>`)
            // Zoom to the life (spec 128 §7): beside the page; into ⋯ where the panel is too narrow for it.
            + `<button type="button" class="secondary tld-act tld-act-life" data-tld-act="life">${esc(A.life)}</button>`
            + `<button type="button" class="secondary tld-act tld-more" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(A.more)}" title="${esc(A.more)}">⋯</button>`
            + '</div>';
    },

    /** The detail's sections (spec 128 §2), open as remembered (all open in the larger detail). */
    timelineDetailSections(d: TimelineDetail, ev: { year: number; type?: string } | undefined, allOpen: boolean): Record<SectionKey, string> {
        const D = strings.timeline.detail;
        const mem = SettingsManager.getTimelineDetailOpen();
        const open = (k: SectionKey): boolean => allOpen || (mem[k] ?? OPEN_BY_DEFAULT[k]);
        const out: Record<SectionKey, string> = { chron: '', fam: '', hist: '', places: '' };
        if (d.chronology.length) out.chron = sectionHtml('chron', D.secChron, d.chronology.length, chronologyHtml(d, ev), open('chron') || !!ev);
        const fam = familyHtml(d);
        out.fam = sectionHtml('fam', D.secFam, fam.n, fam.html, open('fam'));
        // Not the person's own places: one line says what the history goes by (spec 128 N10.4, Milan 4 Dec 2026).
        // The axis's kind filter left out some of what the person card shows (spec 166 C24): one sentence, and the
        // filter's options when the axis has its History label to open them from.
        const filterBtn = document.querySelector('#timeline-container .tl-hist-btn')
            ? `<button type="button" class="link-button tld-sec-act tld-hist-filter-open" data-tld-act="hist-filter">${esc(strings.history.axisFilterOpen)}</button>` : '';
        const filtered = d.historyAxisHidden ? `<p class="tld-note tld-hist-filter">${esc(strings.history.axisFilterHides)}</p>${filterBtn}` : '';
        if (d.history.length) {
            const by = d.historyBy === 'parents' ? `<p class="tld-note tld-hist-by">${esc(strings.history.byParentsNote)}</p>` : '';
            out.hist = sectionHtml('hist', D.secHist, d.history.length, by + filtered + historyHtml(d), open('hist'));
        } else if (d.historyBy === 'noPlace') {
            out.hist = sectionHtml('hist', D.secHist, 0, `<p class="tld-note tld-hist-by">${esc(strings.history.stateNoPlace)}</p>`, open('hist'));
        } else if (filtered) {
            out.hist = sectionHtml('hist', D.secHist, 0, filtered, open('hist'));
        }
        const places = placesHtml(d, this.eventHouseFinder(), !this.showOnMapState().disabled);
        if (places.n) out.places = sectionHtml('places', D.secPlaces, places.n, places.html, open('places'));
        return out;
    },

    /** The panel's markup for a person: the head with the actions, the sections. */
    timelineDetailHtml(personId: PersonId, ev?: { year: number; type?: string }): string {
        const D = strings.timeline.detail;
        const d = computeTimelineDetail(DataManager.getData(), personId, { history: this.timelineDetailHistory(personId), living: timelineWho().living });
        if (!d || !DataManager.getPerson(personId)) return '';
        const head = `<div class="tld-top"><div class="tld-head">${this.timelineDetailHeadHtml(d)}`
            + `<button type="button" class="tl-pop-x tld-x" aria-label="${esc(D.close)}" title="${esc(D.closeTitle)}">×</button></div>`
            + this.timelineDetailActsHtml(false) + '</div>';
        const sec = this.timelineDetailSections(d, ev, false);
        return `${head}<div class="tld-body">${sec.chron}${sec.fam}${sec.hist}${sec.places}</div>`;
    },

    /**
     * The phone's sheet (spec 128 §11): the head; at half height the person
     * page, Larger detail, Zoom to the life and More actions as rows, the
     * whole height all the actions in their order; the sections under them.
     */
    timelineSheetHtml(personId: PersonId, ev?: { year: number; type?: string }): string {
        const D = strings.timeline.detail;
        const A = strings.timeline.actions;
        const d = computeTimelineDetail(DataManager.getData(), personId, { history: this.timelineDetailHistory(personId), living: timelineWho().living });
        if (!d || !DataManager.getPerson(personId)) return '';
        const item = (act: string, label: string, disabled = false, note = ''): string =>
            `<button type="button" class="bottom-sheet-item" data-tld-act="${act}"${disabled ? ' disabled aria-disabled="true"' : ''}>`
            + `<span>${esc(label)}</span>${note ? `<span class="tld-item-note">${esc(note)}</span>` : ''}</button>`;
        let items: string;
        if (sheetHeight === 'half') {
            items = item('page', A.page) + item('big', A.big) + item('life', A.life) + item('full', `${A.more} ⋯`);
        } else {
            const focused = TreeRenderer.getFocusPersonId() === personId && TreeRenderer.isTimelineFocusShown();
            const map = this.showOnMapState();
            items = item('page', A.page) + item('life', A.life) + item('family', A.family)
                + (focused ? item('focus', A.focused, true) : item('focus', A.focus)) + item('tree', A.tree)
                + item('map', A.map, map.disabled, map.disabled ? map.why ?? '' : '');
        }
        const head = `<div class="tld-top"><div class="tld-head">${this.timelineDetailHeadHtml(d)}`
            + `<button type="button" class="tl-pop-x tld-x" aria-label="${esc(D.close)}" title="${esc(D.closeTitle)}">×</button></div>`
            + `<div class="tld-acts-list" role="group" aria-label="${esc(A.more)}">${items}</div></div>`;
        const sec = this.timelineDetailSections(d, ev, false);
        return `${head}<div class="tld-body">${sec.chron}${sec.fam}${sec.hist}${sec.places}</div>`;
    },

    // ── The larger detail (spec 128 §4) ──

    /** The larger detail's section over the axis (created once; the axis under it kept, out of the keyboard's way). */
    ensureTimelineBigSection(): HTMLElement | null {
        let el = bigEl();
        if (!el) {
            const host = document.getElementById('tree-container');
            if (!host) return null;
            el = document.createElement('section');
            el.className = 'tld tld-big';
            el.id = 'tl-detail';
            el.setAttribute('role', 'region');
            this.wireTimelineDetailRoot(el);
            host.appendChild(el);
            drawnKey = '';
        }
        document.body.classList.add('tl-big-on');
        const body = document.querySelector<HTMLElement>('#timeline-container > .tl-body');
        if (body) body.inert = true;
        return el;
    },

    /** Under the view's bar (its height follows a wrap). */
    placeTimelineBigSection(el: HTMLElement): void {
        const host = document.getElementById('tree-container');
        const bar = document.getElementById('timeline-toolbar');
        if (!host || !bar) return;
        const top = Math.max(0, Math.round(bar.getBoundingClientRect().bottom - host.getBoundingClientRect().top));
        el.style.top = `${top}px`;
    },

    /** The larger detail's markup: a head with Back, the person and the actions; the chart and the sections in one or two columns. */
    timelineBigHtml(personId: PersonId, ev?: { year: number; type?: string }): string {
        const D = strings.timeline.detail;
        const A = strings.timeline.actions;
        const d = computeTimelineDetail(DataManager.getData(), personId, { history: this.timelineDetailHistory(personId), living: timelineWho().living });
        if (!d || !DataManager.getPerson(personId)) return '';
        const head = `<div class="tld-big-head"><button type="button" class="secondary tld-back" aria-label="${esc(D.backTitle)}" title="${esc(D.backTitle)}">${esc(A.back)}</button>`
            + `<div class="tld-head">${this.timelineDetailHeadHtml(d)}</div>`
            + this.timelineDetailActsHtml(true)
            + `<button type="button" class="tl-pop-x tld-x" aria-label="${esc(D.backTitle)}" title="${esc(D.backTitle)}">×</button></div>`;
        const sec = this.timelineDetailSections(d, ev, true);
        const chart = '<div class="tld-big-chart"></div>';
        const one = (document.getElementById('tree-container')?.clientWidth ?? window.innerWidth) <= BIG_TWO_COLUMNS;
        const body = one
            // A narrower screen: the chart over the whole width, the text in two columns under it.
            ? `<div class="tld-big-body tld-big-body--one">${chart}<div class="tld-big-cols"><div>${sec.chron}</div><div>${sec.fam}${sec.hist}${sec.places}</div></div></div>`
            : `<div class="tld-big-body"><div>${chart}${sec.places}</div><div>${sec.chron}${sec.fam}${sec.hist}</div></div>`;
        return head + body;
    },

    /** The life chart of the larger detail at the width it has (its own axis, the life; spec 128 §4); a protected living person: a sentence. */
    fillTimelineBigChart(root: HTMLElement, personId: PersonId): void {
        const box = root.querySelector<HTMLElement>('.tld-big-chart');
        if (!box) return;
        const input = lifeChartInput(DataManager.getData(), personId);
        if (!input) {
            if (shieldedPerson(personId)) box.innerHTML = `<p class="tl-chart-note">${esc(strings.timeline.detail.protectedLiving)}</p>`;
            else box.remove();
            return;
        }
        ensurePageCss();
        const width = Math.max(240, box.clientWidth || 600);
        box.innerHTML = lifeChartHtml(input, { lang: getCurrentLanguage(), mode: 'app', width });
    },

    /** "Larger detail" (spec 128 §4): over the axis, the axis kept as it is under it. */
    openTimelineBigDetail(): void {
        if (!TreeRenderer.getTimelineDetail()) return;
        bigReturn = { panelScroll: this.timelineDetailPanelScroll() };
        if (sheetMode()) { this.setTimelineSheetHeight('full'); return; }
        TreeRenderer.setTimelineDetailBig(true);
        this.focusTimelineDetailName();
    },

    /** Back to the axis (Escape, ←, ×): the detail as it was beside the same years and rows. */
    closeTimelineBigDetail(): void {
        if (!TreeRenderer.getTimelineDetail()?.big) return;
        const back = bigReturn;
        bigReturn = null;
        TreeRenderer.setTimelineDetailBig(false);
        if (back) this.setTimelineDetailPanelScroll(back.panelScroll);
        this.focusTimelineDetailName();
    },

    /** A click in the panel: close, a section folded, a name, an action. */
    onTimelineDetailClick(e: MouseEvent): void {
        const t = e.target as Element;
        const det = TreeRenderer.getTimelineDetail();
        if (!det) return;
        const inBig = !!t.closest('.tld-big');
        // In the larger detail × and Back return to the axis (spec 128 §4).
        if (t.closest('.tld-back') || (inBig && t.closest('.tld-x'))) { this.closeTimelineBigDetail(); return; }
        if (t.closest('.tld-x')) { TreeRenderer.closeTimelineDetail({ restoreFocus: true }); return; }
        // The chart's links stay on the page.
        if (t.closest('.tld-big-chart a')) { e.preventDefault(); return; }
        const house = t.closest<HTMLElement>('.tld-house[data-house]');
        if (house) { this.openHousePage(house.dataset.house!); return; }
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
            // The larger detail opens all; its folds are not remembered.
            if (!inBig) SettingsManager.setTimelineDetailOpen(key, open);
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
        const step = t.closest<HTMLButtonElement>('[data-ring-step]');
        if (step) { if (!step.disabled) this.stepFamilyRing(det.personId, step.dataset.ringStep === '-1' ? -1 : 1); return; }
        const famMore = t.closest<HTMLElement>('.tld-fam-more[data-group]');
        if (famMore) { this.moreTimelineFamily(famMore, det.personId); return; }
        const act = t.closest<HTMLElement>('[data-tld-act]')?.dataset.tldAct;
        if (act === 'fam-show') { const sel = familySelOf(det.personId); this.showFamilyOnAxis(det.personId, sel.axes ?? sel.ring ?? 1); return; }
        if (act === 'fam-save') { this.saveTimelineFamily(det.personId); return; }
        if (act === 'fam-edit') { this.editTimelineFamily(det.personId); return; }
        if (act) this.runTimelineDetailAction(act, det.personId);
    },

    /** The actions of ⋯ (spec 128 §3); the person page is the panel's main button. */
    timelineDetailActions(personId: PersonId): PersonMenuAction[] {
        const A = strings.timeline.actions;
        const focused = TreeRenderer.getFocusPersonId() === personId && TreeRenderer.isTimelineFocusShown();
        const map = this.showOnMapState();
        // "Zoom to the life" waits here when the panel had no room for it beside the page (spec 128 §7).
        const lifeHidden = !!document.querySelector('.tld .tld-act-life[hidden]');
        const bigHidden = !!document.querySelector('.tld .tld-act-big[hidden]');
        return [
            ...(bigHidden ? [{ action: 'big', label: A.big }] : []),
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
            case 'big': this.openTimelineBigDetail(); return;
            case 'full': this.setTimelineSheetHeight('full'); return;
            case 'family': this.showFamilyOnAxis(personId, 1); return;
            case 'life':
                // In the larger detail the axis is covered: back to it first (as ← / ×), the panel
                // beside it open, then its years zoomed to the life and the row brought into view.
                if (TreeRenderer.getTimelineDetail()?.big) {
                    this.closeTimelineBigDetail();
                    TreeRenderer.zoomTimelineToLife(personId);
                    TreeRenderer.revealTimelineRow(personId);
                    return;
                }
                TreeRenderer.zoomTimelineToLife(personId);
                return;
            case 'focus': void TreeRenderer.setFocus(personId); return;
            case 'tree':
                // As the Table's "In the tree": the family diagram with the person in the middle.
                TreeRenderer.presetViewMode('family');
                void TreeRenderer.setFocus(personId).then(() => {
                    ZoomPan.centerOnPerson(personId);
                    ZoomPan.highlightPerson(personId);
                });
                return;
            case 'hist-filter': {
                // The history row's options (spec 166 C24): over the axis, so the larger detail and the phone's
                // sheet give way first (the panel beside the axis stays).
                if (TreeRenderer.getTimelineDetail()?.big) this.closeTimelineBigDetail();
                else if (sheetMode()) TreeRenderer.closeTimelineDetail();
                requestAnimationFrame(() => {
                    const btn = document.querySelector<HTMLElement>('#timeline-container .tl-hist-btn');
                    if (btn) this.showTimelineHistoryOptions(btn);
                });
                return;
            }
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

    /** "N children ›" under the open row's chart: the larger detail (spec 128 §4), all of them there. */
    timelineKidsMore(): void {
        if (TreeRenderer.getTimelineDetail()) this.openTimelineBigDetail();
    },

    // ── The family of a person (spec 164 §2, §3) ──

    /**
     * − / + of a person's circle (the detail's or the bar's): the detail's
     * circle (O6) and, when the window's selection is their family, the
     * selection too (O5: the axis and the detail change at once).
     */
    stepFamilyRing(personId: PersonId, dir: 1 | -1, origin: 'person' | 'picker' = 'person'): void {
        const sel = familySelOf(personId);
        const { index } = selectionIndex();
        const next = stepRing(index, personId, sel.axes ?? sel.ring ?? 1, dir);
        if (!next) return;
        detailRing = next;
        newRings = dir > 0 && sel.ring ? { personId, above: sel.ring === 'all' ? Infinity : sel.ring, until: Date.now() + NEW_RING_MS } : null;
        if (newRings) {
            const until = newRings.until;
            setTimeout(() => {
                if (newRings?.until !== until) return;
                newRings = null;
                document.querySelectorAll('.tld .tld-who li.is-new').forEach(li => li.classList.remove('is-new'));
            }, NEW_RING_MS);
        }
        const ref = getSelection().ref;
        if (ref?.kind === 'family' && ref.personId === personId) {
            setSelection({ kind: 'family', personId, ...(next !== 1 ? { ring: next } : {}) }, origin);
            this.announceTimelineRing();
        }
        this.syncTimelineDetail();
    },

    /**
     * "Show on the axis" (the Family section, its circle) and "Family on the
     * axis" (⋯, circle 1): the window's selection "Family of a person" and the
     * axis' scope Selection (spec 164 §3); the selection and the scope before
     * it are kept for the bar's × (O4).
     */
    showFamilyOnAxis(personId: PersonId, ring: FamilyRing | FamilyAxes): void {
        const before = getSelection().ref;
        const treeId = DataManager.getCurrentTreeId();
        const same = before?.kind === 'family' && before.personId === personId;
        if (!same || !familyBack || familyBack.personId !== personId || familyBack.treeId !== treeId) {
            familyBack = { personId, treeId, ref: before ? { ...before } : null, scope: this.viewScope('timeline') };
        }
        const ref: SelectionRef = typeof ring === 'object'
            ? { kind: 'family', personId, axes: ring }
            : { kind: 'family', personId, ...(ring !== 1 ? { ring } : {}) };
        setSelection(ref, 'person');
        if (this.viewScope('timeline') !== 'sel') void this.setViewScope('timeline', 'sel');
        const box = document.getElementById('timeline-container');
        if (box) box.scrollTop = 0;
    },

    /**
     * The bar's × of the family selection (spec 164 §3, O4): the selection and
     * the axis' scope from before "Show on the axis"; without them (a selection
     * remembered, chosen elsewhere) the selection is cleared.
     */
    clearFamilySelection(): void {
        const ref = getSelection().ref;
        const back = familyBack;
        familyBack = null;
        if (back && ref?.kind === 'family' && ref.personId === back.personId && back.treeId === DataManager.getCurrentTreeId()) {
            // A selection before it that is gone meanwhile clears (setSelection).
            if (back.ref) setSelection(back.ref, 'picker');
            else clearSelection();
            if (this.viewScope('timeline') !== back.scope && (back.scope !== 'sel' || getSelection().ref)) void this.setViewScope('timeline', back.scope);
            return;
        }
        clearSelection();
    },

    /**
     * The family selection gone (its person deleted, spec 164 §10): the axis'
     * scope from before "Show on the axis" (O4), null when there is none to
     * go back to (the selection before it cannot come back with the toast of
     * the gone one, so a scope Selection goes to the default).
     */
    timelineFamilyGoneScope(): ViewScope | null {
        const back = familyBack;
        if (!back || back.treeId !== DataManager.getCurrentTreeId()) return null;
        const p = DataManager.getData().persons[back.personId];
        if (p && !p.isPlaceholder) return null;
        familyBack = null;
        return back.scope === 'sel' ? null : back.scope;
    },

    /** "Save as list…" of the Family section: the list dialog with the family's rule (spec 164 §7). */
    saveTimelineFamily(personId: PersonId): void {
        if (DataManager.listsReadOnly()) return;
        const sel = familySelOf(personId);
        const ref: SelectionRef = { kind: 'family', personId, ...(sel.axes ? { axes: sel.axes } : sel.ring && sel.ring !== 1 ? { ring: sel.ring } : {}) };
        const opts = saveListOptions(ref);
        if (opts) this.showNewPersonList(opts);
    },

    /** "Edit…" of the Family section: the axes in a dialog; Apply shows the family on the axis (spec 164 §5). */
    editTimelineFamily(personId: PersonId): void {
        if (DataManager.isReadOnly()) return;
        const sel = familySelOf(personId);
        this.showFamilyAxesDialog(personId, sel.axes ? { axes: sel.axes } : { ring: sel.ring ?? 1 }, (id, v) => {
            this.showFamilyOnAxis(id, 'ring' in v ? v.ring : v.axes);
            this.syncTimelineDetail();
        });
    },

    /** "and n more ›": the group's next 50 rows (kept in the drawn list only). */
    moreTimelineFamily(btn: HTMLElement, personId: PersonId): void {
        const key = btn.dataset.group as RingGroupKey;
        const ul = btn.parentElement?.querySelector<HTMLElement>('ul.tld-who');
        if (!ul) return;
        const want = ul.children.length + FAM_MORE;
        const fam = familyOf(personId, k => (k === key ? want : 0));
        const group = fam.rings.flatMap(r => r.groups).find(g => g.key === key);
        if (!group) return;
        const pg = genderKey(DataManager.getPerson(personId)?.gender);
        const had = ul.children.length;
        ul.insertAdjacentHTML('beforeend', group.members.slice(had).map(m => familyRowHtml(m, pg, false)).join(''));
        const rest = group.total - group.members.length;
        if (rest > 0) btn.textContent = strings.timeline.detail.famMore(rest);
        else btn.remove();
        ul.children[had]?.querySelector<HTMLElement>('.tld-pl')?.focus({ preventScroll: true });
    },

    /**
     * A person's family on the axis (spec 164 §4): the window's selection is
     * their family and the axis shows it (the scope Selection) or highlights
     * it (This view, the Whole tree). The person, each relative's relation
     * and shared time in short, the family's people (those without a birth
     * year get a row at the end, O3); null otherwise.
     */
    timelineFamilyShared(): (TimelineSharedTime & { ids: ReadonlySet<PersonId> }) | null {
        const ref = getSelection().ref;
        if (ref?.kind !== 'family') return null;
        if (this.viewScope('timeline') !== 'sel' && !this.timelineHighlightIds()) return null;
        const ids = selectionIds();
        const data = DataManager.getData();
        const xId = ref.personId;
        if (!ids || !data.persons[xId]) return null;
        const now = new Date();
        const key = [xId, DataManager.getContentRevision(), getCurrentLanguage(), now.toDateString()].join('|');
        if (axisShared.key !== key) axisShared = { key, byId: new Map() };
        const pg = genderKey(data.persons[xId].gender);
        const byId = axisShared.byId;
        for (const id of ids) {
            if (id === xId || byId.has(id)) continue;
            const rel = relWord(relOf(xId, id, () => familyRelTerm(data, xId, id)));
            const t = sharedTime(data, xId, id, now, timelineWho());
            byId.set(id, { rel, text: t ? sharedShort(t, pg) : '' });
        }
        return { xId, byId, ids };
    },

    /** The bar shows the family's circle beside the switch: the selection a family, the scope Selection, from 1024 px (spec 164 §3). */
    timelineRingShown(): boolean {
        const ref = getSelection().ref;
        return ref?.kind === 'family' && this.viewScope('timeline') === 'sel' && window.innerWidth >= 1024;
    },

    /** The bar's circle − / + and × of the family selection (spec 164 §3; renderScopeSeg calls it). */
    renderTimelineRing(): void {
        const box = document.querySelector<HTMLElement>('#timeline-toolbar .tl-ring');
        if (!box) return;
        const ref = getSelection().ref;
        if (!this.timelineRingShown() || ref?.kind !== 'family') {
            if (!box.hidden) { box.hidden = true; box.innerHTML = ''; }
            return;
        }
        const axes = ref.axes ? sanitizeFamilyAxes(ref.axes) : undefined;
        const value = axes ? 'custom' : familyRingOf(ref.ring) ?? 1;
        const name = personName(ref.personId);
        const S = strings.scope;
        const html = ringStepperHtml({ value, say: false })
            + `<button type="button" class="tl-chip-x" aria-label="${esc(S.clearFamily(name))}" title="${esc(S.clearFamilyTitle)}">×</button>`;
        box.setAttribute('aria-label', `${strings.selection.prefix.family} ${name}`.trim());
        if (box.innerHTML !== html) {
            const focused = box.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.ringStep ?? null : null;
            box.innerHTML = html;
            if (focused) box.querySelector<HTMLElement>(`[data-ring-step="${focused}"]:not([disabled])`)?.focus({ preventScroll: true });
        }
        box.hidden = false;
    },

    /** The bar's circle and × wired once. */
    wireTimelineRing(box: HTMLElement): void {
        box.addEventListener('click', (e) => {
            const t = e.target as Element;
            if (t.closest('.tl-chip-x')) { this.clearFamilySelection(); return; }
            const step = t.closest<HTMLButtonElement>('[data-ring-step]');
            const ref = getSelection().ref;
            if (!step || step.disabled || ref?.kind !== 'family') return;
            this.stepFamilyRing(ref.personId, step.dataset.ringStep === '-1' ? -1 : 1, 'picker');
        });
    },

    /** The new circle said on the bar's live region: "Family: … · circle 2 · 17 people". */
    announceTimelineRing(): void {
        const live = document.querySelector<HTMLElement>('#timeline-toolbar .tl-live');
        const ref = getSelection().ref;
        if (!live || ref?.kind !== 'family') return;
        live.textContent = `${selectionText(ref)} · ${strings.timeline.ring.people(selectionIds()?.size ?? 0)}`;
    },

    // ── The chip on the view's bar (spec 128 §6) ──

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
                    return;
                }
                if ((e.target as Element).closest('.tl-chip-name') && id && !chip.classList.contains('is-off')) TreeRenderer.openTimelineDetail(id);
            });
        }
        const C = strings.timeline.chips;
        const rows = new Set(TreeRenderer.getTimelineModel()?.rows.map(r => r.personId) ?? []);
        const chip = (kind: 'focus', id: PersonId, label: string, clear: string): string => {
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
    timelineOpenRow(row: TimelineRow, o: {
        plotW: number; axis: { from: number; to: number }; rowH: number; narrow: boolean;
        /** The name column's width and the lineage sign's slot in it (DEV osa-jmena §5): the name wraps in it. */
        labelW?: number; slotW?: number;
    }): TimelineOpenRow {
        const D = strings.timeline.detail;
        const data = DataManager.getData();
        const id = row.personId as PersonId;
        const key = JSON.stringify([id, o.plotW, o.axis, o.rowH, o.narrow, o.labelW ?? 0, o.slotW ?? 0, row.name,
            DataManager.getContentRevision(), getCurrentLanguage()]);
        if (chartCache?.key === key) return chartCache.row;
        const d = computeTimelineDetail(data, id, { living: timelineWho().living });
        const own = d?.chronology.filter(e => e.point).length ?? row.events.length;
        const age = d?.age ? `${d.age.approx ? '~' : ''}${D.age(d.age.years)}` : '';
        const meta = D.meta(age, own);
        const input = lifeChartInput(data, id);
        let chartHtml: string;
        let chartH: number;
        if (!input) {
            // A protected file's living person (spec 151): said so, quietly.
            const shielded = shieldedPerson(id);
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
        let height = Math.max(o.rowH + (chartH ? chartH + 8 : 0), o.rowH + 18);
        // The name wrapped in its column with the meta under it (DEV osa-jmena §5): the row at least as tall.
        if (o.labelW) {
            const host = document.createElement('div');
            host.style.cssText = `position:absolute;left:-10000px;top:0;width:${Math.max(20, o.labelW - 10 - (o.slotW ?? 0))}px;visibility:hidden;`;
            host.innerHTML = `<div class="timeline-bar is-open"><div class="tl-name" style="height:auto;padding-right:0">`
                + `<span class="tl-open-name"><span class="tl-nm">${esc(row.name)}</span><span class="tl-open-meta">${esc(meta)}</span></span></div></div>`;
            document.body.appendChild(host);
            const nameH = host.querySelector<HTMLElement>('.tl-open-name')?.scrollHeight ?? 0;
            host.remove();
            height = Math.max(height, Math.ceil(nameH) + 8);
        }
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

    /**
     * The phone's sheet for the detail (spec 128 §11): no veil over the axis —
     * a tap on the axis above switches the person or closes it; a drag on its
     * handle or head up makes it whole, down half or closed.
     */
    ensureTimelineDetailSheet(): HTMLElement | null {
        if (sheet?.isConnected && this.bottomSheet?.contains(sheet)) return sheet.querySelector<HTMLElement>('.tld');
        this.noteBottomSheetTrigger();
        this.hideBottomSheet();
        sheetHeight = 'half';
        const overlay = document.createElement('div');
        overlay.className = 'bottom-sheet-overlay tld-sheet-overlay';
        overlay.innerHTML = `<div class="bottom-sheet bottom-sheet-person tld-sheet is-half" role="dialog" aria-label="${esc(strings.timeline.detail.region(''))}">`
            + '<div class="bottom-sheet-handle"></div><div class="tld" id="tl-detail"></div></div>';
        document.body.appendChild(overlay);
        this.bottomSheet = overlay;
        requestAnimationFrame(() => overlay.classList.add('active'));
        const el = overlay.querySelector<HTMLElement>('.bottom-sheet')!;
        sheet = el;
        drawnKey = '';
        document.body.classList.add('tl-sheet-on');
        const root = el.querySelector<HTMLElement>('.tld')!;
        this.wireTimelineDetailRoot(root);
        // The drag: on the handle or the head (not on its buttons).
        let start: { y: number; x: number } | null = null;
        el.addEventListener('touchstart', (e) => {
            const t = e.target as Element;
            if (!t.closest('.bottom-sheet-handle, .tld-head') || t.closest('button, a')) { start = null; return; }
            start = { y: e.touches[0].clientY, x: e.touches[0].clientX };
            el.style.transition = 'none';
        }, { passive: true });
        el.addEventListener('touchmove', (e) => {
            if (!start) return;
            const dy = e.touches[0].clientY - start.y;
            if (dy > 0 && dy > Math.abs(e.touches[0].clientX - start.x)) el.style.transform = `translateY(${dy}px)`;
        }, { passive: true });
        el.addEventListener('touchend', (e) => {
            if (!start) return;
            const dy = e.changedTouches[0].clientY - start.y;
            const dx = e.changedTouches[0].clientX - start.x;
            start = null;
            el.style.transition = '';
            el.style.transform = '';
            if (Math.abs(dy) < SHEET_DRAG_PX || Math.abs(dy) < Math.abs(dx)) return;
            if (dy < 0) { this.setTimelineSheetHeight('full'); return; }
            if (sheetHeight === 'full') { this.setTimelineSheetHeight('half'); return; }
            TreeRenderer.closeTimelineDetail();
        });
        // The sheet closed (another sheet, its ×): the detail with it.
        this.bottomSheetOnClose = () => {
            if (sheet !== el) return;
            sheet = null;
            drawnKey = '';
            document.body.classList.remove('tl-sheet-on');
            if (TreeRenderer.getTimelineDetail()) TreeRenderer.closeTimelineDetail();
        };
        return root;
    },

    /** The sheet is open (a tap on the axis beside a line closes it). */
    timelineSheetOpen(): boolean {
        return !!sheet?.isConnected;
    },

    /** The sheet's height over the axis (px; 0: none): the open row is kept above it (spec 128 §11). */
    timelineSheetInset(): number {
        return sheet?.isConnected && sheetMode() ? sheet.getBoundingClientRect().height : 0;
    },

    /** The sheet at half or at the whole height (spec 128 §11). */
    setTimelineSheetHeight(height: 'half' | 'full'): void {
        if (!sheet?.isConnected) return;
        sheetHeight = height;
        sheet.classList.toggle('is-full', height === 'full');
        sheet.classList.toggle('is-half', height === 'half');
        drawnKey = '';
        this.syncTimelineDetail();
        // The open row stays above the sheet.
        const id = TreeRenderer.getTimelineDetail()?.personId;
        if (id && height === 'half') TreeRenderer.revealTimelineRow(id);
    },

    // ── The hover card (spec 128 §5): a mouse resting on a line, a dot, a shared mark ──

    /** The hover card hidden (a scroll, a click, Escape, the pointer gone); whether one was shown. */
    hideTimelineHover(): boolean {
        clearTimeout(hover.timer);
        const shown = !!hover.el;
        hover.el?.remove();
        hover = { key: '', timer: 0, el: null };
        return shown;
    },

    /**
     * The pointer over the axis wired once: a mouse's card after a rest; a
     * finger held on a name or a line shows the same card above the row
     * (DEV osa-jmena §4), its lift hides it and the click after it opens nothing.
     */
    wireTimelineHover(): void {
        if (document.body.dataset.tlHoverWired) return;
        document.body.dataset.tlHoverWired = '1';
        const fine = typeof matchMedia === 'function' ? matchMedia('(pointer: fine)') : null;
        document.addEventListener('pointermove', (e) => {
            if (!fine?.matches || e.pointerType !== 'mouse') return;
            const t = e.target as Element | null;
            if (!t?.closest?.('#timeline-container > .tl-body') || e.buttons || TreeRenderer.getViewMode() !== 'timeline') {
                if (hover.key) this.hideTimelineHover();
                return;
            }
            this.trackTimelineHover(t, e.clientX, e.clientY);
        }, { passive: true });
        document.addEventListener('pointerdown', () => { if (hover.key) this.hideTimelineHover(); }, true);
        document.addEventListener('pointerleave', () => { if (hover.key) this.hideTimelineHover(); });
        this.wireTimelineHold();
    },

    /** A finger held on a row's name or line (DEV osa-jmena §4): the hover card with the whole name, no detail opened. */
    wireTimelineHold(): void {
        let hold: { id: number; x: number; y: number; timer: number; shown: boolean } | null = null;
        let fingers = 0;
        let swallowUntil = 0;
        const cancel = (): void => {
            if (!hold) return;
            clearTimeout(hold.timer);
            if (hold.shown) this.hideTimelineHover();
            hold = null;
        };
        document.addEventListener('pointerdown', (e) => {
            if (e.pointerType !== 'touch') return;
            fingers++;
            // A second finger is a pinch: no hold.
            if (fingers > 1) { cancel(); return; }
            const t = e.target as Element | null;
            if (!t?.closest?.('#timeline-container > .tl-body') || TreeRenderer.getViewMode() !== 'timeline') return;
            const target = t.closest('.tl-name, .tl-bar-hit, .tl-bar-rect');
            const row = target?.closest<SVGGElement>('.timeline-bar[data-person-id]');
            if (!row?.dataset.personId || t.closest('.tl-open-name')) return;
            const id = row.dataset.personId;
            const h = { id: e.pointerId, x: e.clientX, y: e.clientY, timer: 0, shown: false };
            h.timer = window.setTimeout(() => {
                if (hold !== h || TreeRenderer.isTimelineGesture()) return;
                const key = `l|${id}`;
                this.hideTimelineHover();
                hover.key = key;
                this.showTimelineHover(key, h.x, h.y, row, true);
                h.shown = !!hover.el;
            }, HOLD_MS);
            hold = h;
        }, { passive: true });
        document.addEventListener('pointermove', (e) => {
            if (!hold || e.pointerId !== hold.id) return;
            if (Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > HOLD_MOVE_PX && !hold.shown) cancel();
        }, { passive: true });
        const up = (e: PointerEvent): void => {
            if (e.pointerType !== 'touch') return;
            fingers = Math.max(0, fingers - 1);
            if (!hold || e.pointerId !== hold.id) return;
            // The card was shown: the lift hides it and the click it makes opens no detail.
            if (hold.shown) swallowUntil = Date.now() + 800;
            cancel();
        };
        document.addEventListener('pointerup', up, { passive: true });
        document.addEventListener('pointercancel', (e) => { if (e.pointerType === 'touch') { fingers = Math.max(0, fingers - 1); cancel(); } }, { passive: true });
        document.addEventListener('click', (e) => {
            if (!swallowUntil) return;
            const fresh = Date.now() <= swallowUntil;
            swallowUntil = 0;
            if (fresh) { e.preventDefault(); e.stopPropagation(); }
        }, true);
        // The system's menu of a long press (text, image) does not come over the card.
        document.addEventListener('contextmenu', (e) => {
            if (hold?.shown || (e.target as Element | null)?.closest?.('#timeline-container > .tl-body .tl-name')) e.preventDefault();
        });
    },

    /** The thing under the pointer: the same one moves the card (its year follows on a line), another waits anew. */
    trackTimelineHover(t: Element, x: number, y: number): void {
        const dot = t.closest<SVGElement>('.tl-dot[data-ev]');
        // A shared mark lets clicks through to the rows: found by where it lies.
        const share = t.closest<SVGGElement>('.tl-shared[data-share]') ?? (dot ? null : [...document.querySelectorAll<SVGGElement>('#timeline-container .tl-shared[data-share]')]
            .find(g => [...g.querySelectorAll('.tl-shared-mark')].some(m => {
                const b = m.getBoundingClientRect();
                return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
            })) ?? null);
        const row = t.closest<SVGGElement>('.timeline-bar[data-person-id]');
        const line = row && !dot && t.closest('.tl-bar-hit, .tl-bar-rect, .tl-name, .tl-arrow') ? row : null;
        let key = '';
        if (dot && row) key = `d|${row.dataset.personId}|${dot.dataset.ev}|${dot.dataset.evType ?? ''}`;
        else if (share) key = `s|${share.dataset.share}`;
        else if (line) key = `l|${line.dataset.personId}`;
        if (!key) { if (hover.key) this.hideTimelineHover(); return; }
        if (key !== hover.key) {
            this.hideTimelineHover();
            hover.key = key;
            hover.timer = window.setTimeout(() => {
                if (hover.key !== key) return;
                this.showTimelineHover(key, x, y, row);
            }, HOVER_DELAY);
            return;
        }
        // The same thing: a line's card tells the year now under the pointer.
        if (hover.el) {
            if (key.startsWith('l|')) {
                const html = this.timelineHoverHtml(key, x);
                if (html && hover.el.innerHTML !== html) hover.el.innerHTML = html;
            }
            this.placeTimelineHover(hover.el, x, y, row);
        } else {
            // Not shown yet: the card comes where the pointer rests.
            clearTimeout(hover.timer);
            hover.timer = window.setTimeout(() => {
                if (hover.key !== key) return;
                this.showTimelineHover(key, x, y, row);
            }, HOVER_DELAY);
        }
    },

    showTimelineHover(key: string, x: number, y: number, row: SVGGElement | null, above = false): void {
        const html = this.timelineHoverHtml(key, x);
        if (!html) return;
        const el = document.createElement('div');
        el.className = 'tl-hover';
        el.setAttribute('role', 'tooltip');
        el.innerHTML = html;
        document.body.appendChild(el);
        hover.el = el;
        this.placeTimelineHover(el, x, y, row, above);
    },

    /**
     * 14 px right of and below the pointer; left of it at the right edge, above the row at the bottom.
     * `above` (a finger, DEV osa-jmena §4): over the row, the finger under it; below the row when the top has no room.
     */
    placeTimelineHover(el: HTMLElement, x: number, y: number, row: SVGGElement | null, above = false): void {
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        const M = 8;
        if (above) {
            const rb = row?.querySelector('.tl-name')?.getBoundingClientRect() ?? row?.getBoundingClientRect();
            const rt = rb?.top ?? y, rbot = rb?.bottom ?? y;
            let top = Math.min(rt, y - 24) - 6 - h;
            if (top < M) top = Math.max(rbot, y + 24) + 6;
            const left = Math.max(M, Math.min(window.innerWidth - M - w, x - w / 2));
            el.style.left = `${Math.round(left)}px`;
            el.style.top = `${Math.round(Math.min(top, window.innerHeight - M - h))}px`;
            return;
        }
        let left = x + HOVER_GAP;
        if (left + w > window.innerWidth - M) left = Math.max(M, x - HOVER_GAP - w);
        let top = y + HOVER_GAP;
        if (top + h > window.innerHeight - M) {
            const rt = row?.getBoundingClientRect().top ?? y;
            top = Math.max(M, Math.min(rt, y) - 6 - h);
        }
        el.style.left = `${Math.round(left)}px`;
        el.style.top = `${Math.round(top)}px`;
    },

    /** The card's lines: a line (the name, the life, the age in the year under the pointer), a dot, a shared mark. */
    timelineHoverHtml(key: string, x: number): string {
        const D = strings.timeline.detail;
        const T = strings.timeline.time;
        const model = TreeRenderer.getTimelineModel();
        if (!model) return '';
        const parts = key.split('|');
        const line = (cls: string, text: string): string => text ? `<span class="${cls}">${esc(text)}</span>` : '';
        if (parts[0] === 's') {
            const m = model.shared.find(sm => sm.shareId === parts.slice(1).join('|'));
            if (!m) return '';
            const who = m.rows.map(i => model.rows[i]?.name ?? '').filter(Boolean).join(', ');
            return line('tl-hover-t', sharedMarkLabel(m)) + line('tl-hover-m', who) + line('tl-hover-m', D.hoverShared);
        }
        const id = parts[1] as PersonId;
        const r = model.rows.find(rr => rr.personId === id);
        if (!r) return '';
        const ageText = (age: number): string => r.birthApprox ? D.ageAbout(age) : D.age(age);
        if (parts[0] === 'd') {
            const year = Number(parts[2]);
            const type = parts[3] || undefined;
            const ev = r.events.find(e => e.year === year && (!type || e.type === type));
            const d = computeTimelineDetail(DataManager.getData(), id, { living: timelineWho().living });
            const exact = d?.chronology.some(e => isClicked(e, { year, type }, false)) ?? false;
            const entry = d?.chronology.find(e => isClicked(e, { year, type }, !exact));
            const title = ev ? eventLabelFor(ev) : String(year);
            const age = year >= r.startYear ? ageText(year - r.startYear) : '';
            const date = entry ? pointDate(id, entry) : '';
            const meta = [date || String(year), entry?.point?.place ?? '', age].filter(Boolean).join(' · ');
            const proof = entry?.proven !== undefined ? (entry.proven ? D.proven : D.unproven) : '';
            return line('tl-hover-t', title) + line('tl-hover-m', meta) + line('tl-hover-m tl-hover-proof', proof);
        }
        // The time shared with the person whose family is on the axis (spec 164 §4): "father · Marie Lísková: died when she was 31".
        const shared = TreeRenderer.getTimelineShared();
        let withLine = '';
        if (shared && id !== shared.xId && shared.byId.get(id)?.text) {
            const data = DataManager.getData();
            const t = sharedTime(data, shared.xId, id, new Date(), timelineWho());
            const x = data.persons[shared.xId as PersonId];
            if (t && x) withLine = strings.timeline.shared.hover(shared.byId.get(id)!.rel, personName(shared.xId), sharedText(t, genderKey(data.persons[id]?.gender), genderKey(x.gender)));
        }
        // A row without a birth year (spec 164 O3): what is known.
        if (r.noBirth) {
            return line('tl-hover-t', r.name) + line('tl-hover-m', [strings.timeline.noBirth, r.deathYear !== undefined ? `† ${r.deathYear}` : ''].filter(Boolean).join(' · '));
        }
        // A line: the life, then the age in the year under the pointer.
        const shielded = shieldedPerson(id);
        const start = r.birthApprox ? T.about(r.startYear) : String(r.startYear);
        const life = r.isLiving ? `* ${r.startYear} · ${shielded ? D.hoverProtected : D.rowLiving}`
            : r.endKnown ? `${start}–${r.endYear}${r.birthApprox ? ` · ${D.estimatedBirth}` : ''}`
                : `${start}–?${r.birthApprox ? ` · ${D.estimatedBirth}` : ''}`;
        // The year as the line of time names it (spec 128 §8): whole.
        const at0 = TreeRenderer.timelineYearAt(x);
        const y = at0 === null ? null : Math.round(at0);
        const inLife = y !== null && y >= r.startYear && y <= r.endYear;
        const at = inLife ? D.hoverIn(y!, ageText(y! - r.startYear)) : '';
        return line('tl-hover-t', r.name) + line('tl-hover-m', life) + line('tl-hover-m', at) + line('tl-hover-m', withLine);
    },

    closeTimelineDetailSheet(): void {
        if (!sheet) return;
        const el = sheet;
        sheet = null;
        document.body.classList.remove('tl-sheet-on');
        if (this.bottomSheet?.contains(el)) this.hideBottomSheet();
    },

    // ── Keys (spec 128 §1): Escape closes, ↑ / ↓ the previous / next row's detail ──

    wireTimelineDetailKeys(): void {
        if (keysWired) return;
        keysWired = true;
        document.addEventListener('keydown', (e) => {
            if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
            if (e.key !== 'Escape' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
            if (TreeRenderer.getViewMode() !== 'timeline') return;
            // The hover card first, with or without a detail (spec 128 §5).
            if (e.key === 'Escape' && this.hideTimelineHover()) { e.preventDefault(); return; }
            if (!TreeRenderer.getTimelineDetail()) return;
            // A dialog, a menu, a popover or another sheet over the axis has the keys first.
            if (document.querySelector('.modal-overlay.active, .context-menu, .tl-pop, .scope-pick')) return;
            if (this.bottomSheet && !(sheet && this.bottomSheet.contains(sheet))) return;
            const t = e.target as HTMLElement | null;
            if (t?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
            // Escape by layers (spec 128 §10): the hover card, the larger detail, the detail.
            if (e.key === 'Escape') {
                e.preventDefault();
                if (this.hideTimelineHover()) return;
                if (TreeRenderer.getTimelineDetail()?.big) { this.closeTimelineBigDetail(); return; }
                TreeRenderer.closeTimelineDetail({ restoreFocus: true });
                return;
            }
            if (TreeRenderer.getTimelineDetail()?.big) return;
            // The arrows only where the axis or its panel has the keyboard (or nothing has it).
            const inAxis = !t || t === document.body || !!t.closest?.('#timeline-container, aside.tld, .tld-sheet');
            if (!inAxis || t?.closest?.('.tld-body')) return;
            e.preventDefault();
            TreeRenderer.stepTimelineDetail(e.key === 'ArrowDown' ? 1 : -1);
        });
    },
});
