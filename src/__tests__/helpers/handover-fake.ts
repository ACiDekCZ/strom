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
    /** Several tasks of one file on their way: given to the bridges of both sides, it is one handover. */
    way?: HandoverWay;
    /** One task asked about alone is answered from `previewMany` too, as itself. */
    byTask?: boolean;
    /** The agent's look at a result; null: none was asked for. */
    review: FakeReview | null;
    /** It stays where it is (its progress and stopping are looked at). */
    reviewHold?: boolean;
    /** How it fails after the first item (`{ code, params }`). */
    reviewFails?: Rec;
    /** The agent looks at another result just now (its file): nothing begins here (`review-other-running-409`). */
    reviewOther?: string;
    /** The agent answers nothing of any item (`review-no-answer`). */
    reviewSilent?: boolean;
    /** A person decides this result after all, though the setting says the agent (`decide-not-chosen-409`, `decide-undone-409`). */
    decideHuman?: boolean;
    /** `decide.app` (K3.12): the agent taken with `confirmed: true`. */
    decideApp?: boolean;
    /** The setting goes back to a person after the first item (`decide-off`). */
    decideOff?: boolean;
    /** The items that changed in the research since: their proposals do not hold. */
    fallen: string[];
    /** No agent on that computer. */
    noAgent?: boolean;
    /** After the agent's write: the plan with only what is left, the whole one (an undo gives it back), the item that waits. */
    rest?: Rec;
    whole?: unknown;
    restAsk?: Rec;
    /** The research's tree, in the link that confirms the agent. */
    tree?: string;
    samples: Rec;
}

/** Several tasks handed over in one file: what went back in which result, and what of it was accepted. */
export interface HandoverWay {
    tasks: { id: string; what: string; done: boolean; working?: boolean; /** Worked on and left unfinished: the research says `working` of it too, `from.working` false. */ begun?: boolean; left?: string }[];
    results: { n: number; tasks: { id: string; done: boolean; left?: string }[] }[];
    /** The results accepted, and not undone. */
    accepted: number[];
}

export const wayResult = (n: number): string => `51aa7c3e-08d2-4f6b-9b17-${String(n).padStart(12, '0')}`;

/** The result a task went back in last. */
const backIn = (w: HandoverWay, id: string): HandoverWay['results'][number] | undefined => w.results.filter(r => r.tasks.some(t => t.id === id)).slice(-1)[0];

/** `status.handover` at the recipient, by what went back so far. */
export function wayAtRecipient(w: HandoverWay, over: Rec = {}): Rec {
    const last = w.results.slice(-1)[0];
    return {
        handed: [], jobs: [],
        from: {
            name: 'Vzorní', since: '2026-12-24', task: { id: w.tasks[0]!.id, what: w.tasks[0]!.what }, archives: 2, started: true, working: w.tasks.some(t => t.working),
            found: { sources: 2, facts: 0, searches: 0 }, changedSince: false, ...(last ? { returned: { n: last.n, at: '2026-12-26T18:04:00Z' } } : {}),
            tasks: w.tasks.map(t => {
                const back = backIn(w, t.id);
                return {
                    id: t.id, what: t.what, state: back ? 'returned' : t.working || t.begun ? 'working' : t.done ? 'done' : 'open',
                    ...(back ? { returnedIn: { n: back.n, at: '2026-12-26T18:04:00Z', finished: back.tasks.find(x => x.id === t.id)!.done } } : {}),
                };
            }),
            ...over,
        },
    };
}

/** What the picked tasks would bring: one source each. */
function wayPreview(f: HandoverFake, w: HandoverWay, ids: readonly string[]): Rec {
    const s = rec(f.samples.returnPreview);
    const picked = w.tasks.filter(t => ids.includes(t.id));
    const last = w.results.slice(-1)[0];
    return {
        ...s, n: w.results.length + 1, prev: last ? { n: last.n, at: '2026-12-26T18:04:00Z' } : null, sincePrev: last ? { sources: picked.length } : undefined, nothing: false, summary: '',
        state: `state-${w.results.length + 1}-${ids.join('-')}`, counts: { sources: picked.length + (last ? last.tasks.length : 0), scans: 1 },
        done: picked.every(t => t.done), left: null, tasks: picked.map(t => ({ id: t.id, n: 1, done: t.done, left: t.left ?? '-', summary: `Shrnutí úkolu ${t.id}` })),
        waits: w.tasks.filter(t => !ids.includes(t.id) && !backIn(w, t.id)).map(t => ({ id: t.id, done: false })),
        examples: picked.map(t => ({ kind: 'source', id: `S${t.id.slice(1)}`, title: `Zdroj k úkolu ${t.id}` })),
    };
}

