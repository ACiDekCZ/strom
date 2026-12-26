/**
 * The section Highlight of a list's detail (spec 189 §1–§4): the switch and
 * what it shows where, the symbol (its menu: the ready-made symbols, another
 * emoji, a short text, none), the list's note, where it shows and whether it
 * is for recipients; a person's note under the name in a fixed list. Markup
 * only: the dialog (./person-lists-ui.ts) keeps the state and runs the actions.
 */

import { strings } from '../strings.js';
import type { ItemList, ItemListKind } from '../list-kinds.js';
import { itemListAlert } from '../item-lists.js';
import type { PersonId, PersonList, PersonListAlert, PersonListAlertPreset, PersonListAlertSymbol } from '../types.js';
import { ALERT_NOTE_MAX, ALERT_PERSON_NOTE_MAX, ALERT_PRESETS, graphemeCount, listIsAuto } from '../person-lists-data.js';
import { alertSymbolHtml, PRESET_EMOJI, presetName } from '../person-list-alerts.js';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plain = (s: string): string => s.replace(/…$/, '');

/** The symbol menu's state: its first page, or a field for another emoji or a short text. */
export interface SymbolMenuState {
    mode: 'main' | 'emoji' | 'text';
    draft: string;
    err: string | null;
    /** A flag typed as the emoji: the short text it offers instead ("PL"). */
    flag: string | null;
}

/** A highlight that is on, else null. */
export function alertOn(list: PersonList): PersonListAlert | null {
    return list.alert?.on ? list.alert : null;
}

/** What the highlight shows where: "Card in the tree, Table · for recipients" (only the parts on). */
export function alertWhereText(alert: PersonListAlert): string {
    const a = strings.lists.alert;
    const where = [alert.where.card ? a.card : '', alert.where.table ? a.table : ''].filter(Boolean).join(', ');
    return [where, alert.gift ? a.forRecipients : ''].filter(Boolean).join(' · ') || '–';
}

/** The symbol button's words: the ready-made symbol's name, "Short text", "Other emoji" or "No symbol". */
export function symbolLabel(alert: PersonListAlert | undefined): string {
    const a = strings.lists.alert;
    const s = alert?.symbol ?? null;
    if (!s) return a.none;
    if (s.t === 'text') return plain(a.shortText);
    if (alert?.preset && PRESET_EMOJI[alert.preset] === s.v) return presetName(alert.preset);
    return plain(a.otherEmoji);
}

/** The ready-made symbol a symbol is, if any. */
export function presetOf(symbol: PersonListAlertSymbol): PersonListAlertPreset | undefined {
    return symbol?.t === 'emoji' ? ALERT_PRESETS.find(p => PRESET_EMOJI[p] === symbol.v) : undefined;
}

function countHtml(n: number, max: number, id: string): string {
    return `<span class="ua-count${n > max ? ' is-over' : ''}" id="${id}" aria-live="polite">${esc(strings.lists.alert.count(n, max))}</span>`;
}

/**
 * The section after the numbers: the switch with its summary; on, the grid of
 * the symbol, the list's note, where and for recipients. A read-only tree:
 * the summary and the note as text (nothing when the list does not highlight).
 *
 * `line` (the list's detail, spec 189 K1.13 §2.5) folds it to one row: on, the switch, its title, the symbol with
 * what it shows where (shortened) and "Edit ›", which unfolds the grid under the row (`open`, then "Collapse"); off,
 * the switch, its title and what it would do. The read-only branch stays as it is.
 */
