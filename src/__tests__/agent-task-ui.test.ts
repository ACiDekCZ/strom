import { describe, it, expect } from 'vitest';
import {
    agentTaskAttachable, agentTaskSplit, agentTaskLeftNotes, agentTaskCountText, agentTaskSelWhy, agentTaskAgentWorking, agentTaskWhereText,
    agentTaskRefusalText, agentTaskRefusedIds, withAgentTask, agentTaskDay, agentTasksNewestFirst, AGENT_TASK_COUNT_FROM,
} from '../ui/agent-task-ui.js';
import { strings } from '../strings.js';
import type { MaterialItem } from '../materials.js';

/** A task for the agent (spec 173 U4 §1–§3, §5): what a selection attaches, the dialog's sentences. Invented data. */

function item(id: string, init: Partial<MaterialItem> = {}): MaterialItem {
    return {
        key: `m:${id}`, origin: 'archive', title: `${id}.jpg`, name: `${id}.jpg`, titled: false, persons: [], viaBatch: [], here: true,
        file: { id, name: `${id}.jpg`, sha: id.padEnd(64, '0'), persons: [] } as unknown as MaterialItem['file'],
        ...init,
    };
}

const treeOnly = (id: string) => item(id, { origin: 'tree', file: undefined, key: `a:${id}` });
const hidden = (id: string) => item(id, { hidden: { reason: 'duplicate' } as MaterialItem['hidden'] });
const treeFile = (id: string) => item(id, { tree: true } as Partial<MaterialItem>);

describe('what a task attaches', () => {
    it('takes the research\'s files only: never the tree\'s own, the family tree file or a hidden one', () => {
        expect(agentTaskAttachable(item('I0001'))).toBe(true);
        expect(agentTaskAttachable(item('I0002', { origin: 'both' }))).toBe(true);
        expect(agentTaskAttachable(treeOnly('x1'))).toBe(false);
        expect(agentTaskAttachable(hidden('I0003'))).toBe(false);
        expect(agentTaskAttachable(treeFile('I0004'))).toBe(false);
    });

    it('splits a selection and counts what is left out before leaving it', () => {
        const { items, left } = agentTaskSplit([item('I0001'), treeOnly('a1'), treeOnly('a2'), hidden('I0003'), treeFile('I0004'), item('I0005')]);
        expect(items.map(i => i.file!.id)).toEqual(['I0001', 'I0005']);
        expect(left).toEqual({ treeOnly: 2, treeFile: true, hidden: 1 });
        expect(agentTaskSplit([item('I0001')]).left).toEqual({});
    });

    it('says each left-out kind once, in order', () => {
        const s = strings.agentTask;
        expect(agentTaskLeftNotes({ treeOnly: 2, treeFile: true, hidden: 1 })).toEqual([s.treeOnly(2), s.treeFile, s.hiddenOut(1)]);
        expect(agentTaskLeftNotes(undefined)).toEqual([]);
        expect(agentTaskLeftNotes({})).toEqual([]);
    });
});

describe('the selection bar\'s Task for the agent…', () => {
    const m = strings.materials;
    it('is greyed while the research is off, without a selection, without the research\'s files and over 100', () => {
        expect(agentTaskSelWhy('offRun', [item('I0001')])).toBe(strings.agentTask.offRun);
        expect(agentTaskSelWhy('on', [])).toBe(m.nothingSelected);
        expect(agentTaskSelWhy('on', [treeOnly('a1'), treeOnly('a2')])).toBe(m.skippedTree(2));
        const many = Array.from({ length: 101 }, (_, i) => item(`I${String(i + 1).padStart(4, '0')}`));
        expect(agentTaskSelWhy('on', many)).toBe(strings.agentTask.tooMany(100));
        expect(agentTaskSelWhy('on', many.slice(0, 100))).toBeNull();
        // A file accepted or rejected by the sorting is offered as well.
        expect(agentTaskSelWhy('on', [item('I0001', { sortDecided: 'accepted' } as Partial<MaterialItem>)])).toBeNull();
    });
});

