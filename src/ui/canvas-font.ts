/**
 * The font of an element as a canvas `ctx.font` value, built from the
 * computed longhands. The `font` shorthand of getComputedStyle is an empty
 * string whenever a longhand it cannot express is set, and the page sets
 * `font-variant-emoji: text` (index.html), so `getComputedStyle(el).font` is
 * "" everywhere and a canvas given it keeps its default 10px sans-serif.
 */
export function canvasFont(cs: Pick<CSSStyleDeclaration, 'fontStyle' | 'fontWeight' | 'fontSize' | 'fontFamily'>): string {
    return [cs.fontStyle, cs.fontWeight, cs.fontSize, cs.fontFamily].filter(Boolean).join(' ');
}
