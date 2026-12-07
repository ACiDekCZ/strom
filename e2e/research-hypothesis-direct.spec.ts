import { test, expect, Page, Request } from '@playwright/test';
import { fakeBridge, openResearch, poll, links, block, openResearchMenu, pairHere, BRIDGE, UUID, HEAD, NEW_HEAD, HERE_CODE, FakeBridge } from './research-bridge.js';
import { decideRoute, DECIDE_FEATURES, DecideRoute, Reply } from './research-conflict.js';

/**
 * A hypothesis decided in the app without the terminal (spec 174 U4 §4, §5,
 * §7, §9): paired here, the card's choices — the agent's proposal, a version,
 * no version holds, leave open — are radios with an optional reason, then
 * Send; the decision goes sealed through the bridge's `POST /device/x` and
 * never straight. The card says what the research wrote on the tree and what
 * not; the research's version loads after, never said as a newer version.
 * A changed decision whose old link stays asks first ("Decide anyway",
 * `confirm: "stays"`); one decided meanwhile says by whom and keeps the
 * reason to copy. A page not paired sends nothing until paired from the
 * card; an older research (no decide.here) keeps today's choice through the
 * terminal. Invented people only.
 */

const HYPO_FEATURES = ['hypothesis.decide.link', 'hypothesis.links', 'hypothesis.wrote', 'hypothesis.stays'];
const LINKS = ['send', 'open', 'live', 'app', 'setup', 'hypothesis'];
const QUESTION = 'Rodiče Jana Ořechovského: Hostivít a Vavřena, nebo Bořivoj a Radmila?';
const REASON = 'Zápis 1861 jmenuje Bořivoje.';

interface Shape { head?: string; decided?: { variant: string; by?: string }; left?: boolean; linked?: 'A' | 'B' | null }

/**
 * The research's tree: Jan, his "?" edge named by H0051 (A: Hostivít and Vavřena, B: Bořivoj and Radmila, the
 * agent's proposal B). `decided`: the hypothesis decided (`linked`: the version's link written in the same version,
 * default as decided); `left`: left open by the app (out of "Awaiting action").
 */
function ged(o: Shape = {}): string {
    const d = o.decided;
    const linked = o.linked !== undefined ? o.linked : d && (d.variant === 'A' || d.variant === 'B') ? d.variant as 'A' | 'B' : null;
    const hypo = d ? ['2 STAT decided', '2 _PICK Y', `2 _CHOSEN ${d.variant}`, ...(d.by ? [`2 _BY ${d.by}`] : []), '2 DECI rozhodnuto v aplikaci Strom', '2 _AT 2026-12-06']
        : ['2 STAT open', '2 _PICK Y', '2 _PROP B', '3 DECI Zápis 1861 jmenuje Bořivoje.', '3 _AT 2026-12-05', ...(o.left ? ['2 _BY app'] : [])];
    const edge = d || linked ? [] : [
        '1 _STROM_EDGE parents', '2 _SCOPE in', '2 _END named', '2 _NEXT decide',
        '2 _HYPO H0051', '3 _JOIN P0001', '3 _JOIN P0002', '3 _JOIN P0004', '3 _JOIN P0005', '3 _VAR A', '3 _VAR B',
    ];
    return [
        '0 HEAD', '1 SOUR STROM_RESEARCH', '2 NAME Strom Research', '1 DATE 6 DEC 2026',
        `1 _STROM_TREE ${UUID}`, `1 _STROM_HEAD ${o.head ?? HEAD}`, '1 _STROM_LINKS send open live app setup hypothesis', '1 CHAR UTF-8', '1 NOTE Ořechovští',
        '0 @P0003@ INDI', '1 NAME Jan /Ořechovský/', '1 SEX M', '1 REFN P0003', '2 TYPE strom-research',
        ...(linked ? [`1 FAMC @F000${linked === 'A' ? 1 : 2}@`] : []),
        ...edge,
        '1 _STROM_HYPO H0051', `2 TITL ${QUESTION}`, ...hypo,
        '2 _VAR A', '3 TITL Syn Hostivíta a Vavřeny', '3 _LINK child', '4 _PERS @P0003@', '4 _PAR @P0001@', '4 _PAR @P0002@',
        '2 _VAR B', '3 TITL Syn Bořivoje a Radmily', '3 _LINK child', '4 _PERS @P0003@', '4 _PAR @P0004@', '4 _PAR @P0005@',
        '0 @P0001@ INDI', '1 NAME Hostivít /Ořechovský/', '1 SEX M', '1 REFN P0001', '2 TYPE strom-research', '1 FAMS @F0001@',
        '0 @P0002@ INDI', '1 NAME Vavřena /Cvrkalová/', '1 SEX F', '1 REFN P0002', '2 TYPE strom-research', '1 FAMS @F0001@',
        '0 @P0004@ INDI', '1 NAME Bořivoj /Zálesák/', '1 SEX M', '1 REFN P0004', '2 TYPE strom-research', '1 FAMS @F0002@',
        '0 @P0005@ INDI', '1 NAME Radmila /Zálesáková/', '1 SEX F', '1 REFN P0005', '2 TYPE strom-research', '1 FAMS @F0002@',
        '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', ...(linked === 'A' ? ['1 CHIL @P0003@'] : []), '1 REFN F0001', '2 TYPE strom-research',
        '0 @F0002@ FAM', '1 HUSB @P0004@', '1 WIFE @P0005@', ...(linked === 'B' ? ['1 CHIL @P0003@'] : []), '1 REFN F0002', '2 TYPE strom-research',
        '0 TRLR',
    ].join('\n');
}

