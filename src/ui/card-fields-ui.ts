/**
 * Settings → Person card: the row of card types (a tile with a small sample
 * card each, a radio group), the sentence on the chosen type with "Edit as
 * Custom" for the preset types, the preview card (one for the type and the
 * signals) and, for the "Custom" type, the list of details its lines show
 * (src/card-fields.ts). A row per detail: a checkbox, the mark and the name,
 * small toggles for what the line adds (place, cause, the baptism or burial
 * standing in) and arrows to reorder — no dragging, eight rows is few enough.
 * Any number of them can be on ("Turn all on" ticks every one). Under it,
 * "Card appearance": how the card is drawn (the line style, the detail
 * length, the width, the years under the name). Between the row of types
 * and the preview, "Photo on the card": shown or not, its size, shape and
 * place, beside or above the name (spec 096 §1, spec 176 K2).
 */

import { TreeRenderer } from '../renderer.js';
import { SettingsManager, CardSignals } from '../settings.js';
import { strings } from '../strings.js';
import {
    CardDensity, CardPhotoPlace, CardPhotoShape, CardPhotoSize, Person, PersonId, Partnership, PartnershipId, StromData,
} from '../types.js';
import { CARD_SIZE, NORMAL_PHOTO_BOX, NORMAL_PHOTO_ABOVE_BOX } from '../layout-config.js';
import { ActionSignal, ACTION_GLYPH, storyFoldHtml } from '../card-signals.js';
import { statusMarkHtml } from './fact-status.js';
import {
    CardFieldKey, CardFieldSettings, CardHeightMode, CardLineStyle, CardValueLines, CardWidthCap, CARD_FIELD_KEYS,
    CARD_HEIGHT_MODES, CARD_LINE_STYLES, CARD_MARKS, CARD_VALUE_LINES, CARD_WIDTH_CAPS, PLACE_KEYS, cardLines,
    cardLineHtml, cardYears, cardDateReferences, isFieldCardDensity, CARD_DENSITIES, CardPresetKey, cardTypeForKey,
    customCardSize, effectiveCardFields, matchCardPreset, presetAsCustom, CARD_PHOTO_SIZES, CARD_PHOTO_SHAPES, CARD_PHOTO_PLACES, CardPhoto,
} from '../card-fields.js';
import { CardHead, cardNameMaxRows, customCardMetrics, customCardRows, measureCardTexts } from '../card-width.js';
import { uiModule } from './module.js';

const esc = (text: string): string => text.replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The name of a row: the event types, the couple's two from the relationships panel, the age. */
function fieldLabel(key: CardFieldKey): string {
    if (key === 'marriage') return strings.fields.marriageRow;
    if (key === 'divorce') return strings.fields.divorceRow;
    if (key === 'age') return strings.fields.ageRow;
    return strings.events.types[key];
}

/** The sample's name in the UI language. */
function sampleName(): string {
    return `${strings.cardDensity.sampleFirstName} ${strings.cardDensity.sampleLastName}`;
}

/** The sample's initials for its avatar. */
function sampleInitials(): string {
    return `${strings.cardDensity.sampleFirstName.charAt(0)}${strings.cardDensity.sampleLastName.charAt(0)}`;
}

/** A made-up person for the preview: a miller who died of consumption, married once. */
function samplePerson(): { person: Person; data: StromData } {
    const jan = 'sample_jan' as PersonId;
    const marie = 'sample_marie' as PersonId;
    const union = 'sample_union' as PartnershipId;
    // Names and places in the UI language (a Czech sample read odd in English).
    const d = strings.cardDensity;
    const place = d.samplePlace;
    const person: Person = {
        id: jan, firstName: d.sampleFirstName, lastName: d.sampleLastName, gender: 'male', isPlaceholder: false,
        birthDate: '1862', birthPlace: place,
        deathDate: '1919-03-12', deathPlace: place, deathCause: d.sampleCause,
        partnerships: [union], parentIds: [], childIds: [],
        events: [
            { id: 'e1', type: 'baptism', date: '1862-03-02', place },
            { id: 'e2', type: 'burial', date: '1919-03-15', place },
            { id: 'e3', type: 'occupation', note: d.sampleOccupation },
        ],
    };
    const partnership: Partnership = {
        id: union, person1Id: jan, person2Id: marie, childIds: [], status: 'married',
        startDate: '1888-02-14', startPlace: d.sampleMarriagePlace,
    };
    return { person, data: { persons: { [jan]: person }, partnerships: { [union]: partnership } } };
}

/** The width choice's words. */
const WIDTH_LABEL: Record<CardWidthCap, () => string> = {
    240: () => strings.cardDensity.widthNarrow,
    320: () => strings.cardDensity.widthMedium,
    400: () => strings.cardDensity.widthWide,
};

/** The card height choice's words: one height for the view, or each card by its content. */
const HEIGHT_LABEL: Record<CardHeightMode, () => string> = {
    view: () => strings.cardDensity.heightSame,
    content: () => strings.cardDensity.heightContent,
};

/** The line style choice's words. */
const STYLE_LABEL: Record<CardLineStyle, () => string> = {
    marks: () => strings.cardDensity.styleMarks,
    labels: () => strings.cardDensity.styleLabels,
};

