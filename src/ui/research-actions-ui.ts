/**
 * The research's actions from the app — a Strom Research tree, on a
 * computer: the toolbar's Research menu (and its group in the More sheet), the
 * "Export all" reminder in Actions / More, the person menu's "Research ›", the
 * "Review again" dialog and "Find a source in the research".
 * Every action is a strom-research:// link the research announced (see
 * research-ui.ts, section F); the work itself happens in the research, which
 * asks the user there before it writes or spends anything.
 */

import { activatedElement } from './busy.js';
import { DataManager } from '../data.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { formatLiveClock } from '../live-time.js';
import { PersonId, PartnershipId } from '../types.js';
import { yearOf } from '../dates.js';
import {
    RESEARCH_LINK_ACTIONS, RESEARCH_TOOL_ACTIONS, RESEARCH_TOOL_GROUPS, ResearchLinkAction, ResearchReviewScope, ResearchStoryDo,
    ResearchToolAction, researchPersonRef, researchLinkMark, type ResearchActionMark,
    researchBridgeMark, researchDeviceAllows, researchDeviceState, type ResearchDeviceAction,
    inShowcase, showcaseActionMark, showcaseOff, type ResearchShowcaseAction,
} from '../research-link.js';
import type { LiveWaiting } from '../research-link.js';
import type { DeviceStoryRef } from './device-story-ui.js';
import { archivesOnDevice } from '../research-archives.js';
import { showcaseOffAttrs } from './sample-why.js';
import { uiModule } from './module.js';
import { updateBusyText, researchHere, researchReachable, researchDevice, liveSession } from './research-ui.js';
import { PersonMenuAction } from './context-menu.js';
import { personSubtitle } from './person-sources-ui.js';
import { normalizeModal } from './modal-skeleton.js';
import { researchSendMode, isBlockSendAction } from './research-sync-ui.js';
import { exportReminderDue, lastExportAll, noteExportReminderShown } from '../research-device.js';
import { exportDate } from './snapshots-ui.js';
import { waitingLineTodoCount, waitingTodoCount } from '../research-waiting.js';
import { researchOpenMark, researchActionLabel, researchActionMark, researchMarkFlags } from './research-open-mark.js';
import { researchOpenSvg } from '../history-symbols.js';
import { overviewInWindow } from '../windows/overview-window.js';
import { deviceComputerName, inDeviceMode, thisDeviceId } from './device-mode-ui.js';
import { deviceUndoableSend } from './device-progress-ui.js';
import { deviceDownNow } from './device-offline-ui.js';

export { researchOpenMark } from './research-open-mark.js';

/** The mark alone, decorative (the footer's legend: the sentence beside it says it). */
function researchOpenSvgMark(size: 12 | 14): string {
    return `<span class="research-open-mark" aria-hidden="true">${researchOpenSvg(size)}</span>`;
}

const REVIEW_ID = 'research-review-modal';
const SCOPE_KEY = 'strom-research-review-scope';
const SCOPES: ResearchReviewScope[] = ['person', 'family', 'line'];

/** HTML-escape a string for innerHTML (text and attribute values). */
function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function rememberedScope(): ResearchReviewScope {
    try {
        const v = localStorage.getItem(SCOPE_KEY);
        return SCOPES.includes(v as ResearchReviewScope) ? v as ResearchReviewScope : 'person';
    } catch {
        return 'person';
    }
}

function rememberScope(scope: ResearchReviewScope): void {
    try { localStorage.setItem(SCOPE_KEY, scope); } catch { /* not remembered */ }
}

/** The research's own rule: born less than 100 years ago and not known to have died. */
function mayBeLiving(personId: PersonId): boolean {
    const p = DataManager.getPerson(personId);
    if (!p || p.isDeceased === true || p.deathDate) return false;
    if (p.isDeceased === false) return true;
    const born = yearOf(p.birthDate);
    return born !== null && new Date().getFullYear() - born < 100;
}

/** One item of the research menu. */
interface SubmenuItem {
    id: string;
    label: string;
    /** The UI method it runs, with its string arguments. */
    method: string;
    args?: string[];
    /** Continues in the research: its mark at the end (§6). */
    ext?: boolean;
    /** Opens a page of its own in the menu ("Research tools ›"). */
    submenu?: boolean;
    /** Starts an AI agent (costs): the AI label. */
    ai?: boolean;
    /** A count at the end ("Awaiting action  2"). */
    count?: number;
    /** What the count says to a screen reader (default: "Awaiting action: 2"). */
    countSr?: string;
    /** A quiet second line ("sent 11:20"). */
    sub?: string;
    /** A state pill at the end ("on · 2", "connection problem"). */
    pill?: { text: string; tone: 'on' | 'error' | 'off' };
    /** Not possible now (`aria-disabled`, grey): its second line says why. */
    disabled?: boolean;
    /** A separate item right under it ("Open research" beside an inactive item, with its link's mark). */
    link?: { label: string; method: string; mark: ResearchActionMark };
    /** Something of it runs now: a green dot with a ring. */
    dot?: boolean;
    /** A quiet value at the end ("1.7.0"). */
    val?: string;
    /** It asks for attention (an update): an amber dot at the end. */
    attn?: boolean;
    /** More said to a screen reader than the label (what a dot means). */
    srNote?: string;
    /** A tooltip (the overview's row while the overview is in its own window: a click brings it to the front). */
    title?: string;
}

/**
 * The research menu's content: the toolbar dropdown and the More sheet's page draw it alike.
 * The state block on top, at most six actions, "Other actions ⌄" (the now-and-then items, the
 * occasional ones quieter, opened in place), and the footer with what the mark means.
 */
interface ResearchMenuModel {
    /** The tree is tied to a research: the footer (what the mark means, when an item carries it). */
    foot: boolean;
    /** The state blocks: the research's state (or following live), an older research. */
    blocks: string;
    first: SubmenuItem[];
    more: SubmenuItem[];
    moreQuiet: SubmenuItem[];
    /** Something under "Other actions" asks for attention: said on its row (a dot), not on the button (D7). */
    moreAttention: string;
    /** The footer's whole sentence: its title and the description of every item with the mark. */
    note: string;
    waiting: number;
    /** The research tools it announced ("Research tools ›", §8); empty: no item. */
    tools: ResearchToolAction[];
    /** A device of the home network (spec 094 §6): one quiet sentence at the end, what stays on the computer. */
    onlyComputer?: string;
}

/** A row of the More sheet's research group. */
export interface ResearchSheetRow {
    label: string;
    run: () => void;
    count?: number;
    ai?: boolean;
    ext?: boolean;
    ariaLabel: string;
    /** A quiet value at the end ("1 284"). */
    value?: string;
    id?: string;
    /** Grey, not run (a device without its computer, spec 094 §7). */
    disabled?: boolean;
    /** Greyed in the showcase with this mark: in sight, a tap says why (sample-why.ts). */
    showcase?: ResearchActionMark;
}

/** The More sheet's research group (a narrow window with a mouse): the state in one line and the frequent actions. */
export interface ResearchSheetGroup {
    /** The state, when its block offers something: its title and first action. */
    state?: { tone: string; title: string; action?: { label: string; asLink: boolean; research?: boolean; ai?: boolean; showcase?: ResearchActionMark; run: () => void } };
    rows: ResearchSheetRow[];
}

/** The signal on the Research button: a waiting count, a dot for attention, a dot for changes not sent. */
export type ResearchMenuSignal = '' | 'count' | 'attention' | 'unsent';

/** An intake older than this can no longer be taken back from the app. */
const UNDO_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Actions of the state block that stand for "Send changes" (the row then goes). */
const BLOCK_SENDS = ['send', 'startAndSend', 'showChangesFirst'];

/** At most this many actions before "Other actions ⌄" (promoted ones count; "Open research" gives way first). */
const FIRST_LEVEL_MAX = 6;

/**
 * The research's action behind each item of the menu (spec 094 §6): on a device of the home network an item
 * is drawn only when `researchDeviceAllows` its action; items of the app alone (materials, the view's links,
 * the state before loading) have none.
 */
const MENU_ITEM_ACTIONS: Readonly<Record<string, ResearchDeviceAction>> = {
    'research-item-live': 'live', 'research-item-waiting': 'waiting-answer', 'research-item-send': 'send',
    'research-item-changes': 'send', 'research-item-images': 'excerpt',
    'research-item-chat': 'chat', 'research-item-queue-work': 'work', 'research-item-open': 'open',
    'research-item-start': 'open', 'research-item-install': 'setup', 'research-item-about': 'setup',
    'research-item-read': 'read-document', 'research-item-history': 'history', 'research-item-version': 'load-version',
    'research-item-update': 'update', 'research-item-phone': 'devices', 'research-item-fixes': 'fixes',
    'research-item-verify': 'verify-bulk', 'research-item-tools': 'research-tools', 'research-item-undo': 'sync-undo',
    'research-item-tree-settings': 'tree-settings', 'research-item-setup': 'setup', 'research-item-undo-this': 'sync-undo-this',
    'research-item-archives': 'archives-read',
};

/**
 * "Research ›" of a person in the showcase (spec 143 K4.1): "Send to research" and "Ask the agent" greyed, each
 * with its group's mark; a click, Enter or a tap says why (sample-why.ts) and runs nothing.
 */
export function showcasePersonResearchActions(): PersonMenuAction[] {
    const r = strings.research;
    const row = (action: string, what: ResearchShowcaseAction, label: string): PersonMenuAction[] => {
        if (!showcaseOff(what)) return [];
        const mark = showcaseActionMark(what);
        return [{
            action, label, disabled: true, showcase: what, external: mark !== 'none', badge: mark === 'agent' ? 'ai' : undefined,
            ariaLabel: [label, mark === 'agent' ? r.aiBadge : '', mark !== 'none' ? r.opensInResearchSr : ''].filter(Boolean).join(', '),
        }];
    };
    return [...row('research-send', 'send', strings.sync.sendButton), ...row('research-ask', 'chat', r.askAgent)];
}

