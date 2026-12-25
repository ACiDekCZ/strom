/**
 * Who is in the photos (spec 199 §7): the confirmed heads without a name, one
 * after another, without opening the photos. On the left the head cut out and
 * its photo with the frame, on the right who it may be: the name the agent
 * proposed, the people of the photo without a frame, the last ones chosen
 * here — nothing chosen beforehand, any other name by typing.
 *
 * Written photo by photo (one Undo gives back a whole photo): the research's
 * file through `writePhotoRegions`, the tree's file with its links to people
 * as one undo step. Going back takes the last decision back, also a written
 * one. See src/ui/module.ts for the composition pattern.
 */

import { DataManager } from '../data.js';
import { lifeYears, yearOf } from '../dates.js';
import { MaterialItem } from '../materials.js';
import { filterAndSort } from '../person-picker.js';
import { regionEditBetween } from '../photo-regions.js';
import { peopleOnTreeFile } from '../photo-region-pick.js';
import {
    WhoDecision, WhoHead, WhoPhoto, markWhoSkipped, whoApply, whoKey, whoMaybe, whoNewName, whoQueue, whoSkipped, whoUnnamed,
} from '../photo-who.js';
import { researchPersonRef } from '../research-link.js';
import { strings } from '../strings.js';
import type { Person, PersonId, PhotoRegion } from '../types.js';
import { button, materialDialog } from './material-actions-ui.js';
import { materialPhotoSrc } from './material-viewer-ui.js';
import type { MaterialsContext } from './materials-ui.js';
import { uiModule } from './module.js';

const FOUND_MAX = 50;
/** The last people chosen, offered again; also how many rows have a key. */
const RECENT_MAX = 5;
/** The head's cut-out: its frame with this much around it. */
const HEAD_ROOM = 1.6;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
}