export function alertSectionHtml(list: PersonList, o: { ro: boolean; empty: boolean; noteDraft: string | null; symOpen: boolean; line?: boolean; open?: boolean }): string {
    const a = strings.lists.alert;
    const on = alertOn(list);
    if (o.ro) {
        if (!on) return '';
        const note = on.note ? `<div class="ua-ro">${esc(on.note)}</div>` : '';
        return `<section class="ua-sec" aria-label="${esc(a.title)}"><div class="pln-keep"><span class="ua-sym-lead">${alertSymbolHtml(on.symbol)}</span>`
            + `<div class="pln-keep-text"><span class="pln-keep-t">${esc(a.ro)}</span><span class="pln-keep-s">${esc(alertWhereText(on))}</span>${note}</div></div></section>`;
    }
    const sw = `<button type="button" class="pln-switch" role="switch" aria-checked="${!!on}" data-act="ua-toggle" data-key="ua-toggle" aria-labelledby="ua-title" aria-describedby="ua-sum"><span class="pln-switch-track" aria-hidden="true"></span></button>`;
    const tail = (): string => on ? [listIsAuto(list) ? a.autoInfo : '', o.empty ? a.empty : ''].filter(Boolean).map(t => `<p class="ua-hint ua-tail">${esc(t)}</p>`).join('') : '';
    if (o.line) {
        if (!on) {
            return `<section class="ua-sec is-line"><div class="pln-keep is-off-line">${sw}<div class="pln-keep-text"><span class="pln-keep-t" id="ua-title">${esc(a.title)}</span>`
                + `<span class="pln-keep-s" id="ua-sum">${esc(a.offHint)}</span></div></div></section>`;
        }
        const open = !!o.open;
        const sum = `${symbolLabel(on)} · ${alertWhereText(on)}`;
        const edit = `<button type="button" class="pl-link ua-edit" data-act="ua-edit" data-key="ua-edit" aria-expanded="${open}" aria-controls="ua-grid">${esc(open ? strings.lists.fold : a.edit)}</button>`;
        const head = `<div class="pln-keep">${sw}<div class="pln-keep-text"><span class="pln-keep-t" id="ua-title">${esc(a.title)}</span>`
            + `<span class="pln-keep-s" id="ua-sum" title="${esc(sum)}">${alertSymbolHtml(on.symbol)}${esc(sum)}</span></div>${edit}</div>`;
        const grid = open ? alertGridHtml(on, { noteDraft: o.noteDraft, symOpen: o.symOpen }) + tail() : '';
        return `<section class="ua-sec is-line">${head}${grid}</section>`;
    }
    const head = `<div class="pln-keep">${sw}<div class="pln-keep-text"><span class="pln-keep-t" id="ua-title">${esc(a.title)}</span>`
        + `<span class="pln-keep-s" id="ua-sum">${esc(on ? alertWhereText(on) : a.offHint)}</span></div></div>`;
    if (!on) return `<section class="ua-sec">${head}</section>`;
    const grid = alertGridHtml(on, { noteDraft: o.noteDraft, symOpen: o.symOpen });
    return `<section class="ua-sec">${head}${grid}${tail()}</section>`;
}

/**
 * The grid of a highlight that is on: the symbol (its menu button), the list's note with its count, where it shows
 * and whether it is for recipients. The list's detail (above) and the dialog of a list from the agent (spec 190 §3,
 * a draft highlight) draw it; `ids` prefixes the ids of its fields (default `ua`: `ua-note`, `ua-note-n`, …) so two
 * grids on one page do not share them.
 */
export function alertGridHtml(on: PersonListAlert, o: { noteDraft: string | null; symOpen: boolean; ids?: string }): string {
    const a = strings.lists.alert;
    const id = o.ids ?? 'ua';
    const note = o.noteDraft ?? on.note ?? '';
    const n = graphemeCount(note);
    const symBtn = `<button type="button" class="ua-symbtn" data-act="ua-sym" data-key="ua-sym" aria-haspopup="menu" aria-expanded="${o.symOpen}" aria-label="${esc(`${a.symbol}: ${symbolLabel(on)}`)}">`
        + `${alertSymbolHtml(on.symbol)}<span class="ua-symbtn-t">${esc(symbolLabel(on))}</span><span class="pl-caret" aria-hidden="true">▾</span></button>`;
    const check = (act: string, key: string, checked: boolean, label: string, extra = ''): string =>
        `<label class="ua-check"><input type="checkbox" data-act="${act}" data-key="${key}"${extra}${checked ? ' checked' : ''}><span>${esc(label)}</span></label>`;
    return `<div class="ua-grid" id="${id}-grid">`
        + `<div class="ua-k">${esc(a.symbol)}</div><div class="ua-v"><div class="ua-row">${symBtn}</div></div>`
        + `<label class="ua-k" for="${id}-note">${esc(a.note)}</label><div class="ua-v"><textarea class="ua-ta" id="${id}-note" data-key="ua-note" rows="2" placeholder="${esc(a.notePh)}" aria-describedby="${id}-note-n">${esc(note)}</textarea>${countHtml(n, ALERT_NOTE_MAX, `${id}-note-n`)}</div>`
        + `<div class="ua-k" id="${id}-where-k">${esc(a.where)}</div><div class="ua-v" role="group" aria-labelledby="${id}-where-k"><div class="ua-row">`
        + check('ua-where', 'ua-where-card', on.where.card, a.card, ' data-where="card"') + check('ua-where', 'ua-where-table', on.where.table, a.table, ' data-where="table"')
        + `</div><span class="ua-hint">${esc(a.whereHint)}</span></div>`
        + `<div class="ua-k" id="${id}-gift-k">${esc(a.giftKey)}</div><div class="ua-v" role="group" aria-labelledby="${id}-gift-k">${check('ua-gift', 'ua-gift', on.gift, a.gift)}<span class="ua-hint">${esc(a.giftHint)}</span></div>`
        + `</div>`;
}

