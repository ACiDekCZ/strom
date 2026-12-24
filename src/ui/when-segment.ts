/**
 * When the agent processes new files (199): "Only on a click" / "By itself after upload" as a segment of two
 * native radios (the arrow keys are the browser's). One look for Settings and the last step of Add materials.
 */

import { strings } from '../strings.js';

function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** `off`: not possible now; `pend`: the attributes of a change on its way (locked, the focus kept). */
export function whenSegmentHtml(o: { id: string; auto: boolean; off?: boolean; pend?: string }): string {
    const h = strings.history;
    const cell = (value: 'manual' | 'auto', label: string): string => {
        const on = (value === 'auto') === o.auto;
        return `<label class="settings-radio sel-opt" data-sel-form="seg"${o.off ? ' aria-disabled="true"' : ''}${on ? o.pend ?? '' : ''}>
                        <input type="radio" name="${o.id}" value="${value}"${on ? ' checked' : ''}${o.off ? ' disabled' : o.pend ? ' aria-disabled="true"' : ''}><span>${escapeHtml(label)}</span></label>`;
    };
    return `<div class="settings-options settings-segment sel-seg when-seg" id="${o.id}" role="radiogroup" aria-label="${escapeHtml(h.whenLabel)}">
                    ${cell('manual', h.whenManual)}
                    ${cell('auto', h.whenAuto)}
                </div>`;
}
