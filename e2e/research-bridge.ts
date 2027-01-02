import { expect, Page, Route } from '@playwright/test';
import { answerHandover, type HandoverFake } from '../src/__tests__/helpers/handover-fake';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { openApp, card } from './helpers.js';
import { b64url, deriveKey, openRequest, pairProof, randomBytes, sealPair, sealResponse, type RequestEnvelope } from '../src/device/device-crypto';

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

/**
 * Wait until the browser's storage has the copy of the research's version the changes are counted against, the one
 * of the last load or send. The app notes its fingerprint at once and stores the copy a moment later (a painted
 * frame after a load; the installed clock stretches that frame to a third of a second): a page reloaded between
 * the two finds no copy to compare with.
 */
export async function researchCopyStored(page: Page): Promise<void> {
    await expect.poll(() => page.evaluate(async () => {
        const id = window.Strom.TreeManager.getActiveTreeId();
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const open = indexedDB.open('strom-db');
            open.onsuccess = () => resolve(open.result);
            open.onerror = () => reject(open.error);
        });
        try {
            const kept = await new Promise<{ plain?: string } | undefined>((resolve, reject) => {
                const get = db.transaction('shareBaselines').objectStore('shareBaselines').get(`research-base:${id}`);
                get.onsuccess = () => resolve(get.result as { plain?: string } | undefined);
                get.onerror = () => reject(get.error);
            });
            if (!kept) return 'no copy';
            // The small trees of the specs are kept as plain text (share-baselines.ts PACK_MIN).
            if (kept.plain === undefined) return 'a copy that is not plain text';
            const fp = (JSON.parse(kept.plain) as { copyFp?: string }).copyFp;
            return fp === localStorage.getItem(`strom-research-base-fp:${id}`) ? 'stored' : 'the copy of an earlier version';
        } finally {
            db.close();
        }
    }), { message: 'the copy of the research in the storage' }).toBe('stored');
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
    /** `tree.ged` held until this settles (the research's version read while a test looks at the page meanwhile). */
    treeHold?: Promise<void> | null;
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
    /** `/status.mainPerson` as it goes out (read only with `status.mainPerson` in `features`). */
    mainPerson?: unknown;
    /** More fields of `/status` (e.g. `channel`, `linkScheme`). */
    statusExtra?: Record<string, unknown>;
    /**
     * The links the research took in the last minute (`/status.handoffs`, with `handoffs` in `features`; Strom
     * Research 1.35): a test puts a handed-over link's id here (`handedOff(page)`) to confirm it.
     */
    handoffs?: string[];
    /** A task handed over (spec 201, src/__tests__/helpers/handover-fake.ts): its `/status.handover`, its reads, and a person's actions through `device/x`. */
    handover?: HandoverFake;
    /**
     * The archives (spec 206, `archives.app` in `features`): `/status.archives` (`status`; the part `archives` of the
     * light status) and `GET /archives` (`list`), its reads counted; `reply` answers instead, `gate` holds the answer.
     */
    archives?: {
        status: Record<string, unknown>; list: Record<string, unknown>; reads: number;
        reply?: { status: number; body: unknown }; gate?: Promise<void>;
        /**
         * The writes (`POST /archives/route`, `/archives/common`): the bodies as they came; each changes `list` and the
         * `rev` of both. `writeReply` answers instead (nothing changes), `writeGate` holds the answer, `drop` takes the
         * write in and breaks the connection; `requeued`: how many tasks it says it returned.
         */
        posts?: { route: string; body: Record<string, unknown> }[];
        writeReply?: { status: number; body: unknown }; writeGate?: Promise<void>; drop?: boolean; requeued?: number;
        /**
         * A signature (spec 206 §4–§6): `/archives/sign` makes the question `status.sign` (`waiting`) or calls it off,
         * `/archives/revoke` puts the archive back by hand; `answerArchiveSign()` is the person's answer in the
         * research's window (`covers` what it is for). `returned`: the tasks a revoked one gives back to a person. `signReq`: the id of the next question; `cancelState`: how a cancelled one stands.
         */
        signReq?: string; cancelState?: string; covers?: string[]; returned?: number;
    };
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
     * when unset); `POST /hypotheses` bodies (`writes`); `person` written at once, `agent` with `confirmed` too
     * (`decide.app`, spec 201 K3.12), else 403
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
     * Frames proposed when processing photos (spec 188 §9, `regions.auto` in `features`): `/status.regions`
     * (`regions`), every `POST /settings/regions` body (`posts`); a valid `{auto}` is written and said back,
     * `replies` answer instead (a refusal).
     */
    regionsAuto?: FakeIntake & { regions?: unknown };
    /** More questions in one reading (with `settings.readTogether` in `features`, spec 212). */
    together?: FakeReadTogether;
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
    /** `/status` answers 503 research.busy with Retry-After (research 1.42: its state not made within 13 s). */
    statusBusy?: boolean;
    /** `/status.tree.state` (read with `tree.state` in `features`): an archive, a research waiting for its agent. */
    treeState?: 'research' | 'waiting' | 'archive';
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
    /**
     * Tasks for the agent in the person's own words (spec 173 U4, `task.instruction` / `task.undo` in `features`):
     * `POST /tasks`, `GET /tasks`, `GET /tasks/<T…>`, `…/changes`, `GET`/`POST …/undo`; open ones in `/status.queue`.
     */
    agentTasks?: FakeAgentTasks;
    /**
     * The app paired here (spec 174 U4, `decide.here` in `features`): `POST /device/here`, `POST /device/here/pair`,
     * the sealed `POST /device/x`, `GET`/`DELETE /device/here…` — made by fakeBridge when `decide.here` is said.
     */
    here?: FakeHere;
    /**
     * Tasks to look at again after a change of the tree (spec 194 U4, `task.review` / `task.review.run` in `features`):
     * `/status.review`, `GET`/`POST /review`, `review/undo`, `review/run`, `review/stop` (see "TASKS TO LOOK AT AGAIN").
     */
    review?: FakeReview;
    /** A child's move after a hypothesis (spec 194 U4, `hypothesis.move`): `device/hypothesis/<H>/move` sealed through `decide.here`. */
    moves?: FakeMoves;
}

/** The fake's tasks for the agent (spec 173 U4), what it was asked and how it answers. */
export interface FakeAgentTasks {
    /** The tasks as `GET /tasks/<T…>` says them (`id`, `text`, `instruction`, `materials`, `state`, …). */
    tasks: Record<string, unknown>[];
    /** `GET /tasks/<T…>/changes` per task (default: `{task, state, groups: {}}`). */
    changes?: Record<string, Record<string, unknown>>;
    /** `GET /tasks/<T…>/undo` per task (default: can, nothing counted). */
    undo?: Record<string, Record<string, unknown>>;
    /** Every `POST /tasks` body. */
    posts: Record<string, unknown>[];
    /** Every `POST /tasks/<T…>/undo`: the task. */
    undos: string[];
    /** Every `GET /tasks?…` query string. */
    lists?: string[];
    /** `POST /tasks` answers this instead (400 `task.material`, 409 `task.agent`, …). */
    postReply?: { status: number; body: unknown };
    /** `POST /tasks/<T…>/undo` answers this instead (409 `task.undo.blocked`, …). */
    undoReply?: { status: number; body: unknown };
    /** The agent is at work on the queue now (`working` of a new task). */
    working?: boolean;
    /** Milliseconds a write waits before its answer. */
    writeDelayMs?: number;
}

/** Tasks for the agent of the fake (spec 173 U4): none yet, or these. */
export function fakeAgentTasks(tasks: Record<string, unknown>[] = [], extra: Partial<FakeAgentTasks> = {}): FakeAgentTasks {
    return { tasks, posts: [], undos: [], ...extra };
}

/**
 * A task for the agent as the research's bridge says it (`GET /tasks/<T…>`, a row of `GET /tasks`, `task` of
 * `POST /tasks`; its `instructionView`): the instruction's words as text, its files, where and when given beside it.
 * Only a queue item of `/status` carries the object `{text, materials, from}` (agentTaskQueue).
 */
export function agentTaskOf(id: string, text: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    const materials = (extra.materials as { id: string }[] | undefined) ?? [];
    return {
        id, taskKind: 'instruction', text: text.split('\n')[0].slice(0, 120),
        instruction: text,
        materials, from: 'app', created: '2026-12-06T09:00:00Z', state: 'open', at: '2026-12-06T09:00:00Z', sessions: [], ...extra,
    };
}

/** The open tasks for the agent as items of `/status.queue` (spec 173 U4). */
export function agentTaskQueue(t: FakeAgentTasks | undefined): Record<string, unknown>[] {
    if (!t) return [];
    return t.tasks.filter(x => x.state === 'open' || x.state === 'doing' || x.state === 'parked').map((x, i) => ({
        id: x.id, text: x.text, state: x.state === 'parked' ? 'parked' : 'next', taskKind: 'instruction',
        ...(x.state === 'doing' ? { doing: true } : {}), ...(x.state !== 'parked' ? { pos: i + 1 } : {}),
        instruction: { text: x.instruction, materials: ((x.materials ?? []) as { id: string }[]).map(m => m.id), from: x.from ?? 'app' },
    }));
}

/**
 * The bridge's routes of tasks for the agent (spec 173 U4): null when not one of them, or the fake has none
 * (404 without `task.instruction`, as a research without the routes).
 */
function serveAgentTasks(b: FakeBridge, method: string, url: URL, postData: string | null): { status: number; body: unknown } | null {
    const rest = url.pathname.replace(/^\/[^/]+/, '');
    const m = /^\/tasks(?:\/(T\d{1,9})(\/changes|\/undo)?)?$/.exec(rest);
    if (!m) return null;
    const t = b.agentTasks;
    const features = b.features ?? [];
    // Undoing a result taken over: the fake of a task handed over answers it.
    if (!t && m[2] === '/undo' && b.handover) return null;
    if (!t || !features.includes('task.instruction')) return { status: 404, body: { error: 'unknown', code: 'unknown' } };
    const fail = (status: number, code: string, params?: Record<string, unknown>) => ({ status, body: { error: code, code, text: code, ...(params ? { params, ...params } : {}) } });
    const heads = () => ({ head: b.head, parent: b.head });
    const [, id, sub] = m;
    if (!id) {
        if (method === 'GET') {
            (t.lists ??= []).push(url.search.replace(/^\?/, ''));
            return { status: 200, body: { tasks: t.tasks } };
        }
        if (method !== 'POST') return fail(405, 'method');
        let body: Record<string, unknown> = {};
        try { body = JSON.parse(postData ?? '{}'); } catch { return fail(400, 'task.body'); }
        t.posts.push(body);
        if (t.postReply) return t.postReply;
        const text = typeof body.instruction === 'string' ? body.instruction.trim() : '';
        if (!text || text.length > 2000) return fail(400, 'task.instruction', { max: 2000 });
        const ids = Array.isArray(body.materials) ? body.materials.filter((x): x is string => typeof x === 'string') : [];
        const known = new Set((b.material?.files ?? []).filter(f => !f.hidden && f.kind !== 'tree').map(f => f.id));
        const bad = ids.filter(x => b.material && !known.has(x));
        if (bad.length) return fail(400, 'task.material', { ids: bad });
        const next = 1 + t.tasks.reduce((n, x) => Math.max(n, Number(String(x.id).slice(1)) || 0), 900);
        const task = agentTaskOf(`T${String(next).padStart(4, '0')}`, text, {
            materials: ids.map(x => ({ id: x, title: b.material?.files.find(f => f.id === x)?.title ?? b.material?.files.find(f => f.id === x)?.name })),
            created: new Date().toISOString(), at: new Date().toISOString(),
        });
        t.tasks.push(task);
        for (const f of b.material?.files ?? []) {
            if (ids.includes(f.id)) f.tasks = [...(f.tasks ?? []), { id: task.id as string, state: 'open' }];
        }
        const pos = agentTaskQueue(t).findIndex(x => x.id === task.id) + 1;
        // The research commits the task (`+T… task … (the person's instruction)`): the tree's file says its new head.
        return { status: 200, body: { task, pos, working: !!t.working, ...commitWithParent(b) } };
    }
    const task = t.tasks.find(x => x.id === id);
    if (!task) return fail(404, 'task.none');
    if (!sub) return method === 'GET' ? { status: 200, body: task } : fail(405, 'method');
    if (sub === '/changes') {
        if (method !== 'GET') return fail(405, 'method');
        return { status: 200, body: t.changes?.[id] ?? { task: id, state: task.state, groups: {} } };
    }
    if (!features.includes('task.undo')) return fail(404, 'unknown');
    if (method === 'GET') {
        return { status: 200, body: t.undo?.[id] ?? { task: id, head: b.head, can: true, counts: { back: 0, out: 0, tasks: 0 }, records: [], blocked: [] } };
    }
    if (method !== 'POST') return fail(405, 'method');
    t.undos.push(id);
    if (t.undoReply) return t.undoReply;
    const preview = t.undo?.[id] as { can?: boolean; blocked?: unknown[]; counts?: Record<string, number> } | undefined;
    if (preview && preview.can === false) return fail(409, 'task.undo.blocked', { blocked: preview.blocked ?? [] });
    if (task.undone) return fail(409, 'task.undo.done');
    const at = new Date().toISOString();
    task.undone = { at, head: NEW_HEAD };
    for (const f of b.material?.files ?? []) {
        f.tasks = f.tasks?.map(x => x.id === id ? { ...x, undone: true } : x);
    }
    b.head = NEW_HEAD;
    const counts = preview?.counts ?? { back: 0, out: 0, tasks: 0 };
    return { status: 200, body: { undone: counts, backup: { head: HEAD, at }, ...heads() } };
}


// ==================== TASKS TO LOOK AT AGAIN, A CHILD'S MOVE (spec 194 U4) ====================
//
// How a spec turns them on and fills them (invented data: the Pálenští, T04xx, H0012):
//
//   const review = fakeReview([
//       reviewItemOf('T0412', 'Dohledat křest Václava Pálenského', { persons: ['P0003'], proposal: reviewProposalOf('keep', 'Křest stále chybí.') }),
//       reviewItemOf('T0413', 'Napsat faře v Lomnici', { human: true, taskKind: 'letter' }),
//   ]);
//   const bridge = await fakeBridge(page, { features: [...REVIEW_FEATURES], review });
//
// - `task.review` in `features`: `/status.review` (always, `count: 0` too; not in an archive, `treeState: 'archive'`),
//   `GET /review`, `POST /review`, `POST /review/undo`, `queue[].review` (a task of `agentTasks` that is marked) and
//   `queueCounts.review` (with `queue.page`: the marked tasks outside the queue). Without it: 404, nothing said.
// - `task.review.run` beside it: `POST /review/run` (`{dry: true}`: `review.estimate`; `{}`: the run's task first in
//   the queue, `{run, task, head, parent, now, working}` as `POST /health {ai}`), `POST /review/stop`.
//   The run's state from the test: `setReviewRun(review, 'running', { done: 1, current: 'T0412' })`, then `poll(page)`
//   (or `review.events` for a followed research's stream, below).
// - `review.replies` answer the next writes instead, first first (e.g. `reviewRefusal(409, 'queue.doing')`);
//   `review.undoLate`: the next undo is 409 `review.undo-late`; `review.agentless`: a run is 403 `review.agentless`;
//   `review.listBusy`: `GET /review` 503 `research.busy`; `review.doing`: tasks at work (skipped `queue.doing`).
// - The stream event `review {rev, count, run?}`: `reviewEvent(review)` (its data), `reviewSse(review)` (its text for a
//   spec's own `/events`); with `review.stream` the fake answers `GET /events` itself (hello with the status, then
//   the events queued in `review.events`, each once; the browser asks again after a few seconds).
// - A child's move (`hypothesis.move` in `features`, with `waiting.groups` for the item): `waitingMoveOf(…)` in
//   `bridge.waiting`; `bridge.moves = fakeMoves()` answers `device/hypothesis/<H>/move` sealed through `decide.here`
//   (before setupConflict's decideRoute), `moves.replies` its refusals (`moveRefusal('move.changed')`,
//   `moveRefusal('move.refused', 'family.own-ancestor')`); a decision's answer with the move offered:
//   `hypothesisDecidedWithMove(…)` (a `decideRoute` reply body).
// - A phone through `e2e/device-gateway.ts`: `gw.review` / `gw.moves` answer the same routes in the tunnel,
//   `fakeGlance(tree, glanceReview(review))` the glance's `review` and `reviewItems`.

