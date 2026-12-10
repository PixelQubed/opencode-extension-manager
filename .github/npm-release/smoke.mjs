import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import {
  MissingProvenanceError, bootstrapPlaceholder, npm, processRun, readReleaseInputs, registryMatches,
  registryVersion, retry, verifyProvenance,
} from './release.mjs';

function need(condition, message) {
  if (!condition) throw new Error(message);
}

function isolated() {
  const root = mkdtempSync(join(process.env.RUNNER_TEMP, 'opencode-smoke-'));
  const user = join(root, 'user');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(ACTIONS_ID_TOKEN_|GH_TOKEN$|GITHUB_TOKEN$|NODE_AUTH_TOKEN$|NODE_OPTIONS$|NPM_TOKEN$|NPM_CONFIG_|OPENCODE_|XDG_)/i.test(key)));
  mkdirSync(user);
  const userconfig = join(root, 'user.npmrc');
  const globalconfig = join(root, 'global.npmrc');
  writeFileSync(userconfig, '');
  writeFileSync(globalconfig, '');
  return {
    root, env: {
      ...env, HOME: user, USERPROFILE: user, XDG_CONFIG_HOME: join(user, 'config'),
      XDG_DATA_HOME: join(user, 'data'), XDG_STATE_HOME: join(user, 'state'), XDG_CACHE_HOME: join(user, 'cache'),
      npm_config_userconfig: userconfig, npm_config_globalconfig: globalconfig,
    },
  };
}

function initialise(cwd) {
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'package.json'), '{"name":"opencode-release-consumer","version":"0.0.0","private":true}\n');
}

function installed(cwd, name, version, integrity) {
  const root = join(cwd, 'node_modules', ...name.split('/'));
  need(lstatSync(root).isDirectory(), 'The package must be a real installed directory');
  need(relative(realpathSync(cwd), realpathSync(root)) === ['node_modules', ...name.split('/')].join(sep),
    'The consumer resolved a package outside its isolated installation');
  const lock = JSON.parse(readFileSync(join(cwd, 'package-lock.json')));
  const packageEntry = lock.packages?.['node_modules/' + name];
  const manifest = JSON.parse(readFileSync(join(root, 'package.json')));
  need(manifest.name === name && manifest.version === version && packageEntry?.version === version
    && packageEntry.integrity === integrity && !packageEntry.link,
  'Installed package identity or integrity differs from the intended artifact');
}

function assertConsumer(root, cwd) {
  const location = relative(realpathSync(root), realpathSync(cwd));
  const manifest = join(cwd, 'package.json');
  need(['consumer', 'upgrade'].includes(location) && lstatSync(manifest).isFile()
    && JSON.parse(readFileSync(manifest)).private === true, 'Invalid isolated npm consumer prefix');
}

function install(root, cwd, spec, env) {
  assertConsumer(root, cwd);
  npm(['--prefix', cwd, 'install', '--save-exact', '--ignore-scripts', '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org', spec],
    {cwd, env});
}

const {candidate, archive: artifact, policy} = readReleaseInputs();
const stage = process.env.RELEASE_SMOKE_STAGE;
need(['packed', 'published'].includes(stage), 'Unexpected smoke qualification stage');
const host = policy.hosts.find(e => e.id === process.env.RELEASE_HOST_ID
  && e.version === process.env.RELEASE_HOST_VERSION && (e.runner ?? 'ubuntu-24.04') === process.env.RELEASE_HOST_RUNNER);
need(host, 'The requested host is absent from the approved compatibility matrix');
const {root, env} = isolated();
const consumer = join(root, 'consumer');
const upgrade = join(root, 'upgrade');
const spec = candidate.name + '@' + candidate.version;
const scriptRoot = process.env.GITHUB_WORKSPACE || process.cwd();
const manifest = JSON.parse(readFileSync(join(scriptRoot, 'package.json')));
const override = typeof manifest.scripts?.['release:smoke'] === 'string' && manifest.scripts['release:smoke'].trim();
const adapter = join(scriptRoot, '.github', 'npm-release', 'host-smoke.mjs');
need(override || (existsSync(adapter) && lstatSync(adapter).isFile()),
  'A signed-out host smoke adapter is required at .github/npm-release/host-smoke.mjs');
let registryReceipt = null;
let invocation = null;
if (stage === 'published') {
  registryReceipt = await registryMatches(candidate, artifact);
}
const requested = registryReceipt ? spec : artifact.path;
initialise(consumer);
install(root, consumer, requested, env);
installed(consumer, candidate.name, candidate.version, artifact.integrity);
if (registryReceipt) {
  invocation = await retry(() => {
    const audit = JSON.parse(npm(['--prefix', consumer, 'audit', 'signatures', '--json', '--include-attestations',
      '--prefer-online', '--registry=https://registry.npmjs.org'], {cwd: consumer, env, capture: true}));
    return verifyProvenance(audit, candidate, artifact, policy);
  }, failure => failure instanceof MissingProvenanceError);
}

function run(phase) {
  const options = {cwd: scriptRoot, env: {...env,
    RELEASE_SMOKE_STAGE: stage, RELEASE_SMOKE_PHASE: phase, RELEASE_NAME: candidate.name,
    RELEASE_VERSION: candidate.version, RELEASE_PREVIOUS_LATEST: candidate.previousLatest ?? '',
    RELEASE_HOST_ID: host.id, RELEASE_HOST_VERSION: host.version, RELEASE_HOST_RUNNER: process.env.RELEASE_HOST_RUNNER,
    RELEASE_CANDIDATE_DIR: consumer, RELEASE_UPGRADE_DIR: upgrade,
  }};
  if (override) npm(['--prefix', scriptRoot, 'run', '--silent', 'release:smoke'], options);
  else processRun(process.execPath, [adapter], options);
}

run('install');
const hasPrevious = Boolean(candidate.previousLatest && candidate.previousLatest !== bootstrapPlaceholder);
if (hasPrevious) {
  initialise(upgrade);
  const previous = await registryVersion(candidate.name, candidate.previousLatest);
  need(previous.dist?.integrity, 'The prior release has no registry integrity');
  install(root, upgrade, candidate.name + '@' + candidate.previousLatest, env);
  installed(upgrade, candidate.name, candidate.previousLatest, previous.dist.integrity);
  run('seed');
  install(root, upgrade, requested, env);
  installed(upgrade, candidate.name, candidate.version, artifact.integrity);
  run('upgrade');
}
const result = {
  phase: stage, name: candidate.name, version: candidate.version, head: candidate.head, integrity: artifact.integrity,
  previousLatest: candidate.previousLatest, installation: 'passed', upgrade: hasPrevious ? 'passed' : 'initial release',
  host, provenance: invocation,
};
writeFileSync(join(process.env.RUNNER_TEMP, 'opencode-release-smoke.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