/** The ready-made symbols in the order offered: a list of houses has the house first (spec 191 §6). */
export function presetsFor(houses: boolean): readonly PersonListAlertPreset[] {
    return houses ? ['house', ...ALERT_PRESETS.filter(p => p !== 'house')] : ALERT_PRESETS;
}

/** The symbol menu (a .pl-menu by its button): the ready-made symbols, another emoji, a short text, none; or the field of one of them. */
export function symbolMenuHtml(alert: PersonListAlert | undefined, m: SymbolMenuState, houses = false): string {
    const a = strings.lists.alert;
    const cur = alert?.symbol ?? null;
    if (m.mode !== 'main') {
        const text = m.mode === 'text';
        const label = text ? a.shortTextField : a.emojiField;
        const err = m.err ? `<p class="ua-err" id="ua-own-err">${esc(m.err)}</p>` : '';
        const flag = m.flag ? `<button type="button" class="pl-link" data-act="ua-sym-flag" data-key="ua-sym-flag">${esc(a.useText(m.flag))}</button>` : '';
        return `<div class="pl-menu ua-symmenu" role="dialog" aria-label="${esc(label)}" data-anchor="ua-sym"><div class="ua-own">`
            + `<label class="ua-k" for="ua-own-in">${esc(label)}</label><div class="ua-own-row">`
            + `<input type="text" class="ua-input" id="ua-own-in" data-key="ua-own-in" value="${esc(m.draft)}" autocomplete="off" spellcheck="false"${text ? ' maxlength="3"' : ''}${m.err ? ' aria-invalid="true" aria-describedby="ua-own-err"' : ''}>`
            + `<button type="button" class="secondary" data-act="ua-sym-use" data-key="ua-sym-use">${esc(a.use)}</button></div>${err}${flag}</div></div>`;
    }
    const preset = alert?.preset ?? presetOf(cur);
    const prep = presetsFor(houses).map(p => {
        const on = cur?.t === 'emoji' && cur.v === PRESET_EMOJI[p] && preset === p;
        return `<button type="button" class="pl-menu-item" role="menuitemradio" aria-checked="${on}" data-act="ua-preset" data-preset="${p}" data-key="ua-p-${p}">`
            + `${alertSymbolHtml({ t: 'emoji', v: PRESET_EMOJI[p] })}<span class="pl-menu-label">${esc(presetName(p))}</span></button>`;
    }).join('');
    const own = cur?.t === 'emoji' && !(preset && PRESET_EMOJI[preset] === cur.v);
    const item = (act: string, key: string, sym: string, label: string, sub: string, checked?: boolean): string =>
        `<button type="button" class="pl-menu-item" role="${checked === undefined ? 'menuitem' : 'menuitemradio'}"${checked === undefined ? '' : ` aria-checked="${checked}"`} data-act="${act}" data-key="${key}">`
        + `${sym}<span class="pl-menu-label">${esc(label)}${sub ? `<span class="pl-menu-sub">${esc(sub)}</span>` : ''}</span><span class="pl-menu-check" aria-hidden="true">${checked ? '✓' : ''}</span></button>`;
    return `<div class="pl-menu ua-symmenu" role="menu" aria-label="${esc(a.symbol)}" data-anchor="ua-sym">`
        + `<div class="pl-menu-head" role="presentation">${esc(a.prepared)}</div><div class="ua-prep" role="group" aria-label="${esc(a.prepared)}">${prep}</div>`
        + '<div class="pl-menu-sep" role="separator"></div>'
        + item('ua-sym-emoji', 'ua-sym-emoji', own ? alertSymbolHtml(cur) : '<span class="ua-sym" aria-hidden="true"></span>', a.otherEmoji, '')
        + item('ua-sym-text', 'ua-sym-text', cur?.t === 'text' ? alertSymbolHtml(cur) : '<span class="ua-sym" aria-hidden="true"></span>', a.shortText, a.shortTextSub)
        + '<div class="pl-menu-sep" role="separator"></div>'
        + item('ua-sym-none', 'ua-sym-none', alertSymbolHtml(null), a.none, a.noneSub, !cur)
        + '</div>';
}

