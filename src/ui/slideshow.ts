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

import { ensureCard } from '../card-drawing.js';
import { DataManager } from '../data.js';
import { TreeRenderer } from '../renderer.js';
import { ZoomPan } from '../zoom.js';
import { getCurrentLanguage, strings } from '../strings.js';
import { PersonId, Person } from '../types.js';
import { STANDALONE_VIEWS } from '../model-values.js';
import { uiModule } from './module.js';
import { shownName } from '../person-name.js';
import { imageLoads, IMAGES_ARRIVED_EVENT, IMAGES_STATE_EVENT } from '../image-loads.js';
import { imgStateOf } from './image-slot.js';
import { personPhotoKey } from './person-photo-model.js';
import { livingPersonIds } from '../privacy.js';
import { allListsOf, listDisplayName } from '../person-lists.js';
import { say, stopContext, stopOf, type HouseStop, type PhotoStop, type SlideshowStop, type StopContext } from '../slideshow-stop.js';
import { extraAt, photoTimes, SLIDESHOW_TEMPO, stopHold } from '../slideshow-tempo.js';
import { NAMES_AT_ONCE, nameGroups, yearCardsBefore, type FrameBox } from '../slideshow-photo.js';
import type { SlideshowFiles, SlideshowItem, SlideshowSource } from '../slideshow-items.js';
import type { HouseSpot } from '../slideshow-map.js';
import { rodIndex } from './rod-view.js';
import { defaultSlideshowPrefs, readSlideshowPrefs, type SlideshowPrefs } from './slideshow-prefs.js';
import { focusSlideshowOrigin, slideshowHomeId, slideshowItemsOf, slideshowTreeId } from './slideshow-dialog.js';
import { showFiles, type ShowFiles } from './slideshow-files.js';
import { PREVIEW_PX } from '../image-ref.js';
import { imageUrl } from '../image-src.js';
import { endView, introView, loadingView, progressHtml, shownYears, SlideshowStage, stopView, yearView, type StagePortrait, type StopView } from './slideshow-stage.js';
import { SlideshowPictures, type ArchivePictureReader } from './slideshow-pictures.js';
import { SlideshowMap } from './slideshow-map.js';
import { sharpPortrait } from './slideshow-portrait.js';
import { holdScreen, releaseScreen } from './slideshow-wake.js';

/** One show: what it goes through, how, and what gets the focus back after it. */
export interface SlideshowRun {
    source: SlideshowSource;
    items: SlideshowItem[];
    prefs: SlideshowPrefs;
    returnFocus?: HTMLElement | null;
    /** The photos go by date: cards with the year may stand between them (SlideshowItems.byDate). */
    byDate?: boolean;
    /** What the research knows of the photos. */
    files?: SlideshowFiles;
    /** Reads a photo only the research has. */
    archive?: ArchivePictureReader;
}

/** The show's own shared work (living, houses, pictures); made anew when the tree's data are replaced. */
let stops: StopContext | null = null;
/** The show's name, as it was when it started (a person deleted meanwhile is still the one it is about). */
let showName = '';
/** The tree's place on the screen before the show. */
let viewBefore: { scale: number; x: number; y: number } | null = null;
/** The stage of the running show; its overlay stands in the page all the time. */
let stage: SlideshowStage | null = null;
/** The controls go away after a while (SLIDESHOW_TEMPO.controlsIdleMs). */
let controlsTimer: number | null = null;
/** The detail of the current stop still to come, and the wait for its portrait. */
let extraTimer: number | null = null;
let portraitTimers: number[] = [];
/** Pictures of the current and the next stop only, kept decoded (a show of hundreds of photos holds two). */
let ahead: { id: string; pictures: HTMLImageElement[]; sharp: Promise<HTMLCanvasElement | null> }[] = [];
/** Persons whose photo did not come while their stop stood, and photos that did not: told at the end. */
let failed = new Set<string>();
/** The photos of a show of photos, the current one and the next. */
let pictures: SlideshowPictures | null = null;
/** The current photo is not on the stage yet: the one before it stands. */
let awaited = false;
/** The bridge the houses' stories of this show are read from (null: none yet). */
let storiesFrom: string | null = null;
/** The photo on the stage; its faces are told by identity. */
let onStage: PhotoStop | null = null;
/** The words of the card standing before the current photo; null = no card stands. */
let card: string | null = null;
/** The cards with a year by the position of the photo after them. */
let cards = new Map<number, string>();
/** Which way the show moved last: a photo that does not come is passed over that way. */
let heading: 1 | -1 = 1;
/** The names and the zooms of the current photo still to come. */
let photoTimers: number[] = [];
/** Full screen was turned on by the show: leaving it (Esc, a system gesture) ends the show. */
let ownFullscreen = false;
/** The press being made: where it began and whether the controls were there to be pressed. */
let press: { x: number; y: number; touch: boolean; controls: boolean; dragged: boolean } | null = null;
let wired = false;
/** The map under a show of houses, and how long it flies to the current one (ms). */
let map: SlideshowMap | null = null;
let flight = 0;

