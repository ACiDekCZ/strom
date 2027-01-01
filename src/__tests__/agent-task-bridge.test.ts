/**
 * A task for the agent (spec 173 U4): the bridge's answers read defensively, the instruction cut without tearing a
 * character apart, a file's tag, the queue's instruction and the routes asked. Invented tasks only.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import {
    agentTaskBlockedOf, agentTaskChangeCount, agentTaskErrorOf, agentTaskInstructionText, agentTaskTagState, createAgentTask,
    latestMaterialTask, listAgentTasks, parseAgentTask, parseAgentTaskChanges, parseAgentTaskUndoPreview, parseMaterialAgentTasks,
    undoAgentTask,
} from '../agent-task-bridge.js';
import { deviceAllows, sanitizeQueue, sanitizeQueueInstruction, TASK_INSTRUCTION_MAX } from '../research-link.js';
import { queuePageQuery } from '../research-queue-pages.js';
import { parseMaterialFile } from '../materials.js';

const BASE = 'http://127.0.0.1:7777/abc123';

const task = {
    id: 'T0912', taskKind: 'instruction', text: 'Doplnit osoby z kresby',
    instruction: { text: 'Doplnit osoby z kresby\nděti Ilsy Quellmayerové', materials: ['I0003', 'I0007'], from: 'app', at: '2026-12-06T09:00:00Z', by: 'app' },
    materials: [{ id: 'I0003', title: 'Kresba rodu' }, { id: 'I0007', gone: true }, { id: 'I0003' }, { id: 'X1' }],
    from: 'app', created: '2026-12-06T09:00:00Z', state: 'done', at: '2026-12-06T10:00:00Z', pos: 2,
    undone: { at: '2026-12-06T11:00:00Z', head: '3f2a9c1e5b7d' }, result: 'Přidány 3 osoby.', sessions: ['N0042', 'bad'],
};

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('a task for the agent as the research says it', () => {
    it('is read with its materials once each, its undo and sessions', () => {
        const t = parseAgentTask(task)!;
        expect(t.id).toBe('T0912');
        expect(t.state).toBe('done');
        expect(t.instruction.text).toBe('Doplnit osoby z kresby\nděti Ilsy Quellmayerové');
        expect(t.instruction.from).toBe('app');
        expect(t.materials).toEqual([{ id: 'I0003', title: 'Kresba rodu' }, { id: 'I0007', gone: true }]);
        expect(t.undone).toEqual({ at: '2026-12-06T11:00:00Z', head: '3f2a9c1e5b7d' });
        expect(t.sessions).toEqual(['N0042']);
        expect(t.pos).toBe(2);
    });

    it('needs an id and an instruction; an unknown state is open', () => {
        expect(parseAgentTask({ ...task, id: 'X' })).toBeNull();
        expect(parseAgentTask({ ...task, instruction: null })).toBeNull();
        expect(parseAgentTask({ ...task, state: 'weird' })!.state).toBe('open');
    });

    it('is read again unchanged from its own record (the overview window\'s snapshot, spec 173 U4 §9)', () => {
        const t = parseAgentTask(task)!;
        expect(parseAgentTask(structuredClone(t))).toEqual(t);
    });

    it('is read in the bridge\'s own shape: the instruction as text, its files, where and when beside it (1206 finding 1)', () => {
        // As `instructionView` of the research's bridge says it in GET /tasks, GET /tasks/<T…> and POST /tasks.
        const real = {
            id: 'T0913', taskKind: 'instruction', text: 'Doplnit osoby z kresby',
            instruction: 'Doplnit osoby z kresby\nděti Ilsy Quellmayerové',
            materials: [{ id: 'I0003', title: 'Kresba rodu' }, { id: 'I0007', gone: true }],
            from: 'cli', created: '2026-12-06T09:00:00Z', state: 'open', at: '2026-12-06T09:00:00Z', pos: 1, sessions: [],
        };
        const t = parseAgentTask(real)!;
        expect(t).not.toBeNull();
        expect(t.instruction).toEqual({ text: 'Doplnit osoby z kresby\nděti Ilsy Quellmayerové', materials: ['I0003', 'I0007'], from: 'cli', at: '2026-12-06T09:00:00Z' });
        expect(t.materials).toEqual([{ id: 'I0003', title: 'Kresba rodu' }, { id: 'I0007', gone: true }]);
        expect(t.created).toBe('2026-12-06T09:00:00Z');
        expect(t.pos).toBe(1);
        // An empty instruction is none, whatever its shape.
        expect(parseAgentTask({ ...real, instruction: '  ' })).toBeNull();
        // And again from its own record (the overview window's snapshot).
        expect(parseAgentTask(structuredClone(t))).toEqual(t);
    });

    it('reads the answer of POST /tasks and the list of GET /tasks in the bridge\'s own shape', async () => {
        const real = { id: 'T0914', taskKind: 'instruction', text: 'Zpracovat', instruction: 'Zpracovat', materials: [{ id: 'I0001' }], from: 'app',
            created: '2026-12-06T09:00:00Z', state: 'open', at: '2026-12-06T09:00:00Z', sessions: [] };
        vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => new Response(JSON.stringify(init.method === 'GET'
            ? { tasks: [real] } : { task: real, pos: 2, working: false, head: 'abc1234', parent: 'abc1234' }), { status: 200 })));
        const made = await createAgentTask(BASE, { instruction: 'Zpracovat', materials: ['I0001'] });
        expect(made.ok && made.value.task.id).toBe('T0914');
        const list = await listAgentTasks(BASE);
        expect(list.ok && list.value.map(t => t.instruction.text)).toEqual(['Zpracovat']);
    });

    it('takes the instruction\'s ids when the answer lists no materials', () => {
        expect(parseAgentTask({ ...task, materials: undefined })!.materials).toEqual([{ id: 'I0003' }, { id: 'I0007' }]);
    });
});

describe('the instruction', () => {
    it('is NFC with plain line ends, its ends trimmed', () => {
        expect(agentTaskInstructionText('  José\r\nNovák\r ')).toBe('José\nNovák');
    });

    it('is cut at the limit without tearing an emoji apart, and cut + rest = the text', () => {
        for (const tail of ['😀', '👨‍👩‍👧', '漢字', 'é']) {
            for (let shift = 0; shift < 4; shift++) {
                // NFC first (e + combining acute is é), as the app sends it.
                const text = ('a'.repeat(TASK_INSTRUCTION_MAX - shift) + tail + 'b').normalize('NFC');
                const cut = agentTaskInstructionText(text);
                expect(cut.length).toBeLessThanOrEqual(TASK_INSTRUCTION_MAX);
                expect(text.startsWith(cut)).toBe(true);
                expect(cut + text.slice(cut.length)).toBe(text);
                // Never half of a surrogate pair at the end.
                const last = cut.charCodeAt(cut.length - 1);
                expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
                expect(sanitizeQueueInstruction({ text })!.text).toBe(cut);
            }
        }
    });

    it('in the queue: control characters out, materials as I… once, cli kept', () => {
        const q = sanitizeQueueInstruction({ text: 'Pokyn\u0007 s\u0000 textem', materials: ['I0001', 'I0001', 'P1', 7], from: 'cli', at: '2026-12-06T09:00:00Z' });
        expect(q).toEqual({ text: 'Pokyn s textem', materials: ['I0001'], from: 'cli', at: '2026-12-06T09:00:00Z' });
        expect(sanitizeQueueInstruction({ text: '   ' })).toBeNull();
        expect(sanitizeQueueInstruction('x')).toBeNull();
    });

    it('rides on a queued task', () => {
        const [item] = sanitizeQueue([{ id: 'T0912', text: 'Doplnit osoby', state: 'next', taskKind: 'instruction',
            instruction: { text: 'Doplnit osoby z kresby', materials: ['I0003'], from: 'app' } }]);
        expect(item.taskKind).toBe('instruction');
        expect(item.instruction).toEqual({ text: 'Doplnit osoby z kresby', materials: ['I0003'], from: 'app' });
    });

    it('is a kind of its own in a queue page only with task.instruction', () => {
        const without = queuePageQuery({ kind: 'instruction' }, 0, 50, ['queue.kind', 'queue.page']);
        expect(without.get('kind')).toBeNull();
        const withIt = queuePageQuery({ kind: 'instruction' }, 0, 50, ['queue.kind', 'queue.page', 'task.instruction']);
        expect(withIt.get('kind')).toBe('instruction');
        const other = queuePageQuery({ kind: 'other' }, 0, 50, ['queue.kind', 'queue.page', 'task.instruction']);
        expect(other.get('known')?.split(',')).toContain('instruction');
    });
});

describe('a file\'s tasks', () => {
    it('are read once each with a known state; the newest names the tag', () => {
        const tasks = parseMaterialAgentTasks([{ id: 'T0012', state: 'done', undone: true }, { id: 'T0009', state: 'doing' },
            { id: 'T0012', state: 'open' }, { id: 'T1', state: 'nope' }])!;
        expect(tasks).toEqual([{ id: 'T0012', state: 'done', undone: true }, { id: 'T0009', state: 'doing' }]);
        expect(latestMaterialTask(tasks)!.id).toBe('T0012');
        expect(parseMaterialAgentTasks([])).toBeUndefined();
        expect(latestMaterialTask(undefined)).toBeNull();
    });

    it('say undone before the state, and group the states', () => {
        expect(agentTaskTagState({ state: 'done', undone: true })).toBe('undone');
        expect(agentTaskTagState({ state: 'doing' })).toBe('running');
        expect(agentTaskTagState({ state: 'open' })).toBe('waiting');
        expect(agentTaskTagState({ state: 'waiting' })).toBe('waiting');
        expect(agentTaskTagState({ state: 'parked' })).toBe('set');
        expect(agentTaskTagState({ state: 'dropped' })).toBe('dropped');
    });

    it('come with the material list\'s file', () => {
        const f = parseMaterialFile({ id: 'I0003', name: 'kresba.jpg', sha: 'a'.repeat(64), persons: [], tasks: [{ id: 'T0912', state: 'open' }] });
        expect(f?.tasks).toEqual([{ id: 'T0912', state: 'open' }]);
    });
});

describe('the overview of changes', () => {
    it('reads its groups, leaves the empty ones empty and counts the rows', () => {
        const c = parseAgentTaskChanges({
            task: 'T0912', state: 'done',
            groups: {
                persons: [{ id: 'P0101', name: 'Anna Quellmayerová', span: '1890–1950' }, { id: 'P0102', name: 'Jan', living: true }],
                families: [{ id: 'F0040', partners: ['P0101'], children: ['P0102'] }],
                facts: [{ id: 'E1', owner: 'P0101', kind: 'BIRT', text: '1890 Lhotka', status: 'likely' }],
                weird: [{ id: 'Z' }],
            },
            text: ['Přidána osoba Anna'], summary: 'Hotovo.', commits: [{ head: '9b8c7d6e5f40', at: '2026-12-06T10:00:00Z' }, { head: 'no' }],
        })!;
        expect(c.groups.persons[1]).toEqual({ id: 'P0102', name: 'Jan', living: true });
        expect(parseAgentTaskChanges({ task: 'T0912', groups: { persons: [{ id: 'P1', name: 'A', added: true }, { id: 'P2', name: 'B', added: false }] } })!.groups.persons)
            .toEqual([{ id: 'P1', name: 'A' }, { id: 'P2', name: 'B', added: false }]);
        expect(c.groups.sources).toEqual([]);
        expect(agentTaskChangeCount(c)).toBe(4);
        expect(c.commits).toEqual([{ head: '9b8c7d6e5f40', at: '2026-12-06T10:00:00Z' }]);
        expect(parseAgentTaskChanges({ task: 'T0912', groups: {} })!.state).toBe('done');
        expect(parseAgentTaskChanges(null)).toBeNull();
    });
});

describe('undoing a task', () => {
    it('reads the preview: can, counts and what builds on it', () => {
        const p = parseAgentTaskUndoPreview({
            task: 'T0912', head: '3f2a9c1e5b7d', can: false, reasonCode: 'task.undo.blocked',
            counts: { back: 3, out: 1, tasks: -2 },
            blocked: [{ id: 'P0101', what: 'Anna Quellmayerová', by: { session: 'N0050', user: true }, at: '2026-12-06T12:00:00Z' }, { id: '' }],
        })!;
        expect(p.can).toBe(false);
        expect(p.counts).toEqual({ back: 3, out: 1, tasks: 0 });
        expect(p.blocked).toEqual([{ id: 'P0101', what: 'Anna Quellmayerová', by: { session: 'N0050', user: true }, at: '2026-12-06T12:00:00Z' }]);
        expect(parseAgentTaskUndoPreview({ task: 'T0912' })).toBeNull();
    });

    it('a person\'s later change keeps where it was made, only as the research says it (1206 finding 3)', () => {
        const p = parseAgentTaskUndoPreview({ task: 'T0912', can: false, counts: {}, blocked: [
            { id: 'P1', what: 'Jméno změněno', by: { user: true, via: 'terminal' } },
            { id: 'P2', what: 'Jméno změněno', by: { user: true, via: 'app' } },
            { id: 'P3', what: 'Jméno změněno', by: { user: true, via: 'phone' } },
        ] })!;
        expect(p.blocked.map(b => b.by)).toEqual([{ user: true, via: 'terminal' }, { user: true, via: 'app' }, { user: true }]);
    });

    it('a refusal names what builds on it, beside the code or in its params', () => {
        const blocked = [{ id: 'P0101', what: 'Anna', by: { task: 'T0950' } }];
        const a = agentTaskErrorOf({ status: 409, body: { code: 'task.undo.blocked', text: 'Nelze.', blocked } });
        expect(a.code).toBe('task.undo.blocked');
        expect(agentTaskBlockedOf(a)).toEqual([{ id: 'P0101', what: 'Anna', by: { task: 'T0950' } }]);
        const b = agentTaskErrorOf({ status: 409, body: { error: 'task.undo.blocked', params: { blocked } } });
        expect(agentTaskBlockedOf(b)).toHaveLength(1);
        expect(agentTaskErrorOf(null)).toMatchObject({ down: true, code: 'down' });
    });
});

describe('the bridge', () => {
    it('gives a task once (POST /tasks with the instruction and materials once each)', async () => {
        const calls: { url: string; init: RequestInit }[] = [];
        vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
            calls.push({ url, init });
            return new Response(JSON.stringify({ task: { ...task, state: 'open', undone: undefined }, pos: 1, working: true, head: '9b8c7d6e5f40', parent: '3f2a9c1e5b7d' }), { status: 200 });
        });
        const r = await createAgentTask(BASE, { instruction: ' Doplnit\r\n osoby ', materials: ['I0003', 'I0003', 'I0007'] });
        expect(r.ok).toBe(true);
        if (r.ok) {
            expect(r.value.task.id).toBe('T0912');
            expect(r.value.working).toBe(true);
            expect(r.value.pos).toBe(1);
        }
        expect(calls).toHaveLength(1);
        expect(calls[0].url.startsWith(`${BASE}/tasks`)).toBe(true);
        expect(JSON.parse(String(calls[0].init.body))).toEqual({ instruction: 'Doplnit\n osoby', materials: ['I0003', 'I0007'] });
    });

    it('a refused task carries the research\'s code and params', async () => {
        vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ code: 'task.material', text: 'Materiál chybí.', params: { ids: ['I0007'] } }), { status: 400 }));
        const r = await createAgentTask(BASE, { instruction: 'x', materials: ['I0007'] });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error).toMatchObject({ status: 400, code: 'task.material', text: 'Materiál chybí.', params: { ids: ['I0007'] } });
    });

    it('lists the tasks of 1…90 days', async () => {
        const urls: string[] = [];
        vi.stubGlobal('fetch', async (url: string) => {
            urls.push(url);
            return new Response(JSON.stringify({ tasks: [task, { id: 'nope' }] }), { status: 200 });
        });
        const r = await listAgentTasks(BASE, 400);
        expect(r.ok && r.value.map(t => t.id)).toEqual(['T0912']);
        expect(urls[0]).toContain('/tasks?days=90');
    });

    it('undoes with confirm: true and reads the backup', async () => {
        const bodies: unknown[] = [];
        vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
            expect(url).toContain('/tasks/T0912/undo');
            bodies.push(JSON.parse(String(init.body)));
            return new Response(JSON.stringify({ undone: { back: 3, out: 1, tasks: 0 }, backup: { head: '3f2a9c1e5b7d', at: '2026-12-06T12:00:00Z' }, head: '9b8c7d6e5f40', parent: '3f2a9c1e5b7d' }), { status: 200 });
        });
        const r = await undoAgentTask(BASE, 'T0912');
        expect(bodies).toEqual([{ confirm: true }]);
        expect(r.ok && r.value.undone).toEqual({ back: 3, out: 1, tasks: 0 });
        expect(r.ok && r.value.backup.head).toBe('3f2a9c1e5b7d');
    });

    it('asks nothing for a task id that is not one', async () => {
        const f = vi.fn();
        vi.stubGlobal('fetch', f);
        const r = await undoAgentTask(BASE, '../x');
        expect(r.ok).toBe(false);
        expect(f).not.toHaveBeenCalled();
    });
});

describe('on a device (spec 173 U4 §9)', () => {
    it('gives no task and undoes nothing, whatever the gateway announces; what a task changed is read', () => {
        const all = ['agent.start', 'houses', 'material.read', 'material.write', 'queue.state'];
        expect(deviceAllows('agent-task', all, ['task.instruction', 'task.undo'])).toBe(false);
        expect(deviceAllows('agent-task-undo', all, ['task.instruction', 'task.undo'])).toBe(false);
        expect(deviceAllows('agent-task-changes', [], [])).toBe(true);
    });
});
