export function needsOwnProcess(text: string): boolean;
export function canShare(file: string, seen?: Map<string, boolean>): boolean;
export function sharedUnitFiles(root?: string): string[];