/** The plan of the last result: what each task brings and what they share; only what was not accepted before. */
function wayPlan(f: HandoverFake, w: HandoverWay): Rec {
    if (f.rest) return f.rest;
    const s = rec(f.samples.plan);
    const r = w.results.slice(-1)[0]!;
    const again = w.accepted.includes(r.n);
    const before = w.accepted.filter(n => n < r.n).slice(-1)[0];
    const told = standsAfter(w, r.n - 1);
    const now = standsAfter(w, r.n);
    const of = (t: { id: string }): string[] => [t.id];
    const items = again ? [] : r.tasks;
    const [change] = s.changes as Rec[];
    const [same] = s.same as Rec[];
    const [note] = s.notes as Rec[];
    const fresh = items.map(t => ({ key: `aaaa0000${t.id.slice(1)}`, kind: 'source', title: `Zdroj k úkolu ${t.id}`, tasks: of(t) }));
    const all = items.map(t => t.id);
    const shared = items.length > 1;
    const plan = {
        new: [...fresh, ...(shared ? [{ key: 'aaaa00009999', kind: 'source', title: 'Matrika Lhotka 1841–1850', tasks: all }] : [])],
        changes: items.map((t, i) => ({ ...change, n: i + 1, key: `cccc0000${t.id.slice(1)}`, tasks: of(t) })),
        same: shared ? [{ ...same, tasks: all }] : [], conflicts: [], leads: [], notes: items.slice(0, 1).map(t => ({ ...note, tasks: of(t) })),
    };
    return {
        ...s, ...plan, base: `base-${r.n}-${w.accepted.join('-')}`, result: { ...rec(s.result), id: wayResult(r.n), n: r.n, done: r.tasks.every(t => t.done) },
        // A later result carries also those accepted before; one of them returned once more is not `told`.
        tasks: w.tasks.filter(t => r.tasks.some(x => x.id === t.id) || told.has(t.id)).map(t => {
            const back = r.tasks.find(x => x.id === t.id);
            return {
                id: t.id, what: t.what, state: now.get(t.id) ?? 'handed', done: back?.done ?? told.get(t.id) === 'done', ...(told.has(t.id) && !back ? { told: true } : {}),
            };
        }),
        counts: { new: plan.new.length, changes: plan.changes.length, same: plan.same.length, conflicts: 0, leads: 0, notes: plan.notes.length },
        again: again ? { at: '2026-12-27T10:20:00Z' } : null, before: before ? { n: before, at: '2026-12-26T18:04:00Z', notTaken: 0 } : null,
    };
}

/** How the tasks stand at the sender after the accepted results up to the `n`th; one not there is still handed over. */
const standsAfter = (w: HandoverWay, n: number): Map<string, 'done' | 'open'> =>
    new Map(w.results.filter(r => r.n <= n && w.accepted.includes(r.n)).flatMap(r => r.tasks.map(t => [t.id, t.done ? 'done' : 'open'] as const)));
/** The tasks a result holds: its own and those accepted before it. */
const heldBy = (w: HandoverWay, n: number): string[] => {
    const r = w.results.find(x => x.n === n)!;
    const told = standsAfter(w, n - 1);
    return w.tasks.map(t => t.id).filter(id => told.has(id) || r.tasks.some(t => t.id === id));
};

const ACTIONS = ['hand', 'again', 'take-back', 'hand-again', 'snooze', 'reveal', 'open', 'return', 'accept', 'undo'];
const rec = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? v as Rec : {});

