/**
 * The order of marriages on the person page (spec 152 §2, §4): the Family
 * section's link "Order of marriages…" only in the app's window, with two
 * marriages or more and the person editable; the quiet note of an order set
 * by hand against the dates only in the window — never in a saved page or
 * print, and its style not in the file's CSS. The saved tree check report
 * carries the finding without the row's "Relationships…" button.
 * Invented data (Matouš Řeřicha and his two wives).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
    preparePersonPageData, buildPersonPageBody, buildPersonPageDocument, PERSON_PAGE_ALL_GROUPS, type PersonPageOptions,
} from '../person-page.js';
import { PERSON_PAGE_CSS, PERSON_PAGE_WAIT_CSS, personPageFileCss } from '../person-page-css.js';
import { healthErrorsFileHtml } from '../tree-health-file.js';
import { validateTreeData } from '../validation.js';
import { setLanguage } from '../strings.js';
import type { StromData, Person, PersonId, PartnershipId, Partnership } from '../types.js';

const NOW = new Date('2026-11-28T10:42:00Z');
const P = (id: string) => id as PersonId;
const U = (id: string) => id as PartnershipId;

/** Matouš: u1 ⚭ 1860 Alžběta, u2 ⚭ 1872 Dorota; `order` his list, `manual` an order set by hand. */
function tree(order: string[] = ['u1', 'u2'], manual = false): StromData {
    const person = (id: string, firstName: string, lastName: string, gender: 'male' | 'female', partnerships: string[]): Person => ({
        id: P(id), firstName, lastName, gender, isPlaceholder: false, parentIds: [], childIds: [],
        partnerships: partnerships.map(U), birthDate: gender === 'male' ? '1835' : '1840', deathDate: '1900',
    });
    const union = (id: string, b: string, startDate: string): Partnership => ({
        id: U(id), person1Id: P('m'), person2Id: P(b), status: 'married', childIds: [], startDate,
    });
    const m = person('m', 'Matouš', 'Řeřicha', 'male', order);
    if (manual) m.marriageOrderManual = true;
    return {
        persons: {
            m,
            a: person('a', 'Alžběta', 'Pelyňková', 'female', ['u1']),
            d: person('d', 'Dorota', 'Šalvějová', 'female', ['u2']),
        },
        partnerships: { u1: union('u1', 'a', '1860'), u2: union('u2', 'd', '1872') },
        sources: {},
    } as StromData;
}

function opts(o: Partial<PersonPageOptions> = {}): PersonPageOptions {
    return {
        personId: P('m'), lang: 'en', mode: 'app', links: 'app', groups: { ...PERSON_PAGE_ALL_GROUPS },
        privacy: 'full', toggles: { history: true, childEvents: true }, research: false, now: NOW, ...o,
    };
}

const LINK = 'data-pp-action="marriage-order"';
const NOTE = 'mo-ppnote';

function windowHtml(data: StromData, canEdit = true): string {
    const op = opts();
    return buildPersonPageBody(preparePersonPageData(data, op, canEdit ? { canEdit: true } : {}), op);
}

describe('person page: the order of marriages (spec 152 §2)', () => {
    beforeEach(() => setLanguage('en'));

    it('the window: the link in the Family section head, the note of a clash under it', () => {
        const html = windowHtml(tree(['u2', 'u1'], true));
        const family = html.match(/<section class="pp-sec pp-sec--family"[\s\S]*?<\/section>/)?.[0] ?? '';
        expect(family).toContain(`<div class="pp-sec-head"><h2>Family</h2><button type="button" class="pp-act" ${LINK}>Order of marriages…</button></div>`);
        expect(family).toContain(`<p class="${NOTE}"><span class="mo-dot" aria-hidden="true"></span>Marriages arranged by hand · The order does not match the wedding dates.</p>`);
    });

    it('by dates, or by hand along the dates: the link without a note', () => {
        for (const data of [tree(['u2', 'u1']), tree(['u1', 'u2'], true)]) {
            const html = windowHtml(data);
            expect(html).toContain(LINK);
            expect(html).not.toContain(NOTE);
        }
    });

    it('no link with one marriage, or with the person not editable (locked, read-only); the note stays', () => {
        const one = tree(['u1']);
        delete one.partnerships[U('u2')];
        one.persons[P('d')].partnerships = [];
        expect(windowHtml(one)).not.toContain(LINK);
        const locked = windowHtml(tree(['u2', 'u1'], true), false);
        expect(locked).not.toContain(LINK);
        expect(locked).toContain(NOTE);
    });

    it('never in a saved page or print, nor the note\'s style in the file', () => {
        const data = tree(['u2', 'u1'], true);
        const file = opts({ mode: 'file', links: 'plain' });
        const saved = buildPersonPageDocument(preparePersonPageData(data, file, { canEdit: true }), file);
        expect(saved).toContain('pp-sec--family');
        expect(saved).not.toContain(LINK);
        expect(saved).not.toContain(NOTE);
        expect(saved).not.toContain('mo-dot');
        const print = opts({ mode: 'print', links: 'plain' });
        const printed = buildPersonPageBody(preparePersonPageData(data, print, { canEdit: true }), print);
        expect(printed).not.toContain(LINK);
        expect(printed).not.toContain(NOTE);
        expect(PERSON_PAGE_CSS).not.toContain(NOTE);
        expect(personPageFileCss()).not.toContain(NOTE);
        expect(PERSON_PAGE_WAIT_CSS).toContain('.pp .mo-ppnote');
    });
});

describe('tree check: the finding of an order of marriages against the dates (spec 152 §4)', () => {
    beforeEach(() => setLanguage('en'));

    it('the saved report names it in its group, without the row\'s action', () => {
        const data = tree(['u2', 'u1'], true);
        const issues = validateTreeData(data).issues.filter(i => i.type === 'marriageOrderClash');
        expect(issues).toHaveLength(1);
        const html = healthErrorsFileHtml({
            issues, data, dismissed: 0,
            // What the window adds to the row (validationRowExtra): the button only, nothing for the file.
            extra: () => ({}),
        });
        expect(html).toContain('Marriage order set by hand does not match the dates');
        expect(html).toContain('Matouš Řeřicha');
        expect(html).not.toContain('<button');
        expect(html).not.toContain('openRelationships');
        expect(html).not.toContain('Relationships…');
    });
});
