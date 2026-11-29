/**
 * View mode on the screens (spec 153 §4–§6): what is open when view mode goes on or off is drawn again —
 * the Research button and the live panel (§5: none in view mode, the tree goes on following), the ⋯ menu's
 * rows, the tree overview and the Table without their checks (§4), the houses, the materials and the map (§6). The drawing itself
 * asks DataManager.isBrowse() (or hides under body.browse-mode); this only redraws on
 * `strom:browse-changed`. A print in view mode is the read-only print (body.view-mode-print, §6).
 */

import { DataManager } from '../data.js';
import { getUI } from '../ui-ref.js';
import { uiModule } from './module.js';
import { BROWSE_CHANGED_EVENT } from './browse-mode-ui.js';

/** The class the print in view mode put on, taken off after it. */
const PRINT_CLASS = 'view-mode-print';
let printAdded = false;

export const browseScreensMethods = uiModule({
    /** Everything open drawn again for view mode on or off (no data changed). */
    afterBrowseScreens(): void {
        this.refreshResearchMenu();
        this.renderLivePanel();
        this.syncLivePanelVisibility();
        this.refreshActionMenuBadges();
        // The tree overview: its checks' sections go at once in view mode; out of it the overview is drawn anew.
        const tov = document.getElementById('tree-overview-modal');
        if (tov) {
            if (DataManager.isBrowse()) tov.querySelectorAll('.tov-sec:is([data-section="focus"], [data-section="quality"])').forEach(s => s.remove());
            this.refreshTreeOverview();
        }
        this.refreshHousesWindow();
        this.refreshMaterialsWindow();
        // The Table without (or again with) the checks' columns and marks; the map without its lookup and Places.
        this.redrawTableNow();
        this.refreshMapPlaceStates();
    },
});

if (typeof window !== 'undefined') {
    window.addEventListener(BROWSE_CHANGED_EVENT, () => getUI().afterBrowseScreens());
    window.addEventListener('beforeprint', () => {
        if (!DataManager.isBrowse() || document.body.classList.contains(PRINT_CLASS)) return;
        document.body.classList.add(PRINT_CLASS);
        printAdded = true;
    });
    window.addEventListener('afterprint', () => {
        if (printAdded) document.body.classList.remove(PRINT_CLASS);
        printAdded = false;
    });
}
