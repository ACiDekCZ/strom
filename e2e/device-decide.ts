import { expect, Page } from '@playwright/test';
import { seedResearchPromoSeen, seedSetting, seedWhatsNewSeen } from './helpers.js';
import { startDeviceGateway, type FakeGateway, type TunnelReply } from './device-gateway.js';
import type { DeviceRequest } from '../src/device/device-crypto';

/**
 * A conflict and a hypothesis decided on a device of the home network as on the computer (spec 174 U4 §8): the
 * research behind a fake gateway (e2e/device-gateway.ts, sealed requests) with a birth (a value), Hřibík's parents
 * (FAMC), Kuřátko deleted in the research (PERSON) and a hypothesis with the agent's proposal. Each decision through
 * `device/conflict/<X>` / `device/hypothesis/<H>` (or `device/decide` when the gateway announces `decide.bulk`) moves
 * the research's head (the answer's `head` and `parent`); the file served afterwards says what was decided. Used by
 * device-decide.spec.ts (Chromium) and mobile-webkit.spec.ts (WebKit). Invented data only: the Pýchavkovi of Mlýnky,
 * the Pýchavkovi of Mlýnky, the computer "Pracovna", the iPad.
 */

export const TREE = '7c3e1f20-5a4b-4d6e-9f80-1a2b3c4d5e6f';
export const HEAD = '5d2e8a7c1b94';
/** The heads the research's commits get, one after another. */
export const HEADS = ['6e3f9b8d2ca5', '7f4a0c9e3db6', '8a5b1d0f4ec7', '9b6c2e1a5fd8'];
/** The page's clock (not midnight UTC); the gateway's clock goes with it. */
export const T = new Date('2026-11-24T10:30:00Z');
export const at = (min: number): string => new Date(T.getTime() + min * 60_000).toISOString();
export const IPAD = { id: 'dv_ipad0000000000000000000000000', name: 'iPad · Safari' };

const FEATURES = ['hypothesis.decide.link', 'device.gateway', 'material.list', 'waiting.groups', 'waiting.answer', 'waiting.sent',
    'decide.parents', 'decide.person', 'decide.note', 'decide.by', 'hypothesis.wrote'];
const ACCEPTS = { mode: 'research', sync: { auto: 'off' }, sources: true, media: { max: 50 * 1024 * 1024, taskImages: true, tasks: 'open' } };

export interface Scene {
    /** The gateway's `device.actions`. */
    actions: string[];
    /** Answers of writes by `<method> <path>` (else the research's own). */
    refuse: Record<string, TunnelReply>;
    /** Every write through the tunnel. */
    writes: DeviceRequest[];
    /** The research's head now. */
    head: string;
    /** Conflicts and hypotheses decided at the research, by the side or version taken. */
    decided: Map<string, string>;
    /** "What waits" (`status.waiting`). */
    waiting: Record<string, unknown>[];
}
export let scene: Scene;
export let gw: FakeGateway;

/** A write's JSON body as an object. */
export const bodyOf = <B = Record<string, unknown>>(req: DeviceRequest): B => (typeof req.b === 'string' ? JSON.parse(req.b) : req.b ?? {}) as B;
/** The writes as `<path> <body>`. */
export const writes = (): string[] => scene.writes.map(w => `${w.p} ${JSON.stringify(bodyOf(w))}`);

