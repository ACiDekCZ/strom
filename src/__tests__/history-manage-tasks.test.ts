/**
 * History manager 2 (spec 171 U4), the pure model: the gates of the new actions (a device: planning and the
 * research's settings only on the computer), a row's task by its state, the state of a place's own history and its
 * filter, the groups of a place's detail by origin, the header's summary of the tasks and the way of searching —
 * and a research without the new features stays as it was. Fictional data (Lhota, Horní Kounice, Bohemia).
 */

import { describe, it, expect, afterEach } from 'vitest';
import {
    manageCan, manageOnComputerOnly, manageRowTask, manageTaskActions, manageQueueSummary, parkUntil, planSessions, tasksAtWork,
    regionGroups, placeGroups, placeHistState, placeHistCounts, filterPlaceRows, manageHeader, detailOwner, detailEvents,
    siteKey, siteGroups, siteHead, detailFacets, filterDetailEvents, emptyDetailFilter, detailFilterActive, originKey,
    type ManageEnv, type ManageNames,
} from '../history-manage.js';
import type { HistoryPayload, HistoryEvent, HistoryRegion, HistoryPlace, HistoryTask } from '../history.js';
import { setResearchDeviceState } from '../research-link.js';
import { getStringsForLang, type Language } from '../strings.js';

const OLD = ['history.events', 'history.hide', 'history.regions', 'history.first', 'history.hide.all',
    'history.skip', 'history.delete', 'history.map', 'history.place'];
const NEW = [...OLD, 'history.tasks', 'history.plan', 'history.drop.keep', 'history.delete.bulk', 'history.hide.bulk',
    'experiments.historyMode', 'experiments.historyPlaces.on', 'queue.next', 'queue.state'];

function env(o: Partial<ManageEnv> = {}): ManageEnv {
    return {
        lang: 'en', features: NEW, bridgeUp: true, queue: [], treeState: 'research', searchOn: true,
        formatDate: iso => iso.slice(0, 10), formatTime: iso => iso.slice(11, 16), ...o,
    };
}
const names: ManageNames = { place: k => k.replace(/^./, c => c.toUpperCase()), person: () => '' };

function ev(id: string, o: Partial<HistoryEvent> = {}): HistoryEvent {
    return { id, from: 1866, kind: 'war', scope: 'region', region: { id: 'bohemia', name: { en: 'Bohemia' } }, text: { en: `Event ${id}` }, ...o };
}
function region(id: string, o: Partial<HistoryRegion> = {}): HistoryRegion {
    return { id, name: { en: id[0].toUpperCase() + id.slice(1) }, state: 'queued', ...o };
}
function place(o: Partial<HistoryPlace> = {}): HistoryPlace {
    return { events: [], id: 'L0001', regions: [{ id: 'bohemia' }], persons: 3, ...o };
}
function task(id: string, o: Partial<HistoryTask> = {}): HistoryTask {
    return { id, what: 'region', state: 'open', ...o };
}
function payload(o: Partial<HistoryPayload> = {}): HistoryPayload {
    return { state: { on: true, search: 'running', pending: 0 }, events: [], places: {}, hidden: [], regions: {}, cachedAt: '2026-12-06T07:10:00Z', ...o };
}

afterEach(() => setResearchDeviceState(null));

const onDevice = (): void => setResearchDeviceState({ origin: 'http://192.168.1.20:47800', trees: ['t'], computer: 'Desk', actions: [] });

