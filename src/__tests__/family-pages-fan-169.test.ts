/**
 * The fan over the table of "Ancestors of" (spec 169 §5, D6): from three
 * generations of the set, the fan between the header and the table; "All"
 * over a tree deeper than ten generations says the fan stops at ten; a
 * sector links only to a page of the set; "Leave out the living" leaves
 * empty outlines and no name of a living person, nor do the other modes of
 * protection. Every name is made up.
 */

import { describe, it, expect } from 'vitest';
import { buildPageSet, PageSet } from '../family-pages.js';
import { buildPageSetHtml, pageSetAncestorsFan, pageSetAncestorsFanSvg, pageSetAncestorsFanTarget, renderPage } from '../family-pages-html.js';
import { FAMILY_PAGES_CSS } from '../family-pages-css.js';
import { FAN_SVG_TEXT_FLOOR_PX } from '../fan-chart.js';
import { fanScreenSizes } from '../fan-labels.js';
import type { PrivacyMode } from '../privacy.js';
import { deepAncestorsTree as deepTree, type DeepAncestors as Deep } from './helpers/ancestors-fan-fixture.js';

const NOW = new Date('2026-12-06T12:00:00Z');

function ancestorsSet(t: Deep, generations: number | 'all', privacy: PrivacyMode = 'full', lang: 'cs' | 'de' = 'cs'): PageSet {
    return buildPageSet(t.data, { kind: 'ancestors', person: t.root, generations }, { lang, now: NOW, privacy });
}

/** The fan's section of the introduction in the file. */
function fanSection(set: PageSet): string {
    const html = buildPageSetHtml(set);
    const intro = html.slice(html.indexOf(`id="${set.introSlug}"`));
    const at = intro.indexOf('<section class="sp-anc-fan"');
    return at < 0 ? '' : intro.slice(at, intro.indexOf('</section>', at) + '</section>'.length);
}

function introOf(set: PageSet): string {
    const html = buildPageSetHtml(set);
    const from = html.indexOf(`id="${set.introSlug}"`);
    return html.slice(from, html.indexOf('</section>', html.indexOf('class="sp-anc"', from)));
}

