import { afterEach, describe, expect, it } from 'vitest';
import {
    WAITING_DONE_MAX, clearWaitingDone, forgetWaitingDone, noteWaitingDone, waitingDoneFor, waitingDoneGone, waitingDoneOf, waitingDoneText,
} from '../waiting-done';
import { getStringsForLang } from '../strings';

const RID = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('what a hand did at an item of Awaiting action (kept after its toast)', () => {
    afterEach(() => clearWaitingDone());

    it('keeps the last note of an item, per research (any case of its id)', () => {
        noteWaitingDone(RID, { id: 'T1', kind: 'sent', at: 1, what: 'Letter' });
        noteWaitingDone(RID.toUpperCase(), { id: 'T1', kind: 'answered', at: 2, what: 'Letter' });
        expect(waitingDoneOf(RID)).toEqual([{ id: 'T1', kind: 'answered', at: 2, what: 'Letter' }]);
        expect(waitingDoneFor(RID, 'T1')?.kind).toBe('answered');
        expect(waitingDoneOf('another')).toEqual([]);
    });

    it('in place of the rows: the items no longer waiting, the most recent first, never a Sent one', () => {
        noteWaitingDone(RID, { id: 'T1', kind: 'answered', at: 1, what: 'a' });
        noteWaitingDone(RID, { id: 'T2', kind: 'retried', at: 2, what: 'b' });
        noteWaitingDone(RID, { id: 'T3', kind: 'images', at: 3, what: 'c' });
        noteWaitingDone(RID, { id: 'T4', kind: 'sent', at: 4, what: 'd' });
        expect(waitingDoneGone(RID, new Set(['T2'])).map(d => d.id)).toEqual(['T3', 'T1']);
        expect(waitingDoneGone(RID, new Set()).map(d => d.id)).toEqual(['T3', 'T2', 'T1']);
    });

    it('forgets a note taken back, keeps at most the newest ones, and all go when the overview closes', () => {
        noteWaitingDone(RID, { id: 'T1', kind: 'sent', at: 1, what: 'a' });
        forgetWaitingDone(RID, 'T1');
        expect(waitingDoneFor(RID, 'T1')).toBeNull();
        for (let i = 0; i < WAITING_DONE_MAX + 5; i++) noteWaitingDone(RID, { id: `T${i}`, kind: 'answered', at: i, what: '' });
        expect(waitingDoneOf(RID)).toHaveLength(WAITING_DONE_MAX);
        expect(waitingDoneOf(RID)[0].id).toBe('T5');
        clearWaitingDone();
        expect(waitingDoneOf(RID)).toEqual([]);
    });

    it('says what became of it with its time, in every language (impersonal)', () => {
        const clock = (): string => '14:02';
        const d = (kind: 'answered' | 'retried' | 'images' | 'sent') => ({ id: 'T1', kind, at: 0, what: '' });
        const cs = getStringsForLang('cs').live.waitingTask.done;
        expect(waitingDoneText(d('answered'), cs, clock)).toBe('Odpovězeno 14:02 · úkol se vrátil do fronty');
        expect(waitingDoneText(d('sent'), cs, clock)).toBe('Zapsáno jako odeslané 14:02 · čeká na odpověď');
        expect(waitingDoneText(d('retried'), getStringsForLang('en').live.waitingTask.done, clock))
            .toBe('Returned to the agent 14:02 · the task is back in the queue');
        expect(waitingDoneText(d('images'), getStringsForLang('de').live.waitingTask.done, clock))
            .toBe('Bilder hinzugefügt 14:02 · die Aufgabe ist wieder in der Warteschlange');
        expect(waitingDoneText(d('answered'), getStringsForLang('pl').live.waitingTask.done, clock))
            .toBe('Odpowiedziano 14:02 · zadanie wróciło do kolejki');
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            const s = getStringsForLang(lang);
            const texts = [...Object.values(s.live.waitingTask.done).map(f => f('14:02')), s.live.waitingTask.taskNo,
                s.live.waitingTask.doneList, s.deepLink.taskNotWaiting('T1')];
            const personal = new Set(['you', 'your', 'You', 'Your', 'Sie', 'Ihr', 'Ihre', 'du', 'vy', 'Vy', 'váš', 'vaše', 'wasz', 'Wasz']);
            for (const t of texts) expect(t.split(/[\s.,·:–]+/).filter(w => personal.has(w))).toEqual([]);
            expect(s.deepLink.taskNotWaiting('T0412')).toContain('T0412');
        }
    });
});
