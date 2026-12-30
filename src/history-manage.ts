/**
 * History of places — the manager (#history-modal, spec 020 K4.3/K4.4).
 *
 * Pure model of the dialog: the regions grouped as the research takes them
 * (or derived from the events for an older research), the places with their
 * regions and states, the tree's hidings and the events deleted on this
 * computer, the header's sentence and the search without diacritics. Which
 * action a row offers goes only by `/status.features` and a running bridge.
 * The DOM half is `src/ui/history-manage-ui.ts`.
 */

import {
    computePersonHistory, HISTORY_KINDS, type PersonHistoryEnv,
    effectiveHidden, historyHiddenCount, historyPlaceOfferable, historyWaiting, pickHistoryText,
    type HistoryPayload, type HistoryRegion, type HistoryHideOp, type HistoryEvent, type HistoryText,
    type EffectiveHidden, type HistoryPlace, type HistoryPlaceRegion, type HistoryKind, type HistoryKindsFill,
    type HistoryTask, type HistoryTaskWhat, type HistoryDropped,
} from './history.js';
import {
    HISTORY_FIRST_FEATURE, HISTORY_HIDE_ALL_FEATURE, HISTORY_SKIP_FEATURE, HISTORY_DELETE_FEATURE,
    HISTORY_MAP_FEATURE, HISTORY_PLACE_FEATURE, HISTORY_HIDE_FEATURE, type HistoryPace,
    HISTORY_TASKS_FEATURE, HISTORY_PLAN_FEATURE, HISTORY_DROP_KEEP_FEATURE, HISTORY_DELETE_BULK_FEATURE, HISTORY_HIDE_BULK_FEATURE,
    EXPERIMENTS_HISTORY_MODE_FEATURE, EXPERIMENTS_HISTORY_PLACES_ON_FEATURE, QUEUE_NEXT_FEATURE, researchDeviceAllows, type HistoryMode,
} from './research-link.js';
import { QUEUE_STATE_FEATURE } from './research-directions-write.js';
import { getStringsForLang, joinAnd, type Language } from './strings.js';
import type { StromData } from './types.js';

export type ManageTab = 'regions' | 'places' | 'hidden' | 'deleted';

/** What the manager knows besides the payload. */
export interface ManageEnv {
    lang: Language;
    /** `/status.features` of the bridge's last status ([] when none is known). */
    features: readonly string[];
    /** The research's bridge answers now. */
    bridgeUp: boolean;
    /** Hidings waiting for the bridge. */
    queue?: readonly HistoryHideOp[];
    /** `tree.state` (`research`, `archive`, `waiting`) when known. */
    treeState?: string;
    /** `/status.experiments.history` while the bridge runs. */
    searchOn?: boolean;
    /** The search was switched off from here. */
    offDone?: boolean;
    /** "Switch the search on" may be offered (the `experiment` link). */
    canLinkOn?: boolean;
    /**
     * `/status.experiments.regions` / `.places` while the bridge runs and says
     * `experiments.split` (a switch-off from here applied): each search alone. Absent: one search for both.
     */
    split?: { regions: boolean; places: boolean };
    /** `POST /experiments` switches a search off (`experiments.off`). */
    canOff?: boolean;
    /** `/status.experiments.historyPace`. */
    pace?: HistoryPace;
    /** spec 171 §5: `/status.experiments.historyMode` (with `experiments.historyMode`). */
    mode?: HistoryMode;
    /** spec 171 §5: `/status.experiments.historyPlaces` — the places' history by itself (with `experiments.historyPlaces.on`). */
    placesSelf?: boolean;
    formatDate: (iso: string) => string;
    formatTime: (iso: string) => string;
}

/** Names the tree gives (its spelling of a place, a person's shown name). */
export interface ManageNames {
    /** The tree's spelling of a payload place key (the key itself when the tree has none). */
    place: (key: string) => string;
    /** A person by REFN or tree id ('' unknown). */
    person: (refn?: string, id?: string) => string;
}

/**
 * The manager's actions. spec 171: `tasks` — the rows show the tasks of history (also from the copy, without the
 * bridge); `plan` — a region's or a place's search planned (the agent's paid work: the computer only); `taskOrder` —
 * a task first or back to its usual place; `taskPark` / `taskWake` — set aside, back to the queue; `taskDrop` — a
 * task cancelled (stays dropped); `deleteBulk` / `hideBulk` — several events in one write, everything of a region or
 * a place, all restored; `mode` — the way of searching; `placesSelf` — the places' history by itself turned on (the
 * computer only).
 */
export type ManageAction = 'first' | 'hideAll' | 'skip' | 'delete' | 'map' | 'place' | 'hide'
    | 'tasks' | 'plan' | 'taskOrder' | 'taskPark' | 'taskWake' | 'taskDrop' | 'deleteBulk' | 'hideBulk' | 'mode' | 'placesSelf';

/**
 * An action of the manager is offered (§0 gates): its feature, and a running bridge unless it can wait in the queue;
 * on a device only what spec 171 §7 allows (planning when its gateway takes it; the research's settings are the computer's: not drawn).
 */
export function manageCan(env: Pick<ManageEnv, 'features' | 'bridgeUp'>, action: ManageAction): boolean {
    const f = env.features;
    const tasks = f.includes(HISTORY_TASKS_FEATURE);
    switch (action) {
        case 'tasks': return tasks;
        case 'plan': return env.bridgeUp && f.includes(HISTORY_PLAN_FEATURE) && researchDeviceAllows('history-plan');
        case 'taskOrder': return env.bridgeUp && tasks && f.includes(QUEUE_NEXT_FEATURE);
        case 'taskPark': case 'taskWake': return env.bridgeUp && tasks && f.includes(QUEUE_STATE_FEATURE);
        case 'taskDrop': return env.bridgeUp && tasks && f.includes(QUEUE_STATE_FEATURE) && f.includes(HISTORY_DROP_KEEP_FEATURE);
        case 'deleteBulk': return env.bridgeUp && f.includes(HISTORY_DELETE_BULK_FEATURE);
        case 'hideBulk': return env.bridgeUp && f.includes(HISTORY_HIDE_BULK_FEATURE);
        case 'mode': return env.bridgeUp && f.includes(EXPERIMENTS_HISTORY_MODE_FEATURE) && researchDeviceAllows('history-mode');
        case 'placesSelf': return env.bridgeUp && f.includes(EXPERIMENTS_HISTORY_PLACES_ON_FEATURE) && researchDeviceAllows('history-places-self');
        // Hidings go to the queue without the bridge (the features of the last status).
        case 'hide': return f.includes(HISTORY_HIDE_FEATURE);
        case 'hideAll': return f.includes(HISTORY_HIDE_ALL_FEATURE);
        case 'first': return env.bridgeUp && f.includes(HISTORY_FIRST_FEATURE);
        case 'skip': return env.bridgeUp && f.includes(HISTORY_SKIP_FEATURE);
        case 'delete': return env.bridgeUp && f.includes(HISTORY_DELETE_FEATURE);
        case 'map': return env.bridgeUp && f.includes(HISTORY_MAP_FEATURE);
        case 'place': return env.bridgeUp && f.includes(HISTORY_PLACE_FEATURE);
    }
}

/**
 * The bridge can do it, but only on the computer with the research (spec 171 §7): a device says `planOnComputer` /
 * `searchSetDevice` instead of the action.
 */
export function manageOnComputerOnly(env: Pick<ManageEnv, 'features' | 'bridgeUp'>, action: 'plan' | 'mode' | 'placesSelf'): boolean {
    const feature = action === 'plan' ? HISTORY_PLAN_FEATURE : action === 'mode' ? EXPERIMENTS_HISTORY_MODE_FEATURE : EXPERIMENTS_HISTORY_PLACES_ON_FEATURE;
    return env.bridgeUp && env.features.includes(feature) && !manageCan(env, action);
}

// ─── Tasks of history (spec 171 §3, §4) ───────────────────────────────────

/** A row's task (spec 171 §3): the first living one (at work, else the next in the queue), and how many more. */
export interface ManageRowTask {
    main: HistoryTask;
    /** Other living tasks of the row ("+1"). */
    more: number;
    /** Their kinds (the "+1" title). */
    moreWhat: HistoryTaskWhat[];
    /** The state's mark, tone and words ("Up · 37th in line", "First", "Searching", "Parked until 13. 12."). */
    glyph: string;
    tone: ManageTone;
    state: string;
    /** From the copy without the bridge: the UI says `taskLast` ("last known") after the label. */
    last: boolean;
}

/** The actions of a task, by its state (spec 171 §4's table); each only with its feature. */
export type ManageTaskAction = 'taskNext' | 'taskDefault' | 'taskPark' | 'taskWake' | 'taskCancel';

/** A row's task from `tasks` (null: none, or a research without `history.tasks`). */
export function manageRowTask(tasks: readonly HistoryTask[] | undefined, env: ManageEnv): ManageRowTask | null {
    if (!tasks?.length || !manageCan(env, 'tasks')) return null;
    const s = getStringsForLang(env.lang).history;
    const [main, ...rest] = tasks;
    const out: ManageRowTask = {
        main, more: rest.length, moreWhat: [...new Set(rest.map(t => t.what))], glyph: '–', tone: 'light', state: '', last: !env.bridgeUp,
    };
    switch (main.state) {
        case 'doing': out.glyph = '●'; out.tone = 'primary'; out.state = s.rsRunning; break;
        case 'parked': out.glyph = '‖'; out.tone = 'accent'; out.state = main.until ? s.taskParked(env.formatDate(main.until)) : s.taskParkedNoDate; break;
        case 'waiting': out.glyph = '‖'; out.tone = 'accent'; out.state = s.rsWaiting; break;
        default:
            if (main.own === 'next') { out.glyph = '↑'; out.tone = 'primary'; out.state = s.rsFirst; }
            else out.state = main.pos === 1 ? s.taskNextSession : main.pos ? s.taskPos(main.pos) : s.rsQueuedPlain;
    }
    return out;
}

/** What the "⋯" offers for a task (spec 171 §4): none while it is at work (`taskRunning`) or waiting for a person. */
export function manageTaskActions(task: HistoryTask, env: ManageEnv): ManageTaskAction[] {
    const out: ManageTaskAction[] = [];
    if (task.state === 'open') {
        if (manageCan(env, 'taskOrder')) out.push(task.own === 'next' ? 'taskDefault' : 'taskNext');
        if (manageCan(env, 'taskPark')) out.push('taskPark');
    } else if (task.state === 'parked' && manageCan(env, 'taskWake')) out.push('taskWake');
    if ((task.state === 'open' || task.state === 'parked') && manageCan(env, 'taskDrop')) out.push('taskCancel');
    return out;
}

/**
 * The header's summary of the tasks (spec 171 §3): every living task of the regions and the places and the mapping
 * task; '' with none (or without `history.tasks`). Without the bridge the copy's words ("last known").
 */
export function manageQueueSummary(p: HistoryPayload, env: ManageEnv): string {
    if (!manageCan(env, 'tasks')) return '';
    const s = getStringsForLang(env.lang).history;
    const { n, running } = manageQueueCounts(p);
    if (!n) return '';
    return env.bridgeUp ? s.queueSummary(n, running) : s.queueSummaryLast(n, running);
}

