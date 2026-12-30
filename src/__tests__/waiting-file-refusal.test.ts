/** Why the research does not take a file of a waiting task, said whole with the file's name (spec 157 N1, N2). */
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../strings.js';
import { fileRefusalOf, fileRefusalWhy, fileRefusedText } from '../waiting-file-refusal.js';
import { waitingFileReply } from '../research-waiting-write.js';

afterEach(() => setLanguage('en'));

describe('a file refused for good', () => {
    it('a reason of the research is kept and said, one that may pass is none', () => {
        const cut = waitingFileReply(422, { code: 'media.cut-short', params: { kind: 'JPEG' } }, null);
        expect(cut).toMatchObject({ ok: false, code: 'file-refused' });
        expect(fileRefusalOf(cut as never)).toMatchObject({ code: 'file-refused', media: { code: 'media.cut-short' } });
        for (const code of ['network', 'busy', 'locked', 'full', 'held', 'failed', 'none'] as const) expect(fileRefusalOf({ code })).toBeNull();
    });

    it('the image number missing has its own sentence in every language, with the numbers waited for', () => {
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            setLanguage(lang);
            const text = fileRefusedText('foto.jpg', { code: 'image-unknown', missing: [31, 32] });
            expect(text).toMatch(/^foto\.jpg: .*31\.jpg.*31.*32\.$/);
            expect(fileRefusalWhy({ code: 'image-unknown' })).not.toMatch(/undefined|\.jpg/);
        }
    });

    it('each refusal is one whole sentence', () => {
        for (const code of ['file-refused', 'too-large', 'type', 'pdf', 'no-file', 'image-exists', 'image-unwanted', 'image-same'] as const) {
            expect(fileRefusalWhy({ code })).toMatch(/^\S.*[.!?]$/);
        }
    });
});
