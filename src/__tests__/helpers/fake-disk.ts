/**
 * A browser's disk for the storage safety net (spec 160, E3): IndexedDB and
 * localStorage shared by every window opened over it, with the transactions of
 * a real one: what a transaction writes is on the disk whole at its commit, or
 * not at all. A window can die at any step, the disk can be full at any step,
 * and the disk can be copied as it stood after each commit.
 *
 * Only what the app's storage uses is here (src/storage.ts): out-of-line string
 * keys, get / getKey / getAll / getAllKeys / put / delete / clear / a cursor,
 * key ranges, versions with blocked and versionchange.
 */

type Rows = Map<string, unknown>;
interface Database { version: number; stores: Map<string, Rows> }

/** One step of a write: a request that changes the disk, or a transaction's commit. */
export interface DiskStep { kind: 'put' | 'delete' | 'clear' | 'commit' | 'local'; store: string; key?: string; page: string }
/** What happens at a step: nothing special, the window dies before it, or the disk is full. */
export type StepOutcome = 'ok' | 'crash' | 'quota';

const byKey = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export class FakeKeyRange {
    constructor(readonly lower: string, readonly upper: string, readonly lowerOpen = false, readonly upperOpen = false) {}
    static bound(lower: string, upper: string, lowerOpen = false, upperOpen = false): FakeKeyRange {
        if (lower > upper) throw new DOMException('The lower key is greater than the upper key', 'DataError');
        return new FakeKeyRange(lower, upper, lowerOpen, upperOpen);
    }
    static only(key: string): FakeKeyRange { return new FakeKeyRange(key, key); }
    includes(k: string): boolean {
        return (this.lowerOpen ? k > this.lower : k >= this.lower) && (this.upperOpen ? k < this.upper : k <= this.upper);
    }
}

export class FakeDisk {
    databases = new Map<string, Database>();
    local = new Map<string, string>();
    /** Called before each step of a write; the default lets everything pass. */
    onStep: (step: DiskStep) => StepOutcome = () => 'ok';
    /** Called after each commit and each write to localStorage. */
    onWritten: (() => void) | null = null;
    readonly connections = new Set<FakeConnection>();
    readonly transactions: FakeTransaction[] = [];
    /** Opens waiting for older connections to close. */
    waiting: Array<() => void> = [];
    readonly channels = new Set<{ name: string; deliver(data: unknown): void }>();
    readonly locks = new Map<string, Promise<unknown>>();

    /** The disk as it is now: the values are never changed in place, so the maps are enough. */
    copy(): FakeDisk {
        const d = new FakeDisk();
        for (const [name, db] of this.databases) {
            d.databases.set(name, { version: db.version, stores: new Map([...db.stores].map(([s, rows]) => [s, new Map(rows)])) });
        }
        d.local = new Map(this.local);
        return d;
    }

    rows(store: string, db = 'strom-db'): Rows {
        return this.databases.get(db)?.stores.get(store) ?? new Map();
    }

    /** Everything stored, for an exact comparison of two disks. */
    dump(stores?: readonly string[]): Record<string, unknown> {
        const out: Record<string, unknown> = {};
        for (const [name, db] of this.databases) {
            for (const [store, rows] of db.stores) {
                if (stores && !stores.includes(store)) continue;
                for (const key of [...rows.keys()].sort(byKey)) out[`${name}/${store}/${key}`] = rows.get(key);
            }
        }
        return out;
    }

    /** Start every transaction nothing earlier stands in the way of. */
    pump(): void {
        for (const tx of this.transactions) {
            if (tx.state !== 'waiting') continue;
            const before = this.transactions.slice(0, this.transactions.indexOf(tx));
            const blocked = before.some(o => o.state !== 'done' && o.db.name === tx.db.name
                && (o.mode !== 'readonly' || tx.mode !== 'readonly') && o.stores.some(s => tx.stores.includes(s)));
            if (!blocked) tx.start();
        }
    }

    finished(tx: FakeTransaction): void {
        const i = this.transactions.indexOf(tx);
        if (i >= 0) this.transactions.splice(i, 1);
        this.pump();
    }

    /** A window is gone: its connections close, its unfinished transactions never were. */
    windowGone(page: string): void {
        for (const c of [...this.connections]) if (c.page.name === page) this.connections.delete(c);
        for (const tx of this.transactions.filter(t => t.db.page.name === page)) { tx.state = 'done'; this.finished(tx); }
        const w = this.waiting; this.waiting = []; w.forEach(f => f());
    }
}

/** What a window gives its fake IndexedDB: its name, whether it still lives, and how it dies. */
export interface PageLife { name: string; dead: boolean; crash(): void }

type Handler = ((e: unknown) => void) | null;

class FakeRequest {
    result: unknown = undefined;
    error: DOMException | null = null;
    onsuccess: Handler = null;
    onerror: Handler = null;
    onupgradeneeded: Handler = null;
    onblocked: Handler = null;
}

