# Publishing 1.1.1

Nothing here has been run against the registry. Publishing needs the owner's approval. The work is merged into `main`
and tagged `v1.1.1`.

## The release

| Item | Value |
| --- | --- |
| Package | `@pixelqubed/opencode-extension-manager` |
| Version | `1.1.1`, a stable version: the workflow publishes it under `latest` |
| Source | `main`, at or after the commit tagged `v1.1.1` (the merge commit `633fb1b`) |
| Tarball | `pixelqubed-opencode-extension-manager-1.1.1.tgz`, produced by `scripts/pack.mjs` |
| SHA-256 | Not recorded yet: take it from the Linux qualify run of 1.1.1 (step 1). Commits that change only `docs/` do not change the tarball. |
| Evidence | [1.x interface checks](qualification.md#interface-checks-for-1x-6-december-2026). The milestone record for the earlier candidates is unchanged. |

The Windows and Linux packs hold the same files, but gzip output can differ between Node builds, so the Linux
tarball's hash is the one that is published. The qualify job prints it and the publish job checks it.

## How the workflow publishes

`.github/workflows/publish.yml` runs only when dispatched by hand and has two jobs:

| Job | Runs | Rights | Does |
| --- | --- | --- | --- |
| `qualify` | every dispatch, any branch | `contents: read` | `npm ci --ignore-scripts`, an esbuild binary check, `bun run check`, a check that the Linux build reproduces the committed `dist/` bundle byte for byte, `npm audit --omit=dev`, `scripts/pack.mjs`, `scripts/verify-pack.mjs` (inventory, manifest, optional expected SHA-256), and a check that the version is not on npm yet. Uploads the tarball. |
| `publish` | only with **publish** ticked, only on `main` | `id-token: write` in the `npm-publish` environment | Downloads the qualified tarball, checks its SHA-256 against the qualify job's output, and runs `npm publish --access public --ignore-scripts` with the dist-tag `scripts/verify-pack.mjs` chose (`latest` for a version without a hyphen, `next` for a pre-release). It never checks out or runs repository code. |

Trusted publishing is configured on npm for `PixelQubed/opencode-extension-manager`, workflow `publish.yml` and
environment `npm-publish`. These names must not change.

## Steps (owner)

1. **Qualify on Linux, without publishing.** Dispatch the workflow on `main` with **publish** unticked:

   ```powershell
   gh workflow run publish.yml --ref main -f publish=false
   ```

   Every step of `qualify` must pass, including the check that the Linux build reproduces the committed `dist/` bundle
   byte for byte and that `1.1.1` is not on npm yet. Note the SHA-256 the run summary shows. If it fails, stop. Not run
   yet for 1.1.1: the earlier run for 1.1.0 does not count, because the version and the bundle changed.

2. **Merge into `main`.** Done: `feat/discover-infinite-scroll` and `chore/rc2-release-qualification` are both merged,
   so the publish job, which runs only on `main`, sees the same commits.

3. **Publish** from `main`, giving the SHA-256 from the qualify run so the run publishes only those exact bytes:

   ```powershell
   gh workflow run publish.yml --ref main -f publish=true -f sha256=<sha256 from the qualify run>
   ```

   Approve the `npm-publish` environment if it asks.

4. **Check the registry.** Allow a few minutes for processing:

   ```powershell
   npm view @pixelqubed/opencode-extension-manager@1.1.1 dist.integrity dist-tags --prefer-online
   ```

   `latest` must read `1.1.1`. `next` still reads `0.2.0-rc.2`; leave it or move it, as you prefer.

5. **Tag.** `v1.1.1` already exists on the merge commit `633fb1b` and is pushed. Move it only if the published commit
   is a different one.

If something is wrong after publishing: `npm deprecate @pixelqubed/opencode-extension-manager@1.1.1 "<reason>"`.
`npm unpublish` is possible only within 72 hours, and the version number can never be reused.

## Upgrading the live installation (separate approval)

1. Close OpenCode Desktop.
2. Check that no Desktop profile has a pending update, because its installer closes every Desktop.
3. Replace only the manager's line in `%USERPROFILE%\.config\opencode\opencode.json`, keeping a copy of the file.
   The new line is `@pixelqubed/opencode-extension-manager@1.1.1`, or the `file:///…` URL that
   `scripts/install-local.mjs` prints.
4. Start Desktop.

To roll back, put the previous line back and restart.
