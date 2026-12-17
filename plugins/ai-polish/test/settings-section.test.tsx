// @vitest-environment jsdom
/**
 * 「AI 润色」设置分节组件测试（任务 3.6，code-design ③3.4 表单行为规则）。
 *
 * 断言面（tasks.md 3.6 验证句 + 行为规则）：
 * - 渲染 7 个字段（enabled / provider / model / prompt / reasoningEffort /
 *   inputCharLimit / outputCharLimit），字段顺序与 `SETTINGS_KEYS` 对齐；
 * - `enabled` 修改走 `form.set`；`provider` / `model` 修改走 `form.mutate` 两 ops；
 * - 路由与档位 RPC 懒加载（表单未 ready 不请求）；
 * - 非法数字（0、小数、负数）不调用写并显示校验错误；合法整数失焦 / 回车提交；
 * - `writable:false` 全部控件禁用 + 只读文案；写入返回 false / reject 显示失败文案；
 * - `status:'loading'/'unavailable'`、ready 但无值、`resolveForm()` 缺席都有状态文案；
 * - 提示词 placeholder 与 `<details>` 内置提示词预览；
 * - `close` owner 份额被忽略；外部快照发布更新受控控件。
 *
 * 组件用真实渲染 + 假表单 / 假客户端；`@testing-library/react` 的 `t` 用 zh 词典模拟
 * 框架注入（与 locale 服务同一插值实现）。
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import {
  DEFAULT_PROMPT,
  SETTINGS_KEYS,
  type EffortsResult,
  type PolishResult,
  type RouteList,
} from '../src/contract.ts'
import type { PolishClient } from '../src/client/api.ts'
import type {
  AiPolishSettings,
  ConfigFormLike,
  ConfigFormSetOp,
  ConfigFormSnapshotLike,
} from '../src/client/form.ts'
import { SettingsSection, type SettingsSectionProps } from '../src/client/SettingsSection.tsx'
import { NS, zh } from '../src/client/locales.ts'

afterEach(cleanup)

type Translate = TranslateNS<typeof NS>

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
  reasoningEffort: 'low',
  inputCharLimit: 12000,
  outputCharLimit: 24000,
}

/** 两条 provider、三个 model 的路由列表，默认选择 p1/m1。 */
const ROUTE_LIST: RouteList = {
  routes: [
    { provider: 'p1', providerName: '提供商一', model: 'm1', modelName: '模型一' },
    { provider: 'p1', providerName: '提供商一', model: 'm2', modelName: '模型二' },
    { provider: 'p2', providerName: '提供商二', model: 'm3', modelName: '模型三' },
  ],
  defaultSelection: { provider: 'p1', model: 'm1' },
}

/** 两个思考档位，默认档 low。 */
const EFFORTS: EffortsResult = {
  efforts: [
    { id: 'low', name: '低' },
    { id: 'high', name: '高' },
  ],
  defaultEffort: 'low',
}

/** 一个可控的延迟值（用于观察 loading 态）。 */
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

/**
 * 假的设置表单：快照可发布、set/mutate 记录调用并默认把操作写回快照。
 * @param initial - 初始设置值。
 * @param overrides - 覆盖快照字段（status / value / writable）。
 * @returns 表单、两个写 mock 与发布函数。
 */
function createFakeForm(
  initial: AiPolishSettings = SETTINGS,
  overrides: Partial<ConfigFormSnapshotLike<AiPolishSettings>> = {},
) {
  let snapshot: ConfigFormSnapshotLike<AiPolishSettings> = {
    status: 'ready',
    value: initial,
    writable: true,
    ...overrides,
  }
  const listeners = new Set<() => void>()
  const emit = (): void => {
    for (const listener of Array.from(listeners)) listener()
  }
  const publish = (next: ConfigFormSnapshotLike<AiPolishSettings>): void => {
    snapshot = next
    emit()
  }
  const applyOps = (ops: readonly ConfigFormSetOp[]): void => {
    if (snapshot.value === undefined) return
    const nextValue = { ...snapshot.value } as Record<string, unknown>
    for (const op of ops) {
      const key = op.path[0]
      if (op.path.length === 1 && key !== undefined) nextValue[key] = op.value
    }
    snapshot = { ...snapshot, value: nextValue as unknown as AiPolishSettings }
    emit()
  }
  const setMock = vi.fn(async (field: string, value: unknown): Promise<boolean> => {
    applyOps([{ op: 'set', path: [field], value }])
    return true
  })
  const mutateMock = vi.fn(async (ops: readonly ConfigFormSetOp[]): Promise<boolean> => {
    applyOps(ops)
    return true
  })
  const form: ConfigFormLike<AiPolishSettings> = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set: (field, value) => setMock(field, value),
    mutate: (ops) => mutateMock(ops),
  }
  return { form, setMock, mutateMock, publish, getSnapshot: () => snapshot }
}

