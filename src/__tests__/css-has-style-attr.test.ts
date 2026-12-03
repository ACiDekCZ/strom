/**
 * No :has() in the page's styles looks at an element's style attribute
 * (NALEZY 3. 12.). Chrome cannot tell which inline style such a :has()
 * cares about: every inline style written anywhere (the tree canvas's
 * transform on each step of a pan or a zoom, a card's position) then
 * restyled the whole page, on a phone with a large rendered family about
 * 40 ms per step. What the style shows is said by a class instead (e.g.
 * body.focus-nav-forward, renderer.updateNavButtons).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');

/** The argument of every :has( … ) in the text, its nested parentheses included. */
function hasArguments(text: string): string[] {
    const out: string[] = [];
    let at = text.indexOf(':has(');
    while (at >= 0) {
        let depth = 0, i = at + 4;
        for (; i < text.length; i++) {
            if (text[i] === '(') depth++;
            else if (text[i] === ')' && --depth === 0) break;
        }
        out.push(text.slice(at + 5, i));
        at = text.indexOf(':has(', i);
    }
    return out;
}

describe('the page\'s :has() selectors', () => {
    it('finds them (the scan works)', () => {
        expect(hasArguments(html).length).toBeGreaterThan(10);
        expect(hasArguments('a:has(b:not([x])) c')).toEqual(['b:not([x])']);
    });

    it('none looks at the style attribute', () => {
        expect(hasArguments(html).filter(arg => /\[\s*style\b/.test(arg))).toEqual([]);
    });
});
