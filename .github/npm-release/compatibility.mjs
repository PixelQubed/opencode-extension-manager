import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const hex = /^[0-9a-f]{40}$/;
function requireState(ok, message) {
  if (!ok) throw new Error(message);
}

export function affected(paths, inputs) {
  requireState(inputs.length && inputs.every(p => typeof p === "string" && p && !p.startsWith("/") &&
    !p.split("/").includes("..")), "Compatibility inputs must be repository-relative paths.");
  return paths.some(path => inputs.some(input => input.endsWith("/") ? path.startsWith(input) : path === input));
}


export function inputDigest(revision, inputs) {
  requireState(hex.test(revision), "Invalid compatibility revision.");
  affected([], inputs);
  // Git mode, path and object ID cover additions, removals and exact content without checkout conversion.
  const tree = execFileSync("git", ["--literal-pathspecs", "ls-tree", "-rz", revision, "--", ...inputs.map(p => p.endsWith("/") ? p.slice(0, -1) : p)]);
  requireState(tree.length > 0, "Compatibility scope contains no tracked inputs.");
  return createHash("sha256").update(tree).digest("hex");
}

function recordedAcceptance(gate, head, read, digest, hosts) {
  const record = gate.accepted;
  if (!record) return false;
  requireState(typeof record.by === "string" && record.by.trim() && Array.isArray(record.hosts) && record.hosts.length &&
    typeof record.evidence === "string" && record.evidence.split("/").every(part => /^[a-zA-Z0-9_.-]+$/.test(part)) &&
    !record.evidence.split("/").includes(".."), "Invalid recorded native acceptance.");
  return hosts.every(host => record.hosts.includes(host.version)) && record.inputsSha256 === digest(head, gate.inputs) &&
    createHash("sha256").update(read(record.evidence)).digest("hex") === record.evidenceSha256;
}

export async function validateVendors(read, getSource) {
  const pin = JSON.parse(read("src/shared/SOURCE.json"));
  requireState(pin.repository === "https://github.com/PixelQubed/opencode-extension-manager" && hex.test(pin.commit),
    "Unexpected Extension Manager source pin.");
  const files = ["core/jsonc-edit.ts", "core/options.ts", "gui/option-fields.ts"];
  requireState(Object.keys(pin.files).sort().join() === [...files].sort().join(), "Unexpected vendored interface.");
  for (const name of files) {
    const expected = pin.files[name];
    const local = read("src/shared/" + name);
    const source = await getSource(pin.commit, name);
    for (const bytes of [local, source]) {
      requireState(createHash("sha256").update(bytes).digest("hex") === expected, "Vendor source mismatch at " + name);
    }
  }
}

export function acceptedRun(run, policy, workflow, head) {
  return run.conclusion === "success" && run.status === "completed" && run.head_sha === head &&
    run.head_branch === policy.branch && ["push", "workflow_dispatch"].includes(run.event) &&
    run.head_repository?.full_name === policy.repository &&
    [".github/workflows/" + workflow, ".github/workflows/" + workflow + "@" + policy.branch].includes(run.path);
}

async function request(url) {
  const headers = { "User-Agent": "opencode-release-qualification" };
  if (new URL(url).hostname === "api.github.com" && process.env.GH_TOKEN) headers.Authorization = "Bearer " + process.env.GH_TOKEN;
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000), headers });
  requireState(response.ok, "Could not verify the compatibility input: HTTP " + response.status + " " + url);
  return response;
}

export async function qualify({ policy, plan, paths, read, getSource, runs, digest = inputDigest }) {
  requireState(plan.name === policy.package && hex.test(plan.head), "Compatibility source identity mismatch.");
  const result = [];
  for (const gate of policy.compatibility ?? []) {
    if (!affected(paths, gate.inputs)) { result.push([gate.id, "inputs unchanged"]); continue; }
    if (gate.id === "configurator-vendor") {
      await validateVendors(read, getSource);
      result.push([gate.id, "pinned provider bytes matched"]);
    } else if (recordedAcceptance(gate, plan.head, read, digest, policy.hosts)) {
      result.push([gate.id, gate.accepted.evidence]);
    } else {
      requireState(/^[\w-]+\.ya?ml$/.test(gate.workflow) && gate.workflow !== "publish.yml", "Invalid qualification workflow.");
      const accepted = (await runs(gate.workflow)).find(run => acceptedRun(run, policy, gate.workflow, plan.head));
      requireState(accepted, "Missing successful " + gate.workflow + " run for " + gate.id + " at " + plan.head);
      result.push([gate.id, accepted.html_url]);
    }
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const read = p => readFileSync(p);
  const policy = JSON.parse(read(join(".github", "npm-release", "policy.json")));
  if (process.argv[2] === "digest") {
    const gate = policy.compatibility.find(g => g.id === process.argv[3]);
    requireState(gate, "Select a compatibility gate from the package policy.");
    const head = execFileSync("git", ["rev-parse", "HEAD"], {encoding:"utf8"}).trim();
    console.log(inputDigest(head, gate.inputs));
    process.exit(0);
  }
  const sealed = read(process.env.RELEASE_PLAN);
  if (process.env.RELEASE_PLAN_SHA256) requireState(createHash("sha256").update(sealed).digest("hex") === process.env.RELEASE_PLAN_SHA256, "Plan digest differs.");
  const plan = JSON.parse(sealed);
  requireState(hex.test(plan.head) && (!plan.baseCommit || hex.test(plan.baseCommit)), "Invalid comparison revision.");
  const args = plan.baseCommit ? ["diff", "--no-renames", "--name-only", "-z", plan.baseCommit, plan.head, "--"]
    : ["ls-tree", "-r", "-z", "--name-only", plan.head];
  const paths = execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).split("\0").filter(Boolean);
  const result = await qualify({policy, plan, paths, read,
    getSource: async (commit, name) => Buffer.from(await (await request(
      "https://raw.githubusercontent.com/PixelQubed/opencode-extension-manager/" + commit + "/src/" + name)).arrayBuffer()),
    runs: async workflow => {
      const url = "https://api.github.com/repos/" + policy.repository + "/actions/workflows/" + workflow +
        "/runs?head_sha=" + plan.head + "&per_page=100";
      for (let count = 0; count < 9; count++) {
        const rows = (await (await request(url)).json()).workflow_runs;
        if (rows.some(row => acceptedRun(row, policy, workflow, plan.head)) ||
            rows.length && rows.every(row => row.status === "completed") || count === 8) return rows;
        await new Promise(done => setTimeout(done, 15000));
      }
    }
  });
  console.log(JSON.stringify(result));
}
