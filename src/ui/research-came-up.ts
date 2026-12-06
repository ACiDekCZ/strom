/**
 * "The research came up" (spec 172 §2): a research whose mark "Research off" showed answers now, and every
 * open window that waits for it takes in what it knows without being opened again. Each window's module
 * registers its part here once (this file imports nothing, so any module may register at load).
 */

import type { UIClass } from './index.js';

/** What a window does when the research comes up; `this` is the app's UI. */
export type ResearchCameUpHook = (this: UIClass, researchId: string) => void;

const hooks: ResearchCameUpHook[] = [];

/** A window's part of "the research came up", registered once by its module. */
export function onResearchCameUp(hook: ResearchCameUpHook): void {
    if (!hooks.includes(hook)) hooks.push(hook);
}

/** Every window's part, in the order registered (one failing does not stop the others). */
export function runResearchCameUp(ui: UIClass, researchId: string): void {
    for (const hook of hooks) {
        try { hook.call(ui, researchId); } catch (err) { console.warn('Research came up: a window failed', err); }
    }
}