describe('gates of the new actions (§0, §7)', () => {
    it('each needs its feature; the bridge for writes, the tasks also from the copy', () => {
        expect(manageCan({ features: OLD, bridgeUp: true }, 'tasks')).toBe(false);
        expect(manageCan({ features: OLD, bridgeUp: true }, 'plan')).toBe(false);
        expect(manageCan({ features: OLD, bridgeUp: true }, 'deleteBulk')).toBe(false);
        expect(manageCan({ features: NEW, bridgeUp: false }, 'tasks')).toBe(true);
        for (const a of ['plan', 'taskOrder', 'taskPark', 'taskWake', 'taskDrop', 'deleteBulk', 'hideBulk', 'mode', 'placesSelf'] as const) {
            expect(manageCan({ features: NEW, bridgeUp: true }, a), a).toBe(true);
            expect(manageCan({ features: NEW, bridgeUp: false }, a), a).toBe(false);
        }
        // Cancelling keeps the dropped task only with history.drop.keep.
        expect(manageCan({ features: NEW.filter(f => f !== 'history.drop.keep'), bridgeUp: true }, 'taskDrop')).toBe(false);
        expect(manageCan({ features: NEW.filter(f => f !== 'queue.next'), bridgeUp: true }, 'taskOrder')).toBe(false);
    });

    it('a device: planning and the settings only on the computer (said, not drawn); deleting, hiding and the order stay', () => {
        onDevice();
        for (const a of ['plan', 'mode', 'placesSelf'] as const) {
            expect(manageCan({ features: NEW, bridgeUp: true }, a), a).toBe(false);
            expect(manageOnComputerOnly({ features: NEW, bridgeUp: true }, a), a).toBe(true);
        }
        for (const a of ['taskOrder', 'taskPark', 'taskWake', 'taskDrop', 'deleteBulk', 'hideBulk', 'hide', 'delete'] as const) {
            expect(manageCan({ features: NEW, bridgeUp: true }, a), a).toBe(true);
        }
        setResearchDeviceState(null);
        expect(manageOnComputerOnly({ features: NEW, bridgeUp: true }, 'plan')).toBe(false);
        expect(manageOnComputerOnly({ features: OLD, bridgeUp: true }, 'plan')).toBe(false);
    });
});

describe('a row\'s task (§3, §4)', () => {
    it('says the state: up with its place, next session, first, searching, parked with or without a date, waiting', () => {
        const e = env();
        expect(manageRowTask([task('T0412', { pos: 37 })], e)).toMatchObject({ glyph: '–', tone: 'light', state: 'Up · 37th in line', more: 0, last: false });
        expect(manageRowTask([task('T0412', { pos: 1 })], e)?.state).toBe('Up · next session');
        expect(manageRowTask([task('T0412', { pos: 3, own: 'next' })], e)).toMatchObject({ glyph: '↑', tone: 'primary', state: 'First' });
        expect(manageRowTask([task('T0412', { state: 'doing' })], e)).toMatchObject({ glyph: '●', tone: 'primary', state: 'Searching' });
        expect(manageRowTask([task('T0412', { state: 'parked', until: '2026-12-13' })], e)).toMatchObject({ glyph: '‖', tone: 'accent', state: 'Parked until 2026-12-13' });
        expect(manageRowTask([task('T0412', { state: 'parked' })], e)?.state).toBe('Parked');
        expect(manageRowTask([task('T0412', { state: 'waiting' })], e)?.state).toBe('Waiting');
        const two = manageRowTask([task('T0412', { state: 'doing' }), task('T0588', { what: 'gaps', pos: 4 })], e)!;
        expect([two.main.id, two.more, two.moreWhat]).toEqual(['T0412', 1, ['gaps']]);
    });

    it('cs, de and pl say it in their words', () => {
        expect(manageRowTask([task('T1', { pos: 37 })], env({ lang: 'cs' }))?.state).toBe('Na řadě · 37. v pořadí');
        expect(manageRowTask([task('T1', { state: 'parked', until: '2026-12-13' })], env({ lang: 'de' }))?.state).toBe('Zurückgestellt bis 2026-12-13');
        expect(manageRowTask([task('T1', { pos: 1 })], env({ lang: 'pl' }))?.state).toBe('W kolejce · następna sesja');
    });

    it('from the copy without the bridge: "last known"; without history.tasks: none', () => {
        expect(manageRowTask([task('T1', { pos: 2 })], env({ bridgeUp: false }))?.last).toBe(true);
        expect(manageRowTask([task('T1', { pos: 2 })], env({ features: OLD }))).toBeNull();
        expect(manageRowTask([], env())).toBeNull();
    });

    it('the actions by the task\'s state (the table of §4)', () => {
        const e = env();
        expect(manageTaskActions(task('T1'), e)).toEqual(['taskNext', 'taskPark', 'taskCancel']);
        expect(manageTaskActions(task('T1', { own: 'next' }), e)).toEqual(['taskDefault', 'taskPark', 'taskCancel']);
        expect(manageTaskActions(task('T1', { state: 'parked' }), e)).toEqual(['taskWake', 'taskCancel']);
        expect(manageTaskActions(task('T1', { state: 'doing' }), e)).toEqual([]);
        expect(manageTaskActions(task('T1', { state: 'waiting' }), e)).toEqual([]);
        expect(manageTaskActions(task('T1'), env({ bridgeUp: false }))).toEqual([]);
    });

    it('park dates by the local calendar, a week and a month on; sessions from the place in the queue', () => {
        expect(parkUntil(new Date(2026, 11, 6, 10, 30), 7)).toBe('2026-12-13');
        expect(parkUntil(new Date(2026, 11, 6, 23, 59), 30)).toBe('2027-01-05');
        expect(planSessions(12)).toBe(12);
        expect(planSessions(undefined)).toBeNull();
        expect(planSessions(0)).toBeNull();
    });

    it('"Plan first" behind a task at work: the next session, as the menu promises (the one at work is not waited for)', () => {
        // pos 2 right behind the running one (pos 1): no "in about 2 sessions"
        expect(planSessions(2, tasksAtWork([{ task: 'T0001' }]))).toBe(1);
        expect(planSessions(5, tasksAtWork([{ task: 'T0001' }, { task: 'T0001' }, { task: 'T0002' }]))).toBe(3);
        expect(planSessions(1, 1)).toBe(1);
        expect(planSessions(undefined, 1)).toBeNull();
        expect(tasksAtWork(undefined)).toBe(0);
        const next: Record<Language, string> = { cs: 'při nejbližším sezení', en: 'at the next session', de: 'in der nächsten Sitzung', pl: 'przy najbliższej sesji' };
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            const h = getStringsForLang(lang).history;
            for (const toast of [h.toastPlannedRegion('Lhota', 'T0004', 1), h.toastPlannedPlace('Lhota', 'T0004', 1)]) {
                expect(toast).toContain(next[lang]);
                expect(toast).not.toMatch(/\b1\b/);
            }
            // the menu's hint says the same session
            expect(h.planFirstHint).toContain({ cs: 'nejbližším sezení', en: 'next research session', de: 'nächsten Sitzung', pl: 'najbliższej sesji' }[lang]);
            expect(h.toastPlannedRegion('Lhota', 'T0004', 3)).toMatch(/3/);
        }
    });
});

