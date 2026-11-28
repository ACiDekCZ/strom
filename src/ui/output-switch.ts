/**
 * A switch of an output's dialog (spec 145 T10 "House location and map"):
 * the look of the book's switches (`book-switch`) for the dialogs outside the
 * book (the saved house page, the export, the gift). A button with
 * role="switch", its title and a quiet hint; styles `.osw*` in index.html.
 */

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** The switch's markup: `key` names it (`data-osw`, the title's id `osw-<key>`). */
export function outputSwitchHtml(key: string, title: string, hint: string, on: boolean): string {
    return `<div class="osw-row" data-osw-row="${esc(key)}"><button type="button" class="osw" role="switch" data-osw="${esc(key)}"`
        + ` aria-checked="${on}" aria-labelledby="osw-${esc(key)}"><span class="osw-track" aria-hidden="true"></span></button>`
        + `<div class="osw-text"><span class="osw-t" id="osw-${esc(key)}">${esc(title)}</span>`
        + (hint ? `<span class="osw-hint">${esc(hint)}</span>` : '') + '</div></div>';
}

/** Whether the switch `key` under `root` is on (null: no such switch). */
export function outputSwitchOn(root: ParentNode, key: string): boolean | null {
    const b = root.querySelector<HTMLElement>(`[data-osw="${key}"]`);
    return b ? b.getAttribute('aria-checked') === 'true' : null;
}

/** Make the switches under `root` live: a click (or Space / Enter, the button's own) flips one and tells `onChange`. */
export function bindOutputSwitches(root: HTMLElement, onChange: (key: string, on: boolean) => void = () => {}): void {
    root.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('[data-osw]');
        if (!b || !root.contains(b)) return;
        const on = b.getAttribute('aria-checked') !== 'true';
        b.setAttribute('aria-checked', String(on));
        onChange(b.dataset.osw ?? '', on);
    });
}
