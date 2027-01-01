import { expect, Page } from '@playwright/test';

/**
 * A research bridge that manages its directions (Strom Research 1.26,
 * spec 038): `/status` with `caps` and the directions in their order of
 * work, and the writes (`POST /directions`, `/directions/<G>`,
 * `/directions/<G>/state`, `/directions/order`, `GET /directions/people`;
 * the runs' `runs/stop`, `settings/runs`, `directions/preview`, `gather/undo`)
 * kept in `writes` and answered by default as the research would, or by
 * the answers queued in `replies`. Followed live through `?live=`.
 * Invented data only (the Fíškovi of Smrkov).
 */

export const UUID = '3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77';
export const BRIDGE = 'http://127.0.0.1:5996/0123456789abcdef0123456789abcdef';
const cors = { 'access-control-allow-origin': '*' };
export const ALL_LINKS = ['send', 'excerpt', 'app', 'open', 'chat', 'task', 'review', 'research',
    'new', 'update', 'sessions', 'conflict', 'story', 'sync-undo', 'setup', 'live', 'direction', 'finish'];

export const GED = [
    '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 30 SEP 2026', `1 _STROM_TREE ${UUID}`, '1 CHAR UTF-8', '1 NOTE Fíškovi',
    '0 @P0001@ INDI', '1 NAME Josef /Fíšek/', '1 SEX M', '1 BIRT', '2 DATE 1840', '1 REFN P0001', '1 FAMS @F0001@',
    '0 @P0002@ INDI', '1 NAME Anna /Svobodová/', '1 SEX F', '1 REFN P0002', '1 FAMS @F0001@',
    '0 @P0012@ INDI', '1 NAME Jan /Fíšek/', '1 SEX M', '1 BIRT', '2 DATE 1865', '1 REFN P0012', '1 FAMC @F0001@',
    '0 @P0050@ INDI', '1 NAME Marie /Fíšková/', '1 SEX F', '1 BIRT', '2 DATE 1871', '1 REFN P0050',
    '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', '1 CHIL @P0012@',
    '0 TRLR',
].join('\n');

export const ago = (min: number): string => new Date(Date.now() - min * 60_000).toISOString();

/** Caps of a research that manages its directions (weighted order). */
export const CAPS = {
    directionsWrite: true, directionsOrder: true, orderMode: 'weight',
    directionKinds: ['ancestors', 'descendants', 'question'], duplicateDirections: false, offLineBranches: false,
};

/** Four directions in the order of work: one worked on, one paused in its place, one new, one ended. */
export const MANAGED_DIRECTIONS: Record<string, unknown>[] = [
    { id: 'G0001', name: 'Předci: Jan Fíšek', state: 'active', direction: 'ancestors', focus: 'P0012', order: 1, tasks: 2, waiting: 1,
        working: true, since: ago(6000), limits: { generations: 8 }, generations: [2, 1, 0], last: { at: ago(120), text: 'sňatek rodičů nalezen' },
        found: { days: 7, sessions: 3, persons: 1, sources: 9, people: ['P0050'] } },
    { id: 'G0004', name: 'Předci: Anna Svobodová', state: 'paused', direction: 'ancestors', focus: 'P0002', order: 2,
        reason: 'matriky ještě nejsou online', since: ago(1440) },
    { id: 'G0002', name: 'Potomci: Josef Fíšek', state: 'active', direction: 'descendants', focus: 'P0001', order: 3, tasks: 0, waiting: 0,
        working: false, since: ago(30), limits: { before: 1750 } },
    { id: 'G0005', name: 'Kdo byl kmotr?', state: 'done', direction: 'question', since: ago(2880), question: 'Kdo byl kmotr Jana?' },
];

/** The run on G0001. */
export const MANAGED_AGENT = { who: 'agent-matriky', since: ago(16), task: 'křest Marie Fíškové, Smrkov 1871', person: 'P0012', research: 'G0001', session: 'N0132' };

export interface BridgeReply { status: number; body: unknown; headers?: Record<string, string> }

