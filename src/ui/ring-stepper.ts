/**
 * The circle of kinship control (spec 164 §1): "Circle − n +" and what the
 * circle adds. One markup in the three places that show it: the Family
 * section of the person's detail on the axis, the axis bar (without what the
 * circle adds) and the Selection block of "Selection ▾" and the Scope sheet.
 * The stepper is the depth stepper's markup (as the selection's generations,
 * src/rod-picker.ts); the buttons carry `data-ring-step="-1|1"`.
 */

import { strings } from '../strings.js';
import type { FamilyRing } from '../lineage.js';

export interface RingStepperOptions {
    /** The circle, or 'custom' for own axes (− / + then jump to the nearest circle). */
    value: FamilyRing | 'custom';
    /** Show what the circle adds (default true; the axis bar leaves it out). */
    say?: boolean;
    /** The people of the selection, the person included ("· 17 people"); the detail counts in its heading instead. */
    count?: number;
    /** The circle adds no one over the one below: "· no one else" and the added text muted. */
    nobody?: boolean;
    /** Own axes: the rule in words without the name (shown) … */
    ruleText?: string;
    /** … and whole (the title). */
    ruleTitle?: string;
}

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** The value shown between − and +: 1 … 4, "all", "custom". */
export function ringValueText(value: FamilyRing | 'custom'): string {
    const R = strings.timeline.ring;
    return value === 'custom' ? R.custom : value === 'all' ? R.all : String(value);
}

/** What a circle adds over the one below (the whole first and last: "Closest family", "All blood relatives"). */
export function ringSayText(value: FamilyRing): string {
    const R = strings.timeline.ring;
    return R.say[value === 'all' ? 4 : value - 1];
}

/** The control's markup (trusted: every text escaped here). */
export function ringStepperHtml(o: RingStepperOptions): string {
    const R = strings.timeline.ring;
    const v = o.value;
    const btn = (dir: 1 | -1): string => {
        const off = dir < 0 ? v === 1 : v === 'all';
        return `<button type="button" class="depth-stepper-btn" data-ring-step="${dir}" aria-label="${esc(dir < 0 ? R.fewer : R.more)}"${off ? ' disabled' : ''}>${dir < 0 ? '−' : '+'}</button>`;
    };
    const stepper = `<span class="depth-stepper"><span class="depth-stepper-label">${esc(R.label)}</span>`
        + `<span class="depth-stepper-group" role="group" aria-label="${esc(R.label)}">`
        + `${btn(-1)}<span class="depth-stepper-value" aria-live="polite">${esc(ringValueText(v))}</span>${btn(1)}</span></span>`;
    let say = '';
    if (o.say !== false) {
        const added = v === 'custom' ? o.ruleText ?? '' : ringSayText(v);
        const tail = [o.nobody ? R.nobody : null, o.count !== undefined ? R.people(o.count) : null].filter((x): x is string => !!x);
        const title = v === 'custom' && o.ruleTitle ? ` title="${esc(o.ruleTitle)}"` : '';
        say = `<span class="ring-say${o.nobody ? ' is-none' : ''}"${title}><span class="ring-add">${esc(added)}</span>`
            + `${tail.length ? ` <span class="ring-n">· ${esc(tail.join(' · '))}</span>` : ''}</span>`;
    }
    return `<span class="ring">${stepper}${say}</span>`;
}

/**
 * Wire the control's − / + inside `root` (delegated, once per root): a click
 * on an enabled button calls `onStep` with its direction. Returns the
 * unwiring.
 */
export function wireRingStepper(root: HTMLElement, onStep: (dir: 1 | -1) => void): () => void {
    const onClick = (e: MouseEvent): void => {
        const btn = (e.target as Element | null)?.closest<HTMLButtonElement>('[data-ring-step]');
        if (!btn || !root.contains(btn) || btn.disabled) return;
        e.preventDefault();
        onStep(btn.dataset.ringStep === '-1' ? -1 : 1);
    };
    root.addEventListener('click', onClick);
    return () => root.removeEventListener('click', onClick);
}
