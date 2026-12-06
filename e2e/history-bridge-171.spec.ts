import { test, expect, Page } from '@playwright/test';
import {
    fakeBridge, fakeHistory171, historyGed, openResearch, poll, BRIDGE, LONG_REGION,
    HISTORY_MANAGER2_FEATURES, HISTORY_R1_FEATURES, FakeBridge, FakeHistory,
} from './research-bridge.js';

/**
 * The fake research bridge of the history manager 2 (spec 171 U4, research 1.42 "Odpověď výzkumu"): the tasks
 * of history in `GET /history` and in the queue, `POST /history/plan`, the tasks' states through `POST /queue/<T>`,
 * the bulk delete / hide / restore and the way of searching — answered as the research does, and nothing of it
 * from an older research (HISTORY_R1_FEATURES). Invented data (fakeHistory171).
 */

const LINKS = ['send', 'open', 'live', 'app', 'setup', 'experiment'];

async function setup(page: Page, opts: { history?: FakeHistory; features?: string[] } = {}):
    Promise<{ bridge: FakeBridge; history: FakeHistory }> {
    const history = opts.history ?? fakeHistory171();
    const ged = historyGed();
    const bridge = await fakeBridge(page, { features: opts.features ?? HISTORY_MANAGER2_FEATURES, history, treeGed: ged, links: LINKS });
    await openResearch(page, { ged });
    await poll(page);
    return { bridge, history };
}

type Reply = { status: number; body: Record<string, any> };

/** A request of the page to the bridge (as the app's would go). */
const ask = (page: Page, method: string, path: string, body?: unknown): Promise<Reply> => page.evaluate(async ({ url, method, body }) => {
    const res = await fetch(url, { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) });
    return { status: res.status, body: await res.json() };
}, { url: `${BRIDGE}${path}`, method, body });

const regionOf = async (page: Page, id: string) => (await ask(page, 'GET', '/history')).body.regions[id];
const placeOf = async (page: Page, key: string) => (await ask(page, 'GET', '/history')).body.places[key];

