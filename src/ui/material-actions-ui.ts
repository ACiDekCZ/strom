/**
 * The research's writes on materials (spec 017 §5, §6, §8.5): Assign to a
 * person (5a), removing a person from a file or from its whole batch (5b),
 * Hide with a reason and Restore (6a–6c), each with its toast and Undo.
 * Refusals of the research change nothing here: in a dialog its sentence
 * stays in the dialog with "Reload" / "Try again", elsewhere a toast says it.
 *
 * Every entry goes through `materialAction` (the section's ⋯, the viewer,
 * the window's batch / folder ⋯, its selection bar and "Restore").
 *
 * See src/ui/module.ts for the composition pattern.
 */

import { materialImageWait } from './materials-ui.js';
import { mediaPersonId, placePersonId } from '../media.js';
import { researchMarkFlags, setResearchActionLabel } from './research-open-mark.js';
import { DataManager } from '../data.js';
import { Person, PersonId } from '../types.js';
import { strings } from '../strings.js';
import { researchPersonRef, type ResearchActionMark } from '../research-link.js';
import {
    MaterialItem, MaterialFile, MaterialBatch, MaterialActionId, MaterialError, MaterialResult, AssignRequest, AssignAnswer, HideRequest, HideAnswer,
    HiddenReason, assignMaterial, hideMaterial, fetchMaterial, saveMaterialList, mergeAssignIntoCache, mergeIntoCache,
    cachedMaterialList, addedPersons, assignUndoRequests, batchUndoRequest, directPersons,
    materialErrorText, materialErrorAction, researchPersonsOf,
} from '../materials.js';
import { MultiPersonPicker } from '../person-picker.js';
import { nameWithoutYears } from '../materials-overview.js';
import { materialPersonLabel } from '../media-uses.js';
import { MaterialActionCtx, MaterialRefusal, MaterialsContext, appendBreakable } from './materials-ui.js';
import { uiModule } from './module.js';
import { undoInToast, type ToastAction, type ToastWorkEnd } from './toast.js';
import { isBusy, setBusy, setBusyLabel } from './busy.js';

const TOAST_MS = 8000;
const PICKER_ID = 'mdlg-assign-picker';
const MAX_PEOPLE = 50;

/** One open dialog over the materials (and over the viewer). */
export interface MaterialDialog {
    box: HTMLElement;
    body: HTMLElement;
    foot: HTMLElement;
    /** The research's refusal inside the dialog (null: hide it). */
    /** A refusal's sentence; its action carries the mark of the research link it launches (none: stays here). */
    error(text: string | null, action?: { label: string; run: () => void; mark?: ResearchActionMark }): void;
    /** The confirm button working while the research answers (its words, default "Saving…"; §1). */
    busy(on: boolean, label?: string): void;
    close(): void;
}

let openDialog: MaterialDialog | null = null;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
}

export function button(label: string, cls: string, run: () => void): HTMLButtonElement {
    const b = h('button', `mdlg-btn${cls ? ` ${cls}` : ''}`, label);
    b.type = 'button';
    // Disabled while the research answers: a click that still arrives (a script's, a double one) sends nothing.
    b.addEventListener('click', () => { if (!b.disabled) run(); });
    return b;
}

const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * A dialog of the materials: its own overlay above the viewer (the viewer
 * leaves keys alone while it is open), Esc and the backdrop close it, Tab
 * stays inside.
 */
