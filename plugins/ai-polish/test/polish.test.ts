/**
 * 润色编排单测（任务 2.3）。
 *
 * 覆盖：每次请求现读 volatile 设置快照、输入门禁与全部宿主失败码（disabled / empty /
 * too-long / no-route / output-too-long / empty-output / llm-failed / timeout /
 * cancelled）、A4 路由两档优先级（无目录回落）、configure 的显式档与最轻档选择、
 * 单条 user 消息与系统提示词形状、流式收集（text-delta 与 block-end 不重复计数）、
 * 输出上限中止流与超时/取消的中止传播、结果 trim 与 provider/model 回填。
 *
 * @module dsh-plugin-ai-polish/test/polish
 */

import type {
  ConfigureCall,
  GenerateOptions,
  LlmCallConfig,
  LlmCallControls,
  LlmModelInfo,
  LlmProviderInfo,
  LlmResolvedModelInfo,
  PreparedLlmCall,
  StreamChunk,
} from '@deepseek-ai/dsh-llm'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { describe, expect, it, vi } from 'vitest'
import type { AiPolishSettings } from '../src/config.ts'
import { DEFAULT_SETTINGS } from '../src/config.ts'
import { DEFAULT_PROMPT, POLISH_TIMEOUT_MS } from '../src/contract.ts'
import type { PolishPorts } from '../src/host/polish.ts'
import { PolishFailure, runPolish } from '../src/host/polish.ts'
import { PolishFailure as PortsPolishFailure } from '../src/host/ports.ts'
import type {
  DefaultSelection,
  PolishLlmPort,
  SettingsReader,
} from '../src/host/ports.ts'

/** 默认设置的可变副本。 */
function makeSettings(overrides: Partial<AiPolishSettings> = {}): AiPolishSettings {
  return { ...DEFAULT_SETTINGS, ...overrides }
}

/** 带已配置路由（成对非空）的设置。 */
function configuredSettings(overrides: Partial<AiPolishSettings> = {}): AiPolishSettings {
  return makeSettings({ provider: 'p1', model: 'm1', ...overrides })
}

interface PortsOverrides {
  settings?: AiPolishSettings
  readSettings?: SettingsReader
  defaultSelection?: DefaultSelection
}

/** 组装 `PolishPorts`；缺省读取带配置路由的设置且无默认模型选择。 */
function makePorts(llm: PolishLlmPort, overrides: PortsOverrides = {}): PolishPorts {
  const settings = overrides.settings ?? configuredSettings()
  return {
    llm,
    readSettings: overrides.readSettings ?? (() => settings),
    defaultSelection: overrides.defaultSelection ?? (() => undefined),
  }
}

/** 从被拒的 `runPolish` 中取出 `PolishFailure`（并断言确实是该错误类型）。 */
async function captureFailure(promise: Promise<unknown>): Promise<PolishFailure> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  )
  expect(error).toBeInstanceOf(PolishFailure)
  return error as PolishFailure
}

type StreamFactory = (options: GenerateOptions, call: number) => AsyncIterable<StreamChunk>

/** 固定 chunk 序列的脚本化流（每次调用新建迭代器，可重复消费同一序列）。 */
async function* scripted(chunks: readonly StreamChunk[]): AsyncIterable<StreamChunk> {
  for (const chunk of chunks) yield chunk
}

/** 一条 text-delta 块。 */
function textDelta(text: string, index = 0): StreamChunk {
  return { type: 'text-delta', index, text }
}

/** 正常结束的 finish 块。 */
const FINISH_STOP: StreamChunk = { type: 'finish', reason: { kind: 'stop' } }

/** 以 aborted 结束的 finish 块。 */
function finishAborted(): StreamChunk {
  return {
    type: 'finish',
    reason: { kind: 'aborted', failure: { code: 'ABORTED', message: '已中止' } },
  }
}

/** 以 error 结束的 finish 块。 */
function finishError(message: string, code = 'PROVIDER'): StreamChunk {
  return { type: 'finish', reason: { kind: 'error', failure: { code, message } } }
}

