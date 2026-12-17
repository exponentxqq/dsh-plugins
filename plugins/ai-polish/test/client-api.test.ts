/**
 * 客户端 RPC 封装单测（任务 3.2）：`createPolishClient` 的三端点调用形状（通道 /
 * 端点 / 载荷 / signal 第四参）、响应 parser 校验、失败分支归一（传输异常 →
 * `unavailable`、形状不符 → `bad-response`、宿主失败码原样透传）。
 *
 * 浏览器半的类型只是「宿主承诺」，这里全部用假 Connection 喂原始线值，断言的是
 * 调用参数与归一化后的 `PolishClientError.code`，而不是类型。
 *
 * @module dsh-plugin-ai-polish/test/client-api
 */

import { describe, expect, it, vi } from 'vitest'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import {
  CHANNEL,
  ENDPOINTS,
  parseEffortsResult,
  parsePolishResult,
  parseRouteList,
  type EffortsResult,
  type Parsed,
  type RouteList,
} from '../src/contract.ts'
import { PolishClientError, createPolishClient, type PolishClient } from '../src/client/api.ts'

/** 一次客户端调用（成功返回任何值，失败 throw PolishClientError）。 */
type ClientRun = (client: PolishClient) => Promise<unknown>

/** 一个总是返回同一线值的假 Connection，并记录每次 `rpc.call` 的全部参数。 */
function connectionReturning(result: unknown) {
  const call = vi.fn(async () => result)
  return { call, connection: { rpc: { call } } as unknown as ConnectionHandle }
}

/** 一个总是抛出的假 Connection（传输层故障）：缺省 reject，`syncThrow` 为 true 时同步抛。 */
function connectionThrowing(error: unknown, syncThrow = false) {
  const call = syncThrow
    ? vi.fn(() => {
        throw error
      })
    : vi.fn(() => Promise.reject(error))
  return { call, connection: { rpc: { call } } as unknown as ConnectionHandle }
}

/** 跑一次调用并抓住它抛出的值，断言是 PolishClientError。 */
async function failureOf(run: () => Promise<unknown>): Promise<PolishClientError> {
  const error = await run().then(
    () => undefined,
    (reason: unknown) => reason,
  )
  expect(error).toBeInstanceOf(PolishClientError)
  return error as PolishClientError
}

/** 合法的 `list-routes` 成功响应值（展示名允许空串）。 */
const ROUTE_LIST: RouteList = {
  routes: [
    { provider: 'p1', providerName: '提供商一', model: 'm1', modelName: '模型一' },
    { provider: 'p2', providerName: '', model: 'm2', modelName: '' },
  ],
  defaultSelection: { provider: 'p1', model: 'm1' },
}

/** 合法的 `resolve-efforts` 成功响应值（带说明与默认档位）。 */
const EFFORTS: EffortsResult = {
  efforts: [
    { id: 'low', name: '低', description: '最轻档' },
    { id: 'high', name: '高' },
  ],
  defaultEffort: 'low',
}

/** 合法的 `polish` 成功响应值（A4：带实际路由三键）。 */
const POLISH_RESULT = { text: '润色后的文本', provider: 'p1', model: 'm1' }

/** 三个端点的最小调用（用于传输异常等与载荷无关的分支）。 */
const ENDPOINT_RUNS: Array<[string, ClientRun]> = [
  ['list-routes', (client) => client.listRoutes()],
  ['resolve-efforts', (client) => client.resolveEfforts('p1', 'm1')],
  ['polish', (client) => client.polish('草稿')],
]