export function materialDialog(opts: {
    title: string; sub?: string; modifier?: string; bubbleAt?: HTMLElement; onClose?: () => void; escape?: () => boolean;
    /** A click on the backdrop: true keeps the dialog (e.g. something written is asked about first, with Esc). */
    backdrop?: () => boolean;
}): MaterialDialog {
    openDialog?.close();
    const back = document.activeElement as HTMLElement | null;
    const overlay = h('div', `mdlg-overlay${opts.bubbleAt ? ' is-bubble' : ''}`);
    overlay.dataset.overViewer = '';
    const box = h('div', `mdlg${opts.modifier ? ` mdlg--${opts.modifier}` : ''}`);
    box.setAttribute('role', opts.bubbleAt ? 'alertdialog' : 'dialog');
    box.setAttribute('aria-modal', 'true');
    const titleId = `mdlg-title-${Date.now()}`;
    box.setAttribute('aria-labelledby', titleId);
    const head = h('div', 'mdlg-head');
    const title = h('h2', 'mdlg-title', opts.title);
    title.id = titleId;
    head.appendChild(title);
    if (opts.sub) head.appendChild(h('p', 'mdlg-sub', opts.sub));
    const body = h('div', 'mdlg-body');
    const err = h('div', 'mdlg-error');
    err.setAttribute('role', 'alert');
    err.hidden = true;
    const foot = h('div', 'mdlg-foot');
    if (opts.bubbleAt) {
        // The bubble speaks through its sentence; its title only names it.
        head.style.display = 'none';
        box.append(head, body, err, foot);
    } else {
        box.append(head, body, err, foot);
    }
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    if (opts.bubbleAt) {
        // By the chip it came from, inside the screen.
        const r = opts.bubbleAt.getBoundingClientRect();
        const w = Math.min(340, window.innerWidth - 16);
        box.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
        const below = r.bottom + 8;
        const height = box.offsetHeight || 160;
        box.style.top = `${below + height > window.innerHeight - 8 ? Math.max(8, r.top - height - 8) : below}px`;
    }

    const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopImmediatePropagation();
            // Something inside takes Esc first (a row being edited closes, the dialog stays).
            if (opts.escape?.()) return;
            dialog.close();
            return;
        }
        if (e.key === 'Tab') {
            const all = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(el => el.offsetParent !== null || el === document.activeElement);
            if (!all.length) return;
            const first = all[0], last = all[all.length - 1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
    };
    window.addEventListener('keydown', onKey, true);
    overlay.addEventListener('mousedown', e => { if (e.target === overlay && !opts.backdrop?.()) dialog.close(); });

    let closed = false;
    const dialog: MaterialDialog = {
        box, body, foot,
        error(text, action) {
            err.replaceChildren();
            err.hidden = !text;
            if (!text) return;
            err.appendChild(h('span', '', text));
            if (action) err.appendChild(setResearchActionLabel(button(action.label, '', action.run), action.label, action.mark ?? 'none'));
        },
        busy(on, label = strings.busy.saving) {
            box.setAttribute('aria-busy', String(on));
            // The working state on the button (B81–B84): locked at once, its words after 120 ms, a second click
            // goes nowhere.
            foot.querySelectorAll<HTMLButtonElement>('.mdlg-btn.is-primary, .mdlg-btn.is-danger').forEach(b => {
                // Already at work: only its words change (Saving 5 of 18…).
                if (on && isBusy(b)) setBusyLabel(b, label);
                else setBusy(b, on, { label });
            });
        },
        close() {
            if (closed) return;
            closed = true;
            window.removeEventListener('keydown', onKey, true);
            overlay.remove();
            if (openDialog === dialog) openDialog = null;
            opts.onClose?.();
            if (back?.isConnected) back.focus();
        },
    };
    openDialog = dialog;
    return dialog;
}

/** Writes without a dialog that wait for the research's answer (a second click on the same is ignored). */
const writesInFlight = new Set<string>();

/** `run` unless the same write is still waiting for its answer (the bridge takes seconds to commit); null: skipped. */
async function writeOnce<T>(key: string, run: () => Promise<T>): Promise<T | null> {
    if (writesInFlight.has(key)) return null;
    writesInFlight.add(key);
    try {
        return await run();
    } finally {
        writesInFlight.delete(key);
    }
}

function fullName(p: Person): string {
    return `${p.firstName} ${p.lastName}`.trim();
}

/** The research files among the items (the tree's own attachments take no research writes). */
function researchFiles(items: MaterialItem[]): MaterialItem[] {
    return items.filter(i => i.origin !== 'tree' && !!i.file);
}

/** The file records as remembered now (for working out what an answer really changed). */
function currentRecords(treeId: string, items: MaterialItem[]): MaterialFile[] {
    const list = cachedMaterialList(treeId);
    return items.map(i => list?.files.find(f => f.id === i.file!.id) ?? i.file!);
}

function batchOf(treeId: string, id: string): MaterialBatch | null {
    return cachedMaterialList(treeId)?.batches.find(b => b.id === id) ?? null;
}

