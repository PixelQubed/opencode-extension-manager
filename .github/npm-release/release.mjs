import { spawnSync } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import {
  appendFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const registry = 'https://registry.npmjs.org';
const github = 'https://api.github.com';
const workflowPath = '.github/workflows/publish.yml';
const verifiedPredicate = 'https://slsa.dev/provenance/v1';
export const bootstrapPlaceholder = '0.0.0-stage';
export class MissingProvenanceError extends Error {}
const channels = ['latest', 'beta', 'dev'];
const runners = ['ubuntu-24.04', 'windows-2025', 'macos-15'];
const commitPattern = /^[a-f0-9]{40}$/;
const npmName = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
const tagVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*))?$/;
const sha = (bytes, method = 'sha256', encoding = 'hex') => createHash(method).update(bytes).digest(encoding);
const fail = message => { throw new Error(message); };
const need = (condition, message) => { if (!condition) fail(message); };

function versionParts(value) {
  const match = typeof value === 'string' && tagVersion.exec(value);
  need(match && value.length < 101, 'Expected an exact npm version');
  const parts = match[4]?.split('.') ?? [];
  need(!parts.some(part => /^0\d+$/.test(part)), 'Invalid numeric prerelease component');
  return [match.slice(1, 4).map(BigInt), parts];
}

export function compareVersions(a, b) {
  const [first, firstPre] = versionParts(a);
  const [second, secondPre] = versionParts(b);
  for (let i = 0; i < first.length; i++) {
    if (first[i] !== second[i]) return first[i] > second[i] ? 1 : -1;
  }
  if (!firstPre.length || !secondPre.length) return Number(!firstPre.length) - Number(!secondPre.length);
  for (let i = 0; i < Math.min(firstPre.length, secondPre.length); i++) {
    const left = firstPre[i];
    const right = secondPre[i];
    if (left === right) continue;
    const leftNumber = /^\d+$/.test(left);
    const rightNumber = /^\d+$/.test(right);
    if (leftNumber && rightNumber) return BigInt(left) > BigInt(right) ? 1 : -1;
    if (leftNumber !== rightNumber) return leftNumber ? -1 : 1;
    return left > right ? 1 : -1;
  }
  return Math.sign(firstPre.length - secondPre.length);
}

function file(path) {
  need(lstatSync(path).isFile(), 'Expected a regular release input file');
  return readFileSync(path);
}

const readJson = path => JSON.parse(file(path));

function digestMatches(bytes, expected, label) {
  need(typeof expected === 'string' && /^[a-f0-9]{64}$/.test(expected), 'Invalid expected digest');
  need(timingSafeEqual(Buffer.from(sha(bytes), 'hex'), Buffer.from(expected, 'hex')), label);
}

export function validatePolicy(policy) {
  need(policy?.schema === 1 && typeof policy.enabled === 'boolean', 'Unsupported release policy');
  need(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(policy.repository ?? ''), 'Invalid policy repository');
  need(npmName.test(policy.package ?? '') && policy.package.length <= 214, 'Invalid policy npm identity');
  need(typeof policy.branch === 'string' && /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(policy.branch), 'Invalid release branch');
  need(typeof policy.permissions?.publish === 'boolean' && typeof policy.permissions?.distTag === 'boolean',
    'Missing explicit npm operation grants');
  need(Array.isArray(policy.hosts) && policy.hosts.length <= 16, 'Invalid compatibility matrix');
  const keys = new Set();
  for (const host of policy.hosts) {
    need(/^[a-z0-9][a-z0-9._-]{0,63}$/.test(host.id ?? ''), 'Invalid compatibility host identifier');
    versionParts(host.version);
    need(runners.includes(host.runner ?? runners[0]), 'Unsupported compatibility runner');
    const key = JSON.stringify([host.id, host.version, host.runner ?? runners[0]]);
    need(!keys.has(key), 'Duplicate compatibility host');
    keys.add(key);
  }
  for (const rel of policy.reproduciblePaths ?? []) {
    need(typeof rel === 'string' && /^[\w.-]+(?:\/[\w.-]+)*\/?$/.test(rel)
      && !rel.split('/').some(part => part === '.' || part === '..'), 'Invalid reproducibility path');
  }
  return policy;
}

