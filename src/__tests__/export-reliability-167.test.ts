/**
 * Export › HTML's "Fact reliability" (spec 167 §4): the checkbox is the HTML's alone, starts as
 * Settings › Outputs say, and goes into the content options; the presets do not count it.
 * Invented data (the Jilmovi of the other 167 tests).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { TreeId } from '../types.js';
import { DataManager } from '../data.js';
import { SettingsManager } from '../settings.js';
import { encryptionUiMethods } from '../ui/encryption-ui.js';
import { exportGedcomMethods } from '../ui/export-gedcom-ui.js';
import { matchContentPreset } from '../privacy.js';
import { jilmoviResearchTree } from './helpers/jilmovi-167.js';

/** The dialog's checkboxes and rows by id, as far as the reader uses them. */
function fakeDialog() {
    const els = new Map<string, { checked?: boolean; hidden?: boolean; style: { display: string } }>();
    for (const id of ['export-content-photos', 'export-content-attachments', 'export-content-notes', 'export-content-sources', 'export-content-reliability']) {
        els.set(id, { checked: true, style: { display: '' } });
    }
    els.set('export-content-reliability-row', { hidden: true, style: { display: '' } });
    vi.stubGlobal('document', {
        getElementById: (id: string) => els.get(id) ?? null,
        querySelector: () => null,
        querySelectorAll: () => [],
    });
    return els;
}

function dialogUi() {
    // Source images are not offered here (a tree without images from its research).
    return { ...encryptionUiMethods, renderExportSourceImages: () => undefined, ...exportGedcomMethods, exportContentSizes: null, exportSourceImagesOption: () => undefined } as unknown as typeof encryptionUiMethods;
}

describe('export dialog: fact reliability (spec 167 §4)', () => {
    beforeEach(() => {
        vi.spyOn(DataManager, 'getCurrentTreeId').mockReturnValue('tree-a' as TreeId);
        vi.spyOn(DataManager, 'getData').mockImplementation(() => jilmoviResearchTree());
        vi.spyOn(SettingsManager, 'getOutputPrivacy').mockReturnValue('full');
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    for (const fromSettings of [true, false]) {
        it(`the HTML: shown, starts ${fromSettings ? 'on' : 'off'} as Settings say, read into the content`, () => {
            vi.spyOn(SettingsManager, 'isOutputReliability').mockReturnValue(fromSettings);
            const els = fakeDialog();
            const ui = dialogUi();
            ui.switchExportPrivacyFormat('html');
            ui.setupExportReliability('html', false);
            expect(els.get('export-content-reliability-row')!.hidden).toBe(false);
            expect(ui.readExportContentOptions().reliability).toBe(fromSettings);
            els.get('export-content-reliability')!.checked = !fromSettings;
            const content = ui.readExportContentOptions();
            expect(content.reliability).toBe(!fromSettings);
            // The presets do not count it: all four on is the complete archive either way.
            expect(matchContentPreset({ ...content, sourceImages: 'app' })).toBe('complete');
        });
    }

    it('JSON, GEDCOM and a quick save: no checkbox, nothing in the content', () => {
        vi.spyOn(SettingsManager, 'isOutputReliability').mockReturnValue(true);
        for (const format of ['json', 'gedcom'] as const) {
            const els = fakeDialog();
            const ui = dialogUi();
            ui.switchExportPrivacyFormat(format);
            ui.setupExportReliability(format, false);
            expect(els.get('export-content-reliability-row')!.hidden).toBe(true);
            expect(ui.readExportContentOptions()).not.toHaveProperty('reliability');
        }
        const els = fakeDialog();
        const ui = dialogUi();
        ui.switchExportPrivacyFormat('html');
        ui.setupExportReliability('html', true);
        expect(els.get('export-content-reliability-row')!.hidden).toBe(true);
    });
});

describe('a file that carries its facts\' reliability (spec 167 §4)', () => {
    type Inner = { viewMode: boolean; currentTreeId: string | null; embeddedEnvelope: unknown };
    const dm = DataManager as unknown as Inner;
    let saved: Inner;
    beforeEach(() => { saved = { viewMode: dm.viewMode, currentTreeId: dm.currentTreeId, embeddedEnvelope: dm.embeddedEnvelope }; });
    afterEach(() => { Object.assign(dm, saved); vi.restoreAllMocks(); });
    const open = (reliability: unknown, treeId: string | null = null) => Object.assign(dm, {
        viewMode: true, currentTreeId: treeId, embeddedEnvelope: { exportId: 'x', data: {}, ...(reliability ? { reliability } : {}) },
    });

    it('fileReliability: the envelope\'s while the tree is read from the file; none without it or for a saved tree', async () => {
        const { reliabilityMarksOn } = await import('../ui/person-reliability-ui.js');
        const { reliabilityEnvelope } = await import('../export.js');
        vi.spyOn(SettingsManager, 'isReliabilityCardEnabled').mockReturnValue(false);
        open({ researchTree: true });
        expect(DataManager.fileReliability()).toEqual({ on: true, researchTree: true });
        // The marks show whatever the reader's Settings say; a file sent on keeps what it came with.
        expect(reliabilityMarksOn()).toBe(true);
        expect(reliabilityEnvelope(null)).toEqual({ researchTree: true });
        open({ researchTree: false });
        expect(DataManager.fileReliability()).toEqual({ on: true, researchTree: false });
        open(null);
        expect(DataManager.fileReliability()).toBeNull();
        expect(reliabilityMarksOn()).toBe(false);
        open({ researchTree: true }, 'tree-a');
        expect(DataManager.fileReliability()).toBeNull();
        Object.assign(dm, { viewMode: false, currentTreeId: 'tree-a' });
        expect(DataManager.fileReliability()).toBeNull();
    });
});