export interface ManagedBridge {
    researches: Record<string, unknown>[];
    /** `/status.caps` (null: an older research, none sent). */
    caps: Record<string, unknown> | null;
    working: Record<string, unknown>[];
    /** Every write, in the order it came (method, path after the token, body). */
    writes: { method: string; path: string; body: unknown }[];
    /** Answers for the next writes, first first (empty: the research's own answer). */
    replies: BridgeReply[];
    statusAsks: number;
    /** `/status.links` from now on (absent: those it was opened with). */
    links?: string[];
    /** The bridge does not answer (every request refused). */
    down: boolean;
    /** `/status.offLine` (null: none sent); its branches change with the writes. */
    offLine: Record<string, unknown> | null;
    /** `/status.queue` and `/status.waiting` (writes change them). */
    queue: Record<string, unknown>[];
    waiting: Record<string, unknown>[];
    /** Who else is in which direction (`GET /directions/people`, added to each direction's person; absent: its person only). */
    people?: Record<string, string[]>;
    /**
     * The whole queue read by pages (`queue.page`): `queue` is all of it, the status sends its window (14 up next,
     * 6 set aside, each with `pos`) and `queueCounts`; `rev` changes with every change of the queue's order.
     */
    paged?: { rev: number };
    /** Each `GET /queue` asked (its query, without `app`). */
    queueReads: string[];
    /** Every `/log` read's query (without `app`), in order ('' = the plain /log). */
    logReads: string[];
    /** A task's number outside the queue and its state now (`queue.search`'s `elsewhere`: done, waiting, parked, dropped). */
    elsewhere: Record<string, string>;
    /** Answers for the next `GET /queue` reads, first first (empty: the research's own answer). */
    queueReplies: BridgeReply[];
    /** While set, `GET /queue` answers only once it resolves (a search being read). */
    queueHold: Promise<void> | null;
    /**
     * `queue.next` (in `features`): a task's own place carries when it was set (`at`), the latest
     * "next" first, "last" ones by their time at the end; a write answers with `was`, `restore`
     * puts it back, a task the agent works on is refused (409 `queue.doing`).
     */
    queueNext?: { base: string[]; at: Map<string, string>; clock: number };
    /** `queue.bulk` (in `features`): `POST /queue {do, tasks}` and `{do: 'restore', was}` for many tasks at once (spec 180 K1). */
    bulk?: boolean;
    /** Tasks the research turns down (409 `queue.doing`: taken meanwhile), one at a time and at once alike. */
    refuse?: Set<string>;
    /** Tasks handed over (spec 201) as a write comes: refused (`task.handed`), out of the queue, an item of Awaiting a reply. */
    handOver?: Map<string, { to: string; since: string }>;
    /** `queue.state` (in `features`, with `queue.next`): the tasks dropped through the bridge, kept to be put back. */
    dropped?: Map<string, Record<string, unknown>>;
    /** `/status.busy` (absent: none sent). */
    busy?: { sessions: number; runs: number };
    /**
     * `/status.work` (absent: none sent). `choices` (spec 181, with `run.choose`): the offer of agents, models and
     * thoroughness; `POST settings/agent` (`settings.agent`) changes its `default` and `own` as the research would.
     */
    work?: { gate: string | null; minutes: number; confirm?: 'ask' | 'no'; choices?: Record<string, unknown>; secondReader?: Record<string, unknown> };
    /** `/status.accepts` (absent: none sent). */
    accepts?: Record<string, unknown>;
    /** `GET readers` by its `source` / `media` (spec 193; one not here: 404 `readers.none`), and each one asked. */
    readers?: Record<string, unknown>;
    readersAsked?: string[];
    /** Events the next connection says after its hello (raw, `event: …\ndata: …\n\n`; `fastReconnect`). */
    events?: string[];
    /** Each task carries its place in the whole queue (`queue.page` with a queue read by pages): the write's answer too, as the research sends it. */
    placed?: boolean;
    /** How long a write of a task's place takes before its answer (the research writes its tree first; 0: at once). */
    orderWriteMs?: number;
    /** While set, a status asked after more than `after` writes answers only once `until` resolves (the next status not here yet). */
    statusHold?: { after: number; until: Promise<void> } | null;
    /** `/status.verify` (with `verify` in `features`; absent: none sent); `POST verify/stop` drops what waits. */
    verify?: { waiting: number };
    /** Each `POST verify/…` asked (its path after the token). */
    verifyAsks: string[];
    /**
     * The runs (spec 126 U10, `run.lines` in `features`): `/status.runs` (absent: none sent), `runsEnded`,
     * `limits` (`running` counted from `runs`) and `agents`. `POST runs/stop` sets a run `finishing`
     * (404 `runs.unknown`), `POST settings/runs` lowers `maxRuns` (raising: 403 `runs.raise` with the
     * command; outside 1–cap: 400 `runs.max`).
     */
    runs?: Record<string, unknown>[];
    runsEnded?: Record<string, unknown>[];
    limits?: { maxRuns: number; cap: number };
    agents?: Record<string, unknown>[];
    /** `POST directions/preview`'s answer (absent: `{ inside: [], move: 0 }`); `moveTasks: true` moves its `move`. */
    preview?: { inside: string[]; move: number };
    /** Tasks moved into a direction when it was made, by direction (`POST directions/<G>/gather/undo` takes them back). */
    gathered: Record<string, number>;
    /** `/status.head` (absent: `h1`); a test changes it as the research would. */
    head?: string;
    /** `/status.health` (spec 091, `health` in `features`; absent: none sent); a test changes it as the research would. */
    health?: Record<string, unknown>;
    /**
     * `/status.suggest` (spec 183, `directions.suggest` in `features`; absent: none sent): its items leave with
     * `POST directions/suggest/<S…> {do: close}` (kept in `suggestClosed`) and with a direction created from them.
     */
    suggest?: { at: string; head: string; rev: string; items: Record<string, unknown>[]; closed: number; againDays: number };
    suggestClosed?: Record<string, unknown>[];
}

/** The status's window of a queue read by pages: 14 tasks up next, then up to 6 set aside. */
const QUEUE_WINDOW = 14;

/** The tasks up next numbered by their place in the whole queue (`pos`); set-aside ones last, by id, without one. */
function queueWithPlaces(b: ManagedBridge): Record<string, unknown>[] {
    let pos = 0;
    const next = b.queue.filter(q => q.state === 'next').map(({ whyBefore: _w, ...q }) => ({ ...q, pos: ++pos }));
    const parked = b.queue.filter(q => q.state === 'parked').map(({ whyBefore: _w, ...q }) => q)
        .sort((x, y) => String(x.id).localeCompare(String(y.id)));
    return [...next, ...parked];
}

const queueRev = (b: ManagedBridge): string => (b.paged?.rev ?? 0).toString(16).padStart(16, '0');

/** `/status.queueCounts` of a queue read by pages. */
function queueCounts(b: ManagedBridge): Record<string, unknown> {
    const research: Record<string, number> = {};
    const branch: Record<string, number> = {};
    // `queue.kind` (spec 065 K7.4): tasks up next by their `taskKind`, only kinds with a task.
    const kind: Record<string, number> = {};
    let next = 0;
    let parked = 0;
    for (const q of b.queue) {
        if (q.state !== 'next') { parked++; continue; }
        next++;
        if (typeof q.research === 'string') research[q.research] = (research[q.research] ?? 0) + 1;
        if (typeof q.branch === 'string') branch[q.branch] = (branch[q.branch] ?? 0) + 1;
        if (typeof q.taskKind === 'string') kind[q.taskKind] = (kind[q.taskKind] ?? 0) + 1;
    }
    // `run.lines`: the tasks up next left to the general run (no direction's run takes them).
    const general = b.runs ? b.queue.filter(q => q.state === 'next' && !q.run).length : null;
    return { research, branch, ...(Object.keys(kind).length > 0 ? { kind } : {}), next, parked, rev: queueRev(b), ...(general !== null ? { general } : {}) };
}

/** Lower case without diacritics, as the research compares a searched text. */
const folded = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * `queue.search`: the tasks matching `q` (a task's number T0815 / t815 / 815, a person's P12, else the text
 * without case and diacritics), each with how it matched (`id` / `person`; nothing for the text).
 */
function searchQueue(rows: Record<string, unknown>[], q: string): { rows: Record<string, unknown>[]; match: Record<string, string> } {
    const match: Record<string, string> = {};
    const num = /^t?0*(\d+)$/i.exec(q);
    const person = /^p0*(\d+)$/i.exec(q);
    const found = rows.filter(t => {
        if (num && Number(String(t.id).slice(1)) === Number(num[1])) {
            match[String(t.id)] = 'id';
            return true;
        }
        if (person && typeof t.person === 'string' && Number(t.person.slice(1)) === Number(person[1])) {
            match[String(t.id)] = 'person';
            return true;
        }
        return folded(String(t.text)).includes(folded(q));
    });
    return { rows: found, match };
}

/** The kinds of work `GET /queue?kind=` takes (`queue.kind`; the first list of spec 065). */
const QUEUE_KINDS = ['history', 'story', 'verify', 'places', 'material', 'request', 'enrich', 'records', 'other'];

/** The parameters `GET /queue` takes: any other one turns the whole page down (400 queue.query), as the research does. */
const QUEUE_PARAMS = ['from', 'count', 'branch', 'research', 'state', 'kind', 'q'];

/**
 * `GET /queue?from&count&branch&research&state&kind&q`, as the research answers it. With `census` in `features`
 * (spec 106 §2.4) it takes the kind `census` and `known=` with `kind=other`: `other` without `known` is `other`
 * and every kind beyond the first list, `known` words take theirs out of it (unknown words ignored, ≤ 20 of
 * `[a-z.]{1,32}`); without the feature `census` and `known` are a query it does not read (400).
 * With `queue.kinds` (spec 180) `kind` and `research` take comma lists ("or"), and every answer carries `counts`
 * (each kind under every other narrowing but the kinds, each line under every other but the lines; no zeros);
 * with `queue.ownNext` it takes `own=next` (the tasks put up next by hand). Without them a list or `own` is 400.
 */
