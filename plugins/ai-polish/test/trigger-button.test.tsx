// @vitest-environment jsdom
/**
 * 触发按钮组件测试（任务 3.4，code-design ③3.4 门禁与点击逻辑 + R2 裁决）。
 *
 * 断言面（tasks.md 3.4 验证句）：
 * - 常态：按钮可点击、`title` 为 `trigger.title`，点击后 `controller.start` 收到精确
 *   `{ text, rev }`（以当前输入快照为准）；
 * - 空草稿（空串 / 纯空白）、loading、超限（`title` 带 `{limit}` 插值）禁用：
 *   `aria-disabled="true"` + 本地化 `title`，点击不调用 `start`；
 * - `enabled=false` 且配置 ready 返回 null（不渲染按钮）；
 * - 含引用胶囊（`occurrences` 非空）与已认领命令（`phase !== 'plain'`）保持可点击——R2；
 * - 配置未就绪（表单缺席 / `resolveForm` 抛错 / `status` 非 ready / ready 无值）按默认
 *   渲染但禁用并提示 `trigger.disabled.config`；
 * - 订阅输入、控制器与配置快照：loading 切换即时禁用，`enabled` 切换即时隐藏 / 显示，
 *   卸载后退订。
 *
 * 组件用真实渲染 + 假控制器 / 假表单；`t` 用 zh 词典模拟框架注入（与 locale 服务同一
 * 插值实现）。
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  AiPolishSettings,
  ConfigFormLike,
  ConfigFormSnapshotLike,
} from '../src/client/form.ts'
import { NS, zh } from '../src/client/locales.ts'
import type { PolishController, SessionPolishState } from '../src/client/store.ts'
import { TriggerButton, type TriggerButtonProps } from '../src/client/TriggerButton.tsx'

afterEach(cleanup)

type Translate = TranslateNS<typeof NS>

/** 测试用输入状态切片（组件只读这四个字段）。 */
interface TestInput {
  readonly draft: string
  readonly draftRev: number
  readonly phase: 'plain' | 'adjudicating' | 'claimed' | 'submitting' | 'sending'
  readonly occurrences: readonly unknown[]
}

/** 用 canonical 中文词典模拟框架注入的 `t`（含 `{name}` 插值）。 */
function translate(key: Parameters<Translate>[0], params?: Record<string, unknown>): string {
  const template = (zh as Record<string, string>)[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  )
}

/** 一份默认设置（与宿主 DEFAULT_SETTINGS 同值的测试夹具）。 */
const SETTINGS: AiPolishSettings = {
  enabled: true,
  provider: 'p1',
  model: 'm1',
  prompt: '',
  reasoningEffort: '',
  inputCharLimit: 12000,
  outputCharLimit: 24000,
}

/** 构造一份输入状态快照。 */
function makeInput(overrides: Partial<TestInput> = {}): TestInput {
  return { draft: '请润色这段文字', draftRev: 7, phase: 'plain', occurrences: [], ...overrides }
}

/** 假的设置表单：快照可发布、记录订阅人数。 */
function createFakeForm(
  initial: ConfigFormSnapshotLike<AiPolishSettings> = {
    status: 'ready',
    value: SETTINGS,
    writable: true,
  },
) {
  let current = initial
  const listeners = new Set<() => void>()
  const emit = (): void => {
    for (const listener of Array.from(listeners)) listener()
  }
  const publish = (next: ConfigFormSnapshotLike<AiPolishSettings>): void => {
    current = next
    emit()
  }
  const subscribe = vi.fn((listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  })
  const form: ConfigFormLike<AiPolishSettings> = {
    getSnapshot: () => current,
    subscribe: (listener) => subscribe(listener),
    set: () => true,
    mutate: () => true,
  }
  return {
    form,
    publish,
    subscribe,
    getSnapshot: () => current,
    listenerCount: () => listeners.size,
  }
}

