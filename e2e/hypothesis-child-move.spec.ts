import { test, expect, Page } from '@playwright/test';
import {
    fakeBridge, fakeMoves, hypothesisDecidedWithMove, moveRefusal, openResearch, pairHere, poll, waitingMoveOf, waitingMovedOf,
    HEAD, MOVE_FEATURES, MOVE_OFFER, NEW_HEAD, UUID, type FakeBridge, type FakeMoves,
} from './research-bridge.js';
import { decideRoute, DECIDE_FEATURES, type DecideRoute } from './research-conflict.js';

/**
 * A child's move after a hypothesis decided (spec 194 U4 §5, K5.1): the card decided here says the child's birth
 * parents and offers "Move to the family …" / Leave, asks in the card first (Move / Cancel, Escape cancels), then
 * moves through the bridge (`device/hypothesis/<H>/move`, sealed) and loads the research's version; Leave keeps the
 * child; `move.changed` offers again by the research's new state, `move.refused` says why. In What waits a move's
 * row (Hypotheses, no box) asks in its row; an agent's move (`moved`) is undone or kept. Without `hypothesis.move`
 * the card says today's sentence. Invented people (the Pálenští).
 */

const LINKS = ['send', 'open', 'live', 'app', 'setup', 'hypothesis'];
const HYPO_FEATURES = ['hypothesis.decide.link', 'hypothesis.links', 'hypothesis.wrote', 'hypothesis.stays'];
const FEATURES = [...DECIDE_FEATURES, ...HYPO_FEATURES, ...MOVE_FEATURES];

interface Shape { head?: string; decided?: boolean; family?: 'F0001' | 'F0002' | 'F0003' }

/**
 * The research's tree: Jan (P0003) a child of `family` (default F0001: Josef and Anna); H0012 asks whether he is
 * the son of Josef and Anna (A) or of Vojtěch and Marie (B, the proposal); F0003 (Petr and Eva) for a move changed.
 */
function ged(o: Shape = {}): string {
    const fam = o.family ?? 'F0001';
    const hypo = o.decided ? ['2 STAT decided', '2 _PICK Y', '2 _CHOSEN B', '2 _BY app', '2 DECI rozhodnuto v aplikaci Strom', '2 _AT 2026-12-17']
        : ['2 STAT open', '2 _PICK Y', '2 _PROP B', '3 DECI Zápis 1831 jmenuje Vojtěcha.', '3 _AT 2026-12-16'];
    const famRec = (id: string, h: string, w: string) => [`0 @${id}@ FAM`, `1 HUSB @${h}@`, `1 WIFE @${w}@`, ...(fam === id ? ['1 CHIL @P0003@'] : []), `1 REFN ${id}`, '2 TYPE strom-research'];
    const indi = (id: string, name: string, sex: string, fams: string) => [`0 @${id}@ INDI`, `1 NAME ${name}`, `1 SEX ${sex}`, `1 REFN ${id}`, '2 TYPE strom-research', `1 FAMS @${fams}@`];
    return [
        '0 HEAD', '1 SOUR STROM_RESEARCH', '2 NAME Strom Research', '1 DATE 17 DEC 2026',
        `1 _STROM_TREE ${UUID}`, `1 _STROM_HEAD ${o.head ?? HEAD}`, '1 _STROM_LINKS send open live app setup hypothesis', '1 CHAR UTF-8', '1 NOTE Pálenští',
        '0 @P0003@ INDI', '1 NAME Jan /Pálenský/', '1 SEX M', '1 REFN P0003', '2 TYPE strom-research', `1 FAMC @${fam}@`,
        '1 _STROM_HYPO H0012', '2 TITL Čí syn je Jan Pálenský?', ...hypo,
        '2 _VAR A', '3 TITL Syn Josefa a Anny', '3 _LINK child', '4 _PERS @P0003@', '4 _PAR @P0001@', '4 _PAR @P0002@',
        '2 _VAR B', '3 TITL Syn Vojtěcha a Marie', '3 _LINK child', '4 _PERS @P0003@', '4 _PAR @P0004@', '4 _PAR @P0005@',
        ...indi('P0001', 'Josef /Pálenský/', 'M', 'F0001'), ...indi('P0002', 'Anna /Pálenská/', 'F', 'F0001'),
        ...indi('P0004', 'Vojtěch /Pálenský/', 'M', 'F0002'), ...indi('P0005', 'Marie /Pálenská/', 'F', 'F0002'),
        ...indi('P0006', 'Petr /Pálenský/', 'M', 'F0003'), ...indi('P0007', 'Eva /Pálenská/', 'F', 'F0003'),
        ...famRec('F0001', 'P0001', 'P0002'), ...famRec('F0002', 'P0004', 'P0005'), ...famRec('F0003', 'P0006', 'P0007'),
        '0 TRLR',
    ].join('\n');
}

