// @vitest-environment jsdom
/**
 * 对比面板组件测试（任务 3.5，code-design ③3.4 四态规则 + R2 裁决 + A4 路由条 + B3）。
 *
 * 断言面（tasks.md 3.5 验证句 + 行为规则）：
 * - idle 渲染为空；loading 显示进行中并可取消（`controller.cancel`）；error 按 code 显示
 *   `error.<code>` 文案、可关闭且不写草稿；
 * - ready 双栏渲染原文 / 结果（`<pre>` 保留换行），无变更点击「采纳」仅调用一次
 *   `inputActions.setDraft(result)`、不调用 `persistDraft` / 其他输入动作，随后面板关闭；
 * - `draftRev` 或原文内容变化 → stale 提示 + 采纳禁用；
 * - R2：草稿含引用胶囊时显示「采纳后将移除 N 个引用」警告，需确认步骤后 `setDraft(result)`
 *   纯文本替换；含已认领命令时显示 `panel.commandWarning`；
 * - A4：ready 元信息条恒显示 `PolishResult` 携带的实际 provider/model（来自 `state.route`）；
 * - 生命周期：卸载 / 切换会话时 cleanup 调 `controller.release(sessionId)`（abort 在途请求）。
 *
 * 用例跑真实组件 + 真实 `createPolishController`，只在 `PolishClient` 与输入侧（`useInput`
 * / `inputActions`）接上假实现；`t` 用 canonical 中文词典模拟框架注入。
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type { InputActions, InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import {
  FAILURE_CODES,
  type ClientFailureCode,
  type PolishResult,
} from '../src/contract.ts'
import { PolishClientError, type PolishClient } from '../src/client/api.ts'
import { ComparePanel, type ComparePanelProps } from '../src/client/ComparePanel.tsx'
import { NS, zh } from '../src/client/locales.ts'
import { createPolishController, type PolishController } from '../src/client/store.ts'

afterEach(cleanup)

/** 用例里那个活着的会话 id。 */
const SESSION_ID = 'session-1'

type Translate = TranslateNS<typeof NS>

/** 用 canonical 中文词典模拟框架注入的 `t`（含 `{name}` 插值，与 locale 服务同一实现）。 */
function translate(key: Parameters<Translate>[0], params?: Record<string, unknown>): string {
  const template = (zh as Record<string, string>)[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  )
}

/** 一个可手动落定的 promise。 */
interface Deferred<T> {
  readonly promise: Promise<T>
  resolve(value: T | PromiseLike<T>): void
  reject(reason?: unknown): void
}

/** 造一个可手动落定的 promise。 */
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** 一条引用胶囊 occurrence 测试夹具。 */
function referenceOccurrence(id: number): InputState['occurrences'][number] {
  return {
    occurrenceId: id,
    source: 'file',
    ref: `file-${id}`,
    offset: id * 10,
    length: 6,
    label: `@file${id}`,
    clipboardText: `@file${id}`,
  }
}

/** 一份最小可用的 InputState（默认纯文本、无引用、版本 1）。 */
function makeInput(overrides: Partial<InputState> = {}): InputState {
  return {
    draft: '原文草稿',
    attachmentIds: [],
    draftRev: 1,
    phase: 'plain',
    occurrences: [],
    queue: [],
    ...overrides,
  } as InputState
}

/** 假的 `/ai-polish` 客户端：`polish` 返回可手动落定的 deferred，并记录每次调用。 */
function createFakeClient() {
  const polishCalls: Array<{ readonly text: string; readonly signal: AbortSignal | undefined }> = []
  const pending: Array<Deferred<PolishResult>> = []
  const polish = vi.fn((text: string, signal?: AbortSignal): Promise<PolishResult> => {
    polishCalls.push({ text, signal })
    const next = deferred<PolishResult>()
    pending.push(next)
    return next.promise
  })
  const client: PolishClient = {
    listRoutes: vi.fn(async () => ({ routes: [], defaultSelection: null })),
    resolveEfforts: vi.fn(async () => ({ efforts: [] })),
    polish,
  }
  return { client, polish, polishCalls, pending }
}

