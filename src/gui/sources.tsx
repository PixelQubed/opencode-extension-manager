/**
 * Plugin sources: the list the Discover section searches, and installing what a Git source lists.
 *
 * Adding a source only reads its list; it never installs or runs anything. Every install names the source that
 * listed the plugin and asks first.
 */
import { For, Show, createSignal, onMount } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import type { CatalogueItem, GitPin, SourceEdited, SourceStatus } from "../types"
import { confirmChange } from "./confirm"
import { openIntelligence } from "./intelligence"
import { relativeTime } from "./format"
import type { Model } from "./model"

/** Opens the sources dialog; `changed` receives the list after every edit. */
export function openSources(ctx: Context, model: Model, changed: (sources: readonly SourceStatus[]) => void) {
  ctx.dialogs.open((dialog) => <SourcesDialog ctx={ctx} model={model} changed={changed} onClose={() => dialog.close()} />)
}

function SourcesDialog(props: { ctx: Context; model: Model; changed: (sources: readonly SourceStatus[]) => void; onClose: () => void }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const [sources, setSources] = createSignal<readonly SourceStatus[]>([])
  const [failure, setFailure] = createSignal("")
  const [kind, setKind] = createSignal<"manifest" | "git">("git")
  const [url, setUrl] = createSignal("")
  const [label, setLabel] = createSignal("")
  const [local, setLocal] = createSignal(false)
  const [adding, setAdding] = createSignal(false)
  const [refreshing, setRefreshing] = createSignal<ReadonlySet<string>>(new Set())
  const [editing, setEditing] = createSignal("")

  const publish = (next: readonly SourceStatus[]) => {
    setSources(next)
    props.changed(next)
  }

  onMount(() => {
    void model.bridge.sources().then(
      (next) => publish(next as unknown as SourceStatus[]),
      (cause: unknown) => setFailure(String(cause)),
    )
  })

  /** Applies an edit's answer; returns whether it was accepted. */
  const accept = (answer: SourceEdited) => {
    publish(answer.sources)
    setFailure(answer.ok ? "" : answer.error)
    return answer.ok
  }

  async function refresh(id: string) {
    setRefreshing((current) => new Set([...current, id]))
    try {
      const status = (await model.bridge.refreshSource({ id })) as unknown as SourceStatus
      publish(sources().map((source) => (source.id === id ? status : source)))
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setRefreshing((current) => new Set([...current].filter((item) => item !== id)))
    }
  }

  async function add() {
    setAdding(true)
    try {
      const answer = (await model.bridge.addSource({ kind: kind(), url: url(), label: label(), local: kind() === "manifest" && local() })) as unknown as SourceEdited
      if (accept(answer)) {
        const added = answer.sources[answer.sources.length - 1]
        setUrl("")
        setLabel("")
        setLocal(false)
        // Read it at once, so a wrong address shows its error here rather than later in Discover.
        if (added) await refresh(added.id)
      }
    } finally {
      setAdding(false)
    }
  }

  async function setEnabled(source: SourceStatus, enabled: boolean) {
    accept((await model.bridge.updateSource({ id: source.id, enabled })) as unknown as SourceEdited)
  }

  async function remove(source: SourceStatus) {
    const confirmed = await ctx.dialogs.confirm({
      title: t("sources.remove.title", { label: source.label }),
      description: t("sources.remove.description"),
      confirm: t("sources.remove.confirm"),
      danger: true,
    })
    if (confirmed) accept((await model.bridge.removeSource({ id: source.id })) as unknown as SourceEdited)
  }

  return (
    <ui.Dialog
      title={t("sources.title")}
      description={t("sources.description")}
      size="x-large"
      footer={
        <ui.Button variant="ghost" onClick={props.onClose}>
          {t("close")}
        </ui.Button>
      }
    >
      <div class="oxm-form">
        <Show when={failure()}>
          <div class="oxm-banner" data-tone="danger" role="alert">
            {failure()}
          </div>
        </Show>
        <div class="oxm-sources" role="list">
          <For each={sources()}>
            {(source) => (
              <Show
                when={editing() === source.id}
                fallback={
                  <SourceRow
                    ctx={ctx}
                    source={source}
                    busy={refreshing().has(source.id)}
                    onEnabled={(enabled) => void setEnabled(source, enabled)}
                    onRefresh={() => void refresh(source.id)}
                    onEdit={() => setEditing(source.id)}
                    onRemove={() => void remove(source)}
                  />
                }
              >
                <SourceEditor
                  ctx={ctx}
                  source={source}
                  onCancel={() => setEditing("")}
                  onSave={async (patch) => {
                    const answer = (await model.bridge.updateSource({ id: source.id, ...patch })) as unknown as SourceEdited
                    if (accept(answer)) {
                      setEditing("")
                      if (patch.url !== source.url || patch.local !== source.local) await refresh(source.id)
                    }
                  }}
                />
              </Show>
            )}
          </For>
        </div>
        <div class="oxm-add">
          <div class="oxm-muted">{t("sources.add")}</div>
          <div class="oxm-toolbar">
            <ui.Select
              label={t("sources.kind")}
              value={kind()}
              options={[
                { value: "git", label: t("sources.kind.git") },
                { value: "manifest", label: t("sources.kind.manifest") },
              ]}
              onChange={setKind}
            />
            <ui.TextInput
              class="oxm-grow"
              label={t("sources.url")}
              value={url()}
              onInput={setUrl}
              onSubmit={() => url().trim() && void add()}
              placeholder={kind() === "git" ? "https://github.com/owner/repo" : "https://example.com/opencode-catalogue.json"}
            />
            <ui.TextInput label={t("sources.label")} value={label()} onInput={setLabel} placeholder={t("sources.label.placeholder")} />
            <ui.Button variant="neutral" icon="plus" busy={adding()} disabled={adding() || !url().trim()} onClick={() => void add()}>
              {t("sources.add.confirm")}
            </ui.Button>
          </div>
          <Show when={kind() === "manifest"}><ui.Switch checked={local()} onChange={setLocal} label={t("sources.local")} /></Show>
          <p class="oxm-prose oxm-muted">{t(`sources.explain.${kind()}`)}</p>
          <p class="oxm-prose oxm-muted">{t("sources.safety")}</p>
        </div>
      </div>
    </ui.Dialog>
  )
}