/** The detail length choice's words. */
const LINES_LABEL: Record<CardValueLines, () => string> = {
    1: () => strings.cardDensity.lines1,
    2: () => strings.cardDensity.lines2,
    0: () => strings.cardDensity.linesAll,
};

/**
 * The sample card of the preview: its header and lines, their rows at the
 * drawn view's width (wrapped as the canvas wraps them) and its height — the
 * view's one-row height, or the sample's own when its details wrap or the
 * height is "by content".
 */
function samplePreview(density: CardPresetKey | 'custom', stored: CardFieldSettings, viewWidth: number | undefined,
    photo: CardPhotoSize = 'small', shown = true, above = false): {
    html: string; head: CardHead; wrapped: boolean; width: number; height: number; dateColumn: number; labelColumn: number;
} {
    // The card type's own lines (Detailed, Register), Custom's stored ones.
    const fields = effectiveCardFields(density, stored) ?? stored;
    const { person, data } = samplePerson();
    const lines = cardLines(person, data, fields);
    const years = fields.years ? cardYears(person, true) : '';
    // A medium or large photo: the header's avatar of that size (spec 096 §3); above the name
    // on its own row (spec 176 K2.2); no photo: no avatar (K2.1).
    const entry = { name: sampleName(), avatar: shown, lines, ...(years ? { years } : {}),
        ...(shown && photo !== 'small' ? { photo } : {}), ...(shown && above ? { above: true } : {}) };
    // The view's card width; the date (or label) column of the sample's own lines.
    const own = customCardMetrics([entry], measureCardTexts, fields.widthCap, fields.lines, fields.style,
        cardDateReferences(fields.fullDate));
    const metrics = { ...own, cardWidth: viewWidth ?? own.cardWidth };
    const { rows, heights, heads } = customCardRows([entry], metrics, measureCardTexts, fields.lines, fields.style, cardNameMaxRows(density));
    const wrapped = fields.lines !== 1;
    const html = `<div class="card-lines${wrapped ? ' card-lines--rows' : ''}">${lines.map(l =>
        cardLineHtml(l, esc, false, wrapped ? rows.get(l) : undefined, fields.style, !!rows.get(l)?.longDate)).join('')}</div>`;
    // The sample's own height when its details wrap or every card is as tall as its content.
    // Without a photo the sample's own (the header as tall as its text, as the tree computes it).
    const height = wrapped || fields.height === 'content' || !shown ? heights[0]
        : customCardSize(fields.on.length, fields.years, photo, above).cardHeight;
    return { html, head: heads[0], wrapped, width: metrics.cardWidth, height, dateColumn: own.dateColumn, labelColumn: own.labelColumn ?? 0 };
}

/**
 * A row of "Card appearance": its label and a segment of choices (one
 * pressed); `glyph`: a small mark before an option's text (its HTML);
 * `disabled`: shown, not choosable (the photo on the Compact card).
 */
function lookSegment(name: string, label: string, options: { value: string; label: string; active: boolean; glyph?: string }[],
    disabled = false, idp = ''): string {
    const id = `${idp}card-look-${name}-label`;
    const buttons = options.map(o =>
        `<button type="button" class="segment-btn sel-opt${o.active ? ' active' : ''}" data-sel-form="seg" data-value="${esc(o.value)}" aria-pressed="${o.active}"${disabled ? ' disabled' : ''}>${o.glyph ?? ''}${esc(o.label)}</button>`).join('');
    return `<span class="card-look-label" id="${id}">${esc(label)}</span>
        <div class="segment sel-seg card-look-segment card-look-${name}" role="group" aria-labelledby="${id}"${disabled ? ' aria-disabled="true"' : ''}>${buttons}</div>`;
}

/** The card as it always was: a small photo in a circle beside the name. */
const DEFAULT_PHOTO: CardPhoto = { size: 'small', shape: 'circle', show: true, place: 'beside' };

/**
 * The preview's stand-in photo (spec 096 D12): a head and shoulders, drawn,
 * so the preview shows the chosen size and shape without anyone's picture.
 */
const SAMPLE_PHOTO = 'data:image/svg+xml,' + encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' fill='#efe7d8'/>"
    + "<circle cx='32' cy='25' r='12' fill='#d9cfbd'/><path d='M7 64c1.5-14 11.5-21.5 25-21.5S55.5 50 57 64z' fill='#a99c84'/></svg>");

/** The names of the photo's sizes and shapes. */
const PHOTO_SIZE_LABEL: Record<CardPhotoSize, () => string> = {
    small: () => strings.cardDensity.photoSmall,
    medium: () => strings.cardDensity.photoMedium,
    large: () => strings.cardDensity.photoLarge,
};
const PHOTO_SHAPE_LABEL: Record<CardPhotoShape, () => string> = {
    circle: () => strings.cardDensity.photoCircle,
    rounded: () => strings.cardDensity.photoRounded,
};
const PHOTO_PLACE_LABEL: Record<CardPhotoPlace, () => string> = {
    beside: () => strings.cardDensity.photoBeside,
    above: () => strings.cardDensity.photoAbove,
};

