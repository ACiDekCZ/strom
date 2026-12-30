/**
 * A research story approved on a paired device (spec 157 K3.2): one question
 * in the app, no terminal and no mark. The gateway first says what waits whole
 * — the draft, or the new version of an approved story — with its mark; the
 * yes goes back with that mark, so only the very text shown is approved.
 * Written anew meanwhile, it is read and asked again.
 */

import { strings } from '../strings.js';
import { DataManager } from '../data.js';
import { uiModule } from './module.js';
import { researchDeviceAllows, researchDeviceState, type ResearchStoryDo } from '../research-link.js';
import { researchBridgeWrite, type BridgeWriteResult } from '../research-directions-write.js';
import { storyProseHtml } from '../story-text.js';
import { normalizeModal } from './modal-skeleton.js';
import { runBusy } from './busy.js';

const DIALOG_ID = 'device-story-modal';
const REV = /^[0-9a-f]{16}$/;

/** Whose story: a person, a couple by both partners (the app knows no family's id), a house. */
export interface DeviceStoryRef { id: string; partner?: string }

/** What the gateway asks: the text waiting, whole. */
export interface DeviceStoryAsk {
    who: string;
    kind: 'draft' | 'version';
    title: string;
    text: string;
    note: string;
    rev: string;
}

/** The gateway's question, or null (an answer that says no text or no mark: nothing can be approved by it). */
export function sanitizeDeviceStoryAsk(v: Record<string, unknown>): DeviceStoryAsk | null {
    const a = v.ask && typeof v.ask === 'object' && !Array.isArray(v.ask) ? v.ask as Record<string, unknown> : null;
    const rev = typeof v.rev === 'string' && REV.test(v.rev) ? v.rev : '';
    const str = (x: unknown): string => (typeof x === 'string' ? x : '');
    if (!a || !rev || !str(a.text).trim() || (a.kind !== 'draft' && a.kind !== 'version')) return null;
    return { who: str(a.who), kind: a.kind, title: str(a.title), text: str(a.text), note: str(a.note), rev };
}

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

type AskAnswer = BridgeWriteResult<{ asked: DeviceStoryAsk | null }>;

/** What a refusal says; `gone`: nothing waits at the story any more. */
function refusedText(r: Extract<AskAnswer, { ok: false }>): { text: string; gone: boolean } {
    const S = strings.deviceStory;
    if (r.errorCode === 'story.final' || r.errorCode === 'story.nonew' || r.errorCode === 'story.none') return { text: S.gone, gone: true };
    if (r.code === 'busy') return { text: strings.live.dirBusy, gone: false };
    return { text: S.failed, gone: false };
}

