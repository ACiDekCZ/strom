/**
 * Desktop toolbar fit: the toolbar gives way step by step when it cannot hold
 * every control with its full label.
 *
 * Fixed widths cannot know the content: a tree tied to a research adds the
 * Research button and the research state beside the logo, and the labels
 * differ by language (de is the widest). So the fit is measured instead. The
 * toolbar is too tight when it overflows (its last button is cut at the
 * window edge), the tree switcher is squeezed below its own pill (which then
 * slides under the search field), the pill keeps its place but its tree name
 * is cut shorter than the name's own cap (de at 1440 with a research: "F."),
 * the search field of any tree is narrower than SEARCH_MIN_PX (de and pl
 * without a research at 1300 px: a stub of 8-36 px), or a research tree's
 * search field cannot hold its placeholder (up to SEARCH_ROOM_CAP_PX; for the
 * magnifier of step 5 up to SEARCH_FOLD_CAP_PX, the short form then shows). The
 * steps (spec 073 §1.2), each taken only when the
 * ones before it are not enough:
 *
 *   0. `.toolbar-tag-name`: a tree name beside the "Sample" tag (spec 143 §1)
 *      gives up its wider cap (210 px) for the plain one (130 px) first, so a
 *      tight row does not take the tag's extra room for a squeezed name and
 *      cap it at 56 px (no effect on a tree without the tag);
 *   1. `.toolbar-add-compact`: "＋ Add person" → ＋ alone (its tooltip and
 *      accessible name stay);
 *   2. `.toolbar-squeeze`: narrower view tabs, no "/" hint;
 *   3. `.toolbar-squeeze-2`: "Actions ▾" → ⋯;
 *   4. `.toolbar-squeeze-name`: the tree's name capped shorter ("…", the
 *      whole name in its tooltip);
 *   5. `.toolbar-squeeze-3`: the search field → the magnifier, the field
 *      opens over the toolbar.
 *
 * Step 4 is left again once step 5 is taken when the name then fits whole
 * (the magnifier frees more room than the cap took). The view tabs never fold. A renamed tree is measured again (the name's text
 * is watched: a name squeezed before and after need not change any size).
 *
 * Each step is measured with the steps before it taken and itself not, so the
 * decision is a function of the width and the content alone and cannot
 * oscillate. Leaving a step asks for HYSTERESIS_PX of spare room, so a window
 * resized across a boundary does not flip it pixel by pixel.
 *
 * The fixed 1180–1280 px rule in index.html (a research tree, ＋ alone) stays:
 * measured on top of it, the toolbar fits and the first class is not needed there.
 *
 * The tablet toolbar (641–1024 px, not a phone held sideways) carries the
 * person in the centre with its two depth steppers, then the line picker
 * ("Stammlinien ▾") and ⧉. Its widths are fixed by media queries too, but the
 * labels differ by language and font: in de at 1024 px the steppers ran out
 * of the person's group under the line picker. It is measured as well; too
 * tight is the toolbar overflowing, the person's group not holding its own
 * controls, the person's name squeezed below TABLET_NAME_MIN_PX, or the tree
 * switcher's pill squeezed under the search field (its name may be cut
 * shorter than its cap: the field keeps its room first). Its steps:
 *
 *   1. `.toolbar-focus-short`: the steppers' words → ↑ / ↓ (their group's
 *      title and the buttons' accessible names stay; 641–900 px always);
 *   2. `.toolbar-focus-nocount`: no "28 of 29 people" (641–768 px always);
 *   3. `.toolbar-focus-nobulk`: no "Children & siblings" switch (the person
 *      menu still offers the step);
 *   4. `.toolbar-squeeze-3`: the search field → the magnifier, as step 5 above.
 *   5. `.toolbar-focus-nohome`: no ⌂ "Focus default person" (spec 111; the
 *      shortcut H still works), only where even the magnifier leaves no room.
 *
 * Every step is taken too while the search input is narrower than
 * TABLET_SEARCH_MIN_PX, so finding a person keeps its room before the other
 * controls do, and a field that still cannot have it becomes the magnifier
 * (de and pl at 641-768 px with the sample tree: a stub of 8-63 px before).
 */

import { isDesktop, isPhoneBar, isTablet } from '../breakpoints.js';
import { strings } from '../strings.js';

