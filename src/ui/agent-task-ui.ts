/**
 * A task for the agent in the person's own words (spec 173 U4): where it is offered, its dialog, what the app
 * remembers of the tasks given, and the overview of its changes with undo.
 *
 * The tasks are the research's, never the tree's: nothing here goes into the tree's journal, its export or its undo.
 */

import { DataManager } from '../data.js';
import { researchDeviceAllows, TASK_INSTRUCTION_FEATURE, TASK_UNDO_FEATURE } from '../research-link.js';
import { listAgentTasks, type AgentTask } from '../agent-task-bridge.js';
import type { MaterialItem } from '../materials.js';
import { uiModule } from './module.js';

/** Whether a task for the agent is offered: not at all (null), greyed while the research is off, or on. */
export type AgentTaskGate = null | 'offRun' | 'on';

/** Where the dialog was opened from (its sentences and what it attaches differ). */
export type AgentTaskFrom = 'materials' | 'detail' | 'queue';

export interface AgentTaskTarget {
    /** The materials to attach (the tree's own files and the family tree file are left out by the dialog). */
    items: MaterialItem[];
    from: AgentTaskFrom;
    /** Files of the selection left out before (only in the tree, hidden, the family tree file). */
    left?: { treeOnly?: number; treeFile?: boolean; hidden?: number };
}

/** The list of finished tasks is asked again after this long (the queue's "Finished tasks for the agent"). */
export const AGENT_TASK_LIST_TTL_MS = 60_000;

let listCache: { researchId: string; at: number; tasks: AgentTask[] } | null = null;
let listAsking: Promise<AgentTask[] | null> | null = null;

export const agentTaskMethods = uiModule({
    /**
     * A task for the agent here (spec 173 U4, common rules): a research with its agent (never the Strom archive
     * nor a research waiting for its agent) that announces `task.instruction`, on the computer with the research
     * (not a device, spec 094/157), the tree writable (not view mode, read-only nor an exported file). The window's
     * width never decides. The bridge down: offered, greyed (`offRun`).
     */
    agentTaskGate(): AgentTaskGate {
        const mc = this.materialsContext();
        if (!mc || !mc.agent || !mc.env.onComputer) return null;
        if (!mc.env.features?.includes(TASK_INSTRUCTION_FEATURE)) return null;
        if (!researchDeviceAllows('agent-task')) return null;
        if (DataManager.isReadOnly()) return null;
        return mc.caps.bridgeUp ? 'on' : 'offRun';
    },

    /** Undoing a task's changes (spec 173 U4 §6–§7): as the task's gate, with `task.undo` besides. */
    agentTaskUndoGate(): AgentTaskGate {
        const gate = this.agentTaskGate();
        if (!gate) return null;
        return this.materialsContext()?.env.features?.includes(TASK_UNDO_FEATURE) ? gate : null;
    },

    /**
     * Tasks for the agent can be read here (their tags, the queue's rows, the overview of changes): a research that
     * announces `task.instruction`, also on a device (spec 173 U4 §9), whatever the tree's mode but view mode of a file.
     */
    agentTaskReadOn(): boolean {
        const mc = this.materialsContext();
        if (!mc || !mc.env.features?.includes(TASK_INSTRUCTION_FEATURE)) return false;
        return !DataManager.isViewMode();
    },

    /**
     * The research's tasks for the agent of the last `days` days (spec 173 U4 §4), asked at most once a minute;
     * null: not known (the bridge down, an older research).
     */
    async agentTasksKnown(force = false): Promise<AgentTask[] | null> {
        const mc = this.materialsContext();
        if (!mc?.base || !this.agentTaskReadOn()) return null;
        const now = Date.now();
        if (!force && listCache && listCache.researchId === mc.researchId && now - listCache.at < AGENT_TASK_LIST_TTL_MS) return listCache.tasks;
        if (listAsking) return listAsking;
        const researchId = mc.researchId;
        listAsking = listAgentTasks(mc.base).then(r => {
            if (!r.ok) return null;
            listCache = { researchId, at: Date.now(), tasks: r.value };
            return r.value;
        }).finally(() => { listAsking = null; });
        return listAsking;
    },

    /** The tasks known without asking (the last list), or none. */
    agentTasksCached(): AgentTask[] {
        const mc = this.materialsContext();
        return listCache && mc && listCache.researchId === mc.researchId ? listCache.tasks : [];
    },

    /** A task given or changed here: the next list is asked fresh. */
    agentTasksStale(): void {
        listCache = null;
    },

    /** Spec 173 U4 §2: the dialog of a task for the agent (filled in by its part). */
    openAgentTaskDialog(target: AgentTaskTarget): void {
        void target;
    },

    /** Spec 173 U4 §6: what the task changed (filled in by its part). */
    openAgentTaskChanges(id: string): void {
        void id;
    },

    /** Spec 173 U4 §7: undoing the task's changes (filled in by its part). */
    openAgentTaskUndo(id: string): void {
        void id;
    },

    /** Spec 173 U4 §3: the task's row in the queue, shown and flashed (filled in by its part). */
    showQueueTask(id: string): void {
        void id;
    },
});