interface Setup { bridge: FakeBridge; decide: DecideRoute; moves: FakeMoves }

/** The research opened from its file, its bridge asked, paired here (a research with `hypothesis.move` unless `features`). */
async function setup(page: Page, opts: { features?: string[]; waiting?: unknown[]; shape?: Shape } = {}): Promise<Setup> {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.addInitScript((announced) => {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem('strom-research-links', JSON.stringify({ actions: announced, at: new Date().toISOString() }));
    }, LINKS);
    const moves = fakeMoves();
    const bridge = await fakeBridge(page, { features: opts.features ?? FEATURES, treeGed: ged(opts.shape), links: LINKS, moves, waiting: opts.waiting ?? [] });
    await openResearch(page, { ged: ged(opts.shape) });
    await poll(page);
    const decide = await decideRoute(page, bridge);
    await pairHere(page);
    return { bridge, decide, moves };
}

const idOf = (page: Page, refn: string) => page.evaluate((r) => window.Strom.DataManager.getAllPersons().find((p: { refn?: string }) => p.refn === r)!.id, refn);
const parentsOf = (page: Page) => page.evaluate(() => {
    const S = window.Strom;
    const v = S.DataManager.getAllPersons().find((p: { refn?: string }) => p.refn === 'P0003')!;
    return (v.parentIds ?? []).map((id: string) => S.DataManager.getPerson(id as never)?.refn).sort();
});

async function openCard(page: Page): Promise<void> {
    await page.evaluate((id) => window.Strom.UI.runPersonMenuAction(id, 'research-knows'), await idOf(page, 'P0003'));
    await expect(page.locator('#person-research-modal')).toBeVisible();
}

const card = (page: Page) => page.locator('#person-research-modal .person-research-hypo[data-hypo="H0012"]');
const acts = (page: Page) => card(page).locator('.mvc-acts');

/** H0012 decided for B in the card; the research answers the child not written, its move offered. */
async function decideB(page: Page, s: Setup): Promise<void> {
    await openCard(page);
    await card(page).locator('input[data-hypo-choice][value="B"]').check();
    s.decide.replies.push({ status: 200, body: hypothesisDecidedWithMove() });
    s.bridge.head = NEW_HEAD;
    s.bridge.treeGed = ged({ head: NEW_HEAD, decided: true });
    await card(page).locator('[data-send]').click();
    await expect.poll(() => s.decide.asks.length).toBe(1);
    const load = page.locator('#research-load-modal');
    if (await load.isVisible().catch(() => false)) await load.locator('#research-load-ok').click();
    await expect(acts(page)).toBeVisible();
}

/** The research's version after a write: through the Load dialog when it asks. */
async function loaded(page: Page, parents: string[]): Promise<void> {
    const load = page.locator('#research-load-modal');
    await expect.poll(async () => (await load.isVisible().catch(() => false)) || JSON.stringify(await parentsOf(page)) === JSON.stringify(parents)).toBe(true);
    if (await load.isVisible().catch(() => false)) await load.locator('#research-load-ok').click();
    await expect.poll(() => parentsOf(page)).toEqual(parents);
}

const BODY = { person: 'P0003', from: 'F0001', to: 'F0002' };

test.use({ locale: 'en-US' });

