/** What a real PDF paints: the fills of a colour in its content streams (Chrome's print, "Background graphics" off as by default). */
import { inflateSync } from 'node:zlib';
import type { Page } from '@playwright/test';

/** How many times each fill colour ("r,g,b") is set in the page printed to PDF. */
export async function pdfFills(page: Page): Promise<Map<string, number>> {
    const raw = (await page.pdf({ printBackground: false, preferCSSPageSize: true })).toString('latin1');
    const fills = new Map<string, number>();
    for (const m of raw.matchAll(/\/FlateDecode[^>]*>>\s*stream\r?\n/g)) {
        const from = m.index! + m[0].length;
        let text: string;
        try { text = inflateSync(Buffer.from(raw.slice(from, raw.indexOf('endstream', from)), 'latin1')).toString('latin1'); } catch { continue; }
        for (const c of text.matchAll(/(?<![\d.])([\d.]+) ([\d.]+) ([\d.]+) rg\b/g)) {
            const key = c.slice(1, 4).map(v => Math.round(Number(v) * 255)).join(',');
            fills.set(key, (fills.get(key) ?? 0) + 1);
        }
    }
    return fills;
}
