/**
 * Window state shared by the settings page and the details dialog: the manager's state, update checks and the one
 * change that may run at a time. Every change goes to the main process; the result replaces the local state.
 */
import { createSignal } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import { Manager } from "../contract"
import type { ManagerState, Mutation, UpdateCheck } from "../types"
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
  const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

  async function refresh() {
    setLoading(true)
    try {
      setState((await bridge.snapshot()) as unknown as ManagerState)
      setError("")
    } catch (cause) {
      setError(message(cause))
    } finally {
      setLoading(false)
    }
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
  async function mutate(label: string, run: (bridge: Bridge) => Promise<unknown>, quiet = false): Promise<Mutation | undefined> {
    const result = await change(label, run, quiet)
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
      setState(result.state)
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
    const entry = result.state.entries.find((candidate) => candidate.kind === "npm" && result.revert.startsWith(`${candidate.name}@`))
    if (!entry) return
    await mutate(ctx.t("result.revert"), (b) => b.revert({ key: entry.key, spec: entry.spec, previous: result.revert }))
  }

  return { bridge, state, error, loading, busy, updates, checkedAt, checking, checkError, refresh, checkUpdates, mutate }
}

export type Model = ReturnType<typeof createModel>
