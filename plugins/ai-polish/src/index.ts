/**
 * dsh-plugin-ai-polish —— 宿主半入口（`exports "."`）。
 *
 * loader 只从包入口读 `name` / `inject` / `Config` / `apply` 四个符号；本文件把宿主半的
 * 装配收在一处：
 *
 * - 导出 `Config`（原生 Schemastery 图，7 个 volatile 字段；loader 与设置页共用同一张图）；
 * - `apply` 构造 `PolishPorts`：`llm` 取自硬依赖 `ctx.llm`（`inject = ['llm']`），
 *   `readSettings` 每次请求现读 `config.*.get()` 快照，`defaultSelection` 结构式软读宿主
 *   可选的 `agentDefaultModel` 服务（不新增任何 DSH 依赖，缺失/形状不符/抛错一律按
 *   「没有默认模型」处理）；
 * - 经 `ctx.inject(['connection', 'webServer'], ...)` 软挂载 `/ai-polish` Connection RPC
 *   通道：两个服务不齐时回调不运行（软挂载，不抛错）；`connection` 解析为空时只
 *   `ctx.logger?.warn` 一条、不挂通道、插件照常加载。挂载返回的 disposer 作为注入回调的
 *   返回值交还 cordis（等价 `ctx.effect` 清理），fiber 卸载时释放通道。
 *
 * 通道注册必须经 {@link callerConnectionOf}（同 web-ux 的 traceable 视图修复），否则
 * cordis 4.1+ 下 `rpc.handle` 会把注册绑到 connection 服务定义点的 shadow ctx，通道
 * 静默不挂载。
 *
 * @module dsh-plugin-ai-polish
 */

import { symbols, type Context } from '@deepseek-ai/cordis'
import type { AiPolishPluginConfig, AiPolishSettings } from './config.ts'
import { CHANNEL } from './contract.ts'
import { callerConnectionOf } from './host/connection.ts'
import type { PolishPorts } from './host/polish.ts'
import { createDispatcher } from './host/rpc.ts'

/**
 * 插件配置 schema 的转出口：loader 只从包入口读 `plugin.Config`。
 *
 * 7 个字段全部是 volatile；Schemastery 由构建期内联进宿主产物，宿主运行时不为它解析
 * 任何 `@deepseek-ai/*`。
 */
export { Config } from './config.ts'

/** loader 诊断与 bundle 行 id 使用的 Cordis 插件名。 */
export const name = 'ai-polish'

/** 本行激活所需的硬依赖服务：宿主 LLM 服务（通道端点与润色编排都经它）。 */
export const inject: readonly string[] = ['llm']

/**
 * 插件入口：装配宿主端口并软挂载 `/ai-polish` Connection RPC 通道。
 *
 * 返回 `void`——通道 disposer 由注入回调的返回值交还 cordis，随本行 fiber 卸载释放。
 *
 * @param ctx - 本行挂载的宿主上下文（`llm` 由 `inject` 保证可用）。
 * @param config - 校验后的 volatile 配置引用视图（7 个 `.get()` 引用）。
 */
export function apply(ctx: Context, config: AiPolishPluginConfig): void {
  const ports: PolishPorts = {
    llm: ctx.llm,
    readSettings: () => readSettings(config),
    defaultSelection: () => readAgentDefaultModel(ctx),
  }

  ctx.inject(['connection', 'webServer'], (connectionCtx) => {
    const connection = connectionCtx[symbols.root].get('connection')
    if (connection === undefined) {
      ctx.logger?.warn(
        'ai-polish: connection 服务解析为空（宿主未提供 Connection），/ai-polish RPC 通道未挂载',
      )
      return
    }
    const dispose = callerConnectionOf(connectionCtx, connection).rpc.handle(
      CHANNEL,
      createDispatcher(ports),
    )
    return () => { void dispose() }
  })
}

/** 从 volatile 配置引用现读 7 项设置的普通快照（每个字段各调一次 `.get()`）。 */
function readSettings(config: AiPolishPluginConfig): AiPolishSettings {
  return {
    enabled: config.enabled.get(),
    provider: config.provider.get(),
    model: config.model.get(),
    prompt: config.prompt.get(),
    reasoningEffort: config.reasoningEffort.get(),
    inputCharLimit: config.inputCharLimit.get(),
    outputCharLimit: config.outputCharLimit.get(),
  }
}

/**
 * 结构式软读宿主可选的 `agentDefaultModel` 服务，返回当前的默认模型选择。
 *
 * 本插件不在 `inject` 里声明 `agentDefaultModel`（它只是路由解析的兜底来源），也不
 * import 它的类型包，因此这里全部按 `unknown` 做结构式读取：
 *
 * - 用 `ctx.get('agentDefaultModel')` 软取：cordis 下直接属性读写会要求 inject 声明
 *   （未注入时当场抛 `cannot get property ... without inject`），`get` 不要求；
 * - 只认 `currentSelection(): unknown` 这一个方法；返回值必须是 `{ provider, model }`
 *   且两者都是非空字符串才采用（空串不构成可选路由，还会破坏 `list-routes` 的线形状
 *   契约），否则按「没有默认模型」处理；
 * - 服务缺失、方法缺失、返回值形状不符或调用抛错一律返回 `undefined`，绝不向调用方抛出。
 *
 * @param ctx - 插件 fiber 上下文（`ctx.get` 在该上下文所属作用域内查找服务）。
 * @returns `{ provider, model }`，或 `undefined`（未配置/不可用）。
 */
function readAgentDefaultModel(ctx: Context): { provider: string; model: string } | undefined {
  const host = ctx as unknown as {
    get?: (name: string, strict?: boolean) => unknown
    agentDefaultModel?: unknown
  }
  let service: unknown
  try {
    service = typeof host.get === 'function' ? host.get('agentDefaultModel') : host.agentDefaultModel
  } catch {
    return undefined
  }
  if (typeof service !== 'object' || service === null) return undefined
  const currentSelection = (service as { currentSelection?: unknown }).currentSelection
  if (typeof currentSelection !== 'function') return undefined
  let selection: unknown
  try {
    selection = (currentSelection as (this: unknown) => unknown).call(service)
  } catch {
    return undefined
  }
  if (typeof selection !== 'object' || selection === null) return undefined
  const { provider, model } = selection as { provider?: unknown; model?: unknown }
  if (typeof provider !== 'string' || typeof model !== 'string') return undefined
  if (provider === '' || model === '') return undefined
  return { provider, model }
}
