/**
 * Which pictures a house's portrait can be cut from (spec 145 T14 §2): the
 * picker's two groups — the house's pictures from the research (the ones it
 * took over and keeps as its files, and the look's web addresses the app can
 * load) and the house's materials (pictures the research lists at the house)
 * — without a picture twice (by its hash), an overview of the town never
 * (`house: false`), a web page never (D5). A picture that needs the bridge
 * while it does not run is counted, not shown. When nothing can be loaded and
 * the research can take the house's picture over, the picker offers that (D5).
 *
 * No DOM, no bridge: the picker (src/ui/portrait-picker-ui.ts) hands in what
 * the research said and what its materials list holds.
 */

import type { PortraitChoice } from './house-portrait-sync.js';
import { remoteThumbAddr } from './image-ref.js';
import type { HouseLookImage } from './house-bridge.js';
import type { HousePortraitSource } from './types.js';
import { pictureSrc } from './house-page.js';
import { strings } from './strings.js';

/** A picture file of the research the house's materials list (the materials' `/material` list, `houses` naming the house). */
export interface HousePortraitMaterialFile {
    /** The research's file (I…). */
    id: string;
    sha: string;
    mime: string;
    name: string;
    title?: string;
    /** When it was attached (ISO). */
    at?: string;
    bytes?: number;
}

/** One picture the house's picker offers. */
export interface HousePortraitCandidate {
    /** `r:<sha>` a file the research keeps, `w:<url>` a web address, `m:<sha>` a material of the house. */
    key: string;
    group: 'research' | 'materials' | 'earlier';
    title: string;
    /** "author · licence" (the research's pictures) or "attached {date}" (materials); '' none. */
    sub: string;
    /** A web picture shown at once (its loadable address), else null (its preview by `sha` over the bridge). */
    image: string | null;
    sha?: string;
    mime?: string;
    name?: string;
    bytes?: number;
    /** The picture comes over the bridge (a file of the research). */
    bridge: boolean;
    /** The house's portrait is cut from this picture now (the Portrait tag). */
    isSource: boolean;
    /** Where the portrait would come from (HousePortraitSource.from). */
    from: HousePortraitSource['from'];
    credit?: string;
    license?: string;
    /** The picture's original page (the Source link). */
    source?: string;
    /** An earlier portrait of the house (spec 145 T38): its rev, chosen again by it. */
    restore?: string;
}

export interface HousePortraitCandidatesInput {
    /**
     * The research's pictures are offered at all: false without a research (on a device they come through its
     * gateway, spec 157 K3.4) — then only "From this device…".
     */
    offered: boolean;
    /** The house's look as the research has it (`look.images`). */
    images: readonly HouseLookImage[];
    /** The research's picture files that are the house's materials. */
    files: readonly HousePortraitMaterialFile[];
    /** The bridge runs (the research's files can come). */
    bridgeUp: boolean;
    /** Where today's portrait was cut from. */
    source?: HousePortraitSource;
    /** The research can take the house's picture over now (`house.takePicture`, the tree editable, no picture stored). */
    canTake: boolean;
    /** A research file's title, when its materials list knows it. */
    titleOf?: (sha: string) => string | undefined;
    /** The date of an attached material as shown. */
    formatDate: (iso: string) => string;
    /** The house's earlier portraits the research keeps (spec 145 T38), the newest first. */
    earlier?: readonly PortraitChoice[];
}

export interface HousePortraitCandidates {
    research: HousePortraitCandidate[];
    materials: HousePortraitCandidate[];
    earlier: HousePortraitCandidate[];
    /** Pictures of the research left out while its bridge does not run. */
    researchOnly: number;
    /** D5: nothing of the look can be loaded, an address is there and the research can take it over. */
    take: boolean;
}

/** The host of an address without "www." (the address itself when it is none). */
export function pictureHost(url: string): string {
    try { return new URL(url).host.replace(/^www\./, ''); } catch { return url; }
}

const SHA = /^[0-9a-f]{64}$/i;

/** "author · licence" of a picture ('' when neither is known). */
function creditLine(img: Pick<HouseLookImage, 'credit' | 'license'>): string {
    return [img.credit?.trim(), img.license?.trim()].filter(Boolean).join(' · ');
}

function sameSource(src: HousePortraitSource | undefined, c: Pick<HousePortraitCandidate, 'sha' | 'from'>): boolean {
    if (!src) return false;
    const f = src.from;
    if (f.kind === 'research') return !!c.sha && f.sha.toLowerCase() === c.sha.toLowerCase();
    if (f.kind === 'web') return c.from.kind === 'web' && c.from.url === f.url;
    return false;
}

