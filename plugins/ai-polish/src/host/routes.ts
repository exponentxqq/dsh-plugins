/**
 * 路由目录与思考档位解析（宿主半，无状态）。
 *
 * 本模块只做目录查询与路由选择，不发请求、不写配置；所有 LLM 能力经
 * {@link PolishLlmPort} 注入，测试用 fake 覆盖失败与降级路径。
 *
 * A4 / D10 裁决（无第三级目录回落）：`resolvePolishRoute` 的优先级只有两档——
 * 配置成对 provider/model → `defaultSelection()`；两者都不可用即抛 `no-route`，
 * 绝不按目录顺序静默选择首个可用路由。
 *
 * @module dsh-plugin-ai-polish/host/routes
 */

import type { LlmModelInfo } from '@deepseek-ai/dsh-llm'
import type { AiPolishSettings } from '../config.ts'
import type { EffortOption, EffortsResult, RouteList, RouteOption } from '../contract.ts'
import { PolishFailure } from './ports.ts'
import type { DefaultSelection, PolishLlmPort } from './ports.ts'

/**
 * 列出可选路由（provider × model），并回传当前默认模型选择。
 *
 * 遍历 `listProviders()` 的顺序、逐个 `await listModels(provider.id)`；单个 provider
 * 的目录查询抛错（同步抛或拒绝）只跳过该 provider，不影响其余路由。输出顺序
 * 严格保持目录顺序（稳定、可预期），不做二次重排。`defaultSelection()` 为
 * undefined 时线形状回传 `null`。
 */
export async function listRouteOptions(
  llm: PolishLlmPort,
  defaultSelection: DefaultSelection,
): Promise<RouteList> {
  const routes: RouteOption[] = []
  for (const provider of llm.listProviders()) {
    let models: readonly LlmModelInfo[] | undefined
    try {
      models = await llm.listModels(provider.id)
    } catch {
      // 单个 provider 目录不可用：跳过该 provider，不拖垮整张列表。
      models = undefined
    }
    if (models === undefined) continue
    for (const model of models) {
      routes.push({
        provider: provider.id,
        providerName: provider.name,
        model: model.id,
        modelName: model.name,
      })
    }
  }
  const selection = defaultSelection()
  return {
    routes,
    defaultSelection:
      selection === undefined
        ? null
        : { provider: selection.provider, model: selection.model },
  }
}

/**
 * 解析某个 provider/model 可选的思考强度档位。
 *
 * `resolveModelInfo` 失败（适配器离线、模型未知、被取消等）或模型未暴露
 * `reasoning` 时降级为空列表 `{ efforts: [] }`（不抛错）；成功时按适配器给出的
 * 顺序映射档位，仅在存在时带上 `description` 与 `defaultEffort`。
 */
export async function resolveEffortsFor(
  llm: PolishLlmPort,
  provider: string,
  model: string,
  signal?: AbortSignal,
): Promise<EffortsResult> {
  try {
    const info = await llm.resolveModelInfo(provider, model, signal)
    const reasoning = info.reasoning
    const efforts: EffortOption[] = (reasoning?.efforts ?? []).map((effort) =>
      effort.description === undefined
        ? { id: String(effort.id), name: effort.name }
        : { id: String(effort.id), name: effort.name, description: effort.description },
    )
    const defaultEffort =
      reasoning?.defaultEffort === undefined ? undefined : String(reasoning.defaultEffort)
    return defaultEffort === undefined ? { efforts } : { efforts, defaultEffort }
  } catch {
    // 元数据不可用：降级为空档位，交由设置页禁用档位选择。
    return { efforts: [] }
  }
}

/**
 * 解析本次润色使用的路由（A4 / D10：仅两档优先级，无目录回落）。
 *
 * 1. 配置的 `provider` 与 `model` 成对非空 → 直接采用配置值（不查目录、不校验）；
 * 2. 否则读 `defaultSelection()` → 非 undefined 则采用；
 * 3. 两者皆无 → 抛 `PolishFailure('no-route')`。
 */
export async function resolvePolishRoute(
  llm: PolishLlmPort,
  settings: Pick<AiPolishSettings, 'provider' | 'model'>,
  defaultSelection: DefaultSelection,
): Promise<{ provider: string; model: string }> {
  // llm 保留在 ③3.3 签名中；A4 去掉目录回落后本函数不再查询目录。
  void llm
  if (settings.provider !== '' && settings.model !== '') {
    return { provider: settings.provider, model: settings.model }
  }
  const selection = defaultSelection()
  if (selection !== undefined) {
    return { provider: selection.provider, model: selection.model }
  }
  throw new PolishFailure(
    'no-route',
    '没有可用的模型路由：请在设置中选择提供商与模型，或配置默认模型',
  )
}