/** 记录所有输入动作的假 `InputActions`（默认返回无副作用值）。 */
function createInputActions() {
  const setDraft = vi.fn((_text: string): void => {})
  const persistDraft = vi.fn((): void => {})
  const insertQuote = vi.fn((): boolean => false)
  const captureInsertion = vi.fn()
  const insertText = vi.fn((): boolean => false)
  const addAttachments = vi.fn((): boolean => false)
  const removeAttachment = vi.fn((): boolean => false)
  const pruneAttachments = vi.fn((): void => {})
  const submit = vi.fn((): void => {})
  const actions = {
    insertQuote,
    captureInsertion,
    insertText,
    setDraft,
    persistDraft,
    addAttachments,
    removeAttachment,
    pruneAttachments,
    submit,
  } as unknown as InputActions
  return {
    actions,
    setDraft,
    persistDraft,
    insertQuote,
    captureInsertion,
    insertText,
    addAttachments,
    removeAttachment,
    pruneAttachments,
    submit,
  }
}

interface RenderPanelOptions {
  readonly controller: PolishController
  readonly input?: InputState
  readonly sessionId?: string
}

/**
 * 渲染对比面板（真实组件）；输入状态由测试闭包持有，`update` 以 rerender 发布新输入。
 * @param options - 控制器、初始输入与会话 id。
 * @returns render 结果、输入动作 spy 与输入 / 会话更新函数。
 */
function renderPanel(options: RenderPanelOptions) {
  let currentInput = options.input ?? makeInput()
  let currentSessionId = options.sessionId ?? SESSION_ID
  const inputActions = createInputActions()
  const useInput = ((selector: (state: InputState) => unknown) =>
    selector(currentInput)) as ComparePanelProps['useInput']

  const makeProps = (): ComparePanelProps =>
    ({
      controller: options.controller,
      sessionId: currentSessionId,
      useInput,
      inputActions: inputActions.actions,
      t: translate,
    }) as unknown as ComparePanelProps

  const view = render(<ComparePanel {...makeProps()} />)
  const update = (next: { readonly input?: InputState; readonly sessionId?: string }): void => {
    if (next.input !== undefined) currentInput = next.input
    if (next.sessionId !== undefined) currentSessionId = next.sessionId
    view.rerender(<ComparePanel {...makeProps()} />)
  }
  return { ...view, ...inputActions, update }
}

/**
 * 让一次润色请求落为 ready 态并渲染面板。
 * @param options - 输入（草稿 / 版本 / 引用 / 阶段）、结果文本与本次实际路由。
 * @returns 面板渲染句柄、控制器、假客户端、输入快照与路由。
 */
async function renderReady(
  options: {
    readonly input?: InputState
    readonly result?: string
    readonly route?: { readonly provider: string; readonly model: string }
  } = {},
) {
  const input = options.input ?? makeInput()
  const result = options.result ?? '润色后的结果'
  const route = options.route ?? { provider: 'p1', model: 'm1' }
  const fake = createFakeClient()
  const controller = createPolishController({ resolveClient: () => fake.client })
  controller.start(SESSION_ID, { text: input.draft, rev: input.draftRev })
  const view = renderPanel({ controller, input })
  await act(async () => {
    fake.pending[0]?.resolve({ text: result, provider: route.provider, model: route.model })
    await Promise.resolve()
    await Promise.resolve()
  })
  await waitFor(() => {
    expect(controller.get(SESSION_ID).status).toBe('ready')
  })
  return { ...view, controller, fake, input, result, route }
}

/**
 * 让一次润色请求以指定失败码落为 error 态并渲染面板。
 * @param code - 失败码。
 * @returns 面板渲染句柄、控制器、假客户端与输入快照。
 */
async function renderError(code: string) {
  const input = makeInput({ draft: '原文草稿', draftRev: 4 })
  const fake = createFakeClient()
  const controller = createPolishController({ resolveClient: () => fake.client })
  controller.start(SESSION_ID, { text: input.draft, rev: input.draftRev })
  const view = renderPanel({ controller, input })
  await act(async () => {
    fake.pending[0]?.reject(new PolishClientError(code as ClientFailureCode, 'boom'))
    await Promise.resolve()
    await Promise.resolve()
  })
  return { ...view, controller, fake, input }
}

