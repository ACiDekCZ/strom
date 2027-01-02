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

/** The disk as such a page leaves it: the noted list, nothing of the tree of `researchId`. The app's pages are closed. */
export async function leaveListOnly(context: BrowserContext, origin: string, researchId: string): Promise<void> {
    await context.route(`${origin}/blank`, r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' }));
    const page = await context.newPage();
    await page.goto(`${origin}/blank`);
    const gone = await page.evaluate(({ research, note }) => new Promise<number>((resolve, reject) => {
        const list = JSON.parse(localStorage.getItem(note)!) as { trees: { id: string; research?: { id: string } }[] };
        localStorage.removeItem(note);
        const id = list.trees.find(t => t.research?.id === research)!.id;
        const open = indexedDB.open('strom-db');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const tx = open.result.transaction('trees', 'readwrite');
            const store = tx.objectStore('trees');
            let of = 0;
            store.getAllKeys().onsuccess = e => {
                for (const key of (e.target as IDBRequest<IDBValidKey[]>).result) if (String(key).includes(id)) { of++; store.delete(key); }
                store.put(list, '_index');
            };
            tx.oncomplete = () => { open.result.close(); resolve(of); };
        };
    }), { research: researchId, note: NOTE });
    expect(gone, 'the tree was there').toBeGreaterThan(0);
    await page.close();
}
