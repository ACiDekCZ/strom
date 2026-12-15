/**
 * "← Back to Tree check" (1215, Milan 15. 12.): a link from the Tree check's report that closes it on the way
 * to a person (Show in tree, a person's name, Relationships…, a shared event's editor, a house number's fact)
 * leaves a pill in the tree, the same pill as the Tree overview's "Back to overview" (`.evidence-pill`): at the
 * top of the tree, on a phone above the bottom bar. A click opens the same report again at the same section
 * and scroll. It stays while the person, the person page or the editors the link opened are used; it goes with
 * its ×, another dialog, another tree.
 */

import { strings } from '../strings.js';
import { TreeManager, ACTIVE_TREE_EVENT } from '../tree-manager.js';
import { HEALTH_OVERLAY_ID, openHealthRun, type HealthSectionId } from './tree-health-ui.js';

export const HEALTH_BACK_ID = 'health-back-pill';

/** Dialogs a link of the report opens or leads on to (the way to a person): the pill stays under them. */
const ALONG_THE_WAY: ReadonlySet<string> = new Set([
    'person-page-modal', 'person-modal', 'relationships-modal', 'relation-modal', 'event-editor-modal', 'confirmation-modal',
]);

export interface HealthBack {
    treeId: string;
    reportId: string;
    /** The section in view when the report closed. */
    section: HealthSectionId | null;
    /** The report's scroll then (its scrolling part). */
    scrollTop: number;
}

let back: HealthBack | null = null;
let watcher: MutationObserver | null = null;
let onSwitch: (() => void) | null = null;

/** The part of the report that scrolls (the desktop's rows, the phone's body). */
export function healthReportScroller(overlay: HTMLElement): HTMLElement | null {
    let el = overlay.querySelector<HTMLElement>('[data-kst-sec]')?.parentElement ?? null;
    while (el && el !== overlay) {
        const y = getComputedStyle(el).overflowY;
        if ((y === 'auto' || y === 'scroll') && el.scrollHeight > el.clientHeight) return el;
        el = el.parentElement;
    }
    return null;
}

/** Where the open report stands, to come back to; null without a kept report open. */
export function healthBackHere(): HealthBack | null {
    const r = openHealthRun();
    const overlay = document.getElementById(HEALTH_OVERLAY_ID);
    if (!r || !r.stored || !overlay) return null;
    const scroller = healthReportScroller(overlay);
    const top = scroller?.getBoundingClientRect().top ?? 0;
    const current = overlay.querySelector<HTMLElement>('.stv-topic[aria-current="true"]')?.dataset.kstTopic;
    const inView = Array.from(overlay.querySelectorAll<HTMLElement>('[data-kst-sec]'))
        .find(s => s.getBoundingClientRect().bottom > top + 1)?.dataset.kstSec;
    return {
        treeId: r.treeId, reportId: r.report.id,
        section: (current ?? inView ?? null) as HealthSectionId | null,
        scrollTop: scroller?.scrollTop ?? 0,
    };
}

/** The pill gone (its ×, another dialog, another tree, the way back taken). */
export function hideHealthBack(): void {
    back = null;
    watcher?.disconnect();
    watcher = null;
    if (onSwitch) window.removeEventListener(ACTIVE_TREE_EVENT, onSwitch);
    onSwitch = null;
    document.getElementById(HEALTH_BACK_ID)?.remove();
}

/** The way back now (tests, the pill's own click). */
export function healthBackState(): HealthBack | null {
    return back;
}

function opensAnother(el: Element): boolean {
    return el instanceof HTMLElement && el.classList.contains('modal-overlay') && el.classList.contains('active')
        && el.id !== HEALTH_BACK_ID && !ALONG_THE_WAY.has(el.id);
}

/** Show the pill for `b`; `reopen` opens the report again (at its section and scroll). */
export function showHealthBack(b: HealthBack, reopen: (b: HealthBack) => void): void {
    hideHealthBack();
    if (TreeManager.getActiveTreeId() !== b.treeId) return;
    back = b;
    const h = strings.health;
    const pill = document.createElement('div');
    pill.id = HEALTH_BACK_ID;
    pill.className = 'evidence-pill kst-back-pill';
    pill.setAttribute('role', 'region');
    pill.setAttribute('aria-label', h.title);
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'evidence-pill-back kst-back-go';
    go.textContent = h.backToCheck;
    go.onclick = () => {
        const to = back;
        hideHealthBack();
        if (to) reopen(to);
    };
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'evidence-pill-close';
    close.innerHTML = '&times;';
    close.setAttribute('aria-label', h.backToCheckHide);
    close.title = h.backToCheckHide;
    close.onclick = () => hideHealthBack();
    pill.append(go, close);
    // Before the follow pill, as the other pills: the stylesheet stacks that one after this one (`~`).
    document.body.insertBefore(pill, document.getElementById('live-follow-pill'));
    // Another dialog (a window shown or added, not one on the way to the person): the pill goes.
    const watch = (el: Element): void => watcher?.observe(el, { attributes: true, attributeFilter: ['class'] });
    watcher = new MutationObserver((records) => {
        for (const m of records) {
            if (m.type === 'attributes' && opensAnother(m.target as Element)) { hideHealthBack(); return; }
            for (const n of Array.from(m.addedNodes)) {
                if (!(n instanceof HTMLElement) || !n.classList.contains('modal-overlay')) continue;
                if (opensAnother(n)) { hideHealthBack(); return; }
                watch(n);
            }
        }
    });
    watcher.observe(document.body, { childList: true });
    for (const el of Array.from(document.querySelectorAll('body > .modal-overlay'))) watch(el);
    onSwitch = () => { if (back && TreeManager.getActiveTreeId() !== back.treeId) hideHealthBack(); };
    window.addEventListener(ACTIVE_TREE_EVENT, onSwitch);
}

/** The report opened again by the way back: the section marked in its list, its scroll as it was. */
export function restoreHealthBack(b: HealthBack): void {
    const overlay = document.getElementById(HEALTH_OVERLAY_ID);
    if (!overlay) return;
    if (b.section) {
        for (const t of Array.from(overlay.querySelectorAll<HTMLElement>('.stv-topic'))) {
            if (t.dataset.kstTopic === b.section) t.setAttribute('aria-current', 'true');
            else t.removeAttribute('aria-current');
        }
    }
    // After the report's own first frame (its Data issues drawn, its focus set).
    requestAnimationFrame(() => requestAnimationFrame(() => {
        const s = healthReportScroller(overlay);
        if (s) s.scrollTop = b.scrollTop;
    }));
}
