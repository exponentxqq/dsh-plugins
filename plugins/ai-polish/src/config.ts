/**
 * ai-polish 的宿主侧配置：7 个 `.volatile()` 字段的原生 Schemastery `Config`，以及
 * `apply(ctx, config)` 收到的引用视图与设置页消费的解析后普通值。
 *
 * 本模块只被宿主半消费（**不在浏览器程序任何位置 import**）：Schemastery 图由构建期内联
 * 进宿主产物，浏览器半只从 `src/contract.ts` 读取纯数据契约。7 个字段全部是 volatile，
 * 设置页的写入经 dsh-settings 落成 profile 补丁并实时生效（不重启插件）；每项配置的读写
 * 方式见 code-design ③3.1。
 *
 * @module dsh-plugin-ai-polish/config
 */

import type { Volatile } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'

/** 7 项设置的默认值（与下方 `Config` 各字段的 `default` 一致）。 */
export const DEFAULT_SETTINGS = {
  enabled: true,
  provider: '',
  model: '',
  prompt: '',
  reasoningEffort: '',
  inputCharLimit: 12000,
  outputCharLimit: 24000,
} as const

/**
 * 插件配置的原生 Schemastery schema（7 个字段全部 `.volatile()`）。
 *
 * 空值语义：`provider`/`model` 成对非空才采用，否则跟随默认模型；`prompt` 空表示使用内置
 * `DEFAULT_PROMPT`；`reasoningEffort` 空表示由宿主选模型最轻档或交适配器默认。
 * `inputCharLimit` 默认 12000、`outputCharLimit` 默认 24000（整数 ≥ 1）。
 */
export const Config = Schema.object({
  enabled: Schema.boolean()
    .default(DEFAULT_SETTINGS.enabled)
    .description('启用输入草稿 AI 润色')
    .volatile(),
  provider: Schema.string()
    .default(DEFAULT_SETTINGS.provider)
    .description('润色使用的 dsh provider 路由；空则跟随默认模型')
    .volatile(),
  model: Schema.string()
    .default(DEFAULT_SETTINGS.model)
    .description('润色使用的模型 id；空则跟随默认模型')
    .volatile(),
  prompt: Schema.string()
    .default(DEFAULT_SETTINGS.prompt)
    .description('自定义润色系统提示词；空则使用内置提示词')
    .volatile(),
  reasoningEffort: Schema.string()
    .default(DEFAULT_SETTINGS.reasoningEffort)
    .description('思考强度档位 id；空则选模型最轻档或适配器默认')
    .volatile(),
  inputCharLimit: Schema.natural()
    .min(1)
    .default(DEFAULT_SETTINGS.inputCharLimit)
    .description('单次润色允许的草稿最大字符数')
    .volatile(),
  outputCharLimit: Schema.natural()
    .min(1)
    .default(DEFAULT_SETTINGS.outputCharLimit)
    .description('润色结果最大字符数，超出则失败并保留原文')
    .volatile(),
}).description('AI 润色：输入草稿润色与设置')

/** `apply(ctx, config)` 收到的 volatile 引用视图（字段名与 7 个配置键一致）。 */
export interface AiPolishPluginConfig {
  enabled: Volatile<boolean>
  provider: Volatile<string>
  model: Volatile<string>
  prompt: Volatile<string>
  reasoningEffort: Volatile<string>
  inputCharLimit: Volatile<number>
  outputCharLimit: Volatile<number>
}

/** 浏览器设置页 / ConfigForm 消费的解析后普通值。 */
export interface AiPolishSettings {
  enabled: boolean
  provider: string
  model: string
  prompt: string
  reasoningEffort: string
  inputCharLimit: number
  outputCharLimit: number
}
