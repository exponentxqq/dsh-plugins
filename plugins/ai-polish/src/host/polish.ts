/**
 * 润色编排：一次无状态 LLM 调用的执行序、超时/取消、输出上限与失败码映射。
 *
 * `runPolish` 按 code-design ③3.3 的步骤执行：每次请求读取 volatile 配置快照，
 * 经 `resolvePolishRoute` 解析路由（A4：配置成对 → defaultSelection → no-route，
 * 无目录回落），用 `prepareCall` 绑定路由，再以单条 user 消息与系统提示词流式调用，
 * 收集文本并执行输出上限校验。RPC 分派层只做契约校验与失败信封，本模块抛出带稳定
 * 失败码的 {@link PolishFailure}；无法归类的意外错误原样抛出，交由分派层归一为
 * `internal`。
 *
 * @module dsh-plugin-ai-polish/host/polish
 */

import type {
  ConfigureCall,
  FinishReason,
  GenerateOptions,
  LlmCallControls,
  ReasoningEffortId,
} from '@deepseek-ai/dsh-llm'
import { POLISH_TIMEOUT_MS } from '../contract.ts'
import type { PolishRequest, PolishResult } from '../contract.ts'
import { PolishFailure } from './ports.ts'
import type { DefaultSelection, PolishLlmPort, SettingsReader } from './ports.ts'
import { buildUserMessage, resolveSystemPrompt } from './prompt.ts'
import { resolvePolishRoute } from './routes.ts'

export { PolishFailure }

/** 宿主半润色编排消费的端口集合（宿主入口在 `apply` 内装配）。 */
export interface PolishPorts {
  /** 解析、准备并流式调用 LLM 的窄端口。 */
  llm: PolishLlmPort
  /** 每次请求现读的 7 项 volatile 设置快照。 */
  readSettings: SettingsReader
  /** 当前默认模型选择（未配置默认模型时返回 undefined）。 */
  defaultSelection: DefaultSelection
}

/** 本次调用的中止来源：超时、RPC 取消或输出超限。 */
type AbortSource = 'timeout' | 'cancelled' | 'output-too-long'

/** 把中止来源映射为对应的稳定失败码；无法归因（或无来源）一律按取消处理。 */
function abortFailure(
  source: AbortSource | undefined,
  timeoutMs: number,
  outputCharLimit: number,
): PolishFailure {
  if (source === 'timeout') {
    return new PolishFailure('timeout', `润色请求超过 ${timeoutMs} 毫秒未完成`)
  }
  if (source === 'output-too-long') {
    return new PolishFailure(
      'output-too-long',
      `润色结果超过输出上限 ${outputCharLimit} 字符`,
    )
  }
  return new PolishFailure('cancelled', '润色请求已取消')
}

/**
 * 构造 `prepareCall` 的控制选择回调。
 *
 * 显式配置的思考强度（trim 后非空）优先；否则选模型最轻档（`efforts` 首项）；
 * 模型没有暴露档位时不改 controls，由适配器默认决定。
 */
function createConfigure(configuredEffort: string): ConfigureCall {
  const explicit = configuredEffort.trim()
  return (controls, model) => {
    const next: LlmCallControls = { ...controls }
    if (explicit !== '') {
      next.reasoningEffort = explicit as ReasoningEffortId
      return next
    }
    const lightest = model.reasoning?.efforts?.[0]?.id
    if (lightest !== undefined) next.reasoningEffort = lightest
    return next
  }
}

/**
 * 执行一次润色：校验设置与输入 → 解析路由 → 流式调用 → 校验输出并返回 trim 结果。
 *
 * @param ports - 宿主注入的 LLM 端口、设置读取函数与默认模型选择读取函数。
 * @param request - 待润色草稿（原样传入 user 消息，不截断、不改写）。
 * @param signal - RPC 取消信号（与内部超时合并为同一次调用的中止信号）。
 * @param timeoutMs - 单次调用超时毫秒数，缺省使用宿主常量 `POLISH_TIMEOUT_MS`。
 * @returns trim 后的润色结果与本次实际使用的 provider/model（A4）。
 */
