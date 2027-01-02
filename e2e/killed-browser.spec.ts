/**
 * A real Chromium killed in the middle of saving, and its storage wiped (spec
 * 160, E3): what the imitated disk of the unit tests cannot show. Opened
 * again, the tree is whole: everything the app had said was saved, and of the
 * edits after that none without the ones before it.
 * The browser is this test's own process with a folder of its own; it is
 * killed by its process id. Invented people (bigTree, the Brindak family).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect, chromium, type Browser, type Page, type TestInfo } from '@playwright/test';
import { importAsNewTree } from './helpers';
import { bigTree } from '../src/__tests__/helpers/big-tree';

const PEOPLE = 60;
const PARTS = { persons: 40, backPersons: 20, partSize: 15 };

interface Run { proc: ChildProcess; browser: Browser; page: Page; exited: Promise<void> }
const running = new Set<Run>();

/** The app in a browser of its own over the folder `dir`. */
async function start(info: TestInfo, dir: string, parts: boolean): Promise<Run> {
    const portFile = join(dir, 'DevToolsActivePort');
    rmSync(portFile, { force: true });
    // A killed Chromium opens its last tabs again when it had time to note them: that tab would be the main window,
    // and the test's own one "another window". The note of the tabs goes, the page's storage stays as the kill left it.
    rmSync(join(dir, 'Default', 'Sessions'), { recursive: true, force: true });
    const proc = spawn(chromium.executablePath(), [
        '--headless', '--no-sandbox', '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', '--password-store=basic', '--lang=en-US',
        '--remote-debugging-port=0', `--user-data-dir=${dir}`, 'about:blank',
    ], { stdio: 'ignore' });
    const exited = new Promise<void>(done => proc.once('exit', () => done()));
    const run = { proc, exited } as Run;
    running.add(run);
    await expect.poll(() => existsSync(portFile) && readFileSync(portFile, 'utf8').includes('\n'), { message: 'the browser is up', timeout: 20_000 }).toBe(true);
    run.browser = await chromium.connectOverCDP(`http://127.0.0.1:${readFileSync(portFile, 'utf8').split('\n')[0]}`);
    const context = run.browser.contexts()[0];
    await context.addInitScript(({ parts }) => {
        if (parts) (globalThis as { __STROM_PARTS?: unknown }).__STROM_PARTS = parts;
        localStorage.setItem('strom-tour-offered', '1');
    }, { parts: parts ? PARTS : null });
    run.page = context.pages()[0] ?? await context.newPage();
    await run.page.goto(String(info.project.use.baseURL));
    // The app itself runs, as the main window: an empty page or one that offers "another window" has no app-loading either.
    await expect.poll(() => run.page.evaluate(() => ({
        at: location.pathname, loading: document.documentElement.classList.contains('app-loading'), app: typeof window.Strom,
        says: window.Strom ? '' : document.body?.innerText.slice(0, 200) ?? '',
    })), { message: 'the app is up', timeout: 15_000 }).toMatchObject({ loading: false, app: 'object' });
    return run;
}

/** The process ends at once, whatever it is doing. */
async function kill(run: Run): Promise<void> {
    running.delete(run);
    if (run.proc.exitCode === null && run.proc.signalCode === null) run.proc.kill('SIGKILL');
    await run.exited;
    await run.browser?.close().catch(() => undefined);
}

test.afterEach(async () => { for (const run of [...running]) await kill(run); });

/**
 * The keys of the tree's records on the disk (none while the storage is being opened anew). Right after a wipe the
 * browser refuses or ends some requests, or leaves one without an answer: each is "none" here, and the poll reads
 * again. Else it would wait for this one read to its end.
 */
const storedKeys = (page: Page, id: string) => page.evaluate((id) => new Promise<string[]>((resolve) => {
    const none = (): void => resolve([]);
    setTimeout(none, 1000);
    indexedDB.databases().then(all => {
        if (!all.some(d => d.name === 'strom-db')) { none(); return; }
        const req = indexedDB.open('strom-db');
        req.onerror = none;
        req.onsuccess = () => {
            const db = req.result;
            // An upgrade of the app's own must not wait for this connection.
            db.onversionchange = () => { db.close(); none(); };
            db.onclose = none;
            if (!db.objectStoreNames.contains('trees')) { db.close(); none(); return; }
            try {
                const tx = db.transaction('trees');
                const keys = tx.objectStore('trees').getAllKeys(IDBKeyRange.bound(id, `${id}~\uffff`));
                keys.onsuccess = () => { db.close(); resolve(keys.result as string[]); };
                tx.onerror = tx.onabort = () => { db.close(); none(); };
            } catch { db.close(); none(); }
        };
    }).catch(none);
}), id);

/** The tree without what the edits of this test change, and the edits found in it. */
const read = (page: Page, ids: string[]) => page.evaluate((ids) => {
    const data = window.Strom.DataManager.getData();
    const steps = ids.map(id => data.persons[id as never]?.birthPlace ?? '');
    const persons = Object.values(data.persons).map(p => {
        const { birthPlace, changedAt, ...rest } = p as unknown as Record<string, unknown>;
        void birthPlace; void changedAt;
        return JSON.stringify(Object.entries(rest).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)));
    }).sort();
    return { steps, persons, unions: JSON.stringify(data.partnerships), sources: JSON.stringify(data.sources) };
}, ids);