interface Setup { bridge: FakeBridge; decide: DecideRoute; next: (head: string, text: string) => void; seen: string[] }

/**
 * The research opened from its file, its bridge remembered and asked; paired here unless `paired` is false (a
 * research without decide.here is never paired). `next(head, ged)`: the research's version right after its next
 * answer to a decision. `seen`: every request to the bridge (method and path under its token).
 */
async function setup(page: Page, opts: { features?: string[]; paired?: boolean; shape?: Shape; width?: number } = {}): Promise<Setup> {
    await page.setViewportSize({ width: opts.width ?? 1280, height: 900 });
    await page.addInitScript((announced) => {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('strom-research-links', JSON.stringify({ actions: announced, at: new Date().toISOString() }));
    }, LINKS);
    const seen: string[] = [];
    page.on('request', (req: Request) => {
        if (!req.url().startsWith(BRIDGE) || req.method() === 'OPTIONS') return;
        seen.push(`${req.method()} ${new URL(req.url()).pathname.split('/').slice(2).join('/')}`);
    });
    const features = opts.features ?? [...DECIDE_FEATURES, ...HYPO_FEATURES];
    const bridge = await fakeBridge(page, { features, treeGed: ged(opts.shape), links: LINKS });
    await openResearch(page, { ged: ged(opts.shape) });
    await poll(page);
    const decide = await decideRoute(page, bridge);
    const versions: { head: string; text: string }[] = [];
    if (bridge.here) {
        const asked = bridge.here.onTunnel!;
        bridge.here.onTunnel = async (ask) => {
            const reply = await asked(ask);
            const v = reply ? versions.shift() : undefined;
            if (v) {
                bridge.head = v.head;
                bridge.treeGed = v.text;
            }
            return reply;
        };
    }
    if (opts.paired ?? features.includes('decide.here')) await pairHere(page);
    await openCard(page);
    return { bridge, decide, seen, next: (head, text) => { versions.push({ head, text }); } };
}

async function openCard(page: Page): Promise<void> {
    const id = await page.evaluate(() => window.Strom.DataManager.getAllPersons().find((p: { refn?: string }) => p.refn === 'P0003')!.id);
    await page.evaluate((id) => window.Strom.UI.runPersonMenuAction(id, 'research-knows'), id);
    await expect(page.locator('#person-research-modal')).toBeVisible();
}

