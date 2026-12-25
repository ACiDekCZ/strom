import { describe, it, expect } from 'vitest';
import type { PersonId } from '../types.js';
import { giftGuideStart } from '../gift-guide.js';
import { defaultGiftSettings, giftMemoryKey, giftPersonKey, loadGiftCardLook, loadGiftLastCustom, loadGiftMemory, parseGiftCardLook, parseGiftMemory, saveGiftMemory } from '../gift-memory.js';
import { DEFAULT_CARD_FIELDS, embeddedTreeSpacing, normalizeCardFields } from '../card-fields.js';
import { defaultGiftOthersSensitive, defaultGiftPrivacy, giftCardView, type GiftCardLook, type GiftLetter, type GiftMemory, type GiftSettings } from '../gift-tree.js';

const P = (s: string) => s as PersonId;

function memStorage() {
    const map = new Map<string, string>();
    return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } };
}

const LETTER: GiftLetter = { lang: 'cs', motif: 'xmas', salutation: 'Danieli', message: 'Milý [oslovení], …', signature: 'Eva', date: '2026-12-24' };

describe('gift memory', () => {
    it('defaults: depth 2, default protection, every part, photos, the given letter', () => {
        const s = defaultGiftSettings([P('a')], LETTER);
        expect(s.cut).toEqual({ recipients: ['a'], depth: 2, branches: {} });
        expect(s.privacy).toEqual(defaultGiftPrivacy());
        expect(s.privacy.others).toBe('initials');
        expect(s.privacy.sensitive).toEqual({ birthDates: true, addresses: true, contacts: false, photos: true, notes: false, religion: true, sources: true });
        expect(s.privacy.dead).toEqual({ causes: true, notes: true, sources: true });
        expect(s.parts).toEqual({ app: true, pages: true, book: true, fan: true, gedcom: true });
        expect(s.photos).toBe(true);
        expect(s.fan).toEqual({ asTree: false, styles: ['antique'], photos: true });
        expect(s.cards).toBe('detailed');
        expect(s.letter).toEqual(LETTER);
        expect(s.letter).not.toBe(LETTER);
    });

    it('a couple\'s key does not depend on the order', () => {
        expect(giftPersonKey([P('p2'), P('p1')])).toBe(giftPersonKey([P('p1'), P('p2')]));
        expect(giftPersonKey([P('p1')])).toBe('p1');
        expect(giftMemoryKey('t1')).toBe('strom.gift.t1');
    });

    it('save and load per person and couple in one tree entry', () => {
        const st = memStorage();
        const a: GiftMemory = { lastAt: '2026-12-24T10:00:00Z', settings: defaultGiftSettings([P('a')], LETTER), cutSize: 84 };
        a.settings.cut.depth = 'all';
        a.settings.cut.branches = { [P('x')]: false };
        a.settings.privacy.fullIds = [P('y')];
        a.settings.parts.gedcom = false;
        a.settings.fileName = 'Rodokmen – Daniel';
        const couple: GiftMemory = { lastAt: '2026-12-20T10:00:00Z', settings: defaultGiftSettings([P('c'), P('b')], LETTER), cutSize: 12 };
        saveGiftMemory('t1', giftPersonKey([P('a')]), a, st);
        saveGiftMemory('t1', giftPersonKey([P('c'), P('b')]), couple, st);
        expect([...st.map.keys()]).toEqual(['strom.gift.t1']);
        expect(loadGiftMemory('t1', 'a', st)).toEqual(a);
        const back = loadGiftMemory('t1', giftPersonKey([P('b'), P('c')]), st)!;
        expect(back.cutSize).toBe(12);
        expect(back.settings.cut.recipients).toEqual(['b', 'c']);
        expect(loadGiftMemory('t2', 'a', st)).toBeNull();
        expect(loadGiftMemory('t1', 'zz', st)).toBeNull();
    });

    it('a damaged entry falls back field by field; garbage is nothing', () => {
        const st = memStorage();
        st.setItem('strom.gift.t1', JSON.stringify({
            a: { lastAt: '2026-01-01', cutSize: 'x', settings: { cut: { depth: 7, branches: { q: 'yes', r: true } }, privacy: { others: 'nope', sensitive: { contacts: true } }, parts: { app: false }, letter: { lang: 'xx' } } },
            b: 42,
        }));
        const a = loadGiftMemory('t1', 'a', st)!;
        expect(a.cutSize).toBe(0);
        expect(a.settings.cut).toEqual({ recipients: ['a'], depth: 2, branches: { r: true } });
        expect(a.settings.privacy.others).toBe('initials');
        expect(a.settings.privacy.sensitive.contacts).toBe(true);
        expect(a.settings.privacy.sensitive.birthDates).toBe(true);
        expect(a.settings.parts).toEqual({ app: false, pages: true, book: true, fan: true, gedcom: true });
        expect(a.settings.letter.lang).toBe('en');
        expect(loadGiftMemory('t1', 'b', st)).toBeNull();
        st.setItem('strom.gift.t1', '{not json');
        expect(loadGiftMemory('t1', 'a', st)).toBeNull();
        expect(parseGiftMemory(null, [])).toBeNull();
    });

    it('K6.5: an entry with one set keeps it for those shown in full; the other living take the defaults', () => {
        const st = memStorage();
        const oldSet = { birthDates: false, addresses: false, contacts: true, photos: true, notes: true, religion: false, sources: false };
        st.setItem('strom.gift.t1', JSON.stringify({
            a: { lastAt: '2026-11-01', cutSize: 12, settings: { privacy: { others: 'full', fullIds: ['x'], sensitive: oldSet, dead: { causes: false } } } },
        }));
        const p = loadGiftMemory('t1', 'a', st)!.settings.privacy;
        expect(p.others).toBe('full');
        expect(p.fullIds).toEqual(['x']);
        expect(p.sensitive).toEqual(oldSet);
        expect(p.othersSensitive).toEqual(defaultGiftOthersSensitive());
        expect(p.othersSensitive).toEqual({ birthDates: true, photos: true, addresses: false, contacts: false, notes: false, religion: false, sources: false });
        expect(p.dead).toEqual({ causes: false, notes: true, sources: true });
    });

    it('K6.5: both sets saved and loaded again', () => {
        const st = memStorage();
        const privacy = defaultGiftPrivacy();
        privacy.others = 'full';
        privacy.othersSensitive = { ...privacy.othersSensitive, sources: true, photos: false };
        const memory: GiftMemory = {
            lastAt: '2026-11-26T10:00:00.000Z', cutSize: 5,
            settings: { ...defaultGiftSettings([P('a')], LETTER), privacy },
        };
        saveGiftMemory('t1', 'a', memory, st);
        const back = loadGiftMemory('t1', 'a', st)!.settings.privacy;
        expect(back.othersSensitive).toEqual(privacy.othersSensitive);
        expect(back.sensitive).toEqual(defaultGiftPrivacy().sensitive);
    });

    it('storage errors are swallowed', () => {
        const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
        expect(loadGiftMemory('t1', 'a', broken)).toBeNull();
        expect(() => saveGiftMemory('t1', 'a', { lastAt: 'x', settings: defaultGiftSettings([P('a')], LETTER), cutSize: 1 }, broken)).not.toThrow();
        expect(loadGiftMemory('t1', 'a', null)).toBeNull();
    });

    it('K5.6, K5.7: an entry from before has the default fan and cards; malformed ones are repaired', () => {
        const old = { lastAt: '2026-11-20T10:00:00Z', settings: { parts: { app: true }, photos: true }, cutSize: 3 };
        const a = parseGiftMemory(old, [P('a')])!;
        expect(a.settings.fan).toEqual({ asTree: false, styles: ['antique'], photos: true });
        expect(a.settings.cards).toBe('detailed');

        const odd = { lastAt: 'x', settings: { fan: { asTree: 'yes', styles: ['mono', 'bogus', 'color', 'mono'], photos: false }, cards: 'custom' }, cutSize: 1 };
        const b = parseGiftMemory(odd, [P('a')])!;
        expect(b.settings.fan).toEqual({ asTree: false, styles: ['color', 'mono'], photos: false });
        expect(b.settings.cards).toBe('detailed');

        const none = parseGiftMemory({ lastAt: 'x', settings: { fan: { asTree: true, styles: [] }, cards: 'tree' } }, [P('a')])!;
        expect(none.settings.fan).toEqual({ asTree: true, styles: ['antique'], photos: true });
        expect(none.settings.cards).toBe('tree');

        const storage = memStorage();
        const kept = defaultGiftSettings([P('a')], LETTER);
        kept.fan = { asTree: false, styles: ['pastel', 'antique'], photos: false };
        kept.cards = 'register';
        saveGiftMemory('t1', 'a', { lastAt: 'x', settings: kept, cutSize: 1 }, storage);
        const back = loadGiftMemory('t1', 'a', storage)!;
        expect(back.settings.fan).toEqual(kept.fan);
        expect(back.settings.cards).toBe('register');
    });
});

