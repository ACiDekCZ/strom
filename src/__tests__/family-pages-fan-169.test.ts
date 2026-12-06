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
import { buildPageSetHtml, pageSetAncestorsFan, pageSetAncestorsFanTarget, renderPage } from '../family-pages-html.js';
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
