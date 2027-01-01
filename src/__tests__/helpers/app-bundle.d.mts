export declare const ENTRY: string;
export declare const PAGE_GLOBALS: readonly string[];
export declare function bundleApp(o?: {
    entry?: string;
    minify?: boolean;
    version?: string;
    /** Rewrites a module of the app before it is bundled (a deliberate fault). */
    change?: (code: string, path: string) => string;
}): Promise<string>;
export declare function pageFunction(code: string): (...globals: unknown[]) => unknown;
