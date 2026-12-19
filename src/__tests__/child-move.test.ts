/**
 * A child's move after a hypothesis decided (spec 194 U4 §5, K5.1): a child an agent's decision moved itself
 * (`waiting[]` kind `moved`, `W-MV-<H>-<P>`, only with `hypothesis.move`), its Undo and Keep (`do: 'undo' | 'keep'`
 * of `device/hypothesis/<H>/move`) and the names a move is said by.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { HYPOTHESIS_MOVE_FEATURE, WAITING_GROUPS_FEATURE, isWaitingMovedId, sanitizeLiveStatus, sanitizeWaiting } from '../research-link.js';
import { hypothesisMoveReply, postHypothesisMove } from '../research-decide.js';
import { childMoveNames } from '../research-hypotheses.js';
import { getStringsForLang, setLanguage } from '../strings.js';
import type { Partnership, PartnershipId, Person, PersonId } from '../types.js';

const BASE = 'http://127.0.0.1:7777/abc123';
const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const PARENT = '0f1e2d3c4b5a69788796a5b4c3d2e1f001234567';
const AT = '2026-12-18T10:00:00Z';

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    setLanguage('en');
});

/** The moved child of the Pálenští (invented): Bořek taken from F0003 to F0009 by H0007 – B. */
const MOVED = {
    id: 'W-MV-H0007-P0012', what: 'Bořek Pálenský (P0012) moved', on: '', at: AT, kind: 'moved', section: 'decide', person: 'P0012',
    hypothesis: 'H0007', variant: 'B', from: 'F0003', to: 'F0009', fromParents: ['P0001', 'P0002'], toParents: ['P0005', 'P0006'],
};

describe('waiting[] kind moved (spec 194 K5.1)', () => {
    it('its id', () => {
        expect(isWaitingMovedId('W-MV-H0007-P0012')).toBe(true);
        expect(isWaitingMovedId('W-M-H0007-P0012')).toBe(false);
        expect(isWaitingMovedId('W-MV-H0007')).toBe(false);
    });

    it('with the feature: a decision of its own with the families it was taken from and put in', () => {
        const [w] = sanitizeWaiting([MOVED], true, false, false, false, false, false, false, true);
        expect(w).toMatchObject({
            id: 'W-MV-H0007-P0012', kind: 'moved', person: 'P0012', section: 'decide',
            move: { hypothesis: 'H0007', variant: 'B', from: 'F0003', to: 'F0009', fromParents: ['P0001', 'P0002'], toParents: ['P0005', 'P0006'] },
        });
    });

    it('without the feature, with a wrong id or broken families: as an unknown kind (no move)', () => {
        const [w] = sanitizeWaiting([MOVED], true);
        expect(w!.kind).not.toBe('moved');
        expect(w!.move).toBeUndefined();
        const [x] = sanitizeWaiting([{ ...MOVED, id: 'W-M-H0007-P0012' }], true, false, false, false, false, false, false, true);
        expect(x!.kind).not.toBe('moved');
        expect(x!.kind).not.toBe('move');
        const [y] = sanitizeWaiting([{ ...MOVED, to: 'F0003' }], true, false, false, false, false, false, false, true);
        expect(y!.move).toBeUndefined();
    });

    it('through /status: by the feature', () => {
        const st = (features: string[]) => sanitizeLiveStatus({ tree: { id: 'R1' }, features, waiting: [MOVED] })!;
        expect(st([WAITING_GROUPS_FEATURE, HYPOTHESIS_MOVE_FEATURE]).waiting[0]).toMatchObject({ kind: 'moved' });
        expect(st([WAITING_GROUPS_FEATURE]).waiting[0]!.kind).not.toBe('moved');
    });
});

