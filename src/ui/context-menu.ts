/**
 * Context menu shown when clicking a person card, plus the shared per-person
 * action model (also used by the bottom sheet — see bottom-sheet.ts).
 * The action LIST and the DISPATCH are shared; only the markup differs.
 * Split from the original UIClass; see src/ui/module.ts for the pattern.
 */

import { slideshowItemsOf } from './slideshow-dialog.js';
import type { SlideshowSource } from '../slideshow-items.js';
import { researchOpenMark } from './research-open-mark.js';
import { showcaseOffAttrs } from './sample-why.js';
import type { ResearchShowcaseAction } from '../research-link.js';
import { DataManager } from '../data.js';
import { newestScopeReport } from '../tree-health.js';
import { TreeRenderer } from '../renderer.js';
import { strings } from '../strings.js';
import { PartnershipId, Person, PersonId, RelationType } from '../types.js';
import { uiModule } from './module.js';
import { isCoarsePointer } from './bottom-sheet.js';
import { isTabletOrMobile } from '../breakpoints.js';
import { fitFlyout, FLYOUT_MARGIN } from './flyout.js';
import { shownName, shownNameFull, nameHtml } from '../person-name.js';
import { displayYear } from '../dates.js';
import { inBirthOrder } from '../marriage-order.js';
import { menuOffersLineJumps } from '../card-tap.js';
import { personStoryChapterCount } from '../story-text.js';
import { LineageIndex, RodId, realRodMembers, rodOf, spouseRodsOf } from '../lineage.js';
import { rodIndex } from './rod-view.js';
import { clearSelection, getSelection, setSelection } from './view-selection-ui.js';
import { decodeSelectionRef, encodeSelectionRef, selectionPersonIds, type SelectionRef } from '../view-selection.js';
import { getWindowRole } from '../windows/window-role.js';
import { satelliteResearchMenu, WIN_RESEARCH_PREFIX } from '../windows/window-research-menu.js';
import { isBulkBubbleOpen, runBulkFamily } from './bulk-family-ui.js';
import { personListAlertRow, personListMenuRows } from './person-list-add.js';
import { canGiftTree, giftMenuMeta } from './gift-tree-ui.js';
import type { FanMenuSpec } from './fan-view.js';

/** The menu action of a row that moves the view to a child drawn elsewhere (+ the child's id). */
const CHILD_ELSEWHERE_ACTION = 'child-elsewhere:';
/** The menu actions of the "↗ Go to …" rows (a card's line-link tabs, round 6 §40). */
const LINE_JUMP_PARENTS_ACTION = 'line-jump-parents';
const LINE_JUMP_CHILDREN_ACTION = 'line-jump-children';
/** The menu action of a name under "∞ Other partners" (+ the marriage's id, round 7 §50). */
const PARTNER_HERE_ACTION = 'partner-here:';
/** The rows of "Select ›" (+ the encoded selection, spec 098 §2): a family line, the ancestors, the descendants. */
const SELECT_ACTION = 'select:';
/** The row "Select ›" itself (its submenu). */
const SELECT_MENU_ACTION = 'select';
/** "Tree slideshow ›" of a person: its family line, ancestors, descendants (spec 056 §2). */
const SLIDESHOW_ACTION = 'slideshow:';
const SLIDESHOW_MENU_ACTION = 'slideshow';
/** "Clear the selection" under it, the person being in the window's selection. */
const SELECT_CLEAR_ACTION = 'select-clear';
/** The menu actions of children and siblings at once (src/bulk-family.ts): expand, collapse the standing step. */
export const BULK_FAMILY_ACTION = 'bulk-family';
export const BULK_FAMILY_OFF_ACTION = 'bulk-family-off';

/** One entry in the person action menu (context menu / bottom sheet). */
export interface PersonMenuAction {
    action: string;
    label: string;
    danger?: boolean;
    /** Render a divider before this item (starts a new group). */
    divider?: boolean;
    /** Quiet right-aligned detail (the number of sources). */
    meta?: string;
    /** Accessible name when the visible label and meta read badly together. */
    ariaLabel?: string;
    /** A section heading rendered before this item (not clickable). */
    header?: string;
    /** "ai": the AI label (the action starts a paid agent). */
    badge?: 'ai';
    /** Opens the research (its mark, §6: after the AI label). */
    external?: boolean;
    /** A small warm label at the end ("1 conflict"). */
    tag?: string;
    /** It is already so (quiet look, a green word at the end: "already active"). */
    state?: string;
    /** A small line under the label ("Paused · restart"). */
    note?: string;
    /** Opens a second level (desktop flyout, bottom-sheet page). */
    submenu?: PersonMenuAction[];
    /** A drawn sign before the label (trusted markup: a list's kind icon). */
    iconHtml?: string;
    /** A quiet note, not an action (under the lists: automatic lists fill themselves). */
    hint?: boolean;
    /** A grid of buttons instead of a row (the "Add" group). */
    chips?: PersonMenuAction[];
    /** A state line, not an action (a ghost's "Linked in the view only · H0022 B", with its mark). */
    caption?: boolean;
    /** The row's label in a stronger weight (a ghost's "Unlink"). */
    strong?: boolean;
    /** Greyed and not run, still read out (`aria-disabled`): "Edit" while following a research. */
    disabled?: boolean;
    /** A main action of the showcase's research (with `disabled`): greyed with its mark, a click says why (spec 143 K4.1). */
    showcase?: ResearchShowcaseAction;
    /** Faded (with `disabled`): the research's rows of a satellite while the main window is closed (spec 079 §2). */
    dim?: boolean;
    /** A section's heading before the item's own heading (a satellite's "Research · runs in the main window"). */
    section?: string;
    /** Looks like a link (the "Stop following" under a greyed "Edit"). */
    link?: boolean;
    /** Above everything else, also above the bottom sheet's tiles (a ghost's own block). */
    lead?: boolean;
    /** In the bottom sheet right under the tiles (where "Focus" is), not with the rows below "Add". */
    sheetTop?: boolean;
    /** A quiet line under the row in the bottom sheet only (the siblings shown: through which parents). */
    sheetNote?: string;
    /**
     * What the row does, marked as the card's tabs mark it (§2): shows in
     * place (▸), hides what it showed (▾, "placeOpen"), focuses (◎), or moves
     * the view to a card elsewhere (its ↗ stays at the end; the mark column
     * stays empty).
     */
    kind?: 'place' | 'placeOpen' | 'focus' | 'jump';
    /**
     * A research direction the person is in (spec 038 §5.1): its kind's
     * glyph before the name, the name drawn as a link ('' = the "and {n}
     * more" row: the glyph's column empty).
     */
    glyph?: string;
}

/** Rows that move a chart, its focus or its view: a satellite's Table has no chart to move (spec 079 K1). */
function isChartRow(a: PersonMenuAction): boolean {
    return !!a.kind || !!a.lead || a.action === LINE_JUMP_PARENTS_ACTION || a.action === LINE_JUMP_CHILDREN_ACTION
        || a.action === 'toggle-children' || a.action === BULK_FAMILY_ACTION || a.action === BULK_FAMILY_OFF_ACTION;
}

