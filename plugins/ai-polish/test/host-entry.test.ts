/**
 * 宿主入口与配置导出单测（任务 2.5）。
 *
 * 覆盖：入口四件套（`name` / `inject` / `Config` / `apply`）与 `Config` 的 JSON schema
 * 7 键；`apply` 经 `ctx.inject(['connection', 'webServer'], ...)` 软挂载 `/ai-polish`
 * 通道（connection 解析为空只 warn 不抛、依赖不齐时 cordis 不调回调、有连接时注册通道
 * 且卸载 cleanup 释放 disposer）；`ports.readSettings` 每次请求现读 7 项 volatile
 * `.get()` 快照；`ports.defaultSelection` 结构式软读 `agentDefaultModel` 的
 * `currentSelection()`（存在且返回 `{provider, model}` 才用，缺失/形状不符/抛错都回退为
 * 无默认模型），并按 `ctx.llm` 组装真正的 `createDispatcher` 走通 `list-routes` 等端点。
 *
 * cordis Context 用一个最小 fake 代替（同 web-ux `test/index.test.ts` 的 fake 形状）：
 * 注入回调、服务查找、logger 可控；断言的是本插件的行为而不是 cordis 的调度。
 *
 * @module dsh-plugin-ai-polish/test/host-entry
 */

