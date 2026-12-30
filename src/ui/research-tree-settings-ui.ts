/**
 * "Research for this tree": how the research takes the user's transcripts
 * (lead — it checks them by its own reading; evidence — a transcript is the
 * first reading). Saved at once on the tree's research link and sent with the
 * next send (`_STROM_TRANSCRIPTS`). The switch does not reach back: sources
 * already sent keep their weight until the user ticks "Transcription
 * verified" on each, which the dialog says and links to. An archive takes
 * transcripts as leads: the setting is not offered there (nor sent), and is
 * kept for a switch to research. A research waiting for its agent has nobody
 * to weigh them: the setting is not offered there either.
 */

import { researchActionLabel, type ResearchNoteLink } from './research-open-mark.js';
import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { TreeId, ResearchTranscripts, ResearchSendMode, StromData } from '../types.js';
import {
    researchSchemeUrl, TERMINAL_CHOICE_FEATURE, STORIES_HISTORY_FEATURE, HYPOTHESES_DECIDE_FEATURE, TASK_REVIEW_AGENT_FEATURE, CENSUS_FEATURE, INTAKE_AUTO_FEATURE, SORT_CONFIRM_FEATURE, SORT_CONFIRM_APP_FEATURE, RUN_CONFIRM_FEATURE, REGIONS_AUTO_FEATURE, READ_TOGETHER_FEATURE,
    confirmSwitchLocked, researchDeviceAllows, researchLinkMark, researchUrlMark,
    booksOn, BOOKS_MIN_TASKS_DEFAULT, BOOKS_SAME_BOOK_DEFAULT, BOOKS_FIX_FEATURE, type ResearchHypothesesDecide, type LiveBooksSettings, type SortConfirm,
    type LiveBooks, type LiveWholeArchive, type LiveHouses, researchDeviceState,
} from '../research-link.js';
import { postBridgeStories, postBridgeHypotheses, postBridgeReadTask, postBridgeBooks, postBridgeCensus, postBridgeIntake, postBridgeSortConfirm, postBridgeRunConfirm, postBridgeRegionsAuto, postBridgeReadTogether,
    type BooksSettingBody, type ConfirmRaiseReason, postBridgeBooksWhole, postBridgeBooksFixPreview, postBridgeBooksFixApply, postBridgeBooksFixUndo,
    type WholeHave, type WholeWriteRefusal } from '../history-bridge.js';
import { booksSettingHtml, booksMinTasksInput, type BooksSettingNote, type WholeArchiveRow, type WholeChoice, type WholeFixView } from './books-setting-view.js';
import { bookTitle } from '../research-books.js';
import { BRIDGE_ANSWER_MS } from '../bridge-ask.js';
import { READ_SOURCE_TASK_FEATURE, type ReadTaskSetting } from '../research-read-task.js';
import { readTaskSettingHtml, type ReadTaskSettingNote } from './read-task-setting-view.js';
import { startPend, endPend, dropPend, pendAttrs, pendStatusHtml, pendRefusalHtml, clearPendRefusals } from './switch-pend.js';
import { agentDecidesHere } from './handover-decide-setting-ui.js';
import { agentSettingsOf, type AgentDefaultChange, type RunChoice, type RunChoices } from '../run-choices.js';
import {
    agentDefaultAfter, agentDefaultChange, agentDefaultRefusal, agentDefaultSaved, agentDefaultView,
    type AgentDefaultOption, type AgentDefaultRow,
} from './agent-default-view.js';
import { SECOND_PEND, secondReaderRefusal, secondReaderSaved, secondReaderSettingHtml, type SecondRow } from './second-reader-view.js';
import { SECOND_READER_FEATURE, secondReaderChoices, secondReaderDefault, type SecondMode, type SecondReader, type SecondReaderChange } from '../second-reader.js';
import type { ReadChoices } from '../read-choices.js';
import { agentRowText } from './research-browser-ui.js';
import { researchAutoState, patchResearchAutoState, researchSendPreviewSkipped, noteResearchSendPreviewSkipped, announcedResearchScheme } from '../research-device.js';
import { sourceReadingHash, unverifiedOlderSources, newTieSendMode } from '../research-sync.js';
import type { ResearchWriteHeld } from '../research-write-held.js';
import { MATERIAL_SORT_WHAT_FEATURE, MATERIAL_SAVE_REGIONS_FEATURE } from '../materials.js';
import { whenSegmentHtml } from './when-segment.js';
import { openHelpNear } from './help-ui.js';
import { HELP_LINKS_NEAR } from '../help/topics.js';
import { uiModule } from './module.js';
import { normalizeModal } from './modal-skeleton.js';
import { el, readTree, researchHere, liveSession } from './research-ui.js';
import { inDeviceMode, deviceComputerName } from './device-mode-ui.js';
import { researchDisplayName, researchSendMode, onBridgeStatus, lastBridgeStatus } from './research-sync-ui.js';
import { SettingsManager } from '../settings.js';
import { formatBytesShort } from './originals-ui.js';
import { isBetaBuildHere } from '../pwa.js';
import { runLimit, runLimitCap, runLimitLinkOn, runLimitOn } from '../research-runs.js';
import { postRunLimit, runLimitRaise, RUN_LIMIT_MIN, postAgentDefault, postSecondReader } from '../research-runs-write.js';
import { commandLine } from './research-live-ui.js';
import { houseStatus, houseFeature, setHousesAuto, setPrivatePictures } from '../house-bridge.js';
import { housesAutoConfirmOn, housesAutoEstimate, housesAutoSummary } from './houses-auto-view.js';
import { houseDiskFullText, houseRefusalReason, writeHeldText, writeRefusedText } from './house-write-said.js';

const SETTINGS_ID = 'research-tree-settings-modal';
const ASK_ID = 'research-mode-ask-modal';
const ASK_GROUP = 'research-ask-send-mode';
/** Trees whose one-time question was closed unanswered: asked again the next time the tree is opened. */
const askLater = new Set<TreeId>();

/**
 * "History in stories" (spec 1028 §7): the research's answer under the row
 * (`link`: its way on), the value asked until the research's status says it
 * (`want`), a write on its way (`busy`). Per research; forgotten with the dialog.
 */
const stories: { rid: string; note?: { text: string; link?: ResearchNoteLink }; want?: boolean; busy?: boolean; sending?: boolean } = { rid: '' };
let storiesListening = false;

/**
 * "Census records" (spec 106 §4.1): the same parts as `stories` — the sentence under the row (a refusal), the
 * value asked until the research's status says it (`want`) with the tasks set aside its reply said (`wantHeld`),
 * a write on its way (`busy`, `sending`), the row gone after the research said the tree is an archive (`gone`).
 */
const census: { rid: string; note?: string; want?: boolean; wantHeld?: number | null; busy?: boolean; sending?: boolean; gone?: boolean } = { rid: '' };

/**
 * "House history" (spec 030 §6, K6.1), the row under Census records in Sources: the same parts as `census`, the
 * tree of the dialog (`tree`: "Houses ›" only for the open tree) and its question open (`asking`).
 */
const houses: {
    rid: string; tree?: TreeId; note?: string; want?: boolean; wantHeld?: number | null; busy?: boolean; sending?: boolean; gone?: boolean; asking?: boolean;
    /** "For private use: also pictures without a free licence" (spec 145 T15): asked value, a write on its way, a refusal. */
    picWant?: boolean; picBusy?: boolean; picNote?: string;
} = { rid: '' };

/**
 * "The agent goes through files sent to the research by itself" (spec 130 K2.1, K1.3: batches, single files, scans): the same parts as `census` — the
 * sentence under the row (a refusal), the value asked until the research's status says it (`want`), a write on
 * its way (`busy`, `sending`), the row gone after the research said the tree is an archive (`gone`).
 */
const intake: { rid: string; note?: string; want?: boolean; busy?: boolean; sending?: boolean; gone?: boolean } = { rid: '' };

/**
 * "Propose frames of people and houses when processing photos" (spec 188 §9, `regions.auto`), in the same group as
 * `intake` and with its parts; its value `/status.regions.auto`, written with `POST /settings/regions`.
 */
const regionsAuto: { rid: string; note?: string; want?: boolean; busy?: boolean; sending?: boolean; gone?: boolean } = { rid: '' };

/**
 * "More questions in one reading" (spec 212 K2.4–K2.6), its own row under the second reader: the same parts as
 * `census`; its value `/status.readTogether.on`, written with `POST /settings/read-together`.
 */
const together: { rid: string; note?: string; want?: boolean; busy?: boolean; sending?: boolean; gone?: boolean } = { rid: '' };

/**
 * "Sort with the agent without asking" (spec 102 U8), in the same group as `intake`: the same parts, the sentence
 * under the row with the terminal's command when switching on was refused (403 `sort.raise`: only a person in the
 * research's terminal sets `no`).
 */
const sortConfirm: ConfirmSwitchState = { rid: '' };

/**
 * "Start the agent without confirming" (spec 123 P2, `run.confirm`): the computer's setting for all its researches,
 * read from `/status.work.confirm`; its own group under Materials, the same parts as `sortConfirm`.
 */
const runConfirm: ConfirmSwitchState = { rid: '' };

/** What came of writing a setting of processing (199). */
type ProcessingWrite = { ok: true; auto: boolean } | { ok: false; gone: boolean; note: string };

/** A "without asking" switch's state (`asking`: its confirmation dialog is open). */
interface ConfirmSwitchState {
    rid: string; note?: { text: string; command?: string | null; raise?: boolean }; want?: SortConfirm; busy?: boolean; sending?: SortConfirm;
    gone?: boolean; asking?: boolean;
}

/** The sentence of a refused raise to `no` (403 `*.raise`): only on the computer (a device), else the terminal's command. */
function raiseNote(raiseReason: ConfirmRaiseReason | undefined, command: string | undefined, askCost = false): NonNullable<ConfirmSwitchState['note']> {
    const h = strings.history;
    return raiseReason === 'device'
        ? { text: askCost ? h.askCostComputerOnly : h.confirmRaiseComputer }
        : { text: askCost ? h.askCostRaise : h.sortConfirmRaise, command: command ?? null, raise: true };
}

/**
 * The research is told what to do with the files (199: `material.sort.what` with `material.save.regions`): its
 * three settings of processing are one group (When, What, On a manual start); else the three rows as before.
 */
function processingOn(features: readonly string[]): boolean {
    return features.includes(MATERIAL_SORT_WHAT_FEATURE) && features.includes(MATERIAL_SAVE_REGIONS_FEATURE);
}

/** Forgets a "without asking" switch's state for the research `rid`. */
function resetConfirmSwitch(st: ConfirmSwitchState, rid: string): void {
    st.rid = rid;
    delete st.note; delete st.want; delete st.busy; delete st.sending; delete st.gone; delete st.asking;
}

/**
 * "Who decides hypotheses" (spec 060): the same parts as `stories` — the
 * research's answer under the row (`link`: its terminal confirms the agent),
 * the value asked until the status says it (`want`), a write on its way (`busy`).
 */
const hypos: {
    rid: string; note?: { text: string; link?: ResearchNoteLink; retry?: () => void; said?: boolean }; want?: ResearchHypothesesDecide; busy?: boolean;
    /** The choice on its way (6.1: shown at once, dashed). */
    sending?: ResearchHypothesesDecide;
    /** Its question ("Let the AI decide…?") is open. */
    asking?: boolean;
} = { rid: '' };

/**
 * "Task from a new reading" (spec 059 §4): the same parts as `hypos` — the note under the choices (the write on
 * its way, the research's confirmation, a refusal), the value asked until the status says it (`want`), the group open.
 */
const readTask: { rid: string; note?: ReadTaskSettingNote; want?: ReadTaskSetting; busy?: boolean; open?: boolean; retry?: ReadTaskSetting; said?: boolean } = { rid: '' };
/** The write states of the two choices (6.1, switch-pend). */
const HYPOS_PEND = 'tree:hypos';
const READ_TASK_PEND = 'tree:readtask';
const STORIES_PEND = 'tree:stories';
const CENSUS_PEND = 'tree:census';
const TOGETHER_PEND = 'tree:together';
const HOUSES_PEND = 'tree:houses';
const RUNS_PEND = 'tree:runs';

/**
 * "Agents at once, at most" (spec 126 U10 §5): the value asked until the research's status says it (`want`), the
 * value on its way (`sending`), the sentence under it (a refusal; `command`: the terminal command that raises it),
 * a research waiting for its agent (`away`: no row), a redraw held while the field is typed in (`stale`).
 */
const runsMax: { rid: string; want?: number; sending?: number; raise?: number; note?: { text: string; command?: string | null }; away?: boolean; stale?: boolean } = { rid: '' };

/**
 * The default agent, model and thoroughness (spec 181 §1): a write on its way (`sending`: its row, the values
 * shown at once, the switch), the research's answer until its status says the same (`answered`), the row lit
 * once saved (`changed`), a research waiting for its agent or said to be an archive (`away`: today's text) and
 * a redraw held while a select is open (`stale`).
 */
const agentDefault: {
    rid: string; away?: boolean; stale?: boolean; changed?: AgentDefaultRow;
    sending?: { row: AgentDefaultRow; shown: RunChoice; forTree: boolean };
    answered?: RunChoices;
} = { rid: '' };
/** The write state of each row (switch-pend), `research-agent:<row>`. */
const AGENT_PEND = 'research-agent:';
/** How long a saved row stays lit (as the Browser row's change). */
const AGENT_CHANGED_MS = 4000;
let agentChangedTimer: ReturnType<typeof setTimeout> | null = null;
const AGENT_SELECT_IDS: Record<Exclude<AgentDefaultRow, 'scope'>, string> = {
    agent: 'research-agent-select', model: 'research-model-select', effort: 'research-effort-select',
};
/**
 * The second reader of images (spec 193 §1–§3): a mode picked before a reader is chosen (`want`, only in this
 * window), a write on its way with the values shown at once, the row lit once saved, a redraw held while a
 * select has the focus (`stale`); `gone`: the research said the tree is an archive.
 */
const second: {
    rid: string; want?: SecondMode; stale?: boolean; gone?: boolean; changed?: SecondRow;
    sending?: { row: SecondRow; shown: SecondReader };
} = { rid: '' };
let secondChangedTimer: ReturnType<typeof setTimeout> | null = null;
const INTAKE_PEND = 'tree:intake';
const REGIONS_PEND = 'tree:regionsauto';
const SORT_CONFIRM_PEND = 'tree:sortconfirm';
const RUN_CONFIRM_PEND = 'tree:runconfirm';
/** How long the group stays highlighted when a link opens the dialog at it. */
const READ_TASK_FLASH_MS = 1500;

/**
 * "Books" (spec 105 §4): the same parts as `readTask` — the settings the research confirmed until its status says
 * them (`want`), the last write (`last`, for Try again), the number typed when it is not one (`invalid`), the group
 * gone after the research said the tree is an archive (`gone`), a redraw held while the number field has the focus
 * (`stale`) and the control a write came from (`focusId`).
 */
const books: {
    rid: string; note?: BooksSettingNote; want?: LiveBooksSettings; last?: BooksSettingBody; busy?: boolean; open?: boolean;
    invalid?: string; gone?: boolean; stale?: boolean; focusId?: string;
} = { rid: '' };

/**
 * "Whole book to download" in Books (spec 105 K6.2, K6.4), by archive host: the archive as a switch's answer said
 * it until the research's status says the same or WHOLE_WANT_MS passed (`want`: the research's status lags a few seconds
 * behind a write that changes no commit — the word lives in the settings folder), the switch's write on its
 * way (`busy`), its sentence (`note`), its last word (`last`, for Try again), the fix's preview (`fix`) and the
 * control to focus after a redraw (`focus`).
 */
const whole: {
    rid: string; want: Map<string, { a: LiveWholeArchive; at: number }>; busy: Set<string>;
    note: Map<string, { text: string; ok?: boolean; retry?: boolean }>; last: Map<string, WholeHave>; fix: Map<string, WholeFixView>;
    focus?: { host: string; sel: string };
} = { rid: '', want: new Map(), busy: new Set(), note: new Map(), last: new Map(), fix: new Map() };

/** How long a write's answer stands for the archive when the research's status still says the old state. */
const WHOLE_WANT_MS = 20_000;

/** The research's status says what the write's answer said (the person's word, the counts). */
function wholeAgrees(a: LiveWholeArchive, b: LiveWholeArchive): boolean {
    return a.have === b.have && (a.own === null) === (b.own === null) && (a.own?.have ?? null) === (b.own?.have ?? null)
        && a.fix === b.fix && a.undoable === b.undoable;
}

function wantWhole(h: string, a: LiveWholeArchive): void {
    whole.want.set(h, { a, at: Date.now() });
}

function resetWhole(rid: string): void {
    whole.rid = rid;
    whole.want.clear(); whole.busy.clear(); whole.note.clear(); whole.last.clear(); whole.fix.clear();
    delete whole.focus;
}

/** The segment's choice as the bridge's `have`. */
function wholeHaveOf(c: WholeChoice): WholeHave {
    return c === 'default' ? 'default' : c === 'yes';
}

/** The day of a word given ("1. 12. 2026"), '' when not a date. */
function wholeOwnDate(at: string): string {
    const t = Date.parse(at);
    if (!Number.isFinite(t)) return '';
    try { return new Intl.DateTimeFormat(getCurrentLanguage(), { day: 'numeric', month: 'numeric', year: 'numeric' }).format(new Date(t)); } catch { return ''; }
}

const BOOKS_FOCUSABLE = ['research-books-min', 'research-books-same', 'research-books-min-reset', 'research-books-same-reset', 'research-books-retry'];

/** The same four values (what the research keeps; its defaults aside). */
function sameBooksSettings(a: LiveBooksSettings, b: LiveBooksSettings): boolean {
    return a.minTasks === b.minTasks && a.minTasksOwn === b.minTasksOwn && a.sameBook === b.sameBook && a.sameBookOwn === b.sameBookOwn;
}

/** The settings as a write asks them (shown while it is on its way). */
function booksSettingsAsked(s: LiveBooksSettings, body: BooksSettingBody): LiveBooksSettings {
    if ('minTasks' in body) {
        return body.minTasks === 'default'
            ? { ...s, minTasks: s.minTasksDefault ?? BOOKS_MIN_TASKS_DEFAULT, minTasksOwn: false }
            : { ...s, minTasks: body.minTasks, minTasksOwn: true };
    }
    return body.sameBook === 'default'
        ? { ...s, sameBook: s.sameBookDefault ?? BOOKS_SAME_BOOK_DEFAULT, sameBookOwn: false }
        : { ...s, sameBook: body.sameBook, sameBookOwn: true };
}

/** A phone-sized or touch screen: short card texts, and a note instead of the effect box and the status line. */
function compactScreen(): boolean {
    try { return window.matchMedia?.('(max-width: 640px), (pointer: coarse)').matches ?? false; } catch { return false; }
}

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * The three ways changes go to the research, as cards (one checked), and the
 * three sentences under them: the same in "Research for this tree", the
 * hand-over and the one-time question. `recommended`: by hand with an agent,
 * by itself in an archive (newTieSendMode); `was` marks how it went so far
 * (the one-time question).
 */