describe('regions with tasks (§3, §4)', () => {
    it('the region\'s own task sets the state; a done region\'s filling is the second line; a dropped one offers Plan', () => {
        const p = payload({
            regions: {
                bohemia: region('bohemia', { state: 'queued', order: 2, tasks: [task('T0412', { pos: 37 })] }),
                moravia: region('moravia', { state: 'done', at: '2026-11-02T10:00:00Z', gaps: [{ from: 1700, to: 1750 }], fill: 'queued', tasks: [task('T0588', { what: 'gaps', pos: 2 })] }),
                silesia: region('silesia', { state: 'none', dropped: { id: 'T0300', at: '2026-12-01T08:00:00Z' } }),
            },
        });
        const rows = regionGroups(p, env(), names).flatMap(g => g.rows);
        const bohemia = rows.find(r => r.key === 'bohemia')!;
        expect([bohemia.state, bohemia.task?.main.id]).toEqual(['Up · 37th in line', 'T0412']);
        expect(bohemia.actions).toEqual(expect.arrayContaining(['taskNext', 'taskPark', 'taskCancel', 'skip']));
        expect(bohemia.actions).not.toContain('first');
        const moravia = rows.find(r => r.key === 'moravia')!;
        expect(moravia.taskLine).toBe('filling years · T0588 · up · 2nd in line');
        expect(moravia.state).toMatch(/^Done/);
        const silesia = rows.find(r => r.key === 'silesia')!;
        expect([silesia.state, silesia.tone, silesia.dropped?.id]).toEqual(['Task cancelled', 'faint', 'T0300']);
        expect(silesia.actions.slice(0, 2)).toEqual(['plan', 'planFirst']);
    });

    it('no planning in an archive or with the regions switched off; delete all only with events', () => {
        const p = payload({ regions: { bohemia: region('bohemia', { state: 'none' }) }, events: [ev('a')] });
        expect(regionGroups(p, env(), names).flatMap(g => g.rows)[0].actions).toEqual(expect.arrayContaining(['plan', 'planFirst', 'deleteAll']));
        expect(regionGroups(p, env({ treeState: 'archive' }), names).flatMap(g => g.rows)[0].actions).not.toContain('plan');
        expect(regionGroups(p, env({ searchOn: false }), names).flatMap(g => g.rows)[0].actions).not.toContain('plan');
        onDevice();
        const dev = regionGroups(p, env(), names).flatMap(g => g.rows)[0];
        expect(dev.actions).not.toContain('plan');
        // A device says planning is the computer's (the ⋯ has the sentence); not in an archive, not done.
        expect(dev.planOnComputer).toBe(true);
        expect(regionGroups(p, env({ treeState: 'archive' }), names).flatMap(g => g.rows)[0].planOnComputer).toBeFalsy();
        const done = payload({ regions: { bohemia: region('bohemia', { state: 'done', at: '2026-11-02T10:00:00Z' }) } });
        expect(regionGroups(done, env(), names).flatMap(g => g.rows)[0].planOnComputer).toBeFalsy();
    });

    it('a place\'s own history under Without region opens the place\'s detail', () => {
        const p = payload({ events: [ev('p1', { scope: 'place', place: { key: 'lhota' }, region: undefined })], places: { lhota: place({ events: ['p1'], history: 'done' }) } });
        const row = regionGroups(p, env(), names).flatMap(g => g.rows).find(r => r.key === 'place:lhota')!;
        expect(row.site).toBe('site:lhota');
    });
});

