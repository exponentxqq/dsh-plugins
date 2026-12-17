/**
 * `Config` schema 测试（任务 2.6）：7 个字段与 `SETTINGS_KEYS` 完全相等、每个节点带
 * volatile 标记、默认值/类型/边界与 `DEFAULT_SETTINGS` 一致。
 *
 * 断言分两层：直接读原生 Schemastery 图（`Config.dict` 节点的 `meta`）与 JSON 投影
 * （`JSON.parse(JSON.stringify(Config))` 的 refs 图，与宿主 `--dump-config-schema`
 * 同源）；再以 `Config({})` 实地校验宿主入口拿到的 volatile 引用视图。
 *
 * @module dsh-plugin-ai-polish/test/config
 */

import { describe, expect, it } from 'vitest'
import { SETTINGS_KEYS } from '../src/contract.ts'
import {
  Config,
  DEFAULT_SETTINGS,
  type AiPolishPluginConfig,
  type AiPolishSettings,
} from '../src/config.ts'

/** 本测试读取的 Schemastery 节点最小结构。 */
interface SchemaNode {
  type: string
  meta?: {
    volatile?: boolean
    default?: unknown
    min?: number
    step?: number
    description?: string
  }
  dict?: Record<string, SchemaNode>
}

/** Schemastery JSON 投影（`JSON.stringify(Config)`）的形状：根 uid + refs 图。 */
interface SerializedSchema {
  uid: number
  refs: Record<string, SchemaNode>
}

/** 每个设置键在 schema 中应有的节点类型。 */
const KEY_TYPES: Record<(typeof SETTINGS_KEYS)[number], string> = {
  enabled: 'boolean',
  provider: 'string',
  model: 'string',
  prompt: 'string',
  reasoningEffort: 'string',
  inputCharLimit: 'number',
  outputCharLimit: 'number',
}

/** 读取 `Config` 的直接字段节点；缺字段直接抛错（测试自身的前提）。 */
function fieldNode(key: (typeof SETTINGS_KEYS)[number]): SchemaNode {
  const node = (Config.dict as Record<string, SchemaNode> | undefined)?.[key]
  if (node === undefined) throw new Error(`Config schema 缺少字段 ${key}`)
  return node
}

/** 把 `Config` 按 Schemastery 的 JSON 投影展开（与 `--dump-config-schema` 同源）。 */
function serializeConfig(): { root: SchemaNode; refs: Record<string, SchemaNode> } {
  const raw = JSON.parse(JSON.stringify(Config)) as SerializedSchema
  const root = raw.refs[String(raw.uid)]
  if (root === undefined) throw new Error('Config JSON 投影缺少根节点')
  return { root, refs: raw.refs }
}

describe('Config：7 个字段与 volatile 标记', () => {
  it('字段键集合与 SETTINGS_KEYS 完全相等（顺序也一致）', () => {
    const keys = Object.keys(Config.dict ?? {})
    expect(keys).toEqual([...SETTINGS_KEYS])
    expect(keys).toHaveLength(7)
  })

  it('元数据：每个字段节点都带 volatile 标记，类型与默认值与 DEFAULT_SETTINGS 一致', () => {
    for (const key of SETTINGS_KEYS) {
      const node = fieldNode(key)
      expect(node.meta?.volatile, key).toBe(true)
      expect(node.type, key).toBe(KEY_TYPES[key])
      expect(node.meta?.default, key).toEqual(DEFAULT_SETTINGS[key])
      expect(node.meta?.description, key).toBeTruthy()
    }
    expect(Config.meta?.volatile).not.toBe(true)
  })

  it('JSON 投影：根 dict 的 7 个键与 SETTINGS_KEYS 相等，每个引用节点都是 volatile', () => {
    const { root, refs } = serializeConfig()
    expect(root.type).toBe('object')
    expect(Object.keys(root.dict ?? {})).toEqual([...SETTINGS_KEYS])
    for (const key of SETTINGS_KEYS) {
      const uid = root.dict?.[key]
      expect(uid, key).toBeDefined()
      const node = refs[String(uid)]
      expect(node?.meta?.volatile, key).toBe(true)
      expect(node?.type, key).toBe(KEY_TYPES[key])
      expect(node?.meta?.default, key).toEqual(DEFAULT_SETTINGS[key])
    }
  })

  it('上限字段是自然数（min 1，步长 1）', () => {
    for (const key of ['inputCharLimit', 'outputCharLimit'] as const) {
      const node = fieldNode(key)
      expect(node.meta?.min, key).toBe(1)
      expect(node.meta?.step, key).toBe(1)
    }
  })
})

describe('Config：默认值与校验', () => {
  it('DEFAULT_SETTINGS 的 7 个默认值固定，键集合与 SETTINGS_KEYS 一致', () => {
    expect(Object.keys(DEFAULT_SETTINGS)).toEqual([...SETTINGS_KEYS])
    expect(DEFAULT_SETTINGS).toEqual({
      enabled: true,
      provider: '',
      model: '',
      prompt: '',
      reasoningEffort: '',
      inputCharLimit: 12000,
      outputCharLimit: 24000,
    })
  })

  it('Config({}) 的 volatile 引用按 SETTINGS_KEYS 读出 DEFAULT_SETTINGS', () => {
    const config: AiPolishPluginConfig = Config({})
    const values = Object.fromEntries(SETTINGS_KEYS.map((key) => [key, config[key].get()]))
    expect(values).toEqual(DEFAULT_SETTINGS)
  })

  it('显式值经 volatile 引用原样读回', () => {
    const config: AiPolishPluginConfig = Config({
      enabled: false,
      provider: 'p1',
      model: 'm1',
      prompt: '请用正式语气',
      reasoningEffort: 'high',
      inputCharLimit: 100,
      outputCharLimit: 200,
    })
    expect(config.enabled.get()).toBe(false)
    expect(config.provider.get()).toBe('p1')
    expect(config.model.get()).toBe('m1')
    expect(config.prompt.get()).toBe('请用正式语气')
    expect(config.reasoningEffort.get()).toBe('high')
    expect(config.inputCharLimit.get()).toBe(100)
    expect(config.outputCharLimit.get()).toBe(200)
  })

  it('AiPolishSettings 接受 DEFAULT_SETTINGS 形状', () => {
    const settings: AiPolishSettings = { ...DEFAULT_SETTINGS }
    expect(settings).toEqual(DEFAULT_SETTINGS)
  })

  it.each([
    ['enabled 不是布尔', { enabled: 'yes' }],
    ['provider 不是字符串', { provider: 2 }],
    ['model 不是字符串', { model: 2 }],
    ['prompt 不是字符串', { prompt: [] }],
    ['reasoningEffort 不是字符串', { reasoningEffort: true }],
    ['inputCharLimit 不是整数', { inputCharLimit: 1.5 }],
    ['inputCharLimit 为 0', { inputCharLimit: 0 }],
    ['inputCharLimit 为负数', { inputCharLimit: -1 }],
    ['outputCharLimit 为 0', { outputCharLimit: 0 }],
    ['outputCharLimit 不是整数', { outputCharLimit: 2.2 }],
  ])('拒绝非法配置：%s', (_label, input) => {
    expect(() => Config(input as never)).toThrow()
  })
})