/** The research's file at its head now: what was decided is decided there. */
function ged(): string {
    const d = scene.decided;
    // A decided conflict stays in the file as decided (as the research writes it), without what decides it here.
    const stat = (id: string) => d.has(id) ? ['2 STAT decided'] : ['2 STAT open', '2 _STROM_TAKE Y'];
    const deci = (id: string) => d.has(id) ? ['2 DECI rozhodnuto na zařízení'] : [];
    const kuratkoGone = d.get('X0017') === 'research';
    const hypo = d.has('H0031')
        ? ['2 STAT decided', '2 _PICK Y', `2 _CHOSEN ${d.get('H0031')}`, '2 _BY device', '2 DECI rozhodnuto na zařízení']
        : ['2 STAT open', '2 _PICK Y', '2 _PROP A', '3 DECI Matrika Mlýnků jmenuje Bonifáce.'];
    return [
        '0 HEAD', '1 SOUR STROM_RESEARCH', '2 NAME Strom Research', '1 DATE 20 NOV 2026',
        `1 _STROM_TREE ${TREE}`, `1 _STROM_HEAD ${scene.head}`, '1 _STROM_LINKS send open live app setup', '1 CHAR UTF-8', '1 NOTE Pýchavkovi z Mlýnků',
        '0 @P0001@ INDI', '1 NAME Bonifác /Pýchavka/', '1 SEX M', '1 REFN P0001', '2 TYPE strom-research', '1 FAMS @F0001@',
        '0 @P0002@ INDI', '1 NAME Holubinka /Ryzcová/', '1 SEX F', '1 REFN P0002', '2 TYPE strom-research', '1 FAMS @F0001@',
        '0 @P0003@ INDI', '1 NAME Hřibík /Pýchavka/', '1 SEX M', '1 REFN P0003', '2 TYPE strom-research', '1 FAMC @F0001@',
        '1 BIRT', '2 DATE 1901',
        '1 _STROM_CONFLICT X0007', '2 TYPE BIRT', ...stat('X0007'),
        '2 VAL 3 FEB 1902', '3 SOUR @S0001@', '3 _STROM_SIDE research', '2 VAL 1901', '3 _STROM_SIDE user', ...deci('X0007'),
        '1 _STROM_CONFLICT X0016', '2 TYPE FAMC', ...stat('X0016'),
        // The child and the sides of its parents: only while the app may decide it.
        ...(d.has('X0016') ? ['2 VAL Bonifác Pýchavka + Holubinka Ryzcová', '2 VAL Hlívák Pýchavka + Kotrčka Hlíváková', ...deci('X0016')] : ['2 _STROM_CHILD @P0003@',
            '2 VAL Bonifác Pýchavka + Holubinka Ryzcová', '3 _STROM_SIDE user', '3 _STROM_FAM @F0001@', '3 _STROM_PARENT @P0001@', '3 _STROM_PARENT @P0002@',
            '2 VAL Hlívák Pýchavka + Kotrčka Hlíváková', '3 _STROM_SIDE research', '3 _STROM_FAM @F0002@', '3 _STROM_PARENT @P0004@', '3 _STROM_PARENT @P0005@']),
        '1 _STROM_HYPO H0031', '2 TITL Otec Hřibíka: Bonifác, nebo jeho bratr Hlívák?', ...hypo,
        '2 _VAR A', '3 TITL Syn Bonifáce a Holubinky', '3 _LINK child', '4 _PERS @P0003@', '4 _PAR @P0001@', '4 _PAR @P0002@',
        '2 _VAR B', '3 TITL Syn Hlíváka a Kotrčky',
        '0 @P0004@ INDI', '1 NAME Hlívák /Pýchavka/', '1 SEX M', '1 REFN P0004', '2 TYPE strom-research', '1 FAMS @F0002@',
        '0 @P0005@ INDI', '1 NAME Kotrčka /Hlíváková/', '1 SEX F', '1 REFN P0005', '2 TYPE strom-research', '1 FAMS @F0002@',
        ...(kuratkoGone ? [] : [
            '0 @P0006@ INDI', '1 NAME Kuřátko /Pýchavka/', '1 SEX F', '1 REFN P0006', '2 TYPE strom-research', '1 FAMC @F0001@', '1 BIRT', '2 DATE 1904',
            '1 _STROM_CONFLICT X0017', '2 TYPE PERSON', ...stat('X0017'),
            '2 VAL upravena v aplikaci', '3 _STROM_SIDE user', '3 _STROM_EFFECT keep',
            '2 VAL smazána ve výzkumu', '3 _STROM_SIDE research', '3 _STROM_EFFECT remove', ...deci('X0017'),
        ]),
        '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', '1 CHIL @P0003@', ...(kuratkoGone ? [] : ['1 CHIL @P0006@']),
        '0 @F0002@ FAM', '1 HUSB @P0004@', '1 WIFE @P0005@',
        '0 @S0001@ SOUR', '1 TITL Matrika narozených Mlýnky 1895–1910', '1 REFN S0001', '1 _STROM_READ research',
        '0 TRLR',
    ].join('\n');
}

