#!/usr/bin/env node
/**
 * Checks a tarball made by scripts/pack.mjs before it may be published.
 *
 *   node scripts/verify-pack.mjs release/<name>-<version>.tgz [expected-sha256]
 *
 * Fails unless the inventory is exactly the published surface (package.json, the documents, the prebuilt GUI bundle
 * and src/), the packed manifest is publishable (named, not private, no dependency on itself, no install scripts),
 * and the SHA-256 matches the expected value when one is given. Prints the inventory and the dist-tag to use. Reads
 * only the tarball; nothing is installed or published.
 */
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { basename, dirname, resolve } from "node:path"

const [input, expected] = process.argv.slice(2)
if (!input) throw new Error("usage: node scripts/verify-pack.mjs <tarball> [expected-sha256]")
const tarball = resolve(input)
// A relative name: GNU tar reads "C:" in an absolute Windows path as a remote host.
const tar = (...args) => execFileSync("tar", [...args, basename(tarball)], { cwd: dirname(tarball), encoding: "utf8", maxBuffer: 16 << 20 })

const problems = []
const sha256 = createHash("sha256").update(readFileSync(tarball)).digest("hex")
if (expected && expected.toLowerCase() !== sha256) problems.push(`SHA-256 ${sha256} is not the expected ${expected}`)

const files = tar("-tzf").split("\n").filter(Boolean).sort()
const required = ["package/package.json", "package/README.md", "package/CHANGELOG.md", "package/LICENSE", "package/THIRD_PARTY_NOTICES.md", "package/dist/gui-experimental.cjs", "package/src/server.ts", "package/src/gui.tsx"]
for (const file of required) if (!files.includes(file)) problems.push(`missing ${file}`)
const allowed = (file) => required.includes(file) || /^package\/src\/[A-Za-z0-9._/-]+\.(ts|tsx|json)$/.test(file)
for (const file of files) if (!allowed(file)) problems.push(`unexpected file ${file}`)

const packed = JSON.parse(execFileSync("tar", ["-xOzf", basename(tarball), "package/package.json"], { cwd: dirname(tarball), encoding: "utf8" }))
if (packed.name !== "@pixelqubed/opencode-extension-manager") problems.push(`name is ${packed.name}`)
if ("private" in packed) problems.push("package.json carries \"private\"")
for (const field of ["dependencies", "optionalDependencies", "peerDependencies"])
  if (packed[field]?.[packed.name]) problems.push(`${field} names the package itself`)
for (const script of ["preinstall", "install", "postinstall", "prepare"])
  if (packed.scripts?.[script]) problems.push(`install script "${script}" present`)
if (!packed.repository?.url?.includes("PixelQubed/opencode-extension-manager")) problems.push("repository does not name PixelQubed/opencode-extension-manager (needed for provenance)")

const tag = packed.version.includes("-") ? "next" : "latest"
console.log(JSON.stringify({ name: packed.name, version: packed.version, tag, sha256, files: files.length }))
for (const file of files) console.log(`  ${file}`)
if (problems.length) {
  for (const problem of problems) console.error(`FAIL ${problem}`)
  process.exit(1)
}
