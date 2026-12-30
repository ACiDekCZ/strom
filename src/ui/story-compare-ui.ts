/**
 * The new version of an approved story (Story.draft) against the approved one:
 * the comparison dialog (src/story-compare.ts sets its body) and what opens it
 * — the reader, the person dialog, the family book, the card's badge and
 * "Waiting for you". The decision itself is the research's: the two buttons
 * hand over strom-research://story…&do=final|keep and the terminal asks; the
 * tree changes when it is next loaded from the research.
 *
 * See src/ui/module.ts for the composition pattern.
 */

import { researchActionLabel } from './research-open-mark.js';
import { DataManager } from '../data.js';
import { strings, getCurrentLanguage } from '../strings.js';
import { PersonId, PartnershipId, Story } from '../types.js';
import type { HouseResearch } from '../house-bridge.js';
import { houseLabel, houseTitle } from '../houses.js';
import { formatFlexDate } from '../dates.js';
import { storyProseHtml } from '../story-text.js';
import { sourceCodeNamer, storyBasisShown, storyBasisWords, storyFactText } from '../story-sources.js';
import { storyCompareHtml, wireStoryCompare, STORY_COMPARE_CSS } from '../story-compare.js';
import { ResearchStoryDo, LiveWaiting, researchLinkMark } from '../research-link.js';
import { uiModule } from './module.js';
import { normalizeModal } from './modal-skeleton.js';
import { shownName } from '../person-name.js';

const COMPARE_ID = 'story-compare-modal';
const STYLE_ID = 'story-compare-style';

/**
 * Whose story: a person's, a couple's, or a house's (spec 145 T4: the research's record A…, its name, its story as
 * the research sends it — no copy of it is in the tree).
 */
export type StoryTarget = { personId: PersonId } | { partnershipId: PartnershipId } | HouseStoryTarget;
export interface HouseStoryTarget {
    house: string;
    name: string;
    story: Story;
}

/** A house's approved story with its new version as a target of the comparison, or null (no new version waits). */
export function houseStoryTarget(research: HouseResearch, name: string): HouseStoryTarget | null {
    const st = research.story;
    if (!research.id || !st || st.status !== 'final' || !st.draft) return null;
    return {
        house: research.id, name,
        story: {
            status: 'final', ...(st.title ? { title: st.title } : {}), text: st.text,
            draft: { ...(st.draft.title ? { title: st.draft.title } : {}), text: st.draft.text, ...(st.draft.at ? { at: st.draft.at } : {}) },
        },
    };
}

/**
 * What was handed to the research for which new version, for this session
 * only. Keyed by whose story; it holds while the same new version waits — the
 * next load from the research drops the draft (or brings another) and with it
 * the choice.
 */
const choices = new Map<string, { how: ResearchStoryDo; draft: string }>();

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** `**bold**` in a short line of UI text (the banner sentence). */
export function storyBannerHtml(text: string): string {
    return esc(text).replace(/\*\*(?=\S)([^*]+?)\*\*/g, '<strong>$1</strong>');
}

function personName(id: PersonId): string {
    const p = DataManager.getPerson(id);
    return p ? shownName(p) : '?';
}

/** The story a target carries, when a new version waits beside it. */
export function storyWithDraft(target: StoryTarget): Story | null {
    const story = 'house' in target ? target.story : 'personId' in target
        ? DataManager.getPerson(target.personId)?.story
        : DataManager.getPartnership(target.partnershipId)?.story;
    return story?.status === 'final' && story.draft?.text?.trim() ? story : null;
}

/** When the research wrote the new version, in the UI language (undefined: it did not say). */
export function draftDate(story: Story): string | undefined {
    const at = story.draft?.at;
    if (!at) return undefined;
    const lang = getCurrentLanguage();
    return formatFlexDate(at, lang) || undefined;
}

