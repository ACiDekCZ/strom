/**
 * The research's state of a house (spec 030 §2, K7.5): its badge in the Houses window's row, in the open row's
 * detail and, summed up per town, in Places. Only with `/status.features` `house`; a house the research does not
 * list (`GET /houses`) shows nothing. The list is read again when `/status.houses.rev` changes (each bridge status).
 * Asking for a history (part 2): src/ui/house-request-ui.ts, its action beside the badge.
 */

import { treeHouses, treeHousesOf } from '../tree-held.js';
import { redrawViewerList } from './image-viewer.js';
import { strings, getCurrentLanguage, type Language } from '../strings.js';
import { houseKeyMoves, houseTitle, type TreeHouse } from '../houses.js';
import { houseOfQuestion, houseTaskView, type HouseTaskView } from '../house-tasks.js';
import { researchTaskRef, type LiveQueueItem } from '../research-link.js';
import { houseGroupIds, type HouseDoneOf, type HouseFamilyOf } from '../houses-view.js';
import { placeKey } from '../places.js';
import { formatPlaceDate } from '../place-identity.js';
import { formatFlexDate } from '../dates.js';
import { refillRemoteThumbs } from '../image-src.js';
import { setHouseThumbSource } from '../remote-thumbs.js';
import { houseShownWithPicture } from '../house-portrait-auto.js';
import { fetchThumb } from '../materials.js';
import { dataUrlBlob } from '../media-pool.js';
import { compressPhoto } from '../photo.js';
import { fetchHouse, fetchHouses, houseCache, houseFamilyCount, houseLookLamp, houseFeature, houseHistoryDone, houseLocateNotFound, housePicture, housePointState, houseRowIndex, houseStatus, type HouseListRow, type HousePointState, type HouseResearch, type HouseState, type HouseWork } from '../house-bridge.js';
import { houseOutputFilter } from '../house-privacy.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import type { HouseId, HouseUserData, StromData } from '../types.js';
import type { HouseResearchOf } from '../validation.js';
import { fetchHousePortraitImage } from '../house-portrait-bridge.js';
import { onBridgeStatus } from './research-sync-ui.js';
import { housesOf } from '../person-list-rules.js';
import { houseFactsOf, NO_HOUSE_RESEARCH, type HouseFacts } from '../item-list-rules.js';
import { mapHouseLocation } from '../map-houses.js';
import { mapHouseReadRound } from './map-houses-ui.js';
import type { LineageIndex } from '../lineage.js';
import { listIsAuto } from '../person-lists-data.js';
import { resetItemRows } from './item-lists-ui.js';
import { resetHouseAlertMarks } from './house-alert-ui.js';
import { uiModule } from './module.js';
import { overviewChanged } from '../windows/overview-window.js';
import { guardEdit } from './browse-mode-ui.js';
import { onResearchCameUp } from './research-came-up.js';
import { housePersonPoint } from '../house-page.js';

// Spec 172 §2: switched on from a mark, the list as read (same rev) is drawn again with the research's states.
onResearchCameUp(function () {
    this.houseStatesSync();
    this.houseStatesChanged();
});

const esc = (s: string): string => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * The research's sensitive events of a house in the open row (spec 030 §10, K1.4a): each "hidden in outputs"
 * with "Show in outputs", or once shown "Hide in outputs" (none in a tree that cannot be changed), and the
 * sentence of what outputs leave out of the house. '' when the research sent no `sensitive`.
 */
export function houseSensitiveHtml(house: TreeHouse, research: HouseResearch | null, data: StromData, now: Date, opts: { lang: Language; readOnly: boolean }): string {
    const ids = new Set(research?.sensitive ?? []);
    if (!research || !ids.size) return '';
    const s = strings.houses;
    const revealed = new Set(data.houses?.[house.id]?.revealInOutputs ?? []);
    const rows = research.timeline.filter(e => ids.has(e.id)).map(e => {
        const shown = revealed.has(e.id);
        const date = e.date ? formatFlexDate(e.date, opts.lang) || e.date : '';
        const act = opts.readOnly ? ''
            : `<button type="button" class="house-research-act house-reveal" data-event="${esc(e.id)}" data-reveal="${shown ? 'hide' : 'show'}">${esc(shown ? s.hide : s.reveal)}</button>`;
        return `<div class="house-sens" data-event="${esc(e.id)}"><span class="t">${esc([date, e.text].filter(Boolean).join(' · '))}`
            + `${shown ? '' : `<span class="s">${esc(s.hiddenOut)}</span>`}</span>${act}</div>`;
    });
    if (!rows.length) return '';
    const hidden = houseOutputFilter(house, research, data, now).hidden;
    const byHand = hidden.locationBy === 'manual' ? 'manual' : null;
    const summary = hidden.events || byHand
        ? `<p class="house-research-note house-hidden-summary">${esc(s.hiddenSummary(hidden.events, byHand))}</p>` : '';
    return `<div class="house-sensitive">${summary}<div class="house-sens-list">${rows.join('')}</div></div>`;
}

/** The house's events shown in outputs once a person reveals (or hides again) one of them. */
export function withRevealed(current: readonly string[] | undefined, eventId: string, show: boolean): string[] {
    const set = new Set(current ?? []);
    if (show) set.add(eventId); else set.delete(eventId);
    return [...set];
}

/** What the badge needs of a row of `GET /houses`. */
export interface HouseStateOf {
    state: HouseState;
    at?: string;
    work?: HouseWork;
    /** The task is the house's look (spec 145 T1); `'location'`: where it stands (spec 208). */
    look?: true | 'location';
    /** spec 208: the house's history is done, its look's or location's task is alive after it (houseStateShown). */
    historyDone?: true;
    question?: { id: string; text?: string };
    /** The research's task of the house (T…), shown quiet after the badge while it is under way. */
    task?: string;
}

/**
 * A row's state as it is shown (spec 208): a house whose last task was only its look or location is not "done" (its
 * history not researched), or is done without a day (the day is that task's) once its history is; a live task says which
 * of the two it is. An older research says none of it: the row as it is.
 */
