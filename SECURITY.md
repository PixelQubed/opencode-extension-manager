# Security

## Reporting a problem

Please do not put details of a vulnerability in a public issue. Use GitHub's private vulnerability reporting for this
repository (the Security tab) if it is offered; otherwise open an issue that asks for a private channel and says
nothing more than that.

## What the manager does and does not do

- It never installs, updates, removes or loads a plugin without a confirmation that names the package and version.
- Network requests from the main process go through one guarded client: HTTPS only, public addresses only, validated
  DNS answers pinned, no redirects, a 16 MiB cap. Package icons must be PNG, JPEG, GIF or WebP by their own bytes and
  at most 256 KiB; SVG is refused.
- README Markdown is parsed, never injected as HTML. The window itself requests README images, and only from public
  `https:` names (no IP addresses, ports, credentials or local-network names) or from the package's own repository.
- Settings secrets are masked in the window and never copied into the rollback history.
- It ships one dependency, `jsonc-parser`. `@opencode/plugin` and `effect` are optional peers that OpenCode supplies.

See [Plugin sources](docs/sources.md) for the exact network boundary and
[the qualification record](docs/qualification.md#security-review-of-the-1x-changes) for what was reviewed and what was not.

## Known limits

- An image address that redirects, or a public name that resolves to a private address, is not caught by the window's
  check. The request carries no referrer, but the image host sees the reader's address and may receive its own cookies.
- The manager cannot make a plugin it installs safe: a plugin runs with OpenCode's permissions once loaded. Read the
  report and the package before confirming.