describe('places: the state of their own history (§6)', () => {
    const p = (): HistoryPayload => payload({
        regions: { bohemia: region('bohemia', { state: 'done' }) },
        events: [ev('p1', { scope: 'place', place: { key: 'hotova' }, region: undefined })],
        places: {
            nova: place({ id: 'L1', persons: 9 }),
            hotova: place({ id: 'L2', persons: 8, history: 'done', events: ['p1'] }),
            fronta: place({ id: 'L3', persons: 7, tasks: [task('T0601', { what: 'place', pos: 5 })] }),
            prvni: place({ id: 'L4', persons: 6, tasks: [task('T0602', { what: 'place', pos: 1, own: 'next' })] }),
            bezi: place({ id: 'L5', persons: 5, tasks: [task('T0603', { what: 'place', state: 'doing' })] }),
            zrusena: place({ id: 'L6', persons: 4, dropped: { id: 'T0500', at: '2026-12-01T08:00:00Z' } }),
            odlozena: place({ id: 'L7', persons: 3, tasks: [task('T0604', { what: 'place', state: 'parked', until: '2026-12-20' })] }),
            daleko: place({ id: 'L8', persons: 2, state: 'unlocated', regions: undefined, why: 'not found' }),
        },
    });
    const all = (e = env()) => placeGroups(p(), e, names).find(g => g.key === 'all')!.rows;

    it('each row says its state; the rows open the detail; the own history is its own line', () => {
        const by = new Map(all().map(r => [r.key, r]));
        expect([...by.values()].every(r => r.open)).toBe(true);
        expect([...by.entries()].map(([k, r]) => [k, r.hist])).toEqual([
            ['nova', 'none'], ['hotova', 'done'], ['fronta', 'planned'], ['prvni', 'first'], ['bezi', 'running'],
            ['zrusena', 'dropped'], ['odlozena', 'planned'], ['daleko', 'unlocated'],
        ]);
        expect(by.get('nova')!.histText).toBe('Local history: not looked for');
        expect(by.get('hotova')!.histText).toBe('Local history: done · 1');
        expect(by.get('hotova')!.state).not.toContain('Local history');
        expect(by.get('fronta')!.histText).toBe('Local history: up · 5th in line');
        expect(by.get('fronta')!.task?.main.id).toBe('T0601');
        expect(by.get('odlozena')!.histText).toBe('Local history: parked until 2026-12-20');
        expect(by.get('zrusena')!.histText).toBe('Local history: task cancelled');
        expect(by.get('zrusena')!.dropped?.id).toBe('T0500');
        expect(by.get('daleko')!.histText).toBe('Local history: once mapped to a region');
    });

    it('Plan where nothing is planned (also after a cancelled task); on a device the sentence instead; never once unlocated', () => {
        const plan = all().filter(r => r.plan).map(r => r.key);
        expect(plan).toEqual(['nova', 'zrusena']);
        expect(all().find(r => r.key === 'nova')!.actions.slice(0, 2)).toEqual(['plan', 'planFirst']);
        expect(all().find(r => r.key === 'fronta')!.actions).toEqual(expect.arrayContaining(['taskNext', 'taskPark', 'taskCancel']));
        expect(all().some(r => r.actions.includes('placeFind'))).toBe(false);
        onDevice();
        const dev = all();
        expect(dev.filter(r => r.plan)).toEqual([]);
        expect(dev.filter(r => r.planOnComputer).map(r => r.key)).toEqual(['nova', 'zrusena']);
    });

    it('the filter "Local history": not looked for, planned, done — with counts', () => {
        const rows = all();
        expect(placeHistCounts(rows)).toEqual({ none: 3, planned: 4, done: 1 });
        expect(filterPlaceRows(rows, 'planned').map(r => r.key)).toEqual(['fronta', 'prvni', 'bezi', 'odlozena']);
        expect(filterPlaceRows(rows, 'done').map(r => r.key)).toEqual(['hotova']);
        expect(filterPlaceRows(rows, 'all')).toHaveLength(8);
    });

    it('the place\'s own state from its task first, then the research\'s word', () => {
        expect(placeHistState(place({ history: 'done' }), task('T1', { what: 'place', state: 'doing' }))).toBe('running');
        expect(placeHistState(place({ history: 'empty' }), undefined)).toBe('empty');
        expect(placeHistState(place({ regions: [] }), undefined)).toBe('unlocated');
        expect(placeHistState(place({ redo: true }), undefined)).toBe('unlocated');
    });

    it('an older research: no task, no own line, no Plan; the state as before, Find local history as before', () => {
        const rows = all(env({ features: OLD }));
        expect(rows.every(r => !r.task && r.histText === '' && !r.plan && !r.planOnComputer)).toBe(true);
        expect(rows.find(r => r.key === 'hotova')!.state).toBe('Local history: done · 1');
        expect(rows.find(r => r.key === 'nova')!.actions).toContain('placeFind');
    });
});