/** 假的 `/ai-polish` 客户端：三方法均为可覆写的 vi.fn。 */
function createFakeClient() {
  const listRoutes = vi.fn(async (_signal?: AbortSignal): Promise<RouteList> => ROUTE_LIST)
  const resolveEfforts = vi.fn(
    async (_provider: string, _model: string, _signal?: AbortSignal): Promise<EffortsResult> =>
      EFFORTS,
  )
  const polish = vi.fn(
    async (_text: string): Promise<PolishResult> => ({ text: '润色结果', provider: 'p1', model: 'm1' }),
  )
  const client: PolishClient = { listRoutes, resolveEfforts, polish }
  return { client, listRoutes, resolveEfforts, polish }
}

/**
 * 渲染设置分节。
 * @param form - `resolveForm()` 的返回值。
 * @param client - `resolveClient()` 的返回值。
 * @param options - 可覆写 `resolveForm`（测抛错）或检查 `close` 是否被调用。
 * @returns render 结果与 close spy。
 */
function renderWith(
  form: ConfigFormLike<AiPolishSettings> | undefined,
  client: PolishClient | undefined,
  options: {
    readonly resolveForm?: () => ConfigFormLike<AiPolishSettings> | undefined
  } = {},
) {
  const close = vi.fn()
  const props = {
    resolveForm: options.resolveForm ?? (() => form),
    resolveClient: () => client,
    t: translate,
    close,
  } as unknown as SettingsSectionProps
  return { ...render(<SettingsSection {...props} />), close }
}

/** 取一个控件（按 role + 可访问名）。 */
function comboboxOf(label: string): HTMLSelectElement {
  return screen.getByRole('combobox', { name: label }) as HTMLSelectElement
}

/** 取一个数字输入框（按可访问名）。 */
function spinbuttonOf(label: string): HTMLInputElement {
  return screen.getByRole('spinbutton', { name: label }) as HTMLInputElement
}

describe('状态态（fail-closed）', () => {
  it('resolveForm() 返回 undefined 时显示不可用文案且不渲染控件', () => {
    const fc = createFakeClient()

    renderWith(undefined, fc.client)

    expect(screen.getByText(zh['settings.title'])).toBeTruthy()
    expect(screen.getByText(zh['settings.description'])).toBeTruthy()
    expect(screen.getByText(zh['settings.status.unavailable'])).toBeTruthy()
    expect(screen.queryByRole('switch')).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(fc.listRoutes).not.toHaveBeenCalled()
  })

  it('resolveForm() 抛错按不可用态处理', () => {
    const fc = createFakeClient()

    renderWith(undefined, fc.client, {
      resolveForm: () => {
        throw new Error('configForms missing')
      },
    })

    expect(screen.getByText(zh['settings.status.unavailable'])).toBeTruthy()
    expect(screen.queryByRole('switch')).toBeNull()
  })

  it('status:loading 显示加载文案，不发起路由 / 档位请求', () => {
    const fake = createFakeForm(SETTINGS, { status: 'loading', value: undefined })
    const fc = createFakeClient()

    renderWith(fake.form, fc.client)

    expect(screen.getByText(zh['settings.status.loading'])).toBeTruthy()
    expect(screen.queryByRole('switch')).toBeNull()
    expect(fc.listRoutes).not.toHaveBeenCalled()
    expect(fc.resolveEfforts).not.toHaveBeenCalled()
  })

  it('status:unavailable 显示不可用文案，不渲染控件', () => {
    const fake = createFakeForm(SETTINGS, { status: 'unavailable' })
    const fc = createFakeClient()

    renderWith(fake.form, fc.client)

    expect(screen.getByText(zh['settings.status.unavailable'])).toBeTruthy()
    expect(screen.queryByRole('switch')).toBeNull()
    expect(fc.listRoutes).not.toHaveBeenCalled()
  })

  it('status:ready 但 value 为空时显示空态', () => {
    const fake = createFakeForm(SETTINGS, { value: undefined })
    const fc = createFakeClient()

    renderWith(fake.form, fc.client)

    expect(screen.getByText(zh['settings.status.empty'])).toBeTruthy()
    expect(screen.queryByRole('combobox')).toBeNull()
  })
})

