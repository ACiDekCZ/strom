/**
 * A house's automatic portrait and the research's picture of a house (spec 145 T14 §3, §7, §9; D1–D4): when the
 * app cuts a portrait from the stored picture, `summary.picture` and the look's pictures as the research sends them,
 * the little house of the Houses list, and `POST /houses/picture` with its refusals.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { autoPortraitNeed, autoPortraitSource, housePictureRefusal, houseShownWithPicture } from '../house-portrait-auto.js';
import {
    clearHouseCaches, houseCache, houseLookLamp, housePicture, housePictureReply, requestHousePicture, sanitizeHouseResearch, sanitizeHouseRow,
} from '../house-bridge.js';
import { remoteThumbAddr } from '../image-ref.js';
import { HOUSE_FEATURES } from '../research-link.js';
import { setLanguage, strings } from '../strings.js';
import type { HouseUserData } from '../types.js';

const SHA = 'a'.repeat(64);
const SHA2 = 'b'.repeat(64);
const JPEG = 'data:image/jpeg;base64,/9j/4AAQ';
const REGION = { x: 0.1, y: 0.1, w: 0.6, h: 0.6 };
const PICTURE = { file: 'I0007', sha: SHA, at: '2027-03-02T10:00:00Z' };
const auto = (sha = SHA): HouseUserData => ({ portrait: JPEG, portraitSource: { by: 'auto', from: { kind: 'research', file: 'I0007', sha }, region: REGION } });
const BASE = 'http://127.0.0.1:4711/t0k3n';
const HEAD = '42e1c19b019afbcc0c2028b2967c0885883e60b3';
const PARENT = '8504262900d7b214dd09b7462c9100002e585917';
const F = ['house', 'house.picture', 'house.takePicture'];
const ROW = {
    id: 'A0001', key: 'bělokamen|16', place: { key: 'bělokamen', id: 'L0001', name: 'Bělokamen' }, house: '16', persons: 2, state: 'done',
    summary: { events: 1, holders: 0, residents: 0, unknown: 0, materials: 1, passed: 0, lookImage: true, picture: PICTURE },
};

beforeAll(() => setLanguage('en'));

describe('autoPortraitNeed (D1–D4)', () => {
    it('D1: only from a stored picture of the house', () => {
        expect(autoPortraitNeed(undefined, { picture: PICTURE })).toBe(true);
        expect(autoPortraitNeed({ name: 'U Fíšků' }, { picture: PICTURE })).toBe(true);
        expect(autoPortraitNeed(undefined, {})).toBe(false);
        expect(autoPortraitNeed(undefined, null)).toBe(false);
    });

    it('D2: nothing where the tree cannot change', () => {
        expect(autoPortraitNeed(undefined, { picture: PICTURE }, false)).toBe(false);
    });

    it('D3: an automatic portrait follows another stored picture; the same one or one chosen by a person never', () => {
        expect(autoPortraitNeed(auto(SHA2), { picture: PICTURE })).toBe(true);
        expect(autoPortraitNeed(auto(SHA), { picture: PICTURE })).toBe(false);
        const user: HouseUserData = { portrait: JPEG, portraitSource: { by: 'user', from: { kind: 'research', file: 'I0003', sha: SHA2 }, region: REGION } };
        expect(autoPortraitNeed(user, { picture: PICTURE })).toBe(false);
        expect(autoPortraitNeed({ portrait: JPEG }, { picture: PICTURE })).toBe(false);
        expect(autoPortraitNeed({ ...auto(), portraitSource: { by: 'auto', from: { kind: 'web', url: 'https://example.org/a.jpg' }, region: REGION } },
            { picture: PICTURE })).toBe(true);
    });

    it('D4: a portrait removed by hand does not come back', () => {
        expect(autoPortraitNeed({ portraitOff: true }, { picture: PICTURE })).toBe(false);
        expect(autoPortraitNeed({ ...auto(SHA2), portraitOff: true }, { picture: PICTURE })).toBe(false);
    });
});

describe('the research\'s picture shown until the house has a portrait (T38)', () => {
    it('a house without a portrait shows it, with the rest of what the tree says; the tree\'s record stays as it was', () => {
        const user: HouseUserData = { name: 'U Fíšků' };
        const shown = houseShownWithPicture(user, PICTURE)!;
        expect(shown).toMatchObject({ name: 'U Fíšků', portrait: remoteThumbAddr(SHA), portraitSource: { by: 'auto', from: { kind: 'research', file: 'I0007', sha: SHA } } });
        expect(user).toEqual({ name: 'U Fíšků' });
        expect(houseShownWithPicture(undefined, PICTURE)?.portrait).toBe(remoteThumbAddr(SHA));
    });

    it('a portrait of the tree goes first, one removed by hand stays away, no picture changes nothing', () => {
        for (const user of [auto(SHA2), { portraitOff: true } as HouseUserData]) expect(houseShownWithPicture(user, PICTURE)).toBe(user);
        expect(houseShownWithPicture(undefined, null)).toBeUndefined();
    });

    it('its source is the automatic portrait\'s: author, licence and link once read, no licence of a private one, a view from the map', () => {
        const image = { url: 'https://example.org/a', credit: 'Archiv', license: 'CC BY 4.0', house: true } as never;
        expect(autoPortraitSource(PICTURE, image)).toMatchObject({ credit: 'Archiv', license: 'CC BY 4.0', source: 'https://example.org/a' });
        const priv = autoPortraitSource({ ...PICTURE, private: true, kind: 'map' }, image);
        expect(priv).toMatchObject({ private: true, view: 'map' });
        expect(priv).not.toHaveProperty('license');
    });
});

describe('the research\'s picture of a house', () => {
    it('summary.picture in a row and in the detail; read only from a research that speaks of it', () => {
        const row = sanitizeHouseRow(ROW)!;
        expect(row.summary.picture).toEqual(PICTURE);
        expect(housePicture(F, row)).toEqual(PICTURE);
        expect(housePicture(['house', 'house.lookImage'], row)).toBeUndefined();
        const detail = sanitizeHouseResearch({ ...ROW, persons: [], summary: { picture: { file: 'I0007', sha: SHA } } })!;
        expect(detail.picture).toEqual({ file: 'I0007', sha: SHA });
        expect(housePicture(F, detail)).toEqual({ file: 'I0007', sha: SHA });
        for (const bad of [{ file: 'I0007', sha: 'xyz' }, { file: '../etc', sha: SHA }, { sha: SHA }, 'I0007']) {
            expect(sanitizeHouseRow({ ...ROW, summary: { ...ROW.summary, picture: bad } })!.summary.picture).toBeUndefined();
        }
        expect(HOUSE_FEATURES).toContain('house.picture');
        expect(HOUSE_FEATURES).toContain('house.takePicture');
        expect(HOUSE_FEATURES as readonly string[]).not.toContain('house.ownPicture');
    });

    it('the look\'s pictures: taken over, an overview, an address alone', () => {
        const detail = sanitizeHouseResearch({
            ...ROW, persons: [],
            look: {
                text: 'Zděné stavení se dvěma okny do návsi.',
                images: [
                    { file: 'I0007', sha: SHA, mime: 'image/jpeg', house: true, url: 'https://example.org/dum.jpg', credit: 'Obecní kronika', license: 'CC BY 4.0', at: '2027-03-02', taken: true },
                    { url: 'https://example.org/naves.jpg', house: false, license: 'CC0' },
                    { url: 'https://example.org/stranka', credit: 'Spolek' },
                    { file: 'I0008', sha: 'nope', mime: 'text/html', taken: true },
                    { license: 'CC0' },
                ],
            },
        })!;
        expect(detail.look!.images).toEqual([
            { file: 'I0007', sha: SHA, mime: 'image/jpeg', house: true, url: 'https://example.org/dum.jpg', credit: 'Obecní kronika', license: 'CC BY 4.0', at: '2027-03-02', taken: true },
            { url: 'https://example.org/naves.jpg', house: false, license: 'CC0' },
            { url: 'https://example.org/stranka', credit: 'Spolek' },
            { file: 'I0008' },
        ]);
    });

    it('a row\'s look whose live task takes the picture over', () => {
        const row = sanitizeHouseRow({ ...ROW, look: { status: 'known', task: { state: 'queued' }, picture: true } })!;
        expect(row.lookState).toEqual({ status: 'known', task: 'queued', picture: true });
        expect(sanitizeHouseRow({ ...ROW, look: { status: 'known', picture: true } })!.lookState).toEqual({ status: 'known' });
    });

    it('the little house: with house.picture only without a portrait in the tree; an older research by lookImage', () => {
        const row = sanitizeHouseRow(ROW)!;
        expect(houseLookLamp(F, row, undefined)).toBe(true);
        expect(houseLookLamp(F, row, { portrait: JPEG })).toBe(false);
        expect(houseLookLamp(F, sanitizeHouseRow({ ...ROW, summary: { ...ROW.summary, picture: undefined } }), undefined)).toBe(false);
        expect(houseLookLamp(['house', 'house.lookImage'], row, { portrait: JPEG })).toBe(true);
        expect(houseLookLamp(['house', 'house.lookImage'], sanitizeHouseRow({ ...ROW, summary: { ...ROW.summary, lookImage: false } }), undefined)).toBe(false);
        expect(houseLookLamp(['house'], row, undefined)).toBe(false);
        expect(houseLookLamp(F, null, undefined)).toBe(false);
    });
});

describe('POST /houses/picture', () => {
    type Reply = { status: number; body: unknown };
    let replies: Reply[];
    let calls: { url: string; init?: RequestInit }[];
    beforeEach(() => {
        clearHouseCaches();
        replies = [];
        calls = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
            calls.push({ url, init });
            const r = replies.shift();
            if (!r) throw new TypeError('network');
            return new Response(JSON.stringify(r.body), { status: r.status });
        }));
    });
    afterEach(() => vi.unstubAllGlobals());

    it('puts the task on top; the house of the reply kept', async () => {
        const house = { ...ROW, persons: [], rev: 'f247ecdcdd1b5980' };
        replies.push({ status: 200, body: { house, task: 'T0077', made: true, head: HEAD, parent: PARENT } });
        const r = await requestHousePicture(BASE, 'bělokamen|16', F);
        expect(calls[0]!.url.startsWith(`${BASE}/houses/picture`)).toBe(true);
        expect(calls[0]!.init?.method).toBe('POST');
        expect(JSON.parse(calls[0]!.init!.body as string)).toEqual({ house: 'bělokamen|16' });
        expect(r).toMatchObject({ ok: true, task: 'T0077', made: true, head: HEAD, parent: PARENT });
        expect(houseCache(BASE).get('A0001')?.picture).toEqual(PICTURE);
        replies.push({ status: 200, body: { house, task: 'T0077', made: false, head: HEAD, parent: PARENT } });
        expect(await requestHousePicture(BASE, 'A0001', F)).toMatchObject({ ok: true, made: false });
    });

    it('asks nothing without house.takePicture or with a wrong house', async () => {
        expect(await requestHousePicture(BASE, 'bělokamen|16', ['house', 'house.picture'])).toMatchObject({ ok: false, code: 'invalid' });
        expect(await requestHousePicture(BASE, 'bad house', F)).toMatchObject({ ok: false, code: 'invalid' });
        expect(calls).toHaveLength(0);
    });

    it('maps the refusals and says the research\'s two of its own', async () => {
        const none = housePictureReply(400, { error: 'house.body', code: 'house.body', reasonCode: 'house.picture.none' }, F);
        const has = housePictureReply(400, { error: 'house.body', code: 'house.body', reasonCode: 'house.picture.has' }, F);
        expect(none).toMatchObject({ ok: false, code: 'picture-none' });
        expect(has).toMatchObject({ ok: false, code: 'picture-has' });
        expect(housePictureRefusal('picture-none')).toBe(strings.houses.portrait.errNone);
        expect(housePictureRefusal('picture-has')).toBe(strings.houses.portrait.errHas);
        expect(housePictureRefusal('busy')).toBeNull();
        expect(housePictureReply(400, { error: 'house.body', code: 'house.body' }, F)).toMatchObject({ code: 'invalid' });
        expect(housePictureReply(404, { error: 'house.unknown', code: 'house.unknown' }, F)).toMatchObject({ code: 'unknown-house' });
        expect(housePictureReply(409, { error: 'house.archive', code: 'house.archive' }, F)).toMatchObject({ code: 'archive' });
        expect(housePictureReply(503, { error: 'research.busy', code: 'research.busy' }, F)).toMatchObject({ code: 'busy' });
        expect(await requestHousePicture(BASE, 'bělokamen|16', F)).toMatchObject({ ok: false, code: 'network' });
    });
});

describe('the texts of a house\'s portrait', () => {
    it('every language has every key, the same kind', async () => {
        const keys = Object.keys(strings.houses.portrait);
        expect(keys).toContain('take');
        for (const lang of ['cs', 'de', 'pl'] as const) {
            setLanguage(lang);
            expect(Object.keys(strings.houses.portrait)).toEqual(keys);
            expect(strings.houses.portrait.autoLog('Bělokamen čp. 16')).toContain('Bělokamen čp. 16');
            expect(strings.houses.portrait.researchDown(3)).toContain('3');
        }
        setLanguage('en');
        expect(strings.houses.portrait.source('example.org')).toBe('Source: example.org ↗');
    });
});
