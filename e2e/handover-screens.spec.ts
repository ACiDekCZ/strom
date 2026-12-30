import { mkdirSync, readFileSync, appendFileSync } from 'node:fs';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { fakeBridge, openResearch, pairHere, poll, UUID, type FakeBridge } from './research-bridge.js';
import { auditScreen } from './handover-audit.js';
import { seedSetting } from './helpers.js';
import { fits as fitsPhone, handoverZip, paired, pickResult, startPhoneHandover } from './device-handover.js';
import { handoverFake, wayAtRecipient, type HandoverFake } from '../src/__tests__/helpers/handover-fake';

/**
 * Every screen of the handed-over tasks (spec 201), one after another, each measured at four sizes: nothing runs over, nothing
 * lies over another, no button is cut. German always (the longest words); the other languages with HANDOVER_LANGS=cs,en,pl.
 * HANDOVER_SNAPS=<folder> keeps the pictures, HANDOVER_TEXTS=<file> what the screens say, HANDOVER_THEME=dark the dark look. Invented people only.
 */

type Rec = Record<string, unknown>;
type Lang = 'cs' | 'en' | 'de' | 'pl';
const LANGS = [...new Set(['de', ...(process.env.HANDOVER_LANGS ?? '').split(',').filter(Boolean)])] as Lang[];
const SIZES = [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1024, height: 768 }, { width: 1440, height: 900 }];
const LONG = 'Maxmilián Vymyšlený-Pomněnkový';
const LONG_TASK = 'Najít křest osoby Maxmilián Vymyšlený-Pomněnkový v Horních a Dolních Mlýnkách kolem roku 1843';
const QUEUE = [
    { id: 'T0045', text: LONG_TASK, state: 'next', pos: 1, research: 'G0001' },
    { id: 'T0046', text: 'Sčítání lidu Lhotka 1880', state: 'next', pos: 2, research: 'G0001' },
    { id: 'T0047', text: 'Úmrtí osoby Marie Ukázková', state: 'next', pos: 3, research: 'G0001' },
];
const ALL = ['status.parts', 'decide.here', 'queue.state', 'queue.bulk', 'waiting.groups', 'waiting.kind', 'work.link', 'work.tasks',
    'task.handover', 'task.handover.many', 'task.handover.device', 'task.handover.review'];
const samples = (): Rec => JSON.parse(readFileSync(new URL('../src/__tests__/fixtures/task-handover.json', import.meta.url), 'utf8'));

interface Scene { fake?: (h: HandoverFake) => void; bridge?: (s: Rec) => Partial<FakeBridge>; features?: string[]; overview?: boolean }
interface Walk { b: FakeBridge; at: (sel: string, name: string) => Promise<void> }

async function scene(page: Page, lang: Lang, o: Scene = {}): Promise<Walk> {
    await page.clock.install({ time: new Date('2026-12-27T10:00:00') });
    if (process.env.HANDOVER_THEME) await seedSetting(page, 'theme', process.env.HANDOVER_THEME);
    const s = samples();
    const name = (o: unknown): void => { if (o) (o as Rec).name = LONG; };
    const plan = s.plan as Rec;
    name((plan.result as Rec).from);
    for (const x of [...plan.changes as Rec[], ...plan.new as Rec[], ...plan.conflicts as Rec[]]) name(x.person);
    for (const x of plan.same as Rec[]) { name(x.tree); name(x.result); }
    (s.previewMany as Rec).tasks = QUEUE.map(q => ({ id: q.id, what: q.text, bytes: 6291456, can: true }));
    (s.preview as Rec).task = { id: 'T0045', what: LONG_TASK };
    const h = handoverFake(s, { tree: UUID });
    h.status = { handed: [], jobs: [] };
    o.fake?.(h);
    const b = await fakeBridge(page, {
        features: o.features ?? ALL, links: ['send', 'open', 'live', 'app', 'setup', 'book', 'work', 'task', 'handover'], handover: h,
        statusExtra: { queue: QUEUE, queueMore: 0 }, ...o.bridge?.(s),
    });
    await page.addInitScript(() => localStorage.setItem('strom-live-section-prefs', JSON.stringify({ v: 2, s: { waiting: 'expanded', queue: 'expanded' } })));
    await openResearch(page);
    await page.clock.resume();
    await poll(page);
    await pairHere(page);
    await page.evaluate(l => window.Strom.UI.setLanguage(l as never), lang);
    if (o.overview) await overview(page);
    return { b, at: (sel, n) => measure(page, lang, sel, n) };
}

