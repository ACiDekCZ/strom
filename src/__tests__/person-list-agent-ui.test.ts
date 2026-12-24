import { describe, it, expect } from 'vitest';
import {
    listAgentGateOf, listAgentMenuMode, listAgentMenuRow, briefLength, briefCountText, listAgentWhy, listAgentErrorView,
    insertListTemplate, pendingListsShown, pendingRowHtml, pendingListDetailHtml, cutBrief, listQueueRowText, listTaskRowsOf,
    listTaskOf, PENDING_PREFIX, LIST_REQUEST_COUNT_FROM, type ListAgentEnv,
} from '../ui/person-list-agent-ui.js';
import { strings } from '../strings.js';
import { LISTS_AGENT_FEATURE } from '../research-link.js';
import type { ListTaskError } from '../list-task-bridge.js';
import type { PendingListTask } from '../list-task-store.js';
import type { PersonId, PersonList } from '../types.js';

/** Lists from the agent (spec 190 U4 §1–§4, §9): the gate, the ⋯ row, the waiting row, the dialog's refusals. Invented data. */

const env = (o: Partial<ListAgentEnv> = {}): ListAgentEnv => ({
    agent: true, onComputer: true, features: [LISTS_AGENT_FEATURE], deviceAllows: true, readOnly: false, satellite: false, bridgeUp: true, ...o,
});

const fixed = (o: Partial<PersonList> = {}): PersonList => ({
    id: 'pl-1', name: 'Vojáci', dynamic: false, personIds: ['p1' as PersonId], updated: '2026-12-01T10:00:00.000Z', ...o,
} as PersonList);

const pending = (o: Partial<PendingListTask> = {}): PendingListTask => ({
    list: 'pl-9', name: 'Vystěhovalci do Ameriky', request: 'Vystěhovalci do Ameriky podle pramenů.', task: 'T0007', state: 'queued',
    at: '2026-12-17T14:37:00.000Z', ...o,
});

const err = (kind: ListTaskError['kind'], o: Partial<ListTaskError> = {}): ListTaskError => ({ kind, status: 409, code: kind, text: '', ...o });

describe('the gate (§1)', () => {
    it('offers the action with a running research that announces lists.agent, greyed while it is off', () => {
        expect(listAgentGateOf(env())).toBe('on');
        expect(listAgentGateOf(env({ bridgeUp: false }))).toBe('offRun');
    });

    it('offers nothing without a research, with an older one or a research without its agent', () => {
        expect(listAgentGateOf(null)).toBeNull();
        expect(listAgentGateOf(env({ features: null }))).toBeNull();
        expect(listAgentGateOf(env({ features: ['tasks'] }))).toBeNull();
        expect(listAgentGateOf(env({ agent: false }))).toBeNull();
    });

    it('offers nothing on a phone (a device), in a satellite window or in a read-only tree', () => {
        expect(listAgentGateOf(env({ onComputer: false }))).toBeNull();
        expect(listAgentGateOf(env({ deviceAllows: false }))).toBeNull();
        expect(listAgentGateOf(env({ satellite: true }))).toBeNull();
        expect(listAgentGateOf(env({ readOnly: true }))).toBeNull();
        expect(listAgentGateOf(env({ readOnly: true, bridgeUp: false }))).toBeNull();
    });
});

describe('the list\'s ⋯ row (§1)', () => {
    const a = strings.lists.agent;
    it('gives a fixed list without a brief "Give to the agent…", one with a brief "Edit the brief…"', () => {
        expect(listAgentMenuMode(fixed())).toBe('give');
        expect(listAgentMenuMode(fixed({ request: { text: 'Vojáci 1914–1918', at: '2026-12-17T10:00:00.000Z' } }))).toBe('edit');
        let ran: string | null = null;
        const row = listAgentMenuRow(fixed(), 'on', m => { ran = m; });
        expect(row).toMatchObject({ id: 'agent', label: a.menuGive });
        expect(row?.disabled).toBeUndefined();
        row?.run();
        expect(ran).toBe('give');
        expect(listAgentMenuRow(fixed({ request: { text: 'x', at: '2026-12-17T10:00:00.000Z' } }), 'on', () => {})?.label).toBe(a.menuEdit);
    });

    it('has no row for an automatic or built-in list, nor where the gate is closed', () => {
        expect(listAgentMenuMode(fixed({ dynamic: true, rule: { kind: 'added', days: 30 } }))).toBeNull();
        expect(listAgentMenuMode(fixed({ builtin: 'added30' } as Partial<PersonList>))).toBeNull();
        expect(listAgentMenuRow(fixed(), null, () => {})).toBeNull();
    });

    it('greys the row with its reason while the research is off', () => {
        expect(listAgentMenuRow(fixed(), 'offRun', () => {})).toMatchObject({ disabled: true, why: a.offRun });
    });
});

