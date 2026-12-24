/**
 * One block "Protecting living people" for every output that leaves the tree
 * (spec 151 §1, K1.1, K1.2): a heading in the host's own form (a field's
 * label, a section's heading, a Settings row), where the mode came from
 * (Settings or the last choice for this tree), the help mark, the four modes
 * as radios in PRIVACY_ORDER and one quiet sentence of what the chosen mode
 * does. An output without living people shows one sentence instead (B2).
 *
 * The same modes come in two more forms: a compact button in a window's bar
 * (person page, family pages) that opens the whole block in a popover (a
 * sheet from below on a phone), and the radio buttons of the table's Export
 * panel (`privacyTvRows`). Styles: `.pv*` in index.html.
 *
 * P2 (spec 151 §15): the fifth mode "Leave out the living" ends
 * PRIVACY_ORDER, and under the modes of an output one line checks it before
 * it goes: "The output includes N living people: <mode>" (`pv-count`, the
 * count the block's `living` already is; not in Settings, which has no output).
 */

import { strings } from '../strings.js';
import { MQ_MOBILE } from '../breakpoints.js';
import { PRIVACY_ORDER, privacyModeDesc, privacyModeLabel, type PrivacyMark, type PrivacyMode } from '../privacy.js';
import { HELP_TOPICS } from '../help/topics.js';
import { helpMark } from './help-mark.js';
import { getUI } from '../ui-ref.js';
import { cssString } from '../book-css.js';

/** Where the preset mode came from: Settings, the last choice for this tree, or neither (no label). */
export type PrivacyOrigin = 'settings' | 'tree' | null;

export interface PrivacyBlockOptions {
    /** The radios' group name; also the stem of the heading's id (`<name>-h`). */
    name: string;
    mode: PrivacyMode;
    origin: PrivacyOrigin;
    /** The host's heading form: a field's label (Export, Share, Poster), a section's (the book), a Settings row. */
    heading: 'field' | 'section' | 'setting';
    /** Living people in the output; 0 → only the sentence that there are none (B2). */
    living: number;
    /** The modes by their short names (a phone's summary rows). */
    short?: boolean;
    /** Touch targets (44 px rows). */
    touch?: boolean;
    /** The line of outputs for oneself (K3.1) under the block. */
    selfLine?: boolean;
    /** More of the host's own under the block (HTML, already escaped). */
    extraHtml?: string;
    /** No line "The output includes N living people" under the modes (spec 151 P2.5; Settings has none on its own). */
    noCount?: boolean;
    /** The heading's text where the host names it otherwise (Settings: "… in outputs"). */
    title?: string;
    /**
     * In place of the modes and their sentence, one line (HTML, already
     * escaped): an output whose protection is given, not chosen (Share's
     * "Only the changes" keeps the original share's, spec 151 §3).
     */
    line?: string;
}

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** The sentence under the block: what the mode does, and that the deceased stay whole. */
export function privacyDescText(mode: PrivacyMode): string {
    return `${privacyModeDesc(mode)} ${mode === 'full' ? strings.privacy.deceasedStay : strings.privacy.deceasedStayNamed}`;
}

/**
 * The quiet line of a protected file being imported (spec 151 §13, B6): its
 * mode and how many living people it leaves without details. `merge`: the
 * sentence of what a merge does with them instead. `id`: the line's id.
 */
export function protectedImportLineHtml(mark: PrivacyMark, opts: { merge?: boolean; id?: string; cls?: string } = {}): string {
    const p = strings.privacy;
    const label = `<b>${esc(privacyModeLabel(mark.mode))}</b>`;
    const text = opts.merge ? esc(p.importProtectedMerge)
        : mark.mode === 'omit' ? p.importProtectedOmit(label, mark.living) : p.importProtected(label, mark.living);
    return `<p class="pv-line${opts.cls ? ' ' + esc(opts.cls) : ''}"${opts.id ? ` id="${esc(opts.id)}"` : ''}>${text}</p>`;
}

/** The check under an output's modes (spec 151 P2.5): "The output includes N living people: <mode>". */
export function privacyCountText(living: number, mode: PrivacyMode): string {
    // "Leave out the living" says how many it leaves out: "includes N" would contradict its sentence (1201-151 N1).
    if (mode === 'omit') return strings.privacy.outputOmitted(living, t => `<b>${esc(t)}</b>`);
    return strings.privacy.outputCount(living, esc(privacyModeLabel(mode)), t => `<b>${esc(t)}</b>`);
}

