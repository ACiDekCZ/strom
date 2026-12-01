import { expect, Page, Route } from '@playwright/test';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { openApp, card } from './helpers.js';

/**
 * A Strom Research bridge answered by page.route (a research that tells what
 * it has: `accepts`, `inbox`, `sends`), and a research tree opened from it —
 * shared by the research sync specs.
 */

export const UUID = '3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77';
export const HEAD = '3f2a9c1e5b7d';
export const NEW_HEAD = '9b8c7d6e5f40';
export const BRIDGE = 'http://127.0.0.1:5998/0123456789abcdef0123456789abcdef';
/** The same bridge after the research started again with a new token (N20, `rotated`). */
export const BRIDGE2 = 'http://127.0.0.1:5998/fedcba9876543210fedcba9876543210';
const cors = { 'access-control-allow-origin': '*' };

export function researchGed(head = HEAD, extra: string[] = []): string {
    return [
        '0 HEAD', '1 SOUR STROM_RESEARCH', '2 NAME Strom Research', '1 DATE 27 SEP 2026',
        `1 _STROM_TREE ${UUID}`, `1 _STROM_HEAD ${head}`, '1 _STROM_LINKS send open live app setup', '1 CHAR UTF-8', '1 NOTE Fíškovi',
        '0 @P0001@ INDI', '1 NAME Josef /Fíšek/', '1 SEX M', '1 REFN P0001', '2 TYPE strom-research', '1 FAMS @F0001@',
        '0 @P0002@ INDI', '1 NAME Anna /Svobodová/', '1 SEX F', '1 REFN P0002', '2 TYPE strom-research', '1 FAMS @F0001@',
        '0 @P0003@ INDI', '1 NAME Jan /Fíšek/', '1 SEX M', '1 REFN P0003', '2 TYPE strom-research', '1 FAMC @F0001@',
        ...extra,
        '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', '1 CHIL @P0003@',
        '0 @S0001@ SOUR', '1 TITL Oddací matrika Čapkov', '1 PAGE fol. 41', '1 REFN S0001', '1 TEXT Josef Fíšek a Anna', '1 _STROM_READ research',
        '0 TRLR',
    ].join('\n');
}

export async function dropFile(page: Page, name: string, content: string): Promise<void> {
    const dataTransfer = await page.evaluateHandle(({ name, content }) => {
        const dt = new DataTransfer();
        dt.items.add(new File([content], name, { type: 'text/plain' }));
        return dt;
    }, { name, content });
    await page.dispatchEvent('#tree-container', 'dragenter', { dataTransfer });
    await page.dispatchEvent('#tree-container', 'dragover', { dataTransfer });
    await page.dispatchEvent('#tree-container', 'drop', { dataTransfer });
}

/** What the fake bridge says and what it got. */
export interface FakeBridge {
    head: string;
    accepts: unknown;
    inbox: { tree: string; at: string; changes: number; sent: string }[];
    /** `client`: the browser that sent it (`_STROM_CLIENT` of the send, spec 094 K2.4); absent: none said (an older app or research). */
    sends: { intake: string; at: string; state: string; changes: number; tree: string; sent: string; decidedAt?: string; input?: string; reason?: string; conflicts?: unknown; client?: unknown }[];
    lastIntake: { id: string; at: string } | null;
    syncReply: { status: number; body: unknown };
    /** Answers to the next sends, first first (each taken once), before `syncReply` (e.g. one refusal, then the usual). */
    syncReplies?: { status: number; body: unknown }[];
    treeGed: string;
    down: boolean;
    links: string[];
    posts: string[];
    /** The query of each `POST /sync` (`?media=app&app=…`, spec 108), beside `posts`. */
    postQueries?: URLSearchParams[];
    /** The bridge takes this long to answer a send (ms). */
    syncDelayMs?: number;
    /** The bridge takes this long to give `tree.ged` (ms). */
    treeDelayMs?: number;
    /** Every `GET …/tree.ged` asked. */
    treeGets?: number;
    /** A write at once (the research's reply has `inbox: false` and no `pending`): the version it makes. */
    onWrite?: (posted: string) => { head: string; ged: string };
    /** The sends asked to be written again (`POST /sync/<R…>/again`), by their marks. */
    againAsks?: string[];
    /** More of the answer to a send written again (e.g. `applied`, `notWritten`), over the default one. */
    againReply?: Record<string, unknown>;
    /** Originals it has (by SHA-256) and the id it gives them. */
    mediaKnown: Map<string, string>;
    /** Every `PUT /media/<sha>`: the hash, the headers it carried and the body's size. */
    mediaPuts: { sha: string; headers: Record<string, string>; bytes: number }[];
    /** Every `GET /media/<sha>` asked. */
    mediaAsks: string[];
    /** Status of a PUT (200 = taken). */
    mediaPutStatus: number;
    /** The body of a PUT turned down (default `{error: 'no'}`; L3: `{error, code, text, params}`). */
    mediaPutReply?: unknown;
    /** Every `PUT /lists/<ref>` (spec 137 §6.6, `media.list` in `features`): the ref and the JSON body. */
    listPuts?: { ref: string; body: Record<string, unknown> }[];
    /** Status of a list PUT (default 200; 400 / 413 / 403: refused). */
    listPutStatus?: number;
    /** The next file with `X-Strom-List-Ref` answers `404 media.no-list` (the bridge lost the list), once. */
    listLostOnce?: boolean;
    /** Files it can serve in full (`GET /media/<sha>?file=1`); others answer 410. */
    mediaFiles: Map<string, { type: string; body: Buffer }>;
    /** Busy (starting up): every request answers 503 with Retry-After. */
    busy?: boolean;
    /** Every request it got (path, method). */
    seen?: string[];
    /** Every `POST /batch/<id>/done`: the batch and its body. */
    batchDone?: { id: string; body: Record<string, unknown> }[];
    /**
     * Files taken with `Prefer: respond-async` (202, `media.queued` in `features`, Strom Research 1.36), by hash:
     * written with their batch's close, which says in `files` what became of each.
     */
    mediaQueued?: Map<string, { batch: string; path: string }>;
    /** A queued file the close refuses (its `files[].refused`), by hash. */
    queuedRefuse?: Map<string, { code: string; why: string }>;
    /** Every `POST /media/known` (`media.known` in `features`): the hashes asked. */
    knownAsks?: string[][];
    /** Batches it reports in `/status.batches`. */
    batches?: unknown[];
    /** A file it has, sent again with a person or a note: it adds them to its input (`added`, Strom Research 1.12). */
    knownAdds?: boolean;
    /** The research's version it says in `/status` (`strom`). */
    strom?: string;
    /** Tasks waiting for the user (`/status.waiting`). */
    waiting?: unknown[];
    /** The research's history (`GET /log` `entries`, each its `via` when a send wrote it); unset: 404, an older bridge. */
    log?: unknown[];
    /** What the bridge says it can do (`/status.features`, 1.12.0-rc.20). */
    features?: string[];
    /** More fields of `/status` (e.g. `channel`, `linkScheme`). */
    statusExtra?: Record<string, unknown>;
    /**
     * The links the research took in the last minute (`/status.handoffs`, with `handoffs` in `features`; Strom
     * Research 1.35): a test puts a handed-over link's id here (`handedOff(page)`) to confirm it.
     */
    handoffs?: string[];
    /**
     * The books of the tasks (spec 105, `books` in `features`): `/status.books` (`books`; the part `books` of the light
     * status), every `POST /books` body (`posts`), written into `books.settings` and said back; `reply` answers instead.
     */
    books?: {
        books: Record<string, unknown>; posts: Record<string, unknown>[]; reply?: { status: number; body: unknown };
        /**
         * The whole book of an archive (spec 105 K6.2, K6.4; `books.whole`, `books.fix` in `features`): every `POST
         * /books/whole` body (`posts`) sets `own` of `books.archives[]`; every `POST /books/fix` body (`fixPosts`):
         * preview answers `preview`, apply with its stamp sets the archive's `fix` to 0 and `undoable` to the changes
         * (another stamp: 409 books.fix.changed), undo puts them back; `reply`/`fixReply` answer instead.
         */
        whole?: {
            posts: Record<string, unknown>[]; fixPosts: Record<string, unknown>[];
            preview?: { stamp: string; changes: Record<string, unknown>[]; left: Record<string, unknown>[] };
            reply?: { status: number; body: unknown }; fixReply?: { status: number; body: unknown };
            /** The status lags behind a switch (as the research's does for a few seconds): the answer says it, the status not yet. */
            lag?: boolean;
            /** The answer to `POST /books/whole` held until this settles (a slow write; the row says it is saving). */
            hold?: Promise<void>;
        };
    };
    /**
     * Who decides hypotheses (spec 060, `hypotheses.decide`): `/status.hypotheses.decide` (`decide`, not said
     * when unset); `POST /hypotheses` bodies (`writes`); `person` written at once, `agent` 403
     * `hypotheses.link` (the terminal confirms; a test does it by changing `decide`); `reply` answers instead.
     */
    hypotheses?: { decide?: string; writes: Record<string, unknown>[]; reply?: { status: number; body: unknown }; link?: string };
    /**
     * Census records (spec 106): `/status.census` (`census`, sent as it is — a test may break it; the app reads it
     * only with `census` in `features`), every `POST /census` body (`posts`). A valid `{on}` is written and said
     * back with `held` = `heldOff` while off (0 on); `replies` answer instead, first first (a refusal, a 200 of its own).
     */
    census?: FakeCensus;
    /**
     * Batches sorted by the agent by themselves (spec 130, `intake.auto` in `features`): `/status.intake` (`intake`,
     * sent as it is; unset: not said, as an archive), every `POST /intake` body (`posts`); a valid `{auto}` is written
     * and said back, `replies` answer instead. A batch's close says `auto` / `sort` and its tasks only when on.
     */
    intake?: FakeIntake;
    /**
     * Sorting with the agent without asking (spec 102 U8, `sort.confirm` in `features`): `/status.sort` (`sort`, sent
     * as it is; unset: not said), every `POST /settings/sort` body (`posts`). `{"confirm": "ask"}` is written;
     * `{"confirm": "no"}` while `ask` is refused 403 `sort.raise` with the terminal's command; the same value again
     * writes nothing; `replies` answer instead. With `sort.confirm.app` (spec 123 P2) `no` is written too, unless
     * `raiseReason` refuses it (403 `sort.raise` with that `reason`).
     */
    sortConfirm?: FakeSortConfirm;
    /**
     * Starting the agent without confirming (spec 123 P2, `run.confirm` in `features`): `/status.work.confirm`
     * (`confirm`; unset: not said), every `POST /settings/run` body (`posts`). `ask` and `no` are written (no commit,
     * no `head`), unless `raiseReason` refuses `no` (403 `run.raise`); `replies` answer instead.
     */
    runConfirm?: FakeRunConfirm;
    /** Stuck (SIGSTOP): `/status` never answers. */
    statusHang?: boolean;
    /**
     * Slow (a big research): `/status` answers once this promise is settled (the test settles it after
     * running the page's clock on as long as the research takes).
     */
    statusGate?: Promise<void>;
    /** How each `/status` was asked: `full`, or `parts` (`parts=1`, the light status). */
    statusAsks?: string[];
    /** Heavy parts read apart (`GET /status/<part>`, a bridge with `status.parts` in its features). */
    partReads?: string[];
    /** `/status` asks of this bridge on their way now, and the most at once so far. */
    statusOpen?: number;
    statusOpenMax?: number;
    /** `/status` answers with this code instead (404: an old token). */
    statusCode?: number;
    /** A send fails on the way (the connection drops). */
    syncAbort?: boolean;
    /** More of a written send's answer, made from what was posted (e.g. `ids` by its xrefs). */
    replyExtra?: (posted: string) => Record<string, unknown>;
    /**
     * The research started again with a new token (N20): the old address
     * (BRIDGE) is turned down, the new one (BRIDGE2) answers. Before, BRIDGE2 is turned down.
     */
    rotated?: boolean;
    /**
     * The token rotates right before this request: the next `POST /sync`, a `PUT /media`
     * after this many PUTs, or the next `POST /batch/<id>/done`.
     */
    rotateAt?: 'sync' | 'done' | number;
    /**
     * How an unknown token is turned down: 404 without a body (default — as Strom Research
     * does, so as not to tell the address is a bridge), or this status with a JSON error.
     */
    tokenRefusal?: number;
    /** The phone connection (`/phone*`, spec 012); its summary goes into `/status.phone` when `features` has `phone`. */
    phone?: FakePhone;
    /** Reading a document (`/read*`, spec 013); its readings go into `/status.reads`. */
    read?: FakeRead;
    /**
     * The family's material (`GET /material`, `POST /material/assign|hide|edit`, `?thumb=`, spec 017, 102).
     * Answered per `features`: `material.list`, `material.assign`, `material.thumb`.
     */
    material?: FakeMaterial;
    /** Writes the research committed so far (each moved `head`, see moveHead). */
    headMoves?: number;
    /**
     * History in the life timeline (spec 020): `GET /history`, `POST /history/hide`,
     * `POST /experiments`, and `/status.history.rev` + `/status.experiments.history`.
     * Gated by `features` like the research (HISTORY_FEATURES).
     */
    history?: FakeHistory;
    /**
     * Findings marked "not an error" (spec 021 §D): `POST /quality/dismiss` (with
     * `quality.dismiss` in `features`), `GET /quality` and `/status.quality.rev`
     * (with `quality.read`).
     */
    quality?: FakeQuality;
    /** Verdicts on possible duplicates (spec 021 §C): `POST /duplicates` with `duplicates.judge` in `features`. */
    duplicates?: FakeDuplicates;
    /**
     * Surname spellings the research suggests (spec 021 §A): `GET /surnames` with
     * `surnames.suggest` in `features` (`surnames.read`: it reads the groups' NOTEs).
     */
    surnames?: FakeSurnames;
    /** The research's tree fixes (`GET /fixes`, feature `fixes.list`). */
    fixes?: FakeFixes;
    /** Place identification (spec 034): `GET /places`, `POST /places/identify` with `places.identify` in `features`. */
    places?: FakePlaces;
    /** Confirming the research's transcript (spec 022): `POST /sources/confirm` with `sources.confirm` in `features`. */
    sourcesConfirm?: FakeSourcesConfirm;
    /** Splitting older locations (spec 075 §5): `GET/POST /sources/split`, `/sources/split/undo` with `sources.split` in `features`. */
    sourcesSplit?: FakeSourcesSplit;
    /**
     * Deleting a source in the research (spec 117): `POST /source/retract` (dry run and confirmed deletion) and
     * `POST /source/restore` with `source.retract` in `features` (without it: 404 without a body, a bridge without the route).
     */
    sourceRetract?: FakeSourceRetract;
    /**
     * "Research on" (spec 064): `/status.live` and `POST /live {"idleMinutes"}` with `live.idle` in `features`,
     * `POST /live {"do": "stop"}` with `live.stop` (202, then the bridge is down).
     */
    live?: FakeLive;
}

/** Census records of the fake bridge (spec 106 §2.1–2.2). */
export interface FakeCensus {
    census: unknown;
    /** The census tasks set aside while census is off (`held` after a write that switched it off). */
    heldOff: number;
    posts: unknown[];
    replies: { status: number; body: unknown }[];
}

/** The research's setting of sorting closed batches (spec 130). */
export interface FakeIntake {
    intake?: unknown;
    posts: unknown[];
    replies: { status: number; body: unknown }[];
}

/** The research's setting of sorting with the agent without asking (spec 102 U8). */
export interface FakeSortConfirm {
    sort?: unknown;
    posts: unknown[];
    replies: { status: number; body: unknown }[];
    raiseReason?: 'device' | 'browser';
}

/** The computer's setting of starting the agent without confirming (spec 123 P2). */
export interface FakeRunConfirm {
    confirm?: 'ask' | 'no';
    posts: unknown[];
    replies: { status: number; body: unknown }[];
    raiseReason?: 'device' | 'browser';
}

/** A computer whose app actions starting the agent ask in the research terminal first (`ask`) or not (`no`). */
export function fakeRunConfirm(confirm: 'ask' | 'no'): FakeRunConfirm {
    return { confirm, posts: [], replies: [] };
}

/** A research whose Sort with the agent asks for the cost each time (`ask`, the default) or not (`no`). */
export function fakeSortConfirm(confirm: 'ask' | 'no'): FakeSortConfirm {
    return { sort: { confirm }, posts: [], replies: [] };
}

/** A research that sorts closed batches by itself (`auto`) or not (off, the default). */
export function fakeIntake(auto: boolean): FakeIntake {
    return { intake: { auto }, posts: [], replies: [] };
}

/** A research's census records: off with `held` tasks set aside (on: `held` 0). */
export function fakeCensus(on: boolean, held = 0): FakeCensus {
    return { census: { on, held: on ? 0 : held }, heldOff: held, posts: [], replies: [] };
}

/** The bridge's live choice and what was posted to `/live` (ZADANI_VYZKUM vyzkum-zapnuty, "Odpověď výzkumu"). */
export interface FakeLive {
    idleMinutes: number;
    idleChoices?: number[];
    /** Every `POST /live` body, parsed. */
    writes: Record<string, unknown>[];
    /** An answer instead (e.g. 503 `research.busy`). */
    reply?: { status: number; body: unknown };
}

/**
 * The research's sources as it holds who read them (`_STROM_READ`, `_CONF`, `_TXT`), the bodies
 * of `POST /sources/confirm` (`writes`) and, with `reply`, an answer instead (ZADANI 022 "Odpověď výzkumu").
 */
export interface FakeSourcesConfirm {
    writes: Record<string, unknown>[];
    sources: Record<string, { read: string; conf?: string; txt: string }>;
    reply?: { status: number; body: unknown };
    /** The day a confirmation is written with. */
    day?: string;
}

/** The research's places (ZADANI_VYZKUM ztotozneni-mist, "Odpověď výzkumu"). */
export interface FakePlaces {
    /** The body of `GET /places` ({rev, places, forms, queue, counts}). */
    reply: Record<string, unknown>;
    /** How many times `GET /places` was asked. */
    reads: number;
    /** Every `POST /places/identify` body, parsed. */
    identify: Record<string, unknown>[];
    /** The answer to `POST /places/identify` (default: every form queued or cancelled, nothing skipped). */
    identifyReply?: (body: Record<string, unknown>) => { status: number; body: unknown };
    /** Every `POST /places/answer` body, parsed (`places.answer` in `features`). */
    answers: Record<string, unknown>[];
    /** Every `POST /places/undo` body, parsed (`places.undo` in `features`). */
    undos: Record<string, unknown>[];
    /**
     * The answer to `POST /places/answer` (default: the questions answered go
     * from `/status.waiting`, one undo id per step; `dry`: 3 facts a place).
     */
    answerReply?: (body: Record<string, unknown>) => { status: number; body: unknown } | null;
    /** The answer to `POST /places/undo` (default: the step's questions come back to `/status.waiting`). */
    undoReply?: (body: Record<string, unknown>) => { status: number; body: unknown } | null;
    /** What each undo id took out of `/status.waiting`. */
    steps?: Map<string, unknown[]>;
}

export function fakePlaces(init: Partial<FakePlaces> = {}): FakePlaces {
    return { reply: { rev: 'p1', places: {}, forms: {} }, reads: 0, identify: [], answers: [], undos: [], ...init };
}

/** The default `POST /places/answer`: answered questions leave the waiting list, an undo id per step. */
function answerPlaces(b: FakeBridge, p: FakePlaces, body: Record<string, unknown>): { status: number; body: unknown } {
    const ids = typeof body.place === 'string' ? [body.place] : Array.isArray(body.places) ? body.places as string[] : [];
    if (body.dry) return { status: 200, body: { places: ids.length, facts: ids.length * 3 } };
    const waiting = b.waiting ?? [];
    const taken = waiting.filter(w => ids.includes((w as { id?: string }).id ?? ''));
    b.waiting = waiting.filter(w => !taken.includes(w));
    p.steps ??= new Map();
    const undo = `U${p.steps.size + 1}`;
    p.steps.set(undo, taken);
    return typeof body.place === 'string'
        ? { status: 200, body: { ok: true, place: { id: body.place, names: ['Horní Lhota'], state: 'identified' }, undo } }
        : { status: 200, body: { ok: true, done: taken.map(w => (w as { id: string }).id), skipped: [], undo } };
}

/** The answer to `/places*` (null: not it; 404 when not said in `features`). */
function servePlaces(b: FakeBridge, method: string, url: URL, posted: string | null): { status: number; body: unknown } | null {
    if (!/\/places(\/identify|\/answer|\/undo)?$/.test(url.pathname)) return null;
    const p = b.places;
    const has = (f: string): boolean => (b.features ?? []).includes(f);
    if (url.pathname.endsWith('/answer') || url.pathname.endsWith('/undo')) {
        const answer = url.pathname.endsWith('/answer');
        if (!p || !has(answer ? 'places.answer' : 'places.undo')) return { status: 404, body: { error: 'unknown' } };
        if (method !== 'POST') return { status: 405, body: { error: 'method' } };
        const body = JSON.parse(posted ?? '{}') as Record<string, unknown>;
        if (answer) {
            p.answers.push(body);
            return p.answerReply?.(body) ?? answerPlaces(b, p, body);
        }
        p.undos.push(body);
        const own = p.undoReply?.(body);
        if (own) return own;
        const back = p.steps?.get(String(body.undo));
        if (!back) return { status: 409, body: { code: 'places.undo.later', error: 'later' } };
        p.steps!.delete(String(body.undo));
        b.waiting = [...back, ...(b.waiting ?? [])];
        return { status: 200, body: { ok: true } };
    }
    if (!p || !has('places.identify')) return { status: 404, body: { error: 'unknown' } };
    if (method === 'GET' && url.pathname.endsWith('/places')) {
        p.reads++;
        return { status: 200, body: p.reply };
    }
    if (method !== 'POST' || !url.pathname.endsWith('/identify')) return { status: 405, body: { error: 'method' } };
    const body = JSON.parse(posted ?? '{}') as Record<string, unknown>;
    p.identify.push(body);
    if (p.identifyReply) return p.identifyReply(body);
    const n = Array.isArray(body.forms) ? body.forms.length : 3;
    return body.do === 'cancel'
        ? { status: 200, body: { ok: true, queued: 0, cancelled: n, skipped: [] } }
        : { status: 200, body: { ok: true, queued: n, skipped: [] } };
}

