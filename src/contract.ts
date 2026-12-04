/**
 * The bridge between the manager's window page and its main process. Inputs are validated field by field; results
 * are JSON values typed by src/types.ts on both sides.
 */
import { Ipc } from "@opencode/plugin/gui"
import { Schema } from "effect"

const Key = Schema.Struct({ key: Schema.String, spec: Schema.String })

export const Manager = Ipc.define({
  id: "extension-manager.manager",
  methods: {
    snapshot: { output: Schema.Json },
    checkUpdates: { input: Schema.Struct({ refresh: Schema.Boolean }), output: Schema.Json },
    search: {
      input: Schema.Struct({
        query: Schema.String,
        source: Schema.Literals(["opendock", "npm"]),
        category: Schema.optional(Schema.String),
        generation: Schema.optional(Schema.Literals(["v2", "desktop"])),
        sort: Schema.optional(Schema.Literals(["score", "downloads", "stars", "trending", "updated"])),
        refresh: Schema.optional(Schema.Boolean),
      }),
      output: Schema.Json,
    },
    detail: { input: Schema.Struct({ name: Schema.String, refresh: Schema.Boolean }), output: Schema.Json },
    install: { input: Schema.Struct({ name: Schema.String, version: Schema.String }), output: Schema.Json },
    remove: { input: Key, output: Schema.Json },
    setVersion: { input: Schema.Struct({ key: Schema.String, spec: Schema.String, version: Schema.String }), output: Schema.Json },
    revert: { input: Schema.Struct({ key: Schema.String, spec: Schema.String, previous: Schema.String }), output: Schema.Json },
    update: { input: Schema.Struct({ key: Schema.String, spec: Schema.String, version: Schema.String }), output: Schema.Json },
    setEnabled: { input: Schema.Struct({ id: Schema.String, enabled: Schema.Boolean }), output: Schema.Json },
    clearCache: { output: Schema.Boolean },
  },
})