/**
 * The line "The output includes N living people: <mode>" of the gift's step 3
 * (spec 166 A-N14), as under every output's modes: the living the mode of the
 * other living applies to (those chosen in full aside); when every living
 * person goes in full, all of them in full.
 */
export function giftPrivacyCountText(living: number, inFull: number, others: PrivacyMode): string {
    const rest = others === 'full' ? living : living - inFull;
    return rest > 0 ? privacyCountText(rest, others) : privacyCountText(living, 'full');
}

/** The line of privacyCountText (`pv-count`), live under the radios. */
function privacyCountHtml(living: number, mode: PrivacyMode): string {
    return `<p class="pv-count" aria-live="polite" data-pv-living="${living}">${privacyCountText(living, mode)}</p>`;
}

/** The help mark's markup (made live by bindPrivacyBlock, which puts helpMark('privacy') in its place). */
function helpMarkHtml(): string {
    const h = strings.help;
    const name = h.topics.privacy;
    return `<button type="button" class="help-mark" data-pv-help aria-haspopup="dialog" aria-expanded="false"`
        + ` aria-label="${esc(h.mark(name))}" title="${esc(h.markTitle(name, HELP_TOPICS.privacy))}">?</button>`;
}

/** The origin's label of a block (Settings with its link, the last choice for this tree, or none). */
export function privacyOriginHtml(origin: PrivacyOrigin): string {
    const p = strings.privacy;
    if (origin === 'settings') {
        const link = `<button type="button" class="link-button" data-pv-settings>${esc(p.originSettingsLink)}</button>`;
        // The words around the link escaped, the link itself kept.
        const [before, after] = p.originSettings('\u0000').split('\u0000');
        return `<span class="pv-origin">${esc(before ?? '')}${link}${esc(after ?? '')}</span>`;
    }
    if (origin === 'tree') return `<span class="pv-origin">${esc(p.originTree)}</span>`;
    return '';
}

/** The block's markup (spec 151 §1). */
export function privacyBlockHtml(o: PrivacyBlockOptions): string {
    const p = strings.privacy;
    const host = o.heading === 'field' ? 'form-group pv' : o.heading === 'setting' ? 'settings-row pv pv-set' : 'pv';
    const cls = `${host}${o.touch ? ' pv--touch' : ''}`;
    const extra = o.extraHtml ?? '';
    if (o.living === 0) return `<div class="${cls}" data-pv-name="${esc(o.name)}"><p class="pv-none">${esc(p.noLiving)}</p>${extra}</div>`;
    const hid = `${o.name}-h`;
    if (o.line !== undefined) {
        return `<div class="${cls}" role="group" aria-labelledby="${esc(hid)}" data-pv-name="${esc(o.name)}">`
            + `<div class="pv-h"><span class="pv-t" id="${esc(hid)}">${esc(o.title ?? p.label)}</span>${privacyOriginHtml(o.origin)}${helpMarkHtml()}</div>`
            + `<p class="pv-line">${o.line}</p>${extra}</div>`;
    }
    const tCls = o.heading === 'section' ? 'pv-t pv-t--sec' : o.heading === 'setting' ? 'pv-t pv-t--set' : 'pv-t';
    const radios = PRIVACY_ORDER.map(m => `<label class="pv-radio"><input type="radio" name="${esc(o.name)}" value="${m}"${m === o.mode ? ' checked' : ''}>`
        + `<span>${esc(privacyModeLabel(m, o.short === true))}</span></label>`).join('');
    return `<div class="${cls}" role="group" aria-labelledby="${esc(hid)}" data-pv-name="${esc(o.name)}">`
        + `<div class="pv-h"><span class="${tCls}" id="${esc(hid)}">${esc(o.title ?? p.label)}</span>${privacyOriginHtml(o.origin)}${helpMarkHtml()}</div>`
        + `<div class="pv-radios" role="radiogroup" aria-labelledby="${esc(hid)}">${radios}</div>`
        + `<p class="pv-desc">${esc(privacyDescText(o.mode))}</p>`
        + (o.heading === 'setting' || o.noCount ? '' : privacyCountHtml(o.living, o.mode))
        + (o.selfLine ? `<p class="pv-self">${esc(p.selfOnly)}</p>` : '')
        + extra
        + '</div>';
}