/** The research's tree fixes (`GET /fixes`, ZADANI_VYZKUM akce-z-aplikace §1). */
export interface FakeFixes {
    rev: string;
    fixes: Record<string, unknown>[];
    /** How many times `GET /fixes` was asked. */
    asks: number;
}

export function fakeFixes(init: Partial<FakeFixes> = {}): FakeFixes {
    return { rev: 'f1', fixes: [], asks: 0, ...init };
}

/** The answer to `GET /fixes` (null: not it; 404 when not said in `features`). */
function serveFixes(b: FakeBridge, method: string, url: URL): { status: number; body: unknown } | null {
    const f = b.fixes;
    const rest = url.pathname.replace(/^\/[^/]+/, '');
    if (!f || rest !== '/fixes') return null;
    if (method !== 'GET' || !(b.features ?? []).includes('fixes.list')) {
        return { status: 404, body: { error: 'Not found.', code: 'route.unknown' } };
    }
    f.asks += 1;
    return { status: 200, body: { rev: f.rev, fixes: f.fixes } };
}

/** The research's spelling suggestions (`GET /surnames`, R1). */
export interface FakeSurnames {
    rev: string;
    groups: { forms: string[]; at?: string; by?: 'app' | 'research'; id?: string }[];
    rejected: { forms: string[]; at?: string; by?: 'app' | 'research'; id?: string }[];
    suggestions: Record<string, unknown>[];
    truncated?: boolean;
    /** How many times `GET /surnames` was asked. */
    asks: number;
    /** The next answers instead (e.g. 503 research.busy with Retry-After), one per request, taken in turn. */
    replies?: { status: number; body: unknown; retryAfter?: string }[];
    /** Until this resolves, no answer goes (the app shows it is loading). */
    hold?: Promise<void>;
}

export function fakeSurnames(init: Partial<FakeSurnames> = {}): FakeSurnames {
    return { rev: 's1', groups: [], rejected: [], suggestions: [], asks: 0, ...init };
}

/** The answer to `GET /surnames` (null: not it; 404 when not said in `features`). */
async function serveSurnames(b: FakeBridge, method: string, url: URL): Promise<{ status: number; body: unknown; retryAfter?: string } | null> {
    const s = b.surnames;
    const rest = url.pathname.replace(/^\/[^/]+/, '');
    if (!s || rest !== '/surnames') return null;
    if (method !== 'GET' || !(b.features ?? []).includes('surnames.suggest')) {
        return { status: 404, body: { error: 'Not found.', code: 'route.unknown' } };
    }
    s.asks += 1;
    if (s.hold) await s.hold;
    const next = s.replies?.shift();
    if (next) return next;
    return {
        status: 200,
        body: { rev: s.rev, groups: s.groups, rejected: s.rejected, suggestions: s.suggestions, state: { truncated: !!s.truncated } },
    };
}

/** The research's marks of the tree check (`/quality`). */
export interface FakeQuality {
    rev: string;
    dismissed: { kind: string; persons: string[]; subject?: string; at?: string; by?: 'research' | 'app' }[];
    /** Bodies of every `POST /quality/dismiss`. */
    posts: Record<string, unknown>[];
    /** A write answers this instead (e.g. 503 research.busy), until taken away. */
    writeReply?: { status: number; body: unknown };
}

export function fakeQuality(init: Partial<FakeQuality> = {}): FakeQuality {
    return { rev: 'q1', dismissed: [], posts: [], ...init };
}

/** The research's verdicts on pairs of its people (`POST /duplicates`). */
export interface FakeDuplicates {
    /** By the pair as "Pa|Pb" (sorted): the verdict's fields (`verdict`, `reason`, `years`, …); others: `unknown-person`. */
    verdicts: Record<string, Record<string, unknown>>;
    /** The pairs of every request. */
    asks: string[][][];
    /** A request answers this instead (e.g. 503 research.busy). */
    reply?: { status: number; body: unknown };
    /** The answer comes this much later (ms). */
    delayMs?: number;
    /** Until this resolves, no answer goes (the app waits). */
    hold?: Promise<void>;
}

export function fakeDuplicates(init: Partial<FakeDuplicates> = {}): FakeDuplicates {
    return { verdicts: {}, asks: [], ...init };
}

/** The answer to `POST /duplicates` (null: not it; 404 when not said in `features`). */
async function serveDuplicates(b: FakeBridge, method: string, url: URL, posted: string | null): Promise<{ status: number; body: unknown } | null> {
    const d = b.duplicates;
    const rest = url.pathname.replace(/^\/[^/]+/, '');
    if (!d || rest !== '/duplicates') return null;
    if (method !== 'POST' || !(b.features ?? []).includes('duplicates.judge')) {
        return { status: 404, body: { error: 'Not found.', code: 'route.unknown' } };
    }
    let pairs: string[][] = [];
    try { pairs = (JSON.parse(posted ?? '{}') as { pairs?: string[][] }).pairs ?? []; } catch { /* keep empty */ }
    d.asks.push(pairs);
    if (d.hold) await d.hold;
    if (d.delayMs) await new Promise(r => setTimeout(r, d.delayMs));
    if (d.reply) return d.reply;
    return {
        status: 200,
        body: {
            rev: b.head,
            verdicts: pairs.map(pair => {
                const v = d.verdicts[[...pair].sort().join('|')];
                return v ? { pair, ...v } : { pair, reason: 'unknown-person' };
            }),
        },
    };
}

/** The answer to `/quality*` (null: not one of them; 404 when not said in `features`). */
/** `POST /hypotheses {decide}` (spec 060; 404 without `hypotheses.decide` in `features`). */
function serveHypotheses(b: FakeBridge, method: string, url: URL, posted: string | null): { status: number; body: unknown } | null {
    const hy = b.hypotheses;
    const rest = url.pathname.replace(/^\/[^/]+/, '');
    if (!hy || rest !== '/hypotheses') return null;
    if (method !== 'POST' || !(b.features ?? []).includes('hypotheses.decide')) return { status: 404, body: { error: 'Not found.', code: 'route.unknown' } };
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(posted ?? '{}'); } catch { /* keep empty */ }
    hy.writes.push(body);
    if (hy.reply) return hy.reply;
    if (body.decide === 'agent') {
        const error = 'The research confirms this choice in its terminal.';
        return { status: 403, body: { error, text: error, code: 'hypotheses.link', link: hy.link ?? `strom-research://hypotheses?tree=${UUID}&decide=agent` } };
    }
    if (body.decide !== 'person') return { status: 400, body: { error: 'The request is not one the research reads.', code: 'hypotheses.invalid' } };
    hy.decide = 'person';
    return { status: 200, body: { ok: true, decide: 'person' } };
}

/**
 * `POST /sources/confirm {source, txt, confirm}` as the research answers it (core/live.ts confirmWrite):
 * 404 without `sources.confirm`; the write moves the head and the tree's file says the new reading.
 */
function serveSourcesConfirm(b: FakeBridge, method: string, url: URL, posted: string | null): { status: number; body: unknown } | null {
    const sc = b.sourcesConfirm;
    const rest = url.pathname.replace(/^\/[^/]+/, '');
    if (!sc || rest !== '/sources/confirm') return null;
    if (method !== 'POST' || !(b.features ?? []).includes('sources.confirm')) return { status: 404, body: { error: 'Not found.', code: 'route.unknown' } };
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(posted ?? '{}'); } catch { /* keep empty */ }
    sc.writes.push(body);
    if (sc.reply) return sc.reply;
    const id = String(body.source ?? '');
    if (!/^S\d+$/.test(id) || typeof body.txt !== 'string' || typeof body.confirm !== 'boolean') {
        return { status: 400, body: { error: 'The request is not one the research reads.', code: 'confirm.invalid' } };
    }
    const s = sc.sources[id];
    if (!s) return { status: 404, body: { error: 'No such source.', code: 'confirm.none' } };
    if (s.txt !== body.txt) {
        const error = 'The transcription changed in the research meanwhile.';
        return { status: 409, body: { error, text: error, code: 'confirm.changed', txt: s.txt } };
    }
    const confirmed = s.read === 'both' && !!s.conf;
    const said = () => ({ ok: true, source: id, read: s.read, ...(s.conf ? { conf: s.conf } : {}), txt: s.txt });
    if (body.confirm ? confirmed : s.read === 'research') return { status: 200, body: { ...said(), head: b.head, parent: b.head } };
    if (body.confirm ? s.read !== 'research' : !confirmed) {
        return { status: 409, body: { error: 'Not the research\'s reading.', code: 'confirm.reader' } };
    }
    if (body.confirm) { s.read = 'both'; s.conf = sc.day ?? '2026-11-06'; } else { s.read = 'research'; delete s.conf; }
    const parent = b.head;
    const head = moveHead(b);
    const tags = [`1 _STROM_READ ${s.read}`, ...(s.conf ? [`2 _CONF ${s.conf}`] : []), `2 _TXT ${s.txt}`].join('\n');
    b.treeGed = b.treeGed.replace(new RegExp(`(0 @${id}@ SOUR[\\s\\S]*?)1 _STROM_READ \\S+(?:\\n2 _(?:CONF|TXT) \\S+)*`), `$1${tags}`);
    return { status: 200, body: { ...said(), head, parent } };
}

/** A queued answer of `/source/*` (instead of the research's own): for the next dry run, deletion or restore. */
export interface FakeSourceRetractReply {
    on: 'dry' | 'retract' | 'restore';
    status: number;
    body?: unknown;
    /** No answer at all (the connection refused). */
    abort?: boolean;
}

/**
 * The research's side of deleting a source (ZADANI_VYZKUM smazani-pramene, contract U3): its list of impacts
 * per source (`impacts`, the bridge's raw JSON), what was asked (`asks`), answers queued instead (`replies`),
 * an answer held until released (`hold`). A confirmed deletion takes the source's record and its citations
 * out of the tree's file and moves the head; Undo puts the file as it was back (a new head).
 */
export interface FakeSourceRetract {
    impacts: Record<string, Record<string, unknown>>;
    asks: { on: 'dry' | 'retract' | 'restore'; body: Record<string, unknown> }[];
    replies: FakeSourceRetractReply[];
    hold?: Promise<void> | null;
    /** The confirmations given (the last one of each preview holds). */
    confirms?: string[];
    /** The tree's file before each deletion, by the source. */
    before?: Record<string, string>;
    /** Undo's `skipped` (default: none). */
    skipped?: unknown[];
}

export function fakeSourceRetract(init: Partial<FakeSourceRetract> = {}): FakeSourceRetract {
    return { impacts: {}, asks: [], replies: [], ...init };
}

/** The tree's file without a source: its record and every citation of it (with the citation's own lines). */
export function gedWithoutSource(ged: string, xref: string): string {
    const out: string[] = [];
    let skip = -1;
    for (const line of ged.split('\n')) {
        const level = Number(line.split(' ', 1)[0]);
        if (skip >= 0 && level > skip) continue;
        skip = -1;
        if (line === `0 @${xref}@ SOUR` || new RegExp(`^\\d+ SOUR @${xref}@$`).test(line)) {
            skip = level;
            continue;
        }
        out.push(line);
    }
    return out.join('\n');
}

/** `POST /source/retract` and `/source/restore` as the research answers them (null: not one of them). */
async function serveSourceRetract(b: FakeBridge, method: string, url: URL, posted: string | null): Promise<{ status: number; body: unknown; abort?: boolean } | null> {
    const sr = b.sourceRetract;
    const rest = url.pathname.replace(/^\/[^/]+/, '');
    if (rest !== '/source/retract' && rest !== '/source/restore') return null;
    if (!sr || method !== 'POST' || !(b.features ?? []).includes('source.retract')) return { status: 404, body: '' };
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(posted ?? '{}'); } catch { /* keep empty */ }
    const on = rest === '/source/restore' ? 'restore' : body.dryRun === true ? 'dry' : 'retract';
    sr.asks.push({ on, body });
    if (sr.hold) await sr.hold;
    const at = sr.replies.findIndex(r => r.on === on);
    if (at >= 0) {
        const reply = sr.replies.splice(at, 1)[0];
        return { status: reply.status, body: reply.body ?? {}, ...(reply.abort ? { abort: true } : {}) };
    }
    const ids = Array.isArray(body.sources) ? body.sources.map(String) : [];
    if (!ids.length || ids.some(id => !/^S\d+$/.test(id))) return { status: 400, body: { error: 'Bad request.', code: 'source.body' } };
    const xrefOf = (id: string) => new RegExp(`0 @([^@]+)@ SOUR\\n(?:[1-9].*\\n)*?1 REFN ${id}\\b`).exec(b.treeGed)?.[1] ?? null;
    if (on === 'restore') {
        const before = ids.map(id => sr.before?.[id]).find(Boolean);
        if (!before) return { status: 409, body: { error: 'Not retracted.', code: 'source.notRetracted', params: { id: ids[0] } } };
        for (const id of ids) delete sr.before![id];
        const parent = b.head;
        b.treeGed = before;
        const head = moveHead(b);
        return { status: 200, body: { restored: ids, citations: 3, skipped: sr.skipped ?? [], head, parent } };
    }
    const missing = ids.find(id => !xrefOf(id));
    if (missing) {
        return sr.before?.[missing]
            ? { status: 409, body: { error: 'Already retracted.', code: 'source.retracted', params: { id: missing } } }
            : { status: 404, body: { error: 'No such source.', code: 'source.unknown', params: { id: missing } } };
    }
    const impacts = ids.map(id => sr.impacts[id] ?? { id, title: id, counts: {} });
    if (on === 'dry') {
        const confirm = `c${(sr.confirms ??= []).length + 1}-${ids.join('.')}`;
        sr.confirms.push(confirm);
        return { status: 200, body: { dryRun: true, sources: ids, impacts, confirm } };
    }
    if (typeof body.confirm !== 'string' || body.confirm !== sr.confirms?.[sr.confirms.length - 1]) {
        return { status: 400, body: { error: 'The confirmation does not hold.', code: 'source.body' } };
    }
    const parent = b.head;
    for (const id of ids) {
        (sr.before ??= {})[id] = b.treeGed;
        b.treeGed = gedWithoutSource(b.treeGed, xrefOf(id)!);
    }
    const head = moveHead(b);
    return { status: 200, body: { sources: ids, retracted: ids, impacts, head, parent } };
}

/** The research's split of older locations (spec 075 §5, ZADANI_VYZKUM citace-pole, Odpověď výzkumu D). */
export interface FakeSourcesSplit {
    /** Every source the split changes now (`{source, title, before, after}`); GET gives the first 10, `?all=1` all. */
    rows: unknown[];
    unrecognized?: number;
    /** The locations not recognised it names (research 1.31+; absent: the field is not sent). */
    unrecognizedExamples?: string[];
    /** The preview's mark; another one posted: 409 `source.split.plan`. */
    plan: string;
    /** The splits it can undo, newest first. */
    undos: { id: string; at: string; sources: number }[];
    /** The research's file after the split (its head line set by moveHead); the file before comes back on undo. */
    splitGed?: string;
    /** Every GET (`''` or `'all'`), every POST body, every undo body. */
    gets: string[];
    posts: Record<string, unknown>[];
    undoPosts: Record<string, unknown>[];
    /** Answers instead of the default, taken one by one from the front. */
    getReplies?: { status: number; body: unknown }[];
    postReplies?: { status: number; body: unknown }[];
    undoReplies?: { status: number; body: unknown }[];
    /** The split takes this long (ms of real time). */
    delayMs?: number;
    /** The rows and the file before the last split (undo puts them back). */
    before?: { rows: unknown[]; ged: string };
}

export function fakeSourcesSplit(init: Partial<FakeSourcesSplit> = {}): FakeSourcesSplit {
    return { rows: [], plan: '0123456789abcdef', undos: [], gets: [], posts: [], undoPosts: [], ...init };
}

/** The preview as the research answers GET /sources/split (core/live.ts splitPreview). */
function splitPreviewOf(sp: FakeSourcesSplit, all: boolean): Record<string, unknown> {
    return { split: all ? sp.rows : sp.rows.slice(0, 10), count: sp.rows.length, unrecognized: sp.unrecognized ?? 0,
        ...(sp.unrecognizedExamples ? { unrecognizedExamples: sp.unrecognizedExamples } : {}), nothing: 0, undos: sp.undos, plan: sp.plan };
}

/** `/sources/split*` as the research answers them (null: not it; 404 without `sources.split`). */
async function serveSourcesSplit(b: FakeBridge, method: string, url: URL, posted: string | null): Promise<{ status: number; body: unknown } | null> {
    const sp = b.sourcesSplit;
    const rest = url.pathname.replace(/^\/[^/]+/, '');
    if (!sp || (rest !== '/sources/split' && rest !== '/sources/split/undo')) return null;
    if (!(b.features ?? []).includes('sources.split')) return { status: 404, body: { error: 'Not found.', code: 'route.unknown' } };
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(posted ?? '{}'); } catch { /* keep empty */ }
    if (rest === '/sources/split' && method === 'GET') {
        const all = url.searchParams.get('all') === '1';
        sp.gets.push(all ? 'all' : '');
        return sp.getReplies?.shift() ?? { status: 200, body: splitPreviewOf(sp, all) };
    }
    if (method !== 'POST') return { status: 404, body: { error: 'Not found.', code: 'route.unknown' } };
    if (rest === '/sources/split') {
        sp.posts.push(body);
        if (sp.delayMs) await new Promise(resolve => setTimeout(resolve, sp.delayMs));
        const reply = sp.postReplies?.shift();
        if (reply) return reply;
        if (body.plan !== sp.plan) {
            return { status: 409, body: { error: 'the split would now do otherwise', code: 'source.split.plan', preview: splitPreviewOf(sp, false) } };
        }
        const n = sp.rows.length;
        const parent = b.head;
        sp.before = { rows: sp.rows, ged: b.treeGed };
        if (sp.splitGed) b.treeGed = sp.splitGed;
        const head = moveHead(b);
        const undo = `20261111101500-${(0xa1b2c0 + sp.undos.length).toString(16)}`;
        sp.undos = [{ id: undo, at: '2026-11-11T10:15:00.000Z', sources: n }, ...sp.undos];
        sp.rows = [];
        return { status: 200, body: { done: { split: n }, undo, head, parent } };
    }
    sp.undoPosts.push(body);
    const reply = sp.undoReplies?.shift();
    if (reply) return reply;
    if (!sp.undos.length || body.undo !== sp.undos[0].id) return { status: 404, body: { error: 'no such split', code: 'source.split.undo' } };
    const parent = b.head;
    const restored = sp.undos[0].sources;
    if (sp.before) {
        sp.rows = sp.before.rows;
        b.treeGed = sp.before.ged;
        sp.before = undefined;
    }
    const head = moveHead(b);
    sp.undos = sp.undos.slice(1);
    return { status: 200, body: { undone: { restored }, head, parent } };
}

function serveQuality(b: FakeBridge, method: string, url: URL, posted: string | null): { status: number; body: unknown } | null {
    const q = b.quality;
    const rest = url.pathname.replace(/^\/[^/]+/, '');
    if (!q || (rest !== '/quality' && rest !== '/quality/dismiss')) return null;
    const features = b.features ?? [];
    const unknown = { status: 404, body: { error: 'Not found.', code: 'route.unknown' } };
    if (rest === '/quality') {
        if (method !== 'GET' || !features.includes('quality.read')) return unknown;
        return { status: 200, body: { rev: q.rev, dismissed: q.dismissed } };
    }
    if (method !== 'POST' || !features.includes('quality.dismiss')) return unknown;
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(posted ?? '{}'); } catch { /* keep empty */ }
    q.posts.push(body);
    if (q.writeReply) return q.writeReply;
    const persons = Array.isArray(body.persons) ? (body.persons as string[]).slice().sort() : [];
    const same = (m: FakeQuality['dismissed'][number]): boolean =>
        m.kind === body.kind && JSON.stringify([...m.persons].sort()) === JSON.stringify(persons) && (m.subject ?? '') === (body.subject ?? '');
    q.dismissed = q.dismissed.filter(m => !same(m));
    if (body.do !== 'undo') {
        q.dismissed.push({ kind: String(body.kind), persons, ...(typeof body.subject === 'string' ? { subject: body.subject } : {}), at: new Date().toISOString(), by: 'app' });
    }
    q.rev = `q${q.posts.length + 1}`;
    return { status: 200, body: { ok: true, rev: q.rev } };
}

/** Everything the research says of the history layer (`/status.features`). */
export const HISTORY_FEATURES = ['history.events', 'history.hide', 'experiments', 'experiments.off', 'experiments.link', 'tree.state'];

