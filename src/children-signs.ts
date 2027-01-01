/**
 * Where the children are (spec 160): in a large tree the children of a couple
 * may stand many screens to a side, and under the couple there is only a line
 * that runs out of the view. A sign beside the line says how many stand that
 * way ("◂ 3 children", "5 children ▸"); a click moves the view to the nearest
 * of them. Only while no child of the couple is on the screen.
 */

import { canvasX } from './canvas-origin.js';
import type { Connection } from './layout/pipeline/types.js';
import type { PersonId } from './types.js';

/** The sign's place under the card and its height (index.html .children-sign). */
export const SIGN_GAP = 10;
export const SIGN_HEIGHT = 20;

export interface ChildrenSign {
    unionId: string;
    /** The line's place. */
    x: number;
    side: 'left' | 'right';
    /** The children that way, the nearest first. */
    childIds: PersonId[];
}

/** The couples whose line is in the view and none of whose children is, and the ways to them. */
export function childrenOutOfView(connections: readonly Connection[], view: { left: number; right: number; top: number; bottom: number }, cardWidth: number): ChildrenSign[] {
    const signs: ChildrenSign[] = [];
    const half = cardWidth / 2;
    for (const c of connections) {
        if (c.stemX < view.left || c.stemX > view.right || c.stemBottomY < view.top || c.stemTopY > view.bottom) continue;
        const left: typeof c.drops = [], right: typeof c.drops = [];
        for (const d of c.drops) {
            if (d.x + half <= view.left) left.push(d); else if (d.x - half >= view.right) right.push(d); else break;
        }
        if (left.length + right.length < c.drops.length) continue;
        left.sort((a, b) => b.x - a.x);
        right.sort((a, b) => a.x - b.x);
        if (left.length > 0) signs.push({ unionId: c.unionId, x: c.stemX, side: 'left', childIds: left.map(d => d.personId) });
        if (right.length > 0) signs.push({ unionId: c.unionId, x: c.stemX, side: 'right', childIds: right.map(d => d.personId) });
    }
    return signs;
}

/** The signs on the page; they change only when others are to be seen. */
export class ChildrenSigns {
    private shown = '';
    private readonly els: Array<{ sign: ChildrenSign; el: HTMLButtonElement }> = [];

    /**
     * `topOf`: under the couple's card. `cardOf`: the couple's card on the page, the sign follows it in the
     * order of Tab. `reachOf`: the room a finger has above and under the sign with no card in it.
     * `text`, `label`: what it says and says to a screen reader.
     */
    constructor(private readonly canvas: HTMLElement, private readonly host: {
        topOf: (sign: ChildrenSign) => number | null;
        cardOf: (sign: ChildrenSign) => HTMLElement | null;
        reachOf: (sign: ChildrenSign, top: number) => { above: number; below: number };
        text: (count: number) => string;
        label: (sign: ChildrenSign) => string;
        open: (sign: ChildrenSign, byKeyboard: boolean) => void;
    }) {}

    show(signs: readonly ChildrenSign[]): void {
        const key = signs.map(s => `${s.unionId} ${s.side} ${s.childIds.length} ${canvasX(s.x)}`).join();
        if (key === this.shown) {
            this.place();
            return;
        }
        this.clear();
        this.shown = key;
        for (const sign of signs) {
            const top = this.host.topOf(sign);
            if (top === null) continue;
            const el = document.createElement('button');
            el.type = 'button';
            el.className = `children-sign is-${sign.side}`;
            el.style.left = `${canvasX(sign.x)}px`;
            el.style.top = `${top}px`;
            const { above, below } = this.host.reachOf(sign, top);
            el.style.setProperty('--reach-above', `${above}px`);
            el.style.setProperty('--reach-room', `${above + SIGN_HEIGHT + below}px`);
            const text = document.createElement('span');
            text.textContent = this.host.text(sign.childIds.length);
            const arrow = document.createElement('span');
            arrow.className = 'children-sign-arrow';
            arrow.textContent = '▸'; // mirrored to the left: fonts draw ◂ in another size
            if (sign.side === 'left') el.append(arrow, text); else el.append(text, arrow);
            el.setAttribute('aria-label', this.host.label(sign));
            el.addEventListener('click', e => { e.stopPropagation(); this.host.open(sign, e.detail === 0); });
            this.els.push({ sign, el });
        }
        this.place();
    }

    /** Each sign right after its couple's card, also when that card comes to the page or back to it later. */
    private place(): void {
        const last = new Map<HTMLElement, HTMLElement>();
        for (const { sign, el } of this.els) {
            const card = this.host.cardOf(sign);
            if (!card) {
                if (!el.isConnected) this.canvas.append(el);
                continue;
            }
            const before = last.get(card) ?? card;
            // One in use stays where it is: moved, it would lose the focus.
            if (before.nextElementSibling !== el && el !== document.activeElement) before.after(el);
            last.set(card, el);
        }
    }

    clear(): void {
        for (const { el } of this.els) el.remove();
        this.els.length = 0;
        this.shown = '';
    }
}