/** The menu's rows of the showcase's main actions (spec 143 K4.1): drawn greyed with their marks, a click says why. */
const SHOWCASE_MENU_OFF: ReadonlySet<string> = new Set(['research-item-send', 'research-item-chat', 'research-item-queue-work']);

/** The showcase's attributes of a greyed row ('' : not one). */
function itemShowcaseOff(item: SubmenuItem): string {
    const action = MENU_ITEM_ACTIONS[item.id];
    return action && SHOWCASE_MENU_OFF.has(item.id) ? showcaseOffAttrs(action, item.label) : '';
}

/** An item of the menu drawn here (always outside the device mode). */
function itemAllowed(item: SubmenuItem): boolean {
    const action = MENU_ITEM_ACTIONS[item.id];
    return !action || researchDeviceAllows(action);
}

/** An item that opens a link of the research: its mark by the link's group (`RESEARCH_LINK_MARKS`). */
function opens(mark: ResearchActionMark): Pick<SubmenuItem, 'ext' | 'ai'> {
    return { ext: mark !== 'none', ai: mark === 'agent' };
}

const call = (method: string, arg = ''): string => `window.Strom.UI.${method}(${arg})`;

function itemCall(item: SubmenuItem): string {
    return call(item.method, (item.args ?? []).map(a => `'${a}'`).join(', '));
}

/** An item's accessible name: label (with its count: "Awaiting action: 2"), AI, second line, "opens in the research". */
function itemAria(item: SubmenuItem): string {
    const r = strings.research;
    const aria = [item.count ? item.countSr ?? r.waitingCountSr(item.count) : item.label];
    if (item.val) aria.push(item.val);
    if (item.pill) aria.push(item.pill.text);
    if (item.ai) aria.push(r.aiBadge);
    if (item.sub) aria.push(item.sub);
    if (item.srNote) aria.push(item.srNote);
    if (item.ext) aria.push(r.opensInResearchSr);
    return aria.join(', ');
}

/** The footer's sentence as a description, from a capital (the mark stands before it in the footer). */
function noteSentence(note: string): string {
    return note.charAt(0).toUpperCase() + note.slice(1);
}

/** `desc`: the description of an item that continues in the research (its mark). */
function submenuItemHtml(item: SubmenuItem, desc = ''): string {
    const r = strings.research;
    const described = desc ? ` aria-description="${esc(desc)}"` : '';
    const link = item.link
        ? `<div class="tree-switcher-action research-item-sublink" id="${item.id}-link" role="menuitem" tabindex="0"`
            + ` aria-label="${esc(item.link.label)}, ${esc(r.opensInResearchSr)}"${described} onclick="${call(item.link.method)}">`
            + `<span class="research-item-label">${esc(item.link.label)}</span>${researchActionMark(item.link.mark, { sr: false })}</div>`
        : '';
    const off = itemShowcaseOff(item);
    return `<div class="tree-switcher-action${item.disabled ? ' is-disabled' : ''}${item.sub ? ' research-item--two' : ''}" id="${item.id}" role="menuitem" tabindex="0"`
        + ` aria-label="${esc(itemAria(item))}"${item.title ? ` title="${esc(item.title)}"` : ''}${item.ext && !off ? described : ''}${item.submenu ? ' aria-haspopup="menu"' : ''}${off || (item.disabled ? ' aria-disabled="true"' : ` onclick="${itemCall(item)}"`)}>`
        + (item.dot ? '<span class="research-item-dot" aria-hidden="true"></span>' : '')
        + (item.sub
            ? `<span class="research-item-label research-item-label--two"><span>${esc(item.label)}</span><span class="research-item-sub">${esc(item.sub)}</span></span>`
            : `<span class="research-item-label">${esc(item.label)}</span>`)
        + (item.count ? `<span class="tree-switcher-badge research-count-badge" aria-hidden="true">${item.count}</span>` : '')
        + (item.val ? `<span class="research-item-val" aria-hidden="true">${esc(item.val)}</span>` : '')
        + (item.pill ? `<span class="research-item-pill sel-opt is-${item.pill.tone}" data-sel-form="chip" aria-hidden="true"><span class="research-item-pill-dot"></span>${esc(item.pill.text)}</span>` : '')
        + (item.ai && !item.ext ? `<span class="research-ai-badge" title="${esc(r.aiCostHint)}" aria-hidden="true">${esc(r.aiBadge)}</span>` : '')
        + (item.attn ? '<span class="research-item-attn" aria-hidden="true"></span>' : '')
        + (item.ext ? researchOpenMark({ ai: item.ai, sr: false }) : '')
        + (item.submenu ? '<span class="research-item-chev" aria-hidden="true">›</span>' : '')
        + '</div>' + link;
}

/** "Other actions ⌄": opens its items in place, under it (not a submenu). */
function moreRowHtml(open: boolean, attention: string): string {
    const r = strings.research;
    return `<div class="tree-switcher-action research-item-more" id="research-item-more" role="menuitem" tabindex="0"`
        + ` aria-expanded="${open}" aria-controls="research-menu-more" aria-label="${esc(attention ? `${r.more}, ${attention}` : r.more)}"`
        + ` onclick="${call('toggleResearchMore')}">`
        + `<span class="research-item-label">${esc(r.more)}</span>`
        + (attention ? '<span class="research-item-attn" aria-hidden="true"></span>' : '')
        + '<svg class="research-more-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"'
        + ' stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>'
        + '</div>';
}

const CHEVRON = '<svg class="research-menu-chevron" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor"'
    + ' stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';

/**
 * The export reminder counted as shown in this opening of a menu (Actions,
 * More): it stays until that menu closes, though a refresh redraws it.
 */
let reminderThisOpening = false;

/** Where focus goes back when the research menu closes by Escape: the toolbar pill that opened it, else the button. */
let menuOpener: HTMLElement | null = null;

/** "Other actions" is open (until the menu closes; the More sheet's page opens with it open). */
let moreOpen = false;

/** The menu shows its "Research tools" page (until the menu closes or "‹" goes back). */
let toolsOpen = false;

/** A research tool's title or description (its key in `strings.research.tools`). */
function toolText(key: string): string {
    return (strings.research.tools as unknown as Record<string, string>)[key] ?? key;
}

/** A research tool's row: its title and one-line description, AI where an agent runs, the mark. */
function toolItemHtml(tool: ResearchToolAction): string {
    const r = strings.research;
    const title = toolText(tool.titleKey);
    const desc = toolText(tool.descKey);
    const mark = researchLinkMark(tool.action);
    const aria = [title, ...(mark === 'agent' ? [r.aiBadge] : []), ...(mark !== 'none' ? [r.opensInResearchSr] : [])].join(', ');
    return `<div class="tree-switcher-action research-tool-item" id="research-tool-${tool.action}" role="menuitem" tabindex="0"`
        + ` data-tool="${tool.action}" aria-label="${esc(aria)}" aria-description="${esc(desc)}"`
        + ` onclick="${call('researchActionTool', `'${tool.action}'`)}">`
        + `<span class="research-item-label research-item-label--two"><span class="research-tool-title">${esc(title)}</span>`
        + `<span class="research-tool-desc" aria-hidden="true">${esc(desc)}</span></span>`
        + researchActionMark(mark, { sr: false })
        + '</div>';
}

/** The "Research tools" page: "‹" back, the groups in their order (an empty one without its heading), the footer. */
function toolsPageHtml(tools: ResearchToolAction[], titleId: string): string {
    const t = strings.research.tools;
    const heads: Record<string, string> = { look: t.groupLook, task: t.groupTask, agent: t.groupAgent };
    const groups = RESEARCH_TOOL_GROUPS.map(g => {
        const items = tools.filter(x => x.group === g);
        if (!items.length) return '';
        return `<div class="research-menu-group research-tools-group" role="group" aria-labelledby="research-tools-group-${g}">`
            + `<div class="research-tools-group-title" id="research-tools-group-${g}" role="presentation">${esc(heads[g])}</div>`
            + items.map(toolItemHtml).join('') + '</div>';
    }).join('');
    return '<div class="research-menu-heading research-tools-heading">'
        + `<button type="button" class="research-tools-back" role="menuitem" aria-label="${esc(strings.contextMenu.back)}"`
        + ` onclick="${call('closeResearchTools')}"><span aria-hidden="true">‹</span></button>`
        + `<span class="research-menu-title" id="${titleId}">${esc(t.title)}</span>`
        + '</div>' + groups
        + `<div class="research-tools-foot" role="none">${esc(t.foot)}</div>`;
}

/** The More sheet's research page is showing (the menu is drawn there, not in the dropdown). */
function sheetResearchBody(): HTMLElement | null {
    const body = document.getElementById('research-sheet-menu');
    return body && !body.closest('[hidden]') ? body : null;
}

/** The first or last item of a research menu, the title's own controls left out of "first". */
function menuItems(menu: HTMLElement): HTMLElement[] {
    return Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'))
        .filter(el => el.getClientRects().length > 0 && !(el as HTMLButtonElement).disabled);
}

