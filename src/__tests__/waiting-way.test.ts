/**
 * Every kind of Awaiting action has its way (B091): what can be done in the
 * app is done in it, the rest leads to exactly that item in the research, and
 * where nothing leads there is no button. Never the research's own menu
 * (`open`). The kinds come from the map itself (exhaustive by its type), so a
 * new kind is held to the same without a change here.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RESEARCH_LINK_ACTIONS, researchLinkMark, researchSchemeUrl, type LiveWaiting, type ResearchLinkAction } from '../research-link.js';
import type { DecideMode } from '../research-decide.js';
import { WAITING_WAYS, isWaitingLink, waitingWay, type WaitingKind, type WaitingWayContext } from '../waiting-way.js';

const TREE = '0d4c2f7e-6b1a-4c58-9e2d-3f7a8b9c0d1e';
const KINDS = Object.keys(WAITING_WAYS) as WaitingKind[];

/** An item of a kind as the research says it, with all that its link needs. */
function item(kind: WaitingKind): LiveWaiting {
    const id = kind === 'conflict' ? 'X0007' : kind === 'hypothesis' || kind === 'move' || kind === 'moved' ? 'H0031' : 'T0012';
    return {
        id, what: 'x', on: '', at: '', ...(kind === 'none' ? {} : { kind }), person: 'P0003', host: 'archive.example.org', house: 'A0004',
        ...(kind === 'conflict' ? { conflict: { fact: 'BIRT', take: true, values: { user: '1901', research: '1902' } } } : {}),
    } as unknown as LiveWaiting;
}

interface Place { name: string; links: 'all' | 'open' | 'none'; app: boolean; mode: DecideMode }
const PLACES: Place[] = [
    { name: 'paired', links: 'all', app: true, mode: 'here' },
    { name: 'not paired', links: 'all', app: true, mode: 'pair' },
    { name: 'phone', links: 'none', app: true, mode: 'device' },
    { name: 'no bridge', links: 'all', app: false, mode: 'link' },
    { name: 'older research', links: 'open', app: false, mode: 'none' },
    { name: 'nothing', links: 'none', app: false, mode: 'none' },
];
const ctx = (p: Place): WaitingWayContext => ({
    link: (a: ResearchLinkAction) => p.links === 'all' || (p.links === 'open' && a === 'open'),
    story: () => p.app, house: () => p.app, places: () => p.app, row: () => p.app, card: () => p.app, decide: () => p.mode,
});

describe('the way of every kind of Awaiting action', () => {
    for (const kind of KINDS) {
        it(`${kind}: in the app or to the item itself, never the research's menu`, () => {
            const w = item(kind);
            for (const p of PLACES) {
                const way = waitingWay(w, ctx(p));
                if (!isWaitingLink(way)) continue;
                expect(way.link, p.name).not.toBe('open');
                expect(RESEARCH_LINK_ACTIONS).toContain(way.link);
                const url = researchSchemeUrl(way.link, { tree: TREE, ...way.params });
                expect(url, p.name).toBeTruthy();
                // The link names the item (its task, conflict, hypothesis, person, house or archive).
                expect([w.id, w.person, w.house, w.host].some(x => !!x && url!.includes(x)), `${p.name}: ${url}`).toBe(true);
                // It opens the research's terminal and carries its mark.
                expect(researchLinkMark(way.link, way.params), p.name).toBe('terminal');
            }
            // A research that knows no link to the item, and nothing in the app: no button.
            expect(waitingWay(w, ctx(PLACES[4]))).toBeNull();
            expect(waitingWay(w, ctx(PLACES[5]))).toBeNull();
        });
    }

    it('what the app can do is done in it: a link only without the bridge', () => {
        const inApp: WaitingKind[] = ['story', 'houseStory', 'place', 'branch', 'aside', 'import', 'deleted', 'missing', 'move', 'moved', 'hypothesis', 'conflict'];
        for (const kind of inApp) for (const p of PLACES.slice(0, 3)) expect(isWaitingLink(waitingWay(item(kind), ctx(p))) || waitingWay(item(kind), ctx(p)) === null, `${kind}, ${p.name}`).toBe(false);
    });

    it('a conflict is decided in its row; without the bridge by the link with do=decide', () => {
        for (const p of PLACES.slice(0, 3)) expect(waitingWay(item('conflict'), ctx(p))).toBe('choice');
        expect(waitingWay(item('conflict'), ctx(PLACES[3]))).toEqual({ link: 'conflict', params: { conflict: 'X0007', conflictDo: 'decide' } });
    });

    it('no source of the app launches the plain open link for an item', () => {
        const dir = fileURLToPath(new URL('../ui/', import.meta.url));
        const waiting = readdirSync(dir).filter(f => /^(waiting-|story-compare-ui|hypothesis-waiting-ui)/.test(f));
        expect(waiting.length).toBeGreaterThan(5);
        for (const f of waiting) expect(readFileSync(dir + f, 'utf8'), f).not.toMatch(/activeResearchLink\('open'/);
    });
});