/** 假的会话控制器：状态可发布、`start` 记录调用。 */
function createFakeController(initialState: SessionPolishState = { status: 'idle' }) {
  let state = initialState
  const listeners = new Set<() => void>()
  const get = vi.fn((_sessionId: string): SessionPolishState => state)
  const subscribe = vi.fn((_sessionId: string, listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  })
  const start = vi.fn(
    (_sessionId: string, _original: { text: string; rev: number }): void => {},
  )
  const controller: PolishController = {
    get: (sessionId) => get(sessionId),
    subscribe: (sessionId, listener) => subscribe(sessionId, listener),
    start: (sessionId, original) => start(sessionId, original),
    cancel: () => {},
    discard: () => {},
    release: () => {},
    dispose: () => {},
  }
  const publish = (next: SessionPolishState): void => {
    state = next
    for (const listener of Array.from(listeners)) listener()
  }
  return {
    controller,
    get,
    subscribe,
    start,
    publish,
    listenerCount: () => listeners.size,
  }
}

/** 渲染选项。 */
interface SetupOptions {
  readonly input?: Partial<TestInput>
  readonly form?: ConfigFormLike<AiPolishSettings> | undefined
  readonly resolveForm?: () => ConfigFormLike<AiPolishSettings> | undefined
  readonly fakeController?: ReturnType<typeof createFakeController>
  readonly sessionId?: string
}

/**
 * 渲染触发按钮（带假 `useInput` / 假控制器 / 假表单注入面）。
 * @param options - 输入初始切片、表单、控制器与 sessionId 覆写。
 * @returns render 结果、mock 与更新输入后重渲染的辅助。
 */
function setup(options: SetupOptions = {}) {
  let input = makeInput(options.input)
  const fakeController = options.fakeController ?? createFakeController()
  const resolveForm = options.resolveForm ?? (() => options.form)
  const props = {
    controller: fakeController.controller,
    resolveForm,
    useInput: <T,>(selector: (state: TestInput) => T): T => selector(input),
    inputActions: {},
    sessionId: options.sessionId ?? 'session-1',
    t: translate,
  } as unknown as TriggerButtonProps
  const view = render(<TriggerButton {...props} />)
  const updateInput = (overrides: Partial<TestInput>): void => {
    input = { ...input, ...overrides }
    view.rerender(<TriggerButton {...props} />)
  }
  return { ...view, ...fakeController, updateInput, props }
}

describe('常态与点击', () => {
  it('草稿非空时按钮可点击，title 为 trigger.title，点击调用 controller.start 精确参数', () => {
    const fake = createFakeController()
    const form = createFakeForm()
    setup({ form: form.form, fakeController: fake, sessionId: 'sess-42' })

    const button = screen.getByRole('button', { name: zh['trigger.label'] })
    expect(button.getAttribute('aria-disabled')).toBe('false')
    expect(button.getAttribute('aria-busy')).toBe('false')
    expect(button.getAttribute('title')).toBe(zh['trigger.title'])

    fireEvent.click(button)

    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(fake.start).toHaveBeenCalledWith('sess-42', { text: '请润色这段文字', rev: 7 })
  })

  it('点击时传当前输入快照：重渲染后使用最新 draft 与 draftRev', () => {
    const fake = createFakeController()
    const form = createFakeForm()
    const view = setup({
      form: form.form,
      fakeController: fake,
      input: { draft: '旧草稿', draftRev: 1 },
    })

    view.updateInput({ draft: '新草稿', draftRev: 9 })
    fireEvent.click(screen.getByRole('button', { name: zh['trigger.label'] }))

    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(fake.start).toHaveBeenCalledWith('session-1', { text: '新草稿', rev: 9 })
  })
})

