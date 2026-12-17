/**
 * RPC 分派与连接 helper 单测（任务 2.4）。
 *
 * 覆盖：`failure` 失败信封形状；`createDispatcher` 三端点（list-routes /
 * resolve-efforts / polish）的载荷校验、响应形状校验、成功信封与失败码映射——
 * 未知端点与载荷不合契约 → `bad-request`（消息取自 contract parser）、
 * `PolishFailure` 按自身 code 原样透传、意外异常 → `internal`、RPC signal 透传与
 * 已取消信号；`callerConnectionOf` 的 `symbols.original` 解包 + `ctx` 重定向 +
 * 其余属性原样转发，并以 fake ctx / connection 走通通道注册（`rpc.handle(CHANNEL,
 * dispatcher)`）与 dispose 释放。
 *
 * @module dsh-plugin-ai-polish/test/rpc
 */

import { symbols, type Context } from '@deepseek-ai/cordis'
import type { HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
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
import {
  CHANNEL,
  ENDPOINTS,
  parsePolishRequest,
  parseResolveEffortsRequest,
  parseRouteListRequest,
} from '../src/contract.ts'
import { callerConnectionOf } from '../src/host/connection.ts'
import type { PolishPorts } from '../src/host/polish.ts'
import { PolishFailure } from '../src/host/ports.ts'
import type { DefaultSelection, PolishLlmPort, SettingsReader } from '../src/host/ports.ts'
import { createDispatcher, failure } from '../src/host/rpc.ts'
import type { ConnectionRpcHandler } from '../src/host/rpc.ts'

/** 请求用的一次性 abort signal。 */
const SIGNAL = new AbortController().signal

/** 模拟 Connection 传给 handler 的 peer（dispatcher 不消费其内容）。 */
const PEER = { principal: 'test-peer' }

/** 造一条 provider 目录项。 */
function provider(id: string, name = `provider-${id}`): LlmProviderInfo {
  return { id, name }
}

/** 造一条模型目录项。 */
function model(providerId: string, id: string, name = `model-${id}`): LlmModelInfo {
  return { provider: providerId, id, name }
}

/** 造一条模型解析结果（可选带 reasoning 元数据）。 */
function resolved(
  providerId: string,
  modelId: string,
  reasoning?: LlmResolvedModelInfo['reasoning'],
): LlmResolvedModelInfo {
  return reasoning === undefined
    ? { provider: providerId, id: modelId, name: `模型 ${modelId}` }
    : { provider: providerId, id: modelId, name: `模型 ${modelId}`, reasoning }
}

/** 默认思考档位元数据：低档最轻、默认低档。 */
const DEFAULT_REASONING: LlmResolvedModelInfo['reasoning'] = {
  efforts: [
    { id: ReasoningEffortId('low'), name: '低', description: '最轻档' },
    { id: ReasoningEffortId('high'), name: '高' },
  ],
  defaultEffort: ReasoningEffortId('low'),
}

/** 默认设置的可变副本。 */
function makeSettings(overrides: Partial<AiPolishSettings> = {}): AiPolishSettings {
  return { ...DEFAULT_SETTINGS, ...overrides }
}

/** 带已配置路由（成对非空）的设置。 */
function configuredSettings(overrides: Partial<AiPolishSettings> = {}): AiPolishSettings {
  return makeSettings({ provider: 'p1', model: 'm1', ...overrides })
}

type StreamFactory = () => AsyncIterable<StreamChunk>

/** 固定 chunk 序列的脚本化流。 */
async function* scripted(chunks: readonly StreamChunk[]): AsyncIterable<StreamChunk> {
  for (const chunk of chunks) yield chunk
}

/** 一条 text-delta 块。 */
function textDelta(text: string, index = 0): StreamChunk {
  return { type: 'text-delta', index, text }
}

/** 正常结束的 finish 块。 */
const FINISH_STOP: StreamChunk = { type: 'finish', reason: { kind: 'stop' } }

interface FakeLlmOptions {
  providers?: readonly LlmProviderInfo[]
  models?: Record<string, readonly LlmModelInfo[]>
  resolve?: (
    providerId: string,
    modelId: string,
    signal?: AbortSignal,
  ) => Promise<LlmResolvedModelInfo>
  stream?: StreamFactory
}

interface PrepareCallRecord {
  config: LlmCallConfig
  signal: AbortSignal | undefined
  controls: LlmCallControls | undefined
}

/**
 * 造一个最小 `PolishLlmPort` fake：目录、档位解析、`prepareCall` 与脚本化 stream
 * 全部可控并记录调用；缺省提供一条 p1/m1 路由、低/高思考档与固定润色文本。
 */
function makeFakeLlm(options: FakeLlmOptions = {}) {
  const providers = options.providers ?? [provider('p1', '提供商一')]
  const models = options.models ?? {
    p1: [model('p1', 'm1', '模型一'), model('p1', 'm2', '模型二')],
  }
  const prepareCalls: PrepareCallRecord[] = []
  const streamCalls: GenerateOptions[] = []

  const listProviders = vi.fn((): readonly LlmProviderInfo[] => providers)
  const listModels = vi.fn(
    async (providerId: string): Promise<readonly LlmModelInfo[]> => models[providerId] ?? [],
  )
  const resolveModelInfo = vi.fn(
    async (
      providerId: string,
      modelId: string,
      signal?: AbortSignal,
    ): Promise<LlmResolvedModelInfo> =>
      options.resolve !== undefined
        ? options.resolve(providerId, modelId, signal)
        : resolved(providerId, modelId, DEFAULT_REASONING),
  )
  const prepareCall = vi.fn(
    async (
      config: LlmCallConfig,
      signal?: AbortSignal,
      configure?: ConfigureCall,
    ): Promise<PreparedLlmCall> => {
      const metadata = resolved(config.provider, config.model, DEFAULT_REASONING)
      const controls = configure?.(Object.freeze({} as LlmCallControls), metadata)
      prepareCalls.push({ config, signal, controls })
      const preparedConfig: LlmCallConfig = { ...config, ...controls }
      const streamFactory: StreamFactory =
        options.stream ?? (() => scripted([textDelta('润色结果'), FINISH_STOP]))
      return {
        config: preparedConfig,
        retryPolicy: { mode: 'always', initialDelayMs: 0, maxDelayMs: 0, jitterRatio: 0 },
        adapterDefaults: {},
        stream: (streamOptions: GenerateOptions) => {
          streamCalls.push(streamOptions)
          return streamFactory()
        },
      }
    },
  )

  const llm: PolishLlmPort = { listProviders, listModels, resolveModelInfo, prepareCall }
  return {
    llm,
    listProviders,
    listModels,
    resolveModelInfo,
    prepareCall,
    prepareCalls,
    streamCalls,
  }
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

/** 驱入一个 dispatcher 请求（补上 peer 参数）。 */
function dispatch(
  handler: ConnectionRpcHandler,
  endpoint: string,
  payload: unknown,
  signal: AbortSignal = SIGNAL,
) {
  return handler(endpoint, payload, signal, PEER)
}

/** 断言失败信封的形状：code / message / details 恒为空对象。 */
function expectFailure(
  result: Awaited<ReturnType<ConnectionRpcHandler>>,
  code: string,
  message?: string,
): void {
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error.code).toBe(code)
  expect(result.error.details).toEqual({})
  if (message !== undefined) expect(result.error.message).toBe(message)
  else expect(result.error.message).not.toBe('')
}

describe('failure', () => {
  it('产出带 details 对象的标准失败信封', () => {
    const result = failure('bad-request', '形状不对')

    expect(result).toEqual({
      ok: false,
      error: { code: 'bad-request', message: '形状不对', details: {} },
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(typeof result.error.details).toBe('object')
  })
})

describe('createDispatcher：list-routes', () => {
  it('校验空对象载荷，返回路由列表与默认选择', async () => {
    const fake = makeFakeLlm({
      providers: [provider('p1', '提供商一'), provider('p2', '提供商二')],
      models: {
        p1: [model('p1', 'm1', '模型一')],
        p2: [model('p2', 'm2', '模型二')],
      },
    })
    const defaultSelection = vi.fn(() => ({ provider: 'p2', model: 'm2' }))

    const result = await dispatch(
      createDispatcher(makePorts(fake.llm, { defaultSelection })),
      ENDPOINTS.listRoutes,
      {},
    )

    expect(result).toEqual({
      ok: true,
      value: {
        routes: [
          { provider: 'p1', providerName: '提供商一', model: 'm1', modelName: '模型一' },
          { provider: 'p2', providerName: '提供商二', model: 'm2', modelName: '模型二' },
        ],
        defaultSelection: { provider: 'p2', model: 'm2' },
      },
    })
    expect(fake.listProviders).toHaveBeenCalledTimes(1)
    expect(fake.listModels.mock.calls.map(([id]) => id)).toEqual(['p1', 'p2'])
    expect(defaultSelection).toHaveBeenCalledTimes(1)
    expect(fake.prepareCall).not.toHaveBeenCalled()
  })

  it('无默认模型选择时 defaultSelection 回传 null', async () => {
    const fake = makeFakeLlm()

    const result = await dispatch(createDispatcher(makePorts(fake.llm)), ENDPOINTS.listRoutes, {})

    expect(result).toMatchObject({ ok: true, value: { defaultSelection: null } })
  })

  it('载荷不合契约时以 contract parser 的消息返回 bad-request，不触达 LLM', async () => {
    const fake = makeFakeLlm()
    const dispatchFn = createDispatcher(makePorts(fake.llm))

    for (const payload of [undefined, null, [], { extra: 1 }]) {
      const parsed = parseRouteListRequest(payload)
      expect(parsed.ok).toBe(false)
      const result = await dispatch(dispatchFn, ENDPOINTS.listRoutes, payload)
      expectFailure(result, 'bad-request', parsed.ok ? '' : parsed.message)
    }
    expect(fake.listProviders).not.toHaveBeenCalled()
  })

  it('响应不合契约（空 provider id）时归一为 internal', async () => {
    const fake = makeFakeLlm({
      providers: [provider('', '坏 provider')],
      models: { '': [model('', 'm1')] },
    })

    const result = await dispatch(createDispatcher(makePorts(fake.llm)), ENDPOINTS.listRoutes, {})

    expectFailure(result, 'internal', 'routes[0].provider缺失或不是非空字符串')
  })
})

describe('createDispatcher：resolve-efforts', () => {
  it('校验载荷并把 signal 原样透传给 resolveModelInfo，返回校验后的档位', async () => {
    const fake = makeFakeLlm()
    const controller = new AbortController()

    const result = await dispatch(
      createDispatcher(makePorts(fake.llm)),
      ENDPOINTS.resolveEfforts,
      { provider: 'p1', model: 'm1' },
      controller.signal,
    )

    expect(result).toEqual({
      ok: true,
      value: {
        efforts: [
          { id: 'low', name: '低', description: '最轻档' },
          { id: 'high', name: '高' },
        ],
        defaultEffort: 'low',
      },
    })
    expect(fake.resolveModelInfo).toHaveBeenCalledTimes(1)
    expect(fake.resolveModelInfo).toHaveBeenCalledWith('p1', 'm1', controller.signal)
    expect(fake.prepareCall).not.toHaveBeenCalled()
  })

  it('载荷不合契约时以 contract parser 的消息返回 bad-request，不调用 resolveModelInfo', async () => {
    const fake = makeFakeLlm()
    const dispatchFn = createDispatcher(makePorts(fake.llm))

    for (const payload of [
      undefined,
      {},
      { provider: 'p1' },
      { provider: 'p1', model: 'm1', extra: true },
    ]) {
      const parsed = parseResolveEffortsRequest(payload)
      expect(parsed.ok).toBe(false)
      const result = await dispatch(dispatchFn, ENDPOINTS.resolveEfforts, payload)
      expectFailure(result, 'bad-request', parsed.ok ? '' : parsed.message)
    }
    expect(fake.resolveModelInfo).not.toHaveBeenCalled()
  })

  it('resolveModelInfo 失败时返回空 efforts 成功信封，不归一为 internal', async () => {
    const fake = makeFakeLlm({
      resolve: async () => {
        throw new Error('适配器离线')
      },
    })

    const result = await dispatch(
      createDispatcher(makePorts(fake.llm)),
      ENDPOINTS.resolveEfforts,
      { provider: 'p1', model: 'm1' },
    )

    expect(result).toEqual({ ok: true, value: { efforts: [] } })
  })

  it('响应不合契约（effort name 非字符串）时归一为 internal', async () => {
    const fake = makeFakeLlm({
      resolve: async () =>
        resolved('p1', 'm1', {
          efforts: [{ id: ReasoningEffortId('low'), name: undefined as unknown as string }],
        }),
    })

    const result = await dispatch(
      createDispatcher(makePorts(fake.llm)),
      ENDPOINTS.resolveEfforts,
      { provider: 'p1', model: 'm1' },
    )

    expectFailure(result, 'internal', 'efforts[0].name缺失或不是字符串')
  })
})

describe('createDispatcher：polish', () => {
  it('校验载荷后经 runPolish 返回 trim 后的 { text, provider, model }', async () => {
    const fake = makeFakeLlm({
      stream: () => scripted([textDelta(' 润色后的文本 '), FINISH_STOP]),
    })

    const result = await dispatch(
      createDispatcher(makePorts(fake.llm)),
      ENDPOINTS.polish,
      { text: '原始草稿' },
    )

    expect(result).toEqual({
      ok: true,
      value: { text: '润色后的文本', provider: 'p1', model: 'm1' },
    })
    expect(fake.prepareCalls[0]!.config).toEqual({ provider: 'p1', model: 'm1' })
    expect(fake.streamCalls[0]!.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '原始草稿' }] },
    ])
  })

  it('载荷不合契约时以 contract parser 的消息返回 bad-request，不触达 LLM', async () => {
    const fake = makeFakeLlm()
    const dispatchFn = createDispatcher(makePorts(fake.llm))

    for (const payload of [undefined, {}, { text: 1 }, { text: '草稿', extra: true }]) {
      const parsed = parsePolishRequest(payload)
      expect(parsed.ok).toBe(false)
      const result = await dispatch(dispatchFn, ENDPOINTS.polish, payload)
      expectFailure(result, 'bad-request', parsed.ok ? '' : parsed.message)
    }
    expect(fake.prepareCall).not.toHaveBeenCalled()
    expect(fake.streamCalls).toHaveLength(0)
  })

  it('PolishFailure 的 code 与 message 原样返回（disabled / empty / no-route）', async () => {
    const disabled = await dispatch(
      createDispatcher(
        makePorts(makeFakeLlm().llm, { settings: configuredSettings({ enabled: false }) }),
      ),
      ENDPOINTS.polish,
      { text: '草稿' },
    )
    expectFailure(disabled, 'disabled', 'AI 润色已停用')

    const empty = await dispatch(
      createDispatcher(makePorts(makeFakeLlm().llm)),
      ENDPOINTS.polish,
      { text: '   ' },
    )
    expectFailure(empty, 'empty', '草稿为空或仅含空白')

    const noRoute = await dispatch(
      createDispatcher(
        makePorts(makeFakeLlm().llm, {
          settings: makeSettings({ provider: '', model: '' }),
          defaultSelection: () => undefined,
        }),
      ),
      ENDPOINTS.polish,
      { text: '草稿' },
    )
    expectFailure(noRoute, 'no-route')
  })

  it('后端直接抛出 PolishFailure 时保留其 code（如 llm-failed）', async () => {
    const fake = makeFakeLlm()
    fake.llm.prepareCall = vi.fn(async () => {
      throw new PolishFailure('llm-failed', '模型不可用')
    })

    const result = await dispatch(
      createDispatcher(makePorts(fake.llm)),
      ENDPOINTS.polish,
      { text: '草稿' },
    )

    expectFailure(result, 'llm-failed', '模型不可用')
  })

  it('已取消的 RPC signal 透传到 runPolish：返回 cancelled 且不调用 prepareCall', async () => {
    const fake = makeFakeLlm()
    const controller = new AbortController()
    controller.abort()

    const result = await dispatch(
      createDispatcher(makePorts(fake.llm)),
      ENDPOINTS.polish,
      { text: '草稿' },
      controller.signal,
    )

    expectFailure(result, 'cancelled', '润色请求已取消')
    expect(fake.prepareCall).not.toHaveBeenCalled()
  })

  it('响应不合契约（空 provider）时归一为 internal', async () => {
    const fake = makeFakeLlm()

    const result = await dispatch(
      createDispatcher(
        makePorts(fake.llm, {
          settings: makeSettings({ provider: '', model: '' }),
          defaultSelection: () => ({ provider: '', model: 'm1' }),
        }),
      ),
      ENDPOINTS.polish,
      { text: '草稿' },
    )

    expectFailure(result, 'internal', 'polish 响应的 provider缺失或不是非空字符串')
  })
})