async function measure(page: Page, lang: Lang, sel: string, name: string, sizes = SIZES): Promise<void> {
    const root = page.locator(sel).last();
    await expect(root).toBeVisible();
    const was = page.viewportSize()!;
    if (process.env.HANDOVER_TEXTS) appendFileSync(process.env.HANDOVER_TEXTS, `\n## ${lang} ${name}\n${await root.innerText()}\n`);
    for (const size of sizes) {
        await page.setViewportSize(size);
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        const wrong = await root.evaluate(auditScreen);
        expect.soft(wrong, `${name}, ${lang}, ${size.width}×${size.height}`).toEqual([]);
        const dir = process.env.HANDOVER_SNAPS;
        if (dir) {
            mkdirSync(dir, { recursive: true });
            await page.screenshot({ path: `${dir}/${name}-${lang}-${size.width}.png` });
        }
    }
    await page.setViewportSize(was);
}

async function overview(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(page.locator('#research-overview')).toBeVisible();
}
async function drop(page: Page, kind: 'strom-task-result' | 'strom-task-pack'): Promise<void> {
    const dataTransfer = await page.evaluateHandle(bytes => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array(bytes)], 'T0042 Maxmilián Vymyšlený-Pomněnkový 2026-12-24.zip', { type: 'application/zip' }));
        return dt;
    }, [...handoverZip(kind)]);
    for (const type of ['dragenter', 'dragover', 'drop']) await page.dispatchEvent('#tree-container', type, { dataTransfer });
}
const menuItem = async (page: Page, task: string, action: string): Promise<void> => {
    await page.locator(`#research-overview .live-queue-row[data-task="${task}"] .live-queue-more, #research-overview .live-queue-more[data-task="${task}"]`).first().click();
    await page.locator(`#live-task-menu [data-action="${action}"]`).click();
};
const ready = (page: Page, sel: string): Promise<void> => expect(page.locator(sel)).not.toHaveAttribute('aria-disabled', 'true');
/** The row of what waits, unfolded; its band may be folded and the overview redrawn meanwhile. */
async function unfold(page: Page, what: string): Promise<Locator> {
    const ov = page.locator('#research-overview');
    const item = ov.locator('.research-overview__waiting-item').filter({ hasText: what }).first();
    const detail = item.locator('.handover-detail');
    await expect(async () => {
        if (!await item.isVisible()) {
            for (const band of await ov.locator('.research-overview__phase-head[aria-expanded="false"], .research-overview__waiting-group[aria-expanded="false"]').all()) await band.click({ timeout: 1_000 });
        }
        if (!await detail.count()) await item.locator('.research-overview__waiting-row').click({ timeout: 1_000 });
        await expect(detail).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
    return detail;
}
const handed = (s: Rec): Rec[] => {
    const w = structuredClone((s.status as Rec).waiting) as Rec[];
    Object.assign(w[0]!, { what: LONG_TASK });
    (w[0]!.handed as Rec).to = LONG;
    return w;
};
const recipient = (from: Rec) => (h: HandoverFake): void => {
    h.status = {
        handed: [], jobs: [],
        from: { name: LONG, since: '2026-12-24', task: { id: 'T0042', what: LONG_TASK }, archives: 2, started: true, working: false, found: { sources: 0, facts: 0, searches: 0 }, changedSince: false, ...from },
    };
};

for (const lang of LANGS) {
    test.describe(`Screens of handed-over tasks, ${lang}`, () => {
        test.use({ locale: { cs: 'cs-CZ', en: 'en-US', de: 'de-DE', pl: 'pl-PL' }[lang], viewport: { width: 1280, height: 900 } });
        test.use({ actionTimeout: 8_000 });

        test('handing over: to whom, what goes, making, the file and the text, refusals', async ({ page }) => {
            const { b, at } = await scene(page, lang, { overview: true, fake: h => { (h.samples.preview as Rec).about = [{ id: 'P0021', name: LONG, born: '1938' }]; } });
            await menuItem(page, 'T0045', 'handover');
            await at('#handover-modal', 'a1-komu');
            await page.locator('#handover-to-computer').click();
            await at('#handover-modal', 'a1-komu-pocitac');
            await page.locator('#handover-to-person').click();
            await page.locator('#handover-name').fill(LONG);
            await page.locator('#handover-next').click();
            await expect(page.locator('#handover-living')).toBeVisible();
            await at('#handover-modal', 'a1-co-odejde');
            await page.locator('#handover-living').check();
            b.handover!.replies['POST device/handover/hand'] = { status: 507, body: { error: 'disk.full', code: 'disk.full', params: { free: 1_048_576, need: 13_631_488 } } };
            await page.locator('#handover-create').click();
            await expect(page.locator('#handover-retry')).toBeVisible();
            await at('#handover-modal', 'a1-malo-mista');
            delete b.handover!.replies['POST device/handover/hand'];
            await page.locator('#handover-retry').click();
            await expect(page.locator('#handover-letter')).toBeVisible({ timeout: 15_000 });
            await at('#handover-modal', 'a1-hotovo');
        });

        test('several tasks: what goes, the file handed over and a part taken back', async ({ page }) => {
            const FILE = '3c1f7a90-88d2-4c55-9a0e-6b1d2e4f7a11';
            const { at } = await scene(page, lang, {
                overview: true, fake: h => { h.byTask = true; h.groups = { [FILE]: ['T0051', 'T0052', 'T0053'] }; },
                bridge: () => ({ waiting: ['T0051', 'T0052', 'T0053'].map((id, i) => ({
                    id, what: `${LONG_TASK} ${i + 1}`, kind: 'handed', section: 'other', group: { key: 'handed', name: 'Handed over', kind: 'other' }, phase: 'sent', actions: [],
                    handed: { to: LONG, kind: 'person', since: '2026-11-20', results: 0, remind: true, handover: FILE, whatOut: `Křest ${i + 1}`, fromName: 'Vzorní', group: { tasks: 4, returned: 1 } },
                })) as never }),
            });
            await unfold(page, LONG);
            await at('#research-overview', 'a4-predano-vic');
            await page.locator('#research-overview [data-focus-key="queue-pick"]').first().click();
            for (const q of QUEUE) await page.locator(`#research-overview .live-queue-row[data-task="${q.id}"] input[type="checkbox"]`).check();
            await at('#research-overview', 'a4-vyber');
            await page.locator('#research-overview [data-focus-key="queue-bulk:handover"]').click();
            await page.locator('#handover-name').fill(LONG);
            await page.locator('#handover-next').click();
            await expect(page.locator('#handover-tasks')).toBeVisible();
            await at('#handover-modal', 'a4-co-odejde');
        });

        test('waiting for the result: the row, its reminder and taking back', async ({ page }) => {
            const { at } = await scene(page, lang, { overview: true, bridge: s => ({ waiting: handed(s) as never }), fake: h => { h.handed = { T0042: '9d1c02aa-5e47-4b1c-8f0a-2c6d7e913b54' }; } });
            const detail = await unfold(page, LONG);
            // The overview may be drawn again meanwhile.
            await expect(() => detail.scrollIntoViewIfNeeded({ timeout: 1_000 })).toPass();
            await at('#research-overview', 'a1-ceka');
            await menuItem(page, 'T0042', 'handover-take-back');
            await at('#handover-back-modal', 'a1-vzit-zpet');
        });

        test('at the recipient: the file opened, what is next, the result returned', async ({ page }) => {
            const { at } = await scene(page, lang, { fake: recipient({ returned: { n: 1, at: '2026-12-26T18:04:00Z' }, changedSince: true }) });
            await overview(page);
            await expect(page.locator('#ov-sec-task-from')).toBeVisible();
            await expect(() => page.locator('#ov-sec-task-from').scrollIntoViewIfNeeded({ timeout: 1_000 })).toPass();
            await at('#research-overview', 'a2-co-dal');
            await page.locator('#ov-sec-task-from [data-action="handover-return"]').click();
            await expect(page.locator('#handover-return-do')).toBeVisible();
            await at('#handover-return-modal', 'a2-vratit');
            await page.locator('#handover-return-unfinished').click();
            await page.locator('#handover-return-left').fill('Chybí matrika oddaných Horní a Dolní Mlýnky 1840–1860.');
            await at('#handover-return-modal', 'a2-vratit-nedokonceno');
            await ready(page, '#handover-return-do');
            await page.locator('#handover-return-do').click();
            await expect(page.locator('#handover-return-letter')).toBeVisible({ timeout: 15_000 });
            await at('#handover-return-modal', 'a2-vraceno');
        });

        test('several tasks at the recipient: one begun and left unfinished goes back with the finished one, then the rest', async ({ page }) => {
            const way = {
                tasks: [{ id: 'T0045', what: LONG_TASK, done: true }, { id: 'T0046', what: 'Sčítání lidu Lhotka 1880', done: false, begun: true }, { id: 'T0047', what: 'Úmrtí osoby Marie Ukázková', done: false }],
                results: [], accepted: [],
            };
            const { at } = await scene(page, lang, { fake: h => { h.way = way; h.status = wayAtRecipient(way, { name: LONG }); } });
            await overview(page);
            const begun = page.locator('#ov-sec-task-from li').nth(1).locator('.handover-task-state');
            await expect(begun).toHaveText({ cs: 'rozdělaný', en: 'begun', de: 'angefangen', pl: 'rozpoczęte' }[lang]);
            await expect(() => page.locator('#ov-sec-task-from').scrollIntoViewIfNeeded({ timeout: 1_000 })).toPass();
            await at('#research-overview', 'a2-vic-co-dal');
            await page.locator('#ov-sec-task-from [data-action="handover-return"]').click();
            await page.locator('#handover-return-T0046').check();
            await page.locator('#handover-return-T0046-left').fill('Chybí listy 5–9.');
            await ready(page, '#handover-return-do');
            await at('#handover-return-modal', 'a2-vic-vratit');
            await page.locator('#handover-return-do').click();
            await expect(page.locator('#handover-return-letter')).toBeVisible({ timeout: 15_000 });
            await expect(page.locator('#handover-return-letter')).toHaveValue(/Sčítání lidu Lhotka 1880/);
            await at('#handover-return-modal', 'a2-vic-vraceno');
        });

        test('a task file opened: what is in it, the new research, a file of something else', async ({ page }) => {
            const { b, at } = await scene(page, lang, { fake: h => { h.fileAs = 'task'; } });
            await drop(page, 'strom-task-pack');
            await expect(page.locator('#handover-in-do')).toBeVisible();
            await at('#handover-in-modal', 'a2-co-je-v-souboru');
            await page.locator('#handover-in-do').click();
            await expect(page.locator('#handover-in-go')).toBeVisible({ timeout: 15_000 });
            await at('#handover-in-modal', 'a2-zalozeno');
            await page.keyboard.press('Escape');
            b.handover!.fileAs = 'result';
            b.handover!.samples.fileResult = { ...b.handover!.samples.fileResult as Rec, research: { id: '77777777-1111-4222-8333-444444444444', name: LONG, here: false } };
            await drop(page, 'strom-task-result');
            await expect(page.locator('#handover-in-modal')).toContainText(LONG);
            await at('#handover-in-modal', 'a3-cizi-vyzkum');
        });

        test('a result: the overview, the agent\'s proposals, accepted, undone or not', async ({ page }) => {
            const { b, at } = await scene(page, lang, { fake: h => { h.reviewHold = true; } });
            const D = '#handover-accept-modal';
            await drop(page, 'strom-task-result');
            await expect(page.locator('#handover-review-go')).toBeVisible();
            await at(D, 'a3-prehled');
            await page.locator('#handover-new-open').click();
            await page.locator('#handover-new-list').scrollIntoViewIfNeeded();
            await at(D, 'a3-nove');
            await page.locator('#handover-review-go').click();
            await expect(page.locator('#handover-review')).toHaveAttribute('data-state', /queued|running/);
            await at(D, 'a5-posuzuje');
            b.handover!.reviewHold = false;
            await expect(page.locator('#handover-review')).toHaveAttribute('data-state', 'done', { timeout: 20_000 });
            await page.locator('#handover-same-same').scrollIntoViewIfNeeded();
            await at(D, 'a5-posouzeno');
            await page.locator('#handover-accept-do').click();
            await expect(page.locator('#handover-accept-undo')).toBeVisible();
            await at(D, 'a3-prijato');
            await page.locator('#handover-accept-undo').click();
            await expect(page.locator('#handover-undo-keep')).toBeVisible();
            await at('#handover-undo-modal', 'a3-vratit-nejde');
            await page.locator('#handover-undo-keep').click();
            // The same file again: a file dropped while the version just written loads is not taken.
            await expect(async () => {
                await drop(page, 'strom-task-result');
                await expect(page.locator('#handover-accept-lead')).toBeVisible({ timeout: 1_000 });
            }).toPass();
            await at(D, 'a3-uz-prijato');
        });

        test('a result accepted can be undone', async ({ page }) => {
            const { at } = await scene(page, lang, { fake: h => { Object.assign(h.samples.undoPreview as Rec, { can: true, reasonCode: undefined, blocked: [] }); } });
            await drop(page, 'strom-task-result');
            await page.locator('#handover-accept-do').click();
            await page.locator('#handover-accept-undo').click();
            await expect(page.locator('#handover-undo-do')).toBeVisible();
            await at('#handover-undo-modal', 'a3-vratit');
        });

        test('the agent decides: running, written with the rest left, its reasons, a limit; the choice of who decides', async ({ page }) => {
            const { b, at } = await scene(page, lang, {
                features: [...ALL, 'task.handover.decide'],
                fake: h => { h.reviewHold = true; h.status = { handed: [], jobs: [], decide: { own: 'human', other: 'agent' } }; },
            });
            const D = '#handover-accept-modal';
            await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
            await page.locator('#research-handover-decide label').filter({ has: page.locator('#research-handover-own-agent') }).click();
            await expect(page.locator('#research-handover-own-note')).toBeVisible();
            await page.locator('#research-handover-own-note').scrollIntoViewIfNeeded();
            await at('#research-tree-settings-modal', 'a5-kdo-rozhoduje');
            await page.keyboard.press('Escape');
            await expect(page.locator('#research-tree-settings-modal')).toBeHidden();
            await drop(page, 'strom-task-result');
            await expect(page.locator('#handover-review')).toHaveAttribute('data-state', 'auto');
            await at(D, 'a5-rozhoduje');
            b.handover!.reviewHold = false;
            await expect(page.locator(`${D} .handover-decided li`)).toHaveCount(1, { timeout: 20_000 });
            await page.locator(`${D} .handover-decided li`).scrollIntoViewIfNeeded();
            await at(D, 'a5-co-rozhodl');
        });

        test('what is left to a person among what waits', async ({ page }) => {
            const { at } = await scene(page, lang, {
                overview: true,
                bridge: s => ({ waiting: (s.asks as Rec[]).map(a => ({ ...a, from: { ...(a.from as Rec), name: LONG } })) as never }),
            });
            await unfold(page, LONG);
            await at('#research-overview', 'a5-ceka-na-rozhodnuti');
        });

        test('a paired phone, upright and on its side', async ({ page }) => {
            const phone = SIZES.slice(0, 2);
            const run = await startPhoneHandover(page, { fake: h => { h.reviewHold = true; } });
            try {
                await page.setViewportSize(phone[0]!);
                await paired(page, run.gw);
                await page.evaluate(l => window.Strom.UI.setLanguage(l as never), lang);
                const wait = '#phone-research .phone-wait[data-id="T0042"]';
                await expect(page.locator(wait)).toBeVisible();
                await measure(page, lang, wait, 'telefon-ceka', phone);
                await page.locator(`${wait} button[data-do="take-back"]`).click();
                await measure(page, lang, '#handover-back-modal', 'telefon-vzit-zpet', phone);
                await page.keyboard.press('Escape');
                await pickResult(page, handoverZip('strom-task-result', 1));
                await expect(page.locator('#handover-accept-do')).toBeVisible({ timeout: 20_000 });
                await measure(page, lang, '#handover-accept-modal', 'telefon-prehled', phone);
                await page.locator('#handover-review-go').click();
                await expect(page.locator('#confirmation-modal')).toBeVisible();
                await measure(page, lang, '#confirmation-modal', 'telefon-otazka', phone);
                await fitsPhone(page);
            } finally { await run.gw.close(); }
        });
    });
}

/** Only the keyboard and what a screen reader is told (the names of the controls). */
test.describe('Handed-over tasks by the keyboard', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 }, actionTimeout: 8_000 });
    const inside = (page: Page, sel: string): Promise<boolean> => page.evaluate(q => !!document.activeElement?.closest(q), sel);
    /** Tab until the control is reached; never out of the dialog. */
    const tabTo = async (page: Page, to: Locator, within?: string): Promise<void> => {
        for (let i = 0; i < 40; i++) {
            if (await to.evaluate(e => e === document.activeElement)) return;
            await page.keyboard.press('Tab');
            if (within) expect(await inside(page, within)).toBe(true);
        }
        throw new Error('not reached by Tab');
    };

    test('handed over, taken back', async ({ page }) => {
        await scene(page, 'en', { overview: true, bridge: s => ({ waiting: handed(s) as never }), fake: h => { h.handed = { T0042: '9d1c02aa-5e47-4b1c-8f0a-2c6d7e913b54' }; } });
        const more = page.locator('#research-overview .live-queue-more[data-task="T0046"], #research-overview .live-queue-row[data-task="T0046"] .live-queue-more').first();
        await more.focus();
        await page.keyboard.press('Enter');
        await page.getByRole('menuitem', { name: /^Hand over/ }).focus();
        await page.keyboard.press('Enter');
        const d = page.getByRole('dialog', { name: 'Hand over the task' });
        await expect(d.getByRole('radio', { name: /^To another person/ })).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(d.getByRole('radio', { name: /second computer/ })).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await tabTo(page, d.getByRole('textbox', { name: /^Recipient/ }), '#handover-modal');
        await page.keyboard.type('Karel Ukázkový');
        await expect(d.getByRole('textbox', { name: /^Recipient/ })).toHaveValue('Karel Ukázkový');
        await tabTo(page, page.locator('#handover-next'), '#handover-modal');
        await page.keyboard.press('Enter');
        // About a person who may be living: made only once that is confirmed.
        const sure = d.getByRole('checkbox', { name: /^Hand over anyway/ });
        await expect(sure).toBeVisible();
        await expect.poll(() => inside(page, '#handover-modal')).toBe(true);
        await tabTo(page, sure, '#handover-modal');
        await page.keyboard.press('Space');
        await expect(sure).toBeFocused();
        await ready(page, '#handover-create');
        await expect.poll(() => inside(page, '#handover-modal')).toBe(true);
        await tabTo(page, page.locator('#handover-create'), '#handover-modal');
        await page.keyboard.press('Enter');
        await expect(page.locator('#handover-letter')).toBeVisible({ timeout: 15_000 });
        await expect.poll(() => inside(page, '#handover-modal')).toBe(true);
        await page.keyboard.press('Escape');
        await expect(page.locator('#handover-modal')).toHaveCount(0);
        await expect.poll(() => inside(page, '#research-overview')).toBe(true);

        await page.locator('#research-overview .live-queue-more[data-task="T0042"], #research-overview .live-queue-row[data-task="T0042"] .live-queue-more').first().focus();
        await page.keyboard.press('Enter');
        await page.locator('#live-task-menu [data-action="handover-take-back"]').focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#handover-back-modal')).toBeVisible();
        await expect.poll(() => inside(page, '#handover-back-modal')).toBe(true);
        await page.keyboard.press('Escape');
        await expect(page.locator('#handover-back-modal')).toHaveCount(0);
        await expect.poll(() => inside(page, '#research-overview')).toBe(true);
    });

    test('returned at the recipient', async ({ page }) => {
        await scene(page, 'en', { overview: true, fake: recipient({}) });
        const back = page.locator('#ov-sec-task-from').getByRole('button', { name: /^Return the result/ });
        await back.focus();
        await page.keyboard.press('Enter');
        await expect(page.getByRole('dialog', { name: /^Return the result/ })).toBeVisible();
        await ready(page, '#handover-return-do');
        await expect.poll(() => inside(page, '#handover-return-modal')).toBe(true);
        await tabTo(page, page.locator('#handover-return-do'), '#handover-return-modal');
        await page.keyboard.press('Enter');
        await expect(page.locator('#handover-return-letter')).toBeVisible({ timeout: 15_000 });
        await expect.poll(() => inside(page, '#handover-return-modal')).toBe(true);
        await page.keyboard.press('Escape');
        await expect(page.locator('#handover-return-modal')).toHaveCount(0);
        await expect.poll(() => inside(page, '#research-overview')).toBe(true);
    });

    test('a task file opened', async ({ page }) => {
        await scene(page, 'en', { fake: h => { h.fileAs = 'task'; } });
        await drop(page, 'strom-task-pack');
        const d = page.getByRole('dialog', { name: 'Open the task' });
        await expect(d.getByRole('button', { name: 'Open as a new research' })).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(d.getByRole('button', { name: 'Go to the research' })).toBeFocused({ timeout: 15_000 });
        await page.keyboard.press('Escape');
        await expect(d).toHaveCount(0);
    });

    test('Escape: the acceptance is left with nothing written', async ({ page }) => {
        const { b } = await scene(page, 'en', {});
        await drop(page, 'strom-task-result');
        const d = page.getByRole('dialog', { name: 'Accept the result' });
        await expect(d.getByRole('button', { name: /^Write/ })).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(d).toHaveCount(0);
        expect(b.handover!.asked.filter(a => /accept/.test(a.route) && a.route.startsWith('POST'))).toEqual([]);
    });

    test('a result: ticked, decided, written, undone', async ({ page }) => {
        await scene(page, 'en', { fake: h => { Object.assign(h.samples.undoPreview as Rec, { can: true, reasonCode: undefined, blocked: [] }); } });
        const A = '#handover-accept-modal';
        await drop(page, 'strom-task-result');
        const d = page.getByRole('dialog', { name: 'Accept the result' });
        await expect(d.getByRole('button', { name: /^Write/ })).toBeVisible();
        expect(await inside(page, A)).toBe(true);
        await tabTo(page, d.getByRole('checkbox').first(), A);
        await page.keyboard.press('Space');
        await expect(d.getByRole('checkbox').first()).toBeChecked();
        await expect(d.getByRole('checkbox').first()).toBeFocused();
        const group = d.getByRole('radiogroup').first();
        await tabTo(page, group.getByRole('radio').first(), A);
        await page.keyboard.press('ArrowDown');
        await expect(group.getByRole('radio', { checked: true })).toHaveCount(1);
        await expect(group.getByRole('radio', { checked: true })).toBeFocused();
        await tabTo(page, d.getByRole('button', { name: /^Write/ }), A);
        await page.keyboard.press('Enter');
        const done = page.getByRole('dialog', { name: 'Result accepted' });
        await expect(done).toBeVisible();
        expect(await inside(page, A)).toBe(true);
        await tabTo(page, done.getByRole('button', { name: /^Undo accepting/ }), A);
        await page.keyboard.press('Enter');
        const undo = page.getByRole('dialog', { name: 'Undo accepting?' });
        await expect(undo.getByRole('button', { name: 'Keep' }).or(page.locator('#handover-undo-keep')).first()).toBeFocused();
        await tabTo(page, page.locator('#handover-undo-do'), '#handover-undo-modal');
        await page.keyboard.press('Enter');
        await expect(undo).toHaveCount(0);
        await expect(page.locator(A)).toHaveCount(0);
        const said = page.locator('.toast').filter({ hasText: 'The acceptance is undone' }).first();
        await expect(said).toBeVisible();
        // It stays to be read: the load that follows finds the tree as it is and says nothing over it.
        await page.waitForTimeout(1500);
        await expect(said).toBeVisible();
        await expect(page.locator('.toast').filter({ hasText: 'In sync with the research' })).toHaveCount(0);
    });
});
