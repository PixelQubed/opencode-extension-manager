#!/usr/bin/env node
/**
 * Packs a committed revision into the npm tarball a release would publish, without touching the working tree.
 *
 *   node scripts/pack.mjs [ref]        (default: HEAD)
 *
 * The revision is exported with `git archive`, so uncommitted edits, node_modules and local captures never enter the
 * package. The prebuilt GUI bundle is tracked, so no build runs here; `npm run check` must pass on the revision
 * first. Output: release/<name>-<version>.tgz and a .sha256 beside it. Nothing is published.
 */
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { npm } from "./npm.mjs"

const root = resolve(import.meta.dirname, "..")
const ref = process.argv[2] ?? "HEAD"
const run = (file, args, cwd = root) => execFileSync(file, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] })

const commit = run("git", ["rev-parse", "--verify", `${ref}^{commit}`]).trim()
const work = mkdtempSync(join(tmpdir(), "oxm-pack-"))
try {
  const tar = join(work, "source.tar")
  // Line endings as committed, whatever the packer's autocrlf/eol settings, so any machine packs the same bytes.
  run("git", ["-c", "core.autocrlf=false", "-c", "core.eol=lf", "archive", "--format=tar", "-o", tar, commit])
  const source = join(work, "source")
  mkdirSync(source)
  // A relative path: GNU tar reads "C:" in an absolute Windows path as a remote host.
  execFileSync("tar", ["-xf", "../source.tar"], { cwd: source, stdio: "inherit" })
  const manifest = JSON.parse(readFileSync(join(source, "package.json"), "utf8"))
  const packed = JSON.parse(npm(["pack", "--json", "--ignore-scripts", "--pack-destination", work], { cwd: source, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }))[0]
  const out = join(root, "release")
  mkdirSync(out, { recursive: true })
  const target = join(out, packed.filename)
  copyFileSync(join(work, packed.filename), target)
  const sha256 = createHash("sha256").update(readFileSync(target)).digest("hex")
  writeFileSync(`${target}.sha256`, `${sha256}  ${packed.filename}\n`)
  writeFileSync(join(out, packed.filename.replace(/\.tgz$/, ".json")), JSON.stringify({ name: manifest.name, version: manifest.version, commit, sha256, files: packed.files.map((file) => file.path) }, null, 2) + "\n")
  console.log(JSON.stringify({ tarball: target, version: manifest.version, commit, sha256, files: packed.files.length }))
} finally {
  rmSync(work, { recursive: true, force: true })
}
