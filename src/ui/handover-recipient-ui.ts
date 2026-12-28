/**
 * A task from another person or computer (spec 201, A2): its file recognised by its inside, and the dialog "Open the
 * task" — what the file is, the research on this computer that opens it (or why none can now), the new small research
 * and the way to it. A file that is no task is said with one sentence and nothing is written.
 */

import { focusBack } from './handover-focus.js';
import { recognizeHandoverFile, type HandoverFileSaid } from '../task-handover-file.js';
import { newHandoverAsk, postHandover, putHandoverFile, readHandoverFile, readHandoverJob, type HandoverAnswer } from '../task-handover-bridge.js';
import type { HandoverFile, HandoverJob, HandoverRefused } from '../task-handover.js';
import { fileTaskWords, HANDOVER_STROM, handoverFileText, handoverOffered, handoverRefusedText, handoverSize, handoverUnsure } from '../task-handover-view.js';
import { parseLiveBridge, researchHandoverUrl, researchLinkMark, researchSchemeUrl } from '../research-link.js';
import { announcedResearchLinks, announcedResearchScheme, isBridgelessWindow, researchLinksEnabled, storedResearchBridge } from '../research-device.js';
import { momentDayShown } from '../research-waiting-write.js';
import { sha256OfBlob } from '../sha256.js';
import { getCurrentLanguage, strings } from '../strings.js';
import { DataManager } from '../data.js';
import { isZipFileName } from '../drop-route.js';
import { TreeManager } from '../tree-manager.js';
import type { TreeId } from '../types.js';
import { spinEl } from './busy.js';
import { inDeviceMode } from './device-mode-ui.js';
import { button, whereOf, type Where } from './handover-give-ui.js';
import { INSTALL_URL } from './help-ui.js';
import { uiModule } from './module.js';
import { normalizeModal } from './modal-skeleton.js';
import { barEl, setBarShare } from './prog-bar.js';
import { setResearchActionLabel } from './research-open-mark.js';
import { researchStatusNow } from './research-sync-ui.js';
import { el, researchHere, researchSession } from './research-ui.js';

export const HANDOVER_IN_ID = 'handover-in-modal';
/** Where the research made of a task opens once it is followed: at its overview (another tab reads it too). */
const GO_KEY = 'strom-handover-go';
const GO_MS = 10 * 60_000;
/** How long a research here is asked whether it runs. */
const ASK_MS = 2500;
const JOB_EVERY_MS = 1000;
const JOB_SILENT_MAX = 6;
/** The tasks of one file shown whole; the rest is a number. */
const TASKS_SHOWN = 3;

type Step =
    /** The file is read, then the research looks at it. */
    | 'reading' | 'checking'
    /** From a device it goes there by blocks, with how much is there. */
    | 'uploading'
    | 'task' | 'making' | 'done' | 'failed'
    /** A result of a task of another research. */
    | 'elsewhere'
    /** The file is no task, or no research here can open it: a sentence. */
    | 'said' | 'none' | 'older' | 'down'
    /** No file yet: a sentence and the choice of one. */
    | 'pick';

interface Open {
    /** None only at `pick`. */
    file: File | null;
    /** What the file said it is, before a research looked at it. */
    kind: HandoverFileSaid['kind'];
    step: Step;
    /** The sentence of `said`. */
    text: string;
    where: Where | null;
    /** Asked at a task of this research (a device has only that one): no other is looked for. */
    at: Where | null;
    /** The upload under way: a closed dialog ends it (what is there already stays for the next one). */
    sent: { abort: AbortController; done: number } | null;
    sha: string;
    seen: HandoverFile | null;
    ask: string;
    sending: boolean;
    jobId: string;
    note: string;
    refused: HandoverRefused | null;
    research: { id: string; name: string; already: boolean } | null;
}

let open: Open | null = null;
let openedFrom: HTMLElement | null = null;