describe('the brief\'s field (§2)', () => {
    const a = strings.lists.agent;
    it('counts as the research does and shows the count from 1 600 characters', () => {
        expect(briefLength('  Vojáci\r\n1914  ')).toBe('Vojáci\n1914'.length);
        expect(briefCountText(LIST_REQUEST_COUNT_FROM - 1)).toBeNull();
        expect(briefCountText(LIST_REQUEST_COUNT_FROM)).toBe(strings.agentTask.count(1600, 2000));
    });

    it('says why the primary waits, in order: research off, a refusal, no brief, too long, a taken name', () => {
        expect(listAgentWhy({ gate: 'offRun', request: 'x' })).toBe(a.whyOff);
        expect(listAgentWhy({ gate: 'on', request: 'x', block: 'large' })).toBe(a.whyLarge);
        expect(listAgentWhy({ gate: 'on', request: 'x', block: 'agent' })).toBe(a.whyAgent);
        expect(listAgentWhy({ gate: 'on', request: '   ' })).toBe(a.whyEmpty);
        expect(listAgentWhy({ gate: 'on', request: 'x'.repeat(2001) })).toBe(a.whyOver);
        expect(listAgentWhy({ gate: 'on', request: 'x', nameTaken: true })).toBe(a.whyTaken);
        expect(listAgentWhy({ gate: 'on', request: 'Vojáci' })).toBeNull();
        // An existing list's brief may stay empty (Give the task to add by the brief it has).
        expect(listAgentWhy({ gate: 'on', request: '', needsBrief: false })).toBeNull();
    });

    it('puts an example into an empty field with the place selected', () => {
        const r = insertListTemplate('', 'Lidé narození v {place} bez pramene.', 'Písek');
        expect(r.text).toBe('Lidé narození v Písek bez pramene.');
        expect(r.text.slice(r.sel[0], r.sel[1])).toBe('Písek');
    });

    it('adds an example on a new line of a written brief, never over it; the caret at the end without a place', () => {
        const r = insertListTemplate('Vojáci 1914–1918  \n', 'Vystěhovalci do Ameriky.', 'Písek');
        expect(r.text).toBe('Vojáci 1914–1918\nVystěhovalci do Ameriky.');
        expect(r.sel).toEqual([r.text.length, r.text.length]);
        const p = insertListTemplate('Vojáci', 'Narození v {place}.', '‹místo›');
        expect(p.text).toBe('Vojáci\nNarození v ‹místo›.');
        expect(p.text.slice(p.sel[0], p.sel[1])).toBe('‹místo›');
    });
});

describe('the dialog\'s refusals (§4)', () => {
    const a = strings.lists.agent;
    it('frames a taken name with no sentence of its own', () => {
        expect(listAgentErrorView(err('list.exists'))).toEqual({ text: '', nameTaken: true });
    });

    it('counts down a busy research from its Retry-After (30 s without one)', () => {
        expect(listAgentErrorView(err('research.busy', { status: 503, retryAfter: 12 }))).toEqual({ text: a.errBusy(12), busy: 12 });
        expect(listAgentErrorView(err('research.busy', { status: 503 })).busy).toBe(30);
    });

    it('greys the primary for a list too large and a research without its agent', () => {
        expect(listAgentErrorView(err('list.large'))).toEqual({ text: a.errLarge, block: 'large' });
        expect(listAgentErrorView(err('list.agent'))).toEqual({ text: a.errAgent, block: 'agent' });
    });

    it('says an automatic list, a phone, a brief too long, the research gone; nothing for an unknown list', () => {
        expect(listAgentErrorView(err('list.auto')).text).toBe(a.errAuto);
        // A list of houses or files (spec 191): the research's 409 has its own sentence.
        expect(listAgentErrorView(err('list.kind')).text).toBe(a.errKind);
        expect(listAgentErrorView(err('lists.task', { status: 403 }))).toEqual({ text: a.computerOnly, computerOnly: true });
        expect(listAgentErrorView(err('list.request'))).toEqual({ text: a.whyOver, over: true });
        expect(listAgentErrorView(err('net', { status: 0 })).text).toBe(a.offRun);
        expect(listAgentErrorView(err('list.unknown', { status: 404 })).text).toBe('');
    });

    it('keeps the research\'s own sentence of another refusal', () => {
        expect(listAgentErrorView(err('other', { status: 500, text: 'Fronta je zamčená.' })).text).toBe('Fronta je zamčená.');
        expect(listAgentErrorView(err('other', { status: 500 })).text).toBe(strings.agentTask.offRun);
    });
});

