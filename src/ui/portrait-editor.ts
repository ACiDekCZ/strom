/**
 * The portrait editor (spec 107 §1, §3, §7, §9, §10): a fixed frame in the
 * card photo's shape (Settings › Person card) over a photo that moves.
 * Drag (mouse, one finger) moves the photo, the wheel and two fingers zoom
 * about the pointer, a double click returns to the default crop; turns by
 * 90°, straightening within ±45° (with a grid), mirroring. A live preview of
 * the card, the person page's square and the family pages' 4 : 5 is drawn
 * from the same matrix as the saved portrait (src/photo.ts).
 *
 * One step is one portrait (a new file, an attachment, the portrait itself
 * when there is no original: `squareOnly`); two steps are the partners of a
 * couple cut from its photo (steps in the header, Skip, Keep / Replace for a
 * partner who already has a portrait). The overlay's skeleton, the decoding
 * and the keys in the capture phase are the crop editor's
 * (src/ui/crop-editor.ts). The pure parts (steps, footer, the frame's place,
 * K1.5's identity) are src/portrait-editor-model.ts.
 */

import { imgSrcAttr, setImageSource } from '../image-src.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { Person, PortraitCrop } from '../types.js';
import { houseLabel, houseTitle, type TreeHouse } from '../houses.js';
import { outputSwitchHtml, outputSwitchOn, bindOutputSwitches } from './output-switch.js';
import {
    PHOTO_SIZE, PHOTO_QUALITY, compressPhoto, PortraitView, AffineMatrix,
    panPortraitView, zoomPortraitView, straightenPortraitView, turnPortraitView, mirrorPortraitView,
    portraitViewMatrix, portraitOutputMatrix, portraitZoomRange, defaultPortraitView, portraitCropFromView,
    portraitPageMatrix, invertMatrix, applyMatrix, portraitScale, portraitPageSize,
    PORTRAIT_MAX_ANGLE, PORTRAIT_ANGLE_STEP, PORTRAIT_EMPTY_FILL, housePortraitSide, portraitSourcePixels,
} from '../photo.js';
import { ATTACHMENT_MAX_SIDE, ATTACHMENT_QUALITY } from '../attachments.js';
import { decodeImage, renderRotated, cropToJpeg, WORK_MAX_SIDE, createEditorOverlay, bindEditorKeys } from './crop-editor.js';
import { SettingsManager } from '../settings.js';
import { shownName } from '../person-name.js';
import { cardYears } from '../card-fields.js';
import { MQ_MOBILE, MQ_PHONE_LANDSCAPE } from '../breakpoints.js';
import { formatTaken, parseSnapshotDate, type ScreenshotOs } from '../house-page.js';
import {
    PortraitStepState, PortraitLayout, initialPortraitSteps, portraitFooter, portraitStepCrop, finishPortraitStep,
    skipPortraitStep, portraitStepShownSkipped, isIdentityPortrait, isSmallPortrait, portraitFrameGeometry,
    formatPortraitAngle, portraitFrameRadius, portraitFrameShape,
} from '../portrait-editor-model.js';

/** Whose portrait a step cuts: a person (the card preview) or a house (spec 145 T14 §4: a row of the Houses list). */
export type PortraitEditorSubject = { kind: 'person'; person: Person } | { kind: 'house'; house: TreeHouse; name?: string };

interface PortraitEditorStepBase {
    /** The opening crop; default the centred square (a couple: the left / right half, §7). */
    initial?: PortraitCrop;
    /** Today's portrait (one step: "Done replaces it" with Current → New; a couple: Keep / Replace). */
    current?: string;
    /** Without `initial`: the centred square zoomed in this many times (a group photo, spec 178 §14). */
    zoom?: number;
    /**
     * Other people's confirmed frames on the photo (spec 188 §6), in fractions
     * of the upright image: shown dashed with their names, as the other
     * partner's frame of a couple.
     */
    others?: PortraitOtherFrame[];
}

/** Another person's frame on the photo the portrait is cut from: fractions 0–1 of the upright image. */
export interface PortraitOtherFrame { x: number; y: number; w: number; h: number; name: string }

/** One portrait: a person's (`person`, the card preview, the name in the header or the step) or its `subject`. */
export type PortraitEditorStep = PortraitEditorStepBase & ({ person: Person } | { subject: PortraitEditorSubject });

/** Whose portrait the step cuts. */
export function portraitStepSubject(step: PortraitEditorStep): PortraitEditorSubject {
    return 'subject' in step ? step.subject : { kind: 'person', person: step.person };
}

/** The name a step shows (the header, the step's tab, the other partner on the stage). */
function subjectName(subject: PortraitEditorSubject): string {
    if (subject.kind === 'person') return shownName(subject.person);
    const title = houseTitle(subject.house);
    return subject.name ? `${title} ${strings.materials.quoted(subject.name)}` : title;
}

/** The source of a street snapshot (spec 145 T28 §3): Google Street View, Mapy.com or another named by hand. */
export type SnapshotPick = 'google' | 'mapy' | 'other';

/** "Use as portrait?" (spec 145 T28 §3): the snapshot's source and date in the panel. */
export interface PortraitSnapshotInput {
    pick: SnapshotPick;
    other?: string;
    /** As stored ("2023", "2023-06"). */
    taken?: string;
    /** Mapy.com offered (a point in Czechia or Slovakia, O1). */
    mapy: boolean;
    /** Today's portrait is the view from above: it stays as the second picture (a plain line, no Current → New). */
    keepTop?: boolean;
}

/** The snapshot's source and date as chosen: `taken` as stored ("2023", "2023-06"), '' none. */
export interface PortraitSnapshotResult { pick: SnapshotPick; other: string; taken: string }

/**
 * "Go through the town's houses" (spec 145 T28 §4): one house of the town in the editor, the stage empty until a
 * snapshot is pasted; Skip, Save and next, Close.
 */
export interface PortraitWalkInput {
    town: string;
    /** 1-based. */
    index: number;
    count: number;
    house: { title: string; name?: string; state: 'top' | 'none'; top?: string };
    /** The row of the street view's links with the steps (`hps`), open before a paste, folded after it. */
    streetHtml: (how: 'open' | 'closed') => string;
    os: ScreenshotOs;
    /** "Paste snapshot…" on the empty stage (a click): the clipboard, else the file picker; `load` takes the picture. */
    pickSnapshot: (load: (picture: Blob) => void) => void;
    /** A street view link opened (its id, address and label): the source of the snapshot pasted afterwards. */
    onPano?: (id: string, url: string, label: string) => void;
}

/** The fields where a paste stays text (a name, a search, a note, a chat): never taken for a snapshot. */
export const PASTE_FIELDS = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** The picture of a paste event (its files first, then its file items), null without one. */
export function pastedImage(e: ClipboardEvent): File | null {
    const data = e.clipboardData;
    if (!data) return null;
    for (const f of Array.from(data.files ?? [])) if (f.type.startsWith('image/')) return f;
    for (const item of Array.from(data.items ?? [])) {
        if (item.kind !== 'file' || !item.type.startsWith('image/')) continue;
        const f = item.getAsFile();
        if (f) return f;
    }
    return null;
}

/** The paste key shown for a system: ⌘V on a Mac, else Ctrl+V (Strg+V in German). */
export function pasteKeyText(os: ScreenshotOs): string {
    if (os === 'mac') return '⌘V';
    return getCurrentLanguage() === 'de' ? 'Strg+V' : 'Ctrl+V';
}

