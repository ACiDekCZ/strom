import { describe, it, expect } from 'vitest';
import { researchBadgeActs, researchBadgeKind, type ResearchBadgeInput } from '../research-badge.js';

/** A research tree on the computer with the research, its bridge answered "off", the switch-on link offered. */
const OFF: ResearchBadgeInput = {
    hasResearch: true, copy: false, archive: false, viewMode: false, bridgeless: false,
    here: true, device: false, deviceConn: null, bridgeStored: true,
    answer: 'off', pending: null, notStarted: false, canStart: true,
};

describe('researchBadgeKind (spec 172 §1)', () => {
    it('shows nothing without a research, for a copy, an archive, view mode or another window', () => {
        expect(researchBadgeKind({ ...OFF, hasResearch: false })).toBeNull();
        expect(researchBadgeKind({ ...OFF, copy: true })).toBeNull();
        expect(researchBadgeKind({ ...OFF, archive: true })).toBeNull();
        expect(researchBadgeKind({ ...OFF, viewMode: true })).toBeNull();
        expect(researchBadgeKind({ ...OFF, bridgeless: true })).toBeNull();
    });

    it('shows nothing while the answer is not known yet (no blink at start) or the research runs', () => {
        expect(researchBadgeKind({ ...OFF, answer: null })).toBeNull();
        expect(researchBadgeKind({ ...OFF, answer: 'up' })).toBeNull();
    });

    it('off by hand and off after a time without work are the same mark with "Switch on"', () => {
        // How it ended is not an input: the switch's own text says it, the mark is one.
        expect(researchBadgeKind(OFF)).toBe('off');
        expect(researchBadgeActs('off')).toBe(true);
    });

    it('switching on, did not switch on, an older research without the link', () => {
        expect(researchBadgeKind({ ...OFF, pending: 'starting' })).toBe('starting');
        // A start on its way before any answer still shows (its answer comes).
        expect(researchBadgeKind({ ...OFF, answer: null, pending: 'starting' })).toBe('starting');
        expect(researchBadgeKind({ ...OFF, pending: 'stopping' })).toBeNull();
        expect(researchBadgeKind({ ...OFF, notStarted: true })).toBe('failed');
        expect(researchBadgeKind({ ...OFF, canStart: false })).toBe('old');
        expect(researchBadgeActs('failed')).toBe(true);
        expect(researchBadgeActs('old')).toBe(true);
        expect(researchBadgeActs('starting')).toBe(false);
    });

    it('a computer without the bridge address: the research is on another computer, no action', () => {
        expect(researchBadgeKind({ ...OFF, bridgeStored: false, answer: null })).toBe('elsewhere');
        expect(researchBadgeActs('elsewhere')).toBe(false);
    });

    it('the browser refused the answer: state not visible, no action', () => {
        expect(researchBadgeKind({ ...OFF, answer: 'denied' })).toBe('denied');
        expect(researchBadgeActs('denied')).toBe(false);
    });

    it('a paired device: off or down on the computer, nothing while connecting or running', () => {
        const dev = { ...OFF, here: false, device: true, bridgeStored: true };
        expect(researchBadgeKind({ ...dev, deviceConn: 'connected', answer: 'off' })).toBe('deviceOff');
        expect(researchBadgeKind({ ...dev, deviceConn: 'down', answer: null })).toBe('deviceDown');
        expect(researchBadgeKind({ ...dev, deviceConn: 'connecting', answer: null })).toBeNull();
        expect(researchBadgeKind({ ...dev, deviceConn: 'connected', answer: 'up' })).toBeNull();
        expect(researchBadgeKind({ ...dev, deviceConn: 'connected', answer: null })).toBeNull();
        // The device never offers the switch-on, even with a start's state left over.
        expect(researchBadgeKind({ ...dev, deviceConn: 'connected', answer: 'off', pending: 'starting' })).toBe('deviceOff');
        expect(researchBadgeActs('deviceOff')).toBe(false);
        expect(researchBadgeActs('deviceDown')).toBe(false);
    });

    it('a phone without pairing: the data are on the computer, no action', () => {
        expect(researchBadgeKind({ ...OFF, here: false, bridgeStored: false, answer: null })).toBe('unpaired');
        expect(researchBadgeActs('unpaired')).toBe(false);
    });
});