/** The features of a research that marks tasks to look at again and runs its agent over them. */
export const REVIEW_FEATURES = ['task.review', 'task.review.run'] as const;
/** The same with an agent that may decide them itself (spec 194 K6.1: `review.decides`, `review.decided`). */
export const REVIEW_AGENT_FEATURES = [...REVIEW_FEATURES, 'task.review.agent'] as const;
/** And with all the agent decided by pages, searched and narrowed by the research (B097; the fake's `paged`). */
export const REVIEW_DECIDED_FEATURES = [...REVIEW_AGENT_FEATURES, 'task.review.decided'] as const;
/** The features of a research that offers a child's move after a hypothesis (the waiting item needs `waiting.groups`). */
export const MOVE_FEATURES = ['hypothesis.move', 'waiting.groups'] as const;

/** The fake's tasks to look at again (spec 194 U4), what it was asked and how it answers. */
export interface FakeReview {
    /** The marked tasks as `GET /review` says them (reviewItemOf), newest change first. */
    items: Record<string, unknown>[];
    /** The list's print (16 hex): changes with every write (bumpReview). */
    rev: string;
    /** The last run of the agent over them (`/status.review.run`; setReviewRun). */
    run?: Record<string, unknown>;
    /** Every `POST /review` body. */
    posts: Record<string, unknown>[];
    /** Every `POST /review/undo` body. */
    undos: Record<string, unknown>[];
    /** Every `POST /review/run` body (`{dry: true}` or `{}`). */
    runs: Record<string, unknown>[];
    /** How many `POST /review/stop`. */
    stops: number;
    /** How many `GET /review`. */
    reads: number;
    /** The next writes (`review`, `review/undo`, `review/run`, `review/stop`) answered so instead, first first. */
    replies: { status: number; body: unknown }[];
    /** Tasks at work now: a decision skips them (`queue.doing`). */
    doing?: string[];
    /** The next undo is too late (409 `review.undo-late`), once. */
    undoLate?: boolean;
    /** No agent (an archive): a run is 403 `review.agentless`. */
    agentless?: boolean;
    /** `GET /review` answers 503 `research.busy` while set. */
    listBusy?: boolean;
    /** `POST /review/run {dry: true}`: its estimate (default 3–6 minutes, the tasks without a proposal). */
    estimate?: { minutes: [number, number]; tasks: number };
    /** `now` of a run asked (default `{can: true}`; `{can: false, why: 'limit'}`: it waits for its turn). */
    now?: { can: boolean; why?: string };
    /** `working` of a run asked (default 0). */
    working?: number;
    /** Answers to a decision taken back, by undo id: the list as it was before it. */
    undoable: Map<string, Record<string, unknown>[]>;
    /** With `task.review.agent`: who decides (default person) and what the agent decided itself (reviewDecidedOf), newest first. */
    decides?: 'agent' | 'person';
    decided?: Record<string, unknown>[];
    /** `task.review.decided`: the status says `total` and `listRev`, `GET review/decided` gives pages; their queries. */
    paged?: { asked: string[]; busy?: boolean };
    /** `GET /events` answered by the fake (hello, then `events`); unset: as before (no stream). */
    stream?: boolean;
    /** Stream events `review` still to send (each once): their data (reviewEvent). */
    events?: Record<string, unknown>[];
}

/** Tasks to look at again of the fake: none yet, or these (the print `00000000000000a1`). */
export function fakeReview(items: Record<string, unknown>[] = [], init: Partial<FakeReview> = {}): FakeReview {
    return { items, rev: '00000000000000a1', posts: [], undos: [], runs: [], stops: 0, reads: 0, replies: [], undoable: new Map(), ...init };
}

/** The agent's proposal for a marked task (`do`: keep | reword | drop | merge | restore; `text` for reword, `into` for merge). */
export function reviewProposalOf(what: 'keep' | 'reword' | 'drop' | 'merge' | 'restore', why: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return { do: what, why, at: '2026-12-17T15:20:00Z', run: 'rr-mq3k2a-7f1c', ...extra };
}

/**
 * A marked task as `GET /review` says it: open, one change (hypothesis H0012 decided for B) unless `changes` says
 * others; `proposal` the agent's (reviewProposalOf); any other field over it (`human`, `taskKind`, `persons`, `state`).
 */
export function reviewItemOf(task: string, text: string, extra: Record<string, unknown> & { proposal?: Record<string, unknown>; changes?: Record<string, unknown>[] } = {}): Record<string, unknown> {
    const { proposal, changes, ...rest } = extra;
    const ch = changes ?? [{ kind: 'hypothesis', ref: 'H0012', at: '2026-12-17T14:05:00Z', outcome: 'B', title: 'Otec Václava: Josef, nebo Jan Pálenský?' }];
    return {
        task, text, state: 'open', taskKind: 'archive', created: '2026-11-30T09:00:00Z', ...rest,
        review: { at: String(ch[0]?.at ?? '2026-12-17T14:05:00Z'), changes: ch, ...(proposal ? { proposal } : {}) },
    };
}

/** A task the agent decided itself as `GET /review` `decided.items` says it (`undo` in `extra` while it can be taken back). */
export function reviewDecidedOf(task: string, text: string, did: 'kept' | 'reworded' | 'dropped' | 'merged' | 'restored', why: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return { task, text, state: did === 'dropped' || did === 'merged' ? 'dropped' : 'open', did, why, at: '2026-12-23T15:20:00Z', run: 'rr-mq3k2a-7f1c', ...extra };
}

/** What `task.review.agent` adds to the status, its event and the list. */
function reviewAgentFields(r: FakeReview): { person: number; decided: { rev: string; count: number; undoable: number; total?: number; listRev?: string } } {
    const items = r.decided ?? [];
    const waits = (x: Record<string, unknown>): boolean => {
        const rv = x.review as { proposal?: unknown; person?: unknown } | undefined;
        return x.human === true || !!rv?.proposal || !!rv?.person;
    };
    return {
        person: r.decides === 'agent' ? r.items.filter(waits).length : r.items.length,
        // Its own print: it changes also when only an undo stops being possible.
        decided: { rev: `d${r.rev.slice(1)}`, count: Math.min(100, items.length), undoable: items.slice(0, 100).filter(x => x.undo).length,
            ...(r.paged ? { total: items.length, listRev: decidedListRev(items) } : {}) },
    };
}

/** The whole list's print: it changes with a decision made or taken back, not with an undo that stops being possible. */
function decidedListRev(items: Record<string, unknown>[]): string {
    return createHash('sha256').update(items.map(x => `${x.task}@${x.at}`).join('|')).digest('hex').slice(0, 16);
}

/** `GET review/decided?from=&count=&did=&q=` as the research answers it (every word in the wording, number or reason). */
function decidedPageOf(r: FakeReview, query: URLSearchParams): Record<string, unknown> {
    const fold = (s: unknown): string => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const all = r.decided ?? [];
    const words = fold(query.get('q')).split(' ').filter(Boolean);
    const found = all.filter(x => { const hay = [x.task, x.text, x.why, x.was, x.into].map(fold).join(' '); return words.every(w => hay.includes(w)); });
    const dids = query.get('did')?.split(',') ?? [];
    const rows = dids.length ? found.filter(x => dids.includes(String(x.did))) : found;
    const from = Number(query.get('from') ?? 0);
    const count = Number(query.get('count') ?? 20);
    const did: Record<string, number> = {};
    for (const x of found) did[String(x.did)] = (did[String(x.did)] ?? 0) + 1;
    return { rev: decidedListRev(all), all: all.length, total: rows.length, from, ...(from + count < rows.length ? { next: from + count } : {}),
        counts: { did }, items: rows.slice(from, from + count), ...(words.length ? { q: query.get('q') } : {}) };
}

/** The list's print moved on (any change of the marked tasks or the run). */
export function bumpReview(r: FakeReview): string {
    r.rev = ((parseInt(r.rev, 16) || 0) + 1).toString(16).padStart(16, '0');
    return r.rev;
}

/** `/status.review` (and a glance's) of the fake: the counts made from its items, the last run. */
export function reviewStatusOf(r: FakeReview): Record<string, unknown> {
    const proposed = r.items.filter(x => !!(x.review as { proposal?: unknown } | undefined)?.proposal).length;
    return { rev: r.rev, count: r.items.length, human: r.items.filter(x => x.human === true).length, proposed, ...(r.run ? { run: r.run } : {}),
        ...(r.decided || r.decides ? { decides: r.decides ?? 'person', ...reviewAgentFields(r) } : {}) };
}

/** The stream event `review` of the fake now (`{rev, count, run?}`). */
export function reviewEvent(r: FakeReview): Record<string, unknown> {
    return { rev: r.rev, count: r.items.length, ...(r.run ? { run: r.run } : {}), ...(r.decided || r.decides ? reviewAgentFields(r) : {}) };
}

