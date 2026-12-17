/**
 * 会话级润色状态控制器（浏览器半，**不依赖 React、不摸 DOM**，可脱离组件单测）。
 *
 * 每个会话（`sessionId`）一份状态机：`idle → loading → ready`，失败落 `error`；触发按钮
 * 写入、对比面板消费，供 `useSyncExternalStore` 直接订阅：
 *
 * - **identity 稳定**：`get(sessionId)` 只在状态真正变化时换新对象，未变化时返回同一引用；
 *   未开始（或 `release()` 之后）的会话共用同一个 `idle` 常量，不分配记录。
 * - **现取 client**：`resolveClient()` 在每次 `start()` 时调用（`connection` 可能晚于插件
 *   `apply` 就绪），返回 `undefined`（或读取本身抛错）时不发请求，直接落
 *   `{ status: 'error', code: 'unavailable' }`。
 * - **防乱序**：每次 `start()` 取新 `requestId` 并 abort 该会话上一请求；请求落定时只有
 *   「当前仍是 loading 且 `requestId` 相同、信号未被中止」才提交，旧结果 / 旧失败一律丢弃。
 * - **ready 快照携带结果文本与实际路由**：`result: PolishResult.text` 与
 *   `route: { provider, model }`（A4：对比面板元信息条从 `state.route` 读取实际路由）。
 * - **取消不写 error**：`cancel()` / `discard()` / `release()` / `dispose()` 中止在途请求后
 *   回到 `idle`（或删除记录）；被中止的请求即使迟到 reject 也不会写 `error`。
 * - **会话生命周期**：`ComparePanel` 卸载 / 切换会话时调 `release(sessionId)`（abort 并删
 *   记录）；插件卸载时 `ctx.effect` cleanup 调 `dispose()`（中止全部并清空控制器）。
 * - **订阅隔离**：`subscribe(sessionId, listener)` 只在该会话状态变化时通知，不影响其他会话。
 *
 * @module dsh-plugin-ai-polish/client/store
 */

import { PolishClientError, type PolishClient } from './api.ts'

/** 单个会话的润色状态（四态判别联合；字段全部只读，状态变化时整体换新对象）。 */
export type SessionPolishState =
  | { readonly status: 'idle' }
  | {
      readonly status: 'loading'
      readonly requestId: number
      readonly original: string
      readonly originalRev: number
    }
  | {
      readonly status: 'ready'
      readonly requestId: number
      readonly original: string
      readonly originalRev: number
      readonly result: string
      /** 本次实际使用的 provider/model（A4：对比面板元信息条）。 */
      readonly route: { readonly provider: string; readonly model: string }
    }
  | {
      readonly status: 'error'
      readonly requestId: number
      readonly original: string
      readonly originalRev: number
      readonly code: string
      readonly message: string
    }

/** 控制器的构造选项。 */
export interface PolishControllerOptions {
  /**
   * 现取润色客户端。
   *
   * 每次 `start()` 调用一次；`connection` 可能晚于插件 `apply` 就绪，所以**不要**缓存
   * `undefined`（返回 `undefined` 时该会话落 `error('unavailable')`，client 到位后下一次
   * `start()` 会自然重试）。
   */
  resolveClient: () => PolishClient | undefined
  /** 请求序号发生器（默认控制器内单调递增，首次 `start()` 得 1）；测试注入固定序列。 */
  newRequestId?: () => number
}

