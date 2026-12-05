/**
 * Descriptors bundled with the manager. Each was checked against the code and documentation of the versions it
 * names; see docs/configuration.md for how to add one.
 */
import antigravity from "./opencode-antigravity-acp.json"
import dcp from "./opencode-dcp.json"
import tokenUsage from "./opencode-token-usage.json"

export const BUNDLED: readonly unknown[] = [dcp, tokenUsage, antigravity]
