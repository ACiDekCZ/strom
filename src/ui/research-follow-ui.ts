/**
 * Switching trees follows the research live where an agent works (spec 011,
 * U4b). Before the switch the open tree's changes go (if they go by
 * themselves) and are saved; following of the tree left ends quietly. After
 * it the tree opened is followed at once when its bridge answers and someone
 * works there — nothing asked, and when it cannot be followed the tree stays
 * as it is, editable, its research panel saying how things are. A bridge that
 * answers with nobody at work is never followed by itself: the panel offers
 * "Follow live" (and says so when an agent begins later), the tree is never
 * locked under an edit.
 *
 * The target's state comes from what its bridge said last (its own poll or
 * the other trees' round, research-others-ui.ts); asked once more only when
 * that is older than FOLLOW_FRESH_MS. No timer of its own.
 */

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import type { TreeId } from '../types.js';
import { storedResearchBridge } from '../research-device.js';
import { parseLiveBridge } from '../research-link.js';
import { answerFresh, followOnOpen } from '../research-follow.js';
import { liveSession } from './research-ui.js';
import type { SendBeforeLeave } from './research-sync-ui.js';
import { uiModule } from './module.js';
import { DeepLink, deepLinkTreeMatches, findDeepLinkPerson } from '../deep-link.js';
import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import { strings } from '../strings.js';

/** The switch waits at most this long for the open tree's changes to go (they stay in the tree either way). */
export const SEND_BEFORE_SWITCH_MS = 15_000;
/** Opening a tree asks its bridge (when what it said is not recent) this long, as the research's own quick ask. */
const ASK_MS = 1500;
/** The opened tree's own changes may go first: following waits that long for them. */
const SEND_BEFORE_FOLLOW_MS = 10_000;

/** What the page showed when the switch began: what was followed, what was open, whether a research panel was in sight. */
export interface FollowSwitchFrom {
    followed: TreeId | null;
    open: TreeId | null;
    panelShown: boolean;
}

/** The page before a switch and how waiting for the open tree's changes ended ('timeout', 'cancelled': no switch). */
export interface BeforeSwitch extends FollowSwitchFrom {
    sent: SendBeforeLeave;
}

