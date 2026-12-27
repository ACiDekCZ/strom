/**
 * The bridge's real answers about the archives (spec 206), 41 of them as a research with invented archives gave them
 * (fixtures/research-archives-bridge.json): each is read as what it is, and a device of the home network never sees a
 * milder way, a signature to give, nor a path of the computer.
 */
import { afterEach, describe, expect, it } from 'vitest';
import samples from './fixtures/research-archives-bridge.json';
import {
    archiveRoutesShown, archiveSignRowShown, archivesCommonShown, archivesOnDevice, sanitizeArchiveItem, sanitizeArchivesList, sanitizeArchivesStatus,
    type ArchiveItem, type ArchivesList,
} from '../research-archives.js';
import { archiveRevokeReply, archiveRouteReply, archiveSignCancelReply, archiveSignReply, archivesCommonReply } from '../research-archives-write.js';
import {
    DEVICE_COMPUTER_ONLY_EVENT, deviceActionOfBridgeWrite, deviceAllows, researchDeviceAllows, setResearchDeviceState, type ResearchDeviceAction,
} from '../research-link.js';
import { deviceResearchFeatures } from '../device/device-research-data.js';
import { setLanguage, strings, type Language } from '../strings.js';
import { archiveDetailHtml, archivesHeadHtml, archivesListHtml, type ArchivesView } from '../ui/archives-settings-view.js';

interface Sample { note: string; request: { method: string; path: string; from: string; body?: Record<string, unknown> }; status: number; body: unknown }
const all = Object.entries(samples as unknown as Record<string, Sample>);
const sample = (no: string): Sample => all.find(([k]) => k.startsWith(`${no}-`))![1];
const list = (no: string): ArchivesList => sanitizeArchivesList(sample(no).body)!;
const LANGS: Language[] = ['cs', 'en', 'de', 'pl'];
const RANK = ['direct', 'slow', 'browser', 'ask', 'manual'];
const text = (html: string): string => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

afterEach(() => { setLanguage('en'); setResearchDeviceState(null); });

const view = (l: ArchivesList, over: Partial<ArchivesView> = {}): ArchivesView => ({
    list: l, at: null, up: true, failed: null, lang: 'en', write: true, device: true, pc: 'Attic-Mac', ...over,
});

describe('the bridge\'s real answers', () => {
    it('each is read as what it is', () => {
        expect(all).toHaveLength(41);
        for (const [name, s] of all) {
            const { path } = s.request;
            const ok = s.status >= 200 && s.status < 300;
            if (path === 'archives' && ok) {
                const raw = (s.body as { items: { key: string; route: string }[] }).items;
                const read = sanitizeArchivesList(s.body);
                // No archive lost, no way read as another one.
                expect(read?.items.map(i => [i.key, i.route]), name).toEqual(raw.map(i => [i.key, i.route]));
            } else if (path === 'archives/route') {
                expect(archiveRouteReply(s.status, s.body).ok, name).toBe(ok);
            } else if (path === 'archives/common') {
                expect(archivesCommonReply(s.status, s.body).ok, name).toBe(ok);
            } else if (path === 'archives/revoke') {
                expect(archiveRevokeReply(s.status, s.body).ok, name).toBe(ok);
            } else if (path === 'archives/sign') {
                const read = s.request.body?.do === 'cancel' ? archiveSignCancelReply(s.status, s.body) : archiveSignReply(s.status, s.body);
                expect(read.ok, name).toBe(ok);
            }
        }
    });

    it('the status: its part, and for a device without the question of a signature', () => {
        const part = (no: string): unknown => { const b = sample(no).body as Record<string, unknown>; return b.archives ?? b; };
        expect(sanitizeArchivesStatus(part('01'))).toMatchObject({ total: 14, common: 'auto' });
        expect(sanitizeArchivesStatus(part('03'))?.sign?.state).toBe('waiting');
        expect(sanitizeArchivesStatus(part('09'))).not.toHaveProperty('sign');
    });

    it('a device is refused with the way on the computer, never with a path of it', () => {
        const milder = archiveRouteReply(403, sample('27').body);
        expect(milder).toMatchObject({ ok: false, code: 'raise', command: 'strom allow archive vesela.example --way browser' });
        expect(archivesCommonReply(403, sample('31').body)).toMatchObject({ ok: false, code: 'raise', command: 'strom config set archive.way auto' });
        expect(archiveSignReply(403, sample('18').body)).toMatchObject({ ok: false, code: 'computer' });
        const broken = archiveRouteReply(409, sample('38').body);
        expect(broken).toMatchObject({ ok: false, code: 'settings' });
        expect(JSON.stringify(broken)).not.toMatch(/\/Users|\.json/);
        const revoked = archiveRevokeReply(200, sample('34').body);
        expect(revoked.ok && revoked.item?.route).toBe('manual');
        expect(all.filter(([, s]) => s.request.from === 'device').some(([, s]) => JSON.stringify(s.body).includes('signable'))).toBe(false);
    });
});