/** The research's events of the time for the tree, and what it was asked. */
export interface FakeHistory {
    /**
     * The `GET /history` body (its `hidden` follows the hidings). R1 (`fakeHistoryR1`):
     * `regions`, the places' regions / persons / ids, `deleted`, `suggest`.
     */
    payload: {
        state: Record<string, unknown>; events: unknown[]; places: Record<string, Record<string, unknown>>; hidden: Record<string, unknown>[]; lang?: string;
        regions?: Record<string, Record<string, unknown>>; deleted?: Record<string, unknown>[]; suggest?: string[];
    };
    /** `/status.history.rev` (a hiding or a switch-off changes it). */
    rev: string;
    /** `/status.experiments.history`: the research looks for events for the tree. */
    searching: boolean;
    /**
     * `experiments.split` (spec 020 K8): `/status.experiments.regions` / `.places`, said when both are set;
     * `POST /experiments {"regions"|"places": false}` switches one off, `/history/first` and
     * `/history/place` answer 409 history.off while theirs is off.
     */
    split?: { regions: boolean; places: boolean };
    /** Every `GET /history`. */
    reads: number;
    /** Every `POST /history/hide` body. */
    hides: Record<string, unknown>[];
    /** Every `POST /experiments` body. */
    offs: Record<string, unknown>[];
    /** `POST /history/hide` answers this instead. */
    hideReply?: { status: number; body: unknown };
    /** `POST /experiments` answers this instead. */
    offReply?: { status: number; body: unknown };
    /** `/status.experiments.historyPace` (read by the app with `experiments.pace` in `features`). */
    pace?: 'sometimes' | 'rare' | 'idle';
    /** `/status.history.placeEstimate` (R6; read with `history.place`). */
    placeEstimate?: { minutes: [number, number]; usd?: [number, number] };
    /** `/status.stories.history` (R7; read with `stories.history`). */
    stories?: boolean;
    /** Bodies of the manager's writes (R1–R7), by route: `first`, `skip`, `delete`, `map`, `place`, `stories`. */
    writes: Record<FakeHistoryWrite, Record<string, unknown>[]>;
    /** A route answers this instead (busy: `{status: 503, body: {code: 'research.busy'}}`), until taken away. */
    writeReply?: Partial<Record<FakeHistoryWrite, { status: number; body: unknown }>>;
    /** Events deleted from here (kept for `do: "restore"`); an event deleted by the research's agent: `retracted`. */
    removed?: Map<string, { event: Record<string, unknown>; places: string[] }>;
    retracted?: string[];
    /**
     * spec 035 (`history.kinds`): the kinds searched (`/status.experiments.kinds`), whether the tree has
     * its own choice (`kindsOwn`) and the computer's default (`kindsDefault`). A test "confirms in the
     * terminal" by changing it (and polling).
     */
    kinds?: { kinds: string[]; own: boolean; def: string[] };
    /** Every `POST /history/kinds` body. */
    kindsWrites?: Record<string, unknown>[];
    /** `POST /history/kinds` answers this instead (503 / 500 / …). */
    kindsReply?: { status: number; body: unknown };
    /** spec 035 (`history.align`): the alignment's preview, its writes and its undo. */
    align?: FakeAlign;
}

/** The fake research's alignment (`GET /history/align`, `POST /history/align`, `/history/align/undo`). */
export interface FakeAlign {
    /** Regions and places a kind added would be searched in (filtered by the kinds added). */
    backfill: { region?: string; place?: string; label: string; kinds: string[] }[];
    /** Sessions per region or place to search (default 1). */
    sessionsEach?: number;
    /** The `kinds` of every `GET /history/align` ('' = without). */
    reads: string[];
    /** Every `POST /history/align` body; every undo body. */
    posts: Record<string, unknown>[];
    undos: Record<string, unknown>[];
    /** Answers instead (preview, alignment, undo). */
    previewReply?: { status: number; body: unknown };
    reply?: { status: number; body: unknown };
    undoReply?: { status: number; body: unknown };
    /** Undo ids taken back already. */
    undone?: string[];
}

export function fakeAlign(init: Partial<FakeAlign> = {}): FakeAlign {
    return {
        backfill: [
            { region: 'cz-capkov', label: 'Čapkovsko', kinds: ['law', 'economy', 'war', 'epidemic', 'census', 'state', 'emigration', 'disaster', 'other'] },
            { place: 'L0001', label: 'Čapkov', kinds: ['law', 'economy'] },
        ],
        reads: [], posts: [], undos: [],
        ...init,
    };
}

/** All kinds of events, in their order (spec 035). */
export const FAKE_KINDS = ['war', 'epidemic', 'census', 'state', 'emigration', 'law', 'economy', 'disaster', 'other'];

/** The manager's write routes of the fake bridge (`POST /history/<route>`, `/stories`). */
export type FakeHistoryWrite = 'first' | 'skip' | 'delete' | 'map' | 'place' | 'stories';

/**
 * Invented events of the time for the research tree (historyGed: Jan lived in
 * Čapkov 1860–1910): two for Čapkov, one already hidden there.
 */
export function fakeHistory(init: Partial<FakeHistory> = {}): FakeHistory {
    return {
        payload: {
            state: { on: true, search: 'done', at: '2026-10-20T09:00:00Z', rev: 'h1' },
            lang: 'cs',
            events: [
                { id: 'E1', from: 1866, kind: 'war', scope: 'region',
                    text: { cs: 'Prusko-rakouská válka; boje v okolí Čapkovi.', en: 'Austro-Prussian War; fighting around Čapkov.' },
                    source: { title: 'Invented encyclopedia', url: 'https://example.org/war-1866', checked: '2026-10-01' } },
                { id: 'E2', from: 1873, kind: 'economy', scope: 'region',
                    text: { cs: 'Krach na vídeňské burze.', en: 'Vienna stock exchange crash.' },
                    source: { title: 'Invented encyclopedia', url: 'https://example.org/crash-1873', checked: '2026-10-01' } },
            ],
            places: { 'Čapkov': { events: ['E1', 'E2'] } },
            hidden: [{ event: 'E2', place: 'Čapkov', at: '2026-10-21T08:00:00Z' }],
        },
        rev: 'h1',
        searching: true,
        reads: 0,
        hides: [],
        offs: [],
        writes: { first: [], skip: [], delete: [], map: [], place: [], stories: [] },
        ...init,
    };
}

/** The research tree with Jan born in Čapkov in 1860, died there in 1910 (places and years the events match). */
export function historyGed(head = HEAD): string {
    return researchGed(head).replace('1 NAME Jan /Fíšek/', '1 NAME Jan /Fíšek/\n1 BIRT\n2 DATE 1860\n2 PLAC Čapkov\n1 DEAT\n2 DATE 1910\n2 PLAC Čapkov');
}

/** Everything of R1–R7 besides HISTORY_FEATURES (`history.place.direct` never: the research starts it only in its terminal). */
export const HISTORY_MANAGE_FEATURES = [
    'history.regions', 'history.first', 'history.hide.all', 'history.skip', 'history.delete', 'history.map', 'history.place',
    'stories.history', 'experiments.pace',
];
/** A research with the whole history manager (R1–R7). */
export const HISTORY_R1_FEATURES = [...HISTORY_FEATURES, ...HISTORY_MANAGE_FEATURES];

const region = (cs: string, en: string, de: string) => ({ cs, en, de });
const BOHEMIA = region('Čechy', 'Bohemia', 'Böhmen');
const EMPIRE = region('Rakouské císařství', 'Austrian Empire', 'Kaisertum Österreich');

/**
 * An invented R1 `GET /history` (spec 020 K4.3, research answer R1–R7) for the
 * history tree: regions in every state — Silesia running, Moravia first,
 * Lower Austria queued 2nd, Nebraska waiting (its sentence), Bohemia done with
 * years without events and their filling queued (one hidden), the Austrian
 * Empire covered by Bohemia and Moravia, Prussia not searched; places with
 * regions, people and record ids (Lhotka unlocated, Opava not searched,
 * Kutná Hora suggested), two events deleted on this computer (R4: a regional
 * one and a local finding naming its place by key), and a local finding without region.
 */
export function fakeHistoryR1(init: Partial<FakeHistory> = {}): FakeHistory {
    const base = fakeHistory();
    const ev = base.payload.events as Record<string, unknown>[];
    for (const e of ev) e.region = { id: 'cz-bohemia', name: BOHEMIA };
    ev.push(
        { id: 'E3', from: 1867, kind: 'state', scope: 'region', region: { id: 'at-empire', name: EMPIRE },
            text: { cs: 'Rakousko-uherské vyrovnání.', en: 'The Austro-Hungarian Compromise.' },
            source: { title: 'Invented encyclopedia', url: 'https://example.org/compromise-1867', checked: '2026-10-01' } },
        { id: 'E4', from: 1880, kind: 'disaster', scope: 'local',
            text: { cs: 'Požár v Čapkovi.', en: 'A fire in Čapkov.' },
            local: { source: 'S0001', cite: 'Oddací matrika Čapkov, fol. 41' } },
    );
    base.payload = {
        state: { on: true, search: 'running', pending: 2, at: '2026-10-20T09:00:00Z', rev: 'h1' },
        lang: 'cs',
        events: ev,
        regions: {
            'cz-bohemia': { name: BOHEMIA, state: 'done', at: '2026-10-20T07:40:00Z', events: 2, hidden: 1, places: 2, persons: 8, facts: 30,
                gaps: [{ from: 1870, to: 1913 }], fill: 'queued', order: 4 },
            'cz-moravia': { name: region('Morava', 'Moravia', 'Mähren'), state: 'queued', order: 1, first: true, events: 0, places: 2, persons: 2, facts: 6 },
            'cz-silesia': { name: region('Slezsko', 'Silesia', 'Schlesien'), state: 'running', order: 2, events: 0, places: 1, persons: 1 },
            'at-lower-austria': { name: region('Dolní Rakousy', 'Lower Austria', 'Niederösterreich'), state: 'queued', order: 3, events: 0, places: 1, persons: 1 },
            'us-nebraska': { name: region('Nebraska', 'Nebraska', 'Nebraska'), state: 'waiting', why: 'its archive is held by another tree', events: 0 },
            'at-empire': { name: EMPIRE, state: 'covered', covered: ['cz-bohemia', 'cz-moravia'], events: 1 },
            'de-prussia': { name: region('Prusko', 'Prussia', 'Preußen'), state: 'skipped', events: 0, places: 1, persons: 1 },
        },
        places: {
            'Čapkov': { events: ['E1', 'E2', 'E3', 'E4'], regions: [{ id: 'cz-bohemia' }, { id: 'at-empire', to: 1918 }], persons: 3, id: 'L0001' },
            'Kutná Hora': { events: [], regions: [{ id: 'cz-bohemia' }], persons: 5, id: 'L0003' },
            'Brno': { events: [], state: 'pending', regions: [{ id: 'cz-moravia' }], persons: 2, id: 'L0002' },
            'Lhotka': { events: [], state: 'unlocated', why: 'several places of that name', persons: 1 },
            'Opava': { events: [], regions: [{ id: 'cz-silesia', from: 1742 }], persons: 1, skip: true, id: 'L0004' },
        },
        hidden: [{ event: 'E2', place: 'Čapkov', at: '2026-10-21T08:00:00Z' }],
        deleted: [
            { event: 'E9', scope: 'region', at: '2026-10-25T10:00:00Z', from: 1882, region: { id: 'cz-bohemia', name: BOHEMIA },
                text: { cs: 'Povodeň na Doubravě.', en: 'A flood on the Doubrava.' } },
            { event: 'E8', scope: 'local', at: '2026-10-24T10:00:00Z', from: 1842, kind: 'disaster',
                text: { cs: 'Požár vsi.', en: 'A fire in the village.' }, local: { source: 'S0002', cite: 'Kronika obce, s. 12' }, place: 'Čapkov' },
        ],
        suggest: ['L0003'],
    };
    return { ...base, ...init };
}

/** People of the detail's tree besides Jan: 12 of Čapkov (1840–1900) and 2 of Kutná Hora (1845–1895). */
export const DETAIL_CASLAV = ['Adam /Bárta/', 'Bedřich /Černý/', 'Cyril /Dvořák/', 'Daniel /Erben/', 'Emil /Fiala/', 'František /Hora/',
    'Gustav /Jelínek/', 'Hugo /Kára/', 'Ivan /Lukeš/', 'Jakub /Malý/', 'Karel /Novák/', 'Ludvík /Orel/'];
export const DETAIL_KUTNA_HORA = ['Marie /Pokorná/', 'Nina /Růžičková/'];

/** The history tree with the detail's people (historyGed plus DETAIL_CASLAV and DETAIL_KUTNA_HORA). */
export function historyDetailGed(head = HEAD): string {
    let n = 10;
    const person = (name: string, place: string, born: number, died: number): string[] => {
        const id = `P${String(n++).padStart(4, '0')}`;
        return [`0 @${id}@ INDI`, `1 NAME ${name}`, `1 SEX ${name.endsWith('á/') ? 'F' : 'M'}`, `1 REFN ${id}`, '2 TYPE strom-research',
            '1 BIRT', `2 DATE ${born}`, `2 PLAC ${place}`, '1 DEAT', `2 DATE ${died}`, `2 PLAC ${place}`];
    };
    const extra = [
        ...DETAIL_CASLAV.flatMap(name => person(name, 'Čapkov', 1840, 1900)),
        ...DETAIL_KUTNA_HORA.flatMap(name => person(name, 'Kutná Hora', 1845, 1895)),
    ];
    return researchGed(head, extra).replace('1 NAME Jan /Fíšek/', '1 NAME Jan /Fíšek/\n1 BIRT\n2 DATE 1860\n2 PLAC Čapkov\n1 DEAT\n2 DATE 1910\n2 PLAC Čapkov');
}

/**
 * fakeHistoryR1 for the detail (spec 1028 §2, §3): Bohemia with seven events
 * of six kinds over three centuries — E1 1866 war also for Kutná Hora (15
 * people see it), E2 1873 hidden at Čapkov, E10 1755 epidemic (nobody sees
 * it), E11 1848 law with an excerpt, E12 1850 census only in German, E13 1880
 * emigration, E14 1914–1918 war; local findings E4, L0031 (Čapkov) and L0032
 * (Kutná Hora). `many`: 45 more events of Bohemia (10 in the 18th century,
 * 30 in the 19th, 5 in the 20th) at Kolín, so its centuries fold.
 */
export function fakeHistoryDetail(opts: { many?: boolean } = {}, init: Partial<FakeHistory> = {}): FakeHistory {
    const h = fakeHistoryR1(init);
    const p = h.payload;
    const bohemia = { id: 'cz-bohemia', name: BOHEMIA };
    const src = (slug: string, extra: Record<string, unknown> = {}) =>
        ({ title: 'Invented chronicle', url: `https://example.org/${slug}`, checked: '2026-10-01', ...extra });
    const events = p.events as Record<string, unknown>[];
    events.push(
        { id: 'E10', from: 1755, kind: 'epidemic', scope: 'region', region: bohemia,
            text: { cs: 'Mor v kraji.', en: 'Plague in the region.' }, source: src('plague-1755') },
        { id: 'E11', from: 1848, kind: 'law', scope: 'region', region: bohemia,
            text: { cs: 'Zrušení roboty.', en: 'The abolition of serfdom.' },
            source: src('serfdom-1848', { quote: 'Robota se ruší na věčné časy.', lang: 'cs' }) },
        { id: 'E12', from: 1850, kind: 'census', scope: 'region', region: bohemia,
            text: { de: 'Volkszählung in Böhmen.' }, source: src('census-1850') },
        { id: 'E13', from: 1880, kind: 'emigration', scope: 'region', region: bohemia,
            text: { cs: 'Vystěhovalectví do Ameriky.', en: 'Emigration to America.' }, source: src('emigration-1880') },
        { id: 'E14', from: 1914, to: 1918, kind: 'war', scope: 'region', region: bohemia,
            text: { cs: 'Velká válka.', en: 'The Great War.' }, source: src('war-1914') },
        { id: 'L0031', from: 1842, kind: 'disaster', scope: 'local',
            text: { cs: 'Krupobití zničilo úrodu.', en: 'A hailstorm destroyed the harvest.' },
            local: { source: 'S0099', cite: 'Kronika Čapkov, s. 12' } },
        { id: 'L0032', from: 1885, kind: 'other', scope: 'local',
            text: { cs: 'Otevřena nová škola.', en: 'A new school opened.' },
            local: { source: 'S0099', cite: 'Kronika Kutné Hory, s. 3' } },
    );
    const capkov = p.places['Čapkov'].events as string[];
    capkov.push('E10', 'E11', 'E12', 'E13', 'E14', 'L0031');
    p.places['Kutná Hora'].events = ['E1', 'L0032'];
    if (opts.many) {
        const years = [
            ...Array.from({ length: 10 }, (_, i) => 1701 + i * 9),
            ...Array.from({ length: 30 }, (_, i) => 1801 + i * 3),
            ...Array.from({ length: 5 }, (_, i) => 1901 + i * 7),
        ];
        years.forEach((from, i) => events.push({ id: `M${i + 1}`, from, kind: 'other', scope: 'region', region: bohemia,
            text: { cs: `Kronikářský záznam ${i + 1}.`, en: `A chronicle entry ${i + 1}.` }, source: src(`entry-${i + 1}`) }));
        // The app reads only events some place lists: a place of Bohemia nobody of the tree lived in.
        p.places['Kolín'] = { events: years.map((_, i) => `M${i + 1}`), regions: [{ id: 'cz-bohemia' }], persons: 0, id: 'L0005' };
    }
    p.regions!['cz-bohemia'].events = events.filter(e => (e.region as { id?: string } | undefined)?.id === 'cz-bohemia').length;
    return h;
}

/** The answer to `/history*`, `/experiments` and `/stories` (null: not one of them; 404 when not said in `features`). */
/** The value of history.kinds as the research keeps it: `all`, `none` or the kinds. */
function kindsValue(kinds: string[]): string {
    const list = FAKE_KINDS.filter(k => kinds.includes(k));
    return !list.length ? 'none' : list.length === FAKE_KINDS.length ? 'all' : list.join(',');
}

/**
 * The value as the research writes it in a link (its kindsSetting): `all`, `none`, else "all but"
 * (`all,-economy`) when the value before was `all`, the kinds otherwise.
 */
function linkKindsValue(kinds: string[], before: string): string {
    const v = kindsValue(kinds);
    if (v === 'all' || v === 'none' || before !== 'all') return v;
    return ['all', ...FAKE_KINDS.filter(k => !kinds.includes(k)).map(k => `-${k}`)].join(',');
}

/** A value of `?kinds=` (`all`, `none`, a list, `all,-x`) as a list of kinds, or null. */
function kindsOfValue(v: string): string[] | null {
    if (v === 'all') return [...FAKE_KINDS];
    if (v === 'none') return [];
    const parts = v.split(',');
    if (parts[0] === 'all') return FAKE_KINDS.filter(k => !parts.slice(1).includes(`-${k}`));
    return parts.every(k => FAKE_KINDS.includes(k)) ? FAKE_KINDS.filter(k => parts.includes(k)) : null;
}

