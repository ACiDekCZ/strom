/**
 * The Diary's From–to (spec 142 §19): a small dialog under the period button, as the day a request went out
 * has it (`sent-day-pop`, src/ui/waiting-sent-day.ts): two day fields From and To (never a day still to come),
 * "At most 92 days at once.", Cancel and Show. From after To says so (on From). Escape, Cancel and a press
 * outside close it, the focus back on the period button.
 */

import { MQ_MOBILE } from '../breakpoints.js';
import { strings } from '../strings.js';

export interface DiaryRangeOptions {
    anchor: HTMLElement;
    from: string;
    to: string;
    /** The latest day it takes (the research's today). */
    today: string;
    onShow: (from: string, to: string) => void;
}

let closeOpen: (() => void) | null = null;

/** Close the From–to dialog, when one is open. */
export function closeDiaryRange(): void {
    closeOpen?.();
}

export function openDiaryRange(o: DiaryRangeOptions): () => void {
    closeOpen?.();
    const D = strings.live.diary;
    const doc = o.anchor.ownerDocument;
    const win = doc.defaultView ?? window;
    const pop = doc.createElement('div');
    pop.className = 'sent-day-pop dv-range-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', D.periodKind.range);
    const field = (title: string, value: string): HTMLInputElement => {
        const label = doc.createElement('label');
        label.className = 'sent-day-pop__label';
        const t = doc.createElement('span');
        t.className = 'sent-day-pop__title';
        t.textContent = title;
        const input = doc.createElement('input');
        input.type = 'date';
        input.className = 'sent-day-pop__input';
        input.max = o.today;
        input.value = value;
        input.required = true;
        label.append(t, input);
        pop.appendChild(label);
        return input;
    };
    const from = field(D.rangeFrom, o.from);
    const to = field(D.rangeTo, o.to);
    const note = doc.createElement('p');
    note.className = 'sent-day-pop__note';
    note.textContent = D.rangeNote;
    const error = doc.createElement('p');
    error.className = 'sent-day-pop__error';
    error.setAttribute('role', 'alert');
    error.hidden = true;
    const buttons = doc.createElement('div');
    buttons.className = 'sent-day-pop__buttons';
    const cancel = doc.createElement('button');
    cancel.type = 'button';
    cancel.className = 'secondary sent-day-pop__cancel';
    cancel.textContent = D.rangeCancel;
    const show = doc.createElement('button');
    show.type = 'button';
    show.className = 'primary sent-day-pop__save';
    show.textContent = D.rangeShow;
    buttons.append(cancel, show);
    pop.append(note, error, buttons);
    doc.body.appendChild(pop);

    const place = (): void => {
        const r = o.anchor.getBoundingClientRect();
        if (win.matchMedia(MQ_MOBILE).matches) {
            pop.style.left = '16px';
            pop.style.right = '16px';
            pop.style.width = 'auto';
        } else {
            const w = pop.offsetWidth || 280;
            pop.style.left = `${Math.max(8, Math.min(r.left, win.innerWidth - w - 8))}px`;
        }
        const h = pop.offsetHeight || 200;
        const top = r.bottom + 6 + h > win.innerHeight - 8 && r.top - 6 - h > 8 ? r.top - 6 - h : r.bottom + 6;
        pop.style.top = `${Math.max(8, Math.min(top, win.innerHeight - h - 8))}px`;
    };
    place();

    let closed = false;
    const onDown = (e: Event): void => {
        if (!pop.contains(e.target as Node) && !o.anchor.contains(e.target as Node)) close();
    };
    const close = (): void => {
        if (closed) return;
        closed = true;
        if (closeOpen === close) closeOpen = null;
        pop.remove();
        doc.removeEventListener('pointerdown', onDown, true);
        win.removeEventListener('resize', place);
    };
    const back = (): void => {
        const a = o.anchor.isConnected ? o.anchor : doc.querySelector<HTMLElement>('#research-overview [data-diary-focus="period"]');
        a?.focus({ preventScroll: true });
    };
    const ok = (d: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= o.today;
    const take = (): void => {
        const a = from.value;
        const b = to.value;
        if (!ok(a) || !ok(b) || a > b) {
            error.textContent = D.rangeError;
            error.hidden = false;
            from.setAttribute('aria-invalid', 'true');
            from.focus();
            return;
        }
        close();
        o.onShow(a, b);
        back();
    };
    doc.addEventListener('pointerdown', onDown, true);
    win.addEventListener('resize', place);
    for (const input of [from, to]) {
        input.addEventListener('input', () => {
            error.hidden = true;
            from.removeAttribute('aria-invalid');
        });
    }
    cancel.addEventListener('click', () => {
        close();
        back();
    });
    show.addEventListener('click', take);
    pop.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            close();
            back();
        } else if (e.key === 'Enter' && (e.target === from || e.target === to)) {
            e.preventDefault();
            take();
        }
    });
    closeOpen = close;
    from.focus();
    return close;
}
