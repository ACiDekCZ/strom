/**
 * "Process now" and "Do next" of an answer (spec 185 §6, §7, D4): which of them the form offers by the research's
 * state, their marks (Process now: AI + the terminal on a computer and on a device with `agent.start`; Do next: none),
 * and a device's research screen offering Process now only with the gateway's `agent.start`.
 */

import { afterEach, describe, it, expect } from 'vitest';
import { researchLinkMark, setResearchDeviceState, researchDeviceAgentLink, researchSchemeUrl } from '../research-link.js';
import { answerNowKind, phoneAnswerNow } from '../research-waiting-write.js';

const TREE = '3f2a6c1e-8b4d-4e2a-9c7f-1a2b3c4d5e6f';
const base = { offer: 'offer' as const, workTasks: true, link: true, working: false, answerEdit: true, queueOwn: true };

describe('the answer form\'s second button (spec 185 §6)', () => {
    it('a run can start, `work.tasks` and the link here: Process now', () => {
        expect(answerNowKind(base)).toBe('now');
        // Beside a direction's run at work another run can start: still Process now.
        expect(answerNowKind({ ...base, working: true })).toBe('now');
    });

    it('without `work.tasks` or the link here, while nothing works: none', () => {
        expect(answerNowKind({ ...base, workTasks: false })).toBeNull();
        expect(answerNowKind({ ...base, link: false })).toBeNull();
        expect(answerNowKind({ ...base, offer: 'none' })).toBeNull();
    });

    it('the agent works and no other run can start: Do next, by `first` or by `queue.own`', () => {
        for (const offer of ['busy', 'limit'] as const) {
            expect(answerNowKind({ ...base, offer, working: true })).toBe('next');
            expect(answerNowKind({ ...base, offer, working: true, answerEdit: false })).toBe('next');
            expect(answerNowKind({ ...base, offer, working: true, queueOwn: false })).toBe('next');
            // Neither puts the task next: no second button.
            expect(answerNowKind({ ...base, offer, working: true, answerEdit: false, queueOwn: false })).toBeNull();
        }
        // A device without the agent's start while the agent works: Do next still (it goes through the bridge).
        expect(answerNowKind({ ...base, offer: 'none', working: true, link: false })).toBe('next');
    });
});

describe('the marks of Process now and Do next', () => {
    afterEach(() => setResearchDeviceState(null));

    it('on a computer Process now is the agent\'s work: AI + the terminal mark', () => {
        expect(researchLinkMark('work')).toBe('agent');
    });

    it('on a device: AI + the terminal mark with `agent.start`, else no link at all (D4)', () => {
        const url = researchSchemeUrl('work', { tree: TREE, workDo: 'tasks', workTasks: ['T0412'] })!;
        setResearchDeviceState({ origin: 'http://192.168.1.20:47800', trees: [TREE], computer: 'Pracovna', actions: ['agent.start'] });
        expect(researchLinkMark('work')).toBe('agent');
        expect(researchDeviceAgentLink(url)).toBe(true);
        setResearchDeviceState({ origin: 'http://192.168.1.20:47800', trees: [TREE], computer: 'Pracovna', actions: [] });
        expect(researchLinkMark('work')).toBe('none');
        expect(researchDeviceAgentLink(url)).toBe(false);
    });

    it('a device\'s research screen offers Process now only with `agent.start` (phoneAnswerNow, D4)', () => {
        expect(phoneAnswerNow(['agent.start', 'waiting-answer'])).toBe(true);
        expect(phoneAnswerNow(['waiting-answer'])).toBe(false);
        expect(phoneAnswerNow(null)).toBe(false);
    });
});
