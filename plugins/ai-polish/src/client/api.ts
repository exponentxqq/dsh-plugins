/**
 * 浏览器半的 Connection RPC 客户端：把 `/ai-polish` 通道上的三个端点收成一个可直接
 * 调用的接口，并经 `contract.ts` 的手写 parser 校验响应、拆掉线上信封。
 *
 * 失败归一（与宿主 `host/rpc.ts` 对端）：
 * - 传输异常（`connection.rpc.call` 同步抛错或 reject）→ `unavailable`；
 * - 响应信封或成功值形状不合契约 → `bad-response`（消息取自 contract parser）；
 * - 宿主失败信封（`{ ok: false, error: { code, message, details } }`）→ 原样透传
 *   `code` 与 `message` 为 {@link PolishClientError}（不做白名单，界面按码查表兜底）。
 *
 * `polish` 返回经 `parsePolishResult` 校验的完整 `PolishResult`（`text` + 本次实际
 * 使用的 `provider` / `model`，A4：对比面板元信息条显示实际路由）。
 *
 * @module dsh-plugin-ai-polish/client/api
 */

import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import {
  CHANNEL,
  ENDPOINTS,
  parseEffortsResult,
  parsePolishResult,
  parseRouteList,
  type ClientFailureCode,
  type EffortsResult,
  type Parsed,
  type PolishEndpoint,
  type PolishResult,
  type RouteList,
} from '../contract.ts'

/** 一次客户端调用失败：`code` 是渲染文案的依据，`message` 是宿主或 parser 的兜底说明。 */
export class PolishClientError extends Error {
  /**
   * @param code - 稳定失败码（宿主失败码原样透传，或客户端的 `unavailable` / `bad-response`）。
   * @param message - 人类可读的兜底说明（不参与本地化，仅作详情展示）。
   */
  constructor(
    readonly code: ClientFailureCode,
    message: string,
  ) {
    super(message)
    this.name = 'PolishClientError'
  }
}

/** 浏览器半消费的三个端点调用面；失败一律是 {@link PolishClientError}。 */
export interface PolishClient {
  /**
   * 拉取可选 provider/model 路由列表与默认选择。
   * @param signal - 可选取消信号，原样透传给 RPC。
   * @returns 经 `parseRouteList` 校验的路由列表。
   * @throws {PolishClientError} 传输异常、响应形状不符或宿主拒绝。
   */
  listRoutes(signal?: AbortSignal): Promise<RouteList>
  /**
   * 解析某个 provider/model 的可用思考档位。
   * @param provider - provider 路由 id。
   * @param model - 模型 id。
   * @param signal - 可选取消信号，原样透传给 RPC。
   * @returns 经 `parseEffortsResult` 校验的档位结果。
   * @throws {PolishClientError} 传输异常、响应形状不符或宿主拒绝。
   */
  resolveEfforts(provider: string, model: string, signal?: AbortSignal): Promise<EffortsResult>
  /**
   * 请求润色一段草稿文本。
   * @param text - 待润色的原始草稿（空串/超长由宿主按 `empty` / `too-long` 拒绝）。
   * @param signal - 可选取消信号，原样透传给 RPC。
   * @returns 经 `parsePolishResult` 校验的完整结果（`text` 与本次实际使用的 `provider` / `model`）。
   * @throws {PolishClientError} 传输异常、响应形状不符或宿主拒绝。
   */
  polish(text: string, signal?: AbortSignal): Promise<PolishResult>
}

/** 读一个普通对象（非 null、非数组）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 从失败信封的 `error` 字段读出 `{ code, message }`；读不出来返回 undefined。 */
function readFailureEnvelope(value: unknown): { code: string; message: string } | undefined {
  if (!isRecord(value)) return undefined
  const code = value['code']
  const message = value['message']
  if (typeof code !== 'string' || code === '' || typeof message !== 'string') return undefined
  return { code, message }
}

/**
 * 调一个端点、拆信封并用对应 parser 校验成功值；所有客户端方法都只经由它发请求。
 * @param connection - 浏览器半的 Connection 服务。
 * @param endpoint - 端点名（也是 RPC method）。
 * @param payload - 该端点的请求体（线上形状由 contract 请求 parser 定义）。
 * @param parse - 该端点成功响应的 contract parser。
 * @param signal - 可选取消信号，作为 `rpc.call` 第四参原样透传。
 * @returns 校验后的成功值。
 * @throws {PolishClientError} 传输异常、信封/成功值形状不符或宿主失败码。
 */
async function callEndpoint<T>(
  connection: ConnectionHandle,
  endpoint: PolishEndpoint,
  payload: unknown,
  parse: (value: unknown) => Parsed<T>,
  signal?: AbortSignal,
): Promise<T> {
  let raw: unknown
  try {
    raw = await connection.rpc.call(CHANNEL, endpoint, payload, signal)
  } catch (error: unknown) {
    throw new PolishClientError('unavailable', error instanceof Error ? error.message : String(error))
  }
  if (!isRecord(raw)) {
    throw new PolishClientError('bad-response', `${endpoint} 响应不是对象`)
  }
  if (raw['ok'] === false) {
    const failure = readFailureEnvelope(raw['error'])
    if (failure === undefined) {
      throw new PolishClientError('bad-response', `${endpoint} 的失败信封缺少可读的 code/message`)
    }
    // 宿主失败码原样透传（不白名单）；运行时类型是契约声明的 ClientFailureCode 超集。
    throw new PolishClientError(failure.code as ClientFailureCode, failure.message)
  }
  if (raw['ok'] !== true) {
    throw new PolishClientError('bad-response', `${endpoint} 响应缺少布尔字段 ok`)
  }
  const parsed = parse(raw['value'])
  if (!parsed.ok) throw new PolishClientError('bad-response', parsed.message)
  return parsed.value
}

/**
 * 在 Connection handle 上建 `/ai-polish` 客户端。
 * @param connection - 浏览器半的 Connection 服务。
 * @returns 三个端点的调用面；失败一律是 {@link PolishClientError}。
 */
export function createPolishClient(connection: ConnectionHandle): PolishClient {
  return {
    listRoutes(signal?: AbortSignal): Promise<RouteList> {
      return callEndpoint(connection, ENDPOINTS.listRoutes, {}, parseRouteList, signal)
    },
    resolveEfforts(provider: string, model: string, signal?: AbortSignal): Promise<EffortsResult> {
      return callEndpoint(
        connection,
        ENDPOINTS.resolveEfforts,
        { provider, model },
        parseEffortsResult,
        signal,
      )
    },
    polish(text: string, signal?: AbortSignal): Promise<PolishResult> {
      return callEndpoint(connection, ENDPOINTS.polish, { text }, parsePolishResult, signal)
    },
  }
}
