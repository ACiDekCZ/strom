/**
 * The person detail to read in view mode (spec 153 §2): a click on a card,
 * a long press, Enter / Space on it, or "Person detail" in the fan opens it
 * instead of the edit menu. The person as the person page shows them (the
 * portrait, the name, the facts), the story's first sentences with "Read
 * more", the parents, spouses and children (a name focuses on them), the
 * way to the person page, then the rows of reading and of the view
 * (getPersonMenuActions in view mode).
 *
 * A floating panel beside the card on desktop and tablet (a touch tablet
 * too); a bottom sheet on a phone and a phone held sideways. Esc closes it,
 * focus goes back to the card it was opened from by the keyboard.
 */

import { ensureCard } from '../card-drawing.js';
import { withRemoteThumbs } from '../image-src.js';
import { DataManager } from '../data.js';
import { strings } from '../strings.js';
import { PersonId, Person } from '../types.js';
import { uiModule } from './module.js';
import { shownName, shownNameFull } from '../person-name.js';
import { personPagesHeld, readPersonPages, treeForPersonPages, type PagesAsked } from '../tree-held.js';
import { busyProg } from './busy-prog.js';
import { preparePersonPageData, personPageHeaderHtml, PersonPageGroups } from '../person-page.js';
import { imageLoads } from '../image-loads.js';
import { inBirthOrder, unionsInOrder } from '../marriage-order.js';
import { startImageHydrator } from '../image-src.js';
import { POOL_REF, POOL_REF_ATTR } from '../image-ref.js';
import { openImageViewer } from './image-viewer.js';
import { MQ_MOBILE, MQ_PHONE_LANDSCAPE } from '../breakpoints.js';
import { ensurePageCss } from './person-page-ui.js';

/** The detail's story lead: at most this many characters (whole sentences). */
const STORY_LEAD_MAX = 220;

/** No group of the page: the header needs the person and their facts only. */
const NO_GROUPS: PersonPageGroups = {
    history: false, childEvents: false, excerpts: false, materials: false, pdf: false, sources: false, research: false,
};

