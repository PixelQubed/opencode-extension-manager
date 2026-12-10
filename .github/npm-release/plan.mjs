import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import semver from "semver";
import { analyzeCommits } from "@semantic-release/commit-analyzer";
import { generateNotes } from "@semantic-release/release-notes-generator";

const hex = /^[0-9a-f]{40}$/;
const configuration = {
  preset: "conventionalcommits",
  parserOpts: { noteKeywords: ["BREAKING CHANGE", "BREAKING CHANGES", "BREAKING"] },
  releaseRules: [{ breaking: true, release: "major" }, { type: "BREAKING", release: "major" }]
};

function requireState(condition, message) {
  if (!condition) throw new Error(message);
}

export function validatePolicy(policy, manifest, repository) {
  requireState(policy.schema === 1 && manifest.name === policy.package, "Policy and manifest package must match.");
  requireState(/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(policy.package), "Invalid npm package name.");
  requireState(/^[\w.-]+\/[\w.-]+$/.test(repository) && policy.repository === repository, "Unexpected GitHub repository.");
  const url = typeof manifest.repository === "string" ? manifest.repository : manifest.repository?.url;
  const slug = (url ?? "").replace(/^(?:git\+)?https:\/\/github\.com\//i, "").replace(/\.git$/, "");
  requireState(slug.toLowerCase() === repository.toLowerCase(), "Package repository and workflow identity differ.");
  requireState(typeof policy.enabled === "boolean" && typeof policy.permissions?.publish === "boolean" &&
    typeof policy.permissions?.distTag === "boolean", "Explicit release permissions are required.");
  if (policy.baseline) {
    requireState(semver.valid(policy.baseline.version) && hex.test(policy.baseline.commit), "Invalid reviewed baseline.");
  }
}

export function gitReader(root) {
  const git = (...args) => execFileSync("git", ["--no-replace-objects", "-C", root, ...args], {
    encoding: "utf8", maxBuffer: 24 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]
  });
  return {
    head: () => git("rev-parse", "HEAD").trim(),
    ancestor(base, head) {
      requireState(hex.test(base) && hex.test(head), "Invalid source commit.");
      try { git("merge-base", "--is-ancestor", base, head); return true; }
      catch (error) { if (error.status === 1) return false; throw error; }
    },
    tag(version) {
      requireState(semver.valid(version) === version, "Invalid version for tag lookup.");
      try { return git("rev-parse", "-q", "--verify", "refs/tags/v" + version + "^{commit}").trim(); }
      catch (error) { if (error.status === 1) return null; throw error; }
    },
    commits(base, head) {
      const range = base ? base + ".." + head : head;
      const raw = git("log", "--no-merges", "-z", "--format=%H%x00%B", range, "--");
      if (!raw) return [];
      const parts = raw.slice(0, -1).split("\0");
      return parts.flatMap((hash, index) => index % 2 ? [] : [{ hash, message: parts[index + 1] }]);
    }
  };
}