describe('禁用门禁（aria-disabled + 本地化 title）', () => {
  it('空草稿与纯空白草稿禁用，点击不调用 start', () => {
    for (const draft of ['', '   \n\t']) {
      const fake = createFakeController()
      const form = createFakeForm()
      const view = setup({ form: form.form, fakeController: fake, input: { draft } })

      const button = screen.getByRole('button', { name: zh['trigger.label'] })
      expect(button.getAttribute('aria-disabled')).toBe('true')
      expect(button.getAttribute('title')).toBe(zh['trigger.disabled.empty'])

      fireEvent.click(button)
      expect(fake.start).not.toHaveBeenCalled()
      view.unmount()
    }
  })

  it('润色进行中禁用，显示 busy 文案与 loading 原因 title，点击不调用 start', () => {
    const fake = createFakeController({
      status: 'loading',
      requestId: 1,
      original: '请润色这段文字',
      originalRev: 7,
    })
    const form = createFakeForm()
    setup({ form: form.form, fakeController: fake })

    const button = screen.getByRole('button', { name: zh['trigger.busy'] })
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(button.getAttribute('title')).toBe(zh['trigger.disabled.loading'])

    fireEvent.click(button)
    expect(fake.start).not.toHaveBeenCalled()
  })

  it('草稿超限禁用，title 带 {limit} 插值；恰好等于上限可点击', () => {
    const form = createFakeForm({
      status: 'ready',
      value: { ...SETTINGS, inputCharLimit: 10 },
      writable: true,
    })
    const fake = createFakeController()
    const view = setup({ form: form.form, fakeController: fake, input: { draft: '12345678901' } })

    const button = screen.getByRole('button', { name: zh['trigger.label'] })
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.getAttribute('title')).toBe(
      translate('trigger.disabled.too-long', { limit: 10 }),
    )
    expect(button.getAttribute('title')).toContain('10')

    fireEvent.click(button)
    expect(fake.start).not.toHaveBeenCalled()
    view.unmount()

    const boundaryFake = createFakeController()
    const boundaryForm = createFakeForm({
      status: 'ready',
      value: { ...SETTINGS, inputCharLimit: 10 },
      writable: true,
    })
    setup({ form: boundaryForm.form, fakeController: boundaryFake, input: { draft: '1234567890' } })
    const enabledButton = screen.getByRole('button', { name: zh['trigger.label'] })
    expect(enabledButton.getAttribute('aria-disabled')).toBe('false')
    fireEvent.click(enabledButton)
    expect(boundaryFake.start).toHaveBeenCalledTimes(1)
  })
})

describe('R2 裁决：含引用 / 已认领命令保持可点击', () => {
  it('含引用胶囊（occurrences 非空）保持可点击', () => {
    const fake = createFakeController()
    const form = createFakeForm()
    setup({
      form: form.form,
      fakeController: fake,
      input: {
        draft: '@file hello',
        draftRev: 3,
        phase: 'plain',
        occurrences: [{ start: 0, end: 5, ref: '@file' }],
      },
    })

    const button = screen.getByRole('button', { name: zh['trigger.label'] })
    expect(button.getAttribute('aria-disabled')).toBe('false')
    fireEvent.click(button)
    expect(fake.start).toHaveBeenCalledWith('session-1', { text: '@file hello', rev: 3 })
  })

  it('已认领命令（phase 非 plain）也保持可点击', () => {
    const fake = createFakeController()
    const form = createFakeForm()
    setup({
      form: form.form,
      fakeController: fake,
      input: { draft: '/review 草稿', draftRev: 4, phase: 'claimed', occurrences: [] },
    })

    const button = screen.getByRole('button', { name: zh['trigger.label'] })
    expect(button.getAttribute('aria-disabled')).toBe('false')
    fireEvent.click(button)
    expect(fake.start).toHaveBeenCalledWith('session-1', { text: '/review 草稿', rev: 4 })
  })
})

