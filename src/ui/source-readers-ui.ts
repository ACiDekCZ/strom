/**
 * Who read an image (spec 193 §4, §5; K3.2): the line under a source's transcript with its details, the line
 * under each excerpt of a source with several images, and the field "Read by" in the materials' viewer.
 *
 * Asked of the research's bridge when it is shown (`GET readers`, feature `readings.who`; an archive too) and
 * kept only in this page's memory: it never goes into the tree, its file or anything made from it. Not known,
 * refused or no bridge: nothing is drawn. An image read meanwhile (the bridge's `read` event with `media` and
 * `sources`) is asked again.
 */

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { Source } from '../types.js';
import { strings } from '../strings.js';
import { isMobile } from '../breakpoints.js';
import { uiModule } from './module.js';
import { onBridgeStatus, lastBridgeStatus } from './research-sync-ui.js';
import { bridgeBase } from './history-ui.js';
import { busySpinHtml } from './busy.js';
import { sourceConfirmRef } from '../source-confirm.js';
import { getReaders } from '../readers-read.js';
import { READINGS_WHO_FEATURE, excerptImages, type ReadersAnswer, type ReadersImage } from '../second-reader.js';
import { imageLine, imageText, readersNames, readersResult, readersSentence, readersSummary, readingLine, type DayText } from '../second-reader-text.js';
import type { ReadChoices } from '../read-choices.js';
import { readStateLongDate } from './read-source-state-view.js';

