/**
 * The houses' portraits chosen by hand, the same on every device of one
 * research (spec 145 T38, B1–B5): what src/house-portrait-sync.ts decides,
 * carried out. What was chosen here goes to the research at once, or when it
 * answers again; what another device chose comes into the tree. On a phone
 * with a large tree whose photos stay in the research (spec 160 U10) such a
 * portrait is only shown, its picture asked for when it comes on screen.
 * Only the main window writes; a satellite window reads the list and may
 * bring an earlier portrait back.
 */

import { DataManager } from '../data.js';
import { TreeManager } from '../tree-manager.js';
import { strings } from '../strings.js';
import { collectHouses, houseTitle, sanitizeHouseUserData, type TreeHouse } from '../houses.js';
import { houseGroupIds } from '../houses-view.js';
import { houseFeature, houseStatus } from '../house-bridge.js';
import {
    fetchHousePortraitImage, fetchHousePortraits, PORTRAIT_LIMIT, PORTRAIT_PHOTO_LIMIT, sendHousePortrait, type PortraitBody, type PortraitWriteResult,
} from '../house-portrait-bridge.js';
import {
    bookKey, imageShaNow, portraitKind, portraitPrint, portraitStep, readPortraitBook, portraitBookUnstored, rowPrint, writePortraitBook,
    type PortraitFields, type PortraitImage, type PortraitNote, type PortraitRow,
} from '../house-portrait-sync.js';
import { treeWritesFree } from '../image-loads.js';
import { HOUSE_IMAGE_FIELDS } from '../image-places.js';
import { isPoolRef, remoteThumbAddr } from '../image-ref.js';
import { imageBlob } from '../image-src.js';
import { dataUrlBlob, ensureImageMeta } from '../media-pool.js';
import { researchDeviceState } from '../research-link.js';
import type { HouseId, HouseUserData, TreeId } from '../types.js';
import { uiModule } from './module.js';
import { lastBridgeStatus, onBridgeStatus } from './research-sync-ui.js';

interface Where {
    treeId: TreeId;
    researchId: string;
    base: string;
}

/** Asked again after the research was busy or did not answer (ms). */
const AGAIN_MS = 30_000;
/** A house the research does not know yet: again once it knows more houses, at the latest after this (ms). */
const UNKNOWN_MS = 10 * 60_000;
/** So many houses come into the tree by one write (each write stores the whole tree). */
const TAKE_AT_ONCE = 12;

/** The list as last read from this bridge: `said` what `/status` said of it then. */
let listed: { base: string; said: string; rows: PortraitRow[]; byKey: Map<string, PortraitRow> } | null = null;
let running: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;
/** The state of everything when nothing was left to do: nothing is looked at again until it changes. */
let settled = '';
/** When a house may be asked for again (`<base>|<house>`). */
const notBefore = new Map<string, number>();
/** Pictures the research said it does not have. */
const gone = new Set<string>();

function indexRows(rows: readonly PortraitRow[]): Map<string, PortraitRow> {
    const out = new Map<string, PortraitRow>();
    for (const r of rows) for (const k of [r.house, r.id]) if (k && !out.has(k)) out.set(k, r);
    return out;
}

function toDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(r.error ?? new Error('not read'));
        r.readAsDataURL(blob);
    });
}

/** The picture as the research takes it: a JPEG within `limit`, as it is when it already is one. Null: the browser cannot read it. */
async function jpegWithin(value: string, limit: { side: number; bytes: number }): Promise<string | null> {
    const blob = await imageBlob(value);
    if (!blob) return null;
    const bmp = await createImageBitmap(blob).catch(() => null);
    if (!bmp) return null;
    try {
        if (blob.type === 'image/jpeg' && blob.size <= limit.bytes && Math.max(bmp.width, bmp.height) <= limit.side) return await toDataUrl(blob);
        let scale = Math.min(1, limit.side / Math.max(bmp.width, bmp.height));
        for (const quality of [0.85, 0.75, 0.65, 0.6, 0.5]) {
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(bmp.width * scale));
            canvas.height = Math.max(1, Math.round(bmp.height * scale));
            const g = canvas.getContext('2d');
            if (!g) return null;
            // A see-through picture on white, as a JPEG has no transparency.
            g.fillStyle = '#fff';
            g.fillRect(0, 0, canvas.width, canvas.height);
            g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
            const url = canvas.toDataURL('image/jpeg', quality);
            if ((dataUrlBlob(url)?.size ?? Infinity) <= limit.bytes) return url;
            scale *= 0.85;
        }
        return null;
    } finally {
        bmp.close();
    }
}