test.describe('a child\'s move in the card decided here', () => {
    test('the sentence and its offer, asked in the card, moved through the bridge, the version loaded', async ({ page }) => {
        const s = await setup(page);
        await decideB(page, s);
        await expect(card(page).locator('.prh-result-line', { hasText: 'has birth parents' }))
            .toHaveText(/^Jan Pálenský has birth parents in the family Josef Pálenský .* Anna Pálenská\. Decision B places them in the family Vojtěch Pálenský .* Marie Pálenská\.$/);
        const move = acts(page).locator('[data-move-act="ask"]');
        await expect(move).toHaveText(/^Move to the family Vojtěch Pálenský .* Marie Pálenská$/);
        await expect(acts(page).locator('[data-move-act="keep"]')).toHaveText('Leave');
        // Asked in the card: what changes, Move focused; Escape cancels and nothing is sent.
        await move.click();
        const go = card(page).locator('[data-move-ask] [data-move-act="go"]');
        await expect(go).toBeFocused();
        await expect(card(page).locator('.mvc-ask')).toContainText('stops being a child of the family Josef Pálenský');
        await page.keyboard.press('Escape');
        await expect(go).toHaveCount(0);
        await expect(page.locator('#person-research-modal')).toBeVisible();
        expect(s.moves.asks).toEqual([]);
        // Asked again and moved: sealed, the version (Jan a child of Vojtěch and Marie) loads.
        await acts(page).locator('[data-move-act="ask"]').click();
        s.bridge.treeGed = ged({ head: NEW_HEAD, decided: true, family: 'F0002' });
        await card(page).locator('[data-move-ask] [data-move-act="go"]').click();
        await expect.poll(() => s.moves.asks).toEqual([{ hypothesis: 'H0012', body: { ...BODY, do: 'move' } }]);
        expect(s.bridge.here!.tunnelled.at(-1)).toMatchObject({ m: 'POST', p: 'device/hypothesis/H0012/move' });
        await loaded(page, ['P0004', 'P0005']);
        await expect(card(page).locator('.prh-result-line', { hasText: 'In the tree now' }))
            .toHaveText(/^In the tree now: Jan Pálenský as a child of the family Vojtěch Pálenský .* Marie Pálenská\.$/);
        await expect(acts(page)).toHaveCount(0);
    });

    test('Leave keeps the child: do keep, said muted, nothing loads', async ({ page }) => {
        const s = await setup(page);
        await decideB(page, s);
        await acts(page).locator('[data-move-act="keep"]').click();
        await expect.poll(() => s.moves.asks).toEqual([{ hypothesis: 'H0012', body: { ...BODY, do: 'keep' } }]);
        await expect(card(page).locator('.prh-result-line.rvw-muted')).toHaveText(/^The child stays in the family Josef Pálenský .* Anna Pálenská\.$/);
        await expect(acts(page)).toHaveCount(0);
        expect(await parentsOf(page)).toEqual(['P0001', 'P0002']);
    });

    test('move.changed: said, offered again by the research\'s new state; move.refused: why, no offer', async ({ page }) => {
        const s = await setup(page);
        await decideB(page, s);
        // The research's state meanwhile: the move now to Petr and Eva.
        s.bridge.waiting = [waitingMoveOf({ ...MOVE_OFFER, to: 'F0003', toParents: ['P0006', 'P0007'] })];
        s.moves.replies.push(moveRefusal('move.changed'));
        await acts(page).locator('[data-move-act="ask"]').click();
        await card(page).locator('[data-move-ask] [data-move-act="go"]').click();
        await expect(card(page).locator('.prh-result-line--warn'))
            .toHaveText(/^Not moved: .*The offer now matches the new state\.$/);
        await expect(acts(page).locator('[data-move-act="ask"]')).toHaveText(/^Move to the family Petr Pálenský .* Eva Pálenská$/);
        s.moves.replies.push(moveRefusal('move.refused', 'family.own-ancestor'));
        await acts(page).locator('[data-move-act="ask"]').click();
        await card(page).locator('[data-move-ask] [data-move-act="go"]').click();
        await expect.poll(() => s.moves.asks.at(-1)?.body).toEqual({ person: 'P0003', from: 'F0001', to: 'F0003', do: 'move' });
        await expect(card(page).locator('.prh-result-line--warn')).toHaveText('Not moved: the child would be its own ancestor.');
        await expect(acts(page)).toHaveCount(0);
    });

    test('without hypothesis.move: today\'s sentence, no offer', async ({ page }) => {
        const s = await setup(page, { features: [...DECIDE_FEATURES, ...HYPO_FEATURES] });
        await openCard(page);
        await card(page).locator('input[data-hypo-choice][value="B"]').check();
        s.decide.replies.push({ status: 200, body: hypothesisDecidedWithMove() });
        await card(page).locator('[data-send]').click();
        await expect(card(page).locator('.prh-result-line--warn')).toContainText('Not written to the tree');
        await expect(card(page).locator('.mvc-acts')).toHaveCount(0);
        await expect(card(page)).not.toContainText('Decision B places');
    });
});

