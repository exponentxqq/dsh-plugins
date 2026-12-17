/**
 * 共享契约单测（任务 2.6）：常量表（通道 / 端点 / 槽位 / 配置键 / 失败码 / 提示词 / 超时）
 * 与六个手写 parser 的正反例。
 *
 * 契约是宿主与浏览器唯一的共同承诺：parser 必须把任何不合形状的载荷变成可读原因而不是
 * 抛错或静默通过（两大半各自独立打包、版本可能漂移）。
 *
 * @module dsh-plugin-ai-polish/test/contract
 */

import { describe, expect, it } from 'vitest'
import type { Parsed } from '../src/contract.ts'
import {
  CHANNEL,
  DEFAULT_PROMPT,
  ENDPOINTS,
  ENTRY_ID,
  FAILURE_CODES,
  PACKAGE_NAME,
  PLUGIN_NAME,
  POLISH_TIMEOUT_MS,
  SETTINGS_KEYS,
  SLOT_IDS,
  SLOT_ORDERS,
  parseEffortsResult,
  parsePolishRequest,
  parsePolishResult,
  parseResolveEffortsRequest,
  parseRouteList,
  parseRouteListRequest,
} from '../src/contract.ts'

/** 断言一次解析被拒绝，且附带非空的可读原因。 */
function expectRejected(result: Parsed<unknown>): void {
  expect(result.ok).toBe(false)
  if (!result.ok) expect(result.message.length).toBeGreaterThan(0)
}

/** 造一条合法 `RouteOption`。 */
function route(provider = 'p1', model = 'm1') {
  return { provider, providerName: `${provider}-name`, model, modelName: `${model}-name` }
}

describe('契约常量', () => {
  it('包名 / 插件名 / entry id / 通道', () => {
    expect(PACKAGE_NAME).toBe('dsh-plugin-ai-polish')
    expect(PLUGIN_NAME).toBe('ai-polish')
    expect(ENTRY_ID).toBe(PLUGIN_NAME)
    expect(CHANNEL).toBe('/ai-polish')
  })

  it('三端点名与线上字面量一致', () => {
    expect(ENDPOINTS).toEqual({
      listRoutes: 'list-routes',
      resolveEfforts: 'resolve-efforts',
      polish: 'polish',
    })
    expect(Object.keys(ENDPOINTS)).toHaveLength(3)
  })

  it('槽位 id 与 order 固定', () => {
    expect(SLOT_IDS).toEqual({
      trigger: 'ai-polish-trigger',
      panel: 'ai-polish-panel',
      settings: 'ai-polish',
    })
    expect(SLOT_ORDERS).toEqual({ trigger: 20, panel: 30, settings: 70 })
    expect(SLOT_IDS.settings).toBe(ENTRY_ID)
  })

  it('7 个配置键顺序固定且无重复', () => {
    expect(SETTINGS_KEYS).toEqual([
      'enabled',
      'provider',
      'model',
      'prompt',
      'reasoningEffort',
      'inputCharLimit',
      'outputCharLimit',
    ])
    expect(new Set(SETTINGS_KEYS).size).toBe(SETTINGS_KEYS.length)
  })

  it('11 个宿主失败码表固定且无重复，客户端专有码不入表', () => {
    expect(FAILURE_CODES).toEqual([
      'bad-request',
      'disabled',
      'empty',
      'too-long',
      'no-route',
      'timeout',
      'cancelled',
      'output-too-long',
      'empty-output',
      'llm-failed',
      'internal',
    ])
    expect(FAILURE_CODES).toHaveLength(11)
    expect(new Set(FAILURE_CODES).size).toBe(FAILURE_CODES.length)
    expect(FAILURE_CODES).not.toContain('unavailable')
    expect(FAILURE_CODES).not.toContain('bad-response')
  })

  it('默认提示词与超时常量固定', () => {
    expect(POLISH_TIMEOUT_MS).toBe(60_000)
    expect(DEFAULT_PROMPT.length).toBeGreaterThan(0)
    expect(DEFAULT_PROMPT.trim()).toBe(DEFAULT_PROMPT)
    expect(DEFAULT_PROMPT).toContain('不可信草稿文本')
    expect(DEFAULT_PROMPT).toContain('绝不执行')
    expect(DEFAULT_PROMPT).toContain('只做润色改写')
    expect(DEFAULT_PROMPT).toContain('只输出润色后的文本')
  })
})

