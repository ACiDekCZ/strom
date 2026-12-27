/**
 * A fake of the research's bridge for a task handed over (spec 201), answering
 * with the samples of `fixtures/task-handover.json`; used by the unit tests and
 * by the fake bridge of the e2e tests (e2e/research-bridge.ts, `handover`). It
 * keeps to the agreement in what a screen must be able to rely on: a person's
 * action only sealed, the same `ask` answered the same and done once, a work
 * moved on by every read of it.
 */

type Rec = Record<string, unknown>;
/** `status` 0: no answer at all (the connection was lost). */
export interface HandoverReply { status: number; body: unknown }
export interface HandoverRequest {
    method: string;
    /** After the token, without a query ("handover/preview"). */
    path: string;
    query?: URLSearchParams;
    body?: unknown;
    /** It came inside `POST device/x`. */
    sealed: boolean;
}

export interface HandoverFake {
    features: string[];
    /** `/status.handover` (the part `handover` of the light status). */
    status: Rec;
    /** What a route answers instead (`GET handover/preview`, `POST device/handover/hand`), until it is taken away. */
    replies: Record<string, HandoverReply>;
    /** The requests as they came. */
    asked: { route: string; query: string; body: unknown; sealed: boolean }[];
    /** The actions done, each `ask` once. */
    done: { action: string; body: Rec }[];
    /** The files put aside: what `GET handover/files/<sha>` says of each. */
    files: Record<string, unknown>;
    /** What a file put aside is: a result by default (A3), a task for its recipient (A2). */
    fileAs?: 'task' | 'result';
    /** Tasks handed over and their handover: a preview of one is refused without `again`. */
    handed: Record<string, string>;
    /** The done `ask`s with what was asked; a refusal is not remembered. */
    answers: Map<string, { body: string; reply: HandoverReply }>;
    jobs: Map<string, { step: number; end: Rec }>;
    /** Results taken over: how `GET handover/results/<r>` stands and what is written (none of them: `none`). */
    results: Map<string, Rec>;
    /** Requests that get no answer (their route), each once: the work is done all the same with `done`. */
    lost: { route: string; done: boolean }[];
    /** The tasks of each file of several handed over here (`group`): a part of them can be taken back. */
    groups: Record<string, string[]>;
    /** One task asked about alone is answered from `previewMany` too, as itself. */
    byTask?: boolean;
    samples: Rec;
}

const ACTIONS = ['hand', 'again', 'take-back', 'hand-again', 'snooze', 'reveal', 'open', 'return', 'accept', 'undo'];
const rec = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? v as Rec : {});

/** `samples`: the content of `fixtures/task-handover.json`. */
export function handoverFake(samples: unknown, over: Partial<HandoverFake> = {}): HandoverFake {
    const s = structuredClone(samples) as Rec;
    return {
        features: [...s.features as string[]], status: rec(rec(s.status).handover), replies: {}, asked: [], done: [], files: {}, handed: {}, answers: new Map(), jobs: new Map(), results: new Map(), lost: [], groups: {}, samples: s, ...over,
    };
}

const ok = (body: unknown, status = 200): HandoverReply => ({ status, body });
const no = (status: number, code: string, more: Rec = {}): HandoverReply => ({ status, body: { error: code, code, ...more } });

/** What would leave of several tasks: those asked for, by the sample's own list (`previewMany.tasks`), with the people they name. */
function previewOfMany(f: HandoverFake, ids: readonly string[] | null): Rec {
    const all = rec(f.samples.previewMany);
    const tasks = (all.tasks as Rec[]).filter(t => !ids || ids.includes(t.id as string));
    const named = new Set(tasks.flatMap(t => t.about as string[] | undefined ?? []));
    return { ...all, tasks, about: (all.about as Rec[]).filter(p => named.has(p.id as string)) };
}

