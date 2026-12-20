/**
 * A person list's description from the research's agent (spec 190 W4/N3; 1220, 492): only the allowed marks
 * become markup (`## `, `- `, `**bold**`, `*italic*`, paragraphs, a picture of the tree's own material on a line
 * of its own); everything else is escaped text — HTML, inline and reference links, autolinks, bare addresses and
 * domains, foreign pictures, other headings. Invented data.
 */

import { describe, it, expect } from 'vitest';
import { LIST_DESCRIPTION_MAX, listDescriptionHtml } from '../list-description.js';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const image = (id: string) => (id === 'I0003' ? { src: PNG } : id === 'I0009' ? { src: 'javascript:alert(1)' } : null);
const html = (text: string) => listDescriptionHtml(text, { image });

/** The tags of the HTML with their attributes; every `<` must open one (text has none: it is escaped). */
function parse(h: string): { name: string; attrs: [string, string][] }[] {
    const TAG = /<\/?([a-z0-9]+)((?:\s+[a-z-]+="[^"<>]*")*)\s*>/gy;
    const out: { name: string; attrs: [string, string][] }[] = [];
    let at = 0;
    while (at < h.length) {
        const lt = h.indexOf('<', at);
        if (lt < 0) break;
        TAG.lastIndex = lt;
        const m = TAG.exec(h);
        if (!m) throw new Error(`a stray "<" at ${lt}: ${h.slice(lt, lt + 40)}`);
        out.push({ name: m[1], attrs: [...m[2].matchAll(/([a-z-]+)="([^"]*)"/g)].map(a => [a[1], a[2]] as [string, string]) });
        at = TAG.lastIndex;
    }
    return out;
}
const ALLOWED = new Set(['p', 'br', 'h4', 'ul', 'li', 'strong', 'em', 'figure', 'img', 'figcaption']);
const ATTRS = new Set(['class', 'src', 'alt', 'loading']);

describe('list description: the allowed marks', () => {
    it('headings, bullets, bold, italic, paragraphs and a picture of the tree', () => {
        const h = html('## Vojáci z Lhoty\n\nNa seznamu jsou **muži z Lhoty**, *pěší pluk*.\ndruhý řádek\n\n- Kapradin Lhoták\n- Bořivoj Lhoták\n  pokračuje\n\n![Kapradin v uniformě](I0003)');
        expect(h).toBe('<h4 class="list-desc__head">Vojáci z Lhoty</h4>'
            + '<p>Na seznamu jsou <strong>muži z Lhoty</strong>, <em>pěší pluk</em>.<br>druhý řádek</p>'
            + '<ul><li>Kapradin Lhoták</li><li>Bořivoj Lhoták<br>pokračuje</li></ul>'
            + `<figure class="list-desc__fig"><img src="${PNG}" alt="Kapradin v uniformě" loading="lazy"><figcaption>Kapradin v uniformě</figcaption></figure>`);
    });

    it('the heading level is chosen by the place', () => {
        expect(listDescriptionHtml('## A', { headingLevel: 3 })).toBe('<h3 class="list-desc__head">A</h3>');
    });

    it('a birth mark "* 1831" and "1. ledna" stay text', () => {
        expect(html('* 1831 Lhota\n1. ledna 1850')).toBe('<p>* 1831 Lhota<br>1. ledna 1850</p>');
    });
});

describe('list description: everything else is escaped (dangerous input)', () => {
    const cases: [string, string][] = [
        ['script', '<script>alert(1)</script>'],
        ['img onerror', '<img src=x onerror=alert(1)>'],
        ['svg', '<svg/onload=alert(1)>'],
        ['iframe', '<iframe src="https://evil.example"></iframe>'],
        ['html comment', '<!-- x --><b>tučně</b>'],
        ['entity', '&lt;script&gt;alert(1)&lt;/script&gt;'],
        ['inline link', '[klikni](https://evil.example/x)'],
        ['javascript link', '[klikni](javascript:alert(1))'],
        ['reference link', 'Viz [matrika][1] a [farnost].\n\n[1]: https://evil.example/m\n[farnost]: http://evil.example "t"'],
        ['autolink', '<https://evil.example> a <mailto:x@evil.example>'],
        ['bare address', 'https://evil.example/a?b=1 a www.evil.example a ftp://evil.example'],
        ['bare domain', 'Více na evil.example nebo matrika.evil.cz/x'],
        ['mail', 'piš na x@evil.example'],
        ['data uri', 'data:text/html;base64,PHNjcmlwdD4='],
        ['foreign picture', '![obrázek](https://evil.example/a.png)'],
        ['picture inside a line', 'Text ![obrázek](I0003) dál'],
        ['picture of a bad id', '![x](I0003" onerror="alert(1))'],
        ['picture with a bad source', '![x](I0009)'],
        ['caption injection', '![" onerror="alert(1)](I0003)'],
        ['other headings', '# Jedna\n### Tři\n#### Čtyři'],
        ['html heading', '<h1>Nadpis</h1>'],
        ['code', '`<b>` a ```\n<i>\n```'],
        ['table', '| a | b |\n|---|---|\n| <x> | y |'],
        ['bidi controls', 'jméno\u202Egnp.exe\u2066 a \u0007zvonek'],
        ['style attribute in bold', '**<span style="color:red">x</span>**'],
    ];
    for (const [name, text] of cases) {
        it(name, () => {
            const h = html(text);
            // Only the allowed tags and attributes; a picture only from the tree's own data.
            for (const t of parse(h)) {
                expect(ALLOWED.has(t.name), `${name}: <${t.name}> in ${h}`).toBe(true);
                for (const [k, v] of t.attrs) {
                    expect(ATTRS.has(k), `${name}: ${k}= in ${h}`).toBe(true);
                    if (k === 'src') expect(v).toBe(PNG);
                }
            }
            expect(h).not.toMatch(/<a\s|="\s*javascript:/i);
        });
    }

    it('a reference link and its definition stay plain text, as written', () => {
        const h = html('Viz [matrika][1].\n\n[1]: https://evil.example/m');
        expect(h).toBe('<p>Viz [matrika][1].</p><p>[1]: https://evil.example/m</p>');
    });

    it('a bare domain and an address stay text', () => {
        expect(html('evil.example a https://evil.example')).toBe('<p>evil.example a https://evil.example</p>');
    });

    it('HTML is shown as its characters', () => {
        expect(html('<script>alert(1)</script>')).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
    });

    it('a picture the app does not have, or from outside: its caption as text, no picture', () => {
        expect(html('![obrázek](https://evil.example/a.png)')).toBe('<p class="list-desc__fig-missing">obrázek</p>');
        expect(html('![neznámý](I0404)')).toBe('<p class="list-desc__fig-missing">neznámý</p>');
        expect(html('![zlý zdroj](I0009)')).toBe('<p class="list-desc__fig-missing">zlý zdroj</p>');
        expect(html('![](I0404)')).toBe('');
    });

    it('a caption cannot leave its attribute', () => {
        const h = html('![" onerror="alert(1)](I0003)');
        expect(h).toContain('alt="&quot; onerror=&quot;alert(1)"');
        expect(parse(h).find(t => t.name === 'img')!.attrs.map(([k]) => k)).toEqual(['src', 'alt', 'loading']);
    });

    it('only "## " is a heading', () => {
        expect(html('# Jedna\n### Tři')).toBe('<p># Jedna<br>### Tři</p>');
    });

    it('control and direction marks are dropped', () => {
        expect(html('a\u202Eb\u0007c')).toBe('<p>abc</p>');
    });

    it('cut at the research\'s limit', () => {
        const h = html('x'.repeat(LIST_DESCRIPTION_MAX + 50));
        expect(h).toBe(`<p>${'x'.repeat(LIST_DESCRIPTION_MAX)}</p>`);
    });
});
