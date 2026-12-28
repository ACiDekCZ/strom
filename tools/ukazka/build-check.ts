// What build-ukazka.ts checks in the files it made (apart, so it has tests: build-check.test.ts): what a package names
// in its files and its history, the number of a beta in a sample of a release, and the size the app says.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function run(what: string, cmd: string, argv: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): string {
  const r = spawnSync(cmd, argv, { cwd: opts.cwd, env: opts.env ?? process.env, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`${what} → ${r.status}\n${(r.stderr ?? "").slice(-4000)}`);
  return r.stdout;
}

/** Where a package (strom pack, a ZIP) has one of the marks: its files outside .git, and its history. */
export function packageNames(pack: string, marks: readonly string[]): string[] {
  const x = fs.mkdtempSync(path.join(os.tmpdir(), "ukazka-pack-"));
  try {
    run("unzip", "unzip", ["-q", pack, "-d", x]);
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (e.name === ".git") {
            const log = run(`git log -p ${path.relative(x, dir)}`, "git", ["log", "-p", "--all", "--format=%H %an %ae%n%B"], { cwd: dir, env: { ...process.env, GIT_DIR: p } });
            for (const m of marks) if (log.includes(m)) found.push(`history of ${path.relative(x, dir) || "."}: ${m}`);
          } else walk(p);
        } else if (e.isFile()) {
          const text = fs.readFileSync(p, "latin1");
          for (const m of marks) if (text.includes(m)) found.push(`${path.relative(x, p)}: ${m}`);
        }
      }
    };
    walk(x);
    return found;
  } finally {
    fs.rmSync(x, { recursive: true, force: true });
  }
}

/** The mark of a beta that a sample of released versions must not have anywhere (none while either of them is a beta). */
export function betaMarks(versions: readonly string[]): string[] {
  return versions.some((v) => v.includes("-")) ? [] : ["-beta."];
}

/** The size the app says (SHOWCASE_DOWNLOAD_BYTES), read from its source: node alone does not load the app's modules. */
export function saidSize(): number {
  const n = /^export const SHOWCASE_DOWNLOAD_BYTES = ([\d_]+);$/m.exec(fs.readFileSync(new URL("../../src/showcase-download.ts", import.meta.url), "utf8"))?.[1];
  if (!n) throw new Error("no SHOWCASE_DOWNLOAD_BYTES in src/showcase-download.ts");
  return Number(n.replaceAll("_", ""));
}

/** The size the app says before the download is off the built files' largest one by more than a fifth: the words, else "". */
export function saidSizeOff(said: number, built: readonly number[]): string {
  const largest = Math.max(0, ...built);
  if (!largest || Math.abs(said - largest) <= largest / 5) return "";
  return `SHOWCASE_DOWNLOAD_BYTES (src/showcase-download.ts) says ${said} bytes, the largest file built has ${largest}: write that there`;
}