describe('the fan over "Ancestors of" (spec 169 §5)', () => {
    it('four and eight generations: the fan between the header and the table, as deep as the set', () => {
        for (const gens of [4, 8]) {
            const set = ancestorsSet(deepTree(8), gens);
            const intro = introOf(set);
            const head = intro.indexOf('<header class="sp-head">');
            const fan = intro.indexOf('<section class="sp-anc-fan"');
            const table = intro.indexOf('<div class="sp-anc">');
            expect(head).toBeGreaterThanOrEqual(0);
            expect(fan).toBeGreaterThan(head);
            expect(table).toBeGreaterThan(fan);
            renderPage(set, set.introSlug);
            expect(pageSetAncestorsFan(set, set.introSlug)?.model.generations).toBe(gens);
            const section = fanSection(set);
            expect(section).toContain('role="group"');
            expect(section).toContain(' data-fan-zoom ');
            expect(section).toContain('class="pp-anc-legend pp-wide"');
            // Six rings and more: the taller surface.
            expect(section.includes('sp-fan-deep')).toBe(gens >= 6);
        }
    });

    it('two generations: no fan, the table alone', () => {
        const set = ancestorsSet(deepTree(8), 2);
        const intro = introOf(set);
        expect(intro).not.toContain('sp-anc-fan');
        expect(intro).toContain('<div class="sp-anc">');
    });

    it('"All" over a tree of twelve generations: ten rings and the note; eight known or a chosen depth: no note', () => {
        const all = ancestorsSet(deepTree(12), 'all');
        expect(fanSection(all)).toContain('Vějíř ukazuje nejvýš 10 generací, další jsou v tabulce pod ním.');
        renderPage(all, all.introSlug);
        expect(pageSetAncestorsFan(all, all.introSlug)?.model.generations).toBe(10);
        const allShallow = ancestorsSet(deepTree(8), 'all');
        expect(fanSection(allShallow)).not.toContain('sp-anc-fan-note');
        expect(fanSection(ancestorsSet(deepTree(12), 8))).not.toContain('sp-anc-fan-note');
    });

    it('a sector links only to a page of the set, never the centre or a protected living parent', () => {
        const t = deepTree(8);
        const set = ancestorsSet(t, 4, 'initials');
        const section = fanSection(set);
        const hrefs = [...section.matchAll(/<a href="#([^"]+)"/g)].map(m => m[1]);
        expect(hrefs.length).toBeGreaterThan(10);
        const slugs = new Set(set.personSlug.values());
        for (const h of hrefs) expect(slugs.has(h)).toBe(true);
        for (const id of [t.root, t.father, t.mother]) {
            const slug = set.personSlug.get(id);
            if (slug) expect(hrefs).not.toContain(slug);
        }
        // The window: a sector's target only for an ancestor with a page.
        renderPage(set, set.introSlug);
        expect(pageSetAncestorsFanTarget(set, set.introSlug, t.root)).toBeNull();
        expect(pageSetAncestorsFanTarget(set, set.introSlug, t.father)).toBeNull();
        const grand = t.data.persons[t.father].parentIds[0];
        expect(pageSetAncestorsFanTarget(set, set.introSlug, grand)).toBe(`person:${grand}`);
    });

    it('protection of the living: no living name or birth year in the fan, in any mode but full', () => {
        const t = deepTree(6);
        const full = fanSection(ancestorsSet(t, 4, 'full'));
        expect(full).toContain('Mira');
        for (const mode of ['initials', 'anonymous', 'minimal', 'omit'] as PrivacyMode[]) {
            const section = fanSection(ancestorsSet(t, 4, mode));
            expect(section, mode).not.toBe('');
            for (const id of [t.father, t.mother]) {
                const p = t.data.persons[id];
                expect(section, `${mode} ${p.firstName}`).not.toContain(`${p.firstName} ${p.lastName}`);
                expect(section, `${mode} ${p.firstName}`).not.toContain(`>${p.firstName}<`);
            }
            expect(section, mode).not.toContain('Mira Quellmayerová');
            expect(section, mode).not.toContain('1960');
            expect(section, mode).not.toContain('1962');
            // The dead keep their names.
            const grand = t.data.persons[t.data.persons[t.father].parentIds[0]];
            expect(section, mode).toContain(grand.firstName);
        }
    });

    it('"Leave out the living": the living as empty outlines, the living centre too, their ancestors still drawn', () => {
        const t = deepTree(6);
        const set = ancestorsSet(t, 4, 'omit');
        const section = fanSection(set);
        expect(section).toContain('fan-sector--off');
        expect(section).toContain('fan-empty-edge');
        expect(section).not.toContain('Mira');
        renderPage(set, set.introSlug);
        const fan = pageSetAncestorsFan(set, set.introSlug)!;
        expect(fan.blankFocus).toBe(true);
        expect(fan.keepOnly?.has(t.father)).toBe(false);
        // The father's parents are still in the fan (reached through the left-out father).
        const grand = t.data.persons[t.father].parentIds[0];
        expect(fan.model.sectors.some(s => s.person?.id === grand)).toBe(true);
        expect(pageSetAncestorsFanTarget(set, set.introSlug, t.father)).toBeNull();
    });

    it('German: the fan speaks the set\'s language (the hint and the label)', () => {
        const section = fanSection(ancestorsSet(deepTree(8), 8, 'full', 'de'));
        expect(section).toContain('aria-label="Fächer der Vorfahren"');
        expect(section).toContain('Vergrößern');
    });
});

