/**
 * Storage safety net of spec 160 (E3), group "a tree that is not whole" (B1):
 * while the open tree is not whole, nothing gives a part of it or an empty
 * tree in its place, and no way of saving writes anything.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StromData } from '../types.js';
import { closeAllPages, resetPages, type AppPage } from './helpers/app-page.js';
import type { FakeDisk } from './helpers/fake-disk.js';
import { mulberry32 } from './helpers/merge-trees.js';
import { EDITS, expectSame, pass, picture, printOf, richTree, settle, storedTree, WAY, WAYS } from './helpers/e3-world.js';

beforeEach(resetPages);
afterEach(closeAllPages);

const NOT_WHOLE = { name: 'TreeNotWholeError' };
const SRC = join(process.cwd(), 'src');
const text = (file: string): string => readFileSync(join(SRC, file), 'utf8');

/** The window's tree is not whole from now on; gives back what it held and the way to hold it again. */
function takeAway(page: AppPage): { kept: StromData; giveBack(): void } {
    const manager = page.data as unknown as { held: StromData | null };
    const kept = manager.held!;
    manager.held = null;
    return { kept, giveBack: () => { manager.held = kept; } };
}

/** The disk as text, for an exact comparison. */
const stored = (disk: FakeDisk): string => JSON.stringify([disk.dump(), [...disk.local].sort()]);

/** The window as an edit that read its tree before sees it: who is there it knows, everything else goes to the data. */
function knowing(page: AppPage, kept: StromData): AppPage {
    const data = new Proxy(page.data, {
        get(target, key) {
            if (key === 'getData') return () => kept;
            if (key === 'getPerson') return (id: string) => (kept.persons as Record<string, unknown>)[id];
            const value = (target as unknown as Record<PropertyKey, unknown>)[key];
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });
    return { data } as unknown as AppPage;
}

describe.each(WAYS)('$name: the data', way => {
    it('are not given, no edit is taken and nothing is stored; whole again, the tree is as it was', async () => {
        const { disk } = await storedTree(way, richTree(45));
        const page = await way.open(disk);
        page.data.updatePerson(Object.keys(page.data.getData().persons)[0] as never, { notes: 'před tím' } as never);
        await settle(page);
        const before = await printOf(way, page), onDisk = stored(disk);
        const { kept, giveBack } = takeAway(page);
        expect(() => page.data.getData()).toThrowError(expect.objectContaining(NOT_WHOLE));
        for (const [name, edit] of Object.entries(EDITS)) {
            pass();
            expect(() => edit(knowing(page, structuredClone(kept)), mulberry32(3), 1), name).toThrowError(expect.objectContaining(NOT_WHOLE));
        }
        expect(() => page.data.undo()).toThrowError(expect.objectContaining(NOT_WHOLE));
        await settle(page);
        expect(stored(disk) === onDisk).toBe(true);
        giveBack();
        expectSame(await printOf(way, page), before);
        page.data.undo();
        page.data.redo();
        await settle(page);
        expectSame(await printOf(way, page), before);
    });
});

describe('what answers a failure with a stand-in lets this one through', () => {
    it('a backup that could not be made is not taken for one that failed', async () => {
        const { disk } = await storedTree(WAY, richTree(20));
        const page = await WAY.open(disk);
        const onDisk = stored(disk);
        takeAway(page);
        for (const reason of ['pre-merge', 'pre-import', 'pre-first-send', 'pre-research-load', 'manual'] as const) {
            await expect(page.data.snapshotNow(reason), reason).rejects.toMatchObject(NOT_WHOLE);
        }
        expect(stored(disk) === onDisk).toBe(true);
    });

    it('the cleanup of images removes nothing: those only the undo steps name would be lost', async () => {
        const { disk } = await storedTree(WAY, richTree(20));
        const page = await WAY.open(disk);
        const who = Object.keys(page.data.getData().persons)[0] as never;
        const added = page.data.addAttachment(who, { name: 'foto.jpg', mimeType: 'image/jpeg', dataUrl: picture(4242), sizeBytes: 900 } as never);
        await settle(page);
        expect(added).toBeTruthy();
        page.data.undo();
        await settle(page);
        const images = (): string[] => [...disk.rows('media').keys()].map(String);
        const before = images();
        const { giveBack } = takeAway(page);
        // Twice, more than the week of grace apart.
        for (let i = 0; i < 2; i++) { await page.app.collectPoolGarbage(); pass(9 * 24 * 3600 * 1000); }
        expect(images()).toEqual(before);
        giveBack();
        page.data.redo();
        await settle(page);
        expect(JSON.stringify(await WAY.mode.whole(page))).toContain(picture(4242));
    });

    it('the held tree is set in one place, and read in one place', () => {
        const uses = text('data.ts').split('\n').filter(l => /\bthis\.held\b/.test(l)).map(l => l.trim());
        expect(uses).toEqual(['if (this.held === null) {', 'return this.held;', 'this.held = whole;']);
    });
});
