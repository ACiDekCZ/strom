/**
 * The Fan view (spec 029 §1–§3, §6, §9.4–§9.5): the fan SVG filling its
 * stage with zoom and pan (FanZoom), the view's toolbar (shape, generations,
 * descendants, colours), the zoom buttons, the legend (a card; on a phone a
 * chip that opens a sheet with the colour choice) and the browser's print.
 *
 * The renderer owns the settings (persisted on the device) and the focus; it
 * hands them in through `FanViewHost` and calls `render()` whenever the view
 * is drawn. A change of focus, shape or generations starts from the whole fan;
 * colours and the legend keep the zoom.
 *
 * Interaction (§5, §1.7, §7.2, spec 158): a click, a tap, a long press, a
 * right click or Shift+F10 opens the sector's menu (a sheet on touch, a
 * context menu at the cursor with a mouse); its first item re-centres on the
 * person (the old fan grows away from the tap, the new one comes in from its
 * centre), the centre's menu steps back. Enter on a sector re-centres at once.
 * The "↺ Original person" pill returns to the person the view opened with;
 * leaving the view forgets that way back (`deactivate`). Keys move between
 * the sectors with one tab stop (roving tabindex); a repeated person shows
 * where it first appears.
 */

import type { Person, PersonId, StromData } from '../types.js';
import {
    buildFanModel, buildFanSvg, fanLineages, FanHighlight, FanModel, FanShape, FanSvgOptions, FanPortrait, fanPortraitPeople, fanPrintPortraitMinPx,
    FAN_MIN_GENERATIONS,
} from '../fan-chart.js';
import {
    FanColorMode, FanTheme, FanStyle, fanLegend, fanHasRepeats, FanLegendItem, FanRodGroup, FanRodSlot, parseFanRodSlot, fanPalette, fanRodOtherSwatch,
    fanPatternSvg, fanStyleFont,
} from '../fan-colors.js';
import { assignFanRodColors, FanRodAssignment, FanRodLegend, FanRodScope, fanRodLegend } from '../fan-rod-assign.js';
import { RodId, rodLabels, rodOf, realRodMembers, realRodSpouses } from '../lineage.js';
import { fanScreenSizes, clearFanMeasureCache, fanMeasureFor, fanNameZoomPpu, FanContent } from '../fan-labels.js';
import { IMAGES_STATE_EVENT, imageLoads } from '../image-loads.js';
import { isPendingImageUrl } from '../research-image-refs.js';
import { imgStateOf, imgPhaseDelay, smallPhoto } from './image-slot.js';
import { personInitials } from '../initials.js';
import { FanZoom, FanView as FanZoomView, FanZoomPoint } from '../fan-zoom.js';
import { fanNavNodes, fanNavMove, FanNavDir } from '../fan-nav.js';
import { fanYears } from '../fan-labels.js';
import { shownNameFull, shownNameParts } from '../person-name.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { findRelationship } from '../kinship.js';
import { syncDepthStepper } from './depth-stepper.js';
import { openFanContextMenu, coarsePointer } from './fan-menu.js';
import { syncFanLegendLift } from './legend-lift.js';
import { isMobile } from '../breakpoints.js';
import { FAN_STORAGE_KEYS } from '../storage-keys.js';
import { fanStylePreviewSvg } from '../fan-look.js';
import { isPoolRef, remoteThumbAddr } from '../image-ref.js';
import { startImageHydrator } from '../image-src.js';

export interface FanViewSettings {
    /** Rings drawn ("All" already counted for the person in the centre). */
    generations: number;
    /** The choice is "All". */
    allGenerations?: boolean;
    /** The ring of the furthest known ancestor of the person in the centre: the last number offered. */
    knownGenerations?: number;
    descGenerations: number;
    shape: FanShape;
    colorMode: FanColorMode;
    /** The style of the drawing (spec 118 §4); default colour. */
    style?: FanStyle;
    /** Which family lines are coloured (spec 118 §2); default all. */
    rodScope?: FanRodScope;
    /** What the sectors write besides the names (spec 118 §5); default years. */
    content?: FanContent;
    /** Portraits (spec 118 §6, K2.7–K2.8): in every sector large enough at the current zoom; default off. */
    portraits?: boolean;
}

/**
 * A person's portrait in the fan (spec 118 §6): the stored photo (a data
 * URL or a pooled image's reference, never the stand-in of an image still
 * on its way); with `live`, the
 * cards' states of a load of images (spec 116): on its way = the initials
 * under the veil (or the stored photo under it), failed without a photo =
 * none. `live` false (outputs, after imagesBeforeOutput): the photo or none.
 */
export function fanPhotoPortrait(p: Person, live = true): FanPortrait | null {
    const raw = p.photo;
    const photo = typeof raw === 'string' && (raw.startsWith('data:image/') || isPoolRef(raw)) && !isPendingImageUrl(raw) ? raw : undefined;
    if (!live) return photo ? { href: photo } : null;
    // On screen a small portrait is drawn from the photo's preview (spec 159 U4).
    const preview = photo ? smallPhoto(photo) : undefined;
    const small = preview && preview !== photo ? { preview } : {};
    const remote = imageLoads.thumbOf(`person:${p.id}:photo`);
    if (remote) return { href: remoteThumbAddr(remote) };
    const state = imgStateOf(`person:${p.id}:photo`, !!photo);
    if (state === 'loading' || state === 'refresh') {
        const initials = personInitials(p.firstName, shownNameParts(p, '', false).surname) || '?';
        return photo ? { loading: true, initials, href: photo, ...small } : { loading: true, initials };
    }
    return photo ? { href: photo, ...small } : null;
}

/** What the view needs of the app (the renderer). */
export interface FanViewHost {
    data(): StromData;
    focusId(): PersonId | null;
    settings(): FanViewSettings;
    setGenerations(n: number | 'all'): void;
    setDescGenerations(n: number): void;
    setShape(shape: FanShape): void;
    setColorMode(mode: FanColorMode): void;
    /** The Appearance panel (spec 118 §1): the current look, for the work until the app is closed (§10). */
    setStyle(style: FanStyle): void;
    setRodScope(scope: FanRodScope): void;
    setContent(content: FanContent): void;
    setPortraits(on: boolean): void;
    /** The current look is not the default (§10: the panel's foot and its mark). */
    lookDiffers(): boolean;
    /** "Save as default" (a short confirmation follows). */
    saveLookAsDefault(): void;
    /** "Reset to default". */
    resetLookToDefault(): void;
    /** Settings, at the fan's group. */
    openSettings(): void;
    /** The Fan view is the one shown. */
    active(): boolean;
    /** Re-centre the app (and the fan) on a person. */
    setFocus(id: PersonId): void;
    /** The "+" of an empty slot (editing only). */
    addParent(childId: PersonId, gender?: 'male' | 'female'): void;
    /** The tree can be edited (empty slots get their "+"). */
    editable(): boolean;
    showKekule(): boolean;
    esc(text: string): string;
    relTypeLabel: FanSvgOptions['relTypeLabel'];
    addParentLabel(): string;
    /** The family line chosen in the tree view (its legend row marked). */
    selectedRod?(): string | null;
    /** The chosen family line while its highlight holds the pill (no other group covers it); else null. */
    highlightedRod?(): string | null;
    /** "Hide others" of a selection of ancestors (spec 098 §11b): the people whose sectors stay; null: all of them. */
    keepOnly?(): ReadonlySet<PersonId> | null;
    /**
     * A legend row or a sector's menu (spec 114 §5): the family line becomes
     * the tree's chosen line (spec 039, one state with the Family view); null:
     * the whole tree again.
     */
    selectRod?(id: string | null): void;
    /**
     * The mouse over a legend row (spec 114 §5): the line's sectors shown as
     * when highlighted, the others less dimmed; no pill, nothing kept. Null
     * ends the preview (the chosen line, if any, shows again).
     */
    previewRod?(group: { hit: ReadonlySet<PersonId>; faint: ReadonlySet<PersonId> } | null): void;
    /** The centre pinned while following the research agent (its label replaces the origin pill). */
    pinnedCenter?(): PersonId | null;
    /** Extra items of a person's menu (pin / release the centre while following), after re-centring. */
    menuExtra?(id: PersonId, isCentre: boolean): Array<{ id: FanMenuItemId; label: string; run: () => void }>;
    /**
     * "Select ›" of a person (spec 166 N7): the tree's own rows (family lines, ancestors, descendants, the person's
     * family, spec 164 §8) as its flyout, and "Clear the selection" when the person is in it; none: not offered.
     */
    selectMenu?(id: PersonId): FanMenuSpec['items'];
    /** "Release" on the pinned centre's label. */
    unpinCenter?(): void;
    /** The centre shown or its pin changed: ⌂ "Focus default person" takes its state again (spec 111 §7). */
    homeChanged?(): void;
    /** A sector's menu (or its sheet) closed. */
    menuClosed?(): void;
    /** After every redraw of the SVG (the evidence highlight is put back). */
    afterDraw(): void;
    /** The person's detail (the same dialog as elsewhere; read-only where the tree is). */
    personDetail(id: PersonId): void;
    /** The person's page. */
    personPage(id: PersonId): void;
    /** A menu as the app's bottom sheet; `onClose` runs once it closes (any way). */
    menuSheet(menu: FanMenuSpec, onClose: () => void): void;
    /** Close that sheet. */
    hideMenuSheet(): void;
    /** The view's own choices (the legend open) are kept on the device; a satellite window keeps them in its memory only. */
    remembersPrefs?(): boolean;
    /** The person selected in another window (spec 079 §2): their sectors outlined. */
    windowSelected?(): string | null;
    /**
     * The family lines' slots the view remembers changed (spec 114 §3): the
     * main window tells its satellites; empty when the memory was forgotten.
     */
    rodColorsChanged?(memory: Array<[string, string]>): void;
}

/** One sector's menu (§5.4). */
export interface FanMenuSpec {
    title: string;
    /** Years and the number ("1781–1840 · no. 6"). */
    sub: string;
    items: Array<{ id: FanMenuItemId; label: string; kbd?: string; run: () => void; submenu?: FanMenuSubItem[] }>;
}

/** A row of an item's second level ("Select ›"): a quiet count at its end, a divider before it. */
export interface FanMenuSubItem {
    label: string;
    meta?: string;
    divider?: boolean;
    run: () => void;
}

export type FanMenuItemId = 'recenter' | 'back' | 'pin' | 'unpin' | 'detail' | 'page' | 'select' | 'select-clear' | 'rod' | 'first' | 'add';

/**
 * The re-centring swap: a short cross-fade without any change of size, the
 * same both ways (a sector, Back, the original person, pin and release).
 */
const SWAP_MS = 150;
const FADE_MS = 200;
const FLASH_MS = 1800;

function reducedMotion(): boolean {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}


/** The pending swap: the old drawing (a copy over the stage) waits for the new focus. */
interface Swap {
    layer: HTMLElement;
    timer: ReturnType<typeof setTimeout>;
}

const SVG_UID = 'fan-svg-main';

function readLegendOpen(): boolean | null {
    try {
        const v = localStorage.getItem(FAN_STORAGE_KEYS.legendOpen);
        return v === '1' ? true : v === '0' ? false : null;
    } catch { return null; }
}

function readLegendOtherOpen(): boolean {
    try { return localStorage.getItem(FAN_STORAGE_KEYS.legendOtherOpen) === '1'; } catch { return false; }
}

/** The legend's rods in the three themes (the same rows, their swatches differ). */
interface RodLegends { light: FanRodLegend; dark: FanRodLegend; print: FanRodLegend }

export class FanViewController {
    private readonly host: FanViewHost;
    private container: HTMLElement | null = null;
    private chart: HTMLElement | null = null;
    private zoom: FanZoom | null = null;
    private model: FanModel | null = null;
    /** The portraits of the last drawing (K2.8: which depends on the zoom), by person. */
    private drawnPortraits = new Map<PersonId, FanPortrait>();
    private modelKey = '';
    private redrawFrame = 0;
    private legendOpen: boolean;
    /** "Other" (the smaller family lines) expanded in the legend (spec 114 §4). */
    private legendOtherOpen: boolean;
    /** The legend's rods of the current assignment. */
    private rodLegendCache: { a: FanRodAssignment; l: RodLegends } | null = null;
    /** The legend's markup last put in (unchanged markup is not put in again: focus and hover stay). */
    private legendHtml: string | null = null;
    /** The family line previewed under the mouse (spec 114 §5). */
    private previewId: string | null = null;
    /** The row just clicked: no preview of it until the mouse goes to another one. */
    private previewHeld: string | null = null;
    /** The view the screen showed before the browser printed the whole fan. */
    private printView: FanZoomView | null = null;
    private printing = false;
    private sheetReturn: HTMLElement | null = null;
    /** The sheet's tab (spec 118 §1): it opens on the last one used (in the view's memory only). */
    private sheetTab: 'colors' | 'look' = 'colors';
    /** The Appearance panel is open. */
    private lookOpen = false;
    /** The strings the panel's sections were built with (a change of language builds them again). */
    private lookStrings: unknown = null;
    /** Redraws on a change of the load of images, while portraits are shown (spec 118 §6). */
    private imagesListener: (() => void) | null = null;

