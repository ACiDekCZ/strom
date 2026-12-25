/** The icon of the Slideshow of files (spec 056, 191 §2): a screen with a play mark, in `currentColor`; its word is always beside it or in the aria-label. */
export function slideshowIcon(size = 14): string {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">`
        + '<rect x="3" y="4.5" width="18" height="13" rx="2"/><path d="M10.2 8.4v5.2l4.4-2.6z" fill="currentColor"/><path d="M8.5 20.5h7"/></svg>';
}
