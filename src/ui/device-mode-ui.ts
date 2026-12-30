/**
 * The device mode (spec 094 §3): the app on a device of the home network,
 * paired with the computer's research. The tree switcher carries a second
 * line with the connection (a dot and "on computer {pc}" / "connecting…" /
 * "not reachable" / "not paired"), and what belongs to the computer (new tree,
 * import, managing and deleting trees, a linked file, browser backups, the
 * export reminder) is not offered here: one quiet sentence says where it is.
 * Outside the device mode none of this is drawn and the app is as before.
 * `body.device-phone`: the device mode on a phone (MQ_PHONE_BAR), where the
 * Research screen stands first (phone-research-ui.ts).
 */

import { strings } from '../strings.js';
import { uiModule } from './module.js';
import { deviceConnection, onDeviceConnection, type DeviceConnection } from '../device/device-connection.js';
import { pairingNow } from '../device/device-store.js';
import { DEVICE_REPLAY_EVENT } from '../device/gateway-client.js';
import { DEVICE_COMPUTER_ONLY_EVENT, researchDeviceState } from '../research-link.js';
import { phoneResearchArchive, phoneViewport, watchPhoneViewport } from './phone-research-ui.js';

const CONN_ID = 'current-tree-conn';

/** The device was away from its gateway when the cards were last drawn again (deviceAwayNow). */
let lastAway = false;
/** The computer's name last known (kept once unpaired, when the device's state is gone). */
let lastComputer = '';
let refusalWatched = false;
let unwatch: (() => void) | null = null;
/** The research's tree held here opened from the phone's Research screen, its newer version asked meanwhile (§7 point 4). */
let treeUpdating = false;

/** The app runs as a device of the research's gateway (paired, or unpaired since). */
export function inDeviceMode(): boolean {
    return researchDeviceState() !== null || deviceConnection() !== null;
}

/**
 * A device away from its gateway now (spec 174 U4 §8): not reachable, at another address, offline, unpaired or
 * switched off — nothing is decided through it, the cards say where it is decided. Connecting (or not known yet): not
 * away (a decision asked meanwhile answers for itself).
 */
export function deviceAwayNow(): boolean {
    const state = deviceConnection()?.state;
    return state !== undefined && state !== 'connected' && state !== 'connecting';
}

/** This device's id at the research (`dv_…`, as its sends and decisions name it; '' when not paired). */
export function thisDeviceId(): string {
    return inDeviceMode() ? pairingNow()?.deviceId ?? '' : '';
}

/** The computer's name for the device's texts ('' when never known). */
export function deviceComputerName(): string {
    const pc = researchDeviceState()?.computer;
    if (pc) lastComputer = pc;
    return lastComputer;
}

export type DeviceSwitcherDot = 'is-on' | 'is-wait' | 'is-error';

/**
 * The switcher's second line for a connection's state (3.1–3.3). Connected, the phone's Research screen of an
 * archive says it is read-only (3.6); the tree held here just opened says it is being updated meanwhile (§7 point 4).
 */
export function deviceSwitcherLine(conn: Pick<DeviceConnection, 'state'> | null, pc: string,
    o: { archive?: boolean; updating?: boolean } = {}): { dot: DeviceSwitcherDot; text: string } {
    const d = strings.device;
    switch (conn?.state) {
        case undefined:
        case 'connected':
            if (o.updating) return { dot: 'is-wait', text: `${d.onComputer(pc)} · ${strings.deviceResearch.treeUpdating}` };
            if (o.archive) return { dot: 'is-on', text: strings.deviceResearch.archiveRead };
            return { dot: 'is-on', text: d.onComputer(pc) };
        case 'connecting':
            return { dot: 'is-wait', text: d.connectingShort(pc) };
        case 'unpaired':
            return { dot: 'is-error', text: d.unpairedShort(pc) };
        default:
            return { dot: 'is-error', text: d.downShort(pc) };
    }
}

