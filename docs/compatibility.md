# Compatibility and limitations

Extension Manager 1.3.0 added a read-only terminal browser alongside the Desktop manager.
Use `/extensions` to browse and `/plugins` to check the current terminal. Installation, updates and
other package changes in Extension Manager require Desktop. See [qualification](qualification.md)
for the earlier Desktop milestones.

## Platforms

| Platform | OpenCode | Status |
| --- | --- | --- |
| Windows 11 Pro 10.0.26200, x64 | Desktop and CLI 2.4.5 | Qualified (M4, M5). The 1.x interface was checked by hand in an isolated Desktop, not re-qualified milestone by milestone. |
| Windows 11 Pro 10.0.26200, x64 | Desktop and CLI 2.4.4 | Qualified (M1–M3); not re-run for 0.2.0-rc.1 |
| Windows | Desktop 2.5.1 | Smoke tested |
| Windows | TUI 2.4.4, 2.4.5 and 2.5.1 | Tested the terminal menu in isolated profiles |
| macOS, Linux | any | Interfaces unverified. Linux checks cover builds and tests. |
| All platforms | OpenCode V1 | Unsupported |

## Known limitations

- README images are requested by the window itself. Private, numeric and local-network hosts are refused, but a
  redirect or a name that resolves privately is not caught, and the image host sees your address. See
  [SECURITY.md](../SECURITY.md).
- Messages produced in the main process (mutation results, catalogue errors) are English only. The page's own
  labels are localised.
- The server loads its plugin list lazily. Right after Desktop starts, statuses can read "unknown" until the first
  list arrives. Use the refresh button to update them.
- A fresh npm install takes the server about 40–50 s to load. The manager waits up to 150 s before reporting the
  runtime stage as unconfirmed.
- Enable and disable need the plugin's runtime id. The manager records each id while the plugin is loaded. If a
  plugin has never loaded in the current configuration, its switch stays disabled with an explanation.
- Tested on Windows only (see Platforms). The Desktop GUI plugin API is experimental, so a newer OpenCode may change
  it.
- Rollback history keeps hidden values masked. Restoring an earlier value keeps each secret that is still in the file
  at the same place; a secret that was removed or moved since must be typed again.
- `OPENCODE_CONFIG_DIR` set for the server but not for Desktop: the plugin list is then edited in the default folder,
  which the server does not read (covered by unit tests only).
- Installing from Git accepts GitHub and GitLab only, and is qualified with a public GitHub repository pinned to a
  commit. Private repositories depend on your Git credentials and are not tested.
- Screen-reader speech has not been tested.
