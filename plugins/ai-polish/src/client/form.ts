/**
 * 浏览器半消费的设置表单结构类型（R1 裁决：本地结构面，不 import 上游设置类型包）。
 *
 * `@deepseek-ai/dsh-client-ui-settings`（`ConfigForm` 出口）与 `@deepseek-ai/dsh-client-config`
 * 在本 workspace 不可解析，因此浏览器半不依赖它们的类型声明；这里声明组件实际消费的
 * 最小结构面（`getSnapshot` / `subscribe` / `set` / `mutate`），与 DSH 运行期
 * `ctx.configForms.get(entryId)` 返回对象的形状结构兼容。
 *
 * `AiPolishSettings` 是宿主 `src/config.ts` 同名接口的浏览器侧结构副本：浏览器半不得
 * import 宿主模块（会把 Schemastery 图拉进 bundle），所以 7 个键在这里本地声明；键名与
 * `src/contract.ts` 的 `SETTINGS_KEYS` 一一对应。
 *
 * 写入返回值放宽为 `boolean | Promise<boolean>`：真实 `ConfigForm` 返回 Promise，测试夹具
 * 与轻量替身可以直接返回布尔；组件对两种形态都按「true = 接受，false / reject = 写入失败」
 * 处理（③3.4 设置页行为规则）。
 *
 * @module dsh-plugin-ai-polish/client/form
 */

/** 设置页 / 触发按钮消费的解析后普通值（与宿主 `src/config.ts` 的 `AiPolishSettings` 同形）。 */
export interface AiPolishSettings {
  /** 是否启用润色。 */
  readonly enabled: boolean
  /** 润色使用的 provider 路由 id；空串表示跟随默认模型。 */
  readonly provider: string
  /** 润色使用的模型 id；空串表示跟随默认模型。 */
  readonly model: string
  /** 自定义润色系统提示词；空串表示使用内置提示词。 */
  readonly prompt: string
  /** 思考强度档位 id；空串表示最轻档 / 模型默认。 */
  readonly reasoningEffort: string
  /** 单次润色允许的草稿最大字符数（整数 ≥ 1）。 */
  readonly inputCharLimit: number
  /** 润色结果最大字符数（整数 ≥ 1）。 */
  readonly outputCharLimit: number
}

/** 设置命名空间在客户端表单里的同步状态。 */
export type ConfigFormStatus = 'loading' | 'ready' | 'unavailable'

/**
 * 设置表单快照的最小结构面（真实快照的其余字段 base / user / revision 与本组件无关）。
 *
 * `status === 'ready'` 时 `value` 仍按 `T | undefined` 声明：上游在解码失败时可以保留
 * ready 却无值，组件对这种情况按「空态」fail-closed 处理。
 */
export interface ConfigFormSnapshotLike<T> {
  /** `loading` 首次读取中；`ready` 已有可展示值；`unavailable` 命名空间未向本客户端暴露。 */
  readonly status: ConfigFormStatus
  /** 最近一次被接受并解析的命名空间值；首次接受前为 undefined。 */
  readonly value: T | undefined
  /** 宿主设置文档当前是否接受写入。 */
  readonly writable: boolean
}

/** 一次原子写入里的单条 `set` 路径操作（provider/model 成对写入使用）。 */
export interface ConfigFormSetOp {
  /** 固定为 `set`（本插件不消费 `unset`）。 */
  readonly op: 'set'
  /** 字段路径；当前只使用单元素路径 `[field]`。 */
  readonly path: readonly string[]
  /** 写入值（类型由调用点按字段收窄）。 */
  readonly value: unknown
}

/** 写入结果：接受为 true，拒绝 / 跳过为 false（传输异常以 reject 表达）。 */
export type ConfigFormWriteResult = boolean | Promise<boolean>

/**
 * 设置表单结构面（`SettingsSection` 与 `TriggerButton` 的注入面类型）。
 *
 * 只保留消费到的五个成员：订阅、读快照、单字段写入、原子多字段写入。
 * 注入方（T3.7 的 `resolveForm`）每次渲染现取 `ctx.configForms.get(ENTRY_ID)`。
 */
export interface ConfigFormLike<T> {
  /** 读取当前同步快照（真实实现保证无变化时引用稳定）。 */
  getSnapshot(): ConfigFormSnapshotLike<T>
  /**
   * 订阅快照变更。
   * @param listener - 快照替换后调用。
   * @returns 取消订阅函数。
   */
  subscribe(listener: () => void): () => void
  /**
   * 单字段写入（带修订栅栏的队列写入）。
   * @param field - 命名空间内的字段名。
   * @param value - 待写入值。
   * @returns 宿主接受为 true，拒绝为 false，传输异常以 reject 表达。
   */
  set(field: string, value: unknown): ConfigFormWriteResult
  /**
   * 原子多字段写入（provider/model 联动在同一个修订栅栏下落盘）。
   * @param ops - 有序的 `set` 路径操作。
   * @returns 宿主接受为 true，拒绝为 false，传输异常以 reject 表达。
   */
  mutate(ops: readonly ConfigFormSetOp[]): ConfigFormWriteResult
}