/** spec 035: `/history/kinds`, `/history/align` (preview and alignment) and its undo, as the research answers them. */
function serveHistoryKinds(b: FakeBridge, h: FakeHistory, method: string, url: URL, rest: string, body: Record<string, unknown>,
    bump: () => void): { status: number; body: unknown } {
    const features = b.features ?? [];
    const unknown = { status: 404, body: { error: 'unknown' } };
    const refuse = (status: number, code: string, error: string, extra: Record<string, unknown> = {}) =>
        ({ status, body: { error, code, text: error, ...extra } });
    const k = (h.kinds ??= { kinds: [...FAKE_KINDS], own: false, def: [...FAKE_KINDS] });
    const events = h.payload.events as Record<string, unknown>[];
    const hidden = h.payload.hidden;
    const byAlign = (e: Record<string, unknown>) => hidden.some(x => x.event === e.id && x.by === 'align');
    const hiddenTree = (e: Record<string, unknown>) => hidden.some(x => x.event === e.id && (x.tree === true || x.by === 'align'));
    const preview = (want: string[]) => {
        const count = (list: Record<string, unknown>[]) => {
            const kinds: Record<string, number> = {};
            for (const e of list) kinds[e.kind as string] = (kinds[e.kind as string] ?? 0) + 1;
            return { n: list.length, kinds };
        };
        const toHide = events.filter(e => !want.includes(e.kind as string) && !hiddenTree(e));
        const added = want.filter(x => !k.kinds.includes(x));
        const backfill = (h.align?.backfill ?? [])
            .map(x => ({ ...x, kinds: x.kinds.filter(y => added.includes(y)) }))
            .filter(x => x.kinds.length);
        const out = {
            kinds: want,
            hide: { general: count(toHide.filter(e => e.scope !== 'local')), local: count(toHide.filter(e => e.scope === 'local')) },
            show: count(events.filter(e => want.includes(e.kind as string) && byAlign(e))),
            backfill,
            sessions: backfill.length * (h.align?.sessionsEach ?? 1),
            pace: h.pace ?? 'sometimes',
            busy: [],
            shared: { n: 0, kinds: {} },
        };
        // The plan: a print of what the alignment would do now.
        let hash = 0;
        for (const c of JSON.stringify(out) + h.rev) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
        return { ...out, plan: (hash.toString(16).padStart(8, '0') + '00000000').slice(0, 16) };
    };
    if (rest === '/history/kinds') {
        if (method !== 'POST' || !features.includes('history.kinds')) return unknown;
        (h.kindsWrites ??= []).push(body);
        if (h.kindsReply) return h.kindsReply;
        const scope = body.scope ?? 'tree';
        if (scope !== 'tree' && scope !== 'default') return refuse(400, 'history.kinds.body', 'The request is not one the research reads.');
        // The research's order of the parameters: tree, kinds|inherit, scope (the app builds tree, scope, kinds|inherit).
        const link = (q: string) => `strom-research://history-kinds?tree=${UUID}&${q}`;
        if (body.inherit === true) {
            if (scope !== 'tree' || 'kinds' in body) return refuse(400, 'history.kinds.body', 'The request is not one the research reads.');
            const added = k.def.filter(x => !k.kinds.includes(x));
            if (added.length) {
                return refuse(403, 'history.kinds.link', 'Adding kinds is confirmed in the research terminal.', { link: link('inherit=1&scope=tree'), added });
            }
            k.own = false;
            k.kinds = [...k.def];
        } else {
            const want = Array.isArray(body.kinds) ? body.kinds as string[] : null;
            if (!want || want.some(x => !FAKE_KINDS.includes(x))) return refuse(400, 'history.kinds.body', 'The request is not one the research reads.');
            const now = scope === 'default' ? k.def : k.own ? k.kinds : k.def;
            const added = FAKE_KINDS.filter(x => want.includes(x) && !now.includes(x));
            if (added.length) {
                return refuse(403, 'history.kinds.link', 'Adding kinds is confirmed in the research terminal.',
                    { link: link(`kinds=${linkKindsValue(want, kindsValue(now))}&scope=${scope}`), added });
            }
            if (scope === 'default') {
                k.def = FAKE_KINDS.filter(x => want.includes(x));
                if (!k.own) k.kinds = [...k.def];
            } else {
                k.own = true;
                k.kinds = FAKE_KINDS.filter(x => want.includes(x));
            }
        }
        bump();
        const suggested = events.some(e => !k.kinds.includes(e.kind as string) && !hiddenTree(e));
        return { status: 200, body: { experiments: { kinds: k.kinds, kindsOwn: k.own, kindsDefault: k.def }, alignSuggested: suggested, ...commitWrite(b) } };
    }
    if (!features.includes('history.align') || !h.align) return unknown;
    const a = h.align;
    if (rest === '/history/align') {
        if (method === 'GET') {
            const q = url.searchParams.get('kinds');
            a.reads.push(q ?? '');
            if (a.previewReply) return a.previewReply;
            const want = q === null ? k.kinds : kindsOfValue(q);
            if (!want) return refuse(400, 'history.kinds.body', 'The request is not one the research reads.');
            return { status: 200, body: preview(want) };
        }
        if (method !== 'POST') return unknown;
        a.posts.push(body);
        if (a.reply) return a.reply;
        if (typeof body.plan !== 'string' || (body.hide !== true && body.backfill !== true)) {
            return refuse(400, 'history.align.body', 'The request is not one the research reads.');
        }
        const now = preview(k.kinds);
        if (body.plan !== now.plan) return refuse(409, 'history.align.changed', 'Something changed meanwhile.', { preview: now });
        const link = `strom-research://history-align?tree=${UUID}`;
        const backfill = body.backfill === true && now.backfill.length
            ? { code: 'history.align.link', said: 'Searching is confirmed in the research terminal.', text: 'Searching is confirmed in the research terminal.',
                link, n: now.backfill.length, sessions: now.sessions, pace: now.pace } : undefined;
        let hiddenN = 0;
        let shown = 0;
        const undo = `20261102125010-${(a.posts.length).toString(16).padStart(6, '0')}`;
        if (body.hide === true) {
            for (const e of events) {
                if (!k.kinds.includes(e.kind as string) && !hiddenTree(e)) {
                    hidden.push({ event: e.id, tree: true, by: 'align', align: undo, at: new Date().toISOString() });
                    hiddenN++;
                }
            }
            const before = hidden.length;
            h.payload.hidden = hidden.filter(x => !(x.by === 'align' && k.kinds.includes(events.find(e => e.id === x.event)?.kind as string)));
            shown = before - h.payload.hidden.length;
        }
        if (!hiddenN && !shown && backfill) {
            return refuse(403, 'history.align.link', 'Searching is confirmed in the research terminal.', { link, backfill });
        }
        if (hiddenN || shown) bump();
        return { status: 200, body: { done: { hidden: hiddenN, shown, tasks: 0 }, ...(hiddenN || shown ? { undo } : {}),
            ...(backfill ? { backfill } : {}), ...commitWrite(b) } };
    }
    if (method !== 'POST') return unknown;
    a.undos.push(body);
    if (a.undoReply) return a.undoReply;
    if (typeof body.undo !== 'string') return refuse(400, 'history.align.body', 'The request is not one the research reads.');
    if (a.undone?.includes(body.undo)) return refuse(409, 'history.align.undone', 'This alignment is undone already.');
    const mine = h.payload.hidden.filter(x => x.align === body.undo);
    if (!mine.length) return refuse(404, 'history.align.undo', 'No such alignment.');
    h.payload.hidden = h.payload.hidden.filter(x => x.align !== body.undo);
    (a.undone ??= []).push(body.undo);
    bump();
    return { status: 200, body: { undone: { shown: mine.length, hidden: 0 }, ...commitWrite(b) } };
}

function serveHistory(b: FakeBridge, method: string, url: URL, postData: string | null): { status: number; body: unknown } | null {
    const h = b.history;
    const rest = url.pathname.replace(/^\/[^/]+/, '');
    if (!h || !/^\/(history|history\/(hide|first|skip|delete|map|place|kinds|align|align\/undo)|experiments|stories)$/.test(rest)) return null;
    const features = b.features ?? [];
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(postData ?? '{}'); } catch { /* keep empty */ }
    const unknown = { status: 404, body: { error: 'unknown' } };
    const refuse = (status: number, code: string, error: string, extra: Record<string, unknown> = {}) =>
        ({ status, body: { error, code, text: error, ...extra } });
    const bodyError = refuse(400, 'history.body', 'The request is not one the research reads.');
    // Every write moves the history's rev (the app reads it again).
    const bump = () => {
        h.rev = `h${(Number(h.rev.replace(/\D/g, '')) || 1) + 1}`;
        h.payload.state.rev = h.rev;
    };
    const regions = h.payload.regions;
    if (rest === '/history/kinds' || rest === '/history/align' || rest === '/history/align/undo') {
        return serveHistoryKinds(b, h, method, url, rest, body, bump);
    }
    if (rest === '/history') {
        if (method !== 'GET' || !features.includes('history.events')) return unknown;
        h.reads++;
        return { status: 200, body: h.payload };
    }
    if (rest === '/history/hide') {
        if (method !== 'POST' || !features.includes('history.hide')) return unknown;
        h.hides.push(body);
        if (h.hideReply) return h.hideReply;
        // R2: in the whole tree / everything of a region only with `history.hide.all`.
        if ((body.tree === true || (body.region && !body.event)) && !features.includes('history.hide.all')) return bodyError;
        if (body.region && !body.event && regions && !regions[body.region as string]) return refuse(404, 'history.region', 'No such region in this tree.');
        const same = (x: Record<string, unknown>) => !body.event ? !x.event && x.region === body.region
            : x.event === body.event && (body.place ? x.place === body.place : body.tree ? x.tree === true : x.person === body.person);
        h.payload.hidden = h.payload.hidden.filter(x => !same(x));
        if (body.do !== 'show') {
            const target = !body.event ? { region: body.region }
                : { event: body.event, ...(body.place ? { place: body.place } : body.tree ? { tree: true } : { person: body.person }) };
            h.payload.hidden.push({ ...target, at: new Date().toISOString() });
        }
        bump();
        return { status: 200, body: { ok: true, hidden: h.payload.hidden, ...commitWrite(b) } };
    }
    if (rest === '/experiments') {
        if (method !== 'POST' || !features.includes('experiments.off')) return unknown;
        h.offs.push(body);
        if (h.offReply) return h.offReply;
        if (h.split && (body.regions === false || body.places === false)) {
            if (body.regions === false) h.split.regions = false;
            if (body.places === false) h.split.places = false;
            h.searching = h.split.regions || h.split.places;
        } else {
            if (h.split) h.split = { regions: false, places: false };
            h.searching = false;
        }
        h.payload.state.on = h.searching;
        const key = Object.keys(body)[0] ?? 'history';
        return { status: 200, body: { ok: true, experiments: { [key]: false }, ...commitWrite(b) } };
    }
    // The manager's writes (R1–R7): each behind its feature.
    const route = (rest === '/stories' ? 'stories' : rest.slice('/history/'.length)) as FakeHistoryWrite;
    const feature = route === 'stories' ? 'stories.history' : route === 'first' ? 'history.first' : `history.${route}`;
    if (method !== 'POST' || !features.includes(feature)) return unknown;
    h.writes[route].push(body);
    const said = h.writeReply?.[route];
    if (said) return said;
    const places = h.payload.places;
    const noRegion = refuse(404, 'history.region', 'No such region in this tree.');
    const noPlace = refuse(404, 'history.place', 'No such place in the facts of this tree.');
    const noEvent = refuse(404, 'history.event', 'No such event.');
    const off = (name: string) => refuse(409, 'history.off', 'This search is off for the tree.',
        { link: `strom-research://experiment?tree=${UUID}&name=${name}&do=on` });
    switch (route) {
        case 'first': {
            if (h.split && !h.split.regions) return off('regions');
            const id = body.region as string;
            const r = regions?.[id];
            if (!r) return noRegion;
            if (r.state === 'done') return refuse(409, 'history.done', 'The region is done.');
            // R4: a region not searched for this tree is "searched again" first; the bridge never undoes the choice itself.
            if (r.state === 'skipped') return refuse(409, 'history.skipped', 'The region is not searched for this tree.');
            r.first = true;
            if (r.state !== 'running') r.state = 'queued';
            bump();
            const first = Object.entries(regions!).filter(([, x]) => x.first).map(([region]) => ({ region, at: new Date().toISOString() }));
            return { status: 200, body: { ok: true, region: id, first, ...commitWrite(b) } };
        }
        case 'skip': {
            const undo = body.do === 'undo';
            if (typeof body.region === 'string') {
                const r = regions?.[body.region];
                if (!r) return noRegion;
                if (undo) { r.state = (r.wasState as string) ?? 'queued'; delete r.wasState; }
                else if (r.state !== 'skipped') { r.wasState = r.state; r.state = 'skipped'; }
            } else if (typeof body.place === 'string') {
                const pl = places[body.place];
                if (!pl) return noPlace;
                if (undo) delete pl.skip;
                else pl.skip = true;
            } else return bodyError;
            bump();
            // R3: a repeated request changes nothing and is no error.
            return { status: 200, body: { skip: {
                regions: Object.entries(regions ?? {}).filter(([, x]) => x.state === 'skipped').map(([id]) => id),
                places: Object.entries(places).filter(([, x]) => x.skip).map(([k]) => k),
            }, ...commitWrite(b) } };
        }
        case 'delete': {
            const id = body.event as string;
            if (typeof id !== 'string' || !id) return bodyError;
            const removed = (h.removed ??= new Map());
            const events = h.payload.events as Record<string, unknown>[];
            if (h.retracted?.includes(id)) return refuse(409, 'history.retracted', 'Deleted by the research; it cannot be restored here.');
            const listed = (h.payload.deleted ?? []).find(d => d.event === id);
            const live = events.find(e => e.id === id);
            if (!listed && !live) return noEvent;
            // R4: a regional event lives in the shared catalogue — no commit, head == parent (only the rev moves);
            // a local one is the tree's own (a commit). Repeating changes nothing (200).
            const scope = ((live ?? listed)?.scope as string) === 'local' ? 'local' : 'region';
            let changed = false;
            if (body.do === 'restore') {
                const was = removed.get(id);
                if (listed) {
                    h.payload.deleted = (h.payload.deleted ?? []).filter(d => d.event !== id);
                    changed = true;
                }
                if (was) {
                    events.push(was.event);
                    for (const k of was.places) (places[k]?.events as string[] | undefined)?.push(id);
                    removed.delete(id);
                }
            } else if (live) {
                events.splice(events.indexOf(live), 1);
                const inPlaces = Object.entries(places).filter(([, pl]) => (pl.events as string[]).includes(id)).map(([k]) => k);
                for (const k of inPlaces) places[k].events = (places[k].events as string[]).filter(x => x !== id);
                removed.set(id, { event: live, places: inPlaces });
                // R4 `deleted`: the event's whole row, `id` as `event`, with `at`; a local finding names its place by the key.
                const { id: _id, place: livePlace, ...row } = live;
                const place = scope === 'local' ? inPlaces[0] : livePlace;
                (h.payload.deleted ??= []).unshift({ event: id, at: new Date().toISOString(), ...row, ...(place ? { place } : {}) });
                changed = true;
            }
            if (changed) bump();
            const heads = scope === 'local' && changed ? commitWrite(b) : { head: b.head, parent: b.head };
            return { status: 200, body: { event: id, scope, deleted: h.payload.deleted ?? [], ...heads } };
        }
        case 'map': {
            const key = body.place as string;
            const pl = typeof key === 'string' ? places[key] : undefined;
            if (!pl) return noPlace;
            if (Array.isArray(body.regions)) {
                const list = body.regions as { id: string }[];
                if (!list.length) return bodyError;
                if (list.some(r => !regions?.[r.id])) return noRegion;
                pl.regions = list;
                pl.manual = true;
                delete pl.state;
                delete pl.why;
                delete pl.redo;
                delete pl.note;
            } else if (body.redo === true) {
                if (typeof body.note === 'string' && (Array.from(body.note).length > 200 || body.note.includes('�'))) return bodyError;
                delete pl.regions;
                delete pl.manual;
                pl.state = 'pending';
                pl.redo = true;
                if (typeof body.note === 'string' && body.note) pl.note = body.note;
                else delete pl.note;
            } else if (body.do === 'auto') {
                // Nothing the research decided before: the place waits to be placed.
                delete pl.manual;
                delete pl.regions;
                pl.state = 'pending';
            } else return bodyError;
            bump();
            // R5: `map` null while the place waits to be placed.
            const map = pl.regions ? { regions: pl.regions, manual: pl.manual === true, at: new Date().toISOString() } : null;
            return { status: 200, body: { place: key, map, ...commitWrite(b) } };
        }
        case 'place': {
            // R6: always the research's terminal (it says the estimate and asks); only a record id, never a name.
            const id = body.place;
            if (typeof id !== 'string' || !/^L\d{1,7}$/.test(id)) return bodyError;
            if (!Object.values(places).some(pl => pl.id === id)) return noPlace;
            if (h.split && !h.split.places) return off('placeHistory');
            const link = `strom-research://history?tree=${UUID}&place=${id}&do=search`;
            return refuse(403, 'history.link', 'The research terminal decides.', { link });
        }
        case 'stories': {
            if (typeof body.history !== 'boolean') return refuse(400, 'stories.body', 'The request is not one the research reads.');
            if (body.history && !h.searching) {
                return refuse(409, 'history.off', 'The research does not look for history.',
                    { link: `strom-research://experiment?tree=${UUID}&name=history&do=on` });
            }
            // R7: off while the research does not look for history writes nothing
            // (head = parent): the choice stays, so history on again brings it back.
            if (!body.history && !h.searching) return { status: 200, body: { stories: { history: false }, head: b.head, parent: b.head } };
            h.stories = body.history;
            return { status: 200, body: { stories: { history: body.history }, ...commitWrite(b) } };
        }
    }
    return unknown;
}

/** A reading as `/status.reads` lists it. */
export interface FakeReading {
    id: string; state: string; version: number; at: string; since: string; files: number; pages: number;
    readers: number; done: number; entries: number; name: string; person: string; from: 'app' | 'research';
    /** How long it takes from its start, in seconds (only while running). */
    expectSecs?: number;
    /** Who reads it (spec 059: agent, name, model, effort; absent: a reading before it). */
    who?: Record<string, unknown>[];
    /** A source read again from its original (`POST sources/read`): the research's source (S…). */
    source?: string;
}

/** The research's reading of documents, state by state (set `state`/`done` on a reading, then poll). */
export interface FakeRead {
    /** Listed in `/status.reads`, newest first. */
    reads: FakeReading[];
    /** Every `POST /read` body. */
    posts: Record<string, unknown>[];
    /** Every `POST /read/<id>/cancel`. */
    cancels: string[];
    /** Every `POST /read/<id>/again`, with its body. */
    agains: { id: string; body: Record<string, unknown> }[];
    /** `GET /read/<id>` answers (the raw result); others: 404 read.none. */
    results: Map<string, unknown>;
    /** The id the next `POST /read` gives. */
    nextId: string;
    /** `POST /read` turned down: this status and body (and `Retry-After`). */
    startReply?: { status: number; body: unknown; retryAfter?: string };
    /** `POST /read/<id>/cancel` answers this instead of cancelling. */
    cancelReply?: { status: number; body: unknown };
    /** `POST /read/<id>/again` turned down: this status and body. */
    againReply?: { status: number; body: unknown };
    /** Every page image asked for ("<id>/<n>"). */
    pageAsks: string[];
    /** The name a new reading gets in `/status.reads` (default zapis.jpg; a page the research already had: its hash). */
    readName?: string;
    /** `GET /reads` (the history, P2): its readings; absent = an older research without it (falls through, 404). */
    history?: (FakeReading & { inSource?: boolean })[];
    /** `GET /reads` answers this instead (an archive: 404 read.none). */
    historyReply?: { status: number; body: unknown };
    /** Every `GET /reads`. */
    historyAsks?: number;
    /** Every `POST /sources/read` body (with `read.source` in `features`). */
    sourcePosts?: Record<string, unknown>[];
    /** `POST /sources/read` turned down: this status and body. */
    sourceReply?: { status: number; body: unknown };
    /** Every `POST /sources/<S>/read/<D>/task` (with `read.sourceTask` in `features`): who creates the task. */
    taskPosts?: { source: string; read: string; body: Record<string, unknown> }[];
    /** `POST …/task` answers this (default: task T0043 made, none for `save`). */
    taskReply?: { status: number; body: unknown };
    /** Every `POST /sources/proposal` body (with `sources.proposal` in `features`): the agent's proposal taken, kept or undone. */
    proposalPosts?: Record<string, unknown>[];
    /** `POST /sources/proposal` answers this (default: `{ok: true}`). */
    proposalReply?: { status: number; body: unknown };
    /** Every `POST /sourceTask` body (with `read.sourceTask` in `features`): the setting "Task from a new reading". */
    settingPosts?: Record<string, unknown>[];
    /** `POST /sourceTask` answers this (default: the value written to `accepts.read.sourceTask` and said back). */
    settingReply?: { status: number; body: unknown };
    /**
     * A busy bridge (its thread being sorted): a start (`POST /read`, `/read/<id>/again`, `/sources/read`)
     * is taken only this late (ms), the app may have given up waiting meanwhile.
     */
    startDelayMs?: number;
}

export const READ_ID = 'D20261019153012-a1b2';

export function fakeRead(init: Partial<FakeRead> = {}): FakeRead {
    return { reads: [], posts: [], cancels: [], agains: [], results: new Map(), nextId: READ_ID, pageAsks: [], ...init };
}

/** `accepts.read` of a research that reads (its fields as the bridge says them). */
export function readAccepts(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return { ready: true, readers: 2, types: ['image/jpeg', 'image/png', 'application/pdf'], max: 20 * 1024 * 1024, pages: 10, langs: ['cs', 'en', 'de'], ...extra };
}

/** A paired phone as the research lists it. */
export interface FakePhoneEntry {
    id: string;
    name: string;
    pairedAt: string;
    lastSeenAt: string;
    address: string;
    stale: boolean;
    maybeReplaces?: string[];
}

/** What the fake research says about the phone connection, and what it was asked. */
export interface FakePhone {
    state: 'off' | 'confirm' | 'on' | 'declined' | 'error';
    since: string;
    addresses: { url: string; iface: string; kind: 'wifi' | 'ethernet' | null }[];
    addressChangedAt: string;
    lanSeenAt: string;
    phones: FakePhoneEntry[];
    error: { code: string; detail: string } | null;
    platform: string;
    network: { category: string | null; checkedAt: string } | null;
    firewall: { on: boolean | null; checkedAt: string } | null;
    /** `POST phone/on`: the window shown (`confirm`) or none possible (`no-dialog`). */
    onReply: 'confirm' | 'no-dialog';
    /** The code's end (ISO) for `qr.svg`; default: 10 minutes from the ask. */
    qrExpiresAt?: string;
    /** Every `qr.svg` ask's query (`lang=…&address=…`). */
    qrAsks: string[];
    /** Every POST: `on {"lang":"en"}`, `off`, `remove/<id>`, `restore/<id>`. */
    posts: string[];
    /** Unpaired, still restorable. */
    removed: Map<string, FakePhoneEntry>;
    /** The gateway of the devices (spec 094 P3, `devices` of `GET phone`); said only when set. */
    devices?: FakeDevices;
    /** Every ask of the gateway: `pair {"mode":"app",…}`, `rename <id> {"name":…}`, `delete <id>`, `restore <id> {"undo":…}`. */
    deviceAsks?: string[];
    /** `POST phone/pair` answers 503 phone.starting this many times first. */
    pairStarting?: number;
}

/** A device of the home network paired with the Strom app (`devices.list[]`). */
export interface FakeDevice {
    id: string;
    name: string;
    kind?: 'phone' | 'tablet' | 'computer';
    via: 'app';
    pairedAt: string;
    lastSeenAt: string | null;
    connected: boolean;
    stale: boolean;
    home: boolean;
}

export interface FakeDevices {
    app: 'ready' | 'fetching' | 'none';
    appVersion: string;
    name: string | null;
    list: FakeDevice[];
    /** Unpaired, restorable by their undo token (`undo-<id>`). */
    removed?: Map<string, FakeDevice>;
}

/** The features of a research whose gateway of the devices is on (`devices.mode on`). */
export const DEVICE_FEATURES = ['device.gateway', 'device.phonePage', 'device.rename', 'device.events'];

/** A device row; `init` changes any of it. */
export function fakeDevice(id: string, name: string, init: Partial<FakeDevice> = {}): FakeDevice {
    return { id, name, via: 'app', pairedAt: '2026-11-18T09:00:00Z', lastSeenAt: null, connected: false, stale: false, home: false, ...init };
}

/** `devices` as `GET phone` says it (connected now counted from the rows). */
function devicesOf(dv: FakeDevices): Record<string, unknown> {
    return { app: dv.app, appVersion: dv.appVersion, name: dv.name, list: dv.list, connectedNow: dv.list.filter(x => x.connected).length };
}

/** A phone connection that is off, nothing paired, one address; `init` changes any of it. */
export function fakePhone(init: Partial<FakePhone> = {}): FakePhone {
    return {
        state: 'off', since: '', addresses: [{ url: 'http://192.168.1.23:47800', iface: 'en0', kind: 'wifi' }],
        addressChangedAt: '', lanSeenAt: '', phones: [], error: null, platform: 'darwin', network: null, firewall: null,
        onReply: 'confirm', qrAsks: [], posts: [], removed: new Map(), ...init,
    };
}