export function researchSendModeCardsHtml(current: ResearchSendMode, compact = compactScreen(), name = 'research-send-mode', was?: ResearchSendMode,
    recommended: ResearchSendMode = 'manual'): string {
    const t = strings.treeSettings;
    const card = (value: ResearchSendMode, title: string, desc: string, recommended: boolean): string => `
            <label class="research-transcripts-card research-send-card sel-opt" data-sel-form="tile">
                <input type="radio" name="${name}" value="${value}"${value === current ? ' checked' : ''}>
                <span class="research-transcripts-text">
                    <span class="research-transcripts-title">${esc(title)}${recommended ? ` <span class="research-send-recommended">${esc(t.recommended)}</span>` : ''}${value === was ? ` <span class="research-send-was">${esc(t.askWas)}</span>` : ''}</span>
                    <span class="research-transcripts-desc">${esc(desc)}</span>
                </span>
            </label>`;
    return card('manual', t.manual, compact ? t.manualDescShort : t.manualDesc, recommended === 'manual')
        + card('auto', t.auto, compact ? t.autoDescShort : t.autoDesc, recommended === 'auto')
        + card('off', t.off, compact ? t.offDescShort : t.offDesc, false);
}

/**
 * The three sentences under the choice, each on its own line: on a quiet
 * box in the hand-over and the question (with where to change it later),
 * plain in "Research for this tree".
 */
export function researchSendPrinciplesHtml(inDialog = false): string {
    const t = strings.treeSettings;
    return `<div class="research-send-principles${inDialog ? ' is-boxed' : ''}">${t.principles.map(p => `<span>${esc(p)}</span>`).join('')}</div>`
        + (inDialog ? `<p class="research-send-later">${esc(t.changeLater)}</p>` : '');
}

/** The choice the cards hold now (each dialog has its own group: two open at once never share one). */
export function researchSendModeChecked(root: ParentNode, name: string): ResearchSendMode | null {
    const v = root.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value;
    return v === 'manual' || v === 'auto' || v === 'off' ? v : null;
}

/** Sources the research has when the tree switches to evidence: sent from here, or numbered by it. */
function sourcesAtSwitch(data: StromData, sent: Record<string, string> | undefined): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [id, src] of Object.entries(data.sources ?? {})) {
        if (!src?.transcript?.trim()) continue;
        if (sent?.[id] || src.refn) out[id] = sourceReadingHash(src);
    }
    return out;
}

