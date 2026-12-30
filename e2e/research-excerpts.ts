import { Page, Route } from '@playwright/test';
import { BRIDGE, FakeBridge, fakeBridge, openResearch, poll, researchGed } from './research-bridge.js';

/** The fake bridge with the images the research left out of its file (`GET /excerpt`), for the specs of images and outputs. */

export const DESKTOP = { width: 1280, height: 860 };
/** A 1 × 1 PNG. */
export const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
/** The PNG with the mark after its end: an image of its own per crop. */
export const clipPng = (clip: string): string => `data:image/png;base64,${Buffer.concat([Buffer.from(PNG.split(',')[1], 'base64'), Buffer.from(clip)]).toString('base64')}`;
export const EXCERPT_FEATURES = ['excerpt.get'];

/** The research's file: S0001 with two crops left out for its settings, S0002 with one. */
export function heldGed(): string {
    return researchGed().replace('1 _STROM_READ research', [
        '1 _STROM_READ research', '1 _STROM_IMG_OMITTED scope', '2 _STROM_CLIP C0001', '2 _STROM_CLIP C0002',
        '0 @S0002@ SOUR', '1 TITL Křestní matrika Kolín', '1 REFN S0002', '1 _STROM_IMG_OMITTED limit', '2 _STROM_CLIP C0003',
    ].join('\n'));
}

export interface ExcerptBridge { asks: string[]; refuse: Map<string, { status: number; body: unknown }>; hold?: Promise<void>; distinct?: boolean; missing?: string[]; unreadable?: Map<string, string> }

/** `GET /excerpt/<S…>?clip=` and `GET /excerpts?missing=1` on the fake bridge. */
export async function serveExcerpts(page: Page, b: FakeBridge): Promise<ExcerptBridge> {
    const ex: ExcerptBridge = { asks: [], refuse: new Map() };
    const cors = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
    await page.route(url => url.href.startsWith(`${BRIDGE}/excerpt`), async (route: Route) => {
        if (b.down) return route.abort('connectionrefused');
        const url = new URL(route.request().url());
        if (url.pathname.endsWith('/excerpts')) {
            return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({
                head: b.head, level: 'app', count: 2, clips: 3, bytes: 3 * 300 * 1024, estimated: false,
                sources: [
                    { source: 'S0001', why: 'scope', clips: ['C0001', 'C0002'], bytes: 2 * 300 * 1024, ready: true },
                    { source: 'S0002', why: 'limit', clips: ['C0003'], bytes: 300 * 1024, ready: false },
                ],
            }) });
        }
        const ref = decodeURIComponent(url.pathname.split('/').pop() ?? '');
        const clip = url.searchParams.get('clip') ?? '';
        ex.asks.push(`${ref}/${clip}`);
        if (ex.hold) await ex.hold;
        const refusal = ex.refuse.get(clip);
        if (refusal) return route.fulfill({ status: refusal.status, headers: cors, body: JSON.stringify(refusal.body) });
        const why = ex.unreadable?.get(clip);
        if (why || ex.missing?.includes(clip)) {
            return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({
                source: ref, excerpts: [], missing: [clip], ...(why ? { unreadable: [{ clip, why }] } : {}),
            }) });
        }
        return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({
            excerpts: [{ clip, sha: 'a'.repeat(64), region: { x: 0.1, y: 0.2, w: 0.5, h: 0.3 }, width: 1, height: 1, mime: 'image/png', bytes: 70, dataUrl: ex.distinct ? clipPng(clip) : PNG }],
            missing: [],
        }) });
    });
    return ex;
}

export async function setup(page: Page, opts: { features?: string[]; auto?: boolean; ged?: string } = {}): Promise<{ b: FakeBridge; ex: ExcerptBridge }> {
    await page.setViewportSize(DESKTOP);
    const b = await fakeBridge(page, { features: opts.features ?? EXCERPT_FEATURES, treeGed: opts.ged ?? heldGed() });
    const ex = await serveExcerpts(page, b);
    await openResearch(page, { ged: opts.ged ?? heldGed() });
    if (opts.auto === false) {
        await page.evaluate(() => {
            const tm = window.Strom.TreeManager;
            tm.patchResearchLink(tm.getActiveTreeId()!, { autoLoadImages: false });
        });
    }
    await poll(page);
    return { b, ex };
}
