/**
 * A research hypothesis decided on a device of the home network (spec 094 §4,
 * 4.8; research §2.7): the same choices as the app's link today (a version,
 * no version holds, leave open, the agent's proposals) go to the gateway's
 * own `device/hypothesis/<H>`, no terminal and no mark. Where the gateway
 * takes them too (spec 157 K3.2, K3.8): a decided one opened again, a support,
 * an objection or a new variant added to an open one. The research writes at
 * once: the status is read again, the tree takes its version the way it takes any.
 */

import { strings } from '../strings.js';
import { uiModule } from './module.js';
import { parseLiveBridge, researchDeviceAllows } from '../research-link.js';
import { storedResearchBridge } from '../research-device.js';
import { researchBridgeWrite } from '../research-directions-write.js';
import type { HypothesisDecideBody } from '../research-decide.js';
import { normalizeModal } from './modal-skeleton.js';
import { runBusy } from './busy.js';

/** What is asked of a hypothesis on a device. */
export type DeviceHypothesisDo = 'decide' | 'abandon' | 'keep-open' | 'proposed';

/** The body the gateway takes for it, or null (a version not said): the same shapes as decided here (spec 174 U4). */
export function deviceHypothesisBody(what: DeviceHypothesisDo, variant?: string): HypothesisDecideBody | null {
    if (what === 'decide') return variant && /^[A-Z]{1,3}$/.test(variant) ? { variant } : null;
    if (what === 'abandon') return { abandon: true };
    if (what === 'keep-open') return { keepOpen: true };
    return { proposed: true };
}

const DIALOG_ID = 'device-hypothesis-modal';
/** The longest text the gateway takes (a reason, a support, an objection, a claim). */
export const DEVICE_HYPOTHESIS_TEXT_MAX = 500;

/** A text as the gateway takes it: one line, no control characters, NFC. */
export function deviceHypothesisText(text: string): string {
    // eslint-disable-next-line no-control-regex
    return text.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/ {2,}/g, ' ').trim();
}

/** What is added to an open hypothesis. */
export type DeviceHypothesisAdd = 'for' | 'against' | 'variant';

