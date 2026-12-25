/**
 * The rule builder and the dialog New list in a unit test (spec 202): a stand-in for the page the dialog is drawn into,
 * and one for what an editor of a condition gets.
 */
import { vi } from 'vitest';
import { DataManager } from '../../data.js';
import type { PersonId, RuleCond } from '../../types.js';
import { ruleCondEditor, type RuleEditorCtx, type RulePickRow } from '../../ui/person-list-rule-editors.js';
import { personListRuleMethods } from '../../ui/person-list-rule-ui.js';
import { personListNewMethods } from '../../ui/person-list-new-ui.js';

/** What an editor gets, with what it changed and the choices it opened. */
export function fakeCtx(listId: string | null = null) {
    const updates: RuleCond[] = [];
    const menus: Array<{ rows: RulePickRow[]; pick: (id: string) => void; close: () => void }> = [];
    const ctx: RuleEditorCtx = {
        path: '0', index: DataManager.getLineageIndex(), focusId: 'hostivit' as PersonId, host: null, listId, key: name => `0:${name}`,
        update: c => { updates.push(c); },
        menu: (_a, _t, rows, pick, opts) => { menus.push({ rows, pick, close: () => opts?.onClose?.() }); },
        pickPerson: (_a, _s, pick) => pick('lubor' as PersonId),
    };
    return { ctx, updates, menus };
}
export const ctl = (pc: string, value = '', v?: string) =>
    ({ dataset: { pc, ...(v !== undefined ? { v } : {}) }, value, checked: false, nextElementSibling: null }) as unknown as HTMLInputElement;
export const editor = (c: RuleCond) => ruleCondEditor(c.c)! as unknown as {
    paramsHtml(c: RuleCond, x: RuleEditorCtx): string; hint?(c: RuleCond, x: RuleEditorCtx): string; hintHtml?(c: RuleCond, x: RuleEditorCtx): string;
    input(c: RuleCond, el: HTMLInputElement, x: RuleEditorCtx): object | null; click(c: RuleCond, el: HTMLElement, x: RuleEditorCtx): void;
};

/** A stand-in for the page: what the dialog draws, and the parts it writes to. */
export function fakePage() {
    const parts = new Map<string, { textContent: string; innerHTML: string; disabled: boolean; hidden: boolean }>();
    const part = (sel: string) => {
        let p = parts.get(sel);
        if (!p) parts.set(sel, p = { textContent: '', innerHTML: '', disabled: false, hidden: false, classList: { toggle() {} }, setAttribute() {}, removeAttribute() {}, scrollTo() {}, scrollTop: 0 } as never);
        return p!;
    };
    const modal = {
        innerHTML: '', classList: { toggle() {} }, contains: () => false,
        querySelector: (sel: string) => (sel === '.pln-total' || sel.includes('"create"') ? part(sel) : null),
    };
    let shown = false;
    const overlay = { classList: {}, addEventListener() {}, querySelector: () => null, remove() { shown = false; } };
    vi.stubGlobal('document', {
        activeElement: null, createElement: () => overlay, body: { appendChild() { shown = true; } },
        querySelector: (sel: string) => (shown && sel.endsWith('.pln-modal') ? modal : null),
        getElementById: () => (shown ? overlay : null),
    });
    vi.stubGlobal('HTMLElement', class {});
    vi.stubGlobal('HTMLInputElement', class {});
    const ui = {
        ...personListRuleMethods, ...personListNewMethods, dialogStack: [] as string[],
        clearDialogStack() {}, pushDialog() {}, isPersonListsOpen: () => false, newListAgentReset() {}, listAgentGate: () => null, showPersonLists: vi.fn(), showToast: vi.fn(),
        closeRuleMenu: () => false, activeResearchId: () => null,
    };
    return { ui: ui as unknown as typeof personListNewMethods & typeof ui, modal, total: () => part('.pln-total').textContent, isOpen: () => shown };
}

/** The switch "Keep up to date", for a click. */
export const keepSwitch = () => {
    const el = { dataset: { act: 'keep' }, getAttribute: () => null } as Record<string, unknown>;
    el.closest = (sel: string) => (sel === '[data-act]' ? el : null);
    return el;
};