describe('the dialog', () => {
    it('counts from 1 600 characters', () => {
        expect(agentTaskCountText(AGENT_TASK_COUNT_FROM - 1)).toBeNull();
        expect(agentTaskCountText(1736)).toBe(strings.agentTask.count(1736, 2000));
        expect(agentTaskCountText(2000)).toBe(strings.agentTask.count(2000, 2000));
    });

    it('says where the task comes: after the running one while the agent works', () => {
        expect(agentTaskAgentWorking(null)).toBe(false);
        expect(agentTaskAgentWorking({ working: [], busy: { sessions: 0, runs: 1 } } as never)).toBe(false);
        expect(agentTaskAgentWorking({ working: [], busy: { sessions: 1, runs: 0 } } as never)).toBe(true);
        expect(agentTaskAgentWorking({ working: [{ who: 'agent' }] } as never)).toBe(true);
    });

    it('says the task comes after instructions given earlier that still wait, not first (1206 note)', () => {
        const s = strings.agentTask;
        const instr = (id: string, state = 'next') => ({ id, text: id, state, instruction: { text: id, materials: [], from: 'app' } });
        expect(agentTaskWhereText({ queue: [], working: [] } as never)).toBe(s.whereIdle);
        expect(agentTaskWhereText({ queue: [{ id: 'T1', text: 'x', state: 'next' }], working: [{ who: 'a', task: 'T9' }] } as never)).toBe(s.whereBusy);
        expect(agentTaskWhereText({ queue: [instr('T1')], working: [] } as never)).toBe(s.whereAfter(1));
        expect(agentTaskWhereText({ queue: [instr('T1'), instr('T2'), instr('T3', 'parked')], working: [] } as never)).toBe(s.whereAfter(2));
        // The instruction at work is not one waiting ahead.
        expect(agentTaskWhereText({ queue: [instr('T1')], working: [{ who: 'a', task: 'T1' }] } as never)).toBe(s.whereBusy);
        expect(s.whereAfter(2)).not.toBe(s.whereIdle);
    });

    it('keeps the research\'s own sentence of a refusal; the bridge not reached says "while it runs"', () => {
        expect(agentTaskRefusalText({ status: 400, code: 'task.material', text: 'Material I0003 is hidden.' })).toBe('Material I0003 is hidden.');
        expect(agentTaskRefusalText({ status: 0, code: 'down', text: '', down: true })).toBe(strings.agentTask.offRun);
        expect(agentTaskRefusalText({ status: 503, code: 'research.busy', text: '' })).toBe(strings.materials.errBusyResearch);
        expect(agentTaskRefusalText({ status: 400, code: 'task.body', text: '' })).toBe(strings.materials.errGeneric);
    });

    it('marks the materials a task.material refusal names', () => {
        expect(agentTaskRefusedIds({ status: 400, code: 'task.material', text: '', params: { ids: ['I0003', 7, 'I0004'] } })).toEqual(['I0003', 'I0004']);
        expect(agentTaskRefusedIds({ status: 409, code: 'task.agent', text: '', params: { ids: ['I0003'] } })).toEqual([]);
    });
});

describe('a material\'s tasks', () => {
    it('a task given is on its files at once, once', () => {
        expect(withAgentTask(undefined, 'T0902')).toEqual([{ id: 'T0902', state: 'open' }]);
        expect(withAgentTask([{ id: 'T0901', state: 'done' }, { id: 'T0902', state: 'open' }], 'T0902'))
            .toEqual([{ id: 'T0901', state: 'done' }, { id: 'T0902', state: 'open' }]);
    });

    it('lists them newest first', () => {
        expect(agentTasksNewestFirst([{ id: 'T0901', state: 'done' }, { id: 'T1002', state: 'open' }, { id: 'T0950', state: 'dropped' }]).map(t => t.id))
            .toEqual(['T1002', 'T0950', 'T0901']);
    });

    it('says the day of an undo as each language writes it', () => {
        const ts = new Date(2026, 11, 6, 15, 0).getTime();
        expect(agentTaskDay(ts, 'cs')).toBe('6. 12.');
        expect(agentTaskDay(ts, 'en')).toBe('6 Dec');
        expect(agentTaskDay(ts, 'de')).toBe('6.12.');
        expect(agentTaskDay(ts, 'pl')).toBe('6.12.');
    });
});
