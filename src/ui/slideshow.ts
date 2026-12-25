/**
 * Slideshow / TV mode: a full-screen, hands-off flight through the tree for
 * family gatherings — put it on the TV and it plays itself.
 *
 * It goes through the items the dialog chose (slideshow-dialog.ts), pausing on
 * each with a caption. What a caption may say is a whitelist (personStop in
 * src/slideshow-stop.ts), the times are src/slideshow-tempo.ts. Where the
 * person's card is on the screen, the tree glides to it (ZoomPan.flyToPerson).
 * At the end the show stands and offers to start again; the tree, its focus
 * and its place on the screen are as they were.
 *
 * See src/ui/module.ts for the composition pattern.
 */

import { DataManager } from '../data.js';
import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import { getCurrentLanguage, strings } from '../strings.js';
import { PersonId, Person } from '../types.js';
import { STANDALONE_VIEWS } from '../model-values.js';
import { uiModule } from './module.js';
import { nameHtml, shownName } from '../person-name.js';
import { imageLoads, IMAGES_ARRIVED_EVENT, IMAGES_STATE_EVENT } from '../image-loads.js';
import { imgStateOf, smallPortraitHtml, type ImgState } from './image-slot.js';
import { personPhotoKey } from './person-photo-model.js';
import { personInitials } from '../initials.js';
import { livingPersonIds } from '../privacy.js';
import { listDisplayName } from '../person-lists.js';
import { factSentence } from '../slideshow-sentence.js';
import { personStop, stopContext, type PersonStop, type StopContext, type StopFact } from '../slideshow-stop.js';
import { SLIDESHOW_TEMPO, stopDuration } from '../slideshow-tempo.js';
import type { SlideshowItem, SlideshowSource } from '../slideshow-items.js';
import { rodIndex } from './rod-view.js';
import { defaultSlideshowPrefs, readSlideshowPrefs, type SlideshowPrefs } from './slideshow-prefs.js';
import { focusSlideshowOrigin, slideshowHomeId, slideshowItemsOf, slideshowTreeId } from './slideshow-dialog.js';
import { isPoolRef } from '../image-ref.js';
import { builtHtml, imgSrcAttr } from '../image-src.js';

let slideshowImagesWired = false;

/**
 * The caption's photo block: the portrait, or while it comes the initials
 * in its round place under the veil; one that did not come leaves no block
 * (as without a photo, spec 116 §5).
 */
