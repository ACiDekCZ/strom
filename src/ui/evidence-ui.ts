/**
 * "Where evidence is missing" — for every tree, research or not. The tree
 * overview's Quality section counts people without a source, births without a
 * source and line ends (src/stats.ts computeEvidenceGaps); "Show in tree"
 * (src/ui/tree-overview.ts) dims everyone else and
 * frames them, with a pill at the top: "{what} · n", Next › (centres the next
 * one, by generation then name) and × to end. Changes that document a person
 * recount; when nobody is left the mode ends with a toast. Not kept over a
 * reload.
 *
 * "Evidence in tree" frames EVERY card by its evidence level (full solid,
 * partial dashed, none dotted, src/evidence-level.ts) without dimming; its
 * pill counts the three levels, and a count switches to the highlight of that
 * group (with Next ›), a second click back to all three. The same highlight
 * also shows other groups of people (the live research's "changed while
 * watching").
 *
 * The window's selection of people (src/ui/view-selection-ui.ts, spec 098)
 * is a group of kind 'selection': another group covers it and it comes back
 * when that one ends; its × (and Escape) clears the selection, its label
 * opens the choice. It stays up with nobody in it (an empty list, §12).
 */

import { ensureCard } from '../card-drawing.js';
import { canvasBusy } from './canvas-busy.js';
import { confirmBulkFamily } from './bulk-family-ui.js';
import { BULK_CONFIRM_ABOVE } from '../bulk-family.js';
import { DataManager } from '../data.js';
import { CHILDREN_GLOW_MS, TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import { strings } from '../strings.js';
import { PersonId, StromData } from '../types.js';
import { computeEvidenceGaps, EvidenceKind } from '../stats.js';
import { EvidenceLevel, evidenceLevels } from '../evidence-level.js';
import { assignGenerations } from '../generations.js';
import { birthResearchStatus } from '../tree-overview.js';
import { uiModule } from './module.js';
import { clearSelection, getSelection, selectionDataChanged, selectionTextParts, selectionUncovered, setHideOthers } from './view-selection-ui.js';
import { reachAddsAnyone, selectionReach, type SelectionReach } from '../selection-reach.js';
import { overviewChanged } from '../windows/overview-window.js';

/** A highlighted group of people: what it is, who, and where Next › stands. */
interface Highlight {
    kind: EvidenceKind | EvidenceLevel | 'changed' | 'direction' | 'direction-found' | 'ancestorGap' | 'selection' | 'merged' | 'rulePreview';
    label: string;
    ids: PersonId[];
    index: number;
    /** Recount after a change (null: a fixed group). */
    recount: (() => PersonId[]) | null;
    /** A titled group ("Line ends: 41 people"): the title carries the count, the pill adds only "i / n" while stepping. */
    title?: (n: number) => string;
    /** Offer Cite on the current person (default: the groups without a (birth) source). */
    cite?: boolean;
    /** "Back to overview": ends the highlight and reopens where it was started from. */
    returnTo?: () => void;
    /** The back button's text (default "Back to overview"). */
    returnLabel?: string;
    /** People shown faintly beside the group, recounted with it (a lineage's spouses). */
    faint?: () => PersonId[];
    /** Stays up with nobody in it (the window's selection, spec 098 §12). */
    keepEmpty?: boolean;
}

/** One group of people to highlight with the pill (the tree overview's cards and line ends). */
export interface HighlightGroup {
    kind: Highlight['kind'];
    title: (n: number) => string;
    personIds: PersonId[];
    /** Recount after a change (null: a fixed group). */
    recount: (() => PersonId[]) | null;
    cite: boolean;
    returnTo?: () => void;
    /** The back button's text (default "Back to overview"; a rule's preview: "Back to the rule"). */
    returnLabel?: string;
    /** People shown faintly beside the group (neither framed nor dimmed), recounted with it. */
    faint?: () => PersonId[];
    /** Shown with nobody in it, the pill counting 0 and Next unavailable (the window's selection, spec 098 §12). */
    keepEmpty?: boolean;
}

/** The highlight being shown (null: none). */
let evidence: Highlight | null = null;
/** The selection's highlight with its connecting people faint (syncPersonFilter, CH2): the set drawn and who (null: none). */
let connectingHighlight: { ids: ReadonlySet<PersonId>; key: string } | null = null;
/** The Evidence mode: every card framed by its level. */
let levelsMode = false;
let listening = false;

const LEVELS: EvidenceLevel[] = ['full', 'partial', 'none'];

function levelLabel(level: EvidenceLevel): string {
    const s = strings.treeHealth;
    return level === 'full' ? s.evFull : level === 'partial' ? s.evPartial : s.evNone;
}

/** People in the order Next walks them: generation, then name. */
function walkOrder(data: StromData, ids: Iterable<PersonId>): PersonId[] {
    const gen = assignGenerations(data);
    const name = (id: PersonId): string => {
        const p = data.persons[id];
        return `${p?.lastName ?? ''} ${p?.firstName ?? ''}`.trim();
    };
    return [...ids].sort((a, b) => (gen.get(a) ?? 0) - (gen.get(b) ?? 0) || name(a).localeCompare(name(b)));
}

/** The people of one evidence level, in walk order. */
function levelIds(data: StromData, level: EvidenceLevel): PersonId[] {
    const ids: PersonId[] = [];
    for (const [id, l] of evidenceLevels(data)) if (l === level) ids.push(id);
    return walkOrder(data, ids);
}

/** The people of `kind` in `data`, in the order Next walks them: generation, then name. */
export function evidenceIds(data: StromData, kind: EvidenceKind, focus: PersonId | null): PersonId[] {
    return walkOrder(data, computeEvidenceGaps(data, focus)[kind]);
}

/** What the selection's pill counted when it was drawn last ("n/m/view"): selectionDrawnChanged draws it again only on a change. */
let pillCounted = '';

/**
 * The window's selection against the view (spec 189 K1.13 §1.1): `m` its
 * people, `n` those the view draws (cards, also off the screen; the Fan's
 * sectors), `k` the others. The Timeline, the Map and the Table show
 * everyone (k 0).
 */
function selectionCounts(ids: readonly PersonId[]): { n: number; m: number; k: number } {
    const m = ids.length;
    const view = TreeRenderer.getViewMode();
    let drawn: ReadonlySet<PersonId> | null = null;
    if (view === 'family' || view === 'descendants') drawn = TreeRenderer.getVisiblePersonIds({ includeView: true });
    else if (view === 'fan') {
        drawn = new Set([...document.querySelectorAll<HTMLElement>('#fan-chart [data-fan-person]')].map(el => (el.dataset.fanPerson ?? '') as PersonId));
    }
    if (!drawn) return { n: m, m, k: 0 };
    let n = 0;
    for (const id of ids) if (drawn.has(id)) n++;
    return { n, m, k: m - n };
}

/**
 * The paths that join the selection's people to the focus in the Family
 * view (spec 189 K1.13 §1.2), from the people it draws without "Hide others".
 */
function familyReach(ids: readonly PersonId[]): SelectionReach {
    return selectionReach(DataManager.getData(), ids, TreeRenderer.getFocusPersonId(), TreeRenderer.drawnWithoutPersonFilter(),
        { allPartners: TreeRenderer.showsAllPartnerships() });
}

/** The pill just came up: the tree pans so that it covers no card (the focus kept in the view). */
function cardsClearOfPill(): void {
    ZoomPan.keepCardsClearOfPills(TreeRenderer.getFocusPersonId());
}

export const evidenceUiMethods = uiModule({
    listenForEvidenceChanges(): void {
        if (listening) return;
        listening = true;
        window.addEventListener('strom:data-changed', () => this.refreshEvidenceHighlight());
        window.addEventListener('strom:tree-switched', () => this.refreshEvidenceHighlight());
    },

    /**
     * Highlight a group of people (dim the rest) with the pill; nobody: a toast.
     * `quiet`: the group followed a filter, nobody asked for it anew (the
     * overview's own window then does not bring the main window forward).
     */
    startPersonHighlight(kind: Highlight['kind'], label: string, ids: PersonId[], recount: (() => PersonId[]) | null, _opts?: { quiet?: boolean }): void {
        this.listenForEvidenceChanges();
        if (ids.length === 0) {
            this.showToast(strings.treeHealth.highlightDone, 4000);
            return;
        }
        if (!LEVELS.includes(kind as EvidenceLevel)) levelsMode = false;
        evidence = { kind, label, ids, index: -1, recount };
        TreeRenderer.setEvidenceLevels(null);
        TreeRenderer.setEvidenceHighlight(new Set(ids));
        this.renderEvidencePill();
        cardsClearOfPill();
        this.syncPersonFilter();
    },

    /**
     * Highlight a titled group: the pill shows "{title}", "i / n" while
     * stepping, Next ›, Cite (only when `cite`), "Back to overview" (with
     * `returnTo`) and ×. Nobody in it: a toast.
     */
    highlightGroup(group: HighlightGroup): void {
        this.listenForEvidenceChanges();
        if (group.personIds.length === 0 && !group.keepEmpty) {
            this.showToast(strings.treeHealth.highlightDone, 4000);
            return;
        }
        levelsMode = false;
        evidence = {
            kind: group.kind, label: group.title(group.personIds.length), ids: [...group.personIds], index: -1,
            recount: group.recount, title: group.title, cite: group.cite, returnTo: group.returnTo, returnLabel: group.returnLabel, faint: group.faint,
            keepEmpty: group.keepEmpty,
        };
        TreeRenderer.setEvidenceLevels(null);
        TreeRenderer.setEvidenceHighlight(new Set(evidence.ids), group.faint ? new Set(group.faint()) : null, group.kind === 'selection');
        this.renderEvidencePill();
        cardsClearOfPill();
        // "Hide others" of the window's selection holds only while it is highlighted (§12: another group covers it)
        this.syncPersonFilter();
    },

    /** The Evidence mode: every card framed by its level, the pill counting them. */
    showEvidenceLevels(): void {
        this.listenForEvidenceChanges();
        levelsMode = true;
        evidence = null;
        TreeRenderer.setEvidenceHighlight(null);
        TreeRenderer.setEvidenceLevels(evidenceLevels(DataManager.getData()));
        this.renderEvidencePill();
        cardsClearOfPill();
        this.syncPersonFilter();
    },

    /** A count in the Evidence pill: that group highlighted (again: back to all three). */
    toggleEvidenceLevelGroup(level: EvidenceLevel): void {
        if (evidence?.kind === level) {
            this.showEvidenceLevels();
            return;
        }
        const recount = () => levelIds(DataManager.getData(), level);
        const ids = recount();
        if (ids.length === 0) return;
        evidence = { kind: level, label: levelLabel(level), ids, index: -1, recount };
        TreeRenderer.setEvidenceLevels(null);
        TreeRenderer.setEvidenceHighlight(new Set(ids));
        this.renderEvidencePill();
        this.syncPersonFilter();
    },

    /**
     * "Hide others" (spec 098 §8) to the tree: the window's selection's people
     * (a family line's spouses who married in with them) while its highlight
     * holds the pill and "Hide others" is on; otherwise everyone.
     */
    syncPersonFilter(opts: { quiet?: boolean } = {}): void {
        const sel = getSelection();
        const selection = evidence?.kind === 'selection' ? evidence : null;
        if (!sel.ref || !sel.hideOthers || !selection) {
            // The connecting people are faint only while the selection is laid out alone (CH2)
            if (selection && connectingHighlight) {
                connectingHighlight = null;
                TreeRenderer.setEvidenceHighlight(new Set(selection.ids), selection.faint ? new Set(selection.faint()) : null, true);
            }
            TreeRenderer.setPersonFilter(null);
            return;
        }
        const ids = new Set(selection.ids);
        const faint = new Set(selection.faint ? selection.faint() : []);
        for (const id of faint) ids.add(id);
        // K1.13 §1.2: in the Family view the tree is laid out from everyone of the selection with the people who
        // connect them to the focus (faint, CH2); the Descendants and the Fan keep the selection alone.
        // Everyone of the selection drawn (K = 0, §1.5): no paths, the layout of "Hide others" stays as it was.
        const found = TreeRenderer.getViewMode() === 'family' ? familyReach(selection.ids) : null;
        const reach = found && reachAddsAnyone(found) ? found : null;
        const connecting = new Set<PersonId>();
        for (const id of reach?.connectors ?? []) {
            if (ids.has(id)) continue;
            connecting.add(id);
            ids.add(id);
        }
        // (Drawn again only when they changed or another call drew the highlight meanwhile.)
        const key = [...connecting].join('\n');
        const drawn = connectingHighlight && connectingHighlight.ids === TreeRenderer.getEvidenceHighlight() && connectingHighlight.key === key;
        if ((connecting.size > 0 || connectingHighlight) && !drawn) {
            const hit = new Set(selection.ids);
            TreeRenderer.setEvidenceHighlight(hit, new Set([...faint, ...connecting]), true, connecting);
            connectingHighlight = connecting.size > 0 ? { ids: hit, key } : null;
        }
        // The Fan leaves the others' sectors empty only for a selection of ancestors (§11b).
        TreeRenderer.setPersonFilter(ids, { fan: sel.ref.kind === 'ancestors', reach, quiet: opts.quiet });
    },

    /**
     * Before the tree is laid out (the renderer, in the Family view with
     * "Hide others"): the paths of the selection for the focus and the view
     * as they are now, without a drawing of their own (K1.13 §1.2).
     */
    syncSelectionReach(): void {
        if (evidence?.kind === 'selection' && getSelection().hideOthers) this.syncPersonFilter({ quiet: true });
    },

    /** "Hide others" of the window's selection (the history's step back over "K not shown ›"). */
    selectionHideOthers(): boolean {
        return getSelection().hideOthers;
    },

    setSelectionHideOthers(on: boolean): void {
        setHideOthers(on);
    },

    /**
     * The view was drawn (the renderer, the Fan): the selection's pill
     * counts again who of it is drawn ("N of M in the tree", K1.13 §1.1),
     * drawn anew only when that changed.
     */
    selectionDrawnChanged(): void {
        if (evidence?.kind !== 'selection') return;
        const { n, m } = selectionCounts(evidence.ids);
        if (`${n}/${m}/${TreeRenderer.getViewMode()}` !== pillCounted) this.renderEvidencePill();
    },

    /**
     * "K not shown ›" (spec 189 K1.13 §1.2, §1.3): the tree laid out from
     * everyone of the selection with the people who connect them ("Hide
     * others" on), as one step of the history. The Descendants switch to the
     * Family view first (CH1); the Fan has no link.
     */
    selectionShowAll(): void {
        if (evidence?.kind !== 'selection' || !getSelection().ref) return;
        const view = TreeRenderer.getViewMode();
        if (view !== 'family' && view !== 'descendants') return;
        // §1.6 (CH3): a layout that adds more than BULK_CONFIRM_ABOVE cards (counted in the Family view) asks
        // first with the bubble under the link, and goes on when confirmed.
        const reach = familyReach(evidence.ids);
        const n = reach.added.length;
        if (n <= BULK_CONFIRM_ABOVE) {
            this.selectionShowAllNow();
            return;
        }
        const ids = new Set<PersonId>([...evidence.ids, ...(evidence.faint ? evidence.faint() : []), ...reach.connectors]);
        const k = TreeRenderer.selectionLayoutScreens(ids, reach);
        const link = document.querySelector<HTMLElement>('#evidence-pill .evidence-pill-out');
        const texts = { title: strings.bulk.bigTitleConn(n, reach.addedConnectors.length), go: strings.bulk.show(n) };
        void confirmBulkFamily({ n, m: 0, k, anchor: link, placement: 'below', texts }).then(pick => {
            if (pick === 'all') this.selectionShowAllNow();
        });
    },

    /** "K not shown ›" confirmed (selectionShowAll): one step of the history, the Family view, "Hide others" on. */
    selectionShowAllNow(): void {
        const view = TreeRenderer.getViewMode();
        if (evidence?.kind !== 'selection' || (view !== 'family' && view !== 'descendants')) return;
        const hideBefore = getSelection().hideOthers;
        TreeRenderer.pushHideOthersStep(hideBefore, view === 'descendants' ? 'descendants' : undefined);
        if (view === 'descendants') {
            TreeRenderer.presetViewMode('family');
            this.updateViewModeUI();
        }
        // On: the layout follows the change (onSelectionChange → syncPersonFilter → renderForFilter)
        if (!hideBefore) setHideOthers(true);
        else this.syncPersonFilter();
    },

    /**
     * The pill's "Hide others" (spec 098 §11b): in the Fan only for a
     * selection of ancestors; for any other selection it is not offered
     * there (the state stays, Family keeps it).
     */
    syncEvidencePillHide(): void {
        const pill = document.getElementById('evidence-pill');
        if (!pill) return;
        const noHide = TreeRenderer.getViewMode() === 'fan' && getSelection().ref?.kind !== 'ancestors';
        pill.classList.toggle('evidence-pill--no-hide', noHide);
    },

    /** Which group the pill highlights now (null: none). */
    evidenceHighlightKind(): Highlight['kind'] | null {
        return evidence?.kind ?? null;
    },

    /** The group the pill highlights now, by kind and its name (null: none; the overview's own window shows it). */
    evidenceHighlightNow(): { kind: string; label: string } | null {
        return evidence ? { kind: evidence.kind, label: evidence.label } : null;
    },

    isEvidenceHighlightOn(): boolean {
        return evidence !== null || levelsMode;
    },

    /** Recount after a change or a tree switch; nobody left ends the mode. */
    refreshEvidenceHighlight(): void {
        // The window's selection first: the tree's remembered one put back, one gone cleared.
        selectionDataChanged();
        if (levelsMode && !evidence) {
            TreeRenderer.setEvidenceLevels(evidenceLevels(DataManager.getData()));
            this.renderEvidencePill();
            return;
        }
        if (!evidence || !evidence.recount) return;
        const ids = evidence.recount();
        if (ids.length === 0 && !evidence.keepEmpty) {
            if (levelsMode) {
                this.showEvidenceLevels();
                return;
            }
            this.endEvidenceHighlight();
            this.showToast(strings.treeHealth.highlightDone, 4000);
            return;
        }
        const current = evidence.ids[evidence.index];
        evidence = { ...evidence, ids, index: current ? ids.indexOf(current) : -1 };
        TreeRenderer.setEvidenceHighlight(new Set(ids), evidence.faint ? new Set(evidence.faint()) : null, evidence.kind === 'selection');
        this.renderEvidencePill();
        this.syncPersonFilter();
    },

    /** Next ›: centre the next person (the chart re-centres on them when they are not drawn). */
    evidenceNext(): void {
        if (!evidence || evidence.ids.length === 0) return;
        evidence.index = (evidence.index + 1) % evidence.ids.length;
        const id = evidence.ids[evidence.index];
        this.renderEvidencePill();
        ensureCard(id);
        if (document.querySelector(`.person-card[data-id="${CSS.escape(id)}"]`)) {
            ZoomPan.centerOnPerson(id);
        } else if (evidence.kind === 'selection' && TreeRenderer.getViewMode() === 'family' && !getSelection().hideOthers) {
            // K1.13 §1.4: the path from the nearest drawn person shown in place (one step, the focus stays);
            // a person with no such path is laid out anew round them, as before.
            const reach = familyReach([id]);
            void (async () => {
                const shown = reach.loose.length === 0
                    && await TreeRenderer.showPathInPlace(reach.expandChildrenOf, reach.extraDepthFor, id);
                if (!shown) {
                    await canvasBusy(() => TreeRenderer.setFocus(id));
                    return;
                }
                ZoomPan.centerOnPerson(id);
                TreeRenderer.highlightCards([id], CHILDREN_GLOW_MS);
            })();
        } else {
            // B139, 8a: the tree laid out anew round the next person under the canvas overlay (painted first).
            void canvasBusy(() => TreeRenderer.setFocus(id));
        }
    },

    endEvidenceHighlight(): void {
        // A list rule's preview (spec 136 §6): however it ends (×, Escape, Back, another tree), the rule comes back.
        const back = evidence?.kind === 'rulePreview' ? evidence.returnTo : undefined;
        evidence = null;
        levelsMode = false;
        TreeRenderer.setEvidenceHighlight(null);
        TreeRenderer.setEvidenceLevels(null);
        document.getElementById('evidence-pill')?.remove();
        // Another group ended: the window's selection comes back from under it.
        selectionUncovered();
        this.syncPersonFilter();
        // The overview's own window says what is lit here.
        overviewChanged();
        back?.();
    },

    /**
     * ×, Escape, "Back to overview": the group ends; on the window's
     * selection that clears it (and forgets it).
     */
    dismissEvidenceHighlight(): void {
        if (evidence?.kind === 'selection') clearSelection();
        if (evidence || levelsMode) this.endEvidenceHighlight();
    },

    /**
     * The pill: "{what} · n", Next ›, ×. In the Evidence mode: "Evidence" and
     * the three counts as buttons (the active group pressed), Next › only
     * while a group is highlighted. Hidden on the timeline and map (the mode
     * stays).
     */
    renderEvidencePill(): void {
        if (!evidence && !levelsMode) return;
        // The overview's own window says what is lit here (a new group, a recount).
        overviewChanged();
        const s = strings.treeHealth;
        let pill = document.getElementById('evidence-pill');
        if (!pill) {
            pill = document.createElement('div');
            pill.id = 'evidence-pill';
            pill.className = 'evidence-pill';
            pill.setAttribute('role', 'region');
            // Before the live-follow pill: the stylesheet stacks that one after this one (`~`).
            document.body.insertBefore(pill, document.getElementById('live-follow-pill'));
        }
        // The window's selection names its own region (K1.13 §1.1)
        pill.setAttribute('aria-label', levelsMode ? s.evidenceMode : evidence?.kind === 'selection' ? strings.selection.current : s.evidenceTitle);
        pill.replaceChildren();
        pill.classList.remove('evidence-pill--sel', 'evidence-pill--out');
        const label = document.createElement('span');
        label.className = 'evidence-pill-label';
        const what = document.createElement('strong');
        if (levelsMode) {
            what.textContent = s.evidenceMode;
            label.append(what);
            pill.append(label);
            const counts = evidenceLevels(DataManager.getData());
            const levels = document.createElement('span');
            levels.className = 'evidence-pill-levels sel-seg';
            pill.append(levels);
            for (const level of LEVELS) {
                let n = 0;
                for (const l of counts.values()) if (l === level) n++;
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `evidence-pill-level evidence-pill-level-${level} sel-opt`;
                btn.dataset.selForm = 'seg';
                btn.setAttribute('aria-pressed', String(evidence?.kind === level));
                btn.setAttribute('aria-label', `${levelLabel(level)}: ${n}`);
                btn.title = levelLabel(level);
                // The level drawn as the cards' frame in this mode (solid, dashed, dotted): a glyph like ◐ comes
                // from a fallback font at another size.
                const swatch = document.createElement('span');
                swatch.className = `evidence-pill-swatch evl-swatch-${level}`;
                swatch.setAttribute('aria-hidden', 'true');
                btn.append(swatch, document.createTextNode(String(n)));
                btn.disabled = n === 0;
                btn.onclick = () => this.toggleEvidenceLevelGroup(level);
                levels.append(btn);
            }
        } else if (evidence) {
            // While going through them: where you are ("3 / 16").
            const n = evidence.ids.length;
            const stepping = evidence.index >= 0 && evidence.index < n;
            if (evidence.kind === 'selection') {
                // The window's selection (spec 039 §3.1, 098 §8): the label opens the choice. Its name shortens
                // with "…", its count never (K1.13 §1.1): "List: Soldiers · 3 of 11 in the tree".
                const { n: drawnN, m, k } = selectionCounts(evidence.ids);
                const view = TreeRenderer.getViewMode();
                pillCounted = `${drawnN}/${m}/${view}`;
                const ref = getSelection().ref;
                const parts = ref ? selectionTextParts(ref) : { kind: '', name: evidence.label, text: evidence.label };
                const people = strings.selection.pill(parts.text, m);
                const count = stepping ? ` · ${evidence.index + 1} / ${m}`
                    : k > 0 ? ` · ${strings.selection.pillOf(drawnN, m)}`
                        : people.startsWith(parts.text) ? people.slice(parts.text.length) : ` · ${people}`;
                const pick = document.createElement('button');
                pick.type = 'button';
                pick.className = 'evidence-pill-label evidence-pill-label--pick';
                pick.setAttribute('aria-haspopup', 'listbox');
                pick.setAttribute('aria-label', strings.selection.change);
                pick.title = `${parts.text}${count}`;
                const chev = document.createElement('span');
                chev.className = 'evidence-pill-pick-chev';
                chev.setAttribute('aria-hidden', 'true');
                chev.textContent = '▾';
                const text = document.createElement('span');
                text.className = 'evidence-pill-pick-text';
                const name = document.createElement('strong');
                name.className = 'evidence-pill-pick-name';
                if (parts.kind) {
                    const kind = document.createElement('span');
                    kind.className = 'evidence-pill-pick-kind';
                    kind.textContent = `${parts.kind} `;
                    name.append(kind);
                }
                name.append(document.createTextNode(parts.name));
                const num = document.createElement('strong');
                num.className = 'evidence-pill-pick-n';
                num.textContent = count.replace(/^ /, '\u00a0');
                text.append(name, num);
                pick.append(text, chev);
                pick.onclick = () => this.openSelectionPicker();
                pill.append(pick);
                // "K not shown ›" (§1.1, §1.2): the tree laid out from everyone of the selection; Family and
                // Descendants only (the Descendants switch to the Family view, CH1).
                if (k > 0 && (view === 'family' || view === 'descendants')) {
                    const out = document.createElement('button');
                    out.type = 'button';
                    out.className = 'evidence-pill-out';
                    out.title = strings.selection.outTitle;
                    out.setAttribute('aria-label', strings.selection.outAria(k));
                    const words = document.createElement('span');
                    words.className = 'evidence-pill-out-t';
                    words.textContent = strings.selection.out(k);
                    const short = document.createElement('span');
                    short.className = 'evidence-pill-out-s';
                    short.setAttribute('aria-hidden', 'true');
                    short.textContent = strings.selection.outShort(k);
                    out.append(words, short);
                    out.onclick = () => this.selectionShowAll();
                    pill.append(out);
                    pill.classList.add('evidence-pill--out');
                }
                // "Hide others" (§8): the tree laid out from the selection alone (in the Fan only for ancestors, §11b)
                const sep = document.createElement('span');
                sep.className = 'evidence-pill-sep';
                sep.setAttribute('aria-hidden', 'true');
                const hide = document.createElement('button');
                hide.type = 'button';
                hide.className = 'evidence-pill-hide sel-opt';
                const on = getSelection().hideOthers;
                hide.setAttribute('aria-pressed', String(on));
                hide.title = strings.selection.hideOthersTitle;
                const box = document.createElement('span');
                box.className = 'bx';
                box.setAttribute('aria-hidden', 'true');
                box.textContent = '✓';
                const words = document.createElement('span');
                words.className = 'evidence-pill-hide-t';
                words.textContent = strings.selection.hideOthers;
                hide.append(box, words);
                hide.onclick = () => setHideOthers(!getSelection().hideOthers);
                pill.append(sep, hide);
                pill.classList.add('evidence-pill--sel');
            } else {
                if (evidence.title) {
                    what.textContent = evidence.title(n);
                    label.append(what);
                    if (stepping) label.append(document.createTextNode(` · ${evidence.index + 1} / ${n}`));
                } else {
                    what.textContent = evidence.label;
                    label.append(what, document.createTextNode(stepping ? ` · ${evidence.index + 1} / ${n}` : ` · ${n}`));
                }
                pill.append(label);
            }
        }
        pill.classList.toggle('evidence-pill--back', !!evidence?.returnTo);
        if (evidence) {
            const next = document.createElement('button');
            next.type = 'button';
            next.className = 'evidence-pill-next';
            // Its words and its arrow apart: a phone's selection pill shows the arrow alone (its name stays
            // "Next person ›"), so the selection's name keeps the room (1123).
            const arrow = /\s*›$/.exec(s.next);
            if (arrow) {
                const words = document.createElement('span');
                words.className = 'evidence-pill-next-t';
                words.textContent = s.next.slice(0, arrow.index);
                const mark = document.createElement('span');
                mark.className = 'evidence-pill-next-a';
                mark.textContent = arrow[0];
                next.append(words, mark);
            } else {
                next.textContent = s.next;
            }
            // An empty selection (§12): nobody to go to.
            next.disabled = evidence.ids.length === 0;
            next.onclick = () => this.evidenceNext();
            pill.append(next);
            // Going through the people without a (birth) source: cite right here.
            const current = evidence.index >= 0 ? evidence.ids[evidence.index] : undefined;
            const kind = evidence.kind;
            const citable = evidence.cite ?? (kind === 'birthNoSource' || kind === 'noSource');
            // A birth the research grades: one more citation does not prove it, the research
            // does (K3.2) — its sources instead.
            const graded = !!current && kind === 'birthNoSource' && !!DataManager.getPerson(current)
                && birthResearchStatus(DataManager.getPerson(current)!) !== undefined;
            if (current && citable && graded) {
                const sources = document.createElement('button');
                sources.type = 'button';
                sources.className = 'evidence-pill-sources';
                sources.textContent = s.sourcesAction;
                sources.onclick = () => {
                    this.pushDialog('person-sources-modal');
                    this.showPersonSourcesDialog(current);
                };
                pill.append(sources);
            } else if (current && citable && (kind === 'birthNoSource' || kind === 'noSource') && this.canCiteOnPerson(current)) {
                const cite = document.createElement('button');
                cite.type = 'button';
                cite.className = 'evidence-pill-cite';
                cite.textContent = s.citeAction;
                cite.onclick = () => (kind === 'birthNoSource'
                    ? this.showSourcePickerForPersonFact(current, 'birth')
                    : this.showSourcePickerForPersonId(current, true));
                pill.append(cite);
            }
            const returnTo = evidence.returnTo;
            if (returnTo) {
                const back = document.createElement('button');
                back.type = 'button';
                back.className = 'evidence-pill-back';
                back.textContent = evidence.returnLabel ?? strings.treeOverview.back;
                const viaDismiss = evidence.kind === 'rulePreview';
                back.onclick = () => {
                    this.dismissEvidenceHighlight();
                    if (!viaDismiss) returnTo();
                };
                pill.append(back);
            }
        }
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'evidence-pill-close';
        close.innerHTML = '&times;';
        // The window's selection: × clears it (spec 098 §1.1).
        const closeText = evidence?.kind === 'selection' ? strings.selection.clear : s.highlightEnd;
        close.setAttribute('aria-label', closeText);
        close.title = closeText;
        close.onclick = () => this.dismissEvidenceHighlight();
        pill.append(close);
        this.syncEvidencePillHide();
    },
});
