/**
 * A new version of the research of a large tree on a computer: read and matched in parts with the page let go
 * between them, and in place even when the tree is edited all the while.
 */

import { test, expect, type Page } from '@playwright/test';
import { UUID as RESEARCH, NEW_HEAD, openResearch } from './research-bridge.js';

// A worker taking over reloads the page in the middle of a test.
test.use({ serviceWorkers: 'block' });

const UUID = '3f2c9a10-7b1e-4c55-9d2a-0e8f6b4a1c77';
const BRIDGE = 'http://127.0.0.1:5996/0123456789abcdef0123456789abcdef';
const cors = { 'access-control-allow-origin': '*' };

/** Few people with long notes: as long as the file of a large tree, quick to draw. */
const ged = (version: number, long = true): string => [
    '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 30 SEP 2026', `1 _STROM_TREE ${UUID}`, '1 CHAR UTF-8', '1 NOTE Zvonkovi',
    ...Array.from({ length: 300 }, (_, i) => [`0 @P${i}@ INDI`, `1 NAME Zkusmo${i} /Zvonek/`, '1 SEX M', `1 OCCU version ${version}`, `1 REFN P${i}`,
        ...(i ? ['1 FAMC @F0@'] : ['1 FAMS @F0@']),
        ...(long ? Array.from({ length: 20 }, () => `1 NOTE ${'slovo '.repeat(35)}`) : [])]).flat(),
    '0 @F0@ FAM', '1 HUSB @P0@', ...Array.from({ length: 299 }, (_, i) => `1 CHIL @P${i + 1}@`), '0 TRLR',
].join('\n');

async function followed(page: Page, long: boolean): Promise<{ next(): void }> {
    let version = 0;
    await page.addInitScript(() => {
        (globalThis as { __LIVE_RECONNECT_MS?: number }).__LIVE_RECONNECT_MS = 250;
        localStorage.setItem('strom-research-links', JSON.stringify({ actions: ['open', 'chat', 'task', 'live'], at: new Date().toISOString() }));
    });
    const status = () => ({ tree: { id: UUID, name: 'Zvonkovi' }, head: `h${version}`, persons: 300, working: [], waiting: [], queue: [], links: ['open', 'live'] });
    await page.route(`${BRIDGE}/**`, route => {
        const path = new URL(route.request().url()).pathname;
        const give = (type: string, body: string) => route.fulfill({ status: 200, headers: { ...cors, 'content-type': type }, body });
        if (path.endsWith('/status')) return give('application/json', JSON.stringify(status()));
        if (path.endsWith('/tree.ged')) return give('text/plain; charset=utf-8', ged(version, long));
        if (path.endsWith('/events')) return give('text/event-stream', `event: hello\ndata: ${JSON.stringify(status())}\n\n`);
        return route.fulfill({ status: 404, headers: cors, body: '' });
    });
    await page.goto(`/strom.html?live=${encodeURIComponent(BRIDGE)}`);
    await expect.poll(() => versions(page), { timeout: 20_000 }).toEqual(['version 0']);
    return { next: () => { version++; } };
}

/** What the people of the open tree do: one word when a version is whole in place. */
const versions = (page: Page): Promise<string[]> => page.evaluate(() => {
    const said = Object.values(window.Strom.DataManager.getData().persons).filter(p => p.refn)
        .map(p => (p.events ?? []).find(e => e.type === 'occupation')?.note ?? '?');
    return [...new Set(said)];
});