describe('四态渲染', () => {
  it('idle 态返回 null，面板渲染为空', () => {
    const controller = createPolishController({ resolveClient: () => undefined })
    const { container } = renderPanel({ controller })

    expect(container.innerHTML).toBe('')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('loading 态显示进行中文案与取消按钮，点击取消调用 cancel 并 abort 在途请求', () => {
    const fake = createFakeClient()
    const controller = createPolishController({ resolveClient: () => fake.client })
    const input = makeInput({ draft: '待润色草稿', draftRev: 3 })
    controller.start(SESSION_ID, { text: input.draft, rev: input.draftRev })
    const view = renderPanel({ controller, input })

    expect(screen.getByText(zh['panel.loading'])).toBeTruthy()
    expect(view.setDraft).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: zh['panel.cancel'] }))

    expect(controller.get(SESSION_ID)).toEqual({ status: 'idle' })
    expect(fake.polishCalls[0]?.signal?.aborted).toBe(true)
    expect(view.container.innerHTML).toBe('')
  })

  it('ready 态双栏渲染原文与结果（保留换行的 pre），元信息条显示实际路由', async () => {
    const input = makeInput({ draft: '第一行\n第二行', draftRev: 2 })
    const ready = await renderReady({ input, result: '润色后第一行\n润色后第二行' })

    const pres = Array.from(ready.container.querySelectorAll('pre'))
    expect(pres.map((pre) => pre.textContent)).toEqual([
      '第一行\n第二行',
      '润色后第一行\n润色后第二行',
    ])
    expect(screen.getByText(zh['panel.original'])).toBeTruthy()
    expect(screen.getByText(zh['panel.result'])).toBeTruthy()
    expect(
      screen.getByText(translate('panel.route', { provider: 'p1', model: 'm1' })),
    ).toBeTruthy()
    // B3：内容区滚动容器在位（高度上限在 compare.module.css 的 .scroll 上，jsdom 不应用样式表）。
    expect(ready.container.querySelector('[class*="scroll"]')).toBeTruthy()
  })

  it('error 态显示按失败码映射的本地化文案', async () => {
    const error = await renderError('timeout')

    expect(screen.getByRole('alert').textContent).toBe(zh['error.timeout'])
    expect(screen.getByRole('button', { name: zh['panel.close'] })).toBeTruthy()
    expect(screen.getByRole('button', { name: zh['panel.retry'] })).toBeTruthy()
    expect(error.setDraft).not.toHaveBeenCalled()
  })

  it('已知失败码映射 error.<code>，未知码回退 error.fallback', async () => {
    for (const code of [...FAILURE_CODES, 'unavailable', 'bad-response'] as const) {
      const error = await renderError(code)
      expect(screen.getByRole('alert').textContent).toBe(
        (zh as Record<string, string>)[`error.${code}`],
      )
      error.unmount()
    }
    await renderError('mystery-code')
    expect(screen.getByRole('alert').textContent).toBe(zh['error.fallback'])
  })

  it('error 态保留原草稿：关闭只 discard，不调用 setDraft / persistDraft', async () => {
    const error = await renderError('too-long')

    expect(error.input.draft).toBe('原文草稿')
    fireEvent.click(screen.getByRole('button', { name: zh['panel.close'] }))

    expect(error.setDraft).not.toHaveBeenCalled()
    expect(error.persistDraft).not.toHaveBeenCalled()
    expect(error.controller.get(SESSION_ID)).toEqual({ status: 'idle' })
    expect(error.container.innerHTML).toBe('')
  })

  it('error 态点击重试以当前草稿与版本重新 start，仍不写草稿', async () => {
    const error = await renderError('timeout')
    error.update({ input: makeInput({ draft: '改过的草稿', draftRev: 9 }) })

    fireEvent.click(screen.getByRole('button', { name: zh['panel.retry'] }))

    expect(error.fake.polishCalls).toHaveLength(2)
    expect(error.fake.polishCalls[1]?.text).toBe('改过的草稿')
    expect(error.setDraft).not.toHaveBeenCalled()
    expect(error.controller.get(SESSION_ID).status).toBe('loading')
    expect(screen.getByText(zh['panel.loading'])).toBeTruthy()
  })
})