/** The sentence and the count line of a block anew for `mode` (a choice made, or a mode set from outside). */
function showPrivacyMode(block: HTMLElement, mode: PrivacyMode): void {
    const desc = block.querySelector('.pv-desc');
    if (desc) desc.textContent = privacyDescText(mode);
    const count = block.querySelector<HTMLElement>('.pv-count');
    if (count) count.innerHTML = privacyCountText(Number(count.dataset.pvLiving) || 0, mode);
}

/**
 * The count line of the block named `name` under `root` anew for `living` people (spec 151 P2.5): a dialog whose
 * output changes with its scope (a book's or the pages' people) says the living of what goes out, not of the tree.
 */
export function setPrivacyCount(root: ParentNode, name: string, living: number, mode: PrivacyMode): void {
    const count = root.querySelector<HTMLElement>(`.pv[data-pv-name="${name}"] .pv-count`);
    if (!count || count.dataset.pvLiving === String(living) && count.dataset.pvMode === mode) return;
    count.dataset.pvLiving = String(living);
    count.dataset.pvMode = mode;
    count.innerHTML = privacyCountText(living, mode);
}

/** Open Settings › Data and privacy at the row of the protection of the living. */
export function openPrivacySettings(): void {
    getUI().showSettingsDialog('privacy');
}

export interface BindPrivacyOptions {
    /** The link "Settings" of the origin (default: openPrivacySettings). */
    onOpenSettings?: () => void;
}

/**
 * Make the blocks under `root` (or `root` itself) live: a change of a radio
 * writes the sentence anew and calls `onChange`; the help mark opens the
 * help; the link of the origin opens Settings. Keys as any radio group's.
 */
export function bindPrivacyBlock(root: HTMLElement, onChange: (mode: PrivacyMode) => void, opts: BindPrivacyOptions = {}): void {
    const blocks = root.matches('.pv') ? [root] : Array.from(root.querySelectorAll<HTMLElement>('.pv'));
    for (const block of blocks) {
        for (const ph of Array.from(block.querySelectorAll<HTMLElement>('[data-pv-help]'))) ph.replaceWith(helpMark('privacy'));
        block.querySelector<HTMLButtonElement>('[data-pv-settings]')?.addEventListener('click', (e) => {
            e.preventDefault();
            (opts.onOpenSettings ?? openPrivacySettings)();
        });
        block.addEventListener('change', (e) => {
            const input = e.target as HTMLInputElement;
            if (input.type !== 'radio' || !PRIVACY_ORDER.includes(input.value as PrivacyMode)) return;
            const mode = input.value as PrivacyMode;
            showPrivacyMode(block, mode);
            onChange(mode);
        });
    }
}

/** The mode a bound block shows (null: none checked, or a block without living people). */
export function privacyBlockMode(root: HTMLElement): PrivacyMode | null {
    const checked = root.querySelector<HTMLInputElement>('input[type="radio"]:checked');
    return checked && PRIVACY_ORDER.includes(checked.value as PrivacyMode) ? checked.value as PrivacyMode : null;
}

/**
 * The footer of a window's print under protection (spec 151 §5, §6, dc.html "Okno"): the page's title and
 * kind, "protected: <mode>" and the page number, as a `@page` rule for the time of the print. '' at Full
 * details or without living people on the page (nothing is protected, the print stays as it was).
 */
export function windowPrintFooterCss(parts: readonly string[], mode: PrivacyMode, living: number): string {
    if (mode === 'full' || living <= 0) return '';
    const P = strings.privacy;
    const text = [...parts.map(t => t.trim()).filter(Boolean), P.printProtected(privacyModeLabel(mode)), `${P.printPage} `].join(' · ');
    return `@page { @bottom-center { content: ${cssString(text)} counter(page); font: 8.5pt 'Instrument Sans', -apple-system, 'Segoe UI', sans-serif; color: #5c5546; } }`;
}

// ==================== The compact form of a window's bar (§5, §6) ====================

