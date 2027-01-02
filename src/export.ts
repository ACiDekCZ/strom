/**
 * AppExporter - Export the entire app as a standalone HTML file
 */

import { TreeManager } from './tree-manager.js';
import { noteExportAll } from './research-device.js';
import { getUI } from './ui-ref.js';
import { strings } from './strings.js';
import { PersonId, TreeId, StromData, EmbeddedDataEnvelope, EmbeddedReliability, TreeNameDisplay, SharePhotos } from './types.js';
import { shareContent, shrinkMediaForShare } from './share-photos.js';
import { applyOutputImages } from './output-research-images.js';
import { generateExportId } from './ids.js';
import { APP_VERSION } from './version.js';
import { encrypt, EncryptedData } from './crypto.js';
import { AuditLogManager } from './audit-log.js';
import { applyContentOptionsSteps, applyPrivatePictures, ContentOptions, PrivacyMode } from './privacy.js';
import type { BaselineDetails } from './share-baselines.js';
import { runInParts } from './ui/in-parts.js';
import { protectInParts } from './protect-in-parts.js';
import { safeFileName } from './filenames.js';
import { DataManager, storedTreeWithRefs } from './data.js';
import { expandedData, poolRefSnapshot } from './image-expand.js';
import { scriptSafeJson, htmlFileWithImages, jsonFileWithImages, countPoolRefs } from './image-stream.js';
import type { Spool } from './spool.js';
import { SettingsManager } from './settings.js';
import type { CardPhoto } from './card-fields.js';
import { nameDisplayNow } from './person-name.js';

/**
 * How names show in a tree, both fields (spec 166 C23): its own default (a
 * tree from someone else's file) over Settings; the tree shown now without
 * an id. What a saved HTML file carries.
 */
function nameDisplayOfTree(treeId: TreeId | null | undefined): Required<TreeNameDisplay> {
    if (!treeId) return nameDisplayNow();
    const own = TreeManager.getTreeMetadata(treeId)?.authorNames;
    return {
        surnameDisplay: own?.surnameDisplay ?? SettingsManager.getSurnameDisplay(),
        titlesShown: own?.titlesShown ?? SettingsManager.isShowTitles(),
    };
}

/**
 * Clean dynamic UI state from HTML before export: drop 'active' from specific
 * UI elements (modals, menus, dropdowns) and hide the context menu.
 * Does NOT touch merge-step / merge-tab (they need active as default state).
 *
 * The cleanup must NEVER run over <script> contents — the inlined bundle can
 * legitimately contain these class names inside string literals (e.g. menu
 * markup templates), and rewriting them corrupts the exported app's code.
 * The HTML is therefore split on script blocks and only markup outside them
 * is cleaned. Exported for tests.
 */
export function cleanDynamicState(html: string): string {
    return html
        .split(/(<script[\s\S]*?<\/script>)/g)
        .map(part => part.startsWith('<script') ? part : cleanDynamicMarkup(part))
        .join('');
}