/** 等待给定信号中止（已中止时立即完成）。 */
function waitForAbort(signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (signal === undefined || signal.aborted) {
      resolve()
      return
    }
    signal.addEventListener('abort', () => resolve(), { once: true })
  })
}

interface PrepareCallRecord {
  config: LlmCallConfig
  signal: AbortSignal | undefined
  configure: ConfigureCall | undefined
  controls: LlmCallControls | undefined
}

interface FakeLlmOptions {
  /** `configure` 收到的模型元数据（决定最轻档）；缺省按路由造无 reasoning 的模型。 */
  model?: LlmResolvedModelInfo
  /** `prepared.stream` 的脚本；缺省仅给一个 finish stop。 */
  stream?: StreamFactory
}

/**
 * 造一个最小 `PolishLlmPort` fake：
 * - `prepareCall` 记录调用参数并真实调用 `configure`，把返回的 controls 并入 prepared.config；
 * - `prepared.stream` 记录完整请求选项后返回脚本化 chunk 流；
 * - 目录查询方法都是 `vi.fn`，便于断言润色路径不会触达目录（A4）。
 */
function makeFakeLlm(options: FakeLlmOptions = {}) {
  const streamCalls: GenerateOptions[] = []
  const prepareCalls: PrepareCallRecord[] = []
  const fallbackModel = (provider: string, model: string): LlmResolvedModelInfo => ({
    provider,
    id: model,
    name: `模型 ${model}`,
  })

  const prepareCall = vi.fn(
    async (
      config: LlmCallConfig,
      signal?: AbortSignal,
      configure?: ConfigureCall,
    ): Promise<PreparedLlmCall> => {
      const model = options.model ?? fallbackModel(config.provider, config.model)
      const controls = configure?.(Object.freeze({} as LlmCallControls), model)
      prepareCalls.push({ config, signal, configure, controls })
      const preparedConfig: LlmCallConfig = { ...config, ...controls }
      const streamFactory: StreamFactory = options.stream ?? (() => scripted([FINISH_STOP]))
      return {
        config: preparedConfig,
        retryPolicy: {
          mode: 'always',
          initialDelayMs: 0,
          maxDelayMs: 0,
          jitterRatio: 0,
        },
        adapterDefaults: {},
        stream: (streamOptions: GenerateOptions) => {
          const callIndex = streamCalls.length
          streamCalls.push(streamOptions)
          return streamFactory(streamOptions, callIndex)
        },
      }
    },
  )

  const listProviders = vi.fn((): readonly LlmProviderInfo[] => [])
  const listModels = vi.fn(async (): Promise<readonly LlmModelInfo[]> => [])
  const resolveModelInfo = vi.fn(
    async (provider: string, model: string): Promise<LlmResolvedModelInfo> =>
      options.model ?? fallbackModel(provider, model),
  )
  const llm: PolishLlmPort = { listProviders, listModels, resolveModelInfo, prepareCall }

  return { llm, prepareCall, streamCalls, prepareCalls, listProviders, listModels, resolveModelInfo }
}

describe('模块导出', () => {
  it('polish.ts re-export 的 PolishFailure 与 ports.ts 是同一构造器', () => {
    expect(PolishFailure).toBe(PortsPolishFailure)
  })
})

