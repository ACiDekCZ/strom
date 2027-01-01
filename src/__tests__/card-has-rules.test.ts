/**
 * A card put on the page must not make the browser settle the style of every
 * other card again. In Blink, a rule like `X:has(…) span` (or `.card-tooltip`,
 * `.person-card` after the `:has()`) does exactly that on every insertion:
 * it marks all elements of that tag or class under the changed place. In a
 * tree of 600 cards one insertion cost 15 ms instead of 1.5 (spec 160 K1.2),
 * so the last compound of a rule after `:has(…)` is never a bare tag or class
 * that stands on every card. Written otherwise: the class of the very
 * element, or a custom property set on the element with the `:has()`.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/** The stylesheets of the page: index.html's <style> blocks without comments. */
const css = [...readFileSync('index.html', 'utf8').matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)]
    .map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, ' ');

const ON_EVERY_CARD = /^(?:span|div|button|svg|path|img|\*)?(?:\.(?:person-card|card-tooltip|card-avatar-wrap|card-avatar|card-content|card-body|card-edge|name|name-text|card-birth))?(?::(?!:)[\w-]+(?:\([^)]*\))?)*$/;

/** Selectors of the sheet, split at the commas outside brackets. */
function selectors(): string[] {
    const out: string[] = [];
    for (const chunk of css.split(/[{}]/)) {
        if (!chunk.includes(':has(')) continue;
        const rule = chunk.slice(chunk.lastIndexOf(';') + 1);
        let depth = 0, from = 0;
        for (let i = 0; i <= rule.length; i++) {
            const c = rule[i];
            if (c === '(') depth++;
            else if (c === ')') depth--;
            else if (i === rule.length || (c === ',' && depth === 0)) { out.push(rule.slice(from, i).trim()); from = i + 1; }
        }
    }
    return out.filter(s => s.includes(':has('));
}

/** What stands after the compound with the last `:has(…)`: its compounds. */
function after(sel: string): string[] {
    let i = sel.lastIndexOf(':has('), depth = 0;
    for (i += 4; i < sel.length; i++) {
        if (sel[i] === '(') depth++;
        else if (sel[i] === ')' && --depth === 0) break;
    }
    const rest = sel.slice(i + 1).replace(/^[^\s>+~]*/, '');
    return rest.split(/[\s>+~]+(?![^()]*\))/).filter(Boolean)
        // One of several (`:is(.a, .b)`): each on its own
        .flatMap(c => /^:(?:is|where)\(([^()]*)\)$/.exec(c)?.[1].split(',').map(x => x.trim()) ?? [c]);
}

describe('rules with :has() and the cards of the tree', () => {
    it('reads the sheet', () => {
        expect(selectors().length).toBeGreaterThan(20);
        expect(after('body:has(.a > .b) #c > span:hover')).toEqual(['#c', 'span:hover']);
        expect(ON_EVERY_CARD.test('span:hover')).toBe(true);
        expect(ON_EVERY_CARD.test('.person-card')).toBe(true);
        expect(ON_EVERY_CARD.test('.sst-map-name')).toBe(false);
    });

    it('none of them reaches what every card has', () => {
        expect(selectors().filter(s => after(s).some(c => ON_EVERY_CARD.test(c)))).toEqual([]);
    });
});
