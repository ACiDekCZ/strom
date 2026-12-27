/**
 * A task handed over to another person or computer (spec 201): its item of Awaiting a reply (`kind: "handed"`,
 * `handed {to, since, results}`) as the research sends it, a write of it refused (409 `task.handed`, whom and since
 * when in `params`), left out of a change of several tasks of the Queue, and an older research without any of it.
 * The shapes are those of Strom Research (core/waiting.ts, core/live.ts handedOver, core/queuebulk.ts). Invented names.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { sanitizeWaiting } from '../research-link.js';
import {
    waitingAnswerReply, waitingFileReply, waitingFileWritable, waitingRetryReply, waitingSendable, waitingSentReply, waitingUnsendable,
} from '../research-waiting-write.js';
import { groupRetryFailText, waitingActions, waitingPhase, waitingRetryRefusedText, waitingSection, waitingTaskActions, waitingTodoCount } from '../research-waiting.js';
import { directionRefusal, directionRetryHelps } from '../research-directions-write.js';
import { readQueueBulkAnswer } from '../research-queue-bulk.js';
import { answeredItem, handedFileOf, handedFileTitle, onePerHandedFile, syncHandedForms, taskHandedText, waitingHandedFileLine, waitingHandedLine } from '../task-handed.js';
import type { HandedMore, LiveHandover } from '../task-handover.js';
import { agentTaskBlock } from '../waiting-agent-text.js';
import { setLanguage, type Language } from '../strings.js';

const NOW = new Date('2026-12-26T11:30:00Z');
const LANGS: Language[] = ['en', 'cs', 'de', 'pl'];

const handed = (o: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: 'T0042', what: 'Projít matriku Čapkov 1841', on: 'handed to Karel Ukázkový 2026-12-24', at: '2026-12-24T09:00:00Z', kind: 'handed', section: 'other',
    group: { key: 'handed', name: 'Předáno', kind: 'other' }, phase: 'sent', sentAt: '2026-12-24T09:00:00Z', sentDay: '2026-12-24', priority: 2,
    handed: { to: 'Karel Ukázkový', since: '2026-12-24', results: 2 }, actions: [], ...o,
});
const REFUSED = {
    error: 'T0042 is handed to Karel Ukázkový (2026-12-24)', code: 'task.handed', text: 'T0042 is handed to Karel Ukázkový (2026-12-24)',
    params: { task: 'T0042', to: 'Karel Ukázkový', since: '2026-12-24' },
};

beforeAll(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
});
afterAll(() => {
    vi.useRealTimers();
    setLanguage('en');
});

describe('its item', () => {
    it('is a kind of its own with to whom, since when and the results; awaits a reply, never to do, no actions', () => {
        const [w] = sanitizeWaiting([handed()], true);
        expect(w).toMatchObject({ kind: 'handed', phase: 'sent', handed: { to: 'Karel Ukázkový', since: '2026-12-24', results: 2 } });
        expect(waitingSection(w)).toBe('other');
        expect(waitingPhase(w)).toBe('sent');
        expect(waitingTodoCount([w])).toBe(0);
        // Not even with actions a research would name at it.
        for (const x of [w, { ...w, actions: ['answer', 'sent', 'file'] as typeof w.actions }, { ...w, actions: undefined }]) {
            expect(waitingTaskActions(x)).toEqual([]);
            expect(waitingSendable(x)).toBe(false);
            expect(waitingFileWritable(x)).toBe(false);
            expect(waitingActions(x, { writes: { sent: true, answer: true, file: true } as never, links: true, phone: false, retry: true })).toBeNull();
        }
        expect(waitingUnsendable(w)).toBe(false);
    });

    it('stays with its details missing or wrong', () => {
        const items = sanitizeWaiting([handed({ handed: undefined, phase: undefined }), handed({ id: 'T0043', handed: { to: 7, since: '2026-02-31', results: -1 } })], true);
        expect(items.map(w => w.handed)).toEqual([{ to: '', since: '', results: 0 }, { to: '', since: '', results: 0 }]);
        expect(items.map(waitingPhase)).toEqual(['sent', 'sent']);
        expect(waitingHandedLine(items[0], 'en')).toBe('handed over');
    });

    it('after 30 days says for how long without a result, only where the research says so (spec 201 A1)', () => {
        const [w] = sanitizeWaiting([handed({ handed: { to: 'Karel Ukázkový', since: '2026-11-20', results: 0 } })], true);
        const now = new Date(2026, 11, 27, 10).getTime();
        const more = { jobs: [], handed: { T0042: { since: '2026-11-20', remind: true } } } as never;
        expect(waitingHandedLine(w, 'en', now, more)).toContain('37 days without a result');
        expect(waitingHandedLine(w, 'en', now)).not.toContain('37 days');
    });

    it('reads in one line, and in the text for an agent without how to answer it', () => {
        const [w] = sanitizeWaiting([handed()], true);
        expect(waitingHandedLine(w, 'cs').replace(/\u00a0/g, ' ')).toBe('předáno: Karel Ukázkový · 24. 12. · 2 výsledky zpět');
        expect(waitingHandedLine(w, 'en')).toBe('handed over to Karel Ukázkový · 12/24 · 2 results back');
        const text = agentTaskBlock(w, 1, { lang: 'en' } as never).join('\n');
        expect(text).toContain('Handed over: Karel Ukázkový · 2026-12-24');
        expect(text).not.toMatch(/Other|answer/i);
    });
});

describe('a write refused (409 task.handed)', () => {
    it('says whom it is with and since when, whatever was written', () => {
        for (const reply of [waitingSentReply, waitingAnswerReply, waitingFileReply] as ((s: number, b: unknown, r: string | null) => unknown)[]) {
            expect(reply(409, REFUSED, null)).toMatchObject({ ok: false, code: 'handed', status: 409, handed: { to: 'Karel Ukázkový', since: '2026-12-24' } });
        }
        const retry = waitingRetryReply(409, REFUSED);
        expect(retry).toMatchObject({ ok: false, code: 'handed', handed: { to: 'Karel Ukázkový', since: '2026-12-24' } });
        expect(waitingRetryRefusedText(retry as never, 'en')).toBe(taskHandedText({ to: 'Karel Ukázkový', since: '2026-12-24' }, 'en'));
        expect(groupRetryFailText(retry as never, 'en')).toContain('handed over to Karel Ukázkový (since 12/24)');
        const queue = directionRefusal(409, REFUSED);
        expect(queue).toMatchObject({ code: 'conflict', errorCode: 'task.handed', handed: { to: 'Karel Ukázkový', since: '2026-12-24' } });
        expect(directionRetryHelps(queue)).toBe(false);
        // The fields beside the code, and none at all.
        expect(waitingSentReply(409, { code: 'task.handed', to: 'Karel', since: '2026-12-24' }, null)).toMatchObject({ handed: { to: 'Karel', since: '2026-12-24' } });
        expect(waitingSentReply(409, { code: 'task.handed' }, null)).toMatchObject({ code: 'handed', handed: { to: '', since: '' } });
    });

    it('in every language: the name and the day, never the research\'s English, impersonal', () => {
        for (const lang of LANGS) {
            const text = taskHandedText({ to: 'Karel Ukázkový', since: '2026-12-24' }, lang);
            expect(text, lang).toContain('Karel Ukázkový');
            expect(text, lang).toMatch(/24|12/);
            expect(text, lang).not.toMatch(/is handed to|\byou|\bSie\b(?! lässt)|\bIhr|undefined/);
            expect(taskHandedText(undefined, lang), lang).not.toMatch(/undefined|\(\)|: ;/);
        }
    });
});

describe('several tasks of the Queue', () => {
    it('one handed over is left out with its own code', () => {
        expect(readQueueBulkAnswer({ done: [], skipped: [{ task: 'T0042', code: 'task.handed', state: 'waiting' }] })?.skipped)
            .toEqual([{ task: 'T0042', code: 'task.handed', state: 'waiting' }]);
    });
});

describe('an older research', () => {
    it('without the kind and its fields: as before', () => {
        const items = sanitizeWaiting([
            { id: 'T0001', what: 'Dopis', kind: 'letter', section: 'letter', phase: 'sent', sentDay: '2026-12-20', actions: ['answer'] },
            { id: 'T0002', what: 'Něco', kind: 'other', section: 'other', actions: ['answer'] },
            { id: 'T0003', what: 'Nové', kind: 'whatever', section: 'letter', actions: ['answer'] },
        ], true);
        expect(items.map(w => w.kind)).toEqual(['letter', 'other', 'other']);
        expect(items.some(w => 'handed' in w)).toBe(false);
        expect(items.map(w => waitingTaskActions(w))).toEqual([['answer'], ['answer'], ['answer']]);
        expect(waitingTodoCount(items)).toBe(2);
        // A research without `waiting.groups` names no kinds.
        expect(sanitizeWaiting([handed()], false)[0].handed).toBeUndefined();
        expect(waitingSentReply(409, { code: 'other', params: { to: 'Karel' } }, null)).toMatchObject({ code: 'unknown' });
        expect(waitingSentReply(409, { code: 'other' }, null)).not.toHaveProperty('handed');
    });
});

describe('an answer of it being written', () => {
    const form = (task: string) => ({ task, said: [] as (string | null)[], setHanded(why: string | null) { this.said.push(why); } });

    it('is told when the list says its task is handed over, and when it is back; one gone from the list is told nothing', () => {
        const [gone, one, other] = [form('T0099'), form('T0042'), form('T0043')];
        const list = sanitizeWaiting([handed(), handed({ id: 'T0043', kind: 'letter', section: 'letter', handed: undefined, phase: 'todo' })], true);
        syncHandedForms(list, [gone, one, other], 'en');
        expect(gone.said).toEqual([]);
        expect(one.said).toEqual([taskHandedText({ to: 'Karel Ukázkový', since: '2026-12-24' }, 'en')]);
        expect(other.said).toEqual([null]);
    });

    it('goes to the item as it was before: the letter it answers, else as the list says it now', () => {
        const [before] = sanitizeWaiting([handed({ kind: 'letter', section: 'letter', handed: undefined, phase: 'todo' })], true);
        const [now] = sanitizeWaiting([handed()], true);
        const later = { ...before, what: 'Projít matriku Čapkov 1842' };
        expect(answeredItem([now], before)).toBe(before);
        expect(answeredItem([later], before)).toBe(later);
        expect(answeredItem([], before)).toBe(before);
    });
});

describe('a file with several tasks is one line', () => {
    const items = sanitizeWaiting(['T0042', 'T0045', 'T0047', 'T0050'].map(id => handed({ id })), true);
    const more = (o: Partial<HandedMore> = {}): HandedMore => ({ to: 'Karel Ukázkový', kind: 'person', since: '2026-12-24', results: 0, remind: false, handover: 'h-1', group: { tasks: 5, returned: 2 }, ...o });
    const h = (o: Partial<HandedMore> = {}): LiveHandover => ({ jobs: [], handed: { T0042: more(o), T0045: more(o), T0047: more({ handover: 'h-2', group: undefined }) } }) as unknown as LiveHandover;

    it('its tasks keep together, one alone and one nothing is said of stay as they were', () => {
        expect(handedFileOf(items, h(), items[1])).toMatchObject({ handover: 'h-1', total: 5, returned: 2 });
        expect(handedFileOf(items, h(), items[1])!.items.map(w => w.id)).toEqual([items[0].id, items[1].id]);
        expect(handedFileOf(items, h(), items[2])).toBeNull();
        expect(handedFileOf(items, undefined, items[0])).toBeNull();
        expect(onePerHandedFile(items, h(), items).map(w => w.id)).toEqual([items[0].id, items[2].id, items[3].id]);
        expect(onePerHandedFile(items, h(), items, items[1].id).map(w => w.id)).toEqual([items[1].id, items[2].id, items[3].id]);
        // Found by a search alone: still the row of its file.
        expect(onePerHandedFile([items[1]], h(), items)).toHaveLength(1);
        expect(onePerHandedFile(items, undefined, items)).toHaveLength(4);
    });
    it('without the numbers of the group the tasks still waiting are counted; the last one left stays a file', () => {
        expect(handedFileOf(items, h({ group: undefined }), items[0])).toMatchObject({ total: 2, returned: 0 });
        expect(handedFileOf([items[0]], h(), items[0])).toMatchObject({ total: 5, returned: 2 });
    });
    it('a result still waiting to be accepted, or a task taken back, is not one accepted', () => {
        const back = { ...items[0], handed: { ...items[0].handed!, results: 1 } };
        const open = { ...items[1], handed: { ...items[1].handed!, results: 0 } };
        const f = handedFileOf([back, open], h({ group: { tasks: 3, returned: 1 } }), open)!;
        expect(f.left.map(w => w.id)).toEqual([open.id]);
        expect(f.accepted).toBe(0);
        expect(handedFileOf([open], h({ group: { tasks: 3, returned: 1 } }), open)!.accepted).toBe(1);
    });
    it('says how many, for whom, how many came back and after 30 days how long nothing came', () => {
        for (const lang of LANGS) {
            const line = waitingHandedFileLine(handedFileOf(items, h(), items[0])!, lang, NOW.getTime());
            expect(handedFileTitle(handedFileOf(items, h(), items[0])!, lang)).toMatch(/5.*Karel Ukázkový/);
            expect(line).toMatch(/ · .*2.*5/);
            expect(line).not.toMatch(/\b26\b/);
        }
        const old = h({ remind: true, since: '2026-10-01', group: { tasks: 5, returned: 2, lastResultAt: '2026-11-20T10:00:00Z' } });
        expect(waitingHandedFileLine(handedFileOf(items, old, items[0])!, 'en', NOW.getTime())).toContain('36 days without a result');
    });
});