describe('a place\'s detail (§1)', () => {
    const p = (): HistoryPayload => payload({
        regions: { bohemia: region('bohemia', { state: 'done' }), cs: region('cs', { state: 'done', name: { en: 'Czechoslovakia' } }), austria: region('austria', { state: 'done' }) },
        events: [
            ev('r1', { from: 1900 }),
            ev('c1', { from: 1925, region: { id: 'cs', name: { en: 'Czechoslovakia' } } }),
            ev('c2', { from: 1919, kind: 'disaster', region: { id: 'cs', name: { en: 'Czechoslovakia' } } }),
            ev('p1', { from: 1850, scope: 'place', place: { key: 'lhota' }, region: undefined }),
            ev('l1', { from: 1880, scope: 'local', region: undefined }),
            ev('x1', { from: 1700, region: { id: 'austria' } }),
        ],
        places: {
            lhota: place({
                events: ['r1', 'c1', 'c2', 'p1', 'l1'], area: { en: 'parish Lhota, up to ~10 km' },
                regions: [{ id: 'bohemia', to: 1918 }, { id: 'cs', from: 1918, to: 1938 }, { id: 'austria' }],
            }),
        },
    });

    it('takes every event of the place by `site:`, each with its origin', () => {
        expect(siteKey('lhota')).toBe('site:lhota');
        expect(detailOwner('site:lhota')).toEqual({ kind: 'site', id: 'lhota' });
        expect(detailOwner('place:lhota')).toEqual({ kind: 'place', id: 'lhota' });
        const rows = detailEvents(p(), env(), names, 'site:lhota');
        expect(rows.map(r => [r.ev.id, r.origin, r.regionId ?? null])).toEqual([
            ['p1', 'place', null], ['l1', 'local', null], ['r1', 'region', 'bohemia'], ['c2', 'region', 'cs'], ['c1', 'region', 'cs'],
        ]);
    });

    it('groups ▲ own history → ◇ regions in the place\'s order with their years → ■ records; an empty group is left out', () => {
        const groups = siteGroups(p(), env(), names, 'site:lhota');
        expect(groups.map(g => [g.key, g.title, g.note, g.rows.map(r => r.ev.id)])).toEqual([
            ['place', 'Local history and surroundings · 1', 'Lhota and surroundings: parish Lhota, up to ~10 km', ['p1']],
            ['region:bohemia', 'History of the region Bohemia · 1', 'Lhota belongs to the region until 1918', ['r1']],
            ['region:cs', 'History of the region Czechoslovakia · 2', 'Lhota belongs to the region 1918–1938', ['c2', 'c1']],
            ['local', "From the research's records · 1", "local findings from the research's records at Lhota", ['l1']],
        ]);
        expect(groups.find(g => g.key === 'region:cs')!.regionId).toBe('cs');
        const cs = siteGroups(p(), env({ lang: 'cs' }), names, 'site:lhota');
        expect(cs.map(g => g.title)).toEqual(['Dějiny místa a okolí · 1', 'Dějiny regionu Bohemia · 1', 'Dějiny regionu Czechoslovakia · 2', 'Z pramenů výzkumu · 1']);
        // Filtered rows: only the groups that keep an event.
        const kept = filterDetailEvents(detailEvents(p(), env(), names, 'site:lhota'), { ...emptyDetailFilter(), kinds: ['disaster'] });
        expect(siteGroups(p(), env(), names, 'site:lhota', kept).map(g => g.key)).toEqual(['region:cs']);
    });

    it('the filter "Origin": counts in the groups\' order, and narrows the events', () => {
        const rows = detailEvents(p(), env(), names, 'site:lhota');
        const f = emptyDetailFilter();
        const site = { p: p(), key: 'lhota', lang: 'en' as const };
        expect(detailFacets(rows, f, 'origin', names, site).map(x => [x.key, x.label, x.count])).toEqual([
            ['place', 'local history and surroundings', 1], ['region:bohemia', 'region Bohemia', 1], ['region:cs', 'region Czechoslovakia', 2],
            ['local', "from the research's records", 1],
        ]);
        const only = { ...f, origins: ['region:cs'] };
        expect(detailFilterActive(only)).toBe(true);
        expect(filterDetailEvents(rows, only).map(r => originKey(r))).toEqual(['region:cs', 'region:cs']);
        // Its own select counts without its own choice.
        expect(detailFacets(rows, only, 'origin', names, site).find(x => x.key === 'place')!.count).toBe(1);
    });
    it('the head: the regions with years, people and events; the state of its own history; an older research without it', () => {
        const head = siteHead(p(), env(), names, 'site:lhota');
        expect(head.name).toBe('Lhota');
        expect(head.events).toBe(5);
        expect(head.meta).toContain('3 people · 5 events');
        expect(head.meta).toContain('Bohemia');
        expect(head.own).toBe('Local history and surroundings: not looked for');
        expect(head.area).toBe('parish Lhota, up to ~10 km');
        const done = p();
        done.places.lhota = { ...done.places.lhota, history: 'done', at: '2026-12-03T10:00:00Z' };
        expect(siteHead(done, env(), names, 'site:lhota').own).toBe('Local history and surroundings: done 2026-12-03');
        const planned = p();
        planned.places.lhota = { ...planned.places.lhota, tasks: [task('T1', { what: 'place', state: 'doing', pos: 1 })] };
        expect(siteHead(planned, env(), names, 'site:lhota').own).toBe('Local history and surroundings: searching');
        // Without history.tasks the task is not read; the research's word stays.
        expect(siteHead(planned, env({ features: OLD }), names, 'site:lhota').own).toBe('Local history and surroundings: not looked for');
        expect(siteHead(p(), env({ lang: 'cs' }), names, 'site:lhota').own).toBe('Dějiny místa a okolí: nehledané');
        // An older research (no regions): the place's events only, no own line.
        const old = payload({ events: [ev('l1', { scope: 'local', region: undefined })], places: { lhota: place({ events: ['l1', 'gone'], regions: undefined }) } });
        delete (old as { regions?: unknown }).regions;
        expect(siteHead(old, env({ features: OLD }), names, 'lhota')).toMatchObject({ name: 'Lhota', own: '', events: 1 });
        // An unknown place: its name only.
        expect(siteHead(p(), env(), names, 'site:nowhere')).toEqual({ name: 'Nowhere', meta: '', own: '', area: '', events: 0 });
    });
});