/**
 * Rows a satellite never offers (spec 079 §2): the view links (views of the
 * main window's research) and stop following (its research, its bridge).
 * "Select ›" stays: a satellite has a selection of its own (spec 098 §7).
 */
function isMainWindowRow(a: PersonMenuAction): boolean {
    return a.action.startsWith('view-link-') || a.action === 'live-stop';
}

/**
 * The person menu as this window offers it. A satellite shows one view at
 * a time (K2): on a chart its rows stay (Focus, Descendants, the rows shown
 * in place, the jumps — they change this window only); in its Table the
 * rows of the chart are not there. The rows of the main window's research
 * views never are.
 */
function forWindow(items: PersonMenuAction[]): PersonMenuAction[] {
    if (getWindowRole() !== 'satellite') return items;
    const table = TreeRenderer.getViewMode() === 'table';
    const out = items.filter(a => !isMainWindowRow(a) && !(table && isChartRow(a)));
    return out.map((a, i) => (i === 0 && a.divider ? { ...a, divider: false } : a));
}

/** The person menu with the rows of the view links: a ghost's block on top, the rest right after "Focus". */
function withViewLinkRows(items: PersonMenuAction[], vl: { head: PersonMenuAction[]; afterFocus: PersonMenuAction[] }): PersonMenuAction[] {
    let out = items;
    if (vl.afterFocus.length > 0) {
        const at = out.findIndex(a => a.action === 'focus') + 1;
        out = [...out.slice(0, at), ...vl.afterFocus, ...out.slice(at)];
    }
    if (vl.head.length > 0) out = [...vl.head, ...out.map((a, i) => (i === 0 ? { ...a, divider: true } : a))];
    return out;
}

/**
 * A second level of the person menu, or what stands in for it: nothing for
 * no items, the item itself for one (a submenu of one is not worth the
 * click), else a row that opens them — carrying the tag of "What the
 * research knows", so the count does not hide behind the chevron.
 */
export function submenuRow(action: string, label: string, items: PersonMenuAction[]): PersonMenuAction[] {
    if (items.length === 0) return [];
    // One row alone comes up a level, unless it needs its heading ("In direction").
    if (items.length === 1 && items[0].glyph === undefined) return [{ ...items[0], divider: false, header: undefined }];
    const tag = items.find(i => i.action === 'research-knows')?.tag;
    return [{ action, label, submenu: items, tag, ariaLabel: tag ? `${label}, ${tag}` : undefined }];
}

/** A group of rows: a divider before the first. */
function group(items: PersonMenuAction[]): PersonMenuAction[] {
    return items.map((a, i) => (i === 0 ? { ...a, divider: true } : a));
}

/**
 * "◎ Select ›" (spec 098 §2, 1g): one row whose submenu offers the person's
 * family lines (the birth line first, then the lines they married into, each
 * with at least two real members; "birth" / "wife" or "husband" beside them
 * when there are two or more), a divider, then the person's ancestors and
 * descendants with their counts (left out when there are none beyond the
 * person), and the person's family (circle 1, spec 164 §8). When the person is in the window's selection, "Clear the
 * selection" follows the row. Views only: offered in every variant of the menu.
 */
export function selectionMenuRows(index: LineageIndex, labels: ReadonlyMap<RodId, string>, personId: PersonId, selected: SelectionRef | null): PersonMenuAction[] {
    const person = index.data.persons[personId];
    if (!person || person.isPlaceholder) return [];
    const s = strings.selection;
    const shown = (id: RodId): boolean => realRodMembers(index, id).length >= 2;
    const own = rodOf(index, personId);
    const birth = own && shown(own) ? own : null;
    const married = spouseRodsOf(index, personId).filter(id => id !== own && shown(id));
    const ids = [...(birth ? [birth] : []), ...married];
    const r = strings.rodView;
    const spouseMeta = person.gender === 'female' ? r.wife : person.gender === 'male' ? r.husband : undefined;
    const label = (id: RodId): string => labels.get(id) ?? index.rods.get(id)?.surname ?? '';
    const rows: PersonMenuAction[] = ids.map(id => ({
        action: SELECT_ACTION + encodeSelectionRef({ kind: 'rod', rodId: id }), label: s.menuRod(label(id)), kind: 'focus' as const,
        ...(ids.length >= 2 ? { meta: id === birth ? r.birth : spouseMeta } : {}),
    }));
    const kin: PersonMenuAction[] = [];
    for (const kind of ['ancestors', 'descendants'] as const) {
        const ref: SelectionRef = { kind, personId };
        const found = selectionPersonIds(index.data, index, ref);
        const n = found ? found.size - (found.has(personId) ? 1 : 0) : 0;
        if (n <= 0) continue;
        kin.push({
            action: SELECT_ACTION + encodeSelectionRef(ref), label: kind === 'ancestors' ? s.menuAnc : s.menuDes, kind: 'focus',
            meta: String(found!.size),
        });
    }
    // A person's family (spec 164 §8): circle 1, when there is someone besides the person.
    const fam: SelectionRef = { kind: 'family', personId };
    const famIds = selectionPersonIds(index.data, index, fam);
    if (famIds && famIds.size - (famIds.has(personId) ? 1 : 0) > 0) {
        kin.push({ action: SELECT_ACTION + encodeSelectionRef(fam), label: s.menuFam, kind: 'focus', meta: String(famIds.size) });
    }
    const sub = [...rows, ...kin.map((a, i) => (i === 0 && rows.length > 0 ? { ...a, divider: true } : a))];
    const out: PersonMenuAction[] = sub.length ? [{ action: SELECT_MENU_ACTION, label: s.menuSub, submenu: sub, kind: 'focus' }] : [];
    if (selected && selectionPersonIds(index.data, index, selected)?.has(personId)) {
        out.push({ action: SELECT_CLEAR_ACTION, label: s.clear, kind: 'focus' });
    }
    return out;
}

/** Label (+ the quiet right-aligned meta, AI label, the research's mark) of a person menu item, escaped. */
export function menuItemBody(a: PersonMenuAction): string {
    const e = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const tail = (a.meta ? `<span class="menu-item-meta" aria-hidden="true">${e(a.meta)}</span>` : '')
        + (a.tag ? `<span class="menu-item-tag" aria-hidden="true">${e(a.tag)}</span>` : '')
        + (a.badge === 'ai'
            ? `<span class="research-ai-badge menu-item-badge" title="${e(strings.research.aiCostHint)}" aria-hidden="true">${e(strings.research.aiBadge)}</span>`
            : '')
        + (a.state ? `<span class="menu-item-state">${e(a.state)}</span>` : '')
        + (a.external ? researchOpenMark({ sr: false }) : '')
        + (a.submenu ? '<span class="menu-item-chev" aria-hidden="true">›</span>' : '');
    const label = a.note ? `${e(a.label)}<span class="menu-item-note">${e(a.note)}</span>` : e(a.label);
    // The kind column (§2): an empty span, its mark drawn by the style (index.html .menu-item-kind)
    const kind = (a.kind ? `<span class="menu-item-kind" data-kind="${a.kind}" aria-hidden="true"></span>` : '')
        + (a.iconHtml ? `<span class="menu-item-icon" aria-hidden="true">${a.iconHtml}</span>` : '');
    if (a.glyph !== undefined) {
        const cls = a.glyph ? 'menu-item-label menu-item-line' : 'menu-item-label menu-item-line-more';
        return `<span class="menu-item-glyph" aria-hidden="true">${e(a.glyph)}</span><span class="${cls}">${label}</span>${tail}`;
    }
    return tail || a.note || kind ? `${kind}<span class="menu-item-label">${label}</span>${tail}` : label;
}