test.describe('History manager 2: the fake research bridge (spec 171)', () => {
    test('tasks on regions, places and the mapping; the queue says them with their history; the search settings', async ({ page }) => {
        await setup(page);
        const status = (await ask(page, 'GET', '/status')).body;
        expect(status.experiments).toMatchObject({ historyMode: 'auto', historyPlaces: false });
        expect(status.queue.map((q: { id: string }) => q.id)).toEqual(['T0201', 'T0202', 'T0203', 'T0204', 'T0207', 'T0208', 'T0210', 'T0211', 'T0209']);
        expect(status.queue[0]).toMatchObject({ id: 'T0201', state: 'next', pos: 1, history: { what: 'region', region: 'cz-silesia' } });
        expect(status.queue[3].history).toEqual({ what: 'gaps', region: 'cz-bohemia' });
        expect(status.queue[4].history).toEqual({ what: 'place', place: 'L0003', key: 'Kutná Hora' });
        expect(status.queue[6].history).toEqual({ what: 'places' });
        expect(status.queue[7]).toMatchObject({ id: 'T0211', state: 'parked' });
        expect(status.queue[8]).toMatchObject({ id: 'T0209', state: 'parked', until: '2027-01-15', reason: 'The archive is closed until January.' });
        const queue = (await ask(page, 'GET', '/queue?from=0&count=4')).body;
        expect(queue).toMatchObject({ total: 9, from: 0, next: 4 });
        expect(queue.items).toHaveLength(4);
        const h = (await ask(page, 'GET', '/history')).body;
        expect(h.state.mappingTask).toEqual({ id: 'T0210', state: 'open', pos: 7 });
        expect(h.regions['cz-moravia']).toMatchObject({ first: true, trees: 2, tasks: [{ id: 'T0202', own: 'next', pos: 2 }] });
        expect(h.regions['xx-belovrsko']).toMatchObject({ state: 'none', dropped: { id: 'T0190' } });
        expect(Array.from(h.regions[LONG_REGION].name.en as string).length).toBeGreaterThanOrEqual(28);
        expect(h.places['Hůrecko']).toMatchObject({ state: 'unlocated', id: 'L0005' });
        expect(h.places['Čapkov']).toMatchObject({ history: 'done', trees: 2 });
    });

    test('plan: kept or new, first, redo, refusals; queue states park / drop / wake / next', async ({ page }) => {
        const { history } = await setup(page);
        // A living task stays (planned: false) and goes first after the one at work.
        let r = await ask(page, 'POST', '/history/plan', { region: 'at-lower-austria', first: true });
        expect(r.status).toBe(200);
        expect(r.body).toMatchObject({ region: 'at-lower-austria', planned: false, task: { id: 'T0203', own: 'next', pos: 2, history: { what: 'region' } } });
        expect((await regionOf(page, 'at-lower-austria')).first).toBe(true);
        expect((await regionOf(page, 'cz-moravia')).tasks[0].pos).toBe(3);
        // Done: refused, with redo a new task.
        expect((await ask(page, 'POST', '/history/plan', { region: 'cz-bohemia' })).body.code).toBe('history.done');
        r = await ask(page, 'POST', '/history/plan', { region: 'cz-bohemia', redo: true });
        expect(r.body).toMatchObject({ planned: true, task: { id: 'T0901', state: 'next', pos: 8 } });
        // A person's drop ends with a plan.
        r = await ask(page, 'POST', '/history/plan', { region: 'xx-belovrsko' });
        expect(r.body.planned).toBe(true);
        expect((await regionOf(page, 'xx-belovrsko')).dropped).toBeUndefined();
        // A place without a region; a region where nobody lived (set by the test); the whole route refused.
        expect((await ask(page, 'POST', '/history/plan', { place: 'L0005' })).body.code).toBe('history.region');
        history.planRefuse = { 'cz-silesia': { status: 409, code: 'history.nobody' } };
        r = await ask(page, 'POST', '/history/plan', { region: 'cz-silesia', what: 'gaps' });
        expect([r.status, r.body.code]).toEqual([409, 'history.nobody']);
        history.writeReply = { plan: { status: 503, body: { error: 'busy', code: 'research.busy' } } };
        expect((await ask(page, 'POST', '/history/plan', { place: 'L0006' })).status).toBe(503);
        history.writeReply = undefined;
        expect(history.writes.plan).toHaveLength(7);

        // Set aside with a date and a reason, dropped (the region says it), woken, next.
        r = await ask(page, 'POST', '/queue/T0208', { do: 'park', until: '2027-02-01', reason: 'Later.' });
        expect(r.body).toMatchObject({ state: 'parked', task: { state: 'parked', until: '2027-02-01', reason: 'Later.' } });
        expect((await regionOf(page, LONG_REGION)).tasks[0]).toEqual({ id: 'T0208', what: 'region', state: 'parked', until: '2027-02-01', reason: 'Later.' });
        r = await ask(page, 'POST', '/queue/T0208', { do: 'drop' });
        expect(r.body).toMatchObject({ state: 'dropped', task: null });
        const dropped = await regionOf(page, LONG_REGION);
        expect([dropped.tasks, dropped.dropped?.id]).toEqual([undefined, 'T0208']);
        r = await ask(page, 'POST', '/queue/T0208', { do: 'wake' });
        expect(r.body).toMatchObject({ state: 'open', task: { id: 'T0208', state: 'next' } });
        expect((await regionOf(page, LONG_REGION)).dropped).toBeUndefined();
        expect((await ask(page, 'POST', '/queue/T0201', { do: 'park' })).body.code).toBe('queue.doing');
        r = await ask(page, 'POST', '/queue/T0207', { do: 'next' });
        expect(r.body).toMatchObject({ was: {}, task: { id: 'T0207', own: 'next', pos: 2 } });
        expect((await placeOf(page, 'Kutná Hora')).history).toBe('first');
        expect(history.queueWrites!.map(w => `${w.task} ${w.body.do}`)).toEqual(['T0208 park', 'T0208 drop', 'T0208 wake', 'T0201 park', 'T0207 next']);
    });

    test('bulk delete, restore and hide; the way of searching and the places by themselves', async ({ page }) => {
        const { history } = await setup(page);
        history.bulkRefuse = { E3: 'history.retracted' };
        let r = await ask(page, 'POST', '/history/delete', { events: ['E1', 'E3', 'E99'] });
        expect(r.body).toMatchObject({ done: ['E1'], refused: [{ event: 'E3', code: 'history.retracted' }, { event: 'E99', code: 'history.event' }] });
        expect(r.body.head).toBe(r.body.parent);
        // A place: its own history and the tree's local events there, never a region's.
        r = await ask(page, 'POST', '/history/delete', { place: 'L0001' });
        expect(r.body.done.sort()).toEqual(['E4', 'E5']);
        expect(r.body.head).not.toBe(r.body.parent);
        r = await ask(page, 'POST', '/history/delete', { region: 'cz-bohemia' });
        expect(r.body.done).toEqual(['E2']);
        r = await ask(page, 'POST', '/history/delete', { all: true, do: 'restore' });
        expect(r.body.done.sort()).toEqual(['E1', 'E2', 'E4', 'E5', 'E8', 'E9']);
        expect(r.body.deleted).toEqual([]);
        expect((await ask(page, 'POST', '/history/delete', { events: Array.from({ length: 501 }, (_, i) => `E${i}`) })).status).toBe(400);
        r = await ask(page, 'POST', '/history/hide', { events: ['E1', 'E5'], tree: true });
        expect(r.body).toMatchObject({ done: ['E1', 'E5'], refused: [] });
        expect(r.body.hidden.filter((x: { tree?: boolean }) => x.tree).map((x: { event: string }) => x.event)).toEqual(['E1', 'E5']);
        r = await ask(page, 'POST', '/history/hide', { events: ['E1'], tree: true, do: 'show' });
        expect(r.body.hidden.filter((x: { tree?: boolean }) => x.tree).map((x: { event: string }) => x.event)).toEqual(['E5']);

        r = await ask(page, 'POST', '/experiments', { historyMode: 'planned' });
        expect(r.body.experiments).toEqual({ historyMode: 'planned' });
        r = await ask(page, 'POST', '/experiments', { historyPlaces: true });
        expect(r.body.experiments).toEqual({ historyPlaces: true });
        expect((await ask(page, 'GET', '/status')).body.experiments).toMatchObject({ historyMode: 'planned', historyPlaces: true, history: true });
        history.placeHistoryOff = true;
        r = await ask(page, 'POST', '/experiments', { historyPlaces: true });
        expect([r.status, r.body.code]).toEqual([409, 'history.off']);
        expect(history.offs).toEqual([{ historyMode: 'planned' }, { historyPlaces: true }, { historyPlaces: true }]);
    });

    test('history.place.direct of a research with tasks: the place planned first and searched again (no terminal)', async ({ page }) => {
        await setup(page, { features: [...HISTORY_MANAGER2_FEATURES, 'history.place.direct'] });
        const r = await ask(page, 'POST', '/history/place', { place: 'L0001' });
        expect(r.status).toBe(200);
        expect(r.body).toMatchObject({ place: 'L0001', planned: true, task: { own: 'next', pos: 2, history: { what: 'place', place: 'L0001', key: 'Čapkov' } } });
        expect((await placeOf(page, 'Čapkov')).history).toBe('first');
    });

    test('an older research: none of it (no queue, no settings, plan unknown, bulk refused)', async ({ page }) => {
        await setup(page, { features: HISTORY_R1_FEATURES });
        const status = (await ask(page, 'GET', '/status')).body;
        expect(status.queue).toBeUndefined();
        expect(status.experiments.historyMode).toBeUndefined();
        expect((await ask(page, 'POST', '/history/plan', { region: 'cz-moravia' })).status).toBe(404);
        expect((await ask(page, 'POST', '/history/delete', { events: ['E1'] })).status).toBe(400);
        expect((await ask(page, 'POST', '/history/hide', { events: ['E1'], tree: true })).status).toBe(400);
        expect((await ask(page, 'POST', '/experiments', { historyMode: 'planned' })).status).toBe(400);
    });
});
