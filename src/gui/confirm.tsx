/**
 * A confirmation that can also ask for a restart afterwards. The host's own confirm dialog has no room for a
 * choice, so this one is built from the same Dialog and Button parts.
 */
import { Show, createSignal, onCleanup } from "solid-js"
import type { Context } from "@opencode/plugin/gui"

export interface ConfirmChange {
  readonly title: string
  readonly description: string
  readonly confirm: string
  readonly danger?: boolean
  /** Offer "Restart OpenCode when no session is running" afterwards; off unless the owner switches it on. */
  readonly offerRestart?: boolean
  /** Offer "Also restart the server"; off unless the owner switches it on. */
  readonly offerServer?: boolean
}

export interface ChangeChoice {
  readonly restart: boolean
  readonly server: boolean
}

/** Resolves with the owner's choice, or undefined when they cancelled or closed the dialog. */
export function confirmChange(ctx: Context, options: ConfirmChange): Promise<ChangeChoice | undefined> {
  return new Promise((resolve) => {
    let settled = false
    const settle = (value: ChangeChoice | undefined) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    ctx.dialogs.open((dialog) => {
      const ui = ctx.ui
      const t = ctx.t
      const [restart, setRestart] = createSignal(false)
      const [server, setServer] = createSignal(false)
      // Escape, a click outside or a replacing dialog close it without a choice.
      onCleanup(() => settle(undefined))
      const finish = (value: ChangeChoice | undefined) => {
        settle(value)
        dialog.close()
      }
      return (
        <ui.Dialog
          title={options.title}
          size="normal"
          footer={
            <>
              <ui.Button variant="ghost" onClick={() => finish(undefined)}>
                {t("cancel")}
              </ui.Button>
              <ui.Button variant={options.danger ? "danger" : "contrast"} onClick={() => finish({ restart: restart(), server: server() })}>
                {options.confirm}
              </ui.Button>
            </>
          }
        >
          <div class="oxm-confirm">
            <p class="oxm-prose">{options.description}</p>
            <Show when={options.offerRestart}>
              <ui.Switch checked={restart()} onChange={setRestart} label={t("restartAfter.label")} />
              <p class="oxm-prose oxm-muted">{t("restartAfter.description")}</p>
            </Show>
            <Show when={options.offerServer}>
              <ui.Switch checked={server()} onChange={setServer} label={t("restart.server.label")} />
              <p class="oxm-prose oxm-muted" data-tone={server() ? "warn" : undefined}>{t("restart.server.description")}</p>
            </Show>
          </div>
        </ui.Dialog>
      )
    })
  })
}