describe('createDispatcher：未知端点与意外异常', () => {
  it('未知端点返回 bad-request 并带端点名，不触碰任何后端', async () => {
    const fake = makeFakeLlm()

    const result = await dispatch(
      createDispatcher(makePorts(fake.llm)),
      'delete-everything',
      {},
    )

    expectFailure(result, 'bad-request', '未知端点 "delete-everything"')
    expect(fake.listProviders).not.toHaveBeenCalled()
    expect(fake.resolveModelInfo).not.toHaveBeenCalled()
    expect(fake.prepareCall).not.toHaveBeenCalled()
  })

  it('readSettings 意外抛错时归一为 internal 并保留错误消息', async () => {
    const fake = makeFakeLlm()
    const ports = makePorts(fake.llm, {
      readSettings: () => {
        throw new Error('设置读取崩了')
      },
    })

    const result = await dispatch(createDispatcher(ports), ENDPOINTS.polish, { text: '草稿' })

    expectFailure(result, 'internal', '设置读取崩了')
    expect(fake.prepareCall).not.toHaveBeenCalled()
  })

  it('后端同步抛错（listProviders）时归一为 internal 并保留错误消息', async () => {
    const fake = makeFakeLlm()
    fake.llm.listProviders = () => {
      throw new Error('目录炸了')
    }

    const result = await dispatch(createDispatcher(makePorts(fake.llm)), ENDPOINTS.listRoutes, {})

    expectFailure(result, 'internal', '目录炸了')
  })
})