/** At each try of a version: the tasks of the page that ran while it was matched, and `edit` (a list of people, which a followed tree takes) made in it. */
const watchTries = (page: Page, edit: boolean): Promise<void> => page.evaluate(edit => {
    const w = window as unknown as { __tries: number; __tasks: number; __atReplace: number };
    w.__tries = 0; w.__tasks = 0; w.__atReplace = -1;
    const dm = window.Strom.DataManager;
    const replace = dm.replaceWithSourceData;
    const pauses = window.requestAnimationFrame;
    let reading = false;
    const get = window.fetch, now = Date.now;
    window.fetch = async (...a: Parameters<typeof fetch>) => {
        const got = await get(...a);
        if (String(a[0] instanceof Request ? a[0].url : a[0]).includes('/tree.ged')) { reading = true; w.__tasks = 0; }
        return got;
    };
    // Each look at the clock takes 2 ms more: the parts are the same however fast the computer is.
    let more = 0;
    Date.now = () => now.call(Date) + (reading ? more += 2 : more);
    window.requestAnimationFrame = cb => { if (reading) w.__tasks++; return pauses(cb); };
    (dm as { replaceWithSourceData: unknown }).replaceWithSourceData = function (...a: Parameters<typeof replace>) {
        w.__atReplace = w.__tasks; reading = false;
        return replace.apply(dm, a);
    };
    if (!edit) return;
    // An edit as soon as the page is let go, again and again.
    const again = (): void => {
        if (reading) {
            w.__tries++;
            dm.createPersonList({ name: `Seznam ${w.__tries}`, dynamic: false, personIds: [Object.values(dm.getData().persons).find(p => p.refn === 'P7')!.id] });
        }
        setTimeout(again, 0);
    };
    again();
}, edit);

test('the version of a large tree: the page is let go while it is read and matched, all of it in place at the end', async ({ page }) => {
    const bridge = await followed(page, true);
    await watchTries(page, false);
    bridge.next();
    await expect.poll(() => versions(page), { timeout: 30_000 }).toEqual(['version 1']);
    expect(await page.evaluate(() => (window as unknown as { __atReplace: number }).__atReplace)).toBeGreaterThan(10);
    expect(await page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons).filter(p => p.refn).length)).toBe(300);
});

test('a followed large tree given lists all the while: the version still comes, the lists stay', async ({ page }) => {
    const bridge = await followed(page, true);
    await watchTries(page, true);
    bridge.next();
    await expect.poll(() => versions(page), { timeout: 30_000 }).toEqual(['version 1']);
    const { tries, lists } = await page.evaluate(() => ({
        tries: (window as unknown as { __tries: number }).__tries, lists: (window.Strom.DataManager.getData().personLists ?? []).map(l => l.name),
    }));
    expect(tries).toBeGreaterThan(2);
    expect(lists).toEqual(Array.from({ length: tries }, (_, i) => `Seznam ${i + 1}`));
});

/** A research of thousands of people, loaded in parts also when it is not followed; what everyone does says the version. */
const thousands = (version: number): string => ['0 HEAD', '1 SOUR STROM_RESEARCH', `1 DATE ${27 + version} SEP 2026`, `1 _STROM_TREE ${RESEARCH}`,
    `1 _STROM_HEAD ${version === 0 ? '3f2a9c1e5b7d' : NEW_HEAD}`, '1 CHAR UTF-8', '1 NOTE Zvonkovi',
    ...Array.from({ length: 3100 }, (_, i) => [`0 @P${i}@ INDI`, `1 NAME ${i === 0 ? 'Jan' : `Zkusmo${i}`} /Zvonek/`, '1 SEX M', `1 OCCU version ${version}`, `1 REFN P${i}`,
        '2 TYPE strom-research', i === 0 ? '1 FAMS @F0@' : i < 40 ? '1 FAMC @F0@' : '1 BIRT']).flat(),
    '0 @F0@ FAM', '1 HUSB @P0@', ...Array.from({ length: 39 }, (_, i) => `1 CHIL @P${i + 1}@`), '0 TRLR'].join('\n');

/** P7 of the open tree: the name and the version of what they do. */
const seventh = (page: Page): Promise<string> => page.evaluate(() => {
    const p = Object.values(window.Strom.DataManager.getData().persons).find(p => p.refn === 'P7')!;
    return `${p.firstName}, ${(p.events ?? []).find(e => e.type === 'occupation')?.note}`;
});

