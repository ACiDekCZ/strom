/**
 * "The output includes N living people" counts what goes out (spec 151 P2.5,
 * verification 1201-app-151 N1, N3 and the gift's footer): the book's and the
 * pages' line follows the chosen scope, "Only the changes" of a share has no
 * count, and the gift's summary under "Leave out the living" counts only the
 * people the package carries.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDemoTree } from '../demo-tree.js';
import type { PersonId, StromData } from '../types.js';
import { countLivingAmong, countLivingPersons } from '../privacy.js';
import { defaultBookOptions, estimateBook } from '../book-options.js';
import { giftPrivacyCountText, privacyBlockHtml, setPrivacyCount } from '../ui/privacy-block.js';
import { giftGuideStart, giftSummary } from '../gift-guide.js';
import { setLanguage, strings } from '../strings.js';
import { buildFamilyBook } from '../book.js';
import { buildPageSet, pageSetLivingCount } from '../family-pages.js';

const NOW = new Date('2026-12-10T10:00:00Z');

function idOf(data: StromData, first: string, last?: string): PersonId {
    const p = Object.values(data.persons).find(x => x.firstName === first && (last === undefined || x.lastName === last));
    if (!p) throw new Error(`no ${first}`);
    return p.id;
}

describe('the count line follows what goes out', () => {
    let data: StromData;
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
        setLanguage('en');
        data = getDemoTree();
    });
    afterEach(() => { vi.useRealTimers(); });

    it('a book of a deceased person\'s ancestors has no living; the whole tree has all of them (N1)', () => {
        const total = countLivingPersons(data);
        expect(total).toBeGreaterThan(0);
        const johan = idOf(data, 'Johan', 'Berg');
        const opts = defaultBookOptions('en');
        const anc = estimateBook(data, { ...opts, selection: { kind: 'ancestors', person: johan, generations: 4 } });
        expect(anc.living).toBe(0);
        const whole = estimateBook(data, { ...opts, selection: { kind: 'tree' } });
        expect(whole.living).toBe(total);
        // The descendants of Johan reach the living of today.
        const desc = estimateBook(data, { ...opts, selection: { kind: 'descendants', person: johan, generations: 10 } });
        expect(desc.living).toBeGreaterThan(0);
        expect(desc.living).toBeLessThanOrEqual(total);
    });

    it('under Leave out the living the estimate is of the book without them, the count line still of the living left out', () => {
        const total = countLivingPersons(data);
        const opts = { ...defaultBookOptions('en'), selection: { kind: 'tree' as const } };
        const shown = estimateBook(data, { ...opts, privacy: 'initials' }, { now: NOW });
        const omit = estimateBook(data, { ...opts, privacy: 'omit' }, { now: NOW });
        // The people and chapters of the printed book: none of the living, none of their families.
        const printed = buildFamilyBook(data, { ...opts, privacy: 'omit' }, { now: NOW });
        expect(printed).toContain(`<div class="book-title-meta">${strings.book.persons(omit.persons)}`);
        expect(omit.persons).toBeLessThan(shown.persons);
        expect(omit.chapters).toBeLessThan(shown.chapters);
        expect(omit.pages).toBeLessThanOrEqual(shown.pages);
        // "The output includes N living people: Leave out the living": the living the choice leaves out.
        expect(omit.living).toBe(total);
    });

    it('the pages under Leave out the living still say the living their choice leaves out (not 0)', () => {
        const johan = idOf(data, 'Johan', 'Berg');
        for (const spec of [{ kind: 'tree' as const }, { kind: 'descendants' as const, person: johan, generations: 10 }]) {
            const shown = pageSetLivingCount(buildPageSet(data, spec, { lang: 'en', privacy: 'initials', now: NOW }));
            const omit = buildPageSet(data, spec, { lang: 'en', privacy: 'omit', now: NOW });
            expect(shown).toBeGreaterThan(0);
            expect(omit.selection.memberIds.some(id => omit.protectedTree.living.has(id))).toBe(false);
            expect(pageSetLivingCount(omit)).toBe(shown);
        }
    });

    it('countLivingAmong counts each living person once and leaves the deceased out', () => {
        const living = Object.values(data.persons).filter(p => !p.isPlaceholder && countLivingAmong(data, [p.id]) === 1).map(p => p.id);
        expect(living.length).toBe(countLivingPersons(data));
        expect(countLivingAmong(data, [...living, ...living, idOf(data, 'Johan', 'Berg')])).toBe(living.length);
    });

    it('setPrivacyCount writes the block\'s line anew for the scope', () => {
        const html = privacyBlockHtml({ name: 'book-privacy', mode: 'omit', origin: null, heading: 'section', living: 7 });
        expect(html).toContain('data-pv-living="7"');
        const line = { dataset: { pvLiving: '7' } as Record<string, string>, innerHTML: '' };
        const root = { querySelector: (sel: string) => (sel === '.pv[data-pv-name="book-privacy"] .pv-count' ? line : null) };
        setPrivacyCount(root as unknown as ParentNode, 'book-privacy', 0, 'omit');
        expect(line.innerHTML).toContain('0 living people');
        setPrivacyCount(root as unknown as ParentNode, 'book-privacy', 1, 'initials');
        expect(line.innerHTML).toContain('1 living person');
        expect(line.dataset.pvLiving).toBe('1');
        // Another block's name: nothing found, nothing written.
        setPrivacyCount(root as unknown as ParentNode, 'other', 5, 'omit');
        expect(line.dataset.pvLiving).toBe('1');
    });

    it('"Leave out the living" says how many it leaves out, never "includes" (1201-151 N1), in every language', () => {
        expect(privacyBlockHtml({ name: 'book-privacy', mode: 'omit', origin: null, heading: 'section', living: 7 })).toContain('<b>7 living people</b> left out');
        const line = { dataset: { pvLiving: '7' } as Record<string, string>, innerHTML: '' };
        const root = { querySelector: (sel: string) => (sel === '.pv[data-pv-name="book-privacy"] .pv-count' ? line : null) };
        setPrivacyCount(root as unknown as ParentNode, 'book-privacy', 1, 'omit');
        expect(line.innerHTML).toBe('<b>1 living person</b> left out');
        const said = (lang: 'cs' | 'de' | 'pl', n: number): string => {
            setLanguage(lang);
            return privacyBlockHtml({ name: 'b', mode: 'omit', origin: null, heading: 'section', living: n }).replace(/<[^>]+>/g, '');
        };
        expect(said('cs', 1)).toContain('Vynechána 1 žijící osoba');
        expect(said('cs', 3)).toContain('Vynechány 3 žijící osoby');
        expect(said('cs', 7)).toContain('Vynecháno 7 žijících osob');
        expect(said('cs', 7)).not.toContain('Ve výstupu je');
        expect(said('de', 1)).toContain('1 lebende Person ausgelassen');
        expect(said('de', 7)).toContain('7 lebende Personen ausgelassen');
        expect(said('pl', 1)).toContain('Pominięto 1 osobę żyjącą');
        expect(said('pl', 3)).toContain('Pominięto 3 osoby żyjące');
        expect(said('pl', 7)).toContain('Pominięto 7 osób żyjących');
        // Another mode keeps "includes".
        setLanguage('en');
        expect(privacyBlockHtml({ name: 'b', mode: 'initials', origin: null, heading: 'section', living: 2 })).toContain('The output includes');
    });

    it('a block with its own line (Only the changes) has no count line (N3)', () => {
        const html = privacyBlockHtml({ name: 'share-privacy', mode: 'initials', origin: null, heading: 'field', living: 3, noCount: true, line: 'Same protection' });
        expect(html).not.toContain('pv-count');
        expect(html).toContain('Same protection');
    });

    it('the gift\'s summary under "Leave out the living" counts the package\'s people, not the cut\'s', () => {
        const storage = { map: new Map<string, string>(), getItem(k: string) { return this.map.get(k) ?? null; }, setItem(k: string, v: string) { this.map.set(k, v); } };
        const g = giftGuideStart({ data, treeId: 't', mode: 'single', recipients: ['demo_daniel' as PersonId], lang: 'en', signature: 'E', now: NOW, storage });
        const cut = { ...g.settings.cut, depth: 'all' as const };
        const initials = giftSummary(data, { ...g.settings, cut, privacy: { ...g.settings.privacy, others: 'initials' } }, NOW);
        const omit = giftSummary(data, { ...g.settings, cut, privacy: { ...g.settings.privacy, others: 'omit' } }, NOW);
        expect(initials.omitted).toBe(0);
        // The recipient's household stays in full; the other living are not in the package.
        expect(omit.omitted).toBeGreaterThan(0);
        expect(omit.living).toBeGreaterThan(0);
        expect(omit.living + omit.omitted).toBe(initials.living);
        expect(omit.persons).toBe(initials.persons - omit.omitted);
    });

    it('the gift\'s step 3 has the same line: the living its mode applies to, those in full aside (spec 166 A-N14)', () => {
        setLanguage('en');
        const plain = (h: string) => h.replace(/<[^>]+>/g, '');
        // 9 living, 4 of them in full: the other 5 under the mode.
        expect(plain(giftPrivacyCountText(9, 4, 'initials'))).toBe('The output includes 5 living people: Initials + birth year');
        expect(plain(giftPrivacyCountText(9, 4, 'omit'))).toBe('5 living people left out');
        // Full details for the others: every living person in full.
        expect(plain(giftPrivacyCountText(9, 4, 'full'))).toBe('The output includes 9 living people: Full details');
        // Every living person chosen in full: no "0 living people".
        expect(plain(giftPrivacyCountText(4, 4, 'anonymous'))).toBe('The output includes 4 living people: Full details');
        expect(giftPrivacyCountText(6, 1, 'minimal')).toContain('<b>5 living people</b>');
        setLanguage('de');
        expect(plain(giftPrivacyCountText(3, 2, 'initials'))).toBe('In der Ausgabe ist 1 lebende Person: Initialen + Geburtsjahr');
        setLanguage('en');
    });
});
