/**
 * The research edge outside the card: the bubble over a stub (hover on a
 * computer, the first tap on touch), the "Above the person" section of "What
 * the research knows" (a click on the stub goes straight there), and the
 * tree's setting in Settings → Tree (research trees only).
 */

import { ensureCard } from '../card-drawing.js';
import { canvasBusy } from './canvas-busy.js';
import { researchActionLabel } from './research-open-mark.js';
import { LiveDirection, researchLinkMark } from '../research-link.js';
import { DataManager } from '../data.js';
import { TreeRenderer } from '../renderer.js';
import { TreeManager } from '../tree-manager.js';
import { strings } from '../strings.js';
import { inDeviceMode } from './device-mode-ui.js';
import { formatFlexDate } from '../dates.js';
import { PersonId, ResearchEdge, ResearchEdgeHypo, ResearchEdgeMode, ResearchHypothesis } from '../types.js';
import { familyGroups } from '../view-links.js';
import { hypothesisCardPlan } from '../research-hypothesis-card.js';
import { PendingHypothesis, hypothesisCardNote, newPendingHypothesis, onPendingHypothesisChange, pendingHypothesis, pendingHypothesisPhase, setPendingHypothesis } from '../research-hypothesis-wait.js';
import {
    EdgeHypoFamilyLink, edgeEndText, edgeEstimateText, edgeFactsLine, edgeHypoFamilies, edgeNamedHypothesis, edgeNextText, edgeTimeline, edgeTone, edgeMuted, effectiveNext,
} from '../research-edge.js';
import { researchCardInfoNow } from '../card-signals.js';
import { uiModule } from './module.js';
import { shownName } from '../person-name.js';
import { liveSession } from './research-ui.js';
import { directionProblemText } from './research-directions-ui.js';
import { reserveBusySlot } from './busy.js';

const BUBBLE_ID = 'research-edge-bubble';
/** The view links' chain confirmation (src/ui/view-links-ui.ts): a pinned bubble lets it have the keyboard. */
const CHAIN_POPOVER_ID = 'view-link-chain';
const SHOW_DELAY_MS = 150;
const HIDE_DELAY_MS = 200;

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const touch = (): boolean => window.matchMedia?.('(pointer: coarse)').matches === true;

let showTimer: number | undefined;
let hideTimer: number | undefined;
/** The person whose bubble is open (touch: the next tap on the stub opens the section). */
let bubbleFor: PersonId | null = null;
/** The open bubble is pinned (a `named` stub clicked): it has its actions and × and stays until closed. */
let pinned = false;
/** Listeners of a pinned bubble (keyboard, a click outside). */
let pinnedCleanup: (() => void) | null = null;
/** The keyboard comes back to the stub from a closed pinned bubble: no hover bubble for it. */
let quietFocus = false;
/** Draws the pinned bubble again (a wait asked, turned long or ended: spec 074 DEV §8). */
let redrawPinned: (() => void) | null = null;
onPendingHypothesisChange(() => redrawPinned?.());
/** Below this width a pinned bubble offers no "Choose" (a large font on a phone): the card has it. */
const BUBBLE_PICK_MIN_PX = 300;

function clearTimers(): void {
    window.clearTimeout(showTimer);
    window.clearTimeout(hideTimer);
}

