/**
 * Storage safety net of spec 160 (E3), group "a tree that is not whole" (B1):
 * while the open tree is not whole, nothing gives a part of it or an empty
 * tree in its place, and no way of saving writes anything.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StromData, TreeId } from '../types.js';
import { clock, closeAllPages, resetPages, type AppPage } from './helpers/app-page.js';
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
        expect(uses).toEqual(['if (this.held === null) {', 'return this.held;', 'return this.held === null ? this.currentTreeId : null;', 'this.held = whole;']);
    });
});

/** What the disk holds of the trees themselves (the list of trees aside: it keeps times and counts). */
const treesOn = (disk: FakeDisk): string => JSON.stringify([...disk.rows('trees')].filter(([key]) => String(key) !== '_index')
    .sort(([a], [b]) => (String(a) < String(b) ? -1 : 1)));

/** Every way to have a tree stored by its id, past the data: each is handed a whole tree and still must not store it. */
type Save = (page: AppPage, id: TreeId, data: StromData) => unknown;
const SAVES: Readonly<Record<string, { save: Save; says?: unknown }>> = {
    'a save': { save: (p, id, d) => p.trees.saveTreeData(id, d) },
    'a confirmed save (a merge)': { save: (p, id, d) => p.trees.saveTreeDataConfirmed(id, d, { quiet: true }), says: false },
    'the stored data again (the encryption)': { save: (p, id, d) => p.trees.saveTreeDataConfirmed(id, d, { asStored: true, quiet: true }), says: false },
    'an import over it': { save: (p, id, d) => p.trees.updateTreeFromImport(id, d) },
    'the person in the centre': { save: (p, id, d) => p.trees.setDefaultPerson(id, Object.keys(d.persons)[1] as never) },
    'the view it opens in': { save: (p, id) => p.trees.setDefaultView(id, 'last') },
    'the undo of a merge undone': { save: (p, id, d) => p.app.writeRestore(id, d, 'none'), says: false },
    'its parts joined': { save: (p, id) => p.trees.joinTreeParts(id), says: false },
    'a state rescued on leaving': {
        save: (p, id, d) => {
            p.disk.local.set(`strom-save-rescue:${id}@other`, JSON.stringify({ at: clock.now, base: null, data: d }));
            (p.trees as unknown as { restoreRescuedSaves(): void }).restoreRescuedSaves();
        },
    },
};

describe.each(WAYS)('$name: the guard of the saves (T1)', way => {
    it('no way of saving stores a tree that is not whole; whole again, it is stored', async () => {
        const { disk, id } = await storedTree(way, richTree(45));
        const page = await way.open(disk);
        await settle(page);
        const before = treesOn(disk);
        const { kept, giveBack } = takeAway(page);
        const changed = (n: number): StromData => {
            const d = structuredClone(kept);
            Object.values(d.persons)[0].notes = `změna ${n}`;
            return d;
        };
        let n = 0;
        for (const [name, { save, says }] of Object.entries(SAVES)) {
            pass();
            const answer = await save(page, id, changed(++n));
            if (says !== undefined) expect(answer, name).toBe(says);
            await settle(page);
            expect(treesOn(disk) === before, name).toBe(true);
        }
        // Its photos: the tree is asked for first.
        await expect(page.app.keepFetchedImages(id)).rejects.toMatchObject(NOT_WHOLE);
        // The encryption: not finished, or ended by the error; the tree as it was.
        const outcome = await page.app.switchEncryption(way.form.password ? 'off' : 'on').catch((err: Error) => err.name);
        expect(['unfinished', NOT_WHOLE.name]).toContain(outcome);
        await settle(page);
        expect(treesOn(disk) === before).toBe(true);
        expect(page.trees.hasFailedWrite(id)).toBe(false);
        // Said, and never as a tree that cannot be read.
        expect([...new Set(page.events)]).toEqual(['strom:save-failed']);
        // The rescued state waits for a start that can store it.
        expect([...disk.local.keys()].some(k => k.startsWith('strom-save-rescue:')) || !!way.form.password).toBe(true);

        giveBack();
        pass();
        expect(await page.trees.saveTreeDataConfirmed(id, changed(99))).toBe(true);
        expect(treesOn(disk) === before).toBe(false);
    });

    it('a whole state handed over before is stored, and other trees are saved as ever', async () => {
        const { disk, id } = await storedTree(way, richTree(45));
        const page = await way.open(disk);
        const who = Object.keys(page.data.getData().persons)[0];
        page.data.updatePerson(who as never, { notes: 'těsně před tím' } as never);
        const { kept } = takeAway(page);
        const other = page.trees.createTreeFromImport(structuredClone(kept), 'Druhý strom');
        await settle(page);
        expect(page.events).toEqual([]);
        const again = await way.open(disk);
        for (const tree of [id, other]) {
            expect((await again.trees.getTreeData(tree))?.persons[who as never], tree).toMatchObject({ notes: 'těsně před tím' });
        }
    });
});

