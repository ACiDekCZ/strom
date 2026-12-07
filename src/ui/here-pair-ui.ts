/**
 * The app's pairing with the followed research in the research panel (spec 175 K4.1, K4.2): a line under the
 * panel's state — paired or not — with "Pair" (the code from the research's window, no decision with it) or
 * "Unpair" (sealed device/unpair). Only where the research says the state (`here.state` in its features), on a
 * computer (never a device of the home network, the showcase or a phone's strip).
 *
 * The state shown is the pairing kept in this browser; once per research and a while the research is asked
 * (sealed device/me): 401 device.unpaired forgets the key (the line says "Not paired"), any other answer or none
 * leaves it as it is (state unknown, the key kept).
 */

import { strings } from '../strings.js';
import { herePairingFor, hereState, unpairHere, HERE_STATE_FEATURE } from '../research-here.js';
import { inShowcase } from '../research-link.js';
import { inDeviceMode } from './device-mode-ui.js';
import { el, type LiveSession } from './research-ui.js';
import { uiModule } from './module.js';

/** How long a research's answer to device/me holds before it is asked again (ms). */
export const HERE_STATE_RECHECK_MS = 5 * 60_000;

/** When each research (lowercased id) was asked last, and whether an ask runs. */
const asked = new Map<string, number>();
const running = new Set<string>();
/** A pairing or an unpairing started from the panel (one at a time). */
let acting = false;

/** Tests: everything asked forgotten. */
export function resetHerePairRow(): void {
    asked.clear();
    running.clear();
    acting = false;
}

/** The panel shows the pairing's line for this session. */
export function herePairRowShown(s: Pick<LiveSession, 'ended' | 'features'>, phone: boolean): boolean {
    return !s.ended && !phone && !inDeviceMode() && !inShowcase() && !!s.features?.includes(HERE_STATE_FEATURE);
}

export const herePairMethods = uiModule({
    /** The pairing's line in the research panel's body (nothing when herePairRowShown says no). */
    appendHerePairRow(body: HTMLElement, s: LiveSession, phone: boolean): void {
        if (!herePairRowShown(s, phone)) return;
        const k = strings.conflict;
        const paired = herePairingFor(s.researchId) !== null;
        const row = body.appendChild(el('div', 'live-panel-pair'));
        row.dataset.state = paired ? 'paired' : 'unpaired';
        row.title = k.hereHint;
        row.appendChild(el('span', 'live-panel-pair__text', paired ? k.herePaired : k.hereUnpaired));
        const btn = row.appendChild(el('button', 'link-button live-panel-pair__action', paired ? k.hereUnpair : k.pairOfferAction));
        btn.type = 'button';
        btn.dataset.action = paired ? 'here-unpair' : 'here-pair';
        if (acting) btn.setAttribute('aria-disabled', 'true');
        btn.onclick = () => void (paired ? this.unpairHereFromPanel(s) : this.pairHereFromPanel(s));
        if (paired) this.checkHereState(s);
    },

    /** "Pair" in the panel (K4.2): the code from the research's window typed into a prompt; nothing decided with it. */
    async pairHereFromPanel(s: LiveSession): Promise<void> {
        if (acting) return;
        acting = true;
        try {
            await this.researchPairHereDialog({ base: s.bridge.base, researchId: s.researchId });
        } finally {
            acting = false;
            this.renderLivePanel();
        }
    },

    /** "Unpair" in the panel (K4.2): asked of the research (sealed device/unpair) and forgotten here whatever it says. */
    async unpairHereFromPanel(s: LiveSession): Promise<void> {
        if (acting) return;
        acting = true;
        try {
            await unpairHere(s.bridge.base, s.researchId);
            asked.delete(s.researchId.toLowerCase());
            this.showToast(strings.conflict.hereUnpairedToast, 4000);
        } finally {
            acting = false;
            this.renderLivePanel();
        }
    },

    /**
     * The research asked whether it knows this pairing (K4.1, sealed device/me): once per research and
     * HERE_STATE_RECHECK_MS. Unpaired there: the key forgotten (the pairing's listeners draw the panel again).
     */
    checkHereState(s: LiveSession): void {
        const key = s.researchId.toLowerCase();
        const last = asked.get(key);
        if (running.has(key) || (last !== undefined && Date.now() - last < HERE_STATE_RECHECK_MS)) return;
        running.add(key);
        asked.set(key, Date.now());
        void hereState(s.bridge.base, s.researchId).finally(() => running.delete(key));
    },
});