describe('an agent\'s move undone or kept (do: undo | keep)', () => {
    const BODY = { person: 'P0012', from: 'F0003', to: 'F0009', do: 'undo' as const };

    it('the answers typed', () => {
        expect(hypothesisMoveReply('H0007', 'undo', 200, {
            ok: true, head: HEAD, parent: PARENT, written: [{ kind: 'child', person: 'P0012', family: 'F0003', from: 'F0009' }],
        })).toEqual({ ok: true, done: 'undone', head: HEAD, parent: PARENT, written: [{ kind: 'child', person: 'P0012', family: 'F0003' }] });
        expect(hypothesisMoveReply('H0007', 'keep', 200, { ok: true })).toEqual({ ok: true, done: 'kept', head: '', parent: '' });
        expect(hypothesisMoveReply('H0007', 'undo', 404, { code: 'move.none' })).toMatchObject({ ok: false, code: 'move.none' });
        expect(hypothesisMoveReply('H0007', 'undo', 409, { code: 'move.changed' })).toMatchObject({ ok: false, code: 'move.changed' });
        expect(hypothesisMoveReply('H0007', 'undo', 409, { code: 'hypothesis.decided' })).toMatchObject({ ok: false, code: 'hypothesis.decided' });
    });

    it('sends do: undo as the body says it', async () => {
        const calls: Array<{ url: string; init: RequestInit }> = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
            calls.push({ url, init });
            return { status: 200, ok: true, json: async () => ({ ok: true, head: HEAD, parent: PARENT }), headers: { get: () => null } } as unknown as Response;
        }));
        const r = await postHypothesisMove({ mode: 'device', base: BASE }, 'H0007', BODY);
        expect(r).toMatchObject({ ok: true, done: 'undone', head: HEAD });
        expect(calls[0]!.url).toContain(`${BASE}/device/hypothesis/H0007/move`);
        expect(JSON.parse(calls[0]!.init.body as string)).toEqual(BODY);
    });
});

describe('a move said by names', () => {
    const person = (id: string, refn: string, givenName: string, gender: 'male' | 'female'): Person =>
        ({ id, refn, firstName: givenName, lastName: 'Pálenský', gender, partnerships: [], parentIds: [], childIds: [] } as unknown as Person);
    const persons = Object.fromEntries([
        person('p1', 'P0001', 'Josef', 'male'), person('p2', 'P0002', 'Anna', 'female'), person('p12', 'P0012', 'Bořek', 'male'),
        person('p5', 'P0005', 'Jan', 'male'), person('p6', 'P0006', 'Marie', 'female'),
    ].map(p => [p.id, p])) as Record<PersonId, Person>;
    const partnerships = {
        f9: { id: 'f9', person1Id: 'p6', person2Id: 'p5', researchId: 'F0009', childIds: [] },
    } as unknown as Record<PartnershipId, Partnership>;

    it('the child and each family "father + mother" by the parents named, else by the family of the tree', () => {
        const n = childMoveNames('P0012', { from: 'F0003', to: 'F0009', fromParents: ['P0002', 'P0001'], toParents: [] }, { persons, partnerships });
        expect(n.child).toContain('Bořek');
        expect(n.from.indexOf('Josef')).toBeLessThan(n.from.indexOf('Anna'));
        expect(n.to.indexOf('Jan')).toBeLessThan(n.to.indexOf('Marie'));
        expect(childMoveNames('P0099', { from: 'F0003', to: 'F0008', fromParents: [], toParents: [] }, { persons, partnerships }))
            .toEqual({ child: '', from: '', to: '' });
    });
});

describe('the move line names the child after a colon (no declined name, 1219)', () => {
    it('cs, de and pl keep the name in its own form at the end', () => {
        for (const lang of ['cs', 'de', 'pl'] as const) {
            const c = getStringsForLang(lang).research.childMove;
            const what = c.what('Bětuše Okřínová', 'H0012', 'B');
            expect(what.endsWith(': Bětuše Okřínová'), `${lang}: ${what}`).toBe(true);
            expect(c.line('Bětuše Okřínová', 'F0003', 'B', 'F0009'), lang).not.toMatch(/ ho | ihn | go /);
        }
    });
});