/**
 * 造一份模拟 cordis 4.1+ traceable 视图的 Connection 替身：
 * - `raw` 的 `rpc` getter 用 `this.ctx` 决定通道注册归属（与真实服务一致）；
 * - `view` 带 `symbols.original` 指向 raw，而它自己的 `rpc` 禁止访问（未解包即抛）；
 * - `raw.fetch` 与 `view.fetch` 不同，用于确认转发自原始实例而非视图。
 */
function createConnectionFixture() {
  const definitionCtx = { label: 'definition-fiber' } as unknown as Context
  const fiberCtx = { label: 'caller-fiber' } as unknown as Context
  const handleCalls: { channel: string; handler: ConnectionRpcHandler; owner: Context }[] = []
  let disposals = 0
  const fetchMarker = { kind: 'raw-fetch' }

  const raw = {
    ctx: definitionCtx,
    get rpc() {
      const owner = this.ctx
      return {
        handle(channel: string, handler: ConnectionRpcHandler): () => Promise<void> {
          handleCalls.push({ channel, handler, owner })
          return async (): Promise<void> => {
            disposals += 1
          }
        },
      }
    },
    fetch: fetchMarker,
  }

  const view = {
    ctx: { label: 'stale-view' } as unknown as Context,
    [symbols.original]: raw,
    get rpc(): never {
      throw new Error('不应在 traceable 视图上直接读取 rpc')
    },
    fetch: { kind: 'view-fetch' },
  } as unknown as HostConnectionHandle

  const connection = callerConnectionOf(fiberCtx, view)
  return {
    fiberCtx,
    definitionCtx,
    raw,
    connection,
    handleCalls,
    fetchMarker,
    disposals: () => disposals,
  }
}

