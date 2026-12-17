/**
 * ai-polish 宿主半的窄端口与共享错误类型。
 *
 * - {@link PolishLlmPort}：只声明插件消费的最小 `ctx.llm` 成员面（类型只读），
 *   测试注入 fake，不依赖上游具体实现类；
 * - {@link DefaultSelection} / {@link SettingsReader}：宿主装配层注入的读值函数
 *   （默认模型选择、7 项 volatile 配置快照）；
 * - {@link PolishFailure}：宿主稳定失败码错误类型。按 T2.2 任务协调裁决放在本文件
 *   （路由解析与后续 `polish.ts` 共用），`polish.ts` 从此导入并 re-export。
 *
 * @module dsh-plugin-ai-polish/host/ports
 */

import type {
  ConfigureCall,
  LlmCallConfig,
  LlmProviderInfo,
  LlmModelInfo,
  LlmResolvedModelInfo,
  PreparedLlmCall,
} from '@deepseek-ai/dsh-llm'
import type { AiPolishSettings } from '../config.ts'
import type { FailureCode } from '../contract.ts'

/** 宿主半消费的 `ctx.llm` 最小端口面（测试注入 fake）。 */
export interface PolishLlmPort {
  /** 当前已注册的 provider 路由目录（同步）。 */
  listProviders(): readonly LlmProviderInfo[]
  /** 某个 provider 路由下可选的模型目录。 */
  listModels(provider: string): Promise<readonly LlmModelInfo[]>
  /** 解析某个精确 provider/model 路由的能力与思考档位元数据。 */
  resolveModelInfo(provider: string, model: string, signal?: AbortSignal): Promise<LlmResolvedModelInfo>
  /** 准备一次注册绑定的模型调用（一次性句柄）。 */
  prepareCall(
    config: LlmCallConfig,
    signal?: AbortSignal,
    configure?: ConfigureCall,
  ): Promise<PreparedLlmCall>
}

/** 默认模型选择读取函数：未配置默认模型时返回 undefined。 */
export type DefaultSelection = () => { provider: string; model: string } | undefined

/** 7 项设置快照读取函数（每次调用现读 volatile 引用）。 */
export type SettingsReader = () => AiPolishSettings

/**
 * 宿主侧带稳定失败码的错误。
 *
 * `code` 属于 `contract.ts` 的 `FailureCode` 闭集，RPC 分派层按它原样映射失败信封；
 * 无法归类的意外错误由分派层归一为 `internal`。
 */
export class PolishFailure extends Error {
  constructor(
    readonly code: FailureCode,
    message: string,
  ) {
    super(message)
    this.name = 'PolishFailure'
  }
}