/** A drag this long and mostly sideways moves the show. */
const DRAG_PX = 48;
/** After this the portrait on its way shows its dots; after the second one the stop goes without it. */
const PORTRAIT_DOTS_MS = 2000;
const PORTRAIT_GIVE_UP_MS = 10000;
/** The large portrait's height in `--u` (index.html .sst-portrait.is-sharp). */
const SHARP_U = 56;
/** A detail's picture in `--u`: over a preview's pixels it is read in full. */
const EXTRA_U = 17;

/** The place of a house for the map; null = not even its town's is known. */
const spotOf = (stop: HouseStop): HouseSpot | null => (stop.location ? { ...stop.location, town: stop.town } : null);

const overlay = (): HTMLElement | null => document.getElementById('slideshow-overlay');
const inOverlay = (sel: string): HTMLElement | null => document.querySelector<HTMLElement>(`#slideshow-overlay ${sel}`);
/** `--u` in CSS px, as index.html counts it. */
const unit = (): number => Math.min(window.innerHeight / 100, window.innerWidth * 1.7778 / 100);
/** One scale of the tree for the whole show: cards as a texture behind the text, never zoomed to one. */
const treeScale = (): number => Math.max(0.6, Math.min(2.4, window.innerHeight / 1080 * 1.1));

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

    /**
     * What the show goes through, in words: "Novák family line", "Ancestors of …", a list's name. With the living
     * left out it names none of them: "Ancestors" alone.
     */
    slideshowTitle({ source, prefs }: SlideshowRun): string {
        const s = strings.slideshow;
        const ctx = this.slideshowContext();
        const data = DataManager.getData();
        const told = (text: string): string => (ctx ? say(ctx, text) : text);
        switch (source.scope) {
            case 'rod': {
                const { index, labels } = rodIndex();
                return s.scopeRod(told(labels.get(source.rodId) ?? index.rods.get(source.rodId)?.name ?? ''));
            }
            case 'ancestors':
            case 'descendants': {
                const person = data.persons[source.personId];
                const name = person ? shownName(person) : '';
                if (!person || (prefs.living === 'omit' && ctx?.livingIds.has(person.id))) return source.scope === 'ancestors' ? s.scopeAncShort : s.scopeDesShort;
                return source.scope === 'ancestors' ? s.scopeAncestors(name) : s.scopeDescendants(name);
            }
            case 'visible': return s.scopeVisible;
            case 'given': return told(source.title);
            case 'list': {
                const list = allListsOf(data).find(l => l.id === source.listId);
                return list ? told(listDisplayName(list)) : s.scopeList;
            }
        }
    },

    /** Whether a show of the source started at once would have anything to show (startSlideshowOf). */
    slideshowHasItems(source: SlideshowSource): boolean {
        const { living } = readSlideshowPrefs(slideshowTreeId(), source.kind);
        return slideshowItemsOf(source, living, livingPersonIds(DataManager.getData()), () => this.buildSlideshowStops()).items.length > 0;
    },

    /** Start at once with the remembered choices, without the dialog (the person's menu); the dialog where nobody would be shown. */
    startSlideshowOf(source: SlideshowSource, returnFocus: HTMLElement | null = null): void {
        const start = (files?: ShowFiles): void => {
            const { scope: _scope, ...prefs } = readSlideshowPrefs(slideshowTreeId(), source.kind);
            const { items, byDate } = slideshowItemsOf(source, prefs.living, livingPersonIds(DataManager.getData()), () => this.buildSlideshowStops(), files);
            if (items.length === 0) this.showSlideshowDialog({ source, from: 'person', returnFocus, ...(files ? { files } : {}) });
            else void this.startSlideshow({ source, items, prefs, returnFocus, ...(byDate ? { byDate } : {}), ...(files ? { files: files.known, archive: files.archive } : {}) });
        };
        // Photos beside a research: those only it has too, as the dialog reads them. A file has its own pictures only.
        if (source.kind !== 'photos' || DataManager.isViewMode()) { start(); return; }
        const tree = DataManager.getCurrentTreeId();
        void showFiles(this).catch(() => undefined).then(files => { if (DataManager.getCurrentTreeId() === tree) start(files); });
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
        const photos = run?.source.kind === 'photos', houses = run?.source.kind === 'houses';
        // Photos and houses have a ground of their own: the tree is not seen.
        if (!photos && !houses && STANDALONE_VIEWS.includes(startView)) {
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
        storiesFrom = null;
        this.slideshowIndex = show.prefs.intro ? -1 : 0;
        this.slideshowPaused = false;
        this.slideshowActive = true;
        const at = ZoomPan.viewCenterWorld();
        viewBefore = { scale: ZoomPan.getScale(), x: at.x, y: at.y };

        const byClick = show.prefs.advance === 'click';
        failed = new Set();
        ahead = [];
        awaited = false;
        card = null;
        heading = 1;
        cards = photos && show.prefs.details.includes('yearCards')
            ? yearCardsBefore(show.items.map(i => this.slideshowStopOf(i)), show.byDate ?? (show.source.scope === 'given' && !!show.source.byDate)) : new Map();
        pictures = photos ? new SlideshowPictures(p => this.onSlideshowPicture(p.id), show.archive) : null;
        document.body.classList.toggle('slideshow-photos', photos);
        document.body.classList.toggle('slideshow-houses', houses);
        document.body.classList.add('slideshow-mode');
        document.body.classList.remove('slideshow-paused');
        document.body.classList.toggle('slideshow-click', byClick);
        this.wireSlideshow();
        stage = new SlideshowStage(inOverlay('.sst-stage')!, reducedMotion);
        map?.remove();
        map = houses ? new SlideshowMap(overlay()!) : null;
        flight = 0;
        showName = this.slideshowTitle(show);
        document.getElementById('sst-name')!.textContent = showName;
        inOverlay('.sst-show-name')!.textContent = showName;
        inOverlay('.sst-hint')!.textContent = byClick ? strings.slideshow.hintClick : strings.slideshow.hint;
        this.hideSlideshowControls();
        this.renderSlideshowPause();
        // Full screen turned on before the show (More › Full screen) stays on after it (spec 082 K1.3).
        this.slideshowKeepsFullscreen = !!document.fullscreenElement;
        ownFullscreen = false;
        if (!this.slideshowKeepsFullscreen) {
            void document.documentElement.requestFullscreen?.()
                .then(async () => {
                    ownFullscreen = this.slideshowActive;
                    // Ended before the browser got there: the full screen goes with the show.
                    if (!ownFullscreen && document.fullscreenElement) await document.exitFullscreen?.();
                })
                .catch(() => { /* not allowed — run windowed */ });
        }
        holdScreen();
        overlay()?.focus({ preventScroll: true });
        this.renderSlideshowStop();
    },

    stopSlideshow(): void {
        if (!this.slideshowActive) return;
        this.slideshowActive = false;
        this.clearSlideshowTimer();
        this.hideSlideshowControls();
        releaseScreen();
        document.body.classList.remove('slideshow-mode', 'slideshow-click', 'slideshow-paused', 'slideshow-photos', 'slideshow-houses');
        delete document.body.dataset.slideshow;
        this.highlightSlideshowCard(null);
        if (document.fullscreenElement && !this.slideshowKeepsFullscreen) void document.exitFullscreen?.().catch(() => { /* ignore */ });
        this.slideshowKeepsFullscreen = false;
        ownFullscreen = false;
        stage?.clear();
        stage = null;
        map?.remove();
        map = null;
        ahead = [];
        pictures = null;
        onStage = null;
        cards = new Map();
        card = null;
        awaited = false;
        portraitTimers.forEach(clearTimeout);
        portraitTimers = [];
        inOverlay('.sst-live')!.textContent = '';
        inOverlay('.sst-progress')!.replaceChildren();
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
        if (extraTimer !== null) clearTimeout(extraTimer);
        extraTimer = null;
        photoTimers.forEach(clearTimeout);
        photoTimers = [];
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

    /** The work the stops share, over the tree as it is now; null = no show runs. */
    slideshowContext(): StopContext | null {
        const run = this.slideshowRun;
        if (!run) return null;
        const data = DataManager.getData();
        if (!stops || stops.data !== data) {
            stops = stopContext(data, {
                lang: getCurrentLanguage(), details: run.prefs.details, living: run.prefs.living,
                livingIds: livingPersonIds(data), homeId: slideshowHomeId(data), files: run.files,
            });
        }
        return stops;
    },

    /** Read the houses' stories ahead, once per bridge: one the app reaches only while the show runs is asked at the next stop. */
    readSlideshowStories(): void {
        const run = this.slideshowRun, base = this.houseResearchBridge()?.base;
        if (!run || !base || base === storiesFrom) return;
        storiesFrom = base;
        // From the stop on the screen: what comes next is needed first.
        const rest = run.items.slice(Math.max(0, this.slideshowIndex));
        const ids = new Set([...rest, ...run.items].map(i => i.id));
        void this.readHousesAhead([...ids], () => this.slideshowRun === run).catch(() => { /* the stops go without them */ });
    },

    /** What a stop says, read from the tree as it is now; null = the item is gone meanwhile. */
    slideshowStopOf(item: SlideshowItem): SlideshowStop | null {
        const run = this.slideshowRun, stops = this.slideshowContext();
        if (!run || !stops) return null;
        if (run.source.kind !== 'houses') return stopOf(stops, run.source.kind, item);
        const house = stops.houses().find(h => h.id === item.id);
        return house ? stopOf(stops, 'houses', item, this.housePageResearch(house, false)) : null;
    },

    /** Show the current stop (or the opening slide, or the end) and schedule the next one. `said` = also to a screen reader. */
    renderSlideshowStop(said = false): void {
        const run = this.slideshowRun;
        if (!this.slideshowActive || !run || !stage) return;
        this.clearSlideshowTimer();
        portraitTimers.forEach(clearTimeout);
        portraitTimers = [];
        // The stories of the houses come from the research: read ahead of the stops, the show never waits for them.
        if (run.source.kind === 'houses') this.readSlideshowStories();
        const at = this.slideshowIndex;
        const photos = run.source.kind === 'photos', persons = run.source.kind === 'persons';
        flight = 0;
        awaited = false;
        let view: StopView | null;
        let inAfter: number = SLIDESHOW_TEMPO.fadeOutMs;
        let picture: { img: HTMLImageElement; stop: PhotoStop } | null = null;
        if (at < 0) {
            const all = run.items.map(i => this.slideshowStopOf(i)).filter((x): x is SlideshowStop => !!x);
            view = introView(showName, strings.slideshow[run.source.kind](run.items.length), shownYears(all));
            map?.showAll(all.flatMap(x => (x.kind === 'house' && spotOf(x)) || []));
            this.highlightSlideshowCard(null);
            // The whole tree from afar behind the title.
            if (persons) ZoomPan.fitToScreen();
        } else if (card !== null) {
            view = yearView(card);
        } else if (at >= run.items.length) {
            view = endView(showName, failed.size);
            this.highlightSlideshowCard(null);
        } else {
            const item = run.items[at];
            const stop = this.slideshowStopOf(item);
            const portrait = stop?.kind === 'person' ? this.slideshowPortraitState(stop.personId, !!stop.portrait) : 'none';
            view = stop && stopView(stop, { lang: getCurrentLanguage(), portrait, fine: EXTRA_U * unit() * devicePixelRatio > PREVIEW_PX });
            if (!view) { this.advanceSlideshow(1); return; }
            if (stop?.kind === 'photo') {
                const taken = pictures!.take(item.id, stop.src);
                if (taken.state === 'failed') { this.passSlideshowPhoto(); return; }
                if (taken.state !== 'ready') { this.awaitSlideshowPhoto(); return; }
                picture = { img: taken.img, stop };
            }
            if (stop?.kind === 'person') inAfter = this.travelToPerson(stop.personId);
            if (stop?.kind === 'house') {
                flight = map!.flyTo(spotOf(stop), reducedMotion() || stage.hurried);
                inAfter = Math.max(inAfter, flight);
            }
            if (portrait === 'loading') this.awaitSlideshowPortrait(item.id);
        }
        document.body.dataset.slideshow = view.kind;
        stage.show(view, inAfter, photos && at < run.items.length);
        onStage = picture?.stop ?? null;
        if (picture) stage.putPicture(picture.img, picture.stop.faces);
        if (photos) this.prepareSlideshowPhotos();
        else if (at >= 0 && at < run.items.length) this.prepareSlideshowPictures(at);
        this.renderSlideshowPosition();
        if (view.kind === 'end') this.wireSlideshowEnd();
        if (view.extra && !this.slideshowRunsItself()) stage.showExtra(true);
        // Moving by itself it stays silent; a step somebody made is told.
        if (said || run.prefs.advance === 'click') this.saySlideshowStop(view.said);
        this.scheduleSlideshowStop();
    },

    /** Whether the show moves on without anybody (not on click, not paused). */
    slideshowRunsItself(): boolean {
        return !this.slideshowPaused && this.slideshowRun?.prefs.advance === 'auto';
    },

    /** The time of the current stop from its start: its detail and the next stop. */
    scheduleSlideshowStop(): void {
        const run = this.slideshowRun;
        this.clearSlideshowTimer();
        // A photo still on its way has no time yet.
        if (awaited) return;
        if (run && run.source.kind === 'photos' && card === null && this.slideshowIndex >= 0 && this.slideshowIndex < run.items.length) {
            this.playSlideshowPhoto();
            return;
        }
        if (!run || !this.slideshowRunsItself() || this.slideshowIndex >= run.items.length) return;
        let hold = SLIDESHOW_TEMPO.fadeOutMs + SLIDESHOW_TEMPO.fadeInMs + SLIDESHOW_TEMPO.introMs;
        if (card !== null) hold = SLIDESHOW_TEMPO.fadeInMs + SLIDESHOW_TEMPO.yearCardMs;
        else if (this.slideshowIndex >= 0) {
            const stop = this.slideshowStopOf(run.items[this.slideshowIndex]);
            if (stop) {
                hold = stopHold(stop, run.prefs.pace, flight);
                map?.quietFrom(performance.now() + hold - SLIDESHOW_TEMPO.quietTailMs);
                const detailAt = extraAt(stop, run.prefs.pace, flight);
                if (detailAt !== null) extraTimer = window.setTimeout(() => stage?.showExtra(), detailAt);
            }
        }
        this.slideshowTimer = window.setTimeout(() => this.advanceSlideshow(1), hold);
    },

    /** The tree flies to the person's card; returns when the new text may come in. A person without a card there: the tree stands. */
    travelToPerson(id: PersonId): number {
        this.highlightSlideshowCard(id);
        if (reducedMotion()) {
            ZoomPan.glideToPerson(id, treeScale(), 0);
            return 0;
        }
        return ZoomPan.flyToPerson(id, treeScale(), SLIDESHOW_TEMPO.flightMs) ? SLIDESHOW_TEMPO.flightMs : SLIDESHOW_TEMPO.fadeOutMs;
    },

    /** Mark the card of the current stop. It looks like the others: the show is told by its text. */
    highlightSlideshowCard(personId: PersonId | null): void {
        document.querySelectorAll('.person-card.slideshow-current')
            .forEach(c => c.classList.remove('slideshow-current'));
        ensureCard(personId);
        if (personId) document.querySelector(`.person-card[data-id="${CSS.escape(personId)}"]`)?.classList.add('slideshow-current');
    },

    /** The end stands until somebody chooses: again from the start, or close. */
    wireSlideshowEnd(): void {
        const again = stage?.current?.querySelector<HTMLButtonElement>('.sst-again');
        again?.addEventListener('click', () => {
            this.slideshowIndex = this.slideshowRun?.prefs.intro ? -1 : 0;
            failed = new Set();
            pictures?.keep([]);
            heading = 1;
            this.slideshowPaused = false;
            this.renderSlideshowPause();
            overlay()?.focus({ preventScroll: true });
            this.renderSlideshowStop();
        });
        stage?.current?.querySelector('.sst-close')?.addEventListener('click', () => this.stopSlideshow());
        this.hideSlideshowControls();
        again?.focus({ preventScroll: true });
    },

    /** Where the show is: the line of pieces and "4 of 21". Only a move changes them. */
    renderSlideshowPosition(): void {
        const run = this.slideshowRun;
        if (!run) return;
        const [at, all] = [this.slideshowIndex, run.items.length];
        const bar = inOverlay('.sst-progress')!;
        // A card with the year is no photo: until it goes, the count is that of the photo before it.
        const nth = card === null ? at + 1 : at;
        const done = Math.max(0, Math.min(all, nth));
        const html = at >= all ? '' : progressHtml(done, all);
        if (bar.innerHTML !== html) bar.innerHTML = html;
        inOverlay('.sst-position')!.textContent = at >= 0 && at < all && all > 1 ? strings.slideshow.position(nth, all) : '';
    },

    saySlideshowStop(text: string): void {
        const run = this.slideshowRun;
        const live = inOverlay('.sst-live');
        if (!run || !live) return;
        const [at, all] = [this.slideshowIndex, run.items.length];
        live.textContent = card === null && at >= 0 && at < all && all > 1 ? [text, strings.slideshow.position(at + 1, all)].filter(Boolean).join(', ') : text;
    },

    // ---- Pictures ----

    slideshowPortraitState(id: string, has: boolean): StagePortrait {
        if (has) return 'ready';
        // One that stays in the research is asked for as its stop comes (spec 160 K5.2).
        const remote = imageLoads.openState(personPhotoKey(id));
        if (remote && imageLoads.thumbOf(personPhotoKey(id))) {
            imageLoads.want([personPhotoKey(id)]);
            return imageLoads.openState(personPhotoKey(id)) === 'loading' ? 'loading' : 'none';
        }
        const state = imgStateOf(personPhotoKey(id), false);
        if (state === 'failed') failed.add(id);
        return state === 'loading' ? 'loading' : 'none';
    },

    /** The portrait is still on its way from the research: dots after a while, then the stop goes without it. */
    awaitSlideshowPortrait(id: string): void {
        failed.add(id);
        portraitTimers = [
            window.setTimeout(() => stage?.current?.querySelector('.sst-dots')?.classList.add('is-in'), PORTRAIT_DOTS_MS),
            window.setTimeout(() => stage?.settlePortrait(null), PORTRAIT_GIVE_UP_MS),
        ];
    },

    /** The current portrait drawn large where the original allows it, and the next stop's pictures read ahead. */
    prepareSlideshowPictures(at: number): void {
        const run = this.slideshowRun!;
        const make = (item: SlideshowItem | undefined): typeof ahead[number] | null => {
            const kept = item && ahead.find(a => a.id === item.id);
            if (!item || kept) return kept ?? null;
            const stop = this.slideshowStopOf(item);
            if (!stop || stop.kind === 'photo') return null;
            const values = stop.kind === 'house' ? [stop.picture?.src] : [stop.portrait?.src, ...(stop.extra?.kind === 'morePhotos' ? stop.extra.photos.map(p => p.src) : stop.extra?.kind === 'registerEntry' ? [stop.extra.src] : [])];
            const pictures = values.filter((v): v is string => !!v).map(v => {
                const img = new Image();
                void imageUrl(v).then(url => { if (!url) return undefined; img.src = url; return img.decode(); }).catch(() => { /* its place says so */ });
                return img;
            });
            const sharp = stop.kind === 'person' && stop.portrait?.sharp
                ? sharpPortrait(DataManager.getData(), stop.personId, Math.round(SHARP_U * unit() * devicePixelRatio)) : Promise.resolve(null);
            return { id: item.id, pictures, sharp };
        };
        const now = make(run.items[at]), next = make(run.items[at + 1]);
        ahead = [now, next].filter((a): a is typeof ahead[number] => !!a);
        const slide = stage?.current;
        void now?.sharp.then(canvas => { if (canvas && slide && stage?.current === slide) stage.putSharpPortrait(canvas); });
    },

    /** The stop follows its portrait: it came, or did not (spec 116 §5). */
    refreshSlideshowPortrait(): void {
        if (this.slideshowRun?.source.kind === 'photos') {
            pictures?.refresh(pid => {
                const stop = this.slideshowStopOf({ id: pid });
                return stop?.kind === 'photo' ? stop.src : undefined;
            });
            return;
        }
        const id = this.slideshowRun?.items[this.slideshowIndex]?.id;
        if (!this.slideshowActive || !id || !stage?.current?.querySelector('.sst-dots')) return;
        const photo = DataManager.getPerson(id as PersonId)?.photo;
        const state = imgStateOf(personPhotoKey(id), !!photo);
        if (photo) {
            failed.delete(id);
            stage.settlePortrait(photo);
        } else if (state === 'failed') stage.settlePortrait(null);
    },

    // ---- Photos ----

    /** The current photo and the next one that can be shown are kept, the next read ahead. */
    prepareSlideshowPhotos(): void {
        const run = this.slideshowRun;
        if (!run || !pictures) return;
        const at = this.slideshowIndex;
        const wanted = at < 0 || at >= run.items.length ? [] : [run.items[at]];
        const next = run.items.find((_item, i) => i > at && !this.slideshowPassesOver(i));
        if (next) wanted.push(next);
        pictures.keep(wanted.map(i => i.id));
        for (const item of wanted) {
            const stop = this.slideshowStopOf(item);
            if (stop?.kind === 'photo') pictures.take(item.id, stop.src);
        }
    },

    /** The photo is on its way: the one before it stands, after a while dots, at last the show goes on without it. */
    awaitSlideshowPhoto(): void {
        awaited = true;
        this.prepareSlideshowPhotos();
        this.renderSlideshowPosition();
        portraitTimers = [
            window.setTimeout(() => {
                document.body.dataset.slideshow = 'loading';
                stage?.show(loadingView(), 0, true);
            }, PORTRAIT_DOTS_MS),
            window.setTimeout(() => this.passSlideshowPhoto(), PORTRAIT_GIVE_UP_MS),
        ];
    },

    /** A photo is ready or never will be. */
    onSlideshowPicture(id: string): void {
        if (awaited && this.slideshowRun?.items[this.slideshowIndex]?.id === id) this.renderSlideshowStop(this.slideshowPaused);
    },

    /** The current photo did not come: it is counted and the show goes on the way it went. */
    passSlideshowPhoto(): void {
        failed.add(this.slideshowRun!.items[this.slideshowIndex].id);
        this.advanceSlideshow(heading);
    },

    /**
     * What happens on a photo: its names come (a crowd's row by row), then the
     * picture goes slowly to the faces and back. Where the show waits for
     * somebody all the names are there at once.
     */
    playSlideshowPhoto(): void {
        const run = this.slideshowRun!;
        const stop = onStage;
        if (!stop || !stage) return;
        const runs = this.slideshowRunsItself();
        const crowd = stop.faces.length > NAMES_AT_ONCE;
        const zooms = reducedMotion() || this.slideshowPaused ? [] : stage.zoomable(stop.zooms ?? []);
        const times = photoTimes({ ...stop, zooms }, run.prefs.pace);
        const later = (at: number, what: () => void): void => { photoTimers.push(window.setTimeout(what, at)); };
        const isFace = (a: FrameBox, b: FrameBox): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
        stage.zoomTo(null, reducedMotion() ? 0 : SLIDESHOW_TEMPO.fadeInMs);
        if (!runs) stage.showNames(stop.faces);
        else {
            if (crowd) stage.showNames([]);
            const groups = nameGroups(stop.faces);
            times.names.forEach((at, i) => later(at, () => stage?.showNames(groups[i])));
        }
        zooms.forEach((face, i) => later(times.zooms[i], () => {
            // Of a crowd only the one in the middle is named.
            if (crowd) stage?.showNames(stop.faces.filter(f => isFace(f, face)));
            stage?.zoomTo(face, times.moveMs);
        }));
        if (times.back !== null) {
            later(times.back, () => {
                if (crowd) stage?.showNames(runs ? [] : stop.faces);
                stage?.zoomTo(null, times.moveMs);
            });
        }
        if (runs) this.slideshowTimer = window.setTimeout(() => this.advanceSlideshow(1), times.hold);
    },

    // ---- Moving ----

    /** An item the show goes past: gone from the tree meanwhile, or a photo that did not come. */
    slideshowPassesOver(i: number): boolean {
        const run = this.slideshowRun!;
        return i >= 0 && i < run.items.length && ((run.source.kind === 'photos' && failed.has(run.items[i].id)) || !this.slideshowStopOf(run.items[i]));
    },

    /** The card before a photo; one belonging to photos passed over (after `from`) stands before the next one shown. */
    slideshowCardBefore(at: number, from = -1): string | null {
        for (let i = at; i > from && (i === at || this.slideshowPassesOver(i)); i--) {
            const words = cards.get(i);
            if (words !== undefined) return words;
        }
        return null;
    },

    /** Move `delta` stops: before the first is the opening slide (when there is one), after the last the end. `byHand` = somebody asked for it. */
    advanceSlideshow(delta: number, byHand = false): void {
        const run = this.slideshowRun;
        if (!this.slideshowActive || !run) return;
        heading = delta < 0 ? -1 : 1;
        // Cards stand between photos: on from one is its photo, back from a photo its card.
        const onCard = card !== null;
        card = null;
        const from = this.slideshowIndex;
        if (onCard ? delta > 0 : delta < 0 && from < run.items.length && (card = this.slideshowCardBefore(from)) !== null) {
            this.renderSlideshowStop(byHand || this.slideshowPaused);
            return;
        }
        const first = run.prefs.intro ? -1 : 0;
        const wanted = Math.max(first, Math.min(run.items.length, this.slideshowIndex + delta));
        const gone = (i: number): boolean => this.slideshowPassesOver(i);
        // The end stands; at the start there is nothing before it.
        if (wanted === this.slideshowIndex && (wanted === run.items.length || (delta < 0 && !gone(wanted)))) return;
        this.slideshowIndex = wanted;
        // Somebody deleted meanwhile is passed over in the direction of the move.
        while (gone(this.slideshowIndex)) this.slideshowIndex += delta < 0 ? -1 : 1;
        if (this.slideshowIndex < first) {
            const left = run.items.findIndex((_i, n) => !gone(n));
            this.slideshowIndex = left < 0 ? run.items.length : left;
        }
        if (delta > 0 && this.slideshowIndex < run.items.length) card = this.slideshowCardBefore(this.slideshowIndex, from);
        this.renderSlideshowStop(byHand || this.slideshowPaused);
    },

    toggleSlideshowPause(): void {
        const run = this.slideshowRun;
        // On click nothing runs by itself, and the end stands: there is nothing to pause.
        if (!this.slideshowActive || !run || run.prefs.advance === 'click' || this.slideshowIndex >= run.items.length) return;
        this.slideshowPaused = !this.slideshowPaused;
        this.renderSlideshowPause();
        // Going on, the stop has its whole time again.
        this.scheduleSlideshowStop();
        if (this.slideshowPaused) inOverlay('.sst-live')!.textContent = strings.slideshow.paused;
    },

    /** The pause button and the quiet "Paused" say how it is. */
    renderSlideshowPause(): void {
        const s = strings.slideshow;
        document.body.classList.toggle('slideshow-paused', this.slideshowPaused);
        inOverlay('.sst-paused')!.hidden = !this.slideshowPaused;
        const button = document.getElementById('slideshow-pause')!;
        const label = this.slideshowPaused ? s.resume : s.pause;
        button.setAttribute('aria-pressed', String(this.slideshowPaused));
        button.setAttribute('aria-label', label);
        button.title = label;
    },

    // ---- Controls ----

    /** The controls and the cursor come for a while after a move, a touch or Tab. */
    showSlideshowControls(): void {
        const layer = overlay();
        // The end has its own two buttons.
        if (!layer || !this.slideshowActive || this.slideshowIndex >= (this.slideshowRun?.items.length ?? 0)) return;
        layer.classList.add('sst-controls-on');
        inOverlay('.sst-chrome')!.hidden = false;
        if (controlsTimer !== null) clearTimeout(controlsTimer);
        controlsTimer = window.setTimeout(() => this.hideSlideshowControls(), SLIDESHOW_TEMPO.controlsIdleMs);
    },

    hideSlideshowControls(): void {
        if (controlsTimer !== null) clearTimeout(controlsTimer);
        controlsTimer = null;
        const chrome = inOverlay('.sst-chrome');
        if (!chrome) return;
        if (chrome.contains(document.activeElement)) overlay()?.focus({ preventScroll: true });
        overlay()?.classList.remove('sst-controls-on');
        chrome.hidden = true;
    },

    /** What the overlay listens to; the overlay stays in the page, so once is enough. */
    wireSlideshow(): void {
        const layer = overlay();
        if (wired || !layer) return;
        wired = true;
        layer.addEventListener('pointermove', e => {
            // The browser sends a move also when only the page under the pointer changed.
            if (e.pointerType === 'touch' || (!e.movementX && !e.movementY)) return;
            this.showSlideshowControls();
        });
        layer.addEventListener('pointerdown', e => {
            press = { x: e.clientX, y: e.clientY, touch: e.pointerType === 'touch', controls: layer.classList.contains('sst-controls-on'), dragged: false };
            this.showSlideshowControls();
        });
        layer.addEventListener('pointerup', e => {
            if (!press || (e.target as Element).closest('button')) return;
            const [dx, dy] = [e.clientX - press.x, e.clientY - press.y];
            if (Math.abs(dx) <= DRAG_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
            press.dragged = true;
            this.advanceSlideshow(dx < 0 ? 1 : -1, true);
        });
        // A press by a mouse leaves the focus where the keys of the show are.
        inOverlay('.sst-chrome')!.addEventListener('mousedown', e => e.preventDefault());
        layer.addEventListener('click', e => this.onSlideshowClick(e), true);
        const refit = (): void => {
            if (!this.slideshowActive) return;
            stage?.fit();
            map?.resize();
            const at = this.slideshowIndex, item = this.slideshowRun?.items[at];
            if (this.slideshowRun?.source.kind !== 'persons') return;
            if (at < 0) ZoomPan.fitToScreen();
            else if (item) ZoomPan.glideToPerson(item.id as PersonId, treeScale(), 0);
        };
        window.addEventListener('resize', () => requestAnimationFrame(refit));
        document.addEventListener('fullscreenchange', () => {
            if (document.fullscreenElement || !ownFullscreen) return;
            ownFullscreen = false;
            this.stopSlideshow();
        });
        window.addEventListener(IMAGES_ARRIVED_EVENT, () => this.refreshSlideshowPortrait());
        window.addEventListener(IMAGES_STATE_EVENT, () => this.refreshSlideshowPortrait());
    },

    /** The keys of the show (a TV remote and a presenter send the same); true = the key was the show's. */
    slideshowKey(key: string, back = false): boolean {
        switch (key) {
            case 'Escape': this.stopSlideshow(); return true;
            case ' ':
                if (this.slideshowRun?.prefs.advance === 'click') this.advanceSlideshow(1, true);
                else this.toggleSlideshowPause();
                return true;
            case 'ArrowRight': case 'PageDown': this.advanceSlideshow(1, true); return true;
            case 'ArrowLeft': case 'PageUp': this.advanceSlideshow(-1, true); return true;
            case 'Tab': {
                // The focus goes round the show's buttons only: nothing behind the layer can be reached.
                this.showSlideshowControls();
                const buttons = [...document.querySelectorAll<HTMLElement>('#slideshow-overlay button')].filter(b => b.offsetParent !== null);
                const at = buttons.indexOf(document.activeElement as HTMLElement);
                const next = at < 0 ? (back ? buttons.length - 1 : 0) : (at + (back ? -1 : 1) + buttons.length) % buttons.length;
                buttons[next]?.focus({ preventScroll: true });
                return true;
            }
            default: return false;
        }
    },

    /** A press on the picture: on click it moves on (by touch the left third goes back); by itself a mouse pauses, a touch only shows the controls. */
    onSlideshowClick(e: MouseEvent): void {
        const run = this.slideshowRun;
        const pressed = press;
        press = null;
        if (!run) return;
        if ((e.target as Element).closest('button')) {
            // The first touch only brings the controls: a button nobody saw is not pressed.
            if (!pressed || pressed.controls || this.slideshowIndex >= run.items.length) return;
            e.preventDefault();
            e.stopPropagation();
        }
        if (pressed?.dragged || this.slideshowIndex >= run.items.length) return;
        if (run.prefs.advance === 'click') this.advanceSlideshow(pressed?.touch && e.clientX < window.innerWidth / 3 ? -1 : 1, true);
        else if (!pressed?.touch) this.toggleSlideshowPause();
    },
});