function esc(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * The first one or two sentences of a story as plain text, whole sentences
 * up to `max` characters: headings, list marks, emphasis and the research's
 * source codes ("[S0164]") left out. A first sentence longer than `max` is
 * cut at a word with "…".
 */
export function storyLead(text: string, max = STORY_LEAD_MAX): string {
    const plain = text.replace(/\r\n?/g, '\n').split('\n')
        .filter(line => !/^\s*#/.test(line))
        .map(line => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ''))
        .join(' ')
        .replace(/\s*\[(?:[A-Z]{1,3}\d+)(?:\s*[,;]\s*[A-Z]{1,3}\d+)*\]/g, '')
        .replace(/\*\*|__|(?<![\p{L}\p{N}])[*_]|[*_](?![\p{L}\p{N}])/gu, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!plain) return '';
    const sentences = storySentences(plain);
    let out = sentences[0];
    if (out.length > max) {
        const cut = out.slice(0, max);
        const at = cut.lastIndexOf(' ');
        return `${(at > max / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:–-]+$/, '')}…`;
    }
    if (sentences.length > 1 && out.length + 1 + sentences[1].length <= max) out = `${out} ${sentences[1]}`;
    return out;
}

/**
 * Words written with a dot that end no sentence (lower case, without the dot),
 * in the app's languages: house numbers ("čp. 12", "No. 12", "Nr. 16", "nr 12"),
 * titles, "née", born and died, and the common short forms. A single letter
 * (an initial, "č. p.") and a day or a century ("14. ledna", "am 14. Januar",
 * "im 19. Jahrhundert") are no sentence end either.
 */
const NO_SENTENCE_END = new Set([
    // cs
    'čp', 'čís', 'čj', 'tj', 'tzv', 'atd', 'apod', 'např', 'resp', 'sv', 'roč', 'st', 'ing', 'mudr', 'judr', 'phdr', 'mgr', 'bc',
    'dr', 'prof', 'nar', 'zem', 'zemř', 'pokř', 'odd', 'roz', 'manž', 'kat', 'ev', 'ul', 'nám', 'okr', 'pí', 'sl', 'vdp', 'kpt', 'por',
    // en
    'no', 'nos', 'mr', 'mrs', 'ms', 'jr', 'sr', 'rev', 'fr', 'vol', 'pp', 'ca', 'approx', 'etc', 'vs', 'bros', 'lt', 'capt', 'col', 'gen', 'sgt',
    // de
    'nr', 'str', 'hl', 'geb', 'gest', 'verh', 'kath', 'bzw', 'usw', 'vgl', 'hrsg', 'jh', 'jhd', 'sog', 'ggf', 'inkl', 'evtl', 'fam', 'pfr', 'hr',
    // pl
    'św', 'ks', 'ur', 'zm', 'zob', 'np', 'tzn', 'itd', 'itp', 'ok', 'wg', 'dz', 'pow', 'gm', 'woj', 'par', 'inż', 'im',
]);

/**
 * A text's sentences, trimmed. A sentence ends at "!", "?" or "…", or at a
 * dot followed by a space and a word that starts a sentence (not a lower-case
 * word, not a number), unless the dot closes a short form (NO_SENTENCE_END),
 * an initial or a day ("14."). Closing quotes and brackets stay with it.
 */
export function storySentences(text: string): string[] {
    const out: string[] = [];
    let start = 0;
    const end = /[.!?…]+["“”»«)\]]*/gu;
    for (let m = end.exec(text); m; m = end.exec(text)) {
        const after = m.index + m[0].length;
        if (after < text.length && !/\s/u.test(text[after])) continue;
        if (!/[!?…]/u.test(m[0])) {
            const next = text.slice(after).trimStart();
            if (/^["“„»«(\[]?[\p{Ll}\p{N}]/u.test(next)) continue;
            const word = /([\p{L}\p{N}]+)$/u.exec(text.slice(start, m.index))?.[1] ?? '';
            if (next && (/^\p{L}$/u.test(word) || /^\p{N}{1,2}$/u.test(word) || NO_SENTENCE_END.has(word.toLocaleLowerCase()))) continue;
        }
        const sentence = text.slice(start, after).trim();
        if (sentence) out.push(sentence);
        start = after;
    }
    const rest = text.slice(start).trim();
    if (rest) out.push(rest);
    return out;
}

/** The detail opens as a sheet: a phone, a phone held sideways. */
function detailAsSheet(): boolean {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        && (window.matchMedia(MQ_MOBILE).matches || window.matchMedia(MQ_PHONE_LANDSCAPE).matches);
}

/** Where the floating detail stands: beside the clicked card, the person's card or fan sector, else the window's middle. */
function anchorOf(personId: PersonId, anchor: MouseEvent | Element | null): { rect: DOMRect | null; x: number; y: number } {
    const fromEvent = anchor && 'clientX' in anchor ? anchor : null;
    if (!anchor) ensureCard(personId);
    const el = fromEvent ? (fromEvent.target as Element | null)?.closest?.('.person-card') ?? null
        : anchor instanceof Element ? anchor
            : document.querySelector(`.person-card[data-id="${CSS.escape(personId)}"]`)
                ?? document.querySelector(`[data-fan-person="${CSS.escape(personId)}"]`);
    const rect = el?.getBoundingClientRect() ?? null;
    if (rect && (rect.width > 0 || rect.height > 0)) return { rect, x: rect.right, y: rect.top };
    if (fromEvent) return { rect: null, x: fromEvent.clientX, y: fromEvent.clientY };
    return { rect: null, x: Math.max(8, window.innerWidth / 2 - 170), y: Math.max(8, window.innerHeight / 4) };
}

/** A relative's name: a link that focuses on them (the detail closes). */
function relativeLink(p: Person): string {
    const name = shownName(p);
    return `<button type="button" class="pp-link vw-detail-link" data-action="focus" data-person="${esc(p.id)}"`
        + ` aria-label="${esc(strings.viewMode.detailFocus(name))}">${esc(name)}</button>`;
}

/** Parents, each spouse (Husband / Wife / Partner) and the children, as the design's list of links. */
export function familyHtml(person: Person): string {
    const P = strings.personPage;
    const real = (id: PersonId | undefined): Person | undefined => {
        const p = id ? DataManager.getPerson(id) : undefined;
        return p && !p.isPlaceholder ? p : undefined;
    };
    const rows: [string, string][] = [];
    const parents = person.parentIds.map(real).filter((p): p is Person => !!p);
    if (parents.length) rows.push([P.parents, parents.map(relativeLink).join(' · ')]);
    const data = DataManager.getData();
    // The spouses in the order of the marriages (spec 152: set by hand, else by dates).
    for (const uid of unionsInOrder(data, person.id)) {
        const u = data.partnerships[uid];
        if (!u) continue;
        const partner = real(u.person1Id === person.id ? u.person2Id : u.person1Id);
        if (!partner) continue;
        const unmarried = u.status === 'partners' || u.status === 'separated';
        const label = unmarried ? P.partner : partner.gender === 'male' ? P.husband : partner.gender === 'female' ? P.wife : P.partner;
        rows.push([label, relativeLink(partner)]);
    }
    // The children by birth (inBirthOrder), as everywhere.
    const children = inBirthOrder(data, person.childIds).map(real).filter((p): p is Person => !!p);
    if (children.length) rows.push([P.children(children.length), children.map(relativeLink).join(' · ')]);
    if (rows.length === 0) return '';
    return `<dl class="vw-fam">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>`;
}

/** The detail's header before the tree is read: who it is. */
const waitingHeadHtml = (person: Person): string =>
    `<article class="pp vw-pp" aria-busy="true"><header class="pp-header"><h1 class="pp-name">${esc(shownName(person))}</h1></header></article>`;

export const personReadMethods = uiModule({
    /**
     * The detail of `personId` to read (view mode). `anchor`: the click on
     * the card, the element it stands beside, or null (the person's card or
     * fan sector, found).
     */
    showPersonReadDetail(personId: PersonId, anchor: MouseEvent | Element | null, tries = 0): void {
        const person = DataManager.getPerson(personId);
        if (!person) return;
        this.hideContextMenu();
        this.hideBottomSheet();
        ensurePageCss();
        // A large tree is protected in parts first: the detail is there at once with the name, the rest follows.
        const asked = this.personReadAsked(personId);
        const ready = tries >= 2 || personPagesHeld(asked);
        const read = { head: ready ? this.personReadHeadHtml(personId) : waitingHeadHtml(person), label: shownNameFull(person) };
        const wait = (panel: HTMLElement | null | undefined): void => {
            if (!ready && panel) this.awaitPersonRead(personId, panel, asked, () => this.showPersonReadDetail(personId, anchor, tries + 1));
        };
        if (detailAsSheet()) {
            this.showPersonBottomSheet(personId, true, read);
            const sheet = this.bottomSheet?.querySelector<HTMLElement>('.vw-detail-sheet');
            if (sheet) this.wirePersonReadHead(sheet);
            wait(sheet);
            return;
        }
        const actions = this.getPersonMenuActions(personId, true);
        const at = anchorOf(personId, anchor);
        const panel = this.mountPersonMenu(personId, actions, at.rect, at.x, at.y, read);
        this.wirePersonReadHead(panel);
        wait(panel);
    },

    /** What the detail's header needs the tree protected for (as the person page does). */
    personReadAsked(personId: PersonId): PagesAsked {
        const opts = this.personPageOptions(personId, { links: 'plain', groups: { ...NO_GROUPS }, research: false });
        return { mode: opts.privacy, lang: opts.lang, now: opts.now, view: imageLoads.view(DataManager.getData()), viewMark: imageLoads.viewMark() };
    },

    /** The detail shown with the name alone: shown again once the tree is read, unless it was closed meanwhile. */
    awaitPersonRead(personId: PersonId, panel: HTMLElement, asked: PagesAsked, again: () => void): void {
        const open = (): boolean => panel.isConnected && !!DataManager.getPerson(personId);
        const host = panel.querySelector<HTMLElement>('.vw-pp');
        const timer = setTimeout(() => { if (host?.isConnected) busyProg(host, null).set(strings.busy.generic); }, 1000);
        void readPersonPages(asked, open).finally(() => {
            clearTimeout(timer);
            if (open()) again();
        });
    },

    /** The detail's top: the person page's header, the story's lead, the family, "Person page". */
    personReadHeadHtml(personId: PersonId): string {
        const person = DataManager.getPerson(personId);
        if (!person) return '';
        const opts = this.personPageOptions(personId, { links: 'plain', groups: { ...NO_GROUPS }, research: false });
        const asked = this.personReadAsked(personId);
        const page = preparePersonPageData(asked.view, opts, {
            readOnly: true, browse: true, protected: treeForPersonPages(asked),
        });
        const header = withRemoteThumbs(personPageHeaderHtml(page, opts));
        const lead = person.story?.text?.trim() ? storyLead(person.story.text) : '';
        const story = lead
            ? `<p class="vw-story">${esc(lead)} <button type="button" class="pp-link vw-detail-link" data-action="story">${esc(strings.viewMode.readMore)}</button></p>`
            : '';
        return `<article class="pp vw-pp">${header}${story}${familyHtml(person)}</article>`
            + `<div class="vw-pp-open"><button type="button" class="vw-primary vw-detail-link" data-action="page">${esc(strings.personPage.menu)}</button></div>`;
    },

    /** The header's portrait opens large (as on the person page); its pooled images are put in. */
    wirePersonReadHead(root: HTMLElement): void {
        if (root.innerHTML.includes(POOL_REF_ATTR)) startImageHydrator(document);
        root.querySelectorAll<HTMLElement>('[data-pp-zoom]').forEach(zoom => {
            zoom.addEventListener('click', (e) => {
                e.stopPropagation();
                const img = zoom.querySelector('img');
                const key = img?.getAttribute(POOL_REF_ATTR);
                const src = key ? POOL_REF + key : img?.getAttribute('src');
                if (!src) return;
                this.hideContextMenu();
                this.hideBottomSheet();
                openImageViewer(src);
            });
        });
    },
});