describe('the guard cannot be gone around', () => {
    /** Calls of `names` in a file: "function that calls > the call", each once. */
    function callsOf(file: string, picked: (call: ts.CallExpression, source: ts.SourceFile) => string | null): string[] {
        const source = ts.createSourceFile(file, text(file), ts.ScriptTarget.Latest, true);
        const out = new Set<string>();
        const walk = (node: ts.Node, inside: string): void => {
            const name = (ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node)) && node.name ? node.name.getText(source) : inside;
            const what = ts.isCallExpression(node) ? picked(node, source) : null;
            if (what) out.add(`${file}: ${name} > ${what}`);
            ts.forEachChild(node, child => walk(child, name));
        };
        walk(source, '');
        return [...out].sort();
    }
    const files = (readdirSync(SRC, { recursive: true }) as string[]).map(f => f.replace(/\\/g, '/'))
        .filter(f => f.endsWith('.ts') && !f.includes('__tests__'));

    it('every write of a tree goes through queueWrite, which asks the guard first', () => {
        const writers = ['queueWrite', 'writePartsTree', 'writePooledTree', 'writeTreeRecord'];
        const calls = files.filter(f => writers.some(w => text(f).includes(w))).flatMap(f => callsOf(f, c =>
            ts.isPropertyAccessExpression(c.expression) && writers.includes(c.expression.name.text) ? c.expression.name.text : null));
        expect(calls).toEqual([
            'tree-manager.ts: joinTreeParts > queueWrite',
            'tree-manager.ts: queueWrite > writePartsTree',
            'tree-manager.ts: queueWrite > writePooledTree',
            'tree-manager.ts: queueWrite > writeTreeRecord',
            'tree-manager.ts: restoreRescuedSaves > queueWrite',
            'tree-manager.ts: saveTreeData > queueWrite',
            'tree-manager.ts: writePooledTree > writeTreeRecord',
        ]);
        expect(text('tree-manager.ts')).toMatch(/private queueWrite\(id: TreeId, entry: QueuedWrite\): boolean \{\n\s+if \(this\.refuseNotWhole\(id\)\) return false;/);
    });

    it('nobody else writes among the stored trees: a new writer is added here only with a reason', () => {
        const stores = ['set', 'setTogether', 'setTogetherOver', 'update'];
        const calls = files.filter(f => text(f).includes('StorageManager.')).flatMap(f => callsOf(f, (c, source) => {
            const e = c.expression;
            if (!ts.isPropertyAccessExpression(e) || e.expression.getText(source) !== 'StorageManager' || !stores.includes(e.name.text)) return null;
            // A store named by a word other than 'trees' is not one of trees.
            const first = c.arguments[0];
            if (!e.name.text.startsWith('setTogether') && first && ts.isStringLiteral(first) && first.text !== 'trees') return null;
            return e.name.text;
        })).filter(c => /^(tree-manager|image-meta-backfill)\.ts/.test(c) || !/ > setTogether(Over)?$/.test(c));
        expect(calls).toEqual([
            // The sizes of the images beside the record as it is stored; the tree is not touched.
            'image-meta-backfill.ts: backfillNow > update',
            // The first empty tree of a new browser.
            'tree-manager.ts: init > set',
            // The mark of a copy of the research's version, beside the tree.
            'tree-manager.ts: noteDataCopy > set',
            // The whole stored record under another key; asks the guard itself.
            'tree-manager.ts: recoverTreeWithPassword > set',
            // The list of trees.
            'tree-manager.ts: saveIndex > set',
            // Where the tree was last looked at.
            'tree-manager.ts: saveViewState > set',
            // Under queueWrite.
            'tree-manager.ts: writePartsTree > setTogetherOver',
            'tree-manager.ts: writeTreeRecord > set',
            'tree-manager.ts: writeTreeRecord > setTogether',
        ]);
        // setTogether elsewhere writes other stores: none of those files names the store of trees in a write.
        for (const f of files.filter(x => x !== 'tree-manager.ts' && text(x).includes('StorageManager.setTogether'))) {
            expect(text(f), f).not.toMatch(/store: 'trees'/);
        }
    });
});