/** The living tasks of history (regions, places, the mapping task) and how many run (spec 171 §3, §5's warning). */
export function manageQueueCounts(p: HistoryPayload): { n: number; running: number } {
    const all = [...Object.values(p.regions ?? {}), ...Object.values(p.places)].flatMap(x => x.tasks ?? []);
    const ids = new Set(all.map(t => t.id));
    let running = new Set(all.filter(t => t.state === 'doing').map(t => t.id)).size;
    const m = p.state.mappingTask;
    if (m && !ids.has(m.id)) { ids.add(m.id); if (m.state === 'doing') running++; }
    return { n: ids.size, running };
}

/** Days after `today` (YYYY-MM-DD, the local calendar): the dates of "For a week" / "For a month" (spec 171 §4). */
export function parkUntil(today: Date, days: number): string {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * "in about {k} sessions" of a task just planned (spec 171 §4): its place in the queue (`pos`). The research gives
 * it in the order `strom run` takes the tasks (core/queue.ts runOrder: history by its pace already), one task a
 * session, the ones at work first — those are not waited for: `atWork` (the status's `working`) is taken off, so
 * 1 is the next session (the toast's "at the next session", as "Plan first" promises); null without a place (set
 * aside, an older answer).
 */
export function planSessions(pos: number | undefined, atWork = 0): number | null {
    return pos && pos >= 1 ? Math.max(1, pos - Math.max(0, atWork)) : null;
}

/** The tasks at work now (the status's `working`, one row per session; the same task once). */
export function tasksAtWork(working: readonly { task: string }[] | null | undefined): number {
    return new Set((working ?? []).map(w => w.task)).size;
}

/** The research searches for the tree (the status's word while the bridge runs, else the copy's). */
export function manageSearchOn(p: HistoryPayload, env: Pick<ManageEnv, 'bridgeUp' | 'searchOn' | 'offDone' | 'split'>): boolean {
    if (env.offDone) return false;
    if (env.bridgeUp && env.split) return env.split.regions || env.split.places;
    return env.bridgeUp && env.searchOn !== undefined ? env.searchOn : p.state.on;
}

/** One of the two searches (`experiments.split`): the history of regions or of places. */
export type ManageSwitchKey = 'regions' | 'places';

/** That search is on for the tree (without `experiments.split`: the one search for both). */
export function manageSwitchOn(p: HistoryPayload, env: Pick<ManageEnv, 'bridgeUp' | 'searchOn' | 'offDone' | 'split'>,
    which: ManageSwitchKey): boolean {
    if (!manageSearchOn(p, env)) return false;
    return !(env.bridgeUp && env.split) || env.split[which];
}

/** A row of the header's switches (K8.5): the state, and switching off through the bridge or on by the research's link. */
export interface ManageSwitch {
    key: ManageSwitchKey;
    /** "Regional history: on". */
    text: string;
    on: boolean;
    action: 'off' | 'linkOn' | null;
}

/**
 * The two searches apart (`experiments.split` while the bridge runs; none in an
 * archive or a research waiting for its agent, whose header says why nothing is searched).
 */
export function manageSwitches(p: HistoryPayload, env: ManageEnv): ManageSwitch[] {
    if (!env.bridgeUp || !env.split || historyWaiting(p, env.treeState)) return [];
    const s = getStringsForLang(env.lang).history;
    return (['regions', 'places'] as const).map(key => {
        const on = manageSwitchOn(p, env, key);
        // Off through the bridge, or (an older bridge without `experiments.off`) the research's link.
        const action = on ? (env.canOff || env.canLinkOn ? 'off' : null) : (env.canLinkOn ? 'linkOn' : null);
        return { key, on, action, text: s.switchState(key === 'regions' ? s.switchRegions : s.switchPlaces, on) };
    });
}

// ─── Search ────────────────────────────────────────────────────────────────

/** Lower case without diacritics ("Čáslav" → "caslav"). */
export function foldSearch(s: string): string {
    return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

/** Every word of the query is in the row's search text (both folded). */
export function matchesQuery(haystack: string, query: string): boolean {
    const words = foldSearch(query).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    return words.every(w => haystack.includes(w));
}

function searchText(...parts: (string | undefined | null)[]): string {
    return foldSearch(parts.filter(Boolean).join(' \u0001 '));
}

function allTexts(t: HistoryText | undefined): string[] {
    return t ? Object.values(t) : [];
}

// ─── Regions ───────────────────────────────────────────────────────────────

/** A region's name in the UI language (then English, then any, then its id). */
export function regionName(r: { id: string; name?: HistoryText }, lang: string): string {
    const n = r.name;
    if (!n) return r.id;
    return n[lang] || n.en || Object.values(n).find(Boolean) || r.id;
}

/**
 * The tree's regions: R1 `regions`, or (an older research) the regions the
 * events name, without state (`derived`).
 */
export function manageRegions(p: HistoryPayload): { regions: HistoryRegion[]; derived: boolean } {
    if (p.regions) return { regions: Object.values(p.regions), derived: false };
    const byId = new Map<string, HistoryRegion>();
    for (const ev of p.events) {
        if (ev.scope !== 'region' || !ev.region) continue;
        const r = byId.get(ev.region.id);
        if (r) {
            r.events = (r.events ?? 0) + 1;
            if (!r.name && ev.region.name) r.name = ev.region.name;
        } else {
            byId.set(ev.region.id, { id: ev.region.id, ...(ev.region.name ? { name: ev.region.name } : {}), state: 'none', events: 1 });
        }
    }
    return { regions: [...byId.values()], derived: true };
}

/** A region's parent (R1 has none): the region whose `covered` names it (a state over its lands). */
export function regionParents(regions: readonly HistoryRegion[]): Map<string, string> {
    const out = new Map<string, string>();
    for (const r of regions) {
        for (const child of r.covered ?? []) {
            if (child !== r.id && !out.has(child)) out.set(child, r.id);
        }
    }
    return out;
}

/** "1870–1913, 1920–1935". */
export function gapsLabel(gaps: readonly { from: number; to: number }[]): string {
    return gaps.map(g => (g.from === g.to ? String(g.from) : `${g.from}–${g.to}`)).join(', ');
}

export type ManageTone = 'primary' | 'light' | 'accent' | 'faint';
/**
 * The "⋯" of a region (spec 171 §4 adds: `plan` / `planFirst` without a living task, the task's own actions
 * `ManageTaskAction`, `deleteAll` — everything of the region deleted, with `history.delete.bulk`).
 */
export type RegionRowAction = 'first' | 'hideAll' | 'skip' | 'plan' | 'planFirst' | ManageTaskAction | 'deleteAll';

export interface RegionRow {
    /** Region id, `local` (from research sources) or `place:<payload key>` (a place's own history). */
    key: string;
    kind: 'region' | 'local' | 'place';
    name: string;
    /** The parent region's name, or "Local history" for a place ('' none). */
    parent: string;
    /** "12 places · 40 people" / "state above its lands" / a description. */
    meta: string;
    /** "years without events 1870–1913 · filling queued" ('' none). */
    gaps: string;
    /** spec 035: a task searching kinds added to the search (`kindsFill`). */
    fill?: HistoryKindsFill;
    /** The state's mark and text ('' none: an older research or `none`). */
    glyph: string;
    tone: ManageTone;
    state: string;
    /** waiting: the research's sentence. */
    why: string;
    /** A link under the state: search again (skipped) or show again (everything hidden). */
    link: 'searchAgain' | 'showAgain' | null;
    /** Events of the catalogue (hidden ones too); null shows "–" (queued, nothing yet). */
    events: number | null;
    /** Hidden in this tree. */
    hidden: number;
    /** Dimmed (skipped, everything hidden). */
    dim: boolean;
    /** Has events: "›" and a click opens its detail. */
    open: boolean;
    /** The "⋯" menu's items (empty: no "⋯"). */
    actions: RegionRowAction[];
    search: string;
    /** spec 171 §3 (`history.tasks`): its living task; the region's own search sets the row's state. */
    task?: ManageRowTask;
    /** spec 171 §3: a task of its years or kinds on a done region — the second line ("filling years · T0588 · up"). */
    taskLine?: string;
    /** spec 171 O4: the task a person cancelled last, where none lives ("Task cancelled · Plan"). */
    dropped?: HistoryDropped;
    /** spec 171 §1: a place's own history (`place:<key>`) opens the place's detail (`site:<key>`). */
    site?: string;
    /** spec 171 §7: plannable, but only on the computer with the research (a device: the `planOnComputer` sentence). */
    planOnComputer?: boolean;
}

export interface RegionGroup {
    /** queue / done / skip / noRegion; `all` for an older research (one list without state). */
    key: 'queue' | 'done' | 'skip' | 'noRegion' | 'all';
    rows: RegionRow[];
    /** The research does not search (archive, waits): the queue's note says so. */
    archive?: boolean;
}

function regionEventCounts(p: HistoryPayload): Map<string, number> {
    const out = new Map<string, number>();
    for (const ev of p.events) {
        if (ev.scope === 'region' && ev.region) out.set(ev.region.id, (out.get(ev.region.id) ?? 0) + 1);
    }
    return out;
}

/** Distinct hidden events by what they belong to (`r:<region>`, `local`, `p:<place key>`). */
function hiddenEventCounts(p: HistoryPayload, hidden: readonly EffectiveHidden[]): Map<string, number> {
    const byId = new Map(p.events.map(e => [e.id, e]));
    const seen = new Set<string>();
    const out = new Map<string, number>();
    const add = (k: string) => out.set(k, (out.get(k) ?? 0) + 1);
    for (const h of hidden) {
        if (!h.event || seen.has(h.event)) continue;
        const ev = byId.get(h.event);
        if (!ev) continue;
        seen.add(h.event);
        add(eventOwner(ev));
    }
    return out;
}

function eventOwner(ev: HistoryEvent): string {
    if (ev.scope === 'region') return `r:${ev.region?.id ?? ''}`;
    if (ev.scope === 'place') return `p:${ev.place?.key ?? ''}`;
    return 'local';
}

/** Region ids hidden as a whole in this tree (R2). */
export function hiddenRegionIds(p: HistoryPayload, queue: readonly HistoryHideOp[] = []): Set<string> {
    return new Set(effectiveHidden(p, queue).filter(h => !h.event && h.region).map(h => h.region!));
}

const QUEUE_RANK: Record<string, number> = { running: 0, first: 1, queued: 2, waiting: 3, none: 4 };

function queueRank(r: HistoryRegion): number {
    if (r.state === 'queued' && r.first) return QUEUE_RANK.first;
    return QUEUE_RANK[r.state] ?? 5;
}

/**
 * A region's task (spec 171 §3, §4) on its row: the region's own search sets the state ("Up · 37th in line"), a task
 * of its years or kinds on a done region is the second line; the "⋯" by the task's state — without a living task
 * Plan / Plan first (not done, not skipped or covered), else the task's own actions.
 */
function regionTaskParts(row: RegionRow, r: HistoryRegion, env: ManageEnv, archive: boolean, hiddenAll: boolean, canPlan: boolean, planElsewhere = false): void {
    const s = getStringsForLang(env.lang).history;
    const task = manageRowTask(r.tasks, env);
    if (task) {
        row.task = task;
        if (task.main.what === 'region' || r.state !== 'done') {
            if (!hiddenAll && !archive) { row.glyph = task.glyph; row.tone = task.tone; row.state = task.state; }
        } else {
            row.taskLine = `${s.taskWhat[task.main.what]} · ${task.main.id} · ${task.state.charAt(0).toLocaleLowerCase(env.lang) + task.state.slice(1)}`;
            // The filling's own word is the task's line now (never twice).
            if (r.gaps?.length) row.gaps = s.regionGaps(gapsLabel(r.gaps));
            else if (r.fill) row.gaps = '';
        }
        if (!archive && !hiddenAll) row.actions.push(...manageTaskActions(task.main, env));
        return;
    }
    if (r.dropped) {
        row.dropped = r.dropped;
        if (!hiddenAll && !archive && r.state !== 'done') { row.glyph = '–'; row.tone = 'faint'; row.state = s.taskDropped; }
    }
    if (hiddenAll || ['done', 'skipped', 'covered', 'running'].includes(r.state)) return;
    if (canPlan) row.actions.push('plan', 'planFirst');
    else if (planElsewhere) row.planOnComputer = true;
}

/** The Regions tab (§1.4): queue, done, not searched, without region. */
export function regionGroups(p: HistoryPayload, env: ManageEnv, names: ManageNames): RegionGroup[] {
    const s = getStringsForLang(env.lang).history;
    const lang = env.lang;
    const { regions, derived } = manageRegions(p);
    const parents = regionParents(regions);
    const byId = new Map(regions.map(r => [r.id, r]));
    const counts = regionEventCounts(p);
    const hidden = effectiveHidden(p, env.queue ?? []);
    const hiddenCounts = hiddenEventCounts(p, hidden);
    const wholeHidden = new Set(hidden.filter(h => !h.event && h.region).map(h => h.region!));
    const archive = historyWaiting(p, env.treeState);
    const collator = new Intl.Collator(lang);
    // Search off (split: the history of regions off): "Find first" leads nowhere (the header offers switching it on).
    const canFirst = manageCan(env, 'first') && !derived && manageSwitchOn(p, env, 'regions');
    const canHideAll = manageCan(env, 'hideAll');
    const canSkip = manageCan(env, 'skip') && !derived;
    // spec 171 §4: planning only while the regions are searched; nothing of the queue in an archive.
    const canPlan = manageCan(env, 'plan') && !derived && !archive && manageSwitchOn(p, env, 'regions');
    const planElsewhere = !canPlan && manageOnComputerOnly(env, 'plan') && !derived && !archive && manageSwitchOn(p, env, 'regions');
    const canDeleteAll = manageCan(env, 'deleteBulk') && !derived;
    const withTasks = manageCan(env, 'tasks') && !derived;

    const rowOf = (r: HistoryRegion): RegionRow => {
        const name = regionName(r, lang);
        const parentId = parents.get(r.id);
        const parent = parentId ? regionName(byId.get(parentId) ?? { id: parentId }, lang) : '';
        const events = r.events ?? counts.get(r.id) ?? 0;
        const inQueue = ['queued', 'running', 'waiting'].includes(r.state);
        const hiddenAll = wholeHidden.has(r.id);
        const row: RegionRow = {
            key: r.id, kind: 'region', name, parent,
            meta: r.state === 'covered' ? s.regionOver
                : r.places !== undefined || r.persons !== undefined ? s.regionMeta(r.places ?? 0, r.persons ?? 0) : '',
            gaps: '',
            glyph: '', tone: 'light', state: '', why: '', link: null,
            events: events === 0 && inQueue ? null : events,
            hidden: r.hidden ?? hiddenCounts.get(`r:${r.id}`) ?? 0,
            dim: false,
            open: events > 0,
            actions: [],
            search: searchText(name, ...allTexts(r.name), parent, r.id),
        };
        if (r.kindsFill) row.fill = r.kindsFill;
        if (r.state === 'done' && r.gaps?.length) {
            row.gaps = s.regionGaps(gapsLabel(r.gaps))
                + (r.fill === 'queued' ? ` ${s.gapsFillQueued}` : r.fill === 'running' ? ` ${s.gapsFillRunning}` : '');
        } else if (r.state === 'done' && r.fill) {
            // A task for new years without gaps: the region is not complete yet.
            row.gaps = r.fill === 'running' ? s.fillOnlyRunning : s.fillOnlyQueued;
        }
        const set = (glyph: string, tone: ManageTone, state: string) => { row.glyph = glyph; row.tone = tone; row.state = state; };
        if (hiddenAll) {
            set('–', 'faint', s.rsHiddenAll);
            row.dim = true;
            if (canHideAll) row.link = 'showAgain';
        } else if (archive && inQueue) {
            // The research does not search: the queue waits (its sentence is the header's).
            set('‖', 'accent', s.rsWaiting);
        } else {
            switch (r.state) {
                case 'running': set('●', 'primary', s.rsRunning); break;
                case 'queued':
                    if (r.first) set('↑', 'primary', s.rsFirst);
                    else set('–', 'light', r.order === 1 ? s.rsNext : r.order ? s.rsQueued(r.order) : s.rsQueuedPlain);
                    break;
                case 'waiting':
                    set('‖', 'accent', s.rsWaiting);
                    row.why = r.why ?? '';
                    break;
                case 'done': set('✓', 'light', s.rsDone(r.at ? env.formatDate(r.at) : '')); break;
                case 'covered':
                    set('⊂', 'faint', s.rsCovered(joinAnd(lang, (r.covered ?? []).map(id => regionName(byId.get(id) ?? { id }, lang)))));
                    break;
                case 'skipped':
                    set('–', 'faint', s.rsSkipped);
                    row.dim = true;
                    if (canSkip) row.link = 'searchAgain';
                    break;
                default: break;
            }
        }
        if (withTasks) {
            regionTaskParts(row, r, env, archive, hiddenAll, canPlan, planElsewhere);
            // A research with tasks but without `queue.next`: "Find first" as before.
            if (!manageCan(env, 'taskOrder') && canFirst && !archive && !hiddenAll && ((r.state === 'queued' && !r.first) || r.state === 'waiting')) row.actions.unshift('first');
            if (canHideAll && !hiddenAll && (events > 0 || inQueue)) row.actions.push('hideAll');
            // spec 171 §8: an archive or a research waiting for its agent: "⋯" only hides and deletes.
            if (canSkip && inQueue && !archive) row.actions.push('skip');
            if (canDeleteAll && events > 0) row.actions.push('deleteAll');
            return row;
        }
        if (canFirst && !archive && !hiddenAll && ((r.state === 'queued' && !r.first) || r.state === 'waiting')) row.actions.push('first');
        if (canHideAll && !hiddenAll && (events > 0 || inQueue)) row.actions.push('hideAll');
        if (canSkip && inQueue) row.actions.push('skip');
        if (canDeleteAll && events > 0) row.actions.push('deleteAll');
        return row;
    };

    const groups: RegionGroup[] = [];
    if (derived) {
        const rows = regions.map(rowOf).sort((a, b) => collator.compare(a.name, b.name));
        if (rows.length) groups.push({ key: 'all', rows });
    } else {
        const queue = regions.filter(r => ['running', 'queued', 'waiting', 'none'].includes(r.state))
            .sort((a, b) => queueRank(a) - queueRank(b)
                || (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER)
                || collator.compare(regionName(a, lang), regionName(b, lang)));
        const byName = (a: HistoryRegion, b: HistoryRegion) => collator.compare(regionName(a, lang), regionName(b, lang));
        const done = regions.filter(r => r.state === 'done').sort(byName);
        const skip = regions.filter(r => r.state === 'covered' || r.state === 'skipped')
            .sort((a, b) => Number(a.state === 'skipped') - Number(b.state === 'skipped') || byName(a, b));
        if (queue.length) groups.push({ key: 'queue', rows: queue.map(rowOf), ...(archive ? { archive: true } : {}) });
        if (done.length) groups.push({ key: 'done', rows: done.map(rowOf) });
        if (skip.length) groups.push({ key: 'skip', rows: skip.map(rowOf) });
    }

    // Without region: the tree's own findings, and every place with its own history.
    const noRegion: RegionRow[] = [];
    const localEvents = p.events.filter(e => e.scope === 'local').length;
    if (localEvents > 0) {
        noRegion.push({
            key: 'local', kind: 'local', name: s.kindLocal, parent: '', meta: s.localDesc, gaps: '',
            glyph: '', tone: 'light', state: '', why: '', link: null,
            events: localEvents, hidden: hiddenCounts.get('local') ?? 0, dim: false, open: true, actions: [],
            search: searchText(s.kindLocal, s.localDesc),
        });
    }
    const placeEvents = new Map<string, number>();
    for (const ev of p.events) if (ev.scope === 'place' && ev.place) placeEvents.set(ev.place.key, (placeEvents.get(ev.place.key) ?? 0) + 1);
    const placeRows: RegionRow[] = [];
    for (const [key, place] of Object.entries(p.places)) {
        const n = placeEvents.get(key) ?? 0;
        const st = place.history;
        if (!(n > 0 || st === 'first' || st === 'running')) continue;
        const name = s.placeAround(names.place(key));
        const area = pickHistoryText(place.area, lang, p.lang)?.text ?? '';
        const row: RegionRow = {
            key: `place:${key}`, kind: 'place', name, parent: s.kindPlace, meta: area, gaps: '',
            glyph: '', tone: 'light', state: '', why: '', link: null,
            events: n, hidden: hiddenCounts.get(`p:${key}`) ?? 0, dim: false, open: n > 0, actions: [],
            search: searchText(name, key, ...(place.also ?? []), area),
            site: siteKey(key),
        };
        if (place.kindsFill) row.fill = place.kindsFill;
        if (st === 'first') { row.glyph = '↑'; row.tone = 'primary'; row.state = s.rsFirst; }
        else if (st === 'running') { row.glyph = '●'; row.tone = 'primary'; row.state = s.rsRunning; }
        else if (st === 'done') { row.glyph = '✓'; row.state = s.rsDone(place.at ? env.formatDate(place.at) : ''); }
        else if (st === 'waiting') { row.glyph = '‖'; row.tone = 'accent'; row.state = s.rsWaiting; row.why = place.why ?? ''; }
        else if (st === 'empty') { row.glyph = '–'; row.tone = 'faint'; row.state = s.placeHistEmpty; }
        placeRows.push(row);
    }
    placeRows.sort((a, b) => collator.compare(a.name, b.name));
    noRegion.push(...placeRows);
    if (noRegion.length) groups.push({ key: 'noRegion', rows: noRegion });
    return groups;
}

// ─── Places ────────────────────────────────────────────────────────────────

export type PlaceSort = 'persons' | 'alpha';
/** The "⋯" of a place (spec 171 §4 adds `plan` / `planFirst`, the task's own actions and `deleteAll`). */
export type PlaceRowAction = 'changeRegion' | 'placeFind' | 'skip' | 'openInPlaces' | 'plan' | 'planFirst' | ManageTaskAction | 'deleteAll';

/**
 * The state of a place's own history on its row (spec 171 §6): not looked for, planned (a living task), first, being
 * searched, done, found nothing, waiting, its task cancelled by a person, or not plannable before it has a region.
 */
export type PlaceHistState = 'none' | 'planned' | 'first' | 'running' | 'done' | 'empty' | 'waiting' | 'dropped' | 'unlocated';

/** The Places tab's filter by the place's own history (spec 171 §6). */
export type PlaceHistoryFilter = 'all' | 'none' | 'planned' | 'done';

export interface PlaceRow {
    /** The payload's place key. */
    key: string;
    name: string;
    /** Regions with years · people ('' an older research). */
    meta: string;
    /** unlocated: the research's sentence. */
    why: string;
    /** spec 035: a task searching kinds added to the search (`kindsFill`). */
    fill?: HistoryKindsFill;
    persons: number;
    state: string;
    tone: ManageTone;
    /** searchAgain: skipped; auto: regions set by hand, back to the research's choice (R5 `do: "auto"`). */
    link: 'searchAgain' | 'auto' | null;
    /** Events through the place (null: not shown). */
    events: number | null;
    dim: boolean;
    /** Unassigned: "Assign region". */
    assign: boolean;
    /** Suggested: "Find local history…". */
    find: boolean;
    actions: PlaceRowAction[];
    search: string;
    /** spec 171 §1: the row opens the place's detail (always, also without events). */
    open: boolean;
    /** spec 171 §6: the state of its own history. */
    hist: PlaceHistState;
    /** spec 171 §6 ("Local history: done · 3"; '' an older research). */
    histText: string;
    /** spec 171 §3: its living task (`history.tasks`). */
    task?: ManageRowTask;
    /** spec 171 O4: the task a person cancelled last, where none lives. */
    dropped?: HistoryDropped;
    /** spec 171 §6: "Plan (AI)" in the row (`history.plan`, the computer). */
    plan: boolean;
    /** spec 171 §7: planning goes, but only on the computer ("Planning is possible only on the computer…"). */
    planOnComputer: boolean;
    /** All places: listed under its municipality ("Lipnice, Polní" under "Lipnice"). */
    under?: {
        /** The municipality's payload key. */
        key: string;
        /** The rest of the name ("Polní"). */
        name: string;
    };
}

export interface PlaceGroup {
    key: 'unassigned' | 'suggest' | 'all';
    rows: PlaceRow[];
}

function placeRegionsLabel(place: HistoryPlace, regions: Map<string, HistoryRegion>, lang: Language): string {
    const s = getStringsForLang(lang).history;
    const parts = (place.regions ?? []).map(r => {
        const name = regionName(regions.get(r.id) ?? { id: r.id }, lang);
        if (r.from !== undefined && r.to !== undefined) return s.placeRegionYears(name, r.from, r.to);
        if (r.from !== undefined) return s.placeRegionFrom(name, r.from);
        if (r.to !== undefined) return s.placeRegionTo(name, r.to);
        return name;
    });
    if (!parts.length) return '';
    return parts.join(' · ') + (place.manual ? ` ${s.mapManual}` : '');
}

/**
 * The state of a place's own history (spec 171 §6): a living task of its own history first (at work, first, else
 * planned — also set aside or waiting for a person), then the research's word (R6 `history`), a task a person cancelled,
 * no region to plan it by (not placed, still being matched, placed again), else not looked for.
 */
export function placeHistState(place: HistoryPlace, task: HistoryTask | undefined): PlaceHistState {
    if (task) {
        if (task.state === 'doing') return 'running';
        if (task.state === 'waiting') return 'waiting';
        // First by the person's own turn ("Do next"), or asked first as the research says it: a place's history
        // planned first (`plan {place, first}`, `POST /history/place`) is `history: "first"` with a task without `own`.
        if (task.state === 'open' && (task.own === 'next' || place.history === 'first')) return 'first';
        return 'planned';
    }
    switch (place.history) {
        case 'first': case 'running': case 'done': case 'empty': case 'waiting': return place.history;
        default: break;
    }
    if (place.dropped) return 'dropped';
    if (place.state === 'unlocated' || place.redo || !place.regions?.length) return 'unlocated';
    return 'none';
}

/** The Places tab's filter by the place's own history (spec 171 §6). */
export function placeHistMatches(hist: PlaceHistState, filter: PlaceHistoryFilter): boolean {
    switch (filter) {
        case 'none': return hist === 'none' || hist === 'dropped' || hist === 'unlocated';
        case 'planned': return hist === 'planned' || hist === 'first' || hist === 'running' || hist === 'waiting';
        case 'done': return hist === 'done' || hist === 'empty';
        default: return true;
    }
}

/** Counts of the filter's choices ("not looked for (n)") over the rows. */
export function placeHistCounts(rows: readonly PlaceRow[]): Record<Exclude<PlaceHistoryFilter, 'all'>, number> {
    const out = { none: 0, planned: 0, done: 0 };
    for (const r of rows) for (const k of ['none', 'planned', 'done'] as const) if (placeHistMatches(r.hist, k)) out[k]++;
    return out;
}

/** The rows the filter keeps (a municipality's streets go with their own state). */
export function filterPlaceRows(rows: readonly PlaceRow[], filter: PlaceHistoryFilter): PlaceRow[] {
    return filter === 'all' ? [...rows] : rows.filter(r => placeHistMatches(r.hist, filter));
}

function lcFirst(text: string, lang: Language): string {
    return text ? text.charAt(0).toLocaleLowerCase(lang) + text.slice(1) : text;
}

/** The Places tab (§1.5): unassigned, suggested for their own history, all. */
export function placeGroups(p: HistoryPayload, env: ManageEnv, names: ManageNames, sort: PlaceSort = 'persons'): PlaceGroup[] {
    const s = getStringsForLang(env.lang).history;
    const lang = env.lang;
    const collator = new Intl.Collator(lang);
    const r1 = !!p.regions;
    const regions = new Map(Object.entries(p.regions ?? {}));
    const placeEvents = new Map<string, number>();
    for (const ev of p.events) if (ev.scope === 'place' && ev.place) placeEvents.set(ev.place.key, (placeEvents.get(ev.place.key) ?? 0) + 1);
    const canMap = r1 && manageCan(env, 'map');
    // Split: "Find local history…" only while the history of places is on (K8.3).
    const canPlace = r1 && manageCan(env, 'place') && manageSwitchOn(p, env, 'places');
    const canSkip = r1 && manageCan(env, 'skip');
    // spec 171 §3, §6: the tasks and the state of each place's own history; planning while the places are searched,
    // never in an archive or while the research waits for its agent.
    const withTasks = r1 && manageCan(env, 'tasks');
    const archive = historyWaiting(p, env.treeState);
    const planOn = r1 && !archive && manageSwitchOn(p, env, 'places');
    const canPlan = planOn && manageCan(env, 'plan');
    const planElsewhere = planOn && manageOnComputerOnly(env, 'plan');
    const planFeature = r1 && env.features.includes(HISTORY_PLAN_FEATURE);
    const canDeleteAll = manageCan(env, 'deleteBulk');

    const rowOf = (key: string, place: HistoryPlace): PlaceRow => {
        const name = names.place(key);
        const regionText = r1 ? placeRegionsLabel(place, regions, lang) : '';
        const persons = place.persons ?? 0;
        const meta = r1 ? [regionText, place.persons !== undefined ? s.placePersons(persons) : ''].filter(Boolean).join(' · ') : '';
        const task = withTasks ? manageRowTask(place.tasks, env) : null;
        const ownTask = task ? (place.tasks ?? []).find(t => t.what === 'place') : undefined;
        const hist = placeHistState(place, ownTask);
        const row: PlaceRow = {
            key, name, meta, why: '', persons, state: '', tone: 'light', link: null,
            events: place.events.length, dim: false, assign: false, find: false, actions: [],
            search: searchText(name, key, ...(place.also ?? []), regionText),
            open: true, hist, histText: '', plan: false, planOnComputer: false,
        };
        if (task) row.task = task;
        else if (withTasks && place.dropped) row.dropped = place.dropped;
        const plannable = !place.skip && !!place.id && (hist === 'none' || hist === 'dropped');
        if (withTasks || planFeature) {
            const words: Record<PlaceHistState, string> = {
                none: s.placeLineNone, planned: ownTask && task?.main === ownTask ? lcFirst(task.state, lang) : s.placeLinePlanned,
                first: s.placeLineFirst, running: s.placeLineRunning, done: s.placeLineDone(placeEvents.get(key) ?? 0),
                empty: s.placeLineEmpty, waiting: s.placeLineWaiting, dropped: s.placeLineDropped, unlocated: s.placeLineUnlocated,
            };
            row.histText = place.skip ? '' : s.placeLine(words[hist]);
            row.plan = canPlan && plannable;
            row.planOnComputer = !row.plan && planElsewhere && plannable;
        }
        if (place.kindsFill) row.fill = place.kindsFill;
        if (place.skip) {
            row.state = s.rsSkipped;
            row.tone = 'faint';
            row.dim = true;
            if (canSkip) row.link = 'searchAgain';
        } else if (r1 && place.redo) {
            // Waits to be placed again (§4.2): no way back — the research keeps no earlier choice.
            row.state = s.redoState;
            row.tone = 'accent';
            if (place.note) row.why = s.redoNoteShown(place.note);
        } else if (!r1) {
            if (place.state === 'pending') row.state = s.placeStatePending;
            else if (place.state === 'unlocated') row.state = s.placeStateUnlocated;
        } else if (place.state === 'unlocated') {
            row.state = s.placeStateUnlocated;
            row.tone = 'faint';
        } else {
            // A region still waiting and the place's own history are two things: both are said.
            const parts: string[] = [];
            if (place.state === 'pending') {
                if (place.regions?.length) { parts.push(s.placeStateRegionWaits); row.tone = 'accent'; }
                else parts.push(s.placeStateMapping);
            }
            // spec 171 §6: the own history's state is its own line (`histText`), never twice.
            switch (row.histText ? undefined : place.history) {
                case 'first': parts.push(s.placeHistFirst); row.tone = 'primary'; break;
                case 'running': parts.push(s.placeHistRunning); row.tone = 'primary'; break;
                case 'done': parts.push(s.placeHistDone(placeEvents.get(key) ?? 0)); break;
                case 'empty': parts.push(s.placeHistEmpty); if (parts.length === 1) row.tone = 'faint'; break;
                case 'waiting': parts.push(s.placeHistWaiting); row.tone = 'accent'; break;
                default: break;
            }
            row.state = parts.join(' · ');
        }
        if (r1 && place.manual && place.regions?.length && !place.skip) {
            // Set by hand (§4.3): what happens next, and the way back to the research's choice.
            if (!place.events.length) row.why = mapResultText(p, place.regions.map(r => r.id), lang);
            if (canMap) row.link = 'auto';
        }
        if (r1) {
            // spec 171 §4: the task's own actions, else Plan / Plan first (the terminal's "Find local history…" gone).
            if (task && !archive) row.actions.push(...manageTaskActions(task.main, env));
            else if (row.plan) row.actions.push('plan', 'planFirst');
            // spec 171 §8: an archive or a research waiting for its agent: only hiding and deleting (with tasks).
            const still = !(withTasks && archive);
            if (canMap && !place.skip && still) row.actions.push('changeRegion');
            if (canPlace && !planFeature && historyPlaceOfferable(place)) row.actions.push('placeFind');
            if (canSkip && !place.skip && still) row.actions.push('skip');
            if (canDeleteAll && place.events.length) row.actions.push('deleteAll');
            row.actions.push('openInPlaces');
        }
        return row;
    };

    const entries = Object.entries(p.places);
    const groups: PlaceGroup[] = [];
    if (r1) {
        const unassigned = entries.filter(([, pl]) => (pl.state === 'unlocated' || (pl.state === 'pending' && pl.redo)) && !pl.skip)
            .map(([k, pl]) => {
                const row = rowOf(k, pl);
                if (pl.redo) {
                    // "The research will decide again · 3 people", the note below (§4.2, 4e).
                    row.meta = [s.redoState, row.meta].filter(Boolean).join(' · ');
                    row.state = '';
                    return row;
                }
                row.why = pl.why ?? '';
                row.state = '';
                row.assign = canMap;
                row.actions = row.actions.filter(a => a !== 'changeRegion');
                return row;
            })
            .sort((a, b) => b.persons - a.persons || collator.compare(a.name, b.name));
        if (unassigned.length) groups.push({ key: 'unassigned', rows: unassigned });
        if (canPlace && p.suggest?.length) {
            const byId = new Map(entries.filter(([, pl]) => pl.id).map(([k, pl]) => [pl.id!, k]));
            const rows: PlaceRow[] = [];
            for (const id of p.suggest) {
                const k = byId.get(id);
                if (!k) continue;
                const pl = p.places[k];
                if (!historyPlaceOfferable(pl)) continue;
                const row = rowOf(k, pl);
                // spec 171 §6: with planning over the bridge the suggestion shows the state and "Plan" instead.
                row.find = !planFeature;
                row.state = '';
                row.events = null;
                row.actions = planFeature && row.plan ? ['plan', 'planFirst'] : [];
                rows.push(row);
                if (rows.length >= 5) break;
            }
            if (rows.length) groups.push({ key: 'suggest', rows });
        }
    }
    const all = entries.map(([k, pl]) => rowOf(k, pl));
    if (!r1) all.sort((a, b) => (b.events ?? 0) - (a.events ?? 0) || collator.compare(a.name, b.name));
    else if (sort === 'alpha') all.sort((a, b) => collator.compare(a.name, b.name));
    else all.sort((a, b) => b.persons - a.persons || collator.compare(a.name, b.name));
    if (all.length) groups.push({ key: 'all', rows: groupUnderMunicipality(all) });
    return groups;
}

/**
 * Places that differ only by a street ("Lipnice, Polní") follow
 * their municipality's row when the tree has that place on its own
 * ("Lipnice"), in the list's order; the data stays as it is. Without that
 * place nothing moves.
 */
export function groupUnderMunicipality(rows: readonly PlaceRow[]): PlaceRow[] {
    const byKey = new Map(rows.map(r => [r.key, r]));
    const children = new Map<string, PlaceRow[]>();
    const top: PlaceRow[] = [];
    for (const row of rows) {
        const comma = row.key.indexOf(',');
        const parentKey = comma > 0 ? row.key.slice(0, comma).trim() : '';
        const parent = parentKey && parentKey !== row.key ? byKey.get(parentKey) : undefined;
        const rest = parent ? restAfter(row.name, parent.name) : '';
        if (!parent || !rest) { top.push(row); continue; }
        const child = { ...row, under: { key: parent.key, name: rest } };
        children.set(parent.key, [...(children.get(parent.key) ?? []), child]);
    }
    return top.flatMap(r => [r, ...(children.get(r.key) ?? [])]);
}

/** "Polní" of "Lipnice, Polní" under "Lipnice" ('' when the name does not start so). */
function restAfter(name: string, parent: string): string {
    if (!name.startsWith(parent)) return '';
    const rest = name.slice(parent.length);
    return /^\s*,/.test(rest) ? rest.replace(/^\s*,\s*/, '').trim() : '';
}

// ─── Region of a place by hand (R5, §4) ────────────────────────────────────

/** A region in the picker's list: a state over its lands first, its lands indented under it. */
export interface PickerRegion {
    id: string;
    name: string;
    /** The parent's name ('' a top region). */
    parent: string;
    /** "state" / "87 places". */
    meta: string;
    indent: boolean;
    search: string;
}

/** A chosen region with its years as typed. */
export interface PickerChoice {
    id: string;
    from: string;
    to: string;
}

export interface RegionPicker {
    /** The tree's spelling of the place. */
    place: string;
    /** "Research: several places of that name · 3 people". */
    why: string;
    list: PickerRegion[];
    /** The place's regions now. */
    chosen: PickerChoice[];
    /** The note's placeholder (the research's sentence). */
    notePh: string;
}

/** The picker for a place (null: no R1 regions or no such place). */
export function regionPicker(p: HistoryPayload, lang: Language, names: ManageNames, key: string): RegionPicker | null {
    const place = p.places[key];
    if (!place || !p.regions) return null;
    const s = getStringsForLang(lang).history;
    const regions = Object.values(p.regions);
    const parents = regionParents(regions);
    const byId = new Map(regions.map(r => [r.id, r]));
    const collator = new Intl.Collator(lang);
    const children = new Map<string, HistoryRegion[]>();
    for (const r of regions) {
        const parent = parents.get(r.id);
        if (parent && byId.has(parent)) children.set(parent, [...(children.get(parent) ?? []), r]);
    }
    const weight = (r: HistoryRegion): number => (r.places ?? 0) + (children.get(r.id) ?? []).reduce((n, c) => n + (c.places ?? 0), 0);
    const order = (a: HistoryRegion, b: HistoryRegion) => weight(b) - weight(a) || collator.compare(regionName(a, lang), regionName(b, lang));
    const item = (r: HistoryRegion, indent: boolean): PickerRegion => {
        const name = regionName(r, lang);
        const parentId = parents.get(r.id);
        const parent = parentId && byId.has(parentId) ? regionName(byId.get(parentId)!, lang) : '';
        const isState = (children.get(r.id) ?? []).length > 0 || r.state === 'covered';
        return {
            id: r.id, name, parent, indent,
            meta: isState ? s.mapStateRegion : r.places !== undefined ? s.mapPlaces(r.places) : '',
            search: searchText(name, ...allTexts(r.name), parent, r.id),
        };
    };
    const list: PickerRegion[] = [];
    for (const r of regions.filter(x => !parents.has(x.id) || !byId.has(parents.get(x.id)!)).sort(order)) {
        list.push(item(r, false));
        for (const c of (children.get(r.id) ?? []).sort(order)) list.push(item(c, true));
    }
    const label = place.regions?.length ? placeRegionsLabel({ ...place, manual: false }, byId, lang) : '';
    const persons = place.persons ?? 0;
    const why = label ? s.mapWhy(label, persons)
        : place.why ? s.mapWhy(place.why, persons)
            : persons ? s.mapWhyPersons(persons) : '';
    return {
        place: names.place(key),
        why,
        list,
        chosen: (place.regions ?? []).filter(r => byId.has(r.id))
            .map(r => ({ id: r.id, from: r.from !== undefined ? String(r.from) : '', to: r.to !== undefined ? String(r.to) : '' })),
        notePh: place.note ?? place.why ?? '',
    };
}

/** A typed year: undefined empty, null not a year of 100–9999 (3–4 digits). */
export function pickerYear(v: string): number | undefined | null {
    const t = v.trim();
    if (!t) return undefined;
    if (!/^\d{3,4}$/.test(t)) return null;
    const n = Number(t);
    return n >= 100 && n <= 9999 ? n : null;
}

export type PickerProblem = 'years' | 'overlap' | null;

/**
 * The chosen regions' years (§4.1): each a year of 100–9999 with from ≤ to;
 * two regions (not a state and its land) must not share a period — touching
 * ends ("Moravia until 1850 · Bohemia from 1850") do not overlap.
 */
export function pickerCheck(p: HistoryPayload, chosen: readonly PickerChoice[]): { rows: PickerProblem[]; ok: boolean } {
    const parents = regionParents(Object.values(p.regions ?? {}));
    const related = (a: string, b: string) => parents.get(a) === b || parents.get(b) === a;
    const spans = chosen.map(c => ({ from: pickerYear(c.from), to: pickerYear(c.to) }));
    const rows: PickerProblem[] = spans.map(x =>
        x.from === null || x.to === null || (x.from !== undefined && x.to !== undefined && x.from > x.to) ? 'years' : null);
    for (let i = 0; i < chosen.length; i++) {
        for (let j = i + 1; j < chosen.length; j++) {
            if (rows[i] === 'years' || rows[j] === 'years' || related(chosen[i].id, chosen[j].id)) continue;
            const a = spans[i], b = spans[j];
            const lo = (y: number | null | undefined) => y ?? -Infinity;
            const hi = (y: number | null | undefined) => y ?? Infinity;
            if (lo(a.from) < hi(b.to) && lo(b.from) < hi(a.to)) {
                rows[i] = rows[i] ?? 'overlap';
                rows[j] = rows[j] ?? 'overlap';
            }
        }
    }
    return { rows, ok: chosen.length > 0 && rows.every(r => r === null) };
}

/** The body of `POST /history/map` for the chosen regions (valid years only). */
export function pickerBody(chosen: readonly PickerChoice[]): HistoryPlaceRegion[] {
    return chosen.map(c => {
        const from = pickerYear(c.from), to = pickerYear(c.to);
        return { id: c.id, ...(typeof from === 'number' ? { from } : {}), ...(typeof to === 'number' ? { to } : {}) };
    });
}

/** What happens to the place with these regions (§4.1): done, searched now, queued; not searched for the tree. */
export function mapResultText(p: HistoryPayload, ids: readonly string[], lang: Language): string {
    const s = getStringsForLang(lang).history;
    const byState = new Map<string, string[]>();
    for (const id of new Set(ids)) {
        const r = p.regions?.[id];
        if (!r) continue;
        const k = r.state === 'done' || r.state === 'covered' ? 'done' : r.state === 'running' ? 'running'
            : r.state === 'skipped' ? 'skipped' : 'queued';
        byState.set(k, [...(byState.get(k) ?? []), regionName(r, lang)]);
    }
    const out: string[] = [];
    const done = byState.get('done'), running = byState.get('running'), queued = byState.get('queued'), skipped = byState.get('skipped');
    if (running) out.push(s.mapResultRunning(joinAnd(lang, running)));
    if (done) out.push(s.mapResultDone(joinAnd(lang, done), done.length));
    if (queued) out.push(s.mapResultQueued(joinAnd(lang, queued), queued.length));
    for (const r of skipped ?? []) out.push(s.toastSkipped(r));
    return out.join(' ');
}

// ─── The History line of a place in Places (§4.6) ──────────────────────────

export interface PlacesHistoryLine {
    /** "Bohemia · done · 52 events · Local history: done · 12". */
    text: string;
    /** manage: the manager on this place; assign: the region picker at once. */
    action: 'manage' | 'assign';
    /** An older research: the whole line is the link "History: 64 events ›". */
    legacy: boolean;
}

/** The History line for a payload place (null: the payload has no such place). */
export function placesHistoryLine(p: HistoryPayload, env: ManageEnv, key: string): PlacesHistoryLine | null {
    const place = p.places[key];
    if (!place) return null;
    const s = getStringsForLang(env.lang).history;
    const lang = env.lang;
    const n = place.events.length;
    if (!p.regions) return { text: s.placesRowLegacy(n), action: 'manage', legacy: true };
    if (place.state === 'unlocated' && !place.skip) {
        return { text: s.placesRowUnassigned(place.why ?? ''), action: manageCan(env, 'map') ? 'assign' : 'manage', legacy: false };
    }
    const byId = new Map(Object.entries(p.regions));
    const lower = (t: string) => t.charAt(0).toLocaleLowerCase(lang) + t.slice(1);
    let state: string;
    if (place.skip) state = lower(s.rsSkipped);
    else if (place.redo) state = lower(s.redoState);
    else if (place.state === 'pending') state = lower(place.regions?.length ? s.placeStateRegionWaits : s.placeStateMapping);
    else {
        const states = (place.regions ?? []).map(r => byId.get(r.id)?.state);
        state = states.includes('running') ? s.placesRowRunning
            : states.some(x => x === 'queued' || x === 'waiting' || x === 'none') ? s.placesRowQueued : s.placesRowDone;
    }
    const own = p.events.filter(e => e.scope === 'place' && e.place?.key === key).length;
    const parts = [placeRegionsLabel(place, byId, lang), state, s.placeEvents(Math.max(0, n - own))];
    const hist = place.history === 'done' ? s.placeHistDone(own) : place.history === 'first' ? s.placeHistFirst
        : place.history === 'running' ? s.placeHistRunning : place.history === 'empty' ? s.placeHistEmpty
            : place.history === 'waiting' ? s.placeHistWaiting : '';
    return { text: [...parts.filter(Boolean), hist].filter(Boolean).join(' · '), action: 'manage', legacy: false };
}

// ─── Hidden ────────────────────────────────────────────────────────────────

export interface HiddenRow {
    hide: EffectiveHidden;
    /** Everything of a region (R2): "Show again". */
    region: boolean;
    year: string;
    text: string;
    /** Language of `text` (a `lang` attribute when it differs from the UI). */
    textLang: string;
    /** "{region} · {scope}" (+ "so far only in this browser"). */
    meta: string;
    search: string;
}

function yearLabel(from: number | undefined, to: number | undefined): string {
    if (from === undefined) return '';
    return to !== undefined && to !== from ? `${from}–${to}` : String(from);
}

function eventGroupName(ev: { scope: string; region?: { id: string; name?: HistoryText }; place?: { key: string; name?: HistoryText } },
    lang: Language, regions: Map<string, HistoryRegion>, names: ManageNames, payloadLang?: string): string {
    const s = getStringsForLang(lang).history;
    if (ev.scope === 'local') return s.kindLocal;
    if (ev.scope === 'place' && ev.place) {
        return pickHistoryText(ev.place.name, lang, payloadLang)?.text ?? names.place(ev.place.key);
    }
    if (ev.region) return regionName(regions.get(ev.region.id) ?? ev.region, lang);
    return '';
}

/** The Hidden tab (§3.6): newest first, each with its scope. */
export function hiddenRows(p: HistoryPayload, env: ManageEnv, names: ManageNames): HiddenRow[] {
    const s = getStringsForLang(env.lang).history;
    const lang = env.lang;
    const byId = new Map(p.events.map(e => [e.id, e]));
    const { regions: list } = manageRegions(p);
    const regions = new Map(list.map(r => [r.id, r]));
    const counts = regionEventCounts(p);
    const out: (HiddenRow & { at: number; order: number })[] = [];
    effectiveHidden(p, env.queue ?? []).forEach((h, order) => {
        // Hidden by aligning with the kinds searched: the Hidden tab's own group (hiddenAlignKinds).
        if (h.by === 'align' && h.event) return;
        const at = h.at ? Date.parse(h.at) : NaN;
        const pending = h.queued ? ` · ${s.pendingSync}` : '';
        if (!h.event) {
            if (!h.region) return;
            const r = regions.get(h.region) ?? { id: h.region, state: 'none' as const };
            const name = regionName(r, lang);
            out.push({
                hide: h, region: true, year: '', text: s.hiddenRegionRow(name), textLang: lang,
                meta: s.hiddenRegionMeta(r.events ?? counts.get(h.region) ?? 0) + pending,
                search: searchText(name, ...allTexts(r.name)), at, order,
            });
            return;
        }
        const ev = byId.get(h.event);
        if (!ev) return;
        const t = pickHistoryText(ev.text, lang, p.lang);
        if (!t) return;
        const group = eventGroupName(ev, lang, regions, names, p.lang);
        const scope = h.tree ? s.hiddenScopeTree
            : h.place ? s.scopePlace(names.place(h.place))
                : s.scopePersonNamed(names.person(h.person, h.personId) || h.person || '');
        out.push({
            hide: h, region: false, year: yearLabel(ev.from, ev.to), text: t.text, textLang: t.lang,
            meta: [group, scope].filter(Boolean).join(' · ') + pending,
            search: searchText(t.text, group, scope), at, order,
        });
    });
    // Newest first; without a time in the research's order, after the dated ones.
    out.sort((a, b) => {
        const ta = Number.isFinite(a.at) ? a.at : -Infinity;
        const tb = Number.isFinite(b.at) ? b.at : -Infinity;
        return tb - ta || b.order - a.order;
    });
    return out.map(({ at: _a, order: _o, ...row }) => row);
}

/** Events hidden by aligning with the kinds searched (spec 035 §4), by kind. */
export interface HiddenAlignKind {
    kind: HistoryKind;
    /** Distinct events. */
    n: number;
    /** Of them regional history (`scope: "region"`) and local history (the research's own records and a place's own history). */
    general: number;
    local: number;
    events: string[];
    /** The alignment's undo id when every one of these events was hidden by it and it hid nothing else. */
    undo?: string;
}

/** The Hidden tab's "Hidden by aligning" group: one row per kind, in the kinds' order. */
export function hiddenAlignKinds(p: HistoryPayload, env: Pick<ManageEnv, 'queue'>): HiddenAlignKind[] {
    const byId = new Map(p.events.map(e => [e.id, e]));
    const groups = new Map<HistoryKind, { events: Set<string>; general: number; local: number; undos: Set<string | undefined> }>();
    /** Per undo id: the kinds of the events it hid. */
    const undoKinds = new Map<string, Set<HistoryKind>>();
    for (const h of effectiveHidden(p, env.queue ?? [])) {
        if (h.by !== 'align' || !h.event) continue;
        const ev = byId.get(h.event);
        if (!ev) continue;
        if (h.align) {
            const set = undoKinds.get(h.align) ?? new Set<HistoryKind>();
            set.add(ev.kind);
            undoKinds.set(h.align, set);
        }
        const g = groups.get(ev.kind) ?? { events: new Set<string>(), general: 0, local: 0, undos: new Set<string | undefined>() };
        groups.set(ev.kind, g);
        g.undos.add(h.align);
        if (g.events.has(ev.id)) continue;
        g.events.add(ev.id);
        if (ev.scope === 'region') g.general++;
        else g.local++;
    }
    const out: HiddenAlignKind[] = [];
    for (const kind of HISTORY_KINDS) {
        const g = groups.get(kind);
        if (!g) continue;
        const row: HiddenAlignKind = { kind, n: g.events.size, general: g.general, local: g.local, events: [...g.events] };
        const [only] = [...g.undos];
        if (g.undos.size === 1 && only && undoKinds.get(only)?.size === 1) row.undo = only;
        out.push(row);
    }
    return out;
}

// ─── Deleted ───────────────────────────────────────────────────────────────

export interface DeletedRow {
    event: string;
    year: string;
    text: string;
    textLang: string;
    /** "{region} · deleted {date} · from all trees on this computer". */
    meta: string;
    search: string;
}

/** The Deleted tab (§3.2 A): newest first, year · text · region or place; without the event's copy only its id and the date. */
export function deletedRows(p: HistoryPayload, env: ManageEnv, names: ManageNames): DeletedRow[] {
    const s = getStringsForLang(env.lang).history;
    const lang = env.lang;
    const { regions: list } = manageRegions(p);
    const regions = new Map(list.map(r => [r.id, r]));
    return [...(p.deleted ?? [])]
        .map((d, i) => ({ d, i, at: d.at ? Date.parse(d.at) : NaN }))
        .sort((a, b) => (Number.isFinite(b.at) ? b.at : -Infinity) - (Number.isFinite(a.at) ? a.at : -Infinity) || a.i - b.i)
        .map(({ d }) => {
            const t = pickHistoryText(d.text, lang, p.lang);
            // A local finding with its place (R4 names it by the place key): "From research sources · {place}".
            const group = [eventGroupName(d, lang, regions, names, p.lang), d.scope === 'local' && d.place ? names.place(d.place.key) : '']
                .filter(Boolean).join(' · ');
            const meta = [group, d.at ? s.deletedAt(env.formatDate(d.at)) : '', d.scope === 'local' ? s.deleteSubLocal : s.deleteSub]
                .filter(Boolean).join(' · ');
            return {
                event: d.event, year: yearLabel(d.from, d.to), text: t?.text ?? d.event, textLang: t?.lang ?? lang,
                meta, search: searchText(t?.text, group, d.event),
            };
        });
}

// ─── Header ────────────────────────────────────────────────────────────────

export interface ManageHeader {
    /** The state's sentence. */
    text: string;
    /** "Switch the search on in the research" after the sentence. */
    link: 'enable' | null;
    /** How often the research looks ('' not said). */
    pace: string;
    /** Notes in the accent colour (no bridge, incomplete result). */
    notes: string[];
    summary: string;
    /** The two searches apart (`experiments.split`, K8.5): empty without it. */
    switches: ManageSwitch[];
    /** spec 171 §3: "12 history tasks queued · 1 running" ('' none, or a research without `history.tasks`). */
    queueSummary: string;
    /** spec 171 §5: the way of searching (null: a research without `experiments.historyMode`, or not known). */
    mode: HistoryMode | null;
    /** The way of searching can be changed here (the bridge, the computer). */
    modeEdit: boolean;
    /** spec 171 §5: the local history by itself (null: a research without `experiments.historyPlaces.on`, or not known). */
    placesSelf: boolean | null;
    /** It can be turned on or off here (the bridge, the computer). */
    placesSelfEdit: boolean;
}

/** Counts for the summaries: regions, places, events (hidden too), hidden. */
export function manageCounts(p: HistoryPayload, queue: readonly HistoryHideOp[] = []): { regions: number; places: number; events: number; hidden: number } {
    return {
        regions: manageRegions(p).regions.length,
        places: Object.keys(p.places).length,
        events: p.events.length,
        hidden: historyHiddenCount(p, queue),
    };
}

/**
 * Places of the tree still waiting for the search: pending, not skipped, with a
 * region that is not skipped for the tree (`state.pending` counts those too).
 * Without R1 places (no regions on any place) the research's own count.
 */
export function waitingPlaces(p: HistoryPayload): number {
    const places = Object.values(p.places);
    if (!p.regions || !places.some(pl => pl.regions !== undefined || pl.persons !== undefined)) return p.state.pending ?? 0;
    let n = 0;
    for (const pl of places) {
        if (pl.state !== 'pending' || pl.skip) continue;
        const ids = pl.regions ?? [];
        if (ids.length && ids.every(r => p.regions![r.id]?.state === 'skipped')) continue;
        n++;
    }
    return n;
}

/** The header (§1.2): the state, the pace while it searches, the notes and the summary. */
export function manageHeader(p: HistoryPayload, env: ManageEnv): ManageHeader {
    const s = getStringsForLang(env.lang).history;
    const c = manageCounts(p, env.queue ?? []);
    const summary = s.manageSummaryFull(c.regions, c.places, c.events, c.hidden);
    const notes: string[] = [];
    let text: string;
    let link: ManageHeader['link'] = null;
    let searching = false;
    const searchOn = manageSearchOn(p, env);
    const switches = manageSwitches(p, env);
    // spec 171 §8: a research with tasks says what an archive or a research waiting for its agent allows.
    const tasks = manageCan(env, 'tasks');
    const planned = env.mode === 'planned' && env.features.includes(EXPERIMENTS_HISTORY_MODE_FEATURE);
    if (!env.bridgeUp) {
        // Spec 172 §6: only what the copy is ("Status as of …"); the research off is the mark's, in the heading.
        text = s.statusAsOf(env.formatTime(p.cachedAt));
    } else if (tasks && env.treeState === 'archive') {
        text = s.manageArchive;
    } else if (historyWaiting(p, env.treeState)) {
        text = `${s.statusWaiting(p.state.why)} ${s.statusFoundKept}`;
        if (tasks && env.features.includes(HISTORY_PLAN_FEATURE)) text += ` ${s.planWaitAgent}`;
    } else if (!searchOn) {
        if (env.offDone) text = s.manageTreeOff;
        else if (env.canLinkOn) {
            text = s.manageOff;
            // Split: each switch offers its own link below the sentence.
            if (!switches.length) link = 'enable';
        } else text = s.manageOffElsewhere;
    } else if (p.state.mapping) {
        text = s.manageMapping(p.state.mapping.mapped, p.state.mapping.mappable);
        searching = true;
    } else if (!manageSwitchOn(p, env, 'regions')) {
        // Split: only the history of places is on; the regions' queue does not move.
        text = `${s.switchOffNote(s.switchRegions)} ${s.statusFoundKept}`;
    } else if (p.regions) {
        const list = Object.values(p.regions);
        const lang = env.lang;
        const running = list.find(r => r.state === 'running');
        const next = list.filter(r => r.state === 'queued')
            .sort((a, b) => Number(!!b.first) - Number(!!a.first) || (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER))[0];
        if (planned) text = running ? s.managePlannedRunning(regionName(running, lang)) : s.managePlanned;
        else if (running) text = s.manageRunning(regionName(running, lang), waitingPlaces(p));
        else if (next) text = s.manageQueued(regionName(next, lang));
        else if (list.some(r => r.state === 'waiting')) text = s.stateSearching;
        else text = s.manageDone;
        searching = true;
    } else {
        // An older research: the sentences of the card's layer, without region or count.
        const pending = (p.state.pending ?? 0) > 0 || p.state.search === 'running' || Object.values(p.places).some(pl => pl.state === 'pending');
        text = pending ? s.stateSearching : s.manageDone;
        searching = true;
    }
    if (p.state.truncated) notes.push(s.statusTruncated);
    const pace = searching && env.pace
        ? planned ? s.pacePlanned(env.pace) : env.pace === 'rare' ? s.paceRare : env.pace === 'idle' ? s.paceIdle : s.paceSometimes
        : '';
    const modeKnown = env.features.includes(EXPERIMENTS_HISTORY_MODE_FEATURE) && env.mode !== undefined;
    const selfKnown = env.features.includes(EXPERIMENTS_HISTORY_PLACES_ON_FEATURE) && env.placesSelf !== undefined;
    return {
        text, link, pace, notes, summary, switches,
        queueSummary: manageQueueSummary(p, env),
        mode: modeKnown ? env.mode! : null,
        modeEdit: modeKnown && manageCan(env, 'mode'),
        placesSelf: selfKnown ? env.placesSelf! : null,
        placesSelfEdit: selfKnown && manageCan(env, 'placesSelf'),
    };
}

/** The row "History of places ›" under Settings → Person card, and the research menu's summary. */
export function manageSummaries(p: HistoryPayload, lang: Language, queue: readonly HistoryHideOp[] = []): { settings: string; menu: string } {
    const s = getStringsForLang(lang).history;
    const c = manageCounts(p, queue);
    return { settings: s.manageSettingsSub(c.regions, c.events, c.hidden), menu: s.manageSummary(c.regions, c.events) };
}

// ─── Detail: a region's, the local findings' or a place's events (§2) ──────

/** The detail key of a place's own detail (spec 171 §1): every event that concerns the place, grouped by origin. */
export function siteKey(placeKey: string): string {
    return `site:${placeKey}`;
}

/**
 * What a detail shows: a region id, `local`, `place:<key>` (a place's own history "X and surroundings"; old links,
 * the UI may open `site:` instead) or `site:<key>` (spec 171 §1: the place's detail).
 */
export function detailOwner(key: string): { kind: 'region' | 'local' | 'place' | 'site'; id: string } {
    if (key === 'local') return { kind: 'local', id: '' };
    if (key.startsWith('place:')) return { kind: 'place', id: key.slice(6) };
    if (key.startsWith('site:')) return { kind: 'site', id: key.slice(5) };
    return { kind: 'region', id: key };
}

export type DetailHide = 'none' | 'partial' | 'tree' | 'region';

export interface DetailEvent {
    ev: HistoryEvent;
    /** "1866" or "1914–1918". */
    year: string;
    text: string;
    textLang: string;
    tip?: string;
    tipLang?: string;
    /** Local detail: the tree's spelling of the event's place(s). */
    place?: string;
    /** Local detail: the payload's place keys of the event. */
    placeKeys: string[];
    hide: DetailHide;
    /** "Hidden at Čáslav" … ('' without a hiding). */
    hideNote: string;
    /** The hidings "Undo" takes back (for `region`, the region's hiding). */
    hidings: EffectiveHidden[];
    search: string;
    /** spec 171 §1: where the event comes from — the place's own history, a region's history, the research's records. */
    origin: DetailOrigin;
    /** A region's event: its region. */
    regionId?: string;
}

export type DetailOrigin = 'place' | 'region' | 'local';

/** The key of an event's origin in the filter "Origin" (`place`, `region:<id>`, `local`). */
export function originKey(r: Pick<DetailEvent, 'origin' | 'regionId'>): string {
    return r.origin === 'region' ? `region:${r.regionId ?? ''}` : r.origin;
}

/** The payload's place keys of each event. */
export function eventPlaceKeys(p: HistoryPayload): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const [key, place] of Object.entries(p.places)) {
        for (const id of place.events) {
            const list = out.get(id);
            if (list) { if (!list.includes(key)) list.push(key); } else out.set(id, [key]);
        }
    }
    return out;
}

/** The events of a detail in time order, each with its hiding state (§2.2, §2.3). */
export function detailEvents(p: HistoryPayload, env: ManageEnv, names: ManageNames, key: string): DetailEvent[] {
    const s = getStringsForLang(env.lang).history;
    const owner = detailOwner(key);
    const hidden = effectiveHidden(p, env.queue ?? []);
    const regionHides = new Map(hidden.filter(h => !h.event && h.region).map(h => [h.region!, h]));
    const placesOf = eventPlaceKeys(p);
    // spec 171 §1: a place's detail takes every event that concerns the place (its own, its regions', the records').
    const siteIds = owner.kind === 'site' ? new Set(p.places[owner.id]?.events ?? []) : null;
    const mine = p.events.filter(ev => siteIds ? siteIds.has(ev.id)
        : owner.kind === 'region' ? ev.scope === 'region' && ev.region?.id === owner.id
            : owner.kind === 'local' ? ev.scope === 'local'
                : ev.scope === 'place' && ev.place?.key === owner.id);
    const out: DetailEvent[] = [];
    for (const ev of mine) {
        const t = pickHistoryText(ev.text, env.lang, p.lang);
        if (!t) continue;
        const tip = pickHistoryText(ev.tip?.text, env.lang, p.lang);
        const own = hidden.filter(h => h.event === ev.id);
        const pending = (list: EffectiveHidden[]) => list.some(h => h.queued) ? ` · ${s.pendingSync}` : '';
        let hide: DetailHide = 'none';
        let hideNote = '';
        let hidings: EffectiveHidden[] = [];
        const tree = own.filter(h => h.tree);
        const regionHide = ev.scope === 'region' && ev.region ? regionHides.get(ev.region.id) : undefined;
        if (tree.length) {
            hide = 'tree'; hidings = tree; hideNote = s.hiddenTree + pending(tree);
        } else if (regionHide) {
            hide = 'region'; hidings = [regionHide]; hideNote = s.hiddenRegionAll + pending(hidings);
        } else if (own.length) {
            hide = 'partial'; hidings = own;
            const places = [...new Set(own.filter(h => h.place).map(h => h.place!))];
            if (places.length === 1) hideNote = s.hiddenAt(names.place(places[0]));
            else if (places.length > 1) hideNote = s.hiddenAtN(places.length);
            else {
                const h = own[0];
                hideNote = s.hiddenPerson(names.person(h.person, h.personId) || h.person || h.personId || '');
            }
            hideNote += pending(own);
        }
        const placeKeys = owner.kind === 'local' ? (placesOf.get(ev.id) ?? []) : [];
        const place = placeKeys.length ? joinAnd(env.lang, placeKeys.map(k => names.place(k))) : undefined;
        const origin: DetailOrigin = ev.scope === 'region' ? 'region' : ev.scope === 'place' ? 'place' : 'local';
        const row: DetailEvent = {
            ev, year: yearLabel(ev.from, ev.to), text: t.text, textLang: t.lang, placeKeys, hide, hideNote, hidings,
            search: searchText(...allTexts(ev.text), ev.source?.title, ev.source?.quote, ev.local?.cite, place, ...allTexts(ev.tip?.text)),
            origin,
        };
        if (origin === 'region' && ev.region) row.regionId = ev.region.id;
        if (tip) { row.tip = tip.text; row.tipLang = tip.lang; }
        if (place) row.place = place;
        out.push(row);
    }
    return out.sort((a, b) => a.ev.from - b.ev.from || (a.ev.to ?? a.ev.from) - (b.ev.to ?? b.ev.from));
}

/** A group of a place's detail (spec 171 §1): ▲ the place's own history, ◇ a region's, ■ the research's records. */
export interface SiteGroup {
    origin: DetailOrigin;
    /** `originKey` of its events (the filter's and the folding's key). */
    key: string;
    /** A region's group: the region ("Whole region ›"). */
    regionId?: string;
    /** "Local history and surroundings · 3", "History of the region Bohemia · 5", "From the research's records · 1". */
    title: string;
    /** "Lhota and surroundings: parish Lhota, up to ~10 km", "Lhota belongs to the region until 1918", … */
    note: string;
    /** Its events in time order. */
    rows: DetailEvent[];
}

/**
 * The groups of a place's detail (spec 171 §1): the place's own history and surroundings, then its regions in the
 * place's order (with the years the place belongs to each), then the findings from the research's records; a group
 * without events is left out. `rows` — the events the filter keeps (default: all of the place).
 */
export function siteGroups(p: HistoryPayload, env: ManageEnv, names: ManageNames, key: string, rows?: readonly DetailEvent[]): SiteGroup[] {
    const s = getStringsForLang(env.lang).history;
    const placeKey = key.startsWith('site:') ? key.slice(5) : key;
    const place = p.places[placeKey];
    const list = rows ?? detailEvents(p, env, names, siteKey(placeKey));
    const m = names.place(placeKey);
    const out: SiteGroup[] = [];
    const own = list.filter(r => r.origin === 'place');
    if (own.length) {
        const area = pickHistoryText(place?.area, env.lang, p.lang)?.text ?? '';
        out.push({ origin: 'place', key: 'place', title: s.groupPlace(own.length), note: `${s.placeAround(m)}${area ? `: ${area}` : ''}`, rows: own });
    }
    const regionIds = (place?.regions ?? []).map(r => r.id);
    for (const r of list) if (r.origin === 'region' && r.regionId && !regionIds.includes(r.regionId)) regionIds.push(r.regionId);
    for (const id of regionIds) {
        const evs = list.filter(r => r.origin === 'region' && r.regionId === id);
        if (!evs.length) continue;
        const span = place?.regions?.find(r => r.id === id);
        const name = regionName(p.regions?.[id] ?? evs[0].ev.region ?? { id }, env.lang);
        out.push({
            origin: 'region', key: `region:${id}`, regionId: id, title: s.groupRegion(name, evs.length),
            note: s.groupRegionYears(m, span?.from, span?.to), rows: evs,
        });
    }
    const local = list.filter(r => r.origin === 'local');
    if (local.length) out.push({ origin: 'local', key: 'local', title: s.groupLocal(local.length), note: s.groupLocalNote(m), rows: local });
    return out;
}

/** The head of a place's detail (spec 171 §1). */
export interface SiteHead {
    /** The tree's spelling of the place. */
    name: string;
    /** "Bohemia until 1918 · Czechoslovakia 1918–1938 · 6 people · 12 events" ('' nothing to say). */
    meta: string;
    /** "Local history and surroundings: done 3. 12. 2026" ('' an older research without the place's own history). */
    own: string;
    /** The research's area of the surroundings ("parish Lhota, up to ~10 km"; '' none). */
    area: string;
    /** Events that concern the place. */
    events: number;
}

/** The head of a place's detail (spec 171 §1): the regions with years, people and events; the state of its own history. */
export function siteHead(p: HistoryPayload, env: ManageEnv, names: ManageNames, key: string): SiteHead {
    const s = getStringsForLang(env.lang).history;
    const placeKey = key.startsWith('site:') ? key.slice(5) : key;
    const place = p.places[placeKey];
    const name = names.place(placeKey);
    if (!place) return { name, meta: '', own: '', area: '', events: 0 };
    const regions = new Map(Object.entries(p.regions ?? {}));
    const events = place.events.filter(id => p.events.some(e => e.id === id)).length;
    const meta = s.siteMeta(p.regions ? placeRegionsLabel(place, regions, env.lang) : '', place.persons ?? 0, events);
    const area = pickHistoryText(place.area, env.lang, p.lang)?.text ?? '';
    // An older research (no own history of places): nothing about it.
    if (!p.regions || place.skip) return { name, meta, own: '', area, events };
    const task = manageCan(env, 'tasks') ? (place.tasks ?? []).find(t => t.what === 'place') : undefined;
    const hist = placeHistState(place, task);
    const words: Record<PlaceHistState, string> = {
        none: s.siteStateNone, planned: s.placeLinePlanned, first: s.placeLineFirst, running: s.placeLineRunning,
        done: s.siteStateDone(place.at ? env.formatDate(place.at) : ''), empty: s.placeLineEmpty, waiting: s.placeLineWaiting,
        dropped: s.placeLineDropped, unlocated: s.placeLineUnlocated,
    };
    return { name, meta, own: s.siteOwnLine(words[hist]), area, events };
}

/** The detail's filter (kept while the dialog is open). Kinds and places: none = all. */
export interface DetailFilter {
    kinds: string[];
    places: string[];
    /** spec 171 §1 (a place's detail): the origins kept (`originKey`); none = all. */
    origins?: string[];
    /** A period (a century or a custom range), inclusive. */
    from?: number;
    to?: number;
    query: string;
    hiddenOnly: boolean;
}

export function emptyDetailFilter(): DetailFilter {
    return { kinds: [], places: [], query: '', hiddenOnly: false };
}

/** The filter narrows anything (Clear filter, active chips). */
export function detailFilterActive(f: DetailFilter): boolean {
    return f.kinds.length > 0 || f.places.length > 0 || (f.origins?.length ?? 0) > 0 || f.from !== undefined || f.to !== undefined || f.query.trim() !== '' || f.hiddenOnly;
}

function inPeriod(ev: HistoryEvent, from: number | undefined, to: number | undefined): boolean {
    const a = ev.from;
    const b = ev.to !== undefined && ev.to > ev.from ? ev.to : ev.from;
    return (from === undefined || b >= from) && (to === undefined || a <= to);
}

/** The events the filter keeps; `skip` leaves one part out (the counts on its own chips). */
export function filterDetailEvents(rows: readonly DetailEvent[], f: DetailFilter, skip?: 'kinds' | 'places' | 'origin'): DetailEvent[] {
    const q = f.query.trim();
    const origins = f.origins ?? [];
    return rows.filter(r =>
        (skip === 'kinds' || !f.kinds.length || f.kinds.includes(r.ev.kind))
        && (skip === 'places' || !f.places.length || r.placeKeys.some(k => f.places.includes(k)))
        && (skip === 'origin' || !origins.length || origins.includes(originKey(r)))
        && inPeriod(r.ev, f.from, f.to)
        && (!q || matchesQuery(r.search, q))
        && (!f.hiddenOnly || r.hide !== 'none'));
}

/**
 * Chips with counts: kinds in the catalogue's order, or the local detail's places by count; spec 171 §1 `origin` (a
 * place's detail, the select "Origin"): the place's own history, its regions in the place's order, the records —
 * `site` gives the payload, the place and the language for the order and the labels.
 */
export function detailFacets(rows: readonly DetailEvent[], f: DetailFilter, by: 'kinds' | 'places' | 'origin', names: ManageNames,
    site?: { p: HistoryPayload; key: string; lang: Language }): { key: string; label: string; count: number }[] {
    if (by === 'origin') {
        const pool = filterDetailEvents(rows, f, 'origin');
        const counts = new Map<string, number>();
        for (const r of pool) counts.set(originKey(r), (counts.get(originKey(r)) ?? 0) + 1);
        for (const k of f.origins ?? []) if (!counts.has(k)) counts.set(k, 0);
        const s = getStringsForLang(site?.lang ?? 'en').history;
        const order = ['place', ...(site?.p.places[site.key]?.regions ?? []).map(r => `region:${r.id}`)];
        const rank = (k: string): number => k === 'local' ? Number.MAX_SAFE_INTEGER : order.includes(k) ? order.indexOf(k) : order.length;
        const label = (k: string): string => {
            if (k === 'place') return s.originPlace;
            if (k === 'local') return s.originLocal;
            const id = k.slice('region:'.length);
            return s.originRegion(regionName(site?.p.regions?.[id] ?? rows.find(r => r.regionId === id)?.ev.region ?? { id }, site?.lang ?? 'en'));
        };
        return [...counts.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
            .map(k => ({ key: k, label: label(k), count: counts.get(k)! }));
    }
    const pool = filterDetailEvents(rows, f, by);
    const counts = new Map<string, number>();
    for (const r of pool) {
        const keys = by === 'kinds' ? [r.ev.kind] : r.placeKeys;
        for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    // A chosen chip stays even when the rest of the filter leaves none of it.
    for (const k of by === 'kinds' ? f.kinds : f.places) if (!counts.has(k)) counts.set(k, 0);
    const keys = [...counts.keys()];
    if (by === 'kinds') {
        const order = HISTORY_KINDS as readonly string[];
        keys.sort((a, b) => order.indexOf(a) - order.indexOf(b));
    } else {
        const collator = new Intl.Collator();
        keys.sort((a, b) => (counts.get(b)! - counts.get(a)!) || collator.compare(names.place(a), names.place(b)));
    }
    return keys.map(k => ({ key: k, label: by === 'kinds' ? k : names.place(k), count: counts.get(k)! }));
}

/** "1800–1899" for the century of a year. */
export function centuryLabel(c: number): string {
    return `${c * 100}–${c * 100 + 99}`;
}

export function centuryOf(year: number): number {
    return Math.floor(year / 100);
}

/** The centuries the events fall in (oldest first): the period choices. */
export function detailCenturies(rows: readonly DetailEvent[]): number[] {
    return [...new Set(rows.map(r => centuryOf(r.ev.from)))].sort((a, b) => a - b);
}

export interface CenturyGroup {
    century: number;
    label: string;
    rows: DetailEvent[];
    /** Unfolded unless the viewer folded it (or, above 40 events, all but the largest). */
    open: boolean;
}

/** Folding above this many events (§2.3). */
export const CENTURY_FOLD_ABOVE = 40;

/**
 * The list by centuries (§2.3). Above 40 events only the most numerous
 * century is unfolded; `toggled` holds the centuries the viewer flipped.
 */
export function centuryGroups(rows: readonly DetailEvent[], toggled: ReadonlySet<number> = new Set()): CenturyGroup[] {
    const by = new Map<number, DetailEvent[]>();
    for (const r of rows) {
        const c = centuryOf(r.ev.from);
        const list = by.get(c);
        if (list) list.push(r); else by.set(c, [r]);
    }
    const centuries = [...by.keys()].sort((a, b) => a - b);
    let largest = centuries[0];
    for (const c of centuries) if (by.get(c)!.length > by.get(largest)!.length) largest = c;
    const fold = rows.length > CENTURY_FOLD_ABOVE;
    return centuries.map(c => {
        const byDefault = !fold || c === largest;
        return { century: c, label: centuryLabel(c), rows: by.get(c)!, open: toggled.has(c) ? !byDefault : byDefault };
    });
}

// ─── Who sees an event (§2.2, the card layer's computation) ─────────────────

export interface AudienceEntry {
    personId: string;
    /** The tree's spelling of the place the event reaches the person through. */
    place: string;
    /** The payload's key of that place. */
    placeKey: string;
}

export interface EventAudience {
    /** Persons whose card shows the event now. */
    sees: AudienceEntry[];
    /** Persons whose card would show it but a hiding keeps it off. */
    hidden: AudienceEntry[];
}

/**
 * Who sees each event on a card: every person of the tree through
 * `computePersonHistory`, so the numbers are the card layer's.
 */
export function historyAudience(data: StromData, p: HistoryPayload, lang: Language, env: PersonHistoryEnv = {}): Map<string, EventAudience> {
    const out = new Map<string, EventAudience>();
    const get = (id: string) => {
        let a = out.get(id);
        if (!a) { a = { sees: [], hidden: [] }; out.set(id, a); }
        return a;
    };
    if (!p.events.length) return out;
    for (const personId of Object.keys(data.persons)) {
        const h = computePersonHistory(data, personId, p, lang, env);
        for (const i of h.items) get(i.ev.id).sees.push({ personId, place: i.place, placeKey: i.placeKey });
        for (const i of h.hidden) get(i.ev.id).hidden.push({ personId, place: i.place, placeKey: i.placeKey });
    }
    return out;
}

/** The places where someone sees the event, most persons first (Hide at a place ›). */
export function audiencePlaces(a: EventAudience | undefined, names: ManageNames): { key: string; name: string; persons: number }[] {
    const by = new Map<string, number>();
    for (const e of a?.sees ?? []) by.set(e.placeKey, (by.get(e.placeKey) ?? 0) + 1);
    const collator = new Intl.Collator();
    return [...by.entries()]
        .map(([key, persons]) => ({ key, name: names.place(key), persons }))
        .sort((x, y) => y.persons - x.persons || collator.compare(x.name, y.name));
}