/** The quiet sentence where the trees' own actions would be (the Trees sheet, the switcher's list). */
export function deviceTreesNotHere(): string {
    return strings.device.treesNotHere(deviceComputerName() || undefined);
}

/** The quiet paragraph of the Connection sheet: what is only on the computer with the research. */
export function deviceNotHere(): string {
    return strings.device.notHere;
}

export const deviceModeMethods = uiModule({
    /** The connection followed: each change redraws the switcher's second line (called once the device is paired). */
    watchDeviceConnection(): void {
        unwatch?.();
        unwatch = onDeviceConnection(() => this.refreshDeviceModeUi());
        if (!refusalWatched) {
            refusalWatched = true;
            window.addEventListener(DEVICE_COMPUTER_ONLY_EVENT, () => this.deviceActionRefused());
            window.addEventListener(DEVICE_REPLAY_EVENT, () => this.deviceWriteUnsure());
            this.exposeDeviceAgentForTests();
        }
        this.refreshDeviceModeUi();
    },

    /** The gateway refused an action as the computer's only: it goes from what is drawn, one quiet sentence says why. */
    deviceActionRefused(): void {
        this.showToast(strings.device.onlyComputer, 5000);
        this.refreshResearchMenu();
        this.refreshActionMenuBadges();
        if (document.getElementById('research-overview')) this.renderResearchOverview();
    },

    /**
     * A write's answer was lost on the way (the gateway took the request already, U9d): it is not sent again.
     * One quiet sentence, and the research's state read now — a send whose answer never came is settled from it
     * (as after a cut), the overview drawn again from what the research says.
     */
    deviceWriteUnsure(): void {
        this.showToast(strings.device.writeUnsure, 5000);
        void this.pollResearchBridge({ reschedule: false }).then(() => {
            if (document.getElementById('research-overview')) this.renderResearchOverview();
        });
    },

    /** The device mode's marks on the page: the body's class and the switcher's second line. */
    refreshDeviceModeUi(): void {
        const on = inDeviceMode();
        document.body.classList.toggle('device-mode', on);
        // A phone (either way up) in the device mode: its Research screen and bar (spec 094 K3.13); followed as the
        // viewport changes (a phone turned, a window resized).
        document.body.classList.toggle('device-phone', on && phoneViewport());
        if (on) watchPhoneViewport(() => this.phoneViewportChanged());
        this.refreshDeviceOffline();
        this.refreshDeviceSwitcherLine();
        // Settings opened before the device was known: the waiting originals say where they go from (spec 157 K3.6).
        if (on && document.getElementById('media-queue-row')) void this.renderOriginalsQueueRow();
        // The cards deciding through the gateway follow it (away: where it is decided instead).
        const away = on && deviceAwayNow();
        if (on && away !== lastAway) {
            lastAway = away;
            this.refreshResearchConflictCards();
        }
    },

    /** The tree held here being updated (true while its newer version is asked, after it opened from the screen). */
    deviceTreeUpdating(on: boolean): void {
        if (treeUpdating === on) return;
        treeUpdating = on;
        this.refreshDeviceSwitcherLine();
    },

    /** The switcher's second line drawn again (the connection, the screen's archive, the tree being updated). */
    refreshDeviceSwitcherLine(): void {
        const el = document.getElementById(CONN_ID);
        if (!el) return;
        if (!inDeviceMode()) {
            el.hidden = true;
            el.textContent = '';
            return;
        }
        const line = deviceSwitcherLine(deviceConnection(), deviceComputerName(), { archive: phoneResearchArchive(), updating: treeUpdating });
        el.hidden = false;
        el.dataset.state = line.dot;
        el.replaceChildren();
        const dot = document.createElement('span');
        dot.className = `phone-dot ${line.dot}`;
        dot.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.className = 'tree-switcher-conn-text';
        text.textContent = line.text;
        el.append(dot, text);
        el.title = line.text;
    },
});