describe('runPolish 设置与输入门禁', () => {
  it('disabled：enabled 为 false 时直接失败，不解析路由也不调用 LLM', async () => {
    const fake = makeFakeLlm()
    const readSettings = vi.fn(() => makeSettings({ enabled: false }))
    const defaultSelection = vi.fn(() => ({ provider: 'p', model: 'm' }))
    const ports: PolishPorts = { llm: fake.llm, readSettings, defaultSelection }

    const failure = await captureFailure(
      runPolish(ports, { text: '草稿' }, new AbortController().signal),
    )

    expect(failure.code).toBe('disabled')
    expect(failure.message).not.toBe('')
    expect(readSettings).toHaveBeenCalledTimes(1)
    expect(defaultSelection).not.toHaveBeenCalled()
    expect(fake.prepareCall).not.toHaveBeenCalled()
    expect(fake.streamCalls).toHaveLength(0)
  })

  it('empty：空串与纯空白草稿均被拒，不解析路由也不调用 LLM', async () => {
    for (const text of ['', '   ', '\n\t \r\n']) {
      const fake = makeFakeLlm()
      const ports = makePorts(fake.llm, { settings: configuredSettings() })

      const failure = await captureFailure(
        runPolish(ports, { text }, new AbortController().signal),
      )

      expect(failure.code).toBe('empty')
      expect(failure.message).not.toBe('')
      expect(fake.prepareCall).not.toHaveBeenCalled()
    }
  })

  it('too-long：草稿长度超过 inputCharLimit 时拒绝，不截断也不发起调用', async () => {
    const fake = makeFakeLlm()
    const ports = makePorts(fake.llm, { settings: configuredSettings({ inputCharLimit: 4 }) })

    const failure = await captureFailure(
      runPolish(ports, { text: '12345' }, new AbortController().signal),
    )

    expect(failure.code).toBe('too-long')
    expect(failure.message).not.toBe('')
    expect(fake.prepareCall).not.toHaveBeenCalled()
    expect(fake.streamCalls).toHaveLength(0)
  })

  it('too-long 边界：长度等于 inputCharLimit 时放行，且原文不截断地进入 user 消息', async () => {
    const fake = makeFakeLlm({ stream: () => scripted([textDelta('结果'), FINISH_STOP]) })
    const ports = makePorts(fake.llm, { settings: configuredSettings({ inputCharLimit: 4 }) })

    const result = await runPolish(ports, { text: '1234' }, new AbortController().signal)

    expect(result).toEqual({ text: '结果', provider: 'p1', model: 'm1' })
    expect(fake.streamCalls[0]!.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '1234' }] },
    ])
  })

  it('no-route：无配置路由且无默认选择时失败，不调用 prepareCall 也不查询目录', async () => {
    const fake = makeFakeLlm()
    const defaultSelection = vi.fn(() => undefined)
    const ports = makePorts(fake.llm, {
      settings: makeSettings({ provider: '', model: '' }),
      defaultSelection,
    })

    const failure = await captureFailure(
      runPolish(ports, { text: '草稿' }, new AbortController().signal),
    )

    expect(failure.code).toBe('no-route')
    expect(failure.message).not.toBe('')
    expect(defaultSelection).toHaveBeenCalledTimes(1)
    expect(fake.prepareCall).not.toHaveBeenCalled()
    expect(fake.listProviders).not.toHaveBeenCalled()
    expect(fake.listModels).not.toHaveBeenCalled()
  })
})

