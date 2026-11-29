/**
 * No character iOS and Android paint as a colour emoji in the app's buttons
 * (1129: ↩ in the corner of the fan was a blue emoji on an iPhone). The view's
 * back / forward and the focus toast's "Back" draw an SVG; text keeps an arrow
 * only with U+FE0E (text presentation); the page asks for text presentation
 * of every such character (font-variant-emoji: text).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { getStringsForLang, Language } from '../strings.js';
import { iconSvg } from '../icons.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');

/**
 * Characters with Emoji=Yes and Emoji_Presentation=No (Unicode emoji-data):
 * text by default, but drawn as emoji where the font lacks them.
 */
const TEXT_EMOJI = /[\u00A9\u00AE\u203C\u2049\u2122\u2139\u2194-\u2199\u21A9\u21AA\u2328\u23CF\u23ED-\u23EF\u23F1\u23F2\u23F8-\u23FA\u24C2\u25AA\u25AB\u25B6\u25C0\u25FB\u25FC\u2600-\u2604\u260E\u2611\u2618\u261D\u2620\u2622\u2623\u2626\u262A\u262E\u262F\u2638-\u263A\u2640\u2642\u265F\u2660\u2663\u2665\u2666\u2668\u267B\u267E\u2692\u2694-\u2697\u2699\u269B\u269C\u26A0\u26A7\u26B0\u26B1\u26C8\u26CF\u26D1\u26D3\u26E9\u26F0\u26F1\u26F4\u26F7-\u26F9\u2702\u2708\u2709\u270C\u270D\u270F\u2712\u2714\u2716\u271D\u2721\u2733\u2734\u2744\u2747\u2763\u2764\u27A1\u2934\u2935\u2B05-\u2B07\u3030\u303D\u3297\u3299](?![\uFE0E\uFE0F])/u;

/** Every string of a language, functions called with placeholder arguments. */
function allTexts(lang: Language): string[] {
    const out: string[] = [];
    const walk = (v: unknown, depth: number): void => {
        if (depth > 12) return;
        if (typeof v === 'string') out.push(v);
        else if (typeof v === 'function') {
            try { walk((v as (...a: unknown[]) => unknown)(...Array.from({ length: v.length }, () => 'X')), depth + 1); } catch { /* needs real arguments */ }
        } else if (Array.isArray(v)) v.forEach(x => walk(x, depth + 1));
        else if (v && typeof v === 'object') Object.values(v).forEach(x => walk(x, depth + 1));
    };
    walk(getStringsForLang(lang), 0);
    return out;
}

describe('no emoji glyphs in the buttons (1129)', () => {
    it('the view\'s back and forward draw an SVG, no ↩ / ↪', () => {
        for (const id of ['focus-back-btn', 'focus-forward-btn']) {
            const m = html.match(new RegExp(`<button id="${id}"[^>]*>([\\s\\S]*?)</button>`));
            expect(m, id).toBeTruthy();
            expect(m![1]).toContain('<svg');
            expect(m![1].replace(/<[^>]*>/g, '').trim(), id).toBe('');
        }
        // The same drawing as the shared icon set.
        expect(html).toContain(iconSvg('back').match(/<path[^>]*\/><path[^>]*\/>/)![0]);
        expect(html).toContain(iconSvg('forward').match(/<path[^>]*\/><path[^>]*\/>/)![0]);
    });

    it('no button of the page carries such a character as text', () => {
        const bad: string[] = [];
        // Markup only: comments (CSS and HTML) may name characters.
        const markup = html.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');
        for (const m of markup.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)) {
            const text = m[1].replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]*>/g, '')
                .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)));
            if (TEXT_EMOJI.test(text)) bad.push(m[0].slice(0, 120));
        }
        expect(bad).toEqual([]);
    });

    it('the page asks for text presentation', () => {
        expect(html).toMatch(/html\s*\{\s*font-variant-emoji:\s*text;\s*\}/);
    });

    for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
        it(`${lang}: "Back" of the focus toast has no ↩; ↩ / ↪ in a text only with U+FE0E`, () => {
            expect(getStringsForLang(lang).focus.focusToastBack).not.toMatch(/[↩↪]/);
            const bare = allTexts(lang).filter(t => /[↩↪](?!︎)/.test(t));
            expect(bare).toEqual([]);
        });
    }
});