export class FakeConnection {
    onversionchange: Handler = null;
    onclose: Handler = null;
    closed = false;
    constructor(readonly disk: FakeDisk, readonly name: string, readonly version: number, readonly page: PageLife) {}
    private get db(): Database { return this.disk.databases.get(this.name)!; }
    get objectStoreNames(): { contains(s: string): boolean } { return { contains: (s: string) => this.db.stores.has(s) }; }
    createObjectStore(name: string): void { this.db.stores.set(name, new Map()); }
    close(): void {
        this.closed = true;
        this.disk.connections.delete(this);
        const w = this.disk.waiting; this.disk.waiting = []; w.forEach(f => f());
    }
    transaction(stores: string | string[], mode: 'readonly' | 'readwrite' = 'readonly'): FakeTransaction {
        if (this.closed) throw new DOMException('The database connection is closing.', 'InvalidStateError');
        const list = typeof stores === 'string' ? [stores] : [...stores];
        for (const s of list) if (!this.db.stores.has(s)) throw new DOMException(`No object store ${s}`, 'NotFoundError');
        const tx = new FakeTransaction(this, list, mode);
        // A dead window's code may still run to here (a decryption that was on its way): it asks for nothing any more, and nobody waits for it.
        if (this.page.dead) return tx;
        this.disk.transactions.push(tx);
        // A transaction starts after the task that made it.
        setImmediate(() => this.disk.pump());
        return tx;
    }
}

export class FakeTransaction {
    state: 'waiting' | 'running' | 'done' = 'waiting';
    oncomplete: Handler = null;
    onerror: Handler = null;
    onabort: Handler = null;
    error: DOMException | null = null;
    private readonly queue: Array<{ run: () => unknown; req: FakeRequest; step?: DiskStep }> = [];
    private readonly staged = new Map<string, Rows>();
    private aborting = false;

    constructor(readonly db: FakeConnection, readonly stores: string[], readonly mode: string) {}

    private get disk(): FakeDisk { return this.db.disk; }
    private committed(store: string): Rows { return this.disk.databases.get(this.db.name)!.stores.get(store)!; }
    rows(store: string): Rows { return this.staged.get(store) ?? this.committed(store); }
    private writable(store: string): Rows {
        let r = this.staged.get(store);
        if (!r) this.staged.set(store, r = new Map(this.committed(store)));
        return r;
    }

    objectStore(store: string): Record<string, (...a: never[]) => FakeRequest> {
        if (!this.stores.includes(store)) throw new DOMException(`${store} is not in the transaction`, 'NotFoundError');
        const has = (r: unknown) => (k: string): boolean => r === undefined || r === null ? true : r instanceof FakeKeyRange ? r.includes(k) : k === String(r);
        const keys = (r: unknown): string[] => [...this.rows(store).keys()].filter(has(r)).sort(byKey);
        const read = (run: () => unknown): FakeRequest => this.add(run);
        const write = (kind: DiskStep['kind'], key: string | undefined, run: () => unknown): FakeRequest => {
            if (this.mode === 'readonly') throw new DOMException('The transaction is read-only.', 'ReadOnlyError');
            return this.add(run, { kind, store, key, page: this.db.page.name });
        };
        return {
            get: (k: string) => read(() => structuredClone(this.rows(store).get(k))),
            getKey: (k: string) => read(() => (this.rows(store).has(k) ? k : undefined)),
            getAll: (r?: unknown) => read(() => keys(r).map(k => structuredClone(this.rows(store).get(k)))),
            getAllKeys: (r?: unknown) => read(() => keys(r)),
            count: (r?: unknown) => read(() => keys(r).length),
            put: (value: unknown, key: string) => {
                // The value is taken as it is at the call, as a browser does.
                const copy = structuredClone(value);
                if (typeof key !== 'string') throw new DOMException('No key', 'DataError');
                return write('put', key, () => { this.writable(store).set(key, copy); return key; });
            },
            delete: (k: unknown) => write('delete', String(k), () => { for (const key of keys(k)) this.writable(store).delete(key); }),
            clear: () => write('clear', undefined, () => { this.writable(store).clear(); }),
            openCursor: (r?: unknown) => {
                let list: string[] | null = null;
                let at = 0;
                const req = new FakeRequest();
                const step = (): unknown => {
                    list ??= keys(r);
                    if (at >= list.length) return null;
                    const key = list[at++];
                    return { key, value: structuredClone(this.rows(store).get(key)), continue: () => { this.add(step, undefined, req); } };
                };
                return this.add(step, undefined, req);
            },
        } as unknown as Record<string, (...a: never[]) => FakeRequest>;
    }

