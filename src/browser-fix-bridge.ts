/**
 * The card "the agent would save these images itself" (`/status.browser.fix`, spec 156 K3.3) hidden or shown again
 * through the research's bridge: the research remembers it, so a hide holds on every device. A step that is another
 * one now (409 `browser.fix.stale`) is a refusal: the next status says which.
 */

import type { BrowserInfo } from './research-link.js';
import { researchBridgeWrite, type BridgeWriteResult } from './research-directions-write.js';

/** Hide the card of the step with this key (`fix.key`), or show it again. */
export type BrowserFixAsk = { key: string } | { do: 'show' };
export type BrowserFixAnswer = BridgeWriteResult<{ fixAsked: true }>;

/** The longest key taken (the step and its archives). */
export const BROWSER_FIX_KEY_MAX = 6000;

/** An ask checked (another window's, the bridge's own shape); null: not one. */
export function readBrowserFixAsk(raw: unknown): BrowserFixAsk | null {
    const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
    if (r?.do === 'show') return { do: 'show' };
    return typeof r?.key === 'string' && r.key.length > 0 && r.key.length <= BROWSER_FIX_KEY_MAX ? { key: r.key } : null;
}

/** `POST browser/fix`. Never throws. */
export function postBrowserFix(base: string, ask: BrowserFixAsk): Promise<BrowserFixAnswer> {
    const said = (r: Record<string, unknown>): { fixAsked: true } | null => (r.browser && typeof r.browser === 'object' ? { fixAsked: true } : null);
    return 'key' in ask
        ? researchBridgeWrite(base, 'POST', 'browser/fix', { key: ask.key }, said)
        : researchBridgeWrite(base, 'POST', 'browser/fix', { do: 'show' }, said);
}

/** An answer passed between the app's windows, checked; none, or not one: no answer. */
export function readBrowserFixAnswer(raw: unknown): BrowserFixAnswer {
    const r = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null;
    if (r?.ok === true) return { ok: true, head: '', fixAsked: true };
    if (r?.ok === false && typeof r.code === 'string' && typeof r.errorCode === 'string') return r as unknown as BrowserFixAnswer;
    return { ok: false, code: 'network', status: 0, errorCode: '', retryAfter: null, reason: '' };
}

/** The browser's state with the card as just hidden or shown (until the next status says it). */
export function browserWithFixAsked<T extends BrowserInfo | null | undefined>(info: T, ask: BrowserFixAsk): T {
    if (!info?.fix || ('key' in ask && ask.key !== info.fix.key)) return info;
    const { dismissed: _was, ...fix } = info.fix;
    return { ...info, fix: { ...fix, ...('key' in ask ? { dismissed: true as const } : {}) } };
}