export function houseStateShown(row: HouseListRow | null, features: readonly string[] | null | undefined): HouseStateOf | null {
    if (!row?.look) return row;
    const { at: _at, ...rest } = row;
    if (row.state === 'done') {
        if (!houseFeature(features, 'house.researched')) return row;
        return row.researched ? rest : { state: 'none' };
    }
    if (row.state === 'none') return row;
    return {
        ...rest, look: !houseFeature(features, 'house.lookTask') || row.lookState?.task === row.state ? true : 'location',
        ...(houseHistoryDone(row, features) ? { historyDone: true as const } : {}),
    };
}

/**
 * The badge of a house's research state (empty without a row: the research does not know the house).
 * `answer`: the waiting state carries its "Answer" (the question opens as an item of "Awaiting action").
 * `plain`: a line of words (the place menu's item), without the done tag's ✓.
 * `unknown`: a house without a row says "not known to the research yet" (spec 145 T31 §3.4: only once the research's
 * list is read, `houseStatesRead`).
 */
export function houseStateHtml(row: HouseStateOf | null | undefined,
    opts: { lang: Language; answer?: boolean; plain?: boolean; unknown?: boolean }): string {
    const html = houseStateBadge(row, opts);
    // The task's number, quiet after the badge while the task is under way (Milan 16 Dec 2026); not in a line of words.
    const code = html && !opts.plain && row && TASK_STATES.has(row.state) ? researchTaskRef(row.task) : null;
    return code ? `${html}<span class="hs-code task-code" title="${esc(strings.live.waitingTask.taskNo)}">${esc(code)}</span>` : html;
}

/** The detail's other research actions (spec 145 T31 §3.3): the ⋯ item's key → its `data-house-sub`. */
const HOUSE_DETAIL_SUBS: Readonly<Record<string, string>> = { locate: 'locate', 'find-portrait': 'find', story: 'story', chat: 'chat' };

/** The states of a house with its task under way (queued, at work, waiting, held). */
const TASK_STATES: ReadonlySet<HouseState> = new Set<HouseState>(['queued', 'running', 'waiting', 'held']);

/** The state in plain words, without the task's number (the Houses table, spec 198). */
export function houseStateText(row: HouseStateOf, lang: Language): string {
    const st = strings.houses.st;
    if (row.historyDone) return `${st.done('').trim()} · ${houseStateText({ ...row, historyDone: undefined }, lang)}`;
    switch (row.state) {
        case 'queued': return row.work === 'takeover' ? st.takeover : houseLookTaskText(row) ?? st.queued;
        case 'done': return st.done(formatPlaceDate(row.at, lang)).trim();
        case 'running': return houseLookTaskText(row) ?? st.running;
        case 'waiting': return st.waiting;
        case 'held': return st.held;
        default: return st.none;
    }
}

/** The words of a queued task of a house's look or location, and of a running one of its location; null: any other. */
function houseLookTaskText(row: HouseStateOf): string | null {
    const st = strings.houses.st;
    if (!row.look) return null;
    if (row.state === 'running') return row.look === 'location' ? st.runningLocation : null;
    return row.look === 'location' ? st.queuedLocation : st.queuedLook;
}

function houseStateBadge(row: HouseStateOf | null | undefined, opts: { lang: Language; answer?: boolean; plain?: boolean; unknown?: boolean }): string {
    const st = strings.houses.st;
    if (!row) return opts.unknown ? `<span class="hs is-text" data-state="unknown">${esc(st.unknown)}</span>` : '';
    // Researched, its look or location looked up after it: done first, then that task.
    if (row.historyDone) {
        return houseStateBadge({ state: 'done' }, opts) + (opts.plain ? ' · ' : '') + houseStateBadge({ ...row, historyDone: undefined }, opts);
    }
    switch (row.state) {
        case 'none': return `<span class="hs is-text" data-state="none">${esc(st.none)}</span>`;
        case 'queued':
            if (row.work === 'takeover') {
                return `<span class="hs" data-state="takeover">${esc(st.takeover)}</span>`
                    + `<span class="hs-note">${esc(strings.houses.takeoverNote)}</span>`;
            }
            if (row.look) return `<span class="hs" data-state="queued" data-work="${row.look === 'location' ? 'location' : 'look'}">${esc(houseLookTaskText(row) ?? '')}</span>`;
            return `<span class="hs" data-state="queued">${esc(st.queued)}</span>`;
        case 'running':
            return `<span class="hs" data-state="running"><span class="hs-pulse" aria-hidden="true"></span>${esc(houseLookTaskText(row) ?? st.running)}</span>`;
        case 'done':
            // Researched: a tag with ✓ and its day (Milan 27 Nov 2026: seen at once, the day kept).
            return `<span class="hs${opts.plain ? ' is-text' : ' is-done'}" data-state="done">${opts.plain ? '' : '<span class="hs-ok" aria-hidden="true">✓</span>'}${esc(st.done(formatPlaceDate(row.at, opts.lang)).trim())}</span>`;
        case 'waiting': {
            const q = row.question;
            const act = opts.answer && q?.id
                ? `<button type="button" class="hs-act house-answer" data-question="${esc(q.id)}"${q.text ? ` title="${esc(q.text)}"` : ''}>${esc(strings.houses.answer)}</button>`
                : '';
            return `<span class="hs is-wait" data-state="waiting">${esc(st.waiting)}</span>${act}`;
        }
        case 'held': return `<span class="hs is-text" data-state="held">${esc(st.held)}</span>`;
        default: return '';
    }
}

/**
 * The tags of a house's story and look in the Houses window's row (spec 145 T12, `house.storyState`): one quiet tag
 * each, a live task before what is written ("Story being written" over "Story – draft"); waiting or postponed tasks
 * read as queued. '' without the feature (an older research: not known) or with nothing to say. A look task the
 * row's own state already names ("queued: the look of the house") gives no second tag. `located`: the house has a
 * point on the map (the tree's or the research's), a "Location" tag after them, a house not researched or without a
 * research too (drobnosti 18. 12.). `notFound`: the research looked the location up and did not find it, a house
 * without a point: "Location not found" in its place (spec 145 T31 §3.5, `houseLocateNotFound`). `rough`
 * (1224, `housePointState`): only the municipality's point or a guess, a tag of its own, also when the research
 * wrote the guess as not found; 'hand': a button that sets
 * the location by hand on the house's map.
 */