/**
 * The preview card shrinks to the panel when it is wider (a wide card on a
 * phone): scaled as a whole, so it wraps as on the canvas, inside a box of
 * the scaled size, so nothing scrolls sideways and no empty space is left.
 */
function fitCardPreview(host: HTMLElement): void {
    const box = host.querySelector<HTMLElement>('.card-signals-preview');
    const fit = box?.querySelector<HTMLElement>('.card-preview-fit');
    const card = fit?.firstElementChild as HTMLElement | null;
    if (!box || !fit || !card) return;
    card.style.transform = '';
    fit.style.width = '';
    fit.style.height = '';
    const style = getComputedStyle(box);
    const room = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const width = card.offsetWidth;
    if (room <= 0 || width <= room) return;
    const k = room / width;
    card.style.transform = `scale(${k})`;
    fit.style.width = `${room}px`;
    fit.style.height = `${card.offsetHeight * k}px`;
}

/** Fit the preview again when the panel's width changes (the dialog opens, the window turns). */
const watchedPreviews = new WeakSet<HTMLElement>();
function watchCardPreview(host: HTMLElement): void {
    if (watchedPreviews.has(host) || typeof ResizeObserver === 'undefined') return;
    watchedPreviews.add(host);
    let lastWidth = -1;
    new ResizeObserver(() => {
        if (host.clientWidth === lastWidth) return;
        lastWidth = host.clientWidth;
        fitCardPreview(host);
    }).observe(host);
}

/** No signals: the tiles' small cards (unreadable at a quarter of the size). */
const NO_SIGNALS: CardSignals = {
    status: false, story: false, waiting: false, conflict: false, question: false, agent: false, crossTree: false,
};

/** The scale of the small cards in the row of types (one for every type). */
const THUMB_SCALE = 0.25;

/** A card type's name; in a sentence without the "…" of Custom's. */
function typeName(density: CardDensity): string {
    return strings.cardDensity[density];
}

/** The sentence on a type under the row (Custom has none: its panel says it). */
function typeDescription(density: CardDensity): string {
    const d = strings.cardDensity;
    switch (density) {
        case 'compact': return d.compactDesc;
        case 'normal': return d.normalDesc;
        case 'detailed': return d.detailedDesc;
        case 'register': return d.registerDesc;
        default: return '';
    }
}

/**
 * A made-up card of a type with the chosen signals, and its box: the fixed
 * size of Compact and Normal, the sample's own for a card of details (wrapped
 * for `viewWidth`, the drawn view's card width, when given). With a photo
 * other than small + circle (spec 096 D12) the sample shows the stand-in
 * photo in that size and shape (the Normal card's box of that size); small +
 * circle: the card as it always was, the initials. Above the name (spec 176
 * K2.2) the stand-in photo over the name; no photo (K2.1): no avatar, the
 * marks on the card's corner as on the Compact card.
 */
function sampleCard(density: CardDensity, on: CardSignals, viewWidth: number | undefined,
    photo: CardPhoto, stored: CardFieldSettings): { html: string; width: number; height: number } {
    // The status mark of a person with only some citations (●○) and a story's fold.
    const stripes = (on.status ? statusMarkHtml({ cls: 'cs-p1', source: 'evidence', facts: [] }) : '')
        + storyFoldHtml(on.story ? { kind: 'own', final: false } : null);
    const action: ActionSignal | null = on.waiting ? 'waiting' : on.conflict ? 'conflict' : on.question ? 'question' : null;
    // The agent at work, beside the badge too: its arc around the avatar (the ring at the corner on Compact,
    // around the badge's dot when there is one), as in the tree.
    const agent = on.agent;
    const badge = (agent ? '<span class="card-agent-mark"><span class="card-agent"></span></span>' : '')
        + (action ? `<span class="card-signal signal-${action}">${ACTION_GLYPH[action]}</span>` : '');
    const compact = density === 'compact';
    const shown = !compact && photo.show;
    const above = shown && photo.place === 'above';
    const dot = (agent && !shown ? `<span class="card-agent-dot${action ? ' card-agent-dot--badge' : ''}"></span>` : '')
        + (action ? `<span class="card-signal-dot signal-${action}"></span>` : '');
    // The card carries its own photo size, shape and place (index.html .card-signals-preview [data-photo]).
    const touched = shown && (photo.size !== 'small' || photo.shape !== 'circle' || above);
    const photoAttrs = (touched ? ` data-photo="${photo.size}" data-shape="${photo.shape}"` : '')
        + (above ? ' data-place="above"' : '') + (!compact && !shown ? ' data-no-photo' : '');
    const photoClass = touched ? ' has-photo' : '';
    const avatar = (initials: string) => !shown ? ''
        : `<div class="card-avatar-wrap"><div class="card-avatar">${touched ? `<img src="${SAMPLE_PHOTO}" alt="">`
            : `<span class="avatar-initials">${initials}</span>`}</div>${badge}</div>`;
    if (isFieldCardDensity(density)) {
        const sample = samplePreview(density, stored, viewWidth, touched ? photo.size : 'small', shown, above);
        // The width it was wrapped for (the view's; before any view, the sample's own) and its height.
        const box = `--card-date-col: ${sample.dateColumn}px; --card-label-col: ${sample.labelColumn}px; `
            + `width: ${sample.width}px; height: ${sample.height}px`;
        const { head } = sample;
        const name = sample.wrapped
            ? `<div class="name name--rows"><span class="name-text">${head.name.map(r => `<span class="name-row">${esc(r)}</span>`).join('')}</span></div>`
            : `<div class="name"><span class="name-text">${esc(sampleName())}</span></div>`;
        const years = head.years ? `<div class="card-years">${esc(head.years)}</div>` : '';
        return {
            width: sample.width, height: sample.height, html: `
            <div class="person-card male preview-card${photoClass}${action ? ' has-signal' : ''}" data-density="${density}" data-fields${photoAttrs} style="${box}">
                <div class="card-body card-body--custom">
                    <div class="card-head${head.years ? ' card-head--years' : ''}">${avatar(sampleInitials())}<div class="card-head-text">${name}${years}</div></div>
                    ${sample.html}
                </div>
                ${stripes}
                ${dot}
            </div>`,
        };
    }
    // The Normal card with the photo: the box of its size (layout-config.ts NORMAL_PHOTO_BOX,
    // above the name NORMAL_PHOTO_ABOVE_BOX); without a photo the card as it always was.
    const size = compact ? CARD_SIZE.compact : above ? NORMAL_PHOTO_ABOVE_BOX[photo.size]
        : touched ? NORMAL_PHOTO_BOX[photo.size] : CARD_SIZE.normal;
    return {
        width: size.cardWidth, height: size.cardHeight, html: `
        <div class="person-card male preview-card${photoClass}${action ? ' has-signal' : ''}" data-density="${density}"${photoAttrs}>
            ${avatar(sampleInitials())}
            <div class="card-body">
                <div class="name"><span class="name-text">${esc(sampleName())}</span></div>
                ${compact ? '' : `<div class="birth-date"><span class="meta-text">1862 – 1919 · ${esc(strings.cardDensity.samplePlace)}</span></div>`}
            </div>
            ${stripes}
            ${dot}
        </div>`,
    };
}