export interface PortraitEditorInput {
    /**
     * A new file, the data URL of an attachment or a couple's photo, or the portrait itself (squareOnly); null: an
     * empty stage until a snapshot is pasted (only with `walk`).
     */
    source: Blob | string | null;
    /** One step = one portrait; two = the partners of a couple. */
    steps: PortraitEditorStep[];
    /** No original (§2): only within the finished square. */
    squareOnly?: boolean;
    /** Default strings.portrait.title (one person) / twoTitle (a couple). */
    title?: string;
    /**
     * Portraits of a couple's partners (§7): the steps in the header, Skip,
     * Keep / Replace; one step then says the other partner is unknown.
     * Default: more than one step.
     */
    couple?: boolean;
    /**
     * squareOnly: "Choose the photo again…" under the note; a click closes the
     * editor (it resolves null) and calls this right away, still inside the
     * click, so the caller can open its file input.
     */
    onChooseAgain?: () => void;
    /**
     * A house's own photo (spec 145 T14 §4): the switch "Also to the research as house material" under the notes,
     * off at first; its state comes back in the result. Only where the research takes house material.
     */
    alsoResearch?: boolean;
    /** The primary button's label (default Done, a couple's Next ›). */
    primaryLabel?: string;
    /** The footer's line of keys (default strings.portrait.keys). */
    keysText?: string;
    /** A street snapshot (spec 145 T28 §3): its source and date in the panel; a paste in the open window replaces it. */
    snapshot?: PortraitSnapshotInput;
    /** Go through the town's houses (spec 145 T28 §4); comes with `snapshot`. */
    walk?: PortraitWalkInput;
}

export interface PortraitEditorResult {
    /** Per step: the portrait (256 px JPEG) and its crop, or null when skipped or kept. */
    steps: ({ photo: string; crop: PortraitCrop } | null)[];
    /** A new file: the whole photo, long side ≤ 1600 px JPEG, upright as decoded (no turn, no mirror). */
    original?: string;
    /** The switch "Also to the research as house material" was on (only with `alsoResearch` offered). */
    alsoResearch?: boolean;
    /** The snapshot's source and date (with `snapshot`). */
    snapshot?: PortraitSnapshotResult;
    /** `walk`: Save and next ('save') or Skip ('skip', no steps); Close resolves null. */
    action?: 'save' | 'skip';
}

/** Zoom buttons and keys: 10 % a step; the wheel 15 % (as the crop editor). */
const ZOOM_STEP = 1.1;
const WHEEL_STEP = 1.15;
/** The screen reader hears the zoom and the angle once they settle. */
const LIVE_DELAY_MS = 300;
/** A second tap within this time and distance is a double tap (the default crop). */
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 30;

const esc = (s: string): string => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** The layout for the window now (§9). */
function currentLayout(): PortraitLayout {
    if (window.matchMedia(MQ_PHONE_LANDSCAPE).matches) return 'land';
    if (window.matchMedia(MQ_MOBILE).matches) return 'phone';
    return 'wide';
}

/**
 * Open the portrait editor over everything else. Resolves with the portraits
 * (Done) or null (Cancel, Escape, ×, Choose again). Rejects when the image
 * cannot be decoded — the editor is then not shown.
 */
