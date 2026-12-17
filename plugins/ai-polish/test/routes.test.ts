/**
 * 路由与思考档位解析单测（任务 2.2）。
 *
 * 覆盖：目录遍历与单 provider 失败跳过、排序稳定、defaultSelection 回传与 null 归一、
 * resolveModelInfo 成功映射与失败/无 reasoning 降级为空、resolvePolishRoute
 * 两档优先级（配置成对 → defaultSelection）与无第三档目录回落的 no-route。
 *
 * @module dsh-plugin-ai-polish/test/routes
 */

import type {
  LlmModelInfo,
  LlmProviderInfo,
  LlmResolvedModelInfo,
  PreparedLlmCall,
} from '@deepseek-ai/dsh-llm'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { describe, expect, it, vi } from 'vitest'
import type { DefaultSelection, PolishLlmPort } from '../src/host/ports.ts'
import { PolishFailure } from '../src/host/ports.ts'
import { listRouteOptions, resolveEffortsFor, resolvePolishRoute } from '../src/host/routes.ts'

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
    ? { provider: providerId, id: modelId, name: `model-${modelId}` }
    : { provider: providerId, id: modelId, name: `model-${modelId}`, reasoning }
}

interface FakeLlmOptions {
  providers?: readonly LlmProviderInfo[]
  models?: Record<string, readonly LlmModelInfo[]>
  failing?: readonly string[]
  resolveModelInfo?: (
    provider: string,
    model: string,
    signal?: AbortSignal,
  ) => Promise<LlmResolvedModelInfo>
}

/**
 * 造一个最小 `PolishLlmPort` fake：
 * - 各方法都是 vi.fn，便于断言调用参数与次数；
 * - `failing` 中的 provider 调用 listModels 会抛错（模拟目录不可用）；
 * - `prepareCall` 若被调用即失败（本套件不应触达）。
 */
function makeLlm(options: FakeLlmOptions = {}) {
  const listProviders = vi.fn((): readonly LlmProviderInfo[] => options.providers ?? [])
  const listModels = vi.fn(async (providerId: string): Promise<readonly LlmModelInfo[]> => {
    if (options.failing?.includes(providerId)) {
      throw new Error(`provider ${providerId} 目录不可用`)
    }
    return options.models?.[providerId] ?? []
  })
  const resolveModelInfo = vi.fn(
    async (
      providerId: string,
      modelId: string,
      signal?: AbortSignal,
    ): Promise<LlmResolvedModelInfo> => {
      if (options.resolveModelInfo !== undefined) {
        return options.resolveModelInfo(providerId, modelId, signal)
      }
      return resolved(providerId, modelId)
    },
  )
  const prepareCall = vi.fn(
    async (): Promise<PreparedLlmCall> => {
      throw new Error('本测试不调用 prepareCall')
    },
  )
  const llm: PolishLlmPort = { listProviders, listModels, resolveModelInfo, prepareCall }
  return { llm, listProviders, listModels, resolveModelInfo, prepareCall }
}

describe('listRouteOptions', () => {
  it('按目录顺序展开 provider × model，并回传 defaultSelection', async () => {
    const fake = makeLlm({
      providers: [provider('p1', '提供商一'), provider('p2', '提供商二')],
      models: {
        p1: [model('p1', 'm1', '模型一'), model('p1', 'm2', '模型二')],
        p2: [model('p2', 'm3', '模型三')],
      },
    })
    const defaultSelection: DefaultSelection = vi.fn(() => ({ provider: 'p2', model: 'm3' }))

    const result = await listRouteOptions(fake.llm, defaultSelection)

    expect(result).toEqual({
      routes: [
        { provider: 'p1', providerName: '提供商一', model: 'm1', modelName: '模型一' },
        { provider: 'p1', providerName: '提供商一', model: 'm2', modelName: '模型二' },
        { provider: 'p2', providerName: '提供商二', model: 'm3', modelName: '模型三' },
      ],
      defaultSelection: { provider: 'p2', model: 'm3' },
    })
    expect(fake.listProviders).toHaveBeenCalledTimes(1)
    expect(fake.listModels.mock.calls.map(([id]) => id)).toEqual(['p1', 'p2'])
    expect(defaultSelection).toHaveBeenCalledTimes(1)
  })

  it('重复调用保持相同顺序（排序稳定，不按名称重排）', async () => {
    const fake = makeLlm({
      providers: [provider('p2'), provider('p1')],
      models: {
        p2: [model('p2', 'm2'), model('p2', 'm1')],
        p1: [model('p1', 'm1')],
      },
    })
    const defaultSelection: DefaultSelection = () => undefined
    const first = await listRouteOptions(fake.llm, defaultSelection)
    const second = await listRouteOptions(fake.llm, defaultSelection)

    expect(second.routes).toEqual(first.routes)
    expect(first.routes.map((route) => `${route.provider}/${route.model}`)).toEqual([
      'p2/m2',
      'p2/m1',
      'p1/m1',
    ])
  })

  it('单个 provider 的 listModels 失败时跳过该 provider，其余照常；无默认选择回传 null', async () => {
    const fake = makeLlm({
      providers: [provider('ok'), provider('broken'), provider('also-ok')],
      models: {
        ok: [model('ok', 'm1')],
        broken: [model('broken', 'should-not-appear')],
        'also-ok': [model('also-ok', 'm2')],
      },
      failing: ['broken'],
    })

    const result = await listRouteOptions(fake.llm, () => undefined)

    expect(result.routes).toEqual([
      { provider: 'ok', providerName: 'provider-ok', model: 'm1', modelName: 'model-m1' },
      {
        provider: 'also-ok',
        providerName: 'provider-also-ok',
        model: 'm2',
        modelName: 'model-m2',
      },
    ])
    expect(result.defaultSelection).toBeNull()
    expect(fake.listModels).toHaveBeenCalledTimes(3)
  })
})

