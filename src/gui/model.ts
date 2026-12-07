/**
 * Window state shared by the settings page and the dialogs: the manager's state, update checks and the one change
 * that may run at a time. Every change goes to the main process; the result replaces the local state.
 *
 * The state stays current without a refresh button: main sends `changed` when the config, the server's plugins or
 * a restart or update status may have changed, and while anything is loading or a restart waits the window also
 * re-reads every 2 seconds.
 */
import { createSignal } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import { parseSpec } from "../core/spec"
import { Manager } from "../contract"
import type { ManagerState, Mutation, PluginSignals, RestartStatus, UpdateCheck } from "../types"
import { stagesLine } from "./format"

const bridgeOf = (ctx: Context) => ctx.main(Manager)
export type Bridge = ReturnType<typeof bridgeOf>

export type UpdateInfo = UpdateCheck["items"][number]

export function createModel(ctx: Context) {
  const bridge = bridgeOf(ctx)
  const [state, setState] = createSignal<ManagerState>()
  const [error, setError] = createSignal("")
  const [loading, setLoading] = createSignal(false)
  const [busy, setBusy] = createSignal("")
  const [updates, setUpdates] = createSignal<ReadonlyMap<string, UpdateInfo>>(new Map())
  const [checkedAt, setCheckedAt] = createSignal(0)
  const [checking, setChecking] = createSignal(false)
  const [checkError, setCheckError] = createSignal("")
  const [scope, setScopeSignal] = createSignal("")
  const [projects, setProjects] = createSignal<readonly { id: string; directory: string }[]>([])
  const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

  let reading: Promise<void> | undefined
  let again = false
  /** Re-reads the state; overlapping requests collapse into one more read. */
  function refresh(): Promise<void> {
    if (reading) {
      again = true
      return reading
    }
    setLoading(true)
    reading = (async () => {
      do {
        again = false
        try {
          const next = (await bridge.snapshot({ scope: scope() || undefined })) as unknown as ManagerState
          setState(next)
          setError("")
        } catch (cause) {
          setError(message(cause))
        }
      } while (again)
    })().finally(() => {
      reading = undefined
      setLoading(false)
      schedule()
    })
    return reading
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  /** Polls while the server is still catching up with something, as a fallback for a missed event. */
  function schedule() {
    clearTimeout(timer)
    const current = state()
    const waiting = current && (current.entries.some((entry) => entry.status === "loading") || current.restart.state === "waiting")
    if (waiting) timer = setTimeout(() => void refresh(), 2_000)
  }

  let following = false
  /** Starts following main's `changed` event and loads the projects; safe to call more than once. */
  function follow() {
    if (following) return
    following = true
    bridge.on("changed", () => void refresh())
    void bridge.projects().then(
      (list) => setProjects(list as unknown as { id: string; directory: string }[]),
      () => setProjects([]),
    )
  }

  function setScope(next: string) {
    setScopeSignal(next)
    void refresh()
  }

  /**
   * Restarts OpenCode Desktop now, or when no session runs. Main refuses while anything runs unless `whenIdle`.
   */
  async function restart(whenIdle: boolean, reason = "requested", server = false) {
    try {
      const status = (await bridge.restart({ reason, whenIdle, server })) as unknown as RestartStatus
      if (status.error) {
        ctx.toast.show({
          title: status.error,
          variant: "error",
          duration: 12_000,
          // A restart already waiting for idle needs no second "when idle".
          actions: whenIdle || status.state === "waiting" ? undefined : [{ label: ctx.t("restart.whenIdle"), run: () => void restart(true, reason, server) }],
        })
      }
      else if (status.state === "waiting") ctx.toast.show({ title: ctx.plural("restart.waiting", status.running), variant: "default" })
      await refresh()
    } catch (cause) {
      ctx.toast.show({ title: message(cause), variant: "error", duration: 10_000 })
    }
  }

  async function cancelRestart() {
    await bridge.cancelRestart().catch(() => undefined)
    await refresh()
  }

  /** Read-only: the server's own check plus npm's latest versions. Never installs anything. */
  async function checkUpdates(refreshCatalogue = true) {
    if (checking()) return
    setChecking(true)
    try {
      const result = (await bridge.checkUpdates({ refresh: refreshCatalogue })) as unknown as UpdateCheck
      setUpdates(new Map(result.items.map((item) => [item.key, item])))
      setCheckedAt(result.checkedAt)
      setCheckError(result.error)
    } catch (cause) {
      setCheckError(message(cause))
    } finally {
      setChecking(false)
    }
  }

  /**
   * Runs one change the owner confirmed. The result's own sentence is shown, with the command, config and runtime
   * outcomes; a change that can be undone offers Revert.
   */
  async function mutate(label: string, run: (bridge: Bridge) => Promise<unknown>, quiet = false, restartAfter = false): Promise<Mutation | undefined> {
    const result = await change(label, run, quiet)
    if (result?.ok && restartAfter) await restart(true, "after a change")
    // A change can make an earlier "up to date" wrong (a downgrade, say); once a check has run, it is repeated from
    // the cache, still read-only, so the page never shows a stale verdict.
    if (result && checkedAt()) await checkUpdates(false)
    return result
  }

  async function change(label: string, run: (bridge: Bridge) => Promise<unknown>, quiet: boolean): Promise<Mutation | undefined> {
    if (busy()) {
      ctx.toast.show({ title: ctx.t("busy"), variant: "error" })
      return undefined
    }
    setBusy(label)
    const toast = quiet ? undefined : ctx.toast.show({ title: label, variant: "loading", persistent: true })
    try {
      const result = (await run(bridge)) as unknown as Mutation
      // The result's state is global; keep the project scope when one is shown.
      if (scope()) void refresh()
      else setState(result.state)
      toast?.dismiss()
      const revertable = !result.ok && result.revert
      ctx.toast.show({
        title: result.message,
        description: stagesLine(ctx.t, result),
        variant: result.ok ? "success" : "error",
        duration: result.ok ? undefined : 12_000,
        actions: revertable
          ? [{ label: ctx.t("result.revert"), run: () => void revert(result) }]
          : undefined,
      })
      return result
    } catch (cause) {
      toast?.dismiss()
      ctx.toast.show({ title: message(cause), variant: "error", duration: 12_000 })
      return undefined
    } finally {
      setBusy("")
    }
  }

  /** Puts back the spec a failed version change replaced, on the entry the failure reported. */
  async function revert(result: Mutation) {
    const previous = parseSpec(result.revert)
    const entry = (state() ?? result.state).entries.find((candidate) => candidate.kind === "npm" && previous.kind === "npm" && candidate.name === previous.name)
    if (!entry) return
    await mutate(ctx.t("result.revert"), (b) => b.revert({ key: entry.key, spec: entry.spec, previous: result.revert }))
  }

  /** Plugin icons by name@version: a validated data: URL, or "" when the package declares none. Asked once each. */
  const icons = new Map<string, Promise<string>>()
  function icon(name: string, version: string): Promise<string | undefined> {
    const key = `${name}@${version}`
    let pending = icons.get(key)
    if (!pending) {
      pending = bridge.icon({ name, version }).then(
        (answer) => (typeof answer === "string" ? answer : ""),
        () => "",
      )
      icons.set(key, pending)
    }
    return pending.then((url) => url || undefined)
  }

  /** Row signals by package name: asked once each, and "no signals" when the question fails. */
  const signalsByName = new Map<string, Promise<PluginSignals | undefined>>()
  function signals(name: string): Promise<PluginSignals | undefined> {
    let pending = signalsByName.get(name)
    if (!pending) {
      pending = bridge.signals({ name }).then(
        (answer) => answer as unknown as PluginSignals,
        () => undefined,
      )
      signalsByName.set(name, pending)
    }
    return pending
  }

  return {
    bridge,
    icon,
    signals,
    state,
    error,
    loading,
    busy,
    updates,
    checkedAt,
    checking,
    checkError,
    scope,
    setScope,
    projects,
    refresh,
    follow,
    checkUpdates,
    mutate,
    restart,
    cancelRestart,
  }
}

export type Model = ReturnType<typeof createModel>