export async function openPortraitEditor(input: PortraitEditorInput): Promise<PortraitEditorResult | null> {
    const walk = input.walk ?? null;
    // The picture (a walk's stage stays empty until a paste; a paste in the open window replaces it, spec 145 T28 §3, §4).
    let source: Blob | string | null = input.source ?? null;
    if (source === null && !walk) throw new Error('No picture');
    let bitmap: ImageBitmap | null = source === null ? null : await decodeImage(source);
    let W = bitmap?.width ?? 1, H = bitmap?.height ?? 1;
    // What the stage and the preview draw (the original up to WORK_MAX_SIDE); Done draws the original itself.
    const workOf = (b: ImageBitmap): CanvasImageSource & { width: number; height: number } =>
        Math.max(b.width, b.height) > WORK_MAX_SIDE ? renderRotated(b, 0, WORK_MAX_SIDE) : b;
    let work: CanvasImageSource & { width: number; height: number } = bitmap ? workOf(bitmap) : document.createElement('canvas');
    let empty = bitmap === null;
    let settled = false;
    const couple = input.couple ?? input.steps.length > 1;
    const squareOnly = input.squareOnly === true;
    let fromFile = source !== null && typeof source !== 'string';
    const snapshot = input.snapshot ?? (walk ? { pick: 'google' as const, mapy: false } : null);
    const P = strings.portrait;
    const lang = getCurrentLanguage();
    const cardPhoto = SettingsManager.getCardPhoto();
    // A house's portrait (spec 145 T14 §4): one step, a square frame, a row of the Houses list as its preview.
    const first = portraitStepSubject(input.steps[0]);
    const house = !couple && first.kind === 'house' ? first : null;
    const frameShape = portraitFrameShape(house ? 'house' : 'person', cardPhoto.shape);
    const HP = strings.houses.portrait;
    const opener = document.activeElement as HTMLElement | null;

    let states: PortraitStepState[] = initialPortraitSteps({ steps: input.steps, couple }, W, H);
    // "Default" (the button, 0, a double click) goes back to the step's opening crop: a couple's partner keeps their half.
    let openingViews = states.map(s => s.view);
    let index = 0;
    let layout: PortraitLayout = currentLayout();
    let phoneSlider: 'zoom' | 'straighten' = 'zoom';
    // Closes the editor; set once the promise exists ("Choose again" in the panel reaches it through here).
    let finish: (result: PortraitEditorResult | null) => void = () => {};
    const title = input.title ?? (couple ? P.twoTitle : house ? HP.editorTitle : P.title);

    const sizeLabel = { small: strings.cardDensity.photoSmall, medium: strings.cardDensity.photoMedium, large: strings.cardDensity.photoLarge }[cardPhoto.size];
    // A 6 × 6 grid: the thirds stronger.
    const gridHtml = [1, 2, 3, 4, 5].map(i => {
        const third = i % 2 === 0 ? ' is-third' : '';
        const at = `${(i * 100) / 6}%`;
        return `<span class="pe-gl-v${third}" style="left:${at}"></span><span class="pe-gl-h${third}" style="top:${at}"></span>`;
    }).join('');

    const stepsHtml = couple ? input.steps.map((s, i) => `
        <button type="button" class="sel-tab pe-step" role="tab" data-step="${i}">
            <span class="pe-step-num" aria-hidden="true">${i + 1}</span>
            <span class="pe-step-name">${esc(subjectName(portraitStepSubject(s)))}</span>
            <span class="pe-step-skipped" hidden>${esc(P.skipped)}</span>
        </button>`).join('') : '';

    // The preview: a person's card and squares, or a house's row of the Houses list and its squares (§4, no saved-shape line).
    const previewHtml = house ? `
                    <div class="card-signals-preview pe-card-box">
                        <div class="pe-house-row">
                            <span class="house-pic"><canvas class="pe-live-canvas pe-row-pic" width="64" height="64"></canvas></span>
                            <span class="house-no"><b class="pe-house-n"></b><span class="hn" hidden></span></span>
                            <span class="house-main"><span class="per"></span><span class="seq"></span></span>
                        </div>
                    </div>
                    <div class="pe-cap">${esc(HP.previewList)}</div>
                    <div class="pe-squares">
                        <figure><canvas class="pe-live-canvas pe-sq64" width="128" height="128"></canvas><figcaption>${esc(HP.previewPage)}</figcaption></figure>
                        <figure><canvas class="pe-live-canvas pe-sq48" width="96" height="96"></canvas><figcaption>${esc(HP.previewFamily)}</figcaption></figure>
                    </div>` : `
                    <div class="card-signals-preview pe-card-box"${cardPhoto.show ? '' : ' style="display:none"'}>
                        <div class="person-card preview-card has-photo" data-density="normal" data-photo="${cardPhoto.size}" data-shape="${cardPhoto.shape}"${cardPhoto.place === 'above' ? ' data-place="above"' : ''}>
                            <div class="card-avatar-wrap"><div class="card-avatar"><canvas class="pe-live-canvas pe-av" width="${PHOTO_SIZE}" height="${PHOTO_SIZE}"></canvas><img class="pe-av-current" alt="" hidden></div></div>
                            <div class="card-body">
                                <div class="name"><span class="name-text"></span></div>
                                <div class="birth-date"><span class="meta-text"></span></div>
                            </div>
                        </div>
                    </div>
                    <div class="pe-cap">${esc(cardPhoto.show ? P.onCard(sizeLabel) : P.notOnCard)}</div>
                    <div class="pe-squares">
                        <figure><canvas class="pe-live-canvas pe-sq64" width="128" height="128"></canvas><figcaption>${esc(P.personPage)}</figcaption></figure>
                        <figure><canvas class="pe-live-canvas pe-sq45" width="104" height="130"></canvas><figcaption>${esc(P.familyPages)}</figcaption></figure>
                    </div>
                    <p class="pe-saved">${esc(cardPhoto.shape === 'rounded' ? P.savedRounded : P.savedCircle)}</p>`;

    const overlay = createEditorOverlay('pe-title', `
        <div class="crop-dialog pe-dialog">
            <div class="crop-toolbar pe-head">
                <h2 id="pe-title">${esc(title)}</h2>
                ${couple ? '<span class="pe-sep" aria-hidden="true"></span>' : '<span class="pe-who"></span>'}
                ${couple ? `<div class="pe-steps" role="tablist">${stepsHtml}</div>` : ''}
                <span class="pe-fill"></span>${walk ? `<span class="pe-count">${esc(HP.walkCount(walk.index, walk.count))}</span>` : ''}
                <button type="button" class="pe-close close-btn" aria-label="${esc(strings.buttons.close)}">&times;</button>
            </div>
            <div class="pe-steps-bar"></div>
            <div class="crop-stage pe-stage">
                <canvas class="pe-canvas" aria-hidden="true"></canvas>
                <div class="pe-other" hidden><span class="pe-other-label"></span></div>
                <div class="pe-frame" tabindex="0" role="application" aria-label="${esc(P.frameAria)}">
                    <div class="pe-shape"></div>
                    <div class="pe-grid" hidden>${gridHtml}</div>
                </div>
                <div class="pe-keep-label" hidden>${esc(P.keepStage)}</div>
                <div class="pe-bar"></div>
            </div>
            <div class="pe-panel">
                <section class="pe-sec pe-preview">
                    <h3 class="pe-sec-title">${esc(P.preview)}</h3>
${previewHtml}
                </section>
                <div class="pe-choice" hidden></div>
                <div class="pe-notes"></div>
                ${house && input.alsoResearch ? outputSwitchHtml('house-material', HP.alsoResearch, HP.alsoResearchHint, false).replace('class="osw-row"', 'class="osw-row pe-osw"') : ''}
                <div class="sel-seg pe-seg">
                    <button type="button" class="sel-opt" data-sel-form="seg" data-slider="zoom" aria-pressed="true">${esc(P.zoom)}</button>
                    <button type="button" class="sel-opt" data-sel-form="seg" data-slider="straighten" aria-pressed="false">${esc(P.straighten)}</button>
                </div>
                <div class="pe-slot"></div>
                <section class="pe-sec pe-rotate"><h3 class="pe-sec-title">${esc(P.rotate)}</h3></section>
                <section class="pe-sec pe-straight"><h3 class="pe-sec-title">${esc(P.straighten)}</h3></section>
                <div class="pe-actions"></div>
            </div>
            <div class="crop-footer pe-foot">
                <span class="pe-keys">${esc(input.keysText ?? P.keys)}</span>
                <div class="pe-buttons"></div>
            </div>
        </div>
        <div class="pe-live" aria-live="polite"></div>`, house ? 'pe-overlay pe-house' : 'pe-overlay');

    const q = <T extends HTMLElement>(sel: string): T => overlay.querySelector<T>(sel)!;
    const dialog = q<HTMLDivElement>('.pe-dialog');
    const head = q<HTMLDivElement>('.pe-head');
    const h2 = q<HTMLHeadingElement>('#pe-title');
    const stepsBar = q<HTMLDivElement>('.pe-steps-bar');
    const stepsEl = overlay.querySelector<HTMLDivElement>('.pe-steps');
    const fill = q<HTMLSpanElement>('.pe-fill');
    const closeBtn = q<HTMLButtonElement>('.pe-close');
    const stage = q<HTMLDivElement>('.pe-stage');
    const canvas = q<HTMLCanvasElement>('.pe-canvas');
    const frame = q<HTMLDivElement>('.pe-frame');
    const shape = q<HTMLDivElement>('.pe-shape');
    const grid = q<HTMLDivElement>('.pe-grid');
    const other = q<HTMLDivElement>('.pe-other');
    /** The other people's frames on the photo (spec 188 §6), one element each, made on first need. */
    const frameEls: HTMLDivElement[] = [];
    const keepLabel = q<HTMLDivElement>('.pe-keep-label');
    const bar = q<HTMLDivElement>('.pe-bar');
    const panel = q<HTMLDivElement>('.pe-panel');
    const choice = q<HTMLDivElement>('.pe-choice');
    const notes = q<HTMLDivElement>('.pe-notes');
    const seg = q<HTMLDivElement>('.pe-seg');
    const slot = q<HTMLDivElement>('.pe-slot');
    const rotateSec = q<HTMLElement>('.pe-rotate');
    const straightSec = q<HTMLElement>('.pe-straight');
    const actions = q<HTMLDivElement>('.pe-actions');
    const footButtons = q<HTMLDivElement>('.pe-buttons');
    const live = q<HTMLDivElement>('.pe-live');
    // A house's own photo: "Also to the research as house material" (§4), read at Done.
    const osw = overlay.querySelector<HTMLElement>('.pe-osw');
    if (osw) bindOutputSwitches(osw);
    const avCanvas = overlay.querySelector<HTMLCanvasElement>('.pe-av');
    const avCurrent = overlay.querySelector<HTMLImageElement>('.pe-av-current');
    const cardEl = overlay.querySelector<HTMLDivElement>('.pe-card-box .person-card');

    // ---------- the controls (one of each, put where the layout wants them) ----------
    const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, html = ''): HTMLElementTagNameMap[K] => {
        const el = document.createElement(tag);
        el.className = cls;
        if (html) el.innerHTML = html;
        return el;
    };
    const iconBtn = (cls: string, glyph: string, label: string): HTMLButtonElement => {
        const b = make('button', `pe-icon ${cls}`, glyph);
        b.type = 'button';
        b.title = label;
        b.setAttribute('aria-label', label);
        return b;
    };
    const zoomRow = make('div', 'pe-zoom');
    const zoomOut = iconBtn('pe-zoom-out', '−', strings.crop.zoomOut);
    const zoomIn = iconBtn('pe-zoom-in', '+', strings.crop.zoomIn);
    const zoomRange = make('input', 'pe-zoom-range');
    zoomRange.type = 'range';
    zoomRange.setAttribute('aria-label', P.zoom);
    const pct = make('span', 'pe-pct');
    zoomRow.append(zoomOut, zoomRange, zoomIn, pct);
    const barDivider = make('span', 'pe-bar-div');
    const resetBtn = make('button', 'pe-icon pe-reset', esc(P.reset));
    resetBtn.type = 'button';

    const angleRow = make('div', 'pe-angle');
    const angleRange = make('input', 'pe-angle-range');
    angleRange.type = 'range';
    angleRange.min = String(-PORTRAIT_MAX_ANGLE);
    angleRange.max = String(PORTRAIT_MAX_ANGLE);
    angleRange.step = String(PORTRAIT_ANGLE_STEP);
    angleRange.setAttribute('aria-label', P.straighten);
    const deg = make('span', 'pe-deg');
    angleRow.append(angleRange, deg);
    const straightHint = make('p', 'pe-hint', esc(P.straightenHint));

    const rotRow = make('div', 'pe-row pe-rot-row');
    const rotL = iconBtn('pe-rot-l', '↺', strings.crop.rotateLeft);
    const rotR = iconBtn('pe-rot-r', '↻', strings.crop.rotateRight);
    const mirrorBtn = make('button', 'pe-icon pe-mirror');
    mirrorBtn.type = 'button';
    mirrorBtn.title = P.mirror;
    mirrorBtn.innerHTML = `<span aria-hidden="true">⇋</span> <span class="pe-mirror-label">${esc(P.mirror)}</span>`;
    rotRow.append(rotL, rotR, mirrorBtn);

    const cancelBtn = make('button', 'pe-cancel', esc(walk ? strings.buttons.close : strings.buttons.cancel));
    cancelBtn.type = 'button';
    const skipBtn = make('button', 'secondary pe-skip', esc(walk ? HP.walkSkip : P.skip));
    skipBtn.type = 'button';
    const primaryBtn = make('button', 'primary pe-primary');
    primaryBtn.type = 'button';
    // On the phone Skip and the primary button stay together: a row too narrow for them beside the turn buttons
    // takes them to a line of their own (German "Speichern und weiter" at 390 px).
    const goRow = make('div', 'pe-go');

    // ---------- a street snapshot's source and date, a walk's house and its street view (spec 145 T28 §3, §4) ----------
    const keysEl = q<HTMLSpanElement>('.pe-keys');
    const countEl = overlay.querySelector<HTMLSpanElement>('.pe-count');
    const snap: PortraitSnapshotResult = {
        pick: snapshot?.pick === 'mapy' && !snapshot.mapy ? 'google' : snapshot?.pick ?? 'google',
        other: snapshot?.other ?? '', taken: snapshot?.taken ?? '',
    };
    let otherInput: HTMLInputElement | null = null;
    let dateInput: HTMLInputElement | null = null;
    let dateHint: HTMLParagraphElement | null = null;
    let srcdate: HTMLDivElement | null = null;
    const setPick = (pick: SnapshotPick): void => {
        snap.pick = pick;
        srcdate?.querySelectorAll<HTMLButtonElement>('[data-src]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.src === pick)));
        if (otherInput) otherInput.hidden = pick !== 'other';
    };
    /** The date as written, checked: stored as "2023" / "2023-06"; another form shows the error under the field. */
    const dateOk = (): boolean => {
        if (!dateInput || !dateHint) return true;
        const parsed = parseSnapshotDate(dateInput.value);
        const bad = parsed === null;
        dateHint.textContent = bad ? HP.dateErr : HP.dateHint;
        dateHint.classList.toggle('is-err', bad);
        if (bad) dateInput.setAttribute('aria-invalid', 'true'); else dateInput.removeAttribute('aria-invalid');
        if (parsed !== null) snap.taken = parsed;
        return !bad;
    };
    if (snapshot) {
        const opt = (id: SnapshotPick, label: string): string =>
            `<button type="button" class="sel-opt" data-sel-form="seg" data-src="${id}" aria-pressed="${snap.pick === id}">${esc(label)}</button>`;
        srcdate = make('div', 'pe-srcdate', `
            <section class="pe-sec pe-src"><h3 class="pe-sec-title" id="pe-src-t">${esc(HP.srcTitle)}</h3>
                <div class="sel-seg pe-src-seg" role="group" aria-labelledby="pe-src-t">${opt('google', HP.streetGoogle)}${snapshot.mapy ? opt('mapy', HP.streetMapy) : ''}${opt('other', HP.srcOther)}</div>
                <input type="text" class="pe-input pe-src-other" autocomplete="off" aria-label="${esc(HP.srcOtherPh)}" placeholder="${esc(HP.srcOtherPh)}"></section>
            <section class="pe-sec pe-date"><label class="pe-sec-title" for="pe-date-in">${esc(HP.dateTitle)}</label>
                <input type="text" id="pe-date-in" class="pe-input pe-input--short" inputmode="numeric" autocomplete="off" placeholder="${esc(HP.datePh)}" aria-describedby="pe-date-hint">
                <p class="pe-hint" id="pe-date-hint">${esc(HP.dateHint)}</p></section>`);
        otherInput = srcdate.querySelector<HTMLInputElement>('.pe-src-other');
        dateInput = srcdate.querySelector<HTMLInputElement>('#pe-date-in');
        dateHint = srcdate.querySelector<HTMLParagraphElement>('#pe-date-hint');
        if (otherInput) otherInput.value = snap.other;
        if (dateInput) dateInput.value = snap.taken ? formatTaken(snap.taken) : '';
        // The error goes once the date reads right again.
        dateInput?.addEventListener('input', () => { if (dateHint?.classList.contains('is-err')) dateOk(); });
        srcdate.querySelectorAll<HTMLButtonElement>('[data-src]').forEach(b => b.addEventListener('click', () => {
            setPick((b.dataset.src as SnapshotPick) ?? 'google');
            if (snap.pick === 'other') otherInput?.focus();
        }));
        setPick(snap.pick);
    }
    let walkStreet: HTMLElement | null = null;
    let emptyEl: HTMLDivElement | null = null;
    let emptyPaste: HTMLButtonElement | null = null;
    // Set once the promise exists: a picture pasted or picked loads into the open editor.
    let load: (picture: Blob) => void = () => {};
    if (walk) {
        const h = walk.house;
        const houseSec = make('section', 'pe-sec pe-walk-house', `<div class="pe-walk-n">${esc(h.title)}</div>`
            + (h.name ? `<div class="pe-walk-name">${esc(strings.materials.quoted(h.name))}</div>` : '')
            + `<div class="pe-walk-state">${h.top ? `<img class="pe-thumb" ${imgSrcAttr(h.top)} alt="">` : ''}`
            + `<span>${esc(h.state === 'top' ? HP.walkStateTop : HP.walkStateNone)}</span></div>`);
        walkStreet = make('section', 'pe-sec pe-walk-street hp');
        panel.prepend(houseSec, walkStreet);
        // A link opened: the snapshot pasted afterwards comes from there.
        walkStreet.addEventListener('click', (e) => {
            const a = (e.target as Element).closest<HTMLAnchorElement>('a[data-pano]');
            if (!a) return;
            const id = a.dataset.pano ?? '';
            setPick(id === 'mapy' && snapshot?.mapy ? 'mapy' : 'google');
            walk.onPano?.(id, a.href, a.textContent?.replace(/\s*\u2197$/, '') ?? '');
        });
        const k = pasteKeyText(walk.os);
        emptyEl = make('div', 'pe-empty', `<p>${walk.os === 'touch' ? esc(HP.walkEmptyTouch)
            : `${esc(HP.walkEmpty)} <span class="kbd">${esc(k)}</span>`}</p>`);
        emptyPaste = make('button', 'pe-icon pe-empty-paste', esc(HP.streetPaste));
        emptyPaste.type = 'button';
        emptyEl.append(emptyPaste);
        stage.append(emptyEl);
        emptyPaste.addEventListener('click', () => walk.pickSnapshot(picture => load(picture)));
    }
    if (srcdate) (walkStreet ?? notes).after(srcdate);
    /** A walk's stage without a picture yet: the empty place, the steps open, Save and next off. */
    const setEmpty = (on: boolean): void => {
        empty = on;
        dialog.classList.toggle('is-empty', on);
        if (emptyEl) emptyEl.hidden = !on;
        if (walk && walkStreet) walkStreet.innerHTML = walk.streetHtml(on ? 'open' : 'closed');
        if (walk) keysEl.textContent = on ? HP.walkKeys(pasteKeyText(walk.os)) : (input.keysText ?? P.keys);
        primaryBtn.disabled = on;
    };

    // ---------- geometry ----------
    const coarse = (): boolean => window.matchMedia('(pointer: coarse)').matches;
    let geo = { side: 200, cx: 100, cy: 100 };
    let stageW = 0, stageH = 0;
    const view = (): PortraitView => states[index].view;
    const keepOn = (): boolean => states[index].keep === true;

    const measure = (): void => {
        stageW = stage.clientWidth;
        stageH = stage.clientHeight;
        geo = portraitFrameGeometry(layout, stageW, stageH, coarse() ? 64 : 56);
        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.max(1, Math.round(stageW * dpr));
        canvas.height = Math.max(1, Math.round(stageH * dpr));
        const F = geo.side;
        frame.style.left = `${geo.cx - F / 2}px`;
        frame.style.top = `${geo.cy - F / 2}px`;
        frame.style.width = `${F}px`;
        frame.style.height = `${F}px`;
        // The card's rounded square: 12 px of an 80 px avatar (0.15 of the side).
        shape.style.borderRadius = portraitFrameRadius(frameShape, F);
        keepLabel.style.left = `${geo.cx - F / 2 + 24}px`;
        keepLabel.style.width = `${Math.max(60, F - 48)}px`;
        keepLabel.style.top = `${geo.cy + F / 2 - 84}px`;
    };

    /** The original's pixels onto the stage (CSS px), the frame's square at `geo`. */
    const stageMatrix = (v: PortraitView): AffineMatrix => {
        const m = portraitViewMatrix(v, W, H, geo.side);
        return [m[0], m[1], m[2], m[3], m[4] + geo.cx - geo.side / 2, m[5] + geo.cy - geo.side / 2];
    };

    // The portrait as Done would save it (from the working copy), redrawn once a frame.
    const out = document.createElement('canvas');
    out.width = PHOTO_SIZE;
    out.height = PHOTO_SIZE;
    const drawPortrait = (target: HTMLCanvasElement, v: PortraitView, src: CanvasImageSource): void => {
        const ctx = target.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        // The frame off the photo's edge: the neutral fill (as Done bakes it).
        ctx.fillStyle = PORTRAIT_EMPTY_FILL;
        ctx.fillRect(0, 0, target.width, target.height);
        ctx.imageSmoothingQuality = 'high';
        ctx.setTransform(...portraitViewMatrix(v, W, H, target.width));
        // JPEG has no alpha: a transparent PNG is saved on white (§10).
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, W, H);
        ctx.drawImage(src, 0, 0, W, H);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
    };

    const drawStage = (): void => {
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const dpr = window.devicePixelRatio || 1;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        // The frame's square off the photo's edge shows what the portrait
        // will hold there (the neutral fill); the stage around it stays.
        ctx.fillStyle = PORTRAIT_EMPTY_FILL;
        ctx.fillRect((geo.cx - geo.side / 2) * dpr, (geo.cy - geo.side / 2) * dpr, geo.side * dpr, geo.side * dpr);
        const m = stageMatrix(view());
        ctx.setTransform(m[0] * dpr, m[1] * dpr, m[2] * dpr, m[3] * dpr, m[4] * dpr, m[5] * dpr);
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, W, H);
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(work, 0, 0, W, H);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
    };

    /** The other partner's frame, dashed, once that step has been shown (§7). */
    const drawOther = (): void => {
        const j = index === 0 ? 1 : 0;
        const o = couple ? states[j] : undefined;
        if (!o || states.length < 2 || !o.visited || o.status === 'skipped' || o.keep === true) { other.hidden = true; return; }
        const ov = o.view;
        const toPage = portraitPageMatrix(W, H, ov.quarterTurns, ov.mirror);
        const back = invertMatrix(toPage);
        if (!back) { other.hidden = true; return; }
        const orig = applyMatrix(back, ov.cx, ov.cy);
        const pt = applyMatrix(stageMatrix(view()), orig.x, orig.y);
        const page = portraitPageSize(W, H, ov.quarterTurns);
        const side = (Math.min(page.width, page.height) / ov.zoom) * portraitScale(view(), W, H, geo.side);
        const left = pt.x - side / 2, top = pt.y - side / 2;
        if (left + side < 0 || top + side < 0 || left > stageW || top > stageH) { other.hidden = true; return; }
        other.hidden = false;
        other.style.left = `${left}px`;
        other.style.top = `${top}px`;
        other.style.width = `${side}px`;
        other.style.height = `${side}px`;
        other.style.borderRadius = portraitFrameRadius(frameShape, side);
        q<HTMLSpanElement>('.pe-other-label').textContent = subjectName(portraitStepSubject(input.steps[j]));
    };

    /** Other people's confirmed frames on the photo (spec 188 §6), dashed with their names, as the partner's frame. */
    const drawFrames = (): void => {
        const list = input.steps[index]?.others ?? [];
        const m = stageMatrix(view());
        list.forEach((f, i) => {
            let el = frameEls[i];
            if (!el) {
                el = document.createElement('div');
                el.className = 'pe-other pe-other-frame';
                el.hidden = true;
                const label = document.createElement('span');
                label.className = 'pe-other-label';
                el.appendChild(label);
                stage.insertBefore(el, frame);
                frameEls[i] = el;
            }
            // The corners on the stage (the photo may be turned or mirrored): their bounding box.
            const pts = [[f.x, f.y], [f.x + f.w, f.y], [f.x, f.y + f.h], [f.x + f.w, f.y + f.h]].map(([fx, fy]) => applyMatrix(m, fx * W, fy * H));
            const left = Math.min(...pts.map(p => p.x)), right = Math.max(...pts.map(p => p.x));
            const top = Math.min(...pts.map(p => p.y)), bottom = Math.max(...pts.map(p => p.y));
            if (right < 0 || bottom < 0 || left > stageW || top > stageH) { el.hidden = true; return; }
            el.hidden = false;
            el.style.left = `${left}px`;
            el.style.top = `${top}px`;
            el.style.width = `${right - left}px`;
            el.style.height = `${bottom - top}px`;
            el.style.borderRadius = portraitFrameRadius(frameShape, Math.min(right - left, bottom - top));
            el.firstElementChild!.textContent = f.name;
        });
        for (let i = list.length; i < frameEls.length; i++) frameEls[i].hidden = true;
    };

    const drawPreviews = (): void => {
        drawPortrait(out, view(), work);
        overlay.querySelectorAll<HTMLCanvasElement>('.pe-live-canvas').forEach(c => {
            const ctx = c.getContext('2d');
            if (!ctx) return;
            ctx.clearRect(0, 0, c.width, c.height);
            ctx.imageSmoothingQuality = 'high';
            // A 4 : 5 box (family pages) shows the square cut at its sides.
            const s = Math.max(c.width, c.height);
            ctx.drawImage(out, (c.width - s) / 2, (c.height - s) / 2, s, s);
        });
    };

    // ---------- the screen reader ----------
    let liveTimer: number | undefined;
    const announce = (text: string): void => {
        window.clearTimeout(liveTimer);
        liveTimer = window.setTimeout(() => { live.textContent = text; }, LIVE_DELAY_MS);
    };

    /** The controls' values from the view (sliders, %, °, Mirror). */
    const syncControls = (): void => {
        const v = view();
        const range = portraitZoomRange(W, H, v.angle);
        // Down: the slider's lowest step reaches the whole photo in the frame (the zoom is clamped to it).
        zoomRange.min = String(Math.floor(range.min * 100));
        zoomRange.max = String(Math.round(range.max * 100));
        zoomRange.step = '1';
        const p = Math.round(v.zoom * 100);
        zoomRange.value = String(p);
        zoomRange.setAttribute('aria-valuetext', `${p} %`);
        pct.textContent = `${p} %`;
        angleRange.value = String(v.angle);
        const a = formatPortraitAngle(v.angle, lang);
        angleRange.setAttribute('aria-valuetext', a);
        deg.textContent = a;
        mirrorBtn.setAttribute('aria-pressed', String(v.mirror));
        const keep = keepOn();
        for (const el of [zoomOut, zoomIn, zoomRange, resetBtn, angleRange, rotL, rotR, mirrorBtn]) el.disabled = keep;
        stage.classList.toggle('is-keep', keep);
        keepLabel.hidden = !keep;
        if (avCanvas) avCanvas.hidden = keep;
        if (avCurrent) avCurrent.hidden = !keep;
        if (keep && avCurrent) setImageSource(avCurrent, input.steps[index].current ?? '');
        // The small-photo note follows the zoom.
        const smallNote = notes.querySelector<HTMLElement>('.pe-note-small');
        if (smallNote) smallNote.hidden = squareOnly || keep || !isSmallPortrait(portraitCropFromView(v, W, H), W, H);
    };

    let frameReq = 0;
    const draw = (): void => {
        syncControls();
        if (frameReq) return;
        frameReq = requestAnimationFrame(() => {
            frameReq = 0;
            if (empty) return;
            drawStage();
            drawOther();
            drawFrames();
            drawPreviews();
        });
    };

    const setView = (v: PortraitView, say?: 'zoom' | 'angle'): void => {
        if (keepOn()) return;
        states = states.map((s, i) => i === index ? { ...s, view: v } : s);
        draw();
        if (say === 'zoom') announce(P.liveZoom(Math.round(v.zoom * 100)));
        if (say === 'angle') announce(P.liveAngle(formatPortraitAngle(v.angle, lang)));
    };
    const zoomTo = (z: number, anchor?: { x: number; y: number }): void =>
        setView(zoomPortraitView(view(), z, W, H, anchor ? { ...anchor, framePx: geo.side } : undefined), 'zoom');
    const reset = (): void => setView(openingViews[index] ?? defaultPortraitView(W, H), 'zoom');
    const turn = (d: 1 | -1): void => setView(turnPortraitView(view(), d, W, H));
    const straighten = (a: number): void => setView(straightenPortraitView(view(), a, W, H), 'angle');

    /** A name too long for one row goes on rows at the smaller size, as the tree's Normal card shows it whole (T40, 10h). */
    const fitPreviewName = (): void => {
        const nameText = overlay.querySelector<HTMLSpanElement>('.pe-card-box .name-text');
        if (!nameText) return;
        const nameEl = nameText.parentElement!;
        nameEl.classList.remove('pe-name-rows');
        nameText.style.whiteSpace = 'nowrap';
        if (nameText.clientWidth > 0 && nameText.scrollWidth > nameText.clientWidth + 1) nameEl.classList.add('pe-name-rows');
        nameText.style.whiteSpace = '';
    };
    // Measured in the fallback font before the card fonts are in: once more when they are.
    void document.fonts?.ready.then(() => { if (overlay.isConnected) fitPreviewName(); });

    // ---------- the step's panel: who, Keep / Replace, notes ----------
    const renderStep = (): void => {
        const step = input.steps[index];
        const st = states[index];
        const subject = portraitStepSubject(step);
        const who = overlay.querySelector<HTMLSpanElement>('.pe-who');
        if (who) who.textContent = `· ${walk ? walk.town : subjectName(subject)}`;
        if (subject.kind === 'person' && cardEl) {
            const person = subject.person;
            cardEl.classList.remove('male', 'female', 'unknown');
            cardEl.classList.add(person.gender === 'male' || person.gender === 'female' ? person.gender : 'unknown');
            q<HTMLSpanElement>('.pe-card-box .name-text').textContent = shownName(person);
            fitPreviewName();
            const years = cardYears(person);
            const meta = q<HTMLSpanElement>('.pe-card-box .meta-text');
            meta.textContent = years;
            meta.parentElement!.hidden = !years;
        } else if (subject.kind === 'house') {
            // The row as the Houses list draws it: the number, the name after the farm, the years and the surnames.
            const h = subject.house;
            q<HTMLElement>('.pe-house-n').textContent = houseLabel(h.text);
            const hn = q<HTMLSpanElement>('.pe-house-row .hn');
            hn.textContent = subject.name ?? '';
            hn.hidden = !subject.name;
            q<HTMLSpanElement>('.pe-house-row .per').textContent = h.period
                ? (h.period.from === h.period.to ? String(h.period.from) : `${h.period.from}–${h.period.to}`) : '';
            q<HTMLSpanElement>('.pe-house-row .seq').textContent = h.surnames.join(' → ');
        }
        stepsEl?.querySelectorAll<HTMLButtonElement>('.pe-step').forEach((b, i) => {
            const s = states[i];
            const on = i === index;
            b.setAttribute('aria-selected', String(on));
            b.tabIndex = on ? 0 : -1;
            b.setAttribute('aria-label', P.stepAria(i + 1, states.length, subjectName(portraitStepSubject(input.steps[i]))));
            const skipped = portraitStepShownSkipped(s);
            b.querySelector<HTMLElement>('.pe-step-num')!.textContent = !on && s.status === 'done' && !skipped ? '✓' : String(i + 1);
            b.querySelector<HTMLElement>('.pe-step-skipped')!.hidden = !skipped;
        });

        // Keep / Replace: a couple's partner who has a portrait (§7).
        choice.hidden = st.keep === null;
        if (st.keep !== null) {
            const tile = (keep: boolean, titleText: string, sub: string, thumb: string) => `
                <button type="button" class="sel-opt pe-tile" data-sel-form="tile" role="radio" aria-checked="${st.keep === keep}" data-keep="${keep ? 1 : 0}">
                    <span class="pe-radio" aria-hidden="true"></span>
                    <span class="pe-tile-text"><span class="pe-tile-title">${esc(titleText)}</span><span class="pe-tile-sub">${esc(sub)}</span></span>
                    ${thumb}
                </button>`;
            choice.innerHTML = `
                <div class="pe-choice-title">${esc(P.hasPortrait(subjectName(subject)))}</div>
                <div class="pe-tiles" role="radiogroup" aria-label="${esc(P.hasPortrait(subjectName(subject)))}">
                    ${tile(true, P.keep, P.keepSub, `<img class="pe-thumb" ${imgSrcAttr(step.current ?? '')} alt="">`)}
                    ${tile(false, P.replace, P.replaceSub, `<canvas class="pe-thumb pe-live-canvas" width="72" height="72"></canvas>`)}
                </div>`;
            choice.querySelectorAll<HTMLButtonElement>('.pe-tile').forEach(b => b.addEventListener('click', () => {
                const keep = b.dataset.keep === '1';
                states = states.map((s, i) => i === index ? { ...s, keep } : s);
                renderStep();
                choice.querySelector<HTMLButtonElement>(`.pe-tile[data-keep="${keep ? 1 : 0}"]`)?.focus();
            }));
        } else {
            choice.innerHTML = '';
        }

        // The notes (§2, §4, §7, §10).
        const parts: string[] = [];
        if (!couple && step.current && snapshot?.keepTop) {
            // A street snapshot over the view from above (spec 145 T28 §3): the view from above stays, a plain line.
            parts.push(`<p class="pe-hint pe-keep-top">${esc(HP.keepTop)}</p>`);
        } else if (!couple && step.current) {
            parts.push(`<div class="pe-note pe-note-replace"><span>${esc(house ? HP.replaceNote : P.replaceNote)}</span>
                <div class="pe-pair">
                    <figure><img class="pe-thumb44" ${imgSrcAttr(step.current)} alt=""><figcaption>${esc(P.current)}</figcaption></figure>
                    <span class="pe-arrow" aria-hidden="true">→</span>
                    <figure><canvas class="pe-thumb44 pe-live-canvas" width="88" height="88"></canvas><figcaption>${esc(P.newOne)}</figcaption></figure>
                </div></div>`);
        }
        if (squareOnly) {
            parts.push(`<div class="pe-note pe-note-original"><span>${esc(P.noOriginal)}</span>${input.onChooseAgain
                ? `<button type="button" class="link-button pe-choose-again">${esc(P.chooseAgain)}</button>` : ''}</div>`);
        }
        if (!squareOnly) parts.push(`<div class="pe-note is-warn pe-note-small" hidden>${esc(house ? HP.small : P.small)}</div>`);
        if (couple && input.steps.length === 1) parts.push(`<div class="pe-note pe-note-single">${esc(P.single)}</div>`);
        notes.innerHTML = parts.join('');
        notes.hidden = parts.length === 0;
        notes.querySelector<HTMLButtonElement>('.pe-choose-again')?.addEventListener('click', () => {
            finish(null);
            input.onChooseAgain?.();
        });

        // The footer (§7): Skip, Next › / Done.
        const f = portraitFooter(states, index, couple);
        skipBtn.hidden = !walk && !f.skip;
        primaryBtn.textContent = f.primary === 'next' ? `${P.next} ›` : input.primaryLabel ?? P.done;
        primaryBtn.dataset.action = f.primary;
        primaryBtn.disabled = empty;
        draw();
    };

    // ---------- the layout (§9): one set of controls, placed per layout ----------
    const arrange = (): void => {
        layout = currentLayout();
        dialog.dataset.layout = layout;
        overlay.classList.toggle('pe-full', layout !== 'wide');
        const wide = layout === 'wide';
        cancelBtn.className = wide ? 'secondary pe-cancel' : 'pe-cancel pe-cancel-text';
        if (wide) {
            if (stepsEl) h2.after(head.querySelector('.pe-sep')!, stepsEl);
            bar.replaceChildren(zoomRow, barDivider, resetBtn);
            rotateSec.append(rotRow);
            straightSec.append(angleRow, straightHint);
            footButtons.replaceChildren(cancelBtn, skipBtn, primaryBtn);
            slot.replaceChildren();
            actions.replaceChildren();
        } else {
            head.prepend(cancelBtn);
            if (stepsEl) stepsBar.append(stepsEl);
            bar.replaceChildren();
            straightHint.remove();
            slot.replaceChildren(zoomRow, angleRow);
            footButtons.replaceChildren();
            if (layout === 'phone') {
                goRow.replaceChildren(skipBtn, primaryBtn);
                actions.replaceChildren(rotRow, goRow);
            } else {
                (countEl ?? fill).after(skipBtn, primaryBtn);
                actions.replaceChildren(rotRow);
            }
        }
        zoomRow.hidden = !wide && phoneSlider !== 'zoom';
        angleRow.hidden = !wide && phoneSlider !== 'straighten';
        seg.querySelectorAll<HTMLButtonElement>('[data-slider]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.slider === phoneSlider)));
        measure();
        draw();
    };

    // ---------- pointer: drag, two fingers, wheel, double click / tap ----------
    const pointers = new Map<number, { x: number; y: number }>();
    let last: { x: number; y: number } | null = null;
    let pinch: { dist: number; view: PortraitView } | null = null;
    let tap: { t: number; x: number; y: number; moved: boolean } | null = null;
    let lastTap: { t: number; x: number; y: number } | null = null;
    /** A client point as the offset from the frame's centre. */
    const fromCentre = (x: number, y: number): { x: number; y: number } => {
        const r = stage.getBoundingClientRect();
        return { x: x - r.left - geo.cx, y: y - r.top - geo.cy };
    };
    const onBar = (e: Event): boolean => !!(e.target as HTMLElement).closest('.pe-bar');

    stage.addEventListener('pointerdown', (e) => {
        if (empty || onBar(e) || e.button > 0) return;
        e.preventDefault();
        frame.focus({ preventScroll: true });
        if (keepOn()) return;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        try { stage.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ }
        if (pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            pinch = { dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), view: view() };
            last = null;
            tap = null;
        } else if (pointers.size === 1) {
            last = { x: e.clientX, y: e.clientY };
            tap = { t: performance.now(), x: e.clientX, y: e.clientY, moved: false };
            stage.classList.add('is-dragging');
        }
    });
    stage.addEventListener('pointermove', (e) => {
        if (!pointers.has(e.pointerId)) return;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch && pointers.size === 2) {
            const [a, b] = [...pointers.values()];
            const dist = Math.hypot(a.x - b.x, a.y - b.y);
            const anchor = fromCentre((a.x + b.x) / 2, (a.y + b.y) / 2);
            setView(zoomPortraitView(pinch.view, pinch.view.zoom * dist / pinch.dist, W, H, { ...anchor, framePx: geo.side }), 'zoom');
            return;
        }
        if (!last) return;
        const dx = e.clientX - last.x, dy = e.clientY - last.y;
        last = { x: e.clientX, y: e.clientY };
        if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 8) tap.moved = true;
        if (dx || dy) setView(panPortraitView(view(), dx, dy, geo.side, W, H));
    });
    const endPointer = (e: PointerEvent): void => {
        if (!pointers.delete(e.pointerId)) return;
        if (pointers.size < 2) pinch = null;
        const rest = [...pointers.values()][0];
        last = rest ? { ...rest } : null;
        if (pointers.size === 0) stage.classList.remove('is-dragging');
        // A double tap on a touch screen: the default crop (dblclick covers the mouse).
        if (e.type === 'pointerup' && e.pointerType !== 'mouse' && tap && !tap.moved && pointers.size === 0) {
            const now = performance.now();
            if (lastTap && now - lastTap.t < DOUBLE_TAP_MS && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < DOUBLE_TAP_PX) {
                lastTap = null;
                reset();
            } else {
                lastTap = { t: now, x: e.clientX, y: e.clientY };
            }
        }
        tap = null;
    };
    stage.addEventListener('pointerup', endPointer);
    stage.addEventListener('pointercancel', endPointer);
    stage.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (empty || keepOn() || onBar(e)) return;
        zoomTo(view().zoom * (e.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP), fromCentre(e.clientX, e.clientY));
    }, { passive: false });
    stage.addEventListener('dblclick', (e) => { if (!empty && !onBar(e) && !keepOn()) reset(); });

    // ---------- the controls ----------
    zoomOut.addEventListener('click', () => zoomTo(view().zoom / ZOOM_STEP));
    zoomIn.addEventListener('click', () => zoomTo(view().zoom * ZOOM_STEP));
    zoomRange.addEventListener('input', () => zoomTo(Number(zoomRange.value) / 100));
    resetBtn.addEventListener('click', reset);
    rotL.addEventListener('click', () => turn(-1));
    rotR.addEventListener('click', () => turn(1));
    mirrorBtn.addEventListener('click', () => setView(mirrorPortraitView(view(), W, H)));
    angleRange.addEventListener('input', () => straighten(Number(angleRange.value)));
    angleRange.addEventListener('dblclick', () => straighten(0));
    // The grid while straightening (dragged or focused).
    let gridDrag = false;
    const showGrid = (): void => { grid.hidden = !(gridDrag || document.activeElement === angleRange); };
    angleRange.addEventListener('pointerdown', () => { gridDrag = true; showGrid(); });
    angleRange.addEventListener('focus', showGrid);
    angleRange.addEventListener('blur', showGrid);
    window.addEventListener('pointerup', () => { if (gridDrag) { gridDrag = false; showGrid(); } });
    seg.querySelectorAll<HTMLButtonElement>('[data-slider]').forEach(b => b.addEventListener('click', () => {
        phoneSlider = b.dataset.slider === 'straighten' ? 'straighten' : 'zoom';
        arrange();
    }));
    stepsEl?.querySelectorAll<HTMLButtonElement>('.pe-step').forEach(b => b.addEventListener('click', () => goTo(Number(b.dataset.step))));

    const goTo = (i: number): void => {
        if (i < 0 || i >= states.length || i === index) return;
        index = i;
        states = states.map((s, k) => k === i ? { ...s, visited: true } : s);
        renderStep();
    };

    // ---------- the result ----------
    return new Promise<PortraitEditorResult | null>((resolve) => {
        let busy = false;
        const onResize = (): void => arrange();
        // The panel's content changes the stage's size (a phone: Keep / Replace, notes): the frame follows.
        let lastSize = '';
        const stageObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
            const size = `${stage.clientWidth}x${stage.clientHeight}`;
            if (size === lastSize) return;
            lastSize = size;
            measure();
            draw();
        });
        stageObserver?.observe(stage);
        const queries = [window.matchMedia(MQ_MOBILE), window.matchMedia(MQ_PHONE_LANDSCAPE)];
        const finishImpl = (result: PortraitEditorResult | null): void => {
            if (settled) return;
            settled = true;
            unbindKeys();
            document.removeEventListener('paste', onPaste, true);
            window.removeEventListener('resize', onResize);
            stageObserver?.disconnect();
            queries.forEach(m => m.removeEventListener('change', onResize));
            window.clearTimeout(liveTimer);
            if (frameReq) cancelAnimationFrame(frameReq);
            overlay.remove();
            if (work !== bitmap && work instanceof HTMLCanvasElement) work.width = 0;
            bitmap?.close();
            opener?.focus?.();
            resolve(result);
        };
        finish = finishImpl;

        const done = async (): Promise<void> => {
            const bmp = bitmap;
            if (busy || empty || !bmp) return;
            // A date in another form: the error under the field, nothing saved (spec 145 T28 §3).
            if (snapshot && !dateOk()) { dateInput?.focus(); return; }
            busy = true;
            primaryBtn.disabled = true;
            if (states[index].status !== 'skipped') states = finishPortraitStep(states, index);
            try {
                const crops = states.map(s => portraitStepCrop(s, W, H));
                const steps: PortraitEditorResult['steps'] = [];
                for (const crop of crops) {
                    if (!crop) { steps.push(null); continue; }
                    let photo: string;
                    if (isIdentityPortrait({ fromFile, squareOnly, stepCount: states.length }, crop, W, H)) {
                        // K1.5: nothing moved — today's bytes.
                        const src = source as Blob;
                        photo = await compressPhoto(src instanceof File ? src : new File([src], 'photo', { type: src.type }), { house: !!house });
                    } else {
                        // A house's portrait as many pixels as its frame covers, up to 1200 (spec 145 T30); a person's 256.
                        const side = house ? housePortraitSide(portraitSourcePixels(crop, W, H)) : PHOTO_SIZE;
                        const c = document.createElement('canvas');
                        c.width = side;
                        c.height = side;
                        const ctx = c.getContext('2d');
                        if (!ctx) throw new Error('Canvas 2D context unavailable');
                        // The frame off the photo's edge: the neutral fill;
                        // the photo itself on white (JPEG has no alpha, §10).
                        ctx.fillStyle = PORTRAIT_EMPTY_FILL;
                        ctx.fillRect(0, 0, side, side);
                        ctx.imageSmoothingQuality = 'high';
                        ctx.setTransform(...portraitOutputMatrix(crop, W, H, side));
                        ctx.fillStyle = '#fff';
                        ctx.fillRect(0, 0, W, H);
                        ctx.drawImage(bmp, 0, 0);
                        photo = c.toDataURL('image/jpeg', PHOTO_QUALITY);
                    }
                    steps.push({ photo, crop });
                }
                const result: PortraitEditorResult = { steps };
                if (snapshot) result.snapshot = { pick: snap.pick, other: otherInput?.value.trim() ?? '', taken: snap.taken };
                if (walk) result.action = 'save';
                const also = osw ? outputSwitchOn(osw, 'house-material') : null;
                if (also !== null) result.alsoResearch = also;
                if (fromFile && steps.some(Boolean)) {
                    result.original = cropToJpeg(work, { x: 0, y: 0, w: 1, h: 1 }, ATTACHMENT_MAX_SIDE, ATTACHMENT_QUALITY).dataUrl;
                }
                finishImpl(result);
            } catch (e) {
                console.error('Portrait failed:', e);
                busy = false;
                primaryBtn.disabled = false;
            }
        };
        const next = (): void => {
            states = finishPortraitStep(states, index);
            goTo(index + 1);
            frame.focus({ preventScroll: true });
        };
        const primary = (): void => {
            if (empty) return;
            if (primaryBtn.dataset.action === 'next') next(); else void done();
        };
        const skip = (): void => {
            states = skipPortraitStep(states, index);
            if (index >= states.length - 1) void done();
            else { goTo(index + 1); frame.focus({ preventScroll: true }); }
        };

        // The keys reach the editor in the capture phase only (bindEditorKeys): the controls' own keys are here.
        const onKey = (e: KeyboardEvent): void => {
            const active = document.activeElement as HTMLElement | null;
            const arrow = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : 0;
            // A field of the panel (the source's name, the date): its own keys; Enter saves (spec 145 T28 §3).
            if (active?.classList.contains('pe-input')) {
                if (e.key === 'Enter') { e.preventDefault(); primary(); }
                return;
            }
            // The snapshot's source: the arrows move between the options (a "Line" choice, spec 046).
            if (srcdate && active?.closest('.pe-src-seg') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                e.preventDefault();
                const opts = [...srcdate.querySelectorAll<HTMLButtonElement>('[data-src]')];
                const i = Math.max(0, Math.min(opts.length - 1, opts.indexOf(active as HTMLButtonElement) + arrow));
                setPick((opts[i]?.dataset.src as SnapshotPick) ?? snap.pick);
                opts[i]?.focus();
                return;
            }
            if (active === angleRange) {
                // Shift: ±5°; the arrows alone ±0.5° and Home / End ±45° are the slider's own.
                if (arrow && e.shiftKey && !keepOn()) { e.preventDefault(); straighten(view().angle + arrow * 5); }
                if (arrow || e.key === 'Home' || e.key === 'End' || e.key === 'PageUp' || e.key === 'PageDown') return;
            }
            if (active === zoomRange && (arrow || e.key === 'Home' || e.key === 'End' || e.key === 'PageUp' || e.key === 'PageDown')) return;
            if (stepsEl && active?.classList.contains('pe-step') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                // The steps are a tablist: the arrows go to the next or previous step.
                e.preventDefault();
                const i = Math.max(0, Math.min(states.length - 1, index + arrow));
                goTo(i);
                stepsEl.querySelectorAll<HTMLButtonElement>('.pe-step')[i]?.focus();
                return;
            }
            if (e.key === 'Enter') {
                // A focused button does its own thing; anywhere else Enter is Next / Done.
                if (active && (['BUTTON', 'A', 'SUMMARY'].includes(active.tagName) || active.getAttribute('role') === 'tab')) return;
                e.preventDefault();
                primary();
                return;
            }
            if (empty || e.altKey || e.ctrlKey || e.metaKey || keepOn()) return;
            const k = e.key;
            if (k === '+' || k === '=') { e.preventDefault(); zoomTo(view().zoom * ZOOM_STEP); return; }
            if (k === '-' || k === '−' || k === '_') { e.preventDefault(); zoomTo(view().zoom / ZOOM_STEP); return; }
            if (k === '[') { e.preventDefault(); turn(-1); return; }
            if (k === ']') { e.preventDefault(); turn(1); return; }
            if (k === '0') { e.preventDefault(); reset(); return; }
            if (active !== frame) return;
            // 1 % of the frame (Shift: 10 %), the photo moving as when dragged.
            const step = geo.side * (e.shiftKey ? 0.1 : 0.01);
            const d: Record<string, [number, number]> = {
                ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
            };
            const delta = d[k];
            if (!delta) return;
            e.preventDefault();
            setView(panPortraitView(view(), delta[0], delta[1], geo.side, W, H));
        };
        const unbindKeys = bindEditorKeys(overlay, () => finishImpl(null), onKey);

        // A picture pasted into the open window (spec 145 T28 §3, §4): it replaces the snapshot; a field keeps its text.
        const loadSource = async (picture: Blob): Promise<void> => {
            let nextBitmap: ImageBitmap;
            try {
                nextBitmap = await decodeImage(picture);
            } catch (e) {
                console.error('Snapshot failed:', e);
                return;
            }
            if (settled) { nextBitmap.close(); return; }
            const oldBitmap = bitmap, oldWork = work;
            bitmap = nextBitmap;
            W = nextBitmap.width;
            H = nextBitmap.height;
            work = workOf(nextBitmap);
            source = picture;
            fromFile = true;
            states = initialPortraitSteps({ steps: input.steps, couple }, W, H);
            openingViews = states.map(s => s.view);
            if (oldWork !== oldBitmap && oldWork instanceof HTMLCanvasElement) oldWork.width = 0;
            oldBitmap?.close();
            setEmpty(false);
            renderStep();
            arrange();
            frame.focus({ preventScroll: true });
        };
        load = (picture) => { void loadSource(picture); };
        function onPaste(e: ClipboardEvent): void {
            if (!snapshot) return;
            if (e.target instanceof Element && e.target.closest(PASTE_FIELDS)) return;
            const picture = pastedImage(e);
            if (!picture) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            load(picture);
        }
        if (snapshot) document.addEventListener('paste', onPaste, true);

        cancelBtn.addEventListener('click', () => finishImpl(null));
        closeBtn.addEventListener('click', () => finishImpl(null));
        primaryBtn.addEventListener('click', primary);
        skipBtn.addEventListener('click', walk ? () => finishImpl({ steps: [], action: 'skip' }) : skip);
        window.addEventListener('resize', onResize);
        queries.forEach(m => m.addEventListener('change', onResize));

        setEmpty(empty);
        renderStep();
        arrange();
        requestAnimationFrame(() => {
            if (settled) return;
            arrange();
            // The opening focus, a frame late: a field or button focused meanwhile (a quick Save with a wrong date
            // focuses the date) keeps it.
            if (overlay.contains(document.activeElement)) return;
            (empty && emptyPaste ? emptyPaste : frame).focus({ preventScroll: true });
        });
    });

}