describe('a list on its way (§4)', () => {
    const a = strings.lists.agent;
    it('shows new lists not in the tree yet, queued or at work, newest first', () => {
        const rows = [
            pending({ list: 'pl-a', at: '2026-12-17T10:00:00.000Z' }),
            pending({ list: 'pl-b', at: '2026-12-17T12:00:00.000Z', state: 'running' }),
            pending({ list: 'pl-c', fill: true }),
            pending({ list: 'pl-d', state: 'done' as PendingListTask['state'] }),
            pending({ list: 'pl-e' }),
        ];
        expect(pendingListsShown(rows, id => id === 'pl-e').map(p => p.list)).toEqual(['pl-b', 'pl-a']);
    });

    it('draws its row with the fixed icon, the name and its state; no count, no ⋯', () => {
        const html = pendingRowHtml(pending(), { selected: true, focusable: true });
        expect(html).toContain(`data-list="${PENDING_PREFIX}pl-9"`);
        expect(html).toContain('is-pending');
        expect(html).toContain('aria-selected="true"');
        expect(html).toContain(`aria-label="Vystěhovalci do Ameriky, ${a.stQueued}"`);
        expect(html).not.toContain('pl-row-count');
        expect(html).not.toContain('pl-dots');
        expect(html).not.toContain('busy-spin');
        const run = pendingRowHtml(pending({ state: 'running' }), { selected: false, focusable: false });
        expect(run).toContain(a.stRunning);
        expect(run).toContain('busy-spin');
        expect(run).toContain('tabindex="-1"');
    });

    it('draws its detail: the brief, its state and the way to the queue, what happens next', () => {
        const html = pendingListDetailHtml(pending({ request: 'Vystěhovalci <do> Ameriky' }));
        expect(html).toContain('Vystěhovalci &lt;do&gt; Ameriky');
        expect(html).toContain('data-act="pa-in-queue"');
        expect(html).toContain('data-task="T0007"');
        expect(html).toContain(a.pendLead);
        expect(html).toContain(strings.lists.badge.fixed);
    });
});

describe('a list\'s task in the queue (§9)', () => {
    it('says the list and its brief on one line, cut to 80 characters', () => {
        expect(cutBrief('Vojáci\n  první  světové')).toBe('Vojáci první světové');
        const long = 'x'.repeat(100);
        expect([...cutBrief(long)].length).toBe(80);
        expect(cutBrief(long).endsWith('…')).toBe(true);
        expect(listQueueRowText('Vojáci', 'Vojáci 1914–1918')).toBe(strings.lists.agent.queueRow('Vojáci', 'Vojáci 1914–1918'));
    });

    it('reads the lists\' task states from the status: queued, at work by id or text', () => {
        const status = {
            queue: [
                { id: 'T0001', text: 'Seznam podle zadání', state: 'next', taskKind: 'list' },
                { id: 'T0002', text: 'Jiný úkol', state: 'next', taskKind: 'list' },
                { id: 'T0003', text: 'Prověřit Jana', state: 'next' },
            ],
            working: [{ task: 'Jiný úkol' }, { task: 'T0009' }, { task: 'P12 research' }],
        } as unknown as Parameters<typeof listTaskRowsOf>[0];
        expect(listTaskRowsOf(status)).toEqual([
            { id: 'T0001', taskKind: 'list', state: 'queued' },
            { id: 'T0002', taskKind: 'list', state: 'running' },
            { id: 'T0009', taskKind: 'list', state: 'running' },
        ]);
        expect(listTaskRowsOf(null)).toEqual([]);
    });

    it('finds the list of a task: in the tree by its open task, else a waiting one', () => {
        const inTree = fixed({ id: 'pl-1', name: 'Vojáci', request: { text: 'Vojáci 1914–1918', at: '2026-12-17T10:00:00.000Z', task: 'T0004' } });
        expect(listTaskOf('T0004', [inTree], [])).toEqual({ listId: 'pl-1', name: 'Vojáci', request: 'Vojáci 1914–1918' });
        expect(listTaskOf('T0007', [inTree], [pending()])).toEqual({ listId: 'pl-9', name: 'Vystěhovalci do Ameriky', request: 'Vystěhovalci do Ameriky podle pramenů.' });
        expect(listTaskOf('T0099', [inTree], [pending()])).toBeNull();
    });
});

describe('the AI badge in the lists\' dialogs speaks the language (KI in German)', () => {
    it('no list UI file writes the badge or its screen-reader text as a fixed "AI"', async () => {
        const { readFileSync } = await import('node:fs');
        for (const f of ['person-list-agent-ui.ts', 'person-list-new-ui.ts', 'person-list-agent-detail.ts', 'person-lists-ui.ts']) {
            const src = readFileSync(new URL(`../ui/${f}`, import.meta.url), 'utf8');
            expect(src, f).not.toMatch(/aria-hidden="true">AI<\/span>/);
            expect(src, f).not.toMatch(/research-open-sr">, AI</);
        }
    });
});