/** The button of a window's bar: "Protection: Initials ▾" (`pp-hbtn pv-compact`). */
export function privacyCompactButton(mode: PrivacyMode, doc: Document = document): HTMLButtonElement {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'pp-hbtn pv-compact';
    b.setAttribute('aria-haspopup', 'dialog');
    b.setAttribute('aria-expanded', 'false');
    setPrivacyCompactMode(b, mode);
    return b;
}

/** Show another mode on the compact button. */
export function setPrivacyCompactMode(button: HTMLButtonElement, mode: PrivacyMode): void {
    button.dataset.mode = mode;
    button.innerHTML = `${esc(strings.privacy.compactPrefix)} <span class="pv-compact-v">${esc(privacyModeLabel(mode, true))}</span>`
        + '<span class="pv-caret" aria-hidden="true">▾</span>';
    button.title = strings.privacy.label;
}

export interface PrivacyPopoverOptions {
    mode: PrivacyMode;
    origin: PrivacyOrigin;
    living: number;
    onChange: (mode: PrivacyMode) => void;
    onClose?: () => void;
    /** A sheet from below (default: on a phone, ≤ 640 px). */
    sheet?: boolean;
    /** A quiet line under the block (HTML, already escaped): what the choice applies to (a window and its print). */
    lineHtml?: string;
}

let closeOpenPopover: (() => void) | null = null;

/** Close the popover (or sheet) of the protection of the living, when one is open. */
export function closePrivacyPopover(): void {
    closeOpenPopover?.();
}

/**
 * The whole block in a popover under the compact button (`context-menu
 * pv-pop`), or on a phone in a sheet from below (`bottom-sheet`). Escape and
 * a press outside close it; the keyboard goes back to the anchor. Opens in
 * the anchor's own document (a window of its own). Returns its close function.
 */
export function openPrivacyPopover(anchor: HTMLElement, o: PrivacyPopoverOptions): () => void {
    closeOpenPopover?.();
    const doc = anchor.ownerDocument;
    const win = doc.defaultView ?? window;
    const sheet = o.sheet ?? win.matchMedia(MQ_MOBILE).matches;
    const touch = win.matchMedia('(pointer: coarse)').matches;
    const block = privacyBlockHtml({ name: 'pv-pop', mode: o.mode, origin: o.origin, heading: 'field', living: o.living, touch: touch || sheet })
        + (o.lineHtml ? `<p class="pv-line pv-pop-line">${o.lineHtml}</p>` : '');
    let root: HTMLElement;
    let pop: HTMLElement;
    if (sheet) {
        root = doc.createElement('div');
        root.className = 'bottom-sheet-overlay pv-sheet-overlay';
        root.innerHTML = `<div class="bottom-sheet pv-sheet" role="dialog" aria-modal="true" aria-label="${esc(strings.privacy.label)}">`
            + `<div class="bottom-sheet-handle"></div>${block}</div>`;
        pop = root.querySelector<HTMLElement>('.pv-sheet')!;
    } else {
        root = doc.createElement('div');
        root.className = 'context-menu pv-pop';
        root.setAttribute('role', 'dialog');
        root.setAttribute('aria-label', strings.privacy.label);
        root.innerHTML = block;
        pop = root;
    }
    (anchor.closest('.modal-overlay') ?? doc.body).appendChild(root);
    const blockEl = pop.querySelector<HTMLElement>('.pv')!;
    bindPrivacyBlock(blockEl, (m) => {
        if (anchor instanceof HTMLButtonElement && anchor.classList.contains('pv-compact')) setPrivacyCompactMode(anchor, m);
        o.onChange(m);
    }, { onOpenSettings: () => { close(false); openPrivacySettings(); } });

    const place = (): void => {
        if (sheet) return;
        const M = 8;
        const r = anchor.getBoundingClientRect();
        const w = pop.offsetWidth || 340, h = pop.offsetHeight || 200;
        let x = r.right - w, y = r.bottom + 4;
        if (x < M) x = M;
        if (x + w > win.innerWidth - M) x = Math.max(M, win.innerWidth - M - w);
        if (y + h > win.innerHeight - M) y = Math.max(M, r.top - h - 4);
        pop.style.left = `${Math.round(x)}px`;
        pop.style.top = `${Math.round(y)}px`;
    };
    place();
    if (sheet) win.requestAnimationFrame(() => root.classList.add('active'));
    anchor.setAttribute('aria-expanded', 'true');

    let open = true;
    const onDown = (e: Event): void => {
        const t = e.target as Node;
        if (!pop.contains(t) && !anchor.contains(t)) close(false);
    };
    const onKey = (e: KeyboardEvent): void => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            close(true);
        }
    };
    function close(focusBack: boolean): void {
        if (!open) return;
        open = false;
        if (closeOpenPopover === closer) closeOpenPopover = null;
        root.remove();
        doc.removeEventListener('pointerdown', onDown, true);
        win.removeEventListener('keydown', onKey, true);
        win.removeEventListener('resize', place);
        anchor.setAttribute('aria-expanded', 'false');
        if (focusBack && anchor.isConnected) anchor.focus({ preventScroll: true });
        o.onClose?.();
    }
    const closer = (): void => close(false);
    closeOpenPopover = closer;
    doc.addEventListener('pointerdown', onDown, true);
    win.addEventListener('keydown', onKey, true);
    win.addEventListener('resize', place);
    blockEl.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus({ preventScroll: true });
    return closer;
}