describe('ready 态采纳与防覆盖', () => {
  it('无变更点击采纳仅调用一次 setDraft(result)，不调用 persistDraft，随后面板关闭', async () => {
    const input = makeInput({ draft: '原文草稿', draftRev: 1 })
    const ready = await renderReady({ input, result: '润色后的结果' })

    const adopt = screen.getByRole('button', { name: zh['panel.adopt'] }) as HTMLButtonElement
    expect(adopt.disabled).toBe(false)
    fireEvent.click(adopt)

    expect(ready.setDraft).toHaveBeenCalledTimes(1)
    expect(ready.setDraft).toHaveBeenCalledWith('润色后的结果')
    expect(ready.persistDraft).not.toHaveBeenCalled()
    expect(ready.insertText).not.toHaveBeenCalled()
    expect(ready.insertQuote).not.toHaveBeenCalled()
    expect(ready.captureInsertion).not.toHaveBeenCalled()
    expect(ready.controller.get(SESSION_ID)).toEqual({ status: 'idle' })
    expect(ready.container.innerHTML).toBe('')
  })

  it('draftRev 变化时显示 stale 提示并禁用采纳，不写草稿', async () => {
    const ready = await renderReady({ input: makeInput({ draft: '原文草稿', draftRev: 1 }) })
    ready.update({ input: makeInput({ draft: '原文草稿', draftRev: 2 }) })

    expect(screen.getByText(zh['panel.stale'])).toBeTruthy()
    const adopt = screen.getByRole('button', { name: zh['panel.adopt'] }) as HTMLButtonElement
    expect(adopt.disabled).toBe(true)
    expect(adopt.title).toBe(zh['panel.stale'])

    fireEvent.click(adopt)
    expect(ready.setDraft).not.toHaveBeenCalled()
    expect(ready.controller.get(SESSION_ID).status).toBe('ready')
  })

  it('draftRev 不变但原文内容变化也判定为 stale，采纳禁用', async () => {
    const ready = await renderReady({ input: makeInput({ draft: '原文草稿', draftRev: 1 }) })
    ready.update({ input: makeInput({ draft: '原文被改过', draftRev: 1 }) })

    expect(screen.getByText(zh['panel.stale'])).toBeTruthy()
    const adopt = screen.getByRole('button', { name: zh['panel.adopt'] }) as HTMLButtonElement
    expect(adopt.disabled).toBe(true)
    fireEvent.click(adopt)
    expect(ready.setDraft).not.toHaveBeenCalled()
  })

  it('stale 不影响放弃：点击放弃丢弃结果并关闭面板', async () => {
    const ready = await renderReady({ input: makeInput({ draft: '原文草稿', draftRev: 1 }) })
    ready.update({ input: makeInput({ draft: '原文草稿', draftRev: 2 }) })

    fireEvent.click(screen.getByRole('button', { name: zh['panel.discard'] }))
    expect(ready.setDraft).not.toHaveBeenCalled()
    expect(ready.controller.get(SESSION_ID)).toEqual({ status: 'idle' })
    expect(ready.container.innerHTML).toBe('')
  })
})

describe('R2 含引用 / 命令认领的采纳警告与确认', () => {
  it('含引用草稿：显示警告，确认后才 setDraft(result) 一次（仅纯文本）', async () => {
    const input = makeInput({
      draft: '请参考 @file1 和 @file2',
      draftRev: 5,
      occurrences: [referenceOccurrence(1), referenceOccurrence(2)],
    })
    const ready = await renderReady({ input, result: '润色后的纯文本结果' })

    expect(screen.getByText(translate('panel.referenceWarning', { count: 2 }))).toBeTruthy()

    // 第一次点击采纳只进入确认步骤，不写草稿。
    fireEvent.click(screen.getByRole('button', { name: zh['panel.adopt'] }))
    expect(ready.setDraft).not.toHaveBeenCalled()
    expect(ready.controller.get(SESSION_ID).status).toBe('ready')
    expect(screen.getByRole('button', { name: zh['panel.cancel'] })).toBeTruthy()

    // 确认采纳：仅 setDraft(纯文本结果) 一次，不持久化、不调用其他输入动作。
    fireEvent.click(screen.getByRole('button', { name: zh['panel.adopt'] }))
    expect(ready.setDraft).toHaveBeenCalledTimes(1)
    expect(ready.setDraft).toHaveBeenCalledWith('润色后的纯文本结果')
    expect(ready.persistDraft).not.toHaveBeenCalled()
    expect(ready.insertText).not.toHaveBeenCalled()
    expect(ready.insertQuote).not.toHaveBeenCalled()
    expect(ready.captureInsertion).not.toHaveBeenCalled()
    expect(ready.addAttachments).not.toHaveBeenCalled()
    expect(ready.removeAttachment).not.toHaveBeenCalled()
    expect(ready.controller.get(SESSION_ID)).toEqual({ status: 'idle' })
    expect(ready.container.innerHTML).toBe('')
  })

  it('含引用草稿在确认步骤点击取消：回到原操作区且不写草稿', async () => {
    const input = makeInput({ occurrences: [referenceOccurrence(1)] })
    const ready = await renderReady({ input })

    fireEvent.click(screen.getByRole('button', { name: zh['panel.adopt'] }))
    expect(ready.setDraft).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: zh['panel.cancel'] }))

    expect(ready.setDraft).not.toHaveBeenCalled()
    expect(ready.controller.get(SESSION_ID).status).toBe('ready')
    expect(screen.getByRole('button', { name: zh['panel.discard'] })).toBeTruthy()
  })

  it('含已认领命令：显示命令警告，确认后 setDraft 一次', async () => {
    const input = makeInput({ phase: 'claimed', occurrences: [] })
    const ready = await renderReady({ input })

    expect(screen.getByText(zh['panel.commandWarning'])).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: zh['panel.adopt'] }))
    expect(ready.setDraft).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: zh['panel.adopt'] }))

    expect(ready.setDraft).toHaveBeenCalledTimes(1)
    expect(ready.setDraft).toHaveBeenCalledWith('润色后的结果')
    expect(ready.persistDraft).not.toHaveBeenCalled()
  })

  it('引用与命令认领同时存在时两条警告都显示，仍需确认', async () => {
    const input = makeInput({
      draft: '草稿 @file1',
      phase: 'claimed',
      occurrences: [referenceOccurrence(1)],
    })
    const ready = await renderReady({ input })

    expect(screen.getByText(translate('panel.referenceWarning', { count: 1 }))).toBeTruthy()
    expect(screen.getByText(zh['panel.commandWarning'])).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: zh['panel.adopt'] }))
    expect(ready.setDraft).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: zh['panel.adopt'] }))
    expect(ready.setDraft).toHaveBeenCalledTimes(1)
  })
})