/** `samples`: the content of `fixtures/task-handover.json`. */
export function handoverFake(samples: unknown, over: Partial<HandoverFake> = {}): HandoverFake {
    const s = structuredClone(samples) as Rec;
    return {
        features: [...s.features as string[]], status: rec(rec(s.status).handover), replies: {}, asked: [], done: [], files: {}, handed: {}, answers: new Map(), jobs: new Map(), results: new Map(), lost: [], groups: {}, review: null, fallen: [], samples: s, ...over,
    };
}

const ok = (body: unknown, status = 200): HandoverReply => ({ status, body });
const no = (status: number, code: string, more: Rec = {}): HandoverReply => ({ status, body: { error: code, code, ...more } });

/** What would leave of several tasks: those asked for, by the sample's own list (`previewMany.tasks`), with the people they name. */
function previewOfMany(f: HandoverFake, ids: readonly string[] | null): Rec {
    const all = rec(f.samples.previewMany);
    const tasks = (all.tasks as Rec[]).filter(t => !ids || ids.includes(t.id as string));
    const named = new Set(tasks.flatMap(t => t.about as string[] | undefined ?? []));
    const none = !tasks.some(t => t.can === true || t.code === 'task.hand-living');
    return { ...all, tasks, about: (all.about as Rec[]).filter(p => named.has(p.id as string)), ...(none ? { can: false, code: 'task.hand-none', params: { n: String(tasks.length) } } : {}) };
}

/** How each of several left in the file: with the living only bare, so never the queue's own name of one about them. */
function whatOutsOf(preview: Rec, tasks: readonly string[]): Rec {
    const whatOuts = (preview.tasks as Rec[]).filter(t => tasks.includes(t.id as string)).map(t => ({ id: t.id, whatOut: t.whatOut ?? `${String(t.what)} (as sent)` }));
    return { whatOut: whatOuts[0]?.whatOut, whatOuts };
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
            return job({ ...rec(s.job), tasks, ...(tasks.length > 1 ? { ...whatOutsOf(now, tasks), file: { ...rec(rec(s.job).file), name: s.previewMany && rec(s.previewMany).fileName } } : {}) });
        }
        case 'return':
            // Something else would go than the person saw: nothing is made, what it is now is said.
            if (f.way) {
                const tasks = body.tasks as HandoverWay['results'][number]['tasks'];
                const now = wayPreview(f, f.way, tasks.map(t => t.id));
                if (body.state !== now.state) return no(409, 'handover.moved', { params: { preview: now } });
                f.way.results.push({ n: now.n as number, tasks });
                f.status = wayAtRecipient(f.way);
                return job({ ...rec(s.job), kind: 'return', handover: undefined, whatOut: undefined, result: wayResult(now.n as number), tasks: tasks.map(t => t.id) });
            }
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
        case 'accept': {
            // Only a detail can be left out by itself; a record named so is refused, as the research does.
            if (((body.skip as string[] | undefined) ?? []).some(k => ((rec(s.plan).new as Rec[] | undefined) ?? []).some(n => n.key === k && n.kind !== 'fact'))) return no(400, 'handover.body', { params: { field: 'skip' } });
            if (f.review?.auto && ['queued', 'running'].includes(f.review.state)) return no(409, 'review.running');
            if (body.auto === true) {
                if (f.noAgent) return no(409, 'review.no-agent');
                if (f.decideHuman) return no(409, 'handover.decide-human');
                const said = reviewAsked(f, { base: body.base });
                if (said.status === 202) f.review!.auto = body.own ? 'own' : 'other';
                return said.status === 202 ? ok({ ...rec(said.body), auto: true }, 202) : said;
            }
            if (!f.way) return body.base === rec(s.plan).base ? taken(f, body) : no(409, 'result.moved', { plan: s.plan });
            const plan = wayPlan(f, f.way);
            if (body.base !== plan.base) return no(409, 'result.moved', { plan });
            const r = f.way.results.slice(-1)[0]!;
            const written = { new: (plan.new as Rec[]).length - ((body.skip as string[] | undefined)?.length ?? 0) + (plan.same as Rec[]).filter(x => rec(body.same)[x.key as string] !== 'same').length, changes: (body.take as string[]).length };
            f.way.accepted.push(r.n);
            const stand = standsAfter(f.way, r.n);
            const stands = heldBy(f.way, r.n).map(id => ({ id, state: stand.get(id)! }));
            f.results.set(wayResult(r.n), { result: wayResult(r.n), state: 'accepted', tasks: stands, at: '2026-12-27T10:20:00Z', written, left: 0, undo: true, decisions: [] });
            return ok({ ...rec(s.accepted), result: wayResult(r.n), written, tasks: stands });
        }
        default: {
            const r = f.results.get(String(body.result));
            if (f.whole) {
                f.samples.plan = f.whole;
                f.whole = f.rest = f.restAsk = undefined;
            }
            if (r) f.results.set(String(body.result), { ...r, state: 'undone', undo: false });
            const n = f.way?.accepted.find(x => wayResult(x) === body.result);
            if (f.way && n) {
                f.way.accepted = f.way.accepted.filter(x => x !== n);
                const stand = standsAfter(f.way, n);
                const tasks = heldBy(f.way, n).map(id => ({ id, state: stand.get(id) ?? 'handed' }));
                if (r) f.results.set(String(body.result), { ...r, state: 'undone', undo: false, tasks });
                // `tasks` of the numbers: those it had added to the queue, none here.
                return ok({ undone: { back: 1, out: 3, tasks: 0 }, tasks, head: 'a90b11c2' });
            }
            return ok(s.undone);
        }
    }
}