/** The steps in their order (see above). */
export const TOOLBAR_FIT_STEPS = ['toolbar-tag-name', 'toolbar-add-compact', 'toolbar-squeeze', 'toolbar-squeeze-2', 'toolbar-squeeze-name', 'toolbar-squeeze-3'] as const;
/** The tablet steps in their order (see above). */
export const TOOLBAR_TABLET_FIT_STEPS = ['toolbar-focus-short', 'toolbar-focus-nocount', 'toolbar-focus-nobulk', 'toolbar-squeeze-3', 'toolbar-focus-nohome'] as const;
const HYSTERESIS_PX = 16;
/** The person's name on the tablet toolbar keeps at least this much (or its whole width when shorter). */
export const TABLET_NAME_MIN_PX = 64;
/** The desktop search input of every tree keeps at least this width (else the steps above are taken). */
export const SEARCH_MIN_PX = 80;
/** The tablet's search input keeps at least this width beside the "Children & siblings" switch. */
export const TABLET_SEARCH_MIN_PX = SEARCH_MIN_PX;
/**
 * The search input never asks for more room than this (a long placeholder may be cut).
 * 160: de "Im Stammbaum suchen…" (spec 165 §1) is 151 px in the bar's font; the others stay under 120.
 */
export const SEARCH_ROOM_CAP_PX = 160;
/**
 * The magnifier (step 5) is taken for a placeholder only when the field cannot hold this much of it (as
 * before spec 165): a field with this room keeps its short form ("Suchen…") rather than fold. With 160 px
 * de's research tree with a long name folded its search into the magnifier at 1440 px.
 */
export const SEARCH_FOLD_CAP_PX = 120;

let measureCtx: CanvasRenderingContext2D | null | undefined;
const placeholderWidths = new Map<string, number>();

/** The width the search input's placeholder needs, in its own font. */
function placeholderWidth(input: HTMLInputElement, cs: CSSStyleDeclaration): number {
    const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    // Measured in full even while the field shows the short form (fitSearchPlaceholder).
    const text = input.placeholder === strings.search.placeholderShort ? strings.search.placeholderTree : input.placeholder;
    const key = `${font}|${text}`;
    const known = placeholderWidths.get(key);
    if (known !== undefined) return known;
    if (measureCtx === undefined) measureCtx = document.createElement('canvas').getContext('2d');
    if (!measureCtx) return 0;
    measureCtx.font = font;
    const width = measureCtx.measureText(text).width;
    placeholderWidths.set(key, width);
    return width;
}

/**
 * The room the search input lacks (0 when it has enough), with `reserve` px
 * held back: every tree's input asks for SEARCH_MIN_PX, a research tree's
 * also for its placeholder (up to SEARCH_ROOM_CAP_PX). With `placeholder`
 * any tree's input asks for its placeholder too (the first step, below).
 */
export function searchShortfall(toolbar: HTMLElement, reserve = 0, placeholder = false, cap = SEARCH_ROOM_CAP_PX): number {
    const input = toolbar.querySelector<HTMLInputElement>('#toolbar-search-picker .person-picker-input');
    if (!input || input.getClientRects().length === 0) return 0;
    const belowMin = Math.max(0, Math.ceil(SEARCH_MIN_PX - (input.getBoundingClientRect().width - reserve)));
    if ((!placeholder && !document.body.classList.contains('research-actions')) || !input.placeholder) return belowMin;
    const cs = getComputedStyle(input);
    const room = input.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0) - reserve;
    const need = Math.min(placeholderWidth(input, cs), cap);
    return Math.max(belowMin, Math.ceil(need - room));
}

/**
 * True when the tree switcher is squeezed below its own pill (which then
 * slides under the search field), or (with `nameCap`) its tree name is cut
 * shorter than the name's own cap.
 */
function switcherSqueezed(toolbar: HTMLElement, nameCap: boolean): boolean {
    const switcher = toolbar.querySelector<HTMLElement>('.tree-switcher');
    const pill = switcher?.querySelector<HTMLElement>('.tree-switcher-btn');
    if (!switcher || !pill || pill.getClientRects().length === 0) return false;
    if (pill.getBoundingClientRect().right > switcher.getBoundingClientRect().right + 0.5) return true;
    const name = pill.querySelector<HTMLElement>('.tree-name');
    if (!nameCap || !name) return false;
    // Cut by the squeeze, not by its own max-width: shorter than both its text and its cap.
    const cap = parseFloat(getComputedStyle(name).maxWidth);
    const wanted = Number.isFinite(cap) ? Math.min(name.scrollWidth, cap) : name.scrollWidth;
    return name.getBoundingClientRect().width + 1 < wanted;
}

