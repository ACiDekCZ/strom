/**
 * Where a window of one overview section opens (spec 161 P2, §6): 480 × 800
 * beside the window it was opened from, each further one shifted; where the
 * same section's window stood when it last closed on this device, when that
 * place lies wholly on this screen (no Window Management API, no permission
 * asked). Only the main window keeps the places (the section's window writes
 * nothing, K1.8); a window opened from the overview's window reads them.
 */

import type { WindowBounds } from './window-bus.js';
import { placeNextTo, type ScreenGeometry } from './window-registry.js';
import { overviewSectionKey, type OverviewSectionKey } from './window-role.js';

/** A section's window when nothing is remembered. */
export const SECTION_WINDOW_SIZE = { width: 480, height: 800 } as const;

/** localStorage: the last bounds of each section's window, by its key. */
export const SECTION_BOUNDS_KEY = 'strom-section-window-bounds';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function storageOrNull(): StorageLike | null {
    try {
        return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
        return null;
    }
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function readBounds(v: unknown): WindowBounds | null {
    if (!v || typeof v !== 'object') return null;
    const b = v as Record<string, unknown>;
    if (!isNum(b.left) || !isNum(b.top) || !isNum(b.width) || !isNum(b.height)) return null;
    if (b.width < 200 || b.height < 200) return null;
    return { left: Math.round(b.left), top: Math.round(b.top), width: Math.round(b.width), height: Math.round(b.height) };
}

function readAll(storage: StorageLike | null): Partial<Record<OverviewSectionKey, WindowBounds>> {
    try {
        const raw = storage?.getItem(SECTION_BOUNDS_KEY);
        const parsed: unknown = raw ? JSON.parse(raw) : null;
        if (!parsed || typeof parsed !== 'object') return {};
        const out: Partial<Record<OverviewSectionKey, WindowBounds>> = {};
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            const key = overviewSectionKey(k);
            const b = readBounds(v);
            if (key && b) out[key] = b;
        }
        return out;
    } catch {
        return {};
    }
}

/** Where a section's window stood when it last closed (null: never, or not readable). */
export function rememberedSectionBounds(key: OverviewSectionKey, storage: StorageLike | null = storageOrNull()): WindowBounds | null {
    return readAll(storage)[key] ?? null;
}

/** A section's window closed where it stood (the main window, from its `bye`). */
export function rememberSectionBounds(key: OverviewSectionKey, bounds: unknown, storage: StorageLike | null = storageOrNull()): void {
    const b = readBounds(bounds);
    if (!b || !storage) return;
    const all = readAll(storage);
    all[key] = b;
    try { storage.setItem(SECTION_BOUNDS_KEY, JSON.stringify(all)); } catch { /* not kept */ }
}

/** The bounds lie wholly on the screen's available area. */
export function boundsOnScreen(b: WindowBounds, g: ScreenGeometry): boolean {
    return b.left >= g.availLeft && b.top >= g.availTop
        && b.left + b.width <= g.availLeft + g.availWidth && b.top + b.height <= g.availTop + g.availHeight;
}

/** Where a section's window opens now: its remembered place when it is on this screen, else beside this window. */
export function placeSectionWindow(
    key: OverviewSectionKey, g: ScreenGeometry | null, openCount: number, storage: StorageLike | null = storageOrNull(),
): { left: number; top: number; width: number; height: number } {
    const { width, height } = SECTION_WINDOW_SIZE;
    if (!g) return { left: 0, top: 0, width, height };
    const kept = rememberedSectionBounds(key, storage);
    if (kept && boundsOnScreen(kept, g)) return { ...kept };
    // Beside this window, each further one shifted so that none covers another (§6).
    const p = placeNextTo(width, height, g, openCount);
    const step = 32 * Math.max(0, openCount);
    const left = Math.max(g.availLeft, Math.min(p.left + step, g.availLeft + g.availWidth - p.width));
    const top = Math.max(g.availTop, Math.min(p.top + step, g.availTop + g.availHeight - p.height));
    return { left, top, width: p.width, height: p.height };
}
