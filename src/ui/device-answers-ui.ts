/**
 * Answers with files and pages to read kept on a device of the home network until the research has them
 * (spec 157 K3.8): the sending from the forms, the later one once the computer answers, and their rows in
 * "Waiting on this device" (what waits, why, Send again / Open, Discard…).
 *
 * An answer goes again by itself. A reading does not: it is paid for, so its pages wait for "Open".
 */

import { strings } from '../strings.js';
import { uiModule } from './module.js';
import { showToast } from './toast.js';
import { inDeviceMode } from './device-mode-ui.js';
import { deviceDownNow } from './device-offline-ui.js';
import { deviceBridgeBase, researchDeviceAllows, researchDeviceState } from '../research-link.js';
import { WAITING_FILE_ACCEPT, waitingFileTaken, type WaitingAnswerSent } from '../research-waiting-write.js';
import { fileRefusedText } from '../waiting-file-refusal.js';
import {
    changeRefusedFile, deviceAnswers, deviceAnswerTasks, deviceReads, dropDeviceAnswer, dropDeviceRead, filesOfKept, holdSendable, keepDeviceAnswer, readAnswersKept,
    releaseDeviceAnswer, sendDeviceAnswer, type DeviceAnswer, type DeviceRead,
} from '../device/device-answers.js';

/** After a try that did not go through: the next one by itself no sooner (each status and event asks for one). */
const AGAIN_MS = 30_000;
const nextTry = new Map<string, number>();
/** Reads offered once in this page. */
let readsSaid = false;
let going = false;

const esc = (text: string): string => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const keyOf = (tree: string, task: string): string => `${tree}:${task}`;

/** The gateway takes a request's key (`X-Strom-Ask`); an older one refuses the header. */
export function deviceTakesAsk(): boolean {
    return researchDeviceState()?.actions.includes('ask') ?? false;
}

/** A kept answer in the list: its task, its files, why it waits, what can be done. */
export function deviceAnswerRowHtml(a: DeviceAnswer): string {
    const d = strings.device;
    const data = `data-tree="${esc(a.tree)}" data-task="${esc(a.task)}"`;
    // The file the research does not take: which one and why; taken out or replaced, the rest goes on (spec 157 N1).
    const bad = a.hold === 'file' ? a.photos[a.sent] : undefined;
    const why = bad && a.refused ? fileRefusedText(bad.name, a.refused) : d.answerState[a.hold ?? 'auto'];
    return `<div class="device-waiting-row" data-kept="answer"><span class="device-waiting-name">${esc(d.answerRow(a.what || a.task))}</span>`
        + `<span class="device-waiting-kinds">${esc(`${d.pendingFiles(a.photos.length)} · ${why}`)}</span>`
        + '<span class="device-waiting-acts">'
        + (a.hold && holdSendable(a.hold) ? `<button type="button" class="device-waiting-act" data-act="answer-again" ${data}>${esc(d.sendAgain)}</button>` : '')
        + (bad ? `<button type="button" class="device-waiting-act" data-act="answer-file-out" ${data}>${esc(d.fileTakeOut)}</button>`
            + `<button type="button" class="device-waiting-act" data-act="answer-file-new" ${data}>${esc(d.fileReplace)}</button>` : '')
        + `<button type="button" class="device-waiting-act is-discard" data-act="answer-discard" ${data}>${esc(strings.batch.discardDevice)}</button></span></div>`;
}

/** Pages kept for reading in the list (`open`: their research is the open one and reads now). */
export function deviceReadRowHtml(r: DeviceRead, open: boolean): string {
    const d = strings.device;
    const data = `data-tree="${esc(r.tree)}" data-id="${esc(r.id)}"`;
    return `<div class="device-waiting-row" data-kept="read"><span class="device-waiting-name">${esc(d.readRow)}</span>`
        + `<span class="device-waiting-kinds">${esc(`${d.pendingFiles(r.photos.length)} · ${d.readState}`)}</span>`
        + '<span class="device-waiting-acts">'
        + (open ? `<button type="button" class="device-waiting-act" data-act="read-open" ${data}>${esc(d.readOpen)}</button>` : '')
        + `<button type="button" class="device-waiting-act is-discard" data-act="read-discard" ${data}>${esc(strings.batch.discardDevice)}</button></span></div>`;
}