/** The agent's look (§2.10): each reading goes one step on (unless held); the proposals of the items reached. */
export interface FakeReview {
    state: string;
    done: number;
    total: number;
    base: string;
    /** Only these are looked at again. */
    items: string[] | null;
    /** The proposals there were before it. */
    before: Rec[];
    /** The research decides by it (§2.11): it writes once it is done. */
    auto?: 'own' | 'other';
    written?: Rec;
    left?: Rec[];
}

const reviewOf = (f: HandoverFake): Rec[] => (rec(f.samples.review).proposals as Rec[]);

function reviewAsked(f: HandoverFake, body: Rec): HandoverReply {
    const plan = f.way ? wayPlan(f, f.way) : rec(f.samples.plan);
    if (body.base !== plan.base) return no(409, 'result.moved', { plan });
    if (f.reviewOther) return no(409, 'review.running', { file: f.reviewOther });
    if (f.review && ['queued', 'running'].includes(f.review.state)) return no(409, 'review.running');
    const items = (body.items as string[] | undefined) ?? null;
    const before = f.review ? (reviewShown(f, f.review).filter(p => !items?.includes(p.key as string))) : [];
    f.fallen = f.fallen.filter(k => items && !items.includes(k));
    f.review = { state: 'queued', done: 0, total: items?.length ?? reviewOf(f).length, base: String(plan.base), items, before: items ? before : [] };
    return ok({ state: 'queued', auto: false, done: 0, total: f.review.total }, 202);
}

function reviewShown(f: HandoverFake, r: FakeReview): Rec[] {
    const mine = reviewOf(f).filter(p => !r.items || r.items.includes(p.key as string)).slice(0, r.done);
    return [...r.before, ...mine].map(p => (f.fallen.includes(p.key as string) ? { ...p, valid: false, why: 'research' } : p));
}

function reviewNow(f: HandoverFake): Rec {
    const r = f.review;
    if (!r) return { state: 'idle', auto: false, done: 0, total: 0, proposals: [], skipped: [] };
    const step = !f.reviewHold && (r.state === 'queued' || r.state === 'running');
    if (step && r.state === 'queued') r.state = 'running';
    else if (step && r.done < r.total && !f.reviewSilent) r.done++;
    if (step && f.reviewFails && r.done >= 1) r.state = 'failed';
    else if (step && f.decideOff && r.auto && r.done >= 1) r.state = 'stopped';
    else if (step && (r.done >= r.total || f.reviewSilent)) r.state = 'done';
    if (step && r.auto && r.state === 'done') autoWrite(f, r);
    else if (step && r.auto === 'own' && r.state === 'failed') plainWrite(f);
    const over = !['queued', 'running'].includes(r.state);
    const shown = reviewShown(f, r);
    const silent = over ? reviewOf(f).map(p => p.key as string).filter(k => !shown.some(p => p.key === k) && (!r.items || r.items.includes(k))) : [];
    const why = r.state === 'done' ? 'noAnswer' : r.state === 'stopped' ? 'stopped' : f.reviewFails?.code === 'review.limit' ? 'limit' : 'failed';
    return {
        state: r.state, auto: !!r.auto, done: r.done, total: r.total, base: r.base, agent: 'claude', proposals: shown, skipped: silent, why: Object.fromEntries(silent.map(k => [k, why])),
        ...(r.state === 'failed' ? f.reviewFails : {}), ...(r.state === 'stopped' && f.decideOff ? { code: 'handover.decide-human' } : {}), ...(r.written ? { written: r.written, left: r.left } : {}),
    };
}