function queuePage(b: ManagedBridge, query: URLSearchParams, features: readonly string[] = []): BridgeReply {
    const census = features.includes('census');
    const many = features.includes('queue.kinds');
    const ownNext = features.includes('queue.ownNext');
    const refuse = (error: string): BridgeReply => ({ status: 400, body: { ok: false, code: 'queue.query', error } });
    const params = [...QUEUE_PARAMS, ...(census ? ['known'] : []), ...(ownNext ? ['own'] : [])];
    const foreign = [...query.keys()].find(k => !params.includes(k));
    if (foreign) return refuse(`${foreign}: not a parameter of /queue`);
    if (query.has('own') && query.get('own') !== 'next') return refuse('own: next');
    const kinds = census ? [...QUEUE_KINDS, 'census'] : QUEUE_KINDS;
    const from = Number(query.get('from') ?? 0);
    const count = Math.min(100, Number(query.get('count') ?? 50));
    const list = (name: string): string[] | null => {
        if (!query.has(name)) return null;
        const v = query.get(name) ?? '';
        return many ? v.split(',') : [v];
    };
    const kindList = list('kind')?.map(k => k.toLowerCase()) ?? null;
    if (kindList && kindList.some(k => !kinds.includes(k))) return refuse(`kind: one of ${kinds.join(', ')}`);
    const lines = list('research');
    if (lines && lines.some(l => !/^G\d+$/.test(l))) return refuse('research: G…');
    const knownRaw = query.get('known');
    const known = knownRaw === null ? [] : knownRaw.split(',');
    if (known.length > 20 || known.some(w => !/^[a-z.]{1,32}$/.test(w))) return refuse('known: words of a-z and dots');
    // `other`: its own tasks and every kind beyond the first list, but those `known` names.
    const isKind = (t: unknown, kind: string): boolean => kind === 'other'
        ? t === 'other' || (typeof t === 'string' && !QUEUE_KINDS.includes(t) && !known.includes(t))
        : t === kind;
    const inKinds = (q: Record<string, unknown>): boolean => !kindList || kindList.some(k => isKind(q.taskKind, k));
    const inLines = (q: Record<string, unknown>): boolean => !lines || lines.includes(String(q.research));
    let rest = queueWithPlaces(b)
        .filter(q => !query.get('branch') || q.branch === query.get('branch'))
        .filter(q => !query.get('state') || q.state === query.get('state'))
        .filter(q => !query.get('own') || q.own === query.get('own'));
    const q = query.get('q');
    let found: Record<string, unknown> = {};
    let match: Record<string, string> = {};
    if (q) {
        // `queue.searchPos`: `12` or `#12` puts the task 12th in the whole queue first (`match: "pos"`), under the other filters.
        const at = features.includes('queue.searchPos') ? /^#?\s*0*(\d+)$/.exec(q.trim()) : null;
        const onPlace = at ? rest.find(t => t.pos === Number(at[1])) : undefined;
        const r = searchQueue(rest, q);
        rest = onPlace ? [onPlace, ...r.rows.filter(t => t !== onPlace)] : r.rows;
        match = onPlace ? { ...r.match, [String(onPlace.id)]: 'pos' } : r.match;
    }
    const rows = rest.filter(x => inLines(x) && inKinds(x));
    if (q) {
        const num = /^t?0*(\d+)$/i.exec(q);
        const id = num ? Object.keys(b.elsewhere).find(x => Number(x.slice(1)) === Number(num[1])) : undefined;
        found = { q, match: Object.fromEntries(Object.entries(match).filter(([k]) => rows.slice(from, from + count).some(t => t.id === k))),
            ...(rows.length === 0 && id ? { elsewhere: { id, state: b.elsewhere[id] } } : {}) };
    }
    let counts: Record<string, unknown> = {};
    if (many) {
        const kind: Record<string, number> = {};
        const research: Record<string, number> = {};
        for (const x of rest) {
            if (inLines(x) && typeof x.taskKind === 'string') kind[x.taskKind] = (kind[x.taskKind] ?? 0) + 1;
            if (inKinds(x) && typeof x.research === 'string') research[x.research] = (research[x.research] ?? 0) + 1;
        }
        counts = { counts: { kind, research } };
    }
    const items = rows.slice(from, from + count);
    const next = from + count < rows.length ? from + count : undefined;
    return { status: 200, body: { items, total: rows.length, from, ...(next !== undefined ? { next } : {}), rev: queueRev(b), head: 'h1', ...found, ...counts } };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    ({ status, headers: { ...cors, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

/** What the research answers to a write by itself (and what it changes). */
/** The queue in the research's order with `queue.next`: the latest "next" first, the rest as it came, "last" ones by their time. */
function orderQueueNext(b: ManagedBridge, n: NonNullable<ManagedBridge['queueNext']>): void {
    const base = (q: Record<string, unknown>): number => n.base.indexOf(String(q.id));
    const at = (q: Record<string, unknown>): string => n.at.get(String(q.id)) ?? '';
    const next = b.queue.filter(q => q.state === 'next');
    b.queue = [
        ...next.filter(q => q.own === 'next').sort((x, y) => at(y).localeCompare(at(x))),
        ...next.filter(q => !q.own).sort((x, y) => base(x) - base(y)),
        ...next.filter(q => q.own === 'last').sort((x, y) => at(x).localeCompare(at(y))),
        ...b.queue.filter(q => q.state !== 'next'),
    ];
}

/**
 * `queue.state`: park / drop / wake a task (`POST /queue/<T> {do}`), and `restore` of a state (`was: {state}`, at once
 * with `queue.bulk`); answered with the task's state now and the one it was in (`was`).
 */
function answerQueueState(b: ManagedBridge, n: NonNullable<ManagedBridge['queueNext']>, id: string, body: Record<string, unknown>): BridgeReply {
    const dropped = (b.dropped ??= new Map());
    const q = b.queue.find(x => x.id === id) ?? dropped.get(id);
    if (!q) return { status: 404, body: { error: 'queue.none' } };
    if (b.working.some(w => !w.paused && w.task === q.text) || !!b.refuse?.has(id)) return { status: 409, body: { error: 'queue.doing' } };
    const now = dropped.has(id) ? 'dropped' : q.state === 'parked' ? 'parked' : 'open';
    const to = body.do === 'park' ? 'parked' : body.do === 'drop' ? 'dropped' : body.do === 'wake' ? 'open'
        : String((body.was as Record<string, unknown> | undefined)?.state ?? '');
    if (!['open', 'parked', 'dropped'].includes(to) || (body.do === 'wake' && now === 'open') || (body.do !== 'restore' && body.do !== 'wake' && now !== 'open')) {
        return { status: 409, body: { error: 'queue.state' } };
    }
    if (to === 'dropped') {
        b.queue = b.queue.filter(x => x !== q);
        dropped.set(id, q);
    } else {
        dropped.delete(id);
        q.state = to === 'parked' ? 'parked' : 'next';
        if (!b.queue.includes(q)) b.queue.push(q);
    }
    orderQueueNext(b, n);
    if (b.paged) b.paged.rev++;
    const { whyBefore: _w, ...sent } = q;
    return { status: 200, body: { task: to === 'dropped' ? null : sent, state: to, was: { state: now }, head: 'h1', parent: 'h1' } };
}

const STATE_DO = ['park', 'drop', 'wake'];
const isStateBody = (body: Record<string, unknown>): boolean => STATE_DO.includes(String(body.do))
    || (body.do === 'restore' && typeof (body.was as Record<string, unknown> | undefined)?.state === 'string');

/** `POST /queue/<T>` with `queue.next`: next / last / default / restore, answered with the place before (`was`). */
function answerQueueNext(b: ManagedBridge, n: NonNullable<ManagedBridge['queueNext']>, id: string, body: Record<string, unknown>): BridgeReply {
    const h = b.handOver?.get(id);
    if (h) {
        const what = b.queue.find(x => x.id === id)?.text;
        if (what !== undefined) {
            b.queue = b.queue.filter(x => x.id !== id);
            if (b.paged) b.paged.rev++;
            b.waiting = [...b.waiting, {
                id, what, on: `handed to ${h.to}`, at: `${h.since}T09:00:00Z`, kind: 'handed', section: 'other', phase: 'sent', sentAt: `${h.since}T09:00:00Z`,
                sentDay: h.since, group: { key: 'handed', name: 'Předáno', kind: 'other' }, handed: { ...h, results: 0 }, actions: [],
            }];
        }
        return { status: 409, body: { error: 'task.handed', code: 'task.handed', params: { task: id, ...h } } };
    }
    if (b.dropped !== undefined && isStateBody(body)) return answerQueueState(b, n, id, body);
    const q = b.queue.find(x => x.id === id);
    if (!q || q.state !== 'next') return { status: 404, body: { error: 'queue.none' } };
    const keys = Object.keys(body);
    const doing = b.working.some(w => !w.paused && w.task === q.text) || !!b.refuse?.has(id);
    if (doing) return { status: 409, body: { error: 'queue.doing' } };
    const was: Record<string, unknown> = q.own ? { own: q.own, at: n.at.get(id) } : {};
    let own: string | undefined;
    let at: string | undefined;
    if (body.do === 'restore' && keys.length === 2 && body.was && typeof body.was === 'object') {
        const w = body.was as Record<string, unknown>;
        const wk = Object.keys(w);
        if (wk.length === 0) own = undefined;
        else if (wk.length === 2 && (w.own === 'next' || w.own === 'last') && typeof w.at === 'string') {
            own = w.own;
            at = w.at;
        } else return { status: 400, body: { error: 'queue.body' } };
    } else if (keys.length === 1 && (body.do === 'next' || body.do === 'last')) {
        own = body.do;
        at = new Date(Date.UTC(2026, 10, 13, 10, 0, ++n.clock)).toISOString();
    } else if (keys.length === 1 && body.do === 'default') own = undefined;
    else return { status: 400, body: { error: 'queue.body' } };
    if (own) {
        if ((q.why as { kind?: string } | undefined)?.kind !== 'own') q.whyBefore = q.why;
        q.own = own;
        if (q.why || q.whyBefore) q.why = { kind: 'own', do: own };
        n.at.set(id, at!);
    } else {
        delete q.own;
        if ((q.why as { kind?: string } | undefined)?.kind === 'own') q.why = q.whyBefore ?? undefined;
        if (q.why === undefined) delete q.why;
        n.at.delete(id);
    }
    orderQueueNext(b, n);
    if (b.paged) b.paged.rev++;
    if (b.offLine) b.offLine.ownTasks = b.queue.filter(x => x.own).length;
    const { whyBefore: _w, ...sent } = q;
    // The task as the queue has it now: with its place in it when the research numbers the queue.
    const pos = b.placed ? queueWithPlaces(b).find(x => x.id === id)?.pos : undefined;
    return { status: 200, body: { task: { ...sent, ...(pos !== undefined ? { pos } : {}) }, was, head: 'h1', parent: 'h1' } };
}

/**
 * `POST /queue` with `queue.bulk` (places only here): the tasks in the array's order before the earlier "next" ones
 * (the research writes them from the last, each chosen last goes first), `restore` with each task's `was`; answered
 * with `done[{task, state, was}]` in the array's order and `skipped[{task, code}]`.
 */
function answerQueueBulk(b: ManagedBridge, n: NonNullable<ManagedBridge['queueNext']>, body: Record<string, unknown>): BridgeReply {
    const done: Record<string, unknown>[] = [];
    const skipped: Record<string, unknown>[] = [];
    const one = (id: string, req: Record<string, unknown>): void => {
        const r = answerQueueNext(b, n, id, req);
        const rb = r.body as Record<string, unknown>;
        if (r.status === 200) done.push({ task: id, state: typeof rb.state === 'string' ? rb.state : 'open', was: rb.was });
        else skipped.push({ task: id, code: rb.error ?? 'queue.none' });
    };
    const ids = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.length <= 500 && v.every(x => typeof x === 'string' && /^T\d+$/.test(x));
    if (body.do === 'restore' && Array.isArray(body.was)) {
        for (const w of body.was as Record<string, unknown>[]) {
            const { task, ...was } = w;
            one(String(task), { do: 'restore', was });
        }
    } else if (b.dropped !== undefined && STATE_DO.includes(String(body.do)) && ids(body.tasks)) {
        for (const id of body.tasks) one(id, { do: body.do });
    } else if ((body.do === 'next' || body.do === 'last' || body.do === 'default') && ids(body.tasks)) {
        const tasks = body.tasks;
        for (const id of body.do === 'next' ? [...tasks].reverse() : tasks) one(id, { do: body.do });
        done.sort((x, y) => tasks.indexOf(String(x.task)) - tasks.indexOf(String(y.task)));
    } else return { status: 400, body: { error: 'queue.body' } };
    return { status: 200, body: { done, skipped, head: 'h1', parent: 'h1' } };
}

function answer(b: ManagedBridge, method: string, path: string, body: Record<string, unknown>): BridgeReply {
    const find = (id: string) => b.researches.find(d => d.id === id);
    if (method === 'GET' && path === 'directions/people') {
        const people: Record<string, string[]> = {};
        for (const d of b.researches) {
            if (d.state === 'done' || typeof d.focus !== 'string') continue;
            (people[d.focus] ??= []).push(d.id as string);
        }
        for (const [p, ids] of Object.entries(b.people ?? {})) people[p] = [...new Set([...(people[p] ?? []), ...ids])];
        return { status: 200, body: { people } };
    }
    const branches = (b.offLine?.branches ?? []) as Record<string, unknown>[];
    const branchGet = /^offline\/(B-P\d+)$/.exec(path);
    if (method === 'GET' && branchGet) {
        const br = branches.find(x => x.id === branchGet[1]);
        if (!br) return { status: 404, body: { error: 'offline.none' } };
        return { status: 200, body: { branch: br, tasks: b.queue.filter(q => q.branch === br.id).map(q => ({ id: q.id, text: q.text })) } };
    }
    // Suggested directions (spec 183): the closed ones; close and reopen.
    if (b.suggest && method === 'GET' && path === 'directions/suggest') {
        const closed = (b.suggestClosed ?? []).map(x => ({ id: x.id, type: x.type, person: x.person, direction: x.direction,
            ...(x.name ? { name: x.name } : {}), at: x.closedAt ?? new Date().toISOString(), why: x.why }));
        return { status: 200, body: { closed, head: 'h1' } };
    }
    const suggestWrite = /^directions\/suggest\/(S-[AB]-P\d+)$/.exec(path);
    if (b.suggest && method === 'POST' && suggestWrite) {
        const sg = b.suggest;
        const id = suggestWrite[1];
        const bump = () => { sg.rev = `r${Number(sg.rev.replace(/\D/g, '') || '0') + 1}`; };
        if (body.do === 'close') {
            const it = sg.items.find(x => x.id === id);
            if (!it) return { status: 404, body: { error: 'not suggested', code: 'suggest.none' } };
            sg.items = sg.items.filter(x => x !== it);
            (b.suggestClosed ??= []).unshift({ ...it, closedAt: new Date().toISOString() });
            sg.closed = b.suggestClosed.length;
            // A grown branch's suggestion closed is its item in Awaiting action answered "keep".
            if (typeof it.waiting === 'string') b.waiting = b.waiting.filter(w => w.id !== it.waiting);
        } else if (body.do === 'reopen') {
            const it = (b.suggestClosed ?? []).find(x => x.id === id);
            if (!it) return { status: 404, body: { error: 'not closed', code: 'suggest.none' } };
            b.suggestClosed = b.suggestClosed!.filter(x => x !== it);
            const { closedAt: _c, ...back } = it;
            sg.items = [...sg.items, back];
            sg.closed = b.suggestClosed.length;
        } else return { status: 400, body: { error: 'do', code: 'suggest.body' } };
        bump();
        return { status: 200, body: { suggest: sg, head: 'h2', parent: 'h1' } };
    }
    if (method !== 'POST') return { status: 404, body: { error: 'not.found' } };
    // The runs (spec 126 U10).
    if (path === 'runs/stop') {
        const run = b.runs?.find(r => r.id === body.run);
        if (!run) return { status: 404, body: { error: 'runs.unknown' } };
        run.state = 'finishing';
        // How it ends (`run.finish`, spec 157 K3.3): once "finish", always "finish".
        if (body.finish === true) run.stop = 'finish';
        else if (run.stop !== 'finish') run.stop = 'stop';
        return { status: 200, body: { ok: true, run } };
    }
    if (path === 'settings/runs' && b.limits) {
        const max = body.max;
        if (typeof max !== 'number' || !Number.isInteger(max) || max < 1 || max > b.limits.cap) return { status: 400, body: { error: 'runs.max' } };
        if (max > b.limits.maxRuns) return { status: 403, body: { error: 'runs.raise', command: `strom config set run.parallel ${max}` } };
        b.limits.maxRuns = max;
        return { status: 200, body: { ok: true, limits: { ...b.limits, running: b.runs?.length ?? 0 } } };
    }
    // The default agent, model and thoroughness (spec 181): an agent the offer has and can run; a model or effort
    // left out keeps the agent's own; `for: all` drops the tree's own values, `tree` makes them the tree's.
    if (path === 'settings/agent' && b.work?.choices) {
        const c = b.work.choices as { agents: Record<string, unknown>[]; default: Record<string, string>; own: Record<string, boolean> };
        const agent = c.agents.find(a => a.id === body.agent);
        if (!agent) return { status: 400, body: { error: 'settings.agent.unknown' } };
        if (agent.ready === false) return { status: 409, body: { error: 'settings.agent.ready', why: agent.why ?? 'other', ...(agent.resets ? { resets: agent.resets } : {}) } };
        const own = (agent.default ?? {}) as Record<string, string>;
        const same = c.default.agent === body.agent;
        c.default = {
            agent: body.agent as string,
            model: typeof body.model === 'string' ? body.model : same ? c.default.model : own.model ?? '',
            effort: typeof body.effort === 'string' ? body.effort : same ? c.default.effort : own.effort ?? '',
        };
        const tree = body.for === 'tree';
        c.own = { agent: tree, model: tree, effort: tree };
        return { status: 200, body: { ok: true, work: { choices: c } } };
    }
    // The second reader of images (spec 193 V2): an agent alone brings its default; turned on without a reader refused.
    if (path === 'settings/second-reader' && b.work?.secondReader) {
        const sr = b.work.secondReader as { mode: string; verify?: string; reader?: Record<string, string>; from: string; held?: unknown };
        const agents = ((b.accepts?.read as { choices?: { agents: Record<string, unknown>[] } } | undefined)?.choices?.agents ?? []);
        if (body.for === undefined && !(body.mode === 'off' && Object.keys(body).length === 1)) return { status: 400, body: { error: 'settings.second.body' } };
        if (typeof body.agent === 'string') {
            const agent = agents.find(a => a.id === body.agent);
            if (!agent) return { status: 400, body: { error: 'settings.second.with', field: 'agent' } };
            if (agent.ready === false) return { status: 409, body: { error: 'settings.second.ready', why: agent.why ?? 'other' } };
            const own = (agent.default ?? {}) as Record<string, string>;
            const keep = sr.reader?.agent === body.agent ? sr.reader : { model: own.model ?? '', effort: own.effort ?? '' };
            sr.reader = {
                agent: body.agent, model: typeof body.model === 'string' ? body.model : keep.model, effort: typeof body.effort === 'string' ? body.effort : keep.effort,
            };
            delete sr.held;
        }
        if (typeof body.mode === 'string') {
            if (body.mode !== 'off' && !sr.reader) return { status: 400, body: { error: 'settings.second.reader' } };
            sr.mode = body.mode;
        }
        if (typeof body.verify === 'string') sr.verify = body.verify;
        if (body.for !== undefined) sr.from = body.for === 'tree' ? 'tree' : 'computer';
        return { status: 200, body: { ok: true, secondReader: sr } };
    }
    if (path === 'directions/preview') return { status: 200, body: b.preview ?? { inside: [], move: 0 } };
    const undo = /^directions\/(G\d+)\/gather\/undo$/.exec(path);
    if (undo) {
        const back = b.gathered[undo[1]];
        if (!back) return { status: 409, body: { error: 'gather.none' } };
        delete b.gathered[undo[1]];
        return { status: 200, body: { ok: true, back } };
    }
    // Work outside the directions (spec 038 K7): a branch's choice, the tree's, a task's own place, a growing branch's answer.
    const setBranch = (br: Record<string, unknown>, mode: string, line?: string): void => {
        if (mode === 'default') {
            br.mode = (b.offLine!.mode as string) ?? 'occasional';
            br.own = false;
            delete br.line;
        } else {
            br.mode = mode;
            br.own = true;
            if (mode === 'line') br.line = line ?? br.nearest;
            else delete br.line;
        }
    };
    if (branchGet) {
        const br = branches.find(x => x.id === branchGet[1]);
        if (!br) return { status: 404, body: { error: 'offline.none' } };
        if (body.mode === 'line' && !find(body.line as string)) return { status: 404, body: { error: 'directions.none' } };
        setBranch(br, body.mode as string, body.line as string | undefined);
        return { status: 200, body: { branch: br, head: 'h1', parent: 'h1' } };
    }
    if (path === 'offline') {
        if (typeof body.mode === 'string') b.offLine!.mode = body.mode === 'default' ? 'occasional' : body.mode;
        if (typeof body.suggest === 'boolean') b.offLine!.suggest = body.suggest;
        const { branches: _drop, ...rest } = b.offLine!;
        return { status: 200, body: { offLine: rest, head: 'h1', parent: 'h1' } };
    }
    if (method === 'POST' && path === 'queue' && b.bulk && b.queueNext) return answerQueueBulk(b, b.queueNext, body);
    const task = /^queue\/(T\d+)$/.exec(path);
    if (task && b.queueNext) return answerQueueNext(b, b.queueNext, task[1], body);
    if (task) {
        const q = b.queue.find(x => x.id === task[1]);
        if (!q) return { status: 404, body: { error: 'queue.none' } };
        // A queue read by pages: Do next puts the task first, To the end last; the order's print changes.
        if (b.paged && (body.do === 'next' || body.do === 'last')) {
            b.queue = body.do === 'next' ? [q, ...b.queue.filter(x => x !== q)] : [...b.queue.filter(x => x !== q), q];
            b.paged.rev++;
        }
        if (body.do === 'default') {
            delete q.own;
            if ((q.why as { kind?: string } | undefined)?.kind === 'own') q.why = q.whyBefore ?? undefined;
        } else {
            if ((q.why as { kind?: string } | undefined)?.kind !== 'own') q.whyBefore = q.why;
            q.own = body.do;
            q.why = { kind: 'own', do: body.do };
        }
        // The count of tasks with a manual place follows.
        if (b.offLine) b.offLine.ownTasks = b.queue.filter(x => x.own).length;
        const { whyBefore: _w, ...sent } = q;
        return { status: 200, body: { task: sent, head: 'h1', parent: 'h1' } };
    }
    const wait = /^waiting\/(W-B-P\d+)$/.exec(path);
    if (wait) {
        const w = b.waiting.find(x => x.id === wait[1]);
        if (!w) return { status: 404, body: { error: 'waiting.none', id: wait[1] } };
        b.waiting = b.waiting.filter(x => x !== w);
        // The same proposal among the suggested directions goes too ("keep": among the closed ones).
        const sg = b.suggest?.items.find(x => x.waiting === w.id);
        if (b.suggest && sg) {
            b.suggest.items = b.suggest.items.filter(x => x !== sg);
            if (body.do === 'keep') {
                (b.suggestClosed ??= []).unshift({ ...sg, closedAt: new Date().toISOString() });
                b.suggest.closed = b.suggestClosed.length;
            }
            b.suggest.rev = `${b.suggest.rev}+`;
        }
        const br = branches.find(x => x.id === w.branch);
        if (br && body.do === 'line') setBranch(br, 'line', (body.line as string | undefined) ?? (w.research as string));
        if (br && body.do === 'never') setBranch(br, 'never');
        return { status: 200, body: { branch: br, answer: body.do, head: 'h1', parent: 'h1' } };
    }
    if (path === 'directions/order') {
        const order = (body.order as string[]).filter(id => find(id));
        const ignored = (body.order as string[]).filter(id => !find(id));
        order.forEach((id, i) => { find(id)!.order = i + 1; });
        return { status: 200, body: { order, ignored } };
    }
    const state = /^directions\/(G\d+)\/state$/.exec(path);
    if (state) {
        const d = find(state[1]);
        if (!d) return { status: 404, body: { error: 'directions.none' } };
        d.state = body.do === 'pause' ? 'paused' : body.do === 'done' ? 'done' : 'active';
        d.since = new Date().toISOString();
        if (typeof body.reason === 'string') d.reason = body.reason;
        else delete d.reason;
        return { status: 200, body: { direction: d } };
    }
    const edit = /^directions\/(G\d+)$/.exec(path);
    if (edit) {
        const d = find(edit[1]);
        if (!d) return { status: 404, body: { error: 'directions.none' } };
        for (const k of ['name', 'question', 'reason'] as const) if (typeof body[k] === 'string') d[k] = body[k];
        if (body.ownNote === null) delete d.ownNote;
        else if (typeof body.ownNote === 'string') d.ownNote = body.ownNote;
        const limits = body.limits as Record<string, number | null> | undefined;
        if (limits) {
            const now = { ...(d.limits as Record<string, number> | undefined) };
            for (const [k, v] of Object.entries(limits)) {
                if (v === null) delete now[k];
                else now[k] = v;
            }
            d.limits = now;
        }
        return { status: 200, body: { direction: d } };
    }
    if (path === 'directions') {
        const id = `G${String(b.researches.length + 10).padStart(4, '0')}`;
        const d = { id, name: (body.name as string) || `Předci: ${body.person}`, state: 'active', direction: body.direction, focus: body.person,
            order: b.researches.filter(x => x.state !== 'done').length + 1, tasks: 0, waiting: 0, working: false, since: new Date().toISOString(),
            ...(body.limits ? { limits: body.limits } : {}), ...(typeof body.question === 'string' ? { question: body.question } : {}),
            ...(typeof body.ownNote === 'string' ? { ownNote: body.ownNote } : {}) };
        b.researches.push(d);
        // Made from a suggestion: it is no longer suggested.
        if (b.suggest && typeof body.suggestion === 'string') {
            b.suggest.items = b.suggest.items.filter(x => x.id !== body.suggestion);
            b.suggest.rev = `${b.suggest.rev}+`;
        }
        // Made from a branch: its item in Awaiting action and its suggestion are answered.
        if (typeof body.branch === 'string') {
            b.waiting = b.waiting.filter(w => w.branch !== body.branch);
            if (b.suggest) b.suggest.items = b.suggest.items.filter(x => x.branch !== body.branch);
        }
        if (typeof body.moveTasks !== 'boolean') return { status: 200, body: { direction: d } };
        const moved = body.moveTasks ? b.preview?.move ?? 0 : 0;
        if (moved > 0) b.gathered[id] = moved;
        return { status: 200, body: { direction: d, moved } };
    }
    return { status: 404, body: { error: 'not.found' } };
}

/**
 * Follow a research live with the bridge above (`caps: null`: an older
 * research). Research links are recorded in `window.__launched` instead of
 * being opened.
 */
export async function followManaged(page: Page, opts: {
    researches?: Record<string, unknown>[];
    caps?: Record<string, unknown> | null;
    working?: Record<string, unknown>[];
    size?: { width: number; height: number };
    /** Reconnect every 250 ms (a test of the bridge going away). */
    fastReconnect?: boolean;
    /** `/status.features` (absent: none sent). */
    features?: string[];
    /** `/status.offLine` (absent: none sent). */
    offLine?: Record<string, unknown>;
    /** `/status.queue` (absent: one task of G0001). */
    queue?: Record<string, unknown>[];
    /** `/status.waiting` (absent: none). */
    waiting?: Record<string, unknown>[];
    /** The research's tree (absent: `GED`). */
    ged?: string;
    /** Who else is in which direction (absent: each direction's person only). */
    people?: Record<string, string[]>;
    /** `queue` is the whole queue, read by pages (`queue.page` should be in `features`). */
    paged?: boolean;
    /** Task numbers outside the queue and their state (`queue.search`'s `elsewhere`). */
    elsewhere?: Record<string, string>;
    /** Links the research announces besides `ALL_LINKS` (seeded and in `/status.links`). */
    links?: string[];
    /** `/status.busy` (absent: none sent). */
    busy?: { sessions: number; runs: number };
    /** `/status.work` (absent: none sent; `confirm`: whether the terminal asks before a run; `choices`: spec 181's offer). */
    work?: { gate: string | null; minutes: number; confirm?: 'ask' | 'no'; choices?: Record<string, unknown>; secondReader?: Record<string, unknown> };
    /** `/status.accepts` (absent: none sent). */
    accepts?: Record<string, unknown>;
    /** `GET readers` by its `source` / `media` (spec 193). */
    readers?: Record<string, unknown>;
    /** The research's name (`/status.tree.name`; absent: Fíškovi). */
    treeName?: string;
    /** `/status.verify`: facts waiting to be verified again (`verify` should be in `features`). */
    verify?: { waiting: number };
    /** `/status.runs` (spec 126 U10; `run.lines` should be in `features`; absent: none sent). */
    runs?: Record<string, unknown>[];
    /** `/status.runsEnded` (absent: none sent). */
    runsEnded?: Record<string, unknown>[];
    /** `/status.limits` without `running` (counted from `runs`; absent: none sent). */
    limits?: { maxRuns: number; cap: number };
    /** `/status.agents` (`run.agents` should be in `features`; absent: none sent). */
    agents?: Record<string, unknown>[];
    /** `POST directions/preview`'s answer (absent: nothing inside). */
    preview?: { inside: string[]; move: number };
    /** `/status.health` (absent: none sent). */
    health?: Record<string, unknown>;
    /** `/status.suggest` (spec 183; `directions.suggest` should be in `features`; absent: none sent). */
    suggest?: ManagedBridge['suggest'];
    /** The suggestions closed (`GET directions/suggest?closed=1`). */
    suggestClosed?: Record<string, unknown>[];
    /**
     * The research's history, newest first (absent: 404, no history): the plain `/log` gives its newest 500, as the
     * research does; with `log.since` in `features`, `?since=&until=` gives those of that period (both ends in it),
     * `logPage` at a time (default 500) with `cut` when the period holds more; a bad moment is 400 `log.since`.
     */
    log?: { entries: Record<string, unknown>[] };
    logPage?: number;
} = {}): Promise<ManagedBridge> {
    const links = [...ALL_LINKS, ...(opts.links ?? [])];
    await page.setViewportSize(opts.size ?? { width: 1440, height: 900 });
    if (opts.fastReconnect) {
        await page.addInitScript(() => { (globalThis as { __LIVE_RECONNECT_MS?: number }).__LIVE_RECONNECT_MS = 250; });
    }
    await page.addInitScript((links) => {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('strom-research-links', JSON.stringify({ actions: links, at: new Date().toISOString() }));
    }, links);
    const b: ManagedBridge = {
        researches: structuredClone(opts.researches ?? MANAGED_DIRECTIONS),
        caps: opts.caps === undefined ? CAPS : opts.caps,
        working: opts.working ?? [MANAGED_AGENT],
        writes: [], replies: [], statusAsks: 0, down: false,
        offLine: opts.offLine ? structuredClone(opts.offLine) : null,
        queue: structuredClone(opts.queue ?? [{ id: 'T0101', text: 'Matriky Smrkov', state: 'next', research: 'G0001' }]),
        waiting: structuredClone(opts.waiting ?? []),
        ...(opts.people ? { people: structuredClone(opts.people) } : {}),
        ...(opts.paged ? { paged: { rev: 1 } } : {}),
        queueReads: [],
        logReads: [],
        elsewhere: opts.elsewhere ?? {},
        queueReplies: [],
        queueHold: null,
        ...(opts.busy ? { busy: { ...opts.busy } } : {}),
        ...(opts.work ? { work: structuredClone(opts.work) } : {}),
        ...(opts.verify ? { verify: { ...opts.verify } } : {}),
        verifyAsks: [],
        ...(opts.runs ? { runs: structuredClone(opts.runs) } : {}),
        ...(opts.runsEnded ? { runsEnded: structuredClone(opts.runsEnded) } : {}),
        ...(opts.limits ? { limits: { ...opts.limits } } : {}),
        ...(opts.agents ? { agents: structuredClone(opts.agents) } : {}),
        ...(opts.preview ? { preview: structuredClone(opts.preview) } : {}),
        gathered: {},
        ...(opts.health ? { health: structuredClone(opts.health) } : {}),
        ...(opts.accepts ? { accepts: structuredClone(opts.accepts) } : {}),
        ...(opts.readers ? { readers: structuredClone(opts.readers), readersAsked: [] } : {}),
        ...(opts.suggest ? { suggest: structuredClone(opts.suggest), suggestClosed: structuredClone(opts.suggestClosed ?? []) } : {}),
    };
    if (opts.features?.includes('queue.next')) {
        b.queueNext = { base: b.queue.map(q => String(q.id)), at: new Map(), clock: 0 };
        // Tasks set by hand before, in the research's order: an earlier "next" set later, an earlier "last" set sooner.
        b.queue.forEach((q, i) => {
            if (q.own) b.queueNext!.at.set(String(q.id), new Date(Date.UTC(2026, 10, 13, 9, 0, q.own === 'next' ? 50 - i : i)).toISOString());
        });
    }
    if (opts.features?.includes('queue.bulk')) b.bulk = true;
    if (opts.features?.includes('queue.state') && b.queueNext) b.dropped = new Map();
    const pagedFeature = !!opts.features?.includes('queue.page');
    if (pagedFeature && b.paged) b.placed = true;
    const windowOf = (): Record<string, unknown>[] => {
        const all = queueWithPlaces(b);
        return [...all.filter(q => q.state === 'next').slice(0, QUEUE_WINDOW), ...all.filter(q => q.state === 'parked').slice(0, 6)];
    };
    const status = () => ({
        tree: { id: UUID, name: opts.treeName ?? 'Fíškovi' }, head: b.head ?? 'h1', persons: 4,
        working: b.working,
        waiting: b.waiting,
        // An older research cuts the queue to the same window, without places and counts.
        ...(b.paged ? {
            queue: windowOf().map(({ pos, ...q }) => (pagedFeature ? { ...q, ...(pos ? { pos } : {}) } : q)),
            queueMore: Math.max(0, b.queue.filter(q => q.state === 'next').length - QUEUE_WINDOW),
            ...(pagedFeature ? { queueCounts: queueCounts(b) } : {}),
        } : { queue: b.queue.map(({ whyBefore: _w, ...q }) => q) }),
        links: b.links ?? links,
        researches: b.researches,
        ...(b.busy ? { busy: b.busy } : {}),
        ...(b.work ? { work: b.work } : {}),
        ...(b.accepts ? { accepts: b.accepts } : {}),
        ...(b.verify ? { verify: { waiting: b.verify.waiting, asked: 0, images: 0, permission: 0, kept: 0, confirmed: 0 } } : {}),
        ...(b.runs ? { runs: b.runs } : {}),
        ...(b.runsEnded ? { runsEnded: b.runsEnded } : {}),
        ...(b.limits ? { limits: { ...b.limits, running: b.runs?.length ?? 0 } } : {}),
        ...(b.agents ? { agents: b.agents } : {}),
        ...(b.caps ? { caps: b.caps } : {}),
        ...(b.offLine ? { offLine: b.offLine } : {}),
        ...(b.health ? { health: b.health } : {}),
        ...(b.suggest ? { suggest: b.suggest } : {}),
        ...(opts.features ? { features: opts.features } : {}),
    });
    await page.route(`${BRIDGE}/**`, async (route) => {
        if (b.down) return route.abort('connectionrefused');
        const req = route.request();
        const path = new URL(req.url()).pathname.replace(/^\/[0-9a-f]+\//, '');
        if (path === 'status') {
            b.statusAsks++;
            // Held: a status asked once a write came (the app's next status), not the one asked right before it.
            if (b.statusHold && b.writes.length > b.statusHold.after) await b.statusHold.until;
            return route.fulfill(json(status()));
        }
        if (path === 'log' && opts.log) {
            const query = new URL(req.url()).searchParams;
            query.delete('app');
            b.logReads.push(query.toString());
            const since = query.get('since');
            const until = query.get('until');
            if (!opts.features?.includes('log.since') || (since === null && until === null)) {
                return route.fulfill(json({ ...opts.log, entries: opts.log.entries.slice(0, 500) }));
            }
            const from = since === null ? -Infinity : Date.parse(since);
            const to = until === null ? Infinity : Date.parse(until);
            if (Number.isNaN(from) || Number.isNaN(to) || to < from) return route.fulfill(json({ error: 'since', code: 'log.since' }, 400));
            const inside = opts.log.entries.filter(e => {
                const at = Date.parse(String(e.at));
                return at >= from && at <= to;
            });
            const n = opts.logPage ?? 500;
            return route.fulfill(json({ entries: inside.slice(0, n), ...(since ? { since } : {}), ...(until ? { until } : {}), ...(inside.length > n ? { cut: true } : {}) }));
        }
        if (path === 'tree.ged') return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/plain; charset=utf-8' }, body: opts.ged ?? GED });
        if (path === 'events') {
            return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: `event: hello\ndata: ${JSON.stringify(status())}\n\n${b.events?.splice(0).join('') ?? ''}` });
        }
        if (path === 'queue' && req.method() === 'GET') {
            const query = new URL(req.url()).searchParams;
            query.delete('app');
            b.queueReads.push(query.toString());
            if (b.queueHold) await b.queueHold;
            const r = b.queueReplies.shift() ?? queuePage(b, query, opts.features);
            return route.fulfill(json(r.body, r.status, r.headers));
        }
        if (path === 'readers' && b.readers) {
            const query = new URL(req.url()).searchParams;
            const of = query.get('source') ?? query.get('media') ?? '';
            b.readersAsked!.push(of);
            const said = b.readers[of];
            return route.fulfill(said ? json(said) : json({ error: 'readers.none' }, 404));
        }
        if (/^verify\//.test(path) && req.method() === 'POST') {
            b.verifyAsks.push(path);
            if (path === 'verify/stop' && b.verify) {
                const dropped = b.verify.waiting;
                b.verify.waiting = 0;
                return route.fulfill(json({ ok: true, dropped, facts: dropped }));
            }
            return route.fulfill(json({ ok: false, code: 'verify.unknown' }, 400));
        }
        if (/^(directions|offline|queue\/|waiting\/|runs\/|settings\/)/.test(path) || (path === 'queue' && req.method() === 'POST')) {
            const raw = req.postData();
            const body = raw ? JSON.parse(raw) as Record<string, unknown> : {};
            b.writes.push({ method: req.method(), path, body });
            if (b.orderWriteMs && /^queue\//.test(path)) await new Promise(res => setTimeout(res, b.orderWriteMs));
            const r = b.replies.shift() ?? answer(b, req.method(), path, body);
            return route.fulfill(json(r.body, r.status, r.headers));
        }
        return route.fulfill({ status: 404, headers: cors, body: '' });
    });
    await page.goto(`/strom.html?live=${encodeURIComponent(BRIDGE)}`);
    await expect(page.locator('#live-panel')).toBeVisible();
    await page.evaluate(() => {
        const launched: string[] = [];
        (window as unknown as { __launched: string[] }).__launched = launched;
        window.Strom.UI.handOverResearchLink = (url: string) => { launched.push(url); };
    });
    return b;
}

export const launchedLinks = (page: Page) => page.evaluate(() => (window as unknown as { __launched: string[] }).__launched);

export async function openOverview(page: Page): Promise<void> {
    await page.locator('#live-panel .live-panel-expand').click();
    await expect(page.locator('#research-overview')).toBeVisible();
}

export const overview = (page: Page) => page.locator('#research-overview');
export const directionRow = (page: Page, id: string) => overview(page).locator(`.research-direction[data-direction="${id}"]`);
/** The writes of the directions (no `GET /directions/people`). */
export const directionWrites = (b: ManagedBridge) => b.writes.filter(w => w.method === 'POST');