export async function runPolish(
  ports: PolishPorts,
  request: PolishRequest,
  signal: AbortSignal,
  timeoutMs: number = POLISH_TIMEOUT_MS,
): Promise<PolishResult> {
  const settings = ports.readSettings()

  if (!settings.enabled) {
    throw new PolishFailure('disabled', 'AI 润色已停用')
  }
  if (request.text.trim() === '') {
    throw new PolishFailure('empty', '草稿为空或仅含空白')
  }
  if (request.text.length > settings.inputCharLimit) {
    throw new PolishFailure(
      'too-long',
      `草稿长度 ${request.text.length} 超过输入上限 ${settings.inputCharLimit}`,
    )
  }

  const route = await resolvePolishRoute(ports.llm, settings, ports.defaultSelection)

  const controller = new AbortController()
  let abortSource: AbortSource | undefined
  const mappedFailure = (): PolishFailure =>
    abortFailure(abortSource, timeoutMs, settings.outputCharLimit)

  const onAbort = (): void => {
    if (abortSource !== undefined) return
    abortSource = 'cancelled'
    controller.abort(abortFailure('cancelled', timeoutMs, settings.outputCharLimit))
  }
  if (signal.aborted) {
    onAbort()
  } else {
    signal.addEventListener('abort', onAbort, { once: true })
  }

  const timer = setTimeout(() => {
    if (abortSource !== undefined) return
    abortSource = 'timeout'
    controller.abort(abortFailure('timeout', timeoutMs, settings.outputCharLimit))
  }, timeoutMs)

  try {
    if (controller.signal.aborted) throw mappedFailure()

    const configure = createConfigure(settings.reasoningEffort)
    const prepared = await ports.llm.prepareCall(
      { provider: route.provider, model: route.model },
      controller.signal,
      configure,
    )

    const options: GenerateOptions = {
      ...prepared.config,
      messages: [buildUserMessage(request.text)],
      system: resolveSystemPrompt(settings.prompt),
      signal: controller.signal,
    }

    let text = ''
    const deltaTextIndexes = new Set<number>()
    let finishReason: FinishReason | undefined

    const checkOutputLimit = (): void => {
      if (text.length <= settings.outputCharLimit) return
      abortSource = 'output-too-long'
      const failure = abortFailure('output-too-long', timeoutMs, settings.outputCharLimit)
      controller.abort(failure)
      throw failure
    }

    for await (const chunk of prepared.stream(options)) {
      if (chunk.type === 'text-delta') {
        deltaTextIndexes.add(chunk.index)
        text += chunk.text
        checkOutputLimit()
      } else if (chunk.type === 'block-end') {
        // 兼容只在 block-end 给出文本块的适配器；同一块已有 text-delta 时不再累加，避免重复计数。
        if (chunk.block.type === 'text' && !deltaTextIndexes.has(chunk.index)) {
          text += chunk.block.text
          checkOutputLimit()
        }
      } else if (chunk.type === 'finish') {
        finishReason = chunk.reason
      }
    }

    if (finishReason?.kind === 'error') {
      throw new PolishFailure('llm-failed', finishReason.failure.message || '模型调用失败')
    }
    if (finishReason?.kind === 'aborted') throw mappedFailure()
    if (finishReason === undefined && controller.signal.aborted) throw mappedFailure()

    const resultText = text.trim()
    if (resultText === '') {
      throw new PolishFailure('empty-output', '模型没有返回可用的润色结果')
    }

    return { text: resultText, provider: route.provider, model: route.model }
  } catch (error) {
    if (error instanceof PolishFailure) throw error
    if (controller.signal.aborted) throw mappedFailure()
    throw error
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onAbort)
  }
}