const item = (id: string, what: string, kind: 'conflict' | 'hypothesis', person: string, extra: Record<string, unknown> = {}) => ({
    id, what, on: 'user', at: at(-60), kind, section: 'decide', phase: 'todo', person, actions: [],
    group: kind === 'conflict' ? { key: 'conflicts', name: 'Conflicts', kind: 'other' } : { key: 'hypotheses', name: 'Hypotheses', kind: 'other' },
    ...extra,
});
/** "What waits": the three conflicts and the hypothesis. */
export const WAITING = (): Record<string, unknown>[] => [
    item('X0007', 'Narození Hřibíka Pýchavky', 'conflict', 'P0003', { take: true, fact: 'value' }),
    item('X0016', 'Rodiče Hřibíka Pýchavky', 'conflict', 'P0003', { take: true, fact: 'FAMC' }),
    item('X0017', 'Kuřátko Pýchavková smazána ve výzkumu', 'conflict', 'P0006', { take: true, fact: 'PERSON', sides: { user: 'keep', research: 'remove' } }),
    item('H0031', 'Otec Hřibíka: Bonifác, nebo jeho bratr Hlívák?', 'hypothesis', 'P0003', { proposal: 'A', pick: true }),
];

function status(device: { id: string; name: string; kind: string }): Record<string, unknown> {
    return {
        ok: true, tree: { id: TREE, name: 'Pýchavkovi z Mlýnků' }, head: scene.head, links: ['send', 'open', 'live', 'app', 'setup'],
        accepts: ACCEPTS, inbox: { trees: [], material: 0 }, lastIntake: null, sends: [], features: FEATURES, caps: {},
        waiting: scene.waiting, working: [], runs: [], runsEnded: [], researches: [], queue: [],
        device: { id: device.id, name: device.name, kind: device.kind, actions: scene.actions },
    };
}

/** One decision written at the research: its commit's head and parent; a second ask: 409 *.decided by this device. */
function decideOne(kind: string, id: string, body: Record<string, unknown>, device: { id: string; name: string }): { s: number; body: Record<string, unknown> } {
    if (scene.decided.has(id)) {
        return { s: 409, body: { code: `${kind}.decided`, text: 'Already decided.', decided: { by: 'device', device: { id: device.id, name: device.name }, at: at(-1) } } };
    }
    const taken = kind === 'conflict' ? String(body.take) : body.proposed ? 'A' : String(body.variant ?? 'none');
    scene.decided.set(id, taken);
    const parent = scene.head;
    scene.head = HEADS[HEADS.indexOf(parent) + 1] ?? HEADS[0];
    return { s: 200, body: kind === 'conflict' ? { decided: id, take: body.take, head: scene.head, parent }
        : { decided: id, variant: taken, state: 'decided', head: scene.head, parent } };
}

function bridge(req: DeviceRequest, device: { id: string; name: string; kind: string }): TunnelReply | undefined {
    if (req.tree !== TREE) return { s: 404, body: { code: 'tree.unknown' } };
    if (req.p === 'status') return { s: 200, body: status(device) };
    if (req.p === 'tree.ged') return { s: 200, h: { 'Content-Type': 'text/plain; charset=utf-8' }, body: ged() };
    if (req.p === 'material') return { s: 200, body: { files: [], batches: [], people: {} } };
    if (req.p === 'log') return { s: 200, body: { entries: [] } };
    if (req.m === 'GET') return undefined;
    scene.writes.push(req);
    const refused = scene.refuse[`${req.m} ${req.p}`];
    if (refused) return refused;
    const one = /^device\/(conflict|hypothesis)\/([XH]\d+)$/.exec(req.p);
    if (one) return decideOne(one[1], one[2], bodyOf(req), device);
    if (req.p === 'device/decide') {
        const b = bodyOf<{ items: Record<string, unknown>[]; note?: string }>(req);
        const before = scene.head;
        const results = b.items.map(it => {
            const kind = it.conflict ? 'conflict' : 'hypothesis';
            const id = String(it.conflict ?? it.hypothesis);
            const r = decideOne(kind, id, it, device);
            return r.s === 200 ? { id, ok: true, ...r.body } : { id, ok: false, status: r.s, ...r.body };
        });
        const decided = results.filter(r => r.ok).length;
        return { s: 200, body: { results, decided, refused: results.length - decided, head: scene.head, parent: decided === 1 ? before : HEADS[HEADS.indexOf(scene.head) - 1] ?? before } };
    }
    return undefined;
}

