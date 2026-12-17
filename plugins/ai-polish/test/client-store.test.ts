/**
 * 会话状态控制器单测（任务 3.3）：`createPolishController` 的四态流转、`originalRev`
 * 捕获、`requestId` 防乱序、旧结果丢弃、cancel/discard/release/dispose 行为、现取
 * `resolveClient` 与缺席归 `unavailable`、订阅按会话隔离、`get` 引用稳定。
 *
 * 控制器不依赖 React / DOM，这里全部用假 `PolishClient` 的 deferred promise 精确控制
 * 请求落定顺序，断言的是状态对象本身，而不是组件渲染。
 *
 * @module dsh-plugin-ai-polish/test/client-store
 */

import { describe, expect, it, vi } from 'vitest'
import type { PolishResult } from '../src/contract.ts'
import { PolishClientError, type PolishClient } from '../src/client/api.ts'
import { createPolishController } from '../src/client/store.ts'

/** 一个可手动落定的 promise。 */
interface Deferred<T> {
  readonly promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
}

/** 造一个可手动落定的 promise。 */
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** 造一个 `polish` 成功结果（A4：text + 本次实际使用的 provider/model）。 */
function polishResult(text: string, provider = 'p1', model = 'm1'): PolishResult {
  return { text, provider, model }
}

/** 一次 `polish` 调用的记录：文本与透传的取消信号。 */
interface PolishCall {
  readonly text: string
  readonly signal: AbortSignal | undefined
}

/**
 * 假客户端：每次 `polish` 返回一个新的 deferred promise 并记录调用参数，由测试决定
 * 成功 / 失败的落定顺序。
 */
function deferredClient(): {
  client: PolishClient
  calls: PolishCall[]
  pending: Deferred<PolishResult>[]
} {
  const calls: PolishCall[] = []
  const pending: Deferred<PolishResult>[] = []
  const client: PolishClient = {
    listRoutes: () => Promise.resolve({ routes: [], defaultSelection: null }),
    resolveEfforts: () => Promise.resolve({ efforts: [] }),
    polish: (text, signal) => {
      calls.push({ text, signal })
      const next = deferred<PolishResult>()
      pending.push(next)
      return next.promise
    },
  }
  return { client, calls, pending }
}

/** 让已排队的 promise 回调（含控制器的 async 续体）跑完。 */
async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