/** The path's end and the body of what is added, or null (no text, no version, too long). */
export function deviceHypothesisAddBody(what: DeviceHypothesisAdd, raw: string, variant?: string): { path: 'argue' | 'variant'; body: Record<string, string> } | null {
    const text = deviceHypothesisText(raw);
    if (!text || text.length > DEVICE_HYPOTHESIS_TEXT_MAX) return null;
    if (what === 'variant') return { path: 'variant', body: { claim: text } };
    return variant && /^[A-Z]{1,3}$/.test(variant) ? { path: 'argue', body: { variant, [what]: text } } : null;
}

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export const deviceDecideMethods = uiModule({
    /** The bridge of the open tree's research as this device reaches it (its gateway), or null. */
    deviceResearchBase(): string | null {
        const ctx = this.researchSyncLink();
        return ctx ? parseLiveBridge(storedResearchBridge(ctx.link.id)?.base)?.base ?? null : null;
    },

    /** Decide hypotheses (`ids`) through the gateway, one request each; what came of it said once. */
    async deviceDecideHypotheses(ids: readonly string[], what: DeviceHypothesisDo, variant?: string): Promise<void> {
        const rid = this.activeResearchId();
        const base = this.deviceResearchBase();
        const body = deviceHypothesisBody(what, variant);
        if (!rid || !base || !body) return;
        let done = 0;
        let gone = 0;
        let failed = 0;
        for (const id of ids) {
            if (!/^H\d{1,7}$/.test(id)) continue;
            const r = await researchBridgeWrite(base, 'POST', `device/hypothesis/${encodeURIComponent(id)}`, body, () => ({}));
            if (r.ok) done++;
            else if (r.status === 409 && r.errorCode === 'hypothesis.gone') gone++;
            // Refused as the computer's (403 device.computer-only): said once by the transport, the choices gone.
            else if (!researchDeviceAllows('hypothesis')) return;
            else failed++;
        }
        const D = strings.device;
        this.showToast(failed ? D.hypoFailed : gone && !done ? D.hypoGone : D.hypoDecided, failed ? 5000 : 3000);
        this.researchViewedStatusAfterWrite(rid);
    },

    /** Reopen of a decided hypothesis: asked with a reason that may stay empty. */
    openDeviceHypothesisReopen(id: string, title: string): void {
        const S = strings.deviceHypothesis;
        this.openDeviceHypothesisForm({
            title: S.reopenTitle, sub: title, submit: strings.research.hypoReopen, optional: true,
            fields: `<p class="device-hypo__lead">${esc(S.reopenLead)}</p>`, label: () => S.reasonOptional,
            send: async (text) => {
                const r = await this.deviceHypothesisWrite(id, 'reopen', text ? { reason: text } : {}, 'hypothesis-reopen');
                if (r.ok) this.showToast(strings.research.hypoReopenedToast(id), 3000);
                return r;
            },
        });
    },

    /** "Add an argument or a variant…" of an open hypothesis: a support or an objection of one version, or a version of its own. */
    openDeviceHypothesisAdd(id: string, title: string, variants: readonly { id: string; title?: string }[]): void {
        const S = strings.deviceHypothesis;
        const kinds: [DeviceHypothesisAdd, string][] = [...(variants.length ? [['for', S.support], ['against', S.objection]] as [DeviceHypothesisAdd, string][] : []), ['variant', S.variant]];
        const of = (root: HTMLElement): DeviceHypothesisAdd => (root.querySelector<HTMLInputElement>('input[name="device-hypo-kind"]:checked')?.value ?? 'variant') as DeviceHypothesisAdd;
        this.openDeviceHypothesisForm({
            title: S.addTitle, sub: title, submit: S.add, optional: false,
            fields: `<div class="research-review-scopes" role="radiogroup" aria-label="${esc(S.addTitle)}">${kinds.map(([k, label], i) => `
                    <label class="research-review-scope sel-opt" data-sel-form="tile">
                        <input type="radio" name="device-hypo-kind" value="${k}"${i === 0 ? ' checked' : ''}>
                        <span class="research-review-scope-text"><span class="research-review-scope-label">${esc(label)}</span></span>
                    </label>`).join('')}</div>
                ${variants.length ? `<div class="device-hypo__field" data-hypo-variant><label for="device-hypo-variant">${esc(S.ofVariant)}</label>
                    <select id="device-hypo-variant">${variants.map(v => `<option value="${esc(v.id)}">${esc([v.id, v.title].filter(Boolean).join(' – '))}</option>`).join('')}</select></div>` : ''}`,
            label: (root) => ({ for: S.supportLabel, against: S.objectionLabel, variant: S.variantLabel })[of(root)],
            changed: (root) => { const v = root.querySelector<HTMLElement>('[data-hypo-variant]'); if (v) v.hidden = of(root) === 'variant'; },
            send: async (text, root) => {
                const what = of(root);
                const add = deviceHypothesisAddBody(what, text, root.querySelector<HTMLSelectElement>('#device-hypo-variant')?.value);
                if (!add) return { ok: false, said: S.failed };
                const r = await this.deviceHypothesisWrite(id, add.path, add.body, 'hypothesis-argue');
                if (r.ok) this.showToast(what === 'variant' ? S.variantAdded(r.variant ?? '') : what === 'for' ? S.supportAdded : S.objectionAdded, 3000);
                return r;
            },
        });
    },

    /** One write of a hypothesis's own path; the status is read after it. `said`: what a refusal says; `gone`: the form is over. */
    async deviceHypothesisWrite(id: string, path: 'reopen' | 'argue' | 'variant', body: Record<string, string>,
        action: 'hypothesis-reopen' | 'hypothesis-argue'): Promise<{ ok: true; variant?: string } | { ok: false; said: string; gone?: boolean }> {
        const S = strings.deviceHypothesis;
        const rid = this.activeResearchId();
        const base = this.deviceResearchBase();
        if (!rid || !base || !/^H\d{1,7}$/.test(id)) return { ok: false, said: S.failed };
        const r = await researchBridgeWrite(base, 'POST', `device/hypothesis/${encodeURIComponent(id)}/${path}`, body,
            b => (typeof b.variant === 'string' && /^[A-Z]{1,3}$/.test(b.variant) ? { variant: b.variant } : {}) as { variant?: string });
        if (r.ok) {
            this.researchViewedStatusAfterWrite(rid);
            return { ok: true, ...(r.variant ? { variant: r.variant } : {}) };
        }
        // Refused as the computer's (403 device.computer-only): said once by the transport, the button gone.
        if (!researchDeviceAllows(action)) return { ok: false, said: '', gone: true };
        const over = r.errorCode === 'hypothesis.reopen.open' ? S.alreadyOpen : r.errorCode === 'hypothesis.decided' ? strings.device.hypoGone : '';
        if (over) this.researchViewedStatusAfterWrite(rid);
        return { ok: false, gone: !!over, said: over || (r.code === 'busy' ? strings.live.dirBusy : r.code === 'network' || !r.reason ? S.failed : S.refused(r.reason)) };
    },

    /** The small form both share: its fields, one text and the button; a refusal stays under the text, which is kept. */
    openDeviceHypothesisForm(f: {
        title: string; sub: string; submit: string; optional: boolean; fields: string;
        label(root: HTMLElement): string;
        changed?(root: HTMLElement): void;
        send(text: string, root: HTMLElement): Promise<{ ok: true } | { ok: false; said: string; gone?: boolean }>;
    }): void {
        document.getElementById(DIALOG_ID)?.remove();
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = DIALOG_ID;
        overlay.innerHTML = `
            <div class="modal modal--sm device-hypo" role="dialog" data-dialog-kind="form" aria-modal="true" aria-labelledby="device-hypo-title">
                <div class="modal-header">
                    <div class="audit-log-heading">
                        <h2 id="device-hypo-title">${esc(f.title)}</h2>
                        <div class="audit-log-subtitle">${esc(f.sub)}</div>
                    </div>
                    <button type="button" class="close-btn" data-hypo-close aria-label="${esc(strings.buttons.close)}">&times;</button>
                </div>
                ${f.fields}
                <div class="device-hypo__field">
                    <label for="device-hypo-text"></label>
                    <textarea id="device-hypo-text" rows="4" maxlength="${DEVICE_HYPOTHESIS_TEXT_MAX}"></textarea>
                </div>
                <p class="device-hypo__said" role="alert" hidden></p>
                <div class="buttons">
                    <button type="button" class="secondary" data-hypo-close data-dismiss>${esc(strings.buttons.cancel)}</button>
                    <button type="button" class="primary" data-hypo-send>${esc(f.submit)}</button>
                </div>
            </div>`;
        const text = overlay.querySelector('#device-hypo-text') as HTMLTextAreaElement;
        const send = overlay.querySelector('[data-hypo-send]') as HTMLButtonElement;
        const said = overlay.querySelector('.device-hypo__said') as HTMLElement;
        const draw = (): void => {
            (overlay.querySelector('label[for="device-hypo-text"]') as HTMLElement).textContent = f.label(overlay);
            f.changed?.(overlay);
            send.disabled = !f.optional && !deviceHypothesisText(text.value);
        };
        draw();
        document.body.appendChild(overlay);
        this.pushDialog(DIALOG_ID);
        const close = (): void => this.closeDeviceHypothesisForm();
        overlay.onclick = (e) => { if (e.target === overlay && !text.value.trim()) close(); };
        overlay.querySelectorAll<HTMLButtonElement>('[data-hypo-close]').forEach(b => { b.onclick = close; });
        overlay.addEventListener('change', draw);
        overlay.addEventListener('input', draw);
        send.onclick = async () => {
            said.hidden = true;
            const r = await runBusy(send, () => f.send(deviceHypothesisText(text.value), overlay));
            if (!r) return;
            if (r.ok || r.gone) {
                close();
                if (!r.ok && r.said) this.showToast(r.said, 5000);
                return;
            }
            said.textContent = r.said;
            said.hidden = !r.said;
        };
        normalizeModal(overlay.querySelector('.modal') as HTMLElement);
        (f.optional ? send : overlay.querySelector<HTMLElement>('input[name="device-hypo-kind"]') ?? text).focus({ preventScroll: true });
    },

    closeDeviceHypothesisForm(): void {
        document.getElementById(DIALOG_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== DIALOG_ID);
    },
});
