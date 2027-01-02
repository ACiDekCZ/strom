import { expect, type BrowserContext, type Page } from '@playwright/test';

/**
 * A page that ended in the first load of a research's tree, after the list of trees was stored and before the tree
 * itself (package 0102): the list as it was first stored with the tree is noted while the page loads, and the disk
 * is then left with that list and nothing of the tree.
 */

const NOTE = 'test-first-list';

/** Note the list of trees as first stored with a research's tree in it (before the page opens). */
export async function noteFirstList(page: Page): Promise<void> {
    await page.addInitScript((note) => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
            if (this.name === 'trees' && key === '_index' && !localStorage.getItem(note)) {
                const text = JSON.stringify(value);
                if (text.includes('"research":{')) localStorage.setItem(note, text);
            }
            return put.call(this, value, key);
        };
    }, NOTE);
}

/**
 * The disk as such a page leaves it: the noted list, nothing of the tree of `researchId` — no record, backup, sent
 * version or rescued save, and no note of a load under way. Any of these left by the page that made the disk would
 * be a tree the app rightly does not load again by itself. `bridge`: the research's bridge known in this browser.
 * The app's pages are closed.
 */
export async function leaveListOnly(context: BrowserContext, origin: string, researchId: string, bridge?: string): Promise<void> {
    await context.route(`${origin}/blank`, r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' }));
    const page = await context.newPage();
    await page.goto(`${origin}/blank`);
    const left = await page.evaluate(({ research, note, bridge }) => new Promise<{ gone: number; landed: boolean }>((resolve, reject) => {
        const list = JSON.parse(localStorage.getItem(note)!) as { trees: { id: string; createdAt: string; lastModifiedAt: string; dataVersion?: number; research?: { id: string } }[] };
        localStorage.removeItem(note);
        const tree = list.trees.find(t => t.research?.id === research)!;
        const id = tree.id;
        for (const key of Object.keys(localStorage)) {
            if (key === 'strom-first-load' || (key.startsWith('strom-save-rescue:') && key.includes(id))) localStorage.removeItem(key);
        }
        if (bridge) localStorage.setItem(`strom-research-bridge:${research}`, JSON.stringify({ base: bridge }));
        const open = indexedDB.open('strom-db');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const stores = ['trees', 'snapshots', 'shareBaselines'];
            const tx = open.result.transaction(stores, 'readwrite');
            let gone = 0;
            for (const name of stores) {
                const store = tx.objectStore(name);
                store.getAllKeys().onsuccess = e => {
                    for (const key of (e.target as IDBRequest<IDBValidKey[]>).result) {
                        if (!String(key).includes(id)) continue;
                        if (name === 'trees') gone++;
                        store.delete(key);
                    }
                    if (name === 'trees') store.put(list, '_index');
                };
            }
            tx.onabort = () => reject(tx.error);
            tx.oncomplete = () => { open.result.close(); resolve({ gone, landed: !!tree.dataVersion || tree.createdAt !== tree.lastModifiedAt }); };
        };
    }), { research: researchId, note: NOTE, bridge });
    expect(left.gone, 'the tree was there').toBeGreaterThan(0);
    expect(left.landed, 'the noted list is of before the tree was stored').toBe(false);
    await page.close();
}

/** What the app decides the repeated load by, for the report of a failed test. */
export async function firstLoadState(page: Page, researchId: string): Promise<string> {
    return page.evaluate(async (research) => {
        const tm = window.Strom.TreeManager;
        const tree = tm.getTrees().find(t => t.research?.id === research);
        return JSON.stringify({
            open: window.Strom.DataManager.getCurrentTreeId(), tree: tree && { id: tree.id, createdAt: tree.createdAt, lastModifiedAt: tree.lastModifiedAt, dataVersion: tree.dataVersion },
            failure: tree && tm.treeFailure(tree.id), broken: tree && await tm.firstLoadBroken(tree.id),
            bridge: localStorage.getItem(`strom-research-bridge:${research}`), load: localStorage.getItem('strom-first-load'),
            rescues: Object.keys(localStorage).filter(k => k.startsWith('strom-save-rescue:')),
            toasts: [...document.querySelectorAll('.toast')].map(t => t.textContent),
        });
    }, researchId);
}
