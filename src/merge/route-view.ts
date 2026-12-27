/**
 * The route of a merge (spec 204 §4): on the left where people come from and
 * that it stays as it is, on the right the tree that changes, between them
 * the arrow saying what it does; "Swap direction" turns it round. Drawn the
 * same in step 1 and in Change structure… › From another tree.
 */

import { strings } from '../strings.js';

export interface RouteEnd {
    name: string;
    /** Its people; null = not said (a new tree). */
    persons: number | null;
}

export interface RouteView {
    from: RouteEnd & { file: boolean };
    to: RouteEnd;
    /** What the route does: adds people, only completes details, or only compares (nothing changes). */
    does: 'adds' | 'fills' | 'compares';
    /** The Swap button; absent for a file. `blocked`: why it cannot be ('' = it can). */
    swap?: { blocked: string };
}

const ARROW = '<svg class="merge-route-line" width="72" height="14" viewBox="0 0 72 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 7h67M63 2l6 5-6 5"/></svg>';

const esc = (text: string): string => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

export function routeHtml(r: RouteView): string {
    const W = strings.mergeWizard;
    const compares = r.does === 'compares';
    const end = (e: RouteEnd, state: string, cls: string): string => {
        const line = [e.persons === null ? '' : W.treeLine(e.persons, false, false, null), state].filter(Boolean).join(' · ');
        return `<span class="merge-s1-end ${cls}"><b title="${esc(e.name)}">${esc(e.name)}</b><span class="merge-s1-meta">${esc(line)}</span></span>`;
    };
    const does = { adds: W.routeAdds, fills: W.routeFills, compares: W.routeCompares }[r.does];
    const stays = r.from.file ? W.routeFileStays : W.routeStays;
    const changes = compares ? W.routeStays : r.does === 'fills' ? W.routeChanges : W.routeTakes;
    const swap = r.swap
        ? `<button type="button" class="secondary merge-s1-swap" data-s1="swap"${r.swap.blocked ? ` aria-disabled="true" title="${esc(r.swap.blocked)}"` : ''}><span aria-hidden="true">⇄</span> ${esc(W.swap)}</button>` : '';
    return `<div class="merge-s1-route" role="group" aria-label="${esc(W.fromTo)}">${end(r.from, stays, 'is-from')}`
        + `<span class="merge-s1-arrow"><span>${esc(does)}</span>${ARROW}</span>${end(r.to, changes, 'is-to')}${swap}</div>`;
}
