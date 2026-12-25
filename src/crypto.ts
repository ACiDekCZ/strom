/**
 * Crypto - Web Crypto API utilities for data encryption
 * Uses AES-256-GCM for authenticated encryption with PBKDF2 key derivation
 * Zero dependencies - uses native Web Crypto API
 */

// ==================== TYPES ====================

export interface EncryptedData {
    encrypted: true;
    version: number;
    salt: string;    // base64
    iv: string;      // base64
    data: string;    // base64
}

/** Encrypted bytes kept as bytes (CryptoSession.encryptBytes). */
export interface SealedBytes {
    salt: string;    // base64
    iv: string;      // base64
    data: ArrayBuffer;
}

// ==================== CONSTANTS ====================

const ENCRYPTION_VERSION = 1;
const PBKDF2_ITERATIONS = 100000;
const SALT_LENGTH = 16;  // 128 bits
const IV_LENGTH = 12;    // 96 bits for GCM
const KEY_LENGTH = 256;  // AES-256

// ==================== AVAILABILITY & ERRORS ====================

/**
 * Browsers expose `crypto.subtle` only in a secure context (https, or
 * localhost / 127.0.0.1). Over plain http on a network address it is
 * undefined, so encryption cannot work there at all.
 */
export function isCryptoAvailable(): boolean {
    const g = globalThis as { isSecureContext?: unknown; crypto?: Crypto };
    if (g.isSecureContext === false) return false;
    return !!g.crypto?.subtle;
}

/** Web Crypto is missing: the page is not in a secure context. */
export class CryptoUnavailableError extends Error {
    constructor() {
        super('Web Crypto is not available (insecure context)');
        this.name = 'CryptoUnavailableError';
    }
}

/** AES-GCM refused the data: the key (password) does not match. */
export class WrongPasswordError extends Error {
    constructor() {
        super('Decryption failed - incorrect password');
        this.name = 'WrongPasswordError';
    }
}

/** Why an encryption or decryption step failed. */
export type CryptoFailure = 'wrong-password' | 'unavailable' | 'error';

/**
 * Sort a thrown error: an incorrect password only when AES-GCM itself
 * refused the data (WrongPasswordError), missing Web Crypto as
 * 'unavailable', anything else (corrupt data, storage, a bug) as 'error'.
 */
export function classifyCryptoError(err: unknown): CryptoFailure {
    if (err instanceof WrongPasswordError) return 'wrong-password';
    if (err instanceof CryptoUnavailableError || !isCryptoAvailable()) return 'unavailable';
    return 'error';
}

/** The SubtleCrypto interface, or CryptoUnavailableError outside a secure context. */
function subtle(): SubtleCrypto {
    if (!isCryptoAvailable()) throw new CryptoUnavailableError();
    return crypto.subtle;
}

/**
 * Run an AES-GCM decrypt: an OperationError (authentication failed) means
 * the password is wrong; any other error passes through unchanged.
 */
async function decryptOrWrongPassword(run: () => Promise<ArrayBuffer>): Promise<ArrayBuffer> {
    try {
        return await run();
    } catch (err) {
        if ((err as { name?: unknown } | null)?.name === 'OperationError') throw new WrongPasswordError();
        throw err;
    }
}

// ==================== HELPERS ====================

/**
 * Convert ArrayBuffer to base64 string
 */
function bufferToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
}

/**
 * Convert base64 string to ArrayBuffer
 */
function base64ToBuffer(base64: string): ArrayBuffer {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
}

/**
 * Generate random bytes
 */
function generateRandomBytes(length: number): Uint8Array {
    return crypto.getRandomValues(new Uint8Array(length));
}

/**
 * Derive encryption key from password using PBKDF2
 */
async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
    // Import password as key material
    const passwordKey = await subtle().importKey(
        'raw',
        new TextEncoder().encode(password),
        'PBKDF2',
        false,
        ['deriveKey']
    );

    // Derive AES key
    return subtle().deriveKey(
        {
            name: 'PBKDF2',
            salt: salt as BufferSource,
            iterations: PBKDF2_ITERATIONS,
            hash: 'SHA-256'
        },
        passwordKey,
        {
            name: 'AES-GCM',
            length: KEY_LENGTH
        },
        false,
        ['encrypt', 'decrypt']
    );
}

