/**
 * The result of an addition is seen (spec 178 §12): after Add parent /
 * partner / child / sibling, the family wizard and a new person of the
 * person dialog, the new card shows and lights up for a moment.
 *
 *  - its card in the view: only the light (the view does not move);
 *  - drawn out of the view: the view moves to it (several: to all of them);
 *  - an ancestor beyond the ancestor depth (the person it was added to at
 *    the depth's edge): the depth one more, at most as far as the tree goes;
 *    still not drawn: the focus on the person it was added to (the child);
 *  - a person on its own (no anchor): the focus on the person.
 *
 * Only the views with person cards (Family, Descendants) move; the others
 * are left as they are. The light lasts about 2 s, without its fade when
 * motion is reduced (index.html `.person-card.reveal-glow`). The undo pill
 * of the addition carries "Show" (it runs the same again, without drawing).
 */

import { ensureCard } from '../card-drawing.js';
import { DataManager } from '../data.js';
import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import type { PersonId } from '../types.js';
import { strings } from '../strings.js';
import { uiModule } from './module.js';

/** How long the new card stays lit. */
export const REVEAL_HIGHLIGHT_MS = 2000;

/** What the reveal does next. */
export type RevealStep = 'highlight' | 'center' | 'deeper' | 'focus-anchor' | 'focus-self' | 'none';

/** What the reveal knows after a drawing. */
export interface RevealState {
    /** The view draws person cards (Family, Descendants). */
    cards: boolean;
    /** How many of the new people have a card. */
    drawn: number;
    /** Every drawn card is whole in the view. */
    allInView: boolean;
    /** A new parent of the anchor is not drawn while the anchor stands at the edge of the ancestor depth. */
    parentBeyondDepth: boolean;
    /** The ancestor depth may grow by one. */
    canDeepen: boolean;
    /** The depth was raised (or the focus moved) by this reveal already. */
    deepened: boolean;
    refocused: boolean;
    /** The person the new ones were added to (null: a person on its own). */
    hasAnchor: boolean;
}

/** The reveal's next step (pure: the decision table of spec 178 §12). */
export function revealStep(s: RevealState): RevealStep {
    if (!s.cards) return 'none';
    if (s.parentBeyondDepth && s.canDeepen && !s.deepened && !s.refocused) return 'deeper';
    if (s.drawn === 0) {
        if (s.refocused) return 'none';
        return s.hasAnchor ? 'focus-anchor' : 'focus-self';
    }
    return s.allInView ? 'highlight' : 'center';
}

function cardOf(id: PersonId): HTMLElement | null {
    ensureCard(id);
    return document.querySelector<HTMLElement>(`#tree-canvas > .person-card[data-id="${CSS.escape(id)}"]`);
}

/** The card whole inside the tree's container. */
function inView(card: HTMLElement): boolean {
    const box = document.getElementById('tree-container')?.getBoundingClientRect();
    if (!box) return false;
    const r = card.getBoundingClientRect();
    return r.width > 0 && r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom;
}

/** Light the cards for a moment (the ring of the search's highlight; the fade off with reduced motion). */
function light(cards: HTMLElement[]): void {
    for (const card of cards) {
        card.classList.add('highlighted', 'reveal-glow');
        setTimeout(() => card.classList.remove('highlighted'), REVEAL_HIGHLIGHT_MS);
        setTimeout(() => card.classList.remove('reveal-glow'), REVEAL_HIGHLIGHT_MS + 400);
    }
}

function stateOf(ids: readonly PersonId[], anchorId: PersonId | null, done: { deepened: boolean; refocused: boolean }): RevealState {
    const mode = TreeRenderer.getViewMode();
    const cards = mode === 'family' || mode === 'descendants';
    const drawn = ids.map(cardOf).filter((c): c is HTMLElement => !!c);
    const anchor = anchorId ? DataManager.getPerson(anchorId) : undefined;
    const parentBeyondDepth = !!anchor && mode === 'family' && TreeRenderer.isAtDepthEdge(anchor.id)
        && ids.some(id => anchor.parentIds.includes(id) && !cardOf(id));
    return {
        cards,
        drawn: drawn.length,
        allInView: drawn.every(inView),
        parentBeyondDepth,
        canDeepen: TreeRenderer.getFocusDepthUp() < TreeRenderer.getMaxFocusDepth().up,
        deepened: done.deepened,
        refocused: done.refocused,
        hasAnchor: !!anchor,
    };
}

export const revealMethods = uiModule({
    /** Enter on a focused card (spec 178 §12): the person's editor, as the menu's Edit opens it. */
    openPersonEditorFromCard(id: PersonId): void {
        if (!DataManager.getPerson(id)) return;
        this.hideContextMenu();
        this.clearDialogStack();
        this.pushDialog('person-modal');
        this.showEditPersonModal(id);
    },

    /**
     * Show the person just added (spec 178 §12); `anchorId`: the person it was
     * added to (null: a person on its own). `opts.render`: draw the tree first
     * (the save's own drawing); "Show" on the pill only looks again.
     */
    async revealNewPerson(id: PersonId, anchorId: PersonId | null, opts: { render?: boolean } = {}): Promise<void> {
        await this.revealNewPeople([id], anchorId, opts);
    },

    /** The same for several people added at once (the family wizard): the view takes them all. */
    async revealNewPeople(ids: readonly PersonId[], anchorId: PersonId | null, opts: { render?: boolean } = {}): Promise<void> {
        if (opts.render !== false) await TreeRenderer.renderAsync();
        const people = ids.filter(id => !!DataManager.getPerson(id));
        if (people.length === 0) return;
        const done = { deepened: false, refocused: false };
        // At most: one step deeper, one change of focus, then the view moves or lights.
        for (let i = 0; i < 4; i++) {
            const step = revealStep(stateOf(people, anchorId, done));
            if (step === 'none') return;
            if (step === 'deeper') {
                done.deepened = true;
                const max = TreeRenderer.getMaxFocusDepth().up;
                TreeRenderer.setFocusDepth(Math.min(max, TreeRenderer.getFocusDepthUp() + 1), TreeRenderer.getFocusDepthDown());
                await TreeRenderer.renderAsync();
                continue;
            }
            if (step === 'focus-anchor' || step === 'focus-self') {
                done.refocused = true;
                await TreeRenderer.setFocus(step === 'focus-anchor' && anchorId ? anchorId : people[0]);
                continue;
            }
            const drawn = people.map(cardOf).filter((c): c is HTMLElement => !!c);
            if (step === 'center') {
                if (drawn.length === 1) ZoomPan.centerOnPerson(drawn[0].dataset.id as PersonId);
                else ZoomPan.fitPersons([...(anchorId ? [anchorId] : []), ...drawn.map(c => c.dataset.id as PersonId)]);
            }
            // The view moved: the cards as drawn now (a move does not draw them again).
            light(people.map(cardOf).filter((c): c is HTMLElement => !!c));
            return;
        }
    },

    /**
     * After an addition: "Show" on its undo pill beside Undo (it shows the
     * people again, without drawing), then the reveal itself.
     */
    revealAdded(ids: readonly PersonId[], anchorId: PersonId | null): void {
        const people = ids.filter(id => !!DataManager.getPerson(id));
        if (people.length === 0) return;
        this.addUndoToastLead(strings.undo.show, () => {
            void this.revealNewPeople(people, anchorId, { render: false });
        });
        void this.revealNewPeople(people, anchorId);
    },
});