describe('a device: only stricter', () => {
    it('no way milder than what applies, and what applies is always among them', () => {
        for (const item of list('08').items) {
            const full = archiveRoutesShown(item);
            const here = archiveRoutesShown(item, true);
            if (full.length === 0) { expect(here).toEqual([]); continue; }
            for (const r of here) {
                const as = r === 'default' ? item.defaultRoute : r;
                expect(RANK.indexOf(as), `${item.key} ${r}`).toBeGreaterThanOrEqual(RANK.indexOf(item.route));
            }
            expect(here).toContain(item.by === 'person' ? item.route : 'default');
        }
        const of = (key: string, l = list('08')): string[] => archiveRoutesShown(l.items.find(i => i.key === key)!, true);
        expect(of('lhotka')).toEqual(['default', 'slow', 'browser', 'manual']);
        expect(of('vesela.example')).toEqual(['default', 'browser', 'manual']);
        // Decided by hand where the archive allows slowly: nothing stricter, the default would be milder.
        expect(of('horni.example')).toEqual(['manual']);
        // The common choice "ask first": of an archive's own ways only by hand is stricter.
        const asking = list('30').items.find(i => i.route === 'ask')!;
        expect(archiveRoutesShown(asking, true)).toEqual(['default', 'manual']);
        // A default this version does not know: of no known strictness, so not offered.
        expect(archiveRoutesShown({ ...list('08').items.find(i => i.key === 'horni.example')!, defaultRoute: 'other' }, true)).toEqual(['manual']);
    });

    it('the common choice', () => {
        expect(archivesCommonShown('auto', true)).toEqual(['auto', 'ask', 'manual']);
        expect(archivesCommonShown('ask', true)).toEqual(['ask', 'manual']);
        expect(archivesCommonShown('manual', true)).toEqual(['manual']);
        expect(archivesCommonShown(null, true)).toEqual([]);
        expect(archivesCommonShown('manual')).toEqual(['auto', 'ask', 'manual']);
        const html = archivesListHtml(view({ ...list('08'), common: 'manual' }), '');
        expect(html).not.toContain('data-common');
        expect(text(html)).toContain(`${strings.treeSettings.archives.commonTitle} ${strings.treeSettings.archives.commonManual} ${strings.treeSettings.archives.deviceMilder}`);
        expect(archivesListHtml(view(list('08')), '')).not.toContain(strings.treeSettings.archives.deviceMilder);
    });

    it.each(LANGS)('%s: "otherwise on the computer" only where the archive allows a milder way; no "this computer"', (lang) => {
        setLanguage(lang);
        const t = strings.treeSettings.archives;
        const v = view(list('08'), { lang });
        const said = v.list!.items.filter(i => archiveDetailHtml(i, v).includes(t.deviceMilder)).map(i => i.key);
        expect(said).toEqual(['horni.example']);
        const pages = [archivesHeadHtml(null, v), archivesListHtml(v, ''), ...v.list!.items.map(i => archiveDetailHtml(i, v))];
        for (const p of pages) expect(text(p)).not.toMatch(/tomto počítači|this computer|diesem Computer|tym komputerze/);
        expect(text(pages[0])).toContain(t.where('Attic-Mac'));
        // The name not known: "the computer with the research".
        const nameless = archivesHeadHtml(null, { device: true, pc: '' });
        expect(text(nameless)).toContain(t.whereResearch);
        expect(text(archivesHeadHtml(null))).toContain(t.winSub);
    });

    it('a signed archive is seen as signed and can be taken back; nothing can be signed', () => {
        const v = view(list('08'), { signable: new Set(list('06').items.filter(i => i.signable).map(i => i.key)) });
        const signed = v.list!.items.find(i => i.route === 'signed')!;
        expect(archiveDetailHtml(signed, v)).toContain('id="archives-revoke"');
        expect(archiveDetailHtml(signed, v)).toMatch(/Signed on [^<]* on the computer Attic-Mac/);
        expect(archiveDetailHtml(signed, { ...v, revoke: false })).not.toContain('id="archives-revoke"');
        for (const i of list('06').items) {
            expect(archiveDetailHtml(i, v)).not.toContain('archives-own-risk');
            expect(archiveSignRowShown(i, { signable: true, up: true, device: true })).toBe(false);
        }
    });

    it('the page of the terms signed for is a link on a device too', () => {
        const raw = (sample('08').body as { items: Record<string, unknown>[] }).items.find(i => i.route === 'signed') as Record<string, unknown>;
        const item = sanitizeArchiveItem({
            ...raw, signed: { ...raw.signed as object, quoteAtSign: 'Words of that day.', sourceAtSign: 'https://podepsana.example/terms-2026' },
        }) as ArchiveItem;
        expect(archiveDetailHtml(item, view(list('08')))).toContain('href="https://podepsana.example/terms-2026"');
    });
});

