// The version the app's own modules write into the files made here (the header of family.ged): src/version.ts takes
// __APP_VERSION__ (put there by the app's build), else the constant in it, which stays at the last version it was raised
// to. Here it is package.json's, the version of the sample. Imported before anything of src/.
import fs from "node:fs";

export const PACKAGE_VERSION = (JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }).version;
(globalThis as { __APP_VERSION__?: string }).__APP_VERSION__ = PACKAGE_VERSION;
