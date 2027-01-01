/**
 * misc UI methods. Extracted from the original UIClass;
 * see src/ui/module.ts for the composition pattern.
 */

import { cardsWaiting } from '../card-drawing.js';
import { canvasBusy } from './canvas-busy.js';
import { busyButtonHtml } from './busy.js';
import { refreshWindowControls } from '../windows/window-open.js';
import { SLIDESHOW_DIALOG_ID } from './slideshow-dialog.js';
import { initDialogFocus } from './dialog-focus.js';
import { renderMergeRulesSetting } from './merge-rules-settings.js';
import { initClosedPopups } from './closed-popups.js';
import { initSheetSlide } from './sheet-slide.js';
import { initKeyboardAccess } from './keyboard-access.js';
import { startAboutCoffee, stopAboutCoffee } from './about-coffee-anim.js';
import { syncTreeLegendLift } from './legend-lift.js';
import { syncBranchLegend, syncBranchMarkerSetting } from './branch-marker-ui.js';
import { DataManager, auditPersonName } from '../data.js';
import { announcedResearchLinks, researchLinksEnabled, setResearchLinksEnabled } from '../research-device.js';
import { TreeManager } from '../tree-manager.js';
import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import { TreePreview, TreeCompare } from '../tree-preview.js';
import {
    Person,
    PersonId,
    PartnershipId,
    PartnershipStatus,
    Gender,
    RelationType,
    RelationContext,
    StromData,
    TreeId,
    LastFocusedMarker
} from '../types.js';
import { circlePerson } from '../anniversaries.js';
import { LAST_FOCUSED } from '../model-values.js';
import type { ScreenshotOs } from '../house-page.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { CARD_STATUS_CLASSES } from '../reliability.js';
import { cardStatusLegendLabel, statusMarkHtml } from './fact-status.js';
import { storyFoldHtml } from '../card-signals.js';
import { aboutUsersGroupLink, aboutChangelogLink, changelogIsBeta, aboutAuthorXLink, shareStrom, shareStromUrl, isDesktopAppWindow, learnGuideUrl } from '../about-links.js';
import { parseGedcom, convertToStrom, GedcomConversionResult } from '../ged-parser.js';
import {
    validateJsonImport,
    ValidationResult,
    MergerUI,
    getCurrentMergeInfo,
    listMergeSessionsInfo,
    deleteMergeSession,
    renameMergeSession
} from '../merge/index.js';
import { PersonPicker } from '../person-picker.js';
import { AppExporter } from '../export.js';
import { SettingsManager } from '../settings.js';
import { ThemeMode, LanguageSetting, AppMode, AuditLog, ViewMode, SurnameDisplay } from '../types.js';
import { STANDALONE_VIEWS } from '../model-values.js';
import { APP_VERSION } from '../version.js';
import { CryptoSession, isEncrypted, encrypt, decrypt, EncryptedData } from '../crypto.js';
import { validateTreeData, ValidationResult as TreeValidationResult, ValidationIssue } from '../validation.js';
import * as CrossTree from '../cross-tree.js';
import { AuditLogManager } from '../audit-log.js';
import { uiModule } from './module.js';
import { yearOf } from '../dates.js';
import { twoFiguresSvg } from '../icons.js';
import { shownNameOrEmpty, nameHtml, surnameDisplay, titlesShown } from '../person-name.js';
import { forgetCardTypeCopy } from './card-fields-ui.js';
import { showToast as showToastNow, putToast as putToastNow, showProgressToast as showProgressToastNow, type ToastOptions, type ToastHandle, type LongOpts, type ProgressStep, type ProgressToastHandle } from './toast.js';
import { helpMark, setHelpMarkTopic } from './help-mark.js';
import { HELP_TOPICS, type HelpTopic } from '../help/topics.js';
import { openHelp } from './help-ui.js';
import { fanStylePreviewSvg } from '../fan-look.js';
import { FAN_STYLES } from '../fan-colors.js';
import { syncControlBlock } from './minimap.js';
import { addLender, cancelWaiting, removeLender, watchToasts, whenFree } from '../toast-slot.js';
import { defaultFocusKey, focusDefaultPerson, isDefaultFocusContext, updateDefaultFocusButtons } from './default-focus.js';
import { syncMergeHold } from '../merge/research-hold.js';
import { inDeviceMode } from './device-mode-ui.js';
import { guardEdit } from './browse-mode-ui.js';



/** Dialog backdrops: a click on one closes its dialog (their own handlers, the info dialogs' below). */
const BACKDROP = '.modal-overlay, .bottom-sheet-overlay';

/** The sample name under Settings > Surname display (no titles shown). */
const SURNAME_SAMPLE = { firstName: 'Marie', lastName: 'Dvořáková', marriedSurname: 'Nováková' };

/** A second button for the undo pill still waiting for its turn (addUndoToastAction). */
let pendingUndoAction: { label: string; run: () => void } | null = null;
/** "Show" for the undo pill still waiting for its turn (addUndoToastLead, spec 178 §12). */
let pendingUndoLead: { label: string; run: () => void } | null = null;
/** The latest undo pill's buttons that ride along (its lender's parts). */
let undoToastParts: HTMLElement[] | null = null;

/**
 * The system whose steps of a street snapshot are shown (spec 145 T28 §6), only one: a touch screen ('touch': a
 * screenshot, then Paste snapshot…), else by the platform as isMacPlatform reads it ('mac', 'win', 'other').
 * `env` for tests (default: this browser).
 */
export function screenshotOs(env?: { coarse: boolean; platform: string }): ScreenshotOs {
    const nav = typeof navigator === 'undefined' ? null : navigator as Navigator & { userAgentData?: { platform?: string } };
    const coarse = env ? env.coarse : typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    if (coarse) return 'touch';
    const plat = env ? env.platform : nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || '';
    if (/mac/i.test(plat)) return 'mac';
    if (/win/i.test(plat)) return 'win';
    return 'other';
}

