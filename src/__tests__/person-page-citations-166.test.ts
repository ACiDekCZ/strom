/**
 * The person page's sources as the person's sources show them (spec 166 B-N5):
 * a fact's main citation ★ (spec 095 R6, R12) where the tree keeps one, the
 * reliability once for a row or at each fact where they differ (spec 077), in
 * view mode too (spec 166 C11); "Mark as main" in the app's window only, where
 * the person may be edited, at a fact with two citations or more; the family
 * pages inherit the ★; a protected living person shows neither. Invented data.
 */

import { describe, it, expect } from 'vitest';
import {
    preparePersonPageData, buildPersonPageBody, PERSON_PAGE_ALL_GROUPS, type PersonPageOptions, type PersonPageContext,
} from '../person-page.js';
import { buildPageSet } from '../family-pages.js';
import { buildPageSetHtml } from '../family-pages-html.js';
import { PERSON_PAGE_CSS } from '../person-page-css.js';
import type { Partnership, PartnershipId, Person, PersonId, StromData } from '../types.js';
import type { PrivacyMode } from '../privacy.js';

const NOW = new Date('2026-11-20T12:00:00Z');
const id = (s: string) => s as PersonId;

function p(pid: string, first: string, last: string, gender: 'male' | 'female', extra: Partial<Person> = {}): Person {
    return { id: id(pid), firstName: first, lastName: last, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra } as Person;
}

/**
 * Hvozdomil Ostružník (1850–1920) ⚭ 1878 Jeřabinka; his birth is cited by the
 * parish register (main, original) and an index (a copy), his death by the
 * register alone; the wedding by the register and the index. Their daughter
 * Vratislava (* 1988, living) has her birth cited by the register (main) and a
 * certificate.
 */
function tree(): StromData {
    const persons = [
        p('h', 'Hvozdomil', 'Ostružník', 'male', {
            birthDate: '1850', deathDate: '1920', partnerships: ['u1' as PartnershipId], childIds: [id('v')],
            birthSourceIds: ['reg', 'idx'], deathSourceIds: ['reg'],
            citationMain: { birthSourceIds: 'reg' },
            citationQuay: { birthSourceIds: { idx: 2 } },
        }),
        p('j', 'Jeřabinka', 'Ostružníková', 'female', { birthDate: '1855', deathDate: '1930', partnerships: ['u1' as PartnershipId], childIds: [id('v')] }),
        p('v', 'Vratislava', 'Ostružníková', 'female', {
            birthDate: '1988', parentIds: [id('h'), id('j')],
            birthSourceIds: ['reg', 'cert'], citationMain: { birthSourceIds: 'reg' },
        }),
    ];
    const u1: Partnership = {
        id: 'u1' as PartnershipId, person1Id: id('h'), person2Id: id('j'), status: 'married', childIds: [id('v')],
        startDate: '1878', sourceIds: ['reg', 'idx'],
    } as Partnership;
    return {
        version: 28,
        persons: Object.fromEntries(persons.map(x => [x.id, x])),
        partnerships: { u1 },
        sources: {
            reg: { id: 'reg', title: 'Matrika farnosti Ostružná', quality: 3 },
            idx: { id: 'idx', title: 'Rejstřík sňatků a narozených', quality: 2 },
            cert: { id: 'cert', title: 'Rodný list Vratislavy', quality: 3 },
        },
    } as unknown as StromData;
}

function opts(personId: string, over: Partial<PersonPageOptions> = {}): PersonPageOptions {
    return {
        personId: id(personId), lang: 'cs', mode: 'app', links: 'app', groups: { ...PERSON_PAGE_ALL_GROUPS }, privacy: 'full',
        toggles: { history: true, childEvents: true }, research: false, now: NOW, citationMain: true,
        open: new Set(['sources', 's:reg', 's:idx', 's:cert']), ...over,
    };
}

function page(d: StromData, personId: string, over: Partial<PersonPageOptions> = {}, ctx: PersonPageContext = { canEdit: true }): string {
    const o = opts(personId, over);
    return buildPersonPageBody(preparePersonPageData(d, o, ctx), o);
}