function targetKey(target: StoryTarget): string {
    if ('house' in target) return `house:${target.house}`;
    if ('personId' in target) return target.personId;
    const u = DataManager.getPartnership(target.partnershipId);
    return u ? [u.person1Id, u.person2Id].sort().join('+') : target.partnershipId;
}

/** The couple's names, "A and B". */
function coupleName(id: PartnershipId): string {
    const u = DataManager.getPartnership(id);
    return u ? strings.story.couple(personName(u.person1Id), personName(u.person2Id)) : '?';
}

const byRefn = (refn: string | undefined): PersonId | null =>
    refn ? DataManager.getAllPersons().find(p => p.refn === refn)?.id ?? null : null;

/**
 * Whose story a "Waiting for you" item is about (kind "story"): the person,
 * or with a partner their couple. Null when the tree does not have it (yet).
 */
export function storyWaitingTarget(w: LiveWaiting): StoryTarget | null {
    if (w.kind !== 'story') return null;
    const a = byRefn(w.person);
    if (!a) return null;
    if (!w.partner) return { personId: a };
    const b = byRefn(w.partner);
    const u = b ? Object.values(DataManager.getData().partnerships).find(x =>
        (x.person1Id === a && x.person2Id === b) || (x.person1Id === b && x.person2Id === a)) : undefined;
    return u ? { partnershipId: u.id } : null;
}

/** The people a story item names, in order (one, or both partners). */
export function storyWaitingPeople(w: LiveWaiting): { id: PersonId; name: string }[] {
    return [w.person, w.partner].map(byRefn).filter((id): id is PersonId => !!id).map(id => ({ id, name: personName(id) }));
}

/** "A and B" of a story item, each name a link that shows the person in the tree (null without them). */
export function storyPeopleLinks(w: LiveWaiting, show: (id: PersonId) => void): HTMLElement | null {
    const people = storyWaitingPeople(w);
    if (people.length === 0) return null;
    const who = document.createElement('span');
    who.className = 'live-waiting-who';
    // "A and B" with each name a link: the words between come from the string.
    const joiner = strings.story.couple('\u0000', '\u0000').split('\u0000')[1];
    people.forEach((p, i) => {
        if (i > 0) who.append(joiner);
        const link = document.createElement('button');
        link.type = 'button';
        link.className = 'live-person-link';
        link.textContent = p.name;
        link.title = strings.research.showInTree;
        link.onclick = (e) => { e.stopPropagation(); show(p.id); };
        who.appendChild(link);
    });
    return who;
}

