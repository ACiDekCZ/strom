/**
 * A source of a region written by a person (spec 210 §3): a new one, an own one changed whole, or the address and
 * years of a supplied or found one set right. Over the list of the region (`house-sources-ui.ts`), which also sends
 * it. Checked when saved; whatever goes wrong, what was written stays. Saving starts nothing and permits nothing.
 */

import { strings } from '../strings.js';
import type { HouseSourceKind, HouseSourceWho } from '../house-bridge.js';
import type { HouseSourceFieldError, RegionSourceRow } from '../house-sources-bridge.js';
import { regionDay } from './houses-regions-view.js';
import {
    SOURCE_KIND_ORDER, houseSourceFieldErrors, sourceErrorField, sourceFieldErrorText, sourceKindLabel, sourceName, type SourceField, type SourceFields,
} from './house-sources-view.js';
import { isBusy } from './busy.js';
import { attachScrollHint } from './modal-skeleton.js';
import { uiModule } from './module.js';

const esc = (s: string): string => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const HOUSE_SOURCE_FORM_ID = 'house-source-form-modal';

type FormMode = 'add' | 'edit' | 'fix';

interface FormState {
    mode: FormMode;
    row: RegionSourceRow | null;
    /** `data-key` of what opened it, in the list. */
    opener: string;
    /** Who goes through it was chosen by hand: it no longer follows the address. */
    whoPicked: boolean;
}

let form: FormState | null = null;

const overlayEl = (): HTMLElement | null => document.getElementById(HOUSE_SOURCE_FORM_ID);
const field = <T extends HTMLElement>(id: string): T | null => overlayEl()?.querySelector<T>(`#hsf-${id}`) ?? null;

