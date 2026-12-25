/**
 * Slideshow of houses from the places that show them (spec 056 §2, spec 191
 * §7): the Houses window's, the selected rows of the Table, a list of houses.
 * The dialog and the show are the shared ones.
 */

import type { TreeHouse } from '../houses.js';
import type { SlideshowDialogInput } from './slideshow-dialog.js';
import { uiModule } from './module.js';

export const slideshowHousesMethods = uiModule({
    /** The dialog for these houses in this order. */
    showHousesSlideshow(houses: readonly TreeHouse[], opts: { title: string; from: SlideshowDialogInput['from']; returnFocus: HTMLElement | null }): void {
        if (!houses.length) return;
        this.showSlideshowDialog({
            source: { kind: 'houses', scope: 'given', ids: houses.map(h => h.id), title: opts.title }, from: opts.from, returnFocus: opts.returnFocus,
        });
    },
});