    // ---- re-centring (§5.2)
    /** The person the view opened with (null outside the view). */
    private origin: PersonId | null = null;
    /** The focuses before the current one (the disc's "↶ back"). */
    private history: PersonId[] = [];
    /** The focus last drawn. */
    private shown: PersonId | null = null;
    /** How the coming focus change was asked for here (null: from elsewhere — search, ↩). */
    private pendingNav: 'back' | 'origin' | null = null;
    /** The coming focus becomes the origin (a centre pinned or released while following). */
    private originNext: PersonId | null = null;
    /** "Centre: Name · Release" while the pinned centre is shown. */
    private centrePin: HTMLElement | null = null;
    private swap: Swap | null = null;
    private swapAnims: Animation[] = [];
    private pill: HTMLButtonElement | null = null;
    /** Where the toolbar ended when last published ('' while it is not shown). */
    private toolbarBottom = '';
    private pillTimer: ReturnType<typeof setTimeout> | null = null;

    // ---- menu (§5.4)
    private menuEl: HTMLElement | null = null;
    private menuKey: string | null = null;
    private menuCleanup: (() => void) | null = null;
    private menuOpenedAt = 0;
    private ring: HTMLElement | null = null;
    /** A press that closed the menu doesn't tap the sector under it. */
    private ignoreTapUntil = 0;

    // ---- keys and the first occurrence (§1.7, §7.2)
    /** The one sector in the tab order. */
    private rovingKey = 'f';
    private flashKey: string | null = null;
    private flashTimer: ReturnType<typeof setTimeout> | null = null;
    /** The next draw puts the keyboard focus (if it is in the fan) on the focus disc. */
    private refocusDisc = false;
    /** The family lines' slots of the previous states (spec 114 §3), while the view stays open on this tree. */
    private rodColorMemory = new Map<RodId, FanRodSlot>();
    /** The family lines' colours of the current model (computed once per model, rod mode only). */
    private rodAssignment: FanRodAssignment | null = null;

    constructor(host: FanViewHost) {
        this.host = host;
        // §0.5: open on a computer, closed on a phone (where the legend is a chip and a sheet).
        this.legendOpen = readLegendOpen() ?? !isMobile();
        this.legendOtherOpen = readLegendOtherOpen();
    }

    /** The current fan model (null before the first draw or without a focus). */
    getModel(): FanModel | null {
        return this.model;
    }

    /** The zoom of the view (null before the first draw). */
    getZoom(): FanZoom | null {
        return this.zoom;
    }

    // ------------------------------------------------------------ family-line colours (spec 114)

    /**
     * The family lines' colours of the current model in rod mode (null in the
     * other modes): assigned once per model, from the memory of the previous
     * states; the drawing, the legend, print and the poster read them.
     */
    getRodAssignment(): FanRodAssignment | null {
        return this.rodColors();
    }

    /**
     * The window's memory of the family lines' slots (spec 114 §3): an output
     * in another style or scope assigns its colours from it (spec 118 §10),
     * so its lines keep the screen's slots.
     */
    rodMemory(): ReadonlyMap<RodId, FanRodSlot> {
        return this.rodColorMemory;
    }

    /**
     * The highlighted family line as a poster or an image prints it (spec 114
     * §7): its id and its people in the tree, or null when no line's highlight
     * is on.
     */
    getPrintHighlight(): FanHighlight | null {
        const id = this.host.highlightedRod?.() ?? null;
        if (!id) return null;
        const index = fanLineages(this.host.data());
        const rodId = id as RodId;
        const hit = new Set(realRodMembers(index, rodId));
        return hit.size ? { rodId, hit } : null;
    }

    /** The style of the drawing (spec 118 §4). */
    private style(): FanStyle {
        return this.host.settings().style ?? 'color';
    }

    private rodColors(): FanRodAssignment | null {
        const model = this.model;
        const set = this.host.settings();
        if (!model || set.colorMode !== 'rod') return null;
        const index = fanLineages(model.data);
        const style = set.style ?? 'color';
        const scope = set.rodScope ?? 'all';
        // Computed again for another model, style or scope (spec 118 §2); the memory of the slots stays.
        const key = `${style}|${scope}`;
        if (this.rodAssignment && this.rodAssignmentModel === model && this.rodAssignment.index === index && this.rodAssignmentKey === key) return this.rodAssignment;
        const a = assignFanRodColors(model, index, this.rodColorMemory, { style, scope });
        this.rodAssignment = a;
        this.rodAssignmentModel = model;
        this.rodAssignmentKey = key;
        const before = this.rodColorMemory;
        // A state drawn after another one: the memory is this view's own from now on.
        if (before.size) this.rodMemoryOwn = true;
        this.rodColorMemory = new Map(a.memory);
        const same = before.size === a.memory.size && [...a.memory].every(([id, s]) => before.get(id) === s);
        if (!same) this.host.rodColorsChanged?.([...a.memory]);
        return a;
    }

    private rodAssignmentModel: FanModel | null = null;
    /** The style and scope of the current assignment. */
    private rodAssignmentKey = '';
    /** The memory came from states this view drew one after another (no longer taken from the main window). */
    private rodMemoryOwn = false;

    /** The memory goes with the view or the tree (§3): the next opening is deterministic again. */
    private forgetRodColors(): void {
        this.rodAssignment = null;
        this.rodAssignmentModel = null;
        this.rodMemoryOwn = false;
        if (!this.rodColorMemory.size) return;
        this.rodColorMemory = new Map();
        this.host.rodColorsChanged?.([]);
    }

    /**
     * The main window's memory of the slots (a satellite window, spec 114 §3):
     * taken as this view's starting memory while it has none of its own
     * (only its first state drawn); slots that do not fit here are assigned anew.
     */
    adoptRodColors(memory: ReadonlyArray<readonly [string, string]>): void {
        if (this.rodMemoryOwn) return;
        const mem = new Map<RodId, FanRodSlot>();
        for (const [id, slot] of memory) {
            if (typeof id === 'string' && typeof slot === 'string' && parseFanRodSlot(slot)) mem.set(id as RodId, slot as FanRodSlot);
        }
        if (!mem.size) return;
        this.rodColorMemory = mem;
        this.rodAssignment = null;
        this.rodAssignmentModel = null;
        if (this.host.active() && this.host.settings().colorMode === 'rod') this.redraw();
    }

    // ------------------------------------------------------------ drawing

    /** Draw the view into its container (#fan-container). */
    render(container: HTMLElement): void {
        this.container = container;
        if (!container.dataset.wired) {
            container.dataset.wired = '1';
            this.wire(container);
        }
        this.chart = container.querySelector('#fan-chart');
        this.wireSectors();
        this.syncToolbar();
        const focus = this.host.focusId();
        const chart = this.chart;
        if (!chart || !focus) return;

        const changed = this.trackFocus(focus);
        if (changed) { this.closeMenu(false); this.clearFlash(false); this.rovingKey = 'f'; this.refocusDisc = true; }
        const set = this.host.settings();
        const model = buildFanModel(this.host.data(), focus, {
            generations: set.generations, shape: set.shape, descGenerations: set.descGenerations,
        });
        this.model = model;
        if (!model) { chart.innerHTML = ''; this.renderLegend(); return; }
        // The colours of the new state from the memory before anything is drawn (§3: never drawn without it, then fixed).
        this.rodColors();
        const zoom = this.ensureZoom(chart, model);
        // §1.6: a new focus, shape or depth (or a frame that grew) starts from the whole fan.
        const b = model.bounds;
        const key = [focus, model.shape, model.generations, model.descGenerations, b.x, b.y, b.w, b.h].map(String).join('|');
        // From 7 generations on: the zoom reaches the scale where the outermost ring holds a name (1129).
        const namePpu = fanNameZoomPpu(model.sectors, fanScreenSizes(isMobile()).min);
        if (key !== this.modelKey) {
            this.modelKey = key;
            zoom.setBounds(b, namePpu);
        } else zoom.setNamePpu(namePpu);
        this.draw();
        this.renderLegend();
        if (changed) this.playSwap();
        this.updatePill();
    }

    /** Redraw the SVG for the current zoom (colours, labels after a gesture). */
    redraw(): void {
        if (!this.model || !this.chart) { this.syncLook(); return; }
        this.draw();
        this.syncToolbar();
        this.renderLegend();
    }

    private draw(): void {
        const chart = this.chart, model = this.model, zoom = this.zoom;
        if (!chart || !model || !zoom) return;
        if (this.redrawFrame) { cancelAnimationFrame(this.redrawFrame); this.redrawFrame = 0; }
        const vb = this.printing ? { ...model.bounds, ppu: zoom.viewBox().ppu } : zoom.viewBox();
        const active = document.activeElement;
        const keyFocused = active instanceof Element && active !== chart && chart.contains(active)
            ? active.closest('[data-fan-key]')?.getAttribute('data-fan-key') ?? null : null;
        const set = this.host.settings();
        const portraits = !!set.portraits;
        this.listenImages(portraits);
        // The veils of photos on their way pulse in the window's one phase (spec 116).
        if (portraits) chart.style.setProperty('--img-phase', imgPhaseDelay());
        else chart.style.removeProperty('--img-phase');
        const drawnPortraits = new Map<PersonId, FanPortrait>();
        chart.innerHTML = buildFanSvg(model, {
            esc: this.host.esc,
            editable: this.host.editable(),
            printHighlight: true,
            addParentLabel: this.host.addParentLabel(),
            showKekule: this.host.showKekule(),
            relTypeLabel: this.host.relTypeLabel,
            colorMode: this.host.settings().colorMode,
            style: this.style(),
            content: set.content ?? 'years',
            ...(portraits ? {
                portrait: (p: Person) => fanPhotoPortrait(p),
                onPortrait: (p: Person, ph: FanPortrait) => { drawnPortraits.set(p.id, ph); },
            } : {}),
            ...(this.rodColors() ? { rodColors: this.rodColors()! } : {}),
            measure: fanMeasureFor(fanStyleFont(this.style())),
            ppu: vb.ppu,
            viewport: { x: vb.x, y: vb.y, w: vb.w, h: vb.h },
            // The view's print: the portraits as large as 7 mm on paper.
            ...(this.printing ? { portraitMinPx: fanPrintPortraitMinPx(model.bounds, vb.ppu) } : {}),
            sizes: fanScreenSizes(isMobile()),
            uid: SVG_UID,
            ...this.svgExtras(),
        });
        this.drawnPortraits = drawnPortraits;
        // Pooled portraits are put in while on screen (image-src.ts).
        if (portraits) startImageHydrator(document);
        this.setupSectors(keyFocused);
        this.syncPortraitState();
        this.host.afterDraw();
    }

    /** Follow the load of images (the photos' states) only while portraits are shown. */
    private listenImages(on: boolean): void {
        if (typeof window === 'undefined') return;
        if (on && !this.imagesListener) {
            this.imagesListener = () => { if (this.host.active()) this.scheduleRedraw(); };
            window.addEventListener(IMAGES_STATE_EVENT, this.imagesListener);
        } else if (!on && this.imagesListener) {
            window.removeEventListener(IMAGES_STATE_EVENT, this.imagesListener);
            this.imagesListener = null;
        }
    }

    /**
     * The fan's portraits (spec 118 §6, K2.8; the panel's state): `any` — someone
     * in the fan has a photo or one on its way; of the portraits drawn at the
     * current zoom, how many there are (`total`) and how many are in (`ready`).
     * Null without a model.
     */
    portraitCounts(): { ready: number; total: number; any: boolean } | null {
        if (!this.model) return null;
        let ready = 0, total = 0;
        for (const ph of this.drawnPortraits.values()) {
            total++;
            if (!ph.loading) ready++;
        }
        const any = total > 0 || fanPortraitPeople(this.model).some(p => !!fanPhotoPortrait(p));
        return { ready, total, any };
    }

    /** Extra options of the drawing: the outlined first occurrence, the way back in the focus disc. */
    protected svgExtras(): Partial<FanSvgOptions> {
        const extras: Partial<FanSvgOptions> = {};
        const keep = this.host.keepOnly?.() ?? null;
        if (keep) extras.keepOnly = keep;
        const marks = [...(this.flashKey ? [this.flashKey] : []), ...this.windowSelectedKeys()];
        if (marks.length) extras.marks = marks;
        const back = this.backTarget();
        if (back) {
            const p = this.host.data().persons[back];
            extras.focusBack = { row: strings.fan.backRow, title: strings.fan.backTo(p ? shownNameFull(p) : '') };
        }
        return extras;
    }

