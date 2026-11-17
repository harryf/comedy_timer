// Assembles the web app the tablet serves: android/app/src/main/assets/www
//   bun tools/build.ts

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const WWW = join(ROOT, "android/app/src/main/assets/www");

if (!existsSync(join(ROOT, "pack/pack.json"))) {
  console.error("No content pack. Run: bun tools/pack.ts");
  process.exit(1);
}

rmSync(WWW, { recursive: true, force: true });
mkdirSync(join(WWW, "fonts"), { recursive: true });

const built = await Bun.build({
  entrypoints: [join(ROOT, "src/display.ts"), join(ROOT, "src/host.ts")],
  outdir: WWW,
  target: "browser",
  minify: true,
});
if (!built.success) {
  for (const log of built.logs) console.error(log);
  process.exit(1);
}

cpSync(join(ROOT, "web"), WWW, { recursive: true });
cpSync(join(ROOT, "pack"), join(WWW, "pack"), { recursive: true });
cpSync(join(ROOT, "brand/inyourface-logo.png"), join(WWW, "logo.png"));
cpSync(join(ROOT, "brand/inyourface-spin-1080-black.gif"), join(WWW, "logo-spin.gif"));

// The running build names itself on the tablet's logo screen and in the host's Setup tab.
const git = (args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { cwd: ROOT });
  return r.exitCode === 0 ? r.stdout.toString().trim() : "";
};
const commit = (git(["rev-parse", "--short", "HEAD"]) || "no-git") + (git(["status", "--porcelain"]) ? "+" : "");
const version = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string }).version;
writeFileSync(join(WWW, "version.json"), JSON.stringify({ version, commit, built: new Date().toISOString() }));

const fonts: [string, string][] = [
  ["@fontsource/anton/files/anton-latin-400-normal.woff2", "anton.woff2"],
  ["@fontsource/anton/files/anton-latin-ext-400-normal.woff2", "anton-ext.woff2"],
  ["@fontsource/inter/files/inter-latin-500-normal.woff2", "inter-500.woff2"],
  ["@fontsource/inter/files/inter-latin-700-normal.woff2", "inter-700.woff2"],
  ["@fontsource/inter/files/inter-latin-ext-500-normal.woff2", "inter-500-ext.woff2"],
  ["@fontsource/inter/files/inter-latin-ext-700-normal.woff2", "inter-700-ext.woff2"],
  ["@fontsource/permanent-marker/files/permanent-marker-latin-400-normal.woff2", "marker.woff2"],
];
for (const [from, to] of fonts) cpSync(join(ROOT, "node_modules", from), join(WWW, "fonts", to));

console.log(`built ${WWW.replace(ROOT + "/", "")} v${version} (${commit})`);