describe('the header (§3, §5, §8)', () => {
    const p = (): HistoryPayload => payload({
        regions: {
            bohemia: region('bohemia', { state: 'running', tasks: [task('T0412', { state: 'doing' })] }),
            moravia: region('moravia', { state: 'queued', tasks: [task('T0413', { pos: 2 }), task('T0414', { what: 'kinds', pos: 3 })] }),
        },
        places: { lhota: place({ tasks: [task('T0601', { what: 'place', pos: 4 })] }) },
        state: { on: true, search: 'running', pending: 0, mappingTask: { id: 'T0700', state: 'open', pos: 5 } },
    });

    it('sums the tasks of the regions, the places and the mapping; "last known" from the copy', () => {
        expect(manageQueueSummary(p(), env())).toBe('5 history tasks queued · 1 running');
        expect(manageHeader(p(), env()).queueSummary).toBe('5 history tasks queued · 1 running');
        expect(manageHeader(p(), env({ bridgeUp: false })).queueSummary).toBe('Last known: 5 history tasks queued · 1 running');
        expect(manageQueueSummary(p(), env({ lang: 'cs', bridgeUp: false }))).toBe('Ve frontě bylo naposledy 5 úkolů dějin · 1 běžel');
        expect(manageQueueSummary(payload(), env())).toBe('');
    });

    it('the way of searching and the local history by itself: known, changeable only on the computer', () => {
        const h = manageHeader(p(), env({ mode: 'planned', placesSelf: false, pace: 'sometimes' }));
        expect([h.mode, h.modeEdit, h.placesSelf, h.placesSelfEdit]).toEqual(['planned', true, false, true]);
        expect(h.text).toBe('The research looks only for the history planned here; now for the region Bohemia.');
        expect(h.pace).toMatch(/^Planned history tasks take their place in the queue by the frequency: about every 5th/);
        onDevice();
        const d = manageHeader(p(), env({ mode: 'auto', placesSelf: true }));
        expect([d.mode, d.modeEdit, d.placesSelf, d.placesSelfEdit]).toEqual(['auto', false, true, false]);
        expect(d.text).toMatch(/^The research is searching|Bohemia/);
    });

    it('an archive says what it allows; a research waiting for its agent: planning later', () => {
        expect(manageHeader(p(), env({ treeState: 'archive' })).text).toBe('The research is an archive: history is neither searched nor planned in it. Hiding and deleting work.');
        expect(manageHeader(payload({ state: { on: true, search: 'waiting', why: 'no agent' } }), env()).text).toMatch(/Planning works once the agent is connected\.$/);
    });

    it('an older research: no summary, no way of searching, the sentences as before', () => {
        const h = manageHeader(p(), env({ features: OLD, mode: 'planned', placesSelf: true }));
        expect([h.queueSummary, h.mode, h.modeEdit, h.placesSelf, h.placesSelfEdit]).toEqual(['', null, false, null, false]);
        expect(h.text).not.toMatch(/planned here/);
        expect(manageHeader(p(), env({ features: OLD, treeState: 'archive' })).text).not.toMatch(/archive/);
    });
});

describe('the words of the manager agree with the code and the menu (drobnosti 1207)', () => {
    it('cancelling a task quotes the region menu\'s item word for word', () => {
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            const h = getStringsForLang(lang).history;
            expect(h.cancelTaskNot).toContain(h.skipRegionMenu);
        }
    });

    it('the places\' own history says what the research picks: a location, 3 in progress, a cancelled task skipped', () => {
        const words: Record<Language, string[]> = {
            cs: ['s polohou', 'nejvýš 3 rozpracovaná', 'zrušeným úkolem'],
            en: ['a location', '3 in progress', 'task was cancelled'],
            de: ['Position', '3 zugleich in Arbeit', 'abgebrochener Aufgabe'],
            pl: ['z położeniem', '3 w toku', 'anulowanym zadaniem'],
        };
        for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
            for (const w of words[lang]) expect(getStringsForLang(lang).history.placesSelfNote).toContain(w);
        }
    });
});