test.describe('a child\'s move in What waits', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    const ov = (page: Page) => page.locator('#research-overview');
    const row = (page: Page, id: string) => ov(page).locator(`li.mvc-item[data-id="${id}"]`);
    const btn = (page: Page, id: string, what: string) => row(page, id).locator(`.hwr-actions button[data-do="${what}"]`);

    async function overview(page: Page, waiting: unknown[], shape?: Shape): Promise<Setup> {
        const s = await setup(page, { waiting, shape });
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        await expect(ov(page)).toBeVisible();
        const head = ov(page).locator('button.research-overview__waiting-group', { hasText: 'Hypotheses' });
        if (await head.count() && await head.getAttribute('aria-expanded') === 'false') await head.click();
        return s;
    }

    test('a move\'s row asks in its row and moves; the row leaves with the research\'s waiting', async ({ page }) => {
        const s = await overview(page, [waitingMoveOf()]);
        const id = 'W-M-H0012-P0003';
        await expect(row(page, id)).toContainText('H0012');
        await expect(row(page, id)).toContainText('Josef Pálenský');
        await expect(btn(page, id, 'move')).toHaveText(/^Move to the family Vojtěch Pálenský .* Marie Pálenská$/);
        await expect(btn(page, id, 'keep')).toHaveText('Leave');
        await btn(page, id, 'move').click();
        await expect(row(page, id).locator('.rvw-ask')).toContainText('stops being a child of the family Josef Pálenský');
        s.bridge.treeGed = ged({ head: HEAD, family: 'F0002' });
        await row(page, id).locator('.rvw-ask button').first().click();
        await expect.poll(() => s.moves.asks).toEqual([{ hypothesis: 'H0012', body: { ...BODY, do: 'move' } }]);
        await expect(page.locator('.toast.show').last()).toHaveText(/^In the tree now: Jan Pálenský as a child of the family Vojtěch Pálenský .* Marie Pálenská\.$/);
        await expect(row(page, id)).toBeHidden();
        await loaded(page, ['P0004', 'P0005']);
    });

    test('an agent\'s move: Undo puts the child back (the result said), Keep leaves it and the row goes', async ({ page }) => {
        const s = await overview(page, [waitingMovedOf()], { family: 'F0002' });
        const id = 'W-MV-H0012-P0003';
        await expect(row(page, id)).toContainText('Moved as hypothesis H0012 – B says');
        await expect(row(page, id)).toContainText('Before: a child of the family Josef Pálenský');
        await expect(btn(page, id, 'undo')).toHaveText('Undo');
        await expect(btn(page, id, 'keep')).toHaveText('Keep');
        s.bridge.treeGed = ged({ head: HEAD, family: 'F0001' });
        await btn(page, id, 'undo').click();
        await expect.poll(() => s.moves.asks).toEqual([{ hypothesis: 'H0012', body: { ...BODY, do: 'undo' } }]);
        await expect(page.locator('.toast.show').last()).toHaveText(/In the tree now: Jan Pálenský back in the family Josef Pálenský .* Anna Pálenská\./);
        await expect(row(page, id)).toBeHidden();
        await loaded(page, ['P0001', 'P0002']);
    });

    test('an agent\'s move kept: do keep, the row hidden', async ({ page }) => {
        const s = await overview(page, [waitingMovedOf()], { family: 'F0002' });
        const id = 'W-MV-H0012-P0003';
        await btn(page, id, 'keep').click();
        await expect.poll(() => s.moves.asks).toEqual([{ hypothesis: 'H0012', body: { ...BODY, do: 'keep' } }]);
        await expect(row(page, id)).toBeHidden();
    });
});

