import { For, Show, createSignal, onMount } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import type { Finding, IntelligenceReport } from "../core/intelligence"
import { Choices, StateMessage } from "./browse"
import { fileName } from "./format"
import type { Model } from "./model"

type Subject = { name: string; version?: string; key?: string }
type Topic = "compat" | "maintenance" | "alternatives"

export function openIntelligence(ctx: Context, model: Model, input: Subject) {
  ctx.dialogs.open(dialog => <Report ctx={ctx} model={model} input={input} close={() => dialog.close()} />)
}

function evidenceOrder(finding: Finding) {
  if (finding.section === "Declared compatibility") return 0
  if (finding.section === "Observed runtime") return 1
  if (finding.section.startsWith("Potential")) return 2
  return 3
}

function needsAttention(finding: Finding) {
  return finding.section.startsWith("Potential") || /excludes|incompatib|failed|archived|deprecated|inactive|different version/i.test(finding.status)
}

function Report(props: { ctx: Context; model: Model; input: Subject; close: () => void }) {
  const { ctx, model } = props
  const ui = ctx.ui
  const t = ctx.t
  const [data, setData] = createSignal<IntelligenceReport>()
  const [error, setError] = createSignal("")
  const [topic, setTopic] = createSignal<Topic>("compat")
  const entry = () => model.state()?.entries.find(candidate => candidate.key === props.input.key)
  async function load() {
    setError("")
    try {
      const result = await model.bridge.intelligence({ ...props.input, scope: model.scope() || undefined })
      setData(result as unknown as IntelligenceReport)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  onMount(() => void load())
  return <ui.Dialog title={t("intelligence.title")} description={entry()?.kind === "local" ? fileName(entry()!.name) : props.input.name} size="x-large"
    footer={<ui.Button variant="ghost" onClick={props.close}>{t("close")}</ui.Button>}>
    <div class="oxm-report">
      <Choices ctx={ctx} label={t("report.tabs")} value={topic()} change={setTopic} items={[
        { value: "compat", label: t("report.compat") }, { value: "maintenance", label: t("report.maintenance") },
        { value: "alternatives", label: t("intelligence.alternatives") },
      ]} />
      <Show when={data()} fallback={<StateMessage ctx={ctx} busy={!error()} error={Boolean(error())} text={error() || t("loading")}
        action={t("retry")} run={error() ? () => void load() : undefined} />}>
        {report => <>
          <p class="oxm-prose oxm-muted">{report().version || t("gen.unknown")} · OpenCode {report().opencode || t("gen.unknown")} · {report().asOf}</p>
          <Show when={topic() === "compat"}>
            <div class="oxm-report-row"><h3>{t("report.function")}</h3><p class="oxm-prose">{t("report.unverified")}</p></div>
          </Show>
          <Show when={topic() !== "alternatives"} fallback={
            <Show when={report().alternatives.length} fallback={<StateMessage ctx={ctx} text={t("report.empty")} />}>
              <For each={report().alternatives}>{alternative => <section class="oxm-report-row">
                <strong>{alternative.name} · {alternative.score}/100</strong>
                <For each={alternative.evidence}>{reason => <p class="oxm-prose">{reason}</p>}</For>
              </section>}</For>
            </Show>
          }>
            <For each={report().findings.filter(f => (f.section === "Maintenance") === (topic() === "maintenance")).sort((a, b) => evidenceOrder(a) - evidenceOrder(b))}>{finding =>
              <section class="oxm-report-row" data-warning={needsAttention(finding)}>
                <h3>{finding.section}</h3><strong>{finding.status}</strong>
                <p class="oxm-prose">{finding.evidence}</p><p class="oxm-prose oxm-muted">{finding.source}</p>
              </section>}
            </For>
            <Show when={topic() === "compat"}>
              <Show when={entry()}>{item => <details class="oxm-report-row">
                <summary>{t("report.configuration")}</summary>
                <p class="oxm-mono">{item().file}</p><p class="oxm-mono">{item().spec}</p>
                <p>{t("pin." + item().pin)} · {t("status." + item().status)}</p>
                <Show when={item().installedVersion}><p>{t("entry.installed", { version: item().installedVersion })}</p></Show>
                <Show when={item().runtimeVersion}><p>{t("entry.loaded", { version: item().runtimeVersion })}</p></Show>
                <Show when={item().rule}><p>{t("entry.rule", { rule: item().rule })}</p></Show>
                <Show when={item().error}><p class="oxm-error">{item().error}</p></Show>
              </details>}</Show>
            </Show>
          </Show>
          <For each={report().limitations}>{limitation => <p class="oxm-prose oxm-muted">{limitation}</p>}</For>
        </>}
      </Show>
    </div>
  </ui.Dialog>
}
