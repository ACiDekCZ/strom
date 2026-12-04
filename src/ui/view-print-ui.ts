/**
 * The print of a view with protected living people (spec 166 C7, K1.5): it
 * goes through the poster's print, which prints the view under the protection
 * of the living (Export poster › Print / PDF), instead of the screen as it is.
 * - Cmd/Ctrl+P in the tree, the fan or the timeline opens the poster's dialog
 *   (its mode: the one chosen for the tree's posters and prints, else Settings);
 *   in the person page's window it prints the page through the window's own
 *   protected print; in the map and the table (no poster) it says so.
 * - The browser's own Print (its menu: no key to catch) prints one impersonal
 *   sentence instead of the view (`body.print-living-note`, index.html).
 * Nothing changes when the tree has no living people the protection covers,
 * or when its mode is Full details; the app's own prints (poster, person page)
 * are never touched.
 */

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import { strings } from '../strings.js';
import { countLivingPersons } from '../privacy.js';
import { defaultOutputPrivacy } from '../output-privacy-default.js';
import type { StromData, ViewMode } from '../types.js';
import { uiModule } from './module.js';

/** The body class and the element of the sentence printed instead of the view. */
export const PRINT_NOTE_CLASS = 'print-living-note';
export const PRINT_NOTE_ID = 'print-living-note';

/** The app's own prints: they print their own protected content. */
const OWN_PRINT_CLASSES = ['poster-printing', 'printing-person-page'];

/** Cmd+P (macOS) or Ctrl+P, nothing else held. */
export function isPrintShortcut(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): boolean {
    return (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === 'p' || e.key === 'P');
}

/** A view the poster prints (the map and the table it does not). */
export function isPosterView(mode: ViewMode): boolean {
    return mode !== 'map' && mode !== 'table';
}

/**
 * Whether a print of the view goes through the protection: a mode other than
 * Full details (`mode`) and living people in `data` it covers.
 */
export function viewPrintProtected(data: StromData, mode: string, year: number = new Date().getFullYear()): boolean {
    return mode !== 'full' && countLivingPersons(data, year) > 0;
}

/** The sentence printed instead of `view`. */
export function viewPrintNote(view: ViewMode): string {
    return isPosterView(view) ? strings.poster.printLiving : strings.poster.printLivingOther;
}

let noteShown = false;

export const viewPrintMethods = uiModule({
    /** Whether the open tree's view prints through the protection now (the poster's starting mode). */
    viewPrintNeedsProtection(): boolean {
        const mode = defaultOutputPrivacy('print', TreeManager.getActiveTreeId()).mode;
        return viewPrintProtected(DataManager.getData(), mode);
    },

    /** Catch Cmd/Ctrl+P and the browser's print (once, at start). */
    initViewPrint(): void {
        if (typeof window === 'undefined') return;
        document.addEventListener('keydown', (e) => {
            if (!isPrintShortcut(e) || e.defaultPrevented) return;
            if (OWN_PRINT_CLASSES.some(c => document.body.classList.contains(c))) return;
            if (!this.viewPrintNeedsProtection()) return;
            e.preventDefault();
            // The person page's window: its own print, protected as its bar says.
            if (document.getElementById('person-page-modal')) {
                this.printPersonPage();
                return;
            }
            const view = TreeRenderer.getViewMode();
            if (isPosterView(view)) this.showPosterDialog();
            else void this.showAlert(viewPrintNote(view), 'info');
        }, true);
        window.addEventListener('beforeprint', () => {
            if (OWN_PRINT_CLASSES.some(c => document.body.classList.contains(c))) return;
            if (!this.viewPrintNeedsProtection()) return;
            document.getElementById(PRINT_NOTE_ID)?.remove();
            const note = document.createElement('div');
            note.id = PRINT_NOTE_ID;
            note.textContent = viewPrintNote(TreeRenderer.getViewMode());
            document.body.appendChild(note);
            document.body.classList.add(PRINT_NOTE_CLASS);
            noteShown = true;
        });
        window.addEventListener('afterprint', () => {
            if (!noteShown) return;
            noteShown = false;
            document.body.classList.remove(PRINT_NOTE_CLASS);
            document.getElementById(PRINT_NOTE_ID)?.remove();
        });
    },
});