describe('the fan over "Ancestors of": print and the saved file (spec 169 V7, V8)', () => {
    it('V7: print keeps the note on the ten rings, the touch line and the zoom go', () => {
        const print = FAMILY_PAGES_CSS.slice(FAMILY_PAGES_CSS.indexOf('@media print'));
        expect(print).toContain('.sp-anc-fan .pp-anc-zoom, .sp-anc-fan .pp-anc-tap { display: none !important; }');
        // The note carries .pp-anc-tap too (its type); its own rule outranks both print rules hiding .pp-anc-tap.
        const note = print.indexOf('.sp-anc-fan .sp-anc-fan-note { display: block !important; }');
        expect(note).toBeGreaterThan(print.indexOf('.sp-anc-fan .pp-anc-tap { display: none !important; }'));
        expect(fanSection(ancestorsSet(deepTree(12), 'all'))).toContain('<p class="pp-anc-tap sp-anc-fan-note">');
    });

    /** Names per ancestor sector (ahnentafel → its names' font sizes in px of the drawing). */
    function names(svg: string, ppu: number): Map<number, number[]> {
        const out = new Map<number, number[]>();
        for (const m of svg.matchAll(/data-fan-kind="anc" data-fan-ahnentafel="(\d+)"[^>]*>([\s\S]*?)<title>/g)) {
            out.set(Number(m[1]), [...m[2].matchAll(/class="fan-name" font-size="([\d.]+)"/g)].map(f => Number(f[1]) * ppu));
        }
        return out;
    }

    it('V8: the file names every sector of the outer rings, down to the SVG file\'s floor; the window keeps the minimum', () => {
        // Eight full rings, then the Quellmayer line to ten: at the file's scale the outer rings hold nothing at 9 px.
        const set = ancestorsSet(deepTree(10, 8), 'all');
        const section = fanSection(set);
        renderPage(set, set.introSlug);
        const fan = pageSetAncestorsFan(set, set.introSlug)!;
        expect(fan.model.generations).toBe(10);
        const b = fan.model.bounds;
        // The file's scale (ancestorsFanSvgOf: a deep fan's box, 880 × (380 + 140) px).
        const ppu = Math.min(880 / b.w, (380 + 140) / b.h);
        const file = names(section, ppu);
        const win = names(pageSetAncestorsFanSvg(set, set.introSlug, {}), ppu);
        const ring = (g: number) => [...file.keys()].filter(a => a >= 2 ** g && a < 2 ** (g + 1));
        // Every ancestor of the full rings 7 and 8 has a name in the file; the window at the same scale leaves ring 8 blank
        // (it draws the names again at every zoom). The lone sectors of rings 9 and 10 stay too thin even at the floor.
        for (const g of [7, 8]) {
            expect(ring(g).length, `ring ${g}`).toBe(2 ** g);
            for (const a of ring(g)) expect(file.get(a)!.length, `ring ${g} #${a}`).toBeGreaterThan(0);
        }
        expect(ring(8).filter(a => win.get(a)!.length > 0)).toEqual([]);
        const all = [...file.values()].flat();
        expect(Math.min(...all)).toBeLessThan(fanScreenSizes(false).min);
        for (const fs of all) expect(fs).toBeGreaterThanOrEqual(FAN_SVG_TEXT_FLOOR_PX - 0.02);
        for (const fs of [...win.values()].flat()) expect(fs).toBeGreaterThanOrEqual(fanScreenSizes(false).min - 0.02);
        // Readable on a phone (390 px too): the file's zoom reaches the scale of its outer ring's names (data-fan-zoom-ppu,
        // fanZoomMax), where the smallest name is at least the phone's minimum.
        const namePpu = Number(section.match(/data-fan-zoom-ppu="([\d.]+)"/)?.[1]);
        expect(namePpu).toBeGreaterThan(ppu);
        expect(Math.min(...all) * namePpu / ppu).toBeGreaterThanOrEqual(fanScreenSizes(true).min);
    // Ten generations drawn and every name read, not a measure of speed: about 0.4 s alone, past the default 5 s
    // under a loaded local run (test:quick, 10 Dec), so it gets room to finish.
    }, 60_000);
});