export const houseSourceFormMethods = uiModule({
    openHouseSourceForm(mode: FormMode, row: RegionSourceRow | null, kind: HouseSourceKind | string, opener: string): void {
        if (!this.houseSourcesNow() || (mode !== 'add' && !row)) return;
        this.closeHouseSourceForm(true);
        form = { mode, row, opener, whoPicked: mode !== 'add' };
        const overlay = document.createElement('div');
        overlay.id = HOUSE_SOURCE_FORM_ID;
        overlay.className = 'modal-overlay active';
        document.body.appendChild(overlay);
        this.pushDialog(HOUSE_SOURCE_FORM_ID);
        // What is written is never lost by a click beside the form.
        overlay.addEventListener('click', e => {
            const act = (e.target as HTMLElement).closest<HTMLElement>('[data-hsf]')?.dataset.hsf;
            if (act === 'cancel') this.closeHouseSourceForm();
            else if (act === 'supplied') this.houseSourceSuppliedBack();
            else if (act === 'show') this.houseSourceShowSame();
            else if (act === 'restore') void this.houseSourceRestoreSame();
        });
        overlay.addEventListener('submit', e => { e.preventDefault(); void this.houseSourceFormGo(); });
        overlay.addEventListener('input', e => this.houseSourceFormInput(e.target as HTMLElement));
        this.drawHouseSourceForm({
            kind: (row ? row.kind : SOURCE_KIND_ORDER.find(k => k === kind)) ?? '', text: row?.text ?? '', url: row?.url ?? '', years: row?.years ?? '',
            who: row?.who ?? 'person',
        });
        overlay.querySelector<HTMLElement>(mode === 'fix' ? '#hsf-url' : mode === 'add' && !field<HTMLSelectElement>('kind')!.value ? '#hsf-kind' : '#hsf-text')
            ?.focus({ preventScroll: true });
    },

    /** The form with these values; drawn again when a source being changed is gone and becomes a new one. */
    drawHouseSourceForm(f: SourceFields): void {
        const st = form;
        const overlay = overlayEl();
        const now = this.houseSourcesNow();
        if (!st || !overlay || !now) return;
        const F = strings.houses.regions.src.form;
        const { row, mode } = st;
        const region = now.list.region;
        const title = mode === 'add' ? F.titleAdd(now.name) : mode === 'edit' ? F.titleEdit : F.titleFix;
        const lang = row?.lang ? ` lang="${esc(row.lang)}"` : '';
        const err = (id: SourceField): string => `<p class="ferr" id="hsf-e-${id}" hidden></p>`;
        const label = (id: string, text: string): string => `<label for="hsf-${id}">${esc(text)}</label>`;
        const who = (value: HouseSourceWho, name: string, note: string): string =>
            `<label class="hsf-who"><input type="radio" name="hsf-who" value="${value}"${f.who === value ? ' checked' : ''}><span>${esc(name)}<small>${esc(note)}</small></span></label>`;
        const invalid = row?.invalid && mode !== 'add' ? `<p class="fsum">${esc(F.invalidNote(regionDay(row.invalid.since, new Date()), row.invalid.why))}</p>` : '';
        const top = mode === 'fix'
            ? `<p class="hsf-l">${esc(F.kind)}</p><p class="fro">${esc(sourceKindLabel(row?.kind))}</p><p class="hsf-l">${esc(F.text)}</p><p class="fro"${lang}>${esc(f.text)}</p>`
                + `<p class="fsum">${esc(F.fixNote)}</p>${invalid}`
            : `${label('kind', F.kind)}<select id="hsf-kind" aria-describedby="hsf-e-kind"><option value="">${esc(F.kindPick)}</option>`
                + `${SOURCE_KIND_ORDER.map(k => `<option value="${k}"${k === f.kind ? ' selected' : ''}>${esc(sourceKindLabel(k))}</option>`).join('')}</select>${err('kind')}`
                + `${label('text', F.text)}<textarea id="hsf-text" rows="3" aria-describedby="hsf-hint hsf-e-text">${esc(f.text)}</textarea>`
                + `<div class="fhint"><span id="hsf-hint">${esc(F.textHint)}</span><span class="hsf-count" id="hsf-count"></span></div>${err('text')}${invalid}`;
        const supplied = row?.suppliedUrl && mode !== 'add' ? `<button type="button" class="link-button" data-hsf="supplied">${esc(F.suppliedBack)}</button>` : '';
        overlay.innerHTML = `<form class="modal modal--md house-source-form" role="dialog" aria-modal="true" novalidate aria-labelledby="hsf-title" data-dialog-kind="form">`
            + `<div class="modal-header"><div class="audit-log-heading"><h2 id="hsf-title">${esc(title)}</h2>`
            + `${mode === 'add' ? '' : `<div class="audit-log-subtitle">${esc(now.name)}</div>`}</div>`
            + `<button type="button" class="close-btn" data-hsf="cancel" aria-label="${esc(strings.buttons.close)}">&times;</button></div>`
            + `<div class="modal-content">${top}`
            + `<div class="frow"><div>${label('url', F.url)}<input type="url" inputmode="url" id="hsf-url" autocomplete="off" spellcheck="false" placeholder="https://…" value="${esc(f.url)}" aria-describedby="hsf-e-url">${err('url')}${supplied}</div>`
            + `<div>${label('years', F.years)}<input type="text" id="hsf-years" autocomplete="off" placeholder="${esc(F.yearsPh)}" value="${esc(f.years)}" aria-describedby="hsf-e-years">${err('years')}</div></div>`
            + (mode === 'fix' ? '' : `<fieldset class="hsf-whos"><legend>${esc(F.who)}</legend>${who('research', F.whoResearch, F.whoResearchNote)}${who('person', F.whoPerson, F.whoPersonNote)}</fieldset>`)
            + `<p class="fsum">${esc(F.scope(now.name, strings.houses.regions.w.houses(region.houses, region.towns)))}</p><p class="fsum">${esc(F.noPermit)}</p></div>`
            + `<div class="hsf-err" id="hsf-err" role="alert"></div>`
            + `<div class="buttons"><button type="button" class="secondary" data-hsf="cancel">${esc(strings.buttons.cancel)}</button>`
            + `<button type="submit" class="primary" id="hsf-go">${esc(mode === 'fix' ? F.saveFix : F.save)}</button></div></form>`;
        attachScrollHint(overlay.querySelector('.modal-content')!, true);
        this.houseSourceFormInput(field('text') ?? field('url')!);
    },

    /** The form closed, the focus where it came from; `quiet`: the list under it is gone or takes the focus itself. */
    closeHouseSourceForm(quiet = false): void {
        const st = form;
        const go = field('go');
        if (!st || (!quiet && go && isBusy(go))) return;
        form = null;
        overlayEl()?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== HOUSE_SOURCE_FORM_ID);
        if (quiet || this.houseSourcesOver(null)) return;
        const host = document.getElementById('house-sources-window');
        const at = (key: string): HTMLElement | null => host?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]:not(:disabled)`) ?? null;
        (at(st.opener) ?? (st.row ? at(`row:${st.row.id}`) : null) ?? host?.querySelector<HTMLElement>('#house-sources-title'))?.focus({ preventScroll: true });
    },

    houseSourceFormFields(): SourceFields {
        const row = form?.row;
        const fix = form?.mode === 'fix';
        return {
            kind: fix ? row?.kind ?? '' : (field<HTMLSelectElement>('kind')?.value ?? '') as SourceFields['kind'],
            text: fix ? row?.text ?? '' : field<HTMLTextAreaElement>('text')?.value.trim() ?? '',
            url: field<HTMLInputElement>('url')?.value.trim() ?? '', years: field<HTMLInputElement>('years')?.value.trim() ?? '',
            who: fix ? row?.who ?? 'research' : overlayEl()?.querySelector<HTMLInputElement>('[name="hsf-who"]:checked')?.value === 'research' ? 'research' : 'person',
        };
    },

    /** Something written: the count, who goes through it by the address, and the field's error goes. */
    houseSourceFormInput(el: HTMLElement): void {
        const st = form;
        if (!st) return;
        const radios = overlayEl()?.querySelectorAll<HTMLInputElement>('[name="hsf-who"]') ?? [];
        if (el instanceof HTMLInputElement && el.name === 'hsf-who') st.whoPicked = true;
        const count = field('count');
        if (count) count.textContent = strings.houses.regions.src.form.count(field<HTMLTextAreaElement>('text')!.value.trim().length);
        if (el.id === 'hsf-url' && !st.whoPicked) radios.forEach(r => { r.checked = r.value === (field<HTMLInputElement>('url')!.value.trim() ? 'research' : 'person'); });
        // The address is needed or not by who goes through it.
        const about = el.id.startsWith('hsf-') ? el.id.slice(4) : 'url';
        if (field(`e-${about}`)) this.houseSourceFieldError(about as SourceField, '');
    },

    /** What is wrong with a field, under it ('' nothing); `more`: a button of the way out. */
    houseSourceFieldError(id: SourceField, text: string, more?: { act: 'show' | 'restore'; label: string; same: string }): void {
        const p = field(`e-${id}`);
        const input = field(id);
        if (!p || !input) return;
        p.innerHTML = esc(text) + (more ? ` <button type="button" class="link-button" data-hsf="${more.act}" data-same="${esc(more.same)}">${esc(more.label)}</button>` : '');
        p.hidden = !text;
        if (text) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    },

    houseSourceFormError(text: string): void {
        const p = field('err');
        if (p) p.textContent = text;
    },

    houseSourceSuppliedBack(): void {
        const url = field<HTMLInputElement>('url');
        const supplied = form?.row?.suppliedUrl;
        if (!url || !supplied) return;
        url.value = supplied;
        this.houseSourceFormInput(url);
        url.focus();
    },

    async houseSourceFormGo(): Promise<void> {
        const st = form;
        const go = field('go');
        if (!st || !go || isBusy(go)) return;
        const f = this.houseSourceFormFields();
        const { row, mode } = st;
        this.houseSourceFormError('');
        const wrong = houseSourceFieldErrors(f, mode === 'fix');
        for (const id of ['kind', 'text', 'url', 'years'] as const) this.houseSourceFieldError(id, wrong[id] ? sourceFieldErrorText(wrong[id]!, f.text) : '');
        const first = (['kind', 'text', 'url', 'years'] as const).find(id => wrong[id]);
        if (first) { field(first)?.focus(); return; }

        // Only what is changed goes: '' takes an address or the years away.
        const url = f.url !== (row?.url ?? '') ? { url: f.url } : {};
        const years = f.years !== (row?.years ?? '') ? { years: f.years } : {};
        const own = row && mode === 'edit' ? {
            ...(f.kind && f.kind !== row.kind ? { kind: f.kind } : {}), ...(f.text !== row.text ? { text: f.text } : {}), ...(f.who !== row.who ? { who: f.who } : {}),
        } : {};
        if (row && mode !== 'add' && !Object.keys({ ...own, ...url, ...years }).length) { this.closeHouseSourceForm(); return; }
        const out = await this.sendHouseSource(
            mode === 'add' || !row ? { op: 'add', kind: f.kind as HouseSourceKind, text: f.text, ...(f.url ? { url: f.url } : {}), ...(f.years ? { years: f.years } : {}), who: f.who }
                : mode === 'edit' ? { op: 'edit', id: row.id, ...own, ...url, ...years }
                    : 'url' in url && url.url === row.suppliedUrl && !('years' in years) ? { op: 'supplied-url', id: row.id }
                        : { op: 'fix', id: row.id, ...url, ...years }, go);
        if (out.left || form !== st) return;
        const { r } = out;
        if (r.ok) {
            const F = strings.houses.regions.src.form;
            const saved = r.row ?? r.list.sources.find(s => s.id === row?.id);
            this.closeHouseSourceForm(true);
            this.openHouseSource(null);
            const said = mode === 'add' ? F.saved(sourceKindLabel(saved?.kind ?? (f.kind || undefined))) + this.houseSourceAfter(saved) : F.edited;
            this.houseSourcesDone(said, ...(saved ? [`row:${saved.id}`] : []));
            return;
        }
        // The list as it is now under the form, what is written stays.
        this.renderHouseRegionSources();
        const at = r.code === 'field' && r.field ? sourceErrorField(r.field) : null;
        if (at && field(at)) {
            this.houseSourceFieldError(at, sourceFieldErrorText(r.field as HouseSourceFieldError, f.text));
            field(at)?.focus();
            return;
        }
        const same = r.code === 'duplicate' && r.same ? this.houseSourcesNow()?.list.sources.find(s => s.id === r.same!.id) : null;
        if (same) { this.houseSourceSame(same); return; }
        if (r.code === 'gone' && mode !== 'add') {
            form = { ...st, mode: 'add', row: null, whoPicked: true };
            this.drawHouseSourceForm(f);
        }
        this.houseSourceFormError(this.houseSourcesRefusal(r, 'draft'));
        field('go')?.focus({ preventScroll: true });
    },

    /** The same source is in the list already: the way to it, or back from the excluded ones. */
    houseSourceSame(same: RegionSourceRow): void {
        const F = strings.houses.regions.src.form;
        const at: SourceField = form?.mode === 'fix' ? 'url' : 'text';
        const name = sourceName(same.text);
        if (same.dropped) this.houseSourceFieldError(at, F.errDupDropped(name, regionDay(same.dropped.at, new Date())), { act: 'restore', label: F.restoreIt, same: same.id });
        else this.houseSourceFieldError(at, F.errDup(name), { act: 'show', label: F.showIt, same: same.id });
        field(at)?.focus();
    },

    houseSourceShowSame(): void {
        const id = overlayEl()?.querySelector<HTMLElement>('[data-same]')?.dataset.same;
        const go = field('go');
        if (!id || (go && isBusy(go))) return;
        this.closeHouseSourceForm(true);
        this.openHouseSource(id);
        this.houseSourcesDone('', `row:${id}`);
    },

    /** The excluded one restored instead; what is written goes only once it is. */
    async houseSourceRestoreSame(): Promise<void> {
        const st = form;
        const button = overlayEl()?.querySelector<HTMLElement>('[data-same]');
        const id = button?.dataset.same;
        if (!st || !button || !id || isBusy(button)) return;
        const out = await this.sendHouseSource({ op: 'restore', id }, button);
        if (out.left || form !== st) return;
        if (!out.r.ok) { this.renderHouseRegionSources(); this.houseSourceFormError(this.houseSourcesRefusal(out.r, 'draft')); return; }
        this.closeHouseSourceForm(true);
        this.houseSourceRestored(id);
    },
});