describe('runPolish 路由与设置快照', () => {
  it('配置 provider/model 成对非空时优先采用配置值，结果回填实际路由', async () => {
    const fake = makeFakeLlm({ stream: () => scripted([textDelta('结果'), FINISH_STOP]) })
    const defaultSelection = vi.fn(() => ({ provider: 'def-p', model: 'def-m' }))
    const ports = makePorts(fake.llm, {
      settings: configuredSettings({ provider: 'cfg-p', model: 'cfg-m' }),
      defaultSelection,
    })

    const result = await runPolish(ports, { text: '草稿' }, new AbortController().signal)

    expect(result).toEqual({ text: '结果', provider: 'cfg-p', model: 'cfg-m' })
    expect(fake.prepareCall).toHaveBeenCalledTimes(1)
    expect(fake.prepareCalls[0]!.config).toEqual({ provider: 'cfg-p', model: 'cfg-m' })
    expect(defaultSelection).not.toHaveBeenCalled()
    expect(fake.listProviders).not.toHaveBeenCalled()
    expect(fake.listModels).not.toHaveBeenCalled()
  })

  it('配置为空或只填了一侧时回落 defaultSelection，并回填实际路由', async () => {
    const cases: readonly AiPolishSettings[] = [
      makeSettings({ provider: '', model: '' }),
      makeSettings({ provider: 'only-p', model: '' }),
      makeSettings({ provider: '', model: 'only-m' }),
    ]
    for (const settings of cases) {
      const fake = makeFakeLlm({ stream: () => scripted([textDelta('结果'), FINISH_STOP]) })
      const defaultSelection = vi.fn(() => ({ provider: 'def-p', model: 'def-m' }))
      const ports = makePorts(fake.llm, { settings, defaultSelection })

      const result = await runPolish(ports, { text: '草稿' }, new AbortController().signal)

      expect(result).toEqual({ text: '结果', provider: 'def-p', model: 'def-m' })
      expect(defaultSelection).toHaveBeenCalledTimes(1)
      expect(fake.prepareCalls[0]!.config).toEqual({ provider: 'def-p', model: 'def-m' })
      expect(fake.listProviders).not.toHaveBeenCalled()
      expect(fake.listModels).not.toHaveBeenCalled()
    }
  })

  it('每次请求现读 settings 快照：两次 run 之间配置变化即时生效', async () => {
    let current = configuredSettings({ provider: 'p1', model: 'm1', prompt: '提示一' })
    const readSettings = vi.fn(() => current)
    const fake = makeFakeLlm({ stream: () => scripted([textDelta('结果'), FINISH_STOP]) })
    const ports: PolishPorts = {
      llm: fake.llm,
      readSettings,
      defaultSelection: () => undefined,
    }

    const first = await runPolish(ports, { text: '草稿' }, new AbortController().signal)

    expect(first).toEqual({ text: '结果', provider: 'p1', model: 'm1' })
    expect(fake.streamCalls[0]!.system).toBe('提示一')

    current = configuredSettings({ provider: 'p2', model: 'm2', prompt: '' })
    const second = await runPolish(ports, { text: '草稿' }, new AbortController().signal)

    expect(second).toEqual({ text: '结果', provider: 'p2', model: 'm2' })
    expect(fake.streamCalls[1]!.system).toBe(DEFAULT_PROMPT)
    expect(readSettings).toHaveBeenCalledTimes(2)
    expect(fake.prepareCall.mock.calls.map(([config]) => config)).toEqual([
      { provider: 'p1', model: 'm1' },
      { provider: 'p2', model: 'm2' },
    ])
  })

  it('每次请求现读 settings 快照：enabled 与 outputCharLimit 变化即时生效', async () => {
    let current = configuredSettings({ outputCharLimit: 4 })
    const readSettings = vi.fn(() => current)
    const fake = makeFakeLlm({ stream: () => scripted([textDelta('结果文本'), FINISH_STOP]) })
    const ports: PolishPorts = {
      llm: fake.llm,
      readSettings,
      defaultSelection: () => undefined,
    }

    const first = await runPolish(ports, { text: '草稿' }, new AbortController().signal)
    expect(first.text).toBe('结果文本')

    current = configuredSettings({ outputCharLimit: 2 })
    const second = await captureFailure(
      runPolish(ports, { text: '草稿' }, new AbortController().signal),
    )
    expect(second.code).toBe('output-too-long')

    current = configuredSettings({ enabled: false })
    const third = await captureFailure(
      runPolish(ports, { text: '草稿' }, new AbortController().signal),
    )
    expect(third.code).toBe('disabled')
    expect(readSettings).toHaveBeenCalledTimes(3)
  })
})