const L = (): typeof strings.live.handover => strings.live.handover;
const lang = (): ReturnType<typeof getCurrentLanguage> => getCurrentLanguage();
const dayText = (iso: string): string => momentDayShown(iso, Date.now(), lang());

/** A refusal of opening: the file gone from the research's side has its own sentence here. */
function refusedText(r: HandoverRefused): string {
    return r.code === 'handover.file-gone' ? L().errFileGone : handoverRefusedText(r, lang(), dayText);
}

/** The research that opened a file goes to its overview once followed. */
function noteHandoverGo(id: string): void {
    try { localStorage.setItem(GO_KEY, JSON.stringify({ id, at: Date.now() })); } catch { /* the overview opens by hand */ }
}

/** Whether this research was just made of a task and its overview should open; asked once. */
export function takeHandoverGo(id: string): boolean {
    try {
        const said = JSON.parse(localStorage.getItem(GO_KEY) ?? 'null') as { id?: unknown; at?: unknown } | null;
        if (!said || typeof said.at !== 'number') return false;
        const fresh = Math.abs(Date.now() - said.at) < GO_MS;
        if (!fresh || said.id === id) localStorage.removeItem(GO_KEY);
        return fresh && said.id === id;
    } catch {
        return false;
    }
}

/** The researches this browser knows: the open one first. */
function knownResearches(): { id: string; treeId: TreeId; name: string }[] {
    const now = DataManager.getCurrentTreeId();
    const out: { id: string; treeId: TreeId; name: string }[] = [];
    const trees = TreeManager.getVisibleTrees().filter(t => !!t.research?.id && TreeManager.canSendToResearch(t.id));
    for (const t of [...trees].sort((a, b) => Number(b.id === now) - Number(a.id === now))) {
        if (!out.some(x => x.id === t.research!.id)) out.push({ id: t.research!.id, treeId: t.id, name: t.name });
    }
    return out;
}

