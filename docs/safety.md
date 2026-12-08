# Safety model

How the manager handles changes. To report a vulnerability, and for what the manager cannot protect you from, see
[SECURITY.md](../SECURITY.md).

- **Nothing runs without your confirmation.** Every install, version change, update and removal opens a confirm
  dialog that names the exact package and version first. Searching, reading details and checking for updates are
  read-only, and none of them installs or loads code.
- **Updates are opt-in.** "Check for updates" only reports, and each update is a separate action you confirm. A plugin
  updates by itself only when you switch on "Update when idle" for it (and the manager's `idleUpdates` option is on),
  and then only while no session runs.
- **Exact pins stay exact.** A new install is added as `name@<exact version>`. Updating an exact pin moves it to
  another exact version. Entries without a pin are updated through the server's own update route.
- **Local references are respected.** A local plugin (a `file://` URL or a path) is never rewritten. Removing one
  removes only its config entry, never its directory.
- **Official mechanisms only.** The manager uses `opencode plugin add|remove`, the server's `/api/plugin`,
  `/api/plugin/check` and `/api/plugin/update` routes, and the documented `-<id>` disable directive in your config.
  Config edits change a single JSONC node, keep comments and formatting, are atomic, and are refused if the file
  changed since it was read.
- **Honest status.** Each change reports three stages: the command, the config and the runtime. If the server has
  not confirmed a change, the runtime stage shows "unconfirmed", never success. A failed version change offers
  Revert.
- **It protects itself.** The manager will not remove or disable itself without an explicit, separate choice that
  names the way back.
- **READMEs are inert.** A README is rendered from a parsed tree, never as HTML. Its images load only from `https:`
  addresses (never IP addresses, ports or local-network names) or from the package's own repository, lazily and without
  a referrer; links open only when clicked. See [SECURITY.md](../SECURITY.md) for the full boundary and how to report a
  problem.
- **One dependency.** The package ships only `jsonc-parser`; OpenCode supplies `@opencode/plugin` and `effect`.

## Reports and remote requests

Reports distinguish package declarations from runtime observations, identify possible overlap without asserting a
conflict, and show the evidence and limitations behind maintenance and alternative rankings. See
[Intelligence](intelligence.md).

Remote metadata requests refuse redirects and private or reserved network destinations and pin validated DNS answers.
Explicitly authorised loopback manifest catalogues remain available. See [Plugin sources](sources.md) for the exact
boundary and limitations.
