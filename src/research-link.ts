/**
 * Opening a research from Strom Research (the command-line research tool) —
 * the pure, testable half: recognising its GEDCOM header, deciding whether an
 * open creates a tree, updates one or has to ask, keeping person ids stable
 * across updates, and accepting bridge addresses on this computer only.
 *
 * The UI half (file handler, ?import-url, drag & drop, the live bridge) lives
 * in src/ui/research-ui.ts. Nothing here touches the DOM or storage.
 */

import { runToEnd } from './steps.js';
import { ownStringsSteps } from './own-strings.js';
import { lineNamesWithout } from './lineage.js';
import { MERGED_MOST, type MergedPerson } from './merged-persons.js';
import { listsFollowingFiles } from './ged-lists.js';
import { keepPersonListData } from './person-lists-data.js';
import { keepTreeRecords, keepTreeState } from './tree-state.js';
import { StromData, Person, PersonId, PartnershipId, Partnership, ResearchLink, Source, PlaceRecordBy, LifeEvent, EventRoleAt, PortraitSource, Attachment, MediaPlace, HouseId } from './types.js';
import { isPrimaryName } from './model-values.js';
import { APP_VERSION } from './version.js';
import { allMedia, isPersonPlace, mediaCounter, mediaPersonIds, personMediaIndex, placePersonId, samePlace } from './media.js';
import { eventIsShareable, eventValueIsOnTag } from './events.js';
import { SUPPORTED_LANGUAGES, getStringsForLang } from './strings.js';
import { withoutConvertedStandIns, isPurePlaceholder } from './single-parent.js';
import { carryOverTreeDecisions, withRejectionDetails } from './quality-dismiss.js';
import { keepPlaceOrigins, placesWithoutMeta, isPlaceRecordId, cleanCoords } from './place-records.js';
import { PhoneSummary, sanitizePhoneSummary } from './phone.js';
import { ReadAccepts, LiveRead, READ_FEATURE, sanitizeReadAccepts, sanitizeReads } from './research-read.js';
import { readAgainSaid, waitingProposalsSaid, type ReadSourceProposal, type ReadSourceState } from './research-read-task.js';
import { READ_CHOICES_NOW_FEATURE, READ_CHOOSE_FEATURE, effortId, modelId } from './read-choices.js';
import { RUN_CHOOSE_FEATURE, sanitizeRunChoices, type RunChoices } from './run-choices.js';
import { SECOND_READER_FEATURE, sanitizeSecondReader, type SecondReader } from './second-reader.js';
import { verifyStatusSaid, type LiveVerifyStatus } from './research-verify.js';
import { parseHealthStatus, type HealthStatus } from './research-health-ai.js';
import { researchPersonRef, researchFamilyRef, personResearchRef, familyResearchRef, confirmationEdits, withVerifyAsLoaded } from './verify.js';
import { withoutHandedFrom } from './handed-from.js';
import { withOriginsAsLoaded } from './import-origin.js';
import { TASKS_AUDIT_FEATURE, sanitizeWaitingAudit, type WaitingAudit } from './research-audit.js';
import { HISTORY_KINDS, isHistoryKind, parseHistoryKindList, parseHistoryTaskLink, type HistoryKind, type HistoryTaskLink } from './history.js';
import { sourcePlaceKey } from './source-location.js';
import { isImageValue, isPoolRef } from './image-ref.js';
import { pooledImageToken } from './image-meta.js';
import { sameImageSync, imageFinder } from './image-equal.js';
import { isPendingImageUrl } from './research-image-refs.js';
import { toldKind, type FilesTold } from './files-told.js';
import { clipText, graphemes } from './text-clip.js';
import type { DeviceClient } from './device-client.js';
import { tidyNameFormKinds } from './name-forms.js';
import { ARCHIVES_FEATURE, sanitizeArchivesStatus, type LiveArchives } from './research-archives.js';
import { sanitizeByHand, type WaitingByHand } from './source-route.js';
import { HANDOVER_FEATURE, sanitizeHandoverAsk, sanitizeHandoverLogAccept, sanitizeLiveHandover, type HandoverAsk, type HandoverLogAccept, type LiveHandover } from './task-handover.js';
import { DIRECTIONS_SUGGEST_FEATURE, sanitizeSuggest, type LiveSuggest } from './research-suggest.js';

/** `1 SOUR` value that marks a file written by Strom Research. */
export const STROM_RESEARCH_SOURCE = 'STROM_RESEARCH';
/** Header tag carrying the research tree's UUID: `1 _STROM_TREE <uuid>`. */
export const STROM_TREE_TAG = '_STROM_TREE';
/** Header tag carrying the research commit the file was written from. */
export const STROM_HEAD_TAG = '_STROM_HEAD';
/** Header tag listing the strom-research:// links this computer handles. */
export const STROM_LINKS_TAG = '_STROM_LINKS';

/** The research's link scheme: the main install's (a second install, e.g. the beta beside production, names its own). */
export const DEFAULT_RESEARCH_SCHEME = 'strom-research';

/**
 * The link scheme a research names (`/status.linkScheme`, `2 _SCHEME` under
 * `1 _STROM_LINKS`): `strom-research` or `strom-research-<suffix>` (a-z, 0-9,
 * '-'); anything else is the default — a bad status never makes the app hand
 * over another kind of address.
 */
export function researchLinkScheme(value: unknown): string {
    if (typeof value !== 'string') return DEFAULT_RESEARCH_SCHEME;
    const v = value.trim();
    return /^strom-research(-[a-z0-9-]{1,32})?$/.test(v) ? v : DEFAULT_RESEARCH_SCHEME;
}

/** Actions of the strom-research:// scheme the app knows how to use. */
export const RESEARCH_LINK_ACTIONS = [
    'send', 'excerpt', 'app', 'open', 'chat', 'task', 'review', 'research',
    'new', 'update', 'sessions', 'conflict', 'story', 'sync-undo', 'setup', 'live',
    'direction', 'finish', 'media', 'archive', 'seal', 'experiment', 'history', 'fixes', 'doctor', 'places',
    'history-kinds', 'history-align', 'hypothesis', 'hypotheses', 'work', 'book', 'house', 'runs', 'ask', 'handover',
] as const;
export type ResearchLinkAction = typeof RESEARCH_LINK_ACTIONS[number];

/**
 * What an action of the research carries in the app, by what its link does there:
 * - `none`: nothing opens a terminal (the app, the research's bridge, the system's viewer,
 *   the app's own window filled by the research) — no mark;
 * - `terminal`: the research's terminal opens and asks or shows (writing tasks, a confirmation,
 *   an estimate before anything is paid) — the terminal mark;
 * - `agent`: the terminal opens for an agent's work (a conversation, a session started on a yes,
 *   paid by the agent's subscription) — the AI badge and the terminal mark.
 * No other mark (no ◆, no ↗) goes with these actions; ↗ stays for the web in a new window.
 */
export type ResearchActionMark = 'none' | 'terminal' | 'agent';
export const RESEARCH_ACTION_MARKS: readonly ResearchActionMark[] = ['none', 'terminal', 'agent'];

/** The mark of each link by its action alone; `researchLinkMark` refines it by what is asked (`do=`). */
export const RESEARCH_LINK_MARKS: Readonly<Record<ResearchLinkAction, ResearchActionMark>> = {
    // The research answers without a terminal: an excerpt or an original in the system's viewer,
    // the tree into the app (as it is now, or followed live).
    excerpt: 'none', media: 'none', app: 'none', live: 'none',
    // A book's folder in the shared inbox opens in the system's file manager (spec 105, V7): no terminal.
    book: 'none',
    // Its terminal: shows, asks, writes tasks for later; nothing is paid on the click.
    send: 'terminal', open: 'terminal', task: 'terminal', review: 'terminal', research: 'terminal',
    new: 'terminal', update: 'terminal', sessions: 'terminal', conflict: 'terminal', story: 'terminal',
    'sync-undo': 'terminal', setup: 'terminal', direction: 'terminal', finish: 'terminal', archive: 'terminal',
    seal: 'terminal', experiment: 'terminal', fixes: 'terminal', doctor: 'terminal',
    'history-kinds': 'terminal', 'history-align': 'terminal',
    // A hypothesis decided (or its decision changed) by a person there; who decides them, confirmed there.
    hypothesis: 'terminal', hypotheses: 'terminal',
    // More runs at once: the terminal says what it means and a person confirms it, no agent starts.
    runs: 'terminal',
    // A task of another research opened (spec 201): the terminal asks for its file and says what it holds, no agent starts.
    handover: 'terminal',
    // The agent's work: a conversation, or a session the terminal starts with its estimate.
    chat: 'agent', history: 'agent', places: 'agent',
    // Work on the queue (spec 052 §5): the terminal shows what runs and starts the agent's sessions on a yes;
    // "Process now" after a try of the verification (`do=tasks&task=`, spec 065 K7.2) the same.
    work: 'agent',
    // A house's history (spec 030 §2.10): asked for, the terminal says the estimate and the agent works at once on a
    // yes; talking a house over (`do=chat`, spec 145 T2) the agent's chat on a yes; taking one's own research over
    // (`do=import`) only asks for its files there — `researchLinkMark` refines it.
    house: 'agent',
    // A question about Strom itself (spec 099): the agent answers in the terminal, only advises and changes nothing.
    ask: 'agent',
};

/** What a link asks of the research besides its action (the `do=` of a task, a conflict, an experiment, a fix). */
export interface ResearchLinkMarkParams {
    taskDo?: string;
    conflictDo?: string;
    experimentDo?: string;
    fixDo?: string;
    /** `fixes`: the fix's own word that its agent reads again and costs (`paid` in the bridge's list; not in the link). */
    fixPaid?: boolean;
    houseDo?: string;
}

/** The mark of an action of the research, by its link (see `ResearchActionMark`). */
export function researchLinkMark(action: ResearchLinkAction, p: ResearchLinkMarkParams = {}): ResearchActionMark {
    const own = computerLinkMark(action, p);
    // A device of the home network (spec 094 §6): what it draws goes through the bridge, never a terminal — except
    // the agent's work, which the gateway starts in the research's terminal on the computer (K3.15, `agent.start`):
    // the same mark as on the computer.
    if (deviceState) {
        if (own === 'agent') return deviceState.actions.includes(DEVICE_AGENT_START) ? 'agent' : 'none';
        // A review, a new direction, a free fix, a session ended: the terminal opens on the computer (spec 157 K3.2).
        return own === 'terminal' && deviceTerminalLink(action) ? 'terminal' : 'none';
    }
    return own;
}

/** The mark of a link as the app on the computer with the research draws it. */
function computerLinkMark(action: ResearchLinkAction, p: ResearchLinkMarkParams): ResearchActionMark {
    // A conversation about a task or a conflict is the agent's; an experiment switched off goes at once.
    if (action === 'task' && p.taskDo === 'chat') return 'agent';
    if (action === 'conflict' && p.conflictDo === 'agent') return 'agent';
    if (action === 'experiment' && p.experimentDo === 'off') return 'none';
    // A fix whose agent reads again (paid) starts its work in the terminal on a yes; its undo does not.
    if (action === 'fixes' && p.fixPaid && p.fixDo !== 'undo') return 'agent';
    // Taking one's own research of a house over: the terminal asks for the files, no agent works on the click.
    if (action === 'house' && p.houseDo === 'import') return 'terminal';
    return RESEARCH_LINK_MARKS[action];
}

/**
 * Actions asked through the research's bridge, no link and no terminal (spec 065): verify a fact,
 * a person or the tree (an AI agent works on them in the research's background), confirm a fact
 * from the scan or take it back, stop the verification not yet begun, split the older sources'
 * locations into fields and undo that split (spec 075 §5, no agent: the research's code), stop one
 * run and set the most runs at once (spec 126 U10, `run.stop`, `run.limit`).
 */
export const RESEARCH_BRIDGE_ACTIONS = ['verify', 'verify-bulk', 'fact-confirm', 'verify-stop', 'sources-split', 'material-sort',
    'run-stop', 'run-limit', 'house-story', 'house-picture', 'house-manual', 'handover-review', 'house-locate', 'house-request-many', 'house-request', 'house-next',
    'house-family-check', 'house-family-find', 'house-family-find-plain', 'house-extend', 'house-reread', 'house-reread-settle', 'house-family-reject', 'house-resident-link', 'house-portrait', 'health-run', 'health-stop', 'audit-decide', 'run-finish', 'queue-state',
    'places-queue', 'places-check', 'places-unqueue', 'agent-task', 'agent-task-undo', 'agent-task-changes',
    'conflict-decide', 'hypothesis-decide', 'decide-bulk', 'here-pair', 'waiting-check', 'conflict-claim', 'conflict-apply',
    'photo-regions', 'photo-regions-find', 'photo-regions-find-many', 'list-task', 'list-describe',
    'review-decide', 'review-run', 'hypothesis-move', 'house-regions', 'house-sources'] as const;
export type ResearchBridgeAction = typeof RESEARCH_BRIDGE_ACTIONS[number];

/**
 * What an action asked through the bridge carries: `none` (nothing), or `bridgeAgent` — an AI
 * agent works without a terminal: the AI badge alone (Milan, 2 Nov 2026).
 */
export type ResearchBridgeMark = 'none' | 'bridgeAgent';

/** The mark of each action asked through the bridge (`researchBridgeActionLabel` draws it). */
export const RESEARCH_BRIDGE_MARKS: Readonly<Record<ResearchBridgeAction, ResearchBridgeMark>> = {
    verify: 'bridgeAgent', 'verify-bulk': 'bridgeAgent',
    // spec 209 K5.2: the sources of regions looked for by the agent; only tasks in the queue, no terminal.
    'house-regions': 'bridgeAgent',
    // spec 210: the list of a region's sources read and changed by a person; no task, no agent.
    'house-sources': 'none',
    'fact-confirm': 'none', 'verify-stop': 'none', 'sources-split': 'none',
    // The agent proposes titles, dates and links for files in the research's background (spec 102 §13).
    'material-sort': 'bridgeAgent',
    // spec 126 U10: stop one run (it finishes its task, its window closes) and the most runs at once — no terminal, no new agent.
    'run-stop': 'none', 'run-limit': 'none',
    // spec 145 T4: the agent writes a house's story; its task goes on top of the queue, no terminal.
    'house-story': 'bridgeAgent',
    // spec 145 T14 §9: taking over a house's picture is the research's agent's task, asked through the bridge.
    'house-picture': 'bridgeAgent',
    // spec 145 T15 §5: a task for a person alone (a snapshot of a street panorama) – the research makes it waiting, no
    // agent and no terminal: no mark.
    'house-manual': 'none',
    // spec 201 §6: the agent looks at a result being accepted and only proposes – over the bridge, no terminal.
    'handover-review': 'bridgeAgent',
    // spec 145 T18: a town's houses looked up on the map, their histories asked for (the Houses window's town ⋯) – the
    // agent's tasks through the bridge, no terminal (the history of one house asked with the setting off goes through
    // the terminal: `house` with `do=search`).
    'house-locate': 'bridgeAgent', 'house-request-many': 'bridgeAgent',
    // spec 145 T31 §3.1: one house's research asked over the bridge (the setting on) and "Research now" (its queued task
    // moved up) – the agent's work, no terminal: the AI badge.
    'house-request': 'bridgeAgent', 'house-next': 'bridgeAgent',
    // spec 145 T34, T35: a house's family checked, its family found with their checks, its history one holder further
    // (`POST /houses/family`, `/houses/extend`) – the agent's tasks in the queue, no terminal: the AI badge. The family
    // found without checks (`check: false`, the research's own search), a hypothesis of a house rejected (the usual
    // decision of a hypothesis) and a row linked to a person of the tree (`POST /houses/resident`) carry nothing.
    'house-family-check': 'bridgeAgent', 'house-family-find': 'bridgeAgent', 'house-extend': 'bridgeAgent',
    'house-family-find-plain': 'none', 'house-family-reject': 'none', 'house-resident-link': 'none',
    // spec 208 K2.4, K2.5: a contradiction's source read again for the years given (`POST /houses/reread`) is a task of
    // the agent in the queue; the contradiction settled, or that taken back, is a person's own word.
    'house-reread': 'bridgeAgent', 'house-reread-settle': 'none',
    // spec 145 T38: a house's picture chosen by hand, for the person's other devices: no agent and no terminal.
    'house-portrait': 'none',
    // spec 091 §2, Q2: the AI checks of the tree check, a task first in the queue (no terminal); stopping one and
    // the person's decision on a finding (accepted: a task in the queue, nothing done yet) carry nothing.
    'health-run': 'bridgeAgent', 'health-stop': 'none', 'audit-decide': 'none',
    // spec 157 K3.3: a run ended now (the agent writes what it found, its task waits); K1.4: a task parked, dropped
    // or woken through the bridge — no terminal, no new agent.
    'run-finish': 'none', 'queue-state': 'none',
    // DEV mista-dohledani §4: places queued for the research to look up or to check — the agent's work, no terminal
    // (as the house's story); taking one out of the queue carries nothing.
    'places-queue': 'bridgeAgent', 'places-check': 'bridgeAgent', 'places-unqueue': 'none',
    // spec 173 U4: a task with the person's own instruction goes forward in the queue (the agent's work, no terminal);
    // undoing its changes and their overview carry nothing.
    'agent-task': 'bridgeAgent', 'agent-task-undo': 'none', 'agent-task-changes': 'none',
    // spec 174 U4: a conflict or a hypothesis decided in the app (Send, Decide for several, Change the hypothesis, Leave
    // open) goes sealed through the bridge; "Pair and send" pairs this page through it (the code in the research's
    // window, no terminal; D2) — nothing carries a mark.
    'conflict-decide': 'none', 'hypothesis-decide': 'none', 'decide-bulk': 'none', 'here-pair': 'none',
    // spec 175 K1: a check of a site answered in the app (works / only to view / does not work) goes sealed through the
    // bridge, or through a device's gateway — no terminal, no agent starts.
    'waiting-check': 'none',
    // spec 177 U4: a conflict of the sources decided in the app (a claim or a conclusion, with a reason) goes sealed
    // through the bridge or a device's gateway — no terminal, no agent starts.
    'conflict-claim': 'none',
    // spec 196 K1.2: the person's fact corrected after a decided conflict goes through the bridge (or a device's
    // gateway) — no terminal, no agent starts.
    'conflict-apply': 'none',
    // spec 188: frames on a photo of the research written by a person (marked, named, confirmed, dropped, deleted) carry
    // nothing; "Find people and houses" on one photo (§5) or on many (§10) is the agent's work without a terminal.
    'photo-regions': 'none', 'photo-regions-find': 'bridgeAgent', 'photo-regions-find-many': 'bridgeAgent',
    // spec 190: a list made or added to from a brief in words (`POST /lists/task`), and a list's description written
    // by the agent (§8, later) — the agent's work through the bridge, no terminal: the AI badge alone.
    'list-task': 'bridgeAgent', 'list-describe': 'bridgeAgent',
    // spec 194 U4: tasks to look at again kept, dropped or taken as proposed (and undone) carry nothing; the agent's
    // run over them is the agent's work through the bridge (a task first in the queue, as the tree check's AI);
    // a child moved after a hypothesis decided goes sealed as the decision itself.
    'review-decide': 'none', 'review-run': 'bridgeAgent', 'hypothesis-move': 'none',
};

/**
 * The mark of a ready link (one the research's bridge handed over): its action and `do=` read
 * from the URL; null for anything that is not a known strom-research link.
 */
export function researchUrlMark(url: string): ResearchActionMark | null {
    const m = /^strom-research(?:-[a-z0-9-]{1,32})?:\/\/([a-z-]+)(?:\?(.*))?$/.exec(url.trim());
    if (!m || !(RESEARCH_LINK_ACTIONS as readonly string[]).includes(m[1])) return null;
    const action = m[1] as ResearchLinkAction;
    const what = new URLSearchParams(m[2] ?? '').get('do') ?? undefined;
    return researchLinkMark(action, { taskDo: what, conflictDo: what, experimentDo: what, fixDo: what, houseDo: what });
}

/**
 * The mark of an action asked through the bridge: its own (RESEARCH_BRIDGE_MARKS); on a device (spec 094 §6) none,
 * unless the gateway lets it ask the bridge's actions with an agent (K3.15, `agent.bridge`): then its own too.
 */
export function researchBridgeMark(action: ResearchBridgeAction): ResearchBridgeMark {
    return deviceState && !deviceState.actions.includes(DEVICE_AGENT_BRIDGE) ? 'none' : RESEARCH_BRIDGE_MARKS[action];
}

// ==================== A DEVICE OF THE HOME NETWORK (spec 094 P3) ====================

/**
 * The device action (`status.device.actions`) by which the gateway lets a device start the agent's work in the
 * research's terminal on the computer (`POST device/agent {link}`, spec 094 K3.15): only a research where an agent
 * works (not an archive, not one waiting for the agent).
 */
export const DEVICE_AGENT_START = 'agent.start';
/** The device action by which the gateway lets a device ask the bridge's actions where an agent works without a terminal (K3.15). */
export const DEVICE_AGENT_BRIDGE = 'agent.bridge';
/** The feature of `/status` (only with the devices on) saying the gateway knows `device/agent` (K3.15). */
export const DEVICE_AGENT_FEATURE = 'device.agent';

/**
 * The app opened from the research's gateway on another device and paired
 * (spec 094 P3): where it is (`origin`), the trees the pairing opens, the
 * computer's name to show, and the device actions its status announced
 * (`status.device.actions`). null: not a device — the app as always.
 */
export interface ResearchDeviceState {
    origin: string;
    trees: readonly string[];
    computer: string;
    actions: readonly string[];
    /** How many other devices are connected now (`status.device.others`, spec 094 §9); absent: not said. */
    others?: number;
    /** The research's features its status announced (`/status.features`; spec 157: `device.houses`…); absent: not read yet. */
    features?: readonly string[];
}

let deviceState: ResearchDeviceState | null = null;
/** A page of the research's gateway, its device mode not yet confirmed or turned down (spec 094 P3). */
let devicePage = false;

/** The page may be a device of the gateway (true at start), or turned out not to be one (false). */
export function setResearchDevicePage(on: boolean): void {
    devicePage = on;
}

/** A page of the research's gateway (a device): never the research's own computer, even before it is confirmed. */
export function researchDevicePage(): boolean {
    return devicePage || deviceState !== null;
}

/** The device mode confirmed and paired (or left: null). */
export function setResearchDeviceState(next: ResearchDeviceState | null): void {
    deviceState = next ? { origin: next.origin, trees: [...next.trees], computer: next.computer, actions: [...next.actions],
        ...(next.features ? { features: [...next.features] } : {}) } : null;
    if (!next) refusedOnDevice.clear();
}

/**
 * The device actions a status announced (`status.device.actions`), kept with the device's state, how many
 * other devices it says are connected now (`status.device.others`; a status without it: not known), and the
 * research's features of the same status (`/status.features`, spec 157: what the gateway carries besides the
 * actions — `device.houses`; a status without them keeps those read before).
 */
export function noteResearchDeviceActions(actions: unknown, others?: unknown, features?: unknown): void {
    if (!deviceState || !Array.isArray(actions)) return;
    const n = typeof others === 'number' && Number.isFinite(others) && others >= 0 ? Math.min(999, Math.floor(others)) : null;
    const { others: _was, features: had, ...rest } = deviceState;
    const f = Array.isArray(features) ? features.filter((a): a is string => typeof a === 'string' && a.length <= 64).slice(0, 1000) : had;
    deviceState = { ...rest, actions: actions.filter((a): a is string => typeof a === 'string'),
        ...(n !== null ? { others: n } : {}), ...(f ? { features: f } : {}) };
}

/** The trees the pairing opens now (the gateway said others than before, `device-trees.ts`). */
export function setResearchDeviceTrees(trees: readonly string[]): void {
    if (deviceState) deviceState = { ...deviceState, trees: [...trees] };
}

/** The device's state, or null outside the device mode. */
export function researchDeviceState(): ResearchDeviceState | null {
    return deviceState;
}

/** The path under the device's own origin that stands for a tree's bridge (no token: the tunnel carries the key). */
export const DEVICE_BRIDGE_PATH = '/__device/';

/** The bridge of a tree reached through the gateway: `<origin>/__device/<tree>` (the origin: the device's own). */
export function deviceBridgeBase(treeId: string, origin: string = deviceState?.origin ?? ''): string {
    return `${origin.replace(/\/+$/, '')}${DEVICE_BRIDGE_PATH}${encodeURIComponent(treeId)}`;
}

/** How long a file sent from a device may take at least: another file of the device goes first (429, its turn awaited), a cut goes on. */
const DEVICE_FILE_MIN_MS = 10 * 60_000;

/**
 * How long a file's `PUT` may take: `ms` on the computer; through the gateway longer, as the device's own way waits
 * for its turn and goes on after a cut (every request of it has its own limit) — here only a last stop.
 */
export function bridgeFileTimeoutMs(url: string, ms: number): number {
    return parseDeviceBridge(url) ? Math.max(DEVICE_FILE_MIN_MS, ms * 10) : ms;
}

/**
 * A URL of a tree's bridge through the gateway: the tree and the bridge's path
 * after it (`status`, `media/<sha>?thumb=1`). Only in the device mode and at
 * the device's own origin; anything else is null.
 */
export function parseDeviceBridge(raw: unknown): { treeId: string; base: string; path: string } | null {
    if (!deviceState || typeof raw !== 'string' || raw.length > 4096) return null;
    let url: URL;
    try {
        url = new URL(raw, deviceState.origin);
    } catch {
        return null;
    }
    if (url.origin !== deviceState.origin || url.username || url.password || !url.pathname.startsWith(DEVICE_BRIDGE_PATH)) return null;
    const rest = url.pathname.slice(DEVICE_BRIDGE_PATH.length);
    const slash = rest.indexOf('/');
    let treeId: string;
    try {
        treeId = decodeURIComponent(slash < 0 ? rest : rest.slice(0, slash));
    } catch {
        return null;
    }
    if (!treeId) return null;
    return { treeId, base: deviceBridgeBase(treeId), path: (slash < 0 ? '' : rest.slice(slash + 1)) + url.search };
}

/**
 * What a device may do besides the actions of the scheme and of the bridge
 * (spec 094 §6): undo this one send, answer what waits, read a document with
 * the agent, the devices, the research tools, the tree's settings in the
 * research, a newer version loaded, a new direction or the agent's work on one,
 * a conflict left to the agent.
 */
export type ResearchDeviceExtra = 'sync-undo-this' | 'waiting-answer' | 'read-document' | 'read-again' | 'devices' | 'research-tools'
    | 'tree-settings' | 'load-version' | 'direction-new' | 'direction-work' | 'conflict-agent'
    // One write each, so a refusal hides only it (spec 157 K2.3): a file or a book's images answering what waits, a
    // research's file taken over or one's own kept, a finding of the tree check fixed from What waits; the houses read,
    // a house's history asked for, a house confirmed, a memory or files given a house, the houses' history by itself;
    // a book's file set aside answered, a branch outside the lines and the tree outside them, a place's history looked up.
    | 'waiting-file' | 'waiting-import' | 'waiting-fix' | 'houses-read' | 'house-request' | 'house-confirm' | 'house-material'
    | 'houses-auto' | 'book-aside' | 'branch-mode' | 'offline-tree' | 'history-place'
    // Each its own name at the gateway (spec 157 K3.2, K3.8): the things deleted in the app earlier (W-D), the people
    // missing from a file sent (W-N…), a suggested direction closed or brought back, a story approved or left as it
    // is, a hypothesis opened again, a support, an objection or a new variant of one; the books' fixes of the
    // research's settings, the computer's.
    | 'waiting-deleted' | 'waiting-missing' | 'direction-suggest' | 'story-approve' | 'hypothesis-reopen' | 'hypothesis-argue' | 'books-fix'
    // The history of places (spec 171 O-B): a region's or a place's search planned (the agent's paid work), the
    // tree's way of searching (by itself / only what is planned), the places' history turned on by itself.
    | 'history-plan' | 'history-mode' | 'history-places-self'
    // A file of the tree sent to the research straight (`PUT media`, not a task's): originals, a document's pages.
    | 'media-send'
    // The person's answer changed or taken back until the agent takes it up (spec 185, `POST tasks/<T…>/answer`).
    | 'waiting-answer-edit'
    // The whole text of an answer read to change it (`GET tasks/<T…>/answer`, a read the gateway lets through only with
    // `waiting.answer.whole` in `device.actions`, 1219).
    | 'waiting-answer-whole'
    // spec 145 T15 §3: the research's setting "for private use: also pictures without a free licence".
    | 'settings-pictures'
    // spec 206 §7: the archives read, an archive's way and the common choice made stricter, a signature taken back;
    // asking for a signature is a person's at the computer, never a device's.
    | 'archives-read' | 'archives-route' | 'archives-common' | 'archives-revoke' | 'archives-sign';

export type ResearchDeviceAction = ResearchLinkAction | ResearchBridgeAction | ResearchDeviceExtra;

/**
 * §6 of spec 094: true — the device does it through the bridge, without a mark;
 * a device action of the gateway or a feature of the research's status (spec 157: `device.houses`) — only when
 * the status announced it; several — only when it announced each; false — only on the computer with the
 * research (not drawn on a device).
 */
type DeviceRule = boolean | string | readonly string[];

/** The feature of `/status` (only with the devices on) saying the gateway carries the houses (spec 157 K1.1–K1.3). */
export const DEVICE_HOUSES_FEATURE = 'device.houses';

/**
 * A file sent from a device by its own way (`PUT device/media`, sealed blocks; spec 157 K3.1), each name in
 * `/status.device.actions`: to what waits, a person's, a couple's or a source's original, the pages of a document to
 * read. A research that names none keeps the file on the computer.
 */
export const DEVICE_MEDIA_TASK = 'media.task';
export const DEVICE_MEDIA_PERSON = 'media.person';
export const DEVICE_MEDIA_READ = 'media.read';

/** A write sent twice under one key is done once (`X-Strom-Ask`, spec 157): the gateway names it. */
export const DEVICE_ASK = 'ask';

/** The rules named by a feature of the research's `/status`; any other name only by `/status.device.actions` (K3.8). */
const DEVICE_RULE_FEATURES: ReadonlySet<string> = new Set([DEVICE_HOUSES_FEATURE, 'archives.device']);

/**
 * Links whose terminal the gateway opens on the computer besides the agent's own (spec 157 K3.2), each by its name in
 * `/status.device.actions`: a person's new direction, a review, a free fix and a fix undone, a session or a run ended.
 */
const DEVICE_TERMINAL_LINKS: Readonly<Partial<Record<ResearchLinkAction, string>>> = {
    research: 'link.research', review: 'link.review', fixes: 'link.fixes', finish: 'link.finish',
};

const DEVICE_ALLOWS: Readonly<Record<ResearchDeviceAction, DeviceRule>> = {
    // The tree's own things through the bridge: changes sent, an excerpt or an original, the tree, a book's files.
    send: true, excerpt: true, media: true, app: true, live: true, book: true,
    // A direction paused, ended, resumed or moved (its state through the bridge).
    direction: true,
    // Decided through the gateway's own paths, when it says so.
    conflict: 'conflict.decide', hypothesis: 'hypothesis.decide', hypotheses: 'hypothesis.decide', 'sync-undo-this': 'sync.undo',
    // Asked through the bridge without an agent.
    'fact-confirm': true, 'verify-stop': true, 'sources-split': true, 'run-stop': true, 'waiting-answer': true,
    // spec 157 (each drawn only with its feature: `run.finish`, `queue.state`): a run ended now, a task parked, dropped, woken.
    'run-finish': true, 'queue-state': true,
    // The houses through the gateway (spec 157 K1.1–K1.3): read, asked for, confirmed, given a memory or files, their
    // story asked of the agent; the history of a house searched for and a conversation about it the agent's in the
    // terminal (K3.15; a research of one's own taken over from files stays the computer's: `researchDeviceLinkAllows`).
    'houses-read': DEVICE_HOUSES_FEATURE, 'house-request': DEVICE_HOUSES_FEATURE, 'house-confirm': DEVICE_HOUSES_FEATURE,
    'house-material': DEVICE_HOUSES_FEATURE, 'house-story': DEVICE_HOUSES_FEATURE, 'house-picture': DEVICE_HOUSES_FEATURE, house: [DEVICE_AGENT_START, DEVICE_HOUSES_FEATURE],
    // spec 145 T15 (V4): a person's task of a panorama snapshot goes through the gateway (no agent); the setting of
    // private pictures is the computer's (a device reads it).
    'house-manual': DEVICE_HOUSES_FEATURE, 'settings-pictures': false,
    // spec 145 T18: a town's houses looked up on the map, their histories asked for: through the gateway as a story.
    'house-locate': DEVICE_HOUSES_FEATURE, 'house-request-many': DEVICE_HOUSES_FEATURE,
    // spec 145 T31 §3.1: "Research now" is a request of the house alone (`POST /houses/request`), as `house-request`.
    'house-next': DEVICE_HOUSES_FEATURE,
    // spec 145 T34, T35 (V20): `houses/family`, `houses/extend` and `houses/resident` go through the gateway as
    // `houses/request`; a hypothesis of a house rejected is a hypothesis decided.
    'house-family-check': DEVICE_HOUSES_FEATURE, 'house-family-find': DEVICE_HOUSES_FEATURE, 'house-family-find-plain': DEVICE_HOUSES_FEATURE,
    'house-extend': DEVICE_HOUSES_FEATURE, 'house-reread': DEVICE_HOUSES_FEATURE, 'house-regions': false, 'house-sources': false, 'house-reread-settle': DEVICE_HOUSES_FEATURE, 'house-resident-link': DEVICE_HOUSES_FEATURE, 'house-portrait': DEVICE_HOUSES_FEATURE, 'house-family-reject': 'hypothesis.decide',
    // The places' queue (DEV mista-dohledani §4, §9; spec 157 K3.7): a place put there, checked or taken out goes through
    // the gateway (a request, no agent started by it); a gateway that refuses one hides the steps (placesResearchContext).
    'places-queue': true, 'places-check': true, 'places-unqueue': true,
    // spec 173 §9, spec 157 question 5: a task for the agent and undoing its changes through the gateway when it says
    // so, each by its own name; what it changed is read on a device too.
    'agent-task': 'tasks.add', 'agent-task-undo': 'tasks.undo', 'agent-task-changes': true,
    // spec 190 §10: a list's task for the agent (and its description, §8) the same (`lists.task`).
    'list-task': 'lists.task', 'list-describe': 'lists.task',
    // spec 174 U4: decided through the gateway's own paths when it says so; pairing here is the computer's alone.
    'conflict-decide': 'conflict.decide', 'hypothesis-decide': 'hypothesis.decide', 'decide-bulk': 'decide.bulk', 'here-pair': false,
    // spec 175 K1.1: a check of a site answered through the gateway when it says so (`device.actions`: waiting.check).
    'waiting-check': 'waiting.check',
    // spec 185: an answer changed or taken back through the gateway when it says so (`device.actions`: waiting.answer.edit).
    'waiting-answer-edit': 'waiting.answer.edit',
    // 1219: the whole text of an answer read through the gateway when it says so (`device.actions`: waiting.answer.whole).
    'waiting-answer-whole': 'waiting.answer.whole',
    // spec 177 §9: a conflict of the sources decided through the gateway when it says so (`device.actions`: conflict.claims).
    'conflict-claim': 'conflict.claims',
    // spec 196 K1.2: the person's fact corrected through the gateway when it says so (`device.actions`: conflict.apply).
    'conflict-apply': 'conflict.apply',
    // The agent's work in the research's terminal on the computer, started by the gateway (K3.15 `device/agent`): the
    // queue, a line's run or a conversation about it, a task or a conflict left to the agent, the places and a place's
    // history searched, a paid fix. Only their agent's links: `researchDeviceLinkAllows` refines them by `do=`.
    work: DEVICE_AGENT_START, chat: DEVICE_AGENT_START, task: DEVICE_AGENT_START, places: DEVICE_AGENT_START,
    history: DEVICE_AGENT_START, fixes: DEVICE_AGENT_START, 'direction-work': DEVICE_AGENT_START, 'conflict-agent': DEVICE_AGENT_START,
    // An agent through the bridge, no terminal (K3.15): verifying, sorting files, reading a record or a source.
    verify: DEVICE_AGENT_BRIDGE, 'verify-bulk': DEVICE_AGENT_BRIDGE, 'material-sort': DEVICE_AGENT_BRIDGE, 'handover-review': DEVICE_AGENT_BRIDGE,
    // spec 188: a person's frames on a photo through the gateway as the file's assignment; finding people and houses
    // on photos is an agent through the bridge, as sorting the files.
    'photo-regions': true, 'photo-regions-find': DEVICE_AGENT_BRIDGE, 'photo-regions-find-many': DEVICE_AGENT_BRIDGE,
    // Reading a document sends its pages by `device/media` (X-Strom-Read) and starts an agent through the bridge: both
    // have to be named (spec 157 K3.1).
    'read-document': [DEVICE_MEDIA_READ, DEVICE_AGENT_BRIDGE],
    // Reading again what the research has already (a source from its original, a reading's own pages) sends no file:
    // an agent through the bridge, as verifying (spec 157 N2).
    'read-again': DEVICE_AGENT_BRIDGE,
    // The terminal for a person, the research's settings and approvals: only on the computer.
    open: false, new: false, update: false, sessions: false, handover: false,
    story: false, 'sync-undo': false, setup: false, archive: false, seal: false, experiment: false,
    // A terminal of the computer opened from a device, by its own name (spec 157 K3.2).
    review: 'link.review', research: 'link.research', finish: 'link.finish',
    // Asking the agent about Strom (spec 099, state F): never from a device, `agent.start` or not.
    ask: false,
    doctor: false, 'history-kinds': false, 'history-align': false, 'run-limit': false, runs: false,
    // Settings and what the computer alone decides (spec 157, class a; the gateway refuses them): the houses' history
    // by itself, the tree's mode outside the lines, the books' fixes.
    'houses-auto': false, 'offline-tree': false, 'books-fix': false,
    // Through the gateway, each by its own name (spec 157 K3.2, K3.8): a research's file taken over or one's own kept,
    // the things deleted earlier, the people missing from a file, a finding fixed, a book's file set aside, a branch's
    // mode outside the lines, a place's history looked up.
    'waiting-import': 'waiting.import', 'waiting-deleted': 'waiting.deleted', 'waiting-missing': 'waiting.missing', 'waiting-fix': 'waiting.fix',
    'book-aside': 'books.aside', 'branch-mode': 'offline.branch', 'history-place': 'history.place',
    // A story approved in the page (no terminal), a hypothesis opened again, a support, an objection or a variant.
    'story-approve': 'story.approve', 'hypothesis-reopen': 'hypothesis.reopen', 'hypothesis-argue': 'hypothesis.argue',
    // A file or a book's images answering what waits, and an original, by the device's own way (spec 157 K3.1).
    'waiting-file': DEVICE_MEDIA_TASK, 'media-send': DEVICE_MEDIA_PERSON,
    // The history of places (spec 171 O-B, §7): the research's settings only on the computer, the work planned (asked
    // first, its price said) through the gateway when it says so; hiding, deleting, restoring and a task's place in
    // the queue go through the bridge (no action of their own).
    'history-plan': 'history.plan', 'history-mode': false, 'history-places-self': false,
    // The AI checks of the tree check and the decisions on their findings (spec 091 Q9): only on the computer.
    'health-run': false, 'health-stop': false, 'audit-decide': false,
    // spec 194 U4 (V8, Q5): tasks to look at again kept, dropped, taken as proposed and undone through the gateway, as
    // the queue's states; the agent's run over them only on the computer (403 review.run, review.stop); a child moved
    // after a hypothesis decided through the gateway's own path, as the decision.
    'review-decide': true, 'review-run': false, 'hypothesis-move': 'hypothesis.decide',
    // spec 206 §7: the archives through the gateway when the research says so (`archives.device`), only stricter (the
    // milder ways are not drawn: `archiveRoutesShown`).
    'archives-read': 'archives.device', 'archives-route': 'archives.device', 'archives-common': 'archives.device',
    'archives-revoke': 'archives.device', 'archives-sign': false,
    devices: false, 'research-tools': false, 'tree-settings': false, 'load-version': false,
    'direction-new': 'directions.new', 'direction-suggest': 'directions.suggest',
};

/** Whether a rule holds by what the gateway announced (`actions`) and the research's features (`features`). */
function deviceRuleHolds(rule: DeviceRule, actions: readonly string[], features: readonly string[]): boolean {
    if (typeof rule === 'boolean') return rule;
    const named = typeof rule === 'string' ? [rule] : rule;
    return named.length > 0 && named.every(n => DEVICE_RULE_FEATURES.has(n) ? features.includes(n) || actions.includes(n) : actions.includes(n));
}

/** Whether a rule starts the agent's work in the research's terminal (K3.15, `agent.start`). */
function deviceRuleAgent(rule: DeviceRule): boolean {
    return rule === DEVICE_AGENT_START || (Array.isArray(rule) && rule.includes(DEVICE_AGENT_START));
}

/**
 * Whether `action` may be drawn on a device by what §6 allows, what the gateway announced (`actions`) and the
 * research's features (`features`, spec 157).
 */
export function deviceAllows(action: ResearchDeviceAction, actions: readonly string[], features: readonly string[] = []): boolean {
    return deviceRuleHolds(DEVICE_ALLOWS[action], actions, features);
}

/** Whether an action of the research is drawn here: always outside the device mode, on a device only what §6 allows. */
export function researchDeviceAllows(action: ResearchDeviceAction): boolean {
    // The showcase (spec 143 K4.1): what it does not show is hidden as on a device without the right.
    if (inShowcase()) return researchShowcaseShown(action) !== 'hide';
    return deviceState ? deviceAllows(action, deviceState.actions, deviceState.features) && !refusedOnDevice.has(action) : true;
}

/** Whether the gateway opens the terminal of this link's action on the computer (`link.<action>` announced). */
function deviceTerminalLink(action: ResearchLinkAction): boolean {
    const name = DEVICE_TERMINAL_LINKS[action];
    return name !== undefined && deviceState !== null && deviceState.actions.includes(name);
}

/**
 * Whether a link of the research is drawn here, by its action and what it asks (`do=`): always outside the device
 * mode; on a device the agent's link (its mark on the computer `agent`) when the gateway announced `agent.start`
 * (K3.15), a terminal's link by its own name (`link.<action>`, spec 157 K3.2: a free fix too), any other by what §6
 * allows — never a link of an `agent.start` action that only asks in the terminal (a task not talked over).
 */
export function researchDeviceLinkAllows(action: ResearchLinkAction, p: ResearchLinkMarkParams = {}): boolean {
    if (inShowcase()) return researchShowcaseShown(showcaseActionOfLink(action, p)) !== 'hide';
    if (!deviceState) return true;
    // Asking about Strom (spec 099) stays on the computer, though it is the agent's.
    if (action === 'ask' || refusedOnDevice.has(action)) return false;
    const rule = DEVICE_ALLOWS[action];
    // The agent's link: `agent.start`, and what else its action needs (the houses: `device.houses`, spec 157).
    if (computerLinkMark(action, p) === 'agent') {
        return deviceState.actions.includes(DEVICE_AGENT_START)
            && (!deviceRuleAgent(rule) || deviceRuleHolds(rule, deviceState.actions, deviceState.features ?? []));
    }
    if (DEVICE_TERMINAL_LINKS[action]) return deviceTerminalLink(action);
    return !deviceRuleAgent(rule) && deviceAllows(action, deviceState.actions, deviceState.features);
}

/** What a terminal's link has to name for the gateway to take it; anything else of the action is the computer's. */
function deviceTerminalLinkWhole(action: ResearchLinkAction, q: URLSearchParams): boolean {
    switch (action) {
        case 'research': return !!q.get('person') && ['ancestors', 'descendants'].includes(q.get('direction') ?? '');
        case 'review': return !!q.get('person') && ['person', 'family', 'line'].includes(q.get('scope') ?? '');
        case 'fixes': return !!q.get('id');
        case 'finish': return !!(q.get('session') || q.get('run'));
        default: return false;
    }
}

/**
 * Whether a ready link (`strom-research…://<action>?…`) goes from this device to the computer through the gateway
 * (`POST device/agent`): a link of the agent's work when it announced `agent.start` (K3.15), a terminal's link by its
 * own name (`link.<action>`, spec 157 K3.2) naming what it is about. False outside the device mode: the computer opens
 * its links itself.
 */
export function researchDeviceAgentLink(url: string, extra: Pick<ResearchLinkMarkParams, 'fixPaid'> = {}): boolean {
    if (!deviceState) return false;
    const m = /^strom-research(?:-[a-z0-9-]{1,32})?:\/\/([a-z-]+)(?:\?(.*))?$/.exec(url.trim());
    if (!m || !(RESEARCH_LINK_ACTIONS as readonly string[]).includes(m[1])) return false;
    const action = m[1] as ResearchLinkAction;
    const q = new URLSearchParams(m[2] ?? '');
    const what = q.get('do') ?? undefined;
    // A fix's link does not say it is paid: the app that drew it does (`extra.fixPaid`).
    const p: ResearchLinkMarkParams = { taskDo: what, conflictDo: what, experimentDo: what, fixDo: what, houseDo: what, ...extra };
    if (!researchDeviceLinkAllows(action, p)) return false;
    return computerLinkMark(action, p) === 'agent' || (deviceTerminalLink(action) && deviceTerminalLinkWhole(action, q));
}

/** Said on the page when the gateway refused an action as the computer's only (its button goes; spec 094 §4). */
export const DEVICE_COMPUTER_ONLY_EVENT = 'strom-device-computer-only';

/** Actions the gateway refused on this device as the computer's only (`403 device.computer-only`), for this page. */
const refusedOnDevice = new Set<ResearchDeviceAction>();

/** A field of a write's JSON body (a string or an object), or undefined (none, not JSON, a file's bytes). */
function writeBodyField(body: unknown, key: string): unknown {
    let b = body;
    if (typeof b === 'string') {
        if (b.length > 65536) return undefined;
        try {
            b = JSON.parse(b);
        } catch {
            return undefined;
        }
    }
    return b && typeof b === 'object' && !Array.isArray(b) && !(b instanceof ArrayBuffer) && !ArrayBuffer.isView(b)
        ? (b as Record<string, unknown>)[key] : undefined;
}

/**
 * The action a write of the bridge stands for on a device (what a `403 device.computer-only` of it hides), or null
 * (a read, or a path no action is drawn for). `task`: the write carries a task (a file to what waits); `'read'`: a
 * page of a document to read. `body`: the
 * write's body (its JSON text or object) — what it asks (`do`, `finish`) names the one action a refusal hides, never
 * a whole part of the page (spec 157 K2.3).
 */
export function deviceActionOfBridgeWrite(method: string, path: string, task: boolean | 'read' = false, body?: unknown): ResearchDeviceAction | null {
    if (method === 'GET' || method === 'HEAD') return null;
    const p = path.split('?')[0];
    if (p === 'runs/stop') return writeBodyField(body, 'finish') === true ? 'run-finish' : 'run-stop';
    // The gateway's own decisions (spec 094 §2.7).
    if (p.startsWith('device/conflict/')) return 'conflict';
    // A child moved after a hypothesis decided (spec 194 U4 V6): the gateway's own path, as the decision.
    if (/^device\/hypothesis\/[^/]+\/move$/.test(p)) return 'hypothesis';
    if (/^device\/hypothesis\/[^/]+\/reopen$/.test(p)) return 'hypothesis-reopen';
    if (/^device\/hypothesis\/[^/]+\/(argue|variant)$/.test(p)) return 'hypothesis-argue';
    if (p.startsWith('device/hypothesis/')) return 'hypothesis';
    if (p.startsWith('device/story/')) return 'story-approve';
    // Tasks to look at again (spec 194 U4): a decision and its undoing carried as the queue's states; the agent's run
    // over them and stopping it are the computer's (the page draws them only there: no action of their own here).
    if (p === 'review' || p === 'review/undo') return 'review-decide';
    if (p === 'review/run' || p === 'review/stop') return null;
    if (p.startsWith('device/sync/')) return 'sync-undo-this';
    if (p.startsWith('waiting/')) {
        const what = writeBodyField(body, 'do');
        // Things deleted in the app earlier (`waiting.deleted`), people missing from a file sent (`waiting.missing`).
        if (p === `waiting/${WAITING_DELETED_ID}`) return 'waiting-deleted';
        if (isMissingAskId(p.slice(8)) || what === 'each') return 'waiting-missing';
        if (what === 'import' || what === 'own') return 'waiting-import';
        // A finding of the tree check fixed, its fix undone, or its keeping undone.
        if (what === 'fix' || what === 'unfix' || what === 'unkeep') return 'waiting-fix';
        return 'waiting-answer';
    }
    // The person's answer changed or taken back until the agent takes it up (spec 185).
    if (/^tasks\/[^/]+\/answer$/.test(p)) return 'waiting-answer-edit';
    // A task for the agent, its changes undone; a list's task (spec 157 question 5).
    if (p === 'tasks') return 'agent-task';
    if (/^tasks\/[^/]+\/undo$/.test(p)) return 'agent-task-undo';
    if (p === 'lists/task') return 'list-task';
    // A file or a book's images answering what waits; any other file of the tree sent straight (originals, pages).
    if (method === 'PUT' && p.startsWith('media/')) return task === 'read' ? 'read-document' : task ? 'waiting-file' : 'media-send';
    if (p.startsWith('queue/')) {
        const what = writeBodyField(body, 'do');
        return what === 'park' || what === 'drop' || what === 'wake' ? 'queue-state' : null;
    }
    // The houses (spec 157 K1.1–K1.3): each write its own; the history by itself (POST houses) a setting.
    if (p === 'houses') return 'houses-auto';
    if (p === 'houses/request') return 'house-request';
    if (p === 'houses/confirm') return 'house-confirm';
    if (p === 'houses/material') return 'house-material';
    if (p === 'houses/story') return 'house-story';
    if (p === 'houses/picture') return 'house-picture';
    if (p === 'houses/manual') return 'house-manual';
    if (p === 'houses/locate') return 'house-locate';
    if (p === 'houses/family') {
        if (writeBodyField(body, 'find') !== true) return 'house-family-check';
        return writeBodyField(body, 'check') === false ? 'house-family-find-plain' : 'house-family-find';
    }
    if (p === 'houses/extend') return 'house-extend';
    if (p === 'houses/reread') return typeof writeBodyField(body, 'settled') === 'boolean' ? 'house-reread-settle' : 'house-reread';
    if (p === 'houses/resident') return 'house-resident-link';
    if (p === 'houses/portrait') return 'house-portrait';
    if (p === 'houses/regions') return 'house-regions';
    if (p === 'houses/sources') return 'house-sources';
    if (p === 'settings/pictures') return 'settings-pictures';
    if (p === 'archives/route') return 'archives-route';
    if (p === 'archives/common') return 'archives-common';
    if (p === 'archives/revoke') return 'archives-revoke';
    if (p === 'archives/sign') return 'archives-sign';
    if (p === 'books/aside') return 'book-aside';
    if (p === 'books/fix') return 'books-fix';
    if (p === 'offline') return 'offline-tree';
    if (p.startsWith('offline/')) return 'branch-mode';
    if (p === 'history/place') return 'history-place';
    if (p === 'history/plan') return 'history-plan';
    if (p === 'history/kinds') return 'history-kinds';
    // The history aligned with the kinds searched, a setting of the computer (as `history-kinds`), and its undoing.
    if (p === 'history/align' || p === 'history/align/undo') return 'history-align';
    if (p === 'places/identify') {
        return writeBodyField(body, 'do') === 'cancel' ? 'places-unqueue' : writeBodyField(body, 'check') === true ? 'places-check' : 'places-queue';
    }
    if (p === 'experiments') {
        // spec 171 §5: the way of searching and the places' history by itself, each its own setting.
        if (writeBodyField(body, 'historyMode') !== undefined) return 'history-mode';
        if (writeBodyField(body, 'historyPlaces') !== undefined) return 'history-places-self';
        return 'experiment';
    }
    // A suggestion closed or brought back (spec 183); a new direction written or shown before it is.
    if (p.startsWith('directions/suggest')) return 'direction-suggest';
    if (p === 'directions' || p === 'directions/preview') return 'direction-new';
    if (p.startsWith('directions/')) return 'direction';
    // An agent through the bridge (K3.15, `agent.bridge`).
    if (/^handover\/files\/[^/]+\/review$/.test(p)) return 'handover-review';
    if (p === 'verify') return 'verify';
    if (p === 'verify/bulk') return 'verify-bulk';
    if (p === 'material/sort' || p.startsWith('material/sort/')) return 'material-sort';
    if (p === 'material/regions/find') return 'photo-regions-find';
    if (p === 'read') return 'read-document';
    if (p.startsWith('read/') || p === 'sources/read' || /^sources\/[^/]+\/read\//.test(p)) return 'read-again';
    if (p === 'sync') return 'send';
    if (p.startsWith('media/')) return 'media';
    return null;
}

/** On a paired device: the gateway refused to look places up or check them (an older research, spec 157 K3.7). */
export function placesStepsRefused(): boolean {
    return deviceState !== null && (!researchDeviceAllows('places-queue') || !researchDeviceAllows('places-check'));
}

/** The gateway refused `action` here as the computer's only: it is not drawn on this device any more (spec 094 §4). */
export function noteResearchDeviceRefused(action: ResearchDeviceAction): void {
    if (deviceState) refusedOnDevice.add(action);
}

/** The mark an action is drawn with here, or `hidden` (a device: only on the computer with the research). */
export function researchDeviceMark(action: ResearchLinkAction, p: ResearchLinkMarkParams = {}): ResearchActionMark | 'hidden' {
    return researchDeviceLinkAllows(action, p) ? researchLinkMark(action, p) : 'hidden';
}

// ==================== THE SHOWCASE (spec 143 K4, K4.1) ====================

/**
 * How an action of the research is drawn in the showcase (a sample tree whose
 * research is a snapshot in its file, only to be read):
 * - `show`: as anywhere (reading);
 * - `off`: one of the main actions, drawn greyed with its mark; a click only says why;
 * - `hide`: not drawn (every other write, and the agent).
 */
export type ShowcaseShown = 'show' | 'off' | 'hide';

/**
 * What the showcase names besides the device's actions: the queue's order changed, "Process now", a task's
 * "Don't know" / "Postpone" / ⋯, "Next in the queue" / "Do now", the branches' choices outside the lines,
 * "Merge here", the switch following the research live, and its reads (the overview and its sections, what
 * the research knows, the materials).
 */
export type ResearchShowcaseExtra = 'queue-order' | 'work-now' | 'waiting-defer' | 'queue-next' | 'branch-options' | 'merge-here'
    | 'research-follow' | 'overview' | 'knows' | 'materials';

export type ResearchShowcaseAction = ResearchDeviceAction | ResearchShowcaseExtra;

/**
 * The ten main actions of a research, greyed in the showcase (UIX §5): continue the research, send to the
 * research, decide a conflict there, leave it to the agent, decide a hypothesis (pick a version, none holds,
 * leave it open, open it again), answer what waits, change the queue's order, process now, a new line, ask
 * the agent.
 */
export const SHOWCASE_MAIN_ACTIONS: readonly ResearchShowcaseAction[] = [
    'work', 'send', 'conflict', 'conflict-agent', 'hypothesis', 'waiting-answer', 'queue-order', 'work-now', 'direction-new', 'chat',
];

/** §5 of the showcase's design: the main actions greyed, the reads shown, anything else hidden. */
const SHOWCASE_ALLOWS: Readonly<Record<ResearchShowcaseAction, ShowcaseShown>> = {
    // The main actions: seen greyed, each with its group's mark.
    work: 'off', send: 'off', conflict: 'off', 'conflict-agent': 'off', hypothesis: 'off', 'waiting-answer': 'off',
    'queue-order': 'off', 'work-now': 'off', 'direction-new': 'off', chat: 'off',
    // Reading: the overview and its sections, what the research knows, the materials.
    overview: 'show', knows: 'show', materials: 'show',
    // Every other write and the agent's work: not drawn. The links need the research on this computer (the
    // excerpt's or the original's viewer, the tree, a book's folder, the terminal), which the showcase has not.
    excerpt: 'hide', media: 'hide', app: 'hide', live: 'hide', book: 'hide', direction: 'hide', hypotheses: 'hide',
    'sync-undo-this': 'hide', 'fact-confirm': 'hide', 'verify-stop': 'hide', 'sources-split': 'hide', 'run-stop': 'hide',
    'run-limit': 'hide', runs: 'hide', task: 'hide', places: 'hide', history: 'hide', fixes: 'hide', 'direction-work': 'hide',
    verify: 'hide', 'verify-bulk': 'hide', 'material-sort': 'hide', 'handover-review': 'hide', 'read-document': 'hide', 'read-again': 'hide',
    open: 'hide', review: 'hide', research: 'hide', new: 'hide', update: 'hide', sessions: 'hide', handover: 'hide', story: 'hide',
    'sync-undo': 'hide', setup: 'hide', finish: 'hide', archive: 'hide', seal: 'hide', experiment: 'hide', doctor: 'hide', ask: 'hide',
    'history-kinds': 'hide', 'history-align': 'hide', house: 'hide', 'house-story': 'hide', 'house-picture': 'hide', 'house-manual': 'hide', 'house-locate': 'hide', 'house-request-many': 'hide', 'house-next': 'hide', 'house-family-check': 'hide', 'house-family-find': 'hide', 'house-family-find-plain': 'hide', 'house-extend': 'hide', 'house-regions': 'hide', 'house-sources': 'hide', 'house-reread': 'hide', 'house-reread-settle': 'hide', 'house-family-reject': 'hide', 'house-resident-link': 'hide', 'house-portrait': 'hide', 'settings-pictures': 'hide', 'places-queue': 'hide', 'places-check': 'hide', 'places-unqueue': 'hide', 'agent-task': 'hide', 'agent-task-undo': 'hide', 'agent-task-changes': 'hide', 'conflict-decide': 'off', 'hypothesis-decide': 'off', 'decide-bulk': 'off', 'here-pair': 'hide', 'waiting-check': 'hide', 'conflict-claim': 'off', 'conflict-apply': 'off', 'photo-regions': 'hide', 'photo-regions-find': 'hide', 'photo-regions-find-many': 'hide', 'list-task': 'hide', 'list-describe': 'hide', 'health-run': 'hide', 'health-stop': 'hide', 'audit-decide': 'hide',
    'review-decide': 'hide', 'review-run': 'hide', 'hypothesis-move': 'off',
    devices: 'hide', 'research-tools': 'hide',
    'tree-settings': 'hide', 'load-version': 'hide',
    'waiting-defer': 'hide', 'queue-next': 'hide', 'branch-options': 'hide', 'merge-here': 'hide', 'research-follow': 'hide',
    'run-finish': 'hide', 'queue-state': 'hide', 'waiting-file': 'hide', 'waiting-answer-edit': 'hide', 'waiting-answer-whole': 'hide', 'waiting-import': 'hide', 'waiting-fix': 'hide',
    'waiting-deleted': 'hide', 'waiting-missing': 'hide', 'direction-suggest': 'hide', 'story-approve': 'hide', 'hypothesis-reopen': 'off', 'hypothesis-argue': 'hide', 'books-fix': 'hide',
    'houses-read': 'show', 'house-request': 'hide', 'house-confirm': 'hide', 'house-material': 'hide', 'houses-auto': 'hide',
    'book-aside': 'hide', 'branch-mode': 'hide', 'offline-tree': 'hide', 'history-place': 'hide', 'media-send': 'hide',
    'history-plan': 'hide', 'history-mode': 'hide', 'history-places-self': 'hide',
    'archives-read': 'hide', 'archives-route': 'hide', 'archives-common': 'hide', 'archives-revoke': 'hide', 'archives-sign': 'hide',
};

/** How `action` is drawn in the showcase (an unknown name: hidden). */
export function researchShowcaseShown(action: ResearchShowcaseAction): ShowcaseShown {
    return SHOWCASE_ALLOWS[action] ?? 'hide';
}

/** No mark: an action that stays in the app or goes through the research's bridge. */
export function researchMarkNone(): ResearchActionMark {
    return 'none';
}

/**
 * The mark of a showcase's action, its group as outside the showcase (RESEARCH_LINK_MARKS): a link's own; the
 * conflict left to the agent and "Process now" the agent's work; a new line the lines' link; an answer and
 * the queue's order through the bridge, no mark.
 */
export function showcaseActionMark(action: ResearchShowcaseAction): ResearchActionMark {
    switch (action) {
        case 'conflict-agent': return researchLinkMark('conflict', { conflictDo: 'agent' });
        case 'work-now': return researchLinkMark('work');
        case 'direction-new': return researchLinkMark('direction');
        case 'waiting-answer': case 'queue-order': return researchMarkNone();
    }
    return (RESEARCH_LINK_ACTIONS as readonly string[]).includes(action) ? researchLinkMark(action as ResearchLinkAction) : researchMarkNone();
}

/** The showcase's action of a link, by what it asks (`do=`): a conflict left to the agent is its own. */
export function showcaseActionOfLink(action: ResearchLinkAction, p: ResearchLinkMarkParams = {}): ResearchShowcaseAction {
    if (action === 'conflict' && p.conflictDo === 'agent') return 'conflict-agent';
    return action;
}

/** The showcase's action of a strom-research:// link (null: not one of ours). */
export function showcaseActionOfUrl(url: string): ResearchShowcaseAction | null {
    const of = researchLinkActionOf(url);
    if (!of) return null;
    const conflictDo = typeof of.params.conflictDo === 'string' ? of.params.conflictDo : undefined;
    return showcaseActionOfLink(of.link, conflictDo ? { conflictDo } : {});
}

/** Whether the open tree is a showcase (TreeMetadata.sample): set by the app (no import of its trees here). */
let showcaseLookup: (() => boolean) | null = null;

export function setInShowcaseLookup(fn: (() => boolean) | null): void {
    showcaseLookup = fn;
}

/** The open tree is a showcase: its research is only read (from the snapshot of its file), nothing is ever sent. */
export function inShowcase(): boolean {
    if (!showcaseLookup) return false;
    try {
        return showcaseLookup();
    } catch {
        return false;
    }
}

/** A main action in the showcase: drawn greyed with its mark, a click only says why (spec 143 K4.1). */
export function showcaseOff(action: ResearchShowcaseAction): boolean {
    return inShowcase() && researchShowcaseShown(action) === 'off';
}

/** When the open showcase's data is as of (ms; null: no showcase, or no time): set by the app. */
let showcaseAsOfLookup: (() => number | null) | null = null;

export function setShowcaseAsOfLookup(fn: (() => number | null) | null): void {
    showcaseAsOfLookup = fn;
}

/** When the open showcase's research is as of (ms), null outside a showcase. */
export function showcaseAsOf(): number | null {
    if (!showcaseAsOfLookup || !inShowcase()) return null;
    try {
        const t = showcaseAsOfLookup();
        return typeof t === 'number' && Number.isFinite(t) ? t : null;
    } catch {
        return null;
    }
}

/**
 * "Now" of the research's relative times ("2 h ago", "since 9:14", "yesterday"): in a showcase the
 * moment its data is as of (a snapshot read days later says what it said then), else the clock.
 */
export function researchNow(): number {
    return showcaseAsOf() ?? Date.now();
}

/** What says why an action does nothing in the showcase (its bubble, drawn by the UI); `el`: the control clicked. */
let showcaseWhyHandler: ((el: HTMLElement | null, action: ResearchShowcaseAction | null) => void) | null = null;

export function setShowcaseWhy(fn: ((el: HTMLElement | null, action: ResearchShowcaseAction | null) => void) | null): void {
    showcaseWhyHandler = fn;
}

/** An action asked in the showcase: nothing is done, only why is said (when the UI says it). */
export function showcaseWhy(el: HTMLElement | null = null, action: ResearchShowcaseAction | null = null): void {
    try {
        showcaseWhyHandler?.(el, action);
    } catch { /* its own */ }
}

/** The path under the page's origin that stands for a showcase research's bridge (answered in the page, spec 143). */
export const SHOWCASE_BRIDGE_PATH = '/__showcase/';

/** The origin the showcase's bridges are under (null: no showcase bridge), and the researches that have one. */
let showcaseOrigin: string | null = null;
const showcaseResearches = new Set<string>();

/** The origin of a showcase bridge: the page's own, or a name that leads nowhere when the page has none (a file). */
export function showcaseOriginOf(origin: string): string {
    return /^https?:\/\//.test(origin) ? origin.replace(/\/+$/, '') : 'https://showcase.invalid';
}

/** The showcase researches answered in this page (their snapshots kept), at `origin`; none: no showcase bridge. */
export function setShowcaseBridges(origin: string | null, researches: readonly string[]): void {
    showcaseResearches.clear();
    for (const id of researches) showcaseResearches.add(id.toLowerCase());
    showcaseOrigin = origin && showcaseResearches.size > 0 ? showcaseOriginOf(origin) : null;
}

/** The research has a showcase bridge here (its snapshot kept). */
export function showcaseResearchKnown(researchId: string | null | undefined): boolean {
    return !!researchId && showcaseOrigin !== null && showcaseResearches.has(researchId.toLowerCase());
}

/** The bridge of a showcase research: `<origin>/__showcase/<research>`. */
export function showcaseBridgeBase(researchId: string, origin: string = showcaseOrigin ?? ''): string {
    return `${origin.replace(/\/+$/, '')}${SHOWCASE_BRIDGE_PATH}${encodeURIComponent(researchId.toLowerCase())}`;
}

/**
 * A URL of a showcase research's bridge: the research and the bridge's path after it (`status`,
 * `queue?from=0`). Only for a research whose snapshot is kept, at its origin; anything else is null.
 */
export function parseShowcaseBridge(raw: unknown): { researchId: string; base: string; path: string } | null {
    if (showcaseOrigin === null || typeof raw !== 'string' || raw.length > 4096) return null;
    let url: URL;
    try {
        url = new URL(raw, showcaseOrigin);
    } catch {
        return null;
    }
    if (url.origin !== showcaseOrigin || url.username || url.password || !url.pathname.startsWith(SHOWCASE_BRIDGE_PATH)) return null;
    const rest = url.pathname.slice(SHOWCASE_BRIDGE_PATH.length);
    const slash = rest.indexOf('/');
    let researchId: string;
    try {
        researchId = decodeURIComponent(slash < 0 ? rest : rest.slice(0, slash)).toLowerCase();
    } catch {
        return null;
    }
    if (!showcaseResearches.has(researchId)) return null;
    return { researchId, base: showcaseBridgeBase(researchId), path: (slash < 0 ? '' : rest.slice(slash + 1)) + url.search };
}

/** A group of the research tools, in this order: look, assign work, run the agent (from free to paid). */
export type ResearchToolGroup = 'look' | 'task' | 'agent';
export const RESEARCH_TOOL_GROUPS: readonly ResearchToolGroup[] = ['look', 'task', 'agent'];

/** One research tool: the link it opens (tree only), its group, its texts (`strings.research.tools`), whether an agent runs. */
export interface ResearchToolAction {
    action: ResearchLinkAction;
    group: ResearchToolGroup;
    titleKey: string;
    descKey: string;
    ai: boolean;
}

/**
 * "Research tools ›" of the Research menu: the research's own actions with no list or context in the app.
 * A new one is one entry here and its texts; an item shows only while the research announces its link.
 * Actions of an object (a person, a place, a source) belong to that object's menu, not here; actions with a
 * list of their own in the app ("Tree fixes") have their own item.
 */
export const RESEARCH_TOOL_ACTIONS: readonly ResearchToolAction[] = [
    { action: 'doctor', group: 'look', titleKey: 'doctor', descKey: 'doctorDesc', ai: false },
];

/** The known actions in `value` (an array, or a space-separated header value); anything else is dropped. */
export function sanitizeResearchLinks(value: unknown): ResearchLinkAction[] {
    const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/\s+/) : [];
    const known = new Set<string>(RESEARCH_LINK_ACTIONS);
    return [...new Set(items.filter((v): v is string => typeof v === 'string').map(v => v.trim().toLowerCase()))]
        .filter((v): v is ResearchLinkAction => known.has(v));
}

/** A crop's id in the research (`_STROM_CLIP`: letters, digits, '-', ≤ 32), or null. */
export function researchClip(value: unknown): string | null {
    return typeof value === 'string' && /^[A-Za-z0-9-]{1,32}$/.test(value.trim()) ? value.trim() : null;
}

/** A source's id in the research (its REFN, e.g. "S0042"), or null. */
export function researchSourceRef(refn: unknown): string | null {
    return typeof refn === 'string' && /^S\d{1,9}$/.test(refn.trim()) ? refn.trim() : null;
}

// The ids of a person and a family in the research live with the
// re-verification that names them (src/verify.ts).
export { researchPersonRef, researchFamilyRef, personResearchRef, familyResearchRef };

/**
 * The partners of each family of the research's GEDCOM, by the family's id
 * ("F0054" from `0 @F0054@ FAM`, and its REFN when it has one): the REFN of
 * the husband first, then of the wife (those without a REFN left out). A
 * quick read of the lines, no parse: what a row of `working[]` about a couple
 * needs to name a person of the tree.
 */
export function researchFamilyPartners(gedcom: string): Map<string, string[]> {
    return runToEnd(researchFamilyPartnersSteps(gedcom));
}

/** The same in steps (src/steps.ts), of a large file. */
export function* researchFamilyPartnersSteps(gedcom: string): Generator<void, Map<string, string[]>, void> {
    const refnOf = new Map<string, string>();
    const families: Array<{ keys: string[]; partners: string[] }> = [];
    let indi: string | null = null;
    let fam: { keys: string[]; partners: string[] } | null = null;
    let n = 0;
    for (const raw of gedcom.split(/\r\n|\r|\n/)) {
        if (++n % 5000 === 0) yield;
        const line = raw.trim();
        const head = /^0\s+@([^@]+)@\s+(\S+)/.exec(line);
        if (line.startsWith('0')) {
            indi = null;
            fam = null;
            if (head?.[2] === 'INDI') indi = head[1];
            else if (head?.[2] === 'FAM') {
                fam = { keys: [head[1]], partners: [] };
                families.push(fam);
            }
            continue;
        }
        const one = /^1\s+(\S+)\s*(.*)$/.exec(line);
        if (!one) continue;
        const [, tag, value] = one;
        if (indi && tag === 'REFN' && !refnOf.has(indi)) refnOf.set(indi, value.trim());
        if (fam && tag === 'REFN') fam.keys.push(value.trim());
        if (fam && (tag === 'HUSB' || tag === 'WIFE')) {
            const xref = /^@([^@]+)@$/.exec(value.trim())?.[1];
            if (xref) {
                if (tag === 'HUSB') fam.partners.unshift(xref);
                else fam.partners.push(xref);
            }
        }
    }
    const out = new Map<string, string[]>();
    for (const f of families) {
        const partners = f.partners.map(x => refnOf.get(x)).filter((r): r is string => !!researchPersonRef(r));
        if (!partners.length) continue;
        for (const key of f.keys) if (researchFamilyRef(key) && !out.has(key)) out.set(key, partners);
    }
    // Kept after the load: pieces of the file's text would keep all of it in memory (spec 160 E3).
    return yield* ownStringsSteps(out);
}

/**
 * Rows of `working[]` about a couple (`family`, no `person`) get the person
 * to follow: the first partner the family names (the husband, else the
 * wife). Rows naming a person stay as they are.
 */
export function workingWithFamilyPersons<T extends { person?: string; family?: string }>(working: readonly T[], partners: ReadonlyMap<string, readonly string[]> | null): T[] {
    return working.map(w => {
        if (w.person || !w.family) return w;
        const first = partners?.get(w.family)?.[0];
        return first ? { ...w, person: first } : w;
    });
}

/** A record of the research by its id, any type ("T0815", "I0031", "A0003"; spec 165 §7 `open&show=`), or null. */
export function researchShowRef(id: unknown): string | null {
    return typeof id === 'string' && /^[A-Za-z]\d{1,9}$/.test(id) ? id.toUpperCase() : null;
}

/** The most characters of a search of the research's files (`open&grep=`) and of a query of `GET /find` (spec 165 §7). */
export const RESEARCH_QUERY_MAX = 200;

/**
 * A query for the research (`open&grep=`, `GET /find`): the text trimmed and in NFC, 1–200 characters, no control
 * characters (the research refuses them); null otherwise.
 */
export function researchGrepQuery(q: unknown): string | null {
    if (typeof q !== 'string') return null;
    const t = q.normalize('NFC').trim();
    // eslint-disable-next-line no-control-regex
    return t && t.length <= RESEARCH_QUERY_MAX && !/[\u0000-\u001f\u007f-\u009f]/.test(t) ? t : null;
}

/** A task's id in the research ("T0003"), or null. */
export function researchTaskRef(id: unknown): string | null {
    return typeof id === 'string' && /^T\d{1,7}$/.test(id.trim()) ? id.trim() : null;
}

/** An archive's host name ("archive.example.org", lowercased), or null: labels of a-z, 0-9 and '-', no scheme, path or port. */
export function researchArchiveHost(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const v = value.trim().toLowerCase();
    return v.length <= 253 && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/.test(v) ? v : null;
}

/** A book's id in the research ("B0003"), or null. */
export function researchBookRef(id: unknown): string | null {
    return typeof id === 'string' && /^B\d{1,7}$/.test(id.trim()) ? id.trim() : null;
}

/** A research direction's id ("G0002"), or null. */
export function researchDirectionRef(id: unknown): string | null {
    return typeof id === 'string' && /^G\d{1,7}$/.test(id.trim()) ? id.trim() : null;
}

/** A branch outside the directions ("B-P0031", named after its person), or null. */
export function researchBranchRef(id: unknown): string | null {
    return typeof id === 'string' && /^B-P\d{1,7}$/.test(id.trim()) ? id.trim() : null;
}

/** A conflict's id in the research ("X0007"), or null. */
export function researchConflictRef(id: unknown): string | null {
    return typeof id === 'string' && /^X\d{1,7}$/.test(id.trim()) ? id.trim() : null;
}

/** A send's id in the research ("I0042", what it took in), or null. */
export function researchIntakeRef(id: unknown): string | null {
    return typeof id === 'string' && /^I\d{1,7}$/.test(id.trim()) ? id.trim() : null;
}

/** The one-time token of "Start research with this tree" (base64url, 22–43 characters), or null. */
export function researchAdoptToken(value: unknown): string | null {
    return typeof value === 'string' && /^[A-Za-z0-9_-]{22,43}$/.test(value) ? value : null;
}

/** How far "Review again" reaches: the person, with the family, or the whole line up. */
export type ResearchReviewScope = 'person' | 'family' | 'line';
const REVIEW_SCOPES: readonly string[] = ['person', 'family', 'line'];
/** Direction of a new research. */
export type ResearchDirection = 'ancestors' | 'descendants';
const DIRECTIONS: readonly string[] = ['ancestors', 'descendants'];

/** Where in the app a question about Strom comes from (`ask`, spec 099): the research's own fixed words. */
export const RESEARCH_ASK_FROM = ['error', 'dialog', 'doc', 'help', 'tree', 'research', 'settings', 'waiting', 'menu'] as const;
export type ResearchAskFrom = (typeof RESEARCH_ASK_FROM)[number];

/** The first version of the research that answers questions about Strom (its feature `ask`). */
export const RESEARCH_ASK_SINCE = '1.40.0';

/** The most characters of a question an `ask` link carries (the research's own limit). */
export const RESEARCH_ASK_MAX = 300;
/** … and the most it takes in the link: the research refuses a link over 2048 characters, the rest of it takes at most some 290. */
export const RESEARCH_ASK_ENCODED_MAX = 1700;

/**
 * Parameters of a strom-research:// link (ids and fixed values, never names or free text; the exceptions are what a
 * person typed for the research: a search of its files, the question about Strom).
 */
export interface ResearchLinkParams {
    tree: string;
    /** `ask`: where the question comes from, the app's version, a message's code, the question. */
    askFrom?: ResearchAskFrom;
    app?: string;
    error?: string;
    q?: string;
    source?: string;
    clip?: string;
    person?: string;
    task?: string;
    scope?: ResearchReviewScope;
    direction?: ResearchDirection;
    /** A task: park / drop / wake (without: answer it). */
    taskDo?: ResearchTaskDo;
    /** A conflict ("X0007") and what to do with it. */
    conflict?: string;
    conflictDo?: ResearchConflictDo;
    /** Decide it by a side (with `conflictDo: 'decide'`): the research then only asks to confirm. */
    take?: ResearchConflictTake;
    /** The send to take back ("I0042"). */
    intake?: string;
    /** A research direction ("G0002"): chat on it, or pause / end / restart it. */
    research?: string;
    directionDo?: ResearchDirectionDo;
    /** The agent's session to finish ("N0132"). */
    session?: string;
    /** `finish` (spec 126 U10, `run.lines`): the run to finish ("run-1a07", `/status.runs[].id`) — never with `session`. */
    run?: string;
    /** `work` with `research` (spec 126 U10, `run.agents`): the agent of the direction's run ("codex", `/status.agents[].id`). */
    agent?: string;
    /** An original by its SHA-256 (`media`: open it in the system's image viewer). */
    sha?: string;
    /** A story: approve it (or its waiting new version), or keep the approved one. */
    storyDo?: ResearchStoryDo;
    /** A couple's story: the other partner (with `person`). */
    partner?: string;
    /** An archive by its host name (`archive`: the research's question about downloading from it). */
    host?: string;
    /** `archive`: the question of a signature asked by the app (`signReq` its id from the bridge), always both. */
    archiveDo?: 'sign';
    signReq?: string;
    /** An experiment (`experiment`): its name and whether to switch it on or off for the tree. */
    experiment?: ResearchExperiment;
    experimentDo?: ResearchExperimentDo;
    /** A place record of the research ("L0001", `history`: its own history and surroundings). */
    place?: string;
    /** `history`: search the place's history (the research's terminal says the estimate and asks). */
    historyDo?: 'search';
    /**
     * `house`: take one's own research of houses over (`import`, spec 030 §2.8; the terminal asks for the files) or
     * search a house's history (`search` with `house`, part 2 §4.5: the terminal says the estimate, the agent works on a yes)
     * or talk a house over with the agent (`chat` with `house`, spec 145 T2: the terminal asks, the agent's chat on a yes).
     */
    houseDo?: 'import' | 'search' | 'chat';
    /**
     * `house` with `do=search` or `do=chat`: the house by its key ("belokamen|16"); `story`: the house whose story is
     * approved or kept, by its record (A…, spec 145 T4), never with `person`.
     */
    house?: string;
    /** `house` with `do=search`: at most two more houses of the family in the same town, processed together. */
    houseWith?: string[];
    /**
     * `house` with `do=search`: `add` – the house's town, not yet a place of the research, is added as one first
     * (spec 145 T31 §3.4, the research's `town=add`).
     */
    houseTown?: 'add';
    /**
     * `house` with `do=search` (spec 210 §9): which of the house's sources – `scope`, or `sources`, the chosen ones by
     * their ids, never both – and whether its people are searched for too. The research writes them into its own link
     * (`house.request.scope.link`); the app only passes it on.
     */
    houseScope?: 'unpassed' | 'all';
    houseSources?: string[];
    houseWhat?: 'house' | 'people';
    /** `fixes`: one tree fix by its id ("street-places"); without it the list of fixes. */
    fix?: string;
    /** `fixes`: ask to undo what the fix fixed (only with `fix`); the research asks in its terminal. */
    fixDo?: 'undo';
    /** `places`: run the queue of places to identify (with `place`: that one place); the research asks in its terminal. */
    placesDo?: 'run';
    /**
     * `work` (spec 052 §5, `work.link`): work on the queue automatically (`loop`, while the subscription's
     * gate allows) or only `n` tasks (`tasks`, 1–100); the research's terminal shows what runs and asks.
     */
    workDo?: ResearchWorkDo;
    /** `work` with `workDo: 'tasks'`: how many tasks (1–100; a number or its digits). */
    n?: number | string;
    /**
     * `work` with `workDo: 'tasks'` (spec 065 K7.2, `work.tasks`): exactly these tasks ("T0412"), 1–100,
     * in this order — never together with `n`.
     */
    workTasks?: readonly string[];
    /**
     * `work` (spec 181, `run.choose`): what this run works with when it differs from the research's default
     * (`work.choices.default`), with every kind of `work` and without `research` too; a model or effort `''` is
     * "as the agent itself is set". Never together with `agent` (a direction's agent of `run.agents`).
     */
    runWith?: { agent?: string; model?: string; effort?: string };
    /**
     * `history-kinds` (spec 035): the kinds of events to search — a list of kinds, `all`, `none`
     * or `all` without some (`all,-law`) — or `inherit` (the research's own value dropped).
     */
    kinds?: string;
    /** `history-kinds`: whose value — this research's (`tree`) or the default of the computer's researches. */
    kindsScope?: 'tree' | 'default';
    /** `history-kinds`: drop this research's own value (only with `kindsScope: 'tree'`, without `kinds`). */
    inherit?: boolean;
    /** `history-align`: the terminal's alignment offers deleting from the shared catalogues too (`prune=1`). */
    prune?: boolean;
    /** `runs`: the most runs at once to raise to, a whole number 1–99 (confirmed in the terminal). */
    max?: number;
    /**
     * `hypothesis` (spec 060, 074): the hypothesis ("H0022") and what to do with it: `decide` (its
     * screen in the research; with `variant`: that version, confirmed in the terminal), `abandon`
     * (no version holds), `keep-open` (leave it open), `reopen` (back to open).
     */
    hypothesis?: string;
    hypothesisDo?: ResearchHypothesisDo;
    /** `hypothesis` with `do=decide` (spec 074): the version chosen ("B"). */
    variant?: string;
    /** `hypotheses` (spec 060): who decides the research's hypotheses (the research confirms it in its terminal). */
    decide?: ResearchHypothesesDecide;
    /** `hypotheses` (spec 074 P2): accept the agent's proposals of these hypotheses (`do=accept&ids=`, at most 50). */
    hypothesesDo?: 'accept';
    ids?: readonly string[];
    /**
     * `live` (spec 064, with `live.start` in the research's features): only start the bridge at its last
     * address (`do=start`), no new window and no terminal; without it the link also opens the app followed live.
     */
    liveDo?: 'start';
    /** `book` (spec 105): the book of the research ("B0003") and what to do with it (only its folder for now). */
    book?: string;
    bookDo?: 'folder';
    /**
     * `open` (spec 165 §7, feature `find`): the terminal shows one record of the research (`strom show <ID>`, any
     * type's id: "T0815", "I0031") — never with `grep`.
     */
    show?: string;
    /**
     * `open` (spec 165 §7, feature `find`): the terminal searches the research's files for the query (`strom grep`,
     * one argument): the search field's text, at most 200 characters, no control characters — never with `show`.
     */
    grep?: string;
}

/** What a `work` link asks (spec 052 §5): automatic work, or only a number of tasks. */
export type ResearchWorkDo = 'loop' | 'tasks';
/** The fewest and the most tasks of "Only N tasks" (`strom run --tasks N`). */
export const WORK_TASKS_MIN = 1;
export const WORK_TASKS_MAX = 100;

/**
 * The tasks of "Process now" (spec 065 K7.2, `work?do=tasks&task=`): 1–100 task ids ("T0412"), each once
 * in its first place; null when there is none, more than 100, or any is not a task id.
 */
export function workTaskIds(value: unknown): string[] | null {
    if (!Array.isArray(value)) return null;
    const ids: string[] = [];
    for (const v of value) {
        const id = typeof v === 'string' && /^T\d{1,7}$/.test(v) ? v : null;
        if (!id) return null;
        if (!ids.includes(id)) ids.push(id);
    }
    return ids.length >= WORK_TASKS_MIN && ids.length <= WORK_TASKS_MAX ? ids : null;
}

/** A number of tasks for "Only N tasks": a whole number 1–100 (as a number, or 1–3 digits), else null. */
export function workTasksCount(value: unknown): number | null {
    const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,3}$/.test(value.trim()) ? Number(value.trim()) : NaN;
    return Number.isInteger(n) && n >= WORK_TASKS_MIN && n <= WORK_TASKS_MAX ? n : null;
}

/** Who decides the research's hypotheses (spec 060): the person (the default), or the agent on its own. */
export type ResearchHypothesesDecide = 'person' | 'agent';
const HYPOTHESES_DECIDE: readonly string[] = ['person', 'agent'];

/** What a `hypothesis` link asks (spec 060, 074; the research's fixed list, V4). */
export const LINK_HYPOTHESIS_DOS = ['decide', 'abandon', 'keep-open', 'reopen'] as const;
export type ResearchHypothesisDo = typeof LINK_HYPOTHESIS_DOS[number];
/** The most hypotheses one "Accept proposals" link names (spec 074 P2). */
export const MAX_HYPOTHESES_ACCEPT = 50;

/** A hypothesis's id in the research ("H0022"), or null. */
export function researchHypothesisRef(id: unknown): string | null {
    return typeof id === 'string' && /^H\d{1,7}$/.test(id.trim()) ? id.trim() : null;
}

/** A value of `history.kinds` for the `history-kinds` link: `all`, `none`, kinds, or `all` without kinds — else null. */
export function historyKindsLinkValue(v: string): string | null {
    if (v === 'all' || v === 'none') return v;
    const parts = v.split(',');
    if (!parts.length || parts.length > HISTORY_KINDS.length + 1 || new Set(parts).size !== parts.length) return null;
    if (parts[0] === 'all') {
        const rest = parts.slice(1);
        return rest.length && rest.every(x => x.startsWith('-') && isHistoryKind(x.slice(1))) ? v : null;
    }
    return parts.every(isHistoryKind) ? v : null;
}

/**
 * Experiments the research can switch for a tree (spec 020: `history` = events
 * of the time, both kinds; with `experiments.split` also `regions` = the
 * history of regions and `placeHistory` = the history of places, each alone).
 */
export type ResearchExperiment = 'history' | 'regions' | 'placeHistory';
const EXPERIMENTS: readonly string[] = ['history', 'regions', 'placeHistory'];
/** Switch an experiment on (the research asks in its terminal) or off. */
export type ResearchExperimentDo = 'on' | 'off';
const EXPERIMENT_DOS: readonly string[] = ['on', 'off'];

/** A story: approve (the draft, or the new version in place of the approved one) / keep the approved one. */
export type ResearchStoryDo = 'final' | 'keep';
const STORY_DOS: readonly string[] = ['final', 'keep'];

/** What to do with a research direction. */
export type ResearchDirectionDo = 'pause' | 'done' | 'resume';
const DIRECTION_DOS: readonly string[] = ['pause', 'done', 'resume'];

/** An agent session's id in the research ("N0132"), or null. */
export function researchSessionRef(id: unknown): string | null {
    return typeof id === 'string' && /^N\d{1,7}$/.test(id.trim()) ? id.trim() : null;
}

/** A run's id in the research ("run-1a07", `/status.runs[].id`, spec 126 U10), or null. */
export function researchRunRef(id: unknown): string | null {
    return typeof id === 'string' && /^run-[A-Za-z0-9._-]{1,36}$/.test(id) ? id : null;
}

/** An agent's id in the research ("claude", "codex"; `/status.agents[].id`, spec 126 U10), or null. */
/**
 * The link `work`'s `agent=`, `model=`, `effort=` of one run (spec 181): '' when none, null when one is not
 * valid (an agent's id, a model's id, an effort's word; never text) or the agent comes twice (`lineAgent`).
 */
function workRunWith(w: ResearchLinkParams['runWith'], lineAgent: boolean): string | null {
    if (!w) return '';
    let out = '';
    if (w.agent !== undefined) {
        const agent = researchAgentRef(w.agent);
        if (!agent || lineAgent) return null;
        out += `&agent=${agent}`;
    }
    if (w.model !== undefined) {
        if (modelId(w.model) === null) return null;
        out += `&model=${encodeURIComponent(w.model)}`;
    }
    if (w.effort !== undefined) {
        if (effortId(w.effort) === null) return null;
        out += `&effort=${w.effort}`;
    }
    return out;
}

export function researchAgentRef(id: unknown): string | null {
    return typeof id === 'string' && /^[a-z0-9-]{1,32}$/.test(id) ? id : null;
}

/**
 * What to do with a task in the research (nothing: answer it): park / drop /
 * wake, and the actions a waiting item offers (Strom Research 1.13.2-beta.13,
 * only those its `actions` name): add a file, open the query's text or the
 * images folder, mark it sent, chat on it.
 */
export type ResearchTaskDo = 'park' | 'drop' | 'wake' | 'file' | 'note' | 'folder' | 'sent' | 'chat';
const TASK_DOS: readonly string[] = ['park', 'drop', 'wake', 'file', 'note', 'folder', 'sent', 'chat'];
/** A conflict: decide it there, leave it to the agent, or correct the person's fact by its decision (spec 196 K1.2). */
export type ResearchConflictDo = 'decide' | 'agent' | 'apply';
const CONFLICT_DOS: readonly string[] = ['decide', 'agent', 'apply'];
/** A conflict made by an edit in the app, decided by a side: keep the user's value, or take the research's. */
export type ResearchConflictTake = 'user' | 'research';
const CONFLICT_TAKES: readonly string[] = ['user', 'research'];

/** The most characters (as a person sees them) of the name a `new` link suggests — the research's own cut. */
export const RESEARCH_NEW_NAME_MAX = 120;

/**
 * The name a `new` link suggests, cleaned as the research cleans it (1.37):
 * NFC; control and format characters (but the joiners ZWJ/ZWNJ) and line
 * ends become spaces, spaces merge; at most 120 whole characters as a person
 * sees them (grapheme clusters — never half an emoji or a letter without its
 * accent). '' when nothing is left.
 */
export function researchNewName(name: string | undefined): string {
    const line = (name ?? '').normalize('NFC')
        .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (c) => (c === '\u200c' || c === '\u200d' ? c : ' '))
        .replace(/\s+/g, ' ').trim();
    return graphemes(line).slice(0, RESEARCH_NEW_NAME_MAX).join('').trim();
}

/** A message's code an `ask` link carries: lower case, a dot or a dash inside; anything else null (left out). */
export function askErrorCode(code: string | null | undefined): string | null {
    return code && code.length <= 80 && /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)+$/.test(code) ? code : null;
}

/** A question as one line: NFC, control and format characters (but the joiners ZWJ/ZWNJ) and halves of a character are spaces. */
function askLine(q: string | null | undefined): string {
    return (q ?? '').normalize('NFC')
        .replace(/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/gu, (c) => (c === '\u200c' || c === '\u200d' ? c : ' '))
        .replace(/\s+/g, ' ').trim();
}

/**
 * What was searched for as the question of an `ask` link, exactly as it leaves (the research cleans it the same way):
 * one line, at most 300 characters (UTF-16 units; fewer where the link would grow over what the research takes, e.g. in
 * Chinese) and never a part of a character as a person sees it; under 2 characters null (no question).
 */
export function askQuestion(q: string | null | undefined): string | null {
    const line = askLine(q);
    if (line.length < 2) return null;
    let out = '';
    let encoded = 0;
    for (const g of graphemes(line)) {
        encoded += encodeURIComponent(g).length;
        if (out.length + g.length > RESEARCH_ASK_MAX || encoded > RESEARCH_ASK_ENCODED_MAX) break;
        out += g;
    }
    return out.trim() || null;
}

/** Whether `askQuestion` leaves a part of the search out. */
export function askQuestionCut(q: string | null | undefined): boolean {
    const line = askLine(q);
    return line.length >= 2 && line !== askQuestion(q);
}

/** The app's version as an `ask` link may carry it (the research's own shape). */
const ASK_APP_RE = /^\d{1,4}\.\d{1,4}\.\d{1,6}(?:-[0-9A-Za-z.-]{1,40})?(?:\+[0-9A-Za-z.-]{1,40})?$/;

/** "Open the task" where no research runs (spec 201): its terminal asks for the file; the link carries nothing else, not even a tree. */
export function researchHandoverUrl(scheme: string = DEFAULT_RESEARCH_SCHEME): string {
    return `${researchLinkScheme(scheme)}://handover?do=open`;
}

/** "The agent decides" about results of handed-over tasks (spec 201 §2.11): confirmed by a person in the research's terminal. */
export function researchHandoverDecideUrl(tree: string, source: 'own' | 'other', scheme: string = DEFAULT_RESEARCH_SCHEME): string | null {
    return UUID_RE.test(tree) ? `${researchLinkScheme(scheme)}://handover?tree=${tree}&decide=agent&source=${source}` : null;
}

/** "Start research with this tree": a link without a tree (the research makes one). */
export function researchNewUrl(token: string, browser?: string, file?: string, scheme: string = DEFAULT_RESEARCH_SCHEME, name?: string): string | null {
    const app = researchAdoptToken(token);
    if (!app) return null;
    // The browser it came from (research-transfer.ts AppBrowser): the research opens that one again;
    // from Safari, the file the tree moves by (STROM_FROM_FILE of the line).
    const b = browser && /^[a-z]{1,16}$/.test(browser) ? `&browser=${browser}` : '';
    const f = file && /^strom-prenos-[A-Za-z0-9_-]{8}\.json$/.test(file) ? `&file=${file}` : '';
    // The new research's suggested name (a copy's own research, spec 139 §11.4). A research that does
    // not read it (before 1.37) asks the name as it always does, so it goes whenever there is one.
    const clean = researchNewName(name);
    const n = clean ? `&name=${encodeURIComponent(clean)}` : '';
    return `${researchLinkScheme(scheme)}://new?app=${app}${b}${f}${n}`;
}

/**
 * A strom-research:// link, or null when a parameter is not what the research
 * accepts (it checks again: any web page can open such a link). `scheme`: the
 * one the research on this computer named (researchLinkScheme), else the main one.
 */
export function researchSchemeUrl(action: ResearchLinkAction, p: ResearchLinkParams, scheme: string = DEFAULT_RESEARCH_SCHEME): string | null {
    const tree = normalizeResearchId(p.tree);
    if (!tree) return null;
    const base = `${researchLinkScheme(scheme)}://${action}?tree=${tree}`;
    switch (action) {
        case 'open': {
            // spec 165 §7: a record shown (`show`) or the research's files searched (`grep`), one of them; plain without.
            if (p.show !== undefined) {
                const id = researchShowRef(p.show);
                return id && p.grep === undefined ? `${base}&show=${id}` : null;
            }
            if (p.grep !== undefined) {
                const q = researchGrepQuery(p.grep);
                return q ? `${base}&grep=${encodeURIComponent(q)}` : null;
            }
            return base;
        }
        case 'send':
        case 'app':
        case 'update':
        case 'sessions':
        case 'setup':
        case 'seal':
        case 'doctor':
            return base;
        case 'ask': {
            // spec 099: where from and the app's version, a message's code when it is one, the question when there is any.
            if (!p.askFrom || !(RESEARCH_ASK_FROM as readonly string[]).includes(p.askFrom)) return null;
            if (!p.app || !ASK_APP_RE.test(p.app)) return null;
            const error = askErrorCode(p.error);
            const q = askQuestion(p.q);
            return `${base}&from=${p.askFrom}&app=${encodeURIComponent(p.app)}`
                + (error ? `&error=${error}` : '') + (q ? `&q=${encodeURIComponent(q)}` : '');
        }
        case 'live':
            // spec 064: the fixed `do=start` only (the bridge starts quietly); anything else is the link as it was.
            if (p.liveDo === undefined) return base;
            return p.liveDo === 'start' ? `${base}&do=start` : null;
        case 'excerpt': {
            const source = researchSourceRef(p.source);
            const clip = researchClip(p.clip);
            return source && clip ? `${base}&source=${source}&clip=${clip}` : null;
        }
        case 'chat': {
            if (p.research !== undefined) {
                const research = researchDirectionRef(p.research);
                return research ? `${base}&research=${research}` : null;
            }
            if (p.person === undefined) return base;
            const person = researchPersonRef(p.person);
            return person ? `${base}&person=${person}` : null;
        }
        case 'direction': {
            const id = researchDirectionRef(p.research);
            return id && p.directionDo && DIRECTION_DOS.includes(p.directionDo) ? `${base}&id=${id}&do=${p.directionDo}` : null;
        }
        case 'finish': {
            // spec 126 U10: a run by its id, or a session — never both.
            if (p.run !== undefined) {
                const run = researchRunRef(p.run);
                return run && p.session === undefined ? `${base}&run=${run}` : null;
            }
            const session = researchSessionRef(p.session);
            return session ? `${base}&session=${session}` : null;
        }
        case 'archive': {
            const host = researchArchiveHost(p.host);
            if (!host) return null;
            if (p.archiveDo === undefined && p.signReq === undefined) return `${base}&host=${host}`;
            // spec 206: the question of a signature made just now (`POST archives/sign`): both or none, no free text.
            return p.archiveDo === 'sign' && typeof p.signReq === 'string' && /^[A-Za-z0-9-]{8,40}$/.test(p.signReq)
                ? `${base}&host=${host}&do=sign&req=${p.signReq}` : null;
        }
        case 'experiment': {
            // Fixed values only: the research asks before spending its agent's time.
            return p.experiment && EXPERIMENTS.includes(p.experiment) && p.experimentDo && EXPERIMENT_DOS.includes(p.experimentDo)
                ? `${base}&name=${p.experiment}&do=${p.experimentDo}` : null;
        }
        case 'history': {
            // Only the place's record id and a fixed value (R6): never a place name.
            const place = typeof p.place === 'string' && /^L\d{1,7}$/.test(p.place) ? p.place : null;
            return place && p.historyDo === 'search' ? `${base}&place=${place}&do=search` : null;
        }
        case 'house': {
            // spec 030 §2.8: the fixed `do=import`; part 2 (§4.5): `do=search` for one house by its key, with at most
            // two more houses (`with`) — keys only, never a name.
            if (p.houseDo === 'import') return p.house === undefined && p.houseWith === undefined && p.houseTown === undefined ? `${base}&do=import` : null;
            // spec 145 T2: a chat is always about one house — no `with`, no text.
            if (p.houseDo === 'chat') {
                const one = houseLinkKey(p.house);
                return one && p.houseWith === undefined && p.houseTown === undefined ? `${base}&house=${encodeURIComponent(one)}&do=chat` : null;
            }
            if (p.houseDo !== 'search') return null;
            const house = houseLinkKey(p.house);
            const more = p.houseWith ?? [];
            if (!house || more.length > HOUSE_REQUEST_WITH_MAX) return null;
            const keys = more.map(houseLinkKey);
            if (keys.some(k => !k || k === house) || new Set(keys).size !== keys.length) return null;
            const withPart = keys.length ? `&with=${keys.map(k => encodeURIComponent(k!)).join(',')}` : '';
            // spec 145 T31 §3.4: only the one value the research takes.
            if (p.houseTown !== undefined && p.houseTown !== 'add') return null;
            // spec 210: which of its sources and whether its people – fixed words and ids only.
            const sources = p.houseSources ?? [];
            if (p.houseSources && (!sources.length || sources.length > 200 || p.houseScope !== undefined
                || sources.some(s => typeof s !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N}:._-]{0,199}$/u.test(s)))) return null;
            if (p.houseScope !== undefined && p.houseScope !== 'unpassed' && p.houseScope !== 'all') return null;
            if (p.houseWhat !== undefined && p.houseWhat !== 'house' && p.houseWhat !== 'people') return null;
            const of = `${p.houseScope ? `&scope=${p.houseScope}` : ''}${sources.length ? `&sources=${sources.map(s => encodeURIComponent(s)).join(',')}` : ''}`
                + `${p.houseWhat ? `&what=${p.houseWhat}` : ''}`;
            return `${base}&house=${encodeURIComponent(house)}&do=search${withPart}${p.houseTown ? '&town=add' : ''}${of}`;
        }
        case 'history-kinds': {
            // spec 035: a fixed scope and kinds from the fixed list (or inherit) — nothing else.
            if (p.kindsScope !== 'tree' && p.kindsScope !== 'default') return null;
            if (p.inherit) return p.kindsScope === 'tree' && p.kinds === undefined ? `${base}&scope=tree&inherit=1` : null;
            const kinds = typeof p.kinds === 'string' ? historyKindsLinkValue(p.kinds) : null;
            return kinds ? `${base}&scope=${p.kindsScope}&kinds=${kinds}` : null;
        }
        case 'hypothesis': {
            // spec 060, 074: the hypothesis by its id and a `do` of the fixed list; a version only with `decide`.
            const id = researchHypothesisRef(p.hypothesis);
            if (!id || !p.hypothesisDo || !(LINK_HYPOTHESIS_DOS as readonly string[]).includes(p.hypothesisDo)) return null;
            if (p.variant === undefined) return `${base}&id=${id}&do=${p.hypothesisDo}`;
            return p.hypothesisDo === 'decide' && typeof p.variant === 'string' && /^[A-Z]{1,3}$/.test(p.variant)
                ? `${base}&id=${id}&do=decide&variant=${p.variant}` : null;
        }
        case 'hypotheses': {
            // spec 074 P2: accept the agent's proposals of 1–50 hypotheses by their ids, nothing else.
            if (p.hypothesesDo !== undefined) {
                if (p.hypothesesDo !== 'accept' || p.decide !== undefined || !Array.isArray(p.ids)) return null;
                const ids = p.ids.map(x => typeof x === 'string' && /^H\d{1,7}$/.test(x) ? x : null);
                if (ids.length < 1 || ids.length > MAX_HYPOTHESES_ACCEPT || ids.some(x => !x) || new Set(ids).size !== ids.length) return null;
                return `${base}&do=accept&ids=${ids.join(',')}`;
            }
            // spec 060: a fixed value only; the research confirms it in its terminal.
            return p.decide && HYPOTHESES_DECIDE.includes(p.decide) ? `${base}&decide=${p.decide}` : null;
        }
        case 'history-align':
            // spec 035: the research's terminal shows the preview and asks; `prune=1` leads to the shared catalogues (only there).
            return p.prune ? `${base}&prune=1` : base;
        case 'work': {
            // spec 052 §5: the fixed `do`, and a count 1–100 only with `tasks` — nothing else.
            // spec 126 U10: a direction's own run (`research`, with `loop` or a count) and its agent (only with `research`).
            let line = '';
            if (p.research !== undefined || p.agent !== undefined) {
                const research = researchDirectionRef(p.research);
                const agent = p.agent === undefined ? '' : researchAgentRef(p.agent);
                if (!research || agent === null || p.workTasks !== undefined) return null;
                line = `&research=${research}${agent ? `&agent=${agent}` : ''}`;
            }
            // spec 181: the run's own agent, model and effort (only those changed), with every kind.
            const withRun = workRunWith(p.runWith, p.agent !== undefined);
            if (withRun === null) return null;
            if (p.workDo === 'loop') return p.n === undefined && p.workTasks === undefined ? `${base}&do=loop${line}${withRun}` : null;
            if (p.workDo !== 'tasks') return null;
            if (p.workTasks !== undefined) {
                const ids = p.n === undefined ? workTaskIds(p.workTasks) : null;
                return ids ? `${base}&do=tasks&task=${ids.join(',')}${withRun}` : null;
            }
            const n = workTasksCount(p.n);
            return n !== null ? `${base}&do=tasks&n=${n}${line}${withRun}` : null;
        }
        case 'runs':
            // The most runs at once asked for (the research holds it to its `limits.cap`), nothing else.
            return /^[1-9]\d?$/.test(String(p.max)) ? `${base}&max=${p.max}` : null;
        case 'book': {
            // spec 105: the book by its id and the fixed `do=folder` (the research's default) — nothing else.
            const id = researchBookRef(p.book);
            return id && (p.bookDo === undefined || p.bookDo === 'folder') ? `${base}&id=${id}&do=folder` : null;
        }
        case 'places': {
            // spec 034: the fixed `do=run`, and one place only by its record id — never a place name.
            if (p.placesDo !== 'run') return null;
            if (p.place === undefined) return `${base}&do=run`;
            const place = typeof p.place === 'string' && /^L\d{1,7}$/.test(p.place) ? p.place : null;
            return place ? `${base}&do=run&place=${place}` : null;
        }
        case 'fixes': {
            // A fix's id from the research's fixed list and the fixed `do=undo`: nothing else (ZADANI_VYZKUM §1).
            if (p.fix === undefined) return p.fixDo === undefined ? base : null;
            const fix = typeof p.fix === 'string' && /^[a-z0-9][a-z0-9-]{0,47}$/.test(p.fix) ? p.fix : null;
            if (!fix) return null;
            if (p.fixDo === undefined) return `${base}&id=${fix}`;
            return p.fixDo === 'undo' ? `${base}&id=${fix}&do=undo` : null;
        }
        case 'media': {
            const sha = typeof p.sha === 'string' && /^[0-9a-f]{64}$/.test(p.sha) ? p.sha : null;
            return sha ? `${base}&sha=${sha}` : null;
        }
        case 'task': {
            const task = researchTaskRef(p.task);
            if (!task) return null;
            if (p.taskDo === undefined) return `${base}&task=${task}`;
            return TASK_DOS.includes(p.taskDo) ? `${base}&task=${task}&do=${p.taskDo}` : null;
        }
        case 'conflict': {
            const id = researchConflictRef(p.conflict);
            const what = p.conflictDo ?? 'decide';
            if (!id || !CONFLICT_DOS.includes(what)) return null;
            if (p.take === undefined) return `${base}&id=${id}&do=${what}`;
            // A side only to decide it there (never for the agent).
            return what === 'decide' && CONFLICT_TAKES.includes(p.take) ? `${base}&id=${id}&do=decide&take=${p.take}` : null;
        }
        case 'story': {
            const what = p.storyDo ?? 'final';
            // A house's story (spec 145 T4): the house by its record (A…), never with a person.
            if (p.house !== undefined) {
                const house = typeof p.house === 'string' ? p.house.toUpperCase() : '';
                return /^A\d{1,9}$/.test(house) && p.person === undefined && p.partner === undefined && STORY_DOS.includes(what)
                    ? `${base}&house=${house}&do=${what}` : null;
            }
            const person = researchPersonRef(p.person);
            if (!person || !STORY_DOS.includes(what)) return null;
            if (p.partner === undefined) return `${base}&person=${person}&do=${what}`;
            const partner = researchPersonRef(p.partner);
            return partner && partner !== person ? `${base}&person=${person}&partner=${partner}&do=${what}` : null;
        }
        case 'sync-undo': {
            const intake = researchIntakeRef(p.intake);
            return intake ? `${base}&intake=${intake}` : null;
        }
        case 'new':
            // Carries a token, not a tree: see researchNewUrl.
            return null;
        case 'handover':
            // No tree: see researchHandoverUrl.
            return null;
        case 'review': {
            const person = researchPersonRef(p.person);
            const scope = p.scope ?? 'person';
            return person && REVIEW_SCOPES.includes(scope) ? `${base}&person=${person}&scope=${scope}` : null;
        }
        case 'research': {
            const person = researchPersonRef(p.person);
            const direction = p.direction ?? 'ancestors';
            return person && DIRECTIONS.includes(direction) ? `${base}&person=${person}&direction=${direction}` : null;
        }
    }
    return null;
}

/**
 * The link that takes one's own research of houses over (spec 030 §2.8,
 * `strom-research://house?tree=…&do=import`): the research's terminal asks
 * for the files on the computer and runs `strom house import` (terminal mark,
 * no agent on the click). Null without a valid tree.
 */
export function houseImportLink(tree: string, scheme: string = DEFAULT_RESEARCH_SCHEME): string | null {
    return researchSchemeUrl('house', { tree, houseDo: 'import' }, scheme);
}

/** The most houses a request takes besides the house itself (`with`, spec 030 K6.3: at most 3 together). */
export const HOUSE_REQUEST_WITH_MAX = 2;

/** A house key fit for a link: "town|number", no comma (the list separator), no control characters. */
function houseLinkKey(v: unknown): string | null {
    if (typeof v !== 'string' || v.length > 400 || v !== v.trim()) return null;
    const bar = v.indexOf('|');
    if (bar <= 0 || bar === v.length - 1 || v.includes(',') || /[\u0000-\u001f\u007f]/.test(v)) return null;
    return v;
}

/**
 * The link that asks the research for a house's history (spec 030 §4.5,
 * `strom-research://house?tree=…&house=<key>&do=search[&with=k1,k2]`): the
 * research's terminal says the estimate, on a yes puts the house's task (and
 * its town's frame) on top of the queue and the agent works at once (AI +
 * terminal mark). Null without a valid tree, key or with more than two more houses.
 * `town`: `add` – the town is added as a place of the research first (`&town=add`, spec 145 T31 §3.4).
 */
export function houseSearchLink(tree: string, house: string, more: readonly string[] = [], scheme: string = DEFAULT_RESEARCH_SCHEME,
    town?: 'add'): string | null {
    return researchSchemeUrl('house', {
        tree, house, houseDo: 'search', ...(more.length ? { houseWith: [...more] } : {}), ...(town ? { houseTown: town } : {}),
    }, scheme);
}

/**
 * Whether `said` is the link `own` (`houseSearchLink`'s) with nothing but the sources and the people it is for added
 * to it (spec 210 §9): the same research, tree, house and houses with it, and only words the research knows.
 */
export function houseScopedLinkIs(said: string, own: string): boolean {
    if (!researchLinkActionOf(said)) return false;
    const a = new URL(said);
    const b = new URL(own);
    if (a.protocol !== b.protocol || a.host !== b.host) return false;
    for (const k of ['scope', 'sources', 'what']) a.searchParams.delete(k);
    return [...a.searchParams].length === [...b.searchParams].length && [...b.searchParams].every(([k, v]) => a.searchParams.get(k) === v);
}

/**
 * The link that talks a house over with the agent (spec 145 T2,
 * `strom-research://house?tree=…&house=<key>&do=chat`): the research's terminal
 * says what happens and its cost, on a yes the agent's chat about the house
 * (AI + terminal mark). Null without a valid tree or key.
 */
export function houseChatLink(tree: string, house: string, scheme: string = DEFAULT_RESEARCH_SCHEME): string | null {
    return researchSchemeUrl('house', { tree, house, houseDo: 'chat' }, scheme);
}

/** Each action's query words and the parameter of `researchSchemeUrl` each one comes from (`tree` aside). */
const LINK_QUERY_PARAMS: Partial<Record<ResearchLinkAction, Readonly<Record<string, keyof ResearchLinkParams>>>> = {
    ask: { from: 'askFrom', app: 'app', error: 'error', q: 'q' },
    live: { do: 'liveDo' },
    excerpt: { source: 'source', clip: 'clip' },
    chat: { research: 'research', person: 'person' },
    direction: { id: 'research', do: 'directionDo' },
    finish: { run: 'run', session: 'session' },
    archive: { host: 'host', do: 'archiveDo', req: 'signReq' },
    experiment: { name: 'experiment', do: 'experimentDo' },
    history: { place: 'place', do: 'historyDo' },
    house: { house: 'house', do: 'houseDo', with: 'houseWith', town: 'houseTown', scope: 'houseScope', sources: 'houseSources', what: 'houseWhat' },
    'history-kinds': { scope: 'kindsScope', kinds: 'kinds', inherit: 'inherit' },
    hypothesis: { id: 'hypothesis', do: 'hypothesisDo', variant: 'variant' },
    hypotheses: { do: 'hypothesesDo', ids: 'ids', decide: 'decide' },
    'history-align': { prune: 'prune' },
    work: { do: 'workDo', n: 'n', task: 'workTasks', research: 'research', agent: 'agent' },
    runs: { max: 'max' },
    book: { id: 'book', do: 'bookDo' },
    places: { do: 'placesDo', place: 'place' },
    fixes: { id: 'fix', do: 'fixDo' },
    media: { sha: 'sha' },
    task: { task: 'task', do: 'taskDo' },
    conflict: { id: 'conflict', do: 'conflictDo', take: 'take' },
    story: { person: 'person', partner: 'partner', house: 'house', do: 'storyDo' },
    'sync-undo': { intake: 'intake' },
    review: { person: 'person', scope: 'scope' },
    research: { person: 'person', direction: 'direction' },
};

/** Parameters given as a comma-separated list in the link. */
const LINK_LIST_PARAMS: ReadonlySet<string> = new Set(['ids', 'workTasks', 'houseWith', 'houseSources']);

/** A link's query as a set of words (order aside); null when a word comes twice. */
function linkQueryOf(u: URL): Map<string, string> | null {
    const out = new Map<string, string>();
    for (const [k, v] of u.searchParams) {
        if (out.has(k)) return null;
        out.set(k, v);
    }
    return out;
}

/**
 * A research link read back as its action and parameters (`researchSchemeUrl`'s, without the tree): what
 * another window can build again for its own open tree, never the address itself. Only a link that
 * `researchSchemeUrl` would build exactly so (same action, same words) is read; null for anything else
 * (another scheme's page, an unknown or repeated word, a `new` link with its token).
 */
export function researchLinkActionOf(url: string): { link: ResearchLinkAction; params: Record<string, string | string[]> } | null {
    let u: URL;
    try { u = new URL(url); } catch { return null; }
    const link = u.host as ResearchLinkAction;
    if (!(RESEARCH_LINK_ACTIONS as readonly string[]).includes(link) || u.pathname && u.pathname !== '/' || u.hash) return null;
    const scheme = u.protocol.replace(/:$/, '');
    const query = linkQueryOf(u);
    const tree = query?.get('tree');
    if (!query || !tree) return null;
    const names = LINK_QUERY_PARAMS[link] ?? {};
    const params: Record<string, string | string[]> = {};
    for (const [k, v] of query) {
        if (k === 'tree') continue;
        const name = names[k];
        if (!name) return null;
        params[name] = LINK_LIST_PARAMS.has(name) ? v.split(',') : v;
    }
    // Built again from what was read: the same link (its words in any order), or it is not one of ours.
    const again = researchSchemeUrl(link, { tree, ...params } as unknown as ResearchLinkParams, scheme);
    let back: URL;
    try { back = new URL(again ?? ''); } catch { return null; }
    const backQuery = linkQueryOf(back);
    if (back.protocol !== u.protocol || back.host !== u.host || !backQuery || backQuery.size !== query.size) return null;
    for (const [k, v] of query) if (backQuery.get(k) !== (k === 'tree' ? v.toLowerCase() : v)) return null;
    return { link, params };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Longest tree name taken from a file or a bridge (longer is cut). */
const MAX_NAME = 120;
/** Longest bridge text shown (a task, a change, a name). */
const MAX_TEXT = 300;
/** Most list items taken from one bridge message. */
const MAX_ITEMS = 50;

/** What the GEDCOM header says about where the file comes from. */
export interface ResearchHeader {
    /** `1 SOUR STROM_RESEARCH` — written by Strom Research. */
    isStromResearch: boolean;
    /** The research tree's UUID (lower case); only for Strom Research files. */
    treeId: string | null;
    /** Tree name: the first line of the header `1 NOTE`. */
    name: string | null;
    /** The header `1 DATE` (when the file was written), raw GEDCOM. */
    date: string | null;
    /**
     * `1 _STROM_ASOF`: when the research wrote it, raw — an ISO instant in UTC
     * (`2026-10-31T06:12:05Z`) or, from older research, a bare day. Absent: none.
     */
    asOf?: string;
    /** `1 _STROM_HEAD`: the research commit the file was written from. */
    head: string | null;
    /** `1 _STROM_LINKS`: strom-research:// actions this computer handles (Strom Research files only). */
    links: ResearchLinkAction[];
    /** `2 _SCHEME` under `1 _STROM_LINKS`: the research's own link scheme (a second install); absent: the default. */
    scheme?: string;
    /** `1 _STROM_MODE archive`: the research works without an agent (missing: with one). */
    mode: 'archive' | null;
    /**
     * `1 _STROM_PRIVACY <mode>` (+ `2 _LIVING <n>`): a protected file (spec 151
     * §13, B6). It is never a source of changes: no research tree, head or
     * links are read from it, whatever else its header says.
     */
    protected?: true;
}

/** Normalise a research UUID (lower case), or null when it is not one. */
export function normalizeResearchId(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const v = value.trim();
    return UUID_RE.test(v) ? v.toLowerCase() : null;
}

/** A research commit id (hex, 7–64 characters, lower case), or null. */
export function isResearchHead(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const v = value.trim();
    return /^[0-9a-f]{7,64}$/i.test(v) ? v.toLowerCase() : null;
}

/** Plain one-line text: control characters out, whitespace collapsed, capped. */
export function cleanText(value: unknown, max = MAX_TEXT): string {
    if (typeof value !== 'string') return '';
    // eslint-disable-next-line no-control-regex
    const flat = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (flat.length <= max) return flat;
    // Never cut between the two halves of a surrogate pair (an emoji, a rare CJK character).
    const cut = /[\uD800-\uDBFF]/.test(flat[max - 2] ?? '') ? max - 2 : max - 1;
    return flat.slice(0, cut) + '…';
}

/** A direction's own note: its lines kept, other control characters out, no longer than the research takes. */
export function cleanOwnNote(value: unknown): string {
    if (typeof value !== 'string') return '';
    // eslint-disable-next-line no-control-regex
    const text = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim();
    if (text.length <= DIRECTION_OWN_NOTE_MAX) return text;
    // Never cut between the two halves of a surrogate pair.
    const half = /[\uD800-\uDBFF]/.test(text[DIRECTION_OWN_NOTE_MAX - 1]);
    return text.slice(0, DIRECTION_OWN_NOTE_MAX - (half ? 1 : 0)).trimEnd();
}

/**
 * Read the `0 HEAD` record of a GEDCOM text. Only the header is looked at; the
 * records themselves go through the normal importer.
 */
export function readResearchHeader(text: string): ResearchHeader {
    const none: ResearchHeader = { isStromResearch: false, treeId: null, name: null, date: null, head: null, links: [], mode: null };
    if (typeof text !== 'string') return none;
    const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    // Its first record only: the text of a large tree is not cut into lines for it.
    const next = /[\r\n]\s*0+[^\S\r\n]+\S/g;
    next.lastIndex = body.search(/\S/) + 1;
    const lines = body.slice(0, next.exec(body)?.index).split(/\r\n|\r|\n/);

    let i = 0;
    while (i < lines.length && lines[i].trim() === '') i++;
    if (i >= lines.length || !/^0\s+HEAD\b/.test(lines[i].trim())) return none;

    let source = '';
    let treeRaw: string | null = null;
    let headRaw: string | null = null;
    let linksRaw = '';
    let schemeRaw = '';
    let inLinks = false;
    let modeRaw = '';
    let date: string | null = null;
    let asOf = '';
    let noteLines: string[] | null = null;
    let inFirstNote = false;
    let privacyRaw = '';

    for (i = i + 1; i < lines.length; i++) {
        const m = /^\s*(\d+)\s+(@[^@]+@\s+)?(\S+)(?: (.*))?$/.exec(lines[i]);
        if (!m) continue;
        const level = Number(m[1]);
        const tag = m[3].toUpperCase();
        const value = m[4] ?? '';
        if (level === 0) break;
        if (level === 1) {
            inFirstNote = false;
            inLinks = tag === STROM_LINKS_TAG;
            if (tag === 'SOUR') source = value.trim();
            else if (tag === STROM_TREE_TAG) treeRaw = value;
            else if (tag === STROM_HEAD_TAG) headRaw = value;
            else if (tag === STROM_LINKS_TAG) linksRaw = value;
            else if (tag === '_STROM_MODE') modeRaw = value.trim().toLowerCase();
            else if (tag === '_STROM_PRIVACY') privacyRaw = value;
            else if (tag === 'DATE') date = value.trim() || null;
            else if (tag === '_STROM_ASOF') asOf = cleanText(value, 64);
            else if (tag === 'NOTE' && noteLines === null) {
                noteLines = [value];
                inFirstNote = true;
            }
        } else if (level === 2 && inLinks && tag === '_SCHEME') {
            schemeRaw = value;
        } else if (level === 2 && inFirstNote && noteLines) {
            if (tag === 'CONC') noteLines[noteLines.length - 1] += value;
            else if (tag === 'CONT') noteLines.push(value);
        }
    }

    const isStromResearch = source.toUpperCase() === STROM_RESEARCH_SOURCE;
    const firstLine = noteLines?.find(l => l.trim() !== '') ?? '';
    // A protected file ties to no research (spec 151 §13): its people's details are missing.
    if (/^(initials|surname|hidden|minimal|anonymous)$/i.test(privacyRaw.trim())) {
        return { ...none, isStromResearch, name: cleanText(firstLine, MAX_NAME) || null, date, protected: true };
    }
    // Texts of their own: the tree's tie keeps them, and a piece of the file's text would keep all of it (spec 160 E3).
    return runToEnd(ownStringsSteps<ResearchHeader>({
        isStromResearch,
        treeId: isStromResearch ? normalizeResearchId(treeRaw) : null,
        name: cleanText(firstLine, MAX_NAME) || null,
        date,
        ...(isStromResearch && asOf ? { asOf } : {}),
        head: isStromResearch ? isResearchHead(headRaw) : null,
        links: isStromResearch ? sanitizeResearchLinks(linksRaw) : [],
        ...(isStromResearch && researchLinkScheme(schemeRaw) !== DEFAULT_RESEARCH_SCHEME ? { scheme: researchLinkScheme(schemeRaw) } : {}),
        mode: isStromResearch && modeRaw === 'archive' ? 'archive' : null,
    }));
}

// ==================== LOOPBACK ADDRESSES ====================

/**
 * Accept only an address on this computer: `http://127.0.0.1[:port]/…` or
 * `http://localhost[:port]/…`, no user name or password. Everything else —
 * another host, https, file:, a look-alike like `127.0.0.1.evil.com` or
 * `localhost@evil.com` — is refused, so a link can never make the app fetch
 * a file from somewhere else.
 */
export function parseLoopbackUrl(raw: unknown): URL | null {
    if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return null;
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        return null;
    }
    if (url.protocol !== 'http:') return null;
    if (url.username !== '' || url.password !== '') return null;
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return null;
    return url;
}

/**
 * A request to a research bridge on this computer, with the app's version
 * (`app=<version>`): the research decides by it what the app can show (the
 * status of a fact, `_STROM_STATUS`). A query parameter, not a header — a
 * header would need a CORS preflight that older bridges do not answer.
 * Any other address comes back as it was.
 */
export function withAppVersion(raw: string, version: string = APP_VERSION): string {
    // A showcase's bridge answers in the page (its origin may be 127.0.0.1 while testing): as it is.
    if (parseShowcaseBridge(raw)) return raw;
    const url = parseLoopbackUrl(raw);
    if (!url || !version) return raw;
    url.searchParams.set('app', version);
    return url.toString();
}

/** The endpoints of a live research bridge. */
export interface LiveBridgeUrls {
    base: string;
    status: string;
    ged: string;
    events: string;
    /** The research's own history (newest first); a bridge before 1.8 answers 404. */
    log: string;
}

/** Endpoints of the bridge at `raw` (`http://127.0.0.1:<port>/<token>`), or null. */
export function parseLiveBridge(raw: unknown): LiveBridgeUrls | null {
    // A showcase (spec 143 K4): its research's snapshot answers in the page, first (its origin may be a loopback one).
    const showcase = parseShowcaseBridge(raw);
    const url = showcase ? null : parseLoopbackUrl(raw);
    // A device (spec 094 P3): a tree's bridge through the gateway, at the device's own origin.
    const device = url || showcase ? null : parseDeviceBridge(raw);
    if (!url && !device && !showcase) return null;
    const base = showcase ? showcase.base : device ? device.base : `${url!.origin}${url!.pathname.replace(/\/+$/, '')}`;
    return {
        base,
        status: `${base}/status`,
        ged: `${base}/tree.ged`,
        events: `${base}/events`,
        log: `${base}/log`,
    };
}

// ==================== UPDATE OR ASK ====================

/**
 * FNV-1a of a string with the two offset bases the fingerprints use
 * (0x811c9dc5, 0x01000193), in one pass: the same two numbers as fnv1a with
 * each, for half the work (a phone's browser without JIT spent a second on
 * the two passes over a large tree).
 */
function* fnv1aPairSteps(text: string): Generator<void, string, void> {
    let a = 0x811c9dc5, b = 0x01000193;
    for (let from = 0; from < text.length; from += HASH_STEP_CHARS) {
        if (from) yield;
        const to = Math.min(text.length, from + HASH_STEP_CHARS);
        for (let i = from; i < to; i++) {
            const c = text.charCodeAt(i);
            a = Math.imul(a ^ c, 0x01000193);
            b = Math.imul(b ^ c, 0x01000193);
        }
    }
    return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}

/** Characters hashed, and records read, between two places where the page may be let go. */
const HASH_STEP_CHARS = 1024 * 1024;
const RECORDS_STEP = 100;

/** The last fingerprinted texts (at most this many characters) with what they gave. */
const FINGERPRINT_MEMO_CHARS = 16 * 1024 * 1024;
const fingerprintMemo: { text: string; out: string }[] = [];

/**
 * `<length>-<fnv1a>-<fnv1a>` of a fingerprint's text. The same text as one
 * of the last two gives what it gave without hashing it again: a tree
 * fingerprinted several times while it does not change (opening a research,
 * images coming, the status) costs its JSON text and one comparison only.
 */
function textFingerprint(text: string): string {
    return runToEnd(textFingerprintSteps(text));
}

function* textFingerprintSteps(text: string): Generator<void, string, void> {
    for (const m of fingerprintMemo) if (m.text === text) return m.out;
    const out = `${text.length.toString(36)}-${yield* fnv1aPairSteps(text)}`;
    if (text.length <= FINGERPRINT_MEMO_CHARS) {
        fingerprintMemo.unshift({ text, out });
        if (fingerprintMemo.length > 2) fingerprintMemo.pop();
    }
    return out;
}

/**
 * textFingerprint of a text given piece by piece, the same result as of the whole: a tree of 28,000 people is never
 * held as one text of 60 MB (and its pieces) just to be hashed (spec 160 E3). Up to FINGERPRINT_MEMO_CHARS the
 * pieces wait for the end, so a smaller tree goes the way it always did, its memo included.
 */
class RunningFingerprint {
    private pieces: string[] | null = [];
    private length = 0;
    private a = 0x811c9dc5;
    private b = 0x01000193;

    add(piece: string): void {
        this.length += piece.length;
        if (!this.pieces) {
            this.hash(piece);
            return;
        }
        this.pieces.push(piece);
        if (this.length <= FINGERPRINT_MEMO_CHARS) return;
        const waited = this.pieces;
        this.pieces = null;
        for (const p of waited) this.hash(p);
    }

    private hash(piece: string): void {
        let a = this.a, b = this.b;
        for (let i = 0; i < piece.length; i++) {
            const c = piece.charCodeAt(i);
            a = Math.imul(a ^ c, 0x01000193);
            b = Math.imul(b ^ c, 0x01000193);
        }
        this.a = a;
        this.b = b;
    }

    *endSteps(): Generator<void, string, void> {
        if (this.pieces) return yield* textFingerprintSteps(this.pieces.join(''));
        return `${this.length.toString(36)}-${(this.a >>> 0).toString(36)}-${(this.b >>> 0).toString(36)}`;
    }
}

/** FNV-1a over a string with a given offset basis (32-bit). */
function fnv1a(text: string, seed: number): number {
    let h = seed >>> 0;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
}

/**
 * People without what the app keeps for itself and never sends in the file
 * (a hidden married surname suggestion; the research's verification of facts,
 * spec 065, which comes with its version; the time of a person's last
 * change, spec 136, which an edit writes and the research never has): hiding a suggestion leaves the
 * tree in step with the research. A fact confirmed, or a confirmation of the
 * research taken back, here does go (`_STROM_CONFIRMED`, which the research
 * reads against `_STROM_HEAD`): only what differs from the research's own
 * (confirmationEdits) counts, so a tree with no such edit keeps the
 * fingerprint it had. People without such a field are the same objects.
 * A person's lock (K077, PERSON_STATE_KEYS) is the app's too; `settings`
 * keeps it, as fingerprints made before 3.39 did (fingerprintLike).
 */
function withoutAppLocal(persons: StromData['persons'], settings = false): StromData['persons'] {
    let out: StromData['persons'] | null = null;
    for (const [id, p] of Object.entries(persons)) {
        if (p?.dismissedMarriedSuggestion === undefined && p?.confirmed === undefined && p?.researchVerify === undefined
            && p?.changedAt === undefined && (settings || p?.isLocked === undefined)) continue;
        out ??= { ...persons };
        const { dismissedMarriedSuggestion: _local, confirmed: _confirmed, researchVerify: _verify, changedAt: _changed, ...all } = p;
        // The lock where it stood in the person (the older fingerprints' text).
        const { isLocked: _locked, ...unlocked } = all;
        const rest = settings ? all : unlocked;
        const edits = confirmationEdits(withVerifyAsLoaded(p));
        out[id as PersonId] = (Object.keys(edits).length ? { ...rest, confirmed: edits } : rest) as Person;
    }
    return out ?? persons;
}

/**
 * Couples without the research's verification, their id there and the mark of who made them (forChild), with their confirmation edits (see withoutAppLocal),
 * and without the main relationship (K077, PARTNERSHIP_STATE_KEYS: the app's setting; `settings` keeps it).
 */
function couplesWithoutAppLocal(partnerships: StromData['partnerships'], settings = false): StromData['partnerships'] {
    let out: StromData['partnerships'] | null = null;
    for (const [id, ps] of Object.entries(partnerships)) {
        if (ps?.confirmed === undefined && ps?.researchVerify === undefined && ps?.researchId === undefined
            && ps?.forChild === undefined && (settings || ps?.isPrimary === undefined)) continue;
        out ??= { ...partnerships };
        const { confirmed: _confirmed, researchVerify: _verify, researchId: _id, forChild: _made, ...all } = ps;
        const { isPrimary: _primary, ...notPrimary } = all;
        const rest = settings ? all : notPrimary;
        const edits = confirmationEdits(withVerifyAsLoaded(ps));
        out[id as PartnershipId] = (Object.keys(edits).length ? { ...rest, confirmed: edits } : rest) as Partnership;
    }
    return out ?? partnerships;
}

/** Whether a person is locked or a couple is the main relationship (the settings fingerprints before 3.39 counted). */
function hasSettings(data: StromData): boolean {
    return Object.values(data.persons ?? {}).some(p => p?.isLocked !== undefined)
        || Object.values(data.partnerships ?? {}).some(u => u?.isPrimary !== undefined);
}

/**
 * The parts of a tree the user can change (see contentFingerprint). `settings`: with a person's lock and the main
 * relationship, as the fingerprints made before 3.39 (K077).
 */
function fingerprintParts(raw: StromData, settings = false): unknown[] {
    return runToEnd(fingerprintPartsSteps(raw, settings));
}

function* fingerprintPartsSteps(raw: StromData, settings: boolean): Generator<void, unknown[], void> {
    // The "?" families the conversion made count as the parent links they were (src/single-parent.ts):
    // a tree in step with the research before the conversion stays in step after it.
    // The origins as the next load leaves them (1223): the marks of an event deleted here are gone after it,
    // so a tree sent and opened again would read as changed. A tree as loaded keeps the fingerprint it had.
    // Whom a value came from (spec 201 U9) is only shown: the fingerprint does not know it.
    const own = withoutHandedFrom(withoutConvertedStandIns(raw));
    yield;
    const data = withOriginsAsLoaded(own);
    yield;
    const persons = withoutAppLocal(data.persons ?? {}, settings);
    yield;
    return [
        persons,
        couplesWithoutAppLocal(data.partnerships ?? {}, settings),
        data.sources ?? null,
        // Without the app's own bookkeeping of a location (who, when, "Keep"):
        // the research never has it, a tree in step stays in step.
        placesWithoutMeta(data.places) ?? null,
        data.surnameVariants?.length ? data.surnameVariants : null,
        // Rejected spelling suggestions go to the research with the next send
        // (spec 021 §4.4). Only when there are some, so a tree without any
        // keeps the fingerprint it had. The "not an error" marks are not here:
        // they go by the bridge, never in the file.
        ...(data.surnameRejections?.length ? [data.surnameRejections.map(r => r.forms)] : []),
        // Lineage corrections (data v14) likewise: only when there are some.
        ...(data.lineageOverrides?.founders?.length || data.lineageOverrides?.notCarriers?.length
            ? [{ lineage: [data.lineageOverrides.founders ?? [], data.lineageOverrides.notCarriers ?? []] }] : []),
        // Names given to lineages by hand (spec 207) likewise; the automatic ones are computed, never sent.
        ...(Object.keys(data.lineageOverrides?.names ?? {}).length
            ? [{ lineNames: Object.entries(data.lineageOverrides!.names!).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0) }] : []),
    ];
}

/** Prefix of the current fingerprint format. */
const FINGERPRINT_V2 = 'v2-';

/**
 * Stands for an image in the fingerprint: its length and a hash of every
 * 16th character plus the tail. Any real change of a picture (a new crop, a
 * rotation, another scan) changes the length or the sample; hashing all of
 * 80 MB of images took seconds on every research update.
 */
function imageToken(url: string): string {
    if (isPoolRef(url)) return pooledImageToken(url);
    let h = 0x811c9dc5;
    for (let i = 0; i < url.length; i += 16) {
        h ^= url.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    for (let i = Math.max(0, url.length - 64); i < url.length; i++) {
        h ^= url.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return `\u0000img:${url.length}:${(h >>> 0).toString(36)}`;
}

/**
 * Fingerprint of what the user can change in a tree — people, couples,
 * sources, places, surname spellings. Leaves out bookkeeping that changes
 * without an edit (data version, last focused person, default person).
 * Images count by length and a sample (imageToken).
 */
export function contentFingerprint(data: StromData): string {
    return fingerprintWith(data, false);
}

/** contentFingerprint in parts: the same text and number, the page let go between records. */
export function contentFingerprintSteps(data: StromData): Generator<void, string, void> {
    return fingerprintWithSteps(data, false);
}

function fingerprintWith(data: StromData, settings: boolean): string {
    return runToEnd(fingerprintWithSteps(data, settings));
}

function* fingerprintWithSteps(data: StromData, settings: boolean): Generator<void, string, void> {
    const token = (_key: string, value: unknown): unknown =>
        typeof value === 'string' && ((value.length >= 1024 && value.startsWith('data:')) || isPoolRef(value)) ? imageToken(value) : value;
    // The text JSON.stringify gives of all the parts at once, read record by record.
    const whole = new RunningFingerprint();
    let before = '[';
    for (const part of yield* fingerprintPartsSteps(data, settings)) {
        whole.add(before);
        before = ',';
        if (!part || typeof part !== 'object' || Array.isArray(part)) {
            whole.add(JSON.stringify(part, token) ?? 'null');
            continue;
        }
        let n = 0;
        let open = '{';
        for (const id of Object.keys(part)) {
            const text = JSON.stringify((part as Record<string, unknown>)[id], token);
            if (text !== undefined) {
                whole.add(`${open}${JSON.stringify(id)}:`);
                whole.add(text);
                open = ',';
            }
            if (++n % RECORDS_STEP === 0) yield;
        }
        whole.add(open === '{' ? '{}' : '}');
    }
    whole.add(']');
    yield;
    return `${FINGERPRINT_V2}${yield* whole.endSteps()}`;
}

/**
 * The people `data` holds in the order of `source` (the same tree as another
 * version has it), null when they are in that order already. The first one is
 * who the tree opens on ("First person"). The fingerprint counts the order, so
 * the same tree in another order is told by it only after this. People
 * `source` does not know follow in their own order.
 */
export function personsInOrderOf(data: Pick<StromData, 'persons'>, source: Pick<StromData, 'persons'>): StromData['persons'] | null {
    const ids = Object.keys(data.persons) as PersonId[];
    const order = (Object.keys(source.persons ?? {}) as PersonId[]).filter(id => data.persons[id]);
    const known = new Set(order);
    const all = [...order, ...ids.filter(id => !known.has(id))];
    if (all.every((id, i) => id === ids[i])) return null;
    return Object.fromEntries(all.map(id => [id, data.persons[id]])) as StromData['persons'];
}

/**
 * The person the research says is the main one (`ref`, its id there) first,
 * the others in the order they are in; null when they are first already, or
 * nobody (or more than one) here has that id.
 */
export function personsWithMainFirst(data: StromData, ref: string | undefined): StromData['persons'] | null {
    if (!ref) return null;
    const [id, ...more] = personsByRefs(data, [ref]);
    if (!id || more.length || data.persons[id].isPlaceholder) return null;
    return personsInOrderOf(data, { persons: { [id]: data.persons[id] } as StromData['persons'] });
}

/** The fingerprint before images counted by sample (links synced by older versions; a person's lock and the main relationship counted). */
function legacyFingerprint(data: StromData): string {
    const text = JSON.stringify(fingerprintParts(data, true));
    return textFingerprint(text);
}

/**
 * The tree's fingerprint in the same format as `stored` (a link synced by an
 * older version keeps the old format until the next sync rewrites it). A
 * fingerprint made before 3.39 counted a person's lock and the main
 * relationship (K077): a tree with either still matches it, so it does not
 * turn "changed" by the update; the next sync writes the current one.
 * `known`: its contentFingerprint, when it is worked out already.
 */
export function fingerprintLike(data: StromData, stored: string | undefined, known?: string): string {
    if (stored !== undefined && !stored.startsWith(FINGERPRINT_V2)) return legacyFingerprint(data);
    const current = known ?? contentFingerprint(data);
    if (stored === undefined || current === stored || !hasSettings(data)) return current;
    return fingerprintWith(data, true) === stored ? stored : current;
}

/** Whether `stored` is in the current format (fingerprintLike of it is contentFingerprint). */
export function isCurrentFingerprint(stored: string): boolean {
    return stored.startsWith(FINGERPRINT_V2);
}

/** What an open of a research does with the user's trees. */
export type ResearchOpenAction = 'create' | 'update' | 'ask';

/**
 * - no tree holds this research → create one;
 * - the tree is as the last import left it → update it;
 * - the user changed it in the app since (or it cannot be read) → ask
 *   "Update (your changes are overwritten) / Open as a new copy".
 */
export function decideResearchOpen(
    link: Pick<ResearchLink, 'fingerprint'> | null | undefined,
    currentFingerprint: string | null
): ResearchOpenAction {
    if (!link) return 'create';
    if (currentFingerprint === null) return 'ask';
    return currentFingerprint === link.fingerprint ? 'update' : 'ask';
}

// ==================== STABLE IDS ACROSS UPDATES ====================

/**
 * A tie kept by an app before data version 12 names the people whose sex the
 * research leaves unknown (`ResearchLink.sexU`: reference number → the sex
 * the app gave them, its guess or the one kept from before). The app sent
 * them as SEX U while that sex stayed; now 'unknown' is their sex: each
 * person whose sex is still the one in the map becomes unknown, one whose
 * sex the user changed since keeps it. Returns the new data, or null when no
 * person changed; `data` is not changed.
 */
export function unknownSexFromTie(data: StromData, sexU: unknown): StromData | null {
    if (!sexU || typeof sexU !== 'object') return null;
    const map = sexU as Record<string, unknown>;
    let persons: StromData['persons'] | null = null;
    for (const [id, p] of Object.entries(data.persons ?? {})) {
        const refn = p?.refn?.trim();
        if (!refn || !Object.prototype.hasOwnProperty.call(map, refn)) continue;
        if (p.gender === 'unknown' || map[refn] !== p.gender) continue;
        persons ??= { ...data.persons };
        persons[id as PersonId] = { ...p, gender: 'unknown' };
    }
    return persons ? { ...data, persons } : null;
}

/** The bridge feature of a research that keeps titles apart from the name (NPFX / NSFX; Strom Research 1.13). */
export const TITLES_FEATURE = 'person.titles';

/**
 * `/status.features` (Strom Research 1.31, spec 075): the research reads a source's place field by field — the
 * folio, the image and the call number (`_STROM_FOLIO`, `_STROM_IMAGE`, `_STROM_LOCATOR` beside the composed PAGE;
 * JSON `folio`, `image`, `callNumber`). Without it a send carries the composed PAGE alone.
 */
export const SOURCES_FIELDS_FEATURE = 'sources.fields';
/** `/status.features` (spec 075 §5): `GET/POST <token>/sources/split` and `/sources/split/undo` — the older locations split. */
export const SOURCES_SPLIT_FEATURE = 'sources.split';

/** Whether a send to this research carries the sources' place field by field (`sources.fields`); not known: no. */
export function researchSendsSourceFields(status: { features: readonly string[] | null } | null | undefined): boolean {
    return !!status?.features?.includes(SOURCES_FIELDS_FEATURE);
}

/** `/status.features`: the research takes a source sent as an entry of its reading (`_STROM_READING`) in `/sync`. */
export const READ_SYNC_FEATURE = 'read.sync';

/**
 * A source's reading marks (`_STROM_READING`, `_STROM_ENTRY`, `_STROM_SHA` on
 * the record) go to this research: only one that says it takes them. An
 * older one (or one not asked yet) gets the source as a source of the app's own.
 */
export function researchSendsReadings(status: { features: readonly string[] | null } | null | undefined): boolean {
    return !!status?.features?.includes(READ_SYNC_FEATURE);
}

/**
 * `/status.features` (Strom Research 1.35, spec 108): the archive keeps the
 * tree's own files — portraits, couples' photos and attachments — from a
 * write that says it carries all of them (`POST /sync?media=app`), and gives
 * them back by reference (`/tree.ged?images=ref&media=app`). Without it a
 * write carries them as ever and the research passes them by.
 */
export const MEDIA_APP_FEATURE = 'media.app';
/**
 * `/status.features` (Strom Research 1.35, spec 108 §3): the research keeps
 * what the app says of a file — its date (`2 _DATE`), and later its title,
 * kind and places (spec 102) — and takes a couple's original
 * (`X-Strom-Family`, `accepts.media.family`).
 */
export const MATERIAL_LINKS_FEATURE = 'material.links';

/**
 * `/status.features` (Strom Research 1.37, spec 137 K2.5): material may concern a list of people —
 * `PUT <token>/lists/<listRef>` with the list's snapshot, then each file with `X-Strom-List-Ref`.
 */
export const MEDIA_LIST_FEATURE = 'media.list';
/** `/status.features` (spec 137 §6.5): `X-Strom-List-Ref` also beside `X-Strom-Source` (material of a source for a list). */
export const MEDIA_LIST_SOURCE_FEATURE = 'media.list.source';

/** Material may go to this research for a list of people (`media.list`); not known yet: no. Gated by feature, not version. */
export function researchSendsLists(status: { features: readonly string[] | null } | null | undefined): boolean {
    return !!status?.features?.includes(MEDIA_LIST_FEATURE);
}

/** Material of a source may also concern a list (`media.list` and `media.list.source`); not known yet: no. */
export function researchSendsSourceLists(status: { features: readonly string[] | null } | null | undefined): boolean {
    return researchSendsLists(status) && !!status?.features?.includes(MEDIA_LIST_SOURCE_FEATURE);
}

/** The research keeps the app's files from a write (`media.app`); not known: no. */
export function researchKeepsAppMedia(status: { features: readonly string[] | null } | null | undefined): boolean {
    return !!status?.features?.includes(MEDIA_APP_FEATURE);
}

/** How a tree's files go in the file a research's bridge gets (see GedcomExportOptions.appMedia / mediaDates). */
export interface ResearchMediaOut {
    /** The couple's photo marked as the family's picture (`2 _PRIM Y`): a research that keeps the app's files. */
    appMedia: boolean;
    /** Each file's date (`2 _DATE`): a research that keeps what the app says of a file. */
    mediaDates: boolean;
    /** The people's contact (Person.emails as `1 RESI` / `2 EMAIL`): a research that keeps it (CONTACT_FEATURE). */
    contacts?: boolean;
    /** The app's lists, saved views and portrait crops (spec 168 U3, src/ged-lists.ts): a research that keeps them (APP_RECORDS_FEATURE). */
    appRecords?: boolean;
}

/** The research keeps the app's lists of people, saved views and portrait crops (spec 168 U3). */
export const APP_RECORDS_FEATURE = 'app.records';

/** A research that has said nothing: the files go as they always went, no contact, no app records. */
export const NO_MEDIA_FEATURES: ResearchMediaOut = { appMedia: false, mediaDates: false, contacts: false, appRecords: false };

/** How a tree's files go to this research, by its `/status.features` (not reached: as ever). */
export function researchMediaOut(status: { features: readonly string[] | null } | null | undefined): ResearchMediaOut {
    const features = status?.features ?? [];
    return { appMedia: features.includes(MEDIA_APP_FEATURE), mediaDates: features.includes(MATERIAL_LINKS_FEATURE),
        contacts: features.includes(CONTACT_FEATURE), appRecords: features.includes(APP_RECORDS_FEATURE) };
}

/**
 * Does a write of this tree say it carries every file of the tree
 * (`POST /sync?media=app`, spec 108 P4)? Then the archive takes off a file
 * the tree no longer has. Only to a research that keeps the app's files, and
 * only while the tree holds the research's files too: with images not taken
 * (the import setting off, or its last load without them) it lacks the ones
 * the research gave, and a write must never take those off — it only adds.
 */
export function researchSendDeclaresMedia(
    status: { features: readonly string[] | null } | null | undefined,
    tree: { importImages: boolean; loadedWithoutImages: boolean },
): boolean {
    return researchKeepsAppMedia(status) && tree.importImages && !tree.loadedWithoutImages;
}

/** The address a write goes to: `<base>/sync`, with `?media=app` when it says it carries every file. */
export function researchSyncUrl(base: string, declaresMedia: boolean): string {
    return `${base}/sync${declaresMedia ? '?media=app' : ''}`;
}

/**
 * The tree's files have not reached the archive yet (spec 108 K2.7): a tree
 * with portraits, couples' photos or attachments, linked to a research that
 * keeps them, that has not gone there in a write that said it carries them.
 * Then one write goes by itself even with nothing else to send — once, the
 * mark kept by the research it went to (`sentTo`, ResearchAutoState.appMediaSent).
 */
export function researchMediaFirstSendDue(o: { declares: boolean; hasMedia: boolean; researchId: string; sentTo: string | undefined }): boolean {
    return o.declares && o.hasMedia && o.sentTo !== o.researchId;
}

/**
 * After a version with the tree's own files was loaded (spec 108 §5): the
 * research its archive holds every file of the tree for (ResearchAutoState.appMediaSent),
 * or undefined — files of the tree's own were carried over because the
 * archive lacks them (`carried`, carryOverMedia), so one write with them is
 * due again (researchMediaFirstSendDue) and they reach it without an edit.
 */
export function researchMediaSentAfterReturn(researchId: string, carried: number): string | undefined {
    return carried > 0 ? undefined : researchId;
}

/** How a GEDCOM writes the titles of a name (see GedcomExportOptions.titles in ged-exporter.ts). */
export type TitlesInGedcom = 'line' | 'tags' | 'none';

/**
 * How the titles go into a GEDCOM for a research, by its `/status`: one that
 * says `person.titles` gets them as any program does ('line'); one that
 * answered without it (1.12 and before) none (its reader takes a title in the
 * NAME line for a part of the given name, and the next load would add the
 * title again: B-1) — they stay in the app (keepTitles); one not asked yet
 * gets them in NPFX / NSFX only ('tags'), which both kinds read right.
 */
export function researchGedcomTitles(status: { features: readonly string[] | null } | null | undefined): TitlesInGedcom {
    if (!status) return 'tags';
    return status.features?.includes(TITLES_FEATURE) ? 'line' : 'none';
}

/**
 * Titles before and after the name (Person.titleBefore / titleAfter) that a
 * research version lacks: a research that does not know titles (no
 * `person.titles` in its features; 1.12 reads no NPFX / NSFX) leaves them out
 * of every version, so each person keeps the titles of the previous state,
 * matched by REFN (as stabilizeIds matches them). A title the research's
 * version has stays. `features`: the research's (`/status.features`; not
 * known = an older research). With `person.titles` the research decides
 * them, a removed title included, once it has had them (`received`:
 * researchHasTitles): `next` comes back as it is. A research that knows
 * titles but never got this tree's (they stayed here while it was 1.12, or
 * the tree went over before it said so: B18-1) lacks them because they never
 * came, not because anybody took them off — they stay as with an older one.
 *
 * Idempotent: a kept title never doubles in the name. Such a research may
 * hold it as a part of the name (a NAME line with the title, read by 1.12 as
 * "Ing. Josef st."; an app before the fix sent it so, and each load and send
 * added one more: B-1) — every copy of the title at the start of the given
 * name (the title before) or at the end of the given name or the surname
 * (the title after), word by word, comes off, as long as some name is left.
 * Returns a new object when any person changed; neither input is changed.
 */
export function keepTitles(next: StromData, previous: StromData, features: readonly string[] | null | undefined, received = false): StromData {
    if (features?.includes(TITLES_FEATURE) && received) return next;
    const prevByRefn = uniqueRefns(previous);
    if (prevByRefn.size === 0) return next;
    let persons: StromData['persons'] | null = null;
    for (const [refn, id] of uniqueRefns(next)) {
        const prevId = prevByRefn.get(refn);
        const was = prevId ? previous.persons[prevId] : undefined;
        if (!was) continue;
        const p = (persons ?? next.persons)[id];
        const before = was.titleBefore?.trim() ?? '';
        const after = was.titleAfter?.trim() ?? '';
        if (!before && !after) continue;
        const firstName = withoutTitleWords(withoutTitleWords(p.firstName ?? '', before, 'start'), after, 'end');
        const lastName = withoutTitleWords(p.lastName ?? '', after, 'end');
        const changed: Partial<typeof p> = {};
        if (firstName !== (p.firstName ?? '')) changed.firstName = firstName;
        if (lastName !== (p.lastName ?? '')) changed.lastName = lastName;
        if (before && !p.titleBefore?.trim()) changed.titleBefore = was.titleBefore;
        if (after && !p.titleAfter?.trim()) changed.titleAfter = was.titleAfter;
        if (Object.keys(changed).length === 0) continue;
        persons ??= { ...next.persons };
        persons[id] = { ...p, ...changed };
    }
    return persons ? { ...next, persons } : next;
}

/**
 * The kinds of the other forms of the name (Person.nameFormKinds, spec 178
 * K11) are the app's: the research keeps the forms (GEDCOM NAME TYPE aka,
 * NICK) but may give them back without their kind. A form that comes back
 * without one keeps the kind it had here (same person by REFN, same form); a
 * form the research gave a kind of its own keeps that, one it took away goes.
 */
export function keepNameFormKinds(next: StromData, previous: StromData): StromData {
    const prevByRefn = uniqueRefns(previous);
    if (prevByRefn.size === 0) return next;
    let persons: StromData['persons'] | null = null;
    for (const [refn, id] of uniqueRefns(next)) {
        const prevId = prevByRefn.get(refn);
        const was = prevId ? previous.persons[prevId] : undefined;
        if (!was?.nameFormKinds) continue;
        const p = (persons ?? next.persons)[id];
        if (!p.nameVariants?.length) continue;
        const kinds = { ...was.nameFormKinds, ...(p.nameFormKinds ?? {}) };
        const tidy = tidyNameFormKinds(p.nameVariants, kinds);
        if (JSON.stringify(tidy ?? {}) === JSON.stringify(p.nameFormKinds ?? {})) continue;
        persons ??= { ...next.persons };
        persons[id] = { ...p, ...(tidy ? { nameFormKinds: tidy } : {}) };
    }
    return persons ? { ...next, persons } : next;
}

/**
 * Whether the research has had this tree's titles: it keeps them
 * (`person.titles` in `features`) and they went there in a NAME line with
 * NPFX / NSFX that it wrote, or its version had them all
 * (ResearchLink.titlesIn) — and the send that took them is not taken back
 * there since. Until then a title its version lacks never came (B18-1).
 */
export function researchHasTitles(link: Pick<ResearchLink, 'titlesIn' | 'sent'> | null | undefined, features: readonly string[] | null | undefined): boolean {
    if (!features?.includes(TITLES_FEATURE) || !link?.titlesIn) return false;
    return !(link.sent?.state === 'undone' && !!link.sent.intake && link.sent.intake === link.titlesIn);
}

/** Someone in the tree has a title before or after the name. */
export function hasTitles(data: StromData | null | undefined): boolean {
    return Object.values(data?.persons ?? {}).some(p => !!(p?.titleBefore?.trim() || p?.titleAfter?.trim()));
}

/**
 * The tree without any titles: what a research holds of it when they never
 * went there (B18-1). `data` itself when nobody has one.
 */
export function withoutTitles(data: StromData): StromData {
    let persons: StromData['persons'] | null = null;
    for (const [id, p] of Object.entries(data.persons ?? {})) {
        if (p?.titleBefore === undefined && p?.titleAfter === undefined) continue;
        const { titleBefore: _b, titleAfter: _a, ...rest } = p;
        persons ??= { ...data.persons };
        persons[id as PersonId] = rest as Person;
    }
    return persons ? { ...data, persons } : data;
}

/**
 * `tree` with the names of the research's version `research` (its given
 * name, surname and titles) wherever their titles differ, matched by REFN:
 * what the research holds of a tree that keepTitles gave the titles it never
 * got (B18-1) — the base of the changes to send, so those titles go with the
 * next send. `tree` itself when nothing differs.
 */
export function withResearchTitles(tree: StromData, research: StromData): StromData {
    const theirs = uniqueRefns(research);
    if (theirs.size === 0) return tree;
    const keys = ['firstName', 'lastName', 'titleBefore', 'titleAfter'] as const;
    let persons: StromData['persons'] | null = null;
    for (const [refn, id] of uniqueRefns(tree)) {
        const rid = theirs.get(refn);
        const r = rid ? research.persons[rid] : undefined;
        const p = tree.persons[id];
        if (!r || !p) continue;
        if ((p.titleBefore ?? '') === (r.titleBefore ?? '') && (p.titleAfter ?? '') === (r.titleAfter ?? '')) continue;
        const next = { ...p } as Record<string, unknown>;
        for (const k of keys) {
            if (r[k] === undefined) delete next[k];
            else next[k] = r[k];
        }
        persons ??= { ...tree.persons };
        persons[id] = next as unknown as Person;
    }
    return persons ? { ...tree, persons } : tree;
}

/** The bridge feature of a research that keeps a name's kind married apart (reads `2 TYPE married` from the app). */
export const MARRIED_SURNAME_FEATURE = 'person.marriedSurname';

/**
 * The surname after marriage (Person.marriedSurname) that a research
 * version lacks. The app sends it as a second NAME with `2 TYPE married`; a
 * research that does not keep the kind (no `person.marriedSurname` in its
 * `features`; not known = an older research) stores it as one more spelling
 * and gives it back as a bare NAME, which reads as a name variant. So each
 * person keeps the surname after marriage of the previous state, matched by
 * REFN (as stabilizeIds matches them), and the bare variant that only
 * repeats it ("Marie Nováková") goes. One the research's version has stays.
 *
 * With the feature the research decides, a removed one included — except
 * where its version still has the name only as that bare spelling: it got
 * it while it did not keep the kind, so it never had it as married.
 * `received`: the research has had the tree's surnames after marriage as
 * such; then `next` comes back as it is.
 * The suggestion the person editor was told not to offer again
 * (Person.dismissedMarriedSuggestion) is the app's own and always carried
 * over (keepDismissedMarriedSuggestions), whatever the research knows; which
 * surname the person goes by (Person.primaryName) is carried over from a
 * research that does not keep it (keepPrimaryName).
 * Returns a new object when any person changed; neither input is changed.
 */
export function keepMarriedSurname(next: StromData, previous: StromData, features: readonly string[] | null | undefined, received = false): StromData {
    return keepPrimaryName(keepDismissedMarriedSuggestions(keepMarriedSurnameField(next, previous, features, received), previous), previous, features);
}

/**
 * The bridge feature of a research that keeps the order of a person's
 * marriages (spec 152 K3.2): the order of the person's FAMS lines and
 * `1 _STROM_FAMS_ORDER MANUAL` both ways.
 */
export const MARRIAGE_ORDER_FEATURE = 'person.marriageOrder';

/**
 * The order of each person's unions (Person.partnerships) and the mark of an
 * order set by hand (Person.marriageOrderManual) when a research version
 * comes in. A research without `person.marriageOrder` in its `features` (not
 * known = an older research) gives the families back in an order of its own
 * and without the mark: each person of `next` takes the previous state's
 * order and mark, matched by REFN, its unions matched by the partner's REFN
 * (`next` has fresh ids before stabilizeIds); a union the previous state did
 * not have goes after the others in the version's order. With the feature
 * the research decides and `next` comes back as it is. Returns a new object
 * when any person changed; neither input is changed.
 */
export function keepMarriageOrder(next: StromData, previous: StromData, features: readonly string[] | null | undefined): StromData {
    if (features?.includes(MARRIAGE_ORDER_FEATURE)) return next;
    const prevByRefn = uniqueRefns(previous);
    if (prevByRefn.size === 0) return next;
    /** The partner's REFN of each of the person's unions, in the person's order (null: a partner without one). */
    const partnerRefns = (data: StromData, personId: PersonId): Array<{ uid: PartnershipId; refn: string | null }> =>
        (data.persons[personId]?.partnerships ?? []).map(uid => {
            const u = data.partnerships?.[uid];
            const other = u ? (u.person1Id === personId ? u.person2Id : u.person1Id) : undefined;
            return { uid, refn: (other && data.persons[other]?.refn?.trim()) || null };
        });
    let persons: StromData['persons'] | null = null;
    for (const [refn, id] of uniqueRefns(next)) {
        const prevId = prevByRefn.get(refn);
        const was = prevId ? previous.persons[prevId] : undefined;
        const p = next.persons[id];
        if (!was || !p) continue;
        const theirs = partnerRefns(next, id);
        const taken = new Set<PartnershipId>();
        const order: PartnershipId[] = [];
        for (const { refn: partner } of partnerRefns(previous, prevId!)) {
            if (!partner) continue;
            const hit = theirs.find(t => t.refn === partner && !taken.has(t.uid));
            if (hit) { taken.add(hit.uid); order.push(hit.uid); }
        }
        for (const t of theirs) if (!taken.has(t.uid)) order.push(t.uid);
        const manual = was.marriageOrderManual === true && order.length >= 2;
        const sameOrder = order.every((uid, i) => p.partnerships[i] === uid);
        if (sameOrder && manual === (p.marriageOrderManual === true)) continue;
        const changed: Person = { ...p, partnerships: order };
        if (manual) changed.marriageOrderManual = true;
        else delete changed.marriageOrderManual;
        persons ??= { ...next.persons };
        persons[id] = changed;
    }
    return persons ? { ...next, persons } : next;
}

/** Someone's order of marriages is set by hand (Person.marriageOrderManual, spec 152). */
export function hasManualMarriageOrder(data: StromData | null | undefined): boolean {
    return Object.values(data?.persons ?? {}).some(p => p?.marriageOrderManual === true);
}

/**
 * `research` (the research's version kept here) with `tree`'s order of
 * marriages: each person whose only difference is that order — the same
 * unions in another order, the mark of an order set by hand, the time of the
 * edit — takes `tree`'s person. What a research without `person.marriageOrder`
 * holds of a tree whose order it cannot keep. `research` itself when no
 * person is such.
 */
export function withMarriageOrderOf(research: StromData, tree: StromData): StromData {
    let persons: StromData['persons'] | null = null;
    for (const [id, here] of Object.entries(tree.persons ?? {})) {
        const there = research.persons?.[id as PersonId];
        if (!here || !there || here === there) continue;
        const a = here.partnerships ?? [], b = there.partnerships ?? [];
        if (a.length !== b.length || a.every((u, i) => b[i] === u) && (here.marriageOrderManual === true) === (there.marriageOrderManual === true)) continue;
        const setB = new Set(b);
        if (!a.every(u => setB.has(u))) continue;
        const bare = (p: Person): Person => {
            const { partnerships: _p, marriageOrderManual: _m, changedAt: _c, ...rest } = p;
            return rest as Person;
        };
        if (JSON.stringify(bare(here)) !== JSON.stringify(bare(there))) continue;
        persons ??= { ...research.persons };
        persons[id as PersonId] = here;
    }
    return persons ? { ...research, persons } : research;
}

/** Something said of a house that a research without houses does not keep: a name or a location kept hidden. */
export function hasHouseWords(data: StromData | null | undefined): boolean {
    return Object.values(data?.houses ?? {}).some(h => !!h?.name?.trim() || h?.hideLocation === true);
}

/** What of the tree a research does not keep: titles (`person.titles`), houses (`house`), an order of marriages set by hand. */
export type ResearchLost = 'titles' | 'houses' | 'order';

/**
 * What the tree holds that a research with these `features` does not keep
 * (1.12 no titles; 1.37 no houses, no order of marriages set by hand): it
 * stays in the app only (prod 3.33.0 N3). Features not known: nothing.
 */
export function researchLosesOf(data: StromData | null | undefined, features: readonly string[] | null | undefined): ResearchLost[] {
    if (!features) return [];
    const lost: ResearchLost[] = [];
    if (!features.includes(TITLES_FEATURE) && hasTitles(data)) lost.push('titles');
    if (!features.includes('house') && hasHouseWords(data)) lost.push('houses');
    if (!features.includes(MARRIAGE_ORDER_FEATURE) && hasManualMarriageOrder(data)) lost.push('order');
    return lost;
}

/** The bridge feature of a research that keeps the name a person goes by (`2 _STROM_PRIMARY Y` under a NAME). */
export const PRIMARY_NAME_FEATURE = 'person.primary';

/**
 * The bridge feature of a research that keeps both surnames as one official
 * name (Person.primaryName 'both', `2 _STROM_PRIMARY BOTH`, spec 192;
 * docs/ZADANI_VYZKUM_dvojite-prijmeni.md §3).
 */
export const PRIMARY_BOTH_FEATURE = 'person.primary.both';

/**
 * Which surname a person goes by (Person.primaryName) that a research version
 * lacks. A research without `person.primary` in its `features` (not known =
 * an older research) does not keep the mark the app sends and gives the names
 * back without it: each person keeps the previous state's choice, matched by
 * REFN (as keepMarriedSurname matches them), as long as it still has a
 * married surname (none without one); a choice the version has stays. With
 * the feature the research decides (a removed mark included) — except both
 * surnames (spec 192), which only a research with `person.primary.both`
 * keeps: from one without it a person keeps 'both' while the version has no
 * choice of its own. With both features `next` comes back as it is. Returns
 * a new object when any person changed; neither input is changed.
 */
export function keepPrimaryName(next: StromData, previous: StromData, features: readonly string[] | null | undefined): StromData {
    const knowsMark = !!features?.includes(PRIMARY_NAME_FEATURE);
    if (knowsMark && features?.includes(PRIMARY_BOTH_FEATURE)) return next;
    const prevByRefn = uniqueRefns(previous);
    if (prevByRefn.size === 0) return next;
    let persons: StromData['persons'] | null = null;
    for (const [refn, id] of uniqueRefns(next)) {
        const prevId = prevByRefn.get(refn);
        const was = prevId ? previous.persons[prevId] : undefined;
        if (!was || !isPrimaryName(was.primaryName)) continue;
        if (knowsMark && was.primaryName !== 'both') continue;
        const p = next.persons[id];
        if (!p || !p.marriedSurname?.trim() || isPrimaryName(p.primaryName)) continue;
        persons ??= { ...next.persons };
        persons[id] = { ...p, primaryName: was.primaryName };
    }
    return persons ? { ...next, persons } : next;
}

function keepMarriedSurnameField(next: StromData, previous: StromData, features: readonly string[] | null | undefined, received: boolean): StromData {
    const knows = !!features?.includes(MARRIED_SURNAME_FEATURE);
    if (knows && received) return next;
    const prevByRefn = uniqueRefns(previous);
    if (prevByRefn.size === 0) return next;
    const key = (v: string): string => v.replace(/\//g, ' ').replace(/\s+/g, ' ').trim().normalize('NFC').toLocaleLowerCase();
    let persons: StromData['persons'] | null = null;
    for (const [refn, id] of uniqueRefns(next)) {
        const prevId = prevByRefn.get(refn);
        const was = prevId ? previous.persons[prevId] : undefined;
        const married = was?.marriedSurname?.trim();
        if (!was || !married) continue;
        const p = next.persons[id];
        if (p.marriedSurname?.trim()) continue;
        const repeats = new Set([key(`${p.firstName ?? ''} ${married}`), key(`${was.firstName ?? ''} ${married}`)]);
        const variants = p.nameVariants ?? [];
        const kept = variants.filter(v => !repeats.has(key(v)));
        // A research that keeps the kind and has no such spelling took it off.
        if (knows && kept.length === variants.length) continue;
        const changed: Person = { ...p, marriedSurname: was.marriedSurname };
        if (was.marriedFirstName) changed.marriedFirstName = was.marriedFirstName;
        if (kept.length > 0) changed.nameVariants = kept;
        else delete changed.nameVariants;
        persons ??= { ...next.persons };
        persons[id] = changed;
    }
    return persons ? { ...next, persons } : next;
}

/**
 * Person.dismissedMarriedSuggestion is the app's own: a research never has
 * it, so a research version would drop it and the person editor would offer
 * the same surname after marriage again. Each person of `next` keeps the
 * previous state's, matched by REFN, else by the same id (already
 * stabilized), else (no REFN yet) by matchUnlinkedPersons. One `next`
 * already has stays. Returns a new object when any person changed; neither
 * input is changed.
 */
export function keepDismissedMarriedSuggestions(next: StromData, previous: StromData): StromData {
    const dismissed = Object.entries(previous.persons ?? {}).filter(([, p]) => p?.dismissedMarriedSuggestion);
    if (dismissed.length === 0) return next;
    const prevToNext = new Map<string, string>();
    const nextByRefn = uniqueRefns(next);
    for (const [refn, prevId] of uniqueRefns(previous)) {
        const nextId = nextByRefn.get(refn);
        if (nextId) prevToNext.set(prevId, nextId);
    }
    const unlinked = matchUnlinkedPersons(next, previous);
    let persons: StromData['persons'] | null = null;
    for (const [prevId, was] of dismissed) {
        const sameId = next.persons?.[prevId as PersonId] && (!was.refn?.trim() || next.persons[prevId as PersonId].refn?.trim() === was.refn.trim());
        const nextId = (prevToNext.get(prevId) ?? (sameId ? prevId : unlinked.get(prevId))) as PersonId | undefined;
        const p = nextId ? next.persons[nextId] : undefined;
        if (!nextId || !p || p.dismissedMarriedSuggestion) continue;
        persons ??= { ...next.persons };
        persons[nextId] = { ...p, dismissedMarriedSuggestion: was.dismissedMarriedSuggestion };
    }
    return persons ? { ...next, persons } : next;
}

/**
 * The research reads and writes the people's contact (Person.emails, spec 134
 * K0.10): `1 RESI` / `2 EMAIL` both ways. Without it (an older research) the
 * app sends no contact (it would come back as a residence with no place) and
 * keeps the contact itself (keepContacts).
 */
export const CONTACT_FEATURE = 'person.contact';

/**
 * The people's contact (Person.emails) when a research version comes in. A
 * research without `person.contact` in its `features` (not known = an older
 * research) never had it: each person of `next` takes the previous state's
 * contact (none included: one taken off in the app stays off), matched by
 * REFN, else by the same id, else (no REFN yet) by matchUnlinkedPersons; a
 * person new from the research keeps what its version gave. With the feature
 * the research decides and `next` comes back as it is. Returns a new object
 * when any person changed; neither input is changed.
 */
export function keepContacts(next: StromData, previous: StromData, features: readonly string[] | null | undefined): StromData {
    if (features?.includes(CONTACT_FEATURE)) return next;
    const prevToNext = new Map<string, string>();
    const nextByRefn = uniqueRefns(next);
    for (const [refn, prevId] of uniqueRefns(previous)) {
        const nextId = nextByRefn.get(refn);
        if (nextId) prevToNext.set(prevId, nextId);
    }
    let unlinked: Map<string, string> | null = null;
    let persons: StromData['persons'] | null = null;
    const taken = new Set<string>();
    for (const [prevId, was] of Object.entries(previous.persons ?? {})) {
        if (!was) continue;
        const sameId = next.persons?.[prevId as PersonId] && (!was.refn?.trim() || next.persons[prevId as PersonId].refn?.trim() === was.refn.trim());
        let nextId = prevToNext.get(prevId) ?? (sameId ? prevId : undefined);
        if (!nextId) nextId = (unlinked ??= matchUnlinkedPersons(next, previous)).get(prevId);
        const p = nextId ? next.persons[nextId as PersonId] : undefined;
        if (!nextId || !p || taken.has(nextId)) continue;
        taken.add(nextId);
        if ((p.emails ?? []).join('\n') === (was.emails ?? []).join('\n')) continue;
        persons ??= { ...next.persons };
        const changed: Person = { ...p };
        if (was.emails?.length) changed.emails = [...was.emails]; else delete changed.emails;
        persons[nextId as PersonId] = changed;
    }
    return persons ? { ...next, persons } : next;
}

/**
 * The surname-variant groups (StromData.surnameVariants) are the tree's own
 * and go to the research in the header NOTE (ged-exporter.ts), but a research
 * that does not read that NOTE sends a version without them, and loading it
 * dropped every group. A version whose file has the groups marker is the
 * research's word (it merged them with what it got), even an empty list (its
 * "none"), and is taken as it is; one without the marker keeps the previous
 * state's. Returns `next` itself when nothing is carried; neither input is
 * changed.
 */
export function keepSurnameVariants(next: StromData, previous: StromData): StromData {
    let out = next;
    const groups = previous.surnameVariants;
    if (next.surnameVariants === undefined && groups?.length) {
        out = { ...out, surnameVariants: groups.map(g => [...g]) };
    }
    // The rejected suggestions the same way: no marker keeps the tree's, a
    // marker (even empty) is the research's list, which keeps the details
    // (id, date) the tree knows of the same forms.
    const rejections = withRejectionDetails(next.surnameRejections, previous.surnameRejections);
    if (rejections !== next.surnameRejections) out = { ...out, surnameRejections: rejections };
    return out;
}

/**
 * The lineage corrections (StromData.lineageOverrides) the same way as the
 * surname groups: a version whose file has the `_STROM_LINES` header mark is
 * the research's word, even with no person tagged (parsed as an empty
 * object); one without the mark keeps the previous state's corrections.
 * The names of lineages given by hand (spec 207) have a mark of their own,
 * `_STROM_LINE_NAMES`: a research that does not know them returns the
 * corrections without it, and the tree keeps its names (of the people still
 * in it). Returns `next` itself when nothing is carried; neither input is changed.
 */
export function keepLineageOverrides(next: StromData, previous: StromData): StromData {
    const o = previous.lineageOverrides;
    const said = next.lineageOverrides;
    const kept = said === undefined && (o?.founders?.length || o?.notCarriers?.length) ? {
        ...(o.founders?.length ? { founders: [...o.founders] } : {}),
        ...(o.notCarriers?.length ? { notCarriers: [...o.notCarriers] } : {}),
    } : undefined;
    // The people the version no longer has: their lineage keeps the name under who is left of it.
    // The version has ids of its own here; the names go by them, stabilizeIds gives the tree's back.
    let names: Record<string, string> | undefined;
    if (said?.names === undefined && Object.keys(o?.names ?? {}).length) {
        const here = personsPrevToNext(next, previous);
        const left = lineNamesWithout(previous, id => !here.has(id));
        if (left) names = Object.fromEntries(Object.entries(left).map(([id, name]) => [here.get(id)!, name]));
    }
    // A version without the names' mark says nothing of them: the word stays the tree's.
    const known = !!previous.lineNamesKnown && !next.lineNamesKnown;
    if (!kept && !names && !known) return next;
    return {
        ...next, ...(known ? { lineNamesKnown: true as const } : {}),
        ...(kept || names ? { lineageOverrides: { ...(kept ?? said), ...(names ? { names } : {}) } } : {}),
    };
}

/**
 * `name` without every copy of `title` at its start (or end), compared word
 * by word (a comma after a word aside: GEDCOM lists titles with commas,
 * "Prof., Dr."); never down to no word. `name` as it was when none is there.
 */
function withoutTitleWords(name: string, title: string, end: 'start' | 'end'): string {
    const key = (w: string): string => w.replace(/,+$/, '').normalize('NFC');
    const t = title.split(/\s+/).map(key).filter(Boolean);
    if (t.length === 0) return name;
    let words = name.trim().split(/\s+/).filter(Boolean);
    let cut = false;
    while (words.length > t.length) {
        const at = end === 'start' ? 0 : words.length - t.length;
        if (!t.every((w, i) => key(words[at + i]) === w)) break;
        words = end === 'start' ? words.slice(t.length) : words.slice(0, at);
        cut = true;
    }
    if (!cut) return name;
    // "Novák, Ph.D.": the comma before a title after the name goes with it.
    return end === 'end' ? words.join(' ').replace(/,+$/, '') : words.join(' ');
}

/**
 * Each person of `previous` mapped to the same person in `next` (a version of the research, its own ids), as
 * keepContacts matches them: by REFN, else by the same id, else (no REFN yet) by matchUnlinkedPersons; a person
 * with no match is left out. Neither input is changed.
 */
export function personsPrevToNext(next: StromData, previous: StromData): Map<string, string> {
    const out = new Map<string, string>();
    const nextByRefn = uniqueRefns(next);
    for (const [refn, prevId] of uniqueRefns(previous)) {
        const nextId = nextByRefn.get(refn);
        if (nextId) out.set(prevId, nextId);
    }
    let unlinked: Map<string, string> | null = null;
    const taken = new Set(out.values());
    for (const [prevId, was] of Object.entries(previous.persons ?? {})) {
        if (!was || out.has(prevId)) continue;
        const sameId = next.persons?.[prevId as PersonId] && (!was.refn?.trim() || next.persons[prevId as PersonId].refn?.trim() === was.refn.trim());
        const nextId = sameId ? prevId : (unlinked ??= matchUnlinkedPersons(next, previous)).get(prevId);
        if (!nextId || !next.persons?.[nextId as PersonId] || taken.has(nextId)) continue;
        taken.add(nextId);
        out.set(prevId, nextId);
    }
    return out;
}

/** Reference numbers that occur exactly once, mapped to their person id. */
function uniqueRefns(data: StromData): Map<string, PersonId> {
    const seen = new Map<string, PersonId | null>();
    for (const [id, p] of Object.entries(data.persons ?? {})) {
        const refn = p?.refn?.trim();
        if (!refn) continue;
        seen.set(refn, seen.has(refn) ? null : id as PersonId);
    }
    const out = new Map<string, PersonId>();
    for (const [refn, id] of seen) if (id) out.set(refn, id);
    return out;
}

/**
 * The importer gives every person a new id on each import. Carry over the ids
 * of the previous state, matched by the research's own person numbers (REFN),
 * so the focus, the last-viewed person and the highlight survive an update.
 * Couples follow their two people, sources their SOUR REFN. Returns a new
 * object; the input is kept.
 */
export function stabilizeIds(next: StromData, previous: StromData): StromData {
    return runToEnd(stabilizeIdsSteps(next, previous));
}

/** stabilizeIds in parts: the same result, the page let go between its steps and records. */
export function* stabilizeIdsSteps(next: StromData, previous: StromData): Generator<void, StromData, void> {
    const map = new Map<string, string>();
    const prevByRefn = uniqueRefns(previous);
    const nextByRefn = uniqueRefns(next);
    const nextIds = new Set<string>([
        ...Object.keys(next.persons ?? {}),
        ...Object.keys(next.partnerships ?? {}),
        ...Object.keys(next.sources ?? {}),
    ]);

    for (const [refn, newId] of nextByRefn) {
        const oldId = prevByRefn.get(refn);
        if (!oldId || oldId === newId) continue;
        // Never let a carried-over id collide with another record's id.
        if (nextIds.has(oldId)) continue;
        map.set(newId, oldId);
    }
    // A person without a number (a placeholder for an unknown partner, a
    // person the importer made up) is the same person when the numbered
    // people around them are the same: their name and their numbered
    // parents, children and partners (the unnumbered ones get new ids too).
    const noRefnKeys = (data: StromData, remap: boolean): Map<string, string> => {
        const numbered = (x: string) => !!data.persons?.[x as PersonId]?.refn?.trim();
        const id = (x: string) => (remap ? (map.get(x) ?? x) : x);
        const partners = new Map<string, string[]>();
        for (const ps of Object.values(data.partnerships ?? {})) {
            if (!ps?.person1Id || !ps?.person2Id) continue;
            (partners.get(ps.person1Id) ?? partners.set(ps.person1Id, []).get(ps.person1Id)!).push(ps.person2Id);
            (partners.get(ps.person2Id) ?? partners.set(ps.person2Id, []).get(ps.person2Id)!).push(ps.person1Id);
        }
        const seen = new Map<string, string | null>();
        for (const [pid, p] of Object.entries(data.persons ?? {})) {
            if (!p || p.refn?.trim()) continue;
            const ids = (v: readonly string[] | undefined) => (v ?? []).filter(numbered).map(id).sort().join(',');
            const near = [ids(p.parentIds), ids(p.childIds), ids(partners.get(pid))];
            if (near.every(n => !n)) continue;
            const key = [p.isPlaceholder ? 1 : 0, p.gender, p.firstName ?? '', p.lastName ?? '', ...near].join('\u0000');
            seen.set(key, seen.has(key) ? null : pid);
        }
        const out = new Map<string, string>();
        for (const [k, pid] of seen) if (pid) out.set(k, pid);
        return out;
    };
    yield;
    const prevNoRefn = noRefnKeys(previous, false);
    yield;
    const takenPersons = new Set(map.values());
    for (const [key, newId] of noRefnKeys(next, true)) {
        const oldId = prevNoRefn.get(key);
        if (!oldId || oldId === newId || nextIds.has(oldId) || takenPersons.has(oldId)) continue;
        map.set(newId, oldId);
        takenPersons.add(oldId);
    }

    const pairKey = (a: string | null | undefined, b: string | null | undefined, remap: boolean): string | null => {
        if (!a || !b) return null;
        const x = remap ? (map.get(a) ?? a) : a;
        const y = remap ? (map.get(b) ?? b) : b;
        return x < y ? `${x}|${y}` : `${y}|${x}`;
    };
    const uniquePairs = (data: StromData, remap: boolean): Map<string, string> => {
        const seen = new Map<string, string | null>();
        for (const [id, ps] of Object.entries(data.partnerships ?? {})) {
            const key = pairKey(ps?.person1Id, ps?.person2Id, remap);
            if (!key) continue;
            seen.set(key, seen.has(key) ? null : id);
        }
        const out = new Map<string, string>();
        for (const [k, id] of seen) if (id) out.set(k, id);
        return out;
    };
    // Sources (register entries) follow the research's own record numbers too,
    // so citations and an open source viewer keep pointing at the same entry.
    const sourceRefns = (data: StromData): Map<string, string> => {
        const seen = new Map<string, string | null>();
        for (const [id, src] of Object.entries(data.sources ?? {})) {
            if (!src?.refn) continue;
            seen.set(src.refn, seen.has(src.refn) ? null : id);
        }
        const out = new Map<string, string>();
        for (const [refn, id] of seen) if (id) out.set(refn, id);
        return out;
    };
    yield;
    const prevSources = sourceRefns(previous);
    for (const [refn, newId] of sourceRefns(next)) {
        const oldId = prevSources.get(refn);
        if (!oldId || oldId === newId || nextIds.has(oldId)) continue;
        map.set(newId, oldId);
    }
    // An entry the user made in the app comes back with the research's number:
    // the same title, archive, page and wording is the same entry. The page is
    // the composed PAGE (spec 075): the same whether the research gave the
    // folio and image back as fields or, an older one, as words of the location.
    const entryKey = (src: Source): string =>
        [src.title, src.repository, sourcePlaceKey(src), src.transcript].map(v => (v ?? '').trim().toLowerCase()).join('\u0000');
    yield;
    const prevUnnumbered = new Map<string, string | null>();
    for (const [id, src] of Object.entries(previous.sources ?? {})) {
        if (!src || src.refn) continue;
        const key = entryKey(src);
        prevUnnumbered.set(key, prevUnnumbered.has(key) ? null : id);
    }
    const taken = new Set(map.values());
    for (const [newId, src] of Object.entries(next.sources ?? {})) {
        if (!src?.refn || map.has(newId)) continue;
        const oldId = prevUnnumbered.get(entryKey(src));
        if (!oldId || oldId === newId || nextIds.has(oldId) || taken.has(oldId)) continue;
        map.set(newId, oldId);
        taken.add(oldId);
    }
    // A source without a number on both sides — the source of its own a
    // citation of another page or date gets at every reading (the file
    // has no id for it), or an entry made in the app the research has not
    // numbered — is the same entry when all it says is the same. Only where
    // that is unique on both sides: two such entries are never joined.
    const unnumberedKey = (src: Source): string => {
        const text = [src.title, src.repository, src.callNumber, sourcePlaceKey(src), src.url, src.note, src.recordDate, src.transcript]
            .map(v => (v ?? '').trim());
        return [...text, src.quality ?? '', JSON.stringify(src.gedcomExtra ?? [])].join('\u0000');
    };
    const uniqueUnnumbered = (data: StromData, keep: (id: string) => boolean): Map<string, string> => {
        const seen = new Map<string, string | null>();
        for (const [id, src] of Object.entries(data.sources ?? {})) {
            if (!src || src.refn || !keep(id)) continue;
            const key = unnumberedKey(src);
            seen.set(key, seen.has(key) ? null : id);
        }
        const out = new Map<string, string>();
        for (const [k, id] of seen) if (id) out.set(k, id);
        return out;
    };
    yield;
    const prevPlain = uniqueUnnumbered(previous, id => !taken.has(id) && !nextIds.has(id));
    for (const [key, newId] of uniqueUnnumbered(next, id => !map.has(id) && !previous.sources?.[id])) {
        const oldId = prevPlain.get(key);
        if (!oldId || taken.has(oldId)) continue;
        map.set(newId, oldId);
        taken.add(oldId);
    }

    yield;
    const prevPairs = uniquePairs(previous, false);
    for (const [key, newId] of uniquePairs(next, true)) {
        const oldId = prevPairs.get(key);
        if (!oldId || oldId === newId || nextIds.has(oldId)) continue;
        map.set(newId, oldId);
    }

    // An event read from a GEDCOM gets a new id at every reading (the file
    // has none of its own), and so do its participants and a couple's own
    // (the wedding's witnesses): one that says exactly the same as one of
    // the same person or couple before keeps that one's id (identical ones in
    // their order). A changed one keeps its new id; its facts (`event:<id>`
    // keys) follow the id (remapId).
    type Item = { id?: string; participants?: readonly Item[] };
    type Holder = { events?: readonly Item[]; participants?: readonly Item[] };
    const holders = (data: StromData): [string, Holder | undefined][] =>
        [...Object.entries(data.persons ?? {}), ...Object.entries(data.partnerships ?? {})];
    /** Ids inside `next` an old id must not take over. */
    const innerIds = new Set<string>();
    const collect = (items: readonly Item[] | undefined): void => {
        for (const x of items ?? []) {
            if (x?.id) innerIds.add(x.id);
            collect(x?.participants);
        }
    };
    for (const [, h] of holders(next)) { collect(h?.events); collect(h?.participants); }
    /** What an item says: all but its id and its participants' ids. */
    const said = (x: Item, remap: boolean): string => {
        const { id: _id, participants, ...rest } = x;
        // The baptism or wedding a godparent's own event points at is found again at each reading
        // (by its type, with a new id): the event is the same whatever id that one has now.
        const roleAt = (rest as { roleAt?: EventRoleAt }).roleAt;
        if (roleAt) {
            (rest as { roleAt?: unknown }).roleAt = [roleAt.role, roleAt.personId ?? '', roleAt.partnershipId ?? '', roleAt.eventType];
        }
        const out = { ...rest, ...(participants ? { participants: participants.map(({ id: _p, ...y }) => y) } : {}) };
        return JSON.stringify(remap ? remapIds(out, map) : out);
    };
    const inner = new Map<string, string>();
    const pair = (old: readonly Item[] | undefined, theirs: readonly Item[] | undefined): void => {
        if (!old?.length || !theirs?.length) return;
        const byKey = new Map<string, Item[]>();
        for (const x of old) {
            if (!x?.id || innerIds.has(x.id)) continue;
            const k = said(x, false);
            byKey.set(k, [...(byKey.get(k) ?? []), x]);
        }
        for (const x of theirs) {
            const was = x?.id ? byKey.get(said(x, true))?.shift() : undefined;
            if (!was?.id || !x.id) continue;
            if (was.id !== x.id) inner.set(x.id, was.id);
            // Its participants, in the same order (the same key says so).
            (x.participants ?? []).forEach((y, i) => {
                const w = was.participants?.[i]?.id;
                if (y.id && w && w !== y.id && !innerIds.has(w)) inner.set(y.id, w);
            });
        }
    };
    yield;
    const prevHolders = new Map(holders(previous));
    let n = 0;
    for (const [id, h] of holders(next)) {
        if (++n % RECORDS_STEP === 0) yield;
        const was = prevHolders.get(map.get(id) ?? id);
        pair(was?.events, h?.events);
        pair(was?.participants, h?.participants);
    }
    for (const [k, v] of inner) map.set(k, v);

    // remapIds of the whole, record by record.
    const out: Record<string, unknown> = {};
    for (const [key, part] of Object.entries(next)) {
        if (part === undefined || typeof part === 'function') continue;
        if (!part || typeof part !== 'object' || Array.isArray(part)) {
            out[remapId(key, map)] = remapIds(part, map);
            continue;
        }
        const records: Record<string, unknown> = {};
        for (const [id, record] of Object.entries(part)) {
            if (record === undefined || typeof record === 'function') continue;
            records[remapId(id, map)] = remapIds(record, map);
            if (++n % RECORDS_STEP === 0) yield;
        }
        out[remapId(key, map)] = records;
    }
    return out as unknown as StromData;
}

// ==================== SHARED EVENTS ACROSS UPDATES ====================

/** The bridge feature of a research that reads, keeps and gives back `_STROM_SHARE` and `_STROM_ROLE` (spec 085). */
export const EVENT_SHARE_FEATURE = 'event.share';

/** Types of a person's own event at another's that an older research gives back as a custom event with its name. */
const ROLE_AT_TYPES: ReadonlySet<string> = new Set(['godparent', 'weddingWitness']);

/** An event's type, date, place and the value on its line, as an update is matched by them. */
function eventMatchKey(ev: LifeEvent, type: string = ev.type, label: string = ev.type === 'custom' ? ev.customLabel ?? '' : ''): string {
    const text = (v: string | undefined): string => (v ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
    const value = eventValueIsOnTag(ev.type) ? (ev.note ?? '').split('\n')[0] : '';
    return [type, text(label), text(ev.date), text(ev.place), text(value)].join('\u0000');
}

/** The names a godparent / wedding witness event goes out with as `2 TYPE` (every language of the app). */
function roleAtTypeLabels(type: string): string[] {
    return SUPPORTED_LANGUAGES
        .map(l => (getStringsForLang(l.code).events.types as Record<string, string | undefined>)[type] ?? '')
        .filter(Boolean);
}

/** The keys of a previous event an event of the update may have: its own, and a custom event's of its name. */
function previousEventKeys(ev: LifeEvent): string[] {
    const keys = [eventMatchKey(ev)];
    if (ROLE_AT_TYPES.has(ev.type)) for (const label of roleAtTypeLabels(ev.type)) keys.push(eventMatchKey(ev, 'custom', label));
    return keys;
}

/**
 * The share marks (LifeEvent.shareId with the copy's own shareRole) and a
 * person's part at another's event (roleAt, with the godparent / wedding
 * witness type it gives) that a research version lacks. A research without
 * `event.share` in its `features` (not known = an older research) drops
 * `_STROM_SHARE` and `_STROM_ROLE` under an event and gives the events back
 * without them: each event of the update takes them from the previous state
 * — the person matched by REFN (or the same id), the event by its type,
 * date, place and the value on its line, only where that is unique on both
 * sides. A copy the research changed (another date) does not match and is an
 * ordinary event of its person; the other copies stay joined, and a share
 * left with one copy is none. A godparent's own event comes back as a custom
 * event with the type's name: it is the godparent event again, pointing at
 * the person or couple it pointed at (as they are in the update) and at the
 * same baptism or wedding when that one matches too. A mark the update has
 * stays as it is.
 *
 * With the feature the research decides — unless its version has no mark at
 * all while the previous state has some: it never got them (the tree went
 * there while the research was older), so they stay as with an older one.
 * Returns a new object when any event changed; neither input is changed.
 */
export function keepEventShares(next: StromData, previous: StromData, features: readonly string[] | null | undefined): StromData {
    const marked = (data: StromData): boolean => Object.values(data.persons ?? {})
        .some(p => (p?.events ?? []).some(e => !!e?.shareId || !!e?.roleAt));
    if (!marked(previous)) return next;
    if (features?.includes(EVENT_SHARE_FEATURE) && marked(next)) return next;

    // Persons: previous id → id in the update.
    const personMap = new Map<PersonId, PersonId>();
    const prevByRefn = uniqueRefns(previous);
    for (const [refn, id] of uniqueRefns(next)) {
        const prevId = prevByRefn.get(refn);
        if (prevId) personMap.set(prevId, id);
    }
    const targeted = new Set(personMap.values());
    for (const [id, was] of Object.entries(previous.persons ?? {}) as [PersonId, Person][]) {
        const now = next.persons?.[id];
        if (!was || !now || personMap.has(id) || targeted.has(id)) continue;
        if ((was.refn?.trim() ?? '') !== (now.refn?.trim() ?? '')) continue;
        personMap.set(id, id);
        targeted.add(id);
    }

    const partnershipIn = (prevId: PartnershipId | undefined): PartnershipId | undefined => {
        const was = prevId ? previous.partnerships?.[prevId] : undefined;
        const a = was ? personMap.get(was.person1Id) : undefined;
        const b = was ? personMap.get(was.person2Id) : undefined;
        if (!a || !b) return undefined;
        const found = Object.values(next.partnerships ?? {}).filter(u => u
            && ((u.person1Id === a && u.person2Id === b) || (u.person1Id === b && u.person2Id === a)));
        return found.length === 1 ? found[0].id : undefined;
    };
    /** The event of the update that a previous event is, when that is unique on both sides. */
    const counterpart = (prevEvents: readonly LifeEvent[], nextEvents: readonly LifeEvent[], ev: LifeEvent): LifeEvent | undefined => {
        const keys = previousEventKeys(ev);
        const own = eventMatchKey(ev);
        if (prevEvents.filter(e => e && eventMatchKey(e) === own).length !== 1) return undefined;
        const found = nextEvents.filter(e => e && keys.includes(eventMatchKey(e)));
        return found.length === 1 ? found[0] : undefined;
    };
    /** roleAt of a previous event as it points into the update (null: whose event it was is not there). */
    const roleAtIn = (at: EventRoleAt): EventRoleAt => {
        const out: EventRoleAt = { role: at.role, eventType: at.eventType };
        const personId = at.personId ? personMap.get(at.personId) : undefined;
        const partnershipId = at.partnershipId ? partnershipIn(at.partnershipId) : undefined;
        if (personId) out.personId = personId;
        if (partnershipId) out.partnershipId = partnershipId;
        if (at.eventId && personId) {
            const wasEvent = previous.persons[at.personId!]?.events?.find(e => e.id === at.eventId);
            const nowEvent = wasEvent
                ? counterpart(previous.persons[at.personId!]?.events ?? [], next.persons[personId]?.events ?? [], wasEvent)
                : undefined;
            if (nowEvent) out.eventId = nowEvent.id;
        } else if (at.eventId && partnershipId) {
            if (at.eventId === 'marriage') out.eventId = at.eventId;
            else {
                const prevEvents = (previous.partnerships[at.partnershipId!]?.events ?? []) as unknown as LifeEvent[];
                const nextEvents = (next.partnerships[partnershipId]?.events ?? []) as unknown as LifeEvent[];
                const wasEvent = prevEvents.find(e => e.id === at.eventId);
                const nowEvent = wasEvent ? counterpart(prevEvents, nextEvents, wasEvent) : undefined;
                if (nowEvent) out.eventId = nowEvent.id;
            }
        }
        return out;
    };

    let persons: StromData['persons'] | null = null;
    const restored = new Set<string>();
    for (const [prevId, was] of Object.entries(previous.persons ?? {}) as [PersonId, Person][]) {
        const prevEvents = was?.events ?? [];
        if (!prevEvents.some(e => e?.shareId || e?.roleAt)) continue;
        const id = personMap.get(prevId);
        const now = id ? (persons ?? next.persons)[id] : undefined;
        if (!id || !now?.events?.length) continue;
        let events: LifeEvent[] | null = null;
        for (const ev of prevEvents) {
            if (!ev?.shareId && !ev?.roleAt) continue;
            const match = counterpart(prevEvents, now.events, ev);
            if (!match) continue;
            const at = (events ?? now.events).indexOf(match);
            const copy: LifeEvent = { ...match };
            let changed = false;
            if (ev.shareId && !copy.shareId && eventIsShareable(copy.type)) {
                copy.shareId = ev.shareId;
                if (ev.shareRole?.trim()) copy.shareRole = ev.shareRole;
                restored.add(ev.shareId);
                changed = true;
            }
            if (ev.roleAt && !copy.roleAt) {
                if (ROLE_AT_TYPES.has(ev.type) && copy.type === 'custom') {
                    copy.type = ev.type;
                    delete copy.customLabel;
                }
                copy.roleAt = roleAtIn(ev.roleAt);
                changed = true;
            }
            if (!changed) continue;
            events ??= [...now.events];
            events[at] = copy;
        }
        if (!events) continue;
        persons ??= { ...next.persons };
        persons[id] = { ...now, events };
    }
    if (!persons) return next;

    // A share that only one copy came back to is no share (the others changed there).
    const counts = new Map<string, number>();
    for (const p of Object.values(persons)) for (const e of p?.events ?? []) if (e.shareId) counts.set(e.shareId, (counts.get(e.shareId) ?? 0) + 1);
    for (const [pid, p] of Object.entries(persons) as [PersonId, Person][]) {
        if (!p?.events?.some(e => e.shareId && restored.has(e.shareId) && (counts.get(e.shareId) ?? 0) < 2)) continue;
        persons[pid] = {
            ...p,
            events: p.events.map(e => {
                if (!e.shareId || !restored.has(e.shareId) || (counts.get(e.shareId) ?? 0) >= 2) return e;
                const { shareId: _s, shareRole: _r, ...rest } = e;
                return rest as LifeEvent;
            }),
        };
    }
    return { ...next, persons };
}

// ==================== MEDIA ACROSS UPDATES ====================

/**
 * People of `previous` that stabilizeIds could not match (no REFN yet — a
 * tree handed to the research from the app), paired with a person of `next`
 * that is new to it, by name, birth date and gender. Only pairs unique on
 * both sides count. previous id → next id.
 */
function matchUnlinkedPersons(next: StromData, previous: StromData): Map<string, string> {
    const key = (p: StromData['persons'][PersonId]): string | null => {
        const name = `${p.firstName ?? ''}|${p.lastName ?? ''}`.trim().toLowerCase();
        return name === '|' || p.isPlaceholder ? null : `${name}|${p.birthDate ?? ''}|${p.gender ?? ''}`;
    };
    const unique = (data: StromData, keep: (id: string, p: StromData['persons'][PersonId]) => boolean): Map<string, string> => {
        const seen = new Map<string, string | null>();
        for (const [id, p] of Object.entries(data.persons ?? {})) {
            if (!p || !keep(id, p)) continue;
            const k = key(p);
            if (k) seen.set(k, seen.has(k) ? null : id);
        }
        const out = new Map<string, string>();
        for (const [k, id] of seen) if (id) out.set(k, id);
        return out;
    };
    const fresh = unique(next, id => !previous.persons?.[id as PersonId]);
    const out = new Map<string, string>();
    if (!fresh.size) return out;
    for (const [k, id] of unique(previous, (id, p) => !p.refn && !next.persons?.[id as PersonId])) {
        const match = fresh.get(k);
        if (match) out.set(id, match);
    }
    return out;
}

/** What carryOverMedia did: the tree, and what had nowhere to go. */
export interface MediaCarryOver {
    data: StromData;
    /** Photos, attachments and excerpts of people / sources the update no longer has. */
    lost: number;
    /**
     * The tree's own portraits, couples' photos and attachments carried over
     * because the update lacked them (excerpts and originals of a portrait
     * not counted): a version with the tree's files (`media=app`) that still
     * needs a write to hold them.
     */
    carried: number;
}

/** Most places of files the base of a tree keeps (a larger tree keeps only the first: the rest carried as ever). */
export const MEDIA_BASE_MAX = 20000;

/** One place of a file in the base (researchMediaKeys): its owner in the research, what it is there, its content. */
function mediaPlaceKey(owner: string | null, kind: 'p' | 'c' | 'a', content: string | null | undefined): string | null {
    if (!owner || !content) return null;
    const text = `${owner}|${kind}|${isImageValue(content) ? imageToken(content) : content}`;
    return `${fnv1a(text, 0x811c9dc5).toString(36)}.${fnv1a(text, 0x01000193).toString(36)}`;
}

/**
 * An attachment's content for its key: the file it stands for by its hash
 * (its original's — the archive's copy of it may be another picture of the
 * same file), else its data. An original only carries no data of its own.
 */
function attachmentContent(a: { dataUrl?: string; originalOnly?: boolean; original?: { sha256?: string } }): string | null {
    if (a.original?.sha256) return `sha:${a.original.sha256.toLowerCase()}`;
    return a.originalOnly ? null : a.dataUrl || null;
}

/**
 * The places of the tree's own files in a version of the research that
 * came with them (`tree.ged?…&media=app`, spec 108 §5): each portrait,
 * couple's photo and attachment as its owner in the research (P…, F…), what
 * it is there and a sample of its content — the base a later version is read
 * against (carryOverMedia `base`): a file at a place of the base that the
 * archive no longer gives there was taken off (another window removed it),
 * one not in the base was added here since and is kept. Small: no data.
 */
export function researchMediaKeys(data: StromData): string[] {
    const out = new Set<string>();
    const add = (key: string | null): void => {
        if (key && out.size < MEDIA_BASE_MAX) out.add(key);
    };
    const files = personMediaIndex(data);
    for (const p of Object.values(data.persons ?? {})) {
        if (!p) continue;
        const owner = researchPersonRef(p.refn);
        if (!owner) continue;
        add(mediaPlaceKey(owner, 'p', p.photo));
        for (const a of files.get(p.id) ?? []) add(mediaPlaceKey(owner, 'a', attachmentContent(a)));
    }
    for (const u of Object.values(data.partnerships ?? {})) {
        if (u?.photo) add(mediaPlaceKey(researchFamilyRef(u.researchId), 'c', u.photo));
    }
    return [...out];
}

/**
 * The files at couples, as researchMediaKeys has those of people. Apart from them: the base a later version is read
 * against never had them (carryOverMedia brings them along by themselves).
 */
function coupleFileKeys(data: StromData): string[] {
    const out = new Set<string>();
    for (const a of allMedia(data)) for (const pl of a.places) {
        if (!('partnershipId' in pl)) continue;
        const key = mediaPlaceKey(researchFamilyRef(data.partnerships?.[pl.partnershipId]?.researchId), 'a', attachmentContent(a));
        if (key) out.add(key);
    }
    return [...out];
}

/**
 * The research's version `next` holds a file the tree lacks, whatever is known of its earlier ones: one taken off here
 * that it did not take (filesNotTaken). An image still on its way cannot be compared: the files are counted then.
 */
export function researchHoldsMoreFiles(next: StromData, previous: StromData): boolean {
    const there = [...researchMediaKeys(next), ...coupleFileKeys(next)];
    const here = new Set([...researchMediaKeys(previous), ...coupleFileKeys(previous)]);
    return Object.values(next.media ?? {}).some(a => isPendingImageUrl(a.dataUrl)) ? there.length > here.size : there.some(k => !here.has(k));
}

/**
 * The research's version `next` (as it came with the tree's own files, through
 * stabilizeIds) changes the tree's files or what was said about its houses,
 * which the fingerprint does not count: a file added or taken off there since
 * its last version (`base`: the keys that one gave), a title, note or date, a
 * house's name or point written otherwise. What the tree changed itself and
 * the research was not told yet (`told`, files-told.ts) is no such change.
 * Such a version is one to load, never only its head taken: under the new head
 * the tree's older state would read as the user's own change, and go back there.
 */
export function researchFilesChanged(next: StromData, previous: StromData, base: ReadonlySet<string> | null | undefined, told: FilesTold | undefined): boolean {
    const due = (key: string): boolean => told?.[key] !== undefined;
    for (const [id, h] of Object.entries(next.houses ?? {})) {
        const was = previous.houses?.[id as HouseId];
        if (h.name && h.name !== was?.name && !due(`~h|${id}|name`)) return true;
        if (h.location && (h.location.lat !== was?.location?.lat || h.location.lng !== was?.location?.lng) && !due(`~h|${id}|location`)) return true;
    }
    if (!base) return false;
    const there = researchMediaKeys(next);
    const here = new Set(researchMediaKeys(previous));
    const filesWait = Object.keys(told ?? {}).some(k => toldKind(k) === 'file');
    // An image still on its way cannot be compared: the files are counted then (when nothing of them waits here).
    if (Object.values(next.media ?? {}).some(a => isPendingImageUrl(a.dataUrl))) {
        return !filesWait && there.length !== here.size;
    }
    const has = new Set(there);
    if (there.some(k => !base.has(k) && !here.has(k)) || [...here].some(k => base.has(k) && !has.has(k))) return true;
    // Two files of one image: the version's is as here when it is as one of them.
    const own = new Map<string, Attachment[]>();
    for (const a of Object.values(previous.media ?? {})) {
        if (a.dataUrl) own.set(imageToken(a.dataUrl), [...own.get(imageToken(a.dataUrl)) ?? [], a]);
    }
    return Object.values(next.media ?? {}).some(a => {
        const alike = a.dataUrl ? own.get(imageToken(a.dataUrl)) ?? [] : [];
        // Under another name it may be a second copy of one taken off here (not told yet): not judged then.
        const named = alike.filter(m => m.name === a.name);
        const mine = named.length || filesWait ? named : alike;
        return mine.length > 0 && mine.every(m => (['title', 'note', 'date'] as const).some(f => !!a[f]?.trim() && a[f]!.trim() !== m[f]?.trim()
            && !(f === 'title' && a.title === m.name) && !due(`${m.id}|~${f}`)));
    });
}

/**
 * Strom Research does not keep the app's images (photos, attachments, crops
 * cut in the app), so an update would drop them. Carry them over from the
 * previous state onto `next` (already through stabilizeIds, so ids match;
 * people without a REFN yet are paired by matchUnlinkedPersons):
 * - a person's photo when the research has none for them, and the original
 *   it was cut from (photoSource, spec 107) while that original is still there;
 * - a couple's photo when the research has none for that couple (same id,
 *   else the same two people);
 * - attachments the research does not have (by id or content); a link to a
 *   source the update no longer has is dropped;
 * - excerpts without a `clip` (clipped ones belong to the research) to the
 *   source with the same id: all when the research has none for it, else
 *   only those cut here from an attachment.
 * - a source's reading marks (`reading`, `readingEntry`, `readingSha`) when
 *   the research's source with the same id has none;
 * - the tree's decisions on its data quality (carryOverTreeDecisions);
 * - the app's own fields of locations that did not move (keepPlaceOrigins).
 * What belongs to a person or source missing from `next` is counted as lost.
 * `base` (spec 108 K2.3): `next` came with the tree's own files from a
 * research that keeps them; the places its last such version gave
 * (researchMediaKeys). A portrait, couple's photo or attachment at one of
 * them is the archive's: never carried over, never lost. Null: no such
 * version came yet (the first write with the files not gone) — all kept.
 * With the files (a base or null), a file the archive names by its name
 * alone (an original only) whose picture the previous state holds (an
 * attachment with that original) keeps that picture in its place. Left out
 * (undefined): a version without them, all as ever.
 * Returns a new object; neither input is changed.
 */
export function carryOverMedia(next: StromData, previous: StromData, base?: ReadonlySet<string> | null): MediaCarryOver {
    return runToEnd(carryOverMediaSteps(next, previous, base));
}

/** carryOverMedia in steps (src/steps.ts): the same result. Neither tree may change between them. */
export function* carryOverMediaSteps(next: StromData, previous: StromData, base?: ReadonlySet<string> | null): Generator<void, MediaCarryOver, void> {
    // The research's word on the crops (`_STROM_CROPS Y`, spec 168 U3): it marks a file only once a send
    // of the app said it carries them (D1), so a file with the mark and not one crop is a research that
    // keeps none: the last crop taken away elsewhere stays away here.
    const cropsSaid = !!next.appRecordsIn?.crops;
    let lost = 0;
    let carried = 0;
    /**
     * A research that keeps the tree's own files, `next` a version with them
     * (`base`: the places its last such version gave, researchMediaKeys):
     * the archive is the truth for what it gave — a file at a place of the
     * base is never carried over (the archive took it off) nor lost (it keeps
     * it). Only files added here since are kept. Without a base all as ever.
     */
    const fromArchive = (owner: string | null, kind: 'p' | 'c' | 'a', content: string | null | undefined): boolean => {
        if (!base) return false;
        const key = mediaPlaceKey(owner, kind, content);
        return !!key && base.has(key);
    };
    const persons = { ...(next.persons ?? {}) };
    const unlinked = matchUnlinkedPersons(next, previous);
    const sources = next.sources ? { ...next.sources } : undefined;
    const sourceExists = (id: string | undefined): boolean => !!id && !!sources?.[id];
    const currentId = (id: PersonId): PersonId | undefined => (persons[id] ? id : unlinked.get(id)) as PersonId | undefined;

    // The couples' photos (spec 107), before the people: a portrait cut from
    // one needs it in place. The research's own photo of the couple wins.
    const partnerships = { ...(next.partnerships ?? {}) };
    let unionsChanged = false;
    /** Where each previous union with a photo is now (same id, else the same couple). */
    const unionNow = new Map<PartnershipId, PartnershipId>();
    for (const [uid, old] of Object.entries(previous.partnerships ?? {}) as [PartnershipId, Partnership][]) {
        if (!old?.photo) continue;
        const archived = fromArchive(researchFamilyRef(old.researchId), 'c', old.photo);
        let cur: Partnership | undefined = partnerships[uid];
        if (!cur) {
            const a = currentId(old.person1Id), b = currentId(old.person2Id);
            cur = a && b ? Object.values(partnerships).find(u =>
                (u.person1Id === a && u.person2Id === b) || (u.person1Id === b && u.person2Id === a)) : undefined;
        }
        if (!cur) {
            if (!archived) lost++;
            continue;
        }
        unionNow.set(uid, cur.id);
        // The same photo back without its original's hash (a research that does not keep it): the original stays named.
        if (sameImageSync(cur.photo, old.photo) && old.photoOriginal && !cur.photoOriginal) {
            partnerships[cur.id] = { ...cur, photoOriginal: old.photoOriginal };
            unionsChanged = true;
            continue;
        }
        if (cur.photo || archived) continue;
        carried++;
        partnerships[cur.id] = {
            ...cur, photo: old.photo,
            ...(old.photoOriginalName ? { photoOriginalName: old.photoOriginalName } : {}),
            ...(old.photoDate ? { photoDate: old.photoDate } : {}),
            ...(old.photoOriginal ? { photoOriginal: old.photoOriginal } : {}),
        };
        unionsChanged = true;
    }

    // The tree's files (data v24: StromData.media), by record: a record is
    // replaced (never changed in place) when it takes a picture or a place.
    const media: Record<string, Attachment> = { ...(next.media ?? {}) };
    let mediaChanged = false;
    yield;
    const previousFiles = personMediaIndex(previous);
    /** The ids of each person's files and the place of every record in `media`, kept as records and places are added. */
    const filesAt = new Map<PersonId, string[]>();
    for (const [pid, list] of personMediaIndex({ media })) filesAt.set(pid, list.map(a => a.id));
    const order = new Map(Object.keys(media).map((id, i) => [id, i] as const));
    const noteFile = (rec: Attachment): void => {
        if (!order.has(rec.id)) order.set(rec.id, order.size);
        for (const pid of mediaPersonIds(rec)) {
            const list = filesAt.get(pid);
            if (!list) filesAt.set(pid, [rec.id]);
            else if (!list.includes(rec.id)) list.push(rec.id);
        }
    };
    /** The person's files now, in the order of `media` (personMedia, without reading every record of the tree). */
    const filesOf = (pid: PersonId): Attachment[] =>
        (filesAt.get(pid) ?? []).sort((a, b) => order.get(a)! - order.get(b)!).map(id => media[id]);
    /** The same file as `a` among `have`: by id, the same picture or (an original only, or with the files) the same original. */
    const sameFileIn = (have: readonly Attachment[], a: Attachment): Attachment | undefined => {
        const sha = a.original?.sha256?.toLowerCase();
        return have.find(h => h.id === a.id
            || (!!a.dataUrl && !a.originalOnly && !h.originalOnly && sameImageSync(h.dataUrl, a.dataUrl))
            || (!!sha && (a.originalOnly || base !== undefined) && h.original?.sha256?.toLowerCase() === sha));
    };
    const addPlaces = (rec: Attachment, places: readonly MediaPlace[]): void => {
        const add = places.filter(pl => !rec.places.some(o => samePlace(o, pl)));
        if (!add.length) return;
        media[rec.id] = { ...rec, places: [...rec.places, ...add] };
        noteFile(media[rec.id]);
        mediaChanged = true;
    };

    let walked = 0;
    for (const [id, old] of Object.entries(previous.persons ?? {})) {
        if (++walked % 200 === 0) yield;
        if (!old) continue;
        const owner = researchPersonRef(old.refn);
        const photoArchived = !!old.photo && fromArchive(owner, 'p', old.photo);
        const oldFiles = previousFiles.get(id as PersonId) ?? [];
        const ownAttachments = oldFiles.filter(a => !fromArchive(owner, 'a', attachmentContent(a)));
        const count = (old.photo && !photoArchived ? 1 : 0) + ownAttachments.length;
        /** With the tree's files: a picture held here of a file the archive may name by its name alone. */
        const shows = base !== undefined && oldFiles.some(a => !a.originalOnly && a.original?.sha256);
        if (!count && !shows) continue;
        const curId = currentId(id as PersonId);
        const cur = curId ? persons[curId] : undefined;
        if (!curId || !cur) {
            lost += count;
            continue;
        }
        const out = { ...cur };
        let changed = false;
        if (old.photo && !cur.photo && !photoArchived) {
            carried++;
            out.photo = old.photo;
            if (old.photoOriginalName) out.photoOriginalName = old.photoOriginalName;
            if (old.photoDate) out.photoDate = old.photoDate;
            changed = true;
        }
        // With the tree's files: one the archive names by its name alone keeps the picture held here of it.
        if (base !== undefined) {
            const shown = new Map(oldFiles.filter(a => !a.originalOnly && a.original?.sha256)
                .map(a => [a.original!.sha256.toLowerCase(), a] as const));
            for (const a of filesOf(curId)) {
                const was = a.originalOnly && a.original?.sha256 ? shown.get(a.original.sha256.toLowerCase()) : undefined;
                if (!was) continue;
                const { originalOnly: _only, ...rest } = a;
                media[a.id] = { ...rest, dataUrl: was.dataUrl, mimeType: was.mimeType, sizeBytes: was.sizeBytes, original: { ...a.original!, ...was.original! } };
                mediaChanged = true;
            }
        }
        const have = filesOf(curId);
        for (const a of ownAttachments) {
            if (sameFileIn(have, a)) continue;
            // At this person as the file was (a fact, an event), at its sources still there.
            const places: MediaPlace[] = [
                ...a.places.filter(pl => placePersonId(pl) === id).map(pl => ({ ...pl, personId: curId } as MediaPlace)),
                ...a.places.filter(pl => 'sourceId' in pl && sourceExists(pl.sourceId)),
            ];
            const there = media[a.id];
            if (there) addPlaces(there, places);
            else {
                const { removed: _removed, ...rest } = a;
                media[a.id] = { ...rest, places };
                noteFile(media[a.id]);
                mediaChanged = true;
            }
            carried++;
            changed = true;
        }
        // The original the portrait was cut from (spec 107): a research
        // that keeps no such link (no `_STROM_CROPS` mark, spec 168 U3) has
        // it come along with the portrait it belongs to while its original is
        // still there; one that keeps it says it itself.
        const src = old.photoSource;
        if (src && old.photo && sameImageSync(out.photo, old.photo) && !cur.photoSource && !cropsSaid) {
            let carriedSource: PortraitSource | undefined;
            if (src.attachmentId) {
                const att = oldFiles.find(a => a.id === src.attachmentId);
                const now = att && filesOf(curId).find(a => a.id === att.id || (!a.originalOnly && !!att.dataUrl && sameImageSync(a.dataUrl, att.dataUrl)));
                if (now) carriedSource = { ...src, attachmentId: now.id };
            } else if (src.partnershipId) {
                const uid = unionNow.get(src.partnershipId);
                const union = uid ? partnerships[uid] : undefined;
                if (union && sameImageSync(union.photo, previous.partnerships[src.partnershipId]?.photo)
                    && (union.person1Id === curId || union.person2Id === curId)) carriedSource = { ...src, partnershipId: union.id };
            }
            if (carriedSource) {
                out.photoSource = carriedSource;
                changed = true;
            }
        }
        if (changed) persons[curId] = out;
    }

    // Files at couples and files of a source alone: the research's file does
    // not carry them, so they come along to the couple (same id, else the
    // same two people) and the source still there.
    const unionOf = (uid: PartnershipId): PartnershipId | undefined => {
        if (partnerships[uid]) return uid;
        const old = previous.partnerships?.[uid];
        if (!old) return undefined;
        const a = currentId(old.person1Id), b = currentId(old.person2Id);
        return a && b ? Object.values(partnerships).find(u =>
            (u.person1Id === a && u.person2Id === b) || (u.person1Id === b && u.person2Id === a))?.id : undefined;
    };
    yield;
    for (const a of allMedia(previous)) {
        if (++walked % 200 === 0) yield;
        const atPerson = a.places.some(pl => isPersonPlace(pl));
        const places: MediaPlace[] = [];
        let gone = false;
        for (const pl of a.places) {
            if ('partnershipId' in pl) {
                const uid = unionOf(pl.partnershipId);
                if (uid) places.push({ ...pl, partnershipId: uid });
                else gone = true;
            } else if (!atPerson && 'sourceId' in pl) {
                if (sourceExists(pl.sourceId)) places.push(pl);
                else gone = true;
            }
        }
        if (!places.length) {
            if (gone && !atPerson) lost++;
            continue;
        }
        const there = media[a.id] ?? sameFileIn(Object.values(media), a);
        if (there) addPlaces(there, places);
        else {
            const { removed: _removed, ...rest } = a;
            media[a.id] = { ...rest, places };
            mediaChanged = true;
            carried++;
        }
    }

    yield;
    for (const [id, old] of Object.entries(previous.sources ?? {})) {
        // A research that does not write the reading marks back (older, or
        // not for this app) would cut the source off from its reading.
        const was = sources?.[id];
        if (old?.reading && was && sources && !was.reading) {
            sources[id] = {
                ...was,
                reading: old.reading,
                ...(old.readingEntry ? { readingEntry: old.readingEntry } : {}),
                ...(old.readingSha ? { readingSha: old.readingSha } : {}),
            };
        }
        const own = (old?.excerpts ?? []).filter(e => !e.clip);
        if (!own.length) continue;
        const cur = sources?.[id];
        if (!cur || !sources) {
            lost += own.length;
            continue;
        }
        const have = cur.excerpts ?? [];
        const ids = new Set(have.map(e => e.id));
        // The same crop in either form (the tree's pooled reference, the research's data URL).
        const sameCrop = imageFinder(have.map(e => [e.dataUrl, true] as const));
        // A research file need not mark its crops (clip): when the research
        // brings crops of its own, only those cut here from an attachment are
        // surely the app's — anything else could duplicate a newer crop.
        const extra = own.filter(e => !ids.has(e.id) && !sameCrop(e.dataUrl) && (!have.length || e.fromAttachmentId));
        if (extra.length) sources[id] = { ...cur, excerpts: [...have, ...extra] };
    }

    // The tree's own decisions on its data (the "not an error" marks; the
    // spelling groups and rejections when the research's file says nothing
    // of them) — the research's GEDCOM does not carry the marks.
    // The app's own fields of a location (who put it there, "Keep") — the
    // research's GEDCOM carries the coordinates only (spec 034).
    // The lists of people and the date each person came into the tree are the
    // tree's own (spec 084 §8): a person new here gets the research's date or now.
    // Where the work stands and how the tree opens, each person's and couple's settings, the tree check's
    // reports and the merge history (K077, src/tree-state.ts).
    const now = new Date().toISOString();
    const data = keepTreeRecords(keepTreeState(keepPersonListData(
        keepPlaceOrigins(carryOverTreeDecisions({ ...next, persons, ...(unionsChanged ? { partnerships } : {}), ...(sources ? { sources } : {}), ...(mediaChanged ? { media } : {}) }, previous), previous),
        previous, now), previous), previous, now);
    // The lists' files under the ids this version gave them (spec 191).
    const lists = listsFollowingFiles(data.personLists, previous.media, data.media);
    return { data: lists === data.personLists ? data : { ...data, personLists: lists }, lost, carried };
}

/**
 * A family of one known spouse and a "?" with no children ("married, the
 * spouse unknown") that a research version lacks: a research that does not
 * keep such a family (no `family.alone` in its features) drops it, so it is
 * carried over from the previous state onto `next` (already through
 * stabilizeIds), the "?" and the family under their own ids. Only for a
 * spouse `next` still has, who has no such family there yet. Returns a new
 * object (or `next` itself when nothing is carried); neither input is changed.
 */
export function carryOverUnknownPartners(next: StromData, previous: StromData): StromData {
    const persons = { ...(next.persons ?? {}) };
    const partnerships = { ...(next.partnerships ?? {}) };
    const filesNext = mediaCounter(next), filesPrevious = mediaCounter(previous);
    const lone = (data: StromData, u: Partnership): PersonId | null => {
        if (u.childIds.length) return null;
        const filesOf = data === next ? filesNext : filesPrevious;
        if (isPurePlaceholder(data, u.person2Id, filesOf) && !isPurePlaceholder(data, u.person1Id, filesOf)) return u.person1Id;
        if (isPurePlaceholder(data, u.person1Id, filesOf) && !isPurePlaceholder(data, u.person2Id, filesOf)) return u.person2Id;
        return null;
    };
    const hasOne = new Set<PersonId>();
    for (const u of Object.values(next.partnerships ?? {}) as Partnership[]) {
        const known = lone(next, u);
        if (known) hasOne.add(known);
    }
    let carried = false;
    for (const u of Object.values(previous.partnerships ?? {}) as Partnership[]) {
        const known = lone(previous, u);
        if (!known || hasOne.has(known) || !persons[known] || partnerships[u.id]) continue;
        const standId = u.person1Id === known ? u.person2Id : u.person1Id;
        const stand = previous.persons[standId];
        if (!stand || persons[standId]) continue;
        persons[standId] = { ...stand, partnerships: [u.id], childIds: [], parentIds: [] };
        persons[known] = { ...persons[known], partnerships: [...persons[known].partnerships, u.id] };
        partnerships[u.id as PartnershipId] = { ...u, childIds: [] };
        hasOne.add(known);
        carried = true;
    }
    return carried ? { ...next, persons, partnerships } : next;
}

/**
 * A copy of `value` (shaped like a JSON round-trip, strings shared) with every
 * key and string equal to a mapped id replaced. Generated ids are unique
 * random tokens: a string equal to one IS that id (as a key or a reference),
 * never text. Long strings (images, transcripts) are never ids.
 */
function remapIds(value: unknown, map: Map<string, string>): unknown {
    if (typeof value === 'string') return value.length <= 256 ? remapId(value, map) : value;
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(v => (v === undefined ? null : remapIds(v, map)));
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
        if (v === undefined || typeof v === 'function') continue;
        out[remapId(k, map)] = remapIds(v, map);
    }
    return out;
}

/** An id, or a fact of an event named by its id (`event:<id>`, `event:<id>.date`), mapped. */
function remapId(s: string, map: Map<string, string>): string {
    const direct = map.get(s);
    if (direct !== undefined) return direct;
    if (!s.startsWith('event:')) return s;
    const dot = s.indexOf('.', 6);
    const id = dot < 0 ? s.slice(6) : s.slice(6, dot);
    const to = map.get(id);
    return to === undefined ? s : `event:${to}${dot < 0 ? '' : s.slice(dot)}`;
}

// ==================== LIVE BRIDGE MESSAGES ====================

/** Somebody (an agent) at work on the research. */
export interface LiveWorker {
    who: string;
    /** Since when: a run's (or a conversation's) start. */
    since: string;
    /** The start of the session it works in now (`working.sessionSince`, research 1.40.0); absent: not said. */
    sessionSince?: string;
    task: string;
    /** The person the work is about (REFN "P12"), when the research says. */
    person?: string;
    /** The couple the work is about (the research's family "F0054"), when it names a family instead of a person. */
    family?: string;
    /** The run waits between sessions (its gate said wait, e.g. the usage limit). */
    paused?: { until: string; reason: string };
    /** The research direction of the task ("G0002"; a newer research). */
    research?: string;
    /** The agent's session ("N0132"; a newer research): it can be finished. */
    session?: string;
    /** The place record the work is about ("L0001"; with the feature `working.place`). */
    place?: string;
    /**
     * The task is not of the line in `research` but helps it, and how (as `queue[].why.by`; with the feature
     * `working.helps`). Absent with `research`: a task of the line.
     */
    helps?: QueueHelpsBy;
    /** The branch of the task ("B-P0208"): outside the lines, or added to the line (with the feature `working.helps`). */
    branch?: string;
    /** The run the row belongs to (`/status.runs[].id`, spec 126 U10); absent: not said (matched by `session`). */
    run?: string;
    /** The session holds its task, kept alive by its signs (`task.holds`, spec 127). */
    hold?: WorkHold;
    /** The run waits for an archive another session uses (`archive.holds`, spec 127); `paused` says it too. */
    waits?: { archive: string; since: string; until: string };
    /** The agent's own browser saves a book's images for the task (`working.saving`). */
    saving?: WorkSaving;
}

/**
 * `working[].saving`: the book (`recordset`, "B0007") whose images the agent's browser saves, `saved` of the `of`
 * handed to the browser in this session. `of` grows (one image is handed at a time): not a known total.
 */
export interface WorkSaving { recordset: string; saved: number; of: number }

/** The bridge says who holds a task and till when (`working[].hold`, `queue[].heldBy`; spec 127). */
export const TASK_HOLDS_FEATURE = 'task.holds';
/** The bridge says which archive a run waits for and who uses it now (`working[].waits`, `queue[].archiveHeld`; spec 127). */
export const ARCHIVE_HOLDS_FEATURE = 'archive.holds';
/** Which of the two the research says (both false: an older research, nothing shown). */
export interface HoldsSaid {
    task: boolean;
    archive: boolean;
    /** The person's answer a task holds until the agent takes it up (`waiting.answer.edit`, spec 185; absent: not read). */
    answered?: boolean;
    /** A task marked to look at again after a change of the tree (`task.review`, spec 194 U4; absent: not read). */
    review?: boolean;
}
const NO_HOLDS: HoldsSaid = { task: false, archive: false };
/** The holds a research's features let through (and its tasks' answers, spec 185). */
export function holdsSaid(features: readonly string[] | null | undefined): HoldsSaid {
    return {
        task: !!features?.includes(TASK_HOLDS_FEATURE), archive: !!features?.includes(ARCHIVE_HOLDS_FEATURE),
        ...(features?.includes(WAITING_ANSWER_EDIT_FEATURE) ? { answered: true } : {}),
        ...(features?.includes(TASK_REVIEW_FEATURE) ? { review: true } : {}),
    };
}

/** Who started the holding session: a run, a conversation from the app, an agent working directly. */
export type HoldBy = 'run' | 'chat' | 'agent';
/** A session's hold of its task. */
export interface WorkHold {
    by: HoldBy;
    since: string;
    /** The last sign of life (a strom command, a run's beat). */
    beat: string;
    /** Free by then at the latest without another sign; absent: a live process on the research's computer holds it (free when it ends). */
    until?: string;
}
/** A queued task another live session holds (`queue[].heldBy`). */
export interface QueueHeldBy extends WorkHold {
    session: string;
    /** The agent's name ("Claude Code"; "Agent" in the research's language when unknown). */
    who: string;
}
/** A queued task's archive with limited access, used by another session now (`queue[].archiveHeld`). */
export interface QueueArchiveHeld {
    site: string;
    until: string;
    /** True: a session of this research holds it; false: another research sharing the folder, or a bulk download. */
    own: boolean;
    /** `waiting`: nobody holds it, but other work has waited for it longer and goes first. */
    by: HoldBy | 'fetch' | 'waiting';
    session?: string;
    since?: string;
    beat?: string;
}

/**
 * A task put aside and tried again by itself (`queue[].later`, research 1.49): its images not saved through the agent's
 * browser, no browser connected, or an archive that does not answer (the last two without `recordset` and `images`).
 * Only on a task set aside; nothing of it waits for the person.
 */
export interface QueueLater {
    /** When it is tried again (ISO). */
    at: string;
    /** The tries so far, and since when. */
    tries?: number;
    since?: string;
    /** The book ("B0012") and its images ("12-14, 20") not saved yet; none: it waits for something else than images. */
    recordset?: string;
    images?: string;
    /** Why and until when, a sentence in the research's language: shown as it is (absent: an older research). */
    says?: string;
}

/** The bridge names the place record of a row of `working` (`working[].place`, research 1.28). */
export const WORKING_PLACE_FEATURE = 'working.place';
/** The bridge says how a row of `working` helps its line, and its branch (`working[].helps`, `branch`; spec 036 K1.8). */
export const WORKING_HELPS_FEATURE = 'working.helps';
/** The bridge says how many images the agent's browser saved for a row of `working` (`working[].saving`). */
export const WORKING_SAVING_FEATURE = 'working.saving';

// ==================== RUNS (spec 126 U10) ====================
// The words of `features` for the runs of the directions, in ONE place: named as the app asked the research
// (docs: the bridge's shape); a different answer of the research changes only these.

/** `/status.runs`, `/status.limits`, `researches[].run/canStart/why/agent`, `queue[].run`, the `work` link with `research=`. */
export const RUN_LINES_FEATURE = 'run.lines';
/** `/status.agents` and `agent=` in the `work` link (the agent of a direction's run). */
export const RUN_AGENTS_FEATURE = 'run.agents';
/** `POST <token>/runs/stop {run}`: stop one run without its terminal. */
export const RUN_STOP_FEATURE = 'run.stop';
/** `POST <token>/runs/stop {run, finish: true}` (end at once) and `runs[].stop`/`taskText` (spec 157 K3.3). */
export const RUN_FINISH_FEATURE = 'run.finish';
/** `POST <token>/settings/runs {max}`: the most runs at once, written from the app. */
export const RUN_LIMIT_FEATURE = 'run.limit';
/** The link `runs?max=N`: raising the most runs at once, confirmed by a person in the research's terminal. */
export const RUN_LIMIT_LINK_FEATURE = 'run.limitLink';
/** `POST <token>/directions/preview` and `moveTasks` of `POST <token>/directions`: tasks moved into a narrower direction. */
export const DIRECTIONS_MOVE_FEATURE = 'directions.move';

/** A run's state as the bridge says it: starting, at work, between two sessions, waiting (`paused`), finishing. */
export type LiveRunWireState = 'working' | 'between' | 'paused' | 'finishing';

/** Why a run ended (`runsEnded[].why`): its work done, stopped, the usage limit, a gate, its time, an archive, an error. */
export type RunEndedWhy = 'done' | 'stopped' | 'limit' | 'gate' | 'time' | 'archive' | 'error' | 'model';

/** One run of `/status.runsEnded` (ended in the research's last 10 minutes), checked. */
export interface LiveRunEnded {
    id: string;
    /** The direction of its own run ("G0001"); null: the general run. */
    research: string | null;
    agent: string;
    /** Since when it ran ('' = not said) and when it ended (ISO, always valid). */
    since: string;
    ended: string;
    /** Why it ended; null: a word not known here (shown without a reason). `model` (spec 181): the agent did not take the model. */
    why: RunEndedWhy | null;
    /** What it ran with (`run.choose`, spec 181): the model and the effort (`''` = as the agent itself is set); absent: not said. */
    model?: string;
    effort?: string;
}

/** One run of `/status.runs` (a `strom run` worker: the general one or a direction's own), checked. */
export interface LiveRunWire {
    /** The worker's id, the same through its sessions and pauses ("run-1a07"). */
    id: string;
    /** The direction of its own run ("G0001"); null: the general run (the whole queue). */
    research: string | null;
    /** The agent's id (`agents[].id`) and the name shown. */
    agent: string;
    agentName: string;
    model?: string;
    /** `run.choose` (spec 181): the model as a person reads it, the effort (`''` = as the agent is set), started with a one-off choice. */
    modelName?: string;
    effort?: string;
    chosen?: true;
    /** Since when it runs (ISO; '' = not said). */
    since: string;
    state: LiveRunWireState;
    /** `paused`: until when (ISO; '' = not said), why (`limit`, `browser`, `download`, `archive`, or another text) and since when. */
    paused?: { until: string; reason: string; since?: string };
    /** The session working now ("N0141"), the task ("T0388") and its last step (at most 200 characters). */
    session?: string;
    task?: string;
    lastStep?: string;
    /** How many sessions it has had. */
    sessions?: number;
    /**
     * Asked to end (`run.finish`, spec 157 K3.3; state `finishing`): `stop` after the task it works on, `finish` at
     * once (the agent writes what it found and the run ends; the task stays queued). Absent: not asked.
     */
    stop?: 'stop' | 'finish';
    /** The task it works on in words (at most 200 characters), beside `task`. */
    taskText?: string;
}

/** `/status.limits`: the most runs at once (`run.parallel`), how many run now, the highest value the research takes. */
export interface LiveRunLimits {
    maxRuns: number;
    running: number;
    cap?: number;
}

/** One agent of `/status.agents`: its id, its name, and whether it is the research's own. */
export interface LiveAgent {
    id: string;
    name: string;
    default?: true;
}

/** Something the research waits for from the user. */
/**
 * Where the waiting items are answered, for the hint under them: a question
 * about a place is answered here in the app when the bridge lets it
 * (`placesHere`), everything else in the research. 'here' when all of them
 * are such questions, 'mixed' when only some are, 'research' otherwise.
 */
export function waitingAnswerPlace(items: readonly Pick<LiveWaiting, 'kind'>[], placesHere: boolean): 'here' | 'mixed' | 'research' {
    const here = placesHere ? items.filter(w => w.kind === 'place').length : 0;
    if (here === 0) return 'research';
    return here === items.length ? 'here' : 'mixed';
}

export interface LiveWaiting {
    id: string;
    what: string;
    on: string;
    /** Since when it waits (ISO time; empty when the research does not say). */
    at: string;
    /** The person it is about (REFN "P12"), when the research says. */
    person?: string;
    /** The research direction of the task ("G0002"; a newer research). */
    research?: string;
    /**
     * Everyone a task is about (`persons`, spec 150 K2.1, `waiting.persons`): REFNs in the task's order, no
     * duplicates, `person` among them when it names one. Absent from an older research (only `person` counts then).
     * (Not `persons`: a branch's `persons` is its count of people.)
     */
    personIds?: string[];
    /**
     * 'story': a new version of an approved story (the person's, or with `partner` the couple's), not a task.
     * 'permission': the research asks how it may download from an archive (`host`); `on` carries its terms.
     * 'houseStory' (spec 145 T4): a house's story (or its new version) waits for approval — the research's `story`
     * without a person, its id the house's record (A…), the house's key in `house`; never a person's story.
     * 'import' (`waiting.import`, 1127): one send of the app added many people the research holds as written by a
     * person; it asks whether they came from a family tree (import, merge). Its id `W-S-I…`, its send in `importAsk`.
     * 'deleted' (`waiting.deleted`, 1222): things deleted in the app earlier that the research only noted and still
     * has; one item for the whole research (`W-D`), how many in `deletedAsk`.
     * 'missing' (`waiting.missing`, 1224): the last file sent does not have many of the research's people; one question
     * for all of them instead of one each. Its id `W-N-I…`, the send in `missingAsk`.
     * The rest only from a research with `waiting.groups` in its features (see below).
     */
    kind?: 'story' | 'houseStory' | 'permission' | 'place' | 'branch' | 'hypothesis' | 'aside' | 'import' | 'deleted' | 'missing' | 'conflict' | 'move' | 'moved' | 'same' | 'result-left' | WaitingTaskKind;
    /** What a result of a task handed over left to decide (`task.handover`, spec 201 §7): kind `same` or `result-left`. */
    handoverAsk?: HandoverAsk;
    /**
     * 'move' (spec 194 U4 V6, a research with `hypothesis.move`): a hypothesis decided for a version that puts a
     * person (`person`) under other parents than the tree has; the research asks whether to move them. Its id
     * "W-M-<H>-<P>", a decision (section 'decide').
     * 'moved' (spec 194 K5.1, the same feature): an agent's decision of a hypothesis moved the child itself (`move.from`:
     * the family it was taken from, `move.to`: the one it was put in); said with Undo and Leave. Its id "W-MV-<H>-<P>".
     */
    move?: WaitingMove;
    /**
     * 'conflict' (spec 174 U4, a research with `waiting.groups`): an open conflict the person decides, its id the
     * conflict's ("X0007"), `person` the one it is about (a child's parents: the child; a couple's fact: its first
     * partner). `conflict` says what the research told of it: decidable by side here (`take`), the fact ("value" for
     * a fact's value; NAME, SEX, NPFX, NSFX, FAMC, PERSON) and, for a person removed on one side, what each side does
     * to them. Absent: decided in the research's terminal only.
     */
    conflict?: WaitingConflict;
    /**
     * 'conflict' of the sources (spec 177 §8, V6: an archive or a research waiting for its agent, as in its terminal):
     * how many claims it has (`claims`, no `take`). Decided one by one, in the dialog What the research knows.
     */
    claims?: number;
    /** 'import': the send it asks about (its input, day, how many people it added, up to 3 of them). */
    importAsk?: WaitingImportAsk;
    /** 'deleted': how many things deleted in the app the research still has. */
    deletedAsk?: { count: number };
    /** 'missing': the send, how many of the research's people it does not have and of how many, up to 3 of them. */
    missingAsk?: WaitingMissingAsk;
    /**
     * 'aside' (`inbox.aside`): a file of a book's inbox folder the research set aside (`/status.books.aside`), made
     * an item here (asideWaiting): its id `aside:<book>/<file>`, its book in `book`, a decision (section 'decide').
     */
    aside?: LiveBookAside;
    /**
     * 'hypothesis' (spec 074, V13; a research that decides hypotheses from the app): the item's id is the
     * hypothesis ("H0022"), `person` the first person of its question; the agent's proposal (a version's
     * letter, or 'none': no version holds) and whether it can be decided by a version from the app (`pick`).
     * Its question, versions and proposal's sentence come from the research's tree (GEDCOM), by its id.
     */
    proposal?: string;
    pick?: true;
    /**
     * The agent's proposal for a confirmed transcript (`kind: transcript`, `proposal.source`; spec 175 K2.1): the
     * source (S…) whose decision it waits for, taken at the source in the app, not in a terminal.
     */
    proposalSource?: string;
    /**
     * 'branch' (`offLine.branches`): a branch outside the directions grew; the research asks once what to do with it.
     * The branch, its tasks and people (the line it is near is `research`).
     * A place question (1219): how many people its facts are of (the one of them in `person`).
     */
    branch?: string;
    tasks?: number;
    persons?: number;
    /**
     * Where the item's task stands beside the directions (`waiting.offLine`, spec 050), as a queued task says it: outside
     * them and how it is taken ('never': its branch, `branch`, is not researched), or what it helps (`helps`) and the
     * whole reason (`why`). Never with `kind: 'branch'` (its own question); absent: not said (no task, an older research).
     */
    offLine?: 'occasional' | 'last' | 'never';
    helps?: QueueHelpsBy;
    why?: QueueWhy;
    /** A place question (1219): the years of its facts, first and last (the same when one). */
    years?: [number, number];
    /**
     * 'place' (spec 034 §9, `places.answer`): the research asks where a place
     * is. Its record id (the item's id is the same "L…"), the texts of the
     * tree's facts that belong to it, and the question with what it offers.
     */
    place?: string;
    forms?: string[];
    question?: WaitingPlaceQuestion;
    /** propose / conflict: 1–3 candidates (c1–c3). */
    candidates?: WaitingPlaceCandidate[];
    /** conflict: the location the place has now, and who gave it. */
    current?: { lat: number; lon: number; label?: string };
    by?: PlaceRecordBy;
    /** form: the change of the facts' place text the research proposes. */
    change?: WaitingPlaceChange;
    /** 'houseStory': the house's key ("belokamen|16"); also a person's task of a house (`houseDo`). */
    house?: string;
    /**
     * A person's task about a house (spec 145 T31 §3.5): `locate` – the research did not find the house's location,
     * the point is set by hand (the house's map); with `house`.
     */
    houseDo?: 'locate';
    /** A couple's story: the other partner (REFN). */
    partner?: string;
    /** A permission: the archive's host name. */
    host?: string;
    // The fields below come only from a research that announces `waiting.groups`
    // (Strom Research 1.13.2-beta.13); an older one sends none of them.
    /** The chip it goes under (derived from the kind when not said). */
    section?: WaitingSection;
    /** Where it is done: one archive's web, one office written to, the family, another web. */
    group?: WaitingGroup;
    /** 'sent': sent out, waiting for a reply from outside (absent: to do). */
    phase?: 'sent';
    /** When it was sent (ISO; only with phase 'sent'). */
    sentAt?: string;
    /** The day it was sent ("2026-11-24"; only with phase 'sent', from a research with `waiting.sentDay`): shown as it is (spec 149). */
    sentDay?: string;
    /**
     * 'handed' (spec 201): the task is handed over to another person or computer: to whom, since which day and how many
     * results came back. Awaits a reply, takes no action here; taken back only in the research's command line.
     */
    handed?: TaskHanded & { results: number };
    /** The research's order (the list comes sorted; kept for after a filter). */
    order?: number;
    /** A task's priority, 1–5. */
    priority?: number;
    /** A web address (http/https only). */
    url?: string;
    /** The query's text in the research (`notes/….md`; opened only by the `note` action). */
    note?: string;
    /** Whom a letter goes to. */
    to?: string;
    /** Where to look, in the task's order (`waiting.detail`, a task by hand; text for an agent). */
    where?: string[];
    /** When the task is done (`waiting.detail`). */
    doneWhen?: string;
    /**
     * Images of a book (kind 'images', or 'web' with one book): how many of
     * those asked for are there and how many it wants (absent: not known), the
     * missing numbers, the book (spec 048, research 1.27); an older research
     * sends only the folder, have and want.
     */
    inbox?: WaitingInbox;
    /** The task link's actions the research offers at it (only those are ever offered). */
    actions?: WaitingAction[];
    /** The one book the task waits for or works in ("B0002", spec 105); absent: none or several. */
    book?: string;
    /** What the research found wrong in how the task's waiting is recorded (spec 109; only with `tasks.audit`). */
    audit?: WaitingAudit;
    /** What doing it gains the research (spec 105 K4.1; only with `waiting.gain`): the order "Most helpful". */
    gain?: WaitingGain;
    /** The task can go back to the agent from the app (spec 089; only with `waiting.retry`, only at a task). */
    retry?: WaitingRetry;
    /** Why the task stays with a person (spec 211 §5); absent: the research does not say, its text stands alone. */
    byHand?: WaitingByHand;
    /** Read alone (`GET waiting/<T…>`, `waiting.later`): a task set aside until its images are tried again, not in `waiting`. */
    later?: QueueLater;
    /** The task asks to take back facts or records: Yes / No beside the answer (only with `task.takeBack`, only at a task). */
    takeBack?: WaitingTakeBack;
}

/**
 * `/status.features`: the research takes away what was deleted in the app (or asks), and says so in a send's answer
 * and in `/status.sends` (`removed`, `waiting`, `keptByDecision`). Without it a research only reports deletions.
 */
export const SYNC_DELETED_FEATURE = 'sync.deleted';

/** `/status.features`: the research reads which send a window's data hold (`_STROM_BASE`) and asks about an old value sent over a newer one (`older`). */
export const SYNC_BASE_FEATURE = 'sync.base';

/** `/status.features`: what waits says which conflict is about something deleted in the app (`gone`), with its sides. */
export const CONFLICT_GONE_FEATURE = 'conflict.gone';

/** What was deleted in the app, as the research names it. */
export const GONE_WHATS = ['fact', 'detail', 'part', 'child', 'relation', 'partner', 'couple', 'name', 'note', 'story', 'person',
    // Fields the file says it speaks of (_STROM_FIELDS); 'cite' only in a question.
    'contact', 'main', 'source', 'mediaDate', 'place', 'house', 'cite'] as const;
export type GoneWhat = typeof GONE_WHATS[number];

/** What a deletion is of; a kind not known: 'other' (counted, never dropped); not said: undefined. */
function goneWhatOf(value: unknown): GoneWhat | 'other' | undefined {
    if (typeof value !== 'string' || !value.trim()) return undefined;
    return (GONE_WHATS as readonly string[]).includes(value) ? value as GoneWhat : 'other';
}

/** Something deleted in the app that a send took away from the research (`removed`). */
export interface SyncRemovedItem {
    what: GoneWhat | 'other';
    person?: string;
    family?: string;
    /** The fact's tag ("BIRT"). */
    fact?: string;
    child?: string;
    name?: string;
    /** A place's point: the place's name; a word about a house: the house's key. */
    place?: string;
    house?: string;
}

/** A question a send left to decide (`conflicts[]`), as the answer names it. */
export interface SyncAsk {
    id: string;
    person?: string;
    family?: string;
    fact?: string;
    gone?: GoneWhat | 'other';
    /** A value emptied here (a birth's date and place) against the one there: asked as two values, without `gone`. */
    emptied?: true;
}

/** A question about something deleted here: a thing (`gone`), or a value emptied. */
export const isDeletedAsk = (a: SyncAsk): boolean => !!a.gone || !!a.emptied;

/** The question a send left about the people its file does not have (`missing`, `waiting.missing`): one, whatever their number. */
export interface SyncMissingSaid {
    id: string;
    count: number;
    of: number;
}

/** `missing` of a send's answer or record, checked. */
function missingSaid(r: Record<string, unknown>): { missing?: SyncMissingSaid } {
    const m = asRecord(r.missing);
    const count = asCount(m?.count), of = asCount(m?.of);
    return m && isMissingAskId(m.id) && count !== null && count > 0 ? { missing: { id: m.id, count, of: Math.max(of ?? 0, count) } } : {};
}

/** What a research with `sync.deleted` says of deletions and questions; a list is there only when it has something. */
export interface SyncDeletedSaid {
    /** What was deleted in the app and is taken away in the research now (at most 50), and how many in all. */
    removed?: SyncRemovedItem[];
    removedCount?: number;
    /** The questions this send left to decide (at most 50). */
    asks?: SyncAsk[];
    /** Questions of earlier sends about the same things, still open ("X0002"). */
    waiting?: string[];
    /** Decided to stay in the research ("X0002"): the same deletion sent again changes nothing. */
    keptByDecision?: string[];
}

/** `removed`, `waiting`, `keptByDecision` and the questions of a send's answer or record, checked. */
export function sanitizeDeletedSaid(r: Record<string, unknown>): SyncDeletedSaid {
    const ref = (v: unknown, shape: RegExp): string | undefined => typeof v === 'string' && shape.test(v.trim()) ? v.trim() : undefined;
    const about = (x: Record<string, unknown>): { person?: string; family?: string; fact?: string } => {
        const person = ref(x.person, /^P\d{1,9}$/), family = ref(x.family, /^F\d{1,9}$/), fact = ref(x.fact, /^[A-Z_]{2,8}$/);
        return { ...(person ? { person } : {}), ...(family ? { family } : {}), ...(fact ? { fact } : {}) };
    };
    const items = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.slice(0, 50) : [])
        .map(x => asRecord(x)).filter((x): x is Record<string, unknown> => !!x);
    const removed = items(r.removed).map((x): SyncRemovedItem => {
        const child = ref(x.child, /^P\d{1,9}$/);
        const name = cleanText(x.name, 120), place = cleanText(x.place, 120), house = cleanText(x.house, 120);
        return { what: goneWhatOf(x.what) ?? 'other', ...about(x), ...(child ? { child } : {}), ...(name ? { name } : {}),
            ...(place ? { place } : {}), ...(house ? { house } : {}) };
    });
    const removedCount = Math.max(Array.isArray(r.removed) ? r.removed.length : 0, asCount(r.removedCount) ?? 0);
    const asks: SyncAsk[] = [];
    for (const x of items(r.conflicts)) {
        const id = researchConflictRef(x.id ?? x.conflict);
        if (!id || asks.some(a => a.id === id)) continue;
        const gone = goneWhatOf(x.gone);
        const sides = asRecord(x.sides);
        const at = about(x);
        const emptied = !gone && !!at.fact && at.fact !== 'PERSON'
            && (x.emptied === true || (sides?.user === '' && typeof sides.research === 'string' && sides.research.trim() !== ''));
        asks.push({ id, ...at, ...(gone ? { gone } : {}), ...(emptied ? { emptied: true as const } : {}) });
    }
    const waiting = conflictIds(r.waiting);
    const kept = conflictIds(r.keptByDecision);
    return {
        ...(removed.length ? { removed } : {}), ...(removedCount ? { removedCount } : {}), ...(asks.length ? { asks } : {}),
        ...(waiting.length ? { waiting } : {}), ...(kept.length ? { keptByDecision: kept } : {}),
    };
}

/** What a waiting conflict says of itself (`kind: conflict`, spec 174 U4). */
export interface WaitingConflict {
    take: true;
    /** NAME, SEX, NPFX, NSFX, FAMC, PERSON, or "value" (a fact's value). */
    fact: string;
    /**
     * Something deleted in the app that the research asks about before it goes (`conflict.gone`): what of it. The app's
     * side takes it away in the research, the research's keeps it. A kind this app does not know: 'other'.
     */
    gone?: GoneWhat | 'other';
    /** The app's side is the value of a window that had not loaded the newer one (`conflict.older`, `sync.base`). */
    older?: true;
    /** PERSON or `gone`: what each side does to the person, or to what was deleted. */
    sides?: { user: 'keep' | 'remove'; research: 'keep' | 'remove' };
    /** PERSON (spec 175): the person's name as the research shows it (none for a shielded living person), the year born, the send (I…) that deleted them. */
    name?: string;
    born?: string;
    sent?: string;
    /** The sides as short texts in the research's language (the value; FAMC the parents' names; PERSON "deleted …" / "edited …"). */
    values?: { user: string; research: string };
    /** What the agent proposed of it when it looked at the result it came from (spec 201 §2.10): `user` the app's side, `research` the result's, `later` it was not sure. */
    proposal?: { take: 'user' | 'research' | 'later'; reason: string };
}

/**
 * `/status.features` (0101): a task set aside until its images are tried again (`queue[].later`) is read as an item to
 * save by hand (`GET waiting/<T…>`) and takes its images (`PUT media` with the task). It never counts as waiting.
 */
export const WAITING_LATER_FEATURE = 'waiting.later';

/** `/status.features`: a waiting task can go back to the agent from the app (`retry` of its item, `{do: "retry"}`; spec 089). */
export const WAITING_RETRY_FEATURE = 'waiting.retry';

/**
 * `/status.features` (spec 185): one word for the person's answer that can be changed until the agent takes it up — the
 * answer goes first in the queue (`first: true`), the queue's tasks say `answered`, `POST tasks/<T…>/answer` edits or
 * takes it back, an answer twice is 409 `waiting.answered`, and a task's file followed by the answer's text says so
 * (`X-Strom-Answer-Follows: 1`). A device's gateway names it in `device.actions` too.
 */
export const WAITING_ANSWER_EDIT_FEATURE = 'waiting.answer.edit';

/**
 * `/status.features`: the whole text of the person's answer a task holds is read on request (`GET tasks/<T…>/answer`
 * → `{whole, at}`), where the queue and the status give only its excerpt. Without it an answer cut there is not
 * changed here (a change would cut it short).
 */
export const WAITING_ANSWER_WHOLE_FEATURE = 'waiting.answer.whole';

/** Longest answer text kept from the research: its excerpt (200 characters as a person sees them; a cut one says `cut`). */
export const ANSWERED_TEXT_MAX = 200;

/**
 * The person's answer a task holds until the agent takes it up (spec 185, `answered` of a queue's task, of a write's
 * reply, and `answer` of 409 `waiting.answered`): when, its text (`cut`: the research gives only its start, ending
 * "…"), where it was given (the app, or the research's own menu or window; absent: a word not known here), the device
 * it came from, and whether it can be taken back (`undo`: absent = not said).
 */
export interface LiveAnswered {
    at: string;
    text: string;
    cut?: true;
    givenIn?: 'app' | 'terminal';
    device?: DeviceClient;
    undo?: boolean;
}

/** An answer as the research says it, checked (untrusted: no time or no text = none). */
export function liveAnswered(value: unknown): LiveAnswered | null {
    const r = asRecord(value);
    if (!r) return null;
    const at = typeof r.at === 'string' && r.at.length <= 40 && Number.isFinite(Date.parse(r.at)) ? r.at : '';
    const raw = typeof r.text === 'string' ? r.text.normalize('NFC').replace(/\r\n?/g, '\n')
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim() : '';
    if (!at || !raw) return null;
    // Longer than the research's excerpt: cut by characters as a person sees them (never half an emoji), "…" at its end.
    const chars = raw.length > ANSWERED_TEXT_MAX ? graphemes(raw) : null;
    const text = chars && chars.length > ANSWERED_TEXT_MAX ? `${chars.slice(0, ANSWERED_TEXT_MAX - 1).join('')}…` : raw;
    const device = sanitizeResearchClient(r.device);
    const givenIn = r.givenIn === 'app' || r.givenIn === 'terminal' ? r.givenIn : null;
    return {
        at, text, ...(r.cut === true || text !== raw ? { cut: true as const } : {}),
        ...(givenIn ? { givenIn } : {}),
        ...(device ? { device } : {}),
        ...(typeof r.undo === 'boolean' ? { undo: r.undo } : {}),
    };
}
/**
 * `/status.features` (research 1.43, `strom task wait --take-back`): a task of an instruction asks the person's yes
 * to take back facts or records of the research — its waiting item's `wait: {takeBack: [ID…], yes, no}` (the
 * words Yes and No send, in the research's language, as they are) and `takeBack: {asked, allowed}` of
 * `GET /tasks/<T…>` after the answer. The answer itself goes as any other (`POST /waiting/<T…> {do: "answer"}`).
 */
export const TASK_TAKE_BACK_FEATURE = 'task.takeBack';

/** What a waiting task asks to take back: the IDs in the question's order, and the words of its Yes and No. */
export interface WaitingTakeBack {
    ids: string[];
    yes: string;
    no: string;
}

/** An ID a task may ask to take back: a fact (E…) or a record of the research (P…, F…, S…, …). */
const TAKE_BACK_ID = /^[A-Z]{1,3}\d{1,9}$/;
/** A word Yes or No sends: one word of letters (any language). */
const TAKE_BACK_WORD = /^[\p{L}\p{M}]{1,40}$/u;

/** The IDs of a take-back (each once, in their order, at most 50); none valid: null. */
export function takeBackIds(value: unknown): string[] | null {
    if (!Array.isArray(value)) return null;
    const out: string[] = [];
    for (const v of value.slice(0, 200)) {
        const id = typeof v === 'string' ? v.trim() : '';
        if (TAKE_BACK_ID.test(id) && !out.includes(id)) out.push(id);
        if (out.length >= 50) break;
    }
    return out.length ? out : null;
}

/** An item's `wait` asking to take back, or null: without its IDs or without both words it is not one. */
export function sanitizeWaitingTakeBack(value: unknown): WaitingTakeBack | null {
    const r = asRecord(value);
    const ids = r ? takeBackIds(r.takeBack) : null;
    const yes = typeof r?.yes === 'string' ? r.yes.trim() : '';
    const no = typeof r?.no === 'string' ? r.no.trim() : '';
    if (!ids || !TAKE_BACK_WORD.test(yes) || !TAKE_BACK_WORD.test(no) || yes === no) return null;
    return { ids, yes, no };
}
/**
 * `/status.features` (1127): the research asks in Awaiting action whether a big send of the app came from a family
 * tree (`kind: import`, `W-S-I…`), its preview (`GET waiting/W-S-I…/preview`) and its answer (`POST waiting/W-S-I…`
 * `{do: import | own}`). Without it no such item is taken.
 */
export const WAITING_IMPORT_FEATURE = 'waiting.import';
/**
 * `/status.features` (1222): what was deleted in the app earlier and the research only noted waits as one item
 * (`kind: deleted`, `W-D`): its list (`GET waiting/W-D/preview`) and the decision (`POST waiting/W-D`
 * `{do: take | keep | undo}`). Without it no such item is taken.
 */
export const WAITING_DELETED_FEATURE = 'waiting.deleted';
export const WAITING_DELETED_ID = 'W-D';
/**
 * `/status.features` (1224): a file sent without many of the research's people asks once (`kind: missing`, `W-N-I…`)
 * instead of once per person: its list (`GET waiting/W-N-I…/preview`) and the decision (`POST waiting/W-N-I…`
 * `{do: keep | each | undo}`); a send's answer and record say it as `missing`. Without it no such item is taken.
 */
export const WAITING_MISSING_FEATURE = 'waiting.missing';

/** What a question about the people missing from a file sent says of it (`kind: missing`). */
export interface WaitingMissingAsk {
    input: string;
    /** "YYYY-MM-DD". */
    day: string;
    count: number;
    of: number;
    samples: WaitingImportSample[];
}

/** One person of an import question: the research's REFN and name. */
export interface WaitingImportSample {
    id: string;
    name: string;
}

/** The send an import question asks about (`kind: import`). */
export interface WaitingImportAsk {
    /** The research's input of the send ("I0042"). */
    input: string;
    /** The day of the send (YYYY-MM-DD). */
    day: string;
    /** How many people the send added. */
    persons: number;
    /** Up to 3 of them still unedited, in the send's order. */
    samples: WaitingImportSample[];
}
/**
 * Why a task that can go back to the agent waits now: the agent's browser held
 * its downloads back, the agent's session stopped midway, the archive's viewer
 * only lets the agent read the images on screen, the agent's browser is ready
 * now, the browser extension is not connected, the agent has no browser.
 */
export type WaitingRetryWhy = 'held' | 'stopped' | 'screen' | 'ready' | 'no-extension' | 'agent-without-browser' | 'archive-refused';
export const WAITING_RETRY_WHYS: readonly WaitingRetryWhy[] = ['held', 'stopped', 'screen', 'ready', 'no-extension', 'agent-without-browser', 'archive-refused'];
/**
 * An item's `retry` (spec 089): why it waits (an unknown `why` is told by
 * `says`, in the research's language), whether the agent only reads it on
 * screen, the archive's host, how many images it still misses (absent: not
 * known), when it went back last and waits again, and whether it can go back
 * now (false: three times in 24 hours, again from `until`). Nothing of it is
 * worked out in the app.
 */
export interface WaitingRetry {
    why: WaitingRetryWhy | string;
    screen?: boolean;
    host?: string;
    images?: number;
    says?: string;
    again?: { at: string };
    can: boolean;
    until?: string;
}

/** Most missing images taken from a `retry`. */
const MAX_RETRY_IMAGES = 100_000;

/** A valid ISO-like time (Date.parse takes it), or ''. */
function retryTime(value: unknown): string {
    const t = cleanText(value, 40);
    return t && Number.isFinite(Date.parse(t)) ? t : '';
}

/** An item's `retry`, or null: without a boolean `can` or a word of `why` it is not one. Invalid fields are dropped. */
export function sanitizeWaitingRetry(value: unknown): WaitingRetry | null {
    const r = asRecord(value);
    if (!r || typeof r.can !== 'boolean') return null;
    const why = typeof r.why === 'string' && /^[a-z][a-z0-9-]{0,40}$/.test(r.why.trim()) ? r.why.trim() : '';
    if (!why) return null;
    const host = researchArchiveHost(r.host);
    const images = typeof r.images === 'number' && Number.isInteger(r.images) && r.images >= 0 && r.images <= MAX_RETRY_IMAGES ? r.images : null;
    const says = cleanText(r.says, MAX_WAITING_ON);
    const again = asRecord(r.again) ? retryTime(asRecord(r.again)!.at) : '';
    // An archive that refused access: a person saves the images, nothing goes back.
    const can = r.can && why !== 'archive-refused';
    const until = can || why === 'archive-refused' ? '' : retryTime(r.until);
    return {
        why, ...(r.screen === true ? { screen: true } : {}), ...(host ? { host } : {}), ...(images !== null ? { images } : {}),
        ...(says ? { says } : {}), ...(again ? { again: { at: again } } : {}), can, ...(until ? { until } : {}),
    };
}

/** `/status.features`: the items of `waiting` say what doing them gains (`gain`; spec 105 K4.1, Strom Research 1.37). */
export const WAITING_GAIN_FEATURE = 'waiting.gain';
/** The order "Most helpful" is offered: the research says its items' gains (`waiting.gain`). */
export function waitingGainOn(s: { features?: readonly string[] | null } | null | undefined): boolean {
    return !!s?.features?.includes(WAITING_GAIN_FEATURE);
}
/** The parts of a gain: a new generation (whose parents are missing), the direct line, the tasks it unblocks. */
export type WaitingGainPart =
    | { kind: 'generation'; person?: string; name?: string; missing: 'parents' | 'father' | 'mother' }
    | { kind: 'line' }
    | { kind: 'unblocks'; n: number };
/**
 * What doing an item gains: its score (only for the order, never shown as a
 * number), the reason as the research says it (in its language; may be
 * empty) and the reason's parts.
 */
export interface WaitingGain { score: number; says: string; parts: WaitingGainPart[] }
/** Most parts of a gain kept (the research sends three kinds, one each). */
const MAX_GAIN_PARTS = 6;
/** The highest score taken (the research's is at most 180). */
const MAX_GAIN_SCORE = 1_000_000;
const GAIN_MISSING: readonly string[] = ['parents', 'father', 'mother'];

/** An item's `gain`, or null: no positive score (an item without a gain goes last, as one with none). Unknown parts are dropped. */
export function sanitizeWaitingGain(value: unknown): WaitingGain | null {
    const r = asRecord(value);
    if (!r || typeof r.score !== 'number' || !Number.isFinite(r.score) || r.score <= 0) return null;
    const parts: WaitingGainPart[] = [];
    for (const raw of Array.isArray(r.parts) ? r.parts.slice(0, 20) : []) {
        const p = asRecord(raw);
        if (!p) continue;
        if (p.kind === 'generation' && typeof p.missing === 'string' && GAIN_MISSING.includes(p.missing)) {
            const person = researchPersonRef(p.person);
            const name = cleanText(p.name, MAX_NAME);
            parts.push({ kind: 'generation', ...(person ? { person } : {}), ...(name ? { name } : {}), missing: p.missing as 'parents' | 'father' | 'mother' });
        } else if (p.kind === 'line') {
            parts.push({ kind: 'line' });
        } else if (p.kind === 'unblocks') {
            const n = asCount(p.n);
            if (n !== null && n > 0) parts.push({ kind: 'unblocks', n });
        }
        if (parts.length >= MAX_GAIN_PARTS) break;
    }
    return { score: Math.min(r.score, MAX_GAIN_SCORE), says: cleanText(r.says, 300), parts };
}

/** What a place question asks: pick a candidate, a location against another, a change of the written place. */
export type WaitingPlaceQuestion = 'propose' | 'conflict' | 'form';
const PLACE_QUESTIONS: readonly string[] = ['propose', 'conflict', 'form'];

/** A candidate location of a place question. */
export interface WaitingPlaceCandidate {
    id: 'c1' | 'c2' | 'c3';
    name: string;
    district?: string;
    country?: string;
    lat: number;
    lon: number;
    why?: string;
    source?: { title: string; url?: string };
}

/** A place and house as written in the facts (form question). */
export interface WaitingPlaceForm { place: string; house?: string }
export interface WaitingPlaceChange { from: WaitingPlaceForm; to: WaitingPlaceForm; facts: number }

/** The bridge feature that sends the fields of `waiting` items above. */
export const WAITING_GROUPS_FEATURE = 'waiting.groups';
/** A task's kind in the waiting list (`waiting.groups`). */
export type WaitingTaskKind = 'takeover' | 'check' | 'images' | 'letter' | 'family' | 'web' | 'handed' | 'other';
/** To whom a task is handed over ('' = not said) and since which day ("2026-12-25"; '' = not said). */
export interface TaskHanded { to: string; since: string }
/** The chips of "Awaiting action", in their order. */
export const WAITING_SECTIONS = ['decide', 'images', 'letter', 'family', 'web', 'other'] as const;
export type WaitingSection = typeof WAITING_SECTIONS[number];
/** Kinds of places a waiting item is done at. */
export const WAITING_GROUP_KINDS = ['archive', 'office', 'family', 'web', 'other'] as const;
export type WaitingGroupKind = typeof WAITING_GROUP_KINDS[number];
/** A place items are done at; an archive's group names its website (`url`, research 1.27). */
export interface WaitingGroup { key: string; name: string; kind: WaitingGroupKind; url?: string }
/**
 * The actions a waiting item may offer: the task link's (answer: the link
 * without `do`), and `images` — images of its book sent from the app through
 * the bridge (`accepts.media.taskImages`, spec 048).
 */
export const WAITING_ACTIONS = ['answer', 'file', 'note', 'folder', 'images', 'sent', 'chat'] as const;
export type WaitingAction = typeof WAITING_ACTIONS[number];
/** The actions that go by the task link (all but `images`, which goes through the bridge). */
export type WaitingLinkAction = Exclude<WaitingAction, 'images'>;

/** Most missing image numbers kept (the research sends at most 50). */
export const MAX_INBOX_MISSING = 50;
/** The highest image number taken (`X-Strom-Image`: 1–6 digits). */
export const MAX_IMAGE_NUMBER = 999_999;

/** A task's images of a book as the research counts them (`inbox` of a waiting item, of a task image's answer). */
export interface WaitingInbox {
    /** Of the images asked for, how many are there (registered or lying in the folder). */
    have: number;
    /** How many it asks for; absent: not known (a website looked at for one book). */
    want?: number;
    /** The numbers still missing, ascending (at most 50); absent: an older research. */
    missing?: number[];
    /** The book's title, for the eye (at most 120 characters). */
    book?: string;
    /** The images asked for as the research says them ("57–58"). */
    images?: string;
    /** The book's record set ("B0012"). */
    recordset?: string;
    /** Its folder in the shared inbox (the name alone), and the whole path ('' = not said). */
    folder?: string;
    dir: string;
    /** Files lying in the folder, not taken yet. */
    lying?: number;
    /**
     * The book's next free image number — only at a task that does not know
     * how many it wants (K044). Its presence says the research numbers a file
     * without a number itself; an older research leaves it out.
     */
    next?: number;
}
/**
 * A child's move after a hypothesis decided (spec 194 U4 V6, `waiting[].kind: 'move'`, `notWritten[].move`): the
 * hypothesis and its version, the family the person is a child of now (`from`) and the one the version says (`to`),
 * with the parents of each (P…, father first as the research gives them).
 */
export interface WaitingMove {
    hypothesis: string;
    variant: string;
    from: string;
    to: string;
    fromParents: string[];
    toParents: string[];
}

/** The bridge says a child's move after a hypothesis decided (`waiting[]` kind `move`, `POST device/hypothesis/<H>/move`). */
export const HYPOTHESIS_MOVE_FEATURE = 'hypothesis.move';

/** The id of a move's waiting item ("W-M-H0007-P0012"). */
export function isWaitingMoveId(v: unknown): v is string {
    return typeof v === 'string' && /^W-M-H\d{1,9}-P\d{1,9}$/.test(v);
}

/** The id of a child an agent's decision moved itself ("W-MV-H0007-P0012", spec 194 K5.1). */
export function isWaitingMovedId(v: unknown): v is string {
    return typeof v === 'string' && /^W-MV-H\d{1,9}-P\d{1,9}$/.test(v);
}

/** Parents of a family (P…, at most two, each once); null: not a list. */
function moveParents(v: unknown): string[] | null {
    if (!Array.isArray(v)) return null;
    const out: string[] = [];
    for (const x of v.slice(0, 4)) {
        const p = researchPersonRef(x);
        if (p && !out.includes(p)) out.push(p);
    }
    return out.slice(0, 2);
}

/**
 * A move's fields as the research says them (on the waiting item itself, or in a `move` object as the app keeps
 * it); null when one is not valid. `hypothesis` and `variant` may be absent (`notWritten[].move` names neither).
 */
export function sanitizeWaitingMove(value: unknown, needHypothesis = true): WaitingMove | null {
    const r = asRecord(value);
    if (!r) return null;
    const hypothesis = researchHypothesisRef(r.hypothesis);
    const variant = typeof r.variant === 'string' && /^[A-Z]{1,3}$/.test(r.variant) ? r.variant : null;
    const from = researchFamilyRef(r.from);
    const to = researchFamilyRef(r.to);
    const fromParents = moveParents(r.fromParents);
    const toParents = moveParents(r.toParents);
    if (!from || !to || from === to || !fromParents || !toParents) return null;
    if (needHypothesis && (!hypothesis || !variant)) return null;
    return { hypothesis: hypothesis ?? '', variant: variant ?? '', from, to, fromParents, toParents };
}

/** Each kind's chip. */
const KIND_SECTION: Record<string, WaitingSection> = {
    story: 'decide', permission: 'decide', place: 'decide', branch: 'decide', hypothesis: 'decide', conflict: 'decide', move: 'decide', moved: 'decide', takeover: 'decide', check: 'decide',
    import: 'decide', images: 'images', letter: 'letter', family: 'family', web: 'web', handed: 'other', other: 'other',
};

/** A research direction ("research" in the research, id G…): kinds, state, counts. */
export type LiveDirectionKind = 'ancestors' | 'descendants' | 'person' | 'question';
export interface LiveDirection {
    id: string;
    name: string;
    state: 'active' | 'paused' | 'done';
    /** The fields below come from a newer research only. */
    direction?: LiveDirectionKind;
    /** The person it starts from (REFN). */
    focus?: string;
    /** Tasks in the queue. */
    tasks?: number;
    /** Tasks waiting for the user. */
    waiting?: number;
    /** An agent works on it now (not a paused run). */
    working?: boolean;
    /** Why it was paused or ended, when the user said. */
    reason?: string;
    /** When its state last changed (ISO). */
    since?: string;
    /** Ancestors only: known ancestors per generation (parents first). */
    generations?: number[];
    /** What its last session did. */
    last?: { at: string; text: string };
    /** Its place in the order of work (1 = first; with `caps.directionsOrder`). */
    order?: number;
    /** How far it reaches: generations at most, only before a year (absent: no limit). */
    limits?: DirectionLimits;
    /** A question direction: the question. */
    question?: string;
    /**
     * A person's own note, lines kept (`directions.ownNote`): for people only. Shown in the direction's detail
     * and its form, and sent nowhere else: no export, no shared link, no text for an agent.
     */
    ownNote?: string;
    /** A review: how far it reaches. */
    review?: { scope: ResearchReviewScope };
    /** When it was created (ISO). */
    created?: string;
    /** The direction it came from ("G0001"). */
    parent?: string;
    /** What it found in its last days (`directions.found`; absent: nothing in them). */
    found?: DirectionFound;
    /** The fields below only with `run.lines` in `features` (spec 126 U10). The run that holds the direction (`/status.runs[].id`); absent: none. */
    run?: string;
    /** A run of the direction can start now (absent: not said; the app reckons it itself). */
    canStart?: boolean;
    /** Why it cannot (with `canStart: false`): one of the fixed words; a word not known here is `unknown`. */
    why?: DirectionRunWhy;
    /** The agent the research keeps for the direction's run (`/status.agents[].id`); absent: none kept. */
    agent?: string;
}

/**
 * Why a direction's run cannot start (`researches[].why`, spec 126 U10): it has a run, it is paused or
 * ended, nothing in its queue, the most runs work, no agent's command line, an archive, a research
 * waiting for its agent, an older run of the tree (before 1.25); `unknown`: a word not known here.
 */
export type DirectionRunWhy = 'running' | 'paused' | 'done' | 'empty' | 'limit' | 'noAgent' | 'archive' | 'waitingAgent' | 'oldRun' | 'unknown';
const DIRECTION_RUN_WHYS: readonly string[] = ['running', 'paused', 'done', 'empty', 'limit', 'noAgent', 'archive', 'waitingAgent', 'oldRun'];

/** A direction's limits (each absent: no limit of that kind). */
export interface DirectionLimits {
    generations?: number;
    before?: number;
}

/** What a direction found in its last `days` days: sessions, persons, sources, and (some of) those persons' REFNs. */
export interface DirectionFound {
    days: number;
    sessions: number;
    persons: number;
    sources: number;
    people: string[];
}

/** What the research's bridge can do with the directions (`/status.caps`, Strom Research 1.26). */
export interface ResearchCaps {
    /** Create, edit, set the state and the order through the bridge (`POST /directions…`). */
    directionsWrite: boolean;
    /** `researches[]` comes in the order of work, each with `order`; `POST /directions/order`. */
    directionsOrder: boolean;
    /** What the order means for the queue: more time on the top ones, or one after another (absent: not said). */
    orderMode?: 'weight' | 'strict';
    /** The kinds the bridge creates. */
    directionKinds: LiveDirectionKind[];
    /** A second direction of the same person and kind is created. */
    duplicateDirections: boolean;
    /** Branches outside the directions, their choices and the reason of a task's place. */
    offLineBranches: boolean;
}

/** `/status.waitingCounts`: items to do by the directions (`todo`, those of no task too) and outside them (`offLine`). */
export interface LiveWaitingCounts { todo: number; offLine: number }

/** The bridge's /status (and the `hello` event), checked and cleaned. */
export interface LiveStatus {
    treeId: string | null;
    name: string;
    head: string;
    /** The research's main person (its id, e.g. "P0012"), who its tree starts with; absent: not said, or no such id. */
    mainPerson?: string;
    /** When the research last changed (its head commit's time, ISO; '' = not said). */
    headAt: string;
    persons: number | null;
    families: number | null;
    working: LiveWorker[];
    waiting: LiveWaiting[];
    /** `waitingCounts` (with `waiting.offLine`): what is to do, of the directions and outside them; absent: not said (one direction at most). */
    waitingCounts?: LiveWaitingCounts;
    /** The research listed more in `waiting` than is read here: a question missing in it may still be open. */
    waitingCut?: true;
    /** strom-research:// actions this computer handles (empty: none announced). */
    links: ResearchLinkAction[];
    /** The agent's queue, in its order (at most 20). */
    queue: LiveQueueItem[];
    /** How many more tasks the queue holds beyond `queue`. */
    queueMore: number;
    /** A newer Strom Research is out ("1.7.0"); null: none. */
    update: { version: string } | null;
    /** What the agent cost this month; null: not said. */
    spend: LiveSpend | null;
    /** The last send the research took in; null: none. */
    lastIntake: LiveIntake | null;
    /** The research's directions (empty: an older research, or none said). */
    researches: LiveDirection[];
    /** What the research takes from the app (Strom Research 1.12+); null: an older research. */
    accepts: ResearchAccepts | null;
    /** What the app sent and waits for a decision in the research; null: an older research. */
    inbox: ResearchInbox | null;
    /** The app's sends of the last days and what became of each; null: an older research. */
    sends: ResearchSendRecord[] | null;
    /** The research's own version (`strom`, "1.11.0"; '' = not said). */
    version: string;
    /** What its bridge can do (`features`, "sync.takenBack" …; Strom Research 1.12.0-rc.20); null: not said (older). */
    features: string[] | null;
    /** The bridge's own count of the last 24 hours (`status.recent` in `features`); null: not sent, not valid, or an older research. */
    recent: LiveRecent | null;
    /** Batches of "Add materials" of the last days and any not yet sorted; null: an older research. */
    batches: LiveBatch[] | null;
    /** `linkScheme`: the research's own link scheme (a second install, "strom-research-beta"); absent: the default. */
    linkScheme?: string;
    /** `channel: "beta"`: the research runs in its beta channel; absent: production (or an older research). */
    channel?: 'beta';
    /** The phone connection of this computer (`status.phone`, read only with `phone` in `features`); absent: the research has none. */
    phone?: PhoneSummary;
    /** Documents read, being read or waiting (`status.reads`, with `read.now` in `features`), newest first; absent: none said. */
    reads?: LiveRead[];
    /** `tree.kind` (with `tree.kind` in `features`): what the tree is to the app; a research waiting for its agent is an archive. */
    treeKind?: ResearchTreeKind;
    /** `tree.state` (with `tree.state` in `features`): a research, one waiting for its agent, or an archive. */
    treeState?: ResearchTreeState;
    /**
     * `tree.demo: true`: the research is the showcase `strom demo` made (spec 143 K2): read like a research,
     * with nothing of the agent's offered; absent: any other research.
     */
    treeDemo?: true;
    /** `verify` (with `verify` in `features`, not for an archive or a waiting tree): facts by their re-verification state (spec 065). */
    verify?: LiveVerifyStatus;
    /** `seal` (with `seal.foreign` in `features`): the tree's key is on this computer, or it was sealed on another one. */
    seal?: 'here' | 'elsewhere';
    /** `notDownloaded` (with `tree.notDownloaded` in `features`): files of the tree a cloud folder has not brought down yet. */
    notDownloaded?: number;
    /**
     * `treesRoot` (Strom Research 1.37): the folder this computer's research makes new researches in, an absolute
     * path for display only (the folder of a copy's new research, spec 139 §11.4); absent: not said.
     */
    treesRoot?: string;
    /**
     * `experiments` (with `experiments` in `features`): `history` = the research looks for events of the time for this tree;
     * with `experiments.split` also each search alone: `regions` (history of regions) and `places` (history of places).
     */
    experiments?: {
        history: boolean; regions?: boolean; places?: boolean;
        /**
         * spec 035 (with `history.kinds` in `features`): the kinds of events searched for this tree (in kind order),
         * whether the research has its own value (else the computer's default applies) and that default.
         */
        kinds?: HistoryKind[]; kindsOwn?: boolean; kindsDefault?: HistoryKind[];
        /**
         * spec 171 §5 (with `experiments.historyMode`): `auto` — the research searches the regions and places by
         * itself; `planned` — only what a person planned (`POST /history/plan`).
         */
        historyMode?: HistoryMode;
        /** spec 171 §5 (with `experiments.historyPlaces.on`): the places' own history searched by itself. */
        historyPlaces?: boolean;
    };
    /** `history.rev` (with `history.events` in `features`): a print of what `GET /history` returns; read it again when it changes. */
    historyRev?: string;
    /** `quality.rev` (with `quality.read` in `features`): a print of what `GET /quality` returns (spec 021 §D). */
    qualityRev?: string;
    /** `directions.rev` (with `directions.places` in `features`): a print of who stands where in the lines; read `GET /directions/people` again when it changes. */
    directionsRev?: string;
    /** `experiments.historyPace` (with `experiments.pace` in `features`): how often the research looks for history. */
    historyPace?: HistoryPace;
    /** `history.placeEstimate` (with `history.place` in `features`): one place's own history, minutes and (measured) USD. */
    historyPlaceEstimate?: { minutes: [number, number]; usd?: [number, number] };
    /** `stories.history` (with `stories.history` in `features`): the research may use the history of places in stories. */
    storiesHistory?: boolean;
    /**
     * `census` (with `census` in `features`, spec 106): census records as a source for this research and how many
     * census tasks are set aside while it is off. Null: the research has the feature but did not say a valid state
     * (not known); absent: a research without the feature.
     */
    census?: LiveCensus | null;
    /**
     * `houses` (with `house` in `features`, spec 030): the house histories of this research — the setting, the
     * revision of all houses (a new one = read `GET /houses` again) and the houses by state. Null: the feature
     * but no valid state said; absent: a research without the feature.
     */
    houses?: LiveHouses | null;
    /**
     * `intake` (with `intake.auto` in `features`, spec 130): whether the research sorts a closed batch by itself
     * (tasks of sorting for the agent). Absent: not said (an archive, a research waiting for its agent, an older
     * research) — then no switch is offered.
     */
    intake?: LiveIntakeSetting;
    /**
     * `regions` (with `regions.auto` in `features`, spec 188 §9): whether the research proposes frames of people
     * and houses when it sorts photos (tasks for the agent). Absent: not said (an archive, a research waiting for
     * its agent, an older research) — then no switch is offered.
     */
    regions?: LiveRegionsSetting;
    /**
     * `readTogether` (with `settings.readTogether` in `features`, spec 212): more questions in one reading. Absent:
     * not said (an archive, a research waiting for its agent, an older research) — then no switch is offered.
     */
    readTogether?: LiveReadTogether;
    /**
     * `sort` (with `sort.confirm` in `features`, spec 102 U8): whether Sort with the agent asks for the cost each
     * time (`ask`) or not (`no`, set only by a person in the research's terminal). Absent: not said (an archive, a
     * research waiting for its agent, an older research) — then no switch is offered and the dialog asks.
     */
    sort?: LiveSortSetting;
    /**
     * `hypotheses.decide` (with `hypotheses.decide` in `features`, spec 060): who decides the research's
     * hypotheses; a value the app does not know reads as `person`. Absent: not said (an archive, a research
     * waiting for its agent, an older research).
     */
    hypothesesDecide?: ResearchHypothesesDecide;
    /**
     * `readAgain` (with `read.sourceTask` in `features`, spec 059): the state of each source whose newest reading
     * differs from its transcript, by source id (S…). Absent: not said (an archive, a research waiting for its agent, an older research).
     */
    readAgain?: Record<string, ReadSourceState>;
    /**
     * The agent's proposals for confirmed transcripts (`waiting` items of kind `transcript`, with `read.sourceTask` in
     * `features`), by source id (S…): also for a source with no differing newer reading. Absent: none.
     */
    sourceProposals?: Record<string, ReadSourceProposal>;
    /** `busy` (with `status.busy` in `features`): sessions and runs working now; absent: not said (an archive, an older research). */
    busy?: LiveBusy;
    /**
     * `handoffs` (with `handoffs` in `features`, Strom Research 1.35): the ids of the links (`&handoff=<uuid>`) the
     * research took in the last 60 s, lowercase, newest first; absent: not said (an older research).
     */
    handoffs?: string[];
    /** `work` (with `work.link` in `features`, spec 052 §5): the gate and a session's length; absent: not said (an archive, an older research). */
    work?: LiveWork;
    /** `caps`: what the bridge does with the directions; absent: an older research, an archive, a research waiting for its agent. */
    caps?: ResearchCaps;
    /** `offLine` (with `offLine.branches` in `features`): work outside the directions by branches; absent: not said. */
    offLine?: LiveOffLine;
    /**
     * `suggest` (with `directions.suggest` in `features`, spec 183): the research's suggestions of new directions;
     * absent: not said (an archive, a research waiting for its agent, suggestions turned off, an older research).
     */
    suggest?: LiveSuggest;
    /** `books` (with `books` in `features`, spec 105): the books of the tasks; absent: not said (an archive, a research waiting for its agent, an older one). */
    books?: LiveBooks;
    /** `archives` (with `archives.app` in `features`, spec 206): the archives in short; absent: not said (an older research). */
    archives?: LiveArchives;
    /** `handover` (with `task.handover` in `features`, spec 201): tasks handed over and their results; absent: not said (an older research). */
    handover?: LiveHandover;
    /** `queueCounts` (with `queue.page` in `features`): the queue's counts for the filters; absent: not said. */
    queueCounts?: LiveQueueCounts;
    /** `review` (with `task.review` in `features`, spec 194 U4): tasks to look at again after a change of the tree; absent: not said. */
    review?: LiveReview;
    /** `health` (with `health` in `features`, spec 091): the tree check's print and its last report; absent: not said. */
    health?: HealthStatus;
    /** `runs` (with `run.lines` in `features`, spec 126 U10): the runs working now, at most 20; absent: not said. */
    runs?: LiveRunWire[];
    /** `runsEnded` (with `run.lines` in `features`): the runs ended in the last 10 minutes and why; absent: not said. */
    runsEnded?: LiveRunEnded[];
    /** `limits` (with `run.lines` in `features`): the most runs at once, how many run, the highest value taken; absent: not said. */
    limits?: LiveRunLimits;
    /** `agents` (with `run.agents` in `features`): the agents the research can start here; absent: not said. */
    agents?: LiveAgent[];
    /** The agent's name (`agent.name`, or a bare name); absent: none said (an archive has none). */
    agentName?: string;
    /** `browser` (with `browser.state` in `features`, not for an archive): the agent's browser and its archives; absent: not said. */
    browser?: BrowserInfo;
    /**
     * `live` (with `live.idle` in `features`, spec 064): how long the bridge stays on without work
     * (`idleMinutes`, 0 = until the computer shuts down or it is switched off) and the choices offered.
     */
    live?: LiveIdle;
}

/** `/status.features` (spec 064): `/status.live` and `POST /live {"idleMinutes"}`. */
export const LIVE_IDLE_FEATURE = 'live.idle';
/** `/status.features` (spec 064): `POST /live {"do": "stop"}` switches the bridge off as `strom live stop`. */
export const LIVE_STOP_FEATURE = 'live.stop';
/** `/status.features` (spec 064): the link `live?tree=…&do=start` starts the bridge quietly at its last address. */
export const LIVE_START_FEATURE = 'live.start';
/** The longest time without work the bridge takes (a week, in minutes). */
export const LIVE_IDLE_MAX = 10080;

/** `/status.live`: minutes without work before the bridge ends (0: never by itself) and the choices to offer. */
export interface LiveIdle {
    idleMinutes: number;
    idleChoices: number[];
}

/** The two choices of Settings when the research names none: until the computer shuts down, after 2 hours idle. */
export const LIVE_IDLE_DEFAULT_CHOICES: readonly number[] = [0, 120];

function liveMinutes(v: unknown): number | null {
    return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= LIVE_IDLE_MAX ? v : null;
}

/** `/status.live` checked: `idleMinutes` a whole number of minutes (0–10080), the choices likewise (at most 8, no repeats). */
export function sanitizeLiveIdle(value: unknown): LiveIdle | null {
    const r = asRecord(value);
    const idleMinutes = liveMinutes(r?.idleMinutes);
    if (!r || idleMinutes === null) return null;
    const said = Array.isArray(r.idleChoices) ? r.idleChoices.map(liveMinutes).filter((n): n is number => n !== null) : [];
    const idleChoices = [...new Set(said)].slice(0, 8);
    return { idleMinutes, idleChoices: idleChoices.length ? idleChoices : [...LIVE_IDLE_DEFAULT_CHOICES] };
}

/** `/status.features`: the bridge says the state of the agent's browser (`browser`, spec 048 §11). */
export const BROWSER_STATE_FEATURE = 'browser.state';
/** The agent's browser: the extension connected, missing, or an agent whose browser the research does not watch. */
export type BrowserState = 'ready' | 'no-extension' | 'agent-without-browser';
/** An archive the agent reaches only through the browser, and whether the research may download from it there. */
export interface BrowserArchive { host: string; title?: string; permitted: boolean }
/** `/status.browser`, checked: `url` only for `no-extension` (the extension's store page). */
export interface BrowserInfo {
    state: BrowserState;
    url?: string;
    archives: BrowserArchive[];
    /** The research says the step itself (`browser.fix`): without one nothing is advised. */
    fixKnown?: true;
    fix?: BrowserFix;
}
/** `/status.features`: the bridge says the one step after which the agent saves the waiting images itself (spec 156). */
export const BROWSER_FIX_FEATURE = 'browser.fix';
/** Install the extension, permit "through the browser", or Claude Code instead of an agent whose browser nobody watches. */
export type BrowserFixKind = 'install-extension' | 'permit' | 'other-agent';
/** `/status.browser.fix`, checked. */
export interface BrowserFix {
    kind: BrowserFixKind;
    /** `install-extension`: the extension's store page. */
    url?: string;
    /** `other-agent`: the agent chosen now (its name, else its id). */
    agent?: string;
    /** The archives whose images wait. */
    archives: { host: string; title?: string }[];
    images: number;
    tasks: number;
    /** What a hide gives back. */
    key: string;
    /** Its card was hidden by a person (the note at a task stays). */
    dismissed?: true;
}
/** Most archives of `browser.archives` kept. */
export const MAX_BROWSER_ARCHIVES = 20;

/** How often the research looks for history (`/status.experiments.historyPace`). */
export type HistoryPace = 'sometimes' | 'rare' | 'idle';

/** What a tree is to the app (`/status.tree.kind`). */
export type ResearchTreeKind = 'archive' | 'research';
/** The research's own state of a tree (`/status.tree.state`). */
export type ResearchTreeState = 'research' | 'waiting' | 'archive';

/** `/status.features`: the bridge says what the tree is (`tree.kind`). */
export const TREE_KIND_FEATURE = 'tree.kind';
/** `/status.features`: the bridge says the tree's state (`tree.state`: research / waiting / archive). */
export const TREE_STATE_FEATURE = 'tree.state';
/** `/status.features`: the bridge says where the tree was sealed and refuses writes to one sealed elsewhere (409 `seal.foreign`). */
export const SEAL_FOREIGN_FEATURE = 'seal.foreign';
/** `/status.features`: the bridge counts files not downloaded yet and refuses writes meanwhile (409 `tree.not-downloaded`). */
export const NOT_DOWNLOADED_FEATURE = 'tree.notDownloaded';
/** `/status.features`: the bridge refuses a write when its disk is full (507 `disk.full`). */
export const DISK_FULL_FEATURE = 'disk.full';
/** `/status.features`: `GET /history` gives the events of the time for the tree's places (spec 020). */
export const HISTORY_EVENTS_FEATURE = 'history.events';
/** `/status.features`: `POST /history/hide` hides an event for a place or a person (and shows it again). */
export const HISTORY_HIDE_FEATURE = 'history.hide';
/** `/status.features`: the status says the research's experiments for the tree (`experiments.history`). */
export const EXPERIMENTS_FEATURE = 'experiments';
/** `/status.features`: `POST /experiments {"history": false}` switches the search off for the tree. */
export const EXPERIMENTS_OFF_FEATURE = 'experiments.off';
/**
 * `/status.features`: the history of regions and of places are switched apart
 * (`experiments.regions` / `.places` in the status, `POST /experiments {"regions": false}`
 * / `{"places": false}`, the links `name=regions` / `name=placeHistory`).
 */
export const EXPERIMENTS_SPLIT_FEATURE = 'experiments.split';
/** `/status.features`: the `experiment` link switches an experiment on (or off) in the research's terminal. */
export const EXPERIMENTS_LINK_FEATURE = 'experiments.link';
/** `/status.features`: the status says how often the research looks for history (`experiments.historyPace`). */
export const EXPERIMENTS_PACE_FEATURE = 'experiments.pace';
/** `/status.features` (R1): `GET /history` carries `regions` and the places' regions, people and states. */
export const HISTORY_REGIONS_FEATURE = 'history.regions';
/** `/status.features`: `POST /history/first {region}` puts a region first. */
export const HISTORY_FIRST_FEATURE = 'history.first';
/** `/status.features` (R2): hide an event in the whole tree, or everything of a region. */
export const HISTORY_HIDE_ALL_FEATURE = 'history.hide.all';
/** `/status.features` (R3): `POST /history/skip` — do not search a region or a place for this tree. */
export const HISTORY_SKIP_FEATURE = 'history.skip';
/** `/status.features` (R4): `POST /history/delete` — delete an event (restorable, `deleted` in `GET /history`). */
export const HISTORY_DELETE_FEATURE = 'history.delete';
/** `/status.features` (R5): `POST /history/map` — a place's regions by hand. */
export const HISTORY_MAP_FEATURE = 'history.map';
/** `/status.features` (R6): a place's own history and surroundings (started by the research terminal's link). */
export const HISTORY_PLACE_FEATURE = 'history.place';
/** `/status.features` (R6, P4): the bridge starts a place's own history itself (no terminal). */
export const HISTORY_PLACE_DIRECT_FEATURE = 'history.place.direct';
/**
 * `/status.features` (spec 171 O5, K3.1): the tasks of history at their regions and places in `GET /history`
 * (`regions[id].tasks`, `places[key].tasks`, `dropped`, `trees`, `state.mappingTask`) and `queue[].history`.
 */
export const HISTORY_TASKS_FEATURE = 'history.tasks';
/** `/status.features` (spec 171 §4, only with an agent): `POST /history/plan` plans a region's or a place's search. */
export const HISTORY_PLAN_FEATURE = 'history.plan';
/** `/status.features` (spec 171 O4): a dropped task of history stays dropped (planned again only by a person, `dropped`). */
export const HISTORY_DROP_KEEP_FEATURE = 'history.drop.keep';
/** `/status.features` (spec 171 §2): `POST /history/delete` takes `events` (several), a whole `region` or `place`, and `all` restored. */
export const HISTORY_DELETE_BULK_FEATURE = 'history.delete.bulk';
/** `/status.features` (spec 171 §2): `POST /history/hide` takes `events` (several) in the tree or at one place. */
export const HISTORY_HIDE_BULK_FEATURE = 'history.hide.bulk';
/** spec 171 §5: how the research searches history — by itself, or only what a person planned. */
export type HistoryMode = 'auto' | 'planned';
/** `/status.features` (spec 171 §5): `experiments.historyMode` (`auto` / `planned`) and `POST /experiments {historyMode}`. */
export const EXPERIMENTS_HISTORY_MODE_FEATURE = 'experiments.historyMode';
/** `/status.features` (spec 171 §5): `POST /experiments {historyPlaces: true}` turns the places' history on by itself. */
export const EXPERIMENTS_HISTORY_PLACES_ON_FEATURE = 'experiments.historyPlaces.on';
/**
 * `/status.features` (spec 035): the kinds of events searched (`experiments.kinds`, `kindsOwn`, `kindsDefault`)
 * and `POST /history/kinds` (taking kinds away at once; adding them is the terminal's `history-kinds` link).
 */
export const HISTORY_KINDS_FEATURE = 'history.kinds';
/** `/status.features` (spec 035): `GET /history/align` (preview), `POST /history/align` (hide / show again) and its undo. */
export const HISTORY_ALIGN_FEATURE = 'history.align';
/** `/status.features` (R7): `/status.stories.history` and `POST /stories {history}`. */
export const STORIES_HISTORY_FEATURE = 'stories.history';
/**
 * `/status.features` (spec 106): census records as a source — `/status.census`, `POST /census {on}`, the task kind
 * `census` and `known=` of `GET /queue?kind=other`.
 */
export const CENSUS_FEATURE = 'census';

/**
 * `/status.features` of the house histories (spec 030): `house` the houses' reads and `/status.houses`,
 * `house.material` material and memories to a house (and `house` in `batch/<id>/done`), `house.confirm` a person's
 * word on a renumbering, a point or "not the same house", `house.import` taking over one's own research in the
 * research's terminal (a research with an agent, never an archive); part 2 (§4.5): `house.auto` the tree's setting
 * of house histories (`POST /houses {on}`, `/status.houses.auto`/`estimate`), `house.request` a house asked for
 * (`POST /houses/request`; a research with an agent). `house.request.direct` is never said: with the setting off a
 * request always goes through the research's terminal.
 */
export const HOUSE_FEATURES = ['house', 'house.material', 'house.confirm', 'house.import', 'house.auto', 'house.request',
    // spec 145: the agent's chat about a house (`do=chat`, only where the research has its agent); the look of houses
    // (`/status.houses.look`, `lookCheck`, the town's pictures and field names).
    'house.chat', 'house.look',
    // spec 145 T4: the house's story (`story` of `GET /houses/<ref>`, `POST /houses/story`, `story?house=A…`; only where
    // the research has its agent: never in an archive or the demo).
    'house.story',
    // spec 145 T9: `summary.located` (the research placed the house on the map) and `summary.look` (its look is known)
    // in each row of `GET /houses`; an older research sends neither (= not known, not "no").
    'house.located', 'house.lookKnown',
    // spec 145 T12: `story` and `look` ({status, task?}) in each row of `GET /houses`: the Houses window's tags.
    'house.storyState',
    // A17: `summary.lookImage` in each row of `GET /houses` (the house itself has a picture of its look its page shows).
    'house.lookImage',
    // spec 145 T14: `summary.picture` (the house's picture the research took over and keeps as its file) in each row of
    // `GET /houses` and in `GET /houses/<ref>`; taking over a picture known by its address (`POST /houses/picture`).
    'house.picture', 'house.takePicture',
    // spec 145 T15: looking up a house's portrait (`POST /houses/picture {find: true}`, one house or a town's), the kind
    // of a picture (`kind: map`, `private`), the research's setting of private pictures (`/status.houses.privatePictures`,
    // `POST /settings/pictures`), a person's task of a panorama snapshot (`POST /houses/manual`).
    'house.findPicture', 'house.pictureKind', 'settings.privatePictures', 'house.manualTask',
    // spec 145 T18: a town's houses at once, each with a preview first (`preview: true`: houses, skipped, sessions,
    // estimate): their location looked up (`POST /houses/locate`), their histories (`POST /houses/request {houses,
    // top?}`), their stories (`POST /houses/story {houses}`).
    'house.locate', 'house.requestMany', 'house.storyMany',
    // spec 145 T31 §3: one house asked for on top of the queue or in its order (`top` of `POST /houses/request`), with
    // its town added as a place (`town: "add"`), the row's `summary.locate = "notFound"` (+ `locateTask`,
    // `locateSteps`) with a person's task in Awaiting action, and the queued row's place in the queue (`queuePos`).
    'house.request.top', 'house.request.town', 'house.locate.notFound', 'house.queuePos',
    // spec 145 T35: what a house's research went through in time (`window` of `GET /houses/<ref>`) and one more holder
    // further either way (`POST /houses/extend`, one house or many; a research with an agent).
    'house.window', 'house.extend',
    // spec 145 T34: the family of those off the tree (`family` of a holder or a resident, `summary.family`), its check
    // (`POST /houses/family {check: true}`) and its search (`{find: true}`; both a research with an agent), a row linked
    // to a person of the tree (`POST /houses/resident`).
    'house.family', 'house.familyCheck', 'house.familyFind', 'house.residentLink',
    // spec 145 T36: a row that is a person of the tree (`{person, same: true}`), its link undone (`{unlink: true}`) and
    // the research's candidates of a row off the tree (`candidates`, `link` of a holder or a resident).
    'house.residentSame',
    // 1224: `summary.locationOk` in each row of `GET /houses` and in `GET /houses/<ref>`: the house's own point is
    // exact enough (`houseLocationOk`'s rule); false with `located` = only the municipality's point or a guess.
    'house.locationOk',
    // spec 208: a row's last task is only its look or location (`lookTask`), its history was researched (`researched`),
    // a contradiction with "nothing found" read again on the person's word or settled by them (`unknown[].reread`,
    // `POST /houses/reread`; a research with an agent).
    'house.lookTask', 'house.researched', 'house.reread',
    // spec 209: the regions of the tree's houses and their sources (`/status.houses.regions`, `POST /houses/regions`;
    // a research with an agent, never on a device).
    'house.regions',
    // spec 210: the sources of a region, read and changed by a person (`GET`/`POST /houses/sources`, `sources` of each
    // region in `/status`), and how much of them a house's research goes through (`scope` of `GET /houses/<ref>` and of
    // `POST /houses/request`; `…link`: its terminal's link carries it too). A research with an agent, never on a device.
    'house.sources', 'house.request.scope', 'house.request.scope.link',
    // spec 145 T38: the pictures of houses chosen by hand, the same on the person's devices (`POST /houses/portrait`,
    // `GET /houses/portraits`, `portraits` of `/status.houses`); nothing of the research's data, its head as it was.
    'house.portrait'] as const;
export type HouseFeature = typeof HOUSE_FEATURES[number];

/**
 * Whether a part of the houses is drawn here besides the research saying it can (spec 157 K1.1–K1.3, K2.2):
 * always outside the device mode; on a device what the gateway carries (`device.houses`): the reads, a house
 * asked for, confirmed, given a memory or files, its story, its picture taken over; searching and talking a house over the agent's
 * (K3.15); the history by itself (a setting) and a research of one's own taken over from files never.
 */
export function houseDeviceAllows(name: HouseFeature): boolean {
    if (!deviceState) return true;
    switch (name) {
        case 'house.request': case 'house.request.top': case 'house.request.town': return researchDeviceAllows('house-request');
        case 'house.confirm': return researchDeviceAllows('house-confirm');
        case 'house.material': return researchDeviceAllows('house-material');
        case 'house.story': return researchDeviceAllows('house-story');
        case 'house.takePicture': case 'house.findPicture': return researchDeviceAllows('house-picture');
        case 'house.manualTask': return researchDeviceAllows('house-manual');
        case 'house.locate': return researchDeviceAllows('house-locate');
        case 'house.requestMany': return researchDeviceAllows('house-request-many');
        case 'house.storyMany': return researchDeviceAllows('house-story');
        case 'house.extend': return researchDeviceAllows('house-extend');
        case 'house.reread': return researchDeviceAllows('house-reread-settle');
        case 'house.regions': return researchDeviceAllows('house-regions');
        case 'house.sources': case 'house.request.scope': case 'house.request.scope.link': return researchDeviceAllows('house-sources');
        case 'house.familyCheck': return researchDeviceAllows('house-family-check');
        case 'house.familyFind': return researchDeviceAllows('house-family-find');
        case 'house.residentLink': case 'house.residentSame': return researchDeviceAllows('house-resident-link');
        case 'house.portrait': return researchDeviceAllows('house-portrait');
        case 'settings.privatePictures': return researchDeviceAllows('settings-pictures');
        case 'house.auto': return researchDeviceAllows('houses-auto');
        case 'house.import': return researchDeviceLinkAllows('house', { houseDo: 'import' });
        case 'house.chat': return researchDeviceLinkAllows('house', { houseDo: 'chat' });
        default: return researchDeviceAllows('houses-read');
    }
}
/** `/status.features`: the houses' reads, `/status.houses` and the task kind `house` (`kind=house`, `known=house`). */
export const HOUSE_FEATURE: HouseFeature = 'house';

/**
 * `/status.features` (spec 165 §7): `GET /find` (the research's records searched as `strom find --json`) and the
 * links `open&show=<ID>` / `open&grep=<query>`.
 */
export const FIND_FEATURE = 'find';

/**
 * Whether the search of the tree asks the research too (spec 165 §7): the research says `find` and this is not a
 * device of the home network (the gateway answers 403 `device.computer-only`: the results carry the full names and
 * texts of the research, the device's tree protects the living).
 */
export function findFeature(features: readonly string[] | null | undefined): boolean {
    return !!features?.includes(FIND_FEATURE) && !deviceState;
}

/** The house tasks by their state (`/status.houses.counts`). */
export interface LiveHouseCounts {
    done: number;
    running: number;
    queued: number;
    waiting: number;
    held: number;
}

/** Minutes and, once measured, the price in USD of one unit of house work. */
export interface LiveHouseCost {
    minutes: number;
    usd?: number;
}

/**
 * What the agent's work on houses takes (`/status.houses.estimate`, or the `estimate` of a 403 `house.link`):
 * `usd` only when the price is measured (`measured`, at least three house tasks), else the time alone.
 */
export interface LiveHouseEstimate {
    /** The houses and towns counted (the setting's estimate; absent in a request's estimate). */
    houses?: number;
    towns?: number;
    minutes: number;
    usd?: number;
    measured: boolean;
    perHouse: LiveHouseCost;
    perTown: LiveHouseCost;
    /** spec 145 T15 (V3): one house's portrait looked up; absent from an older research. */
    perPicture?: LiveHouseCost;
    /**
     * spec 145 T34 (V7): one check of a house's family, measured on its own (`measured`: its price kept only then);
     * absent from an older research.
     */
    perFamilyCheck?: LiveHouseCost & { measured: boolean };
}

/**
 * A map layer of the houses (`/status.houses.layers`, §4.5): a WMS service; `crs` only for a service that draws in
 * one system alone (`EPSG:5514`: S-JTSK), absent = it draws in Web Mercator and WGS 84. `label` is in the research's
 * language; the attribution and the license are always shown whole.
 */
export interface LiveHouseLayer {
    id: string;
    kind?: string;
    label: string;
    type: 'wms';
    url: string;
    layers: string;
    format?: string;
    crs?: string;
    attribution: string;
    license: string;
    minZoom?: number;
    /** [west, south, east, north] in degrees. */
    bbox: [number, number, number, number];
}

/** `/status.houses`: house histories on for the tree, the revision of every house and its task, the counts. */
export interface LiveHouses {
    on: boolean;
    /** Changes with any house or its task: the list (`GET /houses`) is read again only on a new one. */
    rev: string;
    /** Task counts; `held` = house tasks set aside by switching the setting off (not houses). */
    counts: LiveHouseCounts;
    /** The houses and towns the setting gives to the agent (part 2); absent when the tree's data give no house. */
    auto?: { houses: number; towns: number };
    estimate?: LiveHouseEstimate;
    /** Map layers whose bbox holds a town of the tree's houses (part 2). */
    layers?: LiveHouseLayer[];
    /**
     * spec 145 T1: the research's setting "Also the look of the houses" (switched only in the research's menu);
     * absent: not said (an archive, an older research).
     */
    look?: boolean;
    /**
     * spec 145 T15 §3 (`settings.privatePictures`): the research's setting "for private use: also pictures without a
     * free licence"; absent: not said.
     */
    privatePictures?: boolean;
    /** spec 209 (`house.regions`): the regions the tree's houses lie in; absent: not said (an archive, an older research). */
    regions?: LiveHouseRegions;
    /** spec 145 T38 (`house.portrait`): the houses' pictures chosen by hand; absent: none was given to the research yet. */
    portraits?: { rev: string; count: number };
}

/** One region with common sources (Bohemia, Saxony…) and what the research knows of its sources (spec 209 K5.1). */
export interface LiveHouseRegion {
    key: string;
    /** In the research's language, shown as it is. */
    name: string;
    houses: number;
    towns: number;
    state: 'found' | 'none' | 'queued' | 'running';
    /** What applies until the sources are found: the list the research comes with, or its general guide. */
    base: 'list' | 'guide';
    /** The day they were last found (YYYY-MM-DD). */
    at?: string;
    /** The agent keeps a part of the list up: a live task, so no other one can be asked for. */
    refreshing?: true;
    /** The last attempt did not finish; what applied applies on. */
    failed?: true;
    /** spec 210 (`house.sources`): how many sources apply in the region; absent: not said (an older research). */
    sources?: number;
}

/** `/status.houses.regions`: a house near a border may count in two regions, so the sum can exceed the houses. */
export interface LiveHouseRegions {
    rev: string;
    items: LiveHouseRegion[];
    /** Houses in towns with neither a location nor a district. */
    unknown: { houses: number; towns: number };
    /** Of one region; `usd` only when measured. */
    estimate: { minutes: number; usd?: number; measured: boolean };
}

/** The most regions kept (and asked for at once). */
export const HOUSE_REGIONS_MAX = 200;
/** The time of one region until the research measures its own. */
const HOUSE_REGION_MINUTES = 20;

const houseCount = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10_000_000 ? v : 0);
const houseNumberOrUndef = (v: unknown, max: number): number | undefined =>
    (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : undefined);

function houseCost(v: unknown, measured: boolean): LiveHouseCost | null {
    const r = asRecord(v);
    const minutes = houseNumberOrUndef(r?.minutes, 100_000);
    if (minutes === undefined) return null;
    const usd = measured ? houseNumberOrUndef(r?.usd, 1_000_000) : undefined;
    return { minutes, ...(usd !== undefined ? { usd } : {}) };
}

/** An estimate of house work, checked: minutes and both units, else null; `usd` kept only when measured. */
export function sanitizeHouseEstimate(value: unknown): LiveHouseEstimate | null {
    const r = asRecord(value);
    if (!r) return null;
    const measured = r.measured === true;
    const minutes = houseNumberOrUndef(r.minutes, 10_000_000);
    const perHouse = houseCost(r.perHouse, measured);
    const perTown = houseCost(r.perTown, measured);
    if (minutes === undefined || !perHouse || !perTown) return null;
    const usd = measured ? houseNumberOrUndef(r.usd, 100_000_000) : undefined;
    const perPicture = houseCost(r.perPicture, measured);
    const familyMeasured = asRecord(r.perFamilyCheck)?.measured === true;
    const perFamily = houseCost(r.perFamilyCheck, familyMeasured);
    return {
        ...(r.houses !== undefined ? { houses: houseCount(r.houses) } : {}),
        ...(r.towns !== undefined ? { towns: houseCount(r.towns) } : {}),
        minutes, ...(usd !== undefined ? { usd } : {}), measured, perHouse, perTown, ...(perPicture ? { perPicture } : {}),
        ...(perFamily ? { perFamilyCheck: { ...perFamily, measured: familyMeasured } } : {}),
    };
}

const LAYER_TEXT = (v: unknown, max: number): string | undefined => {
    const t = cleanText(v, max);
    return t ? t : undefined;
};

/** A map layer, checked: a WMS service on https with its attribution and license and a valid bbox, else null. */
export function sanitizeHouseLayer(value: unknown): LiveHouseLayer | null {
    const r = asRecord(value);
    if (!r || r.type !== 'wms') return null;
    const id = typeof r.id === 'string' && /^[a-z0-9][a-z0-9._-]{0,39}$/.test(r.id) ? r.id : undefined;
    let url: string | undefined;
    try {
        const u = typeof r.url === 'string' && r.url.length <= 2000 ? new URL(r.url) : null;
        url = u && u.protocol === 'https:' && !u.username && !u.password ? u.href : undefined;
    } catch { url = undefined; }
    const label = LAYER_TEXT(r.label, 200);
    const layers = typeof r.layers === 'string' && /^[A-Za-z0-9_.:,-]{1,200}$/.test(r.layers) ? r.layers : undefined;
    const attribution = LAYER_TEXT(r.attribution, 400);
    const license = LAYER_TEXT(r.license, 200);
    const b = Array.isArray(r.bbox) && r.bbox.length === 4 && r.bbox.every(x => typeof x === 'number' && Number.isFinite(x))
        ? r.bbox as number[] : null;
    const bboxOk = b && Math.abs(b[0]) <= 180 && Math.abs(b[2]) <= 180 && Math.abs(b[1]) <= 90 && Math.abs(b[3]) <= 90 && b[0] < b[2] && b[1] < b[3];
    if (!id || !url || !label || !layers || !attribution || !license || !b || !bboxOk) return null;
    const format = typeof r.format === 'string' && /^image\/[a-z0-9.+-]{1,40}$/.test(r.format) ? r.format : undefined;
    const crs = typeof r.crs === 'string' && /^EPSG:\d{3,6}$/.test(r.crs) ? r.crs : undefined;
    const kind = typeof r.kind === 'string' && /^[a-z0-9][a-z0-9._-]{0,39}$/.test(r.kind) ? r.kind : undefined;
    const minZoom = typeof r.minZoom === 'number' && Number.isInteger(r.minZoom) && r.minZoom >= 0 && r.minZoom <= 22 ? r.minZoom : undefined;
    return {
        id, ...(kind ? { kind } : {}), label, type: 'wms', url, layers, ...(format ? { format } : {}), ...(crs ? { crs } : {}),
        attribution, license, ...(minZoom !== undefined ? { minZoom } : {}), bbox: [b[0], b[1], b[2], b[3]],
    };
}

/** A region's key as the research gives it, or null. */
export function houseRegionKey(value: unknown): string | null {
    return typeof value === 'string' && /^[^\s\u0000-\u001f]{1,200}$/u.test(value) ? value : null;
}

function sanitizeHouseRegion(value: unknown): LiveHouseRegion | null {
    const r = asRecord(value);
    const key = houseRegionKey(r?.key);
    const name = typeof r?.name === 'string' ? Array.from(r.name.replace(/\s+/gu, ' ').trim()).slice(0, 80).join('') : '';
    if (!r || !key || !name) return null;
    if (r.state !== 'found' && r.state !== 'none' && r.state !== 'queued' && r.state !== 'running') return null;
    return {
        key, name, houses: houseCount(r.houses), towns: houseCount(r.towns), state: r.state, base: r.base === 'list' ? 'list' : 'guide',
        ...(typeof r.at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.at) ? { at: r.at } : {}),
        ...(r.refreshing === true ? { refreshing: true as const } : {}), ...(r.failed === true ? { failed: true as const } : {}),
        ...(typeof r.sources === 'number' && Number.isInteger(r.sources) && r.sources >= 0 && r.sources <= 1000 ? { sources: r.sources } : {}),
    };
}

/** `/status.houses.regions` (and `regions` of a `POST /houses/regions` reply), checked: a bad item is dropped, not the block. */
export function sanitizeHouseRegions(value: unknown): LiveHouseRegions | null {
    const r = asRecord(value);
    if (!r || typeof r.rev !== 'string' || !/^[A-Za-z0-9._-]{1,80}$/.test(r.rev) || !Array.isArray(r.items)) return null;
    const seen = new Set<string>();
    const items = r.items.slice(0, HOUSE_REGIONS_MAX).map(sanitizeHouseRegion)
        .filter((x): x is LiveHouseRegion => !!x && !seen.has(x.key) && !!seen.add(x.key));
    const unknown = asRecord(r.unknown);
    const e = asRecord(r.estimate);
    const measured = e?.measured === true;
    const usd = measured ? houseNumberOrUndef(e?.usd, 1_000_000) : undefined;
    return {
        rev: r.rev, items, unknown: { houses: houseCount(unknown?.houses), towns: houseCount(unknown?.towns) },
        estimate: { minutes: houseNumberOrUndef(e?.minutes, 100_000) || HOUSE_REGION_MINUTES, ...(usd !== undefined ? { usd } : {}), measured },
    };
}

/** `/status.houses`, checked: `on` a boolean and a revision, else null (not known); counts not said are 0. */
export function sanitizeLiveHouses(value: unknown): LiveHouses | null {
    const r = asRecord(value);
    if (!r || typeof r.on !== 'boolean' || typeof r.rev !== 'string' || !/^[A-Za-z0-9._-]{1,80}$/.test(r.rev)) return null;
    const c = asRecord(r.counts) ?? {};
    const n = houseCount;
    const autoRec = asRecord(r.auto);
    const auto = autoRec ? { houses: n(autoRec.houses), towns: n(autoRec.towns) } : undefined;
    const estimate = r.estimate !== undefined ? sanitizeHouseEstimate(r.estimate) : null;
    const layers = Array.isArray(r.layers)
        ? r.layers.slice(0, 50).map(sanitizeHouseLayer).filter((l): l is LiveHouseLayer => !!l) : undefined;
    const regions = r.regions !== undefined ? sanitizeHouseRegions(r.regions) : null;
    const p = asRecord(r.portraits);
    return {
        on: r.on, rev: r.rev, counts: { done: n(c.done), running: n(c.running), queued: n(c.queued), waiting: n(c.waiting), held: n(c.held) },
        ...(auto ? { auto } : {}), ...(estimate ? { estimate } : {}), ...(layers?.length ? { layers } : {}),
        ...(typeof r.look === 'boolean' ? { look: r.look } : {}),
        ...(typeof r.privatePictures === 'boolean' ? { privatePictures: r.privatePictures } : {}),
        ...(regions ? { regions } : {}),
        ...(typeof p?.rev === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(p.rev) ? { portraits: { rev: p.rev, count: n(p.count) } } : {}),
    };
}

/** `/status.census`: census records on for this research, and the census tasks set aside (null: not known). */
export interface LiveCensus {
    on: boolean;
    /** Open and waiting census tasks set aside while census is off (0 when on); null: not said validly. */
    held: number | null;
}

/** `/status.census` (or the `census` of a `POST /census` reply), checked: `on` a boolean, else null (not known). */
export function sanitizeCensus(value: unknown): LiveCensus | null {
    const r = asRecord(value);
    if (!r || typeof r.on !== 'boolean') return null;
    const held = typeof r.held === 'number' && Number.isInteger(r.held) && r.held >= 0 && r.held <= 10_000_000 ? r.held : null;
    return { on: r.on, held };
}
/**
 * `/status.features` (spec 130, Strom Research 1.36): a closed batch is sorted by the agent only when the research's
 * setting says so — `/status.intake {auto}`, `POST /intake {auto}`, and `auto` / `sort` / `tasks` in `batch/<id>/done`.
 */
export const INTAKE_AUTO_FEATURE = 'intake.auto';

/** `/status.intake`: the research sorts a closed batch by itself (`auto`). */
export interface LiveIntakeSetting {
    auto: boolean;
}

/** `/status.intake` (or the `intake` of a `POST /intake` reply), checked: `auto` a boolean, else null (not said). */
export function sanitizeIntakeSetting(value: unknown): LiveIntakeSetting | null {
    const r = asRecord(value);
    return r && typeof r.auto === 'boolean' ? { auto: r.auto } : null;
}
/**
 * `/status.features` (spec 188 §9): the research proposes frames on photos when it sorts them if its setting says
 * so — `/status.regions {auto}` and `POST /settings/regions {auto}` (off by default; a person's, never the agent's).
 */
export const REGIONS_AUTO_FEATURE = 'regions.auto';

/** `/status.regions`: the research proposes frames when it sorts photos (`auto`). */
export interface LiveRegionsSetting {
    auto: boolean;
}

/** `/status.regions` (or the `regions` of a `POST /settings/regions` reply), checked: `auto` a boolean, else null (not said). */
export function sanitizeRegionsSetting(value: unknown): LiveRegionsSetting | null {
    const r = asRecord(value);
    return r && typeof r.auto === 'boolean' ? { auto: r.auto } : null;
}
/**
 * `/status.features` (spec 212 K2.4): the agent reading a book asks the reader the questions of other waiting tasks
 * about it too, if the setting says so — `/status.readTogether` and `POST /settings/read-together {on}` (off by
 * default; only a person turns it on, on the computer; a paired phone only off).
 */
export const READ_TOGETHER_FEATURE = 'settings.readTogether';

/** `/status.readTogether`: more questions in one reading (`on`); `tried` false: not tried with the reader the research uses now. */
export interface LiveReadTogether {
    on: boolean;
    tried: boolean;
}

/** `/status.readTogether` (or the `readTogether` of its write's reply), checked: `on` a boolean, else null (not said). */
export function sanitizeReadTogether(value: unknown): LiveReadTogether | null {
    const r = asRecord(value);
    return r && typeof r.on === 'boolean' ? { on: r.on, tried: r.tried !== false } : null;
}
/**
 * `/status.features` (spec 102 U8, Strom Research 1.37): `/status.sort.confirm` and `POST /settings/sort {confirm}`.
 * Only `ask` may be written from the app; `no` is the person's in the research's terminal (403 `sort.raise`).
 */
export const SORT_CONFIRM_FEATURE = 'sort.confirm';

/** Whether Sort with the agent asks for the cost each time (`ask`, the default) or not (`no`). */
export type SortConfirm = 'ask' | 'no';

/** `/status.sort`: the research's setting of sorting with the agent. */
export interface LiveSortSetting {
    confirm: SortConfirm;
}

/** `/status.sort` (or the `sort` of a `POST /settings/sort` reply), checked: `confirm` `ask` or `no`, else null (not said). */
export function sanitizeSortSetting(value: unknown): LiveSortSetting | null {
    const r = asRecord(value);
    return r && (r.confirm === 'ask' || r.confirm === 'no') ? { confirm: r.confirm } : null;
}

/**
 * Sort with the agent says its cost before the click (spec 102 U8): always, unless the research says `no`
 * (read only with `sort.confirm`). The click itself stays the person's either way.
 */
export function sortAsksCost(status: Pick<LiveStatus, 'sort'> | null | undefined): boolean {
    return status?.sort?.confirm !== 'no';
}
/**
 * `/status.features` (spec 123 P2, Strom Research 1.37): `POST /settings/sort {"confirm": "no"}` goes from the app's
 * page on the research's computer too (without it `no` is refused 403 `sort.raise`: only the research's terminal).
 */
export const SORT_CONFIRM_APP_FEATURE = 'sort.confirm.app';
/**
 * `/status.features` (spec 123 P2, Strom Research 1.37): `POST /settings/run {"confirm": …}` — whether the app's
 * actions that start the agent ask in the research's terminal first (`ask`) or start at once (`no`), a setting of
 * the computer for all its researches; its value is `/status.work.confirm`.
 */
export const RUN_CONFIRM_FEATURE = 'run.confirm';

/** `/status.work.confirm` of a research with `run.confirm` (null: the switch is not offered). */
export function runConfirmOf(status: Pick<LiveStatus, 'work' | 'features'> | null | undefined): SortConfirm | null {
    return status?.features?.includes(RUN_CONFIRM_FEATURE) ? status.work?.confirm ?? null : null;
}

/**
 * Whether a "without asking" switch (`sort.confirm`, `run.confirm`; spec 123 K2.4) is inactive: on a device of the
 * research's gateway (spec 094) switching on is never offered (the gateway refuses it); switching off goes anywhere.
 */
export function confirmSwitchLocked(on: boolean, device: boolean): boolean {
    return device && !on;
}
/**
 * `/status.features` (spec 060): `/status.hypotheses.decide`, `POST /hypotheses {decide}` and who decided a
 * hypothesis in the research's file (`_BY`, `DECI`, `_AT`).
 */
export const HYPOTHESES_DECIDE_FEATURE = 'hypotheses.decide';
/**
 * `/status.features` (spec 201 K3.12): "The AI decides" (hypotheses, results of handed-over tasks) is taken with
 * `confirmed: true` from the app's page on the research's computer, once the app said what it means and a person
 * agreed. Without it (or refused all the same, 403 with the link) only the research's terminal confirms it.
 */
export const DECIDE_APP_FEATURE = 'decide.app';
/**
 * spec 074 (P1): the research takes a hypothesis decided by a version from the app
 * (`hypothesis?do=decide&variant=`, `abandon`, `keep-open`, `reopen`), confirmed in its terminal.
 */
export const HYPOTHESIS_DECIDE_LINK_FEATURE = 'hypothesis.decide.link';
/** spec 074 (P2): the research takes the agent's proposals accepted together (`hypotheses?do=accept&ids=`). */
export const HYPOTHESES_ACCEPT_LINK_FEATURE = 'hypotheses.accept.link';

/** The tree's kind as the status said it, or null (an older research). */
export function sanitizeTreeKind(value: unknown): ResearchTreeKind | null {
    return value === 'archive' || value === 'research' ? value : null;
}

/** The tree's state as the status said it, or null (an older research, or a value the app does not know). */
export function sanitizeTreeState(value: unknown): ResearchTreeState | null {
    return value === 'research' || value === 'waiting' || value === 'archive' ? value : null;
}

/**
 * Whether the tree works without an agent (an archive, or a research waiting
 * for one): `tree.kind` when the bridge says it, else what `accepts` says.
 */
export function statusAgentless(status: Pick<LiveStatus, 'accepts' | 'treeKind'>): boolean {
    if (status.treeKind) return status.treeKind === 'archive';
    return status.accepts?.mode === 'archive' || status.accepts?.agentHere === false;
}

/** `/status.features`: the research can connect a phone on the home network (spec 012). */
export const PHONE_FEATURE = 'phone';

/** `/status.features`: the bridge marks a batch nobody sorts (`kept: true`, an archive or a research waiting for its agent). */
export const BATCH_KEPT_FEATURE = 'batch.kept';

/** One batch as the research keeps it (`/status.batches`). */
export interface LiveBatch {
    id: string;
    name: string;
    /** An unknown state reads as closed. */
    state: 'open' | 'closed';
    /** Stored as it is, nobody sorts it (an archive, a research waiting for its agent); `sorted` then means nothing. */
    kept?: true;
    at: string;
    files: number;
    known: number;
    refused: number;
    sorted: number;
}

/** `/status.batches`. Untrusted. */
export function sanitizeBatches(value: unknown): LiveBatch[] | null {
    if (!Array.isArray(value)) return null;
    const out: LiveBatch[] = [];
    for (const item of value.slice(0, MAX_ITEMS)) {
        const b = asRecord(item);
        const id = typeof b?.id === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(b.id) ? b.id : '';
        if (!b || !id) continue;
        const at = cleanText(b.at, 40);
        out.push({
            id, name: cleanText(b.name, MAX_NAME), state: b.state === 'open' ? 'open' : 'closed',
            at: Number.isFinite(Date.parse(at)) ? at : '',
            files: asCount(b.files) ?? 0, known: asCount(b.known) ?? 0, refused: asCount(b.refused) ?? 0, sorted: asCount(b.sorted) ?? 0,
            ...(b.kept === true ? { kept: true as const } : {}),
        });
    }
    return out;
}

/** One send of the app as the research keeps it (`/status.sends`). */
export interface ResearchSendRecord extends SyncDeletedSaid {
    /** The mark the `/sync` reply gave it. */
    intake: string;
    /** The research's input written from it (`I0412`, what `strom sync undo` takes); absent = not said. */
    input?: string;
    at: string;
    state: 'pending' | 'written' | 'discarded' | 'replaced' | 'nothing' | 'undone' | 'failed';
    changes: number | null;
    /** A pending send the research is trying again (it was busy): how many tries so far; null: none said. */
    tries: number | null;
    /** The app tree (`_STROM_APP_TREE`), or the research id. */
    tree: string;
    /** `_STROM_SENT` of that send. */
    sent: string;
    /** When the user decided in the research (ISO, '' = not yet). */
    decidedAt: string;
    /** The user's words when discarding ('' = none). */
    reason: string;
    /**
     * Why the research could not write a send it had taken (`failed`, as `tree.no-ids`): its stable code, said in the
     * app's words (strings.sync.refusedCodes); absent = not said.
     */
    reasonCode?: string;
    /** Conflicts it left to decide and still open (null: not said). */
    conflicts: number | null;
    /** The persons those conflicts are about (research refs). */
    conflictPersons: string[];
    /** The conflicts themselves (research ids "X0002", at most 20), when it names them. */
    conflictIds?: string[];
    /** Taken back and written again since (`resent: true`, or `again`: the mark of that send); absent = not. */
    again?: string;
    /**
     * What a written send (or one that took nothing) did not write, as its answer said it (at most 50), and how
     * many there were in all (`notWrittenCount`); its skipped changes beside them. Read only from a research
     * with `sync.notWritten.codes` (V5); absent = not said.
     */
    notWritten?: SyncNotWritten[];
    notWrittenCount?: number;
    skipped?: SyncReply['skipped'];
    /**
     * What a written send wrote of the tree's own files (`media`, at most 50; spec 108, a research with
     * `media.app`), and how many it wrote in all (`mediaCount`, never fewer than listed); absent = none said.
     */
    media?: SyncMediaWritten[];
    mediaCount?: number;
    /** The sources deleted in the app a written send retracted (`retracted`, spec 117 §4); absent = none said. */
    retracted?: string[];
    /** The browser that sent it (`client`, spec 094 K2.4); absent = the send carried none (an older app or research). */
    client?: DeviceClient;
    /** The one question about the people the file did not have (`missing`, `waiting.missing`); absent: none asked. */
    missing?: SyncMissingSaid;
}

const SEND_STATES = new Set(['pending', 'written', 'discarded', 'replaced', 'nothing', 'undone', 'failed']);

/**
 * `/status.sends`, or null when the research does not say. Untrusted. `codes`: a research with
 * `sync.notWritten.codes` — a written send's `notWritten` / `notWrittenCount` / `skipped` are read too.
 * `deleted`: one with `sync.deleted` — what it took away and what it asks.
 * `missing`: one with `waiting.missing` — its one question about the people the file did not have.
 */
export function sanitizeSends(value: unknown, codes = false, deleted = false, missing = false): ResearchSendRecord[] | null {
    if (!Array.isArray(value)) return null;
    const out: ResearchSendRecord[] = [];
    for (const item of value.slice(0, MAX_ITEMS)) {
        const r = asRecord(item);
        const intake = r ? headerToken(r.intake) : null;
        if (!r || !intake || typeof r.state !== 'string' || !SEND_STATES.has(r.state)) continue;
        const iso = (v: unknown): string => {
            const t = cleanText(v, 40);
            return Number.isFinite(Date.parse(t)) ? t : '';
        };
        const client = sanitizeResearchClient(r.client);
        out.push({
            intake,
            at: iso(r.at),
            state: r.state as ResearchSendRecord['state'],
            changes: asCount(r.changes),
            tries: asCount(r.tries),
            tree: headerToken(r.tree) ?? normalizeResearchId(r.tree) ?? '',
            sent: headerToken(r.sent) ?? '',
            decidedAt: iso(r.decidedAt),
            reason: cleanText(r.reason, 200),
            ...(r.state === 'failed' && typeof r.reasonCode === 'string' && /^[a-z0-9.-]{1,40}$/.test(r.reasonCode) ? { reasonCode: r.reasonCode } : {}),
            conflicts: conflictCount(r.conflicts),
            conflictPersons: conflictPersons(r.conflicts),
            ...(conflictIds(r.conflicts).length ? { conflictIds: conflictIds(r.conflicts) } : {}),
            // Written again since: `resent: true` (1.12.0-rc.21), or `again` (the mark of that send).
            ...(typeof r.input === 'string' && /^I\d+$/.test(r.input) ? { input: r.input } : {}),
            ...(r.resent === true || r.again === true ? { again: 'yes' } : headerToken(r.again) ? { again: headerToken(r.again)! } : {}),
            ...(codes && (r.state === 'written' || r.state === 'nothing') ? sendNotWritten(r) : {}),
            ...(deleted && (r.state === 'written' || r.state === 'nothing') ? sanitizeDeletedSaid(r) : {}),
            ...(missing && (r.state === 'written' || r.state === 'nothing') ? missingSaid(r) : {}),
            ...(r.state === 'written' ? sendMedia(r) : {}),
            ...(r.state === 'written' && retractedSources(r.retracted).length ? { retracted: retractedSources(r.retracted) } : {}),
            ...(client ? { client } : {}),
        });
    }
    return out;
}

/** A send record's `notWritten` (at most 50), `notWrittenCount` (never fewer than listed) and `skipped`, when it says them. */
function sendNotWritten(r: Record<string, unknown>): Pick<ResearchSendRecord, 'notWritten' | 'notWrittenCount' | 'skipped'> {
    const items = sanitizeNotWritten(r.notWritten, true, 50);
    const skipped = sanitizeSkipped(r.skipped, true);
    const count = asCount(r.notWrittenCount);
    return {
        ...(items.length ? { notWritten: items } : {}),
        ...(items.length || count ? { notWrittenCount: Math.max(items.length, count ?? 0) } : {}),
        ...(skipped.length ? { skipped } : {}),
    };
}

/** A written send record's `media` (at most 50) and `mediaCount` (never fewer than listed), when it says them. */
function sendMedia(r: Record<string, unknown>): Pick<ResearchSendRecord, 'media' | 'mediaCount'> {
    const items = sanitizeMediaWritten(r.media, 50);
    const count = Math.max(items.length, asCount(r.mediaCount) ?? 0);
    return { ...(items.length ? { media: items } : {}), ...(count ? { mediaCount: count } : {}) };
}

/** Conflicts as a count, or a list of them (`[{ person: "P12" }, …]`); null when not said. */
function conflictCount(value: unknown): number | null {
    if (Array.isArray(value)) return Math.min(value.length, 9999);
    return asCount(value);
}

/** The persons a list of conflicts names (research refs "P12"), at most 20. */
function conflictPersons(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const item of value.slice(0, MAX_ITEMS)) {
        const ref = researchPersonRef(typeof item === 'string' ? item : asRecord(item)?.person);
        if (ref && !out.includes(ref)) out.push(ref);
    }
    return out.slice(0, 20);
}

/** The conflicts a list names (research ids "X0002", bare or as `id` / `conflict`), at most 20. */
function conflictIds(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const item of value.slice(0, MAX_ITEMS)) {
        const r = asRecord(item);
        const id = researchConflictRef(typeof item === 'string' ? item : r?.id ?? r?.conflict);
        if (id && !out.includes(id)) out.push(id);
    }
    return out.slice(0, 20);
}

/** The conflicts of a list decidable from the app by a side (`take: true`, research ids), at most 20. */
function conflictTakeIds(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const item of value.slice(0, MAX_ITEMS)) {
        const r = asRecord(item);
        const id = r?.take === true ? researchConflictRef(r.id ?? r.conflict) : null;
        if (id && !out.includes(id)) out.push(id);
    }
    return out.slice(0, 20);
}

/** What the research takes from the app (`/status.accepts`): the gate the other way round. */
export interface ResearchAccepts {
    /**
     * How a send is written: 'off' — it waits in the inbox for the user
     * (`sync.review on`, and every research before the immediate write);
     * 'write' — at once, an edit of a documented fact becomes a conflict;
     * 'mirror' — at once, the user's word wins (an archive).
     */
    syncAuto: 'off' | 'write' | 'mirror' | 'additions';
    /** It reads sources and citations from a send. */
    sources: boolean;
    /** It knows how much a transcript weighs (`_STROM_TRANSCRIPTS`, `_STROM_VERIFIED`). */
    verified: boolean;
    /** It takes original files (`PUT /media/<sha256>`, `accepts.media` is an object). */
    media: boolean;
    /** The largest file it takes (`accepts.media.max`); null when it does not say. */
    mediaMaxBytes: number | null;
    /** It takes a crop's region with a file (`accepts.media.region`). */
    mediaRegion: boolean;
    /** It takes a couple's original (`accepts.media.family`: `X-Strom-Family` with `PUT /media/<sha256>`, spec 108); absent: no. */
    mediaFamily?: true;
    /** It takes a file for a waiting task (`accepts.media.task`: `X-Strom-Task` with `PUT /media/<sha256>`); absent: no. */
    mediaTask?: true;
    /**
     * It takes images of a book a task waits for (`accepts.media.taskImages`:
     * `X-Strom-Image`, `X-Strom-Replace` with `X-Strom-Task`, research 1.27); absent: no.
     */
    mediaTaskImages?: true;
    /** The kinds of file it takes (`accepts.media.types`); null when it does not say. */
    mediaTypes: { mime: string; ext: string[] }[] | null;
    /** It takes batches ("Add materials", `accepts.media.batch`): at most so many files and bytes, ZIP or not; null: no batches. */
    mediaBatch: { files: number; bytes: number; zip: boolean } | null;
    /** A rough cost of sorting a batch (`accepts.media.estimate`); null: not said (an archive, or no rates). */
    mediaEstimate: { filesPerTask: number; perTask: number; currency: string; basis: 'past' | 'typical' } | null;
    /** It works with an agent, or as an archive of the user's data without one (`mode: "archive"`). */
    mode: 'agent' | 'archive';
    /** The bridge said its mode (an older one does not: then the file's `_STROM_MODE` decides). */
    modeSaid?: boolean;
    /**
     * `agentHere: false`: a research (mode stays 'agent') whose agent is not on
     * this computer. It waits for one and takes the app's data as an archive
     * does; absent: the agent is here, or an older bridge that does not say.
     */
    agentHere?: false;
    /** When the research's mode was last switched (`accepts.modeSince`, ISO), when the bridge says. */
    modeSince?: string;
    /** A send waits in the research's inbox for the user (`sync.auto: "off"`). */
    review: boolean;
    /**
     * It reads a document for the app now (`accepts.read`, spec 013; kept only
     * with `read.now` in a status's `features`); absent: an archive, no agent,
     * or an older research.
     */
    read?: ReadAccepts;
}

/** One send waiting in the research's inbox. */
export interface ResearchInboxTree {
    /** The app's tree id (`_STROM_APP_TREE`), or the research id from a send without it. */
    tree: string;
    at: string;
    changes: number | null;
    /** `_STROM_SENT` of that send ('' = none). */
    sent: string;
}

/** `/status.inbox`. */
export interface ResearchInbox {
    trees: ResearchInboxTree[];
    material: number;
}

/** `/status.accepts`, or null when the research does not say (older than 1.12). Untrusted. */
function mediaMaxBytes(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : null;
}

/** `accepts.media.types`: `[{ mime, ext: [".jpg"] }]`, or null when the research does not say. Untrusted. */
function mediaTypes(value: unknown): { mime: string; ext: string[] }[] | null {
    if (!Array.isArray(value)) return null;
    const out: { mime: string; ext: string[] }[] = [];
    for (const item of value.slice(0, 100)) {
        const t = asRecord(item);
        const mime = typeof t?.mime === 'string' && /^[a-z]+\/[a-z0-9.+-]+$/i.test(t.mime) ? t.mime.toLowerCase() : '';
        const ext = Array.isArray(t?.ext) ? (t!.ext as unknown[]).filter((e): e is string => typeof e === 'string' && /^\.[a-z0-9]{1,8}$/i.test(e)).slice(0, 20) : [];
        if (mime || ext.length) out.push({ mime, ext });
    }
    return out.length ? out : null;
}

/** `accepts.media.batch`. Untrusted. */
function mediaBatch(value: unknown): ResearchAccepts['mediaBatch'] {
    const b = asRecord(value);
    const files = asCount(b?.files);
    const bytes = mediaMaxBytes(b?.bytes);
    return b && files && bytes ? { files, bytes, zip: b.zip === true } : null;
}

/** `accepts.media.estimate`. Untrusted. */
function mediaEstimate(value: unknown): ResearchAccepts['mediaEstimate'] {
    const e = asRecord(value);
    const per = typeof e?.perTask === 'number' && Number.isFinite(e.perTask) && e.perTask >= 0 ? e.perTask : null;
    const files = asCount(e?.filesPerTask);
    const currency = typeof e?.currency === 'string' && /^[A-Z]{3}$/.test(e.currency) ? e.currency : '';
    return e && per !== null && files && currency ? { filesPerTask: files, perTask: per, currency, basis: e.basis === 'past' ? 'past' : 'typical' } : null;
}

export function sanitizeAccepts(value: unknown): ResearchAccepts | null {
    const r = asRecord(value);
    if (!r) return null;
    const sync = asRecord(r.sync);
    const auto = sync?.auto === 'write' || sync?.auto === 'mirror' || sync?.auto === 'additions' ? sync.auto : 'off';
    return {
        syncAuto: auto,
        sources: r.sources === true,
        verified: r.verified === true,
        media: !!asRecord(r.media),
        mediaMaxBytes: mediaMaxBytes(asRecord(r.media)?.max ?? asRecord(r.media)?.maxBytes),
        mediaRegion: asRecord(r.media)?.region === true,
        ...(asRecord(r.media)?.family === true ? { mediaFamily: true as const } : {}),
        ...(asRecord(r.media)?.task === true ? { mediaTask: true as const } : {}),
        ...(asRecord(r.media)?.taskImages === true ? { mediaTaskImages: true as const } : {}),
        mediaTypes: mediaTypes(asRecord(r.media)?.types),
        mediaBatch: mediaBatch(asRecord(r.media)?.batch),
        mediaEstimate: mediaEstimate(asRecord(r.media)?.estimate),
        mode: r.mode === 'archive' ? 'archive' : 'agent',
        ...(typeof r.mode === 'string' && r.mode ? { modeSaid: true } : {}),
        ...(r.agentHere === false && r.mode !== 'archive' ? { agentHere: false as const } : {}),
        ...(typeof r.modeSince === 'string' && r.modeSince.length <= 40 && Number.isFinite(Date.parse(r.modeSince)) ? { modeSince: r.modeSince } : {}),
        review: auto === 'off' && r.mode !== 'archive',
        ...(r.mode !== 'archive' && sanitizeReadAccepts(r.read) ? { read: sanitizeReadAccepts(r.read)! } : {}),
    };
}

/** `/status.inbox`, or null when the research does not say. Untrusted. */
export function sanitizeInbox(value: unknown): ResearchInbox | null {
    const r = asRecord(value);
    if (!r) return null;
    const trees: ResearchInboxTree[] = [];
    for (const item of Array.isArray(r.trees) ? r.trees.slice(0, MAX_ITEMS) : []) {
        const t = asRecord(item);
        const tree = t ? headerToken(t.tree) ?? normalizeResearchId(t.tree) : null;
        if (!t || !tree) continue;
        const at = cleanText(t.at, 40);
        trees.push({
            tree,
            at: Number.isFinite(Date.parse(at)) ? at : '',
            changes: asCount(t.changes),
            sent: headerToken(t.sent) ?? '',
        });
    }
    return { trees, material: asCount(r.material) ?? 0 };
}

/** A task in the agent's queue. */
export interface LiveQueueItem {
    id: string;
    text: string;
    state: 'next' | 'parked';
    /** The person the task is about (REFN "P12"), when the research says. */
    person?: string;
    /** The research direction of the task ("G0002"; a newer research). */
    research?: string;
    /**
     * Off the research's lines and helping none (`tasks.offLine` in `features`): `last` = taken only after the
     * lines' work; `never` = not taken (work outside the lines is set off in the research); `occasional` (with
     * `offLine.branches`) = now and then among the lines' work. Absent: it does not apply.
     */
    offLine?: 'last' | 'never' | 'occasional';
    /**
     * Off the lines by its people but helping the line in `research` (`tasks.offLine` in `features`): it serves a
     * question of the line (`question`), connects people to the tree (`joins`), or the agent said how (`agent`).
     */
    helps?: 'question' | 'joins' | 'agent';
    /** The branch outside the directions the task belongs to ("B-P0031"; `offLine.branches`). */
    branch?: string;
    /** Its own place set by hand (`queue.own`): next once, or after everything else. */
    own?: 'next' | 'last';
    /** Why it stands where it stands (`offLine.branches`); absent for tasks about nobody. */
    why?: QueueWhy;
    /** Its place in the whole queue, 1 = next (`queue.page`); absent: a task set aside, or an older research. */
    pos?: number;
    /** What the task makes (Strom Research 1.31): a person's story, or a piece of history; absent: neither said. */
    kind?: LiveQueueKind;
    /** Its kind of work (`queue.kind`, spec 065 K7.4): an unknown word is `other`; absent: not said. */
    taskKind?: QueueTaskKind;
    /** The house a task of a house is of (spec 030 §14): its key as `GET /houses` gives it; none for a town's frame. */
    house?: string;
    /** The one book the task waits for or works in ("B0002", spec 105); absent: none or several. */
    book?: string;
    /** Put forward by "Downloaded book first" (`queue.sameBook`): the book of the last session (spec 105). */
    sameBook?: string;
    /** The run that takes it (`/status.runs[].id`, spec 126 U10): a direction's own run; absent: the general run. */
    run?: string;
    /** Another live session holds the task (`task.holds`, spec 127); never with `archiveHeld`. */
    heldBy?: QueueHeldBy;
    /** The task's archive with limited access is used by another session now (`archive.holds`, spec 127). */
    archiveHeld?: QueueArchiveHeld;
    /** Set aside until it is tried again by itself (research 1.49); absent: an older research, or set aside otherwise. */
    later?: QueueLater;
    /** A task of history (`history.tasks`, spec 171 O5): its region, its place (with its key), or mapping the places. */
    history?: HistoryTaskLink;
    /** The person's own instruction (spec 173, `task.instruction`): its whole text, the materials attached, where given. */
    instruction?: QueueInstruction;
    /** The person's answer it holds until the agent takes it up (spec 185, `waiting.answer.edit`): first in the queue for it. */
    answered?: LiveAnswered;
    /** Marked to look at again after a change of the tree (`task.review`, spec 194 U4): how many changes touch it. */
    review?: { count: number };
}

/** The instruction of a task given in the person's own words (spec 173, `/status.queue[].instruction`). */
export interface QueueInstruction {
    text: string;
    materials: string[];
    from: 'app' | 'cli';
    at?: string;
}

/** Most characters of an instruction (the research's limit, spec 173 V1). */
export const TASK_INSTRUCTION_MAX = 2000;

/** An instruction as the research says it (`{text, materials, from, at}`), checked; null: none or not valid. */
export function sanitizeQueueInstruction(v: unknown): QueueInstruction | null {
    const r = asRecord(v);
    if (!r || typeof r.text !== 'string') return null;
    const text = r.text.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
    if (!text) return null;
    // Longer than the research keeps: cut without tearing an emoji apart (its first half alone is U+FFFD).
    const cut = clipText(text, TASK_INSTRUCTION_MAX);
    const materials = Array.isArray(r.materials)
        ? [...new Set(r.materials.filter((m): m is string => typeof m === 'string' && /^I\d{1,9}$/.test(m)))].slice(0, 100) : [];
    const at = typeof r.at === 'string' && r.at.length <= 40 && !Number.isNaN(Date.parse(r.at)) ? r.at : null;
    return { text: cut, materials, from: r.from === 'cli' ? 'cli' : 'app', ...(at ? { at } : {}) };
}

/** The kinds of a queued task the research names. */
export type LiveQueueKind = 'story' | 'history';

/** How work outside the directions is taken (the tree's choice, and a branch's own). */
export type OffLineMode = 'occasional' | 'last' | 'normal' | 'never';
export const OFF_LINE_MODES: readonly OffLineMode[] = ['occasional', 'last', 'normal', 'never'];
/** How a task helps a direction (`queue[].why.by`). */
export type QueueHelpsBy = 'question' | 'joins' | 'agent' | 'partner' | 'branch';
/** Why a task stands where it stands in the queue (`queue[].why`). */
export type QueueWhy =
    | { kind: 'own'; do: 'next' | 'last' }
    | { kind: 'line'; research: string }
    | { kind: 'helps'; research: string; by: QueueHelpsBy }
    | { kind: 'off'; mode: Exclude<OffLineMode, 'never'>; branch?: string }
    | { kind: 'paused'; research: string };

/** How a branch hangs on a direction: through whom and how they are related. */
export type BranchRel = 'sibling' | 'partner' | 'child' | 'parent' | 'other';
/** A branch outside the directions (`/status.offLine.branches[]`). */
export interface OffLineBranch {
    id: string;
    /** The branch's person (REFN), the nearest to a direction. */
    person: string;
    via?: { person: string; rel: BranchRel };
    /** The nearest direction ("G0003"); absent: none near. */
    nearest?: string;
    tasks: number;
    persons: number;
    /** 2–3 of its tasks, in the queue's order. */
    samples: { id: string; text: string }[];
    /** How it is taken now; 'line' = added to the direction `line` (its tasks help it). */
    mode: OffLineMode | 'line';
    line?: string;
    /** Its own choice (not the tree's default). */
    own: boolean;
    /** It grew past the research's threshold. */
    grows?: boolean;
}
/** `/status.offLine`: the tree's choice for work outside the directions, and its branches. */
export interface LiveOffLine {
    mode: OffLineMode;
    /** The tree's choice was set by a person (not the default). */
    own: boolean;
    /** With 'occasional': about 1 task outside per `share` tasks of the directions. */
    share: number;
    /** Ask in Awaiting action about growing branches. */
    suggest: boolean;
    tasks: number;
    queued: number;
    /** Tasks with their own place set by hand. */
    ownTasks: number;
    branches: OffLineBranch[];
}

/** `/status.features`: queue items say when work outside the lines comes (`offLine`) and how a task helps a line (`helps`). */
export const TASKS_OFF_LINE_FEATURE = 'tasks.offLine';
/** `/status.features`: the status says how many sessions and runs work now (`busy`). */
export const STATUS_BUSY_FEATURE = 'status.busy';
/** `/status.features`: the status names the research's main person (`mainPerson`, an id like "P0012"). */
export const STATUS_MAIN_PERSON_FEATURE = 'status.mainPerson';
/** `/status.features`: directions are created and edited through the bridge (spec 038). */
export const DIRECTIONS_EDIT_FEATURE = 'directions.edit';
/** `/status.features`: a direction keeps a person's own note (`ownNote`), which the agent never gets and which stays in the research. */
export const DIRECTIONS_OWN_NOTE_FEATURE = 'directions.ownNote';
/** The longest own note of a direction (the research refuses a longer one). */
export const DIRECTION_OWN_NOTE_MAX = 2000;
/** `/status.features`: the directions' order is written through the bridge. */
export const DIRECTIONS_ORDER_FEATURE = 'directions.order';
/** `/status.features`: a direction says what it found in its last days (`found`). */
export const DIRECTIONS_FOUND_FEATURE = 'directions.found';
/** `/status.features`: who is in which direction (`GET /directions/people`). */
export const DIRECTIONS_PEOPLE_FEATURE = 'directions.people';
/** `/status.features`: `GET /directions/people` also says where each person stands (`places`, `lines`, `branches`, `rev`; spec 073 §16.9). */
export const DIRECTIONS_PLACES_FEATURE = 'directions.places';
/** `/status.features`: branches outside the directions (`offLine.branches`, `GET|POST /offline…`). */
export const OFF_LINE_BRANCHES_FEATURE = 'offLine.branches';
/** `/status.features`: items of Awaiting action say whether their task is outside the directions (`offLine`, `helps`, `why`, `waitingCounts`; spec 050). */
export const WAITING_OFF_LINE_FEATURE = 'waiting.offLine';

// ==================== BOOKS OF THE TASKS (spec 105) ====================

/** `/status.features`: the books of the tasks (`/status.books`, `book` on waiting and queued tasks, `POST /books`, the `book` link). */
export const BOOKS_FEATURE = 'books';

/** How a book's images may be downloaded (the research's word from the archive's terms). */
export type LiveBookDownload = 'whole' | 'range' | 'selected' | 'none';

/** One book of `/status.books.list`. Optional fields are absent when the research does not know them. */
export interface LiveBook {
    /** "B0003". */
    id: string;
    title: string;
    /** "1784-1820" (shown with a dash, only when not in the title already). */
    years?: string;
    /** The archive that keeps the book (absent: not known). */
    archive?: { id?: string; name: string; url?: string };
    /** 'online-free' | 'online-login' or another word of the research. */
    access?: string;
    /** The book's viewer on the archive's website. */
    url?: string;
    tasks: number;
    waiting: number;
    open: number;
    parked: number;
    /** Images of the book (absent: not known). */
    images?: number;
    onDisk: number;
    /** Images not on disk (only with `images`). */
    missing?: number;
    /** The images the tasks need ("57-58, 112"; range and selected). */
    need?: string;
    /** How many images `need` names (absent: not said, no count is shown). */
    needCount?: number;
    download: LiveBookDownload;
    /** Offered in "Faster by downloading" (whole: even with nothing waiting). */
    offer?: true;
    /** The book's folder in the shared inbox. */
    folder?: string;
    /** Files in the folder not taken in yet (only > 0). */
    pending?: number;
    /** The whole book its archive's terms offer or allow (only with `books.whole`, spec 105 K6.1): its host and whether the person has it. */
    whole?: LiveBookWhole;
    /** How to download it by hand (only with `books.whole`): the whole book at once, or image by image; absent: not online. */
    get?: 'whole' | 'images';
}

/** A book's whole download (`/status.books.list[].whole`): as one ZIP, after logging in; `own`: the person's word, not the terms'. */
export interface LiveBookWhole {
    host: string;
    have: boolean;
    own: boolean;
    zip?: true;
    login?: true;
}

/** The research's settings of the books (`books.minTasks`, `queue.sameBook`), as `/status.books.settings` says them. */
export interface LiveBooksSettings {
    minTasks: number;
    minTasksOwn: boolean;
    sameBook: 'yes' | 'no';
    sameBookOwn: boolean;
    /** The default without the tree's own value (absent: 5 / 'no'). */
    minTasksDefault?: number;
    sameBookDefault?: 'yes' | 'no';
}

/** `/status.books`: the settings, the books something waits for or that are offered (at most 100) and how many more. */
export interface LiveBooks {
    /** null on a device: the gateway leaves the settings out, they are the computer's (what waits is there all the same). */
    settings: LiveBooksSettings | null;
    list: LiveBook[];
    more: number;
    /** Files of the books' inbox folders set aside, newest first (only with `inbox.aside`; absent: none). */
    aside?: LiveBookAside[];
    /** The archives of the books whose terms offer or allow the whole book (only with `books.whole`; absent: none). */
    archives?: LiveWholeArchive[];
}

/** `/status.features`: the whole book at once (`/status.books.archives`, a book's `whole` and `get`, `POST /books/whole`; spec 105 K6.1–K6.2). */
export const BOOKS_WHOLE_FEATURE = 'books.whole';
/** `/status.features`: an archive's waiting tasks set right after the switch (`POST /books/fix`: preview, apply, undo; spec 105 K6.4). */
export const BOOKS_FIX_FEATURE = 'books.fix';
/** `/status.features`: a ZIP of a whole book saved to a book's inbox folder is unpacked when it is taken in (spec 105 K6.3). */
export const INBOX_ZIP_FEATURE = 'inbox.zip';

/** The person's word on an archive's whole book: when and where it was given. */
export interface LiveWholeOwn {
    have: boolean;
    at: string;
    by: 'terminal' | 'app';
}

/**
 * An archive of `/status.books.archives` (spec 105 K6.1–K6.2): its terms offer or allow the whole book at once
 * (`how`), as one ZIP, after logging in; whether the person has it (`have`: their word `own`, else the terms);
 * its waiting tasks whose words say the other way (`fix`) and those set right before that can be undone (`undoable`).
 */
export interface LiveWholeArchive {
    host: string;
    name?: string;
    how: 'offered' | 'allowed';
    zip: boolean;
    login: boolean;
    have: boolean;
    own: LiveWholeOwn | null;
    fix: number;
    undoable: number;
}

/** `/status.features`: files of a book's inbox set aside (`/status.books.aside`, `POST /books/aside`; Strom Research 1.36). */
export const INBOX_ASIDE_FEATURE = 'inbox.aside';

/**
 * A file of a book's inbox folder the research did not take in: 'other' — another scan than the image saved under
 * its number (`image`); 'same' — the same scan as an image saved under another number. `media`: the saved image
 * it is compared with ("M0042"); `at`: when the file was saved. `file` is its name in the inbox folder as the
 * research keeps it ("3.jpg.other-than-M0001"), the key of the answer; `name` the name it came with ("3.jpg"),
 * the one shown (asideFileName).
 */
export interface LiveBookAside {
    file: string;
    name?: string;
    recordset: string;
    image?: number;
    kind: 'other' | 'same';
    media: string;
    at: string;
}

/** Most files set aside taken from one status. */
const MAX_ASIDE = 200;

/** One file of `/status.books.aside`, or null when it is not one. Untrusted input: every field is checked. */
export function sanitizeBookAside(value: unknown): LiveBookAside | null {
    const r = asRecord(value);
    if (!r) return null;
    const file = typeof r.file === 'string' && r.file.length <= 255 && !/[\\/\u0000-\u001f]/.test(r.file) && r.file.trim() === r.file ? r.file : '';
    const recordset = researchBookRef(r.recordset);
    const kind = r.kind === 'other' || r.kind === 'same' ? r.kind : null;
    const media = typeof r.media === 'string' && /^M\d{1,7}$/.test(r.media) ? r.media : null;
    if (!file || file === '.' || file === '..' || !recordset || !kind || !media) return null;
    const image = imageNumber(r.image);
    const at = cleanText(r.at, 40);
    const name = typeof r.name === 'string' && r.name.length <= 255 && !/[\\/\u0000-\u001f]/.test(r.name) && r.name.trim() === r.name ? r.name : '';
    return {
        file, ...(name ? { name } : {}), recordset, ...(image !== null ? { image } : {}), kind, media,
        at: Number.isFinite(Date.parse(at)) ? at : '',
    };
}

/**
 * The name a file set aside is shown by: the name it came with (`name`), else its name in the inbox folder
 * without the mark the research gave it (".other-than-M0001", ".same-as-M0042").
 */
export function asideFileName(a: Pick<LiveBookAside, 'file' | 'name'>): string {
    if (a.name) return a.name;
    const bare = a.file.replace(/\.(?:other-than|same-as)-[^.]+$/, '');
    return bare || a.file;
}

/** `/status.books.aside`: each file once (the first said), at most MAX_ASIDE. */
export function sanitizeBooksAside(value: unknown): LiveBookAside[] {
    const out: LiveBookAside[] = [];
    const seen = new Set<string>();
    for (const raw of Array.isArray(value) ? value : []) {
        if (out.length >= MAX_ASIDE) break;
        const a = sanitizeBookAside(raw);
        const key = a ? `${a.recordset}/${a.file}` : '';
        if (a && !seen.has(key)) { seen.add(key); out.push(a); }
    }
    return out;
}

/** The id of a file set aside as an item of Awaiting action. */
export function asideWaitingId(a: Pick<LiveBookAside, 'recordset' | 'file'>): string {
    return `aside:${a.recordset}/${a.file}`;
}

/**
 * The files set aside as items of Awaiting action (a decision, under their book), newest first. Their text is
 * the file's name here (asideFileName); the app's words come where they are drawn (asideWaitingText).
 */
export function asideWaiting(books: Pick<LiveBooks, 'aside'> | null | undefined): LiveWaiting[] {
    return (books?.aside ?? []).map(a => ({
        id: asideWaitingId(a), what: asideFileName(a), on: '', at: a.at, kind: 'aside' as const, section: 'decide' as const, book: a.recordset, aside: a,
    }));
}

/** The fewest and the most tasks of "Book offered from this many tasks". */
export const BOOKS_MIN_TASKS_MIN = 1;
export const BOOKS_MIN_TASKS_MAX = 999;
/** The defaults when the research does not say them. */
export const BOOKS_MIN_TASKS_DEFAULT = 5;
export const BOOKS_SAME_BOOK_DEFAULT: 'yes' | 'no' = 'no';
/** Most books taken from one status (the research sends at most 100). */
const MAX_BOOKS = 100;

/** A value of "Book offered from this many tasks": a whole number 1–999, else null. */
export function booksMinTasks(value: unknown): number | null {
    return typeof value === 'number' && Number.isInteger(value) && value >= BOOKS_MIN_TASKS_MIN && value <= BOOKS_MIN_TASKS_MAX ? value : null;
}

const yesNo = (v: unknown): 'yes' | 'no' | null => v === 'yes' || v === 'no' ? v : null;

/** `/status.books.settings` (and the `books.settings` of a `POST /books` answer), or null when it is not one. */
export function sanitizeBooksSettings(value: unknown): LiveBooksSettings | null {
    const r = asRecord(value);
    if (!r) return null;
    const minTasks = booksMinTasks(r.minTasks);
    const sameBook = yesNo(r.sameBook);
    if (minTasks === null || sameBook === null) return null;
    const minDefault = booksMinTasks(r.minTasksDefault);
    const sameDefault = yesNo(r.sameBookDefault);
    return {
        minTasks, minTasksOwn: r.minTasksOwn === true, sameBook, sameBookOwn: r.sameBookOwn === true,
        ...(minDefault !== null ? { minTasksDefault: minDefault } : {}),
        ...(sameDefault ? { sameBookDefault: sameDefault } : {}),
    };
}

/** One book of `/status.books.list`, or null when its id is wrong. Untrusted input: every field is checked. */
export function sanitizeBook(value: unknown, whole = false): LiveBook | null {
    const r = asRecord(value);
    const id = researchBookRef(r?.id);
    if (!r || !id) return null;
    const a = asRecord(r.archive);
    const archiveName = a ? cleanText(a.name, 160) : '';
    const archiveId = a && typeof a.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(a.id) ? a.id : null;
    const archiveUrl = a ? webUrl(a.url) : null;
    const years = cleanText(r.years, 40);
    const access = typeof r.access === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(r.access) ? r.access : null;
    const url = webUrl(r.url);
    const images = asCount(r.images);
    const missing = images !== null ? asCount(r.missing) : null;
    const need = cleanText(r.need, 200);
    const needCount = need ? asCount(r.needCount) : null;
    const download: LiveBookDownload = r.download === 'whole' || r.download === 'range' || r.download === 'selected' ? r.download : 'none';
    const folder = cleanText(r.folder, 200);
    const pending = asCount(r.pending);
    const wholeOf = whole ? sanitizeBookWhole(r.whole) : null;
    const get = whole && (r.get === 'whole' || r.get === 'images') ? r.get : null;
    return {
        id, title: cleanText(r.title, 200) || id,
        ...(years ? { years } : {}),
        ...(archiveName ? { archive: { ...(archiveId ? { id: archiveId } : {}), name: archiveName, ...(archiveUrl ? { url: archiveUrl } : {}) } } : {}),
        ...(access ? { access } : {}),
        ...(url ? { url } : {}),
        tasks: asCount(r.tasks) ?? 0, waiting: asCount(r.waiting) ?? 0, open: asCount(r.open) ?? 0, parked: asCount(r.parked) ?? 0,
        ...(images !== null ? { images } : {}),
        onDisk: asCount(r.onDisk) ?? 0,
        ...(missing !== null ? { missing } : {}),
        ...(need ? { need } : {}),
        ...(needCount !== null && needCount > 0 ? { needCount } : {}),
        download,
        ...(r.offer === true && download !== 'none' ? { offer: true as const } : {}),
        ...(folder ? { folder } : {}),
        ...(pending ? { pending } : {}),
        ...(wholeOf ? { whole: wholeOf } : {}),
        ...(get ? { get } : {}),
    };
}

/** A book's `whole`, or null when it is not one (no host, no `have`). */
export function sanitizeBookWhole(value: unknown): LiveBookWhole | null {
    const r = asRecord(value);
    const host = researchArchiveHost(r?.host);
    if (!r || !host || typeof r.have !== 'boolean') return null;
    // `own` is a yes/no on a book (the research's word or the terms'); an object there counts as given.
    return { host, have: r.have, own: r.own === true || !!asRecord(r.own), ...(r.zip === true ? { zip: true as const } : {}), ...(r.login === true ? { login: true as const } : {}) };
}

/** The person's word on an archive's whole book, or null (none, or not one). */
export function sanitizeWholeOwn(value: unknown): LiveWholeOwn | null {
    const r = asRecord(value);
    if (!r || typeof r.have !== 'boolean') return null;
    const at = cleanText(r.at, 40);
    return { have: r.have, at: Number.isFinite(Date.parse(at)) ? at : '', by: r.by === 'app' ? 'app' : 'terminal' };
}

/** An archive of `/status.books.archives` (and the `archive` of a `POST /books/whole` answer), or null when it is not one. */
export function sanitizeWholeArchive(value: unknown): LiveWholeArchive | null {
    const r = asRecord(value);
    const host = researchArchiveHost(r?.host);
    const how = r?.how === 'offered' || r?.how === 'allowed' ? r.how : null;
    if (!r || !host || !how || typeof r.have !== 'boolean') return null;
    const name = cleanText(r.name, 160);
    return {
        host, ...(name ? { name } : {}), how, zip: r.zip === true, login: r.login === true, have: r.have,
        own: sanitizeWholeOwn(r.own), fix: asCount(r.fix) ?? 0, undoable: asCount(r.undoable) ?? 0,
    };
}

/** Most archives taken from `/status.books.archives`. */
const MAX_WHOLE_ARCHIVES = 50;

/** `/status.books.archives`: each host once (the first said), at most MAX_WHOLE_ARCHIVES. */
export function sanitizeWholeArchives(value: unknown): LiveWholeArchive[] {
    const out: LiveWholeArchive[] = [];
    for (const raw of Array.isArray(value) ? value : []) {
        if (out.length >= MAX_WHOLE_ARCHIVES) break;
        const a = sanitizeWholeArchive(raw);
        if (a && !out.some(x => x.host === a.host)) out.push(a);
    }
    return out;
}

/** `/status.books`, or null when it is not one (no valid settings; a device is told none); `aside` only with `inbox.aside`, the whole book only with `books.whole`. */
export function sanitizeBooks(value: unknown, aside = false, whole = false): LiveBooks | null {
    const r = asRecord(value);
    const settings = sanitizeBooksSettings(r?.settings);
    if (!r || !settings && !(r.settings === undefined && researchDevicePage())) return null;
    const list: LiveBook[] = [];
    const seen = new Set<string>();
    for (const raw of Array.isArray(r.list) ? r.list : []) {
        if (list.length >= MAX_BOOKS) break;
        const b = sanitizeBook(raw, whole);
        if (b && !seen.has(b.id)) { seen.add(b.id); list.push(b); }
    }
    const asideList = aside ? sanitizeBooksAside(r.aside) : [];
    const archives = whole ? sanitizeWholeArchives(r.archives) : [];
    return {
        settings, list, more: asCount(r.more) ?? 0, ...(asideList.length > 0 ? { aside: asideList } : {}),
        ...(archives.length > 0 ? { archives } : {}),
    };
}

/** The books are shown: a research that announces them and said its part `books` (else everything stays as before). */
export function booksOn(s: { features?: readonly string[] | null; books?: LiveBooks } | null | undefined): boolean {
    return !!s?.features?.includes(BOOKS_FEATURE) && !!s.books;
}
/** `/status.features`: a task's own place in the queue (`POST /queue/<T…>`, `queue[].why`). */
export const QUEUE_OWN_FEATURE = 'queue.own';
/** `/status.features`: the whole queue by pages (`GET /queue`), each task's `pos` and `/status.queueCounts`. */
export const QUEUE_PAGE_FEATURE = 'queue.page';
/** `/status.features`: the queue is searched by its bridge (`GET /queue?q=`, with `q`, `match` and `elsewhere`; Strom Research 1.32). */
export const QUEUE_SEARCH_FEATURE = 'queue.search';
/**
 * `/status.features` (spec 180, packed 3): the queue's search finds a task by its place in the whole queue too
 * (`q=12` or `q=#12`: the task 12th, first among the results, `match: "pos"`).
 */
export const QUEUE_SEARCH_POS_FEATURE = 'queue.searchPos';
/** The research diary (`GET <token>/diary`, Strom Research 1.39, spec 142): day by day what was researched and found; only where an agent works. */
export const DIARY_FEATURE = 'diary';
/** `/status.features`: the diary of a period in one read (`GET <token>/diary?from=&to=`, at most 92 days; `?brief=1`; spec 142 D1). */
export const DIARY_RANGE_FEATURE = 'diary.range';
/**
 * `/status.features`: the diary says houses (spec 145 T11): a session's houses (`entries[].houses`, A…), the house items
 * it wrote (`entries[].houseFacts`), a day's `houses` count; the search finds a house (`kind: "house"`). Without it the
 * diary shows no house.
 */
export const DIARY_HOUSES_FEATURE = 'diary.houses';
/** `/status.features`: the whole research's diary searched (`GET <token>/diary/search?q=&lang=`, at most 50 matches, `more`; spec 142 D3). */
export const DIARY_SEARCH_FEATURE = 'diary.search';
/** `/status.features`: the commits of a period (`GET <token>/log?since=&until=`, at most 500 a page, `cut`; spec 142 D4). */
export const LOG_SINCE_FEATURE = 'log.since';
/**
 * `/status.features`: "Do next" puts the latest one marked on top, and a write answers what the task's place
 * was (`was`), put back exactly by `{do: 'restore', was}` (Strom Research 1.32).
 */
export const QUEUE_NEXT_FEATURE = 'queue.next';
/**
 * `/status.features`: the link `work` (spec 052 §5) — the research's terminal works on the queue
 * (`do=loop|tasks`) — and `/status.work` saying the gate and a session's length (Strom Research 1.32).
 */
export const WORK_LINK_FEATURE = 'work.link';
/**
 * `/status.features`: each queued task says its kind of work (`taskKind`), `GET /queue?kind=…` narrows the
 * queue to one kind and `/status.queueCounts.kind` counts them (spec 065 K7.4).
 */
export const QUEUE_KIND_FEATURE = 'queue.kind';
/**
 * `/status.features` (spec 180 K2.1): `GET /queue` takes several kinds and lines at once (`kind=a,b`,
 * `research=G1,G2`, "or" within each) and each page carries `counts` (by kind, by line, at the other filters).
 */
export const QUEUE_KINDS_FEATURE = 'queue.kinds';
/** `/status.features` (spec 180 K2.1): `GET /queue?own=next` – only the tasks a person put up next. */
export const QUEUE_OWN_NEXT_FEATURE = 'queue.ownNext';
/**
 * `/status.features` (spec 173): a task with the person's own instruction (`POST /tasks`, `GET /tasks…`, the task
 * kind `instruction`, `tasks` of `GET /material`); `task.undo` its changes undone as a whole (`…/undo`).
 */
export const TASK_INSTRUCTION_FEATURE = 'task.instruction';
export const TASK_UNDO_FEATURE = 'task.undo';
/**
 * `/status.features` (spec 190): a list of people made or added to by the agent from a brief in words
 * (`POST /lists/task`, the task kind `list`); only a research with an agent says it (an archive does not).
 */
export const LISTS_AGENT_FEATURE = 'lists.agent';
/** The kinds of work a queued task is, in the order their chips stand (`queue.kind`). */
export const QUEUE_TASK_KINDS = ['verify', 'instruction', 'records', 'census', 'material', 'places', 'enrich', 'request', 'story', 'history', 'house', 'list', 'other'] as const;
export type QueueTaskKind = typeof QUEUE_TASK_KINDS[number];
/** A task's kind as the research says it: one known here, any other word `other` (a newer research), else null. */
export function queueTaskKindOf(v: unknown): QueueTaskKind | null {
    if (typeof v !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/i.test(v)) return null;
    const k = v.toLowerCase();
    return (QUEUE_TASK_KINDS as readonly string[]).includes(k) ? k as QueueTaskKind : 'other';
}
/** `/status.features`: the link `work?do=tasks&task=T…,T…` works on exactly these tasks (spec 065 K7.2, "Process now"). */
export const WORK_TASKS_FEATURE = 'work.tasks';
/** `/status.features`: `strom run --tasks N`, so "Only N tasks" of the link `work` is offered. */
export const RUN_TASKS_FEATURE = 'run.tasks';

/** `/status.features`: `work.gateOff` says that a person switched the gate off (else a `gate` of null is one not set). */
export const WORK_GATE_OFF_FEATURE = 'work.gateOff';

/** `/status.work`: the subscription's gate by its name (null: none set) and a session's length in minutes. */
export interface LiveWork {
    gate: string | null;
    /** Switched off by a person in the terminal: a run starts at once and nothing watches the usage (only with `gate` null). */
    gateOff?: true;
    minutes: number;
    /** Whether the terminal asks before a run starts (`ask`) or starts at once (`no`; spec 126 U10); absent: not said. */
    confirm?: 'ask' | 'no';
    /** The agents, models and efforts a run may take and the default (`run.choose`, spec 181); absent: no choice. */
    choices?: RunChoices;
    /** The second reader of the scans (`settings.secondReader`, spec 193); absent: a research without it. */
    secondReader?: SecondReader;
}

/** `/status.work`, checked; null when it is not one (no gate key, or minutes not a count). */
export function sanitizeLiveWork(value: unknown, features: readonly string[] | null = null): LiveWork | null {
    const r = asRecord(value);
    if (!r || !('gate' in r)) return null;
    const gate = r.gate === null ? null : cleanText(r.gate, 120);
    if (r.gate !== null && !gate) return null;
    const minutes = asCount(r.minutes);
    const gateOff = gate === null && r.gateOff === true && !!features?.includes(WORK_GATE_OFF_FEATURE);
    const confirm = r.confirm === 'ask' || r.confirm === 'no' ? r.confirm : null;
    // spec 181: the offer only from a research that takes the choice (`run.choose`).
    const choices = features?.includes(RUN_CHOOSE_FEATURE) ? sanitizeRunChoices(r.choices) : null;
    const second = features?.includes(SECOND_READER_FEATURE) ? sanitizeSecondReader(r.secondReader) : null;
    return {
        gate, ...(gateOff ? { gateOff: true as const } : {}), minutes: minutes ?? 0, ...(confirm ? { confirm } : {}),
        ...(choices ? { choices } : {}), ...(second ? { secondReader: second } : {}),
    };
}

/** `/status.queueCounts`: tasks up next by direction and branch (absent = 0), all of them, set aside, and the order's print. */
export interface LiveQueueCounts {
    research: Record<string, number>;
    branch: Record<string, number>;
    /** Tasks up next by their kind of work (`queue.kind`; only kinds with a task; absent: none said). */
    kind?: Partial<Record<QueueTaskKind, number>>;
    next: number;
    parked: number;
    /** A print of the queue's order (16 hex): pages read with the same one are still valid. */
    rev: string;
    /** Tasks up next the general run takes (without those of directions with their own run; spec 126 U10); absent: not said. */
    general?: number;
    /** Tasks marked to look at again outside the queue (`task.review`, spec 194 U4); absent: not said. */
    review?: number;
}

/** Most directions and branches read from `queueCounts`. */
const MAX_COUNTED = 2000;

/** `/status.queueCounts`, checked; null when its `rev` or counts are not valid. */
export function sanitizeQueueCounts(value: unknown, review = false): LiveQueueCounts | null {
    const r = asRecord(value);
    if (!r || typeof r.rev !== 'string' || !/^[0-9a-f]{8,64}$/.test(r.rev)) return null;
    const next = asCount(r.next);
    const parked = asCount(r.parked);
    if (next === null || parked === null) return null;
    const map = (raw: unknown, ref: (v: unknown) => string | null): Record<string, number> => {
        const out: Record<string, number> = {};
        const m = asRecord(raw);
        if (!m) return out;
        for (const [k, v] of Object.entries(m).slice(0, MAX_COUNTED)) {
            const id = ref(k);
            const n = asCount(v);
            if (id && n !== null && n > 0) out[id] = n;
        }
        return out;
    };
    // A kind not known here counts under `other` (a newer research's kind). `census` is a kind of its own: only a
    // research with the feature `census` says it, and it never counts it under `other` (spec 106).
    const kind: Partial<Record<QueueTaskKind, number>> = {};
    for (const [k, v] of Object.entries(asRecord(r.kind) ?? {}).slice(0, MAX_COUNTED)) {
        const key = queueTaskKindOf(k);
        const n = asCount(v);
        if (key && n !== null && n > 0) kind[key] = Math.min(10_000_000, (kind[key] ?? 0) + n);
    }
    const general = asCount(r.general);
    const marked = review ? asCount(r.review) : null;
    return {
        research: map(r.research, researchDirectionRef), branch: map(r.branch, researchBranchRef),
        ...(Object.keys(kind).length > 0 ? { kind } : {}), next, parked, rev: r.rev,
        ...(general !== null ? { general: Math.min(general, next) } : {}),
        ...(marked !== null ? { review: Math.min(marked, 10_000_000) } : {}),
    };
}

// ==================== TASKS TO LOOK AT AGAIN (spec 194 U4) ====================

/** The bridge says tasks to look at again after a change of the tree (`/status.review`, `GET /review`, `POST review`). */
export const TASK_REVIEW_FEATURE = 'task.review';
/** The bridge runs the agent over the marked tasks (`POST review/run`, `review/stop`; only on the computer). */
export const TASK_REVIEW_RUN_FEATURE = 'task.review.run';
/**
 * The agent of the bridge's research may decide the marked tasks itself (spec 194 K6.1): who decides, how many wait for
 * a person and what the agent decided, each with its undo. Every field of it is read only with this feature.
 */
export const TASK_REVIEW_AGENT_FEATURE = 'task.review.agent';
/** All the agent decided by pages, searched and narrowed by the research (`GET review/decided`, B097). */
export const TASK_REVIEW_DECIDED_FEATURE = 'task.review.decided';

/** What changed in the tree so a task is worth a second look. */
export const REVIEW_CHANGE_KINDS = ['hypothesis', 'conflict', 'merge', 'detach', 'duplicate', 'proven', 'searched', 'line'] as const;
export type ReviewChangeKind = typeof REVIEW_CHANGE_KINDS[number];
/** What the agent proposes for a marked task (`restore`: the research's own, a dropped task whose reason changed). */
export const REVIEW_PROPOSAL_DOS = ['keep', 'reword', 'drop', 'merge', 'restore'] as const;
export type ReviewProposalDo = typeof REVIEW_PROPOSAL_DOS[number];
/** The states of a marked task (`dropped` only with a proposal to restore it). */
export const REVIEW_TASK_STATES = ['open', 'parked', 'waiting', 'dropped'] as const;
export type ReviewTaskState = typeof REVIEW_TASK_STATES[number];
/** The states of the agent's run over the marked tasks. */
export const REVIEW_RUN_STATES = ['queued', 'running', 'done', 'stopped', 'failed'] as const;
export type ReviewRunState = typeof REVIEW_RUN_STATES[number];

/** One change that made a task worth a second look. */
export interface ReviewChange {
    kind: ReviewChangeKind;
    /** The record changed: H… | X… | P… | T… | E… | Q… | G…. */
    ref: string;
    at: string;
    /** hypothesis: the version chosen, `abandoned`, `reopened`; merge: the P… it went into. */
    outcome?: string;
    /** The record's title as the research has it (≤ 200). */
    title?: string;
}

/** The agent's proposal for a marked task: read by the person, never done by itself. */
export interface ReviewProposal {
    do: ReviewProposalDo;
    /** One sentence of the agent's (≤ 300). */
    why: string;
    /** reword: the task's new wording (≤ 2000). */
    text?: string;
    /** merge: the open task (T…) it is the same work as. */
    into?: string;
    at: string;
    /** The run that proposed it. */
    run?: string;
    /** The agent may decide itself but was not sure and left it to a person; `why` says of what (`task.review.agent`). */
    unsure?: true;
}

/** A marked task (`GET /review` items, `glance.reviewItems`). */
export interface ReviewItem {
    task: string;
    text: string;
    state: ReviewTaskState;
    /** Its kind of work (as the queue's `taskKind`); absent: not said. */
    taskKind?: QueueTaskKind;
    /** A task for a person (a letter, a visit): the agent does not judge it. */
    human?: true;
    /** The people it is about (P…, ≤ 10). */
    persons?: string[];
    book?: string;
    research?: string;
    created: string;
    /** `person`: a decision of the agent a person took back, only a person decides it now (`task.review.agent`). */
    review: { at: string; changes: ReviewChange[]; proposal?: ReviewProposal; person?: true };
}

/** What the agent did with a marked task it decided itself. */
export const REVIEW_DECIDED_DIDS = ['kept', 'reworded', 'dropped', 'merged', 'restored'] as const;
export type ReviewDecidedDid = typeof REVIEW_DECIDED_DIDS[number];

/** A marked task the agent decided itself (`GET /review` `decided.items`, `task.review.agent`). */
export interface ReviewDecidedItem {
    task: string;
    /** Its wording now. */
    text: string;
    did: ReviewDecidedDid;
    /** The agent's reason (≤ 300), plain text. */
    why: string;
    at: string;
    /** merged: the task (T…) it went into. */
    into?: string;
    /** reworded: the wording before. */
    was?: string;
    /** "rv-…": `POST review/undo` takes it back; absent: the task changed since. */
    undo?: string;
    persons?: string[];
}

/** The agent's run over the marked tasks and how far it is. */
export interface ReviewRunInfo {
    id: string;
    state: ReviewRunState;
    done: number;
    total: number;
    at: string;
    reason?: string;
    /** The marked task the agent is at now (running only). */
    current?: string;
    /** The run's own task (T…). */
    task: string;
}

/** `/status.review`: how many tasks are marked, how many for a person, how many with a proposal; the last run. */
export interface LiveReview {
    /** A print of the marked tasks (16 hex): `GET /review` is read again when it changes. */
    rev: string;
    count: number;
    human: number;
    proposed: number;
    run?: ReviewRunInfo;
    /** Who decides the marked tasks now (`task.review.agent`, as the three below; absent: an older research). */
    decides?: 'agent' | 'person';
    /** How many of `count` wait for a person; the rest the agent's run decides itself. */
    person?: number;
    /**
     * What the agent decided itself: the list's print, how many (of the latest hundred), how many can be taken back.
     * None of them waits. `total` and `listRev`: how many at all and the print of the pages (`task.review.decided`).
     */
    decided?: { rev: string; count: number; undoable: number; total?: number; listRev?: string };
}

/** How many marked tasks wait for a person: all of them where the research does not say (an older one). */
export function reviewPersonCount(review: LiveReview | null | undefined): number {
    return review ? review.person ?? review.count : 0;
}

/** A marked task waits for a person also where the agent decides: a person's own, one with a proposal, one taken back. */
export function reviewWaitsForPerson(item: ReviewItem): boolean {
    return !!item.human || !!item.review.proposal || !!item.review.person;
}

/** `GET /review`: the marked tasks (at most 500); `truncated`: more than that. */
export interface ReviewList {
    rev: string;
    items: ReviewItem[];
    truncated?: true;
    /** What the agent decided itself, the newest first (`task.review.agent`). */
    decided?: { rev: string; items: ReviewDecidedItem[] };
}

/** Most marked tasks read from one answer (the research's limit). */
export const REVIEW_ITEMS_MAX = 500;
/** Most tasks decided by the agent read from one answer (the research's limit). */
export const REVIEW_DECIDED_MAX = 100;
/** The id of a write that can be taken back (`POST review/undo`). */
export const REVIEW_UNDO_ID = /^rv-[0-9a-z-]{4,40}$/;
const REVIEW_REV = /^[0-9a-f]{16}$/;
const REVIEW_REF = /^(?:[A-Z]\d{1,9}|B-P\d{1,9})$/;
const REVIEW_RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;

/** A print of the marked tasks (16 hex), or null. */
export function reviewRev(v: unknown): string | null {
    return typeof v === 'string' && REVIEW_REV.test(v) ? v : null;
}

function reviewTime(v: unknown): string | null {
    const t = cleanText(v, 40);
    return t && Number.isFinite(Date.parse(t)) ? t : null;
}

/** A longer text of the agent's (a task's new wording): lines kept, control characters out, cut at `max`. */
function reviewLongText(v: unknown, max: number): string {
    if (typeof v !== 'string') return '';
    const t = v.normalize('NFC').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
    return t ? clipText(t, max) : '';
}

function sanitizeReviewChange(v: unknown): ReviewChange | null {
    const r = asRecord(v);
    const kind = typeof r?.kind === 'string' && (REVIEW_CHANGE_KINDS as readonly string[]).includes(r.kind) ? r.kind as ReviewChangeKind : null;
    const ref = typeof r?.ref === 'string' && REVIEW_REF.test(r.ref) ? r.ref : null;
    const at = reviewTime(r?.at);
    if (!r || !kind || !ref || !at) return null;
    const outcome = cleanText(r.outcome, 40);
    const title = cleanText(r.title, 200);
    return { kind, ref, at, ...(outcome ? { outcome } : {}), ...(title ? { title } : {}) };
}

/** The agent's proposal, checked; null when it is not one. `agent`: the research has `task.review.agent`. */
export function sanitizeReviewProposal(v: unknown, agent = false): ReviewProposal | null {
    const r = asRecord(v);
    const what = typeof r?.do === 'string' && (REVIEW_PROPOSAL_DOS as readonly string[]).includes(r.do) ? r.do as ReviewProposalDo : null;
    const at = reviewTime(r?.at);
    if (!r || !what || !at) return null;
    const why = cleanText(r.why, 300);
    const text = what === 'reword' ? reviewLongText(r.text, 2000) : '';
    const into = what === 'merge' ? researchTaskRef(r.into) : null;
    // A new wording without its words, a merge without the task it goes into: not one the person can take.
    if ((what === 'reword' && !text) || (what === 'merge' && !into)) return null;
    const run = typeof r.run === 'string' && REVIEW_RUN_ID.test(r.run) ? r.run : null;
    return { do: what, why, ...(text ? { text } : {}), ...(into ? { into } : {}), at, ...(run ? { run } : {}), ...(agent && r.unsure === true ? { unsure: true as const } : {}) };
}

/** A marked task, checked; null when it is not one (no task, no change). */
export function sanitizeReviewItem(v: unknown, agent = false): ReviewItem | null {
    const r = asRecord(v);
    const task = researchTaskRef(r?.task);
    const state = typeof r?.state === 'string' && (REVIEW_TASK_STATES as readonly string[]).includes(r.state) ? r.state as ReviewTaskState : null;
    const rv = asRecord(r?.review);
    if (!r || !task || !state || !rv) return null;
    const changes = (Array.isArray(rv.changes) ? rv.changes.slice(0, 10) : []).map(sanitizeReviewChange).filter((c): c is ReviewChange => !!c);
    if (!changes.length) return null;
    const proposal = sanitizeReviewProposal(rv.proposal, agent);
    // A dropped task is marked only with the research's proposal to restore it.
    if (state === 'dropped' && proposal?.do !== 'restore') return null;
    const taskKind = r.taskKind === undefined ? null : queueTaskKindOf(r.taskKind);
    const persons = Array.isArray(r.persons)
        ? [...new Set(r.persons.map(researchPersonRef).filter((p): p is string => !!p))].slice(0, 10) : [];
    const book = researchBookRef(r.book);
    const research = researchDirectionRef(r.research);
    return {
        task, text: cleanText(r.text) || task, state,
        ...(taskKind ? { taskKind } : {}), ...(r.human === true ? { human: true as const } : {}),
        ...(persons.length ? { persons } : {}), ...(book ? { book } : {}), ...(research ? { research } : {}),
        created: reviewTime(r.created) ?? '',
        review: { at: reviewTime(rv.at) ?? changes[changes.length - 1]!.at, changes, ...(proposal ? { proposal } : {}), ...(agent && rv.person === true ? { person: true as const } : {}) },
    };
}

/** Marked tasks, checked: each task once, at most `max`. */
export function sanitizeReviewItems(v: unknown, max = REVIEW_ITEMS_MAX, agent = false): ReviewItem[] {
    const out: ReviewItem[] = [];
    for (const x of Array.isArray(v) ? v.slice(0, max * 2) : []) {
        const item = sanitizeReviewItem(x, agent);
        if (item && !out.some(o => o.task === item.task)) out.push(item);
        if (out.length >= max) break;
    }
    return out;
}

/** A task the agent decided itself, checked; null when it is not one. */
export function sanitizeReviewDecidedItem(v: unknown): ReviewDecidedItem | null {
    const r = asRecord(v);
    const task = researchTaskRef(r?.task);
    const did = typeof r?.did === 'string' && (REVIEW_DECIDED_DIDS as readonly string[]).includes(r.did) ? r.did as ReviewDecidedDid : null;
    const at = reviewTime(r?.at);
    if (!r || !task || !did || !at) return null;
    const into = did === 'merged' ? researchTaskRef(r.into) : null;
    const was = did === 'reworded' ? reviewLongText(r.was, 2000) : '';
    const undo = typeof r.undo === 'string' && REVIEW_UNDO_ID.test(r.undo) ? r.undo : null;
    const persons = Array.isArray(r.persons)
        ? [...new Set(r.persons.map(researchPersonRef).filter((p): p is string => !!p))].slice(0, 10) : [];
    return {
        task, text: cleanText(r.text) || task, did, why: cleanText(r.why, 300), at,
        ...(into ? { into } : {}), ...(was ? { was } : {}), ...(undo ? { undo } : {}), ...(persons.length ? { persons } : {}),
    };
}

/** What the agent decided itself (the list's print and counts), checked; null when it is not said. */
function sanitizeReviewDecidedCounts(v: unknown): LiveReview['decided'] | null {
    const r = asRecord(v);
    const rev = reviewRev(r?.rev);
    const count = asCount(r?.count);
    if (!r || !rev || count === null) return null;
    const total = asCount(r.total);
    const listRev = reviewRev(r.listRev);
    return { rev, count, undoable: Math.min(asCount(r.undoable) ?? 0, count), ...(total !== null && listRev ? { total: Math.max(total, count), listRev } : {}) };
}

/** What `task.review.agent` adds to `/status.review` and its event, checked. */
function reviewAgentSaid(r: Record<string, unknown>, count: number): Pick<LiveReview, 'decides' | 'person' | 'decided'> {
    const person = asCount(r.person);
    const decided = sanitizeReviewDecidedCounts(r.decided);
    return {
        ...(r.decides === 'agent' || r.decides === 'person' ? { decides: r.decides } : {}),
        ...(person !== null ? { person: Math.min(person, count) } : {}), ...(decided ? { decided } : {}),
    };
}

/** The agent's run over the marked tasks, checked; null when it is not one. */
export function sanitizeReviewRun(v: unknown): ReviewRunInfo | null {
    const r = asRecord(v);
    const id = typeof r?.id === 'string' && REVIEW_RUN_ID.test(r.id) ? r.id : null;
    const state = typeof r?.state === 'string' && (REVIEW_RUN_STATES as readonly string[]).includes(r.state) ? r.state as ReviewRunState : null;
    const task = researchTaskRef(r?.task);
    if (!r || !id || !state || !task) return null;
    const total = asCount(r.total) ?? 0;
    const done = Math.min(asCount(r.done) ?? 0, total);
    const reason = cleanText(r.reason, 300);
    const current = state === 'running' ? researchTaskRef(r.current) : null;
    return { id, state, done, total, at: reviewTime(r.at) ?? '', ...(reason ? { reason } : {}), ...(current ? { current } : {}), task };
}

/** `/status.review` (and a stream event's, and a glance's), checked; null when its print or counts are not valid. `agent`: with `task.review.agent`. */
export function sanitizeLiveReview(v: unknown, agent = false): LiveReview | null {
    const r = asRecord(v);
    const rev = reviewRev(r?.rev);
    const count = asCount(r?.count);
    if (!r || !rev || count === null) return null;
    const run = sanitizeReviewRun(r.run);
    return {
        rev, count, human: Math.min(asCount(r.human) ?? 0, count), proposed: Math.min(asCount(r.proposed) ?? 0, count),
        ...(run ? { run } : {}), ...(agent ? reviewAgentSaid(r, count) : {}),
    };
}

/** The stream event `review` (`{rev, count, run?}`, with `task.review.agent` `person` and `decided` too), checked; null when it is not one. */
export function sanitizeReviewEvent(v: unknown, agent = false): Omit<LiveReview, 'human' | 'proposed'> | null {
    const r = asRecord(v);
    const rev = reviewRev(r?.rev);
    const count = asCount(r?.count);
    if (!r || !rev || count === null) return null;
    const run = sanitizeReviewRun(r.run);
    return { rev, count, ...(run ? { run } : {}), ...(agent ? reviewAgentSaid(r, count) : {}) };
}

/** `GET /review`, checked; null when it is no answer of it. */
export function sanitizeReviewList(v: unknown, agent = false): ReviewList | null {
    const r = asRecord(v);
    const rev = reviewRev(r?.rev);
    if (!r || !rev || !Array.isArray(r.items)) return null;
    const d = agent ? asRecord(r.decided) : null;
    const decidedRev = reviewRev(d?.rev);
    const decided = d && decidedRev && Array.isArray(d.items) ? {
        rev: decidedRev,
        items: d.items.slice(0, REVIEW_DECIDED_MAX).map(sanitizeReviewDecidedItem).filter((x): x is ReviewDecidedItem => !!x),
    } : null;
    return {
        rev, items: sanitizeReviewItems(r.items, REVIEW_ITEMS_MAX, agent),
        ...(r.truncated === true || r.items.length > REVIEW_ITEMS_MAX ? { truncated: true as const } : {}), ...(decided ? { decided } : {}),
    };
}

/** What works in the research now (`/status.busy`). */
export interface LiveBusy {
    sessions: number;
    runs: number;
}

/** The agent's sessions and cost this month. */
export interface LiveSpend {
    /** "2026-09". */
    month: string;
    sessions: number;
    amount: number;
    /** ISO 4217 ("USD"). */
    currency: string;
    /** How much of `amount` the scan readers cost (`spend.readers` in `features`); absent: not said, or nothing. */
    readers?: number;
}

/** The last send the research took in (it can be taken back). */
export interface LiveIntake {
    id: string;
    at: string;
}

/** A `change` event, checked and cleaned. */
export interface LiveChange {
    head: string;
    what: string[];
    at: string;
    /** The new commits, as /log gives them (a newer research): each with its task and text. */
    entries?: LiveLogEntry[];
}

const asRecord = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;

const asCount = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null;

/** The most images of a `working[].saving` taken from the bridge. */
const MAX_SAVING = 1_000_000;
const asImageCount = (v: unknown): number | null =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_SAVING ? v : null;

/** `working[].saving`, or null: a book's id and two whole counts, `saved` not above `of`. Untrusted input. */
export function sanitizeSaving(value: unknown): WorkSaving | null {
    const r = asRecord(value);
    const recordset = r ? researchBookRef(r.recordset) : null;
    const saved = r ? asImageCount(r.saved) : null;
    const of = r ? asImageCount(r.of) : null;
    return recordset && saved !== null && of !== null && saved <= of ? { recordset, saved, of } : null;
}

/**
 * The `working` list (status field or `working` event). Untrusted input. `helps`, the holds and `saving`
 * only from a research whose features say them.
 */
export function sanitizeWorking(value: unknown, helpsSaid = false, holds: HoldsSaid = NO_HOLDS, savingSaid = false): LiveWorker[] {
    if (!Array.isArray(value)) return [];
    const out: LiveWorker[] = [];
    for (const item of value.slice(0, MAX_ITEMS)) {
        const r = asRecord(item);
        if (!r) continue;
        const who = cleanText(r.who, 80);
        if (!who) continue;
        const person = researchPersonRef(r.person);
        // A couple's task: the bridge may name the family, in its own field or as the person.
        const family = person ? null : (researchFamilyRef(r.family) ?? researchFamilyRef(r.person));
        const p = asRecord(r.paused);
        const until = p ? cleanText(p.until, 40) : '';
        const paused = p ? { until: Number.isFinite(Date.parse(until)) ? until : '', reason: cleanText(p.reason, 200) } : null;
        const research = researchDirectionRef(r.research);
        const session = researchSessionRef(r.session);
        const place = isPlaceRecordId(r.place) ? r.place : null;
        // How the task helps its line, and its branch: only from a research that says so; `helps` only with the line.
        const helps = helpsSaid && research && typeof r.helps === 'string' && HELPS_BY.includes(r.helps) ? r.helps as QueueHelpsBy : null;
        const branch = helpsSaid ? researchBranchRef(r.branch) : null;
        // The hold and the wait for an archive: only from a research that says them (spec 127).
        const hold = holds.task ? sanitizeHold(r.hold) : null;
        const waits = holds.archive ? sanitizeWaits(r.waits) : null;
        // The row's run (spec 126 U10): read whenever sent — an older research sends none, and the app reads it only with `/status.runs`.
        const run = researchRunRef(r.run);
        // The images the agent's browser saves: only from a research that says it.
        const saving = savingSaid ? sanitizeSaving(r.saving) : null;
        const sessionSince = cleanText(r.sessionSince, 40);
        out.push({
            who, since: cleanText(r.since, 40), ...(Number.isFinite(Date.parse(sessionSince)) ? { sessionSince } : {}), task: cleanText(r.task), ...(person ? { person } : {}), ...(family ? { family } : {}), ...(paused ? { paused } : {}),
            ...(research ? { research } : {}), ...(session ? { session } : {}), ...(place ? { place } : {}),
            ...(helps ? { helps } : {}), ...(branch ? { branch } : {}), ...(hold ? { hold } : {}), ...(waits ? { waits } : {}), ...(run ? { run } : {}),
            ...(saving ? { saving } : {}),
        });
    }
    return out;
}

/** Most runs taken from `/status.runs`. */
export const MAX_RUNS = 20;
/** The highest "most runs at once" taken from the bridge. */
const MAX_RUN_LIMIT = 99;
const RUN_WIRE_STATES: readonly string[] = ['working', 'between', 'paused', 'finishing'];
const RUN_ENDED_WHYS: readonly string[] = ['done', 'stopped', 'limit', 'gate', 'time', 'archive', 'error', 'model'];

/**
 * `/status.runs` (spec 126 U10). Untrusted input: a run needs a valid id (each once), an agent's id and,
 * when it names one, a valid direction; at most 20. A state not known here reads as `working` (a run the
 * bridge names still runs: it holds its direction and counts toward the most at once); `ended` drops the
 * run (the app keeps "ended" itself for a while, noteEndedRuns). Null: not a list.
 */
export function sanitizeRuns(value: unknown, choose = false): LiveRunWire[] | null {
    if (!Array.isArray(value)) return null;
    const out: LiveRunWire[] = [];
    for (const item of value.slice(0, MAX_ITEMS)) {
        if (out.length >= MAX_RUNS) break;
        const r = asRecord(item);
        const id = researchRunRef(r?.id);
        const agent = researchAgentRef(r?.agent);
        if (!r || !id || !agent || out.some(x => x.id === id) || r.state === 'ended') continue;
        const research = r.research === null || r.research === undefined ? null : researchDirectionRef(r.research);
        if (research === null && r.research !== null && r.research !== undefined) continue;
        const state = typeof r.state === 'string' && RUN_WIRE_STATES.includes(r.state) ? r.state as LiveRunWireState : 'working';
        const since = cleanText(r.since, 40);
        const p = state === 'paused' ? asRecord(r.paused) : null;
        const until = p ? cleanText(p.until, 40) : '';
        const pausedSince = p ? cleanText(p.since, 40) : '';
        const model = cleanText(r.model, 40);
        const session = researchSessionRef(r.session);
        const task = researchTaskRef(r.task);
        const lastStep = cleanText(r.lastStep, 200);
        const sessions = asCount(r.sessions);
        const stop = r.stop === 'stop' || r.stop === 'finish' ? r.stop : null;
        const taskText = cleanText(r.taskText, 200);
        out.push({
            id, research, agent, agentName: cleanText(r.agentName, 80) || agent, ...(model ? { model } : {}),
            ...(choose ? runChoiceSaid(r) : {}),
            since: Number.isFinite(Date.parse(since)) ? since : '', state,
            ...(state === 'paused' ? { paused: {
                until: Number.isFinite(Date.parse(until)) ? until : '', reason: p ? cleanText(p.reason, 200) : '',
                ...(Number.isFinite(Date.parse(pausedSince)) ? { since: pausedSince } : {}),
            } } : {}),
            ...(session ? { session } : {}), ...(task ? { task } : {}), ...(lastStep ? { lastStep } : {}),
            ...(sessions !== null ? { sessions } : {}), ...(stop ? { stop } : {}), ...(taskText ? { taskText } : {}),
        });
    }
    return out;
}

/** A run's model as a person reads it, its effort and whether it started with a one-off choice (`run.choose`, spec 181). */
function runChoiceSaid(r: Record<string, unknown>): Pick<LiveRunWire, 'model' | 'modelName' | 'effort' | 'chosen'> {
    // The model's label: as said, else its id (the label is what tells a run of a research that takes the choice).
    const modelName = cleanText(r.modelName, 60) || (typeof r.model === 'string' ? cleanText(r.model, 40) : '');
    const effort = effortId(r.effort);
    // A model `''` said: the agent's own (the run's label says "as the agent is set").
    return { ...(r.model === '' ? { model: '' } : {}), ...(modelName ? { modelName } : {}), ...(effort !== null ? { effort } : {}), ...(r.chosen === true ? { chosen: true as const } : {}) };
}

/**
 * `/status.runsEnded` (spec 126 U10): a run needs a valid id (each once), an agent's id, a valid end time and,
 * when it names one, a valid direction; at most 20. An unknown `why` is null (shown without a reason).
 */
export function sanitizeRunsEnded(value: unknown, choose = false): LiveRunEnded[] | null {
    if (!Array.isArray(value)) return null;
    const out: LiveRunEnded[] = [];
    for (const item of value.slice(0, MAX_ITEMS)) {
        if (out.length >= MAX_RUNS) break;
        const r = asRecord(item);
        const id = researchRunRef(r?.id);
        const agent = researchAgentRef(r?.agent);
        const ended = cleanText(r?.ended, 40);
        if (!r || !id || !agent || !Number.isFinite(Date.parse(ended)) || out.some(x => x.id === id)) continue;
        const research = r.research === null || r.research === undefined ? null : researchDirectionRef(r.research);
        if (research === null && r.research !== null && r.research !== undefined) continue;
        const since = cleanText(r.since, 40);
        out.push({
            id, research, agent, since: Number.isFinite(Date.parse(since)) ? since : '', ended,
            why: typeof r.why === 'string' && RUN_ENDED_WHYS.includes(r.why) ? r.why as RunEndedWhy : null,
            ...(choose && modelId(r.model) !== null ? { model: r.model as string } : {}),
            ...(choose && effortId(r.effort) !== null ? { effort: r.effort as string } : {}),
        });
    }
    return out;
}

/** `/status.limits`: `maxRuns` 1–99 (else null), `running` a count (0 when not said), `cap` ≥ `maxRuns` when said. */
export function sanitizeRunLimits(value: unknown): LiveRunLimits | null {
    const r = asRecord(value);
    const max = asCount(r?.maxRuns);
    if (!r || max === null || max < 1 || max > MAX_RUN_LIMIT || r.maxRuns !== max) return null;
    const cap = asCount(r.cap);
    return {
        maxRuns: max, running: asCount(r.running) ?? 0,
        ...(cap !== null && cap === r.cap && cap >= max && cap <= MAX_RUN_LIMIT ? { cap } : {}),
    };
}

/** `/status.agents`: agents with a valid id (each once), a name (else the id), the first `default` only; null: not a list. */
export function sanitizeAgents(value: unknown): LiveAgent[] | null {
    if (!Array.isArray(value)) return null;
    const out: LiveAgent[] = [];
    for (const item of value.slice(0, MAX_ITEMS)) {
        if (out.length >= 20) break;
        const r = asRecord(item);
        const id = researchAgentRef(r?.id);
        if (!r || !id || out.some(a => a.id === id)) continue;
        const first = r.default === true && !out.some(a => a.default);
        out.push({ id, name: cleanText(r.name, 80) || id, ...(first ? { default: true as const } : {}) });
    }
    return out;
}

/** An ISO time, or '' (missing or not a time). */
function isoTime(v: unknown): string {
    const t = cleanText(v, 40);
    return t && Number.isFinite(Date.parse(t)) ? t : '';
}

const HOLD_BYS: readonly string[] = ['run', 'chat', 'agent'];

/** `working[].hold` (and the shared part of `queue[].heldBy`), or null when a field is missing or wrong. Untrusted input. */
export function sanitizeHold(value: unknown): WorkHold | null {
    const r = asRecord(value);
    if (!r || typeof r.by !== 'string' || !HOLD_BYS.includes(r.by)) return null;
    const since = isoTime(r.since);
    const beat = isoTime(r.beat);
    if (!since || !beat) return null;
    const until = isoTime(r.until);
    return { by: r.by as HoldBy, since, beat, ...(until ? { until } : {}) };
}

/** `working[].waits`, or null. Untrusted input. */
export function sanitizeWaits(value: unknown): { archive: string; since: string; until: string } | null {
    const r = asRecord(value);
    const archive = r ? cleanText(r.archive, 120) : '';
    const since = r ? isoTime(r.since) : '';
    const until = r ? isoTime(r.until) : '';
    return archive && since && until ? { archive, since, until } : null;
}

/** `queue[].heldBy`, or null. Untrusted input. */
export function sanitizeHeldBy(value: unknown): QueueHeldBy | null {
    const hold = sanitizeHold(value);
    const r = asRecord(value);
    const session = researchSessionRef(r?.session);
    const who = cleanText(r?.who, 80);
    return hold && session && who ? { session, who, ...hold } : null;
}

const ARCHIVE_HELD_BYS: readonly string[] = ['run', 'chat', 'agent', 'fetch', 'waiting'];

/** `queue[].archiveHeld`, or null. Untrusted input. */
export function sanitizeArchiveHeld(value: unknown): QueueArchiveHeld | null {
    const r = asRecord(value);
    if (!r || typeof r.by !== 'string' || !ARCHIVE_HELD_BYS.includes(r.by) || typeof r.own !== 'boolean') return null;
    const site = cleanText(r.site, 120);
    const until = isoTime(r.until);
    if (!site || !until) return null;
    // The session: only one of this research's own.
    const session = r.own ? researchSessionRef(r.session) : null;
    const since = r.by === 'waiting' ? '' : isoTime(r.since);
    const beat = r.by === 'waiting' ? '' : isoTime(r.beat);
    return {
        site, until, own: r.own, by: r.by as QueueArchiveHeld['by'],
        ...(session ? { session } : {}), ...(since ? { since } : {}), ...(beat ? { beat } : {}),
    };
}

/** Longest `later.says` kept: it names the book with its whole title, and the cause stands after it. */
const MAX_LATER_SAYS = 800;

/** `queue[].later`, or null without a valid time; its other fields each only when valid. Untrusted input. */
export function sanitizeQueueLater(value: unknown): QueueLater | null {
    const r = asRecord(value);
    const at = r ? isoTime(r.at) : '';
    if (!r || !at) return null;
    const tries = asCount(r.tries);
    const since = isoTime(r.since);
    const recordset = researchBookRef(r.recordset);
    const images = cleanText(r.images, 200);
    const says = cleanText(r.says, MAX_LATER_SAYS);
    return {
        at, ...(tries ? { tries: Math.min(tries, 10_000) } : {}), ...(since ? { since } : {}),
        ...(recordset ? { recordset } : {}), ...(images ? { images } : {}), ...(says ? { says } : {}),
    };
}

const TASK_KINDS: readonly WaitingTaskKind[] = ['takeover', 'check', 'images', 'letter', 'family', 'web', 'handed', 'other'];

/**
 * Longest "on" kept with a waiting item: an archive's terms, or the whole
 * instruction of a manual step (archive, book, year, where to save, what is
 * enough; commonly 300-500 characters). Only an extreme text is cut.
 */
const MAX_WAITING_ON = 1500;
/** Most waiting items taken (a research may wait on many; other lists keep MAX_ITEMS). */
export const MAX_WAITING = 200;

/** An http(s) address, or null. Untrusted input. */
export function webUrl(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const v = value.trim();
    // eslint-disable-next-line no-control-regex
    if (!v || v.length > 2000 || /[\s\u0000-\u001f\u007f]/.test(v)) return null;
    try {
        const u = new URL(v);
        return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
    } catch {
        return null;
    }
}

/** A query's text in the research: a relative `notes/….md` path, no `..`. */
export function waitingNote(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const v = value.trim();
    return v.length <= 200 && /^notes\/[^\s\\]+\.md$/.test(v) && !v.split('/').some(part => part === '..' || part === '.' || part === '')
        ? v : null;
}

/** An image number of a book (1–999999), or null. */
export function imageNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_IMAGE_NUMBER ? value : null;
}

/** Image numbers: valid ones only, each once, ascending, at most `max`. */
export function imageNumbers(value: unknown, max = MAX_INBOX_MISSING): number[] {
    if (!Array.isArray(value)) return [];
    const seen = new Set<number>();
    for (const v of value.slice(0, 1000)) {
        const n = imageNumber(v);
        if (n !== null) seen.add(n);
    }
    return [...seen].sort((a, b) => a - b).slice(0, max);
}

/**
 * A task's `inbox` (a waiting item's, or a task image's answer). Untrusted:
 * without a count of what is there it is none; `want` 0 or absent = not
 * known; anything else wrong is dropped, the rest stays.
 */
export function sanitizeWaitingInbox(value: unknown): WaitingInbox | null {
    const r = asRecord(value);
    const have = r ? asCount(r.have) : null;
    if (!r || have === null) return null;
    const out: WaitingInbox = { have, dir: cleanText(r.dir, 200) };
    const want = asCount(r.want);
    if (want !== null && want > 0 && want <= MAX_IMAGE_NUMBER) out.want = want;
    if (Array.isArray(r.missing)) out.missing = imageNumbers(r.missing);
    const book = cleanText(r.book, 120);
    if (book) out.book = book;
    const images = cleanText(r.images, 120);
    if (images) out.images = images;
    if (typeof r.recordset === 'string' && /^B\d{4,9}$/.test(r.recordset)) out.recordset = r.recordset;
    const folder = cleanText(r.folder, 200);
    if (folder) out.folder = folder;
    const lying = asCount(r.lying);
    if (lying !== null) out.lying = lying;
    const next = imageNumber(r.next);
    if (next !== null && out.want === undefined) out.next = next;
    return out;
}

/** To whom and since when a task is handed over, as an item (`handed`) or a refusal's `params` say it. */
export function sanitizeTaskHanded(value: unknown): TaskHanded {
    const r = asRecord(value);
    return { to: cleanText(r?.to, 120), since: importAskDay(r?.since) };
}

/** The fields of a `waiting.groups` research. Untrusted input: anything wrong is dropped, the item stays. */
function waitingGroupFields(r: Record<string, unknown>, kind: LiveWaiting['kind']): Partial<LiveWaiting> {
    const out: Partial<LiveWaiting> = {};
    const said = typeof r.section === 'string' && (WAITING_SECTIONS as readonly string[]).includes(r.section) ? r.section as WaitingSection : null;
    // An unknown kind goes under "Other", whatever section it names.
    out.section = kind === 'other' ? 'other' : said ?? KIND_SECTION[typeof r.kind === 'string' ? r.kind : ''] ?? 'other';
    const g = asRecord(r.group);
    const key = g ? cleanText(g.key, 200) : '';
    const name = g ? cleanText(g.name, MAX_NAME) : '';
    if (g && key && name) {
        const gk = typeof g.kind === 'string' && (WAITING_GROUP_KINDS as readonly string[]).includes(g.kind) ? g.kind as WaitingGroupKind : 'other';
        const gUrl = webUrl(g.url);
        out.group = { key, name, kind: gk, ...(gUrl ? { url: gUrl } : {}) };
    }
    if (r.phase === 'sent') {
        out.phase = 'sent';
        const sentAt = cleanText(r.sentAt, 40);
        if (Number.isFinite(Date.parse(sentAt))) out.sentAt = sentAt;
        const sentDay = importAskDay(r.sentDay);
        if (sentDay) out.sentDay = sentDay;
    }
    if (kind === 'handed') {
        // Handed over: with someone else, nothing to do here — until 30 days pass without a result (spec 201: `remind`;
        // the research keeps the phase `sent` for older apps).
        if (asRecord(r.handed)?.remind === true) delete out.phase;
        else out.phase = 'sent';
        out.handed = { ...sanitizeTaskHanded(r.handed), results: asCount(asRecord(r.handed)?.results) ?? 0 };
    }
    const order = asCount(r.order);
    if (order !== null) out.order = order;
    if (typeof r.priority === 'number' && Number.isInteger(r.priority) && r.priority >= 1 && r.priority <= 5) out.priority = r.priority;
    const url = webUrl(r.url);
    if (url) out.url = url;
    const note = waitingNote(r.note);
    if (note) out.note = note;
    const to = cleanText(r.to, 120);
    if (to) out.to = to;
    // A task by hand (`waiting.detail`): where to look and when it is done, whole (each within its bounds).
    if (Array.isArray(r.where)) {
        const where = (r.where as unknown[]).slice(0, 30).map(v => cleanText(v, 500)).filter(Boolean);
        if (where.length) out.where = where;
    }
    const doneWhen = cleanText(r.doneWhen, 1000);
    if (doneWhen) out.doneWhen = doneWhen;
    const inbox = sanitizeWaitingInbox(r.inbox);
    if (inbox) out.inbox = inbox;
    // Only the known actions, in their own order; an empty list stays (it offers none).
    if (Array.isArray(r.actions)) {
        const said = r.actions as unknown[];
        out.actions = WAITING_ACTIONS.filter(a => said.includes(a));
    }
    return out;
}

function placeForm(value: unknown): WaitingPlaceForm | null {
    const r = asRecord(value);
    const place = r ? cleanText(r.place, 200) : '';
    if (!r || !place) return null;
    const house = cleanText(r.house, 80);
    return house ? { place, house } : { place };
}

/**
 * Whom and when a place question is about (1219): `persons` (a count, or the REFNs), `years` (one year, or the
 * first and last). Untrusted: anything wrong is left out (an older research sends neither).
 */
function placeAbout(r: Record<string, unknown>): Partial<LiveWaiting> {
    const out: Partial<LiveWaiting> = {};
    const n = Array.isArray(r.persons) ? waitingPersonIds(r.persons)?.length ?? null : asCount(r.persons);
    if (n !== null && n > 0 && n <= 1_000_000) out.persons = n;
    const year = (v: unknown): number | null => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 2200 ? v : null;
    const ys = Array.isArray(r.years) ? r.years.slice(0, 3).map(year) : [year(r.years)];
    const a = ys[0] ?? null, b = ys.length > 1 ? ys[1] ?? null : a;
    if (a !== null && b !== null && (ys.length <= 2) && a <= b) out.years = [a, b];
    return out;
}

/**
 * The fields of a place question (kind 'place'), or null when it is not a
 * valid one (no record id, an unknown question, nothing to answer with):
 * the item is then read as any other.
 */
export function waitingPlaceFields(r: Record<string, unknown>): Partial<LiveWaiting> | null {
    const place = isPlaceRecordId(r.place) ? r.place : isPlaceRecordId(r.id) ? r.id as string : null;
    const question = typeof r.question === 'string' && PLACE_QUESTIONS.includes(r.question) ? r.question as WaitingPlaceQuestion : null;
    if (!place || !question) return null;
    const forms = (Array.isArray(r.forms) ? r.forms : []).slice(0, 50).map(f => cleanText(f, 200)).filter(Boolean);
    const out: Partial<LiveWaiting> = { kind: 'place', place, question, forms: [...new Set(forms)], ...placeAbout(r) };
    if (question === 'form') {
        const c = asRecord(r.change);
        const from = c ? placeForm(c.from) : null;
        const to = c ? placeForm(c.to) : null;
        const facts = c ? asCount(c.facts) : null;
        if (!from || !to || facts === null) return null;
        out.change = { from, to, facts };
        return out;
    }
    const seen = new Set<string>();
    const candidates: WaitingPlaceCandidate[] = [];
    for (const raw of Array.isArray(r.candidates) ? r.candidates.slice(0, 10) : []) {
        const c = asRecord(raw);
        const id = c && typeof c.id === 'string' && /^c[1-3]$/.test(c.id) ? c.id as WaitingPlaceCandidate['id'] : null;
        const name = c ? cleanText(c.name, 200) : '';
        const at = c ? cleanCoords(c.lat, c.lon) : undefined;
        if (!c || !id || !name || !at || seen.has(id)) continue;
        seen.add(id);
        const cand: WaitingPlaceCandidate = { id, name, ...at };
        const district = cleanText(c.district, MAX_NAME);
        if (district) cand.district = district;
        const country = cleanText(c.country, MAX_NAME);
        if (country) cand.country = country;
        const why = cleanText(c.why, 600);
        if (why) cand.why = why;
        const s = asRecord(c.source);
        const title = s ? cleanText(s.title, 300) : '';
        if (title) {
            const url = webUrl(s!.url);
            cand.source = url ? { title, url } : { title };
        }
        candidates.push(cand);
        if (candidates.length >= 3) break;
    }
    if (candidates.length) out.candidates = candidates;
    if (question === 'conflict') {
        const cur = asRecord(r.current);
        const at = cur ? cleanCoords(cur.lat, cur.lon) : undefined;
        if (!cur || !at) return null;
        const label = cleanText(cur.label, 300);
        out.current = label ? { ...at, label } : at;
        if (r.by === 'research' || r.by === 'person' || r.by === 'adopted') out.by = r.by;
    } else if (!candidates.length) {
        return null;
    }
    return out;
}

/**
 * The `waiting` list of the status. Untrusted input. `groups`: the research
 * announces `waiting.groups` (kind, section, group, phase … are read only then).
 * A place question (kind 'place') is read with or without them.
 */
/** A task's people (`persons`, spec 150; kept on this device as `personIds`): valid REFNs only, once each, at most 50; none valid: null. */
function waitingPersonIds(value: unknown): string[] | null {
    if (!Array.isArray(value)) return null;
    const out: string[] = [];
    for (const v of value.slice(0, 200)) {
        const ref = researchPersonRef(v);
        if (ref && !out.includes(ref)) out.push(ref);
        if (out.length >= 50) break;
    }
    return out.length ? out : null;
}

export function sanitizeWaiting(value: unknown, groups = false, branches = false, audit = false, gain = false, retry = false,
    imports = false, takeBack = false, moves = false, deleted = false, missing = false, offLine = false, handover = false): LiveWaiting[] {
    if (!Array.isArray(value)) return [];
    const out: LiveWaiting[] = [];
    for (const item of value.slice(0, MAX_WAITING)) {
        const r = asRecord(item);
        if (!r) continue;
        // A question about a send (`waiting.import`): only from a research that announces it, only a well-formed one.
        if (r.kind === 'import') {
            const ask = imports ? waitingImportItem(r) : null;
            if (ask) out.push(ask);
            continue;
        }
        // What a result of a task handed over left (`task.handover`): the same.
        if (r.kind === 'same' || r.kind === 'result-left') {
            const ask = handover ? waitingHandoverItem(r) : null;
            if (ask) out.push(ask);
            continue;
        }
        // Things deleted here earlier (`waiting.deleted`): the same, one for the whole research.
        if (r.kind === 'deleted') {
            const ask = deleted && !out.some(w => w.kind === 'deleted') ? waitingDeletedItem(r) : null;
            if (ask) out.push(ask);
            continue;
        }
        // People missing from the last file sent (`waiting.missing`): the same, only one waits at a time.
        if (r.kind === 'missing') {
            const ask = missing && !out.some(w => w.kind === 'missing') ? waitingMissingItem(r) : null;
            if (ask) out.push(ask);
            continue;
        }
        const what = cleanText(r.what);
        if (!what) continue;
        const person = researchPersonRef(r.person);
        const research = researchDirectionRef(r.research);
        // A story names whose it is; without the person it is just a line.
        const story = r.kind === 'story' && person;
        const partner = story ? researchPersonRef(r.partner) : null;
        // A house's story (spec 145 T4): no person, the house's record as its id and its key.
        const houseStory = r.kind === 'story' && !person && typeof r.id === 'string' && /^A\d{1,9}$/.test(r.id)
            && typeof r.house === 'string' && r.house.includes('|') && r.house.length <= 400 && r.house === r.house.trim() ? r.house : null;
        // A person's task of a house (spec 145 T31 §3.5, the research's `houseDo: "locate"`): the house's key as a story's.
        const houseTask = !houseStory && r.houseDo === 'locate' && typeof r.house === 'string' && r.house.includes('|')
            && r.house.length <= 400 && r.house === r.house.trim() ? r.house : null;
        // An archive's question names its host; without a valid one it is just a line. Its id is
        // made of the host (a full one fits, two archives never share it) and its terms stay whole.
        const host = !story && r.kind === 'permission' ? researchArchiveHost(r.host) : null;
        // A newer research names every item's kind; an unknown one is "other".
        const task: WaitingTaskKind | null = !groups || story || host || r.kind === 'story' || r.kind === 'permission' ? null
            : TASK_KINDS.includes(r.kind as WaitingTaskKind) ? r.kind as WaitingTaskKind : 'other';
        const placeQ = !story && !host && r.kind === 'place' ? waitingPlaceFields(r) : null;
        // A growing branch (`offLine.branches`): it names the branch; without a valid one it is just a line.
        const branch = branches && r.kind === 'branch' ? researchBranchRef(r.branch) : null;
        // A hypothesis to decide (spec 074, V13): it names the hypothesis by its id; without a valid one it is "other".
        const hypo = groups && !story && !host && r.kind === 'hypothesis' ? researchHypothesisRef(r.id) : null;
        // A conflict to decide (spec 174 U4): it names the conflict by its id; without a valid one it is "other".
        const conflict = groups && !story && !host && r.kind === 'conflict' ? researchConflictRef(r.id) : null;
        // A child's move after a hypothesis (spec 194 U4 V6, `hypothesis.move`): its id, the person and the families;
        // without the feature, or one of them not valid, it stays what an older app made of it ("other").
        // A child an agent's decision moved itself (spec 194 K5.1): the same fields, said with Undo.
        const moved = groups && moves && r.kind === 'moved' && isWaitingMovedId(r.id) && person ? sanitizeWaitingMove(asRecord(r.move) ?? r) : null;
        const move = moved ?? (groups && moves && r.kind === 'move' && isWaitingMoveId(r.id) && person ? sanitizeWaitingMove(asRecord(r.move) ?? r) : null);
        const kind: LiveWaiting['kind'] = story ? 'story' : houseStory ? 'houseStory' : host ? 'permission' : placeQ ? 'place' : branch ? 'branch' : hypo ? 'hypothesis'
            : conflict ? 'conflict' : moved ? 'moved' : move ? 'move' : task ?? undefined;
        const personIds = !story && !houseStory && !host && !placeQ && !branch && !hypo && !conflict && !move ? waitingPersonIds(Array.isArray(r.persons) ? r.persons : r.personIds) : null;
        out.push({
            id: host ? `permission:${host}` : cleanText(r.id, 40), what, on: cleanText(r.on, MAX_WAITING_ON), at: cleanText(r.at ?? r.since, 40),
            ...(person ? { person } : {}), ...(research ? { research } : {}), ...(personIds ? { personIds } : {}),
            ...(story ? { kind: 'story' as const } : {}), ...(partner && partner !== person ? { partner } : {}),
            ...(houseStory ? { kind: 'houseStory' as const, house: houseStory } : {}),
            ...(houseTask ? { house: houseTask, houseDo: 'locate' as const } : {}),
            ...(host ? { kind: 'permission' as const, host } : {}),
            ...(task && !placeQ && !branch && !hypo && !conflict && !move ? { kind: task } : {}),
            ...(move ? { kind: moved ? 'moved' as const : 'move' as const, move } : {}),
            ...(hypo ? { kind: 'hypothesis' as const, ...waitingHypothesisFields(r) } : {}),
            ...(conflict ? { kind: 'conflict' as const, ...waitingConflictFields(r) } : {}),
            ...(placeQ ?? {}),
            ...(branch ? { kind: 'branch' as const, branch, tasks: asCount(r.tasks) ?? 0, persons: asCount(r.persons ?? r.newPersons) ?? 0 } : {}),
            ...(groups ? waitingGroupFields(r, kind) : {}),
            ...(researchBookRef(r.book) ? { book: researchBookRef(r.book)! } : {}),
            ...(audit ? waitingAuditField(r) : {}),
            ...(gain ? waitingGainField(r) : {}),
            ...(retry ? waitingRetryField(r) : {}),
            ...waitingByHandField(r),
            ...(takeBack ? waitingTakeBackField(r) : {}),
            ...(r.kind === 'transcript' ? waitingProposalSource(r) : {}),
            // A growing branch's question names its branch in its own sense; a decision of no task has nothing to say here.
            ...(offLine && r.kind !== 'branch' && !story && !houseStory && !host && !placeQ && !hypo && !conflict && !move ? waitingLineFields(r) : {}),
        });
    }
    return out;
}

/** Where a waiting item's task stands beside the directions (`waiting.offLine`); a hand-set place ("own") says nothing here. */
function waitingLineFields(r: Record<string, unknown>): Pick<LiveWaiting, 'offLine' | 'helps' | 'branch' | 'why'> {
    const off = r.offLine === 'occasional' || r.offLine === 'last' || r.offLine === 'never' ? r.offLine : null;
    const helps = typeof r.helps === 'string' && HELPS_BY.includes(r.helps) ? r.helps as QueueHelpsBy : null;
    const branch = researchBranchRef(r.branch);
    const why = sanitizeQueueWhy(r.why);
    return {
        ...(off ? { offLine: off } : {}), ...(helps ? { helps } : {}), ...(branch ? { branch } : {}),
        ...(why && why.kind !== 'own' ? { why } : {}),
    };
}

/** `/status.waitingCounts`, or null when it is not two counts. */
function sanitizeWaitingCounts(value: unknown): LiveWaitingCounts | null {
    const r = asRecord(value);
    const todo = asCount(r?.todo);
    const offLine = asCount(r?.offLine);
    return todo !== null && offLine !== null ? { todo, offLine } : null;
}

/** A transcript proposal's source (S…) of a waiting item (spec 175 K2.1); nothing when it names none. */
function waitingProposalSource(r: Record<string, unknown>): { proposalSource?: string } {
    const p = r.proposal;
    const source = p && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>).source : undefined;
    return typeof source === 'string' && /^S\d{1,9}$/.test(source) ? { proposalSource: source } : {};
}

/** A research's id of an import question ("W-S-I0042"). */
export function isImportAskId(v: unknown): v is string {
    return typeof v === 'string' && /^W-S-I\d{1,9}$/.test(v);
}

/** The people of an import question or its preview: valid REFNs with a name, at most `max`, each once. */
export function waitingImportSamples(value: unknown, max = 3): WaitingImportSample[] {
    const out: WaitingImportSample[] = [];
    for (const raw of Array.isArray(value) ? value.slice(0, 20) : []) {
        const p = asRecord(raw);
        const id = p ? researchPersonRef(p.id) : null;
        const name = p ? cleanText(p.name, MAX_NAME) : '';
        if (!id || !name || out.some(x => x.id === id)) continue;
        out.push({ id, name });
        if (out.length >= max) break;
    }
    return out;
}

/** A day "YYYY-MM-DD" that is a real date, else ''. */
export function importAskDay(v: unknown): string {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return '';
    const t = Date.parse(`${v}T12:00:00Z`);
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v ? v : '';
}

/** What a result of a task handed over left to a person (spec 201 §2.12), or null when it is not a valid one; the app says it in its own words. */
function waitingHandoverItem(r: Record<string, unknown>): LiveWaiting | null {
    const a = sanitizeHandoverAsk(r);
    if (!a) return null;
    const at = cleanText(r.at, 40);
    const order = asCount(r.order);
    return {
        id: a.id, what: cleanText(r.what), on: '', at: Number.isFinite(Date.parse(at)) ? at : '', kind: a.kind, section: 'decide', handoverAsk: a,
        ...(a.kind === 'same' && a.person.id ? { person: a.person.id } : {}), ...(order !== null ? { order } : {}),
    };
}

/**
 * An import question of `/status.waiting` (`kind: import`, 1127), or null when it is not a valid one (its id, its
 * input, its count of people): then it is not shown at all. Always a decision, never sent; the research's own
 * sentence (`what`) is kept for the search only — the app says it in its own words. Its day: `day`, else `at`'s.
 */
function waitingImportItem(r: Record<string, unknown>): LiveWaiting | null {
    const id = isImportAskId(r.id) ? r.id : null;
    const input = typeof r.input === 'string' && /^I\d{1,9}$/.test(r.input) ? r.input : null;
    const persons = asCount(r.persons);
    const at = cleanText(r.at, 40);
    const day = importAskDay(r.day) || (Number.isFinite(Date.parse(at)) ? new Date(Date.parse(at)).toISOString().slice(0, 10) : '');
    if (!id || !input || persons === null || persons < 1 || !day) return null;
    const group = asRecord(r.group);
    const key = group ? cleanText(group.key, 200) : '';
    const name = group ? cleanText(group.name, MAX_NAME) : '';
    const order = asCount(r.order);
    return {
        id, what: cleanText(r.what), on: '', at: Number.isFinite(Date.parse(at)) ? at : '', kind: 'import', section: 'decide',
        importAsk: { input, day, persons, samples: waitingImportSamples(r.samples) },
        ...(key && name ? { group: { key, name, kind: 'other' as const } } : {}),
        ...(order !== null ? { order } : {}),
    };
}

/**
 * Things deleted in the app earlier that the research still has (`kind: deleted`), or null when it is not a valid item
 * (its one id, its count). Always a decision, never sent; its sentence is said by the app, the research's searched.
 */
function waitingDeletedItem(r: Record<string, unknown>): LiveWaiting | null {
    const count = asCount(r.count);
    if (r.id !== WAITING_DELETED_ID || count === null || count < 1) return null;
    const at = cleanText(r.at, 40);
    const group = asRecord(r.group);
    const key = group ? cleanText(group.key, 200) : '';
    const name = group ? cleanText(group.name, MAX_NAME) : '';
    const order = asCount(r.order);
    return {
        id: WAITING_DELETED_ID, what: cleanText(r.what), on: '', at: Number.isFinite(Date.parse(at)) ? at : '', kind: 'deleted', section: 'decide',
        deletedAsk: { count },
        ...(key && name ? { group: { key, name, kind: 'other' as const } } : {}),
        ...(order !== null ? { order } : {}),
    };
}

/** A research's id of a question about the people missing from a file sent ("W-N-I0123"). */
export function isMissingAskId(v: unknown): v is string {
    return typeof v === 'string' && /^W-N-I\d{1,9}$/.test(v);
}

/**
 * The people missing from the last file sent (`kind: missing`, 1224), or null when it is not a valid item (its id, its
 * input, its counts). Always a decision, never sent; the app says it in its own words, the research's are searched.
 */
function waitingMissingItem(r: Record<string, unknown>): LiveWaiting | null {
    const id = isMissingAskId(r.id) ? r.id : null;
    const input = typeof r.input === 'string' && /^I\d{1,9}$/.test(r.input) ? r.input : id?.slice(4) ?? '';
    const count = asCount(r.count), of = asCount(r.of);
    if (!id || count === null || count < 1 || of === null || of < count) return null;
    const at = cleanText(r.at, 40);
    const day = importAskDay(r.day) || (Number.isFinite(Date.parse(at)) ? new Date(Date.parse(at)).toISOString().slice(0, 10) : '');
    const group = asRecord(r.group);
    const key = group ? cleanText(group.key, 200) : '';
    const name = group ? cleanText(group.name, MAX_NAME) : '';
    const order = asCount(r.order);
    return {
        id, what: cleanText(r.what), on: '', at: Number.isFinite(Date.parse(at)) ? at : '', kind: 'missing', section: 'decide',
        missingAsk: { input, day, count, of, samples: waitingImportSamples(r.samples) },
        ...(key && name ? { group: { key, name, kind: 'other' as const } } : {}),
        ...(order !== null ? { order } : {}),
    };
}

/** An item's gain (`waiting.gain`, spec 105 K4.1): only a well-formed one with a positive score. */
function waitingGainField(r: Record<string, unknown>): Partial<LiveWaiting> {
    const gain = sanitizeWaitingGain(r.gain);
    return gain ? { gain } : {};
}

/** Whether a task can go back to the agent (`waiting.retry`, spec 089): only at a task ("T…"), only a well-formed one. */
function waitingRetryField(r: Record<string, unknown>): Partial<LiveWaiting> {
    if (!researchTaskRef(r.id)) return {};
    const retry = sanitizeWaitingRetry(r.retry);
    return retry ? { retry } : {};
}

/** Why a task is a person's (`waiting.byHand`): only at a task ("T…"), only in a word this version knows. */
function waitingByHandField(r: Record<string, unknown>): Partial<LiveWaiting> {
    const byHand = researchTaskRef(r.id) ? sanitizeByHand(r.byHand) : undefined;
    return byHand ? { byHand } : {};
}

/** What a task asks to take back (`task.takeBack`): its `wait`, only at a task ("T…"), only a well-formed one. */
function waitingTakeBackField(r: Record<string, unknown>): Partial<LiveWaiting> {
    if (!researchTaskRef(r.id)) return {};
    const takeBack = sanitizeWaitingTakeBack(r.wait);
    return takeBack ? { takeBack } : {};
}

/** A task's finding (`tasks.audit`, spec 109): only at a task ("T…"), only a well-formed one. */
function waitingAuditField(r: Record<string, unknown>): Partial<LiveWaiting> {
    if (!researchTaskRef(r.id)) return {};
    const audit = sanitizeWaitingAudit(r.audit);
    return audit ? { audit } : {};
}

/** A hypothesis item's own fields (V13): the agent's proposal (a version's letter or 'none') and `pick`. Anything else is dropped. */
function waitingHypothesisFields(r: Record<string, unknown>): Partial<LiveWaiting> {
    const out: Partial<LiveWaiting> = {};
    if (typeof r.proposal === 'string' && (r.proposal === 'none' || /^[A-Z]{1,3}$/.test(r.proposal))) out.proposal = r.proposal;
    if (r.pick === true) out.pick = true;
    return out;
}

const WAITING_CONFLICT_FACTS: readonly string[] = ['value', 'NAME', 'SEX', 'NPFX', 'NSFX', 'FAMC', 'PERSON'];
const sideEffectOf = (v: unknown): 'keep' | 'remove' | null => v === 'keep' || v === 'remove' ? v : null;

/**
 * A conflict item's own fields (spec 174 U4): decidable by side (`take: true`) with a fact the app knows; for PERSON
 * and for something deleted in the app (`gone`) the sides' effects, only when one keeps and the other removes.
 * Anything else: none (decided in the terminal).
 */
export function waitingConflictFields(r: Record<string, unknown>): Partial<LiveWaiting> {
    // A conflict of the sources (spec 177 V6): its number of claims, never a side to take.
    if (r.take !== true && typeof r.claims === 'number' && Number.isInteger(r.claims) && r.claims >= 2 && r.claims <= 99) return { claims: r.claims };
    if (r.take !== true || typeof r.fact !== 'string' || !WAITING_CONFLICT_FACTS.includes(r.fact)) return {};
    const s = asRecord(r.sides);
    const user = sideEffectOf(s?.user);
    const research = sideEffectOf(s?.research);
    const gone = goneWhatOf(r.gone);
    const sides = (r.fact === 'PERSON' || gone) && user && research && user !== research ? { user, research } : null;
    // A person removed on one side is told only with what each side does to them.
    if ((r.fact === 'PERSON' || gone) && !sides) return {};
    const person = r.fact === 'PERSON' ? waitingConflictPerson(r) : {};
    const v = asRecord(r.values);
    const vu = cleanText(v?.user, 200);
    const vr = cleanText(v?.research, 200);
    return { conflict: { take: true, fact: r.fact, ...(gone ? { gone } : {}), ...(r.older === true ? { older: true as const } : {}), ...(sides ? { sides } : {}), ...person, ...((gone || r.older === true ? vu || vr : vu && vr) ? { values: { user: vu, research: vr } } : {}), ...conflictProposal(r.proposal) } };
}

/** The agent's proposal at a conflict that came with a result; without a reason it is none. */
function conflictProposal(value: unknown): Pick<WaitingConflict, 'proposal'> {
    const p = asRecord(value);
    const take = p?.choice === 'now' ? 'user' : p?.choice === 'proposed' ? 'research' : p?.choice === 'later' ? 'later' : null;
    const reason = cleanText(p?.reason, 600);
    return take && reason ? { proposal: { take, reason } } : {};
}

/** A PERSON conflict's person as the research says them (spec 175): name, year born, the deleting send. */
function waitingConflictPerson(r: Record<string, unknown>): Pick<WaitingConflict, 'name' | 'born' | 'sent'> {
    const name = cleanText(r.name, 120);
    const born = typeof r.born === 'string' || typeof r.born === 'number' ? String(r.born).trim().match(/^\d{3,4}$/)?.[0] : undefined;
    const sent = typeof r.sent === 'string' && /^I\d{1,9}$/.test(r.sent) ? r.sent : undefined;
    return { ...(name ? { name } : {}), ...(born ? { born } : {}), ...(sent ? { sent } : {}) };
}

/** Most queue items taken from the status. */
const MAX_QUEUE = 20;

/** The `queue` list of the status. Untrusted input: bad items are dropped. */
export function sanitizeQueue(value: unknown, offLine = false, branches = false, max = MAX_QUEUE, ownPlace = branches,
    holds: HoldsSaid = NO_HOLDS): LiveQueueItem[] {
    if (!Array.isArray(value)) return [];
    const out: LiveQueueItem[] = [];
    for (const item of value) {
        if (out.length >= max) break;
        const r = asRecord(item);
        const id = researchTaskRef(r?.id);
        const text = cleanText(r?.text);
        if (!r || !id || !text) continue;
        const state = r.state === 'parked' ? 'parked' : r.state === 'next' ? 'next' : null;
        const person = researchPersonRef(r.person);
        const research = researchDirectionRef(r.research);
        // When work outside the lines comes, and how a task helps a line: only from a research that says so.
        const off = offLine && (r.offLine === 'last' || r.offLine === 'never' || (branches && r.offLine === 'occasional')) ? r.offLine : null;
        const helps = offLine && (r.helps === 'question' || r.helps === 'joins' || r.helps === 'agent') ? r.helps : null;
        // The branch and the reason: only from a research with branches outside the directions.
        const branch = branches ? researchBranchRef(r.branch) : null;
        // Its own place: from a research with branches, or one whose "Do next" is offered without them (`queue.next`).
        const own = ownPlace && (r.own === 'next' || r.own === 'last') ? r.own : null;
        const why = branches ? sanitizeQueueWhy(r.why) : null;
        // Its place in the whole queue: tasks up next only (one set aside has none).
        const pos = state === 'next' && typeof r.pos === 'number' && Number.isInteger(r.pos) && r.pos >= 1 && r.pos <= 10_000_000 ? r.pos : null;
        // What it makes (a story, history): only the kinds known here.
        const kind = r.kind === 'story' || r.kind === 'history' ? r.kind : null;
        const taskKind = queueTaskKindOf(r.taskKind);
        // The house of a task of a house (spec 030 §14): its key "<town>|<number>"; a town's frame has none.
        const house = taskKind === 'house' ? queueHouseKey(r.house) : null;
        // The book of the task (spec 105): only a valid id.
        const book = researchBookRef(r.book);
        const sameBook = researchBookRef(r.sameBook);
        // The run that takes it (spec 126 U10): only a task up next; an older research sends none.
        const run = state === 'next' ? researchRunRef(r.run) : null;
        // Who holds it, or the archive it waits for (spec 127): only from a research that says them, never both.
        const heldBy = holds.task ? sanitizeHeldBy(r.heldBy) : null;
        const archiveHeld = !heldBy && holds.archive ? sanitizeArchiveHeld(r.archiveHeld) : null;
        // Images tried again later by itself (research 1.49): only a task set aside.
        const later = state === 'parked' ? sanitizeQueueLater(r.later) : null;
        // What a task of history is about (spec 171 O5): only a valid region, place or the mapping.
        const history = parseHistoryTaskLink(r.history);
        // The person's own instruction (spec 173): its whole text as the research keeps it.
        const instruction = sanitizeQueueInstruction(r.instruction);
        // The person's answer waiting for the agent (spec 185): only from a research that says it (`waiting.answer.edit`).
        const answered = holds.answered ? liveAnswered(r.answered) : null;
        // Marked to look at again (spec 194 U4): only from a research that says it (`task.review`), at least one change.
        const reviewCount = holds.review ? asCount(asRecord(r.review)?.count) : null;
        if (state) out.push({
            id, text, state, ...(person ? { person } : {}), ...(research ? { research } : {}),
            ...(off ? { offLine: off } : {}), ...(helps ? { helps } : {}),
            ...(branch ? { branch } : {}), ...(own ? { own } : {}), ...(why ? { why } : {}), ...(pos ? { pos } : {}),
            ...(kind ? { kind } : {}), ...(taskKind ? { taskKind } : {}), ...(house ? { house } : {}), ...(book ? { book } : {}), ...(sameBook ? { sameBook } : {}),
            ...(run ? { run } : {}),
            ...(heldBy ? { heldBy } : {}), ...(archiveHeld ? { archiveHeld } : {}), ...(later ? { later } : {}), ...(history ? { history } : {}),
            ...(instruction ? { instruction } : {}), ...(answered ? { answered } : {}),
            ...(reviewCount ? { review: { count: Math.min(reviewCount, 10_000) } } : {}),
        });
    }
    return out;
}

/** A house's key in a queued task ("belokamen|16"), or null. */
function queueHouseKey(v: unknown): string | null {
    return typeof v === 'string' && /^[^|\s][^|]{0,199}\|[^|]{1,200}$/.test(v) && v === v.trim() ? v : null;
}

const HELPS_BY: readonly string[] = ['question', 'joins', 'agent', 'partner', 'branch'];

/** `queue[].why`: one of its five shapes, or null (unknown kind, a field missing or wrong). */
export function sanitizeQueueWhy(value: unknown): QueueWhy | null {
    const r = asRecord(value);
    if (!r) return null;
    const research = researchDirectionRef(r.research);
    switch (r.kind) {
        case 'own': return r.do === 'next' || r.do === 'last' ? { kind: 'own', do: r.do } : null;
        case 'line': return research ? { kind: 'line', research } : null;
        case 'paused': return research ? { kind: 'paused', research } : null;
        case 'helps':
            return research && typeof r.by === 'string' && HELPS_BY.includes(r.by) ? { kind: 'helps', research, by: r.by as QueueHelpsBy } : null;
        case 'off': {
            if (r.mode !== 'occasional' && r.mode !== 'last' && r.mode !== 'normal') return null;
            const branch = researchBranchRef(r.branch);
            return { kind: 'off', mode: r.mode, ...(branch ? { branch } : {}) };
        }
        default: return null;
    }
}

const BRANCH_RELS: readonly string[] = ['sibling', 'partner', 'child', 'parent', 'other'];
/** Most branches taken from the status. */
const MAX_BRANCHES = 100;

/** One branch of `/status.offLine.branches`, or null when its id, person or mode is wrong. */
export function sanitizeOffLineBranch(value: unknown): OffLineBranch | null {
    const r = asRecord(value);
    const id = researchBranchRef(r?.id);
    const person = researchPersonRef(r?.person);
    const mode = typeof r?.mode === 'string' && ((OFF_LINE_MODES as readonly string[]).includes(r.mode) || r.mode === 'line')
        ? r.mode as OffLineBranch['mode'] : null;
    if (!r || !id || !person || !mode) return null;
    const line = researchDirectionRef(r.line);
    // A branch added to a direction names it; without one it is read as the tree's default.
    if (mode === 'line' && !line) return null;
    const via = asRecord(r.via);
    const viaPerson = via ? researchPersonRef(via.person) : null;
    const nearest = researchDirectionRef(r.nearest);
    const samples: { id: string; text: string }[] = [];
    for (const raw of Array.isArray(r.samples) ? r.samples.slice(0, 5) : []) {
        const sr = asRecord(raw);
        const sid = researchTaskRef(sr?.id);
        const text = cleanText(sr?.text);
        if (sid && text && samples.length < 3) samples.push({ id: sid, text });
    }
    return {
        id, person,
        ...(via && viaPerson ? { via: { person: viaPerson, rel: typeof via.rel === 'string' && BRANCH_RELS.includes(via.rel) ? via.rel as BranchRel : 'other' } } : {}),
        ...(nearest ? { nearest } : {}),
        tasks: asCount(r.tasks) ?? 0,
        persons: asCount(r.persons ?? r.newPersons) ?? 0,
        samples,
        mode,
        ...(mode === 'line' && line ? { line } : {}),
        own: r.own === true,
        ...(r.grows === true ? { grows: true } : {}),
    };
}

/** `/status.offLine` (and the `offLine` of a `POST /offline` answer, without branches). Null when its mode is wrong. */
export function sanitizeOffLine(value: unknown): LiveOffLine | null {
    const r = asRecord(value);
    const mode = typeof r?.mode === 'string' && (OFF_LINE_MODES as readonly string[]).includes(r.mode) ? r.mode as OffLineMode : null;
    if (!r || !mode) return null;
    const share = asCount(r.share);
    const seen = new Set<string>();
    const branches: OffLineBranch[] = [];
    for (const raw of Array.isArray(r.branches) ? r.branches.slice(0, MAX_BRANCHES) : []) {
        const b = sanitizeOffLineBranch(raw);
        if (b && !seen.has(b.id)) { seen.add(b.id); branches.push(b); }
    }
    return {
        mode, own: r.own === true, share: share && share >= 2 ? share : 10, suggest: r.suggest !== false,
        tasks: asCount(r.tasks) ?? 0, queued: asCount(r.queued) ?? 0, ownTasks: asCount(r.ownTasks) ?? 0, branches,
    };
}

/** `busy: { sessions, runs }` (counts; a missing one is 0), or null when neither is a count. */
export function sanitizeBusy(value: unknown): LiveBusy | null {
    const r = asRecord(value);
    const sessions = asCount(r?.sessions);
    const runs = asCount(r?.runs);
    return sessions === null && runs === null ? null : { sessions: sessions ?? 0, runs: runs ?? 0 };
}

const DIRECTION_KINDS: readonly string[] = ['ancestors', 'descendants', 'person', 'question'];
const DIRECTION_STATES: readonly string[] = ['active', 'paused', 'done'];
/** Longest direction note taken (a reason, the last session's text). */
const MAX_DIRECTION_NOTE = 140;

/**
 * The `researches` list of the status. Untrusted input: a direction needs a
 * valid id, a name and a state; any other field that is wrong is dropped and
 * the direction kept.
 */
export function sanitizeDirections(value: unknown, runsSaid = false): LiveDirection[] {
    if (!Array.isArray(value)) return [];
    const out: LiveDirection[] = [];
    for (const item of value.slice(0, MAX_ITEMS)) {
        const r = asRecord(item);
        const id = researchDirectionRef(r?.id);
        const name = cleanText(r?.name, MAX_NAME);
        const state = typeof r?.state === 'string' && DIRECTION_STATES.includes(r.state) ? r.state as LiveDirection['state'] : null;
        if (!r || !id || !name || !state) continue;
        const d: LiveDirection = { id, name, state };
        if (typeof r.direction === 'string' && DIRECTION_KINDS.includes(r.direction)) d.direction = r.direction as LiveDirectionKind;
        const focus = researchPersonRef(r.focus);
        if (focus) d.focus = focus;
        const tasks = asCount(r.tasks);
        if (tasks !== null) d.tasks = tasks;
        const waiting = asCount(r.waiting);
        if (waiting !== null) d.waiting = waiting;
        if (typeof r.working === 'boolean') d.working = r.working;
        const reason = cleanText(r.reason, MAX_DIRECTION_NOTE);
        if (reason) d.reason = reason;
        const since = cleanText(r.since, 40);
        if (Number.isFinite(Date.parse(since))) d.since = since;
        if (Array.isArray(r.generations) && r.generations.length > 0 && r.generations.length <= 12) {
            const gens = r.generations.map(asCount);
            if (gens.every((g): g is number => g !== null)) d.generations = gens;
        }
        const last = asRecord(r.last);
        const lastAt = last ? cleanText(last.at, 40) : '';
        const lastText = last ? cleanText(last.text, MAX_DIRECTION_NOTE) : '';
        if (lastText && Number.isFinite(Date.parse(lastAt))) d.last = { at: lastAt, text: lastText };
        const order = asCount(r.order);
        if (order !== null && order >= 1) d.order = order;
        const limits = sanitizeDirectionLimits(r.limits);
        if (limits) d.limits = limits;
        const question = cleanText(r.question, MAX_TEXT);
        if (question) d.question = question;
        const ownNote = cleanOwnNote(r.ownNote);
        if (ownNote) d.ownNote = ownNote;
        const review = asRecord(r.review);
        if (review && typeof review.scope === 'string' && REVIEW_SCOPES.includes(review.scope)) d.review = { scope: review.scope as ResearchReviewScope };
        const created = cleanText(r.created, 40);
        if (Number.isFinite(Date.parse(created))) d.created = created;
        const parent = researchDirectionRef(r.parent);
        if (parent && parent !== id) d.parent = parent;
        const found = sanitizeDirectionFound(r.found);
        if (found) d.found = found;
        if (runsSaid) Object.assign(d, directionRunSaid(r));
        out.push(d);
    }
    return out;
}

/** A direction's own run (`run`, `canStart`, `why`, `agent`; spec 126 U10): each field kept only when valid. */
function directionRunSaid(r: Record<string, unknown>): Pick<LiveDirection, 'run' | 'canStart' | 'why' | 'agent'> {
    const run = researchRunRef(r.run);
    const canStart = typeof r.canStart === 'boolean' ? r.canStart : null;
    // `why` only beside `canStart: false`; a word not known here is `unknown` (the app says "cannot start" without a sentence).
    const why: DirectionRunWhy | null = canStart !== false || typeof r.why !== 'string' ? null
        : DIRECTION_RUN_WHYS.includes(r.why) ? r.why as DirectionRunWhy : 'unknown';
    const agent = researchAgentRef(r.agent);
    return {
        ...(run ? { run } : {}), ...(canStart !== null ? { canStart } : {}), ...(why ? { why } : {}), ...(agent ? { agent } : {}),
    };
}

/** A direction's `limits`: generations 1–99, a year 1000–2100; null when neither is valid. */
export function sanitizeDirectionLimits(value: unknown): DirectionLimits | null {
    const r = asRecord(value);
    if (!r) return null;
    const gens = asCount(r.generations);
    const before = asCount(r.before);
    const out: DirectionLimits = {
        ...(gens !== null && gens >= 1 && gens <= 99 ? { generations: gens } : {}),
        ...(before !== null && before >= 1000 && before <= 2100 ? { before } : {}),
    };
    return out.generations !== undefined || out.before !== undefined ? out : null;
}

/** Most persons of `found.people` taken (the bridge sends at most 50). */
const MAX_FOUND_PEOPLE = 50;

/** A direction's `found`: counts (all valid) and the persons' REFNs; null when anything is wrong or nothing was found. */
export function sanitizeDirectionFound(value: unknown): DirectionFound | null {
    const r = asRecord(value);
    if (!r) return null;
    const days = asCount(r.days);
    const sessions = asCount(r.sessions);
    const persons = asCount(r.persons);
    const sources = asCount(r.sources);
    if (days === null || days < 1 || sessions === null || persons === null || sources === null) return null;
    if (sessions + persons + sources === 0) return null;
    const people = Array.isArray(r.people)
        ? [...new Set(r.people.slice(0, MAX_FOUND_PEOPLE).map(researchPersonRef).filter((x): x is string => !!x))] : [];
    return { days, sessions, persons, sources, people };
}

const CAP_KINDS: readonly string[] = ['ancestors', 'descendants', 'question', 'person'];

/**
 * `/status.caps`: what the bridge does with the directions. Untrusted: each
 * field read only when of its type. Null when it says nothing (an older
 * research, an archive, one waiting for its agent).
 */
export function sanitizeResearchCaps(value: unknown): ResearchCaps | null {
    const r = asRecord(value);
    if (!r) return null;
    const kinds = Array.isArray(r.directionKinds)
        ? [...new Set(r.directionKinds.filter((k): k is LiveDirectionKind => typeof k === 'string' && CAP_KINDS.includes(k)))] : [];
    return {
        directionsWrite: r.directionsWrite === true,
        directionsOrder: r.directionsOrder === true,
        ...(r.orderMode === 'weight' || r.orderMode === 'strict' ? { orderMode: r.orderMode } : {}),
        directionKinds: kinds,
        duplicateDirections: r.duplicateDirections === true,
        offLineBranches: r.offLineBranches === true,
    };
}

/** `update: { version }`: a newer research, or null. */
export function sanitizeUpdate(value: unknown): { version: string } | null {
    const r = asRecord(value);
    const version = typeof r?.version === 'string' ? r.version.trim() : '';
    return /^\d{1,4}(\.\d{1,4}){1,3}([-.][0-9A-Za-z.]{1,20})?$/.test(version) ? { version } : null;
}

/** The bridge feature whose `spend.amount` includes the scan readers and `spend.readers` says their part. */
export const SPEND_READERS_FEATURE = 'spend.readers';

/**
 * `spend: { month, sessions, amount, currency, readers? }`, or null when any
 * required part is wrong. `readers` is read only from a bridge that counts
 * them (`withReaders`) and kept only when it is above zero and within
 * `amount`; otherwise the spend stands without it.
 */
export function sanitizeSpend(value: unknown, withReaders = false): LiveSpend | null {
    const r = asRecord(value);
    if (!r) return null;
    const month = typeof r.month === 'string' && /^\d{4}-\d{2}$/.test(r.month) ? r.month : null;
    const sessions = asCount(r.sessions);
    const amount = typeof r.amount === 'number' && Number.isFinite(r.amount) && r.amount >= 0 ? r.amount : null;
    const currency = typeof r.currency === 'string' && /^[A-Z]{3}$/.test(r.currency) ? r.currency : null;
    if (!month || sessions === null || amount === null || !currency) return null;
    const readers = withReaders && typeof r.readers === 'number' && Number.isFinite(r.readers)
        && r.readers > 0 && r.readers <= amount ? r.readers : undefined;
    return { month, sessions, amount, currency, ...(readers !== undefined ? { readers } : {}) };
}

/** `lastIntake: { id, at }`, or null. */
export function sanitizeIntake(value: unknown): LiveIntake | null {
    const r = asRecord(value);
    const id = researchIntakeRef(r?.id);
    const at = typeof r?.at === 'string' && Number.isFinite(Date.parse(r.at)) ? r.at : null;
    return id && at ? { id, at } : null;
}

/** `/status.features`: the research's settings choose the terminal it opens in (Strom Research 1.16, spec 009). */
export const TERMINAL_CHOICE_FEATURE = 'terminal.choice';

/** The bridge feature that sends `/status.recent`. */
export const RECENT_FEATURE = 'status.recent';
/** Most ids a `/status.recent` list carries. */
const MAX_RECENT_IDS = 50;

/**
 * What the research added in its last hours, counted by the bridge itself
 * (`/status.recent`): the persons and sources added in the window that still
 * live at its end. It holds at its own `head`, which may trail `/status.head`.
 */
export interface LiveRecent {
    hours: number;
    /** The window's start (ISO). */
    since: string;
    /** The last commit before the window; null: the research is younger than the window. */
    from: string | null;
    /** The commit the summary was counted at. */
    head: string;
    /** When it was counted (ISO). */
    at: string;
    commits: number;
    persons: { added: number; ids: string[] };
    sources: { added: number; ids: string[] };
}

/** `/status.recent`, or null when any part of it is wrong (as if absent). Untrusted. */
export function sanitizeLiveRecent(value: unknown): LiveRecent | null {
    const r = asRecord(value);
    if (!r) return null;
    const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
    const time = (v: unknown): string | null => (typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v)) ? v : null);
    const added = (v: unknown, prefix: 'P' | 'S'): { added: number; ids: string[] } | null => {
        const g = asRecord(v);
        const n = int(g?.added);
        const ids = g?.ids;
        const re = prefix === 'P' ? /^P\d{1,7}$/ : /^S\d{1,7}$/;
        if (n === null || !Array.isArray(ids) || ids.length > MAX_RECENT_IDS) return null;
        if (!ids.every((id): id is string => typeof id === 'string' && re.test(id))) return null;
        return { added: n, ids: [...ids] };
    };
    const hours = int(r.hours);
    const commits = int(r.commits);
    const since = time(r.since);
    const at = time(r.at);
    const from = r.from === null ? null : isResearchHead(r.from);
    const head = isResearchHead(r.head);
    const persons = added(r.persons, 'P');
    const sources = added(r.sources, 'S');
    if (hours === null || commits === null || !since || !at || !head || persons === null || sources === null) return null;
    if (r.from !== null && from === null) return null;
    return { hours, since, from, head, at, commits, persons, sources };
}

/** What one commit added (`+P…` / `+S…` lines), as the app keeps it, newest first. */
export interface LiveCommitAdds {
    head: string;
    at: string;
    persons: number;
    sources: number;
}

/**
 * "Last 24 h": persons and sources the research added. With the bridge's own
 * summary (`recent`): its counts, plus the commits that came after its `head`
 * (the entries of `adds`, newest first, before the one at `recent.head`; none
 * when that commit is not among them — the next status catches up). Without
 * it: the commits of `adds` younger than `windowMs` (the history holds at most
 * the bridge's last /log, so it may say less).
 */
export function recentAddsCount(recent: LiveRecent | null, adds: readonly LiveCommitAdds[], now: number, windowMs: number): { persons: number; sources: number } {
    const sum = (list: readonly LiveCommitAdds[]) => ({
        persons: list.reduce((n, a) => n + a.persons, 0),
        sources: list.reduce((n, a) => n + a.sources, 0),
    });
    if (recent) {
        const at = adds.findIndex(a => a.head.toLowerCase() === recent.head);
        const extra = sum(at > 0 ? adds.slice(0, at) : []);
        return { persons: recent.persons.added + extra.persons, sources: recent.sources.added + extra.sources };
    }
    return sum(adds.filter(a => now - (Date.parse(a.at) || 0) < windowMs));
}

/**
 * How many `/status.features` are kept (untrusted input stays bounded). The
 * research adds new features at the end of its list (204 in Strom Research
 * 1.39, more since: a limit of 200 kept the first ones and lost the devices'
 * `device.*` and `diary.houses`), so this leaves room for years.
 */
export const MAX_STATUS_FEATURES = 1000;

/** A feature's name as the research says it. */
const STATUS_FEATURE = /^[a-z][a-zA-Z0-9.-]{0,40}$/;

/**
 * `/status.features`: the valid names in the research's order, at most
 * MAX_STATUS_FEATURES; invalid items are left out before the limit counts
 * (junk never pushes a real feature past it). Not a list: null.
 */
export function sanitizeStatusFeatures(value: unknown): string[] | null {
    if (!Array.isArray(value)) return null;
    const out: string[] = [];
    for (const f of value) {
        if (out.length >= MAX_STATUS_FEATURES) break;
        if (typeof f === 'string' && STATUS_FEATURE.test(f)) out.push(f);
    }
    return out;
}

/** The bridge status. Untrusted input: every field is checked. */
/** `/status.features` (Strom Research 1.35): the bridge says the links it took (`handoffs`), the proof that a link opened. */
export const HANDOFFS_FEATURE = 'handoffs';

/** The research's `handoffs`: UUIDs only (lowercase), at most 64. */
export function sanitizeHandoffs(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const v of value) {
        if (out.length >= 64) break;
        if (typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) out.push(v.toLowerCase());
    }
    return out;
}

/** `/status.books` as a research with `books` says it (its files set aside only with `inbox.aside`). */
function statusBooks(value: unknown, features: readonly string[] | null): LiveBooks | null {
    return features?.includes(BOOKS_FEATURE)
        ? sanitizeBooks(value, features.includes(INBOX_ASIDE_FEATURE), features.includes(BOOKS_WHOLE_FEATURE)) : null;
}

/**
 * `/status.treesRoot`: an absolute path (`/…`, `~/…`, `C:\…`, `\\server\…`) of one line, at most
 * 1024 characters, its trailing separator dropped; anything else is not said (null). Shown, never used as a path.
 */
export function sanitizeTreesRoot(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const path = value.trim();
    // eslint-disable-next-line no-control-regex
    if (!path || path.length > 1024 || /[\u0000-\u001f\u007f\u2028\u2029]/.test(path)) return null;
    if (!/^(\/|~(\/|$)|[A-Za-z]:[\\\/]|\\\\)/.test(path)) return null;
    const trimmed = path.replace(/[\\\/]+$/, '');
    return trimmed && !/^[A-Za-z]:$/.test(trimmed) ? trimmed : path;
}

export function sanitizeLiveStatus(value: unknown): LiveStatus | null {
    const r = asRecord(value);
    if (!r) return null;
    // `tree` is `{ id, name }` (the live bridge) or the id itself with the
    // name beside it (the send bridge).
    const tree = asRecord(r.tree);
    const features = sanitizeStatusFeatures(r.features);
    return {
        treeId: normalizeResearchId(tree ? tree.id : r.tree),
        name: cleanText(tree?.name ?? r.name, MAX_NAME),
        head: cleanText(r.head, 80),
        headAt: Number.isFinite(Date.parse(cleanText(r.headAt, 40))) ? cleanText(r.headAt, 40) : '',
        persons: asCount(r.persons),
        families: asCount(r.families),
        working: sanitizeWorking(r.working, !!features?.includes(WORKING_HELPS_FEATURE), holdsSaid(features), !!features?.includes(WORKING_SAVING_FEATURE)),
        waiting: [
            ...sanitizeWaiting(r.waiting, !!features?.includes(WAITING_GROUPS_FEATURE), !!features?.includes(OFF_LINE_BRANCHES_FEATURE),
                !!features?.includes(TASKS_AUDIT_FEATURE), !!features?.includes(WAITING_GAIN_FEATURE), !!features?.includes(WAITING_RETRY_FEATURE),
                !!features?.includes(WAITING_IMPORT_FEATURE), !!features?.includes(TASK_TAKE_BACK_FEATURE), !!features?.includes(HYPOTHESIS_MOVE_FEATURE),
                !!features?.includes(WAITING_DELETED_FEATURE), !!features?.includes(WAITING_MISSING_FEATURE), !!features?.includes(WAITING_OFF_LINE_FEATURE), !!features?.includes(HANDOVER_FEATURE)),
            // The files of the books' inbox set aside (`inbox.aside`): decisions under their book.
            ...asideWaiting(statusBooks(r.books, features)),
        ],
        ...(features?.includes(WAITING_OFF_LINE_FEATURE) && sanitizeWaitingCounts(r.waitingCounts) ? { waitingCounts: sanitizeWaitingCounts(r.waitingCounts)! } : {}),
        ...(Array.isArray(r.waiting) && r.waiting.length > MAX_WAITING ? { waitingCut: true as const } : {}),
        links: sanitizeResearchLinks(r.links),
        queue: sanitizeQueue(r.queue, !!features?.includes(TASKS_OFF_LINE_FEATURE), !!features?.includes(OFF_LINE_BRANCHES_FEATURE), undefined,
            !!features?.includes(OFF_LINE_BRANCHES_FEATURE) || !!features?.includes(QUEUE_NEXT_FEATURE), holdsSaid(features)),
        queueMore: asCount(r.queueMore) ?? 0,
        update: sanitizeUpdate(r.update),
        spend: sanitizeSpend(r.spend, !!features?.includes(SPEND_READERS_FEATURE)),
        lastIntake: sanitizeIntake(r.lastIntake),
        researches: sanitizeDirections(r.researches, !!features?.includes(RUN_LINES_FEATURE)),
        accepts: readAcceptsGated(sanitizeAccepts(r.accepts), !!features?.includes(READ_FEATURE), !!features?.includes(READ_CHOOSE_FEATURE), !!features?.includes(READ_CHOICES_NOW_FEATURE)),
        inbox: sanitizeInbox(r.inbox),
        sends: sanitizeSends(r.sends, !!features?.includes(SYNC_NW_CODES_FEATURE), !!features?.includes(SYNC_DELETED_FEATURE), !!features?.includes(WAITING_MISSING_FEATURE)),
        version: researchVersion(r.strom),
        features,
        // The bridge's own count of the last 24 hours, read only when it says it sends one.
        recent: features?.includes(RECENT_FEATURE) ? sanitizeLiveRecent(r.recent) : null,
        batches: sanitizeBatches(r.batches),
        ...(researchLinkScheme(r.linkScheme) !== DEFAULT_RESEARCH_SCHEME ? { linkScheme: researchLinkScheme(r.linkScheme) } : {}),
        ...(r.channel === 'beta' ? { channel: 'beta' as const } : {}),
        ...(features?.includes(PHONE_FEATURE) ? { phone: sanitizePhoneSummary(r.phone) } : {}),
        ...(features?.includes(READ_FEATURE) && sanitizeReads(r.reads) ? { reads: sanitizeReads(r.reads)! } : {}),
        ...treeSaid(tree, features),
        ...(features?.includes(SEAL_FOREIGN_FEATURE) && (r.seal === 'here' || r.seal === 'elsewhere') ? { seal: r.seal } : {}),
        ...(features?.includes(HANDOFFS_FEATURE) ? { handoffs: sanitizeHandoffs(r.handoffs) } : {}),
        ...(features?.includes(NOT_DOWNLOADED_FEATURE) && asCount(r.notDownloaded) !== null ? { notDownloaded: asCount(r.notDownloaded)! } : {}),
        ...(sanitizeTreesRoot(r.treesRoot) ? { treesRoot: sanitizeTreesRoot(r.treesRoot)! } : {}),
        ...experimentsSaid(r, features),
        ...hypothesesSaid(r, features),
        ...(readAgainSaid(r.readAgain, features) ? { readAgain: readAgainSaid(r.readAgain, features)! } : {}),
        ...(waitingProposalsSaid(r.waiting, features) ? { sourceProposals: waitingProposalsSaid(r.waiting, features)! } : {}),
        ...qualitySaid(r, features),
        ...directionsRevSaid(r, features),
        ...verifyStatusSaid(r, features),
        ...(features?.includes(STATUS_MAIN_PERSON_FEATURE) && researchPersonRef(r.mainPerson) ? { mainPerson: researchPersonRef(r.mainPerson)! } : {}),
        ...(features?.includes(STATUS_BUSY_FEATURE) && sanitizeBusy(r.busy) ? { busy: sanitizeBusy(r.busy)! } : {}),
        // `run.confirm` (spec 123 P2) reads `work.confirm` even from a research that would not say `work.link`.
        ...((features?.includes(WORK_LINK_FEATURE) || features?.includes(RUN_CONFIRM_FEATURE) || features?.includes(SECOND_READER_FEATURE)) && sanitizeLiveWork(r.work, features)
            ? { work: sanitizeLiveWork(r.work, features)! } : {}),
        ...(sanitizeResearchCaps(r.caps) ? { caps: sanitizeResearchCaps(r.caps)! } : {}),
        ...(features?.includes(OFF_LINE_BRANCHES_FEATURE) && sanitizeOffLine(r.offLine) ? { offLine: sanitizeOffLine(r.offLine)! } : {}),
        ...(features?.includes(DIRECTIONS_SUGGEST_FEATURE) && sanitizeSuggest(r.suggest) ? { suggest: sanitizeSuggest(r.suggest)! } : {}),
        ...(statusBooks(r.books, features) ? { books: statusBooks(r.books, features)! } : {}),
        ...(features?.includes(ARCHIVES_FEATURE) && sanitizeArchivesStatus(r.archives) ? { archives: sanitizeArchivesStatus(r.archives)! } : {}),
        ...(sanitizeLiveHandover(r) ? { handover: sanitizeLiveHandover(r)! } : {}),
        ...(features?.includes(CENSUS_FEATURE) ? { census: sanitizeCensus(r.census) } : {}),
        ...(features?.includes('house') ? { houses: sanitizeLiveHouses(r.houses) } : {}),
        ...(features?.includes(INTAKE_AUTO_FEATURE) && sanitizeIntakeSetting(r.intake) ? { intake: sanitizeIntakeSetting(r.intake)! } : {}),
        ...(features?.includes(REGIONS_AUTO_FEATURE) && sanitizeRegionsSetting(r.regions) ? { regions: sanitizeRegionsSetting(r.regions)! } : {}),
        ...(features?.includes(READ_TOGETHER_FEATURE) && sanitizeReadTogether(r.readTogether) ? { readTogether: sanitizeReadTogether(r.readTogether)! } : {}),
        ...(features?.includes(SORT_CONFIRM_FEATURE) && sanitizeSortSetting(r.sort) ? { sort: sanitizeSortSetting(r.sort)! } : {}),
        ...(features?.includes(QUEUE_PAGE_FEATURE) && sanitizeQueueCounts(r.queueCounts) ? { queueCounts: sanitizeQueueCounts(r.queueCounts, !!features?.includes(TASK_REVIEW_FEATURE))! } : {}),
        ...(features?.includes(TASK_REVIEW_FEATURE) && sanitizeLiveReview(r.review) ? { review: sanitizeLiveReview(r.review, features.includes(TASK_REVIEW_AGENT_FEATURE))! } : {}),
        ...(features?.includes('health') && parseHealthStatus(r.health) ? { health: parseHealthStatus(r.health)! } : {}),
        ...runsSaid(r, features),
        ...agentSaid(r.agent),
        ...(sanitizeBrowser(r) ? { browser: sanitizeBrowser(r)! } : {}),
        ...(features?.includes(LIVE_IDLE_FEATURE) && sanitizeLiveIdle(r.live) ? { live: sanitizeLiveIdle(r.live)! } : {}),
    };
}

/** `runs` and `limits` (with `run.lines`) and `agents` (with `run.agents`; spec 126 U10): each only when valid. */
function runsSaid(r: Record<string, unknown>, features: readonly string[] | null): Pick<LiveStatus, 'runs' | 'runsEnded' | 'limits' | 'agents'> {
    const lines = !!features?.includes(RUN_LINES_FEATURE);
    const choose = !!features?.includes(RUN_CHOOSE_FEATURE);
    const runs = lines ? sanitizeRuns(r.runs, choose) : null;
    const runsEnded = lines ? sanitizeRunsEnded(r.runsEnded, choose) : null;
    const limits = lines ? sanitizeRunLimits(r.limits) : null;
    const agents = features?.includes(RUN_AGENTS_FEATURE) ? sanitizeAgents(r.agents) : null;
    return { ...(runs ? { runs } : {}), ...(runsEnded ? { runsEnded } : {}), ...(limits ? { limits } : {}), ...(agents ? { agents } : {}) };
}

/** `agent: { name }` (or a bare name, an older shape): the agent's name, when said. */
function agentSaid(agent: unknown): Pick<LiveStatus, 'agentName'> {
    const named = typeof agent === 'string' ? agent : asRecord(agent)?.name;
    const name = cleanText(named, 120);
    return name ? { agentName: name } : {};
}

/**
 * `/status.browser` (spec 048 §11): only from a bridge that announces
 * `browser.state`, never for an archive; an unknown state is null. `url` stays
 * only as an https page of chromewebstore.google.com; at most 20 archives,
 * each with a valid host (else left out) and a title of at most 120 characters.
 */
export function sanitizeBrowser(status: unknown): BrowserInfo | null {
    const r = asRecord(status);
    if (!r) return null;
    const features = Array.isArray(r.features) ? r.features : [];
    if (!features.includes(BROWSER_STATE_FEATURE)) return null;
    const tree = asRecord(r.tree);
    if (features.includes(TREE_STATE_FEATURE) && tree?.state === 'archive') return null;
    const b = asRecord(r.browser);
    if (!b) return null;
    const state = b.state;
    if (state !== 'ready' && state !== 'no-extension' && state !== 'agent-without-browser') return null;
    const archives: BrowserArchive[] = [];
    for (const a of Array.isArray(b.archives) ? b.archives : []) {
        if (archives.length >= MAX_BROWSER_ARCHIVES) break;
        const o = asRecord(a);
        const host = o ? researchArchiveHost(o.host) : null;
        if (!o || !host) continue;
        const title = cleanText(o.title, 120);
        archives.push({ host, ...(title ? { title } : {}), permitted: o.permitted === true });
    }
    const known = features.includes(BROWSER_FIX_FEATURE);
    const fix = known ? sanitizeBrowserFix(b.fix, r.agent) : null;
    return { state, ...(browserStoreUrl(b.url) ? { url: browserStoreUrl(b.url)! } : {}), archives, ...(known ? { fixKnown: true as const } : {}), ...(fix ? { fix } : {}) };
}

/** The step of `/status.browser.fix` (spec 156 K2), null when none or not one the app knows; `agent`: the status's own. */
function sanitizeBrowserFix(value: unknown, agent: unknown): BrowserFix | null {
    const r = asRecord(value);
    const kind = r?.kind;
    if (!r || (kind !== 'install-extension' && kind !== 'permit' && kind !== 'other-agent')) return null;
    if (typeof r.key !== 'string' || !r.key || r.key.length > 6000) return null;
    const archives: BrowserFix['archives'] = [];
    for (const a of Array.isArray(r.archives) ? r.archives : []) {
        if (archives.length >= MAX_BROWSER_ARCHIVES) break;
        const o = asRecord(a);
        const host = o ? researchArchiveHost(o.host) : null;
        if (!o || !host) continue;
        const title = cleanText(o.title, 120);
        archives.push({ host, ...(title ? { title } : {}) });
    }
    if (archives.length === 0) return null;
    const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0);
    const url = kind === 'install-extension' ? browserStoreUrl(r.url) : null;
    const chosen = asRecord(agent);
    const name = kind !== 'other-agent' ? '' : (chosen?.id === r.agent && cleanText(chosen?.name, 120)) || cleanText(r.agent, 120);
    return {
        kind, ...(url ? { url } : {}), ...(name ? { agent: name } : {}), archives, images: count(r.images), tasks: count(r.tasks),
        key: r.key, ...(r.dismissed === true ? { dismissed: true as const } : {}),
    };
}

/** The extension's store page: https on chromewebstore.google.com only, else null. */
function browserStoreUrl(value: unknown): string | null {
    if (typeof value !== 'string' || value.length > 500) return null;
    try {
        const u = new URL(value);
        return u.protocol === 'https:' && u.hostname === 'chromewebstore.google.com' && !u.username && !u.password && !u.port ? u.href : null;
    } catch { return null; }
}

/** `hypotheses.decide`, read only when `features` names it: `agent`, else (any other word) `person`. */
function hypothesesSaid(r: Record<string, unknown>, features: readonly string[] | null): Pick<LiveStatus, 'hypothesesDecide'> {
    const h = features?.includes(HYPOTHESES_DECIDE_FEATURE) ? asRecord(r.hypotheses) : null;
    if (!h || typeof h.decide !== 'string') return {};
    return { hypothesesDecide: h.decide === 'agent' ? 'agent' : 'person' };
}

/** `quality.rev`, read only when `features` names `quality.read`. */
function qualitySaid(r: Record<string, unknown>, features: string[] | null): Pick<LiveStatus, 'qualityRev'> {
    const q = features?.includes('quality.read') ? asRecord(r.quality) : null;
    const rev = q ? cleanText(q.rev, 128) : '';
    return rev ? { qualityRev: rev } : {};
}

/** `directions.rev`, read only when `features` names `directions.places`. */
function directionsRevSaid(r: Record<string, unknown>, features: string[] | null): Pick<LiveStatus, 'directionsRev'> {
    const d = features?.includes(DIRECTIONS_PLACES_FEATURE) ? asRecord(r.directions) : null;
    const rev = d ? cleanText(d.rev, 128) : '';
    return rev ? { directionsRev: rev } : {};
}

/** `experiments` and `history.rev`, each read only when `features` names it. */
function experimentsSaid(r: Record<string, unknown>, features: string[] | null):
    Pick<LiveStatus, 'experiments' | 'historyRev' | 'historyPace' | 'historyPlaceEstimate' | 'storiesHistory'> {
    const ex = features?.includes(EXPERIMENTS_FEATURE) ? asRecord(r.experiments) : null;
    const split = !!features?.includes(EXPERIMENTS_SPLIT_FEATURE);
    const hist = features?.includes(HISTORY_EVENTS_FEATURE) ? asRecord(r.history) : null;
    const rev = hist ? cleanText(hist.rev, 128) : '';
    const pace = features?.includes(EXPERIMENTS_PACE_FEATURE) ? asRecord(r.experiments)?.historyPace : undefined;
    const estimate = features?.includes(HISTORY_PLACE_FEATURE) ? historyEstimate(asRecord(r.history)?.placeEstimate) : null;
    const stories = features?.includes(STORIES_HISTORY_FEATURE) ? asRecord(r.stories) : null;
    return {
        ...(ex && typeof ex.history === 'boolean' ? { experiments: {
            history: ex.history,
            ...(split && typeof ex.regions === 'boolean' && typeof ex.places === 'boolean' ? { regions: ex.regions, places: ex.places } : {}),
            ...(features?.includes(HISTORY_KINDS_FEATURE) ? kindsSaid(ex) : {}),
            ...(features?.includes(EXPERIMENTS_HISTORY_MODE_FEATURE) && (ex.historyMode === 'auto' || ex.historyMode === 'planned')
                ? { historyMode: ex.historyMode } : {}),
            ...(features?.includes(EXPERIMENTS_HISTORY_PLACES_ON_FEATURE) && typeof ex.historyPlaces === 'boolean'
                ? { historyPlaces: ex.historyPlaces } : {}),
        } } : {}),
        ...(rev ? { historyRev: rev } : {}),
        ...(pace === 'sometimes' || pace === 'rare' || pace === 'idle' ? { historyPace: pace } : {}),
        ...(estimate ? { historyPlaceEstimate: estimate } : {}),
        ...(stories && typeof stories.history === 'boolean' ? { storiesHistory: stories.history } : {}),
    };
}

/** spec 035: `experiments.kinds`, `kindsOwn`, `kindsDefault` — each only when valid (unknown kinds dropped). */
function kindsSaid(ex: Record<string, unknown>): { kinds?: HistoryKind[]; kindsOwn?: boolean; kindsDefault?: HistoryKind[] } {
    const kinds = parseHistoryKindList(ex.kinds);
    const def = parseHistoryKindList(ex.kindsDefault);
    return {
        ...(kinds ? { kinds } : {}),
        ...(typeof ex.kindsOwn === 'boolean' ? { kindsOwn: ex.kindsOwn } : {}),
        ...(def ? { kindsDefault: def } : {}),
    };
}

/** `history.placeEstimate`: `{minutes: [a, b], usd?: [x, y]}` (a ≤ b, sane ranges), else null. */
function historyEstimate(v: unknown): { minutes: [number, number]; usd?: [number, number] } | null {
    const o = asRecord(v);
    const pair = (x: unknown, max: number): [number, number] | null => {
        if (!Array.isArray(x) || x.length !== 2) return null;
        const [a, b] = x;
        return typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b) && a >= 0 && a <= b && b <= max
            ? [a, b] : null;
    };
    const minutes = o ? pair(o.minutes, 24 * 60) : null;
    if (!minutes) return null;
    const usd = pair(o!.usd, 1000);
    return usd ? { minutes, usd } : { minutes };
}

/** `tree.kind` and `tree.state`, each read only when `features` names it; `tree.demo` (no feature) only when true. */
function treeSaid(tree: Record<string, unknown> | null, features: string[] | null): Pick<LiveStatus, 'treeKind' | 'treeState' | 'treeDemo'> {
    const kind = features?.includes(TREE_KIND_FEATURE) ? sanitizeTreeKind(tree?.kind) : null;
    const state = features?.includes(TREE_STATE_FEATURE) ? sanitizeTreeState(tree?.state) : null;
    return { ...(kind ? { treeKind: kind } : {}), ...(state ? { treeState: state } : {}), ...(tree?.demo === true ? { treeDemo: true as const } : {}) };
}

/** `accepts.read` stays only from a bridge that says it reads now (`read.now` in `features`). */
function readAcceptsGated(accepts: ResearchAccepts | null, reads: boolean, choose: boolean, now = false): ResearchAccepts | null {
    if (!accepts?.read) return accepts;
    if (!reads) {
        const { read: _read, ...rest } = accepts;
        return rest;
    }
    // The readers to choose from only from a bridge that takes the choice (read.choose).
    const choices = accepts.read.choices;
    if (!choices) return accepts;
    if (!choose) {
        const { choices: _choices, ...read } = accepts.read;
        return { ...accepts, read };
    }
    // What an alias runs on now only from a bridge that says it (read.choices.now): else the models read as before.
    if (now || !choices.agents.some(a => a.models.some(m => m.nowName))) return accepts;
    const agents = choices.agents.map(a => ({ ...a, models: a.models.map(({ nowName: _now, ...m }) => m) }));
    return { ...accepts, read: { ...accepts.read, choices: { ...choices, agents } } };
}

/** A version as the research names itself ("1.11.0", "1.12.0-beta.2"), or ''. Untrusted. */
export function researchVersion(value: unknown): string {
    return typeof value === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,6}(-[0-9A-Za-z.]{1,20})?$/.test(value) ? value : '';
}

/** One version of the research in its history (a commit): when, what, on which task. */
export interface LiveLogEntry {
    head: string;
    at: string;
    what: string[];
    /** The task it was done for ('' = none said). */
    task: string;
    /**
     * What it did in the research's language, line by line ("Nová osoba: Jan
     * Fíšek (*1865) [P0012]"); empty: nothing worth saying (don't show it).
     * Absent from an older research (then `what` is shown).
     */
    text?: string[];
    /** The kind of each `text` line, same order (a newer research; else guessed from `what`). */
    kinds?: LiveChangeKind[];
    /** The research direction the commit was for ("G0002"; a newer research). */
    research?: string;
    /** The run whose session made it ("run-1a07"; spec 126 U10, a research with `run.lines`). */
    run?: string;
    /**
     * The sources each `text` line names ("S0012"), same order; absent when no line names one
     * (and from an older research).
     */
    sources?: string[][];
    /** The browser whose send wrote it (`via`, spec 094 K2.4); absent = not a send, or a send without one. */
    via?: DeviceClient;
    /** The result of a task handed over this change took over (spec 201). */
    accept?: HandoverLogAccept;
}

/** Most sources one history line names. */
const MAX_LINE_SOURCES = 20;

/** The research's kinds of text lines, as the app's filter kinds. */
const TEXT_KINDS: Record<string, LiveChangeKind> = { person: 'persons', source: 'sources', story: 'stories', other: 'other' };

/** Most history entries taken from the bridge. */
const MAX_LOG = 500;
/** Lines of one commit: a bulk command (an intake, a fetch) lists every change it saved. */
const MAX_CHANGE_LINES = 1000;

/** The bridge's /log (`{ entries: [...] }`, newest first). Untrusted input: bad entries are dropped. */
export function sanitizeLiveLog(value: unknown): LiveLogEntry[] | null {
    const r = asRecord(value);
    if (!r || !Array.isArray(r.entries)) return null;
    const out: LiveLogEntry[] = [];
    for (const item of r.entries) {
        if (out.length >= MAX_LOG) break;
        const e = asRecord(item);
        if (!e) continue;
        const at = cleanText(e.at, 40);
        const accept = sanitizeHandoverLogAccept(e.accept);
        const said = (v: unknown): string[] => Array.isArray(v) ? v.slice(0, MAX_CHANGE_LINES).map(w => cleanText(w)).filter(Boolean) : [];
        // A result taken over (spec 201) is a change by itself, with no lines of the tree too.
        const what = said(e.what).length || !accept ? said(e.what) : said(e.text).slice(0, 1);
        if (!Number.isFinite(Date.parse(at)) || (what.length === 0 && !accept)) continue;
        if (what.length === 0) what.push(accept!.tasks.join(', ') || accept!.result);
        // `kinds` pairs with `text` line by line: only a list of the same
        // length and known values counts, and an empty line goes with its kind.
        const rawText = Array.isArray(e.text) ? e.text.slice(0, MAX_CHANGE_LINES) : null;
        const rawKinds = rawText && Array.isArray(e.kinds) && e.kinds.length === (e.text as unknown[]).length
            && e.kinds.every(k => typeof k === 'string' && k in TEXT_KINDS)
            ? (e.kinds as string[]).map(k => TEXT_KINDS[k]) : null;
        // `sources` pairs with `text` the same way: a list of the same length, each line's own source IDs.
        const rawSources = rawText && Array.isArray(e.sources) && e.sources.length === (e.text as unknown[]).length ? e.sources as unknown[] : null;
        const lineSources = (v: unknown): string[] => Array.isArray(v)
            ? [...new Set(v.filter((x): x is string => typeof x === 'string' && /^S\d{1,9}$/.test(x)))].slice(0, MAX_LINE_SOURCES) : [];
        const lines = rawText ? rawText.map((t, i) => ({ t: cleanText(t), k: rawKinds?.[i], s: lineSources(rawSources?.[i]) })).filter(l => l.t) : null;
        const research = researchDirectionRef(e.research);
        const run = researchRunRef(e.run);
        const via = sanitizeResearchClient(e.via);
        out.push({
            head: cleanText(e.head, 80), at, what, task: cleanText(e.task),
            ...(lines ? { text: lines.map(l => l.t) } : {}),
            ...(lines && rawKinds ? { kinds: lines.map(l => l.k as LiveChangeKind) } : {}),
            ...(research ? { research } : {}),
            ...(run ? { run } : {}),
            ...(lines && lines.some(l => l.s.length > 0) ? { sources: lines.map(l => l.s) } : {}),
            ...(via ? { via } : {}),
            ...(accept ? { accept } : {}),
        });
    }
    return out;
}

/** What a change line adds: a person ("+P0006 …"), a source ("+S0031 …"), or nothing new. */
export function changeAdds(line: string): 'person' | 'source' | null {
    const t = line.trim();
    if (/^\+P\d{2,}\b/.test(t)) return 'person';
    if (/^\+S\d{2,}\b/.test(t)) return 'source';
    return null;
}

/** A `change` event. Untrusted input. */
export function sanitizeLiveChange(value: unknown): LiveChange | null {
    const r = asRecord(value);
    if (!r) return null;
    const what = Array.isArray(r.what)
        ? r.what.slice(0, MAX_CHANGE_LINES).map(w => cleanText(w)).filter(Boolean)
        : [];
    const entries = Array.isArray(r.entries) ? sanitizeLiveLog({ entries: r.entries }) : null;
    return { head: cleanText(r.head, 80), what, at: cleanText(r.at, 40), ...(entries && entries.length > 0 ? { entries } : {}) };
}

/** The bridge's `end` event (`live.end`): whether a bridge comes back on the same address (null: not said). Untrusted input. */
export function sanitizeLiveEnd(value: unknown): { back: boolean | null; reason: string; by?: 'app' } {
    const r = asRecord(value);
    return {
        back: typeof r?.back === 'boolean' ? r.back : null,
        reason: r ? cleanText(r.reason, 40) : '',
        // spec 064: switched off from the app (`POST /live {"do": "stop"}`); without it from the terminal.
        ...(r?.by === 'app' ? { by: 'app' as const } : {}),
    };
}

/** People a research text line names ("… [P0019] …"). */
export function textPersonRefs(line: string): string[] {
    return [...line.matchAll(/\[(P\d{1,7})\]/g)].map(m => m[1]);
}

/** A research text line as shown: the "[P0019]" marks go (the names become links). */
export function textWithoutRefs(line: string): string {
    return line.replace(/\s*\[P\d{1,7}\]/g, '').trim();
}

/**
 * The filter kind of a text line of a commit. The text is in the research's
 * language, so the commit's `what` decides: one kind there is the kind of
 * every line; a mixed commit: a line naming a person is about people (a story
 * line when the commit wrote a story), else its sources, else other.
 */
export function textKind(line: string, what: readonly string[]): LiveChangeKind {
    const kinds = new Set(what.map(changeKind).filter(k => k !== 'other'));
    if (kinds.size === 1) return [...kinds][0];
    if (kinds.size === 0) return 'other';
    if (textPersonRefs(line).length > 0) {
        return kinds.has('stories') && /vyprávění|story|erzählung/i.test(line) ? 'stories' : 'persons';
    }
    return kinds.has('sources') ? 'sources' : 'other';
}

/** Parse an event's JSON payload; null when it is not JSON. */
export function parseEventData(data: unknown): unknown {
    if (typeof data !== 'string') return null;
    try {
        return JSON.parse(data);
    } catch {
        return null;
    }
}

/**
 * The research's person numbers a change mentions ("+P0101 Ludmila
 * /Nováková/ ← S0202" → P0101, S0202). Matched against the people's REFN.
 */
export function extractChangedRefs(what: string[]): string[] {
    const out = new Set<string>();
    for (const line of what) {
        for (const m of line.matchAll(/(?:^|[^\p{L}\p{N}])([A-Z]\d{2,})(?![\p{L}\p{N}])/gu)) out.add(m[1]);
    }
    return [...out];
}

/** The sources of `data` by the research's ID (their REFN, "S0012"), cached per sources object. */
const sourceRefsCache = new WeakMap<object, Map<string, string>>();
export function sourceIdsByRef(data: StromData): Map<string, string> {
    const sources = data.sources ?? {};
    let map = sourceRefsCache.get(sources);
    if (!map) {
        map = new Map();
        for (const [id, src] of Object.entries(sources)) {
            const refn = src?.refn?.trim();
            if (refn && !map.has(refn)) map.set(refn, id);
        }
        sourceRefsCache.set(sources, map);
    }
    return map;
}

/** A title as the research's history writes it: on one line, a long one cut at 90 characters with "…". */
export function researchShortTitle(title: string, max = 90): string {
    const one = title.replace(/\s+/g, ' ').trim();
    return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}

/** Where a source's title stands in a history line (as the research shortens it, else whole), or null. */
export function findSourceTitle(text: string, title: string): { at: number; length: number } | null {
    const whole = title.replace(/\s+/g, ' ').trim();
    if (!whole) return null;
    for (const t of [researchShortTitle(whole), whole]) {
        const at = text.indexOf(t);
        if (at >= 0) return { at, length: t.length };
    }
    return null;
}

/**
 * Is a history line newer than the research version the app has? `heads`: the history's versions, newest first.
 * The loaded version not among them (or no version on the line): only when a newer version waits.
 */
export function lineNewerThanLoaded(head: string, heads: readonly string[], loaded: string | undefined, versionWaits: boolean): boolean {
    const i = head ? heads.indexOf(head) : -1;
    const l = loaded ? heads.indexOf(loaded) : -1;
    if (i >= 0 && l >= 0) return i < l;
    return versionWaits;
}

/** People of `data` whose REFN is one of `refs`. */
export function personsByRefs(data: StromData, refs: string[]): PersonId[] {
    if (refs.length === 0) return [];
    const wanted = new Set(refs);
    const out: PersonId[] = [];
    for (const [id, p] of Object.entries(data.persons ?? {})) {
        const refn = p?.refn?.trim();
        if (refn && wanted.has(refn)) out.push(id as PersonId);
    }
    return out;
}

/**
 * A change line for people to read. Without `words` only the GEDCOM surname
 * slashes go; with them the usual lines of strom read as sentences — "New
 * person: …", "New child: <name>", "New family: …" — people's numbers become
 * their names, record ids and status marks ([lead]) disappear, and fact tags
 * are named. Lines of any other shape keep their wording.
 */
export function humanizeChange(line: string, nameOf?: (ref: string) => string | null, words?: ChangeWords): string {
    // A GEDCOM surname ("Marie /Fíšková/") loses its slashes; a path ("output/tree.ged") keeps them.
    const plain = line.replace(/(^|\s)\/([^/\s][^/]*)\/(?=$|[\s,.;:·)])/g, '$1$2').replace(/\s+/g, ' ').trim();
    if (!words) return plain;
    const name = (ref: string): string => nameOf?.(ref) || ref;
    const facts = (text: string): string => text
        .replace(/\s*\[(?:lead|possible|probable|proven|disproven)\]/gi, '')
        .replace(/\s*←\s*S\d{2,}/g, '')
        .replace(/\bE\d{2,}\s+/g, '')
        .replace(/\b([A-Z]{4})\b/g, (tag) => words.facts[tag] ?? tag)
        .replace(/\s+/g, ' ').trim();
    // "+P0006 Ludmila Nováková · E0006 BIRT 1905 [lead]" — a person added.
    let m = plain.match(/^\+(P\d{2,})\s+(.+?)(?:\s+·\s+(.*))?$/);
    if (m) {
        const rest = m[3] ? facts(m[3]) : '';
        return `${words.newPerson}: ${facts(m[2])}${rest ? ` · ${rest}` : ''}`;
    }
    // "F0001 +child P0006" — a child joined a family.
    m = plain.match(/^F\d{2,}\s+\+child\s+(P\d{2,})\b/);
    if (m) return `${words.newChild}: ${name(m[1])}`;
    // "+F0001 Josef Novák & Marie Dvořáková (1 child)" — a family added.
    m = plain.match(/^\+F\d{2,}\s+(.+?)(?:\s+\(\d+ child(?:ren)?\))?$/);
    if (m) return `${words.newFamily}: ${facts(m[1])}`;
    // Anything else: people by name, ids and status marks out.
    return facts(plain.replace(/(^|[^\p{L}\p{N}])[+~-]?(P\d{2,})(?![\p{L}\p{N}])/gu, (_, pre, ref) => `${pre}${name(ref)}`));
}

/** What a change line is about, for the overview's filters ("other": only under All). */
export type LiveChangeKind = 'persons' | 'sources' | 'stories' | 'other';

export function changeKind(line: string): LiveChangeKind {
    if (/_STORY\b|\bstory\b/i.test(line)) return 'stories';
    if (/(^|[^\p{L}\p{N}])[+~-]?S\d{2,}(?![\p{L}\p{N}])|\bSOUR\b/u.test(line)) {
        // "E0006 BIRT 1905 ← S0012" is a fact about a person, backed by a source.
        if (/(^|[^\p{L}\p{N}])[+~-]?[PF]\d{2,}(?![\p{L}\p{N}])/u.test(line) && /←\s*S\d{2,}/.test(line)) return 'persons';
        return 'sources';
    }
    if (/(^|[^\p{L}\p{N}])[+~-]?[PF]\d{2,}(?![\p{L}\p{N}])/u.test(line)) return 'persons';
    return 'other';
}

/** The words a humanized change line uses (from strings.research). */
export interface ChangeWords {
    newPerson: string;
    newChild: string;
    newFamily: string;
    /** GEDCOM fact tags → words (BIRT → "birth"); unknown tags stay as they are. */
    facts: Record<string, string>;
}

/** A file name the importer should take as GEDCOM. */
export function isGedcomFileName(name: unknown): boolean {
    return typeof name === 'string' && /\.ged$/i.test(name.trim());
}

/**
 * Safari (desktop or iOS, not Chrome/Edge/Firefox on iOS): it refuses https
 * pages any connection to http://127.0.0.1 / localhost, so ?import-url= and
 * ?live= cannot work there — the app says so instead of a generic error.
 */
export function isSafariBrowser(userAgent: string): boolean {
    return /safari/i.test(userAgent) && !/chrome|chromium|crios|fxios|edg|opr|android/i.test(userAgent);
}

/** The Strom Research website (what it is, how to start). */
export const RESEARCH_SITE_URL = 'https://stromapp.info/research/';

/**
 * The Strom Research page in the app's language: `?lang=cs` / `?lang=de`,
 * English without a parameter. The ONE place the address is built — any
 * future parameter (e.g. a referrer tag) goes here and nowhere else.
 */
export function researchSiteUrl(lang: string): string {
    return lang === 'cs' || lang === 'de' ? `${RESEARCH_SITE_URL}?lang=${lang}` : RESEARCH_SITE_URL;
}

// ==================== SENDING CHANGES BACK ====================

/** The endpoints of a send bridge (`?send=`): its status and where to POST. */
export interface SendBridgeUrls {
    base: string;
    status: string;
    sync: string;
    /** POST {"reason": …} here whenever nothing will be sent, so the research stops waiting. */
    cancel: string;
}

/** Endpoints of the bridge at `raw` (`http://127.0.0.1:<port>/<token>`), or null. */
export function parseSendBridge(raw: unknown): SendBridgeUrls | null {
    const live = parseLiveBridge(raw);
    if (!live) return null;
    return { base: live.base, status: live.status, sync: `${live.base}/sync`, cancel: `${live.base}/cancel` };
}

/** A tree that could be sent: the open one, or the one changed last. */
export function pickSendDefault<T extends { id: string; changedAt?: string; lastModifiedAt?: string }>(
    trees: readonly T[],
    openTreeId: string | null
): T | null {
    if (trees.length === 0) return null;
    const open = trees.find(t => t.id === openTreeId);
    if (open) return open;
    const when = (t: T): number => Date.parse(t.changedAt ?? t.lastModifiedAt ?? '') || 0;
    return [...trees].sort((a, b) => when(b) - when(a))[0];
}

/** What names an exported GEDCOM's research (header lines, see researchHeaderLines). */
export interface ResearchHeaderInfo {
    id: string;
    head?: string;
    /** The tree's id in the app (`_STROM_APP_TREE`): the research keeps one send per app tree. */
    appTree?: string;
    /** How the research takes the user's transcripts (`_STROM_TRANSCRIPTS`; missing = lead). */
    transcripts?: 'lead' | 'evidence';
    /** The fingerprint of the tree as sent (`_STROM_SENT`): only on a send to the bridge. */
    sent?: string;
    /**
     * The browser that sends (`_STROM_CLIENT <id>` / `2 NAME <name>`, spec 094 K2.4): only on a send to
     * the bridge, never in an exported file. A research that does not know it skips it.
     */
    client?: DeviceClient;
    /**
     * The send whose copy this one builds on (`_STROM_SINCE R…`): written there,
     * its version not loaded here — this copy is that copy plus the edits since.
     * Only to a bridge that says `sync.since`.
     */
    since?: string;
    /**
     * The send this window's data surely hold (`_STROM_BASE R…`), 'unsure' when not known; written beside
     * `since` only, to a research with `sync.base` (SYNC_BASE_FEATURE). Older than `since`: what only puts an old
     * value back over another window's newer one is asked about there, never written.
     */
    standsOn?: string;
    /**
     * The research's sources deleted here in edit mode (`_STROM_SOURCE_DELETED S…`,
     * spec 117 §4): only to a research with `source.retract`, only those the
     * file really lacks (the exporter leaves out any still in the tree).
     */
    deletedSources?: readonly string[];
    /** People merged here into another person (`_STROM_MERGED P…` / `2 _INTO P…`), as remembered; the exporter keeps those that hold in the file. */
    merged?: readonly MergedPerson[];
}

/** What a file for the research can speak of only at times: each word is written when this file carries it (`_STROM_FIELDS`). */
export const SENT_FIELD_GROUPS = ['contact', 'titles', 'source.fields', 'citation.main', 'media.date', 'houses', 'place.map'] as const;

/**
 * `1 _STROM_FIELDS contact,titles,…`: a value of these missing from the file
 * was taken off; of a group not named the file says nothing. '' when none.
 */
export function sentFieldGroups(carried: Record<typeof SENT_FIELD_GROUPS[number], boolean>): string {
    const said = SENT_FIELD_GROUPS.filter(g => carried[g]);
    return said.length ? `1 _STROM_FIELDS ${said.join(',')}` : '';
}

/** At most this many `_STROM_SOURCE_DELETED` lines in one file (the research reads no more). */
export const SOURCE_DELETED_MOST = 50;

/** `_STROM_SENT` / `_STROM_APP_TREE` values: what the research accepts (at most 64 of [A-Za-z0-9._:-]). */
function headerToken(value: unknown): string | null {
    return typeof value === 'string' && /^[A-Za-z0-9._:-]{1,64}$/.test(value) ? value : null;
}

/** Longest device name kept (graphemes; the research cuts at the same length). */
const MAX_DEVICE_NAME = 60;

/**
 * A device as the research names it (`sends[].client`, `entries[].via`,
 * `conflicts[].sent.*.client`): `{ id, name? }`, checked. Untrusted: an id
 * not of the research's shape drops the whole device; the name is plain text
 * (control and direction characters out, at most 60 graphemes), left out when
 * empty or not text. Null: none said.
 */
export function sanitizeResearchClient(value: unknown): DeviceClient | null {
    const r = asRecord(value);
    const id = r ? headerToken(r.id) : null;
    if (!r || !id) return null;
    const name = deviceNameText(r.name);
    return name ? { id, name } : { id };
}

/** A device's name as plain text ('' = none): NFC, no control or bidi characters, one line, at most 60 graphemes. */
function deviceNameText(value: unknown): string {
    if (typeof value !== 'string') return '';
    // eslint-disable-next-line no-control-regex
    const flat = value.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]+/g, ' ')
        .replace(/\s+/g, ' ').trim();
    // A broken name (a replacement character, half of a surrogate pair): none, as the research takes it.
    if (!flat || flat.includes('�') || /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(flat)) return '';
    const g = graphemes(flat);
    return g.length <= MAX_DEVICE_NAME ? flat : g.slice(0, MAX_DEVICE_NAME).join('').trim();
}

/** The header lines that tie an exported GEDCOM to its research. */
export function researchHeaderLines(link: ResearchHeaderInfo | null | undefined): string[] {
    const id = normalizeResearchId(link?.id);
    if (!id) return [];
    const head = isResearchHead(link?.head);
    const appTree = headerToken(link?.appTree);
    const sent = headerToken(link?.sent);
    // The sending browser: only on a send to the bridge (the caller gives it then), never in a file.
    const client = link?.client ? sanitizeResearchClient(link.client) : null;
    const since = headerToken(link?.since);
    const standsOn = headerToken(link?.standsOn);
    const deleted = [...new Set((link?.deletedSources ?? []).filter(s => typeof s === 'string' && /^S\d{1,9}$/.test(s)))].slice(0, SOURCE_DELETED_MOST);
    return [
        `1 ${STROM_TREE_TAG} ${id}`,
        ...(head ? [`1 ${STROM_HEAD_TAG} ${head}`] : []),
        ...deleted.map(s => `1 _STROM_SOURCE_DELETED ${s}`),
        ...(link?.merged ?? []).slice(-MERGED_MOST).flatMap(m => [`1 _STROM_MERGED ${m.from}`, `2 _INTO ${m.into}`]),
        ...(appTree ? [`1 _STROM_APP_TREE ${appTree}`] : []),
        ...(link?.transcripts === 'evidence' || link?.transcripts === 'lead' ? [`1 _STROM_TRANSCRIPTS ${link.transcripts}`] : []),
        ...(sent ? [`1 _STROM_SENT ${sent}`] : []),
        ...(client ? [`1 _STROM_CLIENT ${client.id}`, ...(client.name ? [`2 NAME ${client.name}`] : [])] : []),
        ...(since ? [`1 _STROM_SINCE ${since}`] : []),
        ...(since && standsOn ? [`1 _STROM_BASE ${standsOn}`] : []),
        // `1 _STROM_SEX_U Y` follows in every file the app writes (src/ged-exporter.ts STROM_SEX_U_LINE).
    ];
}

/** The `research` field of a JSON export / import: `{ id, head? }`, checked. */
export function sanitizeResearchField(value: unknown): { id: string; head?: string } | null {
    const r = asRecord(value);
    const id = normalizeResearchId(r?.id);
    if (!id) return null;
    const head = isResearchHead(r?.head);
    return head ? { id, head } : { id };
}

/** The bridge's answer to a sync: `{ ok, input, changes }` or `{ error }`. Untrusted. */
export interface SyncReply extends SyncDeletedSaid {
    ok: boolean;
    changes: number | null;
    error: string;
    /** The send waits in the research's inbox (true) or was written at once (false); null: not said. */
    inbox: boolean | null;
    /** The research's mark of this send ("R20261002143205123-a1b2"; '' = not said): find it in `/status.sends`. */
    intake: string;
    /** The commit the write made (written at once; '' = not said or nothing written). */
    head: string;
    /** What of `changes` was written (the rest only reported); null: not said. */
    applied: number | null;
    /** Still writing (202): the end comes in the status. */
    pending: boolean;
    /** Conflicts the send left to decide (null: not said). */
    conflicts: number | null;
    /** The persons those conflicts are about (research refs), when it says. */
    conflictPersons: string[];
    /** The conflicts themselves (research ids "X0002"), when it says. */
    conflictIds: string[];
    /** Those of them decidable from the app by a side (`take: true`). */
    conflictTakeIds: string[];
    /** Things the send lacked that the research kept (an archive takes away only what this app tree had). */
    kept: number | null;
    /** The technical reason of a send not written (`reason`, English; '' = not said): shown as details. */
    reason: string;
    /**
     * Changes the research could not write and skipped, the rest written (`skipped: [{n, kind, why}]`, 1.12);
     * with `sync.notWritten.codes` each with its stable `code` and `params` (else '' and {}).
     */
    skipped: { kind: string; why: string; code: string; params: Record<string, string>; names?: Record<string, string>; person?: string; family?: string; fact?: string }[];
    /** The refusal's stable code (`code`, 1.12: `tree.no-ids` …; '' = not said). */
    code: string;
    /** Sends the research took back after the state this copy was made from (`undoneSince`, their marks; 1.12). */
    undoneSince: string[];
    /** Changes of the copy left out because a send taken back brought them (`takenBack`, 1.12.0-rc.19); null: not said. */
    takenBack: number | null;
    /** Every change not written and why (`notWritten`, 1.12.0-rc.25): taken back, kept by an archive, only reported, to pick. */
    notWritten: SyncNotWritten[];
    /**
     * Whether a person comes back or goes (`fact: "PERSON"` conflicts decidable by a side, `sync.removed`):
     * one per person, the fact conflicts of that person with it (personConflictsOf).
     */
    personConflicts: SyncPersonConflict[];
    /** The research's numbers for the people and sources this send added, by the sent file's xrefs (`ids`, 1.12.0-rc.26). */
    ids: AdoptIds | null;
    /** How the research took each source sent as an entry of a reading (`readings`, `read.sync`). */
    readings: SyncReading[];
    /** What it wrote of the tree's own files (`media`, spec 108: a research with `media.app`); [] = none said. */
    media: SyncMediaWritten[];
    /** How many of them it wrote in all (the listed ones at least; 0 = none). */
    mediaCount: number;
    /** The sources deleted in the app it retracted with this write (`retracted`, spec 117 §4; S ids); [] = none said. */
    retracted: string[];
    /**
     * The two sends a conflict is between (`conflicts[].sent`, spec 094 K2.4): an edit from one device
     * against an edit from another. [] = none said (an older research, or only conflicts with the research's own value).
     */
    conflictSent: SyncConflictSent[];
    /** The one question about the people the file sent does not have (`missing`, `waiting.missing`); absent: none asked. */
    missing?: SyncMissingSaid;
}

/**
 * A conflict between two sends (`conflicts[].sent`): `earlier` the send whose value stands in the
 * research (`sent.research`, its input I… when said), `later` this send (`sent.user`). A side's
 * `client` is absent when that send carried none (an older app): then it is "an earlier / the later send".
 */
export interface SyncConflictSent {
    /** The research's conflict ("X0007"). */
    id: string;
    earlier: { client?: DeviceClient; input?: string };
    later: { client?: DeviceClient };
}

/** Most conflicts with their two sends taken from one answer. */
const MAX_CONFLICT_SENT = 20;

/** The `sent` of a list of conflicts (at most 20, each conflict once); a conflict without `sent` is left out. Untrusted. */
export function conflictSentOf(value: unknown): SyncConflictSent[] {
    if (!Array.isArray(value)) return [];
    const out: SyncConflictSent[] = [];
    for (const item of value.slice(0, MAX_ITEMS)) {
        if (out.length >= MAX_CONFLICT_SENT) break;
        const r = asRecord(item);
        const id = r ? researchConflictRef(r.id ?? r.conflict) : null;
        const sent = r ? asRecord(r.sent) : null;
        const later = sent ? asRecord(sent.user) : null;
        const earlier = sent ? asRecord(sent.research) : null;
        if (!id || !sent || (!later && !earlier) || out.some(c => c.id === id)) continue;
        const earlierClient = earlier ? sanitizeResearchClient(earlier.client) : null;
        const laterClient = later ? sanitizeResearchClient(later.client) : null;
        const input = earlier && typeof earlier.input === 'string' && /^I\d{1,9}$/.test(earlier.input) ? earlier.input : '';
        out.push({
            id,
            earlier: { ...(earlierClient ? { client: earlierClient } : {}), ...(input ? { input } : {}) },
            later: laterClient ? { client: laterClient } : {},
        });
    }
    return out;
}

/** The kinds of a change of the tree's own files a write names (`media[].kind`, spec 108). */
export const MEDIA_WRITTEN_KINDS = ['media.photo', 'media.photo.removed', 'media.couplePhoto', 'media.couplePhoto.removed',
    'media.attachment', 'media.attachment.removed', 'media.edit', 'media.link', 'media.unlink'] as const;
export type MediaWrittenKind = typeof MEDIA_WRITTEN_KINDS[number];

/**
 * One change of the tree's own files a write wrote (`media[]` of a send's
 * answer and of `/status.sends`, spec 108): a portrait, a couple's photo or
 * an attachment added, replaced or taken off, its details edited, or its place
 * at an event or a source given or taken. Its place: a person ("P0001"), a
 * couple ("F0003") or a source ("S0012") — at least one —, at an event its
 * owner and the event ("E0042"); `record` the research's record of the file.
 */
export interface SyncMediaWritten {
    kind: MediaWrittenKind;
    person: string;
    family: string;
    source: string;
    event: string;
    /** The research's record of the file ("I0042"). */
    record: string;
    /** The file's title, the user's ('' = not said). */
    title: string;
    /** `media.edit`: what of the record changed ("title", "date"…); [] = not said. */
    fields: string[];
}

const MEDIA_KIND_SET: ReadonlySet<string> = new Set(MEDIA_WRITTEN_KINDS);

/**
 * The `media[]` of a send's answer or of `/status.sends`, checked (at most
 * `max`; untrusted): a known kind with its record and a place it is of, the
 * ids by their shape, the title as plain text, the edited fields as short
 * words. Anything else is left out.
 */
export function sanitizeMediaWritten(value: unknown, max = 200): SyncMediaWritten[] {
    const id = (v: unknown, shape: RegExp): string => typeof v === 'string' && shape.test(v.trim()) ? v.trim() : '';
    const out: SyncMediaWritten[] = [];
    for (const x of Array.isArray(value) ? value.slice(0, max) : []) {
        const r = asRecord(x);
        if (!r || typeof r.kind !== 'string' || !MEDIA_KIND_SET.has(r.kind)) continue;
        const record = id(r.record, /^I\d{1,9}$/);
        const person = id(r.person, /^P\d{1,9}$/);
        const family = id(r.family, /^F\d{1,9}$/);
        const source = id(r.source, /^S\d{1,9}$/);
        if (!record || (!person && !family && !source)) continue;
        out.push({
            kind: r.kind as MediaWrittenKind, person, family, source, event: id(r.event, /^E\d{1,9}$/), record,
            title: cleanText(r.title, 200),
            fields: Array.isArray(r.fields)
                ? [...new Set(r.fields.slice(0, 12).filter((f): f is string => typeof f === 'string' && /^[a-z][a-zA-Z]{0,19}$/.test(f)))] : [],
        });
    }
    return out;
}

/** How many a list said it holds (`mediaCount`, `media` of an answer without one): never fewer than kept. */
function mediaCountOf(value: unknown, items: unknown, kept: number): number {
    const said = asCount(value);
    const listed = Array.isArray(items) ? Math.min(items.length, 1_000_000) : 0;
    return Math.max(kept, said ?? listed);
}

/**
 * One source sent as an entry of a reading (`_STROM_READING`): taken as that
 * reading's entry (`ok`), or not (`code`: `reading.none` | `reading.state` |
 * `reading.sha` | `reading.entry`) — then the research keeps it as a source
 * of the app's own.
 */
export interface SyncReading {
    /** The source's xref in the sent file ("@X9@"), or the research's "S0012". */
    source: string;
    read: string;
    ok: boolean;
    entry: string;
    /** The transcription sent differs from the reading's. */
    edited: boolean;
    code: string;
}

/** The `readings` of a sync's answer, checked (at most 200). */
export function sanitizeSyncReadings(value: unknown): SyncReading[] {
    if (!Array.isArray(value)) return [];
    const out: SyncReading[] = [];
    for (const item of value.slice(0, 200)) {
        const r = asRecord(item);
        if (!r) continue;
        const source = typeof r.source === 'string' && /^(@[A-Za-z0-9_-]{1,20}@|S\d{1,9})$/.test(r.source) ? r.source : '';
        const read = typeof r.read === 'string' && /^D\d{14}-[0-9a-f]{4}$/.test(r.read) ? r.read : '';
        if (!source && !read) continue;
        out.push({
            source, read,
            ok: r.ok === true,
            entry: typeof r.entry === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,20}$/.test(r.entry) ? r.entry : '',
            edited: r.edited === true,
            code: typeof r.code === 'string' && /^[a-z0-9.-]{1,40}$/.test(r.code) ? r.code : '',
        });
    }
    return out;
}

/** One change a send carried that the research did not write (`notWritten[]`). */
export interface SyncNotWritten {
    kind: string;
    /** The research's person ("P0012") / family ("F0003") / fact ("BIRT"), when said. */
    person: string;
    family: string;
    fact: string;
    /** `removed`: the person was removed in the research by an earlier send (`sync.removed`), nothing of them written. */
    why: 'takenBack' | 'kept' | 'report' | 'pick' | 'removed' | '';
    /** The send that removed them (the research's "I0042"; '' = not said), with `why: removed`. */
    removedBy: string;
    /** The person's name as the research says it (`child.gone` from rc.41): shown when the tree has no such person. */
    name: string;
    /** A source's change (1.18): the research's "S0012", or the sent file's "@S12@" of one it does not have; '' none. */
    source: string;
    /** A place's coordinates (`place.coords`, 1.18): the place's name as the file has it; '' none. */
    place: string;
    /**
     * Its stable code (`sync.notWritten.codes`: `cite.olderApp`, `main.notCarried`, `kept` …; '' = not said,
     * or a research without the feature): the app words the reason by it, never from `why`.
     */
    code: string;
    /** What it is about by the code (`person`, `family`, `fact`, `event`, `source`, `child`, `send`, `sync`, `place`…); {} = none. */
    params: Record<string, string>;
    /**
     * The sources the change cited that went unwritten with it (`cites`, a new citation of a fact): the research's
     * "S0012" or the sent file's "@S12@", at most 20; only with `sync.notWritten.codes`, absent = none.
     */
    cites?: string[];
}

/** `/status.features`: every not-written and skipped change of a send's answer (and of `/status.sends`) carries `code` + `params`. */
export const SYNC_NW_CODES_FEATURE = 'sync.notWritten.codes';

/** A not-written change's code: letters, digits, dots and dashes ("cite.olderApp", "person.no-match"). */
function nwCode(value: unknown): string {
    return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9.-]{0,47}$/.test(value) ? value : '';
}

/** What each param of a not-written change may hold (the research's ids, a tag, a place's name). */
const NW_PARAM: Record<string, RegExp> = {
    person: /^P\d{1,9}$/, child: /^P\d{1,9}$/, family: /^F\d{1,9}$/, fact: /^[A-Z_]{2,8}$/, event: /^E\d{1,9}$/,
    source: /^(S\d{1,9}|@[A-Za-z0-9_-]{1,20}@)$/, send: /^R[0-9A-Za-z-]{1,40}$/, sync: /^I\d{1,9}$/,
};

/** The `params` of a not-written change, checked: known keys by their shape, any other short word as text (at most 12). */
function nwParams(value: unknown): Record<string, string> {
    const r = asRecord(value);
    if (!r) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(r).slice(0, 12)) {
        if (!/^[a-z][a-zA-Z]{0,19}$/.test(k) || typeof v !== 'string') continue;
        const shape = NW_PARAM[k];
        const t = shape ? (shape.test(v.trim()) ? v.trim() : '') : cleanText(v, 200);
        if (t) out[k] = t;
    }
    return out;
}

/** The `cites` of a not-written change: the sources by the shape of `params.source`, each once, at most 20. */
function nwCites(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out = new Set<string>();
    for (const v of value.slice(0, 20)) {
        const t = typeof v === 'string' ? v.trim() : '';
        if (NW_PARAM.source.test(t)) out.add(t);
    }
    return [...out];
}

/** The reasons an older research says in `why`, also told by a code of the same meaning (`person.removed`: `removed`). */
const NW_WHY_OF_CODE: Record<string, SyncNotWritten['why']> = {
    takenBack: 'takenBack', kept: 'kept', report: 'report', pick: 'pick', 'person.removed': 'removed',
};

/**
 * The `notWritten[]` of a send's answer or of `/status.sends`, checked (at most `max`). With `codes`
 * (`sync.notWritten.codes`) each keeps its code and params, and what it is about comes from the
 * params where the item does not say it itself; without, exactly as before (no code, no params).
 */
export function sanitizeNotWritten(value: unknown, codes: boolean, max = 200): SyncNotWritten[] {
    return (Array.isArray(value) ? value.slice(0, max) : [])
        .map(x => asRecord(x)).filter((x): x is Record<string, unknown> => !!x)
        .map(x => {
            const code = codes ? nwCode(x.code) : '';
            const params = codes ? nwParams(x.params) : {};
            const cites = codes ? nwCites(x.cites) : [];
            const of = (key: string): unknown => x[key] ?? params[key];
            const said = x.why === 'takenBack' || x.why === 'kept' || x.why === 'report' || x.why === 'pick' || x.why === 'removed' ? x.why : '';
            const why = said || NW_WHY_OF_CODE[code] || '';
            return {
                kind: cleanText(x.kind, 40),
                person: typeof of('person') === 'string' && /^P\d{1,9}$/.test(of('person') as string) ? of('person') as string : '',
                family: typeof of('family') === 'string' && /^F\d{1,9}$/.test(of('family') as string) ? of('family') as string : '',
                fact: typeof of('fact') === 'string' && /^[A-Z_]{2,8}$/.test(of('fact') as string) ? of('fact') as string : '',
                why,
                removedBy: why === 'removed' ? researchIntakeRef(x.removedBy ?? params.sync) ?? '' : '',
                name: cleanText(x.name, 120),
                source: typeof of('source') === 'string' && /^(S\d{1,9}|@[A-Za-z0-9_-]{1,20}@)$/.test(of('source') as string) ? of('source') as string : '',
                place: cleanText(of('place'), 200),
                code, params,
                ...(cites.length ? { cites } : {}),
            };
        });
}

/** Whom and what a skipped change is of, when the research says: the names of the numbers in its params, the person or family, the fact. */
function skippedAbout(x: Record<string, unknown>): { names?: Record<string, string>; person?: string; family?: string; fact?: string } {
    const names = Object.entries(asRecord(x.names) ?? {}).slice(0, 10)
        .flatMap(([ref, name]): [string, string][] => /^[PF]\d{1,9}$/.test(ref) && cleanText(name, 120) ? [[ref, cleanText(name, 120)]] : []);
    const of = (v: unknown, shape: RegExp): string => typeof v === 'string' && shape.test(v) ? v : '';
    const person = of(x.person, /^P\d{1,9}$/), family = of(x.family, /^F\d{1,9}$/), fact = of(x.fact, /^[A-Z_]{2,8}$/);
    return { ...(names.length ? { names: Object.fromEntries(names) } : {}), ...(person ? { person } : {}), ...(family ? { family } : {}), ...(fact ? { fact } : {}) };
}

/** The `skipped[]` of a send's answer or of `/status.sends`, checked (at most 50); `code` + `params` only with `codes`. */
export function sanitizeSkipped(value: unknown, codes: boolean): SyncReply['skipped'] {
    return (Array.isArray(value) ? value.slice(0, 50) : [])
        .map(x => asRecord(x)).filter((x): x is Record<string, unknown> => !!x)
        .map(x => ({ kind: cleanText(x.kind, 40), why: cleanText(x.why, 300),
            code: codes ? nwCode(x.code) : '', params: codes ? nwParams(x.params) : {}, ...(codes ? skippedAbout(x) : {}) }));
}

/** `research.link`: the folder that is a link, and where it leads ("/v/tree → /w"), for the refusal's details. */
function linkedFolder(value: unknown): string {
    const p = asRecord(value);
    return [cleanText(p?.folder, 300), cleanText(p?.to, 300)].filter(Boolean).join(' → ');
}

/**
 * A send's answer, checked. `features`: the research's `/status.features` — what
 * it did not write and what it skipped keep their codes only with
 * `sync.notWritten.codes`.
 */
export function sanitizeSyncReply(value: unknown, features?: readonly string[] | null): SyncReply {
    const codes = !!features?.includes(SYNC_NW_CODES_FEATURE);
    const r = asRecord(value);
    if (!r) return { ok: false, changes: null, error: '', inbox: null, intake: '', head: '', applied: null, pending: false, conflicts: null, conflictPersons: [], conflictIds: [], conflictTakeIds: [], kept: null, reason: '', skipped: [], code: '', undoneSince: [], takenBack: null, notWritten: [], personConflicts: [], ids: null, readings: [], media: [], mediaCount: 0, retracted: [], conflictSent: [] };
    const idsRec = asRecord(r.ids);
    const idPersons = adoptIdMap(idsRec?.persons, /^P\d{1,9}$/);
    const idSources = adoptIdMap(idsRec?.sources, /^S\d{1,9}$/);
    const media = sanitizeMediaWritten(r.media);
    return {
        ok: r.ok === true,
        changes: asCount(r.changes),
        error: cleanText(r.error),
        inbox: typeof r.inbox === 'boolean' ? r.inbox : null,
        intake: headerToken(r.intake) ?? '',
        head: isResearchHead(r.head) ?? '',
        applied: asCount(r.applied),
        pending: r.pending === true,
        conflicts: conflictCount(r.conflicts),
        conflictPersons: conflictPersons(r.conflicts),
        conflictIds: conflictIds(r.conflicts),
        conflictTakeIds: conflictTakeIds(r.conflicts),
        kept: asCount(r.kept),
        reason: cleanText(r.reason, 400) || (r.code === 'research.link' ? linkedFolder(r.params) : ''),
        skipped: sanitizeSkipped(r.skipped, codes),
        code: typeof r.code === 'string' && /^[a-z0-9.-]{1,40}$/.test(r.code) ? r.code : '',
        undoneSince: Array.isArray(r.undoneSince)
            ? r.undoneSince.slice(0, 30).map(v => headerToken(v)).filter((v): v is string => !!v) : [],
        takenBack: asCount(r.takenBack),
        notWritten: sanitizeNotWritten(r.notWritten, codes),
        personConflicts: personConflictsOf(r.conflicts),
        ids: Object.keys(idPersons).length || Object.keys(idSources).length ? { persons: idPersons, sources: idSources } : null,
        readings: sanitizeSyncReadings(r.readings),
        media,
        mediaCount: mediaCountOf(r.mediaCount, r.media, media.length),
        retracted: retractedSources(r.retracted),
        conflictSent: conflictSentOf(r.conflicts),
        ...(features?.includes(SYNC_DELETED_FEATURE) ? sanitizeDeletedSaid(r) : {}),
        ...(features?.includes(WAITING_MISSING_FEATURE) ? missingSaid(r) : {}),
    };
}

/** The `retracted` of a write (sources deleted in the app, retracted by it): research source ids, each once, at most 50. */
export function retractedSources(value: unknown): string[] {
    return Array.isArray(value)
        ? [...new Set(value.slice(0, 200).filter((v): v is string => typeof v === 'string' && /^S\d{1,9}$/.test(v.trim())).map(v => v.trim()))].slice(0, SOURCE_DELETED_MOST)
        : [];
}

/** `/status.features`: a send's answer says a person removed by an earlier send (`why: removed`) and asks whether they come back or go. */
export const SYNC_REMOVED_FEATURE = 'sync.removed';

/**
 * Whether a person comes back or goes, as a send's answer asks it: a
 * `fact: "PERSON"` conflict decidable by a side (`take: true`), its two sides
 * as the research words them (`user`: the app's side — edited, or removed;
 * `research`: the research's). Fact conflicts of the same person are about a
 * person whose being there is still open: they go with it (`facts`), never a
 * second question. Asked again by a later send, it is the same id.
 */
export interface SyncPersonConflict {
    /** The research's conflict ("X0007"). */
    id: string;
    /** The research's person ("P0012"). */
    person: string;
    user: string;
    research: string;
    /** The fact conflicts of that person in the same answer (research ids). */
    facts: string[];
}

/**
 * The PERSON conflicts of a list of conflicts (at most 20), each id once, with that person's fact conflicts. Two
 * windows' questions about one person are two: told apart by their ids only.
 */
export function personConflictsOf(value: unknown): SyncPersonConflict[] {
    if (!Array.isArray(value)) return [];
    const items = value.slice(0, MAX_ITEMS).map(x => asRecord(x)).filter((x): x is Record<string, unknown> => !!x);
    const out: SyncPersonConflict[] = [];
    for (const r of items) {
        if (r.fact !== 'PERSON' || r.take !== true) continue;
        const id = researchConflictRef(r.id ?? r.conflict);
        const person = researchPersonRef(r.person);
        const sides = asRecord(r.sides);
        if (!id || !person || !sides || out.some(p => p.id === id)) continue;
        out.push({ id, person, user: cleanText(sides.user, 300), research: cleanText(sides.research, 300), facts: [] });
    }
    for (const r of items) {
        if (r.fact === 'PERSON') continue;
        const id = researchConflictRef(r.id ?? r.conflict);
        if (!id) continue;
        const person = researchPersonRef(r.person);
        for (const ask of out) if (ask.person === person && !ask.facts.includes(id) && ask.facts.length < 20) ask.facts.push(id);
    }
    return out.slice(0, 20);
}

/**
 * Only a faithful export names its research: the whole tree, every living
 * person as is, all content. The research compares what it sent with what
 * comes back — hidden living people, dropped images or notes would read as
 * edits and deletions.
 */
export function isFaithfulExport(privacy: string, content: { photos: boolean; attachments: boolean; notes: boolean; sources: boolean }): boolean {
    return privacy === 'full' && content.photos && content.attachments && content.notes && content.sources;
}

// ==================== "START RESEARCH WITH THIS TREE" ====================

/** What the research asks for at `GET <bridge>/adopt`: the tree by its token, and its own name. */
export interface AdoptOffer {
    token: string;
    name: string;
    /** The research tree's UUID, when it already made one. */
    tree: string | null;
    /** The tree comes from another browser: the research holds its transfer file (GET <bridge>/transfer, 1.12.1). */
    transfer: boolean;
    /** Until when the research waits for the hand-over (ISO), when it says. */
    until: string | null;
}

/** The adopt offer, or null when it does not carry a valid token. Untrusted. */
export function sanitizeAdoptOffer(value: unknown): AdoptOffer | null {
    const r = asRecord(value);
    const token = researchAdoptToken(r?.token);
    if (!r || !token) return null;
    const until = typeof r.until === 'string' && r.until.length <= 40 && Number.isFinite(Date.parse(r.until)) ? r.until : null;
    return { token, name: cleanText(r.name, MAX_NAME), tree: normalizeResearchId(r.tree), transfer: r.transfer === true, until };
}

/** The research's answer to the handed-over tree (see sanitizeAdoptReply). */
export interface AdoptReply {
    tree: string;
    head: string | null;
    ids: AdoptIds | null;
    /** It is still writing the tree (202): its version has nobody in it yet, `head` and `ids` are not known. */
    pending?: true;
}

/** The research's answer to the handed-over tree: its tree UUID and version, or null. Untrusted. */
export function sanitizeAdoptReply(value: unknown): AdoptReply | null {
    const r = asRecord(value);
    const tree = normalizeResearchId(r?.tree);
    if (!tree) return null;
    const ids = asRecord(r?.ids);
    const persons = adoptIdMap(ids?.persons, /^P\d{1,9}$/);
    const sources = adoptIdMap(ids?.sources, /^S\d{1,9}$/);
    if (r?.pending === true) return { tree, head: null, ids: null, pending: true };
    return { tree, head: isResearchHead(r?.head), ids: Object.keys(persons).length || Object.keys(sources).length ? { persons, sources } : null };
}

/**
 * `ids` of the research's answer to `POST /adopt` (1.12): what each record of
 * the file that went over became there, by that file's xrefs
 * (`{"@I1@": "P0001"}`, `{"@S1@": "S0001"}`).
 */
export interface AdoptIds {
    persons: Record<string, string>;
    sources: Record<string, string>;
}

/** One kind of `ids`: xref → the research's number, both checked (anything else is dropped). */
function adoptIdMap(value: unknown, idRe: RegExp): Record<string, string> {
    const r = asRecord(value);
    const out: Record<string, string> = {};
    if (!r) return out;
    for (const [xref, id] of Object.entries(r).slice(0, 200000)) {
        if (!/^@[A-Za-z0-9_]{1,40}@$/.test(xref) || typeof id !== 'string') continue;
        const v = id.trim();
        if (idRe.test(v)) out[xref] = v;
    }
    return out;
}

/** The kind of number the research's person numbers are (REFN > TYPE). */
export const RESEARCH_REFN_TYPE = 'strom-research';

/** The xrefs a GEDCOM export gave the records (see GedcomExportResult.xrefs). */
export interface ExportXrefs {
    persons: ReadonlyMap<string, string>;
    sources: ReadonlyMap<string, string>;
}

/** The app's source a sent file named by its xref ("@S12@"), or ''. */
export function sourceIdOfXref(xrefs: ExportXrefs, xref: string): string {
    for (const [id, x] of xrefs.sources) if (x === xref) return id;
    return '';
}

/**
 * The research's numbers onto the tree that went over (its `ids`, by the xrefs
 * of that file): every later send then names the research's own people, as
 * after opening its `tree.ged`. Returns the tree (a new object) and how many
 * people and sources got a number.
 */
export function applyAdoptIds(data: StromData, xrefs: ExportXrefs, ids: AdoptIds): { data: StromData; persons: number; sources: number } {
    const persons = { ...data.persons };
    let np = 0;
    for (const [id, xref] of xrefs.persons) {
        const refn = ids.persons[xref];
        const p = persons[id as PersonId];
        if (!refn || !p) continue;
        persons[id as PersonId] = { ...p, refn, refnType: RESEARCH_REFN_TYPE };
        np++;
    }
    let ns = 0;
    const sources = data.sources ? { ...data.sources } : undefined;
    if (sources) {
        for (const [id, xref] of xrefs.sources) {
            const refn = ids.sources[xref];
            if (!refn || !sources[id]) continue;
            sources[id] = { ...sources[id], refn };
            ns++;
        }
    }
    return { data: { ...data, persons, ...(sources ? { sources } : {}) }, persons: np, sources: ns };
}

/**
 * The tree as a new research takes it (strom-research://new, POST /adopt):
 * without the numbers another research gave its people and sources (a copy
 * of a research tree, a tree taken off its research, spec 139 K5.4). A
 * research reads `REFN P0012` (no TYPE, or TYPE strom-research) and
 * `REFN S0004` as its own: the new research would number such a person as
 * one of the file's under that number, and its answer (`ids`, by the file's
 * xrefs) would not name them — the copy would keep the old research's
 * numbers and send them as the new one's. Without them every person and
 * source goes as the file's own and gets the new research's number back.
 * Other numbers (an archive's, another program's) stay. Returns `data` when
 * nothing is left out, else a new object.
 */
export function withoutResearchNumbers(data: StromData): StromData {
    const personNumber = (p: { refn?: string; refnType?: string }): boolean =>
        !!p.refn && /^P\d{4,}$/.test(p.refn.trim()) && (!p.refnType || p.refnType === RESEARCH_REFN_TYPE);
    const sourceNumber = (s: { refn?: string }): boolean => !!s.refn && /^S\d{4,}$/.test(s.refn.trim());
    const persons = Object.values(data.persons).some(p => p && personNumber(p));
    const sources = Object.values(data.sources ?? {}).some(s => s && sourceNumber(s));
    if (!persons && !sources) return data;
    const out: StromData = { ...data };
    if (persons) {
        out.persons = Object.fromEntries(Object.entries(data.persons).map(([id, p]) => {
            if (!p || !personNumber(p)) return [id, p];
            const { refn: _refn, refnType: _type, ...rest } = p;
            return [id, rest];
        })) as StromData['persons'];
    }
    if (sources && data.sources) {
        out.sources = Object.fromEntries(Object.entries(data.sources).map(([id, src]) => {
            if (!src || !sourceNumber(src)) return [id, src];
            const { refn: _refn, ...rest } = src;
            return [id, rest];
        })) as StromData['sources'];
    }
    return out;
}

/**
 * The research's numbers from a send's answer (`ids`, by the sent file's
 * xrefs) onto the people and sources that have none yet — never over a number
 * one has. Returns the tree (a new object, or the same when nothing changed).
 */
export function applySyncIds(data: StromData, xrefs: ExportXrefs, ids: AdoptIds): { data: StromData; changed: number } {
    const missing = (refn: string | undefined): boolean => !refn || !refn.trim();
    const persons = new Map([...xrefs.persons].filter(([id]) => missing(data.persons[id as PersonId]?.refn)));
    const sources = new Map([...xrefs.sources].filter(([id]) => missing(data.sources?.[id]?.refn)));
    const out = applyAdoptIds(data, { persons, sources }, ids);
    const changed = out.persons + out.sources;
    return { data: changed ? out.data : data, changed };
}

/**
 * Does the tree name the research's people? False for a copy that went over
 * and never got their numbers (no person with a research REFN while it has
 * people): a send of it would read there as a second family tree.
 */
export function holdsResearchIds(data: StromData): boolean {
    const people = Object.values(data.persons ?? {}).filter(p => p && !p.isPlaceholder);
    return people.length === 0 || people.some(p => !!p.refn && /^P\d{1,9}$/.test(p.refn.trim()));
}

/** Whether the tree has anyone in it ("?" stands for nobody). */
export function hasPeople(data: StromData | null | undefined): boolean {
    for (const id in data?.persons ?? {}) {
        const p = data!.persons[id as PersonId];
        if (p && !p.isPlaceholder) return true;
    }
    return false;
}

/** A name as both sides compare it: diacritics, case and spacing aside; every word kept (one letter, a digit). */
function foldName(v: string | undefined): string {
    return (v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * The research's numbers onto a copy that went over without them (neither
 * the hand-over's `ids` nor the research's version came): each person of the
 * research's version is matched to the state that went over, and the number
 * is set on the current tree's person of that id, edits since kept. People go
 * in rounds, each taking only a match unique on both sides among those still
 * unmatched: name, sex and dates; then name and dates (the research may write
 * the sex otherwise); then the whole name alone; then namesakes by the names
 * of their parents and partners, and those alike in that too by their order:
 * the research numbers the people of a file as they come in it, so the n-th
 * of them here is the n-th there (only when both sides have as many). Sources by title, archive,
 * page and wording. Returns the tree and how many people got a number.
 */
export function researchIdsByContent(current: StromData, handedOver: StromData, research: StromData): { data: StromData; persons: number; sources: number } {
    type P = StromData['persons'][PersonId];
    const norm = (v: string | undefined): string => (v ?? '').trim().toLowerCase();
    const name = (p: P): string => foldName(`${p.firstName ?? ''} ${p.lastName ?? ''}`);
    const personRounds: ((p: P) => string)[] = [
        p => [name(p), norm(p.gender), norm(p.birthDate), norm(p.deathDate)].join('\u0000'),
        p => [name(p), norm(p.birthDate), norm(p.deathDate)].join('\u0000'),
        p => name(p),
    ];
    const sourceKey = (src: Source): string =>
        [src.title, src.repository, sourcePlaceKey(src), src.transcript].map(norm).join('\u0000');
    const unique = <T>(records: [string, T][], key: (r: T) => string): Map<string, string> => {
        const seen = new Map<string, string | null>();
        for (const [id, r] of records) {
            const k = key(r);
            seen.set(k, seen.has(k) ? null : id);
        }
        const out = new Map<string, string>();
        for (const [k, id] of seen) if (id) out.set(k, id);
        return out;
    };
    const live = (d: StromData) => Object.entries(d.persons ?? {}).filter(([, p]) => p && !p.isPlaceholder) as [string, P][];
    let before = live(handedOver);
    let theirs = live(research).filter(([, p]) => !!p.refn?.trim());
    const persons = { ...current.persons };
    let np = 0;
    for (const key of personRounds) {
        const mine = unique(before, key);
        const matched = new Set<string>();
        const taken = new Set<string>();
        for (const [k, rid] of unique(theirs, key)) {
            const id = mine.get(k) as PersonId | undefined;
            if (!id) continue;
            matched.add(rid);
            taken.add(id);
            const p = persons[id];
            const refn = research.persons[rid as PersonId]?.refn?.trim();
            if (!p || !refn || p.refn) continue;
            persons[id] = { ...p, refn, refnType: RESEARCH_REFN_TYPE };
            np++;
        }
        before = before.filter(([id]) => !taken.has(id));
        theirs = theirs.filter(([id]) => !matched.has(id));
    }
    // Namesakes left: as many on both sides with the same family around them, matched in their order.
    const number = (p: P): number => Number(/^P(\d{1,9})$/.exec(p.refn?.trim() ?? '')?.[1] ?? Infinity);
    theirs.sort((a, b) => number(a[1]) - number(b[1]));
    const around = (d: StromData) => (p: P): string => {
        const names = (ids: readonly (PersonId | undefined)[]): string =>
            ids.map(id => (id && d.persons[id] && !d.persons[id].isPlaceholder ? name(d.persons[id]) : '')).filter(Boolean).sort().join('\u0002');
        const partners = (p.partnerships ?? []).map(u => d.partnerships?.[u]).filter(Boolean)
            .map(u => (d.persons[u.person1Id] === p ? u.person2Id : u.person1Id));
        return [personRounds[0](p), names(p.parentIds ?? []), names(partners)].join('\u0001');
    };
    const grouped = (records: [string, P][], key: (p: P) => string): Map<string, string[]> => {
        const out = new Map<string, string[]>();
        for (const [id, p] of records) {
            const k = key(p);
            const g = out.get(k);
            if (g) g.push(id); else out.set(k, [id]);
        }
        return out;
    };
    for (const [hereKey, thereKey] of [[around(handedOver), around(research)], [personRounds[0], personRounds[0]]]) {
        const mine = grouped(before, hereKey);
        const matched = new Set<string>();
        const taken = new Set<string>();
        for (const [k, rids] of grouped(theirs, thereKey)) {
            const ids = mine.get(k);
            if (!ids || ids.length !== rids.length) continue;
            ids.forEach((id, i) => {
                matched.add(rids[i]);
                taken.add(id);
                const p = persons[id as PersonId];
                const refn = research.persons[rids[i] as PersonId]?.refn?.trim();
                if (!p || !refn || p.refn) return;
                persons[id as PersonId] = { ...p, refn, refnType: RESEARCH_REFN_TYPE };
                np++;
            });
        }
        before = before.filter(([id]) => !taken.has(id));
        theirs = theirs.filter(([id]) => !matched.has(id));
    }
    let ns = 0;
    const sources = current.sources ? { ...current.sources } : undefined;
    if (sources) {
        const beforeSrc = unique(Object.entries(handedOver.sources ?? {}), sourceKey);
        const theirSrc = unique(Object.entries(research.sources ?? {}).filter(([, s]) => !!s.refn), sourceKey);
        for (const [k, rid] of theirSrc) {
            const id = beforeSrc.get(k);
            const refn = research.sources?.[rid]?.refn;
            if (!id || !sources[id] || sources[id].refn || !refn) continue;
            sources[id] = { ...sources[id], refn };
            ns++;
        }
    }
    return { data: { ...current, persons, ...(sources ? { sources } : {}) }, persons: np, sources: ns };
}

/** A one-time token for "Start research with this tree": 32 random bytes, base64url (43 characters). */
export function newAdoptToken(random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)): string {
    const bytes = random(new Uint8Array(32));
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
