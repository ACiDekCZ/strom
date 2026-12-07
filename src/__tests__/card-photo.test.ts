/**
 * The photo on the card (spec 096 §1–§4): the stored choice repaired to
 * small + circle, the Normal card's box per photo size against the CSS, its
 * text column and height, the cards of details' header and height with a
 * medium or large photo, and the default (or a view without a photo) laid
 * out exactly as before; no photo and the photo above the name (spec 176
 * K2): the stored choice, the boxes and headers of every card type, size,
 * shape and place, the CSS, the saved HTML tree's part. Widths come from a
 * made-up measure. Invented names.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
    normalizeCardPhoto, embeddedCardPhoto, CARD_PHOTO_SIZES, CARD_PHOTO_SHAPES, CARD_PHOTO_PLACES, customCardSize, CardLine,
} from '../card-fields.js';
import {
    MeasureTexts, normalCardHeight, normalCardHeights, normalCardTextWidth, normalCardNameRows,
    NORMAL_CARD_NAME_WIDTH, NORMAL_CARD_NAME_WIDTH_BARE,
    cardAvatarSize, cardHeadBlock, cardLinesTop, customCardHeight, customCardViewHeight, customCardMetrics, customCardRows,
    customCardSpouseLineY, CustomCardEntry, CARD_AVATAR_SIZE, avatarInitialsSize, CARD_PHOTO_ABOVE_GAP, CARD_NAME_ROW_HEIGHT,
    CARD_YEARS_ROW_HEIGHT,
} from '../card-width.js';
import { PersonId, AppSettings } from '../types.js';
import {
    CARD_SIZE, NORMAL_PHOTO_BOX, NORMAL_PHOTO_ABOVE_BOX, NORMAL_PHOTO_ABOVE_PAD, DEFAULT_LAYOUT_CONFIG, layoutConfigFor,
} from '../layout-config.js';
import { cardPhotoPart } from '../export.js';
import { SettingsManager } from '../settings.js';
import { runLayoutPipeline } from '../layout/pipeline/index.js';
import { loadFixture } from '../layout/__tests__/helpers/loadFixture.js';

let store: Map<string, string>;
beforeEach(() => {
    store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
    });
});
afterEach(() => vi.unstubAllGlobals());

/** 6px a character at the 12.5px name. */
const measure: MeasureTexts = (_kind, texts) => {
    const out = new Map<string, number>();
    for (const t of texts) out.set(t, Array.from(t).length * 6);
    return out;
};

describe('normalizeCardPhoto', () => {
    it('anything unknown is small and a circle', () => {
        const plain = { size: 'small', shape: 'circle', show: true, place: 'beside' };
        expect(normalizeCardPhoto(undefined)).toEqual(plain);
        expect(normalizeCardPhoto(null)).toEqual(plain);
        expect(normalizeCardPhoto('large')).toEqual(plain);
        expect(normalizeCardPhoto([])).toEqual(plain);
        expect(normalizeCardPhoto({ size: 'huge', shape: 'star' })).toEqual(plain);
        expect(normalizeCardPhoto({ size: 'large' })).toEqual({ ...plain, size: 'large' });
        expect(normalizeCardPhoto({ shape: 'rounded' })).toEqual({ ...plain, shape: 'rounded' });
    });

    it('keeps every known size and shape', () => {
        for (const size of CARD_PHOTO_SIZES) for (const shape of CARD_PHOTO_SHAPES) {
            expect(normalizeCardPhoto({ size, shape })).toEqual({ size, shape, show: true, place: 'beside' });
        }
    });

    it('is stored on this device, repaired, small + circle when absent', () => {
        const plain = { show: true, place: 'beside' };
        expect(SettingsManager.getCardPhoto()).toEqual({ size: 'small', shape: 'circle', ...plain });
        SettingsManager.setCardPhoto({ size: 'medium', shape: 'rounded' });
        expect(SettingsManager.getCardPhoto()).toEqual({ size: 'medium', shape: 'rounded', ...plain });
        expect(JSON.parse(store.get('strom-settings') ?? '{}').cardPhoto).toEqual({ size: 'medium', shape: 'rounded', ...plain });
        // A choice of one keeps the others (spec 176 K2); an unknown value is repaired.
        SettingsManager.setCardPhoto({ size: 'x' as never });
        expect(SettingsManager.getCardPhoto()).toEqual({ size: 'small', shape: 'rounded', ...plain });
    });
});