/** A source's card on the page. */
function card(html: string, sid: string): string {
    return html.match(new RegExp(`<li class="pp-src">(?:(?!<li class="pp-src">)[\\s\\S])*?id="pp-src-${sid}-body"[\\s\\S]*?</li>`))?.[0] ?? '';
}
const sup = (c: string) => c.match(/<span class="pp-src-sup">([\s\S]*?)<\/span>(?:<span class="pp-src-ref">|<\/span><span class="pp-fold-state">)/)?.[1] ?? '';
const STAR = /class="pp-src-main" role="img" aria-label="hlavní citace">★︎<\/span>/;
const setMains = (c: string) => [...c.matchAll(/<button type="button" class="pp-act pp-src-setmain" data-pp-action="cite-main"([^>]*)>([\s\S]*?)<\/button>/g)];

describe('person page: main citation ★ and the reliability (spec 166 B-N5)', () => {
    it('the main citation of a fact gets ★ after its label, only there', () => {
        const html = page(tree(), 'h');
        const reg = sup(card(html, 'reg'));
        expect(reg).toMatch(new RegExp(`Narození 1850&nbsp;<span ${STAR.source}`));
        // The register at the death (its only citation) and the wedding is not marked main there.
        expect(reg.match(new RegExp(STAR.source, 'g'))).toHaveLength(1);
        expect(sup(card(html, 'idx'))).not.toMatch(STAR);
    });

    it('without the tree\'s gate (citationMain off or missing) no ★ and no "Mark as main"', () => {
        for (const over of [{ citationMain: false }, { citationMain: undefined }]) {
            const html = page(tree(), 'h', over);
            expect(html).not.toContain('pp-src-main');
            expect(html).not.toContain('data-pp-action="cite-main"');
        }
    });

    it('the reliability: once for the row when its citations agree, at each fact where they differ', () => {
        const html = page(tree(), 'h');
        // The register: an original at the birth, the death and the wedding — one tag for the row.
        const reg = sup(card(html, 'reg'));
        expect(reg.match(/class="pp-src-q"/g)).toHaveLength(1);
        expect(reg).toMatch(/<span class="pp-src-q">Originál<\/span>$/);
        // The index: a copy at the birth (its own QUAY 2) and at the wedding (the source's 2) — agree too.
        expect(sup(card(html, 'idx'))).toMatch(/<span class="pp-src-q">Opis \/ index<\/span>$/);
        // The index as an original at the birth only: each fact its own tag, kept with its label.
        const d = tree();
        d.persons[id('h')].citationQuay = { birthSourceIds: { idx: 3 } };
        const idx = sup(card(page(d, 'h'), 'idx'));
        expect(idx).toContain('<span class="pp-src-cite">Narození 1850 <span class="pp-src-q">Originál</span></span>');
        expect(idx).toContain('<span class="pp-src-cite">Sňatek 1878 <span class="pp-src-q">Opis / index</span></span>');
    });

    it('the page\'s language names the reliability and the mark', () => {
        const html = page(tree(), 'h', { lang: 'de' });
        expect(sup(card(html, 'reg'))).toContain('aria-label="Hauptzitat"');
        expect(sup(card(html, 'idx'))).toContain('<span class="pp-src-q">Abschrift / Index</span>');
    });

    it('view mode keeps ★ and the reliability (spec 166 C11) but not "Mark as main"', () => {
        const html = page(tree(), 'h', {}, { canEdit: true, browse: true });
        expect(sup(card(html, 'reg'))).toMatch(STAR);
        expect(html).toContain('class="pp-src-q"');
        expect(html).not.toContain('data-pp-action="cite-main"');
    });

    it('the saved file and print show ★ and the reliability without any button', () => {
        for (const mode of ['file', 'print'] as const) {
            const html = page(tree(), 'h', { mode, links: 'plain' }, {});
            expect(html).toMatch(STAR);
            expect(html).toContain('class="pp-src-q"');
            expect(html).not.toContain('data-pp-action');
        }
    });

    it('"Mark as main" in the window at a fact with two citations or more, naming the fact where a source has several', () => {
        const idx = card(page(tree(), 'h'), 'idx');
        const btns = setMains(idx);
        // The index at the birth (main is the register) and the wedding (none marked): two buttons, each its fact.
        expect(btns.map(b => b[2])).toEqual([
            '<span aria-hidden="true">☆︎ </span>Označit jako hlavní · Narození 1850',
            '<span aria-hidden="true">☆︎ </span>Označit jako hlavní · Sňatek 1878',
        ]);
        expect(btns[0][1]).toBe(' data-pp-source="idx" data-pp-cite-person="h" data-pp-cite-fact="birth"');
        expect(btns[1][1]).toBe(' data-pp-source="idx" data-pp-cite-union="u1"');
        // The register: main at the birth, alone at the death; at the wedding it may be marked.
        const reg = setMains(card(page(tree(), 'h'), 'reg'));
        expect(reg.map(b => b[1])).toEqual([' data-pp-source="reg" data-pp-cite-union="u1"']);
        // After "Open source", in one row.
        expect(idx).toMatch(/<div class="pp-src-acts"><button[^>]*data-pp-action="source"[\s\S]*cite-main/);
    });

    it('no "Mark as main" read-only, locked (no edit) or where the tree does not keep a main citation', () => {
        expect(page(tree(), 'h', {}, { canEdit: false })).not.toContain('cite-main');
        expect(page(tree(), 'h', {}, { canEdit: true, readOnly: true })).not.toContain('cite-main');
        expect(page(tree(), 'h', { citationMain: false })).not.toContain('cite-main');
        // A card without any button to add keeps the single "Open source" as before.
        const html = page(tree(), 'h', {}, { canEdit: false });
        expect(card(html, 'reg')).not.toContain('pp-src-acts');
        expect(card(html, 'reg')).toContain('data-pp-action="source"');
    });

    it('a protected living person: no ★, no reliability, no sources of hers', () => {
        for (const privacy of ['initials', 'minimal', 'anonymous', 'omit'] as PrivacyMode[]) {
            const html = page(tree(), 'v', { privacy, mode: 'file', links: 'plain' }, {});
            expect(html).not.toContain('pp-src-main');
            expect(html).not.toContain('pp-src-q');
            expect(html).not.toContain('Rodný list Vratislavy');
            expect(html).not.toContain('hlavní citace');
        }
        // Full data: her own page shows them (the author's choice).
        const full = page(tree(), 'v', { mode: 'file', links: 'plain' }, {});
        expect(full).toMatch(STAR);
        expect(full).toContain('pp-src-q');
    });

    it('the page styles the mark, the tag and the buttons\' row (touch: 44 px)', () => {
        expect(PERSON_PAGE_CSS).toContain('.pp-src-main {');
        expect(PERSON_PAGE_CSS).toContain('.pp-src-q {');
        expect(PERSON_PAGE_CSS).toMatch(/@media \(pointer: coarse\) \{ \.pp-src-acts \.pp-act \{ min-height: 44px; \} \}/);
    });
});

describe('family pages inherit the ★ and the reliability (spec 166 B-N5)', () => {
    const html = (citationMain: boolean, privacy: PrivacyMode = 'full') =>
        buildPageSetHtml(buildPageSet(tree(), { kind: 'tree' }, { lang: 'cs', privacy, now: NOW, ...(citationMain ? { citationMain } : {}) }));

    it('a set with the gate marks the main citation; without it none', () => {
        const on = html(true);
        expect(on).toMatch(STAR);
        expect(on).toContain('class="pp-src-q"');
        expect(on).not.toContain('data-pp-action="cite-main"');
        expect(html(false)).not.toMatch(STAR);
    });

    it('a protected living person\'s citations stay out of the set', () => {
        const prot = html(true, 'initials');
        expect(prot).not.toContain('Rodný list Vratislavy');
        // Hvozdomil's own ★ stays (he is not living).
        expect(prot).toMatch(STAR);
    });
});