const card = (page: Page) => page.locator('#person-research-modal .person-research-hypo[data-hypo="H0051"]');
const radio = (page: Page, choice: string) => card(page).locator(`input[data-hypo-choice][value="${choice}"]`);
const reason = (page: Page) => card(page).locator('textarea[data-reason]');
const send = (page: Page) => card(page).locator('[data-send]');
const results = (page: Page) => card(page).locator('.prh-result-line');
const opened = async (page: Page): Promise<string[]> => (await links(page)).filter(u => u.startsWith('strom-research://hypothesis'));
const parentsOf = (page: Page) => page.evaluate(() => {
    const S = window.Strom;
    const jan = S.DataManager.getAllPersons().find((p: { refn?: string }) => p.refn === 'P0003')!;
    return (jan.parentIds ?? []).map((id: string) => S.DataManager.getPerson(id as never)?.refn).sort();
});
const statusOf = (page: Page) => page.evaluate(() => window.Strom.DataManager.getAllPersons()
    .find((p: { refn?: string }) => p.refn === 'P0003')!.research?.hypotheses?.find((h: { id?: string }) => h.id === 'H0051')?.status);

/** A decision that went to the bridge in any shape: sealed, straight, one or several. */
const DECIDING = /^(POST|PUT) (device\/x|conflict\/[^/?]+|hypothesis\/[^/?]+|(?:device\/)?decide)$/;

/** The research's block in step after a decision: loaded or in step, never "a newer version". */
async function inStep(page: Page): Promise<void> {
    await page.locator('#person-research-close').click();
    await poll(page);
    await openResearchMenu(page);
    await expect(block(page)).toHaveAttribute('data-state', /^(inSync|loaded)$/);
    await expect(block(page)).not.toContainText('newer version');
}

const ok = (body: Record<string, unknown>): Reply => ({ status: 200, body: { decided: 'H0051', head: NEW_HEAD, parent: HEAD, ...body } });

test.use({ locale: 'en-US', permissions: ['clipboard-read', 'clipboard-write'] });