import { symbols, type Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import type { AiPolishPluginConfig, AiPolishSettings } from '../src/config.ts'
import { DEFAULT_SETTINGS } from '../src/config.ts'
import { CHANNEL, ENDPOINTS, SETTINGS_KEYS } from '../src/contract.ts'
import type { ConnectionRpcHandler } from '../src/host/rpc.ts'
import type { PolishLlmPort } from '../src/host/ports.ts'
import { apply, Config, inject, name } from '../src/index.ts'

/** 请求用的一次性 abort signal。 */
const SIGNAL = new AbortController().signal

/** 模拟 Connection 传给 handler 的 peer（dispatcher 不消费其内容）。 */
const PEER = { principal: 'test-peer' }

/** 通道 handler 的返回信封。 */
type HandlerResult = Awaited<ReturnType<ConnectionRpcHandler>>

/** `Config` JSON 投影（`JSON.stringify(Config)`）的最小形状。 */
interface SerializedSchema {
  uid: number
  refs: Record<string, { type?: string; dict?: Record<string, unknown> }>
}

/**
 * 造一个最小 `PolishLlmPort` fake 并统计 `listProviders` 调用。
 *
 * 本文件只驱动 `list-routes` 等不触达 LLM 调用的端点，因此目录返回空数组、调用面
 * `resolveModelInfo` / `prepareCall` 抛错即可（若被误调用会立刻暴露）。
 */
function makeFakeLlm(): { llm: PolishLlmPort; listProvidersCalls: () => number } {
  let calls = 0
  const llm: PolishLlmPort = {
    listProviders: () => {
      calls += 1
      return []
    },
    listModels: async () => [],
    resolveModelInfo: async () => {
      throw new Error('resolveModelInfo 不应在本测试中被调用')
    },
    prepareCall: async () => {
      throw new Error('prepareCall 不应在本测试中被调用')
    },
  }
  return { llm, listProvidersCalls: () => calls }
}

/**
 * 造一份可变的 volatile 配置替身：`config.*.get()` 读 `state.*` 的当前值，测试可在
 * 两次请求之间改 `state`，验证 `readSettings` 是每次请求现读而不是 apply 期快照。
 */
function makeMutableConfig(overrides: Partial<AiPolishSettings> = {}): {
  config: AiPolishPluginConfig
  state: AiPolishSettings
} {
  const state: AiPolishSettings = { ...DEFAULT_SETTINGS, ...overrides }
  const config: AiPolishPluginConfig = {
    enabled: { get: () => state.enabled },
    provider: { get: () => state.provider },
    model: { get: () => state.model },
    prompt: { get: () => state.prompt },
    reasoningEffort: { get: () => state.reasoningEffort },
    inputCharLimit: { get: () => state.inputCharLimit },
    outputCharLimit: { get: () => state.outputCharLimit },
  }
  return { config, state }
}

/** fake 宿主上下文的可调服务集。 */
interface FakeHostOptions {
  /** `provided` 正常提供 connection；`missing` 服务存在但解析为 undefined；`absent` 完全不提供。 */
  readonly connection?: 'provided' | 'missing' | 'absent'
  /** 是否提供 webServer 服务，默认 true。 */
  readonly webServer?: boolean
  /** 替代默认 fake LLM。 */
  readonly llm?: PolishLlmPort
  /** 设为 undefined 表示不提供 `agentDefaultModel` 服务；给出时原样放进服务表。 */
  readonly agentDefaultModel?: unknown
  /** 不提供 `ctx.get`，让宿主只暴露属性式服务读取（验证结构式软读回退分支）。 */
  readonly propertyOnly?: boolean
}

/** fake 宿主上下文与它记录下来的交互。 */
interface FakeHost {
  /** 传给 `apply` 的上下文。 */
  readonly ctx: Context
  /** `ctx.logger.warn` 的每次调用参数。 */
  readonly warnings: unknown[][]
  /** 注册到 `connection.rpc` 的 channel → handler。 */
  readonly channels: Map<string, ConnectionRpcHandler>
  /** `apply` 交给 cordis 的清理回调（注入回调的返回值）与 disposer 释放次数。 */
  readonly status: { cleanup?: () => unknown; disposals: number }
}

/**
 * 组装一个最小 cordis 上下文替身。
 *
 * `inject` 仿 cordis 语义：依赖不齐时回调不运行（本插件的软挂载建立在这个语义上）；
 * 依赖齐备时以带 `symbols.root.get` 的子 fiber 上下文调用回调，并把回调返回值记为
 * cleanup（cordis 的插件启动 effect 会收集它）。
 */
function createFakeHost(options: FakeHostOptions = {}): FakeHost {
  const services = new Map<string, unknown>()
  const warnings: unknown[][] = []
  const channels = new Map<string, ConnectionRpcHandler>()
  const status: { cleanup?: () => unknown; disposals: number } = { disposals: 0 }
  const get = (serviceName: string): unknown => services.get(serviceName)

  const base: Record<PropertyKey, unknown> = {
    inject: (names: readonly string[], callback: (child: unknown) => unknown): void => {
      if (!names.every((serviceName) => services.has(serviceName))) return
      status.cleanup = callback({ [symbols.root]: { get } }) as (() => unknown) | undefined
    },
    logger: { warn: (...args: unknown[]): void => { warnings.push(args) } },
  }
  if (options.propertyOnly !== true) base.get = get

  // 仿 cordis 的 context 代理：`ctx.llm` 这类服务属性读取落到服务表上。
  const ctx = new Proxy(base, {
    get: (target, property, receiver) =>
      Reflect.has(target, property) ? Reflect.get(target, property, receiver) : services.get(String(property)),
  }) as unknown as Context

  services.set('llm', options.llm ?? makeFakeLlm().llm)
  if (options.webServer !== false) services.set('webServer', {})
  if (options.connection !== 'absent') {
    services.set(
      'connection',
      options.connection === 'missing'
        ? undefined
        : {
            rpc: {
              handle: (channel: string, handler: ConnectionRpcHandler): (() => Promise<void>) => {
                channels.set(channel, handler)
                return async (): Promise<void> => { status.disposals += 1 }
              },
            },
          },
    )
  }
  if (options.agentDefaultModel !== undefined) {
    services.set('agentDefaultModel', options.agentDefaultModel)
  }
  return { ctx, warnings, channels, status }
}

/** `apply` 成功后取出注册的 `/ai-polish` handler。 */
function setupHost(
  config: AiPolishPluginConfig,
  options: FakeHostOptions = {},
): { host: FakeHost; handler: ConnectionRpcHandler } {
  const host = createFakeHost(options)
  apply(host.ctx, config)
  const handler = host.channels.get(CHANNEL)
  if (handler === undefined) throw new Error('channel /ai-polish 未挂载')
  return { host, handler }
}

/** 断言失败信封的形状：code 匹配、details 恒为空对象，可选核对 message。 */
function expectFailure(result: HandlerResult, code: string, message?: string): void {
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.error.code).toBe(code)
  expect(result.error.details).toEqual({})
  if (message !== undefined) expect(result.error.message).toBe(message)
}

describe('宿主入口导出形状', () => {
  it('导出最终入口四件套：name / inject / Config / apply', () => {
    expect(name).toBe('ai-polish')
    expect(inject).toEqual(['llm'])
    expect(typeof apply).toBe('function')
    expect(Config).toBeTypeOf('function')
  })

  it('Config 的 JSON schema 根节点含 7 个配置键且与 SETTINGS_KEYS 一致', () => {
    const raw = JSON.parse(JSON.stringify(Config)) as SerializedSchema
    const root = raw.refs[String(raw.uid)]
    expect(root).toBeDefined()
    if (root === undefined) return
    expect(root.type).toBe('object')
    expect(Object.keys(root.dict ?? {})).toEqual([...SETTINGS_KEYS])
    expect(Object.keys(root.dict ?? {})).toHaveLength(7)
  })
})

