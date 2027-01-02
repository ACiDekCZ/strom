/**
 * Undo / Redo — snapshot stack for the active tree's data.
 *
 * A mutation records a deep copy of the data as it was BEFORE the change plus a
 * human-readable description. Undo restores the previous snapshot; redo replays
 * it. The stack is bounded and belongs to the active tree — switching trees
 * clears the history (simple and predictable, per spec).
 *
 * The states share the records (people, couples, sources, files) that are the
 * same in the step next to them: fifty steps of a tree of 28,000 people took
 * 1.1 GB, each a full copy (spec 160 E3). They share with one another only,
 * never with the open tree.
 *
 * This module only holds snapshots and juggles the two stacks; taking the deep
 * copies, applying them to the live data and persisting is the DataManager's job.
 */

import { StromData, TreeId, ResearchBase } from './types.js';
import type { FilesTold } from './files-told.js';
import type { ResearchFiles } from './research-files.js';

export interface UndoSnapshot {
    /** Deep copy of the tree data at this point. */
    data: StromData;
    /** What the recorded action was (used in the toast: "Undone: <description>"). */
    description: string;
    /** The research base these data build on (a tree tied to a research); undefined = not recorded. */
    base?: ResearchBase | null;
    /** What kind of step this is, for a step a dialog offers to undo by name (the sources' split, spec 075 §5). */
    mark?: UndoMark;
    /**
     * The step changed only the tree's own lists of people (spec 084), which a
     * research never has: undone and redone also while the tree follows a
     * research (its other steps wait until following ends).
     */
    listsOnly?: true;
    /**
     * The step loaded a version of the research (or took such a load back): what
     * the research was not told yet in this state (files-told.ts; null = nothing).
     * Going back over it puts that back, never notes the version's own differences
     * as a person's. Missing: any other step.
     */
    told?: FilesTold | null;
    /** With `told`: the files the tree was to have in this state (research-files.ts; null = not known). */
    files?: ResearchFiles | null;
    /**
     * When the state was recorded (UndoManager sets it, rising): a load
     * of images goes only into the states after its start (spec 116, I3).
     */
    seq?: number;
}

/** A step named beyond its description: its kind, when it was done, how many things it changed. */
export interface UndoMark {
    kind: 'sourcesSplit';
    /** ms since the epoch */
    at: number;
    count: number;
}

/** Maximum number of undo steps kept per tree. */
export const MAX_UNDO_STEPS = 50;

/** The parts of the data kept by id, whose unchanged records two states share. */
const SHARED_PARTS = ['persons', 'partnerships', 'sources', 'media'] as const;

/** The same content in the same order of keys (the state must be written exactly as its own copy would be). */
function same(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
    if (Array.isArray(a) || Array.isArray(b)) {
        return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
    }
    const keys = Object.keys(a);
    const others = Object.keys(b);
    if (keys.length !== others.length) return false;
    for (let i = 0; i < keys.length; i++) {
        const key = keys[i]!;
        if (key !== others[i] || !same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])) return false;
    }
    return true;
}

/** `data` with the records of `near` in place of its own equal ones; neither is changed. */
function sharing(data: StromData, near: StromData): StromData {
    const out = { ...data } as unknown as Record<string, Record<string, unknown> | undefined>;
    for (const part of SHARED_PARTS) {
        const own = out[part];
        const other = (near as unknown as typeof out)[part];
        if (!own || !other) continue;
        const ids = Object.keys(own);
        const otherIds = Object.keys(other);
        const shared = ids.map(id => same(own[id], other[id]));
        if (ids.length === otherIds.length && ids.every((id, i) => shared[i] && id === otherIds[i])) {
            out[part] = other;
            continue;
        }
        const records: Record<string, unknown> = {};
        ids.forEach((id, i) => { records[id] = shared[i] ? other[id] : own[id]; });
        out[part] = records;
    }
    return out as unknown as StromData;
}

class UndoManagerClass {
    private undoStack: UndoSnapshot[] = [];
    private redoStack: UndoSnapshot[] = [];
    private activeTreeId: TreeId | null = null;
    private seq = 0;
    /** The last stamp given out: states recorded up to it and after it share nothing (patchHistory changes only these). */
    private apartAt = 0;

    /**
     * Point the manager at a tree. When the tree changes, both stacks are
     * cleared — undo history does not survive a tree switch.
     */
    setActiveTree(treeId: TreeId | null): void {
        if (treeId !== this.activeTreeId) {
            this.undoStack = [];
            this.redoStack = [];
            this.activeTreeId = treeId;
        }
    }

    /**
     * Record a pre-mutation snapshot. A fresh mutation invalidates the redo
     * stack (standard behavior).
     */
    push(snapshot: UndoSnapshot): void {
        this.undoStack.push(this.shared({ ...snapshot, seq: ++this.seq }, this.undoStack));
        if (this.undoStack.length > MAX_UNDO_STEPS) {
            this.undoStack.shift();
        }
        this.redoStack = [];
    }

    /**
     * Pop the previous state. `currentData` (the present state) is stashed on the
     * redo stack tagged with the undone action's description.
     */
    undo(currentData: StromData, currentBase?: ResearchBase | null, currentTold?: FilesTold | null, currentFiles?: ResearchFiles | null): UndoSnapshot | null {
        const snapshot = this.undoStack.pop();
        if (!snapshot) return null;
        this.redoStack.push(this.shared(stepLike(snapshot, currentData, currentBase, currentTold, currentFiles), this.redoStack, this.undoStack));
        return snapshot;
    }