const fullName = (p: Person): string => `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim();

export interface PhotoWhoOpts {
    /** What the photos are (a batch's name), before the count. */
    name?: string;
}

export const photoWhoMethods = uiModule({
    /**
     * Who is in the photos is offered here: a research told what to do with
     * the files (199), a tree that can change, not on a phone connected to
     * the research. Nothing at all otherwise.
     */
    photoWhoOn(ctx?: MaterialsContext | null): boolean {
        const mc = ctx === undefined ? this.materialsContext() : ctx;
        if (!mc || !this.materialSortWhatOn(mc) || DataManager.isReadOnly() || DataManager.isBrowse()) return false;
        const on = document.body.classList;
        return !(on.contains('device-mode') && on.contains('device-phone'));
    },

    /** The photos whose frames can change here and whose image can be shown, with their frames. */
    photoWhoPhotos(items: readonly MaterialItem[]): WhoPhoto<MaterialItem>[] {
        const ctx = this.materialsContext();
        return items.flatMap(i => {
            const id = i.file?.id ?? i.attachment?.id;
            if (!id || i.hidden || !this.materialRegionsEditable(i, ctx)) return [];
            const regions = this.materialPhotoRegions(i, ctx);
            return regions.some(whoUnnamed) && materialPhotoSrc(i, ctx) ? [{ item: i, id, regions }] : [];
        });
    },

    /** How many heads without a name and not skipped yet the photos have. */
    photoWhoCount(items: readonly MaterialItem[]): number {
        const ctx = this.materialsContext();
        if (!ctx || !this.photoWhoOn(ctx)) return 0;
        const skipped = whoSkipped(ctx.treeId);
        return this.photoWhoPhotos(items).reduce((n, p) => n + p.regions.filter(r => whoUnnamed(r) && !skipped.has(whoKey(p.id, r.id))).length, 0);
    },

    openPhotoWho(items: readonly MaterialItem[], opts: PhotoWhoOpts = {}): void {
        const ctx = this.materialsContext();
        if (!ctx || !this.photoWhoOn(ctx)) return;
        const W = strings.materials.who;
        const treeId = ctx.treeId;
        const photos = this.photoWhoPhotos(items);
        const queue = whoQueue(photos, whoSkipped(treeId));
        const total = queue.length;
        const orig = new Map(photos.map(p => [p.id, p.regions]));
        /** Decided here and what of it is written, per photo by the frame's id. */
        const decided = new Map<string, Map<string, WhoDecision>>();
        const written = new Map<string, Map<string, WhoDecision>>();
        const inFlight = new Set<string>();
        /** People (P…) a photo of the research was assigned to by the names written here: they go off it with their name. */
        const assigned = new Map<string, Set<string>>();
        /** Photos whose write was refused: their names do not count until it goes through. */
        const refused = new Set<string>();
        const of = (m: Map<string, Map<string, WhoDecision>>, id: string): Map<string, WhoDecision> => m.get(id) ?? m.set(id, new Map()).get(id)!;
        let recent: PersonId[] = [];
        let pos = 0;
        let ended = !total;

        const dialog = materialDialog({
            title: W.title, modifier: 'who',
            sub: total ? [opts.name, W.sub(total)].filter(Boolean).join(' · ') : opts.name,
            escape: () => {
                if (ended) return false;
                if (document.activeElement === input) { input.value = ''; draw(); listEl.focus(); } else finish();
                return true;
            },
            backdrop: () => { if (ended) return false; finish(); return true; },
            // Closed from elsewhere too: what was decided on the shown photo is written.
            onClose: () => {
                if (!ended && queue[pos]) flush(queue[pos].fileId);
                ended = true;
                // The filter row is drawn again after a write: the focus goes to its button as it is now.
                requestAnimationFrame(() => {
                    if (document.activeElement === document.body) document.querySelector<HTMLElement>('#materials-modal.active [data-mw="who"]')?.focus();
                });
            },
        });

        // ==================== WRITING, PHOTO BY PHOTO ====================

        /** Takes out what an undo (or another change) took back since it was written. */
        const reconcile = (): void => {
            for (const [id, done] of written) {
                if (inFlight.has(id) || !done.size) continue;
                const item = queue.find(x => x.fileId === id)!.item;
                const now = new Map(this.materialPhotoRegions(this.freshMaterialItem(item), this.materialsContext()).map(r => [r.id, r]));
                for (const [rid, d] of [...done]) {
                    if (d === 'skip') continue;
                    const r = now.get(rid);
                    if (d === 'none' ? !r : r?.personId === d.personId) continue;
                    if (of(decided, id).get(rid) === d) of(decided, id).delete(rid);
                    done.delete(rid);
                }
            }
        };
        const namedCount = (): number => {
            reconcile();
            let n = 0;
            for (const [id, m] of decided) if (!refused.has(id)) for (const d of m.values()) if (typeof d === 'object') n++;
            return n;
        };
        const flush = (fileId: string): void => {
            const regions = orig.get(fileId) ?? [];
            const had = of(written, fileId);
            const now = new Map(of(decided, fileId));
            const before = whoApply(regions, had);
            const after = whoApply(regions, now);
            const edit = regionEditBetween(before, after);
            if (!edit.put.length && !edit.remove.length) return;
            const people = edit.put.flatMap(r => r.personId ? [r.personId] : []);
            const toast = people.length ? { text: W.named(people.length) } : edit.remove.length ? { text: strings.materials.regions.deleted } : undefined;
            const item = this.freshMaterialItem(queue.find(x => x.fileId === fileId)!.item);
            const settled = (ok: boolean): void => {
                inFlight.delete(fileId);
                // Refused: nothing of it is written (its toast offers to try again).
                if (!ok) { written.set(fileId, had); refused.add(fileId); }
                refreshCount();
            };
            written.set(fileId, now);
            refused.delete(fileId);
            if (item.file && this.materialsContext()?.caps.regions) {
                inFlight.add(fileId);
                void this.writePhotoRegions(item, before, after, {
                    ...(toast ? { undoToast: toast } : {}),
                    // Also after Try again of a refused write, and after its Undo.
                    answer: (a) => {
                        written.set(fileId, now);
                        refused.delete(fileId);
                        assigned.set(fileId, new Set([...(assigned.get(fileId) ?? []), ...a.assigned]));
                        refreshCount();
                    },
                    // Asked when it is written: an earlier write of the same photo may still be on its way.
                    unassign: () => [...(assigned.get(fileId) ?? [])],
                }).then(settled, () => settled(false));
                return;
            }
            const done = item.attachment ? peopleOnTreeFile(item.attachment.id, before, after, people, toast) : { written: false, linked: false };
            if (done.linked) this.afterMediaChange();
            settled(done.written);
        };

        // ==================== THE SCREEN ====================

        const grid = h('div', 'who-grid');
        const left = h('div', 'who-left');
        const pair = h('div', 'who-pair');
        const headEl = h('div', 'who-head');
        const photoEl = h('div', 'who-photo');
        const cap = h('p', 'who-cap');
        pair.append(headEl, photoEl);
        left.append(pair, cap);
        const right = h('div', 'who-right');
        const count = h('div', 'who-count');
        count.setAttribute('aria-live', 'polite');
        const input = h('input', 'mdlg-attach-search');
        input.type = 'search';
        input.autocomplete = 'off';
        input.placeholder = W.search;
        input.setAttribute('aria-label', W.search);
        const listEl = h('div', 'who-list');
        listEl.setAttribute('role', 'listbox');
        listEl.setAttribute('aria-label', W.listAria);
        listEl.tabIndex = 0;
        const note = h('p', 'mdlg-note');
        const acts = h('div', 'who-acts');
        right.append(count, input, listEl, note, acts);
        grid.append(left, right);
        const keys = h('p', 'who-keys');
        keys.append(...W.keys.map(k => h('span', '', k)));
        const named = h('div', 'who-count who-named');
        named.setAttribute('aria-live', 'polite');

        const act = (label: string, id: string, run: () => void, key?: string): HTMLButtonElement => {
            const b = button(label, `is-sm who-${id}`, run);
            if (key) {
                const k = h('span', 'kbd', key);
                k.setAttribute('aria-hidden', 'true');
                b.append(' ', k);
            }
            acts.appendChild(b);
            return b;
        };

        /** The rows that can be chosen, in the order shown (the first five have their number while nothing is searched). */
        let rows: { el: HTMLButtonElement; run: () => void }[] = [];
        let hot = -1;
        const setHot = (i: number, scroll = true): void => {
            hot = i;
            rows.forEach((x, j) => {
                x.el.classList.toggle('is-focus', j === i);
                x.el.setAttribute('aria-selected', String(j === i));
            });
            const id = rows[i]?.el.id;
            for (const el of [listEl, input]) if (id) el.setAttribute('aria-activedescendant', id); else el.removeAttribute('aria-activedescendant');
            if (id && scroll) rows[i].el.scrollIntoView?.({ block: 'nearest' });
        };
        const row = (name: string, o: { years?: string; why?: string; tag?: string; key?: boolean; run?: () => void }): void => {
            const b = h('button', `mdlg-pick${o.run ? '' : ' is-off'}`);
            b.type = 'button';
            b.tabIndex = -1;
            b.setAttribute('role', 'option');
            b.setAttribute('aria-selected', 'false');
            b.id = `who-row-${listEl.childElementCount}`;
            b.title = name;
            const run = o.run;
            if (run && o.key && rows.length < RECENT_MAX) {
                const k = h('span', 'kbd', String(rows.length + 1));
                k.setAttribute('aria-hidden', 'true');
                b.append(k);
            }
            const text = h('span', 'who-text');
            const line = h('span', 'who-line');
            line.append(h('span', 'nm', name));
            if (o.years) line.append(h('span', 'yr', o.years));
            text.append(line);
            if (o.why) text.append(h('span', 'why', o.why));
            b.append(text);
            if (o.tag) b.append(h('span', 'tag', o.tag));
            if (run) {
                const i = rows.length;
                rows.push({ el: b, run });
                b.addEventListener('click', run);
                b.addEventListener('mousemove', () => { if (hot !== i) setHot(i, false); });
            } else b.setAttribute('aria-disabled', 'true');
            listEl.appendChild(b);
        };

        const drawList = (): void => {
            const head = queue[pos];
            const item = head.item;
            const research = !!item.file && !!ctx.caps.regions;
            const regions = whoApply(orig.get(head.fileId) ?? [], of(decided, head.fileId));
            const framed = new Set(regions.flatMap(r => r.state === 'confirmed' && r.personId ? [r.personId] : []));
            const atPhoto = this.materialPeopleWithoutFrame(item, regions);
            rows = [];
            listEl.replaceChildren();
            note.textContent = '';
            const person = (p: Person, o: { why?: string; tag?: string; key?: boolean }): void => {
                // The research names only people it knows; one person has one frame on a photo.
                const unknown = research && !researchPersonRef(p.refn);
                if (unknown) note.textContent = ctx.agent ? strings.materials.noRefnTreeResearch : strings.materials.noRefnTree;
                const has = framed.has(p.id);
                row(fullName(p), {
                    ...o, years: lifeYears(p.birthDate, p.deathDate), ...(has ? { tag: strings.materials.regions.tagHasFrame } : {}),
                    ...(unknown || has ? {} : { run: () => pick(p.id) }),
                });
            };
            const q = input.value.trim();
            if (q) {
                listEl.appendChild(h('p', 'who-section', W.hits));
                const found = filterAndSort(q, DataManager.getAllPersons().filter(p => !p.isPlaceholder), DataManager.getData()).slice(0, FOUND_MAX);
                for (const p of found) person(p, atPhoto.includes(p.id) ? { tag: W.onPhoto } : {});
                if (!found.length) listEl.appendChild(h('p', 'who-none', W.noHits));
                // A new person: only at the tree's own file; the research has to know the person first.
                if (!research) row(W.newPerson(q), { run: () => pick(DataManager.createPerson({ ...whoNewName(q), gender: 'unknown' }).id) });
                setHot(rows.length ? 0 : -1);
            } else {
                const shown = new Set<PersonId>();
                const group = (title: string, ids: readonly PersonId[], why?: string): void => {
                    const people = ids.flatMap(id => { const p = shown.has(id) || framed.has(id) ? undefined : DataManager.getPerson(id); return p ? [p] : []; });
                    if (!people.length) return;
                    listEl.appendChild(h('p', 'who-section', title));
                    for (const p of people) { shown.add(p.id); person(p, { key: true, ...(why ? { why } : {}) }); }
                };
                const maybe = whoMaybe(treeId, head.fileId, head.region.id);
                if (maybe) group(W.gAgent, [maybe.person], maybe.why);
                group(W.gPhoto, atPhoto);
                if (!shown.size) listEl.appendChild(h('p', 'who-none', W.noCand));
                group(W.gRecent, recent);
                setHot(-1);
            }
            note.hidden = !note.textContent;
        };

        const drawLeft = (head: WhoHead<MaterialItem>): void => {
            const { item, region: r } = head;
            const src = materialPhotoSrc(item, this.materialsContext()) ?? '';
            const cut = h('img');
            const whole = h('img');
            cut.alt = W.headAlt;
            whole.alt = item.title;
            const box = h('div', 'who-photo-in');
            const frame = h('div', 'pr-frame is-hot');
            Object.assign(frame.style, { left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });
            box.append(whole, frame);
            box.hidden = cut.hidden = true;
            cut.addEventListener('load', () => {
                const nw = cut.naturalWidth, nh = cut.naturalHeight;
                if (!nw || !nh) return;
                const side = Math.min(Math.max(r.w * nw, r.h * nh) * HEAD_ROOM, Math.min(nw, nh));
                const at = (center: number, size: number) => Math.max(0, Math.min(center - side / 2, size - side));
                const x = at((r.x + r.w / 2) * nw, nw), y = at((r.y + r.h / 2) * nh, nh);
                Object.assign(cut.style, { width: `${nw / side * 100}%`, left: `${-x / side * 100}%`, top: `${-y / side * 100}%` });
                box.style.aspectRatio = `${nw} / ${nh}`;
                box.classList.toggle('is-wide', nw * 3 >= nh * 4);
                box.hidden = cut.hidden = false;
            });
            cut.src = whole.src = src;
            headEl.replaceChildren(cut);
            photoEl.replaceChildren(box);
            const year = item.date ? yearOf(item.date) : null;
            cap.replaceChildren(h('b', '', item.title), year ? ` · ${year}` : '');
        };

        const refreshCount = (): void => {
            if (ended) { if (dialog.box.isConnected && total) drawEnd(); return; }
            named.textContent = W.named(namedCount());
        };
        const draw = (): void => {
            const head = queue[pos];
            count.textContent = W.count(head.head, head.heads, head.photo, head.photos);
            back.disabled = pos === 0;
            drawList();
            refreshCount();
        };
        /** The head at `pos`: its picture, an empty search, the keys on the list. */
        const show = (): void => {
            input.value = '';
            drawLeft(queue[pos]);
            draw();
            listEl.scrollTop = 0;
            listEl.focus({ preventScroll: true });
            // The next photo is there when its first head comes.
            const next = queue.find((x, i) => i > pos && x.fileId !== queue[pos].fileId);
            const src = next && materialPhotoSrc(next.item, this.materialsContext());
            if (src) new Image().src = src;
        };
        const go = (to: number): void => {
            const from = queue[pos].fileId;
            pos = to;
            if (queue[to]?.fileId !== from) flush(from);
            if (to >= total) end(); else show();
        };

        const drawEnd = (): void => {
            dialog.body.replaceChildren(
                h('h3', 'msp-end-title', total ? W.end(namedCount(), total) : W.none),
                ...(total ? [W.endNote, W.endUndo] : [W.noneNote]).map(t => h('p', 'mdlg-note', t)));
        };
        const end = (): void => {
            ended = true;
            dialog.box.classList.add('is-end');
            drawEnd();
            const close = button(strings.buttons.close, 'is-primary who-close', () => dialog.close());
            dialog.foot.replaceChildren(close);
            close.focus();
        };
        const finish = (): void => {
            flush(queue[pos].fileId);
            // Nothing decided at all: nothing to sum up.
            if ([...decided.values()].some(m => m.size)) end();
            else { ended = true; dialog.close(); }
        };

        // ==================== DECIDING ====================

        const decide = (d: WhoDecision): void => {
            const head = queue[pos];
            of(decided, head.fileId).set(head.region.id, d);
            if (d === 'skip') markWhoSkipped(treeId, [whoKey(head.fileId, head.region.id)], true);
            go(pos + 1);
        };
        const pick = (id: PersonId): void => {
            recent = [id, ...recent.filter(x => x !== id)].slice(0, RECENT_MAX);
            decide({ personId: id });
        };
        const skipPhoto = (): void => {
            const id = queue[pos].fileId;
            let to = pos;
            const rest: PhotoRegion[] = [];
            for (; queue[to]?.fileId === id; to++) rest.push(queue[to].region);
            rest.forEach(r => of(decided, id).set(r.id, 'skip'));
            markWhoSkipped(treeId, rest.map(r => whoKey(id, r.id)), true);
            go(to);
        };
        const goBack = (): void => {
            if (!pos) return;
            const head = queue[pos - 1];
            of(decided, head.fileId).delete(head.region.id);
            markWhoSkipped(treeId, [whoKey(head.fileId, head.region.id)], false);
            go(pos - 1);
        };

        act(W.skip, 'skip', () => decide('skip'), '→');
        act(W.skipPhoto, 'skip-photo', skipPhoto);
        act(W.notPerson, 'not-person', () => decide('none'));
        const back = act(W.back, 'back', goBack, '←');

        input.addEventListener('input', () => drawList());
        dialog.box.addEventListener('keydown', (e) => {
            if (ended || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
            const target = e.target as HTMLElement;
            const typing = target === input;
            const take = (run: () => void): void => { e.preventDefault(); if (!e.repeat) run(); };
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (rows.length) setHot(hot < 0 ? (e.key === 'ArrowDown' ? 0 : rows.length - 1) : (hot + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
            } else if (e.key === 'Enter') {
                // A focused button does its own.
                if (typing || target === listEl) take(() => rows[hot]?.run());
            } else if (typing) {
                return;
            } else if (e.key === 'ArrowRight') take(() => decide('skip'));
            else if (e.key === 'ArrowLeft') take(goBack);
            else if (/^[1-9]$/.test(e.key)) {
                const n = Number(e.key);
                take(() => { if (n <= RECENT_MAX && !input.value.trim()) rows[n - 1]?.run(); });
            } else if (e.key === 'Dead' || /^\p{L}$/u.test(e.key)) input.focus();
        });

        if (!total) { end(); return; }
        dialog.body.append(grid, keys);
        dialog.foot.append(named, button(W.done, 'who-done', finish));
        show();
    },
});