describe('resolveEffortsFor', () => {
  it('映射 reasoning 档位与 defaultEffort，并透传 signal', async () => {
    const fake = makeLlm({
      resolveModelInfo: async () =>
        resolved('p', 'm', {
          efforts: [
            { id: ReasoningEffortId('low'), name: '低', description: '最轻档' },
            { id: ReasoningEffortId('high'), name: '高' },
          ],
          defaultEffort: ReasoningEffortId('low'),
        }),
    })
    const controller = new AbortController()

    const result = await resolveEffortsFor(fake.llm, 'p', 'm', controller.signal)

    expect(result).toEqual({
      efforts: [
        { id: 'low', name: '低', description: '最轻档' },
        { id: 'high', name: '高' },
      ],
      defaultEffort: 'low',
    })
    expect(fake.resolveModelInfo).toHaveBeenCalledWith('p', 'm', controller.signal)
  })

  it('模型没有 reasoning 时返回空 efforts', async () => {
    const fake = makeLlm({ resolveModelInfo: async () => resolved('p', 'm') })

    await expect(resolveEffortsFor(fake.llm, 'p', 'm')).resolves.toEqual({ efforts: [] })
  })

  it('resolveModelInfo 拒绝时降级为空 efforts，不抛出', async () => {
    const fake = makeLlm({
      resolveModelInfo: async () => {
        throw new Error('适配器离线')
      },
    })

    await expect(resolveEffortsFor(fake.llm, 'p', 'm')).resolves.toEqual({ efforts: [] })
  })

  it('resolveModelInfo 同步抛错时同样降级为空 efforts', async () => {
    const fake = makeLlm()
    fake.llm.resolveModelInfo = () => {
      throw new Error('同步抛错')
    }

    await expect(resolveEffortsFor(fake.llm, 'p', 'm')).resolves.toEqual({ efforts: [] })
  })
})

describe('resolvePolishRoute', () => {
  it('配置 provider/model 成对非空时优先采用配置值，不读默认选择也不查目录', async () => {
    const fake = makeLlm({
      providers: [provider('p1')],
      models: { p1: [model('p1', 'm1')] },
    })
    const defaultSelection = vi.fn(() => ({ provider: 'default-provider', model: 'default-model' }))

    await expect(
      resolvePolishRoute(
        fake.llm,
        { provider: 'cfg-provider', model: 'cfg-model' },
        defaultSelection,
      ),
    ).resolves.toEqual({ provider: 'cfg-provider', model: 'cfg-model' })
    expect(defaultSelection).not.toHaveBeenCalled()
    expect(fake.listProviders).not.toHaveBeenCalled()
    expect(fake.listModels).not.toHaveBeenCalled()
  })

  it('配置只填了一侧时不采用，回落 defaultSelection', async () => {
    const fake = makeLlm()
    const defaultSelection = vi.fn(() => ({ provider: 'default-provider', model: 'default-model' }))

    await expect(
      resolvePolishRoute(fake.llm, { provider: 'cfg-provider', model: '' }, defaultSelection),
    ).resolves.toEqual({ provider: 'default-provider', model: 'default-model' })
    await expect(
      resolvePolishRoute(fake.llm, { provider: '', model: 'cfg-model' }, defaultSelection),
    ).resolves.toEqual({ provider: 'default-provider', model: 'default-model' })
    expect(defaultSelection).toHaveBeenCalledTimes(2)
  })

  it('配置为空且没有默认选择时抛 no-route，不回落目录首条路由', async () => {
    const fake = makeLlm({
      providers: [provider('p1')],
      models: { p1: [model('p1', 'm1')] },
    })

    const failure = await resolvePolishRoute(
      fake.llm,
      { provider: '', model: '' },
      () => undefined,
    ).then(
      () => undefined,
      (error: unknown) => error,
    )

    expect(failure).toBeInstanceOf(PolishFailure)
    expect(failure).toMatchObject({ code: 'no-route' })
    expect((failure as PolishFailure).message).not.toBe('')
    expect(fake.listProviders).not.toHaveBeenCalled()
    expect(fake.listModels).not.toHaveBeenCalled()
  })
})