describe('the Normal card box per photo size', () => {
    afterEach(() => {
        SettingsManager.setCardPhoto({ size: 'small', shape: 'circle', show: true, place: 'beside' });
        SettingsManager.setCardDensity('normal');
    });

    it('small is the card as it always was', () => {
        expect(NORMAL_PHOTO_BOX.small).toEqual({ ...CARD_SIZE.normal, avatar: 34, padX: 9 });
    });

    it('a view without a photo keeps the small card whatever the choice (D3)', () => {
        SettingsManager.setCardDensity('normal');
        for (const size of CARD_PHOTO_SIZES) {
            SettingsManager.setCardPhoto({ size });
            expect(SettingsManager.getCardSize(false)).toEqual(CARD_SIZE.normal);
            expect(SettingsManager.getCardSize()).toEqual(CARD_SIZE.normal);
        }
    });

    it('a view with a photo: the chosen width, the base height 64 (large cards by their own height)', () => {
        SettingsManager.setCardDensity('normal');
        SettingsManager.setCardPhoto({ size: 'medium' });
        expect(SettingsManager.getCardSize(true)).toEqual({ cardWidth: 200, cardHeight: 64 });
        SettingsManager.setCardPhoto({ size: 'large' });
        expect(SettingsManager.getCardSize(true)).toEqual({ cardWidth: 236, cardHeight: 64 });
        SettingsManager.setCardPhoto({ size: 'small' });
        expect(SettingsManager.getCardSize(true)).toEqual(CARD_SIZE.normal);
        // The Compact card has no photo.
        SettingsManager.setCardPhoto({ size: 'large' });
        SettingsManager.setCardDensity('compact');
        expect(SettingsManager.getCardSize(true)).toEqual(CARD_SIZE.compact);
    });

    it('the text column beside the avatar (a photo or the initials) is 126px in every size (spec 103 K2.1)', () => {
        for (const size of CARD_PHOTO_SIZES) expect(normalCardTextWidth(size, true)).toBe(NORMAL_CARD_NAME_WIDTH);
        expect(normalCardTextWidth('small', false)).toBe(NORMAL_CARD_NAME_WIDTH_BARE);
        expect(normalCardTextWidth('medium', false)).toBe(180);
        expect(normalCardTextWidth('large', false)).toBe(216);
    });

    it('the initials take a size in proportion to the avatar: 12 / 11px as before in the small one', () => {
        expect(avatarInitialsSize(NORMAL_PHOTO_BOX.small.avatar)).toBe(12);
        expect(avatarInitialsSize(cardAvatarSize('small'))).toBe(11);
        expect(avatarInitialsSize(NORMAL_PHOTO_BOX.medium.avatar)).toBe(17);
        expect(avatarInitialsSize(NORMAL_PHOTO_BOX.large.avatar)).toBe(29);
        expect(avatarInitialsSize(cardAvatarSize('medium'))).toBe(16);
        expect(avatarInitialsSize(cardAvatarSize('large'))).toBe(26);
    });

    it('matches the CSS (index.html body[data-card-photo])', () => {
        const html = readFileSync(join(process.cwd(), 'index.html'), 'utf-8');
        /** The declarations of the rule whose selector list starts with `selector`. */
        const rule = (selector: string): string => {
            const at = html.indexOf(selector);
            expect(at, selector).toBeGreaterThan(-1);
            const open = html.indexOf('{', at);
            return html.slice(open + 1, html.indexOf('}', open));
        };
        const px = (decls: string, prop: string): number | undefined => {
            const m = new RegExp(`(?:^|[;\\s])${prop}:\\s*([0-9.]+)px`).exec(decls);
            return m ? Number(m[1]) : undefined;
        };
        const pad = (decls: string): number | undefined => {
            const m = /padding:\s*0\s+([0-9.]+)px/.exec(decls);
            return m ? Number(m[1]) : undefined;
        };
        const base = rule('        .person-card {\n');
        expect(px(base, 'width')).toBe(NORMAL_PHOTO_BOX.small.cardWidth);
        expect(px(base, 'height')).toBe(NORMAL_PHOTO_BOX.small.cardHeight);
        expect(pad(base)).toBe(NORMAL_PHOTO_BOX.small.padX);
        expect(px(rule('        .card-avatar {\n'), 'width')).toBe(NORMAL_PHOTO_BOX.small.avatar);
        for (const size of ['medium', 'large'] as const) {
            const box = NORMAL_PHOTO_BOX[size];
            const view = `body[data-card-photo="${size}"]:not([data-card-fields]) #tree-canvas .person-card`;
            expect(px(rule(`${view},`), 'width')).toBe(box.cardWidth);
            // Every card with an avatar, a photo or the initials (spec 103 K2.1).
            const withAvatar = rule(`${view}.has-avatar,`);
            expect(pad(withAvatar)).toBe(box.padX);
            if (size === 'large') expect(px(withAvatar, 'height')).toBe(box.cardHeight);
            expect(pad(rule(`${view}.has-avatar.focused {`))).toBe(box.padX - 1);
            const avatar = rule(`${view}.has-avatar .card-avatar,`);
            expect(px(avatar, 'width')).toBe(box.avatar);
            expect(px(avatar, 'height')).toBe(box.avatar);
            const initials = rule(`body[data-card-photo="${size}"]:not([data-card-fields]) #tree-canvas .has-avatar .avatar-initials {`);
            expect(px(initials, 'font-size')).toBe(avatarInitialsSize(box.avatar));
            const fieldInitials = rule(`body[data-card-fields][data-card-photo="${size}"] #tree-canvas .has-avatar .avatar-initials {`);
            expect(px(fieldInitials, 'font-size')).toBe(avatarInitialsSize(cardAvatarSize(size)));
            // The column: the box less the border, the padding, the photo and the 8px gap.
            expect(box.cardWidth - 2 - 2 * box.padX - box.avatar - 8).toBe(NORMAL_CARD_NAME_WIDTH);
        }
    });
});

