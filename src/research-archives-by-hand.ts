/**
 * Archives whose images come by hand only (spec 206 K2.5): nothing in the app
 * offers them the browser nor to try again. By the last list of archives
 * (`GET /archives`) such an archive goes out of the browser's archives, and a
 * task that waits for it loses its "Retry with the agent". A person's own
 * choice "by hand" is not one of them (the archive allows a milder way), and
 * without the list (an older research) nothing changes.
 */

import { ARCHIVES_FEATURE, archiveRefusal, keptArchives, type ArchivesList } from './research-archives.js';
import type { BrowserInfo, LiveWaiting } from './research-link.js';

const bare = (host: string): string => host.toLowerCase().replace(/^www\./, '');

function hostOf(url: string | undefined): string {
    if (!url) return '';
    try { return bare(new URL(url).hostname); } catch { return ''; }
}

/** The websites the archive itself leaves by hand only: nothing else allowed, a full ban, or it refused access. */
export function byHandHosts(list: ArchivesList | null | undefined, signed = false): Set<string> {
    const out = new Set<string>();
    for (const i of list?.items ?? []) {
        if (i.route === 'other' || (i.route === 'signed' && !signed)) continue;
        if (i.route === 'signed' || archiveRefusal(i) || !i.archiveAllows.some(r => r !== 'manual')) for (const h of i.hosts) out.add(bare(h));
    }
    return out;
}

/** The same of a research by its last list known here; one that says its features without the archives: none. */
export function byHandHostsOf(researchId: string, features?: readonly string[] | null): Set<string> {
    return features && !features.includes(ARCHIVES_FEATURE) ? new Set() : byHandHosts(keptArchives(researchId)?.list);
}

/** The websites the browser is not offered for: those by hand only, and a signed one (its permission is the signature). */
export function notOfferedHostsOf(researchId: string, features?: readonly string[] | null): Set<string> {
    return features && !features.includes(ARCHIVES_FEATURE) ? new Set() : byHandHosts(keptArchives(researchId)?.list, true);
}

/** The browser's state without those archives. */
export function browserWithoutByHand<T extends BrowserInfo | null | undefined>(info: T, hosts: ReadonlySet<string>): T {
    if (!info || hosts.size === 0 || !info.archives.some(a => hosts.has(bare(a.host)))) return info;
    return { ...info, archives: info.archives.filter(a => !hosts.has(bare(a.host))) };
}

/** The items without "Retry with the agent" at those archives; that an archive refused access stays said. */
export function waitingWithoutByHand(items: readonly LiveWaiting[], hosts: ReadonlySet<string>): LiveWaiting[] {
    if (hosts.size === 0) return [...items];
    return items.map(w => {
        if (!w.retry || w.retry.why === 'archive-refused') return w;
        const host = w.retry.host ? bare(w.retry.host) : hostOf(w.url) || hostOf(w.group?.url);
        if (!hosts.has(host)) return w;
        const { retry: _retry, ...rest } = w;
        return rest;
    });
}

/** Whether the list of archives decides anything here: archives of the browser, or a task that can be tried again. */
export function byHandMatters(s: { browser?: BrowserInfo | null; waiting: readonly LiveWaiting[] }): boolean {
    return (s.browser?.archives.length ?? 0) > 0 || s.waiting.some(w => !!w.retry && w.retry.why !== 'archive-refused');
}