function cleanDynamicMarkup(html: string): string {
    const elementsToClean = ['modal-overlay', 'tree-switcher-dropdown'];

    let result = html;
    for (const element of elementsToClean) {
        const regex = new RegExp(`(class="[^"]*\\b${element}\\b[^"]*)"`, 'g');
        result = result.replace(regex, (match) => {
            return match
                .replace(/\bactive\b/g, '')
                .replace(/\s+/g, ' ')
                .replace(/" $/, '"')
                .replace(/=" /g, '="');
        });
    }

    // Hide context menu
    result = result.replace(/(class="context-menu[^"]*")([^>]*?)>/g, '$1 style="display:none">');

    return result;
}

/**
 * Containers the app fills at runtime with person data (tree cards and lines,
 * alternative views, person dialog sections, pickers, lists). They are empty
 * in the page template, so emptying them in the export clone is always safe.
 * Defense in depth: the export normally starts from the pristine template
 * captured at load; this list also covers a fallback to the live document.
 */
export const EXPORT_DYNAMIC_CONTAINER_IDS: readonly string[] = [
    // Tree view + alternative views
    'tree-canvas', 'tree-lines', 'gen-labels', 'timeline-container', 'map-container', 'table-container',
    'fan-chart', 'sst-name', 'sst-stage', 'sst-show', 'sst-live', 'places-datalist',
    // Toolbar / focus / badges
    'current-tree-name', 'current-tree-conn', 'toolbar-search-picker', 'search-result-count', 'toolbar-focus-name',
    'toolbar-focus-count', 'focus-name', 'focus-person-count', 'actions-tree-name',
    'collab-bar-text', 'descendants-badge-text', 'otd-text', 'tree-switcher-dropdown',
    // Person dialog
    'pm-avatar', 'pm-name', 'modal-title', 'birthdate-estimate', 'duplicate-suggest-person',
    'pm-sum-relations', 'pm-lifeline-body', 'pm-sum-deathevents', 'events-list', 'pm-sum-sources',
    'person-sources-chips', 'attachments-list', 'attachments-total', 'pm-sum-story', 'story-facts',
    'pm-sum-photonotes', 'photo-preview', 'photo-size',
    // Event / source / relation dialogs and pickers
    'event-editor-title', 'event-participants-list', 'event-sources-chips', 'sources-list',
    'source-editor-title', 'participant-picker', 'source-picker-list', 'relation-title',
    'rel-other-parent-select', 'duplicate-suggest-relation', 'existing-person-picker',
    'confirm-title', 'confirm-message', 'confirm-options', 'relationships-title',
    'relationships-content', 'default-person-picker',
    // Lists and summaries
    'about-stats-row', 'about-stats-total-row', 'snapshots-list', 'anniversaries-list',
    'audit-log-list', 'export-modal-tree-name', 'existing-export-tree-name', 'existing-export-changed',
    // Wizards, merge and share dialogs
    'family-wizard-anchor', 'wiz-parents', 'wiz-partner', 'wiz-siblings', 'wiz-children',
    'merge-route', 'merge-progress', 'merge-task-title', 'merge-task-state', 'merge-step-body', 'merge-answer', 'merge-next-why',
    'merge-validation-banner', 'merge-manual-incoming',
    'merge-manual-picker', 'person-merge-keep', 'person-merge-picker', 'person-merge-other',
    'person-merge-delete-info', 'person-merge-field-conflicts', 'person-merge-partnership-list',
    'share-welcome-title', 'share-welcome-counts', 'share-reply-title',
    'share-reply-intro', 'share-packet-title', 'share-packet-intro', 'share-packet-body',
];

/** Template children of #tree-canvas the export keeps (emptied through their own entries above). */
const CANVAS_KEPT_CHILD_IDS: readonly string[] = ['tree-lines', 'gen-labels'];

/** Minimal element surface used by the export sanitizer (keeps it testable without a DOM). */
interface SanitizableElement {
    readonly id: string;
    readonly children: ArrayLike<SanitizableElement>;
    readonly childNodes?: ArrayLike<{ readonly nodeType: number; remove(): void }>;
    remove(): void;
    replaceChildren(): void;
}

/**
 * Empty every runtime-filled container in an export clone. The tree canvas
 * keeps its (emptied) #tree-lines SVG and #gen-labels layer, which the app
 * looks up by id. Exported for tests.
 */
export function sanitizeExportClone(root: { querySelector(selector: string): unknown }): void {
    for (const id of EXPORT_DYNAMIC_CONTAINER_IDS) {
        const el = root.querySelector('#' + id) as SanitizableElement | null;
        if (!el) continue;
        if (id === 'tree-canvas') {
            Array.from(el.children).forEach(c => { if (!CANVAS_KEPT_CHILD_IDS.includes(c.id)) c.remove(); });
            // The place kept for the cards of a tree still being drawn (renderer.ts drawCardsInParts)
            Array.from(el.childNodes ?? []).forEach(n => { if (n.nodeType === 8) n.remove(); });
        } else {
            el.replaceChildren();
        }
    }
}

/**
 * Drop embedded-data scripts from a document clone. DOM-based removal, NOT a
 * regex over the HTML: the bundle's own code contains the literal
 * '<script>window.STROM_EMBEDDED_DATA =' inside a template string, and a regex
 * sweep would eat the rest of the bundle.
 */
function stripEmbeddedDataScripts(root: HTMLElement): void {
    root.querySelectorAll('script').forEach(s => {
        const t = s.textContent?.trimStart() ?? '';
        if (t.startsWith('window.STROM_EMBEDDED_')) s.remove();
    });
}

/**
 * The page as parsed, before any rendering. The bundle script is the last
 * element of <body>, so at module evaluation the whole template is in the DOM
 * but nothing has been rendered yet. Embedded data is stripped right away so
 * the snapshot does not keep a second copy of a large tree in memory.
 */
let pristineTemplate: HTMLElement | null = null;
if (typeof document !== 'undefined' && document.documentElement) {
    pristineTemplate = document.documentElement.cloneNode(true) as HTMLElement;
    stripEmbeddedDataScripts(pristineTemplate);
}

/**
 * Serialize a value for embedding inside an inline <script>. '<' is escaped
 * so no string value can close the script element ('</script>') or open a
 * comment/CDATA; U+2028/U+2029 are escaped for pre-ES2019 parsers. The output
 * is still valid JSON, so readers can JSON.parse it unchanged.
 */
export function jsonForScript(value: unknown): string {
    return scriptSafeJson(JSON.stringify(value));
}

/**
 * A share baseline of the data a saved app carries (share-baselines.ts),
 * taken now and saved when the returned function is called — once the file
 * is written, so the two never hold the images at once (spec 135 D10c: the
 * export does not expand the tree; the baseline keeps its images whole, as
 * before, its JSON read from the pool a few images at a time). `spool`:
 * that JSON written to its file (a large tree, spool.ts), let go of once saved.
 */
function exportBaseline(treeId: TreeId, exportId: string, data: StromData, spool?: Spool | null, privacy?: PrivacyMode, about: Pick<BaselineDetails, 'kind' | 'person'> = { kind: 'share' }): () => void {
    const kept: StromData | string = countPoolRefs(data) > 0 ? poolRefSnapshot(data) : JSON.stringify(data);
    return () => {
        void (async () => {
            const { saveBaselineJson } = await import('./share-baselines.js');
            // With its images read from the pool as a Blob: a tree whose images weigh gigabytes is never one text (1127).
            const json = typeof kept === 'string' ? kept : (await jsonFileWithImages(kept, { spool })).blob;
            try {
                await saveBaselineJson(treeId, exportId, json, Date.now(), { privacy, ...about });
            } finally {
                if (typeof json !== 'string') await spool?.drop(json);
            }
        })().catch(() => {});
    };
}

/**
 * The envelope's reliability of a file whose facts keep it (spec 167 §4): whether the author's tree is a
 * research's (its marks read from the research's origin); a file shown now without a tree of its own (a
 * shared file sent on) keeps what it came with. The gift writes it the same way.
 */
export function reliabilityEnvelope(treeId: TreeId | null | undefined): EmbeddedReliability {
    if (!treeId) {
        // A gift's app sent on keeps the living it protects without a mark (spec 167 §4).
        const shielded = DataManager.getEmbeddedEnvelope()?.reliability?.shielded;
        return { researchTree: DataManager.fileReliability()?.researchTree ?? false, ...(shielded?.length ? { shielded: [...shielded] } : {}) };
    }
    return { researchTree: TreeManager.canSendToResearch(treeId) && !!TreeManager.getTreeMetadata(treeId)?.research?.id };
}

/** The envelope's part for an output's content: the reliability, when the content keeps it (Export › HTML). */
function reliabilityPart(content: boolean | ContentOptions, treeId: TreeId | null | undefined): { reliability?: EmbeddedReliability } {
    return typeof content === 'object' && content.reliability === true ? { reliability: reliabilityEnvelope(treeId) } : {};
}

/**
 * The envelope's part for the photo on the card (spec 176 K2.3): the saved HTML tree draws its cards as the
 * author's app does (shown or not, size, shape, place), when the author chose one; the reader's own choice wins.
 */
export function cardPhotoPart(): { cardPhoto?: CardPhoto } {
    return SettingsManager.hasCardPhoto() ? { cardPhoto: SettingsManager.getCardPhoto() } : {};
}

/**
 * Insert a script before </head>. The function form of replace() is required:
 * a string replacement would interpret "$'", "$&" etc. inside user data.
 */
export function injectBeforeHeadEnd(html: string, script: string): string {
    return html.replace('</head>', () => `${script}\n</head>`);
}

/** Collaboration fields carried into the export envelope ("send to a relative"). */
export interface ShareOptions {
    senderMessage?: string;
    senderName?: string;
    replyToExportId?: string;
    /** The file opens in View mode (spec 153 §7) unless Export → HTML's switch is off (false): then ready to edit. */
    viewMode?: boolean;
    /** A share with a relative (the Share dialog): a house's location hidden by hand stays home (applyOutputPrivacy `shared`). */
    shared?: boolean;
    /** A cut's whole tree (applyOutputPrivacy `whole`): its research texts name no living person outside the cut either. */
    whole?: StromData;
    /** People who go whole whatever the protection (spec 179 K1.2): those a relative added to the share being answered. */
    keepFull?: PersonId[];
    /** A whole file sent back: the protected houses changed here that the protection left out (spec 179 K5.2). */
    heldBack?: EmbeddedDataEnvelope['heldBack'];
    /**
     * The photos of a share (spec 179 §4): smaller (image files over 1600 px as a smaller JPEG), whole, or
     * none (Export's "without photos"). Missing: whole. The owner's tree keeps its own; the share's baseline
     * is the data as they went.
     */
    photos?: SharePhotos;
    /** The houses' portraits for private use (spec 145 T15): false only their link (the share's "Also private pictures" off). */
    privatePictures?: boolean;
}

/** AppExporter.appBytes, once measured. */
let appBytesKnown: number | null = null;

class AppExporterClass {
    /**
     * Check if we're running from a built version (strom.html with inlined JS)
     * vs dev server (index.html with external bundle.js)
     */
    private isBuiltVersion(): boolean {
        // Check if script is inlined (no external bundle.js reference)
        const scripts = document.querySelectorAll('script[src="dist/bundle.js"]');
        return scripts.length === 0;
    }

    /** The app's own bytes in a saved file (its page without data), measured once (spec 179 §4, the share's size line). */
    appBytes(): number {
        appBytesKnown ??= new Blob([this.getExportHtml()]).size;
        return appBytesKnown;
    }

    /**
     * Get clean HTML for export (only works from built version).
     * When exporting FROM an embedded copy (a relative re-shares the file),
     * the page snapshot already contains the ORIGINAL embedded-data script —
     * strip it, otherwise the file carries two envelopes and importers that
     * read the first one get stale data.
     */
    private getExportHtml(): string {
        // Start from the page as it was BEFORE anything rendered (captured at
        // bundle load); the live DOM carries the on-screen tree, open dialogs
        // and view contents of whatever tree is displayed, which must never
        // leak into an export of another (privacy-filtered, encrypted) tree.
        const clone = (pristineTemplate ?? document.documentElement).cloneNode(true) as HTMLElement;
        stripEmbeddedDataScripts(clone);
        sanitizeExportClone(clone);
        return cleanDynamicState(clone.outerHTML);
    }

    /**
     * Export the app with specific or current tree data embedded
     * The exported HTML will work standalone without any server
     * @param treeId Optional tree ID to export (defaults to active tree)
     * @param password Optional password to encrypt the exported data
     */
    async exportApp(treeId?: TreeId, password?: string | null, privacyMode: PrivacyMode = 'full', content: boolean | ContentOptions = false, share?: ShareOptions): Promise<void> {
        // Export only works from built version (strom.html)
        if (!this.isBuiltVersion()) {
            getUI().showAlert(strings.export.devModeNotSupported, 'warning');
            return;
        }

        try {
            // Determine which tree to export
            const targetTreeId = treeId || getUI().getExportTargetTreeId() || TreeManager.getActiveTreeId();
            if (!targetTreeId) {
                getUI().showAlert(strings.export.failed, 'error');
                return;
            }

            // Get clean HTML (with inline JavaScript)
            const html = this.getExportHtml();

            // Get data for the specified tree (privacy filter applied to a copy); its pooled images
            // stay references until the file is written (image-stream.ts).
            const rawData = await storedTreeWithRefs(targetTreeId);
            if (!rawData) {
                getUI().showAlert(strings.export.failed, 'error');
                return;
            }
            // A saved file carries no lists of houses and files (spec 191 P3); a backup (JSON) does.
            let data = await protectInParts(() => DataManager.getContentRevision(), rawData, privacyMode, share?.shared ? 'share' : 'html',
                { withoutItemLists: true, ...(share?.keepFull?.length ? { keepFull: new Set(share.keepFull) } : {}) });
            data = await runInParts(applyContentOptionsSteps(data, shareContent(content, share?.photos)));
            // Who gets the file has no research: no mark of an image held in it (B094).
            if (share?.shared) applyOutputImages(data);
            if (share?.privatePictures === false) applyPrivatePictures(data, false);
            // Smaller photos after the protection (a protected photo is never shrunk), before the file and its baseline.
            if (share?.photos) data = await shrinkMediaForShare(data, share.photos);

            // Get tree metadata
            const treeMetadata = TreeManager.getTreeMetadata(targetTreeId);
            const treeName = treeMetadata?.name || 'Family Tree';

            // Generate export ID
            const exportId = generateExportId();

            // Prepare data for embedding (optionally encrypted: sealed whole, its images expanded)
            let embedDataContent: StromData | EncryptedData = data;
            if (password) {
                embedDataContent = await encrypt(JSON.stringify(await expandedData(data)), password);
            }

            // Create envelope with metadata
            const envelope: EmbeddedDataEnvelope = {
                exportId,
                exportedAt: new Date().toISOString(),
                appVersion: APP_VERSION,
                treeName,
                data: embedDataContent,
                ...(share?.senderMessage ? { senderMessage: share.senderMessage } : {}),
                ...(share?.senderName ? { senderName: share.senderName } : {}),
                ...(share?.replyToExportId ? { replyToExportId: share.replyToExportId } : {}),
                viewMode: share?.viewMode !== false,
                ...(share?.heldBack?.length ? { heldBack: share.heldBack } : {}),
                // The protection it was written with: a reply of changes keeps it (spec 151 §3).
                privacy: privacyMode,
                // How names show here: the file's tree shows them so (spec 166 C23).
                names: nameDisplayOfTree(targetTreeId),
                // Each fact's mark goes with the file (spec 167 §4).
                ...reliabilityPart(content, targetTreeId),
                ...cardPhotoPart(),
            };

            // Track last export ID in the source tree, and keep a local baseline
            // of exactly what was shared so a change packet can be reconstructed.
            TreeManager.setLastExportId(targetTreeId, exportId);
            const baseline = exportBaseline(targetTreeId, exportId, data, null, privacyMode);

            // The embedded data script inserted before </head>, its images read as the file is written.
            const file = await htmlFileWithImages(html, envelope, (e) => `<script>window.STROM_EMBEDDED_DATA = ${jsonForScript(e)};<\/script>`);

            // Get tree name for filename
            const filename = `strom-${safeFileName(treeName, 'family-tree')}.html`;

            // Download
            this.downloadHtml(file.blob, filename);
            if (privacyMode === 'full') TreeManager.noteFileCopy([targetTreeId], { [targetTreeId]: data });
            baseline();
        } catch (error) {
            console.error('Export failed:', error);
            getUI().showAlert(strings.export.failed, 'error');
        }
    }

    /**
     * Export all trees as a single standalone HTML app
     * @param password Optional password to encrypt the exported data
     * @param includeAuditLog Whether to include audit logs for all trees
     * @param viewMode The file opens in View mode; false: ready to edit
     */
    async exportAllAsApp(password?: string | null, includeAuditLog = false, privacyMode: PrivacyMode = 'full', content: boolean | ContentOptions = false, viewMode = true): Promise<void> {
        // Export only works from built version (strom.html)
        if (!this.isBuiltVersion()) {
            getUI().showAlert(strings.export.devModeNotSupported, 'warning');
            return;
        }

        try {
            // Get clean HTML (with inline JavaScript)
            const html = this.getExportHtml();

            // Collect all trees data (privacy filter applied to each copy)
            const trees = TreeManager.getTrees();
            const allTreesData: Record<string, { name: string; data: StromData; isHidden?: boolean }> = {};

            for (const tree of trees) {
                const data = await storedTreeWithRefs(tree.id);
                if (data) {
                    let treeExport = await protectInParts(() => DataManager.getContentRevision(), data, privacyMode, 'html', { withoutItemLists: true });
                    treeExport = await runInParts(applyContentOptionsSteps(treeExport, content));
                    allTreesData[tree.id] = {
                        name: tree.name,
                        data: treeExport,
                        // Include isHidden flag if set
                        ...(tree.isHidden ? { isHidden: true } : {})
                    };
                }
            }

            // Use active tree as the primary embedded data
            const activeTreeId = TreeManager.getActiveTreeId();
            const rawActiveData = activeTreeId ? await storedTreeWithRefs(activeTreeId) : null;
            let activeData = rawActiveData ? await protectInParts(() => DataManager.getContentRevision(), rawActiveData, privacyMode, 'html', { withoutItemLists: true }) : null;
            if (activeData) {
                activeData = await runInParts(applyContentOptionsSteps(activeData, content));
            }
            const activeTreeMeta = activeTreeId ? TreeManager.getTreeMetadata(activeTreeId) : null;

            // Generate export ID for the main tree
            const exportId = generateExportId();

            // Prepare data for embedding (optionally encrypted)
            let embedActiveDataContent: StromData | EncryptedData | null = activeData;
            let embedAllTrees: Record<string, { name: string; data: StromData; isHidden?: boolean }> | EncryptedData = allTreesData;

            // Under a password every tree is sealed whole (its images expanded).
            if (password) {
                if (activeData) {
                    embedActiveDataContent = await encrypt(JSON.stringify(await expandedData(activeData)), password);
                }
                embedAllTrees = await encrypt(JSON.stringify(await expandedData(allTreesData)), password);
            }

            // Create envelope for the active tree
            const envelope: EmbeddedDataEnvelope | null = activeData ? {
                exportId,
                exportedAt: new Date().toISOString(),
                appVersion: APP_VERSION,
                treeName: activeTreeMeta?.name || 'All Trees',
                data: embedActiveDataContent!,
                viewMode,
                names: nameDisplayOfTree(activeTreeId),
                ...reliabilityPart(content, activeTreeId),
                ...cardPhotoPart(),
                ...(includeAuditLog && activeTreeId ? await (async () => {
                    const log = await AuditLogManager.exportForTree(activeTreeId);
                    return log ? { auditLog: log } : {};
                })() : {})
            } : null;

            // Embedded data script (with active tree data as envelope) inserted before </head>,
            // the images read as the file is written.
            const file = await htmlFileWithImages(html, { envelope, embedAllTrees }, (v) =>
                `<script>window.STROM_EMBEDDED_DATA = ${jsonForScript(v.envelope)};window.STROM_ALL_TREES = ${jsonForScript(v.embedAllTrees)};<\/script>`);

            // Download with "all-trees" filename
            this.downloadHtml(file.blob, 'strom-all-trees.html');
            if (privacyMode === 'full') {
                TreeManager.noteFileCopy(Object.keys(allTreesData) as TreeId[],
                    Object.fromEntries(Object.entries(allTreesData).map(([id, t]) => [id, t.data])));
                // A full backup of every tree: the "Export all" reminder rests.
                noteExportAll();
            }
        } catch (error) {
            console.error('Export all failed:', error);
            getUI().showAlert(strings.export.failed, 'error');
        }
    }

    /**
     * Export focused (visible) data as standalone HTML app
     * Used by UI for "Export Focus as App" feature
     * @param focusedData The focused/visible data to export
     * @param filename The filename for the export
     * @param password Optional password to encrypt the exported data
     */
    async exportFocusAsApp(focusedData: StromData, filename: string, password?: string | null, privacyMode: PrivacyMode = 'full', content: boolean | ContentOptions = false, share?: ShareOptions & { treeName?: string; trackTreeId?: TreeId }): Promise<void> {
        // Export only works from built version (strom.html)
        if (!this.isBuiltVersion()) {
            getUI().showAlert(strings.export.devModeNotSupported, 'warning');
            return;
        }

        try {
            // Get clean HTML (with inline JavaScript)
            const html = this.getExportHtml();

            // Generate export ID for focused export
            const exportId = generateExportId();

            // Prepare data for embedding (privacy filter, then optional encryption: sealed whole);
            // the pooled images stay references until the file is written.
            let filteredData = await protectInParts(() => DataManager.getContentRevision(), focusedData, privacyMode, share?.shared ? 'share' : 'html',
                { withoutItemLists: true, ...(share?.whole ? { whole: share.whole } : {}) });
            filteredData = await runInParts(applyContentOptionsSteps(filteredData, shareContent(content, share?.photos)));
            if (share?.shared) applyOutputImages(filteredData);
            if (share?.privatePictures === false) applyPrivatePictures(filteredData, false);
            if (share?.photos) filteredData = await shrinkMediaForShare(filteredData, share.photos);
            let embedDataContent: StromData | EncryptedData = filteredData;
            if (password) {
                embedDataContent = await encrypt(JSON.stringify(await expandedData(filteredData)), password);
            }

            // Create envelope with metadata
            const envelope: EmbeddedDataEnvelope = {
                exportId,
                exportedAt: new Date().toISOString(),
                appVersion: APP_VERSION,
                treeName: share?.treeName || 'Focused Export',
                data: embedDataContent,
                names: nameDisplayOfTree(share?.trackTreeId ?? null),
                ...(share?.senderMessage ? { senderMessage: share.senderMessage } : {}),
                ...(share?.senderName ? { senderName: share.senderName } : {}),
                ...(share?.replyToExportId ? { replyToExportId: share.replyToExportId } : {}),
                viewMode: share?.viewMode !== false,
                // The protection it was written with: a reply of changes keeps it (spec 151 §3).
                privacy: privacyMode,
                ...reliabilityPart(content, share?.trackTreeId ?? DataManager.getCurrentTreeId()),
                ...cardPhotoPart(),
            };

            // A shared branch must be traceable for the reply flow — track the
            // export id on the source tree like the full-tree export does, and
            // keep the shared (filtered) branch as a baseline so a "changes
            // only" reply from the recipient can be reconstructed here.
            let baseline: (() => void) | null = null;
            if (share?.trackTreeId) {
                TreeManager.setLastExportId(share.trackTreeId, exportId);
                baseline = exportBaseline(share.trackTreeId, exportId, filteredData, null, privacyMode);
            }

            // Embedded data script with focused data inserted before </head>, the images read as the file is written.
            const file = await htmlFileWithImages(html, envelope, (e) => `<script>window.STROM_EMBEDDED_DATA = ${jsonForScript(e)};<\/script>`);

            // Download
            this.downloadHtml(file.blob, filename);
            baseline?.();
        } catch (error) {
            console.error('Export focus as app failed:', error);
            getUI().showAlert(strings.export.failed, 'error');
        }
    }

    /**
     * The app with `data` embedded as a Blob, not downloaded (spec 093 §5, the
     * gift package): as exportFocusAsApp with a sender and a message (the
     * welcome on opening), but `data` is taken as it is — the package has
     * protected it already (D4), so no privacy mode or content choice runs
     * here. Opens on `data.defaultPersonId`. `trackTreeId` keeps the export id
     * and the baseline on the source tree (a reply can be read back). Throws
     * outside the built app (the dev server has no inlined bundle).
     * `spool`: the file written there (a large tree's, spool.ts). `reliability`: the
     * facts' marks go with the file (spec 167 §4, the envelope's `reliability`).
     */
    async buildFocusAppBlob(data: StromData, opts: { treeName: string; senderName?: string; senderMessage?: string; trackTreeId?: TreeId; keepBaseline?: boolean; view?: EmbeddedDataEnvelope['view']; cardPhoto?: CardPhoto; spool?: Spool | null; reliability?: EmbeddedReliability; giftAlerts?: EmbeddedDataEnvelope['giftAlerts']; giftResearch?: EmbeddedDataEnvelope['giftResearch']; giftStart?: string }): Promise<Blob> {
        if (!this.isBuiltVersion()) throw new Error(strings.export.devModeNotSupported);
        const html = this.getExportHtml();
        const exportId = generateExportId();
        const envelope: EmbeddedDataEnvelope = {
            exportId,
            exportedAt: new Date().toISOString(),
            appVersion: APP_VERSION,
            treeName: opts.treeName || 'Family Tree',
            data,
            names: nameDisplayOfTree(opts.trackTreeId ?? null),
            ...(opts.senderMessage ? { senderMessage: opts.senderMessage } : {}),
            ...(opts.senderName ? { senderName: opts.senderName } : {}),
            ...(opts.view ? { view: opts.view } : {}),
            // The photo on the card of the package's own card settings (1221 E551).
            ...(opts.cardPhoto ? { cardPhoto: opts.cardPhoto } : {}),
            // Each fact's mark goes with the gift's app (spec 167 §4, the package's "Fact reliability").
            ...(opts.reliability ? { reliability: opts.reliability } : {}),
            // The highlighted people's relation to the recipient (spec 189 V3).
            ...(opts.giftAlerts?.relations.length ? { giftAlerts: opts.giftAlerts } : {}),
            // The research's results of the houses and the history during a life (1220): the file has no research.
            ...(opts.giftResearch && Object.keys(opts.giftResearch).length ? { giftResearch: opts.giftResearch } : {}),
            // The package's start page beside the app (1221 §3): the recipient's start links it when run from the folder.
            ...(opts.giftStart ? { giftStart: opts.giftStart } : {}),
            // A gift's app always opens in View mode (spec 153 §7, K2.1).
            viewMode: true,
            // Every ancestor shown at each opening (1220).
            gift: true,
            // The yearly anniversaries of deaths as the author's app shows them, until the reader chooses.
            anniversaries: { deaths: SettingsManager.isDeathAnniversariesEnabled() },
        };
        let baseline: (() => void) | null = null;
        if (opts.trackTreeId) {
            TreeManager.setLastExportId(opts.trackTreeId, exportId);
            // Without it a reply still finds its tree; it only cannot be compared with what was given.
            if (opts.keepBaseline !== false) baseline = exportBaseline(opts.trackTreeId, exportId, data, opts.spool, undefined, { kind: 'gift', person: data.defaultPersonId ?? undefined });
        }
        const file = await htmlFileWithImages(html, envelope, (e) => `<script>window.STROM_EMBEDDED_DATA = ${jsonForScript(e)};<\/script>`, opts.spool);
        baseline?.();
        return file.blob;
    }

    /**
     * Helper to download HTML content as a file
     */
    private downloadHtml(html: string | Blob, filename: string): void {
        const blob = typeof html === 'string' ? new Blob([html], { type: 'text/html' }) : html;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        URL.revokeObjectURL(a.href);

        // Mark as exported for embedded mode unsaved changes tracking
        getUI().markExported();
    }
}

export const AppExporter = new AppExporterClass();