// Before the question of the load, and after its "Load": the tree is matched, tied and backed up in parts then.
for (const [after, n] of [['opened', 2], ['opened', 20], ['agreed', 1], ['agreed', 5], ['agreed', 10]] as const) {
    test(`a large tree not followed, a person edited while its version is ${after} (pause ${n}): asked about, never lost`, async ({ page }) => {
        await openResearch(page, { bridge: false, ged: thousands(0) });
        /** The edit made when the page is let go for the `n`-th time from now on. */
        const editAtPause = () => page.evaluate(n => {
            const w = window as unknown as { __edited: boolean }, { DataManager: dm } = window.Strom, paint = window.requestAnimationFrame, now = Date.now;
            let seen = 0, more = 0;
            w.__edited = false;
            // Each look at the clock takes 2 ms more: the parts are the same however fast the computer is.
            Date.now = () => now.call(Date) + (w.__edited ? more : more += 2);
            window.requestAnimationFrame = cb => {
                if (!w.__edited && ++seen === n) {
                    w.__edited = true;
                    dm.updatePerson(Object.values(dm.getData().persons).find(p => p.refn === 'P7')!.id, { firstName: 'Vlastní' });
                }
                return paint(cb);
            };
        }, n);
        if (after === 'opened') await editAtPause();
        await page.evaluate(text => {
            void (window.Strom.UI as unknown as { openGedcomText(held: { text: string }): Promise<void> }).openGedcomText({ text });
        }, thousands(1));
        if (after === 'agreed') {
            await expect(page.locator('#research-load-modal #research-load-ok')).toBeVisible({ timeout: 20_000 });
            expect(await seventh(page)).toBe('Zkusmo7, version 0');
            await editAtPause();
            await page.locator('#research-load-modal #research-load-ok').click();
        }
        const load = page.locator('#research-load-modal #research-load-ok'), changed = page.locator('#confirmation-modal.active');
        if (after === 'opened') {
            // Edited when the version was matched already: the usual question comes first, its "Load" then finds the edit.
            await expect(load.or(changed).first()).toBeVisible({ timeout: 20_000 });
            if (await load.isVisible()) await load.click();
        }
        await expect(changed).toContainText('Changed in the app', { timeout: 20_000 });
        expect(await page.evaluate(() => (window as unknown as { __edited: boolean }).__edited)).toBe(true);
        expect(await seventh(page)).toBe('Vlastní, version 0');
        await page.keyboard.press('Escape');
        await expect(page.locator('#confirmation-modal.active')).toHaveCount(0);
        expect(await seventh(page)).toBe('Vlastní, version 0');
    });
}

/** When the page is let go for the `n`-th time of a version being read: `act` once, while it goes on. */
const atPause = (page: Page, n: number, act: 'leave' | 'come' | 'visit', ids: { followed: string; other: string }): Promise<void> => page.evaluate(({ n, act, ids }) => {
    const w = window as unknown as { __acted: string };
    w.__acted = '';
    const { DataManager: dm } = window.Strom;
    const paint = window.requestAnimationFrame, get = window.fetch, now = Date.now;
    let reading = false, seen = 0, more = 0;
    window.fetch = async (...a: Parameters<typeof fetch>) => {
        const got = await get(...a);
        if (String(a[0] instanceof Request ? a[0].url : a[0]).includes('/tree.ged') && !w.__acted) reading = true;
        return got;
    };
    Date.now = () => now.call(Date) + (reading ? more += 2 : more);
    window.requestAnimationFrame = cb => {
        if (reading && ++seen === n) {
            reading = false;
            w.__acted = 'begun';
            void (async () => {
                if (act === 'visit') await dm.switchTree(ids.followed as never);
                if (act !== 'come') dm.createPersonList({ name: 'Moji lidé', dynamic: false, personIds: [Object.values(dm.getData().persons).find(p => p.refn === 'P7')!.id] });
                await dm.switchTree((act === 'come' ? ids.followed : ids.other) as never);
                w.__acted = 'done';
            })();
        }
        return paint(cb);
    };
}, { n, act, ids });