describe('7 字段渲染与懒加载', () => {
  it('按 SETTINGS_KEYS 顺序渲染 7 个字段，标签 / 占位 / 提示词预览在位', async () => {
    const fake = createFakeForm()
    const fc = createFakeClient()
    const { close } = renderWith(fake.form, fc.client)

    const rows = Array.from(document.querySelectorAll('[data-field]')).map((row) =>
      row.getAttribute('data-field'),
    )
    expect(rows).toEqual([...SETTINGS_KEYS])
    expect(rows).toHaveLength(7)

    const toggle = screen.getByRole('switch', { name: zh['settings.enabled.label'] })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    expect(comboboxOf(zh['settings.provider.label']).value).toBe('p1')
    expect(comboboxOf(zh['settings.model.label']).value).toBe('m1')
    expect(comboboxOf(zh['settings.reasoningEffort.label']).value).toBe('low')
    expect(spinbuttonOf(zh['settings.inputCharLimit.label']).value).toBe('12000')
    expect(spinbuttonOf(zh['settings.outputCharLimit.label']).value).toBe('24000')

    const textarea = screen.getByRole('textbox', {
      name: zh['settings.prompt.label'],
    }) as HTMLTextAreaElement
    expect(textarea.placeholder).toBe(zh['settings.prompt.placeholder'])
    const promptRow = textarea.closest('[data-field="prompt"]')
    const preview = promptRow?.querySelector('details')
    expect(preview?.querySelector('summary')?.textContent).toBe(zh['settings.prompt.preview'])
    expect(preview?.querySelector('pre')?.textContent).toBe(DEFAULT_PROMPT)

    // 路由与档位都懒加载一次。
    await waitFor(() => {
      expect(fc.listRoutes).toHaveBeenCalledTimes(1)
      expect(fc.resolveEfforts).toHaveBeenCalledWith('p1', 'm1', expect.anything())
    })
    await screen.findByRole('option', { name: '提供商二' })
    expect(Array.from(comboboxOf(zh['settings.provider.label']).options).map((o) => o.textContent))
      .toEqual([zh['settings.provider.placeholder'], '提供商一', '提供商二'])
    expect(Array.from(comboboxOf(zh['settings.model.label']).options).map((o) => o.textContent))
      .toEqual([zh['settings.model.placeholder'], '模型一', '模型二'])

    // close owner 份额被忽略：外壳自己的关闭按钮负责离开页面。
    expect(close).not.toHaveBeenCalled()
  })

  it('resolveClient() 返回 undefined 时路由 / 档位显示不可用，但 7 个控件仍渲染', () => {
    const fake = createFakeForm()

    renderWith(fake.form, undefined)

    expect(screen.getByText(zh['settings.routes.unavailable'])).toBeTruthy()
    expect(screen.getByText(zh['settings.efforts.unavailable'])).toBeTruthy()
    expect(screen.getByRole('switch')).toBeTruthy()
    expect(screen.getAllByRole('combobox')).toHaveLength(3)
    expect(screen.getAllByRole('spinbutton')).toHaveLength(2)
  })

  it('listRoutes 失败时显示路由不可用文案', async () => {
    const fake = createFakeForm()
    const fc = createFakeClient()
    fc.listRoutes.mockRejectedValueOnce(new Error('boom'))

    renderWith(fake.form, fc.client)

    await waitFor(() => {
      expect(screen.getByText(zh['settings.routes.unavailable'])).toBeTruthy()
    })
  })

  it('路由加载中显示加载文案，resolve 后出现下拉选项', async () => {
    const fake = createFakeForm()
    const fc = createFakeClient()
    const pending = deferred<RouteList>()
    fc.listRoutes.mockReturnValueOnce(pending.promise)

    renderWith(fake.form, fc.client)

    expect(screen.getByText(zh['settings.routes.loading'])).toBeTruthy()
    await act(async () => {
      pending.resolve(ROUTE_LIST)
    })
    await screen.findByRole('option', { name: '提供商二' })
    expect(screen.queryByText(zh['settings.routes.loading'])).toBeNull()
  })

  it('路由为空且无默认选择时显示空文案，不请求档位', async () => {
    const fake = createFakeForm({ ...SETTINGS, provider: '', model: '', reasoningEffort: '' })
    const fc = createFakeClient()
    fc.listRoutes.mockResolvedValueOnce({ routes: [], defaultSelection: null })

    renderWith(fake.form, fc.client)

    await waitFor(() => {
      expect(screen.getByText(zh['settings.routes.empty'])).toBeTruthy()
    })
    expect(fc.resolveEfforts).not.toHaveBeenCalled()
    expect(screen.getByText(zh['settings.efforts.unavailable'])).toBeTruthy()
  })

  it('档位加载中显示加载文案并禁用下拉；无档位时禁用并提示', async () => {
    const fake = createFakeForm()
    const fc = createFakeClient()
    const pending = deferred<EffortsResult>()
    fc.resolveEfforts.mockReturnValueOnce(pending.promise)

    renderWith(fake.form, fc.client)

    const effortSelect = comboboxOf(zh['settings.reasoningEffort.label'])
    expect(screen.getByText(zh['settings.efforts.loading'])).toBeTruthy()
    expect(effortSelect.disabled).toBe(true)

    await act(async () => {
      pending.resolve({ efforts: [] })
    })
    await waitFor(() => {
      expect(screen.getByText(zh['settings.efforts.empty'])).toBeTruthy()
    })
    expect(effortSelect.disabled).toBe(true)
  })

  it('resolveEfforts 失败时显示档位不可用且禁用下拉', async () => {
    const fake = createFakeForm()
    const fc = createFakeClient()
    fc.resolveEfforts.mockRejectedValueOnce(new Error('boom'))

    renderWith(fake.form, fc.client)

    const effortSelect = comboboxOf(zh['settings.reasoningEffort.label'])
    await waitFor(() => {
      expect(screen.getByText(zh['settings.efforts.unavailable'])).toBeTruthy()
    })
    expect(effortSelect.disabled).toBe(true)
  })
})

