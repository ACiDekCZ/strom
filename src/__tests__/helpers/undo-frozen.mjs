/**
 * In the tests the states to go back to are frozen to the bottom: an edit that
 * changes an object in place which a step of Undo holds too throws where it
 * happens, in any test, not only in those that look at Undo (spec 160, E3).
 * A step shares its unchanged records with the other steps, never with the open
 * tree; this stays true once a step holds the same objects as the open tree.
 *
 * The app's sources stay as they are: vitest (vitest.config.ts) and the script
 * of the windows (app-bundle.mjs) read data.ts and undo.ts with the changes
 * below. A line that is not there any more is an error, not a silent pass.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const RUNTIME = fileURLToPath(new URL('./frozen.mjs', import.meta.url)).replaceAll('\\', '/');
const IMPORT = `import { frozen as __frozen, patched as __patched, loose as __loose } from ${JSON.stringify(RUNTIME)};\n`;

/** @type {Record<string, Array<[from: string, to: string, times?: number]>>} */
const CHANGES = {
    'src/data.ts': [
        // By the line after it: whatever the state is made of (a fault of app-faults.ts too).
        ['this.pendingBase = this.currentTreeId ?', 'this.pendingBefore = __frozen(this.pendingBefore); this.pendingBase = this.currentTreeId ?'],
        ['before: cloneTreeData(this.data) };', 'before: __frozen(cloneTreeData(this.data)) };'],
        ['UndoManager.undo(cloneTreeData(this.data), ', 'UndoManager.undo(__frozen(cloneTreeData(this.data)), '],
        ['UndoManager.redo(cloneTreeData(this.data), ', 'UndoManager.redo(__frozen(cloneTreeData(this.data)), '],
        // A dialog thrown away: the kept state is the open tree again, nobody else's.
        ['this.data = s.before;', 'this.data = __loose(s.before);'],
        // The images that came go into the kept states on purpose.
        ['if (this.pendingBefore) patch(this.pendingBefore);', 'if (this.pendingBefore) this.pendingBefore = __patched(this.pendingBefore, patch);'],
        ['patch(this.editSession.before);', 'this.editSession.before = __patched(this.editSession.before, patch);'],
        ['internImages(this.pendingBefore, map);', 'if (this.pendingBefore) this.pendingBefore = __patched(this.pendingBefore, d => { internImages(d, map); });'],
        ['internImages(this.editSession.before, map);', 'this.editSession.before = __patched(this.editSession.before, d => { internImages(d, map); });'],
    ],
    'src/undo.ts': [
        ['fn(s.data);', 's.data = __patched(s.data, fn);', 2],
        // Records two states share are frozen already, the objects that hold them are new.
        ['data: sharing(step.data, near.data)', 'data: __frozen(sharing(step.data, near.data))'],
        ['fn(this.undoStack[i]!.data);', 'this.undoStack[i]!.data = __patched(this.undoStack[i]!.data, fn);'],
    ],
};

/**
 * The source of an app's module as the tests run it.
 * @param {string} code @param {string} path
 */
export function withFrozenUndo(code, path) {
    const file = path.replaceAll('\\', '/').match(/(?:^|\/)(src\/(?:data|undo)\.ts)$/)?.[1];
    if (!file) return code;
    for (const [from, to, times = 1] of CHANGES[file]) {
        const parts = code.split(from);
        if (parts.length !== times + 1) throw new Error(`undo-frozen.mjs: ${file} holds "${from}" ${parts.length - 1} times, not ${times}`);
        code = parts.join(to);
    }
    return IMPORT + code;
}

/**
 * The same for vitest; its cache of read modules knows this file's changes.
 * @param {string} [faultName] @param {(code: string, path: string) => string} [fault] a deliberate fault for the
 *   whole suite: STROM_E3_FAULT=shared-undo npx vitest run
 */
export function frozenUndoPlugin(faultName = '', fault = code => code) {
    const stamp = faultName + createHash('sha1').update(readFileSync(fileURLToPath(import.meta.url))).digest('hex');
    return {
        name: 'strom-frozen-undo',
        enforce: /** @type {const} */ ('pre'),
        /** @param {string} code @param {string} id */
        transform(code, id) {
            const path = id.split('?')[0];
            const out = withFrozenUndo(fault(code, path), path);
            return out === code ? null : { code: out, map: null };
        },
        /** @param {{ experimental_defineCacheKeyGenerator: (f: (c: { id: string }) => string | undefined) => void }} ctx */
        configureVitest(ctx) {
            ctx.experimental_defineCacheKeyGenerator(({ id }) => (faultName || /\/src\/(data|undo)\.ts$/.test(id) ? stamp : undefined));
        },
    };
}
