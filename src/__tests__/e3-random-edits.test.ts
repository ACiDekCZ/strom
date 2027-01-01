/**
 * Storage safety net of spec 160 (E3), group "random edits": long rows of
 * edits with Undo and Redo among them, each row stored, read again and
 * compared byte by byte. Every row comes from its number alone, so a failure
 * names the row to run again.
 *
 * In CI a short set. A long one on request:
 *   STROM_E3_ROWS=400 STROM_E3_EDITS=120 npx vitest run src/__tests__/e3-random-edits.test.ts
 *   STROM_E3_FROM=137 STROM_E3_ROWS=1 … runs row 137 alone.
 */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { closeAllPages, resetPages } from './helpers/app-page.js';
import { mulberry32 } from './helpers/merge-trees.js';
import { brokenLinks, EDITS, expectSame, pass, printOf, richTree, settle, storedTree, WAYS } from './helpers/e3-world.js';

const ROWS = Number(process.env.STROM_E3_ROWS ?? 4);
const EDIT_COUNT = Number(process.env.STROM_E3_EDITS ?? 30);
const FROM = Number(process.env.STROM_E3_FROM ?? 1);

beforeEach(resetPages);
afterEach(closeAllPages);

it.each(WAYS)('$name: rows of random edits', { timeout: 30_000 + ROWS * EDIT_COUNT * 500 }, async way => {
    for (let row = FROM; row < FROM + ROWS; row++) {
        resetPages();
        const rnd = mulberry32(row * 7919);
        // Around the parts' limits of the ways too, so a row goes over them and back.
        const { disk } = await storedTree(way, richTree(8 + Math.floor(rnd() * 40), row));
        let page = await way.open(disk);
        // What the tree was before each step Undo can take back, and after each Redo can make again.
        let past: string[] = [];
        let future: string[] = [];
        let now = await printOf(way, page);
        const names = Object.keys(EDITS);
        for (let n = 0; n < EDIT_COUNT; n++) {
            pass();
            const at = `row ${row}, edit ${n}`;
            const dice = rnd();
            if (dice < 0.15 && past.length > 0) {
                expect(page.data.undo(), at).not.toBeNull();
                future.push(now);
                now = past.pop()!;
                expectSame(await printOf(way, page), now, `${at} (undo)`);
            } else if (dice < 0.25 && future.length > 0) {
                expect(page.data.redo(), at).not.toBeNull();
                past.push(now);
                now = future.pop()!;
                expectSame(await printOf(way, page), now, `${at} (redo)`);
            } else if (dice < 0.3) {
                // A new window goes on with the tree: its Undo starts empty.
                await settle(page);
                page.close();
                page = await way.open(disk);
                expectSame(await printOf(way, page), now, `${at} (a new window)`);
                past = []; future = [];
            } else {
                // One step for Undo, however many calls the edit makes.
                const name = names[Math.floor(rnd() * names.length)];
                page.data.runBatch(name, () => { EDITS[name](page, rnd, row * 1000 + n); });
                const after = await printOf(way, page);
                if (after !== now) { past.push(now); future = []; now = after; }
                expect(brokenLinks(page.data.getData()), `${at} (${name})`).toEqual([]);
            }
            if (rnd() < 0.2) await settle(page);
        }
        await settle(page);
        expect(page.events, `row ${row}`).toEqual([]);
        const again = await way.open(disk);
        expectSame(await printOf(way, again), now, `row ${row}, read again`);
        closeAllPages();
    }
});