describe('the Normal card height with a photo', () => {
    it('small and medium: as before; large: 96 up to four rows of the name, then taller', () => {
        for (let rows = 1; rows <= 7; rows++) {
            expect(normalCardHeight(rows, 'small')).toBe(normalCardHeight(rows));
            expect(normalCardHeight(rows, 'medium')).toBe(normalCardHeight(rows));
        }
        expect(normalCardHeight(2)).toBe(64);
        expect(normalCardHeight(3)).toBe(79);
        for (let rows = 1; rows <= 4; rows++) expect(normalCardHeight(rows, 'large')).toBe(96);
        expect(normalCardHeight(5, 'large')).toBe(110);
        expect(normalCardHeight(6, 'large')).toBe(15 + Math.ceil(6 * 14.375) + 14 + 9);
    });

    it('a large photo makes its card 96px with a short name; cards without one stay 64', () => {
        const heights = normalCardHeights(new Map([
            ['photo', { given: 'Florimund', surname: 'Pfefferkorn', avatar: true, textWidth: 126, photo: 'large' as const }],
            ['plain', { given: 'Florimund', surname: 'Pfefferkorn', avatar: true, textWidth: 174 }],
        ]), measure);
        expect(heights).toEqual(new Map([['photo', 96]]));
        // A medium photo changes no height.
        expect(normalCardHeights(new Map([
            ['photo', { given: 'Florimund', surname: 'Pfefferkorn', avatar: true, textWidth: 126, photo: 'medium' as const }],
        ]), measure)).toBeNull();
    });

    it('a name wraps at the column it is given (the wider column of a card without a photo)', () => {
        // 23 characters: 138px, wider than 126, narrower than 174.
        const given = 'Bonifatius Zebulonius Q';
        const at = (textWidth?: number) =>
            normalCardNameRows([{ given, surname: 'Pfefferkorn', avatar: true, ...(textWidth ? { textWidth } : {}) }], measure)[0].given.length;
        expect(at()).toBe(2);
        expect(at(126)).toBe(2);
        expect(at(174)).toBe(1);
    });
});

describe('the default photo lays the tree out as before', () => {
    const data = loadFixture('comprehensive');
    const focusIds = (Object.keys(data.persons) as PersonId[]).slice(0, 6);
    const layout = (config: typeof DEFAULT_LAYOUT_CONFIG, focusPersonId: PersonId) => {
        const result = runLayoutPipeline({
            data, focusPersonId, config, ancestorDepth: 3, descendantDepth: 3,
            includeSpouseAncestors: true, includeParentSiblings: true, includeParentSiblingDescendants: true,
            displayPolicy: { mode: 'standard', autoExpand: true },
        });
        return [...result.positions].map(([id, p]) => `${id}:${p.x},${p.y}`).sort();
    };

    afterEach(() => SettingsManager.setCardPhoto({ size: 'small', shape: 'circle', show: true, place: 'beside' }));

    it('small, or no photo in the view: the positions are those of the 188 × 64 card', () => {
        SettingsManager.setCardDensity('normal');
        for (const focus of focusIds) {
            const before = layout(DEFAULT_LAYOUT_CONFIG, focus);
            for (const size of CARD_PHOTO_SIZES) {
                SettingsManager.setCardPhoto({ size, shape: 'rounded' });
                expect(layout({ ...layoutConfigFor('normal'), ...SettingsManager.getCardSize(false) }, focus)).toEqual(before);
            }
            SettingsManager.setCardPhoto({ size: 'small' });
            expect(layout({ ...layoutConfigFor('normal'), ...SettingsManager.getCardSize(true) }, focus)).toEqual(before);
        }
    });
});

