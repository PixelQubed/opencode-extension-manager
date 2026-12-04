/**
 * The version policy of one registry plugin: pinned, the installed version, the latest release or a range. Each
 * choice says plainly whether anything will update by itself, and the preview shows the spec it writes and the
 * version OpenCode is expected to run before anything is written.
 */
import { Show, createEffect, createSignal, on, onMount } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import { type VersionPolicy, policyOf } from "../core/spec"
import type { InstalledEntry, PackageDetail, PolicyPreview } from "../types"
import type { Model } from "./model"

type Kind = VersionPolicy["kind"]

export function openPolicy(ctx: Context, model: Model, entry: InstalledEntry) {
  ctx.dialogs.open((dialog) => <PolicyDialog ctx={ctx} model={model} entry={entry} onClose={() => dialog.close()} />)
}

function PolicyDialog(props: { ctx: Context; model: Model; entry: InstalledEntry; onClose: () => void }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const live = () => model.state()?.entries.find((candidate) => candidate.key === props.entry.key) ?? props.entry
  const initial = policyOf(props.entry.spec) ?? { kind: "installed" as const }
  const [kind, setKind] = createSignal<Kind>(initial.kind)
  const [version, setVersion] = createSignal(initial.kind === "exact" ? initial.version : props.entry.runtimeVersion || props.entry.installedVersion)
  const [range, setRange] = createSignal(initial.kind === "range" ? initial.range : props.entry.runtimeVersion ? `^${props.entry.runtimeVersion}` : "")
  const [versions, setVersions] = createSignal<readonly string[]>([])
  const [preview, setPreview] = createSignal<PolicyPreview>()
  const [restart, setRestart] = createSignal(false)

  onMount(() => {
    void model.bridge.detail({ name: props.entry.name, refresh: false }).then(
      (detail) => setVersions((detail as unknown as PackageDetail).versions.map((item) => item.version)),
      () => setVersions([]),
    )
  })

  const policy = (): VersionPolicy => {
    const current = kind()
    if (current === "exact") return { kind: "exact", version: version() }
    if (current === "range") return { kind: "range", range: range() }
    return { kind: current }
  }

  let sequence = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  createEffect(
    on([kind, version, range], () => {
      clearTimeout(timer)
      const id = ++sequence
      timer = setTimeout(() => {
        void model.bridge.previewPolicy({ key: props.entry.key, spec: live().spec, policy: policy() }).then(
          (next) => id === sequence && setPreview(next as unknown as PolicyPreview),
          (cause: unknown) => id === sequence && setPreview({ spec: "", policy: policy(), predicted: "", basis: "", error: String(cause) }),
        )
      }, 250)
    }),
  )

  const unchanged = () => preview()?.spec === live().spec
  const updatesItself = () => kind() === "latest" || kind() === "range"

  async function apply() {
    const result = await model.mutate(
      t("policy.applying"),
      (bridge) => bridge.setPolicy({ key: props.entry.key, spec: live().spec, policy: policy() }),
      false,
      restart(),
    )
    if (result?.ok) props.onClose()
  }

  const toggleIdle = (enabled: boolean) =>
    void model.mutate(t("policy.idle.label"), (bridge) => bridge.setAutoUpdate({ key: props.entry.key, spec: live().spec, enabled }), true)

  const basis = () => {
    const current = preview()
    if (!current?.predicted) return ""
    return t(`policy.basis.${current.basis || "npm"}`, { version: current.predicted })
  }

  return (
    <ui.Dialog
      title={t("policy.title", { name: props.entry.name })}
      description={t("policy.description")}
      size="large"
      footer={
        <>
          <ui.Button variant="ghost" onClick={props.onClose}>
            {t("close")}
          </ui.Button>
          <ui.Button
            variant="contrast"
            busy={Boolean(model.busy())}
            disabled={Boolean(model.busy()) || !preview() || Boolean(preview()?.error) || unchanged()}
            onClick={() => void apply()}
          >
            {t("policy.apply")}
          </ui.Button>
        </>
      }
    >
      <div class="oxm-form">
        <div class="oxm-field">
          <ui.Select
            label={t("policy.kind")}
            value={kind()}
            options={(["exact", "installed", "latest", "range"] as const).map((value) => ({ value, label: t(`policy.kind.${value}`) }))}
            onChange={setKind}
            placement="bottom-start"
          />
          <p class="oxm-prose oxm-muted">{t(`policy.explain.${kind()}`)}</p>
        </div>
        <Show when={kind() === "exact"}>
          <div class="oxm-field">
            <Show
              when={versions().length > 0}
              fallback={<ui.TextInput label={t("policy.version")} value={version()} onInput={setVersion} placeholder="1.2.3" />}
            >
              <ui.Select
                label={t("policy.version")}
                value={version()}
                options={versions().map((value) => ({ value, label: value === live().runtimeVersion ? `${value} — ${t("policy.running")}` : value }))}
                onChange={setVersion}
                placement="bottom-start"
              />
            </Show>
          </div>
        </Show>
        <Show when={kind() === "range"}>
          <div class="oxm-field">
            <ui.TextInput label={t("policy.range")} value={range()} onInput={setRange} placeholder="^1.2.0" />
          </div>
        </Show>
        <div class="oxm-preview" data-tone={preview()?.error ? "danger" : updatesItself() ? "warn" : undefined}>
          <Show when={preview()} fallback={<ui.Loader size="small" />}>
            {(current) => (
              <Show when={!current().error} fallback={<span class="oxm-error">{current().error}</span>}>
                <div>
                  <span class="oxm-muted">{t("policy.writes")}</span> <span class="oxm-mono">{current().spec}</span>
                  <Show when={unchanged()}>
                    <span class="oxm-muted"> · {t("policy.unchanged")}</span>
                  </Show>
                </div>
                <Show when={basis()}>
                  <div>{basis()}</div>
                </Show>
                <Show when={updatesItself()}>
                  <div>{t("policy.automatic")}</div>
                </Show>
              </Show>
            )}
          </Show>
        </div>
        <Show when={kind() === "installed" && policyOf(live().spec)?.kind === "installed" && !live().scope}>
          <div class="oxm-field">
            <ui.Switch checked={live().autoUpdate === "manager"} onChange={toggleIdle} disabled={Boolean(model.busy())} label={t("policy.idle.label")} />
            <p class="oxm-prose oxm-muted">{t("policy.idle.description")}</p>
          </div>
        </Show>
        <div class="oxm-field">
          <ui.Switch checked={restart()} onChange={setRestart} label={t("restartAfter.label")} />
          <p class="oxm-prose oxm-muted">{t("restartAfter.description")}</p>
        </div>
      </div>
    </ui.Dialog>
  )
}