for (const parts of [false, true]) {
    test(`killed while it saves, the browser opens the tree whole again (${parts ? 'in parts' : 'one record'})`, async ({}, info) => {
        test.setTimeout(120_000);
        const dir = info.outputPath('profile');
        const data = bigTree(PEOPLE);
        const ids = Object.keys(data.persons);
        let run = await start(info, dir, parts);
        await importAsNewTree(run.page, data, 'Brindak');
        await run.page.evaluate(() => window.Strom.TreeManager.flush());
        const original = await read(run.page, ids);
        let cutShort = 0;

        for (const [round, wait] of [0, 15, 40, 90, 200].entries()) {
            // Edits one after the other, each saved; the test hears of each the app says is saved.
            let saved = -1;
            await run.page.exposeFunction('saidSaved', (n: number) => { saved = n; });
            await run.page.evaluate(({ ids, round }) => {
                const w = window as unknown as { saidSaved(n: number): Promise<void> };
                void (async () => {
                    for (let n = 0; n < ids.length; n++) {
                        window.Strom.DataManager.updatePerson(ids[n] as never, { birthPlace: `Kolo ${round}` } as never);
                        await window.Strom.TreeManager.flush();
                        void w.saidSaved(n);
                    }
                })();
            }, { ids, round });
            await expect.poll(() => saved, { intervals: [5] }).toBeGreaterThanOrEqual(0);
            await new Promise(r => setTimeout(r, wait));
            await kill(run);
            const known = saved;
            run = await start(info, dir, parts);

            const now = await read(run.page, ids);
            expect({ ...now, steps: [] }, `round ${round}: the tree is whole`).toEqual({ ...original, steps: [] });
            const done = now.steps.filter(s => s === `Kolo ${round}`).length;
            expect(now.steps.slice(0, done), `round ${round}: no edit without those before it`).toEqual(Array(done).fill(`Kolo ${round}`));
            expect(done, `round ${round}: what was said to be saved is there`).toBeGreaterThan(known);
            if (done < ids.length) cutShort++;
            // It goes on from there: all of the round's edits, for the next one to start from the same.
            await run.page.evaluate(({ ids, round }) => {
                for (const id of ids) window.Strom.DataManager.updatePerson(id as never, { birthPlace: `Kolo ${round}` } as never);
                return window.Strom.TreeManager.flush();
            }, { ids, round });
        }
        // The kill did come in the middle of the edits, not after them.
        expect(cutShort).toBeGreaterThan(0);
    });

    test(`the storage wiped under an open window: the next edit stores the whole tree again (${parts ? 'in parts' : 'one record'})`, async ({}, info) => {
        test.setTimeout(60_000);
        const dir = info.outputPath('profile');
        const data = bigTree(PEOPLE);
        const ids = Object.keys(data.persons);
        let run = await start(info, dir, parts);
        await importAsNewTree(run.page, data, 'Brindak');
        await run.page.evaluate(() => window.Strom.TreeManager.flush());
        const original = await read(run.page, ids);
        const treeId = await run.page.evaluate(() => window.Strom.DataManager.getCurrentTreeId() as string);

        const cdp = await run.page.context().newCDPSession(run.page);
        await cdp.send('Storage.clearDataForOrigin', { origin: new URL(run.page.url()).origin, storageTypes: 'indexeddb' });
        await run.page.evaluate((id) => window.Strom.DataManager.updatePerson(id as never, { birthPlace: 'Hájovna' } as never), ids[3]);
        await expect.poll(() => storedKeys(run.page, treeId), // The app opens it again at the 5th try 4.5 s after the wipe (storage.ts REOPEN_WAITS).
            { message: 'the tree is on the disk again', timeout: 15_000 })
            .toEqual(parts ? expect.arrayContaining([`${treeId}~h`, `${treeId}~b`, `${treeId}~p0`, `${treeId}~p3`]) : [treeId]);
        await run.page.evaluate(() => window.Strom.TreeManager.flush());
        await kill(run);

        run = await start(info, dir, parts);
        const now = await read(run.page, ids);
        expect({ ...now, steps: [] }).toEqual({ ...original, steps: [] });
        expect(now.steps).toEqual(original.steps.with(3, 'Hájovna'));
    });
}

test('the storage taken away while the browser is closed: the app starts anew and keeps what is put in', async ({}, info) => {
    test.setTimeout(60_000);
    const dir = info.outputPath('profile');
    let run = await start(info, dir, false);
    await importAsNewTree(run.page, bigTree(PEOPLE), 'Brindak');
    await run.page.evaluate(() => window.Strom.TreeManager.flush());
    await kill(run);
    const storage = join(dir, 'Default', 'IndexedDB');
    expect(readdirSync(storage).length).toBeGreaterThan(0);
    rmSync(storage, { recursive: true });

    run = await start(info, dir, false);
    // Nothing is left to speak of: an empty tree, no damaged one, and the app works.
    expect(await run.page.evaluate(() => Object.keys(window.Strom.DataManager.getData().persons).length)).toBe(0);
    await expect(run.page.locator('#empty-state-locked')).toBeHidden();
    await importAsNewTree(run.page, bigTree(PEOPLE), 'Brindak');
    await run.page.evaluate(() => window.Strom.TreeManager.flush());
    await kill(run);
    run = await start(info, dir, false);
    expect(await run.page.evaluate(() => Object.keys(window.Strom.DataManager.getData().persons).length)).toBe(PEOPLE);
});