describe('callerConnectionOf 与通道挂载', () => {
  it('解包 symbols.original 并把注册归属到调用方 fiber，dispose 释放通道', async () => {
    const fixture = createConnectionFixture()
    const fake = makeFakeLlm()
    const dispatcher = createDispatcher(makePorts(fake.llm))

    const dispose = fixture.connection.rpc.handle(CHANNEL, dispatcher)

    expect(CHANNEL).toBe('/ai-polish')
    expect(fixture.handleCalls).toHaveLength(1)
    const call = fixture.handleCalls[0]!
    expect(call.channel).toBe('/ai-polish')
    expect(call.handler).toBe(dispatcher)
    expect(call.owner).toBe(fixture.fiberCtx)
    expect(call.owner).not.toBe(fixture.definitionCtx)
    // 原始实例不被改动：ctx 仍是定义点 fiber。
    expect(fixture.raw.ctx).toBe(fixture.definitionCtx)

    // 注册到的 handler 可直接驱动三端点之一。
    const result = await call.handler(ENDPOINTS.polish, { text: '草稿' }, SIGNAL, PEER)
    expect(result).toEqual({
      ok: true,
      value: { text: '润色结果', provider: 'p1', model: 'm1' },
    })

    expect(fixture.disposals()).toBe(0)
    await dispose()
    expect(fixture.disposals()).toBe(1)
  })

  it('只重定向 ctx：其余属性原样转发自原始实例而非 traceable 视图', () => {
    const fixture = createConnectionFixture()
    const proxied = fixture.connection as unknown as { ctx: Context; fetch: unknown }

    expect(proxied.ctx).toBe(fixture.fiberCtx)
    expect(proxied.fetch).toBe(fixture.fetchMarker)
  })

  it('没有 symbols.original 时以传入实例为底并重定向 ctx', () => {
    const definitionCtx = { label: 'definition-fiber' } as unknown as Context
    const fiberCtx = { label: 'caller-fiber' } as unknown as Context
    const owners: Context[] = []
    const rawObject = {
      ctx: definitionCtx,
      get rpc() {
        const owner = this.ctx
        return {
          handle(channel: string, handler: ConnectionRpcHandler): () => Promise<void> {
            void channel
            void handler
            owners.push(owner)
            return async (): Promise<void> => {}
          },
        }
      },
    }
    const raw = rawObject as unknown as HostConnectionHandle

    const connection = callerConnectionOf(fiberCtx, raw)
    connection.rpc.handle(CHANNEL, createDispatcher(makePorts(makeFakeLlm().llm)))

    expect(owners).toEqual([fiberCtx])
    expect(rawObject.ctx).toBe(definitionCtx)
  })
})