export const storyCompareMethods = uiModule({
    /**
     * A house's story waiting for approval (kind 'houseStory', spec 145 T4): "The story of house čp. N waits for
     * approval" (the research's own words when the tree has not the house).
     */
    houseStoryWaitingText(w: LiveWaiting): string {
        const house = w.house ? this.treeHouseOf(w.house) : null;
        return house ? strings.houses.storyWaiting(houseLabel(house.text)) : w.what;
    },

    /** The town and the house of a house's story waiting ("Bělokamen čp. 16"), or '' (not the tree's). */
    houseStoryWaitingWho(w: LiveWaiting): string {
        const house = w.house ? this.treeHouseOf(w.house) : null;
        return house ? houseTitle(house) : '';
    },

    /** Its row's text and "House čp. N ›" to the house page at its story (the research's terminal without the house). */
    appendHouseStoryWaiting(text: HTMLElement, w: LiveWaiting): HTMLButtonElement | null {
        text.textContent = '';
        const what = document.createElement('span');
        what.className = 'live-waiting-what';
        const kind = document.createElement('span');
        kind.className = 'live-kind-story';
        kind.textContent = strings.live.kindStory;
        what.append(kind, this.houseStoryWaitingText(w));
        text.appendChild(what);
        return this.houseStoryOpenButton(w);
    },

    /** "House čp. N ›" to the house page at its story (the research's terminal without the house). */
    houseStoryOpenButton(w: LiveWaiting): HTMLButtonElement | null {
        const way = this.waitingAnswerWay(w);
        if (way !== 'house') return this.waitingWayButton(w, way);
        const house = w.house ? this.treeHouseOf(w.house) : null;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'live-waiting-answer house-page-link';
        btn.textContent = house ? strings.houses.integration.houseLink(houseLabel(house.text)) : strings.houses.answer;
        if (house) btn.dataset.house = house.id;
        btn.onclick = (e) => { e.stopPropagation(); this.openHouseStoryWaiting(w); };
        return btn;
    },

    /** The house's page at its story (without the house in the tree the button is the research's link: houseStoryOpenButton). */
    openHouseStoryWaiting(w: LiveWaiting): void {
        const house = w.house ? this.treeHouseOf(w.house) : null;
        if (!house) return;
        if (this.houseOpenMain()) { this.openHouse(house.id); return; }
        this.openHousePage(house.id, undefined, { section: 'story' });
    },

    /**
     * A "Waiting for you" row of a story's new version: the label, whose it is
     * (each name shows the person in the tree) and "Compare" — the comparison
     * here in the app; without the story in the tree, the research's own way.
     */
    appendStoryWaiting(text: HTMLElement, w: LiveWaiting, show: (id: PersonId) => void): HTMLButtonElement | null {
        const L = strings.story;
        text.textContent = '';
        const what = document.createElement('span');
        what.className = 'live-waiting-what';
        const kind = document.createElement('span');
        kind.className = 'live-kind-story';
        kind.textContent = strings.live.kindStory;
        what.append(kind, L.nvWaitingItem);
        text.appendChild(what);
        const who = storyPeopleLinks(w, show);
        if (who) text.appendChild(who);
        return this.storyCompareButton(w);
    },

    /** "Compare": the comparison here in the app; without the story in the tree, the research's link to it (null: neither). */
    storyCompareButton(w: LiveWaiting): HTMLButtonElement | null {
        const way = this.waitingAnswerWay(w);
        if (way !== 'compare') return this.waitingWayButton(w, way);
        const L = strings.story;
        const compare = document.createElement('button');
        compare.type = 'button';
        compare.className = 'live-waiting-answer';
        compare.textContent = L.compare;
        compare.onclick = () => this.answerResearchTask(w);
        return compare;
    },

    /** The decision links for a target ({} without them: not a computer, no announced links, …). */
    storyCompareUrls(target: StoryTarget): { final?: string; keep?: string } {
        const url = (how: ResearchStoryDo): string | null => 'house' in target
            ? this.activeResearchLink('story', { house: target.house, storyDo: how })
            : 'personId' in target
            ? this.storyDraftUrl(target.personId, how)
            : this.coupleStoryDraftUrl(target.partnershipId, how);
        const final = url('final'), keep = url('keep');
        return final && keep ? { final, keep } : {};
    },

    /**
     * Open the comparison. `approved` replaces the approved text and title
     * (the person dialog: what is in its fields now, saved or not). Over the
     * reader or the person dialog it is pushed on the dialog stack, so Escape
     * goes back to them.
     */
    showStoryCompare(target: StoryTarget, approved?: { title?: string; text: string }): void {
        const story = storyWithDraft(target);
        if (!story?.draft) return;
        this.closeStoryCompare();
        ensureStoryCompareStyle(document);
        const L = strings.story;
        const who = 'house' in target ? target.name : 'personId' in target ? personName(target.personId) : coupleName(target.partnershipId);
        const body = storyCompareHtml({
            approved: {
                title: approved ? (approved.title || undefined) : story.title,
                text: approved?.text ?? story.text,
                facts: story.facts,
                note: story.note,
                sources: story.sources,
            },
            draft: story.draft,
        }, L, {
            idPrefix: 'story-compare',
            prose: (text, title) => storyProseHtml(text, { title }),
            // What each version is based on (one folded section); a bare source code in the text read as the source's title.
            // A house's facts are the research's items, not the tree's: not shown (as on its page).
            basis: 'house' in target ? undefined : {
                shown: v => storyBasisShown(DataManager.getData().sources, v, f => storyFactText(f, strings, getCurrentLanguage())),
                words: storyBasisWords(strings),
            },
            name: sourceCodeNamer(DataManager.getData().sources),
        });

        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay active';
        overlay.id = COMPARE_ID;
        overlay.innerHTML = `
            <div class="modal modal--md story-compare" role="dialog" data-dialog-kind="info" aria-modal="true" aria-labelledby="story-compare-heading">
                <div class="modal-header">
                    <div class="audit-log-heading">
                        <h2 id="story-compare-heading">${esc(L.compareTitle)}</h2>
                        <div class="audit-log-subtitle">${esc(L.compareSub(who, draftDate(story)))}</div>
                    </div>
                    <button type="button" class="close-btn" data-compare-close aria-label="${esc(strings.buttons.close)}">&times;</button>
                </div>
                <div class="story-compare-body">${body}</div>
                <div class="buttons story-compare-foot" id="story-compare-foot"></div>
            </div>`;
        document.body.appendChild(overlay);
        overlay.onclick = (e) => { if (e.target === overlay) this.closeStoryCompare(); };
        overlay.querySelector<HTMLButtonElement>('[data-compare-close]')!.onclick = () => this.closeStoryCompare();
        wireStoryCompare(overlay);
        this.renderStoryCompareFoot(target, story, false);
        this.pushDialog(COMPARE_ID);
        normalizeModal(overlay.querySelector('.modal') as HTMLElement);
        overlay.querySelector<HTMLButtonElement>('.sc-tab[aria-selected="true"]')?.focus({ preventScroll: true });
    },

    /** The footer: the decision, the way to it elsewhere, or what was sent. `justSent`: this open sent it. */
    renderStoryCompareFoot(target: StoryTarget, story: Story, justSent: boolean): void {
        const foot = document.getElementById('story-compare-foot');
        if (!foot) return;
        const L = strings.story;
        const urls = this.storyCompareUrls(target);
        // A paired device: decided here, asked with the text whole (spec 157 K3.2).
        const here = this.deviceStoryOf(target);
        const sent = choices.get(targetKey(target));
        const choice = sent && sent.draft === story.draft?.text ? sent.how : null;
        const close = `<button type="button" class="secondary" data-compare-close data-dismiss>${esc(strings.buttons.close)}</button>`;
        const label = (how: ResearchStoryDo): string => how === 'final' ? L.choiceFinal : L.choiceKeep;
        foot.className = 'buttons story-compare-foot';
        if (choice && justSent) {
            foot.classList.add('story-compare-foot--note');
            foot.innerHTML = `<div class="story-compare-msg" role="status"><strong>${esc(L.sentTitle(label(choice)))}</strong><span>${esc(L.sentBody)}</span></div>${close}`;
        } else if (choice && urls.final) {
            foot.classList.add('story-compare-foot--note');
            foot.innerHTML = `<div class="story-compare-msg">${esc(L.sentAgain(label(choice)))}</div>`
                + `<button type="button" class="link-button" data-compare-again>${researchActionLabel(L.openAgain, researchLinkMark('story'))}</button>${close}`;
        } else if (here) {
            foot.innerHTML = `${close}<span class="story-compare-gap"></span>`
                + `<button type="button" class="secondary" data-compare-do="keep">${esc(L.keepOld)}</button>`
                + `<button type="button" class="primary" data-compare-do="final">${esc(L.takeNew)}</button>`;
        } else if (urls.final && urls.keep) {
            foot.innerHTML = `${close}<span class="story-compare-gap"></span>`
                + `<button type="button" class="secondary" data-compare-do="keep">${researchActionLabel(L.keepOld, researchLinkMark('story'))}</button>`
                + `<button type="button" class="primary" data-compare-do="final">${researchActionLabel(L.takeNew, researchLinkMark('story'))}</button>`;
        } else {
            foot.classList.add('story-compare-foot--note');
            foot.innerHTML = `<div class="story-compare-msg">${esc(L.decideOnDesktop)}</div>${close}`;
        }
        foot.querySelectorAll<HTMLButtonElement>('[data-compare-close]').forEach(b => { b.onclick = () => this.closeStoryCompare(); });
        foot.querySelectorAll<HTMLButtonElement>('[data-compare-do]').forEach(b => {
            b.onclick = () => {
                const how = b.dataset.compareDo as ResearchStoryDo;
                if (here) {
                    void this.openDeviceStory(here, how, { from: b, done: () => this.closeStoryCompare() });
                    return;
                }
                const url = urls[how];
                if (!url) return;
                // No general "Opening in the research…" here: the footer says
                // the choice is not made until the terminal confirms it.
                this.handOverResearchLink(url);
                choices.set(targetKey(target), { how, draft: story.draft?.text ?? '' });
                this.renderStoryCompareFoot(target, story, true);
                foot.querySelector<HTMLButtonElement>('[data-compare-close]')?.focus();
            };
        });
        const again = foot.querySelector<HTMLButtonElement>('[data-compare-again]');
        if (again && choice) again.onclick = () => { const url = urls[choice]; if (url) this.handOverResearchLink(url); };
    },

    closeStoryCompare(): void {
        document.getElementById(COMPARE_ID)?.remove();
        this.dialogStack = this.dialogStack.filter(d => d !== COMPARE_ID);
    },

    /**
     * The family book's window: each "Compare" there opens the same comparison
     * in a <dialog> of the book itself (the book is a window of its own, the
     * app's dialogs cannot reach it), with the same decision footer.
     */
    wireBookStoryCompare(doc: Document): void {
        // View mode (spec 153 §6, I1): the book to read, no comparing or taking over of a story.
        if (DataManager.isBrowse()) {
            doc.querySelectorAll('[data-story-compare]').forEach(b => b.remove());
            return;
        }
        doc.querySelectorAll<HTMLButtonElement>('[data-story-compare]').forEach(btn => {
            btn.addEventListener('click', () => {
                const dialog = doc.getElementById(btn.dataset.storyCompare ?? '') as HTMLDialogElement | null;
                if (!dialog) return;
                if (!dialog.dataset.wired) {
                    dialog.dataset.wired = '1';
                    wireStoryCompare(dialog);
                    dialog.querySelectorAll<HTMLButtonElement>('[data-compare-close]').forEach(b => b.addEventListener('click', () => dialog.close()));
                    dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
                    const target: StoryTarget | null = dialog.dataset.storyPerson
                        ? { personId: dialog.dataset.storyPerson as PersonId }
                        : dialog.dataset.storyCouple ? { partnershipId: dialog.dataset.storyCouple as PartnershipId } : null;
                    dialog.querySelectorAll<HTMLAnchorElement>('a[data-compare-do]').forEach(a => a.addEventListener('click', () => {
                        const how = a.dataset.compareDo as ResearchStoryDo;
                        const L = strings.story;
                        const foot = dialog.querySelector<HTMLElement>('.bc-foot');
                        if (foot) {
                            foot.classList.add('bc-foot--note');
                            foot.innerHTML = `<div class="bc-msg" role="status"><strong>${esc(L.sentTitle(how === 'final' ? L.choiceFinal : L.choiceKeep))}</strong><span>${esc(L.sentBody)}</span></div><button type="button" class="bc-btn" data-compare-close>${esc(strings.buttons.close)}</button>`;
                            foot.querySelector<HTMLButtonElement>('[data-compare-close]')?.addEventListener('click', () => dialog.close());
                        }
                        if (target) choices.set(targetKey(target), { how, draft: storyWithDraft(target)?.draft?.text ?? '' });
                    }));
                }
                dialog.showModal();
            });
        });
    },
});

/** The comparison's look, once per document (the book carries its own copy). */
function ensureStoryCompareStyle(doc: Document): void {
    if (doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = STORY_COMPARE_CSS;
    doc.head.appendChild(style);
}