/**
 * What `act` comes to, kept by the page and asked for: Chromium drops a promise the test waits for itself when it
 * clears its memory meanwhile ("Promise was collected"), though the page finishes the work.
 */
async function inPage<T, A>(page: Page, act: (arg: A) => Promise<T>, arg: A): Promise<T> {
    await page.evaluate(`{ window.__got = null; (${act.toString()})(${JSON.stringify(arg)}).then(v => { window.__got = { v }; }, e => { window.__got = { e: String(e) }; }); undefined; }`);
    const got = await (await page.waitForFunction(() => (window as unknown as { __got: { v?: unknown; e?: string } | null }).__got)).jsonValue();
    expect(got!.e).toBeUndefined();
    return got!.v as T;
}

/** The stored tree: its one version and its lists. */
const stored = (page: Page, id: string): Promise<{ versions: string[]; lists: string[] }> => inPage(page, async id => {
    const { TreeManager: tm } = window.Strom;
    await tm.flush(id as never);
    const data = (await tm.getTreeData(id as never))!;
    return {
        versions: [...new Set(Object.values(data.persons).filter(p => p.refn).map(p => (p.events ?? []).find(e => e.type === 'occupation')?.note ?? '?'))],
        lists: (data.personLists ?? []).map(l => l.name),
    };
}, id);

/** Another tree beside the followed one, which stays open. */
const withOther = (page: Page): Promise<{ followed: string; other: string }> => inPage(page, async () => {
    const { DataManager: dm } = window.Strom;
    const followed = dm.getCurrentTreeId()!;
    const other = dm.createNewTree('Druhý strom');
    await dm.switchTree(followed);
    return { followed, other };
}, null);

for (const n of [4, 10, 16]) {
    test(`a change made and the tree left while its version is read (pause ${n}): the change stays`, async ({ page }) => {
        const bridge = await followed(page, true);
        const ids = await withOther(page);
        await atPause(page, n, 'leave', ids);
        bridge.next();
        await expect.poll(() => page.evaluate(() => (window as unknown as { __acted: string }).__acted), { timeout: 30_000 }).toBe('done');
        await expect.poll(() => stored(page, ids.followed), { timeout: 15_000 }).toEqual({ versions: ['version 1'], lists: ['Moji lidé'] });
    });

    test(`the tree opened, changed and left while its version is read for the one not open (pause ${n}): the change stays`, async ({ page }) => {
        const bridge = await followed(page, true);
        const ids = await withOther(page);
        await inPage(page, async id => window.Strom.DataManager.switchTree(id as never), ids.other);
        await atPause(page, n, 'visit', ids);
        bridge.next();
        await expect.poll(() => page.evaluate(() => (window as unknown as { __acted: string }).__acted), { timeout: 30_000 }).toBe('done');
        await expect.poll(() => stored(page, ids.followed), { timeout: 15_000 }).toEqual({ versions: ['version 1'], lists: ['Moji lidé'] });
    });

    test(`the tree opened while its version is read for the one not open (pause ${n}): open and stored it is the same`, async ({ page }) => {
        const bridge = await followed(page, true);
        const ids = await withOther(page);
        await inPage(page, async id => window.Strom.DataManager.switchTree(id as never), ids.other);
        await atPause(page, n, 'come', ids);
        bridge.next();
        await expect.poll(() => page.evaluate(() => (window as unknown as { __acted: string }).__acted), { timeout: 30_000 }).toBe('done');
        await expect.poll(() => versions(page), { timeout: 15_000 }).toEqual(['version 1']);
        expect((await stored(page, ids.followed)).versions).toEqual(['version 1']);
    });
}
