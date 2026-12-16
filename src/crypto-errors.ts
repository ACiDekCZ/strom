/**
 * Texts for failed encryption steps. Only an AES-GCM authentication failure
 * is an incorrect password; missing Web Crypto (an insecure address, e.g.
 * plain http on a network IP) and any other error say what really happened.
 */

import { strings } from './strings.js';
import { classifyCryptoError, isCryptoAvailable, CryptoFailure } from './crypto.js';

/** The message for a failure; `op` picks the generic text for other errors. */
export function cryptoFailureText(failure: CryptoFailure, op: 'decrypt' | 'encrypt' = 'decrypt'): string {
    const e = strings.encryption;
    if (failure === 'wrong-password') return e.wrongPassword;
    if (failure === 'unavailable') return e.insecureContext;
    return op === 'encrypt' ? e.encryptionFailed : e.decryptionFailed;
}

/** The message for a thrown error (see `classifyCryptoError`). */
export function cryptoErrorText(err: unknown, op: 'decrypt' | 'encrypt' = 'decrypt'): string {
    if (classifyCryptoError(err) === 'error') console.error('Encryption step failed', err);
    return cryptoFailureText(classifyCryptoError(err), op);
}

/**
 * Prepare a password dialog's error line when it opens: outside a secure
 * context it says right away that encryption cannot work at this address,
 * otherwise it is emptied and hidden. True when encryption is available.
 */
export function resetPasswordError(error: HTMLElement | null): boolean {
    const available = isCryptoAvailable();
    if (error) {
        clearPasswordFieldErrors(error);
        error.removeAttribute('role');
        error.textContent = available ? '' : strings.encryption.insecureContext;
        error.style.display = available ? 'none' : 'block';
    }
    return available;
}

/** Show the insecure-address notice in a dialog's error line. False when encryption is unavailable. */
export function requireCrypto(error: HTMLElement | null): boolean {
    if (isCryptoAvailable()) return true;
    showPasswordError(error, strings.encryption.insecureContext);
    return false;
}

/** The `input` listener of each field marked invalid (one per field, replaced by the next error). */
const fixWatchers = new WeakMap<HTMLElement, () => void>();

function unmarkField(field: HTMLElement, errorId: string): void {
    field.removeAttribute('aria-invalid');
    const rest = (field.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(t => t && t !== errorId);
    if (rest.length) field.setAttribute('aria-describedby', rest.join(' '));
    else field.removeAttribute('aria-describedby');
    const watcher = fixWatchers.get(field);
    if (watcher) field.removeEventListener('input', watcher);
    fixWatchers.delete(field);
}

/** The fields an error line described made valid again (the dialog opened anew, another error shown). */
export function clearPasswordFieldErrors(error: HTMLElement): void {
    if (!error.id || typeof error.closest !== 'function') return;
    // Its whole tree, also when the dialog part holding it is detached (the export's password block).
    let root: HTMLElement = error;
    while (root.parentElement) root = root.parentElement;
    for (const field of Array.from(root.querySelectorAll<HTMLElement>('[aria-invalid="true"], [aria-describedby]'))) {
        if ((field.getAttribute('aria-describedby') ?? '').split(/\s+/).includes(error.id)) unmarkField(field, error.id);
    }
}

/**
 * A password dialog's error (audit of 16. 12. 2026, point 8). With `field`: the
 * field is marked invalid and described by the error line, and the focus goes
 * there; `fixed` says when a typed value no longer has the fault (default: any
 * change) and the mark goes. Said once: by the focus moving to the field (its
 * name, "invalid", the error), or, the focus already there or no field, by the
 * error line as an alert. How it looks does not change.
 */
export function showPasswordError(
    error: HTMLElement | null, text: string, field?: HTMLElement | null, fixed?: () => boolean,
): void {
    if (!error) return;
    clearPasswordFieldErrors(error);
    const moveFocus = !!field && document.activeElement !== field;
    if (moveFocus) error.removeAttribute('role');
    else error.setAttribute('role', 'alert');
    error.textContent = text;
    error.style.display = 'block';
    if (!field) return;
    field.setAttribute('aria-invalid', 'true');
    if (error.id) {
        const tokens = (field.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
        if (!tokens.includes(error.id)) field.setAttribute('aria-describedby', [...tokens, error.id].join(' '));
        const watcher = (): void => { if (!fixed || fixed()) unmarkField(field, error.id); };
        fixWatchers.set(field, watcher);
        field.addEventListener('input', watcher);
    }
    if (moveFocus) field.focus();
}