export async function registryState(name) {
  const response = await fetch("https://registry.npmjs.org/" + encodeURIComponent(name), {
    headers: { Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(30000)
  });
  if (response.status === 404) return { name, versions: {}, "dist-tags": {} };
  requireState(response.ok, "npm registry read failed with HTTP " + response.status);
  const state = await response.json();
  requireState(state.name === name && state.versions && state["dist-tags"], "Unexpected registry response.");
  return state;
}

function stableBase(version, registry, git, policy, head) {
  if (!version) return null;
  const published = registry.versions[version];
  requireState(semver.valid(version) === version && published?.name === policy.package &&
    published.version === version, "The recorded stable version is missing or invalid.");
  const tag = git.tag(version);
  const reviewed = policy.baseline?.version === version ? policy.baseline.commit : null;
  const stamp = published.opencodeRelease?.commit || published.gitHead || reviewed;
  const historicalTag = reviewed && tag && policy.baseline.tagCommit === tag;
  requireState(hex.test(stamp || "") && (!tag || tag === stamp || historicalTag),
    "Registry and Git release sources disagree for " + version);
  requireState(tag || reviewed === stamp || published.opencodeRelease?.commit === stamp,
    "Review the untagged registry source before using it as a baseline.");
  requireState(!reviewed || reviewed === stamp, "Registry source contradicts the reviewed baseline.");
  requireState(git.ancestor(stamp, head), "Stable release source is outside this commit's history.");
  return stamp;
}

export async function makePlan({ policy, manifest, registry, git, head, repository, channel = "latest", cwd = process.cwd() }) {
  validatePolicy(policy, manifest, repository);
  requireState(hex.test(head) && ["latest", "beta", "dev"].includes(channel), "Invalid release source or channel.");
  requireState(registry.name === manifest.name, "Registry identity mismatch.");
  const versions = registry.versions;
  const observed = registry["dist-tags"].latest || null;
  const sameSource = Object.values(versions).filter(v => v.opencodeRelease?.commit === head && v.opencodeRelease?.channel === channel);
  requireState(sameSource.length <= 1, "Ambiguous registry candidates at this commit.");
  const retry = sameSource[0];
  const bootstrap = observed === "0.0.0-stage";
  const previousLatest = retry ? retry.opencodeRelease.previousLatest : observed;
  const baseVersion = previousLatest === "0.0.0-stage" ? null : previousLatest;
  if (retry) requireState(observed === previousLatest || (channel === "latest" && observed === retry.version),
    "A later stable release intervened.");
  if (!baseVersion && !retry) {
    const publicVersions = Object.values(versions).filter(v => v.version !== "0.0.0-stage");
    requireState(!publicVersions.some(v => !v.opencodeRelease), "Existing package without a stable baseline requires review.");
  }
  const base = stableBase(baseVersion, registry, git, policy, head);
  const commits = git.commits(base, head);
  const context = { cwd, env: {}, logger: { log() {} }, options: { repositoryUrl: "https://github.com/" + repository }, commits };
  const bump = await analyzeCommits(configuration, context);
  if (!bump && !retry) return { eligible: false, reason: "No release-bearing changes since the accepted source." };
  if (!baseVersion && !retry) requireState(semver.valid(policy.initialVersion) && !semver.prerelease(policy.initialVersion),
    "Initial version requires an explicit onboarding policy.");
  let version = retry?.version ?? (baseVersion ? semver.inc(baseVersion, bump) : policy.initialVersion);
  if (!retry && channel !== "latest") {
    // Documentation-only changes after the last prerelease do not consume another prerelease number.
    const earlier = Object.values(versions).filter(v => semver.valid(v.version) && v.version.startsWith(version + "-" + channel + "."))
      .sort((a, b) => semver.rcompare(a.version, b.version))[0];
    if (earlier) {
      const since = earlier.opencodeRelease?.commit;
      requireState(hex.test(since || "") && git.ancestor(since, head), "Review existing prerelease provenance.");
      if (!await analyzeCommits(configuration, { ...context, commits: git.commits(since, head) })) {
        return { eligible: false, reason: "No eligible changes since the previous prerelease." };
      }
    }
    version = earlier ? semver.inc(earlier.version, "prerelease", channel) : version + "-" + channel + ".1";
  }
  while (!retry && versions[version]) {
    const prior = versions[version].opencodeRelease;
    requireState(channel === "latest" && prior?.channel === channel && hex.test(prior.commit) &&
      prior.commit !== head && git.ancestor(prior.commit, head), "Immutable version collision requires review: " + version);
    if (!await analyzeCommits(configuration, { ...context, commits: git.commits(prior.commit, head) })) {
      return { eligible: false, reason: "A published candidate needs an eligible correction or its original verification rerun." };
    }
    version = semver.inc(version, "patch");
  }
  const releaseTag = git.tag(version);
  requireState(!releaseTag || releaseTag === head, "An existing release tag names another commit: v" + version);
  const notes = await generateNotes(configuration, {
    ...context, lastRelease: { gitHead: base || undefined }, nextRelease: { gitHead: head, gitTag: "v" + version, version }
  });
  return { eligible: true, name: manifest.name, version, head, previousLatest, notes, channel,
    baseCommit: base, reconcile: Boolean(retry), bootstrap: bootstrap || !base };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const root = process.cwd();
  const policy = JSON.parse(readFileSync(path.join(root, ".github/npm-release/policy.json"), "utf8"));
  const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const git = gitReader(root);
  const head = git.head();
  const repository = process.env.GITHUB_REPOSITORY || policy.repository;
  validatePolicy(policy, manifest, repository);
  requireState(!process.env.GITHUB_SHA || process.env.GITHUB_SHA === head, "Checked-out revision differs from the workflow event.");
  const plan = await makePlan({ policy, manifest, registry: await registryState(manifest.name), git, head,
    repository, channel: process.env.RELEASE_CHANNEL || "latest" });
  const output = process.env.RELEASE_PLAN;
  if (output) writeFileSync(output, JSON.stringify(plan), { mode: 0o600 });
  console.log(JSON.stringify(plan, null, 2));
}