function esc(text: string): string {
    return text
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** What the research said of a source or an image; `answer` stays while it is asked again. */
interface Known {
    answer?: ReadersAnswer;
    loading?: boolean;
    /** When it was asked last (a failed question too: not asked again at each status). */
    at: number;
    /** Read meanwhile: asked again whatever its age. */
    stale?: boolean;
}

/** An answer this old is asked again when it is shown. */
const FRESH_MS = 30_000;
/** By `researchId|S…` and `researchId|M…`. */
const known = new Map<string, Known>();
/** The source whose details are open (the viewer's body is drawn again often). */
let openDetails = '';
let listening = false;

const keyOf = (rid: string, id: string): string => `${rid.toLowerCase()}|${id}`;

/** Forget everything asked (tests). */
export function resetReaders(): void {
    known.clear();
    openDetails = '';
}

export const sourceReadersMethods = uiModule({
    /**
     * The open tree's research that says who read its images: its bridge and the offer (the models' names); null: none.
     * `when`: it works without an agent (an archive), so it says only that an image was read and when.
     */
    readersResearch(): { rid: string; base: string | null; choices: ReadChoices | null; when?: DayText } | null {
        if (DataManager.isViewMode()) return null;
        const treeId = DataManager.getCurrentTreeId();
        const rid = treeId ? TreeManager.getTreeMetadata(treeId)?.research?.id : undefined;
        if (!rid) return null;
        const status = this.researchStatusOf(rid) ?? lastBridgeStatus(rid);
        if (!status?.features?.includes(READINGS_WHO_FEATURE)) return null;
        return { rid, base: this.researchBridgeUp(rid) ? bridgeBase(rid) : null, choices: status.accepts?.read?.choices ?? null,
            ...(this.researchAgentlessFor(rid) ? { when: readStateLongDate } : {}) };
    },

    /** Ask who read `id` (`S…`, `M…`) unless a fresh answer is here; what is shown is drawn again with it. */
    askReaders(id: string): void {
        const r = this.readersResearch();
        if (!r?.base) return;
        const key = keyOf(r.rid, id);
        const k = known.get(key);
        if (k?.loading || (k && !k.stale && Date.now() - k.at < FRESH_MS)) return;
        const asked: Known = { ...(k?.answer ? { answer: k.answer } : {}), loading: true, at: Date.now() };
        known.set(key, asked);
        void getReaders(r.base, id.startsWith('S') ? { source: id } : { media: id }).then(res => {
            // Nobody read it is an answer; anything else leaves what was known.
            const none = !res.ok && res.code === 'none';
            const answer = res.ok ? res.readers : none ? { images: [], more: false } : asked.answer;
            // Read again while it was asked: the answer may be from before.
            known.set(key, { ...(answer ? { answer } : {}), at: Date.now(), ...(asked.stale ? { stale: true } : {}) });
            this.refreshReaders();
        });
    },

    /** The bridge's `read` event after images were read (`{media, sources}`): what is shown of them is asked again. */
    noteReadersEvent(researchId: string, data: unknown): void {
        const d = data && typeof data === 'object' ? data as { media?: unknown; sources?: unknown } : {};
        const ids = [d.media, d.sources].flatMap(x => (Array.isArray(x) ? x.slice(0, 500) : [])).filter((x): x is string => typeof x === 'string');
        let any = false;
        for (const id of ids) {
            const k = known.get(keyOf(researchId, id));
            if (k) k.stale = any = true;
        }
        if (any) this.refreshReaders();
    },

    /** Draw again in place what of it is on screen (the viewer's images and scroll stay). */
    refreshReaders(): void {
        const id = this.sourceViewerId;
        const src = id ? DataManager.getData().sources?.[id] : undefined;
        if (src && document.getElementById('source-viewer-modal')?.classList.contains('active')) this.drawSourceReaders(src);
        document.querySelectorAll<HTMLElement>('dl.mv-fields[data-readers]').forEach(dl => this.drawMaterialReaders(dl, dl.dataset.readers!));
    },

    readersListen(): void {
        if (listening) return;
        listening = true;
        onBridgeStatus(() => this.refreshReaders());
    },

    /** The slot under the source's transcript and the lines under its excerpts; asks when nothing fresh is known. */
    drawSourceReaders(src: Source): void {
        this.readersListen();
        const body = document.getElementById('source-viewer-body');
        if (!body) return;
        const ref = sourceConfirmRef(src.refn);
        const r = this.readersResearch();
        if (ref && r) this.askReaders(ref);
        const k = ref && r ? known.get(keyOf(r.rid, ref)) : undefined;
        const answer = k?.answer;
        const read = !!answer?.images.some(i => i.readings.length);
        const several = !!answer && read && (answer.images.length > 1 || answer.more);
        const short = isMobile();

        // Under each excerpt: the image it is from. The first excerpt of an image is where its name leads.
        const { excerpts } = this.viewerExcerpts(src);
        const from = several ? excerptImages(answer!.images, excerpts, answer!.more) : [];
        const lines = new Set<string>();
        body.querySelectorAll<HTMLElement>('figure.viewer-excerpt').forEach(figure => {
            const at = Number(figure.querySelector<HTMLElement>('img[data-excerpt-index]')?.dataset.excerptIndex ?? -1);
            const image = from[at] ?? null;
            const sentence = image ? readersSentence(image, r!.choices, { short, shortResult: true, when: r!.when }) : '';
            const old = figure.nextElementSibling?.classList.contains('viewer-excerpt-who') ? figure.nextElementSibling as HTMLElement : null;
            if (!image || !sentence) {
                old?.remove();
                return;
            }
            const line = old ?? document.createElement('p');
            line.className = 'viewer-excerpt-who';
            line.tabIndex = -1;
            if (lines.has(image.media)) line.removeAttribute('id');
            else line.id = `viewer-who-${image.media}`;
            lines.add(image.media);
            const text = `${imageText(image.label)} · ${sentence}`;
            if (line.textContent !== text) line.textContent = text;
            if (!old) figure.after(line);
        });

        const host = document.getElementById('source-viewer-read-who');
        if (!host) return;
        const html = !answer ? (k?.loading ? `<p class="viewer-read-who" role="status">${busySpinHtml(12)}${esc(strings.read.whoLoading)}</p>` : '')
            : !read ? '' : several ? severalHtml(answer, lines, r!.when) : oneHtml(answer.images[0], r!.choices, short, r!.when);
        if (host.dataset.html === html) return;
        const active = document.activeElement as HTMLElement | null;
        const focus = active && host.contains(active) ? active.dataset.media ?? 'summary' : '';
        host.dataset.html = html;
        host.innerHTML = html;
        const details = host.querySelector<HTMLDetailsElement>('details');
        if (details) {
            details.open = openDetails === src.id;
            details.addEventListener('toggle', () => {
                if (!details.isConnected) return;
                if (details.open) openDetails = src.id;
                else if (openDetails === src.id) openDetails = '';
            });
        }
        host.querySelectorAll<HTMLButtonElement>('.viewer-read-who-jump').forEach(btn => btn.addEventListener('click', () => {
            const line = document.getElementById(`viewer-who-${btn.dataset.media}`);
            const figure = line?.previousElementSibling ?? line;
            figure?.scrollIntoView?.({ block: 'center' });
            line?.focus({ preventScroll: true });
        }));
        if (focus) host.querySelector<HTMLElement>(focus === 'summary' ? 'summary' : `[data-media="${focus}"]`)?.focus({ preventScroll: true });
    },

    /** "Read by" among the fields of an image of the research (`M…`) in the materials' viewer; nobody read it: no field. */
    drawMaterialReaders(dl: HTMLElement, media: string): void {
        this.readersListen();
        const r = this.readersResearch();
        if (r) this.askReaders(media);
        const k = r ? known.get(keyOf(r.rid, media)) : undefined;
        const image = k?.answer?.images.find(i => i.media === media);
        const names = image ? readersNames(image, r!.choices, { when: r!.when }) : '';
        const result = image && names ? readersResult(image, { short: true }) : '';
        const html = names ? `${esc(names)}${result ? `<span class="mv-read-who-result">${esc(result)}</span>` : ''}`
            : k?.loading && !k.answer ? `<span role="status">${busySpinHtml(12)}…</span>` : '';
        let dd = dl.querySelector<HTMLElement>('dd[data-read-who]');
        if (!html) {
            dd?.previousElementSibling?.remove();
            dd?.remove();
            return;
        }
        if (!dd) {
            const dt = document.createElement('dt');
            dt.textContent = r!.when && !image?.readings.some(x => x.agent) ? strings.read.whenLabel : strings.read.readBy;
            dd = document.createElement('dd');
            dd.dataset.readWho = '1';
            const before = dl.querySelector<HTMLElement>('[data-readers-before]');
            dl.insertBefore(dt, before);
            dl.insertBefore(dd, before);
        }
        dd.innerHTML = html;
    },
});

const detailsHtml = (items: string[]): string => `
    <details class="viewer-read-who-more"><summary>${esc(strings.read.details)}</summary>
        <ul class="viewer-read-who-list">${items.map(i => `<li>${i}</li>`).join('')}</ul></details>`;

/** A source of one image: its sentence, each reading in the details. */
function oneHtml(image: ReadersImage, choices: ReadChoices | null, short: boolean, when?: DayText): string {
    return `<p class="viewer-read-who">${esc(readersSentence(image, choices, { short, when }))}</p>${
        detailsHtml(image.readings.map(x => esc(readingLine(x, choices, readStateLongDate, !!when))))}`;
}

/** A source of several images: how many, each image in the details; one whose excerpt is shown leads to it. */
function severalHtml(answer: ReadersAnswer, shown: ReadonlySet<string>, when?: DayText): string {
    const items = answer.images.map(i => {
        const name = esc(imageText(i.label));
        const head = shown.has(i.media)
            ? `<button type="button" class="link-button viewer-read-who-jump" data-media="${esc(i.media)}">${name}</button>` : name;
        return `${head} · ${esc(imageLine(i, when))}`;
    });
    if (answer.more) items.push(esc(strings.read.whoMore));
    return `<p class="viewer-read-who">${esc(readersSummary(answer.images))}</p>${detailsHtml(items)}`;
}