    /** Symmetric to undo(): replay the last undone state. */
    redo(currentData: StromData, currentBase?: ResearchBase | null, currentTold?: FilesTold | null, currentFiles?: ResearchFiles | null): UndoSnapshot | null {
        const snapshot = this.redoStack.pop();
        if (!snapshot) return null;
        this.undoStack.push(this.shared(stepLike(snapshot, currentData, currentBase, currentTold, currentFiles), this.undoStack, this.redoStack));
        return snapshot;
    }

    /** `step` with what it has in common with the last step of the first of `stacks` that has one. */
    private shared(step: UndoSnapshot, ...stacks: readonly UndoSnapshot[][]): UndoSnapshot {
        const late = (s: UndoSnapshot): boolean => (s.seq ?? 0) > this.apartAt;
        const near = stacks.map(s => s[s.length - 1]).find(s => s && late(s) === late(step));
        return near ? { ...step, data: sharing(step.data, near.data) } : step;
    }

    canUndo(): boolean {
        return this.undoStack.length > 0;
    }

    /** Description of the action a single undo would reverse, or null. */
    peekUndoDescription(): string | null {
        return this.undoStack.length > 0
            ? this.undoStack[this.undoStack.length - 1].description
            : null;
    }

    /** The number of the step a single undo would reverse, or null (none, or a step brought back by Redo). */
    peekUndoSeq(): number | null {
        return this.undoStack[this.undoStack.length - 1]?.seq ?? null;
    }

    /** The mark of the step a single undo would reverse, or null (none, or a step without one). */
    peekUndoMark(): UndoMark | null {
        return this.undoStack[this.undoStack.length - 1]?.mark ?? null;
    }

    /** The step a single undo (redo) would take back (replay) changed only lists of people. */
    peekListsOnly(which: 'undo' | 'redo'): boolean {
        const stack = which === 'undo' ? this.undoStack : this.redoStack;
        return stack[stack.length - 1]?.listsOnly === true;
    }

    canRedo(): boolean {
        return this.redoStack.length > 0;
    }

    /** The stamp of the history now: every state recorded later has a higher `seq`. */
    historyStamp(): number {
        this.apartAt = this.seq;
        return this.seq;
    }

    /**
     * Change in place the data of every state on both stacks recorded after
     * `since` (images that came in the background go into the states the
     * user can go back or forth to, spec 116 I3). `since` is the last
     * historyStamp(), or below every state: states on its two sides share
     * nothing, and a record two states share is the same in both afterwards.
     */
    patchHistory(since: number, fn: (data: StromData) => void): void {
        for (const s of [...this.undoStack, ...this.redoStack]) {
            if ((s.seq ?? 0) > since) fn(s.data);
        }
    }

    /**
     * Change in place the data of every state on both stacks, when they are
     * tree `treeId`'s (a stored image's reference put in, spec 135 D6).
     */
    patchTree(treeId: TreeId, fn: (data: StromData) => void): void {
        if (treeId !== this.activeTreeId) return;
        for (const s of [...this.undoStack, ...this.redoStack]) fn(s.data);
    }

    /**
     * Change in place the data of the states to go back to that stand on the
     * version of the research loaded last (one from before that load does not).
     */
    patchSinceLoad(treeId: TreeId, fn: (data: StromData) => void): void {
        if (treeId !== this.activeTreeId) return;
        for (let i = this.undoStack.length - 1; i >= 0 && this.undoStack[i]!.told === undefined; i--) fn(this.undoStack[i]!.data);
    }

    /**
     * The research's head `from` became `to` by a write of the tree's own that
     * left its data as they are (spec 174 U4 K1.5): every state on both stacks
     * of tree `treeId` that builds on `from` builds on `to` now. Undoing an
     * edit then never puts the tree back on a head the research has left (its
     * own write said as a newer version).
     */
    rebaseHead(treeId: TreeId, from: string, to: string): void {
        if (treeId !== this.activeTreeId || !from || !to || from === to) return;
        for (const s of [...this.undoStack, ...this.redoStack]) {
            if (s.base && s.base.head === from) s.base = { ...s.base, head: to };
        }
    }

    /** Test/utility: drop all history for the current tree. */
    clear(): void {
        this.undoStack = [];
        this.redoStack = [];
    }
}

/** The state `data` stashed on the other stack as the same step as `snapshot` (its description and kind). */
function stepLike(snapshot: UndoSnapshot, data: StromData, base: ResearchBase | null | undefined, told: FilesTold | null | undefined,
    files: ResearchFiles | null | undefined): UndoSnapshot {
    return {
        data, description: snapshot.description,
        ...(base !== undefined ? { base } : {}),
        ...(snapshot.mark ? { mark: snapshot.mark } : {}),
        ...(snapshot.listsOnly ? { listsOnly: true as const } : {}),
        ...(snapshot.told !== undefined ? { told: told ?? null, files: files ?? null } : {}),
        // The same step, seen from its other side: recorded when the step was.
        ...(snapshot.seq !== undefined ? { seq: snapshot.seq } : {}),
    };
}

export const UndoManager = new UndoManagerClass();