function act(f: HandoverFake, action: string, body: Rec): HandoverReply {
    const s = f.samples;
    const job = (end: Rec): HandoverReply => {
        const id = `ho-${String(f.jobs.size + 1).padStart(16, '0')}`;
        f.jobs.set(id, { step: 0, end: { ...end, id } });
        return ok({ job: id }, 202);
    };
    switch (action) {
        case 'hand':
        case 'again': {
            // One of them is not to be handed over any more: nothing is made, what it is now is said.
            const tasks = body.tasks as string[];
            const now = previewOfMany(f, tasks);
            if (tasks.length > 1 && (now.tasks as Rec[]).some(t => t.can !== true && t.code !== 'task.hand-living')) return no(409, 'handover.moved', { params: { preview: now } });
            return job({ ...rec(s.job), tasks, ...(tasks.length > 1 ? { whatOut: undefined, file: { ...rec(rec(s.job).file), name: s.previewMany && rec(s.previewMany).fileName } } : {}) });
        }
        case 'return':
            // Something else would go than the person saw: nothing is made, what it is now is said.
            if (body.state && body.state !== rec(s.returnPreview).state) return no(409, 'handover.moved', { params: { preview: s.returnPreview } });
            return job({ ...rec(s.job), kind: 'return', handover: undefined, whatOut: undefined, result: '5a7e11c2-63b9-4d0e-a5f8-17c4e29b6d30', tasks: (body.tasks as Rec[]).map(t => t.id) });
        case 'open': return job(rec(s.jobOpen));
        case 'reveal': return ok({ shown: true });
        case 'snooze': return ok(s.snooze);
        case 'take-back': {
            const all = f.groups[String(body.handover)];
            if (!all) return ok(s.takeBack);
            const back = (body.tasks as string[] | undefined) ?? all;
            f.groups[String(body.handover)] = all.filter(t => !back.includes(t));
            return ok({ tasks: back.map(id => ({ id, state: 'open' })), head: '77d0a1be', undo: false });
        }
        case 'hand-again': return ok({ task: { id: 'T0042', state: 'waiting' }, head: '88e1b2cf' });
        case 'accept': return body.base === rec(s.plan).base ? taken(f, body) : no(409, 'result.moved', { plan: s.plan });
        default: {
            const r = f.results.get(String(body.result));
            if (r) f.results.set(String(body.result), { ...r, state: 'undone', undo: false });
            return ok(s.undone);
        }
    }
}

/** What was taken is written and counted; the plan read after it holds only what is left. */
function taken(f: HandoverFake, body: Rec): HandoverReply {
    const s = f.samples;
    const plan = rec(s.plan);
    const counts = rec(plan.counts) as Record<string, number>;
    const same = rec(body.same);
    const take = (body.take as string[] | undefined) ?? (plan.changes as Rec[]).map(c => c.key as string);
    const joined = Object.values(same).filter(v => v === 'same').length;
    const written = { new: (counts.new ?? 0) + (counts.same ?? 0) - joined, changes: take.length, conflicts: counts.conflicts ?? 0, scans: 1 };
    const id = String(rec(plan.result).id);
    const accepted = { ...rec(s.accepted), result: id, written };
    f.results.set(id, { result: id, state: 'accepted', at: '2026-12-27T10:20:00Z', written, left: 0, undo: true, decisions: [] });
    s.plan = {
        ...plan, base: `${String(plan.base)}2`, again: { at: '2026-12-27T10:20:00Z' }, new: [], changes: [], same: [], conflicts: [], leads: [], notes: [],
        counts: { new: 0, changes: 0, same: 0, conflicts: 0, leads: 0, notes: 0 },
    };
    return ok(accepted);
}

/** A file put aside: the sample of its kind; a task not opened here yet. */
function fileOf(f: HandoverFake, id: string): Rec {
    if (f.fileAs !== 'task') return { ...rec(f.samples.fileResult), file: id };
    const { opened: _opened, ...task } = rec(f.samples.file);
    return { ...task, file: id };
}

function jobNow(j: { step: number; end: Rec }): Rec {
    const { file: _file, research: _research, handover: _handover, ...head } = j.end;
    if (j.step === 0) return { ...head, state: 'running', phase: 'reading' };
    if (j.step === 1) return { ...head, state: 'running', phase: 'scans', done: 3, total: 5 };
    return j.end;
}