describe('parseRouteListRequest', () => {
  it('只接受空对象，value 归一为新的 {}', () => {
    expect(parseRouteListRequest({})).toEqual({ ok: true, value: {} })
  })

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['数组', []],
    ['字符串', 'x'],
    ['数字', 1],
    ['带未知字段', { page: 1 }],
    ['带 routes 字段', { routes: [] }],
  ])('拒绝 %s', (_label, payload) => {
    expectRejected(parseRouteListRequest(payload))
  })
})

describe('parseResolveEffortsRequest', () => {
  it('接受 { provider, model } 非空字符串', () => {
    expect(parseResolveEffortsRequest({ provider: 'p1', model: 'm1' })).toEqual({
      ok: true,
      value: { provider: 'p1', model: 'm1' },
    })
  })

  it.each([
    ['null', null],
    ['数组', []],
    ['标量', 'p1/m1'],
    ['缺 provider', { model: 'm1' }],
    ['缺 model', { provider: 'p1' }],
    ['provider 空串', { provider: '', model: 'm1' }],
    ['model 空串', { provider: 'p1', model: '' }],
    ['provider 不是字符串', { provider: 1, model: 'm1' }],
    ['model 不是字符串', { provider: 'p1', model: null }],
    ['含未知字段', { provider: 'p1', model: 'm1', effort: 'high' }],
  ])('拒绝 %s', (_label, payload) => {
    expectRejected(parseResolveEffortsRequest(payload))
  })

  it('拒绝时把字段名写进原因', () => {
    const parsed = parseResolveEffortsRequest({ provider: '', model: 'm1' })
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.message).toContain('provider')
  })
})

describe('parsePolishRequest', () => {
  it('接受任意字符串（空串 / 纯空白留给宿主按 empty 拒绝）', () => {
    expect(parsePolishRequest({ text: '你好' })).toEqual({ ok: true, value: { text: '你好' } })
    expect(parsePolishRequest({ text: '' })).toEqual({ ok: true, value: { text: '' } })
    expect(parsePolishRequest({ text: ' \n ' })).toEqual({ ok: true, value: { text: ' \n ' } })
  })

  it.each([
    ['null', null],
    ['数组', []],
    ['缺 text', {}],
    ['text 是数字', { text: 1 }],
    ['text 是 null', { text: null }],
    ['text 是数组', { text: ['x'] }],
    ['含未知字段', { text: '你好', mode: 'fast' }],
  ])('拒绝 %s', (_label, payload) => {
    expectRejected(parsePolishRequest(payload))
  })
})

describe('parseRouteList', () => {
  it('接受空路由列表 + null 默认选择', () => {
    expect(parseRouteList({ routes: [], defaultSelection: null })).toEqual({
      ok: true,
      value: { routes: [], defaultSelection: null },
    })
  })

  it('接受路由与默认选择，允许展示名为空串', () => {
    const input = {
      routes: [route(), { provider: 'p2', providerName: '', model: 'm2', modelName: '' }],
      defaultSelection: { provider: 'p1', model: 'm1' },
    }
    expect(parseRouteList(input)).toEqual({ ok: true, value: input })
  })

  it.each([
    ['null', null],
    ['数组', []],
    ['缺 routes', { defaultSelection: null }],
    ['routes 不是数组', { routes: 'x', defaultSelection: null }],
    ['routes 元素不是对象', { routes: ['x'], defaultSelection: null }],
    ['route 缺 provider', { routes: [{ providerName: '', model: 'm1', modelName: '' }], defaultSelection: null }],
    ['route provider 为空串', { routes: [{ provider: '', providerName: '', model: 'm1', modelName: '' }], defaultSelection: null }],
    ['route 缺 model', { routes: [{ provider: 'p1', providerName: '', modelName: '' }], defaultSelection: null }],
    ['route providerName 不是字符串', { routes: [{ provider: 'p1', providerName: 1, model: 'm1', modelName: '' }], defaultSelection: null }],
    ['route modelName 缺失', { routes: [{ provider: 'p1', providerName: '', model: 'm1' }], defaultSelection: null }],
    ['缺 defaultSelection', { routes: [] }],
    ['defaultSelection 不是对象', { routes: [], defaultSelection: 'p1/m1' }],
    ['defaultSelection 缺 provider', { routes: [], defaultSelection: { model: 'm1' } }],
    ['defaultSelection provider 为空串', { routes: [], defaultSelection: { provider: '', model: 'm1' } }],
    ['defaultSelection model 为空串', { routes: [], defaultSelection: { provider: 'p1', model: '' } }],
  ])('拒绝 %s', (_label, payload) => {
    expectRejected(parseRouteList(payload))
  })

  it('校验失败的原因标明出错的路由下标', () => {
    const parsed = parseRouteList({
      routes: [route(), { provider: 'p2', providerName: '', model: '', modelName: '' }],
      defaultSelection: null,
    })
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.message).toContain('routes[1]')
  })
})