/** The stream event `review` as a stream's text (a spec's own `/events`). */
export function reviewSse(r: FakeReview, data: Record<string, unknown> = reviewEvent(r)): string {
    return `event: review\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * The run's state set by the test (queued → running → done | stopped | failed): `done`/`total` how far, `current` the
 * task it is at (running only), `reason` why it failed; the print moves on. A run asked first (`POST review/run`) keeps
 * its id and task; none asked: `rr-mq3k2a-7f1c` with task T0499.
 */
export function setReviewRun(r: FakeReview, state: 'queued' | 'running' | 'done' | 'stopped' | 'failed',
    o: { done?: number; total?: number; current?: string; reason?: string; at?: string } = {}): Record<string, unknown> {
    const before = r.run ?? {};
    const total = o.total ?? (before.total as number | undefined) ?? r.items.length;
    r.run = {
        id: before.id ?? 'rr-mq3k2a-7f1c', task: before.task ?? 'T0499', state,
        done: o.done ?? (state === 'done' ? total : (before.done as number | undefined) ?? 0), total,
        at: o.at ?? new Date().toISOString(),
        ...(state === 'running' && o.current ? { current: o.current } : {}),
        ...(o.reason ? { reason: o.reason } : {}),
    };
    bumpReview(r);
    return r.run;
}

/** A refusal as the research words it (`{error, text, code, …more}`). */
export function reviewRefusal(status: number, code: string, more: Record<string, unknown> = {}): { status: number; body: unknown } {
    return { status, body: { error: code, text: code, code, ...more } };
}

/** What makes a write's version: the new head and the one before. */
type Commit = () => { head: string; parent: string };

/**
 * The routes of the tasks to look at again (`review`, `review/undo`, `review/run`, `review/stop`; `path` after the
 * token): null when not one of them. Without `task.review` (or `task.review.run` for run / stop): 404 route.unknown,
 * as a research without them. Shared by fakeBridge and the device gateway's tunnel (e2e/device-gateway.ts).
 */
export function answerReview(r: FakeReview | undefined, features: readonly string[], method: string, path: string, body: unknown,
    commit: Commit, query: URLSearchParams = new URLSearchParams()): { status: number; body: unknown } | null {
    if (path === 'review/decided' && method === 'GET' && r?.paged && features.includes('task.review.decided')) {
        r.paged.asked.push([...query].filter(([k]) => k !== 'app').map(([k, v]) => `${k}=${v}`).join('&'));
        return r.paged.busy ? reviewRefusal(503, 'research.busy') : { status: 200, body: decidedPageOf(r, query) };
    }
    const m = /^review(?:\/(undo|run|stop))?$/.exec(path);
    if (!m) return null;
    const sub = m[1] ?? '';
    const unknown = { status: 404, body: { error: 'Not found.', code: 'route.unknown' } };
    if (!r || !features.includes('task.review')) return unknown;
    if ((sub === 'run' || sub === 'stop') && !features.includes('task.review.run')) return unknown;
    if (!sub && method === 'GET') {
        r.reads++;
        if (r.listBusy) return { status: 503, body: { ...reviewRefusal(503, 'research.busy').body as object, retry: 5 } };
        return { status: 200, body: { rev: r.rev, items: r.items.slice(0, 500), ...(r.items.length > 500 ? { truncated: true } : {}),
            ...(features.includes('task.review.agent') ? { decided: { ...reviewAgentFields(r).decided, items: (r.decided ?? []).slice(0, 100) } } : {}) } };
    }
    if (method !== 'POST') return { status: 405, body: { error: 'method', code: 'method' } };
    const b = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const at = new Date().toISOString();
    if (!sub) {
        r.posts.push(b);
        const once = r.replies.shift();
        if (once) return once;
        const what = b.do;
        const tasks = b.tasks;
        if (Object.keys(b).some(k => !['do', 'tasks', 'expect'].includes(k)) || (what !== 'keep' && what !== 'drop' && what !== 'proposal')
            || (tasks !== undefined && (!Array.isArray(tasks) || !tasks.length || tasks.some(x => typeof x !== 'string' || !/^T\d{1,9}$/.test(x))))
            || (b.expect !== undefined && (typeof b.expect !== 'string' || !/^[0-9a-f]{16}$/.test(b.expect)))) return reviewRefusal(400, 'review.body');
        if (tasks === undefined && what !== 'proposal') return reviewRefusal(400, 'review.tasks');
        if (b.expect !== undefined && b.expect !== r.rev) return reviewRefusal(409, 'review.changed', { rev: r.rev });
        const ids = tasks ? [...new Set(tasks as string[])] : r.items.map(x => String(x.task));
        const alone = ids.length === 1 && !!tasks;
        const before = r.items.map(x => structuredClone(x));
        const done: Record<string, unknown>[] = [];
        const skipped: Record<string, unknown>[] = [];
        for (const id of ids) {
            const item = r.items.find(x => x.task === id);
            if (!item) { skipped.push({ task: id, code: 'review.none' }); continue; }
            if (r.doing?.includes(id)) { skipped.push({ task: id, code: 'queue.doing' }); continue; }
            const p = (item.review as { proposal?: { do: string; into?: string } }).proposal;
            const act = what === 'proposal' ? p?.do : what;
            if (!act) { skipped.push({ task: id, code: 'review.no-proposal' }); continue; }
            if (what === 'proposal' && (act === 'drop' || act === 'merge') && item.human === true && !alone) { skipped.push({ task: id, code: 'review.human' }); continue; }
            const did = ({ keep: 'kept', drop: 'dropped', reword: 'reworded', merge: 'merged', restore: 'restored' } as Record<string, string>)[act] ?? 'kept';
            done.push({ task: id, did, ...(act === 'merge' && p?.into ? { into: p.into } : {}) });
            r.items = r.items.filter(x => x !== item);
        }
        if (!done.length) return { status: 200, body: { rev: r.rev, done, skipped, ...commit() } };
        const undo = `rv-${Date.now().toString(36)}-${r.posts.length.toString(16).padStart(4, '0')}`;
        r.undoable.set(undo, before);
        bumpReview(r);
        return { status: 200, body: { rev: r.rev, done, skipped, undo, ...commit() } };
    }
    if (sub === 'undo') {
        r.undos.push(b);
        const once = r.replies.shift();
        if (once) return once;
        if (Object.keys(b).some(k => k !== 'undo') || typeof b.undo !== 'string' || !/^rv-[0-9a-z-]{4,40}$/.test(b.undo)) return reviewRefusal(400, 'review.body');
        const own = r.decided?.find(x => x.undo === b.undo);
        if (own && !r.undoLate) {
            // The agent's decision taken back: the task marked again with its proposal, for a person to decide.
            const { did, why, at, undo: _u, was: before, into, run: _r, state: _s, ...rest } = own;
            const what = ({ kept: 'keep', reworded: 'reword', dropped: 'drop', merged: 'merge', restored: 'restore' } as const)[did as 'kept'];
            r.decided = r.decided!.filter(x => x !== own);
            const item = reviewItemOf(String(rest.task), String(before ?? rest.text), {
                ...rest, text: before ?? rest.text, proposal: reviewProposalOf(what, String(why), { at, ...(before ? { text: rest.text } : {}), ...(into ? { into } : {}) }),
            });
            (item.review as Record<string, unknown>).person = true;
            r.items = [item, ...r.items];
            bumpReview(r);
            return { status: 200, body: { rev: r.rev, ...commit() } };
        }
        if (own) {
            r.undoLate = false;
            delete own.undo;
            bumpReview(r);
            return reviewRefusal(409, 'review.undo-late', { params: { tasks: own.task } });
        }
        const was = r.undoable.get(b.undo);
        if (!was) return reviewRefusal(404, 'review.undo-none');
        if (r.undoLate) {
            r.undoLate = false;
            return reviewRefusal(409, 'review.undo-late', { params: { tasks: was.map(x => x.task).join(', ') } });
        }
        r.undoable.delete(b.undo);
        r.items = was;
        bumpReview(r);
        return { status: 200, body: { rev: r.rev, ...commit() } };
    }
    if (sub === 'run') {
        r.runs.push(b);
        const once = r.replies.shift();
        if (once) return once;
        if (Object.keys(b).some(k => k !== 'dry') || (b.dry !== undefined && typeof b.dry !== 'boolean')) return reviewRefusal(400, 'review.body');
        if (r.agentless) return reviewRefusal(403, 'review.agentless');
        const live = r.run && (r.run.state === 'queued' || r.run.state === 'running') ? r.run : null;
        if (live) return reviewRefusal(409, 'review.running', { task: live.task, run: live.id });
        const todo = r.items.filter(x => !(x.review as { proposal?: unknown }).proposal && x.state !== 'dropped');
        if (!todo.length) return reviewRefusal(409, 'review.empty');
        if (b.dry === true) return { status: 200, body: { estimate: r.estimate ?? { minutes: [3, 6], tasks: todo.length } } };
        const n = r.runs.length;
        const run = `rr-${Date.now().toString(36)}-${n.toString(16).padStart(4, '0')}`;
        const task = `T${String(498 + n).padStart(4, '0')}`;
        r.run = { id: run, task, state: 'queued', done: 0, total: todo.length, at };
        bumpReview(r);
        return { status: 200, body: { run, task, ...commit(), now: r.now ?? { can: true }, working: r.working ?? 0 } };
    }
    r.stops++;
    const once = r.replies.shift();
    if (once) return once;
    if (Object.keys(b).length) return reviewRefusal(400, 'review.body');
    if (!r.run || (r.run.state !== 'queued' && r.run.state !== 'running')) return reviewRefusal(404, 'review.none');
    // Queued: put aside at once; at work: its session finishes (the test sets `stopped` when it has).
    if (r.run.state === 'queued') setReviewRun(r, 'stopped');
    return { status: 200, body: { ok: true } };
}

/** The fake's moves of children after a hypothesis (spec 194 K5.1), what it was asked and how it answers. */
export interface FakeMoves {
    /** Every `device/hypothesis/<H>/move` asked: the hypothesis and the body. */
    asks: { hypothesis: string; body: Record<string, unknown> }[];
    /** The next answers instead, first first (moveRefusal); none: written (200), its waiting item gone. */
    replies: { status: number; body: unknown }[];
    /** `written` of a move done (what the research wrote, as a hypothesis' `wrote`). */
    written?: Record<string, unknown>[];
}

export function fakeMoves(init: Partial<FakeMoves> = {}): FakeMoves {
    return { asks: [], replies: [], ...init };
}

/**
 * A move refused as the research words it: `move.body` 400, `move.none` / `record.none` 404, `move.changed` /
 * `hypothesis.decided` 409, `move.refused` 422 with its `reasonCode` (`family.own-ancestor` | `parents.person-gone`).
 */
export function moveRefusal(code: 'move.body' | 'move.none' | 'record.none' | 'move.changed' | 'hypothesis.decided' | 'move.refused',
    reasonCode?: 'family.own-ancestor' | 'parents.person-gone'): { status: number; body: unknown } {
    const status = code === 'move.body' ? 400 : code === 'move.none' || code === 'record.none' ? 404 : code === 'move.refused' ? 422 : 409;
    return reviewRefusal(status, code, reasonCode ? { reasonCode, params: { reasonCode } } : {});
}

/** A child's move as the research offers it (`waiting[]` kind `move`, `notWritten[].move`). */
export interface MoveOffer {
    hypothesis: string;
    variant: string;
    person: string;
    from: string;
    to: string;
    fromParents: string[];
    toParents: string[];
}

/** A move of the Pálenští (persons of the spec's own tree): H0012 decided for B, Václav (P0003) is moved from F0001 (Josef and Anna) to F0002 (Jan and Marie). */
export const MOVE_OFFER: MoveOffer = { hypothesis: 'H0012', variant: 'B', person: 'P0003', from: 'F0001', to: 'F0002', fromParents: ['P0001', 'P0002'], toParents: ['P0004', 'P0005'] };

/** The waiting item of a move (`W-M-<H>-<P>`, kind `move`, in Decide) as the research says it. */
export function waitingMoveOf(o: MoveOffer = MOVE_OFFER, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: `W-M-${o.hypothesis}-${o.person}`, what: `Přesunout dítě do rodiny ${o.to} (${o.hypothesis}, ${o.variant})`, on: '',
        at: '2026-12-17T14:05:00Z', kind: 'move', section: 'decide', group: { key: 'hypotheses', name: 'Hypotézy', kind: 'other' },
        phase: 'todo', actions: [], ...o, ...extra,
    };
}

/**
 * A child an agent's decision moved itself (spec 194 K5.1, `waiting[]` kind `moved`, `W-MV-<H>-<P>`): `from` the family
 * it was taken from, `to` the one it was put in; answered by `do: 'undo' | 'keep'`.
 */
export function waitingMovedOf(o: MoveOffer = MOVE_OFFER, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: `W-MV-${o.hypothesis}-${o.person}`, what: `Dítě přesunuto do rodiny ${o.to} (${o.hypothesis}, ${o.variant})`, on: '',
        at: '2026-12-17T14:05:00Z', kind: 'moved', section: 'decide', group: { key: 'hypotheses', name: 'Hypotézy', kind: 'other' },
        phase: 'todo', actions: [], ...o, ...extra,
    };
}

/**
 * A hypothesis decided whose child the research did not write for its parents and offers to move (a `decideRoute`
 * reply body, `hypothesis.wrote` with `hypothesis.move`): `notWritten[]` code `parents` with its `move`.
 */
export function hypothesisDecidedWithMove(o: MoveOffer = MOVE_OFFER, head = NEW_HEAD, parent = HEAD): Record<string, unknown> {
    return {
        decided: o.hypothesis, variant: o.variant, state: 'proven', head, parent, written: `${o.hypothesis} rozhodnuta pro ${o.variant}`,
        wrote: [],
        notWritten: [{ kind: 'child', person: o.person, family: o.from, code: 'parents',
            move: { from: o.from, to: o.to, fromParents: o.fromParents, toParents: o.toParents } }],
    };
}

/**
 * `device/hypothesis/<H>/move` (the path of a sealed request; null: not one): without `hypothesis.move` 404
 * route.unknown; a reply queued first; a body not `{person, from, to, do: move|keep|undo}` 400 move.body; else written
 * (`{ok, head, parent, written?}`) and the move's waiting items (`W-M-…`, `W-MV-…`) of that child gone from `waiting`.
 */
export function answerMove(m: FakeMoves | undefined, features: readonly string[], method: string, path: string, body: unknown,
    commit: Commit, waiting?: { waiting?: unknown[] }): { status: number; body: unknown } | null {
    const p = /^device\/hypothesis\/(H\d{1,9})\/move$/.exec(path);
    if (!p || !m || method !== 'POST') return null;
    if (!features.includes('hypothesis.move')) return { status: 404, body: { error: 'Not found.', code: 'route.unknown' } };
    const b = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    m.asks.push({ hypothesis: p[1], body: b });
    const once = m.replies.shift();
    if (once) return once;
    const fam = (v: unknown) => typeof v === 'string' && /^F\d{1,9}$/.test(v);
    if (typeof b.person !== 'string' || !/^P\d{1,9}$/.test(b.person) || !fam(b.from) || !fam(b.to) || b.from === b.to
        || (b.do !== 'move' && b.do !== 'keep' && b.do !== 'undo')) return moveRefusal('move.body');
    if (waiting?.waiting) {
        const ids = [`W-M-${p[1]}-${b.person}`, `W-MV-${p[1]}-${b.person}`];
        waiting.waiting = waiting.waiting.filter(w => !ids.includes(String((w as { id?: unknown }).id)));
    }
    // keep: nothing written; undo: the child back in `from` (as the research says it, K5.1).
    if (b.do === 'keep') return { status: 200, body: { ok: true } };
    const written = b.do === 'undo' ? [{ kind: 'child', person: b.person, family: b.from, from: b.to }] : m.written;
    return { status: 200, body: { ok: true, ...commit(), ...(written ? { written } : {}) } };
}

/** The glance's tasks to look at again (a phone, `fakeGlance(tree, glanceReview(review))`): the counts and at most 20 items. */
export function glanceReview(r: FakeReview): Record<string, unknown> {
    return { review: reviewStatusOf(r), ...(r.items.length ? { reviewItems: r.items.slice(0, 20) } : {}) };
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

/** A research that proposes frames on the photos its agent processes (`auto`) or not (off, the default). */
export function fakeRegionsAuto(auto: boolean): FakeIntake & { regions?: unknown } {
    return { regions: { auto }, posts: [], replies: [] };
}

/** A research that asks more questions in one reading (`on`) or not (off, the default); `tried` false: not tried with its reader. */
export function fakeReadTogether(on: boolean, tried = true): FakeReadTogether {
    return { readTogether: { on, max: 4, tried }, posts: [], replies: [] };
}

/** `/status.readTogether` as it is said, every `POST /settings/read-together` body, the replies to give instead (in turn). */
export interface FakeReadTogether {
    readTogether?: { on: boolean; max: number; tried: boolean };
    posts: unknown[];
    replies: { status: number; body: unknown }[];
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
    const app = (b.features ?? []).includes('decide.app');
    if ('confirmed' in body && !app) return { status: 400, body: { error: 'The request is not one the research reads.', code: 'hypotheses.invalid' } };
    if (body.decide === 'agent' && body.confirmed === true) {
        hy.decide = 'agent';
        return { status: 200, body: { ok: true, decide: 'agent' } };
    }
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
    /** Bodies of the manager's writes (R1–R7), by route: `first`, `skip`, `delete`, `map`, `place`, `stories`; spec 171 `plan`. */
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
    /**
     * spec 171 (`experiments.historyMode`): `/status.experiments.historyMode` (unset: `auto`); `POST /experiments
     * {historyMode}` sets it (the body in `offs`).
     */
    mode?: 'auto' | 'planned';
    /** spec 171 (`experiments.historyPlaces.on`): `/status.experiments.historyPlaces` (unset: false); `POST /experiments {historyPlaces: true}` sets it. */
    placesSelf?: boolean;
    /** spec 171: the places' own history is off (`experiments.placeHistory`): `{historyPlaces: true}` answers 409 history.off with its link. */
    placeHistoryOff?: boolean;
    /**
     * spec 171 `POST /history/plan` refused for one target (a region id or a place's record id "L…") with this status and
     * code (e.g. `{'cz-silesia': {status: 409, code: 'history.nobody'}}`); `writeReply.plan` answers every plan instead.
     */
    planRefuse?: Record<string, { status: number; code: string }>;
    /** spec 171 bulk `POST /history/delete` / `hide`: these events land in `refused` with their code instead of `done`. */
    bulkRefuse?: Record<string, 'history.event' | 'history.retracted'>;
    /** spec 171: every `POST /queue/<T…>` of a task of history (`do: park|drop|wake|next|last|default|restore`): the task and its body. */
    queueWrites?: { task: string; body: Record<string, unknown> }[];
    /** spec 171: `POST /queue/<T…>` of a task of history answers this instead (409 `queue.doing`, 503 …). */
    queueReply?: { status: number; body: unknown };
    /** spec 171: tasks of history dropped here (`do: "drop"`; their reason, woken by `do: "wake"`). */
    droppedTasks?: Map<string, { task: Record<string, unknown>; owner: FakeHistoryTaskOwner; reason: string }>;
    /** spec 171: the number of the last task the fake planned (the next is `T0<n+1>`; unset: from T0901). */
    nextTask?: number;
}

/** Where a task of history lives in `GET /history`: a region's `tasks`, a place's `tasks` (by key), `state.mappingTask`. */
export type FakeHistoryTaskOwner = { region: string } | { place: string } | { mapping: true };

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
export type FakeHistoryWrite = 'first' | 'skip' | 'delete' | 'map' | 'place' | 'stories' | 'plan';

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
        writes: { first: [], skip: [], delete: [], map: [], place: [], stories: [], plan: [] },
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

/**
 * spec 171 (research 1.42, "Odpověď výzkumu"): the tasks of history at their regions and places, planning, the
 * bulk delete / hide / restore, the way of searching and the places' history by itself. Without them a research
 * is an older one (today's behaviour).
 */
export const HISTORY_171_FEATURES = [
    'history.tasks', 'history.plan', 'history.drop.keep', 'history.delete.bulk', 'history.hide.bulk',
    'experiments.historyMode', 'experiments.historyPlaces.on',
];
/** A research with the history manager 2 (spec 171): R1–R7, HISTORY_171_FEATURES and the queue's order and states. */
export const HISTORY_MANAGER2_FEATURES = [...HISTORY_R1_FEATURES, ...HISTORY_171_FEATURES, 'queue.state', 'queue.own', 'queue.next'];

/** The long region of fakeHistory171 (its name ~30 characters in each language, for overflowing rows). */
export const LONG_REGION = 'xx-ostroles-basin';

/**
 * fakeHistoryR1 with the tasks of history (spec 171, `history.tasks`; invented): Silesia at work (T0201, 1st),
 * Moravia own "next" (T0202, 2nd, `first`), Lower Austria open (T0203, 3rd), Bohemia done with its years without
 * events planned (gaps T0204, 4th), Kutná Hora's own history planned (place T0207, 5th), the long region open
 * (T0208, 6th), mapping the places (T0210, 7th); Mytinsko set aside until 15 Jan 2027 with a reason
 * (T0209), Nebraska's task waiting (T0211), Belovrsko dropped by a person (T0190, no living task); Čapkov's own
 * history done (with a place event E5), Hůrecko without a region (record L0005), Kvaržany (L0006) in the long region.
 * `trees` on regions and places (how many researches read their catalogue).
 */
export function fakeHistory171(init: Partial<FakeHistory> = {}): FakeHistory {
    const h = fakeHistoryR1();
    const p = h.payload;
    p.state.mappingTask = { id: 'T0210', state: 'open', pos: 7 };
    (p.events as Record<string, unknown>[]).push(
        { id: 'E5', from: 1888, kind: 'economy', scope: 'place', place: { key: 'Čapkov', id: 'L0001' },
            text: { cs: 'V Čapkovi otevřeli cukrovar.', en: 'A sugar factory opened in Čapkov.' },
            source: { title: 'Invented chronicle', url: 'https://example.org/sugar-1888', checked: '2026-11-01' } },
    );
    const r = p.regions!;
    r['cz-silesia'].tasks = [{ id: 'T0201', what: 'region', state: 'doing', pos: 1 }];
    r['cz-silesia'].trees = 1;
    r['cz-moravia'].tasks = [{ id: 'T0202', what: 'region', state: 'open', pos: 2, own: 'next' }];
    r['cz-moravia'].trees = 2;
    r['at-lower-austria'].tasks = [{ id: 'T0203', what: 'region', state: 'open', pos: 3 }];
    r['cz-bohemia'].tasks = [{ id: 'T0204', what: 'gaps', state: 'open', pos: 4 }];
    r['cz-bohemia'].trees = 3;
    r['us-nebraska'].tasks = [{ id: 'T0211', what: 'region', state: 'waiting' }];
    r[LONG_REGION] = { name: region('Ostrolesí a Horní Smrkovská pánev', 'Ostroles and Upper Smrkov Basin', 'Ostroles und Obersmrkover Becken'),
        state: 'queued', order: 5, events: 0, places: 1, persons: 1, trees: 1,
        tasks: [{ id: 'T0208', what: 'region', state: 'open', pos: 6 }] };
    r['xx-mytinsko'] = { name: region('Mýtinsko', 'Mytinsko', 'Mytinsko'), state: 'queued', order: 6, events: 0, places: 1, persons: 1,
        tasks: [{ id: 'T0209', what: 'region', state: 'parked', until: '2027-01-15', reason: 'The archive is closed until January.' }] };
    r['xx-belovrsko'] = { name: region('Bělovrsko', 'Belovrsko', 'Belovrsko'), state: 'none', events: 0, places: 1, persons: 1,
        dropped: { id: 'T0190', at: '2026-11-28T09:00:00Z' } };
    const pl = p.places;
    Object.assign(pl['Čapkov'], { events: [...(pl['Čapkov'].events as string[]), 'E5'], history: 'done', at: '2026-11-02T10:00:00Z',
        area: { cs: 'Čapkov a okolí', en: 'Čapkov and around' }, trees: 2 });
    Object.assign(pl['Kutná Hora'], { history: 'none', tasks: [{ id: 'T0207', what: 'place', state: 'open', pos: 5 }], trees: 1 });
    pl['Hůrecko'] = { events: [], state: 'unlocated', why: 'no region holds its coordinates', persons: 1, id: 'L0005' };
    pl['Kvaržany'] = { events: [], regions: [{ id: LONG_REGION }], persons: 1, id: 'L0006' };
    return { ...h, ...init };
}

/** The task's own place set (`do: next|last`) and when, for its `was` (spec 171, the research's `queue.next`). */
const historyTaskOwnAt = new WeakMap<object, string>();

/** Every task of history in `GET /history` (regions, places, the mapping) with where it lives. */
function historyTasksOf(h: FakeHistory): { task: Record<string, unknown>; owner: FakeHistoryTaskOwner }[] {
    const out: { task: Record<string, unknown>; owner: FakeHistoryTaskOwner }[] = [];
    for (const [region, r] of Object.entries(h.payload.regions ?? {})) {
        for (const task of (r.tasks as Record<string, unknown>[] | undefined) ?? []) out.push({ task, owner: { region } });
    }
    for (const [place, x] of Object.entries(h.payload.places)) {
        for (const task of (x.tasks as Record<string, unknown>[] | undefined) ?? []) out.push({ task, owner: { place } });
    }
    const m = h.payload.state.mappingTask as Record<string, unknown> | undefined;
    if (m) out.push({ task: m, owner: { mapping: true } });
    return out;
}

const liveTask = (t: Record<string, unknown>): boolean => t.state === 'open' || t.state === 'doing';

/** The record a task lives on (a region's or a place's; null for the mapping). */
function historyTaskHome(h: FakeHistory, owner: FakeHistoryTaskOwner): Record<string, unknown> | null {
    if ('region' in owner) return h.payload.regions?.[owner.region] ?? null;
    if ('place' in owner) return h.payload.places[owner.place] ?? null;
    return null;
}

/** A task of history as the queue says it (`GET /queue`, `/status.queue`, a write's `task`), with its `history`. */
function historyQueueItem(h: FakeHistory, t: Record<string, unknown>, owner: FakeHistoryTaskOwner): Record<string, unknown> {
    let text: string;
    let history: Record<string, unknown>;
    if ('region' in owner) {
        const name = ((h.payload.regions?.[owner.region]?.name as { en?: string } | undefined)?.en) ?? owner.region;
        const what = t.what === 'gaps' || t.what === 'kinds' ? t.what : 'region';
        history = { what, region: owner.region };
        text = what === 'gaps' ? `History of the region ${name}: the years without events`
            : what === 'kinds' ? `History of the region ${name}: the kinds added` : `History of the region ${name}`;
    } else if ('place' in owner) {
        history = { what: t.what === 'kinds' ? 'kinds' : 'place', place: h.payload.places[owner.place]?.id, key: owner.place };
        text = `History of the place ${owner.place}`;
    } else {
        history = { what: 'places' };
        text = 'The places of the tree put in their regions';
    }
    const live = liveTask(t);
    return {
        id: t.id, text, state: live ? 'next' : 'parked', taskKind: 'history',
        ...(live && typeof t.pos === 'number' ? { pos: t.pos } : {}), ...(t.own ? { own: t.own } : {}),
        ...(t.until ? { until: t.until } : {}), ...(t.reason ? { reason: t.reason } : {}), history,
    };
}

/** The whole queue of the tasks of history: the one at work first, then by `pos`, those set aside or waiting last. */
export function historyQueue(h: FakeHistory): Record<string, unknown>[] {
    const all = historyTasksOf(h);
    const live = all.filter(f => liveTask(f.task)).sort((a, b) => Number(a.task.pos ?? 1e9) - Number(b.task.pos ?? 1e9));
    return [...live, ...all.filter(f => !liveTask(f.task))].map(f => historyQueueItem(h, f.task, f.owner));
}

/**
 * Numbers the living tasks again (at work first, then by their order; a task with `pos` 0 goes first, 1e6 last) and
 * says them on their regions and places as the research does: `first` of a region (own "next"), a place's
 * `history: "first"`, the tasks at work first, empty lists away.
 */
function renumberHistoryTasks(h: FakeHistory): void {
    const all = historyTasksOf(h);
    const live = all.filter(f => liveTask(f.task)).sort((a, b) => (a.task.state === 'doing' ? 0 : 1) - (b.task.state === 'doing' ? 0 : 1)
        || Number(a.task.pos ?? 1e9) - Number(b.task.pos ?? 1e9));
    live.forEach((f, i) => { f.task.pos = i + 1; });
    for (const f of all) if (!liveTask(f.task)) delete f.task.pos;
    const order = (t: Record<string, unknown>) => (t.state === 'doing' ? -1 : 0) * 1e9 + Number(t.pos ?? 1e8);
    for (const r of Object.values(h.payload.regions ?? {})) {
        const tasks = (r.tasks as Record<string, unknown>[] | undefined) ?? [];
        if (tasks.some(t => t.own === 'next' && liveTask(t))) r.first = true;
        else delete r.first;
        if (tasks.length) tasks.sort((a, b) => order(a) - order(b));
        else delete r.tasks;
    }
    for (const x of Object.values(h.payload.places)) {
        const tasks = (x.tasks as Record<string, unknown>[] | undefined) ?? [];
        if (!tasks.length) { delete x.tasks; continue; }
        tasks.sort((a, b) => order(a) - order(b));
        if (tasks.some(t => t.own === 'next' && liveTask(t))) x.history = 'first';
        else if (x.history === 'first') x.history = tasks.some(t => t.state === 'doing') ? 'running' : 'none';
    }
}

/** A rev of the queue the app takes (`/queue.rev`: hex). */
const historyQueueRev = (h: FakeHistory): string => (Number(h.rev.replace(/\D/g, '')) || 1).toString(16).padStart(16, '0');

/** `history.rev` moved by a write (the app reads `GET /history` again). */
function bumpHistory(h: FakeHistory): void {
    h.rev = `h${(Number(h.rev.replace(/\D/g, '')) || 1) + 1}`;
    h.payload.state.rev = h.rev;
}

/**
 * `POST /history/plan` (and `/history/place` with `history.place.direct`): a region's search, its years without
 * events (`gaps`), or a place's own history planned — a living task of the same kind is kept (`planned: false`),
 * with `first` it goes first; `redo` searches a done one again; planning ends a person's drop (`dropped` away).
 */
function planHistory(b: FakeBridge, h: FakeHistory, req: { region?: string; place?: string; gaps?: boolean; first: boolean; redo: boolean },
    refuse: (status: number, code: string, error: string, extra?: Record<string, unknown>) => { status: number; body: unknown }):
    { status: number; body: unknown } {
    const off = (name: string) => refuse(409, 'history.off', 'This search is off for the tree.',
        { link: `strom-research://experiment?tree=${UUID}&name=${name}&do=on` });
    let owner: FakeHistoryTaskOwner;
    let home: Record<string, unknown>;
    let what: string;
    if (req.region !== undefined) {
        const r = h.payload.regions?.[req.region];
        if (!r) return refuse(404, 'history.region', 'No place of the tree is in this region.');
        if (h.split && !h.split.regions) return off('regions');
        if (r.state === 'skipped') return refuse(409, 'history.skipped', 'The region is not searched for this tree.');
        what = req.gaps ? 'gaps' : 'region';
        if (what === 'region' && r.state === 'done' && !req.redo) return refuse(409, 'history.done', 'The region is done.');
        owner = { region: req.region };
        home = r;
    } else {
        const found = Object.entries(h.payload.places).find(([, x]) => x.id === req.place);
        if (!found) return refuse(404, 'history.place', 'No such place in the facts of this tree.');
        const [key, x] = found;
        if (h.split && !h.split.places) return off('placeHistory');
        // A place without a region has no history of its own to plan yet (the research: 404 history.region).
        if (!(x.regions as unknown[] | undefined)?.length) return refuse(404, 'history.region', 'The place is in no region yet.');
        if (x.skip) return refuse(409, 'history.skipped', 'The place is not searched for this tree.');
        if (x.history === 'done' && !req.redo) return refuse(409, 'history.done', 'The place is done.');
        what = 'place';
        owner = { place: key };
        home = x;
    }
    const tasks = ((home.tasks as Record<string, unknown>[] | undefined) ?? (home.tasks = [])) as Record<string, unknown>[];
    let task = tasks.find(t => t.what === what);
    const planned = !task;
    if (!task) {
        h.nextTask = (h.nextTask ?? 900) + 1;
        task = { id: `T${String(h.nextTask).padStart(4, '0')}`, what, state: 'open', pos: 1e5 };
        tasks.push(task);
        delete home.dropped;
        if ('region' in owner && (home.state === 'none' || (home.state === 'done' && what === 'region'))) home.state = 'queued';
        if ('place' in owner && home.history === 'done') home.history = 'none';
    }
    if (req.first && task.state === 'open') {
        task.own = 'next';
        task.pos = 0;
        historyTaskOwnAt.set(task, new Date().toISOString());
    }
    renumberHistoryTasks(h);
    bumpHistory(h);
    const target = 'region' in owner ? { region: owner.region } : { place: req.place };
    return { status: 200, body: { ...target, task: historyQueueItem(h, task, owner), planned, ...commitWithParent(b) } };
}