export const deviceAnswersMethods = uiModule({
    /**
     * An answer with its files from this device: kept first, then sent. Null: not this way (not a device, no files,
     * or a storage that did not take them) — the caller sends it as it is. `kept`: it waits here and goes by itself,
     * or for the person in "Waiting on this device". Else how the send went, nothing kept.
     */
    async sendAnswerKept(a: Pick<DeviceAnswer, 'tree' | 'task' | 'what' | 'text' | 'expect' | 'answerEdit' | 'sent'>, files: readonly File[],
        maxBytes?: number | null): Promise<'kept' | { refused: string } | WaitingAnswerSent | null> {
        if (!inDeviceMode()) return null;
        // One answer of a task waits at a time: another would overwrite it, or arrive before it.
        if ((await deviceAnswerTasks(a.tree)).has(a.task)) return { refused: strings.device.answerWaits };
        if (!files.length || !await keepDeviceAnswer(a, files)) return null;
        const res = await sendDeviceAnswer(deviceBridgeBase(a.tree), a.tree, a.task, { ask: deviceTakesAsk(), maxBytes });
        // Null: another window took it over, or it was discarded there.
        if (res?.kind === 'saved') {
            this.deviceKeptChanged();
            return res.sent;
        }
        if (res?.kind === 'held' && res.hold !== 'unsure') {
            // The form stands open with the text and the files: it says why, nothing waits besides.
            await dropDeviceAnswer(a.tree, a.task);
            this.deviceKeptChanged();
            return res.sent;
        }
        nextTry.set(keyOf(a.tree, a.task), Date.now() + AGAIN_MS);
        this.deviceKeptChanged();
        if (res) this.deviceKeptToast(res.kind === 'held' ? strings.device.answerUnsure : strings.device.answerKept);
        return 'kept';
    },

    /** A toast about what waits here, the list one click away. */
    deviceKeptToast(text: string): void {
        showToast(text, 9000, { kind: 'device-kept', action: { label: strings.device.pendingShow, run: () => void this.showDeviceWaiting() } });
    },

    /**
     * The answers of a research kept here go again (its status just answered, or the connection is back: `now`).
     * Only where the gateway takes files for a task; else they wait on.
     */
    async deviceAnswersGo(tree: string, opts: { now?: boolean } = {}): Promise<void> {
        if (!inDeviceMode() || going || deviceDownNow() || !researchDeviceState()?.trees.includes(tree)) return;
        going = true;
        try {
            // The rows again when other tasks have an answer here.
            if (await readAnswersKept() && this.phoneResearchActive()) this.renderPhoneResearch();
            if (researchDeviceAllows('waiting-file')) {
                for (const a of await deviceAnswers()) {
                    const key = keyOf(a.tree, a.task);
                    if (a.tree !== tree || a.hold || (!opts.now && (nextTry.get(key) ?? 0) > Date.now())) continue;
                    nextTry.set(key, Date.now() + AGAIN_MS);
                    const res = await sendDeviceAnswer(deviceBridgeBase(tree), tree, a.task, { ask: deviceTakesAsk() });
                    if (!res) continue;
                    if (res.kind === 'waits') {
                        // The computer went away again: the rest waits with it.
                        if (res.sent.res.ok === false && res.sent.res.code === 'network') break;
                        continue;
                    }
                    nextTry.delete(key);
                    this.deviceKeptChanged();
                    if (res.kind === 'saved') {
                        showToast(strings.device.answerSent(a.what || a.task), 6000, { kind: 'device-kept' });
                        void this.refreshPhoneResearch();
                    } else this.deviceKeptToast(res.hold === 'unsure' ? strings.device.answerUnsure : strings.device.answerHeld);
                }
            }
            if (!readsSaid && (await deviceReads()).some(r => r.tree === tree)) {
                readsSaid = true;
                this.deviceKeptToast(strings.device.readWaits);
            }
        } finally {
            going = false;
        }
    },

    /** Something kept, sent or discarded: the rows, the phone's strip, the quiet line and the open list again. */
    deviceKeptChanged(): void {
        void (async () => {
            await readAnswersKept();
            if (this.phoneResearchActive()) this.renderPhoneResearch();
            this.phoneQueueChanged();
            void this.renderDeviceQline();
            void this.renderDeviceWaiting();
        })();
    },

    /** The rows of the answers and pages kept here ('' none). */
    async deviceKeptRowsHtml(): Promise<string> {
        const open = this.researchOriginalsLink()?.researchId;
        const reads = await deviceReads();
        const readable = !deviceDownNow() && reads.length > 0 && !!this.readDocumentAccepts();
        return (await deviceAnswers()).map(deviceAnswerRowHtml).join('')
            + reads.map(r => deviceReadRowHtml(r, readable && r.tree === open)).join('');
    },

    /** A row's action of "Waiting on this device"; false: not one of these. */
    deviceKeptClick(btn: HTMLElement): boolean {
        const { act, tree = '', task = '', id = '' } = btn.dataset;
        switch (act) {
            case 'answer-again': void this.sendKeptAgain(tree, task); return true;
            case 'answer-file-out': void this.changeKeptFile(tree, task, null); return true;
            case 'answer-file-new': this.replaceKeptFile(tree, task); return true;
            case 'answer-discard': void this.discardKept(() => dropDeviceAnswer(tree, task)); return true;
            case 'read-discard': void this.discardKept(() => dropDeviceRead({ tree, id })); return true;
            case 'read-open': void this.openKeptRead(tree, id); return true;
            default: return false;
        }
    },

    async sendKeptAgain(tree: string, task: string): Promise<void> {
        if (!await releaseDeviceAnswer(tree, task)) return;
        this.deviceKeptChanged();
        await this.deviceAnswersGo(tree, { now: true });
    },

    /** The file the research does not take replaced (null: taken out): the answer goes on at once. */
    async changeKeptFile(tree: string, task: string, file: File | null): Promise<void> {
        if (!await changeRefusedFile(tree, task, file)) return;
        this.deviceKeptChanged();
        await this.deviceAnswersGo(tree, { now: true });
    },

    /** "Replace file…": the device's own choice of a file. */
    replaceKeptFile(tree: string, task: string): void {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = WAITING_FILE_ACCEPT;
        input.hidden = true;
        input.className = 'device-waiting-file';
        input.addEventListener('change', () => {
            const file = input.files?.[0];
            input.remove();
            if (!file) return;
            if (waitingFileTaken(file)) void this.changeKeptFile(tree, task, file);
            else showToast(strings.live.waitingWrite.fileType, 6000, { kind: 'waiting-failed' });
        });
        // One at a time: a choice left without a file leaves its field behind.
        document.querySelectorAll('.device-waiting-file').forEach(el => el.remove());
        document.body.appendChild(input);
        input.click();
    },

    async discardKept(drop: () => Promise<void>): Promise<void> {
        const b = strings.batch;
        const asked = this.showConfirm(strings.device.discardKeptText, b.discardDeviceAsk, {
            confirmLabel: b.discardDeviceOk, cancel: strings.buttons.cancel, variant: 'danger',
        });
        document.getElementById('confirmation-modal')?.classList.add('over-sheet');
        if (!await asked) return;
        await drop();
        this.deviceKeptChanged();
    },

    /** "Open": the reading's dialog with the pages kept here; reading starts only there. */
    async openKeptRead(tree: string, id: string): Promise<void> {
        const read = (await deviceReads()).find(r => r.tree === tree && r.id === id);
        if (!read) return;
        this.closeDeviceWaiting();
        this.showReadDocumentDialog({ files: filesOfKept(read.photos), ...(read.person ? { personId: read.person } : {}), kept: read });
    },
});