export const miscMethods = uiModule({
    // ---- ABOUT DIALOG ----
    showAboutDialog(): void {
        const modal = document.getElementById('about-modal');
        if (!modal) return;

        // Set version (from package.json via APP_VERSION)
        const versionEl = document.getElementById('about-version');
        if (versionEl) {
            versionEl.textContent = APP_VERSION;
        }

        // What's new: the same dialog as after an update (its "All changes"
        // leads on to GitHub). A version without notes in the UI language:
        // the changelog in that language at this version's section, on the
        // beta branch for a beta build (see about-links.ts).
        const changelogEl = modal.querySelector<HTMLAnchorElement>('#about-changelog');
        if (changelogEl) {
            const changelog = aboutChangelogLink(getCurrentLanguage(), APP_VERSION,
                changelogIsBeta(location.hostname, APP_VERSION));
            changelogEl.href = changelog.href;
            changelogEl.target = changelog.target;
            changelogEl.rel = changelog.rel;
            const inApp = this.hasAppReleaseNotes();
            changelogEl.textContent = inApp ? strings.releaseNotes.title : changelog.label;
            changelogEl.dataset.opens = inApp ? 'dialog' : 'web';
            if (inApp) changelogEl.setAttribute('aria-haspopup', 'dialog');
            else changelogEl.removeAttribute('aria-haspopup');
            changelogEl.onclick = inApp ? (e) => {
                e.preventDefault();
                this.showAboutWhatsNew();
            } : null;
        }

        // The author on X: a web page in a new tab, in every language.
        const authorXEl = modal.querySelector<HTMLAnchorElement>('#about-author-x');
        if (authorXEl) {
            const x = aboutAuthorXLink(getCurrentLanguage());
            authorXEl.href = x.href;
            authorXEl.target = x.target;
            authorXEl.rel = x.rel;
            authorXEl.textContent = x.label;
        }

        // The users' group: a row of its own under the source link, only in the
        // Czech UI; in other languages no element at all.
        const meta = modal.querySelector('.about-meta');
        meta?.querySelector('.about-users-group')?.remove();
        const group = aboutUsersGroupLink(getCurrentLanguage());
        if (meta && group) {
            const row = document.createElement('div');
            row.className = 'about-meta-row about-users-group';
            const link = document.createElement('a');
            link.href = group.href;
            link.target = group.target;
            link.rel = group.rel;
            link.textContent = group.label;
            row.appendChild(link);
            meta.appendChild(row);
        }
        // Strom Research known on this computer: its version and its "What's new".
        if (meta) this.fillAboutResearchRow(meta);
        // A standalone file: its separate storage and the way to stromapp.info (1220), in View mode too.
        const file = modal.querySelector<HTMLElement>('#about-file');
        if (file) {
            file.hidden = !document.body.classList.contains('embedded-mode');
            if (!file.hidden) this.updateGoOnlineLinks();
        }

        // Calculate and display stats
        this.updateAboutStats();

        modal.classList.add('active');
        // A small surprise on the coffee button, a moment after opening.
        startAboutCoffee();
    },

    updateAboutStats(): void {
        const persons = DataManager.getAllPersons();
        const partnerships = DataManager.getAllPartnerships();

        // Count persons (excluding placeholders)
        const realPersons = persons.filter(p => !p.isPlaceholder);
        const men = realPersons.filter(p => p.gender === 'male').length;
        const women = realPersons.filter(p => p.gender === 'female').length;
        const unknownSex = realPersons.filter(p => p.gender === 'unknown').length;

        // Count families (partnerships)
        const families = partnerships.length;

        // Calculate generations
        const generations = this.calculateMaxGenerations(persons);

        // Find oldest person (by birth year)
        const oldest = this.findOldestPerson(realPersons);

        // Get current tree name
        const activeTree = TreeManager.getActiveTreeMetadata();
        const treeName = activeTree?.name || '-';

        // Update tree name
        const treeNameEl = document.getElementById('stat-tree-name');
        if (treeNameEl) treeNameEl.textContent = treeName;

        // Update compact stats row for current tree
        const statsRow = document.getElementById('about-stats-row');
        if (statsRow) {
            const parts = [
                strings.about.stats.persons(realPersons.length),
                `${men}♂ ${women}♀`,
                ...(unknownSex > 0 ? [strings.about.stats.unknownSex(unknownSex)] : []),
                strings.about.stats.families(families),
                strings.about.stats.generations(generations)
            ];
            if (oldest !== '-') {
                parts.push(strings.about.stats.since(oldest));
            }
            statsRow.textContent = parts.join(' • ');
        }

        // Calculate and update aggregate stats across all trees
        this.updateAboutTotalStats();
    },

    /**
     * Calculate and display aggregate statistics across all trees
     */
    async updateAboutTotalStats(): Promise<void> {
        const trees = TreeManager.getTrees();
        const totalStatsRow = document.getElementById('about-stats-total-row');
        const totalStatsSection = document.getElementById('about-stats-total');

        // Hide total stats if only one tree
        if (totalStatsSection) {
            totalStatsSection.style.display = trees.length > 1 ? 'block' : 'none';
        }

        if (!totalStatsRow || trees.length <= 1) return;

        let totalPersons = 0;
        let totalMen = 0;
        let totalWomen = 0;
        let totalUnknown = 0;
        let totalFamilies = 0;

        for (const tree of trees) {
            const treeData = await TreeManager.getTreeData(tree.id);
            if (!treeData) continue;

            const persons = Object.values(treeData.persons).filter(p => !p.isPlaceholder);
            totalPersons += persons.length;
            totalMen += persons.filter(p => p.gender === 'male').length;
            totalWomen += persons.filter(p => p.gender === 'female').length;
            totalUnknown += persons.filter(p => p.gender === 'unknown').length;
            totalFamilies += Object.keys(treeData.partnerships).length;
        }

        const parts = [
            strings.about.stats.trees(trees.length),
            strings.about.stats.persons(totalPersons),
            `${totalMen}♂ ${totalWomen}♀`,
            ...(totalUnknown > 0 ? [strings.about.stats.unknownSex(totalUnknown)] : []),
            strings.about.stats.families(totalFamilies)
        ];

        totalStatsRow.textContent = parts.join(' • ');
    },

    calculateMaxGenerations(persons: import('../types.js').Person[]): number {
        if (persons.length === 0) return 0;

        // Find a root person (someone without parents)
        const roots = persons.filter(p => p.parentIds.length === 0 && !p.isPlaceholder);
        if (roots.length === 0) return 1;

        // BFS to find max depth
        let maxDepth = 0;
        const visited = new Set<PersonId>();

        const getDepth = (personId: PersonId, depth: number): number => {
            if (visited.has(personId)) return depth;
            visited.add(personId);

            const person = DataManager.getPerson(personId);
            if (!person) return depth;

            let maxChildDepth = depth;
            for (const childId of person.childIds) {
                const childDepth = getDepth(childId, depth + 1);
                maxChildDepth = Math.max(maxChildDepth, childDepth);
            }
            return maxChildDepth;
        };

        for (const root of roots) {
            const depth = getDepth(root.id, 1);
            maxDepth = Math.max(maxDepth, depth);
        }

        return maxDepth;
    },

    findOldestPerson(persons: import('../types.js').Person[]): string {
        let oldestYear = Infinity;
        let oldestName = '-';

        for (const person of persons) {
            if (person.birthDate) {
                const year = yearOf(person.birthDate) ?? 0;
                if (year && year < oldestYear) {
                    oldestYear = year;
                    oldestName = `${year}`;
                }
            }
        }

        return oldestName;
    },

    closeAboutDialog(): void {
        stopAboutCoffee();
        document.getElementById('about-modal')?.classList.remove('active');
    },

    /** About's "About this file" (1220): About closes, the standalone file's dialog opens. */
    showEmbeddedInfoFromAbout(): void {
        this.closeAboutDialog();
        this.showEmbeddedInfoDialog();
    },

    /**
     * "Share Strom" in About: the system share sheet with the website in the UI
     * language, or a copy of its address with a short notice. A cancelled sheet
     * shows nothing; where neither works, the notice carries the address. The
     * notice stands over the open dialog, clear of its Close button.
     */
    async shareStromFromAbout(): Promise<void> {
        const lang = getCurrentLanguage();
        const outcome = await shareStrom(lang, navigator, 'Strom', { appWindow: isDesktopAppWindow(window) });
        const opts = { kind: 'about-share', clearOf: '#about-modal.active .about-footer' };
        if (outcome === 'copied') this.showToast(strings.about.shareCopied, 3000, opts);
        else if (outcome === 'failed') this.showToast(shareStromUrl(lang), 10000, opts);
    },

    // ---- SETTINGS DIALOG ----
    /** Settings; `section` 'fan': scrolled to the fan's group (the Appearance panel's link, spec 118 §10). */
    showSettingsDialog(section?: 'fan' | 'privacy' | 'anniversaries'): void {
        const modal = document.getElementById('settings-modal');
        if (!modal) return;
        // A fresh opening (not a redraw while open, as on a language change): no
        // notice of a preset taken over as Custom is left from the last time.
        if (!modal.classList.contains('active')) forgetCardTypeCopy();
        // View mode for the open tree (spec 153 §8): its state and the tree's name.
        this.syncBrowseSettingRow();
        this.syncKeepPhotosRow();

        // Set current theme selection
        const currentTheme = SettingsManager.getTheme();
        const themeRadios = modal.querySelectorAll<HTMLInputElement>('input[name="theme"]');
        themeRadios.forEach(radio => {
            radio.checked = radio.value === currentTheme;
        });

        // Set current language selection
        const currentLanguage = SettingsManager.getLanguage();
        const languageRadios = modal.querySelectorAll<HTMLInputElement>('input[name="language"]');
        languageRadios.forEach(radio => {
            radio.checked = radio.value === currentLanguage;
        });

        // Set current encryption state (a switch not finished says so)
        this.updateEncryptionStatus();

        // Set current audit log state
        const auditLogToggle = document.getElementById('audit-log-toggle') as HTMLInputElement;
        const auditLogStatus = document.getElementById('audit-log-status');
        if (auditLogToggle) {
            auditLogToggle.checked = AuditLogManager.isEnabled();
        }
        if (auditLogStatus) {
            auditLogStatus.textContent = AuditLogManager.isEnabled()
                ? strings.auditLog.enabled
                : strings.auditLog.disabled;
        }

        const suggestToggle = document.getElementById('suggest-duplicates-toggle') as HTMLInputElement | null;
        if (suggestToggle) suggestToggle.checked = SettingsManager.isSuggestDuplicatesEnabled();

        const minimapToggle = document.getElementById('minimap-toggle') as HTMLInputElement | null;
        if (minimapToggle) minimapToggle.checked = SettingsManager.isMinimapEnabled();

        const genLabelsToggle = document.getElementById('gen-labels-toggle') as HTMLInputElement | null;
        if (genLabelsToggle) genLabelsToggle.checked = SettingsManager.isGenLabelsEnabled();

        const zoomControlsToggle = document.getElementById('zoom-controls-toggle') as HTMLInputElement | null;
        if (zoomControlsToggle) zoomControlsToggle.checked = SettingsManager.isZoomControlsEnabled();

        const otdToggle = document.getElementById('on-this-day-toggle') as HTMLInputElement | null;
        if (otdToggle) otdToggle.checked = SettingsManager.isOnThisDayEnabled();
        const deathAnnToggle = document.getElementById('death-anniversaries-toggle') as HTMLInputElement | null;
        if (deathAnnToggle) deathAnnToggle.checked = DataManager.showsDeathAnniversaries();
        this.syncAnniversariesRelatives();
        const otdAllToggle = document.getElementById('on-this-day-all-trees-toggle') as HTMLInputElement | null;
        if (otdAllToggle) otdAllToggle.checked = SettingsManager.isOnThisDayAllTrees();
        const whatsNewToggle = document.getElementById('whats-new-after-update-toggle') as HTMLInputElement | null;
        if (whatsNewToggle) whatsNewToggle.checked = SettingsManager.isWhatsNewAfterUpdateEnabled();
        const fileCopyToggle = document.getElementById('file-copy-reminders-toggle') as HTMLInputElement | null;
        if (fileCopyToggle) fileCopyToggle.checked = SettingsManager.isFileCopyRemindersEnabled();
        // Only where the research announced its links (computer, not phone).
        const researchRow = document.getElementById('research-links-row');
        if (researchRow) researchRow.hidden = announcedResearchLinks().length === 0 || window.matchMedia?.('(pointer: coarse)').matches === true;
        const researchToggle = document.getElementById('research-links-toggle') as HTMLInputElement | null;
        if (researchToggle) researchToggle.checked = researchLinksEnabled();
        // Originals waiting for the research (only while some wait).
        void this.renderOriginalsQueueRow();

        // The row of card types is drawn with "Show on card" (renderCardSignalSettings).
        this.renderCardSignalSettings();
        this.renderResearchEdgeSettings();
        const kekuleToggle = document.getElementById('fan-kekule-toggle') as HTMLInputElement | null;
        if (kekuleToggle) kekuleToggle.checked = SettingsManager.isFanKekuleEnabled();
        this.syncFanDefaultSetting();
        const titlesToggle = document.getElementById('show-titles-toggle') as HTMLInputElement | null;
        // As names show now: an open tree from someone else's file by its author's (spec 166 C23).
        if (titlesToggle) titlesToggle.checked = titlesShown();
        const relCardToggle = document.getElementById('reliability-card-toggle') as HTMLInputElement | null;
        if (relCardToggle) relCardToggle.checked = SettingsManager.isReliabilityCardEnabled();
        this.syncSurnameDisplaySetting();
        this.syncTreeSpacingSetting();
        // The previews draw with the tag's letters of the language (also before a tree is drawn).
        this.applyBranchMarkerAttrs();
        syncBranchMarkerSetting(SettingsManager.getBranchMarker(), SettingsManager.isBranchTintOn());
        const descFamiliesToggle = document.getElementById('descendants-families-default-toggle') as HTMLInputElement | null;
        if (descFamiliesToggle) descFamiliesToggle.checked = SettingsManager.isDescendantsFullFamiliesDefault();

        const familyButtonToggle = document.getElementById('family-button-toggle') as HTMLInputElement | null;
        if (familyButtonToggle) familyButtonToggle.checked = SettingsManager.isFamilyButtonEnabled();

        const branchLegendToggle = document.getElementById('branch-legend-toggle') as HTMLInputElement | null;
        if (branchLegendToggle) branchLegendToggle.checked = SettingsManager.isBranchLegendEnabled();

        const geocodingToggle = document.getElementById('geocoding-toggle') as HTMLInputElement | null;
        if (geocodingToggle) geocodingToggle.checked = SettingsManager.isGeocodingAllowed();

        const importImagesToggle = document.getElementById('import-images-toggle') as HTMLInputElement | null;
        if (importImagesToggle) importImagesToggle.checked = SettingsManager.isImportImages();
        const webPhotos = SettingsManager.getOutputWebPhotos();
        document.querySelectorAll<HTMLInputElement>('input[name="output-web-photos"]').forEach(r => { r.checked = r.value === webPhotos; });
        const houseLocation = SettingsManager.isOutputHouseLocation() ? 'show' : 'hide';
        document.querySelectorAll<HTMLInputElement>('input[name="output-house-location"]').forEach(r => { r.checked = r.value === houseLocation; });
        const outputReliability = document.getElementById('output-reliability-toggle') as HTMLInputElement | null;
        if (outputReliability) outputReliability.checked = SettingsManager.isOutputReliability();
        const outputPrivacy = SettingsManager.getOutputPrivacy();
        document.querySelectorAll<HTMLInputElement>('input[name="output-privacy"]').forEach(r => { r.checked = r.value === outputPrivacy; });
        // The help mark of the row (spec 151 §10): made once, named again in the language of the day.
        const privacyHead = document.querySelector<HTMLElement>('#output-privacy-setting .pv-h');
        const privacyMark = privacyHead?.querySelector<HTMLButtonElement>(':scope > .help-mark');
        if (privacyMark) setHelpMarkTopic(privacyMark, 'privacy');
        else privacyHead?.append(helpMark('privacy'));
        renderMergeRulesSetting();
        const advancedToggle = document.getElementById('advanced-fields-toggle') as HTMLInputElement | null;
        if (advancedToggle) advancedToggle.checked = SettingsManager.isAdvancedFields();

        this.syncSettingsDependents();
        this.renderHistorySettings(true);
        this.syncExperimentsGroup();
        this.renderResearchFollowSettings();
        this.renderResearchLiveSettings();
        modal.classList.add('active');
        this.fitSurnameDisplaySetting();
        if (section === 'fan') document.getElementById('settings-group-fan')?.scrollIntoView({ block: 'start' });
        // From the anniversaries' empty window (spec 078 K1.6): the option that hides them, focused.
        if (section === 'anniversaries') {
            const toggle = document.getElementById('anniversaries-relatives-toggle');
            toggle?.closest('.settings-row')?.scrollIntoView({ block: 'center' });
            toggle?.focus({ preventScroll: true });
        }
        // From the block of an output (spec 151 §1): the row of the protection of the living, its checked mode focused.
        if (section === 'privacy') {
            const row = document.getElementById('output-privacy-setting');
            row?.scrollIntoView({ block: 'center' });
            row?.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus({ preventScroll: true });
        }
    },

    /**
     * Settings › Fan (spec 118 §10): the default look's choices as the device
     * keeps them, each style's row with its small fan (drawn once).
     */
    syncFanDefaultSetting(): void {
        const look = TreeRenderer.getFanLookDefault();
        document.querySelectorAll<HTMLElement>('#settings-modal [data-fan-style-prev]').forEach(el => {
            const style = FAN_STYLES.find(s => s === el.dataset.fanStylePrev);
            if (style && !el.firstElementChild) el.innerHTML = fanStylePreviewSvg(style);
        });
        const check = (name: string, value: string) => document.querySelectorAll<HTMLInputElement>(`#settings-modal input[name="${name}"]`)
            .forEach(radio => { radio.checked = radio.value === value; });
        check('fan-default-style', look.style);
        check('fan-default-scope', look.rodScope);
        check('fan-default-content', look.content);
        const portraits = document.getElementById('fan-default-portraits') as HTMLInputElement | null;
        if (portraits) portraits.checked = look.portraits;
    },

    /** Experimental features: the group shows only while it has a row (none at the moment). */
    syncExperimentsGroup(): void {
        const group = document.getElementById('settings-experiments');
        if (group) group.hidden = !group.querySelector('.settings-group-body > *');
    },

    /** Surname display: the checked option and the name samples. */
    syncSurnameDisplaySetting(): void {
        const current = surnameDisplay();
        document.querySelectorAll<HTMLInputElement>('input[name="surname-display"]').forEach(radio => {
            radio.checked = radio.value === current;
        });
        document.querySelectorAll<HTMLElement>('[data-surname-sample]').forEach(el => {
            el.innerHTML = nameHtml(SURNAME_SAMPLE, { display: el.dataset.surnameSample as SurnameDisplay });
        });
        const shared = document.getElementById('surname-display-sample');
        if (shared) shared.innerHTML = nameHtml(SURNAME_SAMPLE, { display: current });
    },

    /**
     * Spacing (Settings > Person card): the checked option, and the hint
     * about the Compact card while another type is chosen (spec 069 §5; the
     * stylesheet shows it only on a small screen).
     */
    syncTreeSpacingSetting(): void {
        const current = SettingsManager.getTreeSpacing();
        document.querySelectorAll<HTMLInputElement>('input[name="tree-spacing"]').forEach(radio => {
            radio.checked = radio.value === current;
        });
        const hint = document.getElementById('tree-spacing-hint');
        if (hint) hint.hidden = SettingsManager.getCardDensity() === 'compact';
    },

    /**
     * The segment holds three labels side by side; where they do not fit
     * (German in the 480 px panel) the option shows as three radio rows, as on
     * a phone. Measured once the dialog is visible.
     */
    fitSurnameDisplaySetting(): void {
        const row = document.getElementById('surname-display-setting');
        if (!row) return;
        row.classList.remove('is-rows');
        const segment = row.querySelector<HTMLElement>('.surname-display-options');
        const tooWide = (!!segment && segment.scrollWidth > segment.clientWidth + 1)
            || [...row.querySelectorAll<HTMLElement>('.surname-opt-label')]
                .some(label => label.scrollWidth > label.clientWidth + 1);
        row.classList.toggle('is-rows', tooWide);
    },

    /**
     * Dependent settings rows only apply while their parent option is on:
     * "death anniversaries" and "from all trees" belong to "On this day". A
     * child keeps its stored value but is disabled while the parent is off.
     */
    syncSettingsDependents(): void {
        const parent = document.getElementById('on-this-day-toggle') as HTMLInputElement | null;
        if (!parent) return;
        for (const id of ['death-anniversaries-toggle', 'on-this-day-all-trees-toggle']) {
            const child = document.getElementById(id) as HTMLInputElement | null;
            if (!child) continue;
            child.disabled = !parent.checked;
            child.closest('.settings-row')?.classList.toggle('is-disabled', !parent.checked);
        }
    },

    /**
     * "Only relatives of the default person and their partners" (spec 078): as set; under it why it hides nothing
     * while the open tree has no default person to go by (K1.4). Not offered where no tree of this device is open.
     */
    syncAnniversariesRelatives(): void {
        const toggle = document.getElementById('anniversaries-relatives-toggle') as HTMLInputElement | null;
        const why = document.getElementById('anniversaries-relatives-why');
        const row = toggle?.closest<HTMLElement>('.settings-row');
        if (!toggle || !why || !row) return;
        row.style.display = DataManager.getCurrentTreeId() === null ? 'none' : '';
        toggle.checked = SettingsManager.isAnniversariesRelativesOnly();
        const who = circlePerson(DataManager.getData());
        const a = strings.anniversaries;
        why.textContent = !('none' in who) ? '' : who.none === 'missing' ? a.relativesMissing : a.relativesNotSet;
    },

    toggleResearchLinks(on: boolean): void {
        setResearchLinksEnabled(on);
    },

    closeSettingsDialog(): void {
        document.getElementById('settings-modal')?.classList.remove('active');
        forgetCardTypeCopy();
    },

    /** "About Strom" in the Settings footer: Settings close, About opens. */
    openAboutFromSettings(): void {
        this.closeSettingsDialog();
        this.showAboutDialog();
    },

    setTheme(theme: ThemeMode): void {
        SettingsManager.setTheme(theme);
    },

    // ==================== DISPLAY VIEW MODE (family / descendants) ====================

    setDisplayViewMode(mode: ViewMode): void {
        // A phone's Research screen (spec 094 §7): a view is the tree's, opened from the screen first.
        if (this.phoneResearchActive()) {
            void this.phoneOpenTree({ view: mode });
            return;
        }
        // The Research overview open without following closes with a switch, as by its ⤡.
        const from = TreeRenderer.getViewMode();
        if (mode === from) return;
        this.researchOverviewViewSwitched();
        // C5, §8: the view laid out anew under the canvas overlay ("Calculating the layout…" past 120 ms).
        // The mode is the new one at once; the overlay painted before the layout.
        void canvasBusy(ready => TreeRenderer.setViewMode(mode, ready), {
            stateFirst: true, label: mode === 'map' ? strings.busy.mapCalc : strings.busy.layout,
        }); // re-renders + calls updateViewModeUI
        // The bars, the classes of the view and what is fitted to them in the first frame, before the layout (1101).
        this.updateViewModeUI();
        if (from === 'fan' || from === 'table') {
            // The chrome of the view now; the followed research's card placed again for it (1101).
            document.body.dataset.viewMode = mode;
            this.placeLivePanel?.();
        }
    },

    exitDescendantsView(): void {
        this.setDisplayViewMode('family');
    },

    /** Sync the toolbar segment + descendants badge with the renderer's view mode. */
    updateViewModeUI(): void {
        // R3: runs on every render (tree switch, import, undo/redo, boot) — a
        // reliable beat to keep the toolbar Undo/Redo state honest.
        this.refreshUndoRedoToolbar();
        const mode = TreeRenderer.getViewMode();
        // Away from the Table view its rows kept in place after an edit are sorted again next time (§10.3).
        if (mode !== 'table') this.forgetTableOrder();
        // The window's selection choice (spec 098 §2): hidden on the timeline, the map and the table.
        this.syncSelectionPickerHost();
        // The pill's "Hide others" in the Fan only for a selection of ancestors (§11b).
        this.syncEvidencePillHide();
        // Mobile CSS hides the focus bar under the descendants badge.
        document.body.classList.toggle('descendants-view', mode === 'descendants');
        // Standalone views (map/timeline/fan) have their own top-left controls;
        // the tree focus chip does not apply there and must not overlap them.
        document.body.classList.toggle('standalone-view',
            mode === 'map' || mode === 'timeline' || mode === 'fan' || mode === 'table');
        // The map's bottom bars lift the toasts and offers (index.html).
        document.body.classList.toggle('map-view', mode === 'map');
        for (const m of ['family', 'descendants', 'timeline', 'fan', 'map', 'table']) {
            document.getElementById(`view-mode-${m}`)?.classList.toggle('active', mode === m);
        }
        // ⧉ and its menu ("this view", the Table tab's tooltip in the language now; spec 079 §1).
        refreshWindowControls();
        // Mobile bottom bar: three primary view tabs plus "More" (fan, map and
        // timeline live in the More sheet, so More lights up while one is active; spec 082 K1.1).
        // A phone's Research screen seen: its own tab is the one marked (spec 094 §1 point 3).
        const tree = !this.phoneResearchActive();
        document.getElementById('bb-view-family')?.classList.toggle('active', tree && mode === 'family');
        document.getElementById('bb-view-descendants')?.classList.toggle('active', tree && mode === 'descendants');
        document.getElementById('bb-view-table')?.classList.toggle('active', tree && mode === 'table');
        document.getElementById('bb-view-more')?.classList.toggle('active', tree && (mode === 'fan' || mode === 'map' || mode === 'timeline'));

        const badge = document.getElementById('descendants-badge');
        const text = document.getElementById('descendants-badge-text');
        if (mode === 'descendants') {
            const vm = strings.viewModeSwitch;
            const focusId = TreeRenderer.getFocusPersonId();
            const person = focusId ? DataManager.getPerson(focusId) : null;
            const name = person ? shownNameOrEmpty(person) : '';
            if (text) {
                // Fixed structure: faint prefix, serif name, faint person count.
                // Name/count via textContent so a person's name can never inject markup.
                text.innerHTML = `<span class="db-prefix"></span>`
                    + `<span class="descendants-badge-name"></span>`
                    + `<span class="descendants-badge-count"></span>`;
                (text.querySelector('.db-prefix') as HTMLElement).textContent = vm.badgeLabel;
                (text.querySelector('.descendants-badge-name') as HTMLElement).textContent = name;
                (text.querySelector('.descendants-badge-count') as HTMLElement).textContent =
                    vm.badgeCount(TreeRenderer.getDescendantCount());
            }
            const famToggle = document.getElementById('descendants-families-toggle');
            const isFull = TreeRenderer.isDescendantsFullFamilies();
            famToggle?.classList.toggle('active', isFull);
            if (famToggle) {
                // The label names the CURRENT state; the tooltip explains the
                // action the toggle would take. The second figure is dotted
                // (excluded) while only the blood line is shown.
                const state = isFull ? vm.fullFamilies : vm.bloodOnly;
                const iconEl = famToggle.querySelector('.descendants-seg-icon');
                if (iconEl) iconEl.innerHTML = twoFiguresSvg({ secondExcluded: !isFull });
                const fullLabel = famToggle.querySelector('.descendants-seg-full');
                const shortLabel = famToggle.querySelector('.descendants-seg-short');
                if (fullLabel) fullLabel.textContent = state.label;
                if (shortLabel) shortLabel.textContent = state.short;
                famToggle.setAttribute('title', state.hint);
                famToggle.setAttribute('aria-label', state.hint);
            }
            if (badge) badge.style.display = 'flex';
        } else if (badge) {
            badge.style.display = 'none';
        }

        // The floating zoom/pan controls act on the tree canvas — in the
        // timeline and fan views (own scroll containers) they do nothing, so
        // hide them. The user can also turn them off entirely in settings.
        const zoomControls = document.querySelector('.zoom-controls') as HTMLElement | null;
        const zoomHidden = STANDALONE_VIEWS.includes(mode) || !SettingsManager.isZoomControlsEnabled();
        if (zoomControls) zoomControls.style.display = zoomHidden ? 'none' : '';
        // No empty card left behind when nothing in the block shows.
        syncControlBlock({ zoom: !!zoomControls && !zoomHidden });

        // Toolbar "Add family" shortcut (opt-in setting).
        const familyBtn = document.getElementById('toolbar-family-btn');
        if (familyBtn) familyBtn.style.display = SettingsManager.isFamilyButtonEnabled() ? '' : 'none';

        // Legend pill: ONE setting governs the whole pill (the existing
        // branch-legend toggle) — gender rings and branch swatches share it.
        // A permanently visible gender legend next to a hidden branch legend
        // read as an inconsistency (user feedback); the rings explain
        // themselves after a first look anyway. Only when cards are actually
        // shown (family/descendants — not timeline, not fan).
        const cardsShown = mode === 'family' || mode === 'descendants';
        const treeLegend = document.getElementById('tree-legend');
        // The lineage part (spec 112 §3): the signs in the cards' shape, the lines'
        // names (numbered under R5, read from the canvas the cards were drawn on).
        const legend = document.getElementById('branch-legend');
        const branchShown = !!legend && cardsShown && SettingsManager.isBranchLegendEnabled()
            && syncBranchLegend(legend, SettingsManager.getBranchMarker(),
                !!document.getElementById('tree-canvas')?.classList.contains('branch-numbered'), SettingsManager.isBranchTintOn());
        if (legend) legend.style.display = branchShown ? 'flex' : 'none';
        if (treeLegend) {
            const hasPersons = DataManager.getAllPersons().length > 0;
            const shown = cardsShown && hasPersons && SettingsManager.isBranchLegendEnabled();
            treeLegend.style.display = shown ? 'flex' : 'none';
            treeLegend.classList.toggle('has-branch', branchShown);
            syncTreeLegendLift(treeLegend, shown);
        }
        this.updateTreeLegend();
    },

    /**
     * The legend's parts read from the cards drawn: a large tree that still
     * draws its cards in parts keeps the legend as it is, the end of the
     * drawing calls this again.
     */
    updateTreeLegend(): void {
        if (cardsWaiting()) return;
        const treeLegend = document.getElementById('tree-legend');
        // The ring of an unknown sex is explained only when such a person is in view.
        const unknownItem = document.getElementById('legend-unknown');
        if (unknownItem) {
            unknownItem.style.display = document.querySelector('#tree-canvas .person-card.unknown') ? '' : 'none';
        }
        if (treeLegend) {
            this.updateLegendMarks(treeLegend);
            this.syncTreeLegendFold(treeLegend);
        }
    },

    /**
     * The legend's part on the card marks (spec 066 P4 §5): only the marks the
     * cards drawn now show (each status mark, the story's two corners, what
     * waits, ⇄), then "What the marks mean" (the help, in the app).
     */
    updateLegendMarks(treeLegend: HTMLElement): void {
        let part = treeLegend.querySelector<HTMLElement>('#legend-marks');
        const has = (sel: string): boolean => !!document.querySelector(`#tree-canvas .person-card ${sel}`);
        const l = strings.card.legend;
        const rows: [string, string][] = [];
        // The kind of each row, for the folded legend's "new mark" dot (src/ui/tree-legend.ts).
        const kinds: string[] = [];
        for (const cls of CARD_STATUS_CLASSES) {
            if (has(`> .card-status-mark.${cls}`)) {
                rows.push([statusMarkHtml({ cls, source: 'evidence', facts: [] }, { className: 'card-status-mark--inline' }), cardStatusLegendLabel(cls)]);
                kinds.push(cls);
            }
        }
        if (has('> .card-story:not(.couple):not(.draft)')) { rows.push([storyFoldHtml({ kind: 'own', final: true }, true), l.storyOwn]); kinds.push('story-own'); }
        if (has('> .card-story:is(.couple, .draft)')) { rows.push([storyFoldHtml({ kind: 'couple', final: true }, true), l.storyOther]); kinds.push('story-other'); }
        if (has(':is(.card-signal, .card-signal-stack)')) { rows.push(['<span class="menu-signal-glyph" aria-hidden="true">≠</span>', l.action]); kinds.push('action'); }
        if (has('.cross-tree-badge')) { rows.push(['<span class="legend-cross" aria-hidden="true">⇄ 1</span>', l.cross]); kinds.push('cross'); }
        treeLegend.dataset.marks = kinds.join(' ');
        treeLegend.classList.toggle('has-marks', rows.length > 0);
        if (rows.length === 0) { part?.remove(); return; }
        if (!part) {
            part = document.createElement('div');
            part.id = 'legend-marks';
            part.className = 'legend-marks';
            treeLegend.appendChild(part);
        }
        const esc = (t: string): string => this.escapeHtml(t);
        const html = `<div class="legend-marks-title">${esc(l.marksTitle)}</div>`
            + rows.map(([mark, text]) => `<div class="legend-mark-row"><span class="legend-mark">${mark}</span><span>${esc(text)}</span></div>`).join('')
            + `<button type="button" class="link-button legend-marks-help">${esc(strings.reliability.help)}</button>`;
        // Rendered again only when it says something else (a render redraws the legend often).
        if (part.dataset.html !== html) {
            part.dataset.html = html;
            part.innerHTML = html;
            part.querySelector('.legend-marks-help')?.addEventListener('click', (e) => {
                void openHelp(HELP_TOPICS.reliability, e.currentTarget as HTMLElement);
            });
        }
    },

    setLanguage(language: LanguageSetting): void {
        const before = getCurrentLanguage();
        SettingsManager.setLanguage(language);
        if (getCurrentLanguage() !== before) this.dropUndoToastsOfOldLanguage();
        // Refresh UI to update all strings
        this.initializeStrings();
        // Refresh dynamically created components
        this.initSearch();
        this.updateTreeSwitcher();
        this.updateEncryptionStatus();
        this.retranslateNewerDataNotice();
        // The toolbar's Selection choice now, with the rest of the bar: not left to the render's beat
        // (asynchronous; a render overtaken or failed kept its old language).
        const pick = document.getElementById('view-rod-picker');
        if (pick && !pick.hidden && pick.querySelector('details.sp-rodpick')) this.renderSelectionPickerHost();
        TreeRenderer.render();
        // Panels drawn from code: the live research panel and its overview,
        // the research menu, the highlight pill, "Show on card".
        this.renderLivePanel();
        this.refreshResearchMenu();
        this.renderEvidencePill();
        this.renderCardSignalSettings();
        this.renderResearchEdgeSettings();
        // A device's quiet line of the home-screen icon (spec 094 §2); the switcher's second line comes with updateTreeSwitcher.
        this.retranslateDeviceHomeLine();
        // Settings drawn from code while open (the originals waiting, the change history's state): the new language
        // at once, not at the next opening (J4 of the language round).
        if (document.getElementById('settings-modal')?.classList.contains('active')) this.showSettingsDialog();
    },

    /**
     * A change of the UI language closes the undo pill and the "Undone: …" /
     * "Redone: …" message standing: their text names the change as it was
     * described when it was made, in the old language (the undo stack keeps
     * that sentence, not its parts), so it cannot be said again in the new
     * one, and a pill half in one language and half in the other reads worse
     * than none. The change can still be undone from the toolbar or Ctrl+Z.
     */
    dropUndoToastsOfOldLanguage(): void {
        this.dismissUndoToast();
        for (const t of document.querySelectorAll<HTMLElement>('body > .toast[data-kind="undo-result"]')) {
            t.classList.remove('show');
            setTimeout(() => t.remove(), 300);
        }
    },

    // ---- MENUS ----
    /**
     * The toolbar overlays — the mobile "More" (Více) bottom sheet, the tree
     * switcher, the desktop ⋯ actions menu and the Research menu — are
     * mutually exclusive: opening one closes the others. Called at the top of
     * each toggle so a second one never layers on top of the first (a user
     * once saw the old hamburger and the switcher dropdown open together on mobile).
     */
    closeAllMenusExcept(which: 'sheet' | 'switcher' | 'actions' | 'research'): void {
        if (which !== 'sheet') this.hideBottomSheet();
        if (which !== 'switcher') document.getElementById('tree-switcher-dropdown')?.classList.remove('active');
        if (which !== 'actions' && document.getElementById('actions-menu-dropdown')?.classList.contains('active')) this.closeActionsMenu();
        if (which !== 'research') this.closeResearchMenu();
    },

    // ---- MOBILE "MORE" MENU ----
    /**
     * Legacy alias kept so action methods can defensively close the mobile menu
     * after they fire. The hamburger is gone; the mobile menu is now the "More"
     * bottom sheet, so closing it means dismissing that sheet.
     */
    closeMobileMenu(): void {
        this.hideBottomSheet();
    },

    // ---- KEYBOARD SHORTCUTS ----
    /**
     * Older Safari (before 15.4) lacks CSS :has(). A handful of toast-stacking
     * rules use body:has(.modal-overlay.active) / body:has(.undo-toast) /
     * body:has(.toast.show); their @supports fallbacks lean on three body classes. On browsers that DO support
     * :has() this is a no-op — the classes are never touched and the :has()
     * rules run unchanged (identical behaviour in Chromium). On the rest, a
     * MutationObserver keeps the classes in sync with the DOM the same rules
     * watch, so the toasts hide/lift exactly as they would with :has().
     */
    initHasFallback(): void {
        if (typeof CSS !== 'undefined' && CSS.supports?.('selector(:has(*))')) return;
        const sync = (): void => {
            const modal = document.querySelector('.modal-overlay.active') !== null;
            const undo = document.querySelector('.undo-toast') !== null;
            document.body.classList.toggle('has-active-modal', modal);
            document.body.classList.toggle('has-undo-toast', undo);
            document.body.classList.toggle('has-toast', document.querySelector('.toast.show') !== null);
            document.body.classList.toggle('has-undo-extra', document.querySelector('.undo-toast.undo-toast-has-extra') !== null);
        };
        new MutationObserver(sync).observe(document.body, {
            childList: true, subtree: true, attributes: true, attributeFilter: ['class'],
        });
        sync();
    },

    initKeyboard(): void {
        // Central dialog focus (open → into the dialog, Tab trapped, close →
        // back to the opener) and keyboard access for click-only controls.
        initDialogFocus();
        // A snapshot pasted in a house's bubble on the map or its enlargement (1222).
        document.addEventListener('paste', (e) => this.onHouseStreetPaste(e));
        // The open bubble of a house shows what it is now, after Undo too.
        window.addEventListener('strom:user-change', () => {
            if ((document.querySelector('.map-popup .map-popup-hfoot')?.getClientRects().length ?? 0) > 0) this.refreshMapHouses();
        });
        // Closed dialogs and menus out of the accessibility tree (after the focus
        // watcher: focus has returned before a closed dialog is hidden).
        initClosedPopups();
        // A bottom sheet hits nothing while it slides in.
        initSheetSlide();
        initKeyboardAccess();
        // Every single user mutation raises the Undo toast (bulk import/merge
        // pass silent — they have their own UI). Registered once, at startup.
        DataManager.onMutationCommitted = (description, toast) => {
            // A toast of its own (spec 095): its sentence instead of the history's entry, a note under it.
            this.showUndoToast(toast?.text ?? description, toast?.note, !!toast);
            this.refreshUndoRedoToolbar();  // R3: keep the visible toolbar pair in sync
        };
        // R3: fires for EVERY commit, silent bulk flows included — a silent
        // import/merge/batch/restore clears the redo stack, so the toolbar must
        // refresh even when no toast is shown and render() early-returns.
        DataManager.onUndoRedoChanged = () => {
            this.refreshUndoRedoToolbar();
            // Every commit and undo: "Show in tree" recounts who is still missing evidence.
            this.refreshEvidenceHighlight();
            // ... and what shows the tree's attachments follows them (Materials window, section, viewer;
            // undo and redo call it themselves).
            this.materialsTreeChanged();
            // ... and the highlights of the lists of people (spec 189): a list's change draws no tree of its own.
            this.alertMarksChanged();
        };

        // Backdrop click: info, choice and picker dialogs close through their
        // Close/Cancel button ([data-dismiss]), so it runs the same handler;
        // forms and decisions ignore it. A press that started inside the
        // dialog (a text selection dragged out) is not a backdrop click, and
        // overlays wiring their own backdrop handler keep it.
        let pressTarget: EventTarget | null = null;
        let pressBackdrop: Element | null = null;
        window.addEventListener('pointerdown', (e) => {
            pressTarget = e.target;
            pressBackdrop = e.target instanceof Element ? e.target.closest(BACKDROP) : null;
        }, true);
        // A backdrop's click counts only when the press started on the backdrop itself. A press inside the
        // dialog released on the backdrop (a word in a field selected by dragging past the dialog's edge),
        // or one whose element was drawn anew before the release, makes the browser fire the click on the
        // nearest common ancestor: the backdrop. Stopped here, before every overlay's own close handler.
        window.addEventListener('click', (e) => {
            const t = e.target;
            if (!e.isTrusted || !(t instanceof Element) || !t.matches(BACKDROP)) return;
            if (pressBackdrop !== t || pressTarget === t) return;
            e.stopImmediatePropagation();
        }, true);
        document.addEventListener('click', (e) => {
            const overlay = e.target;
            if (!(overlay instanceof HTMLElement) || pressTarget !== overlay) return;
            if (!overlay.classList.contains('modal-overlay') || !overlay.classList.contains('active')) return;
            if (overlay.onclick) return;
            const modal = overlay.querySelector(':scope > .modal');
            const kind = modal?.getAttribute('data-dialog-kind');
            if (kind !== 'info' && kind !== 'choice' && kind !== 'picker') return;
            modal?.querySelector<HTMLElement>('[data-dismiss]')?.click();
        });

        document.addEventListener('keydown', (e) => {
            // The slideshow owns the keyboard while it runs (TV remote style).
            if (this.slideshowActive) {
                // The space bar presses a focused button of the show (Again at the end) as anywhere else.
                if (e.key === ' ' && e.target instanceof Element && e.target.closest('#slideshow-overlay button')) return;
                if (this.slideshowKey(e.key, e.shiftKey)) e.preventDefault();
                return;
            }
            if (e.key === 'Escape') {
                // "All queries' text" sits above the Research overview (also its
                // phone sheet): Escape closes it alone, the overview stays.
                if (this.isWaitingNoteDialogOpen()) {
                    this.closeWaitingNoteDialog();
                    return;
                }
                // The tree preview / comparison overlays sit above every dialog
                // (z-index 500). Escape closes the preview FIRST, leaving the
                // dialog that opened it (e.g. "Split into families") untouched;
                // a second Escape then falls through to that dialog.
                if (TreePreview.isOpen()) {
                    TreePreview.close();
                    return;
                }
                if (TreeCompare.isOpen()) {
                    TreeCompare.close();
                    return;
                }
                // An open alert/confirm/prompt sits above every other dialog:
                // Escape = cancel, which settles its promise (closing it bare
                // left the caller awaiting forever).
                if (this.confirmEscape
                    && document.getElementById('confirmation-modal')?.classList.contains('active')) {
                    this.confirmEscape();
                    return;
                }
                // The Places dialog's menu, preview and selection close one at a time first.
                if (this.topActiveOverlay()?.id === 'places-modal' && this.placesEscape()) return;
                // The Houses window: its menu, its glossary and its small dialogs close one at a time first.
                // A sheet from below over it, the house page or the gallery closes before them, alone (below).
                if (!this.bottomSheet && this.housesEscape(this.topActiveOverlay()?.id)) return;
                // The house page: its ⋯ menu, the name being written, then the page (back to the dialog under it).
                if (!this.bottomSheet && this.housePageEscape(this.topActiveOverlay()?.id)) return;
                if (!this.bottomSheet && this.housesGalleryEscape(this.topActiveOverlay()?.id)) return;
                // Change structure…: one screen back, from its options back to the dialog it was opened from.
                if (this.topActiveOverlay()?.id === 'structure-modal' && this.isStructureDialogOpen()) {
                    this.structureEscape();
                    return;
                }
                // Before the slideshow: the dialog alone (over Lists of people too).
                if (this.topActiveOverlay()?.id === SLIDESHOW_DIALOG_ID) {
                    this.closeSlideshowDialog();
                    return;
                }
                // Give a family tree: the cover page's window over it closes first.
                if (this.topActiveOverlay()?.id === 'gift-cover-modal' && this.giftCloseCover()) return;
                // Give a family tree: its person choice first, then the guide (nothing made, the settings remembered).
                if (this.topActiveOverlay()?.id === 'gift-modal' && this.isGiftTreeOpen() && !this.bottomSheet) {
                    this.giftEscape();
                    return;
                }
                // Edit the family (spec 164 §5): its person choice, then the dialog.
                if (this.topActiveOverlay()?.id === 'family-axes-modal' && this.isFamilyAxesDialogOpen()) {
                    this.familyAxesEscape();
                    return;
                }
                // New list / Save as list: its person choice, then the dialog (over Lists of people).
                if (this.isNewPersonListOpen() && ['person-list-new', 'person-list-save'].includes(this.topActiveOverlay()?.id ?? '')) {
                    this.newPersonListEscape();
                    return;
                }
                // A list's brief for the agent (spec 190 §2): asks first about a brief written, nothing while it is being given.
                // Its symbol's sheet from below on a phone closes first and only itself (below).
                if (this.topActiveOverlay()?.id === 'person-list-agent' && this.isListAgentDialogOpen() && !this.bottomSheet) {
                    this.listAgentEscape();
                    return;
                }
                // Add person (to a fixed list, over Lists of people).
                if (this.topActiveOverlay()?.id === 'person-list-add') {
                    this.closeAddPersonsToList();
                    return;
                }
                // The panel Recommended to look at (spec 189 §11).
                if (this.isAlertRecommendOpen()) {
                    this.closeAlertRecommend();
                    return;
                }
                // Highlight… (spec 189 §5): a new highlight goes back to the lists, then the dialog.
                if (this.topActiveOverlay()?.id === 'person-list-alert') {
                    this.highlightPersonEscape();
                    return;
                }
                // Lists of people: an open menu, then the name being edited, then the dialog. A sheet from below over it
                // on a phone (a list's or a person's ⋯) closes first and only itself (below), the dialog stays.
                if (this.topActiveOverlay()?.id === 'person-lists-modal' && !this.bottomSheet) {
                    this.personListsEscape();
                    return;
                }
                // The questions about places: a bulk preview closes first, then the window.
                if (this.topActiveOverlay()?.id === 'waiting-places-modal') {
                    this.waitingPlacesEscape();
                    return;
                }
                // A decision dialog on top (newer data version, a shared file
                // opened, …): Escape takes its "leave it" option when it has
                // one ([data-dismiss]), otherwise nothing — it must be answered.
                const topOverlay = this.topActiveOverlay();
                if (topOverlay && topOverlay.id !== 'confirmation-modal' && topOverlay.id !== 'merge-close-confirm'
                    && topOverlay.querySelector(':scope > .modal')?.getAttribute('data-dialog-kind') === 'decision') {
                    topOverlay.querySelector<HTMLElement>('[data-dismiss]')?.click();
                    return;
                }
                // The cross-tree chooser (a floating menu, not a modal) closes
                // first and ONLY itself — it must not fall through to the
                // dialog-stack handling below.
                if (this.crossTreeChooser) {
                    this.hideCrossTreeChooser();
                    return;
                }
                // The one-time "What's new" card (not a modal): Escape = "Not now".
                if (this.isWhatsNewCardOpen()) {
                    this.dismissWhatsNewCard(false);
                    return;
                }
                // The "What next" card after a GEDCOM import (not a modal): Escape = Close.
                if (this.isImportNextOpen() && !this.topActiveOverlay()) {
                    this.closeImportNextCard();
                    return;
                }
                // The interactive tour takes precedence (it is not a modal).
                if (this.tourActive) {
                    this.endTour();
                    return;
                }
                // Floating overlays (not modals) close first and only
                // themselves: the mobile "More" sheet, the desktop ⋯ actions
                // menu and the tree switcher.
                if (this.bottomSheet) {
                    this.hideBottomSheet();
                    return;
                }
                // The person menu (a floating menu) closes first and only itself
                // — its open flyout ("Research ›", "More ›") before that.
                if (this.contextMenu) {
                    if (this.closeContextSubmenu()) return;
                    this.hideContextMenu();
                    return;
                }
                // A tree-manager row ⋯ menu is a floating menu inside the modal:
                // Escape closes it first (and only it), leaving the manager open;
                // the next Escape falls through to close the manager itself.
                const openRowMenu = document.querySelector('.tree-row-menu.open');
                if (openRowMenu) {
                    openRowMenu.classList.remove('open');
                    return;
                }
                // The Research menu: focus back on its button (or the toolbar pill that opened it).
                if (this.isResearchMenuOpen()) {
                    this.closeResearchMenu(true);
                    return;
                }
                const actionsMenu = document.getElementById('actions-menu-dropdown');
                if (actionsMenu?.classList.contains('active')) {
                    // A flyout ("For the family ›", "Tree ›") opened from the keyboard closes
                    // first; the next Escape closes the whole actions menu. Opened by the pointer,
                    // one Escape closes it all (J6 of the language round).
                    const kbdWrap = actionsMenu.querySelector<HTMLElement>('.actions-submenu-wrap.submenu-open[data-kbd]');
                    if (kbdWrap) {
                        this.closeActionsSubmenu(kbdWrap.id === 'actions-family-wrap' ? 'family' : 'tree');
                        return;
                    }
                    this.closeActionsMenu();
                    return;
                }
                const switcher = document.getElementById('tree-switcher-dropdown');
                if (switcher?.classList.contains('active')) {
                    switcher.classList.remove('active');
                    return;
                }

                // The list "Linked in the view only" (a panel beside the tree,
                // a sheet on a phone): Escape closes it, focus back where it came from.
                if (this.viewLinksPanelOpen()
                    && this.dialogStack.length === 0
                    && document.querySelectorAll('.modal-overlay.active').length === 0) {
                    this.closeViewLinksPanel();
                    return;
                }

                // "Show in tree" from tree health: Escape ends the highlight
                // when no dialog is open above the tree.
                if (this.isEvidenceHighlightOn()
                    && this.dialogStack.length === 0
                    && document.querySelectorAll('.modal-overlay.active').length === 0) {
                    this.dismissEvidenceHighlight();
                    return;
                }

                // The Research overview: Escape shrinks it back to the panel.
                if (this.isResearchOverviewOpen()
                    && this.dialogStack.length === 0
                    && document.querySelectorAll('.modal-overlay.active').length === 0) {
                    this.closeResearchOverview();
                    return;
                }

                // The research's "Waiting for you" panel shown without
                // following (an info panel, not a modal): Escape closes it
                // when no dialog is above it.
                if (this.isResearchIdlePanelOpen()
                    && this.dialogStack.length === 0
                    && document.querySelectorAll('.modal-overlay.active').length === 0) {
                    this.closeResearchIdlePanel();
                    return;
                }

                // Search filter panel closes first (it is not a modal)
                const searchFilters = document.getElementById('search-filters');
                if (searchFilters && searchFilters.style.display !== 'none') {
                    this.toggleSearchFilters();
                    return;
                }
                // Check if merge modal is open - it handles its own escape
                const mergeModal = document.getElementById('merge-modal');
                if (mergeModal?.classList.contains('active')) {
                    // Merge modal has its own escape handler
                    return;
                }

                // Special check for relation-modal in link mode (regardless of stack state)
                const relationModal = document.getElementById('relation-modal');
                if (relationModal?.classList.contains('active') && this.linkMode) {
                    // First close any open PersonPicker dropdown
                    this.relationPicker?.hide();
                    // Toggle back to create mode
                    this.toggleLinkMode();
                    return;
                }

                // Nothing above consumed the Escape (every floating menu /
                // link-mode branch returns) and no dialog is open → the Undo
                // toast is the lowest-priority thing left for Escape to close.
                if (this.undoToastEl
                    && this.dialogStack.length === 0
                    && document.querySelectorAll('.modal-overlay.active').length === 0) {
                    this.dismissUndoToast();
                    return;
                }

                // The source editor sits above whatever opened it (manager,
                // picker, person modal) and is not on the stack: it closes
                // first, asking about unsaved edits; with that question open,
                // Escape = stay in the form.
                if (document.getElementById('source-editor-modal')?.classList.contains('active')) {
                    const confirmModal = document.getElementById('confirmation-modal');
                    if (confirmModal?.classList.contains('active')) {
                        confirmModal.classList.remove('active');
                        return;
                    }
                    // The image field's help closes first, the editor stays.
                    if (this.closeSourceImageHelp()) return;
                    this.closeSourceEditor();
                    return;
                }
                // The source viewer sits above the dialog it was opened from
                // (person modal, catalog) and closes on its own.
                if (document.getElementById('source-viewer-modal')?.classList.contains('active')) {
                    this.closeSourceViewer();
                    return;
                }
                // Any other dialog opened above the stack's top without joining
                // the stack (the source picker and catalog from "Cite a source",
                // …) closes first: Escape takes off what is visually on top,
                // never the dialog underneath it.
                const floating = this.topFloatingDialog();
                if (floating) {
                    this.closeFloatingDialog(floating);
                    return;
                }

                // Handle dialog stack - return to parent dialog
                if (this.dialogStack.length > 0) {
                    const currentDialog = this.dialogStack[this.dialogStack.length - 1];

                    // Relationships panel: the "unsaved changes" question open →
                    // Escape = stay; otherwise cancel, which asks before throwing
                    // away staged or immediate changes (review S9).
                    if (currentDialog === 'relationships-modal') {
                        const confirmModal = document.getElementById('confirmation-modal');
                        if (confirmModal?.classList.contains('active')) {
                            confirmModal.classList.remove('active');
                            return;
                        }
                        this.cancelRelationshipsPanel();
                        return;
                    }

                    // Add parent / partner / child / sibling: asks before
                    // throwing away what was typed; with that question open,
                    // Escape = stay in the form.
                    if (currentDialog === 'relation-modal') {
                        const confirmModal = document.getElementById('confirmation-modal');
                        if (confirmModal?.classList.contains('active')) {
                            confirmModal.classList.remove('active');
                            return;
                        }
                        this.requestCloseRelationModal();
                        return;
                    }

                    // Dynamic overlays (built per-open): full close removes the
                    // element + its stack entry, not just the 'active' class.
                    if (currentDialog === 'ft-results-modal') {
                        this.closeFtResults();
                        return;
                    }
                    if (currentDialog === 'tree-stats-modal') {
                        if (this.closeTreeStatsPopover()) return;
                        this.dismissTreeStats();
                        return;
                    }
                    if (currentDialog === 'tree-health-modal') {
                        if (this.closeTreeHealthPop()) return;
                        this.closeTreeHealthReport();
                        return;
                    }
                    if (currentDialog === 'tree-health-dlg') {
                        if (this.closeTreeHealthPop()) return;
                        this.closeTreeHealthDialog();
                        return;
                    }
                    if (currentDialog === 'tree-overview-modal') {
                        if (this.closeTreeOverviewPopover()) return;
                        this.dismissTreeOverview();
                        return;
                    }
                    if (currentDialog === 'archives-modal') {
                        this.closeArchiveSearch();
                        return;
                    }
                    if (currentDialog === 'research-info-modal') {
                        this.closeResearchInfoDialog();
                        return;
                    }
                    if (currentDialog === 'release-notes-modal') {
                        this.closeReleaseNotesDialog();
                        return;
                    }
                    if (currentDialog === 'person-sources-modal') {
                        this.closePersonSourcesDialog();
                        return;
                    }
                    if (currentDialog === 'device-story-modal') {
                        this.closeDeviceStory();
                        return;
                    }
                    if (currentDialog === 'device-hypothesis-modal') {
                        this.closeDeviceHypothesisForm();
                        return;
                    }
                    if (currentDialog === 'story-compare-modal') {
                        this.closeStoryCompare();
                        return;
                    }
                    if (currentDialog === 'person-story-modal') {
                        this.closePersonStoryDialog();
                        return;
                    }
                    // The family book and pages dialog (also over the pages' window,
                    // which stays open under it): a build in progress is dropped.
                    if (currentDialog === 'book-modal') {
                        this.closeBookDialog();
                        return;
                    }
                    // The person page: Esc closes the whole window, never a step back (spec 025).
                    // "Order of marriages…" over the page (spec 152 §2): Esc = Cancel.
                    if (currentDialog === 'marriage-order-modal') {
                        this.closeMarriageOrderDialog();
                        return;
                    }
                    if (currentDialog === 'person-page-export-modal') {
                        this.closePersonPageExport();
                        return;
                    }
                    if (currentDialog === 'person-page-modal') {
                        this.closePersonPage();
                        return;
                    }
                    if (currentDialog === 'direction-form-modal') {
                        this.closeDirectionForm();
                        return;
                    }
                    if (currentDialog === 'suggest-bulk-modal') {
                        if (!document.querySelector('#suggest-bulk-modal .modal[aria-busy="true"]')) this.closeSuggestBulk();
                        return;
                    }
                    if (currentDialog === 'research-review-modal') {
                        this.closeResearchReviewDialog();
                        return;
                    }
                    if (currentDialog === 'research-fixes-modal') {
                        this.closeResearchFixesDialog();
                        return;
                    }
                    if (currentDialog === 'person-research-modal') {
                        this.closePersonResearchDialog();
                        return;
                    }
                    if (currentDialog === 'material-modal') {
                        this.closeMaterialDialog();
                        return;
                    }
                    if (currentDialog === 'materials-modal') {
                        this.materialsEscape();
                        return;
                    }
                    if (currentDialog === 'batch-modal') {
                        void this.cancelBatchDialog();
                        return;
                    }
                    if (currentDialog === 'read-document-modal') {
                        this.closeReadDocumentDialog();
                        return;
                    }
                    if (currentDialog === 'read-history-modal') {
                        this.closeReadHistoryDialog();
                        return;
                    }
                    if (currentDialog === 'phone-modal') {
                        this.closePhoneDialog();
                        return;
                    }
                    if (currentDialog === 'device-conn-modal') {
                        this.closeDeviceConnection();
                        return;
                    }
                    if (currentDialog === 'device-home-modal') {
                        this.closeDeviceHomeHow();
                        return;
                    }
                    if (currentDialog === 'research-update-modal') {
                        this.closeResearchUpdateHelp();
                        return;
                    }
                    if (currentDialog === 'research-connect-failed') {
                        this.cancelResearchConnectFailed();
                        return;
                    }
                    if (currentDialog === 'research-elsewhere-modal') {
                        this.closeResearchElsewhere();
                        return;
                    }
                    if (currentDialog === 'research-ready-modal') {
                        this.closeResearchReady();
                        return;
                    }
                    if (currentDialog === 'research-adopt-modal') {
                        this.cancelResearchAdoptDialog();
                        return;
                    }
                    if (currentDialog === 'copy-research-modal') {
                        this.closeCopyResearchDialog();
                        return;
                    }
                    if (currentDialog === 'research-tree-settings-modal') {
                        this.closeResearchTreeSettings();
                        return;
                    }
                    if (currentDialog === 'handover-modal') {
                        this.handoverEscape();
                        return;
                    }
                    if (currentDialog === 'handover-in-modal') {
                        this.closeHandoverOpen();
                        return;
                    }
                    if (currentDialog === 'handover-accept-modal') {
                        this.closeHandoverAccept();
                        return;
                    }
                    if (currentDialog === 'handover-undo-modal') {
                        this.closeHandoverUndo();
                        return;
                    }
                    if (currentDialog === 'handover-return-modal') {
                        this.closeHandoverReturn();
                        return;
                    }
                    if (currentDialog === 'handover-back-modal') {
                        this.closeHandoverTakeBack();
                        return;
                    }
                    if (currentDialog === 'research-archives-modal') {
                        this.researchArchivesEscape();
                        return;
                    }
                    if (currentDialog === 'research-load-modal') {
                        this.cancelResearchLoad();
                        return;
                    }
                    if (currentDialog === 'research-mode-ask-modal') {
                        this.dismissResearchModeAsk();
                        return;
                    }
                    if (currentDialog === 'kinship-modal') {
                        this.closeRelationshipCalculator();
                        return;
                    }
                    if (currentDialog === 'places-modal') {
                        this.closePlacesManager();
                        return;
                    }
                    if (currentDialog === 'house-request-modal') {
                        this.closeHouseRequest();
                        return;
                    }
                    if (currentDialog === 'research-house-regions-modal') {
                        this.dismissHouseRegions();
                        return;
                    }
                    if (currentDialog === 'house-source-form-modal') {
                        this.closeHouseSourceForm();
                        return;
                    }
                    if (currentDialog === 'house-reread-modal') {
                        this.closeHouseReread();
                        return;
                    }
                    if (currentDialog === 'history-place-modal') {
                        this.closeHistoryPlaceFind();
                        return;
                    }
                    if (currentDialog === 'history-align-modal') {
                        this.closeHistoryAlign();
                        return;
                    }
                    if (currentDialog === 'source-split-modal') {
                        this.closeSourceSplit();
                        return;
                    }
                    if (currentDialog === 'history-map-modal') {
                        this.historyMapEscape();
                        return;
                    }
                    if (currentDialog === 'history-modal') {
                        this.historyManageEscape();
                        return;
                    }
                    if (currentDialog === 'split-modal') {
                        this.closeSplitDialog();
                        return;
                    }
                    // Split-into-families dialogs are built per-open: Escape must
                    // fully tear them down (remove element + reset run state), not
                    // just drop the 'active' class, or a stale run leaks.
                    if (currentDialog === 'split-families-modal') {
                        this.closeSplitFamiliesDialog();
                        return;
                    }
                    if (currentDialog === 'surnames-modal') {
                        this.closeSurnamesDialog();
                        return;
                    }
                    // "Edit family line": an open choice or preview first, then the dialog.
                    if (currentDialog === 'lineage-edit-modal') {
                        this.lineageEditEscape();
                        return;
                    }

                    // Special handling for person-merge-modal: closePersonMergeDialog handles stack and parent
                    if (currentDialog === 'person-merge-modal') {
                        this.closePersonMergeDialog();
                        return;
                    }

                    // Participant picker: resolve its promise with cancel (which
                    // also pops the stack entry) rather than closing the event
                    // editor underneath and leaving the await unsettled.
                    if (currentDialog === 'participant-picker-modal') {
                        this.cancelParticipantPicker();
                        return;
                    }

                    // The Unify dialog of a shared event: close only itself.
                    if (currentDialog === 'shared-unify-modal') {
                        this.closeSharedUnify();
                        return;
                    }

                    // The shared event's person picker: close only itself.
                    if (currentDialog === 'shared-picker-modal') {
                        this.closeSharedPicker();
                        return;
                    }

                    // Wedding witnesses: close only itself (asking about edited
                    // rows), leaving the relationships panel underneath.
                    if (currentDialog === 'wedding-witnesses-modal') {
                        const confirmModal = document.getElementById('confirmation-modal');
                        if (confirmModal?.classList.contains('active')) {
                            confirmModal.classList.remove('active');
                            return;
                        }
                        this.closeWeddingWitnesses();
                        return;
                    }

                    // Event editor: close only itself and pop its own entry,
                    // leaving the person modal it was opened from on screen.
                    if (currentDialog === 'event-editor-modal') {
                        // Its "unsaved changes" question open: Escape = stay.
                        const confirmModal = document.getElementById('confirmation-modal');
                        if (confirmModal?.classList.contains('active')) {
                            confirmModal.classList.remove('active');
                            return;
                        }
                        // A shared-event menu open: Escape closes only the menu.
                        if (this.closeSharedMenus()) return;
                        this.closeEventEditor();
                        return;
                    }

                    // Person modal: go through closeModal(), which asks before
                    // throwing away unsaved edits (Escape used to discard them).
                    if (currentDialog === 'person-modal') {
                        // The "unsaved changes" question itself is open:
                        // Escape = stay in the form.
                        const confirmModal = document.getElementById('confirmation-modal');
                        if (confirmModal?.classList.contains('active')) {
                            confirmModal.classList.remove('active');
                            return;
                        }
                        this.closeModal();
                        return;
                    }

                    this.dialogStack.pop();

                    this.closeDialogById(currentDialog);

                    // Reopen parent if exists
                    if (this.dialogStack.length > 0) {
                        const parentDialog = this.dialogStack[this.dialogStack.length - 1];
                        this.openDialogById(parentDialog);
                    }
                    return;
                }

                // Close all dialogs (fallback for dialogs not in stack)
                // Check for unsaved relationship changes before closing
                if (this.relationshipsPanelPersonId && this.hasRelationshipsChanges()) {
                    this.showUnsavedChangesDialog();
                    return;
                }
                // Check for unsaved person modal changes before closing
                if (this.hasPersonModalChanges()) {
                    this.showPersonUnsavedChangesDialog();
                    return;
                }
                // The same for a new relative typed in Add parent / child / …
                if (this.hasRelationModalChanges()) {
                    const confirmModal = document.getElementById('confirmation-modal');
                    if (confirmModal?.classList.contains('active')) confirmModal.classList.remove('active');
                    else this.requestCloseRelationModal();
                    return;
                }
                // A relative's window: Escape goes back to the one it was added from, not out of both.
                const waiting = this.personStash.length > 0;
                this.forceCloseModal();
                if (waiting) return;
                this.closeRelationModal();
                this.closeConfirmModal();
                this.closeRelationshipsPanel();
                this.closeAboutDialog();
                this.closeSettingsDialog();
                this.closeExportDialog();
                this.closeImportDialog();
                this.closeMobileMenu();
                this.hideContextMenu();
                this.closeGedcomResultDialog();
                this.closeSaveCurrentDialog();
                this.closeFileCheckDialog();
                this.closeTreeHealthReport(false);
                this.closePendingMergeDialog();
                this.closeNewTreeMenu();
                this.closeExportAllDialog();
                this.closeDefaultPersonDialog();
                this.closeTreeManagerDialog();
                this.closePersonMergeDialog();
                this.closeArchiveSearch();
                this.closeRelationshipCalculator();
                // Generic sweep: any remaining plain dialog (book, poster,
                // sources, snapshots, stats, anniversaries, audit log, ...)
                // closes too — new dialogs must not depend on being
                // hand-listed above. Promise-managed prompts are skipped so
                // their callbacks can't be left dangling.
                const promiseManaged = new Set(['confirmation-modal', 'password-prompt-modal', 'export-password-modal', 'password-setup-modal']);
                document.querySelectorAll('.modal-overlay.active').forEach(el => {
                    if (!promiseManaged.has(el.id)) el.classList.remove('active');
                });
            }

            // Skip remaining shortcuts if modal is open
            if (this.dialogStack.length > 0) return;
            const activeModals = document.querySelectorAll('.modal-overlay.active');
            if (activeModals.length > 0) return;

            // Alt+Left / Alt+Right: focus-history back / forward. Not in the
            // Table view (T54 G14): it neither shows nor sets the diagram's
            // focus, so its ↩ ↪ are hidden and these keys step nothing either;
            // a text field keeps its own Alt+arrow, elsewhere the browser does
            // not go back a page.
            if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && TreeRenderer.getViewMode() === 'table') {
                const el = document.activeElement as HTMLElement | null;
                const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
                if (!typing) e.preventDefault();
                return;
            }
            if (e.altKey && e.key === 'ArrowLeft') {
                e.preventDefault();
                TreeRenderer.goBack();
                return;
            }
            if (e.altKey && e.key === 'ArrowRight') {
                e.preventDefault();
                TreeRenderer.goForward();
                return;
            }

            // Ctrl/Cmd+F: Focus search
            if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
                e.preventDefault();
                this.toolbarSearchPicker?.focusInput();
                return;
            }

            // Cmd+S (Mac) / Ctrl+S (elsewhere): "Save to file" — into the
            // attached working file, else a complete JSON of the open tree
            // (the browser's "Save page as" would not save the tree). A shared
            // view copy keeps the browser default.
            const saveMod = this.isMacPlatform() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
            if (saveMod && !e.altKey && !e.shiftKey && (e.key === 's' || e.key === 'S')) {
                // A device of the home network has no file of its own to save into (spec 094 §3).
                if (DataManager.isViewMode() || DataManager.isLocked() || !DataManager.getCurrentTreeId() || inDeviceMode()) return;
                e.preventDefault();
                this.saveTreeCopy();
                return;
            }

            // Focus the tree's default person (spec 111 §6): ⌘1 (Mac) / Ctrl+1 (elsewhere) by the
            // key's place, also from a text field; H / h outside one. Not while held down, not over a
            // menu or a sheet; in the map, the timeline, the table and other windows the key goes on
            // untouched (the browser keeps ⌘1 / Ctrl+1 for its tabs there).
            const activeEl = document.activeElement as HTMLElement | null;
            const typing = !!activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT' || activeEl.isContentEditable);
            if (defaultFocusKey(e, this.isMacPlatform(), typing)) {
                if (isDefaultFocusContext() && !this.defaultFocusKeyHeld()) {
                    e.preventDefault();
                    if (!e.repeat) focusDefaultPerson('shortcut');
                }
                return;
            }

            // Skip shortcuts when focus is in a text field (also an editable element)
            if (typing) return;

            // "/" focuses the toolbar search (only when not typing — the guard
            // above already returned for inputs/textareas/selects).
            if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                e.preventDefault();
                this.toolbarSearchPicker?.focusInput();
                return;
            }

            // Ctrl/Cmd+Z: undo, Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y: redo
            if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
                e.preventDefault();
                if (e.shiftKey) this.performRedo(); else this.performUndo();
                return;
            }
            if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) {
                e.preventDefault();
                this.performRedo();
                return;
            }

            // Delete: delete focused person (skip if locked)
            if (e.key === 'Delete' || e.key === 'Backspace') {
                // Only where the focused card is on screen and editable: not in
                // the read-only view mode or with locked data, not in the fan/map/timeline views
                // (the focus person is not even visible there).
                const viewMode = TreeRenderer.getViewMode();
                const onCard = (viewMode === 'family' || viewMode === 'descendants') && !!TreeRenderer.getFocusPersonId();
                // View mode (spec 153 §11): nothing is deleted, the notice says why.
                if (onCard && DataManager.isBrowse()) { guardEdit(); return; }
                if (DataManager.isReadOnly()) return;
                if (viewMode !== 'family' && viewMode !== 'descendants') return;
                const focusId = TreeRenderer.getFocusPersonId();
                if (focusId && !DataManager.isPersonLocked(focusId)) {
                    this.confirmDelete(focusId);
                }
                return;
            }

            // The Timeline's own zoom (spec 128 §10): + − 0 and ← → move its years.
            if (this.timelineZoomKey(e)) {
                e.preventDefault();
                return;
            }

            // +/= : Zoom in
            if (e.key === '+' || e.key === '=') {
                ZoomPan.zoomIn();
                return;
            }

            // - : Zoom out
            if (e.key === '-') {
                ZoomPan.zoomOut();
                return;
            }

            // 0 : Reset zoom
            if (e.key === '0') {
                ZoomPan.reset();
                return;
            }
        });
    },

    /**
     * A menu, a sheet or another floating layer is open over the tree (the
     * dialogs return earlier): the default person's shortcut waits (spec 111 §6).
     */
    defaultFocusKeyHeld(): boolean {
        if (this.contextMenu || this.bottomSheet || this.crossTreeChooser || this.tourActive) return true;
        if (TreePreview.isOpen() || TreeCompare.isOpen() || this.isResearchMenuOpen()) return true;
        if (TreeRenderer.getFanView()?.menuOpen()) return true;
        if (document.body.classList.contains('focus-steppers-open')) return true;
        return !!document.querySelector('#actions-menu-dropdown.active, #tree-switcher-dropdown.active, .tree-row-menu.open, #fan-sheet:not([hidden])');
    },

    /**
     * Close dialog by ID
     */
    /**
     * The id of the dialog visually on top when it is not on the stack while
     * the stack is in use (a dialog opened above a stacked one without
     * pushing itself), else null. On top = highest z-index, then later in
     * the document. The confirmation and promise-managed prompts are left to
     * their own Escape handling.
     */
    topFloatingDialog(): string | null {
        if (this.dialogStack.length === 0) return null;
        const skip = new Set(['confirmation-modal', 'password-prompt-modal', 'export-password-modal', 'password-setup-modal']);
        const top = this.topActiveOverlay(skip);
        return top?.id && !this.dialogStack.includes(top.id) ? top.id : null;
    },

    /** The open dialog overlay visually on top (highest z-index, then later in the document). */
    topActiveOverlay(skip: Set<string> = new Set()): HTMLElement | null {
        const open = [...document.querySelectorAll<HTMLElement>('.modal-overlay.active')].filter(el => !skip.has(el.id));
        if (open.length === 0) return null;
        const z = (el: HTMLElement): number => Number.parseInt(getComputedStyle(el).zIndex, 10) || 0;
        let top = open[0];
        for (const el of open) if (z(el) >= z(top)) top = el;
        return top;
    },

    /** Close a floating dialog through its own close (state reset), else just hide it. */
    closeFloatingDialog(id: string): void {
        if (id === 'source-picker-modal') this.closeSourcePicker();
        else if (id === 'sources-modal') this.closeSourcesDialog();
        else this.closeDialogById(id);
    },

    closeDialogById(dialogId: string | undefined): void {
        if (!dialogId) return;
        document.getElementById(dialogId)?.classList.remove('active');
    },

    /**
     * Open dialog by ID
     */
    openDialogById(dialogId: string | undefined): void {
        if (!dialogId) return;
        document.getElementById(dialogId)?.classList.add('active');
        // Change structure… drawn again on return: a copy or a split made meanwhile changes its options.
        if (dialogId === 'structure-modal') this.structureRender();
    },

    /**
     * Push dialog to stack (for nested dialogs)
     */
    pushDialog(dialogId: string): void {
        this.dialogStack.push(dialogId);
    },

    /**
     * Clear dialog stack
     */
    clearDialogStack(): void {
        this.dialogStack = [];
    },

    // ---- FILE CHECK DIALOG ----
    /**
     * A JSON file's own errors or warnings before its import (spec 091 D1):
     * with errors "The file cannot be imported" (the list, Close), with
     * warnings "File import" (the warnings, the images' checkbox, Cancel /
     * Continue). The tree check of the data follows the import.
     * @param imageBytes when the file carries images: offer to leave them out
     *   (checkbox pre-set from the setting); onContinue gets the choice.
     */
    showFileCheckDialog(result: ValidationResult, onContinue?: (includeImages: boolean) => void, imageBytes?: number): void {
        const modal = document.getElementById('file-check-modal');
        const content = document.getElementById('file-check-content');
        const continueBtn = document.getElementById('file-check-continue-btn');

        if (!modal || !content || !continueBtn) return;

        let html = '';

        // Show errors
        if (result.errors.length > 0) {
            html += `
                <div class="validation-section">
                    <div class="validation-section-title errors">
                        ${strings.validation.errors} (${result.errors.length})
                    </div>
                    ${result.errors.map(err => `
                        <div class="validation-item">${this.escapeHtml(this.formatValidationMessage(err))}</div>
                    `).join('')}
                </div>
            `;
        }

        // Show warnings
        if (result.warnings.length > 0) {
            html += `
                <div class="validation-section">
                    <div class="validation-section-title warnings">
                        ${strings.validation.warnings} (${result.warnings.length})
                    </div>
                    ${result.warnings.map(warn => `
                        <div class="validation-item">${this.escapeHtml(this.formatValidationMessage(warn))}</div>
                    `).join('')}
                </div>
            `;
        }

        const offerImages = imageBytes !== undefined && result.errors.length === 0 && !!onContinue;
        if (offerImages) {
            html += `
                <div class="import-images-row">
                    <label class="import-images-check">
                        <input type="checkbox" id="file-check-images"${SettingsManager.isImportImages() ? ' checked' : ''}>
                        <span>${this.escapeHtml(strings.importImages.label)}</span>
                        <span class="import-images-size">${this.escapeHtml(strings.importImages.size((imageBytes / (1024 * 1024)).toFixed(1)))}</span>
                    </label>
                    <p class="field-hint">${this.escapeHtml(strings.importImages.hint)}</p>
                </div>`;
        }

        content.innerHTML = html;

        // Show continue button only if there are no errors (only warnings)
        if (result.errors.length === 0 && onContinue) {
            continueBtn.style.display = 'block';
            continueBtn.onclick = () => {
                const include = offerImages
                    ? (document.getElementById('file-check-images') as HTMLInputElement | null)?.checked ?? true
                    : SettingsManager.isImportImages();
                this.closeFileCheckDialog();
                onContinue(include);
            };
        } else {
            continueBtn.style.display = 'none';
        }
        // Only errors: nothing to go on with, so "Close"; with Continue it cancels.
        const canContinue = continueBtn.style.display !== 'none';
        const dismiss = document.getElementById('file-check-dismiss');
        if (dismiss) dismiss.textContent = canContinue ? strings.buttons.cancel : strings.buttons.close;
        modal.querySelector('.modal')?.setAttribute('data-dialog-kind', canContinue ? 'choice' : 'info');
        const title = document.getElementById('file-check-title');
        if (title) title.textContent = result.errors.length > 0 ? strings.validation.validationFailed : strings.validation.importFileTitle;

        modal.classList.add('active');
    },

    closeFileCheckDialog(): void {
        document.getElementById('file-check-modal')?.classList.remove('active');
    },

    formatValidationMessage(code: string): string {
        // Parse error code: type:detail1:detail2
        const parts = code.split(':');
        const type = parts[0];
        const detail = parts.slice(1).join(':');

        switch (type) {
            case 'parseError':
                return strings.validation.parseError;
            case 'invalidStructure':
                return strings.validation.invalidStructure;
            case 'missingPersons':
                return strings.validation.missingPersons;
            case 'missingPersonId':
            case 'missingFirstName':
            case 'missingLastName':
            case 'invalidGender':
                return `${strings.validation.missingField}: ${detail || type}`;
            case 'invalidParentRef':
            case 'invalidChildRef':
            case 'invalidPartnershipRef':
                return `${strings.validation.invalidReference}: ${detail}`;
            case 'missingHeader':
                return strings.validation.missingGedcomHeader;
            case 'noIndividuals':
                return strings.validation.noIndividuals;
            case 'invalidLine':
                return `${strings.validation.invalidLine}: ${detail}`;
            case 'noVersion':
                return strings.validation.noVersion;
            case 'olderVersion':
                return strings.validation.olderVersion?.replace('{0}', detail) || `Older version: ${detail}`;
            case 'newerVersion':
                return strings.validation.newerVersion?.replace('{0}', detail) || `Newer version: ${detail}`;
            default:
                return code;
        }
    },

    // ---- STRING INITIALIZATION ----
    initializeStrings(): void {
        // Helper to get nested property from strings object
        const getString = (path: string): string => {
            const parts = path.split('.');
            let value: unknown = strings;
            for (const part of parts) {
                if (value && typeof value === 'object' && part in value) {
                    value = (value as Record<string, unknown>)[part];
                } else {
                    console.warn(`String not found: ${path}`);
                    return path;
                }
            }
            return typeof value === 'string' ? value : path;
        };

        // Set text content for data-i18n elements
        document.querySelectorAll('[data-i18n]').forEach(el => {
            const key = el.getAttribute('data-i18n');
            if (key) {
                el.textContent = getString(key);
                // A tab's label holds the width of its bold cut (src/ui/sel-css.ts).
                if (el.classList.contains('sel-l')) el.setAttribute('data-label', el.textContent);
                // A button whose working words are drawn with it (§1.2: its width the same at rest and working).
                const busyKey = el.getAttribute('data-i18n-busy');
                if (busyKey && el instanceof HTMLElement) {
                    el.innerHTML = busyButtonHtml(this.escapeHtml(getString(key)), getString(busyKey), undefined, { own: true });
                    if (!el.dataset.busy) el.dataset.busy = 'idle';
                }
            }
        });

        // Set placeholder for data-i18n-placeholder elements
        document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
            const key = el.getAttribute('data-i18n-placeholder');
            if (key && el instanceof HTMLInputElement) {
                el.placeholder = getString(key);
            }
        });

        // Set title for data-i18n-title elements
        document.querySelectorAll('[data-i18n-title]').forEach(el => {
            const key = el.getAttribute('data-i18n-title');
            if (key && el instanceof HTMLElement) {
                el.title = getString(key);
            }
        });

        // Set aria-label for data-i18n-aria-label elements (icon-only buttons)
        document.querySelectorAll('[data-i18n-aria-label]').forEach(el => {
            const key = el.getAttribute('data-i18n-aria-label');
            if (key && el instanceof HTMLElement) {
                el.setAttribute('aria-label', getString(key));
            }
        });

        // The empty tree's link to the beginners' guide reads the guide in the app's language (spec 101 U6).
        const learn = document.getElementById('empty-state-learn');
        if (learn instanceof HTMLAnchorElement) learn.href = learnGuideUrl(getCurrentLanguage());
        this.installFieldHelpMarks();
        // ⌂'s tooltip and name are composed, not data-i18n (spec 111).
        updateDefaultFocusButtons();
    },

    /**
     * A field whose rule "How Strom works" explains carries the help mark "?"
     * right after its label (061; the mark of 1105 §9): `label[data-help]`
     * names its topic in HELP_TOPICS. The mark stands beside the label, never
     * inside it (the label stays the field's name, its words free to change),
     * in a row made once; again on a change of language it only takes the new
     * name and title.
     */
    installFieldHelpMarks(): void {
        document.querySelectorAll<HTMLElement>('label[data-help]').forEach(label => {
            const topic = label.dataset.help ?? '';
            if (!Object.prototype.hasOwnProperty.call(HELP_TOPICS, topic)) return;
            let row = label.parentElement;
            if (!row?.classList.contains('field-label-row')) {
                row = document.createElement('div');
                row.className = 'field-label-row';
                label.before(row);
                row.append(label);
            }
            const mark = row.querySelector<HTMLButtonElement>(':scope > .help-mark');
            if (mark) setHelpMarkTopic(mark, topic as HelpTopic);
            else row.append(helpMark(topic as HelpTopic));
        });
    },

    /**
     * Public helper to get localized string
     */
    getString(path: string): string {
        const parts = path.split('.');
        let value: unknown = strings;
        for (const part of parts) {
            if (value && typeof value === 'object' && part in value) {
                value = (value as Record<string, unknown>)[part];
            } else {
                return path;
            }
        }
        return typeof value === 'string' ? value : path;
    },

    // ---- TOAST NOTIFICATIONS ----
    /**
     * Show a toast notification
     */
    /**
     * A short message at the bottom. `duration` Infinity keeps it until it is
     * replaced or (with `closable`) closed with its ×. One toast at a time
     * (round 6 §43, src/toast-slot.ts): it replaces the message before it at
     * the same place; an undo pill or a focus confirmation standing waits
     * under it, its button riding in it for its own time.
     *
     * A toast to be read on the screen (one with its own action or a notice,
     * the undo pill, the focus confirmation) stands 3 s at least (round 7
     * §53): a message coming sooner waits and shows then, with its full time.
     * `notice`: this message is such a toast as well (a warning to be read).
     */
    showToast(message: string, duration = 3000, opts: ToastOptions = {}): ToastHandle {
        return showToastNow(message, duration, opts);
    },

    /** Put the message on the screen now (showToast, its turn come). */
    putToast(message: string, duration: number, opts: ToastOptions): void {
        putToastNow(message, duration, opts);
    },

    /** The progress toast of a long action (waiting buttons §2.1). */
    showProgressToast(opts: LongOpts, first?: ProgressStep): ProgressToastHandle {
        return showProgressToastNow(opts, first);
    },

    // ---- UNDO TOAST ----
    /**
     * True on macOS/iOS — where the undo shortcut is ⌘Z rather than Ctrl+Z.
     * Uses the modern userAgentData when present, falling back to the platform
     * string. Detected the same way across the app (menu hint + here).
     */
    isMacPlatform(): boolean {
        const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
        const plat = nav.userAgentData?.platform || navigator.platform || navigator.userAgent || '';
        return /mac|iphone|ipad|ipod/i.test(plat);
    },

    /** Keyboard hint chip text for undo / redo, per platform. */
    shortcutHint(action: 'undo' | 'redo' | 'save'): string {
        if (action === 'save') return this.isMacPlatform() ? '⌘S' : 'Ctrl+S';
        if (this.isMacPlatform()) return action === 'undo' ? '⌘Z' : '⇧⌘Z';
        return action === 'undo' ? 'Ctrl+Z' : 'Ctrl+Y';
    },

    /**
     * Raise the bottom-centre "Undo" toast after a single user mutation: a paper
     * pill carrying the audit-log description and a ghost "Undo" button. Auto-
     * hides after 6 s; hovering pauses the countdown; Esc closes; a new action
     * replaces it. Clicking Undo runs the same path as Ctrl+Z. Never shown for
     * bulk import/merge (those pass silent through commitMutation).
     *
     * One toast at a time (round 6 §43, src/toast-slot.ts): the pill is a
     * message as the others. A message coming while it stands shows in its
     * place and carries its "Undo" for the pill's own time (it stands while
     * the pointer or the keyboard is on that message); then "Undo" goes and
     * the message runs its own time. A message gone sooner gives the pill
     * back for the time left.
     */
    showUndoToast(description: string, note?: string, ownToast = false): void {
        // An action waiting for the pill belonged to the one before (addUndoToastAction).
        pendingUndoAction = null;
        pendingUndoLead = null;
        // A newer pill replaces the one standing at once (its "Undo" would undo the newer change);
        // over another toast to be read it waits for that toast's 3 s (round 7 §53)
        this.dismissUndoToast();
        // A toast of its own made in a dialog (a citation's chip, the source viewer's citation bar):
        // it stands over the dialog (any other pill waits for the dialogs to close, as before).
        // Made in the materials viewer or a materials dialog (spec 102 §3's "×"): over them too.
        const overDialog = ownToast && document.querySelector('.modal-overlay.active') !== null;
        const overViewer = ownToast && document.querySelector('#attachment-overlay.active, .mdlg-overlay') !== null;
        whenFree('undo', () => this.putUndoToast(description, note, overDialog, overViewer));
    },

    /**
     * Put the undo pill on the screen now (showUndoToast, its turn come).
     * `note`: a second sentence under it (the pill wraps, stands 10 s);
     * `overDialog`: the change was made in a dialog, the pill stands over it
     * so its "Undo" can be clicked there (spec 095 §2, §3); `overViewer`: the
     * same over the image viewer and the materials dialogs (spec 102 §3).
     */
    putUndoToast(description: string, note?: string, overDialog = false, overViewer = false): void {
        const el = document.createElement('div');
        el.className = 'undo-toast';
        if (note) el.classList.add('undo-toast-roomy');
        if (overDialog) el.classList.add('undo-toast-over-dialog');
        if (overViewer) el.classList.add('undo-toast-over-viewer');
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');

        const msg = document.createElement('span');
        msg.className = 'undo-toast-msg';
        msg.textContent = description;
        if (note) {
            const small = document.createElement('small');
            small.className = 'undo-toast-note';
            small.textContent = note;
            msg.appendChild(small);
        }

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'undo-toast-btn';
        btn.textContent = strings.undo.undo;
        btn.addEventListener('click', () => {
            this.dismissUndoToast();
            this.performUndo();
        });

        // Riding in another message, a separator before "Undo" (hidden at home)
        const sep = document.createElement('span');
        sep.className = 'undo-toast-sep';
        sep.setAttribute('aria-hidden', 'true');

        el.appendChild(msg);
        el.appendChild(sep);
        el.appendChild(btn);
        // Its buttons ride along together ("Show", "Undo", then a second action of addUndoToastAction).
        const parts: HTMLElement[] = [sep, btn];
        undoToastParts = parts;
        if (pendingUndoLead) {
            this.putUndoToastLead(pendingUndoLead.label, pendingUndoLead.run);
            pendingUndoLead = null;
        }
        if (pendingUndoAction) {
            this.putUndoToastAction(el, pendingUndoAction.label, pendingUndoAction.run);
            pendingUndoAction = null;
        }
        document.body.appendChild(el);
        this.undoToastEl = el;

        // Countdown with hover-to-pause: track the time left, re-arm on leave.
        let remaining = note ? 10000 : 6000;
        let startedAt = Date.now();
        const clear = () => {
            if (this.undoToastTimer) { clearTimeout(this.undoToastTimer); this.undoToastTimer = null; }
        };
        const arm = () => {
            clear();
            startedAt = Date.now();
            this.undoToastTimer = setTimeout(() => this.dismissUndoToast(), remaining);
        };
        const pause = () => {
            if (this.undoToastEl !== el || !this.undoToastTimer) return;
            remaining -= Date.now() - startedAt;
            clear();
        };
        const resume = () => { if (this.undoToastEl === el && !this.undoToastTimer) arm(); };
        el.addEventListener('mouseenter', pause);
        el.addEventListener('mouseleave', resume);
        arm();
        addLender({ kind: 'undo', el, home: el, parts, pause, resume });

        // An open "What will be sent" panel ends above the pill.
        this.positionResearchChanges();

        // A toast dismissed before this frame (a second change right after) stays hidden.
        requestAnimationFrame(() => { if (this.undoToastEl === el) el.classList.add('show'); });
    },

    /**
     * A second button on the latest undo pill (spec 178 §10: "Merge with
     * {name}…" after adding a person the duplicate hint pointed at). Called
     * right after the change: on the pill when it stands, else when it shows.
     */
    addUndoToastAction(label: string, run: () => void): void {
        if (this.undoToastEl) this.putUndoToastAction(this.undoToastEl, label, run);
        else pendingUndoAction = { label, run };
    },

    /**
     * "Show" before "Undo" on the latest undo pill (spec 178 §12: the person
     * just added shown again). It rides along with "Undo" in another message
     * and leaves the pill standing (Undo stays at hand).
     */
    addUndoToastLead(label: string, run: () => void): void {
        if (this.undoToastEl) this.putUndoToastLead(label, run);
        else pendingUndoLead = { label, run };
    },

    /** Put "Show" just before "Undo", wherever "Undo" stands now. */
    putUndoToastLead(label: string, run: () => void): void {
        const parts = undoToastParts;
        const undo = parts?.find(p => p.classList.contains('undo-toast-btn'));
        if (!parts || !undo) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'undo-toast-show';
        btn.textContent = label;
        btn.addEventListener('click', run);
        undo.before(btn);
        parts.splice(parts.indexOf(undo), 0, btn);
    },

    /** The pill's own second button (it does not ride in another message as "Undo" does). */
    putUndoToastAction(el: HTMLElement, label: string, run: () => void): void {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'undo-toast-btn undo-toast-extra';
        btn.textContent = label;
        btn.addEventListener('click', () => {
            this.dismissUndoToast();
            run();
        });
        el.classList.add('undo-toast-roomy', 'undo-toast-has-extra');
        // After "Undo", wherever "Undo" stands (its own pill or another message carrying it).
        const undo = undoToastParts && el === (this.undoToastEl ?? el) ? undoToastParts : null;
        const last = undo?.[undo.length - 1];
        if (undo && last?.parentElement) {
            last.after(btn);
            undo.push(btn);
        } else {
            el.appendChild(btn);
        }
    },

    /** Remove the Undo toast (if any) and cancel its countdown. */
    dismissUndoToast(): void {
        cancelWaiting('undo');
        if (this.undoToastTimer) { clearTimeout(this.undoToastTimer); this.undoToastTimer = null; }
        const el = this.undoToastEl;
        this.undoToastEl = null;
        if (!el) return;
        // "Undo" leaves a message carrying it; the message (or what waits under it) shows on
        removeLender('undo');
        el.classList.remove('show');
        setTimeout(() => {
            el.remove();
            // The panel takes the room back.
            this.positionResearchChanges();
        }, 200);
    },

    // ---- UNDO / REDO ----
    /**
     * Undo the last data mutation of the active tree and re-render. Shows a
     * toast describing what was undone; silent when there is nothing to undo.
     */
    performUndo(): void {
        this.dismissUndoToast();
        // View mode (spec 153 §11): no step back, the notice with Edit (keys, the sheet, a satellite's forwarded step).
        if (!guardEdit()) return;
        // A locked tree is read-only: say why nothing happens (review S21); a list's step
        // while following a research goes (N2).
        if (DataManager.undoLocked('undo') && !DataManager.isViewMode() && DataManager.canUndo()) {
            this.showToast(strings.storageSafety.treeLocked);
            return;
        }
        const result = DataManager.undo();
        if (!result) return;
        syncMergeHold(DataManager.getCurrentTreeId()!, DataManager.getData());   // a merge undone or back (spec 134 §11)
        void TreeRenderer.renderAsync();
        // Undo can add/remove/rename people — the picker's cached list too.
        this.refreshSearch();
        this.refreshUndoRedoToolbar();  // R3
        this.materialsTreeChanged();    // attachments brought back or gone again
        this.placesManagerTreeChanged();
        this.housesWindowTreeChanged();
        this.sourceSplitTreeChanged();  // the Sources manager's lines, an open split dialog
        this.citationsTreeChanged();    // an open source viewer's citation bar (spec 095 R9)
        this.showToast(strings.undo.undone(result.description), 3000, { kind: 'undo-result' });
    },

    /** Replay the last undone mutation. Symmetric to performUndo(). */
    performRedo(): void {
        this.dismissUndoToast();
        if (!guardEdit()) return;
        if (DataManager.undoLocked('redo') && !DataManager.isViewMode() && DataManager.canRedo()) {
            this.showToast(strings.storageSafety.treeLocked);
            return;
        }
        const result = DataManager.redo();
        if (!result) return;
        syncMergeHold(DataManager.getCurrentTreeId()!, DataManager.getData());   // a merge undone or back (spec 134 §11)
        void TreeRenderer.renderAsync();
        this.refreshSearch();
        this.refreshUndoRedoToolbar();  // R3
        this.materialsTreeChanged();
        this.placesManagerTreeChanged();
        this.housesWindowTreeChanged();
        this.sourceSplitTreeChanged();  // the Sources manager's lines, an open split dialog
        this.citationsTreeChanged();
        this.showToast(strings.undo.redone(result.description), 3000, { kind: 'undo-result' });
    },

});