/**
 * `GET /queue` and `POST /queue/<T…>` of the tasks of history (spec 171, with `history.tasks`): `park` (`until`,
 * `reason`), `drop` (`reason`; the region or place says `dropped` when none lives), `wake` (set aside or dropped back
 * at the end), and with `queue.next` `next` / `last` / `default` / `restore` (`was`). Bodies in `queueWrites`.
 * Another task (not of history): null (not answered here).
 */
function serveHistoryQueue(b: FakeBridge, method: string, url: URL, postData: string | null): { status: number; body: unknown } | null {
    const h = b.history;
    const features = b.features ?? [];
    if (!h || !features.includes('history.tasks')) return null;
    const rest = url.pathname.replace(/^\/[^/]+/, '');
    if (rest === '/queue' && method === 'GET') {
        const items = historyQueue(h);
        const from = Math.max(0, Number(url.searchParams.get('from')) || 0);
        const count = Math.max(1, Number(url.searchParams.get('count')) || 50);
        return { status: 200, body: { items: items.slice(from, from + count), total: items.length, from,
            ...(from + count < items.length ? { next: from + count } : {}), rev: historyQueueRev(h), head: b.head } };
    }
    const path = /^\/queue\/(T\d{1,9})$/.exec(rest);
    if (!path || method !== 'POST') return null;
    const id = path[1];
    const found = historyTasksOf(h).find(f => f.task.id === id);
    const gone = h.droppedTasks?.get(id);
    if (!found && !gone) return null;
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(postData ?? '{}'); } catch { /* keep empty */ }
    (h.queueWrites ??= []).push({ task: id, body });
    if (h.queueReply) return h.queueReply;
    const fail = (status: number, error: string) => ({ status, body: { error, code: error, text: error } });
    const heads = { head: b.head, parent: b.head };
    const what = body.do;
    if (what === 'park' || what === 'drop' || what === 'wake') {
        if (!features.includes('queue.state')) return { status: 404, body: { error: 'unknown' } };
        if (what === 'wake') {
            if (found && liveTask(found.task)) return fail(409, 'queue.state');
            let task: Record<string, unknown>;
            let owner: FakeHistoryTaskOwner;
            if (found) {
                ({ task, owner } = found);
                delete task.until;
                delete task.reason;
            } else {
                ({ task, owner } = gone!);
                h.droppedTasks!.delete(id);
                const home = historyTaskHome(h, owner);
                if (home) {
                    home.tasks = [...((home.tasks as Record<string, unknown>[] | undefined) ?? []), task];
                    delete home.dropped;
                } else h.payload.state.mappingTask = task;
            }
            task.state = 'open';
            task.pos = 1e6;
            renumberHistoryTasks(h);
            bumpHistory(h);
            return { status: 200, body: { task: historyQueueItem(h, task, owner), state: 'open', ...heads } };
        }
        if (!found) return fail(409, 'queue.state');
        const { task, owner } = found;
        if (task.state === 'doing') return fail(409, 'queue.doing');
        if (what === 'park') {
            if (task.state === 'parked' && body.until === undefined && body.reason === undefined) return fail(409, 'queue.state');
            task.state = 'parked';
            delete task.own;
            if (typeof body.until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.until)) task.until = body.until;
            else delete task.until;
            if (typeof body.reason === 'string' && body.reason.trim()) task.reason = body.reason.trim();
            else delete task.reason;
            renumberHistoryTasks(h);
            bumpHistory(h);
            return { status: 200, body: { task: historyQueueItem(h, task, owner), state: 'parked', ...heads } };
        }
        // drop: away from its region or place (the research keeps a person's reason, else says its own words).
        const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : 'Dropped in the app.';
        const home = historyTaskHome(h, owner);
        if (home) {
            home.tasks = ((home.tasks as Record<string, unknown>[]) ?? []).filter(t => t !== task);
            if (!(home.tasks as unknown[]).length && features.includes('history.drop.keep')) home.dropped = { id, at: new Date().toISOString() };
        } else delete h.payload.state.mappingTask;
        delete task.own;
        (h.droppedTasks ??= new Map()).set(id, { task, owner, reason });
        renumberHistoryTasks(h);
        bumpHistory(h);
        return { status: 200, body: { task: null, state: 'dropped', ...heads } };
    }
    if (!features.includes('queue.next')) return { status: 404, body: { error: 'unknown' } };
    if (!found || !liveTask(found.task)) return { status: 404, body: { error: 'queue.none' } };
    const { task, owner } = found;
    if (task.state === 'doing') return fail(409, 'queue.doing');
    const was: Record<string, unknown> = task.own ? { own: task.own, at: historyTaskOwnAt.get(task) ?? '2026-12-01T10:00:00.000Z' } : {};
    const keys = Object.keys(body);
    if ((what === 'next' || what === 'last') && keys.length === 1) {
        task.own = what;
        task.pos = what === 'next' ? 0 : 1e6;
        historyTaskOwnAt.set(task, new Date().toISOString());
    } else if (what === 'default' && keys.length === 1) {
        delete task.own;
        historyTaskOwnAt.delete(task);
    } else if (what === 'restore' && body.was && typeof body.was === 'object') {
        const w = body.was as Record<string, unknown>;
        if (w.own === 'next' || w.own === 'last') {
            task.own = w.own;
            task.pos = w.own === 'next' ? 0 : 1e6;
            if (typeof w.at === 'string') historyTaskOwnAt.set(task, w.at);
        } else {
            delete task.own;
            historyTaskOwnAt.delete(task);
        }
    } else return fail(400, 'queue.body');
    renumberHistoryTasks(h);
    bumpHistory(h);
    return { status: 200, body: { task: historyQueueItem(h, task, owner), was, ...heads } };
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

/**
 * One event deleted (or restored) as `POST /history/delete` does it (R4): a regional event lives in the shared
 * catalogue (no commit, head == parent; only the rev moves), a local one is the tree's own (a commit); repeating
 * changes nothing. The caller moves the rev when `changed`.
 */