describe('what a device may do', () => {
    const OWN: ResearchDeviceAction[] = ['archives-read', 'archives-route', 'archives-common', 'archives-revoke'];

    it('all of it only with archives.device, asking for a signature never', () => {
        for (const a of OWN) {
            expect(deviceAllows(a, [], ['archives.app']), a).toBe(false);
            expect(deviceAllows(a, [], ['archives.app', 'archives.device']), a).toBe(true);
        }
        expect(deviceAllows('archives-sign', ['archives.sign'], ['archives.app', 'archives.device', 'archives.sign'])).toBe(false);
        // The computer with the research is no device.
        expect(researchDeviceAllows('archives-sign')).toBe(true);
        setResearchDeviceState({ origin: 'https://pc.example', trees: [], computer: 'Attic-Mac', actions: [], features: ['archives.app', 'archives.device'] });
        expect(researchDeviceAllows('archives-route')).toBe(true);
        expect(researchDeviceAllows('archives-sign')).toBe(false);
        expect(DEVICE_COMPUTER_ONLY_EVENT).toBeTruthy();
    });

    it('each write is its own action', () => {
        expect(['route', 'common', 'revoke', 'sign'].map(w => deviceActionOfBridgeWrite('POST', `archives/${w}`)))
            .toEqual(['archives-route', 'archives-common', 'archives-revoke', 'archives-sign']);
        expect(deviceActionOfBridgeWrite('GET', 'archives')).toBeNull();
    });

    it('an older gateway says they are the computer\'s, an older research says nothing', () => {
        expect(archivesOnDevice(['archives.app', 'archives.device'])).toBe('here');
        expect(archivesOnDevice(['archives.app'])).toBe('computer');
        expect(archivesOnDevice(['archives.device'])).toBeNull();
        expect(archivesOnDevice(undefined)).toBeNull();
        expect(deviceResearchFeatures(['glance', 'archives.app', 'archives.device']).archives).toBe('here');
        expect(deviceResearchFeatures(['glance'])).not.toHaveProperty('archives');
    });
});