/** All three material capabilities (`/status.features`). */
export const MATERIAL_FEATURES = ['material.list', 'material.assign', 'material.thumb'];

/** One material file as the bridge lists it (`GET /material`). */
export interface FakeMaterialFile {
    id: string;
    name: string;
    sha: string;
    mime?: string;
    bytes?: number;
    at?: string;
    from?: string;
    persons: string[];
    batch?: string;
    path?: string;
    notes?: { at?: string; by?: string; text: string }[];
    state?: 'new' | 'processed' | 'skipped';
    sorted?: { as?: string; persons?: string[]; source?: string; reason?: string };
    source?: string;
    here?: boolean;
    title?: string;
    /** `tree`: a family tree file (spec 117 §5), listed only to `trees=1` behind `material.trees`. */
    kind?: 'photo' | 'document' | 'record' | 'other' | 'tree';
    date?: string;
    hidden?: { at?: string; by?: string; reason?: 'unrelated' | 'duplicate' };
    /** Where the research uses it (`material.uses`); `of`: the sources it is the file of (`material.sourceOf`). */
    uses?: { excerpts: number; sources: string[]; tasks: number; of?: Record<string, unknown>[] };
    /** The agent left it unassigned (`material.left`). */
    left?: { at: string; sort?: string; why: 'nothing-said' | 'nothing-new' | 'dropped'; said?: string };
    /** The oldest other file with the same content (`material.sameAs`). */
    sameAs?: string;
    /** The houses it is material of (`material.houses`): their rows' key and record. */
    houses?: { id?: string; key: string }[];
}

export interface FakeMaterialBatch {
    id: string;
    name: string;
    at?: string;
    done?: string;
    persons?: string[];
    note?: string;
}

/** The research's material, what it was asked and how it misbehaves. */
export interface FakeMaterial {
    files: FakeMaterialFile[];
    batches: FakeMaterialBatch[];
    /** Names of the people it knows (REFN → name); assign accepts only these (and `knownPersons`). */
    people: Record<string, string>;
    knownPersons?: string[];
    /** Every `GET /material` query string ('' = the whole list). */
    asks: string[];
    /** Every `POST /material/assign` and `/hide` body. */
    assigns: Record<string, unknown>[];
    hides: Record<string, unknown>[];
    /** Every `POST /material/edit` body (only with the feature `material.edit`, spec 102 §2). */
    edits?: Record<string, unknown>[];
    /** Every preview asked ("<sha>@<px>"). */
    thumbAsks: string[];
    /** The next this many requests to `/material*` answer 409 `material.busy`. */
    busyTimes?: number;
    /** Seconds in `Retry-After` and `retry` of a busy answer (default 0). */
    busyRetry?: number;
    /** Writes answer 403 `material.readonly`. */
    readonly?: boolean;
    /** Previews answer 503 `thumb.busy`. */
    thumbBusy?: boolean;
    /** `GET /material` answers this status (with a refusal body) instead. */
    listStatus?: number;
    /** The state a file had before it was hidden (restored by `hidden: false`). */
    priorState?: Map<string, FakeMaterialFile['state']>;
    /** Writes (`assign`, `hide`) answer after this long (ms): the real bridge commits for seconds. */
    writeDelayMs?: number;
    /** Write answers (`assign`, `hide`, a new file's `PUT /media`, `batch/<id>/done`) say `parent`: the head they were written on. */
    writeParent?: boolean;
    /** Before the next this many writes, right as each arrives, the research's agent commits a change of its own (foreignCommit). */
    foreignAtWrite?: number;
    /** Every `POST /material/sort` body (only with the feature `material.sort`, spec 102 §13). */
    sorts?: Record<string, unknown>[];
    /** Every sorting cancelled (`POST /material/sort/<id>/cancel`). */
    cancels?: string[];
    /** Every `POST /material/sort/<id>/decided` body with its sorting (`sort`; only with `material.decided`, spec 147 K2). */
    decisions?: Record<string, unknown>[];
    /** The sortings, by id; a new one starts `working` (or `done` with `sortDoneAt` 0). */
    sortJobs?: Map<string, { id: string; state: string; files: string[]; at: string; polls: number; proposals?: unknown[]; reason?: string; filesDone?: number; unproposed?: unknown[]; run?: string; part?: number; parts?: number }>;
    /**
     * Runs of batches (`material.sortRun`, spec 102 §3): `POST /material/sort` with 51–1500 files; each batch of 50
     * is a sorting of `sortJobs`. Each GET of the run moves it one step: the next batch starts (12 files judged),
     * then ends; `sortRunHold` keeps it where it is.
     */
    sortRuns?: Map<string, { id: string; parts: string[] }>;
    sortRunHold?: boolean;
    /** The batch (1…) of a run that fails: the readers' limit (its sorting's reason `limit`, as the research says it). */
    sortRunFail?: number;
    /** The batch next to start waits (the research's `waiting`): the run stays where it is while set. */
    sortRunWaiting?: { why: string; retry?: number };
    /** The run is cancelled elsewhere (the research's CLI) when batch (1…) is about to start. */
    sortRunStopAt?: number;
    /** Every run cancelled (`POST /material/sort/<run-…>/cancel`). */
    runCancels?: string[];
    /** What the agent proposes for each sorting (by default none: every file unassigned). */
    sortProposals?: Record<string, unknown>[];
    /** The sorting is done after this many GETs (default 1). */
    sortDoneAt?: number;
    /** While working, the sorting shows this many of its proposals already (a cancel then asks Keep / Discard). */
    sortWorkingProposals?: number;
    /** While working, the sorting says this many files judged already (`filesDone`); unset: it does not say it. */
    sortFilesDone?: number;
    /** Once done, the sorting says why these files have no proposal (`unproposed`); unset: it does not say it. */
    sortUnproposed?: Record<string, unknown>[];
    /** `POST /material/sort` refuses with this code (`sort.limit`, `sort.queue`, `sort.not-ready`). */
    sortRefuse?: string;
    /** A batch closed (`POST /batch/<id>/done`) lists its new files and itself, as the research does (spec 102 §8). */
    listBatches?: boolean;
    /** Every `POST /material/delete` body, dry runs and confirmations (only with `material.delete`, spec 102 §9). */
    deletes?: Record<string, unknown>[];
    /** What deleting a file takes with it (I… → fields of its impact over the defaults: nothing but its people). */
    deleteImpacts?: Record<string, Record<string, unknown>>;
    /** Right before the next confirmation, the research changes: these impacts replace the ones of their files (409 `material.delete-changed`). */
    deleteChangeOnce?: Record<string, Record<string, unknown>>;
    /**
     * What deleting a source with its family tree file leaves behind (`retractSources`, spec 117 §7): S… → its
     * impact as `/source/retract` lists it (default: its title from the file's `uses.of`, no citations).
     */
    deleteSourceImpacts?: Record<string, Record<string, unknown>>;
    /** Right before the next confirmation, these source impacts replace theirs (409 `material.delete-changed` with `sourceImpacts`). */
    deleteSourceChangeOnce?: Record<string, Record<string, unknown>>;
    /** The next confirmation is refused with this answer instead (e.g. 500 `material.failed`): nothing is deleted. */
    deleteFailOnce?: { status: number; body: unknown };
    /** Sources deleted with their files so far (a second deletion of one: 409 `source.retracted`). */
    deleteRetracted?: string[];
}

/**
 * The research commits a write (a material's assign / hide, a new file): its
 * head moves and its tree's file says the new one — the tree itself as it was.
 */
export function moveHead(b: FakeBridge): string {
    b.headMoves = (b.headMoves ?? 0) + 1;
    const head = `c0ffee${b.headMoves.toString(16).padStart(6, '0')}`;
    b.head = head;
    b.treeGed = b.treeGed.replace(/^1 _STROM_HEAD \S+$/m, `1 _STROM_HEAD ${head}`);
    return head;
}

/**
 * A commit of the research's own (its agent, a terminal): the head moves and
 * the tree changes (Jan gets a second name) — a newer version the app must say.
 */
export function foreignCommit(b: FakeBridge): string {
    b.headMoves = (b.headMoves ?? 0) + 1;
    const head = `beef00${b.headMoves.toString(16).padStart(6, '0')}`;
    b.head = head;
    b.treeGed = b.treeGed.replace(/^1 _STROM_HEAD \S+$/m, `1 _STROM_HEAD ${head}`).replace('1 NAME Jan /Fíšek/', '1 NAME Jan Václav /Fíšek/');
    return head;
}

/** A write of the app committed (foreignAtWrite first, if due): its answer's `head` (and `parent` with writeParent). */
/** The deletions' confirmations each bridge signed (confirm → the files and the list it was given for). */
const deleteConfirms = new WeakMap<FakeBridge, Map<string, string>>();

function commitWrite(b: FakeBridge): { head: string; parent?: string } {
    if (b.material?.foreignAtWrite) {
        b.material.foreignAtWrite--;
        foreignCommit(b);
    }
    const parent = b.head;
    const head = moveHead(b);
    return { head, ...(b.material?.writeParent ? { parent } : {}) };
}

export function fakeMaterial(init: Partial<FakeMaterial> = {}): FakeMaterial {
    return { files: [], batches: [], people: {}, asks: [], assigns: [], hides: [], thumbAsks: [], ...init };
}

/** A stable fake SHA-256 from a seed. */
export function materialSha(seed: string): string {
    return createHash('sha256').update(seed).digest('hex');
}

/** A material file with defaults (an invented JPEG received on 1 Oct 2026). */
export function materialFile(n: number, init: Partial<FakeMaterialFile> = {}): FakeMaterialFile {
    const id = `I${String(n).padStart(4, '0')}`;
    return {
        id, name: `scan-${n}.jpg`, sha: materialSha(id), mime: 'image/jpeg', bytes: 400_000 + n,
        at: new Date(Date.UTC(2026, 9, 1, 8, 0, n % 60)).toISOString(), from: 'the Strom app',
        persons: [], state: 'new', ...init,
    };
}

/**
 * 3000 invented files: one batch of 2600 in folders (some sent to a person,
 * part without anyone) and 400 single files; a few hidden, a few TIFF/PDF.
 */
export function materialFixture3000(): { files: FakeMaterialFile[]; batches: FakeMaterialBatch[]; people: Record<string, string> } {
    const people: Record<string, string> = {
        P0001: 'Jan Novák (1901–1975)', P0002: 'Marie Nováková (*1905)', P0003: 'Karel Novák (1930–1999)',
        P0004: 'Eva Svobodová (1932–2010)', P0005: 'Josef Dvořák',
    };
    const batches: FakeMaterialBatch[] = [
        { id: 'b-box-2600', name: 'Krabice z půdy', at: '2026-10-10T10:00:00.000Z', done: '2026-10-10T11:30:00.000Z', note: 'Půda, 1980' },
    ];
    const folders = ['Dopisy', 'Fotky/1930', 'Fotky/1950', 'Fotky/Svatby', 'Listiny', 'Pohlednice', ''];
    const files: FakeMaterialFile[] = [];
    for (let i = 1; i <= 2600; i++) {
        const folder = folders[i % folders.length];
        const ext = i % 97 === 0 ? 'tif' : i % 53 === 0 ? 'pdf' : 'jpg';
        files.push(materialFile(i, {
            name: `sken-${i}.${ext}`,
            mime: ext === 'tif' ? 'image/tiff' : ext === 'pdf' ? 'application/pdf' : 'image/jpeg',
            batch: 'b-box-2600', path: `${folder ? `${folder}/` : ''}sken-${i}.${ext}`, from: 'batch from the Strom app',
            at: new Date(Date.UTC(2026, 9, 10, 10, Math.floor(i / 60) % 60, i % 60)).toISOString(),
            persons: i % 5 === 0 ? ['P0001'] : i % 7 === 0 ? ['P0002', 'P0003'] : [],
            ...(i % 11 === 0 ? { kind: 'photo' as const } : i % 13 === 0 ? { kind: 'document' as const } : {}),
            ...(i % 17 === 0 ? { title: `Pohled ze Žďáru ${i}` } : {}),
            ...(i % 250 === 0 ? { hidden: { at: '2026-10-11T08:00:00.000Z', by: 'app', reason: 'duplicate' as const }, state: 'skipped' as const } : {}),
        }));
    }
    for (let i = 2601; i <= 3000; i++) {
        files.push(materialFile(i, {
            name: `foto-${i}.jpg`, from: i % 2 ? 'the Strom app' : 'the terminal',
            at: new Date(Date.UTC(2026, 8, 1 + (i % 28), 9, 0, 0)).toISOString(),
            persons: i % 3 === 0 ? ['P0004'] : i % 4 === 0 ? ['P0005'] : [],
            ...(i % 9 === 0 ? { notes: [{ by: 'user', text: `Poznámka k fotce č. ${i}` }] } : {}),
        }));
    }
    return { files, batches, people };
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});

function crc32(buf: Buffer): number {
    let c = 0xffffffff;
    for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
}

/** A small PNG of one colour taken from the hash (a preview of a fake file). */
export function materialPng(sha: string, width = 32, height = 24): Buffer {
    const rgb = [0, 2, 4].map(i => parseInt(sha.slice(i, i + 2) || '80', 16));
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) row.set(rgb, 1 + x * 3);
    const raw = Buffer.concat(Array.from({ length: height }, () => row));
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr.set([8, 2, 0, 0, 0], 8);
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0)),
    ]);
}

const PERSON_REF = /^P\d{1,7}$/;
const FILE_REF = /^I\d{1,7}$/;