    /** The labels again for the new scale, in the next frame (several changes, one redraw). */
    private scheduleRedraw(): void {
        if (this.redrawFrame) return;
        this.redrawFrame = requestAnimationFrame(() => {
            this.redrawFrame = 0;
            if (this.host.active()) this.draw();
        });
    }

    private ensureZoom(chart: HTMLElement, model: FanModel): FanZoom {
        if (this.zoom) return this.zoom;
        this.zoom = new FanZoom({
            surface: chart,
            mode: 'view',
            bounds: model.bounds,
            controls: this.container?.querySelector<HTMLElement>('#fan-zoom-controls') ?? null,
            onTap: (target, point) => this.tap(target, point),
            onLongPress: (target, point) => this.pressMenu(target, point, 'sheet'),
            onContextMenu: (target, point, e) => this.pressMenu(target, point, 'context', e),
            onViewChange: () => this.scheduleRedraw(),
            insets: () => this.pillInsets(chart),
        });
        return this.zoom;
    }

    /**
     * The bands of the surface the tree's highlight pill covers (spec 114 §6:
     * a family line's pill stood over the fan's top ring, on a phone it stands
     * over its bottom): the whole fan keeps clear of them.
     */
    private pillInsets(chart: HTMLElement): { top: number; bottom: number } {
        const out = { top: 0, bottom: 0 };
        const pill = document.getElementById('evidence-pill');
        if (!pill || pill.hidden || pill.getClientRects().length === 0) return out;
        const p = pill.getBoundingClientRect(), s = chart.getBoundingClientRect();
        if (!(p.width > 0 && p.height > 0 && s.height > 0) || p.right <= s.left || p.left >= s.right) return out;
        if (p.bottom <= s.top || p.top >= s.bottom) return out;
        const GAP = 8;
        if (p.top + p.height / 2 < s.top + s.height / 2) out.top = Math.ceil(p.bottom - s.top + GAP);
        else out.bottom = Math.ceil(s.bottom - p.top + GAP);
        return out;
    }

    // ------------------------------------------------------------ taps

    /**
     * A click or a tap (spec 158): a person's sector, the centre or an empty
     * slot (editing, §5.1: add the father or the mother) opens its menu — a
     * context menu at the cursor with a mouse, a bottom sheet on touch or a
     * phone. Re-centring and the step back are the menu's items (and Enter
     * from the keyboard), never the click itself.
     */
    private tap(target: Element | null, point: FanZoomPoint): void {
        if (this.busy() || performance.now() < this.ignoreTapUntil) return;
        const el = target?.closest?.('[data-fan-person], [data-fan-add]') ?? null;
        if (!el) return;
        this.openMenu(el, point, coarsePointer() || isMobile() ? 'sheet' : 'context');
    }

    // ------------------------------------------------------------ re-centring (§5.2, §5.5)

    /**
     * Note a new focus (called on every render). The first one in the view is
     * the origin; a step taken here or elsewhere (search, the app's ↩) goes
     * into the history — one that returns to the last entry takes it out.
     */
    private trackFocus(focus: PersonId): boolean {
        if (!this.origin || !this.shown) {
            this.origin = focus;
            this.shown = focus;
            this.history = [];
            this.pendingNav = null;
            return false;
        }
        if (focus === this.shown) return false;
        const nav = this.pendingNav;
        this.pendingNav = null;
        if (this.originNext === focus) {
            this.originNext = null;
            this.origin = focus;
            this.history = [];
            this.shown = focus;
            return true;
        }
        if (nav === 'origin') this.history = [];
        else if (nav !== 'back') {
            if (this.history[this.history.length - 1] === focus) this.history.pop();
            else this.history.push(this.shown);
        }
        this.shown = focus;
        const persons = this.host.data().persons;
        // People deleted meanwhile drop out of the way back.
        this.history = this.history.filter((id, i, all) => !!persons[id] && id !== all[i - 1]);
        while (this.history[this.history.length - 1] === focus) this.history.pop();
        if (this.origin && !persons[this.origin]) this.origin = focus;
        return true;
    }

    /** Where "↶ back" leads (null: nowhere). */
    private backTarget(): PersonId | null {
        return this.history[this.history.length - 1] ?? null;
    }

    /**
     * The view is left (another view, another tree): the way back and the
     * origin are forgotten, an open menu closes. Cheap and idempotent — the
     * renderer calls it on every render of another view.
     */
    deactivate(): void {
        this.forgetRodColors();
        this.setPreview(null);
        this.closeLook(false);
        if (!this.origin && !this.shown && !this.menuKey && !this.swap && !this.flashKey) return;
        this.origin = null;
        this.shown = null;
        this.history = [];
        this.pendingNav = null;
        this.closeMenu(false);
        this.endSwap();
        this.clearFlash(false);
        this.rovingKey = 'f';
        this.updatePill(true);
    }

    /** The way back is there (tests read it). */
    getHistory(): readonly PersonId[] {
        return this.history;
    }

    getOrigin(): PersonId | null {
        return this.origin;
    }

    /**
     * Re-centre on a person who becomes the origin (the way back starts
     * anew): a centre pinned or released while following the agent.
     */
    recenterAsOrigin(id: PersonId): void {
        if (!this.host.active()) return;
        if (id === this.host.focusId()) {
            this.origin = id;
            this.history = [];
            this.updatePill();
            if (this.model && this.chart) this.draw();
            return;
        }
        if (this.busy()) return;
        this.originNext = id;
        this.beginSwap();
        this.host.setFocus(id);
    }

    /** A sector's menu is open. */
    menuOpen(): boolean {
        return !!this.menuKey;
    }

    /** The pill or the pinned centre's label again (the pin changed without a new focus). */
    refreshPill(): void {
        this.updatePill();
    }

    /** The middle of a person's first sector in stage px (null: not drawn). */
    pointOfPerson(id: PersonId): FanZoomPoint | null {
        const m = this.model;
        if (!m) return null;
        if (m.focus.id === id) return this.sectorPoint('f');
        const s = m.sectors.find(x => x.person?.id === id && !x.repeatOf) ?? m.desc.find(x => x.person?.id === id && !x.repeatOfKey);
        return s ? this.sectorPoint(s.key) : null;
    }

    private busy(): boolean {
        return !!this.swap || this.swapAnims.length > 0;
    }

    private recenter(id: PersonId): void {
        if (this.busy() || id === this.host.focusId()) return;
        this.beginSwap();
        this.host.setFocus(id);
    }

    private goBack(): void {
        const prev = this.backTarget();
        if (!prev || this.busy()) return;
        this.history.pop();
        this.pendingNav = 'back';
        this.beginSwap();
        this.host.setFocus(prev);
    }

    private goOrigin(): void {
        const origin = this.origin;
        if (!origin || origin === this.host.focusId() || this.busy()) return;
        this.pendingNav = 'origin';
        this.beginSwap();
        this.host.setFocus(origin);
    }

    /**
     * Keep a copy of the drawing over the stage until the new focus is drawn
     * (reduced motion: none — the fans swap at once). The copy carries no
     * sector attributes, classes or ids of the live drawing.
     */
    private beginSwap(): void {
        this.endSwap();
        const chart = this.chart;
        const svg = chart?.querySelector('svg.fan-svg');
        if (!chart || !svg || reducedMotion() || typeof chart.animate !== 'function') return;
        const layer = document.createElement('div');
        layer.className = 'fan-swap-old';
        layer.setAttribute('aria-hidden', 'true');
        layer.appendChild(this.ghostOf(svg as SVGSVGElement));
        chart.after(layer);
        // Taps wait for the swap; a focus that never comes (refused) lets them go again.
        const timer = setTimeout(() => this.endSwap(), 1500);
        this.swap = { layer, timer };
    }

