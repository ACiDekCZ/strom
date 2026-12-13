/**
 * The marks of an answer to a letter, a family's question, another item
 * (spec 185, "Marks of actions" of the design; the rule of 2 Nov 2026): the
 * answer, a file, Sent and back to do go through the bridge and carry no
 * mark; the query's text, the note and the folder open the research's
 * terminal (its mark); a talk with the agent starts the agent there (AI +
 * the terminal mark), as "Process now" does. Without `waiting.answer` the
 * answer stays the terminal's (§8). The person's page draws "Answer" without
 * a mark, only in the app's window. Invented data only.
 */

import { describe, it, expect } from 'vitest';
import { researchLinkMark, sanitizeWaiting, type LiveWaiting, type WaitingLinkAction } from '../research-link.js';
import { waitingActionDo, waitingActions, type WaitActionView } from '../research-waiting.js';
import { NO_WAITING_WRITES, type WaitingWrites } from '../research-waiting-write.js';
import { buildPersonPageBody, preparePersonPageData, PERSON_PAGE_ALL_GROUPS, type PersonPageContext, type PersonPageOptions } from '../person-page.js';
import type { Person, PersonId, StromData } from '../types.js';

const AT = '2026-11-02T08:00:00Z';
const items = (raw: Record<string, unknown>[]): LiveWaiting[] => sanitizeWaiting(raw, true);
const letter = (kind: string, extra: Record<string, unknown> = {}): LiveWaiting => items([{
    id: 'T0101', what: 'Napsat matrice Smrkov o sňatek Josefa Fíška', kind, at: AT, to: 'Matriční úřad Smrkov',
    actions: ['answer', 'file', 'note', 'sent', 'folder', 'chat'], ...extra,
}])[0];

const ALL: WaitingWrites = { ...NO_WAITING_WRITES, answer: true, file: true, sent: true, answerEdit: true };
const ctx = (writes: WaitingWrites, over: { links?: boolean; phone?: boolean } = {}) => ({ writes, links: true, phone: false, ...over });

/** The mark an item's action carries, as the overview draws its links (the bridge: none; a task link: by its `do`). */
function markOf(v: WaitActionView): string {
    if (v.via === 'bridge') return 'none';
    return researchLinkMark('task', { taskDo: waitingActionDo(v.key as WaitingLinkAction) });
}
const marks = (list: WaitActionView[] | null) => list?.map(v => `${v.key}:${markOf(v)}`) ?? null;

describe('the marks of an answer to a letter (spec 185)', () => {
    it('the answer, a file and Sent through the bridge: no mark; the note and the folder: the terminal; a talk: AI + the terminal', () => {
        for (const kind of ['letter', 'family', 'other']) {
            expect(marks(waitingActions(letter(kind), ctx(ALL)))).toEqual([
                'answer:none', 'file:none', 'sent:none', 'note:terminal', 'folder:terminal', 'chat:agent',
            ]);
        }
        // Sent once: back to do, through the bridge too.
        expect(marks(waitingActions(letter('letter', { phase: 'sent', sentAt: AT }), ctx(ALL)))?.slice(0, 3))
            .toEqual(['answer:none', 'file:none', 'unsent:none']);
    });

    it('the answer is the first action and never a terminal\'s, with or without waiting.answer.edit (D1)', () => {
        for (const writes of [ALL, { ...ALL, answerEdit: false }]) {
            const list = waitingActions(letter('letter'), ctx(writes))!;
            expect(list[0]).toEqual({ key: 'answer', via: 'bridge', ai: false });
            expect(list.filter(v => v.key === 'answer')).toHaveLength(1);
        }
    });

    it('a phone and a computer without task links: only what goes through the bridge, no mark at all', () => {
        expect(marks(waitingActions(letter('family'), ctx(ALL, { phone: true })))).toEqual(['answer:none', 'file:none', 'sent:none']);
        expect(marks(waitingActions(letter('other'), ctx(ALL, { links: false })))).toEqual(['answer:none', 'file:none', 'sent:none']);
    });

    it('without waiting.answer (§8): no list, the answer by the task link as before, with the terminal mark', () => {
        expect(waitingActions(letter('letter'), ctx(NO_WAITING_WRITES))).toBeNull();
        expect(waitingActions(letter('family'), ctx({ ...ALL, answer: false }))).toBeNull();
        expect(researchLinkMark('task')).toBe('terminal');
    });

    it('"Process now" starts the agent in the terminal (AI + the terminal mark), a talk the same', () => {
        expect(researchLinkMark('work')).toBe('agent');
        expect(researchLinkMark('task', { taskDo: 'chat' })).toBe('agent');
    });
});

describe('the person\'s page: "Answer" of a waiting task (spec 185 §1)', () => {
    const pid = 'p1' as PersonId;
    const data = {
        version: 28,
        persons: {
            [pid]: {
                id: pid, firstName: 'Josef', lastName: 'Fíšek', gender: 'male', isPlaceholder: false, parentIds: [], childIds: [], partnerships: [],
                birthDate: '1871', refn: 'P0001',
            } as unknown as Person,
        },
        partnerships: {},
    } as unknown as StromData;
    const opts = (over: Partial<PersonPageOptions> = {}): PersonPageOptions => ({
        personId: pid, lang: 'en', mode: 'app', links: 'app', groups: { ...PERSON_PAGE_ALL_GROUPS }, privacy: 'full',
        toggles: { history: true, childEvents: true }, research: true, now: new Date('2026-12-13T12:00:00Z'), open: new Set(['research']), ...over,
    });
    const WAITING: PersonPageContext['waiting'] = [
        { id: 'T0101', what: 'Write to the Smrkov register office', answer: true },
        { id: 'T0102', what: 'Ask the family about Marie', answer: false },
    ];
    const page = (o: PersonPageOptions, ctx: PersonPageContext = { waiting: WAITING }) => buildPersonPageBody(preparePersonPageData(data, o, ctx), o);
    const answers = (html: string) => [...html.matchAll(/<button type="button" class="pp-act" data-pp-action="research:answer" data-pp-arg="([^"]+)">([^<]*)<\/button>/g)]
        .map(m => `${m[1]} ${m[2]}`);

    it('in the app\'s window: "Answer" after the task answered here, plain (no terminal mark, no AI badge); the other task\'s text alone', () => {
        const html = page(opts());
        expect(answers(html)).toEqual(['T0101 Answer']);
        const row = html.match(/<li>[^]*?Write to the Smrkov register office[^]*?<\/li>/)?.[0] ?? '';
        expect(row).toContain('data-pp-arg="T0101"');
        expect(row).not.toContain('pp-open-mark');
        expect(row).not.toContain('research-ai-badge');
        expect(html).toContain('Ask the family about Marie');
    });

    it('a saved page, read-only and view mode: no "Answer"', () => {
        expect(answers(page(opts({ mode: 'file', links: 'plain' })))).toEqual([]);
        expect(answers(page(opts(), { waiting: WAITING, readOnly: true }))).toEqual([]);
        expect(answers(page(opts(), { waiting: WAITING, browse: true }))).toEqual([]);
    });
});