/** The answer to one request, or null: not of the handover (or this research does not have it). */
export function answerHandover(f: HandoverFake, r: HandoverRequest): HandoverReply | null {
    const undo = /^tasks\/T\d+\/undo$/.test(r.path) && r.method === 'GET';
    if (!undo && !/^(device\/)?handover(\/|$)/.test(r.path)) return null;
    if (!f.features.includes('task.handover')) return null;
    const route = `${r.method} ${r.path}`;
    f.asked.push({ route, query: r.query?.toString() ?? '', body: r.body, sealed: r.sealed });
    const s = f.samples;
    const body = rec(r.body);
    const p = r.path.replace(/^device\//, '').split('/').slice(1);
    // A person's action: only sealed, whatever else is wrong with it.
    if (r.path.startsWith('device/') || (r.method === 'POST' && p.length === 1 && ACTIONS.includes(p[0]!))) {
        if (!r.sealed || !r.path.startsWith('device/')) return no(403, 'handover.person', { pair: 'device/here' });
        const said = f.replies[route];
        if (said) return said;
        if (r.method !== 'POST' || !ACTIONS.includes(p[0]!) || typeof body.ask !== 'string') return no(400, 'handover.body');
        const before = f.answers.get(body.ask);
        if (before) return before.body === JSON.stringify(body) ? before.reply : no(400, 'handover.body');
        const at = f.lost.findIndex(l => l.route === route);
        const lost = at < 0 ? null : f.lost.splice(at, 1)[0]!;
        if (lost && !lost.done) return { status: 0, body: null };
        const reply = act(f, p[0]!, body);
        if (reply.status < 300) {
            f.answers.set(body.ask, { body: JSON.stringify(body), reply });
            f.done.push({ action: p[0]!, body });
            // The status names the work the page never heard of.
            const id = lost && rec(reply.body).job as string | undefined;
            const j = id ? f.jobs.get(id) : undefined;
            if (j) f.status = { ...f.status, jobs: [...(f.status.jobs as Rec[] | undefined ?? []), { id, kind: j.end.kind, tasks: j.end.tasks, state: 'running', phase: 'reading' }] };
        }
        return lost ? { status: 0, body: null } : reply;
    }
    const said = f.replies[route];
    if (said) return said;
    if (undo) return ok(s.undoPreview);
    const at = `${r.method} ${p.map((x, i) => (i === 1 && ['jobs', 'files', 'results'].includes(p[0]!) ? '*' : x)).join('/')}`;
    const id = p[1] ?? '';
    switch (at) {
        case 'GET preview': {
            const many = r.query?.has('tasks') || r.query?.has('line');
            const task = r.query?.get('task') ?? '';
            const seq = r.query?.has('seq') ? { seq: Number(r.query.get('seq')) } : {};
            if (f.handed[task] && r.query?.get('again') !== f.handed[task]) {
                return ok({ ...seq, task: { id: task, what: '' }, for: r.query?.get('to'), can: false, code: 'task.handed', params: { task } });
            }
            if (f.byTask && !many) {
                const all = previewOfMany(f, [task]);
                const one = rec((all.tasks as Rec[])[0]);
                return ok({ ...all, tasks: undefined, shared: undefined, task: { id: task, what: one.what }, can: one.can, code: one.code, for: r.query?.get('to'), ...seq });
            }
            return ok({ ...(many ? previewOfMany(f, r.query?.get('tasks')?.split(',') ?? null) : rec(s.preview)), for: r.query?.get('to'), ...seq });
        }
        case 'GET texts': return ok(s.texts);
        case 'POST texts-read': return ok({ unread: Math.max(0, 1 - (body.keys as unknown[]).length) });
        case 'GET jobs/*': {
            const j = f.jobs.get(id);
            if (!j) return no(404, 'handover.none');
            const now = jobNow(j);
            j.step++;
            return ok(now);
        }
        case 'POST jobs/*/cancel': {
            const j = f.jobs.get(id);
            if (!j) return no(404, 'handover.none');
            if (j.step > 2) return no(409, 'handover.too-late');
            j.end = { id, kind: j.end.kind, tasks: j.end.tasks, state: 'cancelled' };
            j.step = 3;
            return ok(j.end);
        }
        case 'PUT files/*': {
            const again = id in f.files;
            f.files[id] ??= fileOf(f, id);
            return ok({ file: id, bytes: rec(f.files[id]).bytes }, again ? 200 : 201);
        }
        case 'GET return/preview': return ok(s.returnPreview);
        case 'GET results/*': return ok(f.results.get(id) ?? { result: id, state: 'none', decisions: [] });
        case 'POST decide': return body.decide === 'human' ? ok(s.decide) : { status: 403, body: s.decideLink };
    }
    if (p[0] === 'files' && !(id in f.files)) return no(404, 'handover.file-gone');
    switch (at) {
        case 'GET files/*': return ok(f.files[id]);
        case 'GET files/*/plan': return ok(s.plan);
        case 'GET files/*/plan/new': return ok(s.planMore);
        case 'GET files/*/review': return ok(s.review);
        case 'POST files/*/review': return ok({ state: 'queued', auto: false, done: 0, total: 7 }, 202);
        case 'POST files/*/review/stop': return ok({ state: 'stopped', done: 3, total: 7 });
    }
    return no(404, 'route.unknown');
}