describe('the package\'s own card settings, "Custom…" (1221 E551)', () => {
    const LOOK: GiftCardLook = {
        density: 'custom',
        fields: { ...normalizeCardFields(undefined), on: ['birth', 'baptism', 'death', 'occupation'], fullDate: true, style: 'labels', widthCap: 400, years: true },
        photo: { size: 'large', shape: 'rounded', show: true, place: 'above' },
        spacing: 'dense',
    };

    it('kept with the person and for the tree: the next package\'s "Custom…" starts from them', () => {
        const st = memStorage();
        expect(loadGiftCardLook('t1', st)).toBeNull();
        const s = defaultGiftSettings([P('a')], LETTER);
        s.cards = 'custom';
        s.cardLook = structuredClone(LOOK);
        saveGiftMemory('t1', 'a', { lastAt: 'x', settings: s, cutSize: 3 }, st);
        const back = loadGiftMemory('t1', 'a', st)!;
        expect(back.settings.cards).toBe('custom');
        expect(back.settings.cardLook).toEqual(LOOK);
        // The tree keeps the last own settings, another tree none; a person's key is never that entry.
        expect(loadGiftCardLook('t1', st)).toEqual(LOOK);
        expect(loadGiftCardLook('t2', st)).toBeNull();
        expect(loadGiftMemory('t1', '@cardLook', st)).toBeNull();
        // A package made with another choice keeps its own settings with the person, the tree's stay.
        const other = defaultGiftSettings([P('b')], LETTER);
        other.cardLook = { ...structuredClone(LOOK), density: 'compact' };
        saveGiftMemory('t1', 'b', { lastAt: 'y', settings: other, cutSize: 1 }, st);
        expect(loadGiftMemory('t1', 'b', st)!.settings.cards).toBe('detailed');
        expect(loadGiftCardLook('t1', st)).toEqual(LOOK);
    });

    it('old and damaged values: repaired as Settings repair theirs, "Custom…" without them is the default type', () => {
        // Before E551 an entry has no cardLook: as it was.
        const before = parseGiftMemory({ lastAt: 'x', settings: { cards: 'register' } }, [P('a')])!;
        expect(before.settings.cards).toBe('register');
        expect(before.settings.cardLook).toBeUndefined();
        const lost = parseGiftMemory({ lastAt: 'x', settings: { cards: 'custom', cardLook: 'broken' } }, [P('a')])!;
        expect(lost.settings.cards).toBe('detailed');
        const odd = parseGiftMemory({ lastAt: 'x', settings: { cards: 'custom', cardLook: {
            density: 'huge', fields: { on: ['birth', 'bogus'], style: 'fancy', widthCap: 999, years: 'yes' }, photo: { size: 'xl', shape: 'circle', show: false },
        } } }, [P('a')])!;
        expect(odd.settings.cards).toBe('custom');
        expect(odd.settings.cardLook).toEqual({
            density: 'normal',
            fields: { ...DEFAULT_CARD_FIELDS, on: ['birth'] },
            photo: { size: 'small', shape: 'circle', show: false, place: 'beside' },
            // An entry of before the spacing (1221): Normal.
            spacing: 'normal',
        });
        expect(parseGiftCardLook(null)).toBeNull();
        expect(parseGiftCardLook([1, 2])).toBeNull();
        const st = memStorage();
        st.setItem('strom.gift.t1', JSON.stringify({ '@cardLook': 7 }));
        expect(loadGiftCardLook('t1', st)).toBeNull();
        st.setItem('strom.gift.t1', '{nope');
        expect(loadGiftCardLook('t1', st)).toBeNull();
        expect(loadGiftCardLook('t1', null)).toBeNull();
    });

    it('the app of the package opens with them: the type, a Custom card\'s details, the photo and the spacing (1221)', () => {
        const tree = () => ({ density: 'register' as const, fields: normalizeCardFields(undefined) });
        const custom = giftCardView('custom', LOOK, tree);
        expect(custom).toEqual({ view: { cardDensity: 'custom', cardFields: LOOK.fields, treeSpacing: 'dense' }, cardPhoto: LOOK.photo });
        // A copy: the envelope never shares the guide's objects.
        expect(custom.view.cardFields).not.toBe(LOOK.fields);
        expect(custom.cardPhoto).not.toBe(LOOK.photo);
        // A preset type chosen there: the type alone with the photo.
        expect(giftCardView('custom', { ...LOOK, density: 'normal', spacing: 'normal' }, tree)).toEqual({ view: { cardDensity: 'normal', treeSpacing: 'normal' }, cardPhoto: LOOK.photo });
        // Without its settings: the default type, no photo.
        expect(giftCardView('custom', undefined, tree)).toEqual({ view: { cardDensity: 'detailed' } });
        // "As in the tree" and the types as before (no photo of their own): the look is not read.
        expect(giftCardView('tree', LOOK, tree)).toEqual({ view: { cardDensity: 'register' } });
        const own = normalizeCardFields({ on: ['death'] });
        expect(giftCardView('tree', LOOK, () => ({ density: 'custom', fields: own }))).toEqual({ view: { cardDensity: 'custom', cardFields: own } });
        expect(giftCardView('compact', LOOK, tree)).toEqual({ view: { cardDensity: 'compact' } });
    });

    it('the tree\'s last package "Custom…": a new recipient of the same tree starts on it, another tree or a later other choice on Detailed (1221)', () => {
        const st = memStorage();
        const start = (treeId: string, who: string) => giftGuideStart({
            treeId, mode: 'single', recipients: [P(who)], data: { persons: {}, partnerships: {} } as never, lang: 'en', signature: '',
            now: new Date('2026-12-21T12:00:00Z'), storage: st,
        });
        expect(start('t1', 'c').settings.cards).toBe('detailed');
        const s = defaultGiftSettings([P('a')], LETTER);
        s.cards = 'custom';
        s.cardLook = structuredClone(LOOK);
        saveGiftMemory('t1', 'a', { lastAt: 'x', settings: s, cutSize: 3 }, st);
        expect(loadGiftLastCustom('t1', st)).toEqual(LOOK);
        const next = start('t1', 'c').settings;
        expect(next.cards).toBe('custom');
        expect(next.cardLook).toEqual(LOOK);
        expect(start('t2', 'c').settings.cards).toBe('detailed');
        // A later package of the tree with another choice: Detailed again; the own settings stay for "Custom…".
        saveGiftMemory('t1', 'b', { lastAt: 'y', settings: defaultGiftSettings([P('b')], LETTER), cutSize: 1 }, st);
        expect(loadGiftLastCustom('t1', st)).toBeNull();
        expect(start('t1', 'c').settings.cards).toBe('detailed');
        expect(loadGiftCardLook('t1', st)).toEqual(LOOK);
        // A remembered recipient keeps their own choice.
        expect(start('t1', 'a').settings.cards).toBe('custom');
    });

    it('the recipient\'s app takes the spacing only when its reader never chose one (1221)', () => {
        expect(embeddedTreeSpacing({ cardDensity: 'normal', treeSpacing: 'dense' }, false)).toBe('dense');
        expect(embeddedTreeSpacing({ cardDensity: 'normal', treeSpacing: 'normal' }, false)).toBe('normal');
        expect(embeddedTreeSpacing({ cardDensity: 'normal', treeSpacing: 'dense' }, true)).toBeNull();
        expect(embeddedTreeSpacing({ cardDensity: 'normal' }, false)).toBeNull();
        expect(embeddedTreeSpacing({ treeSpacing: 'wide' }, false)).toBeNull();
        expect(embeddedTreeSpacing(undefined, false)).toBeNull();
    });
});