// ==================== TYPE GUARDS ====================

/**
 * Check if an object is encrypted data
 */
export function isEncrypted(obj: unknown): obj is EncryptedData {
    if (!obj || typeof obj !== 'object') return false;
    const data = obj as Record<string, unknown>;
    return data.encrypted === true &&
           typeof data.version === 'number' &&
           typeof data.salt === 'string' &&
           typeof data.iv === 'string' &&
           typeof data.data === 'string';
}

// ==================== ENCRYPTION/DECRYPTION ====================

/**
 * Encrypt data with password
 * @param data Plain text data to encrypt
 * @param password User password
 * @returns Encrypted data object
 */
export async function encrypt(data: string, password: string): Promise<EncryptedData> {
    // Generate random salt and IV
    const salt = generateRandomBytes(SALT_LENGTH);
    const iv = generateRandomBytes(IV_LENGTH);

    // Derive key from password
    const key = await deriveKey(password, salt);

    // Encrypt data
    const encryptedBuffer = await subtle().encrypt(
        {
            name: 'AES-GCM',
            iv: iv as BufferSource
        },
        key,
        new TextEncoder().encode(data)
    );

    return {
        encrypted: true,
        version: ENCRYPTION_VERSION,
        salt: bufferToBase64(salt.buffer as ArrayBuffer),
        iv: bufferToBase64(iv.buffer as ArrayBuffer),
        data: bufferToBase64(encryptedBuffer)
    };
}

/**
 * Decrypt data with password
 * @param encrypted Encrypted data object
 * @param password User password
 * @returns Decrypted plain text data
 * @throws WrongPasswordError when the password does not match,
 *         CryptoUnavailableError outside a secure context
 */
export async function decrypt(encrypted: EncryptedData, password: string): Promise<string> {
    // Decode base64 values
    const salt = new Uint8Array(base64ToBuffer(encrypted.salt));
    const iv = new Uint8Array(base64ToBuffer(encrypted.iv));
    const data = base64ToBuffer(encrypted.data);

    // Derive key from password
    const key = await deriveKey(password, salt);

    // Decrypt data
    const decryptedBuffer = await decryptOrWrongPassword(() => subtle().decrypt(
        {
            name: 'AES-GCM',
            iv
        },
        key,
        data
    ));

    return new TextDecoder().decode(decryptedBuffer);
}

// ==================== SESSION MANAGEMENT ====================

/**
 * CryptoSession - Manages encryption key in memory for session
 * Key is derived once and kept in memory until lock() is called
 * On page refresh, password prompt appears again (secure)
 */
class CryptoSessionClass {
    private derivedKey: CryptoKey | null = null;
    private currentSalt: Uint8Array | null = null;

    /**
     * Check if session is unlocked
     */
    isUnlocked(): boolean {
        return this.derivedKey !== null;
    }

    /**
     * Unlock session with password
     * Derives and stores key for future encrypt/decrypt operations
     * @param password User password
     * @param salt Optional existing salt (for decrypting existing data)
     */
    async unlock(password: string, salt?: Uint8Array): Promise<void> {
        // Use provided salt or generate new one
        this.currentSalt = salt || generateRandomBytes(SALT_LENGTH);
        this.derivedKey = await deriveKey(password, this.currentSalt);
    }

    /**
     * Lock session - clear key from memory
     */
    lock(): void {
        this.derivedKey = null;
        this.currentSalt = null;
    }