/** A fixed list keeps notes of its people: it highlights (spec 189 §3), or it has a brief or the agent's proposals (spec 190 §6). */
export function listHasPersonNotes(list: PersonList): boolean {
    return (!!alertOn(list) || !!list.request || !!list.proposed?.length) && !listIsAuto(list);
}

/**
 * A person's note under the name (a fixed list that highlights, or one
 * from the agent): the text (a click or Enter edits it), "+ Add note"
 * (shown on hover and focus; by touch always), or the field being edited;
 * `src` (the sources of a proposal, spec 190 §6) after the text. '' when
 * the list has no notes.
 */
export function personNoteHtml(list: PersonList, pid: PersonId, o: { ro: boolean; edit: string | null; src?: string }): { html: string; cls: string; describedBy?: string } {
    if (!listHasPersonNotes(list)) return { html: '', cls: '' };
    const src = o.src ?? '';
    const a = strings.lists.alert;
    const note = list.personNotes?.find(n => n.person === pid)?.note;
    const id = `ua-pn-${pid}`;
    if (o.edit !== null && !o.ro) {
        const n = graphemeCount(o.edit);
        return {
            cls: ' has-ua-note',
            html: `<div class="ua-pnote-edit"><textarea class="ua-ta ua-pnote-ta" data-key="ua-pn-edit" rows="2" aria-label="${esc(a.personNote)}" aria-describedby="${id}-k">${esc(o.edit)}</textarea>`
                + `<div class="ua-pnote-keys" id="${id}-k"><span>${esc(a.noteKeys)}</span>${countHtml(n, ALERT_PERSON_NOTE_MAX, `${id}-n`)}</div></div>`,
        };
    }
    if (note) {
        const attrs = o.ro ? '' : ` data-act="ua-pnote" data-key="ua-pn-${esc(pid)}" tabindex="0" role="button" aria-label="${esc(`${a.editNote}: ${note}`)}"`;
        return { cls: ' has-ua-note', describedBy: id, html: `<div class="ua-pnote"><span class="ua-pnote-t" id="${esc(id)}"${attrs}>${esc(note)}</span>${src}</div>` };
    }
    if (o.ro) return src ? { cls: ' has-ua-note', html: `<div class="ua-pnote">${src}</div>` } : { html: '', cls: '' };
    return { cls: src ? ' has-ua-note' : ' has-ua-add', html: `<div class="ua-pnote">${src}<button type="button" class="pl-link" data-act="ua-pnote" data-key="ua-pn-add-${esc(pid)}">${esc(a.addNote)}</button></div>` };
}

/** What a list of houses shows where: its symbol's name and the places ("House · house page, Houses window, Table"); a list of files shows nowhere in the app. Both say when they are for recipients. */
export function itemAlertSum(kind: ItemListKind, alert: PersonListAlert): string {
    const sum = strings.lists.items.alert.houseSum;
    return `${symbolLabel(alert)}${kind === 'houses' ? sum.slice(sum.indexOf(' · ')) : ''}${alert.gift ? ` · ${strings.lists.alert.forRecipients}` : ''}`;
}

/**
 * The section Highlight of a list of houses or files (spec 191 §6, spec 203): the folded row of a list of people, its
 * grid with the symbol, the list's note and whether it is for recipients. A house is highlighted on its page, in the
 * Houses window and in the Table, always all; a file gets no mark anywhere, its list's highlight is for a gift only.
 */