/** One's own computer without the agent: what the research writes by itself. */
function plainWrite(f: HandoverFake): void {
    if (f.way) act(f, 'accept', { base: wayPlan(f, f.way).base, own: true, take: [] });
    else taken(f, { own: true, take: [] });
}

/** The research writes what the agent is sure of; the plan then holds only what is left to a person, with why. */
function autoWrite(f: HandoverFake, r: FakeReview): void {
    const s = f.samples;
    const plan = f.way ? wayPlan(f, f.way) : rec(s.plan);
    const said = new Map(reviewShown(f, r).map(p => [p.key as string, p]));
    const left: Rec[] = [];
    const decisions: Rec[] = [];
    let added = 0;
    let changed = 0;
    const decide = (i: Rec, p: Rec | undefined, choice: string): void => {
        decisions.push({ title: i.title ?? (String(i.field).startsWith('birth') ? 'Narození' : String(i.field ?? 'Osoba')), ...(i.person ?? i.tree ? { person: i.person ?? i.tree } : {}), choice, agentChoice: choice, by: 'agent', ...(p ? { reason: p.reason, source: p.source } : {}) });
    };
    const keep = { new: [] as Rec[], changes: [] as Rec[], same: [] as Rec[] };
    const leave = (list: Rec[], i: Rec, why: string): void => { list.push(i); left.push({ key: i.key, why }); };
    for (const i of plan.new as Rec[]) {
        const p = said.get(i.key as string);
        if (p && (p.choice === 'skip' || p.match === false)) leave(keep.new, i, 'mismatch');
        else added++;
    }
    added += Math.max(0, ((plan.counts as Record<string, number>).new ?? 0) - (plan.new as Rec[]).length);
    for (const i of plan.changes as Rec[]) {
        const p = said.get(i.key as string);
        if (!p) leave(keep.changes, i, 'unreviewed');
        else if (p.valid !== true) leave(keep.changes, i, 'moved');
        else if (p.choice === 'later') leave(keep.changes, i, 'later');
        else { decide(i, p, p.choice as string); if (p.choice === 'take') changed++; }
    }
    for (const i of plan.same as Rec[]) {
        const p = said.get(i.key as string);
        if (!p) leave(keep.same, i, 'unreviewed');
        else if (p.choice === 'later') leave(keep.same, i, 'later');
        // Joining with another person's record is always a person's.
        else if (r.auto === 'other') leave(keep.same, i, 'person');
        else decide(i, p, p.choice as string);
        // A new person asked about stands among the new too, and is not said as left on its own.
        const who = rec(i.result);
        if (keep.same.includes(i)) keep.new.push({ key: `new:${String(i.key)}`.replace('new:', 'ee').slice(0, 12), kind: 'person', title: `${String(who.name)}${who.born ? ` (*${String(who.born)})` : ''}` });
    }
    const id = String(rec(plan.result).id);
    const written = { new: added, changes: changed, conflicts: (plan.conflicts as Rec[]).length };
    f.results.set(id, { result: id, state: 'accepted', at: '2026-12-27T10:20:00Z', written, left: left.length, undo: true, decisions });
    if (f.way) f.way.accepted.push(f.way.results.slice(-1)[0]!.n);
    f.rest = {
        ...plan, ...keep, base: `${String(plan.base)}a`, again: { at: '2026-12-27T10:20:00Z' }, conflicts: [], leads: [], notes: [],
        counts: { new: keep.new.length, changes: keep.changes.length, same: keep.same.length, conflicts: 0, leads: 0, notes: 0 },
    };
    f.whole = structuredClone(s.plan);
    s.plan = f.rest;
    if (left.length) f.restAsk = { id: `W-R-${id}`, kind: 'result-left', result: id, from: rec(plan.result).from, items: left.length };
    Object.assign(r, { state: 'written', written: { new: added, changes: changed, head: 'c51d0e77' }, left });
}

