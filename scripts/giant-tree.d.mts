export interface GiantOptions {
    photos?: 'none' | 'tiny' | 'ref';
    rich?: boolean;
    photoKB?: number;
    /** The bytes of a portrait named by reference (`ref`). */
    onPhoto?: (sha: string, png: Uint8Array) => void;
}
export interface GiantTree {
    persons: number; families: number; photos: number; photoBytes: number;
    startYear: number; youngest: number; components: number; biggest: number;
}
export declare function writeGiantGedcom(persons: number, sink: (text: string) => void, o?: GiantOptions): GiantTree;
export declare function giantGedcom(persons: number, o?: GiantOptions): { text: string; about: GiantTree };
