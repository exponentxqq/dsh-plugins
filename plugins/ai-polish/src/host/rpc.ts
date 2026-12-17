/**
 * Connection RPC 分派层（宿主半）：`/ai-polish` 通道的端点边界。
 *
 * 本模块只做契约边界：按端点用 `../contract.ts` 的手写 parser 校验请求载荷，把
 * `routes.ts` / `polish.ts` 的返回值再用响应 parser 校验成线上形状，并包成
 * `ConnectionRpcHandlerResult` 信封。失败映射（code-design ③3.3 第 8 步）：
 * - 请求载荷不合契约或未知端点 → `bad-request`（消息取自 parser / 列出未知端点）；
 * - `PolishFailure` → 按自身 `code` 与 `message` 原样返回；
 * - 响应 parser 不通过或其它未预期异常 → `internal`。
 *
 * `list-routes` 与 `resolve-efforts` 只做查询，`polish` 调 `runPolish` 一元返回；
 * RPC `signal` 透传给 `resolveEffortsFor` / `runPolish`（取消经它传到 LLM 调用）。
 *
 * @module dsh-plugin-ai-polish/host/rpc
 */

import type { ConnectionRpcHandlerResult } from '@deepseek-ai/dsh-client-connection'
import {
  ENDPOINTS,
  parseEffortsResult,
  parsePolishRequest,
  parsePolishResult,
  parseResolveEffortsRequest,
  parseRouteList,
  parseRouteListRequest,
} from '../contract.ts'
import type { FailureCode, Parsed } from '../contract.ts'
import { runPolish } from './polish.ts'
import type { PolishPorts } from './polish.ts'
import { PolishFailure } from './ports.ts'
import { listRouteOptions, resolveEffortsFor } from './routes.ts'

/**
 * 通道 handler 形状：`connection.rpc.handle` 注册的 `(endpoint, payload, signal, peer)`
 * 四参函数。`peer` 在本插件不区分权限，保留参数只为满足上游通道契约。
 */
export type ConnectionRpcHandler = (
  endpoint: string,
  payload: unknown,
  signal: AbortSignal,
  peer: unknown,
) => Promise<ConnectionRpcHandlerResult>

/**
 * 把一个稳定失败码包进通道失败信封。
 *
 * `details` 恒为 `{}`（`ConnectionRpcFailure` 契约要求它是对象，而不是省略或 null）。
 */
export function failure(
  code: FailureCode | 'bad-request',
  message: string,
): ConnectionRpcHandlerResult {
  return { ok: false, error: { code, message, details: {} } }
}

/**
 * 把响应 parser 的结论收进成功信封。
 *
 * 响应解析失败说明宿主后端产出了不符合契约的形状（宿主内部故障），按 `internal`
 * 返回并带上 parser 给出的越界说明。
 */
function validated<T>(parsed: Parsed<T>): ConnectionRpcHandlerResult {
  if (!parsed.ok) return failure('internal', parsed.message)
  return { ok: true, value: parsed.value }
}

/**
 * 为一份宿主端口构建 `/ai-polish` 通道的端点分派器。
 *
 * 三个端点各占 `switch` 的一个分支：先用对应请求 parser 校验载荷（不通过即
 * `bad-request`，不触达后端），再调用后端并用响应 parser 校验返回值；未知端点落到
 * `default` 返回 `bad-request`。`try/catch` 兜住整条边界：`PolishFailure` 保留原
 * `code`/`message`，其它异常（以及非 Error 抛出值）归一为 `internal`。
 *
 * 导出供 `apply` 挂载与测试直接驱动（不需要活的 Connection）。
 *
 * @param ports - 宿主装配层注入的 LLM 端口、设置读取与默认模型选择读取。
 * @returns `connection.rpc.handle` 为 {@link CHANNEL} 注册的 handler。
 */
export function createDispatcher(ports: PolishPorts): ConnectionRpcHandler {
  return async (endpoint, payload, signal, peer) => {
    // 通道级认证已由 Connection 在上游完成；本插件的三端点不按 peer 区分权限。
    void peer
    try {
      switch (endpoint) {
        case ENDPOINTS.listRoutes: {
          const request = parseRouteListRequest(payload)
          if (!request.ok) return failure('bad-request', request.message)
          const routes = await listRouteOptions(ports.llm, ports.defaultSelection)
          return validated(parseRouteList(routes))
        }
        case ENDPOINTS.resolveEfforts: {
          const request = parseResolveEffortsRequest(payload)
          if (!request.ok) return failure('bad-request', request.message)
          const efforts = await resolveEffortsFor(
            ports.llm,
            request.value.provider,
            request.value.model,
            signal,
          )
          return validated(parseEffortsResult(efforts))
        }
        case ENDPOINTS.polish: {
          const request = parsePolishRequest(payload)
          if (!request.ok) return failure('bad-request', request.message)
          const result = await runPolish(ports, request.value, signal)
          return validated(parsePolishResult(result))
        }
        default:
          return failure('bad-request', `未知端点 "${endpoint}"`)
      }
    } catch (error: unknown) {
      if (error instanceof PolishFailure) return failure(error.code, error.message)
      return failure('internal', error instanceof Error ? error.message : String(error))
    }
  }
}
