/** The poster of a large tree taken to the print (export-poster-large*.spec.ts). */

import { expect, Page } from '@playwright/test';
import { openApp } from './helpers.js';
import { CHILDREN_OF_THOUSANDS, largeTree } from './large-tree.js';

/** The whole tree of thousands printed at its full size: what stands on the page when the print opens. */
export async function printsWholeLargePoster(page: Page): Promise<void> {
    await openApp(page);
    // With years of birth: nobody is taken for living, so the poster writes the whole names.
    await largeTree(page, true, CHILDREN_OF_THOUSANDS);
    const printed = await page.evaluate(async () => {
        const { TreeRenderer, UI } = window.Strom;
        TreeRenderer.setFocusDepth(1, 9);
        await TreeRenderer.renderAsync();
        const sheets = () => [...document.querySelectorAll<HTMLImageElement>('#poster-print img')];
        const before = { opened: 0, sheets: 0, blank: 0, addresses: 0, cards: 0 };
        window.print = () => {
            const imgs = sheets();
            Object.assign(before, { opened: before.opened + 1, sheets: imgs.length, blank: imgs.filter(i => !i.complete || i.naturalWidth === 0).length, addresses: new Set(imgs.map(i => i.src)).size });
        };
        UI.showPosterDialog();
        await UI.printPosterPdf();
        const address = sheets()[0]?.src ?? '';
        const svg = address ? await (await fetch(address)).text() : '';
        const people = Object.keys(window.Strom.DataManager.getData().persons).length;
        const names = new Set(svg.match(/Zkusmo\d+/g)).size;
        window.dispatchEvent(new Event('afterprint'));
        const freed = await fetch(address).then(() => false, () => true);
        return { ...before, people, names, freed, left: sheets().length };
    });
    expect(printed.opened).toBe(1);
    expect(printed.sheets).toBeGreaterThan(300);
    expect(printed.blank, 'every sheet has its picture').toBe(0);
    expect(printed.addresses, 'one picture for all sheets').toBe(1);
    expect(printed.names, 'nobody is missing in the picture').toBe(printed.people);
    expect(printed.freed, 'the picture is let go after the print').toBe(true);
    expect(printed.left).toBe(0);
    await expect(page.locator('#confirmation-modal')).not.toHaveClass(/active/);
}