describe('the cards of details with a photo (§3)', () => {
    /** A line of a detail with a date and a place. */
    const line = (place: string): CardLine => ({
        key: 'birth', mark: '*', text: `1888 ${place}`, date: '1888', rest: place, more: '', wide: false, place, cause: '',
        label: 'Born', dateLong: false,
    } as unknown as CardLine);

    it('the avatar: 30 (none, small), 44 medium, 72 large', () => {
        expect(cardAvatarSize(null)).toBe(CARD_AVATAR_SIZE);
        expect(cardAvatarSize(undefined)).toBe(30);
        expect(cardAvatarSize('small')).toBe(30);
        expect(cardAvatarSize('medium')).toBe(44);
        expect(cardAvatarSize('large')).toBe(72);
    });

    it('the header: at least the avatar; the years and three rows of the name fit beside the large photo', () => {
        // The default avatar: as before.
        expect(cardHeadBlock(1, false)).toBe(30);
        expect(cardHeadBlock(1, true)).toBe(33);
        expect(cardHeadBlock(2, true)).toBe(52);
        expect(cardHeadBlock(1, true, true)).toBe(47);
        expect(cardHeadBlock(1, false, false, 30)).toBe(30);
        // Medium: the years fit (33 < 44); two rows and the years do not (52).
        expect(cardHeadBlock(1, false, false, 44)).toBe(44);
        expect(cardHeadBlock(1, true, false, 44)).toBe(44);
        expect(cardHeadBlock(2, true, false, 44)).toBe(52);
        // Large: three rows (57) and the years (71) beside 72; four rows grow it.
        expect(cardHeadBlock(1, true, true, 72)).toBe(72);
        expect(cardHeadBlock(3, true, false, 72)).toBe(72);
        expect(cardHeadBlock(4, false, false, 72)).toBe(76);
        expect(cardLinesTop(cardHeadBlock(1, false, false, 44))).toBe(60);
        expect(cardLinesTop(cardHeadBlock(1, false, false, 72))).toBe(88);
    });

    it('the height "equal", one row a detail: 70 + 17n medium, 98 + 17n large (87 / 155 / 115 / 183)', () => {
        expect(customCardSize(1, false, 'medium').cardHeight).toBe(87);
        expect(customCardSize(5, false, 'medium').cardHeight).toBe(155);
        expect(customCardSize(1, false, 'large').cardHeight).toBe(115);
        expect(customCardSize(5, false, 'large').cardHeight).toBe(183);
        // The years fit beside the photo: no taller header.
        expect(customCardSize(5, true, 'medium').cardHeight).toBe(155);
        expect(customCardSize(5, true, 'large').cardHeight).toBe(183);
        // Small, and the default: as before.
        expect(customCardSize(1).cardHeight).toBe(73);
        expect(customCardSize(5).cardHeight).toBe(141);
        expect(customCardSize(5, true).cardHeight).toBe(144);
        expect(customCardSize(5, true, 'small')).toEqual(customCardSize(5, true));
        // The view's one height from the header (customCardViewHeight) agrees.
        for (const [photo, avatar] of [['small', 30], ['medium', 44], ['large', 72]] as const) {
            for (const n of [0, 1, 5]) {
                for (const years of [false, true]) {
                    expect(customCardViewHeight(n, 1, [], years, false, avatar)).toBe(customCardSize(n, years, photo).cardHeight);
                }
            }
        }
        expect(customCardViewHeight(5, 1, [], false, false)).toBe(141);
    });

    it('a card with a photo: a narrower name, a taller header; one without keeps its own (Narrow and Wide)', () => {
        const entry = (photo?: 'medium' | 'large'): CustomCardEntry => ({
            name: 'Abcdefgh Ijklmnopqrs Tuvwxyz', avatar: true, lines: [line('Lhota'), line('Ves')], years: '1850 – 1920',
            ...(photo ? { photo } : {}),
        });
        for (const cap of [240, 400]) {
            const list = [entry('large'), entry()];
            const metrics = customCardMetrics(list, measure, cap, 0);
            // 28 characters × 6 = 168 + 72 + 8 = 248 + 26: the card at its cap (the cap does not change).
            expect(metrics.cardWidth).toBe(cap === 240 ? 240 : 276);
            const { heads, heights, rows } = customCardRows(list, metrics, measure, 0, 'marks', 2);
            const counts = (i: number) => list[i].lines.map(l => rows.get(l as CardLine)!.rows.length);
            // The lines across the card's whole width: the same rows on either card.
            expect(counts(0)).toEqual(counts(1));
            expect(counts(0)).toEqual([1, 1]);
            const room = metrics.cardWidth - 26;
            // The name's column: the room less the avatar and the 8px gap.
            const rowsAt = (w: number) => Math.ceil(168 / w) > 1;
            expect(heads[0].name.length > 1).toBe(rowsAt(room - 80));
            expect(heads[0].block).toBe(Math.max(72, cardHeadBlock(heads[0].name.length, true)));
            expect(heads[1].block).toBe(cardHeadBlock(heads[1].name.length, true));
            // Two lines of one row each: 10 + header + 6 + 2 × 17 + 3 + 10.
            expect(heights[0]).toBe(customCardHeight([1, 1], heads[0].block));
            expect(heights[0]).toBe(10 + 72 + 6 + 34 + 3 + 10);
            expect(heights[1]).toBe(customCardHeight([1, 1], heads[1].block));
        }
        // Without the photo the entries measure as before.
        const plain = customCardMetrics([entry()], measure, 400, 0);
        expect(plain.cardWidth).toBe(Math.ceil((168 + 30 + 8 + 26) / 4) * 4);
    });

    it('the partner line stays by the name (25 / 26.5px), as on a card without a photo', () => {
        expect(customCardSpouseLineY(2)).toBe(25);
        expect(customCardSpouseLineY(2, true)).toBe(26.5);
        expect(customCardSpouseLineY(1, false, 'content')).toBe(25);
        expect(customCardSpouseLineY(1)).toBeUndefined();
    });

    it('matches the CSS (index.html body[data-card-fields][data-card-photo])', () => {
        const html = readFileSync(join(process.cwd(), 'index.html'), 'utf-8');
        for (const size of ['medium', 'large'] as const) {
            const sel = `body[data-card-fields][data-card-photo="${size}"] #tree-canvas .person-card.has-avatar .card-avatar,`;
            const at = html.indexOf(sel);
            expect(at, sel).toBeGreaterThan(-1);
            const decls = html.slice(html.indexOf('{', at) + 1, html.indexOf('}', at));
            expect(decls).toContain(`width: ${cardAvatarSize(size)}px`);
            expect(decls).toContain(`height: ${cardAvatarSize(size)}px`);
            const head = `body[data-card-fields][data-card-photo="${size}"] #tree-canvas .person-card.has-avatar .card-head,`;
            const h = html.indexOf(head);
            expect(h, head).toBeGreaterThan(-1);
            expect(html.slice(html.indexOf('{', h) + 1, html.indexOf('}', h))).toContain(`min-height: ${cardAvatarSize(size)}px`);
        }
    });
});