export function houseStoryLookHtml(
    row: Pick<HouseListRow, 'state' | 'look' | 'storyState' | 'lookState'> | null | undefined,
    features: readonly string[] | null | undefined,
    located = false,
    notFound = false,
    rough: false | 'tag' | 'hand' = false,
): string {
    const st = strings.houses.st;
    const tag = (kind: 'story' | 'look' | 'location', value: string, text: string): string =>
        `<span class="hs is-muted" data-${kind}="${value}">${value === 'running' ? '<span class="hs-pulse" aria-hidden="true"></span>' : ''}${esc(text)}</span>`;
    const parts = row && houseFeature(features, 'house.storyState') ? storyLookTags(row, tag) : [];
    if (located) parts.push(tag('location', 'known', st.location));
    else if (rough === 'hand') {
        parts.push(`<button type="button" class="hs is-muted house-locate-hand" data-location="rough" title="${esc(strings.houses.req.locateHand)}">${esc(st.locationRough)}</button>`);
    } else if (rough) parts.push(tag('location', 'rough', st.locationRough));
    else if (notFound) parts.push(tag('location', 'notFound', st.locationNotFound));
    return parts.length ? `<span class="hs-more">${parts.join('')}</span>` : '';
}

function storyLookTags(row: Pick<HouseListRow, 'state' | 'look' | 'storyState' | 'lookState'>,
    tag: (kind: 'story' | 'look', value: string, text: string) => string): string[] {
    const st = strings.houses.st;
    const parts: string[] = [];
    const story = row.storyState;
    if (story?.task) parts.push(tag('story', story.task === 'running' ? 'running' : 'queued', story.task === 'running' ? st.storyRunning : st.storyQueued));
    else if (story?.status) parts.push(tag('story', story.status, story.status === 'final' ? st.story : st.storyDraft));
    const look = row.lookState;
    const lookTask = look?.task && !(row.look && row.state === 'queued' && look.task !== 'running') ? look.task : undefined;
    if (lookTask) parts.push(tag('look', lookTask === 'running' ? 'running' : 'queued', lookTask === 'running' ? st.lookRunning : st.lookQueued));
    else if (look?.status) parts.push(tag('look', look.status, look.status === 'known' ? st.look : st.lookUnknown));
    return parts;
}

/** How many of a town's research houses are in each state ("1 done, 1 being researched"); none: ''. */
export function houseTownStatesText(rows: readonly HouseStateOf[], lang: Language): string {
    const st = strings.houses.st;
    const n = { done: 0, running: 0, queued: 0, waiting: 0, held: 0 };
    for (const r of rows) {
        const state = r.historyDone ? 'done' : r.state;
        if (state in n) n[state as keyof typeof n]++;
    }
    const parts = ([
        ['done', st.done('').trim()], ['running', st.running], ['waiting', st.waiting], ['queued', st.queued], ['held', st.held],
    ] as const).filter(([k]) => n[k] > 0).map(([k, label]) => `${n[k].toLocaleString(lang)} ${label}`);
    return parts.join(', ');
}

/** The research's list as last read, per bridge (`base`). */
interface ReadHouses { base: string; rev: string; rows: HouseListRow[]; byKey: Map<string, HouseListRow> }
let list: ReadHouses | null = null;
let loading: { base: string; done: Promise<void> } | null = null;
let listening = false;

/** What the list read says of the tree's houses, for the rules of lists (spec 202); `key` is a new one only when they say something else. */
let facts: { list: ReadHouses; index: LineageIndex; storyKnown: boolean; round: number; said: string; value: HouseFacts } | null = null;
let factsRound = 0;
/** Pictures of houses the research or the browser cannot show (`base|sha`): their houses stay as before (spec 145 T38). */
const noPicture = new Set<string>();
let noPictureTimer: ReturnType<typeof setTimeout> | undefined;
/** The facts the lists were last drawn with. */
let factsDrawn = '';
/** Something was drawn without them since (the bridge down): once known again the lists are drawn again, though they say the same. */
let factsMissed = false;
/** The bridge whose points of houses a rule asked for ('' none): they are read, and read again as its list changes. */
let pointsWanted = '';
/** The facts the missing points were last asked for with. */
let pointsAskedFor: HouseFacts | null = null;

/** How long the research is asked whether it knows a house without a row (`GET /houses/<key>`). */
const HOUSE_CHECK_TIMEOUT_MS = 5000;

/**
 * What the research said of houses of the tree it has no row of (drobnosti 20 Dec 2026): `GET /houses` lists only the
 * houses with a record, a task or a material, so a house of the tree's facts alone has none. `known` true: its
 * `GET /houses/<key>` answered (state none); false: 404 house.unknown, or a request refused so. `head`: the research's
 * head it was heard at (asked again once the research changed). Per bridge (`base`), by the tree's house id.
 */
let heard: { base: string; keys: Map<string, { known: boolean; head: string }> } | null = null;
const asking = new Map<string, Promise<boolean | null>>();

