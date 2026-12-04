/**
 * A press on a control of the search list keeps the focus in the field, and a
 * tap still clicks: WebKit on a touch screen (iPhone, iPad) drops the tap's
 * click when its pointerdown is cancelled, so only the mouse's pointerdown is
 * (beta 3 finding: "All results (n) ›", the type chips and the scope segments
 * did nothing on an iPhone). The browser itself: e2e/mobile-webkit.spec.ts.
 */

import { describe, it, expect } from 'vitest';
import { keepFocusOnPress } from '../person-picker.js';

function press(type: string, pointerType?: string): Event {
    const e = new Event(type, { cancelable: true, bubbles: true });
    if (pointerType) Object.defineProperty(e, 'pointerType', { value: pointerType });
    return e;
}

describe('keepFocusOnPress', () => {
    it('cancels the mouse\'s pointerdown and every mousedown, never a touch\'s or a pen\'s pointerdown', () => {
        const el = new EventTarget() as unknown as HTMLElement;
        keepFocusOnPress(el);
        const fire = (e: Event) => { el.dispatchEvent(e); return e.defaultPrevented; };
        expect(fire(press('pointerdown', 'mouse'))).toBe(true);
        expect(fire(press('pointerdown', 'touch'))).toBe(false);
        expect(fire(press('pointerdown', 'pen'))).toBe(false);
        // The compatibility mousedown of a tap keeps the focus in the field.
        expect(fire(press('mousedown'))).toBe(true);
    });

    it('only where the condition holds', () => {
        const el = new EventTarget() as unknown as HTMLElement;
        let inside = false;
        keepFocusOnPress(el, () => inside);
        const fire = (e: Event) => { el.dispatchEvent(e); return e.defaultPrevented; };
        expect(fire(press('pointerdown', 'mouse'))).toBe(false);
        expect(fire(press('mousedown'))).toBe(false);
        inside = true;
        expect(fire(press('pointerdown', 'mouse'))).toBe(true);
        expect(fire(press('mousedown'))).toBe(true);
    });
});