export const deviceStoryMethods = uiModule({
    /** A story can be approved in this page: a paired device whose gateway takes it. */
    deviceStoryOn(): boolean {
        return !!researchDeviceState() && researchDeviceAllows('story-approve') && !DataManager.isBrowse();
    },

    /**
     * The question about a story (`how`: approve, or keep the approved one), its text whole. `both`: for a new version
     * the other choice is offered too. `done`: approved or kept, or nothing waits there any more. `from`: the button that waits.
     */
    async openDeviceStory(ref: DeviceStoryRef, how: ResearchStoryDo, o: { both?: boolean; from?: HTMLElement | null; done?: () => void } = {}): Promise<void> {
        const rid = this.activeResearchId();
        const base = this.deviceResearchBase();
        if (!rid || !base || !this.deviceStoryOn()) return;
        const S = strings.deviceStory;
        const path = `device/story/${encodeURIComponent(ref.id)}`;
        const partner = ref.partner ? { partner: ref.partner } : {};
        const ask = (): Promise<AskAnswer> => researchBridgeWrite(base, 'POST', path, { do: how, ...partner },
            body => ({ asked: sanitizeDeviceStoryAsk(body) }));
        /** Refused: said; true: nothing waits there, what was shown is over. */
        const refused = (r: Extract<AskAnswer, { ok: false }>): boolean => {
            // Refused as the computer's (403 device.computer-only): said once by the transport, the action gone.
            if (!researchDeviceAllows('story-approve')) return true;
            const said = refusedText(r);
            this.showToast(said.text, 5000);
            if (said.gone) this.researchViewedStatusAfterWrite(rid);
            return said.gone;
        };
        const first = o.from ? await runBusy(o.from, ask) : await ask();
        if (!first) return;
        if (!first.ok) {
            if (refused(first)) o.done?.();
            return;
        }
        if (!first.asked) { this.showToast(S.failed, 5000); return; }
        let asked = first.asked;

        document.getElementById(DIALOG_ID)?.remove();
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = DIALOG_ID;
        overlay.innerHTML = `
            <div class="modal modal--md device-story" role="dialog" data-dialog-kind="info" aria-modal="true" aria-labelledby="device-story-title">
                <div class="modal-header">
                    <div class="audit-log-heading">
                        <h2 id="device-story-title"></h2>
                        <div class="audit-log-subtitle" data-story-who></div>
                    </div>
                    <button type="button" class="close-btn" data-story-close aria-label="${esc(strings.buttons.close)}">&times;</button>
                </div>
                <div class="device-story__body" tabindex="-1"></div>
                <div class="buttons">
                    <button type="button" class="secondary" data-story-close data-dismiss>${esc(strings.buttons.cancel)}</button>
                    <button type="button" class="secondary" data-story-do="keep">${esc(strings.story.keepOld)}</button>
                    <button type="button" class="primary" data-story-do="final"></button>
                </div>
            </div>`;
        const q = <T extends HTMLElement>(sel: string): T => overlay.querySelector(sel) as T;
        const body = q<HTMLElement>('.device-story__body');
        const keep = q<HTMLButtonElement>('[data-story-do="keep"]');
        const final = q<HTMLButtonElement>('[data-story-do="final"]');
        const draw = (changed: boolean): void => {
            const version = asked.kind === 'version';
            q('#device-story-title').textContent = !version ? S.titleDraft : o.both ? S.titleVersion : how === 'keep' ? S.titleKeep : S.titleTake;
            q('[data-story-who]').textContent = asked.who;
            final.textContent = version ? strings.story.takeNew : S.approve;
            final.hidden = version && !o.both && how === 'keep';
            keep.hidden = !version || (!o.both && how === 'final');
            // Keeping alone is the dialog's main button.
            keep.className = final.hidden ? 'primary' : 'secondary';
            const lead = !version ? S.leadDraft : o.both ? S.leadVersion : how === 'keep' ? S.leadKeep : S.leadTake;
            body.innerHTML = `${changed ? `<p class="device-story__changed" role="status">${esc(S.changed)}</p>` : ''}
                <p class="device-story__lead">${esc(lead)}</p>
                ${asked.title ? `<h3 class="story-reader-title">${esc(asked.title)}</h3>` : ''}
                <div class="story-reader-text">${storyProseHtml(asked.text, { title: asked.title || undefined })}</div>
                ${asked.note ? `<p class="device-story__note"><strong>${esc(strings.story.fieldNote)}:</strong> ${esc(asked.note)}</p>` : ''}`;
            body.scrollTop = 0;
        };
        draw(false);
        document.body.appendChild(overlay);
        this.pushDialog(DIALOG_ID);
        const close = (): void => this.closeDeviceStory();
        overlay.onclick = (e) => { if (e.target === overlay) close(); };
        overlay.querySelectorAll<HTMLButtonElement>('[data-story-close]').forEach(b => { b.onclick = close; });
        let sending = false;
        const send = async (btn: HTMLButtonElement, what: ResearchStoryDo): Promise<void> => {
            if (sending) return;
            sending = true;
            try {
                const res = await runBusy(btn, async () => {
                    const r = await researchBridgeWrite(base, 'POST', path, { do: what, ...partner, rev: asked.rev }, b => ({ done: b.done === true }));
                    if (r.ok || r.errorCode !== 'story.changed') return { r };
                    // Written anew meanwhile: read again, asked again; what was read is not approved.
                    return { r, again: await ask() };
                });
                if (!res) return;
                if (res.again) {
                    if (res.again.ok && res.again.asked) { asked = res.again.asked; draw(true); return; }
                    if (res.again.ok) { this.showToast(S.failed, 5000); return; }
                    if (refused(res.again)) { close(); o.done?.(); }
                    return;
                }
                if (!res.r.ok) {
                    if (refused(res.r)) { close(); o.done?.(); }
                    return;
                }
                close();
                this.showToast(what === 'keep' ? S.kept : S.approved, 3000);
                o.done?.();
                this.researchViewedStatusAfterWrite(rid);
            } finally {
                sending = false;
            }
        };
        keep.onclick = () => void send(keep, 'keep');
        final.onclick = () => void send(final, 'final');
        normalizeModal(overlay.querySelector('.modal') as HTMLElement);
        body.focus({ preventScroll: true });
    },

    closeDeviceStory(): void {
        document.getElementById(DIALOG_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== DIALOG_ID);
    },
});
