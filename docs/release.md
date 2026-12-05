# Publishing 0.2.0-rc.1

Nothing here has been run. Every step below needs the owner's approval, and the owner runs the steps that publish,
push or change the live installation.

## The candidate

| Item | Value |
| --- | --- |
| Package | `@pixelqubed/opencode-extension-manager` |
| Version | `0.2.0-rc.1` (pre-release; publish under the `next` tag, never `latest`) |
| Source commit | `e7df0bb3fcff9ee2132de100da222aa7baf3d1e9` on `feat/extension-manager` (later commits change `docs/` only, which is not packaged) |
| Tarball | `release/pixelqubed-opencode-extension-manager-0.2.0-rc.1.tgz`, 59 files, 252.6 kB |
| SHA-256 | `dd8fcdd092cb00c8e2ba085e5907ac4c0e911f02a9a3eca42252ad08f8442de1` |
| npm shasum | `e557053d73d0fa49c50141cf1b9b1dad4e3ed223` |
| npm integrity | `sha512-I5S6JdmOMGNQq1b6lN97Kvp9Q2sKVJy6SM9RC4gue8TbMnNi/6CTP7POgOOZylsY5zV0y+XGWwwF17s+u0N6cQ==` |
| Evidence | [Milestone 5 qualification](qualification.md#milestone-5-release-candidate-020-rc1-2026-12-05) |

## Decide first

1. **Approve the candidate** as recorded above.
2. **Repository.** The project has no Git remote. README images and links to `docs/` resolve on GitHub but not on
   npm's page. To publish the repository first, create it, push the branch, and consider adding `repository` and
   `homepage` to `package.json`. That changes the package, so pack again and re-check the hash.
3. **The Git test repository** [PixelQubed/oxm-git-test-plugin](https://github.com/PixelQubed/oxm-git-test-plugin)
   is public. Keep it for future Git-install checks, or delete it with `gh repo delete PixelQubed/oxm-git-test-plugin`.

## Publish (owner)

1. Tag the source and rebuild the tarball from the tag. The hash must equal the SHA-256 above. If it differs, stop.

   ```powershell
   git tag v0.2.0-rc.1 e7df0bb3fcff9ee2132de100da222aa7baf3d1e9
   ```

   ```powershell
   node scripts/pack.mjs v0.2.0-rc.1
   ```

2. Confirm the account, which must be `pixelqubed`:

   ```powershell
   npm whoami
   ```

3. Publish the exact tarball (npm asks for the second factor if the account has one):

   ```powershell
   npm publish ./release/pixelqubed-opencode-extension-manager-0.2.0-rc.1.tgz --tag next --access public
   ```

   Keep the `./`: without it npm reads `release/…` as a GitHub repository.

4. Check what the registry holds. The integrity must equal the value above:

   ```powershell
   npm view @pixelqubed/opencode-extension-manager@0.2.0-rc.1 dist.integrity dist-tags
   ```

5. Install it in the isolated profile, not the live one, and confirm it loads:

   ```powershell
   pwsh -NoProfile -File .qualification\iso-env.ps1 .qualification\desktop\cli\2.4.5-x64\opencode-cli.exe plugin add @pixelqubed/opencode-extension-manager@0.2.0-rc.1
   ```

If something is wrong after publishing: `npm deprecate @pixelqubed/opencode-extension-manager@0.2.0-rc.1 "<reason>"`.
`npm unpublish` is possible only within 72 hours, and the version number can never be reused.

## Upgrade the live installation (separate approval)

The live config loads 0.1.0 from
`file:///C:/Users/PixelQubed/AppData/Local/opencode-extension-manager/0.1.0-4bd12c2d/node_modules/opencode-extension-manager`.

1. Close OpenCode Desktop. Check that no Desktop profile has a pending update: its installer closes every Desktop.
2. Either install the candidate standalone, which prints a new `file:///…` URL:

   ```powershell
   node scripts/install-local.mjs .\release\pixelqubed-opencode-extension-manager-0.2.0-rc.1.tgz
   ```

   or use npm once published (`@pixelqubed/opencode-extension-manager@0.2.0-rc.1`).
3. Replace only the manager's line in `%USERPROFILE%\.config\opencode\opencode.json` with the new entry, keeping a
   copy of the file. Start Desktop and open **Settings → Plugin manager**.
4. **Rollback:** put the 0.1.0 line back and restart Desktop. The 0.1.0 folder is kept. This path was qualified in
   isolation in both directions.

## Merge and push (separate approval)

The work is on `feat/extension-manager`, committed locally only. Merging into `main`, pushing and publishing are
each separate decisions.