/** A tile's small card: the type's sample at a quarter of its size, in a box of the scaled size. */
function thumbHtml(density: CardDensity, stored: CardFieldSettings): string {
    const { html, width, height } = sampleCard(density, NO_SIGNALS, undefined, DEFAULT_PHOTO, stored);
    const w = Math.round(width * THUMB_SCALE * 100) / 100;
    const h = Math.round(height * THUMB_SCALE * 100) / 100;
    return `<span class="card-type-thumb-box" style="width: ${w}px; height: ${h}px"><span class="card-type-thumb-card">${html}</span></span>`;
}


/** The four parts of the card settings, each a host of its own. */
export type CardLookPart = 'type' | 'photo' | 'preview' | 'fields';

/**
 * Where the card settings read and write (one panel, two homes): Settings ›
 * Person card over the app's SettingsManager, or a package's own card
 * settings in "Give a family tree" (1221 E551) over the guide's state —
 * there nothing of the app's Settings changes and no tree is drawn again.
 */
export interface CardLookTarget {
    /** Prefix of the ids the panel writes ('' in Settings: its ids as they always were). */
    idp: string;
    host(part: CardLookPart): HTMLElement | null;
    density(): CardDensity;
    /** Custom's own details (the presets' come from card-fields.ts). */
    fields(): CardFieldSettings;
    photo(): CardPhoto;
    signals(): CardSignals;
    /** The drawn view's card width the preview wraps for; undefined: the sample's own. */
    viewWidth(): number | undefined;
    /** A type chosen: kept, and every part that follows it drawn again. */
    setDensity(density: CardDensity): void;
    setFields(fields: CardFieldSettings): void;
    setPhoto(photo: CardPhoto): void;
    /** After a change of the details or the photo: what is drawn from them (Settings: the tree). */
    redraw(kind: 'fields' | 'photo'): void;
    /** After the row of types is drawn (Settings: the spacing hint follows the type). */
    typeDrawn?(): void;
    /** The sentences on where the choice applies, the context's own (Settings: the tree on this device; '' leaves one out). */
    texts?: { scope?: string; photoScope?: string; photoNone?: string };
}

/**
 * After "Edit as Custom", per panel: the preset Custom took over and the
 * Custom settings it replaced (null when they already were that preset —
 * nothing to bring back). Gone with the next change in the panel, another
 * type, or when the Settings close.
 */
const customCopies = new Map<string, { type: CardPresetKey; prev: CardFieldSettings | null }>();

/** Forget the "Custom now has the … settings" notice and what it could restore (Settings' panel by default). */
export function forgetCardTypeCopy(idp = ''): void {
    customCopies.delete(idp);
}

/** Draw the whole panel: the row of types, the photo, the preview, Custom's details. */
export function renderCardLook(t: CardLookTarget): void {
    renderCardType(t);
    renderCardPhoto(t);
    renderCardPreviewOf(t);
    renderCardFields(t);
}