function deleteHistoryEvent(h: FakeHistory, id: string, restore: boolean):
    { result: 'done' | 'history.event' | 'history.retracted'; changed: boolean; scope: 'local' | 'region' } {
    const places = h.payload.places;
    const removed = (h.removed ??= new Map());
    const events = h.payload.events as Record<string, unknown>[];
    if (h.retracted?.includes(id)) return { result: 'history.retracted', changed: false, scope: 'region' };
    const listed = (h.payload.deleted ?? []).find(d => d.event === id);
    const live = events.find(e => e.id === id);
    if (!listed && !live) return { result: 'history.event', changed: false, scope: 'region' };
    const scope = ((live ?? listed)?.scope as string) === 'local' ? 'local' : 'region';
    let changed = false;
    if (restore) {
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
    return { result: 'done', changed, scope };
}

/**
 * The bulk `POST /history/delete` (spec 171 §2, research V3), one write: `{events}` (at most 500) | `{events, do:
 * 'restore'}` | `{region}` (its catalogue's events) | `{place: 'L…'}` (the place's own history and the tree's local
 * events there, never a region's) | `{all: true, do: 'restore'}` → `{done, refused, deleted, head, parent}`; `done`
 * = deleted (restored) now and before; `bulkRefuse` and events the research's agent deleted (`retracted`) refused.
 */
function deleteHistoryBulk(b: FakeBridge, h: FakeHistory, body: Record<string, unknown>,
    refuse: (status: number, code: string, error: string, extra?: Record<string, unknown>) => { status: number; body: unknown }):
    { status: number; body: unknown } {
    const bodyError = refuse(400, 'history.body', 'The request is not one the research reads.');
    const events = h.payload.events as Record<string, unknown>[];
    let ids: string[];
    const restore = body.do === 'restore';
    if (Array.isArray(body.events)) {
        if (!body.events.length || body.events.length > 500 || body.events.some(e => typeof e !== 'string')) return bodyError;
        ids = [...new Set(body.events as string[])];
    } else if (body.all === true && restore) {
        ids = (h.payload.deleted ?? []).map(d => d.event as string);
    } else if (typeof body.region === 'string' && !restore) {
        if (!h.payload.regions?.[body.region]) return refuse(404, 'history.region', 'No such region in this tree.');
        ids = events.filter(e => e.scope === 'region' && (e.region as { id?: string } | undefined)?.id === body.region).map(e => e.id as string);
    } else if (typeof body.place === 'string' && /^L\d{1,7}$/.test(body.place) && !restore) {
        const found = Object.entries(h.payload.places).find(([, x]) => x.id === body.place);
        if (!found) return refuse(404, 'history.place', 'No such place in the facts of this tree.');
        const [key, x] = found;
        const here = new Set(x.events as string[]);
        ids = events.filter(e => (e.scope === 'place' && ((e.place as { id?: string; key?: string } | undefined)?.id === body.place
            || (e.place as { key?: string } | undefined)?.key === key)) || (e.scope === 'local' && here.has(e.id as string))).map(e => e.id as string);
    } else return bodyError;
    const done: string[] = [];
    const refused: { event: string; code: string }[] = [];
    let local = false;
    let changed = false;
    for (const id of ids) {
        const told = h.bulkRefuse?.[id];
        if (told) { refused.push({ event: id, code: told }); continue; }
        const one = deleteHistoryEvent(h, id, restore);
        if (one.result !== 'done') { refused.push({ event: id, code: one.result }); continue; }
        done.push(id);
        if (one.changed) { changed = true; if (one.scope === 'local') local = true; }
    }
    if (changed) bumpHistory(h);
    const heads = local ? commitWithParent(b) : { head: b.head, parent: b.head };
    return { status: 200, body: { done, refused, deleted: h.payload.deleted ?? [], ...heads } };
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

/**
 * spec 171 §7 (a device): the fake's history and its queue answered for a gateway's tunnel — `path` a bridge path
 * ("history", "queue/T0203"), `body` the JSON posted; null: not one of them.
 */
export function fakeHistoryReply(b: FakeBridge, method: string, path: string, body: unknown): { status: number; body: unknown } | null {
    const url = new URL(`http://bridge.invalid/t/${path}`);
    // A tunnel carries the JSON as the app wrote it (its text) or as a value.
    const posted = body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body);
    return serveHistoryQueue(b, method, url, posted) ?? serveHistory(b, method, url, posted);
}

function serveHistory(b: FakeBridge, method: string, url: URL, postData: string | null): { status: number; body: unknown } | null {
    const h = b.history;
    const rest = url.pathname.replace(/^\/[^/]+/, '');
    if (!h || !/^\/(history|history\/(hide|first|skip|delete|map|place|plan|kinds|align|align\/undo)|experiments|stories)$/.test(rest)) return null;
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
        // spec 171 (`history.hide.bulk`): several events in the whole tree or at one place, shown again with `do: "show"`.
        if ('events' in body) {
            if (!features.includes('history.hide.bulk') || !Array.isArray(body.events) || !body.events.length || body.events.length > 500
                || (body.tree !== true && typeof body.place !== 'string')) return bodyError;
            const live = new Set((h.payload.events as Record<string, unknown>[]).map(e => e.id));
            const done: string[] = [];
            const refused: { event: string; code: string }[] = [];
            for (const event of new Set(body.events as string[])) {
                const told = h.bulkRefuse?.[event] ?? (h.retracted?.includes(event) ? 'history.retracted' : live.has(event) ? null : 'history.event');
                if (told) { refused.push({ event, code: told }); continue; }
                const target = body.tree === true ? { tree: true } : { place: body.place };
                h.payload.hidden = h.payload.hidden.filter(x => !(x.event === event && (body.tree === true ? x.tree === true : x.place === body.place)));
                if (body.do !== 'show') h.payload.hidden.push({ event, ...target, at: new Date().toISOString() });
                done.push(event);
            }
            if (done.length) bump();
            return { status: 200, body: { done, refused, hidden: h.payload.hidden, ...(done.length ? commitWithParent(b) : { head: b.head, parent: b.head }) } };
        }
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
    if (rest === '/experiments' && method === 'POST' && ('historyMode' in body || 'historyPlaces' in body)) {
        // spec 171 §5: the way of searching (both ways) and the places' history by itself (only on).
        h.offs.push(body);
        if (h.offReply) return h.offReply;
        if ('historyMode' in body) {
            if (!features.includes('experiments.historyMode') || (body.historyMode !== 'auto' && body.historyMode !== 'planned')) return bodyError;
            h.mode = body.historyMode;
            bump();
            return { status: 200, body: { experiments: { historyMode: h.mode }, ...commitWithParent(b) } };
        }
        if (body.historyPlaces === false) {
            // Off as before the feature (the bridge always switched it off).
            h.placesSelf = false;
            bump();
            return { status: 200, body: { experiments: { historyPlaces: false }, ...commitWithParent(b) } };
        }
        if (!features.includes('experiments.historyPlaces.on') || body.historyPlaces !== true) return bodyError;
        if (h.placeHistoryOff || (h.split && !h.split.places)) {
            return refuse(409, 'history.off', 'The history of places is off for the tree.',
                { link: `strom-research://experiment?tree=${UUID}&name=placeHistory&do=on` });
        }
        h.placesSelf = true;
        bump();
        return { status: 200, body: { experiments: { historyPlaces: true }, ...commitWithParent(b) } };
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
            // spec 171 (`history.delete.bulk`): several events, a region's or a place's whole catalogue, everything restored.
            if ('events' in body || 'region' in body || 'all' in body || ('place' in body && !('event' in body))) {
                if (!features.includes('history.delete.bulk')) return bodyError;
                return deleteHistoryBulk(b, h, body, refuse);
            }
            const id = body.event as string;
            if (typeof id !== 'string' || !id) return bodyError;
            const one = deleteHistoryEvent(h, id, body.do === 'restore');
            if (one.result === 'history.retracted') return refuse(409, 'history.retracted', 'Deleted by the research; it cannot be restored here.');
            if (one.result === 'history.event') return noEvent;
            if (one.changed) bump();
            const heads = one.scope === 'local' && one.changed ? commitWrite(b) : { head: b.head, parent: b.head };
            return { status: 200, body: { event: id, scope: one.scope, deleted: h.payload.deleted ?? [], ...heads } };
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
        case 'plan': {
            // spec 171 §4: {region} | {region, what: 'gaps'} | {place: 'L…'}, `first?`, `redo?`.
            const region = typeof body.region === 'string' ? body.region : undefined;
            const placeId = typeof body.place === 'string' && /^L\d{1,7}$/.test(body.place) ? body.place : undefined;
            if ((region === undefined) === (placeId === undefined) || (body.what !== undefined && (body.what !== 'gaps' || !region))) return bodyError;
            const told = h.planRefuse?.[(region ?? placeId)!];
            if (told) {
                return refuse(told.status, told.code, `Refused: ${told.code}.`, told.code === 'history.off'
                    ? { link: `strom-research://experiment?tree=${UUID}&name=${region ? 'regions' : 'placeHistory'}&do=on` } : {});
            }
            return planHistory(b, h, { region, place: placeId, gaps: body.what === 'gaps', first: body.first === true, redo: body.redo === true }, refuse);
        }
        case 'place': {
            // R6: always the research's terminal (it says the estimate and asks); only a record id, never a name.
            const id = body.place;
            if (typeof id !== 'string' || !/^L\d{1,7}$/.test(id)) return bodyError;
            if (!Object.values(places).some(pl => pl.id === id)) return noPlace;
            if (h.split && !h.split.places) return off('placeHistory');
            // spec 171 (`history.place.direct` of a research with `history.tasks`, 1.42): the bridge plans it first and
            // searches it again (nothing starts). Before (R6 with the feature): the terminal after all.
            if (features.includes('history.place.direct') && features.includes('history.tasks')) {
                return planHistory(b, h, { place: id, first: true, redo: true }, refuse);
            }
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
    left?: { at: string; sort?: string; why: 'nothing-said' | 'nothing-new' | 'dropped' | 'accepted' | 'refused'; said?: string };
    /** The oldest other file with the same content (`material.sameAs`). */
    sameAs?: string;
    /** The houses it is material of (`material.houses`): their rows' key and record. */
    houses?: { id?: string; key: string }[];
    /** Frames of people and houses on the picture (spec 188, `material.regions`) and their version (12 hex). */
    regions?: Record<string, unknown>[];
    regionsVersion?: string;
    /** People and houses were looked for on it (`material.sort.what`, spec 199), frames found or not. */
    regionsLooked?: string;
    /** Its "Find people and houses" (spec 188 §5, `material.regions.find`): the task and its state. */
    regionsFind?: { task: string; state: 'queued' | 'running' | 'done' | 'dropped'; ahead?: number; at: string };
    /** The tasks for the agent it is attached to (spec 173 U4, `task.instruction`). */
    tasks?: { id: string; state: string; undone?: boolean }[];
    /** Marked Don't sort in the research (`material.noSort`, 1216); written by `POST /material/edit {noSort}`. */
    noSort?: true;
    /** A file of the app's tree (`material.links`): `app`, its people and events in the tree as last sent (`links`). */
    origin?: 'app';
    links?: { type: string; ref: string; event?: string }[];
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
    /** Every `POST /material/regions` body (spec 188, `material.regions`). */
    regionWrites?: Record<string, unknown>[];
    /** A write of a picture's frames is done at once but answered this much later (a research held by its agent's lock). */
    regionsReplyDelayMs?: number;
    /** Before the next write of a picture's frames, the research's agent adds these frames to it (a 409 `material.regions-changed`). */
    regionsChangeOnce?: { id: string; regions: Record<string, unknown>[] };
    /** The requests of "Find people and houses" (`POST /material/regions/find`), as sent. */
    regionsFinds?: Record<string, unknown>[];
    /** Its refusal (e.g. 403 `task.agent`) instead of queueing; `text` the research's sentence. */
    regionsFindRefuse?: { status: number; code: string; text?: string };
    /** How many tasks wait before a new search (`ahead`). */
    regionsFindAhead?: number;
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
    /** Every `POST /material/save` body (only with the feature `material.save`, 1224) and what each `op` was answered. */
    saves?: Record<string, unknown>[];
    saveOps?: Map<string, { items: string; body: Record<string, unknown> }>;
    /** The next this many answers to `POST /material/save` are lost on the way (written, the connection drops). */
    saveLost?: number;
    /** The houses (A…) the research has, their keys (`addHouses` of `material.save.regions`, 199). */
    knownHouses?: Record<string, string>;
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
    sortJobs?: Map<string, { id: string; state: string; files: string[]; at: string; polls: number; proposals?: unknown[]; reason?: string; filesDone?: number; unproposed?: unknown[]; run?: string; part?: number; parts?: number; what?: string[] }>;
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

/** A write of the app committed, its `parent` always said (spec 171's history writes, as the research answers them). */
function commitWithParent(b: FakeBridge): { head: string; parent: string } {
    const before = b.head;
    const c = commitWrite(b);
    return { head: c.head, parent: c.parent ?? before };
}

/** A picture's frames set with their new version (12 hex of the content, as the research says it); none: neither. */
function setRegions(f: FakeMaterialFile, regions: Record<string, unknown>[]): void {
    if (!regions.length) {
        delete f.regions;
        delete f.regionsVersion;
        return;
    }
    f.regions = regions;
    f.regionsVersion = createHash('sha256').update(JSON.stringify(regions)).digest('hex').slice(0, 12);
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
    if (!m || (!sortPath && !/^\/material(\/assign|\/hide|\/edit|\/save|\/delete|\/regions|\/regions\/find)?$/.test(rest))) return null;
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
            // Said at the files by the next list (`material.left`); taken back: no longer.
            if (features.includes('material.left')) for (const f of m.files.filter(x => ids.includes(x.id))) {
                if (body.how === 'open') delete f.left;
                else f.left = { at, sort: id, why: body.how as 'accepted' | 'refused' };
            }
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
            // What the agent does (spec 199): said back always; anything but data and regions is refused.
            const whatOn = features.includes('material.sort.what');
            const asked = body.what === undefined ? ['data'] : body.what;
            if (whatOn && (!Array.isArray(asked) || !asked.length || asked.some(x => x !== 'data' && x !== 'regions'))) return refusal(400, 'material.body', { field: 'what' });
            const what = whatOn ? { what: ['data', 'regions'].filter(x => (asked as string[]).includes(x)) } : {};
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
                    const part = { id: `sort-20261117120000-${String(jobs.size + 1).padStart(4, '0')}`, state: 'queued', files: files.slice(k * 50, k * 50 + 50), at: '2026-11-17T12:00:00Z', polls: 0, run: runId, part: k + 1, parts: n, ...what };
                    jobs.set(part.id, part);
                    parts.push(part.id);
                }
                runs.set(runId, { id: runId, parts });
                return { status: 202, body: { id: parts[0], state: 'queued', run: runId, parts } };
            }
            const job = { id: `sort-20261117120000-${String(jobs.size + 1).padStart(4, '0')}`, state: m.sortDoneAt === 0 ? 'done' : 'queued', files, at: '2026-11-17T12:00:00Z', polls: 0, ...what };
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
    if (rest === '/material/regions/find') {
        // Find people and houses (spec 188 §5, the research's interface b): a task for the agent per photo,
        // its proposals replaced when it is done; refused without the agent (403 task.agent).
        if (!features.includes('material.regions.find')) return { status: 404, body: '' };
        (m.regionsFinds ??= []).push(body);
        if ((m.busyTimes ?? 0) > 0) return busy();
        if (m.regionsFindRefuse) {
            const r = m.regionsFindRefuse;
            return { status: r.status, body: { error: r.text ?? r.code, code: r.code, text: r.text ?? r.code } };
        }
        const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === 'string') : [];
        const files = ids.map(id => m.files.find(f => f.id === id)).filter((f): f is FakeMaterialFile => !!f);
        if (!files.length) return refusal(404, 'material.file', { id: ids[0] });
        const tasks = files.map((f, i) => {
            const task = `T${900 + (m.regionsFinds?.length ?? 0) * 10 + i}`;
            f.regionsFind = { task, state: 'queued', ahead: m.regionsFindAhead ?? 0, at: new Date().toISOString() };
            return task;
        });
        return { status: 200, body: { photos: files.length, skipped: [], tasks, files: files.map(shown), ...commitWrite(b) } };
    }
    if (rest === '/material/regions') {
        // A picture's whole list of frames (spec 188, the research's interface a): on the version read (`base`),
        // a newly named person's frame assigns the picture to them (K1.3); deleting or renaming never unassigns.
        if (!features.includes('material.regions')) return { status: 404, body: '' };
        (m.regionWrites ??= []).push(body);
        if ((m.busyTimes ?? 0) > 0) return busy();
        if (m.readonly) return refusal(403, 'material.readonly');
        const f = typeof body.id === 'string' ? m.files.find(x => x.id === body.id) : undefined;
        if (!f) return refusal(404, 'material.file', { id: body.id });
        if (!Array.isArray(body.regions) || typeof body.base !== 'string') return refusal(400, 'material.body');
        if (m.regionsChangeOnce?.id === f.id) {
            // The research's agent proposed frames meanwhile.
            setRegions(f, [...(f.regions ?? []), ...m.regionsChangeOnce.regions]);
            delete m.regionsChangeOnce;
        }
        if (body.base !== (f.regionsVersion ?? '')) {
            return { status: 409, body: { error: 'changed', code: 'material.regions-changed', text: 'changed',
                regions: f.regions ?? [], regionsVersion: f.regionsVersion ?? '' } };
        }
        const next = body.regions as Record<string, unknown>[];
        for (const r of next) {
            if (typeof r.personId === 'string' && !m.people[r.personId] && !(m.knownPersons ?? []).includes(r.personId)) {
                return refusal(404, 'material.person', { id: r.personId });
            }
        }
        if (JSON.stringify(next) === JSON.stringify(f.regions ?? [])) {
            return { status: 200, body: { files: [shown(f)], changed: false, assigned: [], people: peopleOf([f], []), head: b.head } };
        }
        const had = new Map((f.regions ?? []).map(r => [r.id, r.personId]));
        const assigned: string[] = [];
        for (const r of next) {
            const p = r.personId;
            if (r.kind === 'person' && r.state === 'confirmed' && typeof p === 'string' && had.get(r.id) !== p && !f.persons.includes(p)) {
                f.persons.push(p);
                assigned.push(p);
            }
        }
        setRegions(f, next);
        return { status: 200, body: { files: [shown(f)], changed: true, assigned, people: peopleOf([f], []), ...commitWrite(b) } };
    }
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
    if (rest === '/material/save') {
        // Many files in one write (1224): each item whole or not at all, one commit, the same `op` answered as before.
        if (!features.includes('material.save')) return { status: 404, body: '' };
        (m.saves ??= []).push(body);
        if ((m.busyTimes ?? 0) > 0) return busy();
        if (m.readonly) return refusal(403, 'material.readonly');
        type Item = { id: string; title?: string; kind?: string; date?: string; add?: string[]; remove?: string[];
            addHouses?: string[]; removeHouses?: string[]; regions?: Record<string, unknown>[]; regionsBase?: string; sort?: string };
        // Houses, frames and the sorting (199): a research without them refuses what it does not know.
        const framesOn = features.includes('material.save.regions');
        const NEW = ['addHouses', 'removeHouses', 'regions', 'regionsBase', 'sort'] as const;
        const items = body.items as Item[];
        const fieldsOf = (i: Item) => (['title', 'kind', 'date'] as const).filter(k => i[k] !== undefined);
        if (typeof body.op !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(body.op) || !Array.isArray(items) || !items.length || items.length > 500
            || new Set(items.map(i => i.id)).size !== items.length
            || !items.every(i => FILE_REF.test(i.id) && (fieldsOf(i).length || i.add?.length || i.remove?.length
                || i.addHouses?.length || i.removeHouses?.length || i.regions) && (framesOn || NEW.every(k => i[k] === undefined))
                && (i.regions === undefined) === (i.regionsBase === undefined))) return refusal(400, 'material.body');
        const said = JSON.stringify(items);
        const before = (m.saveOps ??= new Map()).get(body.op);
        if (before) return before.items === said ? { status: 200, body: { ...before.body, again: true } } : refusal(409, 'material.op');
        const known = new Set([...Object.keys(m.people), ...(m.knownPersons ?? [])]);
        const done: FakeMaterialFile[] = [];
        const results = items.map((i): Record<string, unknown> => {
            const no = (code: string, params: Record<string, unknown>) => ({ id: i.id, ok: false, code, error: `refused: ${code}`, params });
            const f = m.files.find(x => x.id === i.id);
            if (!f) return no('material.file', { id: i.id });
            const unknown = [...(i.add ?? []), ...(i.remove ?? [])].find(p => !known.has(p));
            if (unknown) return no('material.person', { id: unknown });
            if (i.date && !/\d{3,4}/.test(i.date)) return no('material.date', { date: i.date });
            const house = [...(i.addHouses ?? []), ...(i.removeHouses ?? [])].find(a => !m.knownHouses?.[a]);
            if (house) return no('material.house', { id: house });
            if (i.sort !== undefined && !(m.sortJobs?.get(i.sort)?.state === 'done' && m.sortJobs.get(i.sort)!.files.includes(i.id))) return no('material.sort', { sort: i.sort });
            if (i.regions) {
                if (f.mime && !f.mime.startsWith('image/')) return no('material.not-image', { id: i.id });
                if (m.regionsChangeOnce?.id === f.id) {
                    setRegions(f, [...(f.regions ?? []), ...m.regionsChangeOnce.regions]);
                    delete m.regionsChangeOnce;
                }
                if (i.regionsBase !== (f.regionsVersion ?? '')) return no('material.regions-changed', { id: i.id });
            }
            const was: Record<string, unknown> = {};
            for (const k of fieldsOf(i)) {
                const old = (f[k] as string | undefined) ?? '';
                if (old === i[k]) continue;
                was[k] = old;
                if (i[k]) (f as unknown as Record<string, string>)[k] = i[k]!; else delete f[k];
            }
            const added = (i.add ?? []).filter(p => !f.persons.includes(p));
            if (i.regions && JSON.stringify(i.regions) !== JSON.stringify(f.regions ?? [])) {
                was.regions = f.regions ?? [];
                was.regionsVersion = f.regionsVersion ?? '';
                // A frame newly naming a person assigns the photo to them, as POST /material/regions does.
                const had = new Map((f.regions ?? []).map(r => [r.id, r.personId]));
                for (const r of i.regions) {
                    const p = r.personId;
                    if (r.state === 'confirmed' && typeof p === 'string' && had.get(r.id) !== p && !f.persons.includes(p) && !added.includes(p)) added.push(p);
                }
                setRegions(f, i.regions);
            }
            const atHouse = (a: string) => !!f.houses?.some(x => x.id === a);
            const addedHouses = (i.addHouses ?? []).filter(a => !atHouse(a));
            const removedHouses = (i.removeHouses ?? []).filter(atHouse);
            if (addedHouses.length || removedHouses.length) {
                f.houses = [...(f.houses ?? []), ...addedHouses.map(id => ({ id, key: m.knownHouses![id] }))].filter(x => !removedHouses.includes(x.id ?? ''));
                if (!f.houses.length) delete f.houses;
            }
            const extra = { ...(addedHouses.length ? { addedHouses } : {}), ...(removedHouses.length ? { removedHouses } : {}),
                ...(framesOn ? { regionsVersion: f.regionsVersion ?? '' } : {}) };
            const removed = (i.remove ?? []).filter(p => f.persons.includes(p));
            f.persons = [...f.persons, ...added].filter(p => !removed.includes(p));
            done.push(f);
            return Object.keys(was).length || added.length || removed.length || addedHouses.length || removedHouses.length ? { id: i.id, ok: true, changed: true, was, added, removed, ...extra } : { id: i.id, ok: true, changed: false };
        });
        const answer: Record<string, unknown> = { op: body.op, results, files: done.map(shown), people: peopleOf(done, []), kept: [], warnings: [],
            ...(results.some(r => r.changed) ? commitWrite(b) : { head: b.head, parent: b.head }) };
        m.saveOps.set(body.op, { items: said, body: answer });
        return { status: 200, body: answer };
    }
    if (rest === '/material/edit') {
        (m.edits ??= []).push(body);
        if ((m.busyTimes ?? 0) > 0) return busy();
        if (m.readonly) return refusal(403, 'material.readonly');
        const ids = body.ids;
        const fields = (['title', 'kind', 'date'] as const).filter(k => body[k] !== undefined);
        // Don't sort (`material.noSort`, 1216): a boolean, alone or with the rest; without the feature an unknown field.
        const noSort = body.noSort;
        if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500 || !ids.every(i => typeof i === 'string' && FILE_REF.test(i))
            || (fields.length === 0 && noSort === undefined) || !fields.every(k => typeof body[k] === 'string')
            || (noSort !== undefined && (typeof noSort !== 'boolean' || !features.includes('material.noSort')))
            || (body.kind !== undefined && !['', 'photo', 'document', 'record', 'other'].includes(body.kind as string))) {
            return refusal(400, 'material.body');
        }
        const files = (ids as string[]).map(id => m.files.find(f => f.id === id));
        const missing = (ids as string[]).find((_, i) => !files[i]);
        if (missing) return refusal(404, 'material.file', { id: missing });
        const was: Record<string, Record<string, string | boolean>> = {};
        for (const f of files as FakeMaterialFile[]) {
            was[f.id] = {};
            for (const k of fields) {
                was[f.id][k] = (f[k] as string | undefined) ?? '';
                const v = body[k] as string;
                if (v) (f as unknown as Record<string, string>)[k] = v; else delete f[k];
            }
            if (typeof noSort === 'boolean') {
                was[f.id].noSort = !!f.noSort;
                if (noSort) f.noSort = true; else delete f.noSort;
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

// ==================== THE APP PAIRED HERE (spec 174 U4) ====================

/** The six digits the fake research's window shows (invented; the test types them, nothing prints them). */
export const HERE_CODE = '503917';
/** The research's id of the app paired here. */
export const HERE_DEVICE = 'D0042';

/** A sealed request as the fake bridge opened it: the path under the bridge, its body, the tree it names. */
export interface HereAsk {
    m: string;
    p: string;
    tree: string;
    b?: unknown;
}

/** The answer inside a sealed request (`abort`: the connection closed, no answer). */
export interface HereInnerReply {
    status: number;
    body?: unknown;
    abort?: boolean;
}

/** The pairing here of the fake research and its sealed requests (the research's U4 bridge, its own cryptography). */
export interface FakeHere {
    pairId: string;
    secret: Uint8Array;
    /** Tries of the code left. */
    tries: number;
    /** The key of the pairing made (null: none, or forgotten by the research). */
    key: Uint8Array | null;
    deviceId: string;
    /** `POST /device/here` answered so instead (e.g. 409 pair.asking). */
    startReply?: { status: number; body: unknown };
    /** The code expired: `POST /device/here/pair` answers 410 pair.expired. */
    expired?: boolean;
    /** How many pairings were asked, and every code typed (only counted: never printed). */
    starts: number;
    codes: number;
    /** The nonces taken (a nonce again: 409 device.clock {replay: true}). */
    nonces: Set<string>;
    /** Every sealed request opened, in order. */
    tunnelled: HereAsk[];
    /** The next sealed request answered outside instead: the clock off once, a replay, the pairing unknown, not opened. */
    x?: 'clock' | 'replay' | 'unpaired' | 'bad';
    /**
     * The inner answer of a sealed request (setupConflict's decideRoute answers the decisions); null or absent:
     * 404 route.unknown, as the research's tunnel says of a path it does not carry.
     */
    onTunnel?: (ask: HereAsk) => Promise<HereInnerReply | null> | HereInnerReply | null;
    /** The apps paired, as `GET /device/here` lists them. */
    devices: { id: string; name: string; kind: string; pairedAt: string; lastSeenAt: string }[];
}

export function fakeHere(init: Partial<FakeHere> = {}): FakeHere {
    return {
        pairId: 'pair-7c41', secret: randomBytes(32), tries: 5, key: null, deviceId: HERE_DEVICE, starts: 0, codes: 0,
        nonces: new Set(), tunnelled: [], devices: [], ...init,
    };
}

/**
 * The answer to `/device/here*` and `/device/x` (null: not one of them; a bridge without `decide.here`: 404 route.unknown);
 * `abort`: no answer.
 */
async function serveHere(b: FakeBridge, method: string, url: URL, postData: string | null): Promise<{ status: number; body: unknown } | { abort: true } | null> {
    const path = url.pathname.split('/').slice(2).join('/');
    if (path !== 'device/x' && path !== 'device/here' && !path.startsWith('device/here/')) return null;
    if (!(b.features ?? []).includes('decide.here')) return { status: 404, body: { error: 'Not found.', code: 'route.unknown' } };
    const h = (b.here ??= fakeHere());
    let body: Record<string, unknown> = {};
    try { body = JSON.parse(postData ?? '{}') as Record<string, unknown>; } catch { /* kept empty */ }
    if (path === 'device/here' && method === 'POST') {
        h.starts++;
        if (h.startReply) return h.startReply;
        h.tries = 5;
        h.expired = false;
        return { status: 200, body: { pairId: h.pairId, secret: b64url(h.secret), expiresAt: new Date(Date.now() + 120_000).toISOString(), tries: h.tries } };
    }
    if (path === 'device/here/pair' && method === 'POST') {
        h.codes++;
        const k = deriveKey(h.secret, h.pairId);
        if (body.pairId !== h.pairId || body.proof !== pairProof(k, h.pairId)) return { status: 403, body: { code: 'device.bad' } };
        if (h.expired || h.tries <= 0) return { status: 410, body: { code: 'pair.expired', error: 'Code expired.', text: 'Code expired.' } };
        if (String(body.code ?? '').replace(/[\s-]/g, '') !== HERE_CODE) {
            h.tries -= 1;
            if (h.tries <= 0) return { status: 410, body: { code: 'pair.expired', error: 'Code expired.', text: 'Code expired.' } };
            return { status: 403, body: { code: 'pair.code', error: 'Wrong code.', text: 'Wrong code.', params: { left: String(h.tries) }, left: h.tries } };
        }
        h.key = k;
        const name = typeof body.name === 'string' && body.name ? body.name : 'Strom';
        const now = new Date().toISOString();
        h.devices = [...h.devices.filter(d => d.id !== h.deviceId), { id: h.deviceId, name, kind: 'here', pairedAt: now, lastSeenAt: now }];
        return { status: 200, body: sealPair(k, h.pairId, { device: { id: h.deviceId, name, kind: 'here' }, computer: { name: 'Pracovna' }, trees: [] }) };
    }
    if (path === 'device/here' && method === 'GET') return { status: 200, body: { devices: h.devices, asking: false } };
    if (path.startsWith('device/here/') && method === 'DELETE') {
        const id = decodeURIComponent(path.slice('device/here/'.length));
        if (!h.devices.some(d => d.id === id)) return { status: 404, body: { code: 'device.unknown', text: 'No such device.' } };
        h.devices = h.devices.filter(d => d.id !== id);
        if (id === h.deviceId) h.key = null;
        return { status: 200, body: { devices: h.devices, asking: false } };
    }
    if (path !== 'device/x' || method !== 'POST') return { status: 404, body: { error: 'Not found.', code: 'route.unknown' } };
    const env = body as unknown as RequestEnvelope;
    const x = h.x;
    if (x !== 'clock') h.x = undefined;
    if (x === 'unpaired' || !h.key || env.d !== h.deviceId) return { status: 401, body: { code: 'device.unpaired' } };
    const r = openRequest(h.key, env);
    if (!r || x === 'bad') return { status: 400, body: { code: 'device.bad' } };
    if (x === 'replay' || h.nonces.has(env.n)) return { status: 409, body: { code: 'device.clock', now: Date.now(), replay: true } };
    if (x === 'clock') {
        h.x = undefined;
        return { status: 409, body: { code: 'device.clock', now: Date.now() + 600_000, replay: false } };
    }
    h.nonces.add(env.n);
    const ask: HereAsk = { m: r.m, p: r.p, tree: r.tree, ...(r.b !== undefined ? { b: r.b } : {}) };
    h.tunnelled.push(ask);
    // A child's move (spec 194 U4): answered by the fake's moves when it has them, before the test's handler.
    const move = answerMove(b.moves, b.features ?? [], ask.m, ask.p, ask.b ?? null, () => commitWithParent(b), b);
    const handed = b.handover && b.features?.includes('task.handover') ? answerHandover(b.handover, { method: ask.m, path: ask.p, body: ask.b, sealed: true }) : null;
    // Its connection lost: no answer at all.
    if (handed?.status === 0) return { abort: true };
    const inner: HereInnerReply = move ?? handed ?? (await h.onTunnel?.(ask)) ?? { status: 404, body: { error: 'Not found.', code: 'route.unknown' } };
    if (inner.abort) return { abort: true };
    const bytes = new TextEncoder().encode(JSON.stringify(inner.body ?? {}));
    return { status: 200, body: sealResponse(h.key, h.deviceId, env.n, { s: inner.status, h: { 'Content-Type': 'application/json; charset=utf-8' }, b: b64url(bytes) }) };
}

/**
 * The page paired here with the research through its bridge (spec 174 U4): the app's own pairing (its bridge asked,
 * the code the fake research's window shows typed) — the pairing kept in the page's IndexedDB as the app keeps it.
 * The code is the test's own (HERE_CODE), never printed.
 */
export async function pairHere(page: Page, code: string = HERE_CODE): Promise<void> {
    const r = await page.evaluate(async (c) => {
        const ui = window.Strom.UI;
        const s = await ui.researchHerePairStart();
        if (!s.ok) return s.code;
        const f = await ui.researchHerePairFinish(c);
        return f.ok ? 'ok' : f.code;
    }, code);
    expect(r).toBe('ok');
}

/** `/status` of the fake (`light`: its heavy parts left out, their revs said instead). */
function statusBody(b: FakeBridge, light: boolean): Record<string, unknown> {
    return {
        tree: { id: UUID, name: 'Fíškovi', ...(b.treeState ? { state: b.treeState } : {}) }, head: b.head, links: b.links,
        accepts: b.accepts, inbox: { trees: b.inbox, material: 0 }, lastIntake: b.lastIntake,
        ...(b.batches ? { batches: b.batches } : {}),
        ...(b.strom ? { strom: b.strom } : {}),
        ...(b.waiting && !light ? { waiting: b.waiting } : {}),
        ...(light ? { parts: { waiting: partRev(b.waiting), ...(b.books && b.features?.includes('books') ? { books: partRev(b.books.books) } : {}), ...(b.archives && b.features?.includes('archives.app') ? { archives: partRev(b.archives.status) } : {}), ...(b.handover && b.features?.includes('task.handover') ? { handover: partRev(b.handover.status) } : {}) } } : {}),
        ...(b.books && !light && b.features?.includes('books') ? { books: b.books.books } : {}),
        ...(b.archives && !light && b.features?.includes('archives.app') ? { archives: b.archives.status } : {}),
        ...(b.handover && !light && b.features?.includes('task.handover') ? { handover: b.handover.status } : {}),
        ...(b.mainPerson !== undefined ? { mainPerson: b.mainPerson } : {}),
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
                // spec 171 §5: said by a research that announces them (always then).
                ...(b.features?.includes('experiments.historyMode') ? { historyMode: b.history.mode ?? 'auto' } : {}),
                ...(b.features?.includes('experiments.historyPlaces.on') ? { historyPlaces: b.history.placesSelf ?? false } : {}),
            },
            // spec 171 (`history.tasks`): the tasks of history in the queue, each with its `history`.
            ...(b.features?.includes('history.tasks') ? { queue: historyQueue(b.history) } : {}),
            ...(b.history.stories !== undefined ? { stories: { history: b.history.searching && b.history.stories } } : {}),
        } : {}),
        ...(b.quality ? { quality: { rev: b.quality.rev } } : {}),
        ...(b.hypotheses?.decide !== undefined ? { hypotheses: { decide: b.hypotheses.decide } } : {}),
        ...(b.census ? { census: b.census.census } : {}),
        ...(b.intake?.intake !== undefined ? { intake: b.intake.intake } : {}),
        ...(b.regionsAuto?.regions !== undefined ? { regions: b.regionsAuto.regions } : {}),
        ...(b.together?.readTogether ? { readTogether: b.together.readTogether } : {}),
        ...(b.sortConfirm?.sort !== undefined ? { sort: b.sortConfirm.sort } : {}),
        ...(b.runConfirm?.confirm !== undefined ? { work: { gate: null, minutes: 60, confirm: b.runConfirm.confirm } } : {}),
        ...(b.live ? { live: { idleMinutes: b.live.idleMinutes, idleChoices: b.live.idleChoices ?? [0, 120] } } : {}),
        ...(b.handoffs ? { handoffs: b.handoffs } : {}),
        // spec 173 U4: the open tasks for the agent in the queue (after the tasks of history, when there are both).
        ...(b.agentTasks ? { queue: reviewMarked(b, [...(b.history && b.features?.includes('history.tasks') ? historyQueue(b.history) : []), ...agentTaskQueue(b.agentTasks)]) } : {}),
        // spec 194 U4: the tasks to look at again (not in an archive), and those outside the queue in its counts.
        ...(b.review && b.features?.includes('task.review') && b.treeState !== 'archive' ? { review: reviewStatusOf(b.review) } : {}),
        ...(b.review && b.features?.includes('task.review') && b.features.includes('queue.page') ? { queueCounts: reviewQueueCounts(b) } : {}),
        ...(b.statusExtra ?? {}),
    };
}

/** The queue's items with the mark of those to look at again (`review: {count}`, spec 194 U4, `task.review`). */
function reviewMarked(b: FakeBridge, queue: Record<string, unknown>[]): Record<string, unknown>[] {
    if (!b.review || !b.features?.includes('task.review')) return queue;
    return queue.map(q => {
        const marked = b.review!.items.find(x => x.task === q.id);
        const count = ((marked?.review as { changes?: unknown[] } | undefined)?.changes ?? []).length;
        return marked && count ? { ...q, review: { count } } : q;
    });
}

/** `/status.queueCounts` of the fake (`queue.page`): the queue's tasks up next and set aside, and the marked ones outside it. */
function reviewQueueCounts(b: FakeBridge): Record<string, unknown> {
    const queue = agentTaskQueue(b.agentTasks);
    const ids = new Set(queue.map(q => q.id));
    return {
        rev: (b.review?.rev ?? '0').padStart(16, '0'), research: {}, branch: {},
        next: queue.filter(q => q.state !== 'parked').length, parked: queue.filter(q => q.state === 'parked').length,
        review: (b.review?.items ?? []).filter(x => !ids.has(x.task as string)).length,
    };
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
        const here = await serveHere(b, method, url, route.request().postData());
        if (here) {
            if ('abort' in here) return route.abort('connectionrefused');
            return json(here.status, here.body);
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
        if (material && (b.material?.saveLost ?? 0) > 0 && url.pathname.endsWith('/material/save')) {
            b.material!.saveLost!--;
            return route.abort();
        }
        if (material && b.material?.regionsReplyDelayMs && method === 'POST' && url.pathname.endsWith('/material/regions')) {
            // Written already; the answer comes after the app may have given up on it (then it goes nowhere).
            await new Promise(resolve => setTimeout(resolve, b.material!.regionsReplyDelayMs));
            return route.fulfill({ status: material.status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(material.body) })
                .catch(() => { /* the app gave up on it */ });
        }
        if (material) {
            return material.body === ''
                ? route.fulfill({ status: material.status, headers: cors, body: '' })
                : route.fulfill({ status: material.status, headers: { ...cors, 'content-type': 'application/json', ...(material.headers ?? {}) }, body: JSON.stringify(material.body) });
        }
        const agentTasks = serveAgentTasks(b, method, url, route.request().postData());
        if (agentTasks) {
            if (method === 'POST' && b.agentTasks?.writeDelayMs) await new Promise(resolve => setTimeout(resolve, b.agentTasks!.writeDelayMs));
            return json(agentTasks.status, agentTasks.body);
        }
        // spec 194 U4: the tasks to look at again; their stream event with `review.stream`.
        const reviewPath = url.pathname.split('/').slice(2).join('/');
        if (b.review) {
            let posted: unknown = null;
            try { posted = JSON.parse(route.request().postData() ?? 'null'); } catch { posted = 'not json'; }
            const rv = answerReview(b.review, b.features ?? [], method, reviewPath, posted, () => commitWithParent(b), url.searchParams);
            if (rv) {
                if (rv.status === 503) {
                    return route.fulfill({ status: 503, headers: { ...cors, 'content-type': 'application/json', 'retry-after': '5' }, body: JSON.stringify(rv.body) });
                }
                return json(rv.status, rv.body);
            }
            if (b.review.stream && reviewPath === 'events' && method === 'GET') {
                const events = (b.review.events ?? []).splice(0).map(e => reviewSse(b.review!, e)).join('');
                return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' },
                    body: `event: hello\ndata: ${JSON.stringify(statusBody(b, false))}\n\n${events}` });
            }
        }
        const hist = serveHistory(b, method, url, route.request().postData()) ?? serveHistoryQueue(b, method, url, route.request().postData());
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
        // A task handed over (spec 201): its reads and the writes that decide nothing; a person's action unsealed is refused.
        if (b.handover && b.features?.includes('task.handover')) {
            const path = url.pathname.split('/').slice(2).join('/');
            let body: unknown = null;
            // A file put aside comes as bytes: only its route counts here.
            if (method === 'POST') try { body = JSON.parse(route.request().postData() ?? '{}'); } catch { /* kept empty */ }
            const handed = answerHandover(b.handover, { method, path, query: url.searchParams, body, sealed: false });
            if (handed?.status === 0) return route.abort('connectionreset');
            // A scan of a file put aside comes as a picture.
            const scan = /^handover\/files\/([^/]+)\/scan\//.exec(path);
            if (scan && b.handover.files[scan[1]!] && !b.handover.replies[`GET ${path}`]) {
                return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: materialPng(path, 320, 240) });
            }
            if (handed) return json(handed.status, handed.body);
        }
        // The archives of the research (spec 206): the list with every archive's way, reason and choices.
        if (b.archives && method === 'GET' && /^\/[^/]+\/archives$/.test(url.pathname) && b.features?.includes('archives.app')) {
            b.archives.reads++;
            await b.archives.gate;
            if (b.archives.reply) return json(b.archives.reply.status, b.archives.reply.body);
            return json(200, b.archives.list);
        }
        const archivesWrite = b.archives && method === 'POST' && b.features?.includes('archives.app')
            ? /^\/[^/]+\/archives\/(route|common|sign|revoke)$/.exec(url.pathname)?.[1] : undefined;
        if (b.archives && archivesWrite) {
            const a = b.archives;
            const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>;
            (a.posts ??= []).push({ route: archivesWrite, body });
            await a.writeGate;
            if (a.writeReply) return json(a.writeReply.status, a.writeReply.body);
            const items = a.list.items as Record<string, unknown>[];
            const rev = `w${a.posts.length}`;
            let answer: Record<string, unknown>;
            let sign: Record<string, unknown> | undefined;
            if (archivesWrite === 'sign' || archivesWrite === 'revoke') {
                const was = items.find(i => i.key === body.key);
                if (!was) return json(404, { error: 'Unknown archive.', code: 'archives.unknown' });
                const now = a.status.sign as Record<string, unknown> | undefined;
                if (archivesWrite === 'revoke') {
                    const { signed: _signed, ...rest } = was;
                    const item = { ...rest, route: 'manual', by: 'strom', signable: true };
                    a.list = { ...a.list, rev, items: items.map(i => (i === was ? item : i)) };
                    answer = { item, requeued: 0, rev, ...(a.returned !== undefined ? { returned: a.returned } : {}) };
                } else if (body.do === 'start') {
                    if (!was.signable) return json(409, { error: 'Nothing to sign.', code: 'archives.sign.none', item: was });
                    sign = { req: a.signReq ?? `e2e-sign-${a.posts.length}`, key: body.key, state: 'waiting', at: new Date().toISOString() };
                    answer = { req: sign.req, host: (was.hosts as string[])[0] };
                } else {
                    sign = now?.req === body.req && now?.state === 'waiting' ? { ...now, state: a.cancelState ?? 'cancelled' } : now;
                    answer = { state: sign?.state ?? 'cancelled' };
                }
                // The question itself does not change the list.
                if (archivesWrite === 'sign') {
                    a.status = { ...a.status, sign };
                    if (a.drop) return route.abort('connectionreset');
                    return json(body.do === 'start' ? 202 : 200, answer);
                }
            } else if (archivesWrite === 'route') {
                const was = items.find(i => i.key === body.key);
                if (!was) return json(404, { error: 'Unknown archive.', code: 'archives.unknown' });
                const own = body.route !== 'default';
                const { decided: _decided, ...rest } = was;
                const item = { ...rest, by: own ? 'person' : 'strom', route: own ? body.route : was.defaultRoute, ...(own ? { decided: { at: '2026-12-27T10:00:00Z', where: 'app' } } : {}) };
                a.list = { ...a.list, rev, items: items.map(i => (i === was ? item : i)) };
                answer = { item, requeued: a.requeued ?? 0, rev };
            } else {
                a.list = { ...a.list, rev, common: body.value };
                answer = { common: body.value, affected: 1, requeued: a.requeued ?? 0, rev };
            }
            a.status = { ...a.status, rev, ...(archivesWrite === 'common' ? { common: body.value } : {}) };
            if (a.drop) return route.abort('connectionreset');
            return json(200, answer);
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
        // Frames proposed when processing photos (spec 188 §9): `{"auto": bool}` exactly.
        if (b.regionsAuto && method === 'POST' && /\/settings\/regions$/.test(url.pathname) && b.features?.includes('regions.auto')) {
            let body: unknown = null;
            try { body = JSON.parse(route.request().postData() ?? ''); } catch { /* not JSON */ }
            b.regionsAuto.posts.push(body);
            const said = b.regionsAuto.replies.shift();
            if (said) return json(said.status, said.body);
            const r = body && typeof body === 'object' ? body as Record<string, unknown> : null;
            if (!r || Object.keys(r).length !== 1 || typeof r.auto !== 'boolean') {
                return json(400, { error: 'Not a body /settings/regions takes.', code: 'regions.body' });
            }
            const was = (b.regionsAuto.regions as { auto?: unknown } | undefined)?.auto;
            b.regionsAuto.regions = { auto: r.auto };
            return json(200, { regions: b.regionsAuto.regions, ...(was === r.auto ? { head: b.head, parent: b.head } : commitWrite(b)) });
        }
        // More questions in one reading (spec 212): `{"on": bool}` exactly.
        if (b.together?.readTogether && method === 'POST' && /\/settings\/read-together$/.test(url.pathname) && b.features?.includes('settings.readTogether')) {
            let body: unknown = null;
            try { body = JSON.parse(route.request().postData() ?? ''); } catch { /* not JSON */ }
            b.together.posts.push(body);
            const said = b.together.replies.shift();
            if (said) return json(said.status, said.body);
            const r = body && typeof body === 'object' ? body as Record<string, unknown> : null;
            if (!r || Object.keys(r).length !== 1 || typeof r.on !== 'boolean') {
                return json(400, { error: 'Not a body /settings/read-together takes.', code: 'settings.together.body' });
            }
            const was = b.together.readTogether.on;
            b.together.readTogether = { ...b.together.readTogether, on: r.on };
            return json(200, { readTogether: b.together.readTogether, ...(was === r.on ? { head: b.head, parent: b.head } : commitWrite(b)) });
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
            if (partPath[1] === 'archives' && b.archives && b.features.includes('archives.app')) {
                return json(200, { part: 'archives', rev: partRev(b.archives.status), head: b.head, archives: b.archives.status });
            }
            if (partPath[1] === 'handover' && b.handover && b.features.includes('task.handover')) {
                return json(200, { part: 'handover', rev: partRev(b.handover.status), head: b.head, handover: b.handover.status });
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
            if (b.statusBusy) {
                return route.fulfill({ status: 503, headers: { ...cors, 'content-type': 'application/json', 'Retry-After': '5' },
                    body: JSON.stringify({ error: "the research's state is being worked out: ask again in a while", code: 'research.busy', retry: 5 }) });
            }
            // The light status: its heavy parts left out, their revs said instead.
            const light = b.features?.includes('status.parts') && url.searchParams.get('parts') === '1';
            (b.statusAsks ??= []).push(url.searchParams.get('parts') === '1' ? 'parts' : 'full');
            return json(200, statusBody(b, !!light));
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
            if (b.treeHold) await b.treeHold;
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
                tasks: files && (!intakeOn || sort) ? ['T0101'] : [], head: b.head, ...(intakeOn ? { auto, sort } : {}), ...(Array.isArray(body.what) ? { what: body.what } : {}),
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
/** The person's answer in the research's own window (or how its question ended); `signed` puts the signature into the list. */
export function answerArchiveSign(b: FakeBridge, state: 'signed' | 'declined' | 'cancelled' | 'timeout' | 'not-opened', at = new Date().toISOString()): void {
    const a = b.archives!;
    const sign = a.status.sign as { key: string };
    if (state === 'signed') {
        const items = a.list.items as Record<string, unknown>[];
        a.list = { ...a.list, rev: `signed-${at}`, items: items.map(i => {
            if (i.key !== sign.key) return i;
            const { signable: _signable, ...rest } = i;
            const reason = i.reason as { kind?: string; quote?: string; url?: string; checked?: string };
            return { ...rest, route: 'signed', by: 'person', signed: { at, ...(a.covers ? { covers: a.covers } : {}), quoteAtSign: reason.quote, sourceAtSign: reason.kind === 'robots' ? 'robots.txt' : reason.kind === 'terms' ? reason.url : '', checkedAtSign: reason.checked } };
        }) };
        a.status = { ...a.status, rev: `signed-${at}` };
    }
    a.status = { ...a.status, sign: { ...sign, state, at, ...(state === 'signed' && a.requeued !== undefined ? { requeued: a.requeued } : {}) } };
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

/** spec 171 §5: "Searching ▾" of the history manager open (the switches, the pace and the kinds are inside it). */
export async function openHistorySet(page: Page): Promise<void> {
    const t = page.locator('#hm-set .hm-set-toggle');
    if (await t.getAttribute('aria-expanded') !== 'true') await t.click();
    await expect(page.locator('#hm-set-body')).toBeVisible();
}

// ==================== Houses with their pictures (spec 145 T14) ====================

/**
 * One house of the fake houses' routes: its row of `GET /houses` (without `summary.picture`, worked out from the
 * images) and what its detail adds; `images` are its look's pictures as the research sends them (a taken one
 * `{file, sha, mime, house: true, url, credit?, license?, at, taken: true}`, an address alone without `house`/`file`).
 */
export interface FakeHousePicturesHouse {
    row: Record<string, unknown>;
    detail?: Record<string, unknown>;
    lookText?: string;
    images: Record<string, unknown>[];
    /** The row's live task of the look (`look.task`), with `picture: true` while it takes the picture over, `find: true` while it looks one up (T15). */
    lookTask?: { state: 'queued' | 'running'; picture?: true; find?: true };
    /** The last look-up of the portrait (spec 145 T15, `summary.pictureSearch`). */
    pictureSearch?: { at?: string; found: boolean; text?: string };
}

export interface FakeHousePictures {
    rev: string;
    houses: FakeHousePicturesHouse[];
    /** Whether the research speaks of its stored pictures (`house.picture`): `summary.picture` then. */
    picture: boolean;
    /** The bodies of `POST /houses/picture`. */
    asks: unknown[];
    /** `made` of the next take-over (false: its task was there already). */
    made: boolean;
    /** A forced answer to the next `POST /houses/picture` (a 503, a 409…); taken once. */
    nextReply?: { status: number; body: unknown };
    /** The bodies of `POST /houses/manual` (spec 145 T15, a person's panorama task). */
    manual?: unknown[];
}

/** The first picture the research took over and keeps (its `summary.picture`), or null. */
export function fakeHousePicture(h: FakeHousePicturesHouse): { file: string; sha: string; at?: string } | null {
    const i = h.images.find(x => x.taken === true && x.house === true && typeof x.file === 'string' && typeof x.sha === 'string');
    return i ? { file: i.file as string, sha: i.sha as string, ...(typeof i.at === 'string' ? { at: i.at } : {}) } : null;
}

/** The row of `GET /houses` of a fake house: `summary.picture` (with `house.picture`), `lookImage`, `look` with its task. */
export function fakeHousePicturesRow(f: FakeHousePictures, h: FakeHousePicturesHouse): Record<string, unknown> {
    const picture = f.picture ? fakeHousePicture(h) : null;
    const summary = { ...(h.row.summary as Record<string, unknown> ?? {}), lookImage: !!picture, ...(picture ? { picture } : {}),
        ...(h.pictureSearch ? { pictureSearch: h.pictureSearch } : {}) };
    const look = h.lookTask
        ? { status: 'known', task: { state: h.lookTask.state }, ...(h.lookTask.picture ? { picture: true } : {}), ...(h.lookTask.find ? { find: true } : {}) }
        : h.row.look;
    return { ...h.row, summary, ...(look ? { look } : {}) };
}

/** A house's picture taken over: its first address becomes the research's file `file` (a JPEG with the hash `sha`). */
export function fakeTakeHousePicture(h: FakeHousePicturesHouse, file: string, sha: string, at = '2027-03-02T10:00:00Z'): void {
    const i = h.images.find(x => x.house !== false && !x.file && typeof x.url === 'string');
    if (i) Object.assign(i, { file, sha, mime: 'image/jpeg', house: true, at, taken: true });
    else h.images.push({ file, sha, mime: 'image/jpeg', house: true, at, taken: true });
    delete h.lookTask;
}

/** The research's file of a house's picture taken over, for `fakeMaterial` (its thumbnail served by `?thumb=`). */
export function fakeHousePictureFile(h: FakeHousePicturesHouse, name = 'dum.jpg'): FakeMaterialFile | null {
    const p = fakeHousePicture(h);
    if (!p) return null;
    return {
        id: p.file, name, sha: p.sha, mime: 'image/jpeg', persons: [], kind: 'photo',
        houses: [{ ...(typeof h.row.id === 'string' ? { id: h.row.id } : {}), key: h.row.key as string }],
    };
}

/**
 * Route `GET /houses`, `GET /houses/<key|id>` and `POST /houses/picture` of the fake bridge for these houses (spec 145
 * T14 §9): a take-over of a house without a stored picture and with an address puts its task on top (`look.task`
 * with `picture: true` in its row); refusals as the research's: 404 house.unknown, 400 house.body with reasonCode
 * house.picture.none / house.picture.has. Any other route under /houses falls back to what the spec routed before.
 */
export async function fakeHousePictureRoutes(page: Page, init: Partial<FakeHousePictures> & { houses: FakeHousePicturesHouse[] }): Promise<FakeHousePictures> {
    const f: FakeHousePictures = { rev: 'r1', picture: true, asks: [], made: true, ...init };
    const find = (ref: string): FakeHousePicturesHouse | undefined => f.houses.find(h => h.row.key === ref || h.row.id === ref);
    const detailOf = (h: FakeHousePicturesHouse): Record<string, unknown> => {
        const row = fakeHousePicturesRow(f, h);
        return {
            unknown: [], passed: [], maps: [], manual: [], archiveOnly: [], sensitive: [], same: [], materials: [],
            numbers: [], timeline: [], holders: [], residents: [],
            ...row, ...(h.detail ?? {}),
            ...(h.lookText || h.images.length ? { look: { text: h.lookText ?? 'Zděné stavení se dvěma okny do návsi.', images: h.images } } : {}),
            summary: row.summary,
            rev: f.rev,
        };
    };
    await page.route(u => `${u.origin}${u.pathname}` === `${BRIDGE}/houses`, async (route: Route) => {
        if (route.request().method() !== 'GET') { await route.fallback(); return; }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rev: f.rev, houses: f.houses.map(h => fakeHousePicturesRow(f, h)) }) });
    });
    await page.route(u => `${u.origin}${u.pathname}`.startsWith(`${BRIDGE}/houses/`), async (route: Route) => {
        const req = route.request();
        const path = decodeURIComponent(new URL(req.url()).pathname.replace(/^.*\/houses\//, ''));
        const json = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        if (req.method() === 'POST' && path === 'manual') {
            const body = JSON.parse(req.postData() ?? 'null') as { houses?: string[] } | null;
            (f.manual ??= []).push(body);
            const tasks = (body?.houses ?? []).map((ref, i) => ({ house: ref, task: `T03${String(i).padStart(2, '0')}`, made: true }));
            await json(200, { tasks, skipped: [], head: 'a1b2c3d4e5f6', parent: '9b8c7d6e5f40' });
            return;
        }
        if (req.method() === 'POST' && path === 'picture') {
            const body = JSON.parse(req.postData() ?? 'null') as { house?: string; houses?: string[]; find?: boolean } | null;
            f.asks.push(body);
            if (f.nextReply) {
                const r = f.nextReply;
                delete f.nextReply;
                await json(r.status, r.body);
                return;
            }
            // A look-up of portraits (spec 145 T15): one task a house, the look's task with `find`.
            if (body?.find === true) {
                const refs = body.houses ?? (body.house ? [body.house] : []);
                const tasks: unknown[] = [];
                const skipped: unknown[] = [];
                refs.forEach((ref, i) => {
                    const h = find(ref);
                    if (!h) { skipped.push({ house: ref, reasonCode: 'house.unknown' }); return; }
                    h.lookTask = { state: 'queued', find: true };
                    tasks.push({ house: ref, task: `T02${String(i).padStart(2, '0')}`, made: true });
                });
                f.rev = `r${Number(f.rev.replace(/\D/g, '') || '1') + 1}`;
                // One house (`house`) too: {tasks, skipped} (the research's T15 answer, not T14's {house, task, made}).
                await json(200, { tasks, skipped, head: 'a1b2c3d4e5f6', parent: '9b8c7d6e5f40' });
                return;
            }
            const h = typeof body?.house === 'string' ? find(body.house) : undefined;
            if (!h) { await json(404, { error: 'No such house.', code: 'house.unknown' }); return; }
            if (fakeHousePicture(h)) { await json(400, { error: 'The house already has a stored picture.', code: 'house.body', reasonCode: 'house.picture.has' }); return; }
            if (!h.images.some(x => x.house !== false && !x.file && typeof x.url === 'string')) {
                await json(400, { error: 'No picture address to take over.', code: 'house.body', reasonCode: 'house.picture.none' });
                return;
            }
            const made = f.made && !h.lookTask?.picture;
            h.lookTask = { state: 'queued', picture: true };
            f.rev = `r${Number(f.rev.replace(/\D/g, '') || '1') + 1}`;
            await json(200, { house: detailOf(h), task: 'T0077', made, head: 'a1b2c3d4e5f6', parent: '9b8c7d6e5f40' });
            return;
        }
        const h = req.method() === 'GET' ? find(path) : undefined;
        if (!h) { await route.fallback(); return; }
        await json(200, detailOf(h));
    });
    return f;
}

// ==================== Portraits of houses chosen by hand (spec 145 T38) ====================

/** What a research keeps of the portraits its devices chose (`house.portrait`), decided as the research does. */
export interface FakeHousePortraits {
    rows: Record<string, unknown>[];
    images: Map<string, Buffer>;
    /** Every `POST /houses/portrait`, in order. */
    posts: Record<string, unknown>[];
    /** The hashes of the pictures asked for, in order. */
    asked: string[];
    /** Answers the next posts get instead (a 503…), one each. */
    refuse: { status: number; code: string }[];
    /** The fake bridges of every device over this research: each says the same rev. */
    bridges: { statusExtra?: Record<string, unknown> }[];
    /** A choice made on another device. */
    choose(house: string, body: Record<string, unknown>): Record<string, unknown>;
}

const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

/**
 * The routes of the portraits on the fake bridge, its `/status` saying their rev (`bridge.statusExtra.houses`).
 * `keys`: the houses the research knows, by key with their record.
 */
export async function fakeHousePortraitRoutes(page: Page, bridge: { statusExtra?: Record<string, unknown> }, keys: Record<string, string>,
    kept?: FakeHousePortraits): Promise<FakeHousePortraits> {
    let n = 0;
    const say = (f: FakeHousePortraits): void => {
        for (const b of f.bridges) {
            const houses = { ...(b.statusExtra?.houses as Record<string, unknown> | undefined) };
            if (f.rows.length) houses.portraits = { rev: `p${f.rows.map(r => r.rev as string).join('-')}`, count: f.rows.length };
            b.statusExtra = { ...b.statusExtra, houses };
        }
    };
    const rev = (): string => createHash('sha256').update(String(++n)).digest('hex').slice(0, 16);
    const f: FakeHousePortraits = kept ?? {
        rows: [], images: new Map(), posts: [], asked: [], refuse: [], bridges: [],
        choose(ref, b) {
            const key = keys[ref] ? ref : Object.keys(keys).find(k => keys[k] === ref);
            if (!key) return { code: 'house.unknown', status: 404 };
            const was = f.rows.find(r => r.house === key) as Record<string, unknown> & { earlier: Record<string, unknown>[] } | undefined;
            const put = (url: unknown): Record<string, unknown> | undefined => {
                if (typeof url !== 'string') return undefined;
                const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
                f.images.set(sha256(bytes), bytes);
                return { sha: sha256(bytes), bytes: bytes.length, width: 64, height: 64 };
            };
            const slim = (r: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'earlier' && k !== 'house' && k !== 'id'));
            let made: Record<string, unknown>;
            if (b.restore) {
                const e = was?.earlier.find(x => x.rev === b.restore);
                if (!e) return { code: 'portrait.unknown', status: 404 };
                made = { ...e, rev: rev(), at: '2027-03-20T12:00:00.000Z' };
            } else if (b.remove) made = { rev: rev(), at: b.at ?? null, removed: true };
            else {
                const source = b.source as Record<string, unknown>;
                const top = b.top as { image: string; source: unknown } | undefined;
                made = {
                    rev: rev(), at: b.at ?? null, source, private: source.private === true || (source.from as { kind: string }).kind === 'own',
                    portrait: put(b.portrait), ...(b.photo ? { photo: put(b.photo) } : {}), ...(top ? { top: { ...put(top.image), source: top.source } } : {}),
                };
            }
            const same = was && !b.restore && JSON.stringify([was.removed, was.source, was.portrait]) === JSON.stringify([made.removed, made.source, made.portrait]);
            const wins = !was || !!b.restore || b.base === was.rev || (!!b.at && (!was.at || String(b.at) > String(was.at)));
            let row = was as Record<string, unknown> | undefined;
            if (!same && wins) {
                const before = was ? [...(was.removed ? [] : [slim(was)]), ...was.earlier.filter(e => e.rev !== b.restore)] : [];
                row = { house: key, id: keys[key], ...made, earlier: before.slice(0, 5) };
                f.rows = [...f.rows.filter(r => r.house !== key), row];
            } else if (!same && was && !made.removed) was.earlier = [made, ...was.earlier].slice(0, 5);
            say(f);
            return { applied: same ? 'same' : wins ? 'current' : 'earlier', entry: row!, rev: 'x' };
        },
    };
    f.bridges.push(bridge);
    say(f);
    await page.route(u => u.href.startsWith(`${BRIDGE}/houses/portrait`), async (route: Route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname.replace(/^.*\/houses\//, '');
        const json = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        if (path === 'portrait' && req.method() === 'POST') {
            const body = JSON.parse(req.postData() ?? 'null') as Record<string, unknown>;
            f.posts.push(body);
            const no = f.refuse.shift();
            if (no) return json(no.status, { error: no.code, code: no.code });
            const r = f.choose(body.house as string, body);
            return r.code ? json(r.status as number, { error: r.code, code: r.code }) : json(200, r);
        }
        if (path === 'portraits') return json(200, { rev: 'x', portraits: f.rows });
        const sha = path.replace('portraits/', '');
        f.asked.push(sha);
        const bytes = f.images.get(sha);
        return bytes ? route.fulfill({ status: 200, contentType: 'image/jpeg', body: bytes }) : json(404, { error: 'portrait.unknown', code: 'portrait.unknown' });
    });
    return f;
}
