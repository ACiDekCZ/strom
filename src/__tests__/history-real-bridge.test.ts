/**
 * spec 171 U4 against the real bridge of Strom Research 1.42.0-beta.2 (1206 part F): the answers below were taken
 * from a bridge run over a fictional research (Lhota, Brod, Hůrka; regions Lhotsko, Brodsko) and are read by the
 * app's own parsers here. What they showed: a place's own history planned first (`plan {place, first}`,
 * `POST /history/place`) is `history: "first"` with a task WITHOUT `own` (the research puts it at the front by
 * itself), while "Do next" on a place's task is `own: "next"` with `history: "waiting"` — both are "first" here.
 */

import { describe, it, expect } from 'vitest';
import { parseHistoryText } from '../history.js';
import { planReply, placeReply, deleteReply, hideReply, experimentsSetReply } from '../history-bridge.js';
import { manageRowTask, manageQueueCounts, placeHistState, type ManageEnv } from '../history-manage.js';
import { sanitizeQueue } from '../research-link.js';

const FEATURES = ['history.events', 'history.hide', 'history.regions', 'history.first', 'history.hide.all', 'history.skip',
    'history.delete', 'history.map', 'history.place', 'queue.next', 'queue.state', 'history.tasks', 'history.plan',
    'history.drop.keep', 'history.delete.bulk', 'history.hide.bulk', 'experiments.historyMode', 'experiments.historyPlaces.on',
    'history.place.direct'];
const TREE = 'b51e4791-3a1a-4ff2-939e-eb397e784d99';
const HEAD = { head: '1a2fbe51c1e5b66101b1f9c0e494e509f675c392', parent: '55db124d32687f85319e2bff858645c0d2900f57' };

function env(o: Partial<ManageEnv> = {}): ManageEnv {
    return {
        lang: 'en', features: FEATURES, bridgeUp: true, queue: [], treeState: 'research', searchOn: true,
        formatDate: iso => iso.slice(0, 10), formatTime: iso => iso.slice(11, 16), ...o,
    };
}

