/**
 * 输入区下方的 AI 润色对比面板（`conversation.input.dock`，scope `session`，owner `InputZone`）。
 *
 * 形态按 code-design ③3.4 四态规则 + R2 用户裁决落地：
 *
 * - **idle**：返回 `null`（dock 不占位）；
 * - **loading**：显示进行中与「取消」（`controller.cancel(sessionId)`）；
 * - **ready**：双栏原文/结果对照（`<pre>` + `white-space: pre-wrap`）与元信息条——
 *   从 `state.route` 读取本次实际使用的 `provider` / `model` 并恒渲染 `panel.route`
 *   （A4）。`stale = input.draftRev !== state.originalRev || input.draft !==
 *   state.original`；stale 时显示过期提示并禁用「采纳」，结果与草稿不会互相覆盖；
 * - **error**：按 `state.code` 映射 `error.<code>` 本地化文案，可关闭（`discard`）；原草稿
 *   不动（不调用 `setDraft`）。「重试」以当前草稿重新 `start`（宿主重新校验门禁）。
 *
 * **采纳（R2）**：草稿含引用胶囊（`input.occurrences.length > 0`）或处于命令认领 / 提交
 * 阶段（`input.phase !== 'plain'`）时，采纳前显示警告（`panel.referenceWarning` 带
 * `{count}`、`panel.commandWarning`），并先进入确认步骤（取消 / 采纳）；用户确认后才
 * `inputActions.setDraft(state.result)`——`setDraft` 是纯文本整段替换，引用胶囊与命令认领
 * 随之降级为纯文本。`setDraft` 会经 shell `publish()` 自动持久化草稿（`facade.ts:969-977`），
 * 因此**不调用** `persistDraft`。面板只写草稿与控制器，不直接触碰 DOM / 编辑器。
 *
 * **生命周期**：挂载 effect 的 cleanup 调 `controller.release(sessionId)`（切换或卸载
 * 会话时 abort 在途请求并清状态）。
 *
 * **A4 路由链路**：`PolishClient.polish` 已返回完整 `PolishResult{text, provider, model}`，
 * `PolishController` 的 ready 态把它投影为 `state.result` 与 `state.route`；本组件直接读
 * `state.route`，不依赖任何外部路由注入面。
 *
 * @module dsh-plugin-ai-polish/client/ComparePanel
 */