describe('runPolish 调用形状与 configure', () => {
  it('单条 user 消息、无工具无历史、系统提示取内置、结果 trim 并回填路由', async () => {
    const fake = makeFakeLlm({
      stream: () => scripted([textDelta('  你'), textDelta('好  '), FINISH_STOP]),
    })
    const ports = makePorts(fake.llm, {
      settings: configuredSettings({ provider: 'p-main', model: 'm-main' }),
    })
    const raw = '  原始草稿\n第二行  '

    const result = await runPolish(ports, { text: raw }, new AbortController().signal)

    expect(result).toEqual({ text: '你好', provider: 'p-main', model: 'm-main' })
    expect(fake.prepareCall).toHaveBeenCalledTimes(1)
    const record = fake.prepareCalls[0]!
    expect(record.config).toEqual({ provider: 'p-main', model: 'm-main' })
    expect(record.signal).toBeInstanceOf(AbortSignal)
    expect(record.signal?.aborted).toBe(false)
    expect(typeof record.configure).toBe('function')

    expect(fake.streamCalls).toHaveLength(1)
    const options = fake.streamCalls[0]!
    expect(options.provider).toBe('p-main')
    expect(options.model).toBe('m-main')
    expect(options.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: raw }] },
    ])
    expect(options.messages).toHaveLength(1)
    expect(options.system).toBe(DEFAULT_PROMPT)
    expect(options.signal).toBe(record.signal)
    expect(options.tools).toBeUndefined()
    expect(options.toolHistory).toBeUndefined()
  })

  it('system 使用自定义提示词；纯空白提示词回退内置提示词', async () => {
    const fake = makeFakeLlm({ stream: () => scripted([textDelta('结果'), FINISH_STOP]) })
    const ports = makePorts(fake.llm, {
      readSettings: (() => {
        let prompt = '  请用正式语气改写  '
        return () => {
          const snapshot = configuredSettings({ prompt })
          prompt = ' \n\t '
          return snapshot
        }
      })(),
    })

    await runPolish(ports, { text: '草稿' }, new AbortController().signal)
    await runPolish(ports, { text: '草稿' }, new AbortController().signal)

    expect(fake.streamCalls[0]!.system).toBe('  请用正式语气改写  ')
    expect(fake.streamCalls[1]!.system).toBe(DEFAULT_PROMPT)
  })

  it('显式 reasoningEffort（trim 后非空）优先于模型最轻档', async () => {
    const fake = makeFakeLlm({
      model: {
        provider: 'p1',
        id: 'm1',
        name: '模型 m1',
        reasoning: {
          efforts: [
            { id: ReasoningEffortId('low'), name: '低' },
            { id: ReasoningEffortId('high'), name: '高' },
          ],
        },
      },
      stream: () => scripted([textDelta('结果'), FINISH_STOP]),
    })
    const ports = makePorts(fake.llm, {
      settings: configuredSettings({ reasoningEffort: ' high ' }),
    })

    await runPolish(ports, { text: '草稿' }, new AbortController().signal)

    expect(fake.prepareCalls[0]!.controls).toEqual({ reasoningEffort: 'high' })
    expect(fake.streamCalls[0]!.reasoningEffort).toBe('high')
  })

  it('未配置 reasoningEffort（空串或纯空白）时选模型最轻档', async () => {
    for (const reasoningEffort of ['', '   ']) {
      const fake = makeFakeLlm({
        model: {
          provider: 'p1',
          id: 'm1',
          name: '模型 m1',
          reasoning: {
            efforts: [
              { id: ReasoningEffortId('low'), name: '低' },
              { id: ReasoningEffortId('high'), name: '高' },
            ],
          },
        },
        stream: () => scripted([textDelta('结果'), FINISH_STOP]),
      })
      const ports = makePorts(fake.llm, {
        settings: configuredSettings({ reasoningEffort }),
      })

      await runPolish(ports, { text: '草稿' }, new AbortController().signal)

      expect(fake.prepareCalls[0]!.controls).toEqual({ reasoningEffort: 'low' })
      expect(fake.streamCalls[0]!.reasoningEffort).toBe('low')
    }
  })

  it('模型没有 reasoning 且未配置档位时不改 controls，交由适配器默认', async () => {
    const fake = makeFakeLlm({ stream: () => scripted([textDelta('结果'), FINISH_STOP]) })
    const ports = makePorts(fake.llm, {
      settings: configuredSettings({ reasoningEffort: '' }),
    })

    await runPolish(ports, { text: '草稿' }, new AbortController().signal)

    expect(fake.prepareCalls[0]!.controls).toEqual({})
    expect(fake.streamCalls[0]).not.toHaveProperty('reasoningEffort')
  })
})