// ==================== The table's Export panel (§8) ====================

/**
 * The same modes as the table's own radio buttons (`tv-xopt`, the Export
 * panel of the table): heading `tv-xlab`, origin, help mark, the modes and
 * the sentence. `bindPrivacyTvRows` makes it live.
 */
export function privacyTvRows(o: { mode: PrivacyMode; origin: PrivacyOrigin; living: number }): string {
    const p = strings.privacy;
    if (o.living === 0) return `<div class="pv"><p class="pv-none">${esc(p.noLiving)}</p></div>`;
    const pick = (m: PrivacyMode): string => {
        const on = m === o.mode;
        return `<button type="button" class="tv-xopt tv-xopt-pick" role="radio" data-pv-mode="${m}" aria-checked="${on}" tabindex="${on ? 0 : -1}">`
            + `<span class="tv-xopt-dot" aria-hidden="true">${on ? '●' : '○'}</span><span class="tv-xopt-text">${esc(privacyModeLabel(m))}</span></button>`;
    };
    return '<div class="pv" role="group" aria-labelledby="tv-pv-h">'
        + `<div class="pv-h"><span class="tv-xlab" id="tv-pv-h">${esc(p.label)}</span>${privacyOriginHtml(o.origin)}${helpMarkHtml()}</div>`
        + `<div class="tv-xrows" role="radiogroup" aria-labelledby="tv-pv-h">${PRIVACY_ORDER.map(pick).join('')}</div>`
        + `<p class="pv-desc">${esc(privacyDescText(o.mode))}</p>`
        + privacyCountHtml(o.living, o.mode)
        + '</div>';
}

/** Make privacyTvRows live: click, tap and arrows choose a mode; the sentence follows. */
export function bindPrivacyTvRows(root: HTMLElement, onChange: (mode: PrivacyMode) => void, opts: BindPrivacyOptions = {}): void {
    const block = root.matches('.pv') ? root : root.querySelector<HTMLElement>('.pv');
    if (!block) return;
    for (const ph of Array.from(block.querySelectorAll<HTMLElement>('[data-pv-help]'))) ph.replaceWith(helpMark('privacy'));
    block.querySelector<HTMLButtonElement>('[data-pv-settings]')?.addEventListener('click', (e) => {
        e.preventDefault();
        (opts.onOpenSettings ?? openPrivacySettings)();
    });
    const picks = Array.from(block.querySelectorAll<HTMLButtonElement>('[data-pv-mode]'));
    const mark = (mode: PrivacyMode, focus: boolean): void => {
        for (const b of picks) {
            const on = b.dataset.pvMode === mode;
            b.setAttribute('aria-checked', String(on));
            b.tabIndex = on ? 0 : -1;
            b.querySelector('.tv-xopt-dot')!.textContent = on ? '●' : '○';
            if (on && focus) b.focus();
        }
        showPrivacyMode(block, mode);
        onChange(mode);
    };
    for (const b of picks) {
        b.addEventListener('click', () => mark(b.dataset.pvMode as PrivacyMode, false));
        b.addEventListener('keydown', (e) => {
            if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
            e.preventDefault();
            const i = picks.indexOf(b);
            const next = picks[(i + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : picks.length - 1)) % picks.length];
            mark(next.dataset.pvMode as PrivacyMode, true);
        });
    }
}