export function validateCandidate(candidate, policy, expectedHead) {
  need(candidate?.eligible === true && candidate.name === policy.package && candidate.head === expectedHead
    && commitPattern.test(candidate.head), 'Release plan identity differs from this run');
  need(channels.includes(candidate.channel), 'Invalid release channel');
  const [, pre] = versionParts(candidate.version);
  need(pre.length ? pre[0] === candidate.channel && candidate.channel !== 'latest' : candidate.channel === 'latest',
    'The version does not belong to the intended release channel');
  if (candidate.previousLatest !== null && candidate.previousLatest !== bootstrapPlaceholder) {
    const [, previousPre] = versionParts(candidate.previousLatest);
    need(!previousPre.length && compareVersions(candidate.version, candidate.previousLatest) > 0,
      'Candidate does not advance the previous stable version');
  }
  need(typeof candidate.notes === 'string' && candidate.notes.trim().length <= 45000
    && !candidate.notes.includes('<!-- opencode-npm-release:'), 'Invalid release notes');
  return candidate;
}

const project = () => process.env.GITHUB_WORKSPACE || process.cwd();
const tempRoot = () => process.env.RUNNER_TEMP || tmpdir();
const planDir = () => join(tempRoot(), 'opencode-release-plan');
const archiveDir = () => join(tempRoot(), 'opencode-release-candidate');
const route = () => join(project(), '.github', 'npm-release');
const readPolicy = () => validatePolicy(readJson(join(route(), 'policy.json')));

function context(policy) {
  need(process.env.GITHUB_REPOSITORY?.toLowerCase() === policy.repository.toLowerCase(), 'Release repository differs');
  need(commitPattern.test(process.env.GITHUB_SHA ?? ''), 'Missing exact source revision');
}

function authorised(policy) {
  context(policy);
  need(policy.enabled && policy.permissions.publish && policy.permissions.distTag && policy.hosts.length,
    'Release policy is missing host qualification or npm grants');
  need(process.env.RELEASE_ENABLED === 'true' && process.env.RELEASE_REF_PROTECTED === 'true'
    && process.env.RELEASE_REPOSITORY_PRIVATE === 'false'
    && process.env.GITHUB_REF === 'refs/heads/' + policy.branch
    && process.env.GITHUB_WORKFLOW_REF === policy.repository + '/' + workflowPath + '@' + process.env.GITHUB_REF,
  'An enabled public repository and the protected release workflow are required');
}

function readPlan(dir, policy) {
  const bytes = file(join(dir, 'plan.json'));
  digestMatches(bytes, process.env.RELEASE_PLAN_SHA256, 'Sealed release plan digest differs');
  return validateCandidate(JSON.parse(bytes), policy, process.env.GITHUB_SHA);
}

function output(name, value) {
  need(!String(value).includes('\n') && !String(value).includes('\r'), 'Invalid GitHub Actions output');
  appendFileSync(process.env.GITHUB_OUTPUT, name + '=' + value + '\n');
}

export function processRun(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env,
    encoding: 'utf-8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: options.capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    shell: false,
  });
  if (result.error) throw result.error;
  need(result.status === 0, command + ' exited with status ' + result.status);
  return result.stdout;
}