export const houseStateMethods = uiModule({
    /** The bridge and its features for the houses, or null (no research, bridge down, no `house`). */
    houseResearchBridge(): { researchId: string; base: string; features: readonly string[] } | null {
        // View mode (spec 153 §5, §6): nothing of a house goes to the research (E1–E7).
        if (DataManager.isBrowse()) return null;
        const ctx = this.placesResearchContext();
        if (!ctx.researchId || !ctx.base || !houseFeature(ctx.features, 'house')) return null;
        return { researchId: ctx.researchId, base: ctx.base, features: ctx.features };
    },

    /** Read the list when the research's rev differs from the one read (or none is read yet). */
    houseStatesSync(): void {
        if (!listening) {
            listening = true;
            onBridgeStatus((rid, status) => {
                const b = this.houseResearchBridge();
                if (!b || b.researchId.toLowerCase() !== rid.toLowerCase()) return;
                // Rows taken into the tree waiting for the tree's send go to the research (spec 145 T34 §3).
                void this.flushHouseLinks();
                // The research answers again: the pictures that did not come meanwhile.
                refillRemoteThumbs();
                const rev = houseStatus(status)?.rev;
                if (rev && list?.base === b.base && list.rev === rev) {
                    if (pointsWanted === b.base && this.retryMapHouses()) this.readHousePoints();
                    return;
                }
                void this.loadHouseStates(rev);
            });
        }
        const b = this.houseResearchBridge();
        if (b && list?.base !== b.base) void this.loadHouseStates();
    },

    /** Read the list; one on its way from this bridge is waited for, not asked for again. */
    async loadHouseStates(rev?: string): Promise<void> {
        const b = this.houseResearchBridge();
        if (!b) return;
        if (loading?.base === b.base) return loading.done;
        const mine = { base: b.base, done: this.readHouseStates(b.base, rev) };
        loading = mine;
        try { await mine.done; } finally { if (loading === mine) loading = null; }
    },

    async readHouseStates(base: string, rev?: string): Promise<void> {
        const r = await fetchHouses(base, rev ? { rev } : {});
        if (!r.ok) return;
        const changed = list?.base !== base || list.rev !== r.rev;
        list = { base, rev: r.rev, rows: r.houses, byKey: houseRowIndex(r.houses) };
        // What was said under a key an older research gave moves to the house's key (research 1219).
        if (changed) this.moveOldHouseKeys(r.houses);
        this.housePicturesFrom(base, r.houses);
        if (changed) {
            this.houseStatesChanged();
            this.housesGalleryPortraitChanged();
        }
        // The houses' automatic portraits from the research's stored pictures (spec 145 T14 §3).
        this.queueAutoPortraits();
    },

    /**
     * The houses' entries kept under a key an older research gave (research 1219, `keys` of the rows) moved to the
     * house's key, nothing of it overwritten (houseKeyMoves); quiet, logged under the houses it went to.
     */
    moveOldHouseKeys(rows: readonly HouseListRow[]): void {
        // The houses of the lists too (spec 191), with their records (A…).
        DataManager.refreshItemLists({ houses: rows });
        if (DataManager.housesReadOnly()) return;
        const data = DataManager.getData();
        const changes = houseKeyMoves(data, rows);
        if (!changes) return;
        const houses = treeHousesOf(data);
        const to = Object.keys(changes).filter(id => changes[id]);
        const label = to.map(id => {
            const h = houses.find(x => x.id === id);
            return h ? houseTitle(h) : id;
        }).join(', ');
        DataManager.setHousesUserDataQuiet(changes, strings.auditLog.houseChanged(label));
    },

    /**
     * What the research knows of the houses, for the rules of lists of houses (spec 202, setHouseFactsSource): from the
     * list as last read and the houses' results read so far, nothing is asked of the research for it (houseFactsWanted
     * does). Null when it is not known: its bridge down, the list not read yet, view mode, data that is not the open tree's.
     */
    houseFactsNow(data: StromData): HouseFacts | null {
        if (DataManager.isViewMode() || data !== DataManager.getData()) return null;
        const b = this.houseResearchBridge();
        if (!b && this.houseNoResearch()) return NO_HOUSE_RESEARCH;
        if (!b || !list || list.base !== b.base) {
            factsMissed = true;
            return null;
        }
        const index = DataManager.getLineageIndex();
        const storyKnown = houseFeature(b.features, 'house.storyState');
        if (facts?.list === list && facts.index === index && facts.storyKnown === storyKnown && facts.round === mapHouseReadRound()) return facts.value;
        const story = new Set<HouseId>(), research = new Set<HouseId>(), located = new Set<HouseId>(), named = new Set<HouseId>(), pictured = new Set<HouseId>();
        const points = new Map<HouseId, { lat: number; lon: number }>();
        let locatedKnown = true, pointsKnown = true;
        for (const h of housesOf(index).list) {
            const { byKey } = list;
            const key = houseGroupIds(h).find(id => byKey.has(id));
            const row = key === undefined ? undefined : byKey.get(key);
            if (row?.storyState?.status) story.add(h.id);
            if (houseHistoryDone(row, b.features)) research.add(h.id);
            if (row?.name) named.add(h.id);
            if (houseLookLamp(b.features, row, data.houses?.[h.id])) pictured.add(h.id);
            // A person's point goes first, the research's is not needed there.
            if (!row || mapHouseLocation(h, data.houses, null)) continue;
            const at = this.mapHousePointRead(h);
            if (at) points.set(h.id, at);
            if (at || row.summary.located) located.add(h.id);
            else if (at === undefined) locatedKnown = false;
            if (at === undefined) pointsKnown = false;
        }
        const said = JSON.stringify([b.researchId, storyKnown ? [...story] : null, [...research], locatedKnown ? [...located] : null,
            pointsKnown ? [...points].map(([id, p]) => [id, p.lat, p.lon]) : null, [...named], [...pictured]]);
        const key = facts?.said === said ? facts.value.key : String(++factsRound);
        facts = {
            list, index, storyKnown, round: mapHouseReadRound(), said,
            value: { key, story: storyKnown ? story : null, research, located: locatedKnown ? located : null, points: pointsKnown ? points : null, named, pictured },
        };
        return facts.value;
    },

    /** The open tree has no research that keeps houses: none at all, or one whose bridge answers without the feature `house`. */
    houseNoResearch(): boolean {
        const treeId = DataManager.getCurrentTreeId();
        const researchId = (treeId ? TreeManager.getTreeMetadata(treeId)?.research?.id : undefined)?.toLowerCase();
        if (!researchId) return true;
        const status = this.researchBridgeUp(researchId) ? this.researchStatusOf(researchId) : null;
        return !!status && !houseFeature(status.features, 'house');
    },

    /**
     * A rule of a list needs what was not read yet: the research's list of houses, with `points` also its points of the
     * houses without a person's (their results, two at a time, as the map reads them). The lists follow once it came.
     */
    houseFactsWanted(data: StromData, points: boolean): void {
        if (DataManager.isViewMode() || data !== DataManager.getData()) return;
        const b = this.houseResearchBridge();
        if (!b) return;
        this.houseStatesSync();
        if (!points) return;
        pointsWanted = b.base;
        const now = this.houseFactsNow(data);
        if (!now || now === pointsAskedFor) return;
        pointsAskedFor = now;
        this.readHousePoints();
    },

    /** Ask for the results of the houses the research placed that have no person's point (only those not read or changed since). */
    readHousePoints(): void {
        const data = DataManager.getData();
        for (const h of housesOf(DataManager.getLineageIndex()).list) {
            if (mapHouseLocation(h, data.houses, null) || this.houseResearchRow(h)?.summary.located === false) continue;
            this.mapHouseResearch(h);
        }
    },

    /** The results asked for came (or did not): the lists whose rules asked for the points are worked out again. */
    housePointsRead(): void {
        if (pointsWanted && pointsWanted === this.houseResearchBridge()?.base) this.houseListFactsChanged();
    },

    /**
     * The research's key of each house of the tree where it is none of the tree's own, for the rules of lists of
     * materials (spec 202), from the list as last read; null when that is not known (houseFactsNow).
     */
    houseRowKeysNow(): Map<HouseId, string> | null {
        const b = this.houseResearchBridge();
        if (!b || !list || list.base !== b.base) return null;
        const out = new Map<HouseId, string>();
        for (const h of housesOf(DataManager.getLineageIndex()).list) {
            const key = this.houseResearchRow(h)?.key;
            if (key && !houseGroupIds(h).includes(key)) out.set(h.id, key);
        }
        return out;
    },

    /** The lists whose rules read those facts are worked out and drawn again when the facts are others than last time; nothing is stored. */
    houseListFactsChanged(): void {
        // The materials of a house go by the research's key of it.
        this.mediaListFactsChanged();
        this.ruleBuilderFactsChanged();
        const data = DataManager.getData();
        if (!DataManager.getItemLists('houses').some(listIsAuto)) return;
        const key = houseFactsOf(data)?.key ?? '';
        if (key === factsDrawn && !(key && factsMissed)) return;
        factsDrawn = key;
        factsMissed = false;
        resetItemRows();
        resetHouseAlertMarks();
        this.tableListMarksChanged();
        if (this.isPersonListsOpen()) this.queuePersonListsRender();
        this.alertMarksChanged();
    },

    /** The list changed: the open Houses window and Places' town lines show it. */
    houseStatesChanged(): void {
        // The points a rule asked for follow the rows.
        if (pointsWanted && pointsWanted === this.houseResearchBridge()?.base) {
            this.retryMapHouses();
            this.readHousePoints();
        }
        // First: the windows below draw the lists' highlights.
        this.houseListFactsChanged();
        this.refreshHousesWindow();
        this.refreshHousePage();
        this.refreshPlaceTownHouseStates();
        this.refreshPlaceHousesRows();
        this.refreshMapHouses();
        this.tableHousesChanged();
        this.refreshPlaceMenuHouses();
        // A proposal of the agent says the houses by name.
        this.materialSortProposalRefresh();
        // A file's houses in the viewer's "Where used" (1128): their text from the rows read now.
        if (document.querySelector('#image-viewer-panel .mv-uses [data-use="house"]')) redrawViewerList();
        // The houses of What the research knows (spec 145 T9 §7).
        if (this.isResearchOverviewOpen()) this.renderResearchOverview();
        // An overview in its own window hears it too (its houses come in the next snapshot).
        else overviewChanged();
    },

    /** The research's list of houses is read for the bridge now (a house without a row is one it does not know). */
    houseStatesRead(): boolean {
        const b = this.houseResearchBridge();
        return !!b && list?.base === b.base;
    },

    /** The rev of the list read now ('' none). */
    houseStatesRev(): string {
        return list?.rev ?? '';
    },

    /**
     * The houses' done days for the Houses window's "Researched" and "Recently researched" (houses-view
     * HouseDoneOf), null without the research's houses (no research with `house`, its list not read yet).
     */
    houseDoneOf(): HouseDoneOf | null {
        const b = this.houseResearchBridge();
        if (!b) return null;
        this.houseStatesSync();
        if (list?.base !== b.base) return null;
        return h => {
            const row = this.houseResearchRow(h);
            // Its look or location the last task: done without a day (that one is not its history's).
            return houseHistoryDone(row, b.features) ? (row?.look && houseFeature(b.features, 'house.researched') ? '' : row?.at ?? '') : null;
        };
    },

    /**
     * The houses' open hypotheses of the family (spec 145 T34, `summary.family`) for the Houses window's "maybe family
     * N" and its chip "With maybe family", the house gallery's tiles too; null without a research that says them
     * (`house.family`) or before its list is read.
     */
    houseFamilyOf(): HouseFamilyOf | null {
        const b = this.houseResearchBridge();
        if (!b || !houseFeature(b.features, 'house.family')) return null;
        this.houseStatesSync();
        if (list?.base !== b.base) return null;
        return h => houseFamilyCount(b.features, this.houseResearchRow(h)) ?? 0;
    },

    /** The research's row of `GET /houses` by its key, else by its record (A…), or null (not read yet). */
    houseResearchRowOf(key: string, id?: string): HouseListRow | null {
        const b = this.houseResearchBridge();
        if (!b || list?.base !== b.base) return null;
        return list.byKey.get(key) ?? (id ? list.rows.find(r => r.id === id) ?? null : null);
    },

    /**
     * What the research says of the open tree's houses for the checks of houses (spec 145 T9, validateTreeData):
     * the rows of `GET /houses` as last read; null for a tree without a research (or with a research that does
     * not know houses: only a location by hand counts); 'unknown' when its list is not here (the bridge down, not
     * read yet, a satellite, a tree viewed read-only, data that is not the open tree's): no house is reported
     * for a missing location then, as the research may have placed it.
     */
    houseValidationResearch(data: StromData): HouseResearchOf {
        if (DataManager.isViewMode() || data !== DataManager.getData()) return 'unknown';
        const treeId = DataManager.getCurrentTreeId();
        const researchId = (treeId ? TreeManager.getTreeMetadata(treeId)?.research?.id : undefined)?.toLowerCase();
        if (!researchId) return null;
        const b = this.houseResearchBridge();
        if (!b) {
            return this.houseNoResearch() ? null : 'unknown';
        }
        this.houseStatesSync();
        if (list?.base !== b.base) return 'unknown';
        return h => {
            const row = this.houseResearchRow(h);
            return row ? { ...(row.summary.located !== undefined ? { located: row.summary.located } : {}), ...(row.numbers ? { numbers: row.numbers } : {}) } : null;
        };
    },

    /** What was heard of the bridge's houses without a row (`heard`), null without the bridge. */
    houseHeard(): { base: string; head: string; keys: Map<string, { known: boolean; head: string }> } | null {
        const b = this.houseResearchBridge();
        if (!b) return null;
        if (heard?.base !== b.base) heard = { base: b.base, keys: new Map() };
        return { base: b.base, head: this.researchStatusOf(b.researchId)?.head ?? '', keys: heard.keys };
    },

    /**
     * The research does not know the house (spec 145 T31 §3.4): its list read without a row of it AND the research said
     * so (`GET /houses/<key>` 404, a request refused house.unknown). A missing row alone is a house of the tree's facts
     * alone (drobnosti 20 Dec 2026).
     */
    houseResearchUnknown(h: Pick<TreeHouse, 'id' | 'townKey' | 'numbers'>): boolean {
        if (!this.houseStatesRead() || this.houseResearchRow(h)) return false;
        return this.houseHeard()?.keys.get(h.id)?.known === false;
    },

    /** The research's row of a house with its state as shown (houseStateShown), null without a row. */
    houseShownRow(h: Pick<TreeHouse, 'id' | 'townKey' | 'numbers'>): HouseStateOf | null {
        return houseStateShown(this.houseResearchRow(h), this.houseResearchBridge()?.features);
    },

    /** The house's history is researched and none of its tasks is alive (houseHistoryDone). */
    houseDone(h: Pick<TreeHouse, 'id' | 'townKey' | 'numbers'>): boolean {
        return houseHistoryDone(this.houseResearchRow(h), this.houseResearchBridge()?.features);
    },

    /** The badge's row of a house: the research's row; a house without one not said unknown: not researched. */
    houseStateRow(h: Pick<TreeHouse, 'id' | 'townKey' | 'numbers'>): HouseStateOf | null {
        const row = this.houseShownRow(h);
        if (row) return row;
        return this.houseStatesRead() && !this.houseResearchUnknown(h) ? { state: 'none' } : null;
    },

    /**
     * Whether the research knows a house (true), does not (false) or could not be asked (null): its row, else what it
     * said at its head now, else `GET /houses/<key>` (one at a time per house).
     */
    async houseCheckKnown(h: TreeHouse): Promise<boolean | null> {
        if (this.houseResearchRow(h)) return true;
        const now = this.houseHeard();
        if (!now) return null;
        const had = now.keys.get(h.id);
        if (had && had.head === now.head) return had.known;
        const id = `${now.base}\n${h.id}`;
        let p = asking.get(id);
        if (!p) {
            p = fetchHouse(now.base, h.id, { timeoutMs: HOUSE_CHECK_TIMEOUT_MS })
                .then(r => (r.ok ? true : r.code === 'unknown-house' ? false : null))
                .finally(() => asking.delete(id));
            asking.set(id, p);
        }
        const known = await p;
        if (known !== null) this.houseHeardSet(h, known, now.base, now.head);
        return known;
    },

    /** What the research said of a house kept; the houses drawn again when that changes what is said of it. */
    houseHeardSet(h: TreeHouse, known: boolean, base: string, head: string): void {
        if (heard?.base !== base) return;
        const before = this.houseResearchUnknown(h);
        heard.keys.set(h.id, { known, head });
        if (this.houseResearchUnknown(h) !== before) this.houseStatesChanged();
    },

    /** A request refused house.unknown: the research does not know the house (at its head now). */
    houseSetUnknown(h: TreeHouse): void {
        const now = this.houseHeard();
        if (now) this.houseHeardSet(h, false, now.base, now.head);
    },

    /** A house without a row shown: the research asked whether it knows it (drawn again once that changes what is said). */
    houseRecheckKnown(h: TreeHouse): void {
        if (!this.houseStatesRead() || this.houseResearchRow(h)) return;
        void this.houseCheckKnown(h);
    },

    /** The research's row of a house by its record (A…), or null (none, or the list is not read). */
    houseResearchRowById(ref: string): HouseListRow | null {
        const b = this.houseResearchBridge();
        return b && list?.base === b.base ? list.rows.find(x => x.id === ref) ?? null : null;
    },

    /** The list houseResearchRow answers from (a new one with each read), or null. */
    houseRowsOf(): object | null {
        const b = this.houseResearchBridge();
        return b && list?.base === b.base ? list : null;
    },

    /** The research's row of a house of the tree (any of its joined numbers), or null. */
    houseResearchRow(h: Pick<TreeHouse, 'id' | 'townKey' | 'numbers'>): HouseListRow | null {
        const b = this.houseResearchBridge();
        if (!b || list?.base !== b.base) return null;
        for (const id of houseGroupIds(h)) {
            const row = list.byKey.get(id);
            if (row) return row;
        }
        return null;
    },

    /**
     * The pictures the research of `base` keeps of its houses are asked for as a house without a portrait comes on
     * screen (spec 145 T38), through the queue of small pictures: the preview cut to its middle square as the
     * automatic portrait is. One the bridge or the browser cannot give leaves the house as before.
     */
    housePicturesFrom(base: string, rows: readonly HouseListRow[]): void {
        const shas = new Set(rows.flatMap(r => r.summary.picture ? [r.summary.picture.sha.toLowerCase()] : []));
        // The portraits chosen on another device, and the earlier ones (spec 145 T38, B): cut already, shown as they are.
        const portraits = this.housePortraitShas(base);
        setHouseThumbSource(!shas.size && !portraits.size ? null : {
            has: sha => (shas.has(sha) || portraits.has(sha)) && !noPicture.has(`${base}|${sha}`),
            fetch: async (sha) => {
                if (portraits.has(sha)) {
                    const got = await fetchHousePortraitImage(base, sha);
                    if (got === 'none') noPicture.add(`${base}|${sha}`);
                    return got;
                }
                const got = await fetchThumb(base, sha, 512);
                if (!got.ok && got.error.kind === 'busy') return 'later';
                if (!got.ok && got.error.status === 0) return 'down';
                try {
                    if (got.ok) {
                        const cut = await compressPhoto(new File([got.value], 'house.jpg', { type: got.value.type || 'image/jpeg' }), { house: true });
                        const blob = dataUrlBlob(cut);
                        if (blob) return blob;
                    }
                } catch { /* not an image the browser reads */ }
                noPicture.add(`${base}|${sha}`);
                // The little house again in the picture's place.
                clearTimeout(noPictureTimer);
                noPictureTimer = setTimeout(() => {
                    this.refreshHousesWindow();
                    this.refreshHousePage();
                    this.refreshMapHouses();
                    this.housesGalleryPortraitChanged();
                }, 200);
                return 'none';
            },
        });
        refillRemoteThumbs();
    },

    /** What the research keeps of the houses' portraits is another one: asked for from now on, the houses drawn anew. */
    housePortraitsShownAgain(): void {
        const b = this.houseResearchBridge();
        if (b) this.housePicturesFrom(b.base, list?.base === b.base ? list.rows : []);
        this.refreshHousesWindow();
        this.refreshHousePage();
        this.refreshMapHouses();
        this.housesGalleryPortraitChanged();
    },

    /**
     * The houses as the app's screens show them (spec 145 T38), for one drawing: what the tree says, a house without a
     * portrait with the picture its research keeps (houseShownWithPicture). Only to show: never for a save, a send, an
     * output or a count of what is missing.
     */
    housesShownOf(): (h: Pick<TreeHouse, 'id' | 'townKey' | 'numbers'>) => HouseUserData | undefined {
        const users = DataManager.getData().houses;
        const b = this.houseResearchBridge();
        const read = b && list?.base === b.base && houseFeature(b.features, 'house.picture') ? list : null;
        const chosen = this.housePortraitRemotes();
        return h => {
            const user = users?.[h.id];
            const other = chosen?.(h, user);
            if (other) return other;
            if (!b || !read || user?.portrait || user?.portraitOff) return user;
            const row = houseGroupIds(h).map(id => read.byKey.get(id)).find(r => !!r);
            const picture = housePicture(b.features, row);
            const sha = picture?.sha.toLowerCase();
            if (!row || !sha || noPicture.has(`${b.base}|${sha}`)) return user;
            return houseShownWithPicture(user, picture, houseCache(b.base).get(row.key)?.look?.images.find(i => i.sha?.toLowerCase() === sha));
        };
    },

    /**
     * The queue's tasks of houses in words (spec 030 §14), for one drawing of a list: the tree's houses
     * are read once, at the first task of a house.
     */
    houseTaskViews(): (q: Pick<LiveQueueItem, 'id' | 'text' | 'taskKind' | 'house'>) => HouseTaskView | null {
        let houses: readonly TreeHouse[] | null = null;
        return q => {
            if (q.taskKind !== 'house') return null;
            const b = this.houseResearchBridge();
            if (b) this.houseStatesSync();
            const rows = b && list?.base === b.base ? list.rows : [];
            const towns = b ? houseCache(b.base).townTasks : null;
            return houseTaskView(q, {
                rows,
                treeHouse: key => {
                    houses ??= treeHouses();
                    return houses.find(h => h.id === key) ?? houses.find(h => houseGroupIds(h).includes(key as TreeHouse['id'])) ?? null;
                },
                townOfTask: t => towns?.get(t) ?? null,
            });
        };
    },

    /** After a queued task of a house: "House page ›", after a town's frame "Houses in this town ›" (spec 030 §14). */
    appendHouseTaskLink(text: HTMLElement, v: HouseTaskView | null): void {
        if (!v || (!v.house && !v.town)) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'link-button live-queue-house';
        btn.textContent = v.house ? strings.houses.familyHouses.page : strings.houses.townHouses;
        if (v.house) btn.dataset.house = v.house;
        btn.onclick = (e) => {
            e.stopPropagation();
            this.leaveOverviewSheet();
            if (v.house) this.openHouse(v.house);
            else if (v.town) this.showTownHouses(v.town);
        };
        text.append(' ', btn);
    },

    /** The research's row of the house a waiting item asks about (spec 030 §14), or null. */
    houseOfWaiting(id: string): HouseListRow | null {
        const b = this.houseResearchBridge();
        if (!b) return null;
        this.houseStatesSync();
        return list?.base === b.base ? houseOfQuestion(id, list.rows) : null;
    },

    /** The research's rows of one town (its placeKey). */
    houseResearchTownRows(townKey: string): HouseListRow[] {
        const b = this.houseResearchBridge();
        if (!b || list?.base !== b.base) return [];
        return list.rows.filter(r => r.place.key === townKey || placeKey(r.place.name) === townKey);
    },

    /** The states of a town's houses as shown (houseStateShown). */
    houseTownStates(townKey: string): HouseStateOf[] {
        const features = this.houseResearchBridge()?.features;
        return this.houseResearchTownRows(townKey).map(r => houseStateShown(r, features)!);
    },

    renderHouseStateSlot(house: TreeHouse): string {
        // View mode (spec 153 §6): no slot of the research's question (E6).
        if (DataManager.isBrowse()) return '';
        this.houseStatesSync();
        const row = this.houseResearchRow(house);
        const features = this.houseResearchBridge()?.features;
        const html = houseStateHtml(this.houseStateRow(house), { lang: getCurrentLanguage(), answer: true, unknown: this.houseResearchUnknown(house) });
        // The story's and the look's tags (spec 145 T12) under the state, then "Location" of a house with a point
        // ("Location not found" of one the research did not find, spec 145 T31 §3.5; one known only roughly 1224).
        const point = this.housePointState(house);
        return html + houseStoryLookHtml(row, features, point === 'exact', houseLocateNotFound(row, features),
            point === 'rough' && (this.houseLocateHandOffered(house) ? 'hand' : 'tag'));
    },

    /** Where the house stands (`housePointState`): the tree's point, the research's row, its point read so far. */
    housePointState(house: TreeHouse): HousePointState {
        return housePointState(this.houseResearchRow(house), this.houseResearchBridge()?.features,
            !!housePersonPoint(DataManager.getData(), house), this.houseWalkResearchOf()(house)?.location);
    },

    /** The house stands somewhere exact enough: nothing to look up or to set by hand. */
    houseLocated(house: TreeHouse): boolean {
        return this.housePointState(house) === 'exact';
    },

    houseStateSlotClick(target: HTMLElement, house: TreeHouse): boolean {
        if (target.closest('.house-locate-hand')) {
            this.houseLocateByHand(house, target.closest<HTMLElement>('.modal-overlay')?.id || undefined);
            return true;
        }
        const answer = target.closest<HTMLElement>('.house-answer');
        if (!answer?.dataset.question) return false;
        this.answerHouseQuestion(answer.dataset.question, () => this.closeHousesWindow(false));
        return true;
    },

    /**
     * "Answer" of a house's question (the Houses window, a house's page, the map's popup): the question opens as an
     * item of "Awaiting action" in the research's overview (in its own window too) and `close` takes away what it
     * was clicked in. Dealt with meanwhile: a sentence, and the houses' states read again; the research not
     * answering, or no overview to open: a sentence why, and nothing closes.
     */
    answerHouseQuestion(questionId: string, close: () => void): void {
        // View mode (spec 153): not offered, also not from a key or a link.
        if (!guardEdit('research')) return;
        const H = strings.houses;
        const reach = this.waitingItemReach(questionId);
        if (reach === 'answered') {
            this.showToast(H.answerDone, 6000);
            void this.loadHouseStates();
            return;
        }
        if (reach !== 'ok') {
            this.showToast(reach === 'off' ? H.answerOff : H.answerNone, 6000);
            return;
        }
        close();
        this.showOverviewWaitingItem(questionId);
    },

    /**
     * The research's part of an open row's detail (spec 145 T31 §3.3): its state (with "Answer") and main action, the
     * location not found with "Set the location by hand…" (§3.5), a quiet sentence (what the research does, below the
     * threshold, a house it does not know, the agent's steps), its other research actions, then its materials and
     * links (§7).
     */
    renderHouseResearchDetail(h: TreeHouse): string {
        const b = this.houseResearchBridge();
        if (!b) return '';
        const row = this.houseResearchRow(h);
        // A house without a row: the research asked whether it knows it (a house of the tree's facts alone it does).
        this.houseRecheckKnown(h);
        const unknown = this.houseResearchUnknown(h);
        const action = this.houseActionHtml(h);
        const badge = houseStateHtml(this.houseStateRow(h), { lang: getCurrentLanguage(), answer: true, unknown }) + action;
        const R = strings.houses.req;
        // A guess the research wrote as not found: its state is the rough point, the research's task still waits (1224).
        const notFound = houseLocateNotFound(row, b.features) && !this.houseLocated(h);
        const rough = this.housePointState(h) === 'rough';
        const locate = notFound || rough
            ? `<div class="house-research-state"><span class="hs ${rough ? 'is-muted' : 'is-wait'}" data-state="${rough ? 'locate-rough' : 'locate-none'}">`
                + `${esc(rough ? strings.houses.st.locationRough : strings.houses.st.locateNone)}</span>`
                + (this.houseLocateHandOffered(h) ? `<button type="button" class="hs-act house-locate-hand">${esc(R.locateHand)}</button>` : '')
                + '</div>'
            : '';
        const steps = notFound ? row?.summary.locateSteps : undefined;
        const note = notFound ? (steps ? `${R.locateSteps(steps)} ${R.locateTaskWaits}` : R.locateTaskWaits)
            : unknown ? (this.houseTreeUnsent() ? R.unknownUnsentShort : R.unknownMissing)
            : !h.overThreshold ? R.belowShort
            : action && (this.houseShownRow(h)?.state ?? 'none') === 'none' ? R.whatShort : '';
        const acts = this.houseSubItems(h).filter(it => HOUSE_DETAIL_SUBS[it.key])
            .map(it => `<button type="button" class="house-research-act" data-house-sub="${HOUSE_DETAIL_SUBS[it.key]}">${it.html ?? esc(it.label)}</button>`)
            .join('');
        const more = this.renderHouseMaterialsHtml(h);
        const sensitive = houseSensitiveHtml(h, this.houseResearchOf(h), DataManager.getData(), new Date(),
            { lang: getCurrentLanguage(), readOnly: DataManager.housesReadOnly() });
        const head = (badge ? `<div class="house-research-state">${badge}</div>` : '') + locate
            + (note ? `<p class="house-research-note">${esc(note)}</p>` : '') + (acts ? `<div class="house-research-acts">${acts}</div>` : '');
        return head || more || sensitive ? `<div class="house-research">${head}${sensitive}${more}</div>` : '';
    },

    /** A click in the detail's research part: true when handled. */
    houseResearchDetailClick(target: HTMLElement, house: TreeHouse): boolean {
        return this.houseStateSlotClick(target, house) || this.houseActionClick(target) || this.houseSubActClick(target, house)
            || this.houseRevealClick(target, house) || this.houseMaterialClick(target, house);
    },

    /** The detail's other research actions (spec 145 T31 §3.3): true when handled. */
    houseSubActClick(target: HTMLElement, house: TreeHouse): boolean {
        const btn = target.closest<HTMLElement>('.house-research-act[data-house-sub]');
        const sub = btn?.dataset.houseSub;
        if (!btn || !sub) return false;
        const key = Object.keys(HOUSE_DETAIL_SUBS).find(k => HOUSE_DETAIL_SUBS[k] === sub);
        this.houseSubItems(house, btn).find(it => it.key === key)?.run();
        return true;
    },

    /** "Show in outputs" / "Hide in outputs" of a sensitive event: one step of undo. */
    houseRevealClick(target: HTMLElement, house: TreeHouse): boolean {
        const btn = target.closest<HTMLElement>('.house-reveal');
        if (!btn?.dataset.event) return false;
        const user = DataManager.getData().houses?.[house.id];
        const reveal = withRevealed(user?.revealInOutputs, btn.dataset.event, btn.dataset.reveal === 'show');
        const next: HouseUserData = { ...(user ?? {}), revealInOutputs: reveal };
        if (!reveal.length) delete next.revealInOutputs;
        if (DataManager.setHousesUserData({ [house.id]: Object.keys(next).length ? next : undefined }, houseTitle(house))) {
            this.refreshHousesWindow();
            document.querySelector<HTMLElement>(`#houses-modal .house-detail[data-house="${CSS.escape(house.id)}"] .house-reveal[data-event="${CSS.escape(btn.dataset.event)}"]`)?.focus({ preventScroll: true });
        }
        return true;
    },

    /** Places: a town's line of its research houses ("1 done, 1 being researched"), or ''. */
    placeTownHouseStatesHtml(town: string): string {
        if (!this.houseResearchBridge()) return '';
        this.houseStatesSync();
        const text = houseTownStatesText(this.houseTownStates(placeKey(town)), getCurrentLanguage());
        return `<span class="place-town-house-states" data-town="${esc(placeKey(town))}"${text ? '' : ' hidden'}>${esc(text)}</span>`;
    },

    /** The towns' lines in an open Places, from the list now. */
    refreshPlaceTownHouseStates(): void {
        document.querySelectorAll<HTMLElement>('.place-town-house-states[data-town]').forEach(el => {
            const text = houseTownStatesText(this.houseTownStates(el.dataset.town ?? ''), getCurrentLanguage());
            el.textContent = text;
            el.hidden = !text;
        });
    },
});
