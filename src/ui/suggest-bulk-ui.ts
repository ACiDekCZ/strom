/**
 * "Create all…" of the suggested directions (spec 183 §6): a small dialog
 * that shows first what will be created — the suggestions shown now, in their
 * order, one whose person and kind already have an active direction struck
 * through and skipped — then creates them one by one through the research's
 * bridge (`POST /directions` with each one's `suggestion`; the research has no
 * bulk write, V6). All made: the dialog closes, the new directions are lit and
 * a toast without Undo says how many (D6). Some refused: the dialog stays
 * with those left and why, Try again sends only them. The research refusing
 * as a whole (an archive, busy, no answer) says so above the buttons.
 */

import { strings } from '../strings.js';
import { DataManager } from '../data.js';
import { shownName } from '../person-name.js';
import type { LiveDirection } from '../research-link.js';
import { withBusyRetry } from '../research-directions.js';
import { createDirection, directionRetryHelps, type DirectionWriteRefused } from '../research-directions-write.js';
import {
    bulkRefusalStops, bulkSuggestions, dropWaitingOfSuggestion, suggestionName, withoutSuggestion, type LineSuggestion,
} from '../research-suggest.js';
import { LiveSession, el, researchSession } from './research-ui.js';
import { announceDirections, directionRefusedText, markFreshDirection } from './research-directions-ui.js';
import { noteBranchAnswered } from './research-offline-ui.js';
import { normalizeModal } from './modal-skeleton.js';
import { uiModule } from './module.js';

const DIALOG_ID = 'suggest-bulk-modal';
const GLYPH: Record<LineSuggestion['direction'], string> = { ancestors: '↑', descendants: '↓' };

/** One suggestion in the dialog. */
interface BulkRow {
    sg: LineSuggestion;
    name: string;
    person: string;
    /** An active direction of the same person and kind: not sent (its name). */
    skip?: string;
    /** Created meanwhile: no longer in the list. */
    created?: boolean;
    /** 409 `directions.exists` when sent: skipped, no longer in the list. */
    existed?: boolean;
    /** Why the research did not create it. */
    refused?: string;
}

interface BulkState {
    s: LiveSession;
    rows: BulkRow[];
    sending: boolean;
    /** Created in this dialog so far. */
    created: number;
    /** Some were refused: the list says why, the primary tries them again, Cancel is Close. */
    partial: boolean;
    /** The research refused as a whole (nothing created): above the buttons. */
    problem: { text: string; tone: 'warn' | 'danger'; retry: boolean } | null;
    returnFocus: HTMLElement | null;
    root: HTMLElement;
}

let bulk: BulkState | null = null;

const personByRefn = (refn: string) => Object.values(DataManager.getData().persons).find(p => p.refn === refn) ?? null;

/** The rows still to send (not skipped, not created, not there already). */
const toSend = (b: BulkState): BulkRow[] => b.rows.filter(r => !r.skip && !r.created && !r.existed);