describe('createPolishController', () => {
  it('未开始的会话是 idle，get 返回稳定引用', () => {
    const controller = createPolishController({ resolveClient: () => undefined })
    const first = controller.get('s1')
    expect(first).toEqual({ status: 'idle' })
    expect(controller.get('s1')).toBe(first)
    expect(controller.get('s2')).toBe(first)
  })

  it('idle → loading → ready：现取 client、捕获 original/rev、成功后提交结果', async () => {
    const { client, calls, pending } = deferredClient()
    const resolveClient = vi.fn(() => client)
    const controller = createPolishController({ resolveClient })

    controller.start('s1', { text: '原文', rev: 7 })
    expect(resolveClient).toHaveBeenCalledTimes(1)
    expect(calls).toHaveLength(1)
    expect(calls[0].text).toBe('原文')
    expect(calls[0].signal?.aborted).toBe(false)

    const loading = controller.get('s1')
    expect(loading).toEqual({ status: 'loading', requestId: 1, original: '原文', originalRev: 7 })
    expect(controller.get('s1')).toBe(loading)

    pending[0].resolve(polishResult('润色结果', 'route-provider', 'route-model'))
    await flush()

    const ready = controller.get('s1')
    expect(ready).toEqual({
      status: 'ready',
      requestId: 1,
      original: '原文',
      originalRev: 7,
      result: '润色结果',
      route: { provider: 'route-provider', model: 'route-model' },
    })
    expect(controller.get('s1')).toBe(ready)
  })

  it('loading 中再次 start：abort 旧请求且旧结果被丢弃，新结果生效', async () => {
    const { client, calls, pending } = deferredClient()
    const controller = createPolishController({ resolveClient: () => client })

    controller.start('s1', { text: '第一版', rev: 1 })
    const firstSignal = calls[0].signal
    controller.start('s1', { text: '第二版', rev: 2 })

    expect(firstSignal?.aborted).toBe(true)
    expect(calls).toHaveLength(2)
    expect(controller.get('s1')).toEqual({
      status: 'loading',
      requestId: 2,
      original: '第二版',
      originalRev: 2,
    })

    // 旧请求迟到成功 → 丢弃，不能覆盖新请求的 loading。
    pending[0].resolve(polishResult('旧结果'))
    await flush()
    expect(controller.get('s1')).toEqual({
      status: 'loading',
      requestId: 2,
      original: '第二版',
      originalRev: 2,
    })

    // 新请求成功 → 只有它提交 ready。
    pending[1].resolve(polishResult('新结果'))
    await flush()
    expect(controller.get('s1')).toEqual({
      status: 'ready',
      requestId: 2,
      original: '第二版',
      originalRev: 2,
      result: '新结果',
      route: { provider: 'p1', model: 'm1' },
    })
  })

  it('loading 中再次 start：旧请求迟到失败不覆盖新请求', async () => {
    const { client, pending } = deferredClient()
    const controller = createPolishController({ resolveClient: () => client })

    controller.start('s1', { text: '旧', rev: 1 })
    controller.start('s1', { text: '新', rev: 2 })

    pending[0].reject(new PolishClientError('cancelled', '旧请求取消'))
    await flush()
    expect(controller.get('s1')).toEqual({
      status: 'loading',
      requestId: 2,
      original: '新',
      originalRev: 2,
    })

    pending[1].resolve(polishResult('新结果'))
    await flush()
    expect(controller.get('s1')).toEqual({
      status: 'ready',
      requestId: 2,
      original: '新',
      originalRev: 2,
      result: '新结果',
      route: { provider: 'p1', model: 'm1' },
    })
  })

  it('cancel 中止在途请求回到 idle，迟到的 reject 不写 error；idle 上 cancel 是空操作', async () => {
    const { client, calls, pending } = deferredClient()
    const controller = createPolishController({ resolveClient: () => client })
    const listener = vi.fn()
    controller.subscribe('s1', listener)

    controller.start('s1', { text: '原文', rev: 3 })
    expect(listener).toHaveBeenCalledTimes(1)

    controller.cancel('s1')
    expect(calls[0].signal?.aborted).toBe(true)
    expect(controller.get('s1')).toEqual({ status: 'idle' })
    expect(controller.get('s1')).toBe(controller.get('never-started'))
    expect(listener).toHaveBeenCalledTimes(2)

    pending[0].reject(new PolishClientError('cancelled', '已取消'))
    await flush()
    expect(controller.get('s1')).toEqual({ status: 'idle' })
    expect(listener).toHaveBeenCalledTimes(2)

    // 已是 idle：再次 cancel 不产生通知。
    controller.cancel('s1')
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('discard 清掉 ready 结果回到 idle，无状态变化时不通知', async () => {
    const { client, pending } = deferredClient()
    const controller = createPolishController({ resolveClient: () => client })

    controller.start('s1', { text: '原文', rev: 1 })
    pending[0].resolve(polishResult('结果'))
    await flush()
    expect(controller.get('s1').status).toBe('ready')

    const listener = vi.fn()
    controller.subscribe('s1', listener)
    controller.discard('s1')
    expect(controller.get('s1')).toEqual({ status: 'idle' })
    expect(listener).toHaveBeenCalledTimes(1)

    controller.discard('s1')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('release abort 在途请求并删除记录，迟到的结果不再写入，之后可重新 start', async () => {
    const { client, calls, pending } = deferredClient()
    const controller = createPolishController({ resolveClient: () => client })
    const listener = vi.fn()
    controller.subscribe('s1', listener)

    controller.start('s1', { text: '原文', rev: 1 })
    controller.release('s1')
    expect(calls[0].signal?.aborted).toBe(true)
    expect(controller.get('s1')).toEqual({ status: 'idle' })
    expect(controller.get('s1')).toBe(controller.get('other'))
    expect(listener).toHaveBeenCalledTimes(2)

    pending[0].resolve(polishResult('结果'))
    await flush()
    expect(controller.get('s1')).toEqual({ status: 'idle' })
    expect(listener).toHaveBeenCalledTimes(2)

    // 删除记录后重新开始是全新请求（新 requestId、新信号）。
    controller.start('s1', { text: '新原文', rev: 2 })
    expect(controller.get('s1')).toEqual({
      status: 'loading',
      requestId: 2,
      original: '新原文',
      originalRev: 2,
    })
    expect(calls).toHaveLength(2)
    expect(calls[1].signal?.aborted).toBe(false)

    // 不存在的会话 release 是空操作。
    controller.release('missing')
    expect(controller.get('missing')).toEqual({ status: 'idle' })
  })

  it('resolveClient 返回 undefined 时直接进入 error(unavailable)，不发请求', () => {
    const resolveClient = vi.fn(() => undefined)
    const controller = createPolishController({ resolveClient })
    const listener = vi.fn()
    controller.subscribe('s1', listener)

    controller.start('s1', { text: '原文', rev: 4 })
    expect(resolveClient).toHaveBeenCalledTimes(1)
    expect(controller.get('s1')).toEqual({
      status: 'error',
      requestId: 1,
      original: '原文',
      originalRev: 4,
      code: 'unavailable',
      message: expect.any(String),
    })
    // 只通知一次：直接从 idle 跳到 error，不经过 loading。
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('resolveClient 每次 start 现取：先缺席后可用时第二次成功', async () => {
    const { client, pending } = deferredClient()
    const resolveClient = vi.fn<() => PolishClient | undefined>()
    resolveClient.mockReturnValueOnce(undefined)
    resolveClient.mockReturnValueOnce(client)
    const controller = createPolishController({ resolveClient })

    controller.start('s1', { text: '原文', rev: 1 })
    expect(controller.get('s1').status).toBe('error')

    controller.start('s1', { text: '原文', rev: 1 })
    expect(resolveClient).toHaveBeenCalledTimes(2)
    expect(controller.get('s1')).toEqual({
      status: 'loading',
      requestId: 2,
      original: '原文',
      originalRev: 1,
    })

    pending[0].resolve(polishResult('结果'))
    await flush()
    expect(controller.get('s1')).toEqual({
      status: 'ready',
      requestId: 2,
      original: '原文',
      originalRev: 1,
      result: '结果',
      route: { provider: 'p1', model: 'm1' },
    })
  })

  it('resolveClient 抛错按未就绪处理（unavailable）', () => {
    const controller = createPolishController({
      resolveClient: () => {
        throw new Error('读取 connection 失败')
      },
    })
    controller.start('s1', { text: '原文', rev: 1 })
    expect(controller.get('s1')).toEqual({
      status: 'error',
      requestId: 1,
      original: '原文',
      originalRev: 1,
      code: 'unavailable',
      message: expect.any(String),
    })
  })

  it('client.polish 抛 PolishClientError 时 error 状态带其 code/message', async () => {
    const { client, pending } = deferredClient()
    const controller = createPolishController({ resolveClient: () => client })

    controller.start('s1', { text: '原文', rev: 5 })
    pending[0].reject(new PolishClientError('output-too-long', '输出超过上限'))
    await flush()

    expect(controller.get('s1')).toEqual({
      status: 'error',
      requestId: 1,
      original: '原文',
      originalRev: 5,
      code: 'output-too-long',
      message: '输出超过上限',
    })
  })

  it('client.polish 抛意外值归 internal', async () => {
    const { client, pending } = deferredClient()
    const controller = createPolishController({ resolveClient: () => client })

    controller.start('s1', { text: '原文', rev: 1 })
    pending[0].reject(new Error('炸了'))
    await flush()
    expect(controller.get('s1')).toEqual({
      status: 'error',
      requestId: 1,
      original: '原文',
      originalRev: 1,
      code: 'internal',
      message: '炸了',
    })

    // 非 Error 抛出值转成字符串。
    controller.start('s1', { text: '原文', rev: 1 })
    pending[1].reject('字符串故障')
    await flush()
    expect(controller.get('s1')).toEqual({
      status: 'error',
      requestId: 2,
      original: '原文',
      originalRev: 1,
      code: 'internal',
      message: '字符串故障',
    })
  })

  it('client.polish 同步抛错也归一到 error 状态（不发第二请求）', () => {
    const polish = vi.fn(() => {
      throw new PolishClientError('internal', '同步崩')
    })
    const controller = createPolishController({
      resolveClient: () => ({
        listRoutes: () => Promise.resolve({ routes: [], defaultSelection: null }),
        resolveEfforts: () => Promise.resolve({ efforts: [] }),
        polish,
      }),
    })

    controller.start('s1', { text: '原文', rev: 1 })
    expect(polish).toHaveBeenCalledTimes(1)
    expect(controller.get('s1')).toEqual({
      status: 'error',
      requestId: 1,
      original: '原文',
      originalRev: 1,
      code: 'internal',
      message: '同步崩',
    })
  })

  it('ready 后再次 start 重新进入 loading 并递增 requestId', async () => {
    const { client, pending } = deferredClient()
    const controller = createPolishController({ resolveClient: () => client })

    controller.start('s1', { text: '原文', rev: 1 })
    pending[0].resolve(polishResult('一稿'))
    await flush()

    controller.start('s1', { text: '改后', rev: 2 })
    expect(controller.get('s1')).toEqual({
      status: 'loading',
      requestId: 2,
      original: '改后',
      originalRev: 2,
    })
    pending[1].resolve(polishResult('二稿'))
    await flush()
    expect(controller.get('s1')).toEqual({
      status: 'ready',
      requestId: 2,
      original: '改后',
      originalRev: 2,
      result: '二稿',
      route: { provider: 'p1', model: 'm1' },
    })
  })

  it('newRequestId 可注入', () => {
    const { client } = deferredClient()
    const ids = [10, 20]
    let index = 0
    const controller = createPolishController({
      resolveClient: () => client,
      newRequestId: () => ids[index++],
    })

    controller.start('s1', { text: 'a', rev: 1 })
    expect(controller.get('s1')).toEqual({
      status: 'loading',
      requestId: 10,
      original: 'a',
      originalRev: 1,
    })
    controller.start('s1', { text: 'b', rev: 2 })
    expect(controller.get('s1')).toEqual({
      status: 'loading',
      requestId: 20,
      original: 'b',
      originalRev: 2,
    })
  })

  it('subscribe 只通知本会话监听者，退订后不再通知', () => {
    const { client } = deferredClient()
    const controller = createPolishController({ resolveClient: () => client })
    const s1Listener = vi.fn()
    const s2Listener = vi.fn()
    const unsubscribe = controller.subscribe('s1', s1Listener)
    controller.subscribe('s2', s2Listener)

    controller.start('s1', { text: 'a', rev: 1 })
    expect(s1Listener).toHaveBeenCalledTimes(1)
    expect(s2Listener).not.toHaveBeenCalled()

    controller.start('s2', { text: 'b', rev: 1 })
    expect(s1Listener).toHaveBeenCalledTimes(1)
    expect(s2Listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    unsubscribe() // 幂等
    controller.cancel('s1')
    expect(s1Listener).toHaveBeenCalledTimes(1)
    expect(s2Listener).toHaveBeenCalledTimes(1)
  })

  it('dispose 中止全部在途请求、清空全部状态，之后操作均为空操作', async () => {
    const { client, calls, pending } = deferredClient()
    const controller = createPolishController({ resolveClient: () => client })

    controller.start('s1', { text: 'a', rev: 1 })
    controller.start('s2', { text: 'b', rev: 1 })
    controller.dispose()

    expect(calls[0].signal?.aborted).toBe(true)
    expect(calls[1].signal?.aborted).toBe(true)
    expect(controller.get('s1')).toEqual({ status: 'idle' })
    expect(controller.get('s2')).toEqual({ status: 'idle' })

    pending[0].resolve(polishResult('结果'))
    pending[1].reject(new PolishClientError('internal', '错误'))
    await flush()
    expect(controller.get('s1')).toEqual({ status: 'idle' })
    expect(controller.get('s2')).toEqual({ status: 'idle' })

    // 已销毁：start 不再发请求、状态保持 idle；subscribe 返回可用空退订函数；dispose 幂等。
    controller.start('s1', { text: '再来', rev: 2 })
    expect(calls).toHaveLength(2)
    expect(controller.get('s1')).toEqual({ status: 'idle' })
    const unsubscribe = controller.subscribe('s1', vi.fn())
    expect(typeof unsubscribe).toBe('function')
    unsubscribe()
    controller.dispose()

    // 销毁后清理类动作也不抛错。
    controller.cancel('s1')
    controller.discard('s1')
    controller.release('s1')
  })
})
