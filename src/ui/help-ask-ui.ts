/**
 * "Ask the agent about Strom" (spec 099): in the help ("How Strom works") and
 * at the research's messages about changes not taken, a link opens the
 * research's terminal where the person's own agent answers questions about
 * Strom (strom-research://ask). The agent only advises; no answer comes back.
 * What is shown as passed on is word for word what the link carries: the
 * app's version, a message's code, the search as the question.
 */

import { strings } from '../strings.js';
import { APP_VERSION, versionOlder } from '../version.js';
import { DataManager } from '../data.js';
import { announcedResearchLinks, researchLinksEnabled } from '../research-device.js';
import { RESEARCH_ASK_SINCE, askErrorCode, inShowcase, researchDeviceState, type ResearchAskFrom } from '../research-link.js';
import { researchHere } from './research-ui.js';
import { lastBridgeStatus } from './research-sync-ui.js';
import { uiModule } from './module.js';

/**
 * What the action is here: `link` (A) the link; `command` (B) the research answers but its links are switched off or
 * not offered: the command in the terminal; `older` (C) the research is older than 1.40; null (D–G) nothing at all.
 */
export type HelpAskState = 'link' | 'command' | 'older' | null;

/** "Passed on: …" for a message of the research, exactly as the link carries it. */
export function askErrorPassed(code: string | null | undefined): string {
    const h = strings.helpAsk;
    const c = askErrorCode(code);
    return c ? h.passCode(APP_VERSION, c) : h.passApp(APP_VERSION);
}

/**
 * The code a list of what was not written asks about: the one all its rows have, when a link may carry it; rows of
 * several codes, one without a code or some not even named (`unexplained`): none.
 */
export function commonAskCode(items: readonly { code?: string }[], unexplained = 0): string | null {
    const code = askErrorCode(items[0]?.code);
    return code && unexplained === 0 && items.every(i => i.code === code) ? code : null;
}

export const helpAskMethods = uiModule({
    helpAskState(): HelpAskState {
        // View mode, a read-only tree, the showcase; a phone, a tablet, a device of the home network: nothing.
        if (DataManager.isBrowse() || DataManager.isViewMode() || DataManager.isReadOnly() || inShowcase()) return null;
        if (!researchHere() || researchDeviceState()) return null;
        // No research of this tree, or one without an agent.
        const id = this.activeResearchId();
        if (!id || this.activeResearchNoAgent()) return null;
        const st = this.researchStatusOf(id) ?? lastBridgeStatus(id);
        // Not running and not heard in this page: what the research on this computer announced (the link starts it).
        const offers = st ? !!st.features?.includes('ask') : announcedResearchLinks().includes('ask');
        if (offers) return researchLinksEnabled() && this.researchLinkAvailable('ask') ? 'link' : 'command';
        return st?.version && versionOlder(st.version, RESEARCH_ASK_SINCE) ? 'older' : null;
    },

    /** Open the agent's answer in the research's terminal; its state on `el`, whatever window it is in stays. */
    helpAskLaunch(from: ResearchAskFrom, what: { q?: string | null; error?: string | null }, el: HTMLElement): void {
        const url = this.activeResearchLink('ask', {
            askFrom: from, app: APP_VERSION,
            ...(what.q ? { q: what.q } : {}), ...(what.error ? { error: what.error } : {}),
        });
        if (url) void this.launchResearchLink(url, 'agent', el);
    },
});
