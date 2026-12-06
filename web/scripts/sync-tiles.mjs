#!/usr/bin/env node
// sync-tiles.mjs — copy tiles into web/public/tiles/ before dev/build.
//
// Source of truth: repo-root `tiles/` when present (real pipeline output).
// Fallback: `web/fixtures/tiles/` (committed dev fixtures, contract §12).
// web/public/tiles/ is gitignored (root .gitignore).

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "..");
const repoRoot = resolve(webRoot, "..");

const fixtureDir = join(webRoot, "fixtures", "tiles");
const realDir = join(repoRoot, "tiles");
const useReal = existsSync(realDir) && statSync(realDir).isDirectory();
const src = useReal ? realDir : fixtureDir;
const dest = join(webRoot, "public", "tiles");

if (!existsSync(src)) {
  console.error(
    `[sync-tiles] FATAL: no tile source found (looked for ${realDir} and ${fixtureDir})`
  );
  process.exit(1);
}

rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
cpSync(src, dest, { recursive: true });

const countFiles = (dir) => {
  let n = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    n += entry.isDirectory() ? countFiles(join(dir, entry.name)) : 1;
  }
  return n;
};

console.log(
  `[sync-tiles] ${useReal ? "repo tiles/" : "fixtures (web/fixtures/tiles/)"} -> web/public/tiles/ (${countFiles(dest)} files)`
);