describe('createPolishClient：三端点调用形状与 signal 透传', () => {
  it('listRoutes：载荷固定为空对象 {}，signal 作为第四参透传，返回校验后的 RouteList', async () => {
    const { call, connection } = connectionReturning({ ok: true, value: ROUTE_LIST })
    const controller = new AbortController()

    const result = await createPolishClient(connection).listRoutes(controller.signal)

    expect(result).toEqual(ROUTE_LIST)
    expect(call).toHaveBeenCalledTimes(1)
    expect(call).toHaveBeenCalledWith(CHANNEL, ENDPOINTS.listRoutes, {}, controller.signal)
    expect(CHANNEL).toBe('/ai-polish')
    expect(ENDPOINTS.listRoutes).toBe('list-routes')
  })

  it('listRoutes：省略 signal 时仍发空对象 {}，第四参显式传 undefined', async () => {
    const { call, connection } = connectionReturning({
      ok: true,
      value: { routes: [], defaultSelection: null },
    })

    const result = await createPolishClient(connection).listRoutes()

    expect(result).toEqual({ routes: [], defaultSelection: null })
    expect(call.mock.calls).toEqual([[CHANNEL, ENDPOINTS.listRoutes, {}, undefined]])
  })

  it('resolveEfforts：载荷 { provider, model }，signal 透传，返回校验后的 EffortsResult', async () => {
    const { call, connection } = connectionReturning({ ok: true, value: EFFORTS })
    const controller = new AbortController()

    const result = await createPolishClient(connection).resolveEfforts(
      'p1',
      'm1',
      controller.signal,
    )

    expect(result).toEqual(EFFORTS)
    expect(call).toHaveBeenCalledTimes(1)
    expect(call).toHaveBeenCalledWith(
      CHANNEL,
      ENDPOINTS.resolveEfforts,
      { provider: 'p1', model: 'm1' },
      controller.signal,
    )
  })

  it('polish：载荷 { text }，signal 透传，返回完整 PolishResult（text/provider/model，A4）', async () => {
    const { call, connection } = connectionReturning({ ok: true, value: POLISH_RESULT })
    const controller = new AbortController()

    const result = await createPolishClient(connection).polish('原始草稿', controller.signal)

    expect(result).toEqual(POLISH_RESULT)
    expect(result.text).toBe('润色后的文本')
    expect(result.provider).toBe('p1')
    expect(result.model).toBe('m1')
    expect(call).toHaveBeenCalledTimes(1)
    expect(call).toHaveBeenCalledWith(
      CHANNEL,
      ENDPOINTS.polish,
      { text: '原始草稿' },
      controller.signal,
    )
  })
})

describe('失败分支：宿主失败码原样透传', () => {
  /** 11 个宿主失败码各至少一条用例，落在对应端点上。 */
  const HOST_CODE_CASES: Array<[string, string, ClientRun]> = [
    ['list-routes', 'internal', (client) => client.listRoutes()],
    ['resolve-efforts', 'bad-request', (client) => client.resolveEfforts('p1', 'm1')],
    ['polish', 'disabled', (client) => client.polish('草稿')],
    ['polish', 'empty', (client) => client.polish('')],
    ['polish', 'too-long', (client) => client.polish('草稿')],
    ['polish', 'no-route', (client) => client.polish('草稿')],
    ['polish', 'timeout', (client) => client.polish('草稿')],
    ['polish', 'cancelled', (client) => client.polish('草稿')],
    ['polish', 'output-too-long', (client) => client.polish('草稿')],
    ['polish', 'empty-output', (client) => client.polish('草稿')],
    ['polish', 'llm-failed', (client) => client.polish('草稿')],
  ]

  it.each(HOST_CODE_CASES)(
    '宿主失败信封（%s → %s）：code 与 message 原样成为 PolishClientError 字段',
    async (_label, code, run) => {
      const { connection } = connectionReturning({
        ok: false,
        error: { code, message: `宿主拒绝：${code}`, details: {} },
      })

      const error = await failureOf(() => run(createPolishClient(connection)))

      expect(error).toBeInstanceOf(Error)
      expect(error.name).toBe('PolishClientError')
      expect(error.code).toBe(code)
      expect(error.message).toBe(`宿主拒绝：${code}`)
    },
  )

  it('宿主失败码不做白名单：本版本不认识的新码也原样透传', async () => {
    const { connection } = connectionReturning({
      ok: false,
      error: { code: 'future-code', message: '新宿主才有的失败码', details: {} },
    })

    const error = await failureOf(() => createPolishClient(connection).polish('草稿'))

    expect(error.code).toBe('future-code')
    expect(error.message).toBe('新宿主才有的失败码')
  })
})