export const researchActionsMethods = uiModule({
    // ==================== THE RESEARCH MENU ====================

    /** The Research button and menu: a research tree on a computer, its data not locked. */
    researchMenuShown(): boolean {
        // View mode (spec 153 §5): no research action is offered, the research's data stay readable.
        if (DataManager.isBrowse()) return false;
        return researchReachable() && !DataManager.isLocked() && this.activeResearchId() !== null;
    },

    /** The research on this computer announced at least one link (and it is not switched off). */
    researchAnyAnnounced(): boolean {
        return RESEARCH_LINK_ACTIONS.some(a => this.researchLinkAvailable(a));
    },

    /** Tasks waiting for the user, as the menu counts them (0 when the menu is not shown). */
    researchWaitingCount(): number {
        // A device of the home network (spec 094 P3) gets no links, its bridge answers what waits.
        if (!this.researchMenuShown() || (!this.researchAnyAnnounced() && !researchDevice())) return 0;
        // Its bridge not known here: what it once said is waiting is not shown as now.
        if (!this.activeResearchModeKnown()) return 0;
        // What was sent and waits for a reply asks nothing of the user now.
        const items = this.researchWaiting()?.items ?? [];
        // Nor the work outside the directions (spec 050): the overview says how much of it there is.
        const live = liveSession();
        const rid = this.activeResearchId();
        const said = live && live.waiting === items ? live : rid ? this.researchStatusOf(rid) : null;
        return said ? waitingLineTodoCount({ features: said.features, researches: said.researches, waitingCounts: said.waitingCounts, waiting: items })
            : waitingTodoCount(items);
    },

    /** What the research menu holds now (the conditions of every item). */
    researchMenuModel(): ResearchMenuModel {
        const r = strings.research;
        const waiting = this.researchWaitingCount();
        const block = this.researchSyncBlockData();
        // The block itself offers "Load new version" then: not again as a row under it.
        const blockLoads = block?.kind === 'newer';
        // The block offers the send ("Send", "Start and send", "What will be sent"): no "Send changes" row beside it.
        const blockSends = !!block && block.actions.some(a => BLOCK_SENDS.includes(a.action));
        const researchId = this.activeResearchId();
        const device = researchDevice();
        const capable = !!researchId && this.researchSyncCapable(researchId);
        const bridgeUp = capable && !!researchId && this.researchBridgeFresh(researchId);
        // Answering slowly, or busy working its state out: the bridge runs, its list as a running one's —
        // never "Start the research" nor a version to load through the terminal (1216).
        const bridgeRuns = bridgeUp || (!!researchId && !!this.researchBridgeAnswer(researchId)?.busy);
        const ctx = this.researchSyncLink();
        // Changes go by themselves: no "Send changes" row (the block's "Send now" and its amber actions stand in).
        const autoSend = capable && this.researchAutoOn(ctx?.link);
        // An archive: nothing that leads to an agent.
        const archive = capable && this.activeResearchArchive();
        // A research waiting for its agent (none on this computer): as an archive, the tag too, until the agent starts.
        const agentAway = capable && this.activeResearchAgentAway();
        // A research that tells what it has (1.12+): its state on top, sending straight; an archive says so beside its title.
        const syncBlock = block ? this.researchSyncBlockHtml(block, { tag: archive || agentAway ? strings.sync.archiveTag : undefined }) : '';
        // Nothing that leads to an agent in an archive, while waiting for one, while the research's mode is not known
        // here, nor in the showcase `strom demo` made (spec 143 K2).
        const noAgent = archive || agentAway || !this.activeResearchModeKnown() || this.activeResearchDemo();
        // Only loading from the research: nothing to send, no row for it.
        const sendOff = capable && !!ctx && researchSendMode(ctx.link) === 'off';
        // "Send changes…" opens "What will be sent" first; without the preview it sends at once (no dots).
        const previewFirst = capable && this.researchSendPreviews();
        // Following live the tree is locked and is the research's own: nothing of it to send (menu 1020 §2.7, 2d).
        const following = DataManager.isLiveFollowing();
        const sendRow: SubmenuItem[] = autoSend || sendOff || blockSends || following ? [] : [
            // Straight to a running bridge (no mark); else the research starts it in the terminal.
            { id: 'research-item-send', label: previewFirst ? `${r.sendChanges}…` : r.sendChanges, method: 'researchActionSend', ...opens(!bridgeUp && this.researchLinkAvailable('send') ? researchLinkMark('send') : 'none') },
        ];
        // "What will be sent" where the state block's one button does not lead there (Send sends at once, Start).
        const changesRow: SubmenuItem[] = this.researchBlockChangesElsewhere(block) || (sendRow.length > 0 && capable && this.researchOnlyHeldPreviewed())
            ? [{ id: 'research-item-changes', label: r.whatWillBeSentRow, method: 'researchSyncAction', args: ['showChanges'] }] : [];
        const hasTreeSettings = this.researchTranscriptsCapable(researchId ?? undefined);
        const treeSettings: SubmenuItem[] = hasTreeSettings
            ? [{ id: 'research-item-tree-settings', label: strings.sync.treeSettings, method: 'researchActionTreeSettings' }] : [];
        const materials: SubmenuItem[] = this.batchAvailable() ? [{ id: 'research-item-batch', label: strings.batch.menu, method: 'showBatchDialog' }] : [];
        // The materials window, right under "Add materials…" (its count from the remembered list; none without it).
        if (this.materialsListOn()) {
            const total = this.materialsTotalCount();
            // Sort with the agent (spec 102 §13e): a green dot while it works, the waiting dot once its proposal is ready.
            const sort = this.materialSortMenuMark();
            const sortMark: Partial<SubmenuItem> = sort === 'run' ? { dot: true, srNote: this.materialSortWords().menuRun }
                : sort === 'ready' ? { attn: true, srNote: this.materialSortWords().ready } : {};
            materials.push({ id: 'research-item-materials', label: strings.materials.menu, method: 'openMaterials', ...(total !== null ? { val: total.toLocaleString(getCurrentLanguage()) } : {}), ...sortMark });
        }
        // Connect phone (spec 012): right after the materials, its state in a pill.
        const phoneItem = this.phoneMenuItem();
        const phone: SubmenuItem[] = phoneItem ? [{ id: 'research-item-phone', method: 'showPhoneDialog', ...phoneItem }] : [];
        // Linked in the view only: the list, with how many are shown (a tree whose research says what a variant connects).
        const viewLinks: SubmenuItem[] = this.viewLinksListOffered()
            ? [{ id: 'research-item-view-links', label: strings.viewLinks.menuItem(this.viewLinksShownCount()), method: 'researchActionViewLinks' }] : [];
        // Verify facts in the tree (spec 065 §10l): through the bridge, the AI badge alone; not in an archive.
        const verifyRow: SubmenuItem[] = !noAgent && this.verifyBulkAvailable()
            ? [{ id: 'research-item-verify', label: strings.verify.bulkRow, method: 'showVerifyBulkDialog', ai: researchBridgeMark('verify-bulk') === 'bridgeAgent' }] : [];
        let first: SubmenuItem[];
        let more: SubmenuItem[];
        // Read a document (spec 013): now and then, the first item of "Other actions" (its link and badge as they are).
        let readRow: SubmenuItem[] = [];
        let moreQuiet: SubmenuItem[];
        let note = r.footerFull;
        let moreAttention = '';
        let tools: ResearchToolAction[] = [];
        // First of all, followed or not (spec 057 §7.1): the overview, then following live — Stop while
        // following, else "Follow live" (it stays in the app: no mark; an archive has no agent to follow).
        const followingHere = this.isFollowingActiveResearch();
        // The overview in its own window (spec 079 6g): the row brings that window to the front.
        const overviewRows: SubmenuItem[] = [{
            id: 'research-item-overview', label: strings.live.overviewTitle, method: 'researchActionOverview',
            ...(overviewInWindow() ? { title: strings.win.overviewInWindow } : {}),
        }];
        if (followingHere) overviewRows.push({ id: 'research-item-stop', label: r.stop, method: 'researchActionStop' });
        else if (!noAgent && (this.researchLinkAvailable('live') || device)) overviewRows.push({ id: 'research-item-live', label: r.followLive, method: 'researchActionLive' });
        if (device) {
            // A device of the home network (spec 094 §8, 8.1): the overview, following live, what waits, the send;
            // under "Other actions" the materials — nothing of the terminal, the agent or the research's settings.
            first = [...overviewRows];
            if (waiting > 0) first.push({ id: 'research-item-waiting', label: r.waiting, method: 'researchActionWaiting', count: waiting });
            first.push(...sendRow.map(i => ({ ...i, ext: false, ai: false })));
            const materialsFirst = [...materials].sort((a, b) => Number(b.id === 'research-item-materials') - Number(a.id === 'research-item-materials'));
            // Undo this device's newest send (4.2, 6.1), when the gateway allows it and there is one.
            const undoThis: SubmenuItem[] = this.activeResearchId() && deviceUndoableSend(this.researchStatusOf(this.activeResearchId()!)?.sends, thisDeviceId())
                ? [{ id: 'research-item-undo-this', label: strings.sync.undoThisMenu, method: 'researchActionUndoThisSend' }] : [];
            // Its archives (spec 206 §7; on the computer with the research they are in the tree's settings).
            const words = strings.treeSettings.archives;
            const where = researchId && !archive && !agentAway ? archivesOnDevice(this.archivesStatus(researchId)?.features) : null;
            const archives: SubmenuItem[] = where === 'here' ? [{ id: 'research-item-archives', label: words.menuItem, method: 'researchActionArchives' }]
                : where === 'computer' ? [{ id: 'research-item-archives-computer', label: words.menuItem, method: 'researchActionArchives', disabled: true, sub: words.readComputer }] : [];
            more = [...changesRow, ...materialsFirst, ...archives, ...undoThis, ...viewLinks];
            moreQuiet = [];
        } else if (!this.researchAnyAnnounced()) {
            // No strom-research:// links here (an older research, none announced, or
            // switched off): the way back, and what it is. A research that says what
            // it takes still gets its version loaded and its settings for this tree.
            // Not running and not started from the state block above: started from here
            // (the tree came from a research), with the way to install it while the
            // research is not known on this computer — never neither.
            const blockStarts = !!block?.actions.some(a => a.action === 'startResearch' || a.action === 'startAndSend');
            const startHere = !bridgeRuns && !blockStarts && !!this.researchStartUrl();
            const blockInstalls = !!block?.actions.some(a => a.action === 'installResearch');
            const install = !this.researchKnownHere() && (startHere || blockInstalls);
            const startRow: SubmenuItem[] = startHere
                ? [{ id: 'research-item-start', label: strings.sync.startResearch, method: 'researchSyncAction', args: ['startResearch'], ...opens(this.researchSyncActionMark('startResearch')) }] : [];
            const aboutRow: SubmenuItem[] = install && !blockInstalls
                ? [{ id: 'research-item-install', label: r.awaitingNotInstalled, method: 'researchSyncAction', args: ['installResearch'] }]
                : install ? [] : [{ id: 'research-item-about', label: r.whatIs, method: 'researchActionWhatIs' }];
            // Read a document goes through the bridge, not a strom-research:// link: offered here too.
            const read = noAgent ? null : this.readMenuEntry();
            if (read) readRow = [{ id: 'research-item-read', method: 'showReadDocumentDialog', ...read, link: undefined }];
            first = [...overviewRows, ...startRow, ...sendRow.map(i => ({ ...i, ext: false }))];
            more = [...changesRow, ...verifyRow, ...viewLinks, ...materials, ...phone];
            moreQuiet = [...treeSettings, ...aboutRow];
        } else {
            // First: the overview and following live, what waits, the agent, the research itself, the send.
            first = [...overviewRows];
            if (waiting > 0) first.push({ id: 'research-item-waiting', label: r.waiting, method: 'researchActionWaiting', count: waiting });
            if (!noAgent && this.researchLinkAvailable('chat')) first.push({ id: 'research-item-chat', label: r.continueAgent, method: 'researchActionChat', ...opens(researchLinkMark('chat')) });
            // Work on the queue (spec 052 §5): right under the agent's chat; not while the research works.
            // At the most runs at once (spec 126 U10 §5) grey, its second line says why.
            const workOffer = noAgent ? 'none' : this.queueWorkMenuOffer();
            if (workOffer === 'offer') first.push({ id: 'research-item-queue-work', label: strings.live.queueWork, method: 'researchActionWork', ...opens(researchLinkMark('work')) });
            else if (workOffer === 'limit') first.push({ id: 'research-item-queue-work', label: strings.live.queueWork, method: 'researchActionWork', ...opens(researchLinkMark('work')), disabled: true, sub: this.queueWorkMenuLimitText() });
            const read = noAgent ? null : this.readMenuEntry();
            if (read) readRow = [{ id: 'research-item-read', method: 'showReadDocumentDialog', ...read, link: read.link && this.researchLinkAvailable('open') ? read.link : undefined }];
            if (this.researchLinkAvailable('open')) first.push({ id: 'research-item-open', label: r.openResearch, method: 'researchActionOpen', ...opens(researchLinkMark('open')) });
            first.push(...sendRow);
            // Now and then: a version to load or an update of the research first.
            more = [...changesRow];
            // The bridge answering: the block above offers a newer version when there is one (never beside "in step").
            if (this.researchLinkAvailable('app') && !bridgeRuns && !blockLoads) more.push({ id: 'research-item-version', label: r.loadNewVersion, method: 'researchActionLoadVersion' });
            const known = this.researchWaiting();
            // A newer research: "Update the research 1.7" with the mark, a dot on it and on "Other actions" (not on the button: it does not stand in the way).
            if (known?.update) {
                const version = known.update.version;
                moreAttention = r.updateAvailable(version);
                // A session or run at work: the update does not interrupt it (a quiet second line).
                const working = updateBusyText(known.busy);
                more.push(this.researchLinkAvailable('update')
                    ? { id: 'research-item-update', label: r.updateRow, val: version, method: 'researchActionUpdate', ...opens(researchLinkMark('update')), attn: true, ...(working ? { sub: working } : {}) }
                    : { id: 'research-item-update', label: r.updateRow, sub: working ? `${r.updateAvailable(version)}. ${working}` : r.updateAvailable(version), method: 'researchActionUpdate', disabled: true, attn: true });
            }
            // Then (symbols of history, round 2, 6b): materials, the phone, the tree fixes, the research tools.
            // An archive has no agent: its materials are what it takes, first.
            if (archive) first.push(...materials);
            more.push(...viewLinks, ...(archive ? [] : materials), ...phone);
            // "Tree fixes" (§7): a list of its own in the app, so here and not among the research tools (§8 rule 5).
            const fixes = this.researchFixesMenuEntry();
            if (fixes) more.push({ id: 'research-item-fixes', method: 'researchActionFixes', ...fixes });
            more.push(...verifyRow);
            // "Research tools ›" (§8): the actions the research announced that have no place of their own here.
            tools = RESEARCH_TOOL_ACTIONS.filter(t => this.researchLinkAvailable(t.action) && !(t.ai && noAgent));
            if (tools.length) more.push({ id: 'research-item-tools', label: strings.research.tools.title, method: 'openResearchTools', submenu: true });
            // Occasional: the ways back, the settings.
            moreQuiet = [];
            // "Restore the state before loading" until the next edit (or 7 days); its first hour is the block above.
            const loadBackup = ctx ? this.researchLoadBackup(ctx.treeId) : null;
            if (loadBackup && this.currentResearchSyncState().kind !== 'loaded') {
                moreQuiet.push({ id: 'research-item-restore', label: strings.sync.restoreBeforeLoad, method: 'researchSyncAction', args: ['restoreBeforeLoad'],
                    sub: strings.sync.loadedAt(formatLiveClock(Date.parse(loadBackup.at), Date.now(), getCurrentLanguage())) });
            }
            const intake = known?.lastIntake;
            const sentAt = intake ? Date.parse(intake.at) : NaN;
            // Taking the last send back is the user's (an archive too); not while the research's mode is not known here.
            if ((archive || agentAway || !noAgent) && intake && this.researchLinkAvailable('sync-undo') && Number.isFinite(sentAt) && Date.now() - sentAt < UNDO_MAX_AGE_MS) {
                moreQuiet.push({ id: 'research-item-undo', label: r.undoSend, method: 'researchActionUndoSend', ...opens(researchLinkMark('sync-undo')),
                    sub: r.sentAt(formatLiveClock(sentAt, Date.now(), getCurrentLanguage())) });
            }
            // A task from another person or computer (spec 201): its file is given to the research here.
            if (this.handoverHere()) moreQuiet.push({ id: 'research-item-open-file', label: strings.live.handover.menuOpen, method: 'researchActionOpenFile', sub: strings.live.handover.menuOpenSub });
            moreQuiet.push(...treeSettings);
            // "Settings in the research" is a link in Research for this tree; a row only where that dialog is not offered.
            if (!hasTreeSettings && this.researchLinkAvailable('setup')) {
                moreQuiet.push({ id: 'research-item-setup', label: capable ? r.settingsInResearch : r.settings, method: 'researchActionSetup', ...opens(researchLinkMark('setup')) });
            }
            // Waiting for an agent: where one is installed (the research's menu, first items).
            note = archive ? r.footerFullArchive : agentAway ? r.footerFullWaiting : r.footerFull;
        }
        // A phone whose connection fails asks for action: up from "Other actions".
        const phoneError = phone.find(i => i.pill?.tone === 'error');
        if (phoneError) {
            more = more.filter(i => i !== phoneError);
            first.push(phoneError);
        }
        // Six at most: "Open research" gives way first (the toolbar's pill leads there too).
        if (first.length > FIRST_LEVEL_MAX) {
            const open = first.find(i => i.id === 'research-item-open');
            if (open) {
                first = first.filter(i => i !== open);
                more = [open, ...more];
            }
        }
        // Source images only in the research (or their bulk load): last on the first level while
        // there is room, else first under "Other actions". No dot on the button for it (D7).
        const images = this.researchImagesMenuItem();
        if (images) {
            const row: SubmenuItem = { id: 'research-item-images', label: images.label, method: 'researchActionHeldImages' };
            if (first.length < FIRST_LEVEL_MAX) first.push(row);
            else more = [row, ...more];
        }
        // "History of places" (spec 1028 §1.1): right after reading documents, its summary under it.
        const historySub = this.historyManageAvailable() && !device ? this.historyManageMenuSub() : null;
        const historyRow: SubmenuItem[] = historySub === null ? []
            : [{ id: 'research-item-history', label: strings.history.manage, method: 'openHistoryManageFrom', args: ['menu'], ...(historySub ? { sub: historySub } : {}) }];
        more = [...readRow, ...historyRow, ...more];
        // Following live (the tree locked meanwhile): a block of its own in place of the state.
        const followingBlock = !syncBlock && following
            ? `<div class="research-sync-block research-sync-block--live" id="research-menu-following" role="group" aria-label="${esc(r.followingTitle)}">`
                + '<span class="research-sync-dot" aria-hidden="true"></span>'
                + `<div class="research-sync-status"><div class="research-sync-title">${esc(r.followingTitle)}</div><div class="research-sync-sub">${esc(r.followingSub)}</div></div></div>`
            : '';
        // An older research (it never said what it takes): a state block of its own, "How to update…".
        const blocks = (syncBlock || followingBlock) + this.researchOlderBlockHtml();
        // On a device (spec 094 §6) only what it does through the bridge; one quiet sentence says where the rest is.
        const onlyComputer = device ? strings.device.onlyComputerAll(researchDeviceState()?.computer ?? '') : undefined;
        // A device without its computer (spec 094 §7, 7.3): all grey but "Add materials…" (its photos wait here).
        const away = (list: SubmenuItem[]): SubmenuItem[] => device && deviceDownNow()
            ? list.map(i => i.id === 'research-item-batch' ? i : { ...i, disabled: true })
            : list;
        return {
            foot: !!ctx, blocks, first: away(first.filter(itemAllowed)), more: away(more.filter(itemAllowed)), moreQuiet: away(moreQuiet.filter(itemAllowed)),
            moreAttention: device ? '' : moreAttention, note, waiting, tools: device ? [] : tools, ...(onlyComputer ? { onlyComputer } : {}),
        };
    },

    /** The research menu's HTML; on the More sheet's page a title with "‹" back comes first. */
    researchMenuHtml(model: ResearchMenuModel, opts: { back?: boolean } = {}): string {
        const r = strings.research;
        // The "Research tools" page in place of the menu (the sheet's title id kept: the page is labelled by it).
        if (toolsOpen && model.tools.length) return toolsPageHtml(model.tools, opts.back ? 'research-menu-title' : 'research-tools-title');
        const heading = opts.back
            ? '<div class="research-menu-heading">'
                + `<button type="button" class="research-menu-back" role="menuitem" aria-label="${esc(strings.contextMenu.back)}"><span aria-hidden="true">‹</span></button>`
                + `<span class="research-menu-title" id="research-menu-title">${esc(r.menuTitle)}</span>`
                + '</div>'
            : '';
        const desc = noteSentence(model.note);
        const items = (list: SubmenuItem[]): string => list.map(i => submenuItemHtml(i, desc)).join('');
        const hasMore = model.more.length + model.moreQuiet.length > 0;
        const first = model.first.length || hasMore
            ? `<div class="research-menu-group" role="group">${items(model.first)}${hasMore ? moreRowHtml(moreOpen, model.moreAttention) : ''}</div>`
            : '';
        const more = hasMore
            ? `<div class="research-menu-more" id="research-menu-more" role="group" aria-label="${esc(r.more)}"${moreOpen ? '' : ' hidden'}>`
                + items(model.more)
                + (model.more.length && model.moreQuiet.length ? '<div class="research-more-divider" role="separator"></div>' : '')
                + (model.moreQuiet.length ? `<div class="research-menu-group is-quiet" role="group">${items(model.moreQuiet)}</div>` : '')
                + '</div>'
            : '';
        // Not an item: what the mark means (the whole sentence as its title), only when an item in the menu
        // carries the mark (menu 1020 D8).
        const anyExt = [...model.first, ...model.more, ...model.moreQuiet].some(i => i.ext || !!i.link) || model.blocks.includes('research-open-mark');
        // The showcase's snapshot continues nowhere: its own sentence in place of "continues in the research".
        const foot = !model.foot ? ''
            : inShowcase()
                ? `<div class="research-menu-foot" id="research-menu-foot" role="none"><span class="research-menu-foot-text">${esc(strings.sample.whyTitle)}</span></div>`
                : anyExt
                    ? `<div class="research-menu-foot" id="research-menu-foot" role="none" title="${esc(desc)}"><span class="research-menu-foot-text">${researchOpenSvgMark(12)}${esc(r.footer)}</span></div>`
                    : '';
        const only = model.onlyComputer ? `<div class="research-menu-only-computer" id="research-menu-only-computer" role="none">${esc(model.onlyComputer)}</div>` : '';
        return heading + model.blocks + first + more + only + foot;
    },

    /** "Other actions ⌄" opened or closed in place; focus on its first item (`first`) or back on the row. */
    toggleResearchMore(focus: 'first' | 'row' = 'row'): void {
        moreOpen = !moreOpen;
        const sheet = sheetResearchBody();
        const menu = sheet ?? document.getElementById('research-menu');
        const row = menu?.querySelector<HTMLElement>('#research-item-more');
        const group = menu?.querySelector<HTMLElement>('#research-menu-more');
        if (menu && row && group) {
            // In place, not redrawn: the clicked row stays in the page (an outside click otherwise) and keeps focus.
            row.setAttribute('aria-expanded', String(moreOpen));
            group.hidden = !moreOpen;
            if (this.researchMenuShown()) menu.dataset.html = this.researchMenuHtml(this.researchMenuModel(), { back: !!sheet });
        } else {
            this.refreshResearchMenu();
        }
        const to = focus === 'first' && moreOpen
            ? menuItems(menu ?? document.body).find(el => !!el.closest('#research-menu-more'))
            : menu?.querySelector<HTMLElement>('#research-item-more');
        to?.focus();
    },

    /** The More sheet's page shows the menu with "Other actions" open; it closes again with the page or the menu. */
    setResearchMoreOpen(open: boolean): void {
        moreOpen = open;
        toolsOpen = false;
    },

    /** "Research tools ›": the menu shows the tools page in place, focus on its first tool. */
    openResearchTools(): void {
        toolsOpen = true;
        // After the click is done: the clicked row leaves the page (an outside click otherwise).
        setTimeout(() => {
            this.refreshResearchMenu();
            const menu = sheetResearchBody() ?? document.getElementById('research-menu');
            (menu?.querySelector<HTMLElement>('.research-tool-item') ?? menu?.querySelector<HTMLElement>('.research-tools-back'))?.focus();
        }, 0);
    },

    /** "‹" on the tools page: back to the menu, focus on "Research tools ›". */
    closeResearchTools(): void {
        toolsOpen = false;
        setTimeout(() => {
            this.refreshResearchMenu();
            const menu = sheetResearchBody() ?? document.getElementById('research-menu');
            menu?.querySelector<HTMLElement>('#research-item-tools')?.focus();
        }, 0);
    },

    /** A research tool: its link into the research's terminal (the research asks there first). */
    researchActionTool(action: string): void {
        this.closeActionsMenu();
        const tool = RESEARCH_TOOL_ACTIONS.find(t => t.action === action);
        const url = tool ? this.activeResearchLink(tool.action as ResearchLinkAction) : null;
        if (url) this.launchResearchLink(url);
    },

    /**
     * Keys of the research menu before the shared ones: on "Other actions" Enter / Space open or close it
     * and → opens it, both with focus on its first item; ← on one of its items closes it, back on the row.
     */
    researchMenuKeydown(e: KeyboardEvent): void {
        if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
        const target = e.target instanceof HTMLElement ? e.target : null;
        if (!target) return;
        if (target.id === 'research-item-more') {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                this.toggleResearchMore(moreOpen ? 'row' : 'first');
            } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                if (moreOpen) menuItems(target.closest<HTMLElement>('.research-menu-body') ?? document.body).find(el => !!el.closest('#research-menu-more'))?.focus();
                else this.toggleResearchMore('first');
            }
            return;
        }
        if (target.id === 'research-item-tools' && e.key === 'ArrowRight') {
            e.preventDefault();
            this.openResearchTools();
            return;
        }
        if (toolsOpen && e.key === 'ArrowLeft' && target.closest('.research-tool-item, .research-tools-back')) {
            e.preventDefault();
            this.closeResearchTools();
            return;
        }
        if (e.key === 'ArrowLeft' && moreOpen && target.closest('#research-menu-more')) {
            e.preventDefault();
            this.toggleResearchMore('row');
        }
    },

    /**
     * Show or hide the Research button, paint its signal and (re)build the
     * menu — in the toolbar dropdown, or on the More sheet's page while that
     * shows (one place only: the items carry ids). Returns the button's signal.
     */
    refreshResearchMenu(): ResearchMenuSignal {
        const shown = this.researchMenuShown();
        // The "AI ancestor research" entry gives way to the Research button.
        document.body.classList.toggle('research-actions', shown);
        this.ensureResearchMenuButton(shown);
        if (!shown) return '';
        const model = this.researchMenuModel();
        const signal = this.paintResearchMenuButton(model.waiting);
        const sheet = sheetResearchBody();
        const dropdown = document.getElementById('research-menu');
        const target = sheet ?? dropdown;
        const other = sheet ? dropdown : document.getElementById('research-sheet-menu');
        if (other?.dataset.html) {
            other.innerHTML = '';
            other.dataset.html = '';
        }
        const html = this.researchMenuHtml(model, { back: !!sheet });
        // Rebuilt only when it changed: a redraw would drop keyboard focus.
        if (target && target.dataset.html !== html) {
            target.innerHTML = html;
            target.dataset.html = html;
            if (target === dropdown && this.isResearchMenuOpen()) this.positionResearchMenu();
        }
        return signal;
    },

    /** The Research button left of Actions: built while a research tree is open, gone otherwise. */
    ensureResearchMenuButton(shown: boolean): void {
        let wrap = document.getElementById('research-menu-wrap');
        if (!shown) {
            if (wrap) {
                this.closeResearchMenu();
                wrap.remove();
            }
            return;
        }
        if (wrap) return;
        const actions = document.querySelector('.toolbar .actions-menu');
        if (!actions?.parentElement) return;
        wrap = document.createElement('div');
        wrap.id = 'research-menu-wrap';
        wrap.className = 'research-menu-wrap desktop-only';
        wrap.innerHTML = '<button type="button" class="secondary research-menu-btn" id="research-menu-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="research-menu">'
            + '<span class="research-menu-live" aria-hidden="true"></span>'
            + `<span class="research-menu-label">${esc(strings.research.menuTitle)}</span>`
            + '<span class="research-menu-signal" id="research-menu-signal" aria-hidden="true" hidden></span>'
            + '<span class="research-menu-phone" aria-hidden="true" hidden></span>'
            + CHEVRON + '</button>'
            + `<div id="research-menu" class="tree-switcher-dropdown research-menu-dropdown research-menu-body" role="menu" aria-label="${esc(strings.research.menuTitle)}"></div>`;
        actions.parentElement.insertBefore(wrap, actions);
        const btn = wrap.querySelector<HTMLButtonElement>('#research-menu-btn')!;
        const menu = wrap.querySelector<HTMLElement>('#research-menu')!;
        btn.addEventListener('click', () => this.toggleResearchMenu());
        // Enter / Space / ↓ open it with focus on the first item (↑: the last).
        btn.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            e.preventDefault();
            if (!this.isResearchMenuOpen()) this.openResearchMenu();
            this.focusResearchMenuItem(e.key === 'ArrowUp' ? 'last' : 'first');
        });
        // (Space would click again on its release.)
        btn.addEventListener('keyup', (e) => { if (e.key === ' ') e.preventDefault(); });
        // An item done closes the menu (its own action may have opened a dialog already).
        menu.addEventListener('click', (e) => {
            const item = (e.target as Element | null)?.closest('[role="menuitem"]');
            if (!item || item.matches('.research-item-more, #research-item-tools, .research-tools-back, [data-action="cancelLoad"], [data-action="conflicts"], [aria-disabled="true"]')) return;
            if (this.isResearchMenuOpen()) this.closeResearchMenu();
        });
        menu.addEventListener('keydown', (e) => this.researchMenuKeydown(e));
        // Tab out of it: the menu closes, focus goes on in the toolbar.
        wrap.addEventListener('focusout', (e) => {
            const next = e.relatedTarget as Node | null;
            if (!next || wrap!.contains(next)) return;
            if (this.isResearchMenuOpen()) this.closeResearchMenu();
        });
    },

    /**
     * The button's name and signal: a count, else one dot (attention — only a state that asks for
     * action: the state block's, a phone connection that fails — before changes not sent); a green
     * dot while following live. A newer research that does not stand in the way is said on
     * "Other actions" only (menu 1020 D7).
     */
    paintResearchMenuButton(waiting: number): ResearchMenuSignal {
        const r = strings.research;
        const unsent = this.researchSyncUnsentNow();
        const attention = this.researchSyncAttention() || this.phoneSummaryNow()?.state === 'error';
        const signal: ResearchMenuSignal = waiting > 0 ? 'count' : attention ? 'attention' : unsent.dot ? 'unsent' : '';
        const btn = document.getElementById('research-menu-btn');
        if (!btn) return signal;
        const sig = document.getElementById('research-menu-signal');
        if (sig) {
            sig.hidden = signal === '';
            sig.dataset.signal = signal;
            sig.textContent = signal === 'count' ? String(waiting) : '';
        }
        const label = btn.querySelector('.research-menu-label');
        if (label) label.textContent = r.menuTitle;
        btn.classList.toggle('is-live', DataManager.isLiveFollowing());
        // A document being read: the green dot, only when nothing else is signalled.
        const reading = !!this.readRunningNow();
        btn.classList.toggle('is-reading', reading && signal === '' && !DataManager.isLiveFollowing());
        // The phone connection on: a small dot in the corner, said in the name (beside any count).
        // (Not on a device of the home network: the dot belongs to the computer whose connection is on, spec 094 §8.)
        const phoneOn = !researchDevice() && this.phoneSummaryNow()?.state === 'on';
        const phoneDot = btn.querySelector<HTMLElement>('.research-menu-phone');
        if (phoneDot) phoneDot.hidden = !phoneOn;
        const base = waiting > 0 ? r.menuButtonAriaWaiting(waiting) : unsent.label ? r.menuButtonAriaUnsent : r.menuTitle;
        const name = reading ? `${base}, ${strings.read.stripRunning}` : base;
        const btnOn = phoneOn ? this.phoneT().btnOn : '';
        btn.setAttribute('aria-label', phoneOn ? `${name}, ${btnOn}` : name);
        if (phoneOn) btn.title = `${r.menuTitle} · ${btnOn}`;
        else btn.removeAttribute('title');
        return signal;
    },

    isResearchMenuOpen(): boolean {
        return !!document.getElementById('research-menu')?.classList.contains('active');
    },

    toggleResearchMenu(): void {
        if (this.isResearchMenuOpen()) this.closeResearchMenu();
        else this.openResearchMenu();
    },

    /**
     * Open the research menu under its button. Where the button has no room
     * (≤ 1024 px), the More sheet opens on its research page instead.
     * `opener`: where focus goes back on Escape (the toolbar pill).
     */
    openResearchMenu(opts: { opener?: HTMLElement | null; focus?: 'first' | 'last' } = {}): void {
        if (!this.researchMenuShown()) return;
        // The gateway of the devices: "on · N connected" counts the devices connected now (a quiet look, at most every 15 s).
        void this.phonePeekDevices();
        const btn = document.getElementById('research-menu-btn');
        const menu = document.getElementById('research-menu');
        if (!btn || !menu || btn.getClientRects().length === 0) {
            this.showMoreMenuSheet({ research: true });
            return;
        }
        this.closeAllMenusExcept('research');
        this.hideWhatsNewCard();
        menuOpener = opts.opener ?? null;
        moreOpen = false;
        toolsOpen = false;
        menu.classList.add('active');
        btn.setAttribute('aria-expanded', 'true');
        btn.classList.add('is-open');
        this.refreshResearchMenu();
        this.positionResearchMenu();
        // The state shown should be now's, not the last background ask's.
        this.refreshResearchStateSoon();
        if (opts.focus) this.focusResearchMenuItem(opts.focus);
    },

    /** Close the research menu (and the More sheet on its research page); `restoreFocus`: back to what opened it. */
    closeResearchMenu(restoreFocus = false): void {
        const menu = document.getElementById('research-menu');
        const btn = document.getElementById('research-menu-btn');
        const wasOpen = !!menu?.classList.contains('active');
        if (wasOpen) {
            // The last write said there was seen: the next opening says the tree is in sync.
            this.researchNoteMenuWrittenSeen(menu);
            moreOpen = false;
            toolsOpen = false;
            menu!.classList.remove('active');
            btn?.setAttribute('aria-expanded', 'false');
            btn?.classList.remove('is-open');
        }
        // An action on the More sheet's research page closes the sheet too.
        if (sheetResearchBody()) this.hideBottomSheet();
        const opener = menuOpener;
        menuOpener = null;
        if (restoreFocus && wasOpen) {
            const to = opener?.isConnected && opener.getClientRects().length > 0 ? opener : btn;
            to?.focus();
        }
    },

    /**
     * A research menu that showed the last write ("Written to the research", or "Written N, not written M") is closing: the write was
     * seen, the next opening says the tree is in sync. The toolbar dropdown, or (`null`) the More sheet's
     * research page on a narrow window — the sheet closed, or its page left.
     */
    researchNoteMenuWrittenSeen(menu: HTMLElement | null = sheetResearchBody()): void {
        const ctx = this.researchSyncLink();
        // "Written 16, not written 2" shows the same write (1031).
        if (ctx && menu?.querySelector('#research-sync-block[data-state="written"], #research-sync-block[data-state="notWritten"]')) this.researchNoteWrittenSeen(ctx.treeId);
    },

    /** Focus the first item (the state block's button, else the first row; not the page's "‹") or the last one. */
    focusResearchMenuItem(which: 'first' | 'last'): void {
        const menu = sheetResearchBody() ?? document.getElementById('research-menu');
        if (!menu) return;
        const items = menuItems(menu);
        const body = items.filter(el => !el.closest('.research-menu-heading'));
        const to = which === 'first' ? body[0] ?? items[0] : items[items.length - 1];
        to?.focus();
    },

    /** Under its button, right edges level; moved into the window when it would leave it; scrolls when too tall. */
    positionResearchMenu(): void {
        const menu = document.getElementById('research-menu');
        if (!menu?.classList.contains('active')) return;
        menu.style.right = '0px';
        menu.style.maxHeight = '';
        const viewportW = document.documentElement.clientWidth || window.innerWidth;
        const top = menu.getBoundingClientRect().top;
        menu.style.maxHeight = `${Math.max(160, window.innerHeight - top - 8)}px`;
        const rect = menu.getBoundingClientRect();
        if (rect.left < 8) menu.style.right = `${rect.left - 8}px`;
        else if (rect.right > viewportW - 8) menu.style.right = `${rect.right - (viewportW - 8)}px`;
    },

    /** The More sheet's research group, or null (not a research tree on a computer). */
    researchSheetGroup(): ResearchSheetGroup | null {
        if (!this.researchMenuShown()) return null;
        const model = this.researchMenuModel();
        // "Open research", "Read a document" and the rest: on the second level, "All research actions ›".
        // A device of the home network (spec 094 §4, 4.1): the overview, what waits (always, its count when any),
        // the materials and "Add materials…", in this order.
        const device = researchDevice();
        const frequent = device
            ? ['research-item-overview', 'research-item-waiting', 'research-item-materials', 'research-item-batch']
            : ['research-item-overview', 'research-item-waiting', 'research-item-chat', 'research-item-images', 'research-item-materials'];
        const ui = this as unknown as Record<string, (...args: string[]) => void>;
        const items = [...model.first, ...model.more];
        if (device && !items.some(i => i.id === 'research-item-waiting')) {
            items.push({ id: 'research-item-waiting', label: strings.research.waiting, method: 'researchActionWaiting' });
        }
        const order = (i: SubmenuItem): number => device ? frequent.indexOf(i.id) : 0;
        const away = device && deviceDownNow() !== null;
        const rows: ResearchSheetRow[] = items.filter(i => frequent.includes(i.id) && (!i.disabled || away)).sort((a, b) => order(a) - order(b)).map(i => ({
            label: i.label, count: i.count, ai: i.ai, ext: i.ext, ariaLabel: itemAria(i), value: i.val, id: `sheet-${i.id}`,
            ...(away && i.id !== 'research-item-batch' ? { disabled: true } : {}),
            ...(SHOWCASE_MENU_OFF.has(i.id) && showcaseOff(MENU_ITEM_ACTIONS[i.id] as ResearchShowcaseAction)
                ? { showcase: showcaseActionMark(MENU_ITEM_ACTIONS[i.id] as ResearchShowcaseAction) } : {}),
            run: () => ui[i.method](...(i.args ?? [])),
        }));
        // A batch going on (its sheet closed): its row first, back to its list.
        const sending = this.batchSheetRow();
        if (sending) rows.unshift({ ...sending, ariaLabel: `${sending.label} · ${sending.value}`, id: 'sheet-batch-sending' });
        if (away) return { rows, state: { tone: 'warn', title: this.deviceDownStateLine() } };
        const block = this.researchSyncBlockData();
        const first = block?.actions[0];
        return {
            rows,
            state: block && first ? { tone: block.tone, title: block.title,
                action: { label: first.label, asLink: !!first.asLink, ...researchMarkFlags(this.researchSyncActionMark(first.action)),
                    run: () => this.researchSyncAction(first.action),
                    // A send in the showcase: greyed with its own mark (as in the menu's state block).
                    ...(isBlockSendAction(first.action) && showcaseOff('send') ? { showcase: this.researchSyncActionMark(first.action) } : {}) } } : undefined,
        };
    },

    // ==================== "EXPORT ALL" REMINDER (Actions, More) ====================

    /** The last export of all trees for the reminder (null: never), or undefined when it is not shown now. */
    exportReminderLast(): string | null | undefined {
        // A device of the home network backs nothing up: the research's computer keeps the tree (spec 094 §3).
        if (!this.researchSyncLink() || DataManager.isReadOnly() || inDeviceMode()) return undefined;
        return exportReminderDue() || reminderThisOpening ? lastExportAll() : undefined;
    },

    /** Its quiet line: when all trees were last exported, or that they never were. */
    exportReminderText(last: string | null): string {
        return last ? strings.snapshots.exportLast(exportDate(last)) : strings.snapshots.exportNever;
    },

    /** A menu opened with the reminder in it: shown for today (once per opening). */
    exportReminderOpened(): void {
        if (reminderThisOpening) return;
        reminderThisOpening = true;
        noteExportReminderShown();
    },

    exportReminderClosed(): void {
        reminderThisOpening = false;
    },

    /** Actions → under Export…: the reminder line with its "Export all" link. Returns whether it shows. */
    renderActionsExportReminder(): boolean {
        const el = document.getElementById('actions-export-reminder');
        if (!el) return false;
        const last = this.exportReminderLast();
        el.hidden = last === undefined;
        if (last === undefined) {
            el.replaceChildren();
            el.dataset.html = '';
            return false;
        }
        const html = `<span class="export-reminder-text">${esc(this.exportReminderText(last))}</span>`
            + `<button type="button" class="link-button export-reminder-link" id="actions-export-all" role="menuitem" onclick="${call('researchActionExportAll')}">${esc(strings.snapshots.exportAll)}</button>`;
        if (el.dataset.html !== html) {
            el.innerHTML = html;
            el.dataset.html = html;
        }
        return true;
    },

    /** "Export all" (the reminder): it rests three weeks, the Export all dialog opens. */
    researchActionExportAll(): void {
        noteExportReminderShown(true);
        this.closeActionsMenu();
        this.hideBottomSheet();
        this.showExportAllDialog();
    },

    researchActionLoadVersion(): void {
        const el = activatedElement();
        this.closeActionsMenu();
        const researchId = this.activeResearchId();
        if (researchId && this.researchSyncCapable(researchId)) {
            void this.researchLoadNewer({}, el);
            return;
        }
        const url = this.activeResearchLink('app');
        if (url) this.launchResearchLink(url, 'version');
    },

    researchActionWaiting(): void {
        this.closeActionsMenu();
        this.showResearchWaiting();
    },

    /** "Follow live": through the research's bridge here when known, else its link (one way for every place). */
    researchActionLive(): void {
        this.closeActionsMenu();
        // The menu closed: a progress toast carries the state while following starts (§2.1).
        void this.startFollowLive('menu');
    },

    /** "Stop following": the tree is the user's again. */
    researchActionStop(): void {
        this.closeActionsMenu();
        this.stopLiveFollow();
    },

    /** "Archives…" of a device: their window; focus comes back to the Research button. */
    researchActionArchives(): void {
        this.closeActionsMenu();
        const rid = this.activeResearchId();
        if (rid && researchDeviceAllows('archives-read')) this.showResearchArchives(rid, '#research-menu-btn');
    },

    researchActionOverview(): void {
        this.closeActionsMenu();
        this.openResearchOverview();
    },

    /** "Linked in the view only (n)": the list; focus comes back to the Research button. */
    researchActionViewLinks(): void {
        this.closeActionsMenu();
        this.openViewLinksPanel(document.getElementById('research-menu-btn'));
    },

    /** "Send changes": straight to a running research that tells what it has, else the way there. */
    researchActionSend(): void {
        this.treeActionSendToResearch();
    },

    researchActionOpen(): void {
        this.closeActionsMenu();
        const url = this.activeResearchLink('open');
        if (url) this.launchResearchLink(url);
    },

    researchActionUndoSend(): void {
        this.closeActionsMenu();
        const intake = this.researchWaiting()?.lastIntake;
        const url = intake ? this.activeResearchLink('sync-undo', { intake: intake.id }) : null;
        if (url) this.launchResearchLink(url);
    },

    researchActionUpdate(): void {
        this.closeActionsMenu();
        const url = this.activeResearchLink('update');
        if (url) this.launchResearchLink(url);
    },

    researchActionSetup(): void {
        this.closeActionsMenu();
        const url = this.activeResearchLink('setup');
        if (url) this.launchResearchLink(url);
    },

    researchActionChat(): void {
        this.closeActionsMenu();
        const url = this.activeResearchLink('chat');
        if (url) this.launchResearchLink(url, 'agent');
    },

    researchActionWhatIs(): void {
        this.closeActionsMenu();
        this.showResearchInfoDialog();
    },

    // ==================== PERSON MENU: IN THE RESEARCH ====================

    /** The research's id of a person in the active research tree, when its actions can be offered (a paired device too: each by what its gateway takes). */
    personResearchRef(personId: PersonId): string | null {
        if (!(researchHere() || researchDeviceState()) || this.activeResearchId() === null) return null;
        return researchPersonRef(DataManager.getPerson(personId)?.refn);
    },

    /**
     * The person's research id for a conflict's way into the research: as personResearchRef, and in the
     * showcase too, where that way is drawn greyed and only says why (spec 143 K4.1).
     */
    personConflictRef(personId: PersonId): string | null {
        if (inShowcase()) return this.activeResearchId() === null ? null : researchPersonRef(DataManager.getPerson(personId)?.refn);
        return this.personResearchRef(personId);
    },

    /**
     * The research's actions for the person menu's "Research ›" (after "What
     * the research knows"): a person of a research tree, on a computer with
     * the links announced or on a paired device with those its gateway takes. Nothing here changes the app, so it is offered on
     * locked people and read-only trees too.
     */
    personResearchActions(personId: PersonId): PersonMenuAction[] {
        // The showcase (spec 143 K4.1): "Send to research" and "Ask the agent" in sight greyed with their marks.
        if (inShowcase()) return showcasePersonResearchActions();
        // An archive has no agent: only "What the research knows" stays.
        if (!this.personResearchRef(personId) || this.activeResearchNoAgent()) return [];
        const r = strings.research;
        const items: PersonMenuAction[] = [];
        if (this.researchLinkHere('review')) {
            // Opens "Review again" here first (an app dialog: no mark); its button then opens the research and carries the mark.
            items.push({ action: 'research-review', label: r.reviewAction });
        }
        // An item that opens the research: its group's mark (RESEARCH_LINK_MARKS) and the words of it.
        const marked = (label: string, mark: ResearchActionMark, note?: string): Pick<PersonMenuAction, 'external' | 'badge' | 'ariaLabel'> => ({
            external: mark !== 'none',
            badge: mark === 'agent' ? 'ai' : undefined,
            ariaLabel: [label, note, mark === 'agent' ? r.aiBadge : '', mark !== 'none' ? r.opensInResearchSr : ''].filter(Boolean).join(', '),
        });
        // A research that manages its directions through the bridge: the app's form, no mark (spec 038 §2.9).
        const managed = this.managesDirections();
        // On a device a new direction is the gateway's own right; the bridge's form goes before the terminal's link.
        const form = managed && researchDeviceAllows('direction-new');
        const has = (action: string): boolean => managed && !!this.personDirection(personId, action);
        if (form || has('research-ancestors') || has('research-descendants')) {
            if (form || has('research-ancestors')) items.push({ action: 'research-ancestors', label: r.findAncestors });
            if (form || has('research-descendants')) items.push({ action: 'research-descendants', label: r.findDescendants });
        } else if (this.researchLinkHere('research')) {
            // A new direction: the research's terminal asks and writes its tasks; nothing is paid on the click.
            items.push({ action: 'research-ancestors', label: r.findAncestors, ...marked(r.findAncestors, researchLinkMark('research')) });
            items.push({ action: 'research-descendants', label: r.findDescendants, ...marked(r.findDescendants, researchLinkMark('research')) });
        }
        // A direction the person already has: say so instead of starting another.
        for (let i = 0; i < items.length; i++) {
            const d = this.personDirection(personId, items[i].action);
            if (!d) continue;
            if (d.state === 'active') {
                items[i] = { ...items[i], external: false, badge: undefined, state: r.dirRunning, ariaLabel: `${items[i].label}, ${r.dirRunning}` };
            } else if (managed) {
                // Restarting it through the bridge: no mark.
                const note = r.dirResumeNote(d.state === 'paused' ? r.dirStatePaused : r.dirStateDone);
                items[i] = { ...items[i], note, ariaLabel: `${items[i].label}, ${note}` };
            } else if (this.researchLinkHere('direction')) {
                // Restarting it: the research's terminal asks (its tasks wait for the next session).
                const note = r.dirResumeNote(d.state === 'paused' ? r.dirStatePaused : r.dirStateDone);
                items[i] = { ...items[i], note, ...marked(items[i].label, researchLinkMark('direction', {}), note) };
            }
        }
        if (this.researchLinkHere('chat')) {
            items.push({ action: 'research-ask', label: r.askAgent, ...marked(r.askAgent, researchLinkMark('chat')) });
        }
        return items;
    },

    runPersonResearchAction(personId: PersonId, action: string): void {
        const person = this.personResearchRef(personId);
        if (!person) return;
        const direction = this.personDirection(personId, action);
        if (direction?.state === 'active') {
            this.openResearchDirection(direction.id);
            return;
        }
        const managed = this.managesDirections();
        if (direction && managed) {
            void this.changeDirectionState(direction, 'resume');
            return;
        }
        if (direction && !managed && this.researchLinkHere('direction')) {
            this.runDirection(direction.id, 'resume');
            return;
        }
        if (action === 'research-review') {
            this.showResearchReviewDialog(personId);
        } else if (managed && researchDeviceAllows('direction-new') && (action === 'research-ancestors' || action === 'research-descendants')) {
            this.openDirectionForm({ mode: 'new', person, kind: action === 'research-ancestors' ? 'ancestors' : 'descendants' });
        } else if (action === 'research-ancestors' || action === 'research-descendants') {
            const direction = action === 'research-ancestors' ? 'ancestors' : 'descendants';
            const url = this.activeResearchLink('research', { person, direction });
            if (url) this.launchResearchLink(url);
        } else if (action === 'research-ask') {
            const url = this.activeResearchLink('chat', { person });
            if (url) this.launchResearchLink(url, 'agent');
        }
    },

    // ==================== "REVIEW AGAIN" ====================

    showResearchReviewDialog(personId: PersonId): void {
        document.getElementById(REVIEW_ID)?.remove();
        if (!this.personResearchRef(personId)) return;
        const r = strings.research;
        const current = rememberedScope();
        const scopes: Array<{ value: ResearchReviewScope; label: string; hint?: string }> = [
            { value: 'person', label: r.scopePerson },
            { value: 'family', label: r.scopeFamily, hint: r.scopeFamilyHint },
            { value: 'line', label: r.scopeLine, hint: r.scopeLineHint },
        ];
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = REVIEW_ID;
        overlay.innerHTML = `
            <div class="modal modal--sm research-review-modal" role="dialog" data-dialog-kind="choice" aria-modal="true" aria-labelledby="research-review-title">
                <div class="modal-header">
                    <div class="audit-log-heading">
                        <h2 id="research-review-title">${esc(r.reviewTitle)}</h2>
                        <div class="audit-log-subtitle">${esc(personSubtitle(personId))}</div>
                    </div>
                    <button type="button" class="close-btn" id="research-review-close-x" aria-label="${esc(strings.buttons.close)}">&times;</button>
                </div>
                <p class="research-review-intro">${esc(r.reviewIntro)}</p>
                <div class="research-review-scopes" role="radiogroup" aria-labelledby="research-review-title">
                    ${scopes.map(sc => `
                        <label class="research-review-scope sel-opt" data-sel-form="tile">
                            <input type="radio" name="research-review-scope" value="${sc.value}"${sc.value === current ? ' checked' : ''}>
                            <span class="research-review-scope-text">
                                <span class="research-review-scope-label">${esc(sc.label)}</span>
                                ${sc.hint ? `<span class="research-review-scope-hint">${esc(sc.hint)}</span>` : ''}
                            </span>
                        </label>`).join('')}
                </div>
                <p class="research-review-where">${esc(inDeviceMode() ? strings.deviceAgent.whereTerminal(deviceComputerName()) : r.reviewWhere)}</p>
                ${mayBeLiving(personId) ? `<p class="research-review-living">${esc(r.maybeLiving)}</p>` : ''}
                <div class="buttons">
                    <button type="button" class="secondary" id="research-review-cancel" data-dismiss>${esc(strings.buttons.cancel)}</button>
                    <button type="button" class="primary" id="research-review-submit">${researchActionLabel(r.reviewSubmit, researchLinkMark('review'))}</button>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        this.clearDialogStack();
        this.pushDialog(REVIEW_ID);
        const close = (): void => this.closeResearchReviewDialog();
        overlay.onclick = (e) => { if (e.target === overlay) close(); };
        (overlay.querySelector('#research-review-close-x') as HTMLButtonElement).onclick = close;
        (overlay.querySelector('#research-review-cancel') as HTMLButtonElement).onclick = close;
        (overlay.querySelector('#research-review-submit') as HTMLButtonElement).onclick = () => {
            const checked = overlay.querySelector<HTMLInputElement>('input[name="research-review-scope"]:checked');
            const scope = SCOPES.includes(checked?.value as ResearchReviewScope) ? checked!.value as ResearchReviewScope : 'person';
            rememberScope(scope);
            const person = this.personResearchRef(personId);
            const url = person ? this.activeResearchLink('review', { person, scope }) : null;
            close();
            if (url) this.launchResearchLink(url);
        };
        // Focus after the skeleton has wrapped the body (moving a node drops focus).
        normalizeModal(overlay.querySelector('.modal') as HTMLElement);
        overlay.querySelector<HTMLInputElement>('input[name="research-review-scope"]:checked')?.focus();
    },

    closeResearchReviewDialog(): void {
        document.getElementById(REVIEW_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== REVIEW_ID);
    },

    // ==================== F1: APPROVE A DRAFT STORY ====================

    /** "Approve in the research" for a person's draft story, or null (not a draft, not offered). */
    storyApproveUrl(personId: PersonId): string | null {
        if (DataManager.getPerson(personId)?.story?.status !== 'draft') return null;
        const person = this.personResearchRef(personId);
        return person ? this.activeResearchLink('story', { person }) : null;
    },

    /**
     * "Approve in the research" for a couple's draft story (Partnership.story),
     * or null. The research finds the family by both partners (spec 027 §5.3).
     */
    coupleStoryApproveUrl(partnershipId: PartnershipId): string | null {
        const u = DataManager.getPartnership(partnershipId);
        if (u?.story?.status !== 'draft') return null;
        const person = this.personResearchRef(u.person1Id);
        const partner = this.personResearchRef(u.person2Id);
        return person && partner ? this.activeResearchLink('story', { person, partner }) : null;
    },

    /**
     * A person's approved story has a new version waiting: "take the new one"
     * (final) or "keep the original" (keep) in the research, or null.
     */
    storyDraftUrl(personId: PersonId, how: ResearchStoryDo): string | null {
        if (!DataManager.getPerson(personId)?.story?.draft) return null;
        const person = this.personResearchRef(personId);
        return person ? this.activeResearchLink('story', { person, storyDo: how }) : null;
    },

    /** The same for a couple's story: the research finds the family by both partners. */
    coupleStoryDraftUrl(partnershipId: PartnershipId, how: ResearchStoryDo): string | null {
        const u = DataManager.getPartnership(partnershipId);
        if (!u?.story?.draft) return null;
        const person = this.personResearchRef(u.person1Id);
        const partner = this.personResearchRef(u.person2Id);
        return person && partner ? this.activeResearchLink('story', { person, partner, storyDo: how }) : null;
    },

    /**
     * A story to approve in this page (a paired device whose gateway takes it, spec 157 K3.2), or null: the person, the
     * couple by both partners, the house. No terminal and no mark: `openDeviceStory` asks with the whole text.
     */
    deviceStoryOf(target: { personId: PersonId } | { partnershipId: PartnershipId } | { house: string }): DeviceStoryRef | null {
        if (!this.deviceStoryOn() || this.activeResearchNoAgent()) return null;
        if ('house' in target) return /^A\d+$/.test(target.house) ? { id: target.house } : null;
        if ('personId' in target) {
            const id = this.personResearchRef(target.personId);
            return id ? { id } : null;
        }
        const u = DataManager.getPartnership(target.partnershipId);
        const id = u ? this.personResearchRef(u.person1Id) : null;
        const partner = u ? this.personResearchRef(u.person2Id) : null;
        return id && partner ? { id, partner } : null;
    },

    /** The story of an item of "Awaiting action" the tree does not show: asked with its text whole, a new version with both choices. */
    openDeviceStoryWaiting(w: LiveWaiting): void {
        const id = w.house ?? w.person;
        if (id) void this.openDeviceStory({ id, ...(!w.house && w.partner ? { partner: w.partner } : {}) }, 'final', { both: true });
    },

    // ==================== PERSON SOURCES: FIND A SOURCE ====================

    /** "Find a source in the research" for a person without sources (null: not offered). */
    personFindSourceUrl(personId: PersonId): string | null {
        if (this.activeResearchNoAgent()) return null;
        const person = this.personResearchRef(personId);
        return person ? this.activeResearchLink('review', { person, scope: 'person' }) : null;
    },
});