/**
 * "Card detail": the row of the five types (a radio group — one tab stop,
 * the arrows move the choice), under it the chosen type's sentence with
 * "Edit as Custom" for Detailed and Register, or for Custom the notice of
 * the settings it took over, or the note that it equals a preset.
 */
export function renderCardType(t: CardLookTarget): void {
    const host = t.host('type');
    if (!host) return;
    const d = strings.cardDensity;
    const current = t.density();
    const stored = t.fields();
    const copy = customCopies.get(t.idp) ?? null;
    const p = t.idp;
    const tiles = CARD_DENSITIES.map(density => {
        const on = density === current;
        return `<button type="button" class="card-type-tile sel-opt${on ? ' is-selected' : ''}" data-sel-form="tile" role="radio" aria-checked="${on}" tabindex="${on ? 0 : -1}" data-density="${density}">
            <span class="card-type-thumb" aria-hidden="true">${thumbHtml(density, stored)}</span>
            <span class="card-type-name">${esc(typeName(density))}</span>
        </button>`;
    }).join('');
    let below = '';
    if (current === 'custom') {
        const same = copy ? null : matchCardPreset(stored);
        if (copy) {
            below = `<div class="card-type-notice" role="status" tabindex="-1">
                <span class="card-type-notice-text">${esc(d.copied(typeName(copy.type)))}</span>
                ${copy.prev ? `<button type="button" class="card-type-restore">${esc(d.restore)}</button>` : ''}
            </div>`;
        } else if (same) {
            below = `<p class="card-type-same">${esc(d.sameAs(typeName(same)))}</p>`;
        }
    } else {
        const edit = current === 'detailed' || current === 'register'
            ? `<button type="button" class="secondary card-type-edit">${esc(d.editAsCustom)}</button>` : '';
        below = `<div class="card-type-about"><p class="card-type-desc" id="${p}card-type-desc">${esc(typeDescription(current))}</p>${edit}</div>`;
    }
    host.innerHTML = `
        <span class="settings-name" id="${p}card-type-label">${esc(d.settingLabel)}</span>
        <div class="card-type-row" id="${p}card-type-row" role="radiogroup" aria-labelledby="${p}card-type-label"${current === 'custom' ? '' : ` aria-describedby="${p}card-type-desc"`}>${tiles}</div>
        ${below}`;
    t.typeDrawn?.();

    const choose = (density: CardDensity): void => {
        if (density !== t.density()) t.setDensity(density);
        t.host('type')?.querySelector<HTMLElement>(`.card-type-row [data-density="${density}"]`)?.focus();
    };
    host.querySelectorAll<HTMLButtonElement>('.card-type-tile').forEach(tile => {
        tile.onclick = () => choose(tile.dataset.density as CardDensity);
    });
    const row = host.querySelector<HTMLElement>('.card-type-row');
    if (row) row.onkeydown = (e: KeyboardEvent) => {
        const from = (e.target as HTMLElement).closest<HTMLElement>('.card-type-tile')?.dataset.density as CardDensity | undefined;
        const next = from && cardTypeForKey(from, e.key);
        if (!next) return;
        e.preventDefault();
        e.stopPropagation();
        choose(next);
    };
    const edit = host.querySelector<HTMLButtonElement>('.card-type-edit');
    if (edit && (current === 'detailed' || current === 'register')) edit.onclick = () => {
        const prev = t.fields();
        const { fields, restorable } = presetAsCustom(current, prev);
        t.setFields(fields);
        t.setDensity('custom');
        customCopies.set(t.idp, { type: current, prev: restorable ? prev : null });
        renderCardType(t);
        // The button is gone with the type: the keyboard goes to the notice.
        t.host('type')?.querySelector<HTMLElement>('.card-type-notice')?.focus();
    };
    const restore = host.querySelector<HTMLButtonElement>('.card-type-restore');
    if (restore) restore.onclick = () => {
        const prev = customCopies.get(t.idp)?.prev;
        customCopies.delete(t.idp);
        if (prev) t.setFields(prev);
        renderCardType(t);
        renderCardPreviewOf(t);
        renderCardFields(t);
        t.redraw('fields');
        t.host('type')?.querySelector<HTMLElement>('.card-type-row [aria-checked="true"]')?.focus();
    };
}

/** The preview card under the row of types, with the card's size. */
export function renderCardPreviewOf(t: CardLookTarget): void {
    const host = t.host('preview');
    if (!host) return;
    // A card of details is as wide as the drawn view needs (src/card-width.ts);
    // as tall as the sample's details when they wrap.
    const { html, width, height } = sampleCard(t.density(), t.signals(), t.viewWidth(), t.photo(), t.fields());
    host.innerHTML = `
        <div class="card-preview-head">
            <span class="card-signals-preview-title">${esc(strings.cardDensity.cardPreview)}</span>
            <span class="card-preview-size">${esc(strings.cardDensity.size(width, height))}</span>
        </div>
        <div class="card-signals-preview" aria-hidden="true"><div class="card-preview-fit">${html}</div></div>`;
    fitCardPreview(host);
    watchCardPreview(host);
}

