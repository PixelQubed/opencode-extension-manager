# Publishing 0.2.0-rc.2

Nothing here has been run against the registry. Publishing, pushing and merging each need the owner's approval.

## The candidate

| Item | Value |
| --- | --- |
| Package | `@pixelqubed/opencode-extension-manager` |
| Version | `0.2.0-rc.2` (pre-release; the workflow publishes it under `next`) |
| Source commit | `4ca1e7499836b65740700aa8532b2d8c0d9c59ed` on `chore/rc2-release-qualification` (later commits change only `docs/` and the workflow, neither of which is packaged) |
| Tarball | `pixelqubed-opencode-extension-manager-0.2.0-rc.2.tgz`, 59 files, 252.9 kB packed, 904.8 kB unpacked |
| SHA-256 (local pack) | `6ded4aa4b5c4f3ff15c86abf041523f17e3a47247db5df36f8d9e41af550c427` |
| npm shasum (local pack) | `536336156dd574d0eddecaec5ca37c2f020e0d87` |
| npm integrity (local pack) | `sha512-+PBNcKw7CSG+CW4Je67f+i+BKPuMmuOk+Zren0OkU9jB6xD9XOh7lWDZujpnXP1A+ZD//CiPapsFxYOxS6ns3g==` |
| Evidence | [rc.2 qualification](qualification.md#release-candidate-020-rc2-2026-12-05) |

The local values come from Windows (Node 26.14.0, npm 11.21.3). The workflow packs the same commit on Linux with
Node 24 and npm 11.21.3. The file contents are identical, but gzip output can differ between Node builds, so the
Linux tarball's hash is the one that is published. For this commit the two were identical. The qualify job prints it, and the publish job checks it.

## How the workflow publishes

`.github/workflows/publish.yml` runs only when dispatched by hand and has two jobs:

| Job | Runs | Rights | Does |
| --- | --- | --- | --- |
| `qualify` | every dispatch, any branch | `contents: read` | `npm ci --ignore-scripts`, an esbuild binary check, `bun run check`, a check that the Linux build reproduces the committed `dist/` bundle byte for byte, `npm audit --omit=dev`, `scripts/pack.mjs`, `scripts/verify-pack.mjs` (inventory, manifest, optional expected SHA-256), and a check that the version is not on npm yet. Uploads the tarball. |
| `publish` | only with **publish** ticked, only on `main` | `id-token: write` in the `npm-publish` environment | Downloads the qualified tarball, checks its SHA-256 against the qualify job's output, and runs `npm publish --tag next --access public --ignore-scripts`. It never checks out or runs repository code. |

Trusted publishing is configured on npm for `PixelQubed/opencode-extension-manager`, workflow `publish.yml` and
environment `npm-publish`. These names must not change.

## Steps (owner)

1. **Qualify on Linux, without publishing.** Push the branch and dispatch the workflow on it with **publish**
   unticked:

   ```powershell
   git push -u origin chore/rc2-release-qualification
   ```

   ```powershell
   gh workflow run publish.yml --ref chore/rc2-release-qualification -f publish=false
   ```

   Every step of `qualify` must pass. Note the SHA-256 the run summary shows. If it fails, stop.

   **Done** in run [47480804937](https://github.com/PixelQubed/opencode-extension-manager/actions/runs/47480804937)
   on `0a89546`. Every qualify step passed, and the Linux SHA-256 equalled the local one,
   `6ded4aa4b5c4f3ff15c86abf041523f17e3a47247db5df36f8d9e41af550c427`.

2. **Merge into `main`** (review the branch first). A fast-forward keeps the qualified commits:

   ```powershell
   git switch main
   ```

   ```powershell
   git merge --ff-only chore/rc2-release-qualification
   ```

   ```powershell
   git push origin main
   ```

3. **Publish** from `main`, giving the SHA-256 from step 1 so the run publishes only those exact bytes:

   ```powershell
   gh workflow run publish.yml --ref main -f publish=true -f sha256=<sha256 from step 1>
   ```

   Approve the `npm-publish` environment if it asks.

4. **Check the registry.** Allow a few minutes for processing:

   ```powershell
   npm view @pixelqubed/opencode-extension-manager@0.2.0-rc.2 dist.integrity dist-tags --prefer-online
   ```

   `next` must read `0.2.0-rc.2`. `latest` stays at `0.2.0-rc.1` (npm set it to the package's first version).
   Move `latest` only when a stable release exists.

5. **Tag the release:**

   ```powershell
   git tag v0.2.0-rc.2 <the main commit the workflow ran on>
   ```

   ```powershell
   git push origin v0.2.0-rc.2
   ```

If something is wrong after publishing: `npm deprecate @pixelqubed/opencode-extension-manager@0.2.0-rc.2 "<reason>"`.
`npm unpublish` is possible only within 72 hours, and the version number can never be reused.

## Upgrading the live installation (separate approval)

The procedure is the one qualified for rc.1, with the new version:

1. Close OpenCode Desktop.
2. Check that no Desktop profile has a pending update, because its installer closes every Desktop.
3. Replace only the manager's line in `%USERPROFILE%\.config\opencode\opencode.json`, keeping a copy of the file.
   The new line is `@pixelqubed/opencode-extension-manager@0.2.0-rc.2`, or the `file:///…` URL that
   `scripts/install-local.mjs` prints.
4. Start Desktop.

To roll back, put the previous line back and restart.
