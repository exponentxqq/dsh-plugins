/**
 * 手动 new 挂载的配套清理。
 *
 * cordis 4.2 下 root fiber 恒无 plugin runtime，测试把服务直接 new 到 root
 * ctx：各服务的 effect 全部平铺进 root fiber 的 disposables，而
 * `ctx.fiber.dispose()` 的 `_unload` 以 `Promise.all` **并行**执行它们——依赖方
 * 与提供方交错撤离（例如 registry 的 teardown 要在 scope 服务撤离前完成）。
 * fiber 分层挂载时这由 dependents 门保证（提供方 `_unload` 先等依赖方卸完）；
 * 手动平铺后由这里按注册逆序**串行**执行来等价：后注册的（依赖方）先卸。
 *
 * @module test/support/manual-mount
 */

import type { Context } from '@deepseek-ai/cordis'

/**
 * 串行清理手动 new 到 root ctx 的全部 effect（注册逆序，等价于分层挂载时
 * 依赖方先卸、提供方后撤的卸载顺序）。
 * @param ctx - the root context the services were mounted on.
 */
export async function disposeRoot(ctx: Context): Promise<void> {
  const disposables = (ctx.fiber as unknown as {
    _disposables: { clear(): Array<() => unknown> }
  })._disposables.clear()
  for (const dispose of disposables) {
    await dispose()
  }
}
