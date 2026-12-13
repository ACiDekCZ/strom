/**
 * A task asking to take back facts or records (feature `task.takeBack`, research 1.43 `strom task wait --take-back`):
 * its waiting item's `wait: {takeBack, yes, no}` read only with the feature and only at a task (the computer's
 * `/status`, the phone's glance), the words of Yes and No kept as the research says them, and what the answer let
 * the task take back (`takeBack: {asked, allowed}` of `GET /tasks/<T…>`). Invented data (the Fíšek family).
 */

import { describe, it, expect } from 'vitest';
import { TASK_TAKE_BACK_FEATURE, sanitizeLiveStatus, sanitizeWaiting, sanitizeWaitingTakeBack, takeBackIds } from '../research-link.js';
import { deviceResearchFeatures, sanitizeGlance } from '../device/device-research-data.js';
import { parseAgentTask } from '../agent-task-bridge.js';
import { getStringsForLang } from '../strings.js';
import { waitingActions } from '../research-waiting.js';
import { NO_WAITING_WRITES } from '../research-waiting-write.js';

const AT = '2026-12-11T09:00:00.000Z';
const WAIT = { takeBack: ['E0003', 'E0002'], yes: 'ano', no: 'ne' };
const asking = (extra: Record<string, unknown> = {}) => ({
    id: 'T0410', what: 'Smí úkol vrátit zpět narození Josefa Fíška?', on: 'Narození 1898 v Ostrovidu odporuje matrice.', at: AT,
    kind: 'other', actions: ['answer'], wait: WAIT, ...extra,
});
const plain = { id: 'T0411', what: 'Kde se narodil Jan Fíšek?', on: 'user', at: AT, kind: 'other', actions: ['answer'] };

describe('the wait of a task asking to take back', () => {
    it('keeps the IDs in their order and the words as they are', () => {
        expect(sanitizeWaitingTakeBack(WAIT)).toEqual({ ids: ['E0003', 'E0002'], yes: 'ano', no: 'ne' });
        expect(sanitizeWaitingTakeBack({ takeBack: ['P0012'], yes: 'tak', no: 'nie' })).toEqual({ ids: ['P0012'], yes: 'tak', no: 'nie' });
        // Each ID once, the invalid ones dropped.
        expect(takeBackIds(['E0003', 'E0003', 'drop table', 7, ' S0009 '])).toEqual(['E0003', 'S0009']);
    });

    it('is no take-back without its IDs or without both words', () => {
        expect(sanitizeWaitingTakeBack(null)).toBeNull();
        expect(sanitizeWaitingTakeBack({ ...WAIT, takeBack: [] })).toBeNull();
        expect(sanitizeWaitingTakeBack({ ...WAIT, takeBack: ['nothing'] })).toBeNull();
        expect(sanitizeWaitingTakeBack({ ...WAIT, yes: '' })).toBeNull();
        expect(sanitizeWaitingTakeBack({ takeBack: WAIT.takeBack, yes: 'ano' })).toBeNull();
        expect(sanitizeWaitingTakeBack({ ...WAIT, no: 'ne <b>' })).toBeNull();
        expect(sanitizeWaitingTakeBack({ ...WAIT, no: 'ano' })).toBeNull();
    });

    it('is read from /status only with task.takeBack, only at a task', () => {
        const status = (features: string[]) => sanitizeLiveStatus({
            tree: { id: '3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77', name: 'Fíškovi' }, head: 'h1', features, waiting: [asking(), plain],
        })!;
        const on = status(['waiting.groups', 'waiting.answer', TASK_TAKE_BACK_FEATURE]);
        expect(on.waiting[0].takeBack).toEqual({ ids: ['E0003', 'E0002'], yes: 'ano', no: 'ne' });
        // A task without the question: as before.
        expect(on.waiting[1].takeBack).toBeUndefined();
        // An older research: the item as an ordinary wait.
        const off = status(['waiting.groups', 'waiting.answer']);
        expect(off.waiting[0].takeBack).toBeUndefined();
        expect(off.waiting[0].what).toBe('Smí úkol vrátit zpět narození Josefa Fíška?');
        // Not a task: never.
        expect(sanitizeWaiting([asking({ id: 'H0007' })], true, false, false, false, false, false, true)[0].takeBack).toBeUndefined();
    });

    it('comes with the phone\'s glance and its features', () => {
        expect(deviceResearchFeatures({ features: ['glance', TASK_TAKE_BACK_FEATURE] }).takeBack).toBe(true);
        expect(deviceResearchFeatures({ features: ['glance'] }).takeBack).toBeUndefined();
        const g = sanitizeGlance({
            head: 'abc123', tree: { id: '3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77', name: 'Fíškovi', lang: 'cs', state: 'research', persons: 4, families: 1 },
            now: [], runs: [], lines: [], people: {},
            waiting: { n: 2, items: [
                { id: 'T0410', kind: 'other', section: 'other', phase: 'todo', what: 'Smí úkol vrátit zpět…?', at: AT, group: { key: 'other', name: '', kind: 'other' }, wait: WAIT, do: ['answer'] },
                { id: 'T0411', kind: 'other', section: 'other', phase: 'todo', what: 'Kde se narodil Jan Fíšek?', at: AT, group: { key: 'other', name: '', kind: 'other' }, do: ['answer'] },
            ] },
        })!;
        expect(g.waiting.items[0].takeBack).toEqual({ ids: ['E0003', 'E0002'], yes: 'ano', no: 'ne' });
        expect(g.waiting.items[1].takeBack).toBeUndefined();
    });
});

