import { describe, it, expect } from 'vitest';
import { kindFromFile } from '../attachments.js';

describe('kindFromFile (spec 178 §13)', () => {
    it('a picture is a photo, a PDF a document, anything else other', () => {
        expect(kindFromFile('image/jpeg', 'wedding-1886.jpg')).toBe('photo');
        expect(kindFromFile('image/png')).toBe('photo');
        expect(kindFromFile('image/heic', 'scan.heic')).toBe('photo');
        expect(kindFromFile('application/pdf', 'baptism-1851.pdf')).toBe('document');
        expect(kindFromFile('text/plain', 'letter.txt')).toBe('other');
        expect(kindFromFile('', 'notes')).toBe('other');
    });

    it('the name speaks when the type is unknown', () => {
        expect(kindFromFile('', 'SCAN.TIFF')).toBe('photo');
        expect(kindFromFile('application/octet-stream', 'register.PDF')).toBe('document');
    });
});