/** A fresh research and gateway (beforeEach). */
export async function startScene(): Promise<void> {
    scene = { actions: ['device.rename', 'device.unpair', 'conflict.decide', 'hypothesis.decide'], refuse: {}, writes: [], head: HEAD, decided: new Map(), waiting: WAITING() };
    gw = await startDeviceGateway();
    gw.trees = [{ id: TREE, name: 'Pýchavkovi z Mlýnků', archive: false }];
    gw.onTunnel = bridge;
    // The gateway's clock goes with the page's (a sealed request carries its time).
    gw.clockOffsetMs = T.getTime() - Date.now();
}

export async function stopScene(): Promise<void> {
    await gw.close();
}

/** Paired from the gateway's QR code, the research's tree loaded through it (editable), its status read in this page. */
export async function paired(page: Page, opts: { width: number; height?: number; dark?: boolean; lang?: 'en' | 'de' } = { width: 390 }): Promise<void> {
    await page.clock.setFixedTime(T);
    await page.setViewportSize({ width: opts.width, height: opts.height ?? (opts.width < 641 ? 780 : 900) });
    if (opts.dark) await page.emulateMedia({ colorScheme: 'dark' });
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
    await seedSetting(page, 'fileCopyReminders', false);
    await seedSetting(page, 'onThisDay', false);
    await page.addInitScript(() => {
        try {
            localStorage.setItem('strom-tour-offered', '1');
            localStorage.setItem('strom.map.timeTipSeen', '1');
        } catch { /* none */ }
    });
    await page.goto(gw.pairCode().url);
    await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator('.person-card', { hasText: 'Hřibík' }).first()).toBeVisible();
    await page.evaluate(() => {
        const tm = window.Strom.TreeManager;
        const id = tm.getActiveTreeId()!;
        tm.patchResearchLink(id, { sendMode: 'manual' });
        localStorage.setItem(`strom-research-auto:${id}`, JSON.stringify({ modeAsked: true, skipPreview: true, placesOffer: 'done' }));
    });
    if (opts.lang === 'de') await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
    await expect.poll(() => page.evaluate(() => window.Strom.UI.pollResearchBridge({ timeout: 10_000 }))).toBe(true);
}

/** The research's head the tree goes with. */
export const linkHead = (page: Page): Promise<string | undefined> =>
    page.evaluate(() => { const tm = window.Strom.TreeManager; return tm.getTreeMetadata(tm.getActiveTreeId()!)?.research?.head; });

/** A person's "What the research knows" opened (by REFN). */
export async function openKnows(page: Page, refn = 'P0003'): Promise<void> {
    await page.evaluate((refn) => {
        const p = window.Strom.DataManager.getAllPersons().find((x: { refn?: string }) => x.refn === refn)!;
        window.Strom.UI.runPersonMenuAction(p.id, 'research-knows');
    }, refn);
    await expect(page.locator('#person-research-modal')).toBeVisible();
}

export const knows = (page: Page) => page.locator('#person-research-modal');
export const cardOf = (page: Page, id: string) => knows(page).locator(`[data-conflict-card="${id}"]`);
export const sideOf = (page: Page, id: string, which: 'user' | 'research') => cardOf(page, id).locator(`.prc-side[data-side="${which}"]`);
export const hypoCard = (page: Page) => knows(page).locator('.person-research-hypo[data-hypo="H0031"]');

/** Nothing on the page wider than the window. */
export async function noSideways(page: Page): Promise<void> {
    const sizes = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth }));
    expect(sizes.doc).toBeLessThanOrEqual(sizes.w);
    expect(sizes.body).toBeLessThanOrEqual(sizes.w);
}