describe('写入行为', () => {
  it('enabled 开关修改调用 form.set，快照更新后勾选态跟随', async () => {
    const fake = createFakeForm()
    const fc = createFakeClient()
    renderWith(fake.form, fc.client)

    const toggle = screen.getByRole('switch', { name: zh['settings.enabled.label'] })
    fireEvent.click(toggle)

    await waitFor(() => {
      expect(fake.setMock).toHaveBeenCalledTimes(1)
    })
    expect(fake.setMock).toHaveBeenCalledWith('enabled', false)
    expect(fake.mutateMock).not.toHaveBeenCalled()
    await waitFor(() => {
      expect(toggle.getAttribute('aria-checked')).toBe('false')
    })
  })

  it('provider 变更用 form.mutate 原子写入 provider/model 两个 ops', async () => {
    const fake = createFakeForm()
    const fc = createFakeClient()
    renderWith(fake.form, fc.client)

    const providerSelect = comboboxOf(zh['settings.provider.label'])
    await screen.findByRole('option', { name: '提供商二' })
    fireEvent.change(providerSelect, { target: { value: 'p2' } })

    await waitFor(() => {
      expect(fake.mutateMock).toHaveBeenCalledTimes(1)
    })
    expect(fake.mutateMock).toHaveBeenCalledWith([
      { op: 'set', path: ['provider'], value: 'p2' },
      { op: 'set', path: ['model'], value: '' },
    ])
    expect(fake.setMock).not.toHaveBeenCalled()
    await waitFor(() => {
      expect(providerSelect.value).toBe('p2')
    })
    expect(comboboxOf(zh['settings.model.label']).value).toBe('')
  })

  it('model 变更用 form.mutate 原子写入 provider/model 两个 ops', async () => {
    const fake = createFakeForm()
    const fc = createFakeClient()
    renderWith(fake.form, fc.client)

    const modelSelect = comboboxOf(zh['settings.model.label'])
    await screen.findByRole('option', { name: '模型二' })
    fireEvent.change(modelSelect, { target: { value: 'm2' } })

    await waitFor(() => {
      expect(fake.mutateMock).toHaveBeenCalledWith([
        { op: 'set', path: ['provider'], value: 'p1' },
        { op: 'set', path: ['model'], value: 'm2' },
      ])
    })
  })

  it('reasoningEffort 在档位加载后可改并走 form.set', async () => {
    const fake = createFakeForm()
    const fc = createFakeClient()
    renderWith(fake.form, fc.client)

    const effortSelect = comboboxOf(zh['settings.reasoningEffort.label'])
    await waitFor(() => {
      expect(effortSelect.disabled).toBe(false)
    })
    await screen.findByRole('option', { name: '高' })
    fireEvent.change(effortSelect, { target: { value: 'high' } })

    await waitFor(() => {
      expect(fake.setMock).toHaveBeenCalledWith('reasoningEffort', 'high')
    })
  })

  it('prompt 文本域本地 draft 失焦提交 form.set（非键入即写）', async () => {
    const fake = createFakeForm()
    const fc = createFakeClient()
    renderWith(fake.form, fc.client)

    const textarea = screen.getByRole('textbox', {
      name: zh['settings.prompt.label'],
    }) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '自定义提示词' } })
    expect(fake.setMock).not.toHaveBeenCalled()
    fireEvent.blur(textarea)

    await waitFor(() => {
      expect(fake.setMock).toHaveBeenCalledWith('prompt', '自定义提示词')
    })
  })

  it('inputCharLimit 非法数字（0 / 小数）不写入并保留输入与校验错误；合法整数失焦写入', async () => {
    const fake = createFakeForm()
    const fc = createFakeClient()
    renderWith(fake.form, fc.client)

    const input = spinbuttonOf(zh['settings.inputCharLimit.label'])

    fireEvent.change(input, { target: { value: '0' } })
    fireEvent.blur(input)
    await waitFor(() => {
      expect(screen.getByText(zh['settings.validation.integer'])).toBeTruthy()
    })
    expect(fake.setMock).not.toHaveBeenCalled()
    expect(input.value).toBe('0')

    fireEvent.change(input, { target: { value: '1.5' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => {
      expect(screen.getByText(zh['settings.validation.integer'])).toBeTruthy()
    })
    expect(fake.setMock).not.toHaveBeenCalled()
    expect(input.value).toBe('1.5')

    fireEvent.change(input, { target: { value: '500' } })
    fireEvent.blur(input)
    await waitFor(() => {
      expect(fake.setMock).toHaveBeenCalledWith('inputCharLimit', 500)
    })
    await waitFor(() => {
      expect(screen.queryByText(zh['settings.validation.integer'])).toBeNull()
    })
  })

  it('outputCharLimit 负数不写入；回车提交合法整数', async () => {
    const fake = createFakeForm()
    const fc = createFakeClient()
    renderWith(fake.form, fc.client)

    const input = spinbuttonOf(zh['settings.outputCharLimit.label'])

    fireEvent.change(input, { target: { value: '-5' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => {
      expect(screen.getByText(zh['settings.validation.integer'])).toBeTruthy()
    })
    expect(fake.setMock).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: '30000' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => {
      expect(fake.setMock).toHaveBeenCalledWith('outputCharLimit', 30000)
    })
  })

  it('写入返回 false 时显示失败文案并保留表单镜像值', async () => {
    const fake = createFakeForm()
    fake.setMock.mockResolvedValueOnce(false)
    const fc = createFakeClient()
    renderWith(fake.form, fc.client)

    const toggle = screen.getByRole('switch', { name: zh['settings.enabled.label'] })
    fireEvent.click(toggle)

    await waitFor(() => {
      expect(screen.getByText(zh['settings.saveFailed'])).toBeTruthy()
    })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
  })

  it('写入 reject 时同样显示失败文案', async () => {
    const fake = createFakeForm()
    fake.setMock.mockRejectedValueOnce(new Error('transport down'))
    const fc = createFakeClient()
    renderWith(fake.form, fc.client)

    const toggle = screen.getByRole('switch', { name: zh['settings.enabled.label'] })
    fireEvent.click(toggle)

    await waitFor(() => {
      expect(screen.getByText(zh['settings.saveFailed'])).toBeTruthy()
    })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
  })

  it('mutate 返回 false 时显示失败文案且下拉保留镜像值', async () => {
    const fake = createFakeForm()
    fake.mutateMock.mockResolvedValueOnce(false)
    const fc = createFakeClient()
    renderWith(fake.form, fc.client)

    const providerSelect = comboboxOf(zh['settings.provider.label'])
    await screen.findByRole('option', { name: '提供商二' })
    fireEvent.change(providerSelect, { target: { value: 'p2' } })

    await waitFor(() => {
      expect(screen.getByText(zh['settings.saveFailed'])).toBeTruthy()
    })
    expect(providerSelect.value).toBe('p1')
  })
})

describe('只读与订阅', () => {
  it('writable:false 时全部控件禁用、显示只读提示且写操作不生效', async () => {
    const fake = createFakeForm(SETTINGS, { writable: false })
    const fc = createFakeClient()
    renderWith(fake.form, fc.client)

    expect(screen.getByText(zh['settings.status.readonly'])).toBeTruthy()

    const toggle = screen.getByRole('switch', {
      name: zh['settings.enabled.label'],
    }) as HTMLButtonElement
    const selects = screen.getAllByRole('combobox') as HTMLSelectElement[]
    const textarea = screen.getByRole('textbox', {
      name: zh['settings.prompt.label'],
    }) as HTMLTextAreaElement
    const numbers = screen.getAllByRole('spinbutton') as HTMLInputElement[]

    expect(selects).toHaveLength(3)
    expect(numbers).toHaveLength(2)
    expect(toggle.disabled).toBe(true)
    for (const select of selects) expect(select.disabled).toBe(true)
    expect(textarea.disabled).toBe(true)
    for (const input of numbers) expect(input.disabled).toBe(true)

    fireEvent.click(toggle)
    fireEvent.change(selects[0] as HTMLSelectElement, { target: { value: 'p2' } })
    fireEvent.change(numbers[0] as HTMLInputElement, { target: { value: '999' } })
    fireEvent.blur(numbers[0] as HTMLInputElement)
    await waitFor(() => {
      expect(fc.listRoutes).toHaveBeenCalledTimes(1)
    })
    expect(fake.setMock).not.toHaveBeenCalled()
    expect(fake.mutateMock).not.toHaveBeenCalled()
  })

  it('订阅表单快照：外部发布新值更新受控控件与本地 draft，卸载后不再通知', () => {
    const fake = createFakeForm()
    const fc = createFakeClient()
    const view = renderWith(fake.form, fc.client)

    const toggle = screen.getByRole('switch', { name: zh['settings.enabled.label'] })
    expect(toggle.getAttribute('aria-checked')).toBe('true')

    act(() => {
      fake.publish({
        status: 'ready',
        value: { ...SETTINGS, enabled: false, inputCharLimit: 300 },
        writable: true,
      })
    })

    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(spinbuttonOf(zh['settings.inputCharLimit.label']).value).toBe('300')
    expect(fake.setMock).not.toHaveBeenCalled()

    view.unmount()
    expect(() => {
      fake.publish({ status: 'ready', value: SETTINGS, writable: true })
    }).not.toThrow()
  })
})