test.describe('a hypothesis decided in the app as paired here', () => {
    test('the agent\'s proposal accepted with a reason: sealed through device/x, what was written said, the version loaded, no newer version', async ({ page }) => {
        const { bridge, decide, seen, next } = await setup(page);
        const c = card(page);
        await expect(c).toHaveAttribute('data-pick', 'direct');
        // The proposal first, then the versions, "No version holds" and "Leave open": radios, nothing to the terminal.
        await expect(c.locator('input[data-hypo-choice]')).toHaveCount(5);
        await expect(c.locator('.prv-pick')).toHaveCount(0);
        await expect(c.locator('.prv-choice-row').first()).toContainText('Accept the agent\'s proposal: B – Syn Bořivoje a Radmily');
        await expect(send(page)).toBeDisabled();
        await radio(page, 'proposed').check();
        await expect(send(page)).toBeEnabled();
        await reason(page).fill(REASON);
        decide.replies.push(ok({ variant: 'B', state: 'decided', written: 'Jan Ořechovský – syn Bořivoje a Radmily',
            wrote: [{ kind: 'child', person: 'P0003', parents: ['P0004', 'P0005'], family: 'F0002' }] }));
        next(NEW_HEAD, ged({ head: NEW_HEAD, decided: { variant: 'B', by: 'app' } }));
        await send(page).click();
        await expect.poll(() => decide.asks).toEqual([{ id: 'H0051', body: { proposed: true, decision: REASON } }]);
        expect(bridge.here!.tunnelled).toEqual([{ m: 'POST', p: 'device/hypothesis/H0051', tree: UUID, b: { proposed: true, decision: REASON } }]);
        expect(seen.filter(r => DECIDING.test(r))).toEqual(['POST device/x']);
        expect(decide.unsealed).toEqual([]);
        // The research's version (Jan a child of Bořivoj and Radmila) loads: through the Load dialog when it asks.
        const load = page.locator('#research-load-modal');
        await expect.poll(async () => (await load.count()) > 0 || (await parentsOf(page)).length > 0).toBe(true);
        if (await load.count()) await load.locator('#research-load-ok').click();
        await expect.poll(() => parentsOf(page)).toEqual(['P0004', 'P0005']);
        await expect(results(page).first()).toHaveText('Decided: B – Syn Bořivoje a Radmily.');
        await expect(results(page).nth(1)).toHaveText(/^In the tree now: Jan Ořechovský as a child of the family Bořivoj Zálesák .* Radmila Zálesáková\.$/);
        await expect(c.locator('input[data-hypo-choice]')).toHaveCount(0);
        await inStep(page);
    });

    test('version B without a reason: the body only the version; a link not written says why; the version loads quietly', async ({ page }) => {
        const { decide, next } = await setup(page);
        await radio(page, 'B').check();
        decide.replies.push(ok({ variant: 'B', state: 'decided',
            notWritten: [{ kind: 'child', person: 'P0003', parents: ['P0004', 'P0005'], code: 'merge' }] }));
        next(NEW_HEAD, ged({ head: NEW_HEAD, decided: { variant: 'B', by: 'app' }, linked: null }));
        await send(page).click();
        await expect.poll(() => decide.asks).toEqual([{ id: 'H0051', body: { variant: 'B' } }]);
        await expect(results(page).first()).toHaveText('Decided: B – Syn Bořivoje a Radmily.');
        const warn = card(page).locator('.prh-result-line--warn');
        await expect(warn).toHaveText(/^Not written to the tree: Jan Ořechovský as a child of the family Bořivoj Zálesák .* Radmila Zálesáková \(the people are to be merged first\)\. The agent writes it in its next work\.$/);
        await expect.poll(() => statusOf(page)).toBe('decided');
        await expect(page.locator('#research-load-modal')).toHaveCount(0);
        expect(await parentsOf(page)).toEqual([]);
        await inStep(page);
    });

    test('its version read slowly: while it loads the research is never said to have a newer version (K1.5); then in step', async ({ page }) => {
        const { bridge, decide, next } = await setup(page);
        await radio(page, 'B').check();
        decide.replies.push(ok({ variant: 'B', state: 'decided' }));
        next(NEW_HEAD, ged({ head: NEW_HEAD, decided: { variant: 'B', by: 'app' }, linked: null }));
        let release!: () => void;
        bridge.treeHold = new Promise<void>(r => { release = r; });
        const gets = bridge.treeGets ?? 0;
        await send(page).click();
        await expect.poll(() => decide.asks.length).toBe(1);
        // The version is being read (held by the research): the tree still has the hypothesis open.
        await expect.poll(() => bridge.treeGets ?? 0).toBeGreaterThan(gets);
        expect(await statusOf(page)).toBe('open');
        // The research says its new head meanwhile: that is the version on its way here, not a newer one.
        await poll(page);
        await openResearchMenu(page);
        await expect(block(page)).toHaveAttribute('data-state', /^(inSync|written|loaded)$/);
        await expect(block(page)).not.toContainText('newer version');
        expect(await page.evaluate(() => window.Strom.UI.currentResearchSyncState().kind)).not.toBe('newer');
        release();
        await expect.poll(() => statusOf(page)).toBe('decided');
        await expect(page.locator('#research-load-modal')).toHaveCount(0);
        await inStep(page);
    });

    test('Leave open: no reason, its sentence; the body only keepOpen', async ({ page }) => {
        const { decide, next } = await setup(page);
        await radio(page, 'keep-open').check();
        await expect(reason(page)).toHaveCount(0);
        await expect(card(page).locator('.prh-leave-line')).toHaveText('Nothing is written; the hypothesis leaves “Awaiting action” and stays open.');
        decide.replies.push(ok({ state: 'open' }));
        next(NEW_HEAD, ged({ head: NEW_HEAD, left: true }));
        await send(page).click();
        await expect.poll(() => decide.asks).toEqual([{ id: 'H0051', body: { keepOpen: true } }]);
        await expect(results(page)).toHaveText(['Left open.']);
        await inStep(page);
    });

    test('a decided one changed: the old link would stay (409 hypothesis.stays) — the warning, "Decide anyway" sends confirm: "stays"', async ({ page }) => {
        const { decide, next } = await setup(page, { shape: { decided: { variant: 'A', by: 'terminal' } } });
        const c = card(page);
        if (await c.locator('summary').count()) await c.locator('summary').first().click();
        await c.locator('[data-hypo-act="change"]').click();
        await radio(page, 'B').check();
        await reason(page).fill(REASON);
        decide.replies.push({ status: 409, body: { error: 'The old link stays.', code: 'hypothesis.stays',
            stays: [{ kind: 'child', person: 'P0003', parents: ['P0001', 'P0002'], family: 'F0001' }] } });
        await send(page).click();
        await expect.poll(() => decide.asks.length).toBe(1);
        expect(decide.asks[0]).toEqual({ id: 'H0051', body: { variant: 'B', decision: REASON } });
        await expect(c.locator('.prh-stays-warn')).toHaveText('The old link stays in the tree: the new one is not written, only the decision is.');
        await expect(send(page)).toHaveText('Decide anyway');
        await expect(send(page)).toHaveAttribute('data-send', 'anyway');
        // The choice and the reason kept.
        await expect(radio(page, 'B')).toBeChecked();
        await expect(reason(page)).toHaveValue(REASON);
        decide.replies.push(ok({ variant: 'B', state: 'decided',
            notWritten: [{ kind: 'child', person: 'P0003', parents: ['P0004', 'P0005'], family: 'F0001', code: 'parents' }] }));
        next(NEW_HEAD, ged({ head: NEW_HEAD, decided: { variant: 'B', by: 'app' }, linked: 'A' }));
        await send(page).click();
        await expect.poll(() => decide.asks.length).toBe(2);
        expect(decide.asks[1]).toEqual({ id: 'H0051', body: { variant: 'B', decision: REASON, confirm: 'stays' } });
        await expect(c.locator('.prh-result-line--warn')).toContainText('already has birth parents in the family Hostivít Ořechovský');
        expect(await parentsOf(page)).toEqual(['P0001', 'P0002']);
        await inStep(page);
    });

    test('decided meanwhile in the research (409 hypothesis.decided): by whom and when, the reason not sent — copied', async ({ page }) => {
        const { decide, next } = await setup(page);
        await radio(page, 'A').check();
        await reason(page).fill(REASON);
        decide.replies.push({ status: 409, body: { error: 'Already decided.', code: 'hypothesis.decided',
            decided: { state: 'decided', variant: 'B', by: 'terminal', at: '2026-12-06T10:00:00Z' } } });
        next(NEW_HEAD, ged({ head: NEW_HEAD, decided: { variant: 'B', by: 'terminal' }, linked: null }));
        await send(page).click();
        const elsewhere = card(page).locator('.prh-elsewhere');
        await expect(elsewhere.locator('.prc-line')).toHaveText(/^Already decided in the research: B – Syn Bořivoje a Radmily \(.+\)\.$/);
        await expect(elsewhere.locator('.prc-unsent')).toContainText(`The reason typed was not sent: “${REASON}”`);
        await elsewhere.locator('[data-copy-reason]').click();
        await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(REASON);
        await expect(card(page).locator('input[data-hypo-choice]')).toHaveCount(0);
        await expect.poll(() => statusOf(page)).toBe('decided');
    });

    test('not paired: nothing goes to the bridge until paired from the card; the code typed there sends the choice and the reason at once', async ({ page }) => {
        const { bridge, decide, seen } = await setup(page, { paired: false });
        const c = card(page);
        await expect(c).toHaveAttribute('data-pick', 'direct');
        await expect(send(page)).toHaveText('Pair and send');
        await expect(send(page).locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        await radio(page, 'A').check();
        await reason(page).fill(REASON);
        await send(page).click();
        const code = c.locator('input[data-pair-code]');
        await expect(code).toBeFocused();
        expect(bridge.here!.starts).toBe(1);
        // Asked for the code only: no decision in any shape.
        expect(decide.asks).toEqual([]);
        expect(decide.unsealed).toEqual([]);
        expect(bridge.here!.tunnelled).toEqual([]);
        expect(seen.filter(r => DECIDING.test(r))).toEqual([]);
        // Cancel: still nothing; the choice and the reason kept.
        await c.locator('[data-pair-cancel]').click();
        await expect(code).toHaveCount(0);
        await expect(radio(page, 'A')).toBeChecked();
        await expect(reason(page)).toHaveValue(REASON);
        expect(seen.filter(r => DECIDING.test(r))).toEqual([]);

        decide.replies.push(ok({ variant: 'A', state: 'decided' }));
        await send(page).click();
        await code.fill(HERE_CODE);
        await code.press('Enter');
        await expect.poll(() => decide.asks).toEqual([{ id: 'H0051', body: { variant: 'A', decision: REASON } }]);
        expect(decide.unsealed).toEqual([]);
        expect(bridge.here!.tunnelled.map(t => t.p)).toEqual(['device/hypothesis/H0051']);
        expect(await page.evaluate(() => window.Strom.UI.researchDecideMode('hypothesis'))).toBe('here');
        await expect(results(page).first()).toHaveText('Decided: A – Syn Hostivíta a Vavřeny.');
    });

    test('an older research (no decide.here): today\'s Choose through the terminal and its wait, nothing sealed', async ({ page }) => {
        const { decide, seen } = await setup(page, { features: ['hypothesis.decide.link', 'hypothesis.links'] });
        const c = card(page);
        await expect(c).toHaveAttribute('data-pick', 'pick');
        await expect(c.locator('input[data-hypo-choice], textarea[data-reason], [data-send]')).toHaveCount(0);
        await c.locator('.person-research-variant[data-variant="B"] .prv-pick').click();
        expect(await opened(page)).toEqual([`strom-research://hypothesis?tree=${UUID}&id=H0051&do=decide&variant=B`]);
        await expect(c.locator('.person-research-variant[data-variant="B"] .prv-wait')).toBeVisible();
        expect(decide.asks).toEqual([]);
        expect(decide.unsealed).toEqual([]);
        expect(seen.filter(r => DECIDING.test(r))).toEqual([]);
    });

    for (const width of [1440, 390]) {
        test(`every choice's radio sits in its line, before its words; the choice made is ringed as a conflict's side tile, no tint, no line under it (${width})`, async ({ page }) => {
            await setup(page, { width });
            const c = card(page);
            await radio(page, 'keep-open').check();
            await page.mouse.move(0, 0);
            const rows = await c.locator('.person-research-variants > .person-research-variant').evaluateAll(els => els.map(e => {
                const r = e.querySelector('input.prv-radio')!.getBoundingClientRect();
                const t = e.querySelector('.prv-text')!.getBoundingClientRect();
                const cs = getComputedStyle(e);
                return { choice: (e as HTMLElement).dataset.choice ?? (e as HTMLElement).dataset.variant, inLine: Math.abs(r.top - t.top) < 8 && r.right <= t.left,
                    picked: e.querySelector<HTMLInputElement>('input.prv-radio')!.checked, bg: cs.backgroundColor, shadow: cs.boxShadow, under: cs.borderBottomWidth };
            }));
            expect(rows.map(r => r.choice)).toEqual(['proposed', 'A', 'B', 'abandon', 'keep-open']);
            expect(rows.filter(r => !r.inLine).map(r => r.choice)).toEqual([]);
            const picked = rows.find(r => r.picked)!;
            expect(picked.choice).toBe('keep-open');
            expect(picked.bg).toBe('rgba(0, 0, 0, 0)');
            expect(picked.shadow).toMatch(/^rgb\(.+\) 0px 0px 0px 2px inset$/);
            expect(picked.under).toBe('0px');
            for (const r of rows.filter(x => !x.picked)) expect(r.shadow, r.choice).toBe('none');
        });
    }
});