function SourceRow(props: {
  ctx: Context
  source: SourceStatus
  busy: boolean
  onEnabled: (enabled: boolean) => void
  onRefresh: () => void
  onEdit: () => void
  onRemove: () => void
}) {
  const ui = props.ctx.ui
  const t = props.ctx.t
  const source = () => props.source
  const status = () => {
    const current = source()
    const parts: string[] = []
    if (current.count !== undefined) parts.push(t("sources.count", { count: current.count }))
    if (current.skipped) parts.push(t("sources.skipped", { count: current.skipped }))
    if (current.fetchedAt) parts.push(t("sources.fetched", { when: relativeTime(current.fetchedAt, Date.now(), props.ctx.locale.locale()) }))
    if (parts.length === 0) parts.push(t("sources.notRead"))
    return parts.join(" · ")
  }
  return (
    <div class="oxm-source" role="listitem" data-disabled={!source().enabled || undefined}>
      <div class="oxm-meta">
        <span class="oxm-title">
          <span class="oxm-name">{source().label}</span>
          <span class="oxm-badge">{t(`sources.kind.${source().kind}`)}</span>
          <Show when={source().builtin}>
            <span class="oxm-badge">{t("sources.builtin")}</span>
          </Show>
        </span>
        <Show when={source().url}>
          <span class="oxm-muted oxm-mono">{source().url}</span>
        </Show>
        <span class="oxm-muted" data-tone={source().stale ? "warn" : undefined}>
          {status()}
        </span>
        <Show when={source().error}>
          <span class="oxm-error">{source().error}</span>
        </Show>
      </div>
      <div class="oxm-actions">
        <ui.Tooltip value={t("refresh")}>
          <ui.IconButton icon="refresh" size="small" label={t("sources.refresh", { label: source().label })} busy={props.busy} disabled={!source().enabled} onClick={props.onRefresh} />
        </ui.Tooltip>
        <Show when={!source().builtin}>
          <ui.Tooltip value={t("sources.edit")}>
            <ui.IconButton icon="edit" size="small" label={t("sources.edit.label", { label: source().label })} onClick={props.onEdit} />
          </ui.Tooltip>
          <ui.Tooltip value={t("sources.remove")}>
            <ui.IconButton icon="trash" size="small" label={t("sources.remove.label", { label: source().label })} onClick={props.onRemove} />
          </ui.Tooltip>
        </Show>
        <ui.Switch checked={source().enabled} onChange={props.onEnabled} label={t("sources.enabled", { label: source().label })} hideLabel />
      </div>
    </div>
  )
}

function SourceEditor(props: { ctx: Context; source: SourceStatus; onCancel: () => void; onSave: (patch: { label: string; url: string; local?: boolean }) => Promise<void> }) {
  const ui = props.ctx.ui
  const t = props.ctx.t
  const [label, setLabel] = createSignal(props.source.label)
  const [url, setUrl] = createSignal(props.source.url)
  const [local, setLocal] = createSignal(props.source.local === true)
  const [saving, setSaving] = createSignal(false)
  const save = async () => {
    setSaving(true)
    try {
      await props.onSave({ label: label(), url: url(), ...(props.source.kind === "manifest" ? { local: local() } : {}) })
    } finally {
      setSaving(false)
    }
  }
  return (
    <div class="oxm-source" role="listitem">
      <div class="oxm-toolbar oxm-grow">
        <ui.TextInput label={t("sources.label")} value={label()} onInput={setLabel} />
        <ui.TextInput class="oxm-grow" label={t("sources.url")} value={url()} onInput={setUrl} onSubmit={() => void save()} />
      </div>
      <Show when={props.source.kind === "manifest"}><ui.Switch checked={local()} onChange={setLocal} label={t("sources.local")} /></Show>
      <div class="oxm-actions">
        <ui.Button size="small" variant="ghost" onClick={props.onCancel}>
          {t("cancel")}
        </ui.Button>
        <ui.Button size="small" variant="contrast" busy={saving()} disabled={saving() || !url().trim()} onClick={() => void save()}>
          {t("sources.save")}
        </ui.Button>
      </div>
    </div>
  )
}