describe('"Also private pictures" in the memory (spec 145 T15)', () => {
    const start = (st: ReturnType<typeof memStorage>, treeId: string, who: string) => giftGuideStart({
        treeId, mode: 'single', recipients: [P(who)], data: { persons: {}, partnerships: {} } as never, lang: 'en', signature: '',
        now: new Date('2026-12-21T12:00:00Z'), storage: st,
    }).settings;
    const save = (st: ReturnType<typeof memStorage>, who: string, own: Partial<GiftSettings>) =>
        saveGiftMemory('t1', who, { lastAt: 'x', settings: { ...defaultGiftSettings([P(who)], LETTER), ...own }, cutSize: 1 }, st);

    it('off until someone switches it on; then kept for the recipient and the start of a new one of the same tree', () => {
        const st = memStorage();
        expect(start(st, 't1', 'a').privatePictures).toBeUndefined();
        save(st, 'a', {});
        expect(start(st, 't1', 'a').privatePictures).toBeUndefined();
        expect(start(st, 't1', 'b').privatePictures).toBeUndefined();
        save(st, 'a', { privatePictures: true });
        expect(start(st, 't1', 'a').privatePictures).toBe(true);
        expect(start(st, 't1', 'b').privatePictures).toBe(true);
        expect(start(st, 't2', 'b').privatePictures).toBeUndefined();
    });

    it('switched off again: a new recipient starts off, a remembered one keeps their own choice', () => {
        const st = memStorage();
        save(st, 'a', { privatePictures: true });
        save(st, 'b', { privatePictures: false });
        expect(start(st, 't1', 'c').privatePictures ?? false).toBe(false);
        expect(start(st, 't1', 'a').privatePictures).toBe(true);
        expect(start(st, 't1', 'b').privatePictures).toBe(false);
    });

    it('"Allow for additions from relatives" is on until switched off, then a new recipient starts as the last one', () => {
        const st = memStorage();
        expect(start(st, 't1', 'a').replies).toBeUndefined();
        save(st, 'a', { replies: false });
        expect(start(st, 't1', 'b').replies).toBe(false);
        save(st, 'b', { replies: true });
        expect(start(st, 't1', 'c').replies ?? true).toBe(true);
        expect(start(st, 't1', 'a').replies).toBe(false);
        expect(start(st, 't2', 'b').replies).toBeUndefined();
    });

    it('a damaged value is off', () => {
        const settings = { ...defaultGiftSettings([P('a')], LETTER), privatePictures: 'yes' };
        expect(parseGiftMemory({ lastAt: 'x', settings, cutSize: 1 }, [P('a')])!.settings.privatePictures).toBeUndefined();
    });

    it('every choice of the guide comes back from the memory (the lists with a highlight are chosen anew, spec 189 D2)', () => {
        const st = memStorage();
        const all: Required<GiftSettings> = {
            ...defaultGiftSettings([P('a')], LETTER), cards: 'custom', cardLook: parseGiftCardLook({ density: 'compact' })!, fileName: 'Gift.zip',
            houseLocations: false, privatePictures: true, houseStoriesLiving: true, researchImages: false, replies: false, reliability: false, alertLists: ['l1'],
        };
        save(st, 'a', all);
        const { alertLists: _lists, ...kept } = all;
        expect(loadGiftMemory('t1', 'a', st)!.settings).toEqual(kept);
    });
});
