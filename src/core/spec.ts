/**
 * Plugin specifiers as they appear in the `plugins` array of opencode.json(c).
 *
 * `samePackage`, `localSpec` and the version comparison are adapted from lay-wang/opencode-plugin-market
 * (src/logic.ts, MIT). The pin classification follows the OpenCode V2 plugin documentation: exact versions and
 * commit hashes are pinned; `name@latest`, ranges, Git branches and Git `semver:` ranges update themselves; a bare
 * name or another tag stays on the version it installed.
 */

export type SpecKind = "npm" | "local" | "git"

/**
 * How OpenCode treats the configured version.
 * - `exact`: an exact version; never updated automatically, `plugin update` skips it.
 * - `bare`: no version; stays on what it installed, `plugin update` moves it.
 * - `tag`: an npm tag other than `latest`; behaves like `bare`.
 * - `auto`: `latest`, a range, a Git branch or `semver:` range; OpenCode updates it by itself every 24 hours.
 * - `local`: a directory; never installed or updated.
 * - `git`: a Git reference without a branch; behaves like `bare`.
 */
export type PinKind = "exact" | "bare" | "tag" | "auto" | "local" | "git"

export interface ParsedSpec {
  readonly raw: string
  readonly kind: SpecKind
  /** npm package name, or the path / Git URL for other kinds. */
  readonly name: string
  /** The text after the package name's `@`; empty when none. */
  readonly range: string
  /** The exact version when `pin` is `exact`; empty otherwise. */
  readonly version: string
  readonly pin: PinKind
}

const EXACT = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const TAG = /^[A-Za-z][\w.-]*$/
const NPM_NAME = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i

/** A spec that does not come from the npm registry: a directory, a file URL, or a Windows path. */
export function isLocalSpec(spec: string): boolean {
  const text = spec.trim()
  return /^(\.|\/|~|file:)/i.test(text) || /^[A-Za-z]:[\\/]/.test(text) || text.startsWith("\\\\")
}

export function isGitSpec(spec: string): boolean {
  return /^(git\+|git:|github:|gitlab:|bitbucket:|https?:)/i.test(spec.trim())
}

export function isPackageName(name: string): boolean {
  return NPM_NAME.test(name) && name.length <= 214
}

export function isExactVersion(version: string): boolean {
  return EXACT.test(version.trim())
}

/** Splits `@scope/name@range` into name and range, ignoring the `@` of the scope. */
export function splitNpm(spec: string): { name: string; range: string } {
  const text = spec.trim()
  const at = text.indexOf("@", text.startsWith("@") ? 1 : 0)
  return at > 0 ? { name: text.slice(0, at), range: text.slice(at + 1) } : { name: text, range: "" }
}

export function parseSpec(raw: string): ParsedSpec {
  const text = raw.trim()
  if (isLocalSpec(text)) return { raw, kind: "local", name: text, range: "", version: "", pin: "local" }
  if (isGitSpec(text)) {
    const hash = text.indexOf("#")
    const ref = hash >= 0 ? text.slice(hash + 1) : ""
    const pinned = /^[0-9a-f]{40}$/i.test(ref)
    const auto = ref.startsWith("semver:") || (ref.length > 0 && !pinned && !/^v?\d+\.\d+\.\d+/.test(ref))
    return { raw, kind: "git", name: text, range: ref, version: pinned ? ref : "", pin: pinned ? "exact" : auto ? "auto" : "git" }
  }
  const { name, range } = splitNpm(text)
  if (!range) return { raw, kind: "npm", name, range, version: "", pin: "bare" }
  if (isExactVersion(range)) return { raw, kind: "npm", name, range, version: range.replace(/^v/, ""), pin: "exact" }
  if (range === "latest") return { raw, kind: "npm", name, range, version: "", pin: "auto" }
  if (TAG.test(range)) return { raw, kind: "npm", name, range, version: "", pin: "tag" }
  return { raw, kind: "npm", name, range, version: "", pin: "auto" }
}

/** True when OpenCode itself installs newer versions of this spec without being asked. */
export const updatesItself = (spec: ParsedSpec) => spec.pin === "auto"

/** Scope of an npm name: "@scope/name" -> "@scope", "name" -> "". */
export const scopeOf = (name: string) => (name.startsWith("@") ? name.split("/")[0]! : "")