function npmCli() {
  const node = dirname(process.execPath);
  return process.platform === 'win32'
    ? join(node, 'node_modules', 'npm', 'bin', 'npm-cli.js')
    : join(dirname(node), 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js');
}

export function npm(args, options) {
  return processRun(process.execPath, [npmCli(), ...args], options);
}

function npmVersion() {
  need(process.version === 'v24.24.0' && npm(['--version'], { ...cleanNpm(), capture: true }).trim() === '11.21.3',
    'Node 24.24.0 and bundled npm 11.21.3 are required for this workflow');
}

function packageConfig(manifest, policy) {
  need(manifest.name === policy.package && manifest.private !== true, 'Package is private or has a different npm identity');
  const repositoryUrl = typeof manifest.repository === 'string' ? manifest.repository : manifest.repository?.url;
  const normalized = String(repositoryUrl).replace(/^git\+/, '').replace(/\.git$/, '');
  need(normalized === 'https://github.com/' + policy.repository, 'Package repository URL differs');
  for (const [key, value] of Object.entries(manifest.publishConfig ?? {})) {
    need((key === 'access' && value === 'public') || (key === 'registry' && String(value).replace(/\/$/, '') === registry)
      || (key === 'provenance' && value === true), 'Unsupported package publishConfig option: ' + key);
  }
  for (const script of ['preinstall', 'install', 'postinstall', 'prepare']) {
    need(!manifest.scripts?.[script], 'Unqualified install lifecycle script: ' + script);
  }
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    need(!manifest[field]?.[manifest.name], 'Package declares itself as a dependency');
  }
}

function sealedPolicy(candidate, manifest) {
  const identity = manifest.opencodeRelease;
  need(manifest.name === candidate.name && manifest.version === candidate.version
    && identity?.commit === candidate.head && identity.previousLatest === candidate.previousLatest
    && identity.channel === candidate.channel, 'Packed release metadata does not match the approved plan');
}