export const researchFollowMethods = uiModule({
    /**
     * Before the open tree is left for `target` (null: a tree made now, e.g.
     * the sample tree): what the page shows now, and the tree's changes sent
     * (when they go by themselves) — the switch waits, at most 15 s
     * (`onWait`: it really waits; `signal`: stop waiting, the send goes on).
     */
    async researchFollowBeforeSwitch(target: TreeId | null, opts: { signal?: AbortSignal; onWait?: () => void } = {}): Promise<BeforeSwitch> {
        const s = liveSession();
        const open = DataManager.getCurrentTreeId();
        const panel = document.getElementById('live-panel');
        const from: BeforeSwitch = {
            followed: s && !s.ended ? s.treeId : null,
            open,
            panelShown: (!!panel && !panel.hidden) || this.isResearchOverviewOpen(),
            sent: 'none',
        };
        if (open && open !== target && !DataManager.isViewMode()) from.sent = await this.researchSendOpenTreeNow(SEND_BEFORE_SWITCH_MS, opts);
        return from;
    },

    /** The tree left was followed: that ends quietly (no toast), the tree is editable again. One following at a time. */
    researchFollowLeft(left: TreeId | null): void {
        const s = liveSession();
        if (!s || s.ended || !left || s.treeId !== left || DataManager.getCurrentTreeId() === left) return;
        this.endLiveFollow(s, 'stopped');
    },

    /**
     * The switch to `treeId` is done: follow its research when an agent works
     * there, else (a research panel was in sight) show its research panel.
     */
    async researchFollowAfterSwitch(treeId: TreeId, from: FollowSwitchFrom): Promise<void> {
        const meta = TreeManager.getTreeMetadata(treeId);
        const link = meta?.research;
        if (!meta || !link || link.copy || DataManager.isViewMode() || !this.otherResearchEnabled()) return;
        const s = liveSession();
        if (s && !s.ended && s.treeId === treeId) return;
        if (this.researchModeOf(link.id, link) === 'archive') return;
        const base = storedResearchBridge(link.id)?.base;
        if (!base || !parseLiveBridge(base)) return;
        let fresh = answerFresh(this.researchAnswerOf(link.id), Date.now());
        if (!fresh) {
            await this.askResearchBridge(link.id, ASK_MS);
            fresh = answerFresh(this.researchAnswerOf(link.id), Date.now());
        }
        if (DataManager.getCurrentTreeId() !== treeId) return;
        this.refreshResearchMarks();
        const what = followOnOpen(this.researchTreeStateOf(meta), fresh);
        if (what === 'idle') this.researchNoteIdle(link.id);
        if (what !== 'follow') {
            if (from.panelShown && !(liveSession() && !liveSession()!.ended)) this.openResearchIdlePanel(link.id);
            return;
        }
        // Its own changes the research lacks go first (they would keep it from loading the research's version).
        await this.researchSendOpenTreeNow(SEND_BEFORE_FOLLOW_MS);
        if (DataManager.getCurrentTreeId() !== treeId) return;
        await this.startLiveFollow(base, {
            follow: true,
            auto: { researchId: link.id, treeId },
            from: { followed: from.followed, open: from.open },
        });
    },

    /**
     * A link into the app from outside checked against the tree on screen now
     * (deepLinkTreeMatches with the address's `tree` / `research`): at the
     * start, or once a research's tree the same address brought in is open.
     */
    async openDeepLinkFor(link: DeepLink, params: URLSearchParams): Promise<void> {
        const currentId = DataManager.getCurrentTreeId();
        const current = currentId ? TreeManager.getTreeMetadata(currentId) : null;
        const matches = deepLinkTreeMatches(
            params,
            current ? { id: current.id, researchId: current.research?.id ?? null } : null,
            TreeManager.getTreeFromUrl(params),
        );
        await this.openDeepLink(link, matches);
    },

    /**
     * A link into the app from outside (?person= / ?show=waiting, spec 019
     * U4), after the first render. `treeMatches`: the tree on screen is the
     * one the address names (deepLinkTreeMatches). Whatever does not fit —
     * another tree, an unknown person, a tree without a research — leaves the
     * tree as it opened with a short notice; nothing else happens.
     */
    async openDeepLink(link: DeepLink, treeMatches: boolean): Promise<void> {
        const notice = (text: string): void => { this.showToast(text, 5000, { notice: true, closable: true, kind: 'deep-link' }); };
        if (!treeMatches) {
            notice(strings.deepLink.treeNotFound);
            return;
        }
        if (link.kind === 'person') {
            const id = findDeepLinkPerson(DataManager.getData().persons, link.ref);
            if (!id) {
                notice(strings.deepLink.personNotFound);
                return;
            }
            await TreeRenderer.setFocus(id);
            ZoomPan.centerOnPerson(id);
            ZoomPan.highlightPerson(id);
            this.showPersonPage(id);
            return;
        }
        const treeId = DataManager.getCurrentTreeId();
        const researchId = this.activeResearchId();
        if (!treeId || !researchId) {
            notice(strings.deepLink.noResearch);
            return;
        }
        // An agent at work: followed as opening the tree by a switch would (else the tree stays editable).
        const s = liveSession();
        if (!(s && !s.ended && s.treeId === treeId)) {
            await this.researchFollowAfterSwitch(treeId as TreeId, { followed: null, open: null, panelShown: false });
        }
        if (DataManager.getCurrentTreeId() !== treeId) return;
        // One task (`&task=T…`): its item with its detail open, where the overview draws the research (else the panel
        // lit at it); one that waits no more is said, and the section opens as without it.
        if (link.task && this.openDeepLinkTask(link.task, researchId, notice)) return;
        if (this.isFollowingActiveResearch() && this.canExpandLivePanel()) {
            this.unfoldOverviewSection('waiting');
            this.openResearchOverview();
            document.querySelector('#research-overview .live-panel-heading-waiting')?.scrollIntoView({ block: 'start' });
            return;
        }
        this.showResearchWaiting();
    },

    /**
     * A link's task of Awaiting action (`?show=waiting&task=T…`): true when it was shown (the overview at its item,
     * its detail open; the small panel lit at it where the overview cannot draw the research). False: it waits no
     * more (`notice` says so) or is not known here; the caller shows the section.
     */
    openDeepLinkTask(task: string, researchId: string, notice: (text: string) => void): boolean {
        const reach = this.waitingItemReach(task);
        if (reach === 'answered') {
            notice(strings.deepLink.taskNotWaiting(task));
            return false;
        }
        if (reach !== 'ok') return false;
        const s = liveSession();
        const followed = !!s && !s.ended && s.treeId === DataManager.getCurrentTreeId();
        const item = (followed ? s!.waiting : this.researchStatusOf(researchId)?.waiting ?? []).find(w => w.id === task);
        if (!item) return false;
        if ((followed || this.overviewDrawsResearch()) && !DataManager.isBrowse()) this.showOverviewWaitingItem(task);
        else this.showPersonWaiting([item]);
        return true;
    },
});