describe('no photo and the photo above the name (spec 176 K2)', () => {
    const DEFAULT = { size: 'small', shape: 'circle', show: true, place: 'beside' } as const;
    /** The settings as stored on a device (`stored`), read again. */
    const fresh = (stored: Record<string, unknown>): void => {
        const internals = SettingsManager as unknown as { load(): void; settings: AppSettings };
        internals.settings = { theme: 'system', language: 'system', encryption: false, auditLog: false };
        store.set('strom-settings', JSON.stringify(stored));
        internals.load();
    };
    afterEach(() => {
        SettingsManager.setCardPhoto(DEFAULT);
        SettingsManager.setCardDensity('normal');
    });

    it('normalizeCardPhoto: a stored choice without show and place (an older version) is shown, beside the name', () => {
        expect(normalizeCardPhoto({ size: 'large', shape: 'rounded' })).toEqual({ size: 'large', shape: 'rounded', show: true, place: 'beside' });
        expect(normalizeCardPhoto({ show: false })).toEqual({ ...DEFAULT, show: false });
        expect(normalizeCardPhoto({ place: 'above' })).toEqual({ ...DEFAULT, place: 'above' });
        // Only false hides it, only 'above' moves it.
        for (const show of [true, undefined, null, 0, 'false', 'no']) expect(normalizeCardPhoto({ show }).show).toBe(true);
        for (const place of ['beside', undefined, 'top', 'below', 1]) expect(normalizeCardPhoto({ place }).place).toBe('beside');
        for (const size of CARD_PHOTO_SIZES) for (const shape of CARD_PHOTO_SHAPES) for (const place of CARD_PHOTO_PLACES) {
            for (const show of [true, false]) expect(normalizeCardPhoto({ size, shape, show, place })).toEqual({ size, shape, show, place });
        }
    });

    it('the settings: an older stored choice reads as before; a choice of one keeps the others', () => {
        fresh({ cardPhoto: { size: 'medium', shape: 'rounded' } });
        expect(SettingsManager.hasCardPhoto()).toBe(true);
        expect(SettingsManager.getCardPhoto()).toEqual({ size: 'medium', shape: 'rounded', show: true, place: 'beside' });
        SettingsManager.setCardPhoto({ show: false });
        expect(SettingsManager.getCardPhoto()).toEqual({ size: 'medium', shape: 'rounded', show: false, place: 'beside' });
        SettingsManager.setCardPhoto({ shape: 'circle', size: 'large', place: 'above' });
        expect(SettingsManager.getCardPhoto()).toEqual({ size: 'large', shape: 'circle', show: false, place: 'above' });
        SettingsManager.setCardPhoto({ show: true });
        expect(SettingsManager.getCardPhoto()).toEqual({ size: 'large', shape: 'circle', show: true, place: 'above' });
        expect(SettingsManager.hasCardPhoto()).toBe(true);
    });

    it('the saved HTML tree: carries the author\'s choice (cardPhotoPart), taken only when the reader never chose (embeddedCardPhoto)', () => {
        expect(embeddedCardPhoto({ show: false, place: 'above' }, false)).toEqual({ ...DEFAULT, show: false, place: 'above' });
        expect(embeddedCardPhoto({ size: 'huge' }, false)).toEqual(DEFAULT);
        expect(embeddedCardPhoto({ show: false }, true)).toBeNull();
        for (const raw of [undefined, null, 'above', 3]) expect(embeddedCardPhoto(raw, false)).toBeNull();
        SettingsManager.setCardPhoto({ size: 'medium', show: false, place: 'above' });
        expect(cardPhotoPart()).toEqual({ cardPhoto: { size: 'medium', shape: 'circle', show: false, place: 'above' } });
        // Read back, the same choice.
        expect(embeddedCardPhoto(cardPhotoPart().cardPhoto, false)).toEqual(SettingsManager.getCardPhoto());
    });

    it('the saved HTML tree: no choice made, no part (the reader\'s own drawing)', () => {
        fresh({});
        expect(SettingsManager.hasCardPhoto()).toBe(false);
        expect(SettingsManager.getCardPhoto()).toEqual(DEFAULT);
        expect(cardPhotoPart()).toEqual({});
    });

    it('the Normal card: 150 wide above the name, the avatar + 72 tall; no photo the card as without one', () => {
        expect(NORMAL_PHOTO_ABOVE_BOX.small).toEqual({ cardWidth: 150, cardHeight: 106, avatar: 34, padX: 9 });
        expect(NORMAL_PHOTO_ABOVE_BOX.medium.cardHeight).toBe(120);
        expect(NORMAL_PHOTO_ABOVE_BOX.large.cardHeight).toBe(152);
        const { top, gap, bottom } = NORMAL_PHOTO_ABOVE_PAD;
        expect(gap).toBe(CARD_PHOTO_ABOVE_GAP);
        for (const size of CARD_PHOTO_SIZES) {
            const up = NORMAL_PHOTO_ABOVE_BOX[size];
            // The same avatar as beside the name; the 64px card's text band (43px) under it.
            expect(up.avatar).toBe(NORMAL_PHOTO_BOX[size].avatar);
            expect(up.cardHeight).toBe(top + up.avatar + gap + 43 + bottom);
            expect(up.cardWidth).toBeLessThan(NORMAL_PHOTO_BOX[size].cardWidth);
        }
        SettingsManager.setCardDensity('normal');
        for (const size of CARD_PHOTO_SIZES) for (const shape of CARD_PHOTO_SHAPES) {
            SettingsManager.setCardPhoto({ size, shape, show: true, place: 'above' });
            expect(SettingsManager.getCardSize(true)).toEqual({ cardWidth: 150, cardHeight: NORMAL_PHOTO_ABOVE_BOX[size].cardHeight });
            // Nobody drawn has an avatar (D3): the card as it always was.
            expect(SettingsManager.getCardSize(false)).toEqual(CARD_SIZE.normal);
            // No photo: the 188 × 64 card, whatever the size and place.
            for (const place of CARD_PHOTO_PLACES) {
                SettingsManager.setCardPhoto({ size, shape, show: false, place });
                expect(SettingsManager.getCardSize(true)).toEqual(CARD_SIZE.normal);
            }
        }
        // The Compact card has no photo.
        SettingsManager.setCardPhoto({ size: 'large', show: true, place: 'above' });
        SettingsManager.setCardDensity('compact');
        expect(SettingsManager.getCardSize(true)).toEqual(CARD_SIZE.compact);
    });

    it('the Normal card\'s text column above the name: the narrower card\'s whole width (130px) in every size', () => {
        for (const size of CARD_PHOTO_SIZES) {
            expect(normalCardTextWidth(size, true, true)).toBe(130);
            expect(normalCardTextWidth(size, false, true)).toBe(130);
            // Beside the name as before.
            expect(normalCardTextWidth(size, true, false)).toBe(NORMAL_CARD_NAME_WIDTH);
        }
    });

    it('the Normal card\'s height above the name: the box up to two rows of the name, then 14.375px a row taller', () => {
        for (const size of CARD_PHOTO_SIZES) {
            const base = NORMAL_PHOTO_ABOVE_BOX[size].cardHeight;
            expect(normalCardHeight(1, undefined, size)).toBe(base);
            expect(normalCardHeight(2, undefined, size)).toBe(base);
            expect(normalCardHeight(3, undefined, size)).toBe(base + 15);
            expect(normalCardHeight(4, undefined, size)).toBe(base + 29);
            // The photo beside the name does not count above it.
            expect(normalCardHeight(2, 'large', size)).toBe(base);
        }
        // A view's heights: a short name none (the box's), a long name its own.
        const heights = normalCardHeights(new Map([
            ['short', { given: 'Kasimir', surname: 'Pfefferkorn', avatar: true, textWidth: 130, above: 'medium' as const }],
            ['long', { given: 'Pankratius Fridolin Zebulonius Q', surname: 'Pfefferkorn', avatar: true, textWidth: 130, above: 'medium' as const }],
        ]), measure);
        expect(heights?.has('short')).toBe(false);
        expect(heights?.get('long')).toBe(normalCardHeight(3, undefined, 'medium'));
    });

    it('the header of the cards of details above the name: the avatar, 4px, then the name\'s rows, the birth surname and the years', () => {
        for (const size of CARD_PHOTO_SIZES) {
            const avatar = cardAvatarSize(size);
            for (const rows of [1, 2, 3]) for (const years of [false, true]) for (const birth of [false, true]) {
                const text = CARD_NAME_ROW_HEIGHT * rows + (birth ? 14 : 0) + (years ? CARD_YEARS_ROW_HEIGHT : 0);
                expect(cardHeadBlock(rows, years, birth, avatar, true)).toBe(avatar + CARD_PHOTO_ABOVE_GAP + text);
                // Beside the name unchanged.
                expect(cardHeadBlock(rows, years, birth, avatar, false)).toBe(Math.max(avatar, text));
            }
        }
    });

    it('the cards of details\' height "equal" above the name (customCardSize) agrees with the view\'s (customCardViewHeight)', () => {
        const head = { small: 30, medium: 44, large: 72 } as const;
        for (const size of CARD_PHOTO_SIZES) for (const n of [0, 1, 3, 5]) for (const years of [false, true]) {
            const above = customCardSize(n, years, size, true);
            expect(above.cardWidth).toBe(200);
            expect(above.cardHeight).toBe(20 + head[size] + CARD_PHOTO_ABOVE_GAP + 19 + (years ? 14 : 0) + 6 + 17 * n);
            expect(customCardViewHeight(n, 1, [], years, false, head[size], true)).toBe(above.cardHeight);
            // Taller than beside the name, by the name's row and the gap at least.
            expect(above.cardHeight).toBeGreaterThan(customCardSize(n, years, size).cardHeight);
        }
        // Without `above` as before.
        expect(customCardSize(5, true, 'large', false)).toEqual(customCardSize(5, true, 'large'));
    });

    it('the cards of details measured above the name: the name in the whole room, no avatar beside it; no photo: as a placeholder', () => {
        const name = 'Abcdefgh Ijklmnopqrs Tuvwxyz';
        const entry = (over: Partial<CustomCardEntry>): CustomCardEntry => ({ name, avatar: true, lines: [], years: '1850 – 1920', ...over });
        for (const photo of [undefined, 'medium', 'large'] as const) {
            const above = entry({ above: true, ...(photo ? { photo } : {}) });
            const beside = entry(photo ? { photo } : {});
            const metricsAbove = customCardMetrics([above], measure, 400, 0);
            const metricsBeside = customCardMetrics([beside], measure, 400, 0);
            // The avatar takes no width beside the name: the card no wider than beside it.
            expect(metricsAbove.cardWidth).toBeLessThanOrEqual(metricsBeside.cardWidth);
            const { heads } = customCardRows([above], metricsAbove, measure, 0, 'marks', 2);
            expect(heads[0].block).toBe(cardHeadBlock(heads[0].name.length, true, false, cardAvatarSize(photo), true));
        }
        // No avatar (no photo on the card): the header of a card without one.
        const bare = entry({ avatar: false, above: true });
        const metrics = customCardMetrics([bare], measure, 400, 0);
        const { heads } = customCardRows([bare], metrics, measure, 0, 'marks', 2);
        expect(heads[0].block).toBe(cardHeadBlock(heads[0].name.length, true));
    });

    it('the cards of details\' size from the settings: above the name taller, no photo as small without a photo', () => {
        for (const density of ['detailed', 'register'] as const) {
            SettingsManager.setCardDensity(density);
            for (const size of CARD_PHOTO_SIZES) {
                SettingsManager.setCardPhoto({ size, show: true, place: 'beside' });
                const beside = SettingsManager.getCardSize(true);
                SettingsManager.setCardPhoto({ place: 'above' });
                const above = SettingsManager.getCardSize(true);
                expect(above.cardWidth).toBe(beside.cardWidth);
                expect(above.cardHeight).toBeGreaterThan(beside.cardHeight);
                SettingsManager.setCardPhoto({ show: false });
                expect(SettingsManager.getCardSize(true)).toEqual(SettingsManager.getCardSize(false));
                SettingsManager.setCardPhoto({ show: false, place: 'beside', size: 'small' });
                expect(SettingsManager.getCardSize(true)).toEqual(SettingsManager.getCardSize(false));
            }
        }
    });

    it('matches the CSS (index.html body[data-card-photo-place="above"])', () => {
        const html = readFileSync(join(process.cwd(), 'index.html'), 'utf-8');
        const rule = (selector: string): string => {
            const at = html.indexOf(selector);
            expect(at, selector).toBeGreaterThan(-1);
            const open = html.indexOf('{', at);
            return html.slice(open + 1, html.indexOf('}', open));
        };
        const px = (decls: string, prop: string): number | undefined => {
            const m = new RegExp(`(?:^|[;\\s])${prop}:\\s*([0-9.]+)px`).exec(decls);
            return m ? Number(m[1]) : undefined;
        };
        const view = 'body[data-card-photo-place="above"]:not([data-card-fields]):not([data-card-density="compact"]) #tree-canvas .person-card';
        const base = rule(`${view},`);
        expect(px(base, 'width')).toBe(NORMAL_PHOTO_ABOVE_BOX.small.cardWidth);
        expect(px(base, 'height')).toBe(NORMAL_PHOTO_ABOVE_BOX.small.cardHeight);
        expect(px(base, 'gap')).toBe(NORMAL_PHOTO_ABOVE_PAD.gap);
        const { top, bottom } = NORMAL_PHOTO_ABOVE_PAD;
        expect(base).toContain(`padding: ${top}px ${NORMAL_PHOTO_ABOVE_BOX.small.padX}px ${bottom}px`);
        // The focus border's 1px a side less.
        expect(rule(`${view}.focused {`)).toContain(`padding: ${top - 1}px ${NORMAL_PHOTO_ABOVE_BOX.small.padX - 1}px ${bottom - 1}px`);
        for (const size of ['medium', 'large'] as const) {
            const sel = `body[data-card-photo-place="above"][data-card-photo="${size}"]:not([data-card-fields]):not([data-card-density="compact"]) #tree-canvas .person-card,`;
            expect(px(rule(sel), 'height')).toBe(NORMAL_PHOTO_ABOVE_BOX[size].cardHeight);
        }
        // The cards of details: the 4px between the avatar and the name, 19px rows of the name (cardHeadBlock).
        const head = rule('body[data-card-fields][data-card-photo-place="above"] #tree-canvas .person-card.has-avatar .card-head,');
        expect(px(head, 'gap')).toBe(CARD_PHOTO_ABOVE_GAP);
        expect(px(rule('body[data-card-fields][data-card-photo-place="above"] #tree-canvas .person-card.has-avatar .card-head-text .name-text,'),
            'line-height')).toBe(CARD_NAME_ROW_HEIGHT);
    });
});