export const researchTreeSettingsMethods = uiModule({
    /** ⋯ → Research → "Research for this tree…": the active tree. */
    researchActionTreeSettings(): void {
        this.closeActionsMenu();
        const id = TreeManager.getActiveTreeId();
        if (id) void this.showResearchTreeSettings(id);
    },

    /**
     * Research for this tree has its group "Work outside the directions":
     * a tree tied to a research that is not an archive and does not wait for
     * its agent. The overview offers its link to that group only then.
     */
    offLineSettingsOffered(treeId: string | null): boolean {
        const link = treeId ? TreeManager.getTreeMetadata(treeId as TreeId)?.research : undefined;
        // The tree's mode outside the lines is a setting: the computer's (spec 157 K2.2: `offline-tree`).
        if (!link || !researchDeviceAllows('offline-tree')) return false;
        return this.researchModeOf(link.id, link) !== 'archive' && !this.researchAgentAway(link.id, link);
    },

    /**
     * The dialog for a tree tied to a research that knows how a transcript weighs.
     * `group: 'books'` opens it at "Books", open and highlighted for a moment (Faster by downloading › Settings…).
     * `focus: 'runs-max'`: at "Most agents at once" (spec 126 U10), its field focused once the dialog has it.
     */
    async showResearchTreeSettings(treeId: TreeId, opts: { group?: 'books' | 'handover'; focus?: 'runs-max' } = {}): Promise<void> {
        const meta = TreeManager.getTreeMetadata(treeId);
        const link = meta?.research;
        if (!meta || !link) return;
        document.querySelectorAll(`#${SETTINGS_ID}`).forEach(el => el.remove());
        const t = strings.treeSettings;
        const current: ResearchTranscripts = link.transcripts === 'evidence' ? 'evidence' : 'lead';
        const option = (value: ResearchTranscripts, title: string, desc: string, isDefault: boolean): string => `
            <label class="research-transcripts-card sel-opt" data-sel-form="tile">
                <input type="radio" name="research-transcripts" value="${value}"${value === current ? ' checked' : ''}>
                <span class="research-transcripts-text">
                    <span class="research-transcripts-title">${esc(title)}${isDefault ? ` <span class="research-transcripts-default">${esc(t.default)}</span>` : ''}</span>
                    <span class="research-transcripts-desc">${esc(desc)}</span>
                </span>
            </label>`;
        const setup = researchHere() && this.researchLinkAvailable('setup') ? researchSchemeUrl('setup', { tree: link.id }, announcedResearchScheme()) : null;
        const s = strings.sync;
        const archive = this.researchModeOf(link.id, link) === 'archive';
        const modeLine = this.researchModeSinceLine(treeId);
        // The research runs in its beta channel (its status said so in this page; production says nothing).
        // Said in the beta app only: the public app ignores the field.
        const betaChannel = isBetaBuildHere() && this.researchStatusOf(link.id)?.channel === 'beta';
        // How changes go: a research that tells what it takes (an older one sends the old way only).
        const sendingShown = this.researchSyncCapable(link.id);
        const compact = compactScreen();
        const sendMode = researchSendMode(link);
        // A research waiting for its agent writes as an archive does.
        const agentAway = !archive && this.researchAgentAway(link.id, link);
        const effect = archive || agentAway ? t.effectArchive : this.researchReviewOn(link.id) ? t.effectReview : t.effectAgent;
        // Where the mode is switched, both ways (in the research, in a terminal): one sentence, the research a click away.
        const modeWhere = sendingShown && researchHere() ? (archive ? t.modeWhereArchive : agentAway ? t.modeWhereWaiting : t.modeWhereResearch) : '';
        const openUrl = modeWhere && this.researchLinkAvailable('open') ? researchSchemeUrl('open', { tree: link.id }, announcedResearchScheme()) : null;
        const modeWhereHtml = modeWhere ? `
                <p class="research-mode-where" id="research-mode-where"><span>${esc(modeWhere)}</span>${openUrl
                    ? ` <button type="button" class="link-button" id="research-mode-where-open">${researchActionLabel(s.openResearch, researchLinkMark('open'))}</button>` : ''}</p>` : '';
        // The terminal the research opens in is the research's own setting: one sentence, its settings a click away
        // (a research that chooses it); otherwise the settings stay a button beside Done.
        const terminalWhere = !!setup && !!this.researchStatusOf(link.id)?.features?.includes(TERMINAL_CHOICE_FEATURE);
        const terminalWhereHtml = terminalWhere ? `
                <p class="research-mode-where research-terminal-where" id="research-terminal-where"><span>${esc(t.terminalWhere)}</span> <button type="button" class="link-button research-settings-in-research" id="research-settings-in-research">${researchActionLabel(strings.research.settingsInResearch, researchLinkMark('setup'))}</button></p>` : '';
        const olderLine = sendingShown ? '' : this.researchOlderLineHtml('settings');
        const sendingHtml = !sendingShown ? (olderLine ? `<p class="research-older-line">${olderLine}</p>` : '') : `
                <fieldset class="research-transcripts research-send-mode">
                    <legend>${esc(t.sending)}</legend>
                    ${researchSendModeCardsHtml(sendMode, compact, undefined, undefined, newTieSendMode(archive || agentAway))}
                </fieldset>
                ${compact ? '' : `<p class="research-send-piled" id="research-send-piled" hidden></p>`}
                ${researchSendPrinciplesHtml()}
                ${compact
                    ? `<p class="research-send-device">${esc(t.deviceNote)}</p>`
                    : `<p class="research-not-retroactive research-send-effect" id="research-send-effect"><span class="research-not-retroactive-icon" aria-hidden="true">i</span><span>${esc(effect)}</span></p>
                       <div class="research-send-status" id="research-send-status" hidden></div>`}
                <p class="research-send-preview-off" id="research-send-preview-off" hidden>${esc(t.previewOff)} · <button type="button" class="link-button" id="research-send-preview-on">${esc(t.previewOn)}</button></p>`;
        // Originals: on a computer (not on a compact screen), for a research that tells what it takes.
        const mediaOn = link.sendMedia !== false;
        const takesMedia = !!this.researchMediaAccepts(link.id);
        const queue = this.originalsQueueLine();
        const mediaLine = SettingsManager.isEncryptionEnabled() ? strings.treeSettings.originalsEncrypted
            : !takesMedia ? strings.media.olderResearch : '';
        const originalsHtml = compact || !sendingShown ? '' : `
                <label class="settings-checkbox research-originals-toggle">
                    <input type="checkbox" id="research-originals-toggle"${mediaOn && takesMedia ? ' checked' : ''}${takesMedia ? '' : ' disabled'}>
                    <span class="settings-text">
                        <span class="settings-name">${esc(strings.treeSettings.originals)}</span>
                        <span class="settings-desc">${esc(strings.treeSettings.originalsDesc)}</span>
                        ${mediaLine ? `<span class="settings-desc">${esc(mediaLine)}</span>` : ''}
                        ${queue ? `<span class="settings-desc research-originals-queue">${esc(strings.mediaQueue.summary(queue.n, formatBytesShort(queue.bytes)))} <button type="button" class="link-button" id="research-originals-show">${esc(strings.mediaQueue.show)}</button></span>` : ''}
                    </span>
                </label>`;
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = SETTINGS_ID;
        overlay.innerHTML = `
            <div class="modal modal--md research-tree-settings" role="dialog" data-dialog-kind="settings" aria-modal="true" aria-labelledby="research-tree-settings-title">
                <div class="modal-header">
                    <div class="audit-log-heading">
                        <div class="research-title-row"><h2 id="research-tree-settings-title">${esc(t.title)}${archive || agentAway ? ` <span class="research-sync-tag research-sync-tag--inline">${esc(s.archiveTag)}</span>` : ''}</h2>${this.researchLiveBadgeSlotHtml(treeId, t.offWhy, { inline: true })}</div>
                        <div class="audit-log-subtitle">${esc(t.subtitle(meta.name, researchDisplayName(link.id), meta.personCount))}</div>
                        ${modeLine ? `<div class="research-mode-line">${esc(modeLine)}</div>` : ''}
                        ${betaChannel ? `<div class="research-mode-line research-channel-line">${esc(t.channelBeta)}</div>` : ''}
                    </div>
                    <button type="button" class="close-btn" id="research-tree-settings-x" aria-label="${esc(strings.buttons.close)}">&times;</button>
                </div>
                ${archive ? '' : `
                <dl class="research-tree-agent" data-browser-research="${esc(link.id)}">
                    <dt>${esc(strings.install.agentRowLabel)}</dt><dd class="install-ready-agent" data-row="agent"></dd>
                </dl>
                <p class="browser-live" role="status" aria-live="polite"></p>`}
                ${archive || agentAway ? '' : `
                <div class="research-second-host" id="research-second-host"></div>
                <div class="research-together-host" id="research-together-host"></div>
                <fieldset class="research-transcripts">
                    <legend>${esc(t.transcripts)}</legend>
                    ${option('lead', t.guide, t.guideDesc, true)}
                    ${option('evidence', t.evidence, t.evidenceDesc, false)}
                </fieldset>
                <p class="research-not-retroactive"><span class="research-not-retroactive-icon" aria-hidden="true">i</span><span>${esc(t.notRetroactive)}</span></p>
                <button type="button" class="link-button research-older-sources" id="research-older-sources" hidden></button>`}
                ${sendingHtml}
                ${originalsHtml}
                ${archive || agentAway ? '' : `<div class="research-intake-host" id="research-intake-host"></div>`}
                <div class="research-images-host" id="research-images-host"></div>
                <div class="research-stories-host" id="research-stories-host"></div>
                ${archive || agentAway ? '' : `<div class="research-census-host" id="research-census-host"></div>`}
                ${archive || agentAway ? '' : `<div class="research-hypos-host" id="research-hypos-host"></div>`}
                ${archive || agentAway ? '' : `<div class="research-hypos-host" id="research-handover-decide-host"></div>`}
                ${archive || agentAway ? '' : `<div class="research-readtask-host" id="research-readtask-host"></div>`}
                ${archive || agentAway ? '' : `<div class="research-books-host" id="research-books-host"></div>`}
                ${archive || agentAway ? '' : `<div class="research-archives-host" id="research-archives-host"></div>`}
                ${this.offLineSettingsOffered(treeId) ? `<div class="research-offline-host" id="research-offline-host" data-research="${esc(link.id)}"></div>` : ''}
                <button type="button" class="link-button research-read-history" id="research-read-history" hidden></button>
                ${modeWhereHtml}
                ${terminalWhereHtml}
                <div class="buttons research-tree-settings-buttons">
                    ${setup && !terminalWhere ? `<button type="button" class="link-button research-settings-in-research" id="research-settings-in-research">${researchActionLabel(strings.research.settingsInResearch, researchLinkMark('setup'))}</button>` : ''}
                    <button type="button" class="primary" id="research-tree-settings-done" data-dismiss>${esc(t.done)}</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        this.pushDialog(SETTINGS_ID);
        // The agent and its browser (spec 048 §11), kept up with each status of the research.
        const agentDl = overlay.querySelector<HTMLElement>('dl.research-tree-agent');
        if (agentDl) {
            const st = this.researchStatusOf(link.id);
            this.renderBrowserRows(agentDl, { name: st?.agentName ?? '', away: agentAway }, st?.browser);
            this.watchBrowserRows();
        }
        // The default agent, model and thoroughness (spec 181 §1): under the agent's row, above the most agents.
        if (agentDefault.sending) dropPend(`${AGENT_PEND}${agentDefault.sending.row}`);
        agentDefault.rid = link.id;
        agentDefault.away = agentAway;
        delete agentDefault.sending; delete agentDefault.answered; delete agentDefault.changed; delete agentDefault.stale;
        clearPendRefusals(AGENT_PEND);
        this.renderResearchAgentRows();
        // The second reader of images (spec 193): its own group under the agent's box.
        if (second.sending) dropPend(`${SECOND_PEND}${second.sending.row}`);
        second.rid = link.id;
        delete second.sending; delete second.want; delete second.changed; delete second.stale; delete second.gone;
        clearPendRefusals(SECOND_PEND);
        this.renderResearchSecondReader();
        together.rid = link.id;
        delete together.note; delete together.want; delete together.busy; delete together.sending; delete together.gone;
        this.renderResearchTogetherRow();
        // The most agents at once (spec 126 U10 §5): the last row of the agent's box.
        runsMax.rid = link.id;
        runsMax.away = agentAway;
        delete runsMax.want; delete runsMax.sending; delete runsMax.raise; delete runsMax.note; delete runsMax.stale;
        this.renderResearchRunsRow();
        // Source images the research left out of its file (filled once the tree's stored images are read).
        const imagesHost = overlay.querySelector<HTMLElement>('#research-images-host');
        if (imagesHost) void this.renderResearchImagesSettings(treeId, imagesHost);
        const close = (): void => this.closeResearchTreeSettings();
        overlay.onclick = (e) => { if (e.target === overlay) close(); };
        (overlay.querySelector('#research-tree-settings-x') as HTMLButtonElement).onclick = close;
        (overlay.querySelector('#research-tree-settings-done') as HTMLButtonElement).onclick = close;
        overlay.querySelector<HTMLButtonElement>('#research-mode-where-open')?.addEventListener('click', () => {
            close();
            if (openUrl) this.launchResearchLink(openUrl);
        });
        overlay.querySelector<HTMLButtonElement>('#research-settings-in-research')?.addEventListener('click', () => {
            close();
            if (setup) this.launchResearchLink(setup);
        });
        const olderBtn = overlay.querySelector<HTMLButtonElement>('#research-older-sources');
        const renderOlder = async (): Promise<void> => {
            if (!olderBtn) return;
            const fresh = TreeManager.getTreeMetadata(treeId)?.research;
            const data = DataManager.getCurrentTreeId() === treeId ? DataManager.getData() : await readTree(treeId);
            const n = data ? unverifiedOlderSources(data, fresh).length : 0;
            olderBtn.hidden = fresh?.transcripts !== 'evidence' || n === 0;
            olderBtn.textContent = t.olderSources(n);
        };
        olderBtn?.addEventListener('click', () => {
            close();
            void this.showUnverifiedSources(treeId);
        });
        overlay.querySelectorAll<HTMLInputElement>('input[name="research-transcripts"]').forEach(input => {
            input.addEventListener('change', () => {
                if (!input.checked) return;
                void this.setResearchTranscripts(treeId, input.value === 'evidence' ? 'evidence' : 'lead').then(renderOlder);
            });
        });
        const statusEl = overlay.querySelector<HTMLElement>('#research-send-status');
        const renderStatus = (): void => {
            if (!statusEl) return;
            const line = this.researchTreeStatusLine(treeId);
            statusEl.hidden = !line;
            statusEl.classList.toggle('is-warn', !!line?.warn);
            statusEl.textContent = line?.text ?? '';
            if (line?.action) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'link-button research-send-status-action';
                const load = line.action === 'loadVersion';
                btn.textContent = load ? strings.sync.loadVersion : s.sendAgain;
                btn.onclick = () => {
                    close();
                    void (load ? this.researchLoadIds(treeId) : this.researchSendTree(treeId));
                };
                statusEl.append(' ', btn);
            }
        };
        // What goes with the way chosen: the effect box and the status line not for "only load"; out of
        // "only load", what piled up meanwhile (nothing goes before it is seen); by hand without preview, the way back.
        const piledEl = overlay.querySelector<HTMLElement>('#research-send-piled');
        const renderMode = (): void => {
            const fresh = TreeManager.getTreeMetadata(treeId)?.research;
            const mode = researchSendMode(fresh);
            const off = mode === 'off';
            const effectEl = overlay.querySelector<HTMLElement>('#research-send-effect');
            if (effectEl) effectEl.hidden = off;
            // Nothing is sent: no originals either.
            const originals = overlay.querySelector<HTMLElement>('.research-originals-toggle');
            if (originals) originals.hidden = off;
            if (off && statusEl) statusEl.hidden = true;
            else renderStatus();
            const previewOff = overlay.querySelector<HTMLElement>('#research-send-preview-off');
            if (previewOff) previewOff.hidden = mode !== 'manual' || !researchSendPreviewSkipped(treeId);
            if (piledEl) void renderPiled(!off && !!fresh?.previewDue && DataManager.getCurrentTreeId() === treeId);
        };
        const renderPiled = async (due: boolean): Promise<void> => {
            if (!piledEl) return;
            const n = due ? (await this.researchChangesReady())?.length ?? 0 : 0;
            piledEl.hidden = n === 0;
            piledEl.textContent = n ? `${t.piled(n)} ` : '';
            if (!n) return;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'link-button';
            btn.textContent = t.whatWillBeSent;
            btn.onclick = () => {
                close();
                this.showResearchChanges('send', { confirm: true });
            };
            piledEl.append(btn);
        };
        overlay.querySelector<HTMLButtonElement>('#research-send-preview-on')?.addEventListener('click', () => {
            noteResearchSendPreviewSkipped(treeId, false);
            renderMode();
        });
        overlay.querySelectorAll<HTMLInputElement>('input[name="research-send-mode"]').forEach(input => {
            input.addEventListener('change', () => {
                if (!input.checked) return;
                this.setResearchSendMode(treeId, input.value === 'manual' || input.value === 'off' ? input.value : 'auto', { told: !!piledEl });
                renderMode();
            });
        });
        renderMode();
        overlay.querySelector<HTMLInputElement>('#research-originals-toggle')?.addEventListener('change', (e) => {
            const on = (e.target as HTMLInputElement).checked;
            TreeManager.patchResearchLink(treeId, { sendMedia: on ? undefined : false });
            this.renderAttachmentsList();
        });
        overlay.querySelector<HTMLButtonElement>('#research-originals-show')?.addEventListener('click', () => {
            close();
            this.showOriginalsQueue();
        });
        normalizeModal(overlay.querySelector('.modal') as HTMLElement);
        stories.rid = link.id;
        delete stories.note; delete stories.want; delete stories.busy;
        this.renderResearchStoriesRow();
        census.rid = link.id;
        delete census.note; delete census.want; delete census.wantHeld; delete census.busy; delete census.sending; delete census.gone;
        houses.rid = link.id;
        houses.tree = treeId;
        delete houses.note; delete houses.want; delete houses.wantHeld; delete houses.busy; delete houses.sending; delete houses.gone; delete houses.asking;
        delete houses.picWant; delete houses.picBusy; delete houses.picNote;
        this.renderResearchCensusRow();
        intake.rid = link.id;
        delete intake.note; delete intake.want; delete intake.busy; delete intake.sending; delete intake.gone;
        regionsAuto.rid = link.id;
        delete regionsAuto.note; delete regionsAuto.want; delete regionsAuto.busy; delete regionsAuto.sending; delete regionsAuto.gone;
        resetConfirmSwitch(sortConfirm, link.id);
        resetConfirmSwitch(runConfirm, link.id);
        this.renderResearchIntakeRow();
        hypos.rid = link.id;
        delete hypos.note; delete hypos.want; delete hypos.busy; delete hypos.asking;
        this.renderResearchHypothesesRow();
        this.startHandoverDecideSetting(link.id);
        readTask.rid = link.id;
        delete readTask.note; delete readTask.want; delete readTask.busy; delete readTask.open;
        this.renderResearchReadTaskRow();
        books.rid = link.id;
        delete books.note; delete books.want; delete books.last; delete books.busy; delete books.open;
        delete books.invalid; delete books.gone; delete books.stale; delete books.focusId;
        resetWhole(link.id);
        this.renderResearchBooksRow();
        this.renderResearchArchivesRow(link.id);
        // Work outside the directions (§9.5): the same condition as the transcripts, with the research's branches.
        this.startOffLineSettings(link.id);
        if (!storiesListening) {
            storiesListening = true;
            onBridgeStatus((rid) => {
                this.noteArchivesStatus(rid);
                if (rid !== stories.rid) return;
                this.renderResearchStoriesRow();
                this.renderResearchCensusRow();
                this.renderHouseRegions();
                this.renderResearchIntakeRow();
                this.renderResearchHypothesesRow();
                this.renderHandoverDecideRow();
                this.renderResearchReadTaskRow();
                this.renderResearchBooksRow();
                this.renderResearchAgentRows();
                this.renderResearchSecondReader();
                this.renderResearchTogetherRow();
                this.renderResearchRunsRow();
                this.renderOffLineSettings();
            });
        }
        const historyBtn = overlay.querySelector<HTMLButtonElement>('#research-read-history');
        if (historyBtn) void this.fillReadHistoryRow(historyBtn, treeId);
        await renderOlder();
        overlay.querySelector<HTMLInputElement>('input[name="research-transcripts"]:checked')?.focus();
        if (opts.group === 'books') {
            this.flashResearchSettingsGroup('research-books-group', '#research-books-min', () => { books.open = true; });
        }
        if (opts.group === 'handover') {
            const field = overlay.querySelector<HTMLElement>('#research-handover-decide');
            field?.scrollIntoView?.({ block: 'nearest' });
            field?.querySelector<HTMLElement>('input:checked')?.focus({ preventScroll: true });
        }
        if (opts.focus === 'runs-max') {
            const field = overlay.querySelector<HTMLElement>('#research-runs-max, [data-focus="runs-max"]');
            if (field) {
                field.scrollIntoView?.({ block: 'nearest' });
                field.focus();
            }
        }
    },

    /**
     * Spec 181 §1: the research's offer of the default agent, model and thoroughness for the dialog's research
     * (`settings.agent` and `work.choices`; null: an older research, an archive, a research waiting for its agent),
     * the research's answer to a write standing in until its status says the same.
     */
    researchAgentChoicesNow(): { c: RunChoices | null; up: boolean; agentName: string } {
        const rid = agentDefault.rid;
        const ctx = this.historyManageContext();
        const last = (ctx?.researchId === rid ? ctx.lastStatus : this.researchStatusOf(rid)) ?? lastBridgeStatus(rid);
        const features = ctx?.researchId === rid ? ctx.features : last?.features ?? [];
        const said = agentDefault.away || (rid && this.researchAgentlessFor(rid)) ? null : agentSettingsOf({ features, work: last?.work });
        const answered = agentDefault.answered;
        if (answered && said && said.default.agent === answered.default.agent && said.default.model === answered.default.model
            && said.default.effort === answered.default.effort) delete agentDefault.answered;
        return { c: said ? agentDefault.answered ?? said : null, up: this.researchBridgeUp(rid), agentName: last?.agentName ?? '' };
    },

    /**
     * Spec 181 §1 (K1.1–K1.4): the agent's box of Research for this tree with the research's offer — the agent a
     * select (two or more agents of use; one that cannot run here disabled with why; the default that cannot run
     * now stays chosen with its sentence), else today's text; under it Model and Thoroughness (none for an agent
     * without one) and "Only for this tree". Each change is written at once through the bridge (no mark); without
     * the bridge the rows rest disabled with their last values. A device (D4) shows the rows as text and where they
     * change. Without the offer: today's text only.
     */
    renderResearchAgentRows(force = false): void {
        const dl = document.querySelector<HTMLElement>(`#${SETTINGS_ID} dl.research-tree-agent`);
        const agentDd = dl?.querySelector<HTMLElement>('dd[data-row="agent"]');
        if (!dl || !agentDd) return;
        const agentDt = agentDd.previousElementSibling as HTMLElement | null;
        const { c, up, agentName } = this.researchAgentChoicesNow();
        const device = inDeviceMode();
        const active = document.activeElement as HTMLElement | null;
        if (c && !device && !force && active && dl.contains(active) && active.matches('.research-tree-choice__select, #research-agent-for-tree')) {
            agentDefault.stale = true;
            return;
        }
        delete agentDefault.stale;
        // Taken before the rows go: the control that had the focus gets it back in its new row.
        const focusId = active && dl.contains(active) ? active.id : '';
        dl.querySelectorAll('[data-row="model"], [data-row="effort"], [data-row="scope"]').forEach(e => e.remove());
        const asText = (text: string): void => {
            delete agentDd.dataset.choice;
            agentDd.className = 'install-ready-agent';
            agentDd.textContent = text;
            if (agentDt) {
                agentDt.className = '';
                agentDt.textContent = strings.install.agentRowLabel;
            }
        };
        if (!c) {
            if (agentDd.dataset.choice) asText(agentRowText(agentName, !!agentDefault.away));
            return;
        }
        const sending = agentDefault.sending;
        const v = agentDefaultView(c, sending?.shown ?? c.default, sending?.forTree);
        const runsDt = dl.querySelector('dt[data-row="runs"]');
        const put = (...nodes: HTMLElement[]): void => { for (const n of nodes) dl.insertBefore(n, runsDt); };
        const row = (name: 'model' | 'effort', label: string, text: string, html?: string): void => {
            const dt = el('dt', html !== undefined ? 'research-tree-choice-label' : undefined);
            dt.dataset.row = name;
            const dd = el('dd', html !== undefined ? `research-tree-choice${agentDefault.changed === name ? ' is-changed' : ''}` : undefined);
            dd.dataset.row = name;
            if (html !== undefined) {
                dt.innerHTML = `<label for="${AGENT_SELECT_IDS[name]}">${esc(label)}</label>`;
                dd.innerHTML = html;
            } else {
                dt.textContent = label;
                dd.textContent = text;
            }
            put(dt, dd);
        };
        const r = strings.read;
        if (device) {
            // D4: the default is the computer's; the rows as text and where they change.
            asText(v.text.agent);
            agentDd.dataset.choice = 'text';
            row('model', r.colModel, v.text.model);
            if (v.efforts) row('effort', r.colThorough, v.text.effort);
            const scope = el('dd', 'research-tree-scope');
            scope.dataset.row = 'scope';
            scope.appendChild(el('span', 'research-tree-runs__hint', strings.research.agentOnPc(deviceComputerName())));
            put(scope);
            return;
        }
        const select = (name: Exclude<AgentDefaultRow, 'scope'>, options: AgentDefaultOption[], value: string): string => {
            const key = `${AGENT_PEND}${name}`;
            const mine = sending?.row === name;
            const off = !up ? ' disabled' : mine ? pendAttrs(key) : sending ? ' aria-disabled="true"' : '';
            const current = options.find(o => o.value === value)?.text ?? '';
            return `<select class="read-refine-select research-tree-choice__select" id="${AGENT_SELECT_IDS[name]}" data-field="${name}" title="${esc(current)}"${off}>${
                options.map(o => `<option value="${esc(o.value)}"${o.value === value ? ' selected' : ''}${o.disabled ? ' disabled' : ''}>${esc(o.text)}</option>`).join('')
            }</select>${mine ? pendStatusHtml(key) : ''}${pendRefusalHtml(key)}`;
        };
        if (v.agentSelect) {
            agentDd.dataset.choice = 'select';
            agentDd.className = `research-tree-choice${agentDefault.changed === 'agent' ? ' is-changed' : ''}`;
            agentDd.removeAttribute('title');
            agentDd.innerHTML = select('agent', v.agents, v.shown.agent)
                + (v.defaultDown ? `<p class="research-tree-choice__note">${esc(v.defaultDown)}</p>` : '');
            if (agentDt) {
                agentDt.className = 'research-tree-choice-label';
                agentDt.innerHTML = `<label for="${AGENT_SELECT_IDS.agent}">${esc(strings.install.agentRowLabel)}</label>`;
            }
        } else if (agentDd.dataset.choice) {
            asText(agentRowText(agentName, false));
        }
        row('model', r.colModel, '', select('model', v.models, v.shown.model));
        if (v.efforts) row('effort', r.colThorough, '', select('effort', v.efforts, v.shown.effort));
        const scopeKey = `${AGENT_PEND}scope`;
        const scopeMine = sending?.row === 'scope';
        const scope = el('dd', 'research-tree-scope');
        scope.dataset.row = 'scope';
        const s = strings.research;
        scope.innerHTML = `
            <label class="settings-checkbox research-tree-scope__switch"${scopeMine ? pendAttrs(scopeKey).replace(' aria-disabled="true"', '') : ''}>
                <input type="checkbox" role="switch" id="research-agent-for-tree"${v.forTree ? ' checked' : ''}${!up ? ' disabled' : sending ? ' aria-disabled="true"' : ''}>
                <span class="settings-text">
                    <span class="settings-name">${esc(s.agentForTree)}</span>
                    <span class="settings-desc">${esc(v.forTree ? s.agentScopeTree : s.agentScopeAll)}</span>${scopeMine ? pendStatusHtml(scopeKey) : ''}
                </span>
            </label>${pendRefusalHtml(scopeKey)}`;
        put(scope);
        dl.querySelectorAll<HTMLSelectElement>('select.research-tree-choice__select').forEach(sel => {
            sel.addEventListener('change', () => this.pickResearchAgentDefault(sel.dataset.field as Exclude<AgentDefaultRow, 'scope'>, sel.value));
            // A redraw held while the select had the focus comes when it is left.
            sel.addEventListener('blur', () => {
                window.setTimeout(() => {
                    const now = document.activeElement as HTMLElement | null;
                    if (agentDefault.stale && !now?.matches('.research-tree-choice__select, #research-agent-for-tree')) this.renderResearchAgentRows();
                }, 0);
            });
        });
        const box = scope.querySelector<HTMLInputElement>('#research-agent-for-tree');
        box?.addEventListener('change', () => this.pickResearchAgentDefault('scope', box.checked ? 'tree' : 'all'));
        if (focusId) dl.querySelector<HTMLElement>(`#${focusId}`)?.focus({ preventScroll: true });
    },

    /** A choice made in the agent's box: its write, or (a write on its way, no bridge, nothing new) the rows as they were. */
    pickResearchAgentDefault(row: AgentDefaultRow, value: string): void {
        const { c, up } = this.researchAgentChoicesNow();
        if (!c || !up || agentDefault.sending) { this.renderResearchAgentRows(true); return; }
        const was = agentDefaultView(c);
        if (row === 'scope') {
            const forTree = value === 'tree';
            void this.setResearchAgentDefault(row, agentDefaultChange(row, was.shown, forTree), was.shown, forTree);
            return;
        }
        const shown = agentDefaultAfter(c, was.shown, row, value);
        if (shown.agent === was.shown.agent && shown.model === was.shown.model && shown.effort === was.shown.effort) {
            this.renderResearchAgentRows(true);
            return;
        }
        void this.setResearchAgentDefault(row, agentDefaultChange(row, shown, was.forTree), shown, was.forTree);
    },

    /**
     * Spec 181 §1 (D2): `POST /settings/agent` at once — the new value shown and locked while on its way, the rows
     * drawn again from the research's answer (the new agent's model and thoroughness), the row lit for a while and
     * said; refused: the value back and the sentence under it (a busy research with Try again), no toast; an
     * archive: today's text.
     */
    async setResearchAgentDefault(row: AgentDefaultRow, change: AgentDefaultChange, shown: RunChoice, forTree: boolean): Promise<void> {
        const rid = agentDefault.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        const before = this.researchAgentChoicesNow().c;
        if (!base || !before || agentDefault.sending) { this.renderResearchAgentRows(true); return; }
        const key = `${AGENT_PEND}${row}`;
        clearPendRefusals(AGENT_PEND);
        if (agentChangedTimer) clearTimeout(agentChangedTimer);
        delete agentDefault.changed;
        agentDefault.sending = { row, shown, forTree };
        startPend(key, { redraw: () => this.renderResearchAgentRows(true) });
        this.renderResearchAgentRows(true);
        const r = await postAgentDefault(base, change);
        if (agentDefault.rid !== rid || agentDefault.sending?.row !== row) { dropPend(key); return; }
        if (r.ok) {
            await endPend(key);
            const none = { agent: false, model: false, effort: false };
            // The research answers its new offer; one that does not: the values written stand in until its status.
            const now = r.choices ?? { ...before, default: { ...shown }, own: forTree ? { agent: true, model: true, effort: true } : none };
            agentDefault.answered = now;
            // The new default at once where a run's start reads it (1212): the followed session's `work`, the last
            // status and the overview's own window. A change of the default makes no commit, so no event of the
            // bridge reads /status again: a dialog opened meanwhile compared its choice with the old default.
            this.noteRunChoices(rid, now);
            agentDefault.changed = row;
            agentChangedTimer = setTimeout(() => {
                agentChangedTimer = null;
                delete agentDefault.changed;
                document.querySelector(`#${SETTINGS_ID} dl.research-tree-agent > dd.is-changed[data-row="${row}"]`)?.classList.remove('is-changed');
            }, AGENT_CHANGED_MS);
            const live = document.querySelector<HTMLElement>(`#${SETTINGS_ID} .browser-live`);
            if (live) live.textContent = agentDefaultSaved(now, row, now.default, forTree);
        } else {
            const agent = before.agents.find(a => a.id === change.agent)?.name ?? change.agent;
            const said = agentDefaultRefusal(r, agent, deviceComputerName());
            if (said.away) {
                await endPend(key);
                agentDefault.away = true;
            } else {
                await endPend(key, { text: said.text, ...(said.retry ? { retry: () => void this.setResearchAgentDefault(row, change, shown, forTree) } : {}) });
            }
        }
        delete agentDefault.sending;
        this.renderResearchAgentRows(true);
    },

    /** The second reader's setting and the offer it is chosen from; null: a research without it, an archive, one waiting for its agent. */
    researchSecondReaderNow(): { sr: SecondReader; choices: ReadChoices | null; up: boolean } | null {
        const rid = second.rid;
        const ctx = this.historyManageContext();
        const last = (ctx?.researchId === rid ? ctx.lastStatus : this.researchStatusOf(rid)) ?? lastBridgeStatus(rid);
        const features = ctx?.researchId === rid ? ctx.features : last?.features ?? [];
        const sr = last?.work?.secondReader;
        if (!rid || second.gone || !sr || !features.includes(SECOND_READER_FEATURE) || this.researchAgentlessFor(rid)) return null;
        return { sr, choices: secondReaderChoices(last), up: this.researchBridgeUp(rid) };
    },

    /**
     * Spec 193 §1–§3, §6 (K1.1, K1.3): "Second reader of images" under the agent's box — when an image is read a
     * second time, by whom, and for which trees. Each change is written at once through the bridge (no mark);
     * without the bridge the group rests with its last values; a paired phone only turns it off.
     */
    renderResearchSecondReader(force = false): void {
        const host = document.querySelector<HTMLElement>(`#${SETTINGS_ID} #research-second-host`);
        if (!host) return;
        const now = this.researchSecondReaderNow();
        if (!now) {
            host.innerHTML = '';
            return;
        }
        const active = document.activeElement as HTMLElement | null;
        if (!force && active && host.contains(active) && active.matches('select')) {
            second.stale = true;
            return;
        }
        delete second.stale;
        const focusId = active && host.contains(active) ? active.id : '';
        const device = inDeviceMode();
        const openUrl = !device && this.researchLinkAvailable('open') ? researchSchemeUrl('open', { tree: second.rid }, announcedResearchScheme()) : null;
        host.innerHTML = secondReaderSettingHtml({
            sr: second.sending?.shown ?? now.sr, choices: now.choices, up: now.up,
            ...(second.want ? { want: second.want } : {}),
            ...(device ? { device, pc: deviceComputerName() } : {}),
            ...(second.sending ? { sending: second.sending.row } : {}),
            ...(second.changed ? { changed: second.changed } : {}),
            canOpen: !!openUrl,
        });
        host.querySelectorAll<HTMLInputElement>('input[name="research-second-mode"]').forEach(input => {
            input.addEventListener('change', () => { if (input.checked) this.pickResearchSecondReader('mode', input.value); });
        });
        host.querySelectorAll<HTMLSelectElement>('select').forEach(sel => {
            sel.addEventListener('change', () => this.pickResearchSecondReader(sel.dataset.field as SecondRow, sel.value));
            sel.addEventListener('blur', () => {
                window.setTimeout(() => { if (second.stale) this.renderResearchSecondReader(); }, 0);
            });
        });
        const verify = host.querySelector<HTMLInputElement>('#research-second-verify');
        verify?.addEventListener('change', () => this.pickResearchSecondReader('verify', verify.checked ? 'always' : 'mode'));
        const scope = host.querySelector<HTMLInputElement>('#research-second-scope');
        scope?.addEventListener('change', () => this.pickResearchSecondReader('scope', scope.checked ? 'tree' : 'all'));
        host.querySelector('#research-second-open')?.addEventListener('click', () => { if (openUrl) this.launchResearchLink(openUrl); });
        if (focusId) host.querySelector<HTMLElement>(`#${focusId}`)?.focus({ preventScroll: true });
    },

    /** A choice made in the group: its write; a first turning on without a reader only waits for one; nothing new: as it was. */
    pickResearchSecondReader(row: SecondRow, value: string): void {
        const now = this.researchSecondReaderNow();
        if (!now || !now.up || second.sending) { this.renderResearchSecondReader(true); return; }
        const { sr, choices } = now;
        const place = sr.from === 'tree' ? 'tree' as const : 'all' as const;
        const write = (change: SecondReaderChange, shown: Partial<SecondReader>): void => {
            // Why the reader could not read before says nothing of another one.
            const { held: _held, ...rest } = sr;
            void this.setResearchSecondReader(row, change, { ...(shown.reader ? rest : sr), ...shown });
        };
        if (row === 'mode') {
            const mode = value as SecondMode;
            clearPendRefusals(SECOND_PEND);
            delete second.want;
            if (mode === sr.mode) { this.renderResearchSecondReader(true); return; }
            if (mode === 'off') { write(inDeviceMode() ? { mode } : { mode, for: place }, { mode }); return; }
            if (inDeviceMode()) { this.renderResearchSecondReader(true); return; }
            if (sr.reader) { write({ mode, for: place }, { mode }); return; }
            const only = choices?.agents.length === 1 ? secondReaderDefault(choices, choices.agents[0].id) : null;
            if (only) { write({ mode, agent: only.agent, for: place }, { mode, reader: only }); return; }
            second.want = mode;
            this.renderResearchSecondReader(true);
            return;
        }
        if (inDeviceMode()) { this.renderResearchSecondReader(true); return; }
        if (row === 'verify') {
            const verify = value === 'always' ? 'always' as const : 'mode' as const;
            write({ verify, for: place }, { verify });
            return;
        }
        if (row === 'scope') {
            const tree = value === 'tree';
            write({ mode: sr.mode, for: tree ? 'tree' : 'all' }, { from: tree ? 'tree' : 'computer' });
            return;
        }
        if (row === 'agent') {
            const reader = choices ? secondReaderDefault(choices, value) : null;
            if (!reader || value === sr.reader?.agent) { this.renderResearchSecondReader(true); return; }
            const mode = second.want;
            write({ ...(mode ? { mode } : {}), agent: value, for: place }, { ...(mode ? { mode } : {}), reader });
            return;
        }
        if (!sr.reader || sr.reader[row] === value) { this.renderResearchSecondReader(true); return; }
        write({ agent: sr.reader.agent, [row]: value, for: place }, { reader: { ...sr.reader, [row]: value } });
    },

    /**
     * Spec 193 §1, §2: `POST /settings/second-reader` at once — the new value shown and locked while on its way,
     * the group drawn again from the research's answer and the change said; refused: the value back and the
     * sentence under its row (a busy research with Try again), no toast.
     */
    async setResearchSecondReader(row: SecondRow, change: SecondReaderChange, shown: SecondReader): Promise<void> {
        const rid = second.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        const choices = this.researchSecondReaderNow()?.choices ?? null;
        if (!base || second.sending) { this.renderResearchSecondReader(true); return; }
        const key = `${SECOND_PEND}${row}`;
        const want = second.want;
        clearPendRefusals(SECOND_PEND);
        if (secondChangedTimer) clearTimeout(secondChangedTimer);
        delete second.changed;
        delete second.want;
        const sending = { row, shown };
        second.sending = sending;
        startPend(key, { redraw: () => this.renderResearchSecondReader(true) });
        this.renderResearchSecondReader(true);
        const r = await postSecondReader(base, change);
        // The dialog was opened again meanwhile: its own state goes on; what was written is noted all the same.
        const saved = r.ok ? r.secondReader ?? shown : null;
        if (saved) this.noteSecondReader(rid, saved);
        if (second.sending !== sending) return;
        if (saved) {
            await endPend(key);
            if (second.sending !== sending) return;
            second.changed = row;
            secondChangedTimer = setTimeout(() => {
                secondChangedTimer = null;
                delete second.changed;
                document.querySelector(`#${SETTINGS_ID} .research-second dd.is-changed`)?.classList.remove('is-changed');
            }, AGENT_CHANGED_MS);
            const live = document.querySelector<HTMLElement>(`#${SETTINGS_ID} .browser-live`);
            if (live) live.textContent = secondReaderSaved(row, saved, choices);
        } else if (!r.ok) {
            const agent = change.agent ?? shown.reader?.agent ?? '';
            const said = secondReaderRefusal(r, choices?.agents.find(a => a.id === agent)?.name ?? agent, deviceComputerName());
            const again = (): void => {
                if (want) second.want = want;
                void this.setResearchSecondReader(row, change, shown);
            };
            await endPend(key, r.code === 'archive' ? undefined : { text: said.text, ...(said.retry ? { retry: again } : {}) });
            if (second.sending !== sending) return;
            if (r.code === 'archive') second.gone = true;
            else if (want) second.want = want;
        }
        delete second.sending;
        this.renderResearchSecondReader(true);
    },

    /**
     * Spec 212 K2.4–K2.6: "More questions in one reading" under the second reader — only with `settings.readTogether`
     * and the research's `/status.readTogether` (not in an archive nor a research waiting for its agent); the switch
     * follows it; without the bridge inactive. On a device only its state and switching off. The help's link stands
     * outside the label, so it never switches. No mark: the write goes through the bridge, no terminal.
     */
    renderResearchTogetherRow(): void {
        const host = document.querySelector<HTMLElement>(`#${SETTINGS_ID} #research-together-host`);
        if (!host) return;
        const rid = together.rid;
        const ctx = this.historyManageContext();
        const last = (ctx?.researchId === rid ? ctx.lastStatus : this.researchStatusOf(rid)) ?? lastBridgeStatus(rid);
        const features = ctx?.researchId === rid ? ctx.features : last?.features ?? [];
        const said = last?.readTogether;
        if (!rid || together.gone || !features.includes(READ_TOGETHER_FEATURE) || (!said && together.want === undefined) || this.researchAgentlessFor(rid)) {
            host.innerHTML = '';
            return;
        }
        const h = strings.history;
        const up = this.researchBridgeUp(rid);
        if (together.want !== undefined && said?.on === together.want) delete together.want;
        const on = together.sending ?? together.want ?? said?.on === true;
        const pend = !!together.busy;
        const locked = !pend && inDeviceMode() && !on;
        const note = !up ? '' : together.note ?? (locked ? h.confirmComputerOnly : '');
        const focusId = ['research-together-on', 'research-together-help'].find(id => document.activeElement?.id === id);
        host.innerHTML = `
            <div class="research-together">
                <label class="settings-checkbox research-together-row"${pend ? pendAttrs(TOGETHER_PEND).replace(' aria-disabled="true"', '') : ''}>
                    <input type="checkbox" id="research-together-on"${on ? ' checked' : ''}${!up || locked ? ' disabled' : pend ? ' aria-disabled="true"' : ''}>
                    <span class="settings-text">
                        <span class="settings-name">${esc(h.togetherTitle)}</span>
                        <span class="settings-desc">${esc(h.togetherDesc)}</span>${said?.tried === false ? `
                        <span class="settings-desc research-together-untried">${esc(h.togetherUntried)}</span>` : ''}${pend ? pendStatusHtml(TOGETHER_PEND) : ''}
                    </span>
                </label>
                ${note ? `<p class="research-stories-note research-together-note" id="research-together-note"><span>${esc(note)}</span></p>` : ''}
                <button type="button" class="link-button research-together-help" id="research-together-help" aria-haspopup="dialog">${esc(h.togetherHelp)}</button>
            </div>`;
        const input = host.querySelector<HTMLInputElement>('#research-together-on');
        // Locked while on its way: a click changes nothing (the row drawn again as it stands).
        input?.addEventListener('change', () => {
            if (together.busy) { this.renderResearchTogetherRow(); return; }
            void this.setResearchTogether(input.checked);
        });
        const help = host.querySelector<HTMLButtonElement>('#research-together-help');
        help?.addEventListener('click', () => { void openHelpNear(HELP_LINKS_NEAR.readTogether, help); });
        if (focusId) host.querySelector<HTMLElement>(`#${focusId}`)?.focus({ preventScroll: true });
    },

    /**
     * Spec 212: `POST /settings/read-together {on}` at once, both ways; a refusal says why under the row and the
     * switch goes back as the research keeps it (an archive: the row goes).
     */
    async setResearchTogether(on: boolean): Promise<void> {
        const rid = together.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        if (!base || together.busy) { this.renderResearchTogetherRow(); return; }
        together.busy = true;
        together.sending = on;
        delete together.note;
        startPend(TOGETHER_PEND, { redraw: () => this.renderResearchTogetherRow() });
        this.renderResearchTogetherRow();
        const r = await postBridgeReadTogether(base, on, ctx!.features);
        const now = r.ok ? r.readTogether?.on ?? on : null;
        if (now !== null) this.noteReadTogether(rid, now);
        if (together.rid !== rid) { dropPend(TOGETHER_PEND); return; }
        await endPend(TOGETHER_PEND);
        delete together.busy;
        delete together.sending;
        if (now !== null) together.want = now;
        else if (!r.ok && r.code === 'archive') together.gone = true;
        else if (!r.ok) together.note = this.processingRefusal(r);
        this.renderResearchTogetherRow();
    },

    /**
     * Spec 126 U10 §5: "Agents at once, at most" — the last row of the agent's box, only with `run.limit` (not in
     * an archive nor a research waiting for its agent). A stepper from 1 to the research's cap; lowering is written
     * through the bridge at once (the runs at work go on; no mark), raising only in the research's terminal: a higher
     * number gives the button "Raise to N" with the terminal mark (`run.limitLink`; the value in force stays said
     * until `/status` says the new one); a research without that link: no higher number, the command to copy. A
     * device of the home network: the number and the command alone. Without the bridge inactive with its sentence.
     */
    renderResearchRunsRow(force = false): void {
        const dl = document.querySelector<HTMLElement>(`#${SETTINGS_ID} dl.research-tree-agent`);
        if (!dl) return;
        const rid = runsMax.rid;
        const ctx = this.historyManageContext();
        const last = (ctx?.researchId === rid ? ctx.lastStatus : this.researchStatusOf(rid)) ?? lastBridgeStatus(rid);
        const features = ctx?.researchId === rid ? ctx.features : last?.features ?? [];
        let dt = dl.querySelector<HTMLElement>('dt[data-row="runs"]');
        let dd = dl.querySelector<HTMLElement>('dd[data-row="runs"]');
        if (runsMax.away || !runLimitOn(features) || (rid && this.researchAgentlessFor(rid))) {
            dt?.remove();
            dd?.remove();
            return;
        }
        const active = document.activeElement as HTMLElement | null;
        if (!force && dd && active?.id === 'research-runs-max' && dd.contains(active)) {
            runsMax.stale = true;
            return;
        }
        delete runsMax.stale;
        const r = strings.research;
        if (!dt || !dd) {
            dt = el('dt', 'research-tree-runs-label');
            dt.dataset.row = 'runs';
            dt.innerHTML = `<label for="research-runs-max">${esc(r.runsMax)}</label>`;
            dd = el('dd', 'research-tree-runs');
            dd.dataset.row = 'runs';
            dl.append(dt, dd);
        }
        const up = this.researchBridgeUp(rid);
        const said = runLimit(last);
        if (runsMax.want !== undefined && runsMax.want === said) delete runsMax.want;
        const force0 = runsMax.want ?? said;
        const top = runLimitCap(last);
        const fixed = !researchDeviceAllows('run-limit');
        const canRaise = !fixed && runLimitLinkOn(features) && (this.researchLinkAvailable('runs') || this.researchLinkAvailable('open'));
        // Raised in the terminal meanwhile, or no link for it any more: nothing asked for here.
        if (runsMax.raise !== undefined && (!canRaise || runsMax.raise <= force0 || runsMax.raise > top)) delete runsMax.raise;
        const cap = canRaise ? top : force0;
        const value = runsMax.sending ?? runsMax.raise ?? force0;
        const pend = runsMax.sending !== undefined;
        const note = !up ? undefined : runsMax.note
            ?? (!canRaise && force0 < top ? { text: r.runsMaxRaise, command: `strom config set run.parallel ${force0 + 1}` } : undefined);
        const focusId = active && dd.contains(active) ? active.id : '';
        const off = !up ? ' disabled' : pend ? ' aria-disabled="true"' : '';
        dd.innerHTML = `${fixed ? `<span class="research-tree-runs__value" id="research-runs-value">${value}</span>` : `
            <span class="research-tree-runs__stepper"${pend ? pendAttrs(RUNS_PEND).replace(' aria-disabled="true"', '') : ''}>
                <button type="button" class="research-tree-runs__step" id="research-runs-less" aria-label="${esc(r.runsMaxLess)}"${value <= RUN_LIMIT_MIN ? ' disabled' : off}>−</button>
                <input type="number" class="research-tree-runs__field" id="research-runs-max" inputmode="numeric" min="${RUN_LIMIT_MIN}" max="${cap}" step="1"
                    value="${value}" aria-label="${esc(r.runsMaxAria)}"${off}>
                <button type="button" class="research-tree-runs__step" id="research-runs-more" aria-label="${esc(r.runsMaxMore)}"${value >= cap ? ' disabled' : off}>+</button>
            </span>`}${pend ? pendStatusHtml(RUNS_PEND) : ''}
            ${runsMax.raise !== undefined && up ? `<button type="button" class="secondary research-tree-runs__raise" id="research-runs-raise">${researchActionLabel(r.runsMaxRaiseTo(runsMax.raise), researchLinkMark('runs'))}</button>
            <span class="research-tree-runs__hint" id="research-runs-now" role="status">${esc(r.runsMaxNow(force0))}</span>` : ''}
            <span class="research-tree-runs__hint">${esc(r.runsMaxHint)}</span>`;
        if (note) {
            const p = el('p', 'research-tree-runs__note');
            p.id = 'research-runs-note';
            p.appendChild(el('span', undefined, note.text));
            if (note.command) p.append(' ', commandLine(note.command, c => this.copyResearchLiveCommand(c)));
            dd.appendChild(p);
        }
        const field = dd.querySelector<HTMLInputElement>('#research-runs-max');
        const take = (n: number): void => {
            if (runsMax.sending !== undefined) { this.renderResearchRunsRow(true); return; }
            if (!Number.isInteger(n) || n < RUN_LIMIT_MIN || n > cap || n === value) { this.renderResearchRunsRow(true); return; }
            delete runsMax.raise;
            delete runsMax.note;
            if (n >= force0) {
                // Higher: asked for by the button into the terminal; the number in force again: nothing asked for.
                if (n > force0) runsMax.raise = n;
                this.renderResearchRunsRow(true);
                return;
            }
            void this.setResearchRunsMax(n);
        };
        const raise = dd.querySelector<HTMLButtonElement>('#research-runs-raise');
        raise?.addEventListener('click', () => {
            const url = runsMax.raise !== undefined ? researchSchemeUrl('runs', { tree: rid, max: runsMax.raise }, announcedResearchScheme()) : null;
            if (url) void this.launchResearchLink(url, 'terminal', raise);
        });
        if (field) {
            field.addEventListener('change', () => take(Number(field.value.trim())));
            field.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); take(Number(field.value.trim())); } });
            // A redraw held while typing comes when the field is left.
            field.addEventListener('blur', () => {
                window.setTimeout(() => { if (runsMax.stale && document.activeElement?.id !== 'research-runs-max') this.renderResearchRunsRow(); }, 0);
            });
        }
        dd.querySelector<HTMLButtonElement>('#research-runs-less')?.addEventListener('click', () => take(value - 1));
        dd.querySelector<HTMLButtonElement>('#research-runs-more')?.addEventListener('click', () => take(value + 1));
        if (focusId) {
            const again = dd.querySelector<HTMLElement>(`#${focusId}`);
            // A stepper button at its end is disabled: the field keeps the focus.
            (again && !(again as HTMLButtonElement).disabled ? again : field)?.focus({ preventScroll: true });
        }
    },

    /**
     * Spec 126 U10 §5: `POST /settings/runs {max}`. Lowering is the research's at once (its answer's `limits`);
     * raising is refused (403 `runs.raise`): the value goes back and the sentence gives the terminal's command.
     */
    async setResearchRunsMax(n: number): Promise<void> {
        const rid = runsMax.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        if (!base || runsMax.sending !== undefined) { this.renderResearchRunsRow(true); return; }
        runsMax.sending = n;
        delete runsMax.note;
        startPend(RUNS_PEND, { redraw: () => this.renderResearchRunsRow(true) });
        this.renderResearchRunsRow(true);
        const r = await postRunLimit(base, n);
        if (runsMax.rid !== rid) { dropPend(RUNS_PEND); return; }
        await endPend(RUNS_PEND);
        delete runsMax.sending;
        const raise = runLimitRaise(r);
        if (r.ok) {
            runsMax.want = r.limits?.maxRuns ?? n;
        } else if (raise) {
            runsMax.note = { text: strings.research.runsMaxRaise, command: raise.command };
        } else if (r.code === 'archive') {
            runsMax.away = true;
        } else if (r.code === 'busy') {
            runsMax.note = { text: strings.history.errBusy };
        } else if (r.code === 'network') {
            runsMax.note = { text: strings.history.storiesBridgeDown };
        } else {
            runsMax.note = { text: writeRefusedText(r, held => this.researchWriteHeldText(held, false).toast) };
        }
        this.renderResearchRunsRow(true);
    },

    /**
     * §7: the Stories section's last row "History in stories" — only with
     * `stories.history`; the switch follows `/status.stories.history`; without
     * the bridge inactive with its sentence.
     */
    renderResearchStoriesRow(): void {
        const host = document.querySelector<HTMLElement>(`#${SETTINGS_ID} #research-stories-host`);
        if (!host) return;
        const rid = stories.rid;
        // The research's features as last known (the bridge may be down now: the row stays, at rest).
        const ctx = this.historyManageContext();
        const last = ctx?.researchId === rid ? ctx.lastStatus : this.researchStatusOf(rid);
        const features = ctx?.researchId === rid ? ctx.features : last?.features ?? [];
        if (!features.includes(STORIES_HISTORY_FEATURE)) {
            host.innerHTML = '';
            return;
        }
        const h = strings.history;
        const up = this.researchBridgeUp(rid);
        const said = last?.storiesHistory === true;
        if (stories.want !== undefined && last?.storiesHistory === stories.want) delete stories.want;
        const on = stories.sending ?? stories.want ?? said;
        const note = !up ? undefined : stories.note;
        const focused = document.activeElement?.id === 'research-stories-history';
        // On its way (6.1): the new state at once, dashed and locked (keeping its focus), its words after 120 ms.
        const pend = !!stories.busy;
        host.innerHTML = `
            <fieldset class="research-transcripts research-stories">
                <legend>${esc(h.storiesSection)}</legend>
                <label class="settings-checkbox research-stories-row"${pend ? pendAttrs(STORIES_PEND).replace(' aria-disabled="true"', '') : ''}>
                    <input type="checkbox" id="research-stories-history"${on ? ' checked' : ''}${!up ? ' disabled' : pend ? ' aria-disabled="true"' : ''}>
                    <span class="settings-text">
                        <span class="settings-name">${esc(h.storiesTitle)}</span>
                        <span class="settings-desc">${esc(h.storiesDesc)}</span>${pend ? pendStatusHtml(STORIES_PEND) : ''}
                    </span>
                </label>
                ${note ? `<p class="research-stories-note" id="research-stories-note"><span>${esc(note.text)}</span>${'link' in note && note.link
                    ? ` <button type="button" class="link-button" id="research-stories-note-link">${researchActionLabel(note.link.label, note.link.mark ?? 'none', { size: 12 })}</button>` : ''}</p>` : ''}
            </fieldset>`;
        const input = host.querySelector<HTMLInputElement>('#research-stories-history');
        // Locked while on its way: a click changes nothing (the row drawn again as it stands).
        input?.addEventListener('change', () => {
            if (stories.busy) { this.renderResearchStoriesRow(); return; }
            void this.setResearchStoriesHistory(input.checked);
        });
        host.querySelector<HTMLButtonElement>('#research-stories-note-link')?.addEventListener('click', () => stories.note?.link?.run());
        if (focused) input?.focus({ preventScroll: true });
    },

    /** §7: `POST /stories {history}` at once; a refusal says why (with the way on), the switch stays as the research says. */
    async setResearchStoriesHistory(on: boolean): Promise<void> {
        const rid = stories.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        if (!base || stories.busy) { this.renderResearchStoriesRow(); return; }
        const h = strings.history;
        stories.busy = true;
        stories.sending = on;
        delete stories.note;
        startPend(STORIES_PEND, { redraw: () => this.renderResearchStoriesRow() });
        this.renderResearchStoriesRow();
        const scheme = announcedResearchScheme();
        const r = await postBridgeStories(base, on, ctx!.features, { tree: rid, ...(scheme ? { scheme } : {}) });
        if (stories.rid !== rid) { dropPend(STORIES_PEND); return; }
        await endPend(STORIES_PEND);
        delete stories.busy;
        delete stories.sending;
        if (r.ok) {
            stories.want = on;
        } else if (r.link && (r.code === 'link' || r.code === 'off')) {
            // The research asks in its terminal: the switch follows its status later.
            this.launchResearchLink(r.link, 'terminal');
            stories.note = { text: strings.research.opening };
        } else if (r.code === 'off') {
            // The research not looking for history: the sentence with the way to switch it on.
            stories.note = { text: h.manageOff, ...(ctx?.canLinkOn ? { link: { label: h.enableSearch, run: () => this.historyEnableSearch(), mark: researchLinkMark('experiment', { experimentDo: 'on' }) } } : {}) };
        } else if (r.code === 'busy') {
            stories.note = { text: h.errBusy };
        } else {
            stories.note = { text: writeRefusedText(r, held => this.researchWriteHeldText(held, false).toast) };
        }
        this.renderResearchStoriesRow();
    },

    /**
     * Spec 106 §4.1: "Census records" under Sources — only with `census` (not in an archive nor a research waiting
     * for its agent: no host there, and gone once the research says so); the switch follows `/status.census`, the
     * tasks it set aside said under it while off; without the bridge inactive with its sentence. No mark: the
     * write goes through the bridge, no terminal.
     */
    renderResearchCensusRow(): void {
        const host = document.querySelector<HTMLElement>(`#${SETTINGS_ID} #research-census-host`);
        if (!host) return;
        const rid = census.rid;
        const ctx = this.historyManageContext();
        const last = (ctx?.researchId === rid ? ctx.lastStatus : this.researchStatusOf(rid)) ?? lastBridgeStatus(rid);
        const features = ctx?.researchId === rid ? ctx.features : last?.features ?? [];
        const censusShown = !(census.gone || !features.includes(CENSUS_FEATURE) || (rid && this.researchAgentlessFor(rid)));
        // "House history" (spec 030 §6) shares the group, in its own host under the census row.
        const housesShown = this.researchHousesShown();
        if (!censusShown && !housesShown) {
            host.innerHTML = '';
            return;
        }
        const active = document.activeElement?.id ?? '';
        const h = strings.history;
        const up = this.researchBridgeUp(rid);
        // Null: the research has the feature but did not say a valid state (the row off, no sentence of tasks).
        const said = last?.census ?? null;
        if (census.want !== undefined && said?.on === census.want) { delete census.want; delete census.wantHeld; }
        const on = census.sending ?? census.want ?? said?.on === true;
        const held = census.want !== undefined ? census.wantHeld ?? null : said?.held ?? null;
        const note = !up ? ''
            : census.note ?? (!on && census.sending === undefined && held !== null && held > 0 ? h.censusHeld(held) : '');
        const focused = document.activeElement?.id === 'research-census-on';
        // On its way (6.1): the new state at once, dashed and locked (keeping its focus), its words after 120 ms.
        const pend = !!census.busy;
        host.innerHTML = `
            <fieldset class="research-transcripts research-census">
                <legend>${esc(h.censusSection)}</legend>
                ${censusShown ? `<label class="settings-checkbox research-census-row"${pend ? pendAttrs(CENSUS_PEND).replace(' aria-disabled="true"', '') : ''}>
                    <input type="checkbox" id="research-census-on"${on ? ' checked' : ''}${!up ? ' disabled' : pend ? ' aria-disabled="true"' : ''}>
                    <span class="settings-text">
                        <span class="settings-name">${esc(h.censusTitle)}</span>
                        <span class="settings-desc">${esc(h.censusDesc)}</span>${pend ? pendStatusHtml(CENSUS_PEND) : ''}
                    </span>
                </label>
                ${note ? `<p class="research-stories-note research-census-note" id="research-census-note"><span>${esc(note)}</span></p>` : ''}` : ''}
                ${housesShown ? '<div class="research-houses-host" id="research-houses-host"></div>' : ''}
            </fieldset>`;
        const input = host.querySelector<HTMLInputElement>('#research-census-on');
        // Locked while on its way: a click changes nothing (the row drawn again as it stands).
        input?.addEventListener('change', () => {
            if (census.busy) { this.renderResearchCensusRow(); return; }
            void this.setResearchCensus(input.checked);
        });
        if (focused) input?.focus({ preventScroll: true });
        if (housesShown) {
            this.renderResearchHousesRow();
            if (active.startsWith('research-houses-')) host.querySelector<HTMLElement>(`#${active}`)?.focus({ preventScroll: true });
        }
    },

    /** Whether "House history" is offered: `house.auto`, not an archive nor a research waiting for its agent, not gone. */
    researchHousesShown(): boolean {
        const rid = houses.rid;
        if (!rid || houses.gone || houses.rid !== census.rid || this.researchAgentlessFor(rid)) return false;
        const ctx = this.historyManageContext();
        const last = (ctx?.researchId === rid ? ctx.lastStatus : this.researchStatusOf(rid)) ?? lastBridgeStatus(rid);
        const features = ctx?.researchId === rid ? ctx.features : last?.features ?? [];
        return houseFeature(features, 'house.auto');
    },

    /** The research said meanwhile that its tree is an archive: the houses' rows go. */
    researchHousesGone(rid: string): void {
        if (houses.rid !== rid) return;
        houses.gone = true;
        this.renderResearchHousesRow();
    },

    /**
     * Spec 030 §6 (K6.1): "House history" under Census records — only with `house.auto` (not in an archive nor a
     * research waiting for its agent, like census records). Off: the estimate of what the setting gives the agent
     * (`/status.houses.auto` + `estimate`; the price only once measured); on: the tasks by state and "Houses ›"
     * (the open tree only) and, when the research says it (`houses.look`, spec 145 T1), whether the look of the houses
     * is researched too — only said, switched in the research's terminal; switched off with tasks set aside: how many.
     * Without the bridge inactive with its sentence. No mark: the write goes through the bridge, no terminal.
     */
    renderResearchHousesRow(): void {
        const host = document.querySelector<HTMLElement>(`#${SETTINGS_ID} #research-houses-host`);
        const shown = this.researchHousesShown();
        // The group draws the host: drawn again when the row comes or goes.
        if (!!host !== shown) { this.renderResearchCensusRow(); return; }
        if (!host) return;
        const rid = houses.rid;
        const ctx = this.historyManageContext();
        const last = (ctx?.researchId === rid ? ctx.lastStatus : this.researchStatusOf(rid)) ?? lastBridgeStatus(rid);
        const said = houseStatus(last);
        const a = strings.houses.auto;
        const up = this.researchBridgeUp(rid);
        if (houses.want !== undefined && said?.on === houses.want) { delete houses.want; delete houses.wantHeld; }
        const on = houses.sending ?? houses.want ?? said?.on === true;
        const held = houses.want !== undefined ? houses.wantHeld ?? null : said?.counts.held ?? null;
        const pend = !!houses.busy;
        const note = !up ? ''
            : houses.note ?? (!on && !pend && held !== null && held > 0 ? a.held(held) : '');
        const estimate = up && !on && !pend ? housesAutoEstimate(said) : null;
        const atRest = up && on && !pend && houses.want === undefined && said?.on === true;
        const openable = atRest && houses.tree !== undefined && TreeManager.getActiveTreeId() === houses.tree;
        const focused = document.activeElement?.id ?? '';
        host.innerHTML = `
            <label class="settings-checkbox research-census-row research-houses-row"${pend ? pendAttrs(HOUSES_PEND).replace(' aria-disabled="true"', '') : ''}>
                <input type="checkbox" id="research-houses-on"${on ? ' checked' : ''}${!up ? ' disabled' : pend ? ' aria-disabled="true"' : ''}>
                <span class="settings-text">
                    <span class="settings-name">${esc(a.title)}</span>
                    <span class="settings-desc">${esc(a.desc)}</span>${estimate ? `<span class="research-houses-est" id="research-houses-est">${esc(estimate)}</span>` : ''}${pend ? pendStatusHtml(HOUSES_PEND) : ''}
                </span>
            </label>
            ${atRest ? `<p class="research-houses-st" id="research-houses-st"><span>${esc(housesAutoSummary(said!.counts))}</span>${openable
                ? `<button type="button" class="link-button research-houses-open" id="research-houses-open">${esc(a.housesLink)}</button>` : ''}</p>` : ''}
            ${atRest && said!.look !== undefined ? `<p class="research-stories-note research-houses-look" id="research-houses-look"><span>${esc(said!.look ? a.lookOn : a.lookOff)}</span></p>` : ''}
            ${note ? `<p class="research-stories-note research-houses-note" id="research-houses-note"><span>${esc(note)}</span></p>` : ''}
            ${this.researchPrivatePicturesHtml(said, last?.features ?? ctx?.features ?? [], up)}
            ${this.researchHouseRegionsHtml(rid, on)}`;
        host.querySelector('#research-houses-regions-open')?.addEventListener('click', () => this.showHouseRegions(rid));
        host.querySelector<HTMLInputElement>('#research-houses-private')?.addEventListener('change', (e) => {
            void this.setResearchPrivatePictures((e.target as HTMLInputElement).checked);
        });
        const input = host.querySelector<HTMLInputElement>('#research-houses-on');
        input?.addEventListener('change', () => {
            if (houses.busy || houses.asking) { this.renderResearchHousesRow(); return; }
            void this.switchResearchHouses(input.checked);
        });
        host.querySelector<HTMLButtonElement>('#research-houses-open')?.addEventListener('click', () => {
            this.closeResearchTreeSettings();
            this.showHousesWindow({});
        });
        if (focused.startsWith('research-houses-')) host.querySelector<HTMLElement>(`#${focused}`)?.focus({ preventScroll: true });
    },

    /**
     * "For private use: also pictures without a free licence" (spec 145 T15, `settings.privatePictures`, default off):
     * under House history, written at once (`POST /settings/pictures {private}`); not on a device (the computer's
     * setting), inactive without the bridge. No mark: through the bridge, no terminal.
     */
    researchPrivatePicturesHtml(said: LiveHouses | null, features: readonly string[], up: boolean): string {
        if (!houseFeature(features, 'settings.privatePictures') || researchDeviceState() || said?.privatePictures === undefined) return '';
        if (houses.picWant !== undefined && said.privatePictures === houses.picWant && !houses.picBusy) delete houses.picWant;
        const on = houses.picWant ?? said.privatePictures;
        const PT = strings.houses.portrait;
        const pend = !!houses.picBusy;
        return `<label class="settings-checkbox research-census-row research-houses-private-row">
                <input type="checkbox" id="research-houses-private"${on ? ' checked' : ''}${!up ? ' disabled' : pend ? ' aria-disabled="true"' : ''}>
                <span class="settings-text">
                    <span class="settings-name">${esc(PT.privateSetting)}</span>
                    <span class="settings-desc">${esc(PT.privateSettingHint)}</span>
                </span>
            </label>${houses.picNote ? `<p class="research-stories-note" id="research-houses-private-note"><span>${esc(houses.picNote)}</span></p>` : ''}`;
    },

    /** Spec 145 T15: `POST /settings/pictures {private}` at once; a refusal says why under the row, the switch as the research says. */
    async setResearchPrivatePictures(on: boolean): Promise<void> {
        const rid = houses.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        if (!base || houses.picBusy) { this.renderResearchHousesRow(); return; }
        houses.picBusy = true;
        houses.picWant = on;
        delete houses.picNote;
        this.renderResearchHousesRow();
        const r = await setPrivatePictures(base, on, ctx!.features);
        if (houses.rid !== rid) return;
        delete houses.picBusy;
        if (r.ok) houses.picWant = r.private;
        else {
            delete houses.picWant;
            const W = strings.live.waitingWrite;
            houses.picNote = houseDiskFullText(r) ?? (r.code === 'held' && r.held ? this.researchWriteHeldText(r.held, false).toast
                : r.code === 'locked' ? W.locked : writeRefusedText(r, () => '', strings.houses.portrait.privateSettingErr));
        }
        this.renderResearchHousesRow();
    },

    /**
     * Spec 030 §6: switching asks first, both ways (on: what the setting gives the agent and its cost; off: waiting
     * tasks are set aside); Cancel writes nothing and the switch stays as the research says.
     */
    async switchResearchHouses(on: boolean): Promise<void> {
        const rid = houses.rid;
        const a = strings.houses.auto;
        const ctx = this.historyManageContext();
        const last = (ctx?.researchId === rid ? ctx.lastStatus : this.researchStatusOf(rid)) ?? lastBridgeStatus(rid);
        houses.asking = true;
        let ok = false;
        try {
            ok = await this.showConfirm(
                on ? housesAutoConfirmOn(houseStatus(last)) : a.confirmOff,
                on ? a.confirmOnTitle : a.confirmOffTitle,
                { confirmLabel: on ? a.on : a.off },
            );
        } finally {
            delete houses.asking;
        }
        if (!ok || houses.rid !== rid) { this.renderResearchHousesRow(); return; }
        await this.setResearchHouses(on);
    },

    /**
     * Spec 030 §6: `POST /houses {on}` at once, both ways (§4.5); a refusal says why under the row and the switch
     * stays as the research says (an archive: the row goes), like census records.
     */
    async setResearchHouses(on: boolean): Promise<void> {
        const rid = houses.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        if (!base || houses.busy) { this.renderResearchHousesRow(); return; }
        houses.busy = true;
        houses.sending = on;
        delete houses.note;
        startPend(HOUSES_PEND, { label: on ? strings.busy.turningOn : strings.busy.turningOff, redraw: () => this.renderResearchHousesRow() });
        this.renderResearchHousesRow();
        const r = await setHousesAuto(base, on, ctx!.features);
        if (houses.rid !== rid) { dropPend(HOUSES_PEND); return; }
        await endPend(HOUSES_PEND);
        delete houses.busy;
        delete houses.sending;
        if (r.ok) {
            houses.want = r.houses?.on ?? on;
            houses.wantHeld = r.houses?.counts.held ?? null;
        } else {
            const W = strings.live.waitingWrite;
            switch (r.code) {
                case 'archive': houses.gone = true; break;
                case 'busy': houses.note = strings.history.errBusy; break;
                case 'held': houses.note = houseDiskFullText(r) ?? this.researchWriteHeldText(r.held!, false).toast; break;
                case 'locked': houses.note = W.locked; break;
                default: houses.note = houseDiskFullText(r) ?? (houseRefusalReason(r) || W.writeFailed);
            }
        }
        this.renderResearchHousesRow();
    },

    /**
     * Spec 106 §4.1: `POST /census {on}` at once, both ways; a refusal says why under the row and the switch stays
     * as the research says (an archive: the row goes).
     */
    async setResearchCensus(on: boolean): Promise<void> {
        const rid = census.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        if (!base || census.busy) { this.renderResearchCensusRow(); return; }
        census.busy = true;
        census.sending = on;
        delete census.note;
        startPend(CENSUS_PEND, { redraw: () => this.renderResearchCensusRow() });
        this.renderResearchCensusRow();
        const r = await postBridgeCensus(base, on, ctx!.features);
        if (census.rid !== rid) { dropPend(CENSUS_PEND); return; }
        await endPend(CENSUS_PEND);
        delete census.busy;
        delete census.sending;
        if (r.ok) {
            census.want = r.census?.on ?? on;
            census.wantHeld = r.census?.held ?? null;
        } else {
            const W = strings.live.waitingWrite;
            switch (r.code) {
                case 'archive': census.gone = true; break;
                case 'busy': census.note = strings.history.errBusy; break;
                case 'locked': census.note = W.locked; break;
                default: census.note = writeHeldText(r, held => this.researchWriteHeldText(held, false).toast);
            }
        }
        this.renderResearchCensusRow();
    },

    /**
     * Spec 130 K2.1: "The agent goes through files sent to the research by itself" — only with `intake.auto` and the
     * research's `/status.intake` (neither in an archive nor a research waiting for its agent: no host there, and
     * gone once the research says so); the switch follows `/status.intake.auto`; without the bridge inactive with
     * its sentence. No mark: the write goes through the bridge, no terminal. The same group holds "Sort with the
     * agent without asking" (spec 102 U8: `sort.confirm` and `/status.sort`, on the same conditions); under it its
     * own group "Starting the agent" with "Start the agent without confirming" (spec 123 P2: `run.confirm` and
     * `/status.work.confirm`). Switching either of those two on is never offered on a device (spec 123 K2.4).
     *
     * With `processingOn` (199) the same three settings stand in one group "Processing materials with the agent":
     * When (`intake.auto` as two choices), What (details always; frames = `regions.auto`) and On a manual start
     * ("State the cost" = `sort.confirm` said the other way round: on unless it is `no`, so switching it OFF is
     * what asks, is refused with the terminal's command and is not offered on a device). The values, the writes
     * and the locks are the same; nothing is switched by the new look.
     */
    renderResearchIntakeRow(): void {
        const host = document.querySelector<HTMLElement>(`#${SETTINGS_ID} #research-intake-host`);
        if (!host) return;
        const rid = intake.rid;
        const ctx = this.historyManageContext();
        const last = (ctx?.researchId === rid ? ctx.lastStatus : this.researchStatusOf(rid)) ?? lastBridgeStatus(rid);
        const features = ctx?.researchId === rid ? ctx.features : last?.features ?? [];
        const agentless = !!rid && this.researchAgentlessFor(rid);
        const said = last?.intake;
        const showIntake = !intake.gone && features.includes(INTAKE_AUTO_FEATURE) && (!!said || intake.want !== undefined) && !agentless;
        // Spec 102 U8: "Sort with the agent without asking" in the same group, on the same conditions.
        const sortSaid = last?.sort?.confirm;
        const showSort = sortConfirm.rid === rid && !sortConfirm.gone && features.includes(SORT_CONFIRM_FEATURE)
            && (!!sortSaid || sortConfirm.want !== undefined) && !agentless;
        // Spec 123 P2: "Start the agent without confirming", its value `/status.work.confirm`.
        const runSaid = features.includes(RUN_CONFIRM_FEATURE) ? last?.work?.confirm : undefined;
        const showRun = runConfirm.rid === rid && !runConfirm.gone && features.includes(RUN_CONFIRM_FEATURE)
            && (!!runSaid || runConfirm.want !== undefined) && !agentless;
        // Spec 188 §9: "Propose frames of people and houses when processing photos", under the intake's row.
        const regionsSaid = last?.regions;
        const showRegions = regionsAuto.rid === rid && !regionsAuto.gone && features.includes(REGIONS_AUTO_FEATURE)
            && (!!regionsSaid || regionsAuto.want !== undefined) && !agentless;
        if (!showIntake && !showSort && !showRun && !showRegions) {
            host.innerHTML = '';
            return;
        }
        const h = strings.history;
        const up = this.researchBridgeUp(rid);
        const device = inDeviceMode();
        const grouped = processingOn(features);
        const s199 = strings.materials.agentSort;
        const focusId = ['research-intake-auto', 'research-regions-auto', 'research-sort-confirm', 'research-run-confirm'].find(id => document.activeElement?.id === id) ?? '';
        const focusWhen = !!document.activeElement?.closest('#research-intake-when');
        let intakeHtml = '';
        if (showIntake) {
            if (intake.want !== undefined && said?.auto === intake.want) delete intake.want;
            const on = intake.sending ?? intake.want ?? said?.auto === true;
            const note = !up ? '' : intake.note ?? '';
            // On its way (6.1): the new state at once, dashed and locked (keeping its focus), its words after 120 ms.
            const pend = !!intake.busy;
            const noteHtml = note ? `<p class="research-stories-note research-intake-note" id="research-intake-note"><span>${esc(note)}</span></p>` : '';
            intakeHtml = grouped ? `
                <p class="settings-sub">${esc(h.whenLabel)}</p>
                ${whenSegmentHtml({ id: 'research-intake-when', auto: on, off: !up, ...(pend ? { pend: pendAttrs(INTAKE_PEND).replace(' aria-disabled="true"', '') } : {}) })}
                <p class="settings-desc research-when-desc">${esc(on ? h.whenAutoDesc : h.whenManualDesc)}</p>${pend ? pendStatusHtml(INTAKE_PEND) : ''}
                ${noteHtml}` : `
                <label class="settings-checkbox research-intake-row"${pend ? pendAttrs(INTAKE_PEND).replace(' aria-disabled="true"', '') : ''}>
                    <input type="checkbox" id="research-intake-auto"${on ? ' checked' : ''}${!up ? ' disabled' : pend ? ' aria-disabled="true"' : ''}>
                    <span class="settings-text">
                        <span class="settings-name">${esc(h.intakeTitle)}</span>
                        <span class="settings-desc">${esc(h.intakeDesc)}</span>${pend ? pendStatusHtml(INTAKE_PEND) : ''}
                    </span>
                </label>
                ${noteHtml}`;
        }
        let regionsHtml = '';
        if (showRegions) {
            if (regionsAuto.want !== undefined && regionsSaid?.auto === regionsAuto.want) delete regionsAuto.want;
            const on = regionsAuto.sending ?? regionsAuto.want ?? regionsSaid?.auto === true;
            const note = !up ? '' : regionsAuto.note ?? '';
            const pend = !!regionsAuto.busy;
            regionsHtml = `
                <label class="settings-checkbox research-intake-row research-regions-row"${pend ? pendAttrs(REGIONS_PEND).replace(' aria-disabled="true"', '') : ''}>
                    <input type="checkbox" id="research-regions-auto"${on ? ' checked' : ''}${!up ? ' disabled' : pend ? ' aria-disabled="true"' : ''}>
                    <span class="settings-text">
                        <span class="settings-name">${esc(grouped ? s199.whatRegions : h.regionsAutoTitle)}</span>
                        <span class="settings-desc">${esc(grouped ? s199.whatRegionsHint : h.regionsAutoDesc)}</span>${pend ? pendStatusHtml(REGIONS_PEND) : ''}
                    </span>
                </label>
                ${note ? `<p class="research-stories-note research-intake-note research-regions-note" id="research-regions-note"><span>${esc(note)}</span></p>` : ''}`;
        }
        // A "without asking" switch (sort, run): through the bridge, no terminal, so no mark (a refused switching on
        // gives the terminal's command as text); on a device switching on is not offered, switching off is.
        // `asks`: the switch says the opposite (199, "State the cost"): on = the research asks.
        const confirmRow = (st: ConfirmSwitchState, saidNow: SortConfirm | undefined, o: {
            id: string; rowClass: string; pendKey: string; title: string; desc: string; asks?: boolean;
        }): { html: string; note?: { text: string; command?: string | null } } => {
            if (st.want !== undefined && saidNow === st.want) delete st.want;
            // Switched on in the terminal after a refusal: the command is not needed any more.
            if (st.note?.raise && saidNow === 'no') delete st.note;
            const on = (st.sending ?? st.want ?? saidNow) === 'no';
            const locked = confirmSwitchLocked(on, device);
            const note = !up ? undefined : st.note ?? (locked ? { text: o.asks ? h.askCostComputerOnly : h.confirmComputerOnly } : undefined);
            const pend = !!st.busy;
            return {
                html: `
                <label class="settings-checkbox research-intake-row ${o.rowClass}"${pend ? pendAttrs(o.pendKey).replace(' aria-disabled="true"', '') : ''}>
                    <input type="checkbox" id="${o.id}"${on !== !!o.asks ? ' checked' : ''}${!up || locked ? ' disabled' : pend ? ' aria-disabled="true"' : ''}>
                    <span class="settings-text">
                        <span class="settings-name">${esc(o.title)}</span>
                        <span class="settings-desc">${esc(o.desc)}</span>${pend ? pendStatusHtml(o.pendKey) : ''}
                    </span>
                </label>`,
                ...(note ? { note } : {}),
            };
        };
        // Spec 123 P2: with `sort.confirm.app` it is switched on here (after a confirmation); else only in the terminal.
        const sortApp = features.includes(SORT_CONFIRM_APP_FEATURE);
        const sort = showSort ? confirmRow(sortConfirm, sortSaid, {
            id: 'research-sort-confirm', rowClass: 'research-sort-confirm-row', pendKey: SORT_CONFIRM_PEND,
            ...(grouped
                ? { title: h.askCost, desc: sortApp ? h.askCostDesc : `${h.askCostDesc} ${h.askCostTerminalOnly}`, asks: true }
                : { title: h.sortConfirmTitle, desc: sortApp ? h.sortConfirmDesc : `${h.sortConfirmDesc} ${h.sortConfirmTerminalOnly}` }),
        }) : null;
        const run = showRun ? confirmRow(runConfirm, runSaid, {
            id: 'research-run-confirm', rowClass: 'research-run-confirm-row', pendKey: RUN_CONFIRM_PEND,
            title: h.runConfirmTitle, desc: h.runConfirmDesc,
        }) : null;
        const processHtml = grouped ? `
            <fieldset class="research-transcripts research-intake research-process">
                <legend>${esc(h.processSection)}</legend>${intakeHtml}
                <p class="settings-sub">${esc(h.whatLabel)}</p>
                <label class="settings-checkbox research-intake-row research-what-data-row">
                    <input type="checkbox" id="research-what-data" checked disabled>
                    <span class="settings-text">
                        <span class="settings-name">${esc(s199.whatData)}</span>
                        <span class="settings-desc">${esc(`${s199.whatDataHint} ${h.whatAlways}`)}</span>
                    </span>
                </label>${regionsHtml}${sort ? `
                <p class="settings-sub">${esc(h.manualLabel)}</p>${sort.html}` : ''}
                <p class="settings-group-note research-process-note">${esc(h.variantANote)}</p>${up ? '' : `
                <p class="research-stories-note research-process-off">${esc(h.offRunNote)}</p>`}
            </fieldset>` : `
            <fieldset class="research-transcripts research-intake">
                <legend>${esc(h.intakeSection)}</legend>${intakeHtml}${regionsHtml}${sort?.html ?? ''}
            </fieldset>`;
        host.innerHTML = `${showIntake || showRegions || sort ? processHtml : ''}${run ? `
            <fieldset class="research-transcripts research-run-confirm">
                <legend>${esc(h.runConfirmSection)}</legend>${run.html}
            </fieldset>` : ''}`;
        const addNote = (fieldset: string, id: string, note: { text: string; command?: string | null } | undefined): void => {
            if (!note) return;
            const p = el('p', `research-stories-note research-intake-note ${id}`);
            p.id = id;
            p.appendChild(el('span', undefined, note.text));
            if (note.command) p.append(' ', commandLine(note.command, c => this.copyResearchLiveCommand(c)));
            // Grouped, the answer stands under its switch, over the group's closing note.
            const last = host.querySelector(`${fieldset} > .research-process-note`);
            if (last) last.before(p); else host.querySelector(fieldset)!.appendChild(p);
        };
        addNote('fieldset.research-intake', 'research-sort-confirm-note', sort?.note);
        addNote('fieldset.research-run-confirm', 'research-run-confirm-note', run?.note);
        const input = host.querySelector<HTMLInputElement>('#research-intake-auto');
        // Locked while on its way: a click changes nothing (the row drawn again as it stands).
        input?.addEventListener('change', () => {
            if (intake.busy) { this.renderResearchIntakeRow(); return; }
            void this.setResearchIntake(input.checked);
        });
        const whenInputs = host.querySelectorAll<HTMLInputElement>('#research-intake-when input');
        whenInputs.forEach(radio => radio.addEventListener('change', () => {
            if (intake.busy) { this.renderResearchIntakeRow(); return; }
            void this.setResearchIntake(radio.value === 'auto');
        }));
        const regionsInput = host.querySelector<HTMLInputElement>('#research-regions-auto');
        regionsInput?.addEventListener('change', () => {
            if (regionsAuto.busy) { this.renderResearchIntakeRow(); return; }
            void this.setResearchRegionsAuto(regionsInput.checked);
        });
        const sortInput = host.querySelector<HTMLInputElement>('#research-sort-confirm');
        sortInput?.addEventListener('change', () => {
            if (sortConfirm.busy || sortConfirm.asking) { this.renderResearchIntakeRow(); return; }
            void this.switchResearchConfirm('sort', sortInput.checked !== grouped, sortApp, grouped);
        });
        const runInput = host.querySelector<HTMLInputElement>('#research-run-confirm');
        runInput?.addEventListener('change', () => {
            if (runConfirm.busy || runConfirm.asking) { this.renderResearchIntakeRow(); return; }
            void this.switchResearchConfirm('run', runInput.checked, true);
        });
        if (focusId) host.querySelector<HTMLInputElement>(`#${focusId}`)?.focus({ preventScroll: true });
        if (focusWhen) [...whenInputs].find(i => i.checked)?.focus({ preventScroll: true });
    },

    /**
     * Spec 123 K2.2: a "without asking" switch clicked. Switching on asks first in the app's confirmation dialog
     * (`ask`: when the research lets the app write `no`; else the research refuses it with the terminal's command, as
     * before); Cancel writes nothing and the switch stays off. Switching off is written at once. `askCost`: the same
     * question in the words of "State the cost before a manual start" switched off (199).
     */
    async switchResearchConfirm(which: 'sort' | 'run', on: boolean, ask: boolean, askCost = false): Promise<void> {
        const st = which === 'sort' ? sortConfirm : runConfirm;
        const set = (c: SortConfirm) => which === 'sort' ? this.setResearchSortConfirm(c) : this.setResearchRunConfirm(c);
        if (!on) { await set('ask'); return; }
        if (!ask) { await set('no'); return; }
        const h = strings.history;
        const rid = st.rid;
        st.asking = true;
        let ok = false;
        try {
            ok = await this.showConfirm(
                askCost ? h.askCostOffText : which === 'sort' ? h.sortConfirmAskText : h.runConfirmAskText,
                askCost ? h.askCostOffTitle : which === 'sort' ? h.sortConfirmAskTitle : h.runConfirmAskTitle,
                { confirmLabel: askCost ? h.askCostOffGo : h.confirmSwitchOn },
            );
        } finally {
            delete st.asking;
        }
        if (!ok || st.rid !== rid) { this.renderResearchIntakeRow(); return; }
        await set('no');
    },

    /**
     * `intake.auto` of a research written (199): shared by Settings and the batch's "Same next time". A refusal
     * with its sentence; `gone`: an archive, without the setting. null: the research is not the open tree's or
     * its bridge is down.
     */
    async setIntakeAuto(rid: string, auto: boolean): Promise<ProcessingWrite | null> {
        const ctx = this.historyManageContext();
        if (ctx?.researchId !== rid || !ctx.base) return null;
        const r = await postBridgeIntake(ctx.base, auto, ctx.features);
        if (!r.ok) return { ok: false, gone: r.code === 'archive', note: this.processingRefusal(r) };
        const now = r.intake?.auto ?? auto;
        this.noteProcessing(rid, { intake: now });
        return { ok: true, auto: now };
    },

    /** `regions.auto` the same way (199): Settings, the dialog's and the batch's "Same next time". */
    async setRegionsAuto(rid: string, auto: boolean): Promise<ProcessingWrite | null> {
        const ctx = this.historyManageContext();
        if (ctx?.researchId !== rid || !ctx.base) return null;
        const r = await postBridgeRegionsAuto(ctx.base, auto, ctx.features);
        if (!r.ok) return { ok: false, gone: r.code === 'archive', note: this.processingRefusal(r) };
        const now = r.regions?.auto ?? auto;
        this.noteProcessing(rid, { regions: now });
        return { ok: true, auto: now };
    },

    /** Why a setting of processing was not written. */
    processingRefusal(r: { code?: string; status?: number; reason?: string; held?: ResearchWriteHeld }): string {
        const W = strings.live.waitingWrite;
        switch (r.code) {
            case 'busy': return strings.history.errBusy;
            case 'locked': return W.locked;
            default: return writeHeldText(r, held => this.researchWriteHeldText(held, false).toast);
        }
    },

    /**
     * Spec 130 K2.1: `POST /intake {"auto": bool}` at once, both ways; a refusal says why under the row and the
     * switch stays as the research says (an archive: the row goes).
     */
    async setResearchIntake(auto: boolean): Promise<void> {
        const rid = intake.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        if (!base || intake.busy) { this.renderResearchIntakeRow(); return; }
        intake.busy = true;
        intake.sending = auto;
        delete intake.note;
        startPend(INTAKE_PEND, { redraw: () => this.renderResearchIntakeRow() });
        this.renderResearchIntakeRow();
        const r = await this.setIntakeAuto(rid, auto);
        if (intake.rid !== rid) { dropPend(INTAKE_PEND); return; }
        await endPend(INTAKE_PEND);
        delete intake.busy;
        delete intake.sending;
        if (r?.ok) intake.want = r.auto;
        else if (r?.gone) intake.gone = true;
        else intake.note = r?.note ?? strings.live.waitingWrite.writeFailed;
        this.renderResearchIntakeRow();
    },

    /**
     * Spec 188 §9: `POST /settings/regions {"auto": …}` — the new state at once (dashed and locked while on its way),
     * a refusal's sentence under the row with the switch back as the research keeps it; an archive (no agent) drops the row.
     */
    async setResearchRegionsAuto(auto: boolean): Promise<void> {
        const rid = regionsAuto.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        if (!base || regionsAuto.busy) { this.renderResearchIntakeRow(); return; }
        regionsAuto.busy = true;
        regionsAuto.sending = auto;
        delete regionsAuto.note;
        startPend(REGIONS_PEND, { redraw: () => this.renderResearchIntakeRow() });
        this.renderResearchIntakeRow();
        const r = await this.setRegionsAuto(rid, auto);
        if (regionsAuto.rid !== rid) { dropPend(REGIONS_PEND); return; }
        await endPend(REGIONS_PEND);
        delete regionsAuto.busy;
        delete regionsAuto.sending;
        if (r?.ok) regionsAuto.want = r.auto;
        else if (r?.gone) regionsAuto.gone = true;
        else regionsAuto.note = r?.note ?? strings.live.waitingWrite.writeFailed;
        this.renderResearchIntakeRow();
    },

    /**
     * Spec 102 U8: `POST /settings/sort {"confirm": …}`. `ask` is written at once; `no` is refused (403
     * `sort.raise`): the switch stays off and the sentence gives the terminal's command, until the status says `no`.
     * Other refusals as `intake` (an archive: the row goes).
     */
    async setResearchSortConfirm(confirm: SortConfirm): Promise<void> {
        const rid = sortConfirm.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        if (!base || sortConfirm.busy) { this.renderResearchIntakeRow(); return; }
        sortConfirm.busy = true;
        sortConfirm.sending = confirm;
        delete sortConfirm.note;
        startPend(SORT_CONFIRM_PEND, { redraw: () => this.renderResearchIntakeRow() });
        this.renderResearchIntakeRow();
        const r = await postBridgeSortConfirm(base, confirm, ctx!.features);
        if (sortConfirm.rid !== rid) { dropPend(SORT_CONFIRM_PEND); return; }
        await endPend(SORT_CONFIRM_PEND);
        delete sortConfirm.busy;
        delete sortConfirm.sending;
        if (r.ok) {
            sortConfirm.want = r.sort?.confirm ?? confirm;
        } else {
            const W = strings.live.waitingWrite;
            switch (r.code) {
                case 'raise': sortConfirm.note = raiseNote(r.raiseReason, r.command, processingOn(ctx!.features)); break;
                case 'archive': sortConfirm.gone = true; break;
                case 'busy': sortConfirm.note = { text: strings.history.errBusy }; break;
                case 'locked': sortConfirm.note = { text: W.locked }; break;
                case 'network': sortConfirm.note = { text: strings.history.storiesBridgeDown }; break;
                default: sortConfirm.note = { text: writeHeldText(r, held => this.researchWriteHeldText(held, false).toast) };
            }
        }
        this.renderResearchIntakeRow();
    },

    /**
     * Spec 123 P2: `POST /settings/run {"confirm": …}` (the computer's setting, no commit): the value of the reply is
     * kept until the status says it, and put into the status known here, so the dialog of the work on the queue says
     * it at once. A refused switching on (403 `run.raise`) keeps the switch off with its sentence; an archive's
     * refusal takes the row away.
     */
    async setResearchRunConfirm(confirm: SortConfirm): Promise<void> {
        const rid = runConfirm.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        if (!base || runConfirm.busy) { this.renderResearchIntakeRow(); return; }
        runConfirm.busy = true;
        runConfirm.sending = confirm;
        delete runConfirm.note;
        startPend(RUN_CONFIRM_PEND, { redraw: () => this.renderResearchIntakeRow() });
        this.renderResearchIntakeRow();
        const r = await postBridgeRunConfirm(base, confirm, ctx!.features);
        if (runConfirm.rid !== rid) { dropPend(RUN_CONFIRM_PEND); return; }
        await endPend(RUN_CONFIRM_PEND);
        delete runConfirm.busy;
        delete runConfirm.sending;
        if (r.ok) {
            const now = r.confirm ?? confirm;
            runConfirm.want = now;
            const s = liveSession();
            if (s?.researchId === rid && s.work) s.work = { ...s.work, confirm: now };
            this.noteRunConfirm(rid, now);
        } else {
            const W = strings.live.waitingWrite;
            switch (r.code) {
                case 'raise': runConfirm.note = raiseNote(r.raiseReason, r.command); break;
                case 'archive': runConfirm.gone = true; break;
                case 'busy': runConfirm.note = { text: strings.history.errBusy }; break;
                case 'network': runConfirm.note = { text: strings.history.storiesBridgeDown }; break;
                default: runConfirm.note = { text: writeRefusedText(r, held => this.researchWriteHeldText(held, false).toast) };
            }
        }
        this.renderResearchIntakeRow();
    },

    /**
     * Spec 060: "Who decides hypotheses" — only with `hypotheses.decide` and a
     * value in `/status` (not in an archive nor a research waiting for its
     * agent: no host there); the choice follows the research's status; without
     * the bridge at rest with its sentence.
     */
    renderResearchHypothesesRow(): void {
        const host = document.querySelector<HTMLElement>(`#${SETTINGS_ID} #research-hypos-host`);
        // Under an open question nothing is redrawn: the focus comes back to the choice it was asked from.
        if (!host || (hypos.asking && host.firstElementChild)) return;
        const rid = hypos.rid;
        const ctx = this.historyManageContext();
        const last = ctx?.researchId === rid ? ctx.lastStatus : this.researchStatusOf(rid);
        const features = ctx?.researchId === rid ? ctx.features : last?.features ?? [];
        const up = this.researchBridgeUp(rid);
        const said = up && last ? last.hypothesesDecide : last?.hypothesesDecide ?? lastBridgeStatus(rid)?.hypothesesDecide;
        if (!features.includes(HYPOTHESES_DECIDE_FEATURE) || !said) {
            host.innerHTML = '';
            return;
        }
        const r = strings.research;
        // The same choice decides the tasks to reconsider too where the research says so (spec 194 K6.7).
        const tasks = features.includes(TASK_REVIEW_AGENT_FEATURE);
        if (hypos.want !== undefined && said === hypos.want) delete hypos.want;
        const value = hypos.sending ?? hypos.want ?? said;
        const note = !up ? undefined : hypos.note;
        // A refusal is said as an alert once (a redraw does not say it again).
        const alert = !!note && note === hypos.note && !!hypos.note.retry && !hypos.note.said;
        if (alert) hypos.note!.said = true;
        const focused = (document.activeElement as HTMLInputElement | null)?.name === 'research-hypos-decide'
            ? (document.activeElement as HTMLInputElement).value : '';
        // On its way (6.1): the chosen one dashed with its words after 120 ms, the others locked keeping their focus.
        const off = !up ? ' disabled' : hypos.busy ? ' aria-disabled="true"' : '';
        const option = (v: ResearchHypothesesDecide, label: string, ai: boolean): string => {
            const pend = hypos.busy && v === value;
            return `
                <label class="settings-checkbox research-hypos-row"${pend ? pendAttrs(HYPOS_PEND).replace(' aria-disabled="true"', '') : ''}>
                    <input type="radio" name="research-hypos-decide" value="${v}"${v === value ? ' checked' : ''}${off}>
                    <span class="settings-text"><span class="settings-name">${esc(label)}${ai
                        ? ` <span class="research-ai-badge" title="${esc(r.aiCostHint)}" aria-hidden="true">${esc(r.aiBadge)}</span>` : ''}</span>${pend ? pendStatusHtml(HYPOS_PEND) : ''}</span>
                </label>`;
        };
        host.innerHTML = `
            <fieldset class="research-transcripts research-hypos" id="research-hypos">
                <legend>${esc(tasks ? r.hypoDecideTasksTitle : r.hypoDecideTitle)}</legend>
                ${option('person', r.hypoDecidePerson, false)}
                ${option('agent', r.hypoDecideAgent, true)}
                <p class="research-hypos-desc">${esc(tasks ? r.hypoDecideTasksDesc : r.hypoDecideDesc)}</p>
                <p class="research-not-retroactive"><span class="research-not-retroactive-icon" aria-hidden="true">i</span><span>${esc(tasks ? r.hypoDecideTasksNotRetro : r.hypoDecideNotRetro)}</span></p>
                ${note ? `<p class="research-stories-note research-hypos-note${'retry' in note && note.retry ? ' is-err' : ''}" id="research-hypos-note"${alert ? ' role="alert"' : ''}><span>${esc(note.text)}</span>${'retry' in note && note.retry
                    ? ` <button type="button" class="link-button research-hypos-retry" id="research-hypos-retry">${esc(strings.busy.retry)}</button>` : ''}${'link' in note && note.link
                    ? ` <button type="button" class="link-button" id="research-hypos-note-link">${researchActionLabel(note.link.label, note.link.mark ?? 'none', { size: 12 })}</button>` : ''}</p>` : ''}
            </fieldset>`;
        host.querySelectorAll<HTMLInputElement>('input[name="research-hypos-decide"]').forEach(input => {
            input.addEventListener('change', () => { if (input.checked) void this.chooseResearchHypothesesDecide(input.value as ResearchHypothesesDecide); });
            // The choice as it stands taken again (no change): the answer to another choice under the row goes.
            input.addEventListener('click', () => {
                if (input.value !== value || !hypos.note || hypos.busy) return;
                delete hypos.note;
                this.renderResearchHypothesesRow();
            });
            if (focused && input.value === focused) input.focus({ preventScroll: true });
        });
        host.querySelector<HTMLButtonElement>('#research-hypos-note-link')?.addEventListener('click', () => hypos.note?.link?.run());
        host.querySelector<HTMLButtonElement>('#research-hypos-retry')?.addEventListener('click', () => hypos.note?.retry?.());
    },

    /** A choice clicked: the agent, where it is switched on here (spec 201 K3.12), after its question. */
    async chooseResearchHypothesesDecide(decide: ResearchHypothesesDecide): Promise<void> {
        const rid = hypos.rid;
        const features = this.historyManageContext()?.features;
        if (decide !== 'agent' || hypos.busy || !agentDecidesHere(features)) {
            await this.setResearchHypothesesDecide(decide);
            return;
        }
        hypos.asking = true;
        let ok = false;
        try {
            ok = await this.confirmAgentDecides(features!.includes(TASK_REVIEW_AGENT_FEATURE) ? 'hypothesesTasks' : 'hypotheses');
        } finally {
            delete hypos.asking;
        }
        if (ok && hypos.rid === rid) await this.setResearchHypothesesDecide(decide, true);
        else this.renderResearchHypothesesRow();
    },

    /**
     * Spec 060: `POST /hypotheses {decide}` — the person at once, the agent `confirmed` here (spec 201 K3.12);
     * otherwise the research confirms the agent in its terminal (the sentence and its link under the row); the
     * choice stays as the research says.
     */
    async setResearchHypothesesDecide(decide: ResearchHypothesesDecide, confirmed = false): Promise<void> {
        const rid = hypos.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        if (!base || hypos.busy) { this.renderResearchHypothesesRow(); return; }
        const r = strings.research;
        hypos.busy = true;
        hypos.sending = decide;
        delete hypos.note;
        startPend(HYPOS_PEND, { redraw: () => this.renderResearchHypothesesRow() });
        this.renderResearchHypothesesRow();
        const scheme = announcedResearchScheme();
        const res = await postBridgeHypotheses(base, decide, ctx!.features, { tree: rid, ...(scheme ? { scheme } : {}) }, confirmed);
        if (hypos.rid !== rid) { dropPend(HYPOS_PEND); return; }
        await endPend(HYPOS_PEND);
        delete hypos.busy;
        delete hypos.sending;
        const retry = (): void => void this.setResearchHypothesesDecide(decide, confirmed);
        if (res.ok) {
            hypos.want = res.decide ?? decide;
            this.noteHypothesesDecide(rid, hypos.want);
        } else if (res.code === 'link') {
            const url = res.link;
            hypos.note = {
                text: r.hypoDecideConfirm,
                ...(url ? { link: { label: r.hypoDecideConfirmLink, run: () => this.launchResearchLink(url, 'terminal'), mark: researchUrlMark(url) ?? 'terminal' } } : {}),
            };
        } else if (res.code === 'busy') {
            hypos.note = { text: strings.history.errBusy, retry };
        } else {
            hypos.note = { text: writeRefusedText(res, held => this.researchWriteHeldText(held, false).toast), retry };
        }
        this.renderResearchHypothesesRow();
    },

    /**
     * Spec 059 §4: "Reading documents" — only with `read.sourceTask` (not in an archive nor a research waiting for
     * its agent: no host there); the choice follows the research's status (no value said: `ask`); without the
     * bridge the choices rest, dimmed, with its sentence.
     */
    renderResearchReadTaskRow(): void {
        const host = document.querySelector<HTMLElement>(`#${SETTINGS_ID} #research-readtask-host`);
        if (!host) return;
        const rid = readTask.rid;
        const ctx = this.historyManageContext();
        const last = (ctx?.researchId === rid ? ctx.lastStatus : this.researchStatusOf(rid)) ?? lastBridgeStatus(rid);
        const features = ctx?.researchId === rid ? ctx.features : last?.features ?? [];
        if (!features.includes(READ_SOURCE_TASK_FEATURE)) {
            host.innerHTML = '';
            return;
        }
        const was = host.querySelector<HTMLDetailsElement>('#research-readtask-group');
        if (was) readTask.open = was.open;
        const up = this.researchBridgeUp(rid);
        const said: ReadTaskSetting = last?.accepts?.read?.sourceTask ?? 'ask';
        if (readTask.want !== undefined && said === readTask.want) delete readTask.want;
        const value = readTask.want ?? said;
        let note: ReadTaskSettingNote | undefined = readTask.busy ? { kind: 'busy', words: pendStatusHtml(READ_TASK_PEND) }
            : !up ? undefined : readTask.note;
        // A refusal is said as an alert once (a redraw does not say it again).
        if (note && note === readTask.note && note.kind === 'text' && note.retry && !readTask.said) {
            readTask.said = true;
            note = { ...note, alert: true };
        }
        const focused = (document.activeElement as HTMLInputElement | null)?.name === 'research-read-task'
            ? (document.activeElement as HTMLInputElement).value : '';
        host.innerHTML = readTaskSettingHtml({ value, open: !!readTask.open, up, note });
        host.querySelector<HTMLDetailsElement>('#research-readtask-group')?.addEventListener('toggle', (e) => {
            readTask.open = (e.currentTarget as HTMLDetailsElement).open;
        });
        host.querySelectorAll<HTMLInputElement>('input[name="research-read-task"]').forEach(input => {
            input.addEventListener('change', () => { if (input.checked) void this.setResearchReadTask(input.value as ReadTaskSetting); });
            if (focused && input.value === focused) input.focus({ preventScroll: true });
        });
        host.querySelector<HTMLButtonElement>('#research-readtask-retry')?.addEventListener('click', () => {
            if (readTask.retry) void this.setResearchReadTask(readTask.retry);
        });
    },

    /** Spec 059 §4: `POST /sourceTask {sourceTask}` — written at once; the choice stays as the research says. */
    async setResearchReadTask(value: ReadTaskSetting): Promise<void> {
        const rid = readTask.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        if (!base || readTask.busy) { this.renderResearchReadTaskRow(); return; }
        readTask.busy = true;
        readTask.want = value;
        delete readTask.note;
        delete readTask.retry;
        startPend(READ_TASK_PEND, { redraw: () => this.renderResearchReadTaskRow() });
        this.renderResearchReadTaskRow();
        const res = await postBridgeReadTask(base, value, ctx!.features, { tree: rid });
        if (readTask.rid !== rid) { dropPend(READ_TASK_PEND); return; }
        await endPend(READ_TASK_PEND);
        delete readTask.busy;
        if (res.ok) {
            readTask.want = res.value ?? value;
            readTask.note = { kind: 'ok' };
        } else {
            delete readTask.want;
            readTask.retry = value;
            readTask.said = false;
            readTask.note = {
                kind: 'text',
                text: res.code === 'busy' ? strings.history.errBusy
                    : writeRefusedText(res, held => this.researchWriteHeldText(held, false).toast),
                retry: true,
            };
        }
        this.renderResearchReadTaskRow();
    },

    /**
     * "Change in the research settings ›" (the reading's footer, spec 059 §1 C/D): the dialog opens with
     * "Reading documents" open, scrolled into view in the dialog (its own scroll, not the page's) and
     * highlighted for a moment.
     */
    openReadTaskSettings(): void {
        this.closeActionsMenu();
        const id = TreeManager.getActiveTreeId();
        if (!id) return;
        void this.showResearchTreeSettings(id).then(() => {
            this.flashResearchSettingsGroup('research-readtask-group', 'input[name="research-read-task"]:checked', () => { readTask.open = true; });
        });
    },

    /** A group of the dialog opened, scrolled into view in the dialog (its own scroll, not the page's), highlighted for a moment and focused. */
    flashResearchSettingsGroup(groupId: string, focusSelector: string, opened: () => void): void {
        const group = document.querySelector<HTMLDetailsElement>(`#${SETTINGS_ID} #${groupId}`);
        if (!group) return;
        group.open = true;
        opened();
        let box: HTMLElement | null = group.parentElement;
        while (box && box.scrollHeight <= box.clientHeight + 1) box = box.parentElement;
        if (box) box.scrollTop += group.getBoundingClientRect().top - box.getBoundingClientRect().top - 12;
        group.classList.add('is-flash');
        window.setTimeout(() => group.classList.remove('is-flash'), READ_TASK_FLASH_MS);
        group.querySelector<HTMLElement>(focusSelector)?.focus({ preventScroll: true });
    },

    /**
     * Spec 105 §4: "Books" — only with `books` and its part said (not in an archive nor a research waiting for its
     * agent: no host there); the values follow the research's status, also when they change in its terminal, but
     * never under a number being typed (`force`: a redraw of this group's own write). Without the bridge the controls
     * rest, dimmed, with its sentence.
     */
    renderResearchBooksRow(force = false): void {
        const host = document.querySelector<HTMLElement>(`#${SETTINGS_ID} #research-books-host`);
        if (!host) return;
        const rid = books.rid;
        const ctx = this.historyManageContext();
        const last = (ctx?.researchId === rid ? ctx.lastStatus : this.researchStatusOf(rid)) ?? lastBridgeStatus(rid);
        const features = ctx?.researchId === rid ? ctx.features : last?.features ?? [];
        if (books.gone || !booksOn({ features, books: last?.books })) {
            host.innerHTML = '';
            return;
        }
        const active = document.activeElement as HTMLElement | null;
        if (!force && active?.id === 'research-books-min' && host.contains(active)) {
            books.stale = true;
            return;
        }
        delete books.stale;
        const was = host.querySelector<HTMLDetailsElement>('#research-books-group');
        if (was) books.open = was.open;
        const up = this.researchBridgeUp(rid);
        const said = last!.books!.settings;
        if (books.want && sameBooksSettings(said, books.want)) delete books.want;
        const settings = books.want ?? said;
        const note: BooksSettingNote | undefined = books.busy ? { kind: 'busy' }
            : !up ? undefined : books.note;
        const focusId = books.focusId ?? (active && host.contains(active) && BOOKS_FOCUSABLE.includes(active.id) ? active.id : '');
        const wholeFocus = whole.focus ?? this.wholeFocusOf(active, host);
        delete whole.focus;
        host.innerHTML = booksSettingHtml({ settings, open: !!books.open, up, note, invalid: books.invalid ?? null, archives: this.wholeArchiveRows(last!.books!, features ?? []) });
        this.bindWholeArchives(host);
        host.querySelector<HTMLDetailsElement>('#research-books-group')?.addEventListener('toggle', (e) => {
            books.open = (e.currentTarget as HTMLDetailsElement).open;
        });
        const min = host.querySelector<HTMLInputElement>('#research-books-min');
        if (min) {
            const take = (): void => {
                const text = min.value.trim();
                if (!text && !min.validity.badInput) {
                    // An empty field takes the research's value back.
                    delete books.invalid;
                    this.renderResearchBooksRow(true);
                    return;
                }
                const n = booksMinTasksInput(text);
                if (n === null) {
                    books.invalid = text;
                    books.focusId = 'research-books-min';
                    this.renderResearchBooksRow(true);
                    delete books.focusId;
                    return;
                }
                delete books.invalid;
                if (n === settings.minTasks) { this.renderResearchBooksRow(true); return; }
                void this.setResearchBooks({ minTasks: n }, 'research-books-min');
            };
            min.addEventListener('change', take);
            min.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); take(); } });
            // A redraw held while typing comes when the field is left.
            min.addEventListener('blur', () => {
                window.setTimeout(() => { if (books.stale && document.activeElement?.id !== 'research-books-min') this.renderResearchBooksRow(); }, 0);
            });
        }
        const same = host.querySelector<HTMLInputElement>('#research-books-same');
        same?.addEventListener('change', () => { void this.setResearchBooks({ sameBook: same.checked ? 'yes' : 'no' }, 'research-books-same'); });
        host.querySelector<HTMLButtonElement>('#research-books-min-reset')?.addEventListener('click', () => {
            delete books.invalid;
            void this.setResearchBooks({ minTasks: 'default' }, 'research-books-min');
        });
        host.querySelector<HTMLButtonElement>('#research-books-same-reset')?.addEventListener('click', () => {
            void this.setResearchBooks({ sameBook: 'default' }, 'research-books-same');
        });
        host.querySelector<HTMLButtonElement>('#research-books-retry')?.addEventListener('click', () => {
            if (books.last) void this.setResearchBooks(books.last, books.focusId ?? 'research-books-min');
        });
        if (focusId) {
            const el = host.querySelector<HTMLElement>(`#${focusId}`) ?? (focusId.endsWith('-reset') ? host.querySelector<HTMLElement>(`#${focusId.replace('-reset', '')}`) : null);
            if (el && !(el as HTMLInputElement).disabled) el.focus({ preventScroll: true });
        }
        if (wholeFocus) {
            const row = host.querySelector<HTMLElement>(`.research-books-archive[data-archive="${CSS.escape(wholeFocus.host)}"]`);
            const target = row?.querySelector<HTMLElement>(wholeFocus.sel)
                ?? row?.querySelector<HTMLElement>('[data-whole][aria-checked="true"]');
            if (target && !(target as HTMLButtonElement).disabled) target.focus({ preventScroll: true });
            else if (target) row?.querySelector<HTMLElement>('[data-whole][aria-checked="true"]')?.focus({ preventScroll: true });
        }
    },

    /** The control of an archive's row that has the focus, as a selector found again after a redraw. */
    wholeFocusOf(active: HTMLElement | null, host: HTMLElement): { host: string; sel: string } | undefined {
        const row = active && host.contains(active) ? active.closest<HTMLElement>('.research-books-archive') : null;
        const h = row?.dataset.archive;
        if (!h || !active) return undefined;
        if (active.dataset.whole) return { host: h, sel: `[data-whole="${active.dataset.whole}"]` };
        if (active.dataset.wholeAct) return { host: h, sel: `[data-whole-act="${active.dataset.wholeAct}"]` };
        if (active.classList.contains('waiting-audit__preview-title')) return { host: h, sel: '.waiting-audit__preview-title' };
        return undefined;
    },

    /** The rows of "Whole book to download": each archive as the research said it (or a switch's answer until the next status). */
    wholeArchiveRows(books: LiveBooks, features: readonly string[]): WholeArchiveRow[] {
        for (const [h, w] of whole.want) {
            const said = books.archives?.find(x => x.host === h);
            if (!said || wholeAgrees(said, w.a) || Date.now() - w.at > WHOLE_WANT_MS) whole.want.delete(h);
        }
        const fixAllowed = features.includes(BOOKS_FIX_FEATURE) && researchDeviceAllows('waiting-fix');
        const title = (id: string): string => {
            const b = books.list.find(x => x.id === id);
            return b ? bookTitle(b) : '';
        };
        return (books.archives ?? []).map(said => {
            const a = whole.want.get(said.host)?.a ?? said;
            return {
                archive: a, busy: whole.busy.has(a.host), note: whole.note.get(a.host) ?? null, fixAllowed,
                fix: fixAllowed ? whole.fix.get(a.host) ?? null : null, ownDate: a.own ? wholeOwnDate(a.own.at) : '', bookTitle: title,
            };
        });
    },

    /** The archives' controls: the segment (a click or the arrows), Try again, Fix, Cancel, Fix in the preview, Undo; Escape in a preview is Cancel. */
    bindWholeArchives(host: HTMLElement): void {
        const box = host.querySelector<HTMLElement>('#research-books-whole');
        if (!box) return;
        const rowOf = (t: HTMLElement): string => t.closest<HTMLElement>('.research-books-archive')?.dataset.archive ?? '';
        box.addEventListener('click', (e) => {
            const t = (e.target as HTMLElement).closest<HTMLElement>('[data-whole], [data-whole-act]');
            const h = t ? rowOf(t) : '';
            if (!t || !h || (t as HTMLButtonElement).disabled) return;
            if (t.dataset.whole) {
                if (t.getAttribute('aria-checked') !== 'true') void this.setWholeArchive(h, wholeHaveOf(t.dataset.whole as WholeChoice));
                return;
            }
            switch (t.dataset.wholeAct) {
                case 'retry': { const w = whole.last.get(h); if (w !== undefined) void this.setWholeArchive(h, w); break; }
                case 'fix': void this.openWholeFix(h); break;
                case 'cancel': this.cancelWholeFix(h); break;
                case 'apply': void this.applyWholeFix(h); break;
                case 'undo': void this.undoWholeFix(h); break;
            }
        });
        box.addEventListener('keydown', (e) => {
            const t = e.target as HTMLElement;
            const h = rowOf(t);
            if (!h) return;
            if (e.key === 'Escape' && t.closest('.research-books-whole-preview') && whole.fix.get(h)?.phase !== 'busy') {
                // The preview closes, not the dialog.
                e.preventDefault();
                e.stopPropagation();
                this.cancelWholeFix(h);
                return;
            }
            if (!t.dataset.whole) return;
            const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            const opts = [...t.parentElement!.querySelectorAll<HTMLButtonElement>('[data-whole]')];
            const next = opts[(opts.indexOf(t as HTMLButtonElement) + step + opts.length) % opts.length];
            if (!next || next.disabled) return;
            whole.focus = { host: h, sel: `[data-whole="${next.dataset.whole}"]` };
            void this.setWholeArchive(h, wholeHaveOf(next.dataset.whole as WholeChoice));
        });
    },

    /** Why a write of an archive's whole book did not go, said (an archive tree: the group goes). */
    wholeRefusalText(res: WholeWriteRefusal): string {
        const W = strings.live.waitingWrite;
        const T = strings.treeSettings;
        switch (res.code) {
            case 'gone': return T.whole.gone;
            case 'none': return T.whole.none;
            case 'changed': return T.whole.changed;
            case 'busy': return T.booksBusyErr;
            case 'locked': return W.locked;
            case 'network': return strings.history.storiesBridgeDown;
            default: return writeRefusedText(res, held => this.researchWriteHeldText(held, false).toast);
        }
    },

    /** The research's status asked again after a write (the dialog redraws from it). */
    wholeStatusSoon(base: string): void {
        void this.askResearchBridge(whole.rid, BRIDGE_ANSWER_MS, base);
    },

    /**
     * The person's word on an archive's whole book (spec 105 K6.2, `POST /books/whole`): only from this segment,
     * the person's click; it applies to every book of the archive on this computer. The answer's archive is shown
     * until the next status, and "N tasks say the other way" with Fix comes with it.
     */
    async setWholeArchive(h: string, have: WholeHave): Promise<void> {
        const rid = whole.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        if (!base || whole.busy.has(h)) return;
        whole.busy.add(h);
        whole.last.set(h, have);
        whole.note.delete(h);
        whole.fix.delete(h);
        whole.focus ??= { host: h, sel: `[data-whole="${have === 'default' ? 'default' : have ? 'yes' : 'no'}"]` };
        const focus = whole.focus;
        this.renderResearchBooksRow(true);
        const res = await postBridgeBooksWhole(base, h, have, ctx!.features);
        if (whole.rid !== rid) return;
        whole.busy.delete(h);
        if (res.ok) {
            if (res.archive) {
                // The answer's archive carries no counts (the research says `fix` beside it): its fix, the undoable as known.
                const known = whole.want.get(h)?.a ?? this.historyManageContext()?.lastStatus?.books?.archives?.find(x => x.host === h);
                wantWhole(h, { ...res.archive, fix: res.fix, undoable: known?.undoable ?? res.archive.undoable });
            }
            whole.note.set(h, { text: strings.treeSettings.whole.ok, ok: true });
            this.wholeStatusSoon(base);
        } else if (res.code === 'archive') {
            books.gone = true;
        } else {
            whole.note.set(h, { text: this.wholeRefusalText(res), retry: res.code === 'busy' || res.code === 'network' });
        }
        whole.focus = focus;
        this.renderResearchBooksRow(true);
    },

    /** Fix the archive's tasks (spec 105 K6.4): the research's preview read (nothing written), shown in the row. */
    async openWholeFix(h: string): Promise<void> {
        const rid = whole.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        // Not while the archive's word is being written: its answer would take the preview's place (1201 N3).
        if (!base || whole.fix.has(h) || whole.busy.has(h)) return;
        whole.note.delete(h);
        whole.fix.set(h, { phase: 'loading' });
        this.renderResearchBooksRow(true);
        await this.readWholeFix(h, base, ctx!.features);
    },

    /** The preview read (again): shown and its title focused; nothing to fix: said; refused: said under the row. */
    async readWholeFix(h: string, base: string, features: readonly string[] | null | undefined, error?: string): Promise<void> {
        const rid = whole.rid;
        const res = await postBridgeBooksFixPreview(base, h, features);
        if (whole.rid !== rid || !whole.fix.has(h)) return;
        if (res.ok && (res.preview.changes.length > 0 || res.preview.left.length > 0)) {
            whole.fix.set(h, { phase: 'preview', preview: res.preview, ...(error ? { error } : {}) });
            whole.focus = { host: h, sel: '.waiting-audit__preview-title' };
        } else {
            whole.fix.delete(h);
            whole.note.set(h, { text: res.ok ? strings.treeSettings.whole.none : this.wholeRefusalText(res) });
            whole.focus = { host: h, sel: '[data-whole-act="fix"]' };
            if (res.ok || res.code === 'none' || res.code === 'gone') this.wholeStatusSoon(base);
            if (!res.ok && res.code === 'archive') books.gone = true;
        }
        this.renderResearchBooksRow(true);
    },

    /** Cancel (or Escape): the preview closes, the focus back on Fix. */
    cancelWholeFix(h: string): void {
        const st = whole.fix.get(h);
        if (!st || st.phase === 'busy') return;
        whole.fix.delete(h);
        whole.focus = { host: h, sel: '[data-whole-act="fix"]' };
        this.renderResearchBooksRow(true);
    },

    /**
     * Fix in the preview (the person's confirmation, one operation): `{do: apply, stamp}` as the preview gave it.
     * Written: the row says how many, Undo stands beside it; changed meanwhile: the preview read again and said so.
     */
    async applyWholeFix(h: string): Promise<void> {
        const rid = whole.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        const st = whole.fix.get(h);
        if (!base || !st || st.phase !== 'preview' || st.preview.changes.length === 0) return;
        whole.fix.set(h, { phase: 'busy', preview: st.preview });
        whole.focus = { host: h, sel: '[data-whole-act="apply"]' };
        this.renderResearchBooksRow(true);
        const res = await postBridgeBooksFixApply(base, h, st.preview.stamp, ctx!.features);
        if (whole.rid !== rid) return;
        if (res.ok) {
            whole.fix.delete(h);
            const a = whole.want.get(h)?.a ?? this.historyManageContext()?.lastStatus?.books?.archives?.find(x => x.host === h);
            const n = res.done.length || st.preview.changes.length;
            if (a) {
                wantWhole(h, { ...a, fix: Math.max(0, a.fix - n), undoable: a.undoable + n });
            }
            whole.note.set(h, { text: strings.treeSettings.whole.fixed(n), ok: true });
            whole.focus = { host: h, sel: '[data-whole-act="undo"]' };
            this.wholeStatusSoon(base);
            this.renderResearchBooksRow(true);
            return;
        }
        if (res.code === 'changed') {
            // The tasks changed since the preview: it is read again, and the row says why.
            whole.fix.set(h, { phase: 'loading' });
            this.renderResearchBooksRow(true);
            await this.readWholeFix(h, base, ctx!.features, strings.treeSettings.whole.changed);
            return;
        }
        if (res.code === 'none' || res.code === 'gone' || res.code === 'archive') {
            whole.fix.delete(h);
            whole.note.set(h, { text: this.wholeRefusalText(res) });
            if (res.code === 'archive') books.gone = true;
            this.wholeStatusSoon(base);
        } else {
            whole.fix.set(h, { phase: 'preview', preview: st.preview, error: this.wholeRefusalText(res) });
        }
        this.renderResearchBooksRow(true);
    },

    /** Undo the fix (`{do: undo}`): the tasks set right before as they were; those changed since stay, said so. */
    async undoWholeFix(h: string): Promise<void> {
        const rid = whole.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        if (!base || whole.busy.has(h)) return;
        whole.busy.add(h);
        whole.note.delete(h);
        this.renderResearchBooksRow(true);
        const res = await postBridgeBooksFixUndo(base, h, ctx!.features);
        if (whole.rid !== rid) return;
        whole.busy.delete(h);
        const W = strings.treeSettings.whole;
        if (res.ok) {
            const a = whole.want.get(h)?.a ?? this.historyManageContext()?.lastStatus?.books?.archives?.find(x => x.host === h);
            if (a) {
                wantWhole(h, { ...a, fix: a.fix + res.undone.length, undoable: Math.max(0, a.undoable - res.undone.length - res.changed.length) });
            }
            whole.note.set(h, { text: res.changed.length > 0 ? `${W.undone} ${W.undoChanged(res.changed.length)}` : W.undone, ok: true });
            whole.focus = { host: h, sel: '[data-whole-act="fix"]' };
            this.wholeStatusSoon(base);
        } else {
            if (res.code === 'archive') books.gone = true;
            whole.note.set(h, { text: this.wholeRefusalText(res), retry: false });
            whole.focus = { host: h, sel: '[data-whole-act="undo"]' };
        }
        this.renderResearchBooksRow(true);
    },

    /** Spec 105 §4: `POST /books` — written at once; the values stay as the research says. */
    async setResearchBooks(body: BooksSettingBody, from: string): Promise<void> {
        const rid = books.rid;
        const ctx = this.historyManageContext();
        const base = ctx?.researchId === rid ? ctx.base : null;
        if (!base || books.busy) { this.renderResearchBooksRow(true); return; }
        const status = ctx!.lastStatus?.books?.settings;
        books.busy = true;
        books.last = body;
        if (status) books.want = booksSettingsAsked(books.want ?? status, body);
        delete books.note;
        this.renderResearchBooksRow(true);
        const res = await postBridgeBooks(base, body, ctx!.features);
        if (books.rid !== rid) return;
        delete books.busy;
        if (res.ok) {
            if (res.settings) books.want = res.settings;
            books.note = { kind: 'ok' };
        } else {
            delete books.want;
            const W = strings.live.waitingWrite;
            switch (res.code) {
                case 'archive': books.gone = true; break;
                case 'busy': books.note = { kind: 'text', text: strings.treeSettings.booksBusyErr, retry: true }; break;
                case 'invalid': books.note = { kind: 'text', text: strings.treeSettings.minTasksInvalid }; break;
                case 'locked': books.note = { kind: 'text', text: W.locked }; break;
                default: books.note = { kind: 'text', text: writeRefusedText(res, held => this.researchWriteHeldText(held, false).toast) };
            }
        }
        books.focusId = from;
        this.renderResearchBooksRow(true);
        delete books.focusId;
    },

    /** Save the choice at once (it goes with the next send). */
    async setResearchTranscripts(treeId: TreeId, value: ResearchTranscripts): Promise<void> {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link || (link.transcripts ?? 'lead') === value) return;
        if (value === 'lead') {
            TreeManager.patchResearchLink(treeId, { transcripts: undefined, transcriptsAt: undefined, olderSources: undefined });
        } else {
            const data = DataManager.getCurrentTreeId() === treeId ? DataManager.getData() : await readTree(treeId);
            TreeManager.patchResearchLink(treeId, {
                transcripts: 'evidence',
                transcriptsAt: new Date().toISOString(),
                olderSources: data ? sourcesAtSwitch(data, link.sentSources) : {},
            });
        }
        this.refreshResearchSyncUi();
    },

    /**
     * Once per tree tied to a research (one from before 3.9, or opened from
     * the research rather than handed over): how should changes go? Asked when
     * the tree is open, its research running and nothing else on screen; the
     * way it goes now is checked and marked "(so far)" — nothing changes
     * unless the user says so. × / Esc leave it unanswered: asked again when
     * the tree is next opened (sending goes on as it went).
     */
    maybeAskResearchSendMode(treeId: TreeId): void {
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link || link.copy || !researchHere() || DataManager.getCurrentTreeId() !== treeId || DataManager.isReadOnly()) return;
        if (researchAutoState(treeId).modeAsked || askLater.has(treeId) || document.getElementById(ASK_ID)) return;
        if (document.querySelector('.modal-overlay.active, #research-changes-panel, .actions-menu-dropdown.active, #actions-menu-dropdown.active')
            || this.isFollowingActiveResearch()) return;
        const t = strings.treeSettings;
        const current = researchSendMode(link);
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = ASK_ID;
        overlay.innerHTML = `
            <div class="modal modal--md research-mode-ask research-send-dialog" role="dialog" data-dialog-kind="decision" aria-modal="true" aria-labelledby="research-mode-ask-title">
                <div class="modal-header">
                    <div class="audit-log-heading">
                        <h2 id="research-mode-ask-title">${esc(t.askTitle)}</h2>
                        <div class="audit-log-subtitle">${esc(t.askSub(TreeManager.getTreeMetadata(treeId)?.name ?? ''))}</div>
                    </div>
                    <button type="button" class="close-btn" id="research-mode-ask-x" data-dismiss aria-label="${esc(strings.buttons.close)}">&times;</button>
                </div>
                <div class="research-send-dialog-body">
                    <fieldset class="research-transcripts research-send-mode research-mode-ask-cards" aria-labelledby="research-mode-ask-title">
                        ${researchSendModeCardsHtml(current, compactScreen(), ASK_GROUP, current, newTieSendMode(this.researchAgentlessFor(link.id, link)))}
                    </fieldset>
                    ${researchSendPrinciplesHtml(true)}
                </div>
                <div class="buttons research-send-dialog-foot">
                    <span class="research-send-dialog-note">${esc(t.askNote)}</span>
                    <button type="button" class="primary research-mode-ask-answer" id="research-mode-ask-save">${esc(t.askKeep)}</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        this.pushDialog(ASK_ID);
        normalizeModal(overlay.querySelector('.modal') as HTMLElement);
        const answer = overlay.querySelector('#research-mode-ask-save') as HTMLButtonElement;
        // Keep while the choice is how it goes now, else Save.
        overlay.querySelectorAll<HTMLInputElement>(`input[name="${ASK_GROUP}"]`).forEach(input => input.addEventListener('change', () => {
            answer.textContent = researchSendModeChecked(overlay, ASK_GROUP) === current ? t.askKeep : t.askSave;
        }));
        (overlay.querySelector('#research-mode-ask-x') as HTMLButtonElement).onclick = () => this.dismissResearchModeAsk(treeId);
        answer.onclick = () => this.closeResearchModeAsk(treeId, researchSendModeChecked(overlay, ASK_GROUP));
        answer.focus();
    },

    /** The tree was opened again: its one-time question, closed unanswered, is asked again. */
    forgetResearchModeAskLater(treeId: TreeId): void {
        askLater.delete(treeId);
    },

    /** × / Esc on the one-time question: no answer, asked again when the tree is next opened. */
    dismissResearchModeAsk(treeId?: TreeId): void {
        const id = treeId ?? TreeManager.getActiveTreeId();
        if (id) askLater.add(id);
        document.querySelectorAll(`#${ASK_ID}`).forEach(el => el.remove());
        this.dialogStack = this.dialogStack.filter(d => d !== ASK_ID);
    },

    /** The one-time question answered: the choice (null: keep how it goes) stored explicitly, never asked again. */
    closeResearchModeAsk(treeId: TreeId, choice: ResearchSendMode | null): void {
        document.querySelectorAll(`#${ASK_ID}`).forEach(el => el.remove());
        this.dialogStack = this.dialogStack.filter(d => d !== ASK_ID);
        patchResearchAutoState(treeId, { modeAsked: true });
        const link = TreeManager.getTreeMetadata(treeId)?.research;
        if (!link) return;
        const mode = choice ?? researchSendMode(link);
        if (mode !== researchSendMode(link)) this.setResearchSendMode(treeId, mode);
        else if (link.sendMode !== mode) TreeManager.patchResearchLink(treeId, { sendMode: mode });
        this.refreshResearchSyncUi();
    },

    closeResearchTreeSettings(): void {
        // Every copy of it (opened twice, the button of the upper one closed only the lower).
        document.querySelectorAll(`#${SETTINGS_ID}`).forEach(el => el.remove());
        this.dialogStack = this.dialogStack.filter(d => d !== SETTINGS_ID);
    },

    /** "Older sources with a transcription": the catalog filtered to the unverified ones. */
    async showUnverifiedSources(treeId: TreeId): Promise<void> {
        if (DataManager.getCurrentTreeId() !== treeId) await this.switchToTree(treeId, { follow: false });
        if (DataManager.getCurrentTreeId() !== treeId) return;
        this.closeTreeManagerDialog();
        this.sourcesFilter = 'unverifiedTranscript';
        this.showSourcesDialog();
    },
});