describe('失败分支：传输异常归一为 unavailable', () => {
  it.each(ENDPOINT_RUNS)(
    '%s：rpc.call reject 时归一为 unavailable 并保留错误消息',
    async (_label, run) => {
      const { connection } = connectionThrowing(new Error('socket closed'))

      const error = await failureOf(() => run(createPolishClient(connection)))

      expect(error.code).toBe('unavailable')
      expect(error.message).toBe('socket closed')
      expect(error.name).toBe('PolishClientError')
    },
  )

  it.each(ENDPOINT_RUNS)(
    '%s：rpc.call 同步抛错也归一为 unavailable',
    async (_label, run) => {
      const { connection } = connectionThrowing(new Error('transport broken'), true)

      const error = await failureOf(() => run(createPolishClient(connection)))

      expect(error.code).toBe('unavailable')
      expect(error.message).toBe('transport broken')
    },
  )

  it('传输层抛出非 Error 值（字符串）时转为 unavailable 并保留文本', async () => {
    const { connection } = connectionThrowing('离线')

    const error = await failureOf(() => createPolishClient(connection).polish('草稿'))

    expect(error.code).toBe('unavailable')
    expect(error.message).toBe('离线')
  })
})

describe('失败分支：形状不符归一为 bad-response', () => {
  /** 各端点成功值形状不符：消息必须取自对应 contract parser。 */
  const BAD_SUCCESS_VALUES: Array<
    [string, string, unknown, (value: unknown) => Parsed<unknown>, ClientRun]
  > = [
    [
      'list-routes',
      'routes 不是数组',
      { routes: 'none', defaultSelection: null },
      parseRouteList,
      (client) => client.listRoutes(),
    ],
    [
      'list-routes',
      '缺少 defaultSelection',
      { routes: [] },
      parseRouteList,
      (client) => client.listRoutes(),
    ],
    [
      'resolve-efforts',
      'efforts 不是数组',
      { efforts: 'none' },
      parseEffortsResult,
      (client) => client.resolveEfforts('p1', 'm1'),
    ],
    [
      'resolve-efforts',
      'effort id 是空串',
      { efforts: [{ id: '', name: '低' }] },
      parseEffortsResult,
      (client) => client.resolveEfforts('p1', 'm1'),
    ],
    [
      'polish',
      '缺少 provider/model',
      { text: '结果' },
      parsePolishResult,
      (client) => client.polish('草稿'),
    ],
    [
      'polish',
      'text 是空串',
      { text: '', provider: 'p1', model: 'm1' },
      parsePolishResult,
      (client) => client.polish('草稿'),
    ],
  ]

  it.each(BAD_SUCCESS_VALUES)(
    '成功值的形状不符（%s：%s）→ bad-response，消息取自 contract parser',
    async (_label, _why, value, parse, run) => {
      const { connection } = connectionReturning({ ok: true, value })

      const error = await failureOf(() => run(createPolishClient(connection)))

      const parsed = parse(value)
      expect(parsed.ok).toBe(false)
      if (!parsed.ok) expect(error.message).toBe(parsed.message)
      expect(error.code).toBe('bad-response')
      expect(error.name).toBe('PolishClientError')
    },
  )

  /** 信封本身不可读的各种形态：一律 bad-response。 */
  const BAD_ENVELOPES: Array<[string, unknown]> = [
    ['响应为 null', null],
    ['响应为字符串', 'ok'],
    ['响应为数组', []],
    ['缺少 ok 字段', { value: { text: '结果', provider: 'p1', model: 'm1' } }],
    ['ok 不是布尔值', { ok: 'true', value: { text: '结果', provider: 'p1', model: 'm1' } }],
    ['成功信封缺 value', { ok: true }],
    ['失败信封缺 error', { ok: false }],
    ['失败信封的 error 不是对象', { ok: false, error: 'boom' }],
    ['失败信封缺 code', { ok: false, error: { message: '拒绝' } }],
    ['失败信封 code 为空串', { ok: false, error: { code: '', message: '拒绝' } }],
    ['失败信封 code 不是字符串', { ok: false, error: { code: 503, message: '拒绝' } }],
    ['失败信封缺 message', { ok: false, error: { code: 'disabled' } }],
  ]

  it.each(BAD_ENVELOPES)('响应信封形状不符（%s）→ bad-response', async (_label, response) => {
    const { connection } = connectionReturning(response)

    const error = await failureOf(() => createPolishClient(connection).polish('草稿'))

    expect(error.code).toBe('bad-response')
    expect(error.message).not.toBe('')
    expect(error.name).toBe('PolishClientError')
  })
})