/**
 * True when the toolbar, as laid out now, does not hold its content. The
 * first step ("＋ Add person" → ＋) is taken also when the search field of a
 * tree without a research cannot hold its full placeholder: a computer's
 * width then keeps "Im Stammbaum suchen…" whole, whatever the line picker's label
 * ("Wybór ▾" is wider than "Rody ▾" was, spec 098 §1.1). The later steps
 * still ask such a field for SEARCH_MIN_PX alone (it has its short form).
 */
function tooTight(toolbar: HTMLElement, reserve: number, step: string): boolean {
    const previous = toolbar.style.paddingRight;
    if (reserve > 0) {
        const pad = parseFloat(getComputedStyle(toolbar).paddingRight) || 0;
        toolbar.style.paddingRight = `${pad + reserve}px`;
    }
    const tight = toolbar.scrollWidth > toolbar.clientWidth + 0.5 || switcherSqueezed(toolbar, true);
    toolbar.style.paddingRight = previous;
    const cap = step === 'toolbar-squeeze-3' ? SEARCH_FOLD_CAP_PX : SEARCH_ROOM_CAP_PX;
    return tight || searchShortfall(toolbar, reserve, step === TOOLBAR_FIT_STEPS[0], cap) > 0;
}

/**
 * True when the tablet toolbar, as laid out now, does not hold its content:
 * it overflows, the person's group is narrower than its controls (they run
 * out of it under the line picker), the name is squeezed too short, or the
 * tree switcher's pill slides under the search field.
 */
function tabletTooTight(toolbar: HTMLElement, reserve: number): boolean {
    const previous = toolbar.style.paddingRight;
    if (reserve > 0) {
        const pad = parseFloat(getComputedStyle(toolbar).paddingRight) || 0;
        toolbar.style.paddingRight = `${pad + reserve}px`;
    }
    // The tablet's tree name may be cut short (the search field keeps its room
    // first); only its pill sliding under the field counts.
    let tight = toolbar.scrollWidth > toolbar.clientWidth + 0.5 || switcherSqueezed(toolbar, false);
    const focus = toolbar.querySelector<HTMLElement>('.toolbar-focus');
    if (!tight && focus && focus.getClientRects().length > 0) {
        const box = focus.getBoundingClientRect();
        for (const child of Array.from(focus.children)) {
            if (child.getClientRects().length === 0) continue;
            const r = child.getBoundingClientRect();
            if (r.width > 0 && (r.right > box.right + 0.5 || r.left < box.left - 0.5)) { tight = true; break; }
        }
        const name = focus.querySelector<HTMLElement>('#toolbar-focus-name');
        if (!tight && name && name.getClientRects().length > 0 && name.textContent) {
            tight = name.getBoundingClientRect().width + 1 < Math.min(name.scrollWidth, TABLET_NAME_MIN_PX);
        }
    }
    toolbar.style.paddingRight = previous;
    return tight;
}

/**
 * True when the tablet's search input is shown and narrower than
 * TABLET_SEARCH_MIN_PX (`reserve` px held back).
 */
function tabletSearchTooNarrow(toolbar: HTMLElement, reserve: number): boolean {
    const input = toolbar.querySelector<HTMLElement>('#toolbar-search-picker .person-picker-input');
    if (!input || input.getClientRects().length === 0) return false;
    return input.getBoundingClientRect().width - reserve < TABLET_SEARCH_MIN_PX;
}

/**
 * Take the steps of `steps` the toolbar needs, measured one by one. With
 * `giveBack` [earlier, later]: when the later step is taken, the earlier one
 * is left again if the toolbar holds its content without it (the search field
 * folded into the magnifier frees more than the capped tree name took: the
 * window's selection beside the tabs, spec 098 §2, left de at 1440 px with a
 * research the name "Familie …" and 185 px unused).
 */
function fitSteps(toolbar: HTMLElement, steps: readonly string[], tight: (reserve: number, step: string) => boolean, giveBack?: readonly [string, string]): void {
    const had = steps.map(step => toolbar.classList.contains(step));
    toolbar.classList.remove(...steps);
    for (let i = 0; i < steps.length; i++) {
        if (!tight(had[i] ? HYSTERESIS_PX : 0, steps[i])) break;
        toolbar.classList.add(steps[i]);
    }
    if (giveBack && toolbar.classList.contains(giveBack[0]) && toolbar.classList.contains(giveBack[1])) {
        const i = steps.indexOf(giveBack[0]);
        toolbar.classList.remove(giveBack[0]);
        if (tight(had[i] ? HYSTERESIS_PX : 0, giveBack[0])) toolbar.classList.add(giveBack[0]);
    }
}

