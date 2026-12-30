/**
 * More questions in one reading (spec 212 K2.4–K2.6): `/status.readTogether` with its feature,
 * `POST /settings/read-together {on}` and its refusals. A fake bridge; invented data.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { READ_TOGETHER_FEATURE, sanitizeLiveStatus, sanitizeReadTogether } from '../research-link.js';
import { postBridgeReadTogether, readTogetherReply } from '../history-bridge.js';

const BASE = 'http://127.0.0.1:5998/0123456789abcdef0123456789abcdef';
const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const PARENT = '0f1e2d3c4b5a69788796a5b4c3d2e1f001234567';
const F = [READ_TOGETHER_FEATURE];

afterEach(() => vi.unstubAllGlobals());

describe('/status.readTogether', () => {
    const status = (features: string[], readTogether?: unknown) =>
        sanitizeLiveStatus({ tree: { id: 'R1' }, features, ...(readTogether !== undefined ? { readTogether } : {}) })!;
    it('is read only with its feature; missing or broken: not said', () => {
        expect(status(F, { on: false, max: 4, tried: true }).readTogether).toEqual({ on: false, tried: true });
        expect(status(F, { on: true, max: 4, tried: false }).readTogether).toEqual({ on: true, tried: false });
        expect('readTogether' in status([], { on: true, max: 4, tried: true })).toBe(false);
        expect('readTogether' in status(F)).toBe(false);
        expect('readTogether' in status(F, { on: 'on' })).toBe(false);
    });
    it('only a said false is "not tried"', () => {
        expect(sanitizeReadTogether({ on: true })).toEqual({ on: true, tried: true });
        expect(sanitizeReadTogether({ on: true, tried: 'no' })).toEqual({ on: true, tried: true });
        expect(sanitizeReadTogether(null)).toBeNull();
    });
});

describe('POST /settings/read-together', () => {
    it('sends exactly {"on": bool} and answers the setting kept with its commit', async () => {
        const f = vi.fn(async () => new Response(JSON.stringify({ readTogether: { on: true, max: 4, tried: false }, head: HEAD, parent: PARENT }), { status: 200 }));
        vi.stubGlobal('fetch', f);
        expect(await postBridgeReadTogether(BASE, true, F)).toEqual({ ok: true, readTogether: { on: true, tried: false }, head: HEAD, parent: PARENT });
        const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
        expect(url.split('?')[0]).toBe(`${BASE}/settings/read-together`);
        expect(String(init.body)).toBe('{"on":true}');
    });
    it('the refusals', () => {
        const r = (s: number, code: string) => readTogetherReply(s, { error: 'Said by the research.', code }, F);
        expect(r(400, 'settings.together.body')).toMatchObject({ ok: false, code: 'invalid' });
        expect(r(409, 'settings.together.archive')).toMatchObject({ ok: false, code: 'archive' });
        expect(r(503, 'research.busy')).toMatchObject({ ok: false, code: 'busy' });
        expect(r(507, 'disk.full')).toMatchObject({ ok: false, code: 'full' });
        expect(r(403, 'settings.together.raise')).toMatchObject({ ok: false, code: 'unknown', reason: 'Said by the research.' });
    });
});