/** `GET /history` after `plan {place: L0001, first}`, "Do next" on Brod's task and `plan {region, first}` twice. */
const HISTORY = {
    "state": {
        "on": true,
        "search": "done",
        "pending": 3,
        "rev": "6a08eb2c615b8f55",
        "mappingTask": {
            "id": "T0002",
            "state": "open",
            "pos": 3
        }
    },
    "lang": "cs",
    "events": [
        {
            "id": "cz-lhota-0001",
            "from": 1848,
            "to": 1848,
            "kind": "other",
            "scope": "region",
            "region": {
                "id": "cz-lhota",
                "name": {
                    "cs": "Lhotsko",
                    "de": "Lhotaland",
                    "en": "Lhota Land"
                }
            },
            "text": {
                "cs": "Událost",
                "en": "Event",
                "de": "Ereignis"
            },
            "source": {
                "title": "Dějiny Lhotska",
                "url": "https://example.org/lhotsko",
                "checked": "2026-10-01",
                "quote": "1866"
            }
        },
        {
            "id": "cz-lhota-0002",
            "from": 1866,
            "to": 1866,
            "kind": "other",
            "scope": "region",
            "region": {
                "id": "cz-lhota",
                "name": {
                    "cs": "Lhotsko",
                    "de": "Lhotaland",
                    "en": "Lhota Land"
                }
            },
            "text": {
                "cs": "Událost",
                "en": "Event",
                "de": "Ereignis"
            },
            "source": {
                "title": "Dějiny Lhotska",
                "url": "https://example.org/lhotsko",
                "checked": "2026-10-01",
                "quote": "1866"
            }
        },
        {
            "id": "cz-lhota-0003",
            "from": 1921,
            "to": 1921,
            "kind": "other",
            "scope": "region",
            "region": {
                "id": "cz-lhota",
                "name": {
                    "cs": "Lhotsko",
                    "de": "Lhotaland",
                    "en": "Lhota Land"
                }
            },
            "text": {
                "cs": "Událost",
                "en": "Event",
                "de": "Ereignis"
            },
            "source": {
                "title": "Dějiny Lhotska",
                "url": "https://example.org/lhotsko",
                "checked": "2026-10-01",
                "quote": "1866"
            }
        }
    ],
    "places": {
        "Lhota": {
            "events": [
                "cz-lhota-0001",
                "cz-lhota-0002",
                "cz-lhota-0003"
            ],
            "state": "pending",
            "regions": [
                {
                    "id": "cz-lhota",
                    "from": 1800
                }
            ],
            "persons": 1,
            "id": "L0001",
            "history": "first",
            "area": {
                "cs": "Lhota s farností, panstvím a okolím do zhruba 10 km",
                "en": "Lhota with its parish, its estate and the surroundings within about 10 km",
                "de": "Lhota mit Pfarrei, Herrschaft und Umgebung im Umkreis von etwa 10 km"
            },
            "tasks": [
                {
                    "id": "T0005",
                    "what": "place",
                    "state": "open",
                    "pos": 1
                }
            ],
            "trees": 1
        },
        "Brod": {
            "events": [],
            "state": "pending",
            "regions": [
                {
                    "id": "cz-brod",
                    "from": 1800
                }
            ],
            "persons": 1,
            "why": "Čeká na řadu v tempu dějin.",
            "id": "L0002",
            "history": "waiting",
            "area": {
                "cs": "Brod s farností, panstvím a okolím do zhruba 10 km",
                "en": "Brod with its parish, its estate and the surroundings within about 10 km",
                "de": "Brod mit Pfarrei, Herrschaft und Umgebung im Umkreis von etwa 10 km"
            },
            "tasks": [
                {
                    "id": "T0006",
                    "what": "place",
                    "state": "open",
                    "pos": 6,
                    "own": "next"
                }
            ],
            "trees": 1
        },
        "Hůrka": {
            "events": [],
            "state": "pending",
            "persons": 1,
            "id": "L0003",
            "history": "none",
            "area": {
                "cs": "Hůrka s farností, panstvím a okolím do zhruba 10 km",
                "en": "Hůrka with its parish, its estate and the surroundings within about 10 km",
                "de": "Hůrka mit Pfarrei, Herrschaft und Umgebung im Umkreis von etwa 10 km"
            },
            "trees": 1
        }
    },
    "regions": {
        "cz-brod": {
            "name": {
                "cs": "Brodsko",
                "de": "Brodland",
                "en": "Brod Land"
            },
            "events": 0,
            "hidden": 0,
            "places": 1,
            "persons": 1,
            "facts": 1,
            "order": 2,
            "first": true,
            "state": "queued",
            "tasks": [
                {
                    "id": "T0003",
                    "what": "region",
                    "state": "open",
                    "pos": 4,
                    "own": "next"
                }
            ],
            "trees": 1
        },
        "cz-lhota": {
            "name": {
                "cs": "Lhotsko",
                "de": "Lhotaland",
                "en": "Lhota Land"
            },
            "events": 3,
            "hidden": 0,
            "places": 1,
            "persons": 1,
            "facts": 1,
            "order": 3,
            "state": "queued",
            "first": true,
            "tasks": [
                {
                    "id": "T0004",
                    "what": "region",
                    "state": "open",
                    "pos": 5,
                    "own": "next"
                }
            ],
            "trees": 1
        }
    },
    "hidden": [],
    "deleted": [],
    "suggest": [
        "L0003"
    ]
};
;