/** What was taken is written and counted; the plan read after it holds only what is left. */
function taken(f: HandoverFake, body: Rec): HandoverReply {
    const s = f.samples;
    const plan = rec(s.plan);
    const counts = rec(plan.counts) as Record<string, number>;
    const same = rec(body.same);
    const take = (body.take as string[] | undefined) ?? (plan.changes as Rec[]).map(c => c.key as string);
    const joined = Object.values(same).filter(v => v === 'same').length;
    const written = { new: (counts.new ?? 0) - ((body.skip as string[] | undefined)?.length ?? 0) + (counts.same ?? 0) - joined, changes: take.length, conflicts: counts.conflicts ?? 0, scans: 1 };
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
    if (f.fileAs !== 'task' && f.way) {
        const last = f.way.results.slice(-1)[0]!;
        return { ...rec(f.samples.fileResult), file: id, name: `Lhotka výsledek ${last.n} 2026-12-26.zip`, tasks: f.way.tasks.filter(t => last.tasks.some(x => x.id === t.id)).map(t => ({ id: t.id, what: t.what })) };
    }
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
    const last = f.way?.results.find(x => x.n === f.way!.accepted.slice(-1)[0]);
    if (undo && last) {
        return ok({
            ...rec(s.undoPreview), task: r.path.split('/')[1], can: true, reasonCode: undefined, blocked: [],
            result: { id: wayResult(last.n), seq: last.n, from: 'Karel Ukázkový', handed: true }, counts: { back: 1, out: 3, tasks: 0 }, tasks: heldBy(f.way!, last.n),
        });
    }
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
        case 'GET return/preview': return ok(f.way ? wayPreview(f, f.way, r.query?.get('tasks')?.split(',') ?? f.way.tasks.map(t => t.id)) : s.returnPreview);
        case 'GET results/*': return ok(f.results.get(id) ?? { result: id, state: 'none', decisions: [] });
        case 'POST decide': {
            // The person at once; the agent confirmed in the app (`decide.app`) or in the terminal.
            if ('confirmed' in body && !f.decideApp) return no(400, 'handover.invalid');
            const agent = body.decide === 'agent' && body.confirmed === true;
            if (body.decide !== 'human' && !agent) return { status: 403, body: { ...rec(s.decideLink), link: String(rec(s.decideLink).link).replace(/tree=[^&]*/, f.tree ? `tree=${f.tree}` : '$&').replace(/source=\w+/, `source=${String(body.source)}`) } };
            const decide = { own: 'human', other: 'human', ...rec(f.status.decide), [String(body.source)]: agent ? 'agent' : 'human' };
            f.status = { ...f.status, decide };
            return ok({ decide });
        }
    }
    if (p[0] === 'files' && !(id in f.files)) return no(404, 'handover.file-gone');
    switch (at) {
        case 'GET files/*': return ok(f.files[id]);
        case 'GET files/*/plan': return ok(f.way ? wayPlan(f, f.way) : s.plan);
        case 'GET files/*/plan/new': return ok(s.planMore);
        case 'GET files/*/review': return ok(reviewNow(f));
        case 'POST files/*/review': return reviewAsked(f, body);
        case 'POST files/*/review/stop':
            if (f.review && ['queued', 'running'].includes(f.review.state)) {
                f.review.state = 'stopped';
                if (f.review.auto === 'own') plainWrite(f);
            }
            return ok({ state: 'stopped', done: f.review?.done ?? 0, total: f.review?.total ?? 0 });
    }
    return no(404, 'route.unknown');
}