export const suggestBulkMethods = uiModule({
    /** Open "Create directions from the suggestions" on the suggestions shown now (two or more). */
    openSuggestBulk(returnFocus: HTMLElement | null): void {
        const s = researchSession();
        if (!s || s.ended || !s.suggest || s.suggest.items.length < 2 || !this.directionsView(s).canWrite) return;
        this.closeSuggestBulk(false);
        const rows: BulkRow[] = bulkSuggestions(s.suggest.items, s.researches).map(({ sg, skip }) => {
            const p = personByRefn(sg.person);
            const person = p ? shownName(p) : sg.person;
            return { sg, name: suggestionName(sg, p ? shownName(p) : '') || sg.person, person, ...(skip ? { skip: skip.name } : {}) };
        });
        const root = el('div', 'modal-overlay active');
        root.id = DIALOG_ID;
        bulk = { s, rows, sending: false, created: 0, partial: false, problem: null, returnFocus, root };
        this.buildSuggestBulk(bulk);
        document.body.appendChild(root);
        this.pushDialog(DIALOG_ID);
        normalizeModal(root.querySelector<HTMLElement>('.modal')!);
        this.renderSuggestBulk();
        root.querySelector<HTMLElement>('.suggest-bulk__go')?.focus();
    },

    /** Close the dialog (`back`: the focus to "Create all…" again, or what is there instead). */
    closeSuggestBulk(back = true): void {
        const b = bulk;
        bulk = null;
        document.getElementById(DIALOG_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== DIALOG_ID);
        if (!back || !b) return;
        const to = b.returnFocus?.isConnected ? b.returnFocus
            : document.querySelector<HTMLElement>('#research-overview [data-suggest="all"]')
                ?? document.querySelector<HTMLElement>('#research-overview [data-suggest="toggle"]');
        to?.focus();
    },

    /** The dialog's skeleton: the head with the research's name, the sentence, the list, the free note, the problem, the buttons. */
    buildSuggestBulk(b: BulkState): void {
        const L = strings.live;
        const modal = el('div', 'modal modal--sm suggest-bulk');
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'suggest-bulk-title');
        modal.dataset.dialogKind = 'form';
        const header = el('div', 'modal-header');
        const heading = el('div', 'audit-log-heading');
        const h2 = el('h2', undefined, L.sugAllTitle);
        h2.id = 'suggest-bulk-title';
        heading.append(h2, el('div', 'audit-log-subtitle', b.s.name ?? ''));
        const x = el('button', 'close-btn', '×');
        x.type = 'button';
        x.setAttribute('aria-label', strings.buttons.close);
        x.onclick = () => this.closeSuggestBulk();
        header.append(heading, x);

        const will = el('p', 'suggest-bulk__will');
        will.setAttribute('role', 'status');
        const list = el('ul', 'suggest-bulk__list');
        const free = el('p', 'direction-form__free');
        const i = el('span', 'direction-form__free-icon', 'i');
        i.setAttribute('aria-hidden', 'true');
        free.append(i, el('span', undefined, L.dirFree));
        const problem = el('div', 'direction-form__problem');
        problem.setAttribute('role', 'alert');
        problem.hidden = true;

        const buttons = el('div', 'buttons');
        const cancel = el('button', 'secondary suggest-bulk__cancel');
        cancel.type = 'button';
        cancel.setAttribute('data-dismiss', '');
        cancel.onclick = () => { if (!bulk?.sending) this.closeSuggestBulk(); };
        const go = el('button', 'primary suggest-bulk__go');
        go.type = 'button';
        go.onclick = () => void this.sendSuggestBulk();
        buttons.append(cancel, go);
        modal.append(header, will, list, free, problem, buttons);
        b.root.appendChild(modal);
        b.root.addEventListener('click', (e) => { if (e.target === b.root && !bulk?.sending) this.closeSuggestBulk(); });
    },

    /** Bring the dialog in line with its state. */
    renderSuggestBulk(): void {
        const b = bulk;
        if (!b) return;
        const L = strings.live;
        const root = b.root;
        const modal = root.querySelector<HTMLElement>('.modal')!;
        modal.setAttribute('aria-busy', String(b.sending));
        const n = toSend(b).length;
        root.querySelector('.suggest-bulk__will')!.textContent = b.partial ? L.sugAllPartial(b.created) : L.sugAllWill(n);

        const list = root.querySelector<HTMLElement>('.suggest-bulk__list')!;
        list.replaceChildren();
        // After a partial refusal: only those not created (the skipped ones stay, struck through).
        for (const r of b.rows.filter(x => !x.created && !x.existed)) {
            const li = el('li', `suggest-bulk__item${r.skip ? ' is-skip' : ''}`);
            li.dataset.suggestion = r.sg.id;
            const icon = el('span', 'research-direction__icon', GLYPH[r.sg.direction]);
            icon.setAttribute('aria-hidden', 'true');
            const main = el('div', 'suggest-bulk__main');
            main.append(el('span', 'suggest-bulk__name', r.name), el('span', 'suggest-bulk__person', r.person));
            if (r.skip) main.appendChild(el('span', 'suggest-bulk__why', L.sugAllSkip(r.skip)));
            else if (r.refused) main.appendChild(el('span', 'suggest-bulk__why is-refused', r.refused));
            li.append(icon, main);
            list.appendChild(li);
        }

        const problem = root.querySelector<HTMLElement>('.direction-form__problem')!;
        problem.replaceChildren();
        problem.hidden = !b.problem;
        if (b.problem) {
            problem.className = `direction-form__problem is-${b.problem.tone}`;
            problem.appendChild(el('span', undefined, b.problem.text));
        }

        const cancel = root.querySelector<HTMLButtonElement>('.suggest-bulk__cancel')!;
        cancel.textContent = b.partial ? L.sugAllCloseBtn : L.dirCancel;
        cancel.classList.toggle('is-held', b.sending);
        cancel.setAttribute('aria-disabled', String(b.sending));
        const go = root.querySelector<HTMLButtonElement>('.suggest-bulk__go')!;
        const again = b.partial || !!b.problem?.retry;
        go.textContent = b.sending ? L.dirCreating : again ? L.dirRetry : L.sugAllGo(n);
        go.setAttribute('aria-busy', String(b.sending));
        // Nothing to send, or refused as a whole for good (an archive): no primary to press.
        const can = !b.sending && n > 0 && (!b.problem || b.problem.retry);
        go.disabled = !can && !b.sending;
        go.setAttribute('aria-disabled', String(!can));
    },

    /**
     * Create the rows left, one by one: created ones leave the list (and the suggestions, with a grown branch's
     * item in Awaiting action), one there already (409) is skipped, one refused says why; a refusal of the
     * research as a whole stops the rest.
     */
    async sendSuggestBulk(): Promise<void> {
        const b = bulk;
        if (!b || b.sending) return;
        const s = b.s;
        if (researchSession() !== s || s.ended || !this.directionsView(s).canWrite) return;
        const rows = toSend(b);
        if (rows.length === 0) return;
        b.sending = true;
        b.problem = null;
        for (const r of rows) delete r.refused;
        this.renderSuggestBulk();
        const made: LiveDirection[] = [];
        let waitingGone = false;
        let stop: DirectionWriteRefused | null = null;
        let head = await this.waitingHeadBeforeWrite(s);
        for (const r of rows) {
            if (stop) { r.refused = directionRefusedText(stop, true); continue; }
            const res = await withBusyRetry(() => createDirection(s.bridge.base, {
                person: r.sg.person, direction: r.sg.direction, ...(r.name !== r.sg.person ? { name: r.name } : {}), suggestion: r.sg.id,
                ...(r.sg.branch ? { branch: r.sg.branch } : {}),
            }, s.features));
            if (researchSession() !== s || s.ended) return;
            if (res.ok) {
                r.created = true;
                b.created++;
                if (res.head) {
                    this.researchTakeOwnWriteHead(s.researchId, head, res.head, res.parent);
                    head = res.head;
                }
                const d = res.direction;
                if (d && !s.researches.some(x => x.id === d.id)) { s.researches = [...s.researches, d]; made.push(d); }
                if (s.suggest) s.suggest = withoutSuggestion(s.suggest, r.sg.id);
                if (dropWaitingOfSuggestion(s, r.sg)) { noteBranchAnswered(r.sg.waiting!); waitingGone = true; }
            } else if (res.code === 'exists') {
                r.existed = true;
            } else if (bulkRefusalStops(res.code)) {
                stop = res;
                r.refused = directionRefusedText(res, true);
            } else {
                r.refused = directionRefusedText(res, true);
            }
        }
        b.sending = false;
        for (const d of made) markFreshDirection(d.id);
        if (made.length > 0 || waitingGone) {
            if (waitingGone) this.renderLivePanel();
            else this.redrawDirections();
        }
        const skipped = b.rows.filter(r => r.skip || r.existed).length;
        const refused = b.rows.filter(r => r.refused && !r.created);
        if (refused.length === 0) {
            // All made (or there already): closed, the toast without Undo.
            const text = strings.live.sugAllDone(b.created, skipped);
            this.closeSuggestBulk(false);
            announceDirections(text);
            const first = made[0];
            if (first) {
                requestAnimationFrame(() => {
                    document.querySelector(`#research-overview .research-direction[data-direction="${CSS.escape(first.id)}"]`)
                        ?.scrollIntoView({ block: 'nearest' });
                });
            }
            (document.querySelector<HTMLElement>('#research-overview [data-suggest="toggle"]') ?? b.returnFocus)?.focus();
            this.showToast(text, 8000, { kind: 'direction' });
            this.researchStatusAfterWrite(s);
            return;
        }
        if (b.created === 0 && stop && refused.length === toSend(b).length) {
            // The research refused as a whole, nothing made: said above the buttons, the list as it was.
            for (const r of refused) delete r.refused;
            b.problem = { text: directionRefusedText(stop, true), tone: stop.code === 'busy' ? 'warn' : 'danger', retry: directionRetryHelps(stop) };
        } else {
            b.partial = true;
        }
        this.renderSuggestBulk();
        b.root.querySelector<HTMLElement>('.suggest-bulk__go:not([disabled])')?.focus();
        if (b.created > 0) this.researchStatusAfterWrite(s);
    },
});