/** The answer to `/material*` (null: not a material path). */
function serveMaterial(b: FakeBridge, method: string, url: URL, postData: string | null):
    { status: number; body: unknown; headers?: Record<string, string> } | null {
    const m = b.material;
    const rest = url.pathname.replace(/^\/[^/]+/, '');
    const sortPath = /^\/material\/sort(?:\/([^/]+)(\/cancel|\/decided)?)?$/.exec(rest);
    if (!m || (!sortPath && !/^\/material(\/assign|\/hide|\/edit|\/delete)?$/.test(rest))) return null;
    const features = b.features ?? [];
    const refusal = (status: number, code: string, params?: Record<string, unknown>) =>
        ({ status, body: { error: code, code, text: code, ...(params ? { params } : {}) } });
    if (sortPath) {
        // Sort with the agent (spec 102 §13): only with an agent, only the research's files.
        if (!features.includes('material.sort')) return { status: 404, body: '' };
        const jobs = (m.sortJobs ??= new Map());
        const [, id, tail] = sortPath;
        const cancel = tail === '/cancel' ? tail : undefined;
        if (tail === '/decided') {
            // A row decided for good (spec 147 K2, only with `material.decided`): kept, said back.
            if (!features.includes('material.decided') || method !== 'POST') return { status: 404, body: '' };
            let body: Record<string, unknown>;
            try { body = JSON.parse(postData ?? ''); } catch { return refusal(400, 'material.body'); }
            (m.decisions ??= []).push({ sort: id, ...body });
            const at = new Date().toISOString();
            const ids = Array.isArray(body.ids) ? body.ids as string[] : [];
            return { status: 200, body: { id, decided: ids.map(x => ({ id: x, how: body.how, at })) } };
        }
        const shownJob = (j: NonNullable<FakeMaterial['sortJobs']> extends Map<string, infer J> ? J : never) => {
            const { polls: _p, ...out } = j;
            return out;
        };
        if (!id) {
            if (method !== 'POST') return { status: 404, body: '' };
            let body: Record<string, unknown>;
            try { body = JSON.parse(postData ?? ''); } catch { return refusal(400, 'sort.body'); }
            (m.sorts ??= []).push(body);
            if (m.sortRefuse === 'sort.not-ready') {
                return { status: 503, body: { error: 'not ready', code: 'sort.not-ready', text: 'not ready', params: { why: 'agent-busy' } }, headers: { 'retry-after': '30' } };
            }
            if (m.sortRefuse) return refusal(429, m.sortRefuse);
            const files = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === 'string') : [];
            const most = features.includes('material.sortRun') ? 1500 : 50;
            if (!files.length || files.length > most || files.some(f => !m.files.some(x => x.id === f))) return refusal(400, 'sort.ids');
            if (files.length > 50) {
                // A run: batches of 50 in the order sent, each its own sorting.
                const runs = (m.sortRuns ??= new Map());
                const runId = `run-20261117120000-${String(runs.size + 1).padStart(4, '0')}`;
                const parts: string[] = [];
                const n = Math.ceil(files.length / 50);
                for (let k = 0; k < n; k++) {
                    const part = { id: `sort-20261117120000-${String(jobs.size + 1).padStart(4, '0')}`, state: 'queued', files: files.slice(k * 50, k * 50 + 50), at: '2026-11-17T12:00:00Z', polls: 0, run: runId, part: k + 1, parts: n };
                    jobs.set(part.id, part);
                    parts.push(part.id);
                }
                runs.set(runId, { id: runId, parts });
                return { status: 202, body: { id: parts[0], state: 'queued', run: runId, parts } };
            }
            const job = { id: `sort-20261117120000-${String(jobs.size + 1).padStart(4, '0')}`, state: m.sortDoneAt === 0 ? 'done' : 'queued', files, at: '2026-11-17T12:00:00Z', polls: 0 };
            jobs.set(job.id, job);
            return { status: 202, body: { id: job.id, state: job.state } };
        }
        const run = m.sortRuns?.get(id);
        if (run) {
            const parts = run.parts.map(p => jobs.get(p)!);
            const live = (j: { state: string }) => j.state === 'queued' || j.state === 'working';
            const runState = () => parts.some(j => j.state === 'working') ? 'working' : parts.some(j => j.state === 'queued') ? 'queued'
                : parts.some(j => j.state === 'cancelled') ? 'cancelled' : parts.some(j => j.state === 'done') ? 'done' : 'failed';
            if (cancel) {
                if (method !== 'POST') return { status: 404, body: '' };
                (m.runCancels ??= []).push(id);
                let stopped = false;
                for (const j of parts) if (live(j)) { j.state = 'cancelled'; stopped = true; }
                return { status: 200, body: { id, state: runState(), cancelled: stopped } };
            }
            if (method !== 'GET') return { status: 404, body: '' };
            const at = parts.find(live);
            const waits = !!m.sortRunWaiting && at?.state === 'queued';
            if (at && at.state === 'queued' && m.sortRunStopAt === at.part) {
                for (const j of parts) if (live(j)) j.state = 'cancelled';
            } else if (at && !m.sortRunHold && !waits) {
                if (at.state === 'queued') { at.state = 'working'; at.filesDone = Math.min(12, at.files.length); }
                else if (m.sortRunFail === at.part) { at.state = 'failed'; at.reason = 'limit'; }
                else { at.state = 'done'; at.filesDone = at.files.length; }
            }
            const done = (j: typeof parts[number]) => j.state === 'done' ? j.files.length : j.filesDone ?? 0;
            return {
                status: 200, body: {
                    id, run: true, state: runState(), files: parts.reduce((t, j) => t + j.files.length, 0), filesDone: parts.reduce((t, j) => t + done(j), 0),
                    parts: parts.map(j => ({ id: j.id, part: j.part, state: j.state, files: j.files.length, ...(j.filesDone !== undefined ? { filesDone: j.filesDone } : {}) })),
                    ...(waits ? { waiting: m.sortRunWaiting } : {}),
                },
            };
        }
        const job = jobs.get(id);
        if (!job) return refusal(404, 'sort.none');
        if (cancel) {
            if (method !== 'POST') return { status: 404, body: '' };
            (m.cancels ??= []).push(id);
            if (job.state === 'queued' || job.state === 'working') job.state = 'cancelled';
            return { status: 200, body: shownJob(job) };
        }
        if (method !== 'GET') return { status: 404, body: '' };
        job.polls++;
        // A batch of a run moves with its run's GETs.
        if (job.run) { /* as the run says */ }
        else if ((job.state === 'queued' || job.state === 'working') && job.polls >= (m.sortDoneAt ?? 1)) job.state = 'done';
        else if (job.state === 'queued') job.state = 'working';
        if (job.state === 'working' && m.sortFilesDone !== undefined && !job.run) job.filesDone = m.sortFilesDone;
        if (job.state === 'working' && m.sortWorkingProposals) {
            job.proposals = (m.sortProposals ?? []).filter(p => job.files.includes(String(p.id))).slice(0, m.sortWorkingProposals);
        }
        if (job.state === 'done' && !job.proposals) {
            job.proposals = (m.sortProposals ?? []).filter(p => job.files.includes(String(p.id)));
        }
        if (job.state === 'done' && m.sortUnproposed && !job.unproposed) {
            job.unproposed = m.sortUnproposed.filter(u => job.files.includes(String(u.id)));
        }
        return { status: 200, body: shownJob(job) };
    }
    const busy = () => {
        m.busyTimes = (m.busyTimes ?? 0) - 1;
        const retry = m.busyRetry ?? 0;
        return { status: 409, body: { error: 'busy', code: 'material.busy', text: 'busy', retry },
            headers: { 'retry-after': String(retry), 'access-control-expose-headers': 'Retry-After' } };
    };
    const batchOf = (id?: string) => (id ? m.batches.find(x => x.id === id) : undefined);
    const concerns = (f: FakeMaterialFile, p: string) =>
        f.persons.includes(p) || !!f.sorted?.persons?.includes(p) || !!batchOf(f.batch)?.persons?.includes(p);
    const assignOn = features.includes('material.assign');
    const sourceOfOn = features.includes('material.sourceOf');
    const shown = (f: FakeMaterialFile): Record<string, unknown> => {
        // `uses.of` only behind `material.sourceOf` (Strom Research 1.35, spec 102 V1).
        const { of: _of, ...usesOlder } = f.uses ?? { excerpts: 0, sources: [], tasks: 0 };
        const g = f.uses && !sourceOfOn ? { ...f, uses: usesOlder } : f;
        if (assignOn) return { ...g };
        // An older research: no title, kind, date nor hidden.
        const { title: _t, kind: _k, date: _d, hidden: _h, ...older } = g;
        return older;
    };
    const peopleOf = (files: FakeMaterialFile[], batches: FakeMaterialBatch[]) => {
        const out: Record<string, string> = {};
        const add = (p: string) => { if (m.people[p]) out[p] = m.people[p]; };
        files.forEach(f => { f.persons.forEach(add); f.sorted?.persons?.forEach(add); });
        // The people citing a source the file is the file of (`material.sourceOf`, V1c).
        if (sourceOfOn) files.forEach(f => f.uses?.of?.forEach(o => (Array.isArray(o.cited) ? o.cited as string[] : []).forEach(add)));
        batches.forEach(x => x.persons?.forEach(add));
        return out;
    };

    if (rest === '/material') {
        if (method !== 'GET' || !features.includes('material.list')) return { status: 404, body: '' };
        m.asks.push(url.search.replace(/^\?/, '').split('&').filter(q => q && !q.startsWith('app=')).join('&'));
        if ((m.busyTimes ?? 0) > 0) return busy();
        if (m.listStatus) return refusal(m.listStatus, 'material.failed');
        const q = url.searchParams;
        const person = q.get('person');
        const batch = q.get('batch');
        const filesParam = q.get('files');
        const treesParam = q.get('trees');
        if ((person !== null && !PERSON_REF.test(person)) || (batch !== null && !batch.trim())
            || (filesParam !== null && filesParam !== '0' && filesParam !== '1')
            || (treesParam !== null && treesParam !== '0' && treesParam !== '1')) {
            return refusal(400, 'material.query');
        }
        // Family tree files (spec 117 §5) only to `trees=1` of a research with `material.trees`.
        const trees = treesParam === '1' && features.includes('material.trees');
        let files = trees ? m.files : m.files.filter(f => f.kind !== 'tree');
        if (person) files = files.filter(f => concerns(f, person));
        if (batch) files = files.filter(f => f.batch === batch);
        const batches = m.batches
            .map(x => ({ ...x, files: files.filter(f => f.batch === x.id).length }))
            .filter(x => x.files > 0);
        const listed = filesParam === '0' ? [] : files;
        return { status: 200, body: {
            files: listed.map(shown), batches,
            ...(assignOn ? { people: peopleOf(listed, batches) } : {}),
        } };
    }

    if (method !== 'POST' || !assignOn) return { status: 404, body: '' };
    if (rest === '/material/edit' && !features.includes('material.edit')) return { status: 404, body: '' };
    let body: Record<string, unknown>;
    try { body = JSON.parse(postData ?? ''); } catch { return refusal(400, 'material.body'); }
    if (!body || typeof body !== 'object') return refusal(400, 'material.body');
    if (rest === '/material/delete') {
        // Delete for good (spec 102 §9, the research's V3): a dry run lists what goes and signs that list; only that
        // confirmation deletes, and only while the list is still the same.
        if (!features.includes('material.delete')) return { status: 404, body: '' };
        (m.deletes ??= []).push(body);
        if ((m.busyTimes ?? 0) > 0) return busy();
        if (m.readonly) return refusal(403, 'material.readonly');
        const ids = body.files;
        if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500 || !ids.every(i => typeof i === 'string' && FILE_REF.test(i))
            || (body.dryRun !== true && typeof body.confirm !== 'string')) {
            return refusal(400, 'material.body');
        }
        const files = (ids as string[]).map(id => m.files.find(f => f.id === id));
        const missing = (ids as string[]).find((_, i) => !files[i]);
        if (missing) return refusal(404, 'material.file', { id: missing });
        // A family tree file a live source was made of (spec 117 §7): that source in `blockedBy`, deleted only with it.
        const liveOf = (f: FakeMaterialFile) => f.kind === 'tree'
            ? (f.uses?.of ?? []).filter(o => o.via === 'input' && typeof o.source === 'string').map(o => o.source as string) : [];
        const impacts = () => (files as FakeMaterialFile[]).map(f => ({
            id: f.id, name: f.name, sha: f.sha, sources: [], excerpts: 0, people: f.persons, links: 0, tasks: [], bytes: 'deleted', sameAs: [],
            ...(liveOf(f).length ? { blockedBy: liveOf(f) } : {}),
            ...(m.deleteImpacts?.[f.id] ?? {}),
        }));
        const signed = (deleteConfirms.get(b) ?? new Map<string, string>());
        deleteConfirms.set(b, signed);
        // The sources deleted first (spec 117 §7, research U3): only those of `blockedBy`, each standing in the tree.
        const retract = body.retractSources === undefined ? [] : body.retractSources;
        if (!Array.isArray(retract) || retract.length > 50 || !retract.every(x => typeof x === 'string' && /^S\d+$/.test(x))) return refusal(400, 'material.body');
        const blocked = new Set((files as FakeMaterialFile[]).flatMap(liveOf));
        if ((retract as string[]).some(x => !blocked.has(x))) return refusal(400, 'material.body');
        const xrefOf = (id: string) => new RegExp(`0 @([^@]+)@ SOUR\\n(?:[1-9].*\\n)*?1 REFN ${id}\\b`).exec(b.treeGed)?.[1] ?? null;
        for (const id of retract as string[]) {
            if (xrefOf(id)) continue;
            return (m.deleteRetracted ?? []).includes(id)
                ? { status: 409, body: { error: 'Already retracted.', code: 'source.retracted', text: 'retracted', params: { id } } }
                : { status: 404, body: { error: 'No such source.', code: 'source.unknown', text: 'unknown', params: { id } } };
        }
        const titleOf = (id: string) => (files as FakeMaterialFile[]).flatMap(f => f.uses?.of ?? []).find(o => o.source === id)?.title ?? id;
        const sourceImpacts = () => (retract as string[]).map(id => ({ id, title: titleOf(id), counts: {}, ...(m.deleteSourceImpacts?.[id] ?? {}) }));
        const both = retract.length ? { retractSources: retract } : {};
        if (body.dryRun === true) {
            const confirm = `confirm-${signed.size + 1}`;
            const list = impacts();
            const srcList = retract.length ? sourceImpacts() : undefined;
            signed.set(confirm, JSON.stringify({ ids, list, srcList }));
            return { status: 200, body: { files: ids, ...both, dryRun: true, impacts: list, ...(srcList ? { sourceImpacts: srcList } : {}), confirm } };
        }
        const was = signed.get(body.confirm as string);
        if (!was || JSON.stringify((JSON.parse(was) as { ids: unknown }).ids) !== JSON.stringify(ids)) return refusal(400, 'material.body');
        if (m.deleteChangeOnce) {
            m.deleteImpacts = { ...(m.deleteImpacts ?? {}), ...m.deleteChangeOnce };
            delete m.deleteChangeOnce;
        }
        if (m.deleteSourceChangeOnce) {
            m.deleteSourceImpacts = { ...(m.deleteSourceImpacts ?? {}), ...m.deleteSourceChangeOnce };
            delete m.deleteSourceChangeOnce;
        }
        const list = impacts();
        const srcList = retract.length ? sourceImpacts() : undefined;
        const signedFor = JSON.parse(was) as { list: unknown; srcList?: unknown };
        if (JSON.stringify(signedFor.list) !== JSON.stringify(list) || JSON.stringify(signedFor.srcList) !== JSON.stringify(srcList)) {
            return { status: 409, body: { error: 'changed', code: 'material.delete-changed', text: 'changed', impacts: list, ...(srcList ? { sourceImpacts: srcList } : {}) } };
        }
        const live = [...blocked].filter(x => !(retract as string[]).includes(x));
        if (live.length) {
            return { status: 409, body: { error: 'source-live', code: 'material.source-live', text: 'source-live', params: { sources: live.join(',') }, sources: live } };
        }
        if (m.deleteFailOnce) {
            // The research's write is whole (R7): a failure anywhere writes nothing.
            const fail = m.deleteFailOnce;
            delete m.deleteFailOnce;
            return fail;
        }
        signed.delete(body.confirm as string);
        m.files = m.files.filter(f => !(ids as string[]).includes(f.id));
        for (const id of retract as string[]) {
            b.treeGed = gedWithoutSource(b.treeGed, xrefOf(id)!);
            (m.deleteRetracted ??= []).push(id);
        }
        return {
            status: 200,
            body: { files: ids, deleted: ids, ...(retract.length ? { retracted: retract } : {}), impacts: list, ...(srcList ? { sourceImpacts: srcList } : {}), ...commitWrite(b) },
        };
    }
    if (rest === '/material/edit') {
        (m.edits ??= []).push(body);
        if ((m.busyTimes ?? 0) > 0) return busy();
        if (m.readonly) return refusal(403, 'material.readonly');
        const ids = body.ids;
        const fields = (['title', 'kind', 'date'] as const).filter(k => body[k] !== undefined);
        if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500 || !ids.every(i => typeof i === 'string' && FILE_REF.test(i))
            || fields.length === 0 || !fields.every(k => typeof body[k] === 'string')
            || (body.kind !== undefined && !['', 'photo', 'document', 'record', 'other'].includes(body.kind as string))) {
            return refusal(400, 'material.body');
        }
        const files = (ids as string[]).map(id => m.files.find(f => f.id === id));
        const missing = (ids as string[]).find((_, i) => !files[i]);
        if (missing) return refusal(404, 'material.file', { id: missing });
        const was: Record<string, Record<string, string>> = {};
        for (const f of files as FakeMaterialFile[]) {
            was[f.id] = {};
            for (const k of fields) {
                was[f.id][k] = (f[k] as string | undefined) ?? '';
                const v = body[k] as string;
                if (v) (f as unknown as Record<string, string>)[k] = v; else delete f[k];
            }
        }
        return { status: 200, body: { files: (files as FakeMaterialFile[]).map(shown), changed: files.length, was, people: peopleOf(files as FakeMaterialFile[], []), ...commitWrite(b) } };
    }
    (rest === '/material/assign' ? m.assigns : m.hides).push(body);
    if ((m.busyTimes ?? 0) > 0) return busy();
    if (m.readonly) return refusal(403, 'material.readonly');
    const ids = body.files;
    const now = new Date().toISOString();

    if (rest === '/material/hide') {
        if (!Array.isArray(ids) || ids.length === 0 || !ids.every(i => typeof i === 'string' && FILE_REF.test(i))
            || typeof body.hidden !== 'boolean'
            || (body.reason !== undefined && body.reason !== 'unrelated' && body.reason !== 'duplicate')) {
            return refusal(400, 'material.body');
        }
        const files = (ids as string[]).map(id => m.files.find(f => f.id === id));
        const missing = (ids as string[]).find((_, i) => !files[i]);
        if (missing) return refusal(404, 'material.file', { id: missing });
        m.priorState ??= new Map();
        for (const f of files as FakeMaterialFile[]) {
            if (body.hidden) {
                if (!f.hidden) m.priorState.set(f.id, f.state);
                f.hidden = { at: now, by: 'app', ...(body.reason ? { reason: body.reason as 'unrelated' | 'duplicate' } : {}) };
                f.state = 'skipped';
            } else if (f.hidden) {
                delete f.hidden;
                f.state = m.priorState.get(f.id) ?? 'new';
                m.priorState.delete(f.id);
            }
        }
        return { status: 200, body: { files: (files as FakeMaterialFile[]).map(shown), people: peopleOf(files as FakeMaterialFile[], []), ...commitWrite(b) } };
    }

    // POST /material/assign
    const add = body.add ?? [];
    const remove = body.remove ?? [];
    const hasFiles = ids !== undefined;
    const hasBatch = body.batch !== undefined;
    if (hasFiles === hasBatch || !Array.isArray(add) || !Array.isArray(remove)
        || (add.length === 0 && remove.length === 0)
        || ![...add, ...remove].every(p => typeof p === 'string' && PERSON_REF.test(p))
        || add.some(p => remove.includes(p))
        || (hasFiles && (!Array.isArray(ids) || ids.length === 0 || ids.length > 5000 || !ids.every(i => typeof i === 'string' && FILE_REF.test(i))))
        || (hasBatch && (typeof body.batch !== 'string' || !body.batch))) {
        return refusal(400, 'material.body');
    }
    const known = new Set([...Object.keys(m.people), ...(m.knownPersons ?? [])]);
    const unknown = [...add, ...remove].find(p => !known.has(p as string));
    if (unknown) return refusal(404, 'material.person', { id: unknown });
    const addP = add as string[];
    const removeP = remove as string[];
    const drop = (f: FakeMaterialFile) => {
        f.persons = f.persons.filter(p => !removeP.includes(p));
        if (f.sorted?.persons) f.sorted.persons = f.sorted.persons.filter(p => !removeP.includes(p));
    };
    if (hasBatch) {
        const batch = batchOf(body.batch as string);
        if (!batch) return refusal(404, 'material.batch', { batch: body.batch });
        batch.persons = [...(batch.persons ?? []).filter(p => !removeP.includes(p)), ...addP.filter(p => !(batch.persons ?? []).includes(p))];
        const files = m.files.filter(f => f.batch === batch.id);
        files.forEach(drop);
        return { status: 200, body: { files: files.map(shown), people: peopleOf(files, [batch]), kept: [], ...commitWrite(b) } };
    }
    const files = (ids as string[]).map(id => m.files.find(f => f.id === id));
    const missing = (ids as string[]).find((_, i) => !files[i]);
    if (missing) return refusal(404, 'material.file', { id: missing });
    const kept: { id: string; person: string; batch: string }[] = [];
    for (const f of files as FakeMaterialFile[]) {
        for (const p of addP) if (!f.persons.includes(p)) f.persons.push(p);
        drop(f);
        const batch = batchOf(f.batch);
        for (const p of removeP) if (batch?.persons?.includes(p)) kept.push({ id: f.id, person: p, batch: batch.id });
    }
    const keptBatches = m.batches.filter(x => kept.some(k => k.batch === x.id));
    return { status: 200, body: { files: (files as FakeMaterialFile[]).map(shown), people: peopleOf(files as FakeMaterialFile[], keptBatches), kept, ...commitWrite(b) } };
}

/** A preview or the file of a material (`GET /media/<sha>?thumb=` / `?file=1`); null: not one. */
function serveMaterialMedia(b: FakeBridge, sha: string, url: URL):
    { status: number; body: unknown; type?: string; headers?: Record<string, string> } | null {
    const m = b.material;
    if (!m) return null;
    const file = m.files.find(f => f.sha === sha);
    const thumb = url.searchParams.get('thumb');
    if (thumb !== null) {
        if (!(b.features ?? []).includes('material.thumb')) return null;
        const px = Number(thumb);
        if (![128, 256, 512].includes(px)) return { status: 400, body: { error: 'size', code: 'thumb.size', text: 'size' } };
        m.thumbAsks.push(`${sha}@${px}`);
        if (m.thumbBusy) {
            return { status: 503, body: { error: 'busy', code: 'thumb.busy', text: 'busy', retry: 1 },
                headers: { 'retry-after': '1', 'access-control-expose-headers': 'Retry-After' } };
        }
        if (!file) return { status: 404, body: { error: 'unknown' } };
        if (file.here === false) return { status: 410, body: { error: 'gone', code: 'media.gone', text: 'gone' } };
        if (!/^(image\/(jpeg|png|heic|heif)|application\/pdf)$/.test(file.mime ?? '')) {
            return { status: 415, body: { error: 'type', code: 'thumb.type', text: 'type' } };
        }
        return { status: 200, body: materialPng(sha, Math.min(px, 64), Math.min(px, 48)), type: 'image/png',
            headers: { 'cache-control': 'private, max-age=86400' } };
    }
    if (url.searchParams.get('file') === '1' && file && !b.mediaFiles.has(sha)) {
        if (file.here === false) return { status: 410, body: { error: 'gone', code: 'media.gone', text: 'gone' } };
        return (file.mime ?? '').startsWith('image/')
            ? { status: 200, body: materialPng(sha, 320, 240), type: 'image/png' }
            : { status: 200, body: Buffer.from(`fake ${file.name}`), type: file.mime ?? 'application/octet-stream' };
    }
    return null;
}