    /**
     * Encrypt data using session key
     * @param data Plain text data to encrypt
     * @returns Encrypted data object
     * @throws Error if session is locked
     */
    async encrypt(data: string): Promise<EncryptedData> {
        if (!this.derivedKey || !this.currentSalt) {
            throw new Error('Session is locked - unlock first');
        }

        const iv = generateRandomBytes(IV_LENGTH);

        const encryptedBuffer = await subtle().encrypt(
            {
                name: 'AES-GCM',
                iv: iv as BufferSource
            },
            this.derivedKey,
            new TextEncoder().encode(data)
        );

        return {
            encrypted: true,
            version: ENCRYPTION_VERSION,
            salt: bufferToBase64(this.currentSalt.buffer as ArrayBuffer),
            iv: bufferToBase64(iv.buffer as ArrayBuffer),
            data: bufferToBase64(encryptedBuffer)
        };
    }

    /**
     * Decrypt data using session key
     * @param encrypted Encrypted data object
     * @returns Decrypted plain text data
     * @throws Error if session is locked or decryption fails
     */
    async decrypt(encrypted: EncryptedData): Promise<string> {
        if (!this.derivedKey) {
            throw new Error('Session is locked - unlock first');
        }

        const iv = new Uint8Array(base64ToBuffer(encrypted.iv));
        const data = base64ToBuffer(encrypted.data);

        const key = this.derivedKey;
        const decryptedBuffer = await decryptOrWrongPassword(() => subtle().decrypt(
            {
                name: 'AES-GCM',
                iv
            },
            key,
            data
        ));

        return new TextDecoder().decode(decryptedBuffer);
    }

    /**
     * encrypt of bytes, kept as bytes (a compressed record, packed-text.ts:
     * no base64 around them). The same key, IV length and salt as `encrypt`.
     * @throws Error if session is locked
     */
    async encryptBytes(bytes: Uint8Array): Promise<SealedBytes> {
        if (!this.derivedKey || !this.currentSalt) {
            throw new Error('Session is locked - unlock first');
        }
        const salt = bufferToBase64(this.currentSalt.slice().buffer as ArrayBuffer);
        const iv = generateRandomBytes(IV_LENGTH);
        const data = await subtle().encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, this.derivedKey, bytes as BufferSource);
        return { salt, iv: bufferToBase64(iv.buffer as ArrayBuffer), data };
    }

    /** The bytes encryptBytes sealed; WrongPasswordError when the key is another one. */
    async decryptBytes(sealed: SealedBytes): Promise<Uint8Array> {
        if (!this.derivedKey) {
            throw new Error('Session is locked - unlock first');
        }
        const key = this.derivedKey;
        const iv = new Uint8Array(base64ToBuffer(sealed.iv));
        return new Uint8Array(await decryptOrWrongPassword(() => subtle().decrypt({ name: 'AES-GCM', iv }, key, sealed.data)));
    }

    /**
     * Try to decrypt with provided password
     * Returns true if successful, false otherwise
     * Used for password validation
     */
    async tryDecrypt(encrypted: EncryptedData, password: string): Promise<boolean> {
        try {
            await decrypt(encrypted, password);
            return true;
        } catch {
            return false;
        }
    }

    /**
     * A secret, stable-per-key value for keyed content ids (backup image pool):
     * the AES-GCM encryption of a constant under a fixed IV. Reusing the IV
     * with the same plaintext reveals nothing new, and without the key the
     * value — and so which content two ids stand for — cannot be derived.
     */
    async contentPepper(): Promise<Uint8Array> {
        if (!this.derivedKey) {
            throw new Error('Session is locked - unlock first');
        }
        const out = await subtle().encrypt(
            { name: 'AES-GCM', iv: new Uint8Array(IV_LENGTH) as BufferSource },
            this.derivedKey,
            new TextEncoder().encode('strom-content-id')
        );
        return new Uint8Array(out);
    }

    /**
     * Get current salt (for consistent encryption across all trees)
     */
    getSalt(): Uint8Array | null {
        return this.currentSalt;
    }

    /**
     * The session's key as an opaque token (null: locked): records encrypted
     * under another token (another password, another unlock) are encrypted
     * again on their next write (a tree stored in parts, spec 160 U3a).
     */
    keyToken(): object | null {
        return this.derivedKey;
    }
}

// Export singleton instance
export const CryptoSession = new CryptoSessionClass();
