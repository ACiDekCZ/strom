/**
 * A new version of the research of a large tree on a computer: read and matched in parts with the page let go
 * between them, and in place even when the tree is edited all the while.
 */

import { test, expect, type Page } from '@playwright/test';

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

/** At each try of a version: the tasks of the page that ran while it was matched, and `edit` made in the tree. */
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
            dm.updatePerson(Object.values(dm.getData().persons).find(p => p.refn === 'P7')!.id, { firstName: `Zkusmo ${w.__tries}` });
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

test('a large tree edited all the while: the version still comes', async ({ page }) => {
    const bridge = await followed(page, true);
    await watchTries(page, true);
    bridge.next();
    await expect.poll(() => versions(page), { timeout: 30_000 }).toEqual(['version 1']);
    expect(await page.evaluate(() => (window as unknown as { __tries: number }).__tries)).toBeGreaterThan(2);
});