/** 按会话隔离的润色状态控制器：只读 `get()` / `subscribe()` + 动作方法 + 生命周期清理。 */
export interface PolishController {
  /**
   * 读取某会话的当前状态（identity 稳定，供 `useSyncExternalStore`）。
   * @param sessionId - 会话 id。
   * @returns 当前状态；未开始或已 `release()` 的会话是共享的 `idle` 快照。
   */
  get(sessionId: string): SessionPolishState
  /**
   * 订阅某会话的状态变化。
   * @param sessionId - 会话 id（只接收该会话的通知）。
   * @param listener - 失效回调。
   * @returns 退订函数（幂等）；已 `dispose()` 时是空操作。
   */
  subscribe(sessionId: string, listener: () => void): () => void
  /**
   * 开始一次润色：现取 client、捕获原文与草稿版本、递增 `requestId`、abort 该会话上一请求。
   *
   * 不发请求的两种情形：client 缺席 → 直接进 `error('unavailable')`；控制器已 `dispose()` → 空操作。
   * @param sessionId - 会话 id。
   * @param original - 发起时的草稿文本与版本号（`draftRev`）。
   */
  start(sessionId: string, original: { text: string; rev: number }): void
  /**
   * 取消在途请求并回到 `idle`（**不写 `error`**）。
   * @param sessionId - 会话 id。
   */
  cancel(sessionId: string): void
  /**
   * 丢弃当前结果（采纳后 / 关闭提示）并回到 `idle`；在途请求一并中止。
   * @param sessionId - 会话 id。
   */
  discard(sessionId: string): void
  /**
   * 会话生命周期清理：abort 在途请求并删除该会话的记录（迟到结果不再写入）。
   * @param sessionId - 会话 id。
   */
  release(sessionId: string): void // abort 并删除该 session 状态
  /**
   * 控制器生命周期清理：中止全部在途请求、清空全部会话与订阅。幂等；之后动作方法均为空操作。
   */
  dispose(): void
}

/** 一条会话记录：当前快照 + 在途请求的取消句柄（非 `loading` 时为 `undefined`）。 */
interface SessionEntry {
  state: SessionPolishState
  abort: AbortController | undefined
}

/** 未开始 / 已清空会话共用的 `idle` 快照（共享引用让 `useSyncExternalStore` 读到稳定 identity）。 */
const IDLE_STATE: SessionPolishState = Object.freeze({ status: 'idle' })

/** `resolveClient()` 缺席时的兜底说明（界面主文案走 locale 的 `error.unavailable`）。 */
const CLIENT_MISSING_MESSAGE = '润色客户端尚未就绪：connection 可能晚于插件 apply 挂载'

/** 默认请求序号发生器：控制器内单调递增，第一次 `start()` 得 1。 */
function createRequestIdGenerator(): () => number {
  let next = 0
  return () => {
    next += 1
    return next
  }
}

/**
 * 把 `client.polish` 抛出的值归一成 error 状态需要的 `{ code, message }`。
 *
 * `PolishClientError` 原样透传其 `code` / `message`；其余意外抛出归 `internal`（客户端契约
 * 已承诺只抛 `PolishClientError`，走到这里的是实现漏抛或测试替身）。
 * @param error - 捕获到的任意值。
 * @returns 稳定错误码与兜底说明。
 */
function describeError(error: unknown): { code: string; message: string } {
  if (error instanceof PolishClientError) return { code: error.code, message: error.message }
  return { code: 'internal', message: error instanceof Error ? error.message : String(error) }
}

/**
 * 创建一个按会话隔离的润色状态控制器。
 * @param options - 依赖注入面（见 {@link PolishControllerOptions}）。
 * @returns 控制器；生命周期结束由调用方 `dispose()`。
 */
