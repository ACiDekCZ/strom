import { describe, it, expect } from 'vitest';
import { askAdoption, awaitAdoption, ADOPTION_GONE_MS } from '../research-adoption.js';
import { hasPeople, researchIdsByContent, sanitizeAdoptReply } from '../research-link.js';
import { strings, setLanguage } from '../strings.js';
import type { Person, StromData } from '../types.js';

const UUID = '7c1e2d30-4b5a-4c72-9f3c-0d1e2f3a4b5c';
const BASE = 'http://127.0.0.1:5996/x';
type Said = [status: number, body?: unknown];

/** A bridge by what each address says (a list: one answer after another, the last stays). */
function bridge(says: Record<string, Said | Said[] | null>) {
    const at: Record<string, number> = {};
    return async (url: string): Promise<Response> => {
        const path = url.slice(BASE.length + 1);
        const said = says[path];
        if (!said) throw new TypeError('Failed to fetch');
        const list = (Array.isArray(said[0]) ? said : [said]) as Said[];
        const i = at[path] = Math.min((at[path] ?? -1) + 1, list.length - 1);
        return new Response(JSON.stringify(list[i][1] ?? {}), { status: list[i][0] });
    };
}
const empty: Said = [200, { tree: { id: UUID }, persons: 0 }];
const full: Said = [200, { tree: { id: UUID }, persons: 4 }];
const offer: Said = [200, { token: 't' }];
const busy: Said = [503, { code: 'research.busy' }];

describe('how far the research is with taking a tree over', () => {
    it.each<[string, Record<string, Said | Said[] | null>, string]>([
        ['the tree is in', { adopt: [410, { adopted: true, tree: UUID }] }, 'done'],
        ['being written: reading it is refused', { adopt: offer, status: empty, surnames: busy }, 'running'],
        ['it waits for the tree, nothing written', { adopt: offer, status: empty, surnames: [200] }, 'idle'],
        ['done just between the two asks', { adopt: [offer, [410, { adopted: true, tree: UUID }]], status: empty, surnames: [200] }, 'done'],
        ['an older one that does not say', { adopt: offer, status: empty, surnames: [404] }, 'unknown'],
        ['waits for nothing, people in it', { adopt: [404], status: full, surnames: [200] }, 'done'],
        ['waits for nothing, still writing', { adopt: [404], status: empty, surnames: busy }, 'running'],
        ['waits for nothing, nobody in it', { adopt: [404], status: empty, surnames: [200] }, 'failed'],
        ['a later one says it in its status', { adopt: offer, status: [200, { persons: 0, adoption: { state: 'failed' } }] }, 'failed'],
        ['another program at that port', { adopt: [404], status: [404], surnames: [404] }, 'unreached'],
        ['not running', { adopt: null }, 'unreached'],
    ])('%s', async (_, says, state) => {
        expect((await askAdoption(BASE, bridge(says))).state).toBe(state);
    });

    const waited = (says: Record<string, Said | Said[] | null>, progress?: (d: number, t: number | undefined) => void) => {
        let t = 0;
        return awaitAdoption(BASE, { ask: bridge(says), now: () => t, pause: async (ms) => { t += ms; }, progress }).then(end => ({ end, t }));
    };

    it('waits as long as it writes, and tells how far it is when it says', async () => {
        const said: unknown[] = [];
        const running = (done: number): Said => [200, { persons: 0, adoption: { state: 'running', done, total: 28229 } }];
        const { end } = await waited({ adopt: [offer, offer, [410, { adopted: true, tree: UUID }]], status: [running(100), running(20000)] }, (d, n) => said.push([d, n]));
        expect(end).toEqual({ end: 'done', tree: UUID });
        expect(said).toEqual([[100, 28229], [20000, 28229]]);
        const long = Array.from({ length: 400 }, () => offer);
        const r = await waited({ adopt: [...long, [410, { adopted: true, tree: UUID }]], status: empty, surnames: busy });
        expect(r.end.end).toBe('done');
        expect(r.t).toBeGreaterThan(20 * 60_000);
    });

    it('over without the tree only when it is said several times in a row; silent: gone', async () => {
        expect((await waited({ adopt: offer, status: empty, surnames: [[200], [200], busy, [200], [200], [200]] })).end).toEqual({ end: 'failed' });
        const silent = await waited({ adopt: null });
        expect(silent.end).toEqual({ end: 'gone' });
        expect(silent.t).toBeGreaterThanOrEqual(ADOPTION_GONE_MS);
    });
});

describe('what the answer of a research still writing is taken for', () => {
    it('pending: no version and no numbers, whatever it says with it', () => {
        expect(sanitizeAdoptReply({ tree: UUID, pending: true })).toMatchObject({ tree: UUID, head: null, ids: null, pending: true });
        expect(sanitizeAdoptReply({ tree: UUID, head: 'abc1234' })?.pending).toBeFalsy();
    });

    const person = (id: string, firstName: string, extra: Partial<Person> = {}): Person => ({
        id, firstName, lastName: 'Horák', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra,
    } as unknown as Person);
    const tree = (...people: Person[]): StromData => ({ persons: Object.fromEntries(people.map(p => [p.id, p])), partnerships: {} }) as unknown as StromData;

    it('a tree with only placeholders has nobody in it', () => {
        expect(hasPeople(tree())).toBe(false);
        expect(hasPeople(tree(person('a', '', { isPlaceholder: true })))).toBe(false);
        expect(hasPeople(tree(person('a', 'Jan')))).toBe(true);
    });

    it('namesakes get the numbers in their order; more of them on one side get none', () => {
        const here = tree(person('a', 'Jan'), person('b', 'Jan'), person('c', 'Petr'));
        const there = (...n: [string, string][]): StromData => tree(...n.map(([refn, name]) => person(`r${refn}`, name, { refn })));
        const out = researchIdsByContent(here, here, there(['P0001', 'Jan'], ['P0002', 'Jan'], ['P0003', 'Petr'])).data.persons;
        expect(Object.values(out).map(p => p.refn)).toEqual(['P0001', 'P0002', 'P0003']);
        const uneven = researchIdsByContent(here, here, there(['P0001', 'Jan'], ['P0003', 'Petr'])).data.persons;
        expect(Object.values(uneven).map(p => p.refn)).toEqual([undefined, undefined, 'P0003']);
    });
});

it('the hand-over promises no time in any language', () => {
    for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
        setLanguage(lang);
        expect(`${strings.busy.adoptLongNote} ${strings.busy.takingLong}`).not.toMatch(/\d/);
    }
    setLanguage('en');
});