/**
 * "Photo on the card" (spec 096 §1, D1, D2; spec 176 K2): shown or not,
 * the photo's size, shape and place (beside or above the name), for the
 * Normal card and the cards of details; on the Compact card the row
 * stays, its choices off, with the sentence why (the choice is kept);
 * without a photo the size, shape and place off, the choice kept.
 * A choice draws the preview (and in Settings the tree) again.
 */
export function renderCardPhoto(t: CardLookTarget): void {
    const host = t.host('photo');
    if (!host) return;
    const d = strings.cardDensity;
    const photo = t.photo();
    const off = t.density() === 'compact';
    // No photo (spec 176 K2.1): the size, shape and place stay, off (the choice kept).
    const hidden = !off && !photo.show;
    host.classList.toggle('is-off', off);
    host.classList.toggle('is-hidden', hidden);
    const glyph = (shape: CardPhotoShape) => `<span class="card-photo-glyph is-${shape}" aria-hidden="true"></span>`;
    const note = off ? d.photoCompact : hidden ? (t.texts?.photoNone ?? d.photoNone) : (t.texts?.photoScope ?? d.photoScope);
    host.innerHTML = `
        <span class="settings-name card-photo-title">${esc(d.photoTitle)}</span>
        <div class="card-look-grid card-photo-grid">
            ${lookSegment('photo-show', d.photoShow, [
                { value: 'on', label: d.photoOn, active: photo.show },
                { value: 'off', label: d.photoOff, active: !photo.show },
            ], off, t.idp)}
            ${lookSegment('photo-size', d.photoSize, CARD_PHOTO_SIZES.map(size => ({
                value: size, label: PHOTO_SIZE_LABEL[size](), active: photo.size === size,
            })), off || hidden, t.idp)}
            ${lookSegment('photo-shape', d.photoShape, CARD_PHOTO_SHAPES.map(shape => ({
                value: shape, label: PHOTO_SHAPE_LABEL[shape](), active: photo.shape === shape, glyph: glyph(shape),
            })), off || hidden, t.idp)}
            ${lookSegment('photo-place', d.photoPlace, CARD_PHOTO_PLACES.map(place => ({
                value: place, label: PHOTO_PLACE_LABEL[place](), active: photo.place === place,
            })), off || hidden, t.idp)}
        </div>
        ${note ? `<div class="card-photo-note">${esc(note)}</div>` : ''}`;
    if (off) return;
    const choose = (next: CardPhoto, focus: string): void => {
        t.setPhoto(next);
        renderCardPhoto(t);
        renderCardPreviewOf(t);
        t.redraw('photo');
        host.querySelector<HTMLElement>(focus)?.focus();
    };
    host.querySelectorAll<HTMLButtonElement>('.card-look-photo-show [data-value]').forEach(btn => {
        btn.onclick = () => choose({ ...t.photo(), show: btn.dataset.value === 'on' },
            `.card-look-photo-show [data-value="${btn.dataset.value}"]`);
    });
    if (hidden) return;
    host.querySelectorAll<HTMLButtonElement>('.card-look-photo-place [data-value]').forEach(btn => {
        btn.onclick = () => choose({ ...t.photo(), place: btn.dataset.value as CardPhotoPlace },
            `.card-look-photo-place [data-value="${btn.dataset.value}"]`);
    });
    host.querySelectorAll<HTMLButtonElement>('.card-look-photo-size [data-value]').forEach(btn => {
        btn.onclick = () => choose({ ...t.photo(), size: btn.dataset.value as CardPhotoSize },
            `.card-look-photo-size [data-value="${btn.dataset.value}"]`);
    });
    host.querySelectorAll<HTMLButtonElement>('.card-look-photo-shape [data-value]').forEach(btn => {
        btn.onclick = () => choose({ ...t.photo(), shape: btn.dataset.value as CardPhotoShape },
            `.card-look-photo-shape [data-value="${btn.dataset.value}"]`);
    });
}