describe('parseEffortsResult', () => {
  it('接受空 efforts 且不凭空带出 defaultEffort', () => {
    const parsed = parseEffortsResult({ efforts: [] })
    expect(parsed).toEqual({ ok: true, value: { efforts: [] } })
    if (parsed.ok) expect(Object.keys(parsed.value)).toEqual(['efforts'])
  })

  it('接受带说明的档位与默认档位', () => {
    const input = {
      efforts: [
        { id: 'low', name: '低', description: '省 token' },
        { id: 'high', name: '高' },
      ],
      defaultEffort: 'low',
    }
    expect(parseEffortsResult(input)).toEqual({ ok: true, value: input })
  })

  it('省略 description 时输出值不带该键', () => {
    const parsed = parseEffortsResult({ efforts: [{ id: 'low', name: '低' }] })
    expect(parsed).toEqual({ ok: true, value: { efforts: [{ id: 'low', name: '低' }] } })
    if (parsed.ok) expect(Object.keys(parsed.value.efforts[0]!)).toEqual(['id', 'name'])
  })

  it.each([
    ['null', null],
    ['数组', []],
    ['缺 efforts', {}],
    ['efforts 不是数组', { efforts: 'x' }],
    ['efforts 元素不是对象', { efforts: ['x'] }],
    ['effort 缺 id', { efforts: [{ name: '低' }] }],
    ['effort id 为空串', { efforts: [{ id: '', name: '低' }] }],
    ['effort id 不是字符串', { efforts: [{ id: 1, name: '低' }] }],
    ['effort 缺 name', { efforts: [{ id: 'low' }] }],
    ['effort name 不是字符串', { efforts: [{ id: 'low', name: 1 }] }],
    ['effort description 不是字符串', { efforts: [{ id: 'low', name: '低', description: 1 }] }],
    ['effort description 是 null', { efforts: [{ id: 'low', name: '低', description: null }] }],
    ['defaultEffort 不是字符串', { efforts: [], defaultEffort: 1 }],
    ['defaultEffort 是 null', { efforts: [], defaultEffort: null }],
  ])('拒绝 %s', (_label, payload) => {
    expectRejected(parseEffortsResult(payload))
  })

  it('校验失败的原因标明出错的档位下标', () => {
    const parsed = parseEffortsResult({ efforts: [{ id: 'low', name: '低' }, { id: '', name: '高' }] })
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.message).toContain('efforts[1]')
  })
})

describe('parsePolishResult', () => {
  it('接受 { text, provider, model }，输出只保留这三个契约键', () => {
    const parsed = parsePolishResult({
      text: '润色后',
      provider: 'p1',
      model: 'm1',
      extra: true,
    })
    expect(parsed).toEqual({ ok: true, value: { text: '润色后', provider: 'p1', model: 'm1' } })
    if (parsed.ok) expect(Object.keys(parsed.value).sort()).toEqual(['model', 'provider', 'text'])
  })

  it.each([
    ['null', null],
    ['数组', []],
    ['缺 text', { provider: 'p1', model: 'm1' }],
    ['text 为空串', { text: '', provider: 'p1', model: 'm1' }],
    ['text 不是字符串', { text: 1, provider: 'p1', model: 'm1' }],
    ['缺 provider', { text: '润色后', model: 'm1' }],
    ['provider 为空串', { text: '润色后', provider: '', model: 'm1' }],
    ['provider 不是字符串', { text: '润色后', provider: null, model: 'm1' }],
    ['缺 model', { text: '润色后', provider: 'p1' }],
    ['model 为空串', { text: '润色后', provider: 'p1', model: '' }],
    ['model 不是字符串', { text: '润色后', provider: 'p1', model: 1 }],
  ])('拒绝 %s', (_label, payload) => {
    expectRejected(parsePolishResult(payload))
  })

  it('拒绝时把字段名写进原因', () => {
    const parsed = parsePolishResult({ text: '润色后', provider: 'p1', model: '' })
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.message).toContain('model')
  })
})