describe('runPolish 流式收集与输出校验', () => {
  it('text-delta 与同一块的 block-end 同时出现时不重复计数；仅 block-end 的块仍被收集', async () => {
    const chunks: readonly StreamChunk[] = [
      { type: 'block-start', index: 0, blockType: 'text' },
      textDelta('你', 0),
      textDelta('好', 0),
      { type: 'block-end', index: 0, block: { type: 'text', text: '你好' } },
      { type: 'block-start', index: 1, blockType: 'text' },
      { type: 'block-end', index: 1, block: { type: 'text', text: '世界' } },
      FINISH_STOP,
    ]
    const fake = makeFakeLlm({ stream: () => scripted(chunks) })
    const ports = makePorts(fake.llm, { settings: configuredSettings() })

    const result = await runPolish(ports, { text: '草稿' }, new AbortController().signal)

    expect(result.text).toBe('你好世界')
  })

  it('只有 block-end 文本块（无 text-delta）时也能取到文本', async () => {
    const fake = makeFakeLlm({
      stream: () =>
        scripted([
          { type: 'block-start', index: 0, blockType: 'text' },
          { type: 'block-end', index: 0, block: { type: 'text', text: '  仅块内文本  ' } },
          FINISH_STOP,
        ]),
    })
    const ports = makePorts(fake.llm, { settings: configuredSettings() })

    const result = await runPolish(ports, { text: '草稿' }, new AbortController().signal)

    expect(result.text).toBe('仅块内文本')
  })

  it('reasoning-delta 不计入结果文本', async () => {
    const fake = makeFakeLlm({
      stream: () =>
        scripted([
          { type: 'reasoning-delta', index: 0, text: '思考过程' },
          textDelta('润色结果'),
          FINISH_STOP,
        ]),
    })
    const ports = makePorts(fake.llm, { settings: configuredSettings() })

    const result = await runPolish(ports, { text: '草稿' }, new AbortController().signal)

    expect(result.text).toBe('润色结果')
  })

  it('输出长度等于 outputCharLimit 时放行', async () => {
    const fake = makeFakeLlm({ stream: () => scripted([textDelta('abc'), FINISH_STOP]) })
    const ports = makePorts(fake.llm, {
      settings: configuredSettings({ outputCharLimit: 3 }),
    })

    const result = await runPolish(ports, { text: '草稿' }, new AbortController().signal)

    expect(result.text).toBe('abc')
  })

  it('output-too-long：累计长度超限时立即中止流并抛 output-too-long（不消费后续 chunk）', async () => {
    let streamSignal: AbortSignal | undefined
    let yielded = 0
    let cleanupSawAborted = false
    const fake = makeFakeLlm({
      stream: (options) => (async function* () {
        streamSignal = options.signal
        try {
          const chunks: readonly StreamChunk[] = [
            textDelta('ab'),
            textDelta('cd'),
            textDelta('ef'),
            FINISH_STOP,
          ]
          for (const chunk of chunks) {
            yielded += 1
            yield chunk
          }
        } finally {
          cleanupSawAborted = options.signal?.aborted === true
        }
      })(),
    })
    const ports = makePorts(fake.llm, {
      settings: configuredSettings({ outputCharLimit: 3 }),
    })

    const failure = await captureFailure(
      runPolish(ports, { text: '草稿' }, new AbortController().signal),
    )

    expect(failure.code).toBe('output-too-long')
    expect(failure.message).not.toBe('')
    expect(yielded).toBe(2)
    expect(streamSignal?.aborted).toBe(true)
    expect(cleanupSawAborted).toBe(true)
    expect(fake.streamCalls).toHaveLength(1)
  })

  it('output-too-long：只有 block-end 文本块时同样累计长度并中止', async () => {
    let streamSignal: AbortSignal | undefined
    const fake = makeFakeLlm({
      stream: (options) =>
        (async function* () {
          streamSignal = options.signal
          yield { type: 'block-end', index: 0, block: { type: 'text', text: '四个字' } }
          yield FINISH_STOP
        })(),
    })
    const ports = makePorts(fake.llm, {
      settings: configuredSettings({ outputCharLimit: 2 }),
    })

    const failure = await captureFailure(
      runPolish(ports, { text: '草稿' }, new AbortController().signal),
    )

    expect(failure.code).toBe('output-too-long')
    expect(streamSignal?.aborted).toBe(true)
  })

  const emptyOutputCases: readonly { name: string; chunks: readonly StreamChunk[] }[] = [
    { name: '只有 finish stop 没有任何文本', chunks: [FINISH_STOP] },
    { name: '文本全是空白', chunks: [textDelta('  \n\t  '), FINISH_STOP] },
    {
      name: '只有 reasoning-delta',
      chunks: [{ type: 'reasoning-delta', index: 0, text: '思考过程' }, FINISH_STOP],
    },
  ]

  it.each(emptyOutputCases)('empty-output：$name', async ({ chunks }) => {
    const fake = makeFakeLlm({ stream: () => scripted(chunks) })
    const ports = makePorts(fake.llm, { settings: configuredSettings() })

    const failure = await captureFailure(
      runPolish(ports, { text: '草稿' }, new AbortController().signal),
    )

    expect(failure.code).toBe('empty-output')
    expect(failure.message).not.toBe('')
  })

  it('llm-failed：finish reason 为 error 时映射为 llm-failed 并保留失败消息', async () => {
    const fake = makeFakeLlm({
      stream: () => scripted([textDelta('半截'), finishError('鉴权失败', 'AUTH')]),
    })
    const ports = makePorts(fake.llm, { settings: configuredSettings() })

    const failure = await captureFailure(
      runPolish(ports, { text: '草稿' }, new AbortController().signal),
    )

    expect(failure.code).toBe('llm-failed')
    expect(failure.message).toContain('鉴权失败')
  })
})