export function itemAlertSectionHtml(list: ItemList, o: { ro: boolean; noteDraft: string | null; symOpen: boolean; open: boolean }): string {
    const a = strings.lists.alert;
    const h = strings.lists.items.alert;
    const alert = itemListAlert(list);
    const on = alert?.on ? alert : null;
    if (o.ro) {
        if (!on) return '';
        const note = on.note ? `<div class="ua-ro">${esc(on.note)}</div>` : '';
        return `<section class="ua-sec" aria-label="${esc(a.title)}"><div class="pln-keep"><span class="ua-sym-lead">${alertSymbolHtml(on.symbol)}</span>`
            + `<div class="pln-keep-text"><span class="pln-keep-t">${esc(a.ro)}</span><span class="pln-keep-s">${esc(itemAlertSum(list.kind, on))}</span>${note}</div></div></section>`;
    }
    const sw = `<button type="button" class="pln-switch" role="switch" aria-checked="${!!on}" data-act="ua-toggle" data-key="ua-toggle" aria-labelledby="ua-title" aria-describedby="ua-sum"><span class="pln-switch-track" aria-hidden="true"></span></button>`;
    const title = `<span class="pln-keep-t" id="ua-title">${esc(a.title)}</span>`;
    if (!on) {
        return `<section class="ua-sec is-line"><div class="pln-keep is-off-line">${sw}<div class="pln-keep-text">${title}<span class="pln-keep-s" id="ua-sum">${esc(h.offHint[list.kind])}</span></div></div></section>`;
    }
    const sum = itemAlertSum(list.kind, on);
    const edit = `<button type="button" class="pl-link ua-edit" data-act="ua-edit" data-key="ua-edit" aria-expanded="${o.open}" aria-controls="ua-grid">${esc(o.open ? strings.lists.fold : a.edit)}</button>`;
    const head = `<div class="pln-keep">${sw}<div class="pln-keep-text">${title}<span class="pln-keep-s" id="ua-sum" title="${esc(sum)}">${alertSymbolHtml(on.symbol)}${esc(sum)}</span></div>${edit}</div>`;
    if (!o.open) return `<section class="ua-sec is-line">${head}</section>`;
    const note = o.noteDraft ?? on.note ?? '';
    const label = symbolLabel(on);
    const grid = '<div class="ua-grid" id="ua-grid">'
        + `<div class="ua-k">${esc(a.symbol)}</div><div class="ua-v"><div class="ua-row"><button type="button" class="ua-symbtn" data-act="ua-sym" data-key="ua-sym" aria-haspopup="menu" aria-expanded="${o.symOpen}" aria-label="${esc(`${a.symbol}: ${label}`)}">`
        + `${alertSymbolHtml(on.symbol)}<span class="ua-symbtn-t">${esc(label)}</span><span class="pl-caret" aria-hidden="true">▾</span></button></div></div>`
        + `<label class="ua-k" for="ua-note">${esc(a.note)}</label><div class="ua-v"><textarea class="ua-ta" id="ua-note" data-key="ua-note" rows="2" placeholder="${esc(h.notePh[list.kind])}" aria-describedby="ua-note-n">${esc(note)}</textarea>`
        + `${countHtml(graphemeCount(note), ALERT_NOTE_MAX, 'ua-note-n')}${list.kind === 'houses' ? `<span class="ua-hint">${esc(h.houseHint)}</span>` : ''}</div>`
        + `<div class="ua-k" id="ua-gift-k">${esc(a.giftKey)}</div><div class="ua-v" role="group" aria-labelledby="ua-gift-k"><label class="ua-check"><input type="checkbox" data-act="ua-gift" data-key="ua-gift"${on.gift ? ' checked' : ''}><span>${esc(a.gift)}</span></label>`
        + `<span class="ua-hint">${esc(h.giftHint[list.kind])}</span></div></div>`;
    return `<section class="ua-sec is-line">${head}${grid}</section>`;
}

/**
 * The note of a house or a file under its row (spec 191 §5), as a person's
 * one: the text (a click or Enter edits it), "+ Add note", or the field being
 * edited. A house keeps one whether its list highlights or not. `inline`: the
 * row shows the text itself (a file), only the field comes under it.
 */
export function itemNoteHtml(key: string, note: string, o: { ro: boolean; edit: string | null; label: string; inline: boolean }): { html: string; cls: string; describedBy?: string } {
    const a = strings.lists.alert;
    const id = `ua-pn-${key}`;
    if (o.edit !== null && !o.ro) {
        return {
            cls: ' has-ua-note',
            html: `<div class="ua-pnote-edit"><textarea class="ua-ta ua-pnote-ta" data-key="ua-pn-edit" rows="2" aria-label="${esc(o.label)}" aria-describedby="ua-pn-keys">${esc(o.edit)}</textarea>`
                + `<div class="ua-pnote-keys" id="ua-pn-keys"><span>${esc(a.noteKeys)}</span>${countHtml(graphemeCount(o.edit), ALERT_PERSON_NOTE_MAX, 'ua-pn-count')}</div></div>`,
        };
    }
    if (o.inline) return { html: '', cls: '' };
    if (note) {
        const attrs = o.ro ? '' : ` data-act="ua-pnote" data-key="${esc(id)}" tabindex="0" role="button" aria-label="${esc(`${a.editNote}: ${note}`)}"`;
        return { cls: ' has-ua-note', html: `<div class="ua-pnote"><span class="ua-pnote-t"${attrs}>${esc(note)}</span></div>` };
    }
    if (o.ro) return { html: '', cls: '' };
    return { cls: ' has-ua-add', html: `<div class="ua-pnote"><button type="button" class="pl-link" data-act="ua-pnote" data-key="ua-pn-add-${esc(key)}">${esc(a.addNote)}</button></div>` };
}