export async function fakeBridge(page: Page, init: Partial<FakeBridge> = {}): Promise<FakeBridge> {
    const b: FakeBridge = {
        head: HEAD,
        accepts: { sync: { auto: 'off' }, sources: true, verified: true, media: null },
        inbox: [], sends: [], lastIntake: null,
        syncReply: { status: 200, body: { ok: true, input: 'I0042', changes: 6, inbox: true } },
        treeGed: researchGed(),
        down: false,
        links: ['send', 'open', 'live', 'app', 'setup'],
        posts: [],
        mediaKnown: new Map(), mediaPuts: [], mediaAsks: [], mediaPutStatus: 200, mediaFiles: new Map(),
        ...init,
    };
    const serve = async (route: Route) => {
        if (b.down) return route.abort('connectionrefused');
        const url = new URL(route.request().url());
        (b.seen ??= []).push(`${route.request().method()} ${url.pathname.replace(/^\/[^/]+/, '')}`);
        if (b.busy && route.request().method() !== 'OPTIONS') {
            return route.fulfill({ status: 503, headers: { ...cors, 'content-type': 'application/json', 'retry-after': '2' }, body: JSON.stringify({ error: 'busy' }) });
        }
        // A start answered late: the app may have given up on it meanwhile (its request gone, the answer goes nowhere).
        let late = false;
        const json = (status: number, body: unknown) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) })
            .catch((err: unknown) => { if (!late) throw err; });
        if (route.request().method() === 'OPTIONS') {
            return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, PUT, POST, DELETE', 'access-control-allow-headers': '*' } });
        }
        // A new token: the old address turns everything down (as the research does an unknown token:
        // 404 without a body, core/live.ts).
        const method = route.request().method();
        if ((b.rotateAt === 'sync' && method === 'POST' && url.pathname.endsWith('/sync'))
            || (b.rotateAt === 'done' && method === 'POST' && /\/batch\/[^/]+\/done$/.test(url.pathname))
            || (typeof b.rotateAt === 'number' && method === 'PUT' && /\/media\//.test(url.pathname) && b.mediaPuts.length >= b.rotateAt)) {
            b.rotated = true;
            b.rotateAt = undefined;
        }
        if (`${url.origin}/${url.pathname.split('/')[1]}` !== (b.rotated ? BRIDGE2 : BRIDGE)) {
            const code = b.tokenRefusal ?? 404;
            return code === 404 ? route.fulfill({ status: 404, headers: cors, body: '' }) : json(code, { error: 'unknown token' });
        }
        if (method === 'POST' && url.pathname.endsWith('/media/known') && (b.features ?? []).includes('media.known')) {
            let shas: string[] = [];
            try { shas = (JSON.parse(route.request().postData() ?? '{}') as { shas: string[] }).shas ?? []; } catch { /* none */ }
            (b.knownAsks ??= []).push(shas);
            const known: Record<string, unknown> = {};
            for (const sha of shas) {
                const id = b.mediaKnown.get(sha);
                known[sha] = id ? { id, kind: 'input', mime: 'image/jpeg', bytes: 10, here: true } : b.mediaQueued?.has(sha) ? { queued: true } : null;
            }
            return json(200, { known });
        }
        const listPut = /\/lists\/([A-Za-z0-9-]{1,64})$/.exec(url.pathname);
        if (listPut && method === 'PUT') {
            if (!(b.features ?? []).includes('media.list')) return json(404, { error: 'Not found.', code: 'route.unknown' });
            let body: Record<string, unknown> = {};
            try { body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>; } catch { /* kept empty */ }
            (b.listPuts ??= []).push({ ref: listPut[1], body });
            const status = b.listPutStatus ?? 200;
            if (status !== 200) return json(status, { error: 'refused', code: status === 413 ? 'list.large' : status === 403 ? 'app.only' : 'list.bad-body' });
            const persons = Array.isArray(body.persons) ? body.persons as string[] : [];
            return json(200, { list: listPut[1], persons: persons.length, unknown: [] });
        }
        const media = /\/media\/([0-9a-f]{64})$/.exec(url.pathname);
        if (media) {
            const sha = media[1];
            const mat = method === 'GET' ? serveMaterialMedia(b, sha, url) : null;
            if (mat) {
                return Buffer.isBuffer(mat.body)
                    ? route.fulfill({ status: mat.status, headers: { ...cors, 'content-type': mat.type ?? 'application/octet-stream', ...(mat.headers ?? {}) }, body: mat.body })
                    : route.fulfill({ status: mat.status, headers: { ...cors, 'content-type': 'application/json', ...(mat.headers ?? {}) }, body: JSON.stringify(mat.body) });
            }
            if (route.request().method() === 'PUT') {
                const body = route.request().postDataBuffer();
                b.mediaPuts.push({ sha, headers: route.request().headers(), bytes: body?.length ?? 0 });
                if (b.listLostOnce && route.request().headers()['x-strom-list-ref']) {
                    b.listLostOnce = false;
                    return json(404, { error: 'no list', code: 'media.no-list', list: route.request().headers()['x-strom-list-ref'] });
                }
                if (b.mediaPutStatus !== 200) return json(b.mediaPutStatus, b.mediaPutReply ?? { error: 'no' });
                // Content it has: said so (as the research does), nothing new.
                const prior = b.mediaKnown.get(sha);
                if (prior) {
                    const h = route.request().headers();
                    const added = b.knownAdds && (h['x-strom-person'] || h['x-strom-note'])
                        ? { added: { persons: h['x-strom-person'] ? [h['x-strom-person']] : [], note: !!h['x-strom-note'] } } : {};
                    return json(200, { known: prior, kind: 'input', ...added });
                }
                const h = route.request().headers();
                if ((b.features ?? []).includes('media.queued') && /respond-async/.test(h['prefer'] ?? '') && h['x-strom-batch']) {
                    (b.mediaQueued ??= new Map()).set(sha, { batch: h['x-strom-batch'], path: decodeURIComponent(h['x-strom-path'] ?? '') });
                    return route.fulfill({ status: 202, headers: { ...cors, 'content-type': 'application/json', 'preference-applied': 'respond-async' },
                        body: JSON.stringify({ sha, bytes: body?.length ?? 0, queued: true, batch: h['x-strom-batch'] }) });
                }
                const id = `I${String(100 + b.mediaPuts.length).padStart(4, '0')}`;
                b.mediaKnown.set(sha, id);
                // A task for the agent comes of it, unless the research sorts only on request (spec 130 K1.3:
                // `intake.auto` off, or not said, which is off).
                const sorts = !(b.features ?? []).includes('intake.auto') || (b.intake?.intake as { auto?: unknown } | undefined)?.auto === true;
                // With the family's material on (spec 017), a new file is a commit, as in the research.
                return json(200, { input: id, ...(sorts ? { task: `T${id.slice(1)}` } : {}), ...(b.material ? commitWrite(b) : {}) });
            }
            if (url.searchParams.get('file') === '1') {
                const file = b.mediaFiles.get(sha);
                return file
                    ? route.fulfill({ status: 200, headers: { ...cors, 'content-type': file.type, 'content-length': String(file.body.length) }, body: file.body })
                    : json(410, { error: 'gone' });
            }
            b.mediaAsks.push(sha);
            const known = b.mediaKnown.get(sha);
            return known ? json(200, { known }) : json(404, { error: 'unknown' });
        }
        if (b.material?.writeDelayMs && method === 'POST' && /\/material\/(assign|hide)$/.test(url.pathname)) {
            await new Promise(resolve => setTimeout(resolve, b.material!.writeDelayMs));
        }
        const material = serveMaterial(b, method, url, route.request().postData());
        if (material) {
            return material.body === ''
                ? route.fulfill({ status: material.status, headers: cors, body: '' })
                : route.fulfill({ status: material.status, headers: { ...cors, 'content-type': 'application/json', ...(material.headers ?? {}) }, body: JSON.stringify(material.body) });
        }
        const hist = serveHistory(b, method, url, route.request().postData());
        if (hist) return json(hist.status, hist.body);
        const dups = await serveDuplicates(b, method, url, route.request().postData());
        if (dups) return json(dups.status, dups.body);
        const hyp = serveHypotheses(b, method, url, route.request().postData());
        if (hyp) return json(hyp.status, hyp.body);
        const conf = serveSourcesConfirm(b, method, url, route.request().postData());
        if (conf) return json(conf.status, conf.body);
        const retract = await serveSourceRetract(b, method, url, route.request().postData());
        if (retract) {
            if (retract.abort) return route.abort('connectionrefused');
            return retract.body === '' ? route.fulfill({ status: retract.status, headers: cors, body: '' }) : json(retract.status, retract.body);
        }
        const split = await serveSourcesSplit(b, method, url, route.request().postData());
        if (split) return json(split.status, split.body);
        const qual = serveQuality(b, method, url, route.request().postData());
        if (qual) return json(qual.status, qual.body);
        const names = await serveSurnames(b, method, url);
        if (names) {
            return route.fulfill({ status: names.status, headers: { ...cors, 'content-type': 'application/json',
                ...(names.retryAfter ? { 'retry-after': names.retryAfter, 'access-control-expose-headers': 'Retry-After' } : {}) }, body: JSON.stringify(names.body) });
        }
        const fx = serveFixes(b, method, url);
        if (fx) return json(fx.status, fx.body);
        const pl = servePlaces(b, method, url, route.request().postData());
        if (pl) return json(pl.status, pl.body);
        const rd = b.read;
        // A read page's image (`read/<id>/page/<n>.jpg`): a drawn sheet with ruled lines (invented, no real document).
        const pageImg = /\/read\/([^/]+)\/page\/(\d+)\.jpg$/.exec(url.pathname);
        if (rd && pageImg && method === 'GET') {
            rd.pageAsks.push(`${decodeURIComponent(pageImg[1])}/${pageImg[2]}`);
            const lines = Array.from({ length: 24 }, (_, i) => `<line x1="40" x2="560" y1="${60 + i * 30}" y2="${60 + i * 30}" stroke="#c9bfa8" stroke-width="2"/>`).join('');
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" viewBox="0 0 600 800"><rect width="600" height="800" fill="#f6efe0"/>${lines}</svg>`;
            return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'image/svg+xml' }, body: svg });
        }
        if (rd && method === 'GET' && /\/reads$/.test(url.pathname) && (rd.history || rd.historyReply)) {
            rd.historyAsks = (rd.historyAsks ?? 0) + 1;
            if (rd.historyReply) return json(rd.historyReply.status, rd.historyReply.body);
            return json(200, { reads: rd.history });
        }
        // A source read again from its original (spec 059): a reading like any other, with its source.
        if (rd?.startDelayMs && method === 'POST' && (/\/sources\/read$/.test(url.pathname) || /\/read(?:\/[^/]+\/again)?$/.test(url.pathname))) {
            late = true;
            await new Promise(resolve => setTimeout(resolve, rd.startDelayMs));
        }
        const taskPath = /\/sources\/([^/]+)\/read\/([^/]+)\/task$/.exec(url.pathname);
        if (rd && taskPath && method === 'POST' && b.features?.includes('read.sourceTask')) {
            let body: Record<string, unknown> = {};
            try { body = JSON.parse(route.request().postData() ?? '{}'); } catch { /* keep empty */ }
            (rd.taskPosts ??= []).push({ source: decodeURIComponent(taskPath[1]), read: decodeURIComponent(taskPath[2]), body });
            if (rd.taskReply) return json(rd.taskReply.status, rd.taskReply.body);
            return json(200, body.how === 'save' ? {} : { task: 'T0043', ...(body.how === 'now' ? { chat: 'chat-1' } : {}) });
        }
        // The agent's proposal for a confirmed transcript (spec 059 §3): taken, kept or undone.
        if (rd && method === 'POST' && /\/sources\/proposal$/.test(url.pathname) && b.features?.includes('sources.proposal')) {
            let body: Record<string, unknown> = {};
            try { body = JSON.parse(route.request().postData() ?? '{}'); } catch { /* keep empty */ }
            (rd.proposalPosts ??= []).push(body);
            if (rd.proposalReply) return json(rd.proposalReply.status, rd.proposalReply.body);
            return json(200, { ok: true, source: body.source, take: body.take });
        }
        // The setting "Task from a new reading" (spec 059 §4): said in `accepts.read.sourceTask` from then on.
        if (rd && method === 'POST' && /\/sourceTask$/.test(url.pathname) && b.features?.includes('read.sourceTask')) {
            let body: Record<string, unknown> = {};
            try { body = JSON.parse(route.request().postData() ?? '{}'); } catch { /* keep empty */ }
            (rd.settingPosts ??= []).push(body);
            if (rd.settingReply) return json(rd.settingReply.status, rd.settingReply.body);
            const accepts = (b.accepts ?? {}) as Record<string, unknown>;
            b.accepts = { ...accepts, read: { ...(accepts.read as Record<string, unknown> ?? {}), sourceTask: body.sourceTask } };
            return json(200, { ok: true, sourceTask: body.sourceTask });
        }
        if (rd && method === 'POST' && /\/sources\/read$/.test(url.pathname) && b.features?.includes('read.source')) {
            let body: Record<string, unknown> = {};
            try { body = JSON.parse(route.request().postData() ?? '{}'); } catch { /* keep empty */ }
            (rd.sourcePosts ??= []).push(body);
            if (rd.sourceReply) return json(rd.sourceReply.status, rd.sourceReply.body);
            const now = new Date().toISOString();
            const source = String(body.source ?? '');
            const reading: FakeReading = { id: rd.nextId, state: 'queued', version: 1, at: now, since: now, files: 1, pages: 1,
                readers: body.readers === 2 ? 2 : 1, done: 0, entries: 0, name: source, person: '', from: 'app', source };
            rd.reads = [reading, ...rd.reads.filter(r => r.id !== reading.id)];
            return json(202, { read: reading.id, state: 'queued', version: 1, source });
        }
        const readPath = /\/read(?:\/([^/]+)(?:\/(cancel|again))?)?$/.exec(url.pathname);
        if (rd && readPath) {
            const id = readPath[1] ? decodeURIComponent(readPath[1]) : '';
            const verb = readPath[2] ?? '';
            let body: Record<string, unknown> = {};
            try { body = JSON.parse(route.request().postData() ?? '{}'); } catch { /* keep empty */ }
            const now = new Date().toISOString();
            if (method === 'POST' && !id) {
                rd.posts.push(body);
                if (rd.startReply) {
                    return route.fulfill({ status: rd.startReply.status, headers: { ...cors, 'content-type': 'application/json',
                        ...(rd.startReply.retryAfter ? { 'retry-after': rd.startReply.retryAfter } : {}) }, body: JSON.stringify(rd.startReply.body) });
                }
                const files = Array.isArray(body.files) ? body.files.length : 0;
                const reading: FakeReading = { id: rd.nextId, state: 'queued', version: 1, at: now, since: now, files, pages: files,
                    readers: body.readers === 2 ? 2 : 1, done: 0, entries: 0, name: rd.readName ?? 'zapis.jpg', person: typeof body.person === 'string' ? body.person : '', from: 'app' };
                rd.reads = [reading, ...rd.reads.filter(r => r.id !== reading.id)];
                return json(202, { read: reading.id, state: 'queued', version: 1 });
            }
            const reading = rd.reads.find(r => r.id === id);
            if (method === 'POST' && verb === 'cancel') {
                rd.cancels.push(id);
                if (rd.cancelReply) return json(rd.cancelReply.status, rd.cancelReply.body);
                if (!reading) return json(404, { error: 'No such reading.', code: 'read.none', text: 'No such reading.' });
                const was = reading.state;
                if (was === 'queued' || was === 'reading' || was === 'checking') { reading.state = 'cancelled'; reading.since = now; }
                return json(200, { read: id, state: reading.state, version: reading.version, cancelled: reading.state === 'cancelled' && was !== 'cancelled' });
            }
            if (method === 'POST' && verb === 'again') {
                rd.agains.push({ id, body });
                if (rd.againReply) return json(rd.againReply.status, rd.againReply.body);
                if (!reading) return json(404, { error: 'No such reading.', code: 'read.none', text: 'No such reading.' });
                reading.state = 'queued';
                reading.version += 1;
                reading.since = now;
                reading.done = 0;
                return json(202, { read: id, state: 'queued', version: reading.version });
            }
            if (method === 'GET' && id && !verb) {
                const result = rd.results.get(id);
                return result ? json(200, result) : json(404, { error: 'No such reading.', code: 'read.none', text: 'No such reading.' });
            }
        }
        // "Research on" (spec 064): the computer's choice written, or the bridge switched off (it goes once it answered).
        if (b.live && method === 'POST' && /^\/[^/]+\/live$/.test(url.pathname)) {
            let body: Record<string, unknown> = {};
            try { body = JSON.parse(route.request().postData() ?? '{}'); } catch { /* keep empty */ }
            b.live.writes.push(body);
            if (b.live.reply) return json(b.live.reply.status, b.live.reply.body);
            if (body.do === 'stop' && b.features?.includes('live.stop')) {
                await json(202, { stopping: true });
                b.down = true;
                return;
            }
            if ((body.idleMinutes === 0 || body.idleMinutes === 120) && b.features?.includes('live.idle')) {
                b.live.idleMinutes = body.idleMinutes;
                return json(200, { live: { idleMinutes: b.live.idleMinutes, idleChoices: b.live.idleChoices ?? [0, 120] } });
            }
            return json(400, { error: 'Not a body /live takes.', code: 'live.body' });
        }
        // The books' settings (spec 105 §4): a number of tasks or the downloaded book first, or back to the default.
        if (b.books && method === 'POST' && /\/books$/.test(url.pathname) && b.features?.includes('books')) {
            let body: Record<string, unknown> = {};
            try { body = JSON.parse(route.request().postData() ?? '{}'); } catch { /* keep empty */ }
            b.books.posts.push(body);
            if (b.books.reply) return json(b.books.reply.status, b.books.reply.body);
            const set = { ...(b.books.books.settings as Record<string, unknown>) };
            if (body.minTasks === 'default') Object.assign(set, { minTasks: set.minTasksDefault ?? 5, minTasksOwn: false });
            else if (typeof body.minTasks === 'number' && Number.isInteger(body.minTasks) && body.minTasks >= 1 && body.minTasks <= 999) {
                Object.assign(set, { minTasks: body.minTasks, minTasksOwn: true });
            } else if (body.sameBook === 'default') Object.assign(set, { sameBook: set.sameBookDefault ?? 'no', sameBookOwn: false });
            else if (body.sameBook === 'yes' || body.sameBook === 'no') Object.assign(set, { sameBook: body.sameBook, sameBookOwn: true });
            else return json(400, { error: 'Not a body /books takes.', code: 'books.body' });
            b.books.books = { ...b.books.books, settings: set };
            return json(200, { books: { settings: set }, head: b.head, parent: b.head });
        }
        // The whole book of an archive (spec 105 K6.2): the person's word, its archive said back.
        if (b.books?.whole && method === 'POST' && /\/books\/whole$/.test(url.pathname) && b.features?.includes('books.whole')) {
            const w = b.books.whole;
            let body: Record<string, unknown> = {};
            try { body = JSON.parse(route.request().postData() ?? '{}'); } catch { /* keep empty */ }
            w.posts.push(body);
            if (w.hold) await w.hold;
            if (w.reply) return json(w.reply.status, w.reply.body);
            const archives = (b.books.books.archives ?? []) as Record<string, unknown>[];
            const a = archives.find(x => x.host === body.archive);
            if (!a) return json(404, { error: 'No such archive.', code: 'books.whole.archive' });
            if (!(body.have === true || body.have === false || body.have === 'default')) return json(400, { error: 'Not a body.', code: 'books.whole.body' });
            const next = { ...a, own: body.have === 'default' ? null : { have: body.have, at: '2026-12-01T10:00:00Z', by: 'app' } };
            const have = body.have === 'default' ? a.how === 'allowed' : body.have;
            Object.assign(next, { have });
            if (!w.lag) b.books.books = { ...b.books.books, archives: archives.map(x => x === a ? next : x) };
            // As the research says it: the archive without its counts, `fix` beside it.
            const { fix: nFix, undoable: _u, ...said } = next as Record<string, unknown>;
            return json(200, { archive: said, changed: true, fix: nFix ?? 0, head: b.head, parent: b.head });
        }
        // The archive's tasks set right (spec 105 K6.4): preview, apply with the preview's stamp, undo.
        if (b.books?.whole && method === 'POST' && /\/books\/fix$/.test(url.pathname) && b.features?.includes('books.fix')) {
            const w = b.books.whole;
            let body: Record<string, unknown> = {};
            try { body = JSON.parse(route.request().postData() ?? '{}'); } catch { /* keep empty */ }
            w.fixPosts.push(body);
            if (w.fixReply) return json(w.fixReply.status, w.fixReply.body);
            const archives = (b.books.books.archives ?? []) as Record<string, unknown>[];
            const a = archives.find(x => x.host === body.archive);
            if (!a) return json(404, { error: 'No such archive.', code: 'books.whole.archive' });
            const set = (over: Record<string, unknown>): void => {
                b.books!.books = { ...b.books!.books, archives: archives.map(x => x === a ? { ...a, ...over } : x) };
            };
            const p = w.preview;
            if (body.do === 'preview') {
                return json(200, { archive: a.host, have: a.have, stamp: p?.stamp ?? 'S0', changes: p?.changes ?? [], left: p?.left ?? [], undoable: [] });
            }
            if (body.do === 'apply') {
                if (!p || p.changes.length === 0) return json(409, { error: 'Nothing to set right.', code: 'books.fix.none' });
                if (body.stamp !== p.stamp) return json(409, { error: 'Changed.', code: 'books.fix.changed', stamp: p.stamp });
                set({ fix: 0, undoable: p.changes.length });
                return json(200, { done: p.changes.map(c => c.task), changes: p.changes, head: b.head, parent: b.head });
            }
            if (body.do === 'undo') {
                const n = Number(a.undoable ?? 0);
                set({ fix: Number(a.fix ?? 0) + n, undoable: 0 });
                return json(200, { undone: (p?.changes ?? []).slice(0, n).map(c => c.task), changed: [], head: b.head, parent: b.head });
            }
            return json(400, { error: 'Not a body.', code: 'books.fix.body' });
        }
        // Census records (spec 106 §2.2): `{"on": bool}` exactly, written for this tree; the same value again writes nothing.
        if (b.census && method === 'POST' && /\/census$/.test(url.pathname) && b.features?.includes('census')) {
            let body: unknown = null;
            try { body = JSON.parse(route.request().postData() ?? ''); } catch { /* not JSON */ }
            b.census.posts.push(body);
            const said = b.census.replies.shift();
            if (said) return json(said.status, said.body);
            const r = body && typeof body === 'object' ? body as Record<string, unknown> : null;
            if (!r || Object.keys(r).length !== 1 || typeof r.on !== 'boolean') {
                return json(400, { error: 'Not a body /census takes.', code: 'census.body' });
            }
            const was = (b.census.census as { on?: unknown } | null)?.on;
            b.census.census = { on: r.on, held: r.on ? 0 : b.census.heldOff };
            return json(200, { census: b.census.census, ...(was === r.on ? { head: b.head, parent: b.head } : commitWrite(b)) });
        }
        // Sorting of closed batches (spec 130): `{"auto": bool}` exactly; the same value again writes nothing.
        if (b.intake && method === 'POST' && /\/intake$/.test(url.pathname) && b.features?.includes('intake.auto')) {
            let body: unknown = null;
            try { body = JSON.parse(route.request().postData() ?? ''); } catch { /* not JSON */ }
            b.intake.posts.push(body);
            const said = b.intake.replies.shift();
            if (said) return json(said.status, said.body);
            const r = body && typeof body === 'object' ? body as Record<string, unknown> : null;
            if (!r || Object.keys(r).length !== 1 || typeof r.auto !== 'boolean') {
                return json(400, { error: 'Not a body /intake takes.', code: 'intake.body' });
            }
            const was = (b.intake.intake as { auto?: unknown } | undefined)?.auto;
            b.intake.intake = { auto: r.auto };
            return json(200, { intake: b.intake.intake, ...(was === r.auto ? { head: b.head, parent: b.head } : commitWrite(b)) });
        }
        // Sorting with the agent without asking (spec 102 U8): only `ask` is written; `no` is the terminal's.
        if (b.sortConfirm && method === 'POST' && /\/settings\/sort$/.test(url.pathname) && b.features?.includes('sort.confirm')) {
            let body: unknown = null;
            try { body = JSON.parse(route.request().postData() ?? ''); } catch { /* not JSON */ }
            b.sortConfirm.posts.push(body);
            const said = b.sortConfirm.replies.shift();
            if (said) return json(said.status, said.body);
            const r = body && typeof body === 'object' ? body as Record<string, unknown> : null;
            if (!r || Object.keys(r).length !== 1 || (r.confirm !== 'ask' && r.confirm !== 'no')) {
                return json(400, { error: 'Not a body /settings/sort takes.', code: 'sort.body' });
            }
            const was = (b.sortConfirm.sort as { confirm?: unknown } | undefined)?.confirm;
            if (was === r.confirm) return json(200, { sort: b.sortConfirm.sort, head: b.head, parent: b.head });
            if (r.confirm === 'no' && (!b.features?.includes('sort.confirm.app') || b.sortConfirm.raiseReason)) {
                return json(403, { error: 'Only a person in the research terminal switches this on.', code: 'sort.raise',
                    command: 'strom config set sort.confirm no --for-tree', ...(b.sortConfirm.raiseReason ? { reason: b.sortConfirm.raiseReason } : {}) });
            }
            b.sortConfirm.sort = { confirm: r.confirm };
            return json(200, { sort: b.sortConfirm.sort, ...commitWrite(b) });
        }
        // Starting the agent without confirming (spec 123 P2): the computer's setting, no commit.
        if (b.runConfirm && method === 'POST' && /\/settings\/run$/.test(url.pathname) && b.features?.includes('run.confirm')) {
            let body: unknown = null;
            try { body = JSON.parse(route.request().postData() ?? ''); } catch { /* not JSON */ }
            b.runConfirm.posts.push(body);
            const said = b.runConfirm.replies.shift();
            if (said) return json(said.status, said.body);
            const r = body && typeof body === 'object' ? body as Record<string, unknown> : null;
            if (!r || Object.keys(r).length !== 1 || (r.confirm !== 'ask' && r.confirm !== 'no')) {
                return json(400, { error: 'Not a body /settings/run takes.', code: 'run.body' });
            }
            if (r.confirm === 'no' && r.confirm !== b.runConfirm.confirm && b.runConfirm.raiseReason) {
                return json(403, { error: 'Not switched on here.', code: 'run.raise', command: 'strom config set run.confirm no',
                    reason: b.runConfirm.raiseReason });
            }
            b.runConfirm.confirm = r.confirm;
            return json(200, { run: { confirm: r.confirm } });
        }
        // A heavy part apart (research 1.26.0, `status.parts`): its rev and its fields as the full status has them.
        const partPath = /\/status\/([A-Za-z]+)$/.exec(url.pathname);
        if (partPath && method === 'GET' && b.features?.includes('status.parts')) {
            (b.partReads ??= []).push(partPath[1]);
            if (partPath[1] === 'books' && b.books && b.features.includes('books')) {
                return json(200, { part: 'books', rev: partRev(b.books.books), head: b.head, books: b.books.books });
            }
            if (partPath[1] !== 'waiting') return json(404, { error: 'no such part', code: 'status.part' });
            return json(200, { part: 'waiting', rev: partRev(b.waiting), head: b.head, ...(b.waiting ? { waiting: b.waiting } : {}) });
        }
        if (url.pathname.endsWith('/status')) {
            if (b.statusHang) return new Promise<void>(() => { /* never answers */ });
            if (b.statusGate) {
                b.statusOpen = (b.statusOpen ?? 0) + 1;
                b.statusOpenMax = Math.max(b.statusOpenMax ?? 0, b.statusOpen);
                await b.statusGate;
                b.statusOpen--;
            }
            if (b.statusCode) return json(b.statusCode, { error: 'not here' });
            // The light status: its heavy parts left out, their revs said instead.
            const light = b.features?.includes('status.parts') && url.searchParams.get('parts') === '1';
            (b.statusAsks ??= []).push(url.searchParams.get('parts') === '1' ? 'parts' : 'full');
            return json(200, {
                tree: { id: UUID, name: 'Fíškovi' }, head: b.head, links: b.links,
                accepts: b.accepts, inbox: { trees: b.inbox, material: 0 }, lastIntake: b.lastIntake,
                ...(b.batches ? { batches: b.batches } : {}),
                ...(b.strom ? { strom: b.strom } : {}),
                ...(b.waiting && !light ? { waiting: b.waiting } : {}),
                ...(light ? { parts: { waiting: partRev(b.waiting), ...(b.books && b.features?.includes('books') ? { books: partRev(b.books.books) } : {}) } } : {}),
                ...(b.books && !light && b.features?.includes('books') ? { books: b.books.books } : {}),
                ...(b.features ? { features: b.features } : {}),
                ...(b.accepts ? { sends: b.sends } : {}),
                ...(b.read ? { reads: b.read.reads } : {}),
                ...(b.phone ? { phone: { state: b.phone.state === 'on' || b.phone.state === 'error' ? b.phone.state : 'off', phones: b.phone.phones.length } } : {}),
                ...(b.history ? {
                    history: { rev: b.history.rev, ...(b.history.placeEstimate ? { placeEstimate: b.history.placeEstimate } : {}) },
                    experiments: {
                        history: b.history.searching, ...(b.history.split ? { ...b.history.split } : {}),
                        ...(b.history.pace ? { historyPace: b.history.pace } : {}),
                        ...(b.history.kinds ? { kinds: b.history.kinds.kinds, kindsOwn: b.history.kinds.own, kindsDefault: b.history.kinds.def } : {}),
                    },
                    ...(b.history.stories !== undefined ? { stories: { history: b.history.searching && b.history.stories } } : {}),
                } : {}),
                ...(b.quality ? { quality: { rev: b.quality.rev } } : {}),
                ...(b.hypotheses?.decide !== undefined ? { hypotheses: { decide: b.hypotheses.decide } } : {}),
                ...(b.census ? { census: b.census.census } : {}),
                ...(b.intake?.intake !== undefined ? { intake: b.intake.intake } : {}),
                ...(b.sortConfirm?.sort !== undefined ? { sort: b.sortConfirm.sort } : {}),
                ...(b.runConfirm?.confirm !== undefined ? { work: { gate: null, minutes: 60, confirm: b.runConfirm.confirm } } : {}),
                ...(b.live ? { live: { idleMinutes: b.live.idleMinutes, idleChoices: b.live.idleChoices ?? [0, 120] } } : {}),
                ...(b.handoffs ? { handoffs: b.handoffs } : {}),
                ...(b.statusExtra ?? {}),
            });
        }
        // A send taken back, written again from what the research kept (1.12): like a write at once.
        const againPath = /\/sync\/([^/]+)\/again$/.exec(url.pathname);
        if (againPath && route.request().method() === 'POST') {
            const old = b.sends.find(r => r.intake === decodeURIComponent(againPath[1]));
            (b.againAsks ??= []).push(decodeURIComponent(againPath[1]));
            if (!old || old.state !== 'undone') return json(404, { error: 'no send taken back is kept here', code: 'send.none' });
            const intake = `R${Date.now()}-again`;
            const v = b.onWrite?.(old.sent);
            if (v) { b.head = v.head; b.treeGed = v.ged; }
            (old as { again?: string }).again = intake;
            b.sends.unshift({ intake, at: new Date().toISOString(), state: 'written', changes: 6, tree: old.tree, sent: old.sent, decidedAt: new Date().toISOString() });
            return json(200, { ok: true, inbox: false, changes: 6, applied: 6, intake, ...(v ? { head: v.head } : {}), ...(b.againReply ?? {}) });
        }
        if (url.pathname.endsWith('/sync') && route.request().method() === 'POST') {
            if (b.syncAbort) return route.abort('connectionreset');
            if (b.syncDelayMs) await new Promise(r => setTimeout(r, b.syncDelayMs));
            const body = route.request().postData() ?? '';
            b.posts.push(body);
            (b.postQueries ??= []).push(url.searchParams);
            const sent = /1 _STROM_SENT (\S+)/.exec(body)?.[1] ?? '';
            const appTree = /1 _STROM_APP_TREE (\S+)/.exec(body)?.[1] ?? UUID;
            // The sending browser, as the research keeps it with the send (`sends[].client`, spec 094 K2.4).
            const clientId = /\n1 _STROM_CLIENT (\S+)/.exec(body)?.[1];
            const clientName = clientId ? /\n1 _STROM_CLIENT \S+\r?\n2 NAME ([^\r\n]+)/.exec(body)?.[1] : undefined;
            const client = clientId ? { client: { id: clientId, ...(clientName ? { name: clientName } : {}) } } : {};
            const intake = `R${Date.now()}-${b.posts.length}`;
            const once = b.syncReplies?.shift();
            if (once) return json(once.status, once.body);
            const reply = b.syncReply.body as { inbox?: boolean; pending?: boolean; head?: string };
            if (b.syncReply.status === 200 && reply.inbox === false && !reply.pending && b.onWrite) {
                // Written at once: the research has a new version, the reply names its commit.
                const v = b.onWrite(body);
                b.head = v.head;
                b.treeGed = v.ged;
                b.sends.unshift({ intake, at: new Date().toISOString(), state: 'written', changes: 6, tree: appTree, sent, decidedAt: new Date().toISOString(), ...client });
                return json(200, { ...reply, head: v.head, intake, ...(b.replyExtra?.(body) ?? {}) });
            }
            if (b.syncReply.status === 202 || reply.pending) {
                b.sends.unshift({ intake, at: new Date().toISOString(), state: 'pending', changes: 6, tree: appTree, sent, ...client });
            }
            if (b.syncReply.status === 200 && reply.inbox) {
                const at = new Date().toISOString();
                for (const rec of b.sends) if (rec.tree === appTree && rec.state === 'pending') rec.state = 'replaced';
                b.inbox = [{ tree: appTree, at, changes: 6, sent }];
                b.sends.unshift({ intake, at, state: 'pending', changes: 6, tree: appTree, sent, ...client });
            }
            return json(b.syncReply.status, b.syncReply.status < 300 ? { ...(b.syncReply.body as object), intake } : b.syncReply.body);
        }
        if (url.pathname.endsWith('/log') && method === 'GET' && b.log) return json(200, { entries: b.log });
        if (url.pathname.endsWith('/tree.ged')) {
            b.treeGets = (b.treeGets ?? 0) + 1;
            if (b.treeDelayMs) await new Promise(r => setTimeout(r, b.treeDelayMs));
            return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/plain; charset=utf-8' }, body: b.treeGed });
        }
        if (url.pathname.endsWith('/cancel')) return json(200, { ok: true });
        const done = /\/batch\/([^/]+)\/done$/.exec(url.pathname);
        if (done && route.request().method() === 'POST') {
            let body: Record<string, unknown> = {};
            try { body = JSON.parse(route.request().postData() ?? '{}'); } catch { /* keep empty */ }
            (b.batchDone ??= []).push({ id: decodeURIComponent(done[1]), body });
            const files = b.mediaPuts.filter(p => p.headers['x-strom-batch'] === decodeURIComponent(done[1])).length;
            const mat = b.material;
            if (mat?.listBatches && files) {
                const id = decodeURIComponent(done[1]);
                mat.batches.push({ id, name: String(body.name ?? id), at: new Date().toISOString() });
                b.mediaPuts.filter(p => p.headers['x-strom-batch'] === id).forEach((p, i) => {
                    const n = 500 + mat.files.length + i;
                    mat.files.push(materialFile(n, { batch: id, path: p.headers['x-strom-path'], name: (p.headers['x-strom-path'] ?? `scan-${n}.jpg`).split('/').pop()! }));
                });
            }
            // Its queued files written with the close: what became of each (media.queued).
            const queued = [...(b.mediaQueued ?? new Map<string, { batch: string; path: string }>())].filter(([, q]) => q.batch === decodeURIComponent(done[1]));
            const taken = queued.map(([sha, q], i) => {
                b.mediaQueued!.delete(sha);
                const no = b.queuedRefuse?.get(sha);
                if (no) return { sha, path: q.path, batch: q.batch, refused: no };
                const id = `I${String(300 + i).padStart(4, '0')}`;
                b.mediaKnown.set(sha, id);
                return { sha, path: q.path, batch: q.batch, input: id };
            });
            const refusedQueued = taken.filter(t => 'refused' in t).length;
            // Sorting by tasks only when the research's setting is on (spec 130); `sort` of the body decides for this batch.
            const intakeOn = (b.features ?? []).includes('intake.auto');
            const auto = (b.intake?.intake as { auto?: unknown } | undefined)?.auto === true;
            const sort = typeof body.sort === 'boolean' ? body.sort : auto;
            return json(200, { batch: done[1], name: body.name, inputs: files - refusedQueued, known: 0, refused: refusedQueued, nested: [],
                tasks: files && (!intakeOn || sort) ? ['T0101'] : [], head: b.head, ...(intakeOn ? { auto, sort } : {}),
                ...(queued.length || (b.features ?? []).includes('media.queued') ? { files: taken } : {}),
                ...(b.material?.writeParent ? { parent: b.head } : {}) });
        }
        const ph = b.phone;
        const phonePath = /\/phone(?:\/(.*))?$/.exec(url.pathname);
        if (ph && phonePath) {
            const rest = phonePath[1] ?? '';
            if (method === 'GET' && rest === '') {
                const { onReply: _r, qrExpiresAt: _q, qrAsks: _a, posts: _p, removed: _m, devices: _d, deviceAsks: _da, pairStarting: _ps, ...state } = ph;
                return json(200, {
                    ...state, pair: ph.state === 'on' ? { expiresAt: ph.qrExpiresAt ?? new Date(Date.now() + 600_000).toISOString() } : null,
                    ...(ph.devices ? { devices: devicesOf(ph.devices) } : {}),
                });
            }
            const dv = ph.devices;
            const asks = (ph.deviceAsks ??= []);
            const body = route.request().postData() ?? '';
            if (dv && method === 'POST' && rest === 'pair') {
                asks.push(`pair ${body}`);
                if (ph.state !== 'on') return json(409, { error: 'The phone connection is off.', code: 'phone.off' });
                if (ph.pairStarting && ph.pairStarting > 0) {
                    ph.pairStarting--;
                    return json(503, { error: 'Starting.', code: 'phone.starting', retry: 1 });
                }
                const mode = (JSON.parse(body || '{}') as { mode?: string }).mode === 'page' ? 'page' : 'app';
                const address = ph.addresses[0]?.url ?? '';
                return json(200, {
                    url: mode === 'app' ? `${address}/d#k=Q3mXv7TzPpL2aN8wRk4sYb6Hc1Jf9GdE` : `${address}/pair?m=page#7Kd2Xq9Lm4Rt`,
                    qr: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29"><rect width="29" height="29" fill="#fff"/><path d="M4 4h7v7H4zM18 4h7v7h-7zM4 18h7v7H4zM14 14h2v2h-2z" fill="#000"/></svg>',
                    expiresAt: ph.qrExpiresAt ?? new Date(Date.now() + 600_000).toISOString(),
                });
            }
            const devPath = dv ? /^devices\/([^/]+)(\/restore)?$/.exec(rest) : null;
            if (dv && devPath) {
                const id = decodeURIComponent(devPath[1]);
                const at = dv.list.findIndex(x => x.id === id);
                if (method === 'PUT' && !devPath[2]) {
                    asks.push(`rename ${id} ${body}`);
                    const name = String((JSON.parse(body || '{}') as { name?: unknown }).name ?? '').trim();
                    if (at < 0) return json(404, { error: 'No such device.', code: 'device.unknown' });
                    if (!name || name.length > 60) return json(400, { error: 'The body: {"name": "1–60 characters"}', code: 'device.name' });
                    dv.list[at] = { ...dv.list[at], name };
                    return json(200, { device: dv.list[at], devices: devicesOf(dv) });
                }
                if (method === 'DELETE' && !devPath[2]) {
                    asks.push(`delete ${id}`);
                    if (at < 0) return json(404, { error: 'No such device.', code: 'device.unknown' });
                    (dv.removed ??= new Map()).set(id, dv.list[at]);
                    dv.list.splice(at, 1);
                    return json(200, { undo: `undo-${id}`, devices: devicesOf(dv) });
                }
                if (method === 'POST' && devPath[2]) {
                    asks.push(`restore ${id} ${body}`);
                    const entry = dv.removed?.get(id);
                    const undo = (JSON.parse(body || '{}') as { undo?: unknown }).undo;
                    if (!entry || (undo !== undefined && undo !== `undo-${id}`)) return json(410, { error: 'Gone.', code: 'device.gone' });
                    dv.removed!.delete(id);
                    dv.list.push(entry);
                    return json(200, { devices: devicesOf(dv) });
                }
            }
            if (method === 'GET' && rest === 'qr.svg') {
                ph.qrAsks.push(url.searchParams.toString().replace(/(^|&)app=[^&]*/, ''));
                if (ph.state !== 'on') return json(409, { error: 'The phone connection is off.', code: 'phone.off' });
                const address = url.searchParams.get('address') || ph.addresses[0]?.url || '';
                return route.fulfill({
                    status: 200,
                    headers: {
                        ...cors, 'content-type': 'image/svg+xml', 'cache-control': 'no-store',
                        'access-control-expose-headers': 'X-Strom-Pair-Expires, X-Strom-Pair-Url',
                        'x-strom-pair-expires': ph.qrExpiresAt ?? new Date(Date.now() + 600_000).toISOString(),
                        'x-strom-pair-url': address,
                    },
                    body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29"><rect width="29" height="29" fill="#fff"/><path d="M4 4h7v7H4zM18 4h7v7h-7zM4 18h7v7H4zM14 14h2v2h-2z" fill="#000"/></svg>',
                });
            }
            if (method === 'POST') {
                ph.posts.push(rest === 'on' ? `on ${body}` : rest);
                if (rest === 'on') {
                    if (ph.onReply === 'no-dialog') return json(200, { state: 'off', error: { code: 'no-dialog' } });
                    ph.state = 'confirm';
                    return json(200, { state: 'confirm' });
                }
                if (rest === 'off') {
                    ph.state = 'off';
                    ph.error = null;
                    return json(200, { state: 'off' });
                }
                const remove = /^remove\/(.+)$/.exec(rest);
                if (remove) {
                    const id = decodeURIComponent(remove[1]);
                    const at = ph.phones.findIndex(x => x.id === id);
                    if (at < 0) return json(404, { error: 'No such phone.', code: 'phone.unknown' });
                    ph.removed.set(id, ph.phones[at]);
                    ph.phones.splice(at, 1);
                    return json(200, { phones: ph.phones });
                }
                const restore = /^restore\/(.+)$/.exec(rest);
                if (restore) {
                    const id = decodeURIComponent(restore[1]);
                    const entry = ph.removed.get(id);
                    if (!entry) return json(404, { error: 'Gone.', code: 'phone.gone' });
                    ph.removed.delete(id);
                    ph.phones.push(entry);
                    return json(200, { phones: ph.phones });
                }
            }
        }
        return route.fulfill({ status: 404, headers: cors, body: '' });
    };
    await page.route(`${BRIDGE}/**`, serve);
    await page.route(`${BRIDGE2}/**`, serve);
    return b;
}

