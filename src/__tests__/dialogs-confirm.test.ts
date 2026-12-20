/**
 * The confirm dialog's checkboxes (spec 145 T31 §2.3): `checkboxes` drawn like the one `checkbox`, their states in
 * `confirmChecks` by id when confirmed, `onCheck` redrawing the message and the list (a promise waited for with the
 * confirm button busy), and `confirmHtml` as the confirm button's markup. A small fake DOM: the dialog's elements by id.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../ui/busy.js', async importOriginal => {
    const real = await importOriginal<typeof import('../ui/busy.js')>();
    return { ...real, runBusy: async <T>(_el: unknown, fn: () => Promise<T>) => fn() };
});

const { dialogsMethods } = await import('../ui/dialogs.js');

type Fake = Record<string, unknown> & { innerHTML: string; textContent: string; checked: boolean; className: string;
    onclick?: () => void; onchange?: () => void; attrs: Map<string, string> };

let byId: Map<string, Fake>;

function fakeElement(): Fake {
    const attrs = new Map<string, string>();
    return {
        attrs, innerHTML: '', textContent: '', checked: false, className: '',
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        setAttribute: (k: string, v: string) => { attrs.set(k, v); },
        getAttribute: (k: string) => attrs.get(k) ?? null,
        removeAttribute: (k: string) => { attrs.delete(k); },
        querySelector: () => null,
    };
}

/** An element of the dialog by id; a checkbox drawn in the options takes its `checked` from their markup. */
function element(id: string): Fake | null {
    const own = byId.get(id);
    if (own) return own;
    const options = byId.get('confirm-options')!.innerHTML;
    const buttons = byId.get('confirm-buttons')!.innerHTML;
    if (!options.includes(`id="${id}"`) && !buttons.includes(`id="${id}"`)) return null;
    const el = fakeElement();
    el.checked = new RegExp(`id="${id}"[^>]*\\schecked`).test(options);
    byId.set(id, el);
    return el;
}

function fakeUi(): Record<string, unknown> {
    const own: Record<string, unknown> = {
        escapeHtml: (t: string) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
        pushDialog() {}, returnToParentDialog() {},
        confirmChecked: false, confirmChecks: {}, confirmEscape: null,
    };
    return new Proxy(own, {
        get(t, k) { return k in t ? t[k as string] : (dialogsMethods as Record<PropertyKey, unknown>)[k]; },
        set(t, k, v) { t[k as string] = v; return true; },
    });
}

describe('showConfirm with checkboxes (spec 145 T31 §2.3)', () => {
    beforeEach(() => {
        byId = new Map(['confirmation-modal', 'confirm-title', 'confirm-message', 'confirm-buttons', 'confirm-options'].map(id => [id, fakeElement()]));
        vi.stubGlobal('document', { getElementById: (id: string) => element(id) });
    });
    afterEach(() => { vi.unstubAllGlobals(); });

    const show = (ui: Record<string, unknown>, ...a: unknown[]): Promise<boolean> =>
        (dialogsMethods.showConfirm as (this: unknown, ...x: unknown[]) => Promise<boolean>).call(ui, ...a);

    it('draws each checkbox with its hint, the list in its own box; a change redraws the message and the list; the states by id', async () => {
        const ui = fakeUi();
        const seen: [string, boolean][] = [];
        const done = show(ui, 'Four houses.', 'Research the houses', {
            confirmLabel: 'Research',
            confirmHtml: '<span class="research-open-text">Research<span class="research-ai-badge">AI</span></span>',
            list: { lead: 'Left out:', items: ['research already done: 1'], after: 'A house the research does not know…' },
            checkboxes: [
                { id: 'top', label: 'On top of the queue', hint: 'Otherwise in the queue’s usual order.', checked: true },
                { id: 'below', label: 'Houses below the threshold too (2)', checked: false },
            ],
            onCheck: (id: string, checked: boolean) => {
                seen.push([id, checked]);
                return id === 'below' ? { message: checked ? 'Six houses.' : 'Four houses.', list: checked ? null : undefined } : undefined;
            },
        });
        const options = byId.get('confirm-options')!.innerHTML;
        expect(options).toContain('id="confirm-check-top"');
        expect(options).toContain('Otherwise in the queue’s usual order.');
        expect(options).toContain('id="confirm-check-below"');
        expect(options).toMatch(/<div id="confirm-list-host">.*research already done: 1/s);
        expect(options).toContain('confirm-list-after');
        expect(byId.get('confirm-buttons')!.innerHTML).toContain('research-ai-badge');
        expect(ui.confirmChecks).toEqual({ top: true, below: false });

        const below = element('confirm-check-below')!;
        below.checked = true;
        below.onchange!();
        expect(seen).toEqual([['below', true]]);
        expect(byId.get('confirm-message')!.textContent).toBe('Six houses.');
        expect(element('confirm-list-host')!.innerHTML).toBe('');
        expect(ui.confirmChecks).toEqual({ top: true, below: true });

        // "On top of the queue" changes nothing drawn.
        const top = element('confirm-check-top')!;
        top.checked = false;
        top.onchange!();
        expect(byId.get('confirm-message')!.textContent).toBe('Six houses.');

        element('confirm-ok-btn')!.onclick!();
        expect(await done).toBe(true);
        expect(ui.confirmChecks).toEqual({ top: false, below: true });
    });

    it('a promise of onCheck: the confirm button waits (aria-disabled, a press does nothing), then the redraw', async () => {
        const ui = fakeUi();
        let settle: (v: { message: string; list: { items: string[] } }) => void = () => {};
        const done = show(ui, 'Before.', 'T', {
            list: { items: ['a: 1'] },
            checkboxes: [{ id: 'below', label: 'Below too (1)', checked: false }],
            onCheck: () => new Promise(r => { settle = r; }),
        });
        const box = element('confirm-check-below')!;
        box.checked = true;
        box.onchange!();
        const ok = element('confirm-ok-btn')!;
        expect(ok.attrs.get('aria-disabled')).toBe('true');
        ok.onclick!();
        settle({ message: 'After.', list: { items: ['b: 2'] } });
        await new Promise(r => setTimeout(r, 0));
        expect(byId.get('confirm-message')!.textContent).toBe('After.');
        expect(element('confirm-list-host')!.innerHTML).toContain('b: 2');
        expect(ok.attrs.has('aria-disabled')).toBe(false);
        ok.onclick!();
        expect(await done).toBe(true);
        expect(ui.confirmChecks).toEqual({ below: true });
    });

    it('without checkboxes: no list box, no states, the label as text', async () => {
        const ui = fakeUi();
        const done = show(ui, 'Sure?', 'T', { confirmLabel: '<b>Go</b>', list: { items: ['x'] } });
        expect(byId.get('confirm-options')!.innerHTML).not.toContain('confirm-list-host');
        expect(byId.get('confirm-buttons')!.innerHTML).toContain('&lt;b&gt;Go&lt;/b&gt;');
        expect(ui.confirmChecks).toEqual({});
        element('confirm-cancel-btn')!.onclick!();
        expect(await done).toBe(false);
    });
});