describe('runPolish 超时与取消', () => {
  it('timeout：超过 timeoutMs 未完成时中止流并按来源报 timeout', async () => {
    let streamSignal: AbortSignal | undefined
    const fake = makeFakeLlm({
      stream: (options) =>
        (async function* () {
          streamSignal = options.signal
          yield textDelta('部分结果')
          await waitForAbort(options.signal)
          yield finishAborted()
        })(),
    })
    const ports = makePorts(fake.llm, { settings: configuredSettings() })

    const failure = await captureFailure(
      runPolish(ports, { text: '草稿' }, new AbortController().signal, 5),
    )

    expect(failure.code).toBe('timeout')
    expect(failure.message).not.toBe('')
    expect(streamSignal?.aborted).toBe(true)
    expect(fake.prepareCalls[0]!.signal?.aborted).toBe(true)
  })

  it('timeout 缺省使用 POLISH_TIMEOUT_MS 宿主常量', async () => {
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout')
    try {
      const fake = makeFakeLlm({
        stream: () => scripted([textDelta('结果'), FINISH_STOP]),
      })
      const ports = makePorts(fake.llm, { settings: configuredSettings() })

      await runPolish(ports, { text: '草稿' }, new AbortController().signal)

      expect(timeoutSpy.mock.calls.some((call) => call[1] === POLISH_TIMEOUT_MS)).toBe(true)
    } finally {
      timeoutSpy.mockRestore()
    }
  })

  it('cancelled：RPC signal 中止时中止流并按来源报 cancelled', async () => {
    const rpc = new AbortController()
    let streamSignal: AbortSignal | undefined
    const fake = makeFakeLlm({
      stream: (options) =>
        (async function* () {
          streamSignal = options.signal
          yield textDelta('部分结果')
          rpc.abort()
          throw new DOMException('请求已中止', 'AbortError')
        })(),
    })
    const ports = makePorts(fake.llm, { settings: configuredSettings() })

    const failure = await captureFailure(runPolish(ports, { text: '草稿' }, rpc.signal, 1000))

    expect(failure.code).toBe('cancelled')
    expect(failure.message).not.toBe('')
    expect(streamSignal?.aborted).toBe(true)
    expect(fake.prepareCalls[0]!.signal?.aborted).toBe(true)
  })

  it('cancelled：RPC signal 已预先中止时不调用 prepareCall 即失败', async () => {
    const rpc = new AbortController()
    rpc.abort()
    const fake = makeFakeLlm({ stream: () => scripted([textDelta('结果'), FINISH_STOP]) })
    const ports = makePorts(fake.llm, { settings: configuredSettings() })

    const failure = await captureFailure(runPolish(ports, { text: '草稿' }, rpc.signal, 1000))

    expect(failure.code).toBe('cancelled')
    expect(fake.prepareCall).not.toHaveBeenCalled()
    expect(fake.streamCalls).toHaveLength(0)
  })
})
