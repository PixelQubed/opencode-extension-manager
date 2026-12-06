/**
 * The bridge between the manager's window page and its main process. Inputs are validated field by field; results
 * are JSON values typed by src/types.ts on both sides.
 */
import { Ipc } from "@opencode/plugin/gui"
import { Schema } from "effect"

const Key = Schema.Struct({ key: Schema.String, spec: Schema.String })

const Policy = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("exact"), version: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("installed") }),
  Schema.Struct({ kind: Schema.Literal("latest") }),
  Schema.Struct({ kind: Schema.Literal("range"), range: Schema.String }),
])

export const Manager = Ipc.define({
  id: "extension-manager.manager",
  methods: {
    snapshot: { input: Schema.Struct({ scope: Schema.optional(Schema.String) }), output: Schema.Json },
    projects: { output: Schema.Json },
    checkUpdates: { input: Schema.Struct({ refresh: Schema.Boolean }), output: Schema.Json },
    search: {
      input: Schema.Struct({
        query: Schema.String,
        /** A source id, or `all`. */
        source: Schema.String,
        category: Schema.optional(Schema.String),
        generation: Schema.optional(Schema.Literals(["v2", "desktop"])),
        sort: Schema.optional(Schema.Literals(["score", "downloads", "stars", "trending", "updated"])),
        refresh: Schema.optional(Schema.Boolean),
        /** How many results the caller already has; the answer is the next page after them. */
        offset: Schema.optional(Schema.Number),
      }),
      output: Schema.Json,
    },
    detail: { input: Schema.Struct({ name: Schema.String, refresh: Schema.Boolean }), output: Schema.Json },
    intelligence: { input: Schema.Struct({ name: Schema.String, version: Schema.optional(Schema.String), key: Schema.optional(Schema.String), scope: Schema.optional(Schema.String) }), output: Schema.Json },
    install: { input: Schema.Struct({ name: Schema.String, version: Schema.String }), output: Schema.Json },
    /** `self` confirms removing the manager itself; without it the manager refuses. */
    remove: { input: Schema.Struct({ key: Schema.String, spec: Schema.String, self: Schema.optional(Schema.Boolean) }), output: Schema.Json },
    setVersion: { input: Schema.Struct({ key: Schema.String, spec: Schema.String, version: Schema.String }), output: Schema.Json },
    revert: { input: Schema.Struct({ key: Schema.String, spec: Schema.String, previous: Schema.String }), output: Schema.Json },
    update: { input: Schema.Struct({ key: Schema.String, spec: Schema.String, version: Schema.String }), output: Schema.Json },
    /** `self` confirms disabling the manager itself; without it the manager refuses. */
    setEnabled: { input: Schema.Struct({ id: Schema.String, enabled: Schema.Boolean, self: Schema.optional(Schema.Boolean) }), output: Schema.Json },
    clearCache: { output: Schema.Boolean },
    setPolicy: { input: Schema.Struct({ key: Schema.String, spec: Schema.String, policy: Policy }), output: Schema.Json },
    previewPolicy: { input: Schema.Struct({ key: Schema.String, spec: Schema.String, policy: Policy }), output: Schema.Json },
    setAutoUpdate: { input: Schema.Struct({ key: Schema.String, spec: Schema.String, enabled: Schema.Boolean }), output: Schema.Json },
    optionsInfo: { input: Key, output: Schema.Json },
    revealOptions: { input: Key, output: Schema.Json },
    /** How a plugin is configured: descriptor, settings files per scope, environment variables. Read-only. */
    settings: { input: Key, output: Schema.Json },
    revealSettings: { input: Schema.Struct({ key: Schema.String, spec: Schema.String, target: Schema.String, scope: Schema.String }), output: Schema.Json },
    /** `value` null empties the file's settings; `base` is what the editor opened with (null for none). */
    setSettings: {
      input: Schema.Struct({ key: Schema.String, spec: Schema.String, target: Schema.String, scope: Schema.String, value: Schema.Json, base: Schema.Json }),
      output: Schema.Json,
    },
    /** `value` null removes the options; `base` is what the editor opened with (null for none). */
    setOptions: { input: Schema.Struct({ key: Schema.String, spec: Schema.String, value: Schema.Json, base: Schema.Json }), output: Schema.Json },
    /** `server` also restarts the background server with `opencode service restart`. */
    restart: { input: Schema.Struct({ reason: Schema.String, whenIdle: Schema.Boolean, server: Schema.Boolean }), output: Schema.Json },
    cancelRestart: { output: Schema.Json },
    /** The sources with the outcome of their last read. */
    sources: { output: Schema.Json },
    addSource: { input: Schema.Struct({ kind: Schema.Literals(["manifest", "git"]), url: Schema.String, label: Schema.String, local: Schema.optional(Schema.Boolean) }), output: Schema.Json },
    updateSource: {
      input: Schema.Struct({ id: Schema.String, label: Schema.optional(Schema.String), url: Schema.optional(Schema.String), enabled: Schema.optional(Schema.Boolean), local: Schema.optional(Schema.Boolean) }),
      output: Schema.Json,
    },
    removeSource: { input: Schema.Struct({ id: Schema.String }), output: Schema.Json },
    refreshSource: { input: Schema.Struct({ id: Schema.String }), output: Schema.Json },
    /** The commit a Git spec names now, for a pinned install; reads the host's API, installs nothing. */
    pinGit: { input: Schema.Struct({ spec: Schema.String }), output: Schema.Json },
    installGit: { input: Schema.Struct({ spec: Schema.String }), output: Schema.Json },
    /** A package's declared icon as a validated `data:` URL, or null; `version` empty means the latest. */
    icon: { input: Schema.Struct({ name: Schema.String, version: Schema.String }), output: Schema.Json },
    /** A listed plugin's deprecation, install scripts, archived flag and newest publication date; fields are empty when unknown. */
    signals: { input: Schema.Struct({ name: Schema.String }), output: Schema.Json },
  },
  events: {
    /** Something the list shows may have changed: the config, the server's plugins, or a restart or update status. */
    changed: Schema.Struct({ at: Schema.Number }),
  },
})