/** A queued task of history as `/status.queue`, `GET /queue` and the writes' `task` say it. */
const QUEUED = [
    { id: 'T0005', text: 'Dějiny místa Lhota a okolí', state: 'next', pos: 1, kind: 'history', taskKind: 'history', history: { what: 'place', place: 'L0001', key: 'Lhota' } },
    { id: 'T0002', text: 'Místa údajů pro dějiny předků (1)', state: 'next', pos: 3, kind: 'history', taskKind: 'history', history: { what: 'places' } },
    { id: 'T0003', text: 'Události dějin v regionu Brodsko', state: 'next', pos: 4, kind: 'history', taskKind: 'history', history: { what: 'region', region: 'cz-brod' } },
    { id: 'T0007', text: 'Události dějin v regionu Brodsko', state: 'parked', kind: 'history', taskKind: 'history', history: { what: 'region', region: 'cz-brod' } },
];

describe('the real bridge of Strom Research 1.42.0-beta.2 (spec 171 U4)', () => {
    const p = parseHistoryText(JSON.stringify(HISTORY), '2026-12-06T11:36:00.000Z')!;

    it('GET /history: the tasks at their regions and places, first, the mapping task', () => {
        expect(p).not.toBeNull();
        expect(p.regions?.['cz-brod']).toMatchObject({ first: true, trees: 1, tasks: [{ id: 'T0003', what: 'region', state: 'open', pos: 4, own: 'next' }] });
        expect(p.places.Lhota.tasks).toEqual([{ id: 'T0005', what: 'place', state: 'open', pos: 1 }]);
        expect(p.state.mappingTask).toEqual({ id: 'T0002', state: 'open', pos: 3 });
        expect(manageQueueCounts(p)).toEqual({ n: 5, running: 0 });
        expect(manageRowTask(p.regions?.['cz-brod'].tasks, env())?.state).toBe('First');
        expect(manageRowTask(p.places.Lhota.tasks, env())?.state).toBe('Up · next session');
    });

    it('a place planned first is first, "Do next" on its task too; a place without a region waits for one', () => {
        expect(placeHistState(p.places.Lhota, p.places.Lhota.tasks?.[0])).toBe('first');
        expect(placeHistState(p.places.Brod, p.places.Brod.tasks?.[0])).toBe('first');
        expect(placeHistState(p.places['Hůrka'], undefined)).toBe('unlocated');
        // Planned without first: the research says "waiting" — planned here.
        const planned = { ...p.places.Brod, tasks: [{ id: 'T0006', what: 'place' as const, state: 'open' as const, pos: 6 }] };
        expect(placeHistState(planned, planned.tasks[0])).toBe('planned');
    });

    it('the queue\'s items keep what they are about', () => {
        expect(sanitizeQueue(QUEUED, true, true, 50, true).map(q => [q.id, q.state, q.pos ?? null, q.history])).toEqual([
            ['T0005', 'next', 1, { what: 'place', place: 'L0001', key: 'Lhota' }],
            ['T0002', 'next', 3, { what: 'places' }],
            ['T0003', 'next', 4, { what: 'region', region: 'cz-brod' }],
            ['T0007', 'parked', null, { what: 'region', region: 'cz-brod' }],
        ]);
    });

    it('POST /history/plan: kept, planned, and each refusal as the app says it', () => {
        const kept = planReply(200, { region: 'cz-brod', task: QUEUED[2], planned: false, ...HEAD }, FEATURES);
        expect(kept).toMatchObject({ ok: true, region: 'cz-brod', planned: false, task: { id: 'T0003', history: { what: 'region', region: 'cz-brod' } } });
        const place = planReply(200, { place: 'L0001', task: QUEUED[0], planned: true, ...HEAD }, FEATURES, undefined, 'place');
        expect(place).toMatchObject({ ok: true, place: 'L0001', planned: true, task: { id: 'T0005', pos: 1 } });
        const said = (code: string, error: string) => ({ error, code, text: error });
        expect(planReply(404, said('history.place', 'there is no place L0099 in the research (strom place list)'), FEATURES, undefined, 'place'))
            .toMatchObject({ ok: false, code: 'gone' });
        expect(planReply(404, said('history.region', 'no place of the tree belongs to the region cz-jinde (strom history status lists them)'), FEATURES))
            .toMatchObject({ ok: false, code: 'gone' });
        expect(planReply(409, said('history.nobody', 'nobody of the tree lived in cz-jinde in its years — nothing to look for there'), FEATURES))
            .toMatchObject({ ok: false, code: 'nobody' });
        expect(planReply(409, said('history.done', 'the history of cz-brod is found already (strom history plan --region cz-brod --redo: look again)'), FEATURES))
            .toMatchObject({ ok: false, code: 'done' });
        expect(planReply(409, said('history.skipped', 'the history of cz-lhota is not looked for in this research (skipped) — nothing planned'), FEATURES))
            .toMatchObject({ ok: false, code: 'skipped' });
        expect(planReply(400, said('history.body', 'the body: {"region": "<its id>"}, {"region", "what": "gaps"} or {"place": "L…"}; "first": true, "redo": true'), FEATURES))
            .toMatchObject({ ok: false, code: 'invalid' });
        const link = `strom-research://experiment?tree=${TREE}&name=placeHistory&do=on`;
        const off = { error: 'Hledání událostí dějin se zapíná jen v terminálu, který otevře odkaz.', code: 'history.off',
            text: 'The search for the events of history is turned on only in the terminal the link opens.', link };
        expect(planReply(409, off, FEATURES, { tree: TREE, experiment: 'placeHistory' }, 'place')).toMatchObject({ ok: false, code: 'off', link });
        expect(experimentsSetReply(409, off, FEATURES, { tree: TREE, experiment: 'placeHistory' })).toMatchObject({ ok: false, code: 'off', link });
        // POST /history/place (history.place.direct): planned first, nothing started.
        expect(placeReply(200, { place: 'L0002', task: QUEUED[0], planned: true, ...HEAD }, FEATURES, { tree: TREE, place: 'L0002' })).toMatchObject({ ok: true });
    });

    it('POST /experiments, bulk /history/delete and /history/hide', () => {
        expect(experimentsSetReply(200, { experiments: { historyMode: 'planned' }, ...HEAD }, FEATURES)).toMatchObject({ ok: true, historyMode: 'planned' });
        expect(experimentsSetReply(200, { experiments: { historyPlaces: true }, ...HEAD }, FEATURES)).toMatchObject({ ok: true, historyPlaces: true });
        const deleted = { event: 'cz-lhota-0001', from: 1848, to: 1848, kind: 'other', scope: 'region',
            region: { id: 'cz-lhota', name: { cs: 'Lhotsko', de: 'Lhotaland', en: 'Lhota Land' } },
            text: { cs: 'Událost', de: 'Ereignis', en: 'Event' }, at: '2026-12-06T11:31:50.651Z',
            source: { title: 'Dějiny Lhotska', url: 'https://example.org/lhotsko', checked: '2026-10-01', quote: '1866' } };
        const del = deleteReply(200, { done: ['cz-lhota-0001'], refused: [{ event: 'cz-lhota-0099', code: 'history.event' }], deleted: [deleted], head: HEAD.head, parent: HEAD.head }, FEATURES);
        expect(del).toMatchObject({ ok: true, done: ['cz-lhota-0001'], refused: [{ event: 'cz-lhota-0099', code: 'history.event' }], deleted: [{ event: 'cz-lhota-0001', scope: 'region' }] });
        expect(deleteReply(200, { done: [], refused: [], deleted: [], head: HEAD.head, parent: HEAD.head }, FEATURES)).toMatchObject({ ok: true, done: [], refused: [] });
        const hidden = hideReply(200, { done: ['cz-lhota-0002'], refused: [], hidden: [
            { event: 'cz-lhota-0001', tree: true, at: '2026-12-06T11:31:52.430Z' },
            { event: 'cz-lhota-0002', place: 'Lhota', at: '2026-12-06T11:31:53.060Z' }], ...HEAD }, FEATURES);
        expect(hidden).toMatchObject({ ok: true, done: ['cz-lhota-0002'], refused: [] });
        expect(hidden.ok && hidden.hidden.length).toBe(2);
    });
});
