/**
 * Connection 通道挂载的 traceable 视图修复（宿主半）。
 *
 * cordis 4.1.0 起，每个服务读数（`ctx.root.get('connection')` / `ctx.get('connection')`）
 * 都是一层 traceable 视图，其 `rpc` getter 把注册 effect 绑到 `this.ctx`——而 `this`
 * 携带的是**定义点切片**的 shadow ctx（connection 服务创建时的 fiber），它从不注入
 * `webServer`。直接 `connection.rpc.handle(...)` 时，`get rpc()` 里的
 * `const owner = this.ctx` 解析 `webServer` 同步抛
 * `cannot get property "webServer" without inject`，通道未挂载，之后每个浏览器请求都
 * 落到静态 SPA 兜底（HTTP 405）。0.2.1-rc.5 及更早（cordis 4.0.5）下 `this.ctx` 返回
 * 读取处的 ctx，旧写法只是恰好正确——所以修复是结构性的，不做版本号分支（同 web-ux
 * `src/index.ts:176-190` 的既有修复）。
 *
 * 做法：经 cordis 的 `symbols.original`（`Symbol.for('cordis.original')`，4.0.5 与
 * 4.1.0 都有；`Symbol.for` 全局注册表保证本包内联副本与宿主那份 cordis 共享同一
 * symbol）解包原始服务实例，再包一层只读 Proxy：仅把 `ctx` 属性重定向为**调用方
 * fiber ctx**，其余属性全部原样转发。`get rpc()` 以 Proxy 为 receiver 执行，于是注册
 * effect 落在注入了 `webServer` 的调用方 fiber 上；路由运行期的 `this.admit` 闭包仍
 * 解析到原始实例，Proxy 从不改动它。
 *
 * @module dsh-plugin-ai-polish/host/connection
 */

import { symbols, type Context } from '@deepseek-ai/cordis'
import type { HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'

/**
 * 把宿主 Connection 包成「通道注册归属于调用方 fiber」的只读视图再挂载，正如
 * `dsh-client-connection` 自己声明的契约（channel registrations belong to the caller
 * fiber）。
 *
 * @param ctx - 挂载所在 fiber 的上下文（`ctx.inject(['connection','webServer'], ...)`
 *   回调收到的 fiber ctx）。
 * @param connection - 从任意上下文读出的 Connection 服务（traceable 视图亦可）。
 * @returns 只用于挂载通道的只读视图；不要长期持有。
 */
export function callerConnectionOf(
  ctx: Context,
  connection: HostConnectionHandle,
): HostConnectionHandle {
  const unwrapped = (connection as unknown as { readonly [symbols.original]?: HostConnectionHandle })[symbols.original]
  const raw = unwrapped ?? connection
  return new Proxy(raw, {
    get(target, property, receiver) {
      if (property === 'ctx') return ctx
      return Reflect.get(target, property, receiver)
    },
  })
}