/** The sources that list an item, for display: "OpenDock (1.2.0), Team plugins (1.1.0)". */
export function listedBy(item: CatalogueItem): string {
  return (item.sources ?? [])
    .map((source) => (source.version ? `${source.label} (${source.version})` : source.label))
    .join(", ")
}

/** Whether an item is listed only by sources the owner added: no built-in catalogue knows it. */
export function onlyAdded(item: CatalogueItem): boolean {
  const ids = (item.sources ?? []).map((source) => source.id)
  return ids.length > 0 && ids.every((id) => id !== "opendock" && id !== "npm")
}

/** Installing a plugin a source lists from Git: resolve the commit, show the exact spec, then confirm. */
export function openGitInstall(ctx: Context, model: Model, item: CatalogueItem) {
  ctx.dialogs.open((dialog) => <GitInstallDialog ctx={ctx} model={model} item={item} onClose={() => dialog.close()} />)
}

function GitInstallDialog(props: { ctx: Context; model: Model; item: CatalogueItem; onClose: () => void }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const spec = () => props.item.git ?? props.item.name
  const [pin, setPin] = createSignal<GitPin>()
  const [pinned, setPinned] = createSignal(true)

  onMount(() => {
    void model.bridge.pinGit({ spec: spec() }).then(
      (next) => setPin(next as unknown as GitPin),
      () => setPin({ spec: spec(), commit: "", pinned: "" }),
    )
  })

  const target = () => (pinned() && pin()?.pinned ? pin()!.pinned : spec())
  const follows = () => !(pinned() && pin()?.pinned) && !/#[0-9a-f]{40}$/i.test(spec())

  async function install() {
    const choice = await confirmChange(ctx, {
      title: t("git.confirm.title", { name: props.item.title }),
      description: [t("git.confirm.description", { spec: target(), sources: listedBy(props.item) }), follows() ? t("git.follows") : t("git.pinned")].join("\n\n"),
      confirm: t("install.confirm"),
      danger: true,
      offerRestart: true,
    })
    if (!choice) return
    const result = await model.mutate(t("git.installing"), (bridge) => bridge.installGit({ spec: target() }), false, choice.restart)
    if (result?.ok) props.onClose()
  }

  return (
    <ui.Dialog
      title={props.item.title}
      description={props.item.description || undefined}
      size="large"
      footer={
        <>
          <ui.Button variant="ghost" onClick={props.onClose}>
            {t("close")}
          </ui.Button>
          <ui.Button variant="contrast" icon="download" busy={Boolean(model.busy())} disabled={Boolean(model.busy()) || !pin() || !model.state()?.cli.available} onClick={() => void install()}>
            {t("git.install")}
          </ui.Button>
        </>
      }
    >
      <div class="oxm-form">
        <div class="oxm-detail-row">
          <span class="oxm-badge">{t("sources.kind.git")}</span>
          <span class="oxm-muted">{t("git.listedBy", { sources: listedBy(props.item) })}</span>
          <span class="oxm-spacer" />
          <ui.Button size="small" variant="neutral" onClick={() => openIntelligence(ctx, model, { name: spec() })}>{t("intelligence.button")}</ui.Button>
          <Show when={props.item.page}>
            <ui.Button size="small" variant="ghost" icon="github" onClick={() => ctx.system.openExternal(props.item.page)}>
              {t("detail.repository")}
            </ui.Button>
          </Show>
        </div>
        <div class="oxm-preview" data-tone={follows() ? "warn" : undefined}>
          <Show when={pin()} fallback={<ui.Loader size="small" />}>
            <div>
              <span class="oxm-muted">{t("git.writes")}</span> <span class="oxm-mono">{target()}</span>
            </div>
            <div>{pin()!.pinned ? (pinned() ? t("git.pinned") : t("git.follows")) : t("git.noCommit")}</div>
          </Show>
        </div>
        <Show when={pin()?.pinned}>
          <div class="oxm-field">
            <ui.Switch checked={pinned()} onChange={setPinned} label={t("git.pin.label")} />
            <p class="oxm-prose oxm-muted">{t("git.pin.description", { commit: pin()!.commit.slice(0, 12) })}</p>
          </div>
        </Show>
        <p class="oxm-prose oxm-muted">{t("git.trust")}</p>
      </div>
    </ui.Dialog>
  )
}