export function slideshowPhotoHtml(person: Pick<Person, 'firstName' | 'lastName' | 'photo'>, state: ImgState): string {
    const photo = person.photo && (/^data:image\//.test(person.photo) || isPoolRef(person.photo)) ? person.photo : '';
    if (!photo && state !== 'loading') return '';
    return `<div class="slideshow-photo">${smallPortraitHtml('slideshow-pic', photo, personInitials(person.firstName, person.lastName), state)}</div>`;
}

/** Zoom used at a stop — close enough to read the card, wide enough for context. */
const STOP_SCALE = 1.15;
const FLIGHT_MS = 1700;

/** One show: what it goes through, how, and what gets the focus back after it. */
export interface SlideshowRun {
    source: SlideshowSource;
    items: SlideshowItem[];
    prefs: SlideshowPrefs;
    returnFocus?: HTMLElement | null;
}

/** The show's own shared work (living, houses, pictures); made anew when the tree's data are replaced. */
let stops: StopContext | null = null;
/** The tree's place on the screen before the show. */
let viewBefore: { scale: number; x: number; y: number } | null = null;

const reducedMotion = (): boolean => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export const slideshowMethods = uiModule({
    /**
     * Build the stop list from the CURRENTLY VISIBLE people, so the slideshow
     * shows the tree the user is looking at. Ordered oldest-first (a walk down
     * the generations reads like a story), with a stable id tiebreak.
     */
    buildSlideshowStops(): PersonId[] {
        const data = DataManager.getData();
        const visible = [...TreeRenderer.getVisiblePersonIds()]
            .map(id => data.persons[id])
            .filter((p): p is Person => !!p && !p.isPlaceholder);

        const year = (p: Person): number => {
            const m = /^[~<>/]?(\d{3,4})/.exec(p.birthDate ?? '');
            return m ? parseInt(m[1], 10) : Number.MAX_SAFE_INTEGER;
        };
        return visible
            .sort((a, b) => year(a) - year(b) || a.id.localeCompare(b.id))
            .map(p => p.id);
    },

    /** What the show goes through, in words: "Novák family line", "Ancestors of …", a list's name. */
    slideshowTitle(source: SlideshowSource): string {
        const s = strings.slideshow;
        const data = DataManager.getData();
        switch (source.scope) {
            case 'rod': {
                const { index, labels } = rodIndex();
                return s.scopeRod(labels.get(source.rodId) ?? index.rods.get(source.rodId)?.surname ?? '');
            }
            case 'ancestors':
            case 'descendants': {
                const person = data.persons[source.personId];
                const name = person ? shownName(person) : '';
                return source.scope === 'ancestors' ? s.scopeAncestors(name) : s.scopeDescendants(name);
            }
            case 'visible': return s.scopeVisible;
            case 'given': return source.title;
            case 'list': {
                const list = data.personLists?.find(l => l.id === source.listId);
                return list ? listDisplayName(list) : s.scopeList;
            }
        }
    },

    /** Start at once with the remembered choices, without the dialog (the person's menu); the dialog where nobody would be shown. */
    startSlideshowOf(source: SlideshowSource, returnFocus: HTMLElement | null = null): void {
        const { scope: _scope, ...prefs } = readSlideshowPrefs(slideshowTreeId(), source.kind);
        const { items } = slideshowItemsOf(source, prefs.living, livingPersonIds(DataManager.getData()), () => this.buildSlideshowStops());
        if (items.length === 0) this.showSlideshowDialog({ source, from: 'person', returnFocus });
        else void this.startSlideshow({ source, items, prefs, returnFocus });
    },

    /** Run a show; without one the people on the screen with the default choices and no opening slide. */
    async startSlideshow(run?: SlideshowRun): Promise<void> {
        // Standalone views (fan/timeline/map) draw into their own container and
        // leave the tree canvas empty — there are no `.person-card` elements to
        // fly to or spotlight, so the show would play over a blank screen. Run
        // it in the Family view instead (real cards + positions) and remember
        // where to return when it ends. Started from family/descendants, the
        // cards already exist, so nothing is switched (slideshowReturnView null).
        this.slideshowReturnView = null;
        const startView = TreeRenderer.getViewMode();
        if (STANDALONE_VIEWS.includes(startView)) {
            this.slideshowReturnView = startView;
            TreeRenderer.presetViewMode('family');
            // The show reads positions/cards from the render — wait for it.
            await TreeRenderer.renderAsync();
            this.showToast(strings.slideshow.runsInFamily);
        }
        const show: SlideshowRun = run ?? {
            source: { kind: 'persons', scope: 'visible' }, items: this.buildSlideshowStops().map(id => ({ id })),
            prefs: { ...defaultSlideshowPrefs('persons'), intro: false },
        };
        if (show.items.length === 0) {
            this.restoreSlideshowView();
            return;
        }
        this.closeMobileMenu?.();
        this.slideshowRun = show;
        stops = null;
        this.slideshowIndex = show.prefs.intro ? -1 : 0;
        this.slideshowPaused = false;
        this.slideshowActive = true;
        const at = ZoomPan.viewCenterWorld();
        viewBefore = { scale: ZoomPan.getScale(), x: at.x, y: at.y };

        const byClick = show.prefs.advance === 'click';
        document.body.classList.add('slideshow-mode');
        document.body.classList.toggle('slideshow-click', byClick);
        const hint = document.querySelector('.slideshow-hint');
        if (hint) hint.textContent = byClick ? strings.slideshow.hintClick : strings.slideshow.hint;
        // Full screen turned on before the show (More › Full screen) stays on after it (spec 082 K1.3).
        this.slideshowKeepsFullscreen = !!document.fullscreenElement;
        if (!this.slideshowKeepsFullscreen) {
            void document.documentElement.requestFullscreen?.().catch(() => { /* not allowed — run windowed */ });
        }
        document.getElementById('slideshow-overlay')?.focus({ preventScroll: true });
        this.renderSlideshowStop();
    },

    stopSlideshow(): void {
        if (!this.slideshowActive) return;
        this.slideshowActive = false;
        this.clearSlideshowTimer();
        document.body.classList.remove('slideshow-mode', 'slideshow-click', 'slideshow-paused');
        document.getElementById('slideshow-pause')?.setAttribute('aria-pressed', 'false');
        document.querySelectorAll('.person-card.slideshow-current')
            .forEach(c => c.classList.remove('slideshow-current'));
        if (document.fullscreenElement && !this.slideshowKeepsFullscreen) void document.exitFullscreen?.().catch(() => { /* ignore */ });
        this.slideshowKeepsFullscreen = false;
        document.getElementById('slideshow-caption')?.replaceChildren();
        const back = this.slideshowRun?.returnFocus;
        this.slideshowRun = null;
        stops = null;
        // The show changes nothing: the tree is where it was, with the focus it had.
        if (!this.slideshowReturnView && viewBefore) ZoomPan.restoreView(viewBefore.scale, viewBefore.x, viewBefore.y);
        viewBefore = null;
        // If the show borrowed the Family view from a standalone view, hand it back.
        this.restoreSlideshowView();
        focusSlideshowOrigin(back);
    },

    clearSlideshowTimer(): void {
        if (this.slideshowTimer) clearTimeout(this.slideshowTimer);
        this.slideshowTimer = null;
    },

    /**
     * Return to the view the slideshow was started from, if it borrowed the
     * Family view (only standalone views set slideshowReturnView). A no-op
     * otherwise, so it is safe to call on every exit path.
     */
    restoreSlideshowView(): void {
        const view = this.slideshowReturnView;
        this.slideshowReturnView = null;
        if (view) TreeRenderer.setViewMode(view);
    },

    /** What the current stop says, read from the tree as it is now; null = the person is gone meanwhile. */
    slideshowStopOf(item: SlideshowItem): PersonStop | null {
        const run = this.slideshowRun;
        if (!run) return null;
        const data = DataManager.getData();
        if (!stops || stops.data !== data) {
            stops = stopContext(data, {
                lang: getCurrentLanguage(), details: run.prefs.details, living: run.prefs.living,
                livingIds: livingPersonIds(data), homeId: slideshowHomeId(data),
            });
        }
        return personStop(stops, item);
    },

    /** Show the current stop (or the opening slide, or the end) and schedule the next one. */
    renderSlideshowStop(): void {
        const run = this.slideshowRun;
        if (!this.slideshowActive || !run) return;
        this.clearSlideshowTimer();
        let hold: number;
        if (this.slideshowIndex < 0) {
            this.renderSlideshowIntro();
            hold = SLIDESHOW_TEMPO.introMs;
        } else if (this.slideshowIndex >= run.items.length) {
            this.renderSlideshowEnd();
            return;
        } else {
            const item = run.items[this.slideshowIndex];
            const stop = this.slideshowStopOf(item);
            const person = DataManager.getPerson(item.id as PersonId);
            if (!stop || !person) { this.advanceSlideshow(1); return; }
            this.highlightSlideshowCard(person.id);
            const flies = reducedMotion() ? (ZoomPan.glideToPerson(person.id, STOP_SCALE), false) : ZoomPan.flyToPerson(person.id, STOP_SCALE, FLIGHT_MS);
            this.renderSlideshowCaption(person, stop);
            hold = stopDuration(stop, run.prefs.pace) + (flies ? FLIGHT_MS : 0);
        }
        if (this.slideshowPaused || run.prefs.advance === 'click') return;
        this.slideshowTimer = window.setTimeout(() => this.advanceSlideshow(1), hold);
    },

    /** Spotlight the card at the current stop; everything else dims back. */
    highlightSlideshowCard(personId: PersonId): void {
        document.querySelectorAll('.person-card.slideshow-current')
            .forEach(c => c.classList.remove('slideshow-current'));
        document.querySelector(`.person-card[data-id="${personId}"]`)
            ?.classList.add('slideshow-current');
    },

    renderSlideshowIntro(): void {
        const run = this.slideshowRun!;
        const box = document.getElementById('slideshow-caption');
        if (!box) return;
        box.innerHTML = `<div class="slideshow-text"><div class="slideshow-name">${this.escapeHtml(this.slideshowTitle(run.source))}</div>`
            + `<div class="slideshow-years">${this.escapeHtml(strings.slideshow[run.source.kind](run.items.length))}</div></div>`;
    },

    /** The end stands until somebody chooses: again from the start, or close. */
    renderSlideshowEnd(): void {
        const s = strings.slideshow;
        document.querySelectorAll('.person-card.slideshow-current').forEach(c => c.classList.remove('slideshow-current'));
        const box = document.getElementById('slideshow-caption');
        if (!box) return;
        box.innerHTML = `<div class="slideshow-text"><div class="slideshow-name">${this.escapeHtml(s.end)}</div>`
            + `<div class="slideshow-end"><button type="button" class="slideshow-again">${this.escapeHtml(s.again)}</button>`
            + `<button type="button" class="slideshow-close">${this.escapeHtml(s.close)}</button></div></div>`;
        const again = box.querySelector<HTMLButtonElement>('.slideshow-again')!;
        again.addEventListener('click', () => {
            this.slideshowIndex = this.slideshowRun?.prefs.intro ? -1 : 0;
            document.getElementById('slideshow-overlay')?.focus({ preventScroll: true });
            this.renderSlideshowStop();
        });
        box.querySelector('.slideshow-close')!.addEventListener('click', () => this.stopSlideshow());
        again.focus({ preventScroll: true });
    },

    renderSlideshowCaption(person: Person, stop: PersonStop): void {
        const box = document.getElementById('slideshow-caption');
        const run = this.slideshowRun;
        if (!box || !run) return;
        const e = (t: string): string => this.escapeHtml(t);
        const both = (key: keyof StopFact): string => {
            const [from, to] = [stop.birth?.[key], stop.death?.[key]];
            if (key === 'place') return [from, to].filter((p, i, all) => p && all.indexOf(p) === i).join(' – ');
            return from && to ? `${from} – ${to}` : from ? `* ${from}` : to ? `† ${to}` : '';
        };
        const line = (cls: string, text: string | undefined): string => (text ? `<div class="${cls}">${e(text)}</div>` : '');
        const extra = stop.extra;
        const more = extra?.kind === 'house' ? line('slideshow-places', [extra.houseName, extra.number, extra.town].filter(Boolean).join(' · '))
            : extra?.kind === 'morePhotos'
                ? `<div class="slideshow-more">${extra.photos.map(p => `<img ${imgSrcAttr(p.src)} alt="${e(p.title ?? '')}" decoding="async">`).join('')}</div>` : '';
        this.wireSlideshowImages();
        box.innerHTML = `
            ${slideshowPhotoHtml(person, imgStateOf(personPhotoKey(person.id), !!person.photo))}
            <div class="slideshow-text">
                ${line('slideshow-kicker', stop.kicker)}
                <div class="slideshow-name">${nameHtml(person)}</div>
                ${line('slideshow-years', both('year'))}
                ${line('slideshow-places', both('place'))}
                ${line('slideshow-story', stop.story ?? factSentence(stop, getCurrentLanguage()))}
                ${more}
            </div>
            ${run.items.length > 1 ? `<div class="slideshow-progress">${e(strings.slideshow.position(this.slideshowIndex + 1, run.items.length))}</div>` : ''}`;
    },

    /** The caption follows the portrait of its stop: it came, or did not (spec 116 §5). */
    wireSlideshowImages(): void {
        if (slideshowImagesWired || typeof window === 'undefined') return;
        slideshowImagesWired = true;
        const again = (): void => {
            if (!this.slideshowActive) return;
            const item = this.slideshowRun?.items[this.slideshowIndex];
            const person = item ? DataManager.getPerson(item.id as PersonId) : null;
            const box = document.getElementById('slideshow-caption');
            if (!person || !box) return;
            const html = slideshowPhotoHtml(person, imgStateOf(personPhotoKey(person.id), !!person.photo));
            const shown = box.querySelector('.slideshow-photo');
            if (shown && builtHtml(shown) === html) return;
            if (shown) shown.remove();
            if (html) box.insertAdjacentHTML('afterbegin', html);
        };
        window.addEventListener(IMAGES_ARRIVED_EVENT, again);
        window.addEventListener(IMAGES_STATE_EVENT, again);
    },

    /** Move `delta` stops: before the first is the opening slide (when there is one), after the last the end. */
    advanceSlideshow(delta: number): void {
        const run = this.slideshowRun;
        if (!this.slideshowActive || !run) return;
        const first = run.prefs.intro ? -1 : 0;
        const wanted = Math.max(first, Math.min(run.items.length, this.slideshowIndex + delta));
        // The end stands; at the start there is nothing before it.
        if (wanted === this.slideshowIndex && (wanted === run.items.length || delta < 0)) return;
        this.slideshowIndex = wanted;
        // Somebody deleted meanwhile is passed over in the direction of the move.
        const gone = (i: number): boolean => i >= 0 && i < run.items.length && !DataManager.getPerson(run.items[i].id as PersonId);
        while (gone(this.slideshowIndex)) this.slideshowIndex += delta < 0 ? -1 : 1;
        if (this.slideshowIndex < first) this.slideshowIndex = run.items.findIndex((_i, n) => !gone(n));
        this.renderSlideshowStop();
    },

    toggleSlideshowPause(): void {
        // On click nothing runs by itself: there is nothing to pause.
        if (!this.slideshowActive || this.slideshowRun?.prefs.advance === 'click') return;
        this.slideshowPaused = !this.slideshowPaused;
        document.body.classList.toggle('slideshow-paused', this.slideshowPaused);
        document.getElementById('slideshow-pause')?.setAttribute('aria-pressed', String(this.slideshowPaused));
        if (this.slideshowPaused) this.clearSlideshowTimer();
        else this.renderSlideshowStop();
    },

    /** The keys of the show (a TV remote and a presenter send the same); true = the key was the show's. */
    slideshowKey(key: string): boolean {
        switch (key) {
            case 'Escape': this.stopSlideshow(); return true;
            case ' ':
                if (this.slideshowRun?.prefs.advance === 'click') this.advanceSlideshow(1);
                else this.toggleSlideshowPause();
                return true;
            case 'ArrowRight': case 'PageDown': this.advanceSlideshow(1); return true;
            case 'ArrowLeft': case 'PageUp': this.advanceSlideshow(-1); return true;
            default: return false;
        }
    },

    /** On click: a press anywhere but on a button moves on. */
    onSlideshowClick(e: Event): void {
        if (this.slideshowRun?.prefs.advance !== 'click' || (e.target as Element).closest('button')) return;
        this.advanceSlideshow(1);
    },
});
