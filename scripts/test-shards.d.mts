// Types of scripts/test-shards.mjs for playwright.config.ts and its unit test (src/__tests__/test-shards.test.ts).
export type Suite = 'e2e' | 'unit';
/** Seconds of work per test file. */
export type Weights = Record<string, number>;

export const SUITES: Suite[];
export const WEIGHTS_FILE: string;
export const REFRESH: string;
export const LOCAL_ONLY_SPECS: string[];
export const NEW_FILE: number;
export const STALE_SHARE: number;

export function isTestFile(suite: Suite, path: string): boolean;
export function diskFiles(suite: Suite, root?: string): string[];
export function parseWeights(text: string): Record<Suite, Weights>;
export function fileWork(files: string[], weights: Weights): { work: Map<string, number>; unknown: string[]; fallback: number };
export function plan(files: string[], n: number, weights: Weights): string[][];
export function partsProblems(parts: string[][], whole: string[]): string[];
export function staleWarning(suite: Suite, files: string[], weights: Weights): string | null;
export function workflowParts(yml: string): Record<Suite, number>;
export function e2eSeconds(reports: unknown[]): Weights;
export const SHARED_IMPORT: number;
export function unitSeconds(logs: string[], shared?: Set<string>): Weights;
export function machineSpeeds(parts: Weights[]): number[];
export function fitSeconds(parts: Weights[]): Weights;
export function medianSeconds(runs: Weights[]): Weights;