/** Today as an ISO date (local). */
function todayIso(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The person's edge and its `next` with the live bridge on top (null: none). */
function edgeOf(personId: PersonId): { edge: ResearchEdge; next: string | undefined } | null {
    const p = DataManager.getPerson(personId);
    const edge = p?.research?.edge;
    if (!p || !edge) return null;
    const live = p.refn ? researchCardInfoNow().get(p.refn) : undefined;
    return { edge, next: effectiveNext(edge, { working: !!live?.agent, waiting: !!live?.waiting, queued: !!live?.queued }) };
}

/** A person of the tree by the research's REFN. */
function personByRefn(refn: string): PersonId | null {
    return DataManager.getAllPersons().find(p => p.refn === refn)?.id ?? null;
}

/** The families outside the tree a hypothesis of the edge would link, each with the person reaching it. */
function hypoFamilies(hypo: ResearchEdgeHypo): (EdgeHypoFamilyLink & { personId: PersonId })[] {
    let group: Map<PersonId, number> | null = null;
    const families = edgeHypoFamilies(hypo,
        refn => { const id = personByRefn(refn); return id ? DataManager.getPerson(id) : null; },
        refn => {
            const id = personByRefn(refn);
            if (!id) return undefined;
            group ??= familyGroups(DataManager.getData());
            return group.get(id);
        });
    return families.map(f => ({ ...f, personId: personByRefn(f.join)! }));
}

function personName(id: PersonId): string {
    const p = DataManager.getPerson(id);
    return p ? shownName(p) : '?';
}

export const researchEdgeUiMethods = uiModule({
    /** Hover, focus, click and tap on a card's stub (the renderer calls it per card). */
    bindResearchEdge(personId: PersonId, el: HTMLElement): void {
        el.addEventListener('mouseenter', () => {
            if (touch() || pinned) return;
            clearTimers();
            showTimer = window.setTimeout(() => this.showResearchEdgeBubble(personId, el), SHOW_DELAY_MS);
        });
        el.addEventListener('mouseleave', () => {
            window.clearTimeout(showTimer);
            this.hideResearchEdgeBubbleSoon();
        });
        el.addEventListener('focus', () => {
            if (quietFocus) { quietFocus = false; return; }
            if (el.matches(':focus-visible') && !pinned) this.showResearchEdgeBubble(personId, el);
        });
        el.addEventListener('blur', () => this.hideResearchEdgeBubbleSoon());
        el.addEventListener('click', (e) => {
            e.stopPropagation();
            // Parents named: a click (the first tap, Enter) pins the bubble with
            // its actions; again on the same stub closes it.
            if (el.classList.contains('edge-named')) {
                if (pinned && bubbleFor === personId) {
                    this.hideResearchEdgeBubble();
                    return;
                }
                this.showResearchEdgeBubble(personId, el, { pinned: true });
                return;
            }
            // Touch: the first tap shows the bubble, the next one opens the section.
            if (touch() && bubbleFor !== personId) {
                this.showResearchEdgeBubble(personId, el);
                return;
            }
            this.openResearchEdgeSection(personId);
        });
    },

    /**
     * The bubble over a stub (or a pill of its link). `pinned` (a `named`
     * stub clicked, tapped, Enter): a dialog with its actions and ×; Esc, ×
     * and a click outside close it, the keyboard stays inside. Else a tooltip
     * without actions, gone when the pointer leaves; a pinned bubble is never
     * replaced by one.
     */
    showResearchEdgeBubble(personId: PersonId, anchor: HTMLElement, opts: { pinned?: boolean } = {}): void {
        clearTimers();
        if (pinned && !opts.pinned) return;
        this.hideResearchEdgeBubble();
        const found = edgeOf(personId);
        if (!found) return;
        const { edge, next } = found;
        const re = strings.researchEdge;
        const tone = edgeMuted(edge.scope) ? 'none' : edgeTone(next);
        const nextText = edgeNextText(edge, next);
        const person = DataManager.getPerson(personId)!;
        const namedHypo = edgeNamedHypothesis(person);
        const bubble = document.createElement('div');
        bubble.id = BUBBLE_ID;
        bubble.className = 'research-edge-bubble';
        if (namedHypo) {
            bubble.classList.add('research-edge-bubble--named');
            bubble.innerHTML = this.namedEdgeBubbleHtml(personId, namedHypo, nextText, tone, !!opts.pinned);
        } else {
            const facts = edgeFactsLine(edge);
            let hypo: ResearchEdgeHypo | null = null, families: ReturnType<typeof hypoFamilies> = [];
            for (const h of edge.hypos) {
                families = h.join ? hypoFamilies(h) : [];
                if (families.length > 0) { hypo = h; break; }
            }
            const joinId = families[0]?.personId ?? null;
            const family = families[0] ?? {};
            // One of several families: each with its versions, people and waiting tasks.
            const several = families.length > 1 ? families.map(f => `<div class="reb-hypo-join">${f.variants.length > 0 ? `${esc(re.versions(f.variants))}: ` : ''}`
                + `<button type="button" class="link-button reb-join" data-person="${esc(f.personId)}">${esc(personName(f.personId))}</button>`
                + `${f.size ? ` · ${esc(re.islandFamily(f.size))}` : ''}${f.held ? ` · ${esc(re.hypoWaiting(f.held))}` : ''}</div>`).join('') : '';
            const hypoTitle = hypo ? person.research?.hypotheses?.find(h => h.id === hypo.id)?.title ?? '' : '';
            bubble.innerHTML = `
            <div class="reb-end" id="${BUBBLE_ID}-title">${esc(edgeEndText(edge))}</div>
            ${nextText ? `<div class="reb-next tone-${tone}"><span class="reb-dot" aria-hidden="true"></span>${esc(nextText)}</div>` : ''}
            ${facts ? `<div class="reb-facts">${esc(facts)}</div>` : ''}
            ${hypo && several ? `
                <div class="reb-hypo">
                    <span class="reb-hypo-label">${esc(re.possibleLinks)}</span>
                    ${several}
                    ${hypoTitle ? `<div class="reb-hypo-title">${esc(hypoTitle)}</div>` : ''}
                </div>` : hypo && joinId ? `
                <div class="reb-hypo">
                    <span class="reb-hypo-label">${esc(re.possibleLink)}</span>
                    <button type="button" class="link-button reb-join" data-person="${esc(joinId)}">${esc(personName(joinId))}</button>${family.size ? ` · ${esc(re.islandFamily(family.size))}` : ''}
                    ${hypoTitle ? `<div class="reb-hypo-title">${esc(hypoTitle)}</div>` : ''}
                </div>` : ''}
            <button type="button" class="link-button reb-more">${esc(re.moreInResearch)}</button>`;
            bubble.querySelectorAll<HTMLButtonElement>('.reb-join').forEach(btn => btn.addEventListener('click', () => {
                this.hideResearchEdgeBubble();
                // A194, 8a: the tree laid out anew under the canvas overlay (painted first).
                void canvasBusy(() => TreeRenderer.setFocus(btn.dataset.person as PersonId));
            }));
        }
        document.body.appendChild(bubble);
        bubbleFor = personId;
        pinned = !!opts.pinned;
        bubble.addEventListener('mouseenter', () => window.clearTimeout(hideTimer));
        bubble.addEventListener('mouseleave', () => this.hideResearchEdgeBubbleSoon());
        const more = bubble.querySelector<HTMLButtonElement>('.reb-more')!;
        more.onclick = () => {
            // The bubble goes: the stub gets the keyboard, and back from the dialog once it closes.
            if (bubble.contains(document.activeElement)) this.focusResearchEdgeQuietly(anchor);
            if (!namedHypo) { this.openResearchEdgeSection(personId); return; }
            const shown = this.viewLinkOffersFor(namedHypo.id!).find(o => o.shown);
            this.hideResearchEdgeBubble();
            this.showPersonResearchDialog(personId, { hypo: { id: namedHypo.id!, ...(shown ? { variant: shown.variant } : {}) } });
        };
        // Above the stub, kept inside the window (below it when there is no room).
        const a = anchor.getBoundingClientRect();
        const b = bubble.getBoundingClientRect();
        // As wide as the window allows (a phone: 12px each side): centred in it.
        const left = b.width >= window.innerWidth - 24 ? (window.innerWidth - b.width) / 2
            : Math.max(8, Math.min(window.innerWidth - b.width - 8, a.left + a.width / 2 - b.width / 2));
        const top = a.top - b.height - 8 >= 8 ? a.top - b.height - 8 : Math.max(8, Math.min(a.bottom + 8, window.innerHeight - b.height - 8));
        bubble.style.left = `${left}px`;
        bubble.style.top = `${top}px`;
        if (pinned && namedHypo) {
            this.pinEdgeBubble(bubble, anchor, personId, namedHypo.id!);
            return;
        }
        bubble.setAttribute('role', 'tooltip');
        if (touch()) {
            // A tap elsewhere closes it.
            const away = (e: Event): void => {
                if (bubble.contains(e.target as Node) || anchor.contains(e.target as Node)) return;
                document.removeEventListener('pointerdown', away, true);
                if (document.getElementById(BUBBLE_ID) === bubble) this.hideResearchEdgeBubble();
            };
            document.addEventListener('pointerdown', away, true);
        }
    },

    /**
     * The bubble of a `named` stub: "Parents named, not linked", what comes
     * next, the hypothesis and its versions — each with what it would bring
     * ("+ 5 people" / "The tree records this already" / "no link to people
     * in the tree"); pinned, a version with a
     * link can be shown ("Show as linked"; while another is shown "Show
     * instead of B"; the shown one "Shown" · "Unlink").
     */
    namedEdgeBubbleHtml(personId: PersonId, hypo: ResearchHypothesis, nextText: string, tone: string, withActions: boolean): string {
        const re = strings.researchEdge;
        const v = strings.viewLinks;
        const r = strings.research;
        const offers = TreeRenderer.viewLinksOffered() ? this.viewLinkOffersFor(hypo.id!) : [];
        const shown = offers.find(o => o.shown);
        // Pinned, and decided here (spec 074 DEV §8): "Choose" at each version, the agent's proposal as a tag, the wait.
        const rid = this.activeResearchId();
        const pick = withActions && hypo.id ? this.researchHypothesisPickable(hypo, { direct: false }) : null;
        const pending = pick === 'pick' && rid && hypo.id ? pendingHypothesis(rid, hypo.id) : null;
        const plan = pick === 'pick' ? hypothesisCardPlan(hypo, pick, { pending, held: !!rid && hypothesisCardNote(rid, hypo.id!)?.kind === 'later' }) : null;
        const terminal = researchLinkMark('hypothesis');
        const rows = (hypo.variants ?? []).map((variant, i) => {
            const o = offers.find(x => x.variant === variant.id);
            const vp = plan?.variants[i];
            const meta = o?.choice ? v.people(o.people)
                : (o ? o.inTree : !!variant.inTree?.length) ? v.inTree
                : o?.textOnly ? v.textOnly : v.notInResearch;
            let action = '';
            if (withActions && o?.choice) {
                if (o.shown) {
                    action = `<span class="reb-variant-shown">${esc(v.shown)}</span>
                        <button type="button" class="secondary reb-variant-btn reb-unlink">${esc(v.unlink)}</button>`;
                } else if (o.state?.state === 'draw') {
                    action = `<button type="button" class="secondary reb-variant-btn reb-show">${esc(shown ? v.showInstead(shown.variant) : v.show)}</button>`;
                }
            }
            if (vp?.pick) {
                action += `<button type="button" class="secondary reb-pick" data-variant="${esc(variant.id)}" aria-label="${esc(r.hypoPickAria(variant.id))}"${vp.pick === 'off' ? ' disabled' : ''}>${researchActionLabel(r.hypoPick, terminal, { sr: false })}</button>`;
            }
            const waitHtml = vp?.waiting && pending ? this.researchEdgeWaitHtml(pending) : '';
            const title = variant.title ?? '';
            const tag = vp?.proposal ? `<span class="reb-proposal-tag">${esc(r.hypoProposalTag)}</span>` : '';
            return `<div class="reb-variant${o?.shown ? ' is-shown' : ''}${plan ? ' reb-variant--pick' : ''}" role="listitem" data-variant="${esc(variant.id)}">
                <span class="reb-variant-id">${esc(variant.id)}</span>
                <span class="reb-variant-text">
                    <span class="reb-variant-title"${title.length > 90 ? ` title="${esc(title)}"` : ''}>${esc(title)}</span>
                    <span class="reb-variant-meta">${esc(meta)}${tag}</span>
                </span>
                ${action ? `<span class="reb-variant-actions">${action}</span>` : ''}${waitHtml}
            </div>`;
        }).join('');
        // A wait asked from the card for no version (No version holds, Leave open): under the versions.
        const footWait = plan?.footWait && pending ? this.researchEdgeWaitHtml(pending) : '';
        return `
            <div class="reb-end" id="${BUBBLE_ID}-title">${esc(re.named)}</div>
            ${nextText ? `<div class="reb-next tone-${tone}"><span class="reb-dot" aria-hidden="true"></span>${esc(nextText)}</div>` : ''}
            <div class="reb-question"><span class="reb-question-id">${esc(hypo.id ?? '')}</span> · ${esc(hypo.title)}</div>
            ${rows ? `<div class="reb-variants" role="list">${rows}</div>` : ''}${footWait}
            <button type="button" class="link-button reb-more">${esc(plan ? r.hypoMoreInCard : re.moreInResearch)}</button>
            ${withActions ? `<button type="button" class="reb-close" aria-label="${esc(strings.buttons.close)}">&times;</button>` : ''}`;
    },

    /** The bubble's short wait (DEV §8): "Waiting for confirmation in the research" (or not confirmed yet) · Open again · Stop waiting. */
    researchEdgeWaitHtml(p: PendingHypothesis): string {
        const r = strings.research;
        const long = pendingHypothesisPhase(p, Date.now()) === 'long';
        return `
                <div class="reb-wait" role="status" aria-live="polite" data-wait-phase="${long ? 'long' : 'waiting'}">
                    <span class="reb-wait-title"><span class="prv-wait-dot" aria-hidden="true"></span>${esc(long ? r.hypoWaitLong : r.hypoWait)}</span>
                    <span class="reb-wait-actions"><button type="button" class="link-button reb-wait-again">${researchActionLabel(r.hypoWaitAgain, researchLinkMark('hypothesis'))}</button><span class="reb-wait-sep" aria-hidden="true">·</span><button type="button" class="link-button reb-wait-stop">${esc(r.hypoWaitStop)}</button></span>
                </div>`;
    },

    /** A pinned bubble: a dialog, its actions wired, the keyboard inside, Esc / × / a click outside close it. */
    pinEdgeBubble(bubble: HTMLElement, anchor: HTMLElement, personId: PersonId, hypo: string): void {
        bubble.classList.add('is-pinned');
        bubble.setAttribute('role', 'dialog');
        bubble.setAttribute('aria-modal', 'false');
        bubble.setAttribute('aria-labelledby', `${BUBBLE_ID}-title`);
        anchor.setAttribute('aria-expanded', 'true');
        const close = (): void => {
            this.hideResearchEdgeBubble();
            this.focusResearchEdgeQuietly(anchor);
        };
        // A narrow bubble (a large font on a phone): no "Choose", the card has it (DEV §8).
        const narrow = (): void => {
            if (bubble.clientWidth >= BUBBLE_PICK_MIN_PX) return;
            bubble.classList.add('is-narrow');
            bubble.querySelectorAll('.reb-pick').forEach(b => b.remove());
            bubble.querySelectorAll('.reb-variant-actions').forEach(a => { if (!a.children.length) a.remove(); });
        };
        narrow();
        // One listener for the bubble's actions: they are drawn again while it stays.
        bubble.addEventListener('click', (e) => {
            const t = e.target as HTMLElement;
            const row = t.closest<HTMLElement>('.reb-variant');
            const rid = this.activeResearchId();
            if (t.closest('.reb-close')) { close(); return; }
            if (t.closest('.reb-show') && row) {
                const choice = this.viewLinkOffersFor(hypo).find(x => x.variant === row.dataset.variant)?.choice;
                if (choice) void this.viewLinkShow(choice, { focusLabel: true });
                return;
            }
            if (t.closest('.reb-unlink')) {
                void this.viewLinkUnlink(hypo, { near: t.closest<HTMLElement>('.reb-unlink'), restoreFocus: true });
                return;
            }
            const pickBtn = t.closest<HTMLButtonElement>('.reb-pick');
            if (pickBtn) {
                if (pickBtn.disabled || !rid) return;
                const variant = pickBtn.dataset.variant ?? '';
                if (inDeviceMode()) {
                    void this.deviceDecideHypotheses([hypo], 'decide', variant);
                    return;
                }
                const h = (DataManager.getPerson(personId)?.research?.hypotheses ?? []).find(x => x.id === hypo);
                const url = this.activeResearchLink('hypothesis', { hypothesis: hypo, hypothesisDo: 'decide', variant });
                if (!h || !url) return;
                this.launchResearchLink(url, 'terminal');
                setPendingHypothesis(rid, hypo, newPendingHypothesis(h, 'decide', url, this.researchSyncLink()?.link.head ?? '', Date.now(), variant));
                return;
            }
            const again = t.closest<HTMLElement>('.reb-wait-again');
            if (again) {
                const url = rid ? pendingHypothesis(rid, hypo)?.url : undefined;
                // §5: the spinner after its words in its slot while the terminal opens.
                if (url) this.launchResearchLink(url, 'terminal', reserveBusySlot(again));
                return;
            }
            if (t.closest('.reb-wait-stop')) {
                if (rid) setPendingHypothesis(rid, hypo, null);
            }
        });
        redrawPinned = () => {
            if (!bubble.isConnected || !pinned) { redrawPinned = null; return; }
            const person = DataManager.getPerson(personId);
            const h = person ? edgeNamedHypothesis(person) : null;
            const found = edgeOf(personId);
            if (!h || h.id !== hypo || !found) return;
            // The keyboard stays where it was: a version's wait (its "Open again"), else the same kind of button.
            const active = document.activeElement as HTMLElement | null;
            const inside = !!active && bubble.contains(active);
            const variant = active?.closest<HTMLElement>('.reb-variant')?.dataset.variant;
            const tone = edgeMuted(found.edge.scope) ? 'none' : edgeTone(found.next);
            bubble.innerHTML = this.namedEdgeBubbleHtml(personId, h, edgeNextText(found.edge, found.next), tone, true);
            narrow();
            if (!inside) return;
            const row = variant ? bubble.querySelector<HTMLElement>(`.reb-variant[data-variant="${CSS.escape(variant)}"]`) : null;
            (row?.querySelector<HTMLElement>('.reb-wait-again')
                ?? bubble.querySelector<HTMLElement>('.reb-wait-again')
                ?? row?.querySelector<HTMLElement>('.reb-pick:not([disabled]), .reb-variant-btn')
                ?? bubble.querySelector<HTMLElement>('.reb-variant-btn, .reb-pick:not([disabled])')
                ?? bubble.querySelector<HTMLElement>('.reb-close'))?.focus({ preventScroll: true });
        };
        const focusables = (): HTMLElement[] => [...bubble.querySelectorAll<HTMLElement>('button:not([disabled])')];
        const onKey = (e: KeyboardEvent): void => {
            if (document.getElementById(CHAIN_POPOVER_ID)) return;
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopImmediatePropagation();
                close();
            } else if (e.key === 'Tab' && bubble.contains(document.activeElement)) {
                const list = focusables();
                const i = list.indexOf(document.activeElement as HTMLElement);
                const nextI = e.shiftKey ? (i <= 0 ? list.length - 1 : i - 1) : (i + 1) % list.length;
                e.preventDefault();
                list[nextI]?.focus();
            }
        };
        const onDown = (e: Event): void => {
            const t = e.target as Node;
            if (bubble.contains(t) || anchor.contains(t) || document.getElementById(CHAIN_POPOVER_ID)?.contains(t)) return;
            this.hideResearchEdgeBubble();
        };
        document.addEventListener('keydown', onKey, true);
        // Opened by a click (or a key): its press is over, a press from now on is outside or in.
        document.addEventListener('pointerdown', onDown, true);
        pinnedCleanup = () => {
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('pointerdown', onDown, true);
            anchor.setAttribute('aria-expanded', 'false');
        };
        // The first action (a version to show), else the first button.
        (bubble.querySelector<HTMLElement>('.reb-variant-btn') ?? focusables()[0])?.focus({ preventScroll: true });
    },

    /** The keyboard back on a stub without its bubble coming up (a bubble or a dialog it opened has closed). */
    focusResearchEdgeQuietly(stub: HTMLElement): void {
        if (!stub.isConnected) return;
        quietFocus = true;
        stub.focus({ preventScroll: true });
        quietFocus = false;
    },

    /**
     * A hypothesis of the person was decided as the pinned bubble asked (DEV
     * §8): the bubble closes (its edge is gone), the keyboard on the person's
     * card (the stub when it stays), when it was in the bubble.
     */
    researchHypothesisBubbleDone(personId: PersonId): void {
        if (!pinned || bubbleFor !== personId) return;
        const bubble = document.getElementById(BUBBLE_ID);
        const hadFocus = !!bubble?.contains(document.activeElement);
        this.hideResearchEdgeBubble();
        if (!hadFocus) return;
        ensureCard(personId);
        const card = `.person-card[data-id="${CSS.escape(personId)}"]`;
        const stub = document.querySelector<HTMLElement>(`${card} .research-edge`);
        if (stub) this.focusResearchEdgeQuietly(stub);
        else document.querySelector<HTMLElement>(card)?.focus({ preventScroll: true });
    },

    hideResearchEdgeBubble(): void {
        clearTimers();
        redrawPinned = null;
        pinnedCleanup?.();
        pinnedCleanup = null;
        document.getElementById(BUBBLE_ID)?.remove();
        bubbleFor = null;
        pinned = false;
    },

    /** The pointer or the keyboard left: a bubble that is not pinned goes after a moment. */
    hideResearchEdgeBubbleSoon(): void {
        window.clearTimeout(hideTimer);
        hideTimer = window.setTimeout(() => {
            if (!pinned) this.hideResearchEdgeBubble();
        }, HIDE_DELAY_MS);
    },

    /** "What the research knows" at its "Above the person" section. */
    openResearchEdgeSection(personId: PersonId): void {
        clearTimers();
        this.hideResearchEdgeBubble();
        this.hideContextMenu();
        this.showPersonResearchDialog(personId, { edge: true });
    },

    /** The "Above the person" section of "What the research knows" ('' without an edge). */
    researchEdgeSectionHtml(personId: PersonId): string {
        const found = edgeOf(personId);
        if (!found) return '';
        const { edge, next } = found;
        const re = strings.researchEdge;
        const person = DataManager.getPerson(personId)!;
        const asOf = DataManager.getData().researchAsOf;
        const stale = asOf && asOf < todayIso() ? strings.research.asOf(formatFlexDate(asOf)) : '';
        const tone = edgeMuted(edge.scope) ? 'none' : edgeTone(next);
        const nextText = edgeNextText(edge, next);
        const parts: string[] = [];

        parts.push(`<div class="rep-lead">
            <div class="rep-end">${esc(edgeEndText(edge))}</div>
            ${nextText ? `<div class="rep-next tone-${tone}">${esc(nextText)}</div>` : ''}
        </div>`);

        const w = edge.window;
        if (w) {
            const span = w.to - w.from + 1;
            const pct = (year: number): number => ((year - w.from) / span) * 100;
            const segs = edgeTimeline(edge);
            const est = edgeEstimateText(edge);
            const marks = new Set<number>([w.from, w.to + 1]);
            segs.forEach(sg => { marks.add(sg.from); marks.add(sg.to + 1); });
            const estMark = edge.est && edge.est.year >= w.from && edge.est.year <= w.to
                ? `<span class="rep-tl-est" style="left:${pct(edge.est.year + 0.5).toFixed(2)}%" aria-hidden="true">▲</span>` : '';
            parts.push(`<div class="rep-timeline">
                <div class="rep-tl-caption">${esc([re.baptism(w.from, w.to), est].filter(Boolean).join(' · '))}</div>
                <div class="rep-tl-bar" role="img" aria-label="${esc(re.timelineSr(w.from, w.to))}">
                    ${segs.map(sg => `<span class="rep-tl-seg seg-${sg.kind}" style="left:${pct(sg.from).toFixed(2)}%;width:${(((sg.to - sg.from + 1) / span) * 100).toFixed(2)}%"></span>`).join('')}
                </div>
                <div class="rep-tl-years" aria-hidden="true">
                    ${[...marks].sort((a, b) => a - b).map(y => {
                        const last = y === w.to + 1;
                        const edgeCls = y === w.from ? ' is-first' : last ? ' is-last' : '';
                        return `<span class="rep-tl-y${edgeCls}" style="left:${(last ? 100 : pct(y)).toFixed(2)}%">${last ? w.to : y}</span>`;
                    }).join('')}
                    ${estMark}
                </div>
                <div class="rep-tl-legend">
                    <span><i class="seg-covered"></i>${esc(re.legendCovered)}</span>
                    <span><i class="seg-norecords"></i>${esc(re.legendNoRecords)}</span>
                    <span><i class="seg-rest"></i>${esc(re.legendRest)}</span>
                </div>
            </div>`);
        }

        if (edge.books.length > 0) {
            parts.push(`<div class="rep-block"><div class="rep-sub">${esc(re.books)}</div><ul class="rep-list">
                ${edge.books.map(b => `<li>${esc(b.title)}${b.access ? ` · <span class="rep-access">${esc(re.access[b.access] ?? b.access)}</span>` : ''}</li>`).join('')}
            </ul></div>`);
        }

        if (edge.tasks.length > 0 || edge.tried.length > 0) {
            const heldWhy = (t: ResearchEdge['tasks'][number]): string => {
                const n = re.next;
                if (t.held === 'paused') return n.heldPaused;
                if (t.held === 'done') return n.heldDone;
                if (t.held === 'off-tree') return n.heldOffTree;
                if (t.held === 'parked') return n.heldParked(t.until && /^\d{4}-\d{2}-\d{2}$/.test(t.until) ? formatFlexDate(t.until) : t.until ?? '');
                return t.held ?? '';
            };
            parts.push(`<div class="rep-block"><div class="rep-sub">${esc(re.tasks)}</div>
                ${edge.tasks.length > 0 ? `<ol class="rep-tasks">${edge.tasks.map(t => `
                    <li class="${t.held ? 'is-held' : ''}">
                        <span class="rep-task-pos">${t.pos ? `${t.pos}.` : '·'}</span>
                        <span class="rep-task-body">
                            <span class="rep-task-title">${esc(t.title)}</span>${t.held ? ` <span class="rep-task-held">(${esc(heldWhy(t))})</span>` : ''}
                            ${t.note ? `<span class="rep-task-note">${esc(t.note)}</span>` : ''}
                        </span>
                    </li>`).join('')}</ol>` : ''}
                ${edge.tried.length > 0 ? `<details class="rep-tried"><summary>${esc(re.tried(edge.tried.length))}</summary>
                    <div class="rep-tried-ids">${edge.tried.map(esc).join(', ')}</div></details>` : ''}
            </div>`);
        }

        const work: string[] = [];
        if (edge.searches !== undefined) work.push(re.searches(edge.searches));
        // The agent's sessions and their price: not in an archive.
        if (edge.sessions && !this.activeResearchAgentless()) {
            work.push(re.sessions(edge.sessions.n));
            if (edge.sessions.cost !== undefined) work.push(re.cost(edge.sessions.cost.toFixed(2), !!edge.sessions.partial));
        }
        if (edge.last) work.push(re.last(formatFlexDate(edge.last)));
        if (work.length > 0) parts.push(`<div class="rep-block"><div class="rep-sub">${esc(re.work)}</div><div class="rep-work">${esc(work.join(' · '))}</div></div>`);

        if (edge.hypos.length > 0) {
            const titles = new Map((person.research?.hypotheses ?? []).filter(h => h.id).map(h => [h.id!, h.title]));
            parts.push(`<div class="rep-block"><div class="rep-sub">${esc(strings.research.hypotheses)}</div>
                ${edge.hypos.map(h => {
                    const families = h.join ? hypoFamilies(h) : [];
                    const joinLine = (f: (typeof families)[number]): string[] => [
                        `${esc(re.possibleLink)}${families.length > 1 && f.variants.length > 0 ? `, ${esc(re.versions(f.variants))}` : ''}: `
                            + `<button type="button" class="link-button rep-join" data-person="${esc(f.personId)}">${esc(personName(f.personId))}</button>`,
                        f.size ? esc(re.islandFamily(f.size)) : '',
                        f.held ? esc(re.hypoWaiting(f.held)) : '',
                    ];
                    const tests = h.tests.length > 0 ? `${esc(re.hypoTests)} ${esc(h.tests.join(', '))}` : '';
                    // One family: one line with the tests; several: a line each, the tests below.
                    const lines = families.length > 1
                        ? [...families.map(f => joinLine(f).filter(Boolean).join(' · ')), tests]
                        : [[...(families[0] ? joinLine(families[0])
                            // Its person not in this tree's data: the research's numbers alone.
                            : [h.island ? esc(re.islandFamily(h.island)) : '', h.held ? esc(re.hypoWaiting(h.held)) : '']), tests].filter(Boolean).join(' · ')];
                    const bits = lines.filter(Boolean);
                    return `<div class="rep-hypo">
                        ${titles.has(h.id)
                            // Its versions are in the hypotheses below: a link there.
                            ? `<button type="button" class="link-button rep-hypo-title rep-hypo-go" data-hypo="${esc(h.id)}">${esc(titles.get(h.id)!)}</button>`
                            : `<div class="rep-hypo-title">${esc(h.id)}</div>`}
                        ${bits.map(b => `<div class="rep-hypo-meta">${b}</div>`).join('')}
                    </div>`;
                }).join('')}
            </div>`);
        }

        const openConflicts = (person.research?.conflicts ?? []).filter(c => c.status === 'open' && edge.conflicts.includes(c.id)).length;
        if (openConflicts > 0) {
            parts.push(`<div class="rep-block"><button type="button" class="link-button rep-conflicts">${esc(strings.research.conflicts)}: ${esc(re.conflictsGo(openConflicts))}</button></div>`);
        }

        // Actions the research already has (its mark), only where it announced them;
        // none in an archive (each leads to an agent): its edge is a record.
        const ref = this.personResearchRef(personId);
        const actions: string[] = [];
        if (ref && !this.activeResearchNoAgent()) {
            const decide = next === 'decide';
            if (this.researchLinkHere('chat')) {
                actions.push(`<button type="button" class="${decide ? 'primary' : 'secondary'} rep-action" data-do="chat">${researchActionLabel(decide ? re.decideInChat : re.chat, researchLinkMark('chat'))}</button>`);
            }
            if (this.researchLinkHere('review')) {
                actions.push(`<button type="button" class="secondary rep-action" data-do="review">${researchActionLabel(re.review, researchLinkMark('review'))}</button>`);
            }
            const pausedOrDone = edge.scope === 'paused' || (next === 'held' && edge.tasks.some(t => t.held === 'paused' || t.held === 'done'));
            // Through the bridge of a research that manages its directions (no mark), else in its terminal.
            const viaBridge = !!edge.research && !!this.edgeBridgeDirection(edge.research);
            if (pausedOrDone && edge.research && (viaBridge || this.researchLinkAvailable('direction'))) {
                actions.push(`<button type="button" class="secondary rep-action" data-do="resume">${viaBridge
                    ? esc(re.resume) : researchActionLabel(re.resume, researchLinkMark('direction', {}))}</button>`);
            }
            const waitingTask = edge.tasks.find(t => t.stat === 'waiting') ?? (next === 'waiting' ? edge.tasks[0] : undefined);
            if (waitingTask && this.researchLinkAvailable('task')) {
                actions.push(`<button type="button" class="secondary rep-action" data-do="task" data-task="${esc(waitingTask.id)}">${researchActionLabel(re.answer, researchLinkMark('task'))}</button>`);
            }
        }
        if (actions.length > 0) parts.push(`<div class="rep-actions">${actions.join('')}</div>`);

        return `<section class="person-research-section research-edge-section" id="research-edge-section">
            <details open>
                <summary class="rep-head"><span class="rep-title">${esc(re.sectionTitle)}</span>${stale ? `<span class="rep-asof">${esc(stale)}</span>` : ''}</summary>
                <div class="rep-body">${parts.join('')}</div>
            </details>
        </section>`;
    },

    /** Wire the section's links (inside the dialog `root`). */
    bindResearchEdgeSection(root: HTMLElement, personId: PersonId): void {
        const edge = DataManager.getPerson(personId)?.research?.edge;
        root.querySelectorAll<HTMLButtonElement>('.rep-join').forEach(btn => {
            btn.onclick = () => {
                this.closePersonResearchDialog();
                // A104, 8a: the tree laid out anew under the canvas overlay (painted first).
                void canvasBusy(() => TreeRenderer.setFocus(btn.dataset.person as PersonId));
            };
        });
        root.querySelectorAll<HTMLButtonElement>('.rep-hypo-go').forEach(btn => {
            btn.onclick = () => { this.openResearchHypothesis(root, btn.dataset.hypo ?? ''); };
        });
        root.querySelector<HTMLButtonElement>('.rep-conflicts')?.addEventListener('click', () => {
            root.querySelector('.person-research-conflict, .person-research-decided')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        });
        root.querySelectorAll<HTMLButtonElement>('.rep-action').forEach(btn => {
            btn.onclick = () => {
                const person = this.personResearchRef(personId);
                if (!person) return;
                const what = btn.dataset.do;
                if (what === 'chat') {
                    const url = this.activeResearchLink('chat', { person });
                    if (url) this.launchResearchLink(url, 'agent');
                } else if (what === 'review') {
                    const url = this.activeResearchLink('review', { person, scope: 'person' });
                    if (url) this.launchResearchLink(url);
                } else if (what === 'resume' && edge?.research) {
                    const d = this.edgeBridgeDirection(edge.research);
                    if (d) void this.resumeEdgeDirection(btn, d);
                    else this.runDirection(edge.research, 'resume');
                } else if (what === 'task' && btn.dataset.task) {
                    const url = this.activeResearchLink('task', { task: btn.dataset.task });
                    if (url) this.launchResearchLink(url);
                }
            };
        });
    },

    /**
     * The open "What the research knows" of `personId`: its section of the
     * research edge drawn again from the data now (a hypothesis decided and
     * loaded links the family, the "?" edge goes; spec 074 DEV §4).
     */
    refreshResearchEdgeSection(personId: PersonId): void {
        const dialog = document.querySelector<HTMLElement>(`#person-research-modal[data-person="${CSS.escape(personId)}"]`);
        const old = dialog?.querySelector<HTMLElement>('#research-edge-section');
        if (!dialog || !old) return;
        const html = this.researchEdgeSectionHtml(personId).trim();
        if (!html) {
            if (old.contains(document.activeElement)) dialog.querySelector<HTMLElement>('#person-research-close-x')?.focus({ preventScroll: true });
            old.remove();
            return;
        }
        const tmp = document.createElement('template');
        tmp.innerHTML = html;
        const next = tmp.content.firstElementChild as HTMLElement | null;
        if (!next || next.isEqualNode(old)) return;
        old.replaceWith(next);
        this.bindResearchEdgeSection(dialog, personId);
    },

    /** The followed research's direction to change through its bridge (null: an older research, or one it does not list). */
    edgeBridgeDirection(id: string): LiveDirection | null {
        if (!this.managesDirections()) return null;
        return liveSession()?.researches.find(d => d.id === id) ?? null;
    },

    /**
     * Resume a paused (or ended) direction from the person's research edge
     * through the bridge: the toast with Undo as in the Overview; a refusal
     * said under the actions, the button there to try again.
     */
    async resumeEdgeDirection(btn: HTMLButtonElement, d: LiveDirection): Promise<void> {
        const actions = btn.closest<HTMLElement>('.rep-actions');
        actions?.parentElement?.querySelector('.rep-problem')?.remove();
        btn.disabled = true;
        btn.setAttribute('aria-busy', 'true');
        const ok = await this.changeDirectionState(d, 'resume');
        btn.removeAttribute('aria-busy');
        if (!btn.isConnected) return;
        if (ok) {
            // Running again: nothing to resume here any more.
            const next = actions?.querySelector<HTMLButtonElement>('.rep-action:not([data-do="resume"])');
            btn.remove();
            if (actions && !actions.querySelector('.rep-action')) actions.remove();
            next?.focus({ preventScroll: true });
            return;
        }
        btn.disabled = false;
        const s = liveSession();
        const box = document.createElement('div');
        box.className = 'research-direction__problem is-danger rep-problem';
        box.setAttribute('role', 'alert');
        box.textContent = directionProblemText(d.id)
            || (s && s.lostSince !== null ? strings.live.dirBridgeDown : strings.live.dirNotSaved);
        actions?.after(box);
        btn.focus({ preventScroll: true });
    },

    // ==================== SETTINGS → TREE ====================

    /** "Research edge" and "Motion while the agent works": research trees only. */
    renderResearchEdgeSettings(): void {
        // "Linked in the view only" right under it (its own conditions).
        this.renderViewLinksSettings();
        const host = document.getElementById('research-edge-settings');
        if (!host) return;
        const treeId = DataManager.getCurrentTreeId();
        const research = !!treeId && !!DataManager.getData().researchAsOf;
        host.hidden = !research;
        if (!research || !treeId) { host.innerHTML = ''; return; }
        const re = strings.researchEdge;
        // A copy someone passed on has the findings only (no next, no queue):
        // "for you" and the motion mean nothing there.
        const work = DataManager.getAllPersons().some(p => {
            const e = p.research?.edge;
            return !!e && (e.next !== undefined || e.tasks.length > 0);
        });
        const stored = TreeManager.getResearchEdgeMode(treeId);
        const mode = !work && stored === 'mine' ? 'all' : stored;
        const option = (value: ResearchEdgeMode, label: string): string => `
            <label class="settings-radio sel-opt" data-sel-form="seg">
                <input type="radio" name="research-edge-mode" value="${value}"${mode === value ? ' checked' : ''}>
                <span>${esc(label)}</span>
            </label>`;
        host.innerHTML = `
            <div class="settings-row settings-row-stacked">
                <span class="settings-text">
                    <span class="settings-name" id="research-edge-label">${esc(re.settingLabel)}</span>
                    <span class="settings-desc">${esc(re.settingHint)}</span>
                </span>
                <div class="settings-options settings-segment sel-seg" role="radiogroup" aria-labelledby="research-edge-label">
                    ${option('off', re.modeOff)}${work ? option('mine', re.modeMine) : ''}${option('all', re.modeAll)}
                </div>
            </div>
            ${work && !this.activeResearchAgentless() ? `<label class="settings-checkbox settings-row settings-row-dependent${mode === 'off' ? ' is-disabled' : ''}">
                <input type="checkbox" id="research-edge-motion-toggle"${TreeManager.isResearchEdgeMotion(treeId) ? ' checked' : ''}${mode === 'off' ? ' disabled' : ''}>
                <span class="settings-text">
                    <span class="settings-name">${esc(re.motionLabel)}</span>
                    <span class="settings-desc">${esc(re.motionHint)}</span>
                </span>
            </label>` : ''}`;
        host.querySelectorAll<HTMLInputElement>('input[name="research-edge-mode"]').forEach(input => {
            input.onchange = () => {
                const value = input.value as ResearchEdgeMode;
                if (value !== 'off' && value !== 'mine' && value !== 'all') return;
                TreeManager.setResearchEdgeMode(treeId, value);
                this.renderResearchEdgeSettings();
                host.querySelector<HTMLInputElement>(`input[name="research-edge-mode"][value="${value}"]`)?.focus();
                // A151, 6.2 → §8: the choice at once, the tree drawn anew under the canvas overlay (painted first).
                void canvasBusy(() => TreeRenderer.renderAsync());
            };
        });
        host.querySelector<HTMLInputElement>('#research-edge-motion-toggle')?.addEventListener('change', (e) => {
            TreeManager.setResearchEdgeMotion(treeId, (e.target as HTMLInputElement).checked);
            void canvasBusy(() => TreeRenderer.renderAsync());
        });
    },
});