export const handoverRecipientMethods = uiModule({
    // ==================== A FILE THROWN IN ====================

    /** The open tree's research takes tasks of others: the file is offered in the Research menu. */
    handoverHere(): boolean {
        if (inDeviceMode() || isBridgelessWindow()) return false;
        const s = researchSession();
        if (s && !s.ended && s.treeId === DataManager.getCurrentTreeId()) return handoverOffered(s);
        const id = this.activeResearchId();
        return !!id && handoverOffered(researchStatusNow(id));
    },

    /**
     * What a single dropped zip is, when it is this dialog's to say; null: it goes on as any other file. A task and a result always;
     * the other kinds only where the research takes tasks, and an ordinary zip stays material where materials are taken.
     */
    async handoverFileFor(file: File): Promise<HandoverFileSaid | null> {
        if (!isZipFileName(file.name) || inDeviceMode() || isBridgelessWindow() || DataManager.isViewMode()) return null;
        let said: HandoverFileSaid;
        try { said = await recognizeHandoverFile(file); } catch { return null; }
        if (said.kind === 'task' || said.kind === 'result') return said;
        if (!this.handoverHere()) return null;
        return (said.kind === 'foreign' || said.kind === 'none') && this.batchAvailable() ? null : said;
    },

    /** "Open a file…" of the Research menu: a file picked is always answered. */
    researchActionOpenFile(at?: Where): void {
        const from = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        document.getElementById('handover-in-file')?.remove();
        const input = el('input');
        input.type = 'file';
        input.id = 'handover-in-file';
        input.accept = '.zip,application/zip';
        input.hidden = true;
        input.setAttribute('aria-label', L().menuOpen);
        input.onchange = () => {
            const file = input.files?.[0];
            input.remove();
            if (!file) return;
            void recognizeHandoverFile(file).catch((): HandoverFileSaid => ({ kind: 'broken' })).then(said => this.showHandoverOpen(file, said, from, '', at));
        };
        input.addEventListener('cancel', () => input.remove());
        document.body.appendChild(input);
        input.click();
    },

    /** "Accept the result…" at a task handed over: its file is asked for. */
    handoverAcceptOpen(_task: string, at?: Where): void { this.researchActionOpenFile(at); },

    /** A result asked for where no file can be chosen right away (the overview's own window, a rest without its file). */
    showHandoverPick(text = L().acceptOpenHint, at?: Where): void {
        this.showHandoverOpen(null, { kind: 'result' }, null, text, at);
    },

    // ==================== THE DIALOG ====================

    showHandoverOpen(file: File | null, said: HandoverFileSaid, from?: HTMLElement | null, pick = '', at?: Where): void {
        this.closeHandoverOpen();
        openedFrom = from ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
        // A task is opened on the computer with the research: from a device it is not even uploaded.
        const text = !file ? pick : said.kind === 'task' && inDeviceMode() ? L().openPhone : handoverFileText(said, lang());
        const o: Open = {
            file, kind: said.kind, step: !file ? 'pick' : text === null ? 'reading' : 'said', text: text ?? '', where: null, at: at ?? null, sent: null, sha: '', seen: null, ask: newHandoverAsk(), sending: false,
            jobId: '', note: '', refused: null, research: null,
        };
        open = o;
        const overlay = el('div', 'modal-overlay active');
        overlay.id = HANDOVER_IN_ID;
        const modal = overlay.appendChild(el('div', 'modal modal--md handover-modal'));
        modal.setAttribute('role', 'dialog');
        modal.dataset.dialogKind = 'action';
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'handover-in-title');
        modal.appendChild(el('div', 'modal-header')).id = 'handover-in-head';
        modal.appendChild(el('div', 'handover-body')).id = 'handover-in-body';
        modal.appendChild(el('div', 'buttons')).id = 'handover-in-foot';
        document.body.appendChild(overlay);
        this.pushDialog(HANDOVER_IN_ID);
        normalizeModal(modal);
        this.renderHandoverOpen();
        if (o.step === 'reading') void this.handoverOpenRead(o);
    },

    /** The dialog goes; a research being made goes on (its end is said below). */
    closeHandoverOpen(): void {
        const overlay = document.getElementById(HANDOVER_IN_ID);
        open?.sent?.abort.abort();
        open = null;
        if (!overlay) return;
        overlay.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== HANDOVER_IN_ID);
        focusBack(openedFrom);
        openedFrom = null;
    },

    handoverOpenStep(o: Open, step: Step): void {
        o.step = step;
        if (open === o) this.renderHandoverOpen();
    },

    renderHandoverOpen(): void {
        const o = open;
        const modal = document.querySelector<HTMLElement>(`#${HANDOVER_IN_ID} .modal`);
        const head = document.getElementById('handover-in-head');
        const body = document.getElementById('handover-in-body');
        const foot = document.getElementById('handover-in-foot');
        if (!o || !modal || !head || !body || !foot) return;
        const t = L();
        modal.dataset.step = o.step;
        // The result of a task is taken over where the task left from: its own words, up to its overview.
        const result = o.kind === 'result';
        const heading = el('div', 'handover-heading');
        const h2 = heading.appendChild(el('h2', '', o.step === 'said' ? t.fileTitle : o.step === 'failed' ? (result ? t.acceptFailedTitle : t.openFailedTitle) : result ? t.acceptTitle : (o.seen?.tasks.length ?? 0) > 1 ? t.openTitleMany : t.openTitle));
        h2.id = 'handover-in-title';
        if (o.file) heading.appendChild(el('p', 'handover-sub', o.file.name));
        const x = button('close-btn', '×', 'handover-in-x', () => this.closeHandoverOpen());
        x.setAttribute('aria-label', strings.buttons.close);
        head.replaceChildren(heading, x);
        body.replaceChildren();
        foot.replaceChildren();
        const note = foot.appendChild(el('span', 'research-send-dialog-note handover-note', o.note));
        note.id = 'handover-in-note';
        note.setAttribute('role', 'status');
        note.hidden = !o.note;
        const lead = (text: string): HTMLElement => {
            const p = body.appendChild(el('p', 'handover-lead', text));
            p.setAttribute('role', 'status');
            return p;
        };
        const wait = (text: string): void => {
            const p = body.appendChild(el('p', 'handover-lead handover-running'));
            p.setAttribute('role', 'status');
            p.append(spinEl(14), el('span', '', text));
        };
        const close = (label = t.close, primary = false): HTMLButtonElement => {
            const b = foot.appendChild(button(primary ? 'primary' : 'secondary', label, 'handover-in-close', () => this.closeHandoverOpen()));
            b.setAttribute('data-dismiss', '');
            return b;
        };
        const again = (run: () => void, primary = true): void => { foot.appendChild(button(primary ? 'primary' : 'secondary', t.retry, 'handover-in-retry', run)); };
        const readAgain = (): void => { void this.handoverOpenRead(o); };
        switch (o.step) {
            case 'reading': wait(t.openReading); close(t.cancel); break;
            case 'uploading': this.drawHandoverUploading(o, body, wait); close(t.cancel); break;
            case 'checking': wait(t.openChecking); close(t.cancel); break;
            case 'pick':
                lead(o.text);
                close();
                foot.appendChild(button('primary', t.menuOpen, 'handover-in-pick', () => this.researchActionOpenFile(o.at ?? undefined)));
                break;
            case 'said': lead(o.text); close(t.close, true); break;
            case 'none': {
                lead(result ? t.acceptNone : t.openNoResearch);
                body.appendChild(el('p', 'handover-quiet', t.openNeed(HANDOVER_STROM)));
                close();
                const a = foot.appendChild(el('a', 'btn primary handover-in-guide', `${t.installGuide} ↗`));
                a.id = 'handover-in-guide';
                a.href = INSTALL_URL;
                a.target = '_blank';
                a.rel = 'noopener';
                a.title = t.newWindow;
                a.setAttribute('aria-label', `${t.installGuide}, ${t.newWindow}`);
                if (!result) this.drawHandoverByTerminal(body, foot, a, false);
                break;
            }
            case 'older':
                lead(t.openOlder(HANDOVER_STROM));
                close();
                foot.appendChild(button('secondary', t.howUpdate, 'handover-in-update', () => this.showResearchUpdateHelp()));
                again(readAgain);
                break;
            case 'down': {
                lead(result ? t.acceptDown : t.openDown);
                close();
                const url = this.handoverRunUrl();
                if (url) {
                    const run = foot.appendChild(button('primary', '', 'handover-in-run', () => void this.launchResearchLink(url, 'terminal', run)));
                    setResearchActionLabel(run, t.openRun, researchLinkMark('open'));
                }
                again(readAgain, !url);
                if (!result) this.drawHandoverByTerminal(body, foot, foot.querySelector('.primary'), true);
                break;
            }
            case 'task': this.drawHandoverOpenTask(o, body, foot); break;
            case 'elsewhere': this.drawHandoverElsewhere(o, lead, body, foot, close); break;
            case 'making':
                wait(t.openMaking);
                close(t.close, true);
                break;
            case 'done': {
                const r = o.research!;
                lead(r.already ? t.openAlready(r.name) : t.openDone(r.name));
                const go = this.handoverCanGo(r.id);
                close(t.close, !go);
                if (go) {
                    const b = foot.appendChild(button('primary', t.openGo, 'handover-in-go', () => void this.handoverGo(r.id)));
                    if (go === 'link') setResearchActionLabel(b, t.openGo, researchLinkMark('live'));
                }
                break;
            }
            case 'failed': {
                const r = o.refused!;
                const unsure = handoverUnsure(r);
                lead(unsure ? (inDeviceMode() ? t.uploadLost : result ? t.acceptDown : t.openUnsure) : refusedText(r));
                if (!unsure) body.appendChild(el('p', 'handover-quiet', result ? t.nothingWritten : t.openNothing));
                const more = unsure || ['disk.full', 'research.busy', 'handover.busy', 'handover.interrupted', 'handover.failed', 'handover.person', 'unpaired', 'handover.file-gone', 'unknown'].includes(r.code);
                close(t.close, !more);
                if (more) again(() => this.handoverOpenRetry());
                break;
            }
        }
        (foot.querySelector<HTMLElement>('.primary') ?? foot.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
    },

    /** From a device the file goes by blocks through the gateway: how much of it is there. */
    drawHandoverUploading(o: Open, body: HTMLElement, wait: (text: string) => void): void {
        wait(L().uploading);
        const box = body.appendChild(el('div', 'handover-upload'));
        const bar = box.appendChild(barEl(0));
        bar.id = 'handover-in-bar';
        bar.removeAttribute('aria-hidden');
        bar.setAttribute('role', 'progressbar');
        bar.setAttribute('aria-label', L().uploading);
        bar.setAttribute('aria-valuemin', '0');
        bar.setAttribute('aria-valuemax', '100');
        box.appendChild(el('span', 'handover-quiet')).id = 'handover-in-sum';
        body.appendChild(el('p', 'handover-quiet', L().uploadNote));
        this.handoverUploaded(o);
    },

    /** More of the file is there: only the bar and its sum change. */
    handoverUploaded(o: Open): void {
        const bar = document.getElementById('handover-in-bar');
        const sum = document.getElementById('handover-in-sum');
        const total = o.file?.size ?? 0;
        if (open !== o || !bar || !sum || !total) return;
        const done = Math.min(o.sent?.done ?? 0, total);
        setBarShare(bar, done / total);
        bar.setAttribute('aria-valuenow', String(Math.floor(done / total * 100)));
        sum.textContent = L().uploadSum(handoverSize(done, lang()), handoverSize(total, lang()));
    },

    /**
     * No research runs to take the file: its terminal opens it, by a link (`before` it stands) and by hand. The way by hand
     * goes only where a research here said that it knows the link; one that may not know it would open nothing. The research proves nothing for this link, so its
     * end says nothing either (a terminal may well be open).
     */
    drawHandoverByTerminal(body: HTMLElement, foot: HTMLElement, before: Element | null, known: boolean): void {
        if (!researchHere()) return;
        const t = L();
        const sure = known && announcedResearchLinks().includes('handover');
        const link = researchLinksEnabled();
        if (link && known) body.appendChild(el('p', 'handover-quiet', t.openByLinkSays));
        if (!sure || !link) {
            const p = body.appendChild(el('p', 'handover-quiet', `${known ? t.openByHand : t.openHereToo} `));
            p.id = 'handover-in-by-hand';
            p.append(el('code', '', 'strom unpack'));
        }
        if (!link) return;
        const url = researchHandoverUrl(announcedResearchScheme());
        const b = button('secondary', '', 'handover-in-terminal', () => void this.launchResearchLink(url, 'terminal', b, { quietLimit: true }));
        setResearchActionLabel(b, t.openByLink, researchLinkMark('handover'));
        foot.insertBefore(b, before);
    },

    /** What is in the file, in the sender's words, and what opening it does. */
    drawHandoverOpenTask(o: Open, body: HTMLElement, foot: HTMLElement): void {
        const t = L();
        const f = o.seen!;
        const many = f.tasks.length > 1;
        body.appendChild(el('p', 'handover-lead', many ? t.openLeadMany(f.tasks.length) : t.openLead));
        const said = body.appendChild(el('div', 'handover-said'));
        for (const task of f.tasks.slice(0, TASKS_SHOWN)) {
            const w = fileTaskWords(task);
            // Another person's text: only as text, never a link.
            said.appendChild(el('p', 'handover-quote', w.name));
            if (w.words) said.appendChild(el('p', 'handover-quiet handover-file-words', t.quote(w.words.cut ? `${w.words.text}…` : w.words.text)));
        }
        if (f.tasks.length > TASKS_SHOWN) said.appendChild(el('p', 'handover-quiet', t.openMore(f.tasks.length - TASKS_SHOWN)));
        said.appendChild(el('p', 'handover-quiet', t.from(f.from, f.since ? dayText(f.since) : '')));
        const c = f.counts;
        const stats = el('div', 'structure-stats gift-stats handover-stats');
        const stat = (n: number | undefined, label: (n: number) => string): void => {
            if (n === undefined) return;
            const d = stats.appendChild(el('div', 'structure-stat'));
            d.append(el('b', '', n.toLocaleString(lang())), el('span', '', label(n)));
        };
        stat(c.full, t.statFull);
        if (c.named) stat(c.named, () => t.statName);
        stat(c.sources, t.statSources);
        stat(c.scans, t.statScans);
        if (stats.childElementCount) body.appendChild(stats);
        body.appendChild(el('p', 'handover-quiet', t.archivesAgain));
        const cancel = foot.appendChild(button('secondary', t.cancel, 'handover-in-close', () => this.closeHandoverOpen()));
        cancel.setAttribute('data-dismiss', '');
        const go = foot.appendChild(button('primary', t.openDo, 'handover-in-do', () => void this.handoverOpenDo(o)));
        if (o.sending) {
            go.setAttribute('aria-disabled', 'true');
            go.prepend(spinEl(14), ' ');
        }
    },

    /** A result of a task of another research: nothing written, the way to that one when it is here. */
    drawHandoverElsewhere(o: Open, lead: (text: string) => HTMLElement, body: HTMLElement, foot: HTMLElement, close: (label?: string, primary?: boolean) => HTMLButtonElement): void {
        const t = L();
        const r = o.seen?.research;
        lead(t.acceptOther(r?.name ?? ''));
        const go = r?.id ? this.handoverCanGo(r.id) : null;
        close(t.close, !go);
        if (!go || !r) return;
        const label = t.acceptOtherGo(r.name || TreeManager.getVisibleTrees().find(x => x.research?.id === r.id)?.name || '');
        const b = foot.appendChild(button('primary', label, 'handover-in-go', () => void this.handoverElsewhereGo(o, r.id)));
        if (go === 'link') {
            setResearchActionLabel(b, label, researchLinkMark('live'));
            body.appendChild(el('p', 'handover-quiet', t.acceptOtherHint));
        }
    },

    /** To the research the result belongs to; its tree here: the same file is offered to it right away. */
    async handoverElsewhereGo(o: Open, id: string): Promise<void> {
        const tree = TreeManager.getVisibleTrees().find(x => x.research?.id === id);
        if (!tree) {
            await this.handoverGo(id);
            return;
        }
        this.closeHandoverOpen();
        if (DataManager.getCurrentTreeId() !== tree.id) await this.switchToTree(tree.id, { follow: false, el: null });
        await this.startFollowLive('menu', id);
        this.showHandoverOpen(o.file, { kind: 'result' }, null);
    },

    // ==================== WHICH RESEARCH OPENS IT ====================

    /** A research here that takes tasks: the followed one, else the first known one that runs; else why none can. */
    async handoverOpenWhere(at?: Where | null): Promise<Where | 'none' | 'older' | 'down'> {
        if (at) return at;
        const s = researchSession();
        if (s && !s.ended && (s.lostSince ?? null) === null && handoverOffered(s, inDeviceMode())) return whereOf(s);
        // A device has one research, the one it is paired with, and starts none.
        if (inDeviceMode()) return 'down';
        const known = knownResearches();
        const said = await Promise.all(known.map(async k => {
            const base = parseLiveBridge(storedResearchBridge(k.id)?.base)?.base;
            return { ...k, base, status: base ? await this.askResearchBridge(k.id, ASK_MS) : null };
        }));
        const ready = said.find(x => handoverOffered(x.status));
        if (ready) return { base: ready.base!, researchId: ready.id, treeId: ready.treeId, name: ready.status?.name || ready.name, features: ready.status?.features ?? null };
        if (said.some(x => x.status)) return 'older';
        return said.some(x => x.base) || (researchHere() && announcedResearchLinks().length > 0) ? 'down' : 'none';
    },

    /** The link that starts a research here that does not run ('' none known). */
    handoverRunUrl(): string {
        const k = knownResearches()[0];
        if (!k || !researchHere() || !researchLinksEnabled() || !announcedResearchLinks().includes('open')) return '';
        return researchSchemeUrl('open', { tree: k.id }, announcedResearchScheme()) ?? '';
    },

    /** The file read here, put aside in the research and looked at there: nothing of it is written yet. */
    async handoverOpenRead(o: Open): Promise<void> {
        o.refused = null;
        o.note = '';
        this.handoverOpenStep(o, 'reading');
        const where = await this.handoverOpenWhere(o.at);
        if (open !== o) return;
        if (typeof where === 'string') {
            this.handoverOpenStep(o, where);
            return;
        }
        o.where = where;
        const { file } = o;
        if (!file) return;
        try {
            o.sha ||= await sha256OfBlob(file);
        } catch {
            // Moved or changed on the disk since it was dropped.
            o.text = L().fileBroken;
            this.handoverOpenStep(o, 'said');
            return;
        }
        if (open !== o) return;
        const device = inDeviceMode();
        o.sent = { abort: new AbortController(), done: 0 };
        this.handoverOpenStep(o, device ? 'uploading' : 'checking');
        const put = await putHandoverFile(where.base, file, o.sha, file.name, {
            signal: o.sent.abort.signal, ...(device ? { onProgress: (done: number) => { if (o.sent) o.sent.done = done; this.handoverUploaded(o); } } : {}),
        });
        o.sent = null;
        if (open !== o) return;
        if (device && put.ok) this.handoverOpenStep(o, 'checking');
        const r: HandoverAnswer<HandoverFile> = put.ok ? await readHandoverFile(where.base, o.sha) : put;
        if (open !== o) return;
        if (!r.ok) {
            this.handoverOpenRefused(o, r.refused);
            return;
        }
        const f = r.value;
        o.seen = f;
        if (f.kind === 'result') {
            if (f.research?.here === false) {
                this.handoverOpenStep(o, 'elsewhere');
                return;
            }
            const from = openedFrom;
            this.closeHandoverOpen();
            this.showHandoverAccept({ where, sha: o.sha, name: file.name, file, from });
            return;
        }
        if (f.kind === 'task' && device) {
            o.text = L().openPhone;
            this.handoverOpenStep(o, 'said');
        } else if (f.kind !== 'task' || !f.tasks.length) {
            o.text = f.kind === 'task' ? L().fileBroken : L().fileNewer;
            this.handoverOpenStep(o, 'said');
        } else if (f.opened) {
            o.research = { ...f.opened, already: true };
            this.handoverOpenStep(o, 'done');
        } else {
            this.handoverOpenStep(o, 'task');
        }
    },

    handoverOpenRefused(o: Open, r: HandoverRefused): void {
        o.refused = r;
        o.sending = false;
        // A research that does not know the route is an older one.
        if (r.code === 'unsupported') this.handoverOpenStep(o, 'older');
        else this.handoverOpenStep(o, 'failed');
    },

    // ==================== THE NEW RESEARCH ====================

    async handoverOpenDo(o: Open): Promise<void> {
        const w = o.where;
        if (!w || o.sending) return;
        o.sending = true;
        o.note = '';
        if (open === o) this.renderHandoverOpen();
        const target = await this.handoverTarget(w);
        if (open !== o) return;
        if (!target) {
            o.sending = false;
            o.note = L().errPair;
            this.handoverOpenStep(o, 'task');
            return;
        }
        let r = undefined as HandoverAnswer<{ job: string }> | undefined;
        await this.researchWindowLock(w.treeId, false, async () => { r = await postHandover(target, 'open', o.ask, { file: o.sha }); });
        o.sending = false;
        if (!r) return;
        if (!r.ok) {
            // No answer: the very same request may go once more.
            if (!handoverUnsure(r.refused)) o.ask = newHandoverAsk();
            this.handoverOpenRefused(o, r.refused);
            return;
        }
        o.jobId = r.value.job;
        this.handoverOpenStep(o, 'making');
        void this.handoverOpenFollow(o);
    },

    async handoverOpenFollow(o: Open): Promise<void> {
        let silent = 0;
        while (o.step === 'making') {
            const r = await readHandoverJob(o.where!.base, o.jobId);
            if (r.ok) {
                silent = 0;
                if (r.value.state !== 'running') {
                    this.handoverOpenEnded(o, r.value);
                    return;
                }
            } else if (!handoverUnsure(r.refused) || ++silent >= JOB_SILENT_MAX) {
                if (!handoverUnsure(r.refused)) o.jobId = '';
                this.handoverOpenFail(o, r.refused);
                return;
            }
            await new Promise<void>(done => setTimeout(done, JOB_EVERY_MS));
        }
    },

    handoverOpenEnded(o: Open, j: HandoverJob): void {
        o.jobId = '';
        if (j.state !== 'done' || !j.research) {
            o.ask = newHandoverAsk();
            this.handoverOpenFail(o, j.refusal ?? { code: 'unknown', status: 0, bridgeCode: '', params: {} });
            return;
        }
        const r = j.research;
        o.research = r;
        o.step = 'done';
        if (open === o) {
            this.renderHandoverOpen();
            return;
        }
        this.showToast(r.already ? L().openAlready(r.name) : L().openDone(r.name), 10_000, {
            kind: 'handover-open', notice: true,
            ...(this.handoverCanGo(r.id) ? { action: { label: L().openGo, run: () => void this.handoverGo(r.id) } } : {}),
        });
    },

    handoverOpenFail(o: Open, r: HandoverRefused): void {
        o.refused = r;
        o.step = 'failed';
        if (open === o) this.renderHandoverOpen();
        else this.showToast(handoverUnsure(r) ? L().openUnsure : `${refusedText(r)} ${L().openNothing}`, 8000, { kind: 'handover-open', alert: true });
    },

    /** Again: a work without an answer is asked how it stands, a request without an answer goes the same, else the file from the start. */
    handoverOpenRetry(): void {
        const o = open;
        if (!o || o.step !== 'failed') return;
        const unsure = !!o.refused && handoverUnsure(o.refused);
        o.refused = null;
        if (unsure && o.jobId) {
            this.handoverOpenStep(o, 'making');
            void this.handoverOpenFollow(o);
        } else {
            void this.handoverOpenRead(o);
        }
    },

    // ==================== THE WAY THERE ====================

    /** How the research made of a task is reached: its tree is here, or its link; null: neither. */
    handoverCanGo(id: string): 'tree' | 'link' | null {
        if (TreeManager.getVisibleTrees().some(t => t.research?.id === id)) return 'tree';
        return researchHere() && researchLinksEnabled() && announcedResearchLinks().includes('live')
            && researchSchemeUrl('live', { tree: id }, announcedResearchScheme()) ? 'link' : null;
    },

    /** To the research made of a task: its overview says what is next. */
    async handoverGo(id: string): Promise<void> {
        const btn = document.getElementById('handover-in-go');
        const tree = TreeManager.getVisibleTrees().find(t => t.research?.id === id);
        if (tree) {
            this.closeHandoverOpen();
            const s = researchSession();
            if (s && !s.ended && s.treeId === tree.id && DataManager.getCurrentTreeId() === tree.id) {
                this.openResearchOverview();
                return;
            }
            noteHandoverGo(id);
            if (DataManager.getCurrentTreeId() !== tree.id) await this.switchToTree(tree.id, { follow: false, el: null });
            await this.startFollowLive('menu', id);
            return;
        }
        const url = researchSchemeUrl('live', { tree: id }, announcedResearchScheme());
        if (!url) return;
        noteHandoverGo(id);
        await this.launchResearchLink(url, 'terminal', btn);
    },
});
