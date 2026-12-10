# Releasing

The default branch uses [GitHub Actions](../.github/workflows/publish.yml) and its [package policy](../.github/npm-release/policy.json). A `fix:` or `perf:` commit requests a patch, `feat:` requests a minor release, and a breaking change requests a major. Ordinary development leaves version calculation, tags and the GitHub Release to CI.

Dispatch `plan` for a read-only qualification. Once the package maintainer activates the policy and `NPM_RELEASE_ENABLED` on the protected branch, an eligible change builds the locked project, checks the tarball, publishes to `next`, installs the exact public version on the supported hosts and promotes it after acceptance. The `beta` and `dev` channels need an explicit dispatch. The protected environment is `npm-publish`. Configure direct-publish and dist-tag permissions independently in npm.

When a run fails, inspect the candidate SHA, integrity, source and prior channel. Rerun the original revision for incomplete publication or finalisation. To restore a previous stable channel, dispatch `rollback` for its exact defective version. A failed candidate remains immutable. Preserve existing Git tags and source provenance when advancing the release baseline.

Consult the [previous release record](https://github.com/PixelQubed/opencode-extension-manager/blob/7434a1f5867f2433759130921d1ebbf7011056a1/docs/release.md) for the project's historical acceptance evidence and version-specific decisions.