describe('where it is answered', () => {
    const live = (features: string[]) => sanitizeLiveStatus({
        tree: { id: '3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77', name: 'Fíškovi' }, head: 'h1', features, waiting: [asking({ actions: ['answer', 'chat'] }), plain],
    })!.waiting;
    const writes = { ...NO_WAITING_WRITES, answer: true };

    it('a task asking to take back: its answer here (Yes / No), on a phone too; the terminal\'s actions as before', () => {
        const [w] = live(['waiting.groups', 'waiting.answer', TASK_TAKE_BACK_FEATURE]);
        expect(waitingActions(w, { writes, links: true, phone: false })).toEqual([
            { key: 'answer', via: 'bridge', ai: false }, { key: 'chat', via: 'terminal', ai: true },
        ]);
        expect(waitingActions(w, { writes, links: false, phone: true })).toEqual([{ key: 'answer', via: 'bridge', ai: false }]);
        // A research not answering through the bridge: the terminal's answer.
        expect(waitingActions(w, { writes: NO_WAITING_WRITES, links: true, phone: false })?.[0]).toEqual({ key: 'answer', via: 'terminal', ai: false });
    });

    it('a task without the question, or an older research: answered in the app as another item (spec 185), without Yes / No', () => {
        const [, other] = live(['waiting.groups', 'waiting.answer', TASK_TAKE_BACK_FEATURE]);
        expect(other.takeBack).toBeUndefined();
        expect(waitingActions(other, { writes, links: true, phone: false })?.[0]).toEqual({ key: 'answer', via: 'bridge', ai: false });
        const [older] = live(['waiting.groups', 'waiting.answer']);
        expect(older.takeBack).toBeUndefined();
        expect(waitingActions(older, { writes, links: true, phone: false })?.[0]).toEqual({ key: 'answer', via: 'bridge', ai: false });
        // Without the bridge's answer: its actions as they are.
        expect(waitingActions(older, { writes: NO_WAITING_WRITES, links: true, phone: false })).toBeNull();
    });
});

describe('what the answer let the task take back (GET /tasks/<T…>)', () => {
    const task = (extra: Record<string, unknown>) => parseAgentTask({
        id: 'T0410', taskKind: 'instruction', text: 'Oprav narození Josefa Fíška.', instruction: 'Oprav narození Josefa Fíška.', from: 'app',
        created: AT, state: 'doing', at: AT, sessions: [], ...extra,
    })!;

    it('keeps asked and allowed (No: allowed empty)', () => {
        expect(task({ takeBack: { asked: ['E0003', 'E0002'], allowed: ['E0003'] } }).takeBack).toEqual({ asked: ['E0003', 'E0002'], allowed: ['E0003'] });
        expect(task({ takeBack: { asked: ['E0003', 'E0002'], allowed: [] } }).takeBack).toEqual({ asked: ['E0003', 'E0002'], allowed: [] });
    });

    it('allows nothing it did not ask; before the first answer, or malformed: none', () => {
        expect(task({ takeBack: { asked: ['E0003'], allowed: ['E0003', 'P0001'] } }).takeBack).toEqual({ asked: ['E0003'], allowed: ['E0003'] });
        expect(task({}).takeBack).toBeUndefined();
        expect(task({ takeBack: { asked: [], allowed: [] } }).takeBack).toBeUndefined();
        expect(task({ takeBack: { asked: ['E0003'] } }).takeBack).toBeUndefined();
    });
});

describe('the texts', () => {
    it('say Yes, No and what goes, impersonally, in every language', () => {
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            const T = getStringsForLang(lang).live.waitingTask;
            const A = getStringsForLang(lang).agentTask;
            for (const t of [T.takeBackYes, T.takeBackNo, T.takeBackAsks('E0003, E0002'), A.takeBackAllowed('E0003'), A.takeBackRefused('E0002')]) {
                expect(t.trim()).not.toBe('');
                expect(t).not.toMatch(/\b(you|your|Sie|Ihr|du|váš|vaše|tvůj)\b/i);
            }
            expect(T.takeBackAsks('E0003, E0002')).toContain('E0003, E0002');
        }
        expect(getStringsForLang('cs').live.waitingTask.takeBackYes).toBe('Ano, vrátit zpět');
        expect(getStringsForLang('cs').live.waitingTask.takeBackNo).toBe('Ne, nechat');
    });
});
