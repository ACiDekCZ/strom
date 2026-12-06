/**
 * The one mark "Research off · Switch on" (spec 172): where the research changes
 * what a window shows, a research tree whose research does not run now says so
 * at the window's heading, and on the computer with the research it switches
 * the research on in place (the same quiet link as the switch of spec 064).
 *
 * This file is the mark's state alone (no DOM): which of its kinds shows for
 * what is known now. Drawing it is `researchLiveBadgeSlot` (ui/research-live-ui.ts).
 */

/** What the mark shows (null: no mark). */
export type ResearchBadgeKind =
    /** Off here, the switch-on link works: "Research off · Switch on". */
    | 'off'
    /** Switching on (the switch's own pending state). */
    | 'starting'
    /** Switched on, no answer within the limit: "Did not switch on · Try again" and the command. */
    | 'failed'
    /** Off here, the research has no switch-on link (older): "Research off · How to switch on". */
    | 'old'
    /** A computer without this research's bridge: it runs on another computer (no action). */
    | 'elsewhere'
    /** A paired device: the computer answers, its research does not run (no action). */
    | 'deviceOff'
    /** A paired device: the computer does not answer (no action). */
    | 'deviceDown'
    /** The browser refused the bridge's answer: its state is not visible (no action). */
    | 'denied'
    /** A phone or tablet without pairing: the research's data are on the computer (no action). */
    | 'unpaired';

export interface ResearchBadgeInput {
    /** The tree has a research (`research.id`). */
    hasResearch: boolean;
    /** The tree is a copy of a research (`research.copy`). */
    copy: boolean;
    /** The research is an archive (no bridge that switches on). */
    archive: boolean;
    /** View mode, an embedded file or a showcase: no research action. */
    viewMode: boolean;
    /** Another window of the app without its own bridge: the main window's mark is the one. */
    bridgeless: boolean;
    /** The computer with the research (a mouse, not a device page). */
    here: boolean;
    /** A device paired with the computer's research (through the gateway). */
    device: boolean;
    /** The device's connection: connected, still connecting, or down (null: not a device). */
    deviceConn: 'connected' | 'connecting' | 'down' | null;
    /** This computer knows the research's bridge address. */
    bridgeStored: boolean;
    /** The bridge's last answer here (null: none yet). */
    answer: 'up' | 'off' | 'denied' | null;
    /** The switch on its way. */
    pending: 'starting' | 'stopping' | null;
    /** Switched on and no answer came within the limit. */
    notStarted: boolean;
    /** The quiet switch-on link is offered (feature `live.start`, or not known as missing). */
    canStart: boolean;
}

/** Which mark shows (spec 172 §1): none while the research runs or its state is not known yet (no blink at start). */
export function researchBadgeKind(i: ResearchBadgeInput): ResearchBadgeKind | null {
    if (!i.hasResearch || i.copy || i.archive || i.viewMode || i.bridgeless) return null;
    if (i.device) {
        if (i.deviceConn === 'down') return 'deviceDown';
        if (i.deviceConn !== 'connected') return null;
        if (i.answer === 'off') return 'deviceOff';
        if (i.answer === 'denied') return 'denied';
        return null;
    }
    if (!i.here) return 'unpaired';
    if (!i.bridgeStored) return 'elsewhere';
    if (i.pending === 'starting') return 'starting';
    if (i.pending === 'stopping') return null;
    if (i.answer === 'denied') return 'denied';
    if (i.answer !== 'off') return null;
    if (i.notStarted) return 'failed';
    return i.canStart ? 'off' : 'old';
}

/** The kinds whose click switches the research on (or shows how): the computer with the research only. */
export function researchBadgeActs(kind: ResearchBadgeKind | null): boolean {
    return kind === 'off' || kind === 'failed' || kind === 'old';
}