function verifyEntryPoints(entries, manifest) {
  function check(value) {
    if (typeof value === 'string' && !value.includes('*')) {
      need(entries.has('package/' + value.replace(/^\.\//, '')), 'Declared package entry point missing: ' + value);
    } else if (value && typeof value === 'object') {
      Object.values(value).forEach(check);
    }
  }
  for (const key of ['main', 'module', 'types', 'typings', 'bin', 'exports']) check(manifest[key]);
}

export function inspectArchive(path, candidate, policy) {
  const bytes = file(path);
  need(bytes.length > 0 && bytes.length < 32 * 1024 * 1024, 'Unexpected npm archive size');
  const readTar = args => processRun('tar', args, {cwd: dirname(path), capture: true});
  const members = readTar(['-tzf', basename(path)]).trimEnd().split(/\r?\n/);
  need(members.length === new Set(members).size && members.includes('package/package.json'), 'Invalid package tar index');
  for (const member of members) {
    const parts = member.replace(/\/$/, '').split('/');
    need(parts[0] === 'package' && !parts.slice(1).some(part => !part || part === '.' || part === '..'
      || /^(\.git|\.npmrc|\.env(?:\.|$)|node_modules$)/i.test(part) || /\.(pem|key|pfx|p12)$/i.test(part))
      && !/[\\:\r\n]/.test(member), 'Unexpected archive member: ' + member);
  }
  const manifest = JSON.parse(readTar(['-xOzf', basename(path), 'package/package.json']));
  packageConfig(manifest, policy);
  sealedPolicy(candidate, manifest);
  verifyEntryPoints(new Set(members), manifest);
  return {bytes, sha256: sha(bytes), sha512: sha(bytes, 'sha512'), integrity: 'sha512-' + sha(bytes, 'sha512', 'base64')};
}

function sealedArchive(policy, candidate) {
  const path = join(archiveDir(), 'package.tgz');
  digestMatches(file(path), process.env.RELEASE_PACK_SHA256, 'Sealed package digest differs');
  return {path, ...inspectArchive(path, candidate, policy)};
}

export function readReleaseInputs() {
  const policy = readPolicy();
  context(policy);
  const candidate = readPlan(archiveDir(), policy);
  return {policy, candidate, archive: sealedArchive(policy, candidate)};
}

function planSeal() {
  const policy = readPolicy();
  context(policy);
  const raw = file(process.env.RELEASE_PLAN || join(tempRoot(), 'npm-release-plan.json'));
  const candidate = JSON.parse(raw);
  need(typeof candidate?.eligible === 'boolean', 'Planner did not report eligibility');
  if (candidate.eligible) validateCandidate(candidate, policy, process.env.GITHUB_SHA);
  const allowed = policy.enabled && policy.permissions.publish && policy.permissions.distTag && Boolean(policy.hosts.length);
  output('eligible', candidate.eligible);
  output('allowed', allowed);
  output('has_hosts', Boolean(policy.hosts.length));
  output('matrix', JSON.stringify({include: policy.hosts.map(host => ({...host, runner: host.runner ?? runners[0]}))}));
  if (candidate.eligible) {
    mkdirSync(planDir());
    writeFileSync(join(planDir(), 'plan.json'), raw, {flag: 'wx'});
    output('plan_sha256', sha(raw));
  }
}

function build() {
  const policy = readPolicy();
  context(policy);
  npmVersion();
  const candidate = readPlan(planDir(), policy);
  const root = project();
  const manifestPath = join(root, 'package.json');
  const initial = readJson(manifestPath);
  packageConfig(initial, policy);
  npm(['version', candidate.version, '--allow-same-version', '--no-git-tag-version', '--ignore-scripts'], {cwd: root});
  const versioned = readJson(manifestPath);
  versioned.opencodeRelease = {commit: candidate.head, previousLatest: candidate.previousLatest, channel: candidate.channel};
  writeFileSync(manifestPath, JSON.stringify(versioned, null, 2) + '\n');
  npm(['ci', '--ignore-scripts', '--no-audit', '--no-fund'], {cwd: root});
  npm(['run', 'lint', '--if-present'], {cwd: root});
  if (initial.scripts?.check) {
    npm(['run', 'check'], {cwd: root});
  } else {
    npm(['run', 'typecheck', '--if-present'], {cwd: root});
    npm(['test'], {cwd: root});
    npm(['run', 'build', '--if-present'], {cwd: root});
  }
  if (policy.reproduciblePaths?.length) {
    processRun('git', ['diff', '--exit-code', '--', ...policy.reproduciblePaths], {cwd: root});
  }
  npm(['audit', '--omit=dev', '--audit-level=low'], {cwd: root});
  npm(['audit', '--audit-level=high'], {cwd: root});
  mkdirSync(archiveDir());
  const [packed] = JSON.parse(npm(['pack', '--ignore-scripts', '--json', '--pack-destination', archiveDir()], {
    cwd: root, capture: true,
  }));
  need(typeof packed?.filename === 'string' && /^[a-z0-9._-]+\.tgz$/.test(packed.filename), 'npm did not produce a tarball');
  const path = join(archiveDir(), 'package.tgz');
  const source = join(archiveDir(), packed.filename);
  if (source !== path) renameSync(source, path);
  const inspected = inspectArchive(path, candidate, policy);
  need(inspected.integrity === packed.integrity, 'npm pack integrity differs');
  const existingPackGate = join(root, 'scripts', 'verify-pack.mjs');
  if (existsSync(existingPackGate)) {
    processRun(process.execPath, [existingPackGate, path, inspected.sha256], {cwd: root});
  }
  const staged = file(join(planDir(), 'plan.json'));
  digestMatches(staged, process.env.RELEASE_PLAN_SHA256, 'Release plan changed during build');
  writeFileSync(join(archiveDir(), 'plan.json'), staged, {flag: 'wx'});
  output('pack_sha256', inspected.sha256);
}

async function jsonGet(url, allowMissing = false, options = {}) {
  const response = await fetch(url, {
    ...options, redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { 'cache-control': 'no-cache', ...(options.headers ?? {}) },
  });
  if (response.status === 404 && allowMissing) return null;
  need(response.ok, 'Endpoint returned ' + response.status + ' for ' + new URL(url).pathname);
  return response.json();
}

export function registryVersion(name, version, allowMissing = false) {
  return jsonGet(registry + '/' + name.replace('/', '%2f') + '/' + encodeURIComponent(version), allowMissing);
}

const distTags = (name, allowMissing = false) => jsonGet(registry + '/-/package/' + name.replace('/', '%2f') + '/dist-tags', allowMissing);

export async function retry(check, retryable = () => true) {
  let error;
  for (let attempt = 0; attempt < 7; attempt++) {
    try {
      return await check();
    } catch (cause) {
      if (!retryable(cause)) throw cause;
      error = cause;
      if (attempt < 6) await delay((attempt + 1) * 2000);
    }
  }
  throw error;
}

export async function registryMatches(candidate, artifact, {allowMissing = false} = {}) {
  const meta = await registryVersion(candidate.name, candidate.version, allowMissing);
  if (!meta) return null;
  sealedPolicy(candidate, meta);
  need(meta.dist?.integrity === artifact.integrity, 'This immutable npm version has different bytes');
  const url = new URL(meta.dist.tarball);
  need(url.origin === registry && !url.username && !url.password, 'Unexpected registry tarball host');
  const response = await fetch(url, {redirect: 'error', signal: AbortSignal.timeout(30000)});
  need(response.ok, 'Cannot download the published package');
  const result = Buffer.from(await response.arrayBuffer());
  digestMatches(result, artifact.sha256, 'Published tarball bytes differ from the verified candidate');
  return meta;
}

function cleanNpm() {
  const cwd = mkdtempSync(join(tempRoot(), 'opencode-publish-'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
    !/^(NPM_CONFIG_|NODE_OPTIONS$|NODE_AUTH_TOKEN$|NPM_TOKEN$|GH_TOKEN$|GITHUB_TOKEN$)/i.test(k)));
  const userconfig = join(cwd, 'user.npmrc');
  const globalconfig = join(cwd, 'global.npmrc');
  writeFileSync(userconfig, '');
  writeFileSync(globalconfig, '');
  return {cwd, env: {...env, npm_config_userconfig: userconfig, npm_config_globalconfig: globalconfig}};
}

export function verifyProvenance(report, candidate, artifact, policy) {
  need(Array.isArray(report?.verified) && !report.invalid?.length && !report.missing?.length,
    'Registry signatures or provenance audit did not pass');
  const pkg = report.verified.find(item => item.name === candidate.name && item.version === candidate.version);
  const attest = pkg?.attestations?.bundles?.filter(entry => entry.predicateType === verifiedPredicate) ?? [];
  if (!attest.length) throw new MissingProvenanceError('A verified GitHub provenance attestation is required');
  need(attest.length === 1, 'Exactly one verified GitHub provenance attestation is required');
  const env = attest[0].bundle?.dsseEnvelope;
  need(env?.payloadType === 'application/vnd.in-toto+json', 'Invalid provenance envelope');
  const statement = JSON.parse(Buffer.from(env.payload, 'base64').toString('utf-8'));
  const ref = 'refs/heads/' + policy.branch;
  const repoUrl = 'https://github.com/' + policy.repository;
  const build = statement.predicate?.buildDefinition;
  const run = statement.predicate?.runDetails;
  const workflow = build?.externalParameters?.workflow;
  const [scope, name] = candidate.name.startsWith('@') ? candidate.name.split('/') : ['', candidate.name];
  const purl = 'pkg:npm/' + (scope ? encodeURIComponent(scope) + '/' : '') + name + '@' + candidate.version;
  need(statement._type === 'https://in-toto.io/Statement/v1' && statement.predicateType === verifiedPredicate
    && statement.subject?.some(subject => subject.name === purl && subject.digest?.sha512 === artifact.sha512),
  'Provenance subject does not bind the exact package tarball');
  need(build?.buildType === 'https://slsa-framework.github.io/github-actions-buildtypes/workflow/v1'
    && workflow?.repository === repoUrl && workflow.path === workflowPath && workflow.ref === ref
    && build.resolvedDependencies?.some(input => input.uri === 'git+' + repoUrl + '@' + ref
      && input.digest?.gitCommit === candidate.head), 'Provenance source or workflow differs');
  const invocation = run?.metadata?.invocationId;
  need(run?.builder?.id === 'https://github.com/actions/runner/github-hosted'
    && typeof invocation === 'string' && invocation.startsWith(repoUrl + '/actions/runs/')
    && /^\d+\/attempts\/\d+$/.test(invocation.slice((repoUrl + '/actions/runs/').length)),
    'Provenance is not linked to a hosted release workflow run');
  return invocation;
}

async function publication(candidate, artifact, policy) {
  await ensureNotRevoked(policy, candidate.version);
  const existing = await registryMatches(candidate, artifact, {allowMissing: true});
  if (!existing) {
    const tags = (await distTags(candidate.name, true)) ?? {};
    need((tags.latest ?? null) === candidate.previousLatest, 'The stable channel changed after planning');
    await assertChannelFinalised(tags, candidate, policy);
    const current = (await distTags(candidate.name, true)) ?? {};
    need((current.latest ?? null) === candidate.previousLatest && current[candidate.channel] === tags[candidate.channel],
      'The release channel changed while verifying its previous release');
    need(!current.next || compareVersions(current.next, candidate.version) < 0, 'A newer or equal candidate already owns next');
    try {
      npm(['publish', artifact.path, '--tag=next', '--access=public', '--provenance', '--ignore-scripts',
        '--registry=' + registry], cleanNpm());
    } catch (cause) {
      try {
        await retry(() => registryMatches(candidate, artifact));
      } catch {
        throw cause;
      }
    }
  }
  await retry(() => registryMatches(candidate, artifact));
  if (!existing) {
    await retry(async () => {
      const tags = await distTags(candidate.name);
      need((tags.latest ?? null) === candidate.previousLatest && tags.next === candidate.version,
        'npm did not preserve latest and publish only to next');
    });
  }
}

export function promotionDecision(tags, candidate) {
  if (tags[candidate.channel] === candidate.version) return 'already promoted';
  need((tags.latest ?? null) === candidate.previousLatest, 'The stable channel changed after planning');
  need(tags.next === candidate.version, 'The candidate no longer owns next');
  const current = tags[candidate.channel];
  need(!current || compareVersions(current, candidate.version) < 0, 'A newer release already owns the target channel');
  return 'promote';
}

function changeTag(operation, spec, tag) {
  npm(['dist-tag', operation, spec, tag, '--registry=' + registry, '--ignore-scripts'], cleanNpm());
}

async function promotion(candidate, artifact, policy) {
  await registryMatches(candidate, artifact);
  await ensureNotRevoked(policy, candidate.version);
  const tag = 'v' + candidate.version;
  const committed = await taggedCommit(policy, tag, true);
  need(!committed || committed === candidate.head, 'Existing Git tag points to another revision');
  const priorRelease = await githubApi(policy, '/releases/tags/' + encodeURIComponent(tag), {allowMissing: true});
  if (priorRelease) validateExistingRelease(priorRelease, releaseIdentity(candidate, artifact), tag);
  const tags = await distTags(candidate.name);
  if (promotionDecision(tags, candidate) === 'promote') {
    await assertChannelFinalised(tags, candidate, policy);
    const current = await distTags(candidate.name);
    need(current[candidate.channel] === tags[candidate.channel] || current[candidate.channel] === candidate.version,
      'An intervening release changed the target channel');
    if (promotionDecision(current, candidate) === 'promote') {
      changeTag('add', candidate.name + '@' + candidate.version, candidate.channel);
    }
  }
  await retry(async () => need((await distTags(candidate.name))[candidate.channel] === candidate.version,
    'Registry did not confirm promotion'));
  if ((await distTags(candidate.name)).next === candidate.version) {
    changeTag('rm', candidate.name, 'next');
    await retry(async () => need((await distTags(candidate.name)).next !== candidate.version, 'Registry did not remove next'));
  }
}

function githubApi(policy, path, {method = 'GET', body, allowMissing = false} = {}) {
  need(process.env.GH_TOKEN, 'GitHub release operation needs an Actions token');
  return jsonGet(github + '/repos/' + policy.repository + path, allowMissing, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      authorization: 'Bearer ' + process.env.GH_TOKEN, accept: 'application/vnd.github+json',
      'content-type': 'application/json', 'x-github-api-version': '2022-11-28',
    },
  });
}

function marker(record) {
  return '<!-- opencode-npm-release:' + Buffer.from(JSON.stringify(record)).toString('base64url') + ' -->';
}

function releaseRecord(release) {
  const matches = [...String(release?.body ?? '').matchAll(/<!-- opencode-npm-release:([A-Za-z0-9_-]+) -->/g)];
  need(matches.length === 1 && !release.draft && release.author?.login === 'github-actions[bot]',
    'Release does not carry a completed workflow record');
  return JSON.parse(Buffer.from(matches[0][1], 'base64url').toString());
}

function releaseIdentity(candidate, artifact) {
  return {
    name: candidate.name, version: candidate.version, head: candidate.head, integrity: artifact.integrity,
    channel: candidate.channel, previousLatest: candidate.previousLatest, workflow: workflowPath,
  };
}

function validateExistingRelease(release, expected, tag) {
  need(marker(releaseRecord(release)) === marker(expected) && release.tag_name === tag
    && release.prerelease === (expected.channel !== 'latest'), 'Existing GitHub Release requires owner reconciliation');
}

export async function assertChannelFinalised(tags, candidate, policy) {
  const held = tags[candidate.channel];
  if (!held || held === candidate.version || (candidate.channel === 'latest' && held === bootstrapPlaceholder)) return;
  versionParts(held);
  const packageMeta = await registryVersion(candidate.name, held);
  need(packageMeta.name === candidate.name && packageMeta.version === held
    && /^sha512-[A-Za-z0-9+/]{86}==$/.test(packageMeta.dist?.integrity ?? ''),
  'The current release has no verified registry identity');
  const previous = packageMeta.opencodeRelease;
  if (!previous) {
    need(candidate.channel === 'latest' && policy.baseline?.version === held && commitPattern.test(policy.baseline.commit)
      && (!policy.baseline.integrity || policy.baseline.integrity === packageMeta.dist.integrity),
    'The current legacy release needs an exact reviewed baseline');
    return;
  }
  const priorCandidate = validateCandidate({eligible: true, name: candidate.name, version: held, head: previous.commit,
    previousLatest: previous.previousLatest, channel: previous.channel, notes: ''}, policy, previous.commit);
  need(priorCandidate.channel === candidate.channel, 'The current automated version belongs to a different channel');
  await ensureNotRevoked(policy, held);
  const tag = 'v' + held;
  const [tagCommit, release] = await Promise.all([
    taggedCommit(policy, tag, true), githubApi(policy, '/releases/tags/' + encodeURIComponent(tag), {allowMissing: true}),
  ]);
  need(tagCommit === priorCandidate.head && release,
    'Finish GitHub finalisation for ' + candidate.name + '@' + held + ' before changing ' + candidate.channel);
  validateExistingRelease(release, releaseIdentity(priorCandidate, packageMeta.dist), tag);
}

async function taggedCommit(policy, tag, allowMissing = false) {
  const ref = await githubApi(policy, '/git/ref/tags/' + encodeURIComponent(tag), {allowMissing});
  if (!ref) return null;
  const obj = ref.object;
  if (obj.type === 'commit') return obj.sha;
  need(obj.type === 'tag' && commitPattern.test(obj.sha), 'Unexpected Git tag object');
  const annotated = await githubApi(policy, '/git/tags/' + obj.sha);
  need(annotated.object?.type === 'commit', 'Tag does not refer directly to a commit');
  return annotated.object.sha;
}

const rollbackTag = version => 'npm-rollback-v' + version;

export async function ensureNotRevoked(policy, version) {
  need(!await taggedCommit(policy, rollbackTag(version), true), 'This release was deliberately rolled back');
}

export async function ensureTag(policy, tag, expectedHead) {
  let target = await taggedCommit(policy, tag, true);
  if (!target) {
    try {
      await githubApi(policy, '/git/refs', {method: 'POST', body: {ref: 'refs/tags/' + tag, sha: expectedHead}});
    } catch (cause) {
      if (await taggedCommit(policy, tag, true) !== expectedHead) throw cause;
    }
    target = await taggedCommit(policy, tag);
  }
  need(target === expectedHead, 'Existing Git tag points to another revision');
}

async function finalise(candidate, artifact, policy) {
  await registryMatches(candidate, artifact);
  await ensureNotRevoked(policy, candidate.version);
  need((await distTags(candidate.name))[candidate.channel] === candidate.version, 'Target tag no longer selects this release');
  const tag = 'v' + candidate.version;
  const tagPath = encodeURIComponent(tag);
  const record = releaseIdentity(candidate, artifact);
  await ensureTag(policy, tag, candidate.head);
  const found = await githubApi(policy, '/releases/tags/' + tagPath, {allowMissing: true});
  if (found) {
    validateExistingRelease(found, record, tag);
    return;
  }
  const body = candidate.notes.trim() + '\n\n' + marker(record) + '\n';
  const notesFile = join(mkdtempSync(join(tempRoot(), 'opencode-notes-')), 'notes.md');
  writeFileSync(notesFile, body, {flag: 'wx'});
  await githubApi(policy, '/releases', {
    method: 'POST', body: {tag_name: tag, target_commitish: candidate.head, name: tag,
      body: file(notesFile).toString(), draft: false, prerelease: candidate.channel !== 'latest',
      make_latest: candidate.channel === 'latest' ? 'true' : 'false'},
  });
}

export function rollbackDecision(tags, expected, previous) {
  if (tags.latest === previous) return 'already rolled back';
  need(tags.latest === expected, 'The stable channel moved. Refusing rollback.');
  return 'rollback';
}

async function rollbackEvidence(policy) {
  const version = process.env.RELEASE_ROLLBACK_VERSION;
  need(!versionParts(version)[1].length, 'Rollback requires an exact stable version');
  const tag = 'v' + version;
  const release = await githubApi(policy, '/releases/tags/' + encodeURIComponent(tag));
  const record = releaseRecord(release);
  need(record.name === policy.package && record.version === version && record.channel === 'latest'
    && record.workflow === workflowPath && commitPattern.test(record.head) && record.previousLatest,
  'Rollback has no verified previous stable version');
  need(!versionParts(record.previousLatest)[1].length && compareVersions(record.previousLatest, version) < 0
    && await taggedCommit(policy, tag) === record.head, 'Rollback record differs from the release tag');
  const [candidate, previous] = await Promise.all([
    registryVersion(policy.package, version), registryVersion(policy.package, record.previousLatest),
  ]);
  need(candidate.dist?.integrity === record.integrity && candidate.opencodeRelease?.commit === record.head
    && candidate.opencodeRelease?.previousLatest === record.previousLatest && previous.name === policy.package
    && previous.version === record.previousLatest && previous.dist?.integrity && !previous.deprecated,
  'Rollback package metadata is incomplete');
  return record;
}

async function markRollback(policy) {
  const record = await rollbackEvidence(policy);
  rollbackDecision(await distTags(policy.package), record.version, record.previousLatest);
  await ensureTag(policy, rollbackTag(record.version), record.head);
}

async function rollback(policy) {
  const record = await rollbackEvidence(policy);
  const version = record.version;
  need(await taggedCommit(policy, rollbackTag(version)) === record.head, 'Rollback has no durable revocation marker');
  if (rollbackDecision(await distTags(policy.package), version, record.previousLatest) === 'rollback') {
    changeTag('add', policy.package + '@' + record.previousLatest, 'latest');
  }
  await retry(async () => need((await distTags(policy.package)).latest === record.previousLatest, 'Registry did not confirm rollback'));
  if ((await distTags(policy.package)).next === version) {
    changeTag('rm', policy.package, 'next');
    await retry(async () => need((await distTags(policy.package)).next !== version, 'Registry did not clear failed candidate'));
  }
}

async function main(command) {
  if (command === 'seal-plan') return planSeal();
  if (command === 'build') return build();
  const policy = readPolicy();
  authorised(policy);
  npmVersion();
  if (command === 'mark-rollback') return markRollback(policy);
  if (command === 'rollback') return rollback(policy);
  const {candidate, archive} = readReleaseInputs();
  if (command === 'publish') return publication(candidate, archive, policy);
  if (command === 'promote') return promotion(candidate, archive, policy);
  if (command === 'finalise') return finalise(candidate, archive, policy);
  fail('Unknown release command');
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv[2]).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
