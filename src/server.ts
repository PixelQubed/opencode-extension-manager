import { Plugin } from "@opencode/plugin"

/**
 * Server part. It runs nothing: package work happens in the Desktop app's main process (see src/main). Its only job
 * is to give the plugin a stable id, `extension-manager`, which the GUI part inherits wherever the package is
 * installed from (npm, a local directory or a `file:` URL).
 */
export default Plugin.define({
  id: "extension-manager",
  setup() {
    return
  },
})
