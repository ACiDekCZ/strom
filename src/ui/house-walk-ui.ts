/**
 * "Go through the town's houses" (spec 145 T28 §4): the town's houses with a point and without a street photo (none,
 * or the view from above alone), one after another in the portrait editor: the street view's links and the steps
 * beside an empty stage, a pasted snapshot cut as "Use as portrait?" (§3), then Skip or Save and next; Close ends it
 * (what was saved stays). After the last house a short summary. All in the app: no research, no task, no agent.
 */

import { DataManager } from '../data.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { houseLabel, houseTitle, type TreeHouse } from '../houses.js';
import { houseFeature } from '../house-bridge.js';
import { housePanoramaLinks, houseStreetLinksHtml, houseStreetStepsHtml } from '../house-page.js';
import { createEditorOverlay, bindEditorKeys } from './crop-editor.js';
import { openPortraitEditor } from './portrait-editor.js';
import { houseStreetPick } from './house-portrait-ui.js';
import { ensureHousePageCss } from './house-page-ui.js';
import { screenshotOs } from './misc.js';
import { uiModule } from './module.js';

const esc = (s: string): string => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** A walk going on (one at a time). */
let walking = false;

/**
 * The walk's summary (§4): saved and skipped, the skipped houses by name, the closed manual tasks (only with the
 * research's `house.manualTask` and a house saved); Close (or Escape) ends it.
 */
function showWalkSummary(town: string, saved: number, skipped: readonly string[], tasks: boolean): Promise<void> {
    const PT = strings.houses.portrait;
    return new Promise((resolve) => {
        const overlay = createEditorOverlay('pe-title', `
            <div class="crop-dialog pe-dialog is-done">
                <div class="crop-toolbar pe-head">
                    <h2 id="pe-title">${esc(PT.walk)}</h2>
                    <span class="pe-who">·&nbsp;${esc(town)}</span>
                    <span class="pe-fill"></span>
                    <button type="button" class="pe-close close-btn" aria-label="${esc(strings.buttons.close)}">&times;</button>
                </div>
                <div class="pe-steps-bar"></div>
                <div class="pe-done" role="status">
                    <h3 class="pe-done-h">${esc(PT.walkDone)}</h3>
                    <p>${esc(PT.walkSummary(saved, skipped.length))}</p>
                    ${skipped.length ? `<p class="pe-done-m">${esc(PT.walkSkipped(skipped.join(', ')))}</p>` : ''}
                    ${tasks ? `<p class="pe-done-m">${esc(PT.walkTasks)}</p>` : ''}
                </div>
                <div class="crop-footer pe-foot">
                    <span class="pe-fill"></span>
                    <div class="pe-buttons"><button type="button" class="primary pe-primary pe-done-close">${esc(strings.buttons.close)}</button></div>
                </div>
            </div>`, 'pe-overlay pe-house');
        let unbind = (): void => {};
        const close = (): void => {
            unbind();
            overlay.remove();
            resolve();
        };
        unbind = bindEditorKeys(overlay, close, (e) => {
            if (e.key === 'Enter' && !(document.activeElement instanceof HTMLButtonElement)) { e.preventDefault(); close(); }
        });
        overlay.querySelector('.pe-close')?.addEventListener('click', close);
        const btn = overlay.querySelector<HTMLButtonElement>('.pe-done-close');
        btn?.addEventListener('click', close);
        btn?.focus({ preventScroll: true });
    });
}

export const houseWalkMethods = uiModule({
    /** "Go through the town's houses (N)" from the town's ⋯ (§4). */
    openHouseWalk(townKey: string, opener?: HTMLElement | null): void {
        void this.runHouseWalk(townKey, opener ?? null);
    },

    async runHouseWalk(townKey: string, opener: HTMLElement | null): Promise<void> {
        if (walking || DataManager.housesReadOnly() || DataManager.isBrowse()) return;
        const houses = this.houseWalkHouses(townKey);
        if (!houses.length) return;
        walking = true;
        // The street view's row and steps are the house page's (`.hp .hps…`).
        ensureHousePageCss();
        const PT = strings.houses.portrait;
        const lang = getCurrentLanguage();
        const os = screenshotOs();
        const town = this.houseTownName(townKey);
        const researchOf = this.houseWalkResearchOf();
        let saved = 0;
        const skipped: TreeHouse[] = [];
        let closed = false;
        try {
            for (let i = 0; i < houses.length; i++) {
                const house = this.treeHouseOf(houses[i]!.id);
                // Gone or no longer to be changed meanwhile (another window, a sync): skipped.
                if (!house || !this.housePortraitCanEdit(house.id)) { if (house) skipped.push(house); continue; }
                const data = DataManager.getData();
                const user = data.houses?.[house.id];
                const links = housePanoramaLinks(data, house, researchOf(house), lang);
                const result = await openPortraitEditor({
                    source: null,
                    title: PT.walk,
                    primaryLabel: PT.walkNext,
                    // After a paste the keys as in "Use as portrait?" (Enter saves), not the editor's "Enter Done".
                    keysText: PT.useKeys,
                    snapshot: { pick: this.houseSnapshotSource(house.id, links), mapy: links.some(l => l.id === 'mapy') },
                    walk: {
                        town, index: i + 1, count: houses.length, os,
                        house: {
                            title: houseTitle(house), ...(house.name ? { name: house.name } : {}),
                            state: user?.portrait ? 'top' : 'none', ...(user?.portrait ? { top: user.portrait } : {}),
                        },
                        streetHtml: (how) => `<div class="hps" data-hps="${how}">${houseStreetLinksHtml(links, lang)}${houseStreetStepsHtml(os, how, lang)}</div>`,
                        pickSnapshot: (load) => this.pickHouseSnapshot(load),
                        onPano: (id, url, label) => this.housePanoramaOpened(house.id, id, url, label),
                    },
                    steps: [{ subject: { kind: 'house', house, ...(house.name ? { name: house.name } : {}) } }],
                });
                if (!result) { closed = true; break; }
                const step = result.steps[0];
                if (result.action === 'skip' || !step) { skipped.push(house); continue; }
                const pick = houseStreetPick(result.snapshot ?? { pick: 'google', other: '', taken: '' }, links);
                // One undo step a house, with the step's own toast ("changing the house: …"); the window goes on.
                const now = this.houseSavePortrait(house.id, {
                    photo: step.photo, crop: step.crop, pick, ...(result.original ? { original: result.original } : {}),
                });
                if (now) saved++; else skipped.push(house);
            }
        } catch (e) {
            console.error('House walk failed:', e);
            this.showAlert(strings.personModal.photoError, 'error');
            closed = true;
        } finally {
            walking = false;
        }
        if (!closed) {
            const b = this.houseResearchBridge();
            const tasks = saved > 0 && !!b && houseFeature(b.features, 'house.manualTask');
            await showWalkSummary(town, saved, skipped.map(h => houseLabel(h.text)), tasks);
        }
        if (opener?.isConnected) opener.focus({ preventScroll: true });
    },
});