/** The research opened in the app (`ged`: its file, default researchGed()); its bridge remembered (as after a ?live= / ?send=); optionally changed. */
export async function openResearch(page: Page, opts: { edit?: boolean; bridge?: boolean; capable?: boolean; auto?: boolean; media?: boolean; ged?: string; placesOffer?: boolean } = {}): Promise<void> {
    await openApp(page);
    await page.evaluate(() => {
        // Opening links in the system is not testable: record them instead.
        const ui = window.Strom.UI as unknown as { handOverResearchLink: (u: string, h?: string | null) => void; __links: string[]; __handoffs: string[] };
        ui.__links = [];
        ui.__handoffs = [];
        // The link's handoff id (waiting buttons §3.1) apart: the links compare as they are built.
        ui.handOverResearchLink = (u: string, h?: string | null) => { ui.__links.push(u); if (h) ui.__handoffs.push(h); };
    });
    await dropFile(page, 'tree-strom.ged', opts.ged ?? researchGed());
    await expect(card(page, 'Jan')).toBeVisible();
    if (opts.bridge !== false) {
        // As after a ?live= / ?send= from a research that says what it takes.
        await page.evaluate(({ uuid, base, accepts }) => {
            localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, ...(accepts ? { accepts } : {}) }));
        }, { uuid: UUID, base: BRIDGE, accepts: opts.capable === false ? null : { sync: { auto: 'off' }, sources: true, verified: true, ...(opts.media ? { media: { max: 500 * 1024 * 1024, region: true } } : {}) } });
    }
    // By hand, a new tie's default (sending by itself: research-auto-send.spec.ts, chosen here) — chosen,
    // so the one-time question does not come (its own tests take it away).
    await page.evaluate(({ auto, placesOffer }) => {
        const tm = window.Strom.TreeManager;
        const id = tm.getActiveTreeId()!;
        tm.patchResearchLink(id, { sendMode: auto ? 'auto' : 'manual' });
        // Sending by hand goes at once in these tests ("What will be sent" first: its own tests);
        // the offer of the places not on the map was made (places-offer.spec.ts keeps it).
        localStorage.setItem(`strom-research-auto:${id}`, JSON.stringify({ ...JSON.parse(localStorage.getItem(`strom-research-auto:${id}`) ?? '{}'),
            modeAsked: true, skipPreview: true, ...(placesOffer ? {} : { placesOffer: 'done' }) }));
    }, { auto: !!opts.auto, placesOffer: !!opts.placesOffer });
    if (opts.edit) await editJan(page);
}

/** The handoff ids of the links handed over so far (`openResearch` records them). */
export async function handedOff(page: Page): Promise<string[]> {
    return page.evaluate(() => (window.Strom.UI as unknown as { __handoffs?: string[] }).__handoffs ?? []);
}

export async function editJan(page: Page, place = 'Praha'): Promise<void> {
    await page.evaluate((place) => {
        const dm = window.Strom.DataManager;
        const jan = Object.values(dm.getData().persons).find((p: any) => p.firstName === 'Jan') as any;
        dm.updatePerson(jan.id, { birthPlace: place });
    }, place);
}

/** A part's rev: the print of its content (the same content, the same rev). */
function partRev(value: unknown): string {
    return createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 16);
}

export const poll = (page: Page) => page.evaluate(() => window.Strom.UI.pollResearchBridge());

/** Freeze the page's clock (installed before the app loaded): from here on time moves only by runFor. */
export async function pauseClock(page: Page): Promise<void> {
    // A jump into the page's past is refused (its time ran on meanwhile); the clock stands still after the first try.
    for (let tries = 1; ; tries++) {
        const now = await page.evaluate(() => Date.now());
        try {
            await page.clock.pauseAt(now + 1);
            return;
        } catch (e) {
            if (tries >= 3) throw e;
        }
    }
}

/**
 * A stuck bridge (`statusHang`) is said as one only after three asks in a row without an answer
 * in time (15 s each, 1104): run them on the page clock (installed). `after(i)`: after the i-th.
 */
export async function pollUntilStuck(page: Page, after?: (i: number) => Promise<void>): Promise<void> {
    for (let i = 1; i <= 3; i++) {
        const asked = poll(page);
        await page.clock.fastForward(16_500);
        await asked;
        if (after) await after(i);
    }
}
export const links = (page: Page) => page.evaluate(() => (window.Strom.UI as unknown as { __links: string[] }).__links);

/**
 * The toolbar's Research menu, open (its button left of Actions; a narrow window: the More sheet's research
 * page, "Other actions" open there). `expandMore`: "Other actions ⌄" opened too (the now-and-then items).
 */
export async function openResearchMenu(page: Page, opts: { expandMore?: boolean } = {}): Promise<void> {
    await page.evaluate((expandMore) => {
        const ui = window.Strom.UI as typeof window.Strom.UI & { toggleResearchMore(): void };
        if (!ui.isResearchMenuOpen()) ui.openResearchMenu();
        const row = document.querySelector('#research-item-more');
        if (expandMore && row && row.getAttribute('aria-expanded') !== 'true') ui.toggleResearchMore();
    }, !!opts.expandMore);
}

export const block = (page: Page) => page.locator('#research-sync-block');
/** The Research button's signal for something to do: the waiting count or the attention dot (not the quieter "not sent" dot). */
export const dot = (page: Page) => page.locator('#research-menu-signal:is([data-signal="count"], [data-signal="attention"])');
/** The Research button's signal, whichever it is ('' when none). */
export const signal = (page: Page) => page.evaluate(() => {
    const el = document.getElementById('research-menu-signal');
    return el && !el.hidden ? el.dataset.signal ?? '' : '';
});

/** "Load the research version?" (asked at every load the user asks for): Load. */
export async function acceptLoad(page: Page): Promise<void> {
    await page.locator('#research-load-modal #research-load-ok').click();
}

/**
 * A touch screen from here on (`(pointer: coarse)`), after the bridge's data came in: the
 * app never reaches the bridge on a touch screen (onComputer), so a context made with
 * hasTouch would have no research data to lay out.
 */
export async function touchScreenNow(page: Page): Promise<void> {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await expect.poll(() => page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
}