/** "Details on the card": only for the custom density. */
export function renderCardFields(t: CardLookTarget): void {
    const host = t.host('fields');
    if (!host) return;
    const custom = t.density() === 'custom';
    host.hidden = !custom;
    if (!custom) { host.innerHTML = ''; return; }
    const d = strings.cardDensity;
    const s = t.fields();
    const p = t.idp;
    const chip = (key: CardFieldKey, opt: string, label: string, pressed: boolean) =>
        `<button type="button" class="card-field-chip sel-opt" data-key="${key}" data-opt="${opt}" aria-pressed="${pressed}">${esc(label)}</button>`;
    const rows = s.order.map((key, i) => {
        const on = s.on.includes(key);
        const chips = !on ? [] : [
            PLACE_KEYS.includes(key) ? chip(key, 'place', d.optPlace, s.place.includes(key)) : '',
            key === 'death' ? chip(key, 'cause', d.optCause, s.cause) : '',
            key === 'birth' && !s.on.includes('baptism') ? chip(key, 'baptism', d.optBaptism, s.baptismFallback) : '',
            key === 'death' && !s.on.includes('burial') ? chip(key, 'burial', d.optBurial, s.burialFallback) : '',
        ].filter(Boolean);
        const label = fieldLabel(key);
        return `
            <div class="card-field-row${on ? ' is-on' : ''}" data-key="${key}">
                <label class="card-field-main">
                    <input type="checkbox" data-key="${key}"${on ? ' checked' : ''}>
                    <span class="card-field-mark" aria-hidden="true">${esc(CARD_MARKS[key])}</span>
                    <span class="card-field-name">${esc(label)}</span>
                </label>
                ${chips.length ? `<div class="card-field-chips" role="group" aria-label="${esc(label)}">${chips.join('')}</div>` : ''}
                <div class="card-field-move">
                    <button type="button" class="card-field-up" data-key="${key}" aria-label="${esc(`${d.moveUp}: ${label}`)}"${i === 0 ? ' disabled' : ''}>↑</button>
                    <button type="button" class="card-field-down" data-key="${key}" aria-label="${esc(`${d.moveDown}: ${label}`)}"${i === s.order.length - 1 ? ' disabled' : ''}>↓</button>
                </div>
            </div>`;
    }).join('');
    const allOn = s.on.length === CARD_FIELD_KEYS.length;
    const scope = t.texts?.scope ?? d.scope;
    host.innerHTML = `
        <div class="card-fields-head">
            <span class="settings-name">${esc(d.fieldsTitle)}</span>
            <div class="segment sel-seg card-fields-date" role="group" aria-label="${esc(d.fieldsTitle)}">
                <button type="button" class="segment-btn sel-opt${s.fullDate ? '' : ' active'}" data-sel-form="seg" data-full="0" aria-pressed="${!s.fullDate}">${esc(d.yearOnly)}</button>
                <button type="button" class="segment-btn sel-opt${s.fullDate ? ' active' : ''}" data-sel-form="seg" data-full="1" aria-pressed="${s.fullDate}">${esc(d.fullDate)}</button>
            </div>
        </div>
        <div class="card-fields-list">${rows}</div>
        <div class="card-fields-foot">
            <div class="card-fields-status" role="status">${esc(d.count(s.on.length, CARD_FIELD_KEYS.length))}</div>
            ${allOn ? '' : `<button type="button" class="secondary card-fields-all">${esc(d.allOn)}</button>`}
        </div>
        <div class="card-look">
            <span class="settings-name card-look-title">${esc(d.lookTitle)}</span>
            <div class="card-look-grid">
                ${lookSegment('style', d.style, CARD_LINE_STYLES.map(st => ({
                    value: st, label: STYLE_LABEL[st](), active: s.style === st,
                })), false, p)}
                ${lookSegment('lines', d.lines, CARD_VALUE_LINES.map(n => ({
                    value: String(n), label: LINES_LABEL[n](), active: s.lines === n,
                })), false, p)}
                ${lookSegment('height', d.height, CARD_HEIGHT_MODES.map(h => ({
                    value: h, label: HEIGHT_LABEL[h](), active: s.height === h,
                })), false, p)}
                ${lookSegment('width', d.width, CARD_WIDTH_CAPS.map(cap => ({
                    value: String(cap), label: WIDTH_LABEL[cap](), active: s.widthCap === cap,
                })), false, p)}
            </div>
            <label class="card-look-check">
                <input type="checkbox" class="card-look-years"${s.years ? ' checked' : ''}>
                <span>${esc(d.years)}</span>
            </label>
            ${scope ? `<div class="card-look-scope">${esc(scope)}</div>` : ''}
        </div>`;

    const apply = (next: CardFieldSettings, focus?: string): void => {
        t.setFields(next);
        // A change of its own: the notice of the taken-over preset goes, the tile's
        // small card and the "Same as …" note follow the new settings.
        forgetCardTypeCopy(t.idp);
        renderCardType(t);
        renderCardFields(t);
        renderCardPreviewOf(t);
        t.redraw('fields');
        if (focus) host.querySelector<HTMLElement>(focus)?.focus();
    };
    host.querySelectorAll<HTMLInputElement>('input[type="checkbox"][data-key]').forEach(input => {
        input.onchange = () => {
            const key = input.dataset.key as CardFieldKey;
            const on = input.checked ? [...s.on, key] : s.on.filter(k => k !== key);
            apply({ ...s, on: s.order.filter(k => on.includes(k)) }, `input[data-key="${key}"]`);
        };
    });
    host.querySelectorAll<HTMLButtonElement>('.card-field-chip').forEach(btn => {
        btn.onclick = () => {
            const key = btn.dataset.key as CardFieldKey;
            const opt = btn.dataset.opt;
            const sel = `.card-field-chip[data-key="${key}"][data-opt="${opt}"]`;
            if (opt === 'place') {
                const place = s.place.includes(key) ? s.place.filter(k => k !== key) : [...s.place, key];
                apply({ ...s, place }, sel);
            } else if (opt === 'cause') apply({ ...s, cause: !s.cause }, sel);
            else if (opt === 'baptism') apply({ ...s, baptismFallback: !s.baptismFallback }, sel);
            else if (opt === 'burial') apply({ ...s, burialFallback: !s.burialFallback }, sel);
        };
    });
    host.querySelectorAll<HTMLButtonElement>('.card-field-up, .card-field-down').forEach(btn => {
        btn.onclick = () => {
            const key = btn.dataset.key as CardFieldKey;
            const up = btn.classList.contains('card-field-up');
            const order = [...s.order];
            const i = order.indexOf(key);
            const j = up ? i - 1 : i + 1;
            if (j < 0 || j >= order.length) return;
            [order[i], order[j]] = [order[j], order[i]];
            const edge = up ? j === 0 : j === order.length - 1;
            // Keep the keyboard on the row it moved; at the end, on the other arrow.
            const cls = edge ? (up ? 'card-field-down' : 'card-field-up') : (up ? 'card-field-up' : 'card-field-down');
            apply({ ...s, order, on: order.filter(k => s.on.includes(k)) }, `.${cls}[data-key="${key}"]`);
        };
    });
    host.querySelectorAll<HTMLButtonElement>('.card-look-width .segment-btn').forEach(btn => {
        btn.onclick = () => {
            const widthCap = Number(btn.dataset.value) as CardWidthCap;
            apply({ ...s, widthCap }, `.card-look-width [data-value="${btn.dataset.value}"]`);
        };
    });
    host.querySelectorAll<HTMLButtonElement>('.card-look-lines .segment-btn').forEach(btn => {
        btn.onclick = () => {
            const lines = Number(btn.dataset.value) as CardValueLines;
            apply({ ...s, lines }, `.card-look-lines [data-value="${btn.dataset.value}"]`);
        };
    });
    host.querySelectorAll<HTMLButtonElement>('.card-look-height .segment-btn').forEach(btn => {
        btn.onclick = () => {
            const height = btn.dataset.value as CardHeightMode;
            apply({ ...s, height }, `.card-look-height [data-value="${height}"]`);
        };
    });
    // Every detail on; the places, the cause and the look stay as they are.
    const allBtn = host.querySelector<HTMLButtonElement>('.card-fields-all');
    if (allBtn) allBtn.onclick = () => apply({ ...s, on: [...s.order] }, '.card-fields-list input[type="checkbox"]');
    host.querySelectorAll<HTMLButtonElement>('.card-look-style .segment-btn').forEach(btn => {
        btn.onclick = () => {
            const style = btn.dataset.value as CardLineStyle;
            apply({ ...s, style }, `.card-look-style [data-value="${style}"]`);
        };
    });
    const yearsBox = host.querySelector<HTMLInputElement>('.card-look-years');
    if (yearsBox) yearsBox.onchange = () => apply({ ...s, years: yearsBox.checked }, '.card-look-years');
    host.querySelectorAll<HTMLButtonElement>('.card-fields-date .segment-btn').forEach(btn => {
        btn.onclick = () => apply({ ...s, fullDate: btn.dataset.full === '1' }, `.card-fields-date [data-full="${btn.dataset.full}"]`);
    });
}