describe('apply：软挂载 /ai-polish 通道', () => {
  it('connection 解析为空时不抛错、只 warn 一条、不注册通道', () => {
    const host = createFakeHost({ connection: 'missing' })
    const config: AiPolishPluginConfig = Config({})

    expect(() => { apply(host.ctx, config) }).not.toThrow()

    expect(host.channels.size).toBe(0)
    expect(host.warnings).toHaveLength(1)
    expect(String(host.warnings[0]?.[0])).toContain('connection')
    expect(host.status.cleanup).toBeUndefined()
  })

  it('connection / webServer 依赖不齐时 cordis 不调用回调（软挂载），不抛错', () => {
    for (const options of [{ connection: 'absent' as const }, { webServer: false }]) {
      const host = createFakeHost(options)
      const config: AiPolishPluginConfig = Config({})

      expect(() => { apply(host.ctx, config) }).not.toThrow()

      expect(host.channels.size).toBe(0)
      expect(host.warnings).toEqual([])
    }
  })

  it('有 connection 与 webServer 时注册 CHANNEL，卸载 cleanup 释放 disposer', () => {
    const host = createFakeHost()
    const config: AiPolishPluginConfig = Config({})

    apply(host.ctx, config)

    expect([...host.channels.keys()]).toEqual([CHANNEL])
    expect(host.channels.get(CHANNEL)).toBeTypeOf('function')
    expect(host.status.cleanup).toBeTypeOf('function')
    expect(host.status.disposals).toBe(0)
    host.status.cleanup?.()
    expect(host.status.disposals).toBe(1)
  })
})

describe('apply：ports.readSettings 每次请求现读 volatile .get()', () => {
  it('两次请求之间修改配置引用，下一次请求立即看到新快照', async () => {
    const { config, state } = makeMutableConfig({ enabled: false })
    const { handler } = setupHost(config)

    const disabled = await handler(ENDPOINTS.polish, { text: '草稿' }, SIGNAL, PEER)
    expectFailure(disabled, 'disabled', 'AI 润色已停用')

    state.enabled = true
    const empty = await handler(ENDPOINTS.polish, { text: '   ' }, SIGNAL, PEER)
    expectFailure(empty, 'empty', '草稿为空或仅含空白')

    state.inputCharLimit = 3
    const tooLong = await handler(ENDPOINTS.polish, { text: '1234' }, SIGNAL, PEER)
    expectFailure(tooLong, 'too-long', '草稿长度 4 超过输入上限 3')
  })
})

describe('apply：ports.defaultSelection 结构式软读 agentDefaultModel', () => {
  it('currentSelection() 返回 {provider, model} 时 list-routes 回传默认选择（忽略额外字段）', async () => {
    const fakeLlm = makeFakeLlm()
    const { handler } = setupHost(makeMutableConfig().config, {
      llm: fakeLlm.llm,
      agentDefaultModel: {
        currentSelection: () => ({ provider: 'p1', model: 'm1', reasoningEffort: 'high' }),
      },
    })

    const result = await handler(ENDPOINTS.listRoutes, {}, SIGNAL, PEER)

    expect(result).toEqual({
      ok: true,
      value: { routes: [], defaultSelection: { provider: 'p1', model: 'm1' } },
    })
    // 端口经 ctx.llm 接线：list-routes 走的是宿主注入的 LLM 服务。
    expect(fakeLlm.listProvidersCalls()).toBe(1)
  })

  it('宿主没有 agentDefaultModel 服务时按无默认模型处理，不抛错', async () => {
    const { handler } = setupHost(makeMutableConfig().config)

    const result = await handler(ENDPOINTS.listRoutes, {}, SIGNAL, PEER)

    expect(result).toEqual({ ok: true, value: { routes: [], defaultSelection: null } })
    expect(result.ok).toBe(true)
  })

  it.each([
    ['currentSelection 不是函数', { currentSelection: 'nope' }],
    ['currentSelection 返回 null', { currentSelection: () => null }],
    ['currentSelection 缺 model', { currentSelection: () => ({ provider: 'p1' }) }],
    ['currentSelection 的 provider 为空串', { currentSelection: () => ({ provider: '', model: 'm1' }) }],
    ['currentSelection 抛错', { currentSelection: () => { throw new Error('boom') } }],
  ])('形状不符或抛错时回退为无默认模型：%s', async (_label, agentDefaultModel) => {
    const { handler } = setupHost(makeMutableConfig().config, { agentDefaultModel })

    const result = await handler(ENDPOINTS.listRoutes, {}, SIGNAL, PEER)

    expect(result).toEqual({ ok: true, value: { routes: [], defaultSelection: null } })
  })

  it('宿主只暴露属性式服务读取（无 ctx.get）时仍按结构式软读 agentDefaultModel', async () => {
    const { handler } = setupHost(makeMutableConfig().config, {
      propertyOnly: true,
      agentDefaultModel: { currentSelection: () => ({ provider: 'p2', model: 'm2' }) },
    })

    const result = await handler(ENDPOINTS.listRoutes, {}, SIGNAL, PEER)

    expect(result).toEqual({
      ok: true,
      value: { routes: [], defaultSelection: { provider: 'p2', model: 'm2' } },
    })
  })
})