    private add(run: () => unknown, step?: DiskStep, req = new FakeRequest()): FakeRequest {
        if (this.state === 'done' || this.aborting) throw new DOMException('The transaction has finished.', 'TransactionInactiveError');
        this.queue.push({ run, req, step });
        return req;
    }

    start(): void {
        this.state = 'running';
        setImmediate(() => this.turn());
    }

    abort(): void {
        if (this.state === 'done' || this.aborting) throw new DOMException('The transaction has finished.', 'InvalidStateError');
        this.fail(null);
    }

    private fail(error: DOMException | null, req?: FakeRequest): void {
        this.aborting = true;
        this.error = error;
        setImmediate(() => {
            if (this.db.page.dead) return;
            if (req) { req.error = error; req.onerror?.({ target: req }); if (error) this.onerror?.({ target: req }); }
            this.state = 'done';
            this.onabort?.({ target: this });
            this.disk.finished(this);
        });
    }

    private outcome(step: DiskStep): StepOutcome {
        const o = this.disk.onStep(step);
        if (o === 'crash') this.db.page.crash();
        return o;
    }

    private turn(): void {
        if (this.state !== 'running' || this.aborting || this.db.page.dead) return;
        const next = this.queue.shift();
        if (!next) { this.commit(); return; }
        if (next.step) {
            const o = this.outcome(next.step);
            if (o === 'crash') return;
            if (o === 'quota') { this.fail(new DOMException('The disk is full', 'QuotaExceededError'), next.req); return; }
        }
        next.req.result = next.run();
        next.req.onsuccess?.({ target: next.req });
        // What the callback asks for (also from a promise it settled) still belongs to the transaction.
        setImmediate(() => this.turn());
    }

    private commit(): void {
        if (this.staged.size > 0) {
            const o = this.outcome({ kind: 'commit', store: [...this.staged.keys()].join('+'), page: this.db.page.name });
            if (o === 'crash') return;
            if (o === 'quota') { this.fail(new DOMException('The disk is full', 'QuotaExceededError')); return; }
            const stores = this.disk.databases.get(this.db.name)!.stores;
            for (const [s, rows] of this.staged) stores.set(s, rows);
            this.disk.onWritten?.();
        }
        this.state = 'done';
        if (!this.db.page.dead) this.oncomplete?.({ target: this });
        this.disk.finished(this);
    }
}

/** The `indexedDB` of one window. */
export function fakeIndexedDB(disk: FakeDisk, page: PageLife): { open(name: string, version?: number): FakeRequest } {
    return {
        open(name: string, version?: number): FakeRequest {
            const req = new FakeRequest();
            const go = (): void => {
                if (page.dead) return;
                const have = disk.databases.get(name);
                const want = version ?? have?.version ?? 1;
                if (have && want < have.version) {
                    req.error = new DOMException('The requested version is less than the existing version', 'VersionError');
                    req.onerror?.({ target: req });
                    return;
                }
                if (!have || want > have.version) {
                    const others = [...disk.connections].filter(c => c.name === name);
                    if (others.length) {
                        others.forEach(c => c.onversionchange?.({}));
                        if ([...disk.connections].some(c => c.name === name)) {
                            req.onblocked?.({});
                            disk.waiting.push(() => setImmediate(go));
                            return;
                        }
                    }
                    const db = have ?? { version: 0, stores: new Map() };
                    const oldVersion = db.version;
                    db.version = want;
                    disk.databases.set(name, db);
                    const conn = new FakeConnection(disk, name, want, page);
                    disk.connections.add(conn);
                    req.result = conn;
                    req.onupgradeneeded?.({ oldVersion, newVersion: want, target: req });
                    setImmediate(() => { if (!page.dead) req.onsuccess?.({ target: req }); });
                    return;
                }
                const conn = new FakeConnection(disk, name, want, page);
                disk.connections.add(conn);
                req.result = conn;
                req.onsuccess?.({ target: req });
            };
            setImmediate(go);
            return req;
        },
    };
}

/** The `localStorage` of one window over the shared disk. */
export function fakeLocalStorage(disk: FakeDisk, page: PageLife): Storage {
    const write = (key: string, run: () => void): void => {
        if (page.dead) return;
        const o = disk.onStep({ kind: 'local', store: 'localStorage', key, page: page.name });
        if (o === 'crash') { page.crash(); return; }
        if (o === 'quota') throw new DOMException('The disk is full', 'QuotaExceededError');
        run();
        disk.onWritten?.();
    };
    return {
        get length() { return disk.local.size; },
        key: (i: number) => [...disk.local.keys()][i] ?? null,
        getItem: (k: string) => disk.local.get(k) ?? null,
        setItem: (k: string, v: string) => write(k, () => { disk.local.set(k, String(v)); }),
        removeItem: (k: string) => write(k, () => { disk.local.delete(k); }),
        clear: () => write('*', () => { disk.local.clear(); }),
    } as Storage;
}