/** The pictures a house's portrait can be cut from, in the picker's two groups (see the file's comment). */
export function housePortraitCandidates(input: HousePortraitCandidatesInput): HousePortraitCandidates {
    const none: HousePortraitCandidates = { research: [], materials: [], earlier: [], researchOnly: 0, take: false };
    if (!input.offered) return none;
    const P = strings.houses.portrait;
    const research: HousePortraitCandidate[] = [];
    const materials: HousePortraitCandidate[] = [];
    let researchOnly = 0;
    const shas = new Set<string>();
    const urls = new Set<string>();
    const looks = input.images.filter(img => img.house !== false);
    // The research's own files first: an address it took over is not offered once more as the address.
    for (const img of looks) {
        if (!img.file || !img.sha || !SHA.test(img.sha)) continue;
        const sha = img.sha.toLowerCase();
        if (shas.has(sha)) continue;
        shas.add(sha);
        if (img.url) urls.add(img.url);
        if (!input.bridgeUp) { researchOnly++; continue; }
        const c: HousePortraitCandidate = {
            key: `r:${sha}`, group: 'research',
            title: input.titleOf?.(sha) || (img.url ? pictureHost(img.url) : P.housePhoto),
            sub: creditLine(img), image: null, sha, mime: img.mime, bridge: true, isSource: false,
            from: { kind: 'research', file: img.file, sha },
            ...(img.credit ? { credit: img.credit } : {}), ...(img.license ? { license: img.license } : {}),
            ...(img.url ? { source: img.url } : {}),
        };
        c.isSource = sameSource(input.source, c);
        research.push(c);
    }
    let unloadable = false;
    for (const img of looks) {
        if (img.file || !img.url || urls.has(img.url)) continue;
        const src = pictureSrc(img.url);
        if (!src) { unloadable = true; continue; }
        urls.add(img.url);
        const c: HousePortraitCandidate = {
            key: `w:${img.url}`, group: 'research', title: pictureHost(img.url), sub: creditLine(img), image: src,
            bridge: false, isSource: false, from: { kind: 'web', url: img.url },
            ...(img.credit ? { credit: img.credit } : {}), ...(img.license ? { license: img.license } : {}), source: img.url,
        };
        c.isSource = sameSource(input.source, c);
        research.push(c);
    }
    // The house's materials, newest first, without a picture the first group has (the same hash).
    const files = input.files
        .filter(f => f.mime.startsWith('image/') && SHA.test(f.sha))
        .map((f, index) => ({ f, index, at: f.at ? Date.parse(f.at) : NaN }))
        .sort((a, b) => (Number.isNaN(a.at) ? 1 : 0) - (Number.isNaN(b.at) ? 1 : 0) || (b.at || 0) - (a.at || 0) || a.index - b.index);
    for (const { f } of files) {
        const sha = f.sha.toLowerCase();
        if (shas.has(sha)) continue;
        shas.add(sha);
        if (!input.bridgeUp) { researchOnly++; continue; }
        const c: HousePortraitCandidate = {
            key: `m:${sha}`, group: 'materials', title: f.title?.trim() || f.name,
            sub: f.at ? P.attached(input.formatDate(f.at)) : '', image: null, sha, mime: f.mime, name: f.name,
            ...(f.bytes ? { bytes: f.bytes } : {}), bridge: true, isSource: false, from: { kind: 'research', file: f.id, sha },
        };
        c.isSource = sameSource(input.source, c);
        materials.push(c);
    }
    const loadable = research.length > 0 || looks.some(img => img.file && img.sha);
    const earlier = (input.earlier ?? []).flatMap((e): HousePortraitCandidate[] => {
        if (!e.portrait || !e.source) return [];
        const from = e.source.from;
        return [{
            key: `earlier:${e.rev}`, group: 'earlier', restore: e.rev,
            title: e.source.credit?.trim() || (from.kind === 'web' ? pictureHost(from.url) : from.kind === 'research' ? P.housePhoto : P.ownPhoto),
            sub: e.at ? P.chosen(input.formatDate(e.at)) : '', image: remoteThumbAddr(e.portrait.sha), bridge: true, isSource: false, from,
        }];
    });
    return { research, materials, earlier, researchOnly, take: input.canTake && unloadable && !loadable };
}

/** All the picker's pictures in its order (the research's group, the materials, the earlier portraits). */
export function housePortraitShown(c: HousePortraitCandidates): HousePortraitCandidate[] {
    return [...c.research, ...c.materials, ...c.earlier];
}