describe('A4 路由元信息条', () => {
  it('ready 元信息条显示 PolishResult 携带的实际 provider/model（state.route）', async () => {
    const ready = await renderReady({
      route: { provider: 'zai-coding-cn', model: 'glm-5.4' },
    })

    expect(
      screen.getByText(translate('panel.route', { provider: 'zai-coding-cn', model: 'glm-5.4' })),
    ).toBeTruthy()
    expect(ready.controller.get(SESSION_ID)).toMatchObject({
      status: 'ready',
      route: { provider: 'zai-coding-cn', model: 'glm-5.4' },
    })
  })

  it('再次润色使用不同路由时元信息条跟随更新', async () => {
    const ready = await renderReady({ route: { provider: 'p1', model: 'm1' } })
    expect(
      screen.getByText(translate('panel.route', { provider: 'p1', model: 'm1' })),
    ).toBeTruthy()

    ready.controller.start(SESSION_ID, { text: ready.input.draft, rev: ready.input.draftRev })
    await act(async () => {
      ready.fake.pending[1]?.resolve({ text: '第二版结果', provider: 'p2', model: 'm2' })
      await Promise.resolve()
      await Promise.resolve()
    })
    await waitFor(() => {
      expect(screen.getByText('第二版结果')).toBeTruthy()
    })

    expect(
      screen.getByText(translate('panel.route', { provider: 'p2', model: 'm2' })),
    ).toBeTruthy()
    expect(
      screen.queryByText(translate('panel.route', { provider: 'p1', model: 'm1' })),
    ).toBeNull()
  })
})

describe('会话生命周期', () => {
  it('卸载时 cleanup 调用 release：清掉会话状态并 abort 在途请求', () => {
    const fake = createFakeClient()
    const controller = createPolishController({ resolveClient: () => fake.client })
    controller.start(SESSION_ID, { text: '原文草稿', rev: 1 })
    const view = renderPanel({ controller })

    expect(controller.get(SESSION_ID).status).toBe('loading')
    view.unmount()

    expect(controller.get(SESSION_ID)).toEqual({ status: 'idle' })
    expect(fake.polishCalls[0]?.signal?.aborted).toBe(true)
  })

  it('切换会话时 cleanup 释放旧会话状态，新会话保持自己的状态', () => {
    const fake = createFakeClient()
    const controller = createPolishController({ resolveClient: () => fake.client })
    controller.start('session-a', { text: 'A 草稿', rev: 1 })
    controller.start('session-b', { text: 'B 草稿', rev: 1 })
    const view = renderPanel({
      controller,
      sessionId: 'session-a',
      input: makeInput({ draft: 'A 草稿', draftRev: 1 }),
    })
    expect(screen.getByText(zh['panel.loading'])).toBeTruthy()

    view.update({
      sessionId: 'session-b',
      input: makeInput({ draft: 'B 草稿', draftRev: 1 }),
    })

    expect(controller.get('session-a')).toEqual({ status: 'idle' })
    expect(fake.polishCalls[0]?.signal?.aborted).toBe(true)
    expect(controller.get('session-b').status).toBe('loading')
    expect(screen.getByText(zh['panel.loading'])).toBeTruthy()
  })
})