import {
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
// 类型专用：本座位（list / session / owner `InputZone`）、SessionStandardProps（sessionId /
// useInput / inputActions）与 InputState/InputActions 的声明方；零运行时产物。
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import { FAILURE_CODES } from '../contract.ts'
import { NS, type Key } from './locales.ts'
import type { PolishController } from './store.ts'
import css from './compare.module.css'

/** 注入面：会话级润色状态控制器（ready 态的 `route` 随结果一起到达）。 */
export interface ComparePanelInjected {
  /** 会话级润色状态控制器（按 `sessionId` 读写）。 */
  readonly controller: PolishController
}

/** 对比面板完整 props：座位运行时份额（owner `InputZone` + session 标准 kit）+ `t` + 注入面。 */
export type ComparePanelProps = PropsRuntime<'conversation.input.dock'>
  & PropsLocale<typeof NS>
  & ComparePanelInjected

/** 已知可映射到 `error.<code>` 文案的失败码（宿主 11 码 + 客户端 2 码）。 */
const KNOWN_ERROR_CODES: ReadonlySet<string> = new Set([
  ...FAILURE_CODES,
  'unavailable',
  'bad-response',
])

/**
 * 失败码 → locale 键：已知码走 `error.<code>`，其余回退 `error.fallback`。
 * @param code - 控制器 error 状态里的失败码（宿主或客户端）。
 * @returns 文案键。
 */
function errorKeyOf(code: string): Key {
  return KNOWN_ERROR_CODES.has(code) ? (`error.${code}` as Key) : 'error.fallback'
}

/**
 * 对比面板组件。
 * @param props - 座位运行时 props（含 `sessionId` / `useInput` / `inputActions`）、`t` 与注入面。
 * @returns 四态界面；idle 返回 `null`。
 */
export function ComparePanel(props: ComparePanelProps): ReactNode {
  const { controller, sessionId, useInput, inputActions, t } = props
  const input = useInput((state) => state)

  const subscribe = useCallback(
    (listener: () => void): (() => void) => controller.subscribe(sessionId, listener),
    [controller, sessionId],
  )
  const getSnapshot = useCallback(
    (): ReturnType<PolishController['get']> => controller.get(sessionId),
    [controller, sessionId],
  )
  const state = useSyncExternalStore(subscribe, getSnapshot)

  // 采纳确认步骤的武装键：把「会话 + 请求 + 草稿版本/阶段/引用数」编成键，任一变化自动退出确认态。
  const [armedKey, setArmedKey] = useState<string | null>(null)

  // 会话生命周期：卸载或切换会话时释放该会话状态（abort 在途请求并清记录）。
  useEffect(() => {
    return () => {
      controller.release(sessionId)
    }
  }, [controller, sessionId])

  if (state.status === 'idle') return null

  if (state.status === 'loading') {
    return (
      <div className={css.panel} data-state="loading">
        <div className={css.loading} role="status">
          <span>{t('panel.loading')}</span>
          <span className={css.skeleton} aria-hidden="true" />
          <button
            type="button"
            className={css.button}
            onClick={() => controller.cancel(sessionId)}
          >
            {t('panel.cancel')}
          </button>
        </div>
      </div>
    )
  }

  if (state.status === 'error') {
    return (
      <div className={css.panel} data-state="error">
        <header className={css.meta}>
          <span className={css.title}>{t('panel.title')}</span>
        </header>
        <p className={css.error} role="alert">
          {t(errorKeyOf(state.code))}
        </p>
        <div className={css.actions}>
          <span className={css.spacer} />
          <button
            type="button"
            className={css.button}
            onClick={() => controller.discard(sessionId)}
          >
            {t('panel.close')}
          </button>
          <button
            type="button"
            className={css.primary}
            onClick={() => {
              setArmedKey(null)
              controller.start(sessionId, { text: input.draft, rev: input.draftRev })
            }}
          >
            {t('panel.retry')}
          </button>
        </div>
      </div>
    )
  }

  // ready 态：防覆盖双校验（draftRev + 原文）与 R2 警告 / 确认。
  const stale = input.draftRev !== state.originalRev || input.draft !== state.original
  const referenceCount = input.occurrences.length
  const commandClaimed = input.phase !== 'plain'
  const needsConfirm = referenceCount > 0 || commandClaimed
  const confirmKey =
    `${sessionId}:${state.requestId}:${input.draftRev}:${input.phase}:${referenceCount}`
  const confirming = !stale && needsConfirm && armedKey === confirmKey

  const adopt = (): void => {
    // stale 按钮已禁用，这里再守一道（程序化点击 / 竞态）。
    if (stale) return
    if (needsConfirm && !confirming) {
      setArmedKey(confirmKey)
      return
    }
    setArmedKey(null)
    inputActions.setDraft(state.result)
    controller.discard(sessionId)
  }

  return (
    <div className={css.panel} data-state="ready" role="region" aria-label={t('panel.title')}>
      <header className={css.meta}>
        <span className={css.title}>{t('panel.title')}</span>
        <span className={css.route}>
          {t('panel.route', { provider: state.route.provider, model: state.route.model })}
        </span>
      </header>
      {stale ? (
        <p className={css.staleLine} role="status">
          {t('panel.stale')}
        </p>
      ) : null}
      {referenceCount > 0 ? (
        <p className={css.warningLine} role="status">
          {t('panel.referenceWarning', { count: referenceCount })}
        </p>
      ) : null}
      {commandClaimed ? (
        <p className={css.warningLine} role="status">
          {t('panel.commandWarning')}
        </p>
      ) : null}
      <div className={css.scroll}>
        <div className={`${css.compare}${stale ? ` ${css.stale}` : ''}`}>
          <section className={css.column}>
            <h3 className={css.columnLabel}>{t('panel.original')}</h3>
            <pre className={`${css.text} ${css.originalText}`}>{state.original}</pre>
          </section>
          <section className={css.column}>
            <h3 className={css.columnLabel}>{t('panel.result')}</h3>
            <pre className={`${css.text} ${css.resultText}`}>{state.result}</pre>
          </section>
        </div>
      </div>
      <div className={css.actions}>
        <span className={css.spacer} />
        {confirming ? (
          <>
            <button
              type="button"
              className={css.button}
              onClick={() => setArmedKey(null)}
            >
              {t('panel.cancel')}
            </button>
            <button type="button" className={css.primary} onClick={adopt}>
              {t('panel.adopt')}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className={css.button}
              onClick={() => {
                setArmedKey(null)
                controller.discard(sessionId)
              }}
            >
              {t('panel.discard')}
            </button>
            <button
              type="button"
              className={css.primary}
              disabled={stale}
              title={stale ? t('panel.stale') : undefined}
              onClick={adopt}
            >
              {t('panel.adopt')}
            </button>
          </>
        )}
      </div>
    </div>
  )
}
