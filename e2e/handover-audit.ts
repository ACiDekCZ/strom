/**
 * What is wrong with a screen at its present size, measured in the page (passed to `locator.evaluate`): something running over
 * the sides, a button whose words are cut, words lying over other words, a dialog's foot off the screen.
 */
export function auditScreen(root: Element): string[] {
    const out: string[] = [];
    const shown = (e: Element): boolean => (e as HTMLElement).checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const say = (e: Element): string => `${e.id ? `#${e.id}` : `.${String((e as HTMLElement).className).split(' ')[0]}`} "${(e.textContent ?? '').trim().slice(0, 40)}"`;
    const modal = root.querySelector('.modal') ?? root;
    const box = modal.getBoundingClientRect();
    if (box.left < -1 || box.right > innerWidth + 1) out.push(`off the screen: ${box.left}–${box.right}`);
    if (root.querySelector('.modal') && (box.top < -1 || box.bottom > innerHeight + 1)) out.push(`the dialog is taller than the screen: ${box.top}–${box.bottom}`);
    /** What is seen of a rectangle: cut by everything that scrolls or hides around it. */
    const seen = (e: Element, r: DOMRect): { l: number; t: number; r: number; b: number } | null => {
        const s = { l: Math.max(r.left, 0), t: Math.max(r.top, 0), r: Math.min(r.right, innerWidth), b: Math.min(r.bottom, innerHeight) };
        for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
            const c = getComputedStyle(p);
            if (c.overflowX === 'visible' && c.overflowY === 'visible') continue;
            const q = p.getBoundingClientRect();
            s.l = Math.max(s.l, q.left); s.r = Math.min(s.r, q.right); s.t = Math.max(s.t, q.top); s.b = Math.min(s.b, q.bottom);
        }
        return s.r - s.l > 1 && s.b - s.t > 1 ? s : null;
    };
    /** A bar that stays while the rest goes under it. */
    const bar = (e: Element): Element | null => {
        for (let p: Element | null = e; p && p !== root; p = p.parentElement) if (/sticky|fixed/.test(getComputedStyle(p).position)) return p;
        return null;
    };
    const words: { e: Element; s: { l: number; t: number; r: number; b: number } }[] = [];
    for (const e of [modal, ...modal.querySelectorAll<HTMLElement>('*')]) {
        if (!shown(e) || e.closest('svg, .sr-only, .visually-hidden')) continue;
        const c = getComputedStyle(e);
        const r = e.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) continue;
        if (c.display !== 'inline' && e.scrollWidth > e.clientWidth + 1 && !/^(TEXTAREA|INPUT|SELECT)$/.test(e.tagName)) {
            if (/auto|scroll/.test(c.overflowX) && e.clientWidth) out.push(`scrolls sideways: ${say(e)}`);
            else if (e.matches('button, a, [role="radio"], h2, h3')) out.push(`cut or runs over: ${say(e)}`);
        }
        if (r.right > box.right + 1 || r.left < box.left - 1) out.push(`outside the dialog: ${say(e)}`);
        for (const n of e.childNodes) {
            if (n.nodeType !== 3 || !n.textContent!.trim()) continue;
            const range = document.createRange();
            range.selectNodeContents(n);
            for (const q of range.getClientRects()) {
                const s = seen(e, q);
                if (s) words.push({ e, s });
            }
        }
    }
    for (let i = 0; i < words.length; i++) {
        for (let k = i + 1; k < words.length; k++) {
            const a = words[i]!, b = words[k]!;
            if (a.e === b.e) continue;
            const w = Math.min(a.s.r, b.s.r) - Math.max(a.s.l, b.s.l), h = Math.min(a.s.b, b.s.b) - Math.max(a.s.t, b.s.t);
            if (w > 2 && h > 5 && bar(a.e) === bar(b.e)) out.push(`${say(a.e)} lies over ${say(b.e)}`);
        }
    }
    // Said to a screen reader: what the dialog is, what every control does, and the focus is in it.
    const dialog = root.closest('[role="dialog"], [role="alertdialog"]') ?? root.querySelector('[role="dialog"], [role="alertdialog"]');
    if (root.querySelector('.modal')) {
        const by = (e: Element, a: string): string => (e.getAttribute(a) ?? '').split(' ').map(i => document.getElementById(i)?.textContent ?? '').join(' ').trim();
        if (!dialog) out.push('no dialog role');
        else if (!dialog.getAttribute('aria-label') && !by(dialog, 'aria-labelledby')) out.push('the dialog has no name');
        if (!root.contains(document.activeElement)) out.push(`the focus is outside: ${say(document.activeElement ?? root)}`);
        for (const c of root.querySelectorAll<HTMLInputElement>('button, input, select, textarea, a[href], [role="radio"], [role="radiogroup"], [role="progressbar"]')) {
            if (!shown(c)) continue;
            const group = c.getAttribute('role') === 'radiogroup' || c.getAttribute('role') === 'progressbar';
            const name = c.getAttribute('aria-label') || by(c, 'aria-labelledby') || (group ? '' : c.textContent!.trim()) || [...c.labels ?? []].map(l => l.textContent).join('').trim();
            if (!name || name === '×') out.push(`no name: <${c.tagName.toLowerCase()}> ${say(c)}`);
        }
        // A finger needs 44 px at the foot of a dialog on a phone.
        if (innerWidth <= 640) for (const b of root.querySelectorAll<HTMLElement>('[class*="footer"] button, [id$="-foot"] button, .confirm-buttons button')) {
            if (shown(b) && b.getBoundingClientRect().height < 44) out.push(`low for a finger (${Math.round(b.getBoundingClientRect().height)}): ${say(b)}`);
        }
        const ids = [...root.querySelectorAll('[id]')].map(e => e.id);
        for (const i of ids) if (ids.indexOf(i) !== ids.lastIndexOf(i)) out.push(`the id twice: ${i}`);
    }
    return [...new Set(out)].slice(0, 12);
}