/** ` aria-label="…"` when the item carries one. */
/** A greyed row's attributes: the showcase's (its bubble says why) or `aria-disabled`. */
export function menuItemOffAttrs(a: PersonMenuAction): string {
    return (a.showcase ? showcaseOffAttrs(a.showcase, a.label) : '') || ' aria-disabled="true"';
}

export function menuItemAria(a: PersonMenuAction): string {
    return a.ariaLabel ? ` aria-label="${a.ariaLabel.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"` : '';
}

export const contextMenuMethods = uiModule({
    /**
     * The per-person actions, depending on view/lock state. Both the desktop
     * context menu and the bottom sheet build their markup from this.
     * Groups: the person itself (focus / edit / sources / story / descendants)
     * → "Add" (a grid of buttons) → kinship and archives → "Research ›" and
     * "More ›" (lock, merge, delete) — about ten rows on the first level.
     */
    getPersonMenuActions(personId: PersonId, fromCard = false): PersonMenuAction[] {
        const person = DataManager.getPerson(personId);
        if (!person) return [];
        // Opened from the card by touch zoomed out below 0.6 (its jump tabs do not jump there): the jumps on top.
        const jumps = fromCard && menuOffersLineJumps() ? this.lineJumpRows(personId) : [];
        if (jumps.length > 0) {
            const rest = this.getPersonMenuActions(personId);
            return [...jumps, ...rest.map((a, i) => (i === 0 ? { ...a, divider: true } : a))];
        }
        const c = strings.contextMenu;
        // Read-only: an embedded file's view mode or locked local data.
        const isViewMode = DataManager.isReadOnly();
        const isPersonLocked = DataManager.isPersonLocked(personId);
        const isTreeLocked = DataManager.isTreeLocked();

        // Looking at the person's sources and story without opening the edit
        // form. Read-only / locked: only when there is something to show; in
        // normal mode "Sources" always (its dialog is the quick way to cite).
        const sourceCount = this.personSourceCount(personId);
        // The person's own story or a couple's (the reader shows both).
        const hasOwnStory = !!person.story?.text?.trim();
        const storyChapters = personStoryChapterCount(DataManager.getData(), person);
        const hasStory = storyChapters > 0;
        const readItems = (always: boolean): PersonMenuAction[] => {
            const out: PersonMenuAction[] = [];
            if (always || sourceCount > 0) {
                out.push({
                    action: 'sources', label: c.showSources,
                    meta: sourceCount > 0 ? String(sourceCount) : undefined,
                    ariaLabel: sourceCount > 0 ? strings.personSources.countSr(sourceCount) : undefined,
                });
            }
            // The person's materials (attachments and the research's files), right under Sources.
            const materials = this.personMaterialsCount(personId);
            if (materials > 0) out.push({ action: 'materials', label: strings.materials.menu, meta: String(materials) });
            // The reader's chapters (the own story and one per couple's) as the meta from two up;
            // a couple's story alone: the item is named after it (spec 027 §5.5).
            if (hasStory) {
                out.push({
                    action: 'story', label: hasOwnStory ? c.showStory : strings.personPage.story.titleCouple,
                    ...(storyChapters >= 2 ? { meta: String(storyChapters), ariaLabel: strings.personPage.story.menuSr(storyChapters) } : {}),
                });
            }
            return out;
        };

        // "Research ›" (on every variant of the menu: nothing there changes the app). A satellite
        // window shows the main window's rows, run there (spec 079 §2, 2g).
        const satResearch = satelliteResearchMenu();
        const research = satResearch
            ? satResearch.rows(personId)
            : submenuRow('research', strings.research.personSection, this.researchRowsBesideSignals(personId));
        // A satellite's rows stand last, under their own heading (not in a group with "More ›").
        const researchInGroup = satResearch ? [] : research;
        const researchAfter = satResearch ? research : [];

        // Linked in the view only: never a change of the data, so offered in every variant.
        const vl = this.personViewLinkMenu(personId);
        // The siblings and the children in place (the card's tabs, in their order), by "Focus"
        // in every variant (the view only).
        const inPlace: PersonMenuAction[] = [
            ...this.parentsRows(personId),
            ...this.siblingsRows(personId),
            ...(TreeRenderer.canToggleChildren(personId) ? [{
                action: 'toggle-children', sheetTop: true,
                label: TreeRenderer.isChildrenShown(personId) ? strings.focus.hideChildrenHere : c.showChildrenHere,
                kind: TreeRenderer.isChildrenShown(personId) ? 'placeOpen' as const : 'place' as const,
            }] : []),
            ...this.otherPartnersRows(personId),
            // Under the single rows it sums up, the card's own tabs' rows kept together
            ...this.bulkFamilyRows(personId),
        ];
        const children: PersonMenuAction[] = [...inPlace, ...this.elsewhereRows(personId)];
        // "Select ›" (spec 098 §2): a view, so in every variant, after the person's own rows.
        const { index, labels } = rodIndex();
        const showRows = this.slideshowRows(personId);
        const rodRows = selectionMenuRows(index, labels, personId, getSelection().ref);
        // View mode (spec 153 §2): reading and the view only — no edits, no research or archive
        // actions, no lists or gifts, no view links (the stricter variant), "What the research
        // knows" only where it wrote something, without the count of open conflicts.
        if (DataManager.isBrowse()) {
            const materials = this.personMaterialsCount(personId);
            const knows = this.personResearchKnows(personId);
            return forWindow([
                { action: 'focus', label: c.focus, kind: 'focus' },
                ...(hasStory ? [{
                    action: 'story', label: hasOwnStory ? c.showStory : strings.personPage.story.titleCouple,
                    ...(storyChapters >= 2 ? { meta: String(storyChapters), ariaLabel: strings.personPage.story.menuSr(storyChapters) } : {}),
                }] : []),
                ...(sourceCount > 0 ? [{
                    action: 'sources', label: c.showSources, meta: String(sourceCount),
                    ariaLabel: strings.personSources.countSr(sourceCount),
                }] : []),
                ...(materials > 0 ? [{ action: 'materials', label: strings.materials.menu, meta: String(materials) }] : []),
                { action: 'relationship', label: c.relationship },
                ...showRows,
                ...(knows ? [{ action: 'research-knows', label: knows.label }] : []),
                ...group([...inPlace, ...rodRows]),
            ]);
        }
        // Give a family tree… (spec 093): a person with family; the quiet date of the last package made.
        const giftRows: PersonMenuAction[] = !isViewMode && canGiftTree(personId)
            ? [{ action: 'gift-tree', label: strings.giftTree.menu, ...(giftMenuMeta(personId) ? { meta: giftMenuMeta(personId) } : {}) }]
            : [];
        if (isViewMode) {
            return forWindow(withViewLinkRows([
                { action: 'focus', label: c.focus, kind: 'focus' },
                ...children,
                ...readItems(false),
                ...rodRows,
                ...group([
                    { action: 'relationship', label: c.relationship },
                    { action: 'archives', label: c.archives },
                    ...showRows,
                ]),
                ...group(research),
            ], vl));
        }
        if (isPersonLocked) {
            return forWindow(withViewLinkRows([
                { action: 'focus', label: c.focus, kind: 'focus' },
                ...children,
                // Read-only look at the record (the edit form in its locked mode).
                { action: 'view', label: c.view },
                // Following a research: "Edit" greyed with why, and the way out (063 U3 A5).
                ...(DataManager.isLiveFollowing() ? [
                    { action: 'edit-following', label: c.edit, note: c.editFollowing, disabled: true, sheetTop: true },
                    { action: 'live-stop', label: strings.research.stop, link: true, sheetTop: true },
                ] : []),
                ...readItems(false),
                ...rodRows,
                ...group([...giftRows, ...showRows, ...personListAlertRow(personId), ...personListMenuRows(personId)]),
                ...group([
                    ...researchInGroup,
                    ...(isTreeLocked ? [] : [{ action: 'toggle-lock', label: strings.lock.unlockPerson }]),
                ]),
                ...researchAfter,
            ], vl));
        }
        const chip = (action: string, label: string, ariaLabel: string): PersonMenuAction => ({ action, label, ariaLabel });
        return forWindow(withViewLinkRows([
            { action: 'focus', label: c.focus, kind: 'focus' },
            ...children,
            { action: 'edit', label: c.edit },
            ...readItems(true),
            { action: 'descendants', label: c.showDescendants, kind: 'focus' },
            ...rodRows,
            {
                action: 'add', label: c.addSection, header: c.addSection, divider: true, chips: [
                    ...(DataManager.parentSlotFree(person.id) ? [chip('parent', c.chipParent, c.addParent)] : []),
                    chip('partner', c.chipPartner, c.addPartner),
                    chip('child', c.chipChild, c.addChild),
                    chip('sibling', c.chipSibling, c.addSibling),
                    chip('add-family', c.chipFamily, strings.familyWizard.menu),
                ],
            },
            ...group([
                { action: 'relationship', label: c.relationship },
                { action: 'archives', label: c.archives },
                ...giftRows,
                ...showRows,
                ...personListAlertRow(personId),
                ...personListMenuRows(personId),
            ]),
            ...group([
                ...researchInGroup,
                ...submenuRow('more', c.more, [
                    { action: 'toggle-lock', label: strings.lock.lockPerson },
                    { action: 'merge', label: `${strings.personMerge.mergeWith}…` },
                    { action: 'delete', label: c.delete, danger: true, divider: true },
                ]),
            ]),
            ...researchAfter,
        ], vl));
    },

    /**
     * "↗ Go to {names}" (round 6 §40): a row for each of the card's
     * line-link tabs, in the card's order ("parents ↗" before "child ↗"),
     * that does what the tab does from 0.6 on — the view glides to the
     * other end of the left-out line, the tree stays. On top of the menu,
     * the bottom sheet's tiles too.
     */
    lineJumpRows(personId: PersonId): PersonMenuAction[] {
        const person = DataManager.getPerson(personId);
        if (!person) return [];
        const self = shownNameFull(person, '?');
        return TreeRenderer.lineJumpsOf(personId).flatMap(({ kind, ids }) => {
            const names = ids.map(id => DataManager.getPerson(id)).filter((p): p is Person => p !== null).map(p => shownName(p, '?'));
            if (names.length === 0) return [];
            const aria = kind === 'linkParents' ? strings.focus.linkParentsAria
                : kind === 'linkChild' ? strings.focus.linkChildAria : strings.focus.linkChildrenAria;
            return [{
                action: kind === 'linkParents' ? LINE_JUMP_PARENTS_ACTION : LINE_JUMP_CHILDREN_ACTION,
                label: strings.focus.menuJumpTo(names), ariaLabel: aria(self), lead: true,
            }];
        });
    },

    /**
     * The parents in place (the card's "▸ parents" of an ancestor at the edge
     * of the depth, §4): "Show parents here", or once they are shown "Hide
     * the parents shown here".
     */
    parentsRows(personId: PersonId): PersonMenuAction[] {
        if (!TreeRenderer.canToggleParents(personId)) return [];
        const shown = TreeRenderer.isParentsShown(personId);
        return [{
            action: 'toggle-parents', sheetTop: true,
            label: shown ? strings.focus.hideParentsHere : strings.focus.showParentsHere,
            kind: shown ? 'placeOpen' : 'place',
        }];
    },

    /**
     * The siblings in place (the card's "▸ siblings" with a parent in view,
     * §1): "Show siblings here" with how many it shows, or once they are
     * shown "Hide the siblings shown here" (in the bottom sheet with the
     * parents whose children show them under it).
     */
    siblingsRows(personId: PersonId): PersonMenuAction[] {
        if (!TreeRenderer.canToggleSiblings(personId)) return [];
        if (!TreeRenderer.isSiblingsShown(personId)) {
            const n = TreeRenderer.siblingsToShowCount(personId);
            return [{ action: 'toggle-siblings', sheetTop: true, kind: 'place', label: strings.contextMenu.showSiblingsHere, ...(n > 0 ? { meta: String(n) } : {}) }];
        }
        const via = TreeRenderer.siblingsShownParents(personId)
            .map(id => DataManager.getPerson(id)).filter((p): p is Person => p !== null).map(p => shownNameFull(p, '?')).join(', ');
        return [{ action: 'toggle-siblings', sheetTop: true, kind: 'placeOpen', label: strings.focus.hideSiblingsHere, ...(via ? { sheetNote: strings.focus.siblingsShownVia(via) } : {}) }];
    },

    /**
     * Children and siblings at once (src/bulk-family.ts), under the rows of
     * the children and the siblings in place: "Expand children and siblings"
     * with how many people it adds and a line of who, or, once the person's
     * step stands with nothing more to add, "Collapse children and siblings"
     * (takes that step back). None outside the family view or with nothing
     * to add and no step.
     */
    bulkFamilyRows(personId: PersonId): PersonMenuAction[] {
        const { state, n } = TreeRenderer.bulkFamilyState(personId);
        if (state === 'offer') {
            return [{
                action: BULK_FAMILY_ACTION, sheetTop: true, kind: 'place', label: strings.bulk.menu,
                meta: `+${n}`, note: strings.bulk.menuSub, ariaLabel: strings.bulk.menuAria(n),
            }];
        }
        if (state === 'on') return [{ action: BULK_FAMILY_OFF_ACTION, sheetTop: true, kind: 'placeOpen', label: strings.bulk.menuOff }];
        return [];
    },

    /**
     * "∞ Other partners ›" (round 7 §50): where the card carries "▸ ∞", a
     * row that opens the names its bubble offers, with the count of each
     * marriage's children ("Anna Nováková · 2 children"); a name does what
     * a click on it in the bubble does (showPartnerHere). Always a second
     * level, one name too, so the row reads the same as the card's tab.
     */
    otherPartnersRows(personId: PersonId): PersonMenuAction[] {
        const items = TreeRenderer.partnersMenuOffers(personId).flatMap(o => {
            const partner = DataManager.getPerson(o.partnerId);
            if (!partner) return [];
            const name = shownName(partner, '?');
            return [{
                action: `${PARTNER_HERE_ACTION}${o.partnershipId}`, kind: 'place' as const,
                label: o.childCount > 0 ? `${name} · ${strings.tooltip.childrenCount(o.childCount)}` : name,
                ariaLabel: strings.focus.partnerShowOneAria(shownNameFull(partner, '?'), o.childCount > 0),
            }];
        });
        if (items.length === 0) return [];
        return [{ action: 'other-partners', label: strings.focus.menuOtherPartners, kind: 'place', sheetTop: true, submenu: items }];
    },

    /**
     * Under the rows in place: the person's siblings (with the siblings tab)
     * and children (with the children tab) the view draws elsewhere in the
     * tree, in the tabs' order (each by birth), each once ("Already in the
     * tree elsewhere"), a row each that moves the view to the card (also
     * right under the bottom sheet's tiles).
     */
    elsewhereRows(personId: PersonId): PersonMenuAction[] {
        const data = DataManager.getData();
        const ids = [
            ...(TreeRenderer.canToggleSiblings(personId) ? inBirthOrder(data, TreeRenderer.siblingsElsewhereOf(personId)) : []),
            ...(TreeRenderer.canToggleChildren(personId) ? inBirthOrder(data, TreeRenderer.childrenElsewhereOf(personId)) : []),
        ];
        return [...new Set(ids)]
            .map(id => DataManager.getPerson(id))
            .filter((p): p is Person => p !== null)
            .map((p, i) => {
                const name = shownName(p, '?');
                const year = displayYear(p.birthDate);
                return {
                    action: `${CHILD_ELSEWHERE_ACTION}${p.id}`, sheetTop: true,
                    label: year ? `${name} *${year}` : name, meta: '↗', kind: 'jump',
                    ariaLabel: strings.focus.childrenElsewhereAria(name),
                    ...(i === 0 ? { header: strings.focus.childrenElsewhereHeader } : {}),
                };
            });
    },

    /**
     * The rows of "Research ›" for a person: what the research knows, then
     * its actions (the directions the person is in first). A satellite
     * window asks the main window for them (spec 079 §2).
     */
    personResearchMenuItems(personId: PersonId): PersonMenuAction[] {
        const isViewMode = DataManager.isReadOnly();
        // "Research ›": what the research knows, then its actions — on every
        // variant of the menu (nothing there changes the app).
        // Always here, even when a signal above the menu (signal-knows) leads to the same dialog:
        // "Research ›" is where it is looked for (Milan, 20 Nov 2026).
        const knows = this.personResearchKnows(personId);
        const researchActions = this.personResearchActions(personId);
        // Files about the person, to the research (right after what it knows).
        // In an archive whose materials are shown: "Add material…" (it is kept, not sent to an agent).
        const addsMaterial = this.materialsListOn() && !!this.materialsContext() && !this.materialsContext()?.agent;
        const material: PersonMenuAction[] = !isViewMode && this.materialAvailable()
            ? [{ action: 'research-material', label: addsMaterial ? strings.material.add : strings.material.send }] : [];
        // Read a document about the person: right under the material, only when reading can start now.
        if (!isViewMode && this.readDocumentReady()) {
            material.push({ action: 'research-read', label: strings.read.menuPerson, note: strings.read.menuSub, badge: 'ai' });
        }
        const head = [...(knows ? [knows] : []), ...material];
        // The directions the person is in, first, a line under them (spec 038 §5.1 a).
        const inLine = this.personInLineItems(personId);
        const rest = [
            ...head,
            ...researchActions.map((a, i) => (i === 0 && head.length ? { ...a, divider: true } : a)),
        ];
        return [
            ...inLine,
            ...rest.map((a, i) => (i === 0 && inLine.length ? { ...a, divider: true } : a)),
        ];
    },

    /**
     * "Research ›" in the person menu: its rows, except "What the research
     * knows" standing alone (no submenu, e.g. on a phone) right beside the
     * signal that leads to the same dialog (signal-knows): not twice in a row.
     */
    researchRowsBesideSignals(personId: PersonId): PersonMenuAction[] {
        const items = this.personResearchMenuItems(personId);
        if (items.length !== 1 || items[0].action !== 'research-knows') return items;
        const signals = TreeRenderer.cardSignalsFor(personId);
        return signals && (signals.conflicts > 0 || signals.question) ? [] : items;
    },

    /**
     * The Fan's "Select ›" (spec 166 N7): the rows of the tree's person menu
     * (selectionMenuRows, spec 098 §2, spec 164 §8) with their actions, the
     * same code: the flyout's rows and "Clear the selection" after it.
     */
    fanSelectionMenuItems(personId: PersonId): FanMenuSpec['items'] {
        const { index, labels } = rodIndex();
        const run = (action: string) => () => this.runPersonMenuAction(personId, action);
        return selectionMenuRows(index, labels, personId, getSelection().ref).map(a => ({
            id: a.action === SELECT_CLEAR_ACTION ? 'select-clear' as const : 'select' as const,
            label: a.label,
            run: run(a.action),
            ...(a.submenu ? {
                submenu: a.submenu.map(r => ({ label: r.label, run: run(r.action), ...(r.meta ? { meta: r.meta } : {}), ...(r.divider ? { divider: true } : {}) })),
            } : {}),
        }));
    },

    /** "Tree slideshow ›" (spec 056 §2): what starts from this person, with the number of people; a scope of one is greyed. */
    slideshowRows(personId: PersonId): PersonMenuAction[] {
        const data = DataManager.getData();
        const person = data.persons[personId];
        if (!person || person.isPlaceholder) return [];
        const s = strings.slideshow;
        const { index, labels } = rodIndex();
        const livingIds = new Set<PersonId>();
        const own = rodOf(index, personId);
        const row = (action: string, label: string, source: SlideshowSource): PersonMenuAction => {
            const n = slideshowItemsOf(source, 'full', livingIds, () => []).items.length;
            return { action: SLIDESHOW_ACTION + action, label, meta: String(n), ...(n < 2 ? { disabled: true } : {}) };
        };
        const sub = [
            ...(own ? [row('rod', s.scopeRod(labels.get(own) ?? index.rods.get(own)?.surname ?? ''), { kind: 'persons', scope: 'rod', rodId: own })] : []),
            row('ancestors', s.scopeAncShort, { kind: 'persons', scope: 'ancestors', personId }),
            row('descendants', s.scopeDesShort, { kind: 'persons', scope: 'descendants', personId }),
        ];
        return sub.some(r => !r.disabled) ? [{ action: SLIDESHOW_MENU_ACTION, label: s.personMenu, submenu: sub }] : [];
    },

    /** Run a person menu action (shared by context menu + bottom sheet). */
    runPersonMenuAction(personId: PersonId, action: string): void {
        if (action.startsWith(WIN_RESEARCH_PREFIX)) {
            satelliteResearchMenu()?.run(personId, action.slice(WIN_RESEARCH_PREFIX.length));
            return;
        }
        if (action.startsWith('view-link-')) {
            this.runViewLinkMenuAction(personId, action);
            return;
        }
        if (action.startsWith('research-in-line')) {
            this.runPersonInLine(action);
            return;
        }
        if (this.runPersonListAction(personId, action)) return;
        if (action === LINE_JUMP_PARENTS_ACTION || action === LINE_JUMP_CHILDREN_ACTION) {
            TreeRenderer.jumpAlongLine(personId, action === LINE_JUMP_PARENTS_ACTION);
            return;
        }
        if (action.startsWith(PARTNER_HERE_ACTION)) {
            void TreeRenderer.showPartnerHere(personId, action.slice(PARTNER_HERE_ACTION.length) as PartnershipId);
            return;
        }
        if (action.startsWith(CHILD_ELSEWHERE_ACTION)) {
            TreeRenderer.showChildElsewhereStep(action.slice(CHILD_ELSEWHERE_ACTION.length) as PersonId);
            return;
        }
        if (action.startsWith(SLIDESHOW_ACTION)) {
            const scope = action.slice(SLIDESHOW_ACTION.length);
            const own = scope === 'rod' ? rodOf(rodIndex().index, personId) : null;
            if (own) this.startSlideshowOf({ kind: 'persons', scope: 'rod', rodId: own });
            else if (scope === 'ancestors' || scope === 'descendants') this.startSlideshowOf({ kind: 'persons', scope, personId });
            return;
        }
        if (action.startsWith(SELECT_ACTION)) {
            const ref = decodeSelectionRef(action.slice(SELECT_ACTION.length));
            // A person's family: on the Timeline with the axis' scope Selection too (spec 164 §8).
            if (ref?.kind === 'family') this.selectPersonFamily(ref.personId, { ring: 1 }, 'menu');
            else if (ref) setSelection(ref, 'menu');
            return;
        }
        if (action === SELECT_CLEAR_ACTION) {
            clearSelection();
            return;
        }
        switch (action) {
            case 'edit':
            case 'view':
                this.clearDialogStack();
                this.pushDialog('person-modal');
                this.showEditPersonModal(personId);
                break;
            case 'page':
                this.showPersonPage(personId);
                break;
            // "Stop following" under the greyed "Edit" (063 U3 A5): the same stop as the live panel's.
            case 'live-stop':
                this.stopLiveFollow();
                break;
            case 'focus':
                // "Focus" always returns to the family view so the user is not
                // stranded inside the descendants chart. Mode first (no render),
                // then the single setFocus render.
                if (TreeRenderer.getViewMode() === 'descendants') {
                    TreeRenderer.presetViewMode('family');
                }
                TreeRenderer.setFocus(personId);
                break;
            case 'toggle-children':
                void TreeRenderer.toggleChildrenShown(personId);
                break;
            case 'toggle-siblings':
                void TreeRenderer.toggleSiblingsShown(personId);
                break;
            case 'toggle-parents':
                void TreeRenderer.toggleParentsShown(personId);
                break;
            // Touch: the sheet is closed already; a big step asks at the window's bottom.
            case BULK_FAMILY_ACTION:
            case BULK_FAMILY_OFF_ACTION:
                void runBulkFamily(personId, 'a', null, 'bottom');
                break;
            case 'materials':
                this.openPersonMaterialsFromMenu(personId);
                break;
            case 'sources':
                this.clearDialogStack();
                this.pushDialog('person-sources-modal');
                this.showPersonSourcesDialog(personId);
                break;
            case 'story':
                this.clearDialogStack();
                this.pushDialog('person-story-modal');
                this.showPersonStoryDialog(personId);
                break;
            case 'descendants':
                // Set the mode first (no render), then let setFocus do the
                // single render — it fits the descendants chart afterwards.
                TreeRenderer.presetViewMode('descendants');
                TreeRenderer.setFocus(personId);
                break;
            case 'relationship':
                this.showRelationshipCalculator(personId);
                break;
            case 'archives':
                this.showArchiveSearch(personId);
                break;
            case 'gift-tree':
                this.showGiftTree({ personId });
                break;
            case 'parent':
            case 'partner':
            case 'child':
            case 'sibling':
                this.clearDialogStack();
                this.pushDialog('relation-modal');
                this.addRelation(personId, action as RelationType);
                break;
            case 'add-family':
                this.showFamilyWizard(personId);
                break;
            case 'toggle-lock': {
                const p = DataManager.getPerson(personId);
                if (p) {
                    DataManager.updatePerson(personId, { isLocked: !p.isLocked });
                    TreeRenderer.render();
                }
                break;
            }
            case 'merge':
                this.clearDialogStack();
                this.pushDialog('person-merge-modal');
                this.showPersonMergeDialog(personId);
                break;
            case 'delete':
                this.confirmDelete(personId);
                break;
            case 'signal-waiting':
            case 'signal-conflict':
            case 'signal-agent':
                this.openCardSignal(personId, action.slice('signal-'.length));
                break;
            case 'signal-waiting-list':
                // Touch: the person's items in Waiting for you, lit (each answered from its row).
                this.hideContextMenu();
                if (!this.cardSignalInMain(personId, 'waiting-list')) this.showPersonWaitingItems(personId, this.personWaitingItems(personId));
                break;
            case 'signal-story-compare':
                // Nothing to compare here: "Awaiting action" (the main window's in a window of its own).
                if (!this.openWaitingStoryCompare(personId) && !this.cardSignalInMain(personId, 'story-compare')) this.showResearchWaiting();
                break;
            case 'signal-knows':
                this.clearDialogStack();
                this.openPersonResearchKnows(personId);
                break;
            case 'signal-verify':
                this.showVerifyPersonDialog(personId);
                break;
            case 'health-person':
                this.openTreeHealthDialog({ scope: { kind: 'person', id: personId } });
                break;
            case 'health-person-report': {
                // The person's newest report as kept, no new check (spec 184 §4).
                const kept = newestScopeReport(DataManager.getData().healthReports, { kind: 'person', id: personId });
                if (kept) void this.openTreeHealthReport({ scope: { kind: 'person', id: personId }, reportId: kept.id });
                break;
            }
            case 'signal-verify-first':
                this.showVerifyPersonDialog(personId, { prioritize: true });
                break;
            case 'signal-verify-pending':
                this.clearDialogStack();
                this.showPersonResearchDialog(personId);
                break;
            case 'cross-tree':
                this.openCrossTreeOf(personId);
                break;
            case 'research-knows':
                this.clearDialogStack();
                this.showPersonResearchDialog(personId);
                break;
            case 'research-material':
                this.clearDialogStack();
                this.showMaterialDialog({ personId });
                break;
            case 'research-read':
                this.clearDialogStack();
                this.showReadDocumentDialog({ personId });
                break;
            case 'research-review':
            case 'research-ancestors':
            case 'research-descendants':
            case 'research-ask':
                this.runPersonResearchAction(personId, action);
                break;
        }
    },

    /**
     * Markup of person menu rows for the desktop menu and its flyouts: plain
     * rows, the "Add" grid, and rows that open a flyout (data-submenu = the
     * row's index in `items`).
     */
    contextMenuItemsHtml(items: PersonMenuAction[]): string {
        return items.map((a, i) => {
            const divider = a.divider ? '<div class="context-menu-divider"></div>' : '';
            const header = (a.section ? `<div class="menu-section-header win-research-head" role="presentation">${this.escapeHtml(a.section)}</div>` : '')
                + (a.header ? `<div class="menu-section-header" role="presentation">${this.escapeHtml(a.header)}</div>` : '');
            // A state, not an action: read out, never reached by the arrows, nothing to run.
            if (a.hint) return `${divider}${header}<div class="menu-hint" role="note">${this.escapeHtml(a.label)}</div>`;
            if (a.caption) {
                return `${divider}${header}<div class="menu-caption" role="menuitem" aria-disabled="true"><span class="view-link-icon" aria-hidden="true"></span><span>${this.escapeHtml(a.label)}</span></div>`;
            }
            if (a.chips) {
                return `${divider}${header}<div class="menu-chip-grid" role="group" aria-label="${this.escapeHtml(a.label)}">`
                    + a.chips.map(ch => `<button type="button" class="context-menu-item menu-chip" role="menuitem" tabindex="-1" data-action="${ch.action}"${menuItemAria(ch)}>${this.escapeHtml(ch.label)}</button>`).join('')
                    + '</div>';
            }
            if (a.submenu) {
                return `${divider}${header}<div class="context-menu-item menu-submenu-row" role="menuitem" tabindex="-1" aria-haspopup="menu" aria-expanded="false" data-submenu="${i}" data-menu="${a.action}"${menuItemAria(a)}>${menuItemBody(a)}</div>`;
            }
            // NB: keep the class value out of the attribute as a whole variable —
            // interpolating a `${... ? ... : ...}` directly inside class="context-menu…"
            // confuses the self-export HTML cleaner's regex once minified.
            const cls = a.danger ? 'context-menu-item danger' : a.strong ? 'context-menu-item is-strong'
                : a.disabled ? 'context-menu-item is-disabled' : a.link ? 'context-menu-item is-link' : 'context-menu-item';
            // Greyed: reached by the arrows and read out, nothing to run (no data-action).
            const dimCls = a.dim ? `${cls} is-dim` : cls;
            if (a.disabled) return `${divider}${header}<div class="${dimCls}" role="menuitem" tabindex="-1"${menuItemOffAttrs(a)}${menuItemAria(a)}>${menuItemBody(a)}</div>`;
            return `${divider}${header}<div class="${cls}" role="menuitem" tabindex="-1" data-action="${a.action}"${menuItemAria(a)}>${menuItemBody(a)}</div>`;
        }).join('');
    },

    showContextMenu(personId: PersonId, event: MouseEvent): void {
        event.preventDefault();
        event.stopPropagation();

        // A satellite asks the main window for the research's rows first (at most RESEARCH_MENU_WAIT_MS).
        const satResearch = satelliteResearchMenu();
        if (satResearch?.needsFetch(personId)) {
            void satResearch.fetch(personId).then(() => this.showContextMenu(personId, event));
            return;
        }

        // View mode (spec 153 §2): the person's detail to read, never the edit menu.
        if (DataManager.isBrowse()) {
            this.showPersonReadDetail(personId, event);
            return;
        }

        // Touch devices and the bottom-navigation regime (≤ 1024px): the person
        // menu opens as a bottom sheet (same action list), like the "More" menu.
        // A floating menu there collided with the bottom bar and the FAB.
        if (isCoarsePointer() || isTabletOrMobile()) {
            this.hideContextMenu();
            this.showPersonBottomSheet(personId, true);
            return;
        }

        this.hideContextMenu();
        const actions = this.getPersonMenuActions(personId, true);
        if (actions.length === 0) return;
        const rect = (event.target as HTMLElement).closest('.person-card')?.getBoundingClientRect() ?? null;
        this.mountPersonMenu(personId, actions, rect, event.clientX, event.clientY);
    },

    /**
     * The floating person menu beside `rect` (the card; or at x, y): its
     * rows, their flyouts, the place between the toolbar and the window's
     * bottom, closing on a click outside. `read`: the view mode's person
     * detail (spec 153 §2) — a dialog with the person to read above the rows.
     */
    mountPersonMenu(personId: PersonId, actions: PersonMenuAction[], rect: DOMRect | null, x: number, y: number,
        read?: { head: string; label: string }): HTMLElement {
        const menu = document.createElement('div');
        menu.className = read ? 'context-menu person-menu vw-detail' : 'context-menu person-menu';
        menu.setAttribute('role', read ? 'dialog' : 'menu');
        if (read) menu.setAttribute('aria-label', read.label);
        // Header names the person the menu acts on (serif, per the Letopis design).
        const person = DataManager.getPerson(personId);
        const personName = person ? shownName(person) : '';
        // The header itself opens the person page (spec 025): a menu item of its
        // own, offered in every mode (read-only, locked tree or person too).
        const header = personName
            ? `<button type="button" class="context-menu-header context-menu-header--page" role="menuitem" data-action="page"`
                + ` aria-label="${this.escapeHtml(strings.personPage.menuAria(personName))}">`
                + `<span class="cmh-name">${person ? nameHtml(person, { former: true }) : this.escapeHtml(personName)}</span>`
                + `<span class="cmh-page" aria-hidden="true">${this.escapeHtml(strings.personPage.menu)} ›</span></button>`
            : '';
        // Items are text-only here (the mobile bottom sheet keeps the glyphs).
        menu.innerHTML = read
            ? `${read.head}<div class="vw-detail-items" role="menu" aria-label="${this.escapeHtml(read.label)}">${this.contextMenuItemsHtml(actions)}</div>`
            : header + this.personSignalsMenuHtml(personId, false, 'context-menu-item') + this.contextMenuItemsHtml(actions);

        // Position menu near click (adjusted after DOM insert)
        menu.style.left = `${rect ? rect.right + 10 : x}px`;
        menu.style.top = `${rect ? rect.top : y}px`;

        const run = (item: HTMLElement): void => {
            const action = item.dataset.action;
            // The detail's links name their own person (a parent, a spouse, a child: focus on them).
            const target = (item.dataset.person as PersonId | undefined) ?? personId;
            // Children and siblings at once: a big step asks in a bubble beside the row, the menu stays under it
            if (action === BULK_FAMILY_ACTION) {
                const hide = () => this.hideContextMenu();
                void runBulkFamily(personId, 'a', item, 'beside', hide).finally(() => item.classList.remove('is-asking'));
                if (isBulkBubbleOpen()) item.classList.add('is-asking');
                else hide();
                return;
            }
            this.hideContextMenu();
            if (action) this.runPersonMenuAction(target, action);
        };
        menu.querySelectorAll<HTMLElement>('.context-menu-item[data-action], .context-menu-header--page, .vw-detail-link[data-action]').forEach(item => {
            item.addEventListener('click', () => run(item));
        });

        // Rows with a second level ("Research ›", "More ›"): a flyout beside
        // the menu, like "Tree:" in the ⋯ menu — on hover (after a moment),
        // click, Enter or →; ← or Esc closes it again.
        let hoverTimer: ReturnType<typeof setTimeout> | null = null;
        const clearHover = (): void => { if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; } };
        const openSubmenu = (row: HTMLElement, focusFirst: boolean): void => {
            clearHover();
            const items = actions[Number(row.dataset.submenu)]?.submenu;
            if (!items) return;
            if (row.classList.contains('submenu-open') && this.contextSubmenu) {
                if (focusFirst) this.contextSubmenu.querySelector<HTMLElement>('.context-menu-item')?.focus();
                return;
            }
            this.closeContextSubmenu();
            const sub = document.createElement('div');
            sub.className = 'context-menu context-submenu';
            sub.setAttribute('role', 'menu');
            sub.setAttribute('aria-label', row.textContent?.replace('›', '').trim() ?? '');
            sub.innerHTML = this.contextMenuItemsHtml(items);
            sub.querySelectorAll<HTMLElement>('.context-menu-item[data-action]').forEach(item => {
                item.addEventListener('click', () => run(item));
            });
            sub.addEventListener('mouseenter', clearHover);
            sub.addEventListener('keydown', (e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'Escape') return;
                // Only the flyout closes; the menu stays (a second Esc closes it).
                e.preventDefault();
                e.stopPropagation();
                this.closeContextSubmenu();
                row.focus();
            });
            row.classList.add('submenu-open');
            row.setAttribute('aria-expanded', 'true');
            document.body.appendChild(sub);
            this.contextSubmenu = sub;
            // Beside the menu (left of it when the right has no room), level
            // with the row, fitted into the window.
            const menuRect = menu.getBoundingClientRect();
            const rowRect = row.getBoundingClientRect();
            const width = sub.offsetWidth;
            const left = menuRect.right + 4 + width <= window.innerWidth - FLYOUT_MARGIN
                ? menuRect.right + 4 : Math.max(FLYOUT_MARGIN, menuRect.left - 4 - width);
            const top = rowRect.top - 8;
            const { shift, maxHeight } = fitFlyout(top, sub.offsetHeight, window.innerHeight);
            sub.style.maxHeight = `${maxHeight}px`;
            sub.style.left = `${left}px`;
            sub.style.top = `${Math.max(FLYOUT_MARGIN, top - shift)}px`;
            if (focusFirst) sub.querySelector<HTMLElement>('.context-menu-item')?.focus();
        };
        menu.querySelectorAll<HTMLElement>('.context-menu-item').forEach(item => {
            const isRow = item.dataset.submenu !== undefined;
            item.addEventListener('mouseenter', () => {
                clearHover();
                if (isRow) {
                    if (!item.classList.contains('submenu-open')) hoverTimer = setTimeout(() => openSubmenu(item, false), 150);
                } else if (this.contextSubmenu) {
                    hoverTimer = setTimeout(() => this.closeContextSubmenu(), 150);
                }
            });
            if (!isRow) return;
            item.addEventListener('click', () => openSubmenu(item, true));
            item.addEventListener('keydown', (e) => {
                if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openSubmenu(item, true);
                } else if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    this.closeContextSubmenu();
                }
            });
        });

        document.body.appendChild(menu);
        this.contextMenu = menu;

        // The menu lives between the toolbar's bottom edge and the window's
        // bottom edge (8px margins) — it never covers the toolbar; a list
        // taller than that space scrolls. Set synchronously so the menu is
        // never painted over the toolbar, then refine the horizontal side.
        const EDGE = 8;
        const toolbarBottom = document.querySelector('.toolbar')?.getBoundingClientRect().bottom ?? 0;
        const minTop = Math.max(EDGE, toolbarBottom + EDGE);
        const maxHeight = Math.max(120, window.innerHeight - EDGE - minTop);
        menu.style.maxHeight = `${maxHeight}px`;
        const place = () => {
            // Layout size, not getBoundingClientRect(): the open animation
            // scales the menu, which would under-report its height.
            const width = menu.offsetWidth;
            const height = menu.offsetHeight;
            const viewportWidth = window.innerWidth;
            const padding = 10;

            let newLeft = parseFloat(menu.style.left);
            let newTop = parseFloat(menu.style.top);

            if (newLeft + width > viewportWidth - padding) {
                newLeft = rect ? rect.left - width - 10 : viewportWidth - width - padding;
            }
            if (newLeft < padding) newLeft = padding;
            const maxTop = window.innerHeight - EDGE - height;
            if (newTop > maxTop) newTop = maxTop;
            if (newTop < minTop) newTop = minTop;

            menu.style.left = `${newLeft}px`;
            menu.style.top = `${newTop}px`;
        };
        place();
        requestAnimationFrame(place);

        // Close menu when clicking/touching outside
        this.contextMenuCloseHandler = (e: Event) => {
            const target = e.target as Node;
            if (this.contextMenu && this.contextMenu.contains(target)) return;
            if (this.contextSubmenu && this.contextSubmenu.contains(target)) return;
            if ((target as Element).closest?.('.person-card')) return;
            // The bubble of a big step of children and siblings at once stands over the menu
            if ((target as Element).closest?.('.bulk-bubble')) return;
            this.hideContextMenu();
        };
        setTimeout(() => {
            document.addEventListener('mousedown', this.contextMenuCloseHandler!, true);
            document.addEventListener('touchstart', this.contextMenuCloseHandler!, true);
        }, 10);
        return menu;
    },

    /** Close the person menu's open flyout (the menu stays). False when none was open. */
    closeContextSubmenu(): boolean {
        if (!this.contextSubmenu) return false;
        this.contextSubmenu.remove();
        this.contextSubmenu = null;
        this.contextMenu?.querySelectorAll('.menu-submenu-row.submenu-open').forEach(row => {
            row.classList.remove('submenu-open');
            row.setAttribute('aria-expanded', 'false');
        });
        return true;
    },

    hideContextMenu(): void {
        this.closeContextSubmenu();
        if (this.contextMenuCloseHandler) {
            document.removeEventListener('mousedown', this.contextMenuCloseHandler, true);
            document.removeEventListener('touchstart', this.contextMenuCloseHandler, true);
            this.contextMenuCloseHandler = null;
        }
        if (this.contextMenu) {
            this.contextMenu.remove();
            this.contextMenu = null;
        }
    },
});
