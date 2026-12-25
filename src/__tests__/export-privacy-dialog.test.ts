/**
 * The export dialog's block "Protecting living people" (spec 151 §2): JSON
 * starts at Full data as an output for oneself (B1), an output that leaves
 * the tree with the Settings' mode; a switch of the format changes the
 * preset only until the mode is changed by hand. Invented data.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { StromData, TreeId } from '../types.js';
import { DataManager } from '../data.js';
import { SettingsManager } from '../settings.js';
import { encryptionUiMethods, exportPresetPrivacy, exportLivingCount } from '../ui/encryption-ui.js';
import { exportGedcomMethods } from '../ui/export-gedcom-ui.js';
import { strings } from '../strings.js';

const person = (id: string, firstName: string, extra: Record<string, unknown> = {}) => ({
    id, firstName, lastName: 'Quorvel', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra,
});
const living = (): StromData => ({
    persons: {
        d1: person('d1', 'Orvald', { birthDate: '1801', deathDate: '1870' }),
        l1: person('l1', 'Tobiah', { birthDate: '1980' }),
    },
    partnerships: {},
} as unknown as StromData);

/**
 * The dialog's host of the block, as far as the dialog uses it: the drawn
 * HTML says which radio is checked; a "change" from a radio is delivered to
 * the bound listener, as a click would.
 */
function fakeDialog() {
    let html = '';
    let listener: ((e: unknown) => void) | null = null;
    const desc = { textContent: '', classList: { toggle: () => {} } };
    const host = {
        style: { display: '' },
        get innerHTML() { return html; },
        set innerHTML(v: string) { html = v; listener = null; },
        matches: (sel: string) => sel === '.pv' && html.includes('class="pv'),
        querySelectorAll: () => [],
        querySelector: (sel: string) => {
            if (sel.includes(':checked')) {
                const m = /value="(\w+)" checked/.exec(html);
                return m ? { value: m[1] } : null;
            }
            if (sel === '.pv-desc') return html.includes('pv-desc') ? desc : null;
            return null;
        },
        addEventListener: (type: string, fn: (e: unknown) => void) => { if (type === 'change') listener = fn; },
        toggleAttribute: () => {},
    };
    const choose = (mode: string) => {
        html = html.replace(/ checked/g, '').replace(`value="${mode}"`, `value="${mode}" checked`);
        listener?.({ target: { type: 'radio', value: mode } });
    };
    vi.stubGlobal('document', {
        getElementById: (id: string) => (id === 'export-privacy-section' ? host : null),
        querySelector: (sel: string) => (sel === '#export-privacy-section .pv-desc' && html.includes('pv-desc') ? desc : null),
    });
    return { host, choose, desc, html: () => html };
}

function dialogUi() {
    return { ...encryptionUiMethods, ...exportGedcomMethods, exportContentSizes: null, renderExportSourceImages: () => undefined } as unknown as typeof encryptionUiMethods;
}

describe('export dialog: protecting living people (spec 151 §2)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
        vi.spyOn(DataManager, 'getCurrentTreeId').mockReturnValue('tree-a' as TreeId);
        vi.spyOn(DataManager, 'getData').mockImplementation(() => living());
        vi.spyOn(SettingsManager, 'getOutputPrivacy').mockReturnValue('minimal');
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('JSON (backup, every tree) starts at Full data without an origin; the rest from Settings', () => {
        expect(exportPresetPrivacy('json')).toEqual({ mode: 'full', origin: null });
        expect(exportPresetPrivacy('all')).toEqual({ mode: 'full', origin: null });
        for (const format of ['html', 'gedcom', 'csv'] as const) {
            expect(exportPresetPrivacy(format)).toEqual({ mode: 'minimal', origin: 'settings' });
        }
    });

    it('JSON at Full data: the block\'s sentence is the one of an output for oneself', () => {
        const dlg = fakeDialog();
        const ui = dialogUi();
        ui.switchExportPrivacyFormat('json');
        expect(dlg.html()).toContain('value="full" checked');
        expect(dlg.html()).not.toContain('pv-origin');
        expect(dlg.desc.textContent).toBe(strings.privacy.selfOnly);
    });

    it('an output that leaves the tree: the Settings\' mode, said where it comes from', () => {
        const dlg = fakeDialog();
        const ui = dialogUi();
        ui.switchExportPrivacyFormat('html');
        expect(dlg.html()).toContain('value="minimal" checked');
        expect(dlg.html()).toContain('pv-origin');
        expect(ui.readExportPrivacyMode()).toBe('minimal');
    });

    it('a format switch follows the preset until the mode is chosen by hand', () => {
        const dlg = fakeDialog();
        const ui = dialogUi();
        ui.switchExportPrivacyFormat('json');
        expect(ui.readExportPrivacyMode()).toBe('full');
        ui.switchExportPrivacyFormat('gedcom');
        expect(ui.readExportPrivacyMode()).toBe('minimal');
        // By hand: the choice stays over further switches, with no "default from Settings".
        dlg.choose('anonymous');
        ui.switchExportPrivacyFormat('json');
        expect(ui.readExportPrivacyMode()).toBe('anonymous');
        ui.switchExportPrivacyFormat('csv');
        expect(ui.readExportPrivacyMode()).toBe('anonymous');
        expect(dlg.html()).not.toContain('pv-origin');
    });

    it('no living people: one sentence instead of the choice, and no sentence of an output for oneself', () => {
        vi.spyOn(DataManager, 'getData').mockImplementation(() => {
            const d = living();
            delete (d.persons as Record<string, unknown>).l1;
            return d;
        });
        const dlg = fakeDialog();
        const ui = dialogUi();
        ui.switchExportPrivacyFormat('json');
        expect(dlg.html()).toContain('pv-none');
        expect(dlg.html()).not.toContain('type="radio"');
        expect(dlg.desc.textContent).toBe('');
    });

    it('the living are counted in what is exported: the tree, or the scope\'s people; unknown for every tree', () => {
        const data = living();
        expect(exportLivingCount(data, false, null)).toBe(1);
        expect(exportLivingCount(data, false, new Set(['d1']))).toBe(0);
        expect(exportLivingCount(data, false, new Set(['d1', 'l1']))).toBe(1);
        expect(exportLivingCount(data, true, null)).toBeNull();
        expect(exportLivingCount(null, false, null)).toBeNull();
    });
});
