import { For, Show, createSignal, onMount } from "solid-js"
import type { Context } from "@opencode/plugin/gui"
import type { IntelligenceReport } from "../core/intelligence"
import type { Model } from "./model"

export function openIntelligence(ctx: Context, model: Model, input: { name: string; version?: string; key?: string }) {
  ctx.dialogs.open((dialog) => <Report ctx={ctx} model={model} input={input} close={() => dialog.close()} />)
}

function Report(props: { ctx: Context; model: Model; input: { name: string; version?: string; key?: string }; close: () => void }) {
  const ui=props.ctx.ui
  const [data,setData]=createSignal<IntelligenceReport>()
  const [error,setError]=createSignal("")
  onMount(() => void props.model.bridge.intelligence({ ...props.input, scope: props.model.scope() || undefined }).then(
    (result) => setData(result as unknown as IntelligenceReport),
    (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)),
  ))
  return <ui.Dialog title={props.ctx.t("intelligence.title")} description={props.input.name} size="x-large" footer={<ui.Button variant="ghost" onClick={props.close}>{props.ctx.t("close")}</ui.Button>}>
    <Show when={data()} fallback={<div class="oxm-empty">{error() || <ui.Loader size="small" />}</div>}>
      {(report) => <div class="oxm-form">
        <p class="oxm-prose oxm-muted">{report().name} · {report().version || "version unknown"} · OpenCode {report().opencode || "unknown"} · {report().asOf}</p>
        <For each={report().findings}>{(finding) => <div class="oxm-preview">
          <strong>{finding.section}: {finding.status}</strong>
          <p class="oxm-prose">{finding.evidence}</p>
          <p class="oxm-prose oxm-muted">Evidence: {finding.source}</p>
        </div>}</For>
        <h3>{props.ctx.t("intelligence.alternatives")}</h3>
        <Show when={report().alternatives.length} fallback={<p class="oxm-prose oxm-muted">No suitable candidate was established from available metadata.</p>}>
          <For each={report().alternatives}>{(alternative) => <div class="oxm-preview">
            <strong>{alternative.name} · {alternative.score}/100</strong>
            <For each={alternative.evidence}>{(evidence) => <p class="oxm-prose">{evidence}</p>}</For>
          </div>}</For>
        </Show>
        <For each={report().limitations}>{(limitation) => <p class="oxm-prose oxm-muted">{limitation}</p>}</For>
      </div>}
    </Show>
  </ui.Dialog>
}