export function createPolishController(options: PolishControllerOptions): PolishController {
  const newRequestId = options.newRequestId ?? createRequestIdGenerator()
  const entries = new Map<string, SessionEntry>()
  const listenersBySession = new Map<string, Set<() => void>>()
  let disposed = false

  /**
   * 通知指定会话的监听者（固定住本次名单，通知期内有人退订 / 订阅不影响本轮行为）。
   * @param sessionId - 发生状态变化的会话。
   */
  const notify = (sessionId: string): void => {
    const listeners = listenersBySession.get(sessionId)
    if (listeners === undefined) return
    for (const listener of Array.from(listeners)) listener()
  }

  /**
   * 现取客户端：解析器本身抛错（例如装配期读 `connection` 的方式出错）时按「未就绪」处理，
   * 控制器动作方法不把异常漏给渲染层。
   * @returns 客户端或 `undefined`。
   */
  const currentClient = (): PolishClient | undefined => {
    try {
      return options.resolveClient()
    } catch {
      return undefined
    }
  }

  /**
   * 写入某会话的状态与在途句柄（不做通知，由调用方决定）。
   * @param sessionId - 会话 id。
   * @param state - 新状态对象。
   * @param abort - 在途请求的取消句柄（非 loading 时为 `undefined`）。
   */
  const writeState = (
    sessionId: string,
    state: SessionPolishState,
    abort: AbortController | undefined,
  ): void => {
    const entry = entries.get(sessionId)
    if (entry === undefined) {
      entries.set(sessionId, { state, abort })
      return
    }
    entry.state = state
    entry.abort = abort
  }

  /**
   * 回到 `idle`：中止在途请求、保留会话记录；状态确有变化时才通知。
   * @param sessionId - 会话 id。
   */
  const resetToIdle = (sessionId: string): void => {
    const entry = entries.get(sessionId)
    if (entry === undefined) return
    const abort = entry.abort
    const changed = entry.state.status !== 'idle'
    entry.state = IDLE_STATE
    entry.abort = undefined
    if (abort !== undefined) abort.abort()
    if (changed) notify(sessionId)
  }

  const get = (sessionId: string): SessionPolishState =>
    entries.get(sessionId)?.state ?? IDLE_STATE

  const subscribe = (sessionId: string, listener: () => void): (() => void) => {
    if (disposed) return () => {}
    let listeners = listenersBySession.get(sessionId)
    if (listeners === undefined) {
      listeners = new Set<() => void>()
      listenersBySession.set(sessionId, listeners)
    }
    listeners.add(listener)
    return () => {
      const current = listenersBySession.get(sessionId)
      if (current === undefined) return
      current.delete(listener)
      if (current.size === 0) listenersBySession.delete(sessionId)
    }
  }

  const start = (sessionId: string, original: { text: string; rev: number }): void => {
    if (disposed) return
    const requestId = newRequestId()
    const originalText = original.text
    const originalRev = original.rev

    // 作废旧在途请求的句柄；新状态落定后再真的 abort（即便 abort 回调同步读状态，看到的也是新状态）。
    const previous = entries.get(sessionId)
    const previousAbort = previous?.abort
    if (previous !== undefined) previous.abort = undefined

    const client = currentClient()
    if (client === undefined) {
      writeState(
        sessionId,
        {
          status: 'error',
          requestId,
          original: originalText,
          originalRev,
          code: 'unavailable',
          message: CLIENT_MISSING_MESSAGE,
        },
        undefined,
      )
      previousAbort?.abort()
      notify(sessionId)
      return
    }

    const abort = new AbortController()
    writeState(sessionId, { status: 'loading', requestId, original: originalText, originalRev }, abort)
    previousAbort?.abort()
    notify(sessionId)

    const run = async (): Promise<void> => {
      try {
        const result = await client.polish(originalText, abort.signal)
        if (disposed || abort.signal.aborted) return
        const entry = entries.get(sessionId)
        if (
          entry === undefined ||
          entry.state.status !== 'loading' ||
          entry.state.requestId !== requestId
        ) {
          return
        }
        entry.state = {
          status: 'ready',
          requestId,
          original: originalText,
          originalRev,
          result: result.text,
          route: { provider: result.provider, model: result.model },
        }
        entry.abort = undefined
        notify(sessionId)
      } catch (error: unknown) {
        if (disposed || abort.signal.aborted) return
        const entry = entries.get(sessionId)
        if (
          entry === undefined ||
          entry.state.status !== 'loading' ||
          entry.state.requestId !== requestId
        ) {
          return
        }
        const { code, message } = describeError(error)
        entry.state = {
          status: 'error',
          requestId,
          original: originalText,
          originalRev,
          code,
          message,
        }
        entry.abort = undefined
        notify(sessionId)
      }
    }
    // 立即发起请求（async 函数体同步跑到第一个 await 的操作数），`start()` 返回时请求已在途。
    void run()
  }

  const cancel = (sessionId: string): void => {
    if (disposed) return
    resetToIdle(sessionId)
  }

  const discard = (sessionId: string): void => {
    if (disposed) return
    resetToIdle(sessionId)
  }

  const release = (sessionId: string): void => {
    if (disposed) return
    const entry = entries.get(sessionId)
    if (entry === undefined) return
    const abort = entry.abort
    const changed = entry.state.status !== 'idle'
    entries.delete(sessionId)
    if (abort !== undefined) abort.abort()
    if (changed) notify(sessionId)
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    const pending: AbortController[] = []
    for (const entry of entries.values()) {
      if (entry.abort !== undefined) pending.push(entry.abort)
      entry.abort = undefined
    }
    entries.clear()
    listenersBySession.clear()
    for (const abort of pending) abort.abort()
  }

  return { get, subscribe, start, cancel, discard, release, dispose }
}