/** No signals: the package's own card settings show the card alone (the recipient's app has its own). */
export const NO_CARD_SIGNALS: CardSignals = NO_SIGNALS;

/** The hosts of Settings › Person card. */
const SETTINGS_HOSTS: Record<CardLookPart, string> = {
    type: 'card-type-settings', photo: 'card-photo-settings', preview: 'card-preview-settings', fields: 'card-fields-settings',
};

/** Settings › Person card: the app's own card settings, the tree drawn again after each choice. */
function settingsLook(ui: { setCardDensity(density: string): Promise<void>; syncTreeSpacingSetting(): void }): CardLookTarget {
    return {
        idp: '',
        host: part => document.getElementById(SETTINGS_HOSTS[part]),
        density: () => SettingsManager.getCardDensity(),
        fields: () => SettingsManager.getCardFields(),
        photo: () => SettingsManager.getCardPhoto(),
        signals: () => SettingsManager.getCardSignals(),
        viewWidth: () => TreeRenderer.getCustomCardMetrics()?.cardWidth,
        setDensity: density => { void ui.setCardDensity(density); },
        setFields: fields => SettingsManager.setCardFields(fields),
        setPhoto: photo => SettingsManager.setCardPhoto(photo),
        redraw: kind => { if (kind === 'photo') void TreeRenderer.renderKeepingView(); else TreeRenderer.render(); },
        typeDrawn: () => ui.syncTreeSpacingSetting(),
    };
}

export const cardFieldsUiMethods = uiModule({
    /** Settings › Person card › Card detail (renderCardType over the app's settings). */
    renderCardTypeSettings(): void {
        renderCardType(settingsLook(this));
    },

    /** The preview card under the row of types, with the card's size. */
    renderCardPreview(): void {
        renderCardPreviewOf(settingsLook(this));
    },

    /** A made-up card in the current type with the chosen signals. */
    cardPreviewHtml(on: CardSignals): string {
        return sampleCard(SettingsManager.getCardDensity(), on, TreeRenderer.getCustomCardMetrics()?.cardWidth,
            SettingsManager.getCardPhoto(), SettingsManager.getCardFields()).html;
    },

    /** Settings › Person card › Photo on the card (renderCardPhoto over the app's settings). */
    renderCardPhotoSettings(): void {
        renderCardPhoto(settingsLook(this));
    },

    /** Settings › Person card › Details on the card: only for the custom density. */
    renderCardFieldsSettings(): void {
        renderCardFields(settingsLook(this));
    },
});