/** Name with the scope and an `opencode-` prefix removed. */
export const core = (name: string) => name.replace(/^@[^/]+\//, "").replace(/^opencode-/, "")

/**
 * Two names for the same package: identical, or the same scope with the same name once the `opencode-` prefix is
 * dropped. A different scope is a different package, never a match.
 */
export const samePackage = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase() || (scopeOf(a) === scopeOf(b) && core(a).toLowerCase() === core(b).toLowerCase())

interface Semver {
  readonly parts: readonly [number, number, number]
  readonly pre: readonly (string | number)[]
}

export function parseVersion(version: string): Semver | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(version.trim())
  if (!match) return undefined
  const pre = match[4] ? match[4].split(".").map((part) => (/^\d+$/.test(part) ? Number(part) : part)) : []
  return { parts: [Number(match[1]), Number(match[2]), Number(match[3])], pre }
}

/** Semantic-version order; unparsable versions sort first. A pre-release sorts before its release. */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (!left || !right) return left ? 1 : right ? -1 : 0
  for (let i = 0; i < 3; i++) {
    const delta = left.parts[i]! - right.parts[i]!
    if (delta !== 0) return Math.sign(delta)
  }
  if (left.pre.length === 0 || right.pre.length === 0) return left.pre.length === right.pre.length ? 0 : left.pre.length === 0 ? 1 : -1
  for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i++) {
    const x = left.pre[i]
    const y = right.pre[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    if (typeof x === "number" && typeof y === "number") return Math.sign(x - y)
    if (typeof x === "number") return -1
    if (typeof y === "number") return 1
    return x < y ? -1 : 1
  }
  return 0
}

/** True when `latest` is a version ahead of `current`. */
export const newer = (latest: string, current: string) =>
  Boolean(parseVersion(latest) && parseVersion(current)) && compareVersions(latest, current) > 0

function comparatorHolds(version: string, comparator: string): boolean {
  const text = comparator.trim()
  if (text === "" || text === "*" || text === "x" || text === "latest") return true
  const op = /^(>=|<=|>|<|=|\^|~)?\s*v?(.*)$/.exec(text)
  if (!op) return false
  const operator = op[1] ?? "="
  const body = op[2]!.replace(/\.[xX*]/g, "")
  const pieces = body.split(".").filter((piece) => piece !== "")
  const base = [0, 1, 2].map((i) => Number(pieces[i] ?? 0)) as [number, number, number]
  const missing = 3 - Math.min(3, body.split("-")[0]!.split(".").filter(Boolean).length)
  const baseText = `${base.join(".")}${body.includes("-") ? `-${body.split("-").slice(1).join("-")}` : ""}`
  const cmp = compareVersions(version, baseText)
  const upper = (index: number) => {
    const next = [...base] as number[]
    next[index]! += 1
    for (let i = index + 1; i < 3; i++) next[i] = 0
    return `${next.join(".")}-0`
  }
  if (operator === ">=") return cmp >= 0
  if (operator === ">") return cmp > 0
  if (operator === "<=") return cmp <= 0
  if (operator === "<") return cmp < 0
  if (operator === "^") {
    const index = base[0] > 0 || missing >= 2 ? 0 : base[1] > 0 || missing >= 1 ? 1 : 2
    return cmp >= 0 && compareVersions(version, upper(index)) < 0
  }
  if (operator === "~") return cmp >= 0 && compareVersions(version, upper(missing >= 2 ? 0 : 1)) < 0
  if (missing > 0) return cmp >= 0 && compareVersions(version, upper(2 - missing)) < 0
  return cmp === 0
}

/**
 * Whether `version` satisfies an npm range: `||` alternatives of space-separated comparators, hyphen ranges, `^`,
 * `~`, `x`-ranges and plain comparators. Returns undefined for anything it cannot read, so callers report "unknown"
 * instead of guessing.
 */
