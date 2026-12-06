/**
 * A task for the agent in the queue and what it changed (spec 173 U4 §3–§4, §6–§7): its row shown from a toast,
 * the toast when it is done, the overview of its changes and undoing them as a whole.
 *
 * The tasks are the research's, never the tree's: nothing here goes into the tree's journal, its export or its undo.
 */

import { uiModule } from './module.js';

export const agentTaskChangesMethods = uiModule({
    /** Spec 173 U4 §6: what the task changed. */
    openAgentTaskChanges(id: string): void {
        void id;
    },

    /** Spec 173 U4 §7: undoing the task's changes. */
    openAgentTaskUndo(id: string): void {
        void id;
    },

    /** Spec 173 U4 §3: the task's row in the queue, shown and flashed. */
    showQueueTask(id: string): void {
        void id;
    },
});