/** Re-measure the toolbar and take as many steps as it needs. */
export function updateToolbarFit(): void {
    const toolbar = document.querySelector<HTMLElement>('.toolbar');
    if (!toolbar) return;
    const desktopOnly = TOOLBAR_FIT_STEPS.filter(step => !(TOOLBAR_TABLET_FIT_STEPS as readonly string[]).includes(step));
    const tabletOnly = TOOLBAR_TABLET_FIT_STEPS.filter(step => !(TOOLBAR_FIT_STEPS as readonly string[]).includes(step));
    if (isDesktop()) {
        toolbar.classList.remove(...tabletOnly);
        fitSteps(toolbar, TOOLBAR_FIT_STEPS, (reserve, step) => tooTight(toolbar, reserve, step), ['toolbar-squeeze-name', 'toolbar-squeeze-3']);
    } else if (isTablet() && !isPhoneBar()) {
        toolbar.classList.remove(...desktopOnly);
        fitSteps(toolbar, TOOLBAR_TABLET_FIT_STEPS, reserve => tabletTooTight(toolbar, reserve)
            || tabletSearchTooNarrow(toolbar, reserve));
    } else {
        toolbar.classList.remove(...TOOLBAR_FIT_STEPS, ...TOOLBAR_TABLET_FIT_STEPS);
    }
    fitSearchPlaceholder(toolbar);
    nameTooltip(toolbar);
}

/**
 * The search field's placeholder in full where it fits, else its short form
 * ("Im Stammbaum suchen…" → "Suchen…"): over a tree without a research the field
 * keeps only SEARCH_MIN_PX before the steps fold the bar, and de showed
 * "Person suche" (verification of 3.30.0). Only the placeholder changes, the
 * layout does not.
 */
function fitSearchPlaceholder(toolbar: HTMLElement): void {
    const input = toolbar.querySelector<HTMLInputElement>('#toolbar-search-picker .person-picker-input');
    const { placeholderTree: full, placeholderShort: short } = strings.search;
    if (!input || (input.placeholder !== full && input.placeholder !== short)) return;
    if (input.getClientRects().length === 0) return;
    const cs = getComputedStyle(input);
    const room = input.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    const next = placeholderWidth(input, cs) <= room ? full : short;
    if (input.placeholder !== next) input.placeholder = next;
}

/** A tree name cut short carries the whole name in its tooltip. */
function nameTooltip(toolbar: HTMLElement): void {
    const name = toolbar.querySelector<HTMLElement>('#current-tree-name');
    if (!name) return;
    const cut = name.scrollWidth > name.clientWidth + 1;
    if (cut) name.title = name.textContent ?? '';
    else name.removeAttribute('title');
}

/**
 * Watch the toolbar and its controls: a window resize, a language switch, the
 * Research button appearing or a label changing all change a size. The
 * measurement runs in the next frame, never inside the observer callback, so
 * the class toggle cannot feed a resize-observer loop.
 */
export function initToolbarFit(): void {
    const toolbar = document.querySelector<HTMLElement>('.toolbar');
    if (!toolbar || typeof ResizeObserver === 'undefined') return;
    let scheduled = false;
    const schedule = (): void => {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
            scheduled = false;
            updateToolbarFit();
        });
    };
    const observer = new ResizeObserver(schedule);
    const observeAll = (): void => {
        observer.observe(toolbar);
        for (const child of Array.from(toolbar.children)) observer.observe(child);
    };
    observeAll();
    new MutationObserver(() => { observeAll(); schedule(); }).observe(toolbar, { childList: true });
    const treeName = document.getElementById('current-tree-name');
    if (treeName) new MutationObserver(schedule).observe(treeName, { childList: true, characterData: true, subtree: true });
    // The tablet person's group can be squeezed: a new name, count or label
    // inside it need not change its size.
    const focus = toolbar.querySelector('.toolbar-focus');
    // The switch "Children & siblings" shows and hides by its `hidden` attribute.
    if (focus) new MutationObserver(schedule).observe(focus, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    updateToolbarFit();
}
