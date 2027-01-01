/**
 * A large invented tree for the specs of drawing in parts (src/card-drawing.ts)
 * and in tasks (renderer.ts FIRST_DRAW_IN_TASKS).
 */

import type { Page } from '@playwright/test';

/** Five generations of invented people, more than the threshold, and all of them reachable from the first; `born`: with a year, so a second tree of the same people matches them; `children` of each couple. */
export async function largeTree(page: Page, born = false, children = 4): Promise<void> {
    await page.evaluate(async ([born, children]) => {
        const persons: Record<string, unknown> = {}, partnerships: Record<string, unknown> = {};
        let n = 0;
        const person = (gender: string, parentIds: string[]): string => {
            const id = `p${n++}`;
            persons[id] = { id, firstName: `Zkusmo${n}`, lastName: 'Zvonek', gender, isPlaceholder: false, parentIds, childIds: [], partnerships: [], ...(born ? { birthDate: '1900' } : {}) };
            return id;
        };
        const family = (id: string, depth: number): void => {
            const q = person('female', []), u = `u${id}`;
            const kids = depth === 0 ? [] : Array.from({ length: children }, () => person('male', [id, q]));
            partnerships[u] = { id: u, person1Id: id, person2Id: q, childIds: kids, status: 'married' };
            for (const p of [id, q]) Object.assign(persons[p] as object, { partnerships: [u], childIds: kids });
            for (const k of kids) family(k, depth - 1);
        };
        family(person('male', []), 4);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (window as any).Strom.DataManager.importAsNewTree({ persons, partnerships, defaultPersonId: 'p0' }, 'Zvonek');
    }, [born, children] as const);
}

/** Children of each couple that make largeTree larger than LARGE_TREE_CARDS (src/layout/pipeline/pack-large.ts): 3,110 people. */
export const CHILDREN_OF_THOUSANDS = 6;

/** Children of each couple that make largeTree one whose page holds only the cards of the view (CARDS_FROM_LAYOUT, src/card-drawing.ts): 1,562 people. */
export const CHILDREN_IN_VIEW = 5;

/** What the drawn tree shows: the cards in their order, the lines, the labels of the generations. */
export const treeView = (page: Page) => page.evaluate(() => ({
    cards: [...document.querySelectorAll<HTMLElement>('#tree-canvas > .person-card')].map(c => `${c.dataset.id} ${c.style.left} ${c.style.top} ${c.className}`),
    lines: document.getElementById('tree-lines')!.innerHTML,
    labels: [...document.querySelectorAll<HTMLElement>('#gen-labels .gen-label')].map(l => l.style.display === 'none' ? 'hidden' : `${l.textContent} ${l.style.top} ${l.style.transform}`),
}));

/** Every card of the tree is on the page (a large tree draws them in parts). */
export const allDrawn = (page: Page): Promise<void> => page.evaluate(() => window.Strom.TreeRenderer.cardsDrawn());

/** The names fitted in the cards' own font: fonts that came late have them fitted again, a few cards at a time. */
export async function namesFitted(page: Page): Promise<void> {
    await page.evaluate(async () => {
        await document.fonts.ready;
        const names = (): string => [...document.querySelectorAll('#tree-canvas > .person-card .name')].map(n => n.className).join();
        for (let was = '', same = 0; same < 5;) {
            await new Promise(r => setTimeout(r, 50));
            const now = names();
            same = now === was ? same + 1 : 0;
            was = now;
        }
    });
}

/** The same tree drawn at once, in one go: a page in the background draws so. */
export async function drawAtOnce(page: Page): Promise<void> {
    await page.evaluate(async () => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        try { await window.Strom.TreeRenderer.renderAsync(); } finally { delete (document as unknown as { hidden?: boolean }).hidden; }
    });
}
