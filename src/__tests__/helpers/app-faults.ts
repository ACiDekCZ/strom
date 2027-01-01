/**
 * Deliberate faults of the storage, to prove that the storage safety net
 * (spec 160, E3) is not green by itself: with one of them each of its groups
 * must fail. Today's build only; the released version stays as it is.
 *
 *   STROM_E3_FAULT=lost-person npx vitest run src/__tests__/e3-today.test.ts
 *   scripts/e3-faults.sh   all of them over all the groups
 */
interface Fault { file: string; find: string; put: string }

const SNAPSHOT = 'const snapshot = cloneTreeDataAsJson(data);';
const TOGETHER = 'for (const w of writes) tx.objectStore(w.store).put(w.value, w.key);';

export const FAULTS: Readonly<Record<string, readonly Fault[]>> = {
    /** A person is not among those stored. */
    'lost-person': [{
        file: 'tree-manager.ts', find: SNAPSHOT,
        put: `${SNAPSHOT} { const ids = Object.keys(snapshot.persons); if (ids.length > 5) delete (snapshot.persons as any)[ids[ids.length - 1]]; }`,
    }],
    /** A link is stored twice. */
    'doubled-link': [{
        file: 'tree-manager.ts', find: SNAPSHOT,
        put: `${SNAPSHOT} { const p = Object.values(snapshot.persons).find(x => x.childIds.length > 0); if (p) p.childIds.push(p.childIds[0]); }`,
    }],
    /** A save leaves out what it should have written: a changed part, or a section of the one record. */
    'incomplete-write': [
        { file: 'tree-manager.ts', find: 'if (!all && known.hashes[k] === hash && ', put: 'if (!all && (k > 0 || known.hashes[k] === hash) && ' },
        { file: 'tree-manager.ts', find: SNAPSHOT, put: `${SNAPSHOT} if (!this.partsTrees.has(id)) delete (snapshot as any).sources;` },
    ],
    /** A save is two transactions: between them the disk holds neither the tree before nor the one after. */
    'two-transactions': [
        {
            file: 'storage.ts', find: TOGETHER,
            put: `writes.forEach((w, i) => { const t = i ? db.transaction(w.store, 'readwrite') : tx; t.objectStore(w.store).put(w.value, w.key); });`,
        },
        {
            file: 'storage.ts', find: 'tx.objectStore(store).put(value, key);',
            put: `{ const v = value as any; const cut = v?.encrypted || v?.data || v?.persons; const first = cut ? db.transaction(store, 'readwrite') : null;
                if (cut) tx.objectStore(store).put(v.persons ? { ...v, persons: {} } : v.data?.persons ? { ...v, data: { ...v.data, persons: {} } } : v, key);
                if (v?.encrypted) tx.objectStore(store).delete(key);
                (first ?? tx).objectStore(store).put(value, key); }`,
        },
    ],
    /** The disk is full and nobody is told. */
    'silent-full': [{ file: 'tree-manager.ts', find: 'if (!this.quietWrites.has(id)) dispatchSaveFailed(id, err);', put: '' }],
    /** Undo's state before an edit shares its people with the tree that is edited (a copy-on-write that does not copy). */
    'shared-undo': [{
        file: 'data.ts', find: '        this.pendingBefore = cloneTreeData(this.data);\n        this.pendingBase = ',
        put: '        this.pendingBefore = { ...cloneTreeData(this.data), persons: { ...this.data.persons } };\n        this.pendingBase = ',
    }],
    /** The cleanup of images does not ask the trees that are not open. */
    'greedy-cleanup': [{ file: 'media-pool.ts', find: '        if (unused.size === 0) break;\n', put: "        if (kind === 'trees') continue;\n" }],
    /** The check on load does not know a place of an image the pool knows, and throws a house's view from above away (as 3.43.0 did). */
    'forgotten-place': [{ file: 'validation.ts', find: 'forEachImagePlace(data, (h, key) => { ', put: "forEachImagePlace(data, (h, key) => { if (key === 'topView') return; " }],
    /** A window does not hear that another one stored the tree. */
    'deaf-window': [{ file: 'tab-sync.ts', find: 'staleTrees.add(m.treeId);', put: '' }],
};

/** The rewriting of the app's modules that puts the fault in; it throws when the code has moved away from it. */
export function faultOf(name: string): (code: string, path: string) => string {
    const fault = FAULTS[name];
    if (!fault) throw new Error(`No such fault: ${name} (${Object.keys(FAULTS).join(', ')})`);
    return (code, path) => {
        let out = code;
        for (const f of fault) {
            if (!path.endsWith(`/src/${f.file}`)) continue;
            if (out.split(f.find).length !== 2) throw new Error(`The fault ${name} does not find its place in ${f.file}`);
            out = out.replace(f.find, () => f.put);
        }
        return out;
    };
}