export const materialActionsMethods = uiModule({
    /**
     * The research's writes on items (assign, remove from a person, hide,
     * restore). True: handled (also while the research does not run — then
     * nothing happens; the entries are shown disabled). From the window: a
     * batch's / folder's ⋯ (`ctx.batch`, `ctx.folder`), the selection bar
     * (`ctx.selection`) and "Restore" under a hidden tile.
     */
    materialAction(id: MaterialActionId, items: MaterialItem[], ctx: MaterialActionCtx = {}): boolean {
        if (!['assign', 'attach', 'removeFromPerson', 'hide', 'restore'].includes(id)) return false;
        // A file of the tree still on its way is not acted on until it comes (spec 116 §5).
        items = items.filter(i => materialImageWait(i) === 'none');
        if (!items.length) { ctx.settled?.(); return true; }
        const mc = this.materialsContext();
        // The tree's own writes (spec 102 §4, §9): Link to… for files, Restore of files taken out of the tree.
        if (id === 'attach') {
            ctx.settled?.();
            this.openAttachDialog(items, { personId: this.materialContextPerson(), done: () => this.materialActionDone(ctx) });
            return true;
        }
        if (id === 'restore' && items.some(i => i.removedId)) {
            this.restoreRemovedMaterials(items.filter(i => i.removedId));
            items = items.filter(i => !i.removedId);
            if (!items.length) { ctx.settled?.(); return true; }
        }
        if (!mc) { ctx.settled?.(); return false; }
        if (!mc.caps.bridgeUp || !mc.base || !mc.caps.assign) { ctx.settled?.(); return true; }
        const files = researchFiles(items);
        const wholeBatch = ctx.batch && !ctx.folder ? ctx.batch : null;
        switch (id) {
            case 'assign':
                if (files.length || wholeBatch) this.openAssignDialog(mc, files, ctx);
                break;
            case 'removeFromPerson':
                if (wholeBatch && !ctx.person) this.openBatchRemoveDialog(mc, wholeBatch, ctx);
                else if (ctx.person && files.length) this.removeMaterialPerson(mc, files, ctx.person, ctx);
                else ctx.settled?.();
                break;
            case 'hide':
                if (files.length) this.openHideDialog(mc, files.filter(i => !i.hidden), ctx);
                break;
            case 'restore':
                if (files.length) void this.restoreMaterials(mc, files.filter(i => i.hidden), ctx);
                break;
        }
        return true;
    },

    /** A person's name for the texts: the tree's name, else the research's (without years), else the REFN. */
    materialPersonName(refn: string): string {
        for (const p of DataManager.getAllPersons()) {
            if (researchPersonRef(p.refn) === refn) return materialPersonLabel(fullName(p));
        }
        const ctx = this.materialsContext();
        const known = ctx ? cachedMaterialList(ctx.treeId)?.people?.[refn] : undefined;
        return known ? materialPersonLabel(nameWithoutYears(known)) : refn;
    },

    /** After a write went through: the selection ends, the window redraws. */
    materialActionDone(ctx: MaterialActionCtx): void {
        if (ctx.selection) this.clearMaterialsSelection();
        this.refreshMaterialsWindow();
    },

    /** A refusal outside a dialog: its sentence in a toast, with Reload / Try again. */
    materialErrorToast(mc: MaterialsContext, err: MaterialError, retry: () => void): void {
        const m = strings.materials;
        const act = materialErrorAction(err);
        // Sealed on another computer: the research's own way of taking it over (017 U7).
        const seal = err.held ? this.researchSealAction(err.held)[0] : undefined;
        const action = act === 'reload' ? { label: m.reload, run: () => void this.reloadMaterialList() }
            : act === 'retry' ? { label: m.retry, run: retry }
            : seal ? { label: seal.label, run: () => this.researchSyncAction(seal.action), ...researchMarkFlags(this.researchSyncActionMark(seal.action)) } : undefined;
        this.showToast(materialErrorText(err, mc.agent), TOAST_MS, { closable: true, kind: 'materials', ...(action ? { action } : {}) });
    },

    /** The same refusal as a sentence at its element (§5): Try again, Reload or the research's own way beside it. */
    materialErrorEnd(mc: MaterialsContext, err: MaterialError, retry: () => void): MaterialRefusal {
        const m = strings.materials;
        const act = materialErrorAction(err);
        const seal = err.held ? this.researchSealAction(err.held)[0] : undefined;
        const text = materialErrorText(err, mc.agent);
        if (act === 'retry') return { text, retry };
        if (act === 'reload') return { text, alt: { label: m.reload, run: () => void this.reloadMaterialList() } };
        if (seal) return { text, alt: { label: seal.label, run: () => this.researchSyncAction(seal.action), ...researchMarkFlags(this.researchSyncActionMark(seal.action)) } };
        return { text };
    },

    /** A refusal inside a dialog (it stays open; Reload closes it once the list is loaded again). */
    materialErrorInDialog(dialog: MaterialDialog, mc: MaterialsContext, err: MaterialError, retry: () => void): void {
        const m = strings.materials;
        const act = materialErrorAction(err);
        const seal = err.held ? this.researchSealAction(err.held)[0] : undefined;
        dialog.error(materialErrorText(err, mc.agent), act === 'reload'
            ? { label: m.reload, run: () => { dialog.close(); void this.reloadMaterialList(); } }
            : act === 'retry' ? { label: m.retry, run: retry }
            : seal ? { label: seal.label, run: () => this.researchSyncAction(seal.action), mark: this.researchSyncActionMark(seal.action) } : undefined);
    },

    /** The whole list again from the research (after it said a person or a file is gone). */
    async reloadMaterialList(): Promise<void> {
        const mc = this.materialsContext();
        if (!mc?.base) return;
        const res = await fetchMaterial(mc.base, { trees: mc.caps.trees });
        if (res.ok) await saveMaterialList(mc.treeId, res.value, { kind: 'all' });
    },

    /** An assign written and its answer remembered (the undo's requests run one after another). */
    async writeAssign(mc: MaterialsContext, req: AssignRequest): Promise<MaterialResult<AssignAnswer>> {
        const before = await this.researchHeadBeforeWrite(mc.researchId);
        const res = await assignMaterial(mc.base!, req);
        if (res.ok) {
            // The research's new head is this write's own: the tree stays in step with it.
            this.researchTakeOwnWriteHead(mc.researchId, before, res.value.head, res.value.parent);
            const batch = req.batch ? { id: req.batch, ...(req.add ? { add: req.add } : {}), ...(req.remove ? { remove: req.remove } : {}) } : undefined;
            await mergeAssignIntoCache(mc.treeId, res.value.files, res.value.people, batch);
        }
        return res;
    },

    /** Hide or restore files in the research; its new head taken as the tree's own (as writeAssign). */
    async writeHide(mc: MaterialsContext, req: HideRequest): Promise<MaterialResult<HideAnswer>> {
        const before = await this.researchHeadBeforeWrite(mc.researchId);
        const res = await hideMaterial(mc.base!, req);
        if (res.ok) this.researchTakeOwnWriteHead(mc.researchId, before, res.value.head, res.value.parent);
        return res;
    },

    /**
     * A toast's "Undo" of assigns, working in the toast (§4, 4d): "Undoing…", the requests in order, then
     * "Undone." there; a refusal that another try may change says so there with "Try again" (from the request it
     * stopped at); any other refusal goes to its own toast with its way on (Reload, the research's own way).
     */
    materialAssignUndo(mc: MaterialsContext, reqs: AssignRequest[]): ToastAction {
        let rest = reqs;
        return {
            label: strings.undo.undo, work: { label: strings.busy.reverting },
            run: async (): Promise<ToastWorkEnd | undefined> => {
                const failed = await writeOnce(`undo:${JSON.stringify(rest)}`, async () => {
                    for (let i = 0; i < rest.length; i++) {
                        const res = await this.writeAssign(mc, rest[i]);
                        if (!res.ok) {
                            rest = rest.slice(i);
                            return res.error;
                        }
                    }
                    rest = [];
                    this.refreshMaterialsWindow();
                    return 'done' as const;
                });
                // null: the same undo is written already (its own toast says its end).
                if (failed === 'done') return { ok: true, text: strings.busy.undone };
                if (!failed) return undefined;
                return this.materialWorkFailed(mc, failed, () => void this.materialAssignUndo(mc, rest).run());
            },
        };
    },

    /** A refusal of a toast's work: its sentence there when another try may change it, else its own toast (null). */
    materialWorkFailed(mc: MaterialsContext, err: MaterialError, retry: () => void): ToastWorkEnd | undefined {
        if (materialErrorAction(err) === 'retry') return { ok: false, text: materialErrorText(err, mc.agent), whole: true };
        this.materialErrorToast(mc, err, retry);
        return undefined;
    },

    // ==================== ASSIGN (5a) ====================

    openAssignDialog(mc: MaterialsContext, files: MaterialItem[], ctx: MaterialActionCtx): void {
        const m = strings.materials;
        const wholeBatch = ctx.batch && !ctx.folder ? ctx.batch : null;
        const batchNames = new Set(files.map(i => i.batch?.name ?? ''));
        const sub = wholeBatch ? m.assignWhat.batch(wholeBatch.name, wholeBatch.files)
            : files.length === 1 ? m.assignWhat.file(files[0].title)
                : batchNames.size === 1 && files[0].batch ? m.assignWhat.files(files.length, files[0].batch.name)
                    : m.assignWhat.filesOnly(files.length);
        const already = (refn: string) => wholeBatch
            ? (wholeBatch.persons ?? []).includes(refn)
            // The research's own people (spec 147 K3): one only at the tree's file can still be assigned there.
            : files.every(i => researchPersonsOf(i).includes(refn));
        const dialog = materialDialog({ title: m.assignTitle, sub, modifier: 'assign' });
        const host = h('div');
        host.id = PICKER_ID;
        dialog.body.appendChild(host);
        let chosen: PersonId[] = [];
        const confirm = button(m.assignN(0), 'is-primary', () => void run());
        confirm.disabled = true;
        dialog.foot.append(button(strings.buttons.cancel, '', () => dialog.close()), confirm);
        const picker = new MultiPersonPicker({
            containerId: PICKER_ID,
            multi: true,
            persons: DataManager.getAllPersons().filter(p => !p.isPlaceholder),
            max: MAX_PEOPLE,
            blocked: p => (researchPersonRef(p.refn) ? null : mc.agent ? m.noRefnPickResearch : m.noRefnPick),
            fixed: p => {
                const refn = researchPersonRef(p.refn);
                return !!refn && already(refn);
            },
            onChange: ids => {
                chosen = ids;
                confirm.textContent = m.assignN(ids.length);
                confirm.disabled = ids.length === 0;
                dialog.error(null);
            },
            noneLabel: m.noneChosen,
            removeLabel: m.removePerson,
            maxLabel: m.assignMax,
            fixedLabel: m.alreadyOn,
        });
        const close = dialog.close;
        dialog.close = () => { picker.destroy(); close(); };
        picker.focusInput();

        const run = async () => {
            const add = chosen.map(id => researchPersonRef(DataManager.getPerson(id)?.refn)).filter((r): r is string => !!r);
            if (!add.length) return;
            dialog.busy(true);
            dialog.error(null);
            const before = currentRecords(mc.treeId, files);
            const batchBefore = wholeBatch ? batchOf(mc.treeId, wholeBatch.id) ?? wholeBatch : null;
            const req: AssignRequest = wholeBatch ? { batch: wholeBatch.id, add } : { files: files.map(i => i.file!.id), add };
            const res = await this.writeAssign(mc, req);
            dialog.busy(false);
            if (!res.ok) {
                this.materialErrorInDialog(dialog, mc, res.error, () => void run());
                return;
            }
            dialog.close();
            let undo: AssignRequest[];
            let names: string[];
            let n: number;
            if (batchBefore) {
                const u = batchUndoRequest(batchBefore, add, []);
                undo = u ? [u] : [];
                names = add.filter(p => !(batchBefore.persons ?? []).includes(p)).map(p => this.materialPersonName(p));
                n = batchBefore.files;
            } else {
                undo = assignUndoRequests(before, res.value.files);
                const got = addedPersons(before, res.value.files, add);
                names = (got.length ? got : add).map(p => this.materialPersonName(p));
                n = files.length;
            }
            this.showToast(m.assignedToast(n, names.length ? names : add.map(p => this.materialPersonName(p))), TOAST_MS, {
                closable: true, kind: 'materials',
                ...(undo.length ? { action: this.materialAssignUndo(mc, undo) } : {}),
            });
            this.materialActionDone(ctx);
        };
    },

    // ==================== REMOVE A PERSON (5b) ====================

    /** One person off files: directly, or (on a file only through its batch) the bubble offers the whole batch. */
    removeMaterialPerson(mc: MaterialsContext, files: MaterialItem[], refn: string, ctx: MaterialActionCtx): void {
        const m = strings.materials;
        const name = this.materialPersonName(refn);
        const onlyViaBatch = files.length === 1 && files[0].viaBatch.includes(refn) && files[0].batch
            && !directPersons(files[0].file!).includes(refn);
        if (onlyViaBatch) {
            const item = files[0];
            const batch = batchOf(mc.treeId, item.batch!.id);
            const count = batch?.files ?? 1;
            const batchName = item.batch!.name;
            const dialog = materialDialog({ title: m.removeFromThis, modifier: 'bubble', bubbleAt: ctx.anchor });
            dialog.body.appendChild(h('p', 'mdlg-text', m.viaBatchText(name, batchName, count)));
            const go = button(m.removeFromBatch, 'is-primary', () => void run());
            dialog.foot.append(button(strings.buttons.cancel, '', () => dialog.close()), go);
            go.focus();
            ctx.settled?.();
            const run = async () => {
                dialog.busy(true);
                const res = await this.writeAssign(mc, { batch: item.batch!.id, remove: [refn] });
                dialog.busy(false);
                if (!res.ok) {
                    this.materialErrorInDialog(dialog, mc, res.error, () => void run());
                    return;
                }
                dialog.close();
                this.materialBatchRemovedToast(mc, item.batch!.id, batchName, refn, ctx);
            };
            return;
        }
        void this.removeFromFiles(mc, files, refn, ctx);
    },

    async removeFromFiles(mc: MaterialsContext, files: MaterialItem[], refn: string, ctx: MaterialActionCtx): Promise<void> {
        const key = `remove:${refn}:${files.map(i => i.file!.id).join(',')}`;
        try {
            await writeOnce(key, () => this.removeFromFilesNow(mc, files, refn, ctx));
        } finally {
            ctx.settled?.();
        }
    },

    async removeFromFilesNow(mc: MaterialsContext, files: MaterialItem[], refn: string, ctx: MaterialActionCtx): Promise<void> {
        const m = strings.materials;
        const name = this.materialPersonName(refn);
        const before = currentRecords(mc.treeId, files);
        const res = await this.writeAssign(mc, { files: files.map(i => i.file!.id), remove: [refn] });
        if (!res.ok) {
            const retry = (): void => void this.removeFromFiles(mc, files, refn, ctx);
            if (ctx.refused) ctx.refused(this.materialErrorEnd(mc, res.error, retry));
            else this.materialErrorToast(mc, res.error, retry);
            return;
        }
        const kept = res.value.kept.filter(k => k.person === refn);
        if (kept.length) {
            // Still there through the batch: offer that instead (no undo of the direct part).
            const batchId = kept[0].batch;
            const batchName = batchOf(mc.treeId, batchId)?.name ?? batchId;
            this.showToast(m.keptToast(kept.length, name, batchName), TOAST_MS, {
                closable: true, kind: 'materials',
                // Works in the toast (§4): "Removing…", then its end there with Undo.
                action: {
                    label: m.removeFromBatch, work: { label: strings.busy.removing, failed: strings.busy.errRefused },
                    run: () => this.removeFromWholeBatchInToast(mc, batchId, batchName, refn, ctx),
                },
            });
        } else {
            const undo = assignUndoRequests(before, res.value.files);
            const what = files.length === 1 ? files[0].title : m.assignWhat.filesOnly(files.length);
            // The tree's places of the person on those files go with it (1121), as the selection's Remove a person…:
            // one step without its own toast; this toast's Undo takes it back first.
            const tree = this.removeMaterialTreePlaces(files, refn);
            const action = undo.length ? this.materialAssignUndo(mc, undo) : null;
            const both: ToastAction | null = tree ? {
                label: strings.undo.undo, work: { label: strings.busy.reverting },
                run: async () => {
                    tree.undo();
                    if (action) return action.run();
                    this.refreshMaterialsWindow();
                    return { ok: true, text: strings.busy.undone };
                },
            } : action;
            this.showToast(m.removedToast(name, what), TOAST_MS, {
                closable: true, kind: 'materials',
                ...(both ? { action: both } : {}),
            });
        }
        this.materialActionDone(ctx);
    },

    /**
     * The person's (REFN) places on the tree's files among `files` (themselves, their facts and events), off in one
     * undo step without a toast of its own. Null: nothing was there. `undo` takes that step back while it is still
     * the last one (once).
     */
    removeMaterialTreePlaces(files: MaterialItem[], refn: string): { undo: () => void } | null {
        const person = DataManager.getAllPersons().find(p => researchPersonRef(p.refn) === refn);
        if (!person) return null;
        const ids = files.map(i => i.attachment).filter((a): a is NonNullable<typeof a> => !!a && !a.removed)
            .filter(a => a.places.some(p => placePersonId(p) === person.id)).map(a => a.id);
        if (!ids.length) return null;
        if (!DataManager.removeMediaPerson(ids, person.id, { silent: true }).length) return null;
        const step = DataManager.lastUndoDescription();
        this.afterMediaChange();
        let done = false;
        return {
            undo: () => {
                if (done) return;
                done = true;
                if (step && DataManager.lastUndoDescription() === step) {
                    DataManager.undo();
                    this.afterMediaChange();
                }
            },
        };
    },

    async removeFromWholeBatch(mc: MaterialsContext, batchId: string, batchName: string, refn: string, ctx: MaterialActionCtx): Promise<void> {
        await writeOnce(`batch-remove:${batchId}:${refn}`, async () => {
            const res = await this.writeAssign(mc, { batch: batchId, remove: [refn] });
            if (!res.ok) {
                this.materialErrorToast(mc, res.error, () => void this.removeFromWholeBatch(mc, batchId, batchName, refn, ctx));
                return;
            }
            this.materialBatchRemovedToast(mc, batchId, batchName, refn, ctx);
        });
    },

    /** "Remove from the whole batch" of a toast, working in it: its end there, Undo with it. */
    async removeFromWholeBatchInToast(mc: MaterialsContext, batchId: string, batchName: string, refn: string, ctx: MaterialActionCtx): Promise<ToastWorkEnd | undefined> {
        const res = await writeOnce(`batch-remove:${batchId}:${refn}`, () => this.writeAssign(mc, { batch: batchId, remove: [refn] }));
        if (!res) return undefined;
        if (!res.ok) return this.materialWorkFailed(mc, res.error, () => void this.removeFromWholeBatch(mc, batchId, batchName, refn, ctx));
        this.materialActionDone(ctx);
        return {
            ok: true, text: strings.materials.removedToast(this.materialPersonName(refn), batchName),
            action: this.materialAssignUndo(mc, [{ batch: batchId, add: [refn] }]),
        };
    },

    materialBatchRemovedToast(mc: MaterialsContext, batchId: string, batchName: string, refn: string, ctx: MaterialActionCtx): void {
        const undo: AssignRequest = { batch: batchId, add: [refn] };
        this.showToast(strings.materials.removedToast(this.materialPersonName(refn), batchName), TOAST_MS, {
            closable: true, kind: 'materials',
            action: this.materialAssignUndo(mc, [undo]),
        });
        this.materialActionDone(ctx);
    },

    /** A batch's ⋯ "Remove a person from the whole batch…": which of its people. */
    openBatchRemoveDialog(mc: MaterialsContext, batch: MaterialBatch, ctx: MaterialActionCtx): void {
        const m = strings.materials;
        const persons = batch.persons ?? [];
        if (!persons.length) return;
        const dialog = materialDialog({ title: m.batchRemoveTitle, sub: m.batchRemoveText(batch.name, batch.files) });
        const set = h('fieldset', 'mdlg-radios');
        set.appendChild(h('legend', '', m.f.persons));
        persons.forEach((refn, i) => {
            const label = h('label', 'mdlg-radio');
            const input = h('input');
            input.type = 'radio';
            input.name = 'mdlg-batch-person';
            input.value = refn;
            input.checked = i === 0;
            label.append(input, h('span', '', this.materialPersonName(refn)));
            set.appendChild(label);
        });
        dialog.body.appendChild(set);
        const go = button(m.removeFromBatch, 'is-danger', () => void run());
        dialog.foot.append(button(strings.buttons.cancel, '', () => dialog.close()), go);
        set.querySelector<HTMLInputElement>('input')?.focus();
        const run = async () => {
            const refn = set.querySelector<HTMLInputElement>('input:checked')?.value;
            if (!refn) return;
            dialog.busy(true);
            dialog.error(null);
            const res = await this.writeAssign(mc, { batch: batch.id, remove: [refn] });
            dialog.busy(false);
            if (!res.ok) {
                this.materialErrorInDialog(dialog, mc, res.error, () => void run());
                return;
            }
            dialog.close();
            this.materialBatchRemovedToast(mc, batch.id, batch.name, refn, ctx);
        };
    },

    // ==================== HIDE AND RESTORE (6a–6c) ====================

    openHideDialog(mc: MaterialsContext, files: MaterialItem[], ctx: MaterialActionCtx): void {
        const m = strings.materials;
        // Hide… is for material outside the tree; a file in the tree is removed from it instead (spec 102 §9).
        files = files.filter(i => !i.attachment?.places?.length);
        if (!files.length) return;
        // Asked from another dialog: it comes back when this one ends without a write (after one, below).
        let wrote = false;
        const dialog = materialDialog({ title: m.hideTitle(files.length), onClose: () => { if (!wrote) ctx.back?.(); } });
        // One file: the sentence names it; several: the general sentence.
        const one = files.length === 1 ? files[0] : null;
        const textEl = h('p', 'mdlg-text', one ? undefined : (mc.agent ? m.hideTextResearch : m.hideText));
        if (one) {
            // The name wraps between its parts (as in the viewer's title), not inside a word.
            const mark = '\u0000';
            const [before, after = ''] = (mc.agent ? m.hideTextOneResearch(mark) : m.hideTextOne(mark)).split(mark);
            textEl.append(before);
            appendBreakable(textEl, one.title);
            textEl.append(after);
        }
        dialog.body.appendChild(textEl);
        const set = h('fieldset', 'mdlg-radios');
        set.appendChild(h('legend', '', m.reasonLabel));
        for (const reason of ['unrelated', 'duplicate', 'none']) {
            const label = h('label', 'mdlg-radio');
            const input = h('input');
            input.type = 'radio';
            input.name = 'mdlg-hide-reason';
            input.value = reason;
            input.checked = reason === (ctx.hideReason ?? 'unrelated');
            label.append(input, h('span', '', m.reason[reason]));
            set.appendChild(label);
        }
        dialog.body.appendChild(set);
        const go = button(m.hideConfirm, 'is-primary', () => void run());
        dialog.foot.append(button(strings.buttons.cancel, '', () => dialog.close()), go);
        set.querySelector<HTMLInputElement>('input:checked')?.focus();
        const run = async () => {
            const value = set.querySelector<HTMLInputElement>('input:checked')?.value ?? 'unrelated';
            const reason = value === 'unrelated' || value === 'duplicate' ? value as HiddenReason : undefined;
            const ids = files.map(i => i.file!.id);
            dialog.busy(true);
            dialog.error(null);
            const res = await this.writeHide(mc, { files: ids, hidden: true, ...(reason ? { reason } : {}) });
            dialog.busy(false);
            if (!res.ok) {
                this.materialErrorInDialog(dialog, mc, res.error, () => void run());
                return;
            }
            wrote = true;
            dialog.close();
            await mergeIntoCache(mc.treeId, res.value.files, res.value.people);
            this.showToast((mc.agent ? m.hiddenToastResearch : m.hiddenToast)(files.length), TOAST_MS, {
                closable: true, kind: 'materials',
                // Undo works in the toast (B85): "Undoing…", then its end there.
                action: {
                    label: strings.undo.undo, work: { label: strings.busy.reverting },
                    run: () => undoInToast(said => this.writeHidden(mc, ids, false, undefined, said)),
                },
            });
            this.materialActionDone(ctx);
            ctx.back?.();
        };
    },

    /** Hide or restore files quietly (an undo); a refusal says so in a toast. */
    /** `said`: a refusal's words go there (a toast's Undo working in it) instead of a toast of their own. */
    async writeHidden(mc: MaterialsContext, ids: string[], hidden: boolean, reason: HiddenReason | undefined,
        said?: (text: string) => void): Promise<boolean> {
        const res = await writeOnce(`hidden:${hidden}:${reason ?? ''}:${ids.join(',')}`,
            () => this.writeHide(mc, { files: ids, hidden, ...(reason ? { reason } : {}) }));
        if (!res) return false;
        if (!res.ok) {
            if (said) said(materialErrorText(res.error, mc.agent));
            else this.materialErrorToast(mc, res.error, () => void this.writeHidden(mc, ids, hidden, reason));
            return false;
        }
        await mergeIntoCache(mc.treeId, res.value.files, res.value.people);
        this.refreshMaterialsWindow();
        return true;
    },

    async restoreMaterials(mc: MaterialsContext, files: MaterialItem[], ctx: MaterialActionCtx): Promise<void> {
        if (!files.length) return;
        const m = strings.materials;
        const ids = files.map(i => i.file!.id);
        const res = await writeOnce(`restore:${ids.join(',')}`, () => this.writeHide(mc, { files: ids, hidden: false }));
        if (!res) return;
        if (!res.ok) {
            this.materialErrorToast(mc, res.error, () => void this.restoreMaterials(mc, files, ctx));
            return;
        }
        await mergeIntoCache(mc.treeId, res.value.files, res.value.people);
        // Undo hides them again, each with the reason it had.
        const byReason = new Map<string, string[]>();
        for (const i of files) {
            const key = i.hidden?.reason ?? '';
            byReason.set(key, [...(byReason.get(key) ?? []), i.file!.id]);
        }
        this.showToast(m.restoredToast(files.length), TOAST_MS, {
            closable: true, kind: 'materials',
            action: {
                label: strings.undo.undo, work: { label: strings.busy.reverting },
                run: () => undoInToast(async said => {
                    for (const [reason, group] of byReason) {
                        if (!await this.writeHidden(mc, group, true, (reason || undefined) as HiddenReason | undefined, said)) return false;
                    }
                    return true;
                }),
            },
        });
        this.materialActionDone(ctx);
    },
});