export const housePortraitSyncMethods = uiModule({
    /** Once at the start of the main window. */
    initHousePortraitSync(): void {
        onBridgeStatus(rid => {
            if (this.housePortraitWhere()?.researchId.toLowerCase() === rid.toLowerCase()) void this.syncHousePortraits();
        });
        DataManager.onHousePortraitNoted = () => { void this.syncHousePortraits().then(() => this.housePortraitUnstored()); };
    },

    /**
     * A portrait just chosen waits for its research and this browser could not note that (its storage is full): closed
     * now, the app would take the research's older one. Said, so that it is not closed before it is there.
     */
    housePortraitUnstored(): void {
        const treeId = DataManager.getCurrentTreeId();
        const research = treeId ? TreeManager.getTreeMetadata(treeId)?.research?.id : null;
        if (!treeId || !research || !portraitBookUnstored(treeId)) return;
        if (Object.values(readPortraitBook(treeId, research).houses).some(n => n.send)) this.showToast(strings.houses.portrait.notNoted, 9000);
    },

    /** The open tree's research that keeps portraits for the person's devices (`house.portrait`), null none or not now. */
    housePortraitWhere(): Where | null {
        const b = this.houseResearchBridge();
        const treeId = DataManager.getCurrentTreeId();
        if (!b || !treeId || !houseFeature(b.features, 'house.portrait')) return null;
        if (TreeManager.getTreeMetadata(treeId)?.research?.id?.toLowerCase() !== b.researchId.toLowerCase()) return null;
        return { treeId, researchId: b.researchId, base: b.base };
    },

    /** What the research keeps of the house's portrait, as last read; null none (or not read yet). */
    housePortraitRow(house: Pick<TreeHouse, 'id' | 'townKey' | 'numbers'>): PortraitRow | null {
        const w = this.housePortraitWhere();
        if (!w || listed?.base !== w.base) return null;
        return this.housePortraitRowOf(house);
    },

    housePortraitRowOf(house: Pick<TreeHouse, 'id' | 'townKey' | 'numbers'>): PortraitRow | null {
        const rows = listed?.byKey;
        if (!rows?.size) return null;
        for (const id of houseGroupIds(house)) { const r = rows.get(id); if (r) return r; }
        const row = this.houseResearchRow(house as TreeHouse);
        return (row && (rows.get(row.key) ?? (row.id ? rows.get(row.id) : undefined))) || null;
    },

    /** The pictures the research keeps of the houses' portraits, by hash (the queue of small pictures asks for them). */
    housePortraitShas(base: string): Set<string> {
        const out = new Set<string>();
        for (const r of listed?.base === base ? listed.rows : []) for (const c of [r, ...r.earlier]) if (c.portrait) out.add(c.portrait.sha);
        return out;
    },

    /**
     * The portraits another device chose as shown here while the tree has none of its own, for one drawing: an
     * address only to show. Null when the research keeps none.
     */
    housePortraitRemotes(): ((h: Pick<TreeHouse, 'id' | 'townKey' | 'numbers'>, user: HouseUserData | undefined) => HouseUserData | null) | null {
        const w = this.housePortraitWhere();
        if (!w || listed?.base !== w.base || !listed.rows.length) return null;
        const notes = readPortraitBook(w.treeId, w.researchId).houses;
        return (h, user) => {
            if (portraitKind(user) === 'user' || user?.portraitOff) return null;
            const row = this.housePortraitRowOf(h);
            if (!row?.portrait || row.removed || gone.has(row.portrait.sha)) return null;
            // Taken back here meanwhile, and the research not told yet.
            if (notes[bookKey(h.id)]?.send) return null;
            return { ...user, portrait: remoteThumbAddr(row.portrait.sha), ...(row.source ? { portraitSource: row.source } : {}) };
        };
    },

    /** The house's portrait is only shown so far, and can come into the tree now (bringHousePortrait). */
    housePortraitOnlyShown(house: TreeHouse): boolean {
        return DataManager.housePortraitsWritable() && !!this.housePortraitRemotes()?.(house, DataManager.getData().houses?.[house.id]);
    },

    /** The portraits the research keeps and the tree has not: with its photos they say whether those stay there (spec 160). */
    housePortraitsToCome(): { count: number; bytes: number } {
        const out = { count: 0, bytes: 0 };
        const w = this.housePortraitWhere();
        if (!w || listed?.base !== w.base || !listed.rows.length) return out;
        const users = DataManager.getData().houses ?? {};
        for (const h of collectHouses(DataManager.getData())) {
            const row = users[h.id]?.portrait || users[h.id]?.portraitOff ? null : this.housePortraitRowOf(h);
            if (!row || row.removed) continue;
            for (const i of [row.portrait, row.photo, row.top]) if (i) { out.count++; out.bytes += i.bytes; }
        }
        return out;
    },

    /** The list read when the research says another one (or none is read yet). False: it could not be read. */
    async readHousePortraits(w: Where): Promise<boolean> {
        const said = houseStatus(lastBridgeStatus(w.researchId))?.portraits?.rev ?? '';
        if (listed?.base === w.base && listed.said === said) return true;
        // It says none: asked all the same when this device knows of some there, before they are said to be lost (0101).
        const knew = !said && Object.values(readPortraitBook(w.treeId, w.researchId).houses).some(n => n.rev);
        if (!said && !knew) { listed = { base: w.base, said, rows: [], byKey: new Map() }; return true; }
        const r = await fetchHousePortraits(w.base);
        if (!r.ok) return false;
        listed = { base: w.base, said, rows: r.rows, byKey: indexRows(r.rows) };
        return true;
    },

    /** Everything that waits sent and everything new taken; one at a time, a call meanwhile runs it once more. */
    syncHousePortraits(): Promise<void> {
        if (running) { again = true; return running; }
        running = (async () => {
            try {
                do { again = false; await this.housePortraitRound(); } while (again);
            } catch (e) {
                console.warn('House portraits not synced', e);
            } finally {
                running = null;
            }
        })();
        return running;
    },

    housePortraitLater(): void {
        clearTimeout(timer);
        timer = setTimeout(() => { settled = ''; void this.syncHousePortraits(); }, AGAIN_MS);
    },

    async housePortraitRound(): Promise<void> {
        const w = this.housePortraitWhere();
        if (!w || !lastBridgeStatus(w.researchId)) return;
        const still = (): boolean => {
            const n = this.housePortraitWhere();
            return !!n && n.treeId === w.treeId && n.base === w.base && n.researchId === w.researchId;
        };
        const state = (): string => [w.treeId, w.base, houseStatus(lastBridgeStatus(w.researchId))?.portraits?.rev ?? '',
            houseStatus(lastBridgeStatus(w.researchId))?.rev ?? '', DataManager.getContentRevision(), DataManager.housePortraitsWritable()].join('|');
        if (settled === state()) return;
        if (!await this.readHousePortraits(w)) { this.housePortraitLater(); return; }
        if (!still()) return;
        if (DataManager.isWindowCopy()) { this.housePicturesAgain(); return; }

        const users = (): Readonly<Record<HouseId, HouseUserData>> => DataManager.getData().houses ?? {};
        const book = (): ReturnType<typeof readPortraitBook> => readPortraitBook(w.treeId, w.researchId);
        const waits = Object.values(book().houses).some(n => n.send);
        const mine = Object.values(users()).filter(u => portraitKind(u) === 'user' || u.portraitOff);
        if (!listed!.rows.length && !waits && !mine.length) { settled = state(); return; }
        // Which house is which in the research: its list, when the keys alone do not say it.
        if (!this.houseRowsOf()) {
            const ids = new Set<string>(collectHouses(DataManager.getData()).flatMap(h => houseGroupIds(h)));
            if (listed!.rows.some(r => !ids.has(r.house))) await this.loadHouseStates();
        }
        // The hashes of the tree's pictures, to tell the same one.
        await ensureImageMeta(mine.flatMap(u => HOUSE_IMAGE_FIELDS.map(key => u[key])).filter((v): v is string => !!v && isPoolRef(v)));
        if (!still()) return;

        const first = !researchDeviceState() && !this.liveOnPhone();
        const stays = this.liveOnPhone() && this.researchPhotosStay(w.treeId, w.researchId, []);
        let later = false;
        let open = false;
        const note = (id: HouseId, n: PortraitNote | null): void => {
            const b = book();
            if (n) b.houses[bookKey(id)] = n; else delete b.houses[bookKey(id)];
            writePortraitBook(w.treeId, b);
        };
        const stepOf = (h: TreeHouse): ReturnType<typeof portraitStep> => {
            const row = this.housePortraitRowOf(h);
            const user = users()[h.id];
            return portraitStep({ note: book().houses[bookKey(h.id)], user, row: row ?? undefined, same: !!row && rowPrint(row) === portraitPrint(user), first });
        };

        const takes: TreeHouse[] = [];
        for (const h of collectHouses(DataManager.getData())) {
            let step = stepOf(h);
            if (step.do === 'send') {
                const at = `${w.base}|${h.id}`;
                if ((notBefore.get(at) ?? 0) > Date.now()) { open = true; continue; }
                const r = await this.sendHousePortraitNow(w, h, step);
                if (!still()) return;
                if (r === 'changed') { again = true; continue; }
                if (r !== 'sent') {
                    if (r === 'refused') note(h.id, { ...book().houses[bookKey(h.id)], print: portraitPrint(users()[h.id]) ?? undefined, refused: true });
                    else {
                        if (r === 'unknown-house') {
                            notBefore.set(at, Date.now() + UNKNOWN_MS);
                            // Known perhaps under another key: once more with its list.
                            if (!this.houseRowsOf()) { await this.loadHouseStates(); if (!still()) return; if (this.houseResearchRow(h)) { notBefore.delete(at); again = true; } }
                        }
                        later = true;
                    }
                    continue;
                }
                step = stepOf(h);
            }
            if (step.do === 'forget') note(h.id, null);
            else if (step.do === 'adopt') {
                const row = this.housePortraitRowOf(h)!;
                note(h.id, { rev: row.rev, print: portraitPrint(users()[h.id]) ?? undefined, ...(row.at ? { at: row.at } : {}) });
            }
            else if (step.do === 'take') takes.push(h);
        }

        if (!DataManager.housePortraitsWritable()) { if (takes.length) open = true; }
        else {
            for (let i = 0; i < takes.length; i += TAKE_AT_ONCE) {
                const part = new Map<HouseId, { row: PortraitRow; fields: PortraitFields; was: string }>();
                for (const h of takes.slice(i, i + TAKE_AT_ONCE)) {
                    const row = this.housePortraitRowOf(h);
                    // Its big picture stays in the research, shown by a small one (spec 160 U10).
                    if (!row || (stays && !row.removed && !users()[h.id]?.portrait)) continue;
                    const was = JSON.stringify([users()[h.id] ?? null, book().houses[bookKey(h.id)] ?? null]);
                    const fields = await this.housePortraitFieldsOf(w, row, users()[h.id]);
                    if (!still()) return;
                    if (fields === 'later') { later = true; break; }
                    if (fields) part.set(h.id, { row, fields, was });
                }
                if (!await this.writeHousePortraits(w, part)) { again = true; break; }
                if (later) break;
            }
        }
        this.housePicturesAgain();
        if (later) this.housePortraitLater();
        else if (!open && !again) settled = state();
    },

    /**
     * One choice sent. What the research answered is noted against what is in the tree now: chosen anew meanwhile,
     * the new choice goes next, on the rev just given; taken back meanwhile, the removal does.
     */
    async sendHousePortraitNow(w: Where, h: TreeHouse, step: { remove: boolean; at?: string; base?: string }):
    Promise<'sent' | 'changed' | 'later' | 'unknown-house' | 'refused'> {
        const key = bookKey(h.id);
        const user = DataManager.getData().houses?.[h.id];
        const noteOf = (): PortraitNote | undefined => readPortraitBook(w.treeId, w.researchId).houses[key];
        const was = JSON.stringify(noteOf() ?? null);
        const print = portraitPrint(user);
        const row = this.houseResearchRow(h);
        const house = row?.id ?? row?.key ?? h.id;
        const when = { ...(step.at ? { at: step.at } : {}), ...(step.base ? { base: step.base } : {}) };
        let body: PortraitBody;
        if (step.remove) body = { house, remove: true, ...when };
        else {
            const source = user?.portraitSource;
            const portrait = user?.portrait ? await jpegWithin(user.portrait, PORTRAIT_LIMIT) : null;
            // An image the browser cannot read now (a locked pool, an odd format): later, never lost.
            if (!user || !portrait || !source) return source ? 'later' : 'refused';
            const photo = user.photo ? await jpegWithin(user.photo, PORTRAIT_PHOTO_LIMIT) : null;
            const top = user.topView && user.topViewSource ? await jpegWithin(user.topView, PORTRAIT_LIMIT) : null;
            body = {
                house, portrait, source: { ...source, by: 'user' }, ...(photo ? { photo } : {}),
                ...(top ? { top: { image: top, source: { ...user.topViewSource!, by: 'user' as const } } } : {}), ...when,
            };
        }
        // Another tree or research opened while the pictures were made ready.
        const now = this.housePortraitWhere();
        if (!now || now.treeId !== w.treeId || now.base !== w.base) return 'changed';
        const r: PortraitWriteResult = await sendHousePortrait(w.base, body);
        if (!r.ok) return r.code === 'unknown-portrait' ? 'refused' : r.code;
        this.housePortraitEntry(w.base, r.entry);
        const book = readPortraitBook(w.treeId, w.researchId);
        const note = book.houses[key];
        const holds = r.applied !== 'earlier';
        const changed = JSON.stringify(note ?? null) !== was;
        if (changed) {
            book.houses[key] = note ? { ...note, ...(holds ? { rev: r.entry.rev } : {}) }
                : { rev: r.entry.rev, print: print && DataManager.getCurrentTreeId() === w.treeId ? portraitPrint(DataManager.getData().houses?.[h.id]) ?? undefined : undefined, at: new Date().toISOString(), send: true };
        } else {
            book.houses[key] = { ...(holds ? { rev: r.entry.rev, ...(r.entry.at ? { at: r.entry.at } : {}) } : { given: true as const }), ...(print ? { print } : {}) };
        }
        writePortraitBook(w.treeId, book);
        // Removed with nothing said in the tree: the automatic portrait stays away here as on the other devices.
        if (!changed && holds && step.remove && portraitKind(user) === 'none' && this.housePortraitWhere()?.treeId === w.treeId) {
            await this.writeHousePortraits(w, new Map([[h.id, {
                row: r.entry, fields: { portraitOff: true as const }, was: JSON.stringify([user ?? null, book.houses[key]]),
            }]]));
        }
        return changed ? 'changed' : 'sent';
    },

    /** A row the research just said put into the list read. */
    housePortraitEntry(base: string, entry: PortraitRow): void {
        if (listed?.base !== base) return;
        listed.rows = [...listed.rows.filter(r => r.house !== entry.house && !(entry.id && r.id === entry.id)), entry];
        listed.byKey = indexRows(listed.rows);
    },

    /** A row's portrait as the house keeps it: only the pictures the house does not have are asked for. Null: one of them is gone. */
    async housePortraitFieldsOf(w: Where, row: PortraitRow, user: HouseUserData | undefined): Promise<PortraitFields | 'later' | null> {
        if (row.removed || !row.portrait) return { portraitOff: true };
        const have = new Map<string, string>();
        for (const v of HOUSE_IMAGE_FIELDS.map(key => user?.[key])) { const sha = v ? imageShaNow(v) : null; if (sha) have.set(sha, v!); }
        const get = async (i: PortraitImage): Promise<string | 'later' | null> => {
            const kept = have.get(i.sha);
            if (kept) return kept;
            if (gone.has(i.sha)) return null;
            const got = await fetchHousePortraitImage(w.base, i.sha);
            if (got === 'later') return 'later';
            if (got === 'none') { gone.add(i.sha); return null; }
            return toDataUrl(got);
        };
        const portrait = await get(row.portrait);
        const photo = row.photo && portrait && portrait !== 'later' ? await get(row.photo) : null;
        const top = row.top && portrait && portrait !== 'later' && photo !== 'later' ? await get(row.top) : null;
        if (portrait === 'later' || photo === 'later' || top === 'later') return 'later';
        if (!portrait) return null;
        return {
            portrait, portraitSource: row.source!, ...(photo ? { photo } : {}), ...(top ? { topView: top, topViewSource: row.top!.source } : {}),
        };
    },

    /**
     * Received portraits into the tree, by one write. A house a person changed meanwhile is left out: its step is
     * decided again. False: something was left out, or nothing may be written now.
     */
    async writeHousePortraits(w: Where, part: ReadonlyMap<HouseId, { row: PortraitRow; fields: PortraitFields; was: string }>): Promise<boolean> {
        if (!part.size) return true;
        await treeWritesFree();
        const now = this.housePortraitWhere();
        if (!now || now.treeId !== w.treeId || now.base !== w.base || !DataManager.housePortraitsWritable()) return false;
        const before = readPortraitBook(w.treeId, w.researchId);
        const book = structuredClone(before);
        const users = DataManager.getData().houses ?? {};
        const changes = new Map<HouseId, PortraitFields>();
        for (const [id, p] of part) {
            if (JSON.stringify([users[id] ?? null, book.houses[bookKey(id)] ?? null]) !== p.was) continue;
            const print = portraitPrint(sanitizeHouseUserData(id, { ...p.fields }) ?? undefined);
            book.houses[bookKey(id)] = { rev: p.row.rev, ...(print ? { print } : {}), ...(p.row.at ? { at: p.row.at } : {}) };
            changes.set(id, p.fields);
        }
        if (!changes.size) return false;
        const titles = collectHouses(DataManager.getData()).filter(h => changes.has(h.id)).map(h => houseTitle(h));
        // Noted first: a browser closed between the two takes the same ones once more.
        writePortraitBook(w.treeId, book);
        DataManager.setHousePortraitsReceived(changes, strings.houses.portrait.sharedLog(titles.join(', ')));
        for (const id of changes.keys()) this.housePortraitAutoCame(id);
        return changes.size === part.size;
    },

    /** The houses as shown drawn anew: what the research keeps of their portraits is another one. */
    housePicturesAgain(): void {
        const w = this.housePortraitWhere();
        const key = w ? `${w.base}|${listed?.said ?? ''}|${(listed?.rows ?? []).map(r => r.rev).join()}` : '';
        if (drawn === key) return;
        drawn = key;
        this.housePortraitsShownAgain();
    },

    /**
     * The house's portrait another device chose, into the tree now (before it is cut anew or removed here: on a phone
     * whose photos stay in the research it is only shown). True when the tree has one.
     */
    async bringHousePortrait(houseId: HouseId): Promise<boolean> {
        const user = DataManager.getData().houses?.[houseId];
        const house = this.treeHouseOf(houseId);
        const w = this.housePortraitWhere();
        if (!house || !w || !this.housePortraitOnlyShown(house)) return !!user?.portrait;
        const row = this.housePortraitRow(house)!;
        const was = JSON.stringify([user ?? null, readPortraitBook(w.treeId, w.researchId).houses[bookKey(houseId)] ?? null]);
        const fields = await this.housePortraitFieldsOf(w, row, user);
        if (!fields || fields === 'later') return false;
        return this.writeHousePortraits(w, new Map([[houseId, { row, fields, was }]]));
    },

    /** An earlier portrait of the house chosen again: the research makes it hold, every device then takes it. */
    async restoreHousePortrait(houseId: HouseId, rev: string): Promise<boolean> {
        const house = this.treeHouseOf(houseId);
        // What still waits here goes first, so it is kept among the earlier ones.
        if (!DataManager.isWindowCopy()) await this.syncHousePortraits();
        const w = this.housePortraitWhere();
        const row = house && w ? this.housePortraitRow(house) : null;
        if (!house || !w || !row) return false;
        const r = await sendHousePortrait(w.base, { house: row.id ?? row.house, restore: rev });
        if (!r.ok) {
            // Gone meanwhile: the list as it is now.
            if (r.code === 'unknown-portrait' && listed) listed.said = '\0';
            settled = '';
            void this.syncHousePortraits();
            return false;
        }
        this.housePortraitEntry(w.base, r.entry);
        settled = '';
        if (DataManager.isWindowCopy()) this.housePicturesAgain();
        else await this.syncHousePortraits();
        return true;
    },
});

/** What the houses were drawn from last (housePicturesAgain). */
let drawn = '';

/** Forget everything read and waited for (tests). */
export function resetHousePortraitSync(): void {
    listed = null;
    running = null;
    again = false;
    clearTimeout(timer);
    settled = '';
    drawn = '';
    notBefore.clear();
    gone.clear();
}