export function satisfies(version: string, range: string): boolean | undefined {
  if (!parseVersion(version)) return undefined
  const text = range.trim()
  if (/^(workspace:|file:|link:|npm:|git|https?:)/i.test(text)) return undefined
  return text.split("||").some((alternative) => {
    const hyphen = /^\s*(\S+)\s+-\s+(\S+)\s*$/.exec(alternative)
    if (hyphen) return comparatorHolds(version, `>=${hyphen[1]}`) && comparatorHolds(version, `<=${hyphen[2]}`)
    const comparators = alternative.trim().replace(/(>=|<=|>|<|=|\^|~)\s+/g, "$1").split(/\s+/)
    return comparators.every((comparator) => comparatorHolds(version, comparator))
  })
}

/**
 * How a registry entry follows new releases, in the owner's terms:
 * - `exact`: one version, never changes by itself;
 * - `installed`: the bare name; stays on what OpenCode installed until an update is asked for;
 * - `latest`: `name@latest`; OpenCode itself moves it to each new release (about every 24 hours);
 * - `range`: `name@<range>`; OpenCode itself moves it within the range (about every 24 hours).
 */
export type VersionPolicy =
  | { readonly kind: "exact"; readonly version: string }
  | { readonly kind: "installed" }
  | { readonly kind: "latest" }
  | { readonly kind: "range"; readonly range: string }

/** A range OpenCode resolves by itself: not an exact version, not a tag, and readable as an npm range. */
export function isRange(range: string): boolean {
  const text = range.trim()
  if (text === "" || text === "latest" || isExactVersion(text) || TAG.test(text)) return false
  return satisfies("0.0.0", text) !== undefined && /\d/.test(text)
}

export function policyOf(raw: string): VersionPolicy | undefined {
  const spec = parseSpec(raw)
  if (spec.kind !== "npm") return undefined
  if (spec.pin === "exact") return { kind: "exact", version: spec.version }
  if (spec.pin === "bare") return { kind: "installed" }
  if (spec.range === "latest") return { kind: "latest" }
  if (spec.pin === "auto") return { kind: "range", range: spec.range }
  return undefined
}

/** The spec a policy writes for a package, or an error when the policy cannot be written as given. */
export function specFor(name: string, policy: VersionPolicy): { spec: string; error: string } {
  if (!isPackageName(name)) return { spec: "", error: `"${name}" is not a valid npm package name` }
  if (policy.kind === "installed") return { spec: name, error: "" }
  if (policy.kind === "latest") return { spec: `${name}@latest`, error: "" }
  if (policy.kind === "exact") {
    return isExactVersion(policy.version) ? { spec: `${name}@${policy.version.replace(/^v/, "")}`, error: "" } : { spec: "", error: `"${policy.version}" is not an exact version` }
  }
  return isRange(policy.range) ? { spec: `${name}@${policy.range.trim()}`, error: "" } : { spec: "", error: `"${policy.range}" is not a version range such as ^1.2.0 or ~1.2.0` }
}

/** The newest published version a range admits, skipping pre-releases unless the range names one. */
export function maxSatisfying(versions: readonly string[], range: string): string {
  const wantsPre = range.includes("-")
  return versions
    .filter((version) => (wantsPre || !version.includes("-")) && satisfies(version, range) === true)
    .sort(compareVersions)
    .pop() ?? ""
}

/** Only evaluate the subset whose semantics are supported by the existing range evaluator. */
export function safeRange(version: string, range: string): boolean | undefined {
  if (version.includes("-")) return undefined
  const alternatives = range.trim().split("||")
  const atom = /^(>=|<=|>|<|=|\^|~)?v?(?:\d+|[xX*])(?:\.(?:\d+|[xX*])){0,2}$/
  for (const alternative of alternatives) {
    const normal = alternative.trim().replace(/(>=|<=|>|<|=|\^|~)\s+/g, "$1")
    const parts = normal.split(/\s+/)
    if (!parts.length || parts.some((part) => !atom.test(part))) return undefined
    if (parts.some((part) => /^(?:>(?!=)|<=)/.test(part) && part.replace(/^(?:>=|<=|>|<|=|\^|~)v?/, "").split(".").length < 3)) return undefined
    if (parts.some((part) => /[xX*]/.test(part) && (/^(?:>=|<=|>|<|\^|~)/.test(part) || !/^(?:=)?v?(?:\d+\.)*(?:[xX*])(?:\.[xX*])*$/i.test(part)))) return undefined
  }
  return satisfies(version, range)
}