describe('启用开关与配置 fail-closed（A5/R1）', () => {
  it('配置 ready 且 enabled=false 返回 null（不渲染按钮）', () => {
    const fake = createFakeController()
    const form = createFakeForm({
      status: 'ready',
      value: { ...SETTINGS, enabled: false },
      writable: true,
    })
    const view = setup({ form: form.form, fakeController: fake })

    expect(screen.queryByRole('button')).toBeNull()
    expect(view.container.innerHTML).toBe('')
  })

  it('resolveForm() 返回 undefined 时按默认渲染、禁用并提示配置未就绪', () => {
    const fake = createFakeController()
    setup({ resolveForm: () => undefined, fakeController: fake })

    const button = screen.getByRole('button', { name: zh['trigger.label'] })
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.getAttribute('title')).toBe(zh['trigger.disabled.config'])
    fireEvent.click(button)
    expect(fake.start).not.toHaveBeenCalled()
  })

  it('resolveForm() 抛错按表单缺席处理，不向渲染层抛异常', () => {
    const fake = createFakeController()
    setup({
      resolveForm: () => {
        throw new Error('configForms missing')
      },
      fakeController: fake,
    })

    const button = screen.getByRole('button', { name: zh['trigger.label'] })
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.getAttribute('title')).toBe(zh['trigger.disabled.config'])
  })

  it('status 为 loading / unavailable / ready 但无值时禁用并提示配置未就绪', () => {
    const states: readonly ConfigFormSnapshotLike<AiPolishSettings>[] = [
      { status: 'loading', value: undefined, writable: true },
      { status: 'unavailable', value: undefined, writable: true },
      { status: 'ready', value: undefined, writable: true },
    ]
    for (const state of states) {
      const fake = createFakeController()
      const form = createFakeForm(state)
      const view = setup({ form: form.form, fakeController: fake })

      const button = screen.getByRole('button', { name: zh['trigger.label'] })
      expect(button.getAttribute('aria-disabled')).toBe('true')
      expect(button.getAttribute('title')).toBe(zh['trigger.disabled.config'])
      fireEvent.click(button)
      expect(fake.start).not.toHaveBeenCalled()
      view.unmount()
    }
  })
})

describe('订阅与生命周期清理', () => {
  it('控制器状态切到 loading 即时禁用，恢复 idle 后重新可点击', () => {
    const fake = createFakeController()
    const form = createFakeForm()
    setup({ form: form.form, fakeController: fake })

    const button = (): HTMLElement => screen.getByRole('button', { name: /润色/ })
    expect(button().getAttribute('aria-disabled')).toBe('false')

    act(() => {
      fake.publish({ status: 'loading', requestId: 2, original: '请润色这段文字', originalRev: 7 })
    })
    expect(button().getAttribute('aria-disabled')).toBe('true')
    expect(button().getAttribute('title')).toBe(zh['trigger.disabled.loading'])

    act(() => {
      fake.publish({ status: 'idle' })
    })
    expect(button().getAttribute('aria-disabled')).toBe('false')
    expect(button().getAttribute('title')).toBe(zh['trigger.title'])
  })

  it('配置快照更新：enabled 切 false 隐藏、恢复 true 显示，status 切 loading 禁用提示', () => {
    const form = createFakeForm()
    const fake = createFakeController()
    setup({ form: form.form, fakeController: fake })
    expect(screen.getByRole('button')).toBeTruthy()

    act(() => {
      form.publish({ status: 'ready', value: { ...SETTINGS, enabled: false }, writable: true })
    })
    expect(screen.queryByRole('button')).toBeNull()

    act(() => {
      form.publish({ status: 'ready', value: SETTINGS, writable: true })
    })
    expect(screen.getByRole('button')).toBeTruthy()

    act(() => {
      form.publish({ status: 'loading', value: undefined, writable: true })
    })
    expect(screen.getByRole('button').getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByRole('button').getAttribute('title')).toBe(zh['trigger.disabled.config'])
  })

  it('卸载后退订控制器与表单监听，后续发布不抛异常', () => {
    const form = createFakeForm()
    const fake = createFakeController()
    const view = setup({ form: form.form, fakeController: fake })

    expect(fake.listenerCount()).toBe(1)
    expect(form.listenerCount()).toBe(1)

    view.unmount()
    expect(fake.listenerCount()).toBe(0)
    expect(form.listenerCount()).toBe(0)
    expect(() => {
      fake.publish({ status: 'idle' })
      form.publish({ status: 'ready', value: SETTINGS, writable: true })
    }).not.toThrow()
  })
})
