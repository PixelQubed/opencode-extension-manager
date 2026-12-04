#!/usr/bin/env node
/**
 * Installs a packed release into its own folder, laid out the way OpenCode installs an npm plugin, and prints the
 * `file:` URL to put in the OpenCode config. It does not edit any OpenCode config.
 *
 *   node scripts/install-local.mjs <tarball> [installs-dir]
 *
 * installs-dir defaults to %LOCALAPPDATA%\opencode-extension-manager on Windows and
 * ~/.local/share/opencode-extension-manager elsewhere. Each install goes to <installs-dir>/<version>-<sha8>, with a
 * wrapper package.json that depends on the tarball, so `npm install` brings the peers (@opencode/plugin, effect)
 * beside it, as OpenCode's own npm installs do. An existing folder is never overwritten. Install scripts are not run.
 */
import { createHash } from "node:crypto"
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { npm } from "./npm.mjs"

const [tarballArg, dirArg] = process.argv.slice(2)
if (!tarballArg) throw new Error("usage: node scripts/install-local.mjs <tarball> [installs-dir]")
const tarball = resolve(tarballArg)
const installs = resolve(
  dirArg ?? (process.platform === "win32" && process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, "opencode-extension-manager")
    : join(homedir(), ".local", "share", "opencode-extension-manager")),
)

const bytes = readFileSync(tarball)
const sha256 = createHash("sha256").update(bytes).digest("hex")
const version = /-(\d+\.\d+\.\d+(?:-[\w.]+)?)\.tgz$/.exec(basename(tarball))?.[1]
if (!version) throw new Error(`cannot read a version from ${basename(tarball)}`)
const target = join(installs, `${version}-${sha256.slice(0, 8)}`)
if (existsSync(target)) throw new Error(`${target} already exists; remove it first or install another build`)

mkdirSync(target, { recursive: true })
copyFileSync(tarball, join(target, basename(tarball)))
writeFileSync(join(target, "package.json"), JSON.stringify({ private: true, dependencies: { "opencode-extension-manager": `file:./${basename(tarball)}` } }, null, 2) + "\n")
npm(["install", "--ignore-scripts", "--no-audit", "--no-fund", "--omit=dev"], { cwd: target, stdio: "inherit" })

const plugin = join(target, "node_modules", "opencode-extension-manager")
const installed = JSON.parse(readFileSync(join(plugin, "package.json"), "utf8"))
writeFileSync(join(target, "install.json"), JSON.stringify({ version: installed.version, sha256, tarball: basename(tarball), installedAt: new Date().toISOString() }, null, 2) + "\n")
console.log(JSON.stringify({ folder: target, plugin, spec: pathToFileURL(plugin).href, version: installed.version, sha256 }))
