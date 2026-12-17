/**
 * AI 润色触发按钮（`conversation.input.right` entry id `ai-polish-trigger`）。
 *
 * 形态按 code-design ③3.4 冻结签名与门禁规则落地，并按 R2 用户裁决修正：
 *
 * - **隐藏**：配置快照 `status === 'ready'` 且 `value.enabled === false` 时返回 `null`
 *   （「启用润色」关闭即不渲染按钮）。
 * - **禁用**（`aria-disabled` + 本地化 `title`）：配置未就绪（fail-closed，A5：表单缺席 /
 *   `status !== 'ready'` / ready 无值）、本会话润色进行中（`controller.get(sessionId).status
 *   === 'loading'`）、草稿为空或仅空白（`draft.trim() === ''`）、草稿长度超过配置的
 *   `inputCharLimit`（title 带 `{limit}` 占位）。
 * - **含引用 / 已认领命令不禁用**（R2）：`occurrences.length > 0` 与 `phase !== 'plain'`
 *   不再是门禁——润色可照常发起，采纳前的引用 / 命令警告由 ComparePanel 负责。客户端只做
 *   禁用提示，上限与启用状态以宿主读同一配置的兜底校验为准。
 * - **点击**：以当前输入快照调用 `controller.start(sessionId, { text: input.draft,
 *   rev: input.draftRev })`；不直接读 DOM，不写 store。
 * - **读值路径**（A5/R1）：注入面 `resolveForm()` 每次渲染现取，结构类型来自 `./form.ts`
 *   的 `ConfigFormLike`；`resolveForm` 抛错按表单缺席处理。
 *
 * @module dsh-plugin-ai-polish/client/TriggerButton
 */

import { useCallback, useSyncExternalStore, type ReactNode } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// Type-only：拉 ui-conversation / ui-session 的 SessionStandardProps 增补
// （`useInput`、`inputActions` 与 `sessionId`），运行时零依赖。
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { AiPolishSettings, ConfigFormLike } from './form.ts'
import { NS } from './locales.ts'
import type { PolishController } from './store.ts'
import css from './trigger.module.css'

// 本座位的 SlotMap 增补（list / session / 无专属 owner props）：形状与上游
// `dsh-client-ui-conversation/lib/types/client/contract/slots.d.ts` 一致，留在组件文件内，
// 让消费方（T3.7 的 `slots.register`）无需重复 declare。
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    'conversation.input.right': {
      kind: 'list'
      scope: 'session'
    }
  }
}

/** 注入面：控制器与设置表单解析器（由 T3.7 的 `slots.register` inject 提供）。 */
export interface TriggerInjected {
  /** 会话级润色状态控制器（`start` / `get` / `subscribe`）。 */
  readonly controller: PolishController
  /** 现取设置表单；`configForms` 服务缺席或命名空间未注册时返回 undefined。 */
  readonly resolveForm: () => ConfigFormLike<AiPolishSettings> | undefined
}

/** 触发按钮完整 props：座位运行时份额 + 本地化 `t` + 注入面。 */
export type TriggerButtonProps = PropsRuntime<'conversation.input.right'>
  & PropsLocale<typeof NS>
  & TriggerInjected

/**
 * 安全解析设置表单：注入方抛错按表单缺席 fail-closed。
 * @param resolveForm - 注入的现取函数。
 * @returns 设置表单或 undefined。
 */
function readForm(
  resolveForm: TriggerInjected['resolveForm'],
): ConfigFormLike<AiPolishSettings> | undefined {
  try {
    return resolveForm()
  } catch {
    return undefined
  }
}

/**
 * 润色触发按钮。
 * @param props - 运行时份额（`useInput` / `inputActions` / `sessionId`）、本地化 `t` 与注入面。
 * @returns 可点击 / 禁用态的按钮；配置 ready 且 `enabled === false` 时返回 null。
 */
export function TriggerButton(props: TriggerButtonProps): ReactNode {
  const { controller, resolveForm, t, useInput, sessionId } = props

  // 订阅当前会话输入状态（R2 后只读 draft / draftRev —— occurrences 与 phase 不再作为门禁）。
  const input = useInput(s => s)

  // 每次渲染现取表单（configForms 可能晚于 apply 就绪），订阅其快照变化。
  const form = readForm(resolveForm)
  const subscribeForm = useCallback(
    (listener: () => void): (() => void) => {
      if (form === undefined) return () => {}
      return form.subscribe(listener)
    },
    [form],
  )
  const getFormSnapshot = useCallback(
    () => (form === undefined ? undefined : form.getSnapshot()),
    [form],
  )
  const snapshot = useSyncExternalStore(subscribeForm, getFormSnapshot)

  // 订阅控制器：loading 期间即时禁用，完成后自动恢复可点击。
  const subscribeState = useCallback(
    (listener: () => void): (() => void) => controller.subscribe(sessionId, listener),
    [controller, sessionId],
  )
  const getState = useCallback(() => controller.get(sessionId), [controller, sessionId])
  const state = useSyncExternalStore(subscribeState, getState)

  // A5 fail-closed：仅 status === 'ready' 且带值才算配置就绪；ready 无值按未就绪处理。
  const settings =
    snapshot !== undefined && snapshot.status === 'ready' ? snapshot.value : undefined

  // 启用开关关闭：不渲染按钮（隐藏而非禁用）。
  if (settings !== undefined && settings.enabled === false) return null

  // 禁用原因（优先级：配置未就绪 → 润色进行中 → 空草稿 → 超限）。
  let reasonTitle: string | undefined
  if (settings === undefined) {
    reasonTitle = t('trigger.disabled.config')
  } else if (state.status === 'loading') {
    reasonTitle = t('trigger.disabled.loading')
  } else if (input.draft.trim() === '') {
    reasonTitle = t('trigger.disabled.empty')
  } else if (input.draft.length > settings.inputCharLimit) {
    reasonTitle = t('trigger.disabled.too-long', { limit: settings.inputCharLimit })
  }

  const disabled = reasonTitle !== undefined
  const busy = state.status === 'loading'
  const label = busy ? t('trigger.busy') : t('trigger.label')
  const title = reasonTitle ?? t('trigger.title')
  const className = disabled ? `${css.trigger} ${css.disabled}` : css.trigger

  const handleClick = (): void => {
    if (disabled) return
    controller.start(sessionId, { text: input.draft, rev: input.draftRev })
  }

  return (
    <button
      type="button"
      className={className}
      title={title}
      aria-disabled={disabled}
      aria-busy={busy}
      onClick={handleClick}
    >
      <svg
        className={css.icon}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M12 3l1.7 4.6L18 9.3l-4.3 1.7L12 15.6l-1.7-4.6L6 9.3l4.3-1.7z" />
        <path d="M19 15l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z" />
      </svg>
      <span className={css.label}>{label}</span>
    </button>
  )
}