    /** A copy of the drawing for the swap: nothing in it answers to the live fan's selectors. */
    private ghostOf(svg: SVGSVGElement): SVGSVGElement {
        const copy = svg.cloneNode(true) as SVGSVGElement;
        copy.querySelectorAll('title').forEach(t => t.remove());
        const rename = (v: string) => v.replace(/(^|[\s#(])fan-/g, '$1fanold-');
        for (const el of [copy, ...copy.querySelectorAll('*')]) {
            for (const a of [...el.attributes]) {
                if (a.name.startsWith('data-fan')) el.removeAttribute(a.name);
                else if (a.name === 'id' || a.name === 'class' || a.name === 'href' || a.name === 'xlink:href' || /url\(#/.test(a.value)) {
                    el.setAttribute(a.name, rename(a.value));
                }
            }
        }
        copy.querySelectorAll('style').forEach(st => { st.textContent = (st.textContent ?? '').replace(/([.#])fan-/g, '$1fanold-'); });
        copy.removeAttribute('tabindex');
        copy.setAttribute('focusable', 'false');
        return copy;
    }

    /** The new focus is drawn: the old fan leaves, the new one comes (§5.5). */
    private playSwap(): void {
        const swap = this.swap;
        const chart = this.chart;
        if (!swap || !chart) return;
        clearTimeout(swap.timer);
        this.swap = null;
        const { layer } = swap;
        const done = () => { layer.remove(); this.swapAnims = []; };
        const out = layer.animate([{ opacity: 1 }, { opacity: 0 }], { duration: SWAP_MS, easing: 'ease', fill: 'forwards' });
        const inn = chart.animate([{ opacity: 0 }, { opacity: 1 }], { duration: SWAP_MS, easing: 'ease' });
        this.swapAnims = [out, inn];
        out.onfinish = done;
        out.oncancel = done;
    }

    private endSwap(): void {
        if (this.swap) {
            clearTimeout(this.swap.timer);
            this.swap.layer.remove();
            this.swap = null;
        }
        for (const a of this.swapAnims) a.cancel();
        this.swapAnims = [];
        this.stage()?.querySelectorAll('.fan-swap-old').forEach(el => el.remove());
    }

    private stage(): HTMLElement | null {
        return this.container?.querySelector<HTMLElement>('#fan-stage') ?? null;
    }

    // ------------------------------------------------------------ the origin pill

    /** "↺ Original person · Name" while the focus is another person (fades when it returns). */
    private updatePill(now = false): void {
        this.placeChip();
        const pill = this.pill;
        if (!pill) return;
        const origin = this.origin;
        const focus = this.host.focusId();
        const show = !!origin && !!focus && origin !== focus && this.host.active();
        if (this.pillTimer) { clearTimeout(this.pillTimer); this.pillTimer = null; }
        const pinned = this.host.pinnedCenter?.() ?? null;
        this.updateCentrePin(!!pinned && pinned === focus && this.host.active() ? pinned : null);
        if (!show || (pinned && pinned === focus)) this.stage()?.classList.remove('fan-home-below');
        if (show && !(pinned && pinned === focus)) {
            const p = this.host.data().persons[origin!];
            const name = p ? shownNameFull(p) : '';
            const nameEl = pill.querySelector<HTMLElement>('.fan-origin-name');
            if (nameEl) nameEl.textContent = name;
            pill.setAttribute('aria-label', strings.fan.originAria(name));
            pill.title = strings.fan.originAria(name);
            pill.classList.remove('is-leaving');
            pill.hidden = false;
            this.placePill();
            return;
        }
        if (pill.hidden) return;
        if (now || reducedMotion()) { pill.hidden = true; pill.classList.remove('is-leaving'); return; }
        pill.classList.add('is-leaving');
        this.pillTimer = setTimeout(() => {
            this.pillTimer = null;
            pill.hidden = true;
            pill.classList.remove('is-leaving');
        }, FADE_MS);
    }

    /** "Centre: Name · Release" at the top left while the pinned centre is shown (null: none). */
    private updateCentrePin(id: PersonId | null): void {
        this.updateCentrePinBox(id);
        this.placeHome();
        this.host.homeChanged?.();
        // ⌂ joined to the pin widens it: placed again.
        if (this.centrePin && !this.centrePin.hidden) this.placePill(this.centrePin);
    }

    /**
     * ⌂ "Focus default person" (spec 111 §7): its own small pill at the top
     * left (the original person's pill stands beside it), joined to the front
     * of "Centre: Name · Release" while the pinned centre is shown.
     */
    private placeHome(): void {
        const btn = document.getElementById('fan-home-btn');
        const own = document.getElementById('fan-home-pill');
        if (!btn || !own) return;
        const pin = this.centrePin && !this.centrePin.hidden ? this.centrePin : null;
        const host = pin ?? own;
        if (btn.parentElement === host) return;
        const hadFocus = document.activeElement === btn;
        if (pin) {
            let sep = pin.querySelector<HTMLElement>(':scope > .focus-home-sep');
            if (!sep) {
                sep = document.createElement('span');
                sep.className = 'focus-home-sep';
                sep.setAttribute('aria-hidden', 'true');
            }
            pin.prepend(btn, sep);
        } else {
            this.centrePin?.querySelector(':scope > .focus-home-sep')?.remove();
            own.appendChild(btn);
        }
        if (hadFocus) btn.focus({ preventScroll: true });
    }

    /** ⌂ stands in its own pill now (not hidden, not joined to the pin). */
    private homeShown(): boolean {
        const btn = document.getElementById('fan-home-btn');
        return !!btn && !btn.hidden && btn.parentElement?.id === 'fan-home-pill';
    }

    private updateCentrePinBox(id: PersonId | null): void {
        const stage = this.stage();
        if (!id || !stage) {
            if (this.centrePin) this.centrePin.hidden = true;
            return;
        }
        if (!this.centrePin || !stage.contains(this.centrePin)) {
            const box = document.createElement('div');
            box.className = 'fan-center-pin';
            box.id = 'fan-center-pin';
            box.setAttribute('role', 'status');
            const label = document.createElement('span');
            label.className = 'fan-center-pin-label';
            const name = document.createElement('b');
            name.className = 'fan-center-pin-name';
            const release = document.createElement('button');
            release.type = 'button';
            release.className = 'fan-center-pin-release';
            release.addEventListener('click', () => this.host.unpinCenter?.());
            box.append(label, name, release);
            stage.appendChild(box);
            this.centrePin = box;
        }
        const box = this.centrePin;
        const p = this.host.data().persons[id];
        box.querySelector('.fan-center-pin-label')!.textContent = strings.fan.centerLabel;
        box.querySelector('.fan-center-pin-name')!.textContent = p ? shownNameFull(p) : '';
        box.querySelector('.fan-center-pin-release')!.textContent = strings.fan.release;
        box.hidden = false;
        this.placePill(box);
    }

    /**
     * The legend chip keeps left of the tree's paused pill when both stand at
     * the top right (a phone held sideways with a followed research's strip).
     */
    private placeChip(): void {
        const chip = this.container?.querySelector<HTMLElement>('#fan-legend-chip');
        const stage = this.stage();
        if (!chip || !stage) return;
        chip.style.right = '';
        const paused = document.getElementById('live-follow-pill');
        if (!paused || chip.getClientRects().length === 0) return;
        const c = chip.getBoundingClientRect(), p = paused.getBoundingClientRect();
        if (c.width === 0 || p.width === 0 || !(c.left < p.right && p.left < c.right && c.top < p.bottom && p.top < c.bottom)) return;
        chip.style.right = `${Math.ceil(stage.getBoundingClientRect().right - p.left + 8)}px`;
    }

    /**
     * Keep the pill clear of the tree's pills (evidence, live follow), of a
     * followed research's card and of the legend chip when they stand at the
     * top of the stage: narrower when one is to its right, otherwise below it.
     */
    private placePill(el?: HTMLElement): void {
        const pill = el ?? this.pill, stage = this.stage();
        if (!pill || pill.hidden || !stage) return;
        pill.style.top = '';
        pill.style.maxWidth = '';
        const origin = pill === this.pill;
        if (origin) stage.classList.remove('fan-home-below');
        const s = stage.getBoundingClientRect();
        if (s.width === 0) return;
        const obstacles = ['#evidence-pill', '#live-follow-pill', '#live-panel', '#fan-legend-chip', '#fan-legend', '#fan-zoom-controls']
            .map(sel => document.querySelector<HTMLElement>(sel))
            // Not offsetParent: the tree's pills and the card are fixed, whose offsetParent is always null.
            .filter((el): el is HTMLElement => !!el && !el.hidden && el.getClientRects().length > 0)
            .map(el => el.getBoundingClientRect())
            .filter(r => r.width > 0 && r.height > 0 && r.top < s.top + s.height / 2);
        const GAP = 8;
        for (let pass = 0; pass < 4; pass++) {
            const r = pill.getBoundingClientRect();
            const hit = obstacles.find(o => o.left < r.right + GAP && o.right > r.left - GAP && o.top < r.bottom + GAP && o.bottom > r.top - GAP);
            if (!hit) return;
            if (hit.left - r.left - GAP >= 150) {
                pill.style.maxWidth = `${Math.floor(hit.left - r.left - GAP)}px`;
            } else if (origin && !stage.classList.contains('fan-home-below') && this.homeShown()
                && hit.left - (s.left + 12) - GAP >= 150) {
                // No room beside ⌂ but at the stage's edge: the pill keeps the row, ⌂ goes under it
                // (the fan's middle stays free).
                stage.classList.add('fan-home-below');
            } else {
                pill.style.top = `${Math.ceil(hit.bottom - s.top + GAP)}px`;
                pill.style.maxWidth = '';
            }
        }
    }

    private wirePill(container: HTMLElement): void {
        this.pill = container.querySelector<HTMLButtonElement>('#fan-origin-pill');
        const pill = this.pill;
        if (!pill) return;
        pill.addEventListener('click', () => this.goOrigin());
        const replace = () => {
            this.placeChip();
            this.placeHome();
            if (!pill.hidden) this.placePill();
            if (this.centrePin && !this.centrePin.hidden) this.placePill(this.centrePin);
            // The highlight's pill came or went: the whole fan keeps clear of it.
            if (this.host.active()) this.zoom?.refit();
        };
        if (typeof MutationObserver === 'function') new MutationObserver(replace).observe(document.body, { childList: true });
        if (typeof ResizeObserver === 'function') {
            const stage = this.stage();
            if (stage) new ResizeObserver(replace).observe(stage);
        }
        window.addEventListener('resize', replace);
    }

    // ------------------------------------------------------------ the sector menu (§5.4)

    /** A long press (touch) or the mouse's context menu over a sector. */
    private pressMenu(target: Element | null, point: FanZoomPoint, style: 'sheet' | 'context', e?: MouseEvent): void {
        if (this.busy()) return;
        // The context key's own contextmenu event after its keydown opened the menu.
        if (this.menuKey && performance.now() - this.menuOpenedAt < 600) return;
        const el = target?.closest?.('[data-fan-person], [data-fan-add]') ?? null;
        if (!el) return;
        this.openMenu(el, point, style, e ? { x: e.clientX, y: e.clientY } : undefined);
    }

    /** The menu of one sector (null: it has none — the unknown partner, an empty slot outside editing). */
    private menuSpec(el: Element): FanMenuSpec | null {
        const S = strings.fan;
        const key = el.getAttribute('data-fan-key') ?? '';
        const kind = el.getAttribute('data-fan-kind');
        const pid = el.getAttribute('data-fan-person') as PersonId | null;
        const num = kind === 'focus' ? 1 : Number(el.getAttribute('data-fan-ahnentafel')) || null;
        if (pid) {
            const p = this.host.data().persons[pid];
            if (!p) return null;
            const items: FanMenuSpec['items'] = [];
            if (kind !== 'focus') items.push({ id: 'recenter', label: S.recenter, kbd: 'Enter', run: () => this.recenter(pid) });
            else {
                // The centre (spec 158): the step back the click used to take, first, when there is one.
                const back = this.backTarget();
                const bp = back ? this.host.data().persons[back] : null;
                if (bp) items.push({ id: 'back', label: S.backTo(shownNameFull(bp)), kbd: 'Enter', run: () => this.goBack() });
            }
            items.push(...(this.host.menuExtra?.(pid, kind === 'focus') ?? []));
            items.push({ id: 'detail', label: S.personDetail, run: () => this.host.personDetail(pid) });
            items.push({ id: 'page', label: S.personPage, run: () => this.host.personPage(pid) });
            // "Select ›" as in the tree's person menu (spec 166 N7), the person's family among it (spec 164).
            items.push(...(this.host.selectMenu?.(pid) ?? []));
            const rod = this.rodMenuItem(pid);
            if (rod) items.push(rod);
            const first = el.getAttribute('data-fan-repeat-of');
            if (first) {
                const n = /^a(\d+)$/.exec(first);
                items.push({ id: 'first', label: S.showFirst(n ? Number(n[1]) : null), run: () => this.showFirst(first) });
            }
            // Who was clicked (spec 158 P2): the relation to the centre, the years, the number.
            const focus = this.host.focusId();
            const rel = kind !== 'focus' && focus && focus !== pid ? findRelationship(this.host.data(), focus, pid)?.term[getCurrentLanguage()] ?? '' : '';
            return { title: shownNameFull(p), sub: [rel, fanYears(p), num ? S.number(num) : ''].filter(Boolean).join(' · '), items };
        }
        const child = el.getAttribute('data-fan-add') as PersonId | null;
        if (!child || !this.host.editable()) return null;
        const male = el.getAttribute('data-fan-add-gender') === 'male';
        return {
            title: male ? S.emptyFather : S.emptyMother,
            sub: num ? S.number(num) : '',
            items: [{ id: 'add', label: male ? S.addFather : S.addMother, run: () => this.host.addParent(child, male ? 'male' : 'female') }],
        };
    }

    /**
     * "Highlight the X family line" / "Clear the family line highlight"
     * (spec 114 §5): in the family-line colours, for a person with a line.
     */
    private rodMenuItem(pid: PersonId): FanMenuSpec['items'][number] | null {
        const a = this.rodColors();
        const rod = a && this.host.selectRod ? rodOf(a.index, pid) : null;
        if (!a || !rod) return null;
        const S = strings.fan;
        const on = (this.host.selectedRod?.() ?? null) === rod;
        return {
            id: 'rod',
            label: on ? S.menuUnhighlightRod : S.menuHighlightRod(this.rodName(a, rod)),
            run: () => this.host.selectRod?.(on ? null : rod),
        };
    }

    /**
     * Open the menu of a sector: a bottom sheet (touch, a phone) with a ring
     * at the press, or a context menu by the cursor (a mouse). `client`: the
     * cursor in window px (otherwise the stage point is used).
     */
    private openMenu(el: Element, point: FanZoomPoint, style: 'sheet' | 'context', client?: { x: number; y: number }): void {
        const spec = this.menuSpec(el);
        if (!spec) return;
        const key = el.getAttribute('data-fan-key') ?? 'f';
        this.closeMenu(false);
        this.rovingKey = key;
        this.applyRoving();
        this.menuKey = key;
        this.menuOpenedAt = performance.now();
        if (style === 'sheet') {
            this.showRing(point);
            this.host.menuSheet(spec, () => {
                if (this.menuKey !== key) return;
                this.menuKey = null;
                this.hideRing();
                this.host.menuClosed?.();
                this.ignoreTapUntil = performance.now() + 400;
                requestAnimationFrame(() => {
                    const a = document.activeElement;
                    if (!a || a === document.body) this.focusKey(key);
                });
            });
            return;
        }
        const rect = this.chart?.getBoundingClientRect();
        const at = client ?? { x: (rect?.left ?? 0) + point.x, y: (rect?.top ?? 0) + point.y };
        this.showContextMenu(spec, at);
    }

    private showContextMenu(spec: FanMenuSpec, at: { x: number; y: number }): void {
        const menu = openFanContextMenu(spec, at, {
            esc: this.host.esc,
            run: (i, sub) => {
                const it = spec.items[i];
                const chosen = sub === undefined ? it : it.submenu?.[sub];
                if (!chosen) return;
                this.closeMenu(it.id !== 'detail' && it.id !== 'page' && it.id !== 'add');
                chosen.run();
            },
            dismiss: (refocus, target) => {
                // A press on the fan closes the menu, and is no tap of its own (spec 158 K1.4).
                if (!refocus && target && this.chart?.contains(target)) this.ignoreTapUntil = performance.now() + 700;
                this.closeMenu(refocus);
            },
        });
        this.menuEl = menu.el;
        this.menuCleanup = menu.close;
    }

    /** Close the open menu; `refocus`: the focus goes back to its sector. */
    private closeMenu(refocus: boolean): void {
        const key = this.menuKey;
        if (!key) return;
        this.menuKey = null;
        this.hideRing();
        if (this.menuEl) {
            this.menuCleanup?.();
            this.menuCleanup = null;
            this.menuEl = null;
        } else if (document.querySelector('.fan-menu-sheet')) {
            // The sheet: the app's own close (its onClose sees the menu already closed).
            this.host.hideMenuSheet();
        }
        if (refocus) this.focusKey(key);
        this.host.menuClosed?.();
    }

    private showRing(p: FanZoomPoint): void {
        this.hideRing();
        const stage = this.stage();
        if (!stage) return;
        const ring = document.createElement('div');
        ring.className = 'fan-press-ring';
        ring.setAttribute('aria-hidden', 'true');
        ring.style.left = `${p.x}px`;
        ring.style.top = `${p.y}px`;
        stage.appendChild(ring);
        this.ring = ring;
    }

    private hideRing(): void {
        this.ring?.remove();
        this.ring = null;
    }

    // ------------------------------------------------------------ the first occurrence (§7.2)

    /** The geometry of a sector by its key. */
    private sectorOf(key: string): { r1: number; r2: number; lo: number; hi: number } | null {
        const m = this.model;
        if (!m) return null;
        return m.sectors.find(s => s.key === key) ?? m.desc.find(s => s.key === key) ?? null;
    }

    /** A sector's middle in stage px (null: no such sector). */
    sectorPoint(key: string): FanZoomPoint | null {
        const zoom = this.zoom;
        if (!zoom) return null;
        const vb = zoom.viewBox();
        if (key === 'f') return { x: (0 - vb.x) * vb.ppu, y: (0 - vb.y) * vb.ppu };
        const s = this.sectorOf(key);
        if (!s) return null;
        const r = (s.r1 + s.r2) / 2, a = ((s.lo + s.hi) / 2) * Math.PI / 180;
        return { x: (r * Math.cos(a) - vb.x) * vb.ppu, y: (-r * Math.sin(a) - vb.y) * vb.ppu };
    }

    /** "Show first occurrence": outlined for 1.8 s, the view pans to it when it is outside (the zoom stays). */
    private showFirst(key: string): void {
        const s = this.sectorOf(key);
        const zoom = this.zoom;
        if (!s || !zoom) return;
        if (this.flashTimer) clearTimeout(this.flashTimer);
        this.flashKey = key;
        this.flashTimer = setTimeout(() => this.clearFlash(true), FLASH_MS);
        const vb = zoom.viewBox();
        const r = (s.r1 + s.r2) / 2, a = ((s.lo + s.hi) / 2) * Math.PI / 180;
        const x = r * Math.cos(a), y = -r * Math.sin(a);
        const inside = x >= vb.x && x <= vb.x + vb.w && y >= vb.y && y <= vb.y + vb.h;
        this.draw();
        if (!inside) zoom.animateTo({ z: zoom.zoom(), cx: x, cy: y });
    }

    /** Whether the fan drawn now shows the person (a sector of theirs, the centre among them). */
    hasPerson(id: string): boolean {
        const m = this.model;
        return !!m && [...m.sectors, ...m.desc].some(s => s.person?.id === id);
    }

    /** The sectors of the person selected in another window (not the focus: the centre is them already). */
    private windowSelectedKeys(): string[] {
        const id = this.host.windowSelected?.();
        const m = this.model;
        if (!id || !m) return [];
        return [...m.sectors, ...m.desc].filter(s => s.person?.id === id).map(s => s.key);
    }

    /**
     * Another window's selection: the person's sectors outlined; the view
     * pans (the zoom kept) to the first of them only when none is in view.
     */
    revealPerson(id: string): void {
        const zoom = this.zoom;
        if (!zoom || !this.host.active()) return;
        this.draw();
        const keys = this.windowSelectedKeys();
        if (keys.length === 0 || id !== this.host.windowSelected?.()) return;
        const vb = zoom.viewBox();
        const mids = keys.map(k => this.sectorOf(k)).filter((s): s is NonNullable<typeof s> => !!s).map(s => {
            const r = (s.r1 + s.r2) / 2, a = ((s.lo + s.hi) / 2) * Math.PI / 180;
            return { x: r * Math.cos(a), y: -r * Math.sin(a) };
        });
        if (mids.some(p => p.x >= vb.x && p.x <= vb.x + vb.w && p.y >= vb.y && p.y <= vb.y + vb.h)) return;
        zoom.animateTo({ z: zoom.zoom(), cx: mids[0].x, cy: mids[0].y });
    }

    private clearFlash(redraw: boolean): void {
        if (this.flashTimer) { clearTimeout(this.flashTimer); this.flashTimer = null; }
        if (!this.flashKey) return;
        this.flashKey = null;
        if (redraw && this.host.active()) this.draw();
    }

    /** Hover or keyboard focus on a repeat outlines where the person first appears (no redraw). */
    private hintFirst(el: Element | null): void {
        const svg = this.chart?.querySelector('svg.fan-svg');
        svg?.querySelectorAll('.fan-mark-hint').forEach(m => m.remove());
        const first = el?.closest('[data-fan-repeat-of]')?.getAttribute('data-fan-repeat-of');
        if (!svg || !first) return;
        const d = svg.querySelector(`[data-fan-key="${first}"] .fan-fill`)?.getAttribute('d');
        if (!d) return;
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('class', 'fan-mark fan-mark-hint');
        path.setAttribute('d', d);
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke-width', '3');
        path.setAttribute('vector-effect', 'non-scaling-stroke');
        path.setAttribute('pointer-events', 'none');
        svg.appendChild(path);
    }

    // ------------------------------------------------------------ keys (§1.7)

    /** After a draw: one sector in the tab order, names for assistive technology, the keyboard focus kept. */
    private setupSectors(keyFocused: string | null): void {
        const chart = this.chart, model = this.model;
        const svg = chart?.querySelector('svg.fan-svg');
        if (!chart || !model || !svg) return;
        svg.setAttribute('role', 'group');
        const keys = new Set(fanNavNodes(model, this.host.editable()).map(n => n.key));
        if (!keys.has(this.rovingKey)) this.rovingKey = 'f';
        svg.querySelectorAll<SVGElement>('[data-fan-key]').forEach(el => {
            const key = el.getAttribute('data-fan-key')!;
            if (!keys.has(key)) return;
            el.setAttribute('tabindex', key === this.rovingKey ? '0' : '-1');
            el.setAttribute('role', 'button');
        });
        // A new focus: the keyboard continues from the focus disc.
        const refocus = this.refocusDisc ? 'f' : keyFocused;
        this.refocusDisc = false;
        if (keyFocused && refocus) this.focusKey(refocus);
    }

    private applyRoving(): void {
        this.chart?.querySelectorAll<SVGElement>('[data-fan-key][tabindex]').forEach(el => {
            el.setAttribute('tabindex', el.getAttribute('data-fan-key') === this.rovingKey ? '0' : '-1');
        });
    }

    /** Put the keyboard focus on a sector (it becomes the tab stop). */
    private focusKey(key: string): void {
        const el = this.chart?.querySelector<SVGElement>(`[data-fan-key="${key}"][tabindex]`)
            ?? this.chart?.querySelector<SVGElement>('[data-fan-key="f"]');
        if (!el) return;
        this.rovingKey = el.getAttribute('data-fan-key') ?? 'f';
        this.applyRoving();
        el.focus({ preventScroll: true });
        this.keyRing(el);
    }

    /** The outline of the sector that has the keyboard focus. */
    private keyRing(el: Element | null): void {
        const svg = this.chart?.querySelector('svg.fan-svg');
        svg?.querySelectorAll('.fan-key-ring').forEach(m => m.remove());
        if (!svg || !el || !(el as HTMLElement).matches?.(':focus-visible')) return;
        const shape = el.querySelector('.fan-fill, .fan-empty-edge, .fan-focus-disc');
        if (!shape) return;
        const ring = shape.cloneNode(false) as SVGElement;
        for (const a of [...ring.attributes]) if (a.name !== 'd' && a.name !== 'cx' && a.name !== 'cy' && a.name !== 'r') ring.removeAttribute(a.name);
        ring.setAttribute('class', 'fan-key-ring');
        ring.setAttribute('fill', 'none');
        ring.setAttribute('vector-effect', 'non-scaling-stroke');
        ring.setAttribute('pointer-events', 'none');
        svg.appendChild(ring);
    }

    private sectorKeys(e: KeyboardEvent): void {
        const chart = this.chart;
        if (!chart || e.altKey || e.ctrlKey || e.metaKey) return;
        // Backspace steps back anywhere in the fan.
        if (e.key === 'Backspace') {
            if (this.backTarget()) { e.preventDefault(); this.goBack(); }
            return;
        }
        const el = (e.target as Element).closest?.('[data-fan-key]');
        if (!el || e.target === chart) return;
        const key = el.getAttribute('data-fan-key')!;
        const menuKey = e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey);
        if (menuKey) {
            e.preventDefault();
            e.stopPropagation();
            const p = this.sectorPoint(key) ?? { x: 0, y: 0 };
            this.openMenu(el, p, coarsePointer() || isMobile() ? 'sheet' : 'context');
            return;
        }
        if (e.shiftKey) return;
        const dirs: Record<string, FanNavDir> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
        const dir = dirs[e.key];
        if (dir && this.model) {
            e.preventDefault();
            e.stopPropagation();
            const next = fanNavMove(fanNavNodes(this.model, this.host.editable()), key, dir, this.model.shape === 'full');
            // A sector left empty by "Hide others" (§11b) takes no keyboard focus: the focus stays.
            if (next && chart.querySelector(`[data-fan-key="${next}"][tabindex]`)) this.focusKey(next);
            return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (this.busy()) return;
            const pid = el.getAttribute('data-fan-person') as PersonId | null;
            if (el.getAttribute('data-fan-kind') === 'focus') { this.goBack(); return; }
            if (pid) { this.recenter(pid); return; }
            if (el.getAttribute('data-fan-add')) this.openMenu(el, this.sectorPoint(key) ?? { x: 0, y: 0 }, coarsePointer() || isMobile() ? 'sheet' : 'context');
        }
    }

    private wireSectors(): void {
        const chart = this.chart;
        if (!chart || chart.dataset.fanKeysWired) return;
        chart.dataset.fanKeysWired = '1';
        chart.addEventListener('keydown', e => this.sectorKeys(e));
        chart.addEventListener('focusin', e => {
            const el = (e.target as Element).closest?.('[data-fan-key]') ?? null;
            if (el) {
                this.rovingKey = el.getAttribute('data-fan-key') ?? 'f';
                this.applyRoving();
            }
            this.keyRing(el);
            this.hintFirst(el);
        });
        chart.addEventListener('focusout', () => { this.keyRing(null); this.hintFirst(null); });
        const hover = typeof matchMedia === 'function' && matchMedia('(hover: hover)').matches;
        if (hover) {
            chart.addEventListener('pointerover', e => {
                if ((e as PointerEvent).pointerType !== 'mouse') return;
                this.hintFirst((e.target as Element).closest?.('[data-fan-repeat-of]') ?? null);
            });
            chart.addEventListener('pointerleave', () => {
                const a = document.activeElement;
                this.hintFirst(a && chart.contains(a) ? a : null);
            });
        }
    }

    // ------------------------------------------------------------ toolbar

    private wire(container: HTMLElement): void {
        this.wirePill(container);
        container.addEventListener('click', (e) => {
            const t = e.target as Element;
            if (this.lookClick(t)) return;
            const shape = t.closest<HTMLElement>('.fan-shape-btn');
            if (shape?.dataset.fanShape) { this.host.setShape(shape.dataset.fanShape as FanShape); return; }
            const color = t.closest<HTMLElement>('.fan-color-btn');
            if (color?.dataset.fanColor) { this.host.setColorMode(color.dataset.fanColor as FanColorMode); return; }
            if (t.closest('#fan-legend-head')) { this.toggleLegend(); return; }
            const rod = t.closest<HTMLElement>('[data-fan-rod]');
            if (rod?.dataset.fanRod) {
                // §6: a tap in the sheet closes it, so the fan shows the line (the chip names it).
                const inSheet = !!rod.closest('#fan-sheet-items');
                this.toggleRod(rod.dataset.fanRod);
                if (inSheet) this.closeSheet();
                return;
            }
            if (t.closest('.fan-legend-other')) { this.toggleLegendOther(); return; }
            if (t.closest('#fan-legend-chip')) { this.openSheet(); return; }
            if (t.closest('[data-fan-sheet-close]')) { this.closeSheet(); return; }
        });
        container.addEventListener('change', (e) => {
            const input = (e.target as Element).closest?.<HTMLInputElement>('input[data-fan-portraits]');
            if (input) this.host.setPortraits(input.checked);
        });
        // The panel closes on a press outside it (its button toggles it).
        document.addEventListener('pointerdown', (e) => {
            if (this.lookOpen && !(e.target as Element | null)?.closest?.('.fan-look')) this.closeLook(false);
        }, true);
        container.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.lookOpen) { e.preventDefault(); e.stopPropagation(); this.closeLook(true); return; }
            if (e.key === 'Escape' && this.sheetOpen()) { e.preventDefault(); e.stopPropagation(); this.closeSheet(); return; }
            if (this.sheetTabKeys(e)) return;
            if (this.legendRowKeys(e)) return;
            this.radioKeys(e);
        });
        // §5: the mouse over a family line's row previews it (a mouse only; touch has no hover).
        const legendItems = container.querySelector<HTMLElement>('#fan-legend-items');
        if (legendItems && typeof matchMedia === 'function' && matchMedia('(hover: hover)').matches) {
            legendItems.addEventListener('pointerover', (e) => {
                if (e.pointerType !== 'mouse') return;
                const id = (e.target as Element).closest?.<HTMLElement>('[data-fan-rod]')?.dataset.fanRod ?? null;
                if (id && id === this.previewHeld) return;
                this.previewHeld = null;
                this.setPreview(id);
            });
            legendItems.addEventListener('pointerleave', () => {
                this.previewHeld = null;
                this.setPreview(null);
            });
        }
        const gen = container.querySelector<HTMLSelectElement>('#fan-gen-native');
        gen?.addEventListener('change', () => this.host.setGenerations(gen.value === 'all' ? 'all' : parseInt(gen.value, 10)));
        const desc = container.querySelector<HTMLSelectElement>('#fan-desc-native');
        desc?.addEventListener('change', () => this.host.setDescGenerations(parseInt(desc.value, 10)));
        const colorSel = container.querySelector<HTMLSelectElement>('#fan-color-select');
        colorSel?.addEventListener('change', () => this.host.setColorMode(colorSel.value as FanColorMode));

        // §9.4: the browser prints the whole fan in light colours, then the screen's view comes back.
        window.addEventListener('beforeprint', () => this.beforePrint());
        window.addEventListener('afterprint', () => this.afterPrint());
        // The web font changes the measured widths once it is in.
        document.fonts?.ready?.then(() => {
            clearFanMeasureCache();
            if (this.host.active()) this.draw();
        }).catch(() => { /* no font loading API */ });
        // The pills of the tree stand below the toolbar (it may wrap).
        if (typeof ResizeObserver === 'function') {
            const bar = container.querySelector<HTMLElement>('#fan-toolbar');
            if (bar) new ResizeObserver(() => { this.fitLook(); this.publishToolbarBottom(); }).observe(bar);
        }
        // It also moves without changing size (the top bar gives way to the side bar held sideways).
        window.addEventListener('resize', () => {
            if (this.lookOpen) this.placeLook();
            this.publishToolbarBottom();
            requestAnimationFrame(() => this.publishToolbarBottom());
        });
    }

    /** `--fan-toolbar-bottom` on the body: where the toolbar ends (the pills keep below it). */
    private publishToolbarBottom(): void {
        const bar = this.container?.querySelector<HTMLElement>('#fan-toolbar');
        const r = bar?.getBoundingClientRect();
        const value = r && r.height > 0 ? `${Math.round(r.bottom)}px` : '';
        if (value === this.toolbarBottom) return;
        this.toolbarBottom = value;
        if (value) document.body.style.setProperty('--fan-toolbar-bottom', value);
        // A followed research's card stands below the toolbar (and back at the top once the
        // view is left) and the pills move with it: the card is fitted again, then the
        // original person pill keeps clear of them.
        window.dispatchEvent(new Event('strom:fan-toolbar-moved'));
        if (this.pill && !this.pill.hidden) this.placePill();
    }

    /** Arrow keys inside a radio group move the choice (roving tabindex). */
    private radioKeys(e: KeyboardEvent): void {
        const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
        if (!keys.includes(e.key)) return;
        const radio = (e.target as Element).closest<HTMLElement>('[role="radio"]');
        const group = radio?.closest('[role="radiogroup"]');
        if (!radio || !group) return;
        const all = [...group.querySelectorAll<HTMLElement>('[role="radio"]')];
        const i = all.indexOf(radio);
        const n = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1
            : (i + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1) + all.length) % all.length;
        e.preventDefault();
        e.stopPropagation();
        all[n].focus();
        all[n].click();
    }

    /**
     * The generations offered: from 3 to the ring of the furthest known ancestor of the person in the
     * centre, then "All". A number kept from another person stays offered (its outer rings are empty).
     */
    private syncGenerations(gen: HTMLSelectElement, set: FanViewSettings): void {
        const last = Math.max(FAN_MIN_GENERATIONS, set.knownGenerations ?? 0, set.allGenerations ? 0 : set.generations);
        const sig = `${last}|${strings.fan.generationsAll}`;
        if (gen.dataset.sig !== sig) {
            gen.dataset.sig = sig;
            gen.innerHTML = '';
            for (let n = FAN_MIN_GENERATIONS; n <= last; n++) gen.add(new Option(String(n), String(n)));
            gen.add(new Option(strings.fan.generationsAll, 'all'));
        }
        gen.value = set.allGenerations ? 'all' : String(set.generations);
    }

    private syncToolbar(): void {
        const c = this.container;
        if (!c) return;
        const set = this.host.settings();
        const radios = (sel: string, attr: string, value: string) => {
            c.querySelectorAll<HTMLElement>(sel).forEach(b => {
                const on = b.getAttribute(attr) === value;
                b.setAttribute('aria-checked', on ? 'true' : 'false');
                b.tabIndex = on ? 0 : -1;
                b.classList.toggle('is-on', on);
            });
        };
        radios('.fan-shape-btn', 'data-fan-shape', set.shape);
        radios('.fan-color-btn', 'data-fan-color', set.colorMode);
        const gen = c.querySelector<HTMLSelectElement>('#fan-gen-native');
        if (gen) { this.syncGenerations(gen, set); syncDepthStepper(gen); }
        const desc = c.querySelector<HTMLSelectElement>('#fan-desc-native');
        if (desc) { desc.value = String(set.descGenerations); syncDepthStepper(desc); }
        c.querySelector<HTMLElement>('#fan-desc-stepper')?.toggleAttribute('hidden', set.shape !== 'two');
        c.dataset.fanShape = set.shape;
        const colorSel = c.querySelector<HTMLSelectElement>('#fan-color-select');
        if (colorSel) colorSel.value = set.colorMode;
        this.syncLook();
        this.fitLook();
        this.publishToolbarBottom();
    }

    // ------------------------------------------------------------ the Appearance panel (spec 118 §1, §10)

    /**
     * The panel's sections, one source for the toolbar's panel and the phone
     * sheet's tab (`prefix` keeps their ids apart): the styles as tiles, the
     * family lines' scope as a segment, the sectors' text as rows, the
     * portraits' switch with its state, and the foot (the default or not).
     */
    private lookSectionsHtml(prefix: string): string {
        const S = strings.fan;
        const esc = this.host.esc;
        const id = (k: string) => `${prefix}-${k}`;
        const radio = (form: string, attr: string, value: string, cls: string, inner: string) =>
            `<button type="button" role="radio" class="${cls} sel-opt" data-sel-form="${form}" ${attr}="${value}" aria-checked="false" tabindex="-1">${inner}</button>`;
        const styles: Array<[FanStyle, string, string]> = [
            ['color', S.styleColor, S.styleHintColor], ['pastel', S.stylePastel, S.styleHintPastel],
            ['antique', S.styleAntique, S.styleHintAntique], ['mono', S.styleMono, S.styleHintMono],
        ];
        const tiles = styles.map(([v, name, hint]) => radio('tile', 'data-fan-style', v, 'fan-look-tile',
            fanStylePreviewSvg(v) + `<span class="fan-look-tname">${esc(name)}</span><span class="fan-look-thint">${esc(hint)}</span>`)).join('');
        const scopes = ([['all', S.scopeAll], ['main', S.scopeMain]] as Array<[FanRodScope, string]>)
            .map(([v, name]) => radio('seg', 'data-fan-scope', v, 'fan-look-scope', esc(name))).join('');
        const contents = ([['years', S.contentYears, S.contentYearsEx], ['places', S.contentPlaces, S.contentPlacesEx], ['names', S.contentNames, S.contentNamesEx]] as Array<[FanContent, string, string]>)
            .map(([v, name, ex]) => radio('row', 'data-fan-content', v, 'fan-look-row',
                `<span class="fan-look-row-name">${esc(name)}</span><span class="fan-look-row-ex">${esc(ex)}</span>`)).join('');
        const head = (k: string, text: string) => `<span class="fan-look-h" id="${id(`h-${k}`)}">${esc(text)}</span>`;
        return `<div class="fan-look-sec" data-look-sec="style">${head('style', S.lookStyle)}`
            + `<div class="fan-look-tiles" role="radiogroup" aria-labelledby="${id('h-style')}">${tiles}</div></div>`
            + `<div class="fan-look-sec" data-look-sec="rods">${head('rods', S.lookRods)}`
            + `<div class="fan-look-seg sel-seg" role="radiogroup" aria-labelledby="${id('h-rods')}" aria-describedby="${id('rods-note')}">${scopes}</div>`
            + `<p class="fan-look-note" id="${id('rods-note')}"></p></div>`
            + `<div class="fan-look-sec" data-look-sec="text">${head('text', S.lookText)}`
            + `<div class="fan-look-rows" role="radiogroup" aria-labelledby="${id('h-text')}">${contents}</div></div>`
            + `<div class="fan-look-sec" data-look-sec="portraits"><label class="settings-checkbox">`
            + `<input type="checkbox" role="switch" id="${id('portraits')}" data-fan-portraits>`
            + `<span>${esc(S.portraits)}<span class="fan-look-sub">${esc(S.portraitsSub)}</span></span></label>`
            + `<p class="fan-look-state" data-fan-look-state aria-live="polite" hidden></p></div>`
            + '<div class="fan-look-foot" data-fan-look-foot></div>';
    }

    /** The panel's and the sheet's choices, the foot and the mark as the look stands. */
    private syncLook(): void {
        const c = this.container;
        if (!c) return;
        const S = strings.fan;
        const esc = this.host.esc;
        const holders = [c.querySelector<HTMLElement>('#fan-look-panel'), c.querySelector<HTMLElement>('#fan-sheet-look')]
            .filter((e): e is HTMLElement => !!e);
        if (this.lookStrings !== strings.fan || holders.some(h => !h.firstElementChild)) {
            this.lookStrings = strings.fan;
            for (const h of holders) h.innerHTML = this.lookSectionsHtml(h.id === 'fan-look-panel' ? 'fan-look' : h.id);
        }
        const set = this.host.settings();
        const look = { style: set.style ?? 'color', scope: set.rodScope ?? 'all', content: set.content ?? 'years' };
        const rodOn = set.colorMode === 'rod';
        const differs = this.host.lookDiffers();
        const foot = differs
            ? `<p class="fan-look-foot-state">${esc(S.lookDiffers)}</p>`
                + `<button type="button" class="fan-look-save" data-fan-look-save>${esc(S.lookSaveDefault)}</button>`
                + `<button type="button" class="link-button" data-fan-look-reset>${esc(S.lookResetDefault)}</button>`
            : `<p class="fan-look-foot-state">${esc(S.lookIsDefault)} <button type="button" class="link-button" data-fan-look-settings>${esc(S.lookIsDefaultLink)}</button></p>`;
        for (const h of holders) {
            const radios = (attr: string, value: string) => h.querySelectorAll<HTMLElement>(`[${attr}]`).forEach(b => {
                const on = b.getAttribute(attr) === value;
                b.setAttribute('aria-checked', on ? 'true' : 'false');
                b.tabIndex = on ? 0 : -1;
                b.classList.toggle('is-on', on);
            });
            radios('data-fan-style', look.style);
            radios('data-fan-scope', look.scope);
            radios('data-fan-content', look.content);
            // §1: the family lines' scope stays in view outside the family-line colours, inactive.
            h.querySelector('[data-look-sec="rods"]')?.classList.toggle('is-off', !rodOn);
            h.querySelectorAll<HTMLElement>('[data-fan-scope]').forEach(b => {
                if (rodOn) b.removeAttribute('aria-disabled'); else b.setAttribute('aria-disabled', 'true');
            });
            const note = h.querySelector<HTMLElement>('.fan-look-note');
            if (note) note.textContent = rodOn ? S.scopeNote : S.scopeOff;
            const sw = h.querySelector<HTMLInputElement>('input[data-fan-portraits]');
            if (sw) sw.checked = !!set.portraits;
            const f = h.querySelector<HTMLElement>('[data-fan-look-foot]');
            if (f && f.innerHTML !== foot) {
                // The foot's control with the focus hands it to the foot's new one (save → the Settings link).
                const had = f.contains(document.activeElement);
                f.innerHTML = foot;
                if (had) f.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
            }
        }
        this.syncPortraitState();
        // "Differs from the default": the copper bullet on the button and the sheet's tab.
        const btn = c.querySelector<HTMLElement>('#fan-look-btn');
        if (btn) {
            btn.setAttribute('aria-label', differs ? S.lookDiffersAria(S.look) : S.look);
            btn.title = S.look;
        }
        c.querySelectorAll<HTMLElement>('.fan-look-mark').forEach(m => { m.hidden = !differs; });
        c.querySelector<HTMLElement>('#fan-sheet-tab-look')?.setAttribute('aria-label', differs ? S.lookDiffersAria(S.look) : S.look);
    }

    /** The portraits' state under the switch (§6): nobody has one, or how many are in. */
    private syncPortraitState(): void {
        const c = this.container;
        if (!c) return;
        const states = c.querySelectorAll<HTMLElement>('[data-fan-look-state]');
        if (!states.length) return;
        let text = '';
        if (this.host.settings().portraits) {
            const n = this.portraitCounts();
            if (n && !n.any) text = strings.fan.portraitsNone;
            else if (n && n.ready < n.total) text = strings.fan.portraitsLoading(n.ready, n.total);
        }
        states.forEach(el => {
            if (el.textContent !== text) el.textContent = text;
            el.hidden = !text;
        });
    }

    /** A click of the panel's or the sheet's controls (true: handled). */
    private lookClick(t: Element): boolean {
        if (t.closest('#fan-look-btn')) { this.toggleLook(); return true; }
        const tab = t.closest<HTMLElement>('[data-fan-sheet-tab]');
        if (tab) { this.setSheetTab(tab.dataset.fanSheetTab === 'look' ? 'look' : 'colors', true); return true; }
        const style = t.closest<HTMLElement>('[data-fan-style]');
        if (style) { this.host.setStyle(style.dataset.fanStyle as FanStyle); return true; }
        const scope = t.closest<HTMLElement>('[data-fan-scope]');
        if (scope) {
            if (scope.getAttribute('aria-disabled') !== 'true') this.host.setRodScope(scope.dataset.fanScope as FanRodScope);
            return true;
        }
        const content = t.closest<HTMLElement>('[data-fan-content]');
        if (content) { this.host.setContent(content.dataset.fanContent as FanContent); return true; }
        if (t.closest('[data-fan-look-save]')) { this.host.saveLookAsDefault(); return true; }
        if (t.closest('[data-fan-look-reset]')) { this.host.resetLookToDefault(); return true; }
        if (t.closest('[data-fan-look-settings]')) {
            this.closeLook(false);
            this.closeSheet(false);
            this.host.openSettings();
            return true;
        }
        return false;
    }

    private toggleLook(): void {
        if (this.lookOpen) this.closeLook(true);
        else this.openLook();
    }

    private openLook(): void {
        const c = this.container;
        const panel = c?.querySelector<HTMLElement>('#fan-look-panel');
        const btn = c?.querySelector<HTMLElement>('#fan-look-btn');
        if (!panel || !btn) return;
        this.closeMenu(false);
        this.lookOpen = true;
        this.syncLook();
        panel.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
        btn.classList.add('is-on');
        this.placeLook();
        panel.querySelector<HTMLElement>('[data-fan-style][aria-checked="true"]')?.focus({ preventScroll: true });
    }

    private closeLook(refocus: boolean): void {
        if (!this.lookOpen) return;
        this.lookOpen = false;
        const c = this.container;
        const panel = c?.querySelector<HTMLElement>('#fan-look-panel');
        const btn = c?.querySelector<HTMLElement>('#fan-look-btn');
        if (panel) panel.hidden = true;
        btn?.setAttribute('aria-expanded', 'false');
        btn?.classList.remove('is-on');
        if (refocus) btn?.focus();
    }

    /** The panel and the sheet again (the look changed while the view is not shown). */
    refreshLook(): void {
        this.syncLook();
    }

    /**
     * §1: the open panel keeps clear of the highlight's pill (#evidence-pill,
     * fixed above the stage) where the two overlap side by side: it starts 6px
     * below the pill and is no taller than the room left.
     */
    private placeLook(): void {
        const c = this.container;
        const look = c?.querySelector<HTMLElement>('#fan-look');
        const panel = c?.querySelector<HTMLElement>('#fan-look-panel');
        if (!look || !panel) return;
        panel.style.removeProperty('--fan-look-top');
        panel.style.removeProperty('max-height');
        const pill = document.getElementById('evidence-pill');
        if (!pill || pill.hidden || pill.getClientRects().length === 0) return;
        const p = pill.getBoundingClientRect(), r = panel.getBoundingClientRect();
        if (p.right <= r.left || p.left >= r.right || p.bottom + 6 <= r.top || p.top >= r.bottom) return;
        const top = Math.ceil(p.bottom + 6);
        panel.style.setProperty('--fan-look-top', `${top - Math.round(look.getBoundingClientRect().top)}px`);
        panel.style.maxHeight = `calc(100dvh - ${top}px - var(--bottom-bar-h, 0px) - 16px)`;
    }

    /**
     * §1: where the toolbar would wrap with the button's label (a computer),
     * the button keeps its icon only; the toolbar wraps as before only when
     * not even the icon fits.
     */
    private fitLook(): void {
        const c = this.container;
        const look = c?.querySelector<HTMLElement>('#fan-look');
        const first = c?.querySelector<HTMLElement>('#fan-toolbar')?.firstElementChild as HTMLElement | null | undefined;
        if (!look || !first || first === look) return;
        look.classList.remove('is-compact');
        if (look.getClientRects().length === 0 || look.offsetParent === null) return;
        if (typeof matchMedia === 'function' && matchMedia('(max-width: 1024px)').matches) return;
        if (look.getBoundingClientRect().top >= first.getBoundingClientRect().bottom - 1) look.classList.add('is-compact');
    }

    /** The phone sheet's tab: Colours (the legend) or Appearance (the panel's sections). */
    private setSheetTab(tab: 'colors' | 'look', focus: boolean): void {
        this.sheetTab = tab;
        const c = this.container;
        if (!c) return;
        c.querySelectorAll<HTMLElement>('[data-fan-sheet-tab]').forEach(b => {
            const on = b.dataset.fanSheetTab === tab;
            b.setAttribute('aria-selected', on ? 'true' : 'false');
            b.tabIndex = on ? 0 : -1;
        });
        const colors = c.querySelector<HTMLElement>('#fan-sheet-colors');
        const look = c.querySelector<HTMLElement>('#fan-sheet-look');
        if (colors) colors.hidden = tab !== 'colors';
        if (look) look.hidden = tab !== 'look';
        c.querySelector<HTMLElement>('.fan-sheet-panel')?.setAttribute('aria-labelledby', `fan-sheet-tab-${tab}`);
        if (tab === 'look') this.syncLook();
        if (focus) c.querySelector<HTMLElement>(`#fan-sheet-tab-${tab}`)?.focus();
    }

    /** ← / → / Home / End between the sheet's tabs. */
    private sheetTabKeys(e: KeyboardEvent): boolean {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return false;
        const tab = (e.target as Element).closest?.<HTMLElement>('[data-fan-sheet-tab]');
        if (!tab) return false;
        e.preventDefault();
        e.stopPropagation();
        const next = e.key === 'Home' ? 'colors' : e.key === 'End' ? 'look' : tab.dataset.fanSheetTab === 'look' ? 'colors' : 'look';
        this.setSheetTab(next, true);
        return true;
    }

    // ------------------------------------------------------------ legend

    private colorLabel(mode: FanColorMode): string {
        const S = strings.fan;
        return mode === 'line' ? S.colorLine : mode === 'rod' ? S.colorRod : S.colorGender;
    }

    /** The legend rows with their swatches in the three themes (switching the theme needs no redraw). */
    private legendRows(): Array<{ item: FanLegendItem; light: FanLegendItem; dark: FanLegendItem; print: FanLegendItem }> {
        const model = this.model;
        if (!model) return [];
        const mode = this.host.settings().colorMode;
        const rc = this.rodColors();
        const style = this.style();
        const of = (theme: FanTheme) => fanLegend(model, mode, theme, rc, style);
        const light = of('light'), dark = of('dark'), print = of('print');
        return light.map((item, i) => ({ item, light: item, dark: dark[i] ?? item, print: print[i] ?? item }));
    }

    /** The family lines of the legend in the three themes (computed once per assignment, the lines named once). */
    private rodLegends(): RodLegends | null {
        const a = this.rodColors();
        if (!a) return null;
        if (this.rodLegendCache?.a === a) return this.rodLegendCache.l;
        const labelOf = (id: RodId) => this.rodName(a, id);
        const l = { light: fanRodLegend(a, 'light', labelOf), dark: fanRodLegend(a, 'dark', labelOf), print: fanRodLegend(a, 'print', labelOf) };
        this.rodLegendCache = { a, l };
        return l;
    }

    /** A family line's name as the tree overview writes it (the names computed once per index). */
    private rodName(a: FanRodAssignment, id: RodId): string {
        if (this.rodLabelCache?.index !== a.index) this.rodLabelCache = { index: a.index, labels: rodLabels(a.index) };
        return this.rodLabelCache.labels.get(id) ?? '';
    }

    private rodLabelCache: { index: FanRodAssignment['index']; labels: Map<RodId, string> } | null = null;

    /**
     * A legend swatch in the three themes. A black-and-white row's pattern
     * (spec 118 §4) comes along as `data-pat` and a data-URI image per theme
     * (`--slp`, `--sdp`, `--spp`) in that theme's ink.
     */
    private swatch(r: { light: FanLegendItem; dark: FanLegendItem; print: FanLegendItem }): string {
        const v = (name: string, a: FanLegendItem) => `--${name}:${a.color};--${name}2:${a.color2 ?? a.color};`;
        const pat = r.light.pattern;
        let p = '';
        if (pat) {
            const style = this.style();
            const img = (theme: FanTheme) => `url('data:image/svg+xml,${encodeURIComponent(fanPatternSvg(pat, fanPalette(theme, style).text))}')`;
            p = `--slp:${img('light')};--sdp:${img('dark')};--spp:${img('print')};`;
        }
        return `<span class="fan-sw" aria-hidden="true"${pat ? ` data-pat="${pat}"` : ''} style="${v('sl', r.light)}${v('sd', r.dark)}${v('sp', r.print)}${p}"></span>`;
    }

    private legendItemsHtml(): string {
        const esc = this.host.esc;
        const rods = this.host.settings().colorMode === 'rod' ? this.rodLegends() : null;
        const rows = rods ? [this.rodLegendHtml(rods)] : this.legendRows().map(r =>
            `<div class="fan-legend-row sel-opt" data-sel-form="row" data-fan-legend="${esc(r.item.key)}">${this.swatch(r)}`
            + `<span class="fan-legend-label">${esc(r.item.label)}</span>`
            + (r.item.who ? `<span class="fan-legend-who">${esc(r.item.who)}</span>` : '')
            + '</div>');
        if (this.model && fanHasRepeats(this.model)) {
            rows.push(`<div class="fan-legend-row fan-legend-repeats sel-opt" data-sel-form="row" data-fan-legend="repeats"><span class="fan-sw fan-sw-hatch" aria-hidden="true"></span>`
                + `<span class="fan-legend-label">${esc(strings.fan.legendRepeats)}</span></div>`);
        }
        return rows.join('');
    }

    /**
     * The family lines of the fan (spec 114 §4): a part per side (the
     * father's, the mother's, the descendants) with its heading, then "Other"
     * (the smaller lines, each in its colour, expandable; K1.7) and "no family
     * line". The rows are buttons (§5): pressed is the tree's chosen line
     * (spec 039); a chosen smaller line marks "Other" while it is closed.
     */
    private rodLegendHtml(L: RodLegends): string {
        const S = strings.fan;
        const esc = this.host.esc;
        const sel = this.host.selectedRod?.() ?? null;
        const coloured = sel !== null && L.light.groups.some(g => g.items.some(i => i.key === sel));
        const small = sel !== null && L.light.other.some(i => i.key === sel);
        const pressed = coloured || (small && this.legendOtherOpen) ? sel : null;
        const heads: Record<FanRodGroup, string> = { P: S.legendFatherSide, M: S.legendMotherSide, D: S.legendDescendants };
        const greyOf = (theme: FanTheme): FanLegendItem => ({ key: '', label: '', color: fanPalette(theme, this.style()).grey });
        const greySw = this.swatch({ light: greyOf('light'), dark: greyOf('dark'), print: greyOf('print') });
        const arrow = (a: string) => `<span class="fan-legend-arrow" aria-hidden="true">${a}</span>`;
        const row = (r: { light: FanLegendItem; dark: FanLegendItem; print: FanLegendItem }, sub: boolean): string => {
            const i = r.light;
            const aria = S.legendRowAria(i.label, i.count ?? 0) + (i.focus ? `, ${S.legendCentreAria}` : '');
            return `<button type="button" class="fan-legend-row fan-legend-rod sel-opt${sub ? ' fan-legend-sub' : ''}" data-sel-form="row"`
                + ` data-fan-legend="${esc(i.key)}" data-fan-rod="${esc(i.key)}" aria-pressed="${i.key === pressed}" aria-label="${esc(aria)}" tabindex="-1">`
                + this.swatch(r)
                + `<span class="fan-legend-label">${esc(i.label)}${i.focus ? `<span class="fan-legend-centre"> · ${esc(S.legendCentre)}</span>` : ''}</span>`
                + `<span class="fan-legend-who">${esc(i.who ?? '')}</span>${sub ? arrow('') : ''}</button>`;
        };
        const noRod = (sub: boolean) => `<div class="fan-legend-row fan-legend-norod sel-opt${sub ? ' fan-legend-sub' : ''}" data-sel-form="row" data-fan-legend="noRod">${greySw}`
            + `<span class="fan-legend-label">${esc(S.legendNoRod)}</span><span class="fan-legend-who">${L.light.noRod}×</span>${sub ? arrow('') : ''}</div>`;
        let html = '';
        L.light.groups.forEach((g, gi) => {
            html += `<div class="fan-legend-group">${esc(heads[g.group])}</div>`;
            g.items.forEach((light, k) => {
                html += row({ light, dark: L.dark.groups[gi]?.items[k] ?? light, print: L.print.groups[gi]?.items[k] ?? light }, false);
            });
        });
        if (L.light.otherRods) {
            const open = this.legendOtherOpen;
            const otherOf = (l: FanRodLegend): FanLegendItem => ({ key: '', label: '', ...fanRodOtherSwatch(l.other) });
            const otherSw = this.swatch({ light: otherOf(L.light), dark: otherOf(L.dark), print: otherOf(L.print) });
            html += `<button type="button" class="fan-legend-row fan-legend-other sel-opt${small && !open ? ' is-selected' : ''}" data-sel-form="row"`
                + ` data-fan-legend="rodOther" aria-expanded="${open}" tabindex="-1">${otherSw}`
                + `<span class="fan-legend-label">${esc(L.light.grey ? S.legendOtherGrey(L.light.otherRods) : S.legendOther(L.light.otherRods))}</span>`
                + `<span class="fan-legend-who">${L.light.otherPeople}×</span>${arrow(open ? '▾' : '▸')}</button>`;
            if (open) {
                L.light.other.forEach((light, k) => { html += row({ light, dark: L.dark.other[k] ?? light, print: L.print.other[k] ?? light }, true); });
                if (L.light.noRod) html += noRod(true);
            }
        } else if (L.light.noRod) html += noRod(false);
        // §3: the scope of the colours where its effect shows (one state with the panel).
        const scope = this.host.settings().rodScope ?? 'all';
        const scopeBtn = (v: FanRodScope, name: string) => `<button type="button" role="radio" class="sel-opt${scope === v ? ' is-on' : ''}" data-sel-form="seg"`
            + ` data-fan-scope="${v}" data-fan-legend="scope-${v}" aria-checked="${scope === v}" tabindex="${scope === v ? 0 : -1}">${esc(name)}</button>`;
        const seg = `<div class="fan-legend-scope sel-seg" role="radiogroup" aria-label="${esc(S.lookRods)}">`
            + scopeBtn('all', S.scopeAll) + scopeBtn('main', S.scopeMain) + '</div>';
        return seg + (html ? `<div class="fan-legend-rods" role="group" aria-label="${esc(S.legendRowsAria)}">${html}</div>` : '');
    }

    /** The chip's three dots: the first line of each side; a side missing takes the father's side's next line (§4). */
    private chipDots(): Array<{ light: string; dark: string }> {
        const L = this.host.settings().colorMode === 'rod' ? this.rodLegends() : null;
        if (!L) return this.legendRows().slice(0, 3).map(r => ({ light: r.light.color, dark: r.dark.color }));
        const pick = (gi: number, k: number) => ({ light: L.light.groups[gi].items[k].color, dark: L.dark.groups[gi]?.items[k]?.color ?? L.light.groups[gi].items[k].color });
        const dots = L.light.groups.map((_, gi) => pick(gi, 0));
        const p = L.light.groups.findIndex(g => g.group === 'P');
        for (let k = 1; dots.length < 3 && p >= 0 && k < L.light.groups[p].items.length; k++) dots.push(pick(p, k));
        if (!dots.length) dots.push({ light: fanPalette('light', this.style()).grey, dark: fanPalette('dark', this.style()).grey });
        return dots.slice(0, 3);
    }

    private renderLegend(): void {
        const c = this.container;
        if (!c) return;
        const mode = this.host.settings().colorMode;
        if (mode !== 'rod' || !this.legendOpen) this.setPreview(null);
        const label = this.colorLabel(mode);
        const esc = this.host.esc;
        const items = this.legendItemsHtml();
        const legend = c.querySelector<HTMLElement>('#fan-legend');
        const head = c.querySelector<HTMLElement>('#fan-legend-head');
        const list = c.querySelector<HTMLElement>('#fan-legend-items');
        legend?.classList.toggle('is-open', this.legendOpen);
        legend?.toggleAttribute('hidden', !this.model);
        // Back / forward stand above the card at its height (T54 H1).
        if (legend) syncFanLegendLift(legend);
        if (head) {
            head.innerHTML = `<span class="fan-legend-title">${esc(strings.fan.legend)} · ${esc(label)}</span>`
                + `<span class="fan-legend-arrow" aria-hidden="true">${this.legendOpen ? '▾' : '▸'}</span>`;
            head.setAttribute('aria-expanded', this.legendOpen ? 'true' : 'false');
        }
        const sheetItems = c.querySelector<HTMLElement>('#fan-sheet-items');
        if (items !== this.legendHtml) {
            this.legendHtml = items;
            // The row with the keyboard focus keeps it (a click re-renders the rows).
            const active = document.activeElement;
            const lists = [list, sheetItems].filter((e): e is HTMLElement => !!e);
            const holder = lists.find(e => active instanceof HTMLElement && e.contains(active)) ?? null;
            const key = holder && active instanceof HTMLElement ? active.closest<HTMLElement>('[data-fan-legend]')?.dataset.fanLegend ?? null : null;
            for (const e of lists) e.innerHTML = items;
            for (const e of lists) this.legendRoving(e);
            if (holder) {
                const again = [...holder.querySelectorAll<HTMLElement>('button[data-fan-legend]')].find(b => b.dataset.fanLegend === key)
                    ?? holder.querySelector<HTMLElement>('.fan-legend-rods button[tabindex="0"]');
                again?.focus({ preventScroll: true });
            }
        }
        const chip = c.querySelector<HTMLElement>('#fan-legend-chip');
        if (chip) {
            // §6: a highlighted line in the fan: its swatch and name (the pill below carries the ×).
            const rod = this.chipRod();
            let html: string;
            if (rod) {
                html = this.swatch(rod) + `<span class="fan-chip-label">${esc(rod.light.label)}</span>`;
                chip.setAttribute('aria-label', strings.fan.colorsChipRod(label, rod.light.label));
            } else {
                const dots = this.chipDots()
                    .map(d => `<span class="fan-chip-dot" style="--sl:${d.light};--sd:${d.dark}"></span>`).join('');
                html = `<span class="fan-chip-dots" aria-hidden="true">${dots}</span><span class="fan-chip-label">${esc(label)}</span>`;
                chip.setAttribute('aria-label', strings.fan.colorsChip(label));
            }
            html += '<span class="fan-chip-arrow" aria-hidden="true">▴</span>';
            if (chip.innerHTML !== html) chip.innerHTML = html;
            chip.classList.toggle('has-rod', !!rod);
            chip.toggleAttribute('hidden', !this.model);
        }
    }

    /** The chip's family line: the chosen one while it is highlighted and drawn in the fan (colours by family lines). */
    private chipRod(): { light: FanLegendItem; dark: FanLegendItem; print: FanLegendItem } | null {
        const id = this.host.highlightedRod?.() ?? null;
        const L = id && this.host.settings().colorMode === 'rod' ? this.rodLegends() : null;
        if (!L || !id) return null;
        const find = (l: FanRodLegend) => l.groups.flatMap(g => g.items).concat(l.other).find(i => i.key === id) ?? null;
        const light = find(L.light);
        if (!light) return null;
        return { light, dark: find(L.dark) ?? light, print: find(L.print) ?? light };
    }

    /** One tab stop in the legend's rows: the pressed row, else "Other" when it marks the chosen line, else the first. */
    private legendRoving(list: HTMLElement, to?: HTMLElement): void {
        const rows = [...list.querySelectorAll<HTMLElement>('.fan-legend-rods > button')];
        const on = to ?? rows.find(b => b.getAttribute('aria-pressed') === 'true') ?? rows.find(b => b.classList.contains('is-selected')) ?? rows[0];
        for (const b of rows) b.tabIndex = b === on ? 0 : -1;
    }

    /** ↑ / ↓ / Home / End between the legend's rows ("Other" among them); Enter and Space are the buttons' own. */
    private legendRowKeys(e: KeyboardEvent): boolean {
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return false;
        const row = (e.target as Element).closest?.<HTMLElement>('.fan-legend-rods > button');
        const list = row?.closest<HTMLElement>('#fan-legend-items, #fan-sheet-items');
        if (!row || !list) return false;
        const rows = [...list.querySelectorAll<HTMLElement>('.fan-legend-rods > button')];
        const i = rows.indexOf(row);
        const n = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1
            : Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowUp' ? -1 : 1)));
        e.preventDefault();
        e.stopPropagation();
        this.legendRoving(list, rows[n]);
        rows[n].focus();
        return true;
    }

    /** The legend again (the chosen family line changed). */
    refreshLegend(): void {
        this.renderLegend();
    }

    /** A family line's row: chosen as the tree's line (spec 039), pressed again: the whole tree (§5). */
    private toggleRod(id: string): void {
        this.previewHeld = id;
        this.setPreview(null);
        const sel = this.host.selectedRod?.() ?? null;
        this.host.selectRod?.(sel === id ? null : id);
    }

    /** "Other" expanded or closed (kept on the device; a satellite window in its memory only). */
    private toggleLegendOther(): void {
        this.legendOtherOpen = !this.legendOtherOpen;
        if (this.host.remembersPrefs?.() !== false) {
            try { localStorage.setItem(FAN_STORAGE_KEYS.legendOtherOpen, this.legendOtherOpen ? '1' : '0'); } catch { /* ignore */ }
        }
        this.renderLegend();
    }

    /** The preview of a family line under the mouse (null: none, the chosen line shows again). */
    private setPreview(id: string | null): void {
        if (id === this.previewId) return;
        const a = id ? this.rodColors() : null;
        this.previewId = a ? id : null;
        if (!a || !id) { this.host.previewRod?.(null); return; }
        const rod = id as RodId;
        this.host.previewRod?.({ hit: new Set(realRodMembers(a.index, rod)), faint: new Set(realRodSpouses(a.index, rod)) });
    }

    private toggleLegend(): void {
        this.legendOpen = !this.legendOpen;
        if (this.host.remembersPrefs?.() !== false) {
            try { localStorage.setItem(FAN_STORAGE_KEYS.legendOpen, this.legendOpen ? '1' : '0'); } catch { /* ignore */ }
        }
        this.renderLegend();
    }

    private sheetOpen(): boolean {
        const sheet = this.container?.querySelector<HTMLElement>('#fan-sheet');
        return !!sheet && !sheet.hidden;
    }

    private openSheet(): void {
        const c = this.container;
        const sheet = c?.querySelector<HTMLElement>('#fan-sheet');
        if (!c || !sheet) return;
        this.sheetReturn = c.querySelector<HTMLElement>('#fan-legend-chip');
        sheet.hidden = false;
        this.setSheetTab(this.sheetTab, false);
        this.sheetReturn?.setAttribute('aria-expanded', 'true');
        const pane = this.sheetTab === 'look' ? '#fan-sheet-look' : '#fan-sheet-colors';
        c.querySelector<HTMLElement>(`${pane} [role="radio"][aria-checked="true"]`)?.focus();
    }

    private closeSheet(refocus = true): void {
        const sheet = this.container?.querySelector<HTMLElement>('#fan-sheet');
        if (!sheet || sheet.hidden) return;
        sheet.hidden = true;
        this.sheetReturn?.setAttribute('aria-expanded', 'false');
        if (refocus) this.sheetReturn?.focus();
        this.sheetReturn = null;
    }

    // ------------------------------------------------------------ print

    private beforePrint(): void {
        // The tiled poster prints its own sheets.
        if (!this.host.active() || !this.zoom || !this.model || document.body.classList.contains('poster-printing')) return;
        this.printView = this.zoom.getView();
        this.printing = true;
        this.closeSheet();
        this.zoom.reset();
        this.draw();
    }

    private afterPrint(): void {
        if (!this.printing) return;
        this.printing = false;
        const v = this.printView;
        this.printView = null;
        if (!this.zoom || !this.model) return;
        const restore = () => {
            if (!this.zoom || this.printing) return;
            if (v) this.zoom.setView(v, false);
            this.draw();
        };
        restore();
        // The screen's layout comes back with a resize, which starts from the
        // whole fan: the view is put back once more after it (two frames later).
        requestAnimationFrame(() => requestAnimationFrame(restore));
    }
}
